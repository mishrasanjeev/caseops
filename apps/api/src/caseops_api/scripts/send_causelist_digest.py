"""Twice-daily Cloud Run Job for consolidated Firm Cause-List Board email digests.

Intended to run via Cloud Scheduler at 07:30 IST (today's final board) and
20:30 IST (next working day's board):

    caseops-send-causelist-digest --mode=auto
    caseops-send-causelist-digest --mode=dry_run --slot=morning --date=2026-12-28
"""

from __future__ import annotations

import argparse
import json
import sys
from collections.abc import Iterable
from datetime import date

from caseops_api.core.observability import configure_logging
from caseops_api.db.session import get_session_factory
from caseops_api.services.cause_list_digest import dispatch_firm_causelist_digests


def main(argv: Iterable[str] | None = None) -> int:
    configure_logging()
    parser = argparse.ArgumentParser(
        prog="caseops-send-causelist-digest",
        description="Send consolidated Morning/Evening Firm Cause-List Board digests via SendGrid.",
    )
    parser.add_argument(
        "--slot",
        choices=("auto", "morning", "evening"),
        default="auto",
        help="Digest window (auto picks morning before 14:00 IST, evening from 14:00 IST).",
    )
    parser.add_argument(
        "--date",
        dest="listing_date",
        default=None,
        help="Optional explicit listing date YYYY-MM-DD.",
    )
    parser.add_argument(
        "--mode",
        choices=("auto", "dry_run", "live"),
        default="auto",
        help="auto obeys external SendGrid readiness; dry_run previews without sending.",
    )
    parser.add_argument(
        "--max-companies",
        type=int,
        default=100,
        help="Maximum active companies to process per run.",
    )
    args = parser.parse_args(list(argv) if argv is not None else None)
    parsed_date = date.fromisoformat(args.listing_date) if args.listing_date else None

    session_factory = get_session_factory()
    with session_factory() as session:
        report = dispatch_firm_causelist_digests(
            session,
            slot=args.slot,
            target_date=parsed_date,
            mode=args.mode,
            max_companies=args.max_companies,
        )

    sys.stdout.write(json.dumps(report, sort_keys=True) + "\n")
    return 1 if int(report.get("emails_failed", 0)) > 0 else 0


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
