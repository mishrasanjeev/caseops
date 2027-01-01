"""Mechanical guards: a deleted matter document reaches no read path (FT-133, FT-136).

These are inventories, so a new module cannot quietly fall behind:

* every foreign key to ``matter_attachments.id`` is either owned content hidden
  by ``db/matter_document_visibility`` or a citing record the deletion preview
  reports;
* every other ``*attachment_id`` column naming a matter document is reviewed;
* every opt-out of the removal criteria and every raw SQL statement naming
  ``matter_attachments`` sits in a reviewed file;
* every GET route of a matter, and every tenant-wide GET route, is called
  after a deletion: none returns the deleted document's id or text, and every
  route that takes a document id refuses it.

On origin/main ce718f420 the visibility module, the removal service and the
DELETE route do not exist, so this module fails at import.
"""

from __future__ import annotations

import ast
import re
from pathlib import Path
from uuid import uuid4

from fastapi.routing import APIRoute
from fastapi.testclient import TestClient

from caseops_api.db.base import Base
from caseops_api.db.matter_document_visibility import OWNED_DERIVED_MODELS
from caseops_api.services.matter_document_removal import (
    CITING_FOREIGN_KEYS,
    CITING_ID_REFERENCES,
)
from tests.test_auth_company import auth_headers, bootstrap_company
from tests.test_ethical_walls import _create_matter

SRC = Path(__file__).resolve().parents[1] / "src" / "caseops_api"


def _foreign_keys_to_documents() -> dict[tuple[str, str], str]:
    found: dict[tuple[str, str], str] = {}
    for table in Base.metadata.sorted_tables:
        for constraint in table.foreign_key_constraints:
            for element in constraint.elements:
                if element.target_fullname == "matter_attachments.id":
                    found[(table.name, element.parent.name)] = (
                        constraint.ondelete or "NO ACTION"
                    ).upper()
    return found


def test_every_foreign_key_to_a_matter_document_is_owned_or_reported() -> None:
    keys = _foreign_keys_to_documents()
    owned = {
        (model.__table__.name, column) for model, column in OWNED_DERIVED_MODELS.items()
    }
    cascade = {key for key, ondelete in keys.items() if ondelete == "CASCADE"}
    others = {key for key, ondelete in keys.items() if ondelete != "CASCADE"}
    # A CASCADE child is content of one document: it must be hidden with it.
    assert cascade == owned, sorted(cascade ^ owned)
    # Any other key is a record that cites the document: the preview lists it.
    assert others == set(CITING_FOREIGN_KEYS), sorted(others ^ set(CITING_FOREIGN_KEYS))
    assert all(ondelete == "SET NULL" for key, ondelete in keys.items() if key in others)


# Columns named like a document id that do not reference matter documents.
_OTHER_ATTACHMENT_COLUMNS = {
    ("contract_attachments", "parent_attachment_id"): "contract attachments",
    ("contract_attachment_chunks", "attachment_id"): "contract attachments",
    ("contract_legal_references", "evidence_attachment_id"): "contract attachments",
    ("contract_term_suggestions", "source_attachment_id"): "contract attachments",
}


def test_every_document_id_column_without_a_foreign_key_is_reviewed() -> None:
    unreviewed = []
    for table in Base.metadata.sorted_tables:
        for column in table.columns:
            if "attachment_id" not in column.name or column.foreign_keys:
                continue
            key = (table.name, column.name)
            if key not in CITING_ID_REFERENCES and key not in _OTHER_ATTACHMENT_COLUMNS:
                unreviewed.append(key)
    assert not unreviewed, unreviewed
    for key in _OTHER_ATTACHMENT_COLUMNS:
        column = Base.metadata.tables[key[0]].c[key[1]]
        assert {fk.target_fullname for fk in column.foreign_keys} <= {"contract_attachments.id"}


def _python_sources() -> list[Path]:
    return sorted(path for path in SRC.rglob("*.py") if "__pycache__" not in path.parts)


# Files that may read deleted documents, and why.
_REVIEWED_OPT_OUTS = {
    "db/matter_document_visibility.py": "defines the opt-out",
    "services/matter_document_removal.py": (
        "the deletion itself: idempotent retry, removed-source flags, stopping processing"
    ),
    "services/storage_governance.py": (
        "the firm's used bytes include retained deleted files, which still occupy storage"
    ),
    "services/saas_billing.py": (
        "billing storage usage counts retained deleted files, matching the upload quota"
    ),
    "services/document_jobs.py": (
        "a queued job whose document was deleted reads only removed_at to record why it stops"
    ),
}


