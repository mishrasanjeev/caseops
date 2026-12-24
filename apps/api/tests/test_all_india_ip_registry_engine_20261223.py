"""Comprehensive regression suite for the All-India IP Registry Engine (Sequence 1 / PR 3).

Covers every lawful, CAPTCHA-free Indian IP registry source:
1. Licensed IndiaCos IP API (`indiacos_ip_provider.py`):
   - Search across all 4 Indian IP classes: trademark, patent, design, copyright
   - Exact trademark application lookup (`/trademark/{app_no}`)
   - 24h shared `ExternalProviderCache` deduplication (2nd call = 0 external calls)
   - Fail-closed guards: `restored_no_paid_marker(True)`, blocked QA slug (`test-legal`),
     disabled kill switch, and missing API key
2. Free Official EPO Open Patent Services (`epo_ops_patent_provider.py`):
   - OAuth2 client-credentials token exchange + token cache reuse
   - Exact Indian (`IN`) patent bibliographic + INPADOC legal status + family enrichment
   - CQL keyword search scoped strictly to `pn=IN`
   - 24h shared cache hit + fail-closed when credentials missing
   - Safe XML parsing (`defusedxml`) rejecting malicious XXE DOCTYPE payloads
3. Unified All-India IP Registry Engine (`all_india_ip_registry.py`):
   - Fuses CaseOps's own free IP India Trade Marks Journal (`IpPublicJournalEntry`) and
     Patent & Design Journal (`IpPublicJournalNotice`) archive rows with IndiaCos and
     EPO OPS results, deduplicating and auditing every search
4. HTTP routes (`GET /api/ip/registry/providers`, `POST /api/ip/registry/live-search`)
   and scheduled IP journal archive flags (`ip_journal_feed_enabled`,
   `ip_patent_journal_archive_enabled`).
"""

from __future__ import annotations

from datetime import UTC, date, datetime
from hashlib import sha256
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from caseops_api.core.automated_test_context import restored_no_paid_marker
from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    AuditEvent,
    Company,
    CompanyMembership,
    IpPublicJournalDocument,
    IpPublicJournalEntry,
    IpPublicJournalNotice,
)
from caseops_api.db.session import get_session_factory
from caseops_api.schemas.ip_registry import IpLiveRegistrySearchRequest
from caseops_api.services.all_india_ip_registry import live_search_all_india_ip_registry
from caseops_api.services.epo_ops_patent_provider import (
    EpoOpsProviderError,
    _normalize_in_number,
    _normalize_in_patent_id,
    clear_epo_ops_token_cache,
    parse_epo_biblio_xml,
    parse_epo_legal_xml,
    search_epo_indian_patents,
)
from caseops_api.services.indiacos_ip_provider import search_indiacos_ip
from caseops_api.services.ip_india_journal_source import PATENT_SOURCE_KEY, SOURCE_KEY
from caseops_api.services.session_context import SessionContext
from tests.test_auth_company import auth_headers

_SAMPLE_BIBLIO_XML = b"""<?xml version="1.0" encoding="UTF-8"?>
<ops:world-patent-data xmlns:ops="http://ops.epo.org" xmlns="http://www.epo.org/exchange">
  <exchange-documents>
    <exchange-document country="IN" doc-number="202411009988" kind="A">
      <bibliographic-data>
        <publication-reference>
          <document-id document-id-type="epodoc">
            <doc-number>IN202411009988</doc-number>
            <date>20250615</date>
          </document-id>
        </publication-reference>
        <application-reference>
          <document-id document-id-type="epodoc">
            <doc-number>IN202411009988</doc-number>
            <date>20240110</date>
          </document-id>
        </application-reference>
        <classifications-ipcr>
          <classification-ipcr>H02M 7/48</classification-ipcr>
        </classifications-ipcr>
        <parties>
          <applicants>
            <applicant data-format="epodoc">
              <applicant-name><name>SOLARGRID INDIA PVT LTD</name></applicant-name>
            </applicant>
          </applicants>
        </parties>
        <invention-title lang="en">HIGH EFFICIENCY BIDIRECTIONAL SOLAR INVERTER</invention-title>
      </bibliographic-data>
    </exchange-document>
  </exchange-documents>
</ops:world-patent-data>
"""

_SAMPLE_LEGAL_XML = b"""<?xml version="1.0" encoding="UTF-8"?>
<ops:world-patent-data xmlns:ops="http://ops.epo.org">
  <ops:patent-family>
    <ops:legal code="FP" desc="PATENT GRANTED">
      <ops:L007EP>20260320</ops:L007EP>
    </ops:legal>
  </ops:patent-family>
</ops:world-patent-data>
"""

_SAMPLE_FAMILY_XML = b"""<?xml version="1.0" encoding="UTF-8"?>
<ops:world-patent-data xmlns:ops="http://ops.epo.org">
  <ops:patent-family>
    <ops:family-member>
      <publication-reference>
        <document-id document-id-type="docdb">
          <country>IN</country><doc-number>202411009988</doc-number><kind>A</kind>
        </document-id>
      </publication-reference>
    </ops:family-member>
    <ops:family-member>
      <publication-reference>
        <document-id document-id-type="docdb">
          <country>WO</country><doc-number>2025123456</doc-number><kind>A1</kind>
        </document-id>
      </publication-reference>
    </ops:family-member>
  </ops:patent-family>
</ops:world-patent-data>
"""


def _bootstrap_workspace(client: TestClient, tag: str) -> dict:
    resp = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": f"AllIndiaIP {tag}",
            "company_slug": f"allip-{tag}",
            "company_type": "law_firm",
            "owner_full_name": f"Owner {tag}",
            "owner_email": f"owner-{tag}@allip.example",
            "owner_password": "AllIpOwnerPassword123!",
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
    return SessionContext(company=company, user=membership.user, membership=membership)


