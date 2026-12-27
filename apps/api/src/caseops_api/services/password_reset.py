"""Ultra-simple, anti-enumeration password reset via Email (code + link) and WhatsApp."""

from __future__ import annotations

import hmac
import re
import secrets
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from uuid import uuid4

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from caseops_api.core.automated_test_context import paid_providers_blocked_for_request
from caseops_api.core.password_policy import WeakPasswordError, enforce_password_policy
from caseops_api.core.security import hash_password
from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    AccountSetupTokenPurpose,
    AuditActorType,
    AuditResult,
    Company,
    CompanyMembership,
    EmployeeProfile,
    NotificationPhoneContact,
    PasswordResetChallenge,
    User,
)
from caseops_api.schemas.employees import (
    PasswordResetCompleteChallengeRequest,
    PasswordResetOptionsResponse,
    PasswordResetStartRequest,
    PasswordResetStartResponse,
    PasswordResetStatusResponse,
)
from caseops_api.schemas.phone_channels import PhoneTemplateMessage
from caseops_api.services.assignment_memberships import (
    lock_company_memberships_for_assignment,
    lock_user_for_membership_deactivation,
)
from caseops_api.services.audit import record_audit
from caseops_api.services.phone_notifications import normalize_phone_number, phone_fingerprint
from caseops_api.services.phone_providers import (
    phone_channel_readiness,
    send_phone_template,
    whatsapp_verification_mode,
)
from caseops_api.services.session_context import SessionContext

PASSWORD_RESET_CHALLENGE_TTL = timedelta(minutes=10)
PASSWORD_RESET_MAX_ATTEMPTS = 5


def _now() -> datetime:
    return datetime.now(UTC)


def _as_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def _hmac_hex(prefix: str, value: str) -> str:
    secret = get_settings().auth_secret.encode("utf-8")
    return hmac.new(secret, f"{prefix}|{value}".encode(), sha256).hexdigest()


def _destination_ref(channel: str, normalized_destination: str) -> str:
    return _hmac_hex(f"pwd-reset-dest:{channel}", normalized_destination)


def _challenge_code_hash(challenge_id: str, code: str, *, mode: str = "outbound") -> str:
    return _hmac_hex(f"pwd-reset-code:{mode}:{challenge_id}", code)


def _poll_key_hash(poll_key: str) -> str:
    return sha256(poll_key.encode("utf-8")).hexdigest()


def password_reset_options() -> PasswordResetOptionsResponse:
    wa_ready = phone_channel_readiness("whatsapp").ready
    wa_mode = whatsapp_verification_mode() if wa_ready else "unconfigured"
    resolved_mode: str | None = None
    if wa_mode == "outbound_otp":
        resolved_mode = "outbound_code"
    elif wa_mode == "inbound_message":
        resolved_mode = "inbound_whatsapp"
    return PasswordResetOptionsResponse(
        email_enabled=True,
        whatsapp_enabled=wa_ready and resolved_mode is not None,
        whatsapp_mode=resolved_mode,  # type: ignore[arg-type]
    )


def _resolve_membership_by_email(
    session: Session,
    *,
    email: str,
    company_slug: str | None,
) -> tuple[Company, CompanyMembership] | None:
    normalized_email = email.strip().lower()
    stmt = (
        select(CompanyMembership)
        .options(
            joinedload(CompanyMembership.company),
            joinedload(CompanyMembership.user),
            joinedload(CompanyMembership.employee_profile),
        )
        .join(Company, Company.id == CompanyMembership.company_id)
        .join(User, User.id == CompanyMembership.user_id)
        .outerjoin(EmployeeProfile, EmployeeProfile.membership_id == CompanyMembership.id)
        .where(
            Company.is_active.is_(True),
            CompanyMembership.is_active.is_(True),
            User.is_active.is_(True),
            User.email == normalized_email,
        )
        .order_by(
            EmployeeProfile.last_login_at.desc().nulls_last(),
            CompanyMembership.created_at.asc(),
        )
    )
    if company_slug and company_slug.strip():
        stmt = stmt.where(Company.slug == company_slug.strip().lower())
    membership = session.scalar(stmt)
    if membership is None or membership.company is None:
        return None
    return membership.company, membership


