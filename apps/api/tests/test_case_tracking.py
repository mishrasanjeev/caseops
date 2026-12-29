from __future__ import annotations

import hashlib
import json
import os
from base64 import urlsafe_b64decode
from dataclasses import replace
from datetime import UTC, date, datetime, timedelta

import httpx
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import delete, func, select

from caseops_api.core.automated_test_context import (
    NO_PAID_PROVIDERS_HEADER,
    NO_PAID_PROVIDERS_VALUE,
)
from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    AuditEvent,
    AuthorityDocument,
    BillingAccount,
    BillingSubscription,
    BillingUsageEvent,
    CaseTrackingSupportMatrix,
    Company,
    CompanyMembership,
    ExternalProviderCache,
    Matter,
    MatterActivity,
    MatterHearing,
    MatterNextHearingHistory,
    NotificationDeliveryIntent,
    ProviderSpendReservation,
    TrackedCase,
    TrackedCaseBookmark,
    TrackedCaseProviderOperation,
    TrackedCaseProviderSnapshot,
    TrackedCaseUpdate,
    User,
)
from caseops_api.db.session import get_session_factory
from caseops_api.schemas.case_tracking import CaseTrackingSearchRequest
from caseops_api.services.case_tracking import (
    _release_smoke_authority_source_text,
    apply_snapshot,
    download_case_tracking_source,
    normalize_cnr,
    poll_tracked_cases,
    search_cases,
)
from caseops_api.services.case_tracking_providers import (
    _SOURCE_TEXT_MAX_CHARS,
    CaseSearchQuery,
    CaseTrackingProviderError,
    EcourtsIndiaApiProvider,
    ProviderBulkRefreshResult,
    ProviderCaseEvent,
    ProviderCaseSnapshot,
    _source_text,
)
from caseops_api.services.hearing_matching import HearingIdentity
from caseops_api.services.next_hearing import backfill_legacy_next_hearings
from caseops_api.services.production_safety import support_matrix_match
from caseops_api.services.session_context import SessionContext
from tests.test_auth_company import auth_headers, bootstrap_company
from tests.test_today_view_matter_access import _invite_member


class FakeCaseTrackingProvider:
    provider_key = "ecourtsindia"

    def __init__(
        self,
        *,
        fail_refresh: bool = False,
        failure_response_class: str = "provider_error",
    ) -> None:
        self.fail_refresh = fail_refresh
        self.failure_response_class = failure_response_class
        self.search_calls: list[CaseSearchQuery] = []
        self.refresh_calls: list[str] = []
        self.bulk_refresh_calls: list[list[str]] = []

    def search_cases(self, *, query: CaseSearchQuery) -> list[ProviderCaseSnapshot]:
        self.search_calls.append(query)
        return [
            ProviderCaseSnapshot(
                provider=self.provider_key,
                cnr_number=query.cnr_number or "DLHC010012342026",
                case_number=query.case_number or "WP(C) 1/2026",
                court_code=query.court_code,
                court_name="Delhi High Court",
                case_title="Example Petitioner v Example Respondent",
                party_names=["Example Petitioner", "Example Respondent"],
                current_status="Pending",
                current_stage="Arguments",
                next_hearing_on=date(2026, 6, 1),
                source_url="https://provider.example/case",
            )
        ]

    def get_case_by_cnr(self, *, cnr: str) -> ProviderCaseSnapshot:
        self.refresh_calls.append(cnr)
        if self.fail_refresh:
            raise CaseTrackingProviderError(
                "provider token abcdefghijklmnopqrstuvwxyz failed",
                response_class=self.failure_response_class,
            )
        return ProviderCaseSnapshot(
            provider=self.provider_key,
            cnr_number=cnr,
            case_number="WP(C) 1/2026",
            court_code="DLHC",
            court_name="Delhi High Court",
            case_title="Example Petitioner v Example Respondent",
            party_names=["Example Petitioner", "Example Respondent"],
            current_status="Pending",
            current_stage="Arguments",
            next_hearing_on=date(2026, 6, 15),
            orders=[
                ProviderCaseEvent(
                    source_record_key="order:1",
                    title="Order dated 26 May 2026",
                    event_date=date(2026, 5, 26),
                    source_url=(
                        "https://provider.example/api/partner/case/"
                        "DLHC010012342026/order/order-1.pdf"
                    ),
                    text="The court issued directions and listed the matter.",
                )
            ],
            source_url="https://provider.example/case",
        )

    def refresh_cases(self, *, cnrs: list[str]) -> ProviderBulkRefreshResult:
        self.bulk_refresh_calls.append(cnrs)
        snapshots = []
        errors = {}
        for cnr in cnrs:
            try:
                snapshots.append(self.get_case_by_cnr(cnr=cnr))
            except CaseTrackingProviderError as exc:
                errors[cnr] = f"{exc} [{exc.response_class}]"
        return ProviderBulkRefreshResult(snapshots=snapshots, errors=errors)


class ExplodingLiveCaseTrackingProvider(FakeCaseTrackingProvider):
    """A live-shaped provider that proves the boundary runs before transport."""

    base_url = "https://webapi.ecourtsindia.com"
    transport = None

    def search_cases(self, *, query: CaseSearchQuery) -> list[ProviderCaseSnapshot]:
        raise AssertionError("a paid provider transport was reached")

    def get_case_by_cnr(self, *, cnr: str) -> ProviderCaseSnapshot:
        raise AssertionError("a paid provider transport was reached")

    def refresh_cases(self, *, cnrs: list[str]) -> ProviderBulkRefreshResult:
        raise AssertionError("a paid provider transport was reached")


class RecordingLiveCaseTrackingProvider(FakeCaseTrackingProvider):
    """A live-shaped adapter that records whether an unmarked user reaches it."""

    base_url = "https://webapi.ecourtsindia.com"
    transport = None


class PartiallyFailingBulkCaseTrackingProvider(FakeCaseTrackingProvider):
    def refresh_cases(self, *, cnrs: list[str]) -> ProviderBulkRefreshResult:
        self.bulk_refresh_calls.append(cnrs)
        return ProviderBulkRefreshResult(
            snapshots=[self.get_case_by_cnr(cnr=cnrs[0])],
            errors={cnrs[1]: "temporary provider outage [provider_error]"},
        )


def test_provider_source_text_is_format_preserving_and_bounded() -> None:
    normalized, truncated = _source_text("heading\r\n\r\nbody\x00")
    assert normalized == "heading\n\nbody"
    assert truncated is False

    bounded, truncated = _source_text("x" * (_SOURCE_TEXT_MAX_CHARS + 1))
    assert bounded is not None
    assert len(bounded) == _SOURCE_TEXT_MAX_CHARS
    assert truncated is True


def _bootstrap(client: TestClient) -> str:
    return str(bootstrap_company(client)["access_token"])


def _context_from_bootstrap(boot: dict[str, object]) -> SessionContext:
    with get_session_factory()() as session:
        company = session.get(Company, str(boot["company"]["id"]))
        user = session.get(User, str(boot["user"]["id"]))
        membership = session.get(CompanyMembership, str(boot["membership"]["id"]))
        assert company is not None
        assert user is not None
        assert membership is not None
        return SessionContext(company=company, user=user, membership=membership)


def test_case_tracking_provider_disabled_state_is_safe(client: TestClient) -> None:
    token = _bootstrap(client)
    status = client.get("/api/case-tracking/status", headers=auth_headers(token))
    assert status.status_code == 200, status.text
    assert status.json()["configured"] is False
    assert status.json()["performs_external_probe"] is False
    assert status.json()["provider_prepaid_balance_checked"] is False
    assert status.json()["workspace_monthly_spend_minor"] == 0
    assert status.json()["workspace_monthly_limit_minor"] == 100_000
    assert status.json()["workspace_monthly_remaining_minor"] == 100_000
    assert status.json()["workspace_monthly_budget_scope"] == "account"

    search = client.post(
        "/api/case-tracking/search",
        headers=auth_headers(token),
        json={"cnr_number": "DLHC010012342026"},
    )
    assert search.status_code == 503
    assert "disabled" in search.json()["detail"].lower()


def test_automated_browser_marker_blocks_live_paid_search_before_transport(
    client: TestClient,
    monkeypatch,
) -> None:
    monkeypatch.setenv("CASEOPS_CASE_TRACKING_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_CASE_TRACKING_PROVIDER", "ecourtsindia")
    monkeypatch.setenv(
        "CASEOPS_ECOURTSINDIA_API_BASE_URL",
        "https://webapi.ecourtsindia.com",
    )
    monkeypatch.setenv("CASEOPS_ECOURTSINDIA_API_TOKEN", "must-not-be-used")
    monkeypatch.setenv("CASEOPS_ENV", "cloud")
    monkeypatch.setenv(
        "CASEOPS_PAID_PROVIDER_BLOCKED_COMPANY_SLUGS",
        "caseops-qa,caseops-ip-qa,test-legal",
    )
    get_settings.cache_clear()
    provider = ExplodingLiveCaseTrackingProvider()
    monkeypatch.setattr(
        "caseops_api.services.case_tracking.get_case_tracking_provider",
        lambda: provider,
    )
    token = _bootstrap(client)
    headers = {
        **auth_headers(token),
        NO_PAID_PROVIDERS_HEADER: NO_PAID_PROVIDERS_VALUE,
    }

    response = client.post(
        "/api/case-tracking/search",
        headers=headers,
        json={"cnr_number": "DLHC010012342026"},
    )

    assert response.status_code == 409, response.text
    body = response.json()
    assert body["code"] == "paid_provider_blocked_for_test"
    assert body["provider"] == "ecourtsindia"
    assert body["reason"] == "automated_test_request"
    assert "paid search, retrieval, refresh, and download" in body["detail"]
    assert "live-user requests remain available" in body["detail"]
    assert "no external request was made" in body["detail"]
    with get_session_factory()() as session:
        assert session.scalar(select(func.count()).select_from(ProviderSpendReservation)) == 0
        assert session.scalar(select(func.count()).select_from(BillingUsageEvent)) == 0


def test_unmarked_authenticated_live_user_reaches_enabled_provider_adapter(
    client: TestClient,
    monkeypatch,
) -> None:
    monkeypatch.setenv("CASEOPS_CASE_TRACKING_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_CASE_TRACKING_PROVIDER", "ecourtsindia")
    monkeypatch.setenv(
        "CASEOPS_ECOURTSINDIA_API_BASE_URL",
        "https://webapi.ecourtsindia.com",
    )
    monkeypatch.setenv("CASEOPS_ECOURTSINDIA_API_TOKEN", "server-only-token")
    monkeypatch.setenv(
        "CASEOPS_PAID_PROVIDER_BLOCKED_COMPANY_SLUGS",
        "caseops-qa,caseops-ip-qa,test-legal",
    )
    monkeypatch.delenv("PYTEST_CURRENT_TEST", raising=False)
    get_settings.cache_clear()
    provider = RecordingLiveCaseTrackingProvider()
    monkeypatch.setattr(
        "caseops_api.services.case_tracking.get_case_tracking_provider",
        lambda: provider,
    )
    token = _bootstrap(client)
    with get_session_factory()() as session:
        company = session.scalar(select(Company))
        assert company is not None
        company.slug = "test-legal"
        session.commit()

    response = client.post(
        "/api/case-tracking/search",
        headers=auth_headers(token),
        json={"cnr_number": "DLHC010012342026"},
    )

    assert response.status_code == 200, response.text
    assert len(provider.search_calls) == 1
    assert provider.search_calls[0].cnr_number == "DLHC010012342026"
    with get_session_factory()() as session:
        usage = session.scalar(
            select(BillingUsageEvent).where(BillingUsageEvent.provider_key == "ecourtsindia")
        )
        assert usage is not None
        assert usage.usage_type == "case_tracking_search"
        reservation = session.scalar(select(ProviderSpendReservation))
        assert reservation is not None
        assert reservation.status == "settled"


def test_zero_cost_support_matrix_blocks_provider_before_transport(
    client: TestClient,
    monkeypatch,
) -> None:
    monkeypatch.setenv("CASEOPS_CASE_TRACKING_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_CASE_TRACKING_PROVIDER", "ecourtsindia")
    monkeypatch.setenv("CASEOPS_ECOURTSINDIA_API_BASE_URL", "https://provider.example")
    monkeypatch.setenv("CASEOPS_ECOURTSINDIA_API_TOKEN", "server-only-token")
    get_settings.cache_clear()
    provider = FakeCaseTrackingProvider()
    monkeypatch.setattr(
        "caseops_api.services.case_tracking.get_case_tracking_provider",
        lambda: provider,
    )
    token = _bootstrap(client)
    with get_session_factory()() as session:
        session.add(
            CaseTrackingSupportMatrix(
                provider="ecourtsindia",
                court="*",
                bench_jurisdiction="All provider-published courts",
                lookup_method="cnr_or_case_number",
                refresh_cost_minor=0,
                currency="INR",
                legal_tos_status="approved",
                enabled=True,
                tenant_visible=True,
            )
        )
        session.commit()

    response = client.post(
        "/api/case-tracking/search",
        headers=auth_headers(token),
        json={
            "cnr_number": "DLHC010012342026",
            "court_name": "Delhi High Court",
        },
    )

    assert response.status_code == 503, response.text
    assert response.json()["code"] == "provider_cost_policy"
    assert provider.search_calls == []
    with get_session_factory()() as session:
        assert session.scalar(select(func.count()).select_from(ProviderSpendReservation)) == 0
        assert session.scalar(select(func.count()).select_from(BillingUsageEvent)) == 0


