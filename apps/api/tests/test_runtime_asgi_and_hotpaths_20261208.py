"""Regression tests for Wave 3A: pure-ASGI RequestContextMiddleware, dead
SlowAPIMiddleware removal, storage/billing single-query consolidation,
workspace assistant hot-path consolidation, and non-blocking route guards.
"""

from __future__ import annotations

import ast
import inspect
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

from fastapi import FastAPI
from fastapi.responses import StreamingResponse
from fastapi.testclient import TestClient
from slowapi.middleware import SlowAPIMiddleware
from sqlalchemy import event, select
from starlette.middleware.base import BaseHTTPMiddleware

from caseops_api.api.routes import companies
from caseops_api.core.automated_test_context import (
    NO_PAID_PROVIDERS_HEADER,
    NO_PAID_PROVIDERS_VALUE,
    PROVIDER_REPLAY_HEADER,
    PROVIDER_REPLAY_VALUE,
    paid_providers_blocked_for_request,
    provider_replay_requested,
)
from caseops_api.core.observability import get_request_id
from caseops_api.core.problem_details import PROBLEM_CONTENT_TYPE, register_problem_handlers
from caseops_api.core.rate_limit import limiter
from caseops_api.core.request_context import (
    REQUEST_ID_HEADER,
    RequestContextMiddleware,
    request_fallback_deadline,
)
from caseops_api.db.document_rendition_models import MatterAttachmentRendition
from caseops_api.db.models import (
    AffidavitIntelligenceRun,
    AffidavitQuestion,
    Client,
    ClientKycDocument,
    Company,
    CompanyMembership,
    CompanyNotice,
    IpDocument,
    IpDocumentTaxonomyEntry,
    IpDocumentVersion,
    Matter,
    MatterAttachment,
    MatterNote,
    MatterStrategyEntry,
    User,
)
from caseops_api.db.session import get_session_factory
from caseops_api.main import app as main_app
from caseops_api.services import saas_billing, storage_governance
from caseops_api.services import workspace_assistant as assistant
from caseops_api.services.session_context import SessionContext
from tests.test_auth_company import auth_headers, bootstrap_company
from tests.test_ethical_walls import _create_matter
from tests.test_workspace_assistant_matter_modules_20261202 import (
    _context,
    _seed_local_only,
    _seed_modules,
    _set_policy,
)

ROUTES_DIR = Path(__file__).resolve().parents[1] / "src" / "caseops_api" / "api" / "routes"
_ROUTE_METHODS = frozenset(
    {"get", "post", "put", "patch", "delete", "options", "head", "api_route"}
)
_BLOCKING_SESSION_METHODS = frozenset(
    {"execute", "scalar", "scalars", "get", "commit", "rollback", "flush"}
)


def _count_statements(session, fn) -> tuple[list[str], object]:
    statements: list[str] = []

    def _before_cursor_execute(_conn, _cursor, statement, *_args):
        statements.append(statement)

    engine = session.get_bind()
    event.listen(engine, "before_cursor_execute", _before_cursor_execute)
    try:
        result = fn()
    finally:
        event.remove(engine, "before_cursor_execute", _before_cursor_execute)
    return statements, result


# ---------------------------------------------------------------- middleware


def test_slowapi_middleware_is_removed_and_request_context_is_pure_asgi() -> None:
    middleware_classes = [mw.cls for mw in main_app.user_middleware]
    assert SlowAPIMiddleware not in middleware_classes
    assert RequestContextMiddleware in middleware_classes
    assert not issubclass(RequestContextMiddleware, BaseHTTPMiddleware)
    assert main_app.state.limiter is limiter
    assert limiter._default_limits == []
    assert limiter._application_limits == []
    assert limiter._headers_enabled is False


