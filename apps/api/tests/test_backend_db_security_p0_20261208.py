"""Regression tests for Wave 1 / PR #3 P0 backend runtime, security & DB fixes."""

from __future__ import annotations

import asyncio
import inspect
import sys
from datetime import UTC, datetime, timedelta
from types import ModuleType, SimpleNamespace

import httpx
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import event, select, text
from starlette.requests import Request

from caseops_api.api.routes import auth as auth_routes
from caseops_api.api.routes import platform_console as platform_console_routes
from caseops_api.core.cookies import SESSION_COOKIE
from caseops_api.core.native_auth import create_native_access_token
from caseops_api.core.rate_limit import tenant_aware_key
from caseops_api.core.security import create_access_token, hash_password
from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    Company,
    CompanyType,
    MatterAttachment,
    MatterAttachmentChunk,
    MembershipRole,
    PlatformAdminMembership,
)
from caseops_api.db.session import (
    _proven_read_statement,
    get_engine,
    get_session_factory,
)
from caseops_api.services import authorities as authorities_service
from caseops_api.services import case_tracking, gcp_metadata
from caseops_api.services import embeddings as embeddings_service
from caseops_api.services import identity as identity_service
from caseops_api.services import llm as llm_service
from caseops_api.services import matters as matters_service
from caseops_api.services.assignment_memberships import (
    lock_company_memberships_for_assignment,
    lock_user_for_membership_deactivation,
)
from caseops_api.services.case_tracking_providers import CaseSearchQuery
from caseops_api.services.http_retries import (
    DEFAULT_SAFE_HTTP_TIMEOUT_SECONDS,
    request_with_retries,
)
from tests.test_auth_company import auth_headers, bootstrap_company


def _make_request(
    *,
    headers: dict[str, str] | None = None,
    cookies: dict[str, str] | None = None,
    client_ip: str = "10.0.0.10",
) -> Request:
    raw_headers: list[tuple[bytes, bytes]] = []
    for k, v in (headers or {}).items():
        raw_headers.append((k.lower().encode("latin-1"), v.encode("latin-1")))
    if cookies:
        cookie_str = "; ".join(f"{k}={v}" for k, v in cookies.items())
        raw_headers.append((b"cookie", cookie_str.encode("latin-1")))
    scope = {
        "type": "http",
        "method": "POST",
        "path": "/api/ai/test",
        "headers": raw_headers,
        "client": (client_ip, 50000),
    }
    return Request(scope)


# ---------------------------------------------------------------------------
# 2. Cookie-auth rate-limit bucketing (tenant_aware_key)
# ---------------------------------------------------------------------------


