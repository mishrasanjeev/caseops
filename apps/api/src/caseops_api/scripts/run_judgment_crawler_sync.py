"""Scheduled / manual batch CLI for official judgment & order website crawlers.

Runs all 11 zero-CAPTCHA, robots.txt-compliant official Indian Tribunal,
Regulator, Supreme Court, and High Court feeds and indexes newly published
PDFs into ``authority_documents`` & ``authority_document_chunks`` (pgvector):

    python -m caseops_api.scripts.run_judgment_crawler_sync --max-per-source 10
    python -m caseops_api.scripts.run_judgment_crawler_sync \
        --sources ibbi_nclat,cci_antitrust,sebi_adjudication
"""

from __future__ import annotations

import argparse
import json
import sys

from caseops_api.core.observability import configure_logging
from caseops_api.db.session import get_session_factory
from caseops_api.schemas.authorities import JudgmentCrawlerSyncRequest
from caseops_api.services.judgment_website_crawlers import (
    OFFICIAL_JUDGMENT_PORTALS,
    sync_official_judgment_portals,
)


def main(argv: list[str] | None = None) -> int:
    configure_logging()
    parser = argparse.ArgumentParser(
        description="Sync official zero-CAPTCHA Indian judgment & order portals into the corpus."
    )
    parser.add_argument(
        "--sources",
        default="",
        help=(
            "Comma-separated source keys to crawl (default: all 11 portals). "
            f"Valid: {', '.join(p.source_key for p in OFFICIAL_JUDGMENT_PORTALS)}"
        ),
    )
    parser.add_argument(
        "--max-per-source",
        type=int,
        default=5,
        help="Maximum new PDF orders to ingest per portal in this run (1..15).",
    )
    parser.add_argument(
        "--force-refresh",
        action="store_true",
        help="Bypass the 6-hour listing cache and fetch fresh portal listing pages.",
    )
    parser.add_argument(
        "--no-embed",
        action="store_true",
        help="Persist extracted full text & metadata without computing vector embeddings.",
    )
    args = parser.parse_args(argv)
    sources = [s.strip() for s in args.sources.split(",") if s.strip()] or None
    payload = JudgmentCrawlerSyncRequest(
        sources=sources,
        max_per_source=max(1, min(15, args.max_per_source)),
        force_refresh=bool(args.force_refresh),
        embed_documents=not bool(args.no_embed),
    )
    session_factory = get_session_factory()
    with session_factory() as session:
        result = sync_official_judgment_portals(session, payload=payload)
    print(json.dumps(result.model_dump(mode="json"), indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
