"""Deadline and notification automation are on for every enabled workspace.

Owner decision 2026-12-04: "enable all the IP features for everyone. No need to
hold or disable." After the platform flags went on by default, these two still
read "needs setup" for every workspace, because readiness required each one in
the workspace's ``enabled_automations_json``. Nothing else on the server read
that list for them, so the label described a switch that stopped nothing.

They now follow the workspace: enabled workspace, feature available. Registry
sync stays opt-in, because it needs a provider connection that passes its
tests, and a risk incident still stops any feature through its kill switch
(``test_ip_039d_deadline_incidents``).
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from caseops_api.db.models import IpWorkspaceConfiguration
from caseops_api.db.session import get_session_factory
from tests.test_auth_company import auth_headers, bootstrap_company
from tests.test_ip_features_on_by_default_20261203 import (
    _assert_mobile_safe,
    _readiness,
    platform_defaults,  # noqa: F401 - pytest fixture
)
from tests.test_ip_workspace_configuration import _configuration

DEFAULT_ON = ("deadline_automation", "notification_automation")


def _saved_workspace(client: TestClient) -> tuple[dict[str, str], str]:
    bootstrap = bootstrap_company(client)
    headers = auth_headers(str(bootstrap["access_token"]))
    saved = client.put(
        "/api/ip/workspace/configuration",
        headers=headers,
        json=_configuration(str(bootstrap["membership"]["id"])),
    )
    assert saved.status_code == 200, saved.text
    return headers, str(bootstrap["company"]["id"])


def _enable(client: TestClient, headers: dict[str, str], automations: list[str]):
    return client.post(
        "/api/ip/workspace/enable",
        headers=headers,
        json={"expected_config_version": 1, "enabled_automations": automations},
    )


def test_enabling_the_workspace_alone_makes_both_automations_available(
    client: TestClient,
    platform_defaults: None,  # noqa: F811
) -> None:
    headers, _ = _saved_workspace(client)

    # A saved but not yet enabled workspace still needs its one enable step.
    before = _readiness(client, headers)
    for feature_id in DEFAULT_ON:
        assert before[feature_id]["blocked_reasons"] == ["tenant_disabled"], feature_id

    # No readiness test is run and no automation is listed.
    enabled = _enable(client, headers, [])
    assert enabled.status_code == 200, enabled.text
    assert enabled.json()["configuration"]["enabled_automations_json"] == []
    assert enabled.json()["enablement_blockers"] == []

    after = _readiness(client, headers)
    _assert_mobile_safe(after)
    for feature_id in DEFAULT_ON:
        assert after[feature_id]["available"] is True, (feature_id, after[feature_id])
        assert after[feature_id]["blocked_reasons"] == [], feature_id
    # Registry sync is still a per-workspace choice that needs a provider.
    assert after["registry_sync"]["blocked_reasons"] == [
        "tenant_disabled",
        "provider_not_configured",
    ]


def test_a_client_that_still_lists_them_is_accepted_without_a_test_run(
    client: TestClient,
    platform_defaults: None,  # noqa: F811
) -> None:
    """Released clients may still send the two automations; that is not refused."""

    headers, _ = _saved_workspace(client)

    enabled = _enable(client, headers, list(DEFAULT_ON))
    assert enabled.status_code == 200, enabled.text
    assert enabled.json()["enablement_blockers"] == []

    after = _readiness(client, headers)
    for feature_id in DEFAULT_ON:
        assert after[feature_id]["available"] is True, (feature_id, after[feature_id])


def test_a_retained_listing_on_a_newer_version_does_not_block_them(
    client: TestClient,
    platform_defaults: None,  # noqa: F811
) -> None:
    """Test results belong to one configuration version.

    An incident stop on one feature bumps the version and leaves the other
    listed, with no test result for the new version. That must not turn the
    remaining default-on feature into ``readiness_test_failed``.
    """

    headers, company_id = _saved_workspace(client)
    assert _enable(client, headers, []).status_code == 200
    with get_session_factory()() as session:
        row = session.scalar(
            select(IpWorkspaceConfiguration).where(
                IpWorkspaceConfiguration.company_id == company_id
            )
        )
        assert row is not None
        row.version += 1
        row.enabled_automations_json = ["notification_automation"]
        session.commit()

    after = _readiness(client, headers)
    _assert_mobile_safe(after)
    for feature_id in DEFAULT_ON:
        assert after[feature_id]["available"] is True, (feature_id, after[feature_id])


@pytest.mark.parametrize("feature_id", DEFAULT_ON)
def test_the_platform_kill_switch_still_turns_each_one_off(
    client: TestClient,
    platform_defaults: None,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
    feature_id: str,
) -> None:
    from caseops_api.core.settings import get_settings

    headers, _ = _saved_workspace(client)
    assert _enable(client, headers, []).status_code == 200

    monkeypatch.setenv(f"CASEOPS_IP_{feature_id.upper()}_ENABLED", "false")
    get_settings.cache_clear()
    off = _readiness(client, headers)
    assert off[feature_id]["available"] is False
    assert off[feature_id]["blocked_reasons"] == ["rollout_disabled"]
