"""Every IP and trade mark feature is on by default (owner decision 2026-12-03).

The owner asked that "IP docket sync, registry sync - all the IP trademark
features must be fully enabled by default". The ``ip_*_enabled`` rollout
settings therefore default true, and production sets no override:
- workspace;
- registry sync;
- deadline and notification automation;
- watch;
- the public journal feed;
- costs;
- workflow commands;
- rule governance (still from its committed state file).

Each flag is still a platform kill switch, and tenants still opt in through
their own IP workspace setup. Since 2026-12-04 deadline and notification
automation need no further switch once the workspace is enabled; see
``test_ip_default_on_automations_20261204``.

Filing operations joined them once the web filing record could append the
office's submission, acknowledgement and acceptance (owner decision
2026-12-03). Only the outbox consumers stay off, because they serve every
module.

Registry sync has no connectable provider yet, so readiness lists
``provider_not_configured`` in ``blocked_reasons``. It is never ``reason``,
because the released mobile app validates ``reason`` against a fixed list.
"""

from __future__ import annotations

import dataclasses
import json
import os
import re
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from caseops_api.core.settings import Settings, get_settings
from caseops_api.db.models import IpWorkspaceConfiguration
from caseops_api.db.session import get_session_factory
from caseops_api.services import provider_adapter_catalog
from caseops_api.services.ip_capability_catalog import IP_FEATURES, evaluate_ip_feature
from caseops_api.services.provider_adapter_catalog import (
    PROVIDER_ADAPTER_BY_KEY,
    ip_registry_provider_available,
)
from tests.test_auth_company import auth_headers, bootstrap_company
from tests.test_ip_journal_feed_20261122 import _journal_pages, _pdf, _run, _site
from tests.test_ip_workspace_configuration import _configuration, _run_test

REPO_ROOT = Path(__file__).resolve().parents[3]

ON_BY_DEFAULT = (
    "ip_workspace_enabled",
    "ip_registry_sync_enabled",
    "ip_deadline_automation_enabled",
    "ip_notification_automation_enabled",
    "ip_watch_enabled",
    "ip_journal_feed_enabled",
    # The public Patent and Design Journal archive (2026-12-04).
    "ip_patent_journal_archive_enabled",
    "ip_costs_enabled",
    "ip_rule_governance_enabled",
    "ip_workflow_commands_enabled",
    "ip_filing_operations_enabled",
)
OFF_BY_DEFAULT = ("domain_outbox_consumers_enabled",)

# The exact `reason` values the released mobile app accepts
# (apps/mobile/src/domain/source-records.ts). A value outside this set makes the
# app reject the whole readiness response.
MOBILE_REASONS = {
    "available",
    "unknown_feature",
    "missing_capability",
    "missing_entitlement",
    "rollout_disabled",
    "rollout_expired",
    "workspace_not_configured",
    "tenant_disabled",
    "readiness_test_failed",
    "incident_kill_switch",
}


@pytest.fixture
def platform_defaults(monkeypatch: pytest.MonkeyPatch):
    """No IP flag override at all, which is production's state for these flags."""

    for name in list(os.environ):
        if name.startswith(("CASEOPS_IP_", "CASEOPS_DOMAIN_OUTBOX_")):
            monkeypatch.delenv(name)
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


def _readiness(client: TestClient, headers: dict[str, str]) -> dict[str, dict]:
    response = client.get("/api/ip/readiness", headers=headers)
    assert response.status_code == 200, response.text
    return {row["feature_id"]: row for row in response.json()["features"]}


def _assert_mobile_safe(features: dict[str, dict]) -> None:
    for feature_id, row in features.items():
        assert row["reason"] in MOBILE_REASONS, (feature_id, row["reason"])
        expected_first = row["blocked_reasons"][0] if row["blocked_reasons"] else "available"
        assert row["reason"] == expected_first, feature_id


def test_every_ip_flag_defaults_on_except_the_shared_outbox(
    platform_defaults: None,
) -> None:
    settings = Settings(_env_file=None)

    for name in ON_BY_DEFAULT:
        assert getattr(settings, name) is True, name
    for name in OFF_BY_DEFAULT:
        assert getattr(settings, name) is False, name
    # Every catalogued IP feature is covered by one of the two lists.
    catalogued = {feature.rollout_flag for feature in IP_FEATURES}
    assert catalogued <= set(ON_BY_DEFAULT) | set(OFF_BY_DEFAULT)
    for name in Settings.model_fields:
        if name.startswith("ip_") and name.endswith("_rollout_expires_at"):
            assert getattr(settings, name) is None, name


