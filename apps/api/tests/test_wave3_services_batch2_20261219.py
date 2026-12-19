"""Wave 3 coverage suite 2: lifts 9 low-coverage services (<72%) to ~100%."""

from __future__ import annotations

import sys
import types
from contextlib import contextmanager
from datetime import date, datetime
from types import SimpleNamespace

import httpx
import pytest
from fastapi import HTTPException
from sqlalchemy.dialects import postgresql
from sqlalchemy.exc import DBAPIError

from caseops_api.db.models import (
    MatterOutsideCounselAssignment,
    OutsideCounselSpendRecord,
    PlatformAdminMembership,
)
from caseops_api.schemas.ip_deadlines import (
    IpDeadlineCalculationRequest,
    LegalCalendarSnapshot,
    ResponsibilityEvidence,
)
from caseops_api.services import (
    assignment_memberships,
    counsel_read_pages,
    display_dates,
    google_translation,
    ip_deadlines,
    platform_admin,
    portal_mailer,
    qa_document_quiescence,
    voyage_usage,
)

# ---------------------------------------------------------------------------
# 1. services/portal_mailer.py
# ---------------------------------------------------------------------------


def test_portal_mailer_all_paths(monkeypatch: pytest.MonkeyPatch) -> None:
    def _cfg(*, env: str = "production", key: str | None = "sg", sender: str | None = "no@co.in"):
        return SimpleNamespace(
            env=env,
            public_app_url="https://caseops.ai/",
            sendgrid_api_key=key,
            sendgrid_sender_email=sender,
            sendgrid_sender_name="CaseOps",
        )

    monkeypatch.setattr(portal_mailer, "get_settings", lambda: _cfg())
    assert portal_mailer.portal_verify_url("a+b") == "https://caseops.ai/portal/verify?token=a%2Bb"
    assert portal_mailer._safe_attachment_slug("INV/2026 #1") == "INV-2026-1"
    assert portal_mailer._safe_attachment_slug("...") == "invoice"

    # Magic link: unconfigured / non-prod / 202 / 500 / network error
    monkeypatch.setattr(portal_mailer, "get_settings", lambda: _cfg(key=None))
    assert portal_mailer.send_portal_magic_link(
        to_email="c@ex.com", full_name="Client", company_display_name="Firm", token="tok"
    ) == (False, "sendgrid not configured")

    monkeypatch.setattr(portal_mailer, "get_settings", lambda: _cfg(env="test"))
    assert portal_mailer.send_portal_magic_link(
        to_email="c@ex.com", full_name="Client", company_display_name="Firm", token="tok"
    ) == (False, "non-prod")

    monkeypatch.setattr(portal_mailer, "get_settings", lambda: _cfg(env="production"))
    monkeypatch.setattr(
        portal_mailer.httpx,
        "post",
        lambda *a, **kw: SimpleNamespace(
            status_code=202, text="ok", headers={"X-Message-Id": "m1"}
        ),
    )
    assert portal_mailer.send_portal_magic_link(
        to_email="c@ex.com", full_name="Client", company_display_name="Firm", token="tok"
    ) == (True, None)

    monkeypatch.setattr(
        portal_mailer.httpx,
        "post",
        lambda *a, **kw: SimpleNamespace(status_code=429, text="rate limited", headers={}),
    )
    assert portal_mailer.send_portal_magic_link(
        to_email="c@ex.com", full_name="Client", company_display_name="Firm", token="tok"
    ) == (False, "sendgrid 429: rate limited")

    def _net_err(*_a, **_kw):
        raise httpx.ConnectError("down")

    monkeypatch.setattr(portal_mailer.httpx, "post", _net_err)
    ok, err = portal_mailer.send_portal_magic_link(
        to_email="c@ex.com", full_name="Client", company_display_name="Firm", token="tok"
    )
    assert ok is False and err is not None and err.startswith("network:")

    # _send_via_sendgrid_with_attachments: unconfigured, 200, 500
    monkeypatch.setattr(portal_mailer, "get_settings", lambda: _cfg(key=None))
    assert portal_mailer._send_via_sendgrid_with_attachments(
        to_email="c@ex.com", recipient_name=None, subject="s", body_text="b", attachments=[]
    ) == (False, None, "sendgrid not configured")

    monkeypatch.setattr(portal_mailer, "get_settings", lambda: _cfg(env="production"))
    monkeypatch.setattr(
        portal_mailer.httpx,
        "post",
        lambda *a, **kw: SimpleNamespace(
            status_code=200, text="ok", headers={"X-Message-Id": "id1"}
        ),
    )
    assert portal_mailer._send_via_sendgrid_with_attachments(
        to_email="c@ex.com", recipient_name="R", subject="s", body_text="b", attachments=[]
    ) == (True, "id1", None)

    monkeypatch.setattr(
        portal_mailer.httpx,
        "post",
        lambda *a, **kw: SimpleNamespace(status_code=502, text="bad gw", headers={}),
    )
    assert portal_mailer._send_via_sendgrid_with_attachments(
        to_email="c@ex.com", recipient_name=None, subject="s", body_text="b", attachments=[]
    ) == (False, None, "sendgrid_http_502: bad gw")

    # send_issued_invoice_email: unconfigured, non-prod, success, network error
    inv_kwargs = dict(
        to_email="c@ex.com",
        recipient_name="Client",
        company_display_name="Firm",
        matter_title="Acme v Beta",
        invoice_number="INV-001",
        issued_on=date(2026, 12, 19),
        total_amount_minor=150000,
        currency="INR",
        pdf_bytes=b"%PDF-1.4",
    )
    monkeypatch.setattr(portal_mailer, "get_settings", lambda: _cfg(key=None))
    assert portal_mailer.send_issued_invoice_email(**inv_kwargs) == (
        False,
        "sendgrid not configured",
    )
    monkeypatch.setattr(portal_mailer, "get_settings", lambda: _cfg(env="test"))
    assert portal_mailer.send_issued_invoice_email(**inv_kwargs) == (False, "non-prod")
    monkeypatch.setattr(portal_mailer, "get_settings", lambda: _cfg(env="production"))
    monkeypatch.setattr(
        portal_mailer.httpx,
        "post",
        lambda *a, **kw: SimpleNamespace(
            status_code=202, text="ok", headers={"X-Message-Id": "i2"}
        ),
    )
    assert portal_mailer.send_issued_invoice_email(**inv_kwargs) == (True, None)
    monkeypatch.setattr(portal_mailer.httpx, "post", _net_err)
    ok_inv, err_inv = portal_mailer.send_issued_invoice_email(**inv_kwargs)
    assert ok_inv is False and err_inv is not None and err_inv.startswith("network:")

    # send_oc_portal_notification_email: unconfigured, non-prod, success, network error
    oc_kwargs = dict(to_email="oc@ex.com", recipient_name="Adv", subject="Sub", body_text="Body")
    monkeypatch.setattr(portal_mailer, "get_settings", lambda: _cfg(key=None))
    assert portal_mailer.send_oc_portal_notification_email(**oc_kwargs) == (
        False,
        "sendgrid not configured",
    )
    monkeypatch.setattr(portal_mailer, "get_settings", lambda: _cfg(env="test"))
    assert portal_mailer.send_oc_portal_notification_email(**oc_kwargs) == (False, "non-prod")
    monkeypatch.setattr(portal_mailer, "get_settings", lambda: _cfg(env="production"))
    monkeypatch.setattr(portal_mailer, "_send_via_sendgrid", lambda **_kw: (True, "msg-9", None))
    assert portal_mailer.send_oc_portal_notification_email(**oc_kwargs) == (True, None)
    monkeypatch.setattr(portal_mailer, "_send_via_sendgrid", _net_err)
    ok_oc, err_oc = portal_mailer.send_oc_portal_notification_email(**oc_kwargs)
    assert ok_oc is False and err_oc is not None and err_oc.startswith("network:")


