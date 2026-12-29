from __future__ import annotations

from datetime import date
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, Query, UploadFile
from fastapi.responses import Response

from caseops_api.api.dependencies import (
    DbSession,
    get_current_context,
    require_capability,
)
from caseops_api.schemas.contract_obligation_context import ContractObligationContextPage
from caseops_api.schemas.contracts import (
    ContractArchiveScopeLiteral,
    ContractAttachmentMetadataUpdateRequest,
    ContractAttachmentRecord,
    ContractClauseCreateRequest,
    ContractClauseRecord,
    ContractCreateRequest,
    ContractLegalReferenceCreateRequest,
    ContractLegalReferenceRecord,
    ContractLegalReferenceUpdateRequest,
    ContractListResponse,
    ContractMetadataUpdateRequest,
    ContractObligationCreateRequest,
    ContractObligationRecord,
    ContractObligationUpdateRequest,
    ContractPlaybookRuleCreateRequest,
    ContractPlaybookRuleRecord,
    ContractRecord,
    ContractRestoreRequest,
    ContractTermRejectRequest,
    ContractTermReviewRequest,
    ContractTermSuggestionCreateRequest,
    ContractTermSuggestionRecord,
    ContractTermSuggestionUpdateRequest,
    ContractUpdateRequest,
    ContractWorkspaceResponse,
    RedlineChangeRecord,
    RedlineParseResponse,
    TenantPlaybookCompareRequest,
    TenantPlaybookCompareResponse,
    TenantPlaybookCreateRequest,
    TenantPlaybookDetail,
    TenantPlaybookListResponse,
    TenantPlaybookRuleCreateRequest,
    TenantPlaybookRuleRecord,
    TenantPlaybookRuleUpdateRequest,
    TenantPlaybookUpdateRequest,
)
from caseops_api.services.contract_attachment_bytes import get_contract_source_bytes
from caseops_api.services.contract_obligation_context import list_contract_obligation_context
from caseops_api.services.contract_redline import parse_redline_docx
from caseops_api.services.contracts import (
    create_contract,
    create_contract_attachment,
    create_contract_clause,
    create_contract_legal_reference,
    create_contract_obligation,
    create_contract_playbook_rule,
    create_contract_term_suggestion,
    get_contract,
    get_contract_workspace,
    list_contract_legal_references,
    list_contracts,
    replace_contract_attachment,
    request_contract_attachment_processing,
    restore_contract,
    review_contract_term_suggestion,
    update_contract,
    update_contract_attachment_metadata,
    update_contract_legal_reference,
    update_contract_metadata,
    update_contract_obligation,
    update_contract_term_suggestion,
)
from caseops_api.services.document_dispatch import dispatch_document_processing_job
from caseops_api.services.session_context import SessionContext
from caseops_api.services.tenant_contract_playbooks import (
    compare_contract_to_tenant_playbook,
    create_tenant_playbook,
    create_tenant_playbook_rule,
    get_tenant_playbook,
    list_tenant_playbook_rules,
    list_tenant_playbooks,
    update_tenant_playbook,
    update_tenant_playbook_rule,
)

router = APIRouter()
CurrentContext = Annotated[SessionContext, Depends(get_current_context)]
ContractCreator = Annotated[SessionContext, Depends(require_capability('contracts:create'))]
ContractEditor = Annotated[SessionContext, Depends(require_capability('contracts:edit'))]
ContractRuleManager = Annotated[
    SessionContext, Depends(require_capability("contracts:manage_rules"))
]
DocumentUploader = Annotated[SessionContext, Depends(require_capability('documents:upload'))]
DocumentManager = Annotated[SessionContext, Depends(require_capability('documents:manage'))]



@router.get(
    "/",
    response_model=ContractListResponse,
    summary="List contracts for the current company",
)
def current_company_contracts(
    context: CurrentContext,
    session: DbSession,
    limit: int | None = None,
    cursor: str | None = None,
    q: Annotated[str | None, Query(max_length=200)] = None,
    include_total: bool = False,
    archive_scope: ContractArchiveScopeLiteral = "active",
) -> ContractListResponse:
    return list_contracts(
        session,
        context=context,
        limit=limit,
        cursor=cursor,
        q=q,
        include_total=include_total,
        archive_scope=archive_scope,
    )


