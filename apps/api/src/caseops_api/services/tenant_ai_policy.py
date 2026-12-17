"""Per-tenant AI policy (BG-046 schema).

The LLM provider factory calls ``resolve_tenant_policy`` to decide
whether a configured per-purpose model is actually permitted for the
calling tenant. Default: no restriction (empty allowlists mean "use
whatever the purpose-specific env var says"). Admins can lock a
tenant to OpenAI reasoning model-only for drafting, or block external models entirely.

Enforcement of ``max_tokens_per_session`` and
``external_share_requires_approval`` is scaffolded but not yet
wired into the drafting / export pipelines — that's a follow-on.
"""
from __future__ import annotations

import json
from collections.abc import Iterable
from dataclasses import dataclass

from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from caseops_api.core.errors import ConflictError, UnprocessableDomainError
from caseops_api.db.models import TenantAIPolicy
from caseops_api.schemas.drafting_templates import DraftTemplateType
from caseops_api.services.audit import record_from_context
from caseops_api.services.session_context import SessionContext


class TenantAIPolicyResponse(BaseModel):
    company_id: str
    predictive_bench_strategy_enabled: bool
    # PG-005 Sprint 11 (2026-05-01) — admin-disabled drafting templates.
    disabled_template_types: list[str] = Field(default_factory=list)
    workspace_assistant_enabled: bool
    allowed_models_drafting: list[str] = Field(default_factory=list)
    allowed_models_recommendations: list[str] = Field(default_factory=list)
    allowed_models_hearing_pack: list[str] = Field(default_factory=list)
    allowed_models_assistant: list[str] = Field(default_factory=list)
    assistant_retention_days: int
    max_tokens_per_session: int = 16384
    training_opt_in: bool = False
    zero_data_retention_required: bool = True
    policy_version: int


class TenantAIPolicyPatchRequest(BaseModel):
    predictive_bench_strategy_enabled: bool | None = None
    disabled_template_types: list[str] | None = None
    workspace_assistant_enabled: bool | None = None
    allowed_models_drafting: list[str] | None = None
    allowed_models_recommendations: list[str] | None = None
    allowed_models_hearing_pack: list[str] | None = None
    allowed_models_assistant: list[str] | None = None
    assistant_retention_days: int | None = Field(default=None, ge=1, le=3650)
    max_tokens_per_session: int | None = Field(default=None, ge=1, le=1_000_000)
    training_opt_in: bool | None = None
    expected_version: int | None = Field(default=None, ge=1)


@dataclass(frozen=True)
class ResolvedAIPolicy:
    """View of ``TenantAIPolicy`` with JSON lists already parsed."""

    company_id: str
    allowed_drafting: tuple[str, ...]
    allowed_recommendations: tuple[str, ...]
    allowed_hearing_pack: tuple[str, ...]
    allowed_assistant: tuple[str, ...]
    workspace_assistant_enabled: bool
    assistant_retention_days: int
    policy_version: int
    max_tokens_per_session: int
    monthly_token_budget: int | None
    user_monthly_token_budget: int | None
    token_warning_threshold_percent: int
    external_share_requires_approval: bool
    training_opt_in: bool
    # PG-107 (2026-05-01) — opt-in predictive bench analytics.
    predictive_bench_strategy_enabled: bool = False
    # PG-005 Sprint 11 (2026-05-01) — admin-disabled drafting templates.
    disabled_template_types: tuple[str, ...] = ()


def _parse_list(raw: str | None) -> tuple[str, ...]:
    if not raw:
        return ()
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        return ()
    if not isinstance(parsed, list):
        return ()
    return tuple(str(x) for x in parsed if isinstance(x, str))


DEFAULT_POLICY = ResolvedAIPolicy(
    company_id="",
    allowed_drafting=(),
    allowed_recommendations=(),
    allowed_hearing_pack=(),
    allowed_assistant=(),
    workspace_assistant_enabled=False,
    assistant_retention_days=90,
    policy_version=1,
    max_tokens_per_session=16384,
    monthly_token_budget=None,
    user_monthly_token_budget=None,
    token_warning_threshold_percent=90,
    external_share_requires_approval=True,
    training_opt_in=False,
)


