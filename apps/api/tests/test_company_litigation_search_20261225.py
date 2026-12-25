"""Phase 1 regression tests: Dedicated Company & Litigant Litigation Search."""

from __future__ import annotations

import json
from datetime import date
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    AuthorityDocument,
    AuthorityDocumentType,
    Company,
    CompanyMembership,
    Matter,
    OfficialCauseListEntry,
    OfficialCauseListSnapshot,
    TrackedCase,
    TrackedCaseBookmark,
)
from caseops_api.db.session import get_session_factory
from caseops_api.schemas.case_tracking import CompanyLitigationSearchRequest
from caseops_api.services.case_tracking_providers import (
    CaseSearchQuery,
    EcourtsIndiaApiProvider,
    ProviderCaseSnapshot,
    ProviderPagedSearchResult,
)
from caseops_api.services.company_litigation_search import (
    classify_party_role,
    export_company_litigation_csv,
    normalize_entity_variants,
    search_company_litigation,
)
from caseops_api.services.session_context import SessionContext
from tests.test_auth_company import auth_headers


def _bootstrap_workspace(client: TestClient, tag: str) -> dict:
    resp = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": f"LitSearch {tag}",
            "company_slug": f"ls-{tag}",
            "company_type": "law_firm",
            "owner_full_name": f"Owner {tag}",
            "owner_email": f"owner-{tag}@litsearch.example",
            "owner_password": "LitSearchPassword123!",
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


def test_normalize_entity_variants_and_party_role_classification() -> None:
    variants = normalize_entity_variants("M/s. Apex Solar Private Limited", aliases=["Apex Energy"])
    assert "Apex Solar" in variants
    assert "Apex Solar Pvt Ltd" in variants
    assert "Apex Solar Private Limited" in variants
    assert "Apex Energy" in variants

    role_against, pet, resp, matched = classify_party_role(
        variants=variants,
        petitioners=[],
        respondents=[],
        case_title="State Bank of India vs Apex Solar Pvt Ltd",
    )
    assert role_against == "filed_against"
    assert pet == ["State Bank of India"]
    assert resp == ["Apex Solar Pvt Ltd"]
    assert matched

    role_by, _, _, _ = classify_party_role(
        variants=variants,
        petitioners=["Apex Solar Private Limited"],
        respondents=["Union of India"],
        case_title="Apex Solar Private Limited vs Union of India",
    )
    assert role_by == "filed_by"

    role_both, _, _, _ = classify_party_role(
        variants=variants,
        petitioners=["Apex Solar"],
        respondents=["Apex Energy"],
        case_title="Apex Solar vs Apex Energy",
    )
    assert role_both == "both"

    role_mentioned, _, _, _ = classify_party_role(
        variants=variants,
        petitioners=["Ramesh Kumar"],
        respondents=["Municipal Corporation"],
        case_title="Ramesh Kumar vs Municipal Corporation (Re: Apex Solar)",
    )
    assert role_mentioned == "mentioned"