@router.post("/", response_model=ContractRecord, summary="Create a contract in the current company")
def create_current_company_contract(
    payload: ContractCreateRequest,
    context: ContractCreator,
    session: DbSession,
) -> ContractRecord:
    return create_contract(session, context=context, payload=payload)


# ---------------------------------------------------------------------------
# ADP-14: tenant-managed contract playbook admin (must register BEFORE
# the `/{contract_id}` catch-all so the literal `tenant-playbooks` path
# does not collide with a contract_id path param).
# ---------------------------------------------------------------------------


@router.get(
    "/tenant-playbooks",
    response_model=TenantPlaybookListResponse,
    summary="List tenant-managed contract playbooks",
)
def list_current_company_tenant_playbooks(
    context: CurrentContext,
    session: DbSession,
    include_archived: bool = False,
    contract_type_key: str | None = None,
) -> TenantPlaybookListResponse:
    return TenantPlaybookListResponse(
        playbooks=list_tenant_playbooks(
            session,
            context=context,
            include_archived=include_archived,
            contract_type_key=contract_type_key,
        ),
    )


@router.post(
    "/tenant-playbooks",
    response_model=TenantPlaybookDetail,
    summary="Create a tenant-managed contract playbook",
)
def create_current_company_tenant_playbook(
    payload: TenantPlaybookCreateRequest,
    context: ContractRuleManager,
    session: DbSession,
) -> TenantPlaybookDetail:
    return create_tenant_playbook(session, context=context, payload=payload)


@router.get(
    "/tenant-playbooks/{playbook_id}",
    response_model=TenantPlaybookDetail,
    summary="Fetch a tenant-managed contract playbook with rules",
)
def get_current_company_tenant_playbook(
    playbook_id: str,
    context: CurrentContext,
    session: DbSession,
) -> TenantPlaybookDetail:
    return get_tenant_playbook(
        session, context=context, playbook_id=playbook_id,
    )


@router.patch(
    "/tenant-playbooks/{playbook_id}",
    response_model=TenantPlaybookDetail,
    summary="Update or archive a tenant-managed contract playbook",
)
def update_current_company_tenant_playbook(
    playbook_id: str,
    payload: TenantPlaybookUpdateRequest,
    context: ContractRuleManager,
    session: DbSession,
) -> TenantPlaybookDetail:
    return update_tenant_playbook(
        session, context=context, playbook_id=playbook_id, payload=payload,
    )


@router.get(
    "/tenant-playbooks/{playbook_id}/rules",
    response_model=list[TenantPlaybookRuleRecord],
    summary="List rules for a tenant-managed contract playbook",
)
def list_current_company_tenant_playbook_rules(
    playbook_id: str,
    context: CurrentContext,
    session: DbSession,
    include_archived: bool = False,
) -> list[TenantPlaybookRuleRecord]:
    return list_tenant_playbook_rules(
        session,
        context=context,
        playbook_id=playbook_id,
        include_archived=include_archived,
    )


@router.post(
    "/tenant-playbooks/{playbook_id}/rules",
    response_model=TenantPlaybookRuleRecord,
    summary="Add a rule to a tenant-managed contract playbook",
)
def create_current_company_tenant_playbook_rule(
    playbook_id: str,
    payload: TenantPlaybookRuleCreateRequest,
    context: ContractRuleManager,
    session: DbSession,
) -> TenantPlaybookRuleRecord:
    return create_tenant_playbook_rule(
        session, context=context, playbook_id=playbook_id, payload=payload,
    )


@router.patch(
    "/tenant-playbooks/{playbook_id}/rules/{rule_id}",
    response_model=TenantPlaybookRuleRecord,
    summary="Update or archive a tenant-managed contract playbook rule",
)
def update_current_company_tenant_playbook_rule(
    playbook_id: str,
    rule_id: str,
    payload: TenantPlaybookRuleUpdateRequest,
    context: ContractRuleManager,
    session: DbSession,
) -> TenantPlaybookRuleRecord:
    return update_tenant_playbook_rule(
        session,
        context=context,
        playbook_id=playbook_id,
        rule_id=rule_id,
        payload=payload,
    )


