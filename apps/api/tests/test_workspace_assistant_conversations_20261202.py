"""Bug-006 (Ram, 2026-12-02): Ask Workspace conversation list, delete, download.

The tester reported three defects on /app/assistant:

1. Delete did not work: the API always refused with 409 and the page never
   reset. Deleting now removes the conversation from its owner's workspace and
   destroys nothing; the conversation, its turns and citations stay retained
   until retention expiry for the governed disposition workflow.
2. Download produced the raw JSON API object ("a JSX file"). A user download is
   now a readable PDF or plain-text transcript of the same redacted export.
3. Only eight recent conversations were reachable. The list states its server
   total and pages to the end, and scope search reports every per-type cut.
"""

from __future__ import annotations

import io
import json

import pypdfium2 as pdfium
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from caseops_api.db.models import (
    AssistantCitation,
    AssistantSession,
    AssistantTurn,
    AuditEvent,
    Matter,
)
from caseops_api.db.session import get_session_factory
from tests.test_auth_company import auth_headers, bootstrap_company
from tests.test_workspace_assistant_qa import _ask, _enable_assistant, _matter, _session

QUESTION = "What is this matter called?"


def _answered_session(client: TestClient, token: str, code: str) -> tuple[dict, dict, dict]:
    matter = _matter(client, token, code)
    created = _session(client, token, matter["id"])
    answered = _ask(client, token, assistant_session=created, question=QUESTION)
    assert answered.status_code == 200, answered.text
    return matter, answered.json()["session"], answered.json()


def _pdf_text(body: bytes) -> str:
    document = pdfium.PdfDocument(io.BytesIO(body))
    try:
        return "\n".join(
            document[index].get_textpage().get_text_range() for index in range(len(document))
        )
    finally:
        document.close()


def test_delete_hides_the_conversation_and_retains_every_record(client: TestClient) -> None:
    bootstrap = bootstrap_company(client)
    token = str(bootstrap["access_token"])
    headers = auth_headers(token)
    _enable_assistant(client, token)
    _matter_row, kept, _ = _answered_session(client, token, "AI-DEL-KEEP")
    _matter_row, deleted, answer = _answered_session(client, token, "AI-DEL-GONE")
    turn_id = answer["assistant_turn"]["id"]
    with get_session_factory()() as session:
        turns_before = session.scalar(select(func.count(AssistantTurn.id)))
        citations_before = session.scalar(select(func.count(AssistantCitation.id)))

    response = client.delete(f"/api/workspace-assistant/sessions/{deleted['id']}", headers=headers)
    assert response.status_code == 204, response.text

    listed = client.get("/api/workspace-assistant/sessions", headers=headers).json()
    assert [row["id"] for row in listed["items"]] == [kept["id"]]
    assert listed["total"] == 1
    for path in ("", "/turns", "/export", "/export?format=txt", "/export?format=pdf"):
        assert (
            client.get(f"/api/workspace-assistant/sessions/{deleted['id']}{path}", headers=headers)
            .status_code
            == 404
        ), path
    assert (
        _ask(client, token, assistant_session=deleted, question="Anything else?").status_code
        == 404
    )
    archived = client.post(
        f"/api/workspace-assistant/sessions/{deleted['id']}/archive",
        headers=headers,
        json={"expected_version": deleted["version"] + 1},
    )
    assert archived.status_code == 404
    feedback = client.post(
        "/api/ai-feedback/workspace-assistant",
        headers=headers,
        json={
            "submission_key": "deleted-conversation-rating-01",
            "session_id": deleted["id"],
            "turn_id": turn_id,
            "feedback_type": "rating",
            "rating": "helpful",
        },
    )
    assert feedback.status_code in {404, 409, 422}, feedback.text
    repeat = client.delete(f"/api/workspace-assistant/sessions/{deleted['id']}", headers=headers)
    assert repeat.status_code == 404

    with get_session_factory()() as session:
        row = session.get(AssistantSession, deleted["id"])
        assert row is not None and row.status == "deleted"
        # Nothing is destroyed: the governed disposition workflow owns that.
        assert session.scalar(select(func.count(AssistantTurn.id))) == turns_before
        assert session.scalar(select(func.count(AssistantCitation.id))) == citations_before
        audit = session.scalar(
            select(AuditEvent).where(AuditEvent.action == "workspace_assistant.session_deleted")
        )
        assert audit is not None and audit.target_id == deleted["id"]
        metadata = json.loads(audit.metadata_json or "{}")
        assert metadata["disposition"] == "retained_until_expiry"
        assert metadata["previous_status"] == "active"
        assert QUESTION not in (audit.metadata_json or "")


