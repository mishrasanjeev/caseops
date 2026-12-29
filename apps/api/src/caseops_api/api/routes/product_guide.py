from __future__ import annotations

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, Field

from caseops_api.api.dependencies import DbSession, get_current_context, require_role
from caseops_api.db.models import MembershipRole
from caseops_api.services.capabilities import resolve_membership_capabilities
from caseops_api.services.product_guide import (
    MAX_ASK_CHARS,
    MAX_QUERY_CHARS,
    MAX_RESULTS,
    _is_ios_billing_excluded,
    ask_product_guide,
    load_product_guide_catalog,
    search_product_guide,
)
from caseops_api.services.session_context import SessionContext

router = APIRouter()
CurrentContext = Annotated[SessionContext, Depends(get_current_context)]
AnyRoleContext = Annotated[SessionContext, Depends(require_role(*MembershipRole))]


class ProductGuideSectionResponse(BaseModel):
    id: str
    title: str
    summary: str
    keywords: list[str]
    aliases: list[str]
    href: str


class ProductGuideCatalogResponse(BaseModel):
    schema_version: int
    corpus_id: str
    content_version: str
    display_version: str
    language: str
    canonical_path: str
    updated_on: str
    catalog_fingerprint: str
    sections: list[ProductGuideSectionResponse]


class ProductGuideSearchResultResponse(BaseModel):
    kind: Literal["guide", "command"]
    id: str
    title: str
    summary: str
    href: str
    required_capabilities: list[str]


class ProductGuidePermissionResponse(BaseModel):
    required_capabilities: list[str]
    message: str


class ProductGuideSearchResponse(BaseModel):
    status: Literal["matched", "permission_required", "no_match"]
    version_status: Literal["current", "stale"]
    content_version: str
    catalog_fingerprint: str
    query: str
    results: list[ProductGuideSearchResultResponse]
    permission: ProductGuidePermissionResponse | None
    suggested_queries: list[str]


class ProductGuideAskRequest(BaseModel):
    question: str = Field(min_length=2, max_length=MAX_ASK_CHARS)
    client_version: str | None = Field(default=None, max_length=64)


class ProductGuideAnswerSourceResponse(BaseModel):
    id: str
    title: str
    summary: str
    href: str


class ProductGuideAskResponse(BaseModel):
    status: Literal["answered", "permission_required", "no_match", "out_of_scope_legal"]
    version_status: Literal["current", "stale"]
    content_version: str
    catalog_fingerprint: str
    question: str
    answer: str
    steps: list[str]
    sources: list[ProductGuideAnswerSourceResponse]
    quick_actions: list[ProductGuideSearchResultResponse]
    permission: ProductGuidePermissionResponse | None
    suggested_questions: list[str]


@router.get(
    "/catalog",
    response_model=ProductGuideCatalogResponse,
    summary="Read the approved, versioned Product Guide section index.",
)
async def get_product_guide_catalog(request: Request) -> ProductGuideCatalogResponse:
    catalog = load_product_guide_catalog()
    is_ios = (request.headers.get("X-CaseOps-Client-Platform") or "").strip().lower() == "ios"
    sections = [
        section
        for section in catalog["sections"]
        if not (
            is_ios
            and _is_ios_billing_excluded(
                item_id=str(section.get("id") or ""),
                title=str(section.get("title") or ""),
                href=f"/guide#{section.get('id', '')}",
            )
        )
    ]
    return ProductGuideCatalogResponse(
        schema_version=catalog["schema_version"],
        corpus_id=catalog["corpus_id"],
        content_version=catalog["content_version"],
        display_version=catalog["display_version"],
        language=catalog["language"],
        canonical_path=catalog["canonical_path"],
        updated_on=catalog["updated_on"],
        catalog_fingerprint=catalog["fingerprint"],
        sections=[
            ProductGuideSectionResponse(
                **section,
                href=f"/guide#{section['id']}",
            )
            for section in sections
        ],
    )


@router.get(
    "/search",
    response_model=ProductGuideSearchResponse,
    summary="Search approved help topics and capability-filtered navigation commands.",
)
def search_product_guide_catalog(
    request: Request,
    context: CurrentContext,
    session: DbSession,
    q: Annotated[str, Query(min_length=2, max_length=MAX_QUERY_CHARS)],
    limit: Annotated[int, Query(ge=1, le=MAX_RESULTS)] = 8,
    client_version: Annotated[str | None, Query(max_length=64)] = None,
) -> ProductGuideSearchResponse:
    capabilities = resolve_membership_capabilities(session, context.membership)
    return ProductGuideSearchResponse.model_validate(
        search_product_guide(
            q,
            capabilities=capabilities,
            limit=limit,
            client_version=client_version,
            client_platform=request.headers.get("X-CaseOps-Client-Platform"),
        )
    )


@router.post(
    "/ask",
    response_model=ProductGuideAskResponse,
    summary="Answer how-to questions strictly from the approved CaseOps User Guide.",
)
def ask_product_guide_help(
    request: Request,
    payload: ProductGuideAskRequest,
    context: AnyRoleContext,
    session: DbSession,
) -> ProductGuideAskResponse:
    capabilities = resolve_membership_capabilities(session, context.membership)
    return ProductGuideAskResponse.model_validate(
        ask_product_guide(
            payload.question,
            capabilities=capabilities,
            client_version=payload.client_version,
            client_platform=request.headers.get("X-CaseOps-Client-Platform"),
        )
    )