@router.get("/{contract_id}", response_model=ContractRecord, summary="Get a contract by id")
def get_current_company_contract(
    contract_id: str,
    context: CurrentContext,
    session: DbSession,
) -> ContractRecord:
    return get_contract(session, context=context, contract_id=contract_id)


@router.get(
    "/{contract_id}/workspace",
    response_model=ContractWorkspaceResponse,
    summary="Get the full contract workspace",
)
def get_current_company_contract_workspace(
    contract_id: str,
    context: CurrentContext,
    session: DbSession,
) -> ContractWorkspaceResponse:
    return get_contract_workspace(session, context=context, contract_id=contract_id)


@router.patch("/{contract_id}", response_model=ContractRecord, summary="Update a contract")
def patch_current_company_contract(
    contract_id: str,
    payload: ContractUpdateRequest,
    context: ContractEditor,
    session: DbSession,
) -> ContractRecord:
    return update_contract(session, context=context, contract_id=contract_id, payload=payload)


@router.patch(
    "/{contract_id}/metadata",
    response_model=ContractRecord,
    summary="Update contract metadata",
)
def patch_current_company_contract_metadata(
    contract_id: str,
    payload: ContractMetadataUpdateRequest,
    context: ContractEditor,
    session: DbSession,
) -> ContractRecord:
    return update_contract_metadata(
        session,
        context=context,
        contract_id=contract_id,
        payload=payload,
    )


@router.post(
    "/{contract_id}/restore",
    response_model=ContractRecord,
    summary="Restore an archived/terminated contract back to active contracts without losing data",
)
def restore_current_company_contract(
    contract_id: str,
    context: ContractEditor,
    session: DbSession,
    payload: ContractRestoreRequest | None = None,
) -> ContractRecord:
    return restore_contract(
        session,
        context=context,
        contract_id=contract_id,
        payload=payload or ContractRestoreRequest(),
    )


@router.get(
    "/{contract_id}/legal-references",
    response_model=list[ContractLegalReferenceRecord],
    summary="List legal references for a contract",
)
def get_current_company_contract_legal_references(
    contract_id: str,
    context: CurrentContext,
    session: DbSession,
) -> list[ContractLegalReferenceRecord]:
    return list_contract_legal_references(
        session,
        context=context,
        contract_id=contract_id,
    )


@router.post(
    "/{contract_id}/legal-references",
    response_model=ContractLegalReferenceRecord,
    summary="Add a legal reference to a contract",
)
def post_current_company_contract_legal_reference(
    contract_id: str,
    payload: ContractLegalReferenceCreateRequest,
    context: ContractEditor,
    session: DbSession,
) -> ContractLegalReferenceRecord:
    return create_contract_legal_reference(
        session,
        context=context,
        contract_id=contract_id,
        payload=payload,
    )


@router.patch(
    "/{contract_id}/legal-references/{reference_id}",
    response_model=ContractLegalReferenceRecord,
    summary="Update a contract legal reference",
)
def patch_current_company_contract_legal_reference(
    contract_id: str,
    reference_id: str,
    payload: ContractLegalReferenceUpdateRequest,
    context: ContractEditor,
    session: DbSession,
) -> ContractLegalReferenceRecord:
    return update_contract_legal_reference(
        session,
        context=context,
        contract_id=contract_id,
        reference_id=reference_id,
        payload=payload,
    )


@router.post(
    "/{contract_id}/term-suggestions",
    response_model=ContractTermSuggestionRecord,
    summary="Create a reviewable contract term suggestion",
)
def post_current_company_contract_term_suggestion(
    contract_id: str,
    payload: ContractTermSuggestionCreateRequest,
    context: ContractEditor,
    session: DbSession,
) -> ContractTermSuggestionRecord:
    return create_contract_term_suggestion(
        session,
        context=context,
        contract_id=contract_id,
        payload=payload,
    )


