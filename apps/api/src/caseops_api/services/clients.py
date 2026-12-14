"""Clients CRUD (MOD-TS-009).

Tenant-scoped: every query filters by ``context.company.id``. Cross-
tenant IDs resolve to 404 from the caller's perspective — the same
pattern used across ``matters`` / ``contracts`` / ``outside_counsel``.
"""
from __future__ import annotations

from collections.abc import Sequence
from typing import Literal

from fastapi import HTTPException, status
from sqlalchemy import and_, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from caseops_api.db.models import (
    Client,
    ClientKycStatus,
    ClientType,
    Matter,
    MatterActivity,
    MatterAttachment,
    MatterClientAssignment,
)
from caseops_api.schemas.clients import (
    ClientCreateRequest,
    ClientListResponse,
    ClientMatterLink,
    ClientRecord,
    ClientUpdateRequest,
    ClientVerificationUpdateRequest,
    KycDocumentRecord,
    KycRejectRequest,
    KycSubmitRequest,
    KycVerifyRequest,
    MatterClientAssignmentRecord,
    MatterClientAssignRequest,
    MatterClientVerificationListResponse,
    MatterClientVerificationRecord,
)
from caseops_api.services.aadhaar_privacy import mask_full_aadhaar
from caseops_api.services.audit import record_from_context
from caseops_api.services.client_access import (
    get_client_model,
    lock_private_client_writer,
)
from caseops_api.services.client_kyc_documents import (
    assert_kyc_pack_complete,
    record_kyc_review,
    review_audit_metadata,
)
from caseops_api.services.field_validation import validate_postal_code
from caseops_api.services.matter_access import assert_access, visible_matters_filter
from caseops_api.services.matter_operational_guard import require_operational_matter
from caseops_api.services.pagination import (
    decode_keyset_payload,
    encode_keyset_payload,
)
from caseops_api.services.record_access_policy import visible_clients_filter
from caseops_api.services.session_context import SessionContext

_ALLOWED_TYPES = {t.value for t in ClientType}
_ALLOWED_KYC = {s.value for s in ClientKycStatus}
# Statuses only the KYC submit / review workflow may set: each needs an
# uploaded pack (submit) or a reviewer's decision on it.
_WORKFLOW_ONLY_KYC_STATUSES = {
    ClientKycStatus.SUBMITTED.value,
    ClientKycStatus.UNDER_REVIEW.value,
    ClientKycStatus.VERIFIED.value,
    ClientKycStatus.REJECTED.value,
}
# Entering these statuses needs the client's uploaded files to meet the KYC
# requirements (status -> the action named in the refusal). Uploads are frozen
# under review and once verified, so a pack entering either without its files
# could never be completed or approved (BUG-003).
_PACK_REQUIRED_KYC_ACTIONS = {
    ClientKycStatus.SUBMITTED.value: "submitted",
    ClientKycStatus.UNDER_REVIEW.value: "moved to review",
    ClientKycStatus.VERIFIED.value: "approved",
}
_ADP10_STATUS_ALIASES = {
    "not_started": ClientKycStatus.NOT_REQUIRED.value,
    "pending": ClientKycStatus.SUBMITTED.value,
}
_ALLOWED_VERIFICATION_TRANSITIONS = {
    ClientKycStatus.NOT_REQUIRED.value: {
        ClientKycStatus.NOT_REQUIRED.value,
        ClientKycStatus.REQUIRED.value,
        ClientKycStatus.REQUESTED.value,
        ClientKycStatus.SUBMITTED.value,
        ClientKycStatus.EXPIRED.value,
    },
    ClientKycStatus.REQUIRED.value: {
        ClientKycStatus.NOT_REQUIRED.value,
        ClientKycStatus.REQUIRED.value,
        ClientKycStatus.REQUESTED.value,
        ClientKycStatus.SUBMITTED.value,
        ClientKycStatus.EXPIRED.value,
    },
    ClientKycStatus.REQUESTED.value: {
        ClientKycStatus.NOT_REQUIRED.value,
        ClientKycStatus.REQUESTED.value,
        ClientKycStatus.SUBMITTED.value,
        ClientKycStatus.UNDER_REVIEW.value,
        ClientKycStatus.EXPIRED.value,
    },
    ClientKycStatus.SUBMITTED.value: {
        ClientKycStatus.REQUESTED.value,
        ClientKycStatus.SUBMITTED.value,
        ClientKycStatus.UNDER_REVIEW.value,
        ClientKycStatus.VERIFIED.value,
        ClientKycStatus.REJECTED.value,
        ClientKycStatus.EXPIRED.value,
    },
    ClientKycStatus.UNDER_REVIEW.value: {
        ClientKycStatus.UNDER_REVIEW.value,
        ClientKycStatus.VERIFIED.value,
        ClientKycStatus.REJECTED.value,
        ClientKycStatus.EXPIRED.value,
    },
    ClientKycStatus.VERIFIED.value: {
        ClientKycStatus.VERIFIED.value,
        ClientKycStatus.REQUIRED.value,
        ClientKycStatus.REQUESTED.value,
        ClientKycStatus.EXPIRED.value,
    },
    ClientKycStatus.REJECTED.value: {
        ClientKycStatus.NOT_REQUIRED.value,
        ClientKycStatus.REQUESTED.value,
        ClientKycStatus.SUBMITTED.value,
        ClientKycStatus.UNDER_REVIEW.value,
        ClientKycStatus.REJECTED.value,
        ClientKycStatus.EXPIRED.value,
    },
    ClientKycStatus.EXPIRED.value: {
        ClientKycStatus.NOT_REQUIRED.value,
        ClientKycStatus.REQUIRED.value,
        ClientKycStatus.REQUESTED.value,
        ClientKycStatus.SUBMITTED.value,
        ClientKycStatus.EXPIRED.value,
    },
}


def _propagate_private_client_change(
    session: Session,
    *,
    context: SessionContext,
    client: Client,
    reason_code: str,
    event_type: Literal["source_changed", "revoked", "tombstoned", "reindex"] = (
        "source_changed"
    ),
    previous_source_version: str | None = None,
) -> None:
    session.flush()
    from caseops_api.services.private_retrieval import (
        private_source_version,
        propagate_private_source_change_if_indexed,
    )

    source_version = private_source_version(client)
    if previous_source_version is not None and previous_source_version == source_version:
        return
    propagate_private_source_change_if_indexed(
        session,
        company_id=context.company.id,
        actor_membership_id=context.membership.id,
        idempotency_key=(
            f"client:{client.id}:{reason_code}:{source_version}"
        ),
        event_type=event_type,
        target_type="client",
        target_id=client.id,
        target_version=source_version,
        reason_code=reason_code,
    )


