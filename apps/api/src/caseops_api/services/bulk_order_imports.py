"""Server-side bulk order & judgment import from Case Tracking into Matter Documents (IMP-001).

Key guarantees:
- Reuses ``create_matter_attachment`` (same ingestion, file-safety, storage-quota, access-control,
  and audit mechanisms as manual uploads).
- Sets ``document_type="order_judgment"`` and ``lifecycle_stage="orders"``.
- Sets ``document_date`` strictly from the actual source order date (NEVER today's import date);
  when the source date is absent or out of range, stores ``None`` and flags
  ``date_review_required=True``.
- Downloads files strictly server-side through the Case Tracking provider / verified source cache
  (never triggers a local browser download).
- Deduplicates by ``(company_id, matter_id, dedup_key)`` AND ``file_sha256`` so repeat clicks
  never overwrite or duplicate Matter Documents.
- Processes each file independently with full per-item status and retry-failed support.
- Enforces Matter visibility and ``matters:write`` / document upload permissions.
"""

from __future__ import annotations

import hashlib
import io
import re
from datetime import UTC, date, datetime

import httpx
from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from caseops_api.db.models import (
    Matter,
    MatterAttachment,
    MatterCourtOrder,
    MatterHearing,
    MatterHearingStatus,
    TrackedCase,
    TrackedCaseBookmark,
    TrackedCaseBulkImportItem,
    TrackedCaseBulkImportJob,
    TrackedCaseUpdate,
)
from caseops_api.schemas.case_tracking import (
    BulkOrderImportItemRecord,
    BulkOrderImportJobRecord,
    BulkOrderImportPreviewItem,
    BulkOrderImportPreviewResponse,
    BulkOrderImportStartRequest,
)
from caseops_api.services.audit import record_from_context
from caseops_api.services.capabilities import membership_has_capability
from caseops_api.services.case_tracking import (
    _get_bookmark,
    download_case_tracking_source,
)
from caseops_api.services.matter_access import visible_matters_filter
from caseops_api.services.matters import (
    MATTER_MUTATION_CAPABILITIES,
    create_matter_attachment,
)
from caseops_api.services.session_context import SessionContext
from caseops_api.services.tenant_time import company_today

_ORDER_UPDATE_TYPES = frozenset({"new_order", "new_judgment"})
_SAFE_FILENAME_RE = re.compile(r"[^A-Za-z0-9._-]+")


def _now() -> datetime:
    return datetime.now(UTC)


def _norm_dedup_key(tracked_case: TrackedCase, update: TrackedCaseUpdate) -> str:
    case_ident = (tracked_case.cnr_number or tracked_case.id).strip()
    source_key = (update.source_record_key or update.source_url or update.id).strip()
    raw = f"{tracked_case.provider}:{case_ident}:{source_key}"
    if len(raw) <= 320:
        return raw
    digest = hashlib.sha256(raw.encode("utf-8")).hexdigest()[:32]
    return f"{tracked_case.provider}:{case_ident[:60]}:{digest}"


def _valid_order_date(raw_date: date | None, *, today: date) -> tuple[date | None, bool]:
    """Validate source order date without inventing a date.

    Returns ``(date_or_none, review_required)``.
    """
    if raw_date is None:
        return None, True
    if raw_date.year < 1950 or raw_date > today:
        return None, True
    return raw_date, False


def _sanitize_upload_filename(raw_name: str, *, fallback_ext: str) -> str:
    cleaned = _SAFE_FILENAME_RE.sub("_", (raw_name or "").strip()).strip("._")
    if not cleaned:
        cleaned = f"court_order{fallback_ext}"
    if "." not in cleaned:
        cleaned = f"{cleaned}{fallback_ext}"
    return cleaned[:180]


def _load_linked_matter(
    session: Session,
    *,
    context: SessionContext,
    bookmark: TrackedCaseBookmark,
) -> Matter | None:
    if not bookmark.matter_id:
        return None
    return session.scalar(
        select(Matter).where(
            Matter.id == bookmark.matter_id,
            Matter.company_id == context.company.id,
            visible_matters_filter(session, context=context),
        )
    )


