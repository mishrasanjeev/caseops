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

from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    AuditActorType,
    AuditResult,
    BillingSubscription,
    MatterHearing,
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
    PhoneVerificationConfirmRequest,
    PhoneVerificationStartRequest,
)
from caseops_api.services.audit import record_audit, record_from_context
from caseops_api.services.display_dates import format_display_date
from caseops_api.services.durable_workflows import redact_identifier
from caseops_api.services.paid_provider_safety import (
    assert_paid_provider_call_allowed,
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
    from caseops_api.services.saas_billing_core import record_usage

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


# ---------------------------------------------------------- WhatsApp webhook


def _whatsapp_status_map() -> dict[str, str]:
    return {
        "delivered": NotificationDeliveryStatus.DELIVERED,
        "read": NotificationDeliveryStatus.DELIVERED,
        "failed": NotificationDeliveryStatus.BOUNCED,
    }


__all__ = [
    "PhoneAdmission",
    "confirm_phone_verification",
    "consent_active",
    "mask_phone_number",
    "normalize_phone_number",
    "phone_admission",
    "phone_admissions",
    "phone_channel_admin_status",
    "phone_contact_status",
    "remove_phone_contact",
    "set_phone_channel_consent",
    "start_phone_verification",
    "template_for_intent",
    "tenant_phone_channel_enabled",
]
