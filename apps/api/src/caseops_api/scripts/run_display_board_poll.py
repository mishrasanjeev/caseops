"""Court-hours Cloud Run Job for live courtroom display board polling & alerts (Phase 4).

Scheduled every 5 minutes during Indian court hours (10:00–16:59 IST, Mon–Sat):

    caseops-poll-display-boards --mode=auto
    caseops-poll-display-boards --mode=dry_run --date=2026-12-28

Fast-path efficiency:
- Checks if ANY active workspace has hearings or matched official cause-list
  listings today (IST) before making any outbound HTTP calls; exits in < 0.5s
  when no firm has active hearings today!
- Fetches all live official display boards ONCE concurrently (Delhi HC, NCLAT,
  NCLT, Telangana HC), then matches across all active workspaces and dispatches
  deduplicated ``display_board_approaching`` (<=5 items away) and
  ``display_board_on_board`` (0 items away) alerts!
"""

from __future__ import annotations

import argparse
import json
import logging
import sys
from collections.abc import Iterable
from datetime import date
from typing import Literal

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from caseops_api.core.observability import configure_logging
from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    Company,
    CompanyMembership,
    MatterHearing,
    MatterHearingStatus,
    OfficialCauseListEntry,
)
from caseops_api.db.session import get_session_factory
from caseops_api.services.display_board_fetchers import (
    fetch_all_live_display_boards,
    get_live_display_boards_for_workspace,
)
from caseops_api.services.session_context import SessionContext
from caseops_api.services.tenant_time import DEFAULT_TENANT_TIMEZONE, tenant_today

logger = logging.getLogger(__name__)
_ADMIN_ROLES = ("owner", "admin", "partner")


def _select_actor(session: Session, *, company_id: str) -> CompanyMembership | None:
    memberships = list(
        session.scalars(
            select(CompanyMembership)
            .options(joinedload(CompanyMembership.user))
            .where(
                CompanyMembership.company_id == company_id,
                CompanyMembership.is_active.is_(True),
            )
            .order_by(CompanyMembership.created_at.asc())
        ).all()
    )
    active = [m for m in memberships if m.user is not None and m.user.is_active]
    for role in _ADMIN_ROLES:
        for membership in active:
            if (membership.role or "").strip().lower() == role:
                return membership
    return active[0] if active else None


def run_display_board_poll_sweep(
    session: Session,
    *,
    listing_date: date | None = None,
    mode: Literal["auto", "dry_run", "live"] = "auto",
    max_companies: int = 100,
    transport: httpx.BaseTransport | None = None,
) -> dict[str, object]:
    """Fetch official live display boards once and match/alert all active workspaces."""
    settings = get_settings()
    target_date = listing_date or tenant_today(DEFAULT_TENANT_TIMEZONE)
    report: dict[str, object] = {
        "mode": mode,
        "listing_date": target_date.isoformat(),
        "companies_examined": 0,
        "companies_matched": 0,
        "companies_errored": 0,
        "courtrooms_observed": 0,
        "matters_matched": 0,
        "approaching_or_on_board_alerts": 0,
        "intents_enqueued": 0,
        "intents_dispatched": 0,
        "portals_checked": [],
        "portals_unavailable": {},
        "status": "ok",
    }

    if mode == "auto" and not settings.cause_list_live_sync_enabled:
        report["status"] = "disabled"
        return report

    # Fast-path: identify active companies with hearings or matched official listings today.
    hearing_company_ids = set(
        session.scalars(
            select(MatterHearing.company_id)
            .where(
                MatterHearing.hearing_on == target_date,
                MatterHearing.status != MatterHearingStatus.CANCELLED.value,
                MatterHearing.cancelled_by_matter_disposal.is_(False),
            )
            .distinct()
        ).all()
    )
    official_company_ids = set(
        session.scalars(
            select(OfficialCauseListEntry.company_id)
            .where(
                OfficialCauseListEntry.listing_date == target_date,
                OfficialCauseListEntry.match_status == "matched",
            )
            .distinct()
        ).all()
    )
    candidate_ids = list(hearing_company_ids | official_company_ids)
    if not candidate_ids:
        report["status"] = "idle_no_hearings_today"
        return report

    companies = list(
        session.scalars(
            select(Company)
            .where(Company.is_active.is_(True), Company.id.in_(candidate_ids))
            .order_by(Company.created_at.asc())
            .limit(max(1, min(max_companies, 500)))
        ).all()
    )
    if not companies:
        report["status"] = "idle_no_active_companies"
        return report

    if mode == "dry_run":
        report["companies_examined"] = len(companies)
        return report

    prefetched = fetch_all_live_display_boards(
        session, force_refresh=True, transport=transport
    )
    courtrooms, portals_checked, portals_unavailable, _from_cache = prefetched
    report["courtrooms_observed"] = len(courtrooms)
    report["portals_checked"] = portals_checked
    report["portals_unavailable"] = portals_unavailable
    session.commit()

    for company in companies:
        report["companies_examined"] = int(report["companies_examined"]) + 1
        actor = _select_actor(session, company_id=company.id)
        if actor is None or actor.user is None:
            continue
        context = SessionContext(company=company, user=actor.user, membership=actor)
        try:
            res = get_live_display_boards_for_workspace(
                session,
                context=context,
                listing_date=target_date,
                force_refresh=False,
                trigger_alerts=True,
                prefetched=prefetched,
            )
            if res.matched_matters:
                report["companies_matched"] = int(report["companies_matched"]) + 1
                report["matters_matched"] = int(report["matters_matched"]) + len(
                    res.matched_matters
                )
            report["approaching_or_on_board_alerts"] = (
                int(report["approaching_or_on_board_alerts"])
                + res.notifications.changes_detected
            )
            report["intents_enqueued"] = (
                int(report["intents_enqueued"]) + res.notifications.intents_enqueued
            )
            report["intents_dispatched"] = (
                int(report["intents_dispatched"]) + res.notifications.intents_dispatched
            )
        except Exception:
            session.rollback()
            logger.exception("display_board_poll_company_failed company_slug=%s", company.slug)
            report["companies_errored"] = int(report["companies_errored"]) + 1

    if int(report["companies_errored"]) > 0:
        report["status"] = "completed_with_errors"
    return report


def main(argv: Iterable[str] | None = None) -> int:
    configure_logging()
    parser = argparse.ArgumentParser(
        prog="caseops-poll-display-boards",
        description=(
            "Poll live official court display boards and dispatch approaching/on-board alerts."
        ),
    )
    parser.add_argument(
        "--date",
        dest="listing_date",
        default=None,
        help="Optional listing date YYYY-MM-DD (defaults to today IST).",
    )
    parser.add_argument(
        "--mode",
        choices=("auto", "dry_run", "live"),
        default="auto",
        help="auto obeys CASEOPS_CAUSE_LIST_LIVE_SYNC_ENABLED; dry_run skips network/writes.",
    )
    parser.add_argument(
        "--max-companies",
        type=int,
        default=100,
        help="Maximum active companies to check per run.",
    )
    args = parser.parse_args(list(argv) if argv is not None else None)
    parsed_date = date.fromisoformat(args.listing_date) if args.listing_date else None

    session_factory = get_session_factory()
    with session_factory() as session:
        report = run_display_board_poll_sweep(
            session,
            listing_date=parsed_date,
            mode=args.mode,
            max_companies=args.max_companies,
        )

    sys.stdout.write(json.dumps(report, sort_keys=True) + "\n")
    return 1 if int(report.get("companies_errored", 0)) > 0 else 0


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
