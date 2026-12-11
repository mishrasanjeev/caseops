from __future__ import annotations

import logging

from caseops_api.core.observability import configure_logging
from caseops_api.db.session import get_session_factory
from caseops_api.services.ip_journal_feed import run_ip_india_journal_feed
from caseops_api.services.ip_patent_journal_archive import run_patent_journal_archive
from caseops_api.services.ip_watch import run_journal_watch_scheduler

logger = logging.getLogger(__name__)


def main() -> int:
    configure_logging()
    session_factory = get_session_factory()
    failed_stages: list[str] = []

    try:
        with session_factory() as session:
            result = run_journal_watch_scheduler(session)
        logger.info(
            "journal watch due=%s checked=%s cost_paused=%s provider_paused=%s "
            "manual_only=%s external_calls=%s",
            result.due_profiles,
            result.checked_profiles,
            result.cost_paused_profiles,
            result.provider_paused_profiles,
            result.manual_profiles,
            result.external_calls,
        )
    except Exception:
        logger.exception("ip_journal_watch_stage_failed stage=journal_watch_scheduler")
        failed_stages.append("journal_watch_scheduler")

    # The public Trade Marks Journal feed: off unless the platform kill switch
    # and at least one workspace setting are on.
    try:
        with session_factory() as session:
            feed = run_ip_india_journal_feed(session)
        logger.info(
            "journal feed status=%s listing_checked=%s check=%s/%s discovered=%s fetched=%s "
            "failed=%s entries=%s review=%s requests=%s workspaces=%s hits=%s",
            feed.status,
            feed.listing_checked,
            feed.check_status,
            feed.check_reason,
            feed.documents_discovered,
            feed.documents_fetched,
            feed.documents_failed,
            feed.entries_stored,
            feed.review_entries,
            feed.external_requests,
            feed.workspace_runs,
            feed.hits_created,
        )
        registry = feed.registry_sync
        if registry is not None:
            logger.info(
                "journal registry sync status=%s workspaces=%s candidates=%s snapshots=%s "
                "differences=%s inaccessible=%s failed=%s",
                registry.status,
                registry.workspaces,
                registry.candidate_links_created,
                registry.snapshots_recorded,
                registry.differences_raised,
                registry.skipped_inaccessible,
                registry.failed_pairs,
            )
    except Exception:
        logger.exception("ip_journal_watch_stage_failed stage=ip_india_journal_feed")
        failed_stages.append("ip_india_journal_feed")

    # The public Patent and Design Journal archive: newest unread issue first,
    # then a bounded backfill. Off when its platform flag is off.
    try:
        with session_factory() as session:
            archive = run_patent_journal_archive(session)
        logger.info(
            "patent journal archive status=%s listing_checked=%s check=%s/%s discovered=%s "
            "fetched=%s failed=%s notices=%s review=%s pending=%s requests=%s",
            archive.status,
            archive.listing_checked,
            archive.check_status,
            archive.check_reason,
            archive.documents_discovered,
            archive.documents_fetched,
            archive.documents_failed,
            archive.notices_stored,
            archive.review_notices,
            archive.documents_pending,
            archive.external_requests,
        )
    except Exception:
        logger.exception("ip_journal_watch_stage_failed stage=patent_journal_archive")
        failed_stages.append("patent_journal_archive")

    return 1 if failed_stages else 0


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
