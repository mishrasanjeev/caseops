"""Phase C-3 (2026-04-24, MOD-TS-016) — outside-counsel portal service.

Sister to ``portal_matters`` (the C-2 client portal). This module
serves the OC half of the portal:

- list assigned matters (grant role='outside_counsel')
- view a single assigned matter
- upload work product (virus-scanned, OC-isolated)
- list work product (cross-counsel-isolated by default)
- submit invoice (lands status='needs_review', never auto-approved)
- list invoices (cross-counsel-isolated by default)
- submit time entry (firm reviews, attaches to invoice line items
  later; never auto-billed)
- list time entries (cross-counsel-isolated by default)

Why a separate service from ``portal_matters``: keeping the two
role surfaces in different modules makes the role gate explicit at
the import site. ``services/portal_matters._assert_grant`` accepts a
``role`` param but the C-2 routes only ever pass ``role='client'``;
this module always passes ``role='outside_counsel'`` so the wrong
caller cannot accidentally reach the wrong service.

Cross-counsel isolation: every list endpoint here applies
``_apply_oc_visibility_filter`` which restricts the query to rows
submitted by the calling portal user UNLESS
``Matter.oc_cross_visibility_enabled`` is True. Internal users (firm
side) reach these tables through the existing matters/billing
services and are unaffected.

Invoices land in ``InvoiceStatus.NEEDS_REVIEW`` — a new value on the
StrEnum that a firm-side reviewer must explicitly transition to
ISSUED before any payment side-effects fire.
"""

from __future__ import annotations

import logging
from datetime import UTC, datetime
from datetime import date as date_cls
from typing import BinaryIO
from uuid import uuid4

from fastapi import HTTPException, status
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from caseops_api.db.models import (
    AuditActorType,
    AuditResult,
    Company,
    CompanyMembership,
    InAppNotification,
    InAppNotificationStatus,
    InvoiceStatus,
    Matter,
    MatterActivity,
    MatterAttachment,
    MatterInvoice,
    MatterInvoiceLineItem,
    MatterOutsideCounselAssignment,
    MatterPortalGrant,
    MatterTimeEntry,
    OutsideCounselTask,
    PortalUser,
)
from caseops_api.services.audit import record_audit
from caseops_api.services.document_storage import (
    delete_stored_document,
    persist_matter_attachment,
    sanitize_filename,
)
from caseops_api.services.file_security import verify_upload
from caseops_api.services.matter_billing import linked_outside_counsel
from caseops_api.services.matter_operational_guard import require_operational_matter
from caseops_api.services.matter_write_fence import (
    lock_matter_private_authority,
    require_read_only_upload_session,
)
from caseops_api.services.storage_governance import (
    StorageQuotaExceeded,
    assert_storage_quota_allows_upload,
)
from caseops_api.services.virus_scan import reject_if_infected

logger = logging.getLogger(__name__)


class PortalOcPermissionDenied(HTTPException):
    def __init__(self, permission: str) -> None:
        super().__init__(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                f"This outside-counsel grant does not include {permission}. "
                "Ask the firm to update the matter grant."
            ),
        )


def _grant_allows(grant: MatterPortalGrant, permission: str) -> bool:
    if grant.scope_json is None:
        return True
    return bool(grant.scope_json.get(permission, True))


def _require_grant_permission(grant: MatterPortalGrant, permission: str) -> None:
    if not _grant_allows(grant, permission):
        raise PortalOcPermissionDenied(permission)


def _assert_oc_grant(
    session: Session, *, portal_user: PortalUser, matter_id: str
) -> tuple[Matter, MatterPortalGrant]:
    """Strict outside-counsel grant assertion. Same 404-on-miss shape
    as the client gate so a probe cannot distinguish a missing matter
    from a wrong-role grant from an expired/revoked grant or foreign tenant."""
    if not portal_user.is_active:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Matter not found.",
        )
    now = datetime.now(UTC)
    grant = session.scalars(
        select(MatterPortalGrant).where(
            MatterPortalGrant.portal_user_id == portal_user.id,
            MatterPortalGrant.matter_id == matter_id,
            MatterPortalGrant.role == "outside_counsel",
            MatterPortalGrant.revoked_at.is_(None),
            or_(
                MatterPortalGrant.expires_at.is_(None),
                MatterPortalGrant.expires_at > now,
            ),
        )
    ).first()
    if grant is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Matter not found.",
        )
    matter = session.get(Matter, matter_id)
    if matter is None or matter.company_id != portal_user.company_id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Matter not found.",
        )
    return matter, grant


