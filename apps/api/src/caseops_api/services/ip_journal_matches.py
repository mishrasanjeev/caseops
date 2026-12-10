"""Journal notices about a workspace's own patent and design records.

Reads the shared public Patent and Design Journal archive and the workspace's
records, and reports where an official number on a record the member can see
appears in a stored journal notice:

- a patent application, by its Indian application number (publication,
  examination report issued, grant) or its patent number (grant);
- a design record, by the design number in its application or registration
  identifier.

It writes nothing. It never records a prosecution event, changes a phase or
sets a deadline: a notice is something for a member to read and act on through
the record's own sourced writers. Only an identical number is reported, and a
record the member cannot see (a wall, another tenant) is never matched.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Literal

from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session
from sqlalchemy.sql.elements import ColumnElement

from caseops_api.db.ip_specialist_models import (
    IpSpecialistRecord,
    IpSpecialistWorkflow,
    IpSpecialistWorkflowVersion,
)
from caseops_api.db.models import (
    IpDocketRecord,
    IpPatentApplication,
    IpPatentApplicationIdentity,
    IpPublicJournalDocument,
    IpPublicJournalNotice,
)
from caseops_api.schemas.ip_journal_search import (
    IpJournalMatchItem,
    IpJournalMatchResponse,
)
from caseops_api.services.ip_identifier_rules import normalize_ip_identifier
from caseops_api.services.ip_india_journal_source import PATENT_SOURCE_KEY
from caseops_api.services.ip_journal_search import (
    decode_journal_cursor,
    encode_journal_cursor,
    notice_item,
)
from caseops_api.services.matter_access import visible_ip_dockets_filter
from caseops_api.services.pagination import (
    keyset_desc_asc_asc,
    validate_cursor_offset_exclusivity,
)
from caseops_api.services.session_context import SessionContext

MatchScope = Literal["patent", "design"]

# A workspace's records are read newest first up to this many; beyond it the
# response says the list is incomplete.
MAX_TRACKED_RECORDS = 2000
MAX_OFFSET = 500
INDIA_CODES = frozenset({"in", "ind", "india"})

_DESIGN_NUMBER = re.compile(r"(\d{5,7})(?:\s*-\s*(\d{3}))?")


@dataclass(frozen=True, slots=True)
class _Record:
    record_kind: str
    record_id: str
    docket_id: str
    title: str
    matched_on: str
    matched_value: str


def _visible_dockets(
    session: Session, context: SessionContext, record_type: str
) -> list[ColumnElement[bool]]:
    return [
        IpDocketRecord.company_id == context.company.id,
        IpDocketRecord.record_type == record_type,
        ~IpDocketRecord.archived_by_matter_disposal,
        visible_ip_dockets_filter(session, context=context),
    ]


def _patent_records(
    session: Session, context: SessionContext
) -> tuple[dict[str, list[_Record]], dict[str, list[_Record]], bool]:
    """Records by normalised application number and by patent number."""

    rows = session.execute(
        select(
            IpPatentApplicationIdentity.identifier_kind,
            IpPatentApplicationIdentity.value_key,
            IpPatentApplication.id,
            IpDocketRecord.id,
            IpDocketRecord.title,
        )
        .join(
            IpPatentApplication,
            and_(
                IpPatentApplication.id == IpPatentApplicationIdentity.application_id,
                IpPatentApplication.company_id == IpPatentApplicationIdentity.company_id,
            ),
        )
        .join(IpDocketRecord, IpDocketRecord.id == IpPatentApplication.docket_id)
        .where(
            IpPatentApplicationIdentity.company_id == context.company.id,
            IpPatentApplicationIdentity.jurisdiction == "IN",
            IpPatentApplicationIdentity.identifier_kind.in_(("application", "grant")),
            *_visible_dockets(session, context, "patent_application"),
        )
        .order_by(IpPatentApplication.id.desc())
        .limit(MAX_TRACKED_RECORDS + 1)
    ).all()
    by_application: dict[str, list[_Record]] = {}
    by_patent: dict[str, list[_Record]] = {}
    for kind, value_key, application_id, docket_id, title in rows[:MAX_TRACKED_RECORDS]:
        key = normalize_ip_identifier(value_key)
        if not key:
            continue
        record = _Record(
            record_kind="patent_application",
            record_id=application_id,
            docket_id=docket_id,
            title=title,
            matched_on="application_number" if kind == "application" else "patent_number",
            matched_value=value_key,
        )
        (by_application if kind == "application" else by_patent).setdefault(key, []).append(record)
    return by_application, by_patent, len(rows) > MAX_TRACKED_RECORDS


def _design_records(
    session: Session, context: SessionContext
) -> tuple[dict[str, list[_Record]], dict[str, list[_Record]], bool]:
    """Records by full design number (``447554-001``) and by its base number."""

    rows = session.execute(
        select(
            IpSpecialistRecord.id,
            IpSpecialistWorkflowVersion.facts_json,
            IpDocketRecord.id,
            IpDocketRecord.title,
        )
        .join(
            IpSpecialistWorkflow,
            and_(
                IpSpecialistWorkflow.record_id == IpSpecialistRecord.id,
                IpSpecialistWorkflow.company_id == IpSpecialistRecord.company_id,
                IpSpecialistWorkflow.kind == "design_application",
            ),
        )
        .join(
            IpSpecialistWorkflowVersion,
            and_(
                IpSpecialistWorkflowVersion.workflow_id == IpSpecialistWorkflow.id,
                IpSpecialistWorkflowVersion.company_id == IpSpecialistWorkflow.company_id,
                IpSpecialistWorkflowVersion.version == IpSpecialistWorkflow.version,
            ),
        )
        .join(IpDocketRecord, IpDocketRecord.id == IpSpecialistRecord.docket_id)
        .where(
            IpSpecialistRecord.company_id == context.company.id,
            IpSpecialistRecord.domain == "design",
            *_visible_dockets(session, context, "design_intake"),
        )
        .order_by(IpSpecialistWorkflow.id.desc())
        .limit(MAX_TRACKED_RECORDS + 1)
    ).all()
    by_full: dict[str, list[_Record]] = {}
    by_base: dict[str, list[_Record]] = {}
    for record_id, facts, docket_id, title in rows[:MAX_TRACKED_RECORDS]:
        facts = facts or {}
        if str(facts.get("jurisdiction") or "").strip().casefold() not in INDIA_CODES:
            continue
        for field in ("registration_identifier", "identifier_as_supplied"):
            value = str(facts.get(field) or "").strip()
            number = _DESIGN_NUMBER.fullmatch(value)
            if number is None:
                # Anything but a bare design number is not guessed at.
                continue
            record = _Record(
                record_kind="design",
                record_id=record_id,
                docket_id=docket_id,
                title=title,
                matched_on="design_number",
                matched_value=value,
            )
            if number.group(2):
                by_full.setdefault(f"{number.group(1)}-{number.group(2)}", []).append(record)
            else:
                by_base.setdefault(number.group(1), []).append(record)
    return by_full, by_base, len(rows) > MAX_TRACKED_RECORDS


def list_journal_matches(
    session: Session,
    *,
    context: SessionContext,
    scope: MatchScope,
    limit: int = 25,
    offset: int = 0,
    cursor: str | None = None,
) -> IpJournalMatchResponse:
    validate_cursor_offset_exclusivity(cursor=cursor, offset=offset)
    decoded_cursor = decode_journal_cursor(cursor) if cursor is not None else None
    offset = min(offset, MAX_OFFSET)
    conditions: list[ColumnElement[bool]] = []
    if scope == "patent":
        by_application, by_patent, truncated = _patent_records(session, context)
        if by_application:
            conditions.append(IpPublicJournalNotice.application_key.in_(sorted(by_application)))
        if by_patent:
            conditions.append(IpPublicJournalNotice.patent_number.in_(sorted(by_patent)))
        tracked = len(by_application) + len(by_patent)
    else:
        by_full, by_base, truncated = _design_records(session, context)
        if by_full:
            conditions.append(IpPublicJournalNotice.design_number.in_(sorted(by_full)))
        conditions.extend(
            IpPublicJournalNotice.design_number.like(f"{base}-%") for base in sorted(by_base)
        )
        tracked = len(by_full) + len(by_base)
    if not conditions:
        return IpJournalMatchResponse(
            items=[],
            has_more=False,
            limit=limit,
            offset=offset,
            next_cursor=None,
            tracked_numbers=0,
            records_truncated=truncated,
        )
    where_clauses: list[ColumnElement[bool]] = [
        IpPublicJournalDocument.source_key == PATENT_SOURCE_KEY,
        IpPublicJournalNotice.status == "parsed",
        or_(*conditions),
    ]
    if decoded_cursor is not None:
        c_date, c_doc_id, c_idx = decoded_cursor
        where_clauses.append(
            keyset_desc_asc_asc(
                IpPublicJournalDocument.journal_date,
                IpPublicJournalNotice.document_id,
                IpPublicJournalNotice.notice_index,
                c_date,
                c_doc_id,
                c_idx,
            )
        )
    statement = (
        select(IpPublicJournalNotice, IpPublicJournalDocument)
        .join(
            IpPublicJournalDocument,
            IpPublicJournalDocument.id == IpPublicJournalNotice.document_id,
        )
        .where(*where_clauses)
        .order_by(
            IpPublicJournalDocument.journal_date.desc(),
            IpPublicJournalNotice.document_id.asc(),
            IpPublicJournalNotice.notice_index.asc(),
        )
    )
    if decoded_cursor is None and offset > 0:
        statement = statement.offset(offset)
    rows = session.execute(statement.limit(limit + 1)).all()
    has_more = len(rows) > limit
    page_rows = rows[:limit]
    items: list[IpJournalMatchItem] = []
    for notice, document in page_rows:
        if scope == "patent":
            records = [
                *by_application.get(notice.application_key or "", []),
                *by_patent.get(notice.patent_number or "", []),
            ]
        else:
            number = notice.design_number or ""
            records = [*by_full.get(number, []), *by_base.get(number.split("-")[0], [])]
        seen: set[str] = set()
        for record in records:
            if record.record_id in seen:
                continue
            seen.add(record.record_id)
            items.append(
                IpJournalMatchItem(
                    record_kind=record.record_kind,
                    record_id=record.record_id,
                    docket_id=record.docket_id,
                    record_title=record.title,
                    matched_on=record.matched_on,
                    matched_value=record.matched_value,
                    notice=notice_item(notice, document),
                )
            )
    next_cursor = (
        encode_journal_cursor(
            page_rows[-1][1].journal_date,
            page_rows[-1][0].document_id,
            page_rows[-1][0].notice_index,
        )
        if has_more and page_rows
        else None
    )
    return IpJournalMatchResponse(
        items=items,
        has_more=has_more,
        limit=limit,
        offset=offset,
        next_cursor=next_cursor,
        tracked_numbers=tracked,
        records_truncated=truncated,
    )


__all__ = ["MAX_TRACKED_RECORDS", "list_journal_matches"]
