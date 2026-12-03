"""Canonical IP capability and rollout-feature definitions.

Authorization remains in ``capability_catalog.CAPABILITY_ROLES``. This module
adds the independent entitlement and rollout dimensions used by IP readiness;
it does not turn frontend visibility or a feature flag into authorization.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Literal

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from caseops_api.core.settings import Settings, get_settings
from caseops_api.services.session_context import SessionContext


@dataclass(frozen=True, slots=True)
class IPFeatureDefinition:
    feature_id: str
    required_capabilities: frozenset[str]
    entitlement_key: str
    rollout_flag: str
    rollout_expiry: str
    rollout_owner: str
    automated: bool
    manual_fallback_feature_id: str | None = None


IPFeatureReason = Literal[
    "available",
    "unknown_feature",
    "missing_capability",
    "missing_entitlement",
    "rollout_disabled",
    "rollout_expired",
]


@dataclass(frozen=True, slots=True)
class IPFeatureDecision:
    feature_id: str
    available: bool
    reason: IPFeatureReason
    owner: str
    required_capabilities: tuple[str, ...]
    missing_capabilities: tuple[str, ...]
    entitlement_key: str | None
    entitled: bool
    rollout_flag: str | None
    rollout_enabled: bool
    rollout_expires_at: datetime | None
    manual_fallback_feature_id: str | None
    # Every failing gate in evaluation order. ``reason`` stays the first one for
    # compatibility; a plan refusal must not hide a platform rollout pause.
    blocked_reasons: tuple[IPFeatureReason, ...] = ()


IP_FEATURES: tuple[IPFeatureDefinition, ...] = (
    IPFeatureDefinition(
        feature_id="workspace_core",
        required_capabilities=frozenset({"ip:read"}),
        entitlement_key="ip_workspace",
        rollout_flag="ip_workspace_enabled",
        rollout_expiry="ip_workspace_rollout_expires_at",
        rollout_owner="product-ip",
        automated=False,
    ),
    IPFeatureDefinition(
        feature_id="manual_docketing",
        required_capabilities=frozenset({"ip:write"}),
        entitlement_key="ip_workspace",
        rollout_flag="ip_workspace_enabled",
        rollout_expiry="ip_workspace_rollout_expires_at",
        rollout_owner="product-ip",
        automated=False,
    ),
    IPFeatureDefinition(
        feature_id="registry_sync",
        required_capabilities=frozenset({"ip:registry_sync"}),
        entitlement_key="ip_registry_sync",
        rollout_flag="ip_registry_sync_enabled",
        rollout_expiry="ip_registry_sync_rollout_expires_at",
        rollout_owner="integrations",
        automated=True,
        manual_fallback_feature_id="manual_docketing",
    ),
    IPFeatureDefinition(
        feature_id="deadline_automation",
        required_capabilities=frozenset({"ip:approve"}),
        entitlement_key="ip_deadline_automation",
        rollout_flag="ip_deadline_automation_enabled",
        rollout_expiry="ip_deadline_automation_rollout_expires_at",
        rollout_owner="legal-rules",
        automated=True,
        manual_fallback_feature_id="manual_docketing",
    ),
    IPFeatureDefinition(
        feature_id="notification_automation",
        required_capabilities=frozenset({"ip:approve"}),
        entitlement_key="ip_notification_automation",
        rollout_flag="ip_notification_automation_enabled",
        rollout_expiry="ip_notification_automation_rollout_expires_at",
        rollout_owner="notifications",
        automated=True,
        manual_fallback_feature_id="manual_docketing",
    ),
    IPFeatureDefinition(
        feature_id="filing_prepare",
        required_capabilities=frozenset({"ip:filing_prepare"}),
        entitlement_key="ip_filing_operations",
        rollout_flag="ip_filing_operations_enabled",
        rollout_expiry="ip_filing_operations_rollout_expires_at",
        rollout_owner="product-ip",
        automated=False,
    ),
    IPFeatureDefinition(
        feature_id="filing_confirm",
        required_capabilities=frozenset({"ip:filing_confirm"}),
        entitlement_key="ip_filing_operations",
        rollout_flag="ip_filing_operations_enabled",
        rollout_expiry="ip_filing_operations_rollout_expires_at",
        rollout_owner="product-ip",
        automated=False,
    ),
    IPFeatureDefinition(
        feature_id="watch_operations",
        required_capabilities=frozenset({"ip:watch_manage"}),
        entitlement_key="ip_watch",
        rollout_flag="ip_watch_enabled",
        rollout_expiry="ip_watch_rollout_expires_at",
        rollout_owner="product-ip",
        automated=True,
        manual_fallback_feature_id="manual_docketing",
    ),
    IPFeatureDefinition(
        feature_id="cost_operations",
        required_capabilities=frozenset({"ip:fees_view"}),
        entitlement_key="ip_costs",
        rollout_flag="ip_costs_enabled",
        rollout_expiry="ip_costs_rollout_expires_at",
        rollout_owner="billing",
        automated=False,
    ),
    IPFeatureDefinition(
        feature_id="rule_governance",
        required_capabilities=frozenset({"ip:rules_propose"}),
        entitlement_key="ip_rule_governance",
        rollout_flag="ip_rule_governance_enabled",
        rollout_expiry="ip_rule_governance_rollout_expires_at",
        rollout_owner="legal-rules",
        automated=False,
    ),
    IPFeatureDefinition(
        feature_id="taxonomy_admin",
        required_capabilities=frozenset({"ip:taxonomy_admin"}),
        entitlement_key="ip_workspace",
        rollout_flag="ip_workspace_enabled",
        rollout_expiry="ip_workspace_rollout_expires_at",
        rollout_owner="product-ip",
        automated=False,
    ),
)

IP_FEATURE_BY_ID = {feature.feature_id: feature for feature in IP_FEATURES}

LEGACY_IP_CAPABILITY_ALIASES: dict[str, str] = {
    "ip:view": "ip:read",
    "ip:review": "ip:approve",
    "ip:finance": "ip:fees_view",
}

# Owner decision 2026-12-03: every CaseOps plan includes the IP module, so every
# IP entitlement key is held by every company, whatever its plan or subscription
# status (an expired trial or a company with no subscription included). This
# supersedes the 2026-11-22 paid ``addon_ip_workspace`` decision. Capability,
# rollout flags, tenant workspace setup and record access are unchanged.
IP_ENTITLEMENT_KEYS: tuple[str, ...] = tuple(
    sorted({feature.entitlement_key for feature in IP_FEATURES})
)


def included_ip_entitlements() -> dict[str, bool]:
    """The IP entitlements every company holds: every IP key, enabled.

    The IP gates read this instead of the company's billing subscription. It is
    deliberately not merged into billing entitlement resolution: the Workspace
    Assistant's private retrieval (``private_retrieval_activation``) keeps its
    own explicit ``ip_workspace`` billing grant, so including IP in every plan
    starts no private-index builds and no new AI or embedding spend.
    """

    return {key: True for key in IP_ENTITLEMENT_KEYS}


def _entitlement_enabled(value: Any) -> bool:
    """Interpret billing entitlement values without truthy-string surprises."""

    if value is True:
        return True
    if isinstance(value, str):
        return value.strip().lower() in {"enabled", "included", "ready", "true"}
    if isinstance(value, Mapping):
        return value.get("enabled") is True
    return False


def evaluate_ip_feature(
    feature_id: str,
    *,
    granted_capabilities: set[str] | frozenset[str],
    entitlements: Mapping[str, Any],
    settings: Settings,
    now: datetime | None = None,
) -> IPFeatureDecision:
    """Evaluate authorization, billing, and rollout as independent gates.

    This pure contract is shared by later route and UI readiness slices. It is
    deliberately fail-closed for unknown features, absent entitlements, flags,
    and expired pilot windows. Callers must still enforce authorization on the
    server for each operation; this decision is not a frontend permission.
    """

    feature = IP_FEATURE_BY_ID.get(feature_id)
    if feature is None:
        return IPFeatureDecision(
            feature_id=feature_id,
            available=False,
            reason="unknown_feature",
            owner="capability-catalogue",
            required_capabilities=(),
            missing_capabilities=(),
            entitlement_key=None,
            entitled=False,
            rollout_flag=None,
            rollout_enabled=False,
            rollout_expires_at=None,
            manual_fallback_feature_id=None,
            blocked_reasons=("unknown_feature",),
        )

    required = tuple(sorted(feature.required_capabilities))
    missing = tuple(sorted(feature.required_capabilities - granted_capabilities))
    entitled = _entitlement_enabled(entitlements.get(feature.entitlement_key))
    rollout_enabled = getattr(settings, feature.rollout_flag) is True
    rollout_expires_at = getattr(settings, feature.rollout_expiry)
    current = now or datetime.now(UTC)
    if current.tzinfo is None:
        current = current.replace(tzinfo=UTC)
    expiry = rollout_expires_at
    if expiry is not None and expiry.tzinfo is None:
        expiry = expiry.replace(tzinfo=UTC)
    expired = expiry is not None and current >= expiry

    gates: tuple[tuple[bool, IPFeatureReason], ...] = (
        (bool(missing), "missing_capability"),
        (not entitled, "missing_entitlement"),
        (not rollout_enabled, "rollout_disabled"),
        (expired, "rollout_expired"),
    )
    blocked_reasons = tuple(name for failed, name in gates if failed)
    reason: IPFeatureReason = blocked_reasons[0] if blocked_reasons else "available"

    return IPFeatureDecision(
        feature_id=feature.feature_id,
        available=reason == "available",
        reason=reason,
        owner=feature.rollout_owner,
        required_capabilities=required,
        missing_capabilities=missing,
        entitlement_key=feature.entitlement_key,
        entitled=entitled,
        rollout_flag=feature.rollout_flag,
        rollout_enabled=rollout_enabled,
        rollout_expires_at=expiry,
        manual_fallback_feature_id=feature.manual_fallback_feature_id,
        blocked_reasons=blocked_reasons,
    )


def assert_ip_rollout_enabled(
    feature_id: str,
    *,
    settings: Settings | None = None,
    now: datetime | None = None,
) -> None:
    """Fail closed at a WRITER when a feature's kill switch is off.

    RES-08 requires independent server-side kill switches. Until this existed,
    every flag except ``ip_rule_governance_enabled`` was declared here as
    ``rollout_flag`` metadata and enforced nowhere: ``evaluate_ip_feature`` had a
    single caller, the readiness projection that feeds the UI. An operator
    setting ``ip_registry_sync_enabled=false`` would have been told the feature
    was off by the very surface that kept running it. ARCH-OPS-12 is explicit
    that frontend visibility is never authorization.

    This checks the ROLLOUT gate alone. Capability and entitlement are separate
    concerns with their own failure codes, and a kill switch that also depended
    on the caller's permissions would not be a kill switch. Being a plain
    function rather than a route dependency means non-HTTP callers - jobs,
    consumers, backfills - are fenced too, which is the same reason
    ``_assert_rule_governance_mutation_enabled`` lives inside its service.
    """

    feature = IP_FEATURE_BY_ID.get(feature_id)
    if feature is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "ip_feature_unknown",
                "reason": "unknown_feature",
                "detail": f"{feature_id} is not a registered IP feature.",
            },
        )

    active_settings = settings or get_settings()
    current = now or datetime.now(UTC)
    if current.tzinfo is None:
        current = current.replace(tzinfo=UTC)
    expires_at = getattr(active_settings, feature.rollout_expiry)
    if expires_at is not None and expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=UTC)

    enabled = getattr(active_settings, feature.rollout_flag) is True
    expired = expires_at is not None and current >= expires_at
    if enabled and not expired:
        return

    raise HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail={
            "code": "ip_feature_disabled",
            "reason": "rollout_expired" if enabled else "rollout_disabled",
            "feature_id": feature.feature_id,
            "rollout_flag": feature.rollout_flag,
            "rollout_owner": feature.rollout_owner,
            # Naming the fallback is the difference between an outage and a
            # degraded mode the user can still work in.
            "manual_fallback_feature_id": feature.manual_fallback_feature_id,
            "detail": (
                f"{feature.feature_id} is disabled by its server-side rollout "
                f"control. Existing records remain readable."
            ),
        },
    )


def ip_feature_entitled(session: Session, *, company_id: str, feature_id: str) -> bool:
    """The company-entitlement gate alone, shared by writers and read projections.

    Every company holds every IP entitlement (``included_ip_entitlements``), so
    this no longer reads billing state; ``session`` and ``company_id`` stay in
    the signature because the gate's position in each writer is part of its
    contract.
    """

    feature = IP_FEATURE_BY_ID[feature_id]
    return _entitlement_enabled(included_ip_entitlements().get(feature.entitlement_key))


def assert_ip_feature_entitled(
    session: Session,
    *,
    context: SessionContext,
    feature_id: str,
) -> None:
    """Enforce one IP feature's company entitlement at a writer boundary.

    For writers that must apply the rollout gate first, before any database
    access, and then enforce capability on a locked membership row. The refusal
    has the same typed shape as ``assert_ip_feature_available``.
    """

    feature = IP_FEATURE_BY_ID[feature_id]
    if ip_feature_entitled(session, company_id=context.company.id, feature_id=feature_id):
        return
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail={
            "code": "ip_feature_unavailable",
            "feature_id": feature.feature_id,
            "reason": "missing_entitlement",
            "missing_capabilities": [],
            "entitlement_key": feature.entitlement_key,
            "rollout_flag": feature.rollout_flag,
            "rollout_owner": feature.rollout_owner,
            "detail": (
                f"This workspace's plan does not include {feature.entitlement_key}. "
                "Existing records remain readable."
            ),
        },
    )


def assert_ip_feature_available(
    session: Session,
    *,
    context: SessionContext,
    feature_id: str,
    settings: Settings | None = None,
    now: datetime | None = None,
) -> IPFeatureDecision:
    """Enforce capability, entitlement, and rollout at an IP writer boundary."""

    from caseops_api.services.capabilities import resolve_membership_capabilities

    decision = evaluate_ip_feature(
        feature_id,
        granted_capabilities=resolve_membership_capabilities(session, context.membership),
        entitlements=included_ip_entitlements(),
        settings=settings or get_settings(),
        now=now,
    )
    if decision.available:
        return decision
    response_status = (
        status.HTTP_503_SERVICE_UNAVAILABLE
        if decision.reason in {"unknown_feature", "rollout_disabled", "rollout_expired"}
        else status.HTTP_403_FORBIDDEN
    )
    raise HTTPException(
        status_code=response_status,
        detail={
            "code": "ip_feature_unavailable",
            "feature_id": feature_id,
            "reason": decision.reason,
            "missing_capabilities": list(decision.missing_capabilities),
            "entitlement_key": decision.entitlement_key,
            "rollout_flag": decision.rollout_flag,
            "rollout_owner": decision.owner,
        },
    )


def ip_workspace_readiness(
    session: Session,
    *,
    context: SessionContext,
    settings: Settings,
    now: datetime | None = None,
) -> tuple[IPFeatureDecision, ...]:
    """Return tenant/member-specific readiness without reading billing state."""

    from caseops_api.services.capabilities import resolve_membership_capabilities

    capabilities = resolve_membership_capabilities(session, context.membership)
    entitlements = included_ip_entitlements()
    return tuple(
        evaluate_ip_feature(
            feature.feature_id,
            granted_capabilities=capabilities,
            entitlements=entitlements,
            settings=settings,
            now=now,
        )
        for feature in IP_FEATURES
    )