def list_oc_assigned_matters(
    session: Session, *, portal_user: PortalUser
) -> list[tuple[MatterPortalGrant, Matter]]:
    if not portal_user.is_active:
        return []
    now = datetime.now(UTC)
    rows = session.execute(
        select(MatterPortalGrant, Matter)
        .join(Matter, Matter.id == MatterPortalGrant.matter_id)
        .where(
            MatterPortalGrant.portal_user_id == portal_user.id,
            MatterPortalGrant.role == "outside_counsel",
            MatterPortalGrant.revoked_at.is_(None),
            or_(
                MatterPortalGrant.expires_at.is_(None),
                MatterPortalGrant.expires_at > now,
            ),
            Matter.company_id == portal_user.company_id,
        )
        .order_by(MatterPortalGrant.granted_at.desc())
    ).all()
    return [(g, m) for g, m in rows]


def get_oc_assigned_matter(
    session: Session, *, portal_user: PortalUser, matter_id: str
) -> Matter:
    matter, _grant = _assert_oc_grant(
        session, portal_user=portal_user, matter_id=matter_id,
    )
    return matter


# ---------- work product (file upload) ----------


def _upload_utc(value: datetime | None) -> datetime | None:
    return value.replace(tzinfo=UTC) if value is not None and value.tzinfo is None else value


def _admit_oc_upload(
    session: Session,
    *,
    company_id: str,
    portal_user_id: str,
    matter_id: str,
    session_cutoff: datetime | None,
) -> tuple[PortalUser, Matter]:
    with session.no_autoflush:
        lock_matter_private_authority(session, company_id=company_id)
        company = session.get(Company, company_id)
        if company is None or not company.is_active:
            raise HTTPException(status_code=403, detail="The workspace is no longer active.")
        # Grant administration locks its grant before invalidating PortalUser.
        grant = session.scalar(
            select(MatterPortalGrant)
            .where(
                MatterPortalGrant.company_id == company_id,
                MatterPortalGrant.portal_user_id == portal_user_id,
                MatterPortalGrant.matter_id == matter_id,
                MatterPortalGrant.role == "outside_counsel",
                MatterPortalGrant.revoked_at.is_(None),
            )
            .with_for_update(of=MatterPortalGrant, key_share=True)
            .execution_options(populate_existing=True)
        )
        if grant is None:
            raise HTTPException(status_code=404, detail="Matter not found.")
        user = session.scalar(
            select(PortalUser)
            .where(
                PortalUser.id == portal_user_id,
                PortalUser.company_id == company_id,
            )
            # Ordinary invoice/time writers hold Matter before their PortalUser
            # FK. Keep revocation exclusive without blocking that KEY SHARE.
            .with_for_update(of=PortalUser, key_share=True)
            .execution_options(populate_existing=True)
        )
        if user is None or not user.is_active:
            raise HTTPException(status_code=401, detail="Portal user is no longer active.")
        # The route authenticated this request against the captured cutoff.
        # Reject any subsequent invalidation without inventing a token timestamp.
        if _upload_utc(user.sessions_valid_after) != _upload_utc(session_cutoff):
            raise HTTPException(
                status_code=401, detail="Portal session was revoked. Sign in again."
            )
        if user.role != "outside_counsel":
            raise HTTPException(status_code=404, detail="Matter not found.")
        _require_grant_permission(grant, "can_upload")
        matter, _ = _assert_oc_grant(session, portal_user=user, matter_id=matter_id)
        matter = require_operational_matter(
            session,
            matter=matter,
            operation="upload outside-counsel work product",
        )
        if grant.expires_at is not None and _upload_utc(grant.expires_at) <= datetime.now(UTC):
            raise HTTPException(status_code=404, detail="Matter not found.")
    return user, matter