def test_every_opt_out_of_the_removal_criteria_is_reviewed() -> None:
    users = set()
    for path in _python_sources():
        text = path.read_text(encoding="utf-8")
        if re.search(r"include_removed_matter_documents|INCLUDE_REMOVED_MATTER_DOCUMENTS", text):
            users.add(path.relative_to(SRC).as_posix())
    assert users == set(_REVIEWED_OPT_OUTS), sorted(users ^ set(_REVIEWED_OPT_OUTS))


# Raw SQL bypasses the ORM criteria. Each file naming the document table or a
# table of content a document owns is reviewed.
_DOCUMENT_TABLES = re.compile(
    r"\b(matter_attachments|matter_attachment_chunks|matter_attachment_renditions|"
    r"matter_attachment_annotations|affidavit_intelligence_runs|affidavit_statements|"
    r"affidavit_questions)\b"
)
_REVIEWED_RAW_TABLE_NAMES = {
    "db/document_rendition_models.py": "foreign key declaration",
    "db/outside_counsel_workflow_models.py": "foreign key declaration",
    "db/models/ai_assistant.py": "foreign key declaration",
    "db/models/comms_integrations.py": "foreign key declarations",
    "db/models/matters_litigation.py": "table and foreign key declarations",
    "db/matter_document_visibility.py": "documentation",
    "governance/generated_data_class_projection.py": "governance table inventory",
    "scripts/check_database_indexes.py": (
        "pg_indexes catalog health check only; reads system catalog metadata, never row data"
    ),
    "scripts/cleanup_qa_bot_data.py": (
        "fail-closed hard-delete cleanup restricted to allowlisted QA bot workspaces "
        "(caseops-qa, caseops-ip-qa); reaches active and soft-deleted documents for purge"
    ),
    "scripts/cleanup_test_legal_synthetic_data.py": (
        "fail-closed synthetic E2E leftover purge restricted to test-legal; removes "
        "attachments owned exclusively by disposed synthetic E2E matters while preserving "
        "all pinned fixtures and real workspace records"
    ),
    "services/corpus_ingest.py": "pgvector write to one chunk by id; it reads nothing",
    "services/purge_propagation.py": (
        "tenant purge inventory: it must reach deleted documents too"
    ),
    "services/matter_document_removal.py": "dependency inventory keys",
    "services/outside_counsel_tasks.py": "documentation",
    "services/private_retrieval_jobs.py": (
        "pgvector read by ORM-filtered active chunk ids (MatterAttachment.removed_at.is_(None))"
    ),
}


