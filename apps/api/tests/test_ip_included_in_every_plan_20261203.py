"""Every CaseOps plan includes the IP module (owner decision 2026-12-03).

This supersedes the 2026-11-22 paid ``addon_ip_workspace`` decision. The plan
entitlement no longer gates any IP feature for any company: a trial, a Solo,
Firm or GC plan, a lapsed subscription, or no subscription at all.

The rest of the IP access contract is unchanged, and these tests prove it:
- role capability;
- the environment rollout switch;
- the tenant's own IP workspace setup;
- record restriction and ethical walls;
- tenant isolation;
- audit.

The Workspace Assistant's private retrieval keeps its explicit billing
``ip_workspace`` grant, so including IP in every plan starts no private-index
builds and no new AI spend.

The retired add-on is no longer listed or sold. A platform admin can still end
one that is already active.
"""

from __future__ import annotations

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    AuditEvent,
    BillingPlanVersion,
    BillingSubscription,
    BillingSubscriptionItem,
    CompanyMembership,
    PlatformAdminAuditEvent,
)
from caseops_api.db.session import get_session_factory
from caseops_api.services.ip_capability_catalog import (
    IP_ENTITLEMENT_KEYS,
    IP_FEATURES,
    assert_ip_feature_available,
    assert_ip_feature_entitled,
    included_ip_entitlements,
    ip_feature_entitled,
)
from caseops_api.services.private_retrieval import private_retrieval_activation
from caseops_api.services.saas_billing import current_entitlements_for_company
from tests.test_auth_company import auth_headers, bootstrap_company
from tests.test_ip_record_access_workflow import (
    _apply,
    _invite_admin,
    _particulars,
    _preview,
)
from tests.test_ip_workspace_addon_20261122 import _assign_plan, _founder, _tenant
from tests.test_ip_workspace_configuration import _configuration
from tests.test_private_retrieval_workflow import _context, _set_ip_workspace_entitlement
from tests.test_workspace_assistant_qa import _enable_assistant

ADD_ON = "addon_ip_workspace"
EVERY_IP_FEATURE = tuple(feature.feature_id for feature in IP_FEATURES)


def _workspace_rollout_on(monkeypatch: pytest.MonkeyPatch) -> None:
    """Production's state: the IP workspace rollout switch is on."""

    monkeypatch.setenv("CASEOPS_IP_WORKSPACE_ENABLED", "true")
    monkeypatch.delenv("CASEOPS_IP_WORKSPACE_ROLLOUT_EXPIRES_AT", raising=False)
    get_settings.cache_clear()


def _owner_membership_id(company_id: str) -> str:
    with get_session_factory()() as session:
        membership_id = session.scalar(
            select(CompanyMembership.id)
            .where(CompanyMembership.company_id == company_id)
            .order_by(CompanyMembership.created_at)
        )
    assert membership_id is not None
    return str(membership_id)


def _enable_ip_workspace(client: TestClient, token: str, company_id: str) -> None:
    """The tenant's own setup step, which this decision keeps."""

    headers = auth_headers(token)
    configured = client.put(
        "/api/ip/workspace/configuration",
        headers=headers,
        json=_configuration(_owner_membership_id(company_id)),
    )
    assert configured.status_code == 200, configured.text
    enabled = client.post(
        "/api/ip/workspace/enable",
        headers=headers,
        json={"expected_config_version": 1, "enabled_automations": []},
    )
    assert enabled.status_code == 200, enabled.text


def _billing_ip_keys(company_id: str) -> dict[str, object]:
    with get_session_factory()() as session:
        entitlements = current_entitlements_for_company(session, company_id)
    return {key: value for key, value in entitlements.items() if key.startswith("ip_")}


