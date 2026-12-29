"""Opt-in SMS and WhatsApp delivery for reminders and alerts.

Every phone send must pass, in order and again at dispatch time:

1. the global kill switch and full provider configuration
   (:func:`phone_providers.phone_channel_readiness`);
2. the workspace admin's enablement of that channel (tenant preferences);
3. a verified number for the recipient membership in this workspace;
4. a timestamped, un-withdrawn consent for that channel;
5. the automated-test/no-paid fence, a verified per-message cost and the
   tenant's provider monthly budget.

Message bodies are never composed here. Providers receive an approved
template id plus at most four short variables (Matter code, hearing date,
time and court), so privileged Matter content cannot leave the workspace.
"""

from __future__ import annotations

import hmac
import re
import secrets
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from hashlib import sha256
from uuid import uuid4

from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    AuditActorType,
    AuditResult,
    BillingSubscription,
    Company,
    CompanyMembership,
    MatterHearing,
    NotificationDeliveryEvent,
    NotificationDeliveryIntent,
    NotificationDeliveryStatus,
    NotificationPhoneContact,
    ProviderCostCategory,
    TenantNotificationPreference,
)
from caseops_api.schemas.phone_channels import (
    E164_PATTERN,
    MAX_PHONE_CONTACTS_PER_MEMBER,
    PHONE_CONSENT_TEXT_VERSION,
    PhoneChannelAdminRecord,
    PhoneChannelAdminResponse,
    PhoneChannelConsentRecord,
    PhoneConsentRequest,
    PhoneContactRecord,
    PhoneContactStatusResponse,
    PhoneSendResult,
    PhoneTemplateMessage,
    PhoneTestMessageRequest,
    PhoneTestMessageResponse,
    PhoneVerificationConfirmRequest,
    PhoneVerificationStartRequest,
)
from caseops_api.services.audit import record_audit, record_from_context
from caseops_api.services.display_dates import format_display_date
from caseops_api.services.durable_workflows import redact_identifier
from caseops_api.services.paid_provider_safety import (
    assert_paid_provider_call_allowed,
    paid_provider_block_reason,
)
from caseops_api.services.phone_providers import (
    PHONE_CHANNELS,
    PROVIDER_KEY_BY_CHANNEL,
    phone_channel_readiness,
    phone_transport_is_injected,
    send_phone_template,
    template_reference,
    whatsapp_verification_mode,
)
from caseops_api.services.provider_costs import verified_actual_cost_minor
from caseops_api.services.session_context import SessionContext
from caseops_api.services.tenant_time import DEFAULT_TENANT_TIMEZONE, tenant_today

VERIFICATION_CODE_TTL = timedelta(minutes=10)
VERIFICATION_RESEND_COOLDOWN = timedelta(seconds=60)
VERIFICATION_MAX_ATTEMPTS = 5
TEST_MESSAGE_COOLDOWN = timedelta(seconds=60)
TEST_MESSAGE_MAX_PER_HOUR = 10
# DLT registers each template variable with a 30-character ceiling.
TEMPLATE_VARIABLE_MAX_LENGTH = 30
_COST_CATEGORY = {"sms": ProviderCostCategory.SMS, "whatsapp": ProviderCostCategory.WHATSAPP}
_STOP_WORDS = frozenset({"stop", "stop all", "unsubscribe", "opt out", "optout", "cancel"})
_INBOUND_VERIFY_PATTERN = re.compile(
    r"^\s*(?:caseops\s+)?verify\s*[:#-]?\s*([0-9]{6})\s*$",
    re.IGNORECASE,
)
_INBOUND_RESET_PATTERN = re.compile(
    r"^\s*(?:caseops\s+)?reset\s*[:#-]?\s*([0-9]{6})\s*$",
    re.IGNORECASE,
)


def _now() -> datetime:
    return datetime.now(UTC)


def _as_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def normalize_phone_number(raw: str) -> str:
    """Return E.164 (``+<digits>``); a bare 10-digit Indian mobile gets +91."""

    cleaned = re.sub(r"[\s().-]", "", str(raw or ""))
    if cleaned.startswith("00"):
        cleaned = "+" + cleaned[2:]
    if re.fullmatch(r"[6-9][0-9]{9}", cleaned):
        cleaned = "+91" + cleaned
    if not re.fullmatch(E164_PATTERN, cleaned):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={
                "code": "phone_number_invalid",
                "message": "Enter a mobile number in international format, for example "
                "+91 98123 45678.",
            },
        )
    return cleaned


def mask_phone_number(phone: str | None) -> str | None:
    if not phone:
        return None
    return f"{phone[:3]} ••••• {phone[-4:]}"


def phone_fingerprint(phone: str | None) -> str | None:
    return redact_identifier(phone)


def _consent_fields(channel: str) -> tuple[str, str]:
    return f"{channel}_consent_at", f"{channel}_opted_out_at"


def consent_active(contact: NotificationPhoneContact | None, channel: str) -> bool:
    if contact is None or contact.verified_at is None:
        return False
    consent_field, opt_out_field = _consent_fields(channel)
    return getattr(contact, consent_field) is not None and getattr(contact, opt_out_field) is None


def tenant_phone_channel_enabled(session: Session, *, company_id: str, channel: str) -> bool:
    channels = session.scalar(
        select(TenantNotificationPreference.channels_json).where(
            TenantNotificationPreference.company_id == company_id
        )
    )
    return isinstance(channels, dict) and channels.get(channel) is True


def _contacts(
    session: Session, *, company_id: str, membership_id: str, lock: bool = False
) -> list[NotificationPhoneContact]:
    query = (
        select(NotificationPhoneContact)
        .where(
            NotificationPhoneContact.company_id == company_id,
            NotificationPhoneContact.membership_id == membership_id,
        )
        .order_by(
            NotificationPhoneContact.is_primary.desc(),
            NotificationPhoneContact.created_at.asc(),
            NotificationPhoneContact.id.asc(),
        )
    )
    if lock:
        query = query.with_for_update().execution_options(populate_existing=True)
    return list(session.scalars(query).all())


def _contact_by_id(
    session: Session,
    *,
    company_id: str,
    membership_id: str,
    contact_id: str,
    lock: bool = False,
) -> NotificationPhoneContact | None:
    query = select(NotificationPhoneContact).where(
        NotificationPhoneContact.id == contact_id,
        NotificationPhoneContact.company_id == company_id,
        NotificationPhoneContact.membership_id == membership_id,
    )
    if lock:
        query = query.with_for_update().execution_options(populate_existing=True)
    return session.scalar(query)


def _contact(
    session: Session, *, company_id: str, membership_id: str, lock: bool = False
) -> NotificationPhoneContact | None:
    contacts = _contacts(session, company_id=company_id, membership_id=membership_id, lock=lock)
    if not contacts:
        return None
    for row in contacts:
        if row.is_primary and row.verified_at is not None:
            return row
    for row in contacts:
        if row.verified_at is not None:
            return row
    return contacts[0]


