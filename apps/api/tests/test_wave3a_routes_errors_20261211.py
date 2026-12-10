"""Wave 3A.2 regression tests: DomainError hierarchy & 7 route-layer extractions.

Covers:
1. Framework-agnostic ``core/errors.py`` (zero FastAPI imports) and every
   ``DomainError`` subclass + alias mapped to RFC 7807 ``application/problem+json``
   with identical status, type, title, detail, instance, request_id, headers,
   extensions, private-path cache headers, and CORS headers.
2. AST architectural boundary checks proving the 7 refactored route files
   (``courts``, ``statutes``, ``notifications``, ``admin``, ``platform_admin``,
   ``billing``, ``teams``) issue zero raw ORM queries or session commits/flushes
   and zero nested ``include_router`` calls, and that the newly extracted vertical
   services remain FastAPI-free.
3. End-to-end HTTP smoke & error-code parity across all 7 refactored domains.
"""

from __future__ import annotations

import ast
from datetime import UTC, datetime
from pathlib import Path
from uuid import UUID

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from caseops_api.core import errors as domain_errors
from caseops_api.core.errors import (
    ConflictError,
    DomainError,
    ForbiddenDomainError,
    ForbiddenError,
    NotFoundError,
    RateLimitedDomainError,
    RateLimitedError,
    ServiceUnavailableDomainError,
    ServiceUnavailableError,
    UnauthorizedDomainError,
    UnauthorizedError,
    UnprocessableDomainError,
    ValidationDomainError,
    ValidationError,
)
from caseops_api.core.problem_details import (
    PROBLEM_CONTENT_TYPE,
    CorsHeaderPolicy,
    ProblemHTTPException,
    ProblemType,
    register_problem_handlers,
)
from caseops_api.core.request_context import RequestContextMiddleware
from caseops_api.db.models import TenantAIPolicy
from caseops_api.db.session import get_session_factory
from tests.test_auth_company import auth_headers, bootstrap_company

SRC_ROOT = Path(__file__).resolve().parents[1] / "src" / "caseops_api"
ROUTES_DIR = SRC_ROOT / "api" / "routes"
SERVICES_DIR = SRC_ROOT / "services"

REFACTORED_ROUTE_FILES = (
    "courts.py",
    "statutes.py",
    "notifications.py",
    "admin.py",
    "platform_admin.py",
    "billing.py",
    "teams.py",
)

FRAMEWORK_AGNOSTIC_MODULES = (
    SRC_ROOT / "core" / "errors.py",
    SERVICES_DIR / "courts_analytics.py",
    SERVICES_DIR / "statutes_catalog.py",
    SERVICES_DIR / "notifications_admin.py",
)

FORBIDDEN_SESSION_METHODS = frozenset(
    {"query", "scalar", "scalars", "execute", "get", "add", "delete", "commit", "flush", "rollback"}
)


# ---------------------------------------------------------------------------
# 1. DomainError hierarchy & RFC 7807 / CORS parity
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("exc_cls", "expected_status", "expected_title"),
    [
        (DomainError, 400, "Bad request"),
        (ValidationDomainError, 400, "Bad request"),
        (ValidationError, 400, "Bad request"),
        (UnauthorizedDomainError, 401, "Unauthorized"),
        (UnauthorizedError, 401, "Unauthorized"),
        (ForbiddenDomainError, 403, "Forbidden"),
        (ForbiddenError, 403, "Forbidden"),
        (NotFoundError, 404, "Not found"),
        (ConflictError, 409, "Conflict"),
        (UnprocessableDomainError, 422, "Unprocessable content"),
        (RateLimitedDomainError, 429, "Too many requests"),
        (RateLimitedError, 429, "Too many requests"),
        (ServiceUnavailableDomainError, 503, "Service unavailable"),
        (ServiceUnavailableError, 503, "Service unavailable"),
    ],
)
def test_domain_error_subclasses_serialize_to_rfc7807(
    exc_cls: type[DomainError],
    expected_status: int,
    expected_title: str,
) -> None:
    app = FastAPI()
    app.add_middleware(RequestContextMiddleware)
    register_problem_handlers(app)

    @app.get("/api/probe")
    def _probe() -> None:
        raise exc_cls("Domain failure detail.")

    with TestClient(app) as client:
        response = client.get("/api/probe", headers={"X-Request-ID": "wave3a-domain-001"})

    assert response.status_code == expected_status
    assert response.headers["content-type"] == PROBLEM_CONTENT_TYPE
    assert response.headers["X-Request-ID"] == "wave3a-domain-001"
    body = response.json()
    assert body == {
        "type": f"https://httpstatuses.com/{expected_status}",
        "title": expected_title,
        "status": expected_status,
        "detail": "Domain failure detail.",
        "instance": "/api/probe",
        "request_id": "wave3a-domain-001",
    }