def _resolve_membership_by_whatsapp(
    session: Session,
    *,
    phone_e164: str,
    company_slug: str | None,
) -> tuple[Company, CompanyMembership] | None:
    stmt = (
        select(CompanyMembership)
        .options(
            joinedload(CompanyMembership.company),
            joinedload(CompanyMembership.user),
            joinedload(CompanyMembership.employee_profile),
        )
        .join(
            NotificationPhoneContact,
            (NotificationPhoneContact.company_id == CompanyMembership.company_id)
            & (NotificationPhoneContact.membership_id == CompanyMembership.id),
        )
        .join(Company, Company.id == CompanyMembership.company_id)
        .join(User, User.id == CompanyMembership.user_id)
        .where(
            NotificationPhoneContact.phone_number == phone_e164,
            NotificationPhoneContact.verified_at.is_not(None),
            Company.is_active.is_(True),
            CompanyMembership.is_active.is_(True),
            User.is_active.is_(True),
        )
        .order_by(
            NotificationPhoneContact.is_primary.desc(),
            NotificationPhoneContact.verified_at.desc(),
            CompanyMembership.created_at.asc(),
        )
    )
    if company_slug and company_slug.strip():
        stmt = stmt.where(Company.slug == company_slug.strip().lower())
    membership = session.scalar(stmt)
    if membership is None or membership.company is None:
        return None
    return membership.company, membership


def start_password_reset_challenge(
    session: Session,
    *,
    payload: PasswordResetStartRequest,
) -> PasswordResetStartResponse:
    from caseops_api.services.employees import _debug_tokens_allowed, _issue_account_token

    now = _now()
    expires_at = now + PASSWORD_RESET_CHALLENGE_TTL
    challenge_id = str(uuid4())
    poll_key = secrets.token_urlsafe(24)
    code = f"{secrets.randbelow(1_000_000):06d}"

    if payload.channel == "whatsapp":
        if not payload.phone_number or not payload.phone_number.strip():
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Enter your verified WhatsApp mobile number.",
            )
        phone = normalize_phone_number(payload.phone_number)
        readiness = phone_channel_readiness("whatsapp")
        wa_mode = whatsapp_verification_mode()
        if not readiness.ready or wa_mode == "unconfigured":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="WhatsApp password reset is not available yet. Please reset using Email.",
            )
        resolved = _resolve_membership_by_whatsapp(
            session,
            phone_e164=phone,
            company_slug=payload.company_slug,
        )
        company = resolved[0] if resolved is not None else None
        membership = resolved[1] if resolved is not None else None
        verification_mode = "inbound_whatsapp" if wa_mode == "inbound_message" else "outbound_code"
        challenge = PasswordResetChallenge(
            id=challenge_id,
            company_id=company.id if company is not None else None,
            user_id=membership.user.id if membership is not None else None,
            membership_id=membership.id if membership is not None else None,
            channel="whatsapp",
            verification_mode=verification_mode,
            destination_ref=_destination_ref("whatsapp", phone),
            code_hash=_challenge_code_hash(
                challenge_id,
                code,
                mode="inbound" if verification_mode == "inbound_whatsapp" else "outbound",
            ),
            poll_key_hash=_poll_key_hash(poll_key),
            attempts=0,
            expires_at=expires_at,
            created_at=now,
        )
        session.add(challenge)
        if company is not None and membership is not None:
            record_audit(
                session,
                company_id=company.id,
                actor_type=AuditActorType.SYSTEM,
                actor_label="password-reset",
                action="employee.password_reset.whatsapp_requested",
                target_type="employee",
                target_id=membership.id,
                result=AuditResult.SUCCESS,
                metadata={
                    "challenge_id": challenge_id,
                    "mode": verification_mode,
                    "phone_ref": phone_fingerprint(phone),
                },
            )
        session.commit()

        if verification_mode == "inbound_whatsapp":
            business_phone = str(get_settings().whatsapp_business_phone_e164 or "").strip() or None
            digits = re.sub(r"\D", "", business_phone or "")
            wa_url = f"https://wa.me/{digits}?text=RESET%20{code}" if digits else None
            return PasswordResetStartResponse(
                delivered=True,
                channel="whatsapp",
                verification_mode="inbound_whatsapp",
                challenge_id=challenge_id,
                poll_key=poll_key,
                expires_at=expires_at,
                whatsapp_code=code,
                whatsapp_url=wa_url,
                whatsapp_display_number=business_phone,
            )

        if membership is not None and not paid_providers_blocked_for_request():
            message = PhoneTemplateMessage(
                channel="whatsapp",
                to=phone,
                template="otp",
                variables=(code,),
                idempotency_key=sha256(f"pwdreset|{challenge_id}".encode()).hexdigest(),
            )
            try:
                send_phone_template(message)
            except Exception:  # noqa: BLE001 - anti-enumeration: never expose delivery errors
                pass
        return PasswordResetStartResponse(
            delivered=True,
            channel="whatsapp",
            verification_mode="outbound_code",
            challenge_id=challenge_id,
            poll_key=poll_key,
            expires_at=expires_at,
            debug_code=code if (_debug_tokens_allowed() and membership is not None) else None,
        )

    # Default channel: Email (sends both 6-digit code + 1-click reset link).
    if not payload.email:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Enter your work email address.",
        )
    normalized_email = str(payload.email).strip().lower()
    resolved = _resolve_membership_by_email(
        session,
        email=normalized_email,
        company_slug=payload.company_slug,
    )
    company = resolved[0] if resolved is not None else None
    membership = resolved[1] if resolved is not None else None
    debug_token: str | None = None
    debug_code: str | None = None

    challenge = PasswordResetChallenge(
        id=challenge_id,
        company_id=company.id if company is not None else None,
        user_id=membership.user.id if membership is not None else None,
        membership_id=membership.id if membership is not None else None,
        channel="email",
        verification_mode="outbound_code",
        destination_ref=_destination_ref("email", normalized_email),
        code_hash=_challenge_code_hash(challenge_id, code, mode="outbound"),
        poll_key_hash=_poll_key_hash(poll_key),
        attempts=0,
        expires_at=expires_at,
        created_at=now,
    )
    session.add(challenge)
    if company is not None and membership is not None:
        issued = _issue_account_token(
            session,
            company=company,
            membership=membership,
            purpose=AccountSetupTokenPurpose.PASSWORD_RESET,
            created_by_membership_id=None,
            actor_context=None,
            reset_code=code,
        )
        if _debug_tokens_allowed():
            debug_token = issued.token
            debug_code = code
    session.commit()
    return PasswordResetStartResponse(
        delivered=True,
        channel="email",
        verification_mode="outbound_code",
        challenge_id=challenge_id,
        poll_key=poll_key,
        expires_at=expires_at,
        debug_token=debug_token,
        debug_code=debug_code,
    )


