"""Track 4 regression tests: Direct-First / Optional-Vendor-Fallback Routing.

Verifies all three zero-vendor-spend routing paths:
1. Official Cause-List auto-sync runs CaseOps's direct official court crawlers FIRST
   and skips paid eCourtsIndia batch calls for all CNRs covered by direct portals,
   sending ONLY uncovered CNRs (e.g. District/Taluka courts) to optional paid fallback.
2. Matter eCourts lookup checks local TrackedCase -> workspace OfficialCauseListEntry
   -> free public AuthorityDocument judicial corpus BEFORE calling optional eCourtsIndia.
3. All-India IP Live Search defaults to `routing_mode="direct_first"`, checking free
   official IP India feeds + EPO OPS first and skipping paid IndiaCos whenever direct
   official sources already returned hits, while falling back to IndiaCos on a direct miss.
"""

from __future__ import annotations

import json
from datetime import UTC, date, datetime
from hashlib import sha256
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient
from fpdf import FPDF
from sqlalchemy import select

from caseops_api.core.automated_test_context import restored_no_paid_marker
from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    AuthorityDocument,
    AuthorityDocumentType,
    Company,
    CompanyMembership,
    IpPublicJournalDocument,
    IpPublicJournalNotice,
    OfficialCauseListEntry,
    OfficialCauseListSnapshot,
)
from caseops_api.db.session import get_session_factory
from caseops_api.schemas.case_tracking import MatterEcourtsLookupRequest
from caseops_api.schemas.cause_lists import OfficialCauseListAutoSyncRequest
from caseops_api.schemas.ip_registry import IpLiveRegistrySearchRequest
from caseops_api.services.all_india_ip_registry import live_search_all_india_ip_registry
from caseops_api.services.case_tracking import lookup_matter_details_from_ecourts
from caseops_api.services.epo_ops_patent_provider import clear_epo_ops_token_cache
from caseops_api.services.ip_india_official_registers import WELL_KNOWN_TM_SOURCE_KEY
from caseops_api.services.official_cause_lists import auto_sync_official_cause_lists
from caseops_api.services.session_context import SessionContext
from tests.test_auth_company import auth_headers


def _bootstrap_workspace(client: TestClient, tag: str) -> dict:
    resp = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": f"DirectFirst {tag}",
            "company_slug": f"df-{tag}",
            "company_type": "law_firm",
            "owner_full_name": f"Owner {tag}",
            "owner_email": f"owner-{tag}@directfirst.example",
            "owner_password": "DirectFirstPassword123!",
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
    return SessionContext(
        user=membership.user,
        company=company,
        membership=membership,
    )


