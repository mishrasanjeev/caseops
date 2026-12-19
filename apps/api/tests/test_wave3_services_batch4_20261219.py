"""Wave 3 coverage suite 4: closes remaining core/ and workers/ lines plus
services/ocr.py and services/authority_sources.py."""

from __future__ import annotations

import asyncio
import builtins
import sys
import threading
import types
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace

import jwt
import pytest
from starlette.requests import Request

from caseops_api.core import (
    console_auth,
    cookies,
    password_policy,
    problem_details,
    rate_identity,
    rate_limit,
    redaction,
    request_context,
    security,
    startup,
)
from caseops_api.core.settings import Settings
from caseops_api.services import authority_sources, ocr
from caseops_api.workers import (
    ai_jobs as ai_jobs_worker,
)
from caseops_api.workers import (
    court_sync as court_sync_worker,
)
from caseops_api.workers import (
    notification_workflows as notif_worker,
)
from caseops_api.workers import (
    portfolio_exports as portfolio_worker,
)

# ---------------------------------------------------------------------------
# 1. Remaining core/ & workers/ precision edge lines (drives core/ & 9 gated
#    security modules toward ~99-100%)
# ---------------------------------------------------------------------------


def test_core_remaining_security_and_utility_lines(monkeypatch: pytest.MonkeyPatch) -> None:
    # core/cookies.py:69 explicit CASEOPS_COOKIE_DOMAIN
    monkeypatch.setenv("CASEOPS_COOKIE_DOMAIN", ".custom.caseops.ai")
    assert cookies._cookie_domain("test") == ".custom.caseops.ai"
    monkeypatch.delenv("CASEOPS_COOKIE_DOMAIN", raising=False)

    # core/security.py:30 non-scrypt hash + 129 portal token missing claims
    assert security.verify_password("secret", "bcrypt$1$2$3$4$5") is False
    bad_portal_jwt = jwt.encode(
        {
            "kind": security.PORTAL_TOKEN_KIND,
            "sub": "pu-1",
            "exp": datetime.now(UTC) + timedelta(minutes=5),
        },
        security.get_settings().auth_secret,
        algorithm="HS256",
    )
    with pytest.raises(security.TokenValidationError, match="missing required claims"):
        security.decode_portal_session_token(bad_portal_jwt)

    # core/settings.py:704 explicit api_docs_enabled
    s_on = Settings(env="test", api_docs_enabled=True)
    assert s_on.effective_docs_enabled is True
    s_off = Settings(env="test", api_docs_enabled=False)
    assert s_off.effective_docs_enabled is False

    # core/problem_details.py:209 & 235
    assert problem_details._resolve_type_slug(404, "Not found")
    assert problem_details._humanized_field_path("not-a-sequence") == ""  # type: ignore[arg-type]

    # core/console_auth.py:35 invalid purpose & 75 tenant claim in console payload
    now = datetime.now(UTC)
    with pytest.raises(ValueError, match="Invalid console session purpose"):
        console_auth.create_console_token(
            user_id="u1",
            admin_id="a1",
            secret="s" * 32,
            purpose="bad",
            issued_at=now,
            expires_at=now + timedelta(minutes=5),
        )
    tainted = jwt.encode(
        {
            "kind": console_auth.CONSOLE_KIND,
            "aud": console_auth.CONSOLE_AUDIENCE,
            "iss": console_auth.CONSOLE_ISSUER,
            "jti": "jti-1",
            "purpose": next(iter(console_auth.CONSOLE_PURPOSES)),
            "sub": "u1",
            "admin_id": "a1",
            "company_id": "leaked-tenant",
            "iat": int(now.timestamp()),
            "exp": int((now + timedelta(minutes=5)).timestamp()),
        },
        security.get_settings().auth_secret,
        algorithm="HS256",
    )
    with pytest.raises(security.TokenValidationError, match="Invalid console realm"):
        console_auth.decode_console_token(tainted)

    # core/password_policy.py:21 non-string rejected
    with pytest.raises(password_policy.WeakPasswordError, match="must be a string"):
        password_policy.enforce_password_policy(12345)  # type: ignore[arg-type]

    # core/rate_identity.py:119 raw_path mismatch rejected
    monkeypatch.setattr(
        rate_identity,
        "get_settings",
        lambda: SimpleNamespace(
            rate_identity_edge_secret=SimpleNamespace(get_secret_value=lambda: "a" * 32),
            rate_identity_max_skew_seconds=60,
        ),
    )
    req = Request(
        {
            "type": "http",
            "method": "POST",
            "path": "/api/v1/auth/login",
            "raw_path": b"/api/v1/auth/%6cogin",
            "query_string": b"",
            "headers": [
                (b"x-caseops-forwarded-for", b"203.0.113.10"),
                (b"x-caseops-forwarded-at", b"1700000000"),
                (b"x-caseops-forwarded-sig", b"deadbeef"),
            ],
            "client": ("127.0.0.1", 12345),
        }
    )
    with pytest.raises(rate_identity.InvalidRateIdentity):
        rate_identity.resolve_rate_identity(req)

    # core/rate_limit.py:99 & 110
    assert rate_limit.portal_request_link_rate_limit().endswith("/minute")
    assert rate_limit.ai_route_rate_limit().endswith("/minute")

    # core/redaction.py:113 spaced '=' token + 162 empty text
    assert redaction.redact_text("") == ""
    redacted = redaction.redact_text("authorization = Bearer super-secret-token-value")
    assert "super-secret-token-value" not in redacted

    # core/request_context.py:83 root_path prefix join
    assert (
        request_context._request_path({"root_path": "/api", "path": "/v1/matters"})
        == "/api/v1/matters"
    )

    # core/startup.py:53-55 call_soon_threadsafe RuntimeError on closed loop
    done = threading.Event()

    async def _run_closed_loop_path() -> None:
        real_loop = asyncio.get_running_loop()

        class _ClosedLoopProxy:
            def create_future(self):
                fut = real_loop.create_future()
                fut.set_result(None)
                return fut

            def call_soon_threadsafe(self, *_a):
                done.set()
                raise RuntimeError("Event loop is closed")

        monkeypatch.setattr(startup.asyncio, "get_running_loop", lambda: _ClosedLoopProxy())
        await startup.wait_for_native_warmup(lambda: "ok")

    asyncio.run(_run_closed_loop_path())
    assert done.wait(timeout=2.0)


