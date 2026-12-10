"""Wave 4B — Keyset pagination & opt-in totals contract tests across all 10 endpoints.

Verifies for every converted list endpoint:
1. Walking all pages with ``limit=2`` via ``cursor`` yields exact set & order
   parity with unpaged/offset results (0 duplicates, 0 skipped rows, even with
   concurrent inserts at the head).
2. ``include_total=False`` emits 0 ``COUNT(`` SQL statements (and skips
   ``_portfolio_counts`` on ``/api/ip/portfolio``).
3. Default ``include_total=True`` preserves legacy ``total`` / ``counts`` fields.
4. Malformed cursor -> 422, ``cursor`` + ``offset > 0`` -> 422, plus endpoint-
   specific exclusivity rules (``turns`` with ``snapshot``/``latest``,
   ``hearing-follow-up`` without ``queue`` or mismatched queue cursor).
5. ``/api/clients/`` real keyset pagination across ``is_active`` transition and
   case-insensitive ``lower(name)`` ties with ``Client.id`` tie-breaker.
6. ``/api/ip/documents`` bounded chunked keyset fetching preserving ethical
   walls without loading the entire company table.
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, date, datetime, timedelta
from uuid import uuid4

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import event, select, update

from caseops_api.db.models import (
    AssistantSession,
    AssistantSessionStatus,
    AssistantTurn,
    AssistantTurnRole,
    AssistantTurnStatus,
    AuditEvent,
    Client,
    ClientType,
    CompanyNotice,
    CompanyNoticeMatterLink,
    IpDocument,
    IpDocumentLink,
    IpDocumentTaxonomyEntry,
    IpDocumentVersion,
    IpPublicJournalDocument,
    IpPublicJournalEntry,
    IpPublicJournalNotice,
    Matter,
    MembershipRole,
    TrademarkApplication,
)
from caseops_api.db.session import get_engine, get_session_factory
from caseops_api.services.ip_india_journal_source import PATENT_SOURCE_KEY, SOURCE_KEY
from caseops_api.services.pagination import (
    decode_cursor,
    decode_keyset_payload,
    decode_timestamp_cursor,
    encode_cursor,
    encode_keyset_payload,
    validate_cursor_offset_exclusivity,
)
from tests.test_auth_company import auth_headers, bootstrap_company
from tests.test_clients import _mk_matter
from tests.test_ip_journal_watch import (
    _colleague,
    _ingest,
    _publication,
    _word_profile,
)
from tests.test_ip_journal_watch import (
    _fixture as _watch_fixture,
)
from tests.test_ip_patent_applications import _create as _create_patent_app
from tests.test_ip_patent_applications import _setup as _setup_patent_app
from tests.test_ip_portfolio_listing import (
    _application as _portfolio_application,
)
from tests.test_ip_portfolio_listing import (
    _asset as _portfolio_asset,
)
from tests.test_ip_portfolio_listing import (
    _docket as _portfolio_docket,
)
from tests.test_ip_record_workflow import _particulars


@contextmanager
def _capture_sql() -> Iterator[list[str]]:
    engine = get_engine()
    statements: list[str] = []

    def _before_cursor_execute(
        _conn, _cursor, statement: str, _parameters, _context, _executemany
    ) -> None:
        statements.append(statement)

    event.listen(engine, "before_cursor_execute", _before_cursor_execute)
    try:
        yield statements
    finally:
        event.remove(engine, "before_cursor_execute", _before_cursor_execute)


def _count_queries(statements: list[str]) -> list[str]:
    return [stmt for stmt in statements if "COUNT(" in stmt.upper()]


def _assert_422(response) -> None:
    assert response.status_code == 422, f"Expected 422, got {response.status_code}: {response.text}"


# ---------------------------------------------------------------------------
# 11. Shared pagination helpers
# ---------------------------------------------------------------------------


def test_pagination_shared_helpers_strict_validation_and_backwards_compat() -> None:
    now = datetime(2026, 12, 10, 12, 0, 0, tzinfo=UTC)
    token = encode_cursor(now, "row-1")
    decoded = decode_timestamp_cursor(token)
    assert decoded.updated_at == now
    assert decoded.id == "row-1"

    # Legacy decode_cursor remains forgiving.
    assert decode_cursor("not-valid-at-all") is None

    # Strict helpers reject bad cursors with 422.
    for bogus in (
        "",
        "   ",
        "not-base64!!",
        encode_keyset_payload({"u": "not-a-date", "i": "row-1"}),
        encode_keyset_payload({"u": now.isoformat(), "i": ""}),
        encode_keyset_payload({"u": now.isoformat(), "i": "row-1", "extra": 1}),
    ):
        with pytest.raises(HTTPException) as exc_info:
            decode_timestamp_cursor(bogus)
        assert exc_info.value.status_code == 422

    # Non-dict JSON fails decode_keyset_payload with 422.
    import base64

    arr_token = base64.urlsafe_b64encode(b"[1,2,3]").rstrip(b"=").decode("ascii")
    with pytest.raises(HTTPException) as exc_info:
        decode_keyset_payload(arr_token)
    assert exc_info.value.status_code == 422

    # Cursor + non-zero offset fails with 422.
    validate_cursor_offset_exclusivity(cursor=token, offset=0)
    validate_cursor_offset_exclusivity(cursor=None, offset=5)
    with pytest.raises(HTTPException) as exc_info:
        validate_cursor_offset_exclusivity(cursor=token, offset=1)
    assert exc_info.value.status_code == 422


# ---------------------------------------------------------------------------
# 1. Notices Register (GET /api/notices/)
# ---------------------------------------------------------------------------


def test_notices_opt_in_totals_and_cursor_stability(client: TestClient) -> None:
    boot = bootstrap_company(client)
    headers = auth_headers(str(boot["access_token"]))
    company_id = str(boot["company"]["id"])
    membership_id = str(boot["membership"]["id"])

    base_ts = datetime(2026, 10, 1, 10, 0, 0, tzinfo=UTC)
    with get_session_factory()() as session:
        # Include identical business_date + created_at ties to test tie-breaking.
        for idx in range(5):
            session.add(
                CompanyNotice(
                    company_id=company_id,
                    created_by_membership_id=membership_id,
                    subject=f"Notice {idx}",
                    direction="received",
                    status="Open",
                    received_on=date(2026, 10, 10 - (idx // 2)),
                    created_at=base_ts + timedelta(minutes=idx // 2),
                )
            )
        session.commit()

    # Default include_total=True returns legacy total.
    unpaged = client.get("/api/notices/", headers=headers, params={"limit": 50})
    assert unpaged.status_code == 200, unpaged.text
    unpaged_body = unpaged.json()
    assert unpaged_body["total"] == 5
    expected_ids = [row["id"] for row in unpaged_body["notices"]]
    assert len(expected_ids) == 5

    # Walk all pages with limit=2 and include_total=false, inserting a new row
    # at the head after page 1.
    walked_ids: list[str] = []
    cursor: str | None = None
    page_num = 0
    while True:
        params: dict[str, object] = {"limit": 2, "include_total": "false"}
        if cursor is not None:
            params["cursor"] = cursor
        with _capture_sql() as sqls:
            resp = client.get("/api/notices/", headers=headers, params=params)
        assert resp.status_code == 200, resp.text
        assert _count_queries(sqls) == [], f"Unexpected COUNT SQL: {_count_queries(sqls)}"
        body = resp.json()
        assert body["total"] is None
        walked_ids.extend(row["id"] for row in body["notices"])
        page_num += 1
        if page_num == 1:
            # Concurrent insert strictly ahead of page 1.
            with get_session_factory()() as session:
                session.add(
                    CompanyNotice(
                        company_id=company_id,
                        created_by_membership_id=membership_id,
                        subject="Concurrent head notice",
                        direction="received",
                        status="Open",
                        received_on=date(2026, 12, 31),
                        created_at=base_ts + timedelta(days=5),
                    )
                )
                session.commit()
        cursor = body["next_cursor"]
        if cursor is None:
            break

    assert walked_ids == expected_ids
    assert len(walked_ids) == len(set(walked_ids)) == 5

    # Malformed cursor -> 422.
    _assert_422(client.get("/api/notices/", headers=headers, params={"cursor": "bad-cursor"}))


# ---------------------------------------------------------------------------
# 2. IP Portfolio (GET /api/ip/portfolio)
# ---------------------------------------------------------------------------


def test_ip_portfolio_opt_in_totals_skips_portfolio_counts(client: TestClient) -> None:
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    headers = auth_headers(token)
    matter = _mk_matter(client, token, "W4B-PORT-01")
    docket = _portfolio_docket(client, headers, matter_id=matter["id"], title="Wave4B Mark")
    asset = _portfolio_asset(client, headers, docket_id=docket["id"], title="Wave4B Mark")

    created_ids: list[str] = []
    for idx in range(5):
        app = _portfolio_application(
            client,
            headers,
            docket_id=docket["id"],
            asset_id=asset["id"],
            jurisdiction=f"J{idx}",
            office=f"Office {idx}",
        )
        created_ids.append(app["id"])

    # Force a timestamp tie on two applications to verify deterministic id tie-breaker.
    tie_ts = datetime(2026, 11, 1, 9, 0, 0, tzinfo=UTC)
    with get_session_factory()() as session:
        session.execute(
            update(TrademarkApplication)
            .where(TrademarkApplication.id.in_(created_ids[:2]))
            .values(updated_at=tie_ts)
        )
        session.commit()

    # Default include_total=True returns counts & runs _portfolio_counts.
    with _capture_sql() as default_sqls:
        unpaged = client.get("/api/ip/portfolio", headers=headers, params={"limit": 50})
    assert unpaged.status_code == 200, unpaged.text
    unpaged_body = unpaged.json()
    assert unpaged_body["counts"] is not None
    assert unpaged_body["counts"]["total"] == 5
    assert any(
        "COUNT(" in s.upper() and "TRADEMARK_APPLICATIONS" in s.upper() for s in default_sqls
    )
    expected_ids = [row["application_id"] for row in unpaged_body["rows"]]
    assert len(expected_ids) == 5

    # Walk with limit=2 and include_total=false; verify _portfolio_counts is skipped.
    walked_ids: list[str] = []
    cursor: str | None = None
    page_num = 0
    while True:
        params: dict[str, object] = {"limit": 2, "include_total": "false"}
        if cursor is not None:
            params["cursor"] = cursor
        with _capture_sql() as sqls:
            resp = client.get("/api/ip/portfolio", headers=headers, params=params)
        assert resp.status_code == 200, resp.text
        portfolio_count_sqls = [
            s for s in sqls if "COUNT(" in s.upper() and "TRADEMARK_APPLICATIONS" in s.upper()
        ]
        assert portfolio_count_sqls == [], (
            f"Unexpected portfolio counts SQL: {portfolio_count_sqls}"
        )
        body = resp.json()
        assert body["counts"] is None
        assert body["latest_record_updated_at"] is None
        assert body["latest_registry_success_at"] is None
        walked_ids.extend(row["application_id"] for row in body["rows"])
        page_num += 1
        if page_num == 1:
            # Concurrent insert strictly ahead of page 1 (newest updated_at).
            extra = _portfolio_application(
                client,
                headers,
                docket_id=docket["id"],
                asset_id=asset["id"],
                jurisdiction="ZZ",
                office="Head Office",
            )
            with get_session_factory()() as session:
                session.execute(
                    update(TrademarkApplication)
                    .where(TrademarkApplication.id == extra["id"])
                    .values(updated_at=datetime(2026, 12, 31, 23, 59, 0, tzinfo=UTC))
                )
                session.commit()
        cursor = body["next_cursor"]
        if cursor is None:
            break

    assert walked_ids == expected_ids
    assert len(walked_ids) == len(set(walked_ids)) == 5


# ---------------------------------------------------------------------------
# 3. Matter Audit Events (GET /api/matters/{matter_id}/audit-events)
# ---------------------------------------------------------------------------


def test_matter_audit_events_keyset_pagination_and_opt_in_totals(client: TestClient) -> None:
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    headers = auth_headers(token)
    company_id = str(boot["company"]["id"])
    matter = _mk_matter(client, token, "W4B-AUD-01")
    matter_id = str(matter["id"])

    base_ts = datetime(2026, 10, 5, 10, 0, 0, tzinfo=UTC)
    with get_session_factory()() as session:
        for idx in range(6):
            session.add(
                AuditEvent(
                    company_id=company_id,
                    actor_type="user",
                    matter_id=matter_id,
                    action=f"wave4b.matter_audit_{idx}",
                    target_type="matter",
                    target_id=matter_id,
                    result="success",
                    # Pairs share identical created_at to verify id DESC tie-break.
                    created_at=base_ts + timedelta(minutes=idx // 2),
                )
            )
        session.commit()

    url = f"/api/matters/{matter_id}/audit-events"
    # Baseline via offset walk + default include_total=True.
    first_default = client.get(url, headers=headers, params={"limit": 50})
    assert first_default.status_code == 200, first_default.text
    default_body = first_default.json()
    expected_total = default_body["total"]
    assert expected_total >= 6
    expected_ids = [row["id"] for row in default_body["events"]]

    offset_ids: list[str] = []
    offset = 0
    while True:
        r = client.get(url, headers=headers, params={"limit": 2, "offset": offset})
        assert r.status_code == 200, r.text
        rows = r.json()["events"]
        if not rows:
            break
        offset_ids.extend(row["id"] for row in rows)
        offset += len(rows)
    assert offset_ids == expected_ids

    # Keyset walk with limit=2, include_total=false, concurrent head insert after page 1.
    walked_ids: list[str] = []
    cursor: str | None = None
    first_cursor: str | None = None
    page_num = 0
    while True:
        params: dict[str, object] = {"limit": 2, "include_total": "false"}
        if cursor is not None:
            params["cursor"] = cursor
        with _capture_sql() as sqls:
            resp = client.get(url, headers=headers, params=params)
        assert resp.status_code == 200, resp.text
        assert _count_queries(sqls) == [], f"Unexpected COUNT SQL: {_count_queries(sqls)}"
        body = resp.json()
        assert body["total"] is None
        walked_ids.extend(row["id"] for row in body["events"])
        page_num += 1
        if page_num == 1:
            first_cursor = body["next_cursor"]
            assert first_cursor is not None
            with get_session_factory()() as session:
                session.add(
                    AuditEvent(
                        company_id=company_id,
                        actor_type="user",
                        matter_id=matter_id,
                        action="wave4b.concurrent_head",
                        target_type="matter",
                        target_id=matter_id,
                        result="success",
                        created_at=datetime(2026, 12, 31, 23, 0, 0, tzinfo=UTC),
                    )
                )
                session.commit()
        cursor = body["next_cursor"]
        if cursor is None:
            break

    assert walked_ids == expected_ids
    assert len(walked_ids) == len(set(walked_ids)) == expected_total

    # 422 validation: malformed cursor, cursor + offset > 0.
    _assert_422(client.get(url, headers=headers, params={"cursor": "bad-cursor"}))
    _assert_422(
        client.get(url, headers=headers, params={"cursor": first_cursor, "offset": 1})
    )


# ---------------------------------------------------------------------------
# 4. IP Docket Audit Events (GET /api/ip/dockets/{docket_id}/audit)
# ---------------------------------------------------------------------------


def test_ip_docket_audit_events_keyset_pagination_and_opt_in_totals(client: TestClient) -> None:
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    headers = auth_headers(token)
    company_id = str(boot["company"]["id"])
    matter = _mk_matter(client, token, "W4B-IPAUD-01")
    docket = _portfolio_docket(client, headers, matter_id=matter["id"], title="Audit Docket")
    docket_id = str(docket["id"])

    base_ts = datetime(2026, 10, 6, 10, 0, 0, tzinfo=UTC)
    with get_session_factory()() as session:
        for idx in range(6):
            session.add(
                AuditEvent(
                    company_id=company_id,
                    actor_type="user",
                    ip_docket_id=docket_id,
                    action=f"wave4b.ip_audit_{idx}",
                    target_type="ip_docket",
                    target_id=docket_id,
                    result="success",
                    created_at=base_ts + timedelta(minutes=idx // 2),
                )
            )
        session.commit()

    url = f"/api/ip/dockets/{docket_id}/audit"
    unpaged = client.get(url, headers=headers, params={"limit": 50})
    assert unpaged.status_code == 200, unpaged.text
    default_body = unpaged.json()
    expected_total = default_body["total"]
    assert expected_total >= 6
    expected_ids = [row["id"] for row in default_body["events"]]

    walked_ids: list[str] = []
    cursor: str | None = None
    first_cursor: str | None = None
    page_num = 0
    while True:
        params: dict[str, object] = {"limit": 2, "include_total": "false"}
        if cursor is not None:
            params["cursor"] = cursor
        with _capture_sql() as sqls:
            resp = client.get(url, headers=headers, params=params)
        assert resp.status_code == 200, resp.text
        assert _count_queries(sqls) == [], f"Unexpected COUNT SQL: {_count_queries(sqls)}"
        body = resp.json()
        assert body["total"] is None
        walked_ids.extend(row["id"] for row in body["events"])
        page_num += 1
        if page_num == 1:
            first_cursor = body["next_cursor"]
            assert first_cursor is not None
            with get_session_factory()() as session:
                session.add(
                    AuditEvent(
                        company_id=company_id,
                        actor_type="user",
                        ip_docket_id=docket_id,
                        action="wave4b.ip_concurrent_head",
                        target_type="ip_docket",
                        target_id=docket_id,
                        result="success",
                        created_at=datetime(2026, 12, 31, 23, 0, 0, tzinfo=UTC),
                    )
                )
                session.commit()
        cursor = body["next_cursor"]
        if cursor is None:
            break

    assert walked_ids == expected_ids
    assert len(walked_ids) == len(set(walked_ids)) == expected_total

    _assert_422(client.get(url, headers=headers, params={"cursor": "bad-cursor"}))
    _assert_422(
        client.get(url, headers=headers, params={"cursor": first_cursor, "offset": 1})
    )


# ---------------------------------------------------------------------------
# 5. IP Journal Search & Matches (GET /api/ip/journal-search & /journal-matches)
# ---------------------------------------------------------------------------


def test_ip_journal_search_and_matches_keyset_pagination(client: TestClient) -> None:
    _boot, headers, _, payload = _setup_patent_app(client)
    pin = payload["facts"]["source"]
    payload["facts"]["identifiers"] = [
        {"identifier_kind": "application", "raw_value": "202611880001", "source": pin},
    ]
    created_app = _create_patent_app(client, headers, payload)
    assert created_app.status_code == 201, created_app.text

    now = datetime(2026, 11, 20, 12, 0, 0, tzinfo=UTC)
    with get_session_factory()() as session:
        # Patent/design docs across two dates, with two docs sharing the same date.
        p_docs = [
            IpPublicJournalDocument(
                id=f"00000000-0000-0000-0000-0000000000p{i}",
                source_key=PATENT_SOURCE_KEY,
                journal_number=f"4{i}/2026",
                journal_date=date(2026, 11, 20 if i < 2 else 13),
                file_name=f"patent_part_{i}.pdf",
                source_url=f"https://example.invalid/patent_{i}.pdf",
                status="parsed",
                discovered_at=now,
                updated_at=now,
            )
            for i in range(3)
        ]
        session.add_all(p_docs)
        session.flush()
        for doc_idx, doc in enumerate(p_docs):
            for n_idx in range(2):
                session.add(
                    IpPublicJournalNotice(
                        document_id=doc.id,
                        notice_index=n_idx,
                        notice_kind="patent_publication",
                        status="parsed",
                        application_number="202611880001",
                        application_key="202611880001",
                        title=f"Quantum turbine doc {doc_idx} item {n_idx}",
                        search_text=f"quantum turbine doc {doc_idx} item {n_idx}",
                        page_start=n_idx + 1,
                        page_end=n_idx + 1,
                        text_sha256=f"{doc_idx}{n_idx}" * 32,
                        created_at=now,
                    )
                )

        # Trademark docs across two dates with same-date doc tie + multiple entries.
        tm_docs = [
            IpPublicJournalDocument(
                id=f"00000000-0000-0000-0000-0000000000t{i}",
                source_key=SOURCE_KEY,
                journal_number=f"220{i}",
                journal_date=date(2026, 11, 20 if i < 2 else 13),
                file_name=f"tm_part_{i}.pdf",
                source_url=f"https://example.invalid/tm_{i}.pdf",
                status="parsed",
                discovered_at=now,
                updated_at=now,
            )
            for i in range(3)
        ]
        session.add_all(tm_docs)
        session.flush()
        for doc_idx, doc in enumerate(tm_docs):
            for e_idx in range(2):
                session.add(
                    IpPublicJournalEntry(
                        document_id=doc.id,
                        entry_index=e_idx,
                        status="parsed",
                        application_number=f"5500{doc_idx}{e_idx}",
                        mark_text=f"SOLARIS WAVE {doc_idx}-{e_idx}",
                        proprietor_name="Solaris Holdings",
                        page_start=e_idx + 1,
                        page_end=e_idx + 1,
                        text_sha256=f"a{doc_idx}{e_idx}" + "0" * 61,
                        created_at=now,
                    )
                )
        session.commit()

    # --- 5a. Patent/design journal-search ---
    p_expected = [
        row["id"]
        for row in client.get(
            "/api/ip/journal-search",
            headers=headers,
            params={"q": "quantum turbine", "source": "patent_design", "limit": 50},
        ).json()["items"]
    ]
    assert len(p_expected) == 6
    p_walked: list[str] = []
    cursor: str | None = None
    first_p_cursor: str | None = None
    page_num = 0
    while True:
        params: dict[str, object] = {
            "q": "quantum turbine",
            "source": "patent_design",
            "limit": 2,
        }
        if cursor is not None:
            params["cursor"] = cursor
        resp = client.get("/api/ip/journal-search", headers=headers, params=params)
        assert resp.status_code == 200, resp.text
        body = resp.json()
        p_walked.extend(row["id"] for row in body["items"])
        page_num += 1
        if page_num == 1:
            first_p_cursor = body["next_cursor"]
            assert first_p_cursor is not None
            # Concurrent newer issue insert at the head.
            with get_session_factory()() as session:
                head_doc = IpPublicJournalDocument(
                    id="00000000-0000-0000-0000-000000000p99",
                    source_key=PATENT_SOURCE_KEY,
                    journal_number="52/2026",
                    journal_date=date(2026, 12, 25),
                    file_name="patent_head.pdf",
                    source_url="https://example.invalid/patent_head.pdf",
                    status="parsed",
                    discovered_at=now,
                    updated_at=now,
                )
                session.add(head_doc)
                session.flush()
                session.add(
                    IpPublicJournalNotice(
                        document_id=head_doc.id,
                        notice_index=0,
                        notice_kind="patent_publication",
                        status="parsed",
                        application_number="202611880001",
                        application_key="202611880001",
                        title="Quantum turbine concurrent head",
                        search_text="quantum turbine concurrent head",
                        page_start=1,
                        page_end=1,
                        text_sha256="9" * 64,
                        created_at=now,
                    )
                )
                session.commit()
        cursor = body["next_cursor"]
        if cursor is None:
            break
    assert p_walked == p_expected
    assert len(p_walked) == len(set(p_walked)) == 6

    # --- 5b. Trademark journal-search ---
    tm_expected = [
        row["id"]
        for row in client.get(
            "/api/ip/journal-search",
            headers=headers,
            params={"q": "solaris wave", "source": "trademark", "limit": 50},
        ).json()["items"]
    ]
    assert len(tm_expected) == 6
    tm_walked: list[str] = []
    cursor = None
    while True:
        params = {"q": "solaris wave", "source": "trademark", "limit": 2}
        if cursor is not None:
            params["cursor"] = cursor
        resp = client.get("/api/ip/journal-search", headers=headers, params=params)
        assert resp.status_code == 200, resp.text
        body = resp.json()
        tm_walked.extend(row["id"] for row in body["items"])
        cursor = body["next_cursor"]
        if cursor is None:
            break
    assert tm_walked == tm_expected
    assert len(tm_walked) == len(set(tm_walked)) == 6

    # --- 5c. Journal matches ---
    m_expected = [
        row["notice"]["id"]
        for row in client.get(
            "/api/ip/journal-matches",
            headers=headers,
            params={"scope": "patent", "limit": 50},
        ).json()["items"]
    ]
    assert len(m_expected) == 7  # 6 original + 1 concurrent head notice
    m_walked: list[str] = []
    cursor = None
    first_m_cursor: str | None = None
    while True:
        params = {"scope": "patent", "limit": 2}
        if cursor is not None:
            params["cursor"] = cursor
        resp = client.get("/api/ip/journal-matches", headers=headers, params=params)
        assert resp.status_code == 200, resp.text
        body = resp.json()
        if first_m_cursor is None:
            first_m_cursor = body["next_cursor"]
        m_walked.extend(row["notice"]["id"] for row in body["items"])
        cursor = body["next_cursor"]
        if cursor is None:
            break
    assert m_walked == m_expected
    assert len(m_walked) == len(set(m_walked)) == 7

    # 422 validation on both journal-search & journal-matches.
    _assert_422(
        client.get(
            "/api/ip/journal-search",
            headers=headers,
            params={"q": "quantum", "cursor": "bad"},
        )
    )
    _assert_422(
        client.get(
            "/api/ip/journal-search",
            headers=headers,
            params={"q": "quantum", "cursor": first_p_cursor, "offset": 1},
        )
    )
    _assert_422(
        client.get(
            "/api/ip/journal-matches",
            headers=headers,
            params={"scope": "patent", "cursor": "bad"},
        )
    )
    _assert_422(
        client.get(
            "/api/ip/journal-matches",
            headers=headers,
            params={"scope": "design", "cursor": "bad"},
        )
    )
    _assert_422(
        client.get(
            "/api/ip/journal-matches",
            headers=headers,
            params={"scope": "patent", "cursor": first_m_cursor, "offset": 1},
        )
    )


# ---------------------------------------------------------------------------
# 6. IP Watch Workspace (GET /api/ip/watch)
# ---------------------------------------------------------------------------


def test_ip_watch_workspace_keyset_pagination_and_opt_in_totals(client: TestClient) -> None:
    bootstrap, headers, docket, application = _watch_fixture(client, "W4BWATCH")
    owner = str(bootstrap["membership"]["id"])
    _word_profile(client, headers, docket_id=docket["id"], word="KESTREL", recipient=owner)
    for idx in range(4):
        _word_profile(
            client, headers, docket_id=docket["id"], word=f"NOHIT{idx:02d}", recipient=owner
        )

    for idx in range(5):
        pub = _publication(
            application_id=application["id"],
            application_number=f"TM-99{idx:05d}",
            journal_number=f"TMJ-{4000 + idx}",
            journal_date=f"2026-08-{idx + 1:02d}",
        )
        pub["mark_text"] = "KESTREL"
        pub["device_reference"] = None
        pub["raw_evidence"] = {"journal_heading": f"Trade Marks Journal No. {4000 + idx}"}
        _ingest(
            client,
            headers=headers,
            key=f"w4b-watch-{idx:04d}",
            publication=pub,
            cost_minor=0,
        )

    # Default include_total=True preserves legacy B4-ADJ-05 totals.
    unpaged = client.get("/api/ip/watch", headers=headers, params={"limit": 50})
    assert unpaged.status_code == 200, unpaged.text
    default_body = unpaged.json()
    assert default_body["profile_total"] == 5
    assert default_body["paused_profile_total"] == 0
    assert default_body["hit_total"] == 5
    assert default_body["publication_total"] == 5
    assert default_body["ingestion_run_total"] == 5
    assert default_body["intake_profile_count"] == 5
    expected_profile_ids = [row["id"] for row in default_body["profiles"]]
    expected_hit_ids = [row["id"] for row in default_body["hits"]]
    expected_pub_ids = {row["id"] for row in default_body["publications"]}

    # Walk all 3 cursors independently in lockstep with limit=2 and include_total=false.
    walked_profiles: list[str] = []
    walked_hits: list[str] = []
    walked_pubs: set[str] = set()
    p_cur: str | None = None
    h_cur: str | None = None
    pub_cur: str | None = None
    first_p_cur: str | None = None
    first_h_cur: str | None = None
    first_pub_cur: str | None = None
    p_done = h_done = pub_done = False

    while not (p_done and h_done and pub_done):
        params: dict[str, object] = {"limit": 2, "include_total": "false"}
        if p_cur is not None:
            params["profiles_cursor"] = p_cur
        if h_cur is not None:
            params["hits_cursor"] = h_cur
        if pub_cur is not None:
            params["publications_cursor"] = pub_cur
        with _capture_sql() as sqls:
            resp = client.get("/api/ip/watch", headers=headers, params=params)
        assert resp.status_code == 200, resp.text
        assert _count_queries(sqls) == [], f"Unexpected COUNT SQL: {_count_queries(sqls)}"
        body = resp.json()
        assert body["profile_total"] is None
        assert body["paused_profile_total"] is None
        assert body["hit_total"] is None
        assert body["publication_total"] is None
        assert body["ingestion_run_total"] is None
        assert body["intake_profile_count"] is None

        if not p_done:
            walked_profiles.extend(row["id"] for row in body["profiles"])
            if first_p_cur is None:
                first_p_cur = body["next_profiles_cursor"]
            p_cur = body["next_profiles_cursor"]
            if p_cur is None:
                p_done = True
        if not h_done:
            walked_hits.extend(row["id"] for row in body["hits"])
            if first_h_cur is None:
                first_h_cur = body["next_hits_cursor"]
            h_cur = body["next_hits_cursor"]
            if h_cur is None:
                h_done = True
        if not pub_done:
            walked_pubs.update(row["id"] for row in body["publications"])
            if first_pub_cur is None:
                first_pub_cur = body["next_publications_cursor"]
            pub_cur = body["next_publications_cursor"]
            if pub_cur is None:
                pub_done = True

    assert walked_profiles == expected_profile_ids
    assert walked_hits == expected_hit_ids
    assert walked_pubs == expected_pub_ids

    # 422 validation for malformed cursors and cursor + offset > 0.
    _assert_422(client.get("/api/ip/watch", headers=headers, params={"profiles_cursor": "bad"}))
    _assert_422(client.get("/api/ip/watch", headers=headers, params={"hits_cursor": "bad"}))
    _assert_422(client.get("/api/ip/watch", headers=headers, params={"publications_cursor": "bad"}))
    _assert_422(
        client.get(
            "/api/ip/watch",
            headers=headers,
            params={"profiles_cursor": first_p_cur, "offset": 1},
        )
    )
    _assert_422(
        client.get(
            "/api/ip/watch",
            headers=headers,
            params={"hits_cursor": first_h_cur, "offset": 1},
        )
    )
    _assert_422(
        client.get(
            "/api/ip/watch",
            headers=headers,
            params={"publications_cursor": first_pub_cur, "offset": 1},
        )
    )


# ---------------------------------------------------------------------------
# 7. Workspace Assistant Sessions & Turns
# ---------------------------------------------------------------------------


def test_workspace_assistant_sessions_and_turns_keyset_pagination(client: TestClient) -> None:
    boot = bootstrap_company(client)
    headers = auth_headers(str(boot["access_token"]))
    company_id = str(boot["company"]["id"])
    membership_id = str(boot["membership"]["id"])

    base_ts = datetime(2026, 10, 12, 10, 0, 0, tzinfo=UTC)
    session_ids: list[str] = []
    with get_session_factory()() as db:
        for idx in range(6):
            s = AssistantSession(
                company_id=company_id,
                created_by_membership_id=membership_id,
                title=f"Wave4B session {idx}",
                status=AssistantSessionStatus.ACTIVE.value,
                policy_version=1,
                retention_expires_at=base_ts + timedelta(days=90),
                created_at=base_ts + timedelta(minutes=idx),
                updated_at=base_ts + timedelta(minutes=idx // 2),
            )
            db.add(s)
            db.flush()
            session_ids.append(s.id)
        target_session_id = session_ids[0]
        for seq in range(1, 7):
            db.add(
                AssistantTurn(
                    company_id=company_id,
                    session_id=target_session_id,
                    sequence=seq,
                    role=(
                        AssistantTurnRole.USER.value
                        if seq % 2 == 1
                        else AssistantTurnRole.ASSISTANT.value
                    ),
                    status=AssistantTurnStatus.COMPLETED.value,
                    content_text=f"Turn content {seq}",
                    created_by_membership_id=membership_id,
                    created_at=base_ts + timedelta(seconds=seq),
                )
            )
        db.commit()

    # --- 7a. Sessions ---
    default_resp = client.get(
        "/api/workspace-assistant/sessions", headers=headers, params={"limit": 50}
    )
    assert default_resp.status_code == 200, default_resp.text
    default_body = default_resp.json()
    assert default_body["total"] == 6
    expected_session_ids = [row["id"] for row in default_body["items"]]

    walked_sessions: list[str] = []
    cursor: str | None = None
    first_s_cursor: str | None = None
    page_num = 0
    while True:
        params: dict[str, object] = {"limit": 2, "include_total": "false"}
        if cursor is not None:
            params["cursor"] = cursor
        with _capture_sql() as sqls:
            resp = client.get("/api/workspace-assistant/sessions", headers=headers, params=params)
        assert resp.status_code == 200, resp.text
        assert _count_queries(sqls) == [], f"Unexpected COUNT SQL: {_count_queries(sqls)}"
        body = resp.json()
        assert body["total"] is None
        walked_sessions.extend(row["id"] for row in body["items"])
        page_num += 1
        if page_num == 1:
            first_s_cursor = body["next_cursor"]
            assert first_s_cursor is not None
            with get_session_factory()() as db:
                db.add(
                    AssistantSession(
                        company_id=company_id,
                        created_by_membership_id=membership_id,
                        title="Concurrent head session",
                        status=AssistantSessionStatus.ACTIVE.value,
                        policy_version=1,
                        retention_expires_at=base_ts + timedelta(days=90),
                        created_at=datetime(2026, 12, 31, 20, 0, 0, tzinfo=UTC),
                        updated_at=datetime(2026, 12, 31, 20, 0, 0, tzinfo=UTC),
                    )
                )
                db.commit()
        cursor = body["next_cursor"]
        if cursor is None:
            break

    assert walked_sessions == expected_session_ids
    assert len(walked_sessions) == len(set(walked_sessions)) == 6
    _assert_422(
        client.get("/api/workspace-assistant/sessions", headers=headers, params={"cursor": "bad"})
    )
    _assert_422(
        client.get(
            "/api/workspace-assistant/sessions",
            headers=headers,
            params={"cursor": first_s_cursor, "offset": 1},
        )
    )

    # --- 7b. Turns ---
    turns_url = f"/api/workspace-assistant/sessions/{target_session_id}/turns"
    expected_turns = [
        (row["id"], row["sequence"])
        for row in client.get(turns_url, headers=headers, params={"limit": 50}).json()["items"]
    ]
    assert [seq for _, seq in expected_turns] == [1, 2, 3, 4, 5, 6]

    walked_turns: list[tuple[str, int]] = []
    cursor = None
    first_t_cursor: str | None = None
    while True:
        params = {"limit": 2}
        if cursor is not None:
            params["cursor"] = cursor
        resp = client.get(turns_url, headers=headers, params=params)
        assert resp.status_code == 200, resp.text
        body = resp.json()
        if first_t_cursor is None:
            first_t_cursor = body["next_cursor"]
        walked_turns.extend((row["id"], row["sequence"]) for row in body["items"])
        cursor = body["next_cursor"]
        if cursor is None:
            break

    assert walked_turns == expected_turns
    assert first_t_cursor is not None

    # latest=True must not return a forward next_cursor.
    latest_resp = client.get(turns_url, headers=headers, params={"limit": 2, "latest": "true"})
    assert latest_resp.status_code == 200, latest_resp.text
    assert latest_resp.json()["next_cursor"] is None

    # 422 validation on turns.
    _assert_422(client.get(turns_url, headers=headers, params={"cursor": "bad"}))
    _assert_422(
        client.get(turns_url, headers=headers, params={"cursor": first_t_cursor, "offset": 1})
    )
    _assert_422(
        client.get(
            turns_url, headers=headers, params={"cursor": first_t_cursor, "snapshot": "true"}
        )
    )
    _assert_422(
        client.get(turns_url, headers=headers, params={"cursor": first_t_cursor, "latest": "true"})
    )


# ---------------------------------------------------------------------------
# 8. Clients (GET /api/clients/)
# ---------------------------------------------------------------------------


def test_clients_keyset_pagination_across_active_transition_and_name_ties(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    headers = auth_headers(str(boot["access_token"]))
    company_id = str(boot["company"]["id"])

    with get_session_factory()() as session:
        session.add_all(
            [
                Client(
                    company_id=company_id,
                    name="Alpha Advisory",
                    client_type=ClientType.CORPORATE.value,
                    is_active=True,
                ),
                # Three active clients with case-insensitive lower(name) ties.
                Client(
                    company_id=company_id,
                    name="Beta Labs",
                    client_type=ClientType.CORPORATE.value,
                    is_active=True,
                ),
                Client(
                    company_id=company_id,
                    name="beta labs",
                    client_type=ClientType.INDIVIDUAL.value,
                    is_active=True,
                ),
                Client(
                    company_id=company_id,
                    name="BETA LABS",
                    client_type=ClientType.GOVERNMENT.value,
                    is_active=True,
                ),
                Client(
                    company_id=company_id,
                    name="Gamma Tech",
                    client_type=ClientType.CORPORATE.value,
                    is_active=True,
                ),
                # Two inactive clients with case-insensitive lower(name) ties.
                Client(
                    company_id=company_id,
                    name="Archive Corp",
                    client_type=ClientType.CORPORATE.value,
                    is_active=False,
                ),
                Client(
                    company_id=company_id,
                    name="archive corp",
                    client_type=ClientType.INDIVIDUAL.value,
                    is_active=False,
                ),
            ]
        )
        session.commit()

    unpaged = client.get("/api/clients/", headers=headers)
    assert unpaged.status_code == 200, unpaged.text
    expected_rows = unpaged.json()["clients"]
    expected_ids = [row["id"] for row in expected_rows]
    assert len(expected_ids) == 7
    # Active rows strictly precede inactive rows.
    assert [row["is_active"] for row in expected_rows] == [
        True,
        True,
        True,
        True,
        True,
        False,
        False,
    ]

    walked_ids: list[str] = []
    cursor: str | None = None
    page_num = 0
    while True:
        params: dict[str, object] = {"limit": 2}
        if cursor is not None:
            params["cursor"] = cursor
        resp = client.get("/api/clients/", headers=headers, params=params)
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["next_cursor"] != "more"
        walked_ids.extend(row["id"] for row in body["clients"])
        page_num += 1
        if page_num == 1:
            # Concurrent insert strictly ahead of page 1 ("AAA..." active).
            with get_session_factory()() as session:
                session.add(
                    Client(
                        company_id=company_id,
                        name="AAA Head Client",
                        client_type=ClientType.CORPORATE.value,
                        is_active=True,
                    )
                )
                session.commit()
        cursor = body["next_cursor"]
        if cursor is None:
            break

    assert walked_ids == expected_ids
    assert len(walked_ids) == len(set(walked_ids)) == 7

    _assert_422(client.get("/api/clients/", headers=headers, params={"cursor": "more"}))
    _assert_422(client.get("/api/clients/", headers=headers, params={"cursor": "bad-cursor"}))


# ---------------------------------------------------------------------------
# 9. Hearing Portfolio & Hearing Follow-Up
# ---------------------------------------------------------------------------


def test_hearing_portfolio_and_follow_up_keyset_pagination_and_opt_in_totals(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    headers = auth_headers(str(boot["access_token"]))
    company_id = str(boot["company"]["id"])

    today = date.today()
    base_ts = datetime(2026, 10, 1, 9, 0, 0, tzinfo=UTC)
    with get_session_factory()() as session:
        # 6 upcoming dated matters (pairs share next_hearing_on to test matter_code tie-break).
        for idx in range(6):
            session.add(
                Matter(
                    company_id=company_id,
                    title=f"Upcoming hearing {idx}",
                    matter_code=f"HP-{idx:02d}",
                    status="active",
                    practice_area="Commercial",
                    forum_level="high_court",
                    next_hearing_on=today + timedelta(days=5 + (idx // 2)),
                    created_at=base_ts + timedelta(minutes=idx),
                )
            )
        # 5 overdue matters (pairs share next_hearing_on).
        for idx in range(5):
            session.add(
                Matter(
                    company_id=company_id,
                    title=f"Overdue hearing {idx}",
                    matter_code=f"OD-{idx:02d}",
                    status="active",
                    practice_area="Commercial",
                    forum_level="high_court",
                    next_hearing_on=today - timedelta(days=10 - (idx // 2)),
                    created_at=base_ts + timedelta(minutes=idx),
                )
            )
        # 5 active missing-date matters (pairs share created_at to test id DESC tie-break).
        for idx in range(5):
            session.add(
                Matter(
                    company_id=company_id,
                    title=f"Missing date {idx}",
                    matter_code=f"MD-{idx:02d}",
                    status="active",
                    practice_area="Commercial",
                    forum_level="high_court",
                    next_hearing_on=None,
                    created_at=base_ts + timedelta(minutes=idx // 2),
                )
            )
        session.commit()

    # --- 9a. Hearing Portfolio ---
    hp_default = client.get(
        "/api/matters/hearing-portfolio",
        headers=headers,
        params={"upcoming": "true", "limit": 50},
    )
    assert hp_default.status_code == 200, hp_default.text
    hp_default_body = hp_default.json()
    assert hp_default_body["total_count"] == 6
    expected_hp_ids = [row["id"] for row in hp_default_body["matters"]]

    walked_hp: list[str] = []
    cursor: str | None = None
    page_num = 0
    while True:
        params: dict[str, object] = {
            "upcoming": "true",
            "limit": 2,
            "include_total": "false",
        }
        if cursor is not None:
            params["cursor"] = cursor
        with _capture_sql() as sqls:
            resp = client.get("/api/matters/hearing-portfolio", headers=headers, params=params)
        assert resp.status_code == 200, resp.text
        assert _count_queries(sqls) == [], f"Unexpected COUNT SQL: {_count_queries(sqls)}"
        body = resp.json()
        assert body["total_count"] is None
        walked_hp.extend(row["id"] for row in body["matters"])
        page_num += 1
        if page_num == 1:
            # Concurrent insert strictly ahead of page 1 (earlier upcoming date).
            with get_session_factory()() as session:
                session.add(
                    Matter(
                        company_id=company_id,
                        title="Concurrent head upcoming",
                        matter_code="HP-AAA",
                        status="active",
                        practice_area="Commercial",
                        forum_level="high_court",
                        next_hearing_on=today + timedelta(days=1),
                        created_at=base_ts,
                    )
                )
                session.commit()
        cursor = body["next_cursor"]
        if cursor is None:
            break

    assert walked_hp == expected_hp_ids
    assert len(walked_hp) == len(set(walked_hp)) == 6
    _assert_422(
        client.get("/api/matters/hearing-portfolio", headers=headers, params={"cursor": "bad"})
    )

    # --- 9b. Hearing Follow-Up (overdue + missing_date) ---
    fu_default = client.get("/api/matters/hearing-follow-up", headers=headers, params={"limit": 50})
    assert fu_default.status_code == 200, fu_default.text
    fu_default_body = fu_default.json()
    assert fu_default_body["overdue_count"] == 5
    assert fu_default_body["missing_date_count"] == 5
    expected_od_ids = [row["id"] for row in fu_default_body["overdue_matters"]]
    expected_md_ids = [row["id"] for row in fu_default_body["missing_date_matters"]]

    # Walk overdue queue with cursor & include_total=false.
    walked_od: list[str] = []
    cursor = None
    first_od_cursor: str | None = None
    page_num = 0
    while True:
        params = {"queue": "overdue", "limit": 2, "include_total": "false"}
        if cursor is not None:
            params["cursor"] = cursor
        with _capture_sql() as sqls:
            resp = client.get("/api/matters/hearing-follow-up", headers=headers, params=params)
        assert resp.status_code == 200, resp.text
        assert _count_queries(sqls) == [], f"Unexpected COUNT SQL: {_count_queries(sqls)}"
        body = resp.json()
        assert body["overdue_count"] is None
        assert body["missing_date_count"] is None
        assert body["missing_date_matters"] == []
        walked_od.extend(row["id"] for row in body["overdue_matters"])
        page_num += 1
        if page_num == 1:
            first_od_cursor = body["next_cursor"]
            assert first_od_cursor is not None
            with get_session_factory()() as session:
                session.add(
                    Matter(
                        company_id=company_id,
                        title="Concurrent head overdue",
                        matter_code="OD-AAA",
                        status="active",
                        practice_area="Commercial",
                        forum_level="high_court",
                        next_hearing_on=today - timedelta(days=90),
                        created_at=base_ts,
                    )
                )
                session.commit()
        cursor = body["next_cursor"]
        if cursor is None:
            break
    assert walked_od == expected_od_ids

    # Walk missing_date queue with cursor & include_total=false.
    walked_md: list[str] = []
    cursor = None
    first_md_cursor: str | None = None
    page_num = 0
    while True:
        params = {"queue": "missing_date", "limit": 2, "include_total": "false"}
        if cursor is not None:
            params["cursor"] = cursor
        with _capture_sql() as sqls:
            resp = client.get("/api/matters/hearing-follow-up", headers=headers, params=params)
        assert resp.status_code == 200, resp.text
        assert _count_queries(sqls) == [], f"Unexpected COUNT SQL: {_count_queries(sqls)}"
        body = resp.json()
        assert body["overdue_count"] is None
        assert body["missing_date_count"] is None
        assert body["overdue_matters"] == []
        walked_md.extend(row["id"] for row in body["missing_date_matters"])
        page_num += 1
        if page_num == 1:
            first_md_cursor = body["next_cursor"]
            assert first_md_cursor is not None
            with get_session_factory()() as session:
                session.add(
                    Matter(
                        company_id=company_id,
                        title="Concurrent head missing date",
                        matter_code="MD-HEAD",
                        status="active",
                        practice_area="Commercial",
                        forum_level="high_court",
                        next_hearing_on=None,
                        created_at=datetime(2026, 12, 31, 22, 0, 0, tzinfo=UTC),
                    )
                )
                session.commit()
        cursor = body["next_cursor"]
        if cursor is None:
            break
    assert walked_md == expected_md_ids

    # 422 validation on hearing-follow-up.
    _assert_422(
        client.get(
            "/api/matters/hearing-follow-up",
            headers=headers,
            params={"cursor": first_od_cursor},
        )
    )
    _assert_422(
        client.get(
            "/api/matters/hearing-follow-up",
            headers=headers,
            params={"queue": "overdue", "cursor": first_od_cursor, "offset": 1},
        )
    )
    _assert_422(
        client.get(
            "/api/matters/hearing-follow-up",
            headers=headers,
            params={"queue": "missing_date", "cursor": first_od_cursor},
        )
    )
    _assert_422(
        client.get(
            "/api/matters/hearing-follow-up",
            headers=headers,
            params={"queue": "overdue", "cursor": first_md_cursor},
        )
    )
    _assert_422(
        client.get(
            "/api/matters/hearing-follow-up",
            headers=headers,
            params={"queue": "overdue", "cursor": "bad"},
        )
    )


# ---------------------------------------------------------------------------
# 10. IP Documents (GET /api/ip/documents)
# ---------------------------------------------------------------------------


def test_ip_documents_bounded_chunked_keyset_pagination_and_ethical_walls(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    owner_headers = auth_headers(str(boot["access_token"]))
    company_id = str(boot["company"]["id"])
    owner_membership_id = str(boot["membership"]["id"])

    # Seed taxonomy and create one open docket + one restricted docket.
    assert client.post("/api/ip/document-taxonomy/seed", headers=owner_headers).status_code == 200
    member_headers = _colleague(
        client,
        owner_headers,
        email="ipdoc-member@aster.example",
        role=MembershipRole.MEMBER,
    )

    # Create one open docket and one restricted docket via the API so the owner
    # holds a canonical creator access grant while the invited member is walled out.
    open_docket_resp = client.post(
        "/api/ip/dockets",
        headers=owner_headers,
        json={
            "title": "Open Docs Docket",
            "restricted": False,
            "particulars": _particulars("OPENDOC"),
        },
    )
    assert open_docket_resp.status_code == 201, open_docket_resp.text
    open_docket_id = str(open_docket_resp.json()["id"])

    restricted_docket_resp = client.post(
        "/api/ip/dockets",
        headers=owner_headers,
        json={
            "title": "Restricted Docs Docket",
            "restricted": True,
            "particulars": _particulars("RESTDOC"),
        },
    )
    assert restricted_docket_resp.status_code == 201, restricted_docket_resp.text
    restricted_docket_id = str(restricted_docket_resp.json()["id"])

    base_ts = datetime(2026, 9, 1, 12, 0, 0, tzinfo=UTC)
    with get_session_factory()() as session:
        taxonomy = session.scalar(
            select(IpDocumentTaxonomyEntry).where(
                IpDocumentTaxonomyEntry.company_id == company_id,
                IpDocumentTaxonomyEntry.is_active.is_(True),
            )
        )
        assert taxonomy is not None
        taxonomy_id = taxonomy.id

        def _add_doc(title: str, docket_id: str, updated_at: datetime) -> str:
            doc_id = str(uuid4())
            doc = IpDocument(
                id=doc_id,
                company_id=company_id,
                taxonomy_entry_id=taxonomy_id,
                title=title,
                confidentiality="internal",
                is_privileged=False,
                current_version=1,
                created_by_membership_id=owner_membership_id,
                created_at=updated_at,
                updated_at=updated_at,
            )
            ver = IpDocumentVersion(
                company_id=company_id,
                document_id=doc_id,
                version=1,
                original_filename=f"{title}.txt",
                display_name=f"{title}.txt",
                storage_key=f"test/{doc_id}.txt",
                size_bytes=128,
                sha256_hex=doc_id.replace("-", "") * 2,
                uploaded_by_membership_id=owner_membership_id,
                created_at=updated_at,
            )
            link = IpDocumentLink(
                company_id=company_id,
                document_id=doc_id,
                target_type="docket",
                target_id=docket_id,
                docket_id=docket_id,
                created_by_membership_id=owner_membership_id,
                created_at=updated_at,
            )
            session.add_all([doc, ver, link])
            return doc_id

        # 55 newest docs on the restricted docket (> 1 chunk of 50!)
        restricted_ids: set[str] = set()
        for idx in range(55):
            restricted_ids.add(
                _add_doc(
                    f"Restricted-{idx:02d}",
                    restricted_docket_id,
                    base_ts + timedelta(days=10, minutes=idx),
                )
            )
        # 6 visible docs on open docket (pairs share updated_at to verify id ASC tie-break)
        for idx in range(6):
            _add_doc(
                f"Visible-Head-{idx:02d}",
                open_docket_id,
                base_ts + timedelta(days=5, minutes=idx // 2),
            )
        # 55 older visible docs on open docket (so full company table = 116 docs)
        for idx in range(55):
            _add_doc(
                f"Visible-Tail-{idx:02d}",
                open_docket_id,
                base_ts + timedelta(minutes=idx),
            )
        session.commit()

    def _chunk_queries(sqls: list[str]) -> list[str]:
        return [s for s in sqls if "ORDER BY IP_DOCUMENTS.UPDATED_AT DESC" in s.upper()]

    # 1. Owner fast path: limit=2, include_total=false fetches ONLY 1 bounded chunk (LIMIT 50)
    # instead of scanning all 116 documents.
    with _capture_sql() as owner_sqls:
        owner_page1 = client.get(
            "/api/ip/documents",
            headers=owner_headers,
            params={"limit": 2, "include_total": "false"},
        )
    assert owner_page1.status_code == 200, owner_page1.text
    owner_body = owner_page1.json()
    assert len(owner_body["items"]) == 2
    assert owner_body["total"] is None
    assert owner_body["next_cursor"] is not None
    assert _count_queries(owner_sqls) == []
    owner_chunks = _chunk_queries(owner_sqls)
    assert len(owner_chunks) == 1
    assert "LIMIT" in owner_chunks[0].upper()

    # Owner default include_total=True sees all 116 documents.
    owner_total = client.get("/api/ip/documents", headers=owner_headers, params={"limit": 2})
    assert owner_total.status_code == 200, owner_total.text
    assert owner_total.json()["total"] == 116

    # 2. Member default include_total=True sees 61 visible docs (0 restricted docs leaked).
    member_full = client.get("/api/ip/documents", headers=member_headers)
    assert member_full.status_code == 200, member_full.text
    member_full_body = member_full.json()
    assert member_full_body["total"] == 61
    expected_member_ids = [row["id"] for row in member_full_body["items"]]
    assert len(expected_member_ids) == 61
    assert set(expected_member_ids).isdisjoint(restricted_ids)

    # 3. Member walks first 3 pages (6 items) with limit=2 and include_total=false:
    #    - Page 1 scans across the 55 hidden restricted docs in 2 bounded chunks (LIMIT 50)
    #      and stops as soon as >= 3 visible docs are collected (never scanning the tail!).
    #    - Page 2 starts directly at page 1's keyset cursor in SQL and needs ONLY 1 chunk,
    #      remaining immune to a concurrent visible insert at the head!
    walked_member_ids: list[str] = []
    cursor: str | None = None
    for page_idx in range(3):
        params: dict[str, object] = {"limit": 2, "include_total": "false"}
        if cursor is not None:
            params["cursor"] = cursor
        with _capture_sql() as sqls:
            resp = client.get("/api/ip/documents", headers=member_headers, params=params)
        assert resp.status_code == 200, resp.text
        assert _count_queries(sqls) == []
        chunks = _chunk_queries(sqls)
        assert all("LIMIT" in s.upper() for s in chunks)
        if page_idx == 0:
            assert len(chunks) == 2
        else:
            assert len(chunks) == 1
        body = resp.json()
        assert body["total"] is None
        walked_member_ids.extend(row["id"] for row in body["items"])
        if page_idx == 0:
            # Concurrent insert strictly ahead of page 1 on the open docket.
            with get_session_factory()() as session:
                new_id = str(uuid4())
                head_ts = base_ts + timedelta(days=20)
                session.add_all(
                    [
                        IpDocument(
                            id=new_id,
                            company_id=company_id,
                            taxonomy_entry_id=taxonomy_id,
                            title="Concurrent-Head-Open",
                            confidentiality="internal",
                            is_privileged=False,
                            current_version=1,
                            created_by_membership_id=owner_membership_id,
                            created_at=head_ts,
                            updated_at=head_ts,
                        ),
                        IpDocumentVersion(
                            company_id=company_id,
                            document_id=new_id,
                            version=1,
                            original_filename="head.txt",
                            display_name="head.txt",
                            storage_key=f"test/{new_id}.txt",
                            size_bytes=64,
                            sha256_hex=new_id.replace("-", "") * 2,
                            uploaded_by_membership_id=owner_membership_id,
                            created_at=head_ts,
                        ),
                        IpDocumentLink(
                            company_id=company_id,
                            document_id=new_id,
                            target_type="docket",
                            target_id=open_docket_id,
                            docket_id=open_docket_id,
                            created_by_membership_id=owner_membership_id,
                            created_at=head_ts,
                        ),
                    ]
                )
                session.commit()
        cursor = body["next_cursor"]
        assert cursor is not None

    assert walked_member_ids == expected_member_ids[:6]
    assert set(walked_member_ids).isdisjoint(restricted_ids)
    assert len(walked_member_ids) == len(set(walked_member_ids)) == 6

    # 422 on malformed cursor.
    _assert_422(
        client.get("/api/ip/documents", headers=member_headers, params={"cursor": "bad-cursor"})
    )


def test_clients_keyset_pagination_accepts_max_length_unicode_names(
    client: TestClient,
) -> None:
    """Codex P2: 255-char Devanagari client names produce valid cursors accepted by API."""
    boot = bootstrap_company(client)
    headers = auth_headers(str(boot["access_token"]))
    company_id = str(boot["company"]["id"])

    devanagari_name = "\u0905" * 255
    devanagari_second = "\u0906" * 255
    with get_session_factory()() as session:
        session.add_all(
            [
                Client(
                    company_id=company_id,
                    name=devanagari_name,
                    client_type=ClientType.CORPORATE.value,
                    is_active=True,
                ),
                Client(
                    company_id=company_id,
                    name=devanagari_second,
                    client_type=ClientType.CORPORATE.value,
                    is_active=True,
                ),
            ]
        )
        session.commit()

    page1 = client.get("/api/clients/", headers=headers, params={"limit": 1})
    assert page1.status_code == 200, page1.text
    body1 = page1.json()
    assert len(body1["clients"]) == 1
    assert body1["clients"][0]["name"] == devanagari_name
    cursor = body1["next_cursor"]
    assert cursor is not None
    assert len(cursor) <= 2048

    page2 = client.get("/api/clients/", headers=headers, params={"limit": 1, "cursor": cursor})
    assert page2.status_code == 200, page2.text
    body2 = page2.json()
    assert len(body2["clients"]) == 1
    assert body2["clients"][0]["name"] == devanagari_second
    assert body2["next_cursor"] is None


def test_notice_summary_and_server_filters_independent_of_pagination(
    client: TestClient,
) -> None:
    """Codex P1: /api/notices/summary returns complete matter counts independent of paging."""
    from caseops_api.services.tenant_time import tenant_today

    boot = bootstrap_company(client)
    headers = auth_headers(str(boot["access_token"]))
    company_id = str(boot["company"]["id"])
    membership_id = str(boot["membership"]["id"])

    matter_resp = client.post(
        "/api/matters/",
        headers=headers,
        json={
            "matter_code": "SUM-001",
            "title": "Summary Notice Matter",
            "practice_area": "Commercial",
            "forum_level": "high_court",
        },
    )
    assert matter_resp.status_code == 200, matter_resp.text
    matter_id = str(matter_resp.json()["id"])

    today = tenant_today(boot["company"].get("timezone"))
    with get_session_factory()() as session:
        rows = [
            CompanyNotice(
                company_id=company_id,
                direction="received",
                subject="Overdue regulatory notice",
                status="Escalated",
                authority="SEBI",
                department="Compliance",
                received_on=today - timedelta(days=10),
                reply_due_on=today - timedelta(days=2),
                reply_required=True,
                reply_sent=False,
                created_by_membership_id=membership_id,
            ),
            CompanyNotice(
                company_id=company_id,
                direction="received",
                subject="Due today notice",
                status="Open",
                authority="GST Council",
                department="Tax",
                received_on=today - timedelta(days=5),
                reply_due_on=today,
                reply_required=True,
                reply_sent=False,
                created_by_membership_id=membership_id,
            ),
            CompanyNotice(
                company_id=company_id,
                direction="received",
                subject="Due this week notice",
                status="Open",
                authority="MCA",
                department="Secretarial",
                received_on=today - timedelta(days=3),
                reply_due_on=today + timedelta(days=4),
                reply_required=True,
                reply_sent=False,
                created_by_membership_id=membership_id,
            ),
            CompanyNotice(
                company_id=company_id,
                direction="received",
                subject="Reply already sent",
                status="Closed",
                authority="SEBI",
                department="Compliance",
                received_on=today - timedelta(days=1),
                reply_due_on=today - timedelta(days=1),
                reply_required=True,
                reply_sent=True,
                reply_sent_on=today - timedelta(days=1),
                created_by_membership_id=membership_id,
            ),
            CompanyNotice(
                company_id=company_id,
                direction="sent",
                subject="Outbound legal notice",
                status="Dispatched",
                authority="Counterparty",
                department="Litigation",
                sent_on=today,
                reply_required=False,
                reply_sent=False,
                created_by_membership_id=membership_id,
            ),
        ]
        session.add_all(rows)
        session.flush()
        for notice in rows:
            session.add(
                CompanyNoticeMatterLink(
                    company_id=company_id,
                    notice_id=notice.id,
                    matter_id=matter_id,
                )
            )
        session.commit()

    summary_resp = client.get(
        "/api/notices/summary",
        headers=headers,
        params={"matter_id": matter_id, "source_kind": "standalone"},
    )
    assert summary_resp.status_code == 200, summary_resp.text
    summary = summary_resp.json()
    assert summary == {
        "received_count": 4,
        "sent_count": 1,
        "pending_reply_count": 3,
        "overdue_reply_count": 1,
        "due_today_reply_count": 1,
        "due_this_week_reply_count": 2,
        "statuses": ["Closed", "Dispatched", "Escalated", "Open"],
    }

    # Server-side filters find matching notices independent of page size.
    filtered = client.get(
        "/api/notices/",
        headers=headers,
        params={
            "matter_id": matter_id,
            "source_kind": "standalone",
            "direction": "received",
            "authority": "SEBI",
            "department": "Compliance",
            "reply_status": "reply_overdue",
            "limit": 1,
        },
    )
    assert filtered.status_code == 200, filtered.text
    filtered_body = filtered.json()
    assert filtered_body["total"] == 1
    assert [row["subject"] for row in filtered_body["notices"]] == ["Overdue regulatory notice"]
