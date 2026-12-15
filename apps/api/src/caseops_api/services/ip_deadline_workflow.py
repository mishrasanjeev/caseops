"""Authenticated IPLF-023B rule, calendar, and legal-deadline workflow.

Legal calculations and their immutable evidence live in ``ip_deadlines``.
Operational work is delegated atomically to the existing ``matter_deadlines``
writer.  External delivery remains disabled; reminder policies create durable
in-app intents only.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from hashlib import sha256
from zoneinfo import ZoneInfo

from fastapi import HTTPException, status
from pydantic import ValidationError
from sqlalchemy import func, select
from sqlalchemy.exc import DBAPIError, IntegrityError
from sqlalchemy.orm import Session, joinedload

from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    CompanyIpRulePolicy,
    CompanyMembership,
    IpDeadline,
    IpDeadlineCoverage,
    IpDocketEvent,
    IpDocketRecord,
    IpProceeding,
    IpResponsibilityAssignment,
    IpRuleSet,
    IpRuleVersion,
    LegalWorkingCalendar,
    LegalWorkingCalendarVersion,
    Matter,
    MatterDeadline,
    NotificationDeliveryIntent,
    User,
)
from caseops_api.schemas.ip_deadlines import (
    SOURCE_HASH_PATTERN,
    IpCompanyRulePolicyRecord,
    IpCompanyRuleSelectionRequest,
    IpDeadlineCalculationRequest,
    IpDeadlineCompleteRequest,
    IpDeadlineConfirmRequest,
    IpDeadlineDependencyNode,
    IpDeadlineDependencyResponse,
    IpDeadlineExceptionRecord,
    IpDeadlineGovernanceProjection,
    IpDeadlineImpactResponse,
    IpDeadlineOverrideRequest,
    IpDeadlineProposalRequest,
    IpDeadlineRecalculateRequest,
    IpDeadlineRecord,
    IpDeadlineRuleDefinition,
    IpDeadlineWorkspaceResponse,
    IpGovernanceActionDecision,
    IpNotificationPlanEntry,
    IpNotificationPreviewRequest,
    IpNotificationPreviewResponse,
    IpNotificationStatusEntry,
    IpNotificationStatusResponse,
    IpResponsibilityInput,
    IpRuleActivationRequest,
    IpRuleImpactResponse,
    IpRuleTransitionRequest,
    IpRuleVersionProposalRequest,
    IpRuleVersionRecord,
    LegalCalendarActivationRequest,
    LegalCalendarSnapshot,
    LegalCalendarVersionProposalRequest,
    LegalCalendarVersionRecord,
    LegalCalendarWithdrawalRequest,
    ResponsibilityEvidence,
)
from caseops_api.schemas.matters import MatterDeadlineUpdateRequest
from caseops_api.services.assignment_memberships import (
    lock_company_memberships_for_assignment,
    require_locked_membership_capability,
)
from caseops_api.services.audit import record_from_context
from caseops_api.services.capabilities import membership_has_capability
from caseops_api.services.deadlines import create_deadline, update_deadline
from caseops_api.services.ip_capability_catalog import (
    IP_FEATURE_BY_ID,
    assert_ip_feature_entitled,
    ip_feature_entitled,
)
from caseops_api.services.ip_coverage_projection import (
    cutover_ip_coverage_projection,
    tombstone_matter_deadline_calendar_projections,
)
from caseops_api.services.ip_deadlines import (
    assert_critical_deadline_coverage,
    assert_distinct_deadline_coverage,
    assert_rule_can_activate,
    calculate_ip_deadline,
    operational_projection_reference,
)
from caseops_api.services.ip_operations import _docket_or_404
from caseops_api.services.matter_access import (
    can_access,
    can_stably_access_ip_docket,
)
from caseops_api.services.notification_delivery import (
    _recipient_context,
    cancel_pending_notification_intents,
    enqueue_notification_delivery_intent,
)
from caseops_api.services.session_context import SessionContext
from caseops_api.services.tenant_time import company_today


def _now() -> datetime:
    return datetime.now(UTC)


_RULE_GOVERNANCE = IP_FEATURE_BY_ID["rule_governance"]


def _assert_rule_governance_mutation_enabled() -> None:
    """Quiesce rule-governance ownership before authoritative state access.

    IPLF-027 A0 uses the existing default-off rollout control as a deployment
    drain fence.  Keeping this guard inside the canonical service (and as the
    first executable statement of each writer) also protects non-HTTP callers.
    Existing deadline operations and read-only impact/workspace/readiness paths
    deliberately remain available while governance ownership is quiesced.

    A1 extends the fence with the configured rollout expiry. Both rollout gates
    read settings only, so the fence still precedes every database access.
    """

    reasons = _rule_governance_rollout_reasons()
    if "rollout_disabled" in reasons:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "ip_rule_governance_quiesced",
                "reason": "rollout_disabled",
                "rollout_flag": "ip_rule_governance_enabled",
                "detail": (
                    "IP rule-governance mutations are temporarily unavailable "
                    "during the controlled ownership rollout drain."
                ),
            },
        )
    if "rollout_expired" in reasons:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "ip_rule_governance_quiesced",
                "reason": "rollout_expired",
                "rollout_flag": "ip_rule_governance_enabled",
                "rollout_expiry": _RULE_GOVERNANCE.rollout_expiry,
                "detail": (
                    "IP rule-governance mutations are unavailable because the "
                    "controlled rollout window has expired."
                ),
            },
        )


def _rule_governance_rollout_reasons() -> list[str]:
    """Every failing platform rollout gate, from settings alone (no database).

    The writer fence raises on the first; the read projection reports all, so
    the two can never disagree about whether a rule writer is open.
    """

    settings = get_settings()
    reasons: list[str] = []
    if getattr(settings, _RULE_GOVERNANCE.rollout_flag) is not True:
        reasons.append("rollout_disabled")
    expires_at = getattr(settings, _RULE_GOVERNANCE.rollout_expiry)
    if expires_at is not None:
        if expires_at.tzinfo is None:
            expires_at = expires_at.replace(tzinfo=UTC)
        if _now() >= expires_at:
            reasons.append("rollout_expired")
    return reasons


def _assert_rule_governance_entitled(session: Session, *, context: SessionContext) -> None:
    """Require the company's ``ip_rule_governance`` entitlement.

    Runs after the rollout fence (for rule writers) and before any governance
    read, lock, mutation, or audit. Capability is then enforced on the fenced
    membership row by ``_lock_governance_memberships``.
    """

    assert_ip_feature_entitled(
        session,
        context=context,
        feature_id=_RULE_GOVERNANCE.feature_id,
    )


def _assert_rule_governance_writer_allowed(
    session: Session,
    *,
    context: SessionContext,
) -> None:
    """The single server-side decision for every rule-governance writer.

    Order is part of the contract: rollout flag and expiry (settings only, no
    database access), then the company entitlement, then - in the caller - the
    locked actor capability. Working-calendar writers are outside the A0
    ownership drain and call ``_assert_rule_governance_entitled`` alone.
    """

    _assert_rule_governance_mutation_enabled()
    _assert_rule_governance_entitled(session, context=context)


def _actor_label(context: SessionContext) -> str:
    return context.user.full_name or context.user.email


def _membership(
    session: Session,
    *,
    context: SessionContext,
    membership_id: str,
) -> CompanyMembership:
    row = session.scalar(
        select(CompanyMembership)
        .options(joinedload(CompanyMembership.user))
        .where(
            CompanyMembership.id == membership_id,
            CompanyMembership.company_id == context.company.id,
            CompanyMembership.is_active.is_(True),
        )
    )
    if row is None or not row.user.is_active:
        raise HTTPException(status_code=400, detail="Active company membership not found.")
    return row


def _lock_responsibility_memberships(
    session: Session,
    *,
    context: SessionContext,
    responsibilities: list[IpResponsibilityInput],
    required_capability: str,
) -> None:
    """Fence every responsibility assignee before deadline/docket locks."""

    membership_ids = {
        context.membership.id,
        *(item.membership_id for item in responsibilities),
    }
    memberships = lock_company_memberships_for_assignment(
        session,
        company_id=context.company.id,
        membership_ids=membership_ids,
    )
    if set(memberships) != membership_ids or any(
        not membership.is_active or not membership.user.is_active
        for membership in memberships.values()
    ):
        raise HTTPException(status_code=400, detail="Active company membership not found.")
    require_locked_membership_capability(
        session,
        memberships[context.membership.id],
        required_capability,
    )


def _reviewer_unqualified() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail={
            "code": "ip_rule_reviewer_unqualified",
            "field": "reviewer_membership_id",
            "required_capability": "ip:rules_activate",
            "detail": (
                "The fixture reviewer must be another active member of this "
                "workspace who can activate legal rules."
            ),
        },
    )


def _lock_governance_memberships(
    session: Session,
    *,
    context: SessionContext,
    required_capability: str,
    participant_ids: set[str | None] | None = None,
    reviewer_membership_id: str | None = None,
    extra_lock_ids: set[str] | None = None,
) -> tuple[SessionContext, dict[str, CompanyMembership]]:
    """Fence the governance actor and any resulting evidence principals.

    A named fixture reviewer is fenced in the same stable lock order and must
    be an active same-company membership that itself holds
    ``ip:rules_activate``; anything else is one typed refusal, so a reviewer id
    from another workspace is indistinguishable from an unqualified one.
    """

    def usable(membership: CompanyMembership | None) -> bool:
        return (
            membership is not None
            and membership.is_active
            and membership.user.is_active
        )

    required_ids = {
        membership_id
        for membership_id in (participant_ids or set()) | {context.membership.id}
        if membership_id
    }
    membership_ids = (
        required_ids
        | ({reviewer_membership_id} if reviewer_membership_id else set())
        # Locked in the same ordered batch but not required to be usable:
        # a rule transition fences the members it will alert (see
        # ``transition_rule_version``).
        | (extra_lock_ids or set())
    )
    memberships = lock_company_memberships_for_assignment(
        session,
        company_id=context.company.id,
        membership_ids=membership_ids,
    )
    if not required_ids <= set(memberships) or any(
        not usable(memberships.get(membership_id)) for membership_id in required_ids
    ):
        raise HTTPException(status_code=400, detail="Active company membership not found.")
    actor = require_locked_membership_capability(
        session,
        memberships[context.membership.id],
        required_capability,
    )
    if reviewer_membership_id is not None:
        reviewer = memberships.get(reviewer_membership_id)
        if reviewer is None or not usable(reviewer):
            raise _reviewer_unqualified()
        try:
            require_locked_membership_capability(session, reviewer, "ip:rules_activate")
        except HTTPException as exc:
            if exc.status_code != status.HTTP_403_FORBIDDEN:
                raise
            raise _reviewer_unqualified() from exc
    return (
        SessionContext(
            company=context.company,
            membership=actor,
            user=actor.user,
        ),
        memberships,
    )


def owned_rule_version(
    session: Session,
    *,
    company_id: str,
    rule_version_id: str,
) -> tuple[IpRuleVersion, IpRuleSet] | None:
    """Load a rule version only through its company-owned rule set.

    A version of another company's rule set - or of a legacy rule set whose
    owner was never backfilled - is reported exactly like a missing id, so no
    caller can learn that another tenant's rule exists or what it governs.
    """

    row = session.execute(
        select(IpRuleVersion, IpRuleSet)
        .join(IpRuleSet, IpRuleSet.id == IpRuleVersion.rule_set_id)
        .where(
            IpRuleVersion.id == rule_version_id,
            IpRuleSet.company_id == company_id,
        )
    ).one_or_none()
    if row is None:
        return None
    return row[0], row[1]


def _share_lock_rule_version(
    session: Session,
    *,
    company_id: str,
    rule_version_id: str,
) -> tuple[IpRuleVersion, IpRuleSet] | None:
    """Read a company-owned rule version under a share lock, for deadline writers.

    An emergency disable or retirement holds this row ``FOR UPDATE`` while it
    flips the status, suspends auto-confirmation and alerts owners. A deadline
    writer that calculates, recalculates or confirms from the version holds
    ``FOR SHARE`` until it commits, so the two serialize: either the deadline
    commits first and the transition sees (and alerts on) it, or the
    transition commits first and the writer re-reads a non-active status and
    refuses. Rule-governance writers never lock Matter, docket or deadline
    rows, and a transition fences every membership it will reference before
    it takes the rule locks (or takes a late one with NOWAIT), so taking this
    lock after the membership, Matter and docket locks cannot form a cycle.
    """

    row = session.execute(
        select(IpRuleVersion, IpRuleSet)
        .join(IpRuleSet, IpRuleSet.id == IpRuleVersion.rule_set_id)
        .where(
            IpRuleVersion.id == rule_version_id,
            IpRuleSet.company_id == company_id,
        )
        .with_for_update(read=True, of=IpRuleVersion)
        .execution_options(populate_existing=True)
    ).one_or_none()
    if row is None:
        return None
    return row[0], row[1]


def _lock_owned_rule_version(
    session: Session,
    *,
    context: SessionContext,
    rule_version_id: str,
) -> tuple[IpRuleVersion, IpRuleSet]:
    """Lock rule set then version: the governance serialization point.

    Every rule-governance writer takes the owning rule-set row lock before it
    reads sibling versions or the company policy. Overlap checks, sibling
    retirement, emergency disable and policy selection for one rule set
    therefore run one at a time, so effective ranges cannot be activated into
    an overlap by two concurrent requests.
    """

    rule_set_id = session.scalar(
        select(IpRuleVersion.rule_set_id)
        .join(IpRuleSet, IpRuleSet.id == IpRuleVersion.rule_set_id)
        .where(
            IpRuleVersion.id == rule_version_id,
            IpRuleSet.company_id == context.company.id,
        )
    )
    if rule_set_id is None:
        raise HTTPException(status_code=404, detail="Rule version not found.")
    rule_set = session.scalar(
        select(IpRuleSet)
        .where(IpRuleSet.id == rule_set_id, IpRuleSet.company_id == context.company.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    row = session.scalar(
        select(IpRuleVersion)
        .where(IpRuleVersion.id == rule_version_id, IpRuleVersion.rule_set_id == rule_set_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if rule_set is None or row is None:
        raise HTTPException(status_code=404, detail="Rule version not found.")
    return row, rule_set


# Governance action -> (capability the writer requires, behind the rollout fence).
# Working calendars are entitlement gated but outside the A0 rollout drain.
_GOVERNANCE_ACTIONS: dict[str, tuple[str, bool]] = {
    "calendar_proposal": ("ip:rules_propose", False),
    "calendar_activation": ("ip:rules_activate", False),
    "rule_proposal": ("ip:rules_propose", True),
    "rule_activation": ("ip:rules_activate", True),
}


def _member_holds_capability(
    session: Session,
    membership: CompanyMembership,
    capability: str,
) -> bool:
    """The predicate ``require_locked_membership_capability`` enforces, unlocked."""

    return bool(
        membership.is_active
        and membership.user.is_active
        and membership_has_capability(session, membership, capability)
    )


@dataclass(frozen=True)
class _GovernanceViewer:
    """What the current viewer may do in rule governance, computed once per read.

    Built from the same gate functions the writers enforce: rollout reasons
    from ``_rule_governance_rollout_reasons``, the company entitlement from
    ``ip_feature_entitled`` and capabilities from the locked-capability
    predicate. Reviewer and proposer facts come from this company only.
    """

    membership_id: str
    actions: dict[str, IpGovernanceActionDecision]
    can_activate_rules: bool
    # Active members holding ip:rules_activate, other than the viewer. Only
    # resolved when the viewer itself can activate rules.
    reviewer_ids: frozenset[str]
    usable_proposer_ids: frozenset[str]
    # Every active member holding ip:rules_activate, the viewer included. Only
    # counted, never returned: it decides ``no_other_approver``.
    approver_ids: frozenset[str] = frozenset()
    # This company's active working calendar versions, as fixture snapshots.
    # A deadline rule's fixtures prove it only on one of these.
    active_calendars: dict[str, tuple[str, tuple]] | None = None

    def projection(self) -> IpDeadlineGovernanceProjection:
        return IpDeadlineGovernanceProjection(**self.actions)


def _governance_viewer(
    session: Session,
    *,
    context: SessionContext,
    proposer_ids: set[str] | None = None,
) -> _GovernanceViewer:
    rollout = _rule_governance_rollout_reasons()
    entitled = ip_feature_entitled(
        session,
        company_id=context.company.id,
        feature_id=_RULE_GOVERNANCE.feature_id,
    )
    viewer = context.membership
    actions: dict[str, IpGovernanceActionDecision] = {}
    held: dict[str, bool] = {}
    for name, (capability, fenced) in _GOVERNANCE_ACTIONS.items():
        if capability not in held:
            held[capability] = _member_holds_capability(session, viewer, capability)
        reasons = [
            *(rollout if fenced else []),
            *([] if entitled else ["missing_entitlement"]),
            *([] if held[capability] else ["missing_capability"]),
        ]
        actions[name] = IpGovernanceActionDecision(
            available=not reasons,
            code=reasons[0] if reasons else "available",
            reasons=reasons,
            required_capability=capability,
            entitlement_key=_RULE_GOVERNANCE.entitlement_key,
            rollout_flag=_RULE_GOVERNANCE.rollout_flag if fenced else None,
        )
    can_activate_rules = held["ip:rules_activate"]
    members = session.scalars(
        select(CompanyMembership)
        .options(joinedload(CompanyMembership.user))
        .where(
            CompanyMembership.company_id == context.company.id,
            CompanyMembership.is_active.is_(True),
        )
        .order_by(CompanyMembership.id)
    ).unique()
    approver_ids = frozenset(
        member.id
        for member in members
        if _member_holds_capability(session, member, "ip:rules_activate")
    )
    reviewer_ids: frozenset[str] = (
        approver_ids - {viewer.id} if can_activate_rules else frozenset()
    )
    usable: frozenset[str] = frozenset()
    if proposer_ids:
        usable = frozenset(
            session.scalars(
                select(CompanyMembership.id)
                .join(User, User.id == CompanyMembership.user_id)
                .where(
                    CompanyMembership.company_id == context.company.id,
                    CompanyMembership.id.in_(sorted(proposer_ids)),
                    CompanyMembership.is_active.is_(True),
                    User.is_active.is_(True),
                )
            ).all()
        )
    return _GovernanceViewer(
        membership_id=viewer.id,
        actions=actions,
        can_activate_rules=can_activate_rules,
        reviewer_ids=reviewer_ids,
        usable_proposer_ids=usable,
        approver_ids=approver_ids,
        active_calendars=_active_calendar_snapshots(session, company_id=context.company.id),
    )


def _calendar_snapshot_key(
    *,
    timezone: str,
    weekend_days: list,
    holidays: list,
    exceptional_working_days: list,
    source_reference: str,
    source_hash: str,
) -> tuple:
    return (
        timezone,
        tuple(sorted(int(day) for day in weekend_days)),
        tuple(sorted(str(day) for day in holidays)),
        tuple(sorted(str(day) for day in exceptional_working_days)),
        source_reference,
        (source_hash or "").lower(),
    )


def _active_calendar_snapshots(
    session: Session,
    *,
    company_id: str,
    calendar_version_ids: set[str] | None = None,
    share_lock: bool = False,
) -> dict[str, tuple[str, tuple]]:
    """Active working calendar versions of one company, keyed by version id,
    as ``(calendar jurisdiction, snapshot key)``.

    The same predicate ``propose_deadline`` uses for its calendar: company
    owned and ``active``. ``share_lock`` holds them active until the caller
    commits, so a concurrent supersession either sees this write or refuses it.
    """

    statement = (
        select(LegalWorkingCalendarVersion, LegalWorkingCalendar.jurisdiction)
        .join(
            LegalWorkingCalendar,
            (LegalWorkingCalendar.id == LegalWorkingCalendarVersion.calendar_id)
            & (LegalWorkingCalendar.company_id == LegalWorkingCalendarVersion.company_id),
        )
        .where(
            LegalWorkingCalendarVersion.company_id == company_id,
            LegalWorkingCalendarVersion.status == "active",
        )
    )
    if calendar_version_ids is not None:
        if not calendar_version_ids:
            return {}
        statement = statement.where(
            LegalWorkingCalendarVersion.id.in_(sorted(calendar_version_ids))
        )
    if share_lock:
        statement = statement.with_for_update(read=True, of=LegalWorkingCalendarVersion)
    return {
        row.id: (
            _normal_jurisdiction(jurisdiction),
            _calendar_snapshot_key(
                timezone=row.timezone,
                weekend_days=list(row.weekend_days_json or []),
                holidays=list(row.holidays_json or []),
                exceptional_working_days=list(row.exceptional_working_days_json or []),
                source_reference=row.source_reference,
                source_hash=row.source_hash,
            ),
        )
        for row, jurisdiction in session.execute(statement)
    }


def _normal_jurisdiction(value: str | None) -> str:
    # Rule sets and calendars store ``strip().upper()``; proceedings store the
    # entered text, so every comparison normalizes both sides the same way.
    return (value or "").strip().upper()


def _fixture_calendar_ids(fixtures: list[dict]) -> set[str]:
    ids: set[str] = set()
    for fixture in fixtures:
        calendar = (fixture.get("calculation") or {}).get("calendar")
        if isinstance(calendar, dict) and calendar.get("calendar_version_id"):
            ids.add(str(calendar["calendar_version_id"]))
    return ids


def _fixture_calendar_issues(
    fixtures: list[dict],
    active_calendars: dict[str, tuple[str, tuple]],
    *,
    jurisdiction: str,
) -> list[tuple[int, str]]:
    """``(fixture index, reason)`` for every deadline fixture whose calendar is
    not an active working calendar of the company (``not_active``), belongs to
    another jurisdiction than the rule (``jurisdiction_mismatch``) or whose
    embedded snapshot differs from that version (``snapshot_mismatch``)."""

    issues: list[tuple[int, str]] = []
    for index, fixture in enumerate(fixtures):
        calculation = fixture.get("calculation")
        if not calculation:
            continue
        calendar = calculation.get("calendar") or {}
        found = active_calendars.get(str(calendar.get("calendar_version_id") or ""))
        if found is None:
            issues.append((index, "not_active"))
            continue
        calendar_jurisdiction, expected = found
        if calendar_jurisdiction != _normal_jurisdiction(jurisdiction):
            issues.append((index, "jurisdiction_mismatch"))
            continue
        try:
            embedded = _calendar_snapshot_key(
                timezone=calendar["timezone"],
                weekend_days=list(calendar.get("weekend_days") or []),
                holidays=list(calendar.get("holidays") or []),
                exceptional_working_days=list(calendar.get("exceptional_working_days") or []),
                source_reference=calendar["source_reference"],
                source_hash=calendar["source_hash"],
            )
        except (KeyError, TypeError, ValueError):
            issues.append((index, "snapshot_mismatch"))
            continue
        if embedded != expected:
            issues.append((index, "snapshot_mismatch"))
    return issues


def _rule_activation_projection(
    viewer: _GovernanceViewer,
    rule_set: IpRuleSet,
    row: IpRuleVersion,
) -> tuple[list[str], list[str]]:
    """Every reason ``activate_rule_version`` would refuse this viewer, and the
    reviewers it would accept. Order: what is inherent to the version, then the
    platform/company/actor gates, then this version's two-person evidence."""

    reasons: list[str] = []
    candidate = row.status == "candidate"
    if not candidate:
        reasons.append("not_candidate")
    if rule_set.rule_kind != "deadline":
        reasons.append("rule_kind_unsupported")
    reasons.extend(viewer.actions["rule_activation"].reasons)
    eligible: list[str] = []
    if candidate:
        proposer = row.proposed_by_membership_id
        if proposer is None or proposer not in viewer.usable_proposer_ids:
            reasons.append("proposer_unavailable")
        if proposer == viewer.membership_id:
            reasons.append("proposer_cannot_self_approve")
        if viewer.can_activate_rules:
            eligible = sorted(viewer.reviewer_ids - {proposer})
            if not eligible:
                reasons.append("no_qualified_reviewer")
        # Activation needs a reviewer and a legal approver, both qualified and
        # neither the proposer; say so to everyone, not only to activators.
        if (
            "no_qualified_reviewer" not in reasons
            and len(viewer.approver_ids - {proposer}) < 2
        ):
            reasons.append("no_other_approver")
        if rule_set.rule_kind == "deadline":
            fixture_ids, passed_ids = _rule_fixture_results(row, rule_set)
            if not fixture_ids or set(fixture_ids) != set(passed_ids):
                reasons.append("fixtures_not_passing")
            issues = {
                reason
                for _, reason in _fixture_calendar_issues(
                    row.fixture_set_json,
                    viewer.active_calendars or {},
                    jurisdiction=rule_set.jurisdiction,
                )
            }
            if issues & {"not_active", "snapshot_mismatch"}:
                reasons.append("fixture_calendar_not_active")
            if "jurisdiction_mismatch" in issues:
                reasons.append("fixture_calendar_jurisdiction_mismatch")
    return reasons, eligible