def test_only_the_owner_can_delete_their_conversation(client: TestClient) -> None:
    bootstrap = bootstrap_company(client)
    owner_token = str(bootstrap["access_token"])
    _enable_assistant(client, owner_token)
    _matter_row, owner_session, _ = _answered_session(client, owner_token, "AI-DEL-OWNER")
    member = client.post(
        "/api/companies/current/users",
        headers=auth_headers(owner_token),
        json={
            "full_name": "Other Assistant User",
            "email": "other-assistant@asterlegal.in",
            "password": "AssistantPass123!",
            "role": "member",
        },
    )
    assert member.status_code == 200, member.text
    login = client.post(
        "/api/auth/login",
        json={
            "email": "other-assistant@asterlegal.in",
            "password": "AssistantPass123!",
            "company_slug": "aster-legal",
        },
    )
    assert login.status_code == 200, login.text
    other = auth_headers(str(login.json()["access_token"]))
    refused = client.delete(
        f"/api/workspace-assistant/sessions/{owner_session['id']}", headers=other
    )
    assert refused.status_code == 404
    with get_session_factory()() as session:
        row = session.get(AssistantSession, owner_session["id"])
        assert row is not None and row.status == "active"


def test_list_states_the_total_and_pages_to_the_end(client: TestClient) -> None:
    bootstrap = bootstrap_company(client)
    token = str(bootstrap["access_token"])
    headers = auth_headers(token)
    _enable_assistant(client, token)
    matter = _matter(client, token, "AI-LIST-30")
    created = [_session(client, token, matter["id"])["id"] for _ in range(30)]

    first = client.get(
        "/api/workspace-assistant/sessions", headers=headers, params={"limit": 25}
    ).json()
    assert len(first["items"]) == 25
    assert first["has_more"] is True
    assert first["total"] == 30
    second = client.get(
        "/api/workspace-assistant/sessions",
        headers=headers,
        params={"limit": 25, "offset": 25},
    ).json()
    assert len(second["items"]) == 5
    assert second["has_more"] is False
    assert second["total"] == 30
    assert {row["id"] for row in first["items"] + second["items"]} == set(created)

    client.delete(f"/api/workspace-assistant/sessions/{created[0]}", headers=headers)
    archived = client.get(
        "/api/workspace-assistant/sessions", headers=headers, params={"status": "archived"}
    ).json()
    assert archived["total"] == 0
    assert client.get("/api/workspace-assistant/sessions", headers=headers).json()["total"] == 29


def test_transcripts_are_readable_documents_not_the_json_api_object(
    client: TestClient,
) -> None:
    bootstrap = bootstrap_company(client)
    token = str(bootstrap["access_token"])
    headers = auth_headers(token)
    _enable_assistant(client, token)
    matter, conversation, answer = _answered_session(client, token, "AI-EXPORT-TXT")
    answer_text = answer["assistant_turn"]["content"]
    citation_label = answer["assistant_turn"]["citations"][0]["label"]

    text = client.get(
        f"/api/workspace-assistant/sessions/{conversation['id']}/export",
        headers=headers,
        params={"format": "txt"},
    )
    assert text.status_code == 200, text.text
    assert text.headers["content-type"].startswith("text/plain")
    disposition = text.headers["content-disposition"]
    assert disposition.startswith("attachment;") and disposition.endswith('.txt"')
    assert text.headers["x-caseops-access-changed"] == "0"
    body = text.text
    assert "Ask this Workspace conversation" in body
    assert QUESTION in body
    assert answer_text.splitlines()[0] in body
    assert citation_label in body
    assert f"/app/matters/{matter['id']}" in body
    # None of the integration envelope leaks into a user document.
    for machine_key in ("schema_version", "source_sha256", "run_id", "{", "render_status"):
        assert machine_key not in body

    pdf = client.get(
        f"/api/workspace-assistant/sessions/{conversation['id']}/export",
        headers=headers,
        params={"format": "pdf"},
    )
    assert pdf.status_code == 200, pdf.text
    assert pdf.headers["content-type"] == "application/pdf"
    assert pdf.headers["content-disposition"].endswith('.pdf"')
    assert pdf.content.startswith(b"%PDF")
    rendered = _pdf_text(pdf.content)
    assert QUESTION in rendered
    assert "schema_version" not in rendered

    # The integration format is unchanged.
    as_json = client.get(
        f"/api/workspace-assistant/sessions/{conversation['id']}/export", headers=headers
    )
    assert as_json.status_code == 200
    assert as_json.json()["schema_version"] == 1

    with get_session_factory()() as session:
        formats = [
            json.loads(row.metadata_json or "{}").get("format")
            for row in session.scalars(
                select(AuditEvent).where(
                    AuditEvent.action == "workspace_assistant.session_exported"
                )
            )
        ]
    assert sorted(formats) == ["json", "pdf", "txt"]