def _company_in_state(
    client: TestClient, monkeypatch: pytest.MonkeyPatch, state: str
) -> tuple[str, str]:
    if state == "no_subscription":
        bootstrap = bootstrap_company(client)
        company_id = str(bootstrap["company"]["id"])
        with get_session_factory()() as session:
            count = session.scalar(
                select(func.count(BillingSubscription.id)).where(
                    BillingSubscription.company_id == company_id
                )
            )
        assert count == 0
        return str(bootstrap["access_token"]), company_id

    founder = _founder(client, monkeypatch)
    token, company_id = _tenant(client, f"{state.replace('_', '-')}-every-plan")
    if state in {"solo_pro", "firm_growth"}:
        _assign_plan(client, founder, company_id, state)
    elif state == "expired":
        _assign_plan(client, founder, company_id, "firm_growth")
        lapsed = client.post(
            f"/api/platform-admin/companies/{company_id}/subscription",
            headers=auth_headers(founder),
            json={"billing_interval": "year", "status": "expired", "reason": "Invoice unpaid"},
        )
        assert lapsed.status_code == 200, lapsed.text
    else:
        assert state == "trial"
    return token, company_id


@pytest.mark.parametrize(
    "state", ["no_subscription", "trial", "solo_pro", "firm_growth", "expired"]
)
def test_ip_workspace_opens_for_a_company_whatever_its_plan(
    client: TestClient, monkeypatch: pytest.MonkeyPatch, state: str
) -> None:
    _workspace_rollout_on(monkeypatch)
    token, company_id = _company_in_state(client, monkeypatch, state)
    headers = auth_headers(token)

    # Before this decision these companies held no IP entitlement in billing,
    # and billing still grants none: IP no longer depends on it.
    assert not any(value is True for value in _billing_ip_keys(company_id).values())

    # The tenant's own setup is still required; the plan is no longer a reason.
    unconfigured = client.get("/api/ip/readiness", headers=headers)
    assert unconfigured.status_code == 200, unconfigured.text
    assert unconfigured.json()["workspace_available"] is False
    for row in unconfigured.json()["features"]:
        assert row["entitled"] is True, row
        assert "missing_entitlement" not in row["blocked_reasons"], row
        assert "workspace_not_configured" in row["blocked_reasons"], row

    _enable_ip_workspace(client, token, company_id)
    readiness = client.get("/api/ip/readiness", headers=headers)
    assert readiness.status_code == 200, readiness.text
    body = readiness.json()
    assert body["workspace_available"] is True
    assert body["manual_docketing_available"] is True
    features = {row["feature_id"]: row for row in body["features"]}
    assert set(features) == set(EVERY_IP_FEATURE)
    for row in features.values():
        assert row["entitled"] is True, row
        assert "missing_entitlement" not in row["blocked_reasons"], row
    for feature_id in ("workspace_core", "manual_docketing", "taxonomy_admin"):
        assert features[feature_id]["available"] is True, features[feature_id]
    # Every IP feature is on by default (second owner decision, 2026-12-03),
    # so the plan no longer holds watch or costs back either. Registry sync
    # still waits on the tenant's own setup and on a registry provider.
    for feature_id in ("watch_operations", "cost_operations"):
        assert features[feature_id]["available"] is True, features[feature_id]
    assert features["registry_sync"]["available"] is False
    assert features["registry_sync"]["blocked_reasons"] == [
        "tenant_disabled",
        "provider_not_configured",
    ]

    if state != "expired":
        created = client.post(
            "/api/ip/dockets",
            headers=headers,
            json={
                "title": f"{state} docket",
                "restricted": False,
                "particulars": _particulars("EVERYPLAN"),
            },
        )
        assert created.status_code == 201, created.text
    listed = client.get("/api/ip/dockets", headers=headers)
    assert listed.status_code == 200, listed.text


