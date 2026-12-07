"""The IP authority overlap observers stop only on a whole pg_stat_activity row.

These rows need no database: they are the rows the observers read. Keeping
this check out of the PostgreSQL module also keeps that collection, and so
every PostgreSQL shard assignment, unchanged.
"""

from __future__ import annotations

import pytest

from tests.test_ip_private_authority_admission_postgres import _shows_lock_wait

HOLDER, WAITER = 1096, 1098
USERS_QUERY = (
    "SELECT users.id AS users_id, users.email AS users_email, "
    "users.full_name AS users_full_name, users.password_hash AS users_password_hash, "
    "users.sessions_valid_after AS users_sessions_valid_after, "
    "users.is_active AS users_is_active, users.created_at AS users_created_at \n"
    "FROM users \nWHERE users.id = $1::VARCHAR"
)
COMPANIES_QUERY = (
    "SELECT companies.id, companies.name, companies.slug, companies.company_type, "
    "companies.tenant_key, companies.primary_contact_email, "
    "companies.billing_contact_name, companies.billing_contact_email, "
    "companies.headquarters, companies.timezone, companies.website_url, "
    "companies.practice_summary, companies.is_active, companies.storage_quota_bytes, "
    "companies.team_scoping_enabled, companies.created_at \n"
    "FROM companies \nWHERE companies.id = $1::VARCHAR FOR NO KEY UPDATE OF companies"
)
# The held_boundary rows journalled by CI run 47705067908 (job 146257620560,
# PostgreSQL shard 29/32) for
# test_ip_private_authority_overlap[import-ip-same-actor-production]. The
# patent writer had already sent its FOR NO KEY UPDATE on companies, but its
# state and query still showed the SELECT on users before it.
HOLDING = {
    "pid": HOLDER,
    "state": "idle in transaction",
    "wait_event_type": "Client",
    "query": COMPANIES_QUERY,
    "blockers": [],
}
TORN = {
    "pid": WAITER,
    "state": "idle in transaction",
    "wait_event_type": "Lock",
    "query": USERS_QUERY,
    "blockers": [HOLDER],
}
WAITING = {**TORN, "state": "active", "query": COMPANIES_QUERY}


def _companies_wait(rows):
    return _shows_lock_wait(rows, waiter=WAITER, blocker=HOLDER, query="FROM companies")


def test_torn_ci_row_keeps_polling_and_the_whole_wait_stops_it():
    assert _companies_wait([TORN, HOLDING]) is False
    assert _companies_wait([WAITING, HOLDING]) is True


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("pid", HOLDER),
        ("state", "idle in transaction"),
        ("wait_event_type", "Client"),
        ("blockers", []),
        ("blockers", [WAITER + 1]),
        ("query", USERS_QUERY),
    ],
    ids=["other-pid", "idle-state", "client-wait", "no-blocker", "other-blocker", "prior-query"],
)
def test_any_one_disagreeing_field_keeps_polling(field, value):
    assert _companies_wait([{**WAITING, field: value}, HOLDING]) is False


def test_advisory_waiter_needs_its_lock_statement_and_owner():
    torn = {
        "pid": WAITER,
        "state": "idle",
        "wait_event_type": "Lock",
        "query": "SET statement_timeout = '15s'",
        "blockers": [HOLDER],
    }
    waiting = {
        **torn,
        "state": "active",
        "query": "SELECT pg_advisory_lock(hashtextextended($1, 0))",
    }
    expected = {"waiter": WAITER, "blocker": HOLDER, "query": "pg_advisory_lock("}
    assert _shows_lock_wait([torn], **expected) is False
    assert _shows_lock_wait([waiting], **expected) is True