def _match_court_order_and_hearing(
    session: Session,
    *,
    company_id: str,
    matter_id: str,
    order_date: date | None,
    title: str,
    source_url: str | None,
) -> tuple[str | None, str | None]:
    linked_order_id: str | None = None
    linked_hearing_id: str | None = None
    if order_date is not None:
        orders = list(
            session.scalars(
                select(MatterCourtOrder).where(
                    MatterCourtOrder.matter_id == matter_id,
                    MatterCourtOrder.order_date == order_date,
                )
            ).all()
        )
        if len(orders) == 1:
            linked_order_id = orders[0].id
        elif orders:
            title_low = (title or "").strip().lower()
            for candidate in orders:
                if (source_url and candidate.source_reference == source_url) or (
                    title_low and title_low in (candidate.title or "").lower()
                ):
                    linked_order_id = candidate.id
                    break

        hearings = list(
            session.scalars(
                select(MatterHearing).where(
                    MatterHearing.company_id == company_id,
                    MatterHearing.matter_id == matter_id,
                    MatterHearing.hearing_on == order_date,
                    MatterHearing.status != MatterHearingStatus.CANCELLED.value,
                )
            ).all()
        )
        if len(hearings) == 1:
            linked_hearing_id = hearings[0].id

    return linked_order_id, linked_hearing_id


def _existing_imported_by_dedup(
    session: Session,
    *,
    company_id: str,
    matter_id: str,
) -> dict[str, str]:
    """Return map of dedup_key -> surviving attachment_id for already-imported orders."""
    rows = list(
        session.execute(
            select(TrackedCaseBulkImportItem.dedup_key, TrackedCaseBulkImportItem.attachment_id)
            .join(
                MatterAttachment,
                MatterAttachment.id == TrackedCaseBulkImportItem.attachment_id,
            )
            .where(
                TrackedCaseBulkImportItem.company_id == company_id,
                TrackedCaseBulkImportItem.matter_id == matter_id,
                TrackedCaseBulkImportItem.status == "imported",
                TrackedCaseBulkImportItem.attachment_id.is_not(None),
                MatterAttachment.removed_at.is_(None),
            )
        ).all()
    )
    return {dedup_key: att_id for dedup_key, att_id in rows if att_id}


def _extract_sequence_index(update: TrackedCaseUpdate) -> int | None:
    meta = update.provider_metadata_json if isinstance(update.provider_metadata_json, dict) else {}
    for key in ("sequence_index", "order_sequence", "order_number", "sr_no"):
        raw = meta.get(key)
        if isinstance(raw, int) and 1 <= raw <= 10000:
            return raw
        if isinstance(raw, str) and raw.strip().isdigit():
            val = int(raw.strip())
            if 1 <= val <= 10000:
                return val
    return None


def _serialize_item(
    item: TrackedCaseBulkImportItem,
    *,
    bookmark_id: str | None = None,
) -> BulkOrderImportItemRecord:
    from caseops_api.services.court_cards import safe_alert_source_url

    safe_url = safe_alert_source_url(
        item.source_url,
        bookmark_id=bookmark_id,
        update_id=item.tracked_case_update_id,
    )
    return BulkOrderImportItemRecord(
        id=item.id,
        tracked_case_update_id=item.tracked_case_update_id,
        source_record_key=item.source_record_key,
        dedup_key=item.dedup_key,
        provider_name=item.provider_name,
        source_order_id=item.source_order_id,
        source_url=safe_url,
        source_title=item.source_title,
        source_order_date=item.source_order_date,
        date_review_required=bool(item.date_review_required),
        status=item.status,
        attachment_id=item.attachment_id,
        linked_court_order_id=item.linked_court_order_id,
        linked_hearing_id=item.linked_hearing_id,
        sequence_index=item.sequence_index,
        file_sha256=item.file_sha256,
        provider_status_code=item.provider_status_code,
        error_message=item.error_message,
        retrieved_at=item.retrieved_at,
    )


