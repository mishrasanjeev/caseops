from __future__ import annotations

from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from fastapi.responses import FileResponse

from caseops_api.api.dependencies import (
    DbSession,
    get_current_context,
    require_capability,
)
from caseops_api.schemas.outside_counsel import (
    ExternalCounselImportRequest,
    ExternalCounselImportResponse,
    MatterCounselContextResponse,
    OutsideCounselAssignmentCreateRequest,
    OutsideCounselAssignmentRecord,
    OutsideCounselCreateRequest,
    OutsideCounselDetailResponse,
    OutsideCounselDirectorySearchResponse,
    OutsideCounselOverdueCheckResponse,
    OutsideCounselRecommendationRequest,
    OutsideCounselRecommendationResponse,
    OutsideCounselRecord,
    OutsideCounselSpendRecord,
    OutsideCounselSpendRecordCreateRequest,
    OutsideCounselSpendRecordUpdateRequest,
    OutsideCounselSubmissionListResponse,
    OutsideCounselTaskCancelRequest,
    OutsideCounselTaskCreateRequest,
    OutsideCounselTaskListResponse,
    OutsideCounselTaskReassignRequest,
    OutsideCounselTaskRecord,
    OutsideCounselTaskReviewRequest,
    OutsideCounselUpdateRequest,
    OutsideCounselWorkspaceResponse,
)
from caseops_api.services.outside_counsel import (
    create_outside_counsel_assignment,
    create_outside_counsel_profile,
    create_outside_counsel_spend_record,
    get_matter_counsel_context,
    get_outside_counsel_profile_detail,
    get_outside_counsel_recommendations,
    get_outside_counsel_workspace,
    update_outside_counsel_profile,
    update_outside_counsel_spend_record,
)
from caseops_api.services.outside_counsel_directory import (
    import_and_assign_external_counsel,
    search_outside_counsel_directory,
)
from caseops_api.services.outside_counsel_tasks import (
    OC_FILE_RESPONSE_HEADERS,
    check_overdue_oc_tasks,
    create_firm_oc_task,
    firm_cancel_oc_task,
    firm_download_oc_task_file,
    firm_reassign_oc_task,
    firm_review_oc_task,
    list_firm_matter_oc_submissions,
    list_firm_matter_oc_tasks,
)
from caseops_api.services.session_context import SessionContext

router = APIRouter()
CurrentContext = Annotated[SessionContext, Depends(get_current_context)]
CounselManager = Annotated[SessionContext, Depends(require_capability("outside_counsel:manage"))]
CounselRecommender = Annotated[
    SessionContext, Depends(require_capability("outside_counsel:recommend"))
]


@router.get(
    "/search",
    response_model=OutsideCounselDirectorySearchResponse,
    summary="Search workspace outside counsel and Indian external advocate directory (P2-002)",
    tags=["outside_counsel"],
)
def get_outside_counsel_directory_search(
    context: CurrentContext,
    session: DbSession,
    q: str | None = Query(default=None, max_length=200),
    city: str | None = Query(default=None, max_length=120),
    practice_area: str | None = Query(default=None, max_length=120),
    court: str | None = Query(default=None, max_length=200),
    limit: int = Query(default=25, ge=1, le=50),
) -> OutsideCounselDirectorySearchResponse:
    return OutsideCounselDirectorySearchResponse.model_validate(
        search_outside_counsel_directory(
            session,
            context=context,
            q=q,
            city=city,
            practice_area=practice_area,
            court=court,
            limit=limit,
        )
    )


@router.post(
    "/import-and-assign",
    response_model=ExternalCounselImportResponse,
    summary="Import external counsel into workspace and optionally assign to Matter (P2-002)",
    tags=["outside_counsel"],
)
def post_outside_counsel_import_and_assign(
    payload: ExternalCounselImportRequest,
    context: CounselManager,
    session: DbSession,
) -> ExternalCounselImportResponse:
    return ExternalCounselImportResponse.model_validate(
        import_and_assign_external_counsel(
            session,
            context=context,
            name=payload.name,
            firm_name=payload.firm_name,
            city=payload.city,
            state=payload.state,
            courts=payload.courts,
            practice_areas=payload.practice_areas,
            email=payload.email,
            phone=payload.phone,
            source_name=payload.source_name,
            source_url=payload.source_url,
            matter_id=payload.matter_id,
            role_summary=payload.role_summary,
        )
    )


