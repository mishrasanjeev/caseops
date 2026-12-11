"""Sprint R3 — drafting template discovery routes.

These endpoints let the web stepper fetch the form schema and field
metadata for a given ``DraftTemplateType``. Generation itself still
happens via the existing `/api/matters/{id}/drafts/{draft_id}/generate`
route — this module is discovery only.
"""
from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field

from caseops_api.api.dependencies import (
    DbSession,
    _request_platform_admin_snapshot,
    get_current_context,
    require_capability,
)
from caseops_api.core.rate_limit import (
    ai_route_rate_limit,
    limiter,
    tenant_aware_key,
)
from caseops_api.schemas.drafting_templates import (
    DraftTemplateSchema,
    DraftTemplateType,
    get_template_schema,
    list_template_schemas,
)
from caseops_api.schemas.drafts import (
    DraftCourtProfileStateResponse,
    DraftCourtProfileUpdateRequest,
    DraftGenerateRequest,
    DraftRecord,
)
from caseops_api.services.capabilities import membership_has_capability
from caseops_api.services.court_format_profiles import list_profiles
from caseops_api.services.drafting import (
    _load_draft,
    _load_matter,
    generate_draft_version,
    get_draft_court_profile_state,
    load_draft_record,
    update_draft_court_profile,
)
from caseops_api.services.drafting_prefill import build_template_prefill
from caseops_api.services.drafting_preview import (
    DraftPreview,
    generate_step_preview,
)
from caseops_api.services.drafting_prompts import get_prompt_parts
from caseops_api.services.drafting_suggestions import (
    FieldSuggestions,
    TemplateSuggestions,
    get_template_suggestions,
)
from caseops_api.services.filing_checklist import (
    FilingChecklist,
    build_filing_checklist,
    save_filing_checklist_state,
)
from caseops_api.services.session_context import SessionContext
from caseops_api.services.template_recommender import recommend_templates

router = APIRouter()
CurrentContext = Annotated[SessionContext, Depends(get_current_context)]
DraftEditor = Annotated[SessionContext, Depends(require_capability("drafts:edit"))]
DraftGenerator = Annotated[SessionContext, Depends(require_capability("drafts:generate"))]


class DraftTemplateSummary(BaseModel):
    template_type: str
    display_name: str
    summary: str
    statutory_basis: list[str]
    focus: str


class DraftTemplatesListResponse(BaseModel):
    templates: list[DraftTemplateSummary]


class TemplateRecommendationResponse(BaseModel):
    """Format-to-forum recommendation surfaced on /app/matters/{id}/
    drafts/new above the catch-all template grid (PRD §16.3
    strategic differentiation)."""

    template_type: str
    relevance: str  # 'primary' | 'secondary'
    reason: str


class TemplateRecommendationsResponse(BaseModel):
    forum_level: str
    practice_area: str | None
    recommendations: list[TemplateRecommendationResponse]


class CourtRequiredFieldRuleResponse(BaseModel):
    key: str
    label: str
    description: str
    aliases: list[str]
    applies_to_templates: list[str]


class CourtFormatProfileResponse(BaseModel):
    """One row in the PDF-export court-profile selector."""

    key: str
    display_name: str
    category: str
    page_format: str
    layout_rules: list[str]
    heading_rules: list[str]
    body_font_size_pt: int
    page_number_position: str
    page_number_format: str
    margin_left_mm: float
    margin_right_mm: float
    margin_top_mm: float
    margin_bottom_mm: float
    cause_title_separator: str
    cause_title_party_case: str
    cause_title_numbered: bool
    required_fields: list[CourtRequiredFieldRuleResponse]


class CourtFormatProfilesResponse(BaseModel):
    profiles: list[CourtFormatProfileResponse]


@router.get(
    "/templates",
    response_model=DraftTemplatesListResponse,
    summary="List drafting templates (one per DraftTemplateType).",
)
def list_drafting_templates(
    context: CurrentContext,
    session: DbSession,
) -> DraftTemplatesListResponse:
    # PG-005 Sprint 11 (2026-05-01) — template governance. Filter the
    # global template list by the tenant's `disabled_template_types`
    # policy. Default is no filter (every template visible). Admins
    # configure the disabled list via PATCH /api/admin/tenant-ai-policy.
    from caseops_api.services.tenant_ai_policy import resolve_tenant_policy

    policy = resolve_tenant_policy(session, company_id=context.company.id)
    disabled = set(policy.disabled_template_types)

    schemas = list_template_schemas()
    summaries: list[DraftTemplateSummary] = []
    for schema in schemas:
        if schema.template_type in disabled:
            continue
        template_type = DraftTemplateType(schema.template_type)
        prompt = get_prompt_parts(template_type)
        summaries.append(
            DraftTemplateSummary(
                template_type=schema.template_type,
                display_name=schema.display_name,
                summary=schema.summary,
                statutory_basis=list(schema.statutory_basis),
                focus=prompt.focus,
            )
        )
    return DraftTemplatesListResponse(templates=summaries)


