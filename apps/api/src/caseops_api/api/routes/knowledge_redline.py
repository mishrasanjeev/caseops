"""FastAPI routes for Firm Clause Bank, 26 Corporate Precedents, Market Standards,
and Native Microsoft Word OOXML Track-Changes Redliner (/api/knowledge).
"""

from __future__ import annotations

import base64
import io
import re
from typing import Annotated

from docx import Document as DocxDocument
from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import Response

from caseops_api.api.dependencies import (
    DbSession,
    get_current_context,
    require_capability,
)
from caseops_api.core.redaction import redact_provider_error
from caseops_api.schemas.vaults_and_knowledge import (
    CorporatePrecedentDetail,
    CorporatePrecedentListResponse,
    DocxImportToDraftRequest,
    DocxImportToDraftResponse,
    FirmClauseCreateRequest,
    FirmClauseListResponse,
    FirmClauseRecord,
    InstantiatePrecedentRequest,
    InstantiatePrecedentResponse,
    MarketStandardsResponse,
    MineClausesRequest,
    MineClausesResponse,
    PlaybookRedlineRequest,
    PlaybookRedlineResponse,
    TableOfAuthoritiesRequest,
    TableOfAuthoritiesResponse,
)
from caseops_api.services.knowledge_clause_bank import (
    create_firm_clause,
    get_corporate_precedent_detail,
    get_market_standards_benchmarks,
    instantiate_precedent_into_draft,
    list_corporate_precedents,
    list_firm_clauses,
    mine_clauses_from_document,
)
from caseops_api.services.ooxml_redline import (
    build_table_of_authorities,
    import_docx_into_draft,
    run_playbook_ooxml_redline,
    validate_docx_archive_bytes,
)
from caseops_api.services.session_context import SessionContext

router = APIRouter()

CurrentContext = Annotated[SessionContext, Depends(get_current_context)]
KnowledgeEditor = Annotated[SessionContext, Depends(require_capability("contracts:edit"))]
DraftCreator = Annotated[SessionContext, Depends(require_capability("drafts:create"))]
DraftEditor = Annotated[SessionContext, Depends(require_capability("drafts:edit"))]


@router.get(
    "/clauses",
    response_model=FirmClauseListResponse,
    summary="List approved clauses in the tenant's Firm Clause Bank",
)
def get_clauses(
    context: CurrentContext,
    session: DbSession,
    clause_category: Annotated[str | None, Query(max_length=80)] = None,
    party_stance: Annotated[str | None, Query(max_length=32)] = None,
    tier: Annotated[str | None, Query(max_length=24)] = None,
    contract_type_key: Annotated[str | None, Query(max_length=64)] = None,
    q: Annotated[str | None, Query(max_length=200)] = None,
) -> FirmClauseListResponse:
    return list_firm_clauses(
        session,
        context=context,
        clause_category=clause_category,
        party_stance=party_stance,
        tier=tier,
        contract_type_key=contract_type_key,
        q=q,
    )


@router.post(
    "/clauses",
    response_model=FirmClauseRecord,
    summary="Add an approved clause to the Firm Clause Bank",
)
def post_create_clause(
    payload: FirmClauseCreateRequest,
    context: KnowledgeEditor,
    session: DbSession,
) -> FirmClauseRecord:
    return create_firm_clause(session, context=context, payload=payload)


@router.post(
    "/clauses/mine",
    response_model=MineClausesResponse,
    summary="Mine and categorize deal clauses & metrics from an executed agreement",
)
def post_mine_clauses(
    payload: MineClausesRequest,
    context: KnowledgeEditor,
    session: DbSession,
) -> MineClausesResponse:
    return mine_clauses_from_document(session, context=context, payload=payload)


@router.get(
    "/precedents",
    response_model=CorporatePrecedentListResponse,
    summary="List the 26 Indian Corporate, M&A & Commercial Precedents",
)
def get_precedents(
    _context: CurrentContext,
    practice_group: Annotated[str | None, Query(max_length=120)] = None,
    q: Annotated[str | None, Query(max_length=200)] = None,
) -> CorporatePrecedentListResponse:
    return list_corporate_precedents(practice_group=practice_group, q=q)