@router.get(
    "/matters/{matter_id}/context",
    response_model=MatterCounselContextResponse,
    summary="Read bounded outside counsel and spend pages for one visible Matter",
    tags=["outside_counsel"],
)
def get_current_matter_counsel_context(
    matter_id: str,
    context: CurrentContext,
    session: DbSession,
    assignment_limit: int = Query(default=10, ge=1, le=25),
    spend_limit: int = Query(default=10, ge=1, le=25),
    assignment_after: str | None = Query(default=None, min_length=36, max_length=36),
    spend_after: str | None = Query(default=None, min_length=36, max_length=36),
) -> MatterCounselContextResponse:
    return get_matter_counsel_context(
        session,
        context=context,
        matter_id=matter_id,
        assignment_limit=assignment_limit,
        spend_limit=spend_limit,
        assignment_after=assignment_after,
        spend_after=spend_after,
    )


@router.get(
    "/workspace",
    response_model=OutsideCounselWorkspaceResponse,
    summary="Get outside counsel, spend, and portfolio analytics for the current company",
    tags=["outside_counsel"],
)
def get_current_company_outside_counsel_workspace(
    context: CurrentContext,
    session: DbSession,
) -> OutsideCounselWorkspaceResponse:
    return get_outside_counsel_workspace(session, context=context)


@router.get(
    "/profiles/{counsel_id}",
    response_model=OutsideCounselDetailResponse,
    summary="Get one outside counsel profile with linked assignments, tasks, invoices, and spend",
    tags=["outside_counsel"],
)
def get_current_company_outside_counsel_profile_detail(
    counsel_id: str,
    context: CurrentContext,
    session: DbSession,
) -> OutsideCounselDetailResponse:
    return get_outside_counsel_profile_detail(session, context=context, counsel_id=counsel_id)


@router.post(
    "/profiles",
    response_model=OutsideCounselRecord,
    summary="Create an outside counsel profile",
    tags=["outside_counsel"],
)
def post_current_company_outside_counsel_profile(
    payload: OutsideCounselCreateRequest,
    context: CounselManager,
    session: DbSession,
) -> OutsideCounselRecord:
    return create_outside_counsel_profile(session, context=context, payload=payload)


@router.patch(
    "/profiles/{counsel_id}",
    response_model=OutsideCounselRecord,
    summary="Update an outside counsel profile",
    tags=["outside_counsel"],
)
def patch_current_company_outside_counsel_profile(
    counsel_id: str,
    payload: OutsideCounselUpdateRequest,
    context: CounselManager,
    session: DbSession,
) -> OutsideCounselRecord:
    return update_outside_counsel_profile(
        session,
        context=context,
        counsel_id=counsel_id,
        payload=payload,
    )


@router.post(
    "/assignments",
    response_model=OutsideCounselAssignmentRecord,
    summary="Link outside counsel to a matter",
    tags=["outside_counsel"],
)
def post_current_company_outside_counsel_assignment(
    payload: OutsideCounselAssignmentCreateRequest,
    context: CounselManager,
    session: DbSession,
) -> OutsideCounselAssignmentRecord:
    return create_outside_counsel_assignment(session, context=context, payload=payload)


@router.post(
    "/spend-records",
    response_model=OutsideCounselSpendRecord,
    summary="Record outside counsel spend against a matter",
    tags=["outside_counsel"],
)
def post_current_company_outside_counsel_spend_record(
    payload: OutsideCounselSpendRecordCreateRequest,
    context: CounselManager,
    session: DbSession,
) -> OutsideCounselSpendRecord:
    return create_outside_counsel_spend_record(session, context=context, payload=payload)


@router.patch(
    "/spend-records/{spend_record_id}",
    response_model=OutsideCounselSpendRecord,
    summary="Update outside counsel spend/payment status",
    tags=["outside_counsel"],
)
def patch_current_company_outside_counsel_spend_record(
    spend_record_id: str,
    payload: OutsideCounselSpendRecordUpdateRequest,
    context: CounselManager,
    session: DbSession,
) -> OutsideCounselSpendRecord:
    return update_outside_counsel_spend_record(
        session,
        context=context,
        spend_record_id=spend_record_id,
        payload=payload,
    )


@router.post(
    "/recommendations",
    response_model=OutsideCounselRecommendationResponse,
    summary="Rank outside counsel options for a matter",
    tags=["outside_counsel"],
)
def post_current_company_outside_counsel_recommendations(
    payload: OutsideCounselRecommendationRequest,
    context: CounselRecommender,
    session: DbSession,
) -> OutsideCounselRecommendationResponse:
    return get_outside_counsel_recommendations(session, context=context, payload=payload)


# ---------- Outside Counsel Task & Submission Workflow (OC Enhancement §7–§8) ----------


@router.get(
    "/matters/{matter_id}/tasks",
    response_model=OutsideCounselTaskListResponse,
    summary="List outside counsel tasks and submissions for a matter",
    tags=["outside_counsel"],
)
def get_firm_matter_oc_tasks(
    matter_id: str,
    context: CurrentContext,
    session: DbSession,
    counsel_id: str | None = Query(default=None),
    task_status: str | None = Query(default=None, alias="status"),
) -> OutsideCounselTaskListResponse:
    return list_firm_matter_oc_tasks(
        session,
        context=context,
        matter_id=matter_id,
        counsel_id=counsel_id,
        task_status=task_status,
    )