def _normalize_kyc_status(value: str | ClientKycStatus | None) -> str:
    raw = str(value or ClientKycStatus.REQUIRED.value)
    return _ADP10_STATUS_ALIASES.get(raw, raw)


def _ensure_verification_transition(current: str, new_status: str) -> None:
    current = _normalize_kyc_status(current)
    new_status = _normalize_kyc_status(new_status)
    allowed = _ALLOWED_VERIFICATION_TRANSITIONS.get(current, {current})
    if new_status not in allowed:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                f"Client verification cannot move from {current!r} "
                f"to {new_status!r}."
            ),
        )


def _client_record(
    client: Client, *, matters: list[ClientMatterLink] | None = None,
) -> ClientRecord:
    matters = matters or []
    total = len(matters)
    active = sum(1 for m in matters if m.status == "active")
    return ClientRecord(
        id=client.id,
        company_id=client.company_id,
        name=client.name,
        client_type=client.client_type,
        primary_contact_name=client.primary_contact_name,
        primary_contact_email=client.primary_contact_email,
        primary_contact_phone=client.primary_contact_phone,
        address_line_1=client.address_line_1,
        address_line_2=client.address_line_2,
        city=client.city,
        state=client.state,
        postal_code=client.postal_code,
        country=client.country,
        # BUG-003: a full Aadhaar typed into an identifier before the input
        # guard existed is never rendered back.
        pan=mask_full_aadhaar(client.pan),
        gstin=mask_full_aadhaar(client.gstin),
        internal_notes=client.internal_notes,
        kyc_status=_normalize_kyc_status(client.kyc_status),
        kyc_submitted_at=client.kyc_submitted_at,
        kyc_verified_at=client.kyc_verified_at,
        kyc_verified_by_membership_id=client.kyc_verified_by_membership_id,
        kyc_rejection_reason=mask_full_aadhaar(client.kyc_rejection_reason),
        kyc_documents=_kyc_documents(client),
        is_active=client.is_active,
        active_matters_count=active,
        total_matters_count=total,
        matters=matters,
        created_at=client.created_at,
        updated_at=client.updated_at,
    )


def _visible_matter_links(
    session: Session,
    *,
    context: SessionContext,
    client_id: str | None = None,
    client_ids: Sequence[str] | None = None,
) -> dict[str, list[ClientMatterLink]]:
    """Matter summaries per client, limited to Matters the reader can open.

    A client profile lists the code, title and status of every linked
    Matter, so it must use the same tenant and visibility predicate as the
    Matter list: a Matter behind an ethical wall, a restricted Matter or
    another team's Matter is neither listed nor counted. ``client_id`` or
    ``client_ids`` limits the read to specific clients; otherwise every
    client in the tenant is covered.
    """
    if client_ids is not None and not client_ids:
        return {}
    stmt = (
        select(MatterClientAssignment, Matter)
        .join(Matter, Matter.id == MatterClientAssignment.matter_id)
        .join(Client, Client.id == MatterClientAssignment.client_id)
        .where(
            Client.company_id == context.company.id,
            Matter.company_id == context.company.id,
            visible_matters_filter(session, context=context),
        )
        .order_by(MatterClientAssignment.created_at, MatterClientAssignment.id)
    )
    if client_id is not None:
        stmt = stmt.where(MatterClientAssignment.client_id == client_id)
    elif client_ids is not None:
        stmt = stmt.where(MatterClientAssignment.client_id.in_(client_ids))
    out: dict[str, list[ClientMatterLink]] = {}
    for assignment, matter in session.execute(stmt).all():
        out.setdefault(assignment.client_id, []).append(
            ClientMatterLink(
                matter_id=matter.id,
                matter_code=matter.matter_code,
                matter_title=matter.title,
                role=assignment.role,
                is_primary=assignment.is_primary,
                status=matter.status,
            )
        )
    return out


def _matter_links_for(
    session: Session, client: Client, *, context: SessionContext,
) -> list[ClientMatterLink]:
    return _visible_matter_links(session, context=context, client_id=client.id).get(
        client.id, [],
    )


def create_client(
    session: Session, *, context: SessionContext, payload: ClientCreateRequest,
) -> ClientRecord:
    lock_private_client_writer(session, context=context, required_capability="clients:create")
    if payload.client_type not in _ALLOWED_TYPES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unknown client_type {payload.client_type!r}.",
        )
    normalized_kyc = _normalize_kyc_status(payload.kyc_status)
    if payload.kyc_status not in _ALLOWED_KYC:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unknown kyc_status {payload.kyc_status!r}.",
        )
    if normalized_kyc in _WORKFLOW_ONLY_KYC_STATUSES:
        # BUG-003: a new client has no KYC files, so it cannot start out
        # submitted, under review or decided.
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                "A new client cannot start with KYC "
                f"{normalized_kyc.replace('_', ' ')}. Create the client, upload its "
                "KYC documents and submit them for review."
            ),
        )

    client = Client(
        company_id=context.company.id,
        name=payload.name.strip(),
        client_type=payload.client_type,
        primary_contact_name=(
            payload.primary_contact_name.strip()
            if payload.primary_contact_name else None
        ),
        primary_contact_email=payload.primary_contact_email,
        primary_contact_phone=(
            payload.primary_contact_phone.strip()
            if payload.primary_contact_phone else None
        ),
        address_line_1=(
            payload.address_line_1.strip() if payload.address_line_1 else None
        ),
        address_line_2=(
            payload.address_line_2.strip() if payload.address_line_2 else None
        ),
        city=payload.city.strip() if payload.city else None,
        state=payload.state.strip() if payload.state else None,
        postal_code=(
            payload.postal_code.strip() if payload.postal_code else None
        ),
        country=payload.country.strip() if payload.country else None,
        pan=payload.pan.strip().upper() if payload.pan else None,
        gstin=payload.gstin.strip().upper() if payload.gstin else None,
        internal_notes=payload.internal_notes,
        kyc_status=normalized_kyc,
        created_by_membership_id=context.membership.id,
    )
    session.add(client)
    try:
        session.flush()
    except IntegrityError as exc:
        session.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                f"A client named {payload.name!r} already exists as type "
                f"{payload.client_type!r}. Pick a different name or type."
            ),
        ) from exc
    _propagate_private_client_change(
        session,
        context=context,
        client=client,
        reason_code="client_created",
    )
    record_from_context(
        session,
        context,
        action="client.created",
        target_type="client",
        target_id=client.id,
        metadata={
            "name": client.name,
            "client_type": client.client_type,
        },
    )
    session.commit()
    session.refresh(client)
    return _client_record(client, matters=[])