def test_domain_error_constructor_options_code_headers_extras_and_dict_detail() -> None:
    err_dict_detail = ConflictError(
        {"type": "custom_conflict", "detail": "Already exists.", "field": "slug"},
        headers={"Retry-After": "5", "Content-Type": "text/plain", "X-Request-ID": "spoof"},
        extras={
            "observed_at": datetime(2026, 12, 11, tzinfo=UTC),
            "record_id": UUID("00000000-0000-0000-0000-000000000099"),
            "status": 200,
        },
    )
    assert str(err_dict_detail) == "Already exists."
    assert err_dict_detail.status_code == 409

    err_dict_msg = ConflictError({"message": "Message fallback."})
    assert str(err_dict_msg) == "Message fallback."

    err_dict_empty = DomainError({"other": 1}, code="custom_code", status_code=418)
    assert str(err_dict_empty) == ""
    assert err_dict_empty.status_code == 418
    assert err_dict_empty.code == "custom_code"
    assert err_dict_empty.problem_type == "custom_code"

    err_explicit_type = ConflictError(
        "Explicit type wins.",
        code="ignored_when_problem_type_set",
        problem_type=ProblemType.STALE_WRITE,
    )
    assert err_explicit_type.problem_type == "stale_write"

    app = FastAPI()
    app.add_middleware(RequestContextMiddleware)
    register_problem_handlers(app)

    @app.get("/api/dict-conflict")
    def _dict_conflict() -> None:
        raise err_dict_detail

    @app.get("/api/code-error")
    def _code_error() -> None:
        raise err_dict_empty

    with TestClient(app) as client:
        r1 = client.get("/api/dict-conflict", headers={"X-Request-ID": "req-dict-1"})
        r2 = client.get("/api/code-error", headers={"X-Request-ID": "req-code-2"})

    assert r1.status_code == 409
    assert r1.headers["content-type"] == PROBLEM_CONTENT_TYPE
    assert r1.headers["Retry-After"] == "5"
    assert r1.headers["X-Request-ID"] == "req-dict-1"
    b1 = r1.json()
    assert b1["type"] == "custom_conflict"
    assert b1["detail"] == "Already exists."
    assert b1["field"] == "slug"
    assert b1["status"] == 409
    assert b1["observed_at"] == "2026-12-11T00:00:00+00:00"
    assert b1["record_id"] == "00000000-0000-0000-0000-000000000099"

    assert r2.status_code == 418
    b2 = r2.json()
    assert b2["type"] == "custom_code"
    assert b2["other"] == 1
    assert b2["request_id"] == "req-code-2"