def resolve_tenant_policy(
    session: Session, *, company_id: str
) -> ResolvedAIPolicy:
    row = session.scalar(
        select(TenantAIPolicy).where(TenantAIPolicy.company_id == company_id)
    )
    if row is None:
        return ResolvedAIPolicy(
            company_id=company_id,
            allowed_drafting=DEFAULT_POLICY.allowed_drafting,
            allowed_recommendations=DEFAULT_POLICY.allowed_recommendations,
            allowed_hearing_pack=DEFAULT_POLICY.allowed_hearing_pack,
            allowed_assistant=DEFAULT_POLICY.allowed_assistant,
            workspace_assistant_enabled=DEFAULT_POLICY.workspace_assistant_enabled,
            assistant_retention_days=DEFAULT_POLICY.assistant_retention_days,
            policy_version=DEFAULT_POLICY.policy_version,
            max_tokens_per_session=DEFAULT_POLICY.max_tokens_per_session,
            monthly_token_budget=DEFAULT_POLICY.monthly_token_budget,
            user_monthly_token_budget=DEFAULT_POLICY.user_monthly_token_budget,
            token_warning_threshold_percent=(
                DEFAULT_POLICY.token_warning_threshold_percent
            ),
            external_share_requires_approval=DEFAULT_POLICY.external_share_requires_approval,
            training_opt_in=DEFAULT_POLICY.training_opt_in,
            predictive_bench_strategy_enabled=DEFAULT_POLICY.predictive_bench_strategy_enabled,
            disabled_template_types=DEFAULT_POLICY.disabled_template_types,
        )
    return ResolvedAIPolicy(
        company_id=row.company_id,
        allowed_drafting=_parse_list(row.allowed_models_drafting_json),
        allowed_recommendations=_parse_list(row.allowed_models_recommendations_json),
        allowed_hearing_pack=_parse_list(row.allowed_models_hearing_pack_json),
        allowed_assistant=_parse_list(row.allowed_models_assistant_json),
        workspace_assistant_enabled=bool(row.workspace_assistant_enabled),
        assistant_retention_days=int(row.assistant_retention_days),
        policy_version=int(row.policy_version),
        max_tokens_per_session=int(row.max_tokens_per_session),
        monthly_token_budget=(
            int(row.monthly_token_budget) if row.monthly_token_budget is not None else None
        ),
        user_monthly_token_budget=(
            int(row.user_monthly_token_budget)
            if row.user_monthly_token_budget is not None
            else None
        ),
        token_warning_threshold_percent=int(
            getattr(row, "token_warning_threshold_percent", 90) or 90
        ),
        external_share_requires_approval=bool(row.external_share_requires_approval),
        training_opt_in=bool(row.training_opt_in),
        predictive_bench_strategy_enabled=bool(
            getattr(row, "predictive_bench_strategy_enabled", False)
        ),
        disabled_template_types=_parse_list(
            getattr(row, "disabled_template_types_json", None)
        ),
    )


def is_model_allowed(
    policy: ResolvedAIPolicy, *, purpose: str, model: str
) -> bool:
    """Return True if the caller's purpose-specific model is allowed
    under the tenant's policy. An empty allowlist means no restriction.
    """
    if purpose.startswith("recommendation:"):
        normalized_purpose = "recommendations"
    elif purpose == "draft" or purpose.startswith("draft:"):
        normalized_purpose = "drafting"
    else:
        normalized_purpose = purpose
    mapping: dict[str, Iterable[str]] = {
        "drafting": policy.allowed_drafting,
        "recommendations": policy.allowed_recommendations,
        "hearing_pack": policy.allowed_hearing_pack,
        "assistant": policy.allowed_assistant,
    }
    allowed = mapping.get(normalized_purpose, ())
    if not allowed:
        return True
    return model in allowed


def is_zdr_required_for_tenant(
    policy_or_session: ResolvedAIPolicy | TenantAIPolicy | TenantAIPolicyResponse | Session,
    company_id: str | None = None,
) -> bool:
    """Return True when Zero-Data-Retention (``store=False``) is required.

    Enforces ZDR whenever ``training_opt_in`` is ``False`` (the default for all
    legal workspaces). Accepts either a resolved/ORM/response policy object or
    ``(session, company_id)``.
    """
    if isinstance(policy_or_session, Session):
        if not company_id:
            return True
        resolved = resolve_tenant_policy(policy_or_session, company_id=company_id)
        return not bool(resolved.training_opt_in)
    return not bool(getattr(policy_or_session, "training_opt_in", False))


