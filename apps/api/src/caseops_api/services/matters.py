from __future__ import annotations

import hashlib
import hmac
import io
import json
import logging
import zipfile
from datetime import UTC, date, datetime, time, timedelta
from typing import Any, BinaryIO, NamedTuple
from uuid import uuid4

from defusedxml import DefusedXmlException
from defusedxml import ElementTree as DefusedET
from fastapi import HTTPException, status
from sqlalchemy import and_, exists, func, or_, select, text
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.exc import OperationalError, ProgrammingError
from sqlalchemy.orm import (
    Session,
    joinedload,
    lazyload,
    raiseload,
    selectinload,
)

from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    AuditResult,
    CalendarEventSync,
    CalendarEventSyncStatus,
    CompanyMembership,
    Court,
    DocumentProcessingAction,
    DocumentProcessingJob,
    DocumentProcessingJobStatus,
    DocumentProcessingTargetType,
    ForumCatalogEntry,
    HearingReminder,
    HearingReminderStatus,
    InvoiceStatus,
    IpDocketRecord,
    Matter,
    MatterActivity,
    MatterAttachment,
    MatterBillingProfile,
    MatterCauseListEntry,
    MatterCourtOrder,
    MatterCourtSyncJob,
    MatterCourtSyncJobStatus,
    MatterCourtSyncRun,
    MatterDeadline,
    MatterDeadlineStatus,
    MatterHearing,
    MatterHearingStatus,
    MatterInvoice,
    MatterInvoiceLineItem,
    MatterInvoicePaymentAttempt,
    MatterNextHearingSource,
    MatterNextHearingSuggestion,
    MatterNextHearingSuggestionStatus,
    MatterNote,
    MatterProceedingSignal,
    MatterStatus,
    MatterStayStatus,
    MatterTag,
    MatterTagAssignment,
    MatterTask,
    MatterTaskStatus,
    MatterTimeEntry,
    NotificationDeliveryIntent,
    NotificationDeliveryStatus,
    Team,
    TeamMembership,
    UserMatterRecentView,
    utcnow,
)
from caseops_api.schemas.billing import (
    InvoiceCreateRequest,
    InvoiceLineItemRecord,
    InvoicePaymentAttemptRecord,
    InvoiceRecord,
    TimeEntryCreateRequest,
    TimeEntryRecord,
)
from caseops_api.schemas.document_processing import DocumentProcessingJobRecord
from caseops_api.schemas.matter_tags import MatterTagRecord
from caseops_api.schemas.matters import (
    MATTER_CODE_ERROR,
    MAX_MATTER_LIST_TAGS,
    MatterActivityRecord,
    MatterAttachmentMetadataUpdateRequest,
    MatterAttachmentPreviewResponse,
    MatterAttachmentRecord,
    MatterCauseListEntryRecord,
    MatterCountBucket,
    MatterCourtOrderCreateRequest,
    MatterCourtOrderRecord,
    MatterCourtOrderUpdateRequest,
    MatterCourtSyncImportRequest,
    MatterCourtSyncJobRecord,
    MatterCourtSyncRunRecord,
    MatterCreateRequest,
    MatterDashboardSummaryResponse,
    MatterHearingCreateRequest,
    MatterHearingFollowUpResponse,
    MatterHearingPortfolioResponse,
    MatterHearingRecord,
    MatterLifecycleStatusRequest,
    MatterListFilters,
    MatterListResponse,
    MatterNoteCreateRequest,
    MatterNoteRecord,
    MatterPortfolioHealthResponse,
    MatterRecord,
    MatterTaskCreateRequest,
    MatterTaskRecord,
    MatterTaskUpdateRequest,
    MatterUpdateRequest,
    MatterWorkspaceMembership,
    MatterWorkspaceNextAction,
    MatterWorkspaceResponse,
    ResolvedBenchMember,
    normalize_matter_code,
)
from caseops_api.services.assignment_memberships import (
    lock_company_memberships_for_assignment,
    require_locked_membership_capability,
)
from caseops_api.services.audit import record_from_context
from caseops_api.services.billing_document_verification import (
    SOURCE_MATTER_INVOICE,
    revoke_verifications,
)
from caseops_api.services.calendar_projection_safety import (
    calendar_sync_upsert_claim_state,
    materialize_expired_calendar_sync_upsert_claim,
)
from caseops_api.services.case_tracking import auto_link_matter_case_tracking
from caseops_api.services.conflict_checks import (
    auto_run_matter_conflict_check,
    conflict_check_record_for_context,
    latest_conflict_check_for_matter,
    matter_has_active_conflict_hold,
)
from caseops_api.services.document_jobs import (
    enqueue_processing_job,
    load_latest_processing_jobs,
)
from caseops_api.services.document_storage import (
    delete_stored_document,
    persist_matter_attachment,
    resolve_storage_path,
    sanitize_filename,
)
from caseops_api.services.forum_catalog import (
    active_entries_matching_name,
    matter_court_website_urls,
)
from caseops_api.services.matter_access import (
    _operational_ip_docket_role_membership_ids,
    assert_access,
    can_stably_access_ip_docket,
    can_stably_access_matter,
    visible_matters_filter,
)
from caseops_api.services.matter_billing import (
    calculate_invoice_tax,
    default_invoice_due_on,
    invoice_number_sequence_query,
    next_invoice_number,
    render_invoice_pdf,
    resolve_time_entry_rate,
)
from caseops_api.services.matter_document_removal import matter_document_was_removed
from caseops_api.services.matter_operational_guard import (
    matter_is_operational,
    operational_matter_clause,
)
from caseops_api.services.matter_tags import (
    attach_tags_to_matter_in_tx,
    slugify_tag,
)
from caseops_api.services.matter_write_fence import (
    lock_matter_private_authority,
    require_read_only_upload_session,
)
from caseops_api.services.next_hearing import apply_next_hearing_update, clear_next_hearing
from caseops_api.services.notice_rules import (
    NoticeState,
    attachment_notice_duplicate_key,
    new_notice_violations,
    notice_duplicate_conflict,
    notice_rule_violations,
    raise_notice_violations,
)
from caseops_api.services.session_context import SessionContext
from caseops_api.services.storage_governance import (
    StorageQuotaExceeded,
    assert_storage_quota_allows_upload,
    get_storage_upload_policy,
    record_storage_quota_blocked_upload,
)
from caseops_api.services.tenant_time import company_today, record_today
from caseops_api.services.workspace_conduct import require_for_locked_native_write

logger = logging.getLogger(__name__)
ACTIVE_STAY_STATUSES = {"granted", "continued", "modified"}
FORUM_SELECTION_FIELDS = {
    "forum_level",
    "court_id",
    "court_name",
    "forum_catalog_entry_id",
    "forum_state",
    "forum_district",
    "forum_city",
    "forum_consumer_level",
}
DOCUMENT_TYPE_DEFAULT_LIFECYCLE: dict[str, str] = {
    "complaint_petition": "initiation",
    "notice": "initiation",
    "vakalatnama": "administrative",
    "pleading_reply": "pleadings",
    "affidavit": "pleadings",
    "chief_affidavit": "pleadings",
    "counter_affidavit": "pleadings",
    "evidence": "evidence",
    "written_submission": "arguments",
    "interim_application": "interim_applications",
    "order_judgment": "orders",
    "correspondence": "administrative",
    "research": "administrative",
    "billing": "administrative",
    "outside_counsel_submission": "other",
    "other": "other",
}
NOTICE_REMINDER_OFFSETS = [7, 3, 1]
_TERMINAL_IP_DOCKET_STATUSES = frozenset(
    {"archived", "abandoned", "transferred", "retired", "closed"}
)
# Keep the service-level capability contract next to the actor fence.  Route
# dependencies are an advisory first check; every mutation below repeats its
# exact capability check against the Membership/User rows held by the
# transaction before taking a Matter or child lock.
MATTER_MUTATION_CAPABILITIES: dict[str, str] = {
    "create_matter": "matters:create",
    "import_matter": "matters:bulk_import",
    "update_matter": "matters:edit",
    "transition_matter_lifecycle_status": "matters:archive",
    "create_matter_note": "matters:write",
    "create_matter_task": "matters:write",
    "update_matter_task": "matters:write",
    "create_matter_hearing": "matters:write",
    "update_matter_hearing": "matters:write",
    "create_matter_court_order": "matters:edit",
    "update_matter_court_order": "matters:edit",
    "create_matter_court_sync_import": "court_sync:run",
    "create_matter_attachment": "documents:upload",
    "update_matter_attachment_metadata": "documents:manage",
    "request_matter_attachment_processing": "documents:manage",
    "create_time_entry": "time_entries:write",
    "create_matter_invoice": "invoices:issue",
    "issue_matter_invoice_draft": "invoices:issue",
    "void_matter_invoice_draft": "invoices:void",
}
NOTICE_TEXT_FIELDS = {
    "notice_source",
    "notice_subject",
    "notice_response",
    "notice_type",
    "notice_mode",
    "notice_authority",
    "notice_received_from",
    "notice_summary",
    "notice_remarks",
    "notice_status",
    "notice_department",
    "notice_internal_spoc",
    "notice_internal_remarks",
    "notice_counsel_engaged",
}


def _status_value(value: object) -> str | None:
    if value is None:
        return None
    status_value = str(value)
    return "disposed" if status_value == "closed" else status_value


def _utc_datetime(value: datetime) -> datetime:
    """Normalise SQLite-naive and Postgres-aware timestamps for OCC checks."""
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)


def _assert_expected_updated_at(
    matter: Matter,
    *,
    expected_updated_at: datetime | None,
) -> None:
    if expected_updated_at is None:
        return
    if _utc_datetime(matter.updated_at) == _utc_datetime(expected_updated_at):
        return
    raise HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail={
            "code": "matter_stale_write",
            "message": (
                "This matter changed after it was loaded. Refresh it and retry "
                "with the latest updated_at value."
            ),
            "current_updated_at": _utc_datetime(matter.updated_at).isoformat(),
        },
    )


def _assert_matter_not_disposed(matter: Matter, *, operation: str) -> None:
    if matter_is_operational(matter):
        return
    raise HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail=f"Cannot {operation} because this matter is disposed or inactive.",
    )


def _order_has_active_stay(order: MatterCourtOrder) -> bool:
    return (order.stay_status or "none") in ACTIVE_STAY_STATUSES


def _normalize_order_identity_text(value: str | None) -> str | None:
    if value is None:
        return None
    normalized = " ".join(value.split()).strip()
    return normalized or None


def _order_text_hash(value: str | None) -> str | None:
    normalized = _normalize_order_identity_text(value)
    if normalized is None:
        return None
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()


def _find_existing_imported_order(
    session: Session,
    *,
    matter_id: str,
    source: str,
    source_reference: str | None,
    order_date: date,
    title: str,
    order_text: str | None,
) -> MatterCourtOrder | None:
    """Find the same source order across court-sync reruns.

    The raw-text hash is mandatory so same-date daily orders do not collapse
    unless their source text is actually equivalent.
    """

    incoming_hash = _order_text_hash(order_text)
    if incoming_hash is None:
        return None
    incoming_title = (_normalize_order_identity_text(title) or "").casefold()
    stmt = select(MatterCourtOrder).where(
        MatterCourtOrder.matter_id == matter_id,
        MatterCourtOrder.source == source,
        MatterCourtOrder.order_date == order_date,
    )
    if source_reference:
        stmt = stmt.where(MatterCourtOrder.source_reference == source_reference)
    else:
        stmt = stmt.where(MatterCourtOrder.source_reference.is_(None))
    for candidate in session.scalars(stmt):
        candidate_title = (_normalize_order_identity_text(candidate.title) or "").casefold()
        if (
            candidate_title == incoming_title
            and _order_text_hash(candidate.order_text) == incoming_hash
        ):
            return candidate
    return None


def _order_is_interim(order: MatterCourtOrder) -> bool:
    return bool(order.is_interim_order) or order.order_kind == "interim_order"


def _matter_has_stay_expr():
    return (
        select(MatterCourtOrder.id)
        .where(
            MatterCourtOrder.matter_id == Matter.id,
            MatterCourtOrder.stay_status.in_(ACTIVE_STAY_STATUSES),
        )
        .exists()
    )


def _matter_has_interim_expr():
    return (
        select(MatterCourtOrder.id)
        .where(
            MatterCourtOrder.matter_id == Matter.id,
            or_(
                MatterCourtOrder.is_interim_order.is_(True),
                MatterCourtOrder.order_kind == "interim_order",
            ),
        )
        .exists()
    )


def _court_order_flags_loader():
    return selectinload(Matter.court_orders).load_only(
        MatterCourtOrder.id,
        MatterCourtOrder.matter_id,
        MatterCourtOrder.stay_status,
        MatterCourtOrder.is_interim_order,
        MatterCourtOrder.order_kind,
    )


def _matter_record(
    matter: Matter,
    *,
    order_flags: tuple[bool, bool] | None = None,
) -> MatterRecord:
    # Read serialization must never dirty lifecycle state. Legacy "closed"
    # rows are projected as disposed and inactive without mutating the ORM row;
    # only the lifecycle endpoint may persist a transition and its audit event.
    projected_status = _status_value(matter.status)
    projected_active = bool(matter.is_active) and projected_status != MatterStatus.DISPOSED.value
    record_payload = {
        field_name: getattr(matter, field_name)
        for field_name in MatterRecord.model_fields
        if hasattr(matter, field_name)
    }
    record_payload.update(status=projected_status, is_active=projected_active)
    record = MatterRecord.model_validate(record_payload)
    assignments = list(getattr(matter, "tag_assignments", []) or [])
    record.tags = [
        MatterTagRecord.model_validate(assignment.tag)
        for assignment in sorted(
            assignments,
            key=lambda item: item.tag.name.lower() if item.tag else "",
        )
        if assignment.tag is not None
    ]
    if order_flags is not None:
        record.has_stay, record.has_interim_order = order_flags
    else:
        orders = list(getattr(matter, "court_orders", []) or [])
        record.has_stay = any(_order_has_active_stay(order) for order in orders)
        record.has_interim_order = any(_order_is_interim(order) for order in orders)
    # court_website_url stays None here: mutation responses and dashboards do
    # not render the court badge, and resolving it per record would add
    # catalogue queries to every pinned matter read. Badge read paths call
    # _with_court_websites, one batched lookup per response.
    return record


def _with_court_websites(
    session: Session, pairs: list[tuple[Matter, MatterRecord]]
) -> list[MatterRecord]:
    urls = matter_court_website_urls(session, [matter for matter, _ in pairs])
    for matter, record in pairs:
        record.court_website_url = urls[matter.id]
    return [record for _, record in pairs]


def _clean_optional_str(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = value.strip()
    return cleaned or None


def _forum_snapshot(matter: Matter) -> dict[str, str | None]:
    return {
        "forum_level": matter.forum_level,
        "court_id": matter.court_id,
        "court_name": matter.court_name,
        "court_forum_number": matter.court_forum_number,
        "forum_catalog_entry_id": matter.forum_catalog_entry_id,
        "forum_state": matter.forum_state,
        "forum_district": matter.forum_district,
        "forum_city": matter.forum_city,
        "forum_consumer_level": matter.forum_consumer_level,
    }


def _load_active_court(session: Session, court_id: str | None) -> Court | None:
    if not court_id:
        return None
    court = session.scalar(select(Court).where(Court.id == court_id, Court.is_active.is_(True)))
    if court is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Court was not found in the public court catalog.",
        )
    return court


def _load_forum_catalog_entry(session: Session, entry_id: str | None) -> ForumCatalogEntry | None:
    if not entry_id:
        return None
    entry = session.scalar(
        select(ForumCatalogEntry).where(
            ForumCatalogEntry.id == entry_id,
            ForumCatalogEntry.is_active.is_(True),
        )
    )
    if entry is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Forum selection was not found in the public catalog.",
        )
    return entry


def _validate_forum_metadata(entry: ForumCatalogEntry) -> None:
    if entry.forum_type == "supreme_court":
        return
    if entry.forum_type == "high_court" and not entry.state:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="High Court selection requires a state.",
        )
    if entry.forum_type == "district_court" and (
        not entry.state or not (entry.district or entry.city)
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="District Court selection requires state and district/city.",
        )
    if entry.forum_type == "consumer_forum":
        if entry.consumer_level in {"state", "district"} and not entry.state:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="State consumer forum selection requires a state.",
            )
        if entry.consumer_level == "district" and not (entry.district or entry.city):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="District consumer forum selection requires district/city.",
            )


def _assert_matching_optional(
    *,
    provided: str | None,
    expected: str | None,
    field_name: str,
) -> None:
    if provided and provided.strip() != expected:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"{field_name} does not match the selected forum catalog entry.",
        )


def _resolve_forum_selection(
    session: Session,
    *,
    forum_level: str | None,
    court_id: str | None,
    court_name: str | None,
    forum_catalog_entry_id: str | None,
    forum_state: str | None,
    forum_district: str | None,
    forum_city: str | None,
    forum_consumer_level: str | None,
) -> dict[str, str | None]:
    clean_forum_level = _clean_optional_str(forum_level)
    clean_court_id = _clean_optional_str(court_id)
    clean_court_name = _clean_optional_str(court_name)
    clean_catalog_entry_id = _clean_optional_str(forum_catalog_entry_id)
    clean_state = _clean_optional_str(forum_state)
    clean_district = _clean_optional_str(forum_district)
    clean_city = _clean_optional_str(forum_city)
    clean_consumer_level = _clean_optional_str(forum_consumer_level)

    entry = _load_forum_catalog_entry(session, clean_catalog_entry_id)
    if entry is not None:
        _validate_forum_metadata(entry)
        _assert_matching_optional(
            provided=clean_forum_level,
            expected=entry.forum_level,
            field_name="forum_level",
        )
        if clean_court_id:
            if entry.court_id is None or clean_court_id != entry.court_id:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="court_id does not match the selected forum catalog entry.",
                )
            provided_court = _load_active_court(session, clean_court_id)
            if provided_court is None or provided_court.forum_level != entry.forum_level:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="court_id does not match the selected forum level.",
                )
        _assert_matching_optional(
            provided=clean_state,
            expected=entry.state,
            field_name="forum_state",
        )
        _assert_matching_optional(
            provided=clean_district,
            expected=entry.district,
            field_name="forum_district",
        )
        _assert_matching_optional(
            provided=clean_city,
            expected=entry.city,
            field_name="forum_city",
        )
        _assert_matching_optional(
            provided=clean_consumer_level,
            expected=entry.consumer_level,
            field_name="forum_consumer_level",
        )
        return {
            "forum_level": entry.forum_level,
            "court_id": entry.court_id,
            "court_name": entry.name,
            "forum_catalog_entry_id": entry.id,
            "forum_state": entry.state,
            "forum_district": entry.district,
            "forum_city": entry.city,
            "forum_consumer_level": entry.consumer_level,
        }

    court = _load_active_court(session, clean_court_id)
    if court is not None:
        _assert_matching_optional(
            provided=clean_forum_level,
            expected=court.forum_level,
            field_name="forum_level",
        )
        return {
            "forum_level": court.forum_level,
            "court_id": court.id,
            "court_name": clean_court_name or court.name,
            "forum_catalog_entry_id": None,
            "forum_state": clean_state or court.jurisdiction,
            "forum_district": clean_district,
            "forum_city": clean_city or court.seat_city,
            "forum_consumer_level": clean_consumer_level,
        }

    if clean_court_name:
        alias_candidates = [
            candidate
            for candidate in active_entries_matching_name(session, clean_court_name)
            if (not clean_forum_level or candidate.forum_level == clean_forum_level)
            and (not clean_state or (candidate.state or "").casefold() == clean_state.casefold())
            and (
                not clean_district
                or (candidate.district or "").casefold() == clean_district.casefold()
            )
            and (not clean_city or (candidate.city or "").casefold() == clean_city.casefold())
            and (not clean_consumer_level or candidate.consumer_level == clean_consumer_level)
        ]
        if len(alias_candidates) == 1:
            candidate = alias_candidates[0]
            _validate_forum_metadata(candidate)
            return {
                "forum_level": candidate.forum_level,
                "court_id": candidate.court_id,
                "court_name": candidate.name,
                "forum_catalog_entry_id": candidate.id,
                "forum_state": candidate.state,
                "forum_district": candidate.district,
                "forum_city": candidate.city,
                "forum_consumer_level": candidate.consumer_level,
            }
        if len(alias_candidates) > 1:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail={
                    "code": "forum_alias_ambiguous",
                    "message": (
                        "Court name or alias matches multiple active forum records. "
                        "Select the exact catalog court; CaseOps will not guess."
                    ),
                    "candidate_ids": [candidate.id for candidate in alias_candidates],
                },
            )

    if clean_forum_level is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="forum_level is required when no catalog forum is selected.",
        )
    if clean_forum_level == "tribunal" and clean_consumer_level:
        if clean_consumer_level in {"state", "district"} and not clean_state:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Consumer forum fallback selection requires a state.",
            )
        if clean_consumer_level == "district" and not clean_district:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="District consumer forum fallback selection requires a district.",
            )
        if not clean_court_name:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Consumer forum fallback selection requires a forum name.",
            )
    return {
        "forum_level": clean_forum_level,
        "court_id": None,
        "court_name": clean_court_name,
        "forum_catalog_entry_id": None,
        "forum_state": clean_state,
        "forum_district": clean_district,
        "forum_city": clean_city,
        "forum_consumer_level": clean_consumer_level,
    }


def _apply_forum_selection(matter: Matter, selection: dict[str, str | None]) -> None:
    matter.forum_level = selection["forum_level"] or matter.forum_level
    matter.court_id = selection["court_id"]
    matter.court_name = selection["court_name"]
    matter.forum_catalog_entry_id = selection["forum_catalog_entry_id"]
    matter.forum_state = selection["forum_state"]
    matter.forum_district = selection["forum_district"]
    matter.forum_city = selection["forum_city"]
    matter.forum_consumer_level = selection["forum_consumer_level"]


def _membership_summary(membership: CompanyMembership) -> MatterWorkspaceMembership:
    return MatterWorkspaceMembership(
        membership_id=membership.id,
        user_id=membership.user.id,
        full_name=membership.user.full_name,
        email=membership.user.email,
        role=membership.role,
        is_active=membership.is_active and membership.user.is_active,
    )


def _note_record(note: MatterNote) -> MatterNoteRecord:
    return MatterNoteRecord(
        id=note.id,
        matter_id=note.matter_id,
        author_membership_id=note.author_membership_id,
        author_name=note.author_membership.user.full_name,
        author_role=note.author_membership.role,
        body=note.body,
        created_at=note.created_at,
    )


def _task_record(task: MatterTask) -> MatterTaskRecord:
    return _task_record_with_source(task)


def _task_record_with_source(
    task: MatterTask,
    *,
    source_type: str = "user",
    source_ref_id: str | None = None,
    source_label: str | None = None,
) -> MatterTaskRecord:
    return MatterTaskRecord(
        immutable_lifecycle_history=bool(
            task.cancelled_by_matter_disposal
            or task.neutralized_by_ip_lifecycle_event_id is not None
            or task.neutralized_by_ip_lifecycle_version is not None
            or task.neutralized_at is not None
        ),
        id=task.id,
        matter_id=task.matter_id,
        created_by_membership_id=task.created_by_membership_id,
        created_by_name=(
            task.created_by_membership.user.full_name
            if task.created_by_membership and task.created_by_membership.user
            else None
        ),
        owner_membership_id=task.owner_membership_id,
        owner_name=(
            task.owner_membership.user.full_name
            if task.owner_membership and task.owner_membership.user
            else None
        ),
        title=task.title,
        description=task.description,
        due_on=task.due_on,
        status=task.status,
        priority=task.priority,
        source_type=source_type,
        source_ref_id=source_ref_id,
        source_label=source_label,
        completed_at=task.completed_at,
        cancelled_by_matter_disposal=task.cancelled_by_matter_disposal,
        created_at=_utc_datetime(task.created_at),
        updated_at=_utc_datetime(task.updated_at),
    )


def _hearing_content_version(hearing: MatterHearing) -> str:
    """Fingerprint the current persisted state; exact state ABA is not a history change."""
    def canonical(value):
        if isinstance(value, datetime):
            return _utc_datetime(value).isoformat(timespec="microseconds")
        if isinstance(value, (date, time)):
            return value.isoformat()
        if isinstance(value, dict):
            return {key: canonical(item) for key, item in value.items()}
        if isinstance(value, list):
            return [canonical(item) for item in value]
        return value

    # Bind company/id and every mapped scalar, including fields not exposed by the
    # compact read DTO. HMAC prevents the token becoming an oracle for hidden data.
    state = {
        column.key: canonical(getattr(hearing, column.key))
        for column in MatterHearing.__table__.columns
    }
    payload = json.dumps(
        {"purpose": "matter-hearing-content-state-v1", "state": state},
        sort_keys=True, separators=(",", ":"), ensure_ascii=True, allow_nan=False,
    ).encode("utf-8")
    return "mhv1:" + hmac.new(
        get_settings().auth_secret.encode("utf-8"), payload, hashlib.sha256,
    ).hexdigest()


def _hearing_record(hearing: MatterHearing) -> MatterHearingRecord:
    return MatterHearingRecord(
        immutable_lifecycle_history=bool(
            hearing.cancelled_by_matter_disposal
            or hearing.neutralized_by_ip_lifecycle_event_id is not None
            or hearing.neutralized_by_ip_lifecycle_version is not None
            or hearing.neutralized_at is not None
        ),
        record_version=_hearing_content_version(hearing),
        id=hearing.id,
        matter_id=hearing.matter_id,
        hearing_on=hearing.hearing_on,
        time_status=hearing.time_status,
        hearing_time=hearing.hearing_time,
        session_label=hearing.session_label,
        timezone=hearing.timezone,
        reminder_policy=hearing.reminder_policy_json,
        hearing_mode=hearing.hearing_mode,
        location_text=hearing.location_text,
        meeting_url=hearing.meeting_url,
        forum_name=hearing.forum_name,
        court_number=hearing.court_number,
        item_number=hearing.item_number,
        judge_name=hearing.judge_name,
        purpose=hearing.purpose,
        status=hearing.status,
        outcome_note=hearing.outcome_note,
        cause_list_notes=hearing.cause_list_notes,
        cancelled_by_matter_disposal=hearing.cancelled_by_matter_disposal,
        created_at=hearing.created_at,
    )


def _activity_record(activity: MatterActivity) -> MatterActivityRecord:
    return MatterActivityRecord(
        id=activity.id,
        matter_id=activity.matter_id,
        actor_membership_id=activity.actor_membership_id,
        actor_name=activity.actor_membership.user.full_name if activity.actor_membership else None,
        event_type=activity.event_type,
        title=activity.title,
        detail=activity.detail,
        created_at=activity.created_at,
    )


def _parse_resolved_bench(judges_json: str | None):
    """Slice B (MOD-TS-001-C, 2026-04-25). Decode the resolver's JSON
    blob to a list of ResolvedBenchMember rows for the API response.
    Returns None when the resolver hasn't processed the row yet
    (judges_json IS NULL); empty list when it processed but no judge
    cleared the floor; populated list otherwise."""
    if judges_json is None:
        return None
    import json as _json

    try:
        parsed = _json.loads(judges_json)
    except (ValueError, TypeError):
        return []
    if not isinstance(parsed, list):
        return []
    out = []
    for item in parsed:
        if not isinstance(item, dict):
            continue
        jid = item.get("judge_id")
        if not jid:
            continue
        out.append(
            ResolvedBenchMember(
                judge_id=str(jid),
                matched_alias=str(item.get("matched_alias") or ""),
                confidence=str(item.get("confidence") or "exact"),
            )
        )
    return out


def _cause_list_entry_record(entry: MatterCauseListEntry) -> MatterCauseListEntryRecord:
    return MatterCauseListEntryRecord(
        id=entry.id,
        matter_id=entry.matter_id,
        sync_run_id=entry.sync_run_id,
        listing_date=entry.listing_date,
        forum_name=entry.forum_name,
        bench_name=entry.bench_name,
        courtroom=entry.courtroom,
        item_number=entry.item_number,
        stage=entry.stage,
        notes=entry.notes,
        source=entry.source,
        source_reference=entry.source_reference,
        synced_at=entry.synced_at,
        created_at=entry.created_at,
        resolved_bench=_parse_resolved_bench(entry.judges_json),
    )


def _court_order_record(order: MatterCourtOrder) -> MatterCourtOrderRecord:
    judge_names = order.judge_names_json
    if not isinstance(judge_names, list):
        judge_names = None
    return MatterCourtOrderRecord(
        id=order.id,
        matter_id=order.matter_id,
        sync_run_id=order.sync_run_id,
        order_date=order.order_date,
        title=order.title,
        summary=order.summary,
        order_text=order.order_text,
        source=order.source,
        source_reference=order.source_reference,
        bench_name=order.bench_name,
        judge_names=judge_names,
        order_attachment_id=order.order_attachment_id,
        order_attachment_removed=matter_document_was_removed(order, order.order_attachment_id),
        order_kind=order.order_kind,
        is_interim_order=bool(order.is_interim_order),
        stay_status=order.stay_status,
        stay_effective_until=order.stay_effective_until,
        synced_at=order.synced_at,
        created_at=order.created_at,
    )


def _court_sync_run_record(run: MatterCourtSyncRun) -> MatterCourtSyncRunRecord:
    return MatterCourtSyncRunRecord(
        id=run.id,
        matter_id=run.matter_id,
        triggered_by_membership_id=run.triggered_by_membership_id,
        triggered_by_name=(
            run.triggered_by_membership.user.full_name
            if run.triggered_by_membership and run.triggered_by_membership.user
            else None
        ),
        source=run.source,
        status=run.status,
        summary=run.summary,
        imported_cause_list_count=run.imported_cause_list_count,
        imported_order_count=run.imported_order_count,
        started_at=run.started_at,
        completed_at=run.completed_at,
    )


def _court_sync_job_record(job: MatterCourtSyncJob) -> MatterCourtSyncJobRecord:
    return MatterCourtSyncJobRecord(
        id=job.id,
        matter_id=job.matter_id,
        requested_by_membership_id=job.requested_by_membership_id,
        requested_by_name=(
            job.requested_by_membership.user.full_name
            if job.requested_by_membership and job.requested_by_membership.user
            else None
        ),
        sync_run_id=job.sync_run_id,
        source=job.source,
        source_reference=job.source_reference,
        adapter_name=job.adapter_name,
        status=job.status,
        imported_cause_list_count=job.imported_cause_list_count,
        imported_order_count=job.imported_order_count,
        error_message=job.error_message,
        queued_at=job.queued_at,
        started_at=job.started_at,
        completed_at=job.completed_at,
        updated_at=job.updated_at,
    )


def _notice_reminder_offsets(value: list[int] | None) -> list[int]:
    offsets = value if value is not None else NOTICE_REMINDER_OFFSETS
    cleaned: list[int] = []
    seen: set[int] = set()
    for raw in offsets:
        try:
            offset = int(raw)
        except (TypeError, ValueError):
            continue
        if offset <= 0 or offset > 365 or offset in seen:
            continue
        cleaned.append(offset)
        seen.add(offset)
    return cleaned or list(NOTICE_REMINDER_OFFSETS)


def _clean_notice_currency(value: str | None) -> str:
    cleaned = (value or "INR").strip().upper()
    if len(cleaned) != 3 or not cleaned.isalpha():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Notice currency must be a 3-letter currency code.",
        )
    return cleaned


def _clean_notice_direction(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = value.strip().lower()
    if cleaned not in {"received", "sent"}:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Notice direction must be received or sent.",
        )
    return cleaned


def _clean_notice_document_role(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = value.strip().lower()
    if cleaned not in {"notice", "reply", "supporting"}:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Notice document role must be notice, reply, or supporting.",
        )
    return cleaned


def _is_primary_notice_role(role: str | None, parent_attachment_id: str | None) -> bool:
    return (role or "notice") == "notice" and not parent_attachment_id


def _is_primary_notice_attachment(attachment: MatterAttachment) -> bool:
    return attachment.document_type == "notice" and _is_primary_notice_role(
        attachment.notice_document_role, attachment.notice_parent_attachment_id,
    )


def _attachment_notice_state(attachment: MatterAttachment) -> NoticeState:
    return NoticeState(
        direction=attachment.notice_direction or "received",
        subject=attachment.notice_subject,
        notice_type=attachment.notice_type,
        received_on=attachment.notice_received_on,
        sent_on=attachment.notice_sent_on,
        reply_required=bool(attachment.notice_reply_required),
        reply_sent=bool(attachment.notice_reply_sent),
        reply_due_on=attachment.notice_reply_due_on,
        reply_sent_on=attachment.notice_reply_sent_on,
        amount_minor=attachment.notice_amount_minor,
        dispute_amount_minor=attachment.notice_dispute_amount_minor,
        recovered_amount_minor=attachment.notice_recovered_amount_minor,
    )


def _notice_business_date(attachment: MatterAttachment) -> date | None:
    if (attachment.notice_direction or "received") == "sent":
        return attachment.notice_sent_on
    return attachment.notice_received_on


def _assert_notice_not_duplicate(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    attachment: MatterAttachment,
    allow_duplicate: bool,
    check_same_file: bool = True,
) -> str | None:
    """Refuse a primary notice already on this matter.

    Returns the matched notice ID when the caller overrode a same-details match.
    "On this matter" covers both stores the matter Notices view lists: the
    matter's own notice attachments and register notices linked to it.

    Called under the exclusive Matter lock taken by every notice writer on this
    matter (upload, metadata PATCH, and register writes that link it), so two
    concurrent identical writes serialize and the second sees the first.
    """
    from caseops_api.services.notices import (
        register_notice_duplicate_conflict,
        register_notice_duplicate_on_matter,
    )


    existing = list(
        session.scalars(
            select(MatterAttachment)
            .where(
                MatterAttachment.matter_id == matter_id,
                MatterAttachment.document_type == "notice",
                MatterAttachment.notice_parent_attachment_id.is_(None),
                or_(
                    MatterAttachment.notice_document_role.is_(None),
                    MatterAttachment.notice_document_role == "notice",
                ),
                MatterAttachment.id != attachment.id,
            )
            .order_by(MatterAttachment.created_at.asc(), MatterAttachment.id.asc())
        )
    )

    def conflict(kind: str, row: MatterAttachment) -> HTTPException:
        return notice_duplicate_conflict(
            kind=kind,
            existing_id=row.id,
            existing_subject=row.notice_subject,
            existing_direction=row.notice_direction or "received",
            existing_date=_notice_business_date(row),
            existing_filename=row.original_filename,
            existing_matter_id=matter_id,
        )

    if check_same_file:
        for row in existing:
            if row.sha256_hex == attachment.sha256_hex:
                raise conflict("same_file", row)
    key = attachment_notice_duplicate_key(attachment)
    for row in existing:
        if attachment_notice_duplicate_key(row) == key:
            if allow_duplicate:
                return row.id
            raise conflict("same_details", row)
    register_row = register_notice_duplicate_on_matter(
        session, context=context, matter_id=matter_id, key=key,
    )
    if register_row is not None:
        if allow_duplicate:
            return register_row.id
        raise register_notice_duplicate_conflict(register_row)
    return None


