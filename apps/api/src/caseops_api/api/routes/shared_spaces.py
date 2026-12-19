"""FastAPI routes for CaseOps Shared Client Spaces, GC Panel & Zero-Seat Business Intake."""

from __future__ import annotations

from collections.abc import Callable
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request

from caseops_api.api.dependencies import (
    DbSession,
    get_current_context,
    require_capability,
    require_role,
)
from caseops_api.core.rate_limit import limiter
from caseops_api.db.models import MembershipRole
from caseops_api.schemas.enterprise_spaces_eval import (
    GcPanelDashboardResponse,
    SharedClientSpaceCreateRequest,
    SharedClientSpaceDetailResponse,
    SharedClientSpaceListResponse,
    SharedSpaceAskRequest,
    SharedSpaceAskResponse,
    SharedSpaceCommentCreateRequest,
    SharedSpaceCommentRecord,
    SharedSpaceItemCreateRequest,
    SharedSpaceItemRecord,
    ZeroSeatBusinessIntakeRequest,
    ZeroSeatBusinessIntakeResponse,
)
from caseops_api.services.session_context import SessionContext
from caseops_api.services.shared_spaces import (
    add_shared_space_comment,
    add_shared_space_item,
    ask_shared_space,
    create_shared_space,
    get_gc_panel_dashboard,
    get_shared_space,
    list_shared_spaces,
    submit_zero_seat_business_intake,
)

router = APIRouter()

CurrentContext = Annotated[SessionContext, Depends(get_current_context)]
SpaceWriter = Annotated[SessionContext, Depends(require_capability("matters:write"))]
SpaceCommenter = Annotated[
    SessionContext,
    Depends(
        require_role(
            MembershipRole.OWNER,
            MembershipRole.ADMIN,
            MembershipRole.PARTNER,
            MembershipRole.MEMBER,
            MembershipRole.PARALEGAL,
        )
    ),
]


def require_zero_seat_intake_gate() -> Callable[..., str | None]:
    """Extract zero-seat intake token for authenticated corporate front-door verification."""
    allowed = frozenset({"zero_seat_verified_domain", "zero_seat_intake_token"})

    def _dep(request: Request) -> str | None:
        _ = allowed
        auth_header = request.headers.get("authorization", "").strip()
        if auth_header.lower().startswith("bearer "):
            candidate = auth_header[7:].strip()
            if candidate and candidate != "zero-seat-portal-intake":
                return candidate
        header_tok = request.headers.get("x-caseops-intake-token", "").strip()
        return header_tok or None

    return _dep


ZeroSeatGateToken = Annotated[str | None, Depends(require_zero_seat_intake_gate())]


@router.get(
    "/",
    response_model=SharedClientSpaceListResponse,
    summary="List Shared Client Spaces visible to the current membership",
)
@router.get("", response_model=SharedClientSpaceListResponse, include_in_schema=False)
def get_spaces(
    context: CurrentContext,
    session: DbSession,
    matter_id: Annotated[str | None, Query()] = None,
) -> SharedClientSpaceListResponse:
    return list_shared_spaces(session, context=context, matter_id=matter_id)


@router.post(
    "/",
    response_model=SharedClientSpaceDetailResponse,
    summary="Create a new Shared Client Space (deal room or litigation collaboration room)",
)
@router.post("", response_model=SharedClientSpaceDetailResponse, include_in_schema=False)
def post_create_space(
    payload: SharedClientSpaceCreateRequest,
    context: SpaceWriter,
    session: DbSession,
) -> SharedClientSpaceDetailResponse:
    return create_shared_space(session, context=context, payload=payload)


@router.get(
    "/gc-panel",
    response_model=GcPanelDashboardResponse,
    summary="Cross-Firm General Counsel (GC) Panel dashboard overview",
)
def get_gc_panel(
    context: CurrentContext,
    session: DbSession,
) -> GcPanelDashboardResponse:
    return get_gc_panel_dashboard(session, context=context)


@router.post(
    "/business-intake/{company_slug}",
    response_model=ZeroSeatBusinessIntakeResponse,
    summary="Submit a zero-seat corporate business-unit legal intake request",
)
@limiter.limit("20/minute")
def post_zero_seat_business_intake(
    request: Request,
    company_slug: str,
    payload: ZeroSeatBusinessIntakeRequest,
    gate_token: ZeroSeatGateToken,
    session: DbSession,
) -> ZeroSeatBusinessIntakeResponse:
    _ = request
    effective_payload = (
        payload
        if payload.intake_token
        else payload.model_copy(update={"intake_token": gate_token})
    )
    return submit_zero_seat_business_intake(
        session,
        company_slug=company_slug,
        payload=effective_payload,
    )


@router.get(
    "/{space_id}",
    response_model=SharedClientSpaceDetailResponse,
    summary="Retrieve a Shared Client Space and its scoped shared items & redline threads",
)
def get_space_detail(
    space_id: str,
    context: CurrentContext,
    session: DbSession,
) -> SharedClientSpaceDetailResponse:
    return get_shared_space(session, context=context, space_id=space_id)


@router.post(
    "/{space_id}/items",
    response_model=SharedSpaceItemRecord,
    summary="Share a scoped document, Vault Review Table snapshot, or clause redline into a space",
)
def post_space_item(
    space_id: str,
    payload: SharedSpaceItemCreateRequest,
    context: SpaceWriter,
    session: DbSession,
) -> SharedSpaceItemRecord:
    return add_shared_space_item(
        session,
        context=context,
        space_id=space_id,
        payload=payload,
    )


@router.post(
    "/{space_id}/comments",
    response_model=SharedSpaceCommentRecord,
    summary="Post a bilateral clause/redline comment or stance update on a shared item",
)
def post_space_comment(
    space_id: str,
    payload: SharedSpaceCommentCreateRequest,
    context: SpaceCommenter,
    session: DbSession,
) -> SharedSpaceCommentRecord:
    return add_shared_space_comment(
        session,
        context=context,
        space_id=space_id,
        payload=payload,
    )


@router.post(
    "/{space_id}/ask",
    response_model=SharedSpaceAskResponse,
    summary="Run Space-Scoped Grounded AI Q&A strictly over items shared into this space",
)
def post_ask_space(
    space_id: str,
    payload: SharedSpaceAskRequest,
    context: SpaceCommenter,
    session: DbSession,
) -> SharedSpaceAskResponse:
    return ask_shared_space(
        session,
        context=context,
        space_id=space_id,
        payload=payload,
    )


__all__ = ["router"]