# ---------------------------------------------------------------------------
# 2. services/voyage_usage.py
# ---------------------------------------------------------------------------


def test_voyage_usage_cap_record_and_window_paths(monkeypatch: pytest.MonkeyPatch) -> None:
    def _cfg(*, cap: float = 5.0, audit: bool = True, price: float = 0.12):
        return SimpleNamespace(
            voyage_daily_cap_usd=cap,
            voyage_usage_audit_enabled=audit,
            voyage_price_per_million_tokens_usd=price,
        )

    monkeypatch.setattr(voyage_usage, "get_settings", lambda: _cfg())
    assert voyage_usage.estimate_cost_usd(tokens=1_000_000) == pytest.approx(0.12)

    # Cap disabled
    monkeypatch.setattr(voyage_usage, "get_settings", lambda: _cfg(cap=0.0))
    voyage_usage.assert_under_daily_cap()

    # DB read fails softly in assert_under_daily_cap, daily_spend_usd, spend_over_window
    class _BrokenSession:
        def __enter__(self):
            raise RuntimeError("db down")

        def __exit__(self, *_a):
            return False

    monkeypatch.setattr(voyage_usage, "get_settings", lambda: _cfg(cap=5.0))
    monkeypatch.setattr(voyage_usage, "get_session_factory", lambda: (lambda: _BrokenSession()))
    voyage_usage.assert_under_daily_cap()
    assert voyage_usage.daily_spend_usd() == 0.0
    assert voyage_usage.spend_over_window(24) == 0.0

    # record_call disabled & DB write fail-soft
    monkeypatch.setattr(voyage_usage, "get_settings", lambda: _cfg(audit=False))
    voyage_usage.record_call(
        purpose="p",
        model="m",
        input_type="query",
        texts_count=1,
        tokens=10,
        dimensions=1024,
        latency_ms=5,
    )
    monkeypatch.setattr(voyage_usage, "get_settings", lambda: _cfg(audit=True))
    voyage_usage.record_call(
        purpose="p",
        model="m",
        input_type="query",
        texts_count=1,
        tokens=10,
        dimensions=1024,
        latency_ms=5,
    )

    # Exceeded cap raises & healthy spend_over_window returns float
    class _SpentSession:
        def __init__(self, amount: float):
            self.amount = amount

        def __enter__(self):
            return self

        def __exit__(self, *_a):
            return False

        def scalar(self, _q):
            return self.amount

    monkeypatch.setattr(voyage_usage, "get_session_factory", lambda: (lambda: _SpentSession(6.5)))
    with pytest.raises(voyage_usage.VoyageDailyCapExceeded):
        voyage_usage.assert_under_daily_cap()
    assert voyage_usage.daily_spend_usd() == 6.5
    assert voyage_usage.spend_over_window(12) == 6.5