def _create_matter(client: TestClient, token: str, **overrides: object) -> dict:
    payload: dict[str, object] = {
        "matter_code": f"DF-{uuid4().hex[:6].upper()}",
        "title": "Citizen Forum v. Union of India",
        "matter_type": "litigation",
        "forum_level": "supreme_court",
        "court_name": "Supreme Court of India",
        "case_number": "W.P.(C) 441/2026",
        "cnr_number": "SCIN010004412026",
        "client_name": "Citizen Forum",
        "opposing_party": "Union of India",
        "practice_area": "Constitutional Law",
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
    return bytes(pdf.output())


def test_causelist_auto_sync_direct_first_skips_covered_and_falls_back_for_district(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tag = uuid4().hex[:6]
    boot = _bootstrap_workspace(client, f"cl-{tag}")
    slug = boot["company"]["slug"]
    token = boot["access_token"]

    _create_matter(
        client,
        token,
        court_name="Supreme Court of India",
        forum_level="supreme_court",
        case_number="W.P.(C) 441/2026",
        cnr_number="SCIN010004412026",
    )

    monkeypatch.setenv("CASEOPS_CAUSE_LIST_LIVE_SYNC_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_CAUSE_LIST_ECOURTSINDIA_BATCH_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_ECOURTSINDIA_API_TOKEN", "offline_test_ecourts_key")
    monkeypatch.setenv("CASEOPS_ECOURTSINDIA_API_BASE_URL", "https://apis.akshit.net")
    get_settings.cache_clear()

    sci_pdf = _make_sample_pdf(
        [
            "SUPREME COURT OF INDIA - DAILY CAUSE LIST 24-12-2026",
            "COURT NO. 1",
            "HON'BLE THE CHIEF JUSTICE",
            "7. W.P.(C) 441/2026 Citizen Forum v. Union of India",
        ]
    )

    def public_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/robots.txt":
            return httpx.Response(200, text="User-agent: *\nAllow: /\n")
        if request.url.path == "/cause-list/":
            return httpx.Response(
                200,
                headers={"content-type": "text/html"},
                text=(
                    '<html><body><a href="https://api.sci.gov.in/jonew/cl/2026-12-24/M_J_1.pdf">'
                    "Daily Cause List 24-12-2026</a></body></html>"
                ),
            )
        if request.url.host == "api.sci.gov.in" and request.url.path.endswith("M_J_1.pdf"):
            return httpx.Response(
                200,
                headers={"content-type": "application/pdf"},
                content=sci_pdf,
            )
        return httpx.Response(404)

    batch_cnrs_seen: list[list[str]] = []

    def ecourts_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/available-dates"):
            return httpx.Response(200, json={"dates": ["2026-12-24"]})
        if request.url.path.endswith("/cnr/batch"):
            body = json.loads(request.content.decode("utf-8"))
            cnrs = list(body.get("cnrs") or [])
            batch_cnrs_seen.append(cnrs)
            return httpx.Response(
                200,
                json={
                    "results": [
                        {
                            "cnr": "DLCT010099992026",
                            "court_name": "Tis Hazari District Court",
                            "list_type": "daily",
                            "case_number": "CS 999/2026",
                            "case_title": "District Plaintiff v. District Defendant",
                            "item_number": "12",
                            "court_number": "4",
                            "judge_name": "Sh. Rajesh Sharma, DJ",
                        }
                    ]
                },
            )
        return httpx.Response(404)

    try:
        with restored_no_paid_marker(False):
            # 1. Only a Supreme Court matter exists -> direct official crawler covers it completely;
            #    paid eCourtsIndia batch must NOT be called at all!
            with get_session_factory()() as session:
                ctx = _owner_context(session, slug)
                res1 = auto_sync_official_cause_lists(
                    session,
                    context=ctx,
                    payload=OfficialCauseListAutoSyncRequest(
                        listing_date=date(2026, 12, 24),
                        include_public_feeds=True,
                        include_ecourtsindia_batch=True,
                    ),
                    ecourts_transport=httpx.MockTransport(ecourts_handler),
                    public_transport=httpx.MockTransport(public_handler),
                )
                session.commit()
                assert res1.direct_official_covered_cnrs == 1
                assert res1.ecourtsindia_cnrs_checked == 0
                assert res1.ecourtsindia_provider_calls == 0
                assert res1.ecourtsindia_skipped_reason == "covered_by_direct_official_feeds"
                assert batch_cnrs_seen == []
                assert "sci_public_pdf" in res1.public_feeds_checked

            # 2. Add a District Court matter -> SCI CNR stays covered directly, ONLY the District
            #    Court CNR is forwarded to optional paid eCourtsIndia batch fallback!
            _create_matter(
                client,
                token,
                title="District Plaintiff v. District Defendant",
                forum_level="lower_court",
                court_name="Tis Hazari District Court",
                case_number="CS 999/2026",
                cnr_number="DLCT010099992026",
            )
            with get_session_factory()() as session:
                ctx = _owner_context(session, slug)
                res2 = auto_sync_official_cause_lists(
                    session,
                    context=ctx,
                    payload=OfficialCauseListAutoSyncRequest(
                        listing_date=date(2026, 12, 24),
                        include_public_feeds=True,
                        include_ecourtsindia_batch=True,
                    ),
                    ecourts_transport=httpx.MockTransport(ecourts_handler),
                    public_transport=httpx.MockTransport(public_handler),
                )
                session.commit()
                assert res2.direct_official_covered_cnrs == 1
                assert res2.ecourtsindia_cnrs_checked == 1
                assert batch_cnrs_seen == [["DLCT010099992026"]]
    finally:
        get_settings.cache_clear()


def test_matter_ecourts_lookup_direct_first_uses_causelist_and_corpus_before_vendor(
    client: TestClient,
) -> None:
    tag = uuid4().hex[:6]
    boot = _bootstrap_workspace(client, f"lk-{tag}")
    slug = boot["company"]["slug"]
    now_utc = datetime.now(UTC)

    from caseops_api.services.case_tracking_providers import ProviderCaseSnapshot

    class _CountingVendorProvider:
        provider_key = "ecourtsindia"

        def __init__(self) -> None:
            self.calls = 0

        def get_case_by_cnr(self, *, cnr: str) -> ProviderCaseSnapshot:
            self.calls += 1
            return ProviderCaseSnapshot(
                provider="ecourtsindia",
                cnr_number=cnr,
                case_number="CS 777/2026",
                court_code="DLCT01",
                court_name="Tis Hazari District Court",
                case_title="Vendor Fallback Party v. State",
                party_names=["Vendor Fallback Party", "State"],
                next_hearing_on=date(2026, 12, 30),
                metadata={"judge_name": "Ms. Sunita Rao, DJ"},
            )

        def search_cases(self, *, query):
            return [self.get_case_by_cnr(cnr=query.cnr_number or "DLCT010077772026")]

    with get_session_factory()() as session:
        ctx = _owner_context(session, slug)

        # Seed a synced workspace official cause-list snapshot + split case_type/number/year entry
        snap = OfficialCauseListSnapshot(
            company_id=ctx.company.id,
            court_name="High Court of Delhi",
            normalized_court_name="high court of delhi",
            listing_date=date(2026, 12, 24),
            list_type="daily",
            source_name="High Court of Delhi Official Cause List",
            source_url="https://delhihighcourt.nic.in/files/2026-12/cause-list/sample.pdf",
            retrieved_at=now_utc,
            created_at=now_utc,
        )
        session.add(snap)
        session.flush()
        session.add(
            OfficialCauseListEntry(
                company_id=ctx.company.id,
                snapshot_id=snap.id,
                listing_date=date(2026, 12, 24),
                cnr_number="DLHC010088422026",
                case_type="WP(C)",
                case_number="8842",
                case_year=2026,
                case_title="SolarGrid India Pvt Ltd v. Union of India",
                item_number="19",
                court_number="Court No. 5",
                judge_name="Hon'ble Justice Vimal Kumar",
                match_status="no_match",
                created_at=now_utc,
                updated_at=now_utc,
            )
        )

        # Seed a free public judicial corpus judgment (AWS Open Data S3)
        session.add(
            AuthorityDocument(
                source="aws-open-data-hc",
                adapter_name="aws_s3_hc",
                court_name="High Court of Bombay",
                forum_level="high_court",
                document_type=AuthorityDocumentType.JUDGMENT,
                title="Zenith Maritime Ltd v. Port Trust of Mumbai",
                case_reference="CS(COMM) 445/2025",
                case_number="CS(COMM) 445/2025",
                neutral_citation="2025 BHC 445",
                bench_name="Justice R.I. Chagla",
                parties_json=json.dumps(["Zenith Maritime Ltd", "Port Trust of Mumbai"]),
                document_text="Commercial admiralty judgment on berth charges.",
                summary="Admiralty commercial judgment.",
                canonical_key=f"aws-bhc-445-{tag}",
                source_reference="https://indian-high-court-judgments.s3.amazonaws.com/sample.pdf",
            )
        )
        session.commit()

        vendor = _CountingVendorProvider()
        with restored_no_paid_marker(False):
            # 1. Case number hit in synced official cause list -> 0 paid vendor calls!
            hit_cl = lookup_matter_details_from_ecourts(
                session,
                context=ctx,
                payload=MatterEcourtsLookupRequest(case_number="WP(C) 8842/2026"),
                provider=vendor,  # type: ignore[arg-type]
                allow_live_provider=True,
                allow_authority_catalog=True,
            )
            assert hit_cl.found is True
            assert hit_cl.source == "official_cause_list"
            assert hit_cl.provider_status == "skipped_direct_first"
            assert hit_cl.court_name == "High Court of Delhi"
            assert hit_cl.item_number == "19"
            assert hit_cl.next_hearing_on == date(2026, 12, 24)
            assert hit_cl.cnr_number == "DLHC010088422026"
            assert vendor.calls == 0

            # 2. Free public judicial corpus hit -> 0 paid vendor calls!
            hit_auth = lookup_matter_details_from_ecourts(
                session,
                context=ctx,
                payload=MatterEcourtsLookupRequest(case_number="CS(COMM) 445/2025"),
                provider=vendor,  # type: ignore[arg-type]
                allow_live_provider=True,
                allow_authority_catalog=True,
            )
            assert hit_auth.found is True
            assert hit_auth.source == "authority_catalog"
            assert hit_auth.provider_status == "skipped_direct_first"
            assert hit_auth.court_name == "High Court of Bombay"
            assert vendor.calls == 0

            # 3. Direct miss -> falls back cleanly to optional paid eCourts provider!
            hit_vendor = lookup_matter_details_from_ecourts(
                session,
                context=ctx,
                payload=MatterEcourtsLookupRequest(cnr_number="DLCT010077772026"),
                provider=vendor,  # type: ignore[arg-type]
                allow_live_provider=True,
                allow_authority_catalog=True,
            )
            assert hit_vendor.found is True
            assert hit_vendor.source == "ecourts_provider"
            assert hit_vendor.provider_status == "ok"
            assert vendor.calls == 1


def test_all_india_ip_live_search_direct_first_skips_indiacos_and_falls_back_on_miss(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tag = uuid4().hex[:6]
    boot = _bootstrap_workspace(client, f"ip-{tag}")
    slug = boot["company"]["slug"]
    token = boot["access_token"]
    now_utc = datetime.now(UTC)

    with get_session_factory()() as session:
        wk_doc = IpPublicJournalDocument(
            source_key=WELL_KNOWN_TM_SOURCE_KEY,
            journal_number=f"WK-{tag}",
            journal_date=date(2026, 12, 24),
            file_name=f"well-known-{tag}.pdf",
            source_url="https://ipindia.gov.in/storage/uploads/docs-operator/well_known.pdf",
            status="parsed",
            content_sha256=sha256(f"wk-direct-first-{tag}".encode()).hexdigest(),
            discovered_at=now_utc,
            retrieved_at=now_utc,
            updated_at=now_utc,
        )
        session.add(wk_doc)
        session.flush()
        session.add(
            IpPublicJournalNotice(
                document_id=wk_doc.id,
                notice_index=1,
                notice_kind="other_notice",
                status="parsed",
                page_start=1,
                page_end=1,
                application_number="WK-DF-101",
                application_key="WKDF101",
                title="INFOSYS DIRECTFIRST",
                party_names_json=["Infosys Limited"],
                search_text="infosys directfirst infosys limited well known",
                text_sha256=sha256(f"wk-notice-{tag}".encode()).hexdigest(),
                created_at=now_utc,
            )
        )
        session.commit()

    clear_epo_ops_token_cache()
    monkeypatch.setenv("CASEOPS_INDIACOS_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_INDIACOS_API_KEY", "offline_indiacos_credential")
    monkeypatch.setenv("CASEOPS_EPO_OPS_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_EPO_OPS_CONSUMER_KEY", "offline_epo_consumer")
    monkeypatch.setenv("CASEOPS_EPO_OPS_CONSUMER_SECRET", "offline_epo_secret")
    get_settings.cache_clear()

    ic_calls = {"count": 0}
    epo_calls = {"count": 0}

    def ic_mock(request: httpx.Request) -> httpx.Response:
        ic_calls["count"] += 1
        return httpx.Response(
            200,
            json={
                "results": [
                    {
                        "application_number": "9988776",
                        "title": "OBSCURE VENDOR FALLBACK MARK",
                        "applicant": "Fallback Applicant Pvt Ltd",
                        "status": "Registered",
                    }
                ]
            },
        )

    epo_biblio_xml = b"""<?xml version="1.0" encoding="UTF-8"?>
    <ops:world-patent-data xmlns:ops="http://ops.epo.org" xmlns="http://www.epo.org/exchange">
      <exchange-documents>
        <exchange-document country="IN" doc-number="202411005555" kind="A">
          <bibliographic-data>
            <invention-title lang="en">DIRECT FIRST SOLAR MICROGRID</invention-title>
          </bibliographic-data>
        </exchange-document>
      </exchange-documents>
    </ops:world-patent-data>
    """

    def epo_mock(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/auth/accesstoken"):
            return httpx.Response(200, json={"access_token": "offline_bearer", "expires_in": 1200})
        epo_calls["count"] += 1
        return httpx.Response(200, content=epo_biblio_xml)

    try:
        with restored_no_paid_marker(False):
            with get_session_factory()() as session:
                ctx = _owner_context(session, slug)

                # 1. Direct official Well-Known TM hit -> 0 paid IndiaCos calls!
                direct_tm = live_search_all_india_ip_registry(
                    session,
                    context=ctx,
                    payload=IpLiveRegistrySearchRequest(
                        asset_type="trademark",
                        query="INFOSYS DIRECTFIRST",
                        include_journal_archive=True,
                        include_indiacos=True,
                    ),
                    indiacos_transport=httpx.MockTransport(ic_mock),
                )
                assert direct_tm.routing_mode == "direct_first"
                assert direct_tm.vendor_fallback_used is False
                assert direct_tm.indiacos_provider_calls == 0
                assert ic_calls["count"] == 0
                assert (
                    direct_tm.sources_skipped.get("indiacos_api")
                    == "satisfied_by_direct_official_sources"
                )
                assert any(r.title == "INFOSYS DIRECTFIRST" for r in direct_tm.results)

                # 2. Direct official patent hit via free EPO OPS -> 0 paid IndiaCos calls!
                direct_pat = live_search_all_india_ip_registry(
                    session,
                    context=ctx,
                    payload=IpLiveRegistrySearchRequest(
                        asset_type="patent",
                        query="DIRECT FIRST SOLAR MICROGRID",
                        include_journal_archive=True,
                        include_indiacos=True,
                        include_epo_ops=True,
                    ),
                    indiacos_transport=httpx.MockTransport(ic_mock),
                    epo_transport=httpx.MockTransport(epo_mock),
                )
                assert direct_pat.vendor_fallback_used is False
                assert epo_calls["count"] >= 1
                assert ic_calls["count"] == 0
                assert (
                    direct_pat.sources_skipped.get("indiacos_api")
                    == "satisfied_by_direct_official_sources"
                )
                assert any(r.source_kind == "epo_ops" for r in direct_pat.results)

                # 3. Direct miss on trademark -> falls back cleanly to optional paid IndiaCos!
                fallback_tm = live_search_all_india_ip_registry(
                    session,
                    context=ctx,
                    payload=IpLiveRegistrySearchRequest(
                        asset_type="trademark",
                        query=f"NONEXISTENT_DIRECT_MISS_{tag}",
                        include_journal_archive=True,
                        include_indiacos=True,
                    ),
                    indiacos_transport=httpx.MockTransport(ic_mock),
                )
                assert fallback_tm.routing_mode == "direct_first"
                assert fallback_tm.vendor_fallback_used is True
                assert ic_calls["count"] == 1
                assert "indiacos_api" in fallback_tm.sources_consulted
                assert any(r.source_kind == "indiacos_api" for r in fallback_tm.results)

        # 4. HTTP route returns routing_mode + vendor_fallback_used cleanly.
        http_resp = client.post(
            "/api/ip/registry/live-search",
            headers=auth_headers(token),
            json={
                "asset_type": "trademark",
                "query": "INFOSYS DIRECTFIRST",
                "routing_mode": "direct_first",
                "include_journal_archive": True,
                "include_indiacos": True,
            },
        )
        assert http_resp.status_code == 200, http_resp.text
        body = http_resp.json()
        assert body["routing_mode"] == "direct_first"
        assert body["vendor_fallback_used"] is False
        assert body["sources_skipped"]["indiacos_api"] == "satisfied_by_direct_official_sources"
    finally:
        clear_epo_ops_token_cache()
        get_settings.cache_clear()
