"""Wave 3 coverage suite 1: closes all five <50% backend modules plus
core, db, workers, workflows, and governance gaps."""

from __future__ import annotations

import asyncio
import json
import logging
import signal
import sys
import threading
import types
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import httpx
import jwt
import pytest
from fastapi import HTTPException
from pydantic import SecretStr
from sqlalchemy import MetaData, create_engine

from caseops_api.core import native_auth, observability
from caseops_api.db import (
    deferred_finalize_v2,
    deferred_trigger_narrowing_v2,
    matter_readthrough_page_schema_v1,
    task_queue_page_schema_v1,
    task_queue_trigger_narrowing_v2,
)
from caseops_api.governance import data_class_projection
from caseops_api.governance.types import ProjectionState, ReviewedDataClass
from caseops_api.services import (
    bench_analysis_layers,
    bench_strategy,
    employee_mailer,
)
from caseops_api.workers import _common as workers_common
from caseops_api.workflows import notification_intents
from caseops_api.workflows.notification_intent_contracts import (
    NotificationDeliveryWorkflowInput,
    NotificationIntentRuntimeProbeInput,
    OutlookDurableSyncWorkflowInput,
)

# ---------------------------------------------------------------------------
# 1. services/employee_mailer.py
# ---------------------------------------------------------------------------


def test_employee_mailer_all_paths(monkeypatch: pytest.MonkeyPatch) -> None:
    def _settings(
        *,
        env: str = "production",
        api_key: str | None = "sg-key",
        sender: str | None = "noreply@caseops.ai",
    ) -> SimpleNamespace:
        return SimpleNamespace(
            env=env,
            public_app_url="https://caseops.ai/",
            sendgrid_api_key=api_key,
            sendgrid_sender_email=sender,
            sendgrid_sender_name="CaseOps",
        )

    monkeypatch.setattr(employee_mailer, "get_settings", lambda: _settings())
    assert (
        employee_mailer.employee_account_url("tok+1/=", purpose="setup")
        == "https://caseops.ai/account/setup?token=tok%2B1%2F%3D"
    )
    assert (
        employee_mailer.employee_account_url("tok2", purpose="password_reset")
        == "https://caseops.ai/account/reset-password?token=tok2"
    )

    # Missing SendGrid configuration
    monkeypatch.setattr(employee_mailer, "get_settings", lambda: _settings(api_key=None))
    assert employee_mailer.send_employee_account_link(
        to_email="a@example.com",
        full_name="Asha",
        company_display_name="Sharma Chambers",
        token="t1",
        purpose="setup",
    ) == (False, "sendgrid not configured")

    # Non-prod env blocked
    monkeypatch.setattr(employee_mailer, "get_settings", lambda: _settings(env="test"))
    assert employee_mailer.send_employee_account_link(
        to_email="a@example.com",
        full_name="Asha",
        company_display_name="Sharma Chambers",
        token="t1",
        purpose="setup",
    ) == (False, "non-prod")

    # Prod: 202 success for setup and 200 success for password_reset
    monkeypatch.setattr(employee_mailer, "get_settings", lambda: _settings(env="production"))
    captured: list[dict] = []

    def _ok_post(url: str, *, headers: dict, json: dict, timeout: int) -> SimpleNamespace:
        captured.append({"url": url, "headers": headers, "json": json, "timeout": timeout})
        return SimpleNamespace(status_code=202 if len(captured) == 1 else 200, text="accepted")

    monkeypatch.setattr(employee_mailer.httpx, "post", _ok_post)
    assert employee_mailer.send_employee_account_link(
        to_email="a@example.com",
        full_name="Asha",
        company_display_name="Sharma Chambers",
        token="t1",
        purpose="setup",
    ) == (True, None)
    assert "Set up your Sharma Chambers CaseOps account" in captured[0]["json"]["subject"]

    assert employee_mailer.send_employee_account_link(
        to_email="a@example.com",
        full_name="Asha",
        company_display_name="Sharma Chambers",
        token="t2",
        purpose="password_reset",
    ) == (True, None)
    assert "Reset your Sharma Chambers CaseOps password" in captured[1]["json"]["subject"]

    # Non-200/202 SendGrid response
    monkeypatch.setattr(
        employee_mailer.httpx,
        "post",
        lambda *a, **kw: SimpleNamespace(status_code=500, text="upstream boom"),
    )
    ok, err = employee_mailer.send_employee_account_link(
        to_email="a@example.com",
        full_name="Asha",
        company_display_name="Sharma Chambers",
        token="t3",
        purpose="setup",
    )
    assert ok is False and err == "sendgrid 500: upstream boom"

    # Network error
    def _boom(*_a, **_kw):
        raise httpx.ConnectError("timed out")

    monkeypatch.setattr(employee_mailer.httpx, "post", _boom)
    ok, err = employee_mailer.send_employee_account_link(
        to_email="a@example.com",
        full_name="Asha",
        company_display_name="Sharma Chambers",
        token="t4",
        purpose="setup",
    )
    assert ok is False and err is not None and err.startswith("network:")


