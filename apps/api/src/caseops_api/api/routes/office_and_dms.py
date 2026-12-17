"""Routes for Microsoft Word & Outlook Add-in, Enterprise DMS & eSign (GAP-34, GAP-35, GAP-36)."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query, Response

from caseops_api.api.dependencies import DbSession, require_capability
from caseops_api.schemas.workflows_addin_connectors import (
    ConnectorSyncPreviewRequest,
    ConnectorSyncPreviewResponse,
    DmsCheckinRequest,
    DmsCheckinResponse,
    EnterpriseConnectorListResponse,
    EnterpriseConnectorRecord,
    EnterpriseConnectorUpsertRequest,
    ESignHandoffRequest,
    ESignHandoffResponse,
    GoogleWorkspaceExportMapResponse,
    OutlookFileEmailRequest,
    OutlookFileEmailResponse,
    WordPlaybookReviewRequest,
    WordPlaybookReviewResponse,
    WordProofreadRequest,
    WordProofreadResponse,
    WordVerifyCitationsRequest,
    WordVerifyCitationsResponse,
)
from caseops_api.services.enterprise_connectors_and_audio import (
    checkin_document_version_to_dms,
    create_esign_envelope_handoff,
    get_google_workspace_export_map,
    list_enterprise_connectors,
    run_connector_sync_preview,
    upsert_enterprise_connector,
)
from caseops_api.services.office_addin_service import (
    generate_office_addin_manifest_xml,
    outlook_file_email_to_matter,
    word_playbook_review,
    word_proofread_legal_document,
    word_verify_citations_and_quotes,
)
from caseops_api.services.session_context import SessionContext

router = APIRouter()

AuthenticatedUser = Annotated[SessionContext, Depends(require_capability("authorities:search"))]
ContractUser = Annotated[SessionContext, Depends(require_capability("contracts:edit"))]
DraftUser = Annotated[SessionContext, Depends(require_capability("drafts:edit"))]
CommsUser = Annotated[SessionContext, Depends(require_capability("communications:write"))]
DocUploadUser = Annotated[SessionContext, Depends(require_capability("documents:upload"))]
WorkspaceAdmin = Annotated[SessionContext, Depends(require_capability("workspace:admin"))]


@router.get(
    "/addin/manifest.xml",
    summary="Download unified Microsoft Word & Outlook Office Add-in XML manifest (Schema 1.1).",
)
def get_office_addin_manifest_xml(
    app_base_url: Annotated[str, Query(max_length=255)] = "https://caseops.ai",
) -> Response:
    xml_body = generate_office_addin_manifest_xml(app_base_url=app_base_url)
    return Response(
        content=xml_body,
        media_type="application/xml",
        headers={"Content-Disposition": 'attachment; filename="caseops-office-addin-manifest.xml"'},
    )


@router.post(
    "/addin/word/review",
    response_model=WordPlaybookReviewResponse,
    summary=(
        "Analyze Word contract selection against firm playbook rules and emit "
        "OOXML tracked changes."
    ),
)
def post_word_playbook_review(
    payload: WordPlaybookReviewRequest,
    context: ContractUser,
    session: DbSession,
) -> WordPlaybookReviewResponse:
    return word_playbook_review(
        session,
        context,
        document_text=payload.document_text,
        party_stance=payload.party_stance,
        contract_type=payload.contract_type,
    )


@router.post(
    "/addin/word/verify-citations",
    response_model=WordVerifyCitationsResponse,
    summary=(
        "Verify case citations, verbatim quotes, and IPC->BNS statutory crosswalks inside Word."
    ),
)
def post_word_verify_citations(
    payload: WordVerifyCitationsRequest,
    context: AuthenticatedUser,
    session: DbSession,
) -> WordVerifyCitationsResponse:
    return word_verify_citations_and_quotes(
        session,
        context,
        document_text=payload.document_text,
    )


@router.post(
    "/addin/word/proofread",
    response_model=WordProofreadResponse,
    summary=(
        "Run deterministic legal proofreader for undefined/unused Defined Terms, "
        "broken cross-refs, and MM/DD/YYYY dates."
    ),
)
def post_word_proofread(
    payload: WordProofreadRequest,
    context: DraftUser,
) -> WordProofreadResponse:
    _ = context
    return word_proofread_legal_document(payload.document_text)


@router.post(
    "/addin/outlook/file-email",
    response_model=OutlookFileEmailResponse,
    status_code=201,
    summary=(
        "File an Outlook email to a CaseOps Matter and extract hearing & "
        "statutory limitation dates."
    ),
)
def post_outlook_file_email(
    payload: OutlookFileEmailRequest,
    context: CommsUser,
    session: DbSession,
) -> OutlookFileEmailResponse:
    return outlook_file_email_to_matter(
        session,
        context,
        matter_id=payload.matter_id,
        subject=payload.subject,
        sender=payload.sender,
        received_at_iso=payload.received_at_iso,
        body_text=payload.body_text,
        attachment_names=payload.attachment_names,
        external_message_id=payload.external_message_id,
    )


@router.get(
    "/connectors",
    response_model=EnterpriseConnectorListResponse,
    summary=(
        "List enterprise M365, iManage, NetDocuments, DocuSign, and Aadhaar "
        "eSign connectors for the tenant."
    ),
)
def get_enterprise_connectors(
    context: WorkspaceAdmin,
    session: DbSession,
) -> EnterpriseConnectorListResponse:
    return list_enterprise_connectors(session, context)


@router.put(
    "/connectors/{provider_key}",
    response_model=EnterpriseConnectorRecord,
    summary=(
        "Create or update an enterprise DMS / M365 / eSign connector with "
        "Ethical-Wall ACL Mirroring."
    ),
)
def put_enterprise_connector(
    provider_key: str,
    payload: EnterpriseConnectorUpsertRequest,
    context: WorkspaceAdmin,
    session: DbSession,
) -> EnterpriseConnectorRecord:
    return upsert_enterprise_connector(
        session,
        context,
        provider_key=provider_key,
        payload=payload,
    )


@router.post(
    "/connectors/{provider_key}/sync",
    response_model=ConnectorSyncPreviewResponse,
    summary=(
        "Run sync preview with Matter Ethical-Wall ACL Mirroring and Google "
        "Workspace native export mapping."
    ),
)
def post_enterprise_connector_sync(
    provider_key: str,
    payload: ConnectorSyncPreviewRequest,
    context: WorkspaceAdmin,
    session: DbSession,
) -> ConnectorSyncPreviewResponse:
    return run_connector_sync_preview(
        session,
        context,
        provider_key=provider_key,
        payload=payload,
    )


@router.post(
    "/connectors/{provider_key}/dms-checkin",
    response_model=DmsCheckinResponse,
    status_code=201,
    summary=(
        "Check a redlined .docx / OOXML version back into iManage Work, "
        "NetDocuments, SharePoint, or OneDrive with mirrored ethical walls."
    ),
)
def post_dms_document_checkin(
    provider_key: str,
    payload: DmsCheckinRequest,
    context: DocUploadUser,
    session: DbSession,
) -> DmsCheckinResponse:
    return checkin_document_version_to_dms(
        session,
        context,
        provider_key=provider_key,
        payload=payload,
    )


@router.post(
    "/esign/handoff",
    response_model=ESignHandoffResponse,
    status_code=201,
    summary=(
        "Create a DocuSign or Aadhaar eSign (IT Act Schedule II + State e-Stamp) "
        "signing ceremony handoff."
    ),
)
def post_esign_handoff(
    payload: ESignHandoffRequest,
    context: ContractUser,
    session: DbSession,
) -> ESignHandoffResponse:
    return create_esign_envelope_handoff(session, context, payload)


@router.get(
    "/gdrive/export-map",
    response_model=GoogleWorkspaceExportMapResponse,
    summary="Return native Google Docs/Sheets/Slides -> DOCX/XLSX/PDF export MIME table.",
)
def get_gdrive_export_map(
    context: AuthenticatedUser,
) -> GoogleWorkspaceExportMapResponse:
    _ = context
    return get_google_workspace_export_map()


__all__ = ["router"]