def test_workers_remaining_cli_and_query_lines(monkeypatch: pytest.MonkeyPatch) -> None:
    # workers/ai_jobs.py:30 invalid batch size
    with pytest.raises(SystemExit) as e_ai:
        ai_jobs_worker.main(["--once", "--batch-size", "99"])
    assert e_ai.value.code == 2

    # workers/court_sync.py:30 invalid batch size
    with pytest.raises(SystemExit) as e_cs:
        court_sync_worker.main(["--once", "--batch-size", "99"])
    assert e_cs.value.code == 2

    # workers/notification_workflows.py:88 unavailable raises RuntimeError
    monkeypatch.setattr(
        notif_worker,
        "durable_workflow_status",
        lambda: SimpleNamespace(
            available=False, reason="disabled", worker_check_dict=lambda: {"available": False}
        ),
    )
    with pytest.raises(RuntimeError, match="Temporal worker unavailable"):
        asyncio.run(notif_worker.run_temporal_worker())

    # workers/notification_workflows.py:141 available + --run invokes asyncio.run
    ran = {"called": False}
    monkeypatch.setattr(
        notif_worker,
        "durable_workflow_status",
        lambda: SimpleNamespace(
            available=True,
            reason="ok",
            task_queue="q",
            worker_check_dict=lambda: {"available": True},
        ),
    )

    async def _fake_run_worker() -> None:
        ran["called"] = True

    monkeypatch.setattr(notif_worker, "run_temporal_worker", _fake_run_worker)
    assert notif_worker.main(["--run"]) == 0
    assert ran["called"] is True

    # workers/portfolio_exports.py:20-30 legacy_unresolved_exports
    class _FakeSession:
        def __enter__(self):
            return self

        def __exit__(self, *_a):
            return False

        def scalars(self, _stmt):
            return SimpleNamespace(all=lambda: ["1", "2", "3", "4", "5", "6"])

    monkeypatch.setattr(portfolio_worker, "get_session_factory", lambda: (lambda: _FakeSession()))
    assert portfolio_worker.legacy_unresolved_exports() == (5, True)