def test_ip_writer_gates_pass_without_any_plan_entitlement(client: TestClient) -> None:
    """The writer-side entitlement fences admit a company with no subscription."""

    bootstrap = bootstrap_company(client)
    company_id = str(bootstrap["company"]["id"])
    assert _billing_ip_keys(company_id) == {}
    assert included_ip_entitlements() == dict.fromkeys(IP_ENTITLEMENT_KEYS, True)
    every_rollout_on = get_settings().model_copy(
        update={feature.rollout_flag: True for feature in IP_FEATURES}
    )
    context = _context(company_id, str(bootstrap["membership"]["id"]))
    with get_session_factory()() as session:
        for feature_id in EVERY_IP_FEATURE:
            assert ip_feature_entitled(
                session, company_id=company_id, feature_id=feature_id
            ), feature_id
            assert_ip_feature_entitled(session, context=context, feature_id=feature_id)
            decision = assert_ip_feature_available(
                session, context=context, feature_id=feature_id, settings=every_rollout_on
            )
            assert decision.available is True, feature_id
            assert decision.entitled is True, feature_id


def test_capability_and_rollout_still_refuse_ip_work(client: TestClient) -> None:
    """Removing the plan gate leaves the role and rollout gates in force."""

    bootstrap = bootstrap_company(client)
    company_id = str(bootstrap["company"]["id"])
    owner = str(bootstrap["access_token"])
    viewer = client.post(
        "/api/companies/current/users",
        headers=auth_headers(owner),
        json={
            "full_name": "Read Only",
            "email": "read-only@asterlegal.in",
            "role": "viewer",
            "password": "ReadOnlyPass123!",
        },
    )
    assert viewer.status_code == 200, viewer.text
    viewer_context = _context(company_id, str(viewer.json()["membership_id"]))
    owner_context = _context(company_id, str(bootstrap["membership"]["id"]))
    every_rollout_on = get_settings().model_copy(
        update={feature.rollout_flag: True for feature in IP_FEATURES}
    )
    every_rollout_off = get_settings().model_copy(
        update={feature.rollout_flag: False for feature in IP_FEATURES}
    )
    with get_session_factory()() as session:
        with pytest.raises(HTTPException) as refused:
            assert_ip_feature_available(
                session,
                context=viewer_context,
                feature_id="manual_docketing",
                settings=every_rollout_on,
            )
        assert refused.value.status_code == 403
        assert refused.value.detail["reason"] == "missing_capability"
        with pytest.raises(HTTPException) as paused:
            assert_ip_feature_available(
                session,
                context=owner_context,
                feature_id="filing_prepare",
                settings=every_rollout_off,
            )
        assert paused.value.status_code == 503
        assert paused.value.detail["reason"] == "rollout_disabled"