def _require_read_only_upload_session(session: Session) -> None:
    """Do not release a caller's pending, flushed or Core-written transaction."""
    require_read_only_upload_session(
        session,
        detail="Outside-counsel upload requires a read-only session before its I/O boundary.",
    )


def upload_oc_work_product(
    session: Session,
    *,
    portal_user: PortalUser,
    matter_id: str,
    filename: str,
    content_type: str | None,
    stream: BinaryIO,
    request_ip: str | None = None,
) -> MatterAttachment:
    """Persist an OC upload as a MatterAttachment with
    submitted_by_portal_user_id set. Same magic-byte + virus-scan
    pipeline as the internal upload path. Quarantines the file on
    infection.
    """
    _require_read_only_upload_session(session)
    company_id, portal_user_id, session_cutoff = (
        portal_user.company_id,
        portal_user.id,
        portal_user.sessions_valid_after,
    )
    portal_user, matter = _admit_oc_upload(
        session,
        company_id=company_id,
        portal_user_id=portal_user_id,
        matter_id=matter_id,
        session_cutoff=session_cutoff,
    )
    verify_upload(filename=filename, content_type=content_type, stream=stream)
    audit_matter_id = matter.id
    lifecycle_version = matter.lifecycle_version

    attachment = MatterAttachment(
        id=str(uuid4()),
        matter_id=audit_matter_id,
        uploaded_by_membership_id=None,
        submitted_by_portal_user_id=portal_user_id,
        document_type="outside_counsel_submission",
        oc_submitted_at=datetime.now(UTC),
        original_filename=sanitize_filename(filename),
        storage_key="pending",
        content_type=content_type,
        size_bytes=0,
        sha256_hex="0" * 64,
    )
    session.rollback()
    stored_key: str | None = None
    commit_attempted = False

    def discard_staged() -> None:
        if stored_key is not None:
            try:
                delete_stored_document(stored_key)
            except Exception:
                logger.exception("Could not remove unpublished OC attachment %s", attachment.id)

    def preflight_quota(size_bytes: int) -> None:
        try:
            assert_storage_quota_allows_upload(
                session,
                company_id=company_id,
                matter_id=audit_matter_id,
                incoming_size_bytes=size_bytes,
            )
        finally:
            session.rollback()

    try:
        stored = persist_matter_attachment(
            company_id=company_id,
            matter_id=audit_matter_id,
            attachment_id=attachment.id,
            filename=filename,
            stream=stream,
            before_store=preflight_quota,
            validate_temp_file=lambda path: reject_if_infected(
                path,
                filename=filename,
            ),
        )
        stored_key = stored.storage_key
        assert_storage_quota_allows_upload(
            session,
            company_id=company_id,
            matter_id=audit_matter_id,
            incoming_size_bytes=stored.size_bytes,
        )
        portal_user, matter = _admit_oc_upload(
            session,
            company_id=company_id,
            portal_user_id=portal_user_id,
            matter_id=audit_matter_id,
            session_cutoff=session_cutoff,
        )
        if matter.lifecycle_version != lifecycle_version:
            raise HTTPException(status_code=409, detail="Matter lifecycle changed during upload.")
        attachment.storage_key = stored.storage_key
        attachment.size_bytes = stored.size_bytes
        attachment.sha256_hex = stored.sha256_hex
        session.add(attachment)
        session.flush()
        record_audit(
            session,
            company_id=portal_user.company_id,
            actor_type=AuditActorType.SYSTEM,
            actor_label=f"portal:{portal_user.email}",
            target_type="matter_attachment",
            target_id=attachment.id,
            matter_id=matter.id,
            action="portal_oc.upload_work_product",
            result=AuditResult.SUCCESS,
            metadata={
                "portal_user_id": portal_user.id,
                "filename": attachment.original_filename,
            },
            ip=request_ip,
            commit=False,
        )
        commit_attempted = True
        session.commit()
    except StorageQuotaExceeded as exc:
        session.rollback()
        discard_staged()
        record_audit(
            session,
            company_id=portal_user.company_id,
            actor_type=AuditActorType.SYSTEM,
            actor_label=f"portal:{portal_user.email}",
            target_type="matter",
            target_id=audit_matter_id,
            matter_id=audit_matter_id,
            action="storage_quota.upload_blocked",
            result=AuditResult.DENIED,
            metadata={
                **exc.audit_metadata(),
                "actor_surface": "outside_counsel_portal",
            },
            ip=request_ip,
            commit=True,
        )
        raise exc.to_http_exception() from exc
    except Exception:
        session.rollback()
        if not commit_attempted:
            discard_staged()
        raise

    return attachment