@router.patch(
    "/{contract_id}/term-suggestions/{suggestion_id}",
    response_model=ContractTermSuggestionRecord,
    summary="Edit terms on a pending contract suggestion",
)
def patch_current_company_contract_term_suggestion(
    contract_id: str,
    suggestion_id: str,
    payload: ContractTermSuggestionUpdateRequest,
    context: ContractEditor,
    session: DbSession,
) -> ContractTermSuggestionRecord:
    return update_contract_term_suggestion(
        session,
        context=context,
        contract_id=contract_id,
        suggestion_id=suggestion_id,
        payload=payload,
    )


@router.post(
    "/{contract_id}/term-suggestions/{suggestion_id}/accept",
    response_model=ContractTermSuggestionRecord,
    summary="Accept a contract term suggestion",
)
def accept_current_company_contract_term_suggestion(
    contract_id: str,
    suggestion_id: str,
    payload: ContractTermReviewRequest,
    context: ContractEditor,
    session: DbSession,
) -> ContractTermSuggestionRecord:
    return review_contract_term_suggestion(
        session,
        context=context,
        contract_id=contract_id,
        suggestion_id=suggestion_id,
        accepted=True,
        expected_updated_at=payload.expected_updated_at,
    )


@router.post(
    "/{contract_id}/term-suggestions/{suggestion_id}/reject",
    response_model=ContractTermSuggestionRecord,
    summary="Reject a contract term suggestion",
)
def reject_current_company_contract_term_suggestion(
    contract_id: str,
    suggestion_id: str,
    context: ContractEditor,
    session: DbSession,
    payload: ContractTermRejectRequest | None = None,
) -> ContractTermSuggestionRecord:
    return review_contract_term_suggestion(
        session,
        context=context,
        contract_id=contract_id,
        suggestion_id=suggestion_id,
        accepted=False,
        expected_updated_at=payload.expected_updated_at if payload else None,
    )


@router.post(
    "/{contract_id}/clauses",
    response_model=ContractClauseRecord,
    summary="Add a clause to a contract",
)
def post_current_company_contract_clause(
    contract_id: str,
    payload: ContractClauseCreateRequest,
    context: ContractEditor,
    session: DbSession,
) -> ContractClauseRecord:
    return create_contract_clause(
        session,
        context=context,
        contract_id=contract_id,
        payload=payload,
    )


@router.post(
    "/{contract_id}/obligations",
    response_model=ContractObligationRecord,
    summary="Add an obligation to a contract",
)
def post_current_company_contract_obligation(
    contract_id: str,
    payload: ContractObligationCreateRequest,
    context: ContractEditor,
    session: DbSession,
) -> ContractObligationRecord:
    return create_contract_obligation(
        session,
        context=context,
        contract_id=contract_id,
        payload=payload,
    )


@router.patch(
    "/{contract_id}/obligations/{obligation_id}",
    response_model=ContractObligationRecord,
    summary="Update an obligation on a contract",
    tags=["contracts"],
)
def patch_current_company_contract_obligation(
    contract_id: str,
    obligation_id: str,
    payload: ContractObligationUpdateRequest,
    context: ContractEditor,
    session: DbSession,
) -> ContractObligationRecord:
    return update_contract_obligation(
        session,
        context=context,
        contract_id=contract_id,
        obligation_id=obligation_id,
        payload=payload,
    )


@router.get(
    "/{contract_id}/obligations",
    response_model=ContractObligationContextPage,
    summary="Read a bounded page of recorded contract obligations",
)
def current_contract_obligations(
    contract_id: str,
    context: CurrentContext,
    session: DbSession,
    limit: Annotated[int, Query(ge=1, le=25)] = 10,
    after: UUID | None = None,
) -> ContractObligationContextPage:
    return list_contract_obligation_context(
        session, context=context, contract_id=contract_id, limit=limit,
        after=str(after) if after is not None else None,
    )