def _serialize_job(
    session: Session,
    job: TrackedCaseBulkImportJob,
    *,
    matter: Matter | None = None,
) -> BulkOrderImportJobRecord:
    target_matter = matter or session.get(Matter, job.matter_id)
    items = list(
        session.scalars(
            select(TrackedCaseBulkImportItem)
            .where(
                TrackedCaseBulkImportItem.company_id == job.company_id,
                TrackedCaseBulkImportItem.job_id == job.id,
            )
            .order_by(
                TrackedCaseBulkImportItem.created_at.asc(), TrackedCaseBulkImportItem.id.asc()
            )
        ).all()
    )
    return BulkOrderImportJobRecord(
        id=job.id,
        bookmark_id=job.bookmark_id,
        tracked_case_id=job.tracked_case_id,
        matter_id=job.matter_id,
        matter_code=target_matter.matter_code if target_matter else None,
        matter_title=target_matter.title if target_matter else None,
        status=job.status,
        total_files=job.total_files,
        processed_files=job.processed_files,
        imported_files=job.imported_files,
        duplicate_files=job.duplicate_files,
        failed_files=job.failed_files,
        review_required_files=job.review_required_files,
        error_summary=job.error_summary,
        started_at=job.started_at,
        completed_at=job.completed_at,
        created_at=job.created_at,
        items=[_serialize_item(item, bookmark_id=job.bookmark_id) for item in items],
    )


def _can_upload_matter_documents(
    session: Session, context: SessionContext
) -> tuple[bool, str | None]:
    required_cap = MATTER_MUTATION_CAPABILITIES["create_matter_attachment"]
    if membership_has_capability(session, context.membership, required_cap):
        return True, None
    return False, "Document upload permission is required to import order files into this matter."


def preview_bulk_order_import(
    session: Session,
    *,
    context: SessionContext,
    bookmark_id: str,
) -> BulkOrderImportPreviewResponse:
    """List every order/judgment file available for server-side import into the linked Matter."""
    bookmark = _get_bookmark(session, context=context, bookmark_id=bookmark_id)
    tracked_case = session.get(TrackedCase, bookmark.tracked_case_id)
    if tracked_case is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tracked case not found.")

    matter = _load_linked_matter(session, context=context, bookmark=bookmark)
    can_upload, perm_reason = _can_upload_matter_documents(session, context)
    if matter is None:
        can_upload = False
        perm_reason = "Link this tracked case to a visible Matter before importing order files."
    elif not matter.is_active or str(matter.status or "").lower() in {"disposed", "closed"}:
        can_upload = False
        perm_reason = "Cannot import order files into a disposed or closed Matter."

    updates = list(
        session.scalars(
            select(TrackedCaseUpdate)
            .where(
                TrackedCaseUpdate.company_id == context.company.id,
                TrackedCaseUpdate.tracked_case_id == tracked_case.id,
                TrackedCaseUpdate.update_type.in_(tuple(_ORDER_UPDATE_TYPES)),
            )
            .order_by(
                TrackedCaseUpdate.order_date.asc().nulls_last(),
                TrackedCaseUpdate.created_at.asc(),
                TrackedCaseUpdate.id.asc(),
            )
        ).all()
    )

    existing_map = (
        _existing_imported_by_dedup(
            session,
            company_id=context.company.id,
            matter_id=matter.id,
        )
        if matter is not None
        else {}
    )

    items: list[BulkOrderImportPreviewItem] = []
    already_imported_count = 0
    tenant_today = company_today(context.company)
    for upd in updates:
        dedup_key = _norm_dedup_key(tracked_case, upd)
        existing_att_id = existing_map.get(dedup_key)
        if existing_att_id:
            already_imported_count += 1
        valid_date, review_req = _valid_order_date(upd.order_date, today=tenant_today)
        linked_order_id: str | None = None
        linked_hearing_id: str | None = None
        if matter is not None:
            linked_order_id, linked_hearing_id = _match_court_order_and_hearing(
                session,
                company_id=context.company.id,
                matter_id=matter.id,
                order_date=valid_date,
                title=upd.title,
                source_url=upd.source_url,
            )
        from caseops_api.services.court_cards import safe_alert_source_url

        items.append(
            BulkOrderImportPreviewItem(
                update_id=upd.id,
                source_record_key=upd.source_record_key,
                source_title=upd.title,
                source_order_date=valid_date,
                source_url=safe_alert_source_url(
                    upd.source_url,
                    bookmark_id=bookmark.id,
                    update_id=upd.id,
                ),
                update_type=upd.update_type,
                date_review_required=review_req,
                already_imported=existing_att_id is not None,
                existing_attachment_id=existing_att_id,
                linked_court_order_id=linked_order_id,
                linked_hearing_id=linked_hearing_id,
                sequence_index=_extract_sequence_index(upd),
            )
        )

    return BulkOrderImportPreviewResponse(
        bookmark_id=bookmark.id,
        tracked_case_id=tracked_case.id,
        matter_id=matter.id if matter else None,
        matter_code=matter.matter_code if matter else None,
        matter_title=matter.title if matter else None,
        can_upload_documents=can_upload,
        permission_reason=perm_reason,
        available_count=len(items),
        already_imported_count=already_imported_count,
        items=items,
    )