# ---------------------------------------------------------------------------
# 3. services/display_dates.py
# ---------------------------------------------------------------------------


def test_display_dates_all_input_types() -> None:
    assert display_dates.format_display_date(None) == "—"
    assert display_dates.format_display_date(datetime(2026, 12, 19, 14, 30)) == "19-12-2026"
    assert display_dates.format_display_date(date(2026, 12, 19)) == "19-12-2026"
    assert display_dates.format_display_date("   ", fallback="N/A") == "N/A"
    assert display_dates.format_display_date("2026-12-19") == "19-12-2026"
    assert display_dates.format_display_date("2026-12-19T10:15:00Z") == "19-12-2026"
    assert display_dates.format_display_date("unparseable") == "unparseable"

    assert display_dates.format_display_datetime(None) == "—"
    assert display_dates.format_display_datetime(datetime(2026, 12, 19, 9, 5)) == "19-12-2026 09:05"
    assert (
        display_dates.format_display_datetime(datetime(2026, 12, 19, 9, 5), include_time=False)
        == "19-12-2026"
    )
    assert display_dates.format_display_datetime(date(2026, 12, 19)) == "19-12-2026"
    assert display_dates.format_display_datetime("  ", fallback="NONE") == "NONE"
    assert display_dates.format_display_datetime("2026-12-19") == "19-12-2026"
    assert (
        display_dates.format_display_datetime("2026-12-19T09:05:00Z", include_time=True)
        == "19-12-2026 09:05"
    )
    assert (
        display_dates.format_display_datetime("2026-12-19T09:05:00Z", include_time=False)
        == "19-12-2026"
    )
    assert display_dates.format_display_datetime("not-a-date") == "not-a-date"


# ---------------------------------------------------------------------------
# 4. services/qa_document_quiescence.py
# ---------------------------------------------------------------------------


def test_qa_document_quiescence_postgres_and_timeout(monkeypatch: pytest.MonkeyPatch) -> None:
    with pytest.raises(ValueError, match="invalid_document_queue_scope"):
        qa_document_quiescence.pending_document_jobs(SimpleNamespace(), ())  # type: ignore[arg-type]
    with pytest.raises(ValueError, match="invalid_document_queue_scope"):
        qa_document_quiescence.pending_document_jobs(SimpleNamespace(), ("a", "a"))  # type: ignore[arg-type]

    executed: list[str] = []
    rolled_back = 0

    class _PgSession:
        def __init__(self, rows, pending_id):
            self.rows = rows
            self.pending_id = pending_id

        def __enter__(self):
            return self

        def __exit__(self, *_a):
            return False

        def get_bind(self):
            return SimpleNamespace(dialect=SimpleNamespace(name="postgresql"))

        def execute(self, stmt):
            sql = str(stmt)
            executed.append(sql)
            return self.rows

        def scalar(self, _stmt):
            return self.pending_id

        def rollback(self):
            nonlocal rolled_back
            rolled_back += 1

    qa_rows = [
        SimpleNamespace(id="c1", slug="caseops-qa"),
        SimpleNamespace(id="c2", slug="caseops-ip-qa"),
        SimpleNamespace(id="c3", slug="test-legal"),
    ]
    monkeypatch.setattr(
        qa_document_quiescence,
        "get_session_factory",
        lambda: (lambda: _PgSession(qa_rows, None)),
    )
    ids, pending = qa_document_quiescence._pending_snapshot()
    assert ids == ("c1", "c2", "c3") and pending is False
    assert any("SET TRANSACTION READ ONLY" in s for s in executed)
    assert rolled_back == 1

    # Missing tenant inventory raises
    monkeypatch.setattr(
        qa_document_quiescence,
        "get_session_factory",
        lambda: (lambda: _PgSession(qa_rows[:2], None)),
    )
    with pytest.raises(RuntimeError, match="qa_document_tenant_inventory_changed"):
        qa_document_quiescence._pending_snapshot()

    # wait_for_qa_document_quiescence: pending -> idle -> idle returns ok
    snaps = [(("c1", "c2", "c3"), True), (("c1", "c2", "c3"), False), (("c1", "c2", "c3"), False)]
    monkeypatch.setattr(qa_document_quiescence, "_pending_snapshot", lambda: snaps.pop(0))
    monkeypatch.setattr(qa_document_quiescence.time, "sleep", lambda _s: None)
    res = qa_document_quiescence.wait_for_qa_document_quiescence()
    assert res["status"] == "ok" and res["polls"] == 3

    # Inventory shift mid-wait raises
    shift = [(("c1", "c2", "c3"), False), (("c1", "c2", "c9"), False)]
    monkeypatch.setattr(qa_document_quiescence, "_pending_snapshot", lambda: shift.pop(0))
    with pytest.raises(RuntimeError, match="qa_document_tenant_inventory_changed"):
        qa_document_quiescence.wait_for_qa_document_quiescence()

    # Deadline expiry raises
    t_vals = iter([0.0, 10.0, 400.0, 400.0, 400.0])
    monkeypatch.setattr(qa_document_quiescence.time, "monotonic", lambda: next(t_vals))
    monkeypatch.setattr(
        qa_document_quiescence, "_pending_snapshot", lambda: (("c1", "c2", "c3"), True)
    )
    with pytest.raises(RuntimeError, match="qa_document_queue_not_quiescent"):
        qa_document_quiescence.wait_for_qa_document_quiescence()