def _notice_reply_tracking_status(
    attachment: MatterAttachment,
    *,
    today: date | None = None,
) -> tuple[str | None, int | None]:
    if attachment.document_type != "notice":
        return None, None
    if (attachment.notice_document_role or "notice") != "notice":
        return None, None
    if (attachment.notice_direction or "received") != "received":
        return None, None
    if not attachment.notice_reply_required:
        return "not_required", None
    if attachment.notice_reply_sent:
        return "reply_sent", None
    if attachment.notice_reply_due_on is None:
        return "reply_pending", None
    if today is None:
        today = record_today(attachment)
    days_remaining = (attachment.notice_reply_due_on - today).days
    if days_remaining < 0:
        return "reply_overdue", days_remaining
    if days_remaining == 0:
        return "reply_due_today", 0
    return "reply_due_in_days", days_remaining


def _attachment_record(
    attachment: MatterAttachment,
    *,
    latest_job: DocumentProcessingJobRecord | None = None,
    oc_task_title: str | None = None,
    oc_counsel_name: str | None = None,
) -> MatterAttachmentRecord:
    reply_status, reply_days_remaining = _notice_reply_tracking_status(attachment)
    return MatterAttachmentRecord(
        id=attachment.id,
        matter_id=attachment.matter_id,
        uploaded_by_membership_id=attachment.uploaded_by_membership_id,
        submitted_by_portal_user_id=getattr(attachment, "submitted_by_portal_user_id", None),
        uploaded_by_name=(
            attachment.uploaded_by_membership.user.full_name
            if attachment.uploaded_by_membership and attachment.uploaded_by_membership.user
            else None
        ),
        original_filename=attachment.original_filename,
        content_type=attachment.content_type,
        size_bytes=attachment.size_bytes,
        sha256_hex=attachment.sha256_hex,
        processing_status=attachment.processing_status,
        extracted_char_count=attachment.extracted_char_count,
        extraction_error=attachment.extraction_error,
        processed_at=attachment.processed_at,
        latest_job=latest_job,
        document_type=attachment.document_type,
        lifecycle_stage=attachment.lifecycle_stage,
        document_date=attachment.document_date,
        notice_source=attachment.notice_source,
        notice_subject=attachment.notice_subject,
        notice_received_on=attachment.notice_received_on,
        notice_response=attachment.notice_response,
        notice_direction=attachment.notice_direction,  # type: ignore[arg-type]
        notice_type=attachment.notice_type,
        notice_mode=attachment.notice_mode,
        notice_authority=attachment.notice_authority,
        notice_received_from=attachment.notice_received_from,
        notice_summary=attachment.notice_summary,
        notice_remarks=attachment.notice_remarks,
        notice_status=attachment.notice_status,
        notice_department=attachment.notice_department,
        notice_internal_spoc=attachment.notice_internal_spoc,
        notice_internal_remarks=attachment.notice_internal_remarks,
        notice_amount_minor=attachment.notice_amount_minor,
        notice_dispute_amount_minor=attachment.notice_dispute_amount_minor,
        notice_recovered_amount_minor=attachment.notice_recovered_amount_minor,
        notice_currency=attachment.notice_currency,
        notice_reply_due_on=attachment.notice_reply_due_on,
        notice_reply_required=attachment.notice_reply_required,
        notice_reply_sent=attachment.notice_reply_sent,
        notice_reply_sent_on=attachment.notice_reply_sent_on,
        notice_reply_status=reply_status,  # type: ignore[arg-type]
        notice_reply_days_remaining=reply_days_remaining,
        notice_sent_on=attachment.notice_sent_on,
        notice_counsel_engaged=attachment.notice_counsel_engaged,
        notice_parent_attachment_id=attachment.notice_parent_attachment_id,
        notice_document_role=attachment.notice_document_role,  # type: ignore[arg-type]
        notice_reply_deadline_id=attachment.notice_reply_deadline_id,
        notice_reminder_offsets=_notice_reminder_offsets(attachment.notice_reminder_offsets_json),
        sequence_index=attachment.sequence_index,
        linked_court_order_id=attachment.linked_court_order_id,
        hearing_id=attachment.hearing_id,
        outside_counsel_task_id=getattr(attachment, "outside_counsel_task_id", None),
        outside_counsel_id=getattr(attachment, "outside_counsel_id", None),
        oc_task_title=(
            oc_task_title
            if oc_task_title is not None
            else getattr(attachment, "oc_task_title", None)
        ),
        oc_counsel_name=(
            oc_counsel_name
            if oc_counsel_name is not None
            else getattr(attachment, "oc_counsel_name", None)
        ),
        oc_review_status=getattr(attachment, "oc_review_status", None),
        oc_submission_version=getattr(attachment, "oc_submission_version", None),
        oc_submitted_at=getattr(attachment, "oc_submitted_at", None),
        created_at=attachment.created_at,
    )


def _time_entry_record(time_entry: MatterTimeEntry) -> TimeEntryRecord:
    return TimeEntryRecord(
        id=time_entry.id,
        matter_id=time_entry.matter_id,
        author_membership_id=time_entry.author_membership_id,
        author_name=(
            time_entry.author_membership.user.full_name
            if time_entry.author_membership and time_entry.author_membership.user
            else None
        ),
        work_date=time_entry.work_date,
        description=time_entry.description,
        duration_minutes=time_entry.duration_minutes,
        billable=time_entry.billable,
        rate_currency=time_entry.rate_currency,
        rate_amount_minor=time_entry.rate_amount_minor,
        billing_rate_id=time_entry.billing_rate_id,
        rate_source=time_entry.rate_source,
        total_amount_minor=time_entry.total_amount_minor,
        is_invoiced=time_entry.invoice_line_item is not None,
        created_at=time_entry.created_at,
    )


def _invoice_line_item_record(line_item: MatterInvoiceLineItem) -> InvoiceLineItemRecord:
    return InvoiceLineItemRecord(
        id=line_item.id,
        invoice_id=line_item.invoice_id,
        time_entry_id=line_item.time_entry_id,
        description=line_item.description,
        duration_minutes=line_item.duration_minutes,
        unit_rate_amount_minor=line_item.unit_rate_amount_minor,
        line_total_amount_minor=line_item.line_total_amount_minor,
        category=line_item.category,
        sac_hsn=line_item.sac_hsn,
        created_at=line_item.created_at,
    )


def _invoice_record(invoice: MatterInvoice) -> InvoiceRecord:
    return InvoiceRecord(
        id=invoice.id,
        company_id=invoice.company_id,
        matter_id=invoice.matter_id,
        issued_by_membership_id=invoice.issued_by_membership_id,
        issued_by_name=(
            invoice.issued_by_membership.user.full_name
            if invoice.issued_by_membership and invoice.issued_by_membership.user
            else None
        ),
        invoice_number=invoice.invoice_number,
        client_name=invoice.client_name,
        client_billing_name=invoice.client_billing_name,
        client_billing_address=invoice.client_billing_address,
        client_gstin=invoice.client_gstin,
        place_of_supply=invoice.place_of_supply,
        sac_hsn=invoice.sac_hsn,
        firm_legal_name=invoice.firm_legal_name,
        firm_address=invoice.firm_address,
        firm_gstin=invoice.firm_gstin,
        firm_pan=invoice.firm_pan,
        status=invoice.status,
        currency=invoice.currency,
        subtotal_amount_minor=invoice.subtotal_amount_minor,
        taxable_value_minor=invoice.taxable_value_minor,
        cgst_amount_minor=invoice.cgst_amount_minor,
        sgst_amount_minor=invoice.sgst_amount_minor,
        igst_amount_minor=invoice.igst_amount_minor,
        tax_amount_minor=invoice.tax_amount_minor,
        total_amount_minor=invoice.total_amount_minor,
        amount_received_minor=invoice.amount_received_minor,
        tds_deducted_minor=invoice.tds_deducted_minor,
        payment_adjustment_minor=invoice.payment_adjustment_minor,
        balance_due_minor=invoice.balance_due_minor,
        issued_on=invoice.issued_on,
        due_on=invoice.due_on,
        notes=invoice.notes,
        pine_labs_payment_url=invoice.pine_labs_payment_url,
        pine_labs_order_id=invoice.pine_labs_order_id,
        created_at=invoice.created_at,
        updated_at=invoice.updated_at,
        line_items=[_invoice_line_item_record(line_item) for line_item in invoice.line_items],
        payment_attempts=[
            InvoicePaymentAttemptRecord(
                id=attempt.id,
                invoice_id=attempt.invoice_id,
                initiated_by_membership_id=attempt.initiated_by_membership_id,
                initiated_by_name=(
                    attempt.initiated_by_membership.user.full_name
                    if attempt.initiated_by_membership and attempt.initiated_by_membership.user
                    else None
                ),
                provider=attempt.provider,
                merchant_order_id=attempt.merchant_order_id,
                provider_order_id=attempt.provider_order_id,
                status=attempt.status,
                amount_minor=attempt.amount_minor,
                amount_received_minor=attempt.amount_received_minor,
                currency=attempt.currency,
                customer_name=attempt.customer_name,
                customer_email=attempt.customer_email,
                customer_phone=attempt.customer_phone,
                payment_url=attempt.payment_url,
                provider_reference=attempt.provider_reference,
                last_webhook_at=attempt.last_webhook_at,
                created_at=attempt.created_at,
                updated_at=attempt.updated_at,
            )
            for attempt in invoice.payment_attempts
        ],
    )


def _raise_processing_permission_error() -> None:
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="Only owners and admins can retry or reindex attachments.",
    )


def _calculate_time_entry_total(
    *,
    duration_minutes: int,
    rate_amount_minor: int | None,
    billable: bool,
) -> int:
    if not billable or rate_amount_minor is None:
        return 0
    return round((duration_minutes * rate_amount_minor) / 60)


def _append_activity(
    session: Session,
    *,
    matter_id: str,
    actor_membership_id: str | None,
    event_type: str,
    title: str,
    detail: str | None = None,
) -> None:
    session.add(
        MatterActivity(
            matter_id=matter_id,
            actor_membership_id=actor_membership_id,
            event_type=event_type,
            title=title,
            detail=detail,
        )
    )


def _default_lifecycle_stage(document_type: str | None) -> str | None:
    if document_type is None:
        return None
    return DOCUMENT_TYPE_DEFAULT_LIFECYCLE.get(document_type)


def _validated_sequence_index(sequence_index: int | None) -> int | None:
    if sequence_index is not None and sequence_index < 0:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="sequence_index must be greater than or equal to 0.",
        )
    return sequence_index


def _clean_attachment_text(value: str | None) -> str | None:
    if value is None:
        return None
    stripped = value.strip()
    return stripped or None


def _load_oc_attachment_metadata(
    session: Session,
    attachments: list[MatterAttachment],
) -> tuple[
    dict[str, tuple[str, str | None, str | None]],
    dict[str, str],
    dict[str, str],
    dict[str, str],
]:
    """Batch-load Outside Counsel task titles and counsel/portal-user names for OC attachments."""
    task_ids = {
        att.outside_counsel_task_id
        for att in attachments
        if getattr(att, "outside_counsel_task_id", None)
    }
    direct_counsel_ids = {
        att.outside_counsel_id
        for att in attachments
        if getattr(att, "outside_counsel_id", None)
    }
    direct_portal_user_ids = {
        att.submitted_by_portal_user_id
        for att in attachments
        if getattr(att, "submitted_by_portal_user_id", None)
    }
    if not task_ids and not direct_counsel_ids and not direct_portal_user_ids:
        return {}, {}, {}, {}

    from caseops_api.db.models import OutsideCounsel, PortalUser
    from caseops_api.db.outside_counsel_workflow_models import OutsideCounselTask

    task_map: dict[str, tuple[str, str | None, str | None]] = {}
    counsel_ids = set(direct_counsel_ids)
    portal_user_ids = set(direct_portal_user_ids)
    if task_ids:
        rows = session.execute(
            select(
                OutsideCounselTask.id,
                OutsideCounselTask.title,
                OutsideCounselTask.outside_counsel_id,
                OutsideCounselTask.portal_user_id,
            ).where(OutsideCounselTask.id.in_(task_ids))
        ).all()
        for tid, title, cid, puid in rows:
            task_map[tid] = (title, cid, puid)
            if cid:
                counsel_ids.add(cid)
            if puid:
                portal_user_ids.add(puid)

    counsel_map: dict[str, str] = {}
    if counsel_ids:
        for cid, cname in session.execute(
            select(OutsideCounsel.id, OutsideCounsel.name).where(
                OutsideCounsel.id.in_(counsel_ids)
            )
        ).all():
            counsel_map[cid] = cname

    portal_user_map: dict[str, str] = {}
    oc_portal_user_map: dict[str, str] = {}
    if portal_user_ids:
        for puid, pname, prole in session.execute(
            select(PortalUser.id, PortalUser.full_name, PortalUser.role).where(
                PortalUser.id.in_(portal_user_ids)
            )
        ).all():
            portal_user_map[puid] = pname
            if prole == "outside_counsel":
                oc_portal_user_map[puid] = pname

    return task_map, counsel_map, portal_user_map, oc_portal_user_map


def _attachment_record_map(
    session: Session,
    attachments: list[MatterAttachment],
    *,
    company_id: str,
) -> list[MatterAttachmentRecord]:
    with session.no_autoflush:
        latest_jobs = load_latest_processing_jobs(
            session,
            company_id=company_id,
            target_type=DocumentProcessingTargetType.MATTER_ATTACHMENT,
            attachment_ids=[attachment.id for attachment in attachments],
        )
        task_map, counsel_map, portal_user_map, oc_portal_user_map = _load_oc_attachment_metadata(
            session, attachments
        )
        records: list[MatterAttachmentRecord] = []
        for attachment in attachments:
            oc_task_id = getattr(attachment, "outside_counsel_task_id", None)
            oc_id = getattr(attachment, "outside_counsel_id", None)
            portal_uid = getattr(attachment, "submitted_by_portal_user_id", None)
            task_info = task_map.get(oc_task_id) if oc_task_id else None
            task_title = task_info[0] if task_info else None
            resolved_counsel_id = oc_id or (task_info[1] if task_info else None)
            counsel_name = counsel_map.get(resolved_counsel_id) if resolved_counsel_id else None
            if counsel_name is None and task_info and task_info[2]:
                counsel_name = portal_user_map.get(task_info[2])
            if counsel_name is None and portal_uid:
                counsel_name = oc_portal_user_map.get(portal_uid)
            records.append(
                _attachment_record(
                    attachment,
                    latest_job=latest_jobs.get(attachment.id),
                    oc_task_title=task_title,
                    oc_counsel_name=counsel_name,
                )
            )
        return records


def _task_sort_key(task: MatterTask) -> tuple[int, date, datetime]:
    status_rank = (
        1
        if task.status in {MatterTaskStatus.COMPLETED.value, MatterTaskStatus.CANCELLED.value}
        else 0
    )
    due_on = task.due_on or date.max
    return (status_rank, due_on, task.created_at)


class _MatterRoleSnapshot(NamedTuple):
    assignee_membership_id: str | None
    responsible_lawyer_membership_id: str | None
    status: str
    is_active: bool
    lifecycle_version: int
    restricted_access: bool
    access_policy_version: int
    team_id: str | None


class _LinkedDocketSnapshot(NamedTuple):
    docket_id: str
    matter_id: str | None
    status: str
    is_active: bool
    archived_by_matter_disposal: bool
    lifecycle_version: int
    restricted: bool
    access_policy_version: int


class _MatterTaskMutationSnapshot(NamedTuple):
    matter_id: str
    owner_membership_id: str | None
    status: str
    completed_at: datetime | None
    cancelled_by_matter_disposal: bool
    neutralized_by_ip_lifecycle_event_id: str | None
    neutralized_by_ip_lifecycle_version: int | None
    neutralized_at: datetime | None
    updated_at: datetime


class _HearingRoleSnapshot(NamedTuple):
    matter_id: str
    status: str
    responsible_membership_id: str | None
    attendee_membership_ids: tuple[str, ...]
    reminder_recipient_membership_ids: tuple[str, ...]
    escalation_membership_id: str | None
    cancelled_by_matter_disposal: bool
    neutralized_by_ip_lifecycle_event_id: str | None
    neutralized_by_ip_lifecycle_version: int | None
    neutralized_at: datetime | None


def _matter_role_snapshot_from_model(matter: Matter) -> _MatterRoleSnapshot:
    return _MatterRoleSnapshot(
        assignee_membership_id=matter.assignee_membership_id,
        responsible_lawyer_membership_id=matter.responsible_lawyer_membership_id,
        status=_status_value(matter.status) or "",
        is_active=bool(matter.is_active),
        lifecycle_version=matter.lifecycle_version,
        restricted_access=bool(matter.restricted_access),
        access_policy_version=matter.access_policy_version,
        team_id=matter.team_id,
    )


def _linked_docket_snapshot_from_model(
    docket: IpDocketRecord,
) -> _LinkedDocketSnapshot:
    return _LinkedDocketSnapshot(
        docket_id=docket.id,
        matter_id=docket.matter_id,
        status=str(docket.status),
        is_active=bool(docket.is_active),
        archived_by_matter_disposal=bool(docket.archived_by_matter_disposal),
        lifecycle_version=docket.lifecycle_version,
        restricted=bool(docket.restricted),
        access_policy_version=docket.access_policy_version,
    )


def _active_linked_docket_statement(*, company_id: str, matter_id: str):
    return (
        select(IpDocketRecord)
        .where(
            IpDocketRecord.company_id == company_id,
            IpDocketRecord.matter_id == matter_id,
            IpDocketRecord.is_active.is_(True),
            IpDocketRecord.archived_by_matter_disposal.is_(False),
            IpDocketRecord.status.notin_(_TERMINAL_IP_DOCKET_STATUSES),
        )
        .order_by(IpDocketRecord.id)
    )


def _discover_active_linked_docket_snapshot(
    session: Session,
    *,
    company_id: str,
    matter_id: str,
) -> tuple[_LinkedDocketSnapshot, ...]:
    return tuple(
        _linked_docket_snapshot_from_model(docket)
        for docket in session.scalars(
            _active_linked_docket_statement(
                company_id=company_id,
                matter_id=matter_id,
            )
        )
    )


def _lock_and_revalidate_active_linked_dockets(
    session: Session,
    *,
    company_id: str,
    matter_id: str,
    expected: tuple[_LinkedDocketSnapshot, ...],
) -> list[IpDocketRecord]:
    dockets = list(
        session.scalars(
            _active_linked_docket_statement(
                company_id=company_id,
                matter_id=matter_id,
            )
            .with_for_update(of=IpDocketRecord)
            .execution_options(populate_existing=True)
        )
    )
    current = tuple(_linked_docket_snapshot_from_model(docket) for docket in dockets)
    if current != expected:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "matter_linked_ip_fence_changed",
                "message": "Linked IP lifecycle or access changed; reload and retry.",
            },
        )
    return dockets


def _linked_docket_role_snapshot(
    session: Session,
    *,
    dockets: list[IpDocketRecord],
) -> dict[str, tuple[str, ...]]:
    return {
        docket.id: tuple(
            sorted(
                _operational_ip_docket_role_membership_ids(
                    session,
                    docket=docket,
                )
            )
        )
        for docket in dockets
    }


def _discover_linked_docket_role_snapshot(
    session: Session,
    *,
    company_id: str,
    expected_dockets: tuple[_LinkedDocketSnapshot, ...],
) -> dict[str, tuple[str, ...]]:
    docket_ids = [snapshot.docket_id for snapshot in expected_dockets]
    if not docket_ids:
        return {}
    dockets = list(
        session.scalars(
            select(IpDocketRecord)
            .where(
                IpDocketRecord.company_id == company_id,
                IpDocketRecord.id.in_(docket_ids),
            )
            .order_by(IpDocketRecord.id)
        )
    )
    if [docket.id for docket in dockets] != docket_ids:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Linked IP records changed; reload and retry.",
        )
    return _linked_docket_role_snapshot(session, dockets=dockets)


def _discover_matter_role_snapshot(
    session: Session,
    *,
    company_id: str,
    matter_id: str,
) -> _MatterRoleSnapshot:
    row = session.execute(
        select(
            Matter.assignee_membership_id,
            Matter.responsible_lawyer_membership_id,
            Matter.status,
            Matter.is_active,
            Matter.lifecycle_version,
            Matter.restricted_access,
            Matter.access_policy_version,
            Matter.team_id,
        ).where(
            Matter.id == matter_id,
            Matter.company_id == company_id,
        )
    ).one_or_none()
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Matter not found.")
    return _MatterRoleSnapshot(
        assignee_membership_id=row.assignee_membership_id,
        responsible_lawyer_membership_id=row.responsible_lawyer_membership_id,
        status=_status_value(row.status) or "",
        is_active=bool(row.is_active),
        lifecycle_version=row.lifecycle_version,
        restricted_access=bool(row.restricted_access),
        access_policy_version=row.access_policy_version,
        team_id=row.team_id,
    )


def _lock_matter_assignment_fence(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    matter_roles: _MatterRoleSnapshot,
    linked_docket_snapshot: tuple[_LinkedDocketSnapshot, ...],
    additional_membership_ids: set[str | None],
    required_capability: str,
    team_ids_to_lock: set[str | None] | None = None,
    commit_access_denial: bool = True,
    load_locked_children: bool = True,
) -> tuple[Matter, dict[str, CompanyMembership], list[IpDocketRecord]]:
    """Lock principals, Matter, and active linked dockets in canonical order."""

    memberships = lock_company_memberships_for_assignment(
        session,
        company_id=context.company.id,
        membership_ids={
            matter_roles.assignee_membership_id,
            matter_roles.responsible_lawyer_membership_id,
            context.membership.id,
            *additional_membership_ids,
        },
    )
    _assert_active_locked_actor(
        session,
        memberships,
        context=context,
        required_capability=required_capability,
    )
    team_ids = sorted(team_id for team_id in (team_ids_to_lock or set()) if team_id)
    if team_ids:
        teams = list(
            session.scalars(
                select(Team)
                .where(
                    Team.company_id == context.company.id,
                    Team.id.in_(team_ids),
                )
                .order_by(Team.id)
                .with_for_update(of=Team)
                .execution_options(populate_existing=True)
            )
        )
        if [team.id for team in teams] != team_ids:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Team does not belong to this company.",
            )
    matter = _get_matter_model(
        session,
        context=context,
        matter_id=matter_id,
        lock_for_update=True,
        commit_access_denial=commit_access_denial,
        load_locked_children=load_locked_children,
    )
    current_roles = _matter_role_snapshot_from_model(matter)
    if current_roles != matter_roles:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "matter_assignment_fence_changed",
                "message": (
                    "Matter responsibility, lifecycle, or access changed; reload "
                    "before updating work."
                ),
            },
        )
    dockets = _lock_and_revalidate_active_linked_dockets(
        session,
        company_id=context.company.id,
        matter_id=matter.id,
        expected=linked_docket_snapshot,
    )
    return matter, memberships, dockets


def _matter_task_mutation_snapshot_from_values(
    *,
    matter_id: str,
    owner_membership_id: str | None,
    task_status: object,
    completed_at: datetime | None,
    cancelled_by_matter_disposal: bool,
    neutralized_by_ip_lifecycle_event_id: str | None,
    neutralized_by_ip_lifecycle_version: int | None,
    neutralized_at: datetime | None,
    updated_at: datetime,
) -> _MatterTaskMutationSnapshot:
    return _MatterTaskMutationSnapshot(
        matter_id=matter_id,
        owner_membership_id=owner_membership_id,
        status=str(task_status),
        completed_at=completed_at,
        cancelled_by_matter_disposal=bool(cancelled_by_matter_disposal),
        neutralized_by_ip_lifecycle_event_id=neutralized_by_ip_lifecycle_event_id,
        neutralized_by_ip_lifecycle_version=neutralized_by_ip_lifecycle_version,
        neutralized_at=neutralized_at,
        updated_at=updated_at,
    )


def _discover_matter_task_mutation_snapshot(
    session: Session,
    *,
    company_id: str,
    matter_id: str,
    task_id: str,
) -> _MatterTaskMutationSnapshot:
    row = session.execute(
        select(
            MatterTask.matter_id,
            MatterTask.owner_membership_id,
            MatterTask.status,
            MatterTask.completed_at,
            MatterTask.cancelled_by_matter_disposal,
            MatterTask.neutralized_by_ip_lifecycle_event_id,
            MatterTask.neutralized_by_ip_lifecycle_version,
            MatterTask.neutralized_at,
            MatterTask.updated_at,
        ).where(
            MatterTask.id == task_id,
            MatterTask.matter_id == matter_id,
            MatterTask.company_id == company_id,
        )
    ).one_or_none()
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Matter task not found.")
    assert row.matter_id is not None
    return _matter_task_mutation_snapshot_from_values(
        matter_id=row.matter_id,
        owner_membership_id=row.owner_membership_id,
        task_status=row.status,
        completed_at=row.completed_at,
        cancelled_by_matter_disposal=row.cancelled_by_matter_disposal,
        neutralized_by_ip_lifecycle_event_id=row.neutralized_by_ip_lifecycle_event_id,
        neutralized_by_ip_lifecycle_version=row.neutralized_by_ip_lifecycle_version,
        neutralized_at=row.neutralized_at,
        updated_at=row.updated_at,
    )


def _active_locked_assignment_membership(
    memberships: dict[str, CompanyMembership],
    *,
    membership_id: str,
    detail: str = "Assignee membership was not found in the current company.",
) -> CompanyMembership:
    membership = memberships.get(membership_id)
    if (
        membership is None
        or not membership.is_active
        or membership.user is None
        or not membership.user.is_active
    ):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=detail)
    return membership


def _assert_active_locked_actor(
    session: Session,
    memberships: dict[str, CompanyMembership],
    *,
    context: SessionContext,
    required_capability: str,
) -> CompanyMembership:
    actor = memberships.get(context.membership.id)
    if actor is None or not actor.is_active or actor.user is None or not actor.user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="An active company membership is required for Matter changes.",
        )
    require_locked_membership_capability(session, actor, required_capability)
    # Ensure access checks and every actor-backed audit/provenance row below
    # use the authoritative instances protected by this transaction's fence.
    context.membership = actor
    context.user = actor.user
    return actor


def _lock_matter_mutation_actor(
    session: Session,
    *,
    context: SessionContext,
    required_capability: str,
) -> CompanyMembership:
    """Fence and authorize a Matter writer before any parent/child lock."""

    memberships = lock_company_memberships_for_assignment(
        session,
        company_id=context.company.id,
        membership_ids={context.membership.id},
    )
    return _assert_active_locked_actor(
        session,
        memberships,
        context=context,
        required_capability=required_capability,
    )


def _hearing_role_snapshot_from_values(
    *,
    matter_id: str,
    hearing_status: object,
    responsible_membership_id: str | None,
    attendee_membership_ids: list[str] | None,
    reminder_policy: dict | None,
    cancelled_by_matter_disposal: bool,
    neutralized_by_ip_lifecycle_event_id: str | None,
    neutralized_by_ip_lifecycle_version: int | None,
    neutralized_at: datetime | None,
) -> _HearingRoleSnapshot:
    policy = reminder_policy or {}
    return _HearingRoleSnapshot(
        matter_id=matter_id,
        status=str(hearing_status),
        responsible_membership_id=responsible_membership_id,
        attendee_membership_ids=tuple(
            str(value) for value in (attendee_membership_ids or []) if value
        ),
        reminder_recipient_membership_ids=tuple(
            str(value) for value in (policy.get("recipient_membership_ids") or []) if value
        ),
        escalation_membership_id=(
            str(policy["escalation_membership_id"])
            if policy.get("escalation_membership_id")
            else None
        ),
        cancelled_by_matter_disposal=bool(cancelled_by_matter_disposal),
        neutralized_by_ip_lifecycle_event_id=neutralized_by_ip_lifecycle_event_id,
        neutralized_by_ip_lifecycle_version=neutralized_by_ip_lifecycle_version,
        neutralized_at=neutralized_at,
    )


def _discover_hearing_role_snapshot(
    session: Session,
    *,
    company_id: str,
    matter_id: str,
    hearing_id: str,
) -> _HearingRoleSnapshot:
    row = session.execute(
        select(
            MatterHearing.matter_id,
            MatterHearing.status,
            MatterHearing.responsible_membership_id,
            MatterHearing.attendee_membership_ids_json,
            MatterHearing.reminder_policy_json,
            MatterHearing.cancelled_by_matter_disposal,
            MatterHearing.neutralized_by_ip_lifecycle_event_id,
            MatterHearing.neutralized_by_ip_lifecycle_version,
            MatterHearing.neutralized_at,
        ).where(
            MatterHearing.id == hearing_id,
            MatterHearing.matter_id == matter_id,
            MatterHearing.company_id == company_id,
        )
    ).one_or_none()
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Hearing not found.")
    assert row.matter_id is not None
    return _hearing_role_snapshot_from_values(
        matter_id=row.matter_id,
        hearing_status=row.status,
        responsible_membership_id=row.responsible_membership_id,
        attendee_membership_ids=row.attendee_membership_ids_json,
        reminder_policy=row.reminder_policy_json,
        cancelled_by_matter_disposal=row.cancelled_by_matter_disposal,
        neutralized_by_ip_lifecycle_event_id=row.neutralized_by_ip_lifecycle_event_id,
        neutralized_by_ip_lifecycle_version=row.neutralized_by_ip_lifecycle_version,
        neutralized_at=row.neutralized_at,
    )


def _hearing_role_membership_ids(snapshot: _HearingRoleSnapshot) -> set[str]:
    return {
        membership_id
        for membership_id in (
            snapshot.responsible_membership_id,
            *snapshot.attendee_membership_ids,
            *snapshot.reminder_recipient_membership_ids,
            snapshot.escalation_membership_id,
        )
        if membership_id is not None
    }


def _get_company_membership(
    session: Session,
    *,
    company_id: str,
    membership_id: str,
) -> CompanyMembership:
    membership = session.scalar(
        select(CompanyMembership)
        .options(joinedload(CompanyMembership.user))
        .where(
            CompanyMembership.id == membership_id,
            CompanyMembership.company_id == company_id,
            CompanyMembership.is_active.is_(True),
        )
    )
    if not membership or not membership.user.is_active:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Assignee membership was not found in the current company.",
        )
    return membership


def _matter_loader_options(*, include_attachment_chunks: bool = False) -> tuple[object, ...]:
    options: list[object] = [
        joinedload(Matter.assignee_membership).joinedload(CompanyMembership.user),
        selectinload(Matter.tasks)
        .joinedload(MatterTask.created_by_membership)
        .joinedload(CompanyMembership.user),
        selectinload(Matter.tasks)
        .joinedload(MatterTask.owner_membership)
        .joinedload(CompanyMembership.user),
        selectinload(Matter.notes)
        .joinedload(MatterNote.author_membership)
        .joinedload(CompanyMembership.user),
        selectinload(Matter.hearings),
        selectinload(Matter.activity_events)
        .joinedload(MatterActivity.actor_membership)
        .joinedload(CompanyMembership.user),
        selectinload(Matter.tag_assignments).joinedload(MatterTagAssignment.tag),
        selectinload(Matter.cause_list_entries),
        selectinload(Matter.court_orders),
        selectinload(Matter.court_sync_runs)
        .joinedload(MatterCourtSyncRun.triggered_by_membership)
        .joinedload(CompanyMembership.user),
        selectinload(Matter.court_sync_jobs)
        .joinedload(MatterCourtSyncJob.requested_by_membership)
        .joinedload(CompanyMembership.user),
        selectinload(Matter.attachments)
        .joinedload(MatterAttachment.uploaded_by_membership)
        .joinedload(CompanyMembership.user),
        selectinload(Matter.time_entries)
        .joinedload(MatterTimeEntry.author_membership)
        .joinedload(CompanyMembership.user),
        selectinload(Matter.time_entries).selectinload(MatterTimeEntry.invoice_line_item),
        selectinload(Matter.invoices)
        .joinedload(MatterInvoice.issued_by_membership)
        .joinedload(CompanyMembership.user),
        selectinload(Matter.invoices).selectinload(MatterInvoice.line_items),
        selectinload(Matter.invoices)
        .selectinload(MatterInvoice.payment_attempts)
        .joinedload(MatterInvoicePaymentAttempt.initiated_by_membership)
        .joinedload(CompanyMembership.user),
    ]
    if include_attachment_chunks:
        options.append(selectinload(Matter.attachments).selectinload(MatterAttachment.chunks))
    return tuple(options)


def _matter_lock_statement(
    *,
    company_id: str,
    matter_id: str,
    shared: bool = False,
):
    """Compile to a bare parent-row lifecycle lock on PostgreSQL.

    Locking the eager-load statement would ask PostgreSQL to lock nullable
    outer-join rows and can fail with ``FOR UPDATE cannot be applied to the
    nullable side of an outer join``. ``FOR SHARE`` is used by independent
    operational child writers: they may proceed together, while still fencing
    the ``UPDATE`` performed by disposal or reopening.
    """

    return (
        select(Matter)
        .where(Matter.id == matter_id, Matter.company_id == company_id)
        .with_for_update(of=Matter, read=shared)
    )


