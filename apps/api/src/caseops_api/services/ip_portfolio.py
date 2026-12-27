"""Trademark portfolio projection for IPLF-030A/B.

The legal rows remain a read-only projection over existing IP owners. IPLF-030B
adds only user-scoped presentation preferences and export-job control records;
neither becomes a second portfolio or legal-record writer.

Access is delegated to the canonical ``visible_ip_dockets_filter`` policy, so a
restricted record a user cannot open is **omitted entirely** rather than shown
as a redacted teaser.
"""

from __future__ import annotations

import hashlib
import hmac
import json
from base64 import b64decode, urlsafe_b64decode, urlsafe_b64encode
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from sqlalchemy import (
    BigInteger,
    Select,
    String,
    and_,
    case,
    cast,
    false,
    func,
    literal,
    or_,
    select,
    union,
    union_all,
)
from sqlalchemy.orm import Session

from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    Client,
    CompanyMembership,
    IpAsset,
    IpDeadline,
    IpDocketEvent,
    IpDocketRecord,
    IpIdentifier,
    IpPartyAndRole,
    IpProceeding,
    IpTrademarkParticularVersion,
    Matter,
    MatterClientAssignment,
    MatterStatus,
    Team,
    TrademarkApplication,
    TrademarkApplicationScope,
    TrademarkRepresentation,
    User,
)
from caseops_api.schemas.ip_portfolio import (
    IpPortfolioCounts,
    IpPortfolioFamily,
    IpPortfolioFamilyMember,
    IpPortfolioFamilyResponse,
    IpPortfolioFilters,
    IpPortfolioListResponse,
    IpPortfolioRow,
)
from caseops_api.services.ip_identifier_rules import normalize_ip_identifier
from caseops_api.services.matter_access import visible_ip_dockets_filter, visible_matters_filter
from caseops_api.services.session_context import SessionContext
from caseops_api.services.tenant_time import company_today

MAX_LIMIT = 200
DEFAULT_LIMIT = 50
MAX_FAMILY_LIMIT = 100
DEFAULT_FAMILY_LIMIT = 25
MAX_EXPORT_ROWS = 50_000
REGISTRY_FRESHNESS_WINDOW = timedelta(hours=24)

PROPRIETOR_ROLES = {"applicant", "owner", "proprietor"}
AGENT_ROLES = {"agent", "attorney", "counsel", "representative"}
TERMINAL_DOCKET_STATUSES: frozenset[str] = frozenset(
    {"archived", "abandoned", "transferred", "retired", "closed"}
)
_SEARCHABLE_DOCKET_STATUSES: tuple[str, ...] = (
    "draft",
    "ready",
    "on_hold",
    "closed",
    "abandoned",
    "retired",
    "transferred",
    "archived",
)

PortfolioCandidate = tuple[TrademarkApplication, IpAsset | None, IpDocketRecord]


def _effective_include_inactive(filters: IpPortfolioFilters) -> bool:
    """Include terminal dockets whenever explicitly requested via flag or status filter."""

    if filters.include_inactive:
        return True
    requested_statuses = {
        value.strip().lower() for value in filters.docket_status if value and value.strip()
    }
    return bool(requested_statuses & TERMINAL_DOCKET_STATUSES)


def _portfolio_query_hits_cte(*, company_id: str, query: str, matter_readable):
    """Build one tenant-scoped CTE of matching application IDs for free-text search.

    Splitting every search target into index-eligible UNION branches lets
    PostgreSQL drive lookups from the GIN trigram and B-tree indexes
    (ix_ip_docket_records_title_trgm, ix_ip_assets_title_trgm,
    ix_ip_parties_party_name_trgm, ix_tm_scopes_specification_trgm,
    ix_ip_identifiers_company_normalized, ix_matters_client_name_trgm,
    ix_clients_name_trgm) so the materialized CTE carries an accurate row
    estimate and downstream joins stay on primary-key index probes.
    """

    cleaned = query.strip()
    lowered = cleaned.lower()
    like = f"%{lowered}%"
    normalized_query = normalize_ip_identifier(cleaned)

    matching_assets = (
        select(
            IpAsset.id.label("asset_id"),
            IpAsset.docket_id.label("docket_id"),
        )
        .where(
            IpAsset.company_id == company_id,
            func.lower(IpAsset.title).like(like),
        )
        .cte(name="ip_portfolio_query_assets")
        .prefix_with("MATERIALIZED", dialect="postgresql")
    )

    docket_branches = [
        select(IpDocketRecord.id.label("docket_id")).where(
            IpDocketRecord.company_id == company_id,
            func.lower(IpDocketRecord.title).like(like),
        ),
        select(IpDocketRecord.id.label("docket_id")).where(
            IpDocketRecord.company_id == company_id,
            IpDocketRecord.id.in_((cleaned, lowered))
            if cleaned != lowered
            else IpDocketRecord.id == lowered,
        ),
        select(matching_assets.c.docket_id.label("docket_id")).where(
            matching_assets.c.docket_id.is_not(None),
        ),
        select(IpPartyAndRole.docket_id.label("docket_id")).where(
            IpPartyAndRole.company_id == company_id,
            IpPartyAndRole.effective_until.is_(None),
            func.lower(IpPartyAndRole.party_name).like(like),
        ),
    ]
    if len(lowered) >= 8 and all(ch in "0123456789abcdef-" for ch in lowered):
        docket_branches.append(
            select(IpDocketRecord.id.label("docket_id")).where(
                IpDocketRecord.company_id == company_id,
                func.lower(IpDocketRecord.id).like(f"{lowered}%"),
            )
        )
    matched_statuses = [
        status_name
        for status_name in _SEARCHABLE_DOCKET_STATUSES
        if lowered == status_name
        or lowered == status_name.replace("_", " ")
        or (
            len(lowered) >= 4
            and (lowered in status_name or lowered in status_name.replace("_", " "))
        )
    ]
    if matched_statuses:
        docket_branches.append(
            select(IpDocketRecord.id.label("docket_id")).where(
                IpDocketRecord.company_id == company_id,
                IpDocketRecord.status.in_(matched_statuses),
            )
        )
    if normalized_query:
        docket_branches.append(
            select(IpIdentifier.docket_id.label("docket_id")).where(
                IpIdentifier.company_id == company_id,
                IpIdentifier.effective_until.is_(None),
                IpIdentifier.superseded_by_identifier_id.is_(None),
                IpIdentifier.normalized_value == normalized_query,
            )
        )

    # When a tenant has one (or very few) lawyers or teams, PostgreSQL clamps
    # the filtered User/Team scan to 1 row and estimates an inner join against
    # low-cardinality matters as matching the whole table, inflating
    # ip_portfolio_query_hits. Repeating the pattern on a Matter-coupled
    # empty-suffix concat keeps the base filter pushed onto User/Team (so zero
    # hits short-circuit immediately) while applying pattern selectivity at the
    # join output so the planner keeps downstream joins index-driven.
    matching_matters = union(
        select(Matter.id.label("matter_id")).where(
            Matter.company_id == company_id,
            func.lower(Matter.client_name).like(like),
        ),
        select(MatterClientAssignment.matter_id.label("matter_id"))
        .join(Client, Client.id == MatterClientAssignment.client_id)
        .where(
            Client.company_id == company_id,
            func.lower(Client.name).like(like),
        ),
        select(Matter.id.label("matter_id"))
        .join(
            CompanyMembership,
            and_(
                CompanyMembership.id == Matter.responsible_lawyer_membership_id,
                CompanyMembership.company_id == company_id,
            ),
        )
        .join(User, User.id == CompanyMembership.user_id)
        .where(
            Matter.company_id == company_id,
            func.lower(User.full_name).like(like),
            func.lower(User.full_name.concat(func.substr(Matter.id, 1, 0))).like(like),
        ),
        select(Matter.id.label("matter_id"))
        .join(
            Team,
            and_(
                Team.id == Matter.team_id,
                Team.company_id == company_id,
            ),
        )
        .where(
            Matter.company_id == company_id,
            func.lower(Team.name).like(like),
            func.lower(Team.name.concat(func.substr(Matter.id, 1, 0))).like(like),
        ),
    ).subquery("ip_portfolio_query_matters")
    docket_branches.append(
        select(IpDocketRecord.id.label("docket_id"))
        .select_from(matching_matters)
        .join(
            Matter,
            and_(
                Matter.id == matching_matters.c.matter_id,
                Matter.company_id == company_id,
            ),
        )
        .join(
            IpDocketRecord,
            and_(
                IpDocketRecord.matter_id == Matter.id,
                IpDocketRecord.matter_id.is_not(None),
                IpDocketRecord.company_id == company_id,
            ),
        )
        .where(
            matter_readable,
        )
    )
    docket_hits = union(*docket_branches).subquery("ip_portfolio_query_dockets")
    docket_app_hits = (
        select(TrademarkApplication.id.label("application_id"))
        .select_from(docket_hits)
        .join(
            TrademarkApplication,
            and_(
                TrademarkApplication.docket_id == docket_hits.c.docket_id,
                TrademarkApplication.company_id == company_id,
            ),
        )
    )
    asset_app_hits = (
        select(TrademarkApplication.id.label("application_id"))
        .select_from(matching_assets)
        .join(
            TrademarkApplication,
            and_(
                TrademarkApplication.asset_id == matching_assets.c.asset_id,
                TrademarkApplication.company_id == company_id,
            ),
        )
    )
    app_branches = [
        docket_app_hits,
        asset_app_hits,
        select(TrademarkApplicationScope.application_id.label("application_id")).where(
            TrademarkApplicationScope.company_id == company_id,
            TrademarkApplicationScope.effective_until.is_(None),
            func.lower(TrademarkApplicationScope.specification).like(like),
        ),
    ]
    if cleaned and all(ch in "0123456789%_" for ch in cleaned):
        app_branches.append(
            select(TrademarkApplicationScope.application_id.label("application_id")).where(
                TrademarkApplicationScope.company_id == company_id,
                TrademarkApplicationScope.effective_until.is_(None),
                func.cast(TrademarkApplicationScope.class_number, String).like(cleaned),
            )
        )
    return (
        union(*app_branches)
        .cte(name="ip_portfolio_query_hits")
        .prefix_with("MATERIALIZED", dialect="postgresql")
    )


