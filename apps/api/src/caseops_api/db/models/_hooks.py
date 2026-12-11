"""Metadata listeners, FK support-index registration, and document-visibility hooks."""

from __future__ import annotations

from sqlalchemy import event

from caseops_api.db import (
    deferred_finalize_v2,
    deferred_trigger_narrowing_v2,
    matter_readthrough_page_schema_v1,
    task_queue_page_schema_v1,
    task_queue_trigger_narrowing_v2,
)
from caseops_api.db import document_rendition_models as _rendition_models
from caseops_api.db import matter_document_visibility as _document_visibility
from caseops_api.db.base import Base
from caseops_api.db.index_coverage import ensure_foreign_key_indexes
from caseops_api.db.models.matters_litigation import (
    AffidavitIntelligenceRun,
    AffidavitQuestion,
    AffidavitStatement,
    MatterAttachment,
    MatterAttachmentAnnotation,
    MatterAttachmentChunk,
)


def install_model_hooks() -> None:
    """Register post-create DDL triggers, FK support indexes, and ORM visibility criteria."""
    event.listen(Base.metadata, "after_create", task_queue_page_schema_v1.install_model_schema)
    event.listen(
        Base.metadata, "after_create", matter_readthrough_page_schema_v1.install_model_schema
    )
    event.listen(Base.metadata, "after_create", deferred_finalize_v2.install_model_schema)
    event.listen(
        Base.metadata, "after_create", deferred_trigger_narrowing_v2.install_model_schema
    )
    event.listen(
        Base.metadata, "after_create", task_queue_trigger_narrowing_v2.install_model_schema
    )
    ensure_foreign_key_indexes(Base.metadata)
    _document_visibility.install_matter_document_visibility(
        matter_attachment_model=MatterAttachment,
        owned_derived_models={
            MatterAttachmentChunk: "attachment_id",
            _rendition_models.MatterAttachmentRendition: "attachment_id",
            MatterAttachmentAnnotation: "matter_attachment_id",
            AffidavitIntelligenceRun: "attachment_id",
            AffidavitStatement: "attachment_id",
            AffidavitQuestion: "attachment_id",
        },
    )


__all__ = ["install_model_hooks"]
