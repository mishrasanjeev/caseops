"""FastAPI routes for CaseOps Vaults & Bulk Diligence Review Matrices (/api/vaults)."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status
from fastapi.responses import Response

from caseops_api.api.dependencies import (
    DbSession,
    get_current_context,
    require_capability,
)
from caseops_api.schemas.vaults_and_knowledge import (
    ReviewTableTemplateListResponse,
    VaultAskRequest,
    VaultAskResponse,
    VaultCellUpdateRequest,
    VaultCreateRequest,
    VaultDeleteResponse,
    VaultDetailResponse,
    VaultDocumentDetailResponse,
    VaultExtractionCellRecord,
    VaultListResponse,
    VaultRecord,
    VaultReviewTableCreateRequest,
    VaultReviewTableMatrixResponse,
    VaultUploadResponse,
)
from caseops_api.services.session_context import SessionContext
from caseops_api.services.vaults_service import (
    MAX_TOTAL_ARCHIVE_UNPACKED_BYTES,
    ask_vault,
    create_vault,
    create_vault_review_table,
    delete_vault,
    export_review_table_xlsx,
    get_vault_detail,
    get_vault_document_detail,
    get_vault_review_table_matrix,
    ingest_vault_files,
    list_review_table_templates,
    list_vaults,
    run_vault_review_table_extraction,
    update_vault_extraction_cell,
    verify_vault_upload_access,
)

MAX_VAULT_UPLOAD_FILES_PER_REQUEST = 50

router = APIRouter()

CurrentContext = Annotated[SessionContext, Depends(get_current_context)]
VaultCreator = Annotated[SessionContext, Depends(require_capability("contracts:create"))]
VaultEditor = Annotated[SessionContext, Depends(require_capability("contracts:edit"))]
VaultUploader = Annotated[SessionContext, Depends(require_capability("documents:upload"))]
VaultAiRunner = Annotated[SessionContext, Depends(require_capability("ai:generate"))]


@router.get(
    "/templates",
    response_model=ReviewTableTemplateListResponse,
    summary="List the 15 built-in diligence review table templates",
)
def get_vault_review_templates(
    _context: CurrentContext,
) -> ReviewTableTemplateListResponse:
    return list_review_table_templates()


@router.get(
    "/",
    response_model=VaultListResponse,
    summary="List accessible Vaults in the current workspace",
)
def get_workspace_vaults(
    context: CurrentContext,
    session: DbSession,
) -> VaultListResponse:
    return list_vaults(session, context=context)


@router.post(
    "/",
    response_model=VaultRecord,
    summary="Create a new diligence Vault",
)
def post_create_vault(
    payload: VaultCreateRequest,
    context: VaultCreator,
    session: DbSession,
) -> VaultRecord:
    return create_vault(session, context=context, payload=payload)


@router.get(
    "/{vault_id}",
    response_model=VaultDetailResponse,
    summary="Get Vault details, documents, and review tables",
)
def get_single_vault(
    vault_id: str,
    context: CurrentContext,
    session: DbSession,
) -> VaultDetailResponse:
    return get_vault_detail(session, context=context, vault_id=vault_id)


@router.delete(
    "/{vault_id}",
    response_model=VaultDeleteResponse,
    summary="Soft-delete an unwanted or duplicate Vault (Admin/Owner or creator Partner only)",
)
def delete_single_vault(
    vault_id: str,
    context: VaultCreator,
    session: DbSession,
) -> VaultDeleteResponse:
    return delete_vault(session, context=context, vault_id=vault_id)


@router.post(
    "/{vault_id}/upload",
    response_model=VaultUploadResponse,
    summary="Upload multiple files or .zip archives into a Vault",
)
def post_vault_upload(
    vault_id: str,
    files: Annotated[list[UploadFile], File(...)],
    context: VaultUploader,
    session: DbSession,
    folder_path: Annotated[str, Form()] = "/",
) -> VaultUploadResponse:
    if not files:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="At least one file or .zip archive must be uploaded.",
        )
    if len(files) > MAX_VAULT_UPLOAD_FILES_PER_REQUEST:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail=(
                f"At most {MAX_VAULT_UPLOAD_FILES_PER_REQUEST} files may be uploaded per request."
            ),
        )

    # Authorize Vault existence and write/ethical-wall access before buffering upload bytes.
    verify_vault_upload_access(session, context=context, vault_id=vault_id)

    collected: list[tuple[str, str | None, bytes]] = []
    cumulative_bytes = 0
    for item in files:
        remaining = MAX_TOTAL_ARCHIVE_UNPACKED_BYTES - cumulative_bytes
        raw = item.file.read(remaining + 1)
        if len(raw) > remaining:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail="Cumulative vault upload exceeds 100 MiB request ceiling.",
            )
        cumulative_bytes += len(raw)
        collected.append((item.filename or "document.txt", item.content_type, raw))

    return ingest_vault_files(
        session,
        context=context,
        vault_id=vault_id,
        files=collected,
        folder_path=folder_path,
    )


@router.get(
    "/{vault_id}/documents/{doc_id}",
    response_model=VaultDocumentDetailResponse,
    summary="Inspect extracted text and page map of a Vault document",
)
def get_single_vault_document(
    vault_id: str,
    doc_id: str,
    context: CurrentContext,
    session: DbSession,
) -> VaultDocumentDetailResponse:
    return get_vault_document_detail(
        session,
        context=context,
        vault_id=vault_id,
        doc_id=doc_id,
    )


@router.post(
    "/{vault_id}/review-tables",
    response_model=VaultReviewTableMatrixResponse,
    summary="Create a diligence review table from a built-in template and/or custom columns",
)
def post_create_vault_review_table(
    vault_id: str,
    payload: VaultReviewTableCreateRequest,
    context: VaultEditor,
    session: DbSession,
) -> VaultReviewTableMatrixResponse:
    return create_vault_review_table(
        session,
        context=context,
        vault_id=vault_id,
        payload=payload,
    )


@router.get(
    "/{vault_id}/review-tables/{table_id}",
    response_model=VaultReviewTableMatrixResponse,
    summary="Get full Documents x Columns extraction matrix for a review table",
)
def get_single_vault_review_table(
    vault_id: str,
    table_id: str,
    context: CurrentContext,
    session: DbSession,
) -> VaultReviewTableMatrixResponse:
    return get_vault_review_table_matrix(
        session,
        context=context,
        vault_id=vault_id,
        table_id=table_id,
    )


@router.post(
    "/{vault_id}/review-tables/{table_id}/run",
    response_model=VaultReviewTableMatrixResponse,
    summary="Run full-document hierarchical Map-Reduce extraction on a review table",
)
def post_run_vault_review_table(
    vault_id: str,
    table_id: str,
    context: VaultAiRunner,
    session: DbSession,
) -> VaultReviewTableMatrixResponse:
    return run_vault_review_table_extraction(
        session,
        context=context,
        vault_id=vault_id,
        table_id=table_id,
    )


@router.patch(
    "/{vault_id}/cells/{cell_id}",
    response_model=VaultExtractionCellRecord,
    summary="Approve, flag, or annotate an extraction cell",
)
def patch_vault_cell_review(
    vault_id: str,
    cell_id: str,
    payload: VaultCellUpdateRequest,
    context: VaultEditor,
    session: DbSession,
) -> VaultExtractionCellRecord:
    return update_vault_extraction_cell(
        session,
        context=context,
        vault_id=vault_id,
        cell_id=cell_id,
        payload=payload,
    )


@router.post(
    "/{vault_id}/ask",
    response_model=VaultAskResponse,
    summary="Ask a grounded multi-document question across the Vault",
)
def post_ask_vault(
    vault_id: str,
    payload: VaultAskRequest,
    context: VaultAiRunner,
    session: DbSession,
) -> VaultAskResponse:
    return ask_vault(
        session,
        context=context,
        vault_id=vault_id,
        payload=payload,
    )


@router.get(
    "/{vault_id}/review-tables/{table_id}/export.xlsx",
    summary="Export styled openpyxl .xlsx Review Matrix and Citations Audit Ledger",
)
def get_vault_review_table_xlsx(
    vault_id: str,
    table_id: str,
    context: CurrentContext,
    session: DbSession,
) -> Response:
    xlsx_bytes, filename = export_review_table_xlsx(
        session,
        context=context,
        vault_id=vault_id,
        table_id=table_id,
    )
    return Response(
        content=xlsx_bytes,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