def _viewer_for_rule(
    session: Session,
    *,
    context: SessionContext,
    row: IpRuleVersion,
) -> _GovernanceViewer:
    proposers = {row.proposed_by_membership_id} if row.proposed_by_membership_id else set()
    return _governance_viewer(session, context=context, proposer_ids=proposers)


def _rule_record(
    rule_set: IpRuleSet,
    row: IpRuleVersion,
    viewer: _GovernanceViewer,
) -> IpRuleVersionRecord:
    reasons, eligible = _rule_activation_projection(viewer, rule_set, row)
    return IpRuleVersionRecord(
        id=row.id,
        rule_set_id=rule_set.id,
        key=rule_set.key,
        rule_kind=rule_set.rule_kind,
        jurisdiction=rule_set.jurisdiction,
        office=rule_set.office,
        right_kind=rule_set.right_kind,
        proceeding_kind=rule_set.proceeding_kind,
        role=rule_set.role,
        stage=rule_set.stage,
        version=row.version,
        status=row.status,
        source_record_id=row.source_record_id,
        source_hash=row.source_hash,
        source_reference=row.source_reference,
        effective_from=row.effective_from,
        effective_until=row.effective_until,
        engine_compatibility=row.engine_compatibility,
        definition=row.definition_json,
        fixtures=row.fixture_set_json,
        proposer_label_snapshot=row.proposer_label_snapshot,
        reviewer_label_snapshot=row.reviewer_label_snapshot,
        legal_approver_label_snapshot=row.legal_approver_label_snapshot,
        fixtures_passed_at=row.fixtures_passed_at,
        activated_at=row.activated_at,
        disabled_at=row.disabled_at,
        created_at=row.created_at,
        proposed_by_membership_id=row.proposed_by_membership_id,
        can_activate=not reasons,
        activation_blocked_reason=reasons[0] if reasons else None,
        activation_blocked_reasons=reasons,
        eligible_reviewer_membership_ids=eligible,
    )


def _calendar_record(
    calendar: LegalWorkingCalendar,
    row: LegalWorkingCalendarVersion,
    viewer: _GovernanceViewer,
) -> LegalCalendarVersionRecord:
    # Mirrors ``activate_calendar_version``: entitlement, actor capability,
    # candidate status, and no self-approval.
    reasons: list[str] = []
    if row.status != "candidate":
        reasons.append("not_candidate")
    reasons.extend(viewer.actions["calendar_activation"].reasons)
    if row.status == "candidate" and row.proposed_by_membership_id == viewer.membership_id:
        reasons.append("proposer_cannot_self_approve")
    if row.status == "candidate" and not viewer.approver_ids - {row.proposed_by_membership_id}:
        reasons.append("no_other_approver")
    return LegalCalendarVersionRecord(
        id=row.id,
        calendar_id=calendar.id,
        key=calendar.key,
        name=calendar.name,
        jurisdiction=calendar.jurisdiction,
        office=calendar.office,
        version=row.version,
        status=row.status,
        timezone=row.timezone,
        weekend_days=list(row.weekend_days_json),
        holidays=list(row.holidays_json),
        exceptional_working_days=list(row.exceptional_working_days_json),
        source_priority=list(row.source_priority_json),
        source_reference=row.source_reference,
        source_hash=row.source_hash,
        effective_from=row.effective_from,
        effective_until=row.effective_until,
        proposer_label_snapshot=row.proposer_label_snapshot,
        approver_label_snapshot=row.approver_label_snapshot,
        approved_at=row.approved_at,
        created_at=row.created_at,
        proposed_by_membership_id=row.proposed_by_membership_id,
        can_activate=not reasons,
        activation_blocked_reason=reasons[0] if reasons else None,
        activation_blocked_reasons=reasons,
        # Mirrors ``withdraw_calendar_version``.
        can_withdraw=(
            row.status == "candidate"
            and row.proposed_by_membership_id == viewer.membership_id
            and viewer.actions["calendar_proposal"].available
        ),
    )


def _responsibility_dict(row: IpResponsibilityAssignment) -> dict:
    return {
        "id": row.id,
        "membership_id": row.membership_id,
        "membership_label_snapshot": row.membership_label_snapshot,
        "role": row.role,
        "effective_from": row.effective_from,
        "effective_until": row.effective_until,
        "accepted_at": row.accepted_at,
        "replacement_source": row.replacement_source,
        "escalation_policy": row.escalation_policy_json,
        "version": row.version,
    }


def _deadline_record(
    session: Session,
    row: IpDeadline,
    *,
    responsibilities: list[IpResponsibilityAssignment] | None = None,
) -> IpDeadlineRecord:
    if responsibilities is None:
        responsibilities = list(
            session.scalars(
                select(IpResponsibilityAssignment)
                .where(IpResponsibilityAssignment.deadline_id == row.id)
                .order_by(IpResponsibilityAssignment.created_at)
            ).all()
        )
    return IpDeadlineRecord(
        id=row.id,
        docket_id=row.docket_id,
        trigger_event_id=row.trigger_event_id,
        rule_version_id=row.rule_version_id,
        calendar_version_id=row.calendar_version_id,
        matter_deadline_id=row.matter_deadline_id,
        supersedes_deadline_id=row.supersedes_deadline_id,
        deadline_kind=row.deadline_kind,
        title=row.title,
        trigger_kind=row.trigger_kind,
        base_date=row.base_date,
        date_precision=row.date_precision,
        certainty=row.certainty,
        result_on=row.result_on,
        calculation_inputs=row.calculation_inputs_json,
        calculation_trace=row.calculation_trace_json,
        explanation=row.explanation,
        rule_citation=row.rule_citation,
        engine_version=row.engine_version,
        source_version=row.source_version,
        is_critical=row.is_critical,
        state=row.state,
        version=row.version,
        confirmed_at=row.confirmed_at,
        override_reason=row.override_reason,
        override_evidence_ref=row.override_evidence_ref,
        completed_evidence_ref=row.completed_evidence_ref,
        created_at=row.created_at,
        updated_at=row.updated_at,
        responsibilities=[_responsibility_dict(item) for item in responsibilities],
    )


