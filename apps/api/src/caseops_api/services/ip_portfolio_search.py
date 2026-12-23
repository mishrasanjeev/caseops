"""Shared current docket, mark, identifier, and party search without version-history scans."""

from sqlalchemy import and_, func, or_, select, union

from caseops_api.db.models import (
    IpAsset,
    IpDocketRecord,
    IpIdentifier,
    IpPartyAndRole,
    TrademarkApplication,
    TrademarkInternationalRegistration,
)
from caseops_api.services.ip_identifier_rules import normalize_ip_identifier


def portfolio_target_search_dockets_cte(
    *,
    company_id,
    query: str,
    include_party_search: bool = False,
    substring_identifier_search: bool = False,
    cte_name: str = "ip_tracker_query_hits",
):
    """Build one tenant-scoped CTE of matching docket IDs using index-eligible UNION branches.

    Matches the exact semantics of ``portfolio_target_search_predicate`` while
    allowing PostgreSQL to drive searches from ``ix_ip_docket_records_title_trgm``,
    ``ix_ip_assets_title_trgm``, ``ix_ip_identifiers_company_normalized``, and
    ``ix_ip_parties_party_name_trgm`` instead of scanning every docket in the tenant.
    """

    cleaned = query.strip()
    like = f"%{cleaned.lower()}%"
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
        .cte(name=f"{cte_name}_assets")
        .prefix_with("MATERIALIZED", dialect="postgresql")
    )

    branches = [
        select(IpDocketRecord.id.label("docket_id")).where(
            IpDocketRecord.company_id == company_id,
            func.lower(IpDocketRecord.title).like(like),
        ),
        select(matching_assets.c.docket_id.label("docket_id")).where(
            matching_assets.c.docket_id.is_not(None),
        ),
        select(TrademarkApplication.docket_id.label("docket_id"))
        .select_from(matching_assets)
        .join(
            TrademarkApplication,
            and_(
                TrademarkApplication.asset_id == matching_assets.c.asset_id,
                TrademarkApplication.company_id == company_id,
            ),
        ),
    ]
    if substring_identifier_search:
        branches.append(
            select(IpDocketRecord.id.label("docket_id")).where(
                IpDocketRecord.company_id == company_id,
                func.lower(IpDocketRecord.primary_identifier).like(like),
            )
        )
    if normalized_query:
        if substring_identifier_search:
            branches.append(
                select(IpIdentifier.docket_id.label("docket_id")).where(
                    IpIdentifier.company_id == company_id,
                    IpIdentifier.effective_until.is_(None),
                    IpIdentifier.superseded_by_identifier_id.is_(None),
                    or_(
                        IpIdentifier.normalized_value.like(f"%{normalized_query}%"),
                        func.lower(IpIdentifier.raw_value).like(like),
                    ),
                )
            )
        else:
            branches.append(
                select(IpIdentifier.docket_id.label("docket_id")).where(
                    IpIdentifier.company_id == company_id,
                    IpIdentifier.effective_until.is_(None),
                    IpIdentifier.superseded_by_identifier_id.is_(None),
                    IpIdentifier.normalized_value == normalized_query,
                )
            )
    elif substring_identifier_search:
        branches.append(
            select(IpIdentifier.docket_id.label("docket_id")).where(
                IpIdentifier.company_id == company_id,
                IpIdentifier.effective_until.is_(None),
                IpIdentifier.superseded_by_identifier_id.is_(None),
                func.lower(IpIdentifier.raw_value).like(like),
            )
        )
    if include_party_search:
        branches.append(
            select(IpPartyAndRole.docket_id.label("docket_id")).where(
                IpPartyAndRole.company_id == company_id,
                IpPartyAndRole.effective_until.is_(None),
                func.lower(IpPartyAndRole.party_name).like(like),
            )
        )
        branches.append(
            select(TrademarkInternationalRegistration.docket_id.label("docket_id")).where(
                TrademarkInternationalRegistration.company_id == company_id,
                or_(
                    func.lower(TrademarkInternationalRegistration.holder_name).like(like),
                    func.lower(TrademarkInternationalRegistration.mark_name).like(like),
                ),
            )
        )
    return (
        union(*branches)
        .cte(name=cte_name)
        .prefix_with("MATERIALIZED", dialect="postgresql")
    )


def portfolio_target_search_predicate(
    *,
    company_id,
    query,
    include_party_search: bool = False,
    substring_identifier_search: bool = False,
):
    cleaned = query.strip()
    like = f"%{cleaned.lower()}%"
    normalized_query = normalize_ip_identifier(cleaned)
    mark_match = (
        select(IpAsset.id)
        .where(
            IpAsset.company_id == company_id,
            IpAsset.docket_id == IpDocketRecord.id,
            func.lower(IpAsset.title).like(like),
        )
        .correlate(IpDocketRecord)
        .exists()
    )
    app_mark_match = (
        select(TrademarkApplication.id)
        .join(
            IpAsset,
            and_(IpAsset.id == TrademarkApplication.asset_id, IpAsset.company_id == company_id),
        )
        .where(
            TrademarkApplication.company_id == company_id,
            TrademarkApplication.docket_id == IpDocketRecord.id,
            func.lower(IpAsset.title).like(like),
        )
        .correlate(IpDocketRecord)
        .exists()
    )
    if normalized_query:
        if substring_identifier_search:
            identifier_condition = or_(
                IpIdentifier.normalized_value.like(f"%{normalized_query}%"),
                func.lower(IpIdentifier.raw_value).like(like),
            )
        else:
            identifier_condition = IpIdentifier.normalized_value == normalized_query
    elif substring_identifier_search:
        identifier_condition = func.lower(IpIdentifier.raw_value).like(like)
    else:
        identifier_condition = None
    clauses = [
        func.lower(IpDocketRecord.title).like(like),
        mark_match,
        app_mark_match,
    ]
    if substring_identifier_search:
        clauses.append(func.lower(func.coalesce(IpDocketRecord.primary_identifier, "")).like(like))
    if identifier_condition is not None:
        identifier_match = (
            select(IpIdentifier.id)
            .where(
                IpIdentifier.company_id == company_id,
                IpIdentifier.docket_id == IpDocketRecord.id,
                IpIdentifier.effective_until.is_(None),
                IpIdentifier.superseded_by_identifier_id.is_(None),
                identifier_condition,
            )
            .correlate(IpDocketRecord)
            .exists()
        )
        clauses.append(identifier_match)
    if include_party_search:
        party_match = (
            select(IpPartyAndRole.id)
            .where(
                IpPartyAndRole.company_id == company_id,
                IpPartyAndRole.docket_id == IpDocketRecord.id,
                IpPartyAndRole.effective_until.is_(None),
                func.lower(IpPartyAndRole.party_name).like(like),
            )
            .correlate(IpDocketRecord)
            .exists()
        )
        international_match = (
            select(TrademarkInternationalRegistration.id)
            .where(
                TrademarkInternationalRegistration.company_id == company_id,
                TrademarkInternationalRegistration.docket_id == IpDocketRecord.id,
                or_(
                    func.lower(TrademarkInternationalRegistration.holder_name).like(like),
                    func.lower(TrademarkInternationalRegistration.mark_name).like(like),
                ),
            )
            .correlate(IpDocketRecord)
            .exists()
        )
        clauses.extend([party_match, international_match])
    return or_(*clauses)
