"""Research answer retrieval must not hold a transaction open (FT-116).

Production prod-verify 45856740774 (release e492d6472) failed the Section 138
phone run: retrieval read the corpus, then spent over a minute embedding and
reranking, and PostgreSQL's idle-in-transaction timeout (60 s) killed the
connection before the next read. The job ended ``failed/internal_error``.
This reproduces that with a one-second server timeout and a slow retrieval.
"""

from __future__ import annotations

import time

import pytest

from caseops_api.core.settings import get_settings
from caseops_api.db.session import clear_engine_cache, get_session_factory
from caseops_api.services import research_answers as service
from caseops_api.services.statute_vectors import _release_read_transaction
from tests.test_auth_company import bootstrap_company
from tests.test_postgres_validation import _ensure_migrations  # noqa: F401
from tests.test_research_answers_20261124 import _ask, _seed_sources

pytestmark = pytest.mark.postgres

IDLE_TIMEOUT_MS = 1_000


def test_slow_retrieval_outlives_the_idle_transaction_timeout(
    isolated_postgres_client, monkeypatch
) -> None:
    client = isolated_postgres_client
    _seed_sources()
    token = bootstrap_company(client)["access_token"]

    monkeypatch.setenv("CASEOPS_DB_IDLE_TRANSACTION_TIMEOUT_MS", str(IDLE_TIMEOUT_MS))
    get_settings.cache_clear()
    clear_engine_cache()
    original = service._retrieve_judgments
    calls = []

    def slow_retrieval(session, query, **kwargs):
        judgments = original(session, query, **kwargs)
        # The reranker's CPU time after the last corpus read.
        time.sleep(IDLE_TIMEOUT_MS / 1000 * 2)
        calls.append(len(judgments))
        return judgments

    monkeypatch.setattr(service, "_retrieve_judgments", slow_retrieval)

    record = _ask(client, token)

    # Retrieval ran (and was slow) at least once; a focus-label retrieval may
    # follow the first one, and each must outlive the idle timeout.
    assert calls and set(calls) == {1}, calls
    assert record["status"] == "answered", (record["error_code"], record["message"])
    kinds = {source["kind"] for source in record["sources"]}
    assert kinds == {"statute_section", "judgment"}


def test_a_helper_that_releases_its_read_keeps_retrieval_out_of_transactions(
    isolated_postgres_client, monkeypatch
) -> None:
    """PR #714 CI (2026-12-02): AUTOCOMMIT pinned on one pooled connection was
    lost when a retrieval helper ended its read transaction, as statute
    retrieval does before it embeds the query. The next corpus read opened an
    ordinary transaction, the slow step idled in it, and the server killed the
    connection (``failed/internal_error``)."""
    client = isolated_postgres_client
    _seed_sources()
    token = bootstrap_company(client)["access_token"]

    monkeypatch.setenv("CASEOPS_DB_IDLE_TRANSACTION_TIMEOUT_MS", str(IDLE_TIMEOUT_MS))
    get_settings.cache_clear()
    clear_engine_cache()
    original = service._retrieve_judgments
    levels = []

    def releasing_then_slow_retrieval(session, query, **kwargs):
        # The production helper, not an imitation of it.
        assert _release_read_transaction(session)
        judgments = original(session, query, **kwargs)
        # The driver's own flag: PostgreSQL reports READ COMMITTED either way.
        levels.append(session.connection().connection.driver_connection.autocommit)
        time.sleep(IDLE_TIMEOUT_MS / 1000 * 2)
        return judgments

    monkeypatch.setattr(service, "_retrieve_judgments", releasing_then_slow_retrieval)

    record = _ask(client, token)

    assert levels and set(levels) == {True}, levels
    assert record["status"] == "answered", (record["error_code"], record["message"])
    # AUTOCOMMIT never leaks into the shared pool: ordinary sessions keep
    # their transactions.
    with get_session_factory()() as session:
        assert session.connection().connection.driver_connection.autocommit is False
