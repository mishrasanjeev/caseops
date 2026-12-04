"""Hide removed matter documents from every ORM read.

Deleting a matter document (US-075, Aishwarya 2026-12-03) is a retained
removal: the ``matter_attachments`` row, its stored bytes and its derived
records stay for retention and audit. A removed document must still disappear
from every list, count, search, retrieval, document Q&A, OCR/translation,
bundle, portal and export read. More than a hundred queries in some thirty
services read ``MatterAttachment``; instead of each one remembering a filter,
every ORM SELECT in every session receives the criteria below:

* ``MatterAttachment``: ``removed_at IS NULL``;
* each table that owns derived content of one document (a ``CASCADE`` foreign
  key to ``matter_attachments.id``: search chunks, OCR/translation renditions,
  annotations and affidavit analysis): its document is not removed.

Records that only cite a document (``SET NULL`` foreign keys and id
references: court orders, compliance items, mock hearing questions, drafting
fields, mail and Drive import candidates, notice reply chains) stay visible
and read the document as removed. ``services/matter_document_removal.py``
lists them in the deletion preview.

A caller that must read removed rows (the removal itself, governance
disposition and storage accounting) opts out per statement with
``.execution_options(include_removed_matter_documents=True)``. Every opt-out
is reviewed by ``tests/test_matter_document_removal_inventory_20261203.py``.
Raw SQL that names ``matter_attachments`` bypasses this hook and is reviewed
by the same test.
"""

from __future__ import annotations

from sqlalchemy import event, exists
from sqlalchemy.orm import ORMExecuteState, Session, with_loader_criteria

from caseops_api.db.document_rendition_models import MatterAttachmentRendition
from caseops_api.db.models import (
    AffidavitIntelligenceRun,
    AffidavitQuestion,
    AffidavitStatement,
    MatterAttachment,
    MatterAttachmentAnnotation,
    MatterAttachmentChunk,
)

INCLUDE_REMOVED_MATTER_DOCUMENTS = "include_removed_matter_documents"

# An alias of the Core table, not the mapped class: the criteria below must not
# filter the subquery that finds removed documents, and a statement that also
# selects from matter_attachments must not auto-correlate it away.
_REMOVED = MatterAttachment.__table__.alias("removed_matter_document")


def _document_not_removed(document_id_column):
    return ~exists().where(
        _REMOVED.c.id == document_id_column,
        _REMOVED.c.removed_at.is_not(None),
    )


# Owned derived content: model -> the column naming its document. The
# inventory test asserts this equals every CASCADE foreign key to
# matter_attachments.id, so a new derived table cannot ship unfiltered.
OWNED_DERIVED_MODELS: dict[type, str] = {
    MatterAttachmentChunk: "attachment_id",
    MatterAttachmentRendition: "attachment_id",
    MatterAttachmentAnnotation: "matter_attachment_id",
    AffidavitIntelligenceRun: "attachment_id",
    AffidavitStatement: "attachment_id",
    AffidavitQuestion: "attachment_id",
}


_CRITERIA = (
    with_loader_criteria(
        MatterAttachment,
        lambda cls: cls.removed_at.is_(None),
        include_aliases=True,
    ),
    with_loader_criteria(
        MatterAttachmentChunk,
        lambda cls: _document_not_removed(cls.attachment_id),
        include_aliases=True,
    ),
    with_loader_criteria(
        MatterAttachmentRendition,
        lambda cls: _document_not_removed(cls.attachment_id),
        include_aliases=True,
    ),
    with_loader_criteria(
        MatterAttachmentAnnotation,
        lambda cls: _document_not_removed(cls.matter_attachment_id),
        include_aliases=True,
    ),
    with_loader_criteria(
        AffidavitIntelligenceRun,
        lambda cls: _document_not_removed(cls.attachment_id),
        include_aliases=True,
    ),
    with_loader_criteria(
        AffidavitStatement,
        lambda cls: _document_not_removed(cls.attachment_id),
        include_aliases=True,
    ),
    with_loader_criteria(
        AffidavitQuestion,
        lambda cls: _document_not_removed(cls.attachment_id),
        include_aliases=True,
    ),
)


@event.listens_for(Session, "do_orm_execute")
def _hide_removed_matter_documents(execute_state: ORMExecuteState) -> None:
    if (
        not execute_state.is_select
        # Refreshing an object already loaded (or expired) must not turn a
        # removed document into ObjectDeletedError.
        or execute_state.is_column_load
        # Relationship loads inherit the criteria from the statement that
        # loaded their parent (propagate_to_loaders), so a parent read with
        # the opt-out sees its removed children.
        or execute_state.is_relationship_load
        or execute_state.execution_options.get(INCLUDE_REMOVED_MATTER_DOCUMENTS, False)
    ):
        return
    execute_state.statement = execute_state.statement.options(*_CRITERIA)


__all__ = ["INCLUDE_REMOVED_MATTER_DOCUMENTS", "OWNED_DERIVED_MODELS"]
