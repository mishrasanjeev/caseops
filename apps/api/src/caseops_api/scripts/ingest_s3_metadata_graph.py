"""Cloud Run Job / CLI entrypoint for zero-cost AWS Open Data S3 metadata graph sync.

Populates ``public_case_dockets``, ``public_case_identifiers``, and
``public_case_lineage_edges`` from official AWS Open Data SC & HC metadata
archives and back-links existing ``authority_documents`` rows with CNR and
canonical ``docket_id`` at INR 0 provider cost.

Example:
    python -m caseops_api.scripts.ingest_s3_metadata_graph \
        --years 2025,2024 --hc-courts delhi,bombay,patna,madras,karnataka \
        --max-records-per-archive 500 --max-total-records 5000
"""

from __future__ import annotations

import argparse
import json
import logging
import sys

from caseops_api.db.session import get_session_factory
from caseops_api.services.s3_metadata_ingest import sync_s3_metadata_graph

logger = logging.getLogger(__name__)


def _parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Sync SC & HC public case dockets/CNRs from AWS Open Data S3 metadata archives."
    )
    parser.add_argument(
        "--years",
        default="2025,2024",
        help="Comma-separated list of years to sync (default: 2025,2024).",
    )
    parser.add_argument(
        "--skip-sc",
        action="store_true",
        help="Skip Supreme Court metadata archives.",
    )
    parser.add_argument(
        "--hc-courts",
        default="delhi,bombay,madras,karnataka,patna,calcutta,allahabad,gujarat,kerala,telangana",
        help="Comma-separated High Court catalog keys (empty string skips HC).",
    )
    parser.add_argument(
        "--max-records-per-archive",
        type=int,
        default=500,
        help="Max JSON records to ingest per S3 tar archive (default: 500; 0 = unlimited).",
    )
    parser.add_argument(
        "--max-total-records",
        type=int,
        default=5000,
        help="Hard cap on total records ingested in this run (default: 5000; 0 = unlimited).",
    )
    parser.add_argument("--verbose", action="store_true")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = _parse_args(argv)
    logging.basicConfig(
        level=logging.INFO if args.verbose else logging.WARNING,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )
    years = [int(y.strip()) for y in args.years.split(",") if y.strip()]
    hc_courts = [c.strip() for c in args.hc_courts.split(",") if c.strip()]
    max_per_archive = args.max_records_per_archive if args.max_records_per_archive > 0 else None
    max_total = args.max_total_records if args.max_total_records > 0 else None

    with get_session_factory()() as session:
        summary = sync_s3_metadata_graph(
            session,
            years=years,
            include_sc=not args.skip_sc,
            hc_courts=hc_courts,
            max_records_per_archive=max_per_archive,
            max_total_records=max_total,
        )
    print(
        json.dumps(
            {
                "archives_scanned": summary.archives_scanned,
                "records_parsed": summary.records_parsed,
                "dockets_upserted": summary.dockets_upserted,
                "authorities_backlinked": summary.authorities_backlinked,
                "records_skipped": summary.records_skipped,
                "error_count": len(summary.errors),
            },
            sort_keys=True,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