def _get_matter_model(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    lock_for_update: bool = False,
    lock_for_share: bool = False,
    commit_access_denial: bool = True,
    load_locked_children: bool = True,
    include_attachment_chunks: bool = False,
    refresh_existing: bool = False,
    required_access_level: str | None = None,
) -> Matter:
    if lock_for_update and lock_for_share:
        raise ValueError("Matter lock cannot be both exclusive and shared.")
    loader_options = (
        _matter_loader_options(include_attachment_chunks=include_attachment_chunks)
        if load_locked_children
        else ()
    )
    if lock_for_update or lock_for_share:
        matter = session.scalar(
            _matter_lock_statement(
                company_id=context.company.id,
                matter_id=matter_id,
                shared=lock_for_share,
            ).execution_options(populate_existing=True)
        )
    else:
        matter = session.scalar(
            select(Matter)
            .options(*loader_options)
            .where(Matter.id == matter_id, Matter.company_id == context.company.id)
            .execution_options(populate_existing=refresh_existing)
        )
    if not matter:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Matter not found.")
    effective_level = required_access_level or ("edit" if lock_for_update else "view")
    assert_access(
        session,
        context=context,
        matter=matter,
        commit_denial=commit_access_denial,
        required_level=effective_level,
    )
    if (lock_for_update or lock_for_share) and load_locked_children:
        # The row lock is already held. Populate relationships in a separate,
        # non-locking statement so nullable eager joins never participate in
        # the PostgreSQL lock clause.
        session.scalar(
            select(Matter)
            .options(*loader_options)
            .where(Matter.id == matter.id)
            .execution_options(populate_existing=True)
        )
    return matter


def _assert_membership_can_access_matter(
    session: Session,
    *,
    context: SessionContext,
    matter: Matter,
    membership: CompanyMembership,
    linked_dockets: list[IpDocketRecord],
) -> None:
    candidate_context = SessionContext(
        company=context.company,
        user=membership.user,
        membership=membership,
    )
    if can_stably_access_matter(
        session,
        context=candidate_context,
        matter=matter,
    ) and all(
        can_stably_access_ip_docket(
            session,
            context=candidate_context,
            docket=docket,
        )
        for docket in linked_dockets
    ):
        return
    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail=(
            "Assignee does not have durable access to this Matter and every "
            "active linked IP record."
        ),
    )


def _eligible_follow_up_owner(
    session: Session,
    *,
    context: SessionContext,
    matter: Matter,
    memberships: dict[str, CompanyMembership],
    membership_id: str | None,
    linked_dockets: list[IpDocketRecord],
) -> CompanyMembership | None:
    """The member when the owner path's active and access checks accept it, else None."""

    if membership_id is None:
        return None
    try:
        membership = _active_locked_assignment_membership(
            memberships, membership_id=membership_id
        )
        _assert_membership_can_access_matter(
            session,
            context=context,
            matter=matter,
            membership=membership,
            linked_dockets=linked_dockets,
        )
    except HTTPException:
        return None
    return membership


def _get_matter_attachment_model(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    attachment_id: str,
) -> MatterAttachment:
    attachment = session.scalar(
        select(MatterAttachment)
        .options(
            joinedload(MatterAttachment.uploaded_by_membership).joinedload(CompanyMembership.user),
        )
        .join(Matter, Matter.id == MatterAttachment.matter_id)
        .where(
            MatterAttachment.id == attachment_id,
            MatterAttachment.matter_id == matter_id,
            Matter.company_id == context.company.id,
        )
    )
    if not attachment:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Attachment not found.")
    return attachment


def _acquire_case_number_lock(
    session: Session,
    *,
    company_id: str,
    case_number: str,
) -> None:
    """Serialize tenant/case-number writes where PostgreSQL is available."""
    if session.get_bind().dialect.name != "postgresql":
        return
    lock_key = int.from_bytes(
        hashlib.sha256(f"{company_id}:{case_number.casefold()}".encode()).digest()[:8],
        byteorder="big",
        signed=True,
    )
    session.execute(
        text("SELECT pg_advisory_xact_lock(:lock_key)"),
        {"lock_key": lock_key},
    )


def create_matter(
    session: Session,
    *,
    context: SessionContext,
    payload: MatterCreateRequest,
    commit: bool = True,
    required_capability: str | None = None,
) -> MatterRecord:
    lock_matter_private_authority(session, company_id=context.company.id)
    assignment_memberships = lock_company_memberships_for_assignment(
        session,
        company_id=context.company.id,
        membership_ids={
            context.membership.id,
            payload.assignee_membership_id,
            payload.responsible_lawyer_membership_id,
        },
    )
    _assert_active_locked_actor(
        session,
        assignment_memberships,
        context=context,
        required_capability=(
            required_capability
            or MATTER_MUTATION_CAPABILITIES["create_matter" if commit else "import_matter"]
        ),
    )
    if payload.client_id is not None:
        # Linking the client is the same write as POST /matters/{id}/clients,
        # so it needs the same capability.
        require_locked_membership_capability(session, context.membership, "clients:edit")
    if payload.status == MatterStatus.DISPOSED.value:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "A matter cannot be created in a disposed state. Create it in "
                "an operational state, then use the lifecycle status endpoint "
                "with archive capability, concurrency guards, and a reason."
            ),
        )
    from caseops_api.services.saas_billing import assert_matter_limit

    assert_matter_limit(session, context=context)
    existing_matter = session.scalar(
        select(Matter).where(
            Matter.company_id == context.company.id,
            Matter.matter_code == payload.matter_code.strip(),
        )
    )
    if existing_matter:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A matter with this code already exists for the current company.",
        )
    normalized_case_number = payload.case_number.strip() if payload.case_number else None
    if normalized_case_number:
        # The application-level duplicate check alone is race-prone. Serialize
        # same-tenant/same-case-number writes on PostgreSQL so concurrent API
        # creates and bulk-import rows cannot both pass the check. SQLite test
        # databases intentionally use the ordinary validation path.
        _acquire_case_number_lock(
            session,
            company_id=context.company.id,
            case_number=normalized_case_number,
        )
        existing_case_number = session.scalar(
            select(Matter.id).where(
                Matter.company_id == context.company.id,
                func.lower(Matter.case_number) == normalized_case_number.lower(),
            )
        )
        if existing_case_number:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="A matter with this case number already exists for the current company.",
            )
    assignee = (
        assignment_memberships.get(payload.assignee_membership_id)
        if payload.assignee_membership_id
        else None
    )
    responsible_lawyer = (
        assignment_memberships.get(payload.responsible_lawyer_membership_id)
        if payload.responsible_lawyer_membership_id
        else None
    )
    for membership_id, membership in (
        (payload.assignee_membership_id, assignee),
        (payload.responsible_lawyer_membership_id, responsible_lawyer),
    ):
        if membership_id and (
            membership is None or not membership.is_active or not membership.user.is_active
        ):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Assignee membership was not found in the current company.",
            )
    team = None
    if payload.team_id:
        team = session.scalar(
            select(Team)
            .where(
                Team.id == payload.team_id,
                Team.company_id == context.company.id,
                Team.is_active.is_(True),
            )
            .with_for_update(of=Team)
            .execution_options(populate_existing=True)
        )
        if team is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Team does not belong to this company or is inactive.",
            )
        if context.company.team_scoping_enabled:
            for label, membership in (
                ("Matter owner", assignee),
                ("Responsible lawyer", responsible_lawyer),
            ):
                if membership is None:
                    continue
                belongs = session.scalar(
                    select(TeamMembership.id).where(
                        TeamMembership.team_id == team.id,
                        TeamMembership.membership_id == membership.id,
                    )
                )
                if belongs is None:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail=f"{label} must belong to the assigned team.",
                    )
    forum_selection = _resolve_forum_selection(
        session,
        forum_level=payload.forum_level,
        court_id=payload.court_id,
        court_name=payload.court_name,
        forum_catalog_entry_id=payload.forum_catalog_entry_id,
        forum_state=payload.forum_state,
        forum_district=payload.forum_district,
        forum_city=payload.forum_city,
        forum_consumer_level=payload.forum_consumer_level,
    )
    linked_client = None
    if payload.client_id is not None:
        from caseops_api.services.clients import resolve_linkable_client

        linked_client = resolve_linkable_client(
            session, context=context, client_id=payload.client_id,
        )

    matter = Matter(
        company_id=context.company.id,
        assignee_membership_id=assignee.id if assignee else None,
        responsible_lawyer_membership_id=(responsible_lawyer.id if responsible_lawyer else None),
        team_id=team.id if team else None,
        title=payload.title.strip(),
        matter_code=payload.matter_code.strip(),
        matter_type=payload.matter_type.strip() if payload.matter_type else None,
        # A linked client's name replaces any typed name before anything reads
        # the Matter (the case-tracking auto-link below uses it as a party).
        client_name=(
            linked_client.name
            if linked_client is not None
            else payload.client_name.strip()
            if payload.client_name
            else None
        ),
        client_code=payload.client_code.strip() if payload.client_code else None,
        client_contact_number=(
            payload.client_contact_number.strip() if payload.client_contact_number else None
        ),
        client_email=str(payload.client_email).strip().lower() if payload.client_email else None,
        opposing_party=payload.opposing_party.strip() if payload.opposing_party else None,
        opposing_counsel=(payload.opposing_counsel.strip() if payload.opposing_counsel else None),
        case_number=normalized_case_number,
        temporary_e_case_number=payload.temporary_e_case_number,
        filing_number=payload.filing_number.strip() if payload.filing_number else None,
        filing_date=payload.filing_date,
        cnr_number=payload.cnr_number.strip() if payload.cnr_number else None,
        status=payload.status,
        is_active=payload.status != MatterStatus.DISPOSED.value,
        practice_area=payload.practice_area.strip(),
        forum_level=forum_selection["forum_level"] or payload.forum_level,
        court_id=forum_selection["court_id"],
        court_name=forum_selection["court_name"],
        court_forum_number=(
            payload.court_forum_number.strip() if payload.court_forum_number else None
        ),
        item_number=payload.item_number.strip() if payload.item_number else None,
        forum_catalog_entry_id=forum_selection["forum_catalog_entry_id"],
        forum_state=forum_selection["forum_state"],
        forum_district=forum_selection["forum_district"],
        forum_city=forum_selection["forum_city"],
        forum_consumer_level=forum_selection["forum_consumer_level"],
        judge_name=payload.judge_name.strip() if payload.judge_name else None,
        description=payload.description.strip() if payload.description else None,
        claim_amount_minor=payload.claim_amount_minor,
        claim_currency=payload.claim_currency.strip().upper(),
        claim_amount_notes=payload.claim_amount_notes.strip()
        if payload.claim_amount_notes
        else None,
    )
    session.add(matter)
    session.flush()
    if payload.next_hearing_on is not None:
        apply_next_hearing_update(
            session,
            matter=matter,
            new_date=payload.next_hearing_on,
            source="manual",
            actor_membership_id=context.membership.id,
            context=context,
            reason="matter_created",
            manual_lock=payload.next_hearing_manual_lock,
        )
    _append_activity(
        session,
        matter_id=matter.id,
        actor_membership_id=context.membership.id,
        event_type="matter_created",
        title="Matter created",
        detail=f"{matter.matter_code} created as {matter.status}.",
    )
    case_tracking_auto_link = auto_link_matter_case_tracking(
        session,
        context=context,
        matter=matter,
    )
    if case_tracking_auto_link.status in {"linked", "already_linked"}:
        _append_activity(
            session,
            matter_id=matter.id,
            actor_membership_id=context.membership.id,
            event_type="case_tracking_linked",
            title="Case tracking linked",
            detail="eCourt case tracking was linked for this matter.",
        )
    record_from_context(
        session,
        context,
        action="matter.created",
        target_type="matter",
        target_id=matter.id,
        matter_id=matter.id,
        metadata={
            "matter_code": matter.matter_code,
            "matter_type": matter.matter_type,
            "status": matter.status,
            "case_number": matter.case_number,
            "temporary_e_case_number": matter.temporary_e_case_number,
            "filing_number": matter.filing_number,
            "assignee_membership_id": matter.assignee_membership_id,
            "responsible_lawyer_membership_id": matter.responsible_lawyer_membership_id,
            "team_id": matter.team_id,
            "forum_level": matter.forum_level,
            "court_id": matter.court_id,
            "court_name": matter.court_name,
            "court_forum_number": matter.court_forum_number,
            "forum_catalog_entry_id": matter.forum_catalog_entry_id,
            "forum_state": matter.forum_state,
            "forum_district": matter.forum_district,
            "forum_city": matter.forum_city,
            "forum_consumer_level": matter.forum_consumer_level,
            "claim_amount_minor": matter.claim_amount_minor,
            "claim_currency": matter.claim_currency,
            "case_tracking_auto_link": case_tracking_auto_link.metadata(),
        },
    )
    if linked_client is not None:
        from caseops_api.services.clients import link_client_to_matter

        # The creation projection below already carries the synced name.
        link_client_to_matter(
            session,
            context=context,
            matter=matter,
            client=linked_client,
            role=None,
            role_provided=False,
            is_primary=True,
            propagate_matter_change=False,
        )
    tags_attached = False
    if payload.tag_ids or payload.tag_names:
        attach_tags_to_matter_in_tx(
            session,
            context=context,
            matter=matter,
            tag_ids=payload.tag_ids,
            tag_names=payload.tag_names,
            source="manual" if commit else "import",
        )
        tags_attached = True

    auto_conflict_check = None
    if matter.opposing_party or matter.client_name:
        auto_conflict_check, _ = auto_run_matter_conflict_check(
            session,
            context=context,
            matter=matter,
            trigger="matter_create" if commit else "bulk_import",
            previous_status=payload.status,
        )

    from caseops_api.services.private_retrieval import (
        private_source_version,
        propagate_private_source_creation,
    )

    propagate_private_source_creation(
        session,
        company_id=context.company.id,
        actor_membership_id=context.membership.id,
        idempotency_key=f"matter-created:{matter.id}",
        target_type="matter",
        target_id=matter.id,
        target_version=private_source_version(matter),
        reason_code="matter_created",
    )
    conflict_record = (
        conflict_check_record_for_context(
            session,
            context=context,
            check=auto_conflict_check,
        )
        if auto_conflict_check is not None
        else None
    )
    _upsert_matter_recent_view(
        session,
        company_id=context.company.id,
        membership_id=context.membership.id,
        matter_id=matter.id,
        ignore_missing_table=True,
    )
    if commit:
        response_matter_id = matter.id
        session.commit()
        if tags_attached:
            reloaded = session.scalar(
                select(Matter)
                .options(
                    selectinload(Matter.tag_assignments).joinedload(MatterTagAssignment.tag),
                )
                .where(Matter.id == response_matter_id, Matter.company_id == context.company.id)
                .execution_options(populate_existing=True)
            )
            if reloaded is not None:
                matter = reloaded
        else:
            session.refresh(matter)
    else:
        # Bulk import owns the transaction so the matter, audit/activity rows,
        # and import-row outcome are committed atomically. A worker crash can
        # therefore never leave a created matter behind a still-valid row.
        session.flush()
        if tags_attached:
            session.expire(matter, ["tag_assignments"])
    record = _matter_record(matter)
    if conflict_record is not None:
        record.conflict_status = "on_hold"
        record.conflict_check = conflict_record
    return record


def _created_boundary(value: date, *, end: bool = False) -> datetime:
    return datetime.combine(value, time.max if end else time.min, tzinfo=UTC)


def _escape_like_term(value: str) -> str:
    return value.strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _apply_list_filters(stmt, filters: MatterListFilters):
    if (
        filters.min_claim_amount_minor is not None
        and filters.max_claim_amount_minor is not None
        and filters.min_claim_amount_minor > filters.max_claim_amount_minor
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="min_claim_amount_minor cannot exceed max_claim_amount_minor.",
        )

    if filters.id:
        stmt = stmt.where(Matter.id == filters.id.strip())
    if filters.q:
        escaped_q = _escape_like_term(filters.q)
        needle = f"%{escaped_q}%"
        lower_needle = f"%{escaped_q.lower()}%"
        stmt = stmt.where(
            or_(
                func.lower(Matter.title).like(lower_needle, escape="\\"),
                func.lower(Matter.matter_code).like(lower_needle, escape="\\"),
                Matter.temporary_e_case_number.ilike(needle, escape="\\"),
                Matter.case_number.ilike(needle, escape="\\"),
                Matter.cnr_number.ilike(needle, escape="\\"),
                Matter.filing_number.ilike(needle, escape="\\"),
                and_(
                    Matter.client_name.is_not(None),
                    func.lower(Matter.client_name).like(lower_needle, escape="\\"),
                ),
                and_(
                    Matter.opposing_party.is_not(None),
                    func.lower(Matter.opposing_party).like(lower_needle, escape="\\"),
                ),
                Matter.court_name.ilike(needle, escape="\\"),
                Matter.court_forum_number.ilike(needle, escape="\\"),
                Matter.item_number.ilike(needle, escape="\\"),
                Matter.judge_name.ilike(needle, escape="\\"),
                Matter.opposing_counsel.ilike(needle, escape="\\"),
                Matter.client_code.ilike(needle, escape="\\"),
                Matter.description.ilike(needle, escape="\\"),
                Matter.practice_area.ilike(needle, escape="\\"),
                exists(
                    select(MatterTagAssignment.id)
                    .join(MatterTag, MatterTag.id == MatterTagAssignment.tag_id)
                    .where(
                        MatterTagAssignment.matter_id == Matter.id,
                        MatterTag.name.ilike(needle, escape="\\"),
                    )
                ),
            )
        )
    if filters.client_name:
        lower_client = f"%{_escape_like_term(filters.client_name).lower()}%"
        stmt = stmt.where(
            and_(
                Matter.client_name.is_not(None),
                func.lower(Matter.client_name).like(lower_client, escape="\\"),
            )
        )
    if filters.opposing_party:
        lower_opposing = f"%{_escape_like_term(filters.opposing_party).lower()}%"
        stmt = stmt.where(
            and_(
                Matter.opposing_party.is_not(None),
                func.lower(Matter.opposing_party).like(lower_opposing, escape="\\"),
            )
        )
    if filters.forum_level:
        stmt = stmt.where(Matter.forum_level == filters.forum_level)
    if filters.court_id:
        stmt = stmt.where(Matter.court_id == filters.court_id.strip())
    if filters.status:
        stmt = stmt.where(Matter.status == filters.status)
    if filters.exclude_status:
        stmt = stmt.where(Matter.status != filters.exclude_status)
    if filters.created_from:
        stmt = stmt.where(Matter.created_at >= _created_boundary(filters.created_from))
    if filters.created_to:
        stmt = stmt.where(Matter.created_at <= _created_boundary(filters.created_to, end=True))
    if filters.next_hearing_from:
        stmt = stmt.where(Matter.next_hearing_on >= filters.next_hearing_from)
    if filters.next_hearing_to:
        stmt = stmt.where(Matter.next_hearing_on <= filters.next_hearing_to)
    if filters.tag:
        tag_value = filters.tag.strip()
        tag_slug = slugify_tag(tag_value)
        tag_exists = (
            select(MatterTagAssignment.id)
            .join(MatterTag, MatterTag.id == MatterTagAssignment.tag_id)
            .where(MatterTagAssignment.matter_id == Matter.id)
            .where(MatterTagAssignment.company_id == Matter.company_id)
            .where(MatterTag.company_id == Matter.company_id)
            .where(
                or_(
                    MatterTag.id == tag_value,
                    MatterTag.slug == tag_slug,
                    MatterTag.name.ilike(tag_value),
                )
            )
        )
        stmt = stmt.where(tag_exists.exists())
    if filters.tags:
        # Validated here: a ValueError raised inside the Depends() filter model
        # would surface as a 500 instead of a 422.
        tag_values = list(
            dict.fromkeys(item.strip() for item in filters.tags.split(",") if item.strip())
        )
        if len(tag_values) > MAX_MATTER_LIST_TAGS or any(len(v) > 120 for v in tag_values):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=f"Filter by at most {MAX_MATTER_LIST_TAGS} tags of up to 120 characters.",
            )
        any_tag_exists = (
            select(MatterTagAssignment.id)
            .join(MatterTag, MatterTag.id == MatterTagAssignment.tag_id)
            .where(MatterTagAssignment.matter_id == Matter.id)
            .where(MatterTagAssignment.company_id == Matter.company_id)
            .where(MatterTag.company_id == Matter.company_id)
            .where(
                or_(
                    MatterTag.id.in_(tag_values),
                    MatterTag.slug.in_([slugify_tag(value) for value in tag_values]),
                )
            )
        )
        stmt = stmt.where(any_tag_exists.exists())
    if filters.has_stay is not None:
        stay_exists = (
            select(MatterCourtOrder.id)
            .where(MatterCourtOrder.matter_id == Matter.id)
            .where(MatterCourtOrder.stay_status.in_(ACTIVE_STAY_STATUSES))
        )
        stmt = stmt.where(stay_exists.exists() if filters.has_stay else ~stay_exists.exists())
    if filters.min_claim_amount_minor is not None:
        stmt = stmt.where(Matter.claim_amount_minor >= filters.min_claim_amount_minor)
    if filters.max_claim_amount_minor is not None:
        stmt = stmt.where(Matter.claim_amount_minor <= filters.max_claim_amount_minor)
    if filters.idle_days is not None:
        idle_before = datetime.now(UTC) - timedelta(days=filters.idle_days)
        stmt = stmt.where(Matter.updated_at < idle_before)
    return stmt


def list_matters(
    session: Session,
    *,
    context: SessionContext,
    limit: int | None = None,
    cursor: str | None = None,
    filters: MatterListFilters | None = None,
    include_total: bool = False,
) -> MatterListResponse:
    from caseops_api.services.pagination import (
        clamp_limit,
        decode_cursor,
        encode_cursor,
    )

    page_size = clamp_limit(limit)
    decoded = decode_cursor(cursor)
    effective_filters = filters or MatterListFilters()
    scope = (
        Matter.company_id == context.company.id,
        visible_matters_filter(session, context=context),
    )

    stmt = (
        select(
            Matter,
            _matter_has_stay_expr().label("has_stay"),
            _matter_has_interim_expr().label("has_interim_order"),
        )
        .options(
            selectinload(Matter.tag_assignments).joinedload(MatterTagAssignment.tag),
        )
        .where(*scope)
        .order_by(Matter.updated_at.desc(), Matter.id.desc())
    )
    stmt = _apply_list_filters(stmt, effective_filters)
    total_count = None
    if include_total:
        # Same tenant, access and filter predicates as the page query, but
        # without the cursor, so the total never depends on the page asked for.
        total_count = session.scalar(
            _apply_list_filters(
                select(func.count(Matter.id)).where(*scope), effective_filters
            )
        ) or 0
    if decoded is not None:
        stmt = stmt.where(
            or_(
                Matter.updated_at < decoded.updated_at,
                and_(
                    Matter.updated_at == decoded.updated_at,
                    Matter.id < decoded.id,
                ),
            )
        )

    rows = list(session.execute(stmt.limit(page_size + 1)).all())
    has_more = len(rows) > page_size
    if has_more:
        rows = rows[:page_size]
    next_cursor = (
        encode_cursor(rows[-1][0].updated_at, rows[-1][0].id) if has_more and rows else None
    )
    return MatterListResponse(
        company_id=context.company.id,
        matters=_with_court_websites(
            session,
            [
                (matter, _matter_record(matter, order_flags=(bool(has_stay), bool(has_interim))))
                for matter, has_stay, has_interim in rows
            ],
        ),
        next_cursor=next_cursor,
        total_count=total_count,
    )


def get_matter_dashboard_summary(
    session: Session,
    *,
    context: SessionContext,
    today: date | None = None,
    upcoming_limit: int = 50,
    recent_limit: int = 5,
) -> MatterDashboardSummaryResponse:
    effective_today = today or matter_calendar_today(context)
    week_out = effective_today + timedelta(days=7)
    upcoming_page_size = max(1, min(upcoming_limit, 100))
    recent_page_size = max(1, min(recent_limit, 20))
    visible_filter = visible_matters_filter(session, context=context)
    tenant_filter = Matter.company_id == context.company.id
    operational_filter = operational_matter_clause()

    total_visible_count = session.scalar(
        select(func.count(Matter.id)).where(tenant_filter, visible_filter)
    ) or 0
    active_matters_count = session.scalar(
        select(func.count(Matter.id)).where(
            tenant_filter,
            visible_filter,
            Matter.status == MatterStatus.ACTIVE.value,
        )
    ) or 0
    intake_matters_count = session.scalar(
        select(func.count(Matter.id)).where(
            tenant_filter,
            visible_filter,
            Matter.status == MatterStatus.INTAKE.value,
        )
    ) or 0
    hearings_next_7_days_count = session.scalar(
        select(func.count(Matter.id)).where(
            tenant_filter,
            visible_filter,
            operational_filter,
            Matter.next_hearing_on >= effective_today,
            Matter.next_hearing_on <= week_out,
        )
    ) or 0
    upcoming_hearings_total_count = session.scalar(
        select(func.count(Matter.id)).where(
            tenant_filter,
            visible_filter,
            operational_filter,
            Matter.next_hearing_on >= effective_today,
        )
    ) or 0
    upcoming_hearings = list(
        session.execute(
            select(
                Matter,
                _matter_has_stay_expr().label("has_stay"),
                _matter_has_interim_expr().label("has_interim_order"),
            )
            .options(
                selectinload(Matter.tag_assignments).joinedload(MatterTagAssignment.tag),
            )
            .where(
                tenant_filter,
                visible_filter,
                operational_filter,
                Matter.next_hearing_on >= effective_today,
            )
            .order_by(Matter.next_hearing_on.asc(), Matter.matter_code.asc(), Matter.id.asc())
            .limit(upcoming_page_size)
        ).all()
    )
    recent_matters = list(
        session.execute(
            select(
                Matter,
                _matter_has_stay_expr().label("has_stay"),
                _matter_has_interim_expr().label("has_interim_order"),
            )
            .outerjoin(
                UserMatterRecentView,
                and_(
                    UserMatterRecentView.matter_id == Matter.id,
                    UserMatterRecentView.company_id == context.company.id,
                    UserMatterRecentView.membership_id == context.membership.id,
                ),
            )
            .options(
                selectinload(Matter.tag_assignments).joinedload(MatterTagAssignment.tag),
            )
            .where(tenant_filter, visible_filter)
            .order_by(
                UserMatterRecentView.last_opened_at.desc().nullslast(),
                Matter.updated_at.desc(),
                Matter.created_at.desc(),
                Matter.id.desc(),
            )
            .limit(recent_page_size)
        ).all()
    )
    return MatterDashboardSummaryResponse(
        company_id=context.company.id,
        total_visible_count=total_visible_count,
        active_matters_count=active_matters_count,
        intake_matters_count=intake_matters_count,
        hearings_next_7_days_count=hearings_next_7_days_count,
        upcoming_hearings_total_count=upcoming_hearings_total_count,
        upcoming_hearings=[
            _matter_record(matter, order_flags=(bool(has_stay), bool(has_interim)))
            for matter, has_stay, has_interim in upcoming_hearings
        ],
        upcoming_hearings_limit=upcoming_page_size,
        recent_matters=[
            _matter_record(matter, order_flags=(bool(has_stay), bool(has_interim)))
            for matter, has_stay, has_interim in recent_matters
        ],
        recent_matters_limit=recent_page_size,
    )


def _is_missing_recent_views_table_error(exc: Exception) -> bool:
    message = str(exc).lower()
    return "user_matter_recent_views" in message and (
        "no such table" in message
        or "does not exist" in message
        or "undefinedtable" in message
    )


def _upsert_matter_recent_view(
    session: Session,
    *,
    company_id: str,
    membership_id: str,
    matter_id: str,
    opened_at: datetime | None = None,
    ignore_missing_table: bool = False,
) -> None:
    """Record or refresh a membership's recent open/edit timestamp for a matter."""

    timestamp = opened_at or utcnow()
    insert_fn = sqlite_insert if session.get_bind().dialect.name == "sqlite" else pg_insert
    stmt = (
        insert_fn(UserMatterRecentView)
        .values(
            company_id=company_id,
            membership_id=membership_id,
            matter_id=matter_id,
            last_opened_at=timestamp,
        )
        .on_conflict_do_update(
            index_elements=["company_id", "membership_id", "matter_id"],
            set_={"last_opened_at": timestamp},
        )
    )
    if ignore_missing_table and session.get_bind().dialect.name == "sqlite":
        try:
            session.execute(stmt)
        except (OperationalError, ProgrammingError) as exc:
            if not _is_missing_recent_views_table_error(exc):
                raise
        return
    session.execute(stmt)


def record_matter_opened(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
) -> None:
    """Record that the acting member opened ``matter_id`` without mutating ``Matter.updated_at``."""

    matter = session.scalar(
        select(Matter).where(
            Matter.id == matter_id,
            Matter.company_id == context.company.id,
        )
    )
    if matter is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Matter not found.",
        )
    assert_access(session, context=context, matter=matter)
    _upsert_matter_recent_view(
        session,
        company_id=context.company.id,
        membership_id=context.membership.id,
        matter_id=matter.id,
    )
    session.commit()


def matter_calendar_today(context: SessionContext) -> date:
    """The tenant's calendar day, which governs listing dates and "overdue".

    The server runs in UTC; between midnight and 05:30 in India its own
    ``date.today()`` is still yesterday, so a hearing listed yesterday was not
    yet "past" on the server while the browser already said it was.
    """

    return company_today(context.company)


PORTFOLIO_IDLE_DAYS = 30


def get_matter_portfolio_health(
    session: Session,
    *,
    context: SessionContext,
    today: date | None = None,
    idle_limit: int = 10,
) -> MatterPortfolioHealthResponse:
    """Counts over every visible Matter (B4-ADJ-03).

    The portfolio page computed these from one page of at most 200 Matters,
    so a larger book showed wrong totals and buckets with no sign of a cap.
    """

    effective_today = today or matter_calendar_today(context)
    week_out = effective_today + timedelta(days=7)
    idle_page_size = max(1, min(idle_limit, 50))
    scope = (
        Matter.company_id == context.company.id,
        visible_matters_filter(session, context=context),
    )
    operational_filter = operational_matter_clause()

    def buckets(column: Any) -> list[MatterCountBucket]:
        rows = session.execute(
            select(column, func.count(Matter.id)).where(*scope).group_by(column)
        ).all()
        return sorted(
            (MatterCountBucket(key=key, count=count) for key, count in rows),
            key=lambda bucket: (-bucket.count, bucket.key or ""),
        )

    status_counts = buckets(Matter.status)
    by_status = {bucket.key: bucket.count for bucket in status_counts}
    hearings_next_7_days_count = session.scalar(
        select(func.count(Matter.id)).where(
            *scope,
            operational_filter,
            Matter.next_hearing_on >= effective_today,
            Matter.next_hearing_on <= week_out,
        )
    ) or 0
    idle_before = datetime.now(UTC) - timedelta(days=PORTFOLIO_IDLE_DAYS)
    idle_filter = (Matter.status == MatterStatus.ACTIVE.value, Matter.updated_at < idle_before)
    idle_active_count = session.scalar(
        select(func.count(Matter.id)).where(*scope, *idle_filter)
    ) or 0
    idle_active_matters = list(
        session.execute(
            select(
                Matter,
                _matter_has_stay_expr().label("has_stay"),
                _matter_has_interim_expr().label("has_interim_order"),
            )
            .options(
                selectinload(Matter.tag_assignments).joinedload(MatterTagAssignment.tag),
            )
            .where(*scope, *idle_filter)
            .order_by(Matter.updated_at.asc(), Matter.id.asc())
            .limit(idle_page_size)
        ).all()
    )
    return MatterPortfolioHealthResponse(
        company_id=context.company.id,
        total_visible_count=sum(by_status.values()),
        active_matters_count=by_status.get(MatterStatus.ACTIVE.value, 0),
        intake_matters_count=by_status.get(MatterStatus.INTAKE.value, 0),
        hearings_next_7_days_count=hearings_next_7_days_count,
        status_counts=status_counts,
        forum_level_counts=buckets(Matter.forum_level),
        practice_area_counts=buckets(Matter.practice_area),
        idle_after_days=PORTFOLIO_IDLE_DAYS,
        idle_active_count=idle_active_count,
        idle_active_matters=[
            _matter_record(matter, order_flags=(bool(has_stay), bool(has_interim)))
            for matter, has_stay, has_interim in idle_active_matters
        ],
        idle_active_limit=idle_page_size,
    )


def _encode_hearing_portfolio_cursor(
    next_hearing_on: date,
    matter_code: str,
    matter_id: str,
) -> str:
    from caseops_api.services.pagination import encode_keyset_payload

    return encode_keyset_payload(
        {"d": next_hearing_on.isoformat(), "c": matter_code, "i": matter_id}
    )


def _decode_hearing_portfolio_cursor(value: str) -> tuple[date, str, str]:
    from caseops_api.services.pagination import decode_keyset_payload

    detail = "Invalid hearing portfolio pagination cursor."
    payload = decode_keyset_payload(value, detail=detail)
    if set(payload.keys()) != {"d", "c", "i"}:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=detail)
    raw_d, raw_c, raw_i = payload.get("d"), payload.get("c"), payload.get("i")
    if (
        type(raw_d) is not str
        or not raw_d
        or type(raw_c) is not str
        or not raw_c
        or type(raw_i) is not str
        or not raw_i
    ):
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=detail)
    try:
        parsed_date = date.fromisoformat(raw_d)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=detail,
        ) from exc
    return parsed_date, raw_c, raw_i


def _encode_hearing_follow_up_cursor(queue: str, matter: Matter) -> str:
    from caseops_api.services.pagination import encode_keyset_payload

    if queue == "overdue":
        assert matter.next_hearing_on is not None
        return encode_keyset_payload(
            {
                "q": "overdue",
                "d": matter.next_hearing_on.isoformat(),
                "c": matter.matter_code,
                "i": matter.id,
            }
        )
    return encode_keyset_payload(
        {
            "q": "missing_date",
            "t": matter.created_at.isoformat(),
            "i": matter.id,
        }
    )