# ---------------------------------------------------------------------------
# 2. services/bench_analysis_layers.py & services/bench_strategy.py
# ---------------------------------------------------------------------------


def test_bench_analysis_layers_all_layers(monkeypatch: pytest.MonkeyPatch) -> None:
    batches = [["auth-1", "auth-2"], []]
    commits = 0
    executed_sql: list[str] = []

    class _FakeSession:
        def scalars(self, _query):
            return batches.pop(0)

        def execute(self, stmt, _params=None):
            sql = str(stmt)
            executed_sql.append(sql)
            return SimpleNamespace(rowcount=7 if "INSERT INTO" in sql else 0)

        def commit(self):
            nonlocal commits
            commits += 1

    monkeypatch.setattr(
        bench_analysis_layers,
        "rebuild_authority_mapping",
        lambda _s, *, authority_document_id, commit: SimpleNamespace(
            mapped=2,
            inserted=1,
            collisions=1 if authority_document_id == "auth-2" else 0,
            unresolved=0,
        ),
    )

    summary = bench_analysis_layers.refresh_all_layers(_FakeSession(), batch_size=2)  # type: ignore[arg-type]
    assert summary.judge_decision_index_rows == 5
    assert summary.judge_decision_index_inserted == 2
    assert summary.skipped_unmatched_judges == 1
    assert summary.judge_authority_affinity_rows == 7
    assert summary.judge_statute_focus_rows == 7
    assert commits == 3
    assert any("judge_authority_affinity" in sql for sql in executed_sql)
    assert any("judge_statute_focus" in sql for sql in executed_sql)