# Format-to-forum template recommender (PRD §16.3, 2026-04-26).
# Pure-function wrapper over services/template_recommender; no DB
# read, no LLM call. Caller passes (forum_level, practice_area)
# from the matter cockpit; UI ranks the response above the catch-all
# template grid.
@router.get(
    "/templates/recommend",
    response_model=TemplateRecommendationsResponse,
    summary=(
        "Format-to-forum template recommendations. Pure-function; "
        "no LLM. Used by /app/matters/{id}/drafts/new to highlight "
        "1-2 primary templates above the catch-all grid."
    ),
)
async def get_template_recommendations(
    forum_level: str,
    context: CurrentContext,
    practice_area: str | None = None,
) -> TemplateRecommendationsResponse:
    _ = context  # auth-gated; matrix is global (no per-tenant scope)
    recs = recommend_templates(
        forum_level=forum_level, practice_area=practice_area,
    )
    return TemplateRecommendationsResponse(
        forum_level=forum_level,
        practice_area=practice_area,
        recommendations=[
            TemplateRecommendationResponse(
                template_type=r.template_type.value,
                relevance=r.relevance,
                reason=r.reason,
            )
            for r in recs
        ],
    )


@router.get(
    "/court-profiles",
    response_model=CourtFormatProfilesResponse,
    summary=(
        "List court format profiles available for the PDF export "
        "and drafting court-profile selector (BUG-115 category filter)."
    ),
    tags=["drafting"],
)
async def get_court_format_profiles(
    context: CurrentContext,
    category: str | None = None,
    include_all: bool = False,
) -> CourtFormatProfilesResponse:
    _ = context  # auth-gated; profiles are global (no per-tenant scope)
    try:
        profiles = list_profiles(
            category=category,
            include_all_high_courts=include_all,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc
    return CourtFormatProfilesResponse(
        profiles=[
            CourtFormatProfileResponse(
                key=p.key,
                display_name=p.display_name,
                category=p.category,
                page_format=p.page_format,
                layout_rules=list(p.layout_rules),
                heading_rules=list(p.heading_rules),
                body_font_size_pt=p.body_font_size_pt,
                page_number_position=p.page_number_position,
                page_number_format=p.page_number_format,
                margin_left_mm=p.margin_left_mm,
                margin_right_mm=p.margin_right_mm,
                margin_top_mm=p.margin_top_mm,
                margin_bottom_mm=p.margin_bottom_mm,
                cause_title_separator=p.cause_title_separator,
                cause_title_party_case=p.cause_title_party_case,
                cause_title_numbered=p.cause_title_numbered,
                required_fields=[
                    CourtRequiredFieldRuleResponse(
                        key=rule.key,
                        label=rule.label,
                        description=rule.description,
                        aliases=list(rule.aliases),
                        applies_to_templates=list(rule.applies_to_templates),
                    )
                    for rule in p.required_field_rules
                ],
            )
            for p in profiles
        ],
    )


@router.get(
    "/templates/{template_type}",
    response_model=DraftTemplateSchema,
    summary="Get the full form schema for a specific template.",
)
async def get_drafting_template(
    template_type: str,
    context: CurrentContext,
) -> DraftTemplateSchema:
    _ = context
    try:
        template = DraftTemplateType(template_type)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Unknown drafting template '{template_type}'.",
        ) from exc
    return get_template_schema(template)


class FieldSuggestionsResponse(BaseModel):
    field_name: str
    label: str
    options: list[str]


class TemplateSuggestionsResponse(BaseModel):
    template_type: str
    fields: list[FieldSuggestionsResponse]


@router.get(
    "/templates/{template_type}/suggestions",
    response_model=TemplateSuggestionsResponse,
    summary=(
        "Per-type auto-suggest snippets for the stepper (Sprint R9). "
        "Common BNS sections for Bail, s.138 boilerplate for Cheque "
        "Bounce, HMA grounds for Divorce, etc."
    ),
)
async def get_drafting_template_suggestions(
    template_type: str,
    context: CurrentContext,
) -> TemplateSuggestionsResponse:
    _ = context
    try:
        template = DraftTemplateType(template_type)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Unknown drafting template '{template_type}'.",
        ) from exc
    suggestions = get_template_suggestions(template)
    return TemplateSuggestionsResponse(
        template_type=suggestions.template_type,
        fields=[_field_to_response(f) for f in suggestions.fields],
    )


