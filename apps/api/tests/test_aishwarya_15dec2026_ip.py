"""Regression tests for Aishwarya 15 Dec 2026 IP bugs (BUG-01, BUG-14, BUG-15)."""

from __future__ import annotations

import csv
import io
from datetime import UTC, datetime
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from openpyxl import load_workbook

from caseops_api.db.models import (
    CompanyMembership,
    CustomRole,
    EthicalWall,
    IpDocketRecord,
    IpPartyAndRole,
    MatterAccessGrant,
)
from caseops_api.db.session import get_session_factory
from caseops_api.services.ip_docket_access import _docket_or_404
from caseops_api.services.ip_import_files import (
    HEADER_ALIASES,
    TRADEMARK_IMPORT_TEMPLATE_HEADERS,
    normalize_header,
)
from caseops_api.services.session_context import SessionContext
from tests.test_auth_company import auth_headers, bootstrap_company
from tests.test_client_matter_links import _link, _mk_client, _mk_matter
from tests.test_ip_opposition_foundation import _complete_workspace
from tests.test_ip_opposition_foundation import _fixture as _opp_fixture
from tests.test_ip_post_registration import (
    _action_body as _post_reg_action_body,
)
from tests.test_ip_post_registration import (
    _action_url as _post_reg_action_url,
)
from tests.test_ip_post_registration import (
    _fixture as _post_reg_fixture,
)
from tests.test_ip_post_registration import (
    _profile_body as _post_reg_profile_body,
)
from tests.test_ip_post_registration import (
    _workspace_url as _post_reg_workspace_url,
)
from tests.test_ip_record_workflow import _application, _asset, _bootstrap_tenant, _particulars


def _create_member(
    client: TestClient,
    *,
    owner_headers: dict[str, str],
    company_slug: str,
    full_name: str,
    email: str,
    role: str = "admin",
) -> tuple[str, dict[str, str]]:
    created = client.post(
        "/api/companies/current/users",
        headers=owner_headers,
        json={
            "full_name": full_name,
            "email": email,
            "password": "MemberPass123!",
            "role": role,
        },
    )
    assert created.status_code == 200, created.text
    login = client.post(
        "/api/auth/login",
        json={
            "email": email,
            "password": "MemberPass123!",
            "company_slug": company_slug,
        },
    )
    assert login.status_code == 200, login.text
    client.cookies.clear()
    payload = login.json()
    return str(payload["membership"]["id"]), auth_headers(str(payload["access_token"]))


def _create_portfolio_docket(
    client: TestClient,
    headers: dict[str, str],
    *,
    matter_id: str | None,
    title: str,
    mark: str,
    app_number: str,
    restricted: bool = False,
) -> tuple[dict, dict]:
    docket_resp = client.post(
        "/api/ip/dockets",
        headers=headers,
        json={
            "title": title,
            "matter_id": matter_id,
            "restricted": restricted,
            "particulars": _particulars(mark),
        },
    )
    assert docket_resp.status_code == 201, docket_resp.text
    docket = docket_resp.json()
    asset = _asset(client, headers, docket["id"], mark)
    app = _application(client, headers, docket["id"], asset["id"])
    ident_resp = client.post(
        f"/api/ip/dockets/{docket['id']}/identifiers",
        headers=headers,
        json={
            "identifier_kind": "application",
            "raw_value": app_number,
            "office": "Trade Marks Registry Mumbai",
            "jurisdiction": "IN",
            "source": "registry_fixture",
            "effective_from": "2026-08-01",
            "is_primary": True,
            "application_id": app["id"],
        },
    )
    assert ident_resp.status_code == 201, ident_resp.text
    return docket, app


# ---------------------------------------------------------------------------
# BUG-01: Preserve & Retrieve Terminal IP Dockets in Read-Only Mode
# ---------------------------------------------------------------------------