def test_bench_strategy_buckets_resolution_and_build(monkeypatch: pytest.MonkeyPatch) -> None:
    assert bench_strategy._evidence_bucket(25) == "strong"
    assert bench_strategy._evidence_bucket(5) == "partial"
    assert bench_strategy._evidence_bucket(1) == "weak"
    assert bench_strategy._evidence_bucket(0) == "insufficient"

    class _FakeResult:
        def __init__(self, row=None, rows=None):
            self._row = row
            self._rows = rows or []

        def fetchone(self):
            return self._row

        def fetchall(self):
            return self._rows

    # No listing row -> empty bench
    class _EmptySession:
        def execute(self, _stmt, _params=None):
            return _FakeResult(row=None)

    empty_resp = bench_strategy.build_bench_strategy(
        _EmptySession(),  # type: ignore[arg-type]
        matter_id="m-1",
        company_id="c-1",
    )
    assert empty_resp.evidence_quality == "insufficient"
    assert empty_resp.bench_judge_ids == []

    # Invalid JSON / non-list JSON -> empty bench
    class _BadJsonSession:
        def __init__(self, raw):
            self.raw = raw

        def execute(self, _stmt, _params=None):
            return _FakeResult(row=(self.raw, "court-1"))

    assert bench_strategy._resolve_bench_judge_ids(_BadJsonSession("{broken"), "m-1", "c-1") == []  # type: ignore[arg-type]
    assert bench_strategy._resolve_bench_judge_ids(_BadJsonSession('{"a": 1}'), "m-1", "c-1") == []  # type: ignore[arg-type]

    # Mixed dict + legacy string + duplicate + unmatched string + full build_bench_strategy
    import caseops_api.services.judge_aliases as judge_aliases_mod

    monkeypatch.setattr(
        judge_aliases_mod,
        "match_candidates",
        lambda _s, *, raw_text, court_id: (
            [SimpleNamespace(judge_id="j-2")] if "Mehta" in raw_text else []
        ),
    )

    class _FullSession:
        def execute(self, stmt, _params=None):
            sql = str(stmt)
            if "matter_cause_list_entries" in sql:
                payload = json.dumps(
                    [
                        {"judge_id": "j-1"},
                        {"judge_id": "j-1"},
                        "Justice A. Mehta",
                        "Unknown Judge",
                    ]
                )
                return _FakeResult(row=(payload, "court-1"))
            if "judge_authority_affinity" in sql:
                return _FakeResult(rows=[("auth-1", "Dalpat Kumar", 14, 2024, "j-sample-1")])
            if "judge_statute_focus" in sql:
                return _FakeResult(
                    rows=[("sec-1", "st-1", "138", "Dishonour", 9, None, "j-sample-2")]
                )
            return _FakeResult()

        def scalar(self, _stmt, _params=None):
            return 22

    resp = bench_strategy.build_bench_strategy(
        _FullSession(),  # type: ignore[arg-type]
        matter_id="m-1",
        company_id="c-1",
    )
    assert resp.bench_judge_ids == ["j-1", "j-2"]
    assert resp.total_decisions_indexed == 22
    assert resp.evidence_quality == "strong"
    assert resp.top_authorities[0].title == "Dalpat Kumar"
    assert resp.top_authorities[0].last_year == 2024
    assert resp.top_statute_sections[0].section_number == "138"
    assert resp.top_statute_sections[0].last_year is None


# ---------------------------------------------------------------------------
# 3. Frozen & v2 DB schema/trigger helpers (5 modules -> 100%)
# ---------------------------------------------------------------------------


class _RecordingConn:
    def __init__(self, dialect_name: str, *, scalar_values: list | None = None):
        self.dialect = SimpleNamespace(name=dialect_name)
        self.statements: list[str] = []
        self._scalars = list(scalar_values or [])

    def exec_driver_sql(self, sql: str, *_args, **_kwargs):
        self.statements.append(sql)
        val = self._scalars.pop(0) if self._scalars else 1
        return SimpleNamespace(scalar=lambda: val, all=lambda: [])