def _decode_hearing_follow_up_cursor(
    value: str,
    *,
    expected_queue: str,
) -> tuple[date, str, str] | tuple[datetime, str]:
    from caseops_api.services.pagination import decode_keyset_payload

    detail = "Invalid hearing follow-up pagination cursor."
    payload = decode_keyset_payload(value, detail=detail)
    if payload.get("q") != expected_queue:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=detail)
    if expected_queue == "overdue":
        if set(payload.keys()) != {"q", "d", "c", "i"}:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=detail)
        raw_d, raw_c, raw_i = payload.get("d"), payload.get("c"), payload.get("i")
        if (
            type(raw_d) is not str
            or not raw_d
            or type(raw_c) is not str
            or not raw_c
            or type(raw_i) is not str
            or not raw_i
        ):
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=detail)
        try:
            return date.fromisoformat(raw_d), raw_c, raw_i
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=detail,
            ) from exc
    if set(payload.keys()) != {"q", "t", "i"}:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=detail)
    raw_t, raw_i = payload.get("t"), payload.get("i")
    if type(raw_t) is not str or not raw_t or type(raw_i) is not str or not raw_i:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=detail)
    try:
        return datetime.fromisoformat(raw_t), raw_i
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=detail,
        ) from exc


def list_matter_hearing_portfolio(
    session: Session,
    *,
    context: SessionContext,
    hearing_date: date | None = None,
    upcoming: bool = False,
    limit: int = 500,
    cursor: str | None = None,
    include_total: bool = True,
    today: date | None = None,
) -> MatterHearingPortfolioResponse:
    """Visible operational matters with a next-hearing date.

    ``upcoming`` keeps only hearings on or after the tenant's calendar day.
    Past listing dates are the hearing follow-up queue's job
    (:func:`list_matter_hearing_follow_up`); the two reads share one
    operational rule and one calendar day, so together they list every such
    matter exactly once. An exact ``hearing_date`` is the user's explicit
    choice and is applied as given.
    """
    from caseops_api.services.pagination import keyset_3_asc

    decoded_cursor = _decode_hearing_portfolio_cursor(cursor) if cursor is not None else None
    effective_today = today or matter_calendar_today(context)
    page_size = max(1, min(limit, 1000))
    visible_filter = visible_matters_filter(session, context=context)
    tenant_filter = Matter.company_id == context.company.id
    filters = [
        tenant_filter,
        visible_filter,
        operational_matter_clause(),
        Matter.next_hearing_on.is_not(None),
    ]
    if hearing_date is not None:
        filters.append(Matter.next_hearing_on == hearing_date)
    elif upcoming:
        filters.append(Matter.next_hearing_on >= effective_today)
    total_count: int | None = (
        int(session.scalar(select(func.count(Matter.id)).where(*filters)) or 0)
        if include_total
        else None
    )
    page_filters = list(filters)
    if decoded_cursor is not None:
        c_date, c_code, c_id = decoded_cursor
        page_filters.append(
            keyset_3_asc(
                Matter.next_hearing_on,
                Matter.matter_code,
                Matter.id,
                c_date,
                c_code,
                c_id,
            )
        )
    rows = list(
        session.execute(
            select(
                Matter,
                _matter_has_stay_expr().label("has_stay"),
                _matter_has_interim_expr().label("has_interim_order"),
            )
            .options(
                selectinload(Matter.tag_assignments).joinedload(MatterTagAssignment.tag),
            )
            .where(*page_filters)
            .order_by(Matter.next_hearing_on.asc(), Matter.matter_code.asc(), Matter.id.asc())
            .limit(page_size + 1)
        ).all()
    )
    has_more = len(rows) > page_size
    page_rows = rows[:page_size]
    next_cursor = (
        _encode_hearing_portfolio_cursor(
            page_rows[-1][0].next_hearing_on,
            page_rows[-1][0].matter_code,
            page_rows[-1][0].id,
        )
        if has_more and page_rows and page_rows[-1][0].next_hearing_on is not None
        else None
    )
    return MatterHearingPortfolioResponse(
        company_id=context.company.id,
        matters=[
            _matter_record(matter, order_flags=(bool(has_stay), bool(has_interim)))
            for matter, has_stay, has_interim in page_rows
        ],
        total_count=total_count,
        limit=page_size,
        truncated=has_more,
        next_cursor=next_cursor,
        today=effective_today,
    )


def list_matter_hearing_follow_up(
    session: Session,
    *,
    context: SessionContext,
    today: date | None = None,
    limit: int = 200,
    offset: int = 0,
    cursor: str | None = None,
    include_total: bool = True,
    queue: str | None = None,
) -> MatterHearingFollowUpResponse:
    from caseops_api.services.pagination import (
        keyset_3_asc,
        keyset_desc_desc,
        validate_cursor_offset_exclusivity,
    )

    effective_today = today or matter_calendar_today(context)
    page_size = max(1, min(limit, 500))
    offset = max(0, offset)
    validate_cursor_offset_exclusivity(cursor=cursor, offset=offset)
    if cursor is not None and queue not in ("overdue", "missing_date"):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Specify queue ('overdue' or 'missing_date') when using cursor pagination.",
        )
    decoded_cursor = (
        _decode_hearing_follow_up_cursor(cursor, expected_queue=queue)
        if cursor is not None and queue is not None
        else None
    )
    visible_filter = visible_matters_filter(session, context=context)
    scope_filters = [Matter.company_id == context.company.id, visible_filter]
    # Past listing date: every operational matter (Intake and On hold too), the
    # same rule the hearing portfolio uses, so a matter is never in one list and
    # missing from the other. Missing date stays Active-only: a matter still in
    # Intake is not expected to have a listing yet.
    overdue_filters = [
        *scope_filters,
        operational_matter_clause(),
        Matter.next_hearing_on < effective_today,
    ]
    missing_filters = [
        *scope_filters,
        Matter.status == MatterStatus.ACTIVE.value,
        Matter.is_active.is_(True),
        Matter.next_hearing_on.is_(None),
    ]

    if include_total:
        overdue_count: int | None = int(
            session.scalar(select(func.count(Matter.id)).where(*overdue_filters)) or 0
        )
        missing_count: int | None = int(
            session.scalar(select(func.count(Matter.id)).where(*missing_filters)) or 0
        )
    else:
        overdue_count = None
        missing_count = None

    overdue: list[tuple[Matter, bool, bool]] = []
    overdue_more = False
    if queue in (None, "overdue"):
        overdue_stmt = (
            select(
                Matter,
                _matter_has_stay_expr().label("has_stay"),
                _matter_has_interim_expr().label("has_interim_order"),
            )
            .options(
                selectinload(Matter.tag_assignments).joinedload(MatterTagAssignment.tag),
            )
            .where(*overdue_filters)
        )
        if queue == "overdue" and decoded_cursor is not None:
            c_date, c_code, c_id = decoded_cursor  # type: ignore[misc]
            overdue_stmt = overdue_stmt.where(
                keyset_3_asc(
                    Matter.next_hearing_on,
                    Matter.matter_code,
                    Matter.id,
                    c_date,
                    c_code,
                    c_id,
                )
            )
        overdue_stmt = overdue_stmt.order_by(
            Matter.next_hearing_on.asc(), Matter.matter_code.asc(), Matter.id.asc()
        )
        if decoded_cursor is None and offset > 0:
            overdue_stmt = overdue_stmt.offset(offset)
        overdue_rows = [
            (matter, bool(has_stay), bool(has_interim))
            for matter, has_stay, has_interim in session.execute(
                overdue_stmt.limit(page_size + 1)
            ).all()
        ]
        overdue_more = len(overdue_rows) > page_size
        overdue = overdue_rows[:page_size]

    missing: list[tuple[Matter, bool, bool]] = []
    missing_more = False
    if queue in (None, "missing_date"):
        missing_stmt = (
            select(
                Matter,
                _matter_has_stay_expr().label("has_stay"),
                _matter_has_interim_expr().label("has_interim_order"),
            )
            .options(
                selectinload(Matter.tag_assignments).joinedload(MatterTagAssignment.tag),
            )
            .where(*missing_filters)
        )
        if queue == "missing_date" and decoded_cursor is not None:
            c_created_at, c_id = decoded_cursor  # type: ignore[misc]
            missing_stmt = missing_stmt.where(
                keyset_desc_desc(
                    Matter.created_at,
                    Matter.id,
                    c_created_at,
                    c_id,
                )
            )
        missing_stmt = missing_stmt.order_by(Matter.created_at.desc(), Matter.id.desc())
        if decoded_cursor is None and offset > 0:
            missing_stmt = missing_stmt.offset(offset)
        missing_rows = [
            (matter, bool(has_stay), bool(has_interim))
            for matter, has_stay, has_interim in session.execute(
                missing_stmt.limit(page_size + 1)
            ).all()
        ]
        missing_more = len(missing_rows) > page_size
        missing = missing_rows[:page_size]

    next_cursor: str | None = None
    if queue == "overdue" and overdue_more and overdue:
        next_cursor = _encode_hearing_follow_up_cursor("overdue", overdue[-1][0])
    elif queue == "missing_date" and missing_more and missing:
        next_cursor = _encode_hearing_follow_up_cursor("missing_date", missing[-1][0])

    return MatterHearingFollowUpResponse(
        company_id=context.company.id,
        overdue_matters=[
            _matter_record(matter, order_flags=(has_stay, has_interim))
            for matter, has_stay, has_interim in overdue
        ],
        missing_date_matters=[
            _matter_record(matter, order_flags=(has_stay, has_interim))
            for matter, has_stay, has_interim in missing
        ],
        overdue_count=overdue_count,
        missing_date_count=missing_count,
        limit=page_size,
        offset=offset,
        truncated=overdue_more or missing_more,
        next_cursor=next_cursor,
        today=effective_today,
    )


def _with_conflict_hold_state(
    session: Session,
    *,
    context: SessionContext,
    matter: Matter,
    record: MatterRecord,
) -> MatterRecord:
    if _status_value(matter.status) != MatterStatus.ON_HOLD.value:
        return record
    latest = latest_conflict_check_for_matter(session, context=context, matter=matter)
    if (
        latest is not None
        and latest.matter_lifecycle_version == matter.lifecycle_version
        and latest.status in {"pending", "conflicted"}
    ):
        record.conflict_status = "conflicted" if latest.status == "conflicted" else "on_hold"
        record.conflict_check = latest
    return record


def get_matter(session: Session, *, context: SessionContext, matter_id: str) -> MatterRecord:
    matter = _get_matter_model(session, context=context, matter_id=matter_id)
    record = _with_court_websites(session, [(matter, _matter_record(matter))])[0]
    return _with_conflict_hold_state(session, context=context, matter=matter, record=record)


def list_responsible_lawyer_candidates(
    session: Session, *, context: SessionContext, matter_id: str
) -> list[str]:
    """Membership ids update_matter would accept as this Matter's responsible lawyer.

    The same checks the save applies, without its locks: an active member and
    user, a member of the assigned team when team scoping is on, and durable
    access to the Matter and every active linked IP record (walls,
    restriction, grants). The save still re-validates under its locks.
    """

    matter = _get_matter_model(
        session, context=context, matter_id=matter_id, load_locked_children=False
    )
    linked_dockets = list(
        session.scalars(
            _active_linked_docket_statement(
                company_id=context.company.id,
                matter_id=matter.id,
            )
        )
    )
    memberships = list(
        session.scalars(
            select(CompanyMembership)
            .options(joinedload(CompanyMembership.user))
            .where(CompanyMembership.company_id == context.company.id)
            .where(CompanyMembership.is_active.is_(True))
            .order_by(CompanyMembership.id)
        )
    )
    team_member_ids: set[str] | None = None
    if context.company.team_scoping_enabled and matter.team_id:
        team_member_ids = set(
            session.scalars(
                select(TeamMembership.membership_id).where(
                    TeamMembership.team_id == matter.team_id
                )
            )
        )
    eligible: list[str] = []
    for membership in memberships:
        if membership.user is None or not membership.user.is_active:
            continue
        if team_member_ids is not None and membership.id not in team_member_ids:
            continue
        try:
            _assert_membership_can_access_matter(
                session,
                context=context,
                matter=matter,
                membership=membership,
                linked_dockets=linked_dockets,
            )
        except HTTPException:
            continue
        eligible.append(membership.id)
    return eligible


def matter_code_available(
    session: Session,
    *,
    context: SessionContext,
    code: str,
) -> dict:
    """Pre-submit guard for the intake → matter promotion dialog
    (BUG-021 / Strict Ledger #3). Returns
    ``{available: bool, normalised: str, suggestion: str | None}``.

    - ``normalised`` is the upper-cased + stripped form the backend
      will actually persist; the UI should reflect this so the user
      knows what they're submitting.
    - ``suggestion`` is the next lexically-bumped variant when the
      code is taken (e.g. ``CR-2026-099 → CR-2026-100``); the dialog
      uses it as a one-click 'Try this' affordance, mirroring the
      post-failure auto-suggest the BUG-017 fix shipped — but now the
      user gets it BEFORE the failed submit.
    Tenant-scoped: codes from other companies cannot leak in either
    the availability check or the suggestion.
    """
    try:
        normalised = normalize_matter_code(code)
    except ValueError:
        return {
            "available": False,
            "normalised": (code or "").strip().upper(),
            "suggestion": None,
            "reason": MATTER_CODE_ERROR,
        }
    existing = session.scalar(
        select(Matter.id).where(
            Matter.company_id == context.company.id,
            Matter.matter_code == normalised,
        )
    )
    if existing is None:
        return {
            "available": True,
            "normalised": normalised,
            "suggestion": None,
            "reason": None,
        }
    suggestion = _next_available_code(
        session,
        company_id=context.company.id,
        code=normalised,
    )
    return {
        "available": False,
        "normalised": normalised,
        "suggestion": suggestion,
        "reason": "Matter code is already in use in this workspace.",
    }


def _next_available_code(
    session: Session,
    *,
    company_id: str,
    code: str,
    max_iters: int = 100,
) -> str | None:
    """Bump the trailing numeric segment until we find a free code.
    Mirrors the frontend ``suggestNextMatterCode`` so server + client
    suggest the same value on a duplicate. Returns None when no
    trailing number is found OR the bump search is exhausted (very
    unlikely — the cap is just a hard safety stop)."""
    trailing_digits = len(code) - len(code.rstrip("0123456789"))
    if trailing_digits == 0:
        return None

    prefix = code[:-trailing_digits]
    digits = code[-trailing_digits:]
    width = len(digits)
    n = int(digits)
    for _ in range(max_iters):
        n += 1
        candidate = f"{prefix}{str(n).zfill(width)}"
        taken = session.scalar(
            select(Matter.id).where(
                Matter.company_id == company_id,
                Matter.matter_code == candidate,
            )
        )
        if taken is None:
            return candidate
    return None


def update_matter(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    payload: MatterUpdateRequest,
    commit: bool = True,
    commit_access_denial: bool = True,
) -> MatterRecord:
    lock_matter_private_authority(session, company_id=context.company.id)
    requested_updates = payload.model_dump(exclude_unset=True)
    matter_roles = _discover_matter_role_snapshot(
        session,
        company_id=context.company.id,
        matter_id=matter_id,
    )
    linked_docket_snapshot = _discover_active_linked_docket_snapshot(
        session,
        company_id=context.company.id,
        matter_id=matter_id,
    )
    team_access_changing = "team_id" in requested_updates
    linked_role_snapshot = (
        _discover_linked_docket_role_snapshot(
            session,
            company_id=context.company.id,
            expected_dockets=linked_docket_snapshot,
        )
        if team_access_changing
        else {}
    )
    linked_role_membership_ids = {
        membership_id
        for membership_ids in linked_role_snapshot.values()
        for membership_id in membership_ids
    }
    resulting_assignee_id = requested_updates.get(
        "assignee_membership_id", matter_roles.assignee_membership_id
    )
    resulting_responsible_id = requested_updates.get(
        "responsible_lawyer_membership_id",
        matter_roles.responsible_lawyer_membership_id,
    )
    resulting_team_id = requested_updates.get("team_id", matter_roles.team_id)
    matter, assignment_memberships, linked_dockets = _lock_matter_assignment_fence(
        session,
        context=context,
        matter_id=matter_id,
        matter_roles=matter_roles,
        linked_docket_snapshot=linked_docket_snapshot,
        additional_membership_ids={
            resulting_assignee_id,
            resulting_responsible_id,
            *linked_role_membership_ids,
        },
        required_capability=MATTER_MUTATION_CAPABILITIES["update_matter"],
        team_ids_to_lock={matter_roles.team_id, resulting_team_id},
        commit_access_denial=commit_access_denial,
        load_locked_children=False,
    )
    # Metadata responses do not need the workspace graph under the tenant lock.
    matter = session.scalar(
        select(Matter)
        .options(
            raiseload("*"),
            selectinload(Matter.tag_assignments).joinedload(MatterTagAssignment.tag),
            _court_order_flags_loader(),
        )
        .where(Matter.id == matter_id, Matter.company_id == context.company.id)
        .execution_options(populate_existing=True)
    )
    if matter is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Matter not found.")
    if (
        team_access_changing
        and _linked_docket_role_snapshot(
            session,
            dockets=linked_dockets,
        )
        != linked_role_snapshot
    ):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "matter_linked_ip_responsibility_changed",
                "message": "Linked IP responsibility changed; reload and retry.",
            },
        )

    updates = requested_updates
    provided_update_fields = set(updates)
    expected_updated_at = updates.pop("expected_updated_at", None)
    _assert_expected_updated_at(matter, expected_updated_at=expected_updated_at)
    from caseops_api.services.private_retrieval import private_source_version

    previous_private_source_version = private_source_version(matter)
    if updates.get("status") is None:
        updates.pop("status", None)
    status_before = _status_value(matter.status)
    requested_status = _status_value(updates.get("status"))
    if not matter_is_operational(matter) and provided_update_fields:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "Disposed or inactive matters are immutable. Reopen the matter "
                "to intake through the lifecycle status endpoint before editing it."
            ),
        )
    if not updates:
        return _matter_record(matter)
    if requested_status == MatterStatus.DISPOSED.value:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "Disposing a matter requires the lifecycle status endpoint, "
                "an expected prior status, updated_at token, and reason."
            ),
        )
    if (
        status_before == MatterStatus.ON_HOLD.value
        and requested_status is not None
        and requested_status != MatterStatus.ON_HOLD.value
        and matter_has_active_conflict_hold(
            session,
            company_id=context.company.id,
            matter=matter,
        )
    ):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "This matter is on conflict hold. A partner, admin, or owner must "
                "clear or waive the pending conflict check before activating it."
            ),
        )
    party_before = (
        (matter.client_name or "").strip().casefold(),
        (matter.opposing_party or "").strip().casefold(),
    )
    requested_tag_names = updates.pop("tag_names", None)
    claim_before = {
        "claim_amount_minor": matter.claim_amount_minor,
        "claim_currency": matter.claim_currency,
        "claim_amount_notes": matter.claim_amount_notes,
    }
    forum_before = _forum_snapshot(matter)
    assignee_membership_id = updates.pop("assignee_membership_id", None)
    assignee_changed = "assignee_membership_id" in payload.model_dump(exclude_unset=True)
    if assignee_changed:
        if assignee_membership_id is None:
            matter.assignee_membership_id = None
        else:
            assignee = assignment_memberships.get(assignee_membership_id)
            if assignee is None or not assignee.is_active or not assignee.user.is_active:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Assignee membership was not found in the current company.",
                )
            matter.assignee_membership_id = assignee.id

    responsible_membership_id = updates.pop("responsible_lawyer_membership_id", None)
    responsible_changed = "responsible_lawyer_membership_id" in payload.model_dump(
        exclude_unset=True
    )
    if responsible_changed:
        if responsible_membership_id is None:
            matter.responsible_lawyer_membership_id = None
        else:
            responsible = assignment_memberships.get(responsible_membership_id)
            if responsible is None or not responsible.is_active or not responsible.user.is_active:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Assignee membership was not found in the current company.",
                )
            matter.responsible_lawyer_membership_id = responsible.id

    # Sprint 8c: validate team membership lives in this company before
    # letting the setattr loop below accept it (otherwise a rogue
    # `team_id` from tenant A could land on tenant B's matter via a
    # raw foreign-key write).
    if "team_id" in updates:
        team_id = updates.pop("team_id")
        if team_id is None:
            matter.team_id = None
        else:
            from caseops_api.db.models import Team

            belongs = session.scalar(
                select(Team.id)
                .where(Team.id == team_id)
                .where(Team.company_id == context.company.id)
            )
            if belongs is None:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Team does not belong to this company.",
                )
            matter.team_id = team_id

    if context.company.team_scoping_enabled and matter.team_id:
        for label, membership_id in (
            ("Matter owner", matter.assignee_membership_id),
            ("Responsible lawyer", matter.responsible_lawyer_membership_id),
        ):
            if membership_id is None:
                continue
            belongs = session.scalar(
                select(TeamMembership.id).where(
                    TeamMembership.team_id == matter.team_id,
                    TeamMembership.membership_id == membership_id,
                )
            )
            if belongs is None:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"{label} must belong to the assigned team.",
                )

    if assignee_changed or responsible_changed or team_access_changing:
        # Make the prospective Matter role visible to the access predicates;
        # failures still roll back atomically before the endpoint commits.
        session.flush()
        resulting_role_ids = {
            matter.assignee_membership_id,
            matter.responsible_lawyer_membership_id,
        } - {None}
        if team_access_changing:
            resulting_role_ids = {
                membership_id
                for membership_ids in _linked_docket_role_snapshot(
                    session,
                    dockets=linked_dockets,
                ).values()
                for membership_id in membership_ids
            }
        for membership_id in sorted(resulting_role_ids):
            membership = assignment_memberships.get(membership_id)
            if membership is None or not membership.is_active or not membership.user.is_active:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail={
                        "code": "ip_matter_responsibility_inactive",
                        "message": (
                            "Every resulting Matter responsibility must name an "
                            "active member before linked IP work can be updated."
                        ),
                    },
                )
            _assert_membership_can_access_matter(
                session,
                context=context,
                matter=matter,
                membership=membership,
                linked_dockets=linked_dockets,
            )

    if "matter_code" in updates:
        requested_code = updates.pop("matter_code")
        if requested_code is not None and requested_code != matter.matter_code:
            existing_matter = session.scalar(
                select(Matter).where(
                    Matter.company_id == context.company.id,
                    Matter.matter_code == requested_code,
                    Matter.id != matter.id,
                )
            )
            if existing_matter:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="A matter with this code already exists for the current company.",
                )
            matter.matter_code = requested_code

    if "case_number" in updates:
        requested_case_number = updates.pop("case_number")
        if isinstance(requested_case_number, str):
            requested_case_number = requested_case_number.strip() or None
        if requested_case_number and requested_case_number != matter.case_number:
            _acquire_case_number_lock(
                session,
                company_id=context.company.id,
                case_number=requested_case_number,
            )
            existing_case_number = session.scalar(
                select(Matter.id).where(
                    Matter.company_id == context.company.id,
                    func.lower(Matter.case_number) == requested_case_number.lower(),
                    Matter.id != matter.id,
                )
            )
            if existing_case_number:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=(
                        "A matter with this case number already exists for the current company."
                    ),
                )
        matter.case_number = requested_case_number

    if FORUM_SELECTION_FIELDS & updates.keys():
        forum_fields_provided = FORUM_SELECTION_FIELDS & provided_update_fields
        catalog_entry_was_provided = "forum_catalog_entry_id" in forum_fields_provided
        court_id_was_provided = "court_id" in forum_fields_provided
        court_name_was_provided = "court_name" in forum_fields_provided

        # A caller changing forum identity without resubmitting the catalog ID
        # is choosing a new catalog/free-text resolution. Retaining the old ID
        # would make the catalog branch silently discard the supplied court.
        catalog_entry_id = updates.pop(
            "forum_catalog_entry_id",
            matter.forum_catalog_entry_id if catalog_entry_was_provided else None,
        )
        court_id = updates.pop(
            "court_id",
            matter.court_id
            if court_id_was_provided or not court_name_was_provided
            else None,
        )
        forum_selection = _resolve_forum_selection(
            session,
            forum_level=updates.pop("forum_level", matter.forum_level),
            court_id=court_id,
            court_name=updates.pop("court_name", matter.court_name),
            forum_catalog_entry_id=catalog_entry_id,
            forum_state=updates.pop(
                "forum_state", None if court_name_was_provided else matter.forum_state
            ),
            forum_district=updates.pop(
                "forum_district", None if court_name_was_provided else matter.forum_district
            ),
            forum_city=updates.pop(
                "forum_city", None if court_name_was_provided else matter.forum_city
            ),
            forum_consumer_level=updates.pop(
                "forum_consumer_level",
                None if court_name_was_provided else matter.forum_consumer_level,
            ),
        )
        _apply_forum_selection(matter, forum_selection)

    next_hearing_changed = "next_hearing_on" in updates
    next_hearing_on = updates.pop("next_hearing_on", None)
    next_hearing_manual_lock = updates.pop("next_hearing_manual_lock", None)

    for field_name, value in updates.items():
        if field_name == "claim_currency" and isinstance(value, str):
            value = value.strip().upper()
        if field_name == "claim_amount_notes" and isinstance(value, str):
            value = value.strip() or None
        if field_name in {
            "cnr_number", "filing_number", "temporary_e_case_number"
        } and isinstance(value, str):
            value = value.strip() or None
        if field_name in {"title", "practice_area"} and isinstance(value, str):
            value = value.strip()
        if field_name in {
            "client_name",
            "client_code",
            "client_contact_number",
            "client_email",
            "matter_type",
            "opposing_party",
            "opposing_counsel",
            "court_name",
            "court_forum_number",
            "item_number",
            "judge_name",
            "description",
        } and isinstance(value, str):
            value = value.strip() or None
        setattr(matter, field_name, value)
    if next_hearing_changed and next_hearing_on is not None:
        apply_next_hearing_update(
            session,
            matter=matter,
            new_date=next_hearing_on,
            source="manual",
            actor_membership_id=context.membership.id,
            context=context,
            reason="matter_updated",
            manual_lock=bool(next_hearing_manual_lock),
            force=True,
        )
    elif next_hearing_changed and next_hearing_on is None:
        old_hearing = matter.next_hearing_on
        matter.next_hearing_on = None
        matter.next_hearing_source = "manual"
        matter.next_hearing_updated_by_membership_id = context.membership.id
        matter.next_hearing_updated_at = utcnow()
        matter.next_hearing_manual_lock = bool(next_hearing_manual_lock)
        from caseops_api.db.models import MatterNextHearingHistory

        session.add(
            MatterNextHearingHistory(
                company_id=matter.company_id,
                matter_id=matter.id,
                old_date=old_hearing,
                new_date=None,
                source="manual",
                changed_by_membership_id=context.membership.id,
                change_reason="matter_updated",
                manual_lock=matter.next_hearing_manual_lock,
            )
        )
        record_from_context(
            session,
            context,
            action="matter.next_hearing.updated",
            target_type="matter",
            target_id=matter.id,
            matter_id=matter.id,
            metadata={
                "before": old_hearing.isoformat() if old_hearing else None,
                "after": None,
                "source": "manual",
                "manual_lock": matter.next_hearing_manual_lock,
            },
        )
    elif next_hearing_manual_lock is not None:
        matter.next_hearing_manual_lock = bool(next_hearing_manual_lock)

    # Lifecycle owns this derived flag. Metadata edits must not accidentally
    # reactivate a legacy disposed row, and non-terminal states remain active.
    matter.is_active = _status_value(matter.status) != MatterStatus.DISPOSED.value
    session.add(matter)
    session.flush()
    tags_attached = False
    if requested_tag_names:
        attach_tags_to_matter_in_tx(
            session,
            context=context,
            matter=matter,
            tag_names=requested_tag_names,
            source="bulk" if not commit else "manual",
        )
        tags_attached = True

    party_after = (
        (matter.client_name or "").strip().casefold(),
        (matter.opposing_party or "").strip().casefold(),
    )
    auto_conflict_check = None
    if party_after != party_before and (matter.opposing_party or matter.client_name):
        auto_conflict_check, _ = auto_run_matter_conflict_check(
            session,
            context=context,
            matter=matter,
            trigger="matter_update" if commit else "bulk_update",
            previous_status=_status_value(matter.status),
        )

    source_version = private_source_version(matter)
    if source_version != previous_private_source_version:
        from caseops_api.services.private_retrieval import (
            propagate_private_source_change_if_indexed,
        )

        propagate_private_source_change_if_indexed(
            session,
            company_id=context.company.id,
            actor_membership_id=context.membership.id,
            idempotency_key=f"matter-updated:{matter.id}:{source_version}",
            event_type="source_changed",
            target_type="matter",
            target_id=matter.id,
            target_version=source_version,
            reason_code="matter_updated",
        )
    _append_activity(
        session,
        matter_id=matter.id,
        actor_membership_id=context.membership.id,
        event_type="matter_updated",
        title="Matter updated",
        detail=f"Status is now {matter.status}.",
    )
    claim_after = {
        "claim_amount_minor": matter.claim_amount_minor,
        "claim_currency": matter.claim_currency,
        "claim_amount_notes": matter.claim_amount_notes,
    }
    status_after = _status_value(matter.status)
    if status_before != status_after:
        status_metadata: dict[str, object] = {
            "from_status": status_before,
            "to_status": status_after,
        }
        record_from_context(
            session,
            context,
            action="matter.status_transition.completed",
            target_type="matter",
            target_id=matter.id,
            matter_id=matter.id,
            metadata=status_metadata,
        )
    if claim_after != claim_before:
        record_from_context(
            session,
            context,
            action="matter.claim_amount.updated",
            target_type="matter",
            target_id=matter.id,
            matter_id=matter.id,
            metadata={"before": claim_before, "after": claim_after},
        )
    forum_after = _forum_snapshot(matter)
    if forum_after != forum_before:
        record_from_context(
            session,
            context,
            action="matter.forum.updated",
            target_type="matter",
            target_id=matter.id,
            matter_id=matter.id,
            metadata={"before": forum_before, "after": forum_after},
        )
    conflict_record = (
        conflict_check_record_for_context(
            session,
            context=context,
            check=auto_conflict_check,
        )
        if auto_conflict_check is not None
        else None
    )
    _upsert_matter_recent_view(
        session,
        company_id=context.company.id,
        membership_id=context.membership.id,
        matter_id=matter.id,
        ignore_missing_table=True,
    )
    if commit:
        # Reload the response graph without replaying the workspace's eager loaders.
        response_matter_id = matter.id
        response_company_id = context.company.id
        session.commit()
        matter = session.scalar(
            select(Matter)
            .options(
                raiseload("*"),
                selectinload(Matter.tag_assignments).joinedload(MatterTagAssignment.tag),
                _court_order_flags_loader(),
            )
            .where(
                Matter.id == response_matter_id,
                Matter.company_id == response_company_id,
            )
            .execution_options(populate_existing=True)
        )
        if matter is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Matter not found.")
    else:
        session.flush()
        if tags_attached:
            reloaded = session.scalar(
                select(Matter)
                .options(
                    raiseload("*"),
                    selectinload(Matter.tag_assignments).joinedload(MatterTagAssignment.tag),
                    _court_order_flags_loader(),
                )
                .where(Matter.id == matter.id, Matter.company_id == context.company.id)
                .execution_options(populate_existing=True)
            )
            if reloaded is not None:
                matter = reloaded
    record = _matter_record(matter)
    if conflict_record is not None:
        record.conflict_status = "on_hold"
        record.conflict_check = conflict_record
    return record


def _clear_disposed_matter_next_hearing(
    session: Session,
    *,
    context: SessionContext,
    matter: Matter,
    reason: str,
) -> None:
    if matter.next_hearing_on is not None:
        clear_next_hearing(
            session,
            matter=matter,
            source=MatterNextHearingSource.UNKNOWN,
            actor_membership_id=context.membership.id,
            context=context,
            reason=reason,
            manual_lock=False,
        )
    had_operational_source = any(
        (
            matter.next_hearing_source != MatterNextHearingSource.UNKNOWN.value,
            matter.next_hearing_source_ref_type is not None,
            matter.next_hearing_source_ref_id is not None,
            matter.next_hearing_manual_lock,
        )
    )
    matter.next_hearing_on = None
    matter.next_hearing_source = MatterNextHearingSource.UNKNOWN.value
    matter.next_hearing_source_ref_type = None
    matter.next_hearing_source_ref_id = None
    matter.next_hearing_manual_lock = False
    if had_operational_source:
        matter.next_hearing_updated_by_membership_id = context.membership.id
        matter.next_hearing_updated_at = utcnow()


