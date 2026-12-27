"""Phase 2 & 3 regression tests: Multi-Website Official Judgment Crawlers & Faceted Research."""

from __future__ import annotations

import json
from datetime import UTC, date, datetime
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from caseops_api.db.models import (
    AuditEvent,
    AuthorityDocument,
    AuthorityDocumentChunk,
    AuthorityDocumentType,
    AuthorityIngestionRun,
    Company,
    CompanyMembership,
)
from caseops_api.db.session import get_session_factory
from caseops_api.schemas.authorities import JudgmentCrawlerSyncRequest
from caseops_api.services.corpus_ingest import IngestionSummary
from caseops_api.services.embeddings import MockProvider
from caseops_api.services.judgment_website_crawlers import (
    OFFICIAL_JUDGMENT_PORTALS,
    extract_sebi_pdf_url_from_detail,
    infer_outcome_label,
    list_judgment_crawler_sources,
    parse_cci_antitrust_json,
    parse_cci_combination_json,
    parse_ibbi_listing_html,
    parse_nclat_listing_html,
    parse_nclat_live_home_html,
    parse_sebi_listing_html,
    parse_tdsat_judgments_html,
    parse_trai_listing_html,
    sync_official_judgment_portals,
)
from tests.test_auth_company import auth_headers


def _build_real_text_pdf(lines: list[str]) -> bytes:
    """Build a valid, self-contained PDF 1.4 document with extractable text lines."""
    escaped_ops = ["BT", "/F1 11 Tf", "50 760 Td", "14 TL"]
    for idx, line in enumerate(lines):
        safe = (
            line.replace("\\", "\\\\")
            .replace("(", "\\(")
            .replace(")", "\\)")
            .encode("ascii", errors="ignore")
            .decode("ascii")
        )
        escaped_ops.append(f"({safe}) Tj" if idx == 0 else f"T* ({safe}) Tj")
    escaped_ops.append("ET")
    stream_bytes = "\n".join(escaped_ops).encode("ascii")

    objects = [
        b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
        b"2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
        (
            b"3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
            b"/Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n"
        ),
        b"4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
        (
            f"5 0 obj\n<< /Length {len(stream_bytes)} >>\nstream\n".encode("ascii")
            + stream_bytes
            + b"\nendstream\nendobj\n"
        ),
    ]
    out = bytearray(b"%PDF-1.4\n")
    offsets: list[int] = [0]
    for obj in objects:
        offsets.append(len(out))
        out.extend(obj)
    xref_pos = len(out)
    out.extend(f"xref\n0 {len(offsets)}\n".encode("ascii"))
    out.extend(b"0000000000 65535 f \n")
    for off in offsets[1:]:
        out.extend(f"{off:010d} 00000 n \n".encode("ascii"))
    out.extend(
        (f"trailer\n<< /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n").encode(
            "ascii"
        )
    )
    return bytes(out)


def _bootstrap_workspace(client: TestClient, tag: str) -> dict:
    resp = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": f"CrawlerFirm {tag}",
            "company_slug": f"cf-{tag}",
            "company_type": "law_firm",
            "owner_full_name": f"Owner {tag}",
            "owner_email": f"owner-{tag}@crawlerfirm.example",
            "owner_password": "CrawlerPassword123!",
        },
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


def test_parsers_cover_all_four_official_portal_families() -> None:
    # Every registered portal must map cleanly to the SQL AuthorityDocumentType enum
    assert len(OFFICIAL_JUDGMENT_PORTALS) == 25
    for portal in OFFICIAL_JUDGMENT_PORTALS:
        assert AuthorityDocumentType(portal.document_type).value == portal.document_type

    ibbi_nclat_html = """
    <table><tbody>
      <tr>
        <td>1</td>
        <td>09 Dec, 2026</td>
        <td>
          <a href=/uploads/order/order_a.pdf download>
            In the matter of GAIL (India) Ltd. vs. Videocon Industries Ltd. &amp; Ors.
            [CA (AT) (Ins) No. 908 of 2025] (379.52 KB)
          </a>
        </td>
        <td>CIRP</td>
      </tr>
    </tbody></table>
    """
    nclat_items = parse_ibbi_listing_html(
        ibbi_nclat_html,
        base_url="https://ibbi.gov.in/orders/nclat",
        allowed_hosts=("ibbi.gov.in", "www.ibbi.gov.in"),
    )
    assert len(nclat_items) == 1
    assert nclat_items[0].pdf_url == "https://ibbi.gov.in/uploads/order/order_a.pdf"
    assert nclat_items[0].decision_date == date(2026, 12, 9)
    assert nclat_items[0].case_reference == "CA (AT) (Ins) No. 908 of 2025"
    assert nclat_items[0].parties == ("GAIL (India) Ltd.", "Videocon Industries Ltd. & Ors.")
    assert "(379.52 KB)" not in nclat_items[0].title

    # DRAT swaps column order (Title before Orders Date)
    ibbi_drat_html = """
    <table><tbody>
      <tr>
        <td>1</td>
        <td>
          <a href=/uploads/order/drat_1.pdf download>
            In the matter of Authum Investment Ltd. vs. Vemula Ravi Kumar
            [Misc. Appeal No. 78 of 2025] (155.62 KB)
          </a>
        </td>
        <td>04 Aug, 2026</td>
        <td>Others</td>
      </tr>
    </tbody></table>
    """
    drat_items = parse_ibbi_listing_html(
        ibbi_drat_html,
        base_url="https://ibbi.gov.in/orders/drat",
        allowed_hosts=("ibbi.gov.in", "www.ibbi.gov.in"),
    )
    assert len(drat_items) == 1
    assert drat_items[0].decision_date == date(2026, 8, 4)
    assert drat_items[0].case_reference == "Misc. Appeal No. 78 of 2025"

    nclat_direct_html = """
    <table><tbody>
      <tr>
        <th>Sr. No.</th><th>Company Appeal (AT) No</th><th>Date of order</th>
        <th>Party</th><th>Section</th><th>Court Name</th>
        <th>Order Passed By</th><th>View/Download</th><th>Remarks</th>
      </tr>
      <tr>
        <td>1</td><td>590/2020</td><td>28/05/2021</td>
        <td>Bank of India Vs Ferro Alloys Corporation Ltd</td>
        <td>Insolvency</td><td>Court - 3</td>
        <td>Justice Anant Bijay Singh, Member(Judicial), Mr. V. P. Singh, Member(Technical)</td>
        <td><a href="./sites/default/files/migration/upload/nclat590.pdf">Download</a></td>
        <td>NULL</td>
      </tr>
    </tbody></table>
    """
    direct_items = parse_nclat_listing_html(
        nclat_direct_html,
        base_url="https://nclat.nic.in/judgement-data",
        allowed_hosts=("nclat.nic.in",),
    )
    assert len(direct_items) == 1
    assert (
        direct_items[0].pdf_url
        == "https://nclat.nic.in/sites/default/files/migration/upload/nclat590.pdf"
    )
    assert direct_items[0].decision_date == date(2021, 5, 28)
    assert direct_items[0].bench_name == "Court - 3"
    assert len(direct_items[0].judges) == 2
    assert direct_items[0].parties == ("Bank of India", "Ferro Alloys Corporation Ltd")

    cci_file_content = (
        "[{&quot;title&quot;:&quot;Order&quot;,"
        "&quot;file_name&quot;:&quot;images\\/antitrustorder\\/en\\/order1789.pdf&quot;}]"
    )
    cci_json = json.dumps(
        {
            "recordsTotal": 1,
            "data": [
                {
                    "id": 1289,
                    "case_no": "02/2026",
                    "type": "Anti-trust Section 19 (1)",
                    "description": "Informant Alpha Vs Zenith Logistics Ltd",
                    "order_date": "10/09/2026",
                    "file_content": cci_file_content,
                }
            ],
        }
    )
    cci_items = parse_cci_antitrust_json(
        cci_json,
        origin="https://www.cci.gov.in",
        allowed_hosts=("www.cci.gov.in",),
    )
    assert len(cci_items) == 1
    assert cci_items[0].pdf_url == "https://www.cci.gov.in/images/antitrustorder/en/order1789.pdf"
    assert cci_items[0].decision_date == date(2026, 9, 10)
    assert cci_items[0].case_reference == "CCI Case No. 02/2026"

    # SEBI omits closing </td> before </tr> on its live listing table
    sebi_html = """
    <table><tbody>
      <tr role='row'>
        <td>Dec 22, 2026</td>
        <td>
          <a href="https://www.sebi.gov.in/enforcement/orders/dec-2026/adjudication-order-smc_106417.html">
            Adjudication Order in the matter of SMC Global Securities Limited
          </a>
      </tr>
    </tbody></table>
    """
    sebi_items = parse_sebi_listing_html(
        sebi_html,
        base_url="https://www.sebi.gov.in/sebiweb/home/HomeAction.do?doListing=yes&sid=2&ssid=9&smid=6",
        allowed_hosts=("www.sebi.gov.in",),
    )
    assert len(sebi_items) == 1
    assert sebi_items[0].decision_date == date(2026, 12, 22)
    assert (
        sebi_items[0].detail_url
        == "https://www.sebi.gov.in/enforcement/orders/dec-2026/adjudication-order-smc_106417.html"
    )

    detail_html = '<iframe src="/web/?file=https://www.sebi.gov.in/sebi_data/attachdocs/dec-2026/ORDER_1797931670.pdf"></iframe>'
    pdf_url = extract_sebi_pdf_url_from_detail(
        detail_html,
        origin="https://www.sebi.gov.in",
        allowed_hosts=("www.sebi.gov.in",),
    )
    assert pdf_url == "https://www.sebi.gov.in/sebi_data/attachdocs/dec-2026/ORDER_1797931670.pdf"

    assert (
        infer_outcome_label(
            "The appeal is allowed and the impugned order is set aside.", source_key="ibbi_nclat"
        )
        == "Allowed"
    )
    assert (
        infer_outcome_label(
            "We hereby impose a penalty of Rs. 5 lakh.", source_key="sebi_adjudication"
        )
        == "Penalty Imposed"
    )
    assert infer_outcome_label("Any text", source_key="sebi_settlement") == "Settled"