@router.post(
    "/matters/{matter_id}/tasks",
    response_model=OutsideCounselTaskRecord,
    summary="Assign a deliverable task to outside counsel on a matter",
    tags=["outside_counsel"],
)
def post_firm_matter_oc_task(
    matter_id: str,
    payload: OutsideCounselTaskCreateRequest,
    context: CounselManager,
    session: DbSession,
) -> OutsideCounselTaskRecord:
    return create_firm_oc_task(session, context=context, matter_id=matter_id, payload=payload)


@router.get(
    "/matters/{matter_id}/submissions",
    response_model=OutsideCounselSubmissionListResponse,
    summary="Search and filter outside counsel submitted documents on a matter",
    tags=["outside_counsel"],
)
def get_firm_matter_oc_submissions(
    matter_id: str,
    context: CurrentContext,
    session: DbSession,
    counsel_id: Annotated[str | None, Query()] = None,
    task_id: Annotated[str | None, Query()] = None,
    review_status: Annotated[str | None, Query()] = None,
    submitted_from: Annotated[date | None, Query()] = None,
    submitted_to: Annotated[date | None, Query()] = None,
    q: Annotated[str | None, Query(max_length=200)] = None,
) -> OutsideCounselSubmissionListResponse:
    return list_firm_matter_oc_submissions(
        session,
        context=context,
        matter_id=matter_id,
        counsel_id=counsel_id,
        task_id=task_id,
        review_status=review_status,
        submitted_from=submitted_from,
        submitted_to=submitted_to,
        q=q,
    )


@router.get(
    "/matters/{matter_id}/tasks/{task_id}/files/{file_id}/download",
    response_class=FileResponse,
    summary="Download or preview an outside counsel submitted deliverable file",
    tags=["outside_counsel"],
)
def download_firm_oc_task_file(
    matter_id: str,
    task_id: str,
    file_id: str,
    context: CurrentContext,
    session: DbSession,
    inline: bool = Query(default=False),
) -> FileResponse:
    task_file, path = firm_download_oc_task_file(
        session,
        context=context,
        matter_id=matter_id,
        task_id=task_id,
        file_id=file_id,
    )
    return FileResponse(
        path=path,
        media_type=task_file.content_type or "application/octet-stream",
        filename=task_file.original_filename,
        content_disposition_type="inline" if inline else "attachment",
        headers=dict(OC_FILE_RESPONSE_HEADERS),
    )


@router.post(
    "/matters/{matter_id}/tasks/{task_id}/review",
    response_model=OutsideCounselTaskRecord,
    summary="Approve, request changes on, or reject an outside counsel task submission",
    tags=["outside_counsel"],
)
def post_firm_review_oc_task(
    matter_id: str,
    task_id: str,
    payload: OutsideCounselTaskReviewRequest,
    context: CounselManager,
    session: DbSession,
) -> OutsideCounselTaskRecord:
    return firm_review_oc_task(
        session,
        context=context,
        matter_id=matter_id,
        task_id=task_id,
        payload=payload,
    )


@router.post(
    "/matters/{matter_id}/tasks/{task_id}/reassign",
    response_model=OutsideCounselTaskRecord,
    summary="Reassign an outside counsel task to another counsel on the matter",
    tags=["outside_counsel"],
)
def post_firm_reassign_oc_task(
    matter_id: str,
    task_id: str,
    payload: OutsideCounselTaskReassignRequest,
    context: CounselManager,
    session: DbSession,
) -> OutsideCounselTaskRecord:
    return firm_reassign_oc_task(
        session,
        context=context,
        matter_id=matter_id,
        task_id=task_id,
        payload=payload,
    )


@router.post(
    "/matters/{matter_id}/tasks/{task_id}/cancel",
    response_model=OutsideCounselTaskRecord,
    summary="Cancel an outside counsel task while preserving history",
    tags=["outside_counsel"],
)
def post_firm_cancel_oc_task(
    matter_id: str,
    task_id: str,
    payload: OutsideCounselTaskCancelRequest,
    context: CounselManager,
    session: DbSession,
) -> OutsideCounselTaskRecord:
    return firm_cancel_oc_task(
        session,
        context=context,
        matter_id=matter_id,
        task_id=task_id,
        payload=payload,
    )


@router.post(
    "/tasks/check-overdue",
    response_model=OutsideCounselOverdueCheckResponse,
    summary="Check overdue and due-soon outside counsel tasks and emit notifications",
    tags=["outside_counsel"],
)
def post_check_overdue_oc_tasks(
    context: CounselManager,
    session: DbSession,
) -> OutsideCounselOverdueCheckResponse:
    return check_overdue_oc_tasks(session, context=context)
