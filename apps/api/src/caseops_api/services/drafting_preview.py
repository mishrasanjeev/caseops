"""Sprint R4 — per-step OpenAI extraction model preview for the drafting stepper.

The stepper collects facts field-by-field; after each step group
(``facts``, ``grounds``, ``relief``, etc) the web POSTs what's been
filled so far to ``/api/drafting/preview`` and receives a partial
draft for immediate feedback.

Design notes:

- Uses the OpenAI extraction model (``purpose="metadata_extract"``) — fast + cheap.
  A full-generation step still goes through the drafting service
  with the configured drafting model; this is a preview, not the final draft.
- Accepts partial ``facts`` — the Pydantic facts model's fields are
  declared as required, but the preview should not gate on that.
- Returns plain text, not structured JSON — the preview is rendered
  verbatim; no parsing needed.

EG-006 (2026-04-23) hardening:

- The call now flows through the same tenant-AI-policy gate the
  recommendations / drafting / hearing-pack services apply via
  ``generate_structured``. A tenant whose admin has restricted OpenAI extraction model
  no longer leaks via the preview path.
- Every successful call writes a ``ModelRun`` row so preview spend is
  auditable next to the rest of AI usage. Failed calls also persist a
  ``ModelRun`` with ``status="error"``.
- hosted LLM 402 ("credit balance is too low") triggers a hard cutover
  to OpenAI ``gpt-5.1`` — same pattern as the other AI services.
- The 502 response no longer interpolates the raw exception text into
  ``detail`` (Codex 2026-04-19 finding #6 — "no internal exception
  strings in user-visible errors"). The full traceback is logged; the
  user sees an actionable, redacted message.
"""
from __future__ import annotations

import hashlib
import json
import logging
from dataclasses import dataclass

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from caseops_api.db.models import ModelRun
from caseops_api.schemas.drafting_templates import DraftTemplateType
from caseops_api.services.drafting_formats import DOCUMENT_VARIANTS
from caseops_api.services.drafting_prefill import validate_draft_facts_semantics
from caseops_api.services.drafting_prompts import get_prompt_parts
from caseops_api.services.llm import (
    AvailabilityFallbackProvider,
    LLMCompletion,
    LLMMessage,
    LLMProvider,
    LLMProviderError,
    availability_fallback_policy,
    build_provider,
)
from caseops_api.services.session_context import SessionContext
from caseops_api.services.tenant_time import company_today

logger = logging.getLogger(__name__)

PURPOSE = "drafting_preview"
_PREVIEW_MAX_TOKENS = 900
_PREVIEW_TEMPERATURE = 0.15


@dataclass(frozen=True)
class DraftPreview:
    template_type: str
    preview_text: str
    step_group: str | None
    model: str
    prompt_tokens: int
    completion_tokens: int


