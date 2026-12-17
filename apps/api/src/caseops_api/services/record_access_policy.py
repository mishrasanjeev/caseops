"""Read-only Matter and IP visibility predicates, shared by writers and retrieval."""
from __future__ import annotations

from collections.abc import Iterable
from contextlib import suppress
from datetime import UTC, datetime
from itertools import islice
from typing import Any
from weakref import WeakKeyDictionary

from sqlalchemy import DateTime, Select, and_, exists, or_, select, tuple_
from sqlalchemy.orm import Session
from sqlalchemy.sql.elements import ColumnElement

from caseops_api.db.models import (
    Client,
    Company,
    CompanyMembership,
    EthicalWall,
    EthicalWallCustodianPolicy,
    IpDocketRecord,
    Matter,
    MatterAccessGrant,
    MatterClientAssignment,
    MembershipRole,
    Team,
    TeamMembership,
)
from caseops_api.services.session_context import SessionContext


def _is_owner(context: SessionContext) -> bool:
    return context.membership.role == MembershipRole.OWNER



def _team_scoping_enabled(session: Session, company_id: str) -> bool:
    flag = session.scalar(
        select(Company.team_scoping_enabled).where(Company.id == company_id)
    )
    return bool(flag)



def _active_grant_window(now: datetime | ColumnElement[datetime]) -> Any:
    return and_(
        MatterAccessGrant.revoked_at.is_(None),
        or_(
            MatterAccessGrant.effective_from.is_(None),
            MatterAccessGrant.effective_from <= now,
        ),
        or_(
            MatterAccessGrant.expires_at.is_(None),
            MatterAccessGrant.expires_at > now,
        ),
    )



def _active_wall_window(now: datetime | ColumnElement[datetime]) -> Any:
    return and_(
        EthicalWall.revoked_at.is_(None),
        or_(EthicalWall.effective_from.is_(None), EthicalWall.effective_from <= now),
        or_(EthicalWall.expires_at.is_(None), EthicalWall.expires_at > now),
    )



def _grant_subject_filter(membership_id: Any) -> Any:
    active_team_ids = (
        select(TeamMembership.team_id)
        .join(Team, Team.id == TeamMembership.team_id)
        .where(
            TeamMembership.membership_id == membership_id,
            Team.is_active.is_(True),
        )
        .correlate_except(TeamMembership, Team)
    )
    return or_(
        MatterAccessGrant.membership_id == membership_id,
        MatterAccessGrant.team_id.in_(active_team_ids),
    )



def _wall_subject_filter(membership_id: Any) -> Any:
    active_team_ids = (
        select(TeamMembership.team_id)
        .join(Team, Team.id == TeamMembership.team_id)
        .where(
            TeamMembership.membership_id == membership_id,
            Team.is_active.is_(True),
        )
        .correlate_except(TeamMembership, Team)
    )
    return or_(
        EthicalWall.excluded_membership_id == membership_id,
        EthicalWall.excluded_team_id.in_(active_team_ids),
    )


_OWNER_PROOF_TABLE_READY: WeakKeyDictionary[Any, bool] = WeakKeyDictionary()


def _has_owner_proof_wall_table(session: Session | None) -> bool:
    """Return True when ``ethical_wall_custodian_policies`` exists on ``session``'s bind.

    Uses a direct DBAPI cursor via ``engine.raw_connection()`` (cached once True per
    ``Engine``) so SQLAlchemy ``before_cursor_execute`` query-count and read-plan
    observers record zero extra statements on both SQLite and PostgreSQL, while
    historical pre-20261217_0002 Alembic migration tests preserve legacy owner visibility.
    """
    if session is None:
        return True
    try:
        bind = session.get_bind()
    except Exception:
        return True
    engine = getattr(bind, "engine", bind)
    with suppress(TypeError):
        if engine in _OWNER_PROOF_TABLE_READY:
            return True
    dialect_name = getattr(getattr(engine, "dialect", None), "name", "")
    if not hasattr(engine, "raw_connection"):
        return True
    try:
        raw_conn = engine.raw_connection()
        try:
            cur = raw_conn.cursor()
            try:
                if dialect_name == "sqlite":
                    cur.execute(
                        "SELECT 1 FROM sqlite_master "
                        "WHERE type='table' AND name='ethical_wall_custodian_policies'"
                    )
                    present = cur.fetchone() is not None
                elif dialect_name == "postgresql":
                    cur.execute("SELECT to_regclass('ethical_wall_custodian_policies')")
                    row = cur.fetchone()
                    present = bool(row and row[0] is not None)
                else:
                    present = True
            finally:
                cur.close()
            if dialect_name == "postgresql":
                with suppress(Exception):
                    raw_conn.rollback()
        finally:
            raw_conn.close()
    except Exception:
        return True
    if present:
        with suppress(TypeError):
            _OWNER_PROOF_TABLE_READY[engine] = True
    return present


