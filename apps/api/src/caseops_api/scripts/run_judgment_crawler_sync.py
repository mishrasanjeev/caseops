"""Scheduled / manual batch CLI for official judgment & order website crawlers.

Runs all 25 zero-CAPTCHA, robots.txt-compliant official Indian Tribunal,
Regulator, Supreme Court, and High Court feeds (IBBI x9, NCLAT Live + Archive,
CCI Antitrust + Combination x3, SAT + SEBI x8, TDSAT, TRAI x2) and indexes
newly published PDFs into ``authority_documents`` & ``authority_document_chunks``
(pgvector):

    caseops-sync-judgment-crawlers --max-per-source 25 --max-pages 5 --allow-ocr
    python -m caseops_api.scripts.run_judgment_crawler_sync \
        --sources ibbi_nclat,cci_combination_s31,tdsat_judgments,sat_via_sebi
"""

from __future__ import annotations

import argparse
import json
import logging
import sys

from sqlalchemy import text

from caseops_api.core.observability import configure_logging
from caseops_api.db.session import get_session_factory
from caseops_api.schemas.authorities import JudgmentCrawlerSyncRequest
from caseops_api.scripts.ingest_missing_hcs_job import collect_db_storage_snapshot
from caseops_api.services.judgment_website_crawlers import (
    OFFICIAL_JUDGMENT_PORTALS,
    sync_official_judgment_portals,
)

logger = logging.getLogger(__name__)


def main(argv: list[str] | None = None) -> int:
    configure_logging()
    parser = argparse.ArgumentParser(
        prog="caseops-sync-judgment-crawlers",
        description=(
            "Sync all 25 official zero-CAPTCHA Indian judgment, tribunal, and "
            "regulator portals into the pgvector corpus."
        ),
    )
    parser.add_argument(
        "--sources",
        default="",
        help=(
            "Comma-separated source keys to crawl (default: all 25 portals). "
            f"Valid: {', '.join(p.source_key for p in OFFICIAL_JUDGMENT_PORTALS)}"
        ),
    )
    parser.add_argument(
        "--max-per-source",
        type=int,
        default=25,
        help="Maximum new PDF orders to ingest per portal in this run (1..50).",
    )
    parser.add_argument(
        "--max-pages",
        type=int,
        default=5,
        help="Maximum listing pages / rolling windows to traverse per portal (1..20).",
    )
    parser.add_argument(
        "--force-refresh",
        action="store_true",
        help="Bypass the 6-hour listing cache and fetch fresh portal listing pages.",
    )
    parser.add_argument(
        "--allow-ocr",
        action="store_true",
        help="Enable OCR fallback for image-only scanned PDFs (recommended for Cloud Run Jobs).",
    )
    parser.add_argument(
        "--no-embed",
        action="store_true",
        help="Persist extracted full text & metadata without computing vector embeddings.",
    )
    parser.add_argument(
        "--max-wall-seconds",
        type=float,
        default=3000.0,
        help="Soft wall-clock runtime budget in seconds before stopping gracefully.",
    )
    parser.add_argument(
        "--min-disk-headroom-gb",
        type=float,
        default=15.0,
        help="Skip sync safely when PostgreSQL free disk headroom falls below this GiB floor.",
    )
    parser.add_argument(
        "--db-disk-capacity-gb",
        type=float,
        default=200.0,
        help="Provisioned Cloud SQL disk capacity in GiB used for headroom checks.",
    )
    args = parser.parse_args(argv)

    sources = [s.strip() for s in args.sources.split(",") if s.strip()] or None
    payload = JudgmentCrawlerSyncRequest(
        sources=sources,
        max_per_source=max(1, min(50, args.max_per_source)),
        max_pages=max(1, min(20, args.max_pages)),
        force_refresh=bool(args.force_refresh),
        embed_documents=not bool(args.no_embed),
        allow_ocr=bool(args.allow_ocr),
    )
    session_factory = get_session_factory()
    with session_factory() as session:
        storage = collect_db_storage_snapshot(
            session, db_disk_capacity_gb=float(args.db_disk_capacity_gb)
        )
        headroom_gb = storage.get("db_headroom_gb")
        if headroom_gb is not None and float(headroom_gb) < float(args.min_disk_headroom_gb):
            print(
                json.dumps(
                    {
                        "event": "judgment_crawler_sync_skipped_disk_headroom",
                        "db_headroom_gb": headroom_gb,
                        "min_disk_headroom_gb": args.min_disk_headroom_gb,
                    },
                    sort_keys=True,
                ),
                flush=True,
            )
            return 0

        result = sync_official_judgment_portals(
            session,
            payload=payload,
            max_wall_seconds=args.max_wall_seconds if args.max_wall_seconds > 0 else None,
        )
        if (
            result.total_ingested > 0
            and session.bind is not None
            and session.bind.dialect.name == "postgresql"
        ):
            try:
                session.execute(text("ANALYZE authority_documents"))
                session.commit()
            except Exception as exc:
                session.rollback()
                logger.warning("Post-crawl ANALYZE authority_documents skipped: %s", exc)

    print(json.dumps(result.model_dump(mode="json"), indent=2), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