@dataclass(frozen=True, slots=True)
class PortfolioExportDateRow:
    application_id: str
    updated_at: datetime
    asset_title: str | None
    docket_title: str
    source_application_on: date | None
    source_renewal_due_on: date | None


def _normalize(values: list[str], *, lower: bool = True) -> list[str]:
    seen: list[str] = []
    for value in values:
        cleaned = value.strip()
        if not cleaned:
            continue
        cleaned = cleaned.lower() if lower else cleaned.upper()
        if cleaned not in seen:
            seen.append(cleaned)
    return seen


def _encode_cursor(updated_at, application_id: str) -> str:
    raw = f"{updated_at.isoformat()}|{application_id}".encode()
    return urlsafe_b64encode(raw).decode()


def _decode_cursor(cursor: str) -> tuple[datetime, str]:
    """Decode an opaque cursor into a comparable timestamp and tie-break id.

    The timestamp must be parsed back into a ``datetime``; comparing the raw
    string against a ``DateTime`` column silently fails to filter on SQLite.
    """

    try:
        raw = urlsafe_b64decode(cursor.encode()).decode()
        timestamp, application_id = raw.split("|", 1)
        parsed = datetime.fromisoformat(timestamp)
    except Exception as exc:  # noqa: BLE001 - opaque cursor is a client contract
        raise HTTPException(status_code=400, detail="Invalid portfolio cursor.") from exc
    if not application_id:
        raise HTTPException(status_code=400, detail="Invalid portfolio cursor.")
    return parsed, application_id


def _family_cursor_scope(*, context, grouping, filters, limit, category_context):
    raw = json.dumps(
        {
            "version": 1,
            "purpose": "ip-portfolio-family",
            "company": context.company.id,
            "member": context.membership.id,
            "grouping": grouping,
            "filters": filters.model_dump(mode="json"),
            "limit": limit,
            "category_context": category_context,
        },
        sort_keys=True,
        separators=(",", ":"),
    ).encode()
    return hashlib.sha256(raw).hexdigest()


def _encode_family_cursor(member_count: int, label: str, family_key: str, *, scope) -> str:
    raw = json.dumps(
        [1, "ip-portfolio-family", scope, member_count, label, family_key],
        ensure_ascii=False,
        separators=(",", ":"),
    ).encode()
    signature = hmac.new(get_settings().auth_secret.encode(), raw, hashlib.sha256).hexdigest()
    return urlsafe_b64encode(raw).decode() + "." + signature


def _decode_family_cursor(cursor: str, *, scope) -> tuple[int, str, str]:
    try:
        if not isinstance(cursor, str) or len(cursor) > 8192:
            raise ValueError
        encoded, signature = cursor.split(".")
        if len(signature) != 64 or any(char not in "0123456789abcdef" for char in signature):
            raise ValueError
        raw = b64decode(encoded.encode("ascii"), altchars=b"-_", validate=True)
        expected = hmac.new(get_settings().auth_secret.encode(), raw, hashlib.sha256).hexdigest()
        if not hmac.compare_digest(signature, expected):
            raise ValueError
        payload = json.loads(raw)
        if not isinstance(payload, list) or len(payload) != 6:
            raise ValueError
        version, purpose, prior_scope, member_count, label, family_key = payload
        if (
            type(version) is not int
            or version != 1
            or purpose != "ip-portfolio-family"
            or not isinstance(prior_scope, str)
            or len(prior_scope) != 64
            or any(char not in "0123456789abcdef" for char in prior_scope)
            or type(member_count) is not int
            or not 1 <= member_count <= 2**63 - 1
            or not isinstance(label, str)
            or len(label) > 1024
            or not isinstance(family_key, str)
            or not 1 <= len(family_key) <= 1024
        ):
            raise ValueError
    except (ValueError, TypeError, UnicodeError, RecursionError) as exc:
        raise HTTPException(status_code=400, detail="Invalid family cursor.") from exc
    if not hmac.compare_digest(prior_scope, scope):
        raise HTTPException(
            status_code=400, detail="Family continuation no longer matches this scope."
        )
    return member_count, label, family_key


def _linked_matter_readable(session: Session, *, context: SessionContext):
    """Whether the reader may open the Matter this IP docket is linked to.

    IP docket access does not inherit Matter access, so a person can hold a
    record whose Matter is walled or restricted against them. A Matter's
    client is that Matter's fact (SEC-038): the portfolio shows it, groups on
    it, filters by it and searches it only where this holds, so a person kept
    off a Matter can neither read its client from a mark nor confirm one by
    name. It is the Matter policy itself, composed on the joined Matter row,
    and covers the client name typed on the Matter as well as linked clients.
    """
    return visible_matters_filter(session, context=context)


def _primary_client_expressions(company_id: str, *, matter_readable):
    """Return stable primary-client expressions without multiplying Matter rows.

    A record whose Matter the reader cannot open has no family key, so the
    group-by-client view counts it with the records that have no client.
    """

    assignment_order = (
        MatterClientAssignment.is_primary.desc(),
        MatterClientAssignment.created_at,
        MatterClientAssignment.id,
    )
    primary_client_id = (
        select(MatterClientAssignment.client_id)
        .join(Client, Client.id == MatterClientAssignment.client_id)
        .where(
            MatterClientAssignment.matter_id == IpDocketRecord.matter_id,
            Client.company_id == company_id,
        )
        .order_by(*assignment_order)
        .limit(1)
        .correlate(IpDocketRecord)
        .scalar_subquery()
    )
    primary_client_name = (
        select(Client.name)
        .join(
            MatterClientAssignment,
            MatterClientAssignment.client_id == Client.id,
        )
        .where(
            MatterClientAssignment.matter_id == IpDocketRecord.matter_id,
            Client.company_id == company_id,
        )
        .order_by(*assignment_order)
        .limit(1)
        .correlate(IpDocketRecord)
        .scalar_subquery()
    )
    legacy_name = func.trim(func.coalesce(Matter.client_name, ""))
    legacy_key = case(
        (legacy_name != "", literal("legacy:") + func.lower(legacy_name)),
        else_=None,
    )
    # The gate comes first and each seek is named once, so a record whose
    # Matter is closed to the reader runs no seek, and an open one runs one.
    family_key = case(
        (matter_readable, func.coalesce(primary_client_id, legacy_key)),
        else_=None,
    )
    label = case(
        (matter_readable, func.coalesce(primary_client_name, legacy_name)),
        else_="",
    )
    return family_key, label