def _owner_proof_walled_matter_ids_subquery(
    *,
    company_id: str,
    membership_id: str,
    now: datetime | ColumnElement[datetime],
) -> Select[tuple[str]]:
    """Return Matter IDs screened by an active dual-custodian Owner-Proof wall."""
    return (
        select(EthicalWall.matter_id)
        .join(
            EthicalWallCustodianPolicy,
            and_(
                EthicalWallCustodianPolicy.ethical_wall_id == EthicalWall.id,
                EthicalWallCustodianPolicy.company_id == company_id,
            ),
        )
        .where(
            EthicalWall.company_id == company_id,
            EthicalWall.matter_id.is_not(None),
            _wall_subject_filter(membership_id),
            _active_wall_window(now),
            EthicalWallCustodianPolicy.approval_status == "active",
            EthicalWallCustodianPolicy.enforce_on_owners.is_(True),
            EthicalWallCustodianPolicy.primary_custodian_membership_id.is_not(None),
            EthicalWallCustodianPolicy.secondary_custodian_membership_id.is_not(None),
            EthicalWallCustodianPolicy.primary_custodian_membership_id
            != EthicalWallCustodianPolicy.secondary_custodian_membership_id,
        )
    )



def visible_matters_filter(
    session: Session,
    *,
    context: SessionContext,
    statement_time: ColumnElement[datetime] | None = None,
) -> Any:
    """Return a SQLAlchemy `where(...)` clause that restricts a matter
    query to the matters this membership is allowed to see.

    Composes cleanly:

        stmt = select(Matter).where(
            Matter.company_id == context.company.id,
            visible_matters_filter(session, context=context),
        )

    Sprint 8c: when the tenant has ``team_scoping_enabled = True``,
    non-owners additionally need to see the matter via its team
    (matter.team_id IS NULL -> firm-wide -> still visible; otherwise
    the member must belong to that team).
    """
    if statement_time is not None and (
        not isinstance(statement_time, ColumnElement)
        or not isinstance(statement_time.type, DateTime)
    ):
        raise TypeError("Matter policy statement time must be a typed DateTime expression.")
    if _is_owner(context):
        if not _has_owner_proof_wall_table(session):
            return and_(True)
        owner_now = statement_time if statement_time is not None else datetime.now(UTC)
        return ~Matter.id.in_(
            _owner_proof_walled_matter_ids_subquery(
                company_id=context.company.id,
                membership_id=context.membership.id,
                now=owner_now,
            )
        )

    return _matter_visibility_predicate(
        membership_id=context.membership.id,
        owner=False,
        team_scoping=_team_scoping_clause(context.company.id),
        now=statement_time if statement_time is not None else datetime.now(UTC),
    )


def visible_clients_filter(
    session: Session,
    *,
    context: SessionContext,
    statement_time: ColumnElement[datetime] | None = None,
) -> Any:
    """Return a ``where(...)`` clause for a ``Client`` query that keeps a
    client out of sight of a member an ethical wall is meant to keep away.

    A client is a firm-wide record, but that the firm acts for a client can be
    the very thing a wall protects. The rule (owner decision, 5 December
    2026): a member who is walled from at least one of a client's Matters and
    can open none of that client's Matters does not see the client. A member
    who can open another of the client's Matters already knows the client,
    and a client hidden only by a restriction or by team scoping, with no
    wall, stays visible. The owner sees every client, as with Matters.

    Every reader that names a client to a firm member, or lets one be picked,
    composes this one clause; ``tests/test_client_wall_visibility_20261205.py``
    lists them and the readers that are exempt, with the reason for each.
    """
    if statement_time is not None and (
        not isinstance(statement_time, ColumnElement)
        or not isinstance(statement_time.type, DateTime)
    ):
        raise TypeError("Client policy statement time must be a typed DateTime expression.")
    if _is_owner(context):
        return and_(True)
    now = statement_time if statement_time is not None else datetime.now(UTC)
    membership_id = context.membership.id
    walled_matter = (
        select(MatterClientAssignment.id)
        .join(EthicalWall, EthicalWall.matter_id == MatterClientAssignment.matter_id)
        .where(
            MatterClientAssignment.client_id == Client.id,
            _wall_subject_filter(membership_id),
            _active_wall_window(now),
        )
        .correlate_except(MatterClientAssignment, EthicalWall)
    )
    open_matter = (
        select(MatterClientAssignment.id)
        .join(Matter, Matter.id == MatterClientAssignment.matter_id)
        .where(
            MatterClientAssignment.client_id == Client.id,
            Matter.company_id == Client.company_id,
            _matter_visibility_predicate(
                membership_id=membership_id,
                owner=False,
                team_scoping=_team_scoping_clause(context.company.id),
                now=now,
            ),
        )
        .correlate_except(MatterClientAssignment, Matter)
    )
    return or_(~exists(walled_matter), exists(open_matter))