def is_session_token_budget_allowed(
    policy: ResolvedAIPolicy,
    *,
    requested_tokens: int,
) -> bool:
    """Return True if ``requested_tokens`` fits within ``max_tokens_per_session``."""
    return policy.max_tokens_per_session > 0 and requested_tokens <= policy.max_tokens_per_session


def _validate_model_allowlist(raw_models: list[str], *, purpose_label: str) -> list[str]:
    if len(raw_models) > 16:
        raise UnprocessableDomainError(f"At most 16 {purpose_label} models are allowed.")
    cleaned_models: list[str] = []
    title_label = purpose_label[:1].upper() + purpose_label[1:]
    for raw_model in raw_models:
        model = raw_model.strip()
        if not model or len(model) > 120:
            raise UnprocessableDomainError(
                f"{title_label} model names must contain 1 to 120 characters."
            )
        if model not in cleaned_models:
            cleaned_models.append(model)
    return cleaned_models


def _ensure_policy_row(session: Session, company_id: str) -> TenantAIPolicy:
    row = session.scalar(select(TenantAIPolicy).where(TenantAIPolicy.company_id == company_id))
    if row is None:
        row = TenantAIPolicy(company_id=company_id)
        session.add(row)
        session.flush()
    return row


def get_tenant_ai_policy_record(
    session: Session,
    *,
    company_id: str,
) -> TenantAIPolicyResponse:
    """Read the tenant AI policy without inserting or locking a default row."""
    resolved = resolve_tenant_policy(session, company_id=company_id)
    return TenantAIPolicyResponse(
        company_id=resolved.company_id,
        predictive_bench_strategy_enabled=resolved.predictive_bench_strategy_enabled,
        disabled_template_types=list(resolved.disabled_template_types),
        workspace_assistant_enabled=resolved.workspace_assistant_enabled,
        allowed_models_drafting=list(resolved.allowed_drafting),
        allowed_models_recommendations=list(resolved.allowed_recommendations),
        allowed_models_hearing_pack=list(resolved.allowed_hearing_pack),
        allowed_models_assistant=list(resolved.allowed_assistant),
        assistant_retention_days=resolved.assistant_retention_days,
        max_tokens_per_session=resolved.max_tokens_per_session,
        training_opt_in=resolved.training_opt_in,
        zero_data_retention_required=is_zdr_required_for_tenant(resolved),
        policy_version=resolved.policy_version,
    )