def test_db_schema_and_trigger_helpers_all_dialects() -> None:
    # A. matter_readthrough_page_schema_v1
    meta = MetaData()
    tables = matter_readthrough_page_schema_v1.define_tables(meta)
    assert matter_readthrough_page_schema_v1.DIRTY in tables
    sqlite_engine = create_engine("sqlite:///:memory:")
    with sqlite_engine.begin() as conn:
        matter_readthrough_page_schema_v1.create_tables(conn)
        matter_readthrough_page_schema_v1.install(conn)
        matter_readthrough_page_schema_v1.backfill(conn)
    sqlite_engine.dispose()

    pg = _RecordingConn("postgresql")
    matter_readthrough_page_schema_v1.install_model_schema(meta, pg, tables=list(tables.values()))
    assert any("LOCK TABLE" in s for s in pg.statements)
    assert any("caseops_readthrough_rebuild_v1" in s for s in pg.statements)
    assert any("backfill" in s for s in pg.statements)

    # Skipped when unrelated tables created
    pg_skip = _RecordingConn("postgresql")
    matter_readthrough_page_schema_v1.install_model_schema(meta, pg_skip, tables=[])
    assert pg_skip.statements == []

    with pytest.raises(RuntimeError, match="reviewed database dialect"):
        matter_readthrough_page_schema_v1.install(_RecordingConn("mysql"))

    # B. deferred_trigger_narrowing_v2
    assert len(deferred_trigger_narrowing_v2.postgres_statements(include_readthrough=False)) == 1
    assert len(deferred_trigger_narrowing_v2.postgres_statements(include_readthrough=True)) == 4
    deferred_trigger_narrowing_v2.install(_RecordingConn("sqlite"))
    with pytest.raises(RuntimeError, match="reviewed database dialect"):
        deferred_trigger_narrowing_v2.install(_RecordingConn("oracle"))
    pg_n = _RecordingConn("postgresql", scalar_values=[True])
    deferred_trigger_narrowing_v2.install_model_schema(
        meta, pg_n, tables=[SimpleNamespace(name="matters")]
    )
    assert any("DROP TRIGGER IF EXISTS readthrough_source_v1" in s for s in pg_n.statements)
    # Non-postgres or unrelated tables return early
    pg_n2 = _RecordingConn("postgresql")
    deferred_trigger_narrowing_v2.install_model_schema(
        meta, pg_n2, tables=[SimpleNamespace(name="other")]
    )
    assert pg_n2.statements == []
    deferred_trigger_narrowing_v2.install_model_schema(
        meta, _RecordingConn("sqlite"), tables=[SimpleNamespace(name="users")]
    )

    # C. task_queue_page_schema_v1
    pg_tq = _RecordingConn("postgresql")
    task_queue_page_schema_v1.install(pg_tq)
    task_queue_page_schema_v1.backfill(pg_tq)
    assert any("caseops_finalize_task_queue" in s for s in pg_tq.statements)
    assert any("caseops_refresh_task_queue_group" in s for s in pg_tq.statements)
    with pytest.raises(RuntimeError, match="reviewed database dialect"):
        task_queue_page_schema_v1.install(_RecordingConn("mssql"))

    fake_meta = SimpleNamespace(
        tables={
            "matter_tasks": object(),
            task_queue_page_schema_v1.GROUPS: object(),
            task_queue_page_schema_v1.PAGES: object(),
        }
    )
    pg_tq2 = _RecordingConn("postgresql")
    task_queue_page_schema_v1.install_model_schema(
        fake_meta, pg_tq2, tables=[SimpleNamespace(name=task_queue_page_schema_v1.PAGES)]
    )
    assert any("LOCK TABLE matter_tasks" in s for s in pg_tq2.statements)

    # D. deferred_finalize_v2
    assert len(deferred_finalize_v2.postgres_statements(include_counsel=False)) == 4
    assert len(deferred_finalize_v2.postgres_statements(include_counsel=True)) == 6
    deferred_finalize_v2.install(_RecordingConn("sqlite"))
    with pytest.raises(RuntimeError, match="reviewed database dialect"):
        deferred_finalize_v2.install(_RecordingConn("mysql"))
    pg_df = _RecordingConn("postgresql", scalar_values=[True])
    deferred_finalize_v2.install_model_schema(
        meta,
        pg_df,
        tables=[SimpleNamespace(name=n) for n in deferred_finalize_v2.REQUIRED_DIRTY_TABLES],
    )
    assert any("caseops_counsel_finalize_v1" in s for s in pg_df.statements)
    pg_df_skip = _RecordingConn("postgresql")
    deferred_finalize_v2.install_model_schema(meta, pg_df_skip, tables=[])
    assert pg_df_skip.statements == []
    deferred_finalize_v2.install_model_schema(meta, _RecordingConn("sqlite"), tables=[])

    # E. task_queue_trigger_narrowing_v2
    assert len(task_queue_trigger_narrowing_v2.postgres_statements(include_finalizer=False)) == 6
    assert len(task_queue_trigger_narrowing_v2.postgres_statements(include_finalizer=True)) == 8
    task_queue_trigger_narrowing_v2.apply_postgres_schema(_RecordingConn("sqlite"))
    with pytest.raises(RuntimeError, match="reviewed database dialect"):
        task_queue_trigger_narrowing_v2.apply_postgres_schema(_RecordingConn("mysql"))
    # Unrelated table / sqlite / no task queue proc / full install
    task_queue_trigger_narrowing_v2.install_model_schema(
        meta, _RecordingConn("sqlite"), tables=[SimpleNamespace(name="matter_tasks")]
    )
    pg_tqn_skip = _RecordingConn("postgresql")
    task_queue_trigger_narrowing_v2.install_model_schema(
        meta, pg_tqn_skip, tables=[SimpleNamespace(name="unrelated")]
    )
    assert pg_tqn_skip.statements == []

    pg_tqn_no_proc = _RecordingConn("postgresql", scalar_values=[False])
    task_queue_trigger_narrowing_v2.install_model_schema(
        meta, pg_tqn_no_proc, tables=[SimpleNamespace(name="matter_tasks")]
    )
    assert len(pg_tqn_no_proc.statements) == 1

    pg_tqn_full = _RecordingConn("postgresql", scalar_values=[True, 3])
    task_queue_trigger_narrowing_v2.install_model_schema(
        meta, pg_tqn_full, tables=[SimpleNamespace(name="matter_tasks")]
    )
    assert any("caseops_finalize_task_queue" in s for s in pg_tqn_full.statements)