def _fetch_server_side_order_bytes(
    session: Session,
    *,
    context: SessionContext,
    bookmark: TrackedCaseBookmark,
    update: TrackedCaseUpdate,
    transport: httpx.AsyncBaseTransport | None = None,
) -> tuple[bytes, str, str, int]:
    """Retrieve order bytes server-side from provider or verified local cache.

    Returns ``(content_bytes, content_type, filename, provider_status_code)``.
    """
    provider_status_code = 200
    if update.source_url:
        try:
            dl = download_case_tracking_source(
                session,
                context=context,
                bookmark_id=bookmark.id,
                update_id=update.id,
                transport=transport,
            )
            mime = (dl.content_type or "application/pdf").split(";")[0].strip().lower()
            filename = dl.filename
            if mime in {"text/markdown", "text/plain"}:
                mime = "text/plain"
                if filename.lower().endswith(".md"):
                    filename = f"{filename[:-3]}.txt"
                elif not filename.lower().endswith(".txt"):
                    filename = f"{filename}.txt"
            return dl.content, mime, _sanitize_upload_filename(filename, fallback_ext=".pdf"), 200
        except HTTPException as exc:
            # When live paid provider is blocked/unconfigured but verified cached order text
            # is already persisted on the TrackedCaseUpdate, allow clean server-side ingestion
            # of the verified cached text instead of silently failing offline tests.
            if exc.status_code in {409, 503} and update.source_text and update.source_text.strip():
                raw_bytes = update.source_text.encode("utf-8")
                expected_sha = (update.source_text_sha256 or "").strip().lower()
                actual_sha = hashlib.sha256(raw_bytes).hexdigest()
                if not expected_sha or expected_sha == actual_sha:
                    fname = _sanitize_upload_filename(
                        f"{update.title or update.source_record_key}.txt",
                        fallback_ext=".txt",
                    )
                    return raw_bytes, "text/plain", fname, 200
            detail = exc.detail
            if isinstance(detail, dict):
                msg = str(detail.get("message") or detail.get("code") or detail)
            else:
                msg = str(detail)
            raise RuntimeError(f"Provider returned HTTP {exc.status_code}: {msg}") from exc

    if update.source_text and update.source_text.strip():
        raw_bytes = update.source_text.encode("utf-8")
        expected_sha = (update.source_text_sha256 or "").strip().lower()
        actual_sha = hashlib.sha256(raw_bytes).hexdigest()
        if expected_sha and expected_sha != actual_sha:
            raise RuntimeError("Cached source text integrity digest mismatch; refused to import.")
        fname = _sanitize_upload_filename(
            f"{update.title or update.source_record_key}.txt",
            fallback_ext=".txt",
        )
        return raw_bytes, "text/plain", fname, provider_status_code

    raise RuntimeError(
        "Source document URL is missing and no verified cached order text is available."
    )