def _neutralize_disposed_matter_operations(
    session: Session,
    *,
    context: SessionContext,
    matter: Matter,
) -> dict[str, int]:
    now = utcnow()
    # Matter and IP records own independent lifecycles. A Matter disposal may
    # neutralize Matter-owned work, but must never archive a linked IP record,
    # append an IP lifecycle event, or cancel IP-owned cover/obligations.
    open_hearings = list(
        session.scalars(
            select(MatterHearing).where(
                MatterHearing.matter_id == matter.id,
                MatterHearing.status.in_(tuple(_OPEN_HEARING_STATUSES)),
            )
        )
    )
    for hearing in open_hearings:
        hearing.status = MatterHearingStatus.CANCELLED.value
        hearing.cancelled_by_matter_disposal = True

    locked_deadlines = list(
        session.scalars(
            select(MatterDeadline)
            .where(MatterDeadline.matter_id == matter.id)
            .order_by(MatterDeadline.id)
            .with_for_update(of=MatterDeadline)
            .execution_options(populate_existing=True)
        )
    )
    open_deadlines = [
        deadline
        for deadline in locked_deadlines
        if deadline.status
        not in (
            MatterDeadlineStatus.DONE.value,
            MatterDeadlineStatus.CANCELLED.value,
        )
    ]
    for deadline in open_deadlines:
        deadline.status = MatterDeadlineStatus.CANCELLED.value
        deadline.completed_at = now
        deadline.cancelled_by_matter_disposal = True

    open_tasks = list(
        session.scalars(
            select(MatterTask).where(
                MatterTask.matter_id == matter.id,
                MatterTask.status.notin_(
                    (
                        MatterTaskStatus.COMPLETED.value,
                        MatterTaskStatus.CANCELLED.value,
                    )
                ),
            )
        )
    )
    for task in open_tasks:
        task.status = MatterTaskStatus.CANCELLED.value
        task.completed_at = now
        task.cancelled_by_matter_disposal = True

    document_processing_jobs = list(
        session.scalars(
            select(DocumentProcessingJob)
            .join(
                MatterAttachment,
                MatterAttachment.id == DocumentProcessingJob.attachment_id,
            )
            .where(
                MatterAttachment.matter_id == matter.id,
                DocumentProcessingJob.target_type
                == DocumentProcessingTargetType.MATTER_ATTACHMENT.value,
                DocumentProcessingJob.status.in_(
                    (
                        DocumentProcessingJobStatus.QUEUED.value,
                        DocumentProcessingJobStatus.PROCESSING.value,
                    )
                ),
            )
        )
    )
    from caseops_api.db.document_rendition_models import (
        ACTIVE_RENDITION_STATUSES,
        MatterAttachmentRendition,
        RenditionStatus,
    )
    from caseops_api.services.document_jobs import cancel_document_processing_job_for_disposal

    # OCR/translation jobs target a rendition id, not the attachment id.
    document_processing_jobs.extend(
        session.scalars(
            select(DocumentProcessingJob)
            .join(
                MatterAttachmentRendition,
                MatterAttachmentRendition.id == DocumentProcessingJob.attachment_id,
            )
            .where(
                MatterAttachmentRendition.matter_id == matter.id,
                DocumentProcessingJob.company_id == context.company.id,
                DocumentProcessingJob.target_type.in_(
                    (
                        DocumentProcessingTargetType.MATTER_ATTACHMENT_OCR.value,
                        DocumentProcessingTargetType.MATTER_ATTACHMENT_TRANSLATION.value,
                    )
                ),
                DocumentProcessingJob.status.in_(
                    (
                        DocumentProcessingJobStatus.QUEUED.value,
                        DocumentProcessingJobStatus.PROCESSING.value,
                    )
                ),
            )
        )
    )
    for job in document_processing_jobs:
        cancel_document_processing_job_for_disposal(session, job, completed_at=now)

    open_renditions = session.scalars(
        select(MatterAttachmentRendition)
        .where(
            MatterAttachmentRendition.company_id == context.company.id,
            MatterAttachmentRendition.matter_id == matter.id,
            MatterAttachmentRendition.status.in_(tuple(ACTIVE_RENDITION_STATUSES)),
        )
        .with_for_update()
    ).all()
    for rendition in open_renditions:
        rendition.status = RenditionStatus.FAILED
        rendition.error_code = "matter_disposed"
        rendition.error_message = "Stopped because the matter was disposed."
        rendition.completed_at = now

    reminders = list(
        session.scalars(
            select(HearingReminder).where(
                HearingReminder.company_id == context.company.id,
                HearingReminder.matter_id == matter.id,
                HearingReminder.status == HearingReminderStatus.QUEUED,
            )
        )
    )
    for reminder in reminders:
        reminder.status = HearingReminderStatus.CANCELLED

    court_sync_jobs = list(
        session.scalars(
            select(MatterCourtSyncJob).where(
                MatterCourtSyncJob.company_id == context.company.id,
                MatterCourtSyncJob.matter_id == matter.id,
                MatterCourtSyncJob.status.in_(
                    (
                        MatterCourtSyncJobStatus.QUEUED,
                        MatterCourtSyncJobStatus.PROCESSING,
                    )
                ),
            )
        )
    )
    for job in court_sync_jobs:
        job.status = MatterCourtSyncJobStatus.FAILED
        job.error_message = "Cancelled because the matter was disposed."
        job.completed_at = now

    delivery_intents = list(
        session.scalars(
            select(NotificationDeliveryIntent).where(
                NotificationDeliveryIntent.company_id == context.company.id,
                NotificationDeliveryIntent.matter_id == matter.id,
                NotificationDeliveryIntent.status.in_(
                    (
                        NotificationDeliveryStatus.QUEUED,
                        NotificationDeliveryStatus.RETRY_SCHEDULED,
                    )
                ),
            )
        )
    )
    for intent in delivery_intents:
        intent.status = NotificationDeliveryStatus.BLOCKED
        intent.next_attempt_at = None
        intent.failed_at = now
        intent.last_error_redacted = "Matter disposed before delivery."
        intent.dead_letter_reason = "matter_disposed"

    suggestions = list(
        session.scalars(
            select(MatterNextHearingSuggestion).where(
                MatterNextHearingSuggestion.company_id == context.company.id,
                MatterNextHearingSuggestion.matter_id == matter.id,
                MatterNextHearingSuggestion.status == MatterNextHearingSuggestionStatus.PENDING,
            )
        )
    )
    for suggestion in suggestions:
        suggestion.status = MatterNextHearingSuggestionStatus.REJECTED
        suggestion.decided_by_membership_id = context.membership.id
        suggestion.decided_at = now

    # Include children neutralized by an earlier disposal or the upgrade-time
    # legacy-data repair, not only rows cancelled in this invocation. Otherwise
    # a migrated child can stay cancelled in CaseOps while its old provider
    # event remains synced and becomes misleading again after reopen.
    session.flush()
    disposal_hearing_ids = set(
        session.scalars(
            select(MatterHearing.id).where(
                MatterHearing.matter_id == matter.id,
                MatterHearing.cancelled_by_matter_disposal.is_(True),
            )
        )
    )
    disposal_deadline_ids = set(
        session.scalars(
            select(MatterDeadline.id).where(
                MatterDeadline.matter_id == matter.id,
                MatterDeadline.cancelled_by_matter_disposal.is_(True),
            )
        )
    )
    disposal_task_ids = set(
        session.scalars(
            select(MatterTask.id).where(
                MatterTask.matter_id == matter.id,
                MatterTask.cancelled_by_matter_disposal.is_(True),
            )
        )
    )
    calendar_source_pairs = {
        *(("matter_hearing", hearing_id) for hearing_id in disposal_hearing_ids),
        *(("matter_deadline", deadline_id) for deadline_id in disposal_deadline_ids),
        *(("matter_task", task_id) for task_id in disposal_task_ids),
    }
    calendar_syncs: list[CalendarEventSync] = []
    for source_type, source_id in calendar_source_pairs:
        calendar_syncs.extend(
            session.scalars(
                select(CalendarEventSync)
                .where(
                    CalendarEventSync.company_id == context.company.id,
                    CalendarEventSync.source_type == source_type,
                    CalendarEventSync.source_id == source_id,
                    CalendarEventSync.sync_status != CalendarEventSyncStatus.DELETED,
                )
                .with_for_update(of=CalendarEventSync)
            )
        )
    neutralized_calendar_syncs = 0
    blocked_unknown_calendar_syncs = 0
    for calendar_sync in calendar_syncs:
        upsert_claim_state = calendar_sync_upsert_claim_state(
            calendar_sync,
            now=now,
        )
        if upsert_claim_state == "live":
            # A provider create already won the durable claim. Its worker must
            # retain the exact marker and credential fence until it records a
            # receipt (and observes this disposal) or the lease expires.
            blocked_unknown_calendar_syncs += 1
            continue
        if upsert_claim_state == "expired":
            # With no receipt, disposal cannot assert that no remote event was
            # created. Persist the shared typed reconciliation tombstone in
            # this same Matter transaction and leave provider I/O to an
            # explicit operator action.
            materialize_expired_calendar_sync_upsert_claim(
                calendar_sync,
                now=now,
            )
            session.add(calendar_sync)
            blocked_unknown_calendar_syncs += 1
            continue
        if upsert_claim_state == "manual_reconciliation":
            # The unknown-outcome tombstone is immutable until an operator
            # supplies the exact remote id or attests verified absence.
            blocked_unknown_calendar_syncs += 1
            continue
        if calendar_sync.provider_event_id:
            # Durable tombstone: external deletion is deliberately performed by
            # the calendar worker, never inside this lifecycle transaction.
            calendar_sync.sync_status = CalendarEventSyncStatus.DELETE_PENDING
            calendar_sync.next_attempt_at = now
            calendar_sync.dead_letter_reason = "matter_disposed_delete"
            calendar_sync.last_error = None
        else:
            calendar_sync.sync_status = CalendarEventSyncStatus.DELETED
            calendar_sync.next_attempt_at = None
            calendar_sync.dead_letter_reason = "matter_disposed"
            calendar_sync.last_error = None
        neutralized_calendar_syncs += 1

    return {
        "cancelled_open_hearings": len(open_hearings),
        "cancelled_open_deadlines": len(open_deadlines),
        "cancelled_open_tasks": len(open_tasks),
        "cancelled_document_processing_jobs": len(document_processing_jobs),
        "neutralized_calendar_syncs": neutralized_calendar_syncs,
        "blocked_unknown_calendar_syncs": blocked_unknown_calendar_syncs,
        "cancelled_hearing_reminders": len(reminders),
        "cancelled_court_sync_jobs": len(court_sync_jobs),
        "blocked_notification_deliveries": len(delivery_intents),
        "rejected_next_hearing_suggestions": len(suggestions),
        "archived_ip_dockets": 0,
        "neutralized_ip_coverages": 0,
        "neutralized_ip_obligations": 0,
    }


def transition_matter_lifecycle_status(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    payload: MatterLifecycleStatusRequest,
) -> MatterRecord:
    """Perform the only legal terminal lifecycle edges in one transaction."""
    lock_matter_private_authority(session, company_id=context.company.id)
    # Lifecycle writes append multiple rows with actor-membership foreign keys.
    # Fence that actor before the Matter parent so a concurrent assignment
    # transaction cannot hold Membership -> wait on Matter while disposal holds
    # Matter -> waits for PostgreSQL's FK key-share on the same membership.
    _lock_matter_mutation_actor(
        session,
        context=context,
        required_capability=MATTER_MUTATION_CAPABILITIES["transition_matter_lifecycle_status"],
    )
    # Operational children are neutralized below; workspace history is not
    # needed while the tenant, actor and lifecycle locks are held.
    matter = _get_matter_model(
        session,
        context=context,
        matter_id=matter_id,
        lock_for_update=True,
        load_locked_children=False,
    )
    current_status = _status_value(matter.status)
    expected_status = _status_value(payload.expected_from_status)
    target_status = _status_value(payload.to_status)

    if current_status != expected_status:
        record_from_context(
            session,
            context,
            action="matter.lifecycle.transition_denied",
            target_type="matter",
            target_id=matter.id,
            matter_id=matter.id,
            result=AuditResult.DENIED,
            metadata={
                "reason": "expected_status_mismatch",
                "expected_from_status": expected_status,
                "current_status": current_status,
                "to_status": target_status,
            },
        )
        session.commit()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "matter_status_conflict",
                "message": "The matter is no longer in the expected status.",
                "current_status": current_status,
            },
        )
    try:
        _assert_expected_updated_at(
            matter,
            expected_updated_at=payload.expected_updated_at,
        )
    except HTTPException:
        record_from_context(
            session,
            context,
            action="matter.lifecycle.transition_denied",
            target_type="matter",
            target_id=matter.id,
            matter_id=matter.id,
            result=AuditResult.DENIED,
            metadata={
                "reason": "stale_updated_at",
                "current_status": current_status,
                "to_status": target_status,
            },
        )
        session.commit()
        raise

    disposing = (
        current_status
        in {
            MatterStatus.INTAKE.value,
            MatterStatus.ACTIVE.value,
            MatterStatus.ON_HOLD.value,
        }
        and target_status == MatterStatus.DISPOSED.value
    )
    reopening = (
        current_status == MatterStatus.DISPOSED.value and target_status == MatterStatus.INTAKE.value
    )
    if not disposing and not reopening:
        record_from_context(
            session,
            context,
            action="matter.lifecycle.transition_denied",
            target_type="matter",
            target_id=matter.id,
            matter_id=matter.id,
            result=AuditResult.DENIED,
            metadata={
                "reason": "invalid_transition",
                "current_status": current_status,
                "to_status": target_status,
            },
        )
        session.commit()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "The lifecycle endpoint only supports non-disposed to disposed "
                "and disposed to intake transitions."
            ),
        )

    side_effects: dict[str, int] = {}
    if disposing:
        _clear_disposed_matter_next_hearing(
            session,
            context=context,
            matter=matter,
            reason="matter_disposed",
        )
        side_effects = _neutralize_disposed_matter_operations(
            session,
            context=context,
            matter=matter,
        )
        event_type = "matter_disposed"
        event_title = "Matter disposed"
        audit_action = "matter.lifecycle.disposed"
        matter.is_active = False
    else:
        # Legacy disposed rows may still carry old operational hearing state;
        # reopening must not resurrect it.
        _clear_disposed_matter_next_hearing(
            session,
            context=context,
            matter=matter,
            reason="matter_reopened_stale_state_cleanup",
        )
        # Disposed rows created before lifecycle reconciliation may still have
        # open operational children. Neutralize them while the parent row is
        # locked and before Intake becomes visible, otherwise reopening would
        # make legacy tasks/deadlines/hearings operational again.
        side_effects = _neutralize_disposed_matter_operations(
            session,
            context=context,
            matter=matter,
        )
        event_type = "matter_reopened"
        event_title = "Matter reopened to intake"
        audit_action = "matter.lifecycle.reopened"
        matter.is_active = True

    matter.status = target_status
    matter.lifecycle_version += 1
    session.add(matter)
    session.flush()
    from caseops_api.services.private_retrieval import (
        propagate_private_projection_change,
    )

    propagate_private_projection_change(
        session,
        company_id=context.company.id,
        actor_membership_id=context.membership.id,
        idempotency_key=(
            f"matter-lifecycle:{matter.id}:{matter.lifecycle_version}:{target_status}"
        ),
        event_type="tombstoned" if disposing else "reindex",
        target_type="matter",
        target_id=matter.id,
        target_version=str(matter.lifecycle_version),
        reason_code="matter_disposed" if disposing else "matter_reopened_reindex",
    )
    _append_activity(
        session,
        matter_id=matter.id,
        actor_membership_id=context.membership.id,
        event_type=event_type,
        title=event_title,
        detail=payload.reason,
    )
    metadata: dict[str, object] = {
        "from_status": current_status,
        "to_status": target_status,
        "reason": payload.reason,
        "expected_updated_at": _utc_datetime(payload.expected_updated_at).isoformat(),
    }
    if side_effects:
        metadata["side_effects"] = side_effects
    record_from_context(
        session,
        context,
        action=audit_action,
        target_type="matter",
        target_id=matter.id,
        matter_id=matter.id,
        metadata=metadata,
    )
    record_from_context(
        session,
        context,
        action="matter.status_transition.completed",
        target_type="matter",
        target_id=matter.id,
        matter_id=matter.id,
        metadata=metadata,
    )
    session.commit()
    session.refresh(matter)
    return _matter_record(matter)


def get_matter_workspace(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
) -> MatterWorkspaceResponse:
    # Refresh retained reads without discarding the caller's unflushed work.
    refresh_existing = False
    if not session.new and not session.dirty and not session.deleted:
        refresh_existing = True
    matter = _get_matter_model(
        session,
        context=context,
        matter_id=matter_id,
        refresh_existing=refresh_existing,
    )
    memberships = list(
        session.scalars(
            select(CompanyMembership)
            .options(joinedload(CompanyMembership.user))
            .where(CompanyMembership.company_id == context.company.id)
            .order_by(CompanyMembership.created_at.asc())
            .execution_options(populate_existing=refresh_existing)
        )
    )
    memberships_by_id = {membership.id: membership for membership in memberships}
    available_assignees = [
        _membership_summary(membership)
        for membership in memberships
        if membership.is_active and membership.user.is_active
    ]
    responsible_membership_id = (
        matter.responsible_lawyer_membership_id or matter.assignee_membership_id
    )
    responsible_membership = (
        memberships_by_id.get(responsible_membership_id)
        if responsible_membership_id
        else None
    )
    if responsible_membership is None and matter.assignee_membership is not None:
        if not matter.responsible_lawyer_membership_id:
            responsible_membership = matter.assignee_membership
    responsible_lawyer_name = (
        responsible_membership.user.full_name
        if responsible_membership is not None and responsible_membership.user is not None
        else None
    )
    responsible_lawyer_email = (
        responsible_membership.user.email
        if responsible_membership is not None and responsible_membership.user is not None
        else None
    )
    from caseops_api.services.today_view import build_matter_next_action

    next_action_item = (
        build_matter_next_action(session, context=context, matter_id=matter.id)
        if matter.is_active and _status_value(matter.status) not in ("closed", "disposed")
        else None
    )
    next_action = (
        MatterWorkspaceNextAction(
            kind=next_action_item.kind,
            label=next_action_item.label,
            detail=next_action_item.detail,
            severity=next_action_item.severity,
            href=next_action_item.href,
            due_on_iso=next_action_item.due_on_iso,
        )
        if next_action_item is not None
        else None
    )
    matter_record = _with_court_websites(session, [(matter, _matter_record(matter))])[0]
    matter_record = _with_conflict_hold_state(
        session, context=context, matter=matter, record=matter_record
    )
    return MatterWorkspaceResponse(
        matter=matter_record,
        assignee=(
            _membership_summary(matter.assignee_membership) if matter.assignee_membership else None
        ),
        available_assignees=available_assignees,
        storage_governance=get_storage_upload_policy(
            session,
            company_id=context.company.id,
        ),
        tasks=[_task_record(task) for task in sorted(matter.tasks, key=_task_sort_key)],
        cause_list_entries=[_cause_list_entry_record(entry) for entry in matter.cause_list_entries],
        court_orders=[_court_order_record(order) for order in matter.court_orders],
        court_sync_runs=[_court_sync_run_record(run) for run in matter.court_sync_runs],
        court_sync_jobs=[_court_sync_job_record(job) for job in matter.court_sync_jobs],
        attachments=_attachment_record_map(
            session, matter.attachments, company_id=context.company.id
        ),
        time_entries=[_time_entry_record(time_entry) for time_entry in matter.time_entries],
        invoices=[_invoice_record(invoice) for invoice in matter.invoices],
        notes=[
            _note_record(note)
            for note in sorted(
                matter.notes,
                key=lambda note: (_utc_datetime(note.created_at), note.id),
                reverse=True,
            )
        ],
        hearings=[_hearing_record(hearing) for hearing in matter.hearings],
        activity=[_activity_record(activity) for activity in matter.activity_events],
        responsible_lawyer_name=responsible_lawyer_name,
        responsible_lawyer_email=responsible_lawyer_email,
        next_action=next_action,
    )


def create_matter_note(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    payload: MatterNoteCreateRequest,
) -> MatterNoteRecord:
    _lock_matter_mutation_actor(
        session,
        context=context,
        required_capability=MATTER_MUTATION_CAPABILITIES["create_matter_note"],
    )
    matter = _get_matter_model(
        session,
        context=context,
        matter_id=matter_id,
        lock_for_update=True,
        load_locked_children=False,
    )
    _assert_matter_not_disposed(matter, operation="add an internal note")
    expected_version = payload.expected_lifecycle_version
    if context.native_session_id is not None and expected_version is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Native note writes require expected_lifecycle_version. Reload the matter.",
        )
    if expected_version is not None and expected_version != matter.lifecycle_version:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="The matter lifecycle changed. Reload the matter before adding a note.",
        )
    if context.native_session_id is not None:
        require_for_locked_native_write(session, context=context)
    note = MatterNote(
        matter_id=matter.id,
        author_membership_id=context.membership.id,
        body=payload.body.strip(),
    )
    session.add(note)
    session.flush()
    _append_activity(
        session,
        matter_id=matter.id,
        actor_membership_id=context.membership.id,
        event_type="note_added",
        title="Internal note added",
        detail=payload.body.strip()[:140],
    )
    session.commit()
    refreshed_note = session.scalar(
        select(MatterNote)
        .options(joinedload(MatterNote.author_membership).joinedload(CompanyMembership.user))
        .where(MatterNote.id == note.id)
    )
    assert refreshed_note is not None
    return _note_record(refreshed_note)


def _assert_observed_work_lifecycle(
    *, context: SessionContext, matter: Matter, expected_version: int | None,
) -> None:
    """Call only after the existing assignment fence has locked the parent."""
    if context.native_session_id is not None and expected_version is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={
                "code": "native_matter_lifecycle_required",
                "message": "Reload the matter and include expected_lifecycle_version.",
            },
        )
    if expected_version is not None and expected_version != matter.lifecycle_version:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "matter_lifecycle_changed",
                "message": "The matter lifecycle changed. Reload before saving work.",
            },
        )


def _assert_native_work_patch(context: SessionContext, updates: dict) -> None:
    if context.native_session_id is not None and not updates:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={
                "code": "native_work_changes_required",
                "message": "Include at least one changed work field.",
            },
        )


def create_matter_task(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    payload: MatterTaskCreateRequest,
    commit: bool = True,
) -> MatterTaskRecord:
    matter_roles = _discover_matter_role_snapshot(
        session,
        company_id=context.company.id,
        matter_id=matter_id,
    )
    linked_docket_snapshot = _discover_active_linked_docket_snapshot(
        session,
        company_id=context.company.id,
        matter_id=matter_id,
    )
    matter, locked_memberships, linked_dockets = _lock_matter_assignment_fence(
        session,
        context=context,
        matter_id=matter_id,
        matter_roles=matter_roles,
        linked_docket_snapshot=linked_docket_snapshot,
        additional_membership_ids={payload.owner_membership_id},
        required_capability=MATTER_MUTATION_CAPABILITIES["create_matter_task"],
    )
    _assert_matter_not_disposed(matter, operation="create a task")
    _assert_observed_work_lifecycle(
        context=context, matter=matter, expected_version=payload.expected_lifecycle_version,
    )
    if payload.due_on is not None and payload.due_on < company_today(context.company):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Task due date cannot be in the past. Choose today or a future date.",
        )
    owner_membership_id: str | None = None
    owner_name: str | None = None
    if payload.owner_membership_id:
        owner = _active_locked_assignment_membership(
            locked_memberships,
            membership_id=payload.owner_membership_id,
        )
        _assert_membership_can_access_matter(
            session,
            context=context,
            matter=matter,
            membership=owner,
            linked_dockets=linked_dockets,
        )
        owner_membership_id = owner.id
        owner_name = owner.user.full_name

    task = MatterTask(
        company_id=matter.company_id,
        matter_id=matter.id,
        created_by_membership_id=context.membership.id,
        owner_membership_id=owner_membership_id,
        title=payload.title.strip(),
        description=payload.description.strip() if payload.description else None,
        due_on=payload.due_on,
        status=payload.status,
        priority=payload.priority,
        completed_at=(
            utcnow()
            if payload.status
            in {MatterTaskStatus.COMPLETED.value, MatterTaskStatus.CANCELLED.value}
            else None
        ),
    )
    session.add(task)
    session.flush()
    record_from_context(
        session,
        context,
        action="matter_task.created",
        target_type="matter_task",
        target_id=task.id,
        matter_id=matter.id,
        metadata={
            "status": task.status,
            "priority": task.priority,
            "due_on": task.due_on.isoformat() if task.due_on else None,
            "has_description": bool(task.description),
            "has_owner": bool(task.owner_membership_id),
            "source_type": "user",
        },
    )
    _append_activity(
        session,
        matter_id=matter.id,
        actor_membership_id=context.membership.id,
        event_type="task_added",
        title="Matter task created",
        detail=(
            f"{task.title} assigned to {owner_name}."
            if owner_name
            else f"{task.title} added to the workspace."
        ),
    )
    if commit:
        session.commit()
    else:
        session.flush()
    refreshed_task = session.scalar(
        select(MatterTask)
        .options(
            joinedload(MatterTask.created_by_membership).joinedload(CompanyMembership.user),
            joinedload(MatterTask.owner_membership).joinedload(CompanyMembership.user),
        )
        .where(MatterTask.id == task.id)
    )
    assert refreshed_task is not None
    return _task_record(refreshed_task)


def list_matter_tasks(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    include_completed: bool = True,
) -> list[MatterTaskRecord]:
    matter = _get_matter_model(session, context=context, matter_id=matter_id)
    from caseops_api.services.matter_workflows import reconcile_overdue_task_assignments

    if reconcile_overdue_task_assignments(
        session,
        company=context.company,
        matter_id=matter.id,
        today=company_today(context.company),
    ):
        session.commit()
    stmt = (
        select(MatterTask)
        .options(
            joinedload(MatterTask.created_by_membership).joinedload(CompanyMembership.user),
            joinedload(MatterTask.owner_membership).joinedload(CompanyMembership.user),
        )
        .where(MatterTask.matter_id == matter.id)
        .order_by(
            MatterTask.due_on.is_(None),
            MatterTask.due_on.asc(),
            MatterTask.created_at.asc(),
            MatterTask.id.asc(),
        )
    )
    if not include_completed:
        stmt = stmt.where(
            MatterTask.status.notin_((MatterTaskStatus.COMPLETED, MatterTaskStatus.CANCELLED))
        )
    tasks = list(session.scalars(stmt))
    if not tasks:
        return []

    signals_by_task = {
        signal.generated_task_id: signal
        for signal in session.scalars(
            select(MatterProceedingSignal).where(
                MatterProceedingSignal.matter_id == matter.id,
                MatterProceedingSignal.generated_task_id.in_([task.id for task in tasks]),
            )
        )
        if signal.generated_task_id
    }
    rows: list[MatterTaskRecord] = []
    for task in tasks:
        signal = signals_by_task.get(task.id)
        if signal is None:
            rows.append(_task_record(task))
            continue
        rows.append(
            _task_record_with_source(
                task,
                source_type="proceeding_intelligence",
                source_ref_id=signal.id,
                source_label=signal.signal_type,
            )
        )
    return rows


def update_matter_task(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    task_id: str,
    payload: MatterTaskUpdateRequest,
) -> MatterTaskRecord:
    requested_updates = payload.model_dump(exclude_unset=True)
    # Control fields are never data fields and must never reach setattr below.
    expected_lifecycle_version = requested_updates.pop("expected_lifecycle_version", None)
    expected_updated_at = requested_updates.pop("expected_updated_at", None)
    _assert_native_work_patch(context, requested_updates)
    candidate = _discover_matter_task_mutation_snapshot(
        session,
        company_id=context.company.id,
        matter_id=matter_id,
        task_id=task_id,
    )
    resulting_owner_id = requested_updates.get("owner_membership_id", candidate.owner_membership_id)
    matter_roles = _discover_matter_role_snapshot(
        session,
        company_id=context.company.id,
        matter_id=matter_id,
    )
    linked_docket_snapshot = _discover_active_linked_docket_snapshot(
        session,
        company_id=context.company.id,
        matter_id=matter_id,
    )
    matter, locked_memberships, linked_dockets = _lock_matter_assignment_fence(
        session,
        context=context,
        matter_id=matter_id,
        matter_roles=matter_roles,
        linked_docket_snapshot=linked_docket_snapshot,
        additional_membership_ids={
            candidate.owner_membership_id,
            resulting_owner_id,
        },
        required_capability=MATTER_MUTATION_CAPABILITIES["update_matter_task"],
    )
    _assert_matter_not_disposed(matter, operation="update a task")
    _assert_observed_work_lifecycle(
        context=context, matter=matter, expected_version=expected_lifecycle_version,
    )
    task = session.scalar(
        select(MatterTask)
        .options(
            joinedload(MatterTask.created_by_membership).joinedload(CompanyMembership.user),
            joinedload(MatterTask.owner_membership).joinedload(CompanyMembership.user),
        )
        .where(MatterTask.id == task_id, MatterTask.matter_id == matter.id)
        .with_for_update(of=MatterTask)
        .execution_options(populate_existing=True)
    )
    if not task:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Matter task not found.")
    if context.native_session_id is not None and expected_updated_at is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={
                "code": "native_task_version_required",
                "message": "Reload the task and include expected_updated_at.",
            },
        )
    if expected_updated_at is not None and (
        _utc_datetime(task.updated_at) != _utc_datetime(expected_updated_at)
    ):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "matter_task_changed",
                "message": "The task changed. Reload before saving.",
            },
        )
    assert task.matter_id is not None
    current_task_snapshot = _matter_task_mutation_snapshot_from_values(
        matter_id=task.matter_id,
        owner_membership_id=task.owner_membership_id,
        task_status=task.status,
        completed_at=task.completed_at,
        cancelled_by_matter_disposal=task.cancelled_by_matter_disposal,
        neutralized_by_ip_lifecycle_event_id=task.neutralized_by_ip_lifecycle_event_id,
        neutralized_by_ip_lifecycle_version=task.neutralized_by_ip_lifecycle_version,
        neutralized_at=task.neutralized_at,
        updated_at=task.updated_at,
    )
    if current_task_snapshot != candidate:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "matter_task_assignment_changed",
                "message": (
                    "Task responsibility, lifecycle, or state changed; reload before updating."
                ),
            },
        )
    if (
        task.cancelled_by_matter_disposal
        or task.neutralized_by_ip_lifecycle_event_id is not None
        or task.neutralized_by_ip_lifecycle_version is not None
        or task.neutralized_at is not None
    ):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "matter_task_lifecycle_history_immutable",
                "message": (
                    "This task is immutable lifecycle history. Create a new "
                    "task after reopening instead."
                ),
            },
        )
    if (
        "due_on" in requested_updates
        and payload.due_on is not None
        and payload.due_on != task.due_on
        and payload.due_on < company_today(context.company)
    ):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Task due date cannot be in the past. Choose today or a future date.",
        )
    resulting_owner = (
        _active_locked_assignment_membership(
            locked_memberships,
            membership_id=resulting_owner_id,
        )
        if resulting_owner_id is not None
        else None
    )
    resulting_status = requested_updates.get("status", task.status)
    if resulting_owner is not None and resulting_status not in {
        MatterTaskStatus.COMPLETED.value,
        MatterTaskStatus.CANCELLED.value,
    }:
        _assert_membership_can_access_matter(
            session,
            context=context,
            matter=matter,
            membership=resulting_owner,
            linked_dockets=linked_dockets,
        )

    updates = requested_updates
    previous_owner = task.owner_membership_id
    owner_changed = "owner_membership_id" in requested_updates
    owner_membership_id = updates.pop("owner_membership_id", None)
    if owner_changed:
        if owner_membership_id is None:
            task.owner_membership_id = None
        else:
            assert resulting_owner is not None
            task.owner_membership_id = resulting_owner.id

    previous_status = task.status
    previous_due_on = task.due_on
    previous_priority = task.priority
    for field_name, value in updates.items():
        setattr(task, field_name, value)
    if task.status in {
        MatterTaskStatus.COMPLETED.value,
        MatterTaskStatus.CANCELLED.value,
    }:
        task.completed_at = task.completed_at or utcnow()
    elif previous_status in {
        MatterTaskStatus.COMPLETED.value,
        MatterTaskStatus.CANCELLED.value,
    }:
        task.completed_at = None

    session.add(task)
    action = "matter_task.updated"
    if previous_status != task.status:
        if task.status == MatterTaskStatus.COMPLETED:
            action = "matter_task.completed"
        elif task.status == MatterTaskStatus.CANCELLED:
            action = "matter_task.cancelled"
        elif previous_status in {
            MatterTaskStatus.COMPLETED.value,
            MatterTaskStatus.CANCELLED.value,
        }:
            action = "matter_task.reopened"
    changed_fields = sorted(
        field
        for field, changed in {
            "status": previous_status != task.status,
            "due_on": previous_due_on != task.due_on,
            "priority": previous_priority != task.priority,
            "owner_membership_id": previous_owner != task.owner_membership_id,
            "title": "title" in updates,
            "description": "description" in updates,
        }.items()
        if changed
    )
    record_from_context(
        session,
        context,
        action=action,
        target_type="matter_task",
        target_id=task.id,
        matter_id=matter.id,
        metadata={
            "prior_status": previous_status,
            "status": task.status,
            "prior_due_on": previous_due_on.isoformat() if previous_due_on else None,
            "due_on": task.due_on.isoformat() if task.due_on else None,
            "prior_owner_membership_id": previous_owner,
            "owner_membership_id": task.owner_membership_id,
            "changed_fields": changed_fields,
            "has_description": bool(task.description),
            "has_owner": bool(task.owner_membership_id),
        },
    )
    _append_activity(
        session,
        matter_id=matter.id,
        actor_membership_id=context.membership.id,
        event_type="task_updated",
        title="Matter task updated",
        detail=f"{task.title} is now {task.status}.",
    )
    session.commit()
    refreshed_task = session.scalar(
        select(MatterTask)
        .options(
            joinedload(MatterTask.created_by_membership).joinedload(CompanyMembership.user),
            joinedload(MatterTask.owner_membership).joinedload(CompanyMembership.user),
        )
        .where(MatterTask.id == task.id)
    )
    assert refreshed_task is not None
    return _task_record(refreshed_task)


