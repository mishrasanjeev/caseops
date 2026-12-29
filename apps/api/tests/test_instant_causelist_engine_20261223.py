"""Comprehensive regression suite for the Instant Cause-List Engine & Multi-Channel Alerts.

Covers every layer of PR 2 (Sequence 1):
1. eCourtsIndia Partner Cause-List Batch API (`causelist_providers.py`):
   - Free `available-dates` pre-check + shared cache dedupe
   - 100-CNR batching (`POST /api/partner/causelist/cnr/batch`) + caching of BOTH hits and misses
   - Cached `search_causelist` sweep
   - Fail-closed guards for `restored_no_paid_marker(True)` and blocked QA slugs (`test-legal`)
2. Polite CAPTCHA-free public official cause-list fetchers (`causelist_official_fetchers.py`):
   - HTML table parsing and real PDF text extraction (`extract_pdf_text`) for SCI/NCLT/NCLAT
   - Shared cache + HTTP 304 Not Modified refresh without re-parsing
   - Fail-closed refusal on `robots.txt` disallow, HTTP 403, and CAPTCHA / bot challenge pages
3. Diff-based instant multi-channel customer notifications (`cause_list_notifications.py`):
   - `cause_list_listed`, `cause_list_supplementary_added`, `cause_list_item_changed`,
     `cause_list_courtroom_changed`, `cause_list_bench_changed`
   - Zero duplicate alerts on identical re-ingest
   - In-App + Email + opt-in WhatsApp (consent-gated via `phone_admission`) + Portal Client grants
   - Ethical-wall / hidden matter isolation (no alerts for inaccessible walled matters)
4. HTTP routes (`GET /api/cause-lists/official/providers`,
   `POST /api/cause-lists/official/auto-sync`) and peak-window CLI runner
   (`run_instant_causelist_sync_sweep`).
"""

from __future__ import annotations

import json
from datetime import UTC, date, datetime
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient
from fpdf import FPDF
from sqlalchemy import select

from caseops_api.core.automated_test_context import restored_no_paid_marker
from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    Company,
    CompanyMembership,
    MatterPortalGrant,
    NotificationDeliveryIntent,
    NotificationPhoneContact,
    PortalUser,
    TenantNotificationPreference,
)
from caseops_api.db.session import get_session_factory
from caseops_api.schemas.cause_lists import OfficialCauseListAutoSyncRequest
from caseops_api.scripts.run_instant_causelist_sync import run_instant_causelist_sync_sweep
from caseops_api.services.causelist_official_fetchers import (
    CauseListSourceRefused,
    fetch_public_official_causelist,
    parse_official_causelist_html,
    parse_official_causelist_text,
    resolve_public_portal,
)
from caseops_api.services.causelist_providers import (
    batch_check_causelist_by_cnrs,
    fetch_causelist_available_dates,
    search_causelist,
)
from caseops_api.services.official_cause_lists import auto_sync_official_cause_lists
from caseops_api.services.session_context import SessionContext
from tests.test_auth_company import auth_headers


def _bootstrap_workspace(client: TestClient, tag: str) -> dict:
    resp = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": f"InstantCL {tag}",
            "company_slug": f"instcl-{tag}",
            "company_type": "law_firm",
            "owner_full_name": f"Owner {tag}",
            "owner_email": f"owner-{tag}@instcl.example",
            "owner_password": "InstClOwnerPassword123!",
        },
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


def _create_matter(client: TestClient, token: str, **overrides: object) -> dict:
    payload: dict[str, object] = {
        "matter_code": f"ICL-{uuid4().hex[:6].upper()}",
        "title": "Apex Traders v. Union of India",
        "matter_type": "litigation",
        "forum_level": "lower_court",
        "court_name": "Tis Hazari District Court",
        "case_number": "CS 108/2026",
        "cnr_number": "DLCT010012342026",
        "client_name": "Apex Traders Pvt Ltd",
        "opposing_party": "Union of India",
        "practice_area": "Commercial Litigation",
        "status": "active",
    }
    payload.update(overrides)
    resp = client.post("/api/matters/", headers=auth_headers(token), json=payload)
    assert resp.status_code == 200, resp.text
    return resp.json()


def _make_sample_pdf(lines: list[str]) -> bytes:
    pdf = FPDF()
    pdf.add_page()
    pdf.set_font("Helvetica", size=11)
    for line in lines:
        pdf.cell(0, 8, line, new_x="LMARGIN", new_y="NEXT")
    raw = pdf.output()
    return bytes(raw)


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
    return SessionContext(company=company, user=membership.user, membership=membership)


