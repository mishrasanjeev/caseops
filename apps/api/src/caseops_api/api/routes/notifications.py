"""Notification admin surface + SendGrid event webhook (BUG-013).

Two endpoints:

- ``POST /api/webhooks/sendgrid/events`` — receives the event batch
  SendGrid POSTs after each send. Updates ``hearing_reminders``
  rows from ``sent`` → ``delivered`` / ``failed`` by matching
  ``X-Message-Id`` we captured on send.
- ``GET /api/admin/notifications`` — tenancy-scoped paged list of
  reminder rows for the matter-ops / admin dashboard.
"""

from __future__ import annotations

import json
import logging
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, status
from fastapi.responses import PlainTextResponse
from starlette.concurrency import run_in_threadpool

from caseops_api.api.dependencies import (
    DbSession,
    require_capability,
)
from caseops_api.core.settings import get_settings, is_non_local_env
from caseops_api.schemas.calendar import (
    NotificationRuleCreateRequest,
    NotificationRuleListResponse,
    NotificationRuleRecord,
    NotificationRuleUpdateRequest,
)
from caseops_api.schemas.notification_preferences import (
    NotificationPreferenceResponse,
    NotificationPreferenceUpdateRequest,
)
from caseops_api.schemas.phone_channels import (
    PhoneChannelAdminResponse,
    PhoneConsentRequest,
    PhoneContactStatusResponse,
    PhoneTestMessageRequest,
    PhoneTestMessageResponse,
    PhoneVerificationConfirmRequest,
    PhoneVerificationStartRequest,
)
from caseops_api.services.assignment_memberships import (
    lock_company_memberships_for_assignment,
)
from caseops_api.services.notification_delivery import (
    enqueue_notification_delivery_intent,
)
from caseops_api.services.notification_preferences import (
    notification_preferences,
    update_tenant_notification_preferences,
    update_user_notification_preferences,
)
from caseops_api.services.notification_rules import (
    create_notification_rule,
    delete_notification_rule,
    list_notification_rules,
    update_notification_rule,
)
from caseops_api.services.notifications_admin import (
    EmailSuppressionRecord,
    HearingReminderListResponse,
    HearingReminderRecord,
    NotificationIntentRecord,
    NotificationMetrics,
    NotificationRecoveryPreview,
    NotificationRecoveryRequest,
    NotificationTestResponse,
    PersistedUTCTimestamp,
    SuppressionRecoveryRequest,
    WebhookAckResponse,
    _aware,
    _intent_record,
    apply_sendgrid_events,
    apply_whatsapp_webhook_events,
    list_workspace_notifications,
    preview_admin_notification_recovery,
    recover_admin_notification_intent,
    recover_email_suppression,
    send_phone_test_message,
    send_self_service_test_notification,
)
from caseops_api.services.phone_notifications import (
    confirm_phone_verification,
    phone_channel_admin_status,
    phone_contact_status,
    remove_phone_contact,
    set_phone_channel_consent,
    start_phone_verification,
)
from caseops_api.services.session_context import SessionContext

logger = logging.getLogger(__name__)


webhook_router = APIRouter()
admin_router = APIRouter()
rules_router = APIRouter()
preferences_router = APIRouter()

MAX_WEBHOOK_BODY_BYTES = 1_048_576  # 1 MiB bounded webhook payload cap


async def _read_bounded_webhook_body(
    request: Request,
    *,
    max_bytes: int = MAX_WEBHOOK_BODY_BYTES,
) -> bytes:
    content_length = request.headers.get("content-length")
    if content_length is not None:
        stripped = content_length.strip()
        if stripped.isdigit() and int(stripped) > max_bytes:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail="Webhook payload exceeds maximum allowed size.",
            )
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > max_bytes:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail="Webhook payload exceeds maximum allowed size.",
            )
        body.extend(chunk)
    return bytes(body)


AdminContext = Annotated[SessionContext, Depends(require_capability("notifications:manage"))]
PreferenceContext = Annotated[SessionContext, Depends(require_capability("calendar:view"))]