# ---------------------------------------------------------------------------
# 4. core/observability.py & core/native_auth.py
# ---------------------------------------------------------------------------


def test_core_observability_logging_and_tracing(monkeypatch: pytest.MonkeyPatch) -> None:
    observability.clear_context()
    observability.set_request_id("req-12345678")
    observability.set_tenant_context(
        tenant_id="co-1", user_id="u-1", membership_id="m-1", matter_id="mat-1"
    )
    observability.set_matter_context("mat-2")
    assert observability.get_request_id() == "req-12345678"
    assert observability.ensure_request_id("valid_req-1234") == "valid_req-1234"
    assert len(observability.ensure_request_id("bad!")) == 32

    # JsonLogFormatter: content field, list, dict, unserializable extra, exc_info, stack_info
    class _Unserializable:
        def __str__(self):
            raise TypeError("cannot stringify")

        def __repr__(self):
            return "secret bearer tok_abc"

    fmt = observability.JsonLogFormatter()
    rec = logging.LogRecord(
        name="caseops.test",
        level=logging.INFO,
        pathname=__file__,
        lineno=1,
        msg="hello %s",
        args=("world",),
        exc_info=None,
    )
    rec.body_text = "privileged client content"
    rec.tags = ["a", {"nested": "val"}]
    rec.bad_obj = _Unserializable()
    rec.stack_info = "Stack line 1"
    rec.request_id = "ignored-duplicate-key"
    rec._private = "skipped"
    rendered = json.loads(fmt.format(rec))
    assert rendered["matter_id"] == "mat-2"
    assert rendered["stack_info"] == "Stack line 1"
    assert "privileged client content" not in str(rendered["body_text"])
    assert rendered["tags"] == ["a", {"nested": "val"}]

    # TextLogFormatter with and without context
    tfmt = observability.TextLogFormatter()
    assert "[rid=req-12345678 tenant=co-1 matter=mat-2]" in tfmt.format(rec)
    observability.clear_context()
    assert "[" not in tfmt.format(rec)

    # configure_logging text & json replacing existing handler
    monkeypatch.setenv("CASEOPS_LOG_FORMAT", "text")
    monkeypatch.setenv("CASEOPS_LOG_LEVEL", "DEBUG")
    observability.configure_logging()
    monkeypatch.setenv("CASEOPS_LOG_FORMAT", "json")
    observability.configure_logging()
    root = logging.getLogger()
    owned = [h for h in root.handlers if getattr(h, "_caseops", False)]
    assert len(owned) == 1

    # configure_tracing: disabled -> enabled with stubbed opentelemetry modules -> idempotent
    monkeypatch.setattr(observability, "_otel_configured", False)
    monkeypatch.setenv("CASEOPS_OTEL_ENABLED", "false")
    observability.configure_tracing()
    assert observability._otel_configured is False

    instrumented: list[str] = []
    otel_pkg = types.ModuleType("opentelemetry")
    trace_mod = types.ModuleType("opentelemetry.trace")
    trace_mod.set_tracer_provider = lambda p: instrumented.append(f"provider:{type(p).__name__}")  # type: ignore[attr-defined]
    otel_pkg.trace = trace_mod  # type: ignore[attr-defined]

    sdk_res = types.ModuleType("opentelemetry.sdk.resources")
    sdk_res.Resource = SimpleNamespace(create=lambda attrs: attrs)  # type: ignore[attr-defined]

    class _Provider:
        def __init__(self, resource):
            self.resource = resource

        def add_span_processor(self, proc):
            instrumented.append(f"proc:{type(proc).__name__}")

    sdk_trace = types.ModuleType("opentelemetry.sdk.trace")
    sdk_trace.TracerProvider = _Provider  # type: ignore[attr-defined]

    class _BatchProc:
        def __init__(self, exp):
            self.exp = exp

    sdk_export = types.ModuleType("opentelemetry.sdk.trace.export")
    sdk_export.BatchSpanProcessor = _BatchProc  # type: ignore[attr-defined]

    otlp_mod = types.ModuleType("opentelemetry.exporter.otlp.proto.http.trace_exporter")
    otlp_mod.OTLPSpanExporter = lambda endpoint: ("otlp", endpoint)  # type: ignore[attr-defined]

    inst_fa = types.ModuleType("opentelemetry.instrumentation.fastapi")
    inst_fa.FastAPIInstrumentor = SimpleNamespace(  # type: ignore[attr-defined]
        instrument_app=lambda app: instrumented.append(f"fastapi:{app}")
    )
    inst_sa = types.ModuleType("opentelemetry.instrumentation.sqlalchemy")
    inst_sa.SQLAlchemyInstrumentor = lambda: SimpleNamespace(  # type: ignore[attr-defined]
        instrument=lambda: instrumented.append("sqlalchemy")
    )
    inst_hx = types.ModuleType("opentelemetry.instrumentation.httpx")
    inst_hx.HTTPXClientInstrumentor = lambda: SimpleNamespace(  # type: ignore[attr-defined]
        instrument=lambda: instrumented.append("httpx")
    )

    for name, mod in {
        "opentelemetry": otel_pkg,
        "opentelemetry.trace": trace_mod,
        "opentelemetry.sdk": types.ModuleType("opentelemetry.sdk"),
        "opentelemetry.sdk.resources": sdk_res,
        "opentelemetry.sdk.trace": sdk_trace,
        "opentelemetry.sdk.trace.export": sdk_export,
        "opentelemetry.exporter": types.ModuleType("opentelemetry.exporter"),
        "opentelemetry.exporter.otlp": types.ModuleType("opentelemetry.exporter.otlp"),
        "opentelemetry.exporter.otlp.proto": types.ModuleType("opentelemetry.exporter.otlp.proto"),
        "opentelemetry.exporter.otlp.proto.http": types.ModuleType(
            "opentelemetry.exporter.otlp.proto.http"
        ),
        "opentelemetry.exporter.otlp.proto.http.trace_exporter": otlp_mod,
        "opentelemetry.instrumentation": types.ModuleType("opentelemetry.instrumentation"),
        "opentelemetry.instrumentation.fastapi": inst_fa,
        "opentelemetry.instrumentation.sqlalchemy": inst_sa,
        "opentelemetry.instrumentation.httpx": inst_hx,
    }.items():
        monkeypatch.setitem(sys.modules, name, mod)

    monkeypatch.setenv("CASEOPS_OTEL_ENABLED", "true")
    observability.configure_tracing(application="demo-app")
    assert observability._otel_configured is True
    assert "fastapi:demo-app" in instrumented
    assert "sqlalchemy" in instrumented
    assert "httpx" in instrumented
    # Second call short-circuits cleanly
    count_before = len(instrumented)
    observability.configure_tracing(application="demo-app")
    assert len(instrumented) == count_before
    monkeypatch.setattr(observability, "_otel_configured", False)