def test_provider_wide_support_scope_is_fallback_not_exact_override(
    client: TestClient,
) -> None:
    bootstrap_company(client)
    with get_session_factory()() as session:
        wildcard = CaseTrackingSupportMatrix(
            provider="ecourtsindia",
            court="*",
            bench_jurisdiction="All provider-published courts",
            lookup_method="cnr_or_case_number",
            legal_tos_status="approved",
            enabled=True,
            tenant_visible=True,
        )
        exact = CaseTrackingSupportMatrix(
            provider="ecourtsindia",
            court="Delhi High Court",
            bench_jurisdiction="Delhi",
            lookup_method="cnr",
            legal_tos_status="approved",
            enabled=False,
            tenant_visible=True,
        )
        session.add_all([wildcard, exact])
        session.commit()

        assert (
            support_matrix_match(
                session,
                provider="ecourtsindia",
                court_name="Delhi High Court",
            )
            is exact
        )
        assert (
            support_matrix_match(
                session,
                provider="ecourtsindia",
                court_name="Supreme Court of India",
            )
            is wildcard
        )


def test_matter_create_auto_links_case_tracking_bookmark_when_provider_configured(
    client: TestClient,
    monkeypatch,
) -> None:
    token = _bootstrap(client)
    monkeypatch.setenv("CASEOPS_CASE_TRACKING_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_CASE_TRACKING_PROVIDER", "ecourtsindia")
    monkeypatch.setenv("CASEOPS_ECOURTSINDIA_API_BASE_URL", "https://provider.example")
    monkeypatch.setenv("CASEOPS_ECOURTSINDIA_API_TOKEN", "server-side-token")
    get_settings.cache_clear()

    create = client.post(
        "/api/matters/",
        headers=auth_headers(token),
        json={
            "title": "Hari auto eCourt sync matter",
            "matter_code": "AUTO-ECT-001",
            "practice_area": "litigation",
            "forum_level": "high_court",
            "court_name": "Delhi High Court",
            "client_name": "Example Petitioner",
            "opposing_party": "Example Respondent",
            "case_number": "WP(C) 1/2026",
            "cnr_number": "dlhc-0100-1234-2026",
            "status": "intake",
        },
    )
    assert create.status_code == 200, create.text
    matter_id = create.json()["id"]

    listed = client.get("/api/case-tracking/bookmarks", headers=auth_headers(token))
    assert listed.status_code == 200, listed.text
    bookmarks = listed.json()["bookmarks"]
    assert len(bookmarks) == 1
    assert bookmarks[0]["matter_id"] == matter_id
    assert bookmarks[0]["name"] == "AUTO-ECT-001"
    assert bookmarks[0]["tracked_case"]["cnr_number"] == "DLHC010012342026"
    assert bookmarks[0]["tracked_case"]["case_number"] == "WP(C) 1/2026"
    assert bookmarks[0]["tracked_case"]["court_name"] == "Delhi High Court"

    with get_session_factory()() as session:
        bookmark = session.scalar(select(TrackedCaseBookmark))
        assert bookmark is not None
        assert bookmark.matter_id == matter_id
        activity = session.scalar(
            select(MatterActivity).where(
                MatterActivity.matter_id == matter_id,
                MatterActivity.event_type == "case_tracking_linked",
            )
        )
        assert activity is not None
        created_audit = session.scalar(
            select(AuditEvent).where(
                AuditEvent.action == "matter.created",
                AuditEvent.matter_id == matter_id,
            )
        )
        assert created_audit is not None
        created_metadata = json.loads(created_audit.metadata_json or "{}")
        assert created_metadata["case_tracking_auto_link"]["status"] == "linked"
        bookmark_audit = session.scalar(
            select(AuditEvent).where(
                AuditEvent.action == "case_tracking.bookmark_created",
                AuditEvent.matter_id == matter_id,
            )
        )
        assert bookmark_audit is not None
        bookmark_metadata = json.loads(bookmark_audit.metadata_json or "{}")
        assert bookmark_metadata["origin"] == "matter_create_auto_link"


def test_matter_create_with_case_identity_does_not_fail_when_tracking_disabled(
    client: TestClient,
) -> None:
    token = _bootstrap(client)

    create = client.post(
        "/api/matters/",
        headers=auth_headers(token),
        json={
            "title": "Disabled tracking matter",
            "matter_code": "AUTO-ECT-DISABLED",
            "practice_area": "litigation",
            "forum_level": "high_court",
            "court_name": "Delhi High Court",
            "case_number": "WP(C) 2/2026",
            "cnr_number": "DLHC010022222026",
            "status": "intake",
        },
    )
    assert create.status_code == 200, create.text
    matter_id = create.json()["id"]
    listed = client.get("/api/case-tracking/bookmarks", headers=auth_headers(token))
    assert listed.status_code == 200, listed.text
    assert listed.json()["bookmarks"] == []

    with get_session_factory()() as session:
        created_audit = session.scalar(
            select(AuditEvent).where(
                AuditEvent.action == "matter.created",
                AuditEvent.matter_id == matter_id,
            )
        )
        assert created_audit is not None
        created_metadata = json.loads(created_audit.metadata_json or "{}")
        assert created_metadata["case_tracking_auto_link"] == {
            "status": "skipped",
            "reason": "case_tracking_disabled",
        }


def test_matter_create_auto_link_is_non_blocking_when_support_matrix_blocks_court(
    client: TestClient,
    monkeypatch,
) -> None:
    token = _bootstrap(client)
    monkeypatch.setenv("CASEOPS_CASE_TRACKING_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_CASE_TRACKING_PROVIDER", "ecourtsindia")
    monkeypatch.setenv("CASEOPS_ECOURTSINDIA_API_BASE_URL", "https://provider.example")
    monkeypatch.setenv("CASEOPS_ECOURTSINDIA_API_TOKEN", "server-side-token")
    get_settings.cache_clear()

    with get_session_factory()() as session:
        session.add(
            CaseTrackingSupportMatrix(
                provider="ecourtsindia",
                court="Delhi High Court",
                bench_jurisdiction=None,
                lookup_method="cnr",
                enabled=False,
                tenant_visible=True,
            )
        )
        session.commit()

    create = client.post(
        "/api/matters/",
        headers=auth_headers(token),
        json={
            "title": "Support matrix blocked matter",
            "matter_code": "AUTO-ECT-BLOCKED",
            "practice_area": "litigation",
            "forum_level": "high_court",
            "court_name": "Delhi High Court",
            "case_number": "WP(C) 3/2026",
            "cnr_number": "DLHC010033332026",
            "status": "intake",
        },
    )
    assert create.status_code == 200, create.text
    matter_id = create.json()["id"]

    listed = client.get("/api/case-tracking/bookmarks", headers=auth_headers(token))
    assert listed.status_code == 200, listed.text
    assert listed.json()["bookmarks"] == []
    with get_session_factory()() as session:
        assert session.scalar(select(TrackedCaseBookmark)) is None
        created_audit = session.scalar(
            select(AuditEvent).where(
                AuditEvent.action == "matter.created",
                AuditEvent.matter_id == matter_id,
            )
        )
        assert created_audit is not None
        created_metadata = json.loads(created_audit.metadata_json or "{}")
        auto_link = created_metadata["case_tracking_auto_link"]
        assert auto_link["status"] == "blocked"
        assert "not enabled" in auto_link["reason"]


def test_case_tracking_search_accepts_general_party_query(
    client: TestClient,
    monkeypatch,
) -> None:
    token = _bootstrap(client)
    provider = FakeCaseTrackingProvider()
    monkeypatch.setattr(
        "caseops_api.services.case_tracking.get_case_tracking_provider",
        lambda: provider,
    )

    search = client.post(
        "/api/case-tracking/search",
        headers=auth_headers(token),
        json={"query": "Example Petitioner", "court_code": "DLHC"},
    )

    assert search.status_code == 200, search.text
    assert search.json()["results"][0]["case_title"] == ("Example Petitioner v Example Respondent")
    assert provider.search_calls[0].query == "Example Petitioner"
    assert provider.search_calls[0].court_code == "DLHC"


def _create_resolution_matter(client: TestClient, token: str, *, cnr: str | None) -> str:
    response = client.post(
        "/api/matters/",
        headers=auth_headers(token),
        json={
            "title": "Example Petitioner v Example Respondent",
            "matter_code": "EC-RESOLVE-001",
            "practice_area": "litigation",
            "forum_level": "high_court",
            "court_name": "Delhi High Court",
            "client_name": "Example Petitioner",
            "opposing_party": "Example Respondent",
            "case_number": "WP(C) 1/2026",
            "cnr_number": cnr,
            "status": "intake",
        },
    )
    assert response.status_code == 200, response.text
    return str(response.json()["id"])


def _create_unlinked_resolution_matter(
    client: TestClient, token: str, monkeypatch, *, cnr: str | None
) -> str:
    prior = os.environ.get("CASEOPS_CASE_TRACKING_ENABLED")
    monkeypatch.setenv("CASEOPS_CASE_TRACKING_ENABLED", "false")
    get_settings.cache_clear()
    matter_id = _create_resolution_matter(client, token, cnr=cnr)
    with get_session_factory()() as session:
        assert session.scalar(select(func.count()).select_from(TrackedCaseBookmark)) == 0
    if prior is None:
        monkeypatch.delenv("CASEOPS_CASE_TRACKING_ENABLED", raising=False)
    else:
        monkeypatch.setenv("CASEOPS_CASE_TRACKING_ENABLED", prior)
    get_settings.cache_clear()
    return matter_id


def test_matter_case_selection_links_exact_provider_evidence_once_without_transport(
    client: TestClient, monkeypatch
) -> None:
    token = _bootstrap(client)
    matter_id = _create_unlinked_resolution_matter(
        client, token, monkeypatch, cnr="DLHC010012342026"
    )
    provider = FakeCaseTrackingProvider()
    monkeypatch.setattr(
        "caseops_api.services.case_tracking.get_case_tracking_provider", lambda: provider
    )
    resolved = client.post(
        f"/api/case-tracking/matters/{matter_id}/resolve", headers=auth_headers(token)
    )
    assert resolved.status_code == 200, resolved.text
    candidate = resolved.json()["results"][0]
    assert candidate["link_token"]
    assert len(provider.search_calls) == 1
    with get_session_factory()() as session:
        assert session.scalar(select(func.count()).select_from(TrackedCaseBookmark)) == 0

    forged = client.post(
        "/api/case-tracking/bookmarks",
        headers=auth_headers(token),
        json={
            "provider": "ecourtsindia",
            "cnr_number": candidate["cnr_number"],
            "case_title": "Client-supplied candidate",
            "matter_id": matter_id,
        },
    )
    assert forged.status_code == 409, forged.text
    with get_session_factory()() as session:
        assert session.scalar(select(func.count()).select_from(TrackedCaseBookmark)) == 0

    link_url = f"/api/case-tracking/matters/{matter_id}/link"
    selected = client.post(
        link_url, headers=auth_headers(token), json={"link_token": candidate["link_token"]}
    )
    assert selected.status_code == 200, selected.text
    assert selected.json()["matter_id"] == matter_id
    assert selected.json()["tracked_case"]["cnr_number"] == candidate["cnr_number"]
    replay = client.post(
        link_url, headers=auth_headers(token), json={"link_token": candidate["link_token"]}
    )
    assert replay.status_code == 200, replay.text
    assert replay.json()["id"] == selected.json()["id"]
    assert len(provider.search_calls) == 1
    assert provider.refresh_calls == []
    with get_session_factory()() as session:
        assert session.scalar(select(func.count()).select_from(TrackedCaseBookmark)) == 1
        assert session.scalar(
            select(func.count()).select_from(AuditEvent).where(
                AuditEvent.action == "case_tracking.matter_case_linked",
                AuditEvent.matter_id == matter_id,
            )
        ) == 1


