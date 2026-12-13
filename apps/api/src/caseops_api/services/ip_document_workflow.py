from __future__ import annotations

import hashlib
import json
import logging
from collections import defaultdict
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime
from pathlib import Path
from typing import BinaryIO, Literal
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session, joinedload

from caseops_api.db.models import (
    Company,
    CompanyMembership,
    DocumentProcessingAction,
    DocumentProcessingTargetType,
    IpDocketRecord,
    IpDocument,
    IpDocumentLink,
    IpDocumentTaxonomyAlias,
    IpDocumentTaxonomyEntry,
    IpDocumentVersion,
    utcnow,
)
from caseops_api.schemas.ip_documents import (
    IpDocumentAddLinksRequest,
    IpDocumentAliasImportConflict,
    IpDocumentAliasImportRequest,
    IpDocumentAliasImportResponse,
    IpDocumentBulkApplyRequest,
    IpDocumentBulkItem,
    IpDocumentBulkPreviewItem,
    IpDocumentBulkPreviewRequest,
    IpDocumentBulkPreviewResponse,
    IpDocumentDuplicateCandidate,
    IpDocumentLinkRecord,
    IpDocumentLinkTarget,
    IpDocumentListResponse,
    IpDocumentNamingPreviewRequest,
    IpDocumentNamingPreviewResponse,
    IpDocumentNewVersionMetadata,
    IpDocumentPolicyActionRequest,
    IpDocumentPolicyActionResponse,
    IpDocumentPolicyResponse,
    IpDocumentRecord,
    IpDocumentRetirementRecord,
    IpDocumentStateTransitionRequest,
    IpDocumentUploadMetadata,
    IpDocumentUploadResponse,
    IpDocumentVersionRecord,
)
from caseops_api.services.audit import record_from_context
from caseops_api.services.capabilities import membership_has_capability
from caseops_api.services.document_jobs import (
    enqueue_processing_job,
    load_latest_processing_jobs,
)
from caseops_api.services.document_storage import (
    StoredDocument,
    delete_stored_document,
    persist_workspace_attachment,
)
from caseops_api.services.field_validation import has_letter
from caseops_api.services.file_security import verify_upload
from caseops_api.services.ip_document_policy import (
    LOW_OCR_QUALITY_THRESHOLD,
    _policy,
)
from caseops_api.services.ip_document_policy import (
    get_accessible_ip_document_ids as get_accessible_ip_document_ids,
)
from caseops_api.services.ip_document_policy import (
    get_ip_document_policies as get_ip_document_policies,
)
from caseops_api.services.ip_document_targets import (
    _lock_upload_targets,
    _target_docket_id,
    _upload_document_targets,
    _upload_target_lifecycles,
)
from caseops_api.services.ip_documents import (
    TAXONOMY_VERSION,
    _normalize_alias,
    ensure_default_ip_document_taxonomy,
    preview_ip_document_name,
)
from caseops_api.services.ip_domain_policy import (
    IP_DOCUMENT_CHILD_TARGET_MODELS,
    disclosable_ip_document_ids,
)
from caseops_api.services.ip_operations import (
    _docket_or_404,
    _lock_ip_writer_context,
)
from caseops_api.services.matter_write_fence import require_read_only_upload_session
from caseops_api.services.pagination import (
    Cursor,
    decode_timestamp_cursor,
    encode_cursor,
    keyset_desc_asc,
)
from caseops_api.services.record_access_policy import visible_ip_dockets_filter
from caseops_api.services.session_context import SessionContext
from caseops_api.services.storage_governance import (
    StorageQuotaExceeded,
    assert_storage_quota_allows_upload,
)
from caseops_api.services.virus_scan import reject_if_infected

logger = logging.getLogger(__name__)
IP_DOCUMENT_LIST_MAX_LIMIT = 500


def _propagate_private_document_change(
    session: Session,
    *,
    context: SessionContext,
    document: IpDocument,
    event_type: Literal["source_changed", "access_changed", "revoked", "tombstoned", "reindex"],
    reason_code: str,
    idempotency_key: str,
) -> None:
    from caseops_api.services.private_retrieval import (
        propagate_private_projection_change,
    )

    propagate_private_projection_change(
        session,
        company_id=context.company.id,
        actor_membership_id=context.membership.id,
        idempotency_key=idempotency_key,
        event_type=event_type,
        target_type="ip_document",
        target_id=document.id,
        target_version=str(document.current_version),
        reason_code=reason_code,
    )


_ALLOWED_TRANSITIONS: dict[str, set[str]] = {
    "draft": {"review", "rejected"},
    "review": {"draft", "approved", "rejected"},
    "approved": {"filed", "served", "accepted", "rejected", "superseded"},
    "filed": {"served", "accepted", "rejected", "superseded"},
    "served": {"accepted", "rejected", "superseded"},
    "accepted": {"superseded"},
    "rejected": {"draft", "superseded"},
    "superseded": set(),
}


def _require_document_capability(
    session: Session,
    *,
    context: SessionContext,
    capability: str,
) -> None:
    if not membership_has_capability(session, context.membership, capability):
        raise HTTPException(status_code=403, detail=f"Capability {capability!r} is required.")