_CLIENT_SEARCH_MAX_TOKENS = 8
_CLIENT_LIST_MAX_LIMIT = 500


def _encode_client_cursor(is_active: bool, lower_name: str, client_id: str) -> str:
    return encode_keyset_payload(
        {"a": bool(is_active), "n": lower_name, "i": client_id}
    )


def _decode_client_cursor(value: str) -> tuple[bool, str, str]:
    detail = "Invalid client pagination cursor."
    payload = decode_keyset_payload(value, detail=detail)
    if set(payload.keys()) != {"a", "n", "i"}:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=detail)
    raw_active, raw_name, raw_id = payload.get("a"), payload.get("n"), payload.get("i")
    if (
        type(raw_active) is not bool
        or type(raw_name) is not str
        or type(raw_id) is not str
        or not raw_id
    ):
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=detail)
    return raw_active, raw_name, raw_id


def list_clients(
    session: Session,
    *,
    context: SessionContext,
    q: str | None = None,
    limit: int | None = None,
    cursor: str | None = None,
) -> ClientListResponse:
    decoded_cursor = _decode_client_cursor(cursor) if cursor is not None else None
    lower_name_expr = func.lower(Client.name)
    stmt = (
        select(Client, lower_name_expr.label("_sort_name"))
        .where(
            Client.company_id == context.company.id,
            visible_clients_filter(session, context=context),
        )
        .order_by(Client.is_active.desc(), lower_name_expr.asc(), Client.id.asc())
    )
    cleaned_q = (q or "").strip()
    if cleaned_q:
        for token in cleaned_q.split()[:_CLIENT_SEARCH_MAX_TOKENS]:
            escaped = token.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
            pattern = f"%{escaped}%"
            stmt = stmt.where(
                or_(
                    lower_name_expr.like(pattern.lower(), escape="\\"),
                    Client.primary_contact_name.ilike(pattern, escape="\\"),
                    Client.primary_contact_email.ilike(pattern, escape="\\"),
                    Client.primary_contact_phone.ilike(pattern, escape="\\"),
                    Client.city.ilike(pattern, escape="\\"),
                )
            )
    if decoded_cursor is not None:
        cursor_active, cursor_lower_name, cursor_id = decoded_cursor
        after_name_and_id = or_(
            lower_name_expr > cursor_lower_name,
            and_(
                lower_name_expr == cursor_lower_name,
                Client.id > cursor_id,
            ),
        )
        if cursor_active:
            stmt = stmt.where(
                or_(
                    Client.is_active.is_(False),
                    and_(Client.is_active.is_(True), after_name_and_id),
                )
            )
        else:
            stmt = stmt.where(and_(Client.is_active.is_(False), after_name_and_id))
    clamped_limit: int | None = None
    if limit is not None:
        clamped_limit = max(1, min(limit, _CLIENT_LIST_MAX_LIMIT))
        stmt = stmt.limit(clamped_limit + 1)
    rows = list(session.execute(stmt).all())
    has_more = clamped_limit is not None and len(rows) > clamped_limit
    if has_more and clamped_limit is not None:
        rows = rows[:clamped_limit]
    clients = [client for client, _sort_name in rows]
    if not clients:
        links: dict[str, list[ClientMatterLink]] = {}
    elif (
        cleaned_q
        or limit is not None
        or cursor is not None
        or len(clients) <= _CLIENT_LIST_MAX_LIMIT
    ):
        links = _visible_matter_links(
            session,
            context=context,
            client_ids=[c.id for c in clients],
        )
    else:
        links = _visible_matter_links(session, context=context)
    records = [_client_record(c, matters=links.get(c.id, [])) for c in clients]
    next_cursor = (
        _encode_client_cursor(rows[-1][0].is_active, str(rows[-1][1]), rows[-1][0].id)
        if has_more and rows
        else None
    )
    return ClientListResponse(clients=records, next_cursor=next_cursor)


def get_client(
    session: Session, *, context: SessionContext, client_id: str,
) -> ClientRecord:
    client = get_client_model(session, context=context, client_id=client_id)
    return _client_record(
        client, matters=_matter_links_for(session, client, context=context),
    )


