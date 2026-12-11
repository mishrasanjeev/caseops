"""The client-portal grant check shared by the portal services.

A portal user may act on a Matter only through a live, unexpired grant on it,
and only in the grant's role. It lives apart from ``portal_matters`` so the
portal-matter and client KYC services can both use it without importing each
other.
"""

from __future__ import annotations

from datetime import UTC, datetime

from fastapi import HTTPException, status
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from caseops_api.db.models import Matter, MatterPortalGrant, PortalUser
from caseops_api.services.audit import record_from_context
from caseops_api.services.session_context import SessionContext


def assert_portal_grant(
    session: Session,
    *,
    portal_user: PortalUser,
    matter_id: str,
    role: str | None = None,
) -> tuple[Matter, MatterPortalGrant]:
    """Assert the portal_user has a live grant on this matter.
    Returns ``(matter, grant)``. Raises 404 on miss — never 403,
    so a probe cannot distinguish 'matter not granted to me' from
    'matter does not exist'.

    ``role`` constrains the grant role (e.g. 'client'); mismatch
    raises the same 404.
    """
    if not portal_user.is_active:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Matter not found.",
        )
    grant = session.scalars(
        select(MatterPortalGrant).where(
            MatterPortalGrant.portal_user_id == portal_user.id,
            MatterPortalGrant.matter_id == matter_id,
            MatterPortalGrant.revoked_at.is_(None),
            or_(
                MatterPortalGrant.expires_at.is_(None),
                MatterPortalGrant.expires_at > datetime.now(UTC),
            ),
        )
    ).first()
    if grant is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Matter not found.",
        )
    if role is not None and grant.role != role:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Matter not found.",
        )
    matter = session.get(Matter, matter_id)
    if matter is None or matter.company_id != portal_user.company_id:
        # Defense-in-depth: a grant pointing at a matter outside the
        # portal user's company should not happen, but if it does
        # (data corruption, cross-tenant misuse) we fail closed.
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Matter not found.",
        )
    return matter, grant


def list_company_matter_portal_grants(
    session: Session,
    *,
    company_id: str,
    matter_id: str | None = None,
    role: str | None = None,
    include_revoked: bool = True,
) -> list[tuple[MatterPortalGrant, PortalUser, Matter]]:
    """List matter portal grants for admin visibility and revocation."""
    stmt = (
        select(MatterPortalGrant, PortalUser, Matter)
        .join(PortalUser, PortalUser.id == MatterPortalGrant.portal_user_id)
        .join(Matter, Matter.id == MatterPortalGrant.matter_id)
        .where(
            MatterPortalGrant.company_id == company_id,
            MatterPortalGrant.matter_id.is_not(None),
            PortalUser.company_id == company_id,
            Matter.company_id == company_id,
        )
        .order_by(MatterPortalGrant.granted_at.desc())
    )
    if matter_id:
        stmt = stmt.where(MatterPortalGrant.matter_id == matter_id)
    if role:
        stmt = stmt.where(MatterPortalGrant.role == role)
    if not include_revoked:
        stmt = stmt.where(MatterPortalGrant.revoked_at.is_(None))
    rows = session.execute(stmt).all()
    return [(g, u, m) for g, u, m in rows]


def revoke_matter_portal_grant(
    session: Session,
    *,
    context: SessionContext,
    grant_id: str,
    reason: str | None = None,
) -> tuple[MatterPortalGrant, PortalUser, Matter]:
    """Revoke a matter portal grant while keeping tasks, documents, invoices, and history."""
    grant = session.scalar(
        select(MatterPortalGrant)
        .where(
            MatterPortalGrant.id == grant_id,
            MatterPortalGrant.company_id == context.company.id,
            MatterPortalGrant.matter_id.is_not(None),
        )
        .with_for_update()
    )
    if grant is None or grant.matter_id is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Portal grant not found.",
        )
    portal_user = session.get(PortalUser, grant.portal_user_id)
    matter = session.get(Matter, grant.matter_id)
    if portal_user is None or matter is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Portal grant not found.",
        )
    if grant.revoked_at is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This portal grant has already been revoked.",
        )
    now = datetime.now(UTC)
    grant.revoked_at = now
    grant.row_version += 1
    session.add(grant)
    record_from_context(
        session,
        context,
        action="portal.grant.revoked",
        target_type="matter_portal_grant",
        target_id=grant.id,
        matter_id=grant.matter_id,
        metadata={
            "portal_user_id": grant.portal_user_id,
            "role": grant.role,
            "reason_present": bool(reason and reason.strip()),
        },
        commit=False,
    )
    session.commit()
    session.refresh(grant)
    return grant, portal_user, matter


__all__ = [
    "assert_portal_grant",
    "list_company_matter_portal_grants",
    "revoke_matter_portal_grant",
]