def test_bug01_terminal_dockets_preserved_filterable_searchable_and_readonly(
    client: TestClient,
) -> None:
    bootstrap = bootstrap_company(client)
    token = str(bootstrap["access_token"])
    headers = auth_headers(token)
    company_slug = str(bootstrap["company"]["slug"])

    approver_membership_id, _ = _create_member(
        client,
        owner_headers=headers,
        company_slug=company_slug,
        full_name="Second Approver Counsel",
        email="second-approver@asterlegal.in",
    )

    matter = _mk_matter(client, token, "BUG01-MATTER")
    client_row = _mk_client(client, token, "Nova Horizon Client Pvt. Ltd.")
    assign_resp = _link(client, token, matter["id"], client_row["id"])
    assert assign_resp.status_code in (200, 201), assign_resp.text

    closed_docket, _ = _create_portfolio_docket(
        client,
        headers,
        matter_id=matter["id"],
        title="Closed Aurora Docket",
        mark="CLOSED AURORA",
        app_number="TM/2026/7701",
    )
    abandoned_docket, _ = _create_portfolio_docket(
        client,
        headers,
        matter_id=matter["id"],
        title="Abandoned Solstice Docket",
        mark="ABANDONED WORDMARK",
        app_number="TM/2026/7702",
    )
    retired_docket, _ = _create_portfolio_docket(
        client,
        headers,
        matter_id=matter["id"],
        title="Zenith Heritage Docket",
        mark="ZENITH HERITAGE",
        app_number="TM/2026/7703",
    )
    transferred_docket, _ = _create_portfolio_docket(
        client,
        headers,
        matter_id=matter["id"],
        title="Orion Legacy Docket",
        mark="ORION LEGACY",
        app_number="TM/2026/7704",
    )
    successor_docket, _ = _create_portfolio_docket(
        client,
        headers,
        matter_id=matter["id"],
        title="Active Successor Docket",
        mark="ACTIVE SUCCESSOR",
        app_number="TM/2026/7705",
    )

    transitions = [
        (
            closed_docket,
            {
                "expected_lifecycle_version": 0,
                "to_status": "closed",
                "effective_at": "2026-08-10T09:00:00Z",
                "reason": "Client instructed permanent closure of this mark.",
                "outcome": "closed",
                "source": "client_instruction",
                "evidence_ref": "attachment:closure-7701",
                "second_approver_membership_id": approver_membership_id,
                "linked_matter_handling": "reviewed",
            },
        ),
        (
            abandoned_docket,
            {
                "expected_lifecycle_version": 0,
                "to_status": "abandoned",
                "effective_at": "2026-08-11T09:00:00Z",
                "reason": "Application abandoned after client opted not to respond.",
                "outcome": "abandoned",
                "source": "client_instruction",
                "evidence_ref": "attachment:abandon-7702",
                "linked_matter_handling": "reviewed",
            },
        ),
        (
            retired_docket,
            {
                "expected_lifecycle_version": 0,
                "to_status": "retired",
                "effective_at": "2026-08-12T09:00:00Z",
                "reason": "Brand line retired after corporate restructuring.",
                "outcome": "retired",
                "source": "lawyer_review",
                "evidence_ref": "attachment:retire-7703",
                "linked_matter_handling": "reviewed",
            },
        ),
        (
            transferred_docket,
            {
                "expected_lifecycle_version": 0,
                "to_status": "transferred",
                "effective_at": "2026-08-13T09:00:00Z",
                "reason": "Portfolio transferred to receiving entity docket.",
                "outcome": "transferred",
                "source": "client_instruction",
                "evidence_ref": "attachment:transfer-7704",
                "successor_docket_id": successor_docket["id"],
                "client_report_handling": "successor",
                "linked_matter_handling": "reviewed",
            },
        ),
    ]
    for docket, payload in transitions:
        resp = client.post(
            f"/api/ip/dockets/{docket['id']}/lifecycle",
            headers=headers,
            json=payload,
        )
        assert resp.status_code == 200, resp.text
        assert resp.json()["status"] == payload["to_status"]
        assert resp.json()["is_active"] is False

    # 1. Default contracts remain 100% preserved (404 on closed docket, omitted from default lists).
    assert client.get(f"/api/ip/dockets/{closed_docket['id']}", headers=headers).status_code == 404
    assert (
        client.get(
            f"/api/ip/dockets/{closed_docket['id']}",
            headers=headers,
            params={"include_inactive": "false"},
        ).status_code
        == 404
    )
    default_dockets = client.get("/api/ip/dockets", headers=headers)
    assert default_dockets.status_code == 200
    assert [row["id"] for row in default_dockets.json()["dockets"]] == [successor_docket["id"]]

    default_portfolio = client.get("/api/ip/portfolio", headers=headers)
    assert default_portfolio.status_code == 200
    assert [row["docket_id"] for row in default_portfolio.json()["rows"]] == [
        successor_docket["id"]
    ]

    # 2. Opt-in read-only detail & list retrieval work for all 4 terminal statuses.
    for docket, payload in transitions:
        detail = client.get(
            f"/api/ip/dockets/{docket['id']}",
            headers=headers,
            params={"include_inactive": "true"},
        )
        assert detail.status_code == 200, detail.text
        body = detail.json()
        assert body["id"] == docket["id"]
        assert body["status"] == payload["to_status"]
        assert body["is_active"] is False
        assert body["lifecycle_version"] == 1
        assert body["lifecycle_reason"] == payload["reason"]
        assert body["lifecycle_outcome"] == payload["outcome"]
        assert body["lifecycle_evidence_ref"] == payload["evidence_ref"]
        assert body["current_particulars"]["version"] == 1
        if payload["to_status"] == "transferred":
            assert body["successor_docket_id"] == successor_docket["id"]

        summary = client.get(
            f"/api/ip/dockets/{docket['id']}/summary",
            headers=headers,
            params={"include_inactive": "true"},
        )
        assert summary.status_code == 200, summary.text
        assert summary.json()["status"] == payload["to_status"]
        assert summary.json()["is_active"] is False

    all_dockets = client.get(
        "/api/ip/dockets",
        headers=headers,
        params={"include_inactive": "true"},
    )
    assert all_dockets.status_code == 200
    assert all_dockets.json()["total_count"] == 5

    only_retired_dockets = client.get(
        "/api/ip/dockets",
        headers=headers,
        params={"docket_status": "retired"},
    )
    assert only_retired_dockets.status_code == 200
    assert [row["id"] for row in only_retired_dockets.json()["dockets"]] == [retired_docket["id"]]

    # 3. Portfolio filtering by any terminal docket_status auto-enables include_inactive AND sets
    #    row.is_active=False even though application.is_active remained True.
    for expected_status, expected_docket in (
        ("closed", closed_docket),
        ("abandoned", abandoned_docket),
        ("retired", retired_docket),
        ("transferred", transferred_docket),
    ):
        filtered = client.get(
            "/api/ip/portfolio",
            headers=headers,
            params={"docket_status": expected_status},
        )
        assert filtered.status_code == 200, filtered.text
        rows = filtered.json()["rows"]
        assert len(rows) == 1
        assert rows[0]["docket_id"] == expected_docket["id"]
        assert rows[0]["docket_status"] == expected_status
        assert rows[0]["is_active"] is False

    # 4. Portfolio search finds transitioned dockets by Title, Word Mark, Docket ID, Application
    #    Number, Client, and Lifecycle Status when include_inactive=true or terminal status set.
    search_expectations = [
        ({"include_inactive": "true", "query": "Closed Aurora Docket"}, {closed_docket["id"]}),
        ({"include_inactive": "true", "query": "ABANDONED WORDMARK"}, {abandoned_docket["id"]}),
        ({"include_inactive": "true", "query": closed_docket["id"]}, {closed_docket["id"]}),
        ({"include_inactive": "true", "query": retired_docket["id"][:8]}, {retired_docket["id"]}),
        ({"include_inactive": "true", "query": "TM/2026/7704"}, {transferred_docket["id"]}),
        ({"include_inactive": "true", "query": "TM/2026/7703"}, {retired_docket["id"]}),
        ({"docket_status": "closed", "query": "Nova Horizon Client"}, {closed_docket["id"]}),
        ({"include_inactive": "true", "query": "transferred"}, {transferred_docket["id"]}),
        ({"include_inactive": "true", "query": "retired"}, {retired_docket["id"]}),
        ({"include_inactive": "true", "query": "abandoned"}, {abandoned_docket["id"]}),
    ]
    for params, expected_ids in search_expectations:
        resp = client.get("/api/ip/portfolio", headers=headers, params=params)
        assert resp.status_code == 200, (params, resp.text)
        found_ids = {row["docket_id"] for row in resp.json()["rows"]}
        assert found_ids == expected_ids, (params, found_ids, expected_ids)

    partial_docket_resp = client.get(
        "/api/ip/dockets",
        headers=headers,
        params={"include_inactive": "true", "query": "7703"},
    )
    assert partial_docket_resp.status_code == 200, partial_docket_resp.text
    assert {row["id"] for row in partial_docket_resp.json()["dockets"]} == {retired_docket["id"]}

    # 5. Immutable lifecycle history is readable for terminal dockets (including second approver
    #    and transfer successor metadata).
    closed_events = client.get(
        f"/api/ip/dockets/{closed_docket['id']}/events",
        headers=headers,
    )
    assert closed_events.status_code == 200, closed_events.text
    transition_event = closed_events.json()[-1]
    assert transition_event["event_kind"] == "lifecycle_transition"
    assert transition_event["before_phase"] in {"draft", "ready"}
    assert transition_event["after_phase"] == "closed"
    assert transition_event["reason"] == "Client instructed permanent closure of this mark."
    assert transition_event["evidence_refs_json"] == ["attachment:closure-7701"]
    assert transition_event["entered_by_membership_id"] == bootstrap["membership"]["id"]
    assert transition_event["entered_at"] is not None
    assert transition_event["payload_json"]["outcome"] == "closed"
    assert (
        transition_event["payload_json"]["second_approver_membership_id"]
        == approver_membership_id
    )

    transfer_prosecution = client.get(
        f"/api/ip/dockets/{transferred_docket['id']}/prosecution",
        headers=headers,
    )
    assert transfer_prosecution.status_code == 200, transfer_prosecution.text
    transfer_event = transfer_prosecution.json()["events"][-1]
    assert transfer_event["after_phase"] == "transferred"
    assert transfer_event["payload_json"]["successor_docket_id"] == successor_docket["id"]

    # 6. Generic mutation endpoints STILL reject modifications on terminal dockets.
    assert (
        client.post(
            f"/api/ip/dockets/{closed_docket['id']}/versions",
            headers=headers,
            json=_particulars("MUTATION BLOCKED")
            | {"expected_current_version": 1, "finalize": True},
        ).status_code
        == 404
    )
    assert (
        client.post(
            f"/api/ip/dockets/{closed_docket['id']}/assets",
            headers=headers,
            json={"asset_kind": "trademark", "jurisdiction": "IN", "title": "Blocked Asset"},
        ).status_code
        == 404
    )
    assert (
        client.post(
            f"/api/ip/dockets/{closed_docket['id']}/proceedings",
            headers=headers,
            json={
                "proceeding_kind": "opposition",
                "side": "applicant",
                "office": "Trade Marks Registry Mumbai",
                "jurisdiction": "IN",
                "stage": "draft",
            },
        ).status_code
        == 404
    )
    assert (
        client.post(
            f"/api/ip/dockets/{closed_docket['id']}/events",
            headers=headers,
            json={
                "expected_lifecycle_version": 1,
                "event_kind": "formalities",
                "source": "manual",
                "effective_at": "2026-08-14T10:00:00Z",
                "responsible_membership_id": bootstrap["membership"]["id"],
                "reason": "Attempting event append on closed docket.",
            },
        ).status_code
        == 409
    )