def update_client(
    session: Session,
    *,
    context: SessionContext,
    client_id: str,
    payload: ClientUpdateRequest,
) -> ClientRecord:
    lock_private_client_writer(
        session, context=context, client_id=client_id, required_capability="clients:edit",
    )
    client = get_client_model(session, context=context, client_id=client_id)
    from caseops_api.services.private_retrieval import private_source_version

    previous_source_version = private_source_version(client)
    update_data = payload.model_dump(exclude_unset=True)
    if "client_type" in update_data and update_data["client_type"] not in _ALLOWED_TYPES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unknown client_type {update_data['client_type']!r}.",
        )
    if "kyc_status" in update_data:
        if update_data["kyc_status"] not in _ALLOWED_KYC:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Unknown kyc_status {update_data['kyc_status']!r}.",
            )
        update_data["kyc_status"] = _normalize_kyc_status(update_data["kyc_status"])
        _ensure_verification_transition(client.kyc_status, update_data["kyc_status"])
        if update_data["kyc_status"] in _WORKFLOW_ONLY_KYC_STATUSES:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    "Use the verification workflow endpoint for review "
                    "status changes: submit uploaded KYC documents, then "
                    "approve or reject them."
                ),
            )
    for field in ("name", "primary_contact_name", "primary_contact_phone",
                  "address_line_1", "address_line_2", "postal_code",
                  "city", "state", "country", "pan", "gstin"):
        if field in update_data and update_data[field] is not None:
            value = str(update_data[field]).strip()
            if field in ("pan", "gstin"):
                value = value.upper()
            update_data[field] = value
    if "postal_code" in update_data or "country" in update_data:
        effective_postal = (
            update_data["postal_code"]
            if "postal_code" in update_data
            else client.postal_code
        )
        if effective_postal:
            effective_country = (
                update_data["country"]
                if "country" in update_data
                else client.country
            )
            # Only enforce 6-digit Indian PIN when effective country is explicitly India;
            # clearing country to None leaves country unspecified, so accept standard
            # international postal codes (e.g. QA-001, SW1A 1AA).
            validation_country = (
                effective_country.strip()
                if isinstance(effective_country, str) and effective_country.strip()
                else "International"
            )
            try:
                validated_postal = validate_postal_code(
                    effective_postal,
                    country=validation_country,
                    field_label="Postal code",
                )
            except ValueError as exc:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail=str(exc),
                ) from exc
            if "postal_code" in update_data:
                update_data["postal_code"] = validated_postal
    # Tax identifiers are identity evidence: record which changed, masked, and
    # the verification state at the time, so a verified client's PAN or GSTIN
    # cannot change without a reviewable trail.
    identifier_changes = {
        field: {
            "before": _mask_identifier(getattr(client, field)),
            "after": _mask_identifier(update_data[field]),
        }
        for field in ("pan", "gstin")
        if field in update_data and (update_data[field] or None) != (getattr(client, field) or None)
    }
    kyc_status_at_change = client.kyc_status
    for key, value in update_data.items():
        setattr(client, key, value)
    if "kyc_status" in update_data:
        _apply_verification_status_side_effects(
            client, context=context, new_status=update_data["kyc_status"],
        )
    try:
        session.flush()
    except IntegrityError as exc:
        session.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "That (name, client_type) pair is already in use by another "
                "client in this workspace."
            ),
        ) from exc
    _propagate_private_client_change(
        session,
        context=context,
        client=client,
        reason_code="client_updated",
        previous_source_version=previous_source_version,
    )
    record_from_context(
        session,
        context,
        action="client.updated",
        target_type="client",
        target_id=client.id,
        metadata={
            "fields": sorted(update_data.keys()),
            **(
                {
                    "identifier_changes": identifier_changes,
                    "kyc_status_at_change": str(kyc_status_at_change),
                }
                if identifier_changes
                else {}
            ),
        },
    )
    session.commit()
    session.refresh(client)
    return _client_record(
        client, matters=_matter_links_for(session, client, context=context),
    )


def _mask_identifier(value: object) -> str | None:
    """Keep the last four characters of a PAN or GSTIN for the audit trail."""
    text = str(value or "").strip()
    if not text:
        return None
    return "*" * max(len(text) - 4, 0) + text[-4:]


def archive_client(
    session: Session, *, context: SessionContext, client_id: str,
) -> ClientRecord:
    """Soft-delete — flip ``is_active`` to false. Keeps the rows
    linked to historical matters for audit continuity."""
    lock_private_client_writer(
        session, context=context, client_id=client_id, required_capability="clients:archive",
    )
    client = get_client_model(session, context=context, client_id=client_id)
    from caseops_api.services.private_retrieval import private_source_version

    previous_source_version = private_source_version(client)
    client.is_active = False
    _propagate_private_client_change(
        session,
        context=context,
        client=client,
        reason_code="client_archived",
        event_type="tombstoned",
        previous_source_version=previous_source_version,
    )
    record_from_context(
        session,
        context,
        action="client.archived",
        target_type="client",
        target_id=client.id,
    )
    session.commit()
    session.refresh(client)
    return _client_record(
        client, matters=_matter_links_for(session, client, context=context),
    )


def unarchive_client(
    session: Session, *, context: SessionContext, client_id: str,
) -> ClientRecord:
    """Reverse archive_client — flip ``is_active`` back to true.

    Phase B / BUG-025 (Hari 2026-04-23): closes "no unarchive
    functionality after archiving a client." Idempotent — calling on
    an already-active client just no-ops the audit row and returns
    the current record so the UI's optimistic refresh is safe.
    """
    lock_private_client_writer(
        session, context=context, client_id=client_id, required_capability="clients:archive",
    )
    client = get_client_model(session, context=context, client_id=client_id)
    if not client.is_active:
        from caseops_api.services.private_retrieval import private_source_version

        previous_source_version = private_source_version(client)
        client.is_active = True
        _propagate_private_client_change(
            session,
            context=context,
            client=client,
            reason_code="client_unarchived",
            event_type="reindex",
            previous_source_version=previous_source_version,
        )
        record_from_context(
            session,
            context,
            action="client.unarchived",
            target_type="client",
            target_id=client.id,
        )
        session.commit()
        session.refresh(client)
    return _client_record(
        client, matters=_matter_links_for(session, client, context=context),
    )


# ---------------------------------------------------------------
# Per-matter assignment
# ---------------------------------------------------------------


def _client_not_found() -> HTTPException:
    return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Client not found.")


def _load_visible_matter(
    session: Session, *, context: SessionContext, matter_id: str,
) -> Matter:
    matter = session.scalar(
        select(Matter).where(
            Matter.id == matter_id,
            Matter.company_id == context.company.id,
        )
    )
    if matter is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Matter not found.",
        )
    assert_access(session, context=context, matter=matter)
    return matter


CLIENT_KYC_REQUIRED_FOR_LINK_MESSAGE = (
    "Client KYC verification is required before linking this client to a matter."
)


def resolve_linkable_client(
    session: Session,
    *,
    context: SessionContext,
    client_id: str,
    require_verified_kyc: bool = True,
) -> Client:
    """The client a Matter link may name: in the caller's tenant, active, and KYC verified.

    Shared by the link route and Matter create so both accept and refuse
    the same clients (404 outside the tenant, 409 when archived, 422 when
    KYC verification has not been completed per BUG-013 / Policy A3).
    """
    client = session.scalar(
        select(Client).where(
            Client.id == client_id,
            Client.company_id == context.company.id,
            visible_clients_filter(session, context=context),
        )
    )
    if client is None:
        raise _client_not_found()
    if not client.is_active:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "matter_client_inactive",
                "message": (
                    f"{client.name} is archived. Restore the client before "
                    "linking it to a matter."
                ),
            },
        )
    if (
        require_verified_kyc
        and _normalize_kyc_status(client.kyc_status) != ClientKycStatus.VERIFIED.value
    ):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=CLIENT_KYC_REQUIRED_FOR_LINK_MESSAGE,
        )
    return client