def _taxonomy_or_404(
    session: Session,
    *,
    company_id: str,
    key: str,
) -> IpDocumentTaxonomyEntry:
    row = session.scalar(
        select(IpDocumentTaxonomyEntry).where(
            IpDocumentTaxonomyEntry.company_id == company_id,
            IpDocumentTaxonomyEntry.key == key.strip().casefold(),
            IpDocumentTaxonomyEntry.is_active.is_(True),
        )
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Active document taxonomy entry not found.")
    return row


def _document_or_404(
    session: Session,
    *,
    context: SessionContext,
    document_id: str,
    for_update: bool = False,
    allow_patent_history: bool = False,
    include_closed_dockets: bool = False,
) -> IpDocument:
    if for_update:
        from caseops_api.services.private_retrieval import lock_private_authority_writer

        # Source writers must match patent correction's tenant-before-source order.
        lock_private_authority_writer(session, company_id=context.company.id)
    stmt = select(IpDocument).where(
        IpDocument.id == document_id,
        IpDocument.company_id == context.company.id,
    )
    if for_update:
        stmt = stmt.with_for_update()
    document = session.scalar(stmt)
    if document is None:
        raise HTTPException(status_code=404, detail="IP document not found.")
    _assert_document_targets_accessible(
        session,
        context=context,
        document_id=document.id,
        allow_patent_history=allow_patent_history and not for_update,
        include_closed_dockets=include_closed_dockets and not for_update,
    )
    return document


def _reject_retired_document(document: IpDocument) -> None:
    """A retired document is history: no new version, link, state or rename."""

    if document.retired_at is not None:
        raise HTTPException(
            status_code=409,
            detail={
                "code": "ip_document_retired",
                "message": "This document was retired and is kept for history only.",
            },
        )


def _version_or_404(
    session: Session,
    *,
    document: IpDocument,
    version: int,
    for_update: bool = False,
) -> IpDocumentVersion:
    stmt = select(IpDocumentVersion).where(
        IpDocumentVersion.company_id == document.company_id,
        IpDocumentVersion.document_id == document.id,
        IpDocumentVersion.version == version,
    )
    if for_update:
        stmt = stmt.with_for_update()
    row = session.scalar(stmt)
    if row is None:
        raise HTTPException(status_code=404, detail="IP document version not found.")
    return row


def _validate_target(
    session: Session,
    *,
    context: SessionContext,
    target: IpDocumentLinkTarget,
    allow_patent_history: bool = False,
    include_closed_dockets: bool = False,
) -> None:
    docket_id = _target_docket_id(session, company_id=context.company.id, target=target)
    if include_closed_dockets:
        from caseops_api.services.ip_lifecycle import _authorized_lifecycle_docket

        # History reads (the document's own detail, download and the history
        # list) follow a document onto a closed docket the viewer may still
        # open; the tenant, ethical-wall and Matter-disposal fences still apply.
        _authorized_lifecycle_docket(
            session, context=context, docket_id=docket_id, for_update=False
        )
        return
    if allow_patent_history:
        from caseops_api.services.ip_lifecycle import _authorized_lifecycle_docket

        docket = _authorized_lifecycle_docket(
            session, context=context, docket_id=docket_id, for_update=False
        )
        from caseops_api.services.ip_specialist_contracts import RECORD_TYPES as specialist_types

        # Explicit history reads never enable document or lifecycle mutations.
        if (
            docket.record_type in {"patent_family", "patent_application", *specialist_types}
            and docket.restricted
        ):
            return
    _docket_or_404(session, context=context, docket_id=docket_id)


def _assert_document_targets_accessible(
    session: Session,
    *,
    context: SessionContext,
    document_id: str,
    allow_patent_history: bool = False,
    include_closed_dockets: bool = False,
) -> None:
    links = list(
        session.scalars(
            select(IpDocumentLink).where(
                IpDocumentLink.company_id == context.company.id,
                IpDocumentLink.document_id == document_id,
            )
        ).all()
    )
    for row in links:
        _validate_target(
            session,
            context=context,
            target=IpDocumentLinkTarget(target_type=row.target_type, target_id=row.target_id),
            allow_patent_history=allow_patent_history,
            include_closed_dockets=include_closed_dockets,
        )


def assert_ip_document_access(
    session: Session,
    *,
    context: SessionContext,
    document_id: str,
) -> None:
    """Authorize every linked target before exposing document/source bytes."""

    _assert_document_targets_accessible(
        session,
        context=context,
        document_id=document_id,
    )


def _history_access_is_closed_record(
    session: Session,
    *,
    context: SessionContext,
    document_id: str,
    allow_patent_history: bool,
) -> bool:
    """Authorize a history read; True when only the closed-record fence admits it.

    Writes never pass ``include_closed_dockets``, so a document admitted only by
    that fence is read-only and its card must not offer a state, version or bulk
    change that the API would refuse.
    """

    try:
        _assert_document_targets_accessible(
            session,
            context=context,
            document_id=document_id,
            allow_patent_history=allow_patent_history,
        )
        return False
    except HTTPException as exc:
        if exc.status_code != 404:
            raise
    _assert_document_targets_accessible(
        session, context=context, document_id=document_id, include_closed_dockets=True
    )
    return True


def _serialize_document(
    session: Session,
    *,
    context: SessionContext,
    document: IpDocument,
    closed_record: bool = False,
) -> IpDocumentRecord:
    return _serialize_documents_batch(
        session,
        context=context,
        documents=[document],
        closed_record_by_id={document.id: closed_record},
    )[0]


def _serialize_documents_batch(
    session: Session,
    *,
    context: SessionContext,
    documents: Sequence[IpDocument],
    closed_record_by_id: Mapping[str, bool] | None = None,
    links_by_document: Mapping[str, Sequence[IpDocumentLink]] | None = None,
) -> list[IpDocumentRecord]:
    """Serialize a batch of IP documents using a fixed number of IN-clause queries."""
    if not documents:
        return []
    with session.no_autoflush:
        doc_ids = [doc.id for doc in documents]
        taxonomy_ids = {doc.taxonomy_entry_id for doc in documents}
        retired_membership_ids = {
            doc.retired_by_membership_id
            for doc in documents
            if doc.retired_at is not None and doc.retired_by_membership_id is not None
        }

        taxonomies = {
            row.id: row
            for row in session.scalars(
                select(IpDocumentTaxonomyEntry).where(
                    IpDocumentTaxonomyEntry.company_id == context.company.id,
                    IpDocumentTaxonomyEntry.id.in_(taxonomy_ids),
                )
            ).all()
        }
        all_versions = list(
            session.scalars(
                select(IpDocumentVersion)
                .where(
                    IpDocumentVersion.company_id == context.company.id,
                    IpDocumentVersion.document_id.in_(doc_ids),
                )
                .order_by(IpDocumentVersion.version.desc())
            ).all()
        )
        versions_by_doc: dict[str, list[IpDocumentVersion]] = defaultdict(list)
        for version in all_versions:
            versions_by_doc[version.document_id].append(version)

        jobs = load_latest_processing_jobs(
            session,
            company_id=context.company.id,
            target_type=DocumentProcessingTargetType.IP_DOCUMENT_VERSION,
            attachment_ids=[row.id for row in all_versions],
        )

        if links_by_document is None:
            all_links = list(
                session.scalars(
                    select(IpDocumentLink)
                    .where(
                        IpDocumentLink.company_id == context.company.id,
                        IpDocumentLink.document_id.in_(doc_ids),
                    )
                    .order_by(IpDocumentLink.created_at, IpDocumentLink.id)
                ).all()
            )
            grouped_links: dict[str, list[IpDocumentLink]] = defaultdict(list)
            for link in all_links:
                grouped_links[link.document_id].append(link)
            resolved_links_by_doc: Mapping[str, Sequence[IpDocumentLink]] = grouped_links
        else:
            resolved_links_by_doc = links_by_document

        disclosable_ids = disclosable_ip_document_ids(
            session,
            company_id=context.company.id,
            document_ids=set(doc_ids),
        )

        retired_members: dict[str, CompanyMembership] = {}
        if retired_membership_ids:
            retired_members = {
                member.id: member
                for member in session.scalars(
                    select(CompanyMembership)
                    .options(joinedload(CompanyMembership.user))
                    .where(
                        CompanyMembership.company_id == context.company.id,
                        CompanyMembership.id.in_(retired_membership_ids),
                    )
                ).all()
            }

        records: list[IpDocumentRecord] = []
        for document in documents:
            taxonomy = taxonomies.get(document.taxonomy_entry_id)
            if taxonomy is None or taxonomy.company_id != document.company_id:
                raise HTTPException(
                    status_code=500, detail="Document taxonomy integrity failure."
                )
            disclosable = document.id in disclosable_ids
            version_records: list[IpDocumentVersionRecord] = []
            for row in versions_by_doc.get(document.id, ()):
                policy = _policy(document, row, domain_disclosure_allowed=disclosable)
                version_records.append(
                    IpDocumentVersionRecord(
                        id=row.id,
                        version=row.version,
                        original_filename=row.original_filename,
                        display_name=row.display_name,
                        content_type=row.content_type,
                        size_bytes=row.size_bytes,
                        sha256_hex=row.sha256_hex,
                        processing_status=row.processing_status,
                        extracted_char_count=row.extracted_char_count,
                        extraction_error=row.extraction_error,
                        ocr_quality_score=row.ocr_quality_score,
                        low_ocr_quality=(
                            row.ocr_quality_score is not None
                            and row.ocr_quality_score < LOW_OCR_QUALITY_THRESHOLD
                        ),
                        ai_eligible=policy.ai_retrieval_allowed,
                        state=row.state,
                        uploaded_by_membership_id=row.uploaded_by_membership_id,
                        locked_by_membership_id=row.locked_by_membership_id,
                        locked_at=row.locked_at,
                        created_at=row.created_at,
                        latest_processing_job=jobs.get(row.id),
                    )
                )
            retirement: IpDocumentRetirementRecord | None = None
            if document.retired_at is not None and document.retired_by_membership_id is not None:
                member = retired_members.get(document.retired_by_membership_id)
                retirement = IpDocumentRetirementRecord(
                    retired_at=document.retired_at,
                    retired_by_name=(
                        member.user.full_name
                        if member is not None and member.user is not None
                        else "Former member"
                    ),
                    reason=document.retirement_reason or "",
                )
            closed_record = bool(
                closed_record_by_id.get(document.id, False)
                if closed_record_by_id is not None
                else False
            )
            records.append(
                IpDocumentRecord(
                    id=document.id,
                    taxonomy_key=taxonomy.key,
                    taxonomy_label=taxonomy.label,
                    title=document.title,
                    confidentiality=document.confidentiality,
                    is_privileged=document.is_privileged,
                    current_version=document.current_version,
                    created_by_membership_id=document.created_by_membership_id,
                    created_at=document.created_at,
                    updated_at=document.updated_at,
                    versions=version_records,
                    links=[
                        IpDocumentLinkRecord.model_validate(row)
                        for row in resolved_links_by_doc.get(document.id, ())
                    ],
                    retirement=retirement,
                    read_only_reason=(
                        "retired"
                        if document.retired_at is not None
                        else "closed_record"
                        if closed_record
                        else None
                    ),
                )
            )
        return records


def _classify_accessible_documents(
    session: Session,
    *,
    context: SessionContext,
    documents: Sequence[IpDocument],
    allow_patent_history: bool,
    include_history: bool,
) -> tuple[list[tuple[IpDocument, bool]], dict[str, list[IpDocumentLink]]]:
    """Batch linked-target visibility, disposal, and closed-record classification.

    Mirrors ``_assert_document_targets_accessible`` and
    ``_history_access_is_closed_record`` in fixed batch queries without emitting
    per-hidden-row access-denied commits, and returns preloaded links for batch
    serialization.
    """
    if not documents:
        return [], {}
    doc_ids = [doc.id for doc in documents]
    all_links = list(
        session.scalars(
            select(IpDocumentLink)
            .where(
                IpDocumentLink.company_id == context.company.id,
                IpDocumentLink.document_id.in_(doc_ids),
            )
            .order_by(IpDocumentLink.created_at, IpDocumentLink.id)
        ).all()
    )
    links_by_document: dict[str, list[IpDocumentLink]] = defaultdict(list)
    targets_by_type: dict[str, set[str]] = defaultdict(set)
    for link in all_links:
        links_by_document[link.document_id].append(link)
        if link.target_type != "docket":
            targets_by_type[link.target_type].add(link.target_id)

    target_dockets: dict[tuple[str, str], str] = {}
    for target_type, target_ids in targets_by_type.items():
        model = IP_DOCUMENT_CHILD_TARGET_MODELS.get(target_type)
        if model is None:
            continue
        target_rows = session.execute(
            select(model.id, model.docket_id).where(
                model.company_id == context.company.id,
                model.id.in_(target_ids),
            )
        ).all()
        target_dockets.update(
            {
                (target_type, str(target_id)): str(docket_id)
                for target_id, docket_id in target_rows
            }
        )

    all_docket_ids: set[str] = set()
    doc_docket_ids: dict[str, set[str]] = {}
    invalid_doc_ids: set[str] = set()
    for doc in documents:
        resolved_dockets: set[str] = set()
        for link in links_by_document.get(doc.id, ()):
            docket_id = (
                link.target_id
                if link.target_type == "docket"
                else target_dockets.get((link.target_type, link.target_id))
            )
            if docket_id is None:
                invalid_doc_ids.add(doc.id)
                break
            resolved_dockets.add(docket_id)
            all_docket_ids.add(docket_id)
        doc_docket_ids[doc.id] = resolved_dockets

    visible_dockets: dict[str, tuple[bool, bool, str, bool]] = {}
    if all_docket_ids:
        docket_rows = session.execute(
            select(
                IpDocketRecord.id,
                IpDocketRecord.is_active,
                IpDocketRecord.archived_by_matter_disposal,
                IpDocketRecord.record_type,
                IpDocketRecord.restricted,
            ).where(
                IpDocketRecord.company_id == context.company.id,
                IpDocketRecord.id.in_(all_docket_ids),
                visible_ip_dockets_filter(session, context=context),
            )
        ).all()
        visible_dockets = {
            str(row.id): (
                bool(row.is_active),
                bool(row.archived_by_matter_disposal),
                str(row.record_type),
                bool(row.restricted),
            )
            for row in docket_rows
        }

    from caseops_api.services.ip_specialist_contracts import (
        RECORD_TYPES as specialist_types,
    )

    patent_history_types = {"patent_family", "patent_application", *specialist_types}
    visible_pairs: list[tuple[IpDocument, bool]] = []
    for doc in documents:
        if doc.id in invalid_doc_ids:
            continue
        docket_ids = doc_docket_ids.get(doc.id, set())
        all_visible_not_disposed = True
        all_open = True
        for did in docket_ids:
            info = visible_dockets.get(did)
            if info is None:
                all_visible_not_disposed = False
                break
            is_active, archived_by_disposal, record_type, restricted = info
            if archived_by_disposal:
                all_visible_not_disposed = False
                break
            is_open = is_active or (
                allow_patent_history
                and record_type in patent_history_types
                and restricted
            )
            if not is_open:
                all_open = False
        if not all_visible_not_disposed:
            continue
        if all_open:
            visible_pairs.append((doc, False))
        elif include_history:
            visible_pairs.append((doc, True))

    return visible_pairs, links_by_document


def _document_is_after_cursor(doc: IpDocument, cursor: Cursor) -> bool:
    doc_ts = doc.updated_at
    cur_ts = cursor.updated_at
    if (doc_ts.tzinfo is None) != (cur_ts.tzinfo is None):
        doc_ts = doc_ts.replace(tzinfo=UTC) if doc_ts.tzinfo is None else doc_ts.astimezone(UTC)
        cur_ts = cur_ts.replace(tzinfo=UTC) if cur_ts.tzinfo is None else cur_ts.astimezone(UTC)
    return doc_ts < cur_ts or (doc_ts == cur_ts and doc.id > cursor.id)


def list_ip_documents(
    session: Session,
    *,
    context: SessionContext,
    docket_id: str | None = None,
    include_history: bool = False,
    limit: int | None = None,
    cursor: str | None = None,
    include_total: bool = True,
) -> IpDocumentListResponse:
    """Every document the viewer may open, newest first, bounded by keyset chunks.

    With ``docket_id`` the list is the docket's citable document set: documents
    linked to the docket itself or to one of its events or deadlines, the same
    predicate the recordal, Madrid and foreign-associate validators accept.
    Retired documents are left out unless ``include_history`` is set; the history
    view also follows documents onto closed dockets the viewer may still open.
    """
    decoded_cursor = (
        decode_timestamp_cursor(cursor, detail="Invalid document pagination cursor.")
        if cursor is not None
        else None
    )
    bounded_limit = (
        max(1, min(limit, IP_DOCUMENT_LIST_MAX_LIMIT)) if limit is not None else None
    )
    chunk_size = min(max((bounded_limit or 100) * 2, 50), 200)

    base_statement = select(IpDocument).where(IpDocument.company_id == context.company.id)
    if docket_id is not None:
        family_id = _visible_patent_family_id_for_docket(
            session, context=context, docket_id=docket_id
        )
        link_predicate = (
            _patent_family_scoped_document_links(
                company_id=context.company.id,
                docket_id=docket_id,
                family_id=family_id,
            )
            if family_id is not None
            else docket_scoped_document_links(
                company_id=context.company.id, docket_id=docket_id
            )
        )
        base_statement = base_statement.where(
            IpDocument.id.in_(select(IpDocumentLink.document_id).where(link_predicate))
        )
    if not include_history:
        base_statement = base_statement.where(IpDocument.retired_at.is_(None))

    collected_visible: list[tuple[IpDocument, bool]] = []
    links_by_document: dict[str, list[IpDocumentLink]] = {}
    total_visible = 0

    scan_ts: datetime | None = (
        decoded_cursor.updated_at if (decoded_cursor is not None and not include_total) else None
    )
    scan_id: str | None = (
        decoded_cursor.id if (decoded_cursor is not None and not include_total) else None
    )

    while True:
        chunk_statement = base_statement
        if scan_ts is not None and scan_id is not None:
            chunk_statement = chunk_statement.where(
                keyset_desc_asc(IpDocument.updated_at, IpDocument.id, scan_ts, scan_id)
            )
        chunk = list(
            session.scalars(
                chunk_statement.order_by(
                    IpDocument.updated_at.desc(), IpDocument.id.asc()
                ).limit(chunk_size)
            ).all()
        )
        if not chunk:
            break
        chunk_visible, chunk_links = _classify_accessible_documents(
            session,
            context=context,
            documents=chunk,
            allow_patent_history=docket_id is not None,
            include_history=include_history,
        )
        total_visible += len(chunk_visible)
        for doc, closed in chunk_visible:
            if (
                include_total
                and decoded_cursor is not None
                and not _document_is_after_cursor(doc, decoded_cursor)
            ):
                continue
            if bounded_limit is None or len(collected_visible) < bounded_limit + 1:
                collected_visible.append((doc, closed))
                if bounded_limit is None or len(collected_visible) <= bounded_limit:
                    links_by_document[doc.id] = chunk_links.get(doc.id, [])
            if (
                not include_total
                and bounded_limit is not None
                and len(collected_visible) > bounded_limit
            ):
                break
        if (
            not include_total
            and bounded_limit is not None
            and len(collected_visible) > bounded_limit
        ):
            break
        if len(chunk) < chunk_size:
            break
        scan_ts = chunk[-1].updated_at
        scan_id = chunk[-1].id

    has_more = bounded_limit is not None and len(collected_visible) > bounded_limit
    visible_pairs = (
        collected_visible[:bounded_limit] if bounded_limit is not None else collected_visible
    )
    visible = _serialize_documents_batch(
        session,
        context=context,
        documents=[doc for doc, _ in visible_pairs],
        closed_record_by_id={doc.id: closed for doc, closed in visible_pairs},
        links_by_document=links_by_document,
    )
    next_cursor = (
        encode_cursor(visible_pairs[-1][0].updated_at, visible_pairs[-1][0].id)
        if has_more and visible_pairs
        else None
    )
    return IpDocumentListResponse(
        items=visible,
        total=total_visible if include_total else None,
        next_cursor=next_cursor,
    )


def _visible_patent_family_id_for_docket(
    session: Session,
    *,
    context: SessionContext,
    docket_id: str,
) -> str | None:
    """Return the patent family ID if ``docket_id`` is a visible patent family docket."""

    from caseops_api.db.models import IpPatentFamily

    return session.scalar(
        select(IpPatentFamily.id)
        .join(
            IpDocketRecord,
            (IpDocketRecord.id == IpPatentFamily.docket_id)
            & (IpDocketRecord.company_id == IpPatentFamily.company_id),
        )
        .where(
            IpPatentFamily.company_id == context.company.id,
            IpPatentFamily.docket_id == docket_id,
            ~IpDocketRecord.archived_by_matter_disposal,
            visible_ip_dockets_filter(session, context=context),
        )
        .limit(1)
    )


def _patent_family_scoped_document_links(*, company_id: str, docket_id: str, family_id: str):
    """Links belonging to a patent family docket or any of its child patent application dockets."""

    from caseops_api.db.models import IpPatentApplication

    child_dockets = select(IpPatentApplication.docket_id).where(
        IpPatentApplication.company_id == company_id,
        IpPatentApplication.family_id == family_id,
    )

    def on_family_dockets(model):
        return select(model.id).where(
            model.company_id == company_id,
            or_(model.docket_id == docket_id, model.docket_id.in_(child_dockets)),
        )

    return and_(
        IpDocumentLink.company_id == company_id,
        or_(
            (IpDocumentLink.target_type == "docket")
            & or_(
                IpDocumentLink.target_id == docket_id,
                IpDocumentLink.target_id.in_(child_dockets),
            ),
            *(
                (IpDocumentLink.target_type == target_type)
                & IpDocumentLink.target_id.in_(on_family_dockets(model))
                for target_type, model in IP_DOCUMENT_CHILD_TARGET_MODELS.items()
            ),
        ),
    )


def docket_scoped_document_links(*, company_id: str, docket_id: str):
    """Links that make a document citable as evidence on one docket.

    A document is citable when it is linked to the docket itself or to one of
    the docket's applications, proceedings, events or deadlines: every link
    target whose owner is the docket (``_target_docket_id``), the scope the
    portal shareable list and the drafting source manifest already use. The
    docket document list, the recordal, Madrid and foreign-associate pickers and
    their write validators share this predicate (plus the batched viewer access
    decision), so a form never offers a document the API rejects or hides one
    it accepts.
    """

    def on_docket(model):
        return select(model.id).where(model.company_id == company_id, model.docket_id == docket_id)

    return and_(
        IpDocumentLink.company_id == company_id,
        or_(
            (IpDocumentLink.target_type == "docket") & (IpDocumentLink.target_id == docket_id),
            *(
                (IpDocumentLink.target_type == target_type)
                & (IpDocumentLink.target_id.in_(on_docket(model)))
                for target_type, model in IP_DOCUMENT_CHILD_TARGET_MODELS.items()
            ),
        ),
    )


def list_linked_ip_documents(
    session: Session,
    *,
    context: SessionContext,
    docket_id: str,
    event_ids: set[str],
    deadline_ids: set[str],
) -> list[IpDocumentRecord]:
    """Return every current document linked to one accessible workflow aggregate.

    Callers filter this set (selected instruction documents) and report its
    length as the total, so a cap would silently drop documents past it.
    Retired documents are history and are never offered as evidence.
    """
    target_filters = [
        (IpDocumentLink.target_type == "docket") & (IpDocumentLink.target_id == docket_id)
    ]
    if event_ids:
        target_filters.append(
            (IpDocumentLink.target_type == "event") & (IpDocumentLink.target_id.in_(event_ids))
        )
    if deadline_ids:
        target_filters.append(
            (IpDocumentLink.target_type == "deadline")
            & (IpDocumentLink.target_id.in_(deadline_ids))
        )
    rows = list(
        session.scalars(
            select(IpDocument)
            .join(
                IpDocumentLink,
                (IpDocumentLink.document_id == IpDocument.id)
                & (IpDocumentLink.company_id == IpDocument.company_id),
            )
            .where(
                IpDocument.company_id == context.company.id,
                IpDocument.retired_at.is_(None),
                or_(*target_filters),
            )
            .distinct()
            .order_by(IpDocument.updated_at.desc(), IpDocument.id)
        ).all()
    )
    visible_pairs, links_by_document = _classify_accessible_documents(
        session,
        context=context,
        documents=rows,
        allow_patent_history=True,
        include_history=False,
    )
    return _serialize_documents_batch(
        session,
        context=context,
        documents=[doc for doc, _ in visible_pairs],
        links_by_document=links_by_document,
    )


def get_ip_document(
    session: Session,
    *,
    context: SessionContext,
    document_id: str,
) -> IpDocumentRecord:
    document = session.scalar(
        select(IpDocument).where(
            IpDocument.id == document_id,
            IpDocument.company_id == context.company.id,
        )
    )
    if document is None:
        raise HTTPException(status_code=404, detail="IP document not found.")
    closed_record = _history_access_is_closed_record(
        session, context=context, document_id=document.id, allow_patent_history=True
    )
    return _serialize_document(
        session, context=context, document=document, closed_record=closed_record
    )


def get_ip_document_policy(
    session: Session,
    *,
    context: SessionContext,
    document_id: str,
) -> IpDocumentPolicyResponse:
    document = _document_or_404(session, context=context, document_id=document_id)
    version = _version_or_404(session, document=document, version=document.current_version)
    disclosable = document.id in disclosable_ip_document_ids(
        session, company_id=context.company.id, document_ids={document.id}
    )
    return _policy(document, version, domain_disclosure_allowed=disclosable)


def authorize_ip_document_action(
    session: Session,
    *,
    context: SessionContext,
    document_id: str,
    payload: IpDocumentPolicyActionRequest,
) -> IpDocumentPolicyActionResponse:
    policy = get_ip_document_policy(session, context=context, document_id=document_id)
    allowed_by_action = {
        "ai_retrieval": policy.ai_retrieval_allowed,
        "portal_share": policy.portal_share_allowed,
        "export": policy.export_allowed,
        "notification_content": policy.notification_content_allowed,
    }
    allowed = allowed_by_action[payload.action]
    if not allowed:
        raise HTTPException(
            status_code=403,
            detail={
                "code": "ip_document_policy_denied",
                "action": payload.action,
                "reasons": policy.reasons,
            },
        )
    return IpDocumentPolicyActionResponse(
        action=payload.action,
        allowed=True,
        reasons=policy.reasons,
    )


def get_ip_document_version_for_download(
    session: Session,
    *,
    context: SessionContext,
    document_id: str,
    version_number: int,
) -> IpDocumentVersion:
    document = _document_or_404(
        session,
        context=context,
        document_id=document_id,
        allow_patent_history=True,
        include_closed_dockets=True,
    )
    return _version_or_404(session, document=document, version=version_number)


def _lock_document_name_allocator(session: Session, *, company_id: str) -> None:
    """Serialize tenant naming before any document/version row is locked."""

    company = session.scalar(
        select(Company.id).where(Company.id == company_id).with_for_update(key_share=True)
    )
    if company is None:
        raise HTTPException(status_code=404, detail="Company not found.")


def _preview_persisted_document_name(
    session: Session,
    *,
    company_id: str,
    payload: IpDocumentNamingPreviewRequest,
    conflict_seed: str,
    allocator_locked: bool = False,
    excluded_version_id: str | None = None,
    reserved_names: tuple[str, ...] = (),
) -> IpDocumentNamingPreviewResponse:
    """Allocate a tenant-unique display name with strictly bounded work.

    The old implementation loaded every historical display name and then
    passed that unbounded list into a request schema capped at 500. Production
    tenants therefore failed at document 501. Serialize allocations on the
    tenant row and probe only the at-most-65 exact candidates generated by the
    naming service; unrelated document history is never loaded.
    """

    if not allocator_locked:
        _lock_document_name_allocator(session, company_id=company_id)
    reserved = {name.casefold() for name in reserved_names}

    def name_is_taken(candidate: str) -> bool:
        if candidate.casefold() in reserved:
            return True
        statement = select(IpDocumentVersion.id).where(
            IpDocumentVersion.company_id == company_id,
            func.lower(IpDocumentVersion.display_name) == candidate.casefold(),
        )
        if excluded_version_id is not None:
            statement = statement.where(IpDocumentVersion.id != excluded_version_id)
        return session.scalar(statement.limit(1)) is not None

    return preview_ip_document_name(
        payload.model_copy(update={"existing_names": []}),
        name_is_taken=name_is_taken,
        conflict_seed=conflict_seed,
    )


def _create_link(
    session: Session,
    *,
    context: SessionContext,
    document: IpDocument,
    version_id: str | None,
    target: IpDocumentLinkTarget,
) -> IpDocumentLink:
    _validate_target(session, context=context, target=target)
    existing = session.scalar(
        select(IpDocumentLink).where(
            IpDocumentLink.document_id == document.id,
            IpDocumentLink.target_type == target.target_type,
            IpDocumentLink.target_id == target.target_id,
        )
    )
    if existing is not None:
        if version_id is not None and existing.version_id not in {None, version_id}:
            raise HTTPException(
                status_code=409,
                detail={"code": "ip_document_link_version_conflict", "link_id": existing.id},
            )
        return existing
    column_values = {
        f"{name}_id": None for name in ("docket", "application", "proceeding", "event", "deadline")
    }
    column_values[f"{target.target_type}_id"] = target.target_id
    row = IpDocumentLink(
        company_id=context.company.id,
        document_id=document.id,
        version_id=version_id,
        target_type=target.target_type,
        target_id=target.target_id,
        created_by_membership_id=context.membership.id,
        **column_values,
    )
    session.add(row)
    session.flush()
    return row


def _require_clean_upload_session(session: Session) -> None:
    # Both HTTP callers enter from read-only authentication/metadata parsing.
    # Never commit or silently discard a caller's pending work to release I/O.
    error = "IP upload requires a request-owned read-only transaction without pending writes."
    try:
        require_read_only_upload_session(session, detail=error)
    except HTTPException as exc:
        raise RuntimeError(error) from exc


def _discard_ip_upload(storage_key: str) -> None:
    try:
        delete_stored_document(storage_key)
    except Exception:
        logger.exception("Could not remove unpublished IP upload %s", storage_key)


def _store_ip_upload(
    session: Session,
    *,
    company_id: str,
    document_id: str,
    version_id: str,
    filename: str,
    stream: BinaryIO,
) -> StoredDocument:
    session.rollback()

    def preflight_quota(size: int) -> None:
        try:
            assert_storage_quota_allows_upload(
                session, company_id=company_id, matter_id=None, incoming_size_bytes=size
            )
        except StorageQuotaExceeded as exc:
            raise exc.to_http_exception() from exc
        finally:
            # Advisory only: final quota admission repeats after external I/O.
            session.rollback()

    return persist_workspace_attachment(
        company_id=company_id,
        workspace_id=document_id,
        attachment_id=version_id,
        filename=filename,
        stream=stream,
        namespace="ip-documents",
        before_store=preflight_quota,
        validate_temp_file=lambda path: reject_if_infected(path, filename=filename),
    )


def _admit_ip_upload(
    session: Session, *, context: SessionContext, company_id: str, size_bytes: int
) -> SessionContext:
    from caseops_api.services.identity import get_session_context

    with session.no_autoflush:
        # This Company NO KEY UPDATE lock also serializes tenant naming. Do not
        # upgrade it after actors: unrelated Company FK checks must stay compatible.
        try:
            assert_storage_quota_allows_upload(
                session, company_id=company_id, matter_id=None, incoming_size_bytes=size_bytes
            )
        except StorageQuotaExceeded as exc:
            raise exc.to_http_exception() from exc
        token_issued_at = context.token_issued_at
        context = _lock_ip_writer_context(
            session, context=context, required_capability="documents:upload"
        )
        context = get_session_context(
            session, context.membership.id, token_issued_at=token_issued_at
        )
        _require_document_capability(session, context=context, capability="ip:write")
    return context


def upload_ip_document(
    session: Session,
    *,
    context: SessionContext,
    metadata: IpDocumentUploadMetadata,
    filename: str,
    content_type: str | None,
    stream: BinaryIO,
) -> tuple[IpDocumentUploadResponse, str | None]:
    _require_clean_upload_session(session)
    _require_document_capability(session, context=context, capability="documents:upload")
    verify_upload(filename=filename, content_type=content_type, stream=stream)
    company_id = context.company.id
    # A tenant whose IP workspace predates default provisioning may still have
    # no taxonomy at all. Provision the defaults in their own committed unit
    # before the upload's read-only checks; a tenant with any entry is untouched.
    if ensure_default_ip_document_taxonomy(
        session,
        company_id=company_id,
        actor_membership_id=context.membership.id,
        trigger="document_upload",
    ):
        session.commit()
    _taxonomy_or_404(session, company_id=company_id, key=metadata.taxonomy_key)
    for target in metadata.links:
        _validate_target(session, context=context, target=target)
    expected_lifecycles = _upload_target_lifecycles(
        session, company_id=company_id, targets=metadata.links
    )
    document_id, version_id = str(uuid4()), str(uuid4())
    stored_key: str | None = None
    commit_attempted = False
    try:
        stored = _store_ip_upload(
            session,
            company_id=company_id,
            document_id=document_id,
            version_id=version_id,
            filename=filename,
            stream=stream,
        )
        stored_key = stored.storage_key
        context = _admit_ip_upload(
            session, context=context, company_id=company_id, size_bytes=stored.size_bytes
        )
        _lock_upload_targets(
            session,
            context=context,
            targets=metadata.links,
            expected_lifecycles=expected_lifecycles,
        )
        taxonomy = _taxonomy_or_404(session, company_id=company_id, key=metadata.taxonomy_key)
        naming = _preview_persisted_document_name(
            session,
            company_id=company_id,
            conflict_seed=document_id,
            allocator_locked=True,
            payload=metadata_to_naming_request(
                metadata,
                version=1,
                filename=filename,
                existing_names=[],
            ),
        )
        raw_title = (metadata.title or "").strip()
        title = raw_title or Path(filename).stem.strip() or "Document"
        document = IpDocument(
            id=document_id,
            company_id=company_id,
            taxonomy_entry_id=taxonomy.id,
            title=title,
            confidentiality=metadata.confidentiality,
            is_privileged=metadata.is_privileged,
            current_version=1,
            created_by_membership_id=context.membership.id,
        )
        version = IpDocumentVersion(
            id=version_id,
            company_id=company_id,
            document_id=document_id,
            version=1,
            original_filename=Path(filename).name,
            display_name=naming.resolved_name,
            storage_key=stored.storage_key,
            content_type=content_type,
            size_bytes=stored.size_bytes,
            sha256_hex=stored.sha256_hex,
            uploaded_by_membership_id=context.membership.id,
        )
        duplicate_rows = list(
            session.execute(
                select(IpDocumentVersion, IpDocument)
                .join(IpDocument, IpDocument.id == IpDocumentVersion.document_id)
                .where(
                    IpDocumentVersion.company_id == context.company.id,
                    IpDocumentVersion.id != version.id,
                    IpDocumentVersion.sha256_hex == stored.sha256_hex,
                    IpDocumentVersion.size_bytes == stored.size_bytes,
                    IpDocumentVersion.content_type == content_type,
                    IpDocument.taxonomy_entry_id == taxonomy.id,
                    # A retired document cannot be reused; the upload is new.
                    IpDocument.retired_at.is_(None),
                )
            ).all()
        )
        visible_duplicates: list[IpDocumentDuplicateCandidate] = []
        for duplicate_version, duplicate_document in duplicate_rows:
            try:
                _assert_document_targets_accessible(
                    session, context=context, document_id=duplicate_document.id
                )
            except HTTPException:
                continue
            visible_duplicates.append(
                IpDocumentDuplicateCandidate(
                    document_id=duplicate_document.id,
                    version_id=duplicate_version.id,
                    display_name=duplicate_version.display_name,
                    sha256_hex=duplicate_version.sha256_hex,
                    size_bytes=duplicate_version.size_bytes,
                    content_type=duplicate_version.content_type,
                )
            )
        if visible_duplicates:
            record_from_context(
                session,
                context,
                action="ip_document.duplicate_offered",
                target_type="ip_document_version",
                target_id=visible_duplicates[0].version_id,
                metadata={
                    "sha256_hex": stored.sha256_hex,
                    "candidate_count": len(visible_duplicates),
                    "filename_match_not_required": True,
                },
            )
            session.commit()
            _discard_ip_upload(stored.storage_key)
            stored_key = None
            return (
                IpDocumentUploadResponse(
                    outcome="duplicate_found", duplicate_candidates=visible_duplicates
                ),
                None,
            )
        session.add(document)
        session.flush()
        session.add(version)
        session.flush()
        for target in metadata.links:
            _create_link(
                session,
                context=context,
                document=document,
                version_id=version.id,
                target=target,
            )
        job = enqueue_processing_job(
            session,
            company_id=context.company.id,
            requested_by_membership_id=context.membership.id,
            target_type=DocumentProcessingTargetType.IP_DOCUMENT_VERSION,
            attachment_id=version.id,
            action=DocumentProcessingAction.INITIAL_INDEX,
        )
        record_from_context(
            session,
            context,
            action="ip_document.uploaded",
            target_type="ip_document",
            target_id=document.id,
            metadata={
                "version_id": version.id,
                "taxonomy_key": taxonomy.key,
                "sha256_hex": version.sha256_hex,
                "original_filename": version.original_filename,
                "display_name": version.display_name,
                "link_count": len(metadata.links),
                "processing_job_id": job.id,
            },
        )
        commit_attempted = True
        session.commit()
        stored_key = None
        document_record = _serialize_document(session, context=context, document=document)
        version_record = next(
            (row for row in document_record.versions if row.id == version.id), None
        )
        if version_record is None:
            raise HTTPException(
                status_code=409,
                detail="Document processing state changed. Reload this workspace.",
            )
        return (
            IpDocumentUploadResponse(
                outcome="created",
                document=document_record,
                processing_job=version_record.latest_processing_job,
            ),
            job.id,
        )
    except Exception:
        session.rollback()
        if stored_key and not commit_attempted:
            _discard_ip_upload(stored_key)
        raise


def upload_ip_document_version(
    session: Session,
    *,
    context: SessionContext,
    document_id: str,
    metadata: IpDocumentNewVersionMetadata,
    filename: str,
    content_type: str | None,
    stream: BinaryIO,
) -> tuple[IpDocumentUploadResponse, str | None]:
    _require_clean_upload_session(session)
    _require_document_capability(session, context=context, capability="documents:upload")
    verify_upload(filename=filename, content_type=content_type, stream=stream)
    company_id = context.company.id
    document = _document_or_404(session, context=context, document_id=document_id)
    _reject_retired_document(document)
    if document.current_version != metadata.expected_current_version:
        raise HTTPException(
            status_code=409,
            detail={
                "code": "ip_document_version_conflict",
                "current_version": document.current_version,
            },
        )
    expected_lifecycles = _upload_target_lifecycles(
        session,
        company_id=company_id,
        targets=_upload_document_targets(session, company_id=company_id, document_id=document_id),
    )
    version_id = str(uuid4())
    stored_key: str | None = None
    commit_attempted = False
    try:
        stored = _store_ip_upload(
            session,
            company_id=company_id,
            document_id=document_id,
            version_id=version_id,
            filename=filename,
            stream=stream,
        )
        stored_key = stored.storage_key
        context = _admit_ip_upload(
            session, context=context, company_id=company_id, size_bytes=stored.size_bytes
        )
        targets = _upload_document_targets(session, company_id=company_id, document_id=document_id)
        _lock_upload_targets(
            session, context=context, targets=targets, expected_lifecycles=expected_lifecycles
        )
        document = _document_or_404(
            session, context=context, document_id=document_id, for_update=True
        )
        _reject_retired_document(document)
        if document.current_version != metadata.expected_current_version:
            raise HTTPException(
                status_code=409,
                detail={
                    "code": "ip_document_version_conflict",
                    "current_version": document.current_version,
                },
            )
        previous = _version_or_404(
            session, document=document, version=document.current_version, for_update=True
        )
        next_version = document.current_version + 1
        taxonomy = session.get(IpDocumentTaxonomyEntry, document.taxonomy_entry_id)
        if taxonomy is None or taxonomy.company_id != company_id:
            raise HTTPException(status_code=500, detail="Document taxonomy integrity failure.")
        naming = _preview_persisted_document_name(
            session,
            company_id=company_id,
            conflict_seed=f"{document.id}:{next_version}",
            allocator_locked=True,
            payload=IpDocumentNamingPreviewRequest(
                client_code=metadata.client_code,
                asset_type=metadata.asset_type,
                mark=metadata.mark,
                jurisdiction=metadata.jurisdiction,
                application_no=metadata.application_no,
                proceeding_type=metadata.proceeding_type,
                proceeding_no=metadata.proceeding_no,
                document_type=taxonomy.key,
                document_date=metadata.document_date,
                version=next_version,
                extension=Path(filename).suffix,
                existing_names=[],
            ),
        )
        version = IpDocumentVersion(
            id=version_id,
            company_id=company_id,
            document_id=document_id,
            version=next_version,
            original_filename=Path(filename).name,
            display_name=naming.resolved_name,
            storage_key=stored.storage_key,
            content_type=content_type,
            size_bytes=stored.size_bytes,
            sha256_hex=stored.sha256_hex,
            uploaded_by_membership_id=context.membership.id,
        )
        duplicate_rows = list(
            session.execute(
                select(IpDocumentVersion, IpDocument)
                .join(IpDocument, IpDocument.id == IpDocumentVersion.document_id)
                .where(
                    IpDocumentVersion.company_id == context.company.id,
                    IpDocumentVersion.id != version.id,
                    IpDocumentVersion.sha256_hex == stored.sha256_hex,
                    IpDocumentVersion.size_bytes == stored.size_bytes,
                    IpDocumentVersion.content_type == content_type,
                    IpDocument.taxonomy_entry_id == taxonomy.id,
                    # A retired document cannot be reused; the upload is new.
                    IpDocument.retired_at.is_(None),
                )
            ).all()
        )
        visible_duplicates: list[IpDocumentDuplicateCandidate] = []
        for candidate, candidate_document in duplicate_rows:
            try:
                _assert_document_targets_accessible(
                    session, context=context, document_id=candidate_document.id
                )
            except HTTPException:
                continue
            visible_duplicates.append(
                IpDocumentDuplicateCandidate(
                    document_id=candidate.document_id,
                    version_id=candidate.id,
                    display_name=candidate.display_name,
                    sha256_hex=candidate.sha256_hex,
                    size_bytes=candidate.size_bytes,
                    content_type=candidate.content_type,
                )
            )
        if visible_duplicates:
            record_from_context(
                session,
                context,
                action="ip_document.duplicate_offered",
                target_type="ip_document_version",
                target_id=visible_duplicates[0].version_id,
                metadata={
                    "sha256_hex": stored.sha256_hex,
                    "candidate_count": len(visible_duplicates),
                    "filename_match_not_required": True,
                    "requested_document_id": document_id,
                },
            )
            session.commit()
            _discard_ip_upload(stored.storage_key)
            stored_key = None
            return (
                IpDocumentUploadResponse(
                    outcome="duplicate_found", duplicate_candidates=visible_duplicates
                ),
                None,
            )
        session.add(version)
        session.flush()
        previous.state = "superseded"
        document.current_version = next_version
        _propagate_private_document_change(
            session,
            context=context,
            document=document,
            event_type="source_changed",
            reason_code="ip_document_version_superseded",
            idempotency_key=f"ip-document-version:{document.id}:{next_version}",
        )
        job = enqueue_processing_job(
            session,
            company_id=context.company.id,
            requested_by_membership_id=context.membership.id,
            target_type=DocumentProcessingTargetType.IP_DOCUMENT_VERSION,
            attachment_id=version.id,
            action=DocumentProcessingAction.INITIAL_INDEX,
        )
        record_from_context(
            session,
            context,
            action="ip_document.version_uploaded",
            target_type="ip_document_version",
            target_id=version.id,
            metadata={
                "document_id": document.id,
                "version": next_version,
                "superseded_version_id": previous.id,
                "sha256_hex": version.sha256_hex,
                "processing_job_id": job.id,
            },
        )
        commit_attempted = True
        session.commit()
        stored_key = None
        document_record = _serialize_document(session, context=context, document=document)
        version_record = next(
            (row for row in document_record.versions if row.id == version.id), None
        )
        if version_record is None:
            raise HTTPException(
                status_code=409,
                detail="Document processing state changed. Reload this workspace.",
            )
        return (
            IpDocumentUploadResponse(
                outcome="created",
                document=document_record,
                processing_job=version_record.latest_processing_job,
            ),
            job.id,
        )
    except Exception:
        session.rollback()
        if stored_key and not commit_attempted:
            _discard_ip_upload(stored_key)
        raise


def metadata_to_naming_request(
    metadata: IpDocumentUploadMetadata,
    *,
    version: int,
    filename: str,
    existing_names: list[str],
):
    from caseops_api.schemas.ip_documents import IpDocumentNamingPreviewRequest

    return IpDocumentNamingPreviewRequest(
        client_code=metadata.client_code,
        asset_type=metadata.asset_type,
        mark=metadata.mark,
        jurisdiction=metadata.jurisdiction,
        application_no=metadata.application_no,
        proceeding_type=metadata.proceeding_type,
        proceeding_no=metadata.proceeding_no,
        document_type=metadata.taxonomy_key,
        document_date=metadata.document_date,
        version=version,
        extension=Path(filename).suffix,
        existing_names=existing_names,
    )


def add_ip_document_links(
    session: Session,
    *,
    context: SessionContext,
    document_id: str,
    payload: IpDocumentAddLinksRequest,
) -> IpDocumentRecord:
    _require_document_capability(session, context=context, capability="documents:manage")
    document = _document_or_404(session, context=context, document_id=document_id, for_update=True)
    _reject_retired_document(document)
    if document.current_version != payload.expected_current_version:
        raise HTTPException(
            status_code=409,
            detail={
                "code": "ip_document_version_conflict",
                "current_version": document.current_version,
            },
        )
    if payload.version_id is not None:
        valid_version = session.scalar(
            select(IpDocumentVersion.id).where(
                IpDocumentVersion.id == payload.version_id,
                IpDocumentVersion.company_id == context.company.id,
                IpDocumentVersion.document_id == document.id,
            )
        )
        if valid_version is None:
            raise HTTPException(status_code=404, detail="IP document version not found.")
    created: list[str] = []
    for target in payload.links:
        row = _create_link(
            session,
            context=context,
            document=document,
            version_id=payload.version_id,
            target=target,
        )
        created.append(row.id)
    _propagate_private_document_change(
        session,
        context=context,
        document=document,
        event_type="access_changed",
        reason_code="ip_document_links_changed",
        idempotency_key=(
            f"ip-document-links:{document.id}:{document.current_version}:"
            f"{hashlib.sha256('|'.join(sorted(created)).encode('utf-8')).hexdigest()}"
        ),
    )
    record_from_context(
        session,
        context,
        action="ip_document.links_added",
        target_type="ip_document",
        target_id=document.id,
        metadata={"link_ids": created, "version_id": payload.version_id},
    )
    session.commit()
    return _serialize_document(session, context=context, document=document)


def transition_ip_document_state(
    session: Session,
    *,
    context: SessionContext,
    document_id: str,
    version_number: int,
    payload: IpDocumentStateTransitionRequest,
) -> IpDocumentRecord:
    _require_document_capability(session, context=context, capability="documents:manage")
    document = _document_or_404(session, context=context, document_id=document_id, for_update=True)
    _reject_retired_document(document)
    version = _version_or_404(session, document=document, version=version_number, for_update=True)
    if (
        document.current_version != payload.expected_current_version
        or version.version != document.current_version
    ):
        raise HTTPException(
            status_code=409,
            detail={
                "code": "ip_document_version_conflict",
                "current_version": document.current_version,
            },
        )
    if version.state != payload.expected_state:
        raise HTTPException(
            status_code=409,
            detail={"code": "ip_document_state_conflict", "current_state": version.state},
        )
    if payload.target_state not in _ALLOWED_TRANSITIONS[version.state]:
        raise HTTPException(
            status_code=409,
            detail={
                "code": "ip_document_invalid_transition",
                "from_state": version.state,
                "to_state": payload.target_state,
            },
        )
    if payload.target_state in {"approved", "filed"} and not membership_has_capability(
        session, context.membership, "ip:approve"
    ):
        raise HTTPException(status_code=403, detail="Capability 'ip:approve' is required.")
    if payload.target_state in {"approved", "filed"}:
        version.locked_by_membership_id = context.membership.id
        version.locked_at = utcnow()
    version.state = payload.target_state
    session.add(version)
    _propagate_private_document_change(
        session,
        context=context,
        document=document,
        event_type="source_changed",
        reason_code="ip_document_state_changed",
        idempotency_key=(
            f"ip-document-state:{document.id}:{version.version}:"
            f"{payload.expected_state}:{payload.target_state}"
        ),
    )
    record_from_context(
        session,
        context,
        action="ip_document.state_transitioned",
        target_type="ip_document_version",
        target_id=version.id,
        metadata={
            "document_id": document.id,
            "version": version.version,
            "from_state": payload.expected_state,
            "to_state": payload.target_state,
            "locked": payload.target_state in {"approved", "filed"},
        },
    )
    session.commit()
    return _serialize_document(session, context=context, document=document)


def _bulk_material(
    session: Session,
    *,
    context: SessionContext,
    items: list[IpDocumentBulkItem],
    lock: bool,
) -> tuple[list[IpDocumentBulkPreviewItem], str]:
    _lock_document_name_allocator(session, company_id=context.company.id)
    previews: list[IpDocumentBulkPreviewItem] = []
    token_rows: list[dict[str, object]] = []
    for item in sorted(items, key=lambda row: row.document_id):
        document = _document_or_404(
            session,
            context=context,
            document_id=item.document_id,
            for_update=lock,
        )
        _reject_retired_document(document)
        taxonomy = session.get(IpDocumentTaxonomyEntry, document.taxonomy_entry_id)
        if taxonomy is None or taxonomy.key != item.expected_taxonomy_key:
            raise HTTPException(
                status_code=409,
                detail={"code": "ip_document_taxonomy_conflict", "document_id": document.id},
            )
        if document.current_version != item.expected_current_version:
            raise HTTPException(
                status_code=409,
                detail={
                    "code": "ip_document_version_conflict",
                    "document_id": document.id,
                    "current_version": document.current_version,
                },
            )
        target_taxonomy = _taxonomy_or_404(
            session, company_id=context.company.id, key=item.taxonomy_key
        )
        version = _version_or_404(
            session, document=document, version=document.current_version, for_update=lock
        )
        if version.state not in {"draft", "review", "rejected"}:
            raise HTTPException(
                status_code=409,
                detail={"code": "ip_document_locked", "document_id": document.id},
            )
        naming = item.naming.model_copy(
            update={
                "document_type": target_taxonomy.key,
                "version": version.version,
                "extension": Path(version.original_filename).suffix,
                "existing_names": [],
            }
        )
        proposed = _preview_persisted_document_name(
            session,
            company_id=context.company.id,
            payload=naming,
            conflict_seed=f"bulk:{item.document_id}:{version.version}",
            excluded_version_id=version.id,
            reserved_names=tuple(row.proposed_display_name for row in previews),
        )
        previews.append(
            IpDocumentBulkPreviewItem(
                document_id=document.id,
                taxonomy_key=target_taxonomy.key,
                current_display_name=version.display_name,
                proposed_display_name=proposed.resolved_name,
                conflict_detected=proposed.conflict_detected,
                warnings=proposed.warnings,
            )
        )
        token_rows.append(
            {
                "document_id": document.id,
                "current_version": document.current_version,
                "current_taxonomy": taxonomy.key,
                "target_taxonomy": target_taxonomy.key,
                "current_display_name": version.display_name,
                "proposed_display_name": proposed.resolved_name,
            }
        )
    token = hashlib.sha256(
        json.dumps(token_rows, sort_keys=True, separators=(",", ":")).encode("utf-8")
    ).hexdigest()
    return previews, token


def preview_ip_document_bulk_update(
    session: Session,
    *,
    context: SessionContext,
    payload: IpDocumentBulkPreviewRequest,
) -> IpDocumentBulkPreviewResponse:
    _require_document_capability(session, context=context, capability="documents:manage")
    previews, token = _bulk_material(session, context=context, items=payload.items, lock=False)
    return IpDocumentBulkPreviewResponse(
        preview_token=token,
        items=previews,
        conflict_count=sum(row.conflict_detected for row in previews),
    )


def apply_ip_document_bulk_update(
    session: Session,
    *,
    context: SessionContext,
    payload: IpDocumentBulkApplyRequest,
) -> IpDocumentListResponse:
    _require_document_capability(session, context=context, capability="documents:manage")
    previews, token = _bulk_material(session, context=context, items=payload.items, lock=True)
    if token != payload.preview_token:
        session.rollback()
        raise HTTPException(
            status_code=409,
            detail={"code": "ip_document_bulk_preview_stale"},
        )
    for preview in previews:
        document = _document_or_404(
            session,
            context=context,
            document_id=preview.document_id,
            for_update=True,
        )
        taxonomy = _taxonomy_or_404(
            session, company_id=context.company.id, key=preview.taxonomy_key
        )
        version = _version_or_404(
            session, document=document, version=document.current_version, for_update=True
        )
        document.taxonomy_entry_id = taxonomy.id
        version.display_name = preview.proposed_display_name
        session.add_all([document, version])
        _propagate_private_document_change(
            session,
            context=context,
            document=document,
            event_type="source_changed",
            reason_code="ip_document_metadata_changed",
            idempotency_key=f"ip-document-bulk:{payload.preview_token}:{document.id}",
        )
    record_from_context(
        session,
        context,
        action="ip_document.bulk_updated",
        target_type="ip_document_bulk",
        target_id=payload.preview_token,
        metadata={
            "document_ids": [row.document_id for row in previews],
            "conflict_count": sum(row.conflict_detected for row in previews),
        },
    )
    session.commit()
    return list_ip_documents(session, context=context)


def import_ip_document_aliases(
    session: Session,
    *,
    context: SessionContext,
    payload: IpDocumentAliasImportRequest,
) -> IpDocumentAliasImportResponse:
    requested: list[tuple[IpDocumentTaxonomyEntry, str, str]] = []
    seen: dict[str, str] = {}
    intra_request_duplicates: dict[str, int] = defaultdict(int)
    conflicts: list[IpDocumentAliasImportConflict] = []
    for entry_payload in payload.entries:
        entry = _taxonomy_or_404(
            session, company_id=context.company.id, key=entry_payload.taxonomy_key
        )
        for alias in entry_payload.aliases:
            normalized = _normalize_alias(alias)
            if not normalized or not has_letter(normalized):
                raise HTTPException(
                    status_code=422,
                    detail="Aliases must contain at least one letter.",
                )
            if len(alias) > 160 or len(normalized) > 160:
                raise HTTPException(
                    status_code=422,
                    detail="Aliases must be at most 160 characters.",
                )
            previous = seen.get(normalized)
            if previous is not None:
                if previous != entry.key:
                    conflicts.append(
                        IpDocumentAliasImportConflict(
                            alias=alias,
                            normalized_alias=normalized,
                            existing_taxonomy_key=previous,
                            requested_taxonomy_key=entry.key,
                        )
                    )
                else:
                    intra_request_duplicates[normalized] += 1
                continue
            seen[normalized] = entry.key
            requested.append((entry, alias, normalized))
    existing = (
        list(
            session.scalars(
                select(IpDocumentTaxonomyAlias).where(
                    IpDocumentTaxonomyAlias.company_id == context.company.id,
                    IpDocumentTaxonomyAlias.normalized_alias.in_(list(seen)),
                )
            ).all()
        )
        if seen
        else []
    )
    entries_by_id = {
        row.id: row
        for row in session.scalars(
            select(IpDocumentTaxonomyEntry).where(
                IpDocumentTaxonomyEntry.company_id == context.company.id
            )
        ).all()
    }
    existing_by_normalized = {row.normalized_alias: row for row in existing}
    unchanged = 0
    pending: list[tuple[IpDocumentTaxonomyEntry, str, str]] = []
    for entry, alias, normalized in requested:
        current = existing_by_normalized.get(normalized)
        if current is None:
            pending.append((entry, alias, normalized))
            unchanged += intra_request_duplicates.get(normalized, 0)
        elif current.taxonomy_entry_id == entry.id:
            unchanged += 1 + intra_request_duplicates.get(normalized, 0)
        else:
            conflicts.append(
                IpDocumentAliasImportConflict(
                    alias=alias,
                    normalized_alias=normalized,
                    existing_taxonomy_key=entries_by_id[current.taxonomy_entry_id].key,
                    requested_taxonomy_key=entry.key,
                )
            )
    if conflicts and not payload.dry_run:
        raise HTTPException(
            status_code=409,
            detail={
                "code": "ip_document_alias_import_conflict",
                "conflicts": [row.model_dump() for row in conflicts],
            },
        )
    if not payload.dry_run:
        for entry, alias, normalized in pending:
            session.add(
                IpDocumentTaxonomyAlias(
                    company_id=context.company.id,
                    taxonomy_entry_id=entry.id,
                    alias=alias,
                    normalized_alias=normalized,
                    source="law_firm_import",
                    created_by_membership_id=context.membership.id,
                )
            )
        record_from_context(
            session,
            context,
            action="ip_document_taxonomy.aliases_imported",
            target_type="ip_document_taxonomy",
            target_id=context.company.id,
            metadata={
                "taxonomy_version": TAXONOMY_VERSION,
                "imported_count": len(pending),
                "unchanged_count": unchanged,
            },
        )
        session.commit()
    return IpDocumentAliasImportResponse(
        dry_run=payload.dry_run,
        imported_count=len(pending),
        unchanged_count=unchanged,
        conflicts=conflicts,
    )


__all__ = [
    "add_ip_document_links",
    "apply_ip_document_bulk_update",
    "assert_ip_document_access",
    "authorize_ip_document_action",
    "docket_scoped_document_links",
    "get_accessible_ip_document_ids",
    "get_ip_document",
    "get_ip_document_policies",
    "get_ip_document_policy",
    "get_ip_document_version_for_download",
    "import_ip_document_aliases",
    "list_ip_documents",
    "list_linked_ip_documents",
    "metadata_to_naming_request",
    "preview_ip_document_bulk_update",
    "transition_ip_document_state",
    "upload_ip_document",
    "upload_ip_document_version",
]