def propose_rule_version(
    session: Session,
    *,
    context: SessionContext,
    payload: IpRuleVersionProposalRequest,
) -> IpRuleVersionRecord:
    _assert_rule_governance_writer_allowed(session, context=context)
    context, _memberships = _lock_governance_memberships(
        session,
        context=context,
        required_capability="ip:rules_propose",
    )
    if payload.rule_kind == "deadline":
        _assert_fixture_calendars_active(
            session,
            company_id=context.company.id,
            jurisdiction=payload.jurisdiction,
            fixtures=[item.model_dump(mode="json") for item in payload.fixtures],
        )
    key = payload.key.strip().lower()
    # Keys are unique per company: another tenant's identical key is neither
    # visible nor a collision, and version numbering is never shared.
    rule_set = session.scalar(
        select(IpRuleSet)
        .where(IpRuleSet.company_id == context.company.id, IpRuleSet.key == key)
        .with_for_update()
    )
    if rule_set is None:
        rule_set = IpRuleSet(
            company_id=context.company.id,
            key=key,
            rule_kind=payload.rule_kind,
            jurisdiction=payload.jurisdiction.strip().upper(),
            office=payload.office.strip() if payload.office else None,
            right_kind=payload.right_kind.strip().lower(),
            proceeding_kind=(
                payload.proceeding_kind.strip().lower() if payload.proceeding_kind else None
            ),
            role=payload.role.strip().lower() if payload.role else None,
            stage=payload.stage.strip().lower(),
        )
        try:
            with session.begin_nested():
                session.add(rule_set)
                session.flush()
        except IntegrityError as exc:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="This rule key was created by a concurrent proposal; reload and retry.",
            ) from exc
    elif (
        rule_set.rule_kind != payload.rule_kind
        or rule_set.jurisdiction != payload.jurisdiction.strip().upper()
        or rule_set.office != (payload.office.strip() if payload.office else None)
        or rule_set.right_kind != payload.right_kind.strip().lower()
        or rule_set.proceeding_kind
        != (payload.proceeding_kind.strip().lower() if payload.proceeding_kind else None)
        or rule_set.role != (payload.role.strip().lower() if payload.role else None)
        or rule_set.stage != payload.stage.strip().lower()
    ):
        raise HTTPException(
            status_code=409,
            detail="This workspace already uses the rule key for another scope.",
        )

    next_version = (
        int(
            session.scalar(
                select(func.coalesce(func.max(IpRuleVersion.version), 0)).where(
                    IpRuleVersion.rule_set_id == rule_set.id
                )
            )
            or 0
        )
        + 1
    )
    row = IpRuleVersion(
        rule_set_id=rule_set.id,
        version=next_version,
        status="candidate",
        source_record_id=payload.source_record_id,
        source_hash=payload.source_hash.lower(),
        source_reference=payload.source_reference,
        effective_from=payload.effective_from,
        effective_until=payload.effective_until,
        engine_compatibility=payload.engine_compatibility,
        fixture_set_json=[item.model_dump(mode="json") for item in payload.fixtures],
        definition_json=payload.definition,
        proposed_by_membership_id=context.membership.id,
        proposer_label_snapshot=_actor_label(context),
    )
    session.add(row)
    session.flush()
    record_from_context(
        session,
        context,
        action="ip.rule_version.proposed",
        target_type="ip_rule_version",
        target_id=row.id,
        metadata={"rule_set_id": rule_set.id, "version": next_version, "kind": rule_set.rule_kind},
    )
    session.commit()
    session.refresh(row)
    return _rule_record(rule_set, row, _viewer_for_rule(session, context=context, row=row))


def _assert_fixture_calendars_active(
    session: Session,
    *,
    company_id: str,
    jurisdiction: str,
    fixtures: list[dict],
) -> None:
    """A deadline rule's fixtures must run on an active working calendar of this
    company and of the rule's jurisdiction, exactly as stored. The browser
    enforced this alone (B4-ADJ-08); an embedded snapshot of any other calendar
    proved nothing."""

    active = _active_calendar_snapshots(
        session,
        company_id=company_id,
        calendar_version_ids=_fixture_calendar_ids(fixtures),
        share_lock=True,
    )
    messages = {
        "not_active": (
            "This working calendar is not active in this workspace: it was replaced, "
            "withdrawn or never activated. Choose a currently active working calendar."
        ),
        "jurisdiction_mismatch": (
            "This working calendar belongs to another jurisdiction than the rule "
            f"({_normal_jurisdiction(jurisdiction)}). Choose an active working calendar "
            "of the rule's jurisdiction."
        ),
        "snapshot_mismatch": (
            "The fixture calendar differs from the stored working calendar version; "
            "reload the calendar and propose again."
        ),
    }
    errors = [
        {
            "loc": ["body", "fixtures", index, "calculation", "calendar", "calendar_version_id"],
            "msg": messages[reason],
            "type": f"ip_rule_fixture_calendar_{reason}",
        }
        for index, reason in _fixture_calendar_issues(fixtures, active, jurisdiction=jurisdiction)
    ]
    if errors:
        raise HTTPException(status_code=422, detail=errors)


def _ranges_overlap(
    left_from: date,
    left_until: date | None,
    right_from: date,
    right_until: date | None,
) -> bool:
    """Half-open-free inclusive overlap; ``None`` means open ended."""

    if left_until is not None and right_from > left_until:
        return False
    if right_until is not None and left_from > right_until:
        return False
    return True


def _overlapping_active_versions(
    session: Session,
    *,
    row: IpRuleVersion,
) -> list[IpRuleVersion]:
    """Active siblings whose effective range collides with ``row``.

    Every version of a rule set belongs to the set's single owning company, so
    the sibling scan can never reach another tenant's version. Writers call
    this only while holding the rule-set row lock.
    """

    siblings = session.scalars(
        select(IpRuleVersion).where(
            IpRuleVersion.rule_set_id == row.rule_set_id,
            IpRuleVersion.status == "active",
            IpRuleVersion.id != row.id,
        )
    ).all()
    return [
        sibling
        for sibling in siblings
        if _ranges_overlap(
            row.effective_from,
            row.effective_until,
            sibling.effective_from,
            sibling.effective_until,
        )
    ]


# The arithmetic a deadline rule definition fixes. A fixture only proves the
# version being activated when its calculation uses exactly these values.
_DEADLINE_DEFINITION_ARITHMETIC = (
    "duration_value",
    "duration_unit",
    "calendar_method",
    "direction",
    "include_base_date",
    "next_working_day",
    "extension_days",
)


def _rule_fixture_results(row: IpRuleVersion, rule_set: IpRuleSet) -> tuple[list[str], list[str]]:
    """Evaluate fixtures on the server; only deadline rules have an evaluator.

    Form and fee fixtures carry caller-supplied expected/observed values, so a
    comparison of the two proves nothing: they never pass. A deadline fixture
    passes only when the server engine, run on the rule's own definition,
    produces the expected state and date.
    """

    fixture_ids: list[str] = []
    passed_ids: list[str] = []
    try:
        definition = (
            IpDeadlineRuleDefinition.model_validate(row.definition_json)
            if rule_set.rule_kind == "deadline"
            else None
        )
    except ValidationError:
        definition = None
    for fixture in row.fixture_set_json:
        fixture_id = str(fixture.get("id") or "")
        if not fixture_id:
            continue
        fixture_ids.append(fixture_id)
        calculation = fixture.get("calculation")
        if definition is None or not calculation:
            continue
        try:
            request = IpDeadlineCalculationRequest.model_validate(calculation)
        except ValidationError:
            # Stored before today's input rules (for example a non-hex source
            # hash): it cannot prove this version, so it does not pass.
            continue
        if any(
            getattr(request, name) != getattr(definition, name)
            for name in _DEADLINE_DEFINITION_ARITHMETIC
        ):
            continue
        result = calculate_ip_deadline(request)
        expected_date = fixture.get("expected_result_on")
        if (
            result.state == fixture.get("expected_state")
            and (result.result_on.isoformat() if result.result_on else None) == expected_date
        ):
            passed_ids.append(fixture_id)
    return fixture_ids, passed_ids


def rule_impact(
    session: Session,
    *,
    context: SessionContext,
    rule_version_id: str,
) -> IpRuleImpactResponse:
    found = owned_rule_version(
        session,
        company_id=context.company.id,
        rule_version_id=rule_version_id,
    )
    if found is None:
        raise HTTPException(status_code=404, detail="Rule version not found.")
    row, _rule_set = found

    # RULE-GOV-05: the preview must describe what acting on this version will
    # affect.  Activating a candidate supersedes the active versions whose
    # effective range it collides with, so their open records are in scope.
    # Retiring or disabling an already-active version affects only itself.
    scoped_ids = [row.id]
    superseded: list[IpRuleVersion] = []
    if row.status == "candidate":
        superseded = _overlapping_active_versions(session, row=row)
        scoped_ids.extend(item.id for item in superseded)

    policy_count = int(
        session.scalar(
            select(func.count())
            .select_from(CompanyIpRulePolicy)
            .where(
                CompanyIpRulePolicy.company_id == context.company.id,
                CompanyIpRulePolicy.active_rule_version_id.in_(scoped_ids),
            )
        )
        or 0
    )
    open_count = int(
        session.scalar(
            select(func.count())
            .select_from(IpDeadline)
            .where(
                IpDeadline.company_id == context.company.id,
                IpDeadline.rule_version_id.in_(scoped_ids),
                IpDeadline.state.in_(["confirmed", "overdue"]),
            )
        )
        or 0
    )
    candidate_count = int(
        session.scalar(
            select(func.count())
            .select_from(IpDeadline)
            .where(
                IpDeadline.company_id == context.company.id,
                IpDeadline.rule_version_id.in_(scoped_ids),
                IpDeadline.state.in_(["candidate", "provisional"]),
            )
        )
        or 0
    )
    token = sha256(
        "|".join(
            [
                row.id,
                row.status,
                ",".join(sorted(scoped_ids)),
                str(policy_count),
                str(open_count),
                str(candidate_count),
            ]
        ).encode()
    ).hexdigest()
    return IpRuleImpactResponse(
        rule_version_id=row.id,
        impact_token=token,
        company_policy_count=policy_count,
        open_deadline_count=open_count,
        candidate_deadline_count=candidate_count,
        superseded_versions=sorted(item.version for item in superseded),
    )


def activate_rule_version(
    session: Session,
    *,
    context: SessionContext,
    rule_version_id: str,
    payload: IpRuleActivationRequest,
) -> IpRuleVersionRecord:
    _assert_rule_governance_writer_allowed(session, context=context)
    candidate = session.execute(
        select(
            IpRuleVersion.proposed_by_membership_id,
            IpRuleVersion.rule_set_id,
            IpRuleVersion.version,
            IpRuleVersion.status,
        )
        .join(IpRuleSet, IpRuleSet.id == IpRuleVersion.rule_set_id)
        .where(
            IpRuleVersion.id == rule_version_id,
            IpRuleSet.company_id == context.company.id,
        )
    ).one_or_none()
    if candidate is None:
        raise HTTPException(status_code=404, detail="Rule version not found.")
    if candidate.proposed_by_membership_id is None:
        raise HTTPException(
            status_code=409,
            detail="The proposer of this rule version no longer exists; propose it again.",
        )
    context, governance_memberships = _lock_governance_memberships(
        session,
        context=context,
        required_capability="ip:rules_activate",
        participant_ids={candidate.proposed_by_membership_id},
        reviewer_membership_id=payload.reviewer_membership_id,
    )
    row, rule_set = _lock_owned_rule_version(
        session,
        context=context,
        rule_version_id=rule_version_id,
    )
    if (
        row.proposed_by_membership_id,
        row.rule_set_id,
        row.version,
        row.status,
    ) != (
        candidate.proposed_by_membership_id,
        candidate.rule_set_id,
        candidate.version,
        candidate.status,
    ):
        raise HTTPException(status_code=409, detail="Rule version changed; reload.")
    if row.status != "candidate":
        raise HTTPException(status_code=409, detail="Only a candidate rule can be activated.")
    if rule_set.rule_kind != "deadline":
        raise HTTPException(
            status_code=409,
            detail={
                "code": "ip_rule_kind_unsupported",
                "rule_kind": rule_set.rule_kind,
                "detail": (
                    "Only deadline rules can be activated. CaseOps has no server "
                    "evaluator for form or fee rules yet, so their fixtures cannot "
                    "be proven."
                ),
            },
        )
    proposer = governance_memberships[str(row.proposed_by_membership_id)]
    reviewer = governance_memberships[payload.reviewer_membership_id]
    fixture_ids, passed_ids = _rule_fixture_results(row, rule_set)
    assert_rule_can_activate(
        proposer_membership_id=proposer.id,
        reviewer_membership_id=reviewer.id,
        legal_approver_membership_id=context.membership.id,
        fixture_ids=fixture_ids,
        passed_fixture_ids=passed_ids,
    )
    active_calendars = _active_calendar_snapshots(
        session,
        company_id=context.company.id,
        calendar_version_ids=_fixture_calendar_ids(row.fixture_set_json),
        share_lock=True,
    )
    calendar_issues = {
        reason
        for _, reason in _fixture_calendar_issues(
            row.fixture_set_json, active_calendars, jurisdiction=rule_set.jurisdiction
        )
    }
    if calendar_issues & {"not_active", "snapshot_mismatch"}:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "ip_rule_fixture_calendar_not_active",
                "detail": (
                    "This rule's fixtures were calculated on a working calendar that is "
                    "no longer active. Propose the rule again on the current active calendar."
                ),
            },
        )
    if calendar_issues:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "ip_rule_fixture_calendar_jurisdiction_mismatch",
                "detail": (
                    "This rule's fixtures were calculated on a working calendar of another "
                    f"jurisdiction than {rule_set.jurisdiction}. Propose the rule again on an "
                    f"active working calendar for {rule_set.jurisdiction}."
                ),
            },
        )
    overlapping = _overlapping_active_versions(session, row=row)
    if overlapping and not payload.supersede_overlapping:
        collided = ", ".join(
            str(item.version) for item in sorted(overlapping, key=lambda x: x.version)
        )
        raise HTTPException(
            status_code=409,
            detail=(
                f"Effective range overlaps active version(s) {collided}; "
                "confirm supersession or correct the effective range."
            ),
        )

    impact = rule_impact(session, context=context, rule_version_id=row.id)
    if (impact.company_policy_count or impact.open_deadline_count) and not (
        payload.impact_acknowledged and len(payload.impact_reason.strip()) >= 5
    ):
        raise HTTPException(
            status_code=409,
            detail="Rule impact must be reviewed before activation.",
        )
    if (
        impact.company_policy_count or impact.open_deadline_count
    ) and payload.impact_token != impact.impact_token:
        raise HTTPException(status_code=409, detail="Rule impact changed; preview again.")

    now = _now()
    for prior in overlapping:
        prior.status = "retired"
    row.status = "active"
    row.reviewed_by_membership_id = reviewer.id
    row.reviewer_label_snapshot = reviewer.user.full_name or reviewer.user.email
    row.legal_approved_by_membership_id = context.membership.id
    row.legal_approver_label_snapshot = _actor_label(context)
    row.fixtures_passed_at = now
    row.activated_at = now

    if payload.select_for_company:
        policy = session.scalar(
            select(CompanyIpRulePolicy)
            .where(
                CompanyIpRulePolicy.company_id == context.company.id,
                CompanyIpRulePolicy.rule_set_id == row.rule_set_id,
            )
            .with_for_update()
        )
        if policy is None:
            policy = CompanyIpRulePolicy(
                company_id=context.company.id,
                rule_set_id=row.rule_set_id,
                active_rule_version_id=row.id,
                auto_confirm_eligible=payload.auto_confirm_eligible,
                internal_target_policy_json=payload.internal_target_policy,
                version=1,
                updated_by_membership_id=context.membership.id,
                updater_label_snapshot=_actor_label(context),
            )
            session.add(policy)
        else:
            policy.active_rule_version_id = row.id
            policy.auto_confirm_eligible = payload.auto_confirm_eligible
            policy.internal_target_policy_json = payload.internal_target_policy
            policy.version += 1
            policy.updated_by_membership_id = context.membership.id
            policy.updater_label_snapshot = _actor_label(context)

    record_from_context(
        session,
        context,
        action="ip.rule_version.activated",
        target_type="ip_rule_version",
        target_id=row.id,
        metadata={
            "reviewer_membership_id": reviewer.id,
            "fixture_ids": fixture_ids,
            "impact_token": impact.impact_token,
            "auto_confirm_eligible": payload.auto_confirm_eligible,
            "superseded_version_ids": [item.id for item in overlapping],
            "confirmed_deadlines_preserved": True,
        },
    )
    session.commit()
    session.refresh(row)
    return _rule_record(rule_set, row, _viewer_for_rule(session, context=context, row=row))


