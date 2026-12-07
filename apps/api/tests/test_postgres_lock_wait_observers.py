"""PostgreSQL lock-wait observers stop only on a whole pg_stat_activity row.

A pg_stat_activity read can pair a waiter's earlier statement and state from
the backend-status snapshot with its live Lock wait and blocker. These rows
need no database: they are the rows the observers read. Keeping the checks out
of the PostgreSQL modules also keeps that collection, and so every PostgreSQL
shard assignment, unchanged.
"""

from __future__ import annotations

import pytest

from tests import test_matter_writer_admission_postgres as matter_writer
from tests.postgres_lock_wait import shows_lock_wait

HOLDER, WAITER = 2101, 2103
MEMBERSHIP_WAIT = (
    "SELECT company_memberships.id \nFROM company_memberships \n"
    "WHERE company_memberships.id = $1::VARCHAR FOR KEY SHARE OF company_memberships"
)
MATTER_WAIT = "SELECT matters.id \nFROM matters \nWHERE matters.id = $1::VARCHAR FOR UPDATE"
PREVIOUS = "SELECT users.id \nFROM users \nWHERE users.id = $1::VARCHAR"
HOLDING = {
    "pid": HOLDER,
    "state": "idle in transaction",
    "wait_event_type": "Client",
    "query": "SELECT matters.id FROM matters FOR UPDATE",
    "blockers": [],
}
WAITING = {
    "pid": WAITER,
    "state": "active",
    "wait_event_type": "Lock",
    "query": MEMBERSHIP_WAIT,
    "blockers": [HOLDER],
}
# The waiter has entered its lock wait, but the snapshot still holds the
# statement before it: finished ("idle in transaction"), as in CI run
# 47705067908, or still running ("active").
TORN = {**WAITING, "state": "idle in transaction", "query": PREVIOUS}
TORN_ACTIVE = {**WAITING, "query": PREVIOUS}


class _Observed:
    """The parts of the matter-writer race harness that blocked() reads."""

    blocked = matter_writer._Race.blocked

    def __init__(self, *waiter_rows, holder=HOLDING):
        self.pids = {"note": WAITER, "worker": HOLDER}
        self.waiter_rows = list(waiter_rows)
        self.holder = holder
        self.reads = 0
        self.records = []

    def snapshot(self):
        row = self.waiter_rows[min(self.reads, len(self.waiter_rows) - 1)]
        self.reads += 1
        return {"activity": [dict(self.holder), dict(row)], "locks": []}

    def record(self, kind, **data):
        self.records.append(kind)


@pytest.mark.parametrize("torn", [TORN, TORN_ACTIVE], ids=["idle-snapshot", "active-snapshot"])
def test_race_blocked_polls_past_torn_rows_to_the_whole_wait(torn):
    race = _Observed(torn, torn, WAITING)
    row = race.blocked("note", "worker", "FROM company_memberships")
    assert row == WAITING
    assert race.reads == 3
    assert race.records == ["one_way_wait"]


def test_race_blocked_accepts_each_named_statement_only_when_whole():
    statements = ("FROM company_memberships", "FROM matters")
    retained = {**WAITING, "query": MATTER_WAIT}
    torn = {**TORN, "query": MATTER_WAIT}
    race = _Observed(torn, retained)
    row = race.blocked("note", "worker", statements)
    assert row == retained
    assert race.reads == 2
    row = _Observed(WAITING).blocked("note", "worker", statements)
    assert row == WAITING


@pytest.mark.parametrize("statement", [None, ()], ids=["none", "empty"])
def test_race_blocked_needs_the_waiting_statement(statement):
    race = _Observed(WAITING)
    with pytest.raises(AssertionError, match="needs the waiting statement"):
        race.blocked("note", "worker", statement)
    assert race.reads == 0


def test_race_blocked_times_out_on_torn_rows_with_its_message(monkeypatch):
    clock = iter(range(1000))
    monkeypatch.setattr(matter_writer, "monotonic", lambda: next(clock))
    monkeypatch.setattr(matter_writer, "sleep", lambda seconds: None)
    race = _Observed(TORN)
    with pytest.raises(AssertionError, match="No note -> worker wait on FROM company_memberships"):
        race.blocked("note", "worker", "FROM company_memberships")
    assert race.records == ["wait_timeout"]
    assert race.reads > 1


def test_race_blocked_keeps_its_one_way_assertion():
    cycle = {**HOLDING, "wait_event_type": "Lock", "blockers": [WAITER]}
    race = _Observed(WAITING, holder=cycle)
    with pytest.raises(AssertionError):
        race.blocked("note", "worker", "FROM company_memberships")
    assert race.records == ["one_way_wait"]


# The client offboarding and renewal downgrade loops are inline in their
# PostgreSQL tests; these two check the stop condition they now use, with
# their rows. The loops themselves only run against PostgreSQL.
@pytest.mark.parametrize("torn", [TORN, TORN_ACTIVE], ids=["idle-snapshot", "active-snapshot"])
def test_client_offboarding_observer_needs_the_membership_wait(torn):
    expected = {"waiter": WAITER, "blocker": HOLDER, "query": "FROM company_memberships"}
    assert shows_lock_wait([HOLDING, torn], **expected) is False
    assert shows_lock_wait([HOLDING, WAITING], **expected) is True
    assert shows_lock_wait([HOLDING, {**WAITING, "blockers": [WAITER + 1]}], **expected) is False


def test_renewal_downgrade_observer_needs_the_lock_table_wait():
    migration, writer = 3105, 3101
    whole = {
        "pid": migration,
        "state": "active",
        "wait_event_type": "Lock",
        "query": (
            "LOCK TABLE ip_workspace_configurations, ip_portfolio_renewal_series, "
            "ip_portfolio_renewal_occurrences IN SHARE ROW EXCLUSIVE MODE"
        ),
        "blockers": [writer],
    }
    torn = {**whole, "state": "idle in transaction", "query": "SET LOCAL lock_timeout = '5000ms'"}
    expected = {"waiter": migration, "blocker": writer, "query": "LOCK TABLE "}
    assert shows_lock_wait([torn], **expected) is False
    assert shows_lock_wait([{**torn, "state": "active"}], **expected) is False
    assert shows_lock_wait([whole], **expected) is True
