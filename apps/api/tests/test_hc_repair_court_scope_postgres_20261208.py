"""The per-court repair's reads, on PostgreSQL.

Production runs these tools on PostgreSQL through psycopg. SQLite does not
stream a result through a server-side cursor, has no ``timestamptz`` and no
vector column, so the SQLite tests in
``test_hc_repair_court_scope_20261208.py`` cannot prove those three.
"""
from __future__ import annotations

from datetime import UTC, date, datetime, timedelta, timezone

import pytest
from sqlalchemy import event, insert, text
from sqlalchemy.exc import InvalidRequestError

from caseops_api.db.models import AuthorityDocument
from caseops_api.db.session import get_session_factory
from caseops_api.scripts import backfill_corpus_quality as details
from caseops_api.scripts import backfill_title_chunks as titles
from caseops_api.services.embeddings import MockProvider
from tests.test_hc_repair_court_scope_20261208 import (
    BOMBAY,
    CALL_USD,
    DELHI,
    MADRAS,
    SINCE,
    _details_pass,
    _Extractions,
    _judgment,
    _recorded_call,
    _title_chunk,
    _title_chunks,
)
from tests.test_postgres_validation import _ensure_migrations  # noqa: F401

pytestmark = pytest.mark.postgres

BODY = "The petitioner appeals. " * 210


def _many(court: str, count: int, *, newest: date) -> list[str]:
    """Store ``count`` long judgments for a court, one decision date each,
    and return their ids newest first."""
    rows = [
        {
            "id": f"{court[:3].lower()}-{index:05d}",
            "source": "ecourts-hc",
            "adapter_name": "corpus-ingest",
            "court_name": court,
            "forum_level": "high_court",
            "document_type": "judgment",
            "title": f"HC{index:012d}",
            "canonical_key": f"k-{court[:3].lower()}-{index:05d}",
            "source_reference": f"hc/{court[:3].lower()}{index:05d}_1_2019-03-04.pdf",
            "summary": "",
            "document_text": BODY,
            "extracted_char_count": len(BODY),
            "decision_date": newest - timedelta(days=index),
        }
        for index in range(count)
    ]
    with get_session_factory()() as session:
        session.execute(insert(AuthorityDocument), rows)
        session.commit()
    return [row["id"] for row in rows]


@pytest.fixture
def extractions(monkeypatch: pytest.MonkeyPatch) -> _Extractions:
    recorder = _Extractions()
    monkeypatch.setattr(details, "extract_and_persist_structured", recorder)
    return recorder


@pytest.mark.parametrize("concurrency", [1, 3])
def test_candidates_are_streamed_unordered_and_the_newest_are_processed(
    isolated_postgres_client, extractions: _Extractions, concurrency: int
) -> None:
    """2,300 candidates are read in partitions of 1,000 through one
    server-side cursor. The run then keeps the newest 1,200 and loads and
    commits each, in the same session when it runs one at a time."""
    _ = isolated_postgres_client
    bombay = _many(BOMBAY, 2300, newest=date(2025, 12, 1))
    _many(DELHI, 40, newest=date(2026, 1, 1))

    triage: list[tuple[str, object]] = []

    def _record(conn, cursor, statement, parameters, context, executemany):  # noqa: ANN001
        if "substr(" in statement:
            triage.append((statement, context.execution_options.get("stream_results")))

    with get_session_factory()() as session:
        engine = session.get_bind()
    event.listen(engine, "before_cursor_execute", _record)
    try:
        # The stand-in charges a cent a judgment; the budget must not be
        # what ends this run.
        totals = _details_pass(
            court_names=frozenset({BOMBAY}), min_chars=3000, limit=1200,
            concurrency=concurrency, budget_usd=100.0,
        )
    finally:
        event.remove(engine, "before_cursor_execute", _record)

    # One candidate query, streamed, and asking for no order: sorting a
    # court's rows first would have to finish inside the 60 seconds a
    # statement is allowed before the first row came back.
    (statement, streamed), = triage
    assert streamed is True
    assert "ORDER BY" not in statement.upper()
    assert totals["standard"]["candidates"] == 1200
    assert totals["standard"]["done"] == 1200
    assert totals["failures"] == 0
    assert sorted(extractions.ids) == sorted(bombay[:1200])
    assert set(extractions.text_lengths.values()) == {len(BODY)}
    assert extractions.types == {AuthorityDocument}