def test_reviewed_matter_link_reconciles_legacy_auto_links_without_losing_other_members(
    client: TestClient, monkeypatch
) -> None:
    monkeypatch.setenv("CASEOPS_CASE_TRACKING_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_CASE_TRACKING_PROVIDER", "ecourtsindia")
    monkeypatch.setenv("CASEOPS_ECOURTSINDIA_API_BASE_URL", "https://provider.example")
    monkeypatch.setenv("CASEOPS_ECOURTSINDIA_API_TOKEN", "test-only-token")
    get_settings.cache_clear()
    token = _bootstrap(client)
    matter_id = _create_resolution_matter(client, token, cnr=None)
    owner_bookmarks = client.get("/api/case-tracking/bookmarks", headers=auth_headers(token))
    assert owner_bookmarks.status_code == 200, owner_bookmarks.text
    owner_rows = [
        row for row in owner_bookmarks.json()["bookmarks"] if row["matter_id"] == matter_id
    ]
    assert len(owner_rows) == 1
    original_id = owner_rows[0]["id"]
    member_id, _ = _invite_member(client, token, "legacy-case-colleague@example.com")
    client.cookies.clear()
    with get_session_factory()() as session:
        original = session.get(TrackedCaseBookmark, original_id)
        assert original is not None
        assert original.tracked_case.cnr_number is None
        assert original.tracked_case.court_code is None
        assert original.tracked_case.metadata_json.get("source") == "matter_create_auto_link"
        colleague = TrackedCaseBookmark(
            company_id=original.company_id,
            tracked_case_id=original.tracked_case_id,
            created_by_membership_id=member_id,
            matter_id=matter_id,
            scope_key=matter_id,
            active_scope_key=matter_id,
            name="Colleague tracking",
            notification_enabled=False,
        )
        session.add(colleague)
        session.commit()
        colleague_id = colleague.id

    provider = FakeCaseTrackingProvider()
    monkeypatch.setattr(
        "caseops_api.services.case_tracking.get_case_tracking_provider", lambda: provider
    )
    search = client.post(
        "/api/case-tracking/search",
        headers=auth_headers(token),
        json={"matter_id": matter_id, "case_number": "WP(C) 1/2026", "court_code": "DLHC"},
    )
    assert search.status_code == 200, search.text
    selection = search.json()["results"][0]["link_token"]
    link_url = f"/api/case-tracking/matters/{matter_id}/link"
    linked = client.post(link_url, headers=auth_headers(token), json={"link_token": selection})
    assert linked.status_code == 200, linked.text
    replay = client.post(link_url, headers=auth_headers(token), json={"link_token": selection})
    assert replay.status_code == 200, replay.text
    assert replay.json()["id"] == linked.json()["id"]
    visible = client.get("/api/case-tracking/bookmarks", headers=auth_headers(token))
    assert visible.status_code == 200, visible.text
    assert [row["id"] for row in visible.json()["bookmarks"]] == [linked.json()["id"]]

    with get_session_factory()() as session:
        old = session.get(TrackedCaseBookmark, original_id)
        colleague = session.get(TrackedCaseBookmark, colleague_id)
        assert old is not None
        assert old.created_by_membership_id == linked.json()["created_by_membership_id"], (
            old.created_by_membership_id,
            linked.json()["created_by_membership_id"],
        )
        assert old.is_archived and old.active_scope_key is None, (
            old.tracked_case.normalized_case_number,
            old.tracked_case.metadata_json,
            old.id,
            linked.json()["id"],
        )
        assert colleague is not None and not colleague.is_archived
        assert colleague.tracked_case_id == linked.json()["tracked_case_id"]
        assert colleague.name == "Colleague tracking" and not colleague.notification_enabled
        assert session.scalar(
            select(func.count()).select_from(AuditEvent).where(
                AuditEvent.action == "case_tracking.legacy_matter_link_reconciled",
                AuditEvent.matter_id == matter_id,
            )
        ) == 1


def test_public_bookmark_route_preserves_company_scope_but_rejects_matter_claims(
    client: TestClient, monkeypatch
) -> None:
    token = _bootstrap(client)
    matter_id = _create_unlinked_resolution_matter(
        client, token, monkeypatch, cnr="DLHC010012342026"
    )
    payload = {
        "provider": "ecourtsindia",
        "cnr_number": "DLHC010012342026",
        "case_title": "Company bookmark",
    }
    company_bookmark = client.post(
        "/api/case-tracking/bookmarks", headers=auth_headers(token), json=payload
    )
    assert company_bookmark.status_code == 201, company_bookmark.text
    assert company_bookmark.json()["matter_id"] is None
    unsafe_link = client.post(
        "/api/case-tracking/bookmarks",
        headers=auth_headers(token),
        json={**payload, "matter_id": matter_id},
    )
    assert unsafe_link.status_code == 409, unsafe_link.text
    listed = client.get("/api/case-tracking/bookmarks", headers=auth_headers(token))
    assert listed.status_code == 200, listed.text
    assert [(row["id"], row["matter_id"]) for row in listed.json()["bookmarks"]] == [
        (company_bookmark.json()["id"], None)
    ]


def test_manual_matter_search_issues_bounded_url_free_token_without_transaction_during_transport(
    client: TestClient, monkeypatch
) -> None:
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    matter_id = _create_unlinked_resolution_matter(
        client, token, monkeypatch, cnr="DLHC010012342026"
    )
    context = _context_from_bootstrap(boot)
    with get_session_factory()() as session:

        class TransactionCheckingProvider(FakeCaseTrackingProvider):
            def search_cases(self, *, query: CaseSearchQuery) -> list[ProviderCaseSnapshot]:
                assert not session.in_transaction()
                return super().search_cases(query=query)

        provider = TransactionCheckingProvider()
        response = search_cases(
            session,
            context=context,
            payload=CaseTrackingSearchRequest(query="Example Petitioner", matter_id=matter_id),
            provider=provider,
        )
    result = response.results[0]
    assert result.link_token
    encoded = result.link_token.split(".", 1)[0]
    claims = json.loads(urlsafe_b64decode(encoded + "=" * (-len(encoded) % 4)))
    assert "source_url" not in claims["result"]
    assert "provider.example" not in json.dumps(claims)
    assert len(result.link_token) <= 8192
    assert len(provider.search_calls) == 1
    linked = client.post(
        f"/api/case-tracking/matters/{matter_id}/link",
        headers=auth_headers(token),
        json={"link_token": result.link_token},
    )
    assert linked.status_code == 200, linked.text
    assert len(provider.search_calls) == 1


def test_oversized_provider_result_cannot_issue_matter_link_token(
    client: TestClient, monkeypatch
) -> None:
    token = _bootstrap(client)
    matter_id = _create_unlinked_resolution_matter(
        client, token, monkeypatch, cnr="DLHC010012342026"
    )
    provider = FakeCaseTrackingProvider()
    original = provider.search_cases

    def oversized(*, query: CaseSearchQuery) -> list[ProviderCaseSnapshot]:
        return [replace(original(query=query)[0], case_title="x" * 6000)]

    provider.search_cases = oversized  # type: ignore[method-assign]
    monkeypatch.setattr(
        "caseops_api.services.case_tracking.get_case_tracking_provider", lambda: provider
    )
    response = client.post(
        "/api/case-tracking/search",
        headers=auth_headers(token),
        json={"cnr_number": "DLHC010012342026", "matter_id": matter_id},
    )
    assert response.status_code == 409, response.text
    with get_session_factory()() as session:
        assert session.scalar(select(func.count()).select_from(TrackedCaseBookmark)) == 0


def test_matter_case_selection_rejects_tamper_cross_matter_and_changed_identity(
    client: TestClient, monkeypatch
) -> None:
    token = _bootstrap(client)
    matter_id = _create_unlinked_resolution_matter(
        client, token, monkeypatch, cnr="DLHC010012342026"
    )
    provider = FakeCaseTrackingProvider()
    monkeypatch.setattr(
        "caseops_api.services.case_tracking.get_case_tracking_provider", lambda: provider
    )
    resolved = client.post(
        f"/api/case-tracking/matters/{matter_id}/resolve", headers=auth_headers(token)
    )
    assert resolved.status_code == 200, resolved.text
    selection = resolved.json()["results"][0]["link_token"]
    link_url = f"/api/case-tracking/matters/{matter_id}/link"
    changed_last_hex = "1" if selection[-1] == "0" else "0"
    tampered = client.post(
        link_url,
        headers=auth_headers(token),
        json={"link_token": selection[:-1] + changed_last_hex},
    )
    assert tampered.status_code == 409, tampered.text
    wrong_matter = client.post(
        "/api/case-tracking/matters/not-this-matter/link",
        headers=auth_headers(token), json={"link_token": selection},
    )
    assert wrong_matter.status_code == 409, wrong_matter.text
    with get_session_factory()() as session:
        matter = session.get(Matter, matter_id)
        assert matter is not None
        matter.case_number = "WP(C) 999/2026"
        session.commit()
    stale = client.post(link_url, headers=auth_headers(token), json={"link_token": selection})
    assert stale.status_code == 409, stale.text
    with get_session_factory()() as session:
        assert session.scalar(select(func.count()).select_from(TrackedCaseBookmark)) == 0
    assert len(provider.search_calls) == 1


def test_matter_case_selection_fails_after_lifecycle_or_access_version_change(
    client: TestClient, monkeypatch
) -> None:
    token = _bootstrap(client)
    matter_id = _create_unlinked_resolution_matter(
        client, token, monkeypatch, cnr="DLHC010012342026"
    )
    provider = FakeCaseTrackingProvider()
    monkeypatch.setattr(
        "caseops_api.services.case_tracking.get_case_tracking_provider", lambda: provider
    )
    resolved = client.post(
        f"/api/case-tracking/matters/{matter_id}/resolve", headers=auth_headers(token)
    )
    selection = resolved.json()["results"][0]["link_token"]
    url = f"/api/case-tracking/matters/{matter_id}/link"
    with get_session_factory()() as session:
        matter = session.get(Matter, matter_id)
        assert matter is not None
        matter.access_policy_version += 1
        session.commit()
    denied = client.post(url, headers=auth_headers(token), json={"link_token": selection})
    assert denied.status_code == 409, denied.text
    with get_session_factory()() as session:
        matter = session.get(Matter, matter_id)
        assert matter is not None
        matter.access_policy_version -= 1
        matter.lifecycle_version += 1
        matter.status = "disposed"
        matter.is_active = False
        session.commit()
    terminal = client.post(url, headers=auth_headers(token), json={"link_token": selection})
    assert terminal.status_code == 409, terminal.text
    with get_session_factory()() as session:
        assert session.scalar(select(func.count()).select_from(TrackedCaseBookmark)) == 0
    assert len(provider.search_calls) == 1


def test_matter_case_selection_rechecks_current_member_access_under_lock(
    client: TestClient, monkeypatch
) -> None:
    owner_token = _bootstrap(client)
    matter_id = _create_unlinked_resolution_matter(
        client, owner_token, monkeypatch, cnr="DLHC010012342026"
    )
    member_id, member_token = _invite_member(
        client, owner_token, "case-link-member@example.com"
    )
    provider = FakeCaseTrackingProvider()
    monkeypatch.setattr(
        "caseops_api.services.case_tracking.get_case_tracking_provider", lambda: provider
    )
    resolved = client.post(
        f"/api/case-tracking/matters/{matter_id}/resolve",
        headers=auth_headers(member_token),
    )
    assert resolved.status_code == 200, resolved.text
    selection = resolved.json()["results"][0]["link_token"]
    with get_session_factory()() as session:
        matter = session.get(Matter, matter_id)
        assert matter is not None
        matter.restricted_access = True
        matter.access_policy_version += 1
        session.commit()
    denied = client.post(
        f"/api/case-tracking/matters/{matter_id}/link",
        headers=auth_headers(member_token),
        json={"link_token": selection},
    )
    assert denied.status_code == 404, denied.text
    with get_session_factory()() as session:
        assert session.scalar(select(func.count()).select_from(TrackedCaseBookmark)) == 0
        assert session.get(CompanyMembership, member_id) is not None
    assert len(provider.search_calls) == 1


def test_matter_case_resolution_uses_server_owned_cnr_and_rejects_conflicts(
    client: TestClient, monkeypatch
) -> None:
    token = _bootstrap(client)
    matter_id = _create_resolution_matter(client, token, cnr="DLHC010012342026")
    provider = FakeCaseTrackingProvider()
    monkeypatch.setattr(
        "caseops_api.services.case_tracking.get_case_tracking_provider", lambda: provider
    )
    resolved = client.post(
        f"/api/case-tracking/matters/{matter_id}/resolve", headers=auth_headers(token)
    )
    assert resolved.status_code == 200, resolved.text
    assert resolved.json()["status"] == "matched"
    assert len(resolved.json()["results"]) == 1
    assert resolved.json()["results"][0]["source_url"] is None
    assert provider.search_calls[0].cnr_number == "DLHC010012342026"

    original = provider.search_cases

    def _clear_provider_cache() -> None:
        with get_session_factory()() as session:
            session.execute(delete(ExternalProviderCache))
            session.commit()

    # 2026-09-26 (BUG-032): a normalized CNR identifies the case on its own, as
    # refresh and polling always required; free-text court wording no longer
    # overrides it. A conflicting case is one with a different CNR.
    def relabelled(*, query: CaseSearchQuery) -> list[ProviderCaseSnapshot]:
        return [replace(original(query=query)[0], court_name="High Court of Delhi")]

    _clear_provider_cache()
    provider.search_cases = relabelled  # type: ignore[method-assign]
    relabel = client.post(
        f"/api/case-tracking/matters/{matter_id}/resolve", headers=auth_headers(token)
    )
    assert relabel.status_code == 200, relabel.text
    assert relabel.json()["status"] == "matched"

    def conflicting(*, query: CaseSearchQuery) -> list[ProviderCaseSnapshot]:
        return [replace(original(query=query)[0], cnr_number="DLHC010099992026")]

    _clear_provider_cache()
    provider.search_cases = conflicting  # type: ignore[method-assign]
    mismatch = client.post(
        f"/api/case-tracking/matters/{matter_id}/resolve", headers=auth_headers(token)
    )
    assert mismatch.status_code == 200, mismatch.text
    assert mismatch.json() == {
        "status": "no_match", "provider": "ecourtsindia", "results": [],
        "reason": None, "case_number": None, "cnr_number": None,
    }