@pytest.mark.parametrize("feature", IP_FEATURES, ids=lambda feature: feature.feature_id)
def test_each_flag_is_still_a_kill_switch(
    platform_defaults: None,
    monkeypatch: pytest.MonkeyPatch,
    feature,
) -> None:
    capabilities = frozenset(feature.required_capabilities)
    entitlements = {feature.entitlement_key: True}
    default = evaluate_ip_feature(
        feature.feature_id,
        granted_capabilities=capabilities,
        entitlements=entitlements,
        settings=Settings(_env_file=None),
    )
    assert default.rollout_enabled is True

    monkeypatch.setenv(f"CASEOPS_{feature.rollout_flag.upper()}", "false")
    switched_off = evaluate_ip_feature(
        feature.feature_id,
        granted_capabilities=capabilities,
        entitlements=entitlements,
        settings=Settings(_env_file=None),
    )
    assert switched_off.available is False
    assert switched_off.blocked_reasons == ("rollout_disabled",)


def test_readiness_with_platform_defaults_reports_the_provider_gap_and_keeps_mobile_reasons(
    client: TestClient,
    platform_defaults: None,
) -> None:
    bootstrap = bootstrap_company(client)
    headers = auth_headers(str(bootstrap["access_token"]))
    membership_id = str(bootstrap["membership"]["id"])

    before = _readiness(client, headers)
    _assert_mobile_safe(before)
    for feature_id, row in before.items():
        assert row["entitled"] is True, feature_id
        assert row["rollout_enabled"] is True, feature_id
    # The Trade Marks Journal adapter is connectable (2026-12-04), so no
    # provider gap is reported; the full register adapter is still blocked.
    assert before["registry_sync"]["blocked_reasons"] == ["workspace_not_configured"]
    assert before["registry_sync"]["reason"] == "workspace_not_configured"
    for feature_id in ("filing_prepare", "filing_confirm"):
        assert before[feature_id]["blocked_reasons"] == ["workspace_not_configured"]
    for feature_id, row in before.items():
        if feature_id != "registry_sync":
            assert "provider_not_configured" not in row["blocked_reasons"], feature_id

    saved = client.put(
        "/api/ip/workspace/configuration",
        headers=headers,
        json=_configuration(membership_id, provider_keys=["ipindia-registry"]),
    )
    assert saved.status_code == 200, saved.text
    # The connection test and readiness share one predicate: the blocked IP
    # India adapter cannot pass, so registry sync cannot be switched on.
    connection = _run_test(
        client, headers, version=1, test_kind="connection", provider_key="ipindia-registry"
    )
    assert connection["status"] == "failed"
    assert connection["failure_code"] == "provider_contract_not_approved"
    refused = client.post(
        "/api/ip/workspace/enable",
        headers=headers,
        json={"expected_config_version": 1, "enabled_automations": ["registry_sync"]},
    )
    assert refused.status_code == 409, refused.text
    enabled = client.post(
        "/api/ip/workspace/enable",
        headers=headers,
        json={"expected_config_version": 1, "enabled_automations": []},
    )
    assert enabled.status_code == 200, enabled.text

    after = _readiness(client, headers)
    _assert_mobile_safe(after)
    for feature_id in (
        "workspace_core",
        "manual_docketing",
        "watch_operations",
        "cost_operations",
        "filing_prepare",
        "filing_confirm",
    ):
        assert after[feature_id]["available"] is True, (feature_id, after[feature_id])
    assert after["registry_sync"]["blocked_reasons"] == ["tenant_disabled"]
    # Owner decision 2026-12-04: these two follow the workspace, not a switch.
    for feature_id in ("deadline_automation", "notification_automation"):
        assert after[feature_id]["available"] is True, (feature_id, after[feature_id])