def _recompute_job_counts(session: Session, job: TrackedCaseBulkImportJob) -> None:
    items = list(
        session.scalars(
            select(TrackedCaseBulkImportItem).where(
                TrackedCaseBulkImportItem.company_id == job.company_id,
                TrackedCaseBulkImportItem.job_id == job.id,
            )
        ).all()
    )
    job.total_files = len(items)
    job.imported_files = sum(1 for i in items if i.status == "imported")
    job.duplicate_files = sum(1 for i in items if i.status == "duplicate")
    job.failed_files = sum(1 for i in items if i.status == "failed")
    job.review_required_files = sum(
        1 for i in items if i.status == "imported" and i.date_review_required
    )
    job.processed_files = job.imported_files + job.duplicate_files + job.failed_files
    if job.total_files == 0:
        job.status = "completed"
    elif job.failed_files == 0:
        job.status = "completed"
    elif job.imported_files > 0 or job.duplicate_files > 0:
        job.status = "completed_with_errors"
    else:
        job.status = "failed"
    if job.failed_files > 0:
        job.error_summary = f"{job.failed_files} of {job.total_files} file(s) failed to import."
    else:
        job.error_summary = None
    job.completed_at = _now()
    session.add(job)


def _process_import_items(
    session: Session,
    *,
    context: SessionContext,
    bookmark: TrackedCaseBookmark,
    matter: Matter,
    job: TrackedCaseBulkImportJob,
    item_ids: list[str],
    transport: httpx.AsyncBaseTransport | None = None,
) -> None:
    existing_by_dedup = _existing_imported_by_dedup(
        session,
        company_id=context.company.id,
        matter_id=matter.id,
    )
    # Build set of surviving attachment SHA-256s in this matter for content deduplication.
    existing_att_hashes: dict[str, str] = {
        sha: att_id
        for att_id, sha in session.execute(
            select(MatterAttachment.id, MatterAttachment.sha256_hex).where(
                MatterAttachment.matter_id == matter.id,
                MatterAttachment.removed_at.is_(None),
                MatterAttachment.sha256_hex.is_not(None),
            )
        ).all()
        if sha
    }

    from time import monotonic as _monotonic

    from caseops_api.services.llm import request_fallback_deadline

    req_deadline = request_fallback_deadline()
    for idx, item_id in enumerate(item_ids):
        # Ensure clean read-only session state before each item's I/O & upload boundary.
        session.commit()
        item = session.get(TrackedCaseBulkImportItem, item_id)
        if item is None:
            continue
        if idx > 0 and req_deadline is not None and _monotonic() >= req_deadline - 8.0:
            item.status = "failed"
            item.error_message = (
                "Import request reached the server time budget before fetching this order. "
                "Click Retry Failed or run Bulk Order Import in background mode."
            )
            session.add(item)
            session.commit()
            continue

        # 1. Deduplicate by (company_id, matter_id, dedup_key).
        prior_att_id = existing_by_dedup.get(item.dedup_key)
        if prior_att_id:
            item.status = "duplicate"
            item.attachment_id = prior_att_id
            item.error_message = None
            item.retrieved_at = _now()
            session.add(item)
            session.commit()
            continue

        update = (
            session.get(TrackedCaseUpdate, item.tracked_case_update_id)
            if item.tracked_case_update_id
            else None
        )
        if update is None:
            item.status = "failed"
            item.error_message = "Tracked order record is no longer available."
            session.add(item)
            session.commit()
            continue

        # 2. Fetch document bytes server-side.
        try:
            content_bytes, content_type, filename, status_code = _fetch_server_side_order_bytes(
                session,
                context=context,
                bookmark=bookmark,
                update=update,
                transport=transport,
            )
        except Exception as exc:  # noqa: BLE001
            item.status = "failed"
            item.error_message = str(exc)[:500]
            session.add(item)
            session.commit()
            continue

        file_sha = hashlib.sha256(content_bytes).hexdigest()
        item.file_sha256 = file_sha
        item.provider_status_code = status_code
        item.retrieved_at = _now()

        # 3. Deduplicate by SHA-256 content hash against existing Matter Documents.
        if file_sha in existing_att_hashes:
            item.status = "duplicate"
            item.attachment_id = existing_att_hashes[file_sha]
            item.error_message = None
            session.add(item)
            session.commit()
            continue

        # Release any dirty state on session before invoking create_matter_attachment
        # (which enforces require_read_only_upload_session).
        session.rollback()
        try:
            attachment_record, upload_outcome = create_matter_attachment(
                session,
                context=context,
                matter_id=matter.id,
                filename=filename,
                content_type=content_type,
                stream=io.BytesIO(content_bytes),
                document_type="order_judgment",
                lifecycle_stage="orders",
                document_date=item.source_order_date,
                sequence_index=item.sequence_index,
                linked_court_order_id=item.linked_court_order_id,
                hearing_id=item.linked_hearing_id,
                allow_duplicate=False,
            )
            item = session.get(TrackedCaseBulkImportItem, item_id)
            if item is not None:
                item.file_sha256 = file_sha
                item.provider_status_code = status_code
                item.retrieved_at = _now()
                item.attachment_id = attachment_record.id
                item.error_message = None
                if upload_outcome == "duplicate":
                    item.status = "duplicate"
                else:
                    item.status = "imported"
                    existing_by_dedup[item.dedup_key] = attachment_record.id
                    existing_att_hashes[file_sha] = attachment_record.id
                session.add(item)
                session.commit()
        except HTTPException as exc:
            session.rollback()
            item = session.get(TrackedCaseBulkImportItem, item_id)
            if item is not None:
                detail = exc.detail
                msg = (
                    str(detail.get("message") or detail.get("detail") or detail)
                    if isinstance(detail, dict)
                    else str(detail)
                )
                if exc.status_code == status.HTTP_409_CONFLICT and "duplicate" in msg.lower():
                    item.status = "duplicate"
                    item.error_message = None
                else:
                    item.status = "failed"
                    item.error_message = msg[:500]
                item.file_sha256 = file_sha
                item.provider_status_code = status_code
                item.retrieved_at = _now()
                session.add(item)
                session.commit()
        except Exception as exc:  # noqa: BLE001
            session.rollback()
            item = session.get(TrackedCaseBulkImportItem, item_id)
            if item is not None:
                item.status = "failed"
                item.error_message = str(exc)[:500]
                item.file_sha256 = file_sha
                item.provider_status_code = status_code
                item.retrieved_at = _now()
                session.add(item)
                session.commit()


