"""Search the stored official IP India journals.

Reads only the shared public stores the scheduled journal job fills: the Trade
Marks Journal advertisements and the Patent and Design Journal notices. It
sends no request to IP India and touches no tenant record.

A query that looks like a number is matched exactly (application, patent or
design number). Anything else is matched as words: every word must appear in
the notice's title, party names or printed row. Each result carries the journal
number, date and page it came from, so it can be cited and checked.

The archive is not the register. A result says what a journal issue printed on
its date; it does not say what the record's status is today, and an issue the
archive has not read yet is not searched. The response states the range of
issues covered.
"""

from __future__ import annotations

import re
from datetime import date
from typing import Any, Literal

from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session
from sqlalchemy.sql.elements import ColumnElement

from caseops_api.db.models import (
    IpPublicJournalDocument,
    IpPublicJournalEntry,
    IpPublicJournalNotice,
)
from caseops_api.schemas.ip_journal_search import (
    IpJournalSearchCoverage,
    IpJournalSearchItem,
    IpJournalSearchResponse,
)
from caseops_api.services.ip_identifier_rules import normalize_ip_identifier
from caseops_api.services.ip_india_journal_source import PATENT_SOURCE_KEY, SOURCE_KEY

JournalSource = Literal["patent_design", "trademark"]

MAX_TERMS = 6
MIN_TERM_LENGTH = 2
MAX_OFFSET = 500
SUMMARY_LENGTH = 320

_NUMBER = re.compile(r"\d{4,12}(-\d{3})?|\d{1,6}/[A-Za-z]{2,7}/\d{4}")
_DESIGN_BASE = re.compile(r"\d{5,7}")

# The expression the PostgreSQL trigram index is built on; keep them identical.
TRADEMARK_SEARCH_TEXT = func.lower(
    func.coalesce(IpPublicJournalEntry.mark_text, "")
    + " "
    + func.coalesce(IpPublicJournalEntry.proprietor_name, "")
)


def notice_search_text(title: str | None, party_names: list[str], fields: dict[str, Any]) -> str:
    """Lower-cased text a notice is found by: title, parties and printed row."""

    parts = [title or "", *party_names]
    parts.extend(str(name) for name in fields.get("inventors") or [])
    for key in ("row_text", "proprietor_as_published", "classification"):
        if fields.get(key):
            parts.append(str(fields[key]))
    return " ".join(" ".join(parts).lower().split())


def _terms(query: str) -> list[str]:
    words = [word for word in re.split(r"\s+", query.lower()) if len(word) >= MIN_TERM_LENGTH]
    return words[:MAX_TERMS]


def _like(term: str) -> str:
    escaped = term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


def _words(column: ColumnElement[str], terms: list[str]) -> ColumnElement[bool]:
    return and_(*(column.like(_like(term), escape="\\") for term in terms))


def _coverage(session: Session, source_key: str) -> IpJournalSearchCoverage:
    read = IpPublicJournalDocument.status.in_(("parsed", "needs_review"))
    row = session.execute(
        select(
            func.count(IpPublicJournalDocument.id),
            func.min(IpPublicJournalDocument.journal_date),
            func.max(IpPublicJournalDocument.journal_date),
        ).where(IpPublicJournalDocument.source_key == source_key, read)
    ).one()
    pending = session.scalar(
        select(func.count(IpPublicJournalDocument.id)).where(
            IpPublicJournalDocument.source_key == source_key,
            IpPublicJournalDocument.status == "pending",
        )
    )
    return IpJournalSearchCoverage(
        files_read=row[0] or 0,
        earliest_journal_date=row[1],
        latest_journal_date=row[2],
        files_pending=pending or 0,
    )


def _summary(value: str | None) -> str | None:
    if not value:
        return None
    return value if len(value) <= SUMMARY_LENGTH else value[: SUMMARY_LENGTH - 1].rstrip() + "…"