def list_oc_work_product(
    session: Session, *, portal_user: PortalUser, matter_id: str
) -> list[MatterAttachment]:
    matter, _grant = _assert_oc_grant(
        session, portal_user=portal_user, matter_id=matter_id,
    )
    stmt = (
        select(MatterAttachment)
        .where(
            MatterAttachment.matter_id == matter.id,
            MatterAttachment.submitted_by_portal_user_id.is_not(None),
        )
        .order_by(MatterAttachment.created_at.desc())
    )
    if not matter.oc_cross_visibility_enabled:
        # Cross-counsel iso: only THIS portal user's uploads.
        stmt = stmt.where(
            MatterAttachment.submitted_by_portal_user_id == portal_user.id
        )
    return list(session.scalars(stmt).all())


# ---------- invoices ----------


def _notify_billing_reviewers_of_oc_invoice(
    session: Session,
    *,
    company_id: str,
    matter: Matter,
    invoice: MatterInvoice,
    portal_user: PortalUser,
) -> None:
    recipient_ids: set[str] = set()
    if matter.responsible_lawyer_membership_id:
        recipient_ids.add(matter.responsible_lawyer_membership_id)
    admin_ids = list(
        session.scalars(
            select(CompanyMembership.id).where(
                CompanyMembership.company_id == company_id,
                CompanyMembership.is_active.is_(True),
                CompanyMembership.role.in_(("owner", "admin")),
            )
        )
    )
    recipient_ids.update(admin_ids)
    action_path = f"/app/matters/{matter.id}/outside-counsel"
    title = f"Outside counsel invoice submitted: {invoice.invoice_number}"
    body = (
        f"{portal_user.full_name} submitted invoice {invoice.invoice_number} "
        f"on {matter.matter_code} ({matter.title}) for firm review."
    )
    created_recipient_ids: list[str] = []
    for membership_id in sorted(recipient_ids):
        existing = session.scalar(
            select(InAppNotification.id).where(
                InAppNotification.recipient_membership_id == membership_id,
                InAppNotification.event_type == "oc_invoice_submitted",
                InAppNotification.source_type == "matter_invoice",
                InAppNotification.source_id == invoice.id,
            )
        )
        if existing is not None:
            continue
        session.add(
            InAppNotification(
                company_id=company_id,
                recipient_membership_id=membership_id,
                event_type="oc_invoice_submitted",
                source_type="matter_invoice",
                source_id=invoice.id,
                matter_id=matter.id,
                title=title,
                body=body,
                status=InAppNotificationStatus.UNREAD,
                metadata_json={
                    "invoice_id": invoice.id,
                    "invoice_number": invoice.invoice_number,
                    "portal_user_id": portal_user.id,
                    "action_path": action_path,
                },
            )
        )
        created_recipient_ids.append(membership_id)
    if created_recipient_ids:
        from sqlalchemy.orm import selectinload

        from caseops_api.db.models import Company, NotificationDeliveryChannel
        from caseops_api.services.alert_dispatcher import enabled_tenant_channels
        from caseops_api.services.notification_delivery import (
            enqueue_notification_delivery_intent,
        )
        from caseops_api.services.session_context import SessionContext

        if NotificationDeliveryChannel.EMAIL.value in enabled_tenant_channels(
            session, company_id=company_id
        ):
            company = session.get(Company, company_id)
            members = list(
                session.scalars(
                    select(CompanyMembership)
                    .options(selectinload(CompanyMembership.user))
                    .where(
                        CompanyMembership.company_id == company_id,
                        CompanyMembership.id.in_(created_recipient_ids),
                        CompanyMembership.is_active.is_(True),
                    )
                ).all()
            )
            active_members = [m for m in members if m.user is not None and m.user.is_active]
            if company is not None and active_members:
                trigger_ctx = SessionContext(
                    company=company,
                    membership=active_members[0],
                    user=active_members[0].user,
                )
                for member in active_members:
                    enqueue_notification_delivery_intent(
                        session,
                        context=trigger_ctx,
                        recipient_membership=member,
                        channel=NotificationDeliveryChannel.EMAIL.value,
                        event_type="oc_invoice_submitted",
                        source_type="matter_invoice",
                        source_id=invoice.id,
                        matter=matter,
                        title=title,
                        body=body,
                        action_path=action_path,
                        confidentiality_mode="minimal",
                    )