def test_bug01_include_inactive_preserves_disposal_tenant_acl_and_wall_fences(
    client: TestClient,
) -> None:
    bootstrap = bootstrap_company(client)
    owner_token = str(bootstrap["access_token"])
    owner_headers = auth_headers(owner_token)
    company_id = str(bootstrap["company"]["id"])
    company_slug = str(bootstrap["company"]["slug"])

    colleague_membership_id, colleague_headers = _create_member(
        client,
        owner_headers=owner_headers,
        company_slug=company_slug,
        full_name="Colleague Viewer",
        email="colleague-bug01@asterlegal.in",
    )

    fence_matter_code = "FENCE-01"
    matter = _mk_matter(client, owner_token, fence_matter_code)
    restricted_docket, _ = _create_portfolio_docket(
        client,
        owner_headers,
        matter_id=matter["id"],
        title="Restricted Closed Mark",
        mark="RESTRICTED CLOSED",
        app_number="TM/2026/8801",
        restricted=True,
    )
    walled_docket, _ = _create_portfolio_docket(
        client,
        owner_headers,
        matter_id=matter["id"],
        title="Walled Closed Mark",
        mark="WALLED CLOSED",
        app_number="TM/2026/8802",
        restricted=False,
    )
    disposed_docket, _ = _create_portfolio_docket(
        client,
        owner_headers,
        matter_id=matter["id"],
        title="Disposed Closed Mark",
        mark="DISPOSED CLOSED",
        app_number="TM/2026/8803",
        restricted=False,
    )

    for docket in (restricted_docket, walled_docket, disposed_docket):
        closed = client.post(
            f"/api/ip/dockets/{docket['id']}/lifecycle",
            headers=owner_headers,
            json={
                "expected_lifecycle_version": 0,
                "to_status": "closed",
                "effective_at": "2026-08-15T10:00:00Z",
                "reason": "Closing docket to test access fences.",
                "outcome": "closed",
                "source": "lawyer_review",
                "evidence_ref": f"attachment:fence-{docket['id'][:8]}",
                "linked_matter_handling": "reviewed",
            },
        )
        assert closed.status_code == 200, closed.text

    with get_session_factory()() as session:
        # Grant then revoke colleague access on restricted_docket.
        session.add(
            MatterAccessGrant(
                company_id=company_id,
                ip_docket_id=restricted_docket["id"],
                membership_id=colleague_membership_id,
                reason="Revoked grant test",
                granted_by_membership_id=bootstrap["membership"]["id"],
                revoked_at=datetime.now(UTC),
            )
        )
        # Apply active ethical wall on walled_docket against colleague.
        session.add(
            EthicalWall(
                company_id=company_id,
                ip_docket_id=walled_docket["id"],
                excluded_membership_id=colleague_membership_id,
                reason="Conflict wall for terminal docket test",
                created_by_membership_id=bootstrap["membership"]["id"],
            )
        )
        # Mark disposed_docket as archived_by_matter_disposal=True.
        disposed_row = session.get(IpDocketRecord, disposed_docket["id"])
        assert disposed_row is not None
        disposed_row.archived_by_matter_disposal = True
        session.commit()

    # 1. Owner cannot read archived_by_matter_disposal even with include_inactive=true.
    assert (
        client.get(
            f"/api/ip/dockets/{disposed_docket['id']}",
            headers=owner_headers,
            params={"include_inactive": "true"},
        ).status_code
        == 404
    )
    owner_portfolio_closed = client.get(
        "/api/ip/portfolio",
        headers=owner_headers,
        params={"docket_status": "closed"},
    )
    assert owner_portfolio_closed.status_code == 200
    owner_closed_ids = {row["docket_id"] for row in owner_portfolio_closed.json()["rows"]}
    assert disposed_docket["id"] not in owner_closed_ids
    assert {restricted_docket["id"], walled_docket["id"]} == owner_closed_ids

    # 2. Colleague with revoked ACL & ethical wall gets 404 and empty closed portfolio/list.
    for blocked_id in (restricted_docket["id"], walled_docket["id"], disposed_docket["id"]):
        assert (
            client.get(
                f"/api/ip/dockets/{blocked_id}",
                headers=colleague_headers,
                params={"include_inactive": "true"},
            ).status_code
            == 404
        )
    colleague_closed = client.get(
        "/api/ip/portfolio",
        headers=colleague_headers,
        params={"docket_status": "closed"},
    )
    assert colleague_closed.status_code == 200
    assert colleague_closed.json()["rows"] == []

    # 3. Cross-tenant outsider gets 404 and empty results even with include_inactive=true.
    outsider = _bootstrap_tenant(
        client,
        slug="bug01-outsider-firm",
        email="outsider@bug01.example",
    )
    outsider_headers = auth_headers(str(outsider["access_token"]))
    assert (
        client.get(
            f"/api/ip/dockets/{walled_docket['id']}",
            headers=outsider_headers,
            params={"include_inactive": "true"},
        ).status_code
        == 404
    )
    assert (
        client.get(
            "/api/ip/portfolio",
            headers=outsider_headers,
            params={"docket_status": "closed"},
        ).json()["rows"]
        == []
    )

    # 4. Defense-in-depth: _docket_or_404 refuses combining for_update=True
    #    with include_inactive=True.
    with get_session_factory()() as session:
        membership = session.get(CompanyMembership, bootstrap["membership"]["id"])
        assert membership is not None
        ctx = SessionContext(
            company=membership.company,
            user=membership.user,
            membership=membership,
        )
        with pytest.raises(ValueError, match="read-only"):
            _docket_or_404(
                session,
                context=ctx,
                docket_id=walled_docket["id"],
                for_update=True,
                include_inactive=True,
            )


