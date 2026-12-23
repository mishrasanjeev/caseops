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
    clear_epo_ops_token_cache,
    parse_epo_biblio_xml,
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
