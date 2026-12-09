"""A SQLite transaction opened by SAVEPOINT must wait for, not fail on, a concurrent writer.

CI release 7414aad96 (run 47303701045): ``POST /api/matters/bulk-update/preview``
returned 503 ``database_temporarily_unavailable`` 25 ms after it started while
the matter documents page's ``GET .../file-qa/history`` committed its view audit.

pysqlite's legacy transaction control never emits BEGIN for SELECT, so the
preview's ``begin_nested()`` SAVEPOINT is what opens the SQLite transaction, as
a DEFERRED one. The SELECTs inside ``update_matter`` then pin a read snapshot,
and the flush must upgrade that read transaction to a write transaction. SQLite
does not run the busy handler for that upgrade: if another connection holds the
write lock it fails at once with SQLITE_BUSY, and if another connection
committed after the snapshot it fails with SQLITE_BUSY_SNAPSHOT. ``busy_timeout``
(30 s) never applies, and the OperationalError handler maps either one to 503.
"""

from __future__ import annotations

import csv
import io
import sqlite3
import threading
import time

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, select, text

from caseops_api.db.models import AuditEvent
from caseops_api.db.session import get_engine, get_session_factory
from caseops_api.services import matter_bulk_updates
from caseops_api.services.matter_bulk_updates import HEADERS
from tests.test_auth_company import auth_headers, bootstrap_company


def _seed_matter(client: TestClient, code: str) -> tuple[dict[str, str], str]:
    token = str(bootstrap_company(client)["access_token"])
    headers = auth_headers(token)
    response = client.post(
        "/api/matters/",
        headers=headers,
        json={
            "title": "Bulk race baseline",
            "matter_code": code,
            "practice_area": "Commercial",
            "forum_level": "high_court",
            "status": "active",
        },
    )
    assert response.status_code == 200, response.text
    return headers, str(response.json()["id"])


def _title_csv(code: str, title: str) -> bytes:
    values = [""] * len(HEADERS)
    values[HEADERS.index("Matter Code")] = code
    values[HEADERS.index("Matter Title")] = title
    output = io.StringIO()
    csv.writer(output).writerows([HEADERS, values])
    return output.getvalue().encode("utf-8")


def _post_preview(client: TestClient, headers: dict[str, str], content: bytes):
    return client.post(
        "/api/matters/bulk-update/preview",
        headers=headers,
        files={"file": ("updates.csv", content, "text/csv")},
    )


def _capture_driver_errors(engine):
    errors: list[str] = []

    def capture(context) -> None:
        original = context.original_exception
        errors.append(
            f"{getattr(original, 'sqlite_errorname', type(original).__name__)}: "
            f"{original} | statement: {(context.statement or '').split(chr(10))[0][:80]}"
        )

    event.listen(engine, "handle_error", capture)
    return errors, capture


