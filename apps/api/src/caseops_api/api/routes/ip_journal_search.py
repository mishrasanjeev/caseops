"""Search over the stored official IP India journals (public reference data)."""

from __future__ import annotations

from datetime import date
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query

from caseops_api.api.dependencies import DbSession, require_capability
from caseops_api.schemas.ip_journal_search import (
    IpJournalMatchResponse,
    IpJournalSearchResponse,
    IpJournalSearchSource,
)
from caseops_api.services.ip_journal_matches import list_journal_matches
from caseops_api.services.ip_journal_search import search_ip_journals
from caseops_api.services.session_context import SessionContext

router = APIRouter()


@router.get("/journal-search", response_model=IpJournalSearchResponse)
def journal_search(
    session: DbSession,
    context: Annotated[SessionContext, Depends(require_capability("ip:read"))],
    q: Annotated[str, Query(min_length=2, max_length=200)],
    source: Annotated[IpJournalSearchSource, Query()] = "patent_design",
    kind: Annotated[
        Literal[
            "patent_publication",
            "patent_examination_report",
            "patent_grant",
            "design_registration",
        ]
        | None,
        Query(),
    ] = None,
    published_from: Annotated[date | None, Query()] = None,
    published_to: Annotated[date | None, Query()] = None,
    limit: Annotated[int, Query(ge=1, le=50)] = 25,
    offset: Annotated[int, Query(ge=0, le=500)] = 0,
    cursor: Annotated[str | None, Query(max_length=512)] = None,
) -> IpJournalSearchResponse:
    # The stores are public reference data with no tenant column; the
    # capability check only limits the screen to members who can read IP work.
    return search_ip_journals(
        session,
        query=q,
        source=source,
        kind=kind,
        published_from=published_from,
        published_to=published_to,
        limit=limit,
        offset=offset,
        cursor=cursor,
    )


@router.get("/journal-matches", response_model=IpJournalMatchResponse)
def journal_matches(
    session: DbSession,
    context: Annotated[SessionContext, Depends(require_capability("ip:read"))],
    scope: Annotated[Literal["patent", "design"], Query()] = "patent",
    limit: Annotated[int, Query(ge=1, le=50)] = 25,
    offset: Annotated[int, Query(ge=0, le=500)] = 0,
    cursor: Annotated[str | None, Query(max_length=512)] = None,
) -> IpJournalMatchResponse:
    return list_journal_matches(
        session,
        context=context,
        scope=scope,
        limit=limit,
        offset=offset,
        cursor=cursor,
    )
