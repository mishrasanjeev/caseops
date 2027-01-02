"""Email OTP verification for self-serve workspace creation (BUG-107).

Issues 6-digit single-use numeric OTP challenges backed by
``WorkspaceRegistrationOtp``, enforces resend cooldowns and attempt limits,
delivers codes via SendGrid, and atomically consumes a verified challenge
when ``POST /api/billing/trials`` completes workspace registration.
"""

from __future__ import annotations

import hashlib
import hmac
import math
import secrets
from datetime import UTC, datetime, timedelta
from typing import Literal
from uuid import uuid4

from fastapi import HTTPException, status
from pydantic import BaseModel, EmailStr, Field, field_validator
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from caseops_api.core.settings import get_settings, is_non_local_env
from caseops_api.db.models import (
    BillingEnrollment,
    Company,
    User,
    WorkspaceRegistrationOtp,
)
from caseops_api.services.field_validation import (
    validate_person_or_org_name,
    validate_workspace_slug,
)
from caseops_api.services.saas_billing import FREE_TRIAL_DOMAIN_EXEMPTIONS
from caseops_api.services.sendgrid_transport import _send_via_sendgrid

OTP_TTL_SECONDS = 600
OTP_RESEND_COOLDOWN_SECONDS = 45
OTP_MAX_ATTEMPTS = 5
OTP_VERIFIED_GRACE_SECONDS = 900


def _utcnow() -> datetime:
    return datetime.now(UTC)


def _as_utc(value: datetime) -> datetime:
    return value if value.tzinfo is not None else value.replace(tzinfo=UTC)


def _hash_otp(*, challenge_id: str, email: str, company_slug: str, otp_code: str) -> str:
    secret = get_settings().auth_secret.encode()
    message = f"{challenge_id}:{email.lower()}:{company_slug.lower()}:{otp_code}".encode()
    return hmac.new(secret, message, hashlib.sha256).hexdigest()


class WorkspaceOtpSendRequest(BaseModel):
    company_name: str = Field(min_length=2, max_length=255)
    company_slug: str = Field(min_length=2, max_length=80)
    company_type: Literal["law_firm", "corporate_legal", "solo"] = "law_firm"
    owner_full_name: str = Field(min_length=2, max_length=255)
    owner_email: EmailStr
    mobile: str | None = Field(default=None, max_length=40)
    gstin: str | None = Field(default=None, max_length=20)

    @field_validator("company_name")
    @classmethod
    def check_company_name(cls, value: str) -> str:
        result = validate_person_or_org_name(
            value,
            field_label="Firm / organisation name",
            required=True,
            min_length=2,
            max_length=255,
        )
        assert result is not None
        return result

    @field_validator("company_slug")
    @classmethod
    def check_company_slug(cls, value: str) -> str:
        return validate_workspace_slug(value)

    @field_validator("owner_full_name")
    @classmethod
    def check_owner_full_name(cls, value: str) -> str:
        result = validate_person_or_org_name(
            value,
            field_label="Full name",
            required=True,
            min_length=2,
            max_length=255,
        )
        assert result is not None
        return result


class WorkspaceOtpSendResponse(BaseModel):
    challenge_id: str
    email: str
    expires_in_seconds: int = Field(ge=1)
    resend_after_seconds: int = Field(ge=0)
    delivered: bool = True
    debug_otp: str | None = None


class WorkspaceOtpVerifyRequest(BaseModel):
    challenge_id: str = Field(min_length=1, max_length=36)
    email: EmailStr
    otp_code: str = Field(min_length=6, max_length=6, pattern=r"^[0-9]{6}$")


class WorkspaceOtpVerifyResponse(BaseModel):
    challenge_id: str
    verified: bool = True
    verified_at: datetime


def _assert_workspace_registration_available(
    session: Session,
    *,
    company_slug: str,
    owner_email: str,
    mobile: str | None = None,
    gstin: str | None = None,
) -> None:
    normalized_slug = company_slug.strip().lower()
    normalized_email = owner_email.strip().lower()

    existing_company = session.scalar(
        select(Company.id).where(Company.slug == normalized_slug).limit(1)
    )
    if existing_company is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A workspace with this address already exists. Choose another.",
        )

    existing_user = session.scalar(
        select(User.id).where(func.lower(User.email) == normalized_email).limit(1)
    )
    if existing_user is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists.",
        )

    domain = normalized_email.rsplit("@", 1)[-1] if "@" in normalized_email else ""
    cleaned_mobile = (mobile or "").strip() or None
    cleaned_gstin = (gstin or "").strip().upper() or None
    filters = [func.lower(BillingEnrollment.contact_email) == normalized_email]
    if domain and domain not in FREE_TRIAL_DOMAIN_EXEMPTIONS:
        filters.append(func.lower(BillingEnrollment.contact_email).like(f"%@{domain}"))
    if cleaned_mobile:
        filters.append(BillingEnrollment.contact_mobile == cleaned_mobile)
    if cleaned_gstin:
        filters.append(func.upper(BillingEnrollment.gstin) == cleaned_gstin)

    existing_trial = session.scalar(
        select(BillingEnrollment.id)
        .where(
            BillingEnrollment.status == "trial_started",
            or_(*filters),
        )
        .limit(1)
    )
    if existing_trial is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A trial already exists for this email domain, mobile, or GSTIN.",
        )


