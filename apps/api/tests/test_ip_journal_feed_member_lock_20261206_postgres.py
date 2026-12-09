"""PostgreSQL proof that the journal feed's run-as member can sign in during a run.

The scheduled Trade Marks Journal feed ingests as the member who turned it on.
Each ingest holds that member's membership and user rows FOR UPDATE until it
commits, and sign-in takes NO KEY UPDATE on the same rows. On 2026-12-04 one
feed transaction held them through a whole document, and replayed batches never
ended theirs, so the member's sign-ins answered 503 at the 5 s lock timeout.

SQLite ignores row locks, so these tests run the real feed on PostgreSQL and
sign the member in over HTTP before every batch. The sign-in runs on the feed's
own thread: if the feed still holds the lock, nothing can release it, and the
sign-in waits out the production lock timeout and answers 503.
"""

from __future__ import annotations

import pytest
from fastapi import HTTPException
from psycopg.errors import LockNotAvailable
from sqlalchemy import select
from sqlalchemy.exc import OperationalError

from caseops_api.db.models import CompanyMembership, IpJournalIngestionRun, IpWatchHit
from caseops_api.db.session import get_session_factory
from caseops_api.services import ip_journal_feed as feed
from caseops_api.services import ip_watch
from tests import test_ip_journal_feed_20261122 as journeys
from tests.test_ip_journal_watch import _fixture, _profile
from tests.test_postgres_validation import _ensure_migrations  # noqa: F401

pytestmark = pytest.mark.postgres

OWNER_SIGN_IN = {
    "email": "owner@asterlegal.in",
    "password": "FoundersPass123!",
    "company_slug": "aster-legal",
}
ENTRIES = 12


def _seed(client, monkeypatch) -> tuple[str, str, object]:
    """One workspace with the feed on and a journal of twelve matching marks."""
    bootstrap, headers, docket, _ = _fixture(client, "FEEDPG")
    company_id = bootstrap["company"]["id"]
    membership_id = bootstrap["membership"]["id"]
    journeys._grant_watch(company_id)
    journeys._enable_platform(monkeypatch)
    _profile(client, headers=headers, docket_id=docket["id"], recipient_id=membership_id)
    assert journeys._set_feed(client, headers, True).status_code == 200
    pages = [journeys.SECTION_HEADER] + [
        journeys._page(journeys._entry_lines(f"91000{index:02d}"), 4284 + index)
        for index in range(1, ENTRIES + 1)
    ]
    return company_id, membership_id, journeys._site(journeys._pdf(pages))


def _member_row_locked(membership_id: str) -> bool:
    """Whether another transaction holds the membership lock a sign-in needs."""
    with get_session_factory()() as other:
        try:
            other.execute(
                select(CompanyMembership.id)
                .where(CompanyMembership.id == membership_id)
                .with_for_update(key_share=True, nowait=True)
            )
        except OperationalError as exc:
            if isinstance(exc.orig, LockNotAvailable):
                return True
            raise
        finally:
            other.rollback()
    return False


def _observe(client, monkeypatch, membership_id: str) -> tuple[list[int], list[tuple[int, bool]]]:
    """Sign the member in before every feed batch and record each batch's lock hold."""
    sign_ins: list[int] = []
    holds: list[tuple[int, bool]] = []
    ingest = feed.ingest_journal
    evidence = ip_watch._evidence_responses

    def ingest_after_sign_in(session, *, context, payload):
        sign_ins.append(client.post("/api/auth/login", json=OWNER_SIGN_IN).status_code)
        return ingest(session, context=context, payload=payload)

    def evidence_under_lock(session, **kwargs):
        # ingest_journal calls this after taking the member lock and before it
        # commits, for new and replayed batches alike.
        hits = list(kwargs.pop("hits", ()))
        holds.append((len(hits), _member_row_locked(membership_id)))
        return evidence(session, hits=hits, **kwargs)

    monkeypatch.setattr(feed, "ingest_journal", ingest_after_sign_in)
    monkeypatch.setattr(ip_watch, "_evidence_responses", evidence_under_lock)
    return sign_ins, holds


def test_each_feed_batch_holds_the_member_for_at_most_five_hits_then_lets_them_sign_in(
    isolated_postgres_client, monkeypatch
):
    client = isolated_postgres_client
    _, membership_id, source = _seed(client, monkeypatch)
    sign_ins, holds = _observe(client, monkeypatch, membership_id)

    result = journeys._run(source)

    assert result.workspace_runs == {"completed": 1}
    assert result.hits_created == ENTRIES
    # Every batch held the lock a sign-in needs, so the sign-ins below met a
    # real lock boundary, and no batch held it for more than five hits.
    assert holds == [(5, True), (5, True), (2, True)]
    # Before every batch the member signed in without waiting out the timeout.
    assert sign_ins == [200, 200, 200]


def test_a_retried_document_releases_the_member_after_every_replayed_batch(
    isolated_postgres_client, monkeypatch
):
    client = isolated_postgres_client
    company_id, membership_id, source = _seed(client, monkeypatch)
    # Five publications per ingest whatever the hit cap, so the retry below
    # crosses batch boundaries on the code before and after the fix.
    monkeypatch.setattr(feed, "MAX_INGEST_PUBLICATIONS", 5)
    ingest = feed.ingest_journal
    calls: list[str] = []

    def conflict_on_third_batch(session, *, context, payload):
        calls.append(payload.idempotency_key)
        if len(calls) == 3:
            raise HTTPException(status_code=409, detail="Journal ingestion conflicted.")
        return ingest(session, context=context, payload=payload)

    # The first run stores two batches, then the third conflicts, so the
    # workspace run fails and the next run compares the document again.
    monkeypatch.setattr(feed, "ingest_journal", conflict_on_third_batch)
    first = journeys._run(source)
    assert first.workspace_runs == {"failed": 1}
    ingest_runs = (IpJournalIngestionRun, IpJournalIngestionRun.company_id == company_id)
    assert journeys._count(*ingest_runs) == 2

    monkeypatch.setattr(feed, "ingest_journal", ingest)
    sign_ins, holds = _observe(client, monkeypatch, membership_id)
    second = journeys._run(source)

    assert second.workspace_runs == {"completed": 1}
    # Two replayed batches take the member lock and write nothing; the third is new.
    assert holds == [(5, True), (5, True), (2, True)]
    assert sign_ins == [200, 200, 200]
    assert journeys._count(*ingest_runs) == 3
    assert journeys._count(IpWatchHit, IpWatchHit.company_id == company_id) == ENTRIES
