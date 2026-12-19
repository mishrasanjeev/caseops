"""FastAPI routes for Enterprise IAM (SAML/OIDC/SCIM), Owner-Proof Ethical Walls,
10k-Seat Cursor Access Reviews, Cloud KMS CMEK, Outbound Prompt DLP, SIEM, DPDP & LegalBench.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from fastapi.security import HTTPAuthorizationCredentials

from caseops_api.api.dependencies import (
    DbSession,
    bearer_scheme,
    get_current_context,
    require_capability,
)
from caseops_api.db.models import Company, EnterpriseIamPolicy, MembershipRole
from caseops_api.schemas.enterprise_spaces_eval import (
    CmekEnvelopeVerifyRequest,
    CmekEnvelopeVerifyResponse,
    CursorAccessReviewPageResponse,
    DlpPromptScanRequest,
    DlpPromptScanResponse,
    DpdpComplianceJobListResponse,
    DpdpComplianceJobRecord,
    DpdpJobCreateRequest,
    EnterpriseIamPolicyResponse,
    EnterpriseIamPolicyUpdateRequest,
    LegalBenchEvaluationReport,
    LegalBenchRunRequest,
    LegalBenchSuiteCatalogResponse,
    OwnerProofWallInitiateRequest,
    OwnerProofWallPolicyListResponse,
    OwnerProofWallPolicyRecord,
    SamlAssertionValidateRequest,
    SamlAssertionValidateResponse,
    ScimListResponse,
    ScimTokenIssueResponse,
    ScimUserCreateRequest,
    ScimUserPatchRequest,
    ScimUserResource,
    SiemPreviewResponse,
)
from caseops_api.services.enterprise_iam_governance import (
    authenticate_scim_bearer_token,
    build_siem_audit_batch,
    cosign_owner_proof_wall_policy,
    create_dpdp_compliance_job,
    execute_dpdp_compliance_job,
    generate_saml_sp_metadata_xml,
    get_enterprise_iam_policy,
    get_or_create_enterprise_iam_policy_row,
    initiate_owner_proof_wall_policy,
    issue_scim_bearer_token,
    list_access_review_members_cursor,
    list_dpdp_compliance_jobs,
    list_owner_proof_wall_policies,
    scan_and_redact_prompt_dlp,
    scim_list_groups,
    scim_list_users,
    scim_patch_user,
    scim_provision_user,
    update_enterprise_iam_policy,
    validate_saml_or_oidc_assertion,
    verify_cmek_envelope_encryption,
)
from caseops_api.services.legalbench_eval import (
    list_legalbench_suites,
    run_legalbench_evaluation,
)
from caseops_api.services.session_context import SessionContext

router = APIRouter()

WorkspaceAdmin = Annotated[SessionContext, Depends(require_capability("workspace:admin"))]
AccessAdmin = Annotated[SessionContext, Depends(require_capability("matter_access:manage"))]


def require_scim_or_admin_auth() -> Callable[
    ..., tuple[Company, EnterpriseIamPolicy, str | None]
]:
    """Authenticate either an RFC 7644 SCIM 2.0 Bearer token or an Owner/Admin session."""
    roles = frozenset({MembershipRole.OWNER, MembershipRole.ADMIN})

    def _dep(
        request: Request,
        credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer_scheme)],
        session: DbSession,
    ) -> tuple[Company, EnterpriseIamPolicy, str | None]:
        if credentials is not None and credentials.credentials.startswith("cs_scim_"):
            company, policy = authenticate_scim_bearer_token(
                session,
                raw_token=credentials.credentials,
            )
            return company, policy, None

        context = get_current_context(request, credentials, session)
        if context.membership.role not in roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="SCIM directory management requires a SCIM token or admin/owner role.",
            )
        policy = get_or_create_enterprise_iam_policy_row(
            session,
            company_id=context.company.id,
            actor_membership_id=context.membership.id,
        )
        return context.company, policy, context.membership.id

    return _dep


ScimPrincipal = Annotated[
    tuple[Company, EnterpriseIamPolicy, str | None],
    Depends(require_scim_or_admin_auth()),
]


# ---------------------------------------------------------------------------
# 1. Enterprise IAM Policy, SAML 2.0 & SCIM 2.0
# ---------------------------------------------------------------------------


@router.get(
    "/iam-policy",
    response_model=EnterpriseIamPolicyResponse,
    summary="Retrieve tenant Enterprise IAM, CMEK, DLP, IP allowlist & SIEM configuration",
)
def get_iam_policy(
    context: WorkspaceAdmin,
    session: DbSession,
) -> EnterpriseIamPolicyResponse:
    return get_enterprise_iam_policy(session, context=context)


@router.put(
    "/iam-policy",
    response_model=EnterpriseIamPolicyResponse,
    summary="Update tenant Enterprise IAM, CMEK, DLP, IP allowlist & SIEM configuration",
)
def put_iam_policy(
    payload: EnterpriseIamPolicyUpdateRequest,
    context: WorkspaceAdmin,
    session: DbSession,
) -> EnterpriseIamPolicyResponse:
    return update_enterprise_iam_policy(session, context=context, payload=payload)


@router.get(
    "/saml/metadata.xml",
    summary="Download standards-compliant SAML 2.0 Service Provider Metadata XML",
)
def get_saml_metadata_xml(
    context: WorkspaceAdmin,
    session: DbSession,
) -> Response:
    xml_body = generate_saml_sp_metadata_xml(session, context=context)
    return Response(
        content=xml_body,
        media_type="application/samlmetadata+xml",
    )


@router.post(
    "/saml/validate-assertion",
    response_model=SamlAssertionValidateResponse,
    summary="Validate a SAML 2.0 XML assertion (XXE-hardened) or OIDC ID-token claim set",
)
def post_validate_saml_assertion(
    payload: SamlAssertionValidateRequest,
    context: WorkspaceAdmin,
    session: DbSession,
) -> SamlAssertionValidateResponse:
    return validate_saml_or_oidc_assertion(session, context=context, payload=payload)


@router.post(
    "/scim/token",
    response_model=ScimTokenIssueResponse,
    summary="Issue or rotate a hashed SCIM 2.0 Bearer token (plaintext returned once)",
)
def post_issue_scim_token(
    context: WorkspaceAdmin,
    session: DbSession,
) -> ScimTokenIssueResponse:
    return issue_scim_bearer_token(session, context=context)


@router.get(
    "/scim/v2/Users",
    response_model=ScimListResponse,
    summary="RFC 7644 SCIM 2.0 list & filter workspace Users",
)
def get_scim_users(
    principal: ScimPrincipal,
    session: DbSession,
    filter_expr: Annotated[str | None, Query(alias="filter")] = None,
    start_index: Annotated[int, Query(alias="startIndex", ge=1)] = 1,
    count: Annotated[int, Query(ge=1, le=200)] = 100,
) -> ScimListResponse:
    company, _policy, _actor_id = principal
    return scim_list_users(
        session,
        company=company,
        filter_expr=filter_expr,
        start_index=start_index,
        count=count,
    )


@router.post(
    "/scim/v2/Users",
    response_model=ScimUserResource,
    status_code=status.HTTP_201_CREATED,
    summary="RFC 7644 SCIM 2.0 provision User and CompanyMembership",
)
def post_scim_user(
    payload: ScimUserCreateRequest,
    principal: ScimPrincipal,
    session: DbSession,
) -> ScimUserResource:
    company, policy, actor_id = principal
    return scim_provision_user(
        session,
        company=company,
        policy=policy,
        payload=payload,
        actor_membership_id=actor_id,
    )


@router.patch(
    "/scim/v2/Users/{membership_id}",
    response_model=ScimUserResource,
    summary="RFC 7644 SCIM 2.0 update role/status or instantly offboard (active=False)",
)
def patch_scim_user(
    membership_id: str,
    payload: ScimUserPatchRequest,
    principal: ScimPrincipal,
    session: DbSession,
) -> ScimUserResource:
    company, policy, actor_id = principal
    return scim_patch_user(
        session,
        company=company,
        policy=policy,
        membership_id=membership_id,
        payload=payload,
        actor_membership_id=actor_id,
    )


@router.get(
    "/scim/v2/Groups",
    response_model=ScimListResponse,
    summary="RFC 7644 SCIM 2.0 list workspace Teams as Groups",
)
def get_scim_groups(
    principal: ScimPrincipal,
    session: DbSession,
) -> ScimListResponse:
    company, _policy, _actor_id = principal
    return scim_list_groups(session, company=company)


# ---------------------------------------------------------------------------
# 2. Dual-Custodian Owner-Proof Ethical Walls & 10k-Seat Cursor Access Reviews
# ---------------------------------------------------------------------------


@router.post(
    "/ethical-walls/{wall_id}/owner-proof/initiate",
    response_model=OwnerProofWallPolicyRecord,
    summary="Initiate Dual-Custodian Owner-Proof enforcement on an Ethical Wall (Custodian 1)",
)
def post_initiate_owner_proof_wall(
    wall_id: str,
    context: AccessAdmin,
    session: DbSession,
    payload: OwnerProofWallInitiateRequest | None = None,
) -> OwnerProofWallPolicyRecord:
    enforce_flag = payload.enforce_on_owners if payload is not None else True
    return initiate_owner_proof_wall_policy(
        session,
        context=context,
        ethical_wall_id=wall_id,
        enforce_on_owners=enforce_flag,
    )


@router.post(
    "/ethical-walls/{wall_id}/owner-proof/cosign",
    response_model=OwnerProofWallPolicyRecord,
    summary="Co-sign and activate Dual-Custodian Owner-Proof Ethical Wall (Custodian 2)",
)
def post_cosign_owner_proof_wall(
    wall_id: str,
    context: AccessAdmin,
    session: DbSession,
) -> OwnerProofWallPolicyRecord:
    return cosign_owner_proof_wall_policy(
        session,
        context=context,
        ethical_wall_id=wall_id,
    )


@router.get(
    "/ethical-walls/owner-proof",
    response_model=OwnerProofWallPolicyListResponse,
    summary="List Dual-Custodian Owner-Proof Ethical Wall policies",
)
def get_owner_proof_walls(
    context: AccessAdmin,
    session: DbSession,
) -> OwnerProofWallPolicyListResponse:
    return list_owner_proof_wall_policies(session, context=context)


@router.get(
    "/access-reviews/members-cursor",
    response_model=CursorAccessReviewPageResponse,
    summary="Keyset cursor-paginated membership & grant access review feed (10,000+ seats)",
)
def get_access_review_members_cursor(
    context: AccessAdmin,
    session: DbSession,
    limit: Annotated[int, Query(ge=1, le=500)] = 100,
    cursor: Annotated[str | None, Query()] = None,
) -> CursorAccessReviewPageResponse:
    return list_access_review_members_cursor(
        session,
        context=context,
        limit=limit,
        cursor=cursor,
    )


# ---------------------------------------------------------------------------
# 3. Cloud KMS CMEK, Outbound Prompt DLP, SIEM & India DPDP Act 2023
# ---------------------------------------------------------------------------


@router.post(
    "/cmek/verify-envelope",
    response_model=CmekEnvelopeVerifyResponse,
    summary="Run AES-256-GCM Cloud KMS CMEK envelope key-wrap & Mumbai residency check",
)
def post_verify_cmek_envelope(
    payload: CmekEnvelopeVerifyRequest,
    context: WorkspaceAdmin,
    session: DbSession,
) -> CmekEnvelopeVerifyResponse:
    return verify_cmek_envelope_encryption(session, context=context, payload=payload)


@router.post(
    "/dlp/scan",
    response_model=DlpPromptScanResponse,
    summary="Scan and redact/block Indian PAN, Aadhaar, GSTIN, PII, MNPI & secrets in LLM prompts",
)
def post_scan_prompt_dlp(
    payload: DlpPromptScanRequest,
    context: WorkspaceAdmin,
    session: DbSession,
) -> DlpPromptScanResponse:
    return scan_and_redact_prompt_dlp(session, context=context, payload=payload)


@router.get(
    "/siem/preview",
    response_model=SiemPreviewResponse,
    summary="Preview structured CEF / JSON SIEM audit stream for Sentinel, Splunk & Datadog",
)
def get_siem_preview(
    context: WorkspaceAdmin,
    session: DbSession,
    format_type: Annotated[str, Query(alias="format")] = "cef",
    limit: Annotated[int, Query(ge=1, le=200)] = 25,
) -> SiemPreviewResponse:
    return build_siem_audit_batch(
        session,
        context=context,
        fmt=format_type,
        limit=limit,
    )


@router.get(
    "/dpdp/jobs",
    response_model=DpdpComplianceJobListResponse,
    summary="List India DPDP Act 2023 DSAR Export & Right-to-Erasure compliance jobs",
)
def get_dpdp_jobs(
    context: WorkspaceAdmin,
    session: DbSession,
) -> DpdpComplianceJobListResponse:
    return list_dpdp_compliance_jobs(session, context=context)


@router.post(
    "/dpdp/jobs",
    response_model=DpdpComplianceJobRecord,
    summary="Create an India DPDP Act 2023 DSAR Export or Right-to-Erasure job",
)
def post_create_dpdp_job(
    payload: DpdpJobCreateRequest,
    context: WorkspaceAdmin,
    session: DbSession,
) -> DpdpComplianceJobRecord:
    return create_dpdp_compliance_job(session, context=context, payload=payload)


@router.post(
    "/dpdp/jobs/{job_id}/execute",
    response_model=DpdpComplianceJobRecord,
    summary="Execute a DPDP compliance job (fail-closed if active LegalHold blocks erasure)",
)
def post_execute_dpdp_job(
    job_id: str,
    context: WorkspaceAdmin,
    session: DbSession,
) -> DpdpComplianceJobRecord:
    return execute_dpdp_compliance_job(session, context=context, job_id=job_id)


# ---------------------------------------------------------------------------
# 4. CaseOps LegalBench Continuous Substantive Evaluation Suite (GAP-40)
# ---------------------------------------------------------------------------


@router.get(
    "/legalbench/suites",
    response_model=LegalBenchSuiteCatalogResponse,
    summary="List all 6 CaseOps LegalBench substantive evaluation suites",
)
def get_legalbench_suites(
    context: WorkspaceAdmin,
) -> LegalBenchSuiteCatalogResponse:
    _ = context
    return list_legalbench_suites()


@router.post(
    "/legalbench/run",
    response_model=LegalBenchEvaluationReport,
    summary="Run CaseOps LegalBench evaluation suites and compute Precision/Recall/F1 scorecard",
)
def post_run_legalbench(
    context: WorkspaceAdmin,
    session: DbSession,
    payload: LegalBenchRunRequest | None = None,
) -> LegalBenchEvaluationReport:
    return run_legalbench_evaluation(session, context=context, payload=payload)


__all__ = ["router"]