def _add_matter_activity(
    session: Session,
    *,
    context: SessionContext,
    matter: Matter,
    event_type: str,
    title: str,
    detail: str,
) -> None:
    session.add(
        MatterActivity(
            matter_id=matter.id,
            actor_membership_id=context.membership.id,
            event_type=event_type,
            title=title,
            detail=detail,
        )
    )


def _propagate_matter_client_name_change(
    session: Session, *, context: SessionContext, matter: Matter, previous_version: str,
) -> None:
    from caseops_api.services.private_retrieval import (
        private_source_version,
        propagate_private_source_change_if_indexed,
    )

    session.flush()
    source_version = private_source_version(matter)
    if source_version == previous_version:
        return
    propagate_private_source_change_if_indexed(
        session,
        company_id=context.company.id,
        actor_membership_id=context.membership.id,
        idempotency_key=f"matter-client-linked:{matter.id}:{source_version}",
        event_type="source_changed",
        target_type="matter",
        target_id=matter.id,
        target_version=source_version,
        reason_code="matter_client_linked",
    )


def link_client_to_matter(
    session: Session,
    *,
    context: SessionContext,
    matter: Matter,
    client: Client,
    role: str | None,
    role_provided: bool,
    is_primary: bool | None,
    propagate_matter_change: bool = True,
) -> MatterClientAssignment:
    """Create or update one Matter-client link inside the caller's transaction.

    The caller has already resolved ``matter`` (tenant, visibility and
    operational state) and ``client`` (:func:`resolve_linkable_client`).

    - A Matter has at most one primary client. Making this client primary
      demotes every other primary link, each demotion audited.
    - The primary client's name is copied into ``Matter.client_name`` so the
      Matter list, search, AI context, briefs and hearing matching (which all
      read that column) name the linked client.
    - A re-post of an existing pair changes only what differs, and audits it.
    """
    from caseops_api.services.private_retrieval import private_source_version

    previous_version = private_source_version(matter)
    role = (role.strip() or None) if isinstance(role, str) else None
    links = list(
        session.scalars(
            select(MatterClientAssignment)
            .where(MatterClientAssignment.matter_id == matter.id)
            .order_by(MatterClientAssignment.created_at, MatterClientAssignment.id)
        )
    )
    existing = next((link for link in links if link.client_id == client.id), None)
    has_other_primary = any(
        link.is_primary for link in links if link.client_id != client.id
    )
    changes: dict[str, dict[str, object]] = {}
    if existing is None:
        resolved_primary = is_primary if is_primary is not None else not has_other_primary
        assignment = MatterClientAssignment(
            matter_id=matter.id, client_id=client.id, role=role, is_primary=resolved_primary,
        )
        session.add(assignment)
    else:
        assignment = existing
        resolved_primary = is_primary if is_primary is not None else existing.is_primary
        resolved_role = role if role_provided else existing.role
        if resolved_role != existing.role:
            changes["role"] = {"before": existing.role, "after": resolved_role}
            existing.role = resolved_role
        if resolved_primary != existing.is_primary:
            changes["is_primary"] = {"before": existing.is_primary, "after": resolved_primary}
            existing.is_primary = resolved_primary

    demoted: list[str] = []
    if resolved_primary:
        for link in links:
            if link.client_id == client.id or not link.is_primary:
                continue
            link.is_primary = False
            demoted.append(link.client_id)
            record_from_context(
                session,
                context,
                action="matter.client_assignment_updated",
                target_type="matter",
                target_id=matter.id,
                matter_id=matter.id,
                metadata={
                    "client_id": link.client_id,
                    "reason": "primary_reassigned",
                    "changes": {"is_primary": {"before": True, "after": False}},
                    "new_primary_client_id": client.id,
                },
            )

    name_change = bool(resolved_primary and matter.client_name != client.name)
    if name_change:
        matter.client_name = client.name
    session.flush()

    if existing is None:
        record_from_context(
            session,
            context,
            action="matter.client_assigned",
            target_type="matter",
            target_id=matter.id,
            matter_id=matter.id,
            metadata={
                "client_id": client.id,
                "role": role,
                "is_primary": resolved_primary,
                "demoted_client_ids": demoted,
                "primary_name_synced": name_change,
            },
        )
        _add_matter_activity(
            session,
            context=context,
            matter=matter,
            event_type="client_linked",
            title="Client linked",
            detail=(
                f"{client.name} linked as the primary client."
                if resolved_primary
                else f"{client.name} linked."
            ),
        )
    elif changes or name_change:
        record_from_context(
            session,
            context,
            action="matter.client_assignment_updated",
            target_type="matter",
            target_id=matter.id,
            matter_id=matter.id,
            metadata={
                "client_id": client.id,
                "reason": "client_link_reposted",
                "changes": changes,
                "demoted_client_ids": demoted,
                "primary_name_synced": name_change,
            },
        )
    if name_change and propagate_matter_change:
        _propagate_matter_client_name_change(
            session, context=context, matter=matter, previous_version=previous_version,
        )
    return assignment


def _assignment_record(
    assignment: MatterClientAssignment, matter: Matter,
) -> MatterClientAssignmentRecord:
    record = MatterClientAssignmentRecord.model_validate(assignment)
    record.matter_client_name = matter.client_name
    return record


def assign_client_to_matter(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    payload: MatterClientAssignRequest,
) -> MatterClientAssignmentRecord:
    lock_private_client_writer(
        session, context=context, client_id=payload.client_id, required_capability="clients:edit",
    )
    matter = _load_visible_matter(session, context=context, matter_id=matter_id)
    # A foreign or unknown client is a 404 before the Matter's lifecycle is
    # consulted, as it was before archived clients were refused.
    if session.scalar(
        select(Client.id).where(
            Client.id == payload.client_id,
            Client.company_id == context.company.id,
            visible_clients_filter(session, context=context),
        )
    ) is None:
        raise _client_not_found()
    matter = require_operational_matter(
        session,
        matter=matter,
        operation="assign a client to a matter",
    )
    # BUG-013 grandfathering: updating an already-existing link (role / primary
    # flag) remains allowed; every NEW client-matter link requires verified KYC.
    existing_link = session.scalar(
        select(MatterClientAssignment.id).where(
            MatterClientAssignment.matter_id == matter.id,
            MatterClientAssignment.client_id == payload.client_id,
        )
    )
    client = resolve_linkable_client(
        session,
        context=context,
        client_id=payload.client_id,
        require_verified_kyc=existing_link is None,
    )
    assignment = link_client_to_matter(
        session,
        context=context,
        matter=matter,
        client=client,
        role=payload.role,
        role_provided="role" in payload.model_fields_set,
        is_primary=payload.is_primary,
    )
    session.commit()
    session.refresh(assignment)
    session.refresh(matter)
    return _assignment_record(assignment, matter)


