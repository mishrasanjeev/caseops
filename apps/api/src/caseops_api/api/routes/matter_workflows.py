"""Extended matter workflow endpoints (hearings, tasks, orders, proceeding signals)."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query

from caseops_api.api.dependencies import (
    DbSession,
    get_current_context,
    require_capability,
)
from caseops_api.schemas.matters import (
    MatterHearingRecord,
    MatterTaskListResponse,
    MatterTaskRecord,
)
from caseops_api.services.matter_workflows import (
    HearingCompleteRequest,
    HearingDetailsUpdateRequest,
    TaskDeleteResponse,
    TaskManageUpdateRequest,
    ValidatedCourtOrderCreateRequest,
    ValidatedCourtOrderCreateResponse,
    complete_hearing,
    create_validated_court_order_and_extract,
    delete_matter_task,
    list_managed_matter_tasks,
    manage_matter_task,
    update_hearing_details,
)
from caseops_api.services.session_context import SessionContext

router = APIRouter()

CurrentContext = Annotated[SessionContext, Depends(get_current_context)]
MatterEditor = Annotated[
    SessionContext,
    Depends(require_capability("matters:edit")),
]


@router.patch(
    "/{matter_id}/hearings/{hearing_id}/details",
    response_model=MatterHearingRecord,
    summary="Edit hearing date, forum, judge, purpose, status, or outcome summary",
    tags=["matter-workflows"],
)
def patch_matter_hearing_details(
    matter_id: str,
    hearing_id: str,
    payload: HearingDetailsUpdateRequest,
    context: MatterEditor,
    session: DbSession,
) -> MatterHearingRecord:
    return update_hearing_details(
        session,
        context=context,
        matter_id=matter_id,
        hearing_id=hearing_id,
        payload=payload,
    )


@router.post(
    "/{matter_id}/hearings/{hearing_id}/complete",
    response_model=MatterHearingRecord,
    summary="Mark a hearing completed with an optional outcome summary and sync next hearing",
    tags=["matter-workflows"],
)
def post_complete_matter_hearing(
    matter_id: str,
    hearing_id: str,
    context: MatterEditor,
    session: DbSession,
    payload: HearingCompleteRequest | None = None,
) -> MatterHearingRecord:
    return complete_hearing(
        session,
        context=context,
        matter_id=matter_id,
        hearing_id=hearing_id,
        payload=payload or HearingCompleteRequest(),
    )


@router.post(
    "/{matter_id}/orders/create-and-extract",
    response_model=ValidatedCourtOrderCreateResponse,
    summary="Create a validated court order and extract proceeding and compliance signals",
    tags=["matter-workflows"],
)
def post_create_order_and_extract(
    matter_id: str,
    payload: ValidatedCourtOrderCreateRequest,
    context: MatterEditor,
    session: DbSession,
) -> ValidatedCourtOrderCreateResponse:
    return create_validated_court_order_and_extract(
        session,
        context=context,
        matter_id=matter_id,
        payload=payload,
    )


@router.get(
    "/{matter_id}/tasks/managed",
    response_model=MatterTaskListResponse,
    summary="List matter tasks after reconciling due-date automatic creator reassignments",
    tags=["matter-workflows"],
)
def get_managed_matter_tasks(
    matter_id: str,
    context: CurrentContext,
    session: DbSession,
    include_completed: bool = Query(default=True),
) -> MatterTaskListResponse:
    return list_managed_matter_tasks(
        session,
        context=context,
        matter_id=matter_id,
        include_completed=include_completed,
    )


@router.patch(
    "/{matter_id}/tasks/{task_id}/manage",
    response_model=MatterTaskRecord,
    summary="Edit task details or reassign task owner with due-date enforcement",
    tags=["matter-workflows"],
)
def patch_manage_matter_task(
    matter_id: str,
    task_id: str,
    payload: TaskManageUpdateRequest,
    context: MatterEditor,
    session: DbSession,
) -> MatterTaskRecord:
    return manage_matter_task(
        session,
        context=context,
        matter_id=matter_id,
        task_id=task_id,
        payload=payload,
    )


@router.delete(
    "/{matter_id}/tasks/{task_id}",
    response_model=TaskDeleteResponse,
    summary="Delete a matter task and record an audit event",
    tags=["matter-workflows"],
)
def remove_matter_task(
    matter_id: str,
    task_id: str,
    context: MatterEditor,
    session: DbSession,
) -> TaskDeleteResponse:
    return delete_matter_task(
        session,
        context=context,
        matter_id=matter_id,
        task_id=task_id,
    )


__all__ = ["router"]