def test_tenant_aware_key_separates_cookie_users_behind_same_nat(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("CASEOPS_AUTH_SECRET", "rate-limit-test-secret-at-least-32-bytes")
    get_settings.cache_clear()

    tok_a = create_access_token(
        user_id="user-a",
        company_id="company-1",
        membership_id="mem-a",
        role=MembershipRole.MEMBER,
    )
    tok_b = create_access_token(
        user_id="user-b",
        company_id="company-1",
        membership_id="mem-b",
        role=MembershipRole.MEMBER,
    )

    req_a = _make_request(cookies={SESSION_COOKIE: tok_a}, client_ip="203.0.113.5")
    req_b = _make_request(cookies={SESSION_COOKIE: tok_b}, client_ip="203.0.113.5")
    req_a_bearer = _make_request(
        headers={"Authorization": f"Bearer {tok_a}"},
        client_ip="198.51.100.9",
    )

    key_a = tenant_aware_key(req_a)
    key_b = tenant_aware_key(req_b)
    key_a_bearer = tenant_aware_key(req_a_bearer)

    assert key_a.startswith("tk:")
    assert key_b.startswith("tk:")
    assert key_a != key_b
    # Cookie and Bearer for the same membership resolve to the same bucket.
    assert key_a == key_a_bearer
    # Neither raw credentials nor raw tenant/membership IDs leak into keys.
    assert tok_a not in key_a
    assert "company-1" not in key_a
    assert "mem-a" not in key_a


def test_tenant_aware_key_handles_native_tokens_and_rejects_forged_cookies(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("CASEOPS_ENV", "local")
    monkeypatch.setenv("CASEOPS_AUTH_SECRET", "rate-limit-native-secret-at-least-32-bytes")
    get_settings.cache_clear()

    now = datetime.now(UTC)
    native_tok = create_native_access_token(
        session_id="ns-1",
        user_id="user-n",
        company_id="company-n",
        membership_id="mem-n",
        issued_at=now,
        expires_at=now + timedelta(minutes=15),
    )
    native_req = _make_request(
        headers={"Authorization": f"Bearer {native_tok}"},
        client_ip="192.0.2.1",
    )
    assert tenant_aware_key(native_req).startswith("tk:")

    # Forged cookie or bearer token MUST NOT invent arbitrary rate-limit buckets.
    forged_cookie_req = _make_request(
        cookies={SESSION_COOKIE: "not-a-valid-jwt"},
        client_ip="192.0.2.99",
    )
    forged_bearer_req = _make_request(
        headers={"Authorization": "Bearer not-a-valid-jwt"},
        client_ip="192.0.2.99",
    )
    # Invalid Bearer alongside a valid cookie MUST NOT fall back to cookie bucket.
    valid_cookie = create_access_token(
        user_id="user-v",
        company_id="company-v",
        membership_id="mem-v",
        role=MembershipRole.MEMBER,
    )
    forged_bearer_with_valid_cookie = _make_request(
        cookies={SESSION_COOKIE: valid_cookie},
        headers={"Authorization": "Bearer not-a-valid-jwt"},
        client_ip="192.0.2.99",
    )
    anon_req = _make_request(client_ip="192.0.2.99")
    assert tenant_aware_key(forged_cookie_req) == "ip:192.0.2.99"
    assert tenant_aware_key(forged_bearer_req) == "ip:192.0.2.99"
    assert tenant_aware_key(forged_bearer_with_valid_cookie) == "ip:192.0.2.99"
    assert tenant_aware_key(anon_req) == "ip:192.0.2.99"


# ---------------------------------------------------------------------------
# 3. Synchronous execution instead of post-response BackgroundTasks
# ---------------------------------------------------------------------------


def test_auth_and_platform_console_routes_do_not_use_background_tasks() -> None:
    for fn in (
        auth_routes.login,
        platform_console_routes.start_reset,
        platform_console_routes.resend_invitation,
    ):
        sig = inspect.signature(fn)
        assert "background" not in sig.parameters
        assert "background_tasks" not in sig.parameters
        source = inspect.getsource(fn)
        assert "add_task(" not in source


def test_console_mail_timing_floor_pads_only_when_auth_mail_active(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    slept: list[float] = []
    monkeypatch.setattr(platform_console_routes.time, "sleep", slept.append)
    monkeypatch.setattr(platform_console_routes.time, "monotonic", lambda: 100.01)
    monkeypatch.setattr(platform_console_routes.secrets, "randbelow", lambda _n: 50)

    monkeypatch.setattr(
        platform_console_routes.console, "auth_mail_delivery_enabled", lambda *, automated: False
    )
    platform_console_routes._pace_console_mail_response(100.0, automated=False)
    assert slept == []

    monkeypatch.setattr(
        platform_console_routes.console, "auth_mail_delivery_enabled", lambda *, automated: True
    )
    platform_console_routes._pace_console_mail_response(100.0, automated=False)
    assert len(slept) == 1
    assert slept[0] == pytest.approx(0.39, abs=1e-6)


# ---------------------------------------------------------------------------
# 4. Eliminate double scrypt hashing on normal login
# ---------------------------------------------------------------------------


def test_authenticate_user_verifies_password_once_when_hash_unchanged(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    bootstrap_company(client)
    verify_calls = 0
    original_verify = identity_service.verify_password

    def counting_verify(password: str, stored_hash: str) -> bool:
        nonlocal verify_calls
        verify_calls += 1
        return original_verify(password, stored_hash)

    monkeypatch.setattr(identity_service, "verify_password", counting_verify)

    with get_session_factory()() as session:
        auth = identity_service.authenticate_user(
            session,
            email="owner@asterlegal.in",
            password="FoundersPass123!",
            company_slug="aster-legal",
        )
    assert auth.access_token
    assert verify_calls == 1


def test_authenticate_user_rechecks_password_when_hash_changes_concurrently(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    bootstrap = bootstrap_company(client)
    company_id = str(bootstrap["company"]["id"])
    membership_id = str(bootstrap["membership"]["id"])
    factory = get_session_factory()

    verify_calls = 0
    original_verify = identity_service.verify_password

    def counting_verify(password: str, stored_hash: str) -> bool:
        nonlocal verify_calls
        verify_calls += 1
        return original_verify(password, stored_hash)

    monkeypatch.setattr(identity_service, "verify_password", counting_verify)

    original_issue = identity_service.issue_auth_session_under_fence

    def mutate_hash_before_fence(session, **kwargs):
        with factory() as reset_session:
            membership = lock_company_memberships_for_assignment(
                reset_session,
                company_id=company_id,
                membership_ids=(membership_id,),
            )[membership_id]
            user = lock_user_for_membership_deactivation(
                reset_session,
                membership=membership,
            )
            user.password_hash = hash_password("ConcurrentNewPass123!")
            reset_session.commit()
        return original_issue(session, **kwargs)

    monkeypatch.setattr(
        identity_service,
        "issue_auth_session_under_fence",
        mutate_hash_before_fence,
    )

    with factory() as session, pytest.raises(HTTPException) as exc_info:
        identity_service.authenticate_user(
            session,
            email="owner@asterlegal.in",
            password="FoundersPass123!",
            company_slug="aster-legal",
        )
    assert exc_info.value.status_code == 401
    assert verify_calls == 2


# ---------------------------------------------------------------------------
# 5. pgvector SET LOCAL hnsw.ef_search = 200 on PostgreSQL, skipped on SQLite
# ---------------------------------------------------------------------------


def test_pgvector_prefilter_sets_hnsw_ef_search_on_postgres_only() -> None:
    assert _proven_read_statement(text("SET LOCAL hnsw.ef_search = 200")) is True

    class _FakeSession:
        def __init__(self, dialect_name: str) -> None:
            self.bind = SimpleNamespace(dialect=SimpleNamespace(name=dialect_name))
            self.executed: list[object] = []

        def get_bind(self):
            return self.bind

        def execute(self, statement):
            self.executed.append(statement)
            return SimpleNamespace(all=lambda: [])

        def rollback(self) -> None:
            return None

    pg_session = _FakeSession("postgresql")
    hits = authorities_service._pg_prefilter_document_hits(
        pg_session,  # type: ignore[arg-type]
        query_vector=[0.1, 0.2, 0.3],
        forum_level=None,
        court_name=None,
        document_type=None,
        limit=10,
    )
    assert hits == []
    assert len(pg_session.executed) == 2
    assert str(pg_session.executed[0]) == "SET LOCAL hnsw.ef_search = 200"

    sqlite_session = _FakeSession("sqlite")
    sqlite_hits = authorities_service._pg_prefilter_document_hits(
        sqlite_session,  # type: ignore[arg-type]
        query_vector=[0.1, 0.2, 0.3],
        forum_level=None,
        court_name=None,
        document_type=None,
        limit=10,
    )
    assert sqlite_hits == []
    assert len(sqlite_session.executed) == 1
    assert "ef_search" not in str(sqlite_session.executed[0])


# ---------------------------------------------------------------------------
# 6. Dead MatterAttachment.chunks eager load & locked-child loads removed
# ---------------------------------------------------------------------------


def test_matter_workspace_and_note_write_do_not_eager_load_attachment_chunks(
    client: TestClient,
) -> None:
    bootstrap = bootstrap_company(client)
    token = str(bootstrap["access_token"])
    created = client.post(
        "/api/matters",
        headers=auth_headers(token),
        json={
            "matter_code": "CHUNK-OPT-001",
            "title": "Chunk Eager Load Check",
            "practice_area": "Civil",
            "forum_level": "high_court",
        },
    )
    assert created.status_code == 200, created.text
    matter_id = str(created.json()["id"])

    with get_session_factory()() as session:
        attachment = MatterAttachment(
            matter_id=matter_id,
            uploaded_by_membership_id=str(bootstrap["membership"]["id"]),
            original_filename="pleading.txt",
            content_type="text/plain",
            size_bytes=42,
            sha256_hex="a" * 64,
            storage_key="synthetic/pleading.txt",
            processing_status="indexed",
            extracted_text="Sample pleading text for chunk regression.",
            extracted_char_count=42,
        )
        session.add(attachment)
        session.flush()
        session.add(
            MatterAttachmentChunk(
                attachment_id=attachment.id,
                chunk_index=0,
                content="Sample pleading text for chunk regression.",
                token_count=6,
                embedding_json="[0.1,0.2,0.3]",
            )
        )
        session.commit()

    engine = get_engine()
    sql_log: list[str] = []

    def _capture(_conn, _cursor, statement, _params, _ctx, _many) -> None:
        sql_log.append(statement.lower())

    event.listen(engine, "before_cursor_execute", _capture)
    try:
        ws = client.get(f"/api/matters/{matter_id}", headers=auth_headers(token))
        assert ws.status_code == 200, ws.text
        assert not any("matter_attachment_chunks" in sql for sql in sql_log)

        sql_log.clear()
        note_resp = client.post(
            f"/api/matters/{matter_id}/notes",
            headers=auth_headers(token),
            json={"body": "Fast locked write without 20 child loads"},
        )
        assert note_resp.status_code == 200, note_resp.text
        assert not any("matter_attachment_chunks" in sql for sql in sql_log)
        assert not any("from matter_invoices" in sql for sql in sql_log)
        assert not any("from matter_time_entries" in sql for sql in sql_log)
        assert not any("from matter_cause_list_entries" in sql for sql in sql_log)
    finally:
        event.remove(engine, "before_cursor_execute", _capture)

    # Retrieval caller that DOES need chunks still gets them cleanly.
    with get_session_factory()() as session:
        context = identity_service.get_session_context(
            session,
            str(bootstrap["membership"]["id"]),
        )
        matter = matters_service._get_matter_model(
            session,
            context=context,
            matter_id=matter_id,
            include_attachment_chunks=True,
        )
        assert len(matter.attachments) == 1
        assert len(matter.attachments[0].chunks) == 1


# ---------------------------------------------------------------------------
# 7. Company lock released before external HTTP in poll_tracked_cases
# ---------------------------------------------------------------------------


def test_poll_tracked_cases_releases_company_lock_before_fixture_http(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from tests.test_20260927_verified_fresh_replay import (
        FIXTURE,
        REFRESHED_AT,
        Clock,
        FixtureProvider,
        _enable,
    )

    _enable(monkeypatch, fixtures=(FIXTURE,))
    bootstrap_company(client)
    Clock(monkeypatch, REFRESHED_AT)

    lock_events: list[str] = []
    original_lock = case_tracking._lock_provider_company

    def tracked_lock(session, company_id: str) -> None:
        lock_events.append("lock_company")
        original_lock(session, company_id)

    monkeypatch.setattr(case_tracking, "_lock_provider_company", tracked_lock)

    class _ObservingProvider(FixtureProvider):
        def search_cases(self, *, query: CaseSearchQuery):
            lock_events.append("http_fixture_search")
            return super().search_cases(query=query)

    provider = _ObservingProvider()
    with get_session_factory()() as session:
        provider.sessions = [session]
        runs = case_tracking.poll_tracked_cases(
            session,
            provider=provider,
            enforce_window=True,
            force=False,
            now=REFRESHED_AT,
        )

    assert len(runs) == 1
    assert "http_fixture_search" in lock_events
    # Lock was acquired for backfill, released before HTTP, then re-acquired
    # for fixture claim/settle without ever holding a transaction across HTTP.
    assert lock_events.index("lock_company") < lock_events.index("http_fixture_search")


# ---------------------------------------------------------------------------
# 8a. Deduplicated single PlatformAdminMembership query per request
# ---------------------------------------------------------------------------


def test_capability_gated_request_queries_platform_admin_once(
    client: TestClient,
) -> None:
    bootstrap = bootstrap_company(client)
    token = str(bootstrap["access_token"])

    engine = get_engine()
    platform_admin_queries: list[str] = []

    def _capture(_conn, _cursor, statement, _params, _ctx, _many) -> None:
        if "platform_admin_memberships" in statement.lower():
            platform_admin_queries.append(statement)

    event.listen(engine, "before_cursor_execute", _capture)
    try:
        # GET /api/matters runs get_current_context (MFA check) + require_capability.
        resp = client.get("/api/matters", headers=auth_headers(token))
        assert resp.status_code == 200, resp.text
    finally:
        event.remove(engine, "before_cursor_execute", _capture)

    assert len(platform_admin_queries) == 1


def test_founder_request_also_queries_platform_admin_once_and_keeps_identity_map_clean(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    bootstrap = bootstrap_company(client)
    token = str(bootstrap["access_token"])
    monkeypatch.setenv("CASEOPS_PLATFORM_SUPER_ADMIN_EMAIL", "owner@asterlegal.in")
    get_settings.cache_clear()
    with get_session_factory()() as session:
        from caseops_api.services.platform_admin import ensure_configured_platform_super_admin

        row = ensure_configured_platform_super_admin(session)
        assert row is not None
        session.commit()

    engine = get_engine()
    platform_admin_queries: list[str] = []

    def _capture(_conn, _cursor, statement, _params, _ctx, _many) -> None:
        if "platform_admin_memberships" in statement.lower():
            platform_admin_queries.append(statement)

    event.listen(engine, "before_cursor_execute", _capture)
    try:
        resp = client.get("/api/matters", headers=auth_headers(token))
        assert resp.status_code == 200, resp.text
    finally:
        event.remove(engine, "before_cursor_execute", _capture)

    assert len(platform_admin_queries) == 1

    # Verify load_active_platform_admin_snapshot never inserts ORM row into identity_map.
    with get_session_factory()() as session:
        from caseops_api.services.platform_admin import load_active_platform_admin_snapshot

        snap = load_active_platform_admin_snapshot(session, str(bootstrap["user"]["id"]))
        assert snap is not None and "platform:admin" in snap.capabilities
        assert not any(
            isinstance(obj, PlatformAdminMembership) for obj in session.identity_map.values()
        )


# ---------------------------------------------------------------------------
# 8b. Shared GCP metadata token TTL cache
# ---------------------------------------------------------------------------


def test_gcp_metadata_token_cache_reuses_within_ttl_and_refreshes_after_expiry(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    gcp_metadata.clear_gcp_metadata_token_cache()
    clock = [1000.0]
    monkeypatch.setattr(gcp_metadata.time, "monotonic", lambda: clock[0])

    fetch_count = 0

    async def handler(request: httpx.Request) -> httpx.Response:
        nonlocal fetch_count
        fetch_count += 1
        assert request.headers["Metadata-Flavor"] == "Google"
        return httpx.Response(
            200,
            json={"access_token": f"tok-{fetch_count}", "expires_in": 3600},
        )

    async def _run() -> None:
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as transport:
            first = await gcp_metadata.fetch_gcp_metadata_access_token(transport)
            second = await gcp_metadata.fetch_gcp_metadata_access_token(transport)
            assert first == "tok-1"
            assert second == "tok-1"
            assert fetch_count == 1

            # Advance beyond the 300s default TTL -> must re-fetch.
            clock[0] += gcp_metadata.DEFAULT_METADATA_TOKEN_TTL_SECONDS + 1.0
            third = await gcp_metadata.fetch_gcp_metadata_access_token(transport)
            assert third == "tok-2"
            assert fetch_count == 2

    asyncio.run(_run())


# ---------------------------------------------------------------------------
# 8c. Default timeout in http_retries
# ---------------------------------------------------------------------------


def test_request_with_retries_enforces_default_timeout(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    captured_kwargs: list[dict[str, object]] = []

    def fake_request(method: str, url: str, **kwargs):
        captured_kwargs.append(kwargs)
        return httpx.Response(200, request=httpx.Request(method, url), json={"ok": True})

    monkeypatch.setattr(httpx, "request", fake_request)

    # No client, no timeout -> default bounded timeout applied.
    request_with_retries("GET", "https://example.test/one", backoff_seconds=0)
    assert captured_kwargs[-1]["timeout"] == DEFAULT_SAFE_HTTP_TIMEOUT_SECONDS

    # Explicit timeout=None -> still replaced with default bounded timeout.
    request_with_retries("GET", "https://example.test/two", timeout=None, backoff_seconds=0)
    assert captured_kwargs[-1]["timeout"] == DEFAULT_SAFE_HTTP_TIMEOUT_SECONDS

    # Explicit positive timeout -> preserved verbatim.
    request_with_retries("GET", "https://example.test/three", timeout=7.5, backoff_seconds=0)
    assert captured_kwargs[-1]["timeout"] == 7.5

    # Injected httpx.Client(timeout=None) -> bounded default timeout supplied.
    seen_timeouts: list[object] = []

    def transport_handler(request: httpx.Request) -> httpx.Response:
        seen_timeouts.append(request.extensions.get("timeout"))
        return httpx.Response(200, request=request, json={"ok": True})

    with httpx.Client(
        transport=httpx.MockTransport(transport_handler),
        timeout=None,
    ) as unbounded_client:
        request_with_retries(
            "GET",
            "https://example.test/four",
            client=unbounded_client,
            backoff_seconds=0,
        )
    assert seen_timeouts[-1] is not None
    assert seen_timeouts[-1]["connect"] == DEFAULT_SAFE_HTTP_TIMEOUT_SECONDS


# ---------------------------------------------------------------------------
# 8d. Pooled OpenAI and Voyage client caching
# ---------------------------------------------------------------------------


def test_openai_and_voyage_providers_cache_clients_by_config(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    llm_service.clear_openai_client_cache()
    embeddings_service.clear_voyage_client_cache()

    openai_created: list[dict[str, object]] = []

    class _FakeOpenAIClient:
        def __init__(self, **kwargs) -> None:
            openai_created.append(kwargs)

    fake_openai_mod = ModuleType("openai")
    fake_openai_mod.OpenAI = _FakeOpenAIClient  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "openai", fake_openai_mod)

    p1 = llm_service.OpenAIProvider(model="gpt-4o-mini", api_key="k1", timeout_seconds=30.0)
    p2 = llm_service.OpenAIProvider(model="gpt-4o-mini", api_key="k1", timeout_seconds=30.0)
    p3 = llm_service.OpenAIProvider(model="gpt-4o-mini", api_key="k2", timeout_seconds=30.0)
    assert p1._client is p2._client
    assert p1._client is not p3._client
    assert len(openai_created) == 2

    llm_service.clear_openai_client_cache()
    p4 = llm_service.OpenAIProvider(model="gpt-4o-mini", api_key="k1", timeout_seconds=30.0)
    assert p4._client is not p1._client
    assert len(openai_created) == 3

    voyage_created: list[dict[str, object]] = []

    class _FakeVoyageClient:
        def __init__(self, **kwargs) -> None:
            voyage_created.append(kwargs)

    fake_voyage_mod = ModuleType("voyageai")
    fake_voyage_mod.Client = _FakeVoyageClient  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "voyageai", fake_voyage_mod)

    v1 = embeddings_service.VoyageProvider(api_key="vk1", query_timeout_seconds=8.0)
    v2 = embeddings_service.VoyageProvider(api_key="vk1", query_timeout_seconds=8.0)
    assert v1._client is v2._client
    assert v1._query_client is v2._query_client
    assert len(voyage_created) == 2  # 1 ingest client + 1 query client, reused on v2

    embeddings_service.clear_voyage_client_cache()
    v3 = embeddings_service.VoyageProvider(api_key="vk1", query_timeout_seconds=8.0)
    assert v3._client is not v1._client
    assert len(voyage_created) == 4


# ---------------------------------------------------------------------------
# 8e. db/session.py short-circuit & sessionmaker caching
# ---------------------------------------------------------------------------


def test_db_session_short_circuits_written_tx_and_caches_session_factory(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from caseops_api.db import session as db_session_module

    # get_session_factory reuses the same sessionmaker for the same Engine.
    assert get_session_factory() is get_session_factory()

    read_checks = 0
    original_proven = db_session_module._proven_read_statement

    def counting_proven(statement) -> bool:
        nonlocal read_checks
        read_checks += 1
        return original_proven(statement)

    monkeypatch.setattr(db_session_module, "_proven_read_statement", counting_proven)

    with get_session_factory()() as session:
        # First statement is a write (INSERT) -> marks transaction written.
        session.add(
            Company(
                name="Short Circuit Legal",
                slug="short-circuit-legal",
                company_type=CompanyType.LAW_FIRM,
                tenant_key="short-circuit-legal",
            )
        )
        session.flush()
        checks_after_flush = read_checks
        # Subsequent SELECTs in the already-written transaction MUST NOT re-walk AST.
        for _ in range(5):
            session.scalar(select(Company.id).limit(1))
        assert read_checks == checks_after_flush
        with pytest.raises(RuntimeError, match="contains writes"):
            session.require_read_only_transaction()
        session.rollback()
