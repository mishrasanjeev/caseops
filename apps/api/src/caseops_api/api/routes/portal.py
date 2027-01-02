"""Phase C-1 (2026-04-24) — /api/portal/* surface.

The portal is the external-user entry point: clients (P8) and
outside counsel (P9) sign in here via magic link. Two router groups
land in this module:

- ``router`` — the unauthenticated / portal-session-protected calls
  (request-link, verify-link, logout, me).
- ``admin_router`` — the inviting endpoints, mounted under /admin so
  workspace owners and admins can mint PortalUsers and grants.

The two share zero auth surface: the admin router rides on the
internal ``get_current_context`` dependency; the public router
either takes no auth (request/verify) or rides on
``get_current_portal_user``.
"""

from __future__ import annotations

from datetime import date, datetime
from typing import Annotated, Literal

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    HTTPException,
    Query,
    Request,
    Response,
    UploadFile,
    status,
)
from fastapi.responses import FileResponse
from pydantic import BaseModel, EmailStr, Field, ValidationInfo, field_validator, model_validator

from caseops_api.api.dependencies import (
    DbSession,
    get_current_context,
    get_current_portal_user,
    require_capability,
)
from caseops_api.core.cookies import (
    clear_portal_session_cookie,
    issue_portal_session_cookie,
)
from caseops_api.core.rate_limit import limiter, portal_request_link_rate_limit
from caseops_api.core.security import (
    PORTAL_SESSION_TTL_MINUTES,
    create_portal_session_token,
)
from caseops_api.core.settings import get_settings, is_non_local_env
from caseops_api.db.models import AuditActorType, AuditResult, PortalUser
from caseops_api.schemas.clients import (
    ClientKycDocumentListResponse,
    ClientKycDocumentRecord,
    KycDocumentTypeLiteral,
)
from caseops_api.schemas.outside_counsel import (
    OutsideCounselTaskFileRecord,
    OutsideCounselTaskListResponse,
    OutsideCounselTaskPriorityLiteral,
    OutsideCounselTaskRecord,
)
from caseops_api.services.aadhaar_privacy import reject_full_aadhaar
from caseops_api.services.audit import record_audit, record_from_context
from caseops_api.services.client_kyc_documents import (
    KYC_FILE_RESPONSE_HEADERS,
    get_portal_kyc_document_download,
    kyc_display_filename,
    list_portal_kyc_documents,
    remove_portal_kyc_document,
    upload_portal_kyc_document,
)
from caseops_api.services.field_validation import validate_meaningful_text
from caseops_api.services.forum_catalog import matter_court_website_url
from caseops_api.services.matter_billing import normalise_gstin, normalise_pan
from caseops_api.services.outside_counsel_tasks import (
    OC_FILE_RESPONSE_HEADERS,
    create_oc_tasks_for_grant,
    list_portal_oc_tasks,
    portal_delete_staged_task_file,
    portal_download_reference_document,
    portal_download_task_file,
    portal_replace_task_file,
    portal_start_oc_task,
    portal_submit_oc_task,
    portal_update_oc_task_status,
    portal_upload_task_file,
)
from caseops_api.services.pdf_fonts import UNPRINTABLE_TEXT_MESSAGE, pdf_text_supported
from caseops_api.services.portal_auth import (
    invite_portal_user,
    list_active_grants,
    request_magic_link,
    verify_magic_link,
)
from caseops_api.services.portal_grants import (
    list_company_matter_portal_grants,
    revoke_matter_portal_grant,
)
from caseops_api.services.portal_mailer import (
    portal_verify_url,
    send_portal_magic_link,
)
from caseops_api.services.portal_matters import (
    get_granted_matter,
    list_granted_matters,
    list_matter_clients_for_portal,
    list_matter_communications,
    list_matter_hearings_for_portal,
    post_matter_reply,
    submit_matter_kyc,
)
from caseops_api.services.portal_outside_counsel import (
    get_oc_assigned_matter,
    list_oc_assigned_matters,
    list_oc_invoices,
    list_oc_time_entries,
    list_oc_work_product,
    submit_oc_invoice,
    submit_oc_time_entry,
    upload_oc_work_product,
)
from caseops_api.services.session_context import SessionContext

router = APIRouter()
admin_router = APIRouter()
CurrentContext = Annotated[SessionContext, Depends(get_current_context)]
CurrentPortalUser = Annotated[PortalUser, Depends(get_current_portal_user)]
PortalInviter = Annotated[
    SessionContext,
    Depends(require_capability("portal:invite")),
]


# ---------- request schemas ----------


class PortalRequestLinkPayload(BaseModel):
    company_slug: str = Field(min_length=2, max_length=120)
    email: EmailStr
    next_path: str | None = Field(default=None, max_length=256)


class PortalVerifyLinkPayload(BaseModel):
    token: str = Field(min_length=10, max_length=200)


class PortalGrantInput(BaseModel):
    matter_id: str = Field(min_length=10, max_length=64)


class PortalInviteTaskInput(BaseModel):
    title: str = Field(min_length=2, max_length=255)
    matter_id: str | None = Field(default=None, max_length=36)
    instructions: str | None = Field(default=None, max_length=8000)
    expected_deliverables: list[str] = Field(default_factory=list, max_length=20)
    priority: OutsideCounselTaskPriorityLiteral = "normal"
    assigned_on: date | None = None
    due_on: date | None = None
    internal_contact_membership_id: str | None = None
    reference_document_ids: list[str] = Field(default_factory=list, max_length=25)
    requires_document: bool = True

    @field_validator("title")
    @classmethod
    def _validate_task_title(cls, value: str) -> str:
        res = validate_meaningful_text(
            value, field_label="Task title", required=True, min_length=2, max_length=255
        )
        assert res is not None
        return res

    @model_validator(mode="after")
    def _due_not_before_assigned(self) -> PortalInviteTaskInput:
        if self.assigned_on and self.due_on and self.due_on < self.assigned_on:
            raise ValueError("Due date cannot be earlier than the assigned date.")
        return self


class PortalInvitePayload(BaseModel):
    email: EmailStr
    full_name: str = Field(min_length=1, max_length=255)
    role: Literal["client", "outside_counsel"]
    matter_ids: list[str] = Field(default_factory=list, max_length=50)
    ip_docket_ids: list[str] = Field(default_factory=list, max_length=50)
    can_upload: bool = False
    can_invoice: bool = False
    can_reply: bool = True
    show_status: bool = True
    show_identifiers: bool = True
    event_kinds: list[str] = Field(default_factory=list, max_length=40)
    deadline_kinds: list[str] = Field(default_factory=list, max_length=40)
    document_categories: list[str] = Field(default_factory=list, max_length=40)
    can_submit_instructions: bool = True
    expires_at: datetime | None = None
    tasks: list[PortalInviteTaskInput] = Field(default_factory=list, max_length=25)

    @field_validator("full_name")
    @classmethod
    def _validate_full_name(cls, value: str) -> str:
        from caseops_api.services.field_validation import validate_person_or_org_name

        cleaned = validate_person_or_org_name(
            value,
            field_label="Client name",
            required=True,
            min_length=2,
            max_length=255,
        )
        assert cleaned is not None
        return cleaned


