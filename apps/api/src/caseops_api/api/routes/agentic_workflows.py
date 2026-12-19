"""FastAPI routes for Phase 4 Agentic Workflows, Builder & Audio Transcripts (GAP-30, GAP-05)."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query

from caseops_api.api.dependencies import DbSession, require_capability
from caseops_api.schemas.workflows_addin_connectors import (
    AgentWorkflowCatalogResponse,
    AgentWorkflowDecisionRequest,
    AgentWorkflowRunCreateRequest,
    AgentWorkflowRunListResponse,
    AgentWorkflowRunRecord,
    AgentWorkflowTemplateCreateRequest,
    AgentWorkflowTemplateListResponse,
    AgentWorkflowTemplateRecord,
    AudioTranscriptIngestRequest,
    AudioTranscriptListResponse,
    AudioTranscriptRecordResponse,
    AudioTranscriptSearchResponse,
)
from caseops_api.services.agentic_workflows import (
    create_agent_workflow_template,
    decide_workflow_run_from_request,
    get_agent_workflow_catalog,
    get_agent_workflow_run,
    list_agent_workflow_runs,
    list_agent_workflow_templates,
    start_agent_workflow_run,
)
from caseops_api.services.enterprise_connectors_and_audio import (
    ingest_audio_transcript_from_request,
    list_audio_transcripts,
    search_audio_transcripts,
)
from caseops_api.services.session_context import SessionContext

router = APIRouter()

AuthenticatedUser = Annotated[SessionContext, Depends(require_capability("authorities:search"))]
FeeEarnerUser = Annotated[SessionContext, Depends(require_capability("ai:generate"))]
PartnerApprover = Annotated[SessionContext, Depends(require_capability("drafts:review"))]


@router.get(
    "/catalog",
    response_model=AgentWorkflowCatalogResponse,
    summary=(
        "List the 25 pre-built legal workflow agents, supported DAG node types, "
        "and Temporal backend status."
    ),
)
def get_workflow_catalog(
    context: AuthenticatedUser,
    category: Annotated[str | None, Query(max_length=64)] = None,
) -> AgentWorkflowCatalogResponse:
    _ = context
    return get_agent_workflow_catalog(category=category)


@router.get(
    "/templates",
    response_model=AgentWorkflowTemplateListResponse,
    summary="List tenant-defined custom no-code workflow DAG templates.",
)
def get_workflow_templates(
    context: AuthenticatedUser,
    session: DbSession,
) -> AgentWorkflowTemplateListResponse:
    return list_agent_workflow_templates(session, context)


@router.post(
    "/templates",
    response_model=AgentWorkflowTemplateRecord,
    status_code=201,
    summary=(
        "Validate DAG topology (Kahn cycle detection) and save a custom no-code workflow template."
    ),
)
def post_workflow_template(
    payload: AgentWorkflowTemplateCreateRequest,
    context: FeeEarnerUser,
    session: DbSession,
) -> AgentWorkflowTemplateRecord:
    return create_agent_workflow_template(session, context, payload)


@router.get(
    "/runs",
    response_model=AgentWorkflowRunListResponse,
    summary=(
        "List agentic workflow runs visible to the signed-in user after ethical-wall filtering."
    ),
)
def get_workflow_runs(
    context: AuthenticatedUser,
    session: DbSession,
    matter_id: Annotated[str | None, Query(max_length=36)] = None,
) -> AgentWorkflowRunListResponse:
    return list_agent_workflow_runs(session, context, matter_id=matter_id)


@router.post(
    "/runs",
    response_model=AgentWorkflowRunRecord,
    status_code=201,
    summary=(
        "Launch a pre-built or custom DAG workflow run with durable HITL Partner checkpointing."
    ),
)
def post_workflow_run(
    payload: AgentWorkflowRunCreateRequest,
    context: FeeEarnerUser,
    session: DbSession,
) -> AgentWorkflowRunRecord:
    return start_agent_workflow_run(session, context, payload)


@router.get(
    "/runs/{run_id}",
    response_model=AgentWorkflowRunRecord,
    summary="Fetch full step-by-step execution ledger and markdown output for a workflow run.",
)
def get_workflow_run_detail(
    run_id: str,
    context: AuthenticatedUser,
    session: DbSession,
) -> AgentWorkflowRunRecord:
    return get_agent_workflow_run(session, context, run_id)


@router.post(
    "/runs/{run_id}/decision",
    response_model=AgentWorkflowRunRecord,
    summary=(
        "Partner/Admin HITL approval or rejection to resume or halt an awaiting workflow run."
    ),
)
def post_workflow_run_decision(
    run_id: str,
    payload: AgentWorkflowDecisionRequest,
    context: PartnerApprover,
    session: DbSession,
) -> AgentWorkflowRunRecord:
    return decide_workflow_run_from_request(session, context, run_id, payload)


@router.get(
    "/audio-transcripts",
    response_model=AudioTranscriptListResponse,
    summary="List speaker-diarized hearing and deposition audio transcripts visible to caller.",
)
def get_audio_transcripts(
    context: AuthenticatedUser,
    session: DbSession,
    matter_id: Annotated[str | None, Query(max_length=36)] = None,
) -> AudioTranscriptListResponse:
    return list_audio_transcripts(session, context, matter_id=matter_id)


@router.post(
    "/audio-transcripts",
    response_model=AudioTranscriptRecordResponse,
    status_code=201,
    summary=(
        "Ingest WebVTT/SRT/hearing transcript with Indic language tag, "
        "[MM:SS] diarization, and pleading contradiction audit."
    ),
)
def post_audio_transcript(
    payload: AudioTranscriptIngestRequest,
    context: FeeEarnerUser,
    session: DbSession,
) -> AudioTranscriptRecordResponse:
    return ingest_audio_transcript_from_request(session, context, payload)


@router.get(
    "/audio-transcripts/search",
    response_model=AudioTranscriptSearchResponse,
    summary=(
        "Search across diarized hearing and deposition transcripts with "
        "exact [MM:SS] timestamp pins."
    ),
)
def get_search_audio_transcripts(
    context: AuthenticatedUser,
    session: DbSession,
    q: Annotated[str, Query(min_length=1, max_length=200)],
    matter_id: Annotated[str | None, Query(max_length=36)] = None,
) -> AudioTranscriptSearchResponse:
    return search_audio_transcripts(session, context, query=q, matter_id=matter_id)


__all__ = ["router"]