def send_workspace_registration_otp(
    session: Session,
    *,
    payload: WorkspaceOtpSendRequest,
) -> WorkspaceOtpSendResponse:
    """Validate workspace registration details and issue a 6-digit email OTP."""

    normalized_email = str(payload.owner_email).strip().lower()
    normalized_slug = payload.company_slug.strip().lower()
    _assert_workspace_registration_available(
        session,
        company_slug=normalized_slug,
        owner_email=normalized_email,
        mobile=payload.mobile,
        gstin=payload.gstin,
    )

    now = _utcnow()
    latest = session.scalar(
        select(WorkspaceRegistrationOtp)
        .where(
            WorkspaceRegistrationOtp.email == normalized_email,
            WorkspaceRegistrationOtp.company_slug == normalized_slug,
            WorkspaceRegistrationOtp.consumed_at.is_(None),
        )
        .order_by(WorkspaceRegistrationOtp.created_at.desc())
        .limit(1)
    )
    if latest is not None:
        resend_at = _as_utc(latest.resend_available_at)
        if resend_at > now:
            remaining = max(1, math.ceil((resend_at - now).total_seconds()))
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=(
                    f"Please wait {remaining} seconds before requesting "
                    "a new verification code."
                ),
                headers={"Retry-After": str(remaining)},
            )

    challenge_id = str(uuid4())
    otp_code = f"{secrets.randbelow(1_000_000):06d}"
    otp_hash = _hash_otp(
        challenge_id=challenge_id,
        email=normalized_email,
        company_slug=normalized_slug,
        otp_code=otp_code,
    )
    row = WorkspaceRegistrationOtp(
        id=challenge_id,
        email=normalized_email,
        company_slug=normalized_slug,
        otp_hash=otp_hash,
        expires_at=now + timedelta(seconds=OTP_TTL_SECONDS),
        resend_available_at=now + timedelta(seconds=OTP_RESEND_COOLDOWN_SECONDS),
        attempts=0,
        max_attempts=OTP_MAX_ATTEMPTS,
    )
    session.add(row)
    session.flush()

    settings = get_settings()
    debug_allowed = not is_non_local_env(settings.env)
    sendgrid_ready = bool(settings.sendgrid_api_key and settings.sendgrid_sender_email)
    if sendgrid_ready:
        from caseops_api.services.email_branding import render_branded_email_html

        otp_subject = "Your CaseOps workspace verification code"
        otp_minutes = OTP_TTL_SECONDS // 60
        otp_html = render_branded_email_html(
            subject=otp_subject,
            badge="Email Verification",
            tone="brand",
            heading="Verify your email to create your workspace",
            paragraphs=[
                f"Hello {payload.owner_full_name},",
                f"Enter this 6-digit verification code to complete creating the "
                f"{payload.company_name} workspace on CaseOps.",
            ],
            code_box=otp_code,
            code_caption=f"This code expires in {otp_minutes} minutes.",
            show_mobile_hint=False,
            security_note=(
                "If you did not request this verification code, you can safely ignore this email."
            ),
        )
        from caseops_api.services.email_branding import call_with_supported_kwargs

        delivered, _, error = call_with_supported_kwargs(
            _send_via_sendgrid,
            to_email=normalized_email,
            recipient_name=payload.owner_full_name,
            subject=otp_subject,
            body_text=(
                f"Hello {payload.owner_full_name},\n\n"
                f"Your 6-digit verification code to create the {payload.company_name} "
                f"CaseOps workspace is: {otp_code}\n\n"
                f"This code expires in {otp_minutes} minutes. "
                "If you did not request this code, you can safely ignore this email."
            ),
            body_html=otp_html,
            custom_args={"purpose": "workspace_registration_otp"},
        )
        if not delivered and not debug_allowed:
            session.rollback()
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Could not send verification email right now. Please try again.",
            )
    elif not debug_allowed:
        session.rollback()
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Email verification delivery is unavailable right now. Please contact support.",
        )

    session.commit()
    return WorkspaceOtpSendResponse(
        challenge_id=row.id,
        email=normalized_email,
        expires_in_seconds=OTP_TTL_SECONDS,
        resend_after_seconds=OTP_RESEND_COOLDOWN_SECONDS,
        delivered=True,
        debug_otp=otp_code if debug_allowed else None,
    )