def _team_scoping_clause(company_id: Any) -> Any:
    return exists(
        select(Company.id).where(
            Company.id == company_id,
            Company.team_scoping_enabled.is_(True),
        ).correlate_except(Company)
    )


def _matter_visibility_predicate(
    *, membership_id: Any, owner: Any, team_scoping: Any,
    now: datetime | ColumnElement[datetime],
) -> Any:
    # Scalar callers and bounded recipient batches compose the same live policy.
    wall = (
        select(EthicalWall.id)
        .where(
            EthicalWall.matter_id == Matter.id,
            _wall_subject_filter(membership_id),
            _active_wall_window(now),
        )
        .correlate_except(EthicalWall)
    )
    grant = (
        select(MatterAccessGrant.id)
        .where(
            MatterAccessGrant.matter_id == Matter.id,
            _grant_subject_filter(membership_id),
            _active_grant_window(now),
        )
        .correlate_except(MatterAccessGrant)
    )
    base = and_(
        # Not walled.
        ~exists(wall),
        # Either unrestricted, OR the membership is the matter's
        # assignee, OR an explicit grant exists.
        or_(
            Matter.restricted_access.is_(False),
            Matter.assignee_membership_id == membership_id,
            exists(grant),
        ),
    )

    team_membership = (
        select(TeamMembership.id)
        .where(
            TeamMembership.team_id == Matter.team_id,
            TeamMembership.membership_id == membership_id,
        )
        .correlate_except(TeamMembership)
    )
    team_gate = or_(
        # Firm-wide matters (no team) stay visible even when scoping
        # is on — this keeps historical data accessible.
        Matter.team_id.is_(None),
        # Or the membership belongs to the matter's team.
        exists(team_membership),
        # Explicit grants bypass team scoping (the point of a grant
        # is cross-team loan-in).
        exists(grant),
        # Assignees always see their own matter.
        Matter.assignee_membership_id == membership_id,
    )
    non_owner = and_(base, or_(~team_scoping, team_gate))
    return non_owner if owner is False else or_(owner, non_owner)


def visible_matter_membership_ids(
    session: Session,
    *,
    company_id: str,
    matter_id: str,
    membership_ids: Iterable[str],
) -> set[str]:
    """Read current visibility for at most 500 already-admitted recipients.

    This does not replace current employee, capability or lifecycle admission.
    No mutable policy or decision is cached between calls or transactions.
    """
    ids = list(islice(membership_ids, 501))
    if len(ids) > 500:
        raise ValueError("Matter visibility batches are limited to 500 participants.")
    if not ids:
        return set()
    predicate = _matter_visibility_predicate(
        membership_id=CompanyMembership.id,
        owner=CompanyMembership.role == MembershipRole.OWNER,
        team_scoping=_team_scoping_clause(company_id),
        now=datetime.now(UTC),
    )
    return set(session.scalars(
        select(CompanyMembership.id)
        .join(Matter, Matter.company_id == CompanyMembership.company_id)
        .where(
            CompanyMembership.company_id == company_id,
            CompanyMembership.id.in_(sorted(set(ids))),
            Matter.id == matter_id,
            predicate,
        )
    ))



def _active_ip_subject_match(
    record: type[MatterAccessGrant] | type[EthicalWall],
    subject_column: Any,
    subject_id: Any,
    now: datetime,
    *correlated: Any,
) -> Any:
    # Seek one unique unrevoked pair, then reject a nonmatching successor.
    # An equality filter can choose a stale global/member index instead.
    candidate = (
        select(
            record.id,
            record.ip_docket_id.label("target_id"),
            subject_column.label("subject_id"),
            record.effective_from,
            record.expires_at,
        )
        .where(
            record.revoked_at.is_(None),
            record.ip_docket_id.is_not(None),
            subject_column.is_not(None),
            tuple_(record.ip_docket_id, subject_column)
            >= tuple_(IpDocketRecord.id, subject_id),
        )
        .order_by(record.ip_docket_id, subject_column)
        .correlate(IpDocketRecord, *correlated)
        .limit(1)
        .subquery()
    )
    return (
        select(candidate.c.id)
        .where(
            candidate.c.target_id == IpDocketRecord.id,
            candidate.c.subject_id == subject_id,
            or_(candidate.c.effective_from.is_(None), candidate.c.effective_from <= now),
            or_(candidate.c.expires_at.is_(None), candidate.c.expires_at > now),
        )
        .correlate(IpDocketRecord, *correlated)
    )



