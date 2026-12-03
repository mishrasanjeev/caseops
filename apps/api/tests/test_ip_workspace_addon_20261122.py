"""The IP workspace add-on of 2026-11-22, retired on 2026-12-03.

Owner decision 2026-11-22 sold the IP workspace as ``addon_ip_workspace``
(Rs 9,999 a month, Firm and GC plans only). Owner decision 2026-12-03
superseded it: every plan includes the IP module, and the add-on is no longer
listed or sold (``test_ip_included_in_every_plan_20261203``).

What remains here:
- the restore-forward catalog migration;
- the add-on row's exact entitlement keys;
- the platform-admin add-on route that the add-on introduced, exercised with a
  recurring add-on that is still sold.

The helpers are shared with the 2026-12-03 tests.
"""

from __future__ import annotations

from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations
from fastapi.testclient import TestClient
from sqlalchemy import select

from alembic import command
from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    AuditEvent,
    BillingPlanVersion,
    BillingSubscription,
    BillingSubscriptionItem,
    PlatformAdminAuditEvent,
)
from caseops_api.db.session import get_session_factory
from caseops_api.services.ip_capability_catalog import IP_FEATURES
from caseops_api.services.qa_manual_ip_entitlement import FULL_IP_ENTITLEMENT_KEYS
from tests.migration_index_catalog import require_revision
from tests.test_auth_company import auth_headers, bootstrap_company
from tests.test_platform_console_migration import KINDS, fresh_engine, migration_config

ADD_ON = "addon_ip_workspace"
PARENT = "20261122_0001"
HEAD = "20261122_0002"
MIGRATION = Path(__file__).resolve().parents[1] / (
    "alembic/versions/20261122_0002_ip_workspace_addon.py"
)
IP_KEYS = sorted({feature.entitlement_key for feature in IP_FEATURES})
REFUSAL = "The IP workspace add-on is restore-forward; restore the reviewed backup."


def _founder(client: TestClient, monkeypatch) -> str:
    monkeypatch.setenv("CASEOPS_PLATFORM_SUPER_ADMIN_EMAIL", "owner@asterlegal.in")
    get_settings.cache_clear()
    return str(bootstrap_company(client)["access_token"])


def _tenant(client: TestClient, slug: str, *, company_type: str = "law_firm") -> tuple[str, str]:
    response = client.post(
        "/api/billing/trials",
        json={
            "company_name": f"{slug.title()} Associates",
            "company_slug": slug,
            "company_type": company_type,
            "owner_full_name": "Tenant Owner",
            "owner_email": f"owner@{slug}.example.com",
            "owner_password": "TenantPass123!",
            "source": "sign_in",
        },
    )
    assert response.status_code == 200, response.text
    auth = response.json()["auth"]
    return str(auth["access_token"]), str(auth["company"]["id"])


def _assign_plan(client: TestClient, founder: str, company_id: str, plan_code: str) -> None:
    response = client.post(
        f"/api/platform-admin/companies/{company_id}/subscription",
        headers=auth_headers(founder),
        json={
            "plan_code": plan_code,
            "billing_interval": "month",
            "status": "manual_active",
            "reason": "Invoice settled for the requested plan",
        },
    )
    assert response.status_code == 200, response.text


def _set_add_on(
    client: TestClient,
    founder: str,
    company_id: str,
    *,
    add_on_code: str,
    status: str = "active",
    interval: str = "month",
):
    return client.post(
        f"/api/platform-admin/companies/{company_id}/subscription/add-ons",
        headers=auth_headers(founder),
        json={
            "add_on_code": add_on_code,
            "billing_interval": interval,
            "status": status,
            "reason": "Invoice settled for the requested add-on",
        },
    )


def _items(company_id: str) -> list[tuple[str, str, int | None, str]]:
    with get_session_factory()() as session:
        subscription = session.scalar(
            select(BillingSubscription).where(BillingSubscription.company_id == company_id)
        )
        assert subscription is not None
        return [
            (item.item_code, item.interval, item.amount_minor, item.status)
            for item in session.scalars(
                select(BillingSubscriptionItem)
                .where(
                    BillingSubscriptionItem.subscription_id == subscription.id,
                    BillingSubscriptionItem.item_type == "add_on",
                )
                .order_by(BillingSubscriptionItem.created_at)
            )
        ]


def test_add_on_grants_exactly_the_keys_the_ip_gates_check(client: TestClient) -> None:
    assert IP_KEYS == sorted(FULL_IP_ENTITLEMENT_KEYS)
    with get_session_factory()() as session:
        plan = session.scalar(
            select(BillingPlanVersion).where(
                BillingPlanVersion.plan_code == ADD_ON,
                BillingPlanVersion.version == "2026.11.v1",
            )
        )
        assert plan is not None
        assert sorted(row.entitlement_key for row in plan.entitlements) == IP_KEYS
        assert {row.value_type for row in plan.entitlements} == {"boolean"}
        assert {row.value_json for row in plan.entitlements} == {True}


