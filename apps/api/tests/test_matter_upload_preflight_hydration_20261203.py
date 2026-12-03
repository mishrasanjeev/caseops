"""The upload preflight must not hydrate the Matter workspace under its fence.

`create_matter_attachment` preflights current authority under the Company
participant fence, releases it for scanning and storage, then reacquires it to
publish. The preflight read only the Matter's own columns. But it loaded every
child collection of the Matter workspace, then discarded them at its rollback:
tasks, notes, hearings, activity, tags, cause list, court orders, sync runs
and jobs, attachments, time entries, invoices and chunks.

That work held the Company fence open longer. It also allocated enough to
start a process-wide generation-2 garbage collection inside the fence: in CI
run 47113335265 a 1.93-second collection started there, and a document worker
waiting on the same Company lock hit its 2-second lock timeout
(`test_compliance_participant_fence_20261010_postgres`, attachment_upload).

Every statement the upload issues before byte storage begins belongs to the
preflight. None of them may read a workspace child collection.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event

from caseops_api.db.session import get_engine
from caseops_api.services import matters as matters_service
from tests.test_auth_company import auth_headers, bootstrap_company

WORKSPACE_CHILD_TABLES = (
    "matter_tasks",
    "matter_notes",
    "matter_hearings",
    "matter_activity",
    "matter_tag_assignments",
    "matter_cause_list_entries",
    "matter_court_orders",
    "matter_court_sync_runs",
    "matter_court_sync_jobs",
    "matter_time_entries",
    "matter_invoices",
    "matter_attachment_chunks",
)


def _child_collection_read(sql: str) -> str | None:
    lowered = " ".join(sql.split()).lower()
    if not lowered.startswith("select"):
        return None
    for table in WORKSPACE_CHILD_TABLES:
        if f"from {table} " in lowered or lowered.endswith(f"from {table}"):
            return table
    return None


def test_upload_preflight_reads_no_workspace_children_before_storage(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    bootstrap = bootstrap_company(client)
    headers = auth_headers(str(bootstrap["access_token"]))
    matter = client.post(
        "/api/matters/",
        headers=headers,
        json={
            "title": "Preflight hydration matter",
            "matter_code": "PREFLIGHT-2026-001",
            "practice_area": "Commercial Litigation",
            "forum_level": "high_court",
            "status": "intake",
        },
    )
    assert matter.status_code == 200, matter.text
    matter_id = matter.json()["id"]
    # Real children, so a hydrating load has rows to read.
    task = client.post(
        f"/api/matters/{matter_id}/tasks",
        headers=headers,
        json={"title": "File the reply", "priority": "high"},
    )
    assert task.status_code == 200, task.text
    note = client.post(
        f"/api/matters/{matter_id}/notes",
        headers=headers,
        json={"body": "Client confirmed the chronology."},
    )
    assert note.status_code == 200, note.text

    statements: list[str] = []
    phase = {"storage_started": False}

    def capture(_conn, _cursor, statement, _parameters, _context, _many):
        if not phase["storage_started"]:
            statements.append(statement)

    original_persist = matters_service.persist_matter_attachment

    def persist_and_mark(*args, **kwargs):
        phase["storage_started"] = True
        return original_persist(*args, **kwargs)

    monkeypatch.setattr(matters_service, "persist_matter_attachment", persist_and_mark)
    engine = get_engine()
    event.listen(engine, "before_cursor_execute", capture)
    try:
        upload = client.post(
            f"/api/matters/{matter_id}/attachments",
            headers=headers,
            files={"file": ("brief.txt", b"Chronology and grounds.", "text/plain")},
        )
    finally:
        event.remove(engine, "before_cursor_execute", capture)

    assert upload.status_code == 200, upload.text
    assert upload.json()["original_filename"] == "brief.txt"
    assert phase["storage_started"] is True
    # The preflight did read the Matter row itself.
    assert any("from matters" in " ".join(s.split()).lower() for s in statements)
    hydrated = sorted({table for s in statements if (table := _child_collection_read(s))})
    assert hydrated == [], (
        "The upload preflight hydrated Matter workspace children before storage: "
        f"{hydrated}"
    )

    # The attachment is still published and visible in the workspace.
    workspace = client.get(f"/api/matters/{matter_id}/workspace", headers=headers)
    assert workspace.status_code == 200, workspace.text
    assert [row["original_filename"] for row in workspace.json()["attachments"]] == [
        "brief.txt"
    ]
