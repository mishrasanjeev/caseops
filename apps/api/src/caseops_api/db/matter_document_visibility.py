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

INCLUDE_REMOVED_MATTER_DOCUMENTS = "include_removed_matter_documents"

# Owned derived content: model -> the column naming its document. The
# inventory test asserts this equals every CASCADE foreign key to
# matter_attachments.id, so a new derived table cannot ship unfiltered.
OWNED_DERIVED_MODELS: dict[type, str] = {}
_REMOVED = None
_CRITERIA: tuple = ()


def _document_not_removed(document_id_column):
    assert _REMOVED is not None
    return ~exists().where(
        _REMOVED.c.id == document_id_column,
        _REMOVED.c.removed_at.is_not(None),
    )


def _derived_model_criteria(model: type, column_name: str):
    if column_name == "attachment_id":
        return with_loader_criteria(
            model,
            lambda cls: _document_not_removed(cls.attachment_id),
            include_aliases=True,
        )
    if column_name == "matter_attachment_id":
        return with_loader_criteria(
            model,
            lambda cls: _document_not_removed(cls.matter_attachment_id),
            include_aliases=True,
        )
    raise ValueError(f"Unsupported derived document column: {column_name}")


def install_matter_document_visibility(
    *,
    matter_attachment_model: type,
    owned_derived_models: dict[type, str],
) -> None:
    """Bind the ORM select criteria once ``db/models.py`` finishes defining the mappers."""

    global _CRITERIA, _REMOVED
    # An alias of the Core table, not the mapped class: the criteria below must
    # not filter the subquery that finds removed documents, and a statement that
    # also selects from matter_attachments must not auto-correlate it away.
    _REMOVED = matter_attachment_model.__table__.alias("removed_matter_document")
    OWNED_DERIVED_MODELS.clear()
    OWNED_DERIVED_MODELS.update(owned_derived_models)
    _CRITERIA = (
        with_loader_criteria(
            matter_attachment_model,
            lambda cls: cls.removed_at.is_(None),
            include_aliases=True,
        ),
        *(
            _derived_model_criteria(model, column_name)
            for model, column_name in OWNED_DERIVED_MODELS.items()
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


__all__ = [
    "INCLUDE_REMOVED_MATTER_DOCUMENTS",
    "OWNED_DERIVED_MODELS",
    "install_matter_document_visibility",
]