def test_a_retained_registry_automation_still_reports_a_mobile_reason(
    client: TestClient,
    platform_defaults: None,
) -> None:
    """Enablement cannot reach this state; a retained row still stays mobile-safe."""

    bootstrap = bootstrap_company(client)
    headers = auth_headers(str(bootstrap["access_token"]))
    membership_id = str(bootstrap["membership"]["id"])
    saved = client.put(
        "/api/ip/workspace/configuration",
        headers=headers,
        json=_configuration(membership_id),
    )
    assert saved.status_code == 200, saved.text
    with get_session_factory()() as session:
        row = session.scalar(
            select(IpWorkspaceConfiguration).where(
                IpWorkspaceConfiguration.company_id == bootstrap["company"]["id"]
            )
        )
        assert row is not None
        row.workspace_enabled = True
        row.enabled_automations_json = ["registry_sync"]
        session.commit()

    features = _readiness(client, headers)
    _assert_mobile_safe(features)
    registry = features["registry_sync"]
    assert registry["available"] is False
    assert registry["blocked_reasons"] == ["readiness_test_failed"]
    assert registry["reason"] == "readiness_test_failed"


def test_the_provider_gap_clears_once_a_registry_adapter_can_connect(
    client: TestClient,
    platform_defaults: None,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # With only the blocked register adapter, readiness reports the gap.
    monkeypatch.setattr(
        provider_adapter_catalog,
        "PROVIDER_ADAPTERS",
        (PROVIDER_ADAPTER_BY_KEY["ipindia-registry"],),
    )
    assert ip_registry_provider_available() is False
    bootstrap = bootstrap_company(client)
    headers = auth_headers(str(bootstrap["access_token"]))
    initial = _readiness(client, headers)["registry_sync"]
    assert initial["blocked_reasons"] == ["workspace_not_configured", "provider_not_configured"]
    assert initial["reason"] == "workspace_not_configured"

    connectable = dataclasses.replace(
        PROVIDER_ADAPTER_BY_KEY["ipindia-registry"],
        adapter_status="implemented",
        commercial_terms_status="runtime_metadata_governed",
        implemented_capabilities=("health", "document_fetch"),
    )
    monkeypatch.setattr(provider_adapter_catalog, "PROVIDER_ADAPTERS", (connectable,))
    assert ip_registry_provider_available() is True
    registry = _readiness(client, headers)["registry_sync"]
    assert registry["blocked_reasons"] == ["workspace_not_configured"]


def test_journal_feed_is_on_by_default_but_fetches_nothing_without_an_opt_in(
    client: TestClient,
    platform_defaults: None,
) -> None:
    bootstrap = bootstrap_company(client)
    headers = auth_headers(str(bootstrap["access_token"]))
    status = client.get("/api/ip/watch/journal-feed", headers=headers)
    assert status.status_code == 200, status.text
    assert status.json()["global_enabled"] is True

    source = _site(_pdf(_journal_pages()))
    assert _run(source).status == "no_subscribers"
    assert source.requests == []


def test_production_configuration_sets_no_ip_feature_off() -> None:
    """Production gets the code defaults: nothing it deploys turns an IP flag off."""

    flag = re.compile(r"CASEOPS_(IP_[A-Z_]+_ENABLED)\s*[=:]\s*\"?([A-Za-z${}:_-]+)")
    deploy = (REPO_ROOT / "scripts" / "deploy-prod.sh").read_text(encoding="utf-8")
    for name, value in flag.findall(deploy):
        # Rule governance is written from its committed state file.
        assert name == "IP_RULE_GOVERNANCE_ENABLED" or value != "false", (name, value)

    inventory = json.loads(
        (REPO_ROOT / "infra" / "cloudrun" / "scheduler-inventory.json").read_text(encoding="utf-8")
    )

    def walk(node: object) -> None:
        if isinstance(node, dict):
            for key, value in node.items():
                if isinstance(key, str) and re.fullmatch(r"CASEOPS_IP_[A-Z_]+_ENABLED", key):
                    assert str(value).lower() == "true", (key, value)
                walk(value)
        elif isinstance(node, list):
            for item in node:
                walk(item)

    walk(inventory)

    state = json.loads(
        (REPO_ROOT / "deploy" / "ip-rule-governance-state.json").read_text(encoding="utf-8")
    )
    assert state["enabled"] is True

    compose = (REPO_ROOT / "docker-compose.yml").read_text(encoding="utf-8")
    for name, value in re.findall(r"(CASEOPS_IP_[A-Z_]+_ENABLED): \$\{\1:-(\w+)\}", compose):
        assert value == "true", name

    example = (REPO_ROOT / "apps" / "api" / ".env.example").read_text(encoding="utf-8")
    documented = dict(re.findall(r"^CASEOPS_(IP_[A-Z_]+_ENABLED)=(\w+)", example, re.MULTILINE))
    expected = {name.upper(): "true" for name in ON_BY_DEFAULT}
    assert documented == expected
