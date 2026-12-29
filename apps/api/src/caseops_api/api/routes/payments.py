from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import RedirectResponse
from pydantic import BaseModel
from starlette.concurrency import run_in_threadpool

from caseops_api.api.dependencies import (
    DbSession,
    get_current_context,
    require_capability,
)
from caseops_api.core.settings import get_settings
from caseops_api.schemas.billing import (
    InvoicePaymentAttemptRecord,
    PaymentLinkCreateRequest,
    PaymentWebhookAckResponse,
)
from caseops_api.services.payments import (
    create_invoice_payment_link,
    handle_pine_labs_return_callback,
    handle_pine_labs_webhook,
    sync_invoice_payment_link,
)
from caseops_api.services.pine_labs import resolve_pine_labs_api_base_url
from caseops_api.services.session_context import SessionContext


class PaymentConfigResponse(BaseModel):
    """Environment-level payment provider readiness.

    Consumed by the web billing UI to decide whether to render a
    Pay Link button (BUG-015 Codex fix 2026-04-21). Returning "not
    configured" lets the UI hide the action rather than surface a
    failure after the user clicks.
    """
    pine_labs_configured: bool

router = APIRouter()
CurrentContext = Annotated[SessionContext, Depends(get_current_context)]
PaymentLinkIssuer = Annotated[
    SessionContext, Depends(require_capability("invoices:send_payment_link"))
]
PaymentSyncer = Annotated[SessionContext, Depends(require_capability('payments:sync'))]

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


@router.post(
    "/matters/{matter_id}/invoices/{invoice_id}/pine-labs/link",
    response_model=InvoicePaymentAttemptRecord,
    summary="Create a Pine Labs payment link for an invoice",
)
def create_current_company_invoice_payment_link(
    matter_id: str,
    invoice_id: str,
    payload: PaymentLinkCreateRequest,
    request: Request,
    context: PaymentLinkIssuer,
    session: DbSession,
) -> InvoicePaymentAttemptRecord:
    return create_invoice_payment_link(
        session,
        context=context,
        matter_id=matter_id,
        invoice_id=invoice_id,
        payload=payload,
        webhook_url=str(request.url_for("pine_labs_webhook")),
    )


@router.post(
    "/matters/{matter_id}/invoices/{invoice_id}/pine-labs/sync",
    response_model=InvoicePaymentAttemptRecord,
    summary="Sync the latest Pine Labs payment attempt for an invoice",
)
def sync_current_company_invoice_payment_link(
    matter_id: str,
    invoice_id: str,
    context: PaymentSyncer,
    session: DbSession,
) -> InvoicePaymentAttemptRecord:
    return sync_invoice_payment_link(
        session,
        context=context,
        matter_id=matter_id,
        invoice_id=invoice_id,
    )


@router.get(
    "/config",
    response_model=PaymentConfigResponse,
    summary="Tenant-facing payment-gateway readiness",
)
async def get_payment_config(
    context: CurrentContext,
) -> PaymentConfigResponse:
    _ = context  # authenticated tenants only; body is environment-global
    settings = get_settings()
    configured = bool(
        settings.pine_labs_payment_links_enabled
        and resolve_pine_labs_api_base_url(settings)
        and settings.pine_labs_payment_link_path
        and (settings.pine_labs_client_id or settings.pine_labs_api_key)
        and (settings.pine_labs_client_secret or settings.pine_labs_api_secret)
        and settings.pine_labs_merchant_id
    )
    return PaymentConfigResponse(pine_labs_configured=configured)


@router.post(
    "/pine-labs/webhook",
    response_model=PaymentWebhookAckResponse,
    summary="Receive Pine Labs webhook events",
)
async def pine_labs_webhook(
    request: Request,
    session: DbSession,
) -> PaymentWebhookAckResponse:
    raw_body = await _read_bounded_webhook_body(request)
    return await run_in_threadpool(
        handle_pine_labs_webhook, session, raw_body=raw_body, headers=request.headers,
    )


async def _collect_return_params(request: Request) -> dict[str, str]:
    params: dict[str, str] = {str(k): str(v) for k, v in request.query_params.items()}
    if request.method.upper() == "POST":
        raw_body = await _read_bounded_webhook_body(request, max_bytes=65_536)
        content_type = (request.headers.get("content-type") or "").lower()
        if "application/json" in content_type and raw_body:
            import json

            try:
                parsed = json.loads(raw_body.decode("utf-8"))
                if isinstance(parsed, dict):
                    for k, v in parsed.items():
                        if v is not None and not isinstance(v, (dict, list)):
                            params[str(k)] = str(v)
            except (ValueError, UnicodeDecodeError):
                # Malformed JSON callback body is ignored; redirect uses query params.
                pass
        elif raw_body:
            from urllib.parse import parse_qsl

            try:
                decoded_body = raw_body.decode("utf-8", errors="ignore")
                for k, v in parse_qsl(decoded_body, keep_blank_values=False):
                    params[str(k)] = str(v)
            except Exception:  # noqa: BLE001
                # Unparseable form callback body is ignored; redirect uses query params.
                pass
    return params


@router.get(
    "/pine-labs/return",
    response_class=RedirectResponse,
    status_code=status.HTTP_303_SEE_OTHER,
    summary="Handle Pine Labs GET browser return redirect",
)
@router.post(
    "/pine-labs/return",
    response_class=RedirectResponse,
    status_code=status.HTTP_303_SEE_OTHER,
    summary="Handle Pine Labs POST form browser return redirect",
)
async def pine_labs_return_callback(
    request: Request,
    session: DbSession,
) -> RedirectResponse:
    params = await _collect_return_params(request)
    destination = await run_in_threadpool(
        handle_pine_labs_return_callback,
        session,
        params=params,
    )
    return RedirectResponse(url=destination, status_code=status.HTTP_303_SEE_OTHER)
