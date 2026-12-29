"""CLI entry point for the hearing-reminders worker.

Intended for Cloud Scheduler → Cloud Run Job on a ~5 minute cadence:

    caseops-send-hearing-reminders            # auto: obeys the flag
    caseops-send-hearing-reminders --dry-run  # never send, even if on
    caseops-send-hearing-reminders --live     # force send; fail loudly
                                                if provider unset

See ``services/hearing_reminders.py`` for the state machine and
``memory/feedback_fix_vs_mitigation.md`` for why this ships
dark-launched (persist intent, send later).
"""

from __future__ import annotations

import argparse
import json
import logging
import sys
from collections.abc import Iterable
from typing import Literal

from caseops_api.core.observability import configure_logging
from caseops_api.db.session import get_session_factory
from caseops_api.services.alert_dispatcher import sweep_critical_deadlines_and_notices
from caseops_api.services.billing_demo import drain_demo_notifications, purge_expired_demo_leads
from caseops_api.services.hearing_reminders import run_reminder_worker
from caseops_api.services.matter_workflows import reconcile_all_overdue_tasks
from caseops_api.services.notification_delivery import drain_notification_delivery_intents

logger = logging.getLogger(__name__)


def run(
    *,
    mode: Literal["auto", "dry_run", "live"] = "auto",
    limit: int = 100,
) -> int:
    configure_logging()
    SessionFactory = get_session_factory()
    from caseops_api.services.ip_renewal_tracker import reconcile_renewal_series

    stage_errors: list[str] = []

    renewals: dict[str, object]
    try:
        with SessionFactory() as renewal_session:
            renewals = (
                {"mode": "dry_run", "examined": 0}
                if mode == "dry_run"
                else reconcile_renewal_series(renewal_session, limit=limit)
            )
    except Exception as exc:
        logger.exception("hearing_reminders_stage_failed stage=portfolio_renewal_series")
        stage_errors.append("portfolio_renewal_series")
        renewals = {"status": "failed", "error_class": type(exc).__name__}

    report: dict[str, object]
    try:
        with SessionFactory() as session:
            report = run_reminder_worker(session, mode=mode, limit=limit)
    except Exception as exc:
        logger.exception("hearing_reminders_stage_failed stage=hearing_reminders")
        stage_errors.append("hearing_reminders")
        report = {"mode": mode, "status": "failed", "error_class": type(exc).__name__}

    report["portfolio_renewal_series"] = renewals

    overdue_tasks: dict[str, object]
    try:
        if mode == "dry_run":
            overdue_tasks = {"mode": "dry_run", "reassigned": 0}
        else:
            with SessionFactory() as task_session:
                overdue_tasks = {
                    "reassigned": reconcile_all_overdue_tasks(
                        task_session,
                        limit=max(limit, 200),
                    )
                }
    except Exception as exc:
        logger.exception("hearing_reminders_stage_failed stage=overdue_task_reassignment")
        stage_errors.append("overdue_task_reassignment")
        overdue_tasks = {"status": "failed", "error_class": type(exc).__name__}
    report["overdue_task_reassignment"] = overdue_tasks

    try:
        if mode == "dry_run":
            report["critical_deadlines_and_notices"] = {"mode": "dry_run"}
        else:
            with SessionFactory() as sweep_session:
                report["critical_deadlines_and_notices"] = sweep_critical_deadlines_and_notices(
                    sweep_session,
                    limit=limit,
                )
    except Exception as exc:
        logger.exception("hearing_reminders_stage_failed stage=critical_deadlines_and_notices")
        stage_errors.append("critical_deadlines_and_notices")
        report["critical_deadlines_and_notices"] = {
            "status": "failed",
            "error_class": type(exc).__name__,
        }

    try:
        if mode == "dry_run":
            report["durable_intents"] = {
                "examined": 0,
                "external_calls": 0,
                "mode": "dry_run",
            }
        else:
            with SessionFactory() as durable_session:
                report["durable_intents"] = drain_notification_delivery_intents(
                    durable_session, limit=limit
                )
    except Exception as exc:
        logger.exception("hearing_reminders_stage_failed stage=durable_intents")
        stage_errors.append("durable_intents")
        report["durable_intents"] = {"status": "failed", "error_class": type(exc).__name__}

    # Public admissions have no tenant membership; drain their own durable
    # aggregate after the hearing worker's database sessions have closed.
    if mode == "dry_run":
        report["demo_admissions"] = {
            "mode": "dry_run",
            "retention_deleted": 0,
            "notifications_selected": 0,
        }
    else:
        demo_report: dict[str, object] = {}
        try:
            demo_report["retention"] = purge_expired_demo_leads(limit=min(limit, 100))
        except Exception as exc:
            logger.exception("hearing_reminders_stage_failed stage=demo_retention")
            stage_errors.append("demo_retention")
            demo_report["retention"] = {"status": "failed", "error_class": type(exc).__name__}
        try:
            demo_report["notifications"] = drain_demo_notifications(limit=min(limit, 100))
        except Exception as exc:
            logger.exception("hearing_reminders_stage_failed stage=demo_notifications")
            stage_errors.append("demo_notifications")
            demo_report["notifications"] = {
                "status": "failed",
                "error_class": type(exc).__name__,
            }
        report["demo_admissions"] = demo_report

    if stage_errors:
        report["stage_errors"] = stage_errors
    # Machine-readable output for Cloud Scheduler → Cloud Run Job logs.
    sys.stdout.write(json.dumps(report, sort_keys=True) + "\n")
    return 1 if stage_errors else 0


def main(argv: Iterable[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="caseops-send-hearing-reminders",
        description=("Drain QUEUED hearing reminders whose scheduled_for has passed."),
    )
    parser.add_argument(
        "--mode",
        choices=("auto", "dry_run", "live"),
        default="auto",
        help=(
            "auto: send only if the feature flag + SendGrid creds are set; "
            "otherwise log 'would send' and leave rows QUEUED. "
            "dry_run: never send. "
            "live: force send; fail loudly if the provider is unset."
        ),
    )
    parser.add_argument(
        "--limit",
        type=int,
        default=100,
        help="Max rows to process per run.",
    )
    args = parser.parse_args(list(argv) if argv is not None else None)
    return run(mode=args.mode, limit=args.limit)


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