# ---------------------------------------------------------------------------
# BUG-14: Field-Level Validations Across Proceedings & Prosecution Events
# ---------------------------------------------------------------------------


def test_bug14_opposition_validation_and_legacy_read_compatibility(
    client: TestClient,
) -> None:
    bootstrap, docket, proceeding = _opp_fixture(client, with_number=True)
    headers = auth_headers(str(bootstrap["access_token"]))

    # Proceeding creation rejects invalid jurisdiction, gibberish office, and bad opposition number.
    base_proc = {
        "application_id": proceeding["application_id"],
        "proceeding_kind": "opposition",
        "side": "applicant",
        "office": "Trade Marks Registry Delhi",
        "jurisdiction": "IN",
        "stage": "draft",
        "origin_kind": "registry_event",
    }
    for bad_override in (
        {"jurisdiction": "$%%"},
        {"jurisdiction": "ZZ"},
        {"jurisdiction": "123"},
        {"jurisdiction": "   "},
        {"office": "$%%$$#$$@!#$%5"},
        {"office": "   "},
        {"office": "123456"},
        {
            "opposition_number": {
                "raw_value": "$%%$$#$$@!#$%5",
                "source": "registry_fixture",
                "effective_from": "2026-08-23",
            }
        },
        {
            "opposition_number": {
                "raw_value": "OPP/999/2026",
                "source": "$%%$$#$$@!#$%5",
                "effective_from": "2026-08-23",
            }
        },
    ):
        resp = client.post(
            f"/api/ip/dockets/{docket['id']}/proceedings",
            headers=headers,
            json={**base_proc, **bad_override},
        )
        assert resp.status_code == 422, (bad_override, resp.text)

    # Lowercase valid jurisdiction normalizes cleanly to uppercase.
    norm_proc = client.post(
        f"/api/ip/dockets/{docket['id']}/proceedings",
        headers=headers,
        json={**base_proc, "jurisdiction": " gb "},
    )
    assert norm_proc.status_code == 201, norm_proc.text
    assert norm_proc.json()["jurisdiction"] == "GB"

    # Opposition workspace rejects invalid party names, duplicates, bad classes, and gibberish refs.
    invalid_workspace_cases = [
        # Special-char counsel name reported verbatim in BUG-14.
        {
            "parties": [
                {"role": "applicant", "party_name": "Applicant Corp", "source": "notice"},
                {"role": "opponent", "party_name": "Opponent Corp", "source": "notice"},
                {"role": "counsel", "party_name": "$%%$$#$$@!#$%5", "source": "notice"},
            ]
        },
        # Digits-only and <2-letter party names.
        {
            "parties": [
                {"role": "applicant", "party_name": "123456", "source": "notice"},
                {"role": "opponent", "party_name": "Opponent Corp", "source": "notice"},
            ]
        },
        {
            "parties": [
                {"role": "applicant", "party_name": "A1", "source": "notice"},
                {"role": "opponent", "party_name": "Opponent Corp", "source": "notice"},
            ]
        },
        {
            "parties": [
                {"role": "applicant", "party_name": "   ", "source": "notice"},
                {"role": "opponent", "party_name": "Opponent Corp", "source": "notice"},
            ]
        },
        # Duplicate (role, normalized_party_name) across collapsed internal whitespace.
        {
            "parties": [
                {"role": "applicant", "party_name": "Applicant  One", "source": "notice"},
                {"role": "applicant", "party_name": "applicant one", "source": "notice"},
                {"role": "opponent", "party_name": "Opponent One", "source": "notice"},
            ]
        },
        # Class numbers outside 1..45 or wrong types.
        {"challenged_scope": [{"class_number": 0, "goods_services_segment": "Software"}]},
        {"challenged_scope": [{"class_number": 46, "goods_services_segment": "Software"}]},
        {"challenged_scope": [{"class_number": "abc", "goods_services_segment": "Software"}]},
        {"challenged_scope": [{"class_number": True, "goods_services_segment": "Software"}]},
        # Gibberish/whitespace text and reference fields.
        {"reason": "     "},
        {"reason": "$%%$$#$$@!#$%5"},
        {"forum": "$%%$$#$$@!#$%5"},
        {"applicable_rule_version": "$%%$$#$$@!#$%5"},
        {"source_notice_reference": "$%%$$#$$@!#$%5"},
        {"evidence_refs": ["$%%$$#$$@!#$%5"]},
        {"document_refs": ["   "]},
        {
            "grounds": [
                {"category": "earlier_mark", "lawyer_detail": "$%%$$#$$@!#$%5"}
            ]
        },
        {
            "relied_on_rights": [
                {
                    "mark_or_right": "PRIOR MARK",
                    "jurisdiction": "ZZ",
                    "status": "registered",
                    "owner": "Opponent Corp",
                    "goods_services": "Software",
                }
            ]
        },
        # Conditional required fields with whitespace-only values.
        {"client_instruction_state": "confirmed", "client_instruction_reference": "   "},
        {"source": "registry", "source_reference": "   "},
    ]
    for override in invalid_workspace_cases:
        _complete_workspace(
            client,
            bootstrap=bootstrap,
            docket=docket,
            proceeding=proceeding,
            expected_status=422,
            **override,
        )

    # Valid legal party names (suffixes, initials, hyphens, apostrophes, Indic script) succeed.
    saved = _complete_workspace(
        client,
        bootstrap=bootstrap,
        docket=docket,
        proceeding=proceeding,
        parties=[
            {
                "role": "applicant",
                "party_name": "M/s 3M India Pvt. Ltd.",
                "source": "opposition notice",
            },
            {
                "role": "opponent",
                "party_name": "O'Brien-Patel & Co.",
                "source": "opposition notice",
            },
            {
                "role": "counsel",
                "party_name": "Dr. आर. के. शर्मा",
                "source": "vakalatnama",
            },
        ],
    )
    assert len(saved["parties"]) == 3

    # Legacy persisted gibberish party rows still load cleanly on GET (no 500 regression).
    with get_session_factory()() as session:
        session.add(
            IpPartyAndRole(
                company_id=bootstrap["company"]["id"],
                docket_id=docket["id"],
                proceeding_id=proceeding["id"],
                party_name="$%%$$#$$@!#$%5",
                role_kind="counsel",
                effective_from=datetime(2026, 8, 23, tzinfo=UTC).date(),
                source="legacy_record",
            )
        )
        session.commit()
    workspace_get = client.get(
        f"/api/ip/dockets/{docket['id']}/proceedings/{proceeding['id']}/opposition-workspace",
        headers=headers,
    )
    assert workspace_get.status_code == 200, workspace_get.text
    assert any(p["party_name"] == "$%%$$#$$@!#$%5" for p in workspace_get.json()["parties"])

    # Stage transition rejects gibberish reason / evidence_refs / source_reference.
    stage_url = f"/api/ip/dockets/{docket['id']}/proceedings/{proceeding['id']}/stage"
    for bad_stage in (
        {"reason": "$%%$$#$$@!#$%5"},
        {"reason": "     "},
        {"source_reference": "$%%$$#$$@!#$%5"},
        {"evidence_refs": ["$%%$$#$$@!#$%5"]},
    ):
        resp = client.post(
            stage_url,
            headers=headers,
            json={
                "expected_lifecycle_version": 0,
                "expected_proceeding_version": 1,
                "to_stage": "notice_filed",
                "transition_kind": "normal",
                "source": "manual",
                "source_reference": "registry:opp:1",
                "effective_at": "2026-08-24T08:00:00Z",
                "responsible_membership_id": bootstrap["membership"]["id"],
                "reason": "Valid transition reason for stage change.",
                "evidence_refs": ["evidence:stage:1"],
                **bad_stage,
            },
        )
        assert resp.status_code == 422, (bad_stage, resp.text)