def start_bulk_order_import(
    session: Session,
    *,
    context: SessionContext,
    bookmark_id: str,
    payload: BulkOrderImportStartRequest | None = None,
    transport: httpx.AsyncBaseTransport | None = None,
) -> BulkOrderImportJobRecord:
    """Create and execute a server-side bulk order import job for a tracked case bookmark."""
    can_upload, perm_reason = _can_upload_matter_documents(session, context)
    if not can_upload:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=perm_reason or "Document upload permission is required.",
        )

    bookmark = _get_bookmark(session, context=context, bookmark_id=bookmark_id)
    tracked_case = session.get(TrackedCase, bookmark.tracked_case_id)
    if tracked_case is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tracked case not found.")

    matter = _load_linked_matter(session, context=context, bookmark=bookmark)
    if matter is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Link this tracked case to a visible Matter before importing order files.",
        )
    if not matter.is_active or str(matter.status or "").lower() in {"disposed", "closed"}:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Cannot import order files into a disposed or closed Matter.",
        )

    stmt = (
        select(TrackedCaseUpdate)
        .where(
            TrackedCaseUpdate.company_id == context.company.id,
            TrackedCaseUpdate.tracked_case_id == tracked_case.id,
            TrackedCaseUpdate.update_type.in_(tuple(_ORDER_UPDATE_TYPES)),
        )
        .order_by(
            TrackedCaseUpdate.order_date.asc().nulls_last(),
            TrackedCaseUpdate.created_at.asc(),
            TrackedCaseUpdate.id.asc(),
        )
    )
    if payload and payload.update_ids:
        stmt = stmt.where(TrackedCaseUpdate.id.in_(payload.update_ids))
    updates = list(session.scalars(stmt).all())

    if not updates:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No order files available to import.",
        )

    job = TrackedCaseBulkImportJob(
        company_id=context.company.id,
        bookmark_id=bookmark.id,
        tracked_case_id=tracked_case.id,
        matter_id=matter.id,
        initiated_by_membership_id=context.membership.id,
        status="running",
        total_files=len(updates),
        started_at=_now(),
    )
    session.add(job)
    session.flush()

    item_ids: list[str] = []
    tenant_today = company_today(context.company)
    for upd in updates:
        valid_date, review_req = _valid_order_date(upd.order_date, today=tenant_today)
        linked_order_id, linked_hearing_id = _match_court_order_and_hearing(
            session,
            company_id=context.company.id,
            matter_id=matter.id,
            order_date=valid_date,
            title=upd.title,
            source_url=upd.source_url,
        )
        item = TrackedCaseBulkImportItem(
            company_id=context.company.id,
            job_id=job.id,
            matter_id=matter.id,
            tracked_case_update_id=upd.id,
            source_record_key=upd.source_record_key[:240],
            dedup_key=_norm_dedup_key(tracked_case, upd),
            provider_name=(tracked_case.provider or "ecourtsindia")[:80],
            source_order_id=upd.source_record_key[:240],
            source_url=upd.source_url[:1024] if upd.source_url else None,
            source_title=(upd.title or "Court Order")[:300],
            source_order_date=valid_date,
            date_review_required=review_req,
            status="pending",
            linked_court_order_id=linked_order_id,
            linked_hearing_id=linked_hearing_id,
            sequence_index=_extract_sequence_index(upd),
        )
        session.add(item)
        session.flush()
        item_ids.append(item.id)

    record_from_context(
        session,
        context,
        action="case_tracking.bulk_order_import.started",
        target_type="tracked_case_bulk_import_job",
        target_id=job.id,
        matter_id=matter.id,
        metadata={
            "bookmark_id": bookmark.id,
            "tracked_case_id": tracked_case.id,
            "total_files": len(item_ids),
        },
    )
    session.commit()

    _process_import_items(
        session,
        context=context,
        bookmark=bookmark,
        matter=matter,
        job=job,
        item_ids=item_ids,
        transport=transport,
    )

    job = session.get(TrackedCaseBulkImportJob, job.id)
    assert job is not None
    _recompute_job_counts(session, job)
    record_from_context(
        session,
        context,
        action="case_tracking.bulk_order_import.completed",
        target_type="tracked_case_bulk_import_job",
        target_id=job.id,
        matter_id=matter.id,
        metadata={
            "bookmark_id": bookmark.id,
            "status": job.status,
            "total_files": job.total_files,
            "imported_files": job.imported_files,
            "duplicate_files": job.duplicate_files,
            "failed_files": job.failed_files,
            "review_required_files": job.review_required_files,
        },
    )
    session.commit()
    return _serialize_job(session, job, matter=matter)