def test_domain_error_matches_http_exception_and_problem_http_exception_byte_for_byte() -> None:
    app = FastAPI()
    app.add_middleware(RequestContextMiddleware)
    register_problem_handlers(app)

    @app.get("/http-404")
    def _http_404() -> None:
        raise HTTPException(status_code=404, detail="Matter not found.")

    @app.get("/domain-404")
    def _domain_404() -> None:
        raise NotFoundError("Matter not found.")

    @app.get("/http-problem")
    def _http_problem() -> None:
        raise ProblemHTTPException(
            422,
            problem_type="audit_export_row_cap_exceeded",
            detail="Too many rows.",
            extras={"row_cap": 50_000},
            headers={"Retry-After": "10"},
        )

    @app.get("/domain-problem")
    def _domain_problem() -> None:
        raise UnprocessableDomainError(
            "Too many rows.",
            problem_type="audit_export_row_cap_exceeded",
            extras={"row_cap": 50_000},
            headers={"Retry-After": "10"},
        )

    with TestClient(app) as client:
        h404 = client.get("/http-404", headers={"X-Request-ID": "parity-404"})
        d404 = client.get("/domain-404", headers={"X-Request-ID": "parity-404"})
        hp = client.get("/http-problem", headers={"X-Request-ID": "parity-422"})
        dp = client.get("/domain-problem", headers={"X-Request-ID": "parity-422"})

    assert h404.status_code == d404.status_code == 404
    assert h404.headers["content-type"] == d404.headers["content-type"] == PROBLEM_CONTENT_TYPE
    h404_body = {k: v for k, v in h404.json().items() if k != "instance"}
    d404_body = {k: v for k, v in d404.json().items() if k != "instance"}
    assert h404_body == d404_body
    assert d404_body["type"] == "matter_not_found"

    assert hp.status_code == dp.status_code == 422
    assert hp.headers["Retry-After"] == dp.headers["Retry-After"] == "10"
    hp_body = {k: v for k, v in hp.json().items() if k != "instance"}
    dp_body = {k: v for k, v in dp.json().items() if k != "instance"}
    assert hp_body == dp_body


@pytest.mark.parametrize(
    ("origin", "expected_allowed"),
    [
        ("http://localhost:3000", True),
        ("https://evil.example", False),
    ],
)
def test_domain_error_preserves_cors_and_private_cache_headers(
    origin: str,
    expected_allowed: bool,
) -> None:
    app = FastAPI()
    policy = CorsHeaderPolicy(
        allow_origins=("http://localhost:3000",),
        allow_credentials=True,
        expose_headers=("X-Request-ID",),
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(policy.allow_origins),
        allow_credentials=policy.allow_credentials,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=list(policy.expose_headers),
    )
    app.add_middleware(RequestContextMiddleware)
    register_problem_handlers(app, cors_policy=policy)

    @app.get("/api/platform-console/missing")
    def _missing() -> None:
        raise NotFoundError("Platform resource not found.")

    with TestClient(app) as client:
        resp = client.get(
            "/api/platform-console/missing",
            headers={"Origin": origin, "X-Request-ID": "cors-domain-1"},
        )

    assert resp.status_code == 404
    assert resp.headers["content-type"] == PROBLEM_CONTENT_TYPE
    assert resp.headers["cache-control"] == "private, no-store"
    assert resp.headers["referrer-policy"] == "no-referrer"
    assert resp.headers["X-Request-ID"] == "cors-domain-1"
    if expected_allowed:
        assert resp.headers["access-control-allow-origin"] == origin
        assert resp.headers["access-control-allow-credentials"] == "true"
    else:
        assert "access-control-allow-origin" not in resp.headers


# ---------------------------------------------------------------------------
# 2. AST boundary verification on the 7 refactored routes & new services
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("filename", REFACTORED_ROUTE_FILES)
def test_refactored_routes_contain_no_raw_orm_queries_commits_or_nested_routers(
    filename: str,
) -> None:
    path = ROUTES_DIR / filename
    tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
    violations: list[str] = []

    for node in ast.walk(tree):
        if isinstance(node, ast.Call):
            if isinstance(node.func, ast.Name) and node.func.id == "select":
                violations.append(f"{filename}:{node.lineno}: direct select() call")
            elif isinstance(node.func, ast.Attribute):
                if node.func.attr == "include_router":
                    violations.append(f"{filename}:{node.lineno}: nested include_router()")
                elif (
                    isinstance(node.func.value, ast.Name)
                    and node.func.value.id == "session"
                    and node.func.attr in FORBIDDEN_SESSION_METHODS
                ):
                    violations.append(
                        f"{filename}:{node.lineno}: direct session.{node.func.attr}() call"
                    )
        elif (
            isinstance(node, ast.ImportFrom)
            and node.module
            and node.module.startswith("sqlalchemy")
        ):
            violations.append(f"{filename}:{node.lineno}: sqlalchemy import ({node.module})")

    assert violations == [], f"Route-layer leaks remain in {filename}: {violations}"