def update_matter_hearing(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    hearing_id: str,
    payload,  # schemas.matters.MatterHearingUpdateRequest — quoted to avoid a circular import
) -> MatterHearingRecord:
    """Update a hearing entry. Transition to status='completed' with an
    outcome_note auto-creates a follow-up task so the PRD §9.6
    post-hearing loop survives a distracted user. Other status changes
    are recorded as activity but do not create tasks."""
    requested_hearing_updates = payload.model_dump(exclude_unset=True)
    expected_lifecycle_version = requested_hearing_updates.pop("expected_lifecycle_version", None)
    expected_record_version = requested_hearing_updates.pop("expected_record_version", None)
    _assert_native_work_patch(context, requested_hearing_updates)
    matter_roles = _discover_matter_role_snapshot(
        session,
        company_id=context.company.id,
        matter_id=matter_id,
    )
    hearing_roles = _discover_hearing_role_snapshot(
        session,
        company_id=context.company.id,
        matter_id=matter_id,
        hearing_id=hearing_id,
    )
    linked_docket_snapshot = _discover_active_linked_docket_snapshot(
        session,
        company_id=context.company.id,
        matter_id=matter_id,
    )
    requested_responsible_provided = "responsible_membership_id" in requested_hearing_updates
    requested_responsible_id = requested_hearing_updates.get("responsible_membership_id")
    additional_hearing_memberships = set(_hearing_role_membership_ids(hearing_roles))
    if requested_responsible_id:
        additional_hearing_memberships.add(requested_responsible_id)
    matter, locked_memberships, linked_dockets = _lock_matter_assignment_fence(
        session,
        context=context,
        matter_id=matter_id,
        matter_roles=matter_roles,
        linked_docket_snapshot=linked_docket_snapshot,
        additional_membership_ids=additional_hearing_memberships,
        required_capability=MATTER_MUTATION_CAPABILITIES["update_matter_hearing"],
    )
    _assert_matter_not_disposed(matter, operation="update a hearing")
    _assert_observed_work_lifecycle(
        context=context, matter=matter, expected_version=expected_lifecycle_version,
    )
    hearing = session.scalar(
        select(MatterHearing)
        .where(MatterHearing.id == hearing_id, MatterHearing.matter_id == matter.id)
        .with_for_update(of=MatterHearing)
        .execution_options(populate_existing=True)
    )
    if hearing is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Hearing not found.")
    if context.native_session_id is not None and expected_record_version is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={
                "code": "native_hearing_version_required",
                "message": "Reload the hearing and include expected_record_version.",
            },
        )
    if expected_record_version is not None and not hmac.compare_digest(
        expected_record_version, _hearing_content_version(hearing),
    ):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "matter_hearing_changed",
                "message": "The hearing changed. Reload before saving.",
            },
        )

    assert hearing.matter_id is not None
    current_hearing_roles = _hearing_role_snapshot_from_values(
        matter_id=hearing.matter_id,
        hearing_status=hearing.status,
        responsible_membership_id=hearing.responsible_membership_id,
        attendee_membership_ids=hearing.attendee_membership_ids_json,
        reminder_policy=hearing.reminder_policy_json,
        cancelled_by_matter_disposal=hearing.cancelled_by_matter_disposal,
        neutralized_by_ip_lifecycle_event_id=hearing.neutralized_by_ip_lifecycle_event_id,
        neutralized_by_ip_lifecycle_version=hearing.neutralized_by_ip_lifecycle_version,
        neutralized_at=hearing.neutralized_at,
    )
    if current_hearing_roles != hearing_roles:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "matter_hearing_responsibility_changed",
                "message": "Hearing responsibility changed; reload before updating.",
            },
        )
    if (
        hearing.cancelled_by_matter_disposal
        or hearing.neutralized_by_ip_lifecycle_event_id is not None
        or hearing.neutralized_by_ip_lifecycle_version is not None
        or hearing.neutralized_at is not None
    ):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "matter_hearing_lifecycle_history_immutable",
                "message": (
                    "This hearing is immutable lifecycle history. Create a new "
                    "hearing after reopening instead."
                ),
            },
        )

    resulting_status = payload.status if payload.status is not None else hearing.status
    resulting_responsible_id = (
        requested_responsible_id
        if requested_responsible_provided
        else hearing.responsible_membership_id
    )
    if resulting_status not in _CLOSED_HEARING_STATUSES:
        check_member_ids = set(_hearing_role_membership_ids(hearing_roles))
        if requested_responsible_provided:
            if hearing.responsible_membership_id:
                check_member_ids.discard(hearing.responsible_membership_id)
            if resulting_responsible_id:
                check_member_ids.add(resulting_responsible_id)
        for membership_id in sorted(check_member_ids):
            member = _active_locked_assignment_membership(
                locked_memberships,
                membership_id=membership_id,
                detail="A hearing participant is no longer an active company member.",
            )
            _assert_membership_can_access_matter(
                session,
                context=context,
                matter=matter,
                membership=member,
                linked_dockets=linked_dockets,
            )

    creates_follow_up = (
        payload.status == MatterHearingStatus.COMPLETED.value
        and hearing.status != MatterHearingStatus.COMPLETED.value
        and (payload.create_follow_up is None or payload.create_follow_up)
    )
    follow_up_owner: CompanyMembership | None = None
    if creates_follow_up:
        # The hearing's responsible member, then the Matter owner, then the
        # Responsible lawyer the Matter overview shows. Matters created in the
        # web form record only a Responsible lawyer, so the owner-only rule
        # left their follow-up tasks unassigned. A skipped candidate falls
        # through; a recorded owner that fails the checks still rejects.
        follow_up_owner = _eligible_follow_up_owner(
            session,
            context=context,
            matter=matter,
            memberships=locked_memberships,
            membership_id=resulting_responsible_id,
            linked_dockets=linked_dockets,
        )
        if follow_up_owner is None and matter.assignee_membership_id is not None:
            follow_up_owner = _active_locked_assignment_membership(
                locked_memberships,
                membership_id=matter.assignee_membership_id,
                detail="Matter assignee is unavailable for the generated follow-up task.",
            )
            _assert_membership_can_access_matter(
                session,
                context=context,
                matter=matter,
                membership=follow_up_owner,
                linked_dockets=linked_dockets,
            )
        if follow_up_owner is None:
            follow_up_owner = _eligible_follow_up_owner(
                session,
                context=context,
                matter=matter,
                memberships=locked_memberships,
                membership_id=matter.responsible_lawyer_membership_id,
                linked_dockets=linked_dockets,
            )

    prior_status = hearing.status
    prior_hearing_on = hearing.hearing_on
    prior_responsible_id = hearing.responsible_membership_id
    prior_schedule = (
        hearing.hearing_on,
        hearing.time_status,
        hearing.hearing_time,
        hearing.session_label,
        hearing.timezone,
    )
    if requested_responsible_provided:
        hearing.responsible_membership_id = resulting_responsible_id
    if payload.status is not None:
        hearing.status = payload.status
    if payload.outcome_note is not None:
        hearing.outcome_note = payload.outcome_note.strip() or None
    if payload.hearing_on is not None:
        hearing.hearing_on = payload.hearing_on
    reopened_transition = (
        prior_status in _CLOSED_HEARING_STATUSES
        and hearing.status in _OPEN_HEARING_STATUSES
    )
    if (payload.hearing_on is not None or reopened_transition) and (
        hearing.status in _OPEN_HEARING_STATUSES
    ):
        apply_next_hearing_update(
            session,
            matter=matter,
            new_date=hearing.hearing_on,
            source="manual",
            actor_membership_id=context.membership.id,
            context=context,
            source_ref_type="matter_hearing",
            source_ref_id=hearing.id,
            reason="hearing_reopened" if reopened_transition else "hearing_updated",
            manual_lock=True,
            force=True,
            existing_hearing=hearing,
        )
    if "time_status" in requested_hearing_updates:
        if payload.time_status is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="time_status cannot be null.",
            )
        hearing.time_status = payload.time_status
    if "hearing_time" in requested_hearing_updates:
        hearing.hearing_time = payload.hearing_time
    if "session_label" in requested_hearing_updates:
        hearing.session_label = payload.session_label.strip() if payload.session_label else None
    if "timezone" in requested_hearing_updates and payload.timezone is not None:
        from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

        try:
            ZoneInfo(payload.timezone)
        except ZoneInfoNotFoundError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Unknown IANA hearing timezone.",
            ) from exc
        hearing.timezone = payload.timezone
    if "hearing_mode" in requested_hearing_updates:
        hearing.hearing_mode = payload.hearing_mode
    if "location_text" in requested_hearing_updates:
        hearing.location_text = payload.location_text.strip() if payload.location_text else None
    if "meeting_url" in requested_hearing_updates:
        if hearing.hearing_mode == "physical" and payload.meeting_url is not None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Physical hearings cannot include a video-conferencing link.",
            )
        hearing.meeting_url = payload.meeting_url
        if payload.meeting_url is not None and hearing.hearing_mode in {None, "unknown"}:
            hearing.hearing_mode = "virtual"
    elif hearing.hearing_mode == "physical" and hearing.meeting_url is not None:
        hearing.meeting_url = None
    if "court_number" in requested_hearing_updates:
        hearing.court_number = payload.court_number.strip() if payload.court_number else None
    if "item_number" in requested_hearing_updates:
        hearing.item_number = payload.item_number.strip() if payload.item_number else None
    if "cause_list_notes" in requested_hearing_updates:
        hearing.cause_list_notes = (
            payload.cause_list_notes.strip() if payload.cause_list_notes else None
        )
    if hearing.time_status == "exact" and hearing.hearing_time is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="hearing_time is required when time_status is exact.",
        )
    if hearing.time_status != "exact":
        hearing.hearing_time = None
    if hearing.time_status == "session" and not hearing.session_label:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="session_label is required when time_status is session.",
        )
    if hearing.time_status != "session":
        hearing.session_label = None
    reminder_policy = dict(hearing.reminder_policy_json or {})
    reminder_policy.update(
        {
            "timezone": hearing.timezone,
            "schedule_basis": ("exact_time" if hearing.time_status == "exact" else "date_boundary"),
            "confirmed_by_membership_id": context.membership.id,
            "confirmed_at": datetime.now(UTC).isoformat(),
        }
    )
    hearing.reminder_policy_json = reminder_policy
    session.add(hearing)
    session.flush()

    # BUG-013 follow-up: reminders stay in sync with the hearing's real
    # state. A reschedule queues new rows for the new time AND cancels
    # the stale old ones; a completed transition just cancels queued
    # rows so the worker doesnt fire a "you have a hearing in 24h"
    # email against a hearing that already happened.
    rescheduled = prior_schedule != (
        hearing.hearing_on,
        hearing.time_status,
        hearing.hearing_time,
        hearing.session_label,
        hearing.timezone,
    )
    completed_transition = hearing.status == "completed" and prior_status != "completed"
    cancelled_transition = hearing.status == "cancelled" and prior_status != "cancelled"
    adjourned_transition = hearing.status == "adjourned" and prior_status != "adjourned"
    closed_hearing_changed = hearing.status in _CLOSED_HEARING_STATUSES and (
        completed_transition or cancelled_transition or payload.hearing_on is not None
    )
    if closed_hearing_changed:
        _reconcile_next_hearing_after_closed_hearing(
            session,
            context=context,
            matter=matter,
            hearing=hearing,
            prior_hearing_on=prior_hearing_on,
        )
    if rescheduled or completed_transition or cancelled_transition or reopened_transition:
        from caseops_api.services.hearing_reminders import (
            cancel_reminders_for_hearing,
            schedule_reminders_for_hearing,
        )

        cancel_reminders_for_hearing(session, hearing_id=hearing.id)
        if (rescheduled or reopened_transition) and hearing.status in _OPEN_HEARING_STATUSES:
            schedule_reminders_for_hearing(session, hearing=hearing)

    if cancelled_transition:
        try:
            from caseops_api.services.calendar_sync import (
                delete_synced_hearing_events_for_context,
            )

            delete_synced_hearing_events_for_context(
                session,
                context=context,
                hearing_id=hearing.id,
                commit=False,
            )
        except Exception as exc:  # noqa: BLE001
            logger.warning("calendar sync auto-delete on cancellation failed: %s", exc)

    completed = payload.status == "completed" and prior_status != "completed"
    if creates_follow_up:
        from datetime import timedelta

        due = hearing.hearing_on + timedelta(days=3)
        outcome_detail = hearing.outcome_note or "Post-hearing follow-up"
        follow_up = MatterTask(
            company_id=matter.company_id,
            matter_id=matter.id,
            created_by_membership_id=context.membership.id,
            owner_membership_id=(follow_up_owner.id if follow_up_owner is not None else None),
            title=f"Post-hearing follow-up — {hearing.purpose}",
            description=outcome_detail,
            due_on=due,
            status="todo",
            priority="high",
        )
        session.add(follow_up)
        session.flush()

    if completed:
        activity_event_type = "hearing_completed"
        activity_title = f"Hearing marked completed - {hearing.purpose}"
        audit_action = "hearing.completed"
    elif cancelled_transition:
        activity_event_type = "hearing_cancelled"
        activity_title = f"Hearing cancelled - {hearing.purpose}"
        audit_action = "hearing.cancelled"
    elif adjourned_transition:
        activity_event_type = "hearing_adjourned"
        activity_title = f"Hearing adjourned - {hearing.purpose}"
        audit_action = "hearing.adjourned"
    else:
        activity_event_type = "hearing_updated"
        activity_title = f"Hearing updated - {hearing.purpose}"
        audit_action = "hearing.updated"

    _append_activity(
        session,
        matter_id=matter.id,
        actor_membership_id=context.membership.id,
        event_type=activity_event_type,
        title=activity_title,
        detail=hearing.outcome_note or activity_title,
    )
    record_from_context(
        session,
        context,
        action=audit_action,
        target_type="hearing",
        target_id=hearing.id,
        matter_id=matter.id,
        metadata={
            "prior_status": prior_status,
            "status": hearing.status,
            "prior_hearing_on": prior_hearing_on.isoformat() if prior_hearing_on else None,
            "hearing_on": hearing.hearing_on.isoformat() if hearing.hearing_on else None,
            "prior_responsible_membership_id": prior_responsible_id,
            "responsible_membership_id": hearing.responsible_membership_id,
            "has_outcome_note": bool(hearing.outcome_note),
        },
    )
    session.commit()
    session.refresh(hearing)
    return _hearing_record(hearing)


_OPEN_HEARING_STATUSES = {
    MatterHearingStatus.SCHEDULED.value,
    MatterHearingStatus.ADJOURNED.value,
}
_CLOSED_HEARING_STATUSES = {
    MatterHearingStatus.COMPLETED.value,
    MatterHearingStatus.CANCELLED.value,
}


def _reconcile_next_hearing_after_closed_hearing(
    session: Session,
    *,
    context: SessionContext,
    matter: Matter,
    hearing: MatterHearing,
    prior_hearing_on: date | None,
) -> None:
    tracked_by_source = (
        matter.next_hearing_source_ref_type == "matter_hearing"
        and matter.next_hearing_source_ref_id == hearing.id
    )
    tracked_by_date = matter.next_hearing_on in {prior_hearing_on, hearing.hearing_on}
    if not tracked_by_source and not tracked_by_date:
        return

    replacement = session.scalar(
        select(MatterHearing)
        .where(
            MatterHearing.matter_id == matter.id,
            MatterHearing.id != hearing.id,
            MatterHearing.status.in_(tuple(_OPEN_HEARING_STATUSES)),
        )
        .order_by(MatterHearing.hearing_on.asc(), MatterHearing.created_at.asc())
        .limit(1)
    )
    if replacement is not None:
        apply_next_hearing_update(
            session,
            matter=matter,
            new_date=replacement.hearing_on,
            source="manual",
            actor_membership_id=context.membership.id,
            context=context,
            source_ref_type="matter_hearing",
            source_ref_id=replacement.id,
            reason="hearing_closed_recomputed",
            manual_lock=True,
            force=True,
            existing_hearing=replacement,
        )
        return

    clear_next_hearing(
        session,
        matter=matter,
        source="manual",
        actor_membership_id=context.membership.id,
        context=context,
        source_ref_type="matter_hearing",
        source_ref_id=hearing.id,
        reason="hearing_closed_cleared",
        manual_lock=True,
    )


def _validated_order_attachment_id(
    session: Session,
    *,
    matter_id: str,
    attachment_id: str | None,
) -> str | None:
    if attachment_id is None:
        return None
    found = session.scalar(
        select(MatterAttachment.id).where(
            MatterAttachment.id == attachment_id,
            MatterAttachment.matter_id == matter_id,
        )
    )
    if found is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Linked order attachment was not found on this matter.",
        )
    return found


def _validated_attachment_court_order_id(
    session: Session,
    *,
    matter_id: str,
    court_order_id: str | None,
) -> str | None:
    if court_order_id is None:
        return None
    found = session.scalar(
        select(MatterCourtOrder.id).where(
            MatterCourtOrder.id == court_order_id,
            MatterCourtOrder.matter_id == matter_id,
        )
    )
    if found is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Linked court order was not found on this matter.",
        )
    return found


def _validated_attachment_hearing_id(
    session: Session,
    *,
    matter_id: str,
    hearing_id: str | None,
) -> str | None:
    """BUG-045: validate the chosen hearing belongs to this matter.

    Mirrors ``_validated_attachment_court_order_id`` so an out-of-tenant
    hearing id can't be smuggled into the FK and quietly persisted.
    """
    if hearing_id is None:
        return None
    found = session.scalar(
        select(MatterHearing.id).where(
            MatterHearing.id == hearing_id,
            MatterHearing.matter_id == matter_id,
        )
    )
    if found is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Linked hearing was not found on this matter.",
        )
    return found


def _validated_notice_parent_attachment_id(
    session: Session,
    *,
    matter_id: str,
    parent_attachment_id: str | None,
    current_attachment_id: str | None = None,
    document_role: str | None = None,
) -> str | None:
    if parent_attachment_id is None:
        if document_role in {"reply", "supporting"}:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Reply and supporting notice documents require a parent notice.",
            )
        return None
    if parent_attachment_id == current_attachment_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="A notice document cannot be linked to itself.",
        )
    parent = session.scalar(
        select(MatterAttachment).where(
            MatterAttachment.id == parent_attachment_id,
            MatterAttachment.matter_id == matter_id,
            MatterAttachment.document_type == "notice",
        )
    )
    if parent is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Parent notice was not found on this matter.",
        )
    if (parent.notice_document_role or "notice") != "notice":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Parent notice must be a primary notice record.",
        )
    return parent.id


def _notice_reply_deadline_title(attachment: MatterAttachment) -> str:
    subject = attachment.notice_subject or attachment.original_filename
    return f"Reply to notice: {subject}"[:255]


def _sync_notice_reply_deadline(
    session: Session,
    *,
    context: SessionContext,
    matter: Matter,
    attachment: MatterAttachment,
) -> None:
    existing: MatterDeadline | None = None
    if attachment.notice_reply_deadline_id:
        existing = session.scalar(
            select(MatterDeadline).where(
                MatterDeadline.id == attachment.notice_reply_deadline_id,
                MatterDeadline.matter_id == matter.id,
            )
        )
    if existing is None:
        existing = session.scalar(
            select(MatterDeadline).where(
                MatterDeadline.matter_id == matter.id,
                MatterDeadline.source_ref_type == "matter_attachment",
                MatterDeadline.source_ref_id == attachment.id,
                MatterDeadline.source == "notice",
                MatterDeadline.kind == "reply_due",
            )
        )
    if _status_value(matter.status) == MatterStatus.DISPOSED.value or not matter.is_active:
        if existing is not None and existing.status not in {
            MatterDeadlineStatus.DONE,
            MatterDeadlineStatus.CANCELLED,
        }:
            existing.status = MatterDeadlineStatus.CANCELLED
            existing.completed_at = datetime.now(UTC)
            session.add(existing)
        attachment.notice_reply_deadline_id = existing.id if existing is not None else None
        return
    should_have_deadline = (
        attachment.document_type == "notice"
        and (attachment.notice_document_role or "notice") == "notice"
        and (attachment.notice_direction or "received") == "received"
        and bool(attachment.notice_reply_required)
        and attachment.notice_reply_due_on is not None
    )
    if not should_have_deadline:
        if existing is not None and existing.status not in {
            MatterDeadlineStatus.DONE,
            MatterDeadlineStatus.CANCELLED,
        }:
            existing.status = MatterDeadlineStatus.CANCELLED
            existing.completed_at = datetime.now(UTC)
            session.add(existing)
        attachment.notice_reply_deadline_id = existing.id if existing is not None else None
        return

    assert attachment.notice_reply_due_on is not None
    reply_status, _ = _notice_reply_tracking_status(attachment)
    if reply_status == "reply_sent":
        deadline_status = MatterDeadlineStatus.DONE
        completed_at = datetime.now(UTC)
    elif reply_status == "reply_overdue":
        deadline_status = MatterDeadlineStatus.MISSED
        completed_at = None
    else:
        deadline_status = MatterDeadlineStatus.OPEN
        completed_at = None

    reminder_offsets = ", ".join(
        str(v) for v in _notice_reminder_offsets(attachment.notice_reminder_offsets_json)
    )
    notes = (
        "Auto-created from Notice Received reply tracking. "
        f"Reminder offsets: {reminder_offsets} days before due date."
    )
    if existing is None:
        existing = MatterDeadline(
            company_id=matter.company_id,
            matter_id=matter.id,
            source="notice",
            kind="reply_due",
            title=_notice_reply_deadline_title(attachment),
            notes=notes,
            due_on=attachment.notice_reply_due_on,
            status=deadline_status,
            assignee_membership_id=None,
            source_ref_type="matter_attachment",
            source_ref_id=attachment.id,
            created_by_membership_id=context.membership.id,
            completed_at=completed_at,
        )
        session.add(existing)
        session.flush()
        record_from_context(
            session,
            context,
            action="deadline.created",
            target_type="matter_deadline",
            target_id=existing.id,
            matter_id=matter.id,
            metadata={
                "source": "notice",
                "kind": "reply_due",
                "due_on": attachment.notice_reply_due_on.isoformat(),
                "source_ref_type": "matter_attachment",
            },
        )
    else:
        existing.title = _notice_reply_deadline_title(attachment)
        existing.notes = notes
        existing.due_on = attachment.notice_reply_due_on
        existing.status = deadline_status
        existing.completed_at = completed_at
        session.add(existing)
    attachment.notice_reply_deadline_id = existing.id


def _attachment_metadata_snapshot(attachment: MatterAttachment) -> dict[str, object]:
    return {
        "document_type": attachment.document_type,
        "lifecycle_stage": attachment.lifecycle_stage,
        "document_date": attachment.document_date,
        "notice_source": attachment.notice_source,
        "notice_subject": attachment.notice_subject,
        "notice_received_on": attachment.notice_received_on,
        "notice_response": attachment.notice_response,
        "notice_direction": attachment.notice_direction,
        "notice_type": attachment.notice_type,
        "notice_mode": attachment.notice_mode,
        "notice_authority": attachment.notice_authority,
        "notice_received_from": attachment.notice_received_from,
        "notice_summary": attachment.notice_summary,
        "notice_remarks": attachment.notice_remarks,
        "notice_status": attachment.notice_status,
        "notice_department": attachment.notice_department,
        "notice_internal_spoc": attachment.notice_internal_spoc,
        "notice_internal_remarks": attachment.notice_internal_remarks,
        "notice_amount_minor": attachment.notice_amount_minor,
        "notice_dispute_amount_minor": attachment.notice_dispute_amount_minor,
        "notice_recovered_amount_minor": attachment.notice_recovered_amount_minor,
        "notice_currency": attachment.notice_currency,
        "notice_reply_due_on": attachment.notice_reply_due_on,
        "notice_reply_required": attachment.notice_reply_required,
        "notice_reply_sent": attachment.notice_reply_sent,
        "notice_reply_sent_on": attachment.notice_reply_sent_on,
        "notice_sent_on": attachment.notice_sent_on,
        "notice_counsel_engaged": attachment.notice_counsel_engaged,
        "notice_parent_attachment_id": attachment.notice_parent_attachment_id,
        "notice_document_role": attachment.notice_document_role,
        "notice_reply_deadline_id": attachment.notice_reply_deadline_id,
        "notice_reminder_offsets_json": attachment.notice_reminder_offsets_json,
        "sequence_index": attachment.sequence_index,
        "linked_court_order_id": attachment.linked_court_order_id,
        "hearing_id": attachment.hearing_id,
    }


def _order_metadata_snapshot(order: MatterCourtOrder) -> dict[str, object]:
    judge_names = order.judge_names_json
    return {
        "bench_name": order.bench_name,
        "judge_names": judge_names if isinstance(judge_names, list) else None,
        "order_attachment_id": order.order_attachment_id,
        "order_kind": order.order_kind,
        "is_interim_order": bool(order.is_interim_order),
        "stay_status": order.stay_status,
        "stay_effective_until": order.stay_effective_until,
    }


def create_matter_court_order(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    payload: MatterCourtOrderCreateRequest,
) -> MatterCourtOrderRecord:
    """BUG-032 (Hari 2026-05-09) — manual court-order create.

    The hearings page Orders-on-file card needs an explicit
    Add-order affordance. Court-sync was the only path that produced
    ``MatterCourtOrder`` rows before this; an order from a
    hand-uploaded PDF or scanned remarks summary could not exist
    without first running a sync (and a corresponding sync hit).

    Reuses the same access + audit + activity primitives as the
    PATCH path (`update_matter_court_order`). The optional file
    attachment is uploaded by the caller via the existing
    ``POST /api/matters/{id}/attachments`` route first; the resulting
    `attachment_id` is passed in here as `order_attachment_id` and
    is validated against the same matter (no cross-tenant linking).

    Notification side-effect: when an attachment is linked, this
    fires ``create_new_order_uploaded_notifications`` to keep parity
    with the upload-with-linked-court-order path. Without that call,
    a manually-created order with an attachment would silently skip
    the in-app notification rules other workspace members rely on.
    """

    from caseops_api.services.compliance_participants import lock_compliance_participants

    lock_compliance_participants(
        session, company_id=context.company.id, matter_id=matter_id,
        actor_membership_id=context.membership.id, context=context,
        required_capability=MATTER_MUTATION_CAPABILITIES["create_matter_court_order"],
        include_order_notifications=payload.order_attachment_id is not None,
    )
    _lock_matter_mutation_actor(
        session,
        context=context,
        required_capability=MATTER_MUTATION_CAPABILITIES["create_matter_court_order"],
    )

    matter = _get_matter_model(
        session,
        context=context,
        matter_id=matter_id,
        lock_for_update=True,
        load_locked_children=False,
    )
    _assert_matter_not_disposed(matter, operation="add a court order")

    attachment_id = _validated_order_attachment_id(
        session,
        matter_id=matter.id,
        attachment_id=payload.order_attachment_id,
    )

    is_interim = bool(payload.is_interim_order)
    stay_status = payload.stay_status or MatterStayStatus.NONE

    order = MatterCourtOrder(
        matter_id=matter.id,
        sync_run_id=None,
        order_date=payload.order_date,
        title=payload.title.strip(),
        summary=payload.summary.strip(),
        order_text=payload.order_text,
        source=payload.source.strip() or "manual_upload",
        source_reference=payload.source_reference,
        bench_name=(payload.bench_name.strip() if payload.bench_name else None),
        judge_names_json=payload.judge_names,
        order_attachment_id=attachment_id,
        order_kind=payload.order_kind,
        is_interim_order=is_interim,
        stay_status=stay_status,
        stay_effective_until=payload.stay_effective_until,
    )
    session.add(order)
    session.flush()

    # Mirror the matter-rollup updates that update_matter_court_order
    # applies on PATCH so the matter-summary badges show immediately.
    if is_interim:
        matter.has_interim_order = True
    if stay_status and stay_status != MatterStayStatus.NONE:
        matter.has_stay = True

    _append_activity(
        session,
        matter_id=matter.id,
        actor_membership_id=context.membership.id,
        event_type="court_order_added",
        title="Court order added",
        detail=order.title,
    )
    record_from_context(
        session,
        context,
        action="matter_court_order.created",
        target_type="matter_court_order",
        target_id=order.id,
        matter_id=matter.id,
        metadata={
            "source": order.source,
            "order_kind": order.order_kind,
            "is_interim_order": order.is_interim_order,
            "stay_status": order.stay_status,
            "has_attachment": order.order_attachment_id is not None,
        },
    )

    if attachment_id is not None:
        # Reuse the existing notification helper so manual-create
        # parity matches the attachment-upload-with-linked-order
        # path. Without this call, downstream NotificationRule rows
        # would not fire on the new order. Imported lazily — same
        # pattern as `create_matter_attachment` uses.
        from caseops_api.services.notification_rules import (
            create_new_order_uploaded_notifications,
        )

        create_new_order_uploaded_notifications(
            session,
            context=context,
            matter=matter,
            attachment_id=attachment_id,
            linked_court_order_id=order.id,
        )

    try:
        from caseops_api.services.compliance_extraction import (
            ComplianceParticipantFenceError,
            run_compliance_extraction_for_order,
        )

        run_compliance_extraction_for_order(
            session,
            matter=matter,
            order=order,
            trigger="manual_order_create",
            actor_membership_id=context.membership.id,
            context=context,
        )
    except ComplianceParticipantFenceError:
        raise
    except Exception as exc:  # noqa: BLE001
        logger.warning("compliance extraction failed for court_order_id=%s: %s", order.id, exc)

    session.commit()
    session.refresh(order)
    return _court_order_record(order)


def update_matter_court_order(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    order_id: str,
    payload: MatterCourtOrderUpdateRequest,
) -> MatterCourtOrderRecord:
    from caseops_api.services.compliance_participants import lock_compliance_participants

    lock_compliance_participants(
        session, company_id=context.company.id, matter_id=matter_id,
        actor_membership_id=context.membership.id, context=context,
        required_capability=MATTER_MUTATION_CAPABILITIES["update_matter_court_order"],
    )
    _lock_matter_mutation_actor(
        session,
        context=context,
        required_capability=MATTER_MUTATION_CAPABILITIES["update_matter_court_order"],
    )
    matter = _get_matter_model(
        session,
        context=context,
        matter_id=matter_id,
        lock_for_update=True,
        load_locked_children=False,
    )
    _assert_matter_not_disposed(matter, operation="update a court order")
    order = session.scalar(
        select(MatterCourtOrder).where(
            MatterCourtOrder.id == order_id,
            MatterCourtOrder.matter_id == matter.id,
        )
    )
    if order is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Court order not found.",
        )

    before = _order_metadata_snapshot(order)
    updates = payload.model_dump(exclude_unset=True)
    if "bench_name" in updates:
        value = updates["bench_name"]
        order.bench_name = value.strip() if isinstance(value, str) else None
    if "judge_names" in updates:
        order.judge_names_json = updates["judge_names"]
    if "order_attachment_id" in updates:
        order.order_attachment_id = _validated_order_attachment_id(
            session,
            matter_id=matter.id,
            attachment_id=updates["order_attachment_id"],
        )
    if updates.get("order_kind") is not None:
        order.order_kind = updates["order_kind"]
    if updates.get("is_interim_order") is not None:
        order.is_interim_order = bool(updates["is_interim_order"])
    if updates.get("stay_status") is not None:
        order.stay_status = updates["stay_status"]
    if "stay_effective_until" in updates:
        order.stay_effective_until = updates["stay_effective_until"]

    after = _order_metadata_snapshot(order)
    if after != before:
        session.add(order)
        _append_activity(
            session,
            matter_id=matter.id,
            actor_membership_id=context.membership.id,
            event_type="court_order_updated",
            title="Court order metadata updated",
            detail=order.title,
        )
        record_from_context(
            session,
            context,
            action="matter_court_order.metadata.updated",
            target_type="matter_court_order",
            target_id=order.id,
            matter_id=matter.id,
            metadata={"before": before, "after": after},
        )
        stay_before = {
            "order_kind": before["order_kind"],
            "is_interim_order": before["is_interim_order"],
            "stay_status": before["stay_status"],
            "stay_effective_until": before["stay_effective_until"],
        }
        stay_after = {
            "order_kind": after["order_kind"],
            "is_interim_order": after["is_interim_order"],
            "stay_status": after["stay_status"],
            "stay_effective_until": after["stay_effective_until"],
        }
        if stay_after != stay_before:
            record_from_context(
                session,
                context,
                action="matter_court_order.stay.updated",
                target_type="matter_court_order",
                target_id=order.id,
                matter_id=matter.id,
                metadata={"before": stay_before, "after": stay_after},
            )
    session.commit()
    session.refresh(order)
    return _court_order_record(order)


def create_matter_hearing(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    payload: MatterHearingCreateRequest,
) -> MatterHearingRecord:
    from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

    try:
        ZoneInfo(payload.timezone)
    except ZoneInfoNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unknown IANA hearing timezone.",
        ) from exc
    matter_roles = _discover_matter_role_snapshot(
        session,
        company_id=context.company.id,
        matter_id=matter_id,
    )
    recipient_ids = list(dict.fromkeys(payload.reminder_recipient_membership_ids))
    if not recipient_ids:
        recipient_ids = [matter_roles.assignee_membership_id or context.membership.id]
    escalation_id = (
        payload.escalation_membership_id
        or matter_roles.assignee_membership_id
        or context.membership.id
    )
    linked_docket_snapshot = _discover_active_linked_docket_snapshot(
        session,
        company_id=context.company.id,
        matter_id=matter_id,
    )
    matter, locked_memberships, linked_dockets = _lock_matter_assignment_fence(
        session,
        context=context,
        matter_id=matter_id,
        matter_roles=matter_roles,
        linked_docket_snapshot=linked_docket_snapshot,
        additional_membership_ids={*recipient_ids, escalation_id},
        required_capability=MATTER_MUTATION_CAPABILITIES["create_matter_hearing"],
    )
    _assert_matter_not_disposed(matter, operation="create a hearing")
    _assert_observed_work_lifecycle(
        context=context, matter=matter, expected_version=payload.expected_lifecycle_version,
    )
    recipients = [
        _active_locked_assignment_membership(
            locked_memberships,
            membership_id=membership_id,
            detail="Reminder recipient was not found in the current company.",
        )
        for membership_id in recipient_ids
    ]
    for recipient in recipients:
        _assert_membership_can_access_matter(
            session,
            context=context,
            matter=matter,
            membership=recipient,
            linked_dockets=linked_dockets,
        )
    escalation = _active_locked_assignment_membership(
        locked_memberships,
        membership_id=escalation_id,
        detail="Escalation recipient was not found in the current company.",
    )
    _assert_membership_can_access_matter(
        session,
        context=context,
        matter=matter,
        membership=escalation,
        linked_dockets=linked_dockets,
    )
    configured_offsets = payload.reminder_offsets_hours
    if configured_offsets is None:
        configured_offsets = list(get_settings().hearing_reminder_offsets_hours or [])
    hearing = MatterHearing(
        company_id=matter.company_id,
        matter_id=matter.id,
        hearing_on=payload.hearing_on,
        time_status=payload.time_status,
        hearing_time=payload.hearing_time,
        session_label=payload.session_label.strip() if payload.session_label else None,
        timezone=payload.timezone,
        reminder_policy_json={
            "recipient_membership_ids": recipient_ids,
            "channels": list(payload.reminder_channels),
            "offsets_hours": configured_offsets,
            "timezone": payload.timezone,
            "escalation_membership_id": escalation_id,
            "critical": payload.notification_critical,
            "schedule_basis": ("exact_time" if payload.time_status == "exact" else "date_boundary"),
            "date_reminder_local_time": "18:00",
            "confirmed_by_membership_id": context.membership.id,
            "confirmed_at": datetime.now(UTC).isoformat(),
        },
        hearing_mode=payload.hearing_mode,
        location_text=payload.location_text.strip() if payload.location_text else None,
        meeting_url=payload.meeting_url,
        forum_name=payload.forum_name.strip(),
        court_number=payload.court_number.strip() if payload.court_number else None,
        item_number=payload.item_number.strip() if payload.item_number else None,
        judge_name=payload.judge_name.strip() if payload.judge_name else None,
        purpose=payload.purpose.strip(),
        status=payload.status,
        outcome_note=payload.outcome_note.strip() if payload.outcome_note else None,
        cause_list_notes=payload.cause_list_notes.strip() if payload.cause_list_notes else None,
    )
    session.add(hearing)
    session.add(matter)
    session.flush()
    hearing.source = "manual"
    hearing.source_ref_type = "matter_hearing"
    hearing.source_ref_id = hearing.id
    session.add(hearing)
    if hearing.status not in _CLOSED_HEARING_STATUSES:
        apply_next_hearing_update(
            session,
            matter=matter,
            new_date=payload.hearing_on,
            source="manual",
            actor_membership_id=context.membership.id,
            context=context,
            source_ref_type="matter_hearing",
            source_ref_id=hearing.id,
            reason="hearing_created",
            manual_lock=True,
            force=True,
            existing_hearing=hearing,
        )
    _append_activity(
        session,
        matter_id=matter.id,
        actor_membership_id=context.membership.id,
        event_type="hearing_added",
        title="Hearing scheduled",
        detail=f"{payload.forum_name.strip()} on {payload.hearing_on.isoformat()}",
    )
    record_from_context(
        session,
        context,
        action="hearing.created",
        target_type="hearing",
        target_id=hearing.id,
        matter_id=matter.id,
        metadata={
            "hearing_on": hearing.hearing_on.isoformat(),
            "status": hearing.status,
            "forum_name": hearing.forum_name,
            "responsible_membership_id": hearing.responsible_membership_id,
        },
    )
    # BUG-013 dark-launched reminders (2026-04-22) — persist the
    # reminder intent now so the worker can pick up the rows the
    # moment SendGrid credentials land. See
    # ``services/hearing_reminders.py`` and
    # ``memory/feedback_fix_vs_mitigation.md``. Scheduling failure
    # must not block the hearing create — the transaction proceeds
    # even if reminder persistence raises.
    if hearing.status not in _CLOSED_HEARING_STATUSES:
        from caseops_api.services.hearing_reminders import schedule_reminders_for_hearing

        schedule_reminders_for_hearing(session, hearing=hearing)
    session.commit()
    session.refresh(hearing)
    return _hearing_record(hearing)