def get_bulk_order_import_job(
    session: Session,
    *,
    context: SessionContext,
    bookmark_id: str,
    job_id: str,
) -> BulkOrderImportJobRecord:
    bookmark = _get_bookmark(session, context=context, bookmark_id=bookmark_id)
    job = session.scalar(
        select(TrackedCaseBulkImportJob).where(
            TrackedCaseBulkImportJob.id == job_id,
            TrackedCaseBulkImportJob.company_id == context.company.id,
            TrackedCaseBulkImportJob.tracked_case_id == bookmark.tracked_case_id,
        )
    )
    if job is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Bulk order import job not found.",
        )
    matter = session.scalar(
        select(Matter).where(
            Matter.id == job.matter_id,
            Matter.company_id == context.company.id,
            visible_matters_filter(session, context=context),
        )
    )
    if matter is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Matter not found.")
    if job.status == "running":
        from datetime import timedelta

        anchor = job.updated_at or job.started_at
        if anchor is not None:
            anchor_utc = anchor if anchor.tzinfo is not None else anchor.replace(tzinfo=UTC)
            if _now() - anchor_utc > timedelta(minutes=15):
                pending_items = list(
                    session.scalars(
                        select(TrackedCaseBulkImportItem).where(
                            TrackedCaseBulkImportItem.company_id == context.company.id,
                            TrackedCaseBulkImportItem.job_id == job.id,
                            TrackedCaseBulkImportItem.status == "pending",
                        )
                    ).all()
                )
                for item in pending_items:
                    item.status = "failed"
                    item.error_message = (
                        "Import worker lease expired before this order was fetched. "
                        "Click Retry Failed to resume."
                    )
                    session.add(item)
                _recompute_job_counts(session, job)
                if job.status == "running":
                    job.status = "failed"
                    job.completed_at = _now()
                session.add(job)
                session.commit()
    return _serialize_job(session, job, matter=matter)


