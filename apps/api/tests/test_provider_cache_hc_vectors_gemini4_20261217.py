"""Regression suite for 2026-12-17 upgrades:
- Track A: Content-aware shared caching for eCourtsIndia & Indian Kanoon
- Track B: Complete 25-HC vector catalog (including Gauhati), coverage API, bench-balanced sampling
- Track C: Gemini 4 Neon cross-provider drafting router, citation guard, and policy fix
"""

from __future__ import annotations

import json
from datetime import UTC, date, datetime, timedelta

import httpx
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    AuthorityDocument,
    AuthorityDocumentChunk,
    BillingUsageEvent,
    Company,
    CompanyMembership,
    ExternalProviderCache,
    ProviderCostCategory,
    ProviderCostProfile,
    TenantAIPolicy,
    TrackedCase,
    User,
)
from caseops_api.db.session import get_session_factory
from caseops_api.services import authorities as auth_svc
from caseops_api.services import corpus_ingest
from caseops_api.services import drafting as drafting_svc
from caseops_api.services import indian_kanoon as ik
from caseops_api.services.authority_viewer import licensed_document_display_permitted
from caseops_api.services.case_tracking import (
    download_case_tracking_source,
    poll_tracked_cases,
)
from caseops_api.services.case_tracking_providers import (
    ProviderBulkRefreshResult,
    ProviderCaseEvent,
    ProviderCaseSnapshot,
)
from caseops_api.services.draft_validators import (
    check_unverified_inline_citations,
    run_validators,
)
from caseops_api.services.external_provider_cache import get_cached_binary
from caseops_api.services.llm import (
    PURPOSE_ASSISTANT,
    PURPOSE_DRAFTING,
    AvailabilityFallbackProvider,
    GeminiProvider,
    LLMCallContext,
    LLMCompletion,
    LLMMessage,
    LLMProviderError,
    build_provider,
)
from caseops_api.services.session_context import SessionContext
from caseops_api.services.tenant_ai_policy import is_model_allowed, resolve_tenant_policy
from tests.test_auth_company import auth_headers, bootstrap_company


def _session_context(session, boot: dict[str, object]) -> SessionContext:
    company = session.get(Company, str(boot["company"]["id"]))  # type: ignore[index]
    membership = session.get(CompanyMembership, str(boot["membership"]["id"]))  # type: ignore[index]
    user = session.get(User, str(boot["user"]["id"]))  # type: ignore[index]
    assert company is not None and membership is not None and user is not None
    return SessionContext(company=company, membership=membership, user=user)


def _ik_settings(**updates):
    now = datetime.now(UTC)
    return get_settings().model_copy(
        update={
            "indian_kanoon_enabled": True,
            "indian_kanoon_api_base_url": "https://api.indiankanoon.org",
            "indian_kanoon_api_token": "ik-test-token",
            "indian_kanoon_terms_owner": "CaseOps Legal",
            "indian_kanoon_terms_approved_at": now - timedelta(days=1),
            "indian_kanoon_terms_expires_at": now + timedelta(days=30),
            "indian_kanoon_permitted_uses": "search,document_display,research_storage",
            "indian_kanoon_daily_budget_minor": 10_000,
            "indian_kanoon_monthly_budget_minor": 100_000,
            "indian_kanoon_retention_days": 30,
            "indian_kanoon_cache_ttl_seconds": 300,
            "indian_kanoon_document_cache_ttl_seconds": 86_400,
            "indian_kanoon_shared_cache_enabled": True,
            "indian_kanoon_docmeta_revalidation_enabled": True,
            **updates,
        }
    )


def _seed_ik_costs(session) -> None:
    now = datetime.now(UTC)
    prices = {
        ProviderCostCategory.LEGAL_SOURCE_SEARCH: 50,
        ProviderCostCategory.LEGAL_SOURCE_DOCUMENT: 20,
        ProviderCostCategory.LEGAL_SOURCE_ORIGINAL_DOCUMENT: 50,
        ProviderCostCategory.LEGAL_SOURCE_FRAGMENT: 5,
        ProviderCostCategory.LEGAL_SOURCE_METADATA: 2,
    }
    for category, amount in prices.items():
        session.add(
            ProviderCostProfile(
                category=category,
                provider=ik.PROVIDER_KEY,
                currency="INR",
                unit_amount_minor=amount,
                unit_label="API call",
                effective_from=now - timedelta(days=1),
                status="active",
                source="https://api.indiankanoon.org/",
                cost_basis="actual",
                confidence_level="high",
                evidence_ref="Indian Kanoon verified schedule",
                founder_approval_status="approved",
                approved_at=now - timedelta(days=1),
            )
        )
    session.commit()


# ---------------------------------------------------------------------------
# Track A — eCourtsIndia & Indian Kanoon content-aware caching
# ---------------------------------------------------------------------------