def verify_inbound_whatsapp_password_reset(
    session: Session,
    *,
    sender_e164: str,
    code: str,
) -> bool:
    """Verify an inbound ``RESET <code>`` WhatsApp message from the user's handset."""

    now = _now()
    dest_ref = _destination_ref("whatsapp", sender_e164)
    rows = list(
        session.scalars(
            select(PasswordResetChallenge)
            .where(
                PasswordResetChallenge.destination_ref == dest_ref,
                PasswordResetChallenge.channel == "whatsapp",
                PasswordResetChallenge.verification_mode == "inbound_whatsapp",
                PasswordResetChallenge.used_at.is_(None),
                PasswordResetChallenge.verified_at.is_(None),
                PasswordResetChallenge.company_id.is_not(None),
                PasswordResetChallenge.user_id.is_not(None),
                PasswordResetChallenge.membership_id.is_not(None),
            )
            .with_for_update()
        ).all()
    )
    eligible = [
        row
        for row in rows
        if row.attempts < PASSWORD_RESET_MAX_ATTEMPTS
        and (exp := _as_utc(row.expires_at)) is not None
        and exp > now
    ]
    matched = [
        row
        for row in eligible
        if hmac.compare_digest(
            row.code_hash,
            _challenge_code_hash(row.id, code, mode="inbound"),
        )
    ]
    if matched:
        for row in matched:
            row.verified_at = now
            row.attempts = 0
            session.add(row)
            if row.company_id and row.membership_id:
                record_audit(
                    session,
                    company_id=row.company_id,
                    actor_type=AuditActorType.SYSTEM,
                    actor_label="whatsapp-webhook",
                    action="employee.password_reset.whatsapp_verified",
                    target_type="employee",
                    target_id=row.membership_id,
                    result=AuditResult.SUCCESS,
                    metadata={
                        "challenge_id": row.id,
                        "phone_ref": phone_fingerprint(sender_e164),
                    },
                )
        return True
    for row in eligible:
        row.attempts += 1
        session.add(row)
    return False