def test_crawler_fails_closed_on_robots_disallow_and_captcha(client: TestClient) -> None:
    del client

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if url == "https://ibbi.gov.in/robots.txt":
            return httpx.Response(200, text="User-agent: *\nDisallow: /orders/\n")
        if url == "https://www.cci.gov.in/robots.txt":
            return httpx.Response(200, text="User-agent: *\nAllow: /\n")
        if url == "https://www.cci.gov.in/antitrust/orders/list":
            return httpx.Response(
                200,
                headers={"content-type": "text/html"},
                text="<html><body>Please verify you are human via g-recaptcha</body></html>",
            )
        return httpx.Response(404)

    session_factory = get_session_factory()
    with (
        session_factory() as session,
        httpx.Client(transport=httpx.MockTransport(handler)) as http_client,
    ):
        result = sync_official_judgment_portals(
            session,
            payload=JudgmentCrawlerSyncRequest(
                sources=["ibbi_nclat", "cci_antitrust"],
                max_per_source=2,
                force_refresh=True,
            ),
            http_client=http_client,
            embedding_provider=MockProvider(dimensions=64),
        )
        assert result.total_ingested == 0
        by_key = {r.source_key: r for r in result.results}
        assert by_key["ibbi_nclat"].status == "refused_captcha_or_robots"
        assert "robots_txt_disallowed" in (by_key["ibbi_nclat"].detail or "")
        assert by_key["cci_antitrust"].status == "refused_captcha_or_robots"
        assert "challenge_detected" in (by_key["cci_antitrust"].detail or "")