def test_ecourts_order_pdf_is_cached_content_addressed_and_verifies_sha256(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    boot = bootstrap_company(client)
    token = str(boot["access_token"])

    class _OrderProvider:
        provider_key = "ecourtsindia"

        def get_case_by_cnr(self, *, cnr: str) -> ProviderCaseSnapshot:
            return ProviderCaseSnapshot(
                provider="ecourtsindia",
                cnr_number=cnr,
                case_number="WP(C) 42/2026",
                court_code="DLHC",
                court_name="Delhi High Court",
                case_title="Alpha v Beta",
                orders=[
                    ProviderCaseEvent(
                        source_record_key="order:order-cache-1.pdf",
                        title="Order dated 2026-12-10",
                        event_date=date(2026, 12, 10),
                        source_url=f"https://provider.example/api/partner/case/{cnr}/order/order-cache-1.pdf",
                        text="Directions issued.",
                    )
                ],
            )

        def search_cases(self, *, query):
            return [self.get_case_by_cnr(cnr=query.cnr_number or "DLHC010099992026")]

        def refresh_cases(self, *, cnrs):
            return ProviderBulkRefreshResult(
                snapshots=[self.get_case_by_cnr(cnr=c) for c in cnrs]
            )

    monkeypatch.setattr(
        "caseops_api.services.case_tracking.get_case_tracking_provider",
        lambda: _OrderProvider(),
    )
    created = client.post(
        "/api/case-tracking/bookmarks",
        headers=auth_headers(token),
        json={
            "provider": "ecourtsindia",
            "cnr_number": "DLHC010099992026",
            "case_number": "WP(C) 42/2026",
            "court_code": "DLHC",
            "court_name": "Delhi High Court",
            "case_title": "Alpha v Beta",
            "notification_enabled": True,
        },
    )
    assert created.status_code == 201, created.text
    bookmark_id = created.json()["id"]
    refreshed = client.post(
        f"/api/case-tracking/bookmarks/{bookmark_id}/refresh",
        headers=auth_headers(token),
    )
    assert refreshed.status_code == 200, refreshed.text
    update_id = refreshed.json()["created_updates"][0]["id"]

    monkeypatch.setenv("CASEOPS_CASE_TRACKING_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_CASE_TRACKING_PROVIDER", "ecourtsindia")
    monkeypatch.setenv("CASEOPS_ECOURTSINDIA_API_BASE_URL", "https://provider.example")
    monkeypatch.setenv("CASEOPS_ECOURTSINDIA_API_TOKEN", "ecourts-secret")
    get_settings.cache_clear()

    pdf_bytes = b"%PDF-1.4\ncached-order-body\n%%EOF"
    upstream_hits: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        upstream_hits.append(request)
        if request.headers.get("if-none-match") == '"order-etag-v1"':
            return httpx.Response(304, headers={"etag": '"order-etag-v1"'}, request=request)
        return httpx.Response(
            200,
            headers={
                "content-type": "application/pdf",
                "content-disposition": 'attachment; filename="order-cache-1.pdf"',
                "etag": '"order-etag-v1"',
            },
            content=pdf_bytes,
        )

    try:
        with get_session_factory()() as session:
            ctx = _session_context(session, boot)
            first = download_case_tracking_source(
                session,
                context=ctx,
                bookmark_id=bookmark_id,
                update_id=update_id,
                transport=httpx.MockTransport(handler),
            )
            second = download_case_tracking_source(
                session,
                context=ctx,
                bookmark_id=bookmark_id,
                update_id=update_id,
                transport=httpx.MockTransport(handler),
            )
            assert first.content == pdf_bytes
            assert second.content == pdf_bytes
            assert len(upstream_hits) == 1
            usage_rows = session.scalar(
                select(func.count(BillingUsageEvent.id)).where(
                    BillingUsageEvent.usage_type == "case_tracking_source_download"
                )
            )
            assert usage_rows == 1

            # Expire cache row to verify conditional If-None-Match -> 304 avoids recharge
            cache_row = session.scalar(
                select(ExternalProviderCache).where(
                    ExternalProviderCache.provider == "ecourtsindia",
                    ExternalProviderCache.resource_kind == "order_document",
                )
            )
            assert cache_row is not None
            cache_row.expires_at = datetime.now(UTC) - timedelta(seconds=60)
            session.commit()

            third = download_case_tracking_source(
                session,
                context=ctx,
                bookmark_id=bookmark_id,
                update_id=update_id,
                transport=httpx.MockTransport(handler),
            )
            assert third.content == pdf_bytes
            assert len(upstream_hits) == 2
            assert upstream_hits[1].headers.get("if-none-match") == '"order-etag-v1"'
            usage_rows_after_304 = session.scalar(
                select(func.count(BillingUsageEvent.id)).where(
                    BillingUsageEvent.usage_type == "case_tracking_source_download"
                )
            )
            assert usage_rows_after_304 == 1

            # Tampered SHA-256 must never serve unverified bytes
            cache_row.expires_at = None
            cache_row.content_sha256 = "0" * 64
            session.commit()
            assert (
                get_cached_binary(
                    session,
                    provider="ecourtsindia",
                    resource_kind="order_document",
                    cache_key=cache_row.cache_key,
                )
                is None
            )
    finally:
        get_settings.cache_clear()


def _bootstrap_named_company(
    client: TestClient, *, slug: str, admin_email: str
) -> dict[str, object]:
    resp = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": f"Firm {slug}",
            "company_slug": slug,
            "company_type": "law_firm",
            "owner_full_name": f"Admin {slug}",
            "owner_email": admin_email,
            "owner_password": "FoundersPass123!",
        },
    )
    assert resp.status_code == 200, resp.text
    client.cookies.clear()
    return resp.json()