def transition_rule_version(
    session: Session,
    *,
    context: SessionContext,
    rule_version_id: str,
    payload: IpRuleTransitionRequest,
) -> IpRuleVersionRecord:
    _assert_rule_governance_writer_allowed(session, context=context)
    # Deadlock avoidance, proven on PostgreSQL: each alert inserts a row that
    # references the recipient membership (FOR KEY SHARE), and a deadline
    # writer can hold that membership FOR UPDATE while it waits for this
    # version's share lock. The members to alert are therefore fenced in the
    # same ordered membership batch as the actor, before any rule lock; a
    # recipient that appears only after the version lock is taken with NOWAIT
    # and a conflict fails closed (``_alert_rule_transition``).
    planned_recipients = _planned_transition_recipients(
        session,
        context=context,
        rule_version_id=rule_version_id,
        include_confirmed=payload.emergency_disable,
    )
    context, fenced = _lock_governance_memberships(
        session,
        context=context,
        required_capability="ip:rules_activate",
        extra_lock_ids=planned_recipients,
    )
    row, rule_set = _lock_owned_rule_version(
        session,
        context=context,
        rule_version_id=rule_version_id,
    )
    impact = rule_impact(session, context=context, rule_version_id=row.id)
    if payload.impact_token != impact.impact_token:
        raise HTTPException(status_code=409, detail="Rule impact changed; preview again.")
    if row.status not in {"active", "approved"}:
        raise HTTPException(status_code=409, detail="Rule version is not active or approved.")
    row.status = "disabled" if payload.emergency_disable else "retired"
    row.disabled_at = _now() if payload.emergency_disable else None

    # RULE-GOV-07 / IPLF-027B A1: a disabled or retired version leaves the
    # calculation path at once. Deadline writers re-read the status under a
    # share lock on this row (``_share_lock_rule_version``), so no proposal,
    # recalculation or confirmation can commit against it once this commits.
    # Company auto-confirmation that pointed at it is suspended, dependent
    # candidates surface as workspace exceptions, the owning company is alerted,
    # and confirmed legal evidence and the version itself are never rewritten.
    affected_policies = list(
        session.scalars(
            select(CompanyIpRulePolicy)
            .where(
                CompanyIpRulePolicy.company_id == context.company.id,
                CompanyIpRulePolicy.active_rule_version_id == row.id,
            )
            .order_by(CompanyIpRulePolicy.id)
            .with_for_update()
        ).all()
    )
    # Captured before the suspension below rewrites the updater to the actor.
    selector_ids = [
        str(policy.updated_by_membership_id)
        for policy in affected_policies
        if policy.updated_by_membership_id
    ]
    suspended_company_ids: list[str] = []
    suspended_policy_ids: list[str] = []
    for policy in affected_policies:
        suspended_company_ids.append(policy.company_id)
        if policy.auto_confirm_eligible:
            suspended_policy_ids.append(policy.id)
            policy.auto_confirm_eligible = False
            policy.version += 1
            policy.updated_by_membership_id = context.membership.id
            policy.updater_label_snapshot = _actor_label(context)
    dependents = _dependent_deadlines(
        session,
        company_id=context.company.id,
        rule_version_id=row.id,
        include_confirmed=payload.emergency_disable,
    )
    dependent_candidate_ids = sorted(
        item.id for item in dependents if item.state in _RULE_CANDIDATE_STATES
    )
    alerted_membership_ids, alert_truncated = _alert_rule_transition(
        session,
        context=context,
        row=row,
        rule_set=rule_set,
        reason=payload.reason,
        disabled=payload.emergency_disable,
        selector_ids=selector_ids,
        dependents=dependents,
        fenced_ids=set(fenced),
    )

    record_from_context(
        session,
        context,
        action=(
            "ip.rule_version.disabled" if payload.emergency_disable else "ip.rule_version.retired"
        ),
        target_type="ip_rule_version",
        target_id=row.id,
        metadata={
            "reason": payload.reason,
            "impact_token": impact.impact_token,
            "auto_confirm_suspended_company_ids": suspended_company_ids,
            "auto_confirm_suspended_policy_ids": suspended_policy_ids,
            "alerted_membership_ids": alerted_membership_ids,
            "alert_recipient_limit": _RULE_TRANSITION_ALERT_RECIPIENT_LIMIT,
            "alert_recipients_truncated": alert_truncated,
            "open_deadline_count": impact.open_deadline_count,
            "candidate_deadline_count": impact.candidate_deadline_count,
            "dependent_candidate_deadline_count": len(dependent_candidate_ids),
            "dependent_candidate_deadline_ids": dependent_candidate_ids[
                :_RULE_TRANSITION_AUDIT_ID_LIMIT
            ],
            "dependent_candidate_deadline_ids_truncated": (
                len(dependent_candidate_ids) > _RULE_TRANSITION_AUDIT_ID_LIMIT
            ),
            "confirmed_deadlines_preserved": True,
        },
    )
    session.commit()
    session.refresh(row)
    session.refresh(rule_set)
    return _rule_record(rule_set, row, _viewer_for_rule(session, context=context, row=row))


# Proposed but unconfirmed legal deadlines. A retired or disabled version can
# no longer confirm or recalculate them, so they are the records that need a
# human decision after a rule transition.
_RULE_CANDIDATE_STATES = frozenset({"candidate", "provisional"})
_RULE_OPEN_STATES = frozenset({"candidate", "provisional", "confirmed", "overdue"})
# One in-app alert per member, never one per deadline, and a hard ceiling on
# recipients so a rule used by thousands of records cannot fan out unbounded.
_RULE_TRANSITION_ALERT_RECIPIENT_LIMIT = 200
_RULE_TRANSITION_AUDIT_ID_LIMIT = 200


def _dependent_deadlines(
    session: Session,
    *,
    company_id: str,
    rule_version_id: str,
    include_confirmed: bool,
) -> list[IpDeadline]:
    """Open legal deadlines calculated from one company-owned rule version.

    A disable affects every open record; a retirement leaves confirmed legal
    evidence valid and affects only candidates that can no longer confirm.
    Rule versions are company owned (A1), so the owning company is the only
    company whose records can reference the version.
    """

    states = _RULE_OPEN_STATES if include_confirmed else _RULE_CANDIDATE_STATES
    return list(
        session.scalars(
            select(IpDeadline)
            .where(
                IpDeadline.company_id == company_id,
                IpDeadline.rule_version_id == rule_version_id,
                IpDeadline.state.in_(sorted(states)),
            )
            .order_by(IpDeadline.id)
        ).all()
    )


def _transition_recipients(
    session: Session,
    *,
    company_id: str,
    actor_id: str,
    selector_ids: list[str],
    dependents: list[IpDeadline],
) -> tuple[list[str], dict[str, int], dict[str, bool], bool]:
    """Ordered, bounded alert recipients for a rule transition.

    The actor and every member who selected the version for the company come
    first (the company governance owners), then the current owners of every
    dependent deadline, critical first. A candidate has no responsibility rows
    yet, so its proposer owns it. Returns the ordered ids, the dependent count
    and critical flag per member, and whether the ceiling truncated the list.
    """

    owners_by_deadline: dict[str, set[str]] = {item.id: set() for item in dependents}
    if dependents:
        for assignment in session.scalars(
            select(IpResponsibilityAssignment).where(
                IpResponsibilityAssignment.company_id == company_id,
                IpResponsibilityAssignment.deadline_id.in_(sorted(owners_by_deadline)),
                IpResponsibilityAssignment.effective_until.is_(None),
            )
        ):
            if assignment.membership_id:
                owners_by_deadline[assignment.deadline_id].add(assignment.membership_id)
    counts: dict[str, int] = {}
    critical: dict[str, bool] = {}
    for deadline in dependents:
        owners = owners_by_deadline[deadline.id] or (
            {deadline.created_by_membership_id} if deadline.created_by_membership_id else set()
        )
        for membership_id in owners:
            counts[membership_id] = counts.get(membership_id, 0) + 1
            critical[membership_id] = critical.get(membership_id, False) or deadline.is_critical
    ordered = list(
        dict.fromkeys(
            [
                actor_id,
                *selector_ids,
                *sorted(counts, key=lambda member_id: (not critical[member_id], member_id)),
            ]
        )
    )
    truncated = len(ordered) > _RULE_TRANSITION_ALERT_RECIPIENT_LIMIT
    return ordered[:_RULE_TRANSITION_ALERT_RECIPIENT_LIMIT], counts, critical, truncated


def _planned_transition_recipients(
    session: Session,
    *,
    context: SessionContext,
    rule_version_id: str,
    include_confirmed: bool,
) -> set[str]:
    """Unlocked plan of whom a transition will alert, used only to fence them.

    Company scoped throughout, so another tenant's version id plans nothing.
    The transition recomputes the recipients under its rule locks.
    """

    selector_ids = [
        str(member_id)
        for member_id in session.scalars(
            select(CompanyIpRulePolicy.updated_by_membership_id).where(
                CompanyIpRulePolicy.company_id == context.company.id,
                CompanyIpRulePolicy.active_rule_version_id == rule_version_id,
            )
        )
        if member_id
    ]
    ordered, _counts, _critical, _truncated = _transition_recipients(
        session,
        company_id=context.company.id,
        actor_id=context.membership.id,
        selector_ids=selector_ids,
        dependents=_dependent_deadlines(
            session,
            company_id=context.company.id,
            rule_version_id=rule_version_id,
            include_confirmed=include_confirmed,
        ),
    )
    return set(ordered) - {context.membership.id}


def _alert_rule_transition(
    session: Session,
    *,
    context: SessionContext,
    row: IpRuleVersion,
    rule_set: IpRuleSet,
    reason: str,
    disabled: bool,
    selector_ids: list[str],
    dependents: list[IpDeadline],
    fenced_ids: set[str],
) -> tuple[list[str], bool]:
    """RULE-GOV-07: one bounded in-app alert per affected member of the company.

    Recipients, in priority order: the actor and every member who selected the
    version for the company (the company's governance owners, alerted even
    when no record depends on the version), then the current owners of every
    dependent deadline (critical first). A candidate has no responsibility
    rows yet, so its proposer owns it. The alert names the rule, not any
    Matter, so it needs no Matter lock and reveals nothing a revoked member can
    no longer see; the deadlines themselves surface in each docket workspace.

    This reuses the shared dispatcher, keyed by version/member, so a repeated
    transition can never send twice. Returns the alerted member ids and
    whether the recipient ceiling truncated the list.
    """

    ordered, counts, critical, truncated = _transition_recipients(
        session,
        company_id=context.company.id,
        actor_id=context.membership.id,
        selector_ids=selector_ids,
        dependents=dependents,
    )
    late = sorted(set(ordered) - fenced_ids - {context.membership.id})
    if late:
        # Ownership changed after the fence was planned. Never wait for a
        # membership while holding the rule locks: take it now or refuse.
        try:
            lock_company_memberships_for_assignment(
                session,
                company_id=context.company.id,
                membership_ids=late,
                nowait=True,
            )
        except DBAPIError as exc:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={
                    "code": "ip_rule_transition_recipients_changed",
                    "detail": (
                        "Owners of records that depend on this rule changed while "
                        "it was being transitioned; preview the impact again."
                    ),
                },
            ) from exc
    members = {
        member.id: member
        for member in session.scalars(
            select(CompanyMembership)
            .options(joinedload(CompanyMembership.user))
            .where(
                CompanyMembership.company_id == context.company.id,
                CompanyMembership.id.in_(ordered),
            )
        ).unique()
    }
    verb = "disabled" if disabled else "retired"
    alerted: list[str] = []
    for membership_id in ordered:
        member = members.get(membership_id)
        if member is None:
            continue
        mine = counts.get(membership_id, 0)
        consequence = (
            "New deadlines cannot be calculated from it, its candidates cannot be "
            "confirmed or recalculated, and company auto-confirmation is suspended."
            if disabled
            else "New deadlines cannot be calculated from it and its candidates "
            "cannot be confirmed or recalculated; confirmed deadlines stay valid."
        )
        intent = enqueue_notification_delivery_intent(
            session,
            context=context,
            recipient_membership=member,
            channel="in_app",
            event_type=f"ip_rule_version_{verb}",
            source_type="ip_rule_version",
            source_id=f"{row.id}:{member.id}",
            title=f"Legal rule {verb}",
            body=(
                f"Rule {rule_set.key} version {row.version} was {verb}. {consequence} "
                f"Open IP deadlines you own that depend on it: {mine}. Review them in "
                f"each docket's deadline exceptions. Reason: {reason}"
            ),
            critical=critical.get(membership_id, False) or disabled,
            confidentiality_mode="minimal",
            schedule_source_type="ip_rule_version",
            schedule_source_id=row.id,
        )
        if intent is not None:
            alerted.append(member.id)
    return alerted, truncated


def _policy_record(
    policy: CompanyIpRulePolicy,
    rule_set: IpRuleSet,
    version: IpRuleVersion,
) -> IpCompanyRulePolicyRecord:
    return IpCompanyRulePolicyRecord(
        id=policy.id,
        rule_set_id=rule_set.id,
        rule_set_key=rule_set.key,
        rule_kind=rule_set.rule_kind,
        active_rule_version_id=version.id,
        active_rule_version=version.version,
        active_rule_status=version.status,
        auto_confirm_eligible=policy.auto_confirm_eligible,
        auto_confirm_suspended_reason=(
            "rule_disabled"
            if version.status == "disabled"
            else ("rule_retired" if version.status == "retired" else None)
        ),
        internal_target_policy=policy.internal_target_policy_json,
        version=policy.version,
        updater_label_snapshot=policy.updater_label_snapshot,
        updated_at=policy.updated_at,
    )