def _confirmed_registry_sync_conditions():
    return (
        IpDocketEvent.company_id == TrademarkApplication.company_id,
        IpDocketEvent.docket_id == IpDocketRecord.id,
        IpDocketEvent.source == "registry_sync",
        IpDocketEvent.candidate_status == "confirmed",
    )


def _latest_registry_sync_at():
    return (
        select(func.max(IpDocketEvent.entered_at))
        .where(*_confirmed_registry_sync_conditions())
        .correlate(TrademarkApplication, IpDocketRecord)
        .scalar_subquery()
    )


def _confirmed_registry_sync_exists(*conditions):
    return (
        select(IpDocketEvent.id)
        .where(*_confirmed_registry_sync_conditions(), *conditions)
        .correlate(TrademarkApplication, IpDocketRecord)
        .exists()
    )


def _primary_application_identifier():
    """Return the current primary number owned by the projected application."""

    return (
        select(IpIdentifier.raw_value)
        .where(
            IpIdentifier.company_id == TrademarkApplication.company_id,
            IpIdentifier.application_id == TrademarkApplication.id,
            IpIdentifier.identifier_kind == "application",
            IpIdentifier.is_primary.is_(True),
            IpIdentifier.effective_until.is_(None),
            IpIdentifier.superseded_by_identifier_id.is_(None),
        )
        .order_by(IpIdentifier.created_at.desc(), IpIdentifier.id.desc())
        .limit(1)
        .correlate(TrademarkApplication)
        .scalar_subquery()
    )


def _primary_application_identifiers(
    session: Session,
    *,
    company_id: str,
    application_ids: list[str],
) -> dict[str, str]:
    if not application_ids:
        return {}
    rows = session.execute(
        select(IpIdentifier.application_id, IpIdentifier.raw_value)
        .where(
            IpIdentifier.company_id == company_id,
            IpIdentifier.application_id.in_(application_ids),
            IpIdentifier.identifier_kind == "application",
            IpIdentifier.is_primary.is_(True),
            IpIdentifier.effective_until.is_(None),
            IpIdentifier.superseded_by_identifier_id.is_(None),
        )
        .order_by(
            IpIdentifier.application_id,
            IpIdentifier.created_at.desc(),
            IpIdentifier.id.desc(),
        )
    ).all()
    result: dict[str, str] = {}
    for application_id, raw_value in rows:
        if application_id is not None:
            result.setdefault(application_id, raw_value)
    return result


def _registry_state_predicate(state: str):
    # B4-ADJ-44: PostgreSQL estimates "(scalar subquery) IS NULL" at 0.5%, which
    # planned the unavailable filter as one docket and rescanned the portfolio
    # per docket. entered_at is non-null, so these EXISTS forms are exactly the
    # max(entered_at) comparisons: none, any at or after the threshold, or some
    # but none at or after it.
    threshold = datetime.now(UTC) - REGISTRY_FRESHNESS_WINDOW
    fresh = IpDocketEvent.entered_at >= threshold
    if state == "current":
        return _confirmed_registry_sync_exists(fresh)
    if state == "stale":
        return and_(
            _confirmed_registry_sync_exists(),
            ~_confirmed_registry_sync_exists(fresh),
        )
    if state == "unavailable":
        return ~_confirmed_registry_sync_exists()
    # No per-docket provider-failure owner exists before IPLF-043B. A caller
    # asking for failures therefore gets an empty scope, never a fabricated 0.
    return false()


