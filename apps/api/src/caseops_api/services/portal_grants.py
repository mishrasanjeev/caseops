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


__all__ = ["assert_portal_grant"]