def _field_to_response(field: FieldSuggestions) -> FieldSuggestionsResponse:
    return FieldSuggestionsResponse(
        field_name=field.field_name,
        label=field.label,
        options=list(field.options),
    )


# Silence unused-import warnings — TemplateSuggestions is re-exported
# via the service module, not needed in the route body directly.
_ = TemplateSuggestions


class DraftPreviewRequest(BaseModel):
    template_type: str
    facts: dict = {}
    step_group: str | None = None


class DraftPreviewResponse(BaseModel):
    template_type: str
    preview_text: str
    step_group: str | None = None
    model: str
    prompt_tokens: int
    completion_tokens: int


@router.post(
    "/preview",
    response_model=DraftPreviewResponse,
    summary=(
        "Sprint R4 — OpenAI extraction model-backed partial draft preview for the "
        "stepper. Returns a 300-500 word preview reflecting whatever "
        "fields the user has filled so far; unfilled fields render as "
        "'[not yet specified]' instead of invented values."
    ),
)
@limiter.limit(ai_route_rate_limit, key_func=tenant_aware_key)
def post_drafting_preview(
    request: Request,
    payload: DraftPreviewRequest,
    context: DraftGenerator,
    session: DbSession,
) -> DraftPreviewResponse:
    try:
        template = DraftTemplateType(payload.template_type)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Unknown drafting template '{payload.template_type}'.",
        ) from exc

    # EG-006: pass session + context so the preview goes through the
    # tenant AI policy gate and persists a ModelRun audit row, just
    # like the drafting / recommendations / hearing-pack endpoints.
    preview = generate_step_preview(
        template_type=template,
        facts=payload.facts,
        step_group=payload.step_group,
        session=session,
        context=context,
    )
    return _preview_to_response(preview)


def _preview_to_response(preview: DraftPreview) -> DraftPreviewResponse:
    return DraftPreviewResponse(
        template_type=preview.template_type,
        preview_text=preview.preview_text,
        step_group=preview.step_group,
        model=preview.model,
        prompt_tokens=preview.prompt_tokens,
        completion_tokens=preview.completion_tokens,
    )


class TemplatePrefillResponse(BaseModel):
    matter_id: str
    template_type: str
    values: dict[str, Any] = Field(default_factory=dict)
    sources: dict[str, str] = Field(default_factory=dict)
    populated_count: int = 0
    total_fields: int = 0


@router.get(
    "/matters/{matter_id}/prefill/{template_type}",
    response_model=TemplatePrefillResponse,
    summary="Dynamically prefill a drafting template from verified Matter and Workspace records.",
    tags=["drafting"],
)
def get_matter_template_prefill(
    matter_id: str,
    template_type: str,
    context: CurrentContext,
    session: DbSession,
) -> TemplatePrefillResponse:
    result = build_template_prefill(
        session,
        context=context,
        matter_id=matter_id,
        template_type=template_type,
    )
    return TemplatePrefillResponse(
        matter_id=result.matter_id,
        template_type=result.template_type,
        values=result.values,
        sources=result.sources,
        populated_count=result.populated_count,
        total_fields=result.total_fields,
    )


class PersistedFilingChecklistItemResponse(BaseModel):
    id: str
    label: str
    description: str
    category: str
    required: bool
    auto_satisfied: bool
    auto_satisfied_reason: str | None = None
    checked: bool = False


class PersistedFilingRequiredFieldFindingResponse(BaseModel):
    key: str
    label: str
    description: str
    required: bool
    satisfied: bool
    source: str | None = None


class PersistedFilingChecklistResponse(BaseModel):
    matter_id: str
    draft_id: str
    template_type: str
    court_profile_key: str
    court_display_name: str
    items: list[PersistedFilingChecklistItemResponse]
    court_fee_note: str
    limitation_note: str | None = None
    copies_required: int
    required_field_findings: list[PersistedFilingRequiredFieldFindingResponse]
    missing_required_field_count: int
    checked_items: dict[str, bool] = Field(default_factory=dict)


class SaveFilingChecklistRequest(BaseModel):
    items: dict[str, bool]
    court_profile: str | None = Field(default=None, max_length=64)


def _checklist_to_response(checklist: FilingChecklist) -> PersistedFilingChecklistResponse:
    return PersistedFilingChecklistResponse(
        matter_id=checklist.matter_id,
        draft_id=checklist.draft_id,
        template_type=checklist.template_type,
        court_profile_key=checklist.court_profile_key,
        court_display_name=checklist.court_display_name,
        items=[
            PersistedFilingChecklistItemResponse(
                id=item.id,
                label=item.label,
                description=item.description,
                category=item.category,
                required=item.required,
                auto_satisfied=item.auto_satisfied,
                auto_satisfied_reason=item.auto_satisfied_reason,
                checked=item.checked,
            )
            for item in checklist.items
        ],
        court_fee_note=checklist.court_fee_note,
        limitation_note=checklist.limitation_note,
        copies_required=checklist.copies_required,
        required_field_findings=[
            PersistedFilingRequiredFieldFindingResponse(
                key=finding.key,
                label=finding.label,
                description=finding.description,
                required=finding.required,
                satisfied=finding.satisfied,
                source=finding.source,
            )
            for finding in checklist.required_field_findings
        ],
        missing_required_field_count=checklist.missing_required_field_count,
        checked_items=dict(checklist.checked_items),
    )


