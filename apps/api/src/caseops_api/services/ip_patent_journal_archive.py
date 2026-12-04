"""Public archive of the official Patent and Design Journal.

The scheduled journal job calls this after the Trade Marks Journal feed. Each
pass:

1. checks the official listing at most once a day and records every issue file
   inside the backfill horizon that it has not seen;
2. downloads a bounded number of pending files, newest issue first, so a new
   issue is always read before older ones are backfilled;
3. parses each file into notices in the shared public store.

The store holds only what the journal prints, with its URL, retrieval time and
content hash. It has no tenant column and no tenant data is written to it.
Nothing already fetched is fetched again, so the pass is safe to re-run.

Unlike the trade mark feed this does not wait for a workspace to opt in: the
archive is a platform reference that search and record matching read. The
platform flag ``ip_patent_journal_archive_enabled`` stops every request.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from hashlib import sha256

from sqlalchemy import select
from sqlalchemy.orm import Session

from caseops_api.core.settings import Settings, get_settings
from caseops_api.db.models import (
    IpPublicJournalCheck,
    IpPublicJournalDocument,
    IpPublicJournalNotice,
)
from caseops_api.services.ip_identifier_rules import normalize_ip_identifier
from caseops_api.services.ip_india_journal_parser import JournalPdfError, extract_page_texts
from caseops_api.services.ip_india_journal_source import (
    PATENT_LISTING_URL,
    PATENT_SOURCE_KEY,
    IpIndiaJournalClient,
    JournalListing,
    JournalSourceError,
    JournalSourceRefused,
)
from caseops_api.services.ip_india_patent_journal_parser import (
    PARSER_VERSION,
    parse_patent_journal_pages,
)
from caseops_api.services.ip_journal_search import notice_search_text

LISTING_CHECK_INTERVAL = timedelta(hours=20)
# Files run to tens of megabytes and thousands of pages; two per pass keeps the
# job inside its time and memory limits and the source lightly used.
MAX_DOCUMENTS_PER_RUN = 2
MAX_DOCUMENT_ATTEMPTS = 3


@dataclass(slots=True)
class PatentJournalArchiveResult:
    status: str
    listing_checked: bool = False
    check_status: str | None = None
    check_reason: str | None = None
    documents_discovered: int = 0
    documents_fetched: int = 0
    documents_failed: int = 0
    notices_stored: int = 0
    review_notices: int = 0
    documents_pending: int = 0
    external_requests: int = 0


def _aware(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def _record_check(
    session: Session,
    *,
    now: datetime,
    status: str,
    reason: str | None = None,
    http_status: int | None = None,
    listing_sha256: str | None = None,
    issues: int = 0,
    discovered: int = 0,
) -> None:
    session.add(
        IpPublicJournalCheck(
            source_key=PATENT_SOURCE_KEY,
            status=status,
            reason_code=reason,
            http_status=http_status,
            listing_sha256=listing_sha256,
            issues_listed=issues,
            documents_discovered=discovered,
            checked_at=now,
        )
    )
    session.commit()


def _record_listing(
    session: Session, listing: JournalListing, *, now: datetime, backfill_days: int
) -> int:
    horizon = now.date() - timedelta(days=backfill_days)
    wanted = [
        item
        for item in listing.files
        if item.journal_date >= horizon
        and (item.available_on is None or item.available_on <= now.date())
    ]
    if not wanted:
        return 0
    known = set(
        session.execute(
            select(IpPublicJournalDocument.journal_number, IpPublicJournalDocument.file_name).where(
                IpPublicJournalDocument.source_key == PATENT_SOURCE_KEY
            )
        ).all()
    )
    created = 0
    for item in wanted:
        if (item.journal_number, item.file_name) in known:
            continue
        known.add((item.journal_number, item.file_name))
        allowed = item.source_url is not None
        session.add(
            IpPublicJournalDocument(
                source_key=PATENT_SOURCE_KEY,
                journal_number=item.journal_number,
                journal_date=item.journal_date,
                available_on=item.available_on,
                file_name=item.file_name,
                # A name outside the allowed shape is never requested; it is
                # kept, linked to the listing that named it, for review.
                source_url=item.source_url or PATENT_LISTING_URL,
                status="pending" if allowed else "failed",
                attempts=0,
                error_code=None if allowed else "file_name_not_allowed",
                entry_count=0,
                review_count=0,
                discovered_at=now,
                updated_at=now,
            )
        )
        created += 1
    return created


def _store_document(
    session: Session, document: IpPublicJournalDocument, data: bytes, *, now: datetime
) -> None:
    document.retrieved_at = now
    document.content_sha256 = sha256(data).hexdigest()
    document.byte_size = len(data)
    document.parser_version = PARSER_VERSION
    document.updated_at = now
    try:
        pages = extract_page_texts(data)
    except JournalPdfError:
        document.status = "failed"
        document.error_code = "pdf_unreadable"
        return
    parsed = parse_patent_journal_pages(pages, journal_date=document.journal_date)
    for notice in parsed.notices:
        session.add(
            IpPublicJournalNotice(
                document_id=document.id,
                notice_index=notice.notice_index,
                notice_kind=notice.notice_kind,
                status=notice.status,
                review_reason=(notice.review_reason or "")[:200] or None,
                page_start=notice.page_start,
                page_end=notice.page_end,
                journal_page=notice.journal_page,
                application_number=notice.application_number,
                application_key=(
                    normalize_ip_identifier(notice.application_number)[:40]
                    if notice.application_number
                    else None
                ),
                patent_number=notice.patent_number,
                design_number=notice.design_number,
                title=notice.title,
                party_names_json=list(notice.party_names),
                office=notice.office,
                event_date=notice.event_date,
                fields_json=notice.fields,
                search_text=(
                    notice_search_text(notice.title, list(notice.party_names), notice.fields)
                    if notice.status == "parsed"
                    else None
                ),
                text_sha256=notice.text_sha256,
                created_at=now,
            )
        )
    document.page_count = parsed.page_count
    document.entry_count = parsed.parsed_count
    document.review_count = parsed.review_count
    document.status = "needs_review" if parsed.review_count else "parsed"


def _fetch(
    session: Session,
    client: IpIndiaJournalClient,
    *,
    now: datetime,
    backfill_days: int,
    result: PatentJournalArchiveResult,
) -> None:
    last = session.scalar(
        select(IpPublicJournalCheck)
        .where(IpPublicJournalCheck.source_key == PATENT_SOURCE_KEY)
        .order_by(IpPublicJournalCheck.checked_at.desc())
        .limit(1)
    )
    recently_checked = last is not None and now - _aware(last.checked_at) < LISTING_CHECK_INTERVAL
    if recently_checked and last is not None and last.status == "refused":
        # The source refused us recently; send nothing until the interval passes.
        result.check_status, result.check_reason = "skipped", "recently_refused"
        return
    if not recently_checked:
        result.listing_checked = True
        try:
            body, listing = client.fetch_patent_listing()
        except JournalSourceRefused as exc:
            result.check_status, result.check_reason = "refused", exc.reason_code
            _record_check(
                session, now=now, status="refused", reason=exc.reason_code,
                http_status=exc.http_status,
            )
            return
        except JournalSourceError as exc:
            result.check_status, result.check_reason = "failed", exc.reason_code
            _record_check(
                session, now=now, status="failed", reason=exc.reason_code,
                http_status=exc.http_status,
            )
            return
        discovered = _record_listing(session, listing, now=now, backfill_days=backfill_days)
        result.documents_discovered = discovered
        result.check_status = "succeeded"
        _record_check(
            session, now=now, status="succeeded", http_status=200,
            listing_sha256=sha256(body).hexdigest(), issues=listing.issues,
            discovered=discovered,
        )
    horizon = now.date() - timedelta(days=backfill_days)
    pending = list(
        session.scalars(
            select(IpPublicJournalDocument)
            .where(
                IpPublicJournalDocument.source_key == PATENT_SOURCE_KEY,
                IpPublicJournalDocument.status == "pending",
                IpPublicJournalDocument.journal_date >= horizon,
            )
            .order_by(
                IpPublicJournalDocument.journal_date.desc(), IpPublicJournalDocument.file_name
            )
            .limit(MAX_DOCUMENTS_PER_RUN)
        )
    )
    for document in pending:
        try:
            data = client.fetch_document(document.source_url)
        except JournalSourceRefused as exc:
            document.attempts += 1
            document.error_code = exc.reason_code
            document.status = "failed" if document.attempts >= MAX_DOCUMENT_ATTEMPTS else "pending"
            document.updated_at = now
            result.documents_failed += 1
            result.check_status, result.check_reason = "refused", exc.reason_code
            _record_check(
                session, now=now, status="refused", reason=exc.reason_code,
                http_status=exc.http_status,
            )
            return
        except JournalSourceError as exc:
            document.attempts += 1
            document.error_code = exc.reason_code
            document.status = "failed" if document.attempts >= MAX_DOCUMENT_ATTEMPTS else "pending"
            document.updated_at = now
            result.documents_failed += 1
            session.commit()
            continue
        document.attempts += 1
        _store_document(session, document, data, now=now)
        session.commit()
        result.documents_fetched += 1
        result.notices_stored += document.entry_count
        result.review_notices += document.review_count


def run_patent_journal_archive(
    session: Session,
    *,
    now: datetime | None = None,
    settings: Settings | None = None,
    client_factory: Callable[[], IpIndiaJournalClient] | None = None,
) -> PatentJournalArchiveResult:
    """One scheduled pass: newest unread issue first, then older ones."""

    active = settings or get_settings()
    if not active.ip_patent_journal_archive_enabled:
        return PatentJournalArchiveResult(status="disabled")
    current = _aware(now) if now else datetime.now(UTC)
    result = PatentJournalArchiveResult(status="ran")
    client = client_factory() if client_factory else IpIndiaJournalClient()
    try:
        _fetch(
            session,
            client,
            now=current,
            backfill_days=active.ip_patent_journal_backfill_days,
            result=result,
        )
    finally:
        result.external_requests = client.requests_made
        client.close()
    result.documents_pending = len(
        session.scalars(
            select(IpPublicJournalDocument.id).where(
                IpPublicJournalDocument.source_key == PATENT_SOURCE_KEY,
                IpPublicJournalDocument.status == "pending",
            )
        ).all()
    )
    return result


__all__ = [
    "LISTING_CHECK_INTERVAL",
    "MAX_DOCUMENTS_PER_RUN",
    "PatentJournalArchiveResult",
    "run_patent_journal_archive",
]