def remove_client_from_matter(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    client_id: str,
) -> None:
    """Unlink one client. ``Matter.client_name`` is deliberately kept.

    The name a primary link copied into the Matter stays until another
    client is made primary or someone edits it: erasing it silently would
    blank the client on the Matter list, search and briefs. The audit row
    records that the name was retained.
    """
    lock_private_client_writer(
        session, context=context, client_id=client_id, required_capability="clients:edit",
    )
    matter = _load_visible_matter(session, context=context, matter_id=matter_id)
    client = session.scalar(
        select(Client).where(
            Client.id == client_id,
            Client.company_id == context.company.id,
            visible_clients_filter(session, context=context),
        )
    )
    if client is None:
        raise _client_not_found()
    assignment = session.scalar(
        select(MatterClientAssignment).where(
            MatterClientAssignment.matter_id == matter.id,
            MatterClientAssignment.client_id == client.id,
        )
    )
    if assignment is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No such client assignment on this matter.",
        )
    matter = require_operational_matter(
        session,
        matter=matter,
        operation="remove a client from a matter",
    )
    was_primary = assignment.is_primary
    role = assignment.role
    session.delete(assignment)
    record_from_context(
        session,
        context,
        action="matter.client_unassigned",
        target_type="matter",
        target_id=matter.id,
        matter_id=matter.id,
        metadata={
            "client_id": client.id,
            "role": role,
            "was_primary": was_primary,
            # Names stay out of audit rows (DATA-GOV-11); record the fact.
            "primary_name_retained": was_primary and matter.client_name is not None,
        },
    )
    _add_matter_activity(
        session,
        context=context,
        matter=matter,
        event_type="client_unlinked",
        title="Client unlinked",
        detail=(
            f"{client.name} unlinked. The matter keeps its client name."
            if was_primary
            else f"{client.name} unlinked."
        ),
    )
    session.commit()


# ---------------------------------------------------------------
# Phase B M11 slice 3 — KYC lifecycle (US-037 / FT-049 / MOD-TS-013)
# ---------------------------------------------------------------


def _kyc_documents(client: Client) -> list[KycDocumentRecord]:
    """Hydrate the JSON column into typed records. A bad blob (older
    schema, hand-edited DB row) returns an empty list rather than
    blowing up the GET — the lawyer can re-submit to repair."""
    raw = client.kyc_documents_json or []
    out: list[KycDocumentRecord] = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        # A full Aadhaar typed before the input guard existed is masked, not
        # rendered (BUG-003); the record validator would otherwise drop it.
        masked = {
            **item,
            **{
                key: mask_full_aadhaar(item.get(key))
                for key in ("name", "document_type", "note")
                if isinstance(item.get(key), str)
            },
        }
        try:
            out.append(KycDocumentRecord.model_validate(masked))
        except Exception:  # noqa: BLE001
            continue
    return out


def _document_payloads(
    documents: list[KycDocumentRecord],
    *,
    submitted: bool = False,
) -> list[dict]:
    payloads: list[dict] = []
    for doc in documents:
        item = doc.model_dump(mode="json")
        if submitted and item.get("status") in {"required", "requested", "pending"}:
            item["status"] = ClientKycStatus.SUBMITTED.value
        payloads.append(item)
    return payloads


def _document_audit_metadata(documents: list[KycDocumentRecord]) -> dict:
    attachment_count = sum(1 for d in documents if d.attachment_id)
    return {
        "document_count": len(documents),
        "attachment_reference_count": attachment_count,
        "document_type_count": sum(1 for d in documents if d.document_type),
    }


def _reject_direct_attachment_refs(documents: list[KycDocumentRecord]) -> None:
    if any(d.attachment_id for d in documents):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                "Verification attachment references must be submitted through "
                "the matter-scoped verification endpoint."
            ),
        )


def _validate_matter_attachment_refs(
    session: Session,
    *,
    matter: Matter,
    documents: list[KycDocumentRecord],
) -> None:
    attachment_ids = sorted({d.attachment_id for d in documents if d.attachment_id})
    if not attachment_ids:
        return
    found = set(
        session.scalars(
            select(MatterAttachment.id).where(
                MatterAttachment.id.in_(attachment_ids),
                MatterAttachment.matter_id == matter.id,
            )
        )
    )
    missing = set(attachment_ids) - found
    if missing:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="One or more verification document references are invalid.",
        )


def _apply_verification_status_side_effects(
    client: Client,
    *,
    context: SessionContext,
    new_status: str,
    rejection_reason: str | None = None,
) -> None:
    from datetime import UTC
    from datetime import datetime as _dt

    normalized = _normalize_kyc_status(new_status)
    client.kyc_status = normalized
    if normalized == ClientKycStatus.SUBMITTED.value:
        client.kyc_submitted_at = _dt.now(UTC)
        client.kyc_verified_at = None
        client.kyc_verified_by_membership_id = None
        client.kyc_rejection_reason = None
    elif normalized == ClientKycStatus.UNDER_REVIEW.value:
        if client.kyc_submitted_at is None:
            client.kyc_submitted_at = _dt.now(UTC)
        client.kyc_verified_at = None
        client.kyc_verified_by_membership_id = None
    elif normalized == ClientKycStatus.VERIFIED.value:
        client.kyc_verified_at = _dt.now(UTC)
        client.kyc_verified_by_membership_id = context.membership.id
        client.kyc_rejection_reason = None
    elif normalized == ClientKycStatus.REJECTED.value:
        client.kyc_verified_at = _dt.now(UTC)
        client.kyc_verified_by_membership_id = context.membership.id
        client.kyc_rejection_reason = (rejection_reason or "").strip()
    elif normalized in {
        ClientKycStatus.NOT_REQUIRED.value,
        ClientKycStatus.REQUIRED.value,
        ClientKycStatus.REQUESTED.value,
        ClientKycStatus.EXPIRED.value,
    }:
        client.kyc_verified_at = None
        client.kyc_verified_by_membership_id = None
        if normalized != ClientKycStatus.REJECTED.value:
            client.kyc_rejection_reason = None