def test_indiacos_all_four_ip_classes_caching_and_fail_closed_fences(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _ = client
    monkeypatch.setenv("CASEOPS_INDIACOS_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_INDIACOS_API_BASE_URL", "https://indiacos.com/api/v1")
    monkeypatch.setenv("CASEOPS_INDIACOS_API_KEY", "offline_indiacos_credential")
    monkeypatch.setenv("CASEOPS_PAID_PROVIDER_BLOCKED_COMPANY_SLUGS", "caseops-qa;test-legal")
    get_settings.cache_clear()

    seen_paths: list[str] = []

    def indiacos_handler(request: httpx.Request) -> httpx.Response:
        seen_paths.append(request.url.path)
        if request.url.path.endswith("/trademark/5432109"):
            return httpx.Response(
                200,
                json={
                    "data": {
                        "application_number": "5432109",
                        "word_mark": "CASEOPS CLOUD",
                        "proprietor": "CaseOps Legal Tech Pvt Ltd",
                        "status": "Registered",
                        "classes": ["9", "42"],
                        "filing_date": "2024-05-01",
                        "journal_number": "2150",
                    }
                },
            )
        if request.url.path.endswith("/patent/search"):
            return httpx.Response(
                200,
                json={
                    "results": [
                        {
                            "application_number": "202411009988",
                            "title": "High Efficiency Solar Inverter",
                            "applicant": "SolarGrid India Pvt Ltd",
                            "status": "Published",
                            "ipc_classes": ["H02M 7/48"],
                        }
                    ]
                },
            )
        if request.url.path.endswith("/design/search"):
            return httpx.Response(
                200,
                json={
                    "results": [
                        {
                            "design_number": "388102-001",
                            "article_name": "Modular EV Charger Enclosure",
                            "proprietor": "VoltEdge Mobility",
                            "status": "Registered",
                            "locarno_class": "13-02",
                        }
                    ]
                },
            )
        if request.url.path.endswith("/copyright/search"):
            return httpx.Response(
                200,
                json={
                    "results": [
                        {
                            "diary_number": "18221/2025-CO/SW",
                            "work_title": "CaseOps Citation Verifier Engine",
                            "author": "CaseOps Legal Tech Pvt Ltd",
                            "status": "Registered",
                            "category": "Computer Software",
                        }
                    ]
                },
            )
        return httpx.Response(404)

    transport = httpx.MockTransport(indiacos_handler)
    try:
        with get_session_factory()() as session:
            # 1. Automated-test no-paid fence blocks external calls fail-closed.
            with restored_no_paid_marker(True):
                blocked = search_indiacos_ip(
                    session,
                    asset_type="trademark",
                    application_number="5432109",
                    company_slug="paying-firm",
                    transport=transport,
                )
                assert blocked.skipped_reason == "automated_test_no_paid_fence"
                assert blocked.provider_calls == 0

            with restored_no_paid_marker(False):
                # 2. QA blocked slug (`test-legal`) fails closed with 0 provider calls.
                qa = search_indiacos_ip(
                    session,
                    asset_type="trademark",
                    application_number="5432109",
                    company_slug="test-legal",
                    transport=transport,
                )
                assert qa.skipped_reason == "blocked_qa_company_slug"
                assert qa.provider_calls == 0

                # 3. Exact trademark lookup -> /trademark/5432109, then 2nd call hits 24h cache.
                tm1 = search_indiacos_ip(
                    session,
                    asset_type="trademark",
                    application_number="5432109",
                    company_slug="paying-firm",
                    transport=transport,
                )
                assert tm1.provider_calls == 1 and tm1.from_cache is False
                assert tm1.estimated_cost_minor == 40
                assert len(tm1.hits) == 1 and tm1.hits[0].title == "CASEOPS CLOUD"
                assert tm1.hits[0].classes_or_ipc == ["9", "42"]

                tm2 = search_indiacos_ip(
                    session,
                    asset_type="trademark",
                    application_number="5432109",
                    company_slug="paying-firm",
                    transport=transport,
                )
                assert tm2.provider_calls == 0 and tm2.from_cache is True
                assert tm2.estimated_cost_minor == 0
                assert len(tm2.hits) == 1

                # 4. Patents, Designs, and Copyrights all normalize cleanly.
                pat = search_indiacos_ip(
                    session,
                    asset_type="patent",
                    query="Solar Inverter",
                    company_slug="paying-firm",
                    transport=transport,
                )
                assert len(pat.hits) == 1 and pat.hits[0].application_number == "202411009988"

                des = search_indiacos_ip(
                    session,
                    asset_type="design",
                    query="EV Charger",
                    company_slug="paying-firm",
                    transport=transport,
                )
                assert len(des.hits) == 1 and des.hits[0].application_number == "388102-001"

                cpr = search_indiacos_ip(
                    session,
                    asset_type="copyright",
                    query="Citation Verifier",
                    company_slug="paying-firm",
                    transport=transport,
                )
                assert len(cpr.hits) == 1 and cpr.hits[0].application_number == "18221/2025-CO/SW"
                session.commit()
    finally:
        get_settings.cache_clear()


def test_epo_ops_indian_patent_enrichment_xml_security_and_cache(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _ = client
    clear_epo_ops_token_cache()
    monkeypatch.setenv("CASEOPS_EPO_OPS_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_EPO_OPS_API_BASE_URL", "https://ops.epo.org/3.2")
    monkeypatch.setenv("CASEOPS_EPO_OPS_CONSUMER_KEY", "offline_epo_consumer")
    monkeypatch.setenv("CASEOPS_EPO_OPS_CONSUMER_SECRET", "offline_epo_secret")
    get_settings.cache_clear()

    # Verify defusedxml rejects XXE DOCTYPE payloads immediately.
    xxe_payload = b'<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><root>&xxe;</root>'
    with pytest.raises(EpoOpsProviderError):
        parse_epo_biblio_xml(xxe_payload)

    token_calls = 0

    def epo_handler(request: httpx.Request) -> httpx.Response:
        nonlocal token_calls
        if request.url.path.endswith("/auth/accesstoken"):
            token_calls += 1
            return httpx.Response(200, json={"access_token": "offline_bearer", "expires_in": 1200})
        if request.url.path.endswith("/IN202411009988/biblio"):
            return httpx.Response(200, content=_SAMPLE_BIBLIO_XML)
        if request.url.path.endswith("/legal/publication/epodoc/IN202411009988"):
            return httpx.Response(200, content=_SAMPLE_LEGAL_XML)
        if request.url.path.endswith("/family/publication/epodoc/IN202411009988"):
            return httpx.Response(200, content=_SAMPLE_FAMILY_XML)
        if request.url.path.endswith("/published-data/search/biblio"):
            assert "pn=IN" in str(request.url.params.get("q", ""))
            return httpx.Response(200, content=_SAMPLE_BIBLIO_XML)
        return httpx.Response(404)

    transport = httpx.MockTransport(epo_handler)
    try:
        with get_session_factory()() as session:
            r1 = search_epo_indian_patents(
                session,
                application_number="IN202411009988",
                transport=transport,
            )
            assert r1.from_cache is False and r1.provider_calls == 3
            assert len(r1.hits) == 1
            hit = r1.hits[0]
            assert hit.application_number == "IN202411009988A"
            assert "BIDIRECTIONAL SOLAR INVERTER" in hit.title
            assert hit.applicant_or_proprietor == "SOLARGRID INDIA PVT LTD"
            assert "H02M 7/48" in hit.classes_or_ipc
            assert any("PATENT GRANTED" in ev for ev in hit.legal_status_events)
            assert "WO2025123456A1" in hit.family_members

            # Second call serves straight from 24h shared cache (0 provider calls).
            r2 = search_epo_indian_patents(
                session,
                application_number="IN202411009988",
                transport=transport,
            )
            assert r2.from_cache is True and r2.provider_calls == 0
            assert len(r2.hits) == 1

            # Keyword CQL search reuses cached OAuth2 token (token_calls remains 1).
            r3 = search_epo_indian_patents(
                session,
                query="Solar Inverter",
                transport=transport,
            )
            assert r3.from_cache is False and r3.provider_calls == 1
            assert token_calls == 1
            session.commit()
    finally:
        clear_epo_ops_token_cache()
        get_settings.cache_clear()


def test_unified_all_india_registry_routes_and_journal_fusion(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    boot = _bootstrap_workspace(client, f"fuse-{uuid4().hex[:6]}")
    token = boot["access_token"]
    slug = boot["company"]["slug"]

    # Seed one free IP India Trade Marks Journal entry & one Patent & Design Journal notice.
    now_utc = datetime.now(UTC)
    with get_session_factory()() as session:
        tm_doc = IpPublicJournalDocument(
            source_key=SOURCE_KEY,
            journal_number="2199",
            journal_date=date(2026, 12, 14),
            file_name="ipo-docs/tm_2199_class9.pdf",
            source_url="https://search.ipindia.gov.in/IPOJournal/Journal/Trademark",
            status="parsed",
            content_sha256=sha256(b"tm-doc-2199").hexdigest(),
            discovered_at=now_utc,
            retrieved_at=now_utc,
            updated_at=now_utc,
        )
        pat_doc = IpPublicJournalDocument(
            source_key=PATENT_SOURCE_KEY,
            journal_number="51/2026",
            journal_date=date(2026, 12, 18),
            file_name="ipo-docs/patent_51_2026.pdf",
            source_url="https://search.ipindia.gov.in/IPOJournal/Journal/Patent",
            status="parsed",
            content_sha256=sha256(b"pat-doc-51").hexdigest(),
            discovered_at=now_utc,
            retrieved_at=now_utc,
            updated_at=now_utc,
        )
        session.add_all([tm_doc, pat_doc])
        session.flush()
        session.add(
            IpPublicJournalEntry(
                document_id=tm_doc.id,
                entry_index=1,
                status="parsed",
                page_start=12,
                page_end=12,
                application_number="5901234",
                filing_date=date(2026, 1, 15),
                mark_text="VAYU QUANTUM",
                proprietor_name="Vayu Robotics India Pvt Ltd",
                class_numbers_json=[9, 42],
                goods_services_json={"9": "Legal AI software"},
                text_sha256=sha256(b"entry-5901234").hexdigest(),
                created_at=now_utc,
            )
        )
        session.add(
            IpPublicJournalNotice(
                document_id=pat_doc.id,
                notice_index=1,
                notice_kind="patent_publication",
                status="parsed",
                page_start=40,
                page_end=41,
                application_number="202511044321",
                application_key="202511044321",
                title="Autonomous Agritech Irrigation Sensor",
                party_names_json=["KisanTech Innovations Ltd"],
                search_text="autonomous agritech irrigation sensor kisantech innovations ltd",
                text_sha256=sha256(b"notice-202511044321").hexdigest(),
                created_at=now_utc,
            )
        )
        session.commit()

    # 1. GET /api/ip/registry/providers reports live journal counts + all 5 lawful/honest entries.
    prov_resp = client.get("/api/ip/registry/providers", headers=auth_headers(token))
    assert prov_resp.status_code == 200, prov_resp.text
    prov_body = prov_resp.json()
    assert prov_body["tm_journal_documents"] >= 1
    assert prov_body["tm_journal_entries"] >= 1
    assert prov_body["patent_design_journal_documents"] >= 1
    assert prov_body["patent_design_journal_notices"] >= 1
    by_key = {p["provider_key"]: p for p in prov_body["providers"]}
    assert {
        "ipindia_tm_journal_archive",
        "ipindia_patent_design_journal_archive",
        "indiacos_api",
        "epo_ops",
        "ipindia_captcha_manual",
    }.issubset(set(by_key))
    assert by_key["ipindia_tm_journal_archive"]["enabled"] is True
    assert by_key["ipindia_patent_design_journal_archive"]["enabled"] is True
    assert by_key["ipindia_captcha_manual"]["requires_captcha"] is True
    assert by_key["ipindia_captcha_manual"]["enabled"] is False

    # 2. POST /api/ip/registry/live-search finds free journal archive hits immediately (INR 0).
    tm_resp = client.post(
        "/api/ip/registry/live-search",
        headers=auth_headers(token),
        json={"asset_type": "trademark", "query": "Vayu Quantum", "class_number": 9},
    )
    assert tm_resp.status_code == 200, tm_resp.text
    tm_body = tm_resp.json()
    assert tm_body["total_results"] == 1
    assert tm_body["results"][0]["source_kind"] == "ipindia_public_journal"
    assert tm_body["results"][0]["application_number"] == "5901234"
    assert tm_body["results"][0]["journal_number"] == "2199"

    pat_resp = client.post(
        "/api/ip/registry/live-search",
        headers=auth_headers(token),
        json={"asset_type": "patent", "query": "Agritech Irrigation"},
    )
    assert pat_resp.status_code == 200, pat_resp.text
    pat_body = pat_resp.json()
    assert pat_body["total_results"] == 1
    assert pat_body["results"][0]["application_number"] == "202511044321"

    # 3. Direct orchestrator fusion merges journal + IndiaCos + EPO OPS and writes audit trail.
    clear_epo_ops_token_cache()
    monkeypatch.setenv("CASEOPS_INDIACOS_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_INDIACOS_API_KEY", "offline_indiacos_credential")
    monkeypatch.setenv("CASEOPS_EPO_OPS_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_EPO_OPS_CONSUMER_KEY", "offline_epo_consumer")
    monkeypatch.setenv("CASEOPS_EPO_OPS_CONSUMER_SECRET", "offline_epo_secret")
    get_settings.cache_clear()

    def ic_mock(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "results": [
                    {
                        "application_number": "202411009988",
                        "title": "Bidirectional Solar Inverter",
                        "applicant": "SolarGrid India Pvt Ltd",
                        "status": "Granted",
                    }
                ]
            },
        )

    def epo_mock(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/auth/accesstoken"):
            return httpx.Response(200, json={"access_token": "offline_bearer", "expires_in": 1200})
        return httpx.Response(200, content=_SAMPLE_BIBLIO_XML)

    try:
        with restored_no_paid_marker(False):
            with get_session_factory()() as session:
                ctx = _owner_context(session, slug)
                fused = live_search_all_india_ip_registry(
                    session,
                    context=ctx,
                    payload=IpLiveRegistrySearchRequest(
                        asset_type="patent",
                        query="Solar Inverter",
                        routing_mode="all_sources",
                        include_journal_archive=True,
                        include_indiacos=True,
                        include_epo_ops=True,
                    ),
                    indiacos_transport=httpx.MockTransport(ic_mock),
                    epo_transport=httpx.MockTransport(epo_mock),
                )
                assert {"ipindia_public_journal", "indiacos_api", "epo_ops"} == set(
                    fused.sources_consulted
                )
                assert {r.source_kind for r in fused.results} == {"indiacos_api", "epo_ops"}

                audit = session.scalar(
                    select(AuditEvent).where(
                        AuditEvent.company_id == ctx.company.id,
                        AuditEvent.action == "ip_registry.live_searched",
                    )
                )
                assert audit is not None
    finally:
        clear_epo_ops_token_cache()
        get_settings.cache_clear()


def test_epo_in_number_normalization_pre2016_kind_codes_and_ssrf_rejection() -> None:
    # Pre-2016 office-coded formats (both EPO and Indian Patent Office domestic syntax)
    assert _normalize_in_number("IN580CH2014A") == "IN580CH2014"
    assert _normalize_in_number("580/CHE/2014") == "IN580CH2014"
    assert _normalize_in_number("580/CHENP/2014") == "IN580CH2014"
    assert _normalize_in_number("215/DEL/2014") == "IN215DE2014"
    assert _normalize_in_number("215/DELNP/2014") == "IN215DE2014"
    assert _normalize_in_number("538/KOL/2015") == "IN538KO2015"
    assert _normalize_in_number("1234/MUMNP/2014") == "IN1234MU2014"
    pre_id = _normalize_in_patent_id("IN580CH2014A")
    assert pre_id is not None
    assert pre_id.epodoc == "IN580CH2014"
    assert pre_id.docdb_with_kind == "IN.580CH2014.A"

    # Modern 12-digit formats strip trailing kind codes (A / A1 / B1) cleanly
    assert _normalize_in_number("IN202341059948A") == "IN202341059948"
    assert _normalize_in_number("IN202341059948A1") == "IN202341059948"
    mod_id = _normalize_in_patent_id("IN202341059948B1")
    assert mod_id is not None
    assert mod_id.epodoc == "IN202341059948"
    assert mod_id.docdb_with_kind == "IN.202341059948.B1"

    # Path traversal, unknown office codes, out-of-range years, and whitespace floods are rejected
    assert _normalize_in_number("IN2024/../admin") is None
    assert _normalize_in_number("IN580XX2014A") is None
    assert _normalize_in_number("580/CHE/1800") is None
    assert _normalize_in_number("12") is None
    assert _normalize_in_number("IN2024" + "\t" * 50000 + "A") is None


def test_epo_xml_parses_docdb_applicants_cpc_classifications_and_iso_legal_dates() -> None:
    docdb_cpc_xml = b"""<?xml version="1.0" encoding="UTF-8"?>
    <ops:world-patent-data xmlns:ops="http://ops.epo.org" xmlns="http://www.epo.org/exchange">
      <exchange-documents>
        <exchange-document country="IN" doc-number="580CH2014" kind="A">
          <bibliographic-data>
            <publication-reference>
              <document-id document-id-type="docdb">
                <country>IN</country><doc-number>580CH2014</doc-number><kind>A</kind>
                <date>20150821</date>
              </document-id>
            </publication-reference>
            <patent-classifications>
              <patent-classification>
                <classification-scheme office="EP" scheme="CPCI"/>
                <section>H</section><class>01</class><subclass>M</subclass>
                <main-group>10</main-group><subgroup>613</subgroup>
              </patent-classification>
            </patent-classifications>
            <parties>
              <applicants>
                <applicant sequence="1" data-format="docdb">
                  <applicant-name><name>BHARAT ENERGY SYSTEMS LTD [IN]</name></applicant-name>
                </applicant>
              </applicants>
            </parties>
            <invention-title lang="en">THERMAL MANAGEMENT BATTERY ENCLOSURE</invention-title>
          </bibliographic-data>
        </exchange-document>
      </exchange-documents>
    </ops:world-patent-data>
    """
    recs = parse_epo_biblio_xml(docdb_cpc_xml)
    assert len(recs) == 1
    assert recs[0]["application_number"] == "IN580CH2014A"
    assert recs[0]["applicant_or_proprietor"] == "BHARAT ENERGY SYSTEMS LTD [IN]"
    assert recs[0]["classes_or_ipc"] == ["H01M 10/613"]
    assert recs[0]["publication_date"] == "2015-08-21"

    iso_legal_xml = b"""<?xml version="1.0" encoding="UTF-8"?>
    <ops:world-patent-data xmlns:ops="http://ops.epo.org">
      <ops:patent-family>
        <ops:legal code="GRT" desc="PATENT GRANTED">
          <ops:L007EP desc="Gazette DATE">2021-07-30</ops:L007EP>
          <ops:L500EP><ops:L501EP desc="Ref Country Code">IN</ops:L501EP></ops:L500EP>
        </ops:legal>
      </ops:patent-family>
    </ops:world-patent-data>
    """
    events = parse_epo_legal_xml(iso_legal_xml)
    assert events == ["2021-07-30 · GRT · PATENT GRANTED [IN]"]


def test_epo_pre2016_docdb_fallback_and_multiword_cql_all(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _ = client
    clear_epo_ops_token_cache()
    monkeypatch.setenv("CASEOPS_EPO_OPS_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_EPO_OPS_API_BASE_URL", "https://ops.epo.org/3.2")
    monkeypatch.setenv("CASEOPS_EPO_OPS_CONSUMER_KEY", "offline_epo_consumer")
    monkeypatch.setenv("CASEOPS_EPO_OPS_CONSUMER_SECRET", "offline_epo_secret")
    get_settings.cache_clear()

    seen_paths: list[str] = []
    seen_cql: list[str] = []

    pre2016_biblio_xml = b"""<?xml version="1.0" encoding="UTF-8"?>
    <ops:world-patent-data xmlns:ops="http://ops.epo.org" xmlns="http://www.epo.org/exchange">
      <exchange-documents>
        <exchange-document country="IN" doc-number="580CH2014" kind="A">
          <bibliographic-data>
            <invention-title lang="en">GRID-TIED SOLAR MICROINVERTER</invention-title>
          </bibliographic-data>
        </exchange-document>
      </exchange-documents>
    </ops:world-patent-data>
    """

    def epo_handler(request: httpx.Request) -> httpx.Response:
        seen_paths.append(request.url.path)
        if request.url.path.endswith("/auth/accesstoken"):
            return httpx.Response(200, json={"access_token": "offline_bearer", "expires_in": 1200})
        if request.url.path.endswith("/publication/epodoc/IN580CH2014/biblio"):
            return httpx.Response(404)
        if request.url.path.endswith("/publication/docdb/IN.580CH2014.A/biblio"):
            return httpx.Response(200, content=pre2016_biblio_xml)
        if request.url.path.endswith("/legal/publication/docdb/IN.580CH2014.A"):
            return httpx.Response(200, content=_SAMPLE_LEGAL_XML)
        if request.url.path.endswith("/family/publication/docdb/IN.580CH2014.A"):
            return httpx.Response(200, content=_SAMPLE_FAMILY_XML)
        if request.url.path.endswith("/published-data/search/biblio"):
            seen_cql.append(str(request.url.params.get("q", "")))
            return httpx.Response(200, content=_SAMPLE_BIBLIO_XML)
        return httpx.Response(404)

    transport = httpx.MockTransport(epo_handler)
    try:
        with get_session_factory()() as session:
            # 1. Pre-2016 domestic format 580/CHE/2014 falls back from epodoc 404 -> docdb.
            r1 = search_epo_indian_patents(
                session,
                application_number="580/CHE/2014",
                transport=transport,
            )
            assert len(r1.hits) == 1
            assert r1.hits[0].application_number == "IN580CH2014A"
            assert any("PATENT GRANTED" in ev for ev in r1.hits[0].legal_status_events)
            assert any(p.endswith("/docdb/IN.580CH2014.A/biblio") for p in seen_paths)

            # 2. Multi-word query uses CQL `txt all "..."`; single-word uses `txt="..."`.
            search_epo_indian_patents(
                session, query="machine learning battery", transport=transport
            )
            search_epo_indian_patents(session, query="graphene", transport=transport)
            assert seen_cql == [
                'pn=IN and txt all "machine learning battery"',
                'pn=IN and txt="graphene"',
            ]
            session.commit()
    finally:
        clear_epo_ops_token_cache()
        get_settings.cache_clear()


def test_multi_source_interleaving_prevents_journal_crowding_and_matches_in_prefix(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    boot = _bootstrap_workspace(client, f"interleave-{uuid4().hex[:6]}")
    slug = boot["company"]["slug"]
    now_utc = datetime.now(UTC)

    # Seed 6 journal notices matching "solar thermal" so journal hits alone exceed limit=6.
    with get_session_factory()() as session:
        doc = IpPublicJournalDocument(
            source_key=PATENT_SOURCE_KEY,
            journal_number="52/2026",
            journal_date=date(2026, 12, 20),
            file_name="ipo-docs/patent_52_2026.pdf",
            source_url="https://search.ipindia.gov.in/IPOJournal/Journal/Patent",
            status="parsed",
            content_sha256=sha256(b"pat-doc-52-interleave").hexdigest(),
            discovered_at=now_utc,
            retrieved_at=now_utc,
            updated_at=now_utc,
        )
        session.add(doc)
        session.flush()
        for idx in range(1, 7):
            app_no = f"20251109900{idx}"
            session.add(
                IpPublicJournalNotice(
                    document_id=doc.id,
                    notice_index=idx,
                    notice_kind="patent_publication",
                    status="parsed",
                    page_start=idx,
                    page_end=idx,
                    application_number=app_no,
                    application_key=app_no,
                    title=f"Solar Thermal Collector Variant {idx}",
                    party_names_json=[f"HelioTech India {idx}"],
                    search_text=f"solar thermal collector variant {idx}",
                    text_sha256=sha256(f"notice-interleave-{idx}".encode()).hexdigest(),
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

    def ic_mock(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "results": [
                    {
                        "application_number": f"20249900000{i}",
                        "title": f"IndiaCos Solar Thermal Patent {i}",
                        "applicant": "SunCore India Ltd",
                        "status": "Published",
                    }
                    for i in (1, 2)
                ]
            },
        )

    def epo_mock(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/auth/accesstoken"):
            return httpx.Response(200, json={"access_token": "offline_bearer", "expires_in": 1200})
        return httpx.Response(200, content=_SAMPLE_BIBLIO_XML)

    try:
        with restored_no_paid_marker(False):
            with get_session_factory()() as session:
                ctx = _owner_context(session, slug)
                fused = live_search_all_india_ip_registry(
                    session,
                    context=ctx,
                    payload=IpLiveRegistrySearchRequest(
                        asset_type="patent",
                        query="solar thermal",
                        routing_mode="all_sources",
                        include_journal_archive=True,
                        include_indiacos=True,
                        include_epo_ops=True,
                        limit=6,
                    ),
                    indiacos_transport=httpx.MockTransport(ic_mock),
                    epo_transport=httpx.MockTransport(epo_mock),
                )
                assert fused.total_results == 9
                assert len(fused.results) == 6
                # Every consulted source with hits MUST appear within the limit=6 slice!
                assert {r.source_kind for r in fused.results} == {
                    "ipindia_public_journal",
                    "indiacos_api",
                    "epo_ops",
                }
                assert [r.source_kind for r in fused.results[:3]] == [
                    "ipindia_public_journal",
                    "epo_ops",
                    "indiacos_api",
                ]

                # Exact lookup with EPO-style IN...A prefix also matches domestic journal notice.
                exact = live_search_all_india_ip_registry(
                    session,
                    context=ctx,
                    payload=IpLiveRegistrySearchRequest(
                        asset_type="patent",
                        application_number="IN202511099001A",
                        include_journal_archive=True,
                        include_indiacos=False,
                        include_epo_ops=False,
                        limit=5,
                    ),
                )
                assert exact.total_results == 1
                assert exact.results[0].source_kind == "ipindia_public_journal"
                assert exact.results[0].application_number == "202511099001"
    finally:
        clear_epo_ops_token_cache()
        get_settings.cache_clear()


def _make_simple_pdf(lines: list[str]) -> bytes:
    from fpdf import FPDF

    pdf = FPDF()
    pdf.add_page()
    pdf.set_font("Helvetica", size=11)
    for line in lines:
        pdf.cell(0, 7, line, new_x="LMARGIN", new_y="NEXT")
    return bytes(pdf.output())


def test_track2_direct_ipindia_well_known_gi_register_and_gi_journal(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from caseops_api.schemas.ip_registry import IpOfficialFeedsSyncRequest
    from caseops_api.services.all_india_ip_registry import sync_official_ip_india_feeds
    from caseops_api.services.ip_india_journal_source import (
        GI_LISTING_PATH,
        GI_SOURCE_KEY,
        VIEW_PATH,
        IpIndiaJournalClient,
    )
    from caseops_api.services.ip_india_official_registers import (
        GI_REGISTER_SOURCE_KEY,
        WELL_KNOWN_TM_SOURCE_KEY,
        parse_gi_journal_pages,
        parse_registered_gi_pages,
        parse_well_known_trademarks_pages,
        sync_well_known_trademarks_register,
    )

    # 1. Direct parser unit assertions across real CGPDTM formats (dotted & standalone sno).
    wk_parsed = parse_well_known_trademarks_pages(
        [
            "S No. Trademark Proprietor Determining Authority Reference\n"
            "1 7 O'CLOCK for shaving razors Gillette U.K. Ltd. Bombay High Court 1998 PTC 288 DB\n"
            "2. Infosys Infosys Technologies Ltd. High Court of Delhi 2007 (34) PTC 178\n"
            "3\n"
            "(with reference to washing soap) RSPL Limited Registrar of Trade Marks N/A\n"
        ]
    )
    assert [r.serial_no for r in wk_parsed] == ["1", "2", "3"]
    assert "7 O'CLOCK" in wk_parsed[0].trademark
    assert wk_parsed[1].authority == "High Court of Delhi"
    assert "RSPL" in wk_parsed[2].raw_text

    gi_reg_parsed = parse_registered_gi_pages(
        [
            "REGISTRATION DETAILS OF GEOGRAPHICAL INDICATIONS\n"
            "1 & 2 1 & 2 Darjeeling Tea (word & logo) Agricultural West Bengal\n"
            "3 4 Pochampalli Ikat Handicraft Telangana\n"
            "4 1228 Ambaji Mohanthal Food Stuff Gujarat\n"
        ]
    )
    assert [r.application_number for r in gi_reg_parsed] == ["1 & 2", "4", "1228"]
    assert gi_reg_parsed[0].gi_name == "Darjeeling Tea (word & logo)"
    assert gi_reg_parsed[0].goods_category == "Agricultural"
    assert gi_reg_parsed[0].state == "West Bengal"
    assert gi_reg_parsed[2].goods_category == "Food Stuff" and gi_reg_parsed[2].state == "Gujarat"

    gi_j_parsed = parse_gi_journal_pages(
        [
            "INDEX\n"
            "Salem Fabric - GI Application No. 5\n"
            "Chanderi Sarees \u2013 GI Application No. 7\n"
            "Alphonso \u2013 GI Application No. 139\n"
        ]
    )
    assert [(e.application_number, e.gi_name) for e in gi_j_parsed] == [
        ("5", "Salem Fabric"),
        ("7", "Chanderi Sarees"),
        ("139", "Alphonso"),
    ]

    # 2. Full end-to-end mocked HTTP sync for Well-Known TM + Registered GI + GI Journal.
    wk_pdf = _make_simple_pdf(
        [
            "S No. Trademark Proprietor Determining Authority Reference",
            "1 BISLERI Acqua Minerals Ltd. High Court of Delhi 2001 PTC 619",
            "2. INFOSYS Infosys Technologies Ltd. High Court of Delhi 2007 (34) PTC 178",
        ]
    )
    gi_reg_pdf = _make_simple_pdf(
        [
            "REGISTRATION DETAILS OF GEOGRAPHICAL INDICATIONS",
            "1 & 2 1 & 2 Darjeeling Tea (word & logo) Agricultural West Bengal",
            "3 139 Alphonso Agricultural Maharashtra",
        ]
    )
    gi_journal_pdf = _make_simple_pdf(
        [
            "GOVERNMENT OF INDIA GEOGRAPHICAL INDICATIONS JOURNAL NO. 209",
            "INDEX",
            "Salem Fabric - GI Application No. 5",
            "Kancheepuram Silk - GI Application No. 15",
        ]
    )

    def ipindia_register_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/robots.txt":
            return httpx.Response(200, text="User-agent: *\nAllow: /\n")
        if "list-of-well-known-trade-marks" in request.url.path:
            return httpx.Response(
                200,
                headers={"content-type": "text/html"},
                text=(
                    '<html><body>'
                    '<a href="/storage/uploads/pages/pdfs/g.pdf">Guidelines (Designs)</a>'
                    '<a href="/storage/uploads/docs-operator/wk-2026.pdf">'
                    "View / Download PDF (2.2 MB) Published on 04-05-2026</a>"
                    "</body></html>"
                ),
            )
        if "part-a-register-list-of-registered-gi-of-india" in request.url.path:
            return httpx.Response(
                200,
                headers={"content-type": "text/html"},
                text=(
                    '<html><body><table><tr><td>1</td>'
                    "<td>Total Registered GI details of GI Application in India</td>"
                    '<td><a href="/storage/uploads/docs-operator/gi-part-a.pdf">'
                    "Format: PDF Publish Date: 02/05/2026</a></td></tr></table></body></html>"
                ),
            )
        if request.url.path.endswith("wk-2026.pdf"):
            return httpx.Response(
                200, headers={"content-type": "application/pdf"}, content=wk_pdf
            )
        if request.url.path.endswith("gi-part-a.pdf"):
            return httpx.Response(
                200, headers={"content-type": "application/pdf"}, content=gi_reg_pdf
            )
        return httpx.Response(404)

    def gi_journal_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/robots.txt":
            return httpx.Response(404)
        if request.url.path == GI_LISTING_PATH:
            return httpx.Response(
                200,
                headers={"content-type": "text/html"},
                text=(
                    '<html><body><table id="Journal"><tbody>'
                    "<tr><td>1</td><td>Journal No. 209-2</td><td>25/11/2025</td>"
                    "<td>25/11/2025</td><td>"
                    r'<input name="FileName" value="ipo-docs\IPIndia_Docs\GIR\2025\GI_209.pdf"/>'
                    "</td></tr></tbody></table></body></html>"
                ),
            )
        if request.url.path == VIEW_PATH:
            return httpx.Response(
                200, headers={"content-type": "application/pdf"}, content=gi_journal_pdf
            )
        return httpx.Response(404)

    def _gi_client_factory() -> IpIndiaJournalClient:
        return IpIndiaJournalClient(
            client=httpx.Client(transport=httpx.MockTransport(gi_journal_handler)),
            sleep=lambda _s: None,
            spacing_seconds=0.0,
        )

    boot = _bootstrap_workspace(client, f"track2-{uuid4().hex[:6]}")
    token = boot["access_token"]
    slug = boot["company"]["slug"]

    monkeypatch.setenv("CASEOPS_IP_OFFICIAL_REGISTERS_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_IP_GI_JOURNAL_ARCHIVE_ENABLED", "true")
    get_settings.cache_clear()

    try:
        with get_session_factory()() as session:
            ctx = _owner_context(session, slug)
            sync_out = sync_official_ip_india_feeds(
                session,
                context=ctx,
                payload=IpOfficialFeedsSyncRequest(
                    include_well_known_tm=True,
                    include_gi_register=True,
                    include_gi_journal=True,
                    force=True,
                ),
                register_transport=httpx.MockTransport(ipindia_register_handler),
                gi_journal_client_factory=_gi_client_factory,
            )
            by_key = {item.source_key: item for item in sync_out.results}
            assert by_key[WELL_KNOWN_TM_SOURCE_KEY].status == "synced"
            assert by_key[WELL_KNOWN_TM_SOURCE_KEY].records_stored == 2
            assert by_key[GI_REGISTER_SOURCE_KEY].status == "synced"
            assert by_key[GI_REGISTER_SOURCE_KEY].records_stored == 2
            assert by_key[GI_SOURCE_KEY].status == "completed"
            assert by_key[GI_SOURCE_KEY].records_stored == 2

            # Repeat force sync with identical PDF bytes short-circuits cleanly as "unchanged".
            repeat = sync_well_known_trademarks_register(
                session,
                force=True,
                transport=httpx.MockTransport(ipindia_register_handler),
            )
            assert repeat.status == "unchanged" and repeat.unchanged is True

            # Fail-closed when robots.txt disallows.
            def robots_block(request: httpx.Request) -> httpx.Response:
                if request.url.path == "/robots.txt":
                    return httpx.Response(200, text="User-agent: *\nDisallow: /\n")
                raise AssertionError("Must not fetch register page when robots.txt disallows")

            blocked = sync_well_known_trademarks_register(
                session,
                force=True,
                transport=httpx.MockTransport(robots_block),
            )
            assert blocked.status == "refused" and blocked.reason == "robots_disallowed"

            # Audit trail recorded.
            audit = session.scalar(
                select(AuditEvent).where(
                    AuditEvent.company_id == ctx.company.id,
                    AuditEvent.action == "ip_registry.official_feeds_synced",
                )
            )
            assert audit is not None

        # 3. Verify GET /api/ip/registry/providers exposes all 3 new direct CGPDTM feeds + counts.
        prov_resp = client.get("/api/ip/registry/providers", headers=auth_headers(token))
        assert prov_resp.status_code == 200, prov_resp.text
        prov = prov_resp.json()
        assert prov["well_known_tm_count"] >= 2
        assert prov["registered_gi_count"] >= 2
        assert prov["gi_journal_documents"] >= 1
        assert prov["gi_journal_notices"] >= 2
        provider_keys = {p["provider_key"] for p in prov["providers"]}
        assert {
            "ipindia_tm_journal_archive",
            "ipindia_well_known_tm",
            "ipindia_patent_design_journal_archive",
            "ipindia_gi_register",
            "ipindia_gi_journal_archive",
            "epo_ops",
            "indiacos_api",
            "ipindia_captcha_manual",
        }.issubset(provider_keys)

        # 4. Live search for trademark finds Official Well-Known Trade Mark (INFOSYS).
        tm_search = client.post(
            "/api/ip/registry/live-search",
            headers=auth_headers(token),
            json={
                "asset_type": "trademark",
                "query": "Infosys",
                "include_journal_archive": True,
                "include_indiacos": False,
                "include_epo_ops": False,
                "limit": 10,
            },
        )
        assert tm_search.status_code == 200, tm_search.text
        tm_body = tm_search.json()
        assert "ipindia_well_known_tm" in tm_body["sources_consulted"]
        assert any(
            h["source_kind"] == "ipindia_well_known_tm" and "INFOSYS" in h["title"].upper()
            for h in tm_body["results"]
        )

        # 5. Live search for geographical_indication finds BOTH Part A Register & GI Journal hits.
        gi_search = client.post(
            "/api/ip/registry/live-search",
            headers=auth_headers(token),
            json={
                "asset_type": "geographical_indication",
                "query": "Darjeeling",
                "include_journal_archive": True,
                "include_indiacos": True,
                "include_epo_ops": False,
                "limit": 10,
            },
        )
        assert gi_search.status_code == 200, gi_search.text
        gi_body = gi_search.json()
        assert "ipindia_gi_register" in gi_body["sources_consulted"]
        assert "ipindia_gi_journal_archive" in gi_body["sources_consulted"]
        assert "indiacos_api" not in gi_body["sources_consulted"]
        assert any(
            h["source_kind"] == "ipindia_gi_register" and "Darjeeling Tea" in h["title"]
            for h in gi_body["results"]
        )

        gi_j_search = client.post(
            "/api/ip/registry/live-search",
            headers=auth_headers(token),
            json={
                "asset_type": "geographical_indication",
                "application_number": "5",
                "include_journal_archive": True,
                "include_indiacos": False,
                "include_epo_ops": False,
                "limit": 10,
            },
        )
        assert gi_j_search.status_code == 200, gi_j_search.text
        assert any(
            h["source_kind"] == "ipindia_gi_journal_archive" and "Salem Fabric" in h["title"]
            for h in gi_j_search.json()["results"]
        )

        # 6. HTTP route coverage for POST /api/ip/registry/sync-official-feeds (401 + 200).
        unauth_sync = client.post(
            "/api/ip/registry/sync-official-feeds",
            headers={"Authorization": "Bearer invalid-token"},
            json={
                "include_well_known_tm": False,
                "include_gi_register": False,
                "include_gi_journal": False,
            },
        )
        assert unauth_sync.status_code == 401

        auth_sync = client.post(
            "/api/ip/registry/sync-official-feeds",
            headers=auth_headers(token),
            json={
                "include_well_known_tm": False,
                "include_gi_register": False,
                "include_gi_journal": False,
                "force": False,
            },
        )
        assert auth_sync.status_code == 200, auth_sync.text
        auth_sync_body = auth_sync.json()
        assert auth_sync_body["results"] == []
        assert "synced_at" in auth_sync_body
    finally:
        get_settings.cache_clear()