def test_ecourts_provider_search_cases_paged_forwards_filters_and_paging() -> None:
    captured_params: list[dict[str, str]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/api/partner/search"
        captured_params.append(dict(request.url.params))
        return httpx.Response(
            200,
            json={
                "data": {
                    "totalHits": 142,
                    "hasNextPage": True,
                    "results": [
                        {
                            "cnr": "MHHC010012342024",
                            "caseNumber": "WP/1234/2024",
                            "caseType": "WP",
                            "courtName": "High Court of Bombay",
                            "courtCode": "MHHC01",
                            "state": "Maharashtra",
                            "caseStatus": "PENDING",
                            "petitioners": ["Vendor Corp"],
                            "respondents": ["Reliance Industries Limited"],
                            "advocates": ["Adv. A. Mehta"],
                            "judge": "Justice R. Kulkarni",
                            "filingDate": "2024-03-14",
                            "nextHearingDate": "2027-01-15",
                            "acts": ["Insolvency and Bankruptcy Code"],
                        }
                    ],
                }
            },
        )

    provider = EcourtsIndiaApiProvider(
        base_url="https://webapi.ecourtsindia.com",
        token="test-token",
        transport=httpx.MockTransport(handler),
    )
    paged = provider.search_cases_paged(
        query=CaseSearchQuery(
            query="Reliance Industries",
            state="Maharashtra",
            page=2,
            page_size=25,
            case_status="PENDING",
            court_types="high_court",
            case_type="WP",
            advocate_name="Mehta",
            judge_name="Kulkarni",
            filing_date_from="2024-01-01",
            filing_date_to="2024-12-31",
            acts="Insolvency",
        )
    )
    assert paged.total_hits == 142
    assert paged.has_next_page is True
    assert paged.page == 2
    assert paged.page_size == 25
    assert len(paged.snapshots) == 1
    snap = paged.snapshots[0]
    assert snap.cnr_number == "MHHC010012342024"
    assert snap.metadata.get("petitioners") == ["Vendor Corp"]
    assert snap.metadata.get("respondents") == ["Reliance Industries Limited"]
    assert snap.metadata.get("state") == "Maharashtra"
    assert captured_params[0]["page"] == "2"
    assert captured_params[0]["pageSize"] == "25"
    assert captured_params[0]["caseStatus"] == "PENDING"
    assert captured_params[0]["courtTypes"] == "high_court"
    assert captured_params[0]["caseTypes"] == "WP"
    assert captured_params[0]["advocates"] == "Mehta"
    assert captured_params[0]["judges"] == "Kulkarni"
    assert captured_params[0]["filingDateFrom"] == "2024-01-01"
    assert captured_params[0]["filingDateTo"] == "2024-12-31"
    assert captured_params[0]["acts"] == "Insolvency"


class _FakePagedProvider:
    provider_key = "ecourtsindia"
    base_url = "https://webapi.ecourtsindia.com"
    transport = object()

    def __init__(self, snapshots: list[ProviderCaseSnapshot], *, total_hits: int, has_next: bool):
        self._snapshots = snapshots
        self._total_hits = total_hits
        self._has_next = has_next
        self.call_count = 0

    def search_cases_paged(self, *, query: CaseSearchQuery) -> ProviderPagedSearchResult:
        self.call_count += 1
        return ProviderPagedSearchResult(
            snapshots=list(self._snapshots),
            total_hits=self._total_hits,
            has_next_page=self._has_next,
            page=query.page,
            page_size=query.page_size,
        )

    def search_cases(self, *, query: CaseSearchQuery) -> list[ProviderCaseSnapshot]:
        return self.search_cases_paged(query=query).snapshots

    def get_case_by_cnr(self, *, cnr: str) -> ProviderCaseSnapshot:  # pragma: no cover
        raise NotImplementedError

    def refresh_cases(self, *, cnrs: list[str]):  # pragma: no cover
        raise NotImplementedError


def test_unified_company_search_dedupe_facets_caching_and_csv_export(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    tag = uuid4().hex[:8]
    _bootstrap_workspace(client, tag)
    monkeypatch.setenv("CASEOPS_CASE_TRACKING_ENABLED", "true")
    get_settings.cache_clear()

    shared_cnr = "DLHC010099992024"
    session = get_session_factory()()
    try:
        ctx = _owner_context(session, f"ls-{tag}")

        # 1. Workspace Matter matching same CNR as live eCourts (dedupe & keep link).
        matter = Matter(
            company_id=ctx.company.id,
            matter_code=f"MAT-{tag}",
            title="Acme Suppliers vs Zenith Infra Limited",
            client_name="Acme Suppliers",
            opposing_party="Zenith Infra Limited",
            practice_area="Commercial Litigation",
            court_name="High Court of Delhi",
            forum_level="high_court",
            case_number="CS(COMM)/401/2024",
            cnr_number=shared_cnr,
            status="active",
            is_active=True,
            next_hearing_on=date(2027, 2, 10),
        )
        session.add(matter)
        session.flush()

        # 2. Official Cause-List Entry (direct free court crawler).
        snap = OfficialCauseListSnapshot(
            company_id=ctx.company.id,
            court_name="National Company Law Appellate Tribunal",
            normalized_court_name="national company law appellate tribunal",
            listing_date=date(2027, 1, 20),
            list_type="daily",
            source_name="NCLAT Official Portal",
            source_url="https://nclat.nic.in/cause-list",
        )
        session.add(snap)
        session.flush()
        session.add(
            OfficialCauseListEntry(
                company_id=ctx.company.id,
                snapshot_id=snap.id,
                listing_date=date(2027, 1, 20),
                case_number="CA(AT)(Ins)/88/2025",
                case_type="CA(AT)(Ins)",
                case_year=2025,
                case_title="Financial Creditor Bank vs Zenith Infra Ltd",
                item_number="14",
                judge_name="Justice Ashok Bhushan",
                match_status="unmatched",
            )
        )

        # 3. Judgments Corpus row (company is Petitioner -> filed_by).
        session.add(
            AuthorityDocument(
                source="indian_hc_aws_open_data",
                adapter_name="hc_test",
                court_name="High Court of Bombay",
                forum_level="high_court",
                document_type=AuthorityDocumentType.JUDGMENT.value,
                title="Zenith Infra Limited vs Union of India",
                case_reference="WP/910/2023",
                case_number="WP/910/2023",
                decision_date=date(2023, 11, 5),
                canonical_key=f"test-zenith-{tag}",
                summary="Tax writ petition decided.",
                parties_json=json.dumps(
                    {
                        "petitioners": ["Zenith Infra Limited"],
                        "respondents": ["Union of India"],
                    }
                ),
                judges_json=json.dumps(["Justice G.S. Kulkarni"]),
                sections_cited_json=json.dumps(["Section 73 CGST Act"]),
                outcome_label="Allowed",
                source_access_state="available",
                takedown_status="active",
                sensitivity_status="public",
            )
        )

        # 4. Tracked Case bookmark (unique CNR).
        tracked = TrackedCase(
            company_id=ctx.company.id,
            provider="ecourtsindia",
            identity_key="cnr:MHMM010077772025",
            cnr_number="MHMM010077772025",
            normalized_cnr_number="MHMM010077772025",
            case_number="COMS/77/2025",
            court_name="City Civil Court Mumbai",
            case_title="=SUM(1,1) Vendor vs Zenith Infra Pvt Ltd",
            party_names_json=["=SUM(1,1) Vendor", "Zenith Infra Pvt Ltd"],
            current_status="Pending",
            metadata_json={
                "petitioners": ["=SUM(1,1) Vendor"],
                "respondents": ["Zenith Infra Pvt Ltd"],
                "state": "Maharashtra",
            },
        )
        session.add(tracked)
        session.flush()
        session.add(
            TrackedCaseBookmark(
                company_id=ctx.company.id,
                tracked_case_id=tracked.id,
                created_by_membership_id=ctx.membership.id,
                scope_key="workspace",
                notification_enabled=True,
                is_archived=False,
            )
        )
        session.commit()

        # 5. Live eCourts snapshots (1 duplicate CNR + 1 fresh live court record).
        fake_provider = _FakePagedProvider(
            snapshots=[
                ProviderCaseSnapshot(
                    provider="ecourtsindia",
                    cnr_number=shared_cnr,
                    case_number="CS(COMM)/401/2024",
                    court_code="DLHC01",
                    court_name="High Court of Delhi",
                    case_title="Acme Suppliers vs Zenith Infra Limited",
                    party_names=["Acme Suppliers", "Zenith Infra Limited"],
                    current_status="PENDING",
                    metadata={
                        "petitioners": ["Acme Suppliers"],
                        "respondents": ["Zenith Infra Limited"],
                        "state": "Delhi",
                        "case_type": "CS(COMM)",
                    },
                ),
                ProviderCaseSnapshot(
                    provider="ecourtsindia",
                    cnr_number="KAHD010055552026",
                    case_number="OS/555/2026",
                    court_code="KAHD01",
                    court_name="Commercial Court Bengaluru",
                    case_title="South Logistics vs Zenith Infra Ltd",
                    party_names=["South Logistics", "Zenith Infra Ltd"],
                    current_status="PENDING",
                    metadata={
                        "petitioners": ["South Logistics"],
                        "respondents": ["Zenith Infra Ltd"],
                        "state": "Karnataka",
                        "case_type": "OS",
                    },
                ),
            ],
            total_hits=85,
            has_next=True,
        )

        # First call hits fake provider once.
        req = CompanyLitigationSearchRequest(company_name="Zenith Infra Limited")
        res1 = search_company_litigation(session, context=ctx, payload=req, provider=fake_provider)
        assert fake_provider.call_count == 1
        assert res1.summary.live_ecourts_status == "live"
        assert res1.summary.live_ecourts_total_hits == 85
        assert res1.summary.live_ecourts_has_next_page is True
        assert res1.has_next_page is True
        # 6 raw records -> 5 unique after CNR deduplication (DLHC010099992024 merged).
        assert res1.summary.total_filtered_records == 5
        assert res1.summary.filed_against_count == 4
        assert res1.summary.filed_by_count == 1
        merged_row = next(r for r in res1.results if r.cnr_number == shared_cnr)
        assert "workspace_matter" in merged_row.sources
        assert "live_ecourts" in merged_row.sources
        assert merged_row.workspace_matter_id == matter.id
        assert merged_row.party_role == "filed_against"

        # Facets populated across forums, states, courts, and years.
        assert {f.key for f in res1.facets.by_forum} >= {"high_court", "tribunal", "lower_court"}
        assert any(f.key == "Karnataka" for f in res1.facets.by_state)

        # Second identical search MUST hit 24h external_provider_cache (0 repeat calls).
        res2 = search_company_litigation(session, context=ctx, payload=req, provider=fake_provider)
        assert fake_provider.call_count == 1
        assert res2.summary.live_ecourts_status == "cached"
        assert res2.summary.live_ecourts_served_from_cache is True

        # Filter strictly by filed_against + forum_level=tribunal -> returns NCLAT row only.
        tribunal_req = CompanyLitigationSearchRequest(
            company_name="Zenith Infra Limited",
            party_role="filed_against",
            forum_level="tribunal",
            include_live_ecourts=False,
        )
        tribunal_res = search_company_litigation(
            session, context=ctx, payload=tribunal_req, provider=fake_provider
        )
        assert tribunal_res.summary.total_filtered_records == 1
        assert tribunal_res.results[0].court_name == "National Company Law Appellate Tribunal"

        # Formula-safe CSV export neutralizes leading '=' on "=SUM(1,1) Vendor".
        csv_bytes, filename = export_company_litigation_csv(
            session, context=ctx, payload=req, provider=fake_provider
        )
        assert filename == "caseops-litigation-zenith-infra-limited.csv"
        csv_text = csv_bytes.decode("utf-8")
        assert "'=SUM(1,1) Vendor" in csv_text
        assert "Filed Against (Respondent)" in csv_text
    finally:
        session.close()
        get_settings.cache_clear()


def test_company_search_http_routes_auth_and_graceful_degradation(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Unauthenticated calls MUST be rejected (403 without CSRF, 401 with invalid bearer).
    unauth_search = client.post(
        "/api/case-tracking/company-search",
        headers={"Authorization": "Bearer invalid-token"},
        json={"company_name": "Reliance Industries"},
    )
    assert unauth_search.status_code == 401

    unauth_csv = client.post(
        "/api/case-tracking/company-search/export-csv",
        headers={"Authorization": "Bearer invalid-token"},
        json={"company_name": "Reliance Industries"},
    )
    assert unauth_csv.status_code == 401

    # Authenticated calls succeed even when live eCourts is disabled (graceful degradation).
    tag = uuid4().hex[:8]
    boot = _bootstrap_workspace(client, tag)
    headers = auth_headers(boot["access_token"])
    monkeypatch.setenv("CASEOPS_CASE_TRACKING_ENABLED", "false")
    get_settings.cache_clear()
    try:
        ok_search = client.post(
            "/api/case-tracking/company-search",
            headers=headers,
            json={"company_name": "Reliance Industries", "party_role": "filed_against"},
        )
        assert ok_search.status_code == 200, ok_search.text
        body = ok_search.json()
        assert body["company_name"] == "Reliance Industries"
        assert body["summary"]["live_ecourts_status"] == "disabled"
        assert isinstance(body["results"], list)

        ok_csv = client.post(
            "/api/case-tracking/company-search/export-csv",
            headers=headers,
            json={"company_name": "Reliance Industries"},
        )
        assert ok_csv.status_code == 200, ok_csv.text
        assert ok_csv.headers["content-type"].startswith("text/csv")
        assert "Company Query,Party Role,Status" in ok_csv.text
    finally:
        get_settings.cache_clear()