def _scoped_query(
    session: Session,
    *,
    context: SessionContext,
    filters: IpPortfolioFilters,
    tracker_settings: dict | None = None,
) -> Select:
    """Company-scoped, access-filtered application rows joined to mark/docket."""

    statement = (
        select(TrademarkApplication, IpAsset, IpDocketRecord)
        .join(IpDocketRecord, IpDocketRecord.id == TrademarkApplication.docket_id)
        .outerjoin(IpAsset, IpAsset.id == TrademarkApplication.asset_id)
        .outerjoin(
            Matter,
            and_(
                Matter.id == IpDocketRecord.matter_id,
                Matter.company_id == context.company.id,
            ),
        )
        .where(
            TrademarkApplication.company_id == context.company.id,
            IpDocketRecord.company_id == context.company.id,
            IpDocketRecord.archived_by_matter_disposal.is_(False),
            visible_ip_dockets_filter(session, context=context),
            # Operational visibility is part of the SQL scope, not a
            # post-pagination filter.  Applying it after LIMIT can return an
            # empty page and discard the cursor even when later live records
            # exist.  Missing linked Matters fail closed; unlinked IP dockets
            # remain valid portfolio records.
            or_(
                IpDocketRecord.matter_id.is_(None),
                and_(
                    Matter.id.is_not(None),
                    Matter.is_active.is_(True),
                    Matter.status.in_(
                        [
                            MatterStatus.INTAKE.value,
                            MatterStatus.ACTIVE.value,
                            MatterStatus.ON_HOLD.value,
                        ]
                    ),
                ),
            ),
        )
    )
    # One gate for every read of the linked Matter's own facts (its client,
    # responsible lawyer and team), built once so the whole statement judges
    # the Matter at one instant.
    matter_readable = _linked_matter_readable(session, context=context)
    if not _effective_include_inactive(filters):
        statement = statement.where(
            TrademarkApplication.is_active.is_(True),
            IpDocketRecord.is_active.is_(True),
        )
    if filters.matter_id:
        statement = statement.where(IpDocketRecord.matter_id == filters.matter_id)
    if filters.client:
        client_terms = _normalize(filters.client)
        linked_client_match = (
            select(MatterClientAssignment.id)
            .join(Client, Client.id == MatterClientAssignment.client_id)
            .where(
                MatterClientAssignment.matter_id == Matter.id,
                Client.company_id == context.company.id,
                func.lower(Client.name).in_(client_terms),
            )
            .exists()
        )
        statement = statement.where(
            matter_readable,
            or_(
                func.lower(func.coalesce(Matter.client_name, "")).in_(client_terms),
                linked_client_match,
            ),
        )
    if filters.proprietor:
        proprietor_terms = _normalize(filters.proprietor)
        statement = statement.where(
            select(IpPartyAndRole.id)
            .where(
                IpPartyAndRole.company_id == context.company.id,
                IpPartyAndRole.docket_id == IpDocketRecord.id,
                func.lower(IpPartyAndRole.role_kind).in_(PROPRIETOR_ROLES),
                func.lower(IpPartyAndRole.party_name).in_(proprietor_terms),
                IpPartyAndRole.effective_until.is_(None),
            )
            .exists()
        )
    if filters.nice_class:
        statement = statement.where(
            select(TrademarkApplicationScope.id)
            .where(
                TrademarkApplicationScope.company_id == context.company.id,
                TrademarkApplicationScope.application_id == TrademarkApplication.id,
                TrademarkApplicationScope.class_number.in_(filters.nice_class),
                TrademarkApplicationScope.effective_until.is_(None),
            )
            .exists()
        )
    if filters.responsible_membership_id:
        statement = statement.where(
            matter_readable,
            Matter.responsible_lawyer_membership_id.in_(filters.responsible_membership_id),
        )
    if filters.team_id:
        statement = statement.where(matter_readable, Matter.team_id.in_(filters.team_id))
    if filters.jurisdiction:
        statement = statement.where(
            func.upper(TrademarkApplication.jurisdiction).in_(
                _normalize(filters.jurisdiction, lower=False)
            )
        )
    if filters.office:
        statement = statement.where(TrademarkApplication.office.in_(filters.office))
    if filters.filing_phase:
        statement = statement.where(
            TrademarkApplication.filing_phase.in_(_normalize(filters.filing_phase))
        )
    if filters.asset_kind:
        statement = statement.where(IpAsset.asset_kind.in_(_normalize(filters.asset_kind)))
    if filters.docket_status:
        statement = statement.where(IpDocketRecord.status.in_(_normalize(filters.docket_status)))
    if filters.deadline_state:
        deadline_states = set(_normalize(filters.deadline_state))
        deadline_predicates = []
        if "open" in deadline_states:
            deadline_predicates.append(IpDeadline.state.in_(("confirmed", "overdue")))
        if "unconfirmed" in deadline_states:
            deadline_predicates.append(IpDeadline.state.in_(("candidate", "provisional")))
        if "overdue" in deadline_states:
            deadline_predicates.append(
                and_(
                    IpDeadline.state.in_(("confirmed", "overdue")),
                    IpDeadline.result_on.is_not(None),
                    IpDeadline.result_on < company_today(context.company),
                )
            )
        statement = statement.where(
            select(IpDeadline.id)
            .where(
                IpDeadline.company_id == context.company.id,
                IpDeadline.docket_id == IpDocketRecord.id,
                or_(*deadline_predicates) if deadline_predicates else false(),
            )
            .exists()
        )
    if filters.opposition_only:
        statement = statement.where(
            select(IpProceeding.id)
            .where(
                IpProceeding.company_id == context.company.id,
                IpProceeding.docket_id == IpDocketRecord.id,
                IpProceeding.application_id == TrademarkApplication.id,
                IpProceeding.proceeding_kind == "opposition",
            )
            .exists()
        )
    if filters.registry_sync_state:
        statement = statement.where(
            or_(*[_registry_state_predicate(state) for state in filters.registry_sync_state])
        )
    if filters.query and filters.query.strip():
        query_hits = _portfolio_query_hits_cte(
            company_id=context.company.id,
            query=filters.query,
            matter_readable=matter_readable,
        )
        statement = statement.join(
            query_hits,
            query_hits.c.application_id == TrademarkApplication.id,
        )
    if any(
        (
            filters.application_date_from,
            filters.application_date_to,
            filters.renewal_due_from,
            filters.renewal_due_to,
            filters.renewal_tracker_state,
        )
    ):
        from caseops_api.db.models import IpPortfolioRenewalSeries
        from caseops_api.services import ip_renewal_tracker
        from caseops_api.services.ip_coverage_read import _TERMINAL_DOCKET_STATUSES
        from caseops_api.services.ip_portfolio_dates import current_date_facts
        from caseops_api.services.ip_renewal_tracker_read import (
            category_predicates,
            tracker_source_facts,
        )

        has_active_application = not _effective_include_inactive(filters)
        if filters.renewal_tracker_state and tracker_settings is None:
            # Preserve fail-closed 503 validation on corrupt workspace renewal policy.
            tracker_settings = ip_renewal_tracker.policy(session, company=context.company)
        # When filtering active applications strictly for "missing" renewal dates,
        # source_stop_reason_expression(..., has_active_application=True) always
        # short-circuits to NULL whenever renewal_due_on IS NULL. Filtering out
        # terminal dockets before scoped_apps and joining IpPortfolioRenewalSeries
        # directly inside ip_portfolio_fact_match avoids the ip_tracker_stopped
        # stage and all ip_renewal_terms/ip_deadlines subqueries with 100% identical
        # results.
        missing_only_active = (
            bool(filters.renewal_tracker_state)
            and set(filters.renewal_tracker_state) == {"missing"}
            and has_active_application
        )
        if missing_only_active:
            statement = statement.where(IpDocketRecord.status.not_in(_TERMINAL_DOCKET_STATUSES))

        # Hoist the authorized per-application scope once so neither
        # current_date_facts nor the outer portfolio/family query re-evaluates
        # the full ACL and multi-table search pipeline a second time.
        scoped_apps = (
            statement.with_only_columns(
                TrademarkApplication.id.label("application_id"),
                IpDocketRecord.id.label("docket_id"),
            )
            .order_by(None)
            .cte(name="ip_portfolio_scoped_apps")
            .prefix_with("MATERIALIZED", dialect="postgresql")
        )
        scoped_docket_candidates = select(scoped_apps.c.docket_id.label("docket_id"))
        if filters.renewal_tracker_state and not missing_only_active:
            facts = tracker_source_facts(
                scoped_docket_candidates,
                company_id=context.company.id,
                has_active_application=has_active_application,
            )
        else:
            dates = current_date_facts(scoped_docket_candidates, company_id=context.company.id)
            facts = select(dates).subquery()
        conditions = []
        for expression, lower, upper in (
            (facts.c.application_on, filters.application_date_from, filters.application_date_to),
            (facts.c.renewal_due_on, filters.renewal_due_from, filters.renewal_due_to),
        ):
            if lower:
                conditions.append(expression >= lower.isoformat())
            if upper:
                conditions.append(expression <= upper.isoformat())
        match_source = facts
        if missing_only_active:
            match_source = facts.outerjoin(
                IpPortfolioRenewalSeries,
                and_(
                    IpPortfolioRenewalSeries.company_id == context.company.id,
                    IpPortfolioRenewalSeries.docket_id == facts.c.docket_id,
                ),
            )
            conditions.append(
                and_(
                    facts.c.renewal_due_on.is_(None),
                    or_(
                        IpPortfolioRenewalSeries.cancelled_at.is_(None),
                        IpPortfolioRenewalSeries.cancellation_reason.in_(
                            ("source_overdue", "missing_date")
                        ),
                    ),
                )
            )
        elif filters.renewal_tracker_state:
            match_source = facts.join(
                IpDocketRecord,
                and_(
                    IpDocketRecord.id == facts.c.docket_id,
                    IpDocketRecord.company_id == context.company.id,
                ),
            ).outerjoin(
                IpPortfolioRenewalSeries,
                and_(
                    IpPortfolioRenewalSeries.company_id == IpDocketRecord.company_id,
                    IpPortfolioRenewalSeries.docket_id == IpDocketRecord.id,
                ),
            )
            predicates = category_predicates(
                session=session,
                context=context,
                settings=tracker_settings,
                due=facts.c.renewal_due_on,
                stop_reason=facts.c.stop_reason,
            )
            conditions.append(or_(*(predicates[key] for key in filters.renewal_tracker_state)))
        # B4-ADJ-42: the fact columns come from a materialized CTE and have no
        # statistics, so filtering them directly estimated ~1 docket (0.5% per
        # IS NULL or date range) and planned per-docket rescans of the portfolio.
        # Evaluate the same predicates as one boolean per docket instead; an
        # unanalyzed boolean filter is estimated at 50%, keeping the join linear.
        # NULL still excludes a docket exactly as the WHERE clause did. The stage
        # must stay MATERIALIZED: PostgreSQL inlines a CTE referenced once and
        # would push the boolean back down onto the unanalyzed fact columns.
        matched = (
            select(facts.c.docket_id, and_(*conditions).label("fact_filters_match"))
            .select_from(match_source)
            .cte(name="ip_portfolio_fact_match", nesting=True)
            .prefix_with("MATERIALIZED", dialect="postgresql")
        )
        statement = (
            select(TrademarkApplication, IpAsset, IpDocketRecord)
            .select_from(scoped_apps)
            .join(matched, matched.c.docket_id == scoped_apps.c.docket_id)
            .join(
                TrademarkApplication,
                and_(
                    TrademarkApplication.id == scoped_apps.c.application_id,
                    TrademarkApplication.company_id == context.company.id,
                ),
            )
            .join(
                IpDocketRecord,
                and_(
                    IpDocketRecord.id == scoped_apps.c.docket_id,
                    IpDocketRecord.company_id == context.company.id,
                ),
            )
            .outerjoin(
                IpAsset,
                and_(
                    IpAsset.id == TrademarkApplication.asset_id,
                    IpAsset.company_id == context.company.id,
                ),
            )
            .outerjoin(
                Matter,
                and_(
                    Matter.id == IpDocketRecord.matter_id,
                    Matter.company_id == context.company.id,
                ),
            )
            .where(matched.c.fact_filters_match)
        )
    return statement