@router.post(
    "/{contract_id}/playbook-rules",
    response_model=ContractPlaybookRuleRecord,
    summary="Add a playbook rule to a contract",
)
def post_current_company_contract_playbook_rule(
    contract_id: str,
    payload: ContractPlaybookRuleCreateRequest,
    context: ContractRuleManager,
    session: DbSession,
) -> ContractPlaybookRuleRecord:
    return create_contract_playbook_rule(
        session,
        context=context,
        contract_id=contract_id,
        payload=payload,
    )


@router.post(
    "/{contract_id}/attachments",
    response_model=ContractAttachmentRecord,
    summary="Upload an attachment into a contract workspace",
)
def post_current_company_contract_attachment(
    contract_id: str,
    file: Annotated[UploadFile, File(...)],
    background_tasks: BackgroundTasks,
    context: DocumentUploader,
    session: DbSession,
    attachment_role: Annotated[str | None, Form()] = None,
    parent_attachment_id: Annotated[str | None, Form()] = None,
    document_date: Annotated[date | None, Form()] = None,
    notes: Annotated[str | None, Form()] = None,
) -> ContractAttachmentRecord:
    attachment, job_id = create_contract_attachment(
        session,
        context=context,
        contract_id=contract_id,
        filename=file.filename or "document",
        content_type=file.content_type,
        stream=file.file,
        attachment_role=attachment_role,
        parent_attachment_id=parent_attachment_id,
        document_date=document_date,
        notes=notes,
    )
    dispatch_document_processing_job(
        session=session,
        background_tasks=background_tasks,
        job_id=job_id,
    )
    return attachment


@router.post(
    "/{contract_id}/attachments/{attachment_id}/replace",
    response_model=ContractAttachmentRecord,
    summary="Replace an existing contract attachment file in place",
    tags=["contracts"],
)
def replace_current_company_contract_attachment(
    contract_id: str,
    attachment_id: str,
    file: Annotated[UploadFile, File(...)],
    background_tasks: BackgroundTasks,
    context: DocumentUploader,
    session: DbSession,
) -> ContractAttachmentRecord:
    attachment, job_id = replace_contract_attachment(
        session,
        context=context,
        contract_id=contract_id,
        attachment_id=attachment_id,
        filename=file.filename or "document",
        content_type=file.content_type,
        stream=file.file,
    )
    dispatch_document_processing_job(
        session=session,
        background_tasks=background_tasks,
        job_id=job_id,
    )
    return attachment


@router.patch(
    "/{contract_id}/attachments/{attachment_id}/metadata",
    response_model=ContractAttachmentRecord,
    summary="Update contract attachment metadata",
)
def patch_current_company_contract_attachment_metadata(
    contract_id: str,
    attachment_id: str,
    payload: ContractAttachmentMetadataUpdateRequest,
    context: ContractEditor,
    session: DbSession,
) -> ContractAttachmentRecord:
    return update_contract_attachment_metadata(
        session,
        context=context,
        contract_id=contract_id,
        attachment_id=attachment_id,
        payload=payload,
    )


@router.post(
    "/{contract_id}/attachments/{attachment_id}/retry",
    response_model=ContractAttachmentRecord,
    summary="Retry contract attachment processing",
)
def retry_current_company_contract_attachment_processing(
    contract_id: str,
    attachment_id: str,
    background_tasks: BackgroundTasks,
    context: DocumentManager,
    session: DbSession,
) -> ContractAttachmentRecord:
    attachment, job_id = request_contract_attachment_processing(
        session,
        context=context,
        contract_id=contract_id,
        attachment_id=attachment_id,
        action="retry",
    )
    dispatch_document_processing_job(
        session=session,
        background_tasks=background_tasks,
        job_id=job_id,
    )
    return attachment


