"""Every ORM read shape hides a removed matter document (US-075, FT-132).

Deleting a matter document is a retained removal. ``db/matter_document_visibility``
adds the removal criteria to every ORM SELECT; these tests drive each query
shape the services use (entity, column, count, join, subquery, union, alias,
eager and lazy relationship loads, identity get) and the derived content a
document owns (chunks, renditions, annotations, affidavit analysis).
"""

from __future__ import annotations

from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, func, select, union_all, update
from sqlalchemy.orm import Session, aliased, selectinload

from caseops_api.db.document_rendition_models import MatterAttachmentRendition
from caseops_api.db.matter_document_visibility import (
    INCLUDE_REMOVED_MATTER_DOCUMENTS,
    _hide_removed_matter_documents,
)
from caseops_api.db.models import (
    AffidavitIntelligenceRun,
    Matter,
    MatterAttachment,
    MatterAttachmentAnnotation,
    MatterAttachmentChunk,
)
from caseops_api.db.session import get_session_factory
from tests.test_auth_company import auth_headers, bootstrap_company
from tests.test_ethical_walls import _create_matter


def _upload(client: TestClient, token: str, matter_id: str, name: str, body: str) -> str:
    response = client.post(
        f"/api/matters/{matter_id}/attachments",
        headers=auth_headers(token),
        files={"file": (name, body.encode("utf-8"), "text/plain")},
    )
    assert response.status_code == 200, response.text
    return str(response.json()["id"])


@pytest.fixture
def two_documents(client: TestClient) -> dict[str, str]:
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    matter_id = _create_matter(client, token, "VIS-1")
    kept = _upload(client, token, matter_id, "kept-order.txt", "Kept order text. " * 40)
    removed = _upload(client, token, matter_id, "removed-order.txt", "Removed order text. " * 40)
    with get_session_factory()() as session:
        # Both documents were indexed by the upload's background task.
        assert session.scalar(
            select(func.count()).select_from(MatterAttachmentChunk).where(
                MatterAttachmentChunk.attachment_id == removed
            )
        )
        session.add(
            MatterAttachmentAnnotation(
                company_id=str(boot["company"]["id"]),
                matter_id=matter_id,
                matter_attachment_id=removed,
                created_by_membership_id=str(boot["membership"]["id"]),
                kind="note",
                page=1,
                body="Annotation on the removed document",
            )
        )
        session.add(
            MatterAttachmentRendition(
                company_id=str(boot["company"]["id"]),
                matter_id=matter_id,
                attachment_id=removed,
                kind="ocr",
                version=1,
                source_language="hi",
                source_sha256="0" * 64,
            )
        )
        session.add(
            AffidavitIntelligenceRun(
                company_id=str(boot["company"]["id"]),
                matter_id=matter_id,
                attachment_id=removed,
                parser_version="test-1",
                source_hash="0" * 64,
                disclaimer="Review before use.",
            )
        )
        session.execute(
            update(MatterAttachment)
            .where(MatterAttachment.id == removed)
            .values(removed_at=datetime.now(UTC), removal_reason="Uploaded to the wrong matter")
        )
        session.commit()
    return {"matter_id": matter_id, "kept": kept, "removed": removed, "token": token}


def _ids(rows) -> set[str]:
    return {str(row) for row in rows}


def test_every_orm_query_shape_hides_the_removed_document(two_documents) -> None:
    kept, removed, matter_id = (
        two_documents["kept"], two_documents["removed"], two_documents["matter_id"]
    )
    with get_session_factory()() as session:
        assert _ids(session.scalars(select(MatterAttachment.id))) == {kept}
        assert {row.id for row in session.scalars(select(MatterAttachment))} == {kept}
        assert session.scalar(select(func.count(MatterAttachment.id))) == 1
        assert session.scalar(select(func.count()).select_from(MatterAttachment)) == 1
        joined = session.scalars(
            select(MatterAttachmentChunk.attachment_id)
            .join(MatterAttachment, MatterAttachment.id == MatterAttachmentChunk.attachment_id)
            .distinct()
        )
        assert _ids(joined) == {kept}
        in_subquery = session.scalars(
            select(Matter.id).where(
                Matter.id.in_(
                    select(MatterAttachment.matter_id).where(MatterAttachment.id == removed)
                )
            )
        )
        assert _ids(in_subquery) == set()
        compound = session.execute(
            union_all(
                select(MatterAttachment.id).where(MatterAttachment.id == kept),
                select(MatterAttachment.id).where(MatterAttachment.id == removed),
            )
        ).scalars()
        assert _ids(compound) == {kept}
        alias = aliased(MatterAttachment)
        assert _ids(session.scalars(select(alias.id))) == {kept}
        assert session.get(MatterAttachment, removed) is None

        eager = session.scalars(
            select(Matter).options(selectinload(Matter.attachments)).where(Matter.id == matter_id)
        ).one()
        assert [row.id for row in eager.attachments] == [kept]

    with get_session_factory()() as session:
        lazy = session.get(Matter, matter_id)
        assert [row.id for row in lazy.attachments] == [kept]