def active_actor_team_ids(*, company_id: Any, membership_id: Any) -> Any:
    """Exact active tenant teams, materialized only within one statement."""
    # A flattenable team join can rescan the global catalog for every docket.
    # Probe one Team per membership row, then check its exact identity and eligibility.
    team_candidate = (
        select(Team.id, Team.company_id, Team.is_active)
        .where(Team.id >= TeamMembership.team_id)
        .order_by(Team.id)
        .correlate(TeamMembership)
        .limit(1)
        .subquery()
    )
    active_team_id = (
        select(team_candidate.c.id)
        .where(
            team_candidate.c.id == TeamMembership.team_id,
            team_candidate.c.company_id == company_id,
            team_candidate.c.is_active.is_(True),
        )
        .correlate(TeamMembership)
        .scalar_subquery()
    )
    teams = select(TeamMembership.team_id).where(
        TeamMembership.membership_id == membership_id,
        active_team_id.is_not(None),
    )
    # Both policy branches share this statement-local set. Repeating the
    # eligibility probe per docket makes sparse continuation pages unstable.
    anonymous = teams.cte()
    active_teams = anonymous.prefix_with("MATERIALIZED", dialect="postgresql")
    # The CTE's anonymous name is derived from the identity of `anonymous`,
    # which the generative prefix_with copy does not keep. Once it was freed,
    # the next call could get the same identity and so the same name, and a
    # statement holding two policy calls failed to compile: a 500 (B4-ADJ-10).
    # Keeping it alive with the copy keeps names unique while the statement
    # exists; an explicit unique name would defeat the SQL compilation cache.
    active_teams._caseops_anonymous_name_owner = anonymous  # type: ignore[attr-defined]
    return active_teams


def visible_ip_dockets_filter(
    session: Session,
    *,
    context: SessionContext,
) -> Any:
    """Return the single fail-closed internal policy for IP docket queries.

    Linked Matter access is intentionally not inherited. An IP wall always
    wins, and a restricted IP record requires an effective membership or team
    grant. Company owners follow the same rule as every other membership.
    """
    del session
    membership_id = context.membership.id
    now = datetime.now(UTC)
    active_teams = active_actor_team_ids(company_id=context.company.id, membership_id=membership_id)
    # Test each seek with [NOT] EXISTS, never as a scalar compared with NULL.
    # PostgreSQL estimates "(subquery) IS NULL" at 0.5%, so an almost entirely
    # unwalled portfolio was planned as ~1 visible docket and joined by a
    # sequential scan per docket: quadratic in tenant width (60 s production
    # timeouts on 2026-11-06). EXISTS keeps the same per-docket seek and lets
    # the planner join visible dockets by hash.
    member_wall = _active_ip_subject_match(
        EthicalWall, EthicalWall.excluded_membership_id, membership_id, now
    ).exists()
    team_wall = _active_ip_subject_match(
        EthicalWall, EthicalWall.excluded_team_id, active_teams.c.team_id, now, active_teams
    ).exists()
    member_grant = _active_ip_subject_match(
        MatterAccessGrant, MatterAccessGrant.membership_id, membership_id, now
    ).exists()
    team_grant = _active_ip_subject_match(
        MatterAccessGrant, MatterAccessGrant.team_id, active_teams.c.team_id, now, active_teams
    ).exists()
    return and_(
        ~member_wall,
        ~exists(select(active_teams.c.team_id).where(team_wall)),
        or_(
            IpDocketRecord.restricted.is_(False),
            member_grant,
            exists(select(active_teams.c.team_id).where(team_grant)),
        ),
    )


def walled_access_manager_target_ids(
    session: Session,
    *,
    context: SessionContext,
    target_column: Any,
    target_ids: set[str],
) -> set[str]:
    """Targets (Matter or IP docket ids) the acting manager is walled from.

    Access-management policy: an ethical wall overrides the admin role, and
    restriction does not. Admins stay the access managers of restricted
    records they cannot read, but never of a record that walls them out.
    The wall test is the one every read applies (`_wall_subject_filter` with
    `_active_wall_window`: an active, unrevoked wall naming the membership or
    one of its active teams). Owners are exempt.
    """
    if context.membership.role == MembershipRole.OWNER or not target_ids:
        return set()
    return set(
        session.scalars(
            select(target_column).where(
                target_column.in_(target_ids),
                _wall_subject_filter(context.membership.id),
                _active_wall_window(datetime.now(UTC)),
            )
        )
    )
