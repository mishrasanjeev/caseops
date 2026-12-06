"""Tenant-scoped client lookup and the private client writer lock.

Shared by the clients and client KYC services. It lives apart from both so
neither imports the other for these primitives.
"""

from __future__ import annotations

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from caseops_api.db.models import Client, CompanyMembership
from caseops_api.services.assignment_memberships import (
    lock_company_memberships_for_assignment,
    require_locked_membership_capability,
)
from caseops_api.services.identity import get_session_context
from caseops_api.services.record_access_policy import visible_clients_filter
from caseops_api.services.session_context import SessionContext


def lock_client_provenance_references(
    session: Session,
    *,
    company_id: str,
    client_id: str | None,
    actor_membership_id: str | None,
) -> set[str]:
    """Pre-acquire retained FK references, not current-user authorization."""
    with session.no_autoflush:
        actor_ids = {actor_membership_id} if actor_membership_id is not None else set()
        if client_id is not None:
            references = session.execute(
                select(Client.created_by_membership_id, Client.kyc_verified_by_membership_id)
                .where(Client.id == client_id, Client.company_id == company_id)
            ).first()
            if references is not None:
                actor_ids.update(value for value in references if value is not None)
        if not actor_ids:
            return set()
        # A second source flush can recheck unchanged FKs. Acquire them with the
        # event/audit actor in the same order as employee offboarding.
        return set(session.scalars(
            select(CompanyMembership.id)
            .where(
                CompanyMembership.company_id == company_id,
                CompanyMembership.id.in_(actor_ids),
            )
            .order_by(CompanyMembership.id)
            .with_for_update(of=CompanyMembership, read=True, key_share=True)
        ))


def lock_private_client_writer(
    session: Session, *, context: SessionContext, required_capability: str,
    client_id: str | None = None,
) -> None:
    from caseops_api.services.private_retrieval import lock_private_authority_writer

    # Enter before parent/source writes, including implicit FK actor locks.
    with session.no_autoflush:
        lock_private_authority_writer(session, company_id=context.company.id)
        locked = lock_client_provenance_references(
            session, company_id=context.company.id, client_id=client_id,
            actor_membership_id=context.membership.id,
        )
        if context.membership.id not in locked:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="The current company membership is unavailable.",
            )
        # Retained references remain KEY SHARE provenance. Upgrade only the live
        # caller, then fence User and reauthorize the original session after waits.
        lock_company_memberships_for_assignment(
            session, company_id=context.company.id, membership_ids={context.membership.id},
        )
        current = get_session_context(
            session, context.membership.id, token_issued_at=context.token_issued_at,
        )
        require_locked_membership_capability(session, current.membership, required_capability)
        context.company = current.company
        context.membership = current.membership
        context.user = current.user


def get_client_model(
    session: Session, *, context: SessionContext, client_id: str,
) -> Client:
    # A client kept from this member by an ethical wall is the same miss as
    # a client that does not exist: one 404, no way to tell them apart.
    client = session.scalar(
        select(Client)
        .where(
            Client.id == client_id,
            Client.company_id == context.company.id,
            visible_clients_filter(session, context=context),
        )
    )
    if client is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Client not found.",
        )
    return client


__all__ = [
    "get_client_model",
    "lock_client_provenance_references",
    "lock_private_client_writer",
]
