"""Peak-window Cloud Run Job for lawful instant cause-list sync & alerting.

Intended to run via Cloud Scheduler on a 15-minute cadence during Indian court
cause-list publication windows (07:00-10:59 IST morning revisions & 17:00-23:59
IST evening daily/supplementary publication):

    caseops-sync-instant-causelists --mode=auto
    caseops-sync-instant-causelists --mode=dry_run --date=2026-12-24
    caseops-sync-instant-causelists --mode=auto --list-type=supplementary

Never bypasses court CAPTCHAs: combines the licensed eCourtsIndia Partner
Cause-List Batch API (100 CNRs/call, shared cache) with polite CAPTCHA-free
public official feeds (Supreme Court, NCLT, NCLAT), then fans out instant
diff-based notifications across In-App, Email, opt-in WhatsApp/SMS, and
optional Client Portal grants.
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
from caseops_api.db.models import Company, CompanyMembership, Matter
from caseops_api.db.session import get_session_factory
from caseops_api.schemas.cause_lists import (
    OfficialCauseListAutoSyncRequest,
    OfficialCauseListTypeLiteral,
)
from caseops_api.services.official_cause_lists import (
    auto_sync_official_cause_lists,
    default_ist_listing_date,
)
from caseops_api.services.session_context import SessionContext

logger = logging.getLogger(__name__)

_ADMIN_ROLES = ("owner", "admin", "partner")


def _select_actor_membership(session: Session, *, company_id: str) -> CompanyMembership | None:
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


def run_instant_causelist_sync_sweep(
    session: Session,
    *,
    listing_date: date | None = None,
    list_type: OfficialCauseListTypeLiteral = "daily",
    mode: Literal["auto", "dry_run", "live"] = "auto",
    notify_portal_clients: bool = False,
    max_companies: int = 100,
    ecourts_transport: httpx.BaseTransport | None = None,
    public_transport: httpx.BaseTransport | None = None,
) -> dict[str, object]:
    """Sweep eligible active companies, sync official cause lists, and dispatch alerts."""
    settings = get_settings()
    target_date = listing_date or default_ist_listing_date()
    report: dict[str, object] = {
        "mode": mode,
        "listing_date": target_date.isoformat(),
        "list_type": list_type,
        "live_sync_enabled": bool(settings.cause_list_live_sync_enabled),
        "companies_examined": 0,
        "companies_synced": 0,
        "companies_skipped": 0,
        "companies_errored": 0,
        "snapshots_created": 0,
        "ecourtsindia_cnrs_checked": 0,
        "ecourtsindia_cache_hits": 0,
        "ecourtsindia_provider_calls": 0,
        "changes_detected": 0,
        "intents_enqueued": 0,
        "intents_dispatched": 0,
        "errors": [],
    }

    if mode == "auto" and not settings.cause_list_live_sync_enabled:
        report["status"] = "disabled"
        return report

    companies = list(
        session.scalars(
            select(Company)
            .where(Company.is_active.is_(True))
            .order_by(Company.created_at.asc())
            .limit(max(1, min(max_companies, 500)))
        ).all()
    )

    for company in companies:
        report["companies_examined"] = int(report["companies_examined"]) + 1
        active_matter_count = len(
            session.scalars(
                select(Matter.id)
                .where(Matter.company_id == company.id, Matter.is_active.is_(True))
                .limit(1)
            ).all()
        )
        if active_matter_count == 0:
            report["companies_skipped"] = int(report["companies_skipped"]) + 1
            continue

        actor = _select_actor_membership(session, company_id=company.id)
        if actor is None or actor.user is None:
            report["companies_skipped"] = int(report["companies_skipped"]) + 1
            continue

        if mode == "dry_run":
            report["companies_skipped"] = int(report["companies_skipped"]) + 1
            continue

        context = SessionContext(
            company=company,
            user=actor.user,
            membership=actor,
        )
        try:
            res = auto_sync_official_cause_lists(
                session,
                context=context,
                payload=OfficialCauseListAutoSyncRequest(
                    listing_date=target_date,
                    list_type=list_type,
                    include_ecourtsindia_batch=True,
                    include_public_feeds=True,
                    notify_portal_clients=notify_portal_clients,
                ),
                ecourts_transport=ecourts_transport,
                public_transport=public_transport,
                dispatch_now=True,
            )
            report["companies_synced"] = int(report["companies_synced"]) + 1
            report["snapshots_created"] = int(report["snapshots_created"]) + len(res.snapshots)
            report["ecourtsindia_cnrs_checked"] = (
                int(report["ecourtsindia_cnrs_checked"]) + res.ecourtsindia_cnrs_checked
            )
            report["ecourtsindia_cache_hits"] = (
                int(report["ecourtsindia_cache_hits"]) + res.ecourtsindia_cache_hits
            )
            report["ecourtsindia_provider_calls"] = (
                int(report["ecourtsindia_provider_calls"]) + res.ecourtsindia_provider_calls
            )
            report["changes_detected"] = (
                int(report["changes_detected"]) + res.notifications.changes_detected
            )
            report["intents_enqueued"] = (
                int(report["intents_enqueued"]) + res.notifications.intents_enqueued
            )
            report["intents_dispatched"] = (
                int(report["intents_dispatched"]) + res.notifications.intents_dispatched
            )
        except Exception as exc:
            session.rollback()
            logger.exception("instant_causelist_sync_company_failed company_slug=%s", company.slug)
            report["companies_errored"] = int(report["companies_errored"]) + 1
            errors = report["errors"]
            if isinstance(errors, list):
                errors.append({"company_slug": company.slug, "error_class": type(exc).__name__})

    report["status"] = "completed_with_errors" if int(report["companies_errored"]) > 0 else "ok"
    return report


def main(argv: Iterable[str] | None = None) -> int:
    configure_logging()
    parser = argparse.ArgumentParser(
        prog="caseops-sync-instant-causelists",
        description=(
            "Sync official cause lists across active workspaces and dispatch instant alerts."
        ),
    )
    parser.add_argument(
        "--date",
        dest="listing_date",
        default=None,
        help="Listing date in YYYY-MM-DD (defaults to today/tomorrow IST based on 15:00 cutoff).",
    )
    parser.add_argument(
        "--list-type",
        dest="list_type",
        choices=("daily", "supplementary", "advance", "urgent", "revised", "civil", "criminal"),
        default="daily",
        help="Official cause-list type to sync.",
    )
    parser.add_argument(
        "--mode",
        choices=("auto", "dry_run", "live"),
        default="auto",
        help="auto obeys CASEOPS_CAUSE_LIST_LIVE_SYNC_ENABLED; dry_run skips network/writes.",
    )
    parser.add_argument(
        "--notify-portal-clients",
        action="store_true",
        help="Also enqueue email alerts for verified active Client Portal grants.",
    )
    parser.add_argument(
        "--max-companies",
        type=int,
        default=100,
        help="Maximum active companies to sweep per run.",
    )
    args = parser.parse_args(list(argv) if argv is not None else None)
    parsed_date = date.fromisoformat(args.listing_date) if args.listing_date else None

    session_factory = get_session_factory()
    with session_factory() as session:
        report = run_instant_causelist_sync_sweep(
            session,
            listing_date=parsed_date,
            list_type=args.list_type,
            mode=args.mode,
            notify_portal_clients=bool(args.notify_portal_clients),
            max_companies=args.max_companies,
        )

    sys.stdout.write(json.dumps(report, sort_keys=True) + "\n")
    return 1 if int(report.get("companies_errored", 0)) > 0 else 0


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