def select_company_rule_version(
    session: Session,
    *,
    context: SessionContext,
    payload: IpCompanyRuleSelectionRequest,
) -> IpCompanyRulePolicyRecord:
    """RULE-GOV-04: select an approved rule version of this company's rule set.

    A company policy can only point at a version that is already active in a
    rule set the company owns; it can never make a candidate, retired, or
    disabled version authoritative. The write is a compare-and-swap:
    ``expected_policy_version`` must name the current policy version, and
    omitting it asserts that no policy exists yet for the rule set.
    """

    _assert_rule_governance_writer_allowed(session, context=context)
    context, _memberships = _lock_governance_memberships(
        session,
        context=context,
        required_capability="ip:rules_activate",
    )
    version, rule_set = _lock_owned_rule_version(
        session,
        context=context,
        rule_version_id=payload.rule_version_id,
    )
    if version.status != "active":
        raise HTTPException(
            status_code=409,
            detail="Only an active approved rule version can be selected by a company.",
        )

    policy = session.scalar(
        select(CompanyIpRulePolicy)
        .where(
            CompanyIpRulePolicy.company_id == context.company.id,
            CompanyIpRulePolicy.rule_set_id == version.rule_set_id,
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    current_policy_version = policy.version if policy is not None else None
    if payload.expected_policy_version != current_policy_version:
        raise HTTPException(
            status_code=409,
            detail={
                "code": "ip_rule_policy_version_conflict",
                "field": "expected_policy_version",
                "expected_policy_version": payload.expected_policy_version,
                "current_policy_version": current_policy_version,
                "detail": "Company policy no longer matches; reload it and retry.",
            },
        )
    if policy is None:
        policy = CompanyIpRulePolicy(
            company_id=context.company.id,
            rule_set_id=version.rule_set_id,
            active_rule_version_id=version.id,
            auto_confirm_eligible=payload.auto_confirm_eligible,
            internal_target_policy_json=payload.internal_target_policy,
            version=1,
            updated_by_membership_id=context.membership.id,
            updater_label_snapshot=_actor_label(context),
        )
        session.add(policy)
    else:
        policy.active_rule_version_id = version.id
        policy.auto_confirm_eligible = payload.auto_confirm_eligible
        policy.internal_target_policy_json = payload.internal_target_policy
        policy.version += 1
        policy.updated_by_membership_id = context.membership.id
        policy.updater_label_snapshot = _actor_label(context)

    session.flush()
    record_from_context(
        session,
        context,
        action="ip.rule_policy.selected",
        target_type="company_ip_rule_policy",
        target_id=policy.id,
        metadata={
            "rule_set_id": rule_set.id,
            "rule_version_id": version.id,
            "rule_version": version.version,
            "auto_confirm_eligible": policy.auto_confirm_eligible,
            "policy_version": policy.version,
        },
    )
    session.commit()
    session.refresh(policy)
    return _policy_record(policy, rule_set, version)


def list_company_rule_policies(
    session: Session,
    *,
    context: SessionContext,
) -> list[IpCompanyRulePolicyRecord]:
    rows = list(
        session.execute(
            select(CompanyIpRulePolicy, IpRuleSet, IpRuleVersion)
            .join(IpRuleSet, IpRuleSet.id == CompanyIpRulePolicy.rule_set_id)
            .join(IpRuleVersion, IpRuleVersion.id == CompanyIpRulePolicy.active_rule_version_id)
            .where(
                CompanyIpRulePolicy.company_id == context.company.id,
                IpRuleSet.company_id == context.company.id,
            )
            .order_by(IpRuleSet.key)
        ).all()
    )
    return [_policy_record(policy, rule_set, version) for policy, rule_set, version in rows]


def propose_calendar_version(
    session: Session,
    *,
    context: SessionContext,
    payload: LegalCalendarVersionProposalRequest,
) -> LegalCalendarVersionRecord:
    # Working calendars stay outside the A0 rule-ownership drain (no rollout
    # fence) but belong to the same entitled feature as rule governance.
    _assert_rule_governance_entitled(session, context=context)
    context, _memberships = _lock_governance_memberships(
        session,
        context=context,
        required_capability="ip:rules_propose",
    )
    key = payload.key.strip().lower()
    calendar = session.scalar(
        select(LegalWorkingCalendar)
        .where(
            LegalWorkingCalendar.company_id == context.company.id,
            LegalWorkingCalendar.key == key,
        )
        .with_for_update()
    )
    if calendar is None:
        calendar = LegalWorkingCalendar(
            company_id=context.company.id,
            key=key,
            name=payload.name,
            jurisdiction=payload.jurisdiction.strip().upper(),
            office=payload.office.strip() if payload.office else None,
            created_by_membership_id=context.membership.id,
        )
        session.add(calendar)
        session.flush()
    elif calendar.jurisdiction != payload.jurisdiction.strip().upper() or calendar.office != (
        payload.office.strip() if payload.office else None
    ):
        raise HTTPException(status_code=409, detail="Calendar key already has another scope.")
    next_version = (
        int(
            session.scalar(
                select(func.coalesce(func.max(LegalWorkingCalendarVersion.version), 0)).where(
                    LegalWorkingCalendarVersion.calendar_id == calendar.id
                )
            )
            or 0
        )
        + 1
    )
    row = LegalWorkingCalendarVersion(
        company_id=context.company.id,
        calendar_id=calendar.id,
        version=next_version,
        status="candidate",
        timezone=payload.timezone,
        weekend_days_json=payload.weekend_days,
        holidays_json=[value.isoformat() for value in payload.holidays],
        exceptional_working_days_json=[
            value.isoformat() for value in payload.exceptional_working_days
        ],
        source_priority_json=payload.source_priority,
        source_reference=payload.source_reference,
        source_hash=payload.source_hash.lower(),
        effective_from=payload.effective_from,
        effective_until=payload.effective_until,
        proposed_by_membership_id=context.membership.id,
        proposer_label_snapshot=_actor_label(context),
    )
    session.add(row)
    session.flush()
    record_from_context(
        session,
        context,
        action="ip.working_calendar.proposed",
        target_type="legal_working_calendar_version",
        target_id=row.id,
        metadata={"calendar_id": calendar.id, "version": next_version},
    )
    session.commit()
    session.refresh(row)
    return _calendar_record(calendar, row, _governance_viewer(session, context=context))


def activate_calendar_version(
    session: Session,
    *,
    context: SessionContext,
    calendar_version_id: str,
    payload: LegalCalendarActivationRequest,
) -> LegalCalendarVersionRecord:
    _assert_rule_governance_entitled(session, context=context)
    context, _memberships = _lock_governance_memberships(
        session,
        context=context,
        required_capability="ip:rules_activate",
    )
    row = session.scalar(
        select(LegalWorkingCalendarVersion)
        .where(
            LegalWorkingCalendarVersion.id == calendar_version_id,
            LegalWorkingCalendarVersion.company_id == context.company.id,
        )
        .with_for_update()
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Calendar version not found.")
    if row.status != "candidate":
        raise HTTPException(status_code=409, detail="Only a candidate calendar can activate.")
    if row.proposed_by_membership_id == context.membership.id:
        raise HTTPException(status_code=409, detail="Calendar proposer cannot self-approve.")
    prior_active = list(
        session.scalars(
            select(LegalWorkingCalendarVersion).where(
                LegalWorkingCalendarVersion.calendar_id == row.calendar_id,
                LegalWorkingCalendarVersion.status == "active",
                LegalWorkingCalendarVersion.id != row.id,
            )
        ).all()
    )
    if prior_active and not payload.conflict_reviewed:
        raise HTTPException(status_code=409, detail="Calendar source conflict review is required.")
    for prior in prior_active:
        prior.status = "retired"
    row.status = "active"
    row.approved_by_membership_id = context.membership.id
    row.approver_label_snapshot = _actor_label(context)
    row.approved_at = _now()
    record_from_context(
        session,
        context,
        action="ip.working_calendar.activated",
        target_type="legal_working_calendar_version",
        target_id=row.id,
        metadata={"reason": payload.reason, "prior_active_ids": [item.id for item in prior_active]},
    )
    session.commit()
    session.refresh(row)
    calendar = session.get(LegalWorkingCalendar, row.calendar_id)
    assert calendar is not None
    return _calendar_record(calendar, row, _governance_viewer(session, context=context))


def withdraw_calendar_version(
    session: Session,
    *,
    context: SessionContext,
    calendar_version_id: str,
    payload: LegalCalendarWithdrawalRequest,
) -> LegalCalendarVersionRecord:
    """The proposer withdraws its own candidate before anyone activates it.

    Same gates as proposing: the company entitlement, then the locked
    ``ip:rules_propose`` capability. Only the proposer, and only while the
    version is still a candidate. The version is retired, never deleted, so its
    source evidence and audit trail stay.
    """

    _assert_rule_governance_entitled(session, context=context)
    context, _memberships = _lock_governance_memberships(
        session,
        context=context,
        required_capability="ip:rules_propose",
    )
    row = session.scalar(
        select(LegalWorkingCalendarVersion)
        .where(
            LegalWorkingCalendarVersion.id == calendar_version_id,
            LegalWorkingCalendarVersion.company_id == context.company.id,
        )
        .with_for_update()
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Calendar version not found.")
    if row.proposed_by_membership_id != context.membership.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the proposer can withdraw this calendar version.",
        )
    if row.status != "candidate":
        raise HTTPException(
            status_code=409,
            detail="Only a candidate calendar version can be withdrawn.",
        )
    row.status = "retired"
    record_from_context(
        session,
        context,
        action="ip.working_calendar.withdrawn",
        target_type="legal_working_calendar_version",
        target_id=row.id,
        metadata={
            "calendar_id": row.calendar_id,
            "version": row.version,
            "reason": payload.reason,
        },
    )
    session.commit()
    session.refresh(row)
    calendar = session.get(LegalWorkingCalendar, row.calendar_id)
    assert calendar is not None
    return _calendar_record(calendar, row, _governance_viewer(session, context=context))


def _calendar_snapshot(row: LegalWorkingCalendarVersion) -> LegalCalendarSnapshot:
    if not re.fullmatch(SOURCE_HASH_PATTERN, row.source_hash or ""):
        # Calendar versions proposed before source hashes were required to be
        # SHA-256 hex digests cannot evidence a calculation.
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "ip_calendar_source_hash_invalid",
                "field": "calendar_version_id",
                "detail": (
                    "This working calendar's source hash is not a SHA-256 digest. "
                    "Propose and activate a corrected calendar version."
                ),
            },
        )
    return LegalCalendarSnapshot(
        calendar_version_id=row.id,
        timezone=row.timezone,
        weekend_days=list(row.weekend_days_json),
        holidays=[date.fromisoformat(value) for value in row.holidays_json],
        exceptional_working_days=[
            date.fromisoformat(value) for value in row.exceptional_working_days_json
        ],
        source_reference=row.source_reference,
        source_hash=row.source_hash,
    )


def propose_deadline(
    session: Session,
    *,
    context: SessionContext,
    docket_id: str,
    payload: IpDeadlineProposalRequest,
) -> IpDeadlineRecord:
    _lock_responsibility_memberships(
        session,
        context=context,
        responsibilities=[],
        required_capability="ip:approve",
    )
    docket = _docket_or_404(
        session,
        context=context,
        docket_id=docket_id,
        for_update=True,
        required_capability="ip:approve",
    )
    # Another company's version answers exactly like a missing one. The share
    # lock holds the version active until this proposal commits, so a
    # concurrent disable either sees this candidate or makes this refuse.
    found = _share_lock_rule_version(
        session,
        company_id=context.company.id,
        rule_version_id=payload.rule_version_id,
    )
    if found is None or found[0].status != "active":
        raise HTTPException(status_code=409, detail="An active rule version is required.")
    rule, rule_set = found
    if rule_set.rule_kind != "deadline":
        raise HTTPException(status_code=409, detail="Selected rule is not a deadline rule.")
    policy = session.scalar(
        select(CompanyIpRulePolicy).where(
            CompanyIpRulePolicy.company_id == context.company.id,
            CompanyIpRulePolicy.rule_set_id == rule.rule_set_id,
            CompanyIpRulePolicy.active_rule_version_id == rule.id,
        )
    )
    if policy is None:
        raise HTTPException(status_code=409, detail="Company policy has not selected this rule.")
    calendar = session.scalar(
        select(LegalWorkingCalendarVersion).where(
            LegalWorkingCalendarVersion.id == payload.calendar_version_id,
            LegalWorkingCalendarVersion.company_id == context.company.id,
            LegalWorkingCalendarVersion.status == "active",
        )
    )
    if calendar is None:
        raise HTTPException(status_code=409, detail="An active company calendar is required.")
    rule_jurisdiction = _normal_jurisdiction(rule_set.jurisdiction)
    calendar_jurisdiction = session.scalar(
        select(LegalWorkingCalendar.jurisdiction).where(
            LegalWorkingCalendar.id == calendar.calendar_id,
            LegalWorkingCalendar.company_id == context.company.id,
        )
    )
    if _normal_jurisdiction(calendar_jurisdiction) != rule_jurisdiction:
        # A deadline counted on another jurisdiction's holidays is wrong even
        # when every other gate passes (B4-ADJ-08).
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "ip_deadline_calendar_jurisdiction_mismatch",
                "field": "calendar_version_id",
                "detail": (
                    f"The rule applies in {rule_jurisdiction} but the working calendar is for "
                    f"{_normal_jurisdiction(calendar_jurisdiction)}. Choose an active working "
                    f"calendar for {rule_jurisdiction}."
                ),
            },
        )
    if payload.trigger_event_id:
        trigger = session.execute(
            select(IpDocketEvent.id, IpDocketEvent.proceeding_id).where(
                IpDocketEvent.id == payload.trigger_event_id,
                IpDocketEvent.docket_id == docket.id,
                IpDocketEvent.company_id == context.company.id,
            )
        ).one_or_none()
        if trigger is None:
            raise HTTPException(status_code=404, detail="Trigger event not found.")
        if trigger.proceeding_id is not None:
            proceeding_jurisdiction = session.scalar(
                select(IpProceeding.jurisdiction).where(
                    IpProceeding.id == trigger.proceeding_id,
                    IpProceeding.company_id == context.company.id,
                )
            )
            if _normal_jurisdiction(proceeding_jurisdiction) != rule_jurisdiction:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail={
                        "code": "ip_deadline_rule_jurisdiction_mismatch",
                        "field": "rule_version_id",
                        "detail": (
                            f"The proceeding is in {_normal_jurisdiction(proceeding_jurisdiction)} "
                            f"but the rule applies in {rule_jurisdiction}. Choose a governed rule "
                            "of the proceeding's jurisdiction."
                        ),
                    },
                )
    definition = IpDeadlineRuleDefinition.model_validate(rule.definition_json)
    calculation_payload = IpDeadlineCalculationRequest(
        deadline_kind=definition.deadline_kind,
        trigger_kind=definition.trigger_kind,
        base_date=payload.base_date,
        base_date_certainty=payload.base_date_certainty,
        duration_value=definition.duration_value,
        duration_unit=definition.duration_unit,
        calendar_method=definition.calendar_method,
        direction=definition.direction,
        include_base_date=definition.include_base_date,
        next_working_day=definition.next_working_day,
        extension_days=definition.extension_days,
        rule_version_id=rule.id,
        rule_citation=definition.rule_citation,
        source_version=rule.source_record_id,
        engine_version=rule.engine_compatibility,
        calendar=_calendar_snapshot(calendar),
    )
    result = calculate_ip_deadline(calculation_payload)
    row = IpDeadline(
        company_id=context.company.id,
        docket_id=docket.id,
        trigger_event_id=payload.trigger_event_id,
        rule_version_id=rule.id,
        calendar_version_id=calendar.id,
        deadline_kind=definition.deadline_kind,
        title=payload.title,
        trigger_kind=definition.trigger_kind,
        base_date=payload.base_date,
        duration_value=definition.duration_value,
        duration_unit=definition.duration_unit,
        calendar_method=definition.calendar_method,
        timezone=calendar.timezone,
        date_precision=payload.date_precision,
        certainty=result.certainty,
        result_on=result.result_on,
        calculation_inputs_json=result.inputs,
        calculation_trace_json=result.trace,
        explanation=result.explanation,
        rule_citation=definition.rule_citation,
        engine_version=rule.engine_compatibility,
        source_version=rule.source_record_id,
        is_critical=payload.is_critical,
        state=result.state,
        version=1,
        created_by_membership_id=context.membership.id,
        creator_label_snapshot=_actor_label(context),
    )
    session.add(row)
    session.flush()
    record_from_context(
        session,
        context,
        action="ip.deadline.proposed",
        target_type="ip_deadline",
        target_id=row.id,
        matter_id=docket.matter_id,
        ip_docket_id=docket.id,
        metadata={"state": row.state, "result_on": row.result_on, "rule_version_id": rule.id},
    )
    session.commit()
    session.refresh(row)
    return _deadline_record(session, row)