def submit_oc_invoice(
    session: Session,
    *,
    portal_user: PortalUser,
    matter_id: str,
    invoice_number: str,
    issued_on: date_cls,
    due_on: date_cls | None,
    currency: str,
    line_items: list[dict],
    notes: str | None = None,
    counsel_firm_name: str | None = None,
    counsel_address: str | None = None,
    counsel_gstin: str | None = None,
    counsel_pan: str | None = None,
    linked_task_ids: list[str] | None = None,
    supersedes_invoice_id: str | None = None,
    request_ip: str | None = None,
) -> MatterInvoice:
    """Create a MatterInvoice + line items submitted by the OC.
    Lands in `status=NEEDS_REVIEW` so a firm-side user must approve
    before any billing side-effects (Pine Labs link, dispatch) fire.
    """
    matter, _grant = _assert_oc_grant(
        session, portal_user=portal_user, matter_id=matter_id,
    )
    _require_grant_permission(_grant, "can_invoice")
    matter = require_operational_matter(
        session,
        matter=matter,
        operation="submit an outside-counsel invoice",
    )
    cleaned_number = invoice_number.strip()
    if not cleaned_number:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="invoice_number is required.",
        )
    if not line_items:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="At least one line item is required.",
        )
    duplicate = session.scalar(
        select(MatterInvoice.id).where(
            MatterInvoice.company_id == portal_user.company_id,
            MatterInvoice.invoice_number == cleaned_number,
        )
    )
    if duplicate is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An invoice with this number already exists for this firm.",
        )

    validated_task_ids: list[str] | None = None
    if linked_task_ids:
        unique_task_ids = list(dict.fromkeys(t.strip() for t in linked_task_ids if t and t.strip()))
        if unique_task_ids:
            owned_tasks = set(
                session.scalars(
                    select(OutsideCounselTask.id).where(
                        OutsideCounselTask.company_id == portal_user.company_id,
                        OutsideCounselTask.matter_id == matter.id,
                        OutsideCounselTask.portal_user_id == portal_user.id,
                        OutsideCounselTask.id.in_(unique_task_ids),
                    )
                )
            )
            if len(owned_tasks) != len(unique_task_ids):
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail="One or more linked tasks are not assigned to you on this matter.",
                )
            validated_task_ids = unique_task_ids

    superseded_target: MatterInvoice | None = None
    if supersedes_invoice_id:
        superseded_target = session.scalar(
            select(MatterInvoice).where(
                MatterInvoice.id == supersedes_invoice_id,
                MatterInvoice.company_id == portal_user.company_id,
                MatterInvoice.matter_id == matter.id,
                MatterInvoice.submitted_by_portal_user_id == portal_user.id,
            )
        )
        if superseded_target is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Original invoice to revise was not found.",
            )
        if superseded_target.status not in {
            InvoiceStatus.REJECTED,
            InvoiceStatus.VOID,
            InvoiceStatus.NEEDS_REVIEW,
        } or superseded_target.amount_received_minor > 0:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Only rejected, void, or unapproved invoices can be revised.",
            )
        already_superseded = session.scalar(
            select(MatterInvoice.id).where(
                MatterInvoice.company_id == portal_user.company_id,
                MatterInvoice.supersedes_invoice_id == superseded_target.id,
            )
        )
        if already_superseded is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="This invoice has already been superseded by a newer revision.",
            )

    subtotal = 0
    for li in line_items:
        amount = int(li.get("amount_minor") or 0)
        if amount < 0:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Line-item amount must be non-negative.",
            )
        subtotal += amount

    # ENH-001: snapshot the supplier (the counsel) onto the invoice, as for a
    # firm invoice. The PDF printed only the portal user's personal name.
    counsel = linked_outside_counsel(
        session,
        company_id=portal_user.company_id,
        matter_id=matter.id,
        email=portal_user.email,
    )
    assignment = (
        session.scalar(
            select(MatterOutsideCounselAssignment).where(
                MatterOutsideCounselAssignment.company_id == portal_user.company_id,
                MatterOutsideCounselAssignment.matter_id == matter.id,
                MatterOutsideCounselAssignment.counsel_id == counsel.id,
            )
        )
        if counsel is not None
        else None
    )
    invoice = MatterInvoice(
        company_id=portal_user.company_id,
        matter_id=matter.id,
        issued_by_membership_id=None,
        submitted_by_portal_user_id=portal_user.id,
        outside_counsel_id=counsel.id if counsel is not None else None,
        outside_counsel_assignment_id=assignment.id if assignment is not None else None,
        supersedes_invoice_id=superseded_target.id if superseded_target is not None else None,
        linked_task_ids_json=validated_task_ids,
        invoice_number=cleaned_number,
        client_name=None,
        status=InvoiceStatus.NEEDS_REVIEW,
        currency=currency.strip().upper() or "INR",
        subtotal_amount_minor=subtotal,
        # BUG-016: no tax is computed on a submission, so the taxable value is
        # the subtotal; the default 0 made the PDF's totals disagree.
        taxable_value_minor=subtotal,
        tax_amount_minor=0,
        total_amount_minor=subtotal,
        amount_received_minor=0,
        balance_due_minor=subtotal,
        issued_on=issued_on,
        due_on=due_on,
        notes=notes,
        firm_legal_name=counsel_firm_name
        or (counsel.name if counsel is not None else portal_user.full_name),
        firm_address=counsel_address or (counsel.firm_city if counsel is not None else None),
        firm_gstin=counsel_gstin.upper() if counsel_gstin else None,
        firm_pan=counsel_pan.upper() if counsel_pan else None,
    )
    session.add(invoice)
    session.flush()
    if superseded_target is not None and superseded_target.status == InvoiceStatus.NEEDS_REVIEW:
        superseded_target.status = InvoiceStatus.VOID
        superseded_target.balance_due_minor = 0
        session.add(superseded_target)
    for li in line_items:
        amount = int(li.get("amount_minor") or 0)
        item = MatterInvoiceLineItem(
            invoice_id=invoice.id,
            description=str(li.get("description") or "").strip()[:500],
            duration_minutes=None,
            unit_rate_amount_minor=amount,
            line_total_amount_minor=amount,
        )
        session.add(item)
    session.add(
        MatterActivity(
            matter_id=matter.id,
            actor_membership_id=None,
            event_type="oc_invoice_submitted",
            title=f"Outside counsel invoice submitted: {invoice.invoice_number}",
            detail=(
                f"{portal_user.full_name} submitted invoice {invoice.invoice_number} "
                f"for {subtotal} {invoice.currency} minor units."
            ),
        )
    )
    _notify_billing_reviewers_of_oc_invoice(
        session,
        company_id=portal_user.company_id,
        matter=matter,
        invoice=invoice,
        portal_user=portal_user,
    )
    record_audit(
        session,
        company_id=portal_user.company_id,
        actor_type=AuditActorType.SYSTEM,
        actor_label=f"portal:{portal_user.email}",
        target_type="matter_invoice",
        target_id=invoice.id,
        matter_id=matter.id,
        action="portal_oc.submit_invoice",
        result=AuditResult.SUCCESS,
        metadata={
            "portal_user_id": portal_user.id,
            "invoice_number": invoice.invoice_number,
            "subtotal_amount_minor": subtotal,
            "linked_task_count": len(validated_task_ids or []),
            "supersedes_invoice_id": invoice.supersedes_invoice_id,
        },
        ip=request_ip,
        commit=False,
    )
    session.commit()
    return invoice


