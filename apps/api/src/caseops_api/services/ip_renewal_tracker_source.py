"""Current record-level stop conditions, shared by reads and dispatch."""

from sqlalchemy import and_, case, func, or_, select
from sqlalchemy.orm import aliased

from caseops_api.db.models import (
    IpDeadline,
    IpDocketRecord,
    IpRenewalTerm,
    IpTrademarkParticularVersion,
    TrademarkApplication,
)
from caseops_api.services.ip_portfolio_dates import iso_text_as_date


def source_stop_reason_expression(
    due,
    *,
    correlate_sources=(),
    company_id=None,
    has_active_application: bool = False,
):
    tenant_id = IpDocketRecord.company_id if company_id is None else company_id
    term, deadline = aliased(IpRenewalTerm), aliased(IpDeadline)
    latest_sequence = (
        select(func.max(term.term_sequence))
        .join(deadline, deadline.id == term.renewal_deadline_id)
        .where(
            term.company_id == tenant_id,
            term.docket_id == IpDocketRecord.id,
            deadline.company_id == tenant_id,
            deadline.result_on == iso_text_as_date(due),
        )
        .correlate(IpDocketRecord, IpTrademarkParticularVersion, *correlate_sources)
        .scalar_subquery()
    )
    stopped = or_(
        IpRenewalTerm.state.in_(("completed", "cancelled")),
        IpDeadline.state.in_(("completed", "cancelled")),
    )
    stopped_flag = case((stopped, 1), else_=0)
    # Single correlated aggregate over the latest term_sequence on the due date:
    # avoids emitting 3 separate EXISTS subqueries (6 ip_renewal_terms/ip_deadlines
    # joins) inside one CASE expression while keeping identical SQL semantics on
    # both PostgreSQL and SQLite.
    term_stop_reason = (
        select(
            case(
                (
                    and_(
                        func.sum(stopped_flag) > 0,
                        func.sum(stopped_flag) < func.count(IpRenewalTerm.id),
                    ),
                    "ambiguous_source_renewal_terms",
                ),
                (
                    func.sum(stopped_flag) > 0,
                    "source_renewal_completed_or_cancelled",
                ),
                else_=None,
            )
        )
        .select_from(IpRenewalTerm)
        .join(IpDeadline, IpDeadline.id == IpRenewalTerm.renewal_deadline_id)
        .where(
            IpRenewalTerm.company_id == tenant_id,
            IpRenewalTerm.docket_id == IpDocketRecord.id,
            IpDeadline.company_id == tenant_id,
            IpDeadline.result_on == iso_text_as_date(due),
            IpRenewalTerm.term_sequence == latest_sequence,
        )
        .correlate(IpDocketRecord, IpTrademarkParticularVersion, *correlate_sources)
        .scalar_subquery()
    )
    clauses = []
    if not has_active_application:
        applications = (
            select(TrademarkApplication.id)
            .where(
                TrademarkApplication.company_id == tenant_id,
                TrademarkApplication.docket_id == IpDocketRecord.id,
            )
            .correlate(IpDocketRecord)
        )
        active_application = applications.where(TrademarkApplication.is_active.is_(True)).exists()
        any_application = applications.exists()
        clauses.append((and_(any_application, ~active_application), "source_applications_terminal"))
    # When due is NULL, deadline.result_on = CAST(NULL AS DATE) is UNKNOWN, so
    # neither current-term branch can match. Short-circuit before probing
    # ip_renewal_terms/ip_deadlines for every missing-renewal docket.
    clauses.append((due.is_(None), None))
    return case(*clauses, else_=term_stop_reason)