@router.get(
    "/matters/{matter_id}/drafts/{draft_id}/filing-checklist",
    response_model=PersistedFilingChecklistResponse,
    summary="Get pre-filing checklist with persisted manual selections for a draft.",
    tags=["drafting"],
)
def get_persisted_draft_filing_checklist(
    matter_id: str,
    draft_id: str,
    context: CurrentContext,
    session: DbSession,
    court_profile: str | None = None,
) -> PersistedFilingChecklistResponse:
    matter = _load_matter(session, context, matter_id)
    draft = _load_draft(session, matter, draft_id, context=context)
    try:
        checklist = build_filing_checklist(
            session,
            matter_id=matter.id,
            draft=draft,
            court_profile_key=court_profile,
            court_name=matter.court_name,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc
    return _checklist_to_response(checklist)


@router.put(
    "/matters/{matter_id}/drafts/{draft_id}/filing-checklist",
    response_model=PersistedFilingChecklistResponse,
    summary="Save pre-filing checklist manual selections for a draft.",
    tags=["drafting"],
)
def put_draft_filing_checklist(
    matter_id: str,
    draft_id: str,
    payload: SaveFilingChecklistRequest,
    context: DraftEditor,
    session: DbSession,
) -> PersistedFilingChecklistResponse:
    matter = _load_matter(session, context, matter_id)
    draft = _load_draft(session, matter, draft_id, context=context)
    try:
        checklist = save_filing_checklist_state(
            session,
            context=context,
            matter=matter,
            draft=draft,
            items=payload.items,
            court_profile_key=payload.court_profile,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc
    return _checklist_to_response(checklist)


@router.get(
    "/matters/{matter_id}/drafts/{draft_id}/court-profile",
    response_model=DraftCourtProfileStateResponse,
    summary="Get persisted court profile selection and missing-facts advisory for a draft.",
    tags=["drafting"],
)
def get_draft_court_profile(
    matter_id: str,
    draft_id: str,
    context: CurrentContext,
    session: DbSession,
) -> DraftCourtProfileStateResponse:
    state = get_draft_court_profile_state(
        session,
        context=context,
        matter_id=matter_id,
        draft_id=draft_id,
    )
    return DraftCourtProfileStateResponse.model_validate(state)


@router.patch(
    "/matters/{matter_id}/drafts/{draft_id}/court-profile",
    response_model=DraftRecord,
    summary="Update a draft's court profile and optionally regenerate the draft body.",
    tags=["drafting"],
)
def patch_draft_court_profile(
    request: Request,
    matter_id: str,
    draft_id: str,
    payload: DraftCourtProfileUpdateRequest,
    context: DraftEditor,
    session: DbSession,
) -> DraftRecord:
    if payload.regenerate:
        snapshot = _request_platform_admin_snapshot(
            request, session, context.membership.user_id,
        )
        if not membership_has_capability(
            session,
            context.membership,
            "drafts:generate",
            platform_admin_snapshot=snapshot,
        ):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Capability 'drafts:generate' is required to regenerate the draft.",
            )
    draft = update_draft_court_profile(
        session,
        context=context,
        matter_id=matter_id,
        draft_id=draft_id,
        court_profile=payload.court_profile,
        regenerate=payload.regenerate,
        focus_note=payload.focus_note,
    )
    return DraftRecord.model_validate(load_draft_record(draft))


@router.post(
    "/matters/{matter_id}/drafts/{draft_id}/generate",
    response_model=DraftRecord,
    summary="Generate or regenerate a draft version applying the selected court profile.",
    tags=["drafting"],
)
@limiter.limit(ai_route_rate_limit, key_func=tenant_aware_key)
def post_draft_generate_with_profile(
    request: Request,
    matter_id: str,
    draft_id: str,
    payload: DraftGenerateRequest,
    context: DraftGenerator,
    session: DbSession,
) -> DraftRecord:
    draft = generate_draft_version(
        session,
        context=context,
        matter_id=matter_id,
        draft_id=draft_id,
        focus_note=payload.focus_note,
        template_key=payload.template_key,
        court_profile_key=payload.court_profile,
    )
    return DraftRecord.model_validate(load_draft_record(draft))