def test_including_ip_widens_no_record_access(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Tenant isolation, restriction, ethical walls and audit still apply."""

    _workspace_rollout_on(monkeypatch)
    bootstrap = bootstrap_company(client)
    owner_token = str(bootstrap["access_token"])
    owner = auth_headers(owner_token)
    company_id = str(bootstrap["company"]["id"])
    _enable_ip_workspace(client, owner_token, company_id)

    open_docket = client.post(
        "/api/ip/dockets",
        headers=owner,
        json={"title": "Open ASTER mark", "restricted": False, "particulars": _particulars("OPEN")},
    )
    assert open_docket.status_code == 201, open_docket.text
    open_id = str(open_docket.json()["id"])
    restricted_docket = client.post(
        "/api/ip/dockets",
        headers=owner,
        json={
            "title": "Restricted ASTER mark",
            "restricted": True,
            "particulars": _particulars("RESTRICTED"),
        },
    )
    assert restricted_docket.status_code == 201, restricted_docket.text
    restricted_id = str(restricted_docket.json()["id"])

    # Audit: each creation is recorded against its own tenant.
    with get_session_factory()() as session:
        audited = set(
            session.scalars(
                select(AuditEvent.target_id).where(
                    AuditEvent.company_id == company_id,
                    AuditEvent.action == "ip_docket.created",
                )
            )
        )
    assert {open_id, restricted_id} <= audited

    # A plain member sees the open docket and not the restricted one.
    member = client.post(
        "/api/companies/current/users",
        headers=owner,
        json={
            "full_name": "Docket Member",
            "email": "docket-member@asterlegal.in",
            "role": "member",
            "password": "DocketMember123!",
        },
    )
    assert member.status_code == 200, member.text
    login = client.post(
        "/api/auth/login",
        json={
            "company_slug": "aster-legal",
            "email": "docket-member@asterlegal.in",
            "password": "DocketMember123!",
        },
    )
    assert login.status_code == 200, login.text
    client.cookies.clear()
    member_headers = auth_headers(str(login.json()["access_token"]))
    assert client.get(f"/api/ip/dockets/{open_id}", headers=member_headers).status_code == 200
    assert (
        client.get(f"/api/ip/dockets/{restricted_id}", headers=member_headers).status_code
        == 404
    )
    member_list = client.get("/api/ip/dockets", headers=member_headers)
    assert member_list.status_code == 200, member_list.text
    assert {row["id"] for row in member_list.json()["dockets"]} == {open_id}

    # An ethical wall excludes even an admin from a docket it could read.
    admin_id, admin_headers = _invite_admin(
        client,
        owner_token=owner_token,
        name="Walled Admin",
        email="walled-admin@asterlegal.in",
    )
    client.cookies.clear()
    assert client.get(f"/api/ip/dockets/{open_id}", headers=admin_headers).status_code == 200
    wall = {
        "action": "add_wall",
        "expected_access_policy_version": 0,
        "reason": "Conflict check requires exclusion.",
        "subject_type": "membership",
        "subject_id": admin_id,
    }
    _apply(
        client,
        headers=owner,
        docket_id=open_id,
        payload=wall,
        preview=_preview(client, headers=owner, docket_id=open_id, payload=wall),
    )
    assert client.get(f"/api/ip/dockets/{open_id}", headers=admin_headers).status_code == 404

    # Another tenant, also holding every IP entitlement now, reaches nothing.
    other = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": "Birch Legal LLP",
            "company_slug": "birch-legal",
            "company_type": "law_firm",
            "owner_full_name": "Birch Owner",
            "owner_email": "owner@birchlegal.in",
            "owner_password": "BirchPass123!",
        },
    )
    assert other.status_code == 200, other.text
    client.cookies.clear()
    other_token = str(other.json()["access_token"])
    other_headers = auth_headers(other_token)
    _enable_ip_workspace(client, other_token, str(other.json()["company"]["id"]))
    other_ready = client.get("/api/ip/readiness", headers=other_headers)
    assert other_ready.json()["workspace_available"] is True
    for docket_id in (open_id, restricted_id):
        assert client.get(f"/api/ip/dockets/{docket_id}", headers=other_headers).status_code == 404
    assert client.get("/api/ip/dockets", headers=other_headers).json()["dockets"] == []


def test_private_retrieval_keeps_its_explicit_ip_workspace_grant(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Including IP in every plan starts no private-index or AI spend."""

    _workspace_rollout_on(monkeypatch)
    bootstrap = bootstrap_company(client)
    company_id = str(bootstrap["company"]["id"])
    _enable_assistant(client, str(bootstrap["access_token"]))
    context = _context(company_id, str(bootstrap["membership"]["id"]))

    with get_session_factory()() as session:
        decision = private_retrieval_activation(session, context=context)
    assert decision.available is False
    assert decision.reason == "missing_entitlement"

    _set_ip_workspace_entitlement(company_id)
    with get_session_factory()() as session:
        decision = private_retrieval_activation(session, context=context)
    assert decision.available is True


def test_retired_add_on_is_neither_listed_nor_sold(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    for path in ("/api/billing/plans", "/api/billing/add-ons"):
        response = client.get(path)
        assert response.status_code == 200, response.text
        add_ons = {row["plan_code"] for row in response.json()["add_ons"]}
        assert ADD_ON not in add_ons, path
        assert "addon_storage_100gb" in add_ons, path

    founder = _founder(client, monkeypatch)
    token, company_id = _tenant(client, "retired-ip")
    _assign_plan(client, founder, company_id, "firm_growth")

    activation = client.post(
        f"/api/platform-admin/companies/{company_id}/subscription/add-ons",
        headers=auth_headers(founder),
        json={
            "add_on_code": ADD_ON,
            "billing_interval": "year",
            "status": "active",
            "reason": "Invoice settled for the IP workspace add-on",
        },
    )
    assert activation.status_code == 409, activation.text
    assert activation.json()["code"] == "add_on_retired"
    assert activation.json()["detail"] == "The IP workspace is now included in every CaseOps plan."

    monkeypatch.setenv("CASEOPS_PINE_LABS_ENV", "mock")
    get_settings.cache_clear()
    checkout = client.post(
        "/api/billing/add-ons/checkout",
        headers=auth_headers(token),
        json={"add_on_code": ADD_ON, "interval": "year"},
    )
    assert checkout.status_code == 409, checkout.text
    assert checkout.json()["code"] == "add_on_retired"

    with get_session_factory()() as session:
        items = session.scalar(
            select(func.count(BillingSubscriptionItem.id))
            .join(
                BillingSubscription,
                BillingSubscription.id == BillingSubscriptionItem.subscription_id,
            )
            .where(
                BillingSubscription.company_id == company_id,
                BillingSubscriptionItem.item_code == ADD_ON,
            )
        )
    assert items == 0


def test_an_already_active_add_on_can_still_be_ended_and_ip_stays_on(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    founder = _founder(client, monkeypatch)
    token, company_id = _tenant(client, "legacy-ip")
    _assign_plan(client, founder, company_id, "firm_growth")
    # A tenant that bought the add-on before it was retired.
    with get_session_factory()() as session:
        subscription = session.scalar(
            select(BillingSubscription).where(BillingSubscription.company_id == company_id)
        )
        retired = session.scalar(
            select(BillingPlanVersion).where(BillingPlanVersion.plan_code == ADD_ON)
        )
        # The catalog row stays (its migration is restore-forward); only sale ends.
        assert subscription is not None and retired is not None
        session.add(
            BillingSubscriptionItem(
                subscription_id=subscription.id,
                item_code=ADD_ON,
                item_type="add_on",
                quantity=1,
                status="active",
                interval="year",
                amount_minor=9999000,
                currency="INR",
            )
        )
        session.commit()

    ended = client.post(
        f"/api/platform-admin/companies/{company_id}/subscription/add-ons",
        headers=auth_headers(founder),
        json={
            "add_on_code": ADD_ON,
            "billing_interval": "year",
            "status": "ended",
            "reason": "IP workspace now included in every plan",
        },
    )
    assert ended.status_code == 200, ended.text
    with get_session_factory()() as session:
        statuses = list(
            session.scalars(
                select(BillingSubscriptionItem.status)
                .join(
                    BillingSubscription,
                    BillingSubscription.id == BillingSubscriptionItem.subscription_id,
                )
                .where(
                    BillingSubscription.company_id == company_id,
                    BillingSubscriptionItem.item_code == ADD_ON,
                )
            )
        )
        platform_audit = session.scalar(
            select(func.count(PlatformAdminAuditEvent.id)).where(
                PlatformAdminAuditEvent.company_id == company_id,
                PlatformAdminAuditEvent.action == "platform.subscription.add_on_ended",
            )
        )
        tenant_audit = session.scalar(
            select(func.count(AuditEvent.id)).where(
                AuditEvent.company_id == company_id,
                AuditEvent.action == "billing.add_on.ended",
            )
        )
    assert statuses == ["ended"]
    assert (platform_audit, tenant_audit) == (1, 1)

    readiness = client.get("/api/ip/readiness", headers=auth_headers(token))
    assert readiness.status_code == 200, readiness.text
    assert all(row["entitled"] is True for row in readiness.json()["features"])