# ---------------------------------------------------------------
# SendGrid event webhook — https://docs.sendgrid.com/for-developers/
# tracking-events/event
# ---------------------------------------------------------------


class WebhookConfigError(Exception):
    """Raised when the SendGrid webhook cannot be safely verified
    AND the env doesn't permit the unverified fallback. The route
    layer translates this into a 503 so a misconfigured prod cannot
    silently accept unsigned events."""


def _is_local_env() -> bool:
    return not is_non_local_env(get_settings().env)


def _verify_sendgrid_signature(
    body: bytes,
    signature: str | None,
    timestamp: str | None,
    public_key_b64: str | None,
) -> bool:
    """Verify SendGrid's ECDSA-signed webhook.

    P0-004 (2026-04-24, QG-NOTIF-003/-004) — fail closed outside
    local/test:

    - In local/test env, an unconfigured public key downgrades to
      "skip + warn" so dev work doesn't need a real ECDSA key.
    - In every other env (dev / staging / production), the absence
      of either ``CASEOPS_SENDGRID_WEBHOOK_PUBLIC_KEY`` or the
      ``cryptography`` library raises ``WebhookConfigError`` so the
      route returns 503. Silent fail-open is gone.
    """
    local = _is_local_env()
    if not public_key_b64:
        if local:
            logger.warning(
                "SendGrid webhook signature check SKIPPED in local env — "
                "set CASEOPS_SENDGRID_WEBHOOK_PUBLIC_KEY to enforce.",
            )
            return True
        logger.error(
            "SendGrid webhook signature key MISSING in non-local env — "
            "rejecting webhook to prevent silent fail-open.",
        )
        raise WebhookConfigError("SendGrid webhook public key is not configured.")
    if not signature or not timestamp:
        return False
    try:
        import base64

        from cryptography.exceptions import InvalidSignature
        from cryptography.hazmat.primitives import hashes, serialization
        from cryptography.hazmat.primitives.asymmetric import ec
    except ImportError as exc:
        if local:
            logger.warning(
                "cryptography lib unavailable in local env; skipping sig check",
            )
            return True
        logger.error(
            "cryptography lib unavailable in non-local env — "
            "rejecting webhook to prevent silent fail-open.",
        )
        raise WebhookConfigError(
            "cryptography lib is required to verify SendGrid signatures."
        ) from exc
    try:
        key_der = base64.b64decode(public_key_b64)
        public_key = serialization.load_der_public_key(key_der)
        payload = timestamp.encode("utf-8") + body
        sig_bytes = base64.b64decode(signature)
        public_key.verify(sig_bytes, payload, ec.ECDSA(hashes.SHA256()))
        return True
    except (ValueError, TypeError, InvalidSignature):
        return False


@webhook_router.post(
    "/sendgrid/events",
    response_model=WebhookAckResponse,
    summary="Receive SendGrid event-notification webhook",
)
async def sendgrid_events(
    request: Request,
    session: DbSession,
    signature: Annotated[str | None, Header(alias="X-Twilio-Email-Event-Webhook-Signature")] = None,
    timestamp: Annotated[str | None, Header(alias="X-Twilio-Email-Event-Webhook-Timestamp")] = None,
) -> WebhookAckResponse:
    body = await _read_bounded_webhook_body(request)
    settings = get_settings()
    try:
        valid = await run_in_threadpool(
            _verify_sendgrid_signature,
            body,
            signature,
            timestamp,
            settings.sendgrid_webhook_public_key,
        )
    except WebhookConfigError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=(
                "SendGrid webhook verification is not available in this "
                "environment. Configure CASEOPS_SENDGRID_WEBHOOK_PUBLIC_KEY "
                "and the cryptography dependency."
            ),
        ) from exc
    if not valid:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="SendGrid webhook signature verification failed.",
        )
    try:
        events = json.loads(body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Malformed event payload: {exc}",
        ) from exc
    if not isinstance(events, list):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Expected a JSON array of events.",
        )
    matched = await run_in_threadpool(apply_sendgrid_events, session, events)
    return WebhookAckResponse(accepted=len(events), matched=matched)