def deadline_impact(
    session: Session,
    *,
    context: SessionContext,
    deadline_id: str,
) -> IpDeadlineImpactResponse:
    row = session.scalar(
        select(IpDeadline).where(
            IpDeadline.id == deadline_id,
            IpDeadline.company_id == context.company.id,
        )
    )
    if row is None:
        raise HTTPException(status_code=404, detail="IP deadline not found.")
    _docket_or_404(session, context=context, docket_id=row.docket_id)
    operational_ids = list(
        session.scalars(
            select(MatterDeadline.id).where(
                MatterDeadline.source_ref_id == row.id,
                MatterDeadline.source_ref_type.in_(["ip_deadline", "ip_deadline_internal_target"]),
            )
        ).all()
    )
    intent_ids = list(
        session.scalars(
            select(NotificationDeliveryIntent.id).where(
                NotificationDeliveryIntent.company_id == context.company.id,
                NotificationDeliveryIntent.schedule_source_type == "ip_deadline",
                NotificationDeliveryIntent.schedule_source_id == row.id,
                NotificationDeliveryIntent.status.in_(["queued", "retry_scheduled"]),
            )
        ).all()
    )
    responsibility_ids = list(
        session.scalars(
            select(IpResponsibilityAssignment.id).where(
                IpResponsibilityAssignment.deadline_id == row.id,
                IpResponsibilityAssignment.effective_until.is_(None),
            )
        ).all()
    )
    token = sha256(
        "|".join(
            [
                row.id,
                str(row.version),
                *sorted(operational_ids),
                *sorted(intent_ids),
                *sorted(responsibility_ids),
            ]
        ).encode()
    ).hexdigest()
    return IpDeadlineImpactResponse(
        deadline_id=row.id,
        expected_version=row.version,
        impact_token=token,
        operational_deadline_ids=operational_ids,
        notification_intent_ids=intent_ids,
        active_responsibility_ids=responsibility_ids,
    )


def _lock_deadline(
    session: Session,
    *,
    context: SessionContext,
    deadline_id: str,
    expected_version: int,
) -> tuple[IpDeadline, object]:
    candidate = session.execute(
        select(IpDeadline.docket_id, IpDeadline.version).where(
            IpDeadline.id == deadline_id,
            IpDeadline.company_id == context.company.id,
        )
    ).one_or_none()
    if candidate is None:
        raise HTTPException(status_code=404, detail="IP deadline not found.")
    docket = _docket_or_404(
        session,
        context=context,
        docket_id=candidate.docket_id,
        for_update=True,
        required_capability="ip:approve",
    )
    row = session.scalar(
        select(IpDeadline)
        .where(IpDeadline.id == deadline_id, IpDeadline.company_id == context.company.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if row is None:
        raise HTTPException(status_code=404, detail="IP deadline not found.")
    if row.docket_id != candidate.docket_id:
        raise HTTPException(status_code=409, detail="Deadline changed; reload and retry.")
    if row.version != expected_version:
        raise HTTPException(status_code=409, detail="Deadline changed; reload and retry.")
    return row, docket


def _can_hold_deadline_responsibility(
    session: Session,
    *,
    context: SessionContext,
    member: CompanyMembership,
    docket: IpDocketRecord,
) -> bool:
    """Stable Matter and IP-record access for the life of a legal deadline."""

    member_context = SessionContext(company=context.company, user=member.user, membership=member)
    return can_stably_access_ip_docket(session, context=member_context, docket=docket)


def _eligible_responsible_membership_ids(
    session: Session,
    *,
    context: SessionContext,
    docket: IpDocketRecord,
) -> list[str]:
    """Exactly the members ``_validate_responsibilities`` accepts on this docket."""

    members = session.scalars(
        select(CompanyMembership)
        .options(joinedload(CompanyMembership.user))
        .where(
            CompanyMembership.company_id == context.company.id,
            CompanyMembership.is_active.is_(True),
        )
        .order_by(CompanyMembership.id)
    ).unique()
    return [
        member.id
        for member in members
        if member.user.is_active
        and _can_hold_deadline_responsibility(
            session, context=context, member=member, docket=docket
        )
    ]


def _validate_responsibilities(
    session: Session,
    *,
    context: SessionContext,
    matter: Matter,
    docket: IpDocketRecord,
    values: list[IpResponsibilityInput],
    critical: bool,
) -> tuple[
    list[tuple[IpResponsibilityInput, CompanyMembership]],
    CompanyMembership,
    CompanyMembership | None,
]:
    if len({(item.membership_id, item.role) for item in values}) != len(values):
        raise HTTPException(
            status_code=409,
            detail="Responsibility assignments contain duplicates.",
        )
    if sum(item.role == "primary" for item in values) != 1:
        raise HTTPException(
            status_code=409,
            detail="Exactly one primary responsibility is required.",
        )
    primary_input = next(item for item in values if item.role == "primary")
    primary_membership_id = primary_input.membership_id
    if not primary_input.accepted:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "ip_deadline_primary_acceptance_required",
                "message": (
                    "The primary responsibility must be explicitly accepted before "
                    "a legal deadline can be confirmed."
                ),
            },
        )
    for item in values:
        if item.role in {"backup", "supervisor", "docketing"}:
            # This check precedes membership resolution and every write in
            # ``_confirm_row``. A critical date cannot acquire apparent cover
            # that is actually the same person as its responsible owner.
            assert_distinct_deadline_coverage(
                responsible_membership_id=primary_membership_id,
                backup_membership_id=item.membership_id,
            )
    resolved: list[tuple[IpResponsibilityInput, CompanyMembership]] = []
    for item in values:
        member = _membership(session, context=context, membership_id=item.membership_id)
        if not _can_hold_deadline_responsibility(
            session,
            context=context,
            member=member,
            docket=docket,
        ):
            raise HTTPException(
                status_code=409,
                detail=(
                    "Responsible user needs stable Matter and IP-record access "
                    "for the life of the legal deadline."
                ),
            )
        resolved.append((item, member))
    evidence = [
        ResponsibilityEvidence(
            membership_id=item.membership_id,
            role=item.role,
            accepted=item.accepted,
        )
        for item, _ in resolved
    ]
    if critical:
        assert_critical_deadline_coverage(evidence)
    primary = next(member for item, member in resolved if item.role == "primary")
    backup = next(
        (
            member
            for item, member in resolved
            if item.role in {"backup", "supervisor", "docketing"} and item.accepted
        ),
        None,
    )
    return resolved, primary, backup


def _cancel_deadline_impacts(
    session: Session,
    *,
    context: SessionContext,
    row: IpDeadline,
) -> None:
    children = list(
        session.scalars(
            select(MatterDeadline)
            .where(
                MatterDeadline.source_ref_id == row.id,
                MatterDeadline.source_ref_type.in_(
                    ["ip_deadline", "ip_deadline_internal_target"]
                ),
            )
            .order_by(MatterDeadline.id)
            .with_for_update(of=MatterDeadline)
            .execution_options(populate_existing=True)
        ).all()
    )
    for child in children:
        _terminalize_ip_deadline_projection(
            session,
            context=context,
            deadline=child,
            reason=f"ip_deadline_{row.id}_retired",
        )
        if str(child.status) not in {"open", "missed"}:
            continue
        update_deadline(
            session,
            context=context,
            matter_id=child.matter_id,
            deadline_id=child.id,
            payload=MatterDeadlineUpdateRequest(status="cancelled"),
            commit=False,
            allow_ip_workflow_mutation=True,
            required_capability="ip:approve",
        )
    cancel_pending_notification_intents(
        session,
        company_id=context.company.id,
        schedule_source_type="ip_deadline",
        schedule_source_id=row.id,
    )


def _terminalize_ip_deadline_projection(
    session: Session,
    *,
    context: SessionContext,
    deadline: MatterDeadline,
    reason: str,
) -> MatterDeadline:
    """Terminalize one typed legal deadline's durable coverage projection.

    The caller already owns the canonical Membership -> Matter -> docket ->
    IpDeadline chain.  Lock the operational projection before its coverage
    family, then write calendar tombstones and terminal coverage state in the
    same transaction.  Provider deletion remains durable asynchronous work.
    """

    locked_deadline = session.scalar(
        select(MatterDeadline)
        .where(
            MatterDeadline.id == deadline.id,
            MatterDeadline.company_id == context.company.id,
        )
        .with_for_update(of=MatterDeadline)
        .execution_options(populate_existing=True)
    )
    if locked_deadline is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Operational deadline evidence is missing.",
        )
    coverages = list(
        session.scalars(
            select(IpDeadlineCoverage)
            .where(
                IpDeadlineCoverage.company_id == context.company.id,
                IpDeadlineCoverage.matter_deadline_id == locked_deadline.id,
            )
            .order_by(IpDeadlineCoverage.id)
            .with_for_update(of=IpDeadlineCoverage)
            .execution_options(populate_existing=True)
        ).all()
    )
    changed_at = datetime.now(UTC)
    tombstone_matter_deadline_calendar_projections(
        session,
        company_id=context.company.id,
        matter_deadline_id=locked_deadline.id,
        reason=reason,
        changed_at=changed_at,
    )
    for coverage in coverages:
        if str(coverage.coverage_status) == "inactive_lifecycle":
            continue
        coverage.coverage_status = "completed"
        coverage.calendar_projection_status = "completed"
        coverage.updated_at = changed_at
        session.add(coverage)
    session.flush()
    return locked_deadline


def _copy_deadline(
    source: IpDeadline,
    *,
    result_on: date | None,
    state: str,
    reason: str,
    evidence_reference: str,
    context: SessionContext,
    trigger_event_id: str | None = None,
    calculation_inputs: dict | None = None,
    calculation_trace: list[dict] | None = None,
    explanation: str | None = None,
) -> IpDeadline:
    return IpDeadline(
        company_id=source.company_id,
        docket_id=source.docket_id,
        trigger_event_id=(
            trigger_event_id if trigger_event_id is not None else source.trigger_event_id
        ),
        rule_version_id=source.rule_version_id,
        calendar_version_id=source.calendar_version_id,
        supersedes_deadline_id=source.id,
        deadline_kind=source.deadline_kind,
        title=source.title,
        trigger_kind=source.trigger_kind,
        base_date=source.base_date,
        duration_value=source.duration_value,
        duration_unit=source.duration_unit,
        calendar_method=source.calendar_method,
        timezone=source.timezone,
        date_precision=source.date_precision,
        certainty="certain" if result_on else source.certainty,
        result_on=result_on,
        calculation_inputs_json=calculation_inputs or dict(source.calculation_inputs_json),
        calculation_trace_json=calculation_trace or list(source.calculation_trace_json),
        explanation=explanation or source.explanation,
        rule_citation=source.rule_citation,
        engine_version=source.engine_version,
        source_version=source.source_version,
        is_critical=source.is_critical,
        state=state,
        version=1,
        override_reason=reason,
        override_evidence_ref=evidence_reference,
        created_by_membership_id=context.membership.id,
        creator_label_snapshot=_actor_label(context),
    )


def _confirm_row(
    session: Session,
    *,
    context: SessionContext,
    row: IpDeadline,
    docket: object,
    responsibilities: list[IpResponsibilityInput],
    internal_target_on: date | None,
    reminder_offsets_days: list[int],
) -> None:
    if row.result_on is None:
        raise HTTPException(
            status_code=409,
            detail="A provisional deadline needs a sourced correction.",
        )
    matter_id = getattr(docket, "matter_id", None)
    if not matter_id:
        raise HTTPException(
            status_code=409,
            detail="Link an operational Matter before confirmation.",
        )
    matter = session.get(Matter, matter_id)
    if matter is None:
        raise HTTPException(status_code=409, detail="Linked Matter is unavailable.")
    resolved, primary, backup = _validate_responsibilities(
        session,
        context=context,
        matter=matter,
        docket=docket,
        values=responsibilities,
        critical=row.is_critical,
    )
    source_type, source_id = operational_projection_reference(row.id)
    projected_kind = (
        "renewal"
        if (row.deadline_kind or "").strip().lower() in {"renewal", "renewal_due", "renewal_grace"}
        else "legal_deadline"
    )
    operational = create_deadline(
        session,
        context=context,
        matter_id=matter.id,
        source="ip_deadline",
        kind=projected_kind,
        title=row.title,
        due_on=row.result_on,
        notes=f"{row.rule_citation} | legal evidence {row.id}",
        assignee_membership_id=primary.id,
        source_ref_type=source_type,
        source_ref_id=source_id,
        commit=False,
        required_capability="ip:approve",
    )
    row.matter_deadline_id = operational.id
    now = _now()
    for item, member in resolved:
        session.add(
            IpResponsibilityAssignment(
                company_id=context.company.id,
                docket_id=row.docket_id,
                deadline_id=row.id,
                membership_id=member.id,
                membership_label_snapshot=member.user.full_name or member.user.email,
                role=item.role,
                effective_from=now,
                accepted_at=now if item.accepted else None,
                replacement_source=item.replacement_source,
                escalation_policy_json=item.escalation_policy,
                version=1,
                created_by_membership_id=context.membership.id,
                creator_label_snapshot=_actor_label(context),
            )
        )
    coverage = IpDeadlineCoverage(
        company_id=context.company.id,
        docket_id=row.docket_id,
        matter_deadline_id=operational.id,
        responsible_membership_id=primary.id,
        backup_membership_id=backup.id if backup else None,
        coverage_status="accepted",
        calendar_projection_status="pending",
        accepted_at=now,
        reassignment_version=1,
    )
    session.add(coverage)
    if internal_target_on is not None:
        create_deadline(
            session,
            context=context,
            matter_id=matter.id,
            source="ip_deadline",
            kind="internal_target",
            title=f"Internal target: {row.title}",
            due_on=internal_target_on,
            notes=f"Dependent on legal deadline {row.id}",
            assignee_membership_id=primary.id,
            source_ref_type="ip_deadline_internal_target",
            source_ref_id=row.id,
            commit=False,
            required_capability="ip:approve",
        )
    zone = ZoneInfo(row.timezone)
    for item, member in resolved:
        if not item.accepted:
            continue
        for offset in sorted(set(reminder_offsets_days), reverse=True):
            scheduled = datetime.combine(
                row.result_on - timedelta(days=offset), time(hour=9), tzinfo=zone
            ).astimezone(UTC)
            enqueue_notification_delivery_intent(
                session,
                context=context,
                recipient_membership=member,
                channel="in_app",
                event_type="ip_deadline_reminder",
                source_type="ip_deadline",
                source_id=f"{row.id}:{member.id}:{offset}",
                matter=matter,
                title=f"IP deadline: {row.title}",
                body=f"Due {row.result_on.isoformat()}; {row.explanation}",
                scheduled_for=scheduled,
                critical=row.is_critical,
                escalation_membership=backup,
                schedule_source_type="ip_deadline",
                schedule_source_id=row.id,
            )
    row.state = "confirmed"
    row.version += 1
    row.confirmed_by_membership_id = context.membership.id
    row.confirmer_label_snapshot = _actor_label(context)
    row.confirmed_at = now
    session.flush()
    cutover_ip_coverage_projection(
        session,
        context=context,
        docket=docket,
        coverage=coverage,
        previous_responsible_membership_id=primary.id,
        previous_backup_membership_id=coverage.backup_membership_id,
        reason="Initial confirmed legal-deadline responsibility",
        replacement_source="deadline_confirmation",
        responsible_accepted_at=now,
        changed_at=now,
    )