# ---------- response schemas ----------


class PortalGrantRecord(BaseModel):
    id: str
    target_type: Literal["matter", "ip_docket"]
    target_id: str
    matter_id: str | None
    ip_docket_record_id: str | None
    role: Literal["client", "outside_counsel"]
    scope_json: dict | None
    granted_at: str
    expires_at: str | None = None
    revoked_at: str | None = None
    row_version: int


class PortalUserRecord(BaseModel):
    id: str
    company_id: str
    email: str
    full_name: str
    role: Literal["client", "outside_counsel"]
    last_signed_in_at: str | None = None


class PortalSessionResponse(BaseModel):
    portal_user: PortalUserRecord
    grants: list[PortalGrantRecord]


class PortalRequestLinkResponse(BaseModel):
    """Always 200 with the same shape regardless of whether the email
    matched a real PortalUser. Prevents email-enumeration through
    response timing or shape diff."""

    delivered: Literal[True] = True
    # In NON-prod environments only, the test harness can read this
    # field to drive the verify call without scraping email. In prod
    # this is always None and the real magic link is sent via
    # AutoMail; see PHASE_C_KICKOFF_2026-04-24.md.
    debug_token: str | None = None


class PortalInviteResponse(BaseModel):
    portal_user: PortalUserRecord
    grants: list[PortalGrantRecord]
    tasks: list[OutsideCounselTaskRecord] = Field(default_factory=list)
    debug_token: str | None = None  # NON-prod only.


class AdminMatterPortalGrantRecord(BaseModel):
    id: str
    portal_user_id: str
    portal_user_name: str
    portal_user_email: str
    role: Literal["client", "outside_counsel"]
    matter_id: str
    matter_title: str
    matter_code: str | None = None
    scope_json: dict | None = None
    granted_at: str
    expires_at: str | None = None
    revoked_at: str | None = None
    row_version: int
    active: bool


class AdminMatterPortalGrantListResponse(BaseModel):
    grants: list[AdminMatterPortalGrantRecord]


class AdminRevokeMatterGrantPayload(BaseModel):
    reason: str | None = Field(default=None, max_length=1000)


# ---------- Phase C-2 (MOD-TS-015) — client portal matter surface ----------


class PortalMatterRecord(BaseModel):
    id: str
    title: str
    matter_code: str | None
    status: str
    practice_area: str | None
    forum_level: str | None
    court_name: str | None
    court_website_url: str | None = None
    next_hearing_on: str | None


class PortalMatterListResponse(BaseModel):
    matters: list[PortalMatterRecord]


class PortalCommunicationRecord(BaseModel):
    id: str
    direction: Literal["inbound", "outbound"]
    channel: str
    subject: str | None
    body: str
    occurred_at: str
    status: str
    posted_by_portal_user: bool


class PortalCommunicationListResponse(BaseModel):
    communications: list[PortalCommunicationRecord]


class PortalReplyPayload(BaseModel):
    body: str = Field(min_length=1, max_length=8000)


class PortalHearingRecord(BaseModel):
    id: str
    hearing_on: str  # date YYYY-MM-DD
    forum_name: str
    judge_name: str | None
    purpose: str
    status: str
    outcome_note: str | None


class PortalHearingListResponse(BaseModel):
    hearings: list[PortalHearingRecord]


