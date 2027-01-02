"""Regression tests for Real-Time India & Global IP / Trademark Lookup (2027-01-02).

Covers:
1. IndiaCos `?live=1` cache bypass, HTTP 202 pending refresh (zero billing + cached
   fallback retention), exact `/patent/{id}`, `/design/{id}`, `/copyright/{id}`,
   and `/trademark/{app_no}/cases` litigation enrichment.
2. EPO OPS global jurisdictions (`ALL`, `WO`, `US`, `EP`), global publication ID
   normalization (`WO2024123456A1`, `US11500000B2`), and `live_refresh` cache bypass.
3. Polite CAPTCHA-free IP India live utilities (`ipindia_tmr_hearings` and
   `ipindia_gir_live`) — HTML parsing, `robots.txt` Disallow fail-closed, CAPTCHA
   challenge fail-closed, and shared cache + `live_refresh` bypass.
4. Plug-and-play real-time trademark APIs: Trademark Search Pro, TMSearch.ai
   (form-encoded POST, `TESTAPIKEY` rejection, QA fences), and EUIPO OAuth2 / TMview.
5. Full orchestrator & `/api/ip/registry/providers` + `/api/ip/registry/live-search`
   integration with audit logging.
"""

from __future__ import annotations

import json
from urllib.parse import parse_qs
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from caseops_api.core.automated_test_context import restored_no_paid_marker
from caseops_api.core.settings import get_settings
from caseops_api.db.models import AuditEvent, Company, CompanyMembership
from caseops_api.db.session import get_session_factory
from caseops_api.schemas.ip_registry import IpLiveRegistrySearchRequest
from caseops_api.services.all_india_ip_registry import live_search_all_india_ip_registry
from caseops_api.services.epo_ops_patent_provider import (
    _normalize_global_patent_id,
    clear_epo_ops_token_cache,
    search_epo_indian_patents,
)
from caseops_api.services.global_ip_providers import (
    clear_euipo_token_cache,
    search_euipo_trademarks,
    search_tmsearch_ai,
    search_trademark_search_pro,
)
from caseops_api.services.indiacos_ip_provider import search_indiacos_ip
from caseops_api.services.ip_india_realtime_utilities import (
    clear_ip_realtime_robots_cache,
    search_ipindia_gir_live,
    search_ipindia_tmr_hearings,
)
from caseops_api.services.session_context import SessionContext
from tests.test_auth_company import auth_headers


def _bootstrap_workspace(client: TestClient, tag: str) -> dict:
    resp = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": f"RealtimeIP {tag}",
            "company_slug": f"rtip-{tag}",
            "company_type": "law_firm",
            "owner_full_name": f"Owner {tag}",
            "owner_email": f"owner-{tag}@rtip.example",
            "owner_password": "RealtimeIpPassword123!",
        },
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


def _owner_context(session, company_slug: str) -> SessionContext:
    company = session.scalar(select(Company).where(Company.slug == company_slug))
    assert company is not None
    membership = session.scalar(
        select(CompanyMembership).where(
            CompanyMembership.company_id == company.id,
            CompanyMembership.is_active.is_(True),
        )
    )
    assert membership is not None
    return SessionContext(user=membership.user, company=company, membership=membership)


