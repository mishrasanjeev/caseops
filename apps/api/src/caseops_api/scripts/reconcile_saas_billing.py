"""CLI entrypoint for scheduled Pine Labs SaaS billing & settlement reconciliation."""

from __future__ import annotations

import argparse
import json
import sys

from caseops_api.db.session import get_session_factory
from caseops_api.services.saas_reconciliation import run_full_reconciliation


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description=(
            "Reconcile pending Pine Labs orders, settlements, UPI mandates, "
            "and pending invoices."
        )
    )
    parser.add_argument(
        "--days-back", type=int, default=7, help="Settlement lookback window in days."
    )
    parser.add_argument("--skip-settlements", action="store_true", help="Skip settlement UTR sync.")
    parser.add_argument(
        "--skip-pending-links", action="store_true", help="Skip emailing pending invoice links."
    )
    args = parser.parse_args(argv)

    factory = get_session_factory()
    with factory() as session:
        result = run_full_reconciliation(
            session,
            sync_pending_orders=True,
            include_settlements=not args.skip_settlements,
            sync_mandates=True,
            send_pending_invoice_links=not args.skip_pending_links,
            days_back=args.days_back,
        )
    print(json.dumps(result, sort_keys=True))
    return 0


if __name__ == "__main__":
    sys.exit(main())