def _deadline_counts(
    session: Session, *, company_id: str, docket_ids: list[str], today: date
) -> dict:
    if not docket_ids:
        return {}
    rows = session.execute(
        select(
            IpDeadline.docket_id,
            func.count().filter(IpDeadline.state.in_(("confirmed", "overdue"))),
            func.count().filter(IpDeadline.state.in_(("candidate", "provisional"))),
            func.count().filter(
                IpDeadline.state.in_(("confirmed", "overdue")),
                IpDeadline.result_on.is_not(None),
                IpDeadline.result_on < today,
            ),
        )
        .where(
            IpDeadline.company_id == company_id,
            IpDeadline.docket_id.in_(docket_ids),
        )
        .group_by(IpDeadline.docket_id)
    ).all()
    return {row[0]: (int(row[1]), int(row[2]), int(row[3])) for row in rows}


def _portfolio_details(
    session: Session,
    *,
    company_id: str,
    application_ids: list[str],
    docket_ids: list[str],
    today: date,
) -> dict[str, dict[str, list]]:
    details = {
        application_id: {
            "application_numbers": [],
            "opposition_numbers": [],
            "nice_classes": [],
            "goods_services": [],
            "representation_kinds": [],
            "proprietors": [],
            "agents": [],
            "provenance": ["CaseOps legal record"],
        }
        for application_id in application_ids
    }
    if not application_ids:
        return details

    docket_to_applications: dict[str, list[str]] = {}
    for application_id, docket_id in session.execute(
        select(TrademarkApplication.id, TrademarkApplication.docket_id).where(
            TrademarkApplication.company_id == company_id,
            TrademarkApplication.id.in_(application_ids),
        )
    ):
        docket_to_applications.setdefault(docket_id, []).append(application_id)

    for identifier in session.scalars(
        select(IpIdentifier).where(
            IpIdentifier.company_id == company_id,
            IpIdentifier.docket_id.in_(docket_ids),
            IpIdentifier.effective_until.is_(None),
            IpIdentifier.superseded_by_identifier_id.is_(None),
        )
    ):
        targets = (
            [identifier.application_id]
            if identifier.application_id in details
            else docket_to_applications.get(identifier.docket_id, [])
        )
        if identifier.identifier_kind == "application":
            field = "application_numbers"
        elif identifier.identifier_kind == "opposition":
            field = "opposition_numbers"
        else:
            continue
        for target in targets:
            bucket = details[target]
            if identifier.raw_value not in bucket[field]:
                bucket[field].append(identifier.raw_value)
            provenance = f"Identifier: {identifier.source}"
            if provenance not in bucket["provenance"]:
                bucket["provenance"].append(provenance)

    for scope in session.scalars(
        select(TrademarkApplicationScope).where(
            TrademarkApplicationScope.company_id == company_id,
            TrademarkApplicationScope.application_id.in_(application_ids),
            TrademarkApplicationScope.effective_from <= today,
            or_(
                TrademarkApplicationScope.effective_until.is_(None),
                TrademarkApplicationScope.effective_until >= today,
            ),
        )
    ):
        bucket = details[scope.application_id]
        if scope.class_number not in bucket["nice_classes"]:
            bucket["nice_classes"].append(scope.class_number)
        if scope.specification not in bucket["goods_services"]:
            bucket["goods_services"].append(scope.specification)
        provenance = f"Class scope: {scope.source}"
        if provenance not in bucket["provenance"]:
            bucket["provenance"].append(provenance)

    for representation in session.scalars(
        select(TrademarkRepresentation).where(
            TrademarkRepresentation.company_id == company_id,
            TrademarkRepresentation.application_id.in_(application_ids),
        )
    ):
        kinds = details[representation.application_id]["representation_kinds"]
        if representation.representation_kind not in kinds:
            kinds.append(representation.representation_kind)

    for party in session.scalars(
        select(IpPartyAndRole).where(
            IpPartyAndRole.company_id == company_id,
            IpPartyAndRole.docket_id.in_(docket_ids),
            IpPartyAndRole.effective_from <= today,
            or_(
                IpPartyAndRole.effective_until.is_(None),
                IpPartyAndRole.effective_until >= today,
            ),
        )
    ):
        role = party.role_kind.casefold()
        if role in AGENT_ROLES:
            field = "agents"
        elif role in PROPRIETOR_ROLES:
            field = "proprietors"
        else:
            continue
        for target in docket_to_applications.get(party.docket_id, []):
            if party.party_name not in details[target][field]:
                details[target][field].append(party.party_name)
            provenance = f"Party: {party.source}"
            if provenance not in details[target]["provenance"]:
                details[target]["provenance"].append(provenance)

    for particulars in session.scalars(
        select(IpTrademarkParticularVersion)
        .join(
            IpDocketRecord,
            and_(
                IpDocketRecord.id == IpTrademarkParticularVersion.docket_id,
                IpDocketRecord.company_id == IpTrademarkParticularVersion.company_id,
                IpDocketRecord.current_version == IpTrademarkParticularVersion.version,
            ),
        )
        .where(
            IpTrademarkParticularVersion.company_id == company_id,
            IpTrademarkParticularVersion.docket_id.in_(docket_ids),
        )
    ):
        for target in docket_to_applications.get(particulars.docket_id, []):
            bucket = details[target]
            if particulars.mark_kind not in bucket["representation_kinds"]:
                bucket["representation_kinds"].append(particulars.mark_kind)
            for scope in particulars.classes_json or []:
                class_number = scope.get("class_number")
                specification = scope.get("specification")
                if isinstance(class_number, int) and class_number not in bucket["nice_classes"]:
                    bucket["nice_classes"].append(class_number)
                if isinstance(specification, str) and specification not in bucket["goods_services"]:
                    bucket["goods_services"].append(specification)
            for party in particulars.parties_json or []:
                role = str(party.get("role", "")).casefold()
                name = party.get("name")
                if role in PROPRIETOR_ROLES and isinstance(name, str):
                    if name not in bucket["proprietors"]:
                        bucket["proprietors"].append(name)
            agent_name = (particulars.agent_json or {}).get("name")
            if isinstance(agent_name, str) and agent_name not in bucket["agents"]:
                bucket["agents"].append(agent_name)
            provenance = f"Docket particulars: version {particulars.version}"
            if provenance not in bucket["provenance"]:
                bucket["provenance"].append(provenance)

    for bucket in details.values():
        for key in bucket:
            bucket[key] = sorted(bucket[key])
    return details


def _matter_details(
    session: Session,
    *,
    context: SessionContext,
    matter_ids: list[str],
) -> dict[str, dict[str, str | None]]:
    if not matter_ids:
        return {}
    company_id = context.company.id
    # A Matter's client, responsible lawyer and team are named only to a
    # reader who can open the Matter (SEC-038). For anyone else they read as
    # a Matter that has none.
    readable_column = _linked_matter_readable(session, context=context).label("readable")
    readable = [
        matter
        for matter, shown in session.execute(
            select(Matter, readable_column).where(
                Matter.company_id == company_id, Matter.id.in_(matter_ids)
            )
        )
        if shown
    ]
    details = {
        matter.id: {
            "client_name": matter.client_name,
            "responsible_membership_id": matter.responsible_lawyer_membership_id,
            "responsible_lawyer": None,
            "team_id": matter.team_id,
            "team_name": None,
        }
        for matter in readable
    }
    for matter_id, client_name in session.execute(
        select(MatterClientAssignment.matter_id, Client.name)
        .join(Client, Client.id == MatterClientAssignment.client_id)
        .where(
            MatterClientAssignment.matter_id.in_(matter_ids),
            MatterClientAssignment.is_primary.is_(True),
            Client.company_id == company_id,
        )
    ):
        if matter_id in details:
            details[matter_id]["client_name"] = client_name
    membership_ids = {
        value["responsible_membership_id"]
        for value in details.values()
        if value["responsible_membership_id"]
    }
    if membership_ids:
        for membership_id, full_name in session.execute(
            select(CompanyMembership.id, User.full_name)
            .join(User, User.id == CompanyMembership.user_id)
            .where(
                CompanyMembership.company_id == company_id,
                CompanyMembership.id.in_(membership_ids),
            )
        ):
            for value in details.values():
                if value["responsible_membership_id"] == membership_id:
                    value["responsible_lawyer"] = full_name
    team_ids = {value["team_id"] for value in details.values() if value["team_id"]}
    if team_ids:
        team_names = dict(
            session.execute(
                select(Team.id, Team.name).where(
                    Team.company_id == company_id,
                    Team.id.in_(team_ids),
                )
            ).all()
        )
        for value in details.values():
            value["team_name"] = team_names.get(value["team_id"])
    return details