def update_tenant_ai_policy(
    session: Session,
    *,
    context: SessionContext,
    payload: TenantAIPolicyPatchRequest,
) -> TenantAIPolicyResponse:
    row = _ensure_policy_row(session, context.company.id)
    if payload.expected_version is not None and payload.expected_version != row.policy_version:
        raise ConflictError(
            {
                "type": "tenant_ai_policy_version_conflict",
                "detail": "The tenant AI policy changed after it was loaded.",
                "current_version": row.policy_version,
            }
        )
    audit_metadata: dict[str, object] = {}

    if payload.predictive_bench_strategy_enabled is not None:
        before = bool(getattr(row, "predictive_bench_strategy_enabled", False))
        row.predictive_bench_strategy_enabled = bool(payload.predictive_bench_strategy_enabled)
        audit_metadata["predictive_bench_strategy_enabled"] = {
            "before": before,
            "after": bool(payload.predictive_bench_strategy_enabled),
        }

    if payload.disabled_template_types is not None:
        before_list = list(_parse_list(getattr(row, "disabled_template_types_json", None)))
        valid_types = {t.value for t in DraftTemplateType}
        cleaned: list[str] = []
        for template_type in payload.disabled_template_types:
            if template_type in valid_types and template_type not in cleaned:
                cleaned.append(template_type)
        row.disabled_template_types_json = json.dumps(cleaned)
        audit_metadata["disabled_template_types"] = {
            "before": before_list,
            "after": cleaned,
        }

    if payload.workspace_assistant_enabled is not None:
        before = bool(row.workspace_assistant_enabled)
        after = bool(payload.workspace_assistant_enabled)
        if before != after:
            row.workspace_assistant_enabled = after
            audit_metadata["workspace_assistant_enabled"] = {
                "before": before,
                "after": after,
            }

    allowlist_specs = (
        (
            payload.allowed_models_drafting,
            "allowed_models_drafting_json",
            "allowed_models_drafting",
            "drafting",
        ),
        (
            payload.allowed_models_recommendations,
            "allowed_models_recommendations_json",
            "allowed_models_recommendations",
            "recommendations",
        ),
        (
            payload.allowed_models_hearing_pack,
            "allowed_models_hearing_pack_json",
            "allowed_models_hearing_pack",
            "hearing pack",
        ),
        (
            payload.allowed_models_assistant,
            "allowed_models_assistant_json",
            "allowed_models_assistant",
            "assistant",
        ),
    )
    for raw_list, column_attr, audit_key, purpose_label in allowlist_specs:
        if raw_list is not None:
            before_list = list(_parse_list(getattr(row, column_attr, None)))
            cleaned_models = _validate_model_allowlist(
                raw_list, purpose_label=purpose_label
            )
            if before_list != cleaned_models:
                setattr(row, column_attr, json.dumps(cleaned_models))
                audit_metadata[audit_key] = {
                    "before": before_list,
                    "after": cleaned_models,
                }

    if payload.assistant_retention_days is not None:
        before = int(row.assistant_retention_days)
        after = int(payload.assistant_retention_days)
        if before != after:
            row.assistant_retention_days = after
            audit_metadata["assistant_retention_days"] = {
                "before": before,
                "after": after,
            }

    if payload.max_tokens_per_session is not None:
        before = int(row.max_tokens_per_session)
        after = int(payload.max_tokens_per_session)
        if before != after:
            row.max_tokens_per_session = after
            audit_metadata["max_tokens_per_session"] = {
                "before": before,
                "after": after,
            }

    if payload.training_opt_in is not None:
        before_opt_in = bool(row.training_opt_in)
        after_opt_in = bool(payload.training_opt_in)
        if before_opt_in != after_opt_in:
            row.training_opt_in = after_opt_in
            audit_metadata["training_opt_in"] = {
                "before": before_opt_in,
                "after": after_opt_in,
            }

    if audit_metadata:
        row.policy_version += 1
    session.flush()
    if audit_metadata:
        audit_metadata["policy_version"] = row.policy_version
        record_from_context(
            session,
            context,
            action="tenant_ai_policy.updated",
            target_type="tenant_ai_policy",
            target_id=row.id,
            metadata=audit_metadata,
        )
    response = TenantAIPolicyResponse(
        company_id=row.company_id,
        predictive_bench_strategy_enabled=bool(row.predictive_bench_strategy_enabled),
        disabled_template_types=list(
            _parse_list(getattr(row, "disabled_template_types_json", None))
        ),
        workspace_assistant_enabled=bool(row.workspace_assistant_enabled),
        allowed_models_drafting=list(_parse_list(row.allowed_models_drafting_json)),
        allowed_models_recommendations=list(
            _parse_list(row.allowed_models_recommendations_json)
        ),
        allowed_models_hearing_pack=list(_parse_list(row.allowed_models_hearing_pack_json)),
        allowed_models_assistant=list(_parse_list(row.allowed_models_assistant_json)),
        assistant_retention_days=int(row.assistant_retention_days),
        max_tokens_per_session=int(row.max_tokens_per_session),
        training_opt_in=bool(row.training_opt_in),
        zero_data_retention_required=is_zdr_required_for_tenant(row),
        policy_version=int(row.policy_version),
    )
    session.commit()
    return response


__all__ = [
    "DEFAULT_POLICY",
    "ResolvedAIPolicy",
    "TenantAIPolicyPatchRequest",
    "TenantAIPolicyResponse",
    "get_tenant_ai_policy_record",
    "is_model_allowed",
    "is_session_token_budget_allowed",
    "is_zdr_required_for_tenant",
    "resolve_tenant_policy",
    "update_tenant_ai_policy",
]