# ---------------------------------------------------------------------------
# 2. services/ocr.py (61.7% -> ~97%)
# ---------------------------------------------------------------------------


def test_ocr_backends_lang_detection_and_pdf_pipeline(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    # _score_variance
    assert ocr._score_variance([]) == 0.0
    assert ocr._score_variance([0.9]) == 0.0
    assert ocr._score_variance([0.1, 0.9]) == pytest.approx(0.16)

    # _parse_rapidocr_result legacy tuple shape
    txts, scores = ocr._parse_rapidocr_result([([[0, 0]], "Line 1", 0.8), "ignore"])
    assert txts == ["Line 1"] and scores == [0.8]

    # _looks_like_marathi
    assert ocr._looks_like_marathi("मराठीत ळ अक्षर") is True
    assert ocr._looks_like_marathi("अर्जदार प्रतिवादी") is True
    assert ocr._looks_like_marathi("यह हिंदी वाक्य है") is False

    # _tesseract_lang_fallback_chain
    assert ocr._tesseract_lang_fallback_chain("mar") == [
        "mar+hin+eng",
        "mar",
        "hin+eng",
        "hin",
        "eng",
    ]
    assert ocr._tesseract_lang_fallback_chain("hin+tam") == ["hin+tam", "hin", "tam", "eng"]
    assert ocr._tesseract_lang_fallback_chain("tam") == ["tam", "eng"]
    assert ocr._tesseract_lang_fallback_chain("eng") == ["eng"]

    # _detect_tesseract_lang
    assert ocr._detect_tesseract_lang("", fallback="eng") == "eng"
    assert ocr._detect_tesseract_lang("12345 !@#", fallback="hin") == "hin"
    assert ocr._detect_tesseract_lang("अर्जदार प्रतिवादी कलम 138", fallback="eng") == "mar"
    assert ocr._detect_tesseract_lang("यह न्यायालय का आदेश है", fallback="eng") == "hin"
    # Bengali script (0x0980..0x0A00) is not installed -> falls back to fallback
    assert ocr._detect_tesseract_lang("বাংলাদেশের আদালত রায়", fallback="eng") == "eng"
    assert ocr._detect_tesseract_lang("Supreme Court Judgment", fallback="hin") == "eng"

    # _render_pdf_pages cleanup on render error (lines 90-93)
    closed_imgs: list[str] = []

    class _FakeImg:
        def __init__(self, label: str) -> None:
            self.label = label

        def close(self) -> None:
            closed_imgs.append(self.label)

    class _FakePage:
        def __init__(self, idx: int) -> None:
            self.idx = idx

        def render(self, scale: float):
            if self.idx == 1:
                raise RuntimeError("page render boom")
            return f"raw-{self.idx}"

        def close(self) -> None:
            pass

    class _FakePdfDoc:
        def __init__(self, _p: str) -> None:
            self.closed = False

        def __len__(self) -> int:
            return 2

        def __getitem__(self, idx: int):
            return _FakePage(idx)

        def close(self) -> None:
            self.closed = True

    fake_pdfium = types.ModuleType("pypdfium2")
    fake_pdfium.PdfDocument = _FakePdfDoc  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "pypdfium2", fake_pdfium)
    monkeypatch.setattr(ocr, "copy_pdfium_image", lambda raw: _FakeImg(str(raw)))
    with pytest.raises(RuntimeError, match="page render boom"):
        ocr._render_pdf_pages(tmp_path / "x.pdf", dpi=150, max_pages=5)
    assert closed_imgs == ["raw-0"]

    # _RapidOcrBackend ImportError -> RuntimeError
    real_import = builtins.__import__

    def _block_ocr_pkgs(name, *args, **kwargs):
        if name in {"rapidocr", "pytesseract"}:
            raise ImportError(f"missing {name}")
        return real_import(name, *args, **kwargs)

    monkeypatch.setattr(builtins, "__import__", _block_ocr_pkgs)
    with pytest.raises(RuntimeError, match="rapidocr"):
        ocr._RapidOcrBackend()
    with pytest.raises(RuntimeError, match="pytesseract"):
        ocr._TesseractBackend()
    monkeypatch.setattr(builtins, "__import__", real_import)

    # _RapidOcrBackend full paths: TypeError fallback, empty scores, retry exception, retry win
    calls = {"n": 0}

    class _FakeRapidEngine:
        def __call__(self, arr, **kwargs):
            calls["n"] += 1
            mode = str(arr)
            if kwargs:
                if mode == "typeerr":
                    raise TypeError("old rapidocr signature")
                if mode == "retry_boom":
                    raise RuntimeError("retry failed")
                return SimpleNamespace(txts=["Handwritten Clean"], scores=[0.85, 0.85])
            if mode == "empty":
                return SimpleNamespace(txts=[], scores=[])
            if mode in {"retry_boom", "retry_win", "typeerr"}:
                # mean = 0.40 (in [0.25, 0.55)), variance = 0.16 (>= 0.04)
                return SimpleNamespace(txts=["a", "b"], scores=[0.0, 0.8])
            return SimpleNamespace(txts=["Printed"], scores=[0.95])

    fake_rapid = types.ModuleType("rapidocr")
    fake_rapid.RapidOCR = _FakeRapidEngine  # type: ignore[attr-defined]
    fake_np = types.ModuleType("numpy")
    fake_np.asarray = lambda x: x  # type: ignore[attr-defined]
    fake_np.isscalar = lambda x: isinstance(x, (int, float))  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "rapidocr", fake_rapid)
    monkeypatch.setitem(sys.modules, "numpy", fake_np)

    rb = ocr._RapidOcrBackend()
    assert rb._run_engine("plain", handwriting=False).txts == ["Printed"]
    assert rb._run_engine("typeerr", handwriting=True).txts == ["a", "b"]
    res_pages = rb.ocr_pages(["empty", "retry_boom", "retry_win"], "eng")
    assert res_pages[0].confidence == 0.0
    assert res_pages[1].text == "a\nb"
    assert res_pages[2].text == "Handwritten Clean"
    assert abs(res_pages[2].confidence - 0.85) < 1e-6

    # _TesseractBackend: tesseract_command, lang fallback, failure re-raise, auto-detect, empty
    fake_tess_sub = SimpleNamespace(tesseract_cmd="")
    tess_attempts: list[str] = []

    def _fake_image_to_data(image, *, lang: str, output_type):
        tess_attempts.append(lang)
        if image == "fail_all":
            raise RuntimeError("tess failed")
        if lang == "tam":
            raise RuntimeError("tam pack missing")
        if image == "hindi_probe":
            return {"text": ["न्यायालय", "आदेश", "", "x"], "conf": ["92", "-1", "bad", "88"]}
        return {"text": ["Order", "Passed"], "conf": ["90", "80"]}

    fake_pytess = types.ModuleType("pytesseract")
    fake_pytess.pytesseract = fake_tess_sub  # type: ignore[attr-defined]
    fake_pytess.Output = SimpleNamespace(DICT="dict")  # type: ignore[attr-defined]
    fake_pytess.image_to_data = _fake_image_to_data  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "pytesseract", fake_pytess)
    monkeypatch.setattr(
        ocr,
        "get_settings",
        lambda: SimpleNamespace(
            tesseract_command="/usr/bin/tesseract-custom",
            ocr_provider="tesseract",
            ocr_render_dpi=150,
            ocr_max_pages=5,
            ocr_languages="auto",
            ocr_min_page_confidence=0.5,
            ocr_min_page_chars=5,
        ),
    )

    tb = ocr._TesseractBackend()
    assert fake_tess_sub.tesseract_cmd == "/usr/bin/tesseract-custom"
    # Fallback tam -> eng
    p_fb = tb._ocr_one("img1", "tam")
    assert p_fb.text == "Order Passed" and abs(p_fb.confidence - 0.85) < 1e-6
    # All candidates fail -> re-raises
    with pytest.raises(RuntimeError, match="tess failed"):
        tb._ocr_one("fail_all", "eng")
    # auto-detect with nonempty and empty images
    assert tb.ocr_pages([], "auto") == []
    auto_pages = tb.ocr_pages(["hindi_probe"], "auto")
    assert len(auto_pages) == 1 and abs(auto_pages[0].confidence - 0.90) < 1e-6

    # _build_backend
    assert ocr._build_backend("none") is None
    assert isinstance(ocr._build_backend("rapidocr"), ocr._RapidOcrBackend)
    assert isinstance(ocr._build_backend("tesseract"), ocr._TesseractBackend)
    with pytest.raises(ValueError, match="Unknown CASEOPS_OCR_PROVIDER"):
        ocr._build_backend("bogus")

    # ocr_pdf branches: backend None, ocr_pages failure, quality gate drops low-confidence page
    monkeypatch.setattr(ocr, "_render_pdf_pages", lambda *_a, **_kw: (["p1", "p2"], 2, False))
    monkeypatch.setattr(ocr, "_build_backend", lambda _p: None)
    assert ocr.ocr_pdf(tmp_path / "doc.pdf") is None

    class _BoomBackend:
        name = "boom"

        def ocr_pages(self, _imgs, _langs):
            raise RuntimeError("ocr crash")

    monkeypatch.setattr(ocr, "_build_backend", lambda _p: _BoomBackend())
    assert ocr.ocr_pdf(tmp_path / "doc.pdf") is None

    class _MixedBackend:
        name = "mixed"

        def ocr_pages(self, _imgs, _langs):
            return [
                ocr.OcrPageResult(text="Accepted legal text", confidence=0.92),
                ocr.OcrPageResult(text="x", confidence=0.10),
            ]

    monkeypatch.setattr(ocr, "_build_backend", lambda _p: _MixedBackend())
    pdf_res = ocr.ocr_pdf(tmp_path / "doc.pdf")
    assert pdf_res is not None
    assert pdf_res.pages_rejected == 1
    assert pdf_res.text == "Accepted legal text"