def test_request_context_pure_asgi_streaming_private_paths_and_500_correlation() -> None:
    application = FastAPI()
    application.add_middleware(RequestContextMiddleware)
    register_problem_handlers(application)

    observed: dict[str, object] = {}

    @application.get("/echo")
    async def _echo():
        observed["request_id"] = get_request_id()
        observed["no_paid"] = paid_providers_blocked_for_request()
        observed["replay"] = provider_replay_requested()
        observed["deadline"] = request_fallback_deadline()
        return {"ok": True}

    @application.get("/stream")
    async def _stream():
        async def _chunks():
            observed["stream_request_id"] = get_request_id()
            yield b"chunk-1-"
            yield b"chunk-2"

        return StreamingResponse(_chunks(), media_type="text/plain")

    @application.get("/api/platform-console/status")
    async def _private_path():
        return {"private": True}

    @application.get("/boom")
    async def _boom():
        observed["boom_request_id"] = get_request_id()
        raise RuntimeError("sensitive internal error")

    with TestClient(application, raise_server_exceptions=False) as isolated:
        resp = isolated.get(
            "/echo",
            headers={
                REQUEST_ID_HEADER: "asgi-trace-001",
                NO_PAID_PROVIDERS_HEADER: NO_PAID_PROVIDERS_VALUE,
                PROVIDER_REPLAY_HEADER: PROVIDER_REPLAY_VALUE,
            },
        )
        assert resp.status_code == 200
        assert resp.headers[REQUEST_ID_HEADER] == "asgi-trace-001"
        assert "Cache-Control" not in resp.headers
        assert observed["request_id"] == "asgi-trace-001"
        assert observed["no_paid"] is True
        assert observed["replay"] is True
        assert isinstance(observed["deadline"], float)
        # Contextvars must be cleared once the HTTP request completes.
        assert get_request_id() is None
        assert paid_providers_blocked_for_request() is False
        assert provider_replay_requested() is False
        assert request_fallback_deadline() is None

        stream_resp = isolated.get(
            "/stream",
            headers={REQUEST_ID_HEADER: "stream-trace-002"},
        )
        assert stream_resp.status_code == 200
        assert stream_resp.text == "chunk-1-chunk-2"
        assert stream_resp.headers[REQUEST_ID_HEADER] == "stream-trace-002"
        assert observed["stream_request_id"] == "stream-trace-002"
        assert get_request_id() is None

        private_resp = isolated.get(
            "/api/platform-console/status",
            headers={REQUEST_ID_HEADER: "private-trace-003"},
        )
        assert private_resp.status_code == 200
        assert private_resp.headers[REQUEST_ID_HEADER] == "private-trace-003"
        assert private_resp.headers["Cache-Control"] == "private, no-store"
        assert private_resp.headers["Referrer-Policy"] == "no-referrer"

        boom_resp = isolated.get("/boom", headers={REQUEST_ID_HEADER: "bad"})
        assert boom_resp.status_code == 500
        assert boom_resp.headers["content-type"] == PROBLEM_CONTENT_TYPE
        body = boom_resp.json()
        assert body["request_id"] == boom_resp.headers[REQUEST_ID_HEADER]
        assert body["request_id"] == observed["boom_request_id"]
        assert get_request_id() is None


def test_request_context_passes_non_http_scopes_unchanged() -> None:
    import asyncio

    seen: list[dict[str, object]] = []

    async def inner_app(scope, receive, send):
        seen.append(dict(scope))

    middleware = RequestContextMiddleware(inner_app)

    async def _noop_receive():
        return {"type": "lifespan.startup"}

    async def _noop_send(_message):
        return None

    asyncio.run(middleware({"type": "lifespan"}, _noop_receive, _noop_send))
    assert seen == [{"type": "lifespan"}]


# ---------------------------------------------- storage governance & billing