def test_core_native_auth_edge_branches(monkeypatch: pytest.MonkeyPatch) -> None:
    good_hex = "0123456789abcdef" * 4
    # Periodic secret rejected even though >=8 distinct hex chars
    assert native_auth._production_signing_secret_ready(good_hex) is False
    non_periodic = "0123456789abcdef1123456789abcdef2123456789abcdef3123456789abcdef"
    assert native_auth._production_signing_secret_ready(non_periodic) is True

    # Invalid URL ValueError branch
    assert native_auth._registered_https_uri("https://[invalid-ipv6") is False

    # Non-local env without secret -> TokenValidationError
    monkeypatch.setattr(
        native_auth,
        "get_settings",
        lambda: SimpleNamespace(
            env="production",
            auth_secret="a" * 64,
            native_auth_enabled=True,
            native_signing_enabled=True,
            native_signing_secret=None,
            native_redirect_uris=["https://caseops.ai/native/oauth/callback"],
        ),
    )
    with pytest.raises(native_auth.TokenValidationError):
        native_auth.signing_key()

    # Non-local env with weak secret -> TokenValidationError
    monkeypatch.setattr(
        native_auth,
        "get_settings",
        lambda: SimpleNamespace(
            env="production",
            auth_secret="a" * 64,
            native_auth_enabled=True,
            native_signing_enabled=True,
            native_signing_secret=SecretStr(good_hex),
            native_redirect_uris=["https://caseops.ai/native/oauth/callback"],
        ),
    )
    with pytest.raises(native_auth.TokenValidationError):
        native_auth.signing_key()
    with pytest.raises(HTTPException) as exc:
        native_auth.require_native_issuance()
    assert exc.value.status_code == 503

    # Non-local with non-HTTPS redirect in allowlist -> 503
    monkeypatch.setattr(
        native_auth,
        "get_settings",
        lambda: SimpleNamespace(
            env="production",
            auth_secret="a" * 64,
            native_auth_enabled=True,
            native_signing_enabled=True,
            native_signing_secret=SecretStr(non_periodic),
            native_redirect_uris=["http://insecure.example/callback"],
        ),
    )
    with pytest.raises(HTTPException) as exc2:
        native_auth.require_native_issuance()
    assert exc2.value.status_code == 503

    # Token with wrong kind claim rejected
    now = datetime.now(UTC)
    monkeypatch.setattr(native_auth, "signing_key", lambda: non_periodic)
    bad_kind = native_auth.NATIVE_ACCESS_PREFIX + jwt.encode(
        {
            "kind": "other",
            "aud": native_auth.NATIVE_AUDIENCE,
            "iss": native_auth.NATIVE_ISSUER,
            "sid": "s1",
            "sub": "u1",
            "membership_id": "m1",
            "company_id": "c1",
            "iat": now,
            "exp": now + timedelta(minutes=5),
        },
        non_periodic,
        algorithm="HS256",
    )
    with pytest.raises(native_auth.TokenValidationError):
        native_auth.decode_native_access_token(bad_kind)


