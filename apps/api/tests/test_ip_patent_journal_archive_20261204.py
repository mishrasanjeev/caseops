"""Public Patent and Design Journal archive (owner decision 2026-12-04).

"Keep the old ones stored and keep syncing daily." The scheduled job reads the
official listing once a day, fetches the newest unread issue first and then
backfills, and stores each notice with its lineage. A fake site stands in for
IP India and counts every request; all journal content is synthetic.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta

import httpx
import pytest
from fastapi.testclient import TestClient
from fpdf import FPDF
from sqlalchemy import select

from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    IpPublicJournalCheck,
    IpPublicJournalDocument,
    IpPublicJournalNotice,
)
from caseops_api.db.session import get_session_factory
from caseops_api.services import ip_patent_journal_archive as archive
from caseops_api.services.ip_india_journal_source import (
    PATENT_LISTING_URL,
    PATENT_SOURCE_KEY,
    ROBOTS_URL,
    document_url,
)
from tests.test_ip_india_patent_journal_parser_20261204 import (
    DESIGNS_FIRST,
    FER_FIRST,
    GRANTS,
    _publication,
)
from tests.test_ip_journal_feed_20261122 import _html, _pdf_response, _Source

NOW = datetime(2026, 12, 1, 3, 0, tzinfo=UTC)
FOLDER = "ipo-docs\\IPIndia_Docs\\PAT\\2026\\"
NEW = [
    FOLDER + "48_2026\\Official Journal (48-2026) 27.11.2026) 1st part.pdf",
    FOLDER + "48_2026\\Official Journal (48-2026) 27.11.2026) 3rd docx.pdf",
    FOLDER + "48_2026\\Official Journal (48-2026) 27.11.2026) Design.pdf",
]
OLDER = [FOLDER + "47_2026\\Official Journal (47-2026) 20.11.2026) 1st part.pdf"]
ANCIENT = [FOLDER.replace("2026", "2024") + "01_2024\\Official Journal (01-2024) 1st part.pdf"]


def _pdf(pages: list[str]) -> bytes:
    document = FPDF()
    document.set_font("Helvetica", size=7)
    for page in pages:
        document.add_page()
        for line in page.splitlines():
            if line.strip():
                document.cell(text=line, new_x="LMARGIN", new_y="NEXT")
    return bytes(document.output())


def _row(serial: int, number: str, published: str, files: list[str]) -> str:
    forms = "".join(
        '<form action="/IPOJournal/Journal/ViewJournal" method="post" target="_blank">'
        f'<input type="hidden" name="FileName" value="{name}" />'
        '<button type="submit" class="btn btn-link">Part</button></form>'
        for name in files
    )
    return (
        f"<tr><td>{serial}</td><td>{number}</td><td>{published}</td><td>{published}</td>"
        f'<td class="table-grid">{forms}</td></tr>'
    )


def _listing() -> str:
    return (
        "<html><body><h2><span>Patent and Design Journal</span></h2>"
        '<table id="Journal" class="table"><thead><tr><th>Sr. No.</th><th>Journal No.</th>'
        "<th>Date of Publication</th><th>Date of Availability</th><th>Download</th></tr>"
        "</thead><tbody>"
        + _row(1, "48/2026", "27/11/2026", NEW)
        + _row(2, "47/2026", "20/11/2026", OLDER)
        + _row(3, "01/2024", "05/01/2024", ANCIENT)
        + "</tbody></table></body></html>"
    )


def _site() -> _Source:
    routes: dict = {ROBOTS_URL: httpx.Response(404), PATENT_LISTING_URL: _html(_listing())}
    routes[document_url(NEW[0])] = _pdf_response(_pdf([_publication(152531)]))
    routes[document_url(NEW[1])] = _pdf_response(_pdf([FER_FIRST, GRANTS]))
    routes[document_url(NEW[2])] = _pdf_response(_pdf([DESIGNS_FIRST]))
    routes[document_url(OLDER[0])] = _pdf_response(
        _pdf([_publication(150001, number="202611990777")])
    )
    return _Source(routes)


def _run(source: _Source, now: datetime = NOW) -> archive.PatentJournalArchiveResult:
    with get_session_factory()() as session:
        return archive.run_patent_journal_archive(session, now=now, client_factory=source.client)


def _notices() -> list[IpPublicJournalNotice]:
    with get_session_factory()() as session:
        return list(
            session.scalars(
                select(IpPublicJournalNotice).order_by(
                    IpPublicJournalNotice.created_at, IpPublicJournalNotice.notice_index
                )
            )
        )


def _documents() -> dict[str, IpPublicJournalDocument]:
    with get_session_factory()() as session:
        return {
            row.file_name: row
            for row in session.scalars(
                select(IpPublicJournalDocument).where(
                    IpPublicJournalDocument.source_key == PATENT_SOURCE_KEY
                )
            )
        }


def test_newest_issue_first_then_backfill_and_nothing_is_fetched_twice(
    client: TestClient,
) -> None:
    source = _site()

    first = _run(source)
    assert first.status == "ran"
    assert (first.listing_checked, first.check_status) == (True, "succeeded")
    # The 2024 issue is outside the default one-year horizon.
    assert first.documents_discovered == 4
    assert first.documents_fetched == archive.MAX_DOCUMENTS_PER_RUN == 2
    assert first.documents_pending == 2
    documents = _documents()
    assert set(documents) == set(NEW + OLDER)
    fetched = sorted(name for name, row in documents.items() if row.status != "pending")
    # Both fetched files belong to the newest issue.
    assert all("48_2026" in name for name in fetched)
    assert source.requests[:2] == [ROBOTS_URL, PATENT_LISTING_URL]

    second = _run(source, NOW + timedelta(hours=2))
    # Inside the daily interval: the listing is not requested again.
    assert second.listing_checked is False
    assert second.documents_fetched == 2
    assert second.documents_pending == 0
    assert source.requests.count(PATENT_LISTING_URL) == 1

    before = len(source.requests)
    third = _run(source, NOW + timedelta(hours=4))
    assert (third.documents_fetched, third.external_requests) == (0, 0)
    assert len(source.requests) == before

    notices = _notices()
    by_kind: dict[str, list[IpPublicJournalNotice]] = {}
    for notice in notices:
        by_kind.setdefault(notice.notice_kind, []).append(notice)
    assert {kind: len(rows) for kind, rows in by_kind.items()} == {
        "patent_publication": 2,
        "patent_examination_report": 2,
        "patent_grant": 2,
        "design_registration": 2,
    }
    publication = next(
        row for row in by_kind["patent_publication"] if row.application_number == "202611990001"
    )
    assert publication.application_key == "202611990001"
    assert publication.event_date == date(2026, 11, 27)
    assert publication.party_names_json[0] == "Synthetic University"
    assert publication.journal_page == "152531"
    grant = by_kind["patent_grant"][0]
    assert (grant.patent_number, grant.application_key, grant.office) == (
        "699001",
        "201911990021",
        "DELHI",
    )
    document = _documents()[NEW[0]]
    assert document.status == "parsed"
    assert document.content_sha256 and document.retrieved_at is not None
    assert document.parser_version == "ipindia-pdj-pdf-v1"
    assert document.source_url == document_url(NEW[0])
    # A day later the listing is read again and finds nothing new.
    fourth = _run(source, NOW + timedelta(hours=21))
    assert (fourth.listing_checked, fourth.documents_discovered) == (True, 0)
    assert len(_notices()) == len(notices)


def test_the_store_carries_no_tenant_column() -> None:
    columns = set(IpPublicJournalNotice.__table__.columns.keys())
    assert "company_id" not in columns
    assert {"application_key", "patent_number", "design_number", "text_sha256"} <= columns


def test_the_platform_flag_stops_every_request(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("CASEOPS_IP_PATENT_JOURNAL_ARCHIVE_ENABLED", "false")
    get_settings.cache_clear()
    source = _site()
    try:
        result = _run(source)
    finally:
        monkeypatch.delenv("CASEOPS_IP_PATENT_JOURNAL_ARCHIVE_ENABLED")
        get_settings.cache_clear()
    assert result.status == "disabled"
    assert source.requests == []
    assert _documents() == {}


def test_a_deeper_horizon_reaches_older_issues(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("CASEOPS_IP_PATENT_JOURNAL_BACKFILL_DAYS", "1200")
    get_settings.cache_clear()
    try:
        result = _run(_site())
    finally:
        monkeypatch.delenv("CASEOPS_IP_PATENT_JOURNAL_BACKFILL_DAYS")
        get_settings.cache_clear()
    assert result.documents_discovered == 5
    assert ANCIENT[0] in _documents()


def test_a_refusal_is_recorded_and_not_retried_inside_the_interval(client: TestClient) -> None:
    refused = _Source({ROBOTS_URL: httpx.Response(404), PATENT_LISTING_URL: _html("no", 403)})
    first = _run(refused)
    assert (first.check_status, first.check_reason) == ("refused", "access_refused")
    before = len(refused.requests)
    second = _run(refused, NOW + timedelta(hours=2))
    assert (second.check_status, second.check_reason) == ("skipped", "recently_refused")
    assert len(refused.requests) == before
    with get_session_factory()() as session:
        checks = session.scalars(
            select(IpPublicJournalCheck).where(
                IpPublicJournalCheck.source_key == PATENT_SOURCE_KEY
            )
        ).all()
    assert [row.status for row in checks] == ["refused"]


def test_a_changed_listing_layout_fails_closed(client: TestClient) -> None:
    changed = _Source(
        {ROBOTS_URL: httpx.Response(404), PATENT_LISTING_URL: _html("<html><p>moved</p></html>")}
    )
    result = _run(changed)
    assert (result.check_status, result.check_reason) == ("failed", "listing_layout_changed")
    assert _documents() == {}