def test_triage_takes_only_the_head_of_the_text_from_postgres(
    isolated_postgres_client, extractions: _Extractions, monkeypatch: pytest.MonkeyPatch
) -> None:
    _ = isolated_postgres_client
    # Long, but under the 80,000 characters above which the tool skips a row.
    long_text = "The petitioner appeals. " * 2500
    assert len(long_text) == 60_000
    with_text = _judgment(court=BOMBAY, chars=len(long_text), text=long_text)
    # A stored judgment may have no text; the probe must take that as "no
    # other script seen", as it did when the whole row was loaded.
    without_text = _judgment(court=BOMBAY, chars=4000, text="")
    with get_session_factory()() as session:
        session.execute(
            text("UPDATE authority_documents SET document_text = NULL WHERE id = :id"),
            {"id": without_text},
        )
        session.commit()

    seen_at_triage: dict[str, int | None] = {}
    real_check = details._doc_appears_english

    def _measuring(doc):  # noqa: ANN001 - a result row at triage
        seen_at_triage[doc.id] = (
            None if doc.document_text is None else len(doc.document_text)
        )
        return real_check(doc)

    monkeypatch.setattr(details, "_doc_appears_english", _measuring)

    _details_pass(court_names=frozenset({BOMBAY}))

    assert seen_at_triage == {with_text: details._LANG_PROBE_CHARS, without_text: None}
    assert sorted(extractions.ids) == sorted([with_text, without_text])
    assert extractions.text_lengths[with_text] == len(long_text)


def test_the_ceiling_compares_times_as_instants(isolated_postgres_client) -> None:
    """The start is 00:00 UTC. A call recorded at 05:29:59 in India is
    before it and one at 05:30:00 is at it, whatever offset each carries."""
    _ = isolated_postgres_client
    india = timezone(timedelta(hours=5, minutes=30))
    _recorded_call(at=datetime(2026, 12, 8, 5, 29, 59, tzinfo=india))
    _recorded_call(at=datetime(2026, 12, 8, 5, 30, 0, tzinfo=india))
    _recorded_call(at=datetime(2026, 12, 9, 0, 0, 0, tzinfo=UTC))

    with get_session_factory()() as session:
        from_utc = details._spent_since_usd(session, SINCE)
        from_india = details._spent_since_usd(session, SINCE.astimezone(india))

    assert from_utc == pytest.approx(2 * CALL_USD)
    assert from_india == pytest.approx(2 * CALL_USD)


def test_title_refresh_for_a_court_on_postgres_writes_vectors_for_that_court_only(
    isolated_postgres_client,
) -> None:
    _ = isolated_postgres_client
    named = _judgment(court=MADRAS, title="Arun Kumar v. State of Tamil Nadu")
    placeholder = _judgment(court=MADRAS, title="HCMA010012342015")
    other_court = _judgment(court=DELHI, title="Meera Shah v. Union of India")
    _title_chunk(placeholder, "HCMA010012342015")
    kept_chunk = _title_chunk(other_court, "A header built before this run")

    with get_session_factory()() as session:
        docs = titles._docs_needing_header(
            session, refresh=True, court_names=frozenset({MADRAS})
        )
        assert sorted(doc.id for doc in docs) == sorted([named, placeholder])
        with pytest.raises(InvalidRequestError):
            _ = docs[0].document_text
        session.rollback()
        summary = titles._run(
            session,
            embedder=MockProvider(dimensions=1024),
            limit=None,
            batch_size=8,
            refresh=True,
            court_names=frozenset({MADRAS}),
        )

    assert (summary.scanned, summary.inserted, summary.errors) == (2, 1, 0)
    assert _title_chunks(placeholder) == []
    assert _title_chunks(other_court) == [(kept_chunk, "A header built before this run")]
    (rebuilt_id, rebuilt_text), = _title_chunks(named)
    assert rebuilt_text.startswith("Arun Kumar v. State of Tamil Nadu")
    with get_session_factory()() as session:
        has_vector = session.execute(
            text(
                "SELECT embedding_vector IS NOT NULL FROM authority_document_chunks "
                "WHERE id = :id"
            ),
            {"id": rebuilt_id},
        ).scalar_one()
    assert has_vector is True