def _registry_sync_details(
    session: Session,
    *,
    company_id: str,
    docket_ids: list[str],
) -> dict[str, tuple[str, datetime | None]]:
    latest_by_docket = dict(
        session.execute(
            select(IpDocketEvent.docket_id, func.max(IpDocketEvent.entered_at))
            .where(
                IpDocketEvent.company_id == company_id,
                IpDocketEvent.docket_id.in_(docket_ids),
                IpDocketEvent.source == "registry_sync",
                IpDocketEvent.candidate_status == "confirmed",
            )
            .group_by(IpDocketEvent.docket_id)
        ).all()
    )
    threshold = datetime.now(UTC) - REGISTRY_FRESHNESS_WINDOW
    result: dict[str, tuple[str, datetime | None]] = {}
    for docket_id in docket_ids:
        latest = latest_by_docket.get(docket_id)
        if latest is None:
            result[docket_id] = ("unavailable", None)
            continue
        aware = latest if latest.tzinfo else latest.replace(tzinfo=UTC)
        result[docket_id] = ("current" if aware >= threshold else "stale", latest)
    return result


def _portfolio_counts(
    session: Session,
    *,
    context: SessionContext,
    statement: Select,
) -> tuple[IpPortfolioCounts, datetime | None, datetime | None]:
    projection = (
        statement.with_only_columns(
            TrademarkApplication.id.label("application_id"),
            IpDocketRecord.id.label("docket_id"),
            _primary_application_identifier().label("primary_identifier"),
            TrademarkApplication.source_pending_identifier_allocation.label("pending_identifier"),
            TrademarkApplication.office.label("office"),
            TrademarkApplication.jurisdiction.label("jurisdiction"),
            TrademarkApplication.updated_at.label("record_updated_at"),
            IpAsset.id.label("asset_id"),
            IpAsset.title.label("asset_title"),
            _latest_registry_sync_at().label("registry_last_success_at"),
        )
        .order_by(None)
        .subquery()
    )
    complete = and_(
        projection.c.asset_id.is_not(None),
        func.trim(func.coalesce(projection.c.asset_title, "")) != "",
        projection.c.primary_identifier.is_not(None),
        projection.c.pending_identifier.is_(False),
        func.trim(func.coalesce(projection.c.office, "")) != "",
        func.trim(func.coalesce(projection.c.jurisdiction, "")) != "",
    )
    today = company_today(context.company)
    unconfirmed_dockets = select(IpDeadline.docket_id).where(
        IpDeadline.company_id == context.company.id,
        IpDeadline.state.in_(("candidate", "provisional")),
    )
    overdue_dockets = select(IpDeadline.docket_id).where(
        IpDeadline.company_id == context.company.id,
        IpDeadline.state.in_(("confirmed", "overdue")),
        IpDeadline.result_on.is_not(None),
        IpDeadline.result_on < today,
    )
    freshness_threshold = datetime.now(UTC) - REGISTRY_FRESHNESS_WINDOW
    (
        total,
        complete_records,
        unconfirmed,
        overdue,
        stale,
        synchronized,
        latest_record_updated_at,
        latest_registry_success_at,
    ) = session.execute(
        select(
            func.count(),
            func.count().filter(complete),
            func.count().filter(projection.c.docket_id.in_(unconfirmed_dockets)),
            func.count().filter(projection.c.docket_id.in_(overdue_dockets)),
            func.count().filter(
                and_(
                    projection.c.registry_last_success_at.is_not(None),
                    projection.c.registry_last_success_at < freshness_threshold,
                )
            ),
            func.count().filter(projection.c.registry_last_success_at.is_not(None)),
            func.max(projection.c.record_updated_at),
            func.max(projection.c.registry_last_success_at),
        ).select_from(projection)
    ).one()
    total = int(total or 0)
    complete_records = int(complete_records or 0)
    synchronized = int(synchronized or 0)
    return (
        IpPortfolioCounts(
            total=total,
            complete_records=complete_records,
            incomplete_records=total - complete_records,
            unconfirmed_deadline_records=int(unconfirmed or 0),
            overdue_records=int(overdue or 0),
            stale_sync_records=int(stale or 0),
            synchronized_records=synchronized,
            sync_failure_records=None,
            registry_sync_state="available" if synchronized else "unavailable",
        ),
        latest_record_updated_at,
        latest_registry_success_at,
    )


def _incomplete_reasons(
    application: TrademarkApplication,
    asset: IpAsset | None,
    primary_identifier: str | None,
) -> list[str]:
    reasons: list[str] = []
    if asset is None:
        reasons.append("missing_mark")
    elif not (asset.title or "").strip():
        reasons.append("missing_mark_title")
    if not primary_identifier:
        reasons.append("missing_identifier")
    if application.source_pending_identifier_allocation:
        reasons.append("pending_identifier_allocation")
    if not application.office:
        reasons.append("missing_office")
    if not application.jurisdiction:
        reasons.append("missing_jurisdiction")
    return reasons


def _ordered_portfolio_query(statement: Select, *, cursor: str | None = None) -> Select:
    page = statement.order_by(
        TrademarkApplication.updated_at.desc(), TrademarkApplication.id.desc()
    )
    if cursor:
        timestamp, application_id = _decode_cursor(cursor)
        page = page.where(
            or_(
                TrademarkApplication.updated_at < timestamp,
                (TrademarkApplication.updated_at == timestamp)
                & (TrademarkApplication.id < application_id),
            )
        )

    return page


def _select_portfolio_page(
    session: Session,
    *,
    context: SessionContext,
    filters: IpPortfolioFilters,
    limit: int,
    cursor: str | None,
) -> tuple[Select, list[PortfolioCandidate], bool]:
    if not 1 <= limit <= MAX_LIMIT:
        raise HTTPException(status_code=400, detail="limit must be between 1 and 200.")
    statement = _scoped_query(session, context=context, filters=filters)
    page = _ordered_portfolio_query(statement, cursor=cursor)
    candidates = [
        (application, asset, docket)
        for application, asset, docket in session.execute(page.limit(limit + 1))
    ]
    return statement, candidates[:limit], len(candidates) > limit