def test_indiacos_live_refresh_http202_exact_assets_and_litigation(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _ = client
    monkeypatch.setenv("CASEOPS_INDIACOS_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_INDIACOS_API_BASE_URL", "https://indiacos.com/api/v1")
    monkeypatch.setenv("CASEOPS_INDIACOS_API_KEY", "offline_indiacos_key")
    get_settings.cache_clear()

    seen: list[tuple[str, str]] = []
    live_mode = {"return_202": False}

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append((request.url.path, str(request.url.query.decode("utf-8"))))
        if request.url.path == "/api/v1/trademark/5551234/cases":
            return httpx.Response(
                200,
                json={
                    "cases": [
                        {
                            "court": "Delhi High Court",
                            "case_number": "CS(COMM) 412/2026",
                            "title": "Tata Sons Pvt Ltd v. Infringer Co",
                            "decision_date": "2026-11-18",
                        }
                    ]
                },
            )
        if request.url.path == "/api/v1/trademark/5551234":
            if "live=1" in str(request.url.query.decode("utf-8")):
                if live_mode["return_202"]:
                    return httpx.Response(202, json={"status": "checking", "retry_after": 12})
                return httpx.Response(
                    200,
                    json={
                        "data": {
                            "application_number": "5551234",
                            "word_mark": "TATA NEXON",
                            "proprietor": "Tata Sons Pvt Ltd",
                            "status": "Registered (Live Verified)",
                            "classes": ["12"],
                        }
                    },
                )
            return httpx.Response(
                200,
                json={
                    "data": {
                        "application_number": "5551234",
                        "word_mark": "TATA NEXON",
                        "proprietor": "Tata Sons Pvt Ltd",
                        "status": "Registered",
                        "classes": ["12"],
                    }
                },
            )
        if request.url.path == "/api/v1/patent/202411012345":
            return httpx.Response(
                200,
                json={
                    "data": {
                        "application_number": "202411012345",
                        "title": "Exact Patent Lookup Hit",
                        "applicant": "IIT Madras",
                        "status": "Granted",
                    }
                },
            )
        if request.url.path == "/api/v1/design/401234-001":
            return httpx.Response(
                200,
                json={
                    "data": {
                        "design_number": "401234-001",
                        "article_name": "Exact Design Housing",
                        "proprietor": "Volt India",
                        "status": "Registered",
                    }
                },
            )
        if request.url.path == "/api/v1/copyright/L-123456":
            return httpx.Response(
                200,
                json={
                    "data": {
                        "registration_number": "L-123456",
                        "work_title": "Exact Copyright Work",
                        "author": "CaseOps Labs",
                        "status": "Registered",
                    }
                },
            )
        return httpx.Response(404)

    transport = httpx.MockTransport(handler)
    try:
        with restored_no_paid_marker(False), get_session_factory()() as session:
            # 1. Initial cached lookup + litigation cases
            r1 = search_indiacos_ip(
                session,
                asset_type="trademark",
                application_number="5551234",
                company_slug="paying-client",
                include_litigation=True,
                transport=transport,
            )
            assert r1.provider_calls == 2
            assert len(r1.hits) == 1
            assert r1.hits[0].status == "Registered"
            assert any("CS(COMM) 412/2026" in ev for ev in r1.hits[0].legal_status_events)
            assert r1.hits[0].raw_fields.get("litigation_cases")

            # 2. HTTP 202 live_refresh returns pending=True, 0 fee, and retains cached row.
            live_mode["return_202"] = True
            r202 = search_indiacos_ip(
                session,
                asset_type="trademark",
                application_number="5551234",
                company_slug="paying-client",
                live_refresh=True,
                transport=transport,
            )
            assert r202.live_refresh_pending is True
            assert r202.retry_after_seconds == 12
            assert r202.provider_calls == 0
            assert r202.estimated_cost_minor == 0
            assert len(r202.hits) == 1
            assert r202.from_cache is True

            # 3. Completed ?live=1 bypasses cache and updates live status
            live_mode["return_202"] = False
            r_live = search_indiacos_ip(
                session,
                asset_type="trademark",
                application_number="5551234",
                company_slug="paying-client",
                live_refresh=True,
                transport=transport,
            )
            assert r_live.live_refresh_pending is False
            assert r_live.provider_calls == 1
            assert r_live.hits[0].status == "Registered (Live Verified)"
            assert r_live.hits[0].raw_fields.get("live_refreshed") is True
            assert ("/api/v1/trademark/5551234", "live=1") in seen

            # 4. Exact lookups for patent, design, and copyright use /{asset}/{id}
            p_res = search_indiacos_ip(
                session,
                asset_type="patent",
                application_number="202411012345",
                company_slug="paying-client",
                transport=transport,
            )
            d_res = search_indiacos_ip(
                session,
                asset_type="design",
                application_number="401234-001",
                company_slug="paying-client",
                transport=transport,
            )
            c_res = search_indiacos_ip(
                session,
                asset_type="copyright",
                application_number="L-123456",
                company_slug="paying-client",
                transport=transport,
            )
            assert p_res.hits[0].title == "Exact Patent Lookup Hit"
            assert d_res.hits[0].title == "Exact Design Housing"
            assert c_res.hits[0].title == "Exact Copyright Work"
            session.commit()
    finally:
        get_settings.cache_clear()


def test_epo_ops_global_jurisdictions_and_live_refresh(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _ = client
    clear_epo_ops_token_cache()
    monkeypatch.setenv("CASEOPS_EPO_OPS_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_EPO_OPS_API_BASE_URL", "https://ops.epo.org/3.2")
    monkeypatch.setenv("CASEOPS_EPO_OPS_CONSUMER_KEY", "offline_epo_k")
    monkeypatch.setenv("CASEOPS_EPO_OPS_CONSUMER_SECRET", "offline_epo_s")
    get_settings.cache_clear()

    # Global publication ID normalization checks
    wo_id = _normalize_global_patent_id("WO2024123456A1", jurisdiction="ALL")
    assert wo_id is not None and wo_id.epodoc == "WO2024123456"
    us_id = _normalize_global_patent_id("US 11500000 B2", jurisdiction="US")
    assert us_id is not None and us_id.epodoc == "US11500000"
    assert _normalize_global_patent_id("WO2024/../etc", jurisdiction="ALL") is None

    cql_seen: list[str] = []
    wo_xml = b"""<?xml version="1.0" encoding="UTF-8"?>
    <ops:world-patent-data xmlns:ops="http://ops.epo.org" xmlns="http://www.epo.org/exchange">
      <exchange-documents>
        <exchange-document country="WO" doc-number="2024123456" kind="A1">
          <bibliographic-data>
            <invention-title lang="en">Solid State Lithium Anode Architecture</invention-title>
          </bibliographic-data>
        </exchange-document>
      </exchange-documents>
    </ops:world-patent-data>
    """

    def epo_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/auth/accesstoken"):
            return httpx.Response(200, json={"access_token": "tok_global", "expires_in": 1200})
        if request.url.path.endswith("/search/biblio"):
            cql_seen.append(request.url.params.get("q", ""))
            return httpx.Response(200, content=wo_xml)
        return httpx.Response(404)

    transport = httpx.MockTransport(epo_handler)
    try:
        with get_session_factory()() as session:
            # 1. Global ALL search omits pn= restriction
            r_all = search_epo_indian_patents(
                session,
                query="solid state lithium",
                jurisdiction="ALL",
                transport=transport,
            )
            assert len(r_all.hits) == 1
            assert r_all.hits[0].application_number == "WO2024123456A1"
            assert r_all.hits[0].raw_fields.get("jurisdiction") == "WO"
            assert "Official WO Patent" in r_all.hits[0].source_label
            assert cql_seen[-1] == 'txt all "solid state lithium"'

            # 2. WO-scoped search prefixes pn=WO
            r_wo = search_epo_indian_patents(
                session,
                query="lithium",
                jurisdiction="WO",
                transport=transport,
            )
            assert cql_seen[-1] == 'pn=WO and txt="lithium"'
            assert r_wo.from_cache is False

            # 3. Cached on repeat, bypassed on live_refresh=True
            r_cached = search_epo_indian_patents(
                session,
                query="lithium",
                jurisdiction="WO",
                transport=transport,
            )
            assert r_cached.from_cache is True and r_cached.provider_calls == 0

            r_fresh = search_epo_indian_patents(
                session,
                query="lithium",
                jurisdiction="WO",
                live_refresh=True,
                transport=transport,
            )
            assert r_fresh.from_cache is False and r_fresh.provider_calls == 1
            session.commit()
    finally:
        clear_epo_ops_token_cache()
        get_settings.cache_clear()


def test_ip_india_realtime_utilities_tmr_hearings_and_gir_live_with_safety_fences(
    client: TestClient,
) -> None:
    _ = client
    clear_ip_realtime_robots_cache()

    tmr_html = """
    <html><body>
      <table>
        <thead>
          <tr>
            <th>Application No</th><th>Applicant Name</th><th>Agent Name</th>
            <th>Hearing Date</th><th>Slot</th><th>Office</th><th>Hearing Officer</th><th>Link</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>5812345</td>
            <td>Tata Consumer Products Ltd</td>
            <td>De Penning &amp; De Penning</td>
            <td>15-01-2027</td>
            <td>11:00 AM - 01:00 PM</td>
            <td>Mumbai</td>
            <td>Shri R. K. Verma</td>
            <td><a href="https://tmrsearch.ipindia.gov.in/vc/join/5812345">Join VC</a></td>
          </tr>
        </tbody>
      </table>
    </body></html>
    """
    gir_index_html = """
    <html><body>
      <table>
        <tbody>
          <tr>
            <td data-name="AppNo">1</td>
            <td data-name="GeographicalIndications">
              <a href="/GIRPublicSearch/Application/Details/1">Darjeeling Tea (word &amp; logo)</a>
            </td>
            <td data-name="Status">Registered</td>
            <td data-name="Goods">Agricultural</td>
            <td data-name="ApplicantName">Tea Board of India</td>
          </tr>
        </tbody>
      </table>
    </body></html>
    """
    gir_detail_html = """
    <html><body>
      <table>
        <tr><td>Geographical Indication Name</td><td>Darjeeling Tea (word &amp; logo)</td></tr>
        <tr><td>Status</td><td>Registered &amp; Renewed</td></tr>
        <tr><td>Applicant Name</td><td>Tea Board of India</td></tr>
        <tr><td>Date of Filing</td><td>27-10-2003</td></tr>
        <tr><td>Geographical Area</td><td>Darjeeling District, West Bengal</td></tr>
        <tr><td>Certificate Number</td><td>GI-CERT-001</td></tr>
        <tr><td>Valid Upto</td><td>26-10-2033</td></tr>
      </table>
    </body></html>
    """

    def ok_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/robots.txt":
            return httpx.Response(200, text="User-agent: *\nAllow: /\n")
        if request.url.path.endswith("/SearchCauseListForHearingDetail"):
            return httpx.Response(200, text=tmr_html)
        if request.url.path == "/GIRPublicSearch/":
            return httpx.Response(200, text=gir_index_html)
        if request.url.path == "/GIRPublicSearch/Application/Details/1":
            return httpx.Response(200, text=gir_detail_html)
        return httpx.Response(404)

    def robots_deny_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/robots.txt":
            return httpx.Response(200, text="User-agent: *\nDisallow: /\n")
        return httpx.Response(200, text=tmr_html)

    def captcha_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/robots.txt":
            return httpx.Response(200, text="User-agent: *\nAllow: /\n")
        return httpx.Response(200, text="<html><body>Please enter captcha code</body></html>")

    with get_session_factory()() as session:
        # 1. Live TMR Hearings parse & cache
        h1 = search_ipindia_tmr_hearings(
            session,
            application_number="5812345",
            transport=httpx.MockTransport(ok_handler),
        )
        assert h1.skipped_reason is None
        assert len(h1.hits) == 1
        assert h1.hits[0].source_kind == "ipindia_tmr_hearings"
        assert h1.hits[0].application_number == "5812345"
        assert "15-01-2027" in (h1.hits[0].status or "")
        assert any("Shri R. K. Verma" in ev for ev in h1.hits[0].legal_status_events)

        # 2. Robots Disallow fails closed (with live_refresh=True to bypass cache)
        h_deny = search_ipindia_tmr_hearings(
            session,
            application_number="5812345",
            live_refresh=True,
            transport=httpx.MockTransport(robots_deny_handler),
        )
        assert h_deny.skipped_reason == "robots_disallowed"
        assert h_deny.hits == []

        # 3. CAPTCHA page fails closed
        h_cap = search_ipindia_tmr_hearings(
            session,
            query="CaptchaTest",
            transport=httpx.MockTransport(captcha_handler),
        )
        assert h_cap.skipped_reason == "portal_challenge_or_captcha"
        assert h_cap.hits == []

        # 4. Live GI Public Search keyword index + exact Details/{id} lookup
        gi_kw = search_ipindia_gir_live(
            session,
            query="Darjeeling",
            transport=httpx.MockTransport(ok_handler),
        )
        assert len(gi_kw.hits) == 1
        assert gi_kw.hits[0].source_kind == "ipindia_gir_live"
        assert gi_kw.hits[0].title == "Darjeeling Tea (word & logo)"
        assert (
            gi_kw.hits[0].source_url
            == "https://search.ipindia.gov.in/GIRPublicSearch/Application/Details/1"
        )

        gi_det = search_ipindia_gir_live(
            session,
            application_number="GI-1",
            transport=httpx.MockTransport(ok_handler),
        )
        assert len(gi_det.hits) == 1
        assert gi_det.hits[0].status == "Registered & Renewed"
        assert any("26-10-2033" in ev for ev in gi_det.hits[0].legal_status_events)
        session.commit()


def test_global_trademark_providers_tmpro_tmsearch_and_euipo(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _ = client
    clear_euipo_token_cache()
    monkeypatch.setenv("CASEOPS_TRADEMARK_SEARCH_PRO_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_TRADEMARK_SEARCH_PRO_API_KEY", "offline_tmpro_key")
    monkeypatch.setenv("CASEOPS_TMSEARCH_AI_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_TMSEARCH_AI_API_KEY", "offline_tmsearch_prod_key")
    monkeypatch.setenv("CASEOPS_EUIPO_API_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_EUIPO_CLIENT_ID", "offline_euipo_id")
    monkeypatch.setenv("CASEOPS_EUIPO_CLIENT_SECRET", "offline_euipo_secret")
    monkeypatch.setenv("CASEOPS_PAID_PROVIDER_BLOCKED_COMPANY_SLUGS", "test-legal")
    get_settings.cache_clear()

    tmsearch_requests: list[tuple[str, str, dict[str, list[str]]]] = []

    def tm_pro_handler(request: httpx.Request) -> httpx.Response:
        assert request.headers.get("X-API-Key") == "offline_tmpro_key"
        return httpx.Response(
            200,
            json={
                "results": [
                    {
                        "application_number": "123456",
                        "word_mark": "TATA MOTORS",
                        "proprietor": "Tata Motors Limited",
                        "status": "Registered",
                        "classes": [12],
                        "opposition_status": "No pending opposition",
                    }
                ]
            },
        )

    def tmsearch_handler(request: httpx.Request) -> httpx.Response:
        form = parse_qs(request.content.decode("utf-8"))
        tmsearch_requests.append((request.method, str(request.url.query.decode("utf-8")), form))
        return httpx.Response(
            200,
            json={
                "result": [
                    {
                        "mid": "WO1559001",
                        "sn": "1559001",
                        "verbal": "TATA DIGITAL",
                        "office": "WO",
                        "status": "LIVE",
                        "class": "9, 42",
                        "accuracy": 0.96,
                        "owner": "Tata Digital Pvt Ltd",
                    }
                ]
            },
        )

    def euipo_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/oidc/accessToken"):
            return httpx.Response(200, json={"access_token": "euipo_tok_1", "expires_in": 1800})
        return httpx.Response(
            200,
            json={
                "trademarks": [
                    {
                        "applicationNumber": "018912345",
                        "wordMarkSpecification": {"verbalElement": "TATA CONSULTANCY"},
                        "status": "REGISTERED",
                        "niceClasses": [9, 42],
                        "applicants": [{"name": "Tata Consultancy Services Ltd"}],
                        "applicationDate": "2024-02-10",
                    }
                ]
            },
        )

    try:
        with get_session_factory()() as session:
            # Paid QA fences block Trademark Search Pro & TMSearch.ai
            with restored_no_paid_marker(True):
                b1 = search_trademark_search_pro(session, query="TATA", company_slug="paying")
                b2 = search_tmsearch_ai(session, query="TATA", company_slug="paying")
                assert b1.skipped_reason == "automated_test_no_paid_fence"
                assert b2.skipped_reason == "automated_test_no_paid_fence"

            with restored_no_paid_marker(False):
                # Blocked slug check
                q1 = search_trademark_search_pro(session, query="TATA", company_slug="test-legal")
                assert q1.skipped_reason == "blocked_qa_company_slug"

                # Trademark Search Pro hit
                p_res = search_trademark_search_pro(
                    session,
                    query="TATA MOTORS",
                    company_slug="paying",
                    transport=httpx.MockTransport(tm_pro_handler),
                )
                assert len(p_res.hits) == 1
                assert p_res.hits[0].source_kind == "trademark_search_pro"
                assert any("Opposition:" in ev for ev in p_res.hits[0].legal_status_events)

                # TMSearch.ai uses POST form body (API key NEVER in URL query string!)
                ts_res = search_tmsearch_ai(
                    session,
                    query="TATA",
                    jurisdiction="WO",
                    company_slug="paying",
                    transport=httpx.MockTransport(tmsearch_handler),
                )
                assert len(ts_res.hits) == 1
                assert ts_res.hits[0].source_kind == "tmsearch_ai"
                assert ts_res.hits[0].raw_fields.get("similarity_score") == "0.96"
                assert tmsearch_requests[-1][0] == "POST"
                assert tmsearch_requests[-1][1] == ""  # zero query string!
                assert tmsearch_requests[-1][2]["office"] == ["WO"]

                # TESTAPIKEY is rejected fail-closed
                monkeypatch.setenv("CASEOPS_TMSEARCH_AI_API_KEY", "TESTAPIKEY")
                get_settings.cache_clear()
                demo_blocked = search_tmsearch_ai(
                    session,
                    query="TATA DEMO",
                    company_slug="paying",
                    transport=httpx.MockTransport(tmsearch_handler),
                )
                assert demo_blocked.skipped_reason == "tmsearch_test_key_disallowed"

            # EUIPO official API works at INR 0 (no paid fence!)
            eu_res = search_euipo_trademarks(
                session,
                query="TATA",
                class_number=42,
                transport=httpx.MockTransport(euipo_handler),
            )
            assert len(eu_res.hits) == 1
            assert eu_res.hits[0].source_kind == "euipo_trademarks"
            assert eu_res.hits[0].application_number == "018912345"
            assert eu_res.hits[0].raw_fields.get("jurisdiction") == "EU"
            session.commit()
    finally:
        clear_euipo_token_cache()
        get_settings.cache_clear()


def test_realtime_providers_inventory_and_full_orchestrator_fusion(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tag = uuid4().hex[:6]
    boot = _bootstrap_workspace(client, tag)
    slug = boot["company"]["slug"]
    token = boot["access_token"]

    # 1. GET /api/ip/registry/providers exposes all new real-time India & Global providers
    prov_resp = client.get("/api/ip/registry/providers", headers=auth_headers(token))
    assert prov_resp.status_code == 200, prov_resp.text
    by_key = {p["provider_key"]: p for p in prov_resp.json()["providers"]}
    assert {
        "ipindia_tmr_hearings",
        "ipindia_gir_live",
        "trademark_search_pro",
        "tmsearch_ai",
        "euipo_trademarks",
        "indiacos_api",
        "epo_ops",
    }.issubset(set(by_key))
    assert by_key["ipindia_tmr_hearings"]["enabled"] is True
    assert by_key["ipindia_gir_live"]["enabled"] is True

    # 2. Orchestrator fuses India + Global + Live Utilities cleanly in all_sources mode
    clear_euipo_token_cache()
    clear_ip_realtime_robots_cache()
    monkeypatch.setenv("CASEOPS_INDIACOS_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_INDIACOS_API_KEY", "offline_ic_key")
    monkeypatch.setenv("CASEOPS_EUIPO_API_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_EUIPO_CLIENT_ID", "offline_eu_id")
    monkeypatch.setenv("CASEOPS_EUIPO_CLIENT_SECRET", "offline_eu_sec")
    get_settings.cache_clear()

    def util_mock(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/robots.txt":
            return httpx.Response(200, text="User-agent: *\nAllow: /\n")
        return httpx.Response(
            200,
            text=(
                "<html><body><table><tr><th>Application No</th><th>Applicant</th>"
                "<th>Agent</th><th>Hearing Date</th></tr>"
                "<tr><td>5990001</td><td>Fusion Brand India</td><td>Agent X</td>"
                "<td>20-01-2027</td></tr></table></body></html>"
            ),
        )

    def ic_mock(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "results": [
                    {
                        "application_number": "5990002",
                        "word_mark": "FUSION BRAND",
                        "proprietor": "Fusion Brand India",
                        "status": "Registered",
                    }
                ]
            },
        )

    def eu_mock(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/oidc/accessToken"):
            return httpx.Response(200, json={"access_token": "eu_tok", "expires_in": 1800})
        return httpx.Response(
            200,
            json={
                "trademarks": [
                    {
                        "applicationNumber": "019000111",
                        "wordMarkSpecification": {"verbalElement": "FUSION BRAND EU"},
                        "status": "REGISTERED",
                        "niceClasses": [42],
                    }
                ]
            },
        )

    try:
        with restored_no_paid_marker(False), get_session_factory()() as session:
            ctx = _owner_context(session, slug)
            fused = live_search_all_india_ip_registry(
                session,
                context=ctx,
                payload=IpLiveRegistrySearchRequest(
                    asset_type="trademark",
                    query="Fusion Brand",
                    jurisdiction="ALL",
                    routing_mode="all_sources",
                    include_live_utilities=True,
                    include_journal_archive=True,
                    include_indiacos=True,
                    include_global_providers=True,
                ),
                indiacos_transport=httpx.MockTransport(ic_mock),
                utilities_transport=httpx.MockTransport(util_mock),
                euipo_transport=httpx.MockTransport(eu_mock),
            )
            assert fused.jurisdiction == "ALL"
            assert {
                "ipindia_tmr_hearings",
                "euipo_trademarks",
                "indiacos_api",
            }.issubset(set(fused.sources_consulted))
            assert {r.source_kind for r in fused.results} == {
                "ipindia_tmr_hearings",
                "euipo_trademarks",
                "indiacos_api",
            }
            audit = session.scalar(
                select(AuditEvent).where(
                    AuditEvent.company_id == ctx.company.id,
                    AuditEvent.action == "ip_registry.live_searched",
                )
            )
            assert audit is not None
            audit_meta = (
                json.loads(audit.metadata_json)
                if isinstance(audit.metadata_json, str)
                else audit.metadata_json
            )
            assert audit_meta.get("jurisdiction") == "ALL"
    finally:
        clear_euipo_token_cache()
        get_settings.cache_clear()