def test_transcript_redacts_hidden_answers_and_flags_changed_access(client: TestClient) -> None:
    bootstrap = bootstrap_company(client)
    token = str(bootstrap["access_token"])
    headers = auth_headers(token)
    _enable_assistant(client, token)
    member = client.post(
        "/api/companies/current/users",
        headers=headers,
        json={
            "full_name": "Scoped Transcript User",
            "email": "scoped-transcript@asterlegal.in",
            "password": "AssistantPass123!",
            "role": "member",
        },
    )
    assert member.status_code == 200, member.text
    matter = _matter(client, token, "AI-EXPORT-ACL")
    login = client.post(
        "/api/auth/login",
        json={
            "email": "scoped-transcript@asterlegal.in",
            "password": "AssistantPass123!",
            "company_slug": "aster-legal",
        },
    )
    member_token = str(login.json()["access_token"])
    conversation = _session(client, member_token, matter["id"])
    answered = _ask(client, member_token, assistant_session=conversation, question=QUESTION)
    assert answered.status_code == 200, answered.text
    answer_text = answered.json()["assistant_turn"]["content"]

    with get_session_factory()() as session:
        row = session.get(Matter, matter["id"])
        assert row is not None
        row.restricted_access = True
        session.commit()

    text = client.get(
        f"/api/workspace-assistant/sessions/{conversation['id']}/export",
        headers=auth_headers(member_token),
        params={"format": "txt"},
    )
    assert text.status_code == 200, text.text
    assert text.headers["x-caseops-access-changed"] == "1"
    assert "hidden because its sources or your access changed" in text.text
    assert answer_text not in text.text
    assert matter["title"] not in text.text


def test_scope_search_reports_every_per_type_cut(client: TestClient) -> None:
    bootstrap = bootstrap_company(client)
    token = str(bootstrap["access_token"])
    headers = auth_headers(token)
    _enable_assistant(client, token)
    for index in range(7):
        _matter(client, token, f"SCOPE-SEVEN-{index}")

    seven = client.get(
        "/api/workspace-assistant/scope-options",
        headers=headers,
        params={"q": "SCOPE-SEVEN", "limit": 20},
    ).json()
    # Each record type used to stop at five without saying so.
    assert len([item for item in seven["items"] if item["scope_type"] == "matter"]) == 7
    assert seven["truncated"] is False

    capped = client.get(
        "/api/workspace-assistant/scope-options",
        headers=headers,
        params={"q": "SCOPE-SEVEN", "limit": 4},
    ).json()
    assert len(capped["items"]) == 4
    assert capped["truncated"] is True


def test_scope_search_keeps_every_record_type_when_one_type_fills_the_page(
    client: TestClient,
) -> None:
    # Review finding: with the per-type cap raised, 21+ matching clients could
    # fill the page before any matching matter was considered.
    from tests.test_client_matter_links import _mk_client

    bootstrap = bootstrap_company(client)
    token = str(bootstrap["access_token"])
    headers = auth_headers(token)
    _enable_assistant(client, token)
    for index in range(24):
        _mk_client(client, token, f"Ravi Traders {index:02d}")
    matters = [_matter(client, token, f"RAVI-MATTER-{index}") for index in range(3)]

    response = client.get(
        "/api/workspace-assistant/scope-options",
        headers=headers,
        params={"q": "Ravi", "limit": 20},
    ).json()
    kinds = [item["scope_type"] for item in response["items"]]
    assert len(kinds) == 20
    assert response["truncated"] is True
    found = {item["scope_id"] for item in response["items"] if item["scope_type"] == "matter"}
    assert found == {matter["id"] for matter in matters}