def test_bulk_preview_survives_view_audit_committed_inside_its_savepoint(
    client: TestClient,
) -> None:
    """CI interleaving: the documents page's view audit commits mid-preview."""

    code = "RACE-AUDIT-1"
    headers, matter_id = _seed_matter(client, code)
    engine = get_engine()
    errors, capture = _capture_driver_errors(engine)
    concurrent: dict[str, object] = {}

    def page_read() -> None:
        response = client.get(f"/api/ai/matters/{matter_id}/file-qa/history", headers=headers)
        concurrent["status"] = response.status_code

    def before_cursor_execute(connection, _cursor, statement, *_args) -> None:
        if concurrent or not statement.lstrip().upper().startswith("UPDATE MATTERS"):
            return
        concurrent["preview_in_sqlite_transaction"] = (
            connection.connection.dbapi_connection.in_transaction
        )
        reader = threading.Thread(target=page_read, daemon=True)
        concurrent["thread"] = reader
        reader.start()
        # The page read commits in milliseconds unless this preview already
        # owns the SQLite write lock; then it must wait for the preview.
        reader.join(timeout=2.0)
        concurrent["committed_during_preview"] = not reader.is_alive()

    event.listen(engine, "before_cursor_execute", before_cursor_execute)
    try:
        preview = _post_preview(client, headers, _title_csv(code, "Bulk race retitled"))
    finally:
        event.remove(engine, "before_cursor_execute", before_cursor_execute)
        event.remove(engine, "handle_error", capture)
    reader = concurrent.get("thread")
    assert isinstance(reader, threading.Thread)
    reader.join(timeout=35)

    assert preview.status_code == 200, (
        f"preview={preview.status_code} driver_errors={errors} "
        f"concurrent={ {k: v for k, v in concurrent.items() if k != 'thread'} }"
    )
    assert preview.json()["summary"]["changed_rows"] == 1
    assert concurrent["status"] == 200, (concurrent, errors)
    with get_session_factory()() as session:
        assert session.scalar(
            select(AuditEvent.id).where(
                AuditEvent.action == "matter_file_qa.history_viewed",
                AuditEvent.target_id == matter_id,
            )
        )


def test_bulk_preview_waits_for_a_writer_instead_of_failing_immediately(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Another connection holds the write lock while the preview plans a row.

    The writer takes the lock after authentication's own writes, as the
    preview starts planning, and commits 500 ms later. busy_timeout is 30 s,
    so a correct preview waits and returns 200; it must not fail at once.
    """

    code = "RACE-LOCK-1"
    headers, _matter_id = _seed_matter(client, code)
    engine = get_engine()
    errors, capture = _capture_driver_errors(engine)
    writer = sqlite3.connect(
        engine.url.database, timeout=5, isolation_level=None, check_same_thread=False
    )

    def release() -> None:
        writer.execute("COMMIT")
        writer.close()

    timer = threading.Timer(0.5, release)
    original_planned_changes = matter_bulk_updates._planned_changes

    def planned_changes_while_another_connection_writes(*args, **kwargs):
        # Only autocommit reads so far: the preview owns no SQLite lock yet.
        if not timer.is_alive():
            writer.execute("BEGIN IMMEDIATE")
            writer.execute("UPDATE companies SET name = name")
            timer.start()
        return original_planned_changes(*args, **kwargs)

    monkeypatch.setattr(
        matter_bulk_updates, "_planned_changes", planned_changes_while_another_connection_writes
    )
    started = time.perf_counter()
    try:
        preview = _post_preview(client, headers, _title_csv(code, "Bulk lock retitled"))
    finally:
        elapsed = time.perf_counter() - started
        event.remove(engine, "handle_error", capture)
        timer.join(timeout=10)

    assert preview.status_code == 200, (
        f"preview={preview.status_code} elapsed={elapsed:.3f}s driver_errors={errors}"
    )
    assert elapsed >= 0.45, f"preview did not wait for the writer: {elapsed:.3f}s"


def test_released_first_savepoint_stays_inside_the_callers_transaction(
    client: TestClient,
) -> None:
    """Same mechanism, second symptom: RELEASE of a transaction-opening SAVEPOINT commits.

    ``domain_outbox`` avoids a first-write SAVEPOINT on SQLite for this reason;
    every other ``with session.begin_nested()`` caller is still exposed.
    """

    del client  # environment and database only
    engine = get_engine()
    with engine.begin() as connection:
        connection.execute(text("CREATE TABLE savepoint_probe (id INTEGER PRIMARY KEY)"))
    with get_session_factory()() as session:
        with session.begin_nested():
            session.execute(text("INSERT INTO savepoint_probe (id) VALUES (1)"))
        session.rollback()
    with engine.connect() as connection:
        survivors = connection.execute(text("SELECT count(*) FROM savepoint_probe")).scalar_one()
    assert survivors == 0, "RELEASE SAVEPOINT committed a write the caller rolled back"