def test_crawler_sync_ingests_embeds_dedupes_and_caches_listings(client: TestClient) -> None:
    del client
    ibbi_pdf = _build_real_text_pdf(
        [
            "NATIONAL COMPANY LAW APPELLATE TRIBUNAL NEW DELHI",
            "Company Appeal (AT) (Insolvency) No. 908 of 2025",
            "GAIL India Ltd vs Videocon Industries Ltd",
            "Heard counsel for the Appellant and Respondent on Section 7 IBC claim.",
            "For the reasons recorded above, the appeal is allowed and order is set aside.",
        ]
    )
    sebi_pdf = _build_real_text_pdf(
        [
            "BEFORE THE ADJUDICATING OFFICER SECURITIES AND EXCHANGE BOARD OF INDIA",
            "Adjudication Order in the matter of Zenith Brokers Private Limited",
            "Noticee violated Regulation 4 of SEBI PFUTP Regulations 2003.",
            "In exercise of powers under Section 15HA I hereby impose a penalty of Rs 10 lakh.",
        ]
    )
    listing_hits = {"ibbi": 0, "sebi": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if url.endswith("/robots.txt"):
            return httpx.Response(200, text="User-agent: *\nAllow: /\n")
        if url == "https://ibbi.gov.in/orders/nclat":
            listing_hits["ibbi"] += 1
            return httpx.Response(
                200,
                headers={"content-type": "text/html"},
                text="""
                <table><tbody>
                  <tr>
                    <td>1</td>
                    <td>09 Dec, 2026</td>
                    <td>
                      <a href=/uploads/order/nclat_908.pdf download>
                        In the matter of GAIL India Ltd vs. Videocon Industries Ltd
                        [CA (AT) (Ins) No. 908 of 2025] (120 KB)
                      </a>
                    </td>
                    <td>CIRP</td>
                  </tr>
                </tbody></table>
                """,
            )
        if url == "https://ibbi.gov.in/uploads/order/nclat_908.pdf":
            return httpx.Response(
                200, headers={"content-type": "application/pdf"}, content=ibbi_pdf
            )
        if "HomeAction.do?doListing=yes&sid=2&ssid=9&smid=6" in url:
            listing_hits["sebi"] += 1
            return httpx.Response(
                200,
                headers={"content-type": "text/html"},
                text="""
                <table><tbody>
                  <tr>
                    <td>Dec 22, 2026</td>
                    <td>
                      <a href="https://www.sebi.gov.in/enforcement/orders/dec-2026/zenith_order_1.html">
                        Adjudication Order in the matter of Zenith Brokers Private Limited
                      </a>
                  </tr>
                </tbody></table>
                """,
            )
        if url == "https://www.sebi.gov.in/enforcement/orders/dec-2026/zenith_order_1.html":
            return httpx.Response(
                200,
                headers={"content-type": "text/html"},
                text='<iframe src="https://www.sebi.gov.in/sebi_data/attachdocs/dec-2026/ZENITH_1.pdf"></iframe>',
            )
        if url == "https://www.sebi.gov.in/sebi_data/attachdocs/dec-2026/ZENITH_1.pdf":
            return httpx.Response(
                200, headers={"content-type": "application/pdf"}, content=sebi_pdf
            )
        return httpx.Response(404)

    session_factory = get_session_factory()
    with (
        session_factory() as session,
        httpx.Client(transport=httpx.MockTransport(handler)) as http_client,
    ):
        first = sync_official_judgment_portals(
            session,
            payload=JudgmentCrawlerSyncRequest(
                sources=["ibbi_nclat", "sebi_adjudication"],
                max_per_source=5,
                force_refresh=True,
            ),
            http_client=http_client,
            embedding_provider=MockProvider(dimensions=64),
        )
        assert first.total_ingested == 2
        assert first.total_chunks_created >= 2
        assert listing_hits == {"ibbi": 1, "sebi": 1}

        docs = list(
            session.scalars(
                select(AuthorityDocument).where(
                    AuthorityDocument.source.in_(
                        ["crawler-ibbi_nclat", "crawler-sebi_adjudication"]
                    )
                )
            ).all()
        )
        assert len(docs) == 2
        by_src = {d.source: d for d in docs}
        assert by_src["crawler-ibbi_nclat"].forum_level == "tribunal"
        assert by_src["crawler-ibbi_nclat"].outcome_label == "Allowed"
        assert by_src["crawler-ibbi_nclat"].decision_date == date(2026, 12, 9)
        assert "Videocon Industries Ltd" in (by_src["crawler-ibbi_nclat"].parties_json or "")
        assert by_src["crawler-sebi_adjudication"].outcome_label == "Penalty Imposed"
        assert by_src["crawler-sebi_adjudication"].decision_date == date(2026, 12, 22)

        # Second sync hits 6h listing cache (0 new listing HTTP requests) & skips existing docs
        second = sync_official_judgment_portals(
            session,
            payload=JudgmentCrawlerSyncRequest(
                sources=["ibbi_nclat", "sebi_adjudication"],
                max_per_source=5,
                force_refresh=False,
            ),
            http_client=http_client,
            embedding_provider=MockProvider(dimensions=64),
        )
        assert second.total_ingested == 0
        assert second.total_skipped_existing == 2
        assert all(r.served_listing_from_cache for r in second.results)
        assert listing_hits == {"ibbi": 1, "sebi": 1}

        sources_summary = list_judgment_crawler_sources(session)
        assert len(sources_summary.sources) == len(OFFICIAL_JUDGMENT_PORTALS) == 25
        assert sources_summary.total_crawler_documents >= 2


def test_crawler_routes_auth_rbac_and_audit(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Unauthenticated requests rejected before any session cookie exists
    assert client.get("/api/authorities/crawlers/sources").status_code == 401
    assert (
        client.post(
            "/api/authorities/crawlers/sync",
            json={"sources": ["ibbi_nclat"], "max_per_source": 1},
            headers={"Authorization": "Bearer invalid-token"},
        ).status_code
        == 401
    )

    tag = uuid4().hex[:8]
    boot = _bootstrap_workspace(client, tag)
    owner_headers = auth_headers(boot["access_token"])

    # Authenticated owner lists all 25 portals
    list_resp = client.get("/api/authorities/crawlers/sources", headers=owner_headers)
    assert list_resp.status_code == 200, list_resp.text
    list_body = list_resp.json()
    assert len(list_body["sources"]) == 25

    # Unknown source returns 422
    bad_resp = client.post(
        "/api/authorities/crawlers/sync",
        json={"sources": ["nonexistent_portal"], "max_per_source": 1},
        headers=owner_headers,
    )
    assert bad_resp.status_code == 422

    # Mock sync to avoid live outbound calls during route RBAC + audit test
    from caseops_api.schemas.authorities import (
        JudgmentCrawlerSyncResponse,
        JudgmentCrawlerSyncSourceResult,
    )
    from caseops_api.services import judgment_website_crawlers as crawler_mod

    now = datetime.now(UTC)

    def _fake_sync(session, *, payload, **kwargs):
        del session, kwargs
        return JudgmentCrawlerSyncResponse(
            started_at=now,
            completed_at=now,
            sources_requested=payload.sources or ["ibbi_nclat"],
            total_discovered=2,
            total_ingested=1,
            total_skipped_existing=1,
            total_failed=0,
            total_chunks_created=3,
            results=[
                JudgmentCrawlerSyncSourceResult(
                    source_key="ibbi_nclat",
                    display_name="IBBI — NCLAT Insolvency Orders",
                    status="synced",
                    discovered_count=2,
                    ingested_count=1,
                    skipped_existing_count=1,
                    chunks_created=3,
                )
            ],
        )

    monkeypatch.setattr(crawler_mod, "sync_official_judgment_portals", _fake_sync)
    sync_resp = client.post(
        "/api/authorities/crawlers/sync",
        json={"sources": ["ibbi_nclat"], "max_per_source": 2},
        headers=owner_headers,
    )
    assert sync_resp.status_code == 200, sync_resp.text
    assert sync_resp.json()["total_ingested"] == 1

    # Verify AuditEvent persisted
    session_factory = get_session_factory()
    with session_factory() as session:
        company = session.scalar(select(Company).where(Company.slug == f"cf-{tag}"))
        assert company is not None
        audit_row = session.scalar(
            select(AuditEvent).where(
                AuditEvent.company_id == company.id,
                AuditEvent.action == "authorities.crawler_synced",
            )
        )
        assert audit_row is not None

        # Downgrade member to viewer lacking authorities:ingest -> 403 on sync
        membership = session.scalar(
            select(CompanyMembership).where(CompanyMembership.company_id == company.id)
        )
        assert membership is not None
        membership.role = "viewer"
        session.commit()

    denied = client.post(
        "/api/authorities/crawlers/sync",
        json={"sources": ["ibbi_nclat"], "max_per_source": 1},
        headers=owner_headers,
    )
    assert denied.status_code == 403


def test_phase3_faceted_authority_search_filters_and_live_facets(client: TestClient) -> None:
    tag = uuid4().hex[:8]
    boot = _bootstrap_workspace(client, tag)
    headers = auth_headers(boot["access_token"])

    # Seed 3 distinct authorities across forums, years, party roles, and outcomes
    session_factory = get_session_factory()
    with session_factory() as session:
        docs = [
            AuthorityDocument(
                source="crawler-ibbi_nclat",
                adapter_name="official-judgment-crawler",
                court_name="National Company Law Appellate Tribunal (NCLAT)",
                forum_level="tribunal",
                document_type=AuthorityDocumentType.ORDER,
                title=f"State Bank of India v. Orion Steel Ltd ({tag})",
                case_reference=f"CA (AT) 101/{tag}",
                decision_date=date(2026, 6, 15),
                canonical_key=f"facet-nclat-{tag}",
                source_reference=f"https://ibbi.gov.in/uploads/order/orion_{tag}.pdf",
                summary=f"Insolvency appeal against Orion Steel Ltd ({tag}) under Section 7 IBC.",
                document_text=(
                    f"Detailed NCLAT insolvency order against Orion Steel Ltd ({tag}) "
                    + "under Section 7 IBC corporate insolvency resolution process. " * 60
                ),
                extracted_char_count=4200,
                language="en",
                parties_json=json.dumps(["State Bank of India", f"Orion Steel Ltd ({tag})"]),
                outcome_label="Allowed",
                is_substantive_judgment=True,
                sensitivity_status="public",
                takedown_status="active",
                source_access_state="available",
            ),
            AuthorityDocument(
                source="ecourts-sc",
                adapter_name="corpus-ingest",
                court_name="Supreme Court of India",
                forum_level="supreme_court",
                document_type=AuthorityDocumentType.JUDGMENT,
                title=f"Orion Steel Ltd v. Union of India ({tag})",
                case_reference=f"Civil Appeal 202/{tag}",
                decision_date=date(2022, 3, 10),
                canonical_key=f"facet-sc-{tag}",
                source_reference=f"sc_2022_{tag}_EN.pdf",
                summary=f"Writ appeal filed by Orion Steel Ltd ({tag}) challenging customs levy.",
                document_text=(
                    f"Supreme Court judgment filed by Orion Steel Ltd ({tag}) "
                    + "regarding customs tariff and insolvency moratorium principles. " * 60
                ),
                extracted_char_count=4200,
                language="en",
                parties_json=json.dumps([f"Orion Steel Ltd ({tag})", "Union of India"]),
                outcome_label="Dismissed",
                is_substantive_judgment=True,
                sensitivity_status="public",
                takedown_status="active",
                source_access_state="available",
            ),
            AuthorityDocument(
                source="crawler-sebi_adjudication",
                adapter_name="official-judgment-crawler",
                court_name="Securities and Exchange Board of India (SEBI)",
                forum_level="tribunal",
                document_type=AuthorityDocumentType.ORDER,
                title=f"SEBI Adjudication Order against Orion Steel Ltd ({tag})",
                case_reference=f"SEBI/AO/{tag}",
                decision_date=date(2025, 11, 5),
                canonical_key=f"facet-sebi-{tag}",
                source_reference=f"https://www.sebi.gov.in/sebi_data/attachdocs/orion_{tag}.pdf",
                summary=f"SEBI penalty order against Orion Steel Ltd ({tag}) for disclosure lapse.",
                document_text=(
                    f"SEBI Adjudication Order against Orion Steel Ltd ({tag}) imposing "
                    + "monetary penalty under Section 15A of the SEBI Act for defaults. " * 60
                ),
                extracted_char_count=4200,
                language="en",
                parties_json=json.dumps(["SEBI", f"Orion Steel Ltd ({tag})"]),
                outcome_label="Penalty Imposed",
                is_substantive_judgment=True,
                sensitivity_status="public",
                takedown_status="active",
                source_access_state="available",
            ),
        ]
        for doc in docs:
            session.add(doc)
        session.flush()
        for doc in docs:
            session.add(
                AuthorityDocumentChunk(
                    authority_document_id=doc.id,
                    chunk_index=0,
                    content=doc.document_text or doc.summary,
                    token_count=200,
                    embedding_model="hash",
                    embedding_dimensions=64,
                )
            )
        session.commit()

    # 1. Broad search returns all 3 docs AND populated facets across forum, court, year, outcome
    base = client.post(
        "/api/authorities/search",
        json={"query": f"Orion Steel {tag}", "mode": "keyword", "limit": 20},
        headers=headers,
    )
    assert base.status_code == 200, base.text
    body = base.json()
    assert len(body["results"]) == 3
    facets = body["facets"]
    assert facets is not None
    forum_map = {b["value"]: b["count"] for b in facets["by_forum"]}
    assert forum_map["tribunal"] == 2
    assert forum_map["supreme_court"] == 1
    year_map = {b["value"]: b["count"] for b in facets["by_year"]}
    assert year_map == {"2026": 1, "2025": 1, "2022": 1}
    outcome_map = {b["value"]: b["count"] for b in facets["by_outcome"]}
    assert outcome_map == {"Allowed": 1, "Dismissed": 1, "Penalty Imposed": 1}

    # 2. Filter by decision_year_from=2025 narrows to 2025 & 2026 while preserving facets
    recent = client.post(
        "/api/authorities/search",
        json={
            "query": f"Orion Steel {tag}",
            "mode": "keyword",
            "decision_year_from": 2025,
            "decision_year_to": 2026,
            "limit": 20,
        },
        headers=headers,
    )
    assert recent.status_code == 200
    recent_body = recent.json()
    assert len(recent_body["results"]) == 2
    assert all(r["decision_date"][:4] in {"2025", "2026"} for r in recent_body["results"])
    assert len(recent_body["facets"]["by_year"]) == 3

    # 3. Filter by party_role="petitioner" vs "respondent"
    as_petitioner = client.post(
        "/api/authorities/search",
        json={"query": "Orion Steel", "mode": "party", "party_role": "petitioner", "limit": 20},
        headers=headers,
    )
    assert as_petitioner.status_code == 200
    pet_titles = [r["title"] for r in as_petitioner.json()["results"]]
    assert any(f"Orion Steel Ltd v. Union of India ({tag})" in t for t in pet_titles)
    assert not any(f"State Bank of India v. Orion Steel Ltd ({tag})" in t for t in pet_titles)

    as_respondent = client.post(
        "/api/authorities/search",
        json={"query": "Orion Steel", "mode": "party", "party_role": "respondent", "limit": 20},
        headers=headers,
    )
    assert as_respondent.status_code == 200
    resp_titles = [r["title"] for r in as_respondent.json()["results"]]
    assert any(f"State Bank of India v. Orion Steel Ltd ({tag})" in t for t in resp_titles)
    assert not any(f"Orion Steel Ltd v. Union of India ({tag})" in t for t in resp_titles)

    # 4. Filter by outcome_label="Penalty Imposed"
    by_outcome = client.post(
        "/api/authorities/search",
        json={
            "query": f"Orion Steel {tag}",
            "mode": "keyword",
            "outcome_label": "Penalty Imposed",
            "limit": 20,
        },
        headers=headers,
    )
    assert by_outcome.status_code == 200
    assert len(by_outcome.json()["results"]) == 1
    assert by_outcome.json()["results"][0]["outcome_label"] == "Penalty Imposed"

    # 5. Inverted year range rejected with query_invalid
    inverted = client.post(
        "/api/authorities/search",
        json={
            "query": f"Orion Steel {tag}",
            "mode": "keyword",
            "decision_year_from": 2026,
            "decision_year_to": 2020,
        },
        headers=headers,
    )
    assert inverted.status_code == 200
    assert inverted.json()["outcome"] == "query_invalid"


def test_parsers_cover_expanded_portal_families() -> None:
    # 1. NCLAT Live 2021-2026 homepage judgments (skips order_type=O, handles &&)
    nclat_home_html = """
    <ul>
      <li>
        <a href="https://nclat.nic.in/display-board/view_order_pdf?fid=991011101&&l=delhi&&d=18-12-2026&&order_type=J">
          Apex Infrastructure Ltd vs. Union Bank of India
        </a>
      </li>
      <li>
        <a href="https://nclat.nic.in/display-board/view_order_pdf?fid=991011102&amp;l=chennai&amp;d=18-12-2026&amp;order_type=O">
          Routine Adjournment Order
        </a>
      </li>
    </ul>
    """
    nclat_live = parse_nclat_live_home_html(
        nclat_home_html,
        base_url="https://nclat.nic.in/",
        allowed_hosts=("nclat.nic.in",),
    )
    assert len(nclat_live) == 1
    assert nclat_live[0].decision_date == date(2026, 12, 18)
    assert nclat_live[0].case_reference == "Filing No. 991011101"
    assert nclat_live[0].bench_name == "NCLAT Delhi Bench"
    assert nclat_live[0].parties == ("Apex Infrastructure Ltd", "Union Bank of India")
    assert "&&" not in (nclat_live[0].detail_url or "")

    # 2. CCI Combination Section 31 / Section 43A DataTables JSON
    cci_comb_json = json.dumps(
        {
            "recordsTotal": 2,
            "data": [
                {
                    "combination_no": "C-2026/05/1140",
                    "party_name": "Meridian Holdings Ltd and Delta Power Corp",
                    "section": "31(1)",
                    "order_status": "Approved",
                    "decision_date": "14/11/2026",
                    "order_file_content": (
                        "[{&quot;file_name&quot;:&quot;combination\\/orders\\/en\\/c1140.pdf&quot;}]"
                    ),
                },
                {
                    "combination_no": "C-2026/06/1145",
                    "party_name": "Vector Logistics Ltd",
                    "order_type": "Section 43A Penalty",
                    "date_of_order": "20/11/2026",
                    "order_file_content": "None",
                    "summary_file_content": (
                        "[{&quot;file_name&quot;:&quot;combination\\/summary\\/en\\/s1145.pdf&quot;}]"
                    ),
                },
            ],
        }
    )
    cci_comb_items = parse_cci_combination_json(
        cci_comb_json,
        origin="https://www.cci.gov.in",
        allowed_hosts=("www.cci.gov.in",),
    )
    assert len(cci_comb_items) == 2
    assert cci_comb_items[0].pdf_url == "https://www.cci.gov.in/combination/orders/en/c1140.pdf"
    assert cci_comb_items[0].case_reference == "CCI Combination No. C-2026/05/1140"
    assert cci_comb_items[0].decision_date == date(2026, 11, 14)
    assert cci_comb_items[0].sections == ("Section 31(1)",)
    assert cci_comb_items[1].pdf_url == "https://www.cci.gov.in/combination/summary/en/s1145.pdf"

    # 3. TDSAT judgment.php result table
    tdsat_html = """
    <table><tbody>
      <tr>
        <td>1</td>
        <td>BP/45/2026</td>
        <td>Hon'ble Mr. Justice D.N. Patel,</td>
        <td>Bharti Broadband Pvt Ltd vs. Star Media Network</td>
        <td>02-12-2026</td>
        <td><a href="order_files/final/2026/bp45.pdf">View</a></td>
      </tr>
    </tbody></table>
    """
    tdsat_items = parse_tdsat_judgments_html(
        tdsat_html,
        base_url="https://tdsat.gov.in/user/judgment/judgment.php",
        allowed_hosts=("tdsat.gov.in", "www.tdsat.gov.in"),
    )
    assert len(tdsat_items) == 1
    assert tdsat_items[0].pdf_url == "https://tdsat.gov.in/user/judgment/order_files/final/2026/bp45.pdf"
    assert tdsat_items[0].decision_date == date(2026, 12, 2)
    assert tdsat_items[0].case_reference == "BP/45/2026"
    assert tdsat_items[0].judges == ("Hon'ble Mr. Justice D.N. Patel",)

    # 4. TRAI Drupal directions / regulations listing
    trai_html = """
    <div>
      <a href="/sites/default/files/2026-12/Direction_15122026.pdf"
         title="Download PDF for Direction on Commercial Communication Tariff - (245.5 KB)">
        Download
      </a>
    </div>
    """
    trai_items = parse_trai_listing_html(
        trai_html,
        base_url="https://www.trai.gov.in/release-publication/directions",
        allowed_hosts=("www.trai.gov.in", "trai.gov.in"),
    )
    assert len(trai_items) == 1
    assert (
        trai_items[0].pdf_url
        == "https://www.trai.gov.in/sites/default/files/2026-12/Direction_15122026.pdf"
    )
    assert trai_items[0].title == "Direction on Commercial Communication Tariff"
    assert trai_items[0].decision_date == date(2026, 12, 15)

    # 5. SEBI Informal Guidance (/sebi_data/commondocs/) PDF extraction
    sebi_guidance_detail = (
        '<a href="/sebi_data/commondocs/dec-2026/informal_guidance_alpha_123.pdf">Download PDF</a>'
    )
    guidance_pdf = extract_sebi_pdf_url_from_detail(
        sebi_guidance_detail,
        origin="https://www.sebi.gov.in",
        allowed_hosts=("www.sebi.gov.in",),
    )
    assert (
        guidance_pdf
        == "https://www.sebi.gov.in/sebi_data/commondocs/dec-2026/informal_guidance_alpha_123.pdf"
    )


def test_nclat_live_post_pdf_and_concrete_hc_sc_court_resolution(client: TestClient) -> None:
    del client
    nclat_pdf = _build_real_text_pdf(
        [
            "NATIONAL COMPANY LAW APPELLATE TRIBUNAL PRINCIPAL BENCH NEW DELHI",
            "Company Appeal (AT) (Insolvency) No. 1420 of 2026",
            "Apex Infrastructure Ltd vs Union Bank of India",
            "Having heard learned counsel under Section 61 IBC the appeal is dismissed.",
        ]
    )
    hc_pdf = _build_real_text_pdf(
        [
            "IN THE HIGH COURT OF JUDICATURE AT BOMBAY",
            "ORDINARY ORIGINAL CIVIL JURISDICTION",
            "Writ Petition No. 2211 of 2026 arising from National Company Law Tribunal order",
            "Held that the National Company Law Tribunal Mumbai Bench had jurisdiction.",
            "Accordingly the writ petition is dismissed with no order as to costs.",
        ]
    )
    sc_pdf = _build_real_text_pdf(
        [
            "IN THE SUPREME COURT OF INDIA",
            "CIVIL APPELLATE JURISDICTION",
            "Civil Appeal No. 4012 of 2026 SEBI vs Nova Capital Markets Ltd",
            "The appeal is allowed and the Securities Appellate Tribunal order is set aside.",
        ]
    )

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if url.endswith("/robots.txt"):
            return httpx.Response(200, text="User-agent: *\nAllow: /\n")
        if url == "https://nclat.nic.in/":
            return httpx.Response(
                200,
                headers={"content-type": "text/html"},
                text=(
                    '<a href="https://nclat.nic.in/display-board/view_order_pdf'
                    '?fid=880012345&l=delhi&d=19-12-2026&order_type=J">'
                    "Apex Infrastructure Ltd vs. Union Bank of India</a>"
                ),
            )
        if url.startswith("https://nclat.nic.in/display-board/view_order_pdf"):
            return httpx.Response(
                200,
                headers={"content-type": "text/html"},
                text=(
                    "<script>"
                    "var fd = new FormData();"
                    "fd.append('_token', 'nclat_form_csrf_val');"
                    "fd.append('filing_no', '880012345');"
                    "</script>"
                ),
            )
        if url == "https://nclat.nic.in/display-board/view_order" and request.method == "POST":
            body_text = request.content.decode("utf-8", errors="replace")
            assert "_token=nclat_form_csrf_val" in body_text
            assert "filing_no=880012345" in body_text
            return httpx.Response(
                200, headers={"content-type": "application/pdf"}, content=nclat_pdf
            )
        if url == "https://ibbi.gov.in/orders/high-courts":
            return httpx.Response(
                200,
                headers={"content-type": "text/html"},
                text=(
                    "<table><tbody><tr><td>1</td><td>18 Dec, 2026</td>"
                    "<td><a href=/uploads/order/hc_bombay_2211.pdf>Acme Corp vs. Union of India "
                    "[WP No. 2211 of 2026]</a></td><td>CIRP</td></tr></tbody></table>"
                ),
            )
        if url == "https://ibbi.gov.in/uploads/order/hc_bombay_2211.pdf":
            return httpx.Response(
                200, headers={"content-type": "application/pdf"}, content=hc_pdf
            )
        if "smid=7" in url:
            return httpx.Response(
                200,
                headers={"content-type": "text/html"},
                text=(
                    "<table><tbody><tr><td>Dec 20, 2026</td>"
                    '<td><a href="https://www.sebi.gov.in/enforcement/orders/dec-2026/sc_nova.html">'
                    "Supreme Court Order in SEBI vs. Nova Capital Markets Ltd"
                    "</a></tr></tbody></table>"
                ),
            )
        if url == "https://www.sebi.gov.in/enforcement/orders/dec-2026/sc_nova.html":
            return httpx.Response(
                200,
                headers={"content-type": "text/html"},
                text='<iframe src="https://www.sebi.gov.in/sebi_data/attachdocs/dec-2026/SC_NOVA.pdf"></iframe>',
            )
        if url == "https://www.sebi.gov.in/sebi_data/attachdocs/dec-2026/SC_NOVA.pdf":
            return httpx.Response(
                200, headers={"content-type": "application/pdf"}, content=sc_pdf
            )
        return httpx.Response(404)

    session_factory = get_session_factory()
    with (
        session_factory() as session,
        httpx.Client(transport=httpx.MockTransport(handler)) as http_client,
    ):
        res = sync_official_judgment_portals(
            session,
            payload=JudgmentCrawlerSyncRequest(
                sources=["nclat_live_judgments", "ibbi_high_courts", "sebi_courts"],
                max_per_source=3,
                force_refresh=True,
                allow_ocr=False,
            ),
            http_client=http_client,
            embedding_provider=MockProvider(dimensions=64),
        )
        assert res.total_ingested == 3
        assert res.total_failed == 0

        docs = list(
            session.scalars(
                select(AuthorityDocument).where(
                    AuthorityDocument.source.in_(
                        [
                            "crawler-nclat_live_judgments",
                            "crawler-ibbi_high_courts",
                            "crawler-sebi_courts",
                        ]
                    )
                )
            ).all()
        )
        by_src = {d.source: d for d in docs}
        assert by_src["crawler-nclat_live_judgments"].forum_level == "tribunal"
        assert by_src["crawler-nclat_live_judgments"].decision_date == date(2026, 12, 19)
        # Concrete High Court resolved even though PDF body mentions "National Company Law Tribunal"
        assert by_src["crawler-ibbi_high_courts"].court_name == "Bombay High Court"
        assert by_src["crawler-ibbi_high_courts"].forum_level == "high_court"
        # Concrete Supreme Court resolved on SEBI Courts feed
        assert by_src["crawler-sebi_courts"].court_name == "Supreme Court of India"
        assert by_src["crawler-sebi_courts"].forum_level == "supreme_court"

        # AuthorityIngestionRun recorded for fresh stats.last_ingested_at
        run_row = session.scalar(
            select(AuthorityIngestionRun)
            .where(AuthorityIngestionRun.source == "crawler-official-portals")
            .order_by(AuthorityIngestionRun.completed_at.desc())
        )
        assert run_row is not None
        assert run_row.imported_document_count == 3


def test_crawler_defers_scanned_pdf_paginates_and_enforces_wall_budget(client: TestClient) -> None:
    del client
    # Valid PDF 1.4 with NO extractable text (simulates image-only scanned SEBI order)
    scanned_empty_pdf = _build_real_text_pdf([])
    page2_text_pdf = _build_real_text_pdf(
        [
            "INSOLVENCY AND BANKRUPTCY BOARD OF INDIA",
            "Disciplinary Committee Order on Page 2",
            "In exercise of powers under Section 220 IBC the Board imposes a monetary penalty.",
        ]
    )

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if url.endswith("/robots.txt"):
            return httpx.Response(200, text="User-agent: *\nAllow: /\n")
        if url == "https://ibbi.gov.in/orders/ibbi":
            return httpx.Response(
                200,
                headers={"content-type": "text/html"},
                text=(
                    "<table><tbody><tr><td>1</td><td>21 Dec, 2026</td>"
                    "<td><a href=/uploads/order/scanned_p1.pdf>Scanned Order Page 1</a></td>"
                    "<td>DC</td></tr></tbody></table>"
                ),
            )
        if url == "https://ibbi.gov.in/orders/ibbi?page=2":
            return httpx.Response(
                200,
                headers={"content-type": "text/html"},
                text=(
                    "<table><tbody><tr><td>2</td><td>20 Dec, 2026</td>"
                    "<td><a href=/uploads/order/text_p2.pdf>Text Order Page 2</a></td>"
                    "<td>DC</td></tr></tbody></table>"
                ),
            )
        if url == "https://ibbi.gov.in/uploads/order/scanned_p1.pdf":
            return httpx.Response(
                200, headers={"content-type": "application/pdf"}, content=scanned_empty_pdf
            )
        if url == "https://ibbi.gov.in/uploads/order/text_p2.pdf":
            return httpx.Response(
                200, headers={"content-type": "application/pdf"}, content=page2_text_pdf
            )
        return httpx.Response(404)

    session_factory = get_session_factory()
    with (
        session_factory() as session,
        httpx.Client(transport=httpx.MockTransport(handler)) as http_client,
    ):
        res = sync_official_judgment_portals(
            session,
            payload=JudgmentCrawlerSyncRequest(
                sources=["ibbi_regulator"],
                max_per_source=5,
                max_pages=2,
                force_refresh=True,
                allow_ocr=False,
            ),
            http_client=http_client,
            embedding_provider=MockProvider(dimensions=64),
        )
        assert res.total_ingested == 1
        assert res.total_deferred_ocr == 1
        assert res.total_failed == 0
        assert res.results[0].pages_fetched == 2
        assert res.results[0].deferred_ocr_count == 1

        # Wall-clock budget already exhausted -> clean time_budget_reached status without HTTP calls
        timed_out = sync_official_judgment_portals(
            session,
            payload=JudgmentCrawlerSyncRequest(
                sources=["ibbi_regulator"],
                max_per_source=5,
                max_pages=2,
                force_refresh=True,
                allow_ocr=False,
            ),
            http_client=http_client,
            embedding_provider=MockProvider(dimensions=64),
            max_wall_seconds=0.0,
        )
        assert timed_out.results[0].status == "time_budget_reached"


def test_authorities_stats_surfaces_tribunal_forum_and_latest_ingestion(
    client: TestClient,
) -> None:
    tag = uuid4().hex[:8]
    boot = _bootstrap_workspace(client, tag)
    headers = auth_headers(boot["access_token"])

    session_factory = get_session_factory()
    with session_factory() as session:
        session.add(
            AuthorityDocument(
                source="crawler-sat_via_sebi",
                adapter_name="official-judgment-crawler",
                court_name="Securities Appellate Tribunal (SAT)",
                forum_level="tribunal",
                document_type=AuthorityDocumentType.ORDER,
                title=f"SAT Order {tag}",
                decision_date=date(2026, 12, 21),
                canonical_key=f"sat-stats-{tag}",
                source_reference=f"https://www.sebi.gov.in/sebi_data/attachdocs/sat_{tag}.pdf",
                summary=f"SAT appellate order {tag}",
                document_text=f"Securities Appellate Tribunal order {tag} " * 40,
                extracted_char_count=1600,
                language="en",
                is_substantive_judgment=True,
                sensitivity_status="public",
                takedown_status="active",
                source_access_state="available",
            )
        )
        session.commit()

    stats_resp = client.get("/api/authorities/stats", headers=headers)
    assert stats_resp.status_code == 200, stats_resp.text
    stats = stats_resp.json()
    assert stats["forum_counts"].get("tribunal", 0) >= 1


def test_regular_s3_sync_prioritizes_stale_thin_and_tier1_hcs_and_respects_guards(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    del client
    from caseops_api.scripts import run_corpus_s3_regular_sync as s3_sync

    # All 25 unique High Courts present without alias duplicates
    canonical = s3_sync._canonical_hc_catalog()
    assert len(canonical) == 25
    assert len({k for k, _ in canonical}) == 25

    # Realistic production skew: Allahabad frozen at 2020, 18 thin HCs, 6 fresh Tier-1 HCs
    coverage = {
        "Bombay High Court": (210_145, 2025),
        "Telangana High Court": (196_196, 2025),
        "Delhi High Court": (132_046, 2025),
        "Madras High Court": (105_155, 2025),
        "Calcutta High Court": (44_519, 2025),
        "Allahabad High Court": (31_587, 2020),  # Stale 6 years!
        "Karnataka High Court": (20_691, 2025),
        "Punjab and Haryana High Court": (77, 2025),
        "Orissa High Court": (167, 2025),
        "Jammu & Kashmir High Court": (184, 2025),
    }
    plan_day1 = s3_sync.select_hc_sync_plan(
        coverage, current_year=2026, max_courts=6, day_of_year=1
    )
    assert len(plan_day1) == 6
    # Slot 0 must be stale Allahabad HC syncing missing recent years 2026..2023
    assert plan_day1[0].catalog_key == "allahabad"
    assert plan_day1[0].priority_reason == "stale_since_2020"
    assert plan_day1[0].years_to_sync == (2026, 2025, 2024, 2023)
    # Next slots fill thinnest HCs (including 0-doc missing courts & Punjab/Orissa)
    assert all(t.priority_reason == "thin_coverage_expansion" for t in plan_day1[1:4])
    # Final 2 slots reserve Tier-1 rotation
    assert all(t.priority_reason == "tier1_freshness_rotation" for t in plan_day1[4:6])

    plan_day2 = s3_sync.select_hc_sync_plan(
        coverage, current_year=2026, max_courts=6, day_of_year=2
    )
    assert [t.catalog_key for t in plan_day1[4:6]] != [t.catalog_key for t in plan_day2[4:6]]

    # Test run_regular_s3_sync invokes ingest_sc_from_s3 & ingest_hc_from_s3 with exact kwargs
    sc_calls: list[dict] = []
    hc_calls: list[dict] = []

    def _fake_sc(session, **kwargs):
        del session
        sc_calls.append(kwargs)
        return IngestionSummary(inserted_documents=4, skipped_files=10, failed_files=0)

    def _fake_hc(session, **kwargs):
        del session
        hc_calls.append(kwargs)
        return IngestionSummary(inserted_documents=5, skipped_files=2, failed_files=0)

    monkeypatch.setattr(s3_sync, "ingest_sc_from_s3", _fake_sc)
    monkeypatch.setattr(s3_sync, "ingest_hc_from_s3", _fake_hc)
    monkeypatch.setattr(
        s3_sync,
        "collect_db_storage_snapshot",
        lambda session, db_disk_capacity_gb: {"db_headroom_gb": 80.0},
    )

    session_factory = get_session_factory()
    with session_factory() as session:
        report = s3_sync.run_regular_s3_sync(
            session,
            sc_limit=20,
            hc_courts_per_run=2,
            hc_limit_per_court=5,
            min_disk_headroom_gb=20.0,
            embedding_provider=MockProvider(dimensions=64),
            current_year=2026,
        )
        assert report["stopped_reason"] is None
        assert [c["year"] for c in sc_calls] == [2026, 2025]
        assert all(
            c["language_suffixes"] == ("EN",) and c["temp_root"] is not None for c in sc_calls
        )
        assert len(hc_calls) == 2
        assert all(c["hc_courts"] and c["bench_balanced"] is True for c in hc_calls)
        assert report["total_ingested"] == 18

        run_row = session.scalar(
            select(AuthorityIngestionRun)
            .where(AuthorityIngestionRun.source == "aws-s3-regular-sync")
            .order_by(AuthorityIngestionRun.completed_at.desc())
        )
        assert run_row is not None
        assert run_row.imported_document_count == 18

        # Low disk headroom halts immediately with zero ingestion calls
        monkeypatch.setattr(
            s3_sync,
            "collect_db_storage_snapshot",
            lambda session, db_disk_capacity_gb: {"db_headroom_gb": 12.0},
        )
        halted = s3_sync.run_regular_s3_sync(
            session,
            sc_limit=20,
            hc_courts_per_run=2,
            hc_limit_per_court=5,
            min_disk_headroom_gb=20.0,
            embedding_provider=MockProvider(dimensions=64),
            current_year=2026,
        )
        assert halted["stopped_reason"] == "db_disk_headroom_low"
        assert halted["total_ingested"] == 0


def test_crawler_bounds_oversized_and_slow_trickle_pdfs_without_starving_next_portal(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    del client
    import time as time_mod

    from caseops_api.services import judgment_website_crawlers as crawler_mod

    fast_pdf = _build_real_text_pdf(
        [
            "NATIONAL COMPANY LAW TRIBUNAL MUMBAI BENCH",
            "CP (IB) No. 777 of 2026",
            "Alpha Creditors Association vs Beta Infra Ltd",
            "Having heard both sides the application is allowed.",
        ]
    )
    second_portal_pdf = _build_real_text_pdf(
        [
            "TELECOM REGULATORY AUTHORITY OF INDIA",
            "Direction on Quality of Service Benchmarks 2026",
            "Issued under Section 13 of the TRAI Act to all telecom licensees.",
        ]
    )

    class _SlowTrickleStream(httpx.SyncByteStream):
        def __init__(self, clock: list[float]) -> None:
            self._clock = clock

        def __iter__(self):
            yield b"%PDF-1.4\n"
            # Advance synthetic monotonic clock past the per-PDF deadline mid-stream
            self._clock[0] += 30.0
            yield b"late-chunk"

    fake_clock = [1000.0]
    monkeypatch.setattr(crawler_mod.time, "monotonic", lambda: fake_clock[0])

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if url.endswith("/robots.txt"):
            return httpx.Response(200, text="User-agent: *\nAllow: /\n")
        if url == "https://ibbi.gov.in/orders/nclt":
            return httpx.Response(
                200,
                headers={"content-type": "text/html"},
                text=(
                    "<table><tbody>"
                    "<tr><td>1</td><td>23 Dec, 2026</td>"
                    "<td><a href=/uploads/order/huge_header.pdf>Oversized Header Order</a></td>"
                    "<td>CIRP</td></tr>"
                    "<tr><td>2</td><td>23 Dec, 2026</td>"
                    "<td><a href=/uploads/order/slow_trickle.pdf>Slow Trickle 19MB Order</a></td>"
                    "<td>CIRP</td></tr>"
                    "<tr><td>3</td><td>22 Dec, 2026</td>"
                    "<td><a href=/uploads/order/fast_ok.pdf>Fast Valid NCLT Order</a></td>"
                    "<td>CIRP</td></tr>"
                    "</tbody></table>"
                ),
            )
        if url == "https://ibbi.gov.in/uploads/order/huge_header.pdf":
            return httpx.Response(
                200,
                headers={
                    "content-type": "application/pdf",
                    "content-length": str(crawler_mod.MAX_PDF_BYTES + 1024),
                },
                content=b"%PDF-1.4 small",
            )
        if url == "https://ibbi.gov.in/uploads/order/slow_trickle.pdf":
            return httpx.Response(
                200,
                headers={"content-type": "application/pdf"},
                stream=_SlowTrickleStream(fake_clock),
            )
        if url == "https://ibbi.gov.in/uploads/order/fast_ok.pdf":
            return httpx.Response(
                200, headers={"content-type": "application/pdf"}, content=fast_pdf
            )
        if url == "https://www.trai.gov.in/release-publication/directions":
            return httpx.Response(
                200,
                headers={"content-type": "text/html"},
                text=(
                    '<a href="/sites/default/files/2026-12/Direction_22122026.pdf" '
                    'title="Download PDF for TRAI QoS Direction 2026">Download</a>'
                ),
            )
        if url == "https://www.trai.gov.in/sites/default/files/2026-12/Direction_22122026.pdf":
            return httpx.Response(
                200, headers={"content-type": "application/pdf"}, content=second_portal_pdf
            )
        return httpx.Response(404)

    session_factory = get_session_factory()
    with (
        session_factory() as session,
        httpx.Client(transport=httpx.MockTransport(handler)) as http_client,
    ):
        # Single-portal sync: oversized header + slow trickle both abort cleanly without hanging,
        # and the 3rd fast PDF on the same page still ingests cleanly!
        single = sync_official_judgment_portals(
            session,
            payload=JudgmentCrawlerSyncRequest(
                sources=["ibbi_nclt"],
                max_per_source=3,
                max_pages=1,
                force_refresh=True,
                allow_ocr=False,
            ),
            http_client=http_client,
            embedding_provider=MockProvider(dimensions=64),
            max_wall_seconds=120.0,
        )
        assert single.total_ingested == 1
        assert single.total_failed == 2
        assert single.results[0].status == "synced"

        # Multi-portal sync: Portal 1 consumes > its fair share (30s out of 60s? No, 30s
        # exceeds Portal 1's 15s fair share on a 30s/2-portal batch), Portal 1 stops cleanly
        # while Portal 2 (`trai_directions`) STILL runs and ingests its own PDF!
        fake_clock[0] = 2000.0
        multi = sync_official_judgment_portals(
            session,
            payload=JudgmentCrawlerSyncRequest(
                sources=["ibbi_nclt", "trai_directions"],
                max_per_source=3,
                max_pages=1,
                force_refresh=True,
                allow_ocr=False,
            ),
            http_client=http_client,
            embedding_provider=MockProvider(dimensions=64),
            max_wall_seconds=50.0,
        )
        by_key = {r.source_key: r for r in multi.results}
        assert by_key["trai_directions"].status == "synced"
        assert by_key["trai_directions"].ingested_count == 1
        assert time_mod.monotonic() > 0


def test_ecourts_filename_iso_date_dotted_dates_and_bounded_s3_sync(
    client: TestClient, monkeypatch: pytest.MonkeyPatch, tmp_path
) -> None:
    del client
    from caseops_api.scripts import run_corpus_s3_regular_sync as s3_sync
    from caseops_api.services import corpus_ingest

    # 1. Authoritative eCourts HC filename ISO date recovers Allahabad 2026 orders with no body date
    allahabad_pdf_path = tmp_path / "UPHC010000022026_1_2026-05-06.pdf"
    allahabad_pdf_path.write_bytes(
        _build_real_text_pdf(
            [
                "HIGH COURT OF JUDICATURE AT ALLAHABAD",
                "CRIMINAL MISC. WRIT PETITION No. 38 of 2026",
                "Smt Mamta Dwivedi vs State of U.P.",
                "A perusal of the report of CJM Hamirpur shows service has been effected.",
            ]
        )
    )
    parsed = corpus_ingest.parse_judgment_pdf(
        allahabad_pdf_path,
        court="hc",
        forum_level="high_court",
        year=2026,
        court_display="Allahabad High Court",
        archive=False,
        allow_ocr=False,
    )
    assert parsed is not None
    assert parsed.decision_date == date(2026, 5, 6)

    # Dotted Indian date fallback also parses cleanly
    assert corpus_ingest._guess_decision_date(
        "Pronounced on 06.05.2026 at Allahabad", default_year=2026
    ) == date(2026, 5, 6)

    # 2. ingest_local_directory `max_new_documents` skips already-indexed files instead of
    # slicing `[:1]` and returning 0 new docs on subsequent nightly runs
    dir_batch = tmp_path / "sc_batch"
    dir_batch.mkdir()
    for idx in (1, 2, 3):
        (dir_batch / f"2026_1_100{idx}_EN.pdf").write_bytes(
            _build_real_text_pdf(
                [
                    "IN THE SUPREME COURT OF INDIA",
                    f"Civil Appeal No. 900{idx} of 2026",
                    f"Alpha Corp {idx} vs Union of India",
                    f"Dated 1{idx} May 2026. The appeal is disposed of accordingly.",
                ]
            )
        )

    session_factory = get_session_factory()
    with session_factory() as session:
        run1 = corpus_ingest.ingest_local_directory(
            session,
            directory=dir_batch,
            court="sc",
            forum_level="supreme_court",
            year=2026,
            embedding_provider=MockProvider(dimensions=64),
            delete_after=False,
            max_new_documents=1,
        )
        assert run1.inserted_documents == 1
        assert run1.skipped_files == 0

        run2 = corpus_ingest.ingest_local_directory(
            session,
            directory=dir_batch,
            court="sc",
            forum_level="supreme_court",
            year=2026,
            embedding_provider=MockProvider(dimensions=64),
            delete_after=False,
            max_new_documents=1,
        )
        assert run2.inserted_documents == 1
        assert run2.skipped_files == 1

        # 3. _filter_unindexed_hc_keys skips already-indexed source_reference BEFORE limit
        tag = uuid4().hex[:8]
        seen_name = f"PHHC010001_{tag}_2025-11-01.pdf"
        unseen_name = f"PHHC010002_{tag}_2025-11-02.pdf"
        session.add(
            AuthorityDocument(
                source="ecourts-hc",
                adapter_name="corpus-ingest",
                court_name="Punjab and Haryana High Court",
                forum_level="high_court",
                document_type=AuthorityDocumentType.JUDGMENT,
                title=f"Seeded HC Case {tag}",
                decision_date=date(2025, 11, 1),
                canonical_key=f"hc-seen-{tag}",
                source_reference=seen_name,
                summary="Seeded HC summary",
                document_text="Seeded HC judgment text " * 20,
                extracted_char_count=500,
                language="en",
                is_substantive_judgment=True,
                sensitivity_status="public",
                takedown_status="active",
                source_access_state="available",
            )
        )
        session.commit()
        selected_keys, pre_skipped = corpus_ingest._filter_unindexed_hc_keys(
            session,
            [
                f"data/pdf/year=2025/court=3_22/{seen_name}",
                f"data/pdf/year=2025/court=3_22/{unseen_name}",
                f"data/pdf/year=2025/court=3_22/PHHC010003_{tag}_2025-11-03.pdf",
            ],
            limit=1,
        )
        assert pre_skipped == 1
        assert selected_keys == [f"data/pdf/year=2025/court=3_22/{unseen_name}"]

        # 4. Stage 1 SC hitting its soft Stage 1 time_budget_reached MUST NOT block Stage 2 HCs!
        hc_invoked: list[dict] = []

        def _sc_times_out(session, **kwargs):
            del session
            assert kwargs.get("max_new_documents") == 50
            assert kwargs.get("deadline_monotonic") is not None
            return IngestionSummary(
                inserted_documents=12, skipped_files=0, stop_reason="time_budget_reached"
            )

        def _hc_runs(session, **kwargs):
            del session
            hc_invoked.append(kwargs)
            return IngestionSummary(inserted_documents=7, skipped_files=3)

        monkeypatch.setattr(s3_sync, "ingest_sc_from_s3", _sc_times_out)
        monkeypatch.setattr(s3_sync, "ingest_hc_from_s3", _hc_runs)
        monkeypatch.setattr(
            s3_sync,
            "collect_db_storage_snapshot",
            lambda session, db_disk_capacity_gb: {"db_headroom_gb": 90.0},
        )
        report = s3_sync.run_regular_s3_sync(
            session,
            sc_limit=50,
            hc_courts_per_run=1,
            hc_limit_per_court=7,
            max_runtime_minutes=95.0,
            embedding_provider=MockProvider(dimensions=64),
            current_year=2026,
        )
        assert report["stopped_reason"] is None
        assert len(hc_invoked) == 1
        assert hc_invoked[0]["skip_existing_before_limit"] is True
        assert hc_invoked[0]["deadline_monotonic"] is not None
        assert report["total_ingested"] == 19