def generate_step_preview(
    *,
    template_type: DraftTemplateType,
    facts: dict,
    step_group: str | None = None,
    provider: LLMProvider | None = None,
    session: Session | None = None,
    context: SessionContext | None = None,
) -> DraftPreview:
    """Emit a short (~400 word) partial draft reflecting ``facts`` so far.

    When ``session`` + ``context`` are supplied (the production path
    from ``/api/drafting/preview``), the call is gated by the tenant
    AI policy and a ``ModelRun`` row is persisted for audit. Tests
    that omit those parameters skip the policy gate and the audit
    write — the original pure-function behaviour is preserved for
    fixtures.
    """
    if template_type == DraftTemplateType.CONVEYANCING_DEED:
        from caseops_api.services.drafting_formats import selected_conveyancing_instrument

        try:
            selected_conveyancing_instrument(facts, partial=True)
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=[{
                    "loc": ["body", "facts", "instrument_type"],
                    "msg": str(exc), "type": "value_error",
                }],
            ) from None
    elif template_type in DOCUMENT_VARIANTS:
        from caseops_api.services.drafting_formats import selected_document_variant

        try:
            selected_document_variant(template_type.value, facts, partial=True)
        except ValueError as exc:
            field = DOCUMENT_VARIANTS[template_type][0]
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=[{"loc": ["body", "facts", field], "msg": str(exc), "type": "value_error"}],
            ) from None
    today = company_today(context.company) if context is not None else None
    semantic_errors = validate_draft_facts_semantics(
        template_type.value,
        facts,
        today=today,
        for_preview=True,
    )
    if semantic_errors:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=semantic_errors,
        )
    parts = get_prompt_parts(template_type)
    llm = provider or _default_preview_provider()

    preview_instruction = (
        "Produce a short partial draft (300-500 words) reflecting the "
        "facts provided below. For any field the user has not filled, "
        "write the literal placeholder '[not yet specified]' rather "
        "than inventing a plausible value.\n\n"
        "If the user indicates a step group, focus the preview on that "
        "section of the selected document. Do NOT produce a complete draft — the "
        "stepper issues the full draft separately.\n"
    )
    if step_group:
        preview_instruction += f"\nCurrent step group: {step_group}\n"

    user_msg = (
        preview_instruction
        + "\nFacts so far (JSON):\n"
        + json.dumps(facts, ensure_ascii=False, indent=2, default=str)
    )

    messages = [
        LLMMessage(role="system", content=parts.system),
        LLMMessage(role="user", content=user_msg),
    ]
    prompt_hash = _prompt_hash(messages)
    fallback_allowed = True

    # EG-006: gate every preview call by the tenant AI policy. The
    # production routes always pass session + context.company_id so
    # this branch is the live path; tests that omit them skip the
    # check (DEFAULT_POLICY allows everything anyway).
    if session is not None and context is not None and context.company.id:
        from caseops_api.services.saas_billing import (
            assert_ai_credits_available,
            estimate_ai_credits_for_call,
        )
        from caseops_api.services.tenant_ai_policy import (
            is_model_allowed,
            resolve_tenant_policy,
        )

        policy = resolve_tenant_policy(session, company_id=context.company.id)
        if not is_model_allowed(policy, purpose=PURPOSE, model=llm.model):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=(
                    f"Drafting preview model {llm.model!r} is blocked "
                    f"by your workspace AI policy. Ask your workspace "
                    "admin to allow this model for drafting previews."
                ),
            )
        if isinstance(llm, AvailabilityFallbackProvider):
            fallback_allowed = is_model_allowed(
                policy, purpose=PURPOSE, model=llm.fallback_model
            )
        assert_ai_credits_available(
            session,
            company_id=context.company.id,
            estimated_credits=estimate_ai_credits_for_call(
                purpose=PURPOSE,
                prompt_tokens=1200,
                completion_tokens=_PREVIEW_MAX_TOKENS,
            ),
        )

    checker = (
        getattr(session, "has_read_only_unlocked_transaction", None)
        if session is not None
        else None
    )
    if callable(checker) and checker():
        session.rollback()

    try:
        with availability_fallback_policy(fallback_allowed):
            completion = _invoke_with_cutover(llm, messages)
    except HTTPException:
        # _invoke_with_cutover already raised an actionable, redacted
        # 4xx/5xx — record the failure for audit, then re-raise.
        if session is not None and context is not None:
            _write_model_run(
                session,
                context=context,
                completion=None,
                prompt_hash=prompt_hash,
                model_hint=llm.model,
                provider_hint=getattr(llm, "name", "unknown"),
                status_label="error",
                error="preview_provider_failed",
            )
            session.commit()
        raise

    if session is not None and context is not None:
        from caseops_api.services.saas_billing import (
            debit_ai_credits,
            estimate_ai_credits_for_call,
        )

        _write_model_run(
            session,
            context=context,
            completion=completion,
            prompt_hash=prompt_hash,
            model_hint=completion.model,
            provider_hint=completion.provider,
            status_label="ok",
            error=None,
        )
        debit_ai_credits(
            session,
            company_id=context.company.id,
            actor_membership_id=context.membership.id,
            matter_id=None,
            purpose=PURPOSE,
            credits=estimate_ai_credits_for_call(
                purpose=PURPOSE,
                prompt_tokens=completion.prompt_tokens,
                completion_tokens=completion.completion_tokens,
            ),
            source_object_type="drafting_preview",
            source_object_id=template_type.value,
            provider=completion.provider,
        )
        session.commit()

    return DraftPreview(
        template_type=template_type.value,
        preview_text=completion.text.strip(),
        step_group=step_group,
        model=completion.model,
        prompt_tokens=completion.prompt_tokens,
        completion_tokens=completion.completion_tokens,
    )


def _invoke_with_cutover(
    primary: LLMProvider,
    messages: list[LLMMessage],
) -> LLMCompletion:
    """Run the preview through the configured provider. 2026-04-30:
    cross-provider cutover removed — gpt-5.1 is now the only primary.
    Single call → redacted 502 on failure, raw exception logged at WARN
    with full repr for prod debug.
    """

    try:
        return primary.generate(
            messages=messages,
            temperature=_PREVIEW_TEMPERATURE,
            max_tokens=_PREVIEW_MAX_TOKENS,
        )
    except LLMProviderError as exc:
        logger.warning(
            "Preview primary %s failed (%s): %r",
            getattr(primary, "model", "<unknown>"),
            type(exc).__name__,
            exc,
        )
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=(
                "Drafting preview is temporarily unavailable. Please "
                "retry in a minute, or contact support if this persists."
            ),
        ) from exc


def _write_model_run(
    session: Session,
    *,
    context: SessionContext,
    completion: LLMCompletion | None,
    prompt_hash: str,
    model_hint: str,
    provider_hint: str,
    status_label: str,
    error: str | None,
) -> ModelRun:
    """Persist a ``ModelRun`` audit row for the preview call. Mirrors
    ``services.drafting._write_model_run`` so the existing audit /
    export pipeline picks the row up automatically."""
    run = ModelRun(
        company_id=context.company.id,
        matter_id=None,  # preview is pre-draft; no matter scope yet
        actor_membership_id=context.membership.id,
        purpose=PURPOSE,
        provider=completion.provider if completion else provider_hint,
        model=completion.model if completion else model_hint,
        prompt_hash=prompt_hash,
        prompt_tokens=completion.prompt_tokens if completion else 0,
        completion_tokens=completion.completion_tokens if completion else 0,
        latency_ms=completion.latency_ms if completion else 0,
        status=status_label,
        error=error,
    )
    session.add(run)
    session.flush()
    return run


def _prompt_hash(messages: list[LLMMessage]) -> str:
    h = hashlib.sha256()
    for m in messages:
        h.update(m.role.encode("utf-8"))
        h.update(b"\x00")
        h.update(m.content.encode("utf-8"))
        h.update(b"\x00")
    return h.hexdigest()


def _default_preview_provider() -> LLMProvider:
    """Pick OpenAI extraction model by default. Callers can override by passing a
    ``provider`` to ``generate_step_preview`` — useful in tests."""
    try:
        return build_provider(purpose="metadata_extract")
    except Exception:  # noqa: BLE001
        # Fall back to the default purpose if the metadata_extract
        # slot isn't configured.
        return build_provider(purpose="drafting")


__all__ = [
    "DraftPreview",
    "PURPOSE",
    "generate_step_preview",
]
