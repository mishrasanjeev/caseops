"""Leaf helpers and inbound WhatsApp matcher for password reset challenges.

Kept strictly independent of ``employees`` and ``phone_notifications`` so
``phone_notifications`` webhooks can verify ``RESET <code>`` challenges without
introducing a transitive dependency cycle into ``employees`` or IP workflows.
"""

from __future__ import annotations

import hmac
from datetime import UTC, datetime, timedelta
from hashlib import sha256

from sqlalchemy import select
from sqlalchemy.orm import Session

from caseops_api.core.settings import get_settings
from caseops_api.db.models import AuditActorType, AuditResult, PasswordResetChallenge
from caseops_api.services.audit import record_audit

PASSWORD_RESET_CHALLENGE_TTL = timedelta(minutes=10)
PASSWORD_RESET_MAX_ATTEMPTS = 5


def challenge_now() -> datetime:
    return datetime.now(UTC)


def challenge_as_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def challenge_hmac_hex(prefix: str, value: str) -> str:
    secret = get_settings().auth_secret.encode("utf-8")
    return hmac.new(secret, f"{prefix}|{value}".encode(), sha256).hexdigest()


def challenge_destination_ref(channel: str, normalized_destination: str) -> str:
    return challenge_hmac_hex(f"pwd-reset-dest:{channel}", normalized_destination)


def challenge_code_hash(challenge_id: str, code: str, *, mode: str = "outbound") -> str:
    return challenge_hmac_hex(f"pwd-reset-code:{mode}:{challenge_id}", code)


def challenge_poll_key_hash(poll_key: str) -> str:
    return challenge_hmac_hex("pwd-reset-poll", poll_key)


def verify_inbound_whatsapp_password_reset(
    session: Session,
    *,
    sender_e164: str,
    code: str,
) -> bool:
    """Verify an inbound ``RESET <code>`` WhatsApp message from the user's handset."""

    now = challenge_now()
    dest_ref = challenge_destination_ref("whatsapp", sender_e164)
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
        and (exp := challenge_as_utc(row.expires_at)) is not None
        and exp > now
    ]
    matched = [
        row
        for row in eligible
        if hmac.compare_digest(
            row.code_hash,
            challenge_code_hash(row.id, code, mode="inbound"),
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
                        "phone_ref": f"wa:{dest_ref[:12]}",
                    },
                )
        return True
    for row in eligible:
        row.attempts += 1
        session.add(row)
    return False


__all__ = [
    "PASSWORD_RESET_CHALLENGE_TTL",
    "PASSWORD_RESET_MAX_ATTEMPTS",
    "challenge_as_utc",
    "challenge_code_hash",
    "challenge_destination_ref",
    "challenge_hmac_hex",
    "challenge_now",
    "challenge_poll_key_hash",
    "verify_inbound_whatsapp_password_reset",
]