def _prepare_court_sync_import(
    session: Session, *, matter: Matter, source: str, cause_list_entries, orders,
):
    from caseops_api.db.models import Company
    from caseops_api.services.compliance_extraction import prepare_court_sync_compliance

    require_read_only_upload_session(
        session, detail="Court sync import cannot release caller-owned writes."
    )
    company = session.get(Company, matter.company_id, populate_existing=True)
    if company is None or not company.is_active:
        raise HTTPException(403, detail="The current workspace is no longer active.")
    _assert_matter_not_disposed(matter, operation="import court-sync data")
    if not cause_list_entries and not orders:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Provide at least one cause list entry or court order to import.",
        )
    for item in orders:
        _validated_order_attachment_id(
            session, matter_id=matter.id, attachment_id=item.order_attachment_id,
        )
    # Repeated equivalent inputs reuse a row and extraction sees its final text.
    # Model the same lookup, including the legacy empty-reference NULL lookup.
    created: dict[tuple, int] = {}
    selections, groups, final_text = [], [], {}
    for index, item in enumerate(orders):
        order_text = item.order_text.strip() if item.order_text else None
        reference = item.source_reference.strip() if item.source_reference else None
        existing = _find_existing_imported_order(
            session, matter_id=matter.id, source=source, source_reference=reference,
            order_date=item.order_date, title=item.title.strip(), order_text=order_text,
        )
        prior = None
        if existing is not None:
            group = ("existing", existing.id)
        else:
            text_hash = _order_text_hash(order_text)
            identity = (
                item.order_date, (_normalize_order_identity_text(item.title) or "").casefold(),
                text_hash,
            )
            if text_hash is not None:
                prior = created.get((*identity, reference or None))
                if prior is None:
                    created[(*identity, reference)] = index
            group = ("new", prior if prior is not None else index)
        selections.append((existing.id if existing is not None else None, prior))
        groups.append(group)
        final_text[group] = order_text
    return prepare_court_sync_compliance(
        session, matter=matter, source=source, orders=orders,
        order_sources=[(*selection, final_text[group])
                       for selection, group in zip(selections, groups, strict=True)],
    )


def _persist_court_sync_import(
    session: Session,
    *,
    matter: Matter,
    actor_membership_id: str | None,
    source: str,
    summary: str | None,
    cause_list_entries,
    orders,
    prepared_compliance,
) -> MatterCourtSyncRun:
    from caseops_api.services.compliance_participants import (
        ComplianceParticipantFenceError,
        lock_compliance_participants,
    )

    lock_compliance_participants(
        session, company_id=matter.company_id, matter_id=matter.id,
        actor_membership_id=actor_membership_id,
        expected_lifecycle_version=matter.lifecycle_version,
    )
    _assert_matter_not_disposed(matter, operation="import court-sync data")
    from caseops_api.services.compliance_extraction import validate_court_sync_compliance

    validate_court_sync_compliance(
        session, matter=matter, source=source, orders=orders, prepared=prepared_compliance,
    )
    if not cause_list_entries and not orders:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Provide at least one cause list entry or court order to import.",
        )

    sync_run = MatterCourtSyncRun(
        matter_id=matter.id,
        triggered_by_membership_id=actor_membership_id,
        source=source,
        summary=summary,
        imported_cause_list_count=len(cause_list_entries),
        imported_order_count=len(orders),
    )
    session.add(sync_run)
    session.flush()

    new_listing_ids: list[str] = []
    for item in cause_list_entries:
        new_entry = MatterCauseListEntry(
            matter_id=matter.id,
            sync_run_id=sync_run.id,
            listing_date=item.listing_date,
            forum_name=item.forum_name.strip(),
            bench_name=item.bench_name.strip() if item.bench_name else None,
            courtroom=item.courtroom.strip() if item.courtroom else None,
            item_number=item.item_number.strip() if item.item_number else None,
            stage=item.stage.strip() if item.stage else None,
            notes=item.notes.strip() if item.notes else None,
            source=source,
            source_reference=item.source_reference.strip() if item.source_reference else None,
        )
        session.add(new_entry)
        session.flush()
        new_listing_ids.append(new_entry.id)

    new_orders: list[MatterCourtOrder] = []
    for item, prepared_order in zip(orders, prepared_compliance.orders, strict=True):
        order_attachment_id = _validated_order_attachment_id(
            session,
            matter_id=matter.id,
            attachment_id=item.order_attachment_id,
        )
        title = item.title.strip()
        source_reference = item.source_reference.strip() if item.source_reference else None
        order_text = item.order_text.strip() if item.order_text else None
        order = _find_existing_imported_order(
            session,
            matter_id=matter.id,
            source=source,
            source_reference=source_reference,
            order_date=item.order_date,
            title=title,
            order_text=order_text,
        )
        expected_id = prepared_order.existing_order_id
        if prepared_order.prior_order_index is not None:
            expected_id = new_orders[prepared_order.prior_order_index].id
        if (order.id if order is not None else None) != expected_id:
            raise ComplianceParticipantFenceError(
                409, detail={"code": "compliance_source_changed"},
            )
        if order is None:
            order = MatterCourtOrder(
                matter_id=matter.id,
                sync_run_id=sync_run.id,
                order_date=item.order_date,
                title=title,
                summary=item.summary.strip(),
                order_text=order_text,
                source=source,
                source_reference=source_reference,
                bench_name=item.bench_name.strip() if item.bench_name else None,
                judge_names_json=item.judge_names,
                order_attachment_id=order_attachment_id,
                order_kind=item.order_kind,
                is_interim_order=item.is_interim_order,
                stay_status=item.stay_status,
                stay_effective_until=item.stay_effective_until,
            )
        else:
            order.sync_run_id = sync_run.id
            order.summary = item.summary.strip()
            order.order_text = order_text
            order.bench_name = item.bench_name.strip() if item.bench_name else None
            order.judge_names_json = item.judge_names
            order.order_attachment_id = order_attachment_id
            order.order_kind = item.order_kind
            order.is_interim_order = item.is_interim_order
            order.stay_status = item.stay_status
            order.stay_effective_until = item.stay_effective_until
            order.synced_at = utcnow()
        session.add(order)
        session.flush()
        new_orders.append(order)

    for order, prepared_order in zip(new_orders, prepared_compliance.orders, strict=True):
        if order.order_text != prepared_order.order_text:
            raise ComplianceParticipantFenceError(
                409, detail={"code": "compliance_source_changed"},
            )

    if cause_list_entries:
        next_listing = min(cause_list_entries, key=lambda entry: entry.listing_date)
        apply_next_hearing_update(
            session,
            matter=matter,
            new_date=next_listing.listing_date,
            source="cause_list",
            actor_membership_id=actor_membership_id,
            source_ref_type="matter_court_sync_run",
            source_ref_id=sync_run.id,
            reason="court_sync_import",
            confidence_label="high",
        )
        matter.court_name = next_listing.forum_name.strip()
        if next_listing.bench_name:
            matter.judge_name = next_listing.bench_name.strip()

    session.add(matter)
    _append_activity(
        session,
        matter_id=matter.id,
        actor_membership_id=actor_membership_id,
        event_type="court_sync_imported",
        title="Court sync imported",
        detail=(
            f"{source} imported {len(cause_list_entries)} cause list item(s) and "
            f"{len(orders)} order(s)."
        ),
    )
    session.add(sync_run)

    # MOD-TS-018 (2026-04-26 PM): resolve the bench inline for each
    # newly-imported listing so /matters/{id}/bench-strategy can
    # surface L-B aggregates immediately. Without this, judges_json
    # stays NULL until the periodic resolve_cause_list_benches.py
    # job runs (next scheduled wake) and the bench-strategy panel
    # shows "insufficient" even though the data is in L-B.
    # Failures are logged + tolerated — the periodic job will retry.
    if new_listing_ids:
        from caseops_api.services.bench_resolver import resolve_listing_bench

        for listing_id in new_listing_ids:
            try:
                # Tolerate resolver failure without committing or poisoning the import.
                with session.begin_nested():
                    resolve_listing_bench(session, listing_id=listing_id, commit=False)
            except Exception:  # noqa: BLE001
                logger.warning(
                    "bench_resolver: failed for listing_id=%s; "
                    "leaving judges_json NULL for periodic retry",
                    listing_id,
                )

    if new_orders:
        from caseops_api.services.compliance_extraction import (
            ComplianceParticipantFenceError,
            run_compliance_extraction_for_order,
        )
        from caseops_api.services.proceeding_intelligence import (
            extract_imported_order_proceeding_intelligence,
        )

        for order, prepared_order in zip(new_orders, prepared_compliance.orders, strict=True):
            try:
                extract_imported_order_proceeding_intelligence(
                    session,
                    matter=matter,
                    order=order,
                    actor_membership_id=actor_membership_id,
                )
            except ComplianceParticipantFenceError:
                raise
            except Exception as exc:  # noqa: BLE001
                logger.warning(
                    "proceeding_intelligence: failed for court_order_id=%s: %s",
                    order.id,
                    exc,
                )
            try:
                run_compliance_extraction_for_order(
                    session,
                    matter=matter,
                    order=order,
                    trigger="court_sync",
                    actor_membership_id=actor_membership_id,
                    prepared_ai=prepared_order.ai,
                )
            except ComplianceParticipantFenceError:
                raise
            except Exception as exc:  # noqa: BLE001
                logger.warning(
                    "compliance_extraction: failed for court_order_id=%s: %s",
                    order.id,
                    exc,
                )

    return sync_run


def create_matter_court_sync_import(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    payload: MatterCourtSyncImportRequest,
) -> MatterCourtSyncRunRecord:
    from caseops_api.services.capabilities import membership_has_capability
    from caseops_api.services.compliance_participants import lock_compliance_participants
    from caseops_api.services.identity import get_session_context

    require_read_only_upload_session(
        session, detail="Court sync import cannot release caller-owned writes."
    )
    actor_id, company_id, token_issued_at = (
        context.membership.id, context.company.id, context.token_issued_at,
    )
    session.expire_all()
    fresh = get_session_context(session, actor_id, token_issued_at=token_issued_at)
    if fresh.company.id != company_id or not membership_has_capability(
        session, fresh.membership,
        MATTER_MUTATION_CAPABILITIES["create_matter_court_sync_import"],
    ):
        raise HTTPException(403, detail="The current membership cannot import court-sync data.")
    context.company, context.membership, context.user = fresh.company, fresh.membership, fresh.user
    lock_matter_private_authority(session, company_id=company_id)
    _lock_matter_mutation_actor(
        session,
        context=context,
        required_capability=MATTER_MUTATION_CAPABILITIES["create_matter_court_sync_import"],
    )
    # Actor denial precedes Matter/input validation. Release this read-only fence
    # before preparation; the complete participant fence is reacquired after I/O.
    session.rollback()
    matter = _get_matter_model(
        session, context=context, matter_id=matter_id, commit_access_denial=False,
        load_locked_children=False,
    )
    prepared_compliance = _prepare_court_sync_import(
        session, matter=matter, source=payload.source.strip(),
        cause_list_entries=payload.cause_list_entries,
        orders=payload.orders,
    )

    lock_compliance_participants(
        session, company_id=company_id, matter_id=matter_id,
        actor_membership_id=actor_id, context=context,
        required_capability=MATTER_MUTATION_CAPABILITIES["create_matter_court_sync_import"],
        expected_lifecycle_version=prepared_compliance.matter.lifecycle_version,
    )
    _lock_matter_mutation_actor(
        session,
        context=context,
        required_capability=MATTER_MUTATION_CAPABILITIES["create_matter_court_sync_import"],
    )
    matter = _get_matter_model(
        session,
        context=context,
        matter_id=matter_id,
        lock_for_update=True,
        load_locked_children=False,
    )
    _assert_matter_not_disposed(matter, operation="import court-sync data")
    sync_run = _persist_court_sync_import(
        session,
        matter=matter,
        actor_membership_id=context.membership.id,
        source=payload.source.strip(),
        summary=payload.summary.strip() if payload.summary else None,
        cause_list_entries=payload.cause_list_entries,
        orders=payload.orders,
        prepared_compliance=prepared_compliance,
    )
    session.commit()

    refreshed_run = session.scalar(
        select(MatterCourtSyncRun)
        .options(
            joinedload(MatterCourtSyncRun.triggered_by_membership).joinedload(
                CompanyMembership.user
            )
        )
        .where(MatterCourtSyncRun.id == sync_run.id)
    )
    assert refreshed_run is not None
    return _court_sync_run_record(refreshed_run)


def create_matter_attachment(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    filename: str,
    content_type: str | None,
    stream: BinaryIO,
    expected_lifecycle_version: int | None = None,
    document_type: str | None = None,
    lifecycle_stage: str | None = None,
    document_date: date | None = None,
    notice_source: str | None = None,
    notice_subject: str | None = None,
    notice_received_on: date | None = None,
    notice_response: str | None = None,
    notice_direction: str | None = None,
    notice_type: str | None = None,
    notice_mode: str | None = None,
    notice_authority: str | None = None,
    notice_received_from: str | None = None,
    notice_summary: str | None = None,
    notice_remarks: str | None = None,
    notice_status: str | None = None,
    notice_department: str | None = None,
    notice_internal_spoc: str | None = None,
    notice_internal_remarks: str | None = None,
    notice_amount_minor: int | None = None,
    notice_dispute_amount_minor: int | None = None,
    notice_recovered_amount_minor: int | None = None,
    notice_currency: str | None = None,
    notice_reply_due_on: date | None = None,
    notice_reply_required: bool | None = None,
    notice_reply_sent: bool | None = None,
    notice_reply_sent_on: date | None = None,
    notice_sent_on: date | None = None,
    notice_counsel_engaged: str | None = None,
    notice_parent_attachment_id: str | None = None,
    notice_document_role: str | None = None,
    sequence_index: int | None = None,
    linked_court_order_id: str | None = None,
    hearing_id: str | None = None,
    allow_duplicate: bool = False,
) -> tuple[MatterAttachmentRecord, str]:
    from caseops_api.services.compliance_participants import lock_compliance_participants
    from caseops_api.services.identity import get_session_context

    require_read_only_upload_session(
        session, detail="Matter upload requires a read-only session before its I/O boundary.",
    )
    primary_notice = document_type == "notice" and _is_primary_notice_role(
        _clean_notice_document_role(notice_document_role), notice_parent_attachment_id,
    )
    if primary_notice:
        # Refuse an incomplete or contradictory notice before any lock or byte
        # I/O. The Notices form, the Documents upload and any API client all
        # reach this one check.
        notice_state = NoticeState(
            direction=_clean_notice_direction(notice_direction) or "received",
            subject=notice_subject,
            notice_type=notice_type,
            received_on=notice_received_on,
            sent_on=notice_sent_on,
            reply_required=bool(notice_reply_required),
            reply_sent=bool(notice_reply_sent),
            reply_due_on=notice_reply_due_on,
            reply_sent_on=notice_reply_sent_on,
            amount_minor=notice_amount_minor,
            dispute_amount_minor=notice_dispute_amount_minor,
            recovered_amount_minor=notice_recovered_amount_minor,
        )
        raise_notice_violations(
            notice_rule_violations(notice_state), field_prefix="notice_",
        )
    if expected_lifecycle_version is not None and (
        type(expected_lifecycle_version) is not int or expected_lifecycle_version < 0
    ):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="expected_lifecycle_version must be a nonnegative integer.",
        )
    native_session_id = context.native_session_id
    if native_session_id is not None and expected_lifecycle_version is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Native uploads require expected_lifecycle_version. Reload the matter.",
        )
    lock_compliance_participants(
        session, company_id=context.company.id, matter_id=matter_id,
        actor_membership_id=context.membership.id, context=context,
        required_capability=MATTER_MUTATION_CAPABILITIES["create_matter_attachment"],
        expected_lifecycle_version=expected_lifecycle_version,
        include_order_notifications=linked_court_order_id is not None,
    )
    _lock_matter_mutation_actor(
        session,
        context=context,
        required_capability=MATTER_MUTATION_CAPABILITIES["create_matter_attachment"],
    )
    if native_session_id is not None:
        require_for_locked_native_write(session, context=context)
    context = get_session_context(
        session, context.membership.id, token_issued_at=context.token_issued_at,
    )
    context.native_session_id = native_session_id
    # Preflight current authority before accepting bytes. These locks are
    # released before scanning/storage, then reacquired tenant-first to publish.
    # The preflight reads only the Matter's own columns, and the rollback below
    # discards anything loaded, so it does not hydrate the workspace's child
    # collections while the Company fence is held.
    matter = _get_matter_model(
        session,
        context=context,
        matter_id=matter_id,
        lock_for_share=True,
        load_locked_children=False,
    )
    _assert_matter_not_disposed(matter, operation="upload an attachment")
    audit_matter_id = matter.id
    upload_company_id = context.company.id
    upload_actor_id = context.membership.id
    upload_lifecycle_version = (
        matter.lifecycle_version
        if expected_lifecycle_version is None
        else expected_lifecycle_version
    )
    linked_court_order_id = _validated_attachment_court_order_id(
        session,
        matter_id=matter.id,
        court_order_id=linked_court_order_id,
    )
    hearing_id = _validated_attachment_hearing_id(
        session,
        matter_id=matter.id,
        hearing_id=hearing_id,
    )
    sequence_index = _validated_sequence_index(sequence_index)
    lifecycle_stage = lifecycle_stage or _default_lifecycle_stage(document_type)
    notice_direction = _clean_notice_direction(notice_direction)
    notice_document_role = _clean_notice_document_role(notice_document_role)
    if document_type == "notice":
        notice_direction = notice_direction or "received"
        notice_document_role = notice_document_role or "notice"
    notice_parent_attachment_id = _validated_notice_parent_attachment_id(
        session,
        matter_id=matter.id,
        parent_attachment_id=notice_parent_attachment_id,
        document_role=notice_document_role,
    )
    # §6.3: refuse obviously-wrong uploads before they touch disk.
    # Checks extension whitelist, content-type coherence, and magic
    # bytes; leaves the stream cursor at 0 on success.
    from caseops_api.services.file_security import effective_max_upload_bytes, verify_upload

    verify_upload(
        filename=filename,
        content_type=content_type,
        stream=stream,
        max_bytes=effective_max_upload_bytes(),
    )
    attachment = MatterAttachment(
        id=str(uuid4()),
        matter_id=matter.id,
        uploaded_by_membership_id=upload_actor_id,
        native_local_processing_only=native_session_id is not None,
        original_filename=sanitize_filename(filename),
        storage_key="pending",
        content_type=content_type,
        size_bytes=0,
        sha256_hex="0" * 64,
        document_type=document_type,
        lifecycle_stage=lifecycle_stage,
        document_date=document_date,
        notice_source=_clean_attachment_text(notice_source),
        notice_subject=_clean_attachment_text(notice_subject),
        notice_received_on=notice_received_on,
        notice_response=_clean_attachment_text(notice_response),
        notice_direction=notice_direction,
        notice_type=_clean_attachment_text(notice_type),
        notice_mode=_clean_attachment_text(notice_mode),
        notice_authority=_clean_attachment_text(notice_authority),
        notice_received_from=_clean_attachment_text(notice_received_from),
        notice_summary=_clean_attachment_text(notice_summary),
        notice_remarks=_clean_attachment_text(notice_remarks),
        notice_status=_clean_attachment_text(notice_status),
        notice_department=_clean_attachment_text(notice_department),
        notice_internal_spoc=_clean_attachment_text(notice_internal_spoc),
        notice_internal_remarks=_clean_attachment_text(notice_internal_remarks),
        notice_amount_minor=notice_amount_minor,
        notice_dispute_amount_minor=notice_dispute_amount_minor,
        notice_recovered_amount_minor=notice_recovered_amount_minor,
        notice_currency=_clean_notice_currency(notice_currency),
        notice_reply_due_on=notice_reply_due_on,
        notice_reply_required=bool(notice_reply_required),
        notice_reply_sent=bool(notice_reply_sent),
        notice_reply_sent_on=notice_reply_sent_on,
        notice_sent_on=notice_sent_on,
        notice_counsel_engaged=_clean_attachment_text(notice_counsel_engaged),
        notice_parent_attachment_id=notice_parent_attachment_id,
        notice_document_role=notice_document_role or "notice",
        notice_reminder_offsets_json=list(NOTICE_REMINDER_OFFSETS),
        sequence_index=sequence_index,
        linked_court_order_id=linked_court_order_id,
        hearing_id=hearing_id,
    )
    # The attachment remains transient until final admission; no database row
    # or transaction is needed by either the scanner or object-store transport.
    session.rollback()
    stored_key: str | None = None
    commit_attempted = False

    def discard_unpublished_object() -> None:
        if stored_key is not None:
            try:
                delete_stored_document(stored_key)
            except Exception:
                logger.exception("Could not remove unpublished attachment %s", attachment.id)

    def preflight_storage_quota(size_bytes: int) -> None:
        try:
            assert_storage_quota_allows_upload(
                session,
                company_id=upload_company_id,
                matter_id=audit_matter_id,
                incoming_size_bytes=size_bytes,
            )
        finally:
            # This early check is advisory. Final admission serializes quota
            # again after I/O, so parallel uploads cannot oversubscribe it.
            session.rollback()

    try:
        from caseops_api.services.virus_scan import reject_if_infected

        stored = persist_matter_attachment(
            company_id=upload_company_id,
            matter_id=audit_matter_id,
            attachment_id=attachment.id,
            filename=filename,
            stream=stream,
            before_store=preflight_storage_quota,
            validate_temp_file=lambda path: reject_if_infected(
                path,
                filename=filename,
            ),
        )
        stored_key = stored.storage_key
        # Quota owns Company before actor, lifecycle parent and child locks.
        # Nothing has been inserted, so incoming bytes are counted exactly once.
        assert_storage_quota_allows_upload(
            session,
            company_id=upload_company_id,
            matter_id=audit_matter_id,
            incoming_size_bytes=stored.size_bytes,
        )
        lock_compliance_participants(
            session, company_id=upload_company_id, matter_id=audit_matter_id,
            actor_membership_id=context.membership.id, context=context,
            required_capability=MATTER_MUTATION_CAPABILITIES["create_matter_attachment"],
            expected_lifecycle_version=upload_lifecycle_version,
            include_order_notifications=linked_court_order_id is not None,
        )
        _lock_matter_mutation_actor(
            session,
            context=context,
            required_capability=MATTER_MUTATION_CAPABILITIES["create_matter_attachment"],
        )
        if native_session_id is not None:
            require_for_locked_native_write(session, context=context)
        context = get_session_context(
            session, context.membership.id, token_issued_at=context.token_issued_at,
        )
        context.native_session_id = native_session_id
        # A primary notice takes the Matter exclusively so concurrent identical
        # uploads serialize through the duplicate check below.
        matter = _get_matter_model(
            session, context=context, matter_id=audit_matter_id,
            lock_for_share=not primary_notice, lock_for_update=primary_notice,
            load_locked_children=False,
        )
        _assert_matter_not_disposed(matter, operation="upload an attachment")
        if matter.lifecycle_version != upload_lifecycle_version:
            raise HTTPException(
                status_code=409, detail="Matter lifecycle changed during upload.",
            )
        attachment.linked_court_order_id = _validated_attachment_court_order_id(
            session, matter_id=matter.id, court_order_id=linked_court_order_id,
        )
        attachment.hearing_id = _validated_attachment_hearing_id(
            session, matter_id=matter.id, hearing_id=hearing_id,
        )
        attachment.notice_parent_attachment_id = _validated_notice_parent_attachment_id(
            session, matter_id=matter.id, parent_attachment_id=notice_parent_attachment_id,
            document_role=notice_document_role,
        )
        attachment.storage_key = stored.storage_key
        attachment.size_bytes = stored.size_bytes
        attachment.sha256_hex = stored.sha256_hex
        overridden_notice_id = None if not primary_notice else _assert_notice_not_duplicate(
            session,
            context=context,
            matter_id=matter.id,
            attachment=attachment,
            allow_duplicate=allow_duplicate,
        )
        session.add(attachment)
        session.flush()
        if overridden_notice_id is not None:
            record_from_context(
                session,
                context,
                action="matter_attachment.notice_duplicate_override",
                target_type="matter_attachment",
                target_id=attachment.id,
                matter_id=matter.id,
                metadata={
                    "matter_code": matter.matter_code,
                    "existing_notice_id": overridden_notice_id,
                    "notice_direction": attachment.notice_direction,
                    "notice_subject": attachment.notice_subject,
                    "filename": attachment.original_filename,
                },
            )
        job = enqueue_processing_job(
            session,
            company_id=context.company.id,
            requested_by_membership_id=context.membership.id,
            target_type=DocumentProcessingTargetType.MATTER_ATTACHMENT,
            attachment_id=attachment.id,
            action=DocumentProcessingAction.INITIAL_INDEX,
            no_paid_providers=attachment.native_local_processing_only,
        )
        session.add(attachment)
        _append_activity(
            session,
            matter_id=matter.id,
            actor_membership_id=context.membership.id,
            event_type="attachment_added",
            title="Document uploaded",
            detail=(
                f"{attachment.original_filename} uploaded to the matter workspace "
                "and queued for processing."
            ),
        )
        if linked_court_order_id:
            from caseops_api.services.notification_rules import (
                create_new_order_uploaded_notifications,
            )

            create_new_order_uploaded_notifications(
                session,
                context=context,
                matter=matter,
                attachment_id=attachment.id,
                linked_court_order_id=linked_court_order_id,
            )
        if attachment.document_type == "notice":
            if (
                attachment.notice_document_role == "reply"
                and attachment.notice_parent_attachment_id
            ):
                parent = session.scalar(
                    select(MatterAttachment).where(
                        MatterAttachment.id == attachment.notice_parent_attachment_id,
                        MatterAttachment.matter_id == matter.id,
                    )
                )
                if parent is not None:
                    parent.notice_reply_sent = True
                    parent.notice_reply_sent_on = (
                        attachment.notice_reply_sent_on
                        or attachment.document_date
                        or company_today(context.company)
                    )
                    _sync_notice_reply_deadline(
                        session,
                        context=context,
                        matter=matter,
                        attachment=parent,
                    )
                    session.add(parent)
            else:
                _sync_notice_reply_deadline(
                    session,
                    context=context,
                    matter=matter,
                    attachment=attachment,
                )
        if linked_court_order_id or document_type == "order_judgment":
            try:
                from caseops_api.services.compliance_extraction import (
                    ComplianceParticipantFenceError,
                    run_compliance_extraction_for_attachment,
                )

                run_compliance_extraction_for_attachment(
                    session,
                    matter=matter,
                    attachment=attachment,
                    trigger="attachment_processed",
                    actor_membership_id=context.membership.id,
                    context=context,
                )
            except ComplianceParticipantFenceError:
                raise
            except Exception as exc:  # noqa: BLE001
                logger.warning(
                    "compliance extraction pending run failed for attachment_id=%s: %s",
                    attachment.id,
                    exc,
                )
        commit_attempted = True
        session.commit()
    except StorageQuotaExceeded as exc:
        session.rollback()
        discard_unpublished_object()
        record_storage_quota_blocked_upload(
            session,
            context=context,
            matter_id=audit_matter_id,
            error=exc,
        )
        raise exc.to_http_exception() from exc
    except Exception:
        session.rollback()
        # A lost commit acknowledgement can leave a durable attachment. Never
        # remove its bytes merely because the request cannot report success.
        if not commit_attempted:
            discard_unpublished_object()
        else:
            logger.warning("Attachment upload commit outcome is uncertain: %s", attachment.id)
        raise

    refreshed_attachment = session.scalar(
        select(MatterAttachment)
        .options(
            joinedload(MatterAttachment.uploaded_by_membership).joinedload(CompanyMembership.user)
        )
        .where(MatterAttachment.id == attachment.id)
    )
    assert refreshed_attachment is not None
    latest_jobs = load_latest_processing_jobs(
        session,
        company_id=context.company.id,
        target_type=DocumentProcessingTargetType.MATTER_ATTACHMENT,
        attachment_ids=[refreshed_attachment.id],
    )
    return (
        _attachment_record(
            refreshed_attachment,
            latest_job=latest_jobs.get(refreshed_attachment.id),
        ),
        job.id,
    )