def test_storage_and_billing_used_bytes_run_in_one_read_proven_query(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    other_slug = f"other-storage-{uuid4().hex[:6]}"
    other_resp = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": "Other Storage LLP",
            "company_slug": other_slug,
            "company_type": "law_firm",
            "owner_full_name": "Other Owner",
            "owner_email": f"owner@{other_slug}.example",
            "owner_password": "StrongPass123!",
        },
    )
    assert other_resp.status_code == 200, other_resp.text
    other_boot = other_resp.json()
    token = str(boot["access_token"])
    other_token = str(other_boot["access_token"])
    company_id = str(boot["company"]["id"])
    membership_id = str(boot["membership"]["id"])
    other_company_id = str(other_boot["company"]["id"])

    matter_id = _create_matter(client, token, f"STOR-{uuid4().hex[:6]}")
    other_matter_id = _create_matter(client, other_token, f"STOR-O-{uuid4().hex[:6]}")

    with get_session_factory()() as session:
        kept_attachment = MatterAttachment(
            matter_id=matter_id,
            original_filename="kept.pdf",
            storage_key=f"test/{uuid4().hex}",
            content_type="application/pdf",
            size_bytes=100,
            sha256_hex="1" * 64,
        )
        removed_attachment = MatterAttachment(
            matter_id=matter_id,
            original_filename="removed.pdf",
            storage_key=f"test/{uuid4().hex}",
            content_type="application/pdf",
            size_bytes=200,
            sha256_hex="2" * 64,
            removed_at=datetime.now(UTC),
            removal_reason="Wrong matter",
        )
        other_attachment = MatterAttachment(
            matter_id=other_matter_id,
            original_filename="other.pdf",
            storage_key=f"test/{uuid4().hex}",
            content_type="application/pdf",
            size_bytes=9999,
            sha256_hex="3" * 64,
        )
        notice = CompanyNotice(
            company_id=company_id,
            created_by_membership_id=membership_id,
            subject="Standalone notice",
            original_filename="standalone-notice.pdf",
            storage_key=f"test/{uuid4().hex}",
            content_type="application/pdf",
            size_bytes=300,
            sha256_hex="6" * 64,
        )
        taxonomy = IpDocumentTaxonomyEntry(
            company_id=company_id,
            key="power_of_attorney",
            label="Power of Attorney",
            updated_by_membership_id=membership_id,
        )
        client_row = Client(
            company_id=company_id,
            name="Storage KYC Client",
            client_type="company",
        )
        session.add_all(
            [kept_attachment, removed_attachment, other_attachment, notice, taxonomy, client_row]
        )
        session.flush()
        ip_doc = IpDocument(
            company_id=company_id,
            taxonomy_entry_id=taxonomy.id,
            title="Power of Attorney",
            current_version=1,
            created_by_membership_id=membership_id,
        )
        ocr_rendition = MatterAttachmentRendition(
            company_id=company_id,
            matter_id=matter_id,
            attachment_id=kept_attachment.id,
            kind="ocr",
            version=1,
            source_language="hi",
            source_sha256="1" * 64,
        )
        session.add_all([ip_doc, ocr_rendition])
        session.flush()
        session.add_all(
            [
                IpDocumentVersion(
                    company_id=company_id,
                    document_id=ip_doc.id,
                    version=1,
                    original_filename="poa.pdf",
                    display_name="POA v1",
                    storage_key=f"test/{uuid4().hex}",
                    content_type="application/pdf",
                    size_bytes=400,
                    sha256_hex="4" * 64,
                    uploaded_by_membership_id=membership_id,
                ),
                MatterAttachmentRendition(
                    company_id=company_id,
                    matter_id=matter_id,
                    attachment_id=kept_attachment.id,
                    source_rendition_id=ocr_rendition.id,
                    kind="translation",
                    version=1,
                    source_language="hi",
                    target_language="en",
                    source_sha256="1" * 64,
                    output_size_bytes=500,
                ),
                ClientKycDocument(
                    company_id=company_id,
                    client_id=client_row.id,
                    document_type="pan",
                    original_filename="pan.pdf",
                    storage_key=f"test/{uuid4().hex}",
                    content_type="application/pdf",
                    size_bytes=600,
                    sha256_hex="5" * 64,
                    uploaded_by_membership_id=membership_id,
                ),
            ]
        )
        session.commit()

    with get_session_factory()() as session:
        gov_stmts, gov_total = _count_statements(
            session,
            lambda: storage_governance._used_bytes(session, company_id=company_id),
        )
        assert len(gov_stmts) == 1, gov_stmts
        # 100 (kept) + 200 (removed) + 300 (notice) + 400 (ip) + 500 (rendition) + 600 (kyc)
        assert gov_total == 2100
        session.require_read_only_transaction()

    with get_session_factory()() as session:
        bill_stmts, bill_total = _count_statements(
            session,
            lambda: saas_billing._storage_used_bytes(session, company_id),
        )
        assert len(bill_stmts) == 1, bill_stmts
        # 100 (kept) + 200 (removed) + 300 (notice)
        assert bill_total == 600
        session.require_read_only_transaction()

    with get_session_factory()() as session:
        assert storage_governance._used_bytes(session, company_id=other_company_id) == 9999