# ---------------------------------------------------------------------------
# 3. services/authority_sources.py (58.3% -> ~92%)
# ---------------------------------------------------------------------------


def test_authority_sources_parsers_and_pullers(monkeypatch: pytest.MonkeyPatch) -> None:
    # _try_extract_pdf_text: success, empty, exception
    monkeypatch.setattr(authority_sources, "_fetch_bytes", lambda _u: (b"%PDF", "u"))
    monkeypatch.setattr(authority_sources, "_extract_pdf_text_from_bytes", lambda _b: "Order text")
    assert authority_sources._try_extract_pdf_text("https://court.gov.in/a.pdf") == "Order text"
    monkeypatch.setattr(authority_sources, "_extract_pdf_text_from_bytes", lambda _b: "   ")
    assert authority_sources._try_extract_pdf_text("https://court.gov.in/a.pdf") is None
    monkeypatch.setattr(
        authority_sources,
        "_fetch_bytes",
        lambda _u: (_ for _ in ()).throw(RuntimeError("net err")),
    )
    assert authority_sources._try_extract_pdf_text("https://court.gov.in/a.pdf") is None

    # _split_supreme_anchor_text
    t1, ref1, d1 = authority_sources._split_supreme_anchor_text(
        "Acme v. Beta - SLP(C) 10/2026 - 15-03-2026"
    )
    assert t1 == "Acme v. Beta" and ref1 == "SLP(C) 10/2026" and d1 == "2026-03-15"
    _, _, d2 = authority_sources._split_supreme_anchor_text(
        "Order - CA 1/2026 - Dated 16-Mar-2026"
    )
    assert d2 is None

    # _extract_case_reference, _extract_table_row_html, _extract_bench_name,
    # _extract_generic_decision_date, _extract_party_title,
    # _infer_authority_document_type, _build_summary_from_text
    assert authority_sources._extract_case_reference("no case here") is None
    assert authority_sources._extract_table_row_html("<tr><th>H</th></tr><tr><td>V</td></tr>") == [
        "><td>V</td>"
    ]
    assert authority_sources._extract_bench_name("Coram: Justice Anil Kumar Sharma") is not None
    assert authority_sources._extract_bench_name("no judge") is None
    assert authority_sources._extract_generic_decision_date("Decided on 12-04-2026") == "2026-04-12"
    assert authority_sources._extract_generic_decision_date("undated") is None
    assert authority_sources._extract_party_title("Single party only") is None
    assert authority_sources._extract_party_title("A v. B") is None
    assert authority_sources._extract_party_title("Petitioner: Alpha Corp vs Respondent: Beta Ltd")
    assert (
        authority_sources._infer_authority_document_type("Standing Order 1", default="order")
        == "practice_direction"
    )
    assert (
        authority_sources._infer_authority_document_type("Public Notice", default="order")
        == "notice"
    )
    assert (
        authority_sources._infer_authority_document_type("Interim Order", default="judgment")
        == "order"
    )
    assert (
        authority_sources._infer_authority_document_type("Final Judgment", default="order")
        == "judgment"
    )
    assert (
        authority_sources._infer_authority_document_type("Misc filing", default="order") == "order"
    )
    assert (
        authority_sources._build_summary_from_text(
            title="My Title", extracted_text=None, fallback_text="Fallback body"
        )
        == "Fallback body"
    )
    assert (
        authority_sources._build_summary_from_text(
            title="My Title", extracted_text=None, fallback_text=""
        )
        == "My Title"
    )

    # _extract_contextual_anchor_rows skips empty anchor text
    rows = authority_sources._extract_contextual_anchor_rows(
        '<a href="/a.pdf">   </a><a href="/b.pdf">Download PDF</a>',
        base_url="https://example.gov.in/",
    )
    assert len(rows) == 1 and rows[0][0] == "https://example.gov.in/b.pdf"

    # Pullers with mocked _fetch_text and _try_extract_pdf_text
    monkeypatch.setattr(
        authority_sources,
        "_try_extract_pdf_text",
        lambda _u: "Petitioner: Alpha Ltd v. Respondent: Union of India\nDecided on 10-03-2026",
    )

    # Supreme Court
    sc_html = (
        '<a href="https://sci.gov.in/skip">Skip</a>'
        '<a href="https://sci.gov.in/view-pdf?order_date=2026-03-10">Alpha v Beta - SLP 1/2026</a>'
        '<a href="https://sci.gov.in/view-pdf?order_date=2026-03-11">Gamma v Delta - SLP 2/2026</a>'
    )
    monkeypatch.setattr(authority_sources, "_fetch_text", lambda _u: (sc_html, _u))
    sc_res = authority_sources._pull_supreme_court_latest_orders(max_documents=1)
    assert len(sc_res.documents) == 1
    assert sc_res.documents[0].decision_date == "2026-03-10"

    # Delhi High Court (includes duplicate dedupe, non-pdf skip, undated skip, max_documents break)
    dhc_html = (
        '<div><a href="/other.html">W.P.(C) 99/2026</a></div>'
        '<div><a href="/nodate.pdf">W.P.(C) 100/2026</a></div>'
        '<div><a href="/j1.pdf">W.P.(C) 101/2026</a> Judgment date 12.03.2026</div>'
        '<div><a href="/j1b.pdf">W.P.(C) 101/2026</a> Judgment date 12.03.2026</div>'
        '<div><a href="/j2.pdf">W.P.(C) 102/2026</a> Judgment date 13.03.2026</div>'
    )
    monkeypatch.setattr(authority_sources, "_fetch_text", lambda _u: (dhc_html, _u))
    dhc_res = authority_sources._pull_delhi_high_court_recent_judgments(max_documents=1)
    assert len(dhc_res.documents) == 1

    # Bombay High Court
    monkeypatch.setattr(authority_sources, "_fetch_text", lambda _u: ("<html/>", _u))
    monkeypatch.setattr(
        authority_sources,
        "_parse_bombay_recent_orders_page",
        lambda _h: [
            SimpleNamespace(
                href="https://bombayhighcourt.nic.in/j1.pdf",
                kind="J",
                title="Bombay Case 1",
                order_date="2026-03-14",
                case_reference="WP 12/2026",
                coram="Justice X",
                bench_location="Mumbai",
                row_text="row 1",
            ),
            SimpleNamespace(
                href="https://bombayhighcourt.nic.in/o2.pdf",
                kind="O",
                title="Bombay Case 2",
                order_date="2026-03-15",
                case_reference="WP 13/2026",
                coram="",
                bench_location="Nagpur",
                row_text="row 2",
            ),
        ],
    )
    bhc_res = authority_sources._pull_bombay_high_court_recent_orders_judgments(max_documents=1)
    assert len(bhc_res.documents) == 1 and bhc_res.documents[0].document_type == "judgment"

    # Telangana High Court: table rows with short row, no english link, no case ref, dup, and valid
    tshc_table_html = (
        "<table>"
        "<tr><td>short</td></tr>"
        "<tr><td>W.P. 10/2026</td><td>10-03-2026</td><td>Justice A</td><td>No link</td></tr>"
        "<tr><td>NoCase</td><td>10-03-2026</td><td>Justice A</td>"
        '<td><a href="/e1.pdf">English</a></td></tr>'
        "<tr><td>W.P. 10/2026</td><td>10-03-2026</td><td>Justice A</td>"
        '<td><a href="/e2.pdf">English</a></td></tr>'
        "<tr><td>W.P. 10/2026</td><td>10-03-2026</td><td>Justice A</td>"
        '<td><a href="/e3.pdf">English</a></td></tr>'
        "</table>"
    )
    monkeypatch.setattr(authority_sources, "_fetch_text", lambda _u: (tshc_table_html, _u))
    ts_res1 = authority_sources._pull_telangana_high_court_judgments(max_documents=5)
    assert len(ts_res1.documents) == 1

    # Telangana High Court fallback contextual anchors (when no table candidates)
    tshc_fallback_html = (
        '<div><a href="/ignore.html">Menu</a></div>'
        '<div>No case number <a href="/nocase.pdf">Download</a></div>'
        '<div>W.P. 22/2026 <a href="/ok1.pdf">English</a></div>'
        '<div>W.P. 22/2026 <a href="/ok2.pdf">English</a></div>'
    )
    monkeypatch.setattr(authority_sources, "_fetch_text", lambda _u: (tshc_fallback_html, _u))
    ts_res2 = authority_sources._pull_telangana_high_court_judgments(max_documents=5)
    assert len(ts_res2.documents) == 1