# ---------------------------------------------------------------
# Admin list — tenancy-scoped reminder dashboard
# ---------------------------------------------------------------


@admin_router.get(
    "/notifications",
    response_model=HearingReminderListResponse,
    summary="List hearing reminders for this workspace",
)
def list_admin_notifications(
    context: AdminContext,
    session: DbSession,
    status_filter: Annotated[
        Literal["all", "queued", "sent", "delivered", "failed", "cancelled"],
        "query",
    ] = "all",
    limit: int = 50,
) -> HearingReminderListResponse:
    return list_workspace_notifications(
        session,
        company_id=context.company.id,
        status_filter=status_filter,
        limit=limit,
    )


@preferences_router.post(
    "/test",
    response_model=NotificationTestResponse,
    summary="Create and deliver a safe self-service in-app test notification.",
)
def test_current_user_notification(
    context: PreferenceContext,
    session: DbSession,
) -> NotificationTestResponse:
    return send_self_service_test_notification(session, context=context)


@admin_router.post(
    "/notifications/suppressions/{suppression_id}/recover",
    response_model=EmailSuppressionRecord,
    summary="Recover a suppression while preserving its provider evidence.",
)
def recover_admin_suppression(
    suppression_id: str,
    payload: SuppressionRecoveryRequest,
    context: AdminContext,
    session: DbSession,
) -> EmailSuppressionRecord:
    return recover_email_suppression(
        session,
        context=context,
        suppression_id=suppression_id,
        payload=payload,
    )


@admin_router.get(
    "/notifications/intents/{intent_id}/recovery-preview",
    response_model=NotificationRecoveryPreview,
    summary="Preview a notification recovery without dispatching it.",
)
def preview_notification_recovery(
    intent_id: str,
    context: AdminContext,
    session: DbSession,
) -> NotificationRecoveryPreview:
    return preview_admin_notification_recovery(
        session,
        context=context,
        intent_id=intent_id,
    )


@admin_router.post(
    "/notifications/intents/{intent_id}/recover",
    response_model=NotificationTestResponse,
    summary="Create a versioned recovery intent after preview.",
)
def recover_notification_intent(
    intent_id: str,
    payload: NotificationRecoveryRequest,
    context: AdminContext,
    session: DbSession,
) -> NotificationTestResponse:
    return recover_admin_notification_intent(
        session,
        context=context,
        intent_id=intent_id,
        payload=payload,
        lock_memberships_fn=lock_company_memberships_for_assignment,
        enqueue_intent_fn=enqueue_notification_delivery_intent,
    )


@admin_router.get(
    "/notification-preferences",
    response_model=NotificationPreferenceResponse,
    summary="Read tenant and current-user notification preferences.",
)
def get_admin_notification_preferences(
    context: AdminContext,
    session: DbSession,
) -> NotificationPreferenceResponse:
    return notification_preferences(session, context=context)


@admin_router.patch(
    "/notification-preferences",
    response_model=NotificationPreferenceResponse,
    summary="Update tenant-level notification defaults and policy.",
)
def patch_admin_notification_preferences(
    context: AdminContext,
    session: DbSession,
    payload: NotificationPreferenceUpdateRequest,
) -> NotificationPreferenceResponse:
    return update_tenant_notification_preferences(
        session,
        context=context,
        payload=payload,
    )


@preferences_router.get(
    "",
    response_model=NotificationPreferenceResponse,
    summary="Read current user's notification preferences.",
)
def get_notification_preferences(
    context: PreferenceContext,
    session: DbSession,
) -> NotificationPreferenceResponse:
    return notification_preferences(session, context=context)