def _portfolio_rows(
    session: Session,
    *,
    context: SessionContext,
    visible: list[PortfolioCandidate],
) -> list[IpPortfolioRow]:
    application_ids = [application.id for application, _asset, _docket in visible]
    docket_ids = [docket.id for _a, _s, docket in visible]
    matter_ids = list({docket.matter_id for _a, _s, docket in visible if docket.matter_id})
    today = company_today(context.company)
    deadlines = _deadline_counts(
        session, company_id=context.company.id, docket_ids=docket_ids, today=today
    )
    details = _portfolio_details(
        session,
        company_id=context.company.id,
        application_ids=application_ids,
        docket_ids=docket_ids,
        today=today,
    )
    primary_identifiers = _primary_application_identifiers(
        session,
        company_id=context.company.id,
        application_ids=application_ids,
    )
    matters = _matter_details(
        session,
        context=context,
        matter_ids=matter_ids,
    )
    registry_sync = _registry_sync_details(
        session,
        company_id=context.company.id,
        docket_ids=docket_ids,
    )

    rows: list[IpPortfolioRow] = []
    from caseops_api.services.ip_renewals import portfolio_source_renewal_details

    source_renewals = portfolio_source_renewal_details(
        session,
        context=context,
        docket_ids=docket_ids,
    )
    from caseops_api.services.ip_portfolio_dates import page_source_details

    date_details, source_statuses = page_source_details(
        session, company_id=context.company.id, docket_ids=docket_ids
    )
    for application, asset, docket in visible:
        open_count, unconfirmed, overdue = deadlines.get(docket.id, (0, 0, 0))
        primary_identifier = primary_identifiers.get(application.id)
        reasons = _incomplete_reasons(application, asset, primary_identifier)
        detail = details[application.id]
        matter_detail = matters.get(docket.matter_id or "", {})
        registry_state, registry_at = registry_sync[docket.id]
        rows.append(
            IpPortfolioRow(
                application_id=application.id,
                docket_id=docket.id,
                matter_id=docket.matter_id,
                asset_id=application.asset_id,
                asset_kind=asset.asset_kind if asset else None,
                asset_title=asset.title if asset else None,
                asset_jurisdiction=asset.jurisdiction if asset else None,
                docket_title=docket.title,
                docket_status=docket.status,
                primary_identifier=primary_identifier,
                application_numbers=detail["application_numbers"],
                opposition_numbers=detail["opposition_numbers"],
                nice_classes=detail["nice_classes"],
                goods_services=detail["goods_services"],
                representation_kinds=detail["representation_kinds"],
                proprietors=detail["proprietors"],
                agents=detail["agents"],
                **{
                    **source_renewals.get(docket.id, {}),
                    **{
                        key: value
                        for key, value in date_details.get(docket.id, {}).items()
                        if key != "docket_id"
                    },
                    **source_statuses.get(docket.id, {}),
                },
                client_name=matter_detail.get("client_name"),
                responsible_lawyer=matter_detail.get("responsible_lawyer"),
                responsible_membership_id=matter_detail.get("responsible_membership_id"),
                team_name=matter_detail.get("team_name"),
                team_id=matter_detail.get("team_id"),
                office=application.office,
                jurisdiction=application.jurisdiction,
                filing_phase=application.filing_phase,
                is_active=bool(application.is_active and docket.is_active),
                lifecycle_version=application.lifecycle_version,
                pending_identifier_allocation=(application.source_pending_identifier_allocation),
                record_complete=not reasons,
                incomplete_reasons=reasons,
                open_deadline_count=open_count,
                unconfirmed_deadline_count=unconfirmed,
                overdue_deadline_count=overdue,
                registry_sync_state=registry_state,
                registry_last_success_at=registry_at,
                provenance=detail["provenance"],
                application_created_at=application.created_at,
                updated_at=application.updated_at,
            )
        )

    return rows


def portfolio_export_manifest(
    session: Session,
    *,
    context: SessionContext,
    filters: IpPortfolioFilters,
    row_limit: int,
) -> tuple[list[tuple[str, datetime]], bool]:
    """Select the existing preview manifest order without display hydration."""
    if not 1 <= row_limit <= MAX_EXPORT_ROWS:
        raise HTTPException(status_code=400, detail="row_limit must be between 1 and 50000.")
    statement = _scoped_query(session, context=context, filters=filters).with_only_columns(
        TrademarkApplication.id, TrademarkApplication.updated_at, maintain_column_froms=True
    )
    candidates = list(session.execute(_ordered_portfolio_query(statement).limit(row_limit + 1)))
    return (
        [(application_id, updated_at) for application_id, updated_at in candidates[:row_limit]],
        len(candidates) > row_limit,
    )


def portfolio_export_page(
    session: Session,
    *,
    context: SessionContext,
    filters: IpPortfolioFilters,
    columns: list[str],
    limit: int,
    cursor: str | None = None,
) -> tuple[list[PortfolioExportDateRow] | list[IpPortfolioRow], str | None]:
    """Hydrate validated export columns without computing list-only statistics."""
    _statement, visible, has_more = _select_portfolio_page(
        session, context=context, filters=filters, limit=limit, cursor=cursor
    )
    next_cursor = (
        _encode_cursor(visible[-1][0].updated_at, visible[-1][0].id)
        if has_more and visible else None
    )
    selected = set(columns)
    if selected and selected <= {"mark", "application_date", "renewal_due_date"}:
        from caseops_api.services.ip_portfolio_dates import page_date_details

        dates = (
            page_date_details(
                session,
                company_id=context.company.id,
                docket_ids=list({docket.id for _application, _asset, docket in visible}),
            )
            if selected & {"application_date", "renewal_due_date"} else {}
        )
        return [
            PortfolioExportDateRow(
                application_id=application.id,
                updated_at=application.updated_at,
                asset_title=asset.title if asset else None,
                docket_title=docket.title,
                source_application_on=dates.get(docket.id, {}).get("source_application_on"),
                source_renewal_due_on=dates.get(docket.id, {}).get("source_renewal_due_on"),
            )
            for application, asset, docket in visible
        ], next_cursor
    return _portfolio_rows(session, context=context, visible=visible), next_cursor


def list_ip_portfolio(
    session: Session,
    *,
    context: SessionContext,
    filters: IpPortfolioFilters,
    limit: int = DEFAULT_LIMIT,
    cursor: str | None = None,
    include_total: bool = True,
) -> IpPortfolioListResponse:
    statement, visible, has_more = _select_portfolio_page(
        session, context=context, filters=filters, limit=limit, cursor=cursor
    )
    rows = _portfolio_rows(session, context=context, visible=visible)
    if include_total:
        counts, latest_record_updated_at, latest_registry_success_at = _portfolio_counts(
            session,
            context=context,
            statement=statement,
        )
    else:
        counts = None
        latest_record_updated_at = None
        latest_registry_success_at = None
    next_cursor = (
        _encode_cursor(rows[-1].updated_at, rows[-1].application_id) if has_more and rows else None
    )
    return IpPortfolioListResponse(
        rows=rows,
        counts=counts,
        filters=filters,
        limit=limit,
        next_cursor=next_cursor,
        latest_record_updated_at=latest_record_updated_at,
        latest_registry_success_at=latest_registry_success_at,
    )


