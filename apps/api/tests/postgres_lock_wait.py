"""Stop condition for PostgreSQL lock-wait observers that read pg_stat_activity.

One read of pg_stat_activity can tear. state and query come from the
backend-status snapshot fixed at the statement's first pg_stat_activity
access, while wait_event_type and pg_blocking_pids() are read live. A waiter
that enters its lock wait during the read pairs its previous statement, often
"idle in transaction", with the live Lock wait and blocker; CI run
47705067908 read that row. Only a row on which all of them agree names the
statement that waits.
"""

from __future__ import annotations


def shows_lock_wait(rows, *, waiter, blocker, query):
    """Whether pg_stat_activity rows show `waiter` blocked by `blocker` in `query`.

    Each row needs pid, state, wait_event_type, query and blockers (the
    pg_blocking_pids() array). `query` is a fragment of the waiting statement.
    """
    return any(
        row["pid"] == waiter
        and row["state"] == "active"
        and row["wait_event_type"] == "Lock"
        and blocker in row["blockers"]
        and query in row["query"]
        for row in rows
    )