def _lock_deadline_ancestor_chain(
    session: Session,
    *,
    context: SessionContext,
    row: IpDeadline,
) -> list[IpDeadline]:
    """Lock every predecessor so confirmation cuts over the whole live chain."""

    ancestors: list[IpDeadline] = []
    seen = {row.id}
    ancestor_id = row.supersedes_deadline_id
    while ancestor_id is not None:
        if ancestor_id in seen:
            raise HTTPException(status_code=409, detail="Deadline predecessor chain is cyclic.")
        seen.add(ancestor_id)
        ancestor = session.scalar(
            select(IpDeadline)
            .where(
                IpDeadline.id == ancestor_id,
                IpDeadline.company_id == context.company.id,
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if ancestor is None:
            raise HTTPException(status_code=409, detail="Superseded deadline is unavailable.")
        ancestors.append(ancestor)
        ancestor_id = ancestor.supersedes_deadline_id
    return ancestors


def confirm_deadline(
    session: Session,
    *,
    context: SessionContext,
    deadline_id: str,
    payload: IpDeadlineConfirmRequest,
) -> IpDeadlineRecord:
    _lock_responsibility_memberships(
        session,
        context=context,
        responsibilities=payload.responsibilities,
        required_capability="ip:approve",
    )
    row, docket = _lock_deadline(
        session,
        context=context,
        deadline_id=deadline_id,
        expected_version=payload.expected_version,
    )
    if row.state not in {"candidate", "provisional"}:
        raise HTTPException(status_code=409, detail="Only a proposed deadline can be confirmed.")
    governing = _share_lock_rule_version(
        session,
        company_id=context.company.id,
        rule_version_id=row.rule_version_id,
    )
    if governing is None or governing[0].status != "active":
        raise HTTPException(status_code=409, detail="The governing rule is not active.")
    if row.certainty == "conflicting" and payload.corrected_result_on is None:
        raise HTTPException(
            status_code=409,
            detail="Conflicting source evidence requires a sourced correction before confirmation.",
        )
    ancestors = _lock_deadline_ancestor_chain(session, context=context, row=row)
    live_states = {"candidate", "provisional", "confirmed", "overdue"}
    if ancestors:
        if ancestors[0].state not in live_states:
            raise HTTPException(
                status_code=409,
                detail="The predecessor is no longer current; recalculate again.",
            )

        effect_ancestors = [
            ancestor for ancestor in ancestors if ancestor.state in {"confirmed", "overdue"}
        ]
        if len(effect_ancestors) > 1:
            raise HTTPException(
                status_code=409,
                detail="Multiple active predecessors require reconciliation before confirmation.",
            )
        if effect_ancestors:
            impact = deadline_impact(
                session,
                context=context,
                deadline_id=effect_ancestors[0].id,
            )
            if payload.impact_token != impact.impact_token:
                raise HTTPException(
                    status_code=409,
                    detail="Deadline impact changed; preview again.",
                )
            _cancel_deadline_impacts(
                session,
                context=context,
                row=effect_ancestors[0],
            )

        # Recalculation creates a successor without destroying its source
        # evidence. Confirmation is the atomic cut-over point for the complete
        # chain, including older candidates that an intermediate recalculation
        # never retired.
        for ancestor in ancestors:
            if ancestor.state in live_states:
                ancestor.state = "superseded"
                ancestor.version += 1
    if payload.corrected_result_on and row.result_on is None:
        row.result_on = payload.corrected_result_on
        row.certainty = "certain"
        row.override_reason = payload.correction_reason or "Sourced correction"
        row.override_evidence_ref = payload.correction_evidence_reference or "required"
        row.calculation_inputs_json = {
            **row.calculation_inputs_json,
            "confirmed_correction": payload.corrected_result_on.isoformat(),
        }
        row.calculation_trace_json = [
            *row.calculation_trace_json,
            {
                "operation": "sourced_confirmation_correction",
                "date": payload.corrected_result_on.isoformat(),
                "evidence_reference": payload.correction_evidence_reference,
            },
        ]
        row.explanation = (
            f"{row.explanation} Confirmed correction to "
            f"{payload.corrected_result_on.isoformat()} with retained evidence."
        )
    elif payload.corrected_result_on and (
        payload.corrected_result_on != row.result_on or row.certainty == "conflicting"
    ):
        corrected = _copy_deadline(
            row,
            result_on=payload.corrected_result_on,
            state="candidate",
            reason=payload.correction_reason or "Sourced correction",
            evidence_reference=payload.correction_evidence_reference or "required",
            context=context,
            calculation_inputs={
                **row.calculation_inputs_json,
                "confirmed_correction": payload.corrected_result_on.isoformat(),
            },
            calculation_trace=[
                *row.calculation_trace_json,
                {
                    "operation": "sourced_confirmation_correction",
                    "date": payload.corrected_result_on.isoformat(),
                    "evidence_reference": payload.correction_evidence_reference,
                },
            ],
            explanation=(
                f"{row.explanation} Confirmed correction to "
                f"{payload.corrected_result_on.isoformat()} with retained evidence."
            ),
        )
        row.state = "superseded"
        row.version += 1
        session.add(corrected)
        session.flush()
        row = corrected
    _confirm_row(
        session,
        context=context,
        row=row,
        docket=docket,
        responsibilities=payload.responsibilities,
        internal_target_on=payload.internal_target_on,
        reminder_offsets_days=payload.reminder_offsets_days,
    )
    record_from_context(
        session,
        context,
        action="ip.deadline.confirmed",
        target_type="ip_deadline",
        target_id=row.id,
        matter_id=getattr(docket, "matter_id", None),
        metadata={
            "result_on": row.result_on,
            "matter_deadline_id": row.matter_deadline_id,
            "reminder_offsets_days": payload.reminder_offsets_days,
        },
    )
    session.commit()
    session.refresh(row)
    return _deadline_record(session, row)


def override_deadline(
    session: Session,
    *,
    context: SessionContext,
    deadline_id: str,
    payload: IpDeadlineOverrideRequest,
    commit: bool = True,
) -> IpDeadlineRecord:
    _lock_responsibility_memberships(
        session,
        context=context,
        responsibilities=payload.responsibilities,
        required_capability="ip:approve",
    )
    row, docket = _lock_deadline(
        session,
        context=context,
        deadline_id=deadline_id,
        expected_version=payload.expected_version,
    )
    if row.state not in {"confirmed", "overdue"}:
        raise HTTPException(status_code=409, detail="Only an active deadline can be overridden.")
    impact = deadline_impact(session, context=context, deadline_id=row.id)
    if payload.impact_token != impact.impact_token:
        raise HTTPException(status_code=409, detail="Deadline impact changed; preview again.")
    _cancel_deadline_impacts(session, context=context, row=row)
    row.state = "superseded"
    row.version += 1
    replacement = _copy_deadline(
        row,
        result_on=payload.new_result_on,
        state="candidate",
        reason=payload.reason,
        evidence_reference=payload.evidence_reference,
        context=context,
        calculation_inputs={
            **row.calculation_inputs_json,
            "override_result_on": payload.new_result_on.isoformat(),
        },
        calculation_trace=[
            *row.calculation_trace_json,
            {
                "operation": "approved_override",
                "date": payload.new_result_on.isoformat(),
                "evidence_reference": payload.evidence_reference,
            },
        ],
        explanation=(
            f"{row.explanation} Authorized override to {payload.new_result_on.isoformat()} "
            "with the original calculation retained."
        ),
    )
    session.add(replacement)
    session.flush()
    _confirm_row(
        session,
        context=context,
        row=replacement,
        docket=docket,
        responsibilities=payload.responsibilities,
        internal_target_on=payload.internal_target_on,
        reminder_offsets_days=payload.reminder_offsets_days,
    )
    record_from_context(
        session,
        context,
        action="ip.deadline.overridden",
        target_type="ip_deadline",
        target_id=replacement.id,
        matter_id=getattr(docket, "matter_id", None),
        metadata={
            "superseded_deadline_id": row.id,
            "impact_token": impact.impact_token,
            "evidence_reference": payload.evidence_reference,
        },
    )
    if commit:
        session.commit()
        session.refresh(replacement)
    else:
        session.flush()
    return _deadline_record(session, replacement)


def recalculate_deadline(
    session: Session,
    *,
    context: SessionContext,
    deadline_id: str,
    payload: IpDeadlineRecalculateRequest,
) -> IpDeadlineRecord:
    _lock_responsibility_memberships(
        session,
        context=context,
        responsibilities=[],
        required_capability="ip:approve",
    )
    row, docket = _lock_deadline(
        session,
        context=context,
        deadline_id=deadline_id,
        expected_version=payload.expected_version,
    )
    if row.state not in {"confirmed", "overdue", "candidate", "provisional"}:
        raise HTTPException(
            status_code=409,
            detail="Deadline cannot be recalculated in this state.",
        )
    governing = _share_lock_rule_version(
        session,
        company_id=context.company.id,
        rule_version_id=row.rule_version_id,
    )
    rule = governing[0] if governing is not None else None
    calendar = session.get(LegalWorkingCalendarVersion, row.calendar_version_id)
    if rule is None or rule.status != "active" or calendar is None or calendar.status != "active":
        raise HTTPException(status_code=409, detail="Active rule and calendar are required.")
    definition = IpDeadlineRuleDefinition.model_validate(rule.definition_json)
    request = IpDeadlineCalculationRequest(
        deadline_kind=definition.deadline_kind,
        trigger_kind=definition.trigger_kind,
        base_date=payload.base_date,
        base_date_certainty=payload.base_date_certainty,
        duration_value=definition.duration_value,
        duration_unit=definition.duration_unit,
        calendar_method=definition.calendar_method,
        direction=definition.direction,
        include_base_date=definition.include_base_date,
        next_working_day=definition.next_working_day,
        extension_days=definition.extension_days,
        rule_version_id=rule.id,
        rule_citation=definition.rule_citation,
        source_version=rule.source_record_id,
        engine_version=rule.engine_compatibility,
        calendar=_calendar_snapshot(calendar),
    )
    result = calculate_ip_deadline(request)
    replacement = _copy_deadline(
        row,
        result_on=result.result_on,
        state=result.state,
        reason=payload.reason,
        evidence_reference=payload.evidence_reference,
        context=context,
        trigger_event_id=payload.trigger_event_id,
        calculation_inputs=result.inputs,
        calculation_trace=result.trace,
        explanation=result.explanation,
    )
    replacement.base_date = payload.base_date
    replacement.certainty = result.certainty
    session.add(replacement)
    session.flush()
    record_from_context(
        session,
        context,
        action="ip.deadline.recalculation_proposed",
        target_type="ip_deadline",
        target_id=replacement.id,
        matter_id=getattr(docket, "matter_id", None),
        metadata={
            "predecessor_id": row.id,
            "state": replacement.state,
            "evidence_reference": payload.evidence_reference,
        },
    )
    session.commit()
    session.refresh(replacement)
    return _deadline_record(session, replacement)


def complete_deadline(
    session: Session,
    *,
    context: SessionContext,
    deadline_id: str,
    payload: IpDeadlineCompleteRequest,
) -> IpDeadlineRecord:
    _lock_responsibility_memberships(
        session,
        context=context,
        responsibilities=[],
        required_capability="ip:approve",
    )
    row, docket = _lock_deadline(
        session,
        context=context,
        deadline_id=deadline_id,
        expected_version=payload.expected_version,
    )
    if row.state not in {"confirmed", "overdue"}:
        raise HTTPException(status_code=409, detail="Only an active legal deadline can complete.")
    if row.matter_deadline_id:
        operational = session.scalar(
            select(MatterDeadline)
            .where(
                MatterDeadline.id == row.matter_deadline_id,
                MatterDeadline.company_id == context.company.id,
            )
            .with_for_update(of=MatterDeadline)
            .execution_options(populate_existing=True)
        )
        if operational is None:
            raise HTTPException(status_code=409, detail="Operational deadline evidence is missing.")
        operational = _terminalize_ip_deadline_projection(
            session,
            context=context,
            deadline=operational,
            reason=f"ip_deadline_{row.id}_completed",
        )
        update_deadline(
            session,
            context=context,
            matter_id=operational.matter_id,
            deadline_id=operational.id,
            payload=MatterDeadlineUpdateRequest(status="done"),
            commit=False,
            allow_ip_workflow_mutation=True,
            required_capability="ip:approve",
        )
    row.state = "completed"
    row.version += 1
    row.completed_evidence_ref = payload.evidence_reference
    cancel_pending_notification_intents(
        session,
        company_id=context.company.id,
        schedule_source_type="ip_deadline",
        schedule_source_id=row.id,
    )
    record_from_context(
        session,
        context,
        action="ip.deadline.completed",
        target_type="ip_deadline",
        target_id=row.id,
        matter_id=getattr(docket, "matter_id", None),
        metadata={
            "evidence_reference": payload.evidence_reference,
            "attestation": payload.attestation,
        },
    )
    session.commit()
    session.refresh(row)
    return _deadline_record(session, row)


def deadline_workspace(
    session: Session,
    *,
    context: SessionContext,
    docket_id: str,
) -> IpDeadlineWorkspaceResponse:
    docket = _docket_or_404(session, context=context, docket_id=docket_id)
    company_selected = (
        select(CompanyIpRulePolicy.id)
        .where(
            CompanyIpRulePolicy.company_id == context.company.id,
            CompanyIpRulePolicy.rule_set_id == IpRuleVersion.rule_set_id,
            CompanyIpRulePolicy.active_rule_version_id == IpRuleVersion.id,
        )
        .correlate(IpRuleVersion)
        .exists()
    )
    rule_rows = list(
        session.execute(
            select(IpRuleSet, IpRuleVersion, company_selected)
            .join(IpRuleVersion, IpRuleVersion.rule_set_id == IpRuleSet.id)
            .where(IpRuleSet.company_id == context.company.id)
            .order_by(IpRuleSet.key, IpRuleVersion.version.desc())
        ).all()
    )
    calendar_rows = list(
        session.execute(
            select(LegalWorkingCalendar, LegalWorkingCalendarVersion)
            .join(
                LegalWorkingCalendarVersion,
                LegalWorkingCalendarVersion.calendar_id == LegalWorkingCalendar.id,
            )
            .where(LegalWorkingCalendar.company_id == context.company.id)
            .order_by(LegalWorkingCalendar.key, LegalWorkingCalendarVersion.version.desc())
        ).all()
    )
    deadlines = list(
        session.scalars(
            select(IpDeadline)
            .where(
                IpDeadline.company_id == context.company.id,
                IpDeadline.docket_id == docket_id,
            )
            .order_by(IpDeadline.created_at.desc())
        ).all()
    )
    today = company_today(context.company)
    assignments_by_deadline: dict[str, list[IpResponsibilityAssignment]] = {}
    if deadlines:
        deadline_ids = [row.id for row in deadlines]
        for item in session.scalars(
            select(IpResponsibilityAssignment)
            .where(IpResponsibilityAssignment.deadline_id.in_(deadline_ids))
            .order_by(IpResponsibilityAssignment.created_at)
        ).all():
            assignments_by_deadline.setdefault(item.deadline_id, []).append(item)

    rules_by_id: dict[str, IpRuleVersion] = {row.id: row for _rule_set, row, _ in rule_rows}
    missing_rule_ids = {
        row.rule_version_id
        for row in deadlines
        if row.rule_version_id and row.rule_version_id not in rules_by_id
    }
    if missing_rule_ids:
        for rule_row in session.scalars(
            select(IpRuleVersion).where(IpRuleVersion.id.in_(missing_rule_ids))
        ).all():
            rules_by_id[rule_row.id] = rule_row

    calendars_by_id: dict[str, LegalWorkingCalendarVersion] = {
        row.id: row for _cal, row in calendar_rows
    }
    missing_calendar_ids = {
        row.calendar_version_id
        for row in deadlines
        if row.calendar_version_id and row.calendar_version_id not in calendars_by_id
    }
    if missing_calendar_ids:
        for cal_row in session.scalars(
            select(LegalWorkingCalendarVersion).where(
                LegalWorkingCalendarVersion.id.in_(missing_calendar_ids)
            )
        ).all():
            calendars_by_id[cal_row.id] = cal_row

    exceptions: list[IpDeadlineExceptionRecord] = []
    for row in deadlines:
        if row.state in {"completed", "superseded", "cancelled"}:
            continue
        assignments = [
            item
            for item in assignments_by_deadline.get(row.id, [])
            if item.effective_until is None
        ]
        kinds: list[str] = []
        if (
            row.is_critical
            and row.result_on
            and row.result_on < today
            and row.state in {"confirmed", "candidate"}
        ):
            kinds.append("overdue")
        if row.is_critical and not assignments:
            kinds.append("unowned")
        if row.is_critical and assignments and not any(item.accepted_at for item in assignments):
            kinds.append("unacknowledged")
        if row.certainty == "conflicting":
            kinds.append("conflicting")
        elif row.certainty in {"uncertain", "unknown"}:
            kinds.append("uncertain")
        rule = rules_by_id.get(row.rule_version_id) if row.rule_version_id else None
        calendar = (
            calendars_by_id.get(row.calendar_version_id) if row.calendar_version_id else None
        )
        if rule is None or rule.status == "disabled":
            kinds.append("rule_disabled")
        elif rule.status == "retired" and row.state in _RULE_CANDIDATE_STATES:
            # Confirmed evidence stays valid after a retirement, but a candidate
            # can no longer be confirmed or recalculated from a retired rule.
            kinds.append("rule_retired")
        if (
            rule is None
            or (rule.effective_until and rule.effective_until < today)
            or calendar is None
            or (calendar.effective_until and calendar.effective_until < today)
        ):
            kinds.append("source_stale")
        if kinds:
            exceptions.append(
                IpDeadlineExceptionRecord(
                    deadline_id=row.id,
                    docket_id=row.docket_id,
                    exception_kinds=kinds,
                    critical=row.is_critical,
                    result_on=row.result_on,
                )
            )
    viewer = _governance_viewer(
        session,
        context=context,
        proposer_ids={
            row.proposed_by_membership_id
            for _rule_set, row, _selected in rule_rows
            if row.status == "candidate" and row.proposed_by_membership_id
        },
    )
    return IpDeadlineWorkspaceResponse(
        docket_id=docket_id,
        rules=[_rule_record(rule_set, row, viewer) for rule_set, row, _ in rule_rows],
        eligible_rule_version_ids=[
            row.id
            for rule_set, row, selected in rule_rows
            if selected and row.status == "active" and rule_set.rule_kind == "deadline"
        ],
        eligible_responsible_membership_ids=_eligible_responsible_membership_ids(
            session, context=context, docket=docket
        ),
        calendars=[_calendar_record(calendar, row, viewer) for calendar, row in calendar_rows],
        deadlines=[
            _deadline_record(
                session,
                row,
                responsibilities=assignments_by_deadline.get(row.id, []),
            )
            for row in deadlines
        ],
        exceptions=exceptions,
        governance=viewer.projection(),
    )


def deadline_dependencies(
    session: Session,
    *,
    context: SessionContext,
    deadline_id: str,
) -> IpDeadlineDependencyResponse:
    """CAL-OPS-06 - explain which inputs produced this deadline's current date.

    Pure read over stored evidence. It never recomputes the date, so a rule or
    calendar that has since changed cannot silently rewrite the explanation. An
    input that can no longer be resolved is reported as unavailable rather than
    omitted, so an incomplete chain is visible instead of looking complete.
    """

    row = session.scalar(
        select(IpDeadline).where(
            IpDeadline.id == deadline_id,
            IpDeadline.company_id == context.company.id,
        )
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Deadline not found.")
    _docket_or_404(session, context=context, docket_id=row.docket_id)

    nodes: list[IpDeadlineDependencyNode] = []
    unavailable: list[str] = []

    def add(kind: str, reference_id, label: str, detail: str | None, available: bool) -> None:
        nodes.append(
            IpDeadlineDependencyNode(
                kind=kind,
                reference_id=reference_id,
                label=label,
                detail=detail,
                available=available,
            )
        )
        if not available:
            unavailable.append(kind)

    # Trigger event
    if row.trigger_event_id:
        event = session.get(IpDocketEvent, row.trigger_event_id)
        if event is None:
            add("trigger_event", row.trigger_event_id, "Trigger event", None, False)
        else:
            add(
                "trigger_event",
                event.id,
                f"{event.event_kind} ({event.source})",
                f"effective {event.effective_at.date().isoformat()}",
                True,
            )
    else:
        add(
            "trigger_event",
            None,
            f"Manual base date ({row.trigger_kind})",
            row.base_date.isoformat() if row.base_date else "no base date recorded",
            row.base_date is not None,
        )

    # Rule version
    rule = session.get(IpRuleVersion, row.rule_version_id)
    if rule is None:
        add("rule_version", row.rule_version_id, "Rule version", None, False)
    else:
        rule_set = session.get(IpRuleSet, rule.rule_set_id)
        add(
            "rule_version",
            rule.id,
            f"{rule_set.key} v{rule.version}" if rule_set else f"rule v{rule.version}",
            f"status {rule.status}; {row.rule_citation}",
            True,
        )

    # Calendar version
    calendar = session.get(LegalWorkingCalendarVersion, row.calendar_version_id)
    if calendar is None:
        add("calendar_version", row.calendar_version_id, "Working calendar", None, False)
    else:
        add(
            "calendar_version",
            calendar.id,
            f"calendar v{calendar.version} ({calendar.timezone})",
            f"status {calendar.status}; {len(calendar.holidays_json or [])} holidays",
            True,
        )

    # Extension, when the stored inputs recorded one
    inputs = row.calculation_inputs_json or {}
    extension_days = inputs.get("extension_days") or 0
    if extension_days:
        add(
            "extension",
            None,
            f"Extension of {extension_days} day(s)",
            "recorded in the stored calculation inputs",
            True,
        )

    # Predecessor deadline chain
    chain: list[str] = []
    seen: set[str] = {row.id}
    cursor = row.supersedes_deadline_id
    while cursor and cursor not in seen:
        seen.add(cursor)
        predecessor = session.get(IpDeadline, cursor)
        if predecessor is None or predecessor.company_id != context.company.id:
            add("predecessor_deadline", cursor, "Superseded deadline", None, False)
            break
        chain.append(predecessor.id)
        add(
            "predecessor_deadline",
            predecessor.id,
            f"Superseded: {predecessor.title}",
            (
                f"was {predecessor.result_on.isoformat()}"
                if predecessor.result_on
                else "no date"
            ),
            True,
        )
        cursor = predecessor.supersedes_deadline_id

    if row.override_reason:
        add(
            "override",
            None,
            "Manual override",
            row.override_reason,
            True,
        )

    return IpDeadlineDependencyResponse(
        deadline_id=row.id,
        docket_id=row.docket_id,
        state=row.state,
        result_on=row.result_on,
        certainty=row.certainty,
        is_critical=row.is_critical,
        engine_version=row.engine_version,
        source_version=row.source_version,
        rule_citation=row.rule_citation,
        explanation=row.explanation,
        nodes=nodes,
        calculation_trace=list(row.calculation_trace_json or []),
        unavailable_inputs=sorted(set(unavailable)),
        superseded_chain=chain,
    )


def preview_deadline_notifications(
    session: Session,
    *,
    context: SessionContext,
    deadline_id: str,
    payload: IpNotificationPreviewRequest,
) -> IpNotificationPreviewResponse:
    """NOTIF preview - show the reminder plan without creating any intent.

    The schedule mirrors ``confirm_deadline`` exactly (09:00 in the deadline's
    timezone, ``offset`` days before the result date) so the preview cannot
    drift from what confirmation would actually enqueue. Recipient eligibility
    is re-derived here rather than assumed, so a member who has lost access
    shows as withheld before anyone relies on the reminder.
    """

    row = session.scalar(
        select(IpDeadline).where(
            IpDeadline.id == deadline_id,
            IpDeadline.company_id == context.company.id,
        )
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Deadline not found.")
    docket = _docket_or_404(session, context=context, docket_id=row.docket_id)

    matter = session.get(Matter, docket.matter_id) if docket.matter_id else None
    zone = ZoneInfo(row.timezone)
    offsets = sorted({int(value) for value in payload.reminder_offsets_days if value >= 0})

    membership_ids = {item.membership_id for item in payload.responsibilities}
    members_by_id = (
        {
            member.id: member
            for member in session.scalars(
                select(CompanyMembership)
                .options(joinedload(CompanyMembership.user))
                .where(
                    CompanyMembership.id.in_(membership_ids),
                    CompanyMembership.company_id == context.company.id,
                )
            ).unique()
        }
        if membership_ids
        else {}
    )
    planned: list[IpNotificationPlanEntry] = []
    withheld = 0
    for item in payload.responsibilities:
        member = members_by_id.get(item.membership_id)
        label = ""
        withheld_reason: str | None = None
        if member is None:
            withheld_reason = "membership_not_found"
        else:
            label = member.user.full_name or member.user.email
            if not member.is_active or not member.user.is_active:
                withheld_reason = "membership_inactive"
            elif not item.accepted:
                withheld_reason = "responsibility_not_acknowledged"
            elif matter is not None and not can_access(
                session,
                context=_recipient_context(actor_context=context, membership=member),
                matter=matter,
            ):
                # UJ-10-EXC-03: a permission change is visible before dispatch.
                withheld_reason = "recipient_lost_access"

        for offset in offsets:
            if row.result_on is None:
                continue
            scheduled = datetime.combine(
                row.result_on - timedelta(days=offset), time(hour=9), tzinfo=zone
            ).astimezone(UTC)
            planned.append(
                IpNotificationPlanEntry(
                    recipient_membership_id=item.membership_id,
                    recipient_label=label,
                    role=item.role,
                    channel="in_app",
                    event_type="ip_deadline_reminder",
                    offset_days=offset,
                    scheduled_for=scheduled,
                    critical=row.is_critical,
                    would_deliver=withheld_reason is None,
                    withheld_reason=withheld_reason,
                )
            )
            if withheld_reason is not None:
                withheld += 1

    planned.sort(key=lambda entry: (entry.scheduled_for, entry.recipient_membership_id))
    return IpNotificationPreviewResponse(
        deadline_id=row.id,
        result_on=row.result_on,
        planned=planned,
        withheld_count=withheld,
    )


def _utc(value: datetime | None) -> datetime | None:
    """Normalize a persisted timestamp to aware UTC.

    ``DateTime(timezone=True)`` round-trips naive on SQLite, so without this the
    status surface would emit a different shape from the preview for the same
    instant. The API contract should not leak backend timezone behaviour.
    """

    if value is None:
        return None
    return value if value.tzinfo else value.replace(tzinfo=UTC)


def deadline_notification_status(
    session: Session,
    *,
    context: SessionContext,
    deadline_id: str,
) -> IpNotificationStatusResponse:
    """NOTIF status - the intents that exist for this deadline and their state."""

    row = session.scalar(
        select(IpDeadline).where(
            IpDeadline.id == deadline_id,
            IpDeadline.company_id == context.company.id,
        )
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Deadline not found.")
    _docket_or_404(session, context=context, docket_id=row.docket_id)

    intents = list(
        session.scalars(
            select(NotificationDeliveryIntent)
            .where(
                NotificationDeliveryIntent.company_id == context.company.id,
                NotificationDeliveryIntent.schedule_source_type == "ip_deadline",
                NotificationDeliveryIntent.schedule_source_id == row.id,
            )
            .order_by(
                NotificationDeliveryIntent.scheduled_for,
                NotificationDeliveryIntent.id,
            )
        ).all()
    )
    entries = [
        IpNotificationStatusEntry(
            intent_id=intent.id,
            recipient_membership_id=intent.recipient_membership_id,
            channel=intent.channel,
            event_type=intent.event_type,
            status=intent.status,
            scheduled_for=_utc(intent.scheduled_for),
            delivered_at=_utc(intent.delivered_at),
            attempts=intent.attempts,
            critical=bool(intent.critical),
            suppression_reason=intent.suppression_reason,
            superseded_by_intent_id=intent.superseded_by_intent_id,
        )
        for intent in intents
    ]
    return IpNotificationStatusResponse(
        deadline_id=row.id,
        intents=entries,
        pending_count=sum(1 for e in entries if e.status in {"pending", "queued", "scheduled"}),
        delivered_count=sum(1 for e in entries if e.delivered_at is not None),
        suppressed_count=sum(1 for e in entries if e.suppression_reason),
    )


__all__ = [
    "activate_calendar_version",
    "activate_rule_version",
    "complete_deadline",
    "confirm_deadline",
    "deadline_impact",
    "deadline_dependencies",
    "deadline_notification_status",
    "deadline_workspace",
    "list_company_rule_policies",
    "override_deadline",
    "preview_deadline_notifications",
    "propose_calendar_version",
    "propose_deadline",
    "propose_rule_version",
    "recalculate_deadline",
    "rule_impact",
    "select_company_rule_version",
    "transition_rule_version",
]