def list_ip_portfolio_families(
    session: Session,
    *,
    context: SessionContext,
    grouping: str,
    filters: IpPortfolioFilters,
    limit: int = DEFAULT_FAMILY_LIMIT,
    cursor: str | None = None,
) -> IpPortfolioFamilyResponse:
    """IP-PROS-11 — group related applications without merging their identity.

    Grouping is presentational. Each member keeps its own application id,
    identifier, office, jurisdiction, filing phase and lifecycle version, and a
    family deliberately exposes no shared phase, deadline or identifier.
    """

    if grouping not in {"mark", "client"}:
        raise HTTPException(status_code=400, detail="grouping must be 'mark' or 'client'.")
    if limit < 1 or limit > MAX_FAMILY_LIMIT:
        raise HTTPException(
            status_code=422,
            detail=f"Family limit must be between 1 and {MAX_FAMILY_LIMIT}.",
        )

    from caseops_api.services import ip_renewal_tracker

    category_context = None
    if filters.renewal_tracker_state:
        settings = ip_renewal_tracker.policy(session, company=context.company)
        category_context = {
            "policy": settings,
            "local_day": ip_renewal_tracker._now()
            .astimezone(ZoneInfo(settings["timezone"]))
            .date()
            .isoformat(),
        }
    scope = _family_cursor_scope(
        context=context,
        grouping=grouping,
        filters=filters,
        limit=limit,
        category_context=category_context,
    )
    continuation = _decode_family_cursor(cursor, scope=scope) if cursor else None
    statement = _scoped_query(
        session,
        context=context,
        filters=filters,
        tracker_settings=category_context["policy"] if category_context else None,
    )
    if grouping == "mark":
        family_key_expression = TrademarkApplication.asset_id
        family_label_expression = func.coalesce(IpAsset.title, "")
    else:
        family_key_expression, family_label_expression = _primary_client_expressions(
            context.company.id,
            matter_readable=_linked_matter_readable(session, context=context),
        )

    # Materialise the authorized (application, family_key, family_label) projection
    # once so paging, member selection and ungrouped counts never re-run the
    # portfolio ACL, search and source-fact pipeline three times per request.
    scoped_members = (
        statement.with_only_columns(
            TrademarkApplication.id.label("application_id"),
            family_key_expression.label("family_key"),
            family_label_expression.label("family_label"),
        )
        .order_by(None)
        .cte(name="ip_portfolio_family_members")
        .prefix_with("MATERIALIZED", dialect="postgresql")
    )

    member_count_expression = func.count(scoped_members.c.application_id)
    label_sort_expression = func.lower(func.coalesce(scoped_members.c.family_label, ""))
    family_statement = (
        select(
            scoped_members.c.family_key.label("family_key"),
            scoped_members.c.family_label.label("family_label"),
            label_sort_expression.label("family_sort_label"),
            member_count_expression.label("member_count"),
        )
        .select_from(scoped_members)
        .where(scoped_members.c.family_key.is_not(None))
        .group_by(scoped_members.c.family_key, scoped_members.c.family_label)
    )
    if continuation:
        cursor_count, cursor_label, cursor_key = continuation
        family_statement = family_statement.having(
            or_(
                member_count_expression < cursor_count,
                and_(
                    member_count_expression == cursor_count,
                    label_sort_expression > cursor_label,
                ),
                and_(
                    member_count_expression == cursor_count,
                    label_sort_expression == cursor_label,
                    scoped_members.c.family_key > cursor_key,
                ),
            )
        )
    paged_subquery = (
        family_statement.order_by(
            member_count_expression.desc(),
            label_sort_expression,
            scoped_members.c.family_key,
        )
        .limit(limit + 1)
        .subquery("ip_portfolio_paged_families")
    )
    ranked_families = (
        select(
            paged_subquery.c.family_key,
            paged_subquery.c.family_label,
            paged_subquery.c.family_sort_label,
            paged_subquery.c.member_count,
            func.row_number()
            .over(
                order_by=(
                    paged_subquery.c.member_count.desc(),
                    paged_subquery.c.family_sort_label,
                    paged_subquery.c.family_key,
                )
            )
            .label("family_rank"),
        )
        .select_from(paged_subquery)
        .cte(name="ip_portfolio_ranked_families")
        .prefix_with("MATERIALIZED", dialect="postgresql")
    )
    selected_family_keys = (
        select(ranked_families.c.family_key)
        .select_from(ranked_families)
        .where(ranked_families.c.family_rank <= limit)
    )
    family_branch = select(
        literal("family").label("row_kind"),
        cast(ranked_families.c.family_rank, BigInteger).label("family_rank"),
        cast(ranked_families.c.family_key, String).label("family_key"),
        cast(ranked_families.c.family_label, String).label("family_label"),
        cast(ranked_families.c.family_sort_label, String).label("family_sort_label"),
        cast(ranked_families.c.member_count, BigInteger).label("member_count"),
        cast(literal(None), String).label("application_id"),
    ).select_from(ranked_families)
    member_branch = (
        select(
            literal("member").label("row_kind"),
            cast(literal(0), BigInteger).label("family_rank"),
            cast(scoped_members.c.family_key, String).label("family_key"),
            cast(literal(None), String).label("family_label"),
            cast(literal(None), String).label("family_sort_label"),
            cast(literal(0), BigInteger).label("member_count"),
            cast(scoped_members.c.application_id, String).label("application_id"),
        )
        .select_from(scoped_members)
        .where(scoped_members.c.family_key.in_(selected_family_keys))
    )
    ungrouped_branch = (
        select(
            literal("ungrouped").label("row_kind"),
            cast(literal(0), BigInteger).label("family_rank"),
            cast(literal(None), String).label("family_key"),
            cast(literal(None), String).label("family_label"),
            cast(literal(None), String).label("family_sort_label"),
            cast(func.count(scoped_members.c.application_id), BigInteger).label("member_count"),
            cast(literal(None), String).label("application_id"),
        )
        .select_from(scoped_members)
        .where(scoped_members.c.family_key.is_(None))
    )
    combined_rows = list(
        session.execute(union_all(family_branch, member_branch, ungrouped_branch)).all()
    )
    family_rows = sorted(
        (row for row in combined_rows if row.row_kind == "family"),
        key=lambda row: int(row.family_rank),
    )
    has_more = len(family_rows) > limit
    family_rows = family_rows[:limit]
    ungrouped = next(
        (int(row.member_count or 0) for row in combined_rows if row.row_kind == "ungrouped"),
        0,
    )
    family_key_by_app_id = {
        row.application_id: row.family_key
        for row in combined_rows
        if row.row_kind == "member" and row.application_id and row.family_key
    }
    selected_app_ids = sorted(family_key_by_app_id)
    if selected_app_ids:
        loaded = list(
            session.execute(
                select(TrademarkApplication, IpAsset, IpDocketRecord)
                .join(IpDocketRecord, IpDocketRecord.id == TrademarkApplication.docket_id)
                .outerjoin(IpAsset, IpAsset.id == TrademarkApplication.asset_id)
                .where(
                    TrademarkApplication.company_id == context.company.id,
                    IpDocketRecord.company_id == context.company.id,
                    TrademarkApplication.id.in_(selected_app_ids),
                )
                .order_by(TrademarkApplication.id)
            ).all()
        )
        visible = [
            (application, asset, docket, family_key_by_app_id[application.id])
            for application, asset, docket in loaded
        ]
    else:
        visible = []

    deadlines = _deadline_counts(
        session,
        company_id=context.company.id,
        docket_ids=[docket.id for _a, _s, docket, _family_key in visible],
        today=company_today(context.company),
    )
    primary_identifiers = _primary_application_identifiers(
        session,
        company_id=context.company.id,
        application_ids=[application.id for application, _asset, _docket, _family_key in visible],
    )

    grouped: dict[str, dict] = {}
    labels_by_key = {row.family_key: row.family_label or "" for row in family_rows}
    for application, _asset, docket, key in visible:
        label = labels_by_key[key]
        open_count, _unconfirmed, overdue = deadlines.get(docket.id, (0, 0, 0))
        bucket = grouped.setdefault(key, {"label": label, "members": []})
        if not bucket["label"]:
            bucket["label"] = label
        bucket["members"].append(
            IpPortfolioFamilyMember(
                application_id=application.id,
                docket_id=docket.id,
                asset_id=application.asset_id,
                office=application.office,
                jurisdiction=application.jurisdiction,
                filing_phase=application.filing_phase,
                lifecycle_version=application.lifecycle_version,
                primary_identifier=primary_identifiers.get(application.id),
                open_deadline_count=open_count,
                overdue_deadline_count=overdue,
            )
        )

    family_by_key = {
        key: IpPortfolioFamily(
            grouping=grouping,
            family_key=key,
            label=bucket["label"],
            member_count=len(bucket["members"]),
            distinct_jurisdictions=sorted(
                {m.jurisdiction for m in bucket["members"] if m.jurisdiction}
            ),
            distinct_filing_phases=sorted({m.filing_phase for m in bucket["members"]}),
            members=sorted(
                bucket["members"], key=lambda m: (m.jurisdiction or "", m.application_id)
            ),
        )
        for key, bucket in grouped.items()
    }
    families = [
        family_by_key[row.family_key] for row in family_rows if row.family_key in family_by_key
    ]
    next_cursor = None
    if has_more and family_rows:
        last = family_rows[-1]
        next_cursor = _encode_family_cursor(
            int(last.member_count),
            last.family_sort_label,
            last.family_key,
            scope=scope,
        )
    if category_context is not None:
        # Do not seal a page whose time-dependent predicate crossed a local day.
        local_day = (
            ip_renewal_tracker._now()
            .astimezone(ZoneInfo(category_context["policy"]["timezone"]))
            .date()
            .isoformat()
        )
        if local_day != category_context["local_day"]:
            raise HTTPException(status_code=400, detail="Family filter day changed; reload.")
    return IpPortfolioFamilyResponse(
        grouping=grouping,
        families=families,
        ungrouped_member_count=ungrouped,
        limit=limit,
        next_cursor=next_cursor,
    )


__all__ = [
    "list_ip_portfolio",
    "list_ip_portfolio_families",
    "portfolio_export_manifest",
    "portfolio_export_page",
]
