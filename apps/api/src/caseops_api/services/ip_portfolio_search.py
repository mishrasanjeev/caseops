"""Shared current docket, mark, identifier, and party search without version-history scans."""

from sqlalchemy import and_, func, or_, select

from caseops_api.db.models import (
    IpAsset,
    IpDocketRecord,
    IpIdentifier,
    IpPartyAndRole,
    TrademarkApplication,
    TrademarkInternationalRegistration,
)
from caseops_api.services.ip_identifier_rules import normalize_ip_identifier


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