def test_update_firm_storage_quota_computes_summary_once(
    client: TestClient, monkeypatch
) -> None:
    boot = bootstrap_company(client)
    company_id = str(boot["company"]["id"])
    membership_id = str(boot["membership"]["id"])

    summary_calls = 0
    original_summary = storage_governance.get_firm_storage_summary

    def _counting_summary(*args, **kwargs):
        nonlocal summary_calls
        summary_calls += 1
        return original_summary(*args, **kwargs)

    monkeypatch.setattr(storage_governance, "get_firm_storage_summary", _counting_summary)

    with get_session_factory()() as session:
        membership = session.get(CompanyMembership, membership_id)
        assert membership is not None
        context = SessionContext(
            company=session.get(Company, company_id),
            user=session.get(User, membership.user_id),
            membership=membership,
        )
        result = storage_governance.update_firm_storage_quota(
            session,
            context=context,
            quota_bytes=8192,
        )
        assert summary_calls == 1
        assert result.quota_bytes == 8192
        assert result.remaining_bytes == 8192 - result.used_bytes

    with get_session_factory()() as session:
        company = session.get(Company, company_id)
        assert company is not None
        assert company.storage_quota_bytes == 8192


# ------------------------------------ workspace assistant hot-path queries


def test_workspace_assistant_consolidations_reduce_queries_and_preserve_visibility(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    company_id = str(boot["company"]["id"])
    membership_id = str(boot["membership"]["id"])
    client.cookies.clear()
    _set_policy(client, token, predictive_bench_strategy_enabled=True)
    matter_id = _create_matter(client, token, f"OPT-{uuid4().hex[:6]}")
    _seed_modules(
        matter_id=matter_id,
        company_id=company_id,
        membership_id=membership_id,
        marker="OPT",
    )
    _seed_local_only(
        matter_id=matter_id,
        company_id=company_id,
        membership_id=membership_id,
    )

    with get_session_factory()() as session:
        matter = session.get(Matter, matter_id)
        assert matter is not None
        matter.responsible_lawyer_membership_id = membership_id
        session.add(
            MatterNote(
                matter_id=matter_id,
                author_membership_id=membership_id,
                body="Partner note on opt consolidation",
            )
        )
        session.add(
            MatterNote(
                matter_id=matter_id,
                author_membership_id=membership_id,
                body="Check bug003-native-local-scan.jpg before filing",
            )
        )
        session.add(
            MatterStrategyEntry(
                company_id=company_id,
                matter_id=matter_id,
                title="Consolidated strategy entry",
                body="Keep mediation active",
                owner_membership_id=membership_id,
            )
        )
        # Seed an AffidavitQuestion as well so all 3 union_all branches carry data.
        run = session.scalar(
            select(AffidavitIntelligenceRun).where(
                AffidavitIntelligenceRun.matter_id == matter_id
            )
        )
        assert run is not None
        session.add(
            AffidavitQuestion(
                run_id=run.id,
                company_id=company_id,
                matter_id=matter_id,
                attachment_id=run.attachment_id,
                category="clarification",
                question_text="Question never shown in prompt",
                reason="Reason never shown",
                source_quote="Quote never shown",
                review_status="review_required",
                dedupe_key=uuid4().hex,
            )
        )
        session.commit()

    # 1. Full render: read-proven, deduplicates membership name queries, merges unions/windows.
    with get_session_factory()() as session:
        context = _context(session, membership_id)
        full_stmts, full_sources = _count_statements(
            session,
            lambda: assistant._matter_record_sources(
                session, context=context, matter_ids=[matter_id]
            ),
        )
        session.require_read_only_transaction()

    by_type = {src.source_type: src for src in full_sources}
    assert "1 review required" in by_type["matter_intelligence_review"].text
    assert "Partner note on opt consolidation" in by_type["matter_notes"].text
    assert "bug003-native-local-scan.jpg" not in by_type["matter_notes"].text
    assert (
        "1 note(s) that mention local-only documents are withheld"
        in by_type["matter_notes"].text
    )
    assert "Consolidated strategy entry" in by_type["matter_strategy"].text
    # Membership name lookup ran once in base and 0 times in notes/strategy.
    membership_queries = [
        stmt for stmt in full_stmts if "company_memberships" in stmt and "users" in stmt
    ]
    assert len(membership_queries) == 1, membership_queries
    assert len(full_stmts) <= 38, len(full_stmts)

    # 2. Post-answer re-check gating: strategy-only skips all unused base tables.
    with get_session_factory()() as session:
        context = _context(session, membership_id)
        strategy_stmts, strategy_sources = _count_statements(
            session,
            lambda: assistant._matter_record_sources(
                session,
                context=context,
                matter_ids=[matter_id],
                source_types=frozenset({"matter_strategy"}),
            ),
        )
        session.require_read_only_transaction()
    assert [src.source_type for src in strategy_sources] == ["matter_strategy"]
    assert strategy_sources[0].text == by_type["matter_strategy"].text
    assert len(strategy_stmts) <= 7, strategy_stmts

    # 3. Base-only re-check skips module tables and unused base tables.
    with get_session_factory()() as session:
        context = _context(session, membership_id)
        parties_stmts, parties_sources = _count_statements(
            session,
            lambda: assistant._matter_record_sources(
                session,
                context=context,
                matter_ids=[matter_id],
                source_types=frozenset({"matter_parties"}),
            ),
        )
        session.require_read_only_transaction()
    assert [src.source_type for src in parties_sources] == ["matter_parties"]
    assert parties_sources[0].text == by_type["matter_parties"].text
    assert len(parties_stmts) <= 5, parties_stmts

    # 4. Notes-only re-check STILL loads attachments to enforce local-only withholding.
    with get_session_factory()() as session:
        context = _context(session, membership_id)
        notes_stmts, notes_sources = _count_statements(
            session,
            lambda: assistant._matter_record_sources(
                session,
                context=context,
                matter_ids=[matter_id],
                source_types=frozenset({"matter_notes"}),
            ),
        )
        session.require_read_only_transaction()
    assert [src.source_type for src in notes_sources] == ["matter_notes"]
    assert notes_sources[0].text == by_type["matter_notes"].text
    assert "bug003-native-local-scan.jpg" not in notes_sources[0].text
    assert len(notes_stmts) <= 7, notes_stmts

    # 5. Removed matter attachment hides its Affidavit run/statement/question in union_all.
    with get_session_factory()() as session:
        for attachment in session.scalars(
            select(MatterAttachment).where(MatterAttachment.matter_id == matter_id)
        ).all():
            attachment.removed_at = datetime.now(UTC)
            attachment.removal_reason = "Removed for union_all visibility check"
        session.commit()

    with get_session_factory()() as session:
        context = _context(session, membership_id)
        review_sources = assistant._matter_record_sources(
            session,
            context=context,
            matter_ids=[matter_id],
            source_types=frozenset({"matter_intelligence_review"}),
        )
        session.require_read_only_transaction()
    review_text = review_sources[0].text
    assert "Affidavit intelligence: 0 runs" in review_text
    assert "statements by review state: none" in review_text
    assert "questions by review state: none" in review_text


# ------------------------------------ non-blocking route & repo-wide AST guard


def test_employee_import_template_route_is_sync_and_downloads_templates(
    client: TestClient,
) -> None:
    assert not inspect.iscoroutinefunction(companies.current_company_employee_import_template)
    token = str(bootstrap_company(client)["access_token"])

    csv_resp = client.get(
        "/api/companies/current/employees/import-template",
        headers=auth_headers(token),
        params={"format": "csv"},
    )
    assert csv_resp.status_code == 200, csv_resp.text
    assert "caseops-employee-import-template.csv" in csv_resp.headers["content-disposition"]
    assert csv_resp.content

    xlsx_resp = client.get(
        "/api/companies/current/employees/import-template",
        headers=auth_headers(token),
        params={"format": "xlsx"},
    )
    assert xlsx_resp.status_code == 200, xlsx_resp.text
    assert "caseops-employee-import-template.xlsx" in xlsx_resp.headers["content-disposition"]
    assert xlsx_resp.content[:2] == b"PK"


def _is_route_decorator(decorator: ast.expr) -> bool:
    return (
        isinstance(decorator, ast.Call)
        and isinstance(decorator.func, ast.Attribute)
        and decorator.func.attr in _ROUTE_METHODS
    )


def _session_param_names(node: ast.AsyncFunctionDef) -> set[str]:
    names: set[str] = set()
    for arg in (*node.args.posonlyargs, *node.args.args, *node.args.kwonlyargs):
        annotation = ast.unparse(arg.annotation) if arg.annotation is not None else ""
        if (
            "DbSession" in annotation
            or annotation == "Session"
            or annotation.endswith(".Session")
            or arg.arg in {"session", "db", "db_session"}
        ):
            names.add(arg.arg)
    return names


def _walk_excluding_nested_sync_defs(node: ast.AST):
    """Yield AST nodes inside an async handler, skipping nested sync ``def`` helpers
    that may be handed to ``run_in_threadpool``."""
    for child in ast.iter_child_nodes(node):
        if isinstance(child, ast.FunctionDef):
            continue
        yield child
        yield from _walk_excluding_nested_sync_defs(child)


def test_no_async_route_handler_invokes_blocking_session_methods_directly() -> None:
    violations: list[str] = []
    for path in sorted(ROUTES_DIR.rglob("*.py")):
        tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
        for node in ast.walk(tree):
            if not isinstance(node, ast.AsyncFunctionDef):
                continue
            if not any(_is_route_decorator(dec) for dec in node.decorator_list):
                continue
            session_names = _session_param_names(node)
            if not session_names:
                continue
            for inner in _walk_excluding_nested_sync_defs(node):
                if (
                    isinstance(inner, ast.Call)
                    and isinstance(inner.func, ast.Attribute)
                    and inner.func.attr in _BLOCKING_SESSION_METHODS
                    and isinstance(inner.func.value, ast.Name)
                    and inner.func.value.id in session_names
                ):
                    rel = path.relative_to(ROUTES_DIR).as_posix()
                    violations.append(
                        f"{rel}:{inner.lineno} {node.name} calls "
                        f"{inner.func.value.id}.{inner.func.attr}() directly on the event loop"
                    )
    assert not violations, "\n".join(violations)