def test_bug14_post_registration_validation(client: TestClient) -> None:
    bootstrap, docket, proceeding = _post_reg_fixture(client, proceeding_kind="rectification")
    headers = auth_headers(str(bootstrap["access_token"]))
    workspace_url = _post_reg_workspace_url(docket, proceeding)

    invalid_profile_overrides = [
        {"applicant_name": "$%%$$#$$@!#$%5"},
        {"applicant_name": "123456"},
        {"applicant_name": "   "},
        {"respondent_name": "A1"},
        {"forum": "$%%$$#$$@!#$%5"},
        {"form_key": "$%%$$#$$@!#$%5"},
        {"legal_basis": "$%%$$#$$@!#$%5"},
        {"grounds": ["$%%$$#$$@!#$%5"]},
        {"grounds": ["   "]},
        {"challenged_scope": [{"class_number": 0, "goods_services_segment": "Software"}]},
        {"challenged_scope": [{"class_number": 46, "goods_services_segment": "Software"}]},
        {"challenged_scope": [{"class_number": "abc", "goods_services_segment": "Software"}]},
        {"fee_status": "paid", "fee_reference": "   "},
        {"fee_status": "paid", "fee_reference": "$%%$$#$$@!#$%5"},
        {"service_status": "served", "service_reference": "   "},
        {"service_status": "served", "service_reference": "$%%$$#$$@!#$%5"},
    ]
    for profile_override in invalid_profile_overrides:
        body = _post_reg_profile_body(bootstrap=bootstrap, proceeding=proceeding)
        assert isinstance(body["profile"], dict)
        body["profile"].update(profile_override)
        resp = client.put(workspace_url, headers=headers, json=body)
        assert resp.status_code == 422, (profile_override, resp.text)

    # Save a valid post-registration workspace, then validate bad action inputs fail with 422.
    valid_save = client.put(
        workspace_url,
        headers=headers,
        json=_post_reg_profile_body(bootstrap=bootstrap, proceeding=proceeding),
    )
    assert valid_save.status_code == 200, valid_save.text

    action_url = _post_reg_action_url(docket, proceeding)
    for bad_action in (
        {"reason": "$%%$$#$$@!#$%5"},
        {"source_reference": "$%%$$#$$@!#$%5"},
        {"evidence_refs": ["$%%$$#$$@!#$%5"]},
        {"document_refs": ["   "]},
    ):
        resp = client.post(
            action_url,
            headers=headers,
            json=_post_reg_action_body(
                bootstrap=bootstrap,
                proceeding=proceeding,
                action_kind="stage_update",
                stage="counterstatement_due",
                **bad_action,
            ),
        )
        assert resp.status_code == 422, (bad_action, resp.text)