def _patent_design(
    session: Session,
    *,
    query: str,
    kind: str | None,
    published_from: date | None,
    published_to: date | None,
    limit: int,
    offset: int,
) -> list[IpJournalSearchItem]:
    conditions: list[ColumnElement[bool]] = [
        IpPublicJournalDocument.source_key == PATENT_SOURCE_KEY,
        IpPublicJournalNotice.status == "parsed",
    ]
    if _NUMBER.fullmatch(query):
        matches = [
            IpPublicJournalNotice.application_key == normalize_ip_identifier(query),
            IpPublicJournalNotice.patent_number == query,
            IpPublicJournalNotice.design_number == query,
        ]
        if _DESIGN_BASE.fullmatch(query):
            # A design number typed without its ``-001`` view suffix.
            matches.append(IpPublicJournalNotice.design_number.like(f"{query}-%"))
        conditions.append(or_(*matches))
    else:
        terms = _terms(query)
        if not terms:
            return []
        conditions.append(_words(IpPublicJournalNotice.search_text, terms))
    if kind:
        conditions.append(IpPublicJournalNotice.notice_kind == kind)
    if published_from:
        conditions.append(IpPublicJournalDocument.journal_date >= published_from)
    if published_to:
        conditions.append(IpPublicJournalDocument.journal_date <= published_to)
    rows = session.execute(
        select(IpPublicJournalNotice, IpPublicJournalDocument)
        .join(
            IpPublicJournalDocument,
            IpPublicJournalDocument.id == IpPublicJournalNotice.document_id,
        )
        .where(*conditions)
        .order_by(
            IpPublicJournalDocument.journal_date.desc(),
            IpPublicJournalNotice.document_id,
            IpPublicJournalNotice.notice_index,
        )
        .limit(limit)
        .offset(offset)
    ).all()
    items: list[IpJournalSearchItem] = []
    for notice, document in rows:
        fields = notice.fields_json or {}
        items.append(
            IpJournalSearchItem(
                id=notice.id,
                source="patent_design",
                notice_kind=notice.notice_kind,
                application_number=notice.application_number,
                patent_number=notice.patent_number,
                design_number=notice.design_number,
                title=notice.title,
                parties=list(notice.party_names_json or []),
                office=notice.office,
                event_date=notice.event_date,
                classification=fields.get("classification") or fields.get("locarno_class"),
                summary=_summary(
                    fields.get("abstract")
                    or fields.get("row_text")
                    or fields.get("proprietor_as_published")
                ),
                journal_number=document.journal_number,
                journal_date=document.journal_date,
                journal_page=notice.journal_page,
                pdf_page_start=notice.page_start,
                pdf_page_end=notice.page_end,
                source_url=document.source_url,
            )
        )
    return items


def _trademark(
    session: Session,
    *,
    query: str,
    published_from: date | None,
    published_to: date | None,
    limit: int,
    offset: int,
) -> list[IpJournalSearchItem]:
    conditions: list[ColumnElement[bool]] = [
        IpPublicJournalDocument.source_key == SOURCE_KEY,
        IpPublicJournalEntry.status == "parsed",
    ]
    if _NUMBER.fullmatch(query):
        conditions.append(IpPublicJournalEntry.application_number == query)
    else:
        terms = _terms(query)
        if not terms:
            return []
        conditions.append(_words(TRADEMARK_SEARCH_TEXT, terms))
    if published_from:
        conditions.append(IpPublicJournalDocument.journal_date >= published_from)
    if published_to:
        conditions.append(IpPublicJournalDocument.journal_date <= published_to)
    rows = session.execute(
        select(IpPublicJournalEntry, IpPublicJournalDocument)
        .join(
            IpPublicJournalDocument,
            IpPublicJournalDocument.id == IpPublicJournalEntry.document_id,
        )
        .where(*conditions)
        .order_by(
            IpPublicJournalDocument.journal_date.desc(),
            IpPublicJournalEntry.document_id,
            IpPublicJournalEntry.entry_index,
        )
        .limit(limit)
        .offset(offset)
    ).all()
    return [
        IpJournalSearchItem(
            id=entry.id,
            source="trademark",
            notice_kind="trade_mark_advertisement",
            application_number=entry.application_number,
            patent_number=None,
            design_number=None,
            title=entry.mark_text,
            parties=[entry.proprietor_name] if entry.proprietor_name else [],
            office=entry.registry_office,
            event_date=document.journal_date,
            classification=", ".join(str(number) for number in entry.class_numbers_json or [])
            or None,
            summary=None,
            journal_number=document.journal_number,
            journal_date=document.journal_date,
            journal_page=entry.journal_page,
            pdf_page_start=entry.page_start,
            pdf_page_end=entry.page_end,
            source_url=document.source_url,
        )
        for entry, document in rows
    ]


def search_ip_journals(
    session: Session,
    *,
    query: str,
    source: JournalSource,
    kind: str | None = None,
    published_from: date | None = None,
    published_to: date | None = None,
    limit: int = 25,
    offset: int = 0,
) -> IpJournalSearchResponse:
    cleaned = " ".join(query.split())
    offset = min(offset, MAX_OFFSET)
    if source == "trademark":
        items = _trademark(
            session,
            query=cleaned,
            published_from=published_from,
            published_to=published_to,
            limit=limit + 1,
            offset=offset,
        )
        coverage = _coverage(session, SOURCE_KEY)
    else:
        items = _patent_design(
            session,
            query=cleaned,
            kind=kind,
            published_from=published_from,
            published_to=published_to,
            limit=limit + 1,
            offset=offset,
        )
        coverage = _coverage(session, PATENT_SOURCE_KEY)
    return IpJournalSearchResponse(
        items=items[:limit],
        has_more=len(items) > limit,
        limit=limit,
        offset=offset,
        coverage=coverage,
    )


__all__ = ["TRADEMARK_SEARCH_TEXT", "notice_search_text", "search_ip_journals"]