def _clean_label(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = " ".join(str(value).split()).strip()
    return cleaned[:80] if cleaned else None


@dataclass(frozen=True, slots=True)
class PhoneAdmission:
    allowed: bool
    reason: str | None
    phone_number: str | None


def _contact_admission(
    session: Session,
    *,
    company_id: str,
    contact: NotificationPhoneContact | None,
    channel: str,
) -> PhoneAdmission:
    readiness = phone_channel_readiness(channel)
    if not readiness.ready:
        return PhoneAdmission(False, readiness.reason, None)
    if not tenant_phone_channel_enabled(session, company_id=company_id, channel=channel):
        return PhoneAdmission(False, "workspace_channel_disabled", None)
    if contact is None:
        return PhoneAdmission(False, "phone_not_registered", None)
    if contact.verified_at is None:
        return PhoneAdmission(False, "phone_not_verified", None)
    consent_field, opt_out_field = _consent_fields(channel)
    if getattr(contact, opt_out_field) is not None:
        return PhoneAdmission(False, "phone_opted_out", None)
    if getattr(contact, consent_field) is None:
        return PhoneAdmission(False, "phone_consent_missing", None)
    if channel == "sms" and not contact.phone_number.startswith("+91"):
        return PhoneAdmission(False, "sms_requires_indian_number", None)
    return PhoneAdmission(True, None, contact.phone_number)


def phone_admissions(
    session: Session,
    *,
    company_id: str,
    membership_id: str | None,
    channel: str,
) -> list[PhoneAdmission]:
    """Return every verified, consented number admitted for ``channel``."""

    readiness = phone_channel_readiness(channel)
    if not readiness.ready:
        return []
    if not tenant_phone_channel_enabled(session, company_id=company_id, channel=channel):
        return []
    if membership_id is None:
        return []
    contacts = _contacts(session, company_id=company_id, membership_id=membership_id)
    admitted: list[PhoneAdmission] = []
    for contact in contacts:
        result = _contact_admission(
            session, company_id=company_id, contact=contact, channel=channel
        )
        if result.allowed and result.phone_number is not None:
            admitted.append(result)
    return admitted


def phone_admission(
    session: Session,
    *,
    company_id: str,
    membership_id: str | None,
    channel: str,
) -> PhoneAdmission:
    """The single consent/configuration gate used at enqueue and at dispatch."""

    readiness = phone_channel_readiness(channel)
    if not readiness.ready:
        return PhoneAdmission(False, readiness.reason, None)
    if not tenant_phone_channel_enabled(session, company_id=company_id, channel=channel):
        return PhoneAdmission(False, "workspace_channel_disabled", None)
    if membership_id is None:
        return PhoneAdmission(False, "phone_requires_workspace_member", None)
    contacts = _contacts(session, company_id=company_id, membership_id=membership_id)
    if not contacts:
        return PhoneAdmission(False, "phone_not_registered", None)
    first_blocked: PhoneAdmission | None = None
    for contact in contacts:
        result = _contact_admission(
            session, company_id=company_id, contact=contact, channel=channel
        )
        if result.allowed:
            return result
        if first_blocked is None or (
            first_blocked.reason == "phone_not_verified" and result.reason != "phone_not_verified"
        ):
            first_blocked = result
    return first_blocked or PhoneAdmission(False, "phone_not_registered", None)


# ---------------------------------------------------------------- status reads


def _contact_channel_record(
    session: Session,
    *,
    company_id: str,
    contact: NotificationPhoneContact | None,
    channel: str,
) -> PhoneChannelConsentRecord:
    consent_field, opt_out_field = _consent_fields(channel)
    admission = _contact_admission(session, company_id=company_id, contact=contact, channel=channel)
    return PhoneChannelConsentRecord(
        channel=channel,  # type: ignore[arg-type]
        opted_in=consent_active(contact, channel),
        consent_at=getattr(contact, consent_field) if contact else None,
        opted_out_at=getattr(contact, opt_out_field) if contact else None,
        opt_out_source=contact.opt_out_source if contact else None,
        tenant_enabled=tenant_phone_channel_enabled(
            session, company_id=company_id, channel=channel
        ),
        provider_ready=phone_channel_readiness(channel).ready,
        deliverable=admission.allowed,
        blocked_reason=admission.reason,
    )


def _channel_record(
    session: Session,
    *,
    company_id: str,
    membership_id: str,
    contacts: list[NotificationPhoneContact],
    channel: str,
) -> PhoneChannelConsentRecord:
    consent_field, opt_out_field = _consent_fields(channel)
    admission = phone_admission(
        session, company_id=company_id, membership_id=membership_id, channel=channel
    )
    opted_contacts = [row for row in contacts if consent_active(row, channel)]
    representative = opted_contacts[0] if opted_contacts else (contacts[0] if contacts else None)
    return PhoneChannelConsentRecord(
        channel=channel,  # type: ignore[arg-type]
        opted_in=bool(opted_contacts),
        consent_at=getattr(representative, consent_field) if representative else None,
        opted_out_at=(
            None
            if opted_contacts
            else (getattr(representative, opt_out_field) if representative else None)
        ),
        opt_out_source=(
            None if opted_contacts else (representative.opt_out_source if representative else None)
        ),
        tenant_enabled=tenant_phone_channel_enabled(
            session, company_id=company_id, channel=channel
        ),
        provider_ready=phone_channel_readiness(channel).ready,
        deliverable=admission.allowed,
        blocked_reason=admission.reason,
    )


def _verification_metadata(
    contact: NotificationPhoneContact | None,
    *,
    inbound_code: str | None = None,
) -> tuple[bool, str | None, datetime | None, str | None, str | None, str | None]:
    expires_at = _as_utc(contact.verification_expires_at) if contact else None
    pending = bool(
        contact is not None
        and contact.verification_code_hash
        and expires_at is not None
        and expires_at > _now()
    )
    verification_mode: str | None = None
    verification_inbound_code: str | None = None
    verification_whatsapp_url: str | None = None
    verification_whatsapp_display_number: str | None = None
    if pending and contact is not None:
        if (
            contact.verification_channel == "whatsapp"
            and whatsapp_verification_mode() == "inbound_message"
        ):
            verification_mode = "inbound_whatsapp"
            business_phone = str(get_settings().whatsapp_business_phone_e164 or "").strip() or None
            verification_whatsapp_display_number = business_phone
            if inbound_code:
                verification_inbound_code = inbound_code
                digits = re.sub(r"\D", "", business_phone or "")
                if digits:
                    verification_whatsapp_url = (
                        f"https://wa.me/{digits}?text=VERIFY%20{inbound_code}"
                    )
        else:
            verification_mode = "outbound_code"
    return (
        pending,
        verification_mode,
        expires_at if pending else None,
        verification_inbound_code,
        verification_whatsapp_url,
        verification_whatsapp_display_number,
    )


def _contact_record(
    session: Session,
    *,
    company_id: str,
    contact: NotificationPhoneContact,
    inbound_code: str | None = None,
) -> PhoneContactRecord:
    (
        pending,
        verification_mode,
        expires_at,
        verification_inbound_code,
        verification_whatsapp_url,
        verification_whatsapp_display_number,
    ) = _verification_metadata(contact, inbound_code=inbound_code)
    return PhoneContactRecord(
        id=contact.id,
        label=contact.label,
        phone_masked=mask_phone_number(contact.phone_number) or "",
        is_primary=bool(contact.is_primary),
        verified=bool(contact.verified_at),
        verified_at=contact.verified_at,
        verification_pending=pending,
        verification_channel=(
            contact.verification_channel if pending else None  # type: ignore[arg-type]
        ),
        verification_mode=verification_mode,  # type: ignore[arg-type]
        verification_expires_at=expires_at,
        verification_inbound_code=verification_inbound_code,
        verification_whatsapp_url=verification_whatsapp_url,
        verification_whatsapp_display_number=verification_whatsapp_display_number,
        channels={
            channel: _contact_channel_record(
                session,
                company_id=company_id,
                contact=contact,
                channel=channel,
            )
            for channel in PHONE_CHANNELS
        },
    )


def phone_contact_status(
    session: Session,
    *,
    context: SessionContext,
    inbound_code: str | None = None,
    inbound_contact_id: str | None = None,
) -> PhoneContactStatusResponse:
    company_id, membership_id = context.company.id, context.membership.id
    contacts = _contacts(session, company_id=company_id, membership_id=membership_id)
    contact_records = [
        _contact_record(
            session,
            company_id=company_id,
            contact=row,
            inbound_code=(
                inbound_code
                if (inbound_contact_id is None and len(contacts) == 1)
                or row.id == inbound_contact_id
                else None
            ),
        )
        for row in contacts
    ]
    focused: NotificationPhoneContact | None = None
    if inbound_contact_id is not None:
        focused = next((row for row in contacts if row.id == inbound_contact_id), None)
    if focused is None:
        pending_rows = [
            row
            for row, rec in zip(contacts, contact_records, strict=False)
            if rec.verification_pending
        ]
        verified_rows = [row for row in contacts if row.verified_at is not None]
        if verified_rows:
            focused = next((row for row in verified_rows if row.is_primary), verified_rows[0])
        elif pending_rows:
            focused = pending_rows[-1]
        elif contacts:
            focused = contacts[0]
    pending_focus = next(
        (rec for rec in contact_records if rec.verification_pending),
        None,
    )
    if inbound_contact_id is not None:
        pending_focus = next(
            (
                rec
                for rec in contact_records
                if rec.id == inbound_contact_id and rec.verification_pending
            ),
            pending_focus,
        )
    any_verified = any(row.verified_at is not None for row in contacts)
    primary_verified = next((row for row in contacts if row.is_primary and row.verified_at), None)
    display_contact = primary_verified or focused
    return PhoneContactStatusResponse(
        phone_masked=mask_phone_number(display_contact.phone_number if display_contact else None),
        verified=any_verified,
        verified_at=(
            primary_verified.verified_at
            if primary_verified is not None
            else (focused.verified_at if focused is not None else None)
        ),
        verification_pending=bool(pending_focus),
        verification_channel=(pending_focus.verification_channel if pending_focus else None),
        verification_mode=(pending_focus.verification_mode if pending_focus else None),
        verification_expires_at=(pending_focus.verification_expires_at if pending_focus else None),
        verification_inbound_code=(
            pending_focus.verification_inbound_code if pending_focus else None
        ),
        verification_whatsapp_url=(
            pending_focus.verification_whatsapp_url if pending_focus else None
        ),
        verification_whatsapp_display_number=(
            pending_focus.verification_whatsapp_display_number if pending_focus else None
        ),
        channels={
            channel: _channel_record(
                session,
                company_id=company_id,
                membership_id=membership_id,
                contacts=contacts,
                channel=channel,
            )
            for channel in PHONE_CHANNELS
        },
        contacts=contact_records,
        max_contacts=MAX_PHONE_CONTACTS_PER_MEMBER,
    )


def phone_channel_admin_status(
    session: Session, *, context: SessionContext
) -> PhoneChannelAdminResponse:
    records: dict[str, PhoneChannelAdminRecord] = {}
    for channel in PHONE_CHANNELS:
        readiness = phone_channel_readiness(channel)
        consent_field, opt_out_field = _consent_fields(channel)
        opted_in_members = int(
            session.scalar(
                select(func.count(func.distinct(NotificationPhoneContact.membership_id))).where(
                    NotificationPhoneContact.company_id == context.company.id,
                    NotificationPhoneContact.verified_at.is_not(None),
                    getattr(NotificationPhoneContact, consent_field).is_not(None),
                    getattr(NotificationPhoneContact, opt_out_field).is_(None),
                )
            )
            or 0
        )
        opted_in_numbers = int(
            session.scalar(
                select(func.count(NotificationPhoneContact.id)).where(
                    NotificationPhoneContact.company_id == context.company.id,
                    NotificationPhoneContact.verified_at.is_not(None),
                    getattr(NotificationPhoneContact, consent_field).is_not(None),
                    getattr(NotificationPhoneContact, opt_out_field).is_(None),
                )
            )
            or 0
        )
        records[channel] = PhoneChannelAdminRecord(
            channel=channel,  # type: ignore[arg-type]
            provider=PROVIDER_KEY_BY_CHANNEL[channel],  # type: ignore[arg-type]
            tenant_enabled=tenant_phone_channel_enabled(
                session, company_id=context.company.id, channel=channel
            ),
            provider_ready=readiness.ready,
            kill_switch_active=readiness.kill_switch_active,
            transport=readiness.transport,  # type: ignore[arg-type]
            missing_configuration=list(readiness.missing),
            not_ready_reason=readiness.reason,
            opted_in_members=opted_in_members,
            opted_in_numbers=opted_in_numbers,
        )
    return PhoneChannelAdminResponse(channels=records)  # type: ignore[arg-type]


# ------------------------------------------------------- spend and usage


def _problem(http_status: int, code: str, message: str, **extra: object) -> HTTPException:
    return HTTPException(
        status_code=http_status, detail={"code": code, "message": message, **extra}
    )


def _verified_unit_cost(session: Session, channel: str) -> int | None:
    cost = verified_actual_cost_minor(
        session, category=_COST_CATEGORY[channel], provider=PROVIDER_KEY_BY_CHANNEL[channel]
    )
    return cost if cost is not None and cost > 0 else None


def _record_phone_usage(
    session: Session,
    *,
    company_id: str,
    membership_id: str | None,
    channel: str,
    cost_minor: int,
    source_type: str,
    source_id: str,
    matter_id: str | None = None,
) -> None:
    from caseops_api.services.saas_billing import record_usage

    subscription_id = session.scalar(
        select(BillingSubscription.id)
        .where(BillingSubscription.company_id == company_id)
        .order_by(BillingSubscription.created_at.desc())
        .limit(1)
    )
    record_usage(
        session,
        company_id=company_id,
        subscription_id=subscription_id,
        usage_type=f"{channel}_message",
        feature_key="phone_notifications",
        provider_key=PROVIDER_KEY_BY_CHANNEL[channel],
        quantity=1,
        unit="message",
        actor_membership_id=membership_id,
        matter_id=matter_id,
        estimated_cost_minor=cost_minor,
        purpose="reminder_delivery",
        display_label="SMS reminder" if channel == "sms" else "WhatsApp reminder",
        source_type=source_type,
        source_id=source_id[:120],
        metadata={"provider": PROVIDER_KEY_BY_CHANNEL[channel], "channel": channel},
    )


# ------------------------------------------------------- verification flow


def _code_hash(contact: NotificationPhoneContact, code: str, *, mode: str = "outbound") -> str:
    secret = get_settings().auth_secret.encode("utf-8")
    prefix = "inbound|" if mode == "inbound" else ""
    message = f"{prefix}{contact.company_id}|{contact.membership_id}|{contact.phone_number}|{code}"
    return hmac.new(secret, message.encode("utf-8"), sha256).hexdigest()


def _audit_user(
    session: Session,
    context: SessionContext,
    *,
    action: str,
    contact: NotificationPhoneContact,
    result: str = AuditResult.SUCCESS,
    **metadata: object,
) -> None:
    record_from_context(
        session,
        context,
        action=action,
        target_type="notification_phone_contact",
        target_id=contact.id,
        result=result,
        metadata={"phone_ref": phone_fingerprint(contact.phone_number), **metadata},
    )


def start_phone_verification(
    session: Session,
    *,
    context: SessionContext,
    payload: PhoneVerificationStartRequest,
) -> PhoneContactStatusResponse:
    from caseops_api.services.provider_spend import (
        dispatch_provider_spend,
        release_provider_spend_in_session,
        reserve_provider_spend_in_session,
        settle_provider_spend,
    )

    channel = payload.channel
    phone = normalize_phone_number(payload.phone_number)
    readiness = phone_channel_readiness(channel)
    if not readiness.ready:
        raise _problem(
            status.HTTP_409_CONFLICT,
            "phone_channel_unavailable",
            "This delivery channel is not available yet; no message was sent.",
            reason=readiness.reason,
        )
    if not tenant_phone_channel_enabled(session, company_id=context.company.id, channel=channel):
        raise _problem(
            status.HTTP_409_CONFLICT,
            "workspace_channel_disabled",
            "A workspace admin has not enabled this channel; no message was sent.",
        )
    if channel == "sms" and not phone.startswith("+91"):
        raise _problem(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            "sms_requires_indian_number",
            "Text messages are sent only to Indian (+91) mobile numbers.",
        )
    inbound_whatsapp = channel == "whatsapp" and whatsapp_verification_mode() == "inbound_message"
    if readiness.live and not inbound_whatsapp:
        assert_paid_provider_call_allowed(
            context=context,
            provider=readiness.provider_key,
            base_url=_provider_base_url(channel),
            transport_is_mocked=phone_transport_is_injected(),
        )

    existing_contacts = _contacts(
        session, company_id=context.company.id, membership_id=context.membership.id, lock=True
    )
    now = _now()
    clean_label = _clean_label(payload.label)
    contact: NotificationPhoneContact | None = None
    if payload.contact_id:
        contact = next((row for row in existing_contacts if row.id == payload.contact_id), None)
        if contact is None:
            raise _problem(
                status.HTTP_404_NOT_FOUND,
                "phone_contact_not_found",
                "That mobile number was not found.",
            )
        if contact.phone_number != phone:
            duplicate = next(
                (
                    row
                    for row in existing_contacts
                    if row.phone_number == phone and row.id != contact.id
                ),
                None,
            )
            if duplicate is not None:
                raise _problem(
                    status.HTTP_409_CONFLICT,
                    "phone_number_already_added",
                    "This mobile number is already added to your workspace settings.",
                )
            contact.phone_number = phone
            contact.verified_at = None
            contact.sms_consent_at = None
            contact.whatsapp_consent_at = None
            contact.sms_opted_out_at = None
            contact.whatsapp_opted_out_at = None
            contact.opt_out_source = None
        if clean_label is not None:
            contact.label = clean_label
    else:
        contact = next((row for row in existing_contacts if row.phone_number == phone), None)
        if contact is None:
            if len(existing_contacts) >= MAX_PHONE_CONTACTS_PER_MEMBER:
                raise _problem(
                    status.HTTP_409_CONFLICT,
                    "phone_contacts_limit_reached",
                    f"You can add up to {MAX_PHONE_CONTACTS_PER_MEMBER} mobile numbers. "
                    "Remove an unused number before adding another.",
                )
            contact = NotificationPhoneContact(
                company_id=context.company.id,
                membership_id=context.membership.id,
                phone_number=phone,
                label=clean_label,
                is_primary=len(existing_contacts) == 0,
                verification_attempts=0,
            )
            session.add(contact)
            session.flush()
        elif clean_label is not None:
            contact.label = clean_label
    sent_at = _as_utc(contact.verification_sent_at)
    if sent_at is not None and now - sent_at < VERIFICATION_RESEND_COOLDOWN:
        raise _problem(
            status.HTTP_429_TOO_MANY_REQUESTS,
            "verification_resend_cooldown",
            "Wait a minute before requesting another code for this number.",
        )

    if inbound_whatsapp:
        # Zero-cost 1-tap inbound verification: the user sends `VERIFY <code>`
        # from their WhatsApp handset to our business number. Domain-separated
        # HMAC prevents browser self-confirmation via /verification/confirm.
        code = f"{secrets.randbelow(1_000_000):06d}"
        contact.verification_code_hash = _code_hash(contact, code, mode="inbound")
        contact.verification_channel = channel
        contact.verification_expires_at = now + VERIFICATION_CODE_TTL
        contact.verification_attempts = 0
        contact.verification_sent_at = now
        session.add(contact)
        _audit_user(
            session,
            context,
            action="notification_phone.verification_sent",
            contact=contact,
            channel=channel,
            mode="inbound_message",
            provider=readiness.provider_key,
        )
        contact_id = contact.id
        session.commit()
        return phone_contact_status(
            session, context=context, inbound_code=code, inbound_contact_id=contact_id
        )

    reservation_id: str | None = None
    cost_minor: int | None = None
    if readiness.live:
        cost_minor = _verified_unit_cost(session, channel)
        if cost_minor is None:
            raise _problem(
                status.HTTP_503_SERVICE_UNAVAILABLE,
                "provider_cost_policy",
                "The message cost has no verified price; no message was sent.",
            )
        # Same transaction as the code issue: one writer, committed together
        # before provider I/O, and a refused budget rolls the code back too.
        try:
            reservation_id = reserve_provider_spend_in_session(
                session,
                company_id=context.company.id,
                actor_membership_id=context.membership.id,
                provider_key=readiness.provider_key,
                operation_key=f"phone_verification_{channel}",
                amount_minor=cost_minor,
            )
        except HTTPException:
            session.rollback()
            raise
        # A lost response is not a refund: hold the budget through worker loss.
        dispatch_provider_spend(
            session, reservation_id=reservation_id, company_id=context.company.id
        )

    code = f"{secrets.randbelow(1_000_000):06d}"
    contact.verification_code_hash = _code_hash(contact, code)
    contact.verification_channel = channel
    contact.verification_expires_at = now + VERIFICATION_CODE_TTL
    contact.verification_attempts = 0
    contact.verification_sent_at = now
    session.add(contact)
    contact_id = contact.id
    # No database transaction stays open across provider I/O.
    session.commit()

    message = PhoneTemplateMessage(
        channel=channel,
        to=phone,
        template="otp",
        variables=(code,),
        idempotency_key=sha256(f"{contact_id}|{now.isoformat()}".encode()).hexdigest(),
    )
    try:
        result = send_phone_template(message)
    except Exception as exc:  # noqa: BLE001 - provider/network boundary
        result = PhoneSendResult(
            outcome="outcome_unknown",
            provider=readiness.provider_key,  # type: ignore[arg-type]
            error_code="adapter_exception",
            detail=type(exc).__name__,
        )
    contact = _contact_by_id(
        session,
        company_id=context.company.id,
        membership_id=context.membership.id,
        contact_id=contact_id,
        lock=True,
    )
    if contact is None:
        raise _problem(status.HTTP_409_CONFLICT, "phone_removed", "The number was removed.")
    reference = template_reference(channel, "otp")
    if result.outcome == "accepted":
        if reservation_id is not None and cost_minor is not None:
            _record_phone_usage(
                session,
                company_id=context.company.id,
                membership_id=context.membership.id,
                channel=channel,
                cost_minor=cost_minor,
                source_type="notification_phone_verification",
                source_id=contact.id,
            )
            settle_provider_spend(session, reservation_id=reservation_id)
        _audit_user(
            session,
            context,
            action="notification_phone.verification_sent",
            contact=contact,
            channel=channel,
            provider=result.provider,
            provider_template_id=reference["provider_template_id"],
            dlt_template_id=reference.get("dlt_template_id"),
        )
        session.commit()
        return phone_contact_status(session, context=context, inbound_contact_id=contact_id)
    if result.outcome == "outcome_unknown":
        # The code may still arrive. Keep it valid and keep the budget hold.
        _audit_user(
            session,
            context,
            action="notification_phone.verification_outcome_unknown",
            contact=contact,
            result=AuditResult.FAILED,
            channel=channel,
            provider=result.provider,
            error_code=result.error_code,
        )
        session.commit()
        return phone_contact_status(session, context=context, inbound_contact_id=contact_id)
    contact.verification_code_hash = None
    contact.verification_expires_at = None
    contact.verification_sent_at = None
    session.add(contact)
    release_provider_spend_in_session(
        session, reservation_id=reservation_id, confirmed_no_charge=True
    )
    _audit_user(
        session,
        context,
        action="notification_phone.verification_failed",
        contact=contact,
        result=AuditResult.FAILED,
        channel=channel,
        provider=result.provider,
        error_code=result.error_code,
    )
    session.commit()
    raise _problem(
        status.HTTP_502_BAD_GATEWAY,
        "phone_verification_send_failed",
        "The verification code could not be sent. Try again shortly.",
        retryable=result.outcome == "retryable_rejection",
    )


def confirm_phone_verification(
    session: Session,
    *,
    context: SessionContext,
    payload: PhoneVerificationConfirmRequest,
) -> PhoneContactStatusResponse:
    contacts = _contacts(
        session, company_id=context.company.id, membership_id=context.membership.id, lock=True
    )
    if payload.contact_id:
        contact = next((row for row in contacts if row.id == payload.contact_id), None)
    else:
        pending = [row for row in contacts if row.verification_code_hash]
        pending.sort(
            key=lambda row: _as_utc(row.verification_sent_at) or datetime.min.replace(tzinfo=UTC),
            reverse=True,
        )
        contact = pending[0] if pending else (contacts[0] if contacts else None)
    expires_at = _as_utc(contact.verification_expires_at) if contact else None
    if (
        contact is None
        or not contact.verification_code_hash
        or expires_at is None
        or expires_at <= _now()
    ):
        raise _problem(
            status.HTTP_409_CONFLICT,
            "verification_expired",
            "This code has expired. Request a new code.",
        )
    if contact.verification_attempts >= VERIFICATION_MAX_ATTEMPTS:
        raise _problem(
            status.HTTP_429_TOO_MANY_REQUESTS,
            "verification_locked",
            "Too many incorrect codes. Request a new code.",
        )
    if not hmac.compare_digest(contact.verification_code_hash, _code_hash(contact, payload.code)):
        contact.verification_attempts += 1
        session.add(contact)
        _audit_user(
            session,
            context,
            action="notification_phone.verification_rejected",
            contact=contact,
            result=AuditResult.DENIED,
            attempts=contact.verification_attempts,
        )
        session.commit()
        raise _problem(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            "verification_code_invalid",
            "That code is not correct.",
        )
    contact.verified_at = _now()
    contact.verification_code_hash = None
    contact.verification_expires_at = None
    contact.verification_attempts = 0
    if not any(row.is_primary and row.verified_at is not None for row in contacts):
        contact.is_primary = True
    session.add(contact)
    _audit_user(
        session,
        context,
        action="notification_phone.verified",
        contact=contact,
        channel=contact.verification_channel,
    )
    session.commit()
    return phone_contact_status(session, context=context)


def set_phone_channel_consent(
    session: Session,
    *,
    context: SessionContext,
    payload: PhoneConsentRequest,
    source: str = "user",
) -> PhoneContactStatusResponse:
    contacts = _contacts(
        session, company_id=context.company.id, membership_id=context.membership.id, lock=True
    )
    consent_field, opt_out_field = _consent_fields(payload.channel)
    if payload.opted_in:
        if payload.contact_id:
            contact = next((row for row in contacts if row.id == payload.contact_id), None)
        else:
            verified = [row for row in contacts if row.verified_at is not None]
            contact = (
                next((row for row in verified if row.is_primary), verified[0])
                if verified
                else (contacts[0] if contacts else None)
            )
        if contact is None or contact.verified_at is None:
            raise _problem(
                status.HTTP_409_CONFLICT,
                "phone_not_verified",
                "Verify your mobile number before turning this channel on.",
            )
        if payload.consent_text_version != PHONE_CONSENT_TEXT_VERSION:
            raise _problem(
                status.HTTP_422_UNPROCESSABLE_ENTITY,
                "consent_text_version_required",
                "Confirm the current consent wording to turn this channel on.",
                consent_text_version=PHONE_CONSENT_TEXT_VERSION,
            )
        setattr(contact, consent_field, _now())
        setattr(contact, opt_out_field, None)
        contact.consent_text_version = PHONE_CONSENT_TEXT_VERSION
        contact.opt_out_source = None
        session.add(contact)
        _audit_user(
            session,
            context,
            action="notification_phone.consent_granted",
            contact=contact,
            channel=payload.channel,
            consent_text_version=contact.consent_text_version,
            source=source,
        )
    else:
        targets = (
            [row for row in contacts if row.id == payload.contact_id]
            if payload.contact_id
            else contacts
        )
        if not targets:
            return phone_contact_status(session, context=context)
        now = _now()
        for contact in targets:
            setattr(contact, opt_out_field, now)
            contact.opt_out_source = source
            session.add(contact)
            _audit_user(
                session,
                context,
                action="notification_phone.consent_withdrawn",
                contact=contact,
                channel=payload.channel,
                consent_text_version=contact.consent_text_version,
                source=source,
            )
    session.commit()
    return phone_contact_status(session, context=context)


def remove_phone_contact(
    session: Session,
    *,
    context: SessionContext,
    contact_id: str | None = None,
) -> PhoneContactStatusResponse:
    contacts = _contacts(
        session, company_id=context.company.id, membership_id=context.membership.id, lock=True
    )
    if contact_id:
        target = next((row for row in contacts if row.id == contact_id), None)
        if target is None:
            return phone_contact_status(session, context=context)
        was_primary = bool(target.is_primary)
        _audit_user(session, context, action="notification_phone.removed", contact=target)
        session.delete(target)
        remaining = [row for row in contacts if row.id != contact_id]
        if was_primary and remaining:
            next_primary = next(
                (row for row in remaining if row.verified_at is not None),
                remaining[0],
            )
            next_primary.is_primary = True
            session.add(next_primary)
        session.commit()
        return phone_contact_status(session, context=context)
    if contacts:
        for contact in contacts:
            # Consent history survives in the audit trail (without the number).
            _audit_user(session, context, action="notification_phone.removed", contact=contact)
            session.delete(contact)
        session.commit()
    return phone_contact_status(session, context=context)


# --------------------------------------------------------------- dispatch


def _provider_base_url(channel: str) -> str:
    settings = get_settings()
    return settings.msg91_api_base_url if channel == "sms" else settings.whatsapp_api_base_url


def _short(value: object, fallback: str) -> str:
    text = " ".join(str(value or "").split()) or fallback
    if len(text) > TEMPLATE_VARIABLE_MAX_LENGTH:
        text = text[: TEMPLATE_VARIABLE_MAX_LENGTH - 1].rstrip() + "…"
    return text


def _parse_public_court_template_vars(
    *,
    reference: str,
    title: str | None,
    body: str | None,
    source_type: str,
) -> tuple[str, tuple[str, str, str, str]]:
    """Extract 4 bounded DLT/WhatsApp variables from public court-published alert text."""
    title_text = " ".join(str(title or "").split())
    body_text = " ".join(str(body or "").split())

    # Extract ISO date if present in title (e.g. "Listed on cause list (2026-12-28): MTR-1").
    date_match = re.search(r"\b(\d{4}-\d{2}-\d{2})\b", title_text)
    if date_match:
        try:
            parsed_dt = date.fromisoformat(date_match.group(1))
            var2 = format_display_date(parsed_dt)
        except ValueError:
            var2 = _short(date_match.group(1), "Today")
    elif source_type == "display_board_alert":
        var2 = "ON BOARD" if "on board" in title_text.lower() else "APPROACHING"
    else:
        var2 = "Cause List"

    # Extract courtroom + item coordinates (public court record only; <= 30 chars each).
    item_match = re.search(r"\bItem\s+[A-Za-z0-9./-]{1,12}", body_text, re.IGNORECASE)
    court_room_match = re.search(
        r"\bCourt(?:\s+No\.?)?\s+(?:\d{1,3}|[IVXL]{1,5})\b", body_text, re.IGNORECASE
    )
    away_match = re.search(r"\b(\d+)\s+items?\s+away\b", body_text, re.IGNORECASE)

    if source_type == "display_board_alert":
        if "on board" in f"{title_text} {body_text}".lower():
            var3 = _short(
                f"{item_match.group(0)} NOW" if item_match else "On Board Now",
                "On Board Now",
            )
        elif away_match and item_match:
            var3 = _short(f"{item_match.group(0)} ({away_match.group(1)} away)", "Approaching")
        else:
            var3 = _short(item_match.group(0) if item_match else "Approaching", "Approaching")
    else:
        if "supplementary" in f"{title_text} {body_text}".lower():
            list_tag = "Supp"
        elif "revised" in f"{title_text} {body_text}".lower():
            list_tag = "Revised"
        elif "removed" in f"{title_text} {body_text}".lower():
            list_tag = "Removed"
        else:
            list_tag = "Daily"
        var3 = _short(
            f"{item_match.group(0)} ({list_tag})" if item_match else f"{list_tag} list",
            "Cause list",
        )

    court_prefix = body_text.split("(", 1)[0].split(":", 1)[0].strip(" -·")
    room_suffix = court_room_match.group(0) if court_room_match else ""
    if court_prefix and room_suffix and room_suffix.lower() not in court_prefix.lower():
        var4 = _short(f"{court_prefix[:18]} {room_suffix}", "Court")
    else:
        var4 = _short(court_prefix or room_suffix or "Court", "Court")

    return "hearing_reminder", (
        _short(reference, "CaseOps"),
        _short(var2, "Cause List"),
        var3,
        var4,
    )


def template_for_intent(
    session: Session, *, intent: NotificationDeliveryIntent
) -> tuple[str, tuple[str, ...]]:
    """Choose the approved template and its minimal variables for an intent."""

    matter = intent.matter
    reference = (
        matter.matter_code
        if matter is not None
        else ("IP matter" if intent.ip_docket_id else "CaseOps")
    )
    if intent.source_type == "hearing_reminder" and intent.schedule_source_type == "matter_hearing":
        hearing = session.scalar(
            select(MatterHearing).where(
                MatterHearing.id == intent.schedule_source_id,
                MatterHearing.company_id == intent.company_id,
            )
        )
        if hearing is not None:
            if hearing.time_status == "exact" and hearing.hearing_time is not None:
                when = hearing.hearing_time.strftime("%H:%M")
            else:
                when = hearing.session_label or "time not fixed"
            return "hearing_reminder", (
                _short(reference, "CaseOps"),
                format_display_date(hearing.hearing_on),
                _short(when, "time not fixed"),
                _short(hearing.forum_name, "court"),
            )
    if intent.source_type in {"official_cause_list", "display_board_alert"}:
        return _parse_public_court_template_vars(
            reference=reference,
            title=intent.title,
            body=intent.body,
            source_type=intent.source_type,
        )
    if (
        intent.source_type == "self_service_phone_test"
        and intent.event_type == "phone_test_hearing_reminder"
    ):
        return "hearing_reminder", (
            "CASEOPS-TEST",
            format_display_date(tenant_today(DEFAULT_TENANT_TIMEZONE)),
            "10:30",
            "CaseOps Test Court",
        )
    return "alert", (_short(reference, "CaseOps"),)


def _system_audit(
    session: Session,
    *,
    intent: NotificationDeliveryIntent,
    action: str,
    result: str,
    **metadata: object,
) -> None:
    record_audit(
        session,
        company_id=intent.company_id,
        actor_type=AuditActorType.SYSTEM,
        actor_label="notification-delivery",
        action=action,
        target_type="notification_delivery_intent",
        target_id=intent.id,
        matter_id=intent.matter_id,
        result=result,
        metadata={
            "channel": str(intent.channel),
            "recipient_membership_ref": redact_identifier(intent.recipient_membership_id),
            "source_type": intent.source_type,
            "source_ref": redact_identifier(intent.source_id),
            **metadata,
        },
    )


def _block(
    session: Session,
    *,
    intent: NotificationDeliveryIntent,
    reason: str,
    context: SessionContext | None,
):
    from caseops_api.services.notification_delivery import (
        _delivery_result,
        _ensure_in_app_fallback,
        _record_delivery_event,
    )

    intent.status = NotificationDeliveryStatus.BLOCKED
    intent.dead_letter_reason = reason
    intent.last_error_redacted = "Phone delivery is not permitted for this recipient."
    intent.failed_at = _now()
    intent.next_attempt_at = None
    session.add(intent)
    _record_delivery_event(
        session,
        intent=intent,
        event_type="delivery_blocked",
        status_value=str(intent.status),
        error=reason,
        provider=PROVIDER_KEY_BY_CHANNEL[str(intent.channel)],
    )
    _system_audit(
        session,
        intent=intent,
        action="notification_delivery.phone.blocked",
        result=AuditResult.DENIED,
        reason=reason,
    )
    session.flush()
    _ensure_in_app_fallback(session, intent=intent, context=context)
    return _delivery_result(intent)


def dispatch_phone_intent(
    session: Session,
    *,
    intent: NotificationDeliveryIntent,
    company_id: str,
    context: SessionContext | None,
    scheduled_tenant_filter: bool = True,
):
    """Claim, send and finalize one SMS/WhatsApp intent.

    The caller holds the tenant, membership, parent and intent row locks and
    has already applied the shared recipient/lifecycle/channel fences.
    """

    from caseops_api.services.notification_delivery import (
        NOTIFICATION_DISPATCH_CLAIM_PREFIX,
        _delivery_result,
        _ensure_in_app_fallback,
        _record_delivery_event,
        record_notification_delivery_failure,
    )
    from caseops_api.services.provider_spend import (
        dispatch_provider_spend,
        release_provider_spend_in_session,
        reserve_provider_spend_in_session,
        settle_provider_spend,
    )

    channel = str(intent.channel)
    provider_key = PROVIDER_KEY_BY_CHANNEL[channel]
    admitted = phone_admissions(
        session,
        company_id=company_id,
        membership_id=intent.recipient_membership_id,
        channel=channel,
    )
    if not admitted:
        admission = phone_admission(
            session,
            company_id=company_id,
            membership_id=intent.recipient_membership_id,
            channel=channel,
        )
        return _block(session, intent=intent, reason=str(admission.reason), context=context)
    recipient_numbers = [adm.phone_number for adm in admitted if adm.phone_number is not None]
    readiness = phone_channel_readiness(channel)
    from caseops_api.services.notification_links import (
        build_public_action_url,
        resolve_notification_action_path,
    )
    from caseops_api.services.saas_wallet_and_invoicing import (
        charge_wallet_for_alert,
        maybe_notify_low_wallet_balance,
        refund_wallet_for_failed_usage,
    )

    action_path = resolve_notification_action_path(
        source_type=intent.source_type,
        event_type=intent.event_type,
        matter_id=intent.matter_id,
        ip_docket_id=intent.ip_docket_id,
        source_id=intent.source_id,
        metadata=(intent.metadata_json if isinstance(intent.metadata_json, dict) else None),
    )
    action_url = build_public_action_url(action_path)
    reservations: list[tuple[str, str | None, int]] = []
    cost_minor: int | None = None
    if readiness.live:
        company = session.get(Company, company_id)
        recipient = (
            session.get(CompanyMembership, intent.recipient_membership_id)
            if intent.recipient_membership_id
            else None
        )
        if company is not None and recipient is not None and recipient.user is not None:
            fence_context = SessionContext(
                company=company, membership=recipient, user=recipient.user
            )
            blocked = paid_provider_block_reason(
                context=fence_context,
                provider=provider_key,
                base_url=_provider_base_url(channel),
                transport_is_mocked=phone_transport_is_injected(),
                scheduled_tenant_filter=scheduled_tenant_filter,
            )
            if blocked is not None:
                return _block(
                    session, intent=intent, reason=f"paid_provider_{blocked}", context=context
                )
        cost_minor = _verified_unit_cost(session, channel)
        if cost_minor is None:
            return _block(
                session, intent=intent, reason="provider_cost_unverified", context=context
            )
        for idx, number in enumerate(recipient_numbers):
            op_key = (
                f"phone_{channel}_{intent.id}" if idx == 0 else f"phone_{channel}_{intent.id}_{idx}"
            )
            try:
                reservation_id = reserve_provider_spend_in_session(
                    session,
                    company_id=company_id,
                    actor_membership_id=intent.recipient_membership_id,
                    provider_key=provider_key,
                    operation_key=op_key,
                    amount_minor=cost_minor,
                )
            except HTTPException as exc:
                if exc.status_code == status.HTTP_429_TOO_MANY_REQUESTS:
                    if not reservations:
                        return _block(
                            session,
                            intent=intent,
                            reason="provider_budget_exhausted",
                            context=context,
                        )
                    break
                raise
            _, wallet_allowed, wallet_charged_minor = charge_wallet_for_alert(
                session,
                company_id=company_id,
                channel=channel,
                provider_key=provider_key,
                event_type=intent.event_type,
                actor_membership_id=intent.recipient_membership_id,
                matter_id=intent.matter_id,
                reference_code=intent.id if idx == 0 else f"{intent.id}:{idx}",
            )
            if not wallet_allowed:
                release_provider_spend_in_session(
                    session, reservation_id=reservation_id, confirmed_no_charge=True
                )
                if not reservations:
                    maybe_notify_low_wallet_balance(
                        session,
                        company_id=company_id,
                        blocked_channel=channel,
                    )
                    return _block(
                        session,
                        intent=intent,
                        reason="insufficient_wallet_balance",
                        context=context,
                    )
                break
            # Hold the budget through worker loss: a lost response is not a refund.
            dispatch_provider_spend(session, reservation_id=reservation_id, company_id=company_id)
            reservations.append((number, reservation_id, wallet_charged_minor))
    else:
        reservations = [(number, None, 0) for number in recipient_numbers]

    template, variables = template_for_intent(session, intent=intent)
    reference = template_reference(channel, template)
    claim_marker = f"{NOTIFICATION_DISPATCH_CLAIM_PREFIX}{secrets.token_hex(16)}"
    intent.attempts += 1
    attempt = intent.attempts
    intent.status = NotificationDeliveryStatus.SENT
    intent.provider_event_id = claim_marker
    intent.dispatch_owner = "provider_claim"
    intent.next_attempt_at = _now() + timedelta(minutes=5)
    intent.last_error_redacted = None
    session.add(intent)
    _record_delivery_event(
        session,
        intent=intent,
        event_type="delivery_claimed",
        status_value=str(intent.status),
        provider=provider_key,
        metadata={
            "attempt": attempt,
            "template": template,
            "provider_template_id": reference.get("provider_template_id"),
            "dlt_template_id": reference.get("dlt_template_id"),
            "transport": readiness.transport,
            "recipient_numbers_count": len(reservations),
            **({"action_path": action_path, "action_url": action_url} if action_path else {}),
        },
    )
    intent_id = intent.id
    messages: list[tuple[str, str | None, int, PhoneTemplateMessage]] = []
    for idx, (number, reservation_id, wallet_charged_minor) in enumerate(reservations):
        idem_seed = (
            f"{intent.idempotency_key}|{attempt}"
            if idx == 0
            else f"{intent.idempotency_key}|{attempt}|{number}"
        )
        messages.append(
            (
                number,
                reservation_id,
                wallet_charged_minor,
                PhoneTemplateMessage(
                    channel=channel,  # type: ignore[arg-type]
                    to=number,
                    template=template,  # type: ignore[arg-type]
                    variables=variables,
                    idempotency_key=sha256(idem_seed.encode()).hexdigest(),
                    action_path=action_path,
                ),
            )
        )
    # The claim commit is the disclosure winner point; no SQL transaction
    # remains open over provider I/O.
    session.commit()
    outcomes: list[tuple[str, str | None, int, PhoneSendResult]] = []
    for number, reservation_id, wallet_charged_minor, message in messages:
        try:
            send_result = send_phone_template(message)
        except Exception as exc:  # noqa: BLE001 - provider/network boundary
            send_result = PhoneSendResult(
                outcome="outcome_unknown",
                provider=provider_key,  # type: ignore[arg-type]
                error_code="adapter_exception",
                detail=type(exc).__name__,
            )
        outcomes.append((number, reservation_id, wallet_charged_minor, send_result))

    accepted_outcomes = [item for item in outcomes if item[3].outcome == "accepted"]
    unknown_outcomes = [item for item in outcomes if item[3].outcome == "outcome_unknown"]
    rejected_outcomes = [
        item
        for item in outcomes
        if item[3].outcome in {"retryable_rejection", "permanent_rejection"}
    ]
    primary_number, _, _, result = (
        accepted_outcomes[0]
        if accepted_outcomes
        else (unknown_outcomes[0] if unknown_outcomes else outcomes[0])
    )

    intent = session.scalar(
        select(NotificationDeliveryIntent)
        .where(
            NotificationDeliveryIntent.id == intent_id,
            NotificationDeliveryIntent.company_id == company_id,
        )
        .with_for_update(of=NotificationDeliveryIntent)
        .execution_options(populate_existing=True)
    )
    if intent is None:
        session.rollback()
        raise ValueError("Notification delivery intent not found.")
    attempt_metadata = {
        "attempt": attempt,
        "outcome": result.outcome,
        "http_status": result.http_status,
        "error_code": result.error_code,
        "template": template,
        "provider_template_id": reference.get("provider_template_id"),
        "dlt_template_id": reference.get("dlt_template_id"),
        "transport_provider": result.provider,
        "recipient_numbers_count": len(outcomes),
        "accepted_numbers_count": len(accepted_outcomes),
    }
    if intent.status != NotificationDeliveryStatus.SENT or intent.provider_event_id != claim_marker:
        _record_delivery_event(
            session,
            intent=intent,
            event_type="provider_callback_discarded",
            status_value=str(intent.status),
            provider=provider_key,
            provider_event_id=result.provider_message_id,
            applied_to_state=False,
            metadata=attempt_metadata,
        )
        session.commit()
        return _delivery_result(intent)
    for number, _, _, one_res in outcomes:
        _system_audit(
            session,
            intent=intent,
            action="notification_delivery.phone.attempted",
            result=AuditResult.SUCCESS if one_res.outcome == "accepted" else AuditResult.FAILED,
            provider=provider_key,
            phone_ref=phone_fingerprint(number),
            attempt=attempt,
            outcome=one_res.outcome,
            http_status=one_res.http_status,
            error_code=one_res.error_code,
            template=template,
            provider_template_id=reference.get("provider_template_id"),
            dlt_template_id=reference.get("dlt_template_id"),
            transport_provider=one_res.provider,
        )
    # Release reservations and refund wallet charges confirmed not accepted.
    for idx, (_, reservation_id, wallet_charged_minor, _) in enumerate(rejected_outcomes):
        if reservation_id is not None:
            release_provider_spend_in_session(
                session, reservation_id=reservation_id, confirmed_no_charge=True
            )
        if wallet_charged_minor > 0:
            channel_label = "SMS" if channel == "sms" else "WhatsApp"
            refund_wallet_for_failed_usage(
                session,
                company_id=company_id,
                amount_minor=wallet_charged_minor,
                narration=f"{channel_label} Alert Delivery Refund (not accepted)",
                category=f"{channel}_alert",
                feature_key="alert_notifications",
                provider_key=provider_key,
                actor_membership_id=intent.recipient_membership_id,
                matter_id=intent.matter_id,
                reference_code=intent.id if idx == 0 else f"{intent.id}:refund:{idx}",
                metadata={"channel": channel, "event_type": intent.event_type},
            )
    if accepted_outcomes:
        intent.provider_event_id = result.provider_message_id
        intent.dispatch_owner = "durable_intent"
        intent.next_attempt_at = None
        intent.updated_at = _now()
        _record_delivery_event(
            session,
            intent=intent,
            event_type="provider_accepted",
            status_value=str(intent.status),
            provider=provider_key,
            provider_event_id=(
                f"{result.provider_message_id}:accepted" if result.provider_message_id else None
            ),
            metadata=attempt_metadata,
        )
        for idx, (_, reservation_id, _, _) in enumerate(accepted_outcomes):
            if reservation_id is not None and cost_minor is not None:
                _record_phone_usage(
                    session,
                    company_id=company_id,
                    membership_id=intent.recipient_membership_id,
                    channel=channel,
                    cost_minor=cost_minor,
                    source_type="notification_delivery_intent",
                    source_id=intent.id if idx == 0 else f"{intent.id}:{idx}",
                    matter_id=intent.matter_id,
                )
                settle_provider_spend(session, reservation_id=reservation_id)
        if any(item[2] > 0 for item in accepted_outcomes):
            maybe_notify_low_wallet_balance(session, company_id=company_id)
        session.add(intent)
        session.commit()
        return _delivery_result(intent)
    intent.provider_event_id = None
    intent.dispatch_owner = "durable_intent"
    intent.next_attempt_at = None
    _record_delivery_event(
        session,
        intent=intent,
        event_type="provider_attempt_failed",
        status_value=result.outcome,
        provider=provider_key,
        error=result.detail or result.error_code,
        metadata=attempt_metadata,
    )
    if unknown_outcomes:
        # The provider may have accepted it. Never resend automatically; the
        # budget hold stays in place because the charge may be real.
        intent.status = NotificationDeliveryStatus.DEAD_LETTER
        intent.dead_letter_reason = "dispatch_provider_outcome_unknown"
        intent.last_error_redacted = "Notification provider outcome is unknown."
        intent.failed_at = _now()
        intent.updated_at = _now()
        session.add(intent)
        _ensure_in_app_fallback(session, intent=intent, context=context)
        session.commit()
        return _delivery_result(intent)
    intent.attempts -= 1
    retryable = any(item[3].outcome == "retryable_rejection" for item in rejected_outcomes)
    outcome = record_notification_delivery_failure(
        session,
        intent=intent,
        raw_error=f"{provider_key} {result.error_code}",
        retryable=retryable,
    )
    if outcome.dead_lettered:
        _ensure_in_app_fallback(session, intent=intent, context=context)
    session.commit()
    return outcome


def send_phone_test_message(
    session: Session,
    *,
    context: SessionContext,
    payload: PhoneTestMessageRequest,
) -> PhoneTestMessageResponse:
    """Send one guarded self-service SMS/WhatsApp template test to the caller.

    Exercises the exact durable ``NotificationDeliveryIntent`` ->
    ``dispatch_phone_intent`` -> provider HTTP -> spend reservation -> webhook
    receipt pipeline using the caller's own verified, opted-in phone number.
    Automated test traffic remains blocked by ``assert_paid_provider_call_allowed``.
    """

    from caseops_api.services.notification_delivery import (
        enqueue_notification_delivery_intent,
        process_notification_delivery_intent,
    )

    channel = payload.channel
    template = payload.template
    admission = phone_admission(
        session,
        company_id=context.company.id,
        membership_id=context.membership.id,
        channel=channel,
    )
    if not admission.allowed or admission.phone_number is None:
        raise _problem(
            status.HTTP_409_CONFLICT,
            "phone_channel_unavailable",
            "Verify your mobile number and turn this channel on before sending a test message.",
            reason=admission.reason,
        )
    readiness = phone_channel_readiness(channel)
    if readiness.live:
        assert_paid_provider_call_allowed(
            context=context,
            provider=readiness.provider_key,
            base_url=_provider_base_url(channel),
            transport_is_mocked=phone_transport_is_injected(),
        )
        if _verified_unit_cost(session, channel) is None:
            raise _problem(
                status.HTTP_503_SERVICE_UNAVAILABLE,
                "provider_cost_policy",
                "The message cost has no verified price; no test message was sent.",
            )

    # Serialize cooldown checks on the member's phone contacts, then commit the
    # durable intent before process_notification_delivery_intent acquires its
    # canonical Company -> Membership -> Intent locks.
    member_contacts = _contacts(
        session, company_id=context.company.id, membership_id=context.membership.id, lock=True
    )
    contact = next((row for row in member_contacts if row.verified_at is not None), None)
    if contact is None:
        raise _problem(
            status.HTTP_409_CONFLICT,
            "phone_not_verified",
            "Verify your mobile number before sending a test message.",
        )

    now = _now()
    event_type = f"phone_test_{template}"
    recent_same_template = session.scalar(
        select(NotificationDeliveryIntent.created_at)
        .where(
            NotificationDeliveryIntent.company_id == context.company.id,
            NotificationDeliveryIntent.recipient_membership_id == context.membership.id,
            NotificationDeliveryIntent.channel == channel,
            NotificationDeliveryIntent.source_type == "self_service_phone_test",
            NotificationDeliveryIntent.event_type == event_type,
        )
        .order_by(
            NotificationDeliveryIntent.created_at.desc(),
            NotificationDeliveryIntent.id.desc(),
        )
        .limit(1)
    )
    if (
        recent_same_template is not None
        and now - (_as_utc(recent_same_template) or now) < TEST_MESSAGE_COOLDOWN
    ):
        raise _problem(
            status.HTTP_429_TOO_MANY_REQUESTS,
            "phone_test_cooldown",
            "Wait a minute before sending another test for this template.",
        )
    recent_hour_rows = list(
        session.scalars(
            select(NotificationDeliveryIntent.created_at)
            .where(
                NotificationDeliveryIntent.company_id == context.company.id,
                NotificationDeliveryIntent.recipient_membership_id == context.membership.id,
                NotificationDeliveryIntent.channel == channel,
                NotificationDeliveryIntent.source_type == "self_service_phone_test",
            )
            .order_by(
                NotificationDeliveryIntent.created_at.desc(),
                NotificationDeliveryIntent.id.desc(),
            )
            .limit(TEST_MESSAGE_MAX_PER_HOUR)
        )
    )
    within_hour = sum(
        1 for ts in recent_hour_rows if now - (_as_utc(ts) or now) < timedelta(hours=1)
    )
    if within_hour >= TEST_MESSAGE_MAX_PER_HOUR:
        raise _problem(
            status.HTTP_429_TOO_MANY_REQUESTS,
            "phone_test_rate_limited",
            "Hourly phone test limit reached. Try again later.",
        )

    intent = enqueue_notification_delivery_intent(
        session,
        context=context,
        recipient_membership=context.membership,
        channel=channel,
        event_type=event_type,
        source_type="self_service_phone_test",
        source_id=str(uuid4()),
        title="CaseOps phone template test",
        body="Self-service phone template delivery check.",
        critical=False,
    )
    if intent is None:
        session.rollback()
        raise _problem(
            status.HTTP_409_CONFLICT,
            "phone_test_not_eligible",
            "The current recipient is not eligible to receive a phone test message.",
        )
    intent_id = intent.id
    session.commit()

    process_notification_delivery_intent(
        session,
        intent_id=intent_id,
        company_id=context.company.id,
        context=context,
        scheduled_tenant_filter=False,
    )
    intent = session.get(NotificationDeliveryIntent, intent_id)
    if intent is None:
        raise _problem(
            status.HTTP_404_NOT_FOUND,
            "phone_test_intent_missing",
            "The test delivery record could not be reloaded.",
        )
    reference = template_reference(channel, template)
    provider_template_id = reference.get("provider_template_id")
    latest_event = session.scalar(
        select(NotificationDeliveryEvent)
        .where(
            NotificationDeliveryEvent.company_id == context.company.id,
            NotificationDeliveryEvent.intent_id == intent.id,
            NotificationDeliveryEvent.event_type.in_(
                ("provider_accepted", "provider_attempt_failed")
            ),
        )
        .order_by(
            NotificationDeliveryEvent.occurred_at.desc(),
            NotificationDeliveryEvent.id.desc(),
        )
        .limit(1)
    )
    event_meta = (
        dict(latest_event.metadata_json or {})
        if latest_event is not None and isinstance(latest_event.metadata_json, dict)
        else {}
    )
    error_code = str(event_meta.get("error_code") or "").strip() or None
    raw_provider = str(event_meta.get("transport_provider") or readiness.provider_key)
    provider_value = (
        raw_provider
        if raw_provider in {"msg91", "meta-whatsapp", "mock"}
        else readiness.provider_key
    )
    provider_label = "WhatsApp" if channel == "whatsapp" else "SMS"

    if intent.status in {NotificationDeliveryStatus.SENT, NotificationDeliveryStatus.DELIVERED}:
        refreshed_contact = _contact(
            session, company_id=context.company.id, membership_id=context.membership.id
        )
        if refreshed_contact is not None:
            _audit_user(
                session,
                context,
                action="notification_phone.test_sent",
                contact=refreshed_contact,
                channel=channel,
                template=template,
                provider=provider_value,
                provider_template_id=provider_template_id,
                intent_ref=redact_identifier(intent.id),
            )
            session.commit()
        template_note = f" ({provider_template_id})" if provider_template_id else ""
        return PhoneTestMessageResponse(
            intent_id=intent.id,
            channel=channel,
            template=template,
            provider=provider_value,  # type: ignore[arg-type]
            provider_template_id=provider_template_id,
            provider_message_id=intent.provider_event_id,
            delivery_status=str(intent.status),
            error_code=None,
            message=f"Accepted by {provider_label}{template_note}. Check your phone for delivery.",
        )

    if intent.status == NotificationDeliveryStatus.BLOCKED:
        reason = intent.dead_letter_reason or "phone_test_blocked"
        if reason == "insufficient_wallet_balance":
            raise _problem(
                status.HTTP_402_PAYMENT_REQUIRED,
                reason,
                (
                    "Insufficient prepaid wallet balance. Load funds in Billing & Wallet "
                    "to send SMS or WhatsApp alerts."
                ),
                intent_id=intent.id,
                delivery_status=str(intent.status),
            )
        if reason == "provider_budget_exhausted":
            raise _problem(
                status.HTTP_429_TOO_MANY_REQUESTS,
                reason,
                (
                    "This workspace has reached its monthly provider spend cap; "
                    "no test message was sent."
                ),
                intent_id=intent.id,
                delivery_status=str(intent.status),
            )
        raise _problem(
            status.HTTP_409_CONFLICT,
            reason,
            "The test message could not be sent under current workspace and consent settings.",
            intent_id=intent.id,
            delivery_status=str(intent.status),
        )

    suffix = f" ({error_code})" if error_code else ""
    raise _problem(
        status.HTTP_502_BAD_GATEWAY,
        "phone_test_send_failed",
        (
            f"{provider_label} did not accept the test message{suffix}. "
            "Verify template approval, language, and prepaid balance."
        ),
        intent_id=intent.id,
        delivery_status=str(intent.status),
        error_code=error_code,
        provider_template_id=provider_template_id,
        retryable=intent.status == NotificationDeliveryStatus.RETRY_SCHEDULED,
    )


# ---------------------------------------------------------- WhatsApp webhook


def _whatsapp_status_map() -> dict[str, str]:
    return {
        "delivered": NotificationDeliveryStatus.DELIVERED,
        "read": NotificationDeliveryStatus.DELIVERED,
        "failed": NotificationDeliveryStatus.BOUNCED,
    }


def apply_whatsapp_webhook(session: Session, *, payload: dict) -> dict[str, int]:
    """Apply STOP-style replies, inbound verifications, and delivery statuses.

    A STOP reply to the shared CaseOps sender withdraws WhatsApp consent for
    that number in every workspace: the person asked this sender to stop.
    An inbound ``VERIFY <code>`` message verifies only the pending contact
    whose tenant/membership-scoped inbound HMAC matches both the sender number
    and the one-time code.
    """

    from caseops_api.services.notification_delivery import (
        _ensure_in_app_fallback,
        _project_legacy_hearing_reminders,
        _record_delivery_event,
    )

    counts = {"opt_outs": 0, "statuses": 0, "verifications": 0}
    entries = payload.get("entry") if isinstance(payload, dict) else None
    for entry in entries if isinstance(entries, list) else []:
        changes = entry.get("changes") if isinstance(entry, dict) else None
        for change in changes if isinstance(changes, list) else []:
            value = change.get("value") if isinstance(change, dict) else None
            if not isinstance(value, dict):
                continue
            for message in value.get("messages") or []:
                if not isinstance(message, dict):
                    continue
                text = ""
                if isinstance(message.get("text"), dict):
                    text = str(message["text"].get("body") or "")
                elif isinstance(message.get("button"), dict):
                    text = str(message["button"].get("text") or "")
                normalized = " ".join(text.lower().split())
                sender = "+" + re.sub(r"\D", "", str(message.get("from") or ""))
                if not re.fullmatch(E164_PATTERN, sender):
                    continue
                if normalized in _STOP_WORDS:
                    contacts = session.scalars(
                        select(NotificationPhoneContact)
                        .where(
                            NotificationPhoneContact.phone_number == sender,
                            NotificationPhoneContact.whatsapp_opted_out_at.is_(None),
                        )
                        .with_for_update()
                    ).all()
                    for contact in contacts:
                        contact.whatsapp_opted_out_at = _now()
                        contact.opt_out_source = "whatsapp_stop_reply"
                        session.add(contact)
                        record_audit(
                            session,
                            company_id=contact.company_id,
                            actor_type=AuditActorType.SYSTEM,
                            actor_label="whatsapp-webhook",
                            action="notification_phone.consent_withdrawn",
                            target_type="notification_phone_contact",
                            target_id=contact.id,
                            metadata={
                                "channel": "whatsapp",
                                "source": "whatsapp_stop_reply",
                                "phone_ref": phone_fingerprint(contact.phone_number),
                            },
                        )
                        counts["opt_outs"] += 1
                    continue
                reset_match = _INBOUND_RESET_PATTERN.fullmatch(text)
                if reset_match:
                    from caseops_api.services.password_reset_challenges import (
                        verify_inbound_whatsapp_password_reset,
                    )

                    if verify_inbound_whatsapp_password_reset(
                        session,
                        sender_e164=sender,
                        code=reset_match.group(1),
                    ):
                        counts["verifications"] += 1
                    continue
                verify_match = _INBOUND_VERIFY_PATTERN.fullmatch(text)
                if not verify_match:
                    continue
                code = verify_match.group(1)
                now = _now()
                pending_contacts = session.scalars(
                    select(NotificationPhoneContact)
                    .where(
                        NotificationPhoneContact.phone_number == sender,
                        NotificationPhoneContact.verification_channel == "whatsapp",
                        NotificationPhoneContact.verification_code_hash.is_not(None),
                    )
                    .with_for_update()
                ).all()
                eligible = [
                    contact
                    for contact in pending_contacts
                    if (
                        contact.verification_code_hash
                        and contact.verification_attempts < VERIFICATION_MAX_ATTEMPTS
                        and (exp := _as_utc(contact.verification_expires_at)) is not None
                        and exp > now
                    )
                ]
                matched = [
                    contact
                    for contact in eligible
                    if hmac.compare_digest(
                        contact.verification_code_hash or "",
                        _code_hash(contact, code, mode="inbound"),
                    )
                ]
                if matched:
                    for contact in matched:
                        contact.verified_at = now
                        contact.verification_code_hash = None
                        contact.verification_expires_at = None
                        contact.verification_attempts = 0
                        session.add(contact)
                        record_audit(
                            session,
                            company_id=contact.company_id,
                            actor_type=AuditActorType.SYSTEM,
                            actor_label="whatsapp-webhook",
                            action="notification_phone.verified",
                            target_type="notification_phone_contact",
                            target_id=contact.id,
                            metadata={
                                "channel": "whatsapp",
                                "mode": "inbound_message",
                                "phone_ref": phone_fingerprint(contact.phone_number),
                            },
                        )
                        counts["verifications"] += 1
                else:
                    for contact in eligible:
                        contact.verification_attempts += 1
                        session.add(contact)
            for status_row in value.get("statuses") or []:
                if not isinstance(status_row, dict):
                    continue
                message_id = str(status_row.get("id") or "")[:200]
                state = str(status_row.get("status") or "")
                mapped = _whatsapp_status_map().get(state)
                if not message_id or mapped is None:
                    continue
                intent = session.scalar(
                    select(NotificationDeliveryIntent)
                    .where(
                        NotificationDeliveryIntent.provider_event_id == message_id,
                        NotificationDeliveryIntent.channel == "whatsapp",
                    )
                    .with_for_update()
                )
                if intent is None:
                    continue
                event_key = sha256(f"{message_id}|{state}".encode()).hexdigest()
                duplicate = session.scalar(
                    select(NotificationDeliveryEvent.id).where(
                        NotificationDeliveryEvent.company_id == intent.company_id,
                        NotificationDeliveryEvent.provider == "meta-whatsapp",
                        NotificationDeliveryEvent.idempotency_key == event_key,
                    )
                )
                if duplicate is not None:
                    continue
                errors = status_row.get("errors")
                error_code = (
                    errors[0].get("code")
                    if isinstance(errors, list) and errors and isinstance(errors[0], dict)
                    else None
                )
                clean_error_code = (
                    str(error_code)[:32]
                    if isinstance(error_code, (int, str))
                    and not isinstance(error_code, bool)
                    and str(error_code).strip()
                    else None
                )
                applies = intent.status == NotificationDeliveryStatus.SENT
                if applies:
                    now = _now()
                    intent.status = mapped
                    intent.updated_at = now
                    if mapped == NotificationDeliveryStatus.DELIVERED:
                        intent.delivered_at = now
                        intent.last_error_redacted = None
                    else:
                        intent.failed_at = now
                        intent.dead_letter_reason = "whatsapp_delivery_failed"
                        intent.last_error_redacted = (
                            f"WhatsApp delivery failed (meta_{clean_error_code})."
                            if clean_error_code
                            else "WhatsApp delivery failed."
                        )
                    session.add(intent)
                _record_delivery_event(
                    session,
                    intent=intent,
                    event_type=f"provider_status_{state}",
                    status_value=str(intent.status),
                    provider="meta-whatsapp",
                    idempotency_key=event_key,
                    applied_to_state=applies,
                    metadata={"error_code": error_code},
                )
                if applies:
                    session.flush()
                    if mapped == NotificationDeliveryStatus.BOUNCED:
                        _ensure_in_app_fallback(session, intent=intent, context=None)
                    _project_legacy_hearing_reminders(session, intent_id=intent.id)
                counts["statuses"] += 1
    session.flush()
    return counts


__all__ = [
    "PhoneAdmission",
    "apply_whatsapp_webhook",
    "confirm_phone_verification",
    "consent_active",
    "dispatch_phone_intent",
    "mask_phone_number",
    "normalize_phone_number",
    "phone_admission",
    "phone_admissions",
    "phone_channel_admin_status",
    "phone_contact_status",
    "remove_phone_contact",
    "send_phone_test_message",
    "set_phone_channel_consent",
    "start_phone_verification",
    "template_for_intent",
    "tenant_phone_channel_enabled",
]