# ---------------------------------------------------------------------------
# 5. services/google_translation.py
# ---------------------------------------------------------------------------


def test_google_translation_client_all_error_and_token_paths(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # default_token_provider with stubbed google.auth
    class _Creds:
        def __init__(self, tok: str | None):
            self.valid = False
            self.token = tok
            self.refreshed = 0

        def refresh(self, _req):
            self.refreshed += 1
            self.valid = True

    g_mod = types.ModuleType("google")
    ga_mod = types.ModuleType("google.auth")
    gat_mod = types.ModuleType("google.auth.transport")
    gatr_mod = types.ModuleType("google.auth.transport.requests")
    gatr_mod.Request = lambda: object()  # type: ignore[attr-defined]
    creds_ok = _Creds("tok-xyz")
    ga_mod.default = lambda scopes=None: (creds_ok, "proj")  # type: ignore[attr-defined]
    g_mod.auth = ga_mod  # type: ignore[attr-defined]
    ga_mod.transport = gat_mod  # type: ignore[attr-defined]
    gat_mod.requests = gatr_mod  # type: ignore[attr-defined]
    for k, v in {
        "google": g_mod,
        "google.auth": ga_mod,
        "google.auth.transport": gat_mod,
        "google.auth.transport.requests": gatr_mod,
    }.items():
        monkeypatch.setitem(sys.modules, k, v)

    tp = google_translation.default_token_provider()
    assert tp() == "tok-xyz"
    assert creds_ok.refreshed == 1

    creds_empty = _Creds(None)
    ga_mod.default = lambda scopes=None: (creds_empty, "proj")  # type: ignore[attr-defined]
    tp_empty = google_translation.default_token_provider()
    with pytest.raises(google_translation.GoogleTranslationError) as exc_empty:
        tp_empty()
    assert exc_empty.value.code == "auth"

    # _error_from_response matrix
    def _resp(status_code: int, body: object) -> httpx.Response:
        if isinstance(body, str):
            return httpx.Response(status_code, content=body.encode())
        return httpx.Response(status_code, json=body)

    assert google_translation._error_from_response(_resp(429, "not-json")).code == "rate_limited"
    assert google_translation._error_from_response(_resp(401, {})).code == "auth"
    assert (
        google_translation._error_from_response(
            _resp(400, {"error": {"message": "Unknown model"}})
        ).code
        == "model_unavailable"
    )
    assert (
        google_translation._error_from_response(
            _resp(400, {"error": {"message": "Unsupported language pair"}})
        ).code
        == "unsupported_language"
    )
    assert (
        google_translation._error_from_response(_resp(400, {"error": {"message": "bad"}})).code
        == "invalid_request"
    )
    assert google_translation._error_from_response(_resp(503, {})).code == "unavailable"
    assert google_translation._error_from_response(_resp(418, {})).code == "provider_error"

    # Own HTTP close + validation errors
    own_client = google_translation.GoogleTranslationClient(
        project_id="p",
        location="us-central1",
        base_url="https://translate.googleapis.com/",
        timeout_seconds=5.0,
    )
    own_client.close()
    with pytest.raises(ValueError, match="1-1024"):
        own_client.translate([], source="en", target="hi")
    with pytest.raises(ValueError, match="character limit"):
        own_client.translate(["x" * 30_001], source="en", target="hi")

    # Token provider init & refresh errors
    monkeypatch.setattr(
        google_translation,
        "default_token_provider",
        lambda: (_ for _ in ()).throw(RuntimeError("adc")),
    )
    c_no_adc = google_translation.GoogleTranslationClient(
        project_id="p", location="us-central1", base_url="https://t", timeout_seconds=5.0
    )
    with pytest.raises(google_translation.GoogleTranslationError) as e_adc:
        c_no_adc._token()
    assert e_adc.value.code == "auth" and e_adc.value.retryable is False
    c_no_adc.close()

    c_bad_refresh = google_translation.GoogleTranslationClient(
        project_id="p",
        location="us-central1",
        base_url="https://t",
        timeout_seconds=5.0,
        token_provider=lambda: (_ for _ in ()).throw(RuntimeError("refresh boom")),
    )
    with pytest.raises(google_translation.GoogleTranslationError) as e_ref:
        c_bad_refresh._token()
    assert e_ref.value.code == "auth" and e_ref.value.retryable is True
    c_bad_refresh.close()

    # Transport errors, bad JSON, wrong length, missing text, model mismatch, and success
    def _make_client(handler):
        return google_translation.GoogleTranslationClient(
            project_id="p",
            location="us-central1",
            base_url="https://t",
            timeout_seconds=5.0,
            http=httpx.Client(transport=httpx.MockTransport(handler)),
            token_provider=lambda: "tok",
        )

    for exc_cls, expected in [
        (httpx.ReadTimeout, "timeout"),
        (httpx.ConnectError, "network"),
    ]:
        c = _make_client(lambda _req, ec=exc_cls: (_ for _ in ()).throw(ec("boom")))
        with pytest.raises(google_translation.GoogleTranslationError) as e:
            c.translate(["hi"], source="en", target="hi")
        assert e.value.code == expected

    for resp_obj, expected_code in [
        (httpx.Response(200, content=b"not-json"), "bad_response"),
        (httpx.Response(200, json={"translations": []}), "bad_response"),
        (httpx.Response(200, json={"translations": [{"bad": 1}]}), "bad_response"),
        (
            httpx.Response(
                200, json={"translations": [{"translatedText": "नमस्ते", "model": "general/nmt"}]}
            ),
            "model_mismatch",
        ),
    ]:
        c = _make_client(lambda _req, r=resp_obj: r)
        with pytest.raises(google_translation.GoogleTranslationError) as e:
            c.translate(["hello"], source="en", target="hi")
        assert e.value.code == expected_code

    ok_client = _make_client(
        lambda _req: httpx.Response(
            200,
            json={
                "translations": [
                    {
                        "translatedText": "नमस्ते",
                        "model": "projects/p/locations/us-central1/models/general/translation-llm",
                    }
                ]
            },
        )
    )
    batch = ok_client.translate(["hello"], source="en", target="hi")
    assert batch.texts == ["नमस्ते"]


# ---------------------------------------------------------------------------
# 6. services/ip_deadlines.py
# ---------------------------------------------------------------------------


def test_ip_deadlines_all_methods_and_guards() -> None:
    cal = LegalCalendarSnapshot(
        calendar_version_id="in-2026-v1",
        timezone="Asia/Kolkata",
        source_reference="IPO-2026-Official-Holiday-List",
        source_hash="a" * 64,
        weekend_days=[5, 6],
        holidays=[date(2026, 1, 26)],
        exceptional_working_days=[date(2026, 1, 24)],  # Saturday working day
    )
    # Provisional when uncertain
    common = dict(
        rule_version_id="r1",
        rule_citation="TM Rules 2017 r.42",
        source_version="2026.1",
        engine_version="1.0.0",
        calendar=cal,
    )
    prov = ip_deadlines.calculate_ip_deadline(
        IpDeadlineCalculationRequest(
            deadline_kind="legal_deadline",
            trigger_kind="service_date",
            base_date=None,
            base_date_certainty="unknown",
            duration_value=30,
            duration_unit="days",
            calendar_method="calendar_days",
            **common,
        )
    )
    assert prov.state == "provisional" and prov.result_on is None

    # Business days with include_base_date + weekend/holiday skip + extension + roll
    biz = ip_deadlines.calculate_ip_deadline(
        IpDeadlineCalculationRequest(
            deadline_kind="hearing",
            trigger_kind="notice_date",
            base_date=date(2026, 1, 23),  # Friday
            base_date_certainty="certain",
            duration_value=3,
            duration_unit="days",
            calendar_method="business_days",
            include_base_date=True,
            extension_days=1,
            next_working_day=True,
            **common,
        )
    )
    assert biz.state == "candidate" and biz.result_on is not None

    # Calendar days before direction with include_base_date
    cal_days = ip_deadlines.calculate_ip_deadline(
        IpDeadlineCalculationRequest(
            deadline_kind="reminder",
            trigger_kind="filing_date",
            base_date=date(2026, 2, 10),
            base_date_certainty="certain",
            duration_value=5,
            duration_unit="days",
            direction="before",
            calendar_method="calendar_days",
            include_base_date=True,
            next_working_day=False,
            **common,
        )
    )
    assert cal_days.result_on == date(2026, 2, 6)

    # Year anniversary on leap day (Feb 29 -> Feb 28) + non-leap year + month_anniversary
    leap = ip_deadlines.calculate_ip_deadline(
        IpDeadlineCalculationRequest(
            deadline_kind="renewal",
            trigger_kind="filing_date",
            base_date=date(2024, 2, 29),
            base_date_certainty="certain",
            duration_value=1,
            duration_unit="years",
            calendar_method="year_anniversary",
            next_working_day=False,
            **common,
        )
    )
    assert leap.result_on == date(2025, 2, 28)

    non_leap = ip_deadlines.calculate_ip_deadline(
        IpDeadlineCalculationRequest(
            deadline_kind="renewal",
            trigger_kind="filing_date",
            base_date=date(2025, 3, 15),
            base_date_certainty="certain",
            duration_value=1,
            duration_unit="years",
            calendar_method="year_anniversary",
            next_working_day=False,
            **common,
        )
    )
    assert non_leap.result_on == date(2026, 3, 15)

    mon = ip_deadlines.calculate_ip_deadline(
        IpDeadlineCalculationRequest(
            deadline_kind="legal_deadline",
            trigger_kind="fer_date",
            base_date=date(2026, 1, 31),
            base_date_certainty="certain",
            duration_value=1,
            duration_unit="months",
            calendar_method="month_anniversary",
            next_working_day=True,
            **common,
        )
    )
    assert mon.result_on == date(2026, 3, 2)  # Feb 28 is Saturday -> rolls to Monday Mar 2

    # Activation & coverage guards
    with pytest.raises(HTTPException):
        ip_deadlines.assert_rule_can_activate(
            proposer_membership_id="m1",
            reviewer_membership_id="m1",
            legal_approver_membership_id="m2",
            fixture_ids=["f1"],
            passed_fixture_ids=["f1"],
        )
    with pytest.raises(HTTPException):
        ip_deadlines.assert_rule_can_activate(
            proposer_membership_id="m1",
            reviewer_membership_id="m2",
            legal_approver_membership_id="m2",
            fixture_ids=["f1"],
            passed_fixture_ids=["f1"],
        )
    with pytest.raises(HTTPException):
        ip_deadlines.assert_rule_can_activate(
            proposer_membership_id="m1",
            reviewer_membership_id="m2",
            legal_approver_membership_id="m3",
            fixture_ids=["f1"],
            passed_fixture_ids=[],
        )
    ip_deadlines.assert_rule_can_activate(
        proposer_membership_id="m1",
        reviewer_membership_id="m2",
        legal_approver_membership_id="m3",
        fixture_ids=["f1"],
        passed_fixture_ids=["f1"],
    )

    with pytest.raises(HTTPException):
        ip_deadlines.assert_critical_deadline_coverage([])
    with pytest.raises(HTTPException):
        ip_deadlines.assert_critical_deadline_coverage(
            [ResponsibilityEvidence(membership_id="m1", role="primary", active=True, accepted=True)]
        )
    with pytest.raises(HTTPException):
        ip_deadlines.assert_critical_deadline_coverage(
            [
                ResponsibilityEvidence(
                    membership_id="m1", role="primary", active=True, accepted=True
                ),
                ResponsibilityEvidence(
                    membership_id="m1", role="backup", active=True, accepted=True
                ),
            ]
        )
    ip_deadlines.assert_critical_deadline_coverage(
        [
            ResponsibilityEvidence(membership_id="m1", role="primary", active=True, accepted=True),
            ResponsibilityEvidence(membership_id="m2", role="backup", active=True, accepted=True),
        ]
    )

    with pytest.raises(HTTPException):
        ip_deadlines.assert_distinct_deadline_coverage(
            responsible_membership_id="m1", backup_membership_id="m1"
        )
    with pytest.raises(HTTPException):
        ip_deadlines.assert_distinct_deadline_escalation(
            escalation_membership_id="m2", backup_membership_id="m2", responsible_membership_id="m1"
        )
    assert ip_deadlines.operational_projection_reference("dl-1") == ("ip_deadline", "dl-1")


# ---------------------------------------------------------------------------
# 7. services/platform_admin.py
# ---------------------------------------------------------------------------


def test_platform_admin_reconciliation_and_audit(monkeypatch: pytest.MonkeyPatch) -> None:
    flushed = 0
    existing = PlatformAdminMembership(
        id="pa-1",
        user_id="u-founder",
        role="support",
        capabilities_json=["platform:admin"],
        status="revoked",
        mfa_required=False,
        mfa_enforced_at=None,
    )
    stale = PlatformAdminMembership(
        id="pa-old",
        user_id="u-other",
        role="super_admin",
        capabilities_json=["platform:admin"],
        status="active",
        mfa_required=True,
    )

    class _FakeSession:
        def __init__(self, scalar_val, all_rows):
            self._scalar = scalar_val
            self._all = all_rows

        def scalars(self, _q):
            return list(self._all)

        def scalar(self, _q):
            return self._scalar

        def flush(self):
            nonlocal flushed
            flushed += 1

    # No founder configured -> revokes active non-founders
    monkeypatch.setattr(platform_admin, "_configured_founder_user_id", lambda _s: None)
    assert (
        platform_admin.ensure_configured_platform_super_admin(_FakeSession(None, [stale])) is None
    )  # type: ignore[arg-type]
    assert stale.status == "revoked"

    # Existing founder row drifted across role/caps/status/mfa -> repaired
    stale.status = "active"
    monkeypatch.setattr(platform_admin, "_configured_founder_user_id", lambda _s: "u-founder")
    out = platform_admin.ensure_configured_platform_super_admin(
        _FakeSession(existing, [existing, stale])  # type: ignore[arg-type]
    )
    assert out is existing
    assert existing.role == "super_admin"
    assert existing.status == "active"
    assert existing.mfa_required is True
    assert existing.mfa_enforced_at is not None
    assert stale.status == "revoked"
    assert flushed >= 2

    summary = platform_admin.platform_admin_summary(existing)
    assert summary["role"] == "super_admin"
    assert platform_admin.membership_user_id(SimpleNamespace(user_id="u-9")) == "u-9"  # type: ignore[arg-type]

    audited: list[dict] = []
    monkeypatch.setattr(
        platform_admin,
        "record_platform_audit",
        lambda _s, **kw: audited.append(kw),
    )
    res = platform_admin.request_provider_event_reprocess(
        SimpleNamespace(),  # type: ignore[arg-type]
        event_id="ev-1",
        reason="manual replay",
        context=SimpleNamespace(),  # type: ignore[arg-type]
        platform_admin=existing,
    )
    assert res == {"id": "ev-1", "status": "queued_for_manual_reprocess"}
    assert audited[0]["target_id"] == "ev-1"


# ---------------------------------------------------------------------------
# 8. services/assignment_memberships.py & services/counsel_read_pages.py
# ---------------------------------------------------------------------------


def test_assignment_memberships_oauth_retry_and_guards(monkeypatch: pytest.MonkeyPatch) -> None:
    # Empty requested ids returns {}
    assert (
        assignment_memberships.lock_company_memberships_for_assignment(
            SimpleNamespace(),
            company_id="c1",
            membership_ids=[None, ""],  # type: ignore[arg-type]
        )
        == {}
    )

    # Staged writes rejected before OAuth lock acquisition
    dirty_session = SimpleNamespace(new={object()}, dirty=set(), deleted=set())
    with pytest.raises(RuntimeError, match="staged writes"):
        assignment_memberships.lock_company_memberships_for_oauth(
            dirty_session,
            company_id="c1",
            membership_ids=["m1"],  # type: ignore[arg-type]
        )

    # PostgreSQL 55P03 lock contention retries and raises 409 on deadline expiry
    rollbacks = 0

    class _BusyPgSession:
        new = set()
        dirty = set()
        deleted = set()

        def get_bind(self):
            return SimpleNamespace(dialect=SimpleNamespace(name="postgresql"))

        def scalar(self, stmt):
            if "SHOW lock_timeout" in str(stmt):
                return "5s"
            orig = SimpleNamespace(sqlstate="55P03")
            raise DBAPIError("SELECT", {}, orig)

        def execute(self, *_a, **_kw):
            return None

        def rollback(self):
            nonlocal rollbacks
            rollbacks += 1

    ticks = iter([0.0, 0.1, 0.2, 6.0, 6.0])
    monkeypatch.setattr(assignment_memberships, "monotonic", lambda: next(ticks))
    monkeypatch.setattr(assignment_memberships, "sleep", lambda _s: None)
    with pytest.raises(HTTPException) as exc:
        assignment_memberships.lock_company_memberships_for_oauth(
            _BusyPgSession(),
            company_id="c1",
            membership_ids=["m1"],  # type: ignore[arg-type]
        )
    assert exc.value.status_code == 409
    assert rollbacks >= 1

    # Non-55P03 DBAPIError propagates immediately
    class _OtherErrSession(_BusyPgSession):
        def scalar(self, stmt):
            if "SHOW lock_timeout" in str(stmt):
                return "5s"
            raise DBAPIError("SELECT", {}, SimpleNamespace(sqlstate="40001"))

    monkeypatch.setattr(assignment_memberships, "monotonic", lambda: 0.0)
    with pytest.raises(DBAPIError):
        assignment_memberships.lock_company_memberships_for_oauth(
            _OtherErrSession(),
            company_id="c1",
            membership_ids=["m1"],  # type: ignore[arg-type]
        )

    # Unfenced user raises in lock_user_for_membership_deactivation
    with pytest.raises(RuntimeError, match="not fenced"):
        assignment_memberships.lock_user_for_membership_deactivation(
            SimpleNamespace(),
            membership=SimpleNamespace(user_id="u1"),  # type: ignore[arg-type]
        )

    # Unfenced membership raises in require_locked_membership_capability
    @contextmanager
    def _noop_ctx():
        yield

    sess = SimpleNamespace(get_transaction=lambda: None, no_autoflush=_noop_ctx())
    with pytest.raises(RuntimeError, match="Membership/User fence"):
        assignment_memberships.require_locked_membership_capability(
            sess,
            SimpleNamespace(user_id="u1"),
            "matters:write",  # type: ignore[arg-type]
        )


def test_counsel_read_pages_statements_and_hydration_guards() -> None:
    # Unsupported model / invalid limit rejected
    bad_model = SimpleNamespace(__tablename__="other_table")
    with pytest.raises(ValueError, match="Unsupported counsel page read"):
        counsel_read_pages._committed_page_statement(
            bad_model, company_id="c1", matter_id="m1", after=None, limit=10
        )
    with pytest.raises(ValueError, match="Unsupported counsel page read"):
        counsel_read_pages.counsel_page_statement(
            MatterOutsideCounselAssignment, company_id="c1", matter_id="m1", after=None, limit=99
        )

    # Both models compile cleanly on PostgreSQL with cursor `after`
    for model in (MatterOutsideCounselAssignment, OutsideCounselSpendRecord):
        stmt = counsel_read_pages.counsel_page_statement(
            model, company_id="c1", matter_id="m1", after="id-001", limit=10
        )
        compiled = str(stmt.compile(dialect=postgresql.dialect()))
        assert "counsel_committed_rows" in compiled
        assert "counsel_own_write_rows" in compiled

    # source_row_from_page hydration + every validation rejection -> 503
    def _base_payload(model, note_field: str) -> dict:
        payload = {col.name: None for col in model.__table__.columns if col.name != note_field}
        payload.update(
            {
                "id": "row-1",
                "company_id": "c1",
                "matter_id": "m1",
                "created_at": "2026-12-19T00:00:00+00:00",
                "updated_at": "2026-12-19T00:00:00+00:00",
                "counsel_name": "Lex Partners",
                "actor_user_id": "u1",
                "actor_name": "Asha",
            }
        )
        if note_field == "notes":
            payload["billed_on"] = "2026-12-01"
        return payload

    row_a, actor_a = counsel_read_pages.source_row_from_page(
        MatterOutsideCounselAssignment,
        _base_payload(MatterOutsideCounselAssignment, "internal_notes"),
        "note text",
        "Asha",
        company_id="c1",
        matter_id="m1",
    )
    assert row_a.internal_notes == "note text" and actor_a == "Asha"

    row_s, _ = counsel_read_pages.source_row_from_page(
        OutsideCounselSpendRecord,
        _base_payload(OutsideCounselSpendRecord, "notes"),
        None,
        "Asha",
        company_id="c1",
        matter_id="m1",
    )
    assert row_s.billed_on == date(2026, 12, 1) and row_s.due_on is None

    # Scope mismatch, actor mismatch, non-string id, bad note type -> 503
    bad_scope = _base_payload(MatterOutsideCounselAssignment, "internal_notes")
    bad_scope["company_id"] = "other"
    with pytest.raises(HTTPException) as e1:
        counsel_read_pages.source_row_from_page(
            MatterOutsideCounselAssignment, bad_scope, None, "Asha", company_id="c1", matter_id="m1"
        )
    assert e1.value.status_code == 503

    bad_actor = _base_payload(MatterOutsideCounselAssignment, "internal_notes")
    bad_actor["actor_user_id"] = None
    with pytest.raises(HTTPException) as e2:
        counsel_read_pages.source_row_from_page(
            MatterOutsideCounselAssignment, bad_actor, None, "Asha", company_id="c1", matter_id="m1"
        )
    assert e2.value.status_code == 503

    bad_id = _base_payload(MatterOutsideCounselAssignment, "internal_notes")
    bad_id["id"] = 123
    with pytest.raises(HTTPException) as e3:
        counsel_read_pages.source_row_from_page(
            MatterOutsideCounselAssignment, bad_id, None, "Asha", company_id="c1", matter_id="m1"
        )
    assert e3.value.status_code == 503

    with pytest.raises(HTTPException) as e4:
        counsel_read_pages.source_row_from_page(
            MatterOutsideCounselAssignment,
            _base_payload(MatterOutsideCounselAssignment, "internal_notes"),
            123,  # non-str note
            "Asha",
            company_id="c1",
            matter_id="m1",
        )
    assert e4.value.status_code == 503