@preferences_router.patch(
    "",
    response_model=NotificationPreferenceResponse,
    summary="Update current user's notification opt-in/opt-out preferences.",
)
def patch_notification_preferences(
    context: PreferenceContext,
    session: DbSession,
    payload: NotificationPreferenceUpdateRequest,
) -> NotificationPreferenceResponse:
    return update_user_notification_preferences(
        session,
        context=context,
        payload=payload,
    )


@admin_router.get(
    "/notification-phone-channels",
    response_model=PhoneChannelAdminResponse,
    summary="SMS and WhatsApp readiness, workspace enablement and opted-in members.",
)
def get_admin_phone_channels(
    context: AdminContext,
    session: DbSession,
) -> PhoneChannelAdminResponse:
    return phone_channel_admin_status(session, context=context)


@preferences_router.get(
    "/phone",
    response_model=PhoneContactStatusResponse,
    summary="Read the current user's mobile number, verification and consent state.",
)
def get_phone_contact(
    context: PreferenceContext,
    session: DbSession,
) -> PhoneContactStatusResponse:
    return phone_contact_status(session, context=context)


@preferences_router.post(
    "/phone/verification",
    response_model=PhoneContactStatusResponse,
    summary="Send a one-time code to verify the current user's mobile number.",
)
def start_phone_contact_verification(
    context: PreferenceContext,
    session: DbSession,
    payload: PhoneVerificationStartRequest,
) -> PhoneContactStatusResponse:
    return start_phone_verification(session, context=context, payload=payload)


@preferences_router.post(
    "/phone/verification/confirm",
    response_model=PhoneContactStatusResponse,
    summary="Confirm the one-time code and mark the mobile number verified.",
)
def confirm_phone_contact_verification(
    context: PreferenceContext,
    session: DbSession,
    payload: PhoneVerificationConfirmRequest,
) -> PhoneContactStatusResponse:
    return confirm_phone_verification(session, context=context, payload=payload)


@preferences_router.post(
    "/phone/consent",
    response_model=PhoneContactStatusResponse,
    summary="Opt in to, or out of, SMS or WhatsApp reminders.",
)
def set_phone_contact_consent(
    context: PreferenceContext,
    session: DbSession,
    payload: PhoneConsentRequest,
) -> PhoneContactStatusResponse:
    return set_phone_channel_consent(session, context=context, payload=payload)


@preferences_router.post(
    "/phone/test",
    response_model=PhoneTestMessageResponse,
    summary=(
        "Send a guarded self-service SMS or WhatsApp template test to the current user's "
        "verified number."
    ),
)
def send_phone_contact_test(
    context: PreferenceContext,
    session: DbSession,
    payload: PhoneTestMessageRequest,
) -> PhoneTestMessageResponse:
    return send_phone_test_message(session, context=context, payload=payload)


@preferences_router.delete(
    "/phone",
    response_model=PhoneContactStatusResponse,
    summary="Remove the current user's mobile number(s) and stop phone reminders.",
)
def delete_phone_contact(
    context: PreferenceContext,
    session: DbSession,
    contact_id: Annotated[str | None, Query(max_length=36)] = None,
) -> PhoneContactStatusResponse:
    return remove_phone_contact(session, context=context, contact_id=contact_id)


@preferences_router.delete(
    "/phone/{contact_id}",
    response_model=PhoneContactStatusResponse,
    summary="Remove one specific mobile number while keeping other verified numbers.",
)
def delete_specific_phone_contact(
    contact_id: str,
    context: PreferenceContext,
    session: DbSession,
) -> PhoneContactStatusResponse:
    return remove_phone_contact(session, context=context, contact_id=contact_id)


def _verify_whatsapp_signature(body: bytes, signature: str | None) -> None:
    """Meta signs webhook bodies with HMAC-SHA256 of the app secret."""

    import hashlib
    import hmac

    secret = get_settings().whatsapp_app_secret
    if not secret:
        if _is_local_env():
            logger.warning("WhatsApp webhook signature check SKIPPED in local env.")
            return
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="WhatsApp webhook verification is not configured in this environment.",
        )
    expected = "sha256=" + hmac.new(secret.encode("utf-8"), body, hashlib.sha256).hexdigest()
    if not signature or not hmac.compare_digest(expected, signature.strip()):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="WhatsApp webhook signature verification failed.",
        )