@pytest.mark.parametrize("module_path", FRAMEWORK_AGNOSTIC_MODULES, ids=lambda p: p.name)
def test_errors_and_new_vertical_services_do_not_import_fastapi(module_path: Path) -> None:
    tree = ast.parse(module_path.read_text(encoding="utf-8"), filename=str(module_path))
    forbidden: list[str] = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                if alias.name == "fastapi" or alias.name.startswith("fastapi."):
                    forbidden.append(f"{module_path.name}:{node.lineno}: import {alias.name}")
        elif isinstance(node, ast.ImportFrom) and node.module:
            if node.module == "fastapi" or node.module.startswith("fastapi."):
                forbidden.append(f"{module_path.name}:{node.lineno}: from {node.module}")
    assert forbidden == [], forbidden
    assert set(domain_errors.__all__) >= {
        "DomainError",
        "ValidationDomainError",
        "ValidationError",
        "UnauthorizedDomainError",
        "UnauthorizedError",
        "ForbiddenDomainError",
        "ForbiddenError",
        "NotFoundError",
        "ConflictError",
        "UnprocessableDomainError",
        "RateLimitedDomainError",
        "RateLimitedError",
        "ServiceUnavailableDomainError",
        "ServiceUnavailableError",
    }


# ---------------------------------------------------------------------------
# 3. End-to-end HTTP smoke & error-code parity across refactored routes
# ---------------------------------------------------------------------------