# ---------------------------------------------------------------------------
# 5. workers/_common.py, workflows/notification_intents.py, governance/data_class_projection.py
# ---------------------------------------------------------------------------


def test_workers_common_shutdown_handlers(monkeypatch: pytest.MonkeyPatch) -> None:
    workers_common.bootstrap_worker_logging()

    # Non-main thread returns empty dict
    non_main_result: list[dict] = []

    def _run_in_thread():
        non_main_result.append(workers_common.install_shutdown_signal_handlers(threading.Event()))

    t = threading.Thread(target=_run_in_thread)
    t.start()
    t.join()
    assert non_main_result == [{}]

    # Main thread installs and invokes handler (valid + unknown signal number)
    stop = threading.Event()
    installed: dict[int, object] = {}

    def _fake_signal(sig, handler):
        if sig == signal.SIGINT:
            raise OSError("not supported")
        installed[int(sig)] = handler

    monkeypatch.setattr(workers_common.signal, "getsignal", lambda _s: signal.SIG_DFL)
    monkeypatch.setattr(workers_common.signal, "signal", _fake_signal)
    logger = logging.getLogger("caseops.test.worker")
    prev = workers_common.install_shutdown_signal_handlers(stop, logger=logger)
    assert int(signal.SIGTERM) in prev
    handler = installed[int(signal.SIGTERM)]
    assert callable(handler)
    handler(int(signal.SIGTERM), None)
    assert stop.is_set()
    handler(99999, None)  # ValueError fallback in signal.Signals(signum)