def verify_workspace_registration_otp(
    session: Session,
    *,
    payload: WorkspaceOtpVerifyRequest,
) -> WorkspaceOtpVerifyResponse:
    """Verify a 6-digit email OTP challenge and mark it ready for workspace creation."""

    normalized_email = str(payload.email).strip().lower()
    row = session.scalar(
        select(WorkspaceRegistrationOtp).where(
            WorkspaceRegistrationOtp.id == payload.challenge_id,
        )
    )
    if row is None or row.email != normalized_email:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or expired verification code. Please request a new code.",
        )
    if row.consumed_at is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This verification code has already been used.",
        )

    now = _utcnow()
    if _as_utc(row.expires_at) <= now:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Verification code has expired. Please request a new code.",
        )
    if row.attempts >= row.max_attempts:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many invalid verification attempts. Please request a new code.",
        )

    expected_hash = _hash_otp(
        challenge_id=row.id,
        email=row.email,
        company_slug=row.company_slug,
        otp_code=payload.otp_code.strip(),
    )
    if not hmac.compare_digest(row.otp_hash, expected_hash):
        row.attempts += 1
        session.add(row)
        session.commit()
        remaining = max(0, row.max_attempts - row.attempts)
        if remaining == 0:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many invalid verification attempts. Please request a new code.",
            )
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid verification code. {remaining} attempts remaining.",
        )

    if row.verified_at is None:
        row.verified_at = now
        session.add(row)
        session.commit()
    return WorkspaceOtpVerifyResponse(
        challenge_id=row.id,
        verified=True,
        verified_at=_as_utc(row.verified_at),
    )


def has_pending_workspace_otp(
    session: Session,
    *,
    email: str,
    company_slug: str,
) -> bool:
    normalized_email = email.strip().lower()
    normalized_slug = company_slug.strip().lower()
    existing_id = session.scalar(
        select(WorkspaceRegistrationOtp.id)
        .where(
            WorkspaceRegistrationOtp.consumed_at.is_(None),
            or_(
                WorkspaceRegistrationOtp.email == normalized_email,
                WorkspaceRegistrationOtp.company_slug == normalized_slug,
            ),
        )
        .limit(1)
    )
    return existing_id is not None


def consume_workspace_registration_otp(
    session: Session,
    *,
    challenge_id: str,
    email: str,
    company_slug: str,
    otp_code: str | None = None,
) -> WorkspaceRegistrationOtp:
    """Lock and consume a verified OTP challenge before creating the workspace."""

    normalized_email = email.strip().lower()
    normalized_slug = company_slug.strip().lower()
    row = session.scalar(
        select(WorkspaceRegistrationOtp)
        .where(WorkspaceRegistrationOtp.id == challenge_id)
        .with_for_update()
    )
    if row is None or row.email != normalized_email or row.company_slug != normalized_slug:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Email OTP verification does not match these workspace details.",
        )
    if row.consumed_at is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This workspace registration has already been completed.",
        )

    now = _utcnow()
    if row.verified_at is None:
        if otp_code:
            if _as_utc(row.expires_at) <= now:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Verification code has expired. Please request a new code.",
                )
            if row.attempts >= row.max_attempts:
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Too many invalid verification attempts. Please request a new code.",
                )
            expected_hash = _hash_otp(
                challenge_id=row.id,
                email=row.email,
                company_slug=row.company_slug,
                otp_code=otp_code.strip(),
            )
            if not hmac.compare_digest(row.otp_hash, expected_hash):
                row.attempts += 1
                session.add(row)
                session.commit()
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=(
                        "Invalid verification code. "
                        "Please check the 6-digit code and try again."
                    ),
                )
            row.verified_at = now
        else:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Please verify your work email OTP before creating the workspace.",
            )

    verified_deadline = max(
        _as_utc(row.expires_at),
        _as_utc(row.verified_at) + timedelta(seconds=OTP_VERIFIED_GRACE_SECONDS),
    )
    if now > verified_deadline:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Email verification has expired. Please request a new verification code.",
        )

    row.consumed_at = now
    session.add(row)
    session.flush()
    return row


def enforce_trial_otp_if_required(
    session: Session,
    *,
    email: str,
    company_slug: str,
    otp_challenge_id: str | None,
    otp_code: str | None,
) -> WorkspaceRegistrationOtp | None:
    """Enforce OTP verification in production/staging and whenever an OTP flow was initiated."""

    required = (
        is_non_local_env(get_settings().env)
        or otp_challenge_id is not None
        or otp_code is not None
        or has_pending_workspace_otp(session, email=email, company_slug=company_slug)
    )
    if not required:
        return None
    if not otp_challenge_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Email OTP verification is required before creating a workspace.",
        )
    return consume_workspace_registration_otp(
        session,
        challenge_id=otp_challenge_id,
        email=email,
        company_slug=company_slug,
        otp_code=otp_code,
    )


__all__ = [
    "OTP_MAX_ATTEMPTS",
    "OTP_RESEND_COOLDOWN_SECONDS",
    "OTP_TTL_SECONDS",
    "WorkspaceOtpSendRequest",
    "WorkspaceOtpSendResponse",
    "WorkspaceOtpVerifyRequest",
    "WorkspaceOtpVerifyResponse",
    "consume_workspace_registration_otp",
    "enforce_trial_otp_if_required",
    "has_pending_workspace_otp",
    "send_workspace_registration_otp",
    "verify_workspace_registration_otp",
]