@router.get(
    "/precedents/{precedent_key}",
    response_model=CorporatePrecedentDetail,
    summary="Inspect a Corporate Precedent with practice notes and statutory checklist",
)
def get_single_precedent(
    precedent_key: str,
    context: CurrentContext,
) -> CorporatePrecedentDetail:
    return get_corporate_precedent_detail(precedent_key, context=context)


@router.post(
    "/precedents/{precedent_key}/instantiate",
    response_model=InstantiatePrecedentResponse,
    summary="Instantiate a Corporate Precedent into a CaseOps Draft & DraftVersion",
)
def post_instantiate_precedent(
    precedent_key: str,
    payload: InstantiatePrecedentRequest,
    context: DraftCreator,
    session: DbSession,
) -> InstantiatePrecedentResponse:
    return instantiate_precedent_into_draft(
        session,
        context=context,
        precedent_key=precedent_key,
        payload=payload,
    )


@router.get(
    "/market-standards",
    response_model=MarketStandardsResponse,
    summary="Compute p25/p50/p75/p90 Indian deal-term Market Standards benchmarks",
)
def get_market_standards(
    context: CurrentContext,
    session: DbSession,
    contract_type_key: Annotated[str | None, Query(max_length=64)] = None,
) -> MarketStandardsResponse:
    return get_market_standards_benchmarks(
        session,
        context=context,
        contract_type_key=contract_type_key,
    )


@router.post(
    "/ooxml/playbook-redline",
    response_model=PlaybookRedlineResponse,
    summary=(
        "Evaluate contract against party-stance Playbook and build "
        "native OOXML Track-Changes redline"
    ),
)
def post_ooxml_playbook_redline(
    payload: PlaybookRedlineRequest,
    context: KnowledgeEditor,
    session: DbSession,
) -> PlaybookRedlineResponse:
    resp, _ = run_playbook_ooxml_redline(session, context=context, payload=payload)
    return resp


@router.post(
    "/ooxml/playbook-redline/download.docx",
    summary="Download native Microsoft Word Track-Changes & Margin-Comments .docx redline",
)
def post_ooxml_playbook_redline_download(
    payload: PlaybookRedlineRequest,
    context: KnowledgeEditor,
    session: DbSession,
) -> Response:
    _, docx_bytes = run_playbook_ooxml_redline(session, context=context, payload=payload)
    stem = (
        re.sub(r"[^A-Za-z0-9_-]+", "-", payload.filename.rsplit(".", 1)[0]).strip("-")[:60]
        or "contract"
    )
    out_name = f"{stem}_{payload.party_stance}_redlined.docx"
    return Response(
        content=docx_bytes,
        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        headers={"Content-Disposition": f'attachment; filename="{out_name}"'},
    )


@router.post(
    "/ooxml/import-to-draft",
    response_model=DocxImportToDraftResponse,
    summary=(
        "Import .docx into CaseOps Drafting Studio preserving "
        "headings, numbering, defined terms, and tables"
    ),
)
def post_ooxml_import_to_draft(
    payload: DocxImportToDraftRequest,
    context: DraftCreator,
    session: DbSession,
) -> DocxImportToDraftResponse:
    return import_docx_into_draft(session, context=context, payload=payload)


@router.post(
    "/ooxml/table-of-authorities",
    response_model=TableOfAuthoritiesResponse,
    summary=(
        "Generate grouped Table of Authorities (SC, HC/Tribunals, Statutes) from brief or .docx"
    ),
)
def post_ooxml_table_of_authorities(
    payload: TableOfAuthoritiesRequest,
    _context: DraftEditor,
) -> TableOfAuthoritiesResponse:
    text = (payload.text or "").strip()
    if payload.docx_base64:
        try:
            raw = base64.b64decode(payload.docx_base64, validate=True)
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid base64 encoding for docx_base64.",
            ) from exc
        validate_docx_archive_bytes(raw, filename="table_of_authorities.docx")
        try:
            doc = DocxDocument(io.BytesIO(raw))
            text = "\n\n".join(p.text.strip() for p in doc.paragraphs if p.text.strip())
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"Cannot parse .docx for Table of Authorities: {redact_provider_error(exc)}",
            ) from exc
    if not text:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Provide text or docx_base64 to build a Table of Authorities.",
        )
    return build_table_of_authorities(text)