def submit_client_kyc(
    session: Session,
    *,
    context: SessionContext,
    client_id: str,
    payload: KycSubmitRequest,
) -> ClientRecord:
    """Lawyer collects KYC documents from the client and submits the
    pack for verification. Status moves to ``pending``. Idempotent —
    a re-submission overwrites the document list and resets any prior
    rejection reason so a re-attempt looks clean."""
    from datetime import UTC
    from datetime import datetime as _dt

    lock_private_client_writer(
        session, context=context, client_id=client_id, required_capability="clients:kyc_submit",
    )
    client = get_client_model(session, context=context, client_id=client_id)
    from caseops_api.services.private_retrieval import private_source_version

    previous_source_version = private_source_version(client)
    _ensure_verification_transition(client.kyc_status, ClientKycStatus.SUBMITTED.value)
    _reject_direct_attachment_refs(payload.documents)
    pack = assert_kyc_pack_complete(session, client=client, action="submitted")
    client.kyc_status = ClientKycStatus.SUBMITTED.value
    client.kyc_submitted_at = _dt.now(UTC)
    client.kyc_documents_json = _document_payloads(
        payload.documents, submitted=True,
    )
    # Clear any stale rejection / verification — this is a fresh cycle.
    client.kyc_rejection_reason = None
    client.kyc_verified_at = None
    client.kyc_verified_by_membership_id = None
    _propagate_private_client_change(
        session,
        context=context,
        client=client,
        reason_code="client_kyc_submitted",
        previous_source_version=previous_source_version,
    )
    record_from_context(
        session, context,
        action="client.kyc_submitted",
        target_type="client",
        target_id=client.id,
        metadata={
            "status": ClientKycStatus.SUBMITTED.value,
            **_document_audit_metadata(payload.documents),
            "uploaded_document_ids": [doc.id for doc in pack],
        },
    )
    session.commit()
    session.refresh(client)
    return _client_record(
        client, matters=_matter_links_for(session, client, context=context),
    )


def verify_client_kyc(
    session: Session,
    *,
    context: SessionContext,
    client_id: str,
    payload: KycVerifyRequest,
) -> ClientRecord:
    """Staff reviewer approves a submitted KYC pack. Refuses to verify
    a client that hasn't been submitted (must go via /submit first),
    whose uploaded files do not meet the KYC requirements, or when the
    reviewer did not name every current file (BUG-003)."""
    from datetime import UTC
    from datetime import datetime as _dt

    lock_private_client_writer(
        session, context=context, client_id=client_id, required_capability="clients:kyc_review",
    )
    client = get_client_model(session, context=context, client_id=client_id)
    from caseops_api.services.private_retrieval import private_source_version

    previous_source_version = private_source_version(client)
    current_status = _normalize_kyc_status(client.kyc_status)
    if current_status not in (
        ClientKycStatus.SUBMITTED.value, ClientKycStatus.UNDER_REVIEW.value,
    ):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                f"KYC cannot be verified from status {current_status!r}. "
                "Submit a KYC pack first."
            ),
        )
    assert_kyc_pack_complete(session, client=client, action="approved")
    reviewed = record_kyc_review(
        session,
        client=client,
        reviewed_document_ids=payload.reviewed_document_ids,
        decision="approved",
        reviewer_membership_id=context.membership.id,
        require_complete_review=True,
    )
    client.kyc_status = ClientKycStatus.VERIFIED.value
    client.kyc_verified_at = _dt.now(UTC)
    client.kyc_verified_by_membership_id = context.membership.id
    client.kyc_rejection_reason = None
    _propagate_private_client_change(
        session,
        context=context,
        client=client,
        reason_code="client_kyc_verified",
        previous_source_version=previous_source_version,
    )
    record_from_context(
        session, context,
        action="client.kyc_verified",
        target_type="client",
        target_id=client.id,
        metadata={
            "status": ClientKycStatus.VERIFIED.value,
            "document_count": len(_kyc_documents(client)),
            **review_audit_metadata(reviewed),
        },
    )
    session.commit()
    session.refresh(client)
    return _client_record(
        client, matters=_matter_links_for(session, client, context=context),
    )


def reject_client_kyc(
    session: Session,
    *,
    context: SessionContext,
    client_id: str,
    payload: KycRejectRequest,
) -> ClientRecord:
    """Staff reviewer rejects a submitted KYC pack with a reason. The
    reason MUST be present (schema enforces min_length=4) so the
    lawyer who has to re-collect docs knows what to fix."""
    lock_private_client_writer(
        session, context=context, client_id=client_id, required_capability="clients:kyc_review",
    )
    client = get_client_model(session, context=context, client_id=client_id)
    from caseops_api.services.private_retrieval import private_source_version

    previous_source_version = private_source_version(client)
    current_status = _normalize_kyc_status(client.kyc_status)
    if current_status not in (
        ClientKycStatus.SUBMITTED.value, ClientKycStatus.UNDER_REVIEW.value,
    ):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                f"KYC cannot be rejected from status {current_status!r}. "
                "Only a submitted or under-review pack can be rejected."
            ),
        )
    reviewed = record_kyc_review(
        session,
        client=client,
        reviewed_document_ids=payload.reviewed_document_ids,
        decision="rejected",
        reviewer_membership_id=context.membership.id,
        require_complete_review=False,
    )
    client.kyc_status = ClientKycStatus.REJECTED.value
    client.kyc_rejection_reason = payload.reason
    from datetime import UTC
    from datetime import datetime as _dt

    client.kyc_verified_at = _dt.now(UTC)
    client.kyc_verified_by_membership_id = context.membership.id
    _propagate_private_client_change(
        session,
        context=context,
        client=client,
        reason_code="client_kyc_rejected",
        previous_source_version=previous_source_version,
    )
    record_from_context(
        session, context,
        action="client.kyc_rejected",
        target_type="client",
        target_id=client.id,
        metadata={
            "status": ClientKycStatus.REJECTED.value,
            "document_count": len(_kyc_documents(client)),
            "reason_present": True,
            "reason_length": len(payload.reason.strip()),
            **review_audit_metadata(reviewed),
        },
    )
    session.commit()
    session.refresh(client)
    return _client_record(
        client, matters=_matter_links_for(session, client, context=context),
    )