def test_bug14_prosecution_event_validation(client: TestClient) -> None:
    bootstrap = bootstrap_company(client)
    headers = auth_headers(str(bootstrap["access_token"]))
    membership_id = str(bootstrap["membership"]["id"])
    docket, app = _create_portfolio_docket(
        client,
        headers,
        matter_id=None,
        title="Prosecution Validation Mark",
        mark="PROSECUTION VALIDATION",
        app_number="TM/2026/9901",
    )

    valid_event = {
        "expected_lifecycle_version": 0,
        "expected_application_version": 1,
        "application_id": app["id"],
        "event_kind": "formalities",
        "source": "manual",
        "effective_at": "2026-08-20T09:00:00Z",
        "responsible_membership_id": membership_id,
        "reason": "Reviewed official formalities report and recorded event.",
        "evidence_refs": ["attachment:formalities-9901"],
        "document_refs": ["document:formalities-9901"],
        "correspondence": {
            "direction": "inward",
            "received_at": "2026-08-20T08:00:00Z",
        },
    }

    for bad_override in (
        {"event_kind": "not_a_real_event"},
        {"effective_at": "not-a-valid-datetime"},
        {"effective_at": "1800-01-01T00:00:00Z"},
        {"reason": "   "},
        {"reason": "$%%$$#$$@!#$%5"},
        {"reason": "123456"},
        {"evidence_refs": ["$%%$$#$$@!#$%5"]},
        {"evidence_refs": ["   "]},
        {"document_refs": ["123456"]},
        {"correspondence": {"direction": "sideways", "received_at": "2026-08-20T08:00:00Z"}},
    ):
        resp = client.post(
            f"/api/ip/dockets/{docket['id']}/events",
            headers=headers,
            json={**valid_event, **bad_override},
        )
        assert resp.status_code == 422, (bad_override, resp.text)

    created = client.post(
        f"/api/ip/dockets/{docket['id']}/events",
        headers=headers,
        json=valid_event,
    )
    assert created.status_code == 201, created.text


