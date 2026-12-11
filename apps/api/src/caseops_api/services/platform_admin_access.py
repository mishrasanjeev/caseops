from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    CompanyMembership,
    PlatformAdminMembership,
    User,
)

__all__ = [
    "ActivePlatformAdminSnapshot",
    "_configured_founder_user_id",
    "load_active_platform_admin_snapshot",
    "platform_capabilities_for_user",
]

_UNSET = object()


@dataclass(frozen=True)
class ActivePlatformAdminSnapshot:
    """Scalar-only snapshot of an active ``PlatformAdminMembership`` row.

    Selecting scalar columns keeps ``PlatformAdminMembership`` out of
    ``session.identity_map`` so tenant guards never accidentally flush or
    lock the global founder row.
    """

    mfa_required: bool
    mfa_enforced_at: datetime | None
    capabilities: frozenset[str]


def _configured_founder_user_id(
    session: Session,
    *,
    user_id: str | None = None,
) -> str | None:
    email = (get_settings().platform_super_admin_email or "").strip().lower()
    if not email:
        return None
    predicates = [
        func.lower(User.email) == email,
        User.is_active.is_(True),
        CompanyMembership.role == "owner",
        CompanyMembership.is_active.is_(True),
    ]
    if user_id is not None:
        predicates.append(User.id == user_id)
    return session.scalar(
        select(User.id)
        .join(CompanyMembership, CompanyMembership.user_id == User.id)
        .where(*predicates)
        .limit(1)
    )


def load_active_platform_admin_snapshot(
    session: Session,
    user_id: str,
) -> ActivePlatformAdminSnapshot | None:
    row = session.execute(
        select(
            PlatformAdminMembership.mfa_required,
            PlatformAdminMembership.mfa_enforced_at,
            PlatformAdminMembership.capabilities_json,
        ).where(
            PlatformAdminMembership.user_id == user_id,
            PlatformAdminMembership.status == "active",
        )
    ).one_or_none()
    if row is None:
        return None
    capabilities = frozenset(
        str(cap).strip() for cap in (row.capabilities_json or ()) if str(cap).strip()
    )
    return ActivePlatformAdminSnapshot(
        mfa_required=bool(row.mfa_required),
        mfa_enforced_at=row.mfa_enforced_at,
        capabilities=capabilities,
    )


def platform_capabilities_for_user(
    session: Session,
    user_id: str,
    *,
    platform_admin_snapshot: ActivePlatformAdminSnapshot | None | object = _UNSET,
) -> set[str]:
    """Resolve platform capabilities without mutating the request transaction."""

    if platform_admin_snapshot is None:
        return set()
    founder_user_id = _configured_founder_user_id(session, user_id=user_id)
    if founder_user_id != user_id:
        return set()
    if isinstance(platform_admin_snapshot, ActivePlatformAdminSnapshot):
        return set(platform_admin_snapshot.capabilities)
    capabilities = session.scalar(
        select(PlatformAdminMembership.capabilities_json).where(
            PlatformAdminMembership.user_id == user_id,
            PlatformAdminMembership.status == "active",
        )
    )
    if capabilities is None:
        return set()
    return {str(cap).strip() for cap in capabilities if str(cap).strip()}
