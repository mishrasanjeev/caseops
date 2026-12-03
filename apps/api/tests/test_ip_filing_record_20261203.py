"""The web filing record and filing operations on by default (2026-12-03).

Owner decision: filing operations turn on behind the web screen that records a
filing transaction. While they are on:
- the generic "Filed" phase is refused;
- Filed comes only from an accepted filing transaction;
- the screen's acceptance step records the office's pending number
  allocation first when no confirmed application number exists.

These tests send the exact requests the web filing record sends
(apps/web/components/ip/IpFilingRecord.tsx) with no IP flag set, which is
production's state. They also prove the role split and that the platform
switch still works as a kill switch.
"""

from __future__ import annotations

import os

import pytest
from fastapi.testclient import TestClient

from caseops_api.core.settings import get_settings
from tests.test_auth_company import auth_headers, bootstrap_company

PARTICULARS = {
    "form_key": "TM-A",
    "form_version": "2026.1",
    "mark_kind": "word",
    "representation": {"text": "VELORA", "evidence_reference": "document:velora"},
    "classes": [{"class_number": 35, "specification": "Business consultancy"}],
    "use_priority": None,
    "parties": [{"role": "applicant", "name": "Velora Advisory LLP"}],
    "agent": None,
    "filing_manifest": [
        {
            "key": "representation",
            "label": "Mark representation",
            "required": True,
            "evidence_reference": "document:velora",
        }
    ],
}


@pytest.fixture
def platform_defaults(monkeypatch: pytest.MonkeyPatch):
    for name in list(os.environ):
        if name.startswith("CASEOPS_IP_"):
            monkeypatch.delenv(name)
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


def _pre_filing_application(client: TestClient, headers: dict[str, str]) -> tuple[dict, dict]:
    docket = client.post(
        "/api/ip/dockets",
        headers=headers,
        json={"title": "VELORA filing", "restricted": False, "particulars": PARTICULARS},
    )
    assert docket.status_code == 201, docket.text
    asset = client.post(
        f"/api/ip/dockets/{docket.json()['id']}/assets",
        headers=headers,
        json={"asset_kind": "trademark", "jurisdiction": "IN", "title": "VELORA"},
    )
    assert asset.status_code == 201, asset.text
    application = client.post(
        f"/api/ip/dockets/{docket.json()['id']}/applications",
        headers=headers,
        json={
            "asset_id": asset.json()["id"],
            "office": "Trade Marks Registry Mumbai",
            "jurisdiction": "IN",
            "filing_phase": "pre_filing",
            "source_pending_identifier_allocation": False,
        },
    )
    assert application.status_code == 201, application.text
    return docket.json(), application.json()["application"]


def _common(docket: dict, version: int, key: str, related: str | None, at: str) -> dict:
    """The fields IpFilingRecord sends with every step."""

    return {
        "expected_lifecycle_version": docket["lifecycle_version"],
        "expected_application_version": version,
        "attempt_key": "attempt-1",
        "idempotency_key": key,
        "related_transaction_id": related,
        "external_reference": "TMR/2026/VELORA",
        "evidence_reference": "e-filing receipt PDF in matter documents",
        "occurred_at": at,
    }


def _post(client, headers, application_id: str, stage: str, body: dict):
    return client.post(
        f"/api/ip/applications/{application_id}/filing-transactions/{stage}",
        headers=headers,
        json=body,
    )


def test_filed_comes_only_from_a_recorded_acceptance_by_default(
    client: TestClient, platform_defaults: None
) -> None:
    bootstrap = bootstrap_company(client)
    headers = auth_headers(str(bootstrap["access_token"]))
    _, application = _pre_filing_application(client, headers)

    readiness = client.get("/api/ip/readiness", headers=headers)
    assert readiness.status_code == 200, readiness.text
    features = {row["feature_id"]: row for row in readiness.json()["features"]}
    for feature_id in ("filing_prepare", "filing_confirm"):
        assert features[feature_id]["rollout_enabled"] is True, features[feature_id]
        assert "rollout_disabled" not in features[feature_id]["blocked_reasons"]

    direct = client.patch(
        f"/api/ip/applications/{application['id']}/filing-phase",
        headers=headers,
        json={
            "expected_version": application["version"],
            "filing_phase": "filed",
            "source_pending_identifier_allocation": True,
        },
    )
    assert direct.status_code == 409, direct.text
    assert direct.json()["code"] == "ip_filing_transaction_required"


