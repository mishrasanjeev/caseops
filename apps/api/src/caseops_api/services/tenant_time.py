from __future__ import annotations

import logging
from datetime import UTC, date, datetime
from typing import TYPE_CHECKING, Protocol
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

if TYPE_CHECKING:
    from sqlalchemy.orm import Session

logger = logging.getLogger(__name__)

# ``Company.timezone`` defaults to India; a missing or unreadable zone falls
# back to the same default, never to the server's own (UTC) calendar.
DEFAULT_TENANT_TIMEZONE = "Asia/Kolkata"


class _HasTimezone(Protocol):
    timezone: str | None


def tenant_zone(timezone_name: str | None) -> ZoneInfo:
    """The zone whose calendar governs a tenant's legal dates."""

    if timezone_name:
        try:
            return ZoneInfo(timezone_name)
        except (ZoneInfoNotFoundError, ValueError):
            logger.warning(
                "Unknown tenant timezone; using the default legal calendar",
                extra={"timezone": timezone_name[:64], "default": DEFAULT_TENANT_TIMEZONE},
            )
    return ZoneInfo(DEFAULT_TENANT_TIMEZONE)


def tenant_today(
    timezone_name: str | None,
    *,
    at: datetime | None = None,
) -> date:
    """Return the calendar date that governs the tenant's legal work."""

    instant = at or datetime.now(UTC)
    if instant.tzinfo is None:
        raise ValueError("tenant_today requires a timezone-aware instant")
    return instant.astimezone(tenant_zone(timezone_name)).date()


def company_today(company: _HasTimezone | None, *, at: datetime | None = None) -> date:
    """The company's calendar day: "today", "overdue", "upcoming" and issue dates.

    Cloud Run runs in UTC. Between midnight and 05:30 in India the server's
    ``date.today()`` is still yesterday, so every comparison against it was a
    day behind for five and a half hours a day. Request code passes
    ``context.company``; jobs pass the company of the row they work on.
    """

    return tenant_today(getattr(company, "timezone", None), at=at)


def company_id_today(
    session: Session, company_id: str | None, *, at: datetime | None = None
) -> date:
    """:func:`company_today` for code holding only a row's ``company_id``."""

    from caseops_api.db.models import Company

    company = session.get(Company, company_id) if company_id else None
    return company_today(company, at=at)


def record_today(row: object, *, at: datetime | None = None) -> date:
    """The workspace calendar day for an ORM row (a matter, attachment, ...).

    The company is read by id from the row's own session (``company_id``, or the
    matter's for rows that only carry ``matter_id``), never through a
    relationship: some loads mark ``Matter.company`` ``lazy='raise'``, and a
    relationship hop per row also costs a query each.
    """

    from sqlalchemy.orm import object_session

    from caseops_api.db.models import Matter

    session = object_session(row)
    company_id = getattr(row, "company_id", None)
    matter_id = getattr(row, "matter_id", None)
    if session is not None and company_id is None and matter_id:
        matter = session.get(Matter, matter_id)
        company_id = matter.company_id if matter is not None else None
    if session is None or not company_id:
        return company_today(None, at=at)
    return company_id_today(session, company_id, at=at)