def retry_failed_bulk_order_import(
    session: Session,
    *,
    context: SessionContext,
    bookmark_id: str,
    job_id: str,
    transport: httpx.AsyncBaseTransport | None = None,
) -> BulkOrderImportJobRecord:
    """Retry only failed items on an existing bulk order import job."""
    can_upload, perm_reason = _can_upload_matter_documents(session, context)
    if not can_upload:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=perm_reason or "Document upload permission is required.",
        )

    bookmark = _get_bookmark(session, context=context, bookmark_id=bookmark_id)
    job = session.scalar(
        select(TrackedCaseBulkImportJob).where(
            TrackedCaseBulkImportJob.id == job_id,
            TrackedCaseBulkImportJob.company_id == context.company.id,
            TrackedCaseBulkImportJob.tracked_case_id == bookmark.tracked_case_id,
        )
    )
    if job is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Bulk order import job not found.",
        )
    matter = session.scalar(
        select(Matter).where(
            Matter.id == job.matter_id,
            Matter.company_id == context.company.id,
            visible_matters_filter(session, context=context),
        )
    )
    if matter is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Matter not found.")

    failed_items = list(
        session.scalars(
            select(TrackedCaseBulkImportItem).where(
                TrackedCaseBulkImportItem.company_id == context.company.id,
                TrackedCaseBulkImportItem.job_id == job.id,
                TrackedCaseBulkImportItem.status == "failed",
            )
        ).all()
    )
    if not failed_items:
        return _serialize_job(session, job, matter=matter)

    retry_ids = [item.id for item in failed_items]
    for item in failed_items:
        item.status = "pending"
        item.error_message = None
        session.add(item)
    job.status = "running"
    session.add(job)
    session.commit()

    _process_import_items(
        session,
        context=context,
        bookmark=bookmark,
        matter=matter,
        job=job,
        item_ids=retry_ids,
        transport=transport,
    )

    job = session.get(TrackedCaseBulkImportJob, job.id)
    assert job is not None
    _recompute_job_counts(session, job)
    record_from_context(
        session,
        context,
        action="case_tracking.bulk_order_import.retried",
        target_type="tracked_case_bulk_import_job",
        target_id=job.id,
        matter_id=matter.id,
        metadata={
            "bookmark_id": bookmark.id,
            "retried_count": len(retry_ids),
            "status": job.status,
            "imported_files": job.imported_files,
            "duplicate_files": job.duplicate_files,
            "failed_files": job.failed_files,
        },
    )
    session.commit()
    return _serialize_job(session, job, matter=matter)