def test_matter_case_resolution_requires_complete_case_number_search(
    client: TestClient, monkeypatch
) -> None:
    token = _bootstrap(client)
    matter_id = _create_resolution_matter(client, token, cnr=None)
    provider = FakeCaseTrackingProvider()
    monkeypatch.setattr(
        "caseops_api.services.case_tracking.get_case_tracking_provider", lambda: provider
    )
    # eCourts v4 publishes the case type beside a bare registration number; without
    # it, "1/2026" cannot prove which case type it is (2026-09-26, BUG-032).
    published = provider.search_cases

    def typed(*, query: CaseSearchQuery) -> list[ProviderCaseSnapshot]:
        return [
            replace(
                snapshot,
                matching_identity=HearingIdentity(
                    cnr=snapshot.cnr_number,
                    case_number=snapshot.case_number,
                    case_type="WP(C)",
                    court_name=snapshot.court_name,
                    parties=tuple(snapshot.party_names),
                ),
            )
            for snapshot in published(query=query)
        ]

    provider.search_cases = typed  # type: ignore[method-assign]
    resolved = client.post(
        f"/api/case-tracking/matters/{matter_id}/resolve", headers=auth_headers(token)
    )
    assert resolved.status_code == 200, resolved.text
    assert resolved.json()["status"] == "matched"
    assert provider.search_calls[0].case_number == "1/2026"
    assert provider.search_calls[0].require_complete_results is True

    original = provider.search_cases

    def two(*, query: CaseSearchQuery) -> list[ProviderCaseSnapshot]:
        first = original(query=query)[0]
        second_identity = replace(first.matching_identity, cnr="DLHC010099992026")
        return [
            first,
            replace(first, cnr_number="DLHC010099992026", matching_identity=second_identity),
        ]

    with get_session_factory()() as session:
        session.execute(delete(ExternalProviderCache))
        session.commit()
    provider.search_cases = two  # type: ignore[method-assign]
    ambiguous = client.post(
        f"/api/case-tracking/matters/{matter_id}/resolve", headers=auth_headers(token)
    )
    assert ambiguous.status_code == 200, ambiguous.text
    assert ambiguous.json()["status"] == "multiple_matches"
    assert len(ambiguous.json()["results"]) == 2


def test_matter_case_resolution_no_paid_marker_blocks_transport(
    client: TestClient, monkeypatch
) -> None:
    token = _bootstrap(client)
    matter_id = _create_resolution_matter(client, token, cnr="DLHC010012342026")
    monkeypatch.setattr(
        "caseops_api.services.case_tracking.get_case_tracking_provider",
        ExplodingLiveCaseTrackingProvider,
    )
    response = client.post(
        f"/api/case-tracking/matters/{matter_id}/resolve",
        headers={
            **auth_headers(token),
            NO_PAID_PROVIDERS_HEADER: NO_PAID_PROVIDERS_VALUE,
        },
    )
    assert response.status_code == 409, response.text
    assert response.json()["code"] == "paid_provider_blocked_for_test"


def test_legacy_hearing_backfill_materializes_past_today_and_future_once(
    client: TestClient, monkeypatch
) -> None:
    monkeypatch.setenv("CASEOPS_CASE_TRACKING_ENABLED", "false")
    get_settings.cache_clear()
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    today = date.today()
    dates = (today - timedelta(days=1), today, today + timedelta(days=1))
    ids: list[str] = []
    for index, hearing_on in enumerate(dates):
        response = client.post(
            "/api/matters/",
            headers=auth_headers(token),
            json={
                "title": f"Legacy hearing {index}",
                "matter_code": f"LEGACY-HRG-{index}",
                "practice_area": "litigation",
                "forum_level": "high_court",
                "court_name": "Delhi High Court",
                "status": "active",
                "next_hearing_on": hearing_on.isoformat(),
            },
        )
        assert response.status_code == 200, response.text
        ids.append(response.json()["id"])
    cleared = client.post(
        "/api/matters/",
        headers=auth_headers(token),
        json={
            "title": "Legacy cleared hearing",
            "matter_code": "LEGACY-HRG-CLEARED",
            "practice_area": "litigation",
            "forum_level": "high_court",
            "court_name": "Delhi High Court",
            "status": "active",
        },
    )
    assert cleared.status_code == 200, cleared.text
    cleared_id = cleared.json()["id"]
    with get_session_factory()() as session:
        assert session.scalar(select(func.count()).select_from(TrackedCaseBookmark)) == 0
        for index, matter_id in enumerate(ids):
            matter = session.get(Matter, matter_id)
            assert matter is not None
            matter.next_hearing_source = "case_tracking" if index < 2 else "unknown"
        for row in session.scalars(select(MatterHearing).where(MatterHearing.matter_id.in_(ids))):
            session.delete(row)
        for row in session.scalars(
            select(MatterNextHearingHistory).where(MatterNextHearingHistory.matter_id.in_(ids))
        ):
            if row.matter_id != ids[0]:
                session.delete(row)
        session.commit()
        assert session.scalar(
            select(func.count()).select_from(MatterHearing).where(MatterHearing.matter_id.in_(ids))
        ) == 0

    context = _context_from_bootstrap(boot)
    with get_session_factory()() as session:
        assert backfill_legacy_next_hearings(session, company_id=context.company.id, limit=2) == 2
        session.commit()
        monkeypatch.setattr(
            "caseops_api.services.case_tracking.get_case_tracking_provider",
            lambda: pytest.fail("legacy backfill must not call a provider"),
        )
        runs = poll_tracked_cases(session, force=True)
        assert all(run.status == "skipped" for run in runs)
        assert backfill_legacy_next_hearings(session, company_id=context.company.id, limit=2) == 0
        session.commit()
        hearings = list(
            session.scalars(select(MatterHearing).where(MatterHearing.matter_id.in_(ids)))
        )
        assert len(hearings) == 3
        assert {row.hearing_on for row in hearings} == set(dates)
        assert all(row.status == "scheduled" for row in hearings)
        assert {
            row.matter_id: row.source for row in hearings
        } == {ids[0]: "case_tracking", ids[1]: "case_tracking", ids[2]: "unknown"}
        histories = list(
            session.scalars(
                select(MatterNextHearingHistory).where(MatterNextHearingHistory.matter_id.in_(ids))
            )
        )
        assert len(histories) == 3
        assert all(row.old_date is None and row.new_date in dates for row in histories)
        retained = next(row for row in histories if row.matter_id == ids[0])
        assert retained.source == "manual"
        assert session.get(Matter, cleared_id).next_hearing_on is None
        assert session.scalar(
            select(func.count())
            .select_from(MatterHearing)
            .where(MatterHearing.matter_id == cleared_id)
        ) == 0

    for hearing_on in dates:
        portfolio = client.get(
            f"/api/matters/hearing-portfolio?date={hearing_on.isoformat()}",
            headers=auth_headers(token),
        )
        assert portfolio.status_code == 200, portfolio.text
        assert portfolio.json()["total_count"] == 1


def test_tracked_snapshot_materializes_and_repairs_canonical_hearing(
    client: TestClient, monkeypatch
) -> None:
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    monkeypatch.setenv("CASEOPS_CASE_TRACKING_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_CASE_TRACKING_PROVIDER", "ecourtsindia")
    monkeypatch.setenv("CASEOPS_ECOURTSINDIA_API_BASE_URL", "https://provider.example")
    monkeypatch.setenv("CASEOPS_ECOURTSINDIA_API_TOKEN", "emulator-only")
    get_settings.cache_clear()
    created = client.post(
        "/api/matters/",
        headers=auth_headers(token),
        json={
            "title": "Tracked next hearing",
            "matter_code": "TRACKED-HRG-001",
            "practice_area": "litigation",
            "forum_level": "high_court",
            "court_name": "Delhi High Court",
            "case_number": "WP(C) 1/2026",
            "cnr_number": "DLHC010012342026",
            "status": "active",
        },
    )
    assert created.status_code == 200, created.text
    matter_id = created.json()["id"]
    hearing_on = date.today() + timedelta(days=30)
    snapshot = ProviderCaseSnapshot(
        provider="ecourtsindia",
        cnr_number="DLHC010012342026",
        case_number="WP(C) 1/2026",
        court_code="DLHC",
        court_name="Delhi High Court",
        case_title="Tracked next hearing",
        current_status="Pending",
        next_hearing_on=hearing_on,
    )
    with get_session_factory()() as session:
        tracked = session.scalar(select(TrackedCase))
        assert tracked is not None
        assert any(bookmark.matter_id == matter_id for bookmark in tracked.bookmarks)
        context = _context_from_bootstrap(boot)
        apply_snapshot(session, context=context, tracked_case=tracked, snapshot=snapshot)
        session.commit()
        matter = session.get(Matter, matter_id)
        assert matter is not None
        assert matter.next_hearing_on == hearing_on
        assert matter.next_hearing_source == "case_tracking"
        assert session.scalar(
            select(func.count())
            .select_from(MatterHearing)
            .where(
                MatterHearing.matter_id == matter_id,
                MatterHearing.hearing_on == hearing_on,
                MatterHearing.status == "scheduled",
            )
        ) == 1
        for hearing in session.scalars(
            select(MatterHearing).where(MatterHearing.matter_id == matter_id)
        ):
            session.delete(hearing)
        session.commit()
        apply_snapshot(session, context=context, tracked_case=tracked, snapshot=snapshot)
        session.commit()
        assert session.scalar(
            select(func.count())
            .select_from(MatterHearing)
            .where(MatterHearing.matter_id == matter_id, MatterHearing.hearing_on == hearing_on)
        ) == 1


def test_ecourts_provider_uses_partner_paths_and_normalizes_payloads() -> None:
    requests: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        if request.method == "GET" and request.url.path == "/api/partner/search":
            return httpx.Response(
                200,
                json={
                    "data": {
                        "results": [
                            {
                                "cnr": "DLHC010012342026",
                                "caseNumber": "WP(C) 1/2026",
                                "cnrCourtCode": "DLHC",
                                "petitioners": ["Example Petitioner"],
                                "respondents": ["Example Respondent"],
                                "caseStatus": "PENDING",
                                "nextHearingDate": "2026-06-15T00:00:00Z",
                            }
                        ],
                        "descriptions": {
                            "enumLookup": {
                                "caseStatus": {"PENDING": "Pending"},
                                "courtCode": {"DLHC": "Delhi High Court"},
                            }
                        },
                    }
                },
            )
        if request.method == "GET" and request.url.path == "/api/partner/case/DLHC010012342026":
            return httpx.Response(
                200,
                json={
                    "data": {
                        "courtCaseData": {
                            "cnr": "DLHC010012342026",
                            "caseNumber": "WP(C) 1/2026",
                            "cnrCourtCode": "DLHC",
                            "petitioners": ["Example Petitioner"],
                            "respondents": ["Example Respondent"],
                            "caseStatus": "PENDING",
                            "nextHearingDate": "2026-06-15T00:00:00Z",
                            "interimOrders": [
                                {
                                    "orderUrl": "order-1.pdf",
                                    "description": "Interim order",
                                    "orderDate": "2026-05-26",
                                    "markdownContent": "# Interim order\n\nOfficial directions.",
                                }
                            ],
                            "judgmentOrders": [
                                {
                                    "orderUrl": "judgment-1.pdf",
                                    "description": "Final judgment",
                                    "orderDate": "2026-05-27",
                                }
                            ],
                        },
                        "files": {
                            "files": [
                                {
                                    "pdfFile": "DLHC010012342026-judgment-1.pdf",
                                    "markdownFile": "DLHC010012342026-judgment-1.md",
                                    "markdownContent": (
                                        "# Final judgment\n\nOfficial final directions."
                                    ),
                                }
                            ]
                        },
                        "descriptions": {
                            "enumLookup": {
                                "caseStatus": {"PENDING": "Pending"},
                                "courtCode": {"DLHC": "Delhi High Court"},
                            }
                        },
                    }
                },
            )
        if request.method == "POST" and request.url.path == "/api/partner/case/bulk-refresh-status":
            assert json.loads(request.content) == {"cnrs": ["DLHC010012342026"]}
            return httpx.Response(
                200,
                json={
                    "data": {
                        "results": [
                            {
                                "cnr": "DLHC010012342026",
                                "status": "COMPLETED",
                                "requestedAt": datetime.now(UTC).isoformat(),
                            }
                        ]
                    }
                },
            )
        return httpx.Response(404, json={"detail": request.url.path})

    provider = EcourtsIndiaApiProvider(
        base_url="https://webapi.ecourtsindia.com",
        token="test-token",
        transport=httpx.MockTransport(handler),
    )

    results = provider.search_cases(
        query=CaseSearchQuery(query="Example Petitioner", court_code="DLHC")
    )
    assert len(results) == 1
    assert results[0].case_title == "Example Petitioner v Example Respondent"
    assert results[0].court_name == "Delhi High Court"
    assert results[0].current_status == "Pending"
    assert results[0].next_hearing_on == date(2026, 6, 15)
    assert requests[0].url.path == "/api/partner/search"
    assert requests[0].url.params["query"] == "Example Petitioner"
    assert requests[0].url.params["courtCodes"] == "DLHC"

    snapshot = provider.get_case_by_cnr(cnr="DLHC010012342026")
    assert snapshot.orders[0].title == "Interim order dated 2026-05-26"
    assert snapshot.orders[0].source_url == (
        "https://webapi.ecourtsindia.com/api/partner/case/DLHC010012342026/order/order-1.pdf"
    )
    assert snapshot.orders[0].text == "# Interim order\n\nOfficial directions."
    assert snapshot.orders[0].text_truncated is False
    assert snapshot.judgments[0].title == "Final judgment dated 2026-05-27"
    assert snapshot.judgments[0].text == ("# Final judgment\n\nOfficial final directions.")
    assert snapshot.judgments[0].text_truncated is False
    assert requests[1].url.path == "/api/partner/case/DLHC010012342026"

    refresh = provider.refresh_cases(cnrs=["DLHC010012342026", "DLHC010012342026"])
    assert refresh.errors == {}
    assert len(refresh.snapshots) == 1
    assert requests[2].method == "POST"
    assert requests[2].url.path == "/api/partner/case/bulk-refresh-status"
    assert refresh.confirmed_cost_minor_by_cnr == {"DLHC010012342026": 150}