@webhook_router.get(
    "/whatsapp",
    response_class=PlainTextResponse,
    summary="Meta webhook subscription handshake",
)
async def whatsapp_webhook_verify(
    mode: Annotated[str | None, Query(alias="hub.mode")] = None,
    token: Annotated[str | None, Query(alias="hub.verify_token")] = None,
    challenge: Annotated[str | None, Query(alias="hub.challenge", max_length=64)] = None,
) -> PlainTextResponse:
    import hmac

    expected = get_settings().whatsapp_webhook_verify_token
    if (
        mode != "subscribe"
        or not expected
        or not token
        or not hmac.compare_digest(expected, token)
        or not challenge
        or not challenge.isdigit()
    ):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Verification refused.")
    return PlainTextResponse(challenge)


@webhook_router.post(
    "/whatsapp",
    response_model=WebhookAckResponse,
    summary="Receive WhatsApp STOP replies and delivery statuses",
)
async def whatsapp_webhook(
    request: Request,
    session: DbSession,
    signature: Annotated[str | None, Header(alias="X-Hub-Signature-256")] = None,
) -> WebhookAckResponse:
    body = await _read_bounded_webhook_body(request)
    await run_in_threadpool(_verify_whatsapp_signature, body, signature)
    try:
        payload = json.loads(body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="Malformed webhook payload."
        ) from exc
    if not isinstance(payload, dict):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="Expected a JSON object."
        )
    counts = await run_in_threadpool(apply_whatsapp_webhook_events, session, payload)
    total = counts["opt_outs"] + counts["statuses"] + counts.get("verifications", 0)
    return WebhookAckResponse(
        accepted=total,
        matched=total,
    )


@rules_router.get(
    "",
    response_model=NotificationRuleListResponse,
    summary="List tenant-scoped notification rules.",
)
def list_rules(
    context: AdminContext,
    session: DbSession,
) -> NotificationRuleListResponse:
    return list_notification_rules(session, context=context)


@rules_router.post(
    "",
    response_model=NotificationRuleRecord,
    summary="Create a tenant-scoped notification rule.",
)
def create_rule(
    context: AdminContext,
    session: DbSession,
    payload: NotificationRuleCreateRequest,
) -> NotificationRuleRecord:
    return create_notification_rule(session, context=context, payload=payload)


@rules_router.patch(
    "/{rule_id}",
    response_model=NotificationRuleRecord,
    summary="Update a tenant-scoped notification rule.",
)
def patch_rule(
    context: AdminContext,
    session: DbSession,
    rule_id: str,
    payload: NotificationRuleUpdateRequest,
) -> NotificationRuleRecord:
    return update_notification_rule(
        session,
        context=context,
        rule_id=rule_id,
        payload=payload,
    )


@rules_router.delete(
    "/{rule_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a tenant-scoped notification rule.",
)
def delete_rule(
    context: AdminContext,
    session: DbSession,
    rule_id: str,
) -> None:
    delete_notification_rule(session, context=context, rule_id=rule_id)


__all__ = [
    "EmailSuppressionRecord",
    "HearingReminderListResponse",
    "HearingReminderRecord",
    "MAX_WEBHOOK_BODY_BYTES",
    "NotificationIntentRecord",
    "NotificationMetrics",
    "NotificationRecoveryPreview",
    "NotificationRecoveryRequest",
    "NotificationTestResponse",
    "PersistedUTCTimestamp",
    "SuppressionRecoveryRequest",
    "WebhookAckResponse",
    "WebhookConfigError",
    "_aware",
    "_intent_record",
    "_is_local_env",
    "_read_bounded_webhook_body",
    "_verify_sendgrid_signature",
    "_verify_whatsapp_signature",
    "admin_router",
    "preferences_router",
    "rules_router",
    "webhook_router",
]