class PortalKycDocument(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    note: str | None = Field(default=None, max_length=400)

    # BUG-003: never store a full Aadhaar number typed into a note.
    _text_holds_no_aadhaar = field_validator("name", "note")(reject_full_aadhaar)


class PortalKycSubmitPayload(BaseModel):
    # Codex M3 (2026-04-24): explicit client_id is mandatory so a
    # portal user on a multi-client matter cannot inadvertently (or
    # maliciously) reset a co-client's KYC state.
    client_id: str = Field(min_length=10, max_length=64)
    documents: list[PortalKycDocument] = Field(
        default_factory=list,
        max_length=20,
    )


class PortalKycSubmitResponse(BaseModel):
    matter_id: str
    client_id: str
    submitted_at: str


class PortalMatterClientRecord(BaseModel):
    id: str
    name: str
    client_type: str
    kyc_status: str
    kyc_submitted_at: str | None


class PortalMatterClientListResponse(BaseModel):
    clients: list[PortalMatterClientRecord]


# ---------- helpers ----------


def _portal_user_record(user: PortalUser) -> PortalUserRecord:
    last = user.last_signed_in_at.isoformat() if user.last_signed_in_at else None
    return PortalUserRecord(
        id=user.id,
        company_id=user.company_id,
        email=user.email,
        full_name=user.full_name,
        role=user.role,  # type: ignore[arg-type]
        last_signed_in_at=last,
    )


def _grant_record(grant) -> PortalGrantRecord:
    target_type = "ip_docket" if grant.ip_docket_record_id else "matter"
    target_id = grant.ip_docket_record_id or grant.matter_id
    return PortalGrantRecord(
        id=grant.id,
        target_type=target_type,
        target_id=target_id,
        matter_id=grant.matter_id,
        ip_docket_record_id=grant.ip_docket_record_id,
        role=grant.role,  # type: ignore[arg-type]
        scope_json=grant.scope_json,
        granted_at=grant.granted_at.isoformat(),
        expires_at=grant.expires_at.isoformat() if grant.expires_at else None,
        revoked_at=grant.revoked_at.isoformat() if grant.revoked_at else None,
        row_version=grant.row_version,
    )


def _is_non_prod() -> bool:
    # The debug_token escape hatch lives only in the shared, explicit
    # local/dev/test allow-list. Unknown and managed runtime names such
    # as ``cloud`` or ``gke`` must fail closed.
    return not is_non_local_env(get_settings().env)


# ---------- public routes ----------


@router.post(
    "/auth/request-link",
    response_model=PortalRequestLinkResponse,
    summary="Request a magic-link sign-in for a portal user",
    description=(
        "Always returns 200 with the same shape regardless of whether "
        "the email is registered, to prevent email enumeration. In "
        "non-prod environments the response embeds the magic-link "
        "token so smoke tests can verify without scraping email. In "
        "prod the token is sent via AutoMail (SendGrid) and the "
        "response carries no token."
    ),
)
@limiter.limit(portal_request_link_rate_limit)
def post_portal_request_link(
    request: Request,
    payload: PortalRequestLinkPayload,
    session: DbSession,
) -> PortalRequestLinkResponse:
    request_ip = request.client.host if request.client else None
    user_agent = request.headers.get("user-agent")
    token, portal_user = request_magic_link(
        session,
        company_slug=payload.company_slug,
        email=str(payload.email),
        request_ip=request_ip,
        user_agent=user_agent,
    )

    if token and portal_user is not None:
        from caseops_api.services.notification_links import sanitize_action_path

        company = portal_user.company
        candidate_next = sanitize_action_path(payload.next_path)
        safe_next = (
            candidate_next
            if candidate_next
            and candidate_next.startswith("/portal")
            and not candidate_next.startswith(("/portal/sign-in", "/portal/verify"))
            else None
        )
        delivered, error = send_portal_magic_link(
            to_email=portal_user.email,
            full_name=portal_user.full_name,
            company_display_name=company.name if company else "your firm",
            token=token,
            next_path=safe_next,
        )
        # Always record what happened — both prod sends and non-prod
        # no-ops — so the audit trail explains why a sign-in worked
        # or didn't.
        record_audit(
            session,
            company_id=portal_user.company_id,
            actor_type=AuditActorType.SYSTEM,
            actor_label="portal-magic-link",
            action="portal.magic_link.requested",
            target_type="portal_user",
            target_id=portal_user.id,
            result=(AuditResult.SUCCESS if delivered else AuditResult.FAILED),
            metadata={
                "delivered": delivered,
                "error": error,
                "ip": request_ip,
                "verify_url_origin": portal_verify_url("REDACTED").split("/portal/")[0],
            },
            ip=request_ip,
            user_agent=user_agent,
            commit=True,
        )

    return PortalRequestLinkResponse(
        delivered=True,
        debug_token=token if (token and _is_non_prod()) else None,
    )


@router.post(
    "/auth/verify-link",
    response_model=PortalSessionResponse,
    summary="Verify a magic-link token, set the portal session cookie",
)
def post_portal_verify_link(
    payload: PortalVerifyLinkPayload,
    response: Response,
    request: Request,
    session: DbSession,
) -> PortalSessionResponse:
    portal_user = verify_magic_link(session, token=payload.token)
    token = create_portal_session_token(
        portal_user_id=portal_user.id,
        company_id=portal_user.company_id,
        role=portal_user.role,
    )
    issue_portal_session_cookie(
        response,
        access_token=token,
        ttl_seconds=PORTAL_SESSION_TTL_MINUTES * 60,
        env=get_settings().env,
    )
    record_audit(
        session,
        company_id=portal_user.company_id,
        actor_type=AuditActorType.SYSTEM,
        actor_label=f"portal:{portal_user.email}",
        action="portal.signed_in",
        target_type="portal_user",
        target_id=portal_user.id,
        result=AuditResult.SUCCESS,
        metadata={"role": portal_user.role},
        ip=request.client.host if request.client else None,
        user_agent=request.headers.get("user-agent"),
        commit=True,
    )
    return PortalSessionResponse(
        portal_user=_portal_user_record(portal_user),
        grants=[
            _grant_record(g)
            for g in list_active_grants(
                session,
                portal_user_id=portal_user.id,
            )
        ],
    )


@router.post(
    "/auth/logout",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Clear the portal session cookie",
)
def post_portal_logout(
    response: Response,
    request: Request,
    session: DbSession,
) -> None:
    # Best-effort audit; we read the cookie ourselves rather than
    # depending on get_current_portal_user so a stale/expired cookie
    # still results in a clean 204 logout.
    from caseops_api.core.cookies import PORTAL_SESSION_COOKIE
    from caseops_api.core.security import (
        TokenValidationError,
        decode_portal_session_token,
    )

    cookie_token = request.cookies.get(PORTAL_SESSION_COOKIE)
    if cookie_token:
        try:
            claims = decode_portal_session_token(cookie_token)
            portal_user = session.get(PortalUser, claims["portal_user_id"])
            if portal_user is not None:
                record_audit(
                    session,
                    company_id=portal_user.company_id,
                    actor_type=AuditActorType.SYSTEM,
                    actor_label=f"portal:{portal_user.email}",
                    action="portal.signed_out",
                    target_type="portal_user",
                    target_id=portal_user.id,
                    result=AuditResult.SUCCESS,
                    ip=request.client.host if request.client else None,
                    user_agent=request.headers.get("user-agent"),
                    commit=True,
                )
        except TokenValidationError:
            # Invalid/expired portal session: logout should still clear the cookie.
            pass
    clear_portal_session_cookie(response, env=get_settings().env)


@router.get(
    "/me",
    response_model=PortalSessionResponse,
    summary="Current portal user + active matter grants",
)
def get_portal_me(
    portal_user: CurrentPortalUser,
    session: DbSession,
) -> PortalSessionResponse:
    return PortalSessionResponse(
        portal_user=_portal_user_record(portal_user),
        grants=[
            _grant_record(g)
            for g in list_active_grants(
                session,
                portal_user_id=portal_user.id,
            )
        ],
    )


# ---------- C-2 (MOD-TS-015) — client portal matter surface ----------


def _matter_record(matter, *, court_website_url: str | None = None) -> PortalMatterRecord:
    # Lists never render the court badge, so only the detail routes pass the
    # resolved website (one batched catalogue lookup, never one per row).
    return PortalMatterRecord(
        id=matter.id,
        title=matter.title,
        matter_code=matter.matter_code,
        status=str(matter.status),
        practice_area=matter.practice_area,
        forum_level=matter.forum_level,
        court_name=matter.court_name,
        court_website_url=court_website_url,
        next_hearing_on=(matter.next_hearing_on.isoformat() if matter.next_hearing_on else None),
    )


def _comm_record(comm) -> PortalCommunicationRecord:
    posted_by_portal = bool(comm.metadata_json and comm.metadata_json.get("portal_user_id"))
    return PortalCommunicationRecord(
        id=comm.id,
        direction=comm.direction,
        channel=comm.channel,
        subject=comm.subject,
        body=comm.body,
        occurred_at=comm.occurred_at.isoformat(),
        status=comm.status,
        posted_by_portal_user=posted_by_portal,
    )


def _hearing_record(hearing) -> PortalHearingRecord:
    return PortalHearingRecord(
        id=hearing.id,
        hearing_on=hearing.hearing_on.isoformat(),
        forum_name=hearing.forum_name,
        judge_name=hearing.judge_name,
        purpose=hearing.purpose,
        status=str(hearing.status),
        outcome_note=hearing.outcome_note,
    )


@router.get(
    "/matters",
    response_model=PortalMatterListResponse,
    summary="List matters this portal user has been granted access to",
)
def get_portal_matters(
    portal_user: CurrentPortalUser,
    session: DbSession,
) -> PortalMatterListResponse:
    pairs = list_granted_matters(
        session,
        portal_user=portal_user,
        role="client",
    )
    return PortalMatterListResponse(
        matters=[_matter_record(m) for _g, m in pairs],
    )


@router.get(
    "/matters/{matter_id}",
    response_model=PortalMatterRecord,
    summary="Detail of one matter the portal user has been granted",
)
def get_portal_matter(
    matter_id: str,
    portal_user: CurrentPortalUser,
    session: DbSession,
) -> PortalMatterRecord:
    matter = get_granted_matter(
        session,
        portal_user=portal_user,
        matter_id=matter_id,
    )
    return _matter_record(
        matter, court_website_url=matter_court_website_url(session, matter)
    )


@router.get(
    "/matters/{matter_id}/communications",
    response_model=PortalCommunicationListResponse,
    summary="Communications visible to the portal user on this matter",
)
def get_portal_matter_communications(
    matter_id: str,
    portal_user: CurrentPortalUser,
    session: DbSession,
) -> PortalCommunicationListResponse:
    rows = list_matter_communications(
        session,
        portal_user=portal_user,
        matter_id=matter_id,
    )
    return PortalCommunicationListResponse(
        communications=[_comm_record(c) for c in rows],
    )


@router.post(
    "/matters/{matter_id}/communications",
    response_model=PortalCommunicationRecord,
    status_code=status.HTTP_201_CREATED,
    summary="Reply to the firm — lands in the internal Communications log",
)
def post_portal_matter_reply(
    matter_id: str,
    payload: PortalReplyPayload,
    portal_user: CurrentPortalUser,
    request: Request,
    session: DbSession,
) -> PortalCommunicationRecord:
    comm = post_matter_reply(
        session,
        portal_user=portal_user,
        matter_id=matter_id,
        body=payload.body,
        request_ip=request.client.host if request.client else None,
    )
    return _comm_record(comm)


@router.get(
    "/matters/{matter_id}/hearings",
    response_model=PortalHearingListResponse,
    summary="Read-only list of hearings on this matter",
)
def get_portal_matter_hearings(
    matter_id: str,
    portal_user: CurrentPortalUser,
    session: DbSession,
) -> PortalHearingListResponse:
    hearings = list_matter_hearings_for_portal(
        session,
        portal_user=portal_user,
        matter_id=matter_id,
    )
    return PortalHearingListResponse(
        hearings=[_hearing_record(h) for h in hearings],
    )


@router.get(
    "/matters/{matter_id}/clients",
    response_model=PortalMatterClientListResponse,
    summary="List clients linked to this matter (for the KYC picker)",
)
def get_portal_matter_clients(
    matter_id: str,
    portal_user: CurrentPortalUser,
    session: DbSession,
) -> PortalMatterClientListResponse:
    rows = list_matter_clients_for_portal(
        session,
        portal_user=portal_user,
        matter_id=matter_id,
    )
    return PortalMatterClientListResponse(
        clients=[
            PortalMatterClientRecord(
                id=c.id,
                name=c.name,
                client_type=c.client_type,
                kyc_status=str(c.kyc_status),
                kyc_submitted_at=(c.kyc_submitted_at.isoformat() if c.kyc_submitted_at else None),
            )
            for c in rows
        ]
    )


@router.post(
    "/matters/{matter_id}/kyc",
    response_model=PortalKycSubmitResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Submit KYC documents for the clients on this matter",
)
def post_portal_matter_kyc(
    matter_id: str,
    payload: PortalKycSubmitPayload,
    portal_user: CurrentPortalUser,
    request: Request,
    session: DbSession,
) -> PortalKycSubmitResponse:
    matter, target = submit_matter_kyc(
        session,
        portal_user=portal_user,
        matter_id=matter_id,
        client_id=payload.client_id,
        documents=[d.model_dump() for d in payload.documents],
        request_ip=request.client.host if request.client else None,
    )
    return PortalKycSubmitResponse(
        matter_id=matter.id,
        client_id=target.id,
        submitted_at=(target.kyc_submitted_at.isoformat() if target.kyc_submitted_at else ""),
    )


# BUG-003: KYC files from the client portal. Same validation, scan, storage
# and pack rules as the firm's /api/clients/{id}/kyc/documents; a portal
# user lists, opens and removes only the files they uploaded.


@router.get(
    "/matters/{matter_id}/kyc/documents",
    response_model=ClientKycDocumentListResponse,
    summary="List the KYC files this portal user uploaded for a client on this matter",
)
def get_portal_matter_kyc_documents(
    matter_id: str,
    portal_user: CurrentPortalUser,
    session: DbSession,
    client_id: Annotated[str, Query(min_length=10, max_length=64)],
) -> ClientKycDocumentListResponse:
    return list_portal_kyc_documents(
        session, portal_user=portal_user, matter_id=matter_id, client_id=client_id,
    )


@router.post(
    "/matters/{matter_id}/kyc/documents",
    response_model=ClientKycDocumentRecord,
    status_code=status.HTTP_201_CREATED,
    summary="Upload a KYC file (PDF or image, virus-scanned) for a client on this matter",
)
def post_portal_matter_kyc_document(
    matter_id: str,
    portal_user: CurrentPortalUser,
    request: Request,
    session: DbSession,
    client_id: Annotated[str, Form(min_length=10, max_length=64)],
    document_type: Annotated[KycDocumentTypeLiteral, Form()],
    file: Annotated[UploadFile, File(...)],
    label: Annotated[str | None, Form(max_length=120)] = None,
) -> ClientKycDocumentRecord:
    return upload_portal_kyc_document(
        session,
        portal_user=portal_user,
        matter_id=matter_id,
        client_id=client_id,
        document_type=document_type,
        label=label,
        filename=file.filename or "document",
        content_type=file.content_type,
        stream=file.file,
        request_ip=request.client.host if request.client else None,
    )


@router.get(
    "/matters/{matter_id}/kyc/documents/{document_id}/download",
    response_class=FileResponse,
    summary="Open a KYC file this portal user uploaded",
)
def download_portal_matter_kyc_document(
    matter_id: str,
    document_id: str,
    portal_user: CurrentPortalUser,
    request: Request,
    session: DbSession,
    client_id: Annotated[str, Query(min_length=10, max_length=64)],
    inline: bool = Query(default=False),
) -> FileResponse:
    doc, path, media_type, disposition = get_portal_kyc_document_download(
        session,
        portal_user=portal_user,
        matter_id=matter_id,
        client_id=client_id,
        document_id=document_id,
        inline=inline,
        request_ip=request.client.host if request.client else None,
    )
    return FileResponse(
        path=path,
        media_type=media_type,
        filename=kyc_display_filename(doc),
        content_disposition_type=disposition,
        headers=dict(KYC_FILE_RESPONSE_HEADERS),
    )


@router.delete(
    "/matters/{matter_id}/kyc/documents/{document_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Remove a KYC file this portal user uploaded",
)
def delete_portal_matter_kyc_document(
    matter_id: str,
    document_id: str,
    portal_user: CurrentPortalUser,
    request: Request,
    session: DbSession,
    client_id: Annotated[str, Query(min_length=10, max_length=64)],
) -> Response:
    remove_portal_kyc_document(
        session,
        portal_user=portal_user,
        matter_id=matter_id,
        client_id=client_id,
        document_id=document_id,
        request_ip=request.client.host if request.client else None,
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ---------- Phase C-3 (MOD-TS-016) outside-counsel routes ----------


class PortalOcWorkProductRecord(BaseModel):
    id: str
    original_filename: str
    content_type: str | None = None
    size_bytes: int
    submitted_by_portal_user_id: str | None = None
    created_at: str


class PortalOcWorkProductListResponse(BaseModel):
    items: list[PortalOcWorkProductRecord]


class PortalOcInvoiceLineItemPayload(BaseModel):
    description: str = Field(min_length=1, max_length=500)
    amount_minor: int = Field(ge=0)


class PortalOcInvoiceSubmitPayload(BaseModel):
    invoice_number: str = Field(min_length=1, max_length=80)
    issued_on: str = Field(description="ISO date YYYY-MM-DD")
    due_on: str | None = None
    currency: str = Field(default="INR", max_length=8)
    line_items: list[PortalOcInvoiceLineItemPayload] = Field(min_length=1)
    notes: str | None = None
    # ENH-001: the counsel is the supplier on its own invoice. Omitted fields
    # fall back to the firm's counsel profile linked by contact email.
    counsel_firm_name: str | None = Field(default=None, max_length=255)
    counsel_address: str | None = Field(default=None, max_length=1000)
    counsel_gstin: str | None = Field(default=None, max_length=32)
    counsel_pan: str | None = Field(default=None, max_length=16)
    linked_task_ids: list[str] = Field(default_factory=list, max_length=25)
    supersedes_invoice_id: str | None = Field(default=None, max_length=64)

    @field_validator(
        "counsel_firm_name", "counsel_address", "counsel_gstin", "counsel_pan", mode="before"
    )
    @classmethod
    def _blank_is_none(cls, value: object) -> object:
        if isinstance(value, str):
            value = value.strip()
            return value or None
        return value

    # ENH-001: these print as the supplier on the PDF the firm downloads.
    # Text the PDF fonts cannot print is refused now rather than failing every
    # later download; the GSTIN and PAN formats are checked, and the portal
    # form shows the same messages inline before submit.
    @field_validator("counsel_firm_name", "counsel_address")
    @classmethod
    def _printable(cls, value: str | None) -> str | None:
        if value is not None and not pdf_text_supported(value):
            raise ValueError(UNPRINTABLE_TEXT_MESSAGE)
        return value

    @field_validator("counsel_gstin")
    @classmethod
    def _gstin_format(cls, value: str | None) -> str | None:
        return normalise_gstin(value) if value is not None else None

    @field_validator("counsel_pan")
    @classmethod
    def _pan_format(cls, value: str | None, info: ValidationInfo) -> str | None:
        if value is None:
            return None
        return normalise_pan(value, gstin=info.data.get("counsel_gstin"))

    @model_validator(mode="after")
    def _due_not_before_issue(self) -> PortalOcInvoiceSubmitPayload:
        # Same rule and wording as InvoiceCreateRequest. An unparsable date is
        # left to the route's ISO-date refusal.
        from datetime import date as _date

        try:
            issued = _date.fromisoformat(self.issued_on)
            due = _date.fromisoformat(self.due_on) if self.due_on else None
        except ValueError:
            return self
        if due is not None and due < issued:
            raise ValueError("Due date cannot be earlier than the issue date.")
        return self


class PortalOcInvoiceRecord(BaseModel):
    id: str
    invoice_number: str
    status: str
    currency: str
    subtotal_amount_minor: int
    total_amount_minor: int
    amount_received_minor: int = 0
    balance_due_minor: int = 0
    issued_on: str
    due_on: str | None = None
    submitted_by_portal_user_id: str | None = None
    created_at: str
    counsel_firm_name: str | None = None
    counsel_address: str | None = None
    counsel_gstin: str | None = None
    counsel_pan: str | None = None
    rejection_reason: str | None = None
    linked_task_ids: list[str] = Field(default_factory=list)
    supersedes_invoice_id: str | None = None


class PortalOcInvoiceListResponse(BaseModel):
    invoices: list[PortalOcInvoiceRecord]


class PortalOcTaskStatusUpdatePayload(BaseModel):
    status: str = Field(min_length=2, max_length=32)


class PortalOcTaskSubmitPayload(BaseModel):
    written_update_text: str | None = Field(default=None, max_length=8000)


class PortalOcTimeEntrySubmitPayload(BaseModel):
    work_date: str = Field(description="ISO date YYYY-MM-DD")
    description: str = Field(min_length=1, max_length=500)
    duration_minutes: int = Field(gt=0, le=24 * 60)
    billable: bool = True
    rate_currency: str = Field(default="INR", max_length=8)
    rate_amount_minor: int | None = Field(default=None, ge=0)


class PortalOcTimeEntryRecord(BaseModel):
    id: str
    work_date: str
    description: str
    duration_minutes: int
    billable: bool
    rate_currency: str
    rate_amount_minor: int | None = None
    total_amount_minor: int
    submitted_by_portal_user_id: str | None = None
    created_at: str


class PortalOcTimeEntryListResponse(BaseModel):
    entries: list[PortalOcTimeEntryRecord]


def _oc_attachment_record(a) -> PortalOcWorkProductRecord:
    return PortalOcWorkProductRecord(
        id=a.id,
        original_filename=a.original_filename,
        content_type=a.content_type,
        size_bytes=a.size_bytes,
        submitted_by_portal_user_id=a.submitted_by_portal_user_id,
        created_at=a.created_at.isoformat(),
    )


def _oc_invoice_record(inv) -> PortalOcInvoiceRecord:
    return PortalOcInvoiceRecord(
        id=inv.id,
        invoice_number=inv.invoice_number,
        status=str(inv.status),
        currency=inv.currency,
        subtotal_amount_minor=inv.subtotal_amount_minor,
        total_amount_minor=inv.total_amount_minor,
        amount_received_minor=inv.amount_received_minor,
        balance_due_minor=inv.balance_due_minor,
        issued_on=inv.issued_on.isoformat(),
        due_on=inv.due_on.isoformat() if inv.due_on else None,
        submitted_by_portal_user_id=inv.submitted_by_portal_user_id,
        created_at=inv.created_at.isoformat(),
        counsel_firm_name=inv.firm_legal_name,
        counsel_address=inv.firm_address,
        counsel_gstin=inv.firm_gstin,
        counsel_pan=inv.firm_pan,
        rejection_reason=inv.rejection_reason,
        linked_task_ids=[str(tid) for tid in (inv.linked_task_ids_json or [])],
        supersedes_invoice_id=inv.supersedes_invoice_id,
    )


def _oc_time_entry_record(t) -> PortalOcTimeEntryRecord:
    return PortalOcTimeEntryRecord(
        id=t.id,
        work_date=t.work_date.isoformat(),
        description=t.description,
        duration_minutes=t.duration_minutes,
        billable=t.billable,
        rate_currency=t.rate_currency,
        rate_amount_minor=t.rate_amount_minor,
        total_amount_minor=t.total_amount_minor,
        submitted_by_portal_user_id=t.submitted_by_portal_user_id,
        created_at=t.created_at.isoformat(),
    )


def _parse_iso_date(value: str, *, field: str):
    from datetime import date as _date

    try:
        return _date.fromisoformat(value)
    except (TypeError, ValueError) as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"{field} must be ISO date (YYYY-MM-DD).",
        ) from exc


@router.get(
    "/oc/matters",
    response_model=PortalMatterListResponse,
    summary="List matters this outside-counsel portal user is assigned to",
    tags=["portal"],
)
def get_oc_matters(
    portal_user: CurrentPortalUser,
    session: DbSession,
) -> PortalMatterListResponse:
    pairs = list_oc_assigned_matters(session, portal_user=portal_user)
    return PortalMatterListResponse(
        matters=[_matter_record(m) for _g, m in pairs],
    )


@router.get(
    "/oc/matters/{matter_id}",
    response_model=PortalMatterRecord,
    summary="Detail of one assigned matter",
    tags=["portal"],
)
def get_oc_matter(
    matter_id: str,
    portal_user: CurrentPortalUser,
    session: DbSession,
) -> PortalMatterRecord:
    matter = get_oc_assigned_matter(
        session,
        portal_user=portal_user,
        matter_id=matter_id,
    )
    return _matter_record(
        matter, court_website_url=matter_court_website_url(session, matter)
    )


@router.post(
    "/oc/matters/{matter_id}/work-product",
    response_model=PortalOcWorkProductRecord,
    status_code=status.HTTP_201_CREATED,
    summary="Upload work product (virus-scanned, OC-isolated)",
    tags=["portal"],
)
def post_oc_work_product(
    matter_id: str,
    file: Annotated[UploadFile, File(...)],
    portal_user: CurrentPortalUser,
    request: Request,
    session: DbSession,
) -> PortalOcWorkProductRecord:
    attachment = upload_oc_work_product(
        session,
        portal_user=portal_user,
        matter_id=matter_id,
        filename=file.filename or "upload.bin",
        content_type=file.content_type,
        stream=file.file,
        request_ip=request.client.host if request.client else None,
    )
    return _oc_attachment_record(attachment)


@router.get(
    "/oc/matters/{matter_id}/work-product",
    response_model=PortalOcWorkProductListResponse,
    summary="List work product visible to this OC portal user",
    tags=["portal"],
)
def get_oc_work_product(
    matter_id: str,
    portal_user: CurrentPortalUser,
    session: DbSession,
) -> PortalOcWorkProductListResponse:
    rows = list_oc_work_product(
        session,
        portal_user=portal_user,
        matter_id=matter_id,
    )
    return PortalOcWorkProductListResponse(
        items=[_oc_attachment_record(a) for a in rows],
    )


@router.post(
    "/oc/matters/{matter_id}/invoices",
    response_model=PortalOcInvoiceRecord,
    status_code=status.HTTP_201_CREATED,
    summary="Submit an invoice (lands in firm billing inbox as needs_review)",
    tags=["portal"],
)
def post_oc_invoice(
    matter_id: str,
    payload: PortalOcInvoiceSubmitPayload,
    portal_user: CurrentPortalUser,
    request: Request,
    session: DbSession,
) -> PortalOcInvoiceRecord:
    issued = _parse_iso_date(payload.issued_on, field="issued_on")
    due = _parse_iso_date(payload.due_on, field="due_on") if payload.due_on else None
    invoice = submit_oc_invoice(
        session,
        portal_user=portal_user,
        matter_id=matter_id,
        invoice_number=payload.invoice_number,
        issued_on=issued,
        due_on=due,
        currency=payload.currency,
        line_items=[li.model_dump() for li in payload.line_items],
        notes=payload.notes,
        counsel_firm_name=payload.counsel_firm_name,
        counsel_address=payload.counsel_address,
        counsel_gstin=payload.counsel_gstin,
        counsel_pan=payload.counsel_pan,
        linked_task_ids=payload.linked_task_ids,
        supersedes_invoice_id=payload.supersedes_invoice_id,
        request_ip=request.client.host if request.client else None,
    )
    return _oc_invoice_record(invoice)


@router.get(
    "/oc/matters/{matter_id}/invoices",
    response_model=PortalOcInvoiceListResponse,
    summary="List invoices visible to this OC portal user",
    tags=["portal"],
)
def get_oc_invoices(
    matter_id: str,
    portal_user: CurrentPortalUser,
    session: DbSession,
) -> PortalOcInvoiceListResponse:
    rows = list_oc_invoices(
        session,
        portal_user=portal_user,
        matter_id=matter_id,
    )
    return PortalOcInvoiceListResponse(
        invoices=[_oc_invoice_record(i) for i in rows],
    )


@router.post(
    "/oc/matters/{matter_id}/time-entries",
    response_model=PortalOcTimeEntryRecord,
    status_code=status.HTTP_201_CREATED,
    summary="Submit a time entry (firm reviews + attaches to invoice later)",
    tags=["portal"],
)
def post_oc_time_entry(
    matter_id: str,
    payload: PortalOcTimeEntrySubmitPayload,
    portal_user: CurrentPortalUser,
    request: Request,
    session: DbSession,
) -> PortalOcTimeEntryRecord:
    work_date = _parse_iso_date(payload.work_date, field="work_date")
    entry = submit_oc_time_entry(
        session,
        portal_user=portal_user,
        matter_id=matter_id,
        work_date=work_date,
        description=payload.description,
        duration_minutes=payload.duration_minutes,
        billable=payload.billable,
        rate_currency=payload.rate_currency,
        rate_amount_minor=payload.rate_amount_minor,
        request_ip=request.client.host if request.client else None,
    )
    return _oc_time_entry_record(entry)


@router.get(
    "/oc/matters/{matter_id}/time-entries",
    response_model=PortalOcTimeEntryListResponse,
    summary="List time entries visible to this OC portal user",
    tags=["portal"],
)
def get_oc_time_entries(
    matter_id: str,
    portal_user: CurrentPortalUser,
    session: DbSession,
) -> PortalOcTimeEntryListResponse:
    rows = list_oc_time_entries(
        session,
        portal_user=portal_user,
        matter_id=matter_id,
    )
    return PortalOcTimeEntryListResponse(
        entries=[_oc_time_entry_record(t) for t in rows],
    )


# ---------- Outside Counsel Task & Staged Deliverable Routes (OC Enhancement §4–§6) ----------


@router.get(
    "/oc/matters/{matter_id}/tasks",
    response_model=OutsideCounselTaskListResponse,
    summary="List assigned tasks, staged files, and grant permissions for this OC user",
    tags=["portal"],
)
def get_portal_oc_tasks(
    matter_id: str,
    portal_user: CurrentPortalUser,
    session: DbSession,
) -> OutsideCounselTaskListResponse:
    return list_portal_oc_tasks(session, portal_user=portal_user, matter_id=matter_id)


@router.post(
    "/oc/matters/{matter_id}/tasks/{task_id}/start",
    response_model=OutsideCounselTaskRecord,
    summary="Start work on an assigned pending task (moves Pending to In Progress)",
    tags=["portal"],
)
def post_portal_oc_task_start(
    matter_id: str,
    task_id: str,
    portal_user: CurrentPortalUser,
    request: Request,
    session: DbSession,
) -> OutsideCounselTaskRecord:
    return portal_start_oc_task(
        session,
        portal_user=portal_user,
        matter_id=matter_id,
        task_id=task_id,
        request_ip=request.client.host if request.client else None,
    )


@router.patch(
    "/oc/matters/{matter_id}/tasks/{task_id}/status",
    response_model=OutsideCounselTaskRecord,
    summary="Update task work state (blocks direct completion by outside counsel)",
    tags=["portal"],
)
def patch_portal_oc_task_status(
    matter_id: str,
    task_id: str,
    payload: PortalOcTaskStatusUpdatePayload,
    portal_user: CurrentPortalUser,
    request: Request,
    session: DbSession,
) -> OutsideCounselTaskRecord:
    return portal_update_oc_task_status(
        session,
        portal_user=portal_user,
        matter_id=matter_id,
        task_id=task_id,
        requested_status=payload.status,
        request_ip=request.client.host if request.client else None,
    )


@router.get(
    "/oc/matters/{matter_id}/tasks/{task_id}/reference-docs/{attachment_id}/download",
    response_class=FileResponse,
    summary="Download a matter reference document explicitly shared for an assigned task",
    tags=["portal"],
)
def download_portal_oc_reference_doc(
    matter_id: str,
    task_id: str,
    attachment_id: str,
    portal_user: CurrentPortalUser,
    request: Request,
    session: DbSession,
    inline: bool = Query(default=False),
) -> FileResponse:
    att, path = portal_download_reference_document(
        session,
        portal_user=portal_user,
        matter_id=matter_id,
        task_id=task_id,
        attachment_id=attachment_id,
        request_ip=request.client.host if request.client else None,
    )
    return FileResponse(
        path=path,
        media_type=att.content_type or "application/octet-stream",
        filename=att.original_filename,
        content_disposition_type="inline" if inline else "attachment",
        headers=dict(OC_FILE_RESPONSE_HEADERS),
    )


@router.post(
    "/oc/matters/{matter_id}/tasks/{task_id}/files",
    response_model=OutsideCounselTaskFileRecord,
    status_code=status.HTTP_201_CREATED,
    summary="Upload a staged work-product deliverable file for an assigned task",
    tags=["portal"],
)
def post_portal_oc_task_file(
    matter_id: str,
    task_id: str,
    file: Annotated[UploadFile, File(...)],
    portal_user: CurrentPortalUser,
    request: Request,
    session: DbSession,
) -> OutsideCounselTaskFileRecord:
    return portal_upload_task_file(
        session,
        portal_user=portal_user,
        matter_id=matter_id,
        task_id=task_id,
        filename=file.filename or "upload.bin",
        content_type=file.content_type,
        stream=file.file,
        request_ip=request.client.host if request.client else None,
    )


@router.get(
    "/oc/matters/{matter_id}/tasks/{task_id}/files/{file_id}/download",
    response_class=FileResponse,
    summary="Preview or download an uploaded task deliverable file",
    tags=["portal"],
)
def download_portal_oc_task_file(
    matter_id: str,
    task_id: str,
    file_id: str,
    portal_user: CurrentPortalUser,
    request: Request,
    session: DbSession,
    inline: bool = Query(default=False),
) -> FileResponse:
    task_file, path = portal_download_task_file(
        session,
        portal_user=portal_user,
        matter_id=matter_id,
        task_id=task_id,
        file_id=file_id,
        request_ip=request.client.host if request.client else None,
    )
    return FileResponse(
        path=path,
        media_type=task_file.content_type or "application/octet-stream",
        filename=task_file.original_filename,
        content_disposition_type="inline" if inline else "attachment",
        headers=dict(OC_FILE_RESPONSE_HEADERS),
    )


@router.post(
    "/oc/matters/{matter_id}/tasks/{task_id}/files/{file_id}/replace",
    response_model=OutsideCounselTaskFileRecord,
    summary="Replace a staged task file before submission (allowed at most once)",
    tags=["portal"],
)
def post_portal_oc_task_file_replace(
    matter_id: str,
    task_id: str,
    file_id: str,
    file: Annotated[UploadFile, File(...)],
    portal_user: CurrentPortalUser,
    request: Request,
    session: DbSession,
) -> OutsideCounselTaskFileRecord:
    return portal_replace_task_file(
        session,
        portal_user=portal_user,
        matter_id=matter_id,
        task_id=task_id,
        file_id=file_id,
        filename=file.filename or "upload.bin",
        content_type=file.content_type,
        stream=file.file,
        request_ip=request.client.host if request.client else None,
    )


@router.delete(
    "/oc/matters/{matter_id}/tasks/{task_id}/files/{file_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Remove an unsubmitted draft file from a task (blocked after submission)",
    tags=["portal"],
)
def delete_portal_oc_task_file(
    matter_id: str,
    task_id: str,
    file_id: str,
    portal_user: CurrentPortalUser,
    request: Request,
    session: DbSession,
) -> Response:
    portal_delete_staged_task_file(
        session,
        portal_user=portal_user,
        matter_id=matter_id,
        task_id=task_id,
        file_id=file_id,
        request_ip=request.client.host if request.client else None,
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/oc/matters/{matter_id}/tasks/{task_id}/submit",
    response_model=OutsideCounselTaskRecord,
    summary="Submit all staged task deliverables or written update together for firm review",
    tags=["portal"],
)
def post_portal_oc_task_submit(
    matter_id: str,
    task_id: str,
    portal_user: CurrentPortalUser,
    request: Request,
    session: DbSession,
    payload: PortalOcTaskSubmitPayload | None = None,
) -> OutsideCounselTaskRecord:
    return portal_submit_oc_task(
        session,
        portal_user=portal_user,
        matter_id=matter_id,
        task_id=task_id,
        written_update_text=payload.written_update_text if payload else None,
        request_ip=request.client.host if request.client else None,
    )


# ---------- admin (workspace-owner) routes ----------


def _admin_matter_grant_record(grant, portal_user, matter) -> AdminMatterPortalGrantRecord:
    from datetime import UTC

    now = datetime.now(UTC)
    expires = (
        grant.expires_at.replace(tzinfo=UTC)
        if grant.expires_at is not None and grant.expires_at.tzinfo is None
        else grant.expires_at
    )
    is_active = grant.revoked_at is None and (expires is None or expires > now)
    return AdminMatterPortalGrantRecord(
        id=grant.id,
        portal_user_id=portal_user.id,
        portal_user_name=portal_user.full_name,
        portal_user_email=portal_user.email,
        role=grant.role,
        matter_id=matter.id,
        matter_title=matter.title,
        matter_code=matter.matter_code,
        scope_json=grant.scope_json,
        granted_at=grant.granted_at.isoformat(),
        expires_at=grant.expires_at.isoformat() if grant.expires_at else None,
        revoked_at=grant.revoked_at.isoformat() if grant.revoked_at else None,
        row_version=grant.row_version,
        active=is_active,
    )


@admin_router.get(
    "/portal/matter-grants",
    response_model=AdminMatterPortalGrantListResponse,
    summary="List matter portal grants for the current company",
    tags=["portal-admin"],
)
def get_admin_portal_matter_grants(
    context: PortalInviter,
    session: DbSession,
    matter_id: str | None = Query(default=None),
    role: Literal["client", "outside_counsel"] | None = Query(default=None),
    include_revoked: bool = Query(default=True),
) -> AdminMatterPortalGrantListResponse:
    rows = list_company_matter_portal_grants(
        session,
        company_id=context.company.id,
        matter_id=matter_id,
        role=role,
        include_revoked=include_revoked,
    )
    return AdminMatterPortalGrantListResponse(
        grants=[_admin_matter_grant_record(g, u, m) for g, u, m in rows]
    )


@admin_router.post(
    "/portal/matter-grants/{grant_id}/revoke",
    response_model=AdminMatterPortalGrantRecord,
    summary="Revoke a matter portal grant while preserving tasks, documents, invoices, and history",
    tags=["portal-admin"],
)
def post_admin_revoke_portal_matter_grant(
    grant_id: str,
    context: PortalInviter,
    session: DbSession,
    payload: AdminRevokeMatterGrantPayload | None = None,
) -> AdminMatterPortalGrantRecord:
    grant, portal_user, matter = revoke_matter_portal_grant(
        session,
        context=context,
        grant_id=grant_id,
        reason=payload.reason if payload else None,
    )
    return _admin_matter_grant_record(grant, portal_user, matter)


@admin_router.post(
    "/portal/invitations",
    response_model=PortalInviteResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Invite a client or outside counsel into the portal (with optional OC tasks)",
    tags=["portal-admin"],
)
def post_portal_invitation(
    payload: PortalInvitePayload,
    context: PortalInviter,
    session: DbSession,
) -> PortalInviteResponse:
    if not payload.matter_ids and not payload.ip_docket_ids:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="At least one Matter or IP docket target is required.",
        )
    if payload.tasks:
        if payload.role != "outside_counsel":
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Assigned tasks are supported only for outside counsel invitations.",
            )
        if not payload.matter_ids:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Select a matter before assigning tasks.",
            )
        if any(task.requires_document for task in payload.tasks) and not payload.can_upload:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=(
                    "Cannot assign a task that requires a document upload while 'Can upload' "
                    "permission is disabled."
                ),
            )

    scope_json = {
        "can_upload": bool(payload.can_upload),
        "can_invoice": bool(payload.can_invoice),
        "can_reply": bool(payload.can_reply),
    }
    if payload.ip_docket_ids:
        scope_json.update(
            {
                "show_status": bool(payload.show_status),
                "show_identifiers": bool(payload.show_identifiers),
                "event_kinds": payload.event_kinds,
                "deadline_kinds": payload.deadline_kinds,
                "document_categories": payload.document_categories,
                "can_submit_instructions": bool(payload.can_submit_instructions),
            }
        )
    allowed_matter_ids = set(payload.matter_ids)
    for task_item in payload.tasks:
        if task_item.matter_id is not None and task_item.matter_id not in allowed_matter_ids:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Each assigned task's matter_id must belong to the invitation's matter_ids.",
            )
    portal_user, grants, token = invite_portal_user(
        session,
        context=context,
        email=str(payload.email),
        full_name=payload.full_name,
        role=payload.role,
        matter_ids=payload.matter_ids,
        ip_docket_ids=payload.ip_docket_ids,
        scope_json=scope_json,
        expires_at=payload.expires_at,
        inviting_label=str(context.user.full_name or context.user.email or context.membership.id),
    )
    created_tasks: list[OutsideCounselTaskRecord] = []
    if payload.tasks and payload.matter_ids:
        tasks_by_matter: dict[str, list[dict[str, object]]] = {}
        for task_item in payload.tasks:
            target_matter_id = task_item.matter_id or payload.matter_ids[0]
            task_dict = task_item.model_dump(exclude={"matter_id"})
            tasks_by_matter.setdefault(target_matter_id, []).append(task_dict)
        for target_matter_id, group_tasks in tasks_by_matter.items():
            created_tasks.extend(
                create_oc_tasks_for_grant(
                    session,
                    context=context,
                    portal_user=portal_user,
                    matter_id=target_matter_id,
                    can_upload=bool(payload.can_upload),
                    tasks_input=group_tasks,
                )
            )
    delivered, error = send_portal_magic_link(
        to_email=portal_user.email,
        full_name=portal_user.full_name,
        company_display_name=context.company.name,
        token=token,
    )
    record_from_context(
        session,
        context,
        action="portal.invited",
        target_type="portal_user",
        target_id=portal_user.id,
        metadata={
            "role": portal_user.role,
            "matter_ids": [g.matter_id for g in grants if g.matter_id],
            "ip_docket_ids": [g.ip_docket_record_id for g in grants if g.ip_docket_record_id],
            "assigned_task_count": len(created_tasks),
            "magic_link_delivered": delivered,
            "magic_link_error": error,
        },
        commit=True,
    )
    return PortalInviteResponse(
        portal_user=_portal_user_record(portal_user),
        grants=[_grant_record(g) for g in grants],
        tasks=created_tasks,
        debug_token=token if _is_non_prod() else None,
    )
