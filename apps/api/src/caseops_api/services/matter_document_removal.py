"""Delete a matter document: preview its dependencies, then retain and hide it.

Aishwarya 2026-12-03 (US-075, FT-132..FT-136, SEC-035). Only a member holding
``documents:delete`` (owner and admin by default; any other employee only
through a custom role that includes it) who can open the matter (ethical
walls apply) may delete a document, with a reason, after reviewing its
dependencies.

Deleting is a retained removal, never a hard delete: the row, the stored file
and every derived record stay for retention, audit and legal hold.
``db/matter_document_visibility.py`` hides the document from every ORM read,
together with the content it owns (search passages, OCR and translation
versions, annotations, affidavit analysis). Records that only cite the
document (court orders, compliance items, mock hearing questions, drafting
fields, imports, IP evidence candidates, saved answers) are never changed or
deleted; they keep their own data and read the source as removed.

Deletion is refused (409, with the current list) while a live workflow still
depends on the document:

* a reply or supporting document is filed under this notice, because the
  reply would be left in the register without the notice it answers;
* a reply deadline created from this notice is still open or missed, because
  it would remain on the calendar for a notice nobody can open. Marking the
  reply as sent or not required on the notice closes it;
* the matter is closed (disposed or inactive), like every other document edit.

Processing still running is not a blocker: a document can be stuck in
processing indefinitely (no production worker drains a lost job), so blocking
on it would leave a wrong upload undeletable. Queued processing and OCR or
translation runs are stopped instead, so no further provider work is spent.
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Iterable
from datetime import UTC, datetime

from fastapi import HTTPException, status
from sqlalchemy import String, cast, func, select
from sqlalchemy.orm import Session, object_session

from caseops_api.db.document_rendition_models import (
    ACTIVE_RENDITION_STATUSES,
    MatterAttachmentRendition,
    RenditionStatus,
)
from caseops_api.db.matter_document_visibility import INCLUDE_REMOVED_MATTER_DOCUMENTS
from caseops_api.db.models import (
    AffidavitIntelligenceRun,
    Communication,
    DocumentProcessingJob,
    DocumentProcessingJobStatus,
    DocumentProcessingTargetType,
    DraftingDataExtractionField,
    DriveFileCandidate,
    IpEvidenceCandidate,
    MailboxAttachmentCandidate,
    Matter,
    MatterActivity,
    MatterAttachment,
    MatterAttachmentAnnotation,
    MatterComplianceExtractionRun,
    MatterComplianceItem,
    MatterCourtOrder,
    MatterDeadline,
    MatterDeadlineStatus,
    MatterFileQAEntry,
    MatterHearing,
    MockHearingQuestion,
    OutsideCounselTaskFile,
    OutsideCounselTaskReferenceDoc,
    PrivateSavedOutputAccess,
    TrackedCaseBulkImportItem,
)
from caseops_api.schemas.matter_document_removal import (
    MatterDocumentDeleteRequest,
    MatterDocumentDeletionPreview,
    MatterDocumentDeletionResult,
    MatterDocumentDependency,
)
from caseops_api.services.assignment_memberships import (
    lock_company_memberships_for_assignment,
    require_locked_membership_capability,
)
from caseops_api.services.audit import record_from_context
from caseops_api.services.capabilities import membership_has_capability
from caseops_api.services.display_dates import format_display_date
from caseops_api.services.matter_access import assert_access
from caseops_api.services.matter_operational_guard import matter_is_operational
from caseops_api.services.matter_write_fence import lock_matter_private_authority
from caseops_api.services.session_context import SessionContext

DELETE_CAPABILITY = "documents:delete"

# Every SET NULL foreign key to matter_attachments.id (a record that cites a
# document) and the dependency kind the preview reports it as. CASCADE keys
# are owned content (db/matter_document_visibility.OWNED_DERIVED_MODELS).
# tests/test_matter_document_removal_inventory_20261203.py fails when a new
# foreign key is in neither list.
CITING_FOREIGN_KEYS: dict[tuple[str, str], str] = {
    ("matter_court_orders", "order_attachment_id"): "court_order_source",
    ("matter_compliance_items", "attachment_id"): "compliance_item",
    ("matter_compliance_extraction_runs", "attachment_id"): "compliance_run",
    ("mock_hearing_questions", "source_attachment_id"): "mock_hearing_question",
    ("drafting_data_extraction_fields", "source_attachment_id"): "drafting_field",
    ("mailbox_attachment_candidates", "imported_attachment_id"): "email_import",
    ("drive_file_candidates", "imported_attachment_id"): "drive_import",
    ("outside_counsel_task_reference_docs", "matter_attachment_id"): "outside_counsel_reference",
    ("outside_counsel_task_files", "matter_attachment_id"): "outside_counsel_submission",
    ("tracked_case_bulk_import_items", "attachment_id"): "case_tracking_bulk_import",
}
# References by id without a foreign key, and how each is handled.
CITING_ID_REFERENCES: dict[tuple[str, str], str] = {
    ("matter_attachments", "notice_parent_attachment_id"): "notice_reply",
    ("matter_deadlines", "source_ref_id"): "notice_reply_deadline",
    ("communications", "metadata_json"): "imported_email",
    ("ip_evidence_candidates", "source_id"): "ip_evidence_candidate",
    ("private_saved_output_access", "source_id"): "saved_answer",
    ("matter_file_qa_entries", "sources_json"): "document_qa_answer",
    ("document_processing_jobs", "attachment_id"): "processing",
}
_INCLUDE_REMOVED = {INCLUDE_REMOVED_MATTER_DOCUMENTS: True}

RETENTION_NOTE = (
    "Deleting removes this document from the matter, search, Ask Workspace, document "
    "Q&A, OCR & Translate, bundles and the portal. Nothing is destroyed: the file and "
    "its history are retained for audit and legal hold, and linked records keep their "
    "own data and show the source document as removed."
)


def removed_matter_document_ids(session: Session, ids: Iterable[str | None]) -> set[str]:
    """Return which of ``ids`` name a deleted matter document.

    Records that cite a document use this to say "Source document removed"
    instead of linking to a document that no longer opens.
    """

    wanted = {value for value in ids if value}
    if not wanted:
        return set()
    return set(
        session.scalars(
            select(MatterAttachment.id)
            .where(MatterAttachment.id.in_(wanted), MatterAttachment.removed_at.is_not(None))
            .execution_options(**_INCLUDE_REMOVED)
        )
    )


_REMOVED_BY_MATTER = "caseops.removed_matter_documents_by_matter"


def matter_document_was_removed(row: object, document_id: str | None) -> bool:
    """True when ``row`` cites a matter document that was deleted.

    Serializers of citing records (court orders, compliance, mock hearing,
    drafting fields) report this so the page shows "Source document removed"
    instead of a link or action that can only fail. A matter's deleted
    documents are read once per session (they are few), not once per row;
    ``delete_matter_document`` clears the cache it invalidates.
    """

    if not document_id:
        return False
    session = object_session(row)
    if session is None:
        return False
    matter_id = getattr(row, "matter_id", None)
    if not matter_id:
        return bool(removed_matter_document_ids(session, [document_id]))
    cache: dict[str, set[str]] = session.info.setdefault(_REMOVED_BY_MATTER, {})
    removed = cache.get(matter_id)
    if removed is None:
        removed = set(
            session.scalars(
                select(MatterAttachment.id)
                .where(
                    MatterAttachment.matter_id == matter_id,
                    MatterAttachment.removed_at.is_not(None),
                )
                .execution_options(**_INCLUDE_REMOVED)
            )
        )
        cache[matter_id] = removed
    return document_id in removed


def _plural(count: int, singular: str, plural: str | None = None) -> str:
    return f"{count} {singular if count == 1 else (plural or singular + 's')}"


def _matter_href(matter_id: str, tab: str) -> str:
    return f"/app/matters/{matter_id}/{tab}"


def _count(session: Session, statement) -> int:
    return int(session.scalar(statement) or 0)


def _dependencies(
    session: Session, *, matter: Matter, attachment: MatterAttachment
) -> list[MatterDocumentDependency]:
    found: list[MatterDocumentDependency] = []
    document_id = attachment.id
    matter_id = matter.id

    if not matter_is_operational(matter):
        found.append(
            MatterDocumentDependency(
                kind="matter_closed",
                blocking=True,
                label="This matter is closed",
                detail="Documents of a closed matter cannot be deleted. Reopen the matter first.",
                record_id=matter_id,
                href=_matter_href(matter_id, ""),
            )
        )

    # --- blockers -----------------------------------------------------------
    replies = session.execute(
        select(
            MatterAttachment.id,
            MatterAttachment.original_filename,
            MatterAttachment.notice_document_role,
        )
        .where(
            MatterAttachment.matter_id == matter_id,
            MatterAttachment.notice_parent_attachment_id == document_id,
        )
        .order_by(MatterAttachment.created_at, MatterAttachment.id)
    ).all()
    for reply_id, filename, role in replies:
        found.append(
            MatterDocumentDependency(
                kind="notice_reply",
                blocking=True,
                label=f"{(role or 'reply').capitalize()} filed under this notice: {filename}",
                detail=(
                    "Delete or move this document first, so the notice register never shows "
                    "a reply without the notice it answers."
                ),
                record_id=reply_id,
                href=_matter_href(matter_id, "notices"),
            )
        )
    deadlines = session.execute(
        select(
            MatterDeadline.id, MatterDeadline.title, MatterDeadline.due_on, MatterDeadline.status
        )
        .where(
            MatterDeadline.matter_id == matter_id,
            MatterDeadline.source_ref_type == "matter_attachment",
            MatterDeadline.source_ref_id == document_id,
            MatterDeadline.status.in_(
                [MatterDeadlineStatus.OPEN.value, MatterDeadlineStatus.MISSED.value]
            ),
        )
        .order_by(MatterDeadline.due_on, MatterDeadline.id)
    ).all()
    for deadline_id, title, due_on, deadline_status in deadlines:
        found.append(
            MatterDocumentDependency(
                kind="notice_reply_deadline",
                blocking=True,
                label=f"{title} (due {format_display_date(due_on)}, {deadline_status})",
                detail=(
                    "Mark the reply as sent or not required on the notice first, so no "
                    "deadline stays on the calendar for a document nobody can open."
                ),
                record_id=deadline_id,
                href=_matter_href(matter_id, "notices"),
            )
        )

    # --- hidden with the document -------------------------------------------
    # Its search passages always go with it (the retention note says so);
    # only content a user made or can open is listed.
    renditions = session.execute(
        select(MatterAttachmentRendition.kind, MatterAttachmentRendition.status).where(
            MatterAttachmentRendition.attachment_id == document_id
        )
    ).all()
    if renditions:
        active = sum(1 for _, row_status in renditions if row_status in ACTIVE_RENDITION_STATUSES)
        found.append(
            MatterDocumentDependency(
                kind="ocr_translation",
                blocking=False,
                label=f"OCR & Translate ({_plural(len(renditions), 'version')})",
                detail=(
                    "Hidden with the document."
                    + (
                        f" {_plural(active, 'run')} still in progress will be stopped."
                        if active
                        else ""
                    )
                ),
                count=len(renditions),
                href=f"/app/matters/{matter_id}/documents/{document_id}/renditions",
            )
        )
    annotations = _count(
        session,
        select(func.count(MatterAttachmentAnnotation.id)).where(
            MatterAttachmentAnnotation.matter_attachment_id == document_id
        ),
    )
    if annotations:
        found.append(
            MatterDocumentDependency(
                kind="annotation",
                blocking=False,
                label=f"Annotations ({annotations})",
                detail="Hidden with the document.",
                count=annotations,
            )
        )
    affidavit_runs = _count(
        session,
        select(func.count(AffidavitIntelligenceRun.id)).where(
            AffidavitIntelligenceRun.attachment_id == document_id
        ),
    )
    if affidavit_runs:
        found.append(
            MatterDocumentDependency(
                kind="affidavit_analysis",
                blocking=False,
                label=f"Affidavit analysis ({_plural(affidavit_runs, 'run')})",
                detail="Hidden with the document, with its statements and questions.",
                count=affidavit_runs,
            )
        )
    queued_jobs = _count(
        session,
        select(func.count(DocumentProcessingJob.id)).where(
            DocumentProcessingJob.target_type == DocumentProcessingTargetType.MATTER_ATTACHMENT,
            DocumentProcessingJob.attachment_id == document_id,
            DocumentProcessingJob.status.in_(
                [
                    DocumentProcessingJobStatus.QUEUED.value,
                    DocumentProcessingJobStatus.PROCESSING.value,
                ]
            ),
        ),
    )
    if queued_jobs or attachment.processing_status == "pending":
        found.append(
            MatterDocumentDependency(
                kind="processing",
                blocking=False,
                label="Processing not finished",
                detail="Queued processing is stopped; nothing further is indexed.",
                count=max(queued_jobs, 1),
            )
        )

    # --- records that cite the document (never changed) ---------------------
    if attachment.document_type == "notice" and not attachment.notice_parent_attachment_id:
        found.append(
            MatterDocumentDependency(
                kind="notice_register",
                blocking=False,
                label="Notice in the Notices register",
                detail="Removed from the matter Notices tab and the company notice register.",
                record_id=document_id,
                href=_matter_href(matter_id, "notices"),
            )
        )
    if attachment.notice_parent_attachment_id:
        found.append(
            MatterDocumentDependency(
                kind="notice_chain",
                blocking=False,
                label="Filed under a notice",
                detail=(
                    "Removed from that notice's replies. The notice keeps its own reply "
                    "status; update it there if this reply was never sent."
                ),
                record_id=attachment.notice_parent_attachment_id,
                href=_matter_href(matter_id, "notices"),
            )
        )
    if attachment.hearing_id:
        hearing = session.get(MatterHearing, attachment.hearing_id)
        if hearing is not None:
            found.append(
                MatterDocumentDependency(
                    kind="hearing_evidence",
                    blocking=False,
                    label=f"Evidence for the hearing on {format_display_date(hearing.hearing_on)}",
                    detail=(
                        "No longer listed as evidence for that hearing; the hearing is "
                        "unchanged."
                    ),
                    record_id=hearing.id,
                    href=_matter_href(matter_id, "hearings"),
                )
            )
    if attachment.linked_court_order_id:
        order = session.get(MatterCourtOrder, attachment.linked_court_order_id)
        if order is not None:
            found.append(
                MatterDocumentDependency(
                    kind="linked_court_order",
                    blocking=False,
                    label=(
                        f"Linked to the order of {format_display_date(order.order_date)}: "
                        f"{order.title}"
                    ),
                    detail="The order is unchanged.",
                    record_id=order.id,
                    href=_matter_href(matter_id, "hearings"),
                )
            )
    for order_id, order_date, title in session.execute(
        select(MatterCourtOrder.id, MatterCourtOrder.order_date, MatterCourtOrder.title)
        .where(MatterCourtOrder.order_attachment_id == document_id)
        .order_by(MatterCourtOrder.order_date, MatterCourtOrder.id)
    ).all():
        found.append(
            MatterDocumentDependency(
                kind="court_order_source",
                blocking=False,
                label=(
                    f"Source document of the order of {format_display_date(order_date)}: {title}"
                ),
                detail="The order record stays; its document shows as removed.",
                record_id=order_id,
                href=_matter_href(matter_id, "hearings"),
            )
        )
    item_count = _count(
        session,
        select(func.count(MatterComplianceItem.id)).where(
            MatterComplianceItem.attachment_id == document_id
        ),
    )
    if item_count:
        found.append(
            MatterDocumentDependency(
                kind="compliance_item",
                blocking=False,
                label=f"Compliance items ({item_count})",
                detail="They stay with their status and due dates; their source shows as removed.",
                count=item_count,
                href=_matter_href(matter_id, "hearings"),
            )
        )
    run_count = _count(
        session,
        select(func.count(MatterComplianceExtractionRun.id)).where(
            MatterComplianceExtractionRun.attachment_id == document_id
        ),
    )
    if run_count:
        found.append(
            MatterDocumentDependency(
                kind="compliance_run",
                blocking=False,
                label=f"Compliance extraction history ({_plural(run_count, 'run')})",
                detail="Kept as history; it can no longer be re-run from this document.",
                count=run_count,
                href=_matter_href(matter_id, "hearings"),
            )
        )
    question_count = _count(
        session,
        select(func.count(MockHearingQuestion.id)).where(
            MockHearingQuestion.source_attachment_id == document_id
        ),
    )
    if question_count:
        found.append(
            MatterDocumentDependency(
                kind="mock_hearing_question",
                blocking=False,
                label=f"Mock hearing questions ({question_count})",
                detail="They stay; their source shows as removed.",
                count=question_count,
                href=_matter_href(matter_id, "hearings"),
            )
        )
    field_count = _count(
        session,
        select(func.count(DraftingDataExtractionField.id)).where(
            DraftingDataExtractionField.source_attachment_id == document_id
        ),
    )
    if field_count:
        found.append(
            MatterDocumentDependency(
                kind="drafting_field",
                blocking=False,
                label=f"Drafting data fields ({field_count})",
                detail="Their values stay available to drafts; their source shows as removed.",
                count=field_count,
                href=_matter_href(matter_id, "drafts"),
            )
        )
    mail_count = _count(
        session,
        select(func.count(MailboxAttachmentCandidate.id)).where(
            MailboxAttachmentCandidate.imported_attachment_id == document_id
        ),
    )
    if mail_count:
        found.append(
            MatterDocumentDependency(
                kind="email_import",
                blocking=False,
                label="Imported from a mailbox attachment",
                detail=(
                    "The mailbox import record stays, so the same attachment cannot be "
                    "imported again; upload it from the Documents tab if needed."
                ),
                count=mail_count,
                href="/app/mailbox",
            )
        )
    # Imported email communications name their attachments in metadata JSON.
    # A text prefilter narrows the rows; each is re-checked exactly below.
    email_rows = session.execute(
        select(Communication.id, Communication.subject, Communication.metadata_json).where(
            Communication.matter_id == matter_id,
            cast(Communication.metadata_json, String).like(f"%{document_id}%"),
        )
    ).all()
    for communication_id, subject, metadata in email_rows:
        metadata = metadata if isinstance(metadata, dict) else {}
        named = {str(value) for value in (metadata.get("attachment_ids") or [])}
        if metadata.get("body_attachment_id"):
            named.add(str(metadata["body_attachment_id"]))
        if document_id not in named:
            continue
        found.append(
            MatterDocumentDependency(
                kind="imported_email",
                blocking=False,
                label=f"Attachment of the email: {subject or 'no subject'}",
                detail="The email stays in Communications; this attachment shows as removed.",
                record_id=communication_id,
                href=_matter_href(matter_id, "communications"),
            )
        )
    drive_count = _count(
        session,
        select(func.count(DriveFileCandidate.id)).where(
            DriveFileCandidate.imported_attachment_id == document_id
        ),
    )
    if drive_count:
        found.append(
            MatterDocumentDependency(
                kind="drive_import",
                blocking=False,
                label="Imported from Google Drive",
                detail=(
                    "The Drive import record stays and the Drive file is not touched, so the "
                    "same file cannot be imported again; upload it from the Documents tab "
                    "if needed."
                ),
                count=drive_count,
                href="/app/drive",
            )
        )
    bulk_import_count = _count(
        session,
        select(func.count(TrackedCaseBulkImportItem.id)).where(
            TrackedCaseBulkImportItem.company_id == matter.company_id,
            TrackedCaseBulkImportItem.attachment_id == document_id,
        ),
    )
    if bulk_import_count:
        found.append(
            MatterDocumentDependency(
                kind="case_tracking_bulk_import",
                blocking=False,
                label="Imported via Case Tracking bulk order download",
                detail=(
                    "The bulk-import audit record stays while the removed document is hidden; "
                    "re-running Download All Files can import a fresh copy if needed."
                ),
                count=bulk_import_count,
                href="/app/case-tracking",
            )
        )
    ip_count = _count(
        session,
        select(func.count(IpEvidenceCandidate.id)).where(
            IpEvidenceCandidate.company_id == matter.company_id,
            IpEvidenceCandidate.source_type == "matter_attachment",
            IpEvidenceCandidate.source_id == document_id,
        ),
    )
    if ip_count:
        found.append(
            MatterDocumentDependency(
                kind="ip_evidence_candidate",
                blocking=False,
                label=f"IP evidence suggestions ({ip_count})",
                detail="They stay; this document can no longer be accepted as IP evidence.",
                count=ip_count,
                href="/app/ip",
            )
        )
    saved_count = _count(
        session,
        select(func.count(func.distinct(PrivateSavedOutputAccess.assistant_turn_id))).where(
            PrivateSavedOutputAccess.company_id == matter.company_id,
            PrivateSavedOutputAccess.source_type == "matter_document",
            PrivateSavedOutputAccess.source_id == document_id,
        ),
    )
    if saved_count:
        found.append(
            MatterDocumentDependency(
                kind="saved_answer",
                blocking=False,
                label=f"Saved Ask Workspace answers citing it ({saved_count})",
                detail=(
                    "Those answers are withheld because their source is gone; they are "
                    "retained, not destroyed."
                ),
                count=saved_count,
                href="/app/assistant",
            )
        )
    qa_rows = session.execute(
        select(MatterFileQAEntry.id, MatterFileQAEntry.sources_json).where(
            MatterFileQAEntry.matter_id == matter_id,
            cast(MatterFileQAEntry.sources_json, String).like(f"%{document_id}%"),
        )
    ).all()
    qa_count = sum(
        1
        for _, sources in qa_rows
        if document_id
        in {
            str(source.get("attachment_id"))
            for source in (sources or [])
            if isinstance(source, dict)
        }
    )
    if qa_count:
        found.append(
            MatterDocumentDependency(
                kind="document_qa_answer",
                blocking=False,
                label=f"Document Q&A answers citing it ({qa_count})",
                detail=(
                    "Withheld from the Q&A history because their source is gone; they are "
                    "retained, not destroyed."
                ),
                count=qa_count,
                href=_matter_href(matter_id, "documents"),
            )
        )
    if attachment.submitted_by_portal_user_id:
        found.append(
            MatterDocumentDependency(
                kind="portal_submission",
                blocking=False,
                label="Submitted by outside counsel through the portal",
                detail="It also disappears from their portal work-product list.",
                record_id=attachment.submitted_by_portal_user_id,
            )
        )
    oc_ref_count = _count(
        session,
        select(func.count(OutsideCounselTaskReferenceDoc.id)).where(
            OutsideCounselTaskReferenceDoc.matter_attachment_id == document_id
        ),
    )
    if oc_ref_count:
        found.append(
            MatterDocumentDependency(
                kind="outside_counsel_reference",
                blocking=False,
                label=f"Outside counsel task reference ({_plural(oc_ref_count, 'task')})",
                detail=(
                    "The outside counsel task stays; this reference document is no longer "
                    "available to outside counsel."
                ),
                count=oc_ref_count,
                href=_matter_href(matter_id, "outside-counsel"),
            )
        )
    oc_file_count = _count(
        session,
        select(func.count(OutsideCounselTaskFile.id)).where(
            OutsideCounselTaskFile.matter_attachment_id == document_id
        ),
    )
    if oc_file_count:
        found.append(
            MatterDocumentDependency(
                kind="outside_counsel_submission",
                blocking=False,
                label=f"Outside counsel task submission ({_plural(oc_file_count, 'file')})",
                detail=(
                    "The outside counsel submission record stays; its linked matter document "
                    "shows as removed."
                ),
                count=oc_file_count,
                href=_matter_href(matter_id, "outside-counsel"),
            )
        )
    return found


def _fingerprint(
    attachment: MatterAttachment, dependencies: list[MatterDocumentDependency]
) -> str:
    # Background processing finishing seconds after an upload (the usual
    # wrong-upload case) is not a consequence the user must approve again, so
    # processing state stays out of the token; every linked record is in it.
    canonical = json.dumps(
        {
            "attachment": [attachment.id, attachment.sha256_hex],
            "dependencies": sorted(
                [row.kind, row.blocking, row.record_id or "", row.count, row.label]
                for row in dependencies
                if row.kind != "processing"
            ),
        },
        sort_keys=True,
        separators=(",", ":"),
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _load_document(
    session: Session, *, matter: Matter, attachment_id: str, for_update: bool
) -> MatterAttachment:
    statement = (
        select(MatterAttachment)
        .where(MatterAttachment.id == attachment_id, MatterAttachment.matter_id == matter.id)
        .execution_options(**_INCLUDE_REMOVED, populate_existing=True)
    )
    if for_update:
        statement = statement.with_for_update()
    attachment = session.scalar(statement)
    if attachment is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Attachment not found.")
    return attachment


def _readable_matter(
    session: Session, *, context: SessionContext, matter_id: str, for_update: bool
) -> Matter:
    if for_update:
        # Same order as every Matter writer: tenant private authority, then the
        # actor's membership (its capability rechecked under the lock), then
        # the Matter row. The projection tombstone below needs the tenant lock.
        lock_matter_private_authority(session, company_id=context.company.id)
        memberships = lock_company_memberships_for_assignment(
            session,
            company_id=context.company.id,
            membership_ids={context.membership.id},
        )
        actor = memberships.get(context.membership.id)
        if actor is None or not actor.is_active or actor.user is None or not actor.user.is_active:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="An active company membership is required for Matter changes.",
            )
        require_locked_membership_capability(session, actor, DELETE_CAPABILITY)
        context.membership = actor
        context.user = actor.user
    # Tenant scope and matter access (ethical walls override role access).
    statement = select(Matter).where(
        Matter.id == matter_id,
        Matter.company_id == context.company.id,
    )
    if for_update:
        statement = statement.with_for_update(of=Matter, read=False).execution_options(
            populate_existing=True
        )
    matter = session.scalar(statement)
    if matter is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Matter not found.")
    assert_access(session, context=context, matter=matter)
    return matter


def _split(
    dependencies: list[MatterDocumentDependency],
) -> tuple[list[MatterDocumentDependency], list[MatterDocumentDependency]]:
    return (
        [row for row in dependencies if row.blocking],
        [row for row in dependencies if not row.blocking],
    )


_REDACTED_EMAIL_LABEL = "Attachment of an imported email"


def _visible_to(
    session: Session, context: SessionContext, rows: list[MatterDocumentDependency]
) -> list[MatterDocumentDependency]:
    """Hide email subjects from a deleter who may not read communications.

    The dependency fingerprint is computed over the unredacted list on both the
    preview and the delete, so redaction never changes the token.
    """
    if not any(row.kind == "imported_email" for row in rows):
        return rows
    if membership_has_capability(session, context.membership, "communications:view"):
        return rows
    return [
        row.model_copy(update={"label": _REDACTED_EMAIL_LABEL})
        if row.kind == "imported_email" else row
        for row in rows
    ]


def preview_matter_document_deletion(
    session: Session, *, context: SessionContext, matter_id: str, attachment_id: str
) -> MatterDocumentDeletionPreview:
    matter = _readable_matter(session, context=context, matter_id=matter_id, for_update=False)
    attachment = _load_document(
        session, matter=matter, attachment_id=attachment_id, for_update=False
    )
    if attachment.removed_at is not None:
        # A deleted document reads as not found everywhere else; the preview
        # says so only to a member who may delete documents in this matter.
        return MatterDocumentDeletionPreview(
            matter_id=matter.id,
            attachment_id=attachment.id,
            filename=attachment.original_filename,
            already_deleted=True,
            deletable=False,
            blocking=[],
            informational=[],
            dependency_fingerprint=_fingerprint(attachment, []),
            retention_note=RETENTION_NOTE,
        )
    dependencies = _dependencies(session, matter=matter, attachment=attachment)
    blocking, informational = _split(dependencies)
    return MatterDocumentDeletionPreview(
        matter_id=matter.id,
        attachment_id=attachment.id,
        filename=attachment.original_filename,
        already_deleted=False,
        deletable=not blocking,
        blocking=_visible_to(session, context, blocking),
        informational=_visible_to(session, context, informational),
        dependency_fingerprint=_fingerprint(attachment, dependencies),
        retention_note=RETENTION_NOTE,
    )


def _result(
    attachment: MatterAttachment, *, already_deleted: bool
) -> MatterDocumentDeletionResult:
    assert attachment.removed_at is not None
    return MatterDocumentDeletionResult(
        matter_id=attachment.matter_id,
        attachment_id=attachment.id,
        filename=attachment.original_filename,
        deleted_at=attachment.removed_at,
        deleted_by_membership_id=attachment.removed_by_membership_id,
        reason=attachment.removal_reason or "",
        already_deleted=already_deleted,
        retention_note=RETENTION_NOTE,
    )


def _stop_processing(
    session: Session, *, attachment: MatterAttachment, now: datetime
) -> dict[str, int]:
    rendition_ids = list(
        session.scalars(
            select(MatterAttachmentRendition.id)
            .where(MatterAttachmentRendition.attachment_id == attachment.id)
            .execution_options(**_INCLUDE_REMOVED)
        )
    )
    # Job status belongs to the document execution protocol: on PostgreSQL a
    # trigger rejects any status write outside a claimed attempt (prod-verify
    # 47336609928 answered 503 here). Leave queued jobs to the worker; the
    # claimed job finds the document hidden and fails it inside the protocol,
    # before any provider work. Count them so the audit records what stops.
    stopped_jobs = int(
        session.scalar(
            select(func.count(DocumentProcessingJob.id)).where(
                DocumentProcessingJob.status == DocumentProcessingJobStatus.QUEUED.value,
                (
                    (
                        DocumentProcessingJob.target_type
                        == DocumentProcessingTargetType.MATTER_ATTACHMENT
                    )
                    & (DocumentProcessingJob.attachment_id == attachment.id)
                )
                | DocumentProcessingJob.attachment_id.in_(rendition_ids or [""]),
            )
        )
        or 0
    )
    stopped_renditions = 0
    for rendition in session.scalars(
        select(MatterAttachmentRendition)
        .where(
            MatterAttachmentRendition.attachment_id == attachment.id,
            MatterAttachmentRendition.status.in_([s.value for s in ACTIVE_RENDITION_STATUSES]),
        )
        .execution_options(**_INCLUDE_REMOVED)
    ).all():
        rendition.status = RenditionStatus.FAILED.value
        rendition.error_code = "document_deleted"
        rendition.error_message = "The document was deleted."
        rendition.chain_target_language = None
        stopped_renditions += 1
    return {"stopped_jobs": stopped_jobs, "stopped_renditions": stopped_renditions}


def delete_matter_document(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    attachment_id: str,
    payload: MatterDocumentDeleteRequest,
) -> MatterDocumentDeletionResult:
    matter = _readable_matter(session, context=context, matter_id=matter_id, for_update=True)
    attachment = _load_document(
        session, matter=matter, attachment_id=attachment_id, for_update=True
    )
    if attachment.removed_at is not None:
        # Idempotent: a retried request after a lost response succeeds and
        # reports the original deletion; nothing is written again.
        return _result(attachment, already_deleted=True)
    # Dependencies are read after the document and Matter row locks, so a
    # writer that links a record to this document either committed first (and
    # is seen here) or waits and then finds the document deleted.
    dependencies = _dependencies(session, matter=matter, attachment=attachment)
    blocking, informational = _split(dependencies)
    current = _fingerprint(attachment, dependencies)
    if blocking:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "matter_document_deletion_blocked",
                "message": (
                    "This document cannot be deleted yet: "
                    + _plural(len(blocking), "linked record")
                    + " still depend on it."
                ),
                "dependency_fingerprint": current,
                "blocking": [
                    row.model_dump(mode="json") for row in _visible_to(session, context, blocking)
                ],
                "informational": [
                    row.model_dump(mode="json")
                    for row in _visible_to(session, context, informational)
                ],
            },
        )
    if payload.expected_dependency_fingerprint != current:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "matter_document_dependencies_changed",
                "message": (
                    "The records linked to this document changed after you opened this "
                    "dialog. Review them again before deleting."
                ),
                "dependency_fingerprint": current,
                "blocking": [],
                "informational": [
                    row.model_dump(mode="json")
                    for row in _visible_to(session, context, informational)
                ],
            },
        )

    now = datetime.now(UTC)
    attachment.removed_at = now
    session.info.pop(_REMOVED_BY_MATTER, None)
    attachment.removed_by_membership_id = context.membership.id
    attachment.removal_reason = payload.reason
    session.add(attachment)
    stopped = _stop_processing(session, attachment=attachment, now=now)
    session.flush()

    from caseops_api.services.private_retrieval import propagate_private_source_change_if_indexed

    # Tombstone the document's private retrieval projections (text and vectors
    # stripped) and withhold saved answers that cite it.
    propagate_private_source_change_if_indexed(
        session,
        company_id=context.company.id,
        actor_membership_id=context.membership.id,
        idempotency_key=f"matter-document-deleted:{attachment.id}",
        event_type="tombstoned",
        target_type="matter_document",
        target_id=attachment.id,
        target_version=attachment.sha256_hex,
        reason_code="matter_document_deleted",
    )
    session.add(
        MatterActivity(
            matter_id=matter.id,
            actor_membership_id=context.membership.id,
            event_type="attachment_deleted",
            title="Document deleted",
            detail=f"{attachment.original_filename}. Reason: {payload.reason}",
        )
    )
    record_from_context(
        session,
        context,
        action="matter_attachment.deleted",
        target_type="matter_attachment",
        target_id=attachment.id,
        matter_id=matter.id,
        metadata={
            "filename": attachment.original_filename,
            "matter_code": matter.matter_code,
            "reason": payload.reason,
            "sha256": attachment.sha256_hex,
            "size_bytes": attachment.size_bytes,
            "dependency_fingerprint": current,
            "dependencies": sorted({row.kind for row in informational}),
            "retained": True,
            **stopped,
        },
    )
    session.commit()
    return _result(attachment, already_deleted=False)


__all__ = [
    "CITING_FOREIGN_KEYS",
    "CITING_ID_REFERENCES",
    "DELETE_CAPABILITY",
    "RETENTION_NOTE",
    "delete_matter_document",
    "matter_document_was_removed",
    "preview_matter_document_deletion",
    "removed_matter_document_ids",
]
