"""Query-count and per-tenant batch-efficiency regressions for reconcile_renewal_series."""

from __future__ import annotations

from datetime import UTC, datetime

import pytest
from sqlalchemy import event, select

from caseops_api.db.models import (
    IpPortfolioRenewalOccurrence,
    IpPortfolioRenewalSeries,
    NotificationDeliveryIntent,
)
from caseops_api.db.session import get_engine, get_session_factory
from caseops_api.services import (
    ip_portfolio_dates,
    ip_renewal_tracker,
    ip_renewals,
    private_retrieval,
)
from tests.test_ip_portfolio_spec_20261013 import _actor, _commit, _upload
from tests.test_ip_renewal_tracker_20261015 import _clock


@pytest.fixture(
    params=["client", pytest.param("isolated_postgres_client", marks=pytest.mark.postgres)]
)
def batch_client(request):
    return request.getfixturevalue(request.param)


def test_reconcile_batches_per_tenant_and_bounds_queries_locks_and_commits(
    batch_client,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(ip_renewals, "_now", lambda: datetime(2028, 1, 1, tzinfo=UTC))
    monkeypatch.setattr(ip_renewal_tracker, "_now", lambda: datetime(2028, 1, 1, tzinfo=UTC))
    actor = _actor(batch_client)
    docket_count = 16
    rows = [
        [f"Batch Mark {index:02d}", "2020-03-31", "2028-03-31"]
        for index in range(docket_count)
    ]
    preview = _upload(
        batch_client,
        actor,
        ["Trademark", "Application Date", "Renewal Date"],
        rows,
    )
    committed = _commit(batch_client, actor, preview)
    assert len(committed["rows"]) == docket_count

    now = datetime(2028, 3, 1, 4, tzinfo=UTC)
    _clock(monkeypatch, now)

    lock_calls: list[str] = []
    original_lock = private_retrieval.lock_private_authority_writer

    def track_lock(session, *, company_id: str) -> None:
        assert not session.in_transaction()
        lock_calls.append(company_id)
        original_lock(session, company_id=company_id)

    monkeypatch.setattr(private_retrieval, "lock_private_authority_writer", track_lock)

    statements: list[str] = []
    commit_count = 0
    engine = get_engine()

    def capture_sql(_conn, _cursor, statement, _parameters, _context, _executemany) -> None:
        statements.append(" ".join(statement.lower().split()))

    def capture_commit(_conn) -> None:
        nonlocal commit_count
        commit_count += 1

    event.listen(engine, "before_cursor_execute", capture_sql)
    event.listen(engine, "commit", capture_commit)
    try:
        with get_session_factory()() as session:
            result = ip_renewal_tracker.reconcile_renewal_series(session, limit=100, now=now)
            assert not session.in_transaction()
    finally:
        event.remove(engine, "before_cursor_execute", capture_sql)
        event.remove(engine, "commit", capture_commit)

    assert result == {
        "examined": docket_count,
        "advanced": docket_count,
        "blocked": 0,
        "invalid_policy": 0,
    }
    # All 16 dockets belong to one tenant (< RECONCILE_TENANT_CHUNK_SIZE=25):
    # exactly ONE Company authority lock and ONE commit instead of 16.
    assert lock_calls == [actor["company"]["id"]]
    assert commit_count == 1

    # Candidate query embeds date_expression("renewal_due_date") at most ONCE
    # (never double-evaluated for IS NOT NULL AND >= threshold).
    candidate_sql = next(sql for sql in statements if "ip_materialized_proof_seek" in sql)
    single_expr_sql = str(
        ip_portfolio_dates.date_expression("renewal_due_date").compile(dialect=engine.dialect)
    ).lower()
    assert candidate_sql.count("ip_materialized_proof_seek") == single_expr_sql.count(
        "ip_materialized_proof_seek"
    )

    # Tenant-wide settings/preferences/particulars are loaded once per chunk, not N times.
    config_reads = [
        sql
        for sql in statements
        if sql.startswith("select ") and "from ip_workspace_configurations" in sql
    ]
    tenant_pref_reads = [
        sql
        for sql in statements
        if sql.startswith("select ") and "from tenant_notification_preferences" in sql
    ]
    user_pref_reads = [
        sql
        for sql in statements
        if sql.startswith("select ") and "from user_notification_preferences" in sql
    ]
    particular_reads = [
        sql
        for sql in statements
        if sql.startswith("select ") and "from ip_trademark_particular_versions" in sql
    ]
    assert len(config_reads) == 1
    assert len(tenant_pref_reads) <= 1 + docket_count  # 1 in batch (+ notification_delivery checks)
    assert len(user_pref_reads) <= 1 + docket_count
    assert len(particular_reads) == 1

    # Verify every docket persisted its occurrence and queued delivery intent.
    with get_session_factory()() as session:
        occurrences = session.scalars(
            select(IpPortfolioRenewalOccurrence).where(
                IpPortfolioRenewalOccurrence.company_id == actor["company"]["id"],
                IpPortfolioRenewalOccurrence.local_on == now.date(),
            )
        ).all()
        intents = session.scalars(
            select(NotificationDeliveryIntent).where(
                NotificationDeliveryIntent.company_id == actor["company"]["id"],
                NotificationDeliveryIntent.source_type == ip_renewal_tracker.SOURCE,
            )
        ).all()
        series_rows = session.scalars(
            select(IpPortfolioRenewalSeries).where(
                IpPortfolioRenewalSeries.company_id == actor["company"]["id"]
            )
        ).all()
        assert len(occurrences) == docket_count
        assert len(intents) == docket_count
        assert len(series_rows) == docket_count
        assert all(row.next_reminder_at is not None for row in series_rows)