def test_platform_route_activates_and_ends_a_recurring_add_on_with_audit(
    client: TestClient, monkeypatch
) -> None:
    storage = "addon_storage_100gb"
    founder = _founder(client, monkeypatch)
    _token, company_id = _tenant(client, "kapoor-storage")
    _assign_plan(client, founder, company_id, "firm_growth")

    activated = _set_add_on(client, founder, company_id, add_on_code=storage)
    assert activated.status_code == 200, activated.text
    assert _items(company_id) == [(storage, "month", 149900, "active")]

    # Re-activating keeps one item instead of stacking a second.
    again = _set_add_on(client, founder, company_id, add_on_code=storage)
    assert again.status_code == 200, again.text
    assert _items(company_id) == [(storage, "month", 149900, "active")]

    ended = _set_add_on(client, founder, company_id, add_on_code=storage, status="ended")
    assert ended.status_code == 200, ended.text
    assert _items(company_id) == [(storage, "month", 149900, "ended")]
    assert (
        _set_add_on(client, founder, company_id, add_on_code=storage, status="ended").status_code
        == 404
    )

    with get_session_factory()() as session:
        platform_actions = list(
            session.scalars(
                select(PlatformAdminAuditEvent.action)
                .where(
                    PlatformAdminAuditEvent.company_id == company_id,
                    PlatformAdminAuditEvent.target_type == "billing_subscription_item",
                )
                .order_by(PlatformAdminAuditEvent.created_at)
            )
        )
        tenant_rows = list(
            session.scalars(
                select(AuditEvent)
                .where(
                    AuditEvent.company_id == company_id,
                    AuditEvent.action.like("billing.add_on.%"),
                )
                .order_by(AuditEvent.created_at)
            )
        )
    assert platform_actions == [
        "platform.subscription.add_on_activated",
        "platform.subscription.add_on_activated",
        "platform.subscription.add_on_ended",
    ]
    assert [row.action for row in tenant_rows] == [
        "billing.add_on.activated",
        "billing.add_on.activated",
        "billing.add_on.ended",
    ]
    assert {row.actor_type for row in tenant_rows} == {"system"}
    assert {row.actor_label for row in tenant_rows} == {"platform_admin"}

    # A tenant owner cannot reach the platform route.
    other_token, _other_id = _tenant(client, "kapoor-storage-other")
    denied = _set_add_on(client, other_token, company_id, add_on_code=storage)
    assert denied.status_code == 403, denied.text


def _catalog_rows(engine) -> tuple[list[tuple], list[tuple], list[tuple]]:
    plans = sa.table(
        "billing_plan_versions",
        sa.column("id"),
        sa.column("plan_code"),
        sa.column("version"),
        sa.column("segment"),
        sa.column("display_name"),
        sa.column("status"),
        sa.column("publicly_visible", sa.Boolean),
        sa.column("trial_eligible", sa.Boolean),
        sa.column("feature_summary_json", sa.JSON),
    )
    prices = sa.table(
        "billing_plan_prices",
        sa.column("id"),
        sa.column("plan_version_id"),
        sa.column("currency"),
        sa.column("amount_minor"),
        sa.column("interval"),
        sa.column("tax_behavior"),
        sa.column("tax_rate_bps"),
        sa.column("provider_plan_reference"),
    )
    entitlements = sa.table(
        "billing_plan_entitlements",
        sa.column("plan_version_id"),
        sa.column("entitlement_key"),
        sa.column("value_type"),
        sa.column("value_json", sa.JSON),
    )
    with engine.connect() as connection:
        plan_rows = [
            tuple(row)
            for row in connection.execute(
                select(plans).where(plans.c.plan_code == ADD_ON).order_by(plans.c.id)
            )
        ]
        price_rows = [
            tuple(row)
            for row in connection.execute(
                select(prices)
                .where(prices.c.plan_version_id == "bpv-addon-ip-workspace-202611")
                .order_by(prices.c.id)
            )
        ]
        entitlement_rows = [
            tuple(row)
            for row in connection.execute(
                select(entitlements)
                .where(entitlements.c.plan_version_id == "bpv-addon-ip-workspace-202611")
                .order_by(entitlements.c.entitlement_key)
            )
        ]
    return plan_rows, price_rows, entitlement_rows


def _replay_upgrade(engine) -> None:
    import importlib.util

    spec = importlib.util.spec_from_file_location("ip_workspace_addon_20261122", MIGRATION)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    with engine.connect() as connection:
        context = MigrationContext.configure(connection)
        with context.begin_transaction(), Operations.context(context):
            module.upgrade()


@pytest.mark.parametrize("kind", KINDS)
def test_migration_up_is_exact_and_idempotent_and_down_refuses(
    kind, tmp_path, monkeypatch
) -> None:
    with fresh_engine(kind, tmp_path) as engine:
        config = migration_config(engine, monkeypatch)
        command.upgrade(config, PARENT)
        assert _catalog_rows(engine) == ([], [], [])

        command.upgrade(config, HEAD)
        require_revision(engine, HEAD)
        rows = _catalog_rows(engine)
        assert rows == (
            [
                (
                    "bpv-addon-ip-workspace-202611",
                    ADD_ON,
                    "2026.11.v1",
                    "add_on",
                    "IP workspace",
                    "active",
                    True,
                    False,
                    {"eligible_segments": ["firm", "gc"]},
                )
            ],
            [
                (
                    "bpp-addon-ip-workspace-month-202611",
                    "bpv-addon-ip-workspace-202611",
                    "INR",
                    999900,
                    "month",
                    "exclusive",
                    1800,
                    "2026.11.v1:addon_ip_workspace:month",
                ),
                (
                    "bpp-addon-ip-workspace-year-202611",
                    "bpv-addon-ip-workspace-202611",
                    "INR",
                    9999000,
                    "year",
                    "exclusive",
                    1800,
                    "2026.11.v1:addon_ip_workspace:year",
                ),
            ],
            [("bpv-addon-ip-workspace-202611", key, "boolean", True) for key in IP_KEYS],
        )

        # A replay on a database that already has the add-on is a no-op.
        _replay_upgrade(engine)
        assert _catalog_rows(engine) == rows

        with pytest.raises(RuntimeError) as refused:
            command.downgrade(config, PARENT)
        assert str(refused.value) == REFUSAL
        assert _catalog_rows(engine) == rows
        require_revision(engine, HEAD)