def test_the_web_acceptance_step_records_a_pending_number_then_files(
    client: TestClient, platform_defaults: None
) -> None:
    bootstrap = bootstrap_company(client)
    headers = auth_headers(str(bootstrap["access_token"]))
    docket, application = _pre_filing_application(client, headers)
    version = application["version"]

    submitted = _post(
        client,
        headers,
        application["id"],
        "preparation",
        {**_common(docket, version, "web-submit-0001", None, "2026-12-01T05:30:00Z"),
         "transaction_kind": "submitted"},
    )
    assert submitted.status_code == 201, submitted.text
    assert submitted.json()["application"]["filing_phase"] == "pre_filing"
    acknowledged = _post(
        client,
        headers,
        application["id"],
        "confirmation",
        {
            **_common(
                docket,
                version,
                "web-ack-00001",
                submitted.json()["transaction"]["id"],
                "2026-12-02T05:30:00Z",
            ),
            "transaction_kind": "acknowledgement_received",
            "authorized_confirmation": None,
            "document_refs": [],
            "form_refs": [],
            "fee_evidence_refs": [],
            "approval_reference": None,
        },
    )
    assert acknowledged.status_code == 201, acknowledged.text
    assert acknowledged.json()["application"]["filing_phase"] == "pre_filing"

    acceptance = {
        "transaction_kind": "accepted",
        "authorized_confirmation": "Accepted by the office as recorded.",
        "document_refs": ["Filed TM-A form PDF"],
        "form_refs": ["TM-A 2026.1"],
        "fee_evidence_refs": ["Fee payment TMR/FEE/1"],
        "approval_reference": "Partner approval memo 12",
    }
    ack_id = acknowledged.json()["transaction"]["id"]
    without_number = _post(
        client,
        headers,
        application["id"],
        "confirmation",
        {**_common(docket, version, "web-accept-01", ack_id, "2026-12-03T05:30:00Z"),
         **acceptance},
    )
    assert without_number.status_code == 409, without_number.text
    assert without_number.json()["code"] == "ip_application_identifier_required"

    # The screen records the office's pending allocation on the application,
    # then retries the acceptance with the same idempotency key and the new
    # application version. The refused attempt stored nothing, so this is
    # not an idempotency conflict.
    pending = client.patch(
        f"/api/ip/applications/{application['id']}/filing-phase",
        headers=headers,
        json={
            "expected_version": version,
            "filing_phase": "pre_filing",
            "source_pending_identifier_allocation": True,
        },
    )
    assert pending.status_code == 200, pending.text
    assert pending.json()["filing_phase"] == "pre_filing"
    accepted = _post(
        client,
        headers,
        application["id"],
        "confirmation",
        {
            **_common(
                docket,
                pending.json()["version"],
                "web-accept-01",
                ack_id,
                "2026-12-03T05:30:00Z",
            ),
            **acceptance,
        },
    )
    assert accepted.status_code == 201, accepted.text
    assert accepted.json()["application"]["filing_phase"] == "filed"
    assert accepted.json()["event"]["event_kind"] == "filing"

    listed = client.get(
        f"/api/ip/applications/{application['id']}/filing-transactions",
        headers=headers,
    )
    assert listed.status_code == 200, listed.text
    assert [row["transaction_kind"] for row in listed.json()["transactions"]] == [
        "submitted",
        "acknowledgement_received",
        "accepted",
    ]


def test_members_prepare_and_staff_confirm(client: TestClient, platform_defaults: None) -> None:
    bootstrap = bootstrap_company(client)
    owner = auth_headers(str(bootstrap["access_token"]))
    docket, application = _pre_filing_application(client, owner)
    member = client.post(
        "/api/companies/current/users",
        headers=owner,
        json={
            "full_name": "Filing Clerk",
            "email": "clerk@asterlegal.in",
            "role": "member",
            "password": "FilingClerk123!",
        },
    )
    assert member.status_code == 200, member.text
    login = client.post(
        "/api/auth/login",
        json={
            "company_slug": bootstrap["company"]["slug"],
            "email": "clerk@asterlegal.in",
            "password": "FilingClerk123!",
        },
    )
    assert login.status_code == 200, login.text
    client.cookies.clear()
    clerk = auth_headers(str(login.json()["access_token"]))

    readiness = {
        row["feature_id"]: row
        for row in client.get("/api/ip/readiness", headers=clerk).json()["features"]
    }
    assert "missing_capability" not in readiness["filing_prepare"]["blocked_reasons"]
    assert "missing_capability" in readiness["filing_confirm"]["blocked_reasons"]

    submitted = _post(
        client,
        clerk,
        application["id"],
        "preparation",
        {**_common(docket, application["version"], "clerk-submit-1", None,
                   "2026-12-01T05:30:00Z"),
         "transaction_kind": "submitted"},
    )
    assert submitted.status_code == 201, submitted.text
    refused = _post(
        client,
        clerk,
        application["id"],
        "confirmation",
        {
            **_common(
                docket,
                application["version"],
                "clerk-ack-0001",
                submitted.json()["transaction"]["id"],
                "2026-12-02T05:30:00Z",
            ),
            "transaction_kind": "acknowledgement_received",
        },
    )
    assert refused.status_code == 403, refused.text
    confirmed = _post(
        client,
        owner,
        application["id"],
        "confirmation",
        {
            **_common(
                docket,
                application["version"],
                "owner-ack-0001",
                submitted.json()["transaction"]["id"],
                "2026-12-02T05:30:00Z",
            ),
            "transaction_kind": "acknowledgement_received",
        },
    )
    assert confirmed.status_code == 201, confirmed.text


def test_the_switch_off_restores_the_generic_filed_phase(
    client: TestClient, platform_defaults: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The web falls back to its phase control when an operator switches filing off."""

    monkeypatch.setenv("CASEOPS_IP_FILING_OPERATIONS_ENABLED", "false")
    get_settings.cache_clear()
    bootstrap = bootstrap_company(client)
    headers = auth_headers(str(bootstrap["access_token"]))
    docket, application = _pre_filing_application(client, headers)

    features = {
        row["feature_id"]: row
        for row in client.get("/api/ip/readiness", headers=headers).json()["features"]
    }
    for feature_id in ("filing_prepare", "filing_confirm"):
        assert features[feature_id]["rollout_enabled"] is False
    refused = _post(
        client,
        headers,
        application["id"],
        "preparation",
        {**_common(docket, application["version"], "off-submit-01", None,
                   "2026-12-01T05:30:00Z"),
         "transaction_kind": "submitted"},
    )
    assert refused.status_code == 503, refused.text
    filed = client.patch(
        f"/api/ip/applications/{application['id']}/filing-phase",
        headers=headers,
        json={
            "expected_version": application["version"],
            "filing_phase": "filed",
            "source_pending_identifier_allocation": True,
        },
    )
    assert filed.status_code == 200, filed.text
    assert filed.json()["filing_phase"] == "filed"