# ---------------------------------------------------------------------------
# BUG-15: Downloadable XLSX & CSV Trademark Portfolio Import Templates
# ---------------------------------------------------------------------------


def test_bug15_download_xlsx_and_csv_templates_with_auth_and_validation_roundtrip(
    client: TestClient,
) -> None:
    # 1. Unauthenticated requests return 401.
    assert client.get("/api/ip/imports/template").status_code == 401
    assert client.get("/api/ip/imports/template", params={"format": "csv"}).status_code == 401

    bootstrap = bootstrap_company(client)
    owner_headers = auth_headers(str(bootstrap["access_token"]))
    company_id = str(bootstrap["company"]["id"])
    company_slug = str(bootstrap["company"]["slug"])

    # 2. User without IP capabilities receives 403.
    restricted_member_id, restricted_headers = _create_member(
        client,
        owner_headers=owner_headers,
        company_slug=company_slug,
        full_name="Non IP Staff",
        email="no-ip-template@asterlegal.in",
        role="member",
    )
    with get_session_factory()() as session:
        role = CustomRole(
            company_id=company_id,
            name="Billing Only",
            slug=f"billing-only-{uuid4().hex[:8]}",
            base_role="member",
            permissions_json=["billing:read"],
            is_active=True,
            is_system=False,
            created_by_membership_id=bootstrap["membership"]["id"],
        )
        session.add(role)
        session.flush()
        member_row = session.get(CompanyMembership, restricted_member_id)
        assert member_row is not None
        member_row.custom_role_id = role.id
        session.commit()
    assert (
        client.get("/api/ip/imports/template", headers=restricted_headers).status_code == 403
    )

    # 3. Unsupported format returns 422.
    assert (
        client.get(
            "/api/ip/imports/template",
            headers=owner_headers,
            params={"format": "pdf"},
        ).status_code
        == 422
    )

    # 4. Download XLSX template (default and explicit format=xlsx) and round-trip into upload.
    xlsx_resp = client.get("/api/ip/imports/template", headers=owner_headers)
    assert xlsx_resp.status_code == 200, xlsx_resp.text
    assert (
        xlsx_resp.headers["content-type"]
        == "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    )
    assert (
        xlsx_resp.headers["content-disposition"]
        == 'attachment; filename="caseops-trademark-portfolio-template.xlsx"'
    )
    assert xlsx_resp.headers["cache-control"] == "no-store"

    wb = load_workbook(io.BytesIO(xlsx_resp.content))
    try:
        sheet = wb.active
        assert sheet is not None
        assert sheet.title == "Trademark Portfolio Template"
        assert sheet.freeze_panes == "A2"
        rows_iter = list(sheet.iter_rows(values_only=True))
        assert len(rows_iter) == 2
        xlsx_headers = tuple(rows_iter[0])
        assert xlsx_headers == TRADEMARK_IMPORT_TEMPLATE_HEADERS
        assert all(normalize_header(h) in HEADER_ALIASES for h in xlsx_headers)
        assert sheet["A1"].font.bold is True
    finally:
        wb.close()

    staged_xlsx = client.post(
        "/api/ip/imports/upload",
        headers=owner_headers,
        files={
            "file": (
                "caseops-trademark-portfolio-template.xlsx",
                xlsx_resp.content,
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
    )
    assert staged_xlsx.status_code == 201, staged_xlsx.text
    xlsx_preview = staged_xlsx.json()
    assert xlsx_preview["job"]["valid_rows"] == 1
    assert xlsx_preview["job"]["invalid_rows"] == 0
    assert xlsx_preview["rows"][0]["validation_status"] == "valid"
    assert xlsx_preview["rows"][0]["errors"] == []
    assert xlsx_preview["rows"][0]["normalized"]["_warnings"] == []
    assert xlsx_preview["rows"][0]["normalized"]["class_numbers"] == [9, 42]
    assert xlsx_preview["rows"][0]["normalized"]["jurisdiction"] == "IN"

    commit_xlsx = client.post(
        f"/api/ip/imports/{xlsx_preview['job']['id']}/commit",
        headers=owner_headers,
        json={
            "preview_token": xlsx_preview["job"]["preview_token"],
            "idempotency_key": "bug15-xlsx-template-roundtrip",
        },
    )
    assert commit_xlsx.status_code == 200, commit_xlsx.text
    assert commit_xlsx.json()["job"]["committed_rows"] == 1

    # 5. Download CSV template and round-trip into upload on a fresh tenant.
    csv_tenant = _bootstrap_tenant(
        client,
        slug="bug15-csv-roundtrip-firm",
        email="owner@bug15csv.example",
    )
    csv_headers = auth_headers(str(csv_tenant["access_token"]))
    csv_resp = client.get(
        "/api/ip/imports/template",
        headers=csv_headers,
        params={"format": "csv"},
    )
    assert csv_resp.status_code == 200, csv_resp.text
    assert csv_resp.headers["content-type"] == "text/csv; charset=utf-8"
    assert (
        csv_resp.headers["content-disposition"]
        == 'attachment; filename="caseops-trademark-portfolio-template.csv"'
    )
    assert csv_resp.headers["cache-control"] == "no-store"

    parsed_csv = list(csv.reader(io.StringIO(csv_resp.content.decode("utf-8"))))
    assert len(parsed_csv) == 2
    assert tuple(parsed_csv[0]) == TRADEMARK_IMPORT_TEMPLATE_HEADERS

    staged_csv = client.post(
        "/api/ip/imports/upload",
        headers=csv_headers,
        files={
            "file": (
                "caseops-trademark-portfolio-template.csv",
                csv_resp.content,
                "text/csv",
            )
        },
    )
    assert staged_csv.status_code == 201, staged_csv.text
    csv_preview = staged_csv.json()
    assert csv_preview["job"]["valid_rows"] == 1
    assert csv_preview["job"]["invalid_rows"] == 0
    assert csv_preview["rows"][0]["validation_status"] == "valid"
    assert csv_preview["rows"][0]["errors"] == []
    assert csv_preview["rows"][0]["normalized"]["_warnings"] == []
    assert csv_preview["rows"][0]["normalized"]["class_numbers"] == [9, 42]