def list_oc_invoices(
    session: Session, *, portal_user: PortalUser, matter_id: str
) -> list[MatterInvoice]:
    matter, _grant = _assert_oc_grant(
        session, portal_user=portal_user, matter_id=matter_id,
    )
    stmt = (
        select(MatterInvoice)
        .where(
            MatterInvoice.matter_id == matter.id,
            MatterInvoice.submitted_by_portal_user_id.is_not(None),
        )
        .order_by(MatterInvoice.created_at.desc())
    )
    if not matter.oc_cross_visibility_enabled:
        stmt = stmt.where(
            MatterInvoice.submitted_by_portal_user_id == portal_user.id
        )
    return list(session.scalars(stmt).all())


# ---------- time entries ----------


def submit_oc_time_entry(
    session: Session,
    *,
    portal_user: PortalUser,
    matter_id: str,
    work_date: date_cls,
    description: str,
    duration_minutes: int,
    billable: bool,
    rate_currency: str,
    rate_amount_minor: int | None,
    request_ip: str | None = None,
) -> MatterTimeEntry:
    matter, _grant = _assert_oc_grant(
        session, portal_user=portal_user, matter_id=matter_id,
    )
    _require_grant_permission(_grant, "can_invoice")
    matter = require_operational_matter(
        session,
        matter=matter,
        operation="submit an outside-counsel time entry",
    )
    if duration_minutes <= 0:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="duration_minutes must be positive.",
        )
    if not description.strip():
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="description is required.",
        )
    total = (rate_amount_minor or 0) * duration_minutes // 60
    entry = MatterTimeEntry(
        matter_id=matter.id,
        author_membership_id=None,
        submitted_by_portal_user_id=portal_user.id,
        work_date=work_date,
        description=description.strip()[:500],
        duration_minutes=duration_minutes,
        billable=billable,
        rate_currency=rate_currency.strip().upper() or "INR",
        rate_amount_minor=rate_amount_minor,
        total_amount_minor=total,
    )
    session.add(entry)
    session.commit()
    record_audit(
        session,
        company_id=portal_user.company_id,
        actor_type=AuditActorType.SYSTEM,
        actor_label=f"portal:{portal_user.email}",
        target_type="matter_time_entry",
        target_id=entry.id,
        matter_id=matter.id,
        action="portal_oc.submit_time_entry",
        result=AuditResult.SUCCESS,
        metadata={
            "portal_user_id": portal_user.id,
            "duration_minutes": duration_minutes,
        },
        ip=request_ip,
        commit=True,
    )
    return entry


def list_oc_time_entries(
    session: Session, *, portal_user: PortalUser, matter_id: str
) -> list[MatterTimeEntry]:
    matter, _grant = _assert_oc_grant(
        session, portal_user=portal_user, matter_id=matter_id,
    )
    stmt = (
        select(MatterTimeEntry)
        .where(
            MatterTimeEntry.matter_id == matter.id,
            MatterTimeEntry.submitted_by_portal_user_id.is_not(None),
        )
        .order_by(MatterTimeEntry.work_date.desc(), MatterTimeEntry.created_at.desc())
    )
    if not matter.oc_cross_visibility_enabled:
        stmt = stmt.where(
            MatterTimeEntry.submitted_by_portal_user_id == portal_user.id
        )
    return list(session.scalars(stmt).all())


__all__ = [
    "get_oc_assigned_matter",
    "list_oc_assigned_matters",
    "list_oc_invoices",
    "list_oc_time_entries",
    "list_oc_work_product",
    "submit_oc_invoice",
    "submit_oc_time_entry",
    "upload_oc_work_product",
]