@router.post(
    "/{contract_id}/attachments/{attachment_id}/reindex",
    response_model=ContractAttachmentRecord,
    summary="Reindex a contract attachment",
)
def reindex_current_company_contract_attachment(
    contract_id: str,
    attachment_id: str,
    background_tasks: BackgroundTasks,
    context: DocumentManager,
    session: DbSession,
) -> ContractAttachmentRecord:
    attachment, job_id = request_contract_attachment_processing(
        session,
        context=context,
        contract_id=contract_id,
        attachment_id=attachment_id,
        action="reindex",
    )
    dispatch_document_processing_job(
        session=session,
        background_tasks=background_tasks,
        job_id=job_id,
    )
    return attachment


@router.get(
    "/{contract_id}/attachments/{attachment_id}/download",
    response_class=Response,
    summary="Download a contract attachment",
)
def download_current_company_contract_attachment(
    contract_id: str,
    attachment_id: str,
    context: CurrentContext,
    session: DbSession,
) -> Response:
    source = get_contract_source_bytes(
        session,
        context=context,
        contract_id=contract_id,
        attachment_id=attachment_id,
    )
    return _source_response(source, inline=False)


@router.get(
    "/{contract_id}/attachments/{attachment_id}/preview",
    response_class=Response,
    summary="Read exact verified private PDF or validated DOCX preview bytes",
)
def preview_current_company_contract_attachment(
    contract_id: str,
    attachment_id: str,
    context: CurrentContext,
    session: DbSession,
) -> Response:
    source = get_contract_source_bytes(
        session, context=context, contract_id=contract_id, attachment_id=attachment_id,
        preview=True,
    )
    return _source_response(source, inline=True)


def _source_response(source, *, inline: bool) -> Response:
    from urllib.parse import quote

    disposition = "inline" if inline else "attachment"
    return Response(
        content=source.data, media_type=source.content_type,
        headers={
            "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
            "X-CaseOps-Source-SHA256": source.sha256_hex,
            "Content-Disposition": f"{disposition}; filename*=utf-8''{quote(source.filename)}",
        },
    )


@router.get(
    "/{contract_id}/attachments/{attachment_id}/redline",
    response_model=RedlineParseResponse,
    summary="Parse tracked changes out of a counterparty-redlined DOCX",
)
def parse_contract_attachment_redline(
    contract_id: str,
    attachment_id: str,
    context: CurrentContext,
    session: DbSession,
) -> RedlineParseResponse:
    source = get_contract_source_bytes(
        session,
        context=context,
        contract_id=contract_id,
        attachment_id=attachment_id,
    )
    result = parse_redline_docx(
        source=source.data,
        attachment_name=source.filename,
    )
    return RedlineParseResponse(
        attachment_id=attachment_id,
        attachment_name=result.attachment_name,
        paragraph_count=result.paragraph_count,
        insertion_count=result.insertion_count,
        deletion_count=result.deletion_count,
        move_count=result.move_count,
        uninterpreted_revision_count=result.uninterpreted_revision_count,
        author_counts=result.author_counts,
        changes=[
            RedlineChangeRecord(
                index=change.index,
                kind=change.kind,
                author=change.author,
                timestamp=change.timestamp,
                text=change.text,
                paragraph_index=change.paragraph_index,
                context_before=change.context_before,
                context_after=change.context_after,
            )
            for change in result.changes
        ],
    )


# ---------------------------------------------------------------------------
# ADP-14: tenant-managed contract playbooks (admin) + deterministic compare
# ---------------------------------------------------------------------------


@router.post(
    "/{contract_id}/tenant-playbook-compare",
    response_model=TenantPlaybookCompareResponse,
    summary=(
        "Deterministically compare a contract's extracted clauses against a "
        "tenant-managed playbook"
    ),
    description=(
        "Returns matched / missing / deviation / needs_review findings for "
        "each active rule. Matches link to existing ContractClause rows; "
        "missing findings carry no source link. No LLM call, no writes "
        "beyond a redacted audit row."
    ),
)
def compare_current_company_contract_against_tenant_playbook(
    contract_id: str,
    payload: TenantPlaybookCompareRequest,
    context: ContractEditor,
    session: DbSession,
) -> TenantPlaybookCompareResponse:
    return compare_contract_to_tenant_playbook(
        session,
        context=context,
        contract_id=contract_id,
        playbook_id=payload.playbook_id,
    )
