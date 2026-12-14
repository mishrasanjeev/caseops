"""Deleting a matter document (US-075, FT-132..FT-136, SEC-035)."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator

MatterDocumentDependencyKind = Literal[
    # Blocking: deleting now would break a live workflow.
    "matter_closed",
    "notice_reply",
    "notice_reply_deadline",
    # Informational: hidden with the document (owned derived content).
    "ocr_translation",
    "annotation",
    "affidavit_analysis",
    "processing",
    # Informational: records that cite the document keep their own data.
    "notice_register",
    "notice_chain",
    "hearing_evidence",
    "linked_court_order",
    "court_order_source",
    "compliance_item",
    "compliance_run",
    "mock_hearing_question",
    "drafting_field",
    "email_import",
    "imported_email",
    "drive_import",
    "ip_evidence_candidate",
    "saved_answer",
    "document_qa_answer",
    "portal_submission",
    "outside_counsel_reference",
    "outside_counsel_submission",
]


class MatterDocumentDependency(BaseModel):
    kind: MatterDocumentDependencyKind
    blocking: bool
    # What the related record is, in product words ("Reply: reply.pdf").
    label: str
    # For a blocker, how to resolve it; otherwise what deleting does to it.
    detail: str
    record_id: str | None = None
    count: int = Field(default=1, ge=1)
    href: str | None = None


class MatterDocumentDeletionPreview(BaseModel):
    matter_id: str
    attachment_id: str
    filename: str
    already_deleted: bool
    deletable: bool
    blocking: list[MatterDocumentDependency]
    informational: list[MatterDocumentDependency]
    # Concurrency token: the delete request must echo it, so a document whose
    # dependencies changed after the dialog opened is refused (409) instead of
    # being deleted with consequences the user never saw.
    dependency_fingerprint: str
    retention_note: str


class MatterDocumentDeleteRequest(BaseModel):
    reason: str = Field(min_length=3, max_length=1000)
    expected_dependency_fingerprint: str = Field(min_length=64, max_length=64)

    @field_validator("reason")
    @classmethod
    def _meaningful_reason(cls, value: str) -> str:
        cleaned = " ".join(value.split())
        if len(cleaned) < 3:
            raise ValueError("Give a reason of at least 3 characters.")
        return cleaned


class MatterDocumentDeletionResult(BaseModel):
    matter_id: str
    attachment_id: str
    filename: str
    deleted_at: datetime
    deleted_by_membership_id: str | None
    reason: str
    # True when the document had already been deleted (a retried request).
    already_deleted: bool
    retention_note: str


__all__ = [
    "MatterDocumentDeleteRequest",
    "MatterDocumentDeletionPreview",
    "MatterDocumentDeletionResult",
    "MatterDocumentDependency",
    "MatterDocumentDependencyKind",
]