def test_ecourts_case_detail_round_trips_through_exact_case_number_search() -> None:
    requests: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        if request.url.path == "/api/partner/case/DLND020047882015":
            return httpx.Response(
                200,
                json={
                    "data": {
                        "courtCaseData": {
                            "cnr": "DLND020047882015",
                            "caseNumber": "202400248072016",
                            "registrationNumber": "24807/2016",
                            # Historical case-detail records can expose only
                            # the numeric suffix; the CNR remains canonical.
                            "cnrCourtCode": "2",
                            "petitioners": ["MR.ARUN JAITLEY"],
                            "respondents": ["MR. ARVIND KEJRIWAL"],
                            "caseStatus": "DISPOSED",
                        },
                        "descriptions": {
                            "enumLookup": {
                                "caseStatus": {"DISPOSED": "Disposed"},
                                "courtCode": {
                                    "2": ("Chief Metropolitan Magistrate, New Delhi, PHC")
                                },
                            }
                        },
                    }
                },
            )
        if request.url.path == "/api/partner/search":
            assert request.url.params.get("caseNumbers") == "24807/2016"
            assert request.url.params.get("courtCodes") == "DLND02"
            assert "query" not in request.url.params
            return httpx.Response(
                200,
                json={
                    "data": {
                        "results": [
                            {
                                "cnr": "DLND020047882015",
                                "registrationNumber": "24807/2016",
                                "courtCode": "DLND02",
                                "petitioners": ["MR.ARUN JAITLEY"],
                                "respondents": ["MR. ARVIND KEJRIWAL"],
                                "caseStatus": "DISPOSED",
                            }
                        ],
                        "enumDescriptions": {
                            "enumLookup": {
                                "caseStatus": {"DISPOSED": "Disposed"},
                                "courtCode": {
                                    "DLND02": ("Chief Metropolitan Magistrate, New Delhi, PHC")
                                },
                            }
                        },
                    }
                },
            )
        return httpx.Response(404, json={"detail": request.url.path})

    provider = EcourtsIndiaApiProvider(
        base_url="https://webapi.ecourtsindia.com",
        token="test-token",
        transport=httpx.MockTransport(handler),
    )

    detail = provider.get_case_by_cnr(cnr="DLND020047882015")
    assert detail.case_number == "24807/2016"
    assert detail.court_code == "DLND02"

    matches = provider.search_cases(
        query=CaseSearchQuery(
            case_number=detail.case_number,
            court_code=detail.court_code,
        )
    )
    assert len(matches) == 1
    assert matches[0].cnr_number == detail.cnr_number
    assert matches[0].case_number == detail.case_number
    assert matches[0].court_code == detail.court_code
    assert matches[0].court_name == detail.court_name
    assert len(requests) == 2


def test_ecourts_readable_case_number_wins_over_registration_number() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/api/partner/search"
        return httpx.Response(
            200,
            json={
                "data": {
                    "results": [
                        {
                            "cnr": "DLHC0108471512026",
                            "caseNumber": "WP(C) 847151/2026",
                            "registrationNumber": "847151/2026",
                            "courtCode": "DLHC",
                        }
                    ]
                }
            },
        )

    provider = EcourtsIndiaApiProvider(
        base_url="https://webapi.ecourtsindia.com",
        token="test-token",
        transport=httpx.MockTransport(handler),
    )

    result = provider.search_cases(
        query=CaseSearchQuery(case_number="WP(C) 847151/2026", court_code="DLHC")
    )

    assert result[0].case_number == "WP(C) 847151/2026"
    assert result[0].matching_identity is not None
    assert result[0].matching_identity.case_number == "WP(C) 847151/2026"


def test_ecourts_provider_classifies_payment_required_without_exposing_body() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            402,
            request=request,
            json={"internal_billing_message": "provider account balance exhausted"},
        )

    provider = EcourtsIndiaApiProvider(
        base_url="https://webapi.ecourtsindia.com",
        token="test-token",
        transport=httpx.MockTransport(handler),
    )

    with pytest.raises(CaseTrackingProviderError) as raised:
        provider.get_case_by_cnr(cnr="DLHC010012342026")

    assert str(raised.value) == "Case tracking provider refresh failed."
    assert raised.value.response_class == "billing"
    assert raised.value.http_status_code == 402
    assert "balance" not in str(raised.value)

    bulk = provider.refresh_cases(cnrs=["DLHC010012342026"])
    assert bulk.snapshots == []
    assert bulk.errors == {
        "DLHC010012342026": "Case tracking provider bulk refresh failed. [billing]"
    }


def test_payment_required_persists_recoverable_billing_provider_health(
    client: TestClient,
    monkeypatch,
) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            402,
            request=request,
            json={"internal_billing_message": "provider account balance exhausted"},
        )

    provider = EcourtsIndiaApiProvider(
        base_url="https://webapi.ecourtsindia.com",
        token="test-token",
        transport=httpx.MockTransport(handler),
    )
    monkeypatch.setattr(
        "caseops_api.services.case_tracking.get_case_tracking_provider",
        lambda: provider,
    )
    token = _bootstrap(client)
    created = client.post(
        "/api/case-tracking/bookmarks",
        headers=auth_headers(token),
        json={
            "provider": "ecourtsindia",
            "cnr_number": "DLHC010012342026",
            "court_code": "DLHC",
            "court_name": "Delhi High Court",
            "case_title": "Payment boundary fixture",
        },
    )
    assert created.status_code == 201, created.text

    refresh = client.post(
        f"/api/case-tracking/bookmarks/{created.json()['id']}/refresh",
        headers=auth_headers(token),
    )
    assert refresh.status_code == 503
    assert "prepaid balance is exhausted" in refresh.text
    assert "internal_billing_message" not in refresh.text

    with get_session_factory()() as session:
        operation = session.scalar(select(TrackedCaseProviderOperation))
        tracked_case = session.scalar(select(TrackedCase))
        assert operation is not None
        assert tracked_case is not None
        assert operation.response_class == "billing"
        assert tracked_case.last_response_class == "billing"
        assert tracked_case.provider_freshness_status == "never_succeeded"
        assert "balance" not in (operation.error_redacted or "")
        reservation = session.scalar(select(ProviderSpendReservation))
        assert reservation is not None
        assert reservation.status == "released"
        assert session.scalar(select(func.count()).select_from(BillingAccount)) == 0
        assert session.scalar(select(func.count()).select_from(BillingSubscription)) == 0


def test_case_search_rejects_invented_court_code_before_provider_call(
    client: TestClient,
    monkeypatch,
) -> None:
    token = _bootstrap(client)
    provider = FakeCaseTrackingProvider()
    monkeypatch.setattr(
        "caseops_api.services.case_tracking.get_case_tracking_provider",
        lambda: provider,
    )

    response = client.post(
        "/api/case-tracking/search",
        headers=auth_headers(token),
        json={
            "query": "Reliance Industries vs Regulatory",
            "case_number": "CIV-114/2026",
            "court_code": "COURT-FORUM-114",
        },
    )

    assert response.status_code == 422, response.text
    assert "provider-published alphanumeric search code" in response.text
    assert provider.search_calls == []


def test_provider_numeric_court_code_round_trips_into_case_number_search(
    client: TestClient,
    monkeypatch,
) -> None:
    token = _bootstrap(client)
    provider = FakeCaseTrackingProvider()
    original_search = provider.search_cases

    def search_cases(*, query: CaseSearchQuery) -> list[ProviderCaseSnapshot]:
        if query.cnr_number:
            provider.search_calls.append(query)
            return [
                ProviderCaseSnapshot(
                    provider="ecourtsindia",
                    cnr_number=query.cnr_number,
                    case_number="202400248072016",
                    court_code="2",
                    court_name="Chief Metropolitan Magistrate, New Delhi, PHC",
                    case_title="Provider Petitioner v Provider Respondent",
                    party_names=["Provider Petitioner", "Provider Respondent"],
                    current_status="Pending",
                    current_stage="Evidence",
                    next_hearing_on=date(2026, 9, 10),
                )
            ]
        return original_search(query=query)

    monkeypatch.setattr(provider, "search_cases", search_cases)
    monkeypatch.setattr(
        "caseops_api.services.case_tracking.get_case_tracking_provider",
        lambda: provider,
    )

    by_cnr = client.post(
        "/api/case-tracking/search",
        headers=auth_headers(token),
        json={"cnr_number": "DLND020047882015"},
    )
    assert by_cnr.status_code == 200, by_cnr.text
    result = by_cnr.json()["results"][0]
    assert result["court_code"] == "2"

    by_case_number = client.post(
        "/api/case-tracking/search",
        headers=auth_headers(token),
        json={
            "case_number": result["case_number"],
            "court_code": result["court_code"],
        },
    )

    assert by_case_number.status_code == 200, by_case_number.text
    assert provider.search_calls[-1].case_number == "202400248072016"
    assert provider.search_calls[-1].court_code == "2"