def test_workflows_notification_intents_all_entrypoints(monkeypatch: pytest.MonkeyPatch) -> None:
    import caseops_api.services.calendar_sync as cal_sync_mod

    monkeypatch.setattr(
        cal_sync_mod,
        "process_durable_outlook_sync_by_company",
        lambda company_id, **_kw: SimpleNamespace(
            status="completed",
            adp20_readiness="ready",
            examined=3,
            synced=2,
            failed=0,
            retry_scheduled=0,
            dead_lettered=0,
            skipped=1,
            replayed=0,
            provider_calls=2,
            missing_config_names=[],
            missing_approval_keys=[],
        ),
    )

    out = notification_intents.outlook_durable_sync_activity(
        OutlookDurableSyncWorkflowInput(
            company_id="co-123456",
            initiated_by_membership_id="mem-1",
            range_from="2026-12-01",
            range_to="2026-12-31",
            replay_failed_only=False,
            limit=20,
            metadata={"source": "test"},
        )
    )
    assert out.status == "completed"
    assert out.synced == 2
    assert out.metadata["provider_calls"] == 2

    # Exercise all 3 Workflow.run methods via monkeypatched workflow.execute_activity
    async def _fake_exec(fn, payload, **_kw):
        return (fn.__name__, payload)

    monkeypatch.setattr(notification_intents.workflow, "execute_activity", _fake_exec)
    r1 = asyncio.run(
        notification_intents.NotificationIntentRuntimeProbeWorkflow().run(
            NotificationIntentRuntimeProbeInput(probe_ref="p1", metadata={})
        )
    )
    r2 = asyncio.run(
        notification_intents.NotificationDeliveryIntentWorkflow().run(
            NotificationDeliveryWorkflowInput(intent_id="i-1", company_id="c-1", metadata={})
        )
    )
    r3 = asyncio.run(
        notification_intents.OutlookDurableSyncWorkflow().run(
            OutlookDurableSyncWorkflowInput(company_id="c-1", metadata={})
        )
    )
    assert r1[0] == "notification_intent_noop_activity"
    assert r2[0] == "notification_delivery_intent_activity"
    assert r3[0] == "outlook_durable_sync_activity"


def test_governance_data_class_projection_remaining_branches(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    data_class_projection.reset_projection_state_cache()
    stale = ProjectionState(status="stale", reason="orm_schema_fingerprint_mismatch", detail="old")
    monkeypatch.setattr(data_class_projection, "_structural_state", lambda: stale)
    assert data_class_projection.admissible_data_classes() is None
    assert data_class_projection.inventoried_sql_table_ids() is None
    assert data_class_projection.review_coverage(SimpleNamespace()) is None  # type: ignore[arg-type]

    # Current state with non-company-scoped class & non-SQL inventoried class & failing inspect
    current = ProjectionState(status="current", reason=None, detail="ok")
    monkeypatch.setattr(data_class_projection, "_structural_state", lambda: current)
    fake_entry = ReviewedDataClass(
        id="global_ref",
        table_name="global_ref",
        source_slice="IPLF-028A",
        company_scope="none",
        company_key=None,
        storage="postgres",
        confidentiality="public",
        legal_hold_disposition="exempt",
    )
    fake_mod = SimpleNamespace(
        ADMITTED_DATA_CLASSES={"global_ref": fake_entry},
        REVIEWED_ELSEWHERE_DATA_CLASSES={},
        INVENTORIED_SQL_TABLES=frozenset(),
        INVENTORIED_NON_SQL_CLASSES=frozenset({"gcs_blobs"}),
    )
    monkeypatch.setattr(data_class_projection, "_module", lambda: fake_mod)
    assert data_class_projection.admissible_data_classes() == (fake_entry,)

    with pytest.raises(HTTPException) as exc_scope:
        data_class_projection.require_admissible_data_class("global_ref")
    assert exc_scope.value.detail["type"] == "data_class_not_company_scoped"

    with pytest.raises(HTTPException) as exc_nonsql:
        data_class_projection.require_admissible_data_class("gcs_blobs")
    assert exc_nonsql.value.detail["type"] == "data_class_registered_but_not_reviewed"

    class _BadBindSession:
        def get_bind(self):
            raise RuntimeError("db unavailable")

    assert data_class_projection.review_coverage(_BadBindSession()) is None  # type: ignore[arg-type]
    data_class_projection.reset_projection_state_cache()