def test_refactored_routes_http_smoke_and_domain_error_parity(client: TestClient) -> None:
    boot = bootstrap_company(client)
    headers = {
        **auth_headers(str(boot["access_token"])),
        "X-CaseOps-Automated-Test": "no-paid-providers",
    }

    # --- courts ---
    assert client.get("/api/courts/", headers=headers).status_code == 200
    assert client.get("/api/courts/forum-catalog", headers=headers).status_code == 200
    resolved = client.get(
        "/api/courts/forum-catalog/resolve",
        params={"query": "Nonexistent Tribunal XYZ"},
        headers=headers,
    )
    assert resolved.status_code == 200
    assert resolved.json()["status"] == "not_found"
    assert client.get("/api/courts/judges/aliases", headers=headers).status_code == 200

    missing_court = client.get("/api/courts/nonexistent-court-id", headers=headers)
    assert missing_court.status_code == 404
    assert missing_court.headers["content-type"].startswith(PROBLEM_CONTENT_TYPE)
    assert missing_court.json()["detail"] == "Court not found."

    missing_judge = client.get("/api/courts/judges/nonexistent-judge-id", headers=headers)
    assert missing_judge.status_code == 404
    assert missing_judge.json()["detail"] == "Judge not found."

    bad_years = client.get(
        "/api/courts/judges/nonexistent-judge-id/authorities",
        params={"year_from": 2026, "year_to": 2020},
        headers=headers,
    )
    assert bad_years.status_code == 422
    assert bad_years.json()["detail"] == "year_from must be less than or equal to year_to."

    # --- statutes ---
    assert client.get("/api/statutes/", headers=headers).status_code == 200
    assert client.get("/api/statutes/verification/audit", headers=headers).status_code == 200
    missing_statute = client.get("/api/statutes/no-such-act", headers=headers)
    assert missing_statute.status_code == 404
    assert "no-such-act" in missing_statute.json()["detail"]
    missing_versions = client.get(
        "/api/statutes/verification/sections/no-such-section/source-versions",
        headers=headers,
    )
    assert missing_versions.status_code == 404
    assert missing_versions.json()["detail"] == "Statute section not found."

    # --- notifications ---
    assert client.get("/api/admin/notifications", headers=headers).status_code == 200
    test_notif = client.post("/api/notification-preferences/test", headers=headers)
    assert test_notif.status_code == 200, test_notif.text
    missing_preview = client.get(
        "/api/admin/notifications/intents/no-such-intent/recovery-preview",
        headers=headers,
    )
    assert missing_preview.status_code == 404
    assert missing_preview.json()["detail"] == "Intent not found."
    missing_supp = client.post(
        "/api/admin/notifications/suppressions/no-such-suppression/recover",
        headers=headers,
        json={"recovery_action": "Verified replacement address for bounce"},
    )
    assert missing_supp.status_code == 404
    assert missing_supp.json()["detail"] == "Suppression not found."

    # --- admin ---
    assert client.get("/api/admin/security-policy", headers=headers).status_code == 200
    ai_policy = client.get("/api/admin/tenant-ai-policy", headers=headers)
    assert ai_policy.status_code == 200
    assert ai_policy.json()["policy_version"] == 1
    with get_session_factory()() as session:
        assert session.scalar(select(func.count()).select_from(TenantAIPolicy)) == 0

    ai_patched = client.patch(
        "/api/admin/tenant-ai-policy",
        headers=headers,
        json={"workspace_assistant_enabled": True, "expected_version": 1},
    )
    assert ai_patched.status_code == 200
    assert ai_patched.json()["policy_version"] == 2

    ai_conflict = client.patch(
        "/api/admin/tenant-ai-policy",
        headers=headers,
        json={"workspace_assistant_enabled": False, "expected_version": 1},
    )
    assert ai_conflict.status_code == 409
    assert ai_conflict.json()["type"] == "tenant_ai_policy_version_conflict"
    assert ai_conflict.json()["current_version"] == 2

    bad_iso = client.get(
        "/api/admin/audit/export",
        params={"since": "not-a-timestamp"},
        headers=headers,
    )
    assert bad_iso.status_code == 400
    assert bad_iso.json()["type"] == "invalid_parameter"

    audit_ok = client.get("/api/admin/audit/export", headers=headers)
    assert audit_ok.status_code == 200

    # --- billing ---
    assert client.get("/api/billing/plans", headers=headers).status_code == 200
    assert client.get("/api/billing/current", headers=headers).status_code == 200
    assert client.get("/api/billing/usage", headers=headers).status_code == 200
    assert client.get("/api/billing/credit-ledger", headers=headers).status_code == 200
    assert client.get("/api/billing/reports/spend", headers=headers).status_code == 200

    # --- teams ---
    created_team = client.post(
        "/api/teams/",
        headers=headers,
        json={"name": "Wave 3A Litigation", "slug": "wave3a-litigation"},
    )
    assert created_team.status_code == 201, created_team.text
    team_id = created_team.json()["id"]
    listed_teams = client.get("/api/teams/", headers=headers)
    assert listed_teams.status_code == 200
    assert any(t["id"] == team_id for t in listed_teams.json()["teams"])
    updated_team = client.patch(
        f"/api/teams/{team_id}",
        headers=headers,
        json={"name": "Wave 3A Commercial Litigation"},
    )
    assert updated_team.status_code == 200
    assert updated_team.json()["name"] == "Wave 3A Commercial Litigation"
    scoping = client.put("/api/teams/scoping", headers=headers, json={"enabled": True})
    assert scoping.status_code == 200
    assert scoping.json()["enabled"] is True
    deleted_team = client.delete(f"/api/teams/{team_id}", headers=headers)
    assert deleted_team.status_code == 204

    # --- platform_admin (non-founder must be refused with 403) ---
    denied_enrollments = client.get("/api/platform-admin/enrollments", headers=headers)
    assert denied_enrollments.status_code == 403