def test_case_tracking_search_bookmark_update_and_archive(
    client: TestClient,
    monkeypatch,
) -> None:
    token = _bootstrap(client)
    provider = FakeCaseTrackingProvider()
    monkeypatch.setattr(
        "caseops_api.services.case_tracking.get_case_tracking_provider",
        lambda: provider,
    )

    search = client.post(
        "/api/case-tracking/search",
        headers=auth_headers(token),
        json={"cnr_number": "dlhc-0100-1234-2026"},
    )
    assert search.status_code == 200, search.text
    result = search.json()["results"][0]
    assert result["cnr_number"] == "DLHC010012342026"
    assert provider.search_calls[0].cnr_number == "DLHC010012342026"

    create = client.post(
        "/api/case-tracking/bookmarks",
        headers=auth_headers(token),
        json={
            "provider": result["provider"],
            "cnr_number": result["cnr_number"],
            "case_number": result["case_number"],
            "court_code": result["court_code"],
            "court_name": result["court_name"],
            "case_title": result["case_title"],
            "party_names": result["party_names"],
            "current_status": result["current_status"],
            "current_stage": result["current_stage"],
            "next_hearing_on": result["next_hearing_on"],
        },
    )
    assert create.status_code == 201, create.text
    bookmark_id = create.json()["id"]
    duplicate = client.post(
        "/api/case-tracking/bookmarks",
        headers=auth_headers(token),
        json={
            "provider": result["provider"],
            "cnr_number": result["cnr_number"],
            "case_number": result["case_number"],
            "court_code": result["court_code"],
            "court_name": result["court_name"],
            "case_title": result["case_title"],
            "party_names": result["party_names"],
            "current_status": result["current_status"],
            "current_stage": result["current_stage"],
            "next_hearing_on": result["next_hearing_on"],
        },
    )
    assert duplicate.status_code == 201, duplicate.text
    assert duplicate.json()["id"] == bookmark_id
    with get_session_factory()() as session:
        assert (
            session.scalar(
                select(func.count())
                .select_from(TrackedCase)
                .where(TrackedCase.cnr_number == "DLHC010012342026")
            )
            == 1
        )

    listed = client.get("/api/case-tracking/bookmarks", headers=auth_headers(token))
    assert listed.status_code == 200, listed.text
    assert listed.json()["bookmarks"][0]["tracked_case"]["case_title"].startswith("Example")

    patched = client.patch(
        f"/api/case-tracking/bookmarks/{bookmark_id}",
        headers=auth_headers(token),
        json={"notification_enabled": False, "name": "Tracked writ"},
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()["notification_enabled"] is False
    assert patched.json()["name"] == "Tracked writ"

    archived = client.patch(
        f"/api/case-tracking/bookmarks/{bookmark_id}",
        headers=auth_headers(token),
        json={"is_archived": True},
    )
    assert archived.status_code == 200, archived.text
    assert archived.json()["is_archived"] is True
    assert (
        client.get("/api/case-tracking/bookmarks", headers=auth_headers(token)).json()["bookmarks"]
        == []
    )


def test_case_tracking_refresh_detects_order_and_enqueues_in_app_idempotently(
    client: TestClient,
    monkeypatch,
) -> None:
    token = _bootstrap(client)
    provider = FakeCaseTrackingProvider()
    monkeypatch.setattr(
        "caseops_api.services.case_tracking.get_case_tracking_provider",
        lambda: provider,
    )
    create = client.post(
        "/api/case-tracking/bookmarks",
        headers=auth_headers(token),
        json={
            "provider": "ecourtsindia",
            "cnr_number": "DLHC010012342026",
            "case_number": "WP(C) 1/2026",
            "court_code": "DLHC",
            "court_name": "Delhi High Court",
            "case_title": "Example Petitioner v Example Respondent",
            "notification_enabled": True,
        },
    )
    assert create.status_code == 201, create.text
    bookmark_id = create.json()["id"]

    refresh = client.post(
        f"/api/case-tracking/bookmarks/{bookmark_id}/refresh",
        headers=auth_headers(token),
    )
    assert refresh.status_code == 200, refresh.text
    body = refresh.json()
    assert body["delivery_status"] == "in_app_only"
    assert len(body["created_updates"]) == 1
    assert body["created_updates"][0]["update_type"] == "new_order"
    assert body["created_updates"][0]["source_url"].startswith(
        f"/api/case-tracking/bookmarks/{bookmark_id}/updates/",
    )
    assert "provider.example" not in json.dumps(body)
    assert "lawyer review" in body["created_updates"][0]["ai_summary"]["review_framing"]

    with get_session_factory()() as session:
        legacy_update = session.scalar(select(TrackedCaseUpdate))
        assert legacy_update is not None
        legacy_update.source_text = None
        legacy_update.source_text_sha256 = None
        legacy_update.source_text_truncated = False
        session.commit()

    rerun = client.post(
        f"/api/case-tracking/bookmarks/{bookmark_id}/refresh",
        headers=auth_headers(token),
    )
    assert rerun.status_code == 200, rerun.text
    assert rerun.json()["created_updates"] == []

    updates = client.get(
        f"/api/case-tracking/bookmarks/{bookmark_id}/updates",
        headers=auth_headers(token),
    )
    assert updates.status_code == 200, updates.text
    assert len(updates.json()["updates"]) == 1
    assert updates.json()["updates"][0]["source_url"].startswith(
        f"/api/case-tracking/bookmarks/{bookmark_id}/updates/",
    )
    assert "provider.example" not in json.dumps(updates.json())

    with get_session_factory()() as session:
        restored_update = session.scalar(select(TrackedCaseUpdate))
        assert restored_update is not None
        assert restored_update.source_text == ("The court issued directions and listed the matter.")
        assert restored_update.source_text_sha256
        assert restored_update.source_text_truncated is False
        operations = list(
            session.scalars(
                select(TrackedCaseProviderOperation).order_by(
                    TrackedCaseProviderOperation.created_at
                )
            )
        )
        snapshots = list(session.scalars(select(TrackedCaseProviderSnapshot)))
        assert [row.status for row in operations] == ["succeeded", "no_change"]
        assert [row.response_class for row in operations] == ["success", "no_change"]
        assert len(snapshots) == 2
        assert snapshots[0].raw_hash
        assert snapshots[0].normalized_hash
        assert "current_status" in snapshots[0].normalized_json
        assert operations[0].correlation_id != operations[1].correlation_id
        intents = list(session.scalars(select(NotificationDeliveryIntent)))
        # Critical new_order updates emit Tier 1 in_app + email intents idempotently.
        assert {row.channel for row in intents} == {"in_app", "email"}
        assert len(intents) == 2
        assert {row.event_type for row in intents} == {"case_tracking.new_order"}


def test_exact_release_smoke_is_qa_only_idempotent_and_reuses_verified_evidence(
    client: TestClient,
    monkeypatch,
) -> None:
    release_sha = "a" * 40
    monkeypatch.setenv("CASEOPS_RELEASE_SHA", release_sha)
    monkeypatch.setenv("CASEOPS_CASE_TRACKING_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_CASE_TRACKING_PROVIDER", "ecourtsindia")
    monkeypatch.setenv("CASEOPS_ECOURTSINDIA_API_BASE_URL", "https://provider.example")
    monkeypatch.setenv("CASEOPS_ECOURTSINDIA_API_TOKEN", "server-side-token")
    get_settings.cache_clear()
    provider = FakeCaseTrackingProvider()
    monkeypatch.setattr(
        "caseops_api.services.case_tracking.get_case_tracking_provider",
        lambda: provider,
    )
    token = _bootstrap(client)
    headers = auth_headers(token)
    create = client.post(
        "/api/case-tracking/bookmarks",
        headers=headers,
        json={
            "provider": "ecourtsindia",
            "cnr_number": "DLHC010012342026",
            "case_number": "WP(C) 1/2026",
            "court_code": "DLHC",
            "court_name": "Delhi High Court",
            "case_title": "Approved release smoke fixture",
            "notification_enabled": True,
            "metadata": {"release_smoke_fixture": True},
        },
    )
    assert create.status_code == 201, create.text
    bookmark_id = create.json()["id"]

    # Provider evidence is acquired by the product workflow, never by release
    # verification. The fake transport keeps this regression free of spend.
    seeded = client.post(
        f"/api/case-tracking/bookmarks/{bookmark_id}/refresh",
        headers=headers,
    )
    assert seeded.status_code == 200, seeded.text
    assert provider.refresh_calls == ["DLHC010012342026"]
    with get_session_factory()() as session:
        provider_evidence = session.scalar(
            select(TrackedCaseProviderOperation).where(
                TrackedCaseProviderOperation.operation_type == "manual"
            )
        )
        assert provider_evidence is not None
        provider_evidence_operation_id = provider_evidence.id

    first = client.post(
        f"/api/case-tracking/bookmarks/{bookmark_id}/release-smoke",
        headers=headers,
        json={"release_sha": release_sha},
    )
    assert first.status_code == 200, first.text
    body = first.json()
    assert body["release_sha"] == release_sha
    assert body["response_class"] == "verified_cached"
    assert body["evidence_mode"] == "verified_cached"
    assert body["provider_call_performed"] is False
    assert body["provider_evidence_operation_id"] == provider_evidence_operation_id
    assert body["provider_evidence_operation_id"] != body["operation_id"]
    assert body["provider_evidence_age_seconds"] >= 0
    assert body["reused"] is False
    assert body["bookmark"]["tracked_case"]["freshness_status"] == "fresh"
    assert body["bookmark"]["tracked_case"]["last_provider_successful_at"]
    assert body["source_update"]["source_url"].startswith(
        f"/api/case-tracking/bookmarks/{bookmark_id}/updates/"
    )
    assert "provider.example" not in json.dumps(body)

    second = client.post(
        f"/api/case-tracking/bookmarks/{bookmark_id}/release-smoke",
        headers=headers,
        json={"release_sha": release_sha},
    )
    assert second.status_code == 200, second.text
    assert second.json()["reused"] is True
    assert second.json()["operation_id"] == body["operation_id"]
    assert provider.refresh_calls == ["DLHC010012342026"]

    cached_release_sha = "b" * 40
    monkeypatch.setenv("CASEOPS_RELEASE_SHA", cached_release_sha)
    get_settings.cache_clear()
    with get_session_factory()() as session:
        tracked_case = session.scalar(select(TrackedCase))
        assert tracked_case is not None
        tracked_case.last_response_class = "rate_limit"
        tracked_case.last_error = "Provider quota requires operator attention."
        tracked_case.provider_freshness_status = "stale"
        tracked_case.next_provider_refresh_at = datetime.now(UTC) - timedelta(minutes=1)
        update = session.scalar(select(TrackedCaseUpdate))
        assert update is not None
        update.source_text = None
        update.source_text_sha256 = None
        update.source_text_truncated = False
        session.commit()
        unchanged_health = {
            "last_response_class": tracked_case.last_response_class,
            "last_error": tracked_case.last_error,
            "provider_freshness_status": tracked_case.provider_freshness_status,
            "last_provider_successful_at": tracked_case.last_provider_successful_at,
            "last_provider_checked_at": tracked_case.last_provider_checked_at,
            "last_provider_attempted_at": tracked_case.last_provider_attempted_at,
            "last_operation_id": tracked_case.last_operation_id,
        }

    cached = client.post(
        f"/api/case-tracking/bookmarks/{bookmark_id}/release-smoke",
        headers=headers,
        json={"release_sha": cached_release_sha},
    )
    assert cached.status_code == 200, cached.text
    cached_body = cached.json()
    assert cached_body["response_class"] == "verified_cached"
    assert cached_body["evidence_mode"] == "verified_cached"
    assert cached_body["provider_call_performed"] is False
    assert cached_body["provider_evidence_operation_id"] == provider_evidence_operation_id
    assert cached_body["source_text_sha256"]
    assert cached_body["bookmark"]["tracked_case"]["provider_health"] == "degraded"
    assert cached_body["bookmark"]["tracked_case"]["manual_refresh_allowed"] is True
    assert provider.refresh_calls == ["DLHC010012342026"]

    with get_session_factory()() as session:
        restored = session.scalar(select(TrackedCaseUpdate))
        assert restored is not None
        assert restored.source_text == "The court issued directions and listed the matter."
        assert (
            restored.source_text_sha256
            == hashlib.sha256(restored.source_text.encode("utf-8")).hexdigest()
        )
        assert restored.source_text_truncated is False
        tracked_case = session.scalar(select(TrackedCase))
        assert tracked_case is not None
        assert {
            "last_response_class": tracked_case.last_response_class,
            "last_error": tracked_case.last_error,
            "provider_freshness_status": tracked_case.provider_freshness_status,
            "last_provider_successful_at": tracked_case.last_provider_successful_at,
            "last_provider_checked_at": tracked_case.last_provider_checked_at,
            "last_provider_attempted_at": tracked_case.last_provider_attempted_at,
            "last_operation_id": tracked_case.last_operation_id,
        } == unchanged_health
        backfill_audit = session.scalar(
            select(AuditEvent).where(AuditEvent.action == "case_tracking.source_text_backfilled")
        )
        assert backfill_audit is not None
        backfill_metadata = json.loads(backfill_audit.metadata_json or "{}")
        assert backfill_metadata["provenance"] == "verified_provider_snapshot"
        assert backfill_metadata["provider_evidence_operation_id"] == (
            provider_evidence_operation_id
        )
        assert backfill_metadata["provider_snapshot_raw_hash"]

        restored.source_text = None
        restored.source_text_sha256 = None
        snapshot = session.scalar(
            select(TrackedCaseProviderSnapshot).where(
                TrackedCaseProviderSnapshot.operation_id == provider_evidence_operation_id
            )
        )
        assert snapshot is not None
        raw_snapshot = dict(snapshot.raw_json)
        raw_snapshot["orders"] = [dict(item) for item in raw_snapshot["orders"]]
        raw_snapshot["orders"][0]["text"] = None
        snapshot.raw_json = raw_snapshot
        snapshot.raw_hash = hashlib.sha256(
            json.dumps(
                raw_snapshot,
                default=str,
                sort_keys=True,
                separators=(",", ":"),
            ).encode("utf-8")
        ).hexdigest()
        tracked_case = session.scalar(select(TrackedCase))
        assert tracked_case is not None
        tracked_case.case_number = "213400001382024"
        tracked_case.normalized_case_number = "213400001382024"
        tracked_case.court_name = "DLHC"
        authority_text = "Official corpus copy of the court's final directions."
        authority_hash = hashlib.sha256(authority_text.encode("utf-8")).hexdigest()
        session.add(
            AuthorityDocument(
                source="ecourts-hc",
                adapter_name="release-smoke-authority-test",
                court_name="Delhi High Court",
                forum_level="high_court",
                document_type="judgment",
                title="Example Petitioner v Example Respondent",
                case_reference="WP(C) 1/2026",
                case_number="WP(C) 1/2026",
                decision_date=date(2026, 5, 26),
                canonical_key=f"release-smoke-authority-{authority_hash[:32]}",
                source_reference="DLHC010012342026_1_2026-05-26.pdf",
                content_hash=authority_hash,
                source_version="official-v1",
                retrieved_at=datetime.now(UTC),
                source_access_state="available",
                summary=authority_text,
                document_text=authority_text,
                extracted_char_count=len(authority_text),
            )
        )
        session.commit()

    authority_release_sha = "e" * 40
    monkeypatch.setenv("CASEOPS_RELEASE_SHA", authority_release_sha)
    get_settings.cache_clear()
    authority_cached = client.post(
        f"/api/case-tracking/bookmarks/{bookmark_id}/release-smoke",
        headers=headers,
        json={"release_sha": authority_release_sha},
    )
    assert authority_cached.status_code == 200, authority_cached.text
    authority_body = authority_cached.json()
    assert authority_body["response_class"] == "verified_cached"
    assert authority_body["source_text_sha256"] == authority_hash
    assert provider.refresh_calls == ["DLHC010012342026"]

    with get_session_factory()() as session:
        authority_update = session.scalar(select(TrackedCaseUpdate))
        assert authority_update is not None
        assert authority_update.source_text == authority_text
        assert authority_update.provider_metadata_json["source_text_provenance"] == (
            "verified_authority_document"
        )
        assert authority_update.provider_metadata_json["authority_match_mode"] == (
            "ecourts_cnr_order_reference"
        )
        authority_audit = session.scalar(
            select(AuditEvent)
            .where(
                AuditEvent.action == "case_tracking.source_text_backfilled",
                AuditEvent.target_id == authority_update.id,
            )
            .order_by(AuditEvent.created_at.desc())
        )
        assert authority_audit is not None
        authority_audit_metadata = json.loads(authority_audit.metadata_json or "{}")
        assert authority_audit_metadata["provenance"] == "verified_authority_document"
        assert authority_audit_metadata["authority_match_mode"] == ("ecourts_cnr_order_reference")

        # An exact order-2 URL may never fall back to order 1 merely because
        # both records share a case, court, and decision date.
        authority_update.source_text = None
        authority_update.source_text_sha256 = None
        authority_update.source_url = (
            "https://provider.example/api/partner/case/DLHC010012342026/order/order-2.pdf"
        )
        bookmark = session.get(TrackedCaseBookmark, bookmark_id)
        assert bookmark is not None
        assert (
            _release_smoke_authority_source_text(
                session,
                bookmark=bookmark,
                update=authority_update,
            )
            is None
        )
        session.rollback()

    jobs = client.get(
        "/api/admin/provider-operations/jobs?include_resolved=true",
        headers=headers,
    )
    assert jobs.status_code == 200, jobs.text
    cached_job = next(
        row for row in jobs.json()["operations"] if row["response_class"] == "verified_cached"
    )
    assert cached_job["status"] == "succeeded"
    assert any("made no external call" in note for note in cached_job["notes"])

    with get_session_factory()() as session:
        update = session.scalar(select(TrackedCaseUpdate))
        assert update is not None
        update.source_text = f"{update.source_text} corrupted"
        session.commit()
    corrupt_release_sha = "c" * 40
    monkeypatch.setenv("CASEOPS_RELEASE_SHA", corrupt_release_sha)
    get_settings.cache_clear()
    corrupt = client.post(
        f"/api/case-tracking/bookmarks/{bookmark_id}/release-smoke",
        headers=headers,
        json={"release_sha": corrupt_release_sha},
    )
    assert corrupt.status_code == 409
    assert corrupt.json()["detail"] == "Cached provider source failed integrity verification."
    assert provider.refresh_calls == ["DLHC010012342026"]

    stale = client.post(
        f"/api/case-tracking/bookmarks/{bookmark_id}/release-smoke",
        headers=headers,
        json={"release_sha": "d" * 40},
    )
    assert stale.status_code == 409
    assert "serving API revision" in stale.json()["detail"]

    with get_session_factory()() as session:
        operation = session.scalar(
            select(TrackedCaseProviderOperation).where(
                TrackedCaseProviderOperation.id == body["operation_id"]
            )
        )
        assert operation is not None
        assert operation.operation_type == "canary"
        assert operation.correlation_id == f"release:{release_sha}"
        assert operation.metadata_json["cost_disclosed"] is True
        cached_operation = session.scalar(
            select(TrackedCaseProviderOperation).where(
                TrackedCaseProviderOperation.id == cached_body["operation_id"]
            )
        )
        assert cached_operation is not None
        assert cached_operation.status == "succeeded"
        assert cached_operation.response_class == "verified_cached"
        assert cached_operation.attempts == 0
        assert cached_operation.cost_minor == 0
        assert cached_operation.metadata_json["provider_call_performed"] is False
        audits = list(
            session.scalars(
                select(AuditEvent).where(AuditEvent.action == "case_tracking.release_smoke")
            )
        )
        assert len(audits) == 3


def test_release_smoke_rejects_an_untagged_bookmark(
    client: TestClient,
    monkeypatch,
) -> None:
    release_sha = "c" * 40
    monkeypatch.setenv("CASEOPS_RELEASE_SHA", release_sha)
    get_settings.cache_clear()
    token = _bootstrap(client)
    headers = auth_headers(token)
    create = client.post(
        "/api/case-tracking/bookmarks",
        headers=headers,
        json={
            "provider": "ecourtsindia",
            "cnr_number": "DLHC010099992026",
            "court_code": "DLHC",
            "court_name": "Delhi High Court",
            "case_title": "Ordinary client bookmark",
        },
    )
    assert create.status_code == 201, create.text
    response = client.post(
        f"/api/case-tracking/bookmarks/{create.json()['id']}/release-smoke",
        headers=headers,
        json={"release_sha": release_sha},
    )
    assert response.status_code == 403
    assert "approved QA fixture" in response.json()["detail"]


def test_release_smoke_without_cached_evidence_never_calls_provider(
    client: TestClient,
    monkeypatch,
) -> None:
    release_sha = "f" * 40
    monkeypatch.setenv("CASEOPS_RELEASE_SHA", release_sha)
    monkeypatch.setenv("CASEOPS_CASE_TRACKING_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_CASE_TRACKING_PROVIDER", "ecourtsindia")
    monkeypatch.setenv("CASEOPS_ECOURTSINDIA_API_BASE_URL", "https://provider.example")
    monkeypatch.setenv("CASEOPS_ECOURTSINDIA_API_TOKEN", "fixture-token")
    get_settings.cache_clear()
    provider = FakeCaseTrackingProvider()
    monkeypatch.setattr(
        "caseops_api.services.case_tracking.get_case_tracking_provider",
        lambda: provider,
    )
    token = _bootstrap(client)
    headers = auth_headers(token)
    create = client.post(
        "/api/case-tracking/bookmarks",
        headers=headers,
        json={
            "provider": "ecourtsindia",
            "cnr_number": "DLHC010088882026",
            "court_code": "DLHC",
            "court_name": "Delhi High Court",
            "case_title": "Stored-evidence-only fixture",
            "metadata": {"release_smoke_fixture": True},
        },
    )
    assert create.status_code == 201, create.text

    response = client.post(
        f"/api/case-tracking/bookmarks/{create.json()['id']}/release-smoke",
        headers=headers,
        json={"release_sha": release_sha},
    )

    assert response.status_code == 409, response.text
    assert response.json()["code"] == "release_smoke_evidence_missing"
    assert provider.refresh_calls == []


def test_scheduler_skips_paid_provider_for_configured_test_tenant(
    client: TestClient,
    monkeypatch,
) -> None:
    monkeypatch.setenv("CASEOPS_CASE_TRACKING_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_CASE_TRACKING_PROVIDER", "ecourtsindia")
    monkeypatch.setenv(
        "CASEOPS_ECOURTSINDIA_API_BASE_URL",
        "https://webapi.ecourtsindia.com",
    )
    monkeypatch.setenv("CASEOPS_ECOURTSINDIA_API_TOKEN", "must-not-be-used")
    monkeypatch.setenv(
        "CASEOPS_PAID_PROVIDER_BLOCKED_COMPANY_SLUGS",
        "caseops-qa,caseops-ip-qa,test-legal",
    )
    get_settings.cache_clear()
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    with get_session_factory()() as session:
        company = session.get(Company, str(boot["company"]["id"]))  # type: ignore[index]
        assert company is not None
        company.slug = "caseops-qa"
        session.commit()
    create = client.post(
        "/api/case-tracking/bookmarks",
        headers=auth_headers(token),
        json={
            "provider": "ecourtsindia",
            "cnr_number": "DLHC010077772026",
            "court_code": "DLHC",
            "court_name": "Delhi High Court",
            "case_title": "Scheduler test fixture",
        },
    )
    assert create.status_code == 201, create.text

    provider = ExplodingLiveCaseTrackingProvider()
    with get_session_factory()() as session:
        runs = poll_tracked_cases(session, provider=provider, force=True)

    qa_run = next(run for run in runs if run.company_id == str(boot["company"]["id"]))
    assert qa_run.status == "skipped"
    assert qa_run.provider_call_count == 0
    assert qa_run.metadata["reason"] == "configured_test_tenant"


def test_scheduler_settles_only_successful_case_costs_for_partial_batch(
    client: TestClient,
    monkeypatch,
) -> None:
    token = _bootstrap(client)
    for index, cnr in enumerate(("DLHC010077772026", "DLHC010088882026"), start=1):
        create = client.post(
            "/api/case-tracking/bookmarks",
            headers=auth_headers(token),
            json={
                "provider": "ecourtsindia",
                "cnr_number": cnr,
                "court_code": "DLHC",
                "court_name": "Delhi High Court",
                "case_title": f"Partial scheduler fixture {index}",
            },
        )
        assert create.status_code == 201, create.text
    monkeypatch.setenv("CASEOPS_CASE_TRACKING_ENABLED", "true")
    get_settings.cache_clear()
    try:
        provider = PartiallyFailingBulkCaseTrackingProvider()
        with get_session_factory()() as session:
            run = poll_tracked_cases(session, provider=provider, force=True)[0]
            assert run.status == "partial"
            assert run.checked_count == 1
            assert run.error_count == 1
            assert run.metadata["charged_case_count"] == 1
            assert run.metadata["charged_cost_minor"] == 165
            usage_rows = list(
                session.scalars(
                    select(BillingUsageEvent).where(
                        BillingUsageEvent.provider_key == "ecourtsindia"
                    )
                )
            )
            assert len(usage_rows) == 1
            assert usage_rows[0].estimated_cost_minor == 165
            reservations = list(session.scalars(select(ProviderSpendReservation)))
            assert sorted((row.status, row.amount_minor) for row in reservations) == [
                ("reserved", 165),
                ("settled", 165),
            ]
            assert all(row.dispatched_at is not None for row in reservations)
    finally:
        get_settings.cache_clear()


def test_disposed_matter_blocks_case_tracking_refresh_before_provider_call(
    client: TestClient,
    monkeypatch,
) -> None:
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    monkeypatch.setenv("CASEOPS_CASE_TRACKING_ENABLED", "false")
    get_settings.cache_clear()
    matter_response = client.post(
        "/api/matters/",
        headers=auth_headers(token),
        json={
            "title": "Disposed tracked matter",
            "matter_code": "TRACK-DISPOSED",
            "practice_area": "litigation",
            "forum_level": "high_court",
            "court_name": "Delhi High Court",
            "cnr_number": "DLHC010012342026",
            "case_number": "WP(C) 1/2026",
            "status": "active",
        },
    )
    assert matter_response.status_code == 200, matter_response.text
    matter = matter_response.json()
    with get_session_factory()() as session:
        assert session.scalar(select(func.count()).select_from(TrackedCaseBookmark)) == 0
    monkeypatch.setenv("CASEOPS_CASE_TRACKING_ENABLED", "true")
    get_settings.cache_clear()
    provider = FakeCaseTrackingProvider()
    monkeypatch.setattr(
        "caseops_api.services.case_tracking.get_case_tracking_provider", lambda: provider
    )
    resolved = client.post(
        f"/api/case-tracking/matters/{matter['id']}/resolve", headers=auth_headers(token)
    )
    assert resolved.status_code == 200, resolved.text
    bookmark = client.post(
        f"/api/case-tracking/matters/{matter['id']}/link",
        headers=auth_headers(token),
        json={"link_token": resolved.json()["results"][0]["link_token"]},
    )
    assert bookmark.status_code == 200, bookmark.text

    disposed = client.patch(
        f"/api/matters/{matter['id']}/lifecycle/status",
        headers=auth_headers(token),
        json={
            "to_status": "disposed",
            "expected_from_status": "active",
            "expected_updated_at": matter["updated_at"],
            "reason": "Final judgment entered and file formally closed",
        },
    )
    assert disposed.status_code == 200, disposed.text

    forbidden_bookmark = client.post(
        "/api/case-tracking/bookmarks",
        headers=auth_headers(token),
        json={
            "provider": "ecourtsindia",
            "cnr_number": "DLHC010099992026",
            "case_number": "WP(C) 999/2026",
            "court_code": "DLHC",
            "court_name": "Delhi High Court",
            "case_title": "Disposed matter must not accept new tracking",
            "matter_id": matter["id"],
            "notification_enabled": True,
        },
    )
    assert forbidden_bookmark.status_code == 409, forbidden_bookmark.text

    refresh = client.post(
        f"/api/case-tracking/bookmarks/{bookmark.json()['id']}/refresh",
        headers=auth_headers(token),
    )
    assert refresh.status_code == 409, refresh.text
    assert provider.refresh_calls == []

    with get_session_factory()() as session:
        persisted_matter = session.get(Matter, matter["id"])
        assert persisted_matter is not None
        assert persisted_matter.next_hearing_on is None
        assert session.scalar(select(TrackedCaseUpdate)) is None

    monkeypatch.setenv("CASEOPS_CASE_TRACKING_ENABLED", "true")
    get_settings.cache_clear()
    try:
        with get_session_factory()() as session:
            runs = poll_tracked_cases(session, provider=provider)
            assert runs
            assert runs[0].checked_count == 0
            assert runs[0].provider_call_count == 0
            assert provider.bulk_refresh_calls == []
    finally:
        get_settings.cache_clear()


def test_case_tracking_source_download_uses_server_side_provider_auth(
    client: TestClient,
    monkeypatch,
) -> None:
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    provider = FakeCaseTrackingProvider()
    monkeypatch.setattr(
        "caseops_api.services.case_tracking.get_case_tracking_provider",
        lambda: provider,
    )
    create = client.post(
        "/api/case-tracking/bookmarks",
        headers=auth_headers(token),
        json={
            "provider": "ecourtsindia",
            "cnr_number": "DLHC010012342026",
            "case_number": "WP(C) 1/2026",
            "court_code": "DLHC",
            "court_name": "Delhi High Court",
            "case_title": "Example Petitioner v Example Respondent",
            "notification_enabled": True,
        },
    )
    assert create.status_code == 201, create.text
    bookmark_id = create.json()["id"]
    refresh = client.post(
        f"/api/case-tracking/bookmarks/{bookmark_id}/refresh",
        headers=auth_headers(token),
    )
    assert refresh.status_code == 200, refresh.text
    update = refresh.json()["created_updates"][0]
    assert update["source_url"].startswith(
        f"/api/case-tracking/bookmarks/{bookmark_id}/updates/{update['id']}/source"
    )

    monkeypatch.setenv("CASEOPS_CASE_TRACKING_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_CASE_TRACKING_PROVIDER", "ecourtsindia")
    monkeypatch.setenv("CASEOPS_ECOURTSINDIA_API_BASE_URL", "https://provider.example")
    monkeypatch.setenv("CASEOPS_ECOURTSINDIA_API_TOKEN", "server-side-token")
    get_settings.cache_clear()
    requests: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        assert request.headers["authorization"] == "Bearer server-side-token"
        assert request.url.path == ("/api/partner/case/DLHC010012342026/order/order-1.pdf")
        return httpx.Response(
            200,
            headers={
                "content-type": "application/pdf",
                "content-disposition": 'attachment; filename="order-1.pdf"',
            },
            content=b"%PDF-1.4\nsource\n%%EOF",
        )

    try:
        context = _context_from_bootstrap(boot)
        with get_session_factory()() as session:
            download = download_case_tracking_source(
                session,
                context=context,
                bookmark_id=bookmark_id,
                update_id=update["id"],
                transport=httpx.MockTransport(handler),
            )
            assert download.content.startswith(b"%PDF")
            assert download.content_type == "application/pdf"
            assert download.filename == "order-1.pdf"
            assert download.source_format == "provider-document"
            assert requests
            assert (
                session.scalar(
                    select(AuditEvent).where(AuditEvent.action == "case_tracking.source_downloaded")
                )
                is not None
            )

            # Second download serves the cached PDF without hitting upstream again.
            cached = download_case_tracking_source(
                session,
                context=context,
                bookmark_id=bookmark_id,
                update_id=update["id"],
                transport=httpx.MockTransport(
                    lambda request: httpx.Response(
                        500, text="must not call upstream", request=request
                    )
                ),
            )
            assert cached.content == download.content
            assert len(requests) == 1

            # Clear cached binary so the uncached 402/403/409/503 fallback paths run.
            session.execute(delete(ExternalProviderCache))
            session.commit()

            payment_responses = [
                {
                    "status": 402,
                    "error_code": "INSUFFICIENT_CREDITS",
                    "message": "Provider billing balance is insufficient.",
                },
                {"error": {"code": "SUBSCRIPTION_REQUIRED"}},
                "Payment required",
            ]
            for payment_response in payment_responses:

                def billing_handler(
                    request: httpx.Request,
                    response_body=payment_response,
                ) -> httpx.Response:
                    if isinstance(response_body, str):
                        return httpx.Response(402, text=response_body, request=request)
                    return httpx.Response(402, json=response_body, request=request)

                fallback = download_case_tracking_source(
                    session,
                    context=context,
                    bookmark_id=bookmark_id,
                    update_id=update["id"],
                    transport=httpx.MockTransport(billing_handler),
                )
                assert fallback.content == (b"The court issued directions and listed the matter.")
                assert fallback.content_type == "text/markdown; charset=utf-8"
                assert fallback.filename.endswith(".md")
                assert fallback.source_format == "provider-markdown"

            def forbidden_handler(request: httpx.Request) -> httpx.Response:
                return httpx.Response(403, text="Forbidden", request=request)

            with pytest.raises(HTTPException) as forbidden:
                download_case_tracking_source(
                    session,
                    context=context,
                    bookmark_id=bookmark_id,
                    update_id=update["id"],
                    transport=httpx.MockTransport(forbidden_handler),
                )
            assert forbidden.value.status_code == 502

            stored = session.get(TrackedCaseUpdate, update["id"])
            assert stored is not None
            stored.source_text_sha256 = "0" * 64
            session.commit()
            with pytest.raises(HTTPException) as corrupted:
                download_case_tracking_source(
                    session,
                    context=context,
                    bookmark_id=bookmark_id,
                    update_id=update["id"],
                    transport=httpx.MockTransport(billing_handler),
                )
            assert corrupted.value.status_code == 409

            stored.source_text_sha256 = hashlib.sha256(
                stored.source_text.encode("utf-8")
            ).hexdigest()
            stored.source_text_truncated = True
            session.commit()
            with pytest.raises(HTTPException) as truncated:
                download_case_tracking_source(
                    session,
                    context=context,
                    bookmark_id=bookmark_id,
                    update_id=update["id"],
                    transport=httpx.MockTransport(billing_handler),
                )
            assert truncated.value.status_code == 503
    finally:
        get_settings.cache_clear()


def test_case_tracking_poll_continues_after_provider_failure(
    client: TestClient,
    monkeypatch,
) -> None:
    token = _bootstrap(client)
    create = client.post(
        "/api/case-tracking/bookmarks",
        headers=auth_headers(token),
        json={
            "provider": "ecourtsindia",
            "cnr_number": "DLHC010012342026",
            "court_name": "Delhi High Court",
            "case_title": "Example Petitioner v Example Respondent",
        },
    )
    assert create.status_code == 201, create.text
    monkeypatch.setenv("CASEOPS_CASE_TRACKING_ENABLED", "true")
    get_settings.cache_clear()
    try:
        provider = FakeCaseTrackingProvider(
            fail_refresh=True,
            failure_response_class="authentication",
        )
        with get_session_factory()() as session:
            runs = poll_tracked_cases(
                session,
                provider=provider,
            )
            assert runs
            assert runs[0].status == "partial"
            assert runs[0].error_count == 1
            assert provider.bulk_refresh_calls == [["DLHC010012342026"]]
            tracked = session.scalar(select(TrackedCase))
            assert tracked is not None
            assert "token" in tracked.last_error
            assert "abcdefghijklmnopqrstuvwxyz" not in tracked.last_error
            operation = session.scalar(select(TrackedCaseProviderOperation))
            assert operation is not None
            assert operation.status == "failed"
            assert operation.response_class == "authentication"
            assert operation.error_redacted == tracked.last_error
            assert operation.next_attempt_at is not None
            assert session.scalar(select(TrackedCaseProviderSnapshot)) is None
            page = session.scalar(
                select(NotificationDeliveryIntent).where(
                    NotificationDeliveryIntent.event_type == "case_tracking.provider_unhealthy"
                )
            )
            assert page is not None
            assert page.channel == "in_app"

        provider_calls_before_manual = len(provider.refresh_calls)
        blocked_manual = client.post(
            f"/api/case-tracking/bookmarks/{create.json()['id']}/refresh",
            headers=auth_headers(token),
        )
        assert blocked_manual.status_code == 409, blocked_manual.text
        assert len(provider.refresh_calls) == provider_calls_before_manual

        jobs = client.get(
            "/api/admin/provider-operations/jobs",
            headers=auth_headers(token),
        )
        assert jobs.status_code == 200, jobs.text
        record = next(
            row for row in jobs.json()["operations"] if row["job_kind"] == "case_tracking_record"
        )
        assert record["response_class"] == "authentication"
        assert record["retryable"] is True
        assert record["correlation_ref"]

        quarantined = client.post(
            f"/api/admin/provider-operations/jobs/{record['id']}/ignore",
            headers=auth_headers(token),
            json={"reason": "Poison record isolated while the remaining batch continues."},
        )
        assert quarantined.status_code == 200, quarantined.text
        assert quarantined.json()["operation"]["quarantined"] is True
        with get_session_factory()() as session:
            tracked = session.scalar(select(TrackedCase))
            assert tracked is not None
            assert tracked.quarantined_at is not None
            healthy = FakeCaseTrackingProvider()
            rerun = poll_tracked_cases(session, provider=healthy)
            assert rerun[0].checked_count == 0
            assert rerun[0].skipped_count >= 1
            assert healthy.refresh_calls == []

        preview = client.post(
            "/api/admin/provider-operations/jobs/replay-preview",
            headers=auth_headers(token),
            json={"operation_ids": [record["id"]]},
        )
        assert preview.status_code == 200, preview.text
        replayed = client.post(
            "/api/admin/provider-operations/jobs/replay",
            headers=auth_headers(token),
            json={
                "preview_token": preview.json()["preview_token"],
                "reason": "Retry quarantined record after provider authentication recovery.",
            },
        )
        assert replayed.status_code == 200, replayed.text
        assert replayed.json()["operations"][0]["operation"]["status"] == "replay_queued"
        assert replayed.json()["operations"][0]["operation"]["mark_resolved_available"] is True

        premature_close = client.post(
            f"/api/admin/provider-operations/jobs/{record['id']}/resolve-incident",
            headers=auth_headers(token),
            json={
                "root_cause": "Provider authentication expired before the scheduled poll.",
                "prevention": "Alert on authentication response class before the next window.",
                "canary_evidence": "Replay is queued but has not yet succeeded.",
            },
        )
        assert premature_close.status_code == 409, premature_close.text

        with get_session_factory()() as session:
            canary = FakeCaseTrackingProvider()
            rerun = poll_tracked_cases(session, provider=canary)
            assert rerun[0].checked_count == 1
            operations = list(
                session.scalars(
                    select(TrackedCaseProviderOperation).order_by(
                        TrackedCaseProviderOperation.created_at
                    )
                )
            )
            assert [row.status for row in operations] == ["replay_queued", "succeeded"]
            assert operations[1].metadata_json["replay_of_operation_id"] == operations[0].id

        closed = client.post(
            f"/api/admin/provider-operations/jobs/{record['id']}/resolve-incident",
            headers=auth_headers(token),
            json={
                "root_cause": "Provider authentication expired before the scheduled poll.",
                "prevention": "Alert on authentication response class before the next window.",
                "canary_evidence": "Bounded single-record replay completed successfully.",
            },
        )
        assert closed.status_code == 200, closed.text
        assert closed.json()["operation"]["status"] == "resolved"
        with get_session_factory()() as session:
            incident = session.scalar(
                select(TrackedCaseProviderOperation).where(
                    TrackedCaseProviderOperation.status == "resolved"
                )
            )
            assert incident is not None
            assert incident.metadata_json["incident_prevention"]
            assert incident.metadata_json["incident_canary_operation_id"]
    finally:
        get_settings.cache_clear()


def test_case_tracking_transient_failures_cool_down_and_auto_recover(
    client: TestClient,
    monkeypatch,
) -> None:
    token = _bootstrap(client)
    create = client.post(
        "/api/case-tracking/bookmarks",
        headers=auth_headers(token),
        json={
            "provider": "ecourtsindia",
            "cnr_number": "DLHC010012342026",
            "court_name": "Delhi High Court",
            "case_title": "Example Petitioner v Example Respondent",
        },
    )
    assert create.status_code == 201, create.text
    monkeypatch.setenv("CASEOPS_CASE_TRACKING_ENABLED", "true")
    get_settings.cache_clear()
    try:
        provider = FakeCaseTrackingProvider(fail_refresh=True)
        for attempt in range(1, 4):
            if attempt > 1:
                with get_session_factory()() as session:
                    tracked = session.scalar(select(TrackedCase))
                    retryable = session.scalar(
                        select(TrackedCaseProviderOperation)
                        .where(TrackedCaseProviderOperation.status == "failed")
                        .order_by(TrackedCaseProviderOperation.created_at.desc())
                    )
                    assert tracked is not None
                    assert retryable is not None
                    due = datetime.now(UTC) - timedelta(minutes=1)
                    tracked.next_provider_refresh_at = due
                    retryable.next_attempt_at = due
                    session.commit()
            with get_session_factory()() as session:
                run = poll_tracked_cases(session, provider=provider, force=True)[0]
                assert run.error_count == 1

        with get_session_factory()() as session:
            operations = list(
                session.scalars(
                    select(TrackedCaseProviderOperation).order_by(
                        TrackedCaseProviderOperation.created_at
                    )
                )
            )
            tracked = session.scalar(select(TrackedCase))
            assert tracked is not None
            assert [row.attempts for row in operations] == [1, 2, 3]
            assert [row.status for row in operations] == ["failed", "failed", "failed"]
            assert operations[1].metadata_json["retry_of_operation_id"] == operations[0].id
            assert operations[2].metadata_json["retry_of_operation_id"] == operations[1].id
            assert operations[2].metadata_json["automatic_recovery_scheduled"] is True
            assert tracked.quarantined_at is None
            assert tracked.provider_freshness_status == "never_succeeded"
            assert tracked.next_provider_refresh_at is not None

        jobs = client.get(
            "/api/admin/provider-operations/jobs",
            headers=auth_headers(token),
        )
        assert jobs.status_code == 200, jobs.text
        assert not any(
            row["job_kind"] == "case_tracking_record" and row["status"] == "quarantined"
            for row in jobs.json()["operations"]
        )

        healthy_provider = FakeCaseTrackingProvider()
        with get_session_factory()() as session:
            tracked = session.scalar(select(TrackedCase))
            assert tracked is not None
            due = datetime.now(UTC) - timedelta(minutes=1)
            # Production contained legacy transient quarantines. They must be
            # released by the same machine recovery path without a replay gate.
            tracked.quarantined_at = due
            tracked.quarantine_reason_redacted = "legacy rate limit quarantine"
            tracked.next_provider_refresh_at = due
            session.commit()

            run = poll_tracked_cases(session, provider=healthy_provider, force=True)[0]
            assert run.checked_count == 1
            assert healthy_provider.bulk_refresh_calls == [["DLHC010012342026"]]
            session.refresh(tracked)
            assert tracked.quarantined_at is None
            assert tracked.provider_freshness_status == "fresh"
            assert tracked.last_response_class in {"success", "no_change"}

            operations = list(
                session.scalars(
                    select(TrackedCaseProviderOperation).order_by(
                        TrackedCaseProviderOperation.created_at
                    )
                )
            )
            assert [row.status for row in operations] == [
                "failed",
                "failed",
                "failed",
                "succeeded",
            ]
    finally:
        get_settings.cache_clear()


def test_case_tracking_cnr_normalization() -> None:
    assert normalize_cnr(" dlhc-0100 1234-2026 ") == "DLHC010012342026"
    assert normalize_cnr("   ") is None
