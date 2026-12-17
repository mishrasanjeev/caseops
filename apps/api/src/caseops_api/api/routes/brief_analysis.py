"""API routes for Opposing Brief & Pleading Analyzer (GAP-23, GAP-24, GAP-25)."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, File, UploadFile

from caseops_api.api.dependencies import DbSession, require_capability
from caseops_api.schemas.brief_analysis import (
    BriefAnalysisRequest,
    BriefAnalysisResponse,
    BriefFileExtractionResponse,
)
from caseops_api.services.brief_analysis import (
    analyze_opposing_brief,
    extract_brief_upload_text,
)
from caseops_api.services.session_context import SessionContext

router = APIRouter()
ResearchUser = Annotated[SessionContext, Depends(require_capability("authorities:search"))]


@router.post(
    "/analyze",
    response_model=BriefAnalysisResponse,
    summary=(
        "Audit an opposing brief or pleading against the live legal corpus for "
        "citation treatments, verbatim quote discrepancies, criminal-code crosswalks, "
        "and recommended counter-authorities."
    ),
)
def post_analyze_opposing_brief(
    payload: BriefAnalysisRequest,
    context: ResearchUser,
    session: DbSession,
) -> BriefAnalysisResponse:
    return analyze_opposing_brief(session, context=context, payload=payload)


@router.post(
    "/extract-file",
    response_model=BriefFileExtractionResponse,
    summary=(
        "Virus-scan and extract readable brief text from an uploaded .pdf, .docx, "
        "or .txt opposing pleading (up to 15 MB)."
    ),
)
def post_extract_brief_file(
    context: ResearchUser,
    file: Annotated[UploadFile, File(...)],
) -> BriefFileExtractionResponse:
    _ = context
    return extract_brief_upload_text(file)


__all__ = ["router"]
