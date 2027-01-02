"""CLI entrypoint for scheduled Pine Labs SaaS billing & settlement reconciliation."""

from __future__ import annotations

import argparse
import json
import sys
from datetime import UTC, datetime

from caseops_api.db.session import get_session_factory
from caseops_api.services.saas_reconciliation import run_full_reconciliation


def _int_counter(mapping: object, key: str) -> int:
    if not isinstance(mapping, dict):
        return 0
    raw = mapping.get(key, 0)
    return int(raw) if isinstance(raw, int) and not isinstance(raw, bool) else 0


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
    pending = result.get("pending_orders")
    settlements = result.get("settlements")
    mandates = result.get("mandates_and_invoices")
    output = {
        "ran_at": datetime.now(UTC).isoformat(),
        "pending_orders": {
            "checked": _int_counter(pending, "checked"),
            "settled": _int_counter(pending, "settled"),
            "failed": _int_counter(pending, "failed"),
            "stale_flagged": _int_counter(pending, "stale_flagged"),
            "errors": _int_counter(pending, "errors"),
        },
        "settlements": {
            "batches_fetched": _int_counter(settlements, "batches_fetched"),
            "rows_imported": _int_counter(settlements, "rows_imported"),
            "matched": _int_counter(settlements, "matched"),
            "exceptions": _int_counter(settlements, "exceptions"),
            "errors": _int_counter(settlements, "errors"),
        },
        "mandates_and_invoices": {
            "mandates_synced": _int_counter(mandates, "mandates_synced"),
            "pre_debit_notified": _int_counter(mandates, "pre_debit_notified"),
            "debits_executed": _int_counter(mandates, "debits_executed"),
            "pending_invoices_notified": _int_counter(mandates, "pending_invoices_notified"),
            "payment_reminders_sent": _int_counter(mandates, "payment_reminders_sent"),
            "errors": _int_counter(mandates, "errors"),
        },
    }
    print(json.dumps(output, sort_keys=True))
    return 0


if __name__ == "__main__":
    sys.exit(main())