def test_raw_sql_naming_matter_document_tables_is_reviewed() -> None:
    users = set()
    for path in _python_sources():
        tree = ast.parse(path.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if (
                isinstance(node, ast.Constant)
                and isinstance(node.value, str)
                and _DOCUMENT_TABLES.search(node.value)
            ):
                users.add(path.relative_to(SRC).as_posix())
                break
    assert users == set(_REVIEWED_RAW_TABLE_NAMES), sorted(users ^ set(_REVIEWED_RAW_TABLE_NAMES))


# --------------------------------------------------------------- route crawl

# GET routes that may name a deleted document, and why.
_HISTORY_ROUTES = {
    # The audit trail must name what was deleted and by whom.
    "/api/matters/{matter_id}/audit-events",
    "/api/matters/{matter_id}/audit-events/export",
    "/api/admin/audit/export",
    # Enterprise SIEM audit-event stream preview exports the immutable audit trail.
    "/api/enterprise-security/siem/preview",
}
# Routes taking a document id that answer for a deleted one, and why.
_DELETED_DOCUMENT_ROUTES = {
    # Tells a member who may delete documents that the deletion already happened.
    "/api/matters/{matter_id}/attachments/{attachment_id}/deletion-preview",
}


def _upload(client, headers, matter_id, name, body, **form):
    response = client.post(
        f"/api/matters/{matter_id}/attachments",
        headers=headers,
        files={"file": (name, body.encode("utf-8"), "text/plain")},
        data=form,
    )
    assert response.status_code == 200, response.text
    return str(response.json()["id"])


def _get_routes(client: TestClient) -> list[APIRoute]:
    return [
        route
        for route in client.app.routes
        if isinstance(route, APIRoute) and "GET" in route.methods
    ]


def _required_query(route: APIRoute) -> bool:
    return any(param.field_info.is_required() for param in route.dependant.query_params)


def _crawl(client: TestClient, headers, matter_id: str) -> dict[str, str]:
    bodies: dict[str, str] = {}
    for route in _get_routes(client):
        params = set(re.findall(r"\{(\w+)\}", route.path))
        if _required_query(route) or route.path in _HISTORY_ROUTES:
            continue
        if params == {"matter_id"}:
            url = route.path.replace("{matter_id}", matter_id)
        elif not params and route.path.startswith("/api/") and "callback" not in route.path:
            url = route.path
        else:
            continue
        response = client.get(url, headers=headers)
        if response.status_code == 200:
            bodies[route.path] = response.text
    return bodies


def test_no_read_route_returns_a_deleted_document(client: TestClient) -> None:
    boot = bootstrap_company(client)
    headers = auth_headers(str(boot["access_token"]))
    matter_id = _create_matter(client, str(boot["access_token"]), "CRAWL-1")
    token = f"zqx{uuid4().hex}"
    kept = _upload(client, headers, matter_id, "kept-pleading.txt", "Kept pleading text. " * 30)
    plain = _upload(
        client, headers, matter_id, "wrong-upload.txt", f"Wrongly uploaded {token}. " * 30
    )
    notice = _upload(
        client, headers, matter_id, "wrong-notice.txt", f"Wrong notice {token}. " * 30,
        document_type="notice",
        notice_type="Legal notice",
        notice_direction="received",
        notice_received_on="2026-11-30",
        notice_subject="Recovery notice",
    )
    deleted = {plain, notice}

    before = _crawl(client, headers, matter_id)
    # Positive control: the crawl sees both documents before deletion.
    seen = {path for path, body in before.items() if plain in body or notice in body}
    assert "/api/matters/{matter_id}/workspace" in seen
    assert "/api/notices/" in seen
    # Document Q&A (a POST) reads the uploaded text: it cites the document
    # before deletion and never after.
    question = {"question": f"What does the document say about {token}?", "limit": 5}
    qa_before = client.post(f"/api/ai/matters/{matter_id}/file-qa", headers=headers, json=question)
    assert qa_before.status_code == 200, qa_before.text
    assert plain in {source["attachment_id"] for source in qa_before.json()["sources"]}

    for document_id in deleted:
        preview = client.get(
            f"/api/matters/{matter_id}/attachments/{document_id}/deletion-preview",
            headers=headers,
        ).json()
        if document_id == plain:
            # The Q&A answer above cites it; the preview says it will be withheld.
            assert "document_qa_answer" in {row["kind"] for row in preview["informational"]}
        response = client.request(
            "DELETE",
            f"/api/matters/{matter_id}/attachments/{document_id}",
            headers=headers,
            json={
                "reason": "Uploaded to the wrong matter",
                "expected_dependency_fingerprint": preview["dependency_fingerprint"],
            },
        )
        assert response.status_code == 200, response.text

    after = _crawl(client, headers, matter_id)
    assert len(after) >= 60, sorted(after)
    leaks = {
        path
        for path, body in after.items()
        if token in body or any(document_id in body for document_id in deleted)
    }
    assert not leaks, sorted(leaks)
    assert kept in after["/api/matters/{matter_id}/workspace"]
    qa_after = client.post(f"/api/ai/matters/{matter_id}/file-qa", headers=headers, json=question)
    assert qa_after.status_code == 200, qa_after.text
    assert not deleted & {source["attachment_id"] for source in qa_after.json()["sources"]}
    assert not any(token in source["snippet"] for source in qa_after.json()["sources"])

    refused = {}
    for route in _get_routes(client):
        params = set(re.findall(r"\{(\w+)\}", route.path))
        if params != {"matter_id", "attachment_id"} or route.path in _DELETED_DOCUMENT_ROUTES:
            continue
        url = route.path.replace("{matter_id}", matter_id).replace("{attachment_id}", plain)
        refused[route.path] = client.get(url, headers=headers).status_code
    assert refused and all(code == 404 for code in refused.values()), refused
    zip_response = client.get(
        f"/api/matters/{matter_id}/attachments/bulk-download",
        headers=headers,
        params={"attachment_ids": [plain, kept]},
    )
    assert zip_response.status_code in {400, 404}, zip_response.status_code