def test_ecourts_cross_tenant_poll_deduplicates_same_cnr_via_shared_cache(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_a = _bootstrap_named_company(client, slug="firm-alpha-cache", admin_email="a@alpha.in")
    tenant_b = _bootstrap_named_company(client, slug="firm-beta-cache", admin_email="b@beta.in")
    cnr = "DLHC010077772026"
    bulk_calls: list[list[str]] = []

    class _CountingBulkProvider:
        provider_key = "ecourtsindia"

        def get_case_by_cnr(self, *, cnr: str) -> ProviderCaseSnapshot:
            return ProviderCaseSnapshot(
                provider="ecourtsindia",
                cnr_number=cnr,
                case_number="WP(C) 777/2026",
                court_code="DLHC",
                court_name="Delhi High Court",
                case_title="Shared Case v Union",
                next_hearing_on=date(2027, 2, 15),
            )

        def search_cases(self, *, query):
            return [self.get_case_by_cnr(cnr=cnr)]

        def refresh_cases(self, *, cnrs: list[str]) -> ProviderBulkRefreshResult:
            bulk_calls.append(list(cnrs))
            return ProviderBulkRefreshResult(
                snapshots=[self.get_case_by_cnr(cnr=c) for c in cnrs],
                confirmed_cost_minor_by_cnr={c: 150 for c in cnrs},
            )

    provider = _CountingBulkProvider()
    monkeypatch.setattr(
        "caseops_api.services.case_tracking.get_case_tracking_provider",
        lambda: provider,
    )
    monkeypatch.setenv("CASEOPS_CASE_TRACKING_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_CASE_TRACKING_PROVIDER", "ecourtsindia")
    get_settings.cache_clear()
    try:
        for boot in (tenant_a, tenant_b):
            resp = client.post(
                "/api/case-tracking/bookmarks",
                headers=auth_headers(str(boot["access_token"])),
                json={
                    "provider": "ecourtsindia",
                    "cnr_number": cnr,
                    "case_number": "WP(C) 777/2026",
                    "court_code": "DLHC",
                    "court_name": "Delhi High Court",
                    "case_title": "Shared Case v Union",
                    "notification_enabled": True,
                },
            )
            assert resp.status_code == 201, resp.text

        with get_session_factory()() as session:
            # Make both tenants due for scheduled poll
            for tc in session.scalars(select(TrackedCase)):
                tc.last_provider_checked_at = datetime.now(UTC) - timedelta(days=2)
                tc.next_provider_refresh_at = datetime.now(UTC) - timedelta(hours=1)
            session.commit()

            runs = poll_tracked_cases(session, provider=provider, enforce_window=False, force=False)
            assert len(runs) == 2
            # Upstream bulk refresh called ONCE across both tenants; second tenant hit cache!
            assert bulk_calls == [[cnr]]
            cache_hits = sum(int((r.metadata or {}).get("cache_hit_count", 0)) for r in runs)
            assert cache_hits == 1
            total_charged = sum(int((r.metadata or {}).get("charged_cost_minor", 0)) for r in runs)
            assert total_charged == 150
    finally:
        get_settings.cache_clear()


def test_indian_kanoon_shared_l2_normalized_cache_docmeta_revalidation_and_budgets(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    boot = bootstrap_company(client)
    ik.clear_indian_kanoon_cache()
    monkeypatch.setattr(ik, "get_settings", _ik_settings)

    requests_seen: list[tuple[str, str]] = []
    meta_version = {"numcitedby": 10, "title": "State v Accused"}

    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path.lstrip("/")
        requests_seen.append((path, str(request.url.query)))
        if path == "search/":
            return httpx.Response(
                200,
                json={
                    "docs": [
                        {
                            "tid": 99001,
                            "title": "State v Accused",
                            "docsource": "Delhi High Court",
                            "publishdate": "2026-10-01",
                            "headline": "Section 482 BNSS bail conditions.",
                        }
                    ]
                },
                request=request,
            )
        if path == "doc/99001/":
            return httpx.Response(
                200,
                headers={"etag": '"ik-doc-v1"'},
                json={
                    "tid": 99001,
                    "title": meta_version["title"],
                    "docsource": "Delhi High Court",
                    "publishdate": "2026-10-01",
                    "doc": "Full text of Delhi High Court judgment on bail." * 5,
                },
                request=request,
            )
        if path == "docmeta/99001/":
            return httpx.Response(
                200,
                json={
                    "tid": 99001,
                    "title": meta_version["title"],
                    "docsource": "Delhi High Court",
                    "publishdate": "2026-10-01",
                    "numcitedby": meta_version["numcitedby"],
                },
                request=request,
            )
        return httpx.Response(404, request=request)

    http_client = httpx.Client(transport=httpx.MockTransport(handler))

    with get_session_factory()() as session:
        _seed_ik_costs(session)
        ctx = _session_context(session, boot)

        # 1. Normalized search key + L2 survival across L1 eviction (simulated cold replica)
        r1 = ik.search_indian_kanoon(
            session,
            context=ctx,
            query="Section 482  BNSS",
            page_number=0,
            max_results=10,
            client=http_client,
        )
        assert r1.call.cached is False and r1.call.estimated_cost_minor == 50
        # Wipe ONLY in-memory L1 cache to simulate a separate Cloud Run replica
        with ik._cache_lock:
            ik._cache.clear()
        r2 = ik.search_indian_kanoon(
            session,
            context=ctx,
            query="  section   482 bnss ",
            page_number=0,
            max_results=10,
            client=http_client,
        )
        assert r2.call.cached is True and r2.call.estimated_cost_minor == 0
        assert len([p for p, _ in requests_seen if p == "search/"]) == 1

        # 2. Fetch full doc (₹0.20), expire fresh TTL (still within 30d retention),
        #    probe cheap docmeta (₹0.02) -> unchanged -> zero ₹0.20 doc refetch!
        d1 = ik.fetch_indian_kanoon_document(
            session, context=ctx, document_id="99001", client=http_client
        )
        assert d1.call.cached is False and d1.call.estimated_cost_minor == 20
        with ik._cache_lock:
            ik._cache.clear()
        doc_row = session.scalar(
            select(ExternalProviderCache).where(
                ExternalProviderCache.provider == ik.PROVIDER_KEY,
                ExternalProviderCache.resource_kind == "document",
            )
        )
        assert doc_row is not None
        doc_row.validated_at = datetime.now(UTC) - timedelta(days=2)
        doc_row.expires_at = datetime.now(UTC) - timedelta(hours=1)
        session.commit()

        d2 = ik.fetch_indian_kanoon_document(
            session, context=ctx, document_id="99001", client=http_client
        )
        assert d2.call.cached is True
        assert d2.call.estimated_cost_minor == 2  # only ₹0.02 docmeta probe paid!
        assert len([p for p, _ in requests_seen if p == "doc/99001/"]) == 1
        assert len([p for p, _ in requests_seen if p == "docmeta/99001/"]) == 1

        # 3. Expire doc again AND mutate upstream metadata -> docmeta refetches full doc
        with ik._cache_lock:
            ik._cache.clear()
        meta_version["title"] = "State v Accused (Corrected)"
        doc_row.validated_at = datetime.now(UTC) - timedelta(days=2)
        doc_row.expires_at = datetime.now(UTC) - timedelta(hours=1)
        session.commit()

        d3 = ik.fetch_indian_kanoon_document(
            session, context=ctx, document_id="99001", client=http_client
        )
        assert d3.call.cached is False and d3.call.estimated_cost_minor == 20
        assert d3.title == "State v Accused (Corrected)"
        assert len([p for p, _ in requests_seen if p == "doc/99001/"]) == 2

        # 4. Daily configured budget enforcement blocks before external call
        monkeypatch.setattr(
            ik, "get_settings", lambda: _ik_settings(indian_kanoon_daily_budget_minor=10)
        )
        with pytest.raises(HTTPException) as cap_exc:
            ik.search_indian_kanoon(
                session,
                context=ctx,
                query="brand new uncached query",
                page_number=0,
                max_results=5,
                client=http_client,
            )
        assert cap_exc.value.status_code == 429
        assert cap_exc.value.detail["code"] == "provider_budget_exhausted"

        # 5. Retention window enforcement on authority_viewer display
        monkeypatch.setattr(ik, "get_settings", _ik_settings)
        assert licensed_document_display_permitted(
            retrieved_at=datetime.now(UTC) - timedelta(days=5)
        ) is True
        assert licensed_document_display_permitted(
            retrieved_at=datetime.now(UTC) - timedelta(days=31)
        ) is False


# ---------------------------------------------------------------------------
# Track B — 25 High Courts catalog, coverage endpoint, bench-balanced sampling
# ---------------------------------------------------------------------------


def test_all_25_high_courts_catalogued_and_coverage_endpoint_audits_missing_courts(
    client: TestClient,
) -> None:
    # Gauhati High Court (18_6) completes the 25-HC catalog
    assert corpus_ingest.resolve_hc_courts(["gauhati", "guwahati"]) == [
        ("18_6", "Gauhati High Court")
    ]
    unique_codes = {meta["code"] for meta in corpus_ingest.HC_COURT_CATALOG.values()}
    assert len(unique_codes) == 25

    boot = bootstrap_company(client)
    headers = auth_headers(str(boot["access_token"]))
    with get_session_factory()() as session:
        doc = AuthorityDocument(
            source="ecourts-hc",
            adapter_name="bulk-s3",
            court_name="High Court of Delhi",
            forum_level="high_court",
            document_type="judgment",
            title="Coverage Test Judgment",
            decision_date=date(2025, 6, 15),
            canonical_key="coverage-test-delhi-1",
            summary="Summary text",
            document_text="Full judgment body.",
            extracted_char_count=19,
            structured_version=1,
        )
        session.add(doc)
        session.flush()
        session.add(
            AuthorityDocumentChunk(
                authority_document_id=doc.id,
                chunk_index=0,
                content="Full judgment body.",
                token_count=3,
                embedding_model="voyage-law-2",
                embedding_dimensions=1024,
            )
        )
        session.add(
            AuthorityDocument(
                source="live-scraper",
                adapter_name="scraper",
                court_name="High Court of India",
                forum_level="high_court",
                document_type="judgment",
                title="Misfiled Generic Row",
                canonical_key="coverage-test-misfiled-1",
                summary="Summary",
            )
        )
        session.commit()

    resp = client.get("/api/authorities/coverage", headers=headers)
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["high_court_catalog_count"] == 25
    assert body["covered_high_courts_count"] == 1
    assert body["missing_high_courts_count"] == 24
    assert "Gauhati High Court" in body["missing_high_courts"]
    assert "Delhi High Court" not in body["missing_high_courts"]

    delhi_row = next(row for row in body["high_courts"] if row["court_name"] == "Delhi High Court")
    assert delhi_row["document_count"] == 1
    assert delhi_row["embedded_chunk_count"] == 1
    assert delhi_row["layer2_structured_count"] == 1
    assert delhi_row["coverage_status"] == "embedded"

    misfiled = next(
        row for row in body["other_courts"] if row["court_name"] == "High Court of India"
    )
    assert misfiled["document_count"] == 1

    # All 25 High Courts normalize cleanly across live-scraper variants
    assert (
        auth_svc.normalize_high_court_name("High Court of Judicature at Allahabad")
        == "Allahabad High Court"
    )
    assert (
        auth_svc.normalize_high_court_name("Gauhati High Court, Kohima Bench")
        == "Gauhati High Court"
    )
    assert auth_svc.normalize_high_court_name("High Court of India") is None


def test_bench_balanced_sampling_prevents_alphabetical_bench_starvation() -> None:
    prefix = "data/pdf/year=2025/court=27_1"
    keys = [
        *(f"{prefix}/bench=aurangabad/HCBM030000{i:02d}.pdf" for i in range(10)),
        *(f"{prefix}/bench=nagpur/HCBM040000{i:02d}.pdf" for i in range(10)),
        *(f"{prefix}/bench=principal/HCBM010000{i:02d}.pdf" for i in range(10)),
    ]
    selected = corpus_ingest.select_bench_balanced_keys(keys, limit=6)
    assert len(selected) == 6
    benches = [corpus_ingest._bench_bucket_for_s3_key(k) for k in selected]
    assert benches.count("aurangabad") == 2
    assert benches.count("nagpur") == 2
    assert benches.count("principal") == 2


# ---------------------------------------------------------------------------
# Track C — Gemini 4 Neon cross-provider drafting router & citation guards
# ---------------------------------------------------------------------------


def test_cross_provider_drafting_routes_to_gemini_4_neon_while_keeping_openai_for_fast_tasks(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    captured_gemini: list[dict[str, object]] = []
    captured_openai: list[dict[str, object]] = []

    class _StubGemini:
        def __init__(self, **kwargs):
            captured_gemini.append(kwargs)
            self.model = str(kwargs["model"])
            self.name = "gemini"
            self._thinking_level = kwargs.get("thinking_level")
            self._managed = bool(kwargs.get("project"))

    class _StubOpenAI:
        def __init__(self, **kwargs):
            captured_openai.append(kwargs)
            self.model = str(kwargs["model"])
            self.name = "openai"
            self.timeout_seconds = float(kwargs.get("timeout_seconds", 60.0))
            self._budget_retry_count = int(kwargs.get("max_retries", 0))

    monkeypatch.setenv("CASEOPS_LLM_PROVIDER", "openai")
    monkeypatch.setenv("CASEOPS_LLM_API_KEY", "sk-openai-test")
    monkeypatch.setenv("CASEOPS_LLM_MODEL", "gpt-5.1")
    monkeypatch.setenv("CASEOPS_LLM_PROVIDER_DRAFTING", "gemini")
    monkeypatch.setenv("CASEOPS_LLM_MODEL_DRAFTING", "gemini-4-neon")
    monkeypatch.setenv("CASEOPS_LLM_GEMINI_API_KEY", "gemini-test-key")
    monkeypatch.setenv("CASEOPS_LLM_REASONING_EFFORT_DRAFTING", "high")
    monkeypatch.setattr("caseops_api.services.llm.GeminiProvider", _StubGemini)
    monkeypatch.setattr("caseops_api.services.llm.OpenAIProvider", _StubOpenAI)
    get_settings.cache_clear()
    try:
        drafter = build_provider(purpose=PURPOSE_DRAFTING)
        assistant = build_provider(purpose=PURPOSE_ASSISTANT)

        assert isinstance(drafter, AvailabilityFallbackProvider)
        assert drafter.primary.name == "gemini"
        assert drafter.primary.model == "gemini-4-neon"
        assert drafter.fallback_model == "gpt-5.1"
        assert captured_gemini[0]["api_key"] == "gemini-test-key"
        assert captured_gemini[0]["thinking_level"] == "high"
        assert assistant.name == "openai"
        assert assistant.model == "gpt-5.1"
        assert captured_openai[0]["api_key"] == "sk-openai-test"

        # Verify Gemini 4 request kwargs omit temperature and apply thinking_level=high
        real_gemini = object.__new__(GeminiProvider)
        real_gemini.model = "gemini-4-neon"
        real_gemini._thinking_level = "high"
        real_gemini._managed = False
        req = real_gemini._request_kwargs(
            [
                LLMMessage(role="system", content="Draft strictly from authorities."),
                LLMMessage(role="user", content="Draft bail application."),
            ],
            temperature=0.1,
            max_tokens=16384,
        )
        assert req["model"] == "gemini-4-neon"
        assert "temperature" not in req["config"]
        assert req["config"]["thinking_config"] == {"thinking_level": "high"}
    finally:
        get_settings.cache_clear()


def test_gemini_drafting_refuses_to_leak_openai_api_key_when_gemini_creds_missing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("CASEOPS_LLM_PROVIDER", "openai")
    monkeypatch.setenv("CASEOPS_LLM_API_KEY", "sk-openai-only")
    monkeypatch.setenv("CASEOPS_LLM_PROVIDER_DRAFTING", "gemini")
    monkeypatch.setenv("CASEOPS_LLM_MODEL_DRAFTING", "gemini-4-neon")
    monkeypatch.delenv("CASEOPS_LLM_GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("CASEOPS_LLM_GEMINI_PROJECT", raising=False)
    get_settings.cache_clear()
    try:
        with pytest.raises(LLMProviderError, match="CASEOPS_LLM_GEMINI_API_KEY"):
            build_provider(purpose=PURPOSE_DRAFTING)
    finally:
        get_settings.cache_clear()


def test_inline_citation_hallucination_scanner_and_tenant_policy_draft_normalization(
    client: TestClient,
) -> None:
    supplied = ["2024 INSC 120", "2023:DHC:5544"]
    clean_body = (
        "In [2024 INSC 120], the Supreme Court reiterated bail parity. "
        "See also [2023:DHC:5544] and [W.P.(C) No. ___ / 2026] and [citation needed]."
    )
    assert check_unverified_inline_citations(clean_body, supplied) == []

    hallucinated_body = (
        "Reliance is placed on [2024 INSC 120] and fabricated [2025 INSC 9999] "
        "alongside [(2022) 9 SCC 888]."
    )
    findings = run_validators(hallucinated_body, ["2024 INSC 120"], allowed_citations=supplied)
    blockers = [f for f in findings if f.code == "citation.unverified_inline_reference"]
    assert len(blockers) == 1
    assert blockers[0].severity == "blocker"
    assert "2025 INSC 9999" in blockers[0].message
    assert "(2022) 9 SCC 888" in blockers[0].message

    # TenantAIPolicy.is_model_allowed must enforce allowed_drafting for purpose="draft" too
    boot = bootstrap_company(client)
    company_id = str(boot["company"]["id"])
    with get_session_factory()() as session:
        session.add(
            TenantAIPolicy(
                company_id=company_id,
                allowed_models_drafting_json='["gemini-4-neon"]',
            )
        )
        session.commit()
        policy = resolve_tenant_policy(session, company_id=company_id)
        assert is_model_allowed(policy, purpose="draft", model="gemini-4-neon") is True
        assert is_model_allowed(policy, purpose="draft", model="gpt-5.1") is False
        assert is_model_allowed(policy, purpose="drafting", model="gpt-5.1") is False


def test_drafting_llm_self_corrects_unverified_inline_citation_in_one_bounded_retry(
    client: TestClient,
) -> None:
    calls: list[list[LLMMessage]] = []

    class _HallucinatingThenGroundedLLM:
        name = "gemini"
        model = "gemini-4-neon"
        timeout_seconds = 60.0

        def generate(self, messages: list[LLMMessage], **kwargs) -> LLMCompletion:
            calls.append(list(messages))
            if len(calls) == 1:
                payload = {
                    "body": (
                        "1. Petitioner relies on [2024 INSC 120] and fabricated [2025 INSC 8888]."
                    ),
                    "cited_authorities": ["2024 INSC 120"],
                    "rationale": "Initial draft",
                }
            else:
                payload = {
                    "body": "1. Petitioner relies strictly on [2024 INSC 120].",
                    "cited_authorities": ["2024 INSC 120"],
                    "rationale": "Removed unverified citation on retry",
                }
            return LLMCompletion(
                text=json.dumps(payload),
                model=self.model,
                provider=self.name,
                prompt_tokens=100,
                completion_tokens=50,
                latency_ms=10,
            )

    with get_session_factory()() as session:
        draft_resp, completion = drafting_svc._run_drafting_llm(
            session,
            llm=_HallucinatingThenGroundedLLM(),  # type: ignore[arg-type]
            messages=[
                LLMMessage(role="system", content="Draft strictly from supplied authorities."),
                LLMMessage(role="user", content="Draft bail application citing [2024 INSC 120]."),
            ],
            llm_context=LLMCallContext(
                tenant_id="test-company",
                purpose=PURPOSE_DRAFTING,
            ),
            allowed_citations=["2024 INSC 120"],
        )
    assert len(calls) == 2
    assert "2025 INSC 8888" in calls[1][-1].content
    assert "2025 INSC 8888" not in draft_resp.body
    assert "[2024 INSC 120]" in draft_resp.body
    assert completion.model == "gemini-4-neon"


def test_managed_vertex_gemini_4_neon_drafting_and_openai_fallback_provenance(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from caseops_api.services.llm_types import (
        LLMResponseFormatError,
        LLMTransientProviderError,
    )

    captured_gemini: list[dict[str, object]] = []

    class _ManagedVertexGemini:
        name = "gemini"

        def __init__(self, **kwargs):
            captured_gemini.append(kwargs)
            self.model = str(kwargs["model"])
            self._managed = bool(kwargs.get("project"))

        def generate(self, messages, **kwargs):
            raise LLMTransientProviderError("Vertex temporarily unavailable.")

    class _RejectingOpenAIFallback:
        name = "openai"

        def __init__(self, **kwargs):
            self.model = str(kwargs["model"])
            self.timeout_seconds = float(kwargs.get("timeout_seconds", 60.0))
            self._budget_retry_count = int(kwargs.get("max_retries", 0))

        def generate(self, messages, **kwargs):
            raise LLMResponseFormatError("OpenAI fallback returned malformed JSON.")

    monkeypatch.setenv("CASEOPS_LLM_PROVIDER", "openai")
    monkeypatch.setenv("CASEOPS_LLM_API_KEY", "sk-openai-test")
    monkeypatch.setenv("CASEOPS_LLM_MODEL", "gpt-5.1")
    monkeypatch.setenv("CASEOPS_LLM_PROVIDER_DRAFTING", "gemini")
    monkeypatch.setenv("CASEOPS_LLM_MODEL_DRAFTING", "gemini-4-neon")
    monkeypatch.setenv("CASEOPS_LLM_GEMINI_PROJECT", "perfect-period-305406")
    monkeypatch.setenv("CASEOPS_LLM_GEMINI_LOCATION", "global")
    monkeypatch.setenv("CASEOPS_LLM_REASONING_EFFORT_DRAFTING", "high")
    monkeypatch.delenv("CASEOPS_LLM_GEMINI_API_KEY", raising=False)
    monkeypatch.setattr("caseops_api.services.llm.GeminiProvider", _ManagedVertexGemini)
    monkeypatch.setattr("caseops_api.services.llm.OpenAIProvider", _RejectingOpenAIFallback)
    get_settings.cache_clear()
    try:
        drafter = build_provider(purpose=PURPOSE_DRAFTING)
        assert isinstance(drafter, AvailabilityFallbackProvider)
        assert drafter.fallback_provider == "openai"
        assert drafter.fallback_model == "gpt-5.1"
        assert captured_gemini[0]["api_key"] is None
        assert captured_gemini[0]["project"] == "perfect-period-305406"
        assert captured_gemini[0]["location"] == "global"
        assert captured_gemini[0]["thinking_level"] == "high"

        with pytest.raises(LLMResponseFormatError):
            drafter.generate([LLMMessage(role="user", content="Draft petition.")])
        # Provenance must reflect the OpenAI fallback, never hardcoded 'gemini'.
        assert (drafter.name, drafter.model) == ("openai", "gpt-5.1")
    finally:
        get_settings.cache_clear()


def test_voyage_daily_cap_exceeded_stops_corpus_ingest_immediately(
    client: TestClient,
    tmp_path,
) -> None:
    from caseops_api.services.voyage_usage import VoyageDailyCapExceeded
    from tests.test_authority_viewer_20261203 import _PAGES, _multi_page_pdf

    pdf_bytes = _multi_page_pdf(_PAGES)
    (tmp_path / "GJHC240000012025_1_2025-01-10.pdf").write_bytes(pdf_bytes)
    (tmp_path / "GJHC240000022025_1_2025-01-11.pdf").write_bytes(pdf_bytes)

    embed_calls = 0

    class _CappedEmbedder:
        name = "voyage"
        model = "voyage-4-large"
        dimensions = 1024

        def embed(self, texts, *, input_type="document"):
            nonlocal embed_calls
            embed_calls += 1
            raise VoyageDailyCapExceeded("Voyage daily-cap exceeded: spent=$20.00 >= cap=$20.00")

    with get_session_factory()() as session:
        summary = corpus_ingest.ingest_local_directory(
            session,
            directory=tmp_path,
            court="hc",
            forum_level="high_court",
            year=2025,
            embedding_provider=_CappedEmbedder(),
            court_display="Gujarat High Court",
        )
    assert summary.stop_reason == "voyage_daily_cap_exceeded"
    assert embed_calls == 1
    assert summary.inserted_documents == 0
    assert summary.failed_files == 0


def test_probe_vertex_gemini_handles_ok_denied_and_not_found(capsys) -> None:
    from types import SimpleNamespace

    from caseops_api.scripts import probe_vertex_gemini

    class _ApiErr(RuntimeError):
        def __init__(self, msg: str, code: int) -> None:
            super().__init__(msg)
            self.code = code

    def _ok_client(**kwargs):
        assert kwargs["vertexai"] is True
        assert kwargs["project"] == "perfect-period-305406"
        assert kwargs["location"] == "global"
        assert kwargs["http_options"]["api_version"] == "v1"
        return SimpleNamespace(
            models=SimpleNamespace(
                count_tokens=lambda *, model, contents: SimpleNamespace(total_tokens=9)
            )
        )

    ok_result = probe_vertex_gemini.probe_vertex_model(
        project="perfect-period-305406",
        location="global",
        model="gemini-4-neon",
        client_factory=_ok_client,
    )
    assert ok_result["status"] == "ok"
    assert ok_result["total_tokens"] == 9
    assert ok_result["http_status"] == 200

    def _not_found_primary_ok_fallback(**kwargs):
        def _count(*, model, contents):
            if model == "gemini-4-neon":
                raise _ApiErr("Model not found", 404)
            return SimpleNamespace(total_tokens=8)

        return SimpleNamespace(models=SimpleNamespace(count_tokens=_count))

    nf_result = probe_vertex_gemini.probe_vertex_model(
        project="perfect-period-305406",
        location="global",
        model="gemini-4-neon",
        client_factory=_not_found_primary_ok_fallback,
    )
    assert nf_result["status"] == "not_found"
    assert nf_result["http_status"] == 404
    assert nf_result["fallback_probe_model"] == "gemini-3.8-flash"
    assert nf_result["fallback_probe_status"] == "ok"

    def _denied_both(**kwargs):
        def _count(*, model, contents):
            raise _ApiErr("PERMISSION_DENIED: missing aiplatform.endpoints.predict", 403)

        return SimpleNamespace(models=SimpleNamespace(count_tokens=_count))

    denied_result = probe_vertex_gemini.probe_vertex_model(
        project="perfect-period-305406",
        location="global",
        model="gemini-4-neon",
        client_factory=_denied_both,
    )
    assert denied_result["status"] == "denied"
    assert denied_result["http_status"] == 403
    assert denied_result["fallback_probe_status"] == "denied"


def test_ingest_missing_hcs_job_prioritizes_missing_courts_and_stops_on_budget_or_disk(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path,
) -> None:
    from caseops_api.db.models import AuthorityDocumentType
    from caseops_api.scripts import ingest_missing_hcs_job
    from caseops_api.services.corpus_ingest import IngestionSummary
    from caseops_api.services.embeddings import MockProvider

    # Seed one doc for Gujarat so Kerala (0 docs) is prioritized ahead of Gujarat.
    with get_session_factory()() as session:
        session.add(
            AuthorityDocument(
                source="ecourts-hc",
                adapter_name="corpus-ingest",
                court_name="Gujarat High Court",
                forum_level="high_court",
                document_type=AuthorityDocumentType.JUDGMENT,
                title="Seeded Gujarat Case v State",
                canonical_key="hc|2025|seeded-gj",
                source_reference="GJHC240000012025.pdf",
                summary="Seeded Gujarat summary.",
                document_text="Seeded Gujarat judgment.",
            )
        )
        session.commit()

    seen: list[tuple[str, int, bool]] = []

    def _fake_ingest(session, *, year, hc_courts, bench_balanced, **kwargs):
        code, display = hc_courts[0]
        seen.append((display, year, bench_balanced))
        if display == "Kerala High Court":
            return IngestionSummary(inserted_documents=5, inserted_chunks=20)
        if display == "Punjab and Haryana High Court":
            raise RuntimeError("transient S3 error for one court")
        return IngestionSummary(
            inserted_documents=0,
            inserted_chunks=0,
            stop_reason="voyage_daily_cap_exceeded",
        )

    monkeypatch.setattr(ingest_missing_hcs_job, "ingest_hc_from_s3", _fake_ingest)

    res = ingest_missing_hcs_job.run_missing_hc_ingest(
        courts=("gujarat", "kerala", "punjab", "sikkim"),
        wave1_years=(2025,),
        wave1_target_docs=10,
        wave1_limit=10,
        wave1_only=True,
        embedding_provider=MockProvider(dimensions=1024),
        session_factory=get_session_factory(),
        base_temp_root=tmp_path,
    )
    # 0-doc courts (Kerala, Punjab, Sikkim) run before partially-covered Gujarat;
    # Punjab's transient error does not block Sikkim; Sikkim's cap stop halts Gujarat.
    assert [row[0] for row in seen] == [
        "Kerala High Court",
        "Punjab and Haryana High Court",
        "Sikkim High Court",
    ]
    assert all(row[2] is True for row in seen)
    assert res["stop_reason"] == "voyage_daily_cap_exceeded"
    assert res["total_inserted_documents"] == 5
    assert res["total_failed_files"] == 1


def test_gemini_4_neon_reserves_hard_cap_and_falls_back_to_openai_when_exhausted(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path,
) -> None:
    import asyncio

    from google import genai
    from google.auth.credentials import AnonymousCredentials
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker
    from sqlalchemy.pool import NullPool

    from caseops_api.core.automated_test_context import (
        reset_automated_test_request,
        set_automated_test_request,
    )
    from caseops_api.db.ai_spend_models import AiGeminiSpendAdmission, AiGeminiSpendMonth
    from caseops_api.db.session import CaseOpsSession
    from caseops_api.services import gemini_spend_cap, llm
    from caseops_api.services.ai_money_budget import AiMoneyBudgetError

    ledger = create_engine(
        "sqlite+pysqlite:///" + str(tmp_path / "gemini4-cap.sqlite"), poolclass=NullPool
    )
    AiGeminiSpendMonth.__table__.create(ledger)
    AiGeminiSpendAdmission.__table__.create(ledger)
    ledger_factory = sessionmaker(bind=ledger, class_=CaseOpsSession, expire_on_commit=False)
    monkeypatch.setattr(gemini_spend_cap, "get_session_factory", lambda: ledger_factory)

    gemini_requests: list[httpx.Request] = []
    openai_calls: list[dict[str, object]] = []
    clients: list[object] = []

    def _transport(request: httpx.Request) -> httpx.Response:
        gemini_requests.append(request)
        text = '{"body":"Draft text","citations":[],"summary":"ok"}'
        return httpx.Response(
            200,
            json={
                "candidates": [
                    {
                        "content": {
                            "role": "model",
                            "parts": [{"text": text}],
                        },
                        "finishReason": "STOP",
                    }
                ],
                "usageMetadata": {
                    "promptTokenCount": 20,
                    "candidatesTokenCount": 15,
                    "thoughtsTokenCount": 10,
                },
            },
        )

    mock_transport = httpx.MockTransport(_transport)
    http_client = httpx.Client(transport=mock_transport, trust_env=False)
    async_http = httpx.AsyncClient(transport=mock_transport, trust_env=False)
    real_client = genai.Client

    def _client_factory(**kwargs):
        options = dict(kwargs.pop("http_options", {}))
        options.update(
            base_url="https://caseops-gemini4-cap.invalid",
            httpx_client=http_client,
            httpx_async_client=async_http,
        )
        kwargs.setdefault("vertexai", False)
        if kwargs["vertexai"]:
            creds = AnonymousCredentials()
            creds.token = "offline-token"
            kwargs["credentials"] = creds
        c = real_client(**kwargs, http_options=options)
        clients.append(c)
        return c

    class _StubOpenAI:
        name = "openai"

        def __init__(self, **kwargs):
            self.model = str(kwargs["model"])
            self.timeout_seconds = float(kwargs.get("timeout_seconds", 60.0))
            self._budget_retry_count = int(kwargs.get("max_retries", 0))

        def generate(self, messages, **kwargs):
            openai_calls.append({"model": self.model, "count": len(messages)})
            return LLMCompletion(
                text='{"body":"Fallback OpenAI draft","citations":[],"summary":"ok"}',
                provider="openai",
                model=self.model,
                prompt_tokens=12,
                completion_tokens=18,
                latency_ms=5,
            )

    monkeypatch.setattr(genai, "Client", _client_factory)
    monkeypatch.setattr(llm, "OpenAIProvider", _StubOpenAI)
    monkeypatch.setenv("CASEOPS_LLM_PROVIDER", "openai")
    monkeypatch.setenv("CASEOPS_LLM_API_KEY", "sk-openai-prepaid")
    monkeypatch.setenv("CASEOPS_LLM_MODEL", "gpt-5.1")
    monkeypatch.setenv("CASEOPS_LLM_PROVIDER_DRAFTING", "gemini")
    monkeypatch.setenv("CASEOPS_LLM_MODEL_DRAFTING", "gemini-4-neon")
    monkeypatch.setenv("CASEOPS_LLM_GEMINI_PROJECT", "perfect-period-305406")
    monkeypatch.setenv("CASEOPS_LLM_GEMINI_LOCATION", "global")
    monkeypatch.setenv("CASEOPS_LLM_REASONING_EFFORT_DRAFTING", "high")
    monkeypatch.delenv("CASEOPS_LLM_GEMINI_API_KEY", raising=False)
    get_settings.cache_clear()

    token = set_automated_test_request(None)
    try:
        # 1. Under the INR 10,000/month cap, gemini-4-neon reserves before transport and answers.
        drafter = build_provider(purpose=PURPOSE_DRAFTING)
        assert isinstance(drafter, AvailabilityFallbackProvider)
        comp = drafter.generate(
            [LLMMessage(role="user", content="Draft a bail petition.")], max_tokens=2048
        )
        assert (comp.provider, comp.model) == ("gemini", "gemini-4-neon")
        assert len(gemini_requests) == 1
        assert len(openai_calls) == 0
        with ledger_factory() as session:
            admissions = session.scalars(select(AiGeminiSpendAdmission)).all()
            assert len(admissions) == 1
            assert admissions[0].model == "gemini-4-neon"
            assert admissions[0].upper_bound_minor > 0

        # 2. Exhaust INR 10,000 monthly Gemini ledger -> zero Gemini HTTP, auto OpenAI fallback.
        with ledger_factory() as session:
            month_row = session.scalars(select(AiGeminiSpendMonth)).one()
            month_row.admitted_minor = gemini_spend_cap.MONTHLY_CAP_MINOR
            session.commit()

        drafter_capped = build_provider(purpose=PURPOSE_DRAFTING)
        fallback_comp = drafter_capped.generate(
            [LLMMessage(role="user", content="Draft a writ petition.")], max_tokens=2048
        )
        assert (fallback_comp.provider, fallback_comp.model) == ("openai", "gpt-5.1")
        assert (drafter_capped.name, drafter_capped.model) == ("openai", "gpt-5.1")
        assert len(gemini_requests) == 1  # No Gemini network call was sent after cap hit!
        assert len(openai_calls) == 1

        # 3. Tenant policy disallowing OpenAI fallback must not be bypassed on Gemini cap hit.
        policy_token = llm._fallback_policy_permits.set(False)
        try:
            drafter_policy_blocked = build_provider(purpose=PURPOSE_DRAFTING)
            with pytest.raises(gemini_spend_cap.GeminiAllowanceError, match="allowance is used up"):
                drafter_policy_blocked.generate(
                    [LLMMessage(role="user", content="Draft a reply.")], max_tokens=2048
                )
        finally:
            llm._fallback_policy_permits.reset(policy_token)
        assert len(openai_calls) == 1

        # 4. Non-allowance AiMoneyBudgetError (ledger unavailable) fails closed without fallback.
        def _broken_factory():
            raise AiMoneyBudgetError("Gemini spending controls are unavailable.")

        monkeypatch.setattr(gemini_spend_cap, "get_session_factory", _broken_factory)
        drafter_ledger_err = build_provider(purpose=PURPOSE_DRAFTING)
        with pytest.raises(AiMoneyBudgetError, match="unavailable"):
            drafter_ledger_err.generate(
                [LLMMessage(role="user", content="Draft notice.")], max_tokens=2048
            )
        assert len(openai_calls) == 1
    finally:
        reset_automated_test_request(token)
        get_settings.cache_clear()
        for c in clients:
            c.close()
        http_client.close()
        asyncio.run(async_http.aclose())
        ledger.dispose()