def get_password_reset_challenge_status(
    session: Session,
    *,
    challenge_id: str,
    poll_key: str,
) -> PasswordResetStatusResponse:
    row = session.scalar(
        select(PasswordResetChallenge).where(PasswordResetChallenge.id == challenge_id)
    )
    if row is None or not hmac.compare_digest(row.poll_key_hash, _poll_key_hash(poll_key)):
        return PasswordResetStatusResponse(status="expired")
    expires_at = _as_utc(row.expires_at)
    if row.used_at is not None or expires_at is None or expires_at <= _now():
        return PasswordResetStatusResponse(status="expired")
    if row.verified_at is not None and row.user_id is not None and row.membership_id is not None:
        return PasswordResetStatusResponse(status="verified", expires_at=expires_at)
    return PasswordResetStatusResponse(status="pending", expires_at=expires_at)


def complete_password_reset_challenge(
    session: Session,
    *,
    payload: PasswordResetCompleteChallengeRequest,
) -> SessionContext:
    from caseops_api.services.employees import _get_or_create_profile

    try:
        enforce_password_policy(payload.password)
    except WeakPasswordError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc

    row = session.scalar(
        select(PasswordResetChallenge)
        .where(PasswordResetChallenge.id == payload.challenge_id)
        .with_for_update()
    )
    invalid_exc = HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail="This reset code is invalid or expired. Please request a new one.",
    )
    if row is None or not hmac.compare_digest(row.poll_key_hash, _poll_key_hash(payload.poll_key)):
        raise invalid_exc
    now = _now()
    expires_at = _as_utc(row.expires_at)
    if row.used_at is not None or expires_at is None or expires_at <= now:
        raise invalid_exc
    if row.attempts >= PASSWORD_RESET_MAX_ATTEMPTS:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many incorrect attempts. Please request a new reset code.",
        )

    if row.verification_mode == "inbound_whatsapp":
        if row.verified_at is None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    "Waiting for your WhatsApp verification message. "
                    "Send the message on WhatsApp first."
                ),
            )
    else:
        if not payload.code:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Enter the 6-digit reset code.",
            )
        if not hmac.compare_digest(
            row.code_hash,
            _challenge_code_hash(row.id, payload.code, mode="outbound"),
        ):
            row.attempts += 1
            session.add(row)
            session.commit()
            raise invalid_exc

    if not row.company_id or not row.membership_id or not row.user_id:
        row.attempts += 1
        session.add(row)
        session.commit()
        raise invalid_exc

    row.used_at = now
    session.add(row)
    session.flush()

    membership = lock_company_memberships_for_assignment(
        session,
        company_id=row.company_id,
        membership_ids=(row.membership_id,),
    ).get(row.membership_id)
    if membership is None or not membership.is_active or not membership.user.is_active:
        session.rollback()
        raise invalid_exc
    lock_user_for_membership_deactivation(session, membership=membership)
    if not membership.is_active or not membership.user.is_active:
        session.rollback()
        raise invalid_exc

    profile = _get_or_create_profile(session, membership=membership)
    membership.user.password_hash = hash_password(payload.password)
    membership.user.sessions_valid_after = now
    membership.sessions_valid_after = now
    profile.force_password_change = False
    profile.updated_at = now
    session.flush()
    record_audit(
        session,
        company_id=membership.company_id,
        actor_type=AuditActorType.SYSTEM,
        actor_label=f"employee:{membership.user.email}",
        action="employee.password_reset.completed",
        target_type="employee",
        target_id=membership.id,
        result=AuditResult.SUCCESS,
        metadata={
            "challenge_id": row.id,
            "channel": row.channel,
            "verification_mode": row.verification_mode,
        },
    )
    session.commit()
    session.refresh(membership)
    session.refresh(membership.company)
    session.refresh(membership.user)
    return SessionContext(
        company=membership.company,
        user=membership.user,
        membership=membership,
    )


__all__ = [
    "PASSWORD_RESET_CHALLENGE_TTL",
    "PASSWORD_RESET_MAX_ATTEMPTS",
    "complete_password_reset_challenge",
    "get_password_reset_challenge_status",
    "password_reset_options",
    "start_password_reset_challenge",
    "verify_inbound_whatsapp_password_reset",
]