def _matter_client_verification_record(
    assignment: MatterClientAssignment,
    client: Client,
) -> MatterClientVerificationRecord:
    return MatterClientVerificationRecord(
        client_id=client.id,
        client_name=client.name,
        client_type=client.client_type,
        client_is_active=client.is_active,
        role=assignment.role,
        is_primary=assignment.is_primary,
        primary_contact_name=client.primary_contact_name,
        primary_contact_email=client.primary_contact_email,
        primary_contact_phone=client.primary_contact_phone,
        city=client.city,
        status=_normalize_kyc_status(client.kyc_status),
        submitted_at=client.kyc_submitted_at,
        reviewed_at=client.kyc_verified_at,
        reviewer_membership_id=client.kyc_verified_by_membership_id,
        rejection_reason=mask_full_aadhaar(client.kyc_rejection_reason),
        documents=_kyc_documents(client),
    )


def _load_matter_for_client_verification(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
) -> Matter:
    matter = session.scalar(
        select(Matter).where(
            Matter.id == matter_id,
            Matter.company_id == context.company.id,
        )
    )
    if matter is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Matter not found.",
        )
    assert_access(session, context=context, matter=matter)
    return matter


def _load_matter_client_assignment(
    session: Session,
    *,
    matter: Matter,
    client_id: str,
) -> tuple[MatterClientAssignment, Client]:
    row = session.execute(
        select(MatterClientAssignment, Client)
        .join(Client, Client.id == MatterClientAssignment.client_id)
        .where(
            MatterClientAssignment.matter_id == matter.id,
            MatterClientAssignment.client_id == client_id,
            Client.company_id == matter.company_id,
        )
    ).first()
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Client not found for this matter.",
        )
    assignment, client = row
    return assignment, client


def list_matter_client_verifications(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
) -> MatterClientVerificationListResponse:
    matter = _load_matter_for_client_verification(
        session, context=context, matter_id=matter_id,
    )
    rows = session.execute(
        select(MatterClientAssignment, Client)
        .join(Client, Client.id == MatterClientAssignment.client_id)
        .where(
            MatterClientAssignment.matter_id == matter.id,
            Client.company_id == context.company.id,
        )
        .order_by(MatterClientAssignment.is_primary.desc(), Client.name.asc())
    ).all()
    return MatterClientVerificationListResponse(
        matter_id=matter.id,
        clients=[
            _matter_client_verification_record(assignment, client)
            for assignment, client in rows
        ],
    )


def update_matter_client_verification(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    client_id: str,
    payload: ClientVerificationUpdateRequest,
) -> MatterClientVerificationRecord:
    lock_private_client_writer(
        session, context=context, client_id=client_id, required_capability="clients:kyc_review",
    )
    matter = _load_matter_for_client_verification(
        session, context=context, matter_id=matter_id,
    )
    assignment, client = _load_matter_client_assignment(
        session, matter=matter, client_id=client_id,
    )
    from caseops_api.services.private_retrieval import private_source_version

    previous_source_version = private_source_version(client)
    matter = require_operational_matter(
        session,
        matter=matter,
        operation="update matter client verification",
    )
    reviewed_documents: list = []
    documents = payload.documents
    if documents is not None:
        _validate_matter_attachment_refs(session, matter=matter, documents=documents)
        client.kyc_documents_json = _document_payloads(documents)

    previous_status = _normalize_kyc_status(client.kyc_status)
    new_status = (
        _normalize_kyc_status(payload.status)
        if payload.status is not None
        else previous_status
    )
    if payload.status is not None:
        if payload.status not in _ALLOWED_KYC:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Unknown verification status {payload.status!r}.",
            )
        _ensure_verification_transition(client.kyc_status, new_status)
        if new_status == ClientKycStatus.REJECTED.value and not (
            payload.rejection_reason and payload.rejection_reason.strip()
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="A rejection reason is required when rejecting verification.",
            )
        # BUG-003: the same pack rules as /clients/{id}/kyc/submit|verify|reject.
        # Under review freezes uploads, so entering it without a complete pack
        # would leave a pack nobody can complete or approve.
        changed = new_status != previous_status
        if changed and new_status in _PACK_REQUIRED_KYC_ACTIONS:
            assert_kyc_pack_complete(
                session, client=client, action=_PACK_REQUIRED_KYC_ACTIONS[new_status],
            )
        if changed and new_status in {
            ClientKycStatus.VERIFIED.value, ClientKycStatus.REJECTED.value,
        }:
            reviewed_documents = record_kyc_review(
                session,
                client=client,
                reviewed_document_ids=payload.reviewed_document_ids or [],
                decision=(
                    "approved" if new_status == ClientKycStatus.VERIFIED.value
                    else "rejected"
                ),
                reviewer_membership_id=context.membership.id,
                require_complete_review=new_status == ClientKycStatus.VERIFIED.value,
            )
        _apply_verification_status_side_effects(
            client,
            context=context,
            new_status=new_status,
            rejection_reason=payload.rejection_reason,
        )

    audit_documents = documents if documents is not None else _kyc_documents(client)
    _propagate_private_client_change(
        session,
        context=context,
        client=client,
        reason_code="client_matter_verification_updated",
        previous_source_version=previous_source_version,
    )
    record_from_context(
        session,
        context,
        action="client.verification_updated",
        target_type="client",
        target_id=client.id,
        matter_id=matter.id,
        metadata={
            "status": _normalize_kyc_status(client.kyc_status),
            "previous_status": previous_status,
            "reason_present": bool(payload.rejection_reason),
            "reason_length": len(payload.rejection_reason.strip())
            if payload.rejection_reason else 0,
            **_document_audit_metadata(audit_documents),
            **review_audit_metadata(reviewed_documents),
        },
    )
    session.commit()
    session.refresh(client)
    return _matter_client_verification_record(assignment, client)