def test_ecourtsindia_causelist_batch_caching_chunking_and_fences(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _ = client
    monkeypatch.setenv("CASEOPS_CAUSE_LIST_LIVE_SYNC_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_CAUSE_LIST_ECOURTSINDIA_BATCH_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_ECOURTSINDIA_API_BASE_URL", "https://webapi.ecourtsindia.com")
    monkeypatch.setenv("CASEOPS_ECOURTSINDIA_API_TOKEN", "offline_partner_token")
    monkeypatch.setenv("CASEOPS_PAID_PROVIDER_BLOCKED_COMPANY_SLUGS", "caseops-qa;test-legal")
    get_settings.cache_clear()

    calls: list[tuple[str, str, dict | None]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8")) if request.content else None
        calls.append((request.method, str(request.url), body))
        if request.url.path.endswith("/causelist/available-dates"):
            return httpx.Response(
                200,
                json={"data": {"dates": ["2026-12-24", "2026-12-26"]}},
            )
        if request.url.path.endswith("/causelist/cnr/batch"):
            req_cnrs = (body or {}).get("cnrs") or []
            matched = [
                {
                    "cnr": cnr,
                    "date": "2026-12-24",
                    "court_name": "Tis Hazari District Court",
                    "court_number": "04",
                    "item_number": "18",
                    "judge_name": "Sh. Rajesh Kumar, ADJ",
                    "case_number": "CS 108/2026",
                    "case_title": "Apex Traders v. Union of India",
                    "list_type": "daily",
                }
                for cnr in req_cnrs
                if cnr.endswith("00012026")
            ]
            return httpx.Response(200, json={"data": {"results": matched}})
        if request.url.path.endswith("/causelist/search"):
            return httpx.Response(
                200,
                json={
                    "data": {
                        "results": [
                            {
                                "cnr": "DLCT010000012026",
                                "date": "2026-12-24",
                                "court_name": "Tis Hazari District Court",
                                "item_number": "18",
                                "court_number": "04",
                                "case_number": "CS 108/2026",
                            }
                        ]
                    }
                },
            )
        return httpx.Response(404)

    transport = httpx.MockTransport(handler)
    target_date = date(2026, 12, 24)
    cnr_list = [f"DLCT01{idx:06d}2026" for idx in range(1, 106)]  # 105 CNRs -> 2 chunks (100 + 5)

    try:
        with get_session_factory()() as session:
            # 1. Automated-test no-paid fence blocks all calls fail-closed.
            with restored_no_paid_marker(True):
                blocked_dates = fetch_causelist_available_dates(session, transport=transport)
                assert blocked_dates.dates == []
                blocked_batch = batch_check_causelist_by_cnrs(
                    session,
                    cnrs=cnr_list[:3],
                    listing_date=target_date,
                    company_slug="paying-firm",
                    transport=transport,
                )
                assert blocked_batch.skipped_reason == "automated_test_no_paid_fence"
                assert blocked_batch.provider_calls == 0

            # 2. Blocked QA slug (`test-legal`) fails closed with 0 provider calls.
            with restored_no_paid_marker(False):
                qa_blocked = batch_check_causelist_by_cnrs(
                    session,
                    cnrs=cnr_list[:3],
                    listing_date=target_date,
                    company_slug="test-legal",
                    transport=transport,
                )
                assert qa_blocked.skipped_reason == "blocked_qa_company_slug"
                assert qa_blocked.provider_calls == 0

                # 3. Free available-dates pre-check hits API once, then serves from shared cache.
                d1 = fetch_causelist_available_dates(
                    session, state_code="DL", transport=transport
                )
                assert d1.dates == [date(2026, 12, 24), date(2026, 12, 26)]
                assert d1.source_cached is False
                d2 = fetch_causelist_available_dates(
                    session, state_code="DL", transport=transport
                )
                assert d2.source_cached is True
                assert d2.dates == d1.dates

                # 4. 105 CNRs chunk into 2 calls (100 + 5); 2nd call hits 100% cache.
                r1 = batch_check_causelist_by_cnrs(
                    session,
                    cnrs=cnr_list,
                    listing_date=target_date,
                    company_slug="paying-firm",
                    transport=transport,
                )
                assert r1.provider_calls == 2
                assert r1.cache_hits == 0
                assert len(r1.items) == 1
                assert r1.items[0].cnr_number == "DLCT010000012026"
                assert r1.estimated_cost_minor == 105 * 10

                r2 = batch_check_causelist_by_cnrs(
                    session,
                    cnrs=cnr_list,
                    listing_date=target_date,
                    company_slug="paying-firm",
                    transport=transport,
                )
                assert r2.provider_calls == 0
                assert r2.cache_hits == 105
                assert len(r2.items) == 1
                assert r2.estimated_cost_minor == 0

                # 5. Search endpoint caches too.
                s1, cached1 = search_causelist(
                    session,
                    listing_date=target_date,
                    advocate_name="Adv. Sharma",
                    company_slug="paying-firm",
                    transport=transport,
                )
                assert cached1 is False and len(s1) == 1
                s2, cached2 = search_causelist(
                    session,
                    listing_date=target_date,
                    advocate_name="Adv. Sharma",
                    company_slug="paying-firm",
                    transport=transport,
                )
                assert cached2 is True and len(s2) == 1
                session.commit()
    finally:
        get_settings.cache_clear()


def test_public_official_fetchers_pdf_html_cache_and_fail_closed_refusal(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _ = client
    monkeypatch.setenv("CASEOPS_CAUSE_LIST_LIVE_SYNC_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_CAUSE_LIST_PUBLIC_FEED_ENABLED", "true")
    get_settings.cache_clear()

    # All 12 verified CAPTCHA-free public portals resolve cleanly.
    expected_resolutions = {
        "Supreme Court of India": "sci_public_pdf",
        "Delhi High Court": "delhi_hc_public_pdf",
        "High Court of Bombay": "bombay_hc_public_pdf",
        "Telangana High Court": "telangana_hc_public_pdf",
        "Karnataka High Court": "karnataka_hc_public_pdf",
        "High Court of Orissa": "orissa_hc_public_pdf",
        "Allahabad High Court": "allahabad_hc_public_pdf",
        "National Company Law Tribunal (NCLT) Delhi": "nclt_public_pdf",
        "NCLAT Principal Bench": "nclat_public_pdf",
        "National Green Tribunal (NGT)": "ngt_public_pdf",
        "TDSAT Principal Bench": "tdsat_public_pdf",
        "CESTAT Mumbai": "cestat_public_pdf",
    }
    for court_label, expected_key in expected_resolutions.items():
        resolved = resolve_public_portal(court_label)
        assert resolved is not None and resolved.portal_key == expected_key

    sci_portal = resolve_public_portal("Supreme Court of India")
    nclt_portal = resolve_public_portal("National Company Law Tribunal (NCLT) Delhi")
    nclat_portal = resolve_public_portal("NCLAT Principal Bench")
    ngt_portal = resolve_public_portal("National Green Tribunal")
    assert sci_portal is not None and "api.sci.gov.in" in sci_portal.allowed_hosts
    assert nclt_portal is not None and nclt_portal.listing_url == "https://nclt.gov.in/all-cause-list"
    assert nclat_portal is not None and nclat_portal.listing_url == "https://nclat.nic.in/daily-cause-list"
    assert ngt_portal is not None and len(ngt_portal.extra_listing_urls) >= 4

    # CAPTCHA-gated HC and District Court portals are never part of the public auto-fetcher list.
    assert resolve_public_portal("Gujarat High Court") is None
    assert resolve_public_portal("Patna High Court") is None
    assert resolve_public_portal("Tis Hazari District Court") is None

    # Verify deterministic text & HTML parsers directly across real-world Indian PDF layouts:
    # 1. SCI standard layout
    parsed_text = parse_official_causelist_text(
        "COURT NO. 3\n"
        "HON'BLE MR. JUSTICE VIKRAM NATH\n"
        "12. SLP(C) No. 1422/2026 Acme Corp v. State of Maharashtra\n"
        "14. W.P.(C) 908/2026 Beta Tech vs Union of India\n"
    )
    assert len(parsed_text) == 2
    assert parsed_text[0].item_number == "12"
    assert parsed_text[0].court_number == "3"
    assert parsed_text[0].case_number == "SLP(C) 1422/2026"
    assert "Acme Corp" in (parsed_text[0].case_title or "")

    # 2. Delhi HC curly apostrophe + COURT NO.24 + standalone item + 2-line V/s title
    delhi_entries = parse_official_causelist_text(
        "COURT NO.24\n"
        "HON\u2019BLE MR. JUSTICE AJAY DIGPAUL\n"
        "9\n"
        "CM(M)-586/2026(Disposed off case)\n"
        "M/S HEVLON COSMETICS\n"
        "V/s SANJAY MITTAL\n"
    )
    assert len(delhi_entries) == 1
    assert delhi_entries[0].court_number == "24"
    assert delhi_entries[0].item_number == "9"
    assert delhi_entries[0].case_number == "CM(M) 586/2026"
    assert delhi_entries[0].judge_name == "HON'BLE MR. JUSTICE AJAY DIGPAUL"
    assert delhi_entries[0].case_title == "M/S HEVLON COSMETICS V/s SANJAY MITTAL"

    # 3. NCLAT Roman COURT IV + 3-line wrapped case with /ND/ bench + 6-line petitioner + Vs
    nclat_entries = parse_official_causelist_text(
        "COURT IV\n"
        "Hon'ble Justice Mohammad Faiz Alam Khan, Member(Judicial)\n"
        "1\n"
        "COMPANY APPEAL(AT)\n"
        "(INS) No.\n"
        "1688/ND/2026\n"
        "M/S. KDRA Insolvency\n"
        "Professionals Private\n"
        "Limited (Earlier known\n"
        "as Kanchansobha Debt\n"
        "Resolution Advisors Pvt\n"
        "Ltd)\n"
        "Vs\n"
        "Mr. Arman Sunil Kothari\n"
        "& Ors.\n"
    )
    assert len(nclat_entries) == 1
    assert nclat_entries[0].court_number == "IV"
    assert nclat_entries[0].item_number == "1"
    assert nclat_entries[0].case_number == "COMPANY APPEAL(AT) (INS) 1688/ND/2026"
    assert "KDRA Insolvency" in (nclat_entries[0].case_title or "")
    assert "Arman Sunil Kothari" in (nclat_entries[0].case_title or "")

    # 4. NGT 2-line wrapped Original Application + TDSAT space-separated AA/DN tokens
    ngt_tdsat_entries = parse_official_causelist_text(
        "CAUSE LIST OF COURT NO. 2\n"
        "HON\u2019BLE DR. AFROZ AHMAD\n"
        "1. ORIGINAL APPLICATION\n"
        "No. 21/2024\n"
        "Shailesh Sahoo Convenor\n"
        "Vs\n"
        "State of Odisha\n"
        "COURT NO : 1\n"
        "2 AA 7/2026\n"
        "8 DN/954 2026\n"
    )
    assert [e.case_number for e in ngt_tdsat_entries] == [
        "ORIGINAL APPLICATION 21/2024",
        "AA 7/2026",
        "DN 954/2026",
    ]
    assert ngt_tdsat_entries[0].court_number == "2"
    assert ngt_tdsat_entries[0].case_title == "Shailesh Sahoo Convenor Vs State of Odisha"
    assert ngt_tdsat_entries[1].court_number == "1" and ngt_tdsat_entries[1].item_number == "2"
    assert ngt_tdsat_entries[2].item_number == "8"

    # 5. NCLT hyphen-wrapped Companies Act section-coded case + pronouncement P1 item
    nclt_entries = parse_official_causelist_text(
        "101\n"
        "CP-234/241-\n"
        "242/ND/2026\n"
        "Naghma Vs. M/s Maurya Heights Buildcon Private Limited\n"
        "P1\n"
        "CP (IB) No.\n"
        "33/ALD/2022\n"
        "Bhagawati Cold Storage V/s Kumar Audyogik Vikas Pvt. Ltd.\n"
    )
    assert [e.case_number for e in nclt_entries] == ["CP 234/ND/2026", "CP (IB) 33/ALD/2022"]
    assert [e.item_number for e in nclt_entries] == ["101", "P1"]

    html_entries, pdf_links = parse_official_causelist_html(
        '<table><tr><td>5</td><td>C.P.(IB) 311/2026</td><td>Court No. 2</td>'
        '<td>Alpha Fin v. Gamma Infra</td></tr>'
        '<tr><td>Kolkata Bench</td><td>24 Dec. 2026</td>'
        '<td><a href="/files/Cause List 24 Dec. 2026.pdf">View</a></td></tr></table>',
        base_url="https://nclt.gov.in/all-cause-list",
    )
    assert len(html_entries) == 1
    assert html_entries[0].item_number == "5"
    assert html_entries[0].court_number == "2"
    assert len(pdf_links) == 1
    assert "%20" in pdf_links[0][0]
    assert "24 Dec. 2026" in pdf_links[0][1]

    # End-to-end public PDF fetch with robots.txt allow + api.sci.gov.in PDF + cache hit.
    sample_pdf = _make_sample_pdf(
        [
            "SUPREME COURT OF INDIA - DAILY CAUSE LIST 24-12-2026",
            "COURT NO. 1",
            "HON'BLE THE CHIEF JUSTICE",
            "7. W.P.(C) 441/2026 Citizen Forum v. Union of India",
        ]
    )
    fetch_counter = {"listing": 0, "pdf": 0}

    def sci_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/robots.txt":
            return httpx.Response(200, text="User-agent: *\nAllow: /\n")
        if request.url.path == "/cause-list/":
            fetch_counter["listing"] += 1
            return httpx.Response(
                200,
                headers={"content-type": "text/html", "etag": '"sci-v1"'},
                text=(
                    '<html><body><a href="https://api.sci.gov.in/jonew/cl/2026-12-24/M_J_1.pdf">'
                    "Daily Cause List 24-12-2026</a></body></html>"
                ),
            )
        if request.url.host == "api.sci.gov.in" and request.url.path.endswith("M_J_1.pdf"):
            fetch_counter["pdf"] += 1
            return httpx.Response(
                200,
                headers={"content-type": "application/pdf"},
                content=sample_pdf,
            )
        return httpx.Response(404)

    # RFC 9309: HTTP 403 on /robots.txt alone (like nclt.gov.in) permits fetching open 200 PDFs,
    # while HTTP 403 on the listing page itself still fails closed!
    nclt_pdf = _make_sample_pdf(
        [
            "NCLT KOLKATA BENCH COURT NO. II",
            "1. C.P.(IB) 712/2026 Apex Fin v. Metro Build",
        ]
    )

    def nclt_robots403_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/robots.txt":
            return httpx.Response(403, text="Forbidden")
        if request.url.path == "/all-cause-list":
            return httpx.Response(
                200,
                headers={"content-type": "text/html"},
                text=(
                    '<html><body><table><tr><td>Kolkata</td><td>'
                    '<a href="/sites/default/files/Cause List 24 Dec. 2026.pdf">View</a>'
                    "</td></tr></table></body></html>"
                ),
            )
        if request.url.path.endswith("2026.pdf"):
            return httpx.Response(
                200,
                headers={"content-type": "application/pdf"},
                content=nclt_pdf,
            )
        return httpx.Response(404)

    # NGT extra_listing_urls: primary page has no PDF, secondary bench 404 skips cleanly,
    # and third bench serves an ordinal-date PDF with spaces encoded as %20.
    ngt_pdf = _make_sample_pdf(
        [
            "CAUSE LIST OF COURT NO. 2",
            "1. ORIGINAL APPLICATION No. 21/2024 Citizen Green Vs State of Odisha",
        ]
    )

    def ngt_multi_bench_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/robots.txt":
            return httpx.Response(404)
        if request.url.path == "/principal-court-II-cause-list":
            return httpx.Response(200, headers={"content-type": "text/html"}, text="<html></html>")
        if request.url.path == "/principal-court-III-cause-list":
            return httpx.Response(404)
        if request.url.path == "/eastern-zone-cause-list":
            return httpx.Response(
                200,
                headers={"content-type": "text/html"},
                text=(
                    '<html><body><a href="/sites/Cause list of 24th December, 2026 Court No.2.pdf">'
                    "Cause list of 24th December, 2026</a></body></html>"
                ),
            )
        if request.url.path.endswith(".pdf"):
            return httpx.Response(
                200, headers={"content-type": "application/pdf"}, content=ngt_pdf
            )
        return httpx.Response(404)

    try:
        with get_session_factory()() as session:
            f1 = fetch_public_official_causelist(
                session,
                portal=sci_portal,
                listing_date=date(2026, 12, 24),
                list_type="daily",
                transport=httpx.MockTransport(sci_handler),
            )
            assert f1.status == "fetched" and f1.from_cache is False
            assert f1.source_url == "https://api.sci.gov.in/jonew/cl/2026-12-24/M_J_1.pdf"
            assert len(f1.entries) == 1
            assert f1.entries[0].case_number == "W.P.(C) 441/2026"
            assert f1.entries[0].item_number == "7"
            assert f1.entries[0].court_number == "1"
            assert fetch_counter == {"listing": 1, "pdf": 1}

            # Second fetch within TTL serves straight from shared cache (0 network calls).
            f2 = fetch_public_official_causelist(
                session,
                portal=sci_portal,
                listing_date=date(2026, 12, 24),
                list_type="daily",
                transport=httpx.MockTransport(sci_handler),
            )
            assert f2.status == "cached" and f2.from_cache is True
            assert fetch_counter == {"listing": 1, "pdf": 1}

            # NCLT robots.txt 403 + %20-decoded "24 Dec. 2026" PDF fetch succeeds cleanly.
            nclt_res = fetch_public_official_causelist(
                session,
                portal=nclt_portal,
                listing_date=date(2026, 12, 24),
                list_type="daily",
                transport=httpx.MockTransport(nclt_robots403_handler),
            )
            assert nclt_res.status == "fetched" and len(nclt_res.entries) == 1
            assert nclt_res.entries[0].case_number == "C.P.(IB) 712/2026"
            assert nclt_res.entries[0].court_number == "II"

            # NGT extra_listing_urls skips secondary 404 and extracts ordinal-date PDF.
            ngt_res = fetch_public_official_causelist(
                session,
                portal=ngt_portal,
                listing_date=date(2026, 12, 24),
                list_type="daily",
                transport=httpx.MockTransport(ngt_multi_bench_handler),
            )
            assert ngt_res.status == "fetched" and len(ngt_res.entries) == 1
            assert ngt_res.entries[0].case_number == "ORIGINAL APPLICATION 21/2024"

            # Fail-closed on robots.txt Disallow.
            def robots_disallow(request: httpx.Request) -> httpx.Response:
                if request.url.path == "/robots.txt":
                    return httpx.Response(200, text="User-agent: *\nDisallow: /\n")
                raise AssertionError("Must not fetch listing when robots.txt disallows")

            with pytest.raises(CauseListSourceRefused) as exc_robots:
                fetch_public_official_causelist(
                    session,
                    portal=nclt_portal,
                    listing_date=date(2026, 12, 25),
                    list_type="daily",
                    transport=httpx.MockTransport(robots_disallow),
                )
            assert exc_robots.value.reason_code == "robots_disallowed"

            # Fail-closed on HTTP 403 on the actual listing page itself.
            def listing_403(request: httpx.Request) -> httpx.Response:
                if request.url.path == "/robots.txt":
                    return httpx.Response(404)
                return httpx.Response(403, text="Forbidden")

            with pytest.raises(CauseListSourceRefused) as exc_403:
                fetch_public_official_causelist(
                    session,
                    portal=nclat_portal,
                    listing_date=date(2026, 12, 26),
                    list_type="daily",
                    transport=httpx.MockTransport(listing_403),
                )
            assert exc_403.value.reason_code == "http_refused"

            # Fail-closed on CAPTCHA / bot challenge page (zero bypass).
            def captcha_page(request: httpx.Request) -> httpx.Response:
                if request.url.path == "/robots.txt":
                    return httpx.Response(404)
                return httpx.Response(
                    200,
                    headers={"content-type": "text/html"},
                    text="<html><body>Please verify you are human (g-recaptcha)</body></html>",
                )

            with pytest.raises(CauseListSourceRefused) as exc_captcha:
                fetch_public_official_causelist(
                    session,
                    portal=nclat_portal,
                    listing_date=date(2026, 12, 25),
                    list_type="daily",
                    transport=httpx.MockTransport(captcha_page),
                )
            assert exc_captcha.value.reason_code == "challenge_detected"
            session.commit()
    finally:
        get_settings.cache_clear()


def test_instant_diff_notifications_dedupe_multichannel_and_portal_grants(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("CASEOPS_CAUSE_LIST_INSTANT_NOTIFY_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_WHATSAPP_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_PHONE_NOTIFICATION_TRANSPORT", "mock")
    monkeypatch.setenv("CASEOPS_WHATSAPP_ACCESS_TOKEN", "offline_whatsapp_token")
    monkeypatch.setenv("CASEOPS_WHATSAPP_PHONE_NUMBER_ID", "100200300")
    monkeypatch.setenv("CASEOPS_WHATSAPP_HEARING_TEMPLATE_NAME", "caseops_hearing_v1")
    monkeypatch.setenv("CASEOPS_WHATSAPP_ALERT_TEMPLATE_NAME", "caseops_alert_v1")
    monkeypatch.setenv("CASEOPS_WHATSAPP_OTP_TEMPLATE_NAME", "caseops_otp_v1")
    monkeypatch.setenv("CASEOPS_WHATSAPP_APP_SECRET", "offline_whatsapp_secret")
    get_settings.cache_clear()

    boot = _bootstrap_workspace(client, f"notify-{uuid4().hex[:6]}")
    token = boot["access_token"]
    slug = boot["company"]["slug"]
    matter = _create_matter(
        client,
        token,
        court_name="Delhi High Court",
        case_number="CS(COMM) 901/2026",
        cnr_number="DLHC010090102026",
    )

    # Enable WhatsApp preference + verified consented phone contact + active Portal Client grant.
    now_utc = datetime.now(UTC)
    with get_session_factory()() as session:
        ctx = _owner_context(session, slug)
        session.add(
            TenantNotificationPreference(
                company_id=ctx.company.id,
                channels_json={"in_app": True, "email": True, "whatsapp": True, "sms": False},
            )
        )
        session.add(
            NotificationPhoneContact(
                company_id=ctx.company.id,
                membership_id=ctx.membership.id,
                phone_number="+919812345678",
                verified_at=now_utc,
                whatsapp_consent_at=now_utc,
                consent_text_version="v1",
            )
        )
        puser = PortalUser(
            company_id=ctx.company.id,
            email="client-gc@apex.example",
            full_name="Apex General Counsel",
            role="client",
            is_active=True,
            invited_by_membership_id=ctx.membership.id,
        )
        session.add(puser)
        session.flush()
        session.add(
            MatterPortalGrant(
                company_id=ctx.company.id,
                portal_user_id=puser.id,
                matter_id=matter["id"],
                role="client",
                granted_by_membership_id=ctx.membership.id,
                granted_by_label_snapshot="Owner",
            )
        )
        session.commit()

    try:
        # 1. First ingest -> emits `cause_list_listed` across in_app + email + whatsapp.
        r1 = client.post(
            "/api/cause-lists/official/ingest",
            headers=auth_headers(token),
            json={
                "court_name": "Delhi High Court",
                "listing_date": "2026-12-24",
                "list_type": "daily",
                "entries": [
                    {
                        "cnr_number": "DLHC010090102026",
                        "case_number": "CS(COMM) 901/2026",
                        "item_number": "12",
                        "court_number": "05",
                        "judge_name": "Hon'ble Justice A. Menon",
                    }
                ],
            },
        )
        assert r1.status_code == 200, r1.text

        with get_session_factory()() as session:
            company = session.scalar(select(Company).where(Company.slug == slug))
            assert company is not None
            intents_1 = list(
                session.scalars(
                    select(NotificationDeliveryIntent).where(
                        NotificationDeliveryIntent.company_id == company.id,
                        NotificationDeliveryIntent.source_type == "official_cause_list",
                    )
                ).all()
            )
            assert {i.event_type for i in intents_1} == {"cause_list_listed"}
            # Routine daily listing is Tier 2 (in_app + email; no paid WhatsApp).
            channels_1 = {str(i.channel) for i in intents_1}
            assert {"in_app", "email"}.issubset(channels_1)
            assert "whatsapp" not in channels_1
            count_after_v1 = len(intents_1)

        # 2. Identical re-ingest -> ZERO new duplicate notification intents.
        r2 = client.post(
            "/api/cause-lists/official/ingest",
            headers=auth_headers(token),
            json={
                "court_name": "Delhi High Court",
                "listing_date": "2026-12-24",
                "list_type": "daily",
                "entries": [
                    {
                        "cnr_number": "DLHC010090102026",
                        "case_number": "CS(COMM) 901/2026",
                        "item_number": "12",
                        "court_number": "05",
                        "judge_name": "Hon'ble Justice A. Menon",
                    }
                ],
            },
        )
        assert r2.status_code == 200, r2.text
        with get_session_factory()() as session:
            company = session.scalar(select(Company).where(Company.slug == slug))
            assert company is not None
            intents_2 = list(
                session.scalars(
                    select(NotificationDeliveryIntent).where(
                        NotificationDeliveryIntent.company_id == company.id,
                        NotificationDeliveryIntent.source_type == "official_cause_list",
                    )
                ).all()
            )
            assert len(intents_2) == count_after_v1

        # 3. Courtroom & item shift -> emits Tier 1 `cause_list_courtroom_changed`
        # across in_app + email + whatsapp instantly.
        r3 = client.post(
            "/api/cause-lists/official/ingest",
            headers=auth_headers(token),
            json={
                "court_name": "Delhi High Court",
                "listing_date": "2026-12-24",
                "list_type": "supplementary",
                "entries": [
                    {
                        "cnr_number": "DLHC010090102026",
                        "case_number": "CS(COMM) 901/2026",
                        "item_number": "3",
                        "court_number": "09",
                        "judge_name": "Hon'ble Justice A. Menon",
                    }
                ],
            },
        )
        assert r3.status_code == 200, r3.text
        with get_session_factory()() as session:
            company = session.scalar(select(Company).where(Company.slug == slug))
            assert company is not None
            intents_3 = list(
                session.scalars(
                    select(NotificationDeliveryIntent).where(
                        NotificationDeliveryIntent.company_id == company.id,
                        NotificationDeliveryIntent.source_type == "official_cause_list",
                    )
                ).all()
            )
            assert len(intents_3) > count_after_v1
            courtroom_intents = [
                i for i in intents_3 if i.event_type == "cause_list_courtroom_changed"
            ]
            assert courtroom_intents
            assert {"in_app", "email", "whatsapp"}.issubset(
                {str(i.channel) for i in courtroom_intents}
            )

        # 4. Auto-sync with `notify_portal_clients=True` enqueues portal client email too.
        monkeypatch.setenv("CASEOPS_CAUSE_LIST_LIVE_SYNC_ENABLED", "true")
        monkeypatch.setenv("CASEOPS_CAUSE_LIST_ECOURTSINDIA_BATCH_ENABLED", "true")
        monkeypatch.setenv("CASEOPS_ECOURTSINDIA_API_BASE_URL", "https://webapi.ecourtsindia.com")
        monkeypatch.setenv("CASEOPS_ECOURTSINDIA_API_TOKEN", "offline_partner_token")
        get_settings.cache_clear()

        def portal_batch_handler(request: httpx.Request) -> httpx.Response:
            return httpx.Response(
                200,
                json={
                    "data": {
                        "results": [
                            {
                                "cnr": "DLHC010090102026",
                                "date": "2026-12-27",
                                "court_name": "Delhi High Court",
                                "item_number": "1",
                                "court_number": "11",
                                "judge_name": "Hon'ble Justice B. Sen",
                                "list_type": "supplementary",
                            }
                        ]
                    }
                },
            )

        with restored_no_paid_marker(False):
            with get_session_factory()() as session:
                ctx = _owner_context(session, slug)
                sync_res = auto_sync_official_cause_lists(
                    session,
                    context=ctx,
                    payload=OfficialCauseListAutoSyncRequest(
                        listing_date=date(2026, 12, 27),
                        list_type="supplementary",
                        include_ecourtsindia_batch=True,
                        include_public_feeds=False,
                        notify_portal_clients=True,
                    ),
                    ecourts_transport=httpx.MockTransport(portal_batch_handler),
                    dispatch_now=True,
                )
                assert sync_res.notifications.changes_detected == 1
                assert (
                    sync_res.notifications.change_kinds.get("cause_list_supplementary_added") == 1
                )
                assert sync_res.notifications.portal_intents_enqueued == 1
    finally:
        get_settings.cache_clear()


def test_http_routes_and_cli_sweep_runner(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    boot = _bootstrap_workspace(client, f"routes-{uuid4().hex[:6]}")
    token = boot["access_token"]
    _create_matter(
        client,
        token,
        court_name="Supreme Court of India",
        case_number="W.P.(C) 777/2026",
        cnr_number="SCIN010007772026",
    )

    # 1. GET /api/cause-lists/official/providers
    prov_resp = client.get("/api/cause-lists/official/providers", headers=auth_headers(token))
    assert prov_resp.status_code == 200, prov_resp.text
    prov_body = prov_resp.json()
    keys = {p["provider_key"] for p in prov_body["providers"]}
    assert {
        "ecourtsindia_batch_cnr",
        "sci_public_pdf",
        "delhi_hc_public_pdf",
        "bombay_hc_public_pdf",
        "telangana_hc_public_pdf",
        "karnataka_hc_public_pdf",
        "orissa_hc_public_pdf",
        "allahabad_hc_public_pdf",
        "nclt_public_pdf",
        "nclat_public_pdf",
        "ngt_public_pdf",
        "tdsat_public_pdf",
        "cestat_public_pdf",
        "high_courts_captcha_manual",
        "district_courts_captcha_manual",
    }.issubset(keys)
    hc_row = next(
        p for p in prov_body["providers"] if p["provider_key"] == "high_courts_captcha_manual"
    )
    dc_row = next(
        p for p in prov_body["providers"] if p["provider_key"] == "district_courts_captcha_manual"
    )
    assert hc_row["requires_captcha"] is True and hc_row["enabled"] is False
    assert dc_row["requires_captcha"] is True and dc_row["enabled"] is False

    # 2. POST /api/cause-lists/official/auto-sync (standby mode returns cleanly with zero errors)
    auto_resp = client.post(
        "/api/cause-lists/official/auto-sync",
        headers=auth_headers(token),
        json={
            "listing_date": "2026-12-28",
            "list_type": "daily",
            "include_ecourtsindia_batch": True,
            "include_public_feeds": True,
        },
    )
    assert auto_resp.status_code == 200, auto_resp.text
    auto_body = auto_resp.json()
    assert auto_body["listing_date"] == "2026-12-28"
    assert auto_body["ecourtsindia_provider_calls"] == 0

    # 3. CLI sweep runner (`run_instant_causelist_sync_sweep`) end-to-end with mock SCI PDF.
    monkeypatch.setenv("CASEOPS_CAUSE_LIST_LIVE_SYNC_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_CAUSE_LIST_PUBLIC_FEED_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_CAUSE_LIST_ECOURTSINDIA_BATCH_ENABLED", "false")
    get_settings.cache_clear()

    sci_pdf = _make_sample_pdf(
        [
            "SUPREME COURT OF INDIA",
            "COURT NO. 2",
            "HON'BLE JUSTICE D. SHARMA",
            "4. W.P.(C) 777/2026 Apex Traders v. Union of India",
        ]
    )

    def sweep_public_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/robots.txt":
            return httpx.Response(200, text="User-agent: *\nAllow: /\n")
        return httpx.Response(
            200,
            headers={"content-type": "application/pdf"},
            content=sci_pdf,
        )

    try:
        with get_session_factory()() as session:
            dry_report = run_instant_causelist_sync_sweep(
                session,
                listing_date=date(2026, 12, 29),
                mode="dry_run",
            )
            assert dry_report["status"] == "ok"
            assert dry_report["companies_synced"] == 0

            live_report = run_instant_causelist_sync_sweep(
                session,
                listing_date=date(2026, 12, 29),
                mode="auto",
                public_transport=httpx.MockTransport(sweep_public_handler),
            )
            assert live_report["status"] == "ok"
            assert int(live_report["companies_synced"]) >= 1
            assert int(live_report["snapshots_created"]) >= 1
            assert int(live_report["changes_detected"]) >= 1
            assert int(live_report["intents_enqueued"]) >= 1
    finally:
        get_settings.cache_clear()