def test_derived_content_owned_by_a_removed_document_is_hidden(two_documents) -> None:
    kept = two_documents["kept"]
    with get_session_factory()() as session:
        assert _ids(session.scalars(select(MatterAttachmentChunk.attachment_id).distinct())) == {
            kept
        }
        owned = (MatterAttachmentAnnotation, MatterAttachmentRendition, AffidavitIntelligenceRun)
        for model in owned:
            assert session.scalar(select(func.count()).select_from(model)) == 0, model
            # Not vacuous: the rows exist and the opt-out reads them.
            assert session.scalar(
                select(func.count())
                .select_from(model)
                .execution_options(**{INCLUDE_REMOVED_MATTER_DOCUMENTS: True})
            ) == 1, model


def test_opt_out_reads_removed_rows_and_their_relationships(two_documents) -> None:
    removed = two_documents["removed"]
    with get_session_factory()() as session:
        row = session.scalars(
            select(MatterAttachment)
            .where(MatterAttachment.id == removed)
            .execution_options(**{INCLUDE_REMOVED_MATTER_DOCUMENTS: True})
        ).one()
        assert row.removal_reason == "Uploaded to the wrong matter"
        # Its owned chunks load through the relationship of the opted-out read.
        assert row.chunks
        session.refresh(row)
        assert row.removed_at is not None


def test_without_the_hook_the_removed_document_leaks(two_documents) -> None:
    # The criteria is what hides the row: the same read without it returns
    # both documents, so the assertions above are not vacuous.
    event.remove(Session, "do_orm_execute", _hide_removed_matter_documents)
    try:
        with get_session_factory()() as session:
            assert _ids(session.scalars(select(MatterAttachment.id))) == {
                two_documents["kept"], two_documents["removed"]
            }
    finally:
        event.listen(Session, "do_orm_execute", _hide_removed_matter_documents)


def test_billing_and_quota_count_the_same_retained_bytes(two_documents) -> None:
    """A deleted document is retained, so it still occupies storage.

    Independent review 2026-12-03: the upload quota counted retained files while
    the billing page did not, so billing showed free space that uploads refused.
    """
    from caseops_api.db.models import Matter
    from caseops_api.services.saas_billing import _storage_used_bytes
    from caseops_api.services.storage_governance import _used_bytes

    with get_session_factory()() as session:
        company_id = session.get(Matter, two_documents["matter_id"]).company_id
        both = session.scalar(
            select(func.sum(MatterAttachment.size_bytes))
            .where(MatterAttachment.matter_id == two_documents["matter_id"])
            .execution_options(include_removed_matter_documents=True)
        )
        assert _storage_used_bytes(session, company_id) == both
        assert _used_bytes(session, company_id=company_id) >= both


def test_citing_rows_read_removed_documents_once_per_matter(two_documents) -> None:
    """Independent review 2026-12-03: every court order, compliance row and
    drafting field ran its own query to ask whether its source was removed."""
    from types import SimpleNamespace

    from caseops_api.services import matter_document_removal as removal

    with get_session_factory()() as session:
        statements: list[str] = []

        def count(conn, cursor, statement, *args):
            if "matter_attachments" in statement:
                statements.append(statement)

        engine = session.get_bind()
        event.listen(engine, "before_cursor_execute", count)
        try:
            original = removal.object_session
            removal.object_session = lambda row: session  # type: ignore[assignment]
            try:
                flags = [
                    removal.matter_document_was_removed(
                        SimpleNamespace(matter_id=two_documents["matter_id"]),
                        two_documents["removed"] if index % 2 else two_documents["kept"],
                    )
                    for index in range(25)
                ]
            finally:
                removal.object_session = original
        finally:
            event.remove(engine, "before_cursor_execute", count)
        assert flags == [bool(index % 2) for index in range(25)]
        assert len(statements) == 1, statements
