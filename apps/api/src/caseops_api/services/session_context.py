from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC

from caseops_api.db.models import Company, CompanyMembership, User


@dataclass
class SessionContext:
    company: Company
    user: User
    membership: CompanyMembership
    # Present for request-authenticated contexts. Refresh must re-check this
    # original token timestamp inside the final Membership -> User mint fence;
    # otherwise a password reset can revoke the caller and still lose to a
    # stale refresh that mints a newer, usable token after the cutoff.
    token_issued_at: float | None = None
    # Set only after native family and credential validation, never by headers.
    native_session_id: str | None = None


def token_precedes_membership_cutoff(
    membership: CompanyMembership,
    *,
    token_issued_at: float,
) -> bool:
    cutoffs = (membership.sessions_valid_after, membership.user.sessions_valid_after)
    return any(
        token_issued_at
        < (cutoff.replace(tzinfo=UTC) if cutoff.tzinfo is None else cutoff).timestamp()
        for cutoff in cutoffs
        if cutoff is not None
    )