def update_matter_attachment_metadata(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    attachment_id: str,
    payload: MatterAttachmentMetadataUpdateRequest,
) -> MatterAttachmentRecord:
    from caseops_api.services.compliance_participants import lock_compliance_participants

    lock_compliance_participants(
        session, company_id=context.company.id, matter_id=matter_id,
        actor_membership_id=context.membership.id, context=context,
        required_capability=MATTER_MUTATION_CAPABILITIES["update_matter_attachment_metadata"],
    )
    _lock_matter_mutation_actor(
        session,
        context=context,
        required_capability=MATTER_MUTATION_CAPABILITIES["update_matter_attachment_metadata"],
    )
    matter = _get_matter_model(
        session,
        context=context,
        matter_id=matter_id,
        lock_for_update=True,
        load_locked_children=False,
    )
    _assert_matter_not_disposed(matter, operation="update attachment metadata")
    attachment = session.scalar(
        select(MatterAttachment)
        .options(
            joinedload(MatterAttachment.uploaded_by_membership).joinedload(CompanyMembership.user),
            joinedload(MatterAttachment.linked_court_order),
            lazyload(MatterAttachment.chunks),
        )
        .where(
            MatterAttachment.id == attachment_id,
            MatterAttachment.matter_id == matter.id,
        )
        .execution_options(populate_existing=True)
    )
    if attachment is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Attachment not found.")

    before = _attachment_metadata_snapshot(attachment)
    notice_before = (
        _attachment_notice_state(attachment)
        if _is_primary_notice_attachment(attachment)
        else None
    )
    duplicate_key_before = (
        attachment_notice_duplicate_key(attachment) if notice_before is not None else None
    )
    updates = payload.model_dump(exclude_unset=True)
    allow_duplicate = bool(updates.pop("allow_duplicate", False))
    if "document_type" in updates:
        attachment.document_type = updates["document_type"]
        if "lifecycle_stage" not in updates:
            attachment.lifecycle_stage = _default_lifecycle_stage(attachment.document_type)
    if "lifecycle_stage" in updates:
        attachment.lifecycle_stage = updates["lifecycle_stage"]
    if "document_date" in updates:
        attachment.document_date = updates["document_date"]
    if "notice_source" in updates:
        attachment.notice_source = _clean_attachment_text(updates["notice_source"])
    if "notice_subject" in updates:
        attachment.notice_subject = _clean_attachment_text(updates["notice_subject"])
    if "notice_received_on" in updates:
        attachment.notice_received_on = updates["notice_received_on"]
    if "notice_response" in updates:
        attachment.notice_response = _clean_attachment_text(updates["notice_response"])
    for field_name in NOTICE_TEXT_FIELDS:
        if field_name in updates:
            setattr(attachment, field_name, _clean_attachment_text(updates[field_name]))
    if "notice_direction" in updates:
        attachment.notice_direction = updates["notice_direction"]
    if "notice_amount_minor" in updates:
        attachment.notice_amount_minor = updates["notice_amount_minor"]
    if "notice_dispute_amount_minor" in updates:
        attachment.notice_dispute_amount_minor = updates["notice_dispute_amount_minor"]
    if "notice_recovered_amount_minor" in updates:
        attachment.notice_recovered_amount_minor = updates["notice_recovered_amount_minor"]
    if "notice_currency" in updates:
        attachment.notice_currency = _clean_notice_currency(updates["notice_currency"])
    if "notice_reply_due_on" in updates:
        attachment.notice_reply_due_on = updates["notice_reply_due_on"]
    if "notice_reply_required" in updates:
        attachment.notice_reply_required = bool(updates["notice_reply_required"])
    if "notice_reply_sent" in updates:
        attachment.notice_reply_sent = bool(updates["notice_reply_sent"])
    if "notice_reply_sent_on" in updates:
        attachment.notice_reply_sent_on = updates["notice_reply_sent_on"]
    if "notice_sent_on" in updates:
        attachment.notice_sent_on = updates["notice_sent_on"]
    next_document_role = updates.get("notice_document_role", attachment.notice_document_role)
    if "notice_parent_attachment_id" in updates:
        attachment.notice_parent_attachment_id = _validated_notice_parent_attachment_id(
            session,
            matter_id=matter.id,
            parent_attachment_id=updates["notice_parent_attachment_id"],
            current_attachment_id=attachment.id,
            document_role=next_document_role,
        )
    if "notice_document_role" in updates:
        attachment.notice_document_role = updates["notice_document_role"] or "notice"
        if attachment.notice_document_role in {"reply", "supporting"}:
            attachment.notice_parent_attachment_id = _validated_notice_parent_attachment_id(
                session,
                matter_id=matter.id,
                parent_attachment_id=attachment.notice_parent_attachment_id,
                current_attachment_id=attachment.id,
                document_role=attachment.notice_document_role,
            )
    if "notice_reply_deadline_id" in updates:
        if updates["notice_reply_deadline_id"] is None:
            attachment.notice_reply_deadline_id = None
        else:
            deadline_id = session.scalar(
                select(MatterDeadline.id).where(
                    MatterDeadline.id == updates["notice_reply_deadline_id"],
                    MatterDeadline.matter_id == matter.id,
                )
            )
            if deadline_id is None:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Reply deadline was not found on this matter.",
                )
            attachment.notice_reply_deadline_id = deadline_id
    if "notice_reminder_offsets" in updates:
        attachment.notice_reminder_offsets_json = _notice_reminder_offsets(
            updates["notice_reminder_offsets"]
        )
    if "sequence_index" in updates:
        attachment.sequence_index = _validated_sequence_index(updates["sequence_index"])
    if "linked_court_order_id" in updates:
        attachment.linked_court_order_id = _validated_attachment_court_order_id(
            session,
            matter_id=matter.id,
            court_order_id=updates["linked_court_order_id"],
        )
    if "hearing_id" in updates:
        attachment.hearing_id = _validated_attachment_hearing_id(
            session,
            matter_id=matter.id,
            hearing_id=updates["hearing_id"],
        )

    if _is_primary_notice_attachment(attachment):
        # The same rules as upload, judged on the merged record. Only a
        # violation this edit introduces is refused, so a legacy notice that
        # predates the rules can still be marked replied or annotated.
        introduced = new_notice_violations(notice_before, _attachment_notice_state(attachment))
        if introduced:
            session.rollback()
            raise_notice_violations(introduced, field_prefix="notice_")
        # The upload duplicate rule, judged only when this edit changes the
        # compared details or makes the document a primary notice. The Matter
        # is already locked for update, as on upload. A document that becomes
        # a notice is also checked for identical bytes; an existing notice's
        # bytes do not change here, so a legacy same-file pair is left alone.
        overridden_notice_id = None
        if (
            notice_before is None
            or attachment_notice_duplicate_key(attachment) != duplicate_key_before
        ):
            try:
                overridden_notice_id = _assert_notice_not_duplicate(
                    session,
                    context=context,
                    matter_id=matter.id,
                    attachment=attachment,
                    allow_duplicate=allow_duplicate,
                    check_same_file=notice_before is None,
                )
            except HTTPException:
                session.rollback()
                raise
        if overridden_notice_id is not None:
            record_from_context(
                session,
                context,
                action="matter_attachment.notice_duplicate_override",
                target_type="matter_attachment",
                target_id=attachment.id,
                matter_id=matter.id,
                metadata={
                    "matter_code": matter.matter_code,
                    "existing_notice_id": overridden_notice_id,
                    "notice_direction": attachment.notice_direction,
                    "notice_subject": attachment.notice_subject,
                    "filename": attachment.original_filename,
                    "operation": "metadata_update",
                },
            )

    if attachment.document_type == "notice":
        _sync_notice_reply_deadline(
            session,
            context=context,
            matter=matter,
            attachment=attachment,
        )

    after = _attachment_metadata_snapshot(attachment)
    if before != after:
        session.add(attachment)
        _append_activity(
            session,
            matter_id=matter.id,
            actor_membership_id=context.membership.id,
            event_type="attachment_metadata_updated",
            title="Document metadata updated",
            detail=attachment.original_filename,
        )
        record_from_context(
            session,
            context,
            action="matter_attachment.metadata.updated",
            target_type="matter_attachment",
            target_id=attachment.id,
            matter_id=matter.id,
            metadata={
                "before": before,
                "after": after,
                "matter_code": matter.matter_code,
                "filename": attachment.original_filename,
            },
        )
        if attachment.linked_court_order_id or attachment.document_type == "order_judgment":
            try:
                from caseops_api.services.compliance_extraction import (
                    ComplianceParticipantFenceError,
                    run_compliance_extraction_for_attachment,
                )

                run_compliance_extraction_for_attachment(
                    session,
                    matter=matter,
                    attachment=attachment,
                    trigger="manual_retry",
                    actor_membership_id=context.membership.id,
                    context=context,
                )
            except ComplianceParticipantFenceError:
                raise
            except Exception as exc:  # noqa: BLE001
                logger.warning(
                    "compliance extraction failed for attachment_id=%s: %s",
                    attachment.id,
                    exc,
                )
    session.commit()
    session.refresh(attachment)
    return _attachment_record_map(
        session,
        [attachment],
        company_id=context.company.id,
    )[0]


def request_matter_attachment_processing(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    attachment_id: str,
    action: str,
) -> tuple[MatterAttachmentRecord, str]:
    _lock_matter_mutation_actor(
        session,
        context=context,
        required_capability=MATTER_MUTATION_CAPABILITIES["request_matter_attachment_processing"],
    )

    matter = _get_matter_model(
        session,
        context=context,
        matter_id=matter_id,
        lock_for_update=True,
        load_locked_children=False,
    )
    _assert_matter_not_disposed(matter, operation="queue attachment processing")

    attachment = _get_matter_attachment_model(
        session,
        context=context,
        matter_id=matter_id,
        attachment_id=attachment_id,
    )
    job = enqueue_processing_job(
        session,
        company_id=context.company.id,
        requested_by_membership_id=context.membership.id,
        target_type=DocumentProcessingTargetType.MATTER_ATTACHMENT,
        attachment_id=attachment.id,
        action=action,
        no_paid_providers=attachment.native_local_processing_only,
    )
    session.add(attachment)
    _append_activity(
        session,
        matter_id=attachment.matter_id,
        actor_membership_id=context.membership.id,
        event_type=(
            "attachment_retry_requested"
            if action == DocumentProcessingAction.RETRY
            else "attachment_reindex_requested"
        ),
        title=(
            "Attachment retry requested"
            if action == DocumentProcessingAction.RETRY
            else "Attachment reindex requested"
        ),
        detail=f"{attachment.original_filename} queued for {action.replace('_', ' ')}.",
    )
    session.commit()
    refreshed_attachment = _get_matter_attachment_model(
        session,
        context=context,
        matter_id=matter_id,
        attachment_id=attachment.id,
    )
    latest_jobs = load_latest_processing_jobs(
        session,
        company_id=context.company.id,
        target_type=DocumentProcessingTargetType.MATTER_ATTACHMENT,
        attachment_ids=[refreshed_attachment.id],
    )
    return (
        _attachment_record(
            refreshed_attachment,
            latest_job=latest_jobs.get(refreshed_attachment.id),
        ),
        job.id,
    )


def get_matter_attachment_download(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    attachment_id: str,
) -> tuple[MatterAttachment, str]:
    # Resolve the matter through the canonical visibility gate first. Tenant
    # scope alone is insufficient for restricted, team-scoped, or ethically
    # walled matters; denied callers must receive the same opaque 404.
    matter = _get_matter_model(
        session,
        context=context,
        matter_id=matter_id,
        load_locked_children=False,
    )
    attachment = session.scalar(
        select(MatterAttachment)
        .options(
            joinedload(MatterAttachment.uploaded_by_membership).joinedload(CompanyMembership.user)
        )
        .where(
            MatterAttachment.id == attachment_id,
            MatterAttachment.matter_id == matter.id,
        )
    )
    if not attachment:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Attachment not found.")

    storage_path = resolve_storage_path(attachment.storage_key)
    if not storage_path.exists():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Attachment file is no longer available.",
        )
    return attachment, str(storage_path)


def _validate_docx_preview_archive(path: str) -> None:
    """Keep rich browser rendering inside a bounded, inert OOXML subset."""
    with zipfile.ZipFile(path) as archive:
        parts = archive.infolist()
        if len(parts) > 2_000:
            raise ValueError("too many DOCX parts")
        total_size = 0
        seen: set[str] = set()
        for part in parts:
            name = part.filename
            folded = name.casefold()
            segments = folded.split("/")
            if (
                name.startswith("/")
                or "\\" in name
                or any(segment in {"", ".", ".."} for segment in segments[:-1])
                or folded in seen
                or part.flag_bits & 1
                or any(
                    segment in {"activex", "embeddings", "webextensions"}
                    for segment in segments
                )
                or folded.endswith((".bin", ".svg", ".html", ".htm", ".js"))
            ):
                raise ValueError("unsafe DOCX part")
            seen.add(folded)
            total_size += part.file_size
            if (
                part.file_size > 32 * 1024 * 1024
                or total_size > 64 * 1024 * 1024
                or part.file_size > max(part.compress_size, 1) * 200
            ):
                raise ValueError("DOCX expands beyond preview limits")
            if not folded.endswith((".xml", ".rels")):
                continue
            content = archive.read(part)
            if b"<!doctype" in content.lower() or b"<!entity" in content.lower():
                raise ValueError("DOCX XML entities are not previewable")
            try:
                root = DefusedET.fromstring(
                    content,
                    forbid_dtd=True,
                    forbid_entities=True,
                    forbid_external=True,
                )
            except DefusedXmlException as exc:
                raise ValueError("DOCX XML entities are not previewable") from exc
            if folded.endswith(".rels"):
                for relation in root:
                    if relation.attrib.get("TargetMode", "").casefold() == "external":
                        raise ValueError("external DOCX resources are not previewable")
        if "[content_types].xml" not in seen or "word/document.xml" not in seen:
            raise ValueError("missing DOCX document parts")


def get_matter_attachment_preview(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    attachment_id: str,
) -> MatterAttachmentPreviewResponse:
    """Return a bounded, authenticated DOCX preview for the document viewer.

    Reuse the download authorization gate and validate the OOXML package before
    the browser receives it for isolated rich rendering. The text fields remain
    for older clients and are not a substitute for the original document bytes.
    """
    attachment, _storage_path = get_matter_attachment_download(
        session,
        context=context,
        matter_id=matter_id,
        attachment_id=attachment_id,
    )
    filename = attachment.original_filename or "attachment.docx"
    if not filename.lower().endswith(".docx"):
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail="Only DOCX files support inline preview.",
        )
    path = resolve_storage_path(attachment.storage_key)
    if path.stat().st_size > 32 * 1024 * 1024:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="This document is too large for inline preview; download it instead.",
        )
    try:
        from docx import Document

        _validate_docx_preview_archive(str(path))
        document = Document(io.BytesIO(path.read_bytes()))
    except Exception as exc:  # noqa: BLE001
        logger.warning("DOCX preview failed for attachment_id=%s: %s", attachment.id, exc)
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="This DOCX could not be rendered for preview; download it instead.",
        ) from exc

    paragraphs: list[str] = []
    total_chars = 0
    for paragraph in document.paragraphs:
        text_value = " ".join(paragraph.text.split())
        if not text_value:
            continue
        remaining = 500_000 - total_chars
        if remaining <= 0:
            break
        text_value = text_value[:remaining]
        paragraphs.append(text_value)
        total_chars += len(text_value)
        if len(paragraphs) >= 5_000:
            break

    table_rows: list[list[str]] = []
    for table in document.tables:
        for row in table.rows:
            if total_chars >= 500_000:
                break
            cells: list[str] = []
            for cell in row.cells[:100]:
                remaining = 500_000 - total_chars
                if remaining <= 0:
                    break
                cell_text = " ".join(cell.text.split())[: min(10_000, remaining)]
                cells.append(cell_text)
                total_chars += len(cell_text)
            if cells:
                table_rows.append(cells)
            if len(table_rows) >= 5_000:
                break
        if len(table_rows) >= 5_000 or total_chars >= 500_000:
            break

    canonical_docx_mime = (
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    )
    normalized_type = (attachment.content_type or "").split(";", 1)[0].strip().lower()
    return MatterAttachmentPreviewResponse(
        attachment_id=attachment.id,
        filename=filename,
        content_type=canonical_docx_mime
        if normalized_type in ("", "application/octet-stream", "application/zip")
        else (attachment.content_type or canonical_docx_mime),
        paragraphs=paragraphs,
        table_rows=table_rows,
    )


def get_matter_attachment_bulk_download(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    attachment_ids: list[str],
) -> tuple[bytes, str, int]:
    matter = _get_matter_model(
        session,
        context=context,
        matter_id=matter_id,
        load_locked_children=False,
    )
    ordered_ids = list(dict.fromkeys([attachment_id.strip() for attachment_id in attachment_ids]))
    ordered_ids = [attachment_id for attachment_id in ordered_ids if attachment_id]
    if not ordered_ids:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Select at least one attachment to download.",
        )
    if len(ordered_ids) > 50:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Bulk download supports up to 50 attachments at a time.",
        )

    attachments = list(
        session.scalars(
            select(MatterAttachment).where(
                MatterAttachment.matter_id == matter.id,
                MatterAttachment.id.in_(ordered_ids),
            )
        )
    )
    by_id = {attachment.id: attachment for attachment in attachments}
    if len(by_id) != len(ordered_ids):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="One or more selected attachments were not found on this matter.",
        )

    archive = io.BytesIO()
    used_names: dict[str, int] = {}
    with zipfile.ZipFile(archive, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
        for index, attachment_id in enumerate(ordered_ids, start=1):
            attachment = by_id[attachment_id]
            storage_path = resolve_storage_path(attachment.storage_key)
            if not storage_path.exists():
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="One or more selected attachment files are no longer available.",
                )
            base_name = sanitize_filename(attachment.original_filename or "document")
            name_count = used_names.get(base_name, 0)
            used_names[base_name] = name_count + 1
            if name_count:
                stem, dot, suffix = base_name.rpartition(".")
                duplicate_suffix = str(name_count + 1)
                if dot:
                    base_name = f"{stem}-{duplicate_suffix}{dot}{suffix}"
                else:
                    base_name = f"{base_name}-{duplicate_suffix}"
            zf.write(storage_path, arcname=f"{index:02d}-{base_name}")

    archive_name = sanitize_filename(f"{matter.matter_code or matter.id}-documents.zip")
    return archive.getvalue(), archive_name, len(ordered_ids)


def create_time_entry(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    payload: TimeEntryCreateRequest,
) -> TimeEntryRecord:
    _lock_matter_mutation_actor(
        session,
        context=context,
        required_capability=MATTER_MUTATION_CAPABILITIES["create_time_entry"],
    )
    matter = _get_matter_model(
        session,
        context=context,
        matter_id=matter_id,
        lock_for_update=True,
        load_locked_children=False,
    )
    _assert_matter_not_disposed(matter, operation="log time")
    rate_currency = payload.rate_currency.strip().upper()
    rate_amount_minor = payload.rate_amount_minor
    billing_rate_id: str | None = None
    rate_source: str | None = "manual" if rate_amount_minor is not None else None
    if rate_amount_minor is None and payload.billable:
        resolved_rate = resolve_time_entry_rate(
            session,
            matter=matter,
            membership_id=context.membership.id,
            role=str(context.membership.role),
            work_date=payload.work_date,
            requested_currency=rate_currency,
        )
        rate_amount_minor = resolved_rate.rate_amount_minor
        rate_currency = resolved_rate.currency
        billing_rate_id = resolved_rate.rate_id
        rate_source = resolved_rate.source
    total_amount_minor = _calculate_time_entry_total(
        duration_minutes=payload.duration_minutes,
        rate_amount_minor=rate_amount_minor,
        billable=payload.billable,
    )
    time_entry = MatterTimeEntry(
        matter_id=matter.id,
        author_membership_id=context.membership.id,
        work_date=payload.work_date,
        description=payload.description.strip(),
        duration_minutes=payload.duration_minutes,
        billable=payload.billable,
        rate_currency=rate_currency,
        rate_amount_minor=rate_amount_minor,
        billing_rate_id=billing_rate_id,
        rate_source=rate_source,
        total_amount_minor=total_amount_minor,
    )
    session.add(time_entry)
    session.flush()
    _append_activity(
        session,
        matter_id=matter.id,
        actor_membership_id=context.membership.id,
        event_type="time_entry_added",
        title="Time entry logged",
        detail=f"{payload.duration_minutes} minutes recorded for billing.",
    )
    session.commit()
    refreshed_time_entry = session.scalar(
        select(MatterTimeEntry)
        .options(
            joinedload(MatterTimeEntry.author_membership).joinedload(CompanyMembership.user),
            selectinload(MatterTimeEntry.invoice_line_item),
        )
        .where(MatterTimeEntry.id == time_entry.id)
    )
    assert refreshed_time_entry is not None
    return _time_entry_record(refreshed_time_entry)


def create_matter_invoice(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    payload: InvoiceCreateRequest,
) -> InvoiceRecord:
    _lock_matter_mutation_actor(
        session,
        context=context,
        required_capability=MATTER_MUTATION_CAPABILITIES["create_matter_invoice"],
    )

    matter = _get_matter_model(
        session,
        context=context,
        matter_id=matter_id,
        lock_for_update=True,
        load_locked_children=False,
    )
    _assert_matter_not_disposed(matter, operation="create an invoice")
    billing_profile = None
    if matter.billing_profile_id:
        billing_profile = session.scalar(
            select(MatterBillingProfile).where(
                MatterBillingProfile.id == matter.billing_profile_id,
                MatterBillingProfile.company_id == context.company.id,
            )
        )
    if billing_profile is None:
        billing_profile = session.scalar(
            select(MatterBillingProfile)
            .where(
                MatterBillingProfile.company_id == context.company.id,
                MatterBillingProfile.is_default.is_(True),
            )
            .order_by(MatterBillingProfile.updated_at.desc())
            .limit(1)
        )
    if payload.invoice_number:
        invoice_number = payload.invoice_number.strip()
    else:
        # EH-SGR-04: allocating from the sequence is a read-modify-write, so the
        # profile row is re-read under a lock before it is advanced. Without this
        # two concurrent creations read the same value and the second insert
        # violates uq_company_invoice_number as an uncaught IntegrityError.
        if billing_profile is not None:
            billing_profile = session.scalar(
                invoice_number_sequence_query(billing_profile.id, context.company.id)
            )
        existing_count = 0
        if billing_profile is None:
            # No profile: the fallback used to return a constant, so a tenant
            # could auto-number exactly one invoice ever. Advance it with the
            # tenant's own invoice count instead.
            existing_count = (
                session.scalar(
                    select(func.count())
                    .select_from(MatterInvoice)
                    .where(MatterInvoice.company_id == context.company.id)
                )
                or 0
            )
        invoice_number = next_invoice_number(billing_profile, existing_count=existing_count)
        if billing_profile is None:
            # EH-SGR-04: the profile-less fallback numbers from the tenant's
            # invoice COUNT, which can collide when historical numbering has
            # gaps - two invoices numbered 0002 and 0003 give a count of 2 and
            # would re-propose 0003. Advance past anything already taken rather
            # than 409 the user out of an auto-numbered invoice.
            while session.scalar(
                select(MatterInvoice.id).where(
                    MatterInvoice.company_id == context.company.id,
                    MatterInvoice.invoice_number == invoice_number,
                )
            ):
                existing_count += 1
                invoice_number = next_invoice_number(None, existing_count=existing_count)
    existing_invoice = session.scalar(
        select(MatterInvoice).where(
            MatterInvoice.company_id == context.company.id,
            MatterInvoice.invoice_number == invoice_number,
        )
    )
    if existing_invoice:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An invoice with this number already exists for the current company.",
        )

    selected_time_entries: list[MatterTimeEntry] = []
    if payload.include_uninvoiced_time_entries:
        selected_time_entries = list(
            session.scalars(
                select(MatterTimeEntry)
                .options(selectinload(MatterTimeEntry.invoice_line_item))
                .where(MatterTimeEntry.matter_id == matter.id)
                .order_by(MatterTimeEntry.work_date.asc(), MatterTimeEntry.created_at.asc())
            )
        )
        selected_time_entries = [
            time_entry
            for time_entry in selected_time_entries
            if time_entry.billable and time_entry.invoice_line_item is None
        ]

    if not selected_time_entries and not payload.manual_items:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                "Add billable uninvoiced time entries or manual items before creating an invoice."
            ),
        )

    invoice = MatterInvoice(
        company_id=context.company.id,
        matter_id=matter.id,
        issued_by_membership_id=context.membership.id,
        billing_profile_id=billing_profile.id if billing_profile else None,
        invoice_number=invoice_number,
        client_name=(payload.client_name.strip() if payload.client_name else matter.client_name),
        client_billing_name=(
            payload.client_billing_name.strip()
            if payload.client_billing_name
            else (payload.client_name.strip() if payload.client_name else matter.client_name)
        ),
        client_billing_address=payload.client_billing_address,
        client_gstin=payload.client_gstin,
        place_of_supply=(
            payload.place_of_supply
            or (billing_profile.default_place_of_supply if billing_profile else None)
        ),
        sac_hsn=payload.sac_hsn or (billing_profile.default_sac_hsn if billing_profile else None),
        firm_legal_name=billing_profile.firm_legal_name if billing_profile else None,
        firm_address=billing_profile.firm_address if billing_profile else None,
        firm_gstin=billing_profile.firm_gstin if billing_profile else None,
        firm_pan=billing_profile.firm_pan if billing_profile else None,
        status=payload.status,
        currency=billing_profile.currency if billing_profile else "INR",
        issued_on=payload.issued_on,
        due_on=payload.due_on or default_invoice_due_on(billing_profile, payload.issued_on),
        notes=(
            payload.notes.strip()
            if payload.notes
            else (billing_profile.notes_template if billing_profile else None)
        ),
        tds_deducted_minor=payload.tds_deducted_minor,
        payment_adjustment_minor=payload.payment_adjustment_minor,
    )
    session.add(invoice)
    session.flush()

    subtotal_amount_minor = 0
    for time_entry in selected_time_entries:
        line_item = MatterInvoiceLineItem(
            invoice_id=invoice.id,
            time_entry_id=time_entry.id,
            description=time_entry.description,
            category="time",
            sac_hsn=invoice.sac_hsn,
            duration_minutes=time_entry.duration_minutes,
            unit_rate_amount_minor=time_entry.rate_amount_minor,
            line_total_amount_minor=time_entry.total_amount_minor,
        )
        subtotal_amount_minor += time_entry.total_amount_minor
        session.add(line_item)

    for manual_item in payload.manual_items:
        line_item = MatterInvoiceLineItem(
            invoice_id=invoice.id,
            description=manual_item.description.strip(),
            category=manual_item.category,
            sac_hsn=manual_item.sac_hsn or invoice.sac_hsn,
            duration_minutes=None,
            unit_rate_amount_minor=None,
            line_total_amount_minor=manual_item.amount_minor,
        )
        subtotal_amount_minor += manual_item.amount_minor
        session.add(line_item)

    if billing_profile is None and payload.tax_amount_minor:
        taxable_value_minor = subtotal_amount_minor
        tax_amount_minor = payload.tax_amount_minor
        total_amount_minor = subtotal_amount_minor + tax_amount_minor
        balance_due_minor = (
            total_amount_minor - payload.tds_deducted_minor - payload.payment_adjustment_minor
        )
        cgst_amount_minor = 0
        sgst_amount_minor = 0
        igst_amount_minor = tax_amount_minor
    else:
        tax = calculate_invoice_tax(
            profile=billing_profile,
            taxable_value_minor=subtotal_amount_minor,
            client_gstin=invoice.client_gstin,
            amount_received_minor=0,
            tds_deducted_minor=payload.tds_deducted_minor,
            payment_adjustment_minor=payload.payment_adjustment_minor,
            # EH-SGR-01: place of supply is what the IGST Act keys the tax head
            # on, so it has to reach the engine rather than only the PDF.
            #
            # The payload value, not `invoice.place_of_supply`. The stored field
            # is back-filled from `billing_profile.default_place_of_supply` when
            # the user leaves it blank, and the resolver ranks an explicit place
            # of supply ABOVE the client's GSTIN. Passing the stored value would
            # therefore let the firm's own default outrank the recipient's GSTIN
            # and charge CGST+SGST on an inter-state supply. The resolver already
            # considers the profile default at its own (lower) precedence, so the
            # blank case still resolves identically.
            place_of_supply=payload.place_of_supply,
        )
        taxable_value_minor = tax.taxable_value_minor
        tax_amount_minor = tax.tax_amount_minor
        total_amount_minor = tax.total_amount_minor
        balance_due_minor = tax.balance_due_minor
        cgst_amount_minor = tax.cgst_amount_minor
        sgst_amount_minor = tax.sgst_amount_minor
        igst_amount_minor = tax.igst_amount_minor
    invoice.subtotal_amount_minor = subtotal_amount_minor
    invoice.taxable_value_minor = taxable_value_minor
    invoice.cgst_amount_minor = cgst_amount_minor
    invoice.sgst_amount_minor = sgst_amount_minor
    invoice.igst_amount_minor = igst_amount_minor
    invoice.tax_amount_minor = tax_amount_minor
    invoice.total_amount_minor = total_amount_minor
    invoice.amount_received_minor = 0
    invoice.balance_due_minor = balance_due_minor
    session.add(invoice)
    _append_activity(
        session,
        matter_id=matter.id,
        actor_membership_id=context.membership.id,
        event_type="invoice_created",
        title="Invoice created",
        detail=(
            f"{invoice.invoice_number} created with total {invoice.total_amount_minor} minor units."
        ),
    )
    record_from_context(
        session,
        context,
        action="matter_invoice.created",
        target_type="matter_invoice",
        target_id=invoice.id,
        matter_id=matter.id,
        metadata={
            "invoice_number": invoice.invoice_number,
            "billing_profile_id": invoice.billing_profile_id,
            "taxable_value_minor": invoice.taxable_value_minor,
            "cgst_amount_minor": invoice.cgst_amount_minor,
            "sgst_amount_minor": invoice.sgst_amount_minor,
            "igst_amount_minor": invoice.igst_amount_minor,
            "tds_deducted_minor": invoice.tds_deducted_minor,
            "payment_adjustment_minor": invoice.payment_adjustment_minor,
            "line_count": len(selected_time_entries) + len(payload.manual_items),
        },
    )
    if invoice.status == InvoiceStatus.ISSUED:
        from caseops_api.services.invoice_notifications import (
            queue_invoice_client_notifications,
        )

        session.flush()
        queue_invoice_client_notifications(
            session,
            matter=matter,
            invoice=invoice,
            event_type="invoice_issued",
            actor_membership_id=context.membership.id,
            context=context,
        )
    session.commit()
    refreshed_invoice = session.scalar(
        select(MatterInvoice)
        .options(
            joinedload(MatterInvoice.issued_by_membership).joinedload(CompanyMembership.user),
            selectinload(MatterInvoice.line_items),
        )
        .where(MatterInvoice.id == invoice.id)
    )
    assert refreshed_invoice is not None
    return _invoice_record(refreshed_invoice)


def get_matter_invoice_pdf(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    invoice_id: str,
) -> tuple[bytes, str, str]:
    from caseops_api.services.capabilities import membership_has_capability

    # BUG-016: the billing page offers the PDF to every holder of
    # invoices:issue (owner, admin and partner by default), the same predicate
    # as the route dependency; an owner/admin-only check here refused partners.
    if not membership_has_capability(session, context.membership, "invoices:issue"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Downloading an invoice PDF needs permission to create invoices.",
        )
    matter = _get_matter_model(
        session,
        context=context,
        matter_id=matter_id,
        load_locked_children=False,
    )
    invoice = session.scalar(
        select(MatterInvoice)
        .options(
            joinedload(MatterInvoice.matter),
            selectinload(MatterInvoice.line_items),
        )
        .where(
            MatterInvoice.id == invoice_id,
            MatterInvoice.matter_id == matter.id,
            MatterInvoice.company_id == context.company.id,
        )
    )
    if invoice is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Invoice not found.")
    return render_invoice_pdf(session, context=context, invoice=invoice)


def _locked_matter_invoice(
    session: Session,
    *,
    context: SessionContext,
    matter: Matter,
    invoice_id: str,
) -> MatterInvoice:
    invoice = session.scalar(
        select(MatterInvoice)
        .options(selectinload(MatterInvoice.line_items))
        .where(
            MatterInvoice.id == invoice_id,
            MatterInvoice.matter_id == matter.id,
            MatterInvoice.company_id == context.company.id,
        )
        .with_for_update()
    )
    if invoice is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Invoice not found.")
    return invoice


def _refreshed_invoice_record(session: Session, invoice_id: str) -> InvoiceRecord:
    refreshed = session.scalar(
        select(MatterInvoice)
        .options(
            joinedload(MatterInvoice.issued_by_membership).joinedload(CompanyMembership.user),
            selectinload(MatterInvoice.line_items),
        )
        .where(MatterInvoice.id == invoice_id)
    )
    assert refreshed is not None
    return _invoice_record(refreshed)


def issue_matter_invoice_draft(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    invoice_id: str,
) -> InvoiceRecord:
    """Issue a draft matter invoice.

    BUG-016: the New invoice dialog creates drafts and a draft PDF is not
    payable, but the only draft-to-issued path was a payment link, which a firm
    without payment collection cannot create. Issuing is final here: the
    invoice can no longer be voided in CaseOps and its PDF prints as the
    firm's invoice.
    """
    _lock_matter_mutation_actor(
        session,
        context=context,
        required_capability=MATTER_MUTATION_CAPABILITIES["issue_matter_invoice_draft"],
    )
    matter = _get_matter_model(
        session,
        context=context,
        matter_id=matter_id,
        lock_for_update=True,
        load_locked_children=False,
    )
    _assert_matter_not_disposed(matter, operation="issue an invoice")
    invoice = _locked_matter_invoice(
        session, context=context, matter=matter, invoice_id=invoice_id
    )
    if invoice.status != InvoiceStatus.DRAFT:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Only a draft invoice can be issued.",
        )
    invoice.status = InvoiceStatus.ISSUED
    _append_activity(
        session,
        matter_id=matter.id,
        actor_membership_id=context.membership.id,
        event_type="invoice_issued",
        title="Invoice issued",
        detail=(
            f"{invoice.invoice_number} issued with total {invoice.total_amount_minor} minor units."
        ),
    )
    record_from_context(
        session,
        context,
        action="matter_invoice.issued",
        target_type="matter_invoice",
        target_id=invoice.id,
        matter_id=matter.id,
        metadata={
            "invoice_number": invoice.invoice_number,
            "previous_status": InvoiceStatus.DRAFT.value,
            "total_amount_minor": invoice.total_amount_minor,
            "balance_due_minor": invoice.balance_due_minor,
        },
    )
    from caseops_api.services.invoice_notifications import (
        queue_invoice_client_notifications,
    )

    session.flush()
    queue_invoice_client_notifications(
        session,
        matter=matter,
        invoice=invoice,
        event_type="invoice_issued",
        actor_membership_id=context.membership.id,
        context=context,
    )
    session.commit()
    return _refreshed_invoice_record(session, invoice.id)


def get_matter_invoice_notifications(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    invoice_id: str,
) -> list[dict[str, object]]:
    """Return automated client billing email notification history for one invoice."""
    from caseops_api.services.invoice_notifications import (
        list_invoice_client_notifications,
    )

    matter = _get_matter_model(
        session,
        context=context,
        matter_id=matter_id,
        load_locked_children=False,
    )
    invoice = session.scalar(
        select(MatterInvoice).where(
            MatterInvoice.id == invoice_id,
            MatterInvoice.matter_id == matter.id,
            MatterInvoice.company_id == context.company.id,
        )
    )
    if invoice is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Invoice not found.")
    return list_invoice_client_notifications(
        session,
        company_id=context.company.id,
        matter_id=matter.id,
        invoice_id=invoice.id,
    )


def void_matter_invoice_draft(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    invoice_id: str,
) -> InvoiceRecord:
    """Void a draft matter invoice and release its time entries.

    BUG-016: a draft created by mistake had no way out of the matter's billing
    list. Only a draft with no recorded payment can be voided here; an issued
    invoice is a tax document and needs a credit note instead. A void invoice
    has nothing to collect, so its balance is zeroed and every balance sum
    (billing KPIs, matter brief, outside-counsel totals) drops it.
    """
    _lock_matter_mutation_actor(
        session,
        context=context,
        required_capability=MATTER_MUTATION_CAPABILITIES["void_matter_invoice_draft"],
    )
    matter = _get_matter_model(
        session,
        context=context,
        matter_id=matter_id,
        lock_for_update=True,
        load_locked_children=False,
    )
    invoice = _locked_matter_invoice(
        session, context=context, matter=matter, invoice_id=invoice_id
    )
    if invoice.status != InvoiceStatus.DRAFT or invoice.amount_received_minor > 0:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "Only a draft invoice with no recorded payment can be voided. "
                "An issued invoice needs a credit note."
            ),
        )
    released = 0
    for line in invoice.line_items:
        if line.time_entry_id is not None:
            line.time_entry_id = None
            released += 1
    previous_balance_minor = invoice.balance_due_minor
    invoice.status = InvoiceStatus.VOID
    invoice.balance_due_minor = 0
    # ENH-001: a QR code on any copy printed before the void now says so.
    revoked_verifications = revoke_verifications(
        session,
        company_id=invoice.company_id,
        source_type=SOURCE_MATTER_INVOICE,
        source_id=invoice.id,
        reason="The invoice was voided.",
    )
    _append_activity(
        session,
        matter_id=matter.id,
        actor_membership_id=context.membership.id,
        event_type="invoice_voided",
        title="Draft invoice voided",
        detail=f"{invoice.invoice_number} voided; {released} time entries released.",
    )
    record_from_context(
        session,
        context,
        action="matter_invoice.voided",
        target_type="matter_invoice",
        target_id=invoice.id,
        matter_id=matter.id,
        metadata={
            "invoice_number": invoice.invoice_number,
            "previous_status": InvoiceStatus.DRAFT.value,
            "previous_balance_due_minor": previous_balance_minor,
            "released_time_entries": released,
            "revoked_verifications": revoked_verifications,
        },
    )
    session.commit()
    return _refreshed_invoice_record(session, invoice.id)
