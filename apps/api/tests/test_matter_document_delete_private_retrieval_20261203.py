"""A deleted matter document leaves private retrieval (FT-133, SEC-035).

Ask Workspace and research read tenant documents through the private
retrieval index (projections with text and pgvector embeddings). Deleting a
document tombstones its projections (text and vector stripped) in the same
transaction, retrieval stops returning it, a rebuild never re-projects it, and
an Ask Workspace session cannot be scoped to it. Runs on SQLite and, with
``-m postgres``, on PostgreSQL where the prefilter and vector paths differ.
"""

from __future__ import annotations

from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from caseops_api.db.models import PrivateIndexGeneration, PrivateIndexProjection
from caseops_api.db.session import get_session_factory
from caseops_api.services.private_retrieval import retrieve_private_content
from caseops_api.services.private_retrieval_jobs import rebuild_private_index
from tests.test_auth_company import auth_headers, bootstrap_company
from tests.test_ethical_walls import _create_matter
from tests.test_private_retrieval_workflow import _context
from tests.test_workspace_assistant_qa import _enable_assistant


@pytest.fixture(params=["sqlite", pytest.param("postgres", marks=pytest.mark.postgres)])
def source_client(request: pytest.FixtureRequest) -> TestClient:
    fixture = "isolated_postgres_client" if request.param == "postgres" else "client"
    return request.getfixturevalue(fixture)


def _upload(client: TestClient, headers, matter_id: str, name: str, text: str) -> str:
    response = client.post(
        f"/api/matters/{matter_id}/attachments",
        headers=headers,
        files={"file": (name, text.encode("utf-8"), "text/plain")},
    )
    assert response.status_code == 200, response.text
    return str(response.json()["id"])


def _projections(session, document_id: str) -> list[PrivateIndexProjection]:
    return list(
        session.scalars(
            select(PrivateIndexProjection).where(
                PrivateIndexProjection.source_type == "matter_document",
                PrivateIndexProjection.source_id == document_id,
            )
        )
    )


def test_deleted_document_leaves_private_retrieval_and_is_never_reprojected(
    source_client: TestClient,
) -> None:
    client = source_client
    boot = bootstrap_company(client)
    headers = auth_headers(str(boot["access_token"]))
    company_id = str(boot["company"]["id"])
    membership_id = str(boot["membership"]["id"])
    matter_id = _create_matter(client, str(boot["access_token"]), "PRIV-DEL-1")
    marker = f"Zq{uuid4().hex[:12]}Marker"
    deleted = _upload(
        client, headers, matter_id, "wrong-upload.txt",
        f"Settlement deed recital {marker} for the wrong client. " * 12,
    )
    kept = _upload(
        client, headers, matter_id, "kept.txt",
        f"Correct vakalatnama for this matter {marker}kept. " * 12,
    )
    with get_session_factory()() as session:
        assert rebuild_private_index(session, company_id=company_id, activate=True).activated
        session.commit()
    context = _context(company_id, membership_id)
    with get_session_factory()() as session:
        assert _projections(session, deleted), "positive control: the document was projected"
        before = retrieve_private_content(session, context=context, query=marker)
    assert deleted in {row.source_id for row in before}

    preview = client.get(
        f"/api/matters/{matter_id}/attachments/{deleted}/deletion-preview", headers=headers
    ).json()
    response = client.request(
        "DELETE",
        f"/api/matters/{matter_id}/attachments/{deleted}",
        headers=headers,
        json={
            "reason": "Uploaded to the wrong matter",
            "expected_dependency_fingerprint": preview["dependency_fingerprint"],
        },
    )
    assert response.status_code == 200, response.text

    with get_session_factory()() as session:
        rows = _projections(session, deleted)
        assert rows and all(row.is_tombstoned for row in rows)
        assert all(row.content_text == "" and row.embedding_json is None for row in rows)
        assert all(row.tombstone_reason == "matter_document_deleted" for row in rows)
        after = retrieve_private_content(session, context=context, query=marker)
        assert deleted not in {row.source_id for row in after}
        assert all(marker not in row.content or row.source_id == kept for row in after)

    # A full rebuild reads canonical documents: it never re-projects the deleted one.
    with get_session_factory()() as session:
        summary = rebuild_private_index(session, company_id=company_id, activate=True)
        assert summary.activated
        session.commit()
        active = session.scalar(
            select(PrivateIndexGeneration.id).where(
                PrivateIndexGeneration.company_id == company_id,
                PrivateIndexGeneration.state == "active",
            )
        )
        live = [
            row
            for row in _projections(session, deleted)
            if row.generation_id == active and not row.is_tombstoned
        ]
        assert live == []


def test_ask_workspace_cannot_be_scoped_to_a_deleted_document(client: TestClient) -> None:
    boot = bootstrap_company(client)
    headers = auth_headers(str(boot["access_token"]))
    matter_id = _create_matter(client, str(boot["access_token"]), "PRIV-DEL-2")
    _enable_assistant(client, str(boot["access_token"]))
    deleted = _upload(client, headers, matter_id, "wrong.txt", "Wrong upload text. " * 12)
    kept = _upload(client, headers, matter_id, "kept.txt", "Correct pleading text. " * 12)
    allowed = client.post(
        "/api/workspace-assistant/sessions",
        headers=headers,
        json={
            "title": "Kept scope",
            "scopes": [{"scope_type": "matter_document", "scope_id": kept}],
        },
    )
    assert allowed.status_code == 201, allowed.text
    preview = client.get(
        f"/api/matters/{matter_id}/attachments/{deleted}/deletion-preview", headers=headers
    ).json()
    assert client.request(
        "DELETE",
        f"/api/matters/{matter_id}/attachments/{deleted}",
        headers=headers,
        json={
            "reason": "Uploaded to the wrong matter",
            "expected_dependency_fingerprint": preview["dependency_fingerprint"],
        },
    ).status_code == 200
    response = client.post(
        "/api/workspace-assistant/sessions",
        headers=headers,
        json={
            "title": "Deleted scope",
            "scopes": [{"scope_type": "matter_document", "scope_id": deleted}],
        },
    )
    assert response.status_code in {403, 404, 409, 422}, response.text
