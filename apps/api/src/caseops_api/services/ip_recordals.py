"""Canonical post-registration recordal aggregate over shared IP owners."""

from __future__ import annotations

from datetime import UTC, datetime

from fastapi import HTTPException
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from caseops_api.db.models import (
    IpCostItem,
    IpDeadline,
    IpDocketEvent,
    IpDocketRecord,
    IpDocument,
    IpDocumentLink,
    IpPostRegistrationRecordal,
    IpRegistryLink,
    IpRegistrySnapshot,
    IpTitleInterest,
    Matter,
)
from caseops_api.schemas.ip_documents import IpDocumentRecord
from caseops_api.schemas.ip_lifecycle import IpDocketEventCreateRequest, IpDocketEventResponse
from caseops_api.schemas.ip_operations import IpTitleInterestRecord
from caseops_api.schemas.ip_recordals import (
    IpRecordalCreateRequest,
    IpRecordalInstrumentOptionsResponse,
    IpRecordalListItemResponse,
    IpRecordalPageResponse,
    IpRecordalResponse,
    IpRecordalTransactionRequest,
    IpRecordalTransactionResponse,
    IpRecordalWorkspaceResponse,
)
from caseops_api.services.audit import record_from_context
from caseops_api.services.ip_cost_lineage import active_ip_cost_predicate
from caseops_api.services.ip_deadline_workflow import deadline_workspace
from caseops_api.services.ip_docket_access import _docket_or_404
from caseops_api.services.ip_document_citations import citable_ip_document_ids
from caseops_api.services.ip_document_workflow import (
    _serialize_documents_batch,
    docket_scoped_document_links,
    get_accessible_ip_document_ids,
    get_ip_document,
)
from caseops_api.services.ip_identifier_rules import normalize_ip_identifier
from caseops_api.services.ip_lifecycle import append_ip_docket_event
from caseops_api.services.ip_operations import (
    _lock_ip_dockets_in_stable_order,
    _lock_ip_writer_context,
    get_ip_docket,
    project_ip_recordal_title_interests,
)
from caseops_api.services.ip_registry import list_registry_workspaces
from caseops_api.services.matter_access import visible_ip_dockets_filter
from caseops_api.services.session_context import SessionContext
from caseops_api.services.tenant_time import company_today

_TRANSITIONS: dict[str, dict[str, str]] = {
    "draft": {"review_approved": "ready", "withdrawn": "withdrawn"},
    "ready": {"filed": "filed", "withdrawn": "withdrawn"},
    "filed": {
        "acknowledgement_received": "filed",
        "defect_noted": "defective",
        "accepted": "accepted",
        "rejected": "rejected",
        "withdrawn": "withdrawn",
    },
    "defective": {
        "corrected": "ready",
        "rejected": "rejected",
        "withdrawn": "withdrawn",
    },
}
_TITLE_STATUS = {
    "ready": "pending",
    "filed": "filed",
    "defective": "pending",
    "accepted": "recorded",
    "rejected": "rejected",
    "withdrawn": "withdrawn",
}
# The instrument picker lists at most this many documents per docket.
RECORDAL_INSTRUMENT_LIMIT = 200


def _registry_party_conflict(
    recordal: IpPostRegistrationRecordal,
    snapshot: IpRegistrySnapshot,
) -> bool:
    """Compare the instrument's resulting parties with a normalized registry snapshot."""

    resulting_roles = {
        "assignment": {"assignee"},
        "transmission": {"transmittee"},
        "licence": {"licensee"},
        "registered_user": {"registered_user"},
    }.get(recordal.recordal_type)
    if not resulting_roles:
        return False
    instrument_names = {
        str(party.get("name", "")).strip().casefold()
        for party in recordal.parties_json
        if str(party.get("role", "")) in resulting_roles
        and str(party.get("name", "")).strip()
    }
    raw_registry_parties = snapshot.normalized_json.get("parties", [])
    if not isinstance(raw_registry_parties, list):
        return False
    registry_names = {
        str(party.get("name", "")).strip().casefold()
        for party in raw_registry_parties
        if isinstance(party, dict) and str(party.get("name", "")).strip()
    }
    return bool(instrument_names and registry_names and instrument_names != registry_names)


def _visible_recordals_statement(session: Session, *, context: SessionContext):
    return (
        select(IpPostRegistrationRecordal)
        .join(
            IpDocketRecord,
            (IpDocketRecord.id == IpPostRegistrationRecordal.docket_id)
            & (IpDocketRecord.company_id == IpPostRegistrationRecordal.company_id),
        )
        .outerjoin(
            Matter,
            (Matter.id == IpDocketRecord.matter_id)
            & (Matter.company_id == IpDocketRecord.company_id),
        )
        .where(
            IpPostRegistrationRecordal.company_id == context.company.id,
            IpDocketRecord.is_active.is_(True),
            IpDocketRecord.archived_by_matter_disposal.is_(False),
            or_(IpDocketRecord.matter_id.is_(None), Matter.is_active.is_(True)),
            visible_ip_dockets_filter(session, context=context),
        )
    )


def list_ip_recordals(
    session: Session,
    *,
    context: SessionContext,
    docket_id: str | None,
    recordal_type: str | None,
    recordal_status: str | None,
    limit: int,
    offset: int,
) -> IpRecordalPageResponse:
    statement = _visible_recordals_statement(session, context=context)
    if docket_id:
        statement = statement.where(IpPostRegistrationRecordal.docket_id == docket_id)
    if recordal_type:
        statement = statement.where(IpPostRegistrationRecordal.recordal_type == recordal_type)
    if recordal_status:
        statement = statement.where(IpPostRegistrationRecordal.status == recordal_status)
    total = (
        session.scalar(select(func.count()).select_from(statement.order_by(None).subquery())) or 0
    )
    rows = session.execute(
        statement.add_columns(IpDocketRecord.title)
        .order_by(
            IpPostRegistrationRecordal.updated_at.desc(),
            IpPostRegistrationRecordal.id,
        )
        .limit(limit)
        .offset(offset)
    ).all()
    return IpRecordalPageResponse(
        items=[
            IpRecordalListItemResponse(
                **IpRecordalResponse.model_validate(row).model_dump(),
                docket_title=docket_title,
            )
            for row, docket_title in rows
        ],
        total=total,
        limit=limit,
        offset=offset,
    )


def get_ip_recordal(
    session: Session,
    *,
    context: SessionContext,
    recordal_id: str,
) -> IpPostRegistrationRecordal:
    row = session.scalar(
        _visible_recordals_statement(session, context=context).where(
            IpPostRegistrationRecordal.id == recordal_id
        )
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Post-registration recordal not found.")
    return row


def list_recordal_instruments(
    session: Session,
    *,
    context: SessionContext,
    docket_id: str,
) -> IpRecordalInstrumentOptionsResponse:
    """Documents a recordal on this docket may cite, newest first and bounded.

    Candidates come from the validator's own link predicate and are filtered by
    the canonical batched document-access decision before the bound is applied,
    so ``truncated`` means more citable documents exist than are shown.
    """
    _docket_or_404(session, context=context, docket_id=docket_id)
    linked = select(IpDocumentLink.document_id).where(
        docket_scoped_document_links(company_id=context.company.id, docket_id=docket_id)
    )
    candidates = (
        select(IpDocument)
        .where(
            IpDocument.company_id == context.company.id,
            IpDocument.id.in_(linked),
            # A retired document is history and is never offered as an instrument.
            IpDocument.retired_at.is_(None),
        )
        .order_by(IpDocument.updated_at.desc(), IpDocument.id)
    )
    page_size = RECORDAL_INSTRUMENT_LIMIT + 1
    citable: list[IpDocument] = []
    offset = 0
    while len(citable) <= RECORDAL_INSTRUMENT_LIMIT:
        page = list(session.scalars(candidates.offset(offset).limit(page_size)).all())
        if not page:
            break
        accessible = get_accessible_ip_document_ids(
            session, context=context, document_ids={row.id for row in page}
        )
        citable.extend(row for row in page if row.id in accessible)
        if len(page) < page_size:
            break
        offset += page_size
    return IpRecordalInstrumentOptionsResponse(
        docket_id=docket_id,
        items=_serialize_documents_batch(
            session,
            context=context,
            documents=citable[:RECORDAL_INSTRUMENT_LIMIT],
        ),
        truncated=len(citable) > RECORDAL_INSTRUMENT_LIMIT,
    )


def _cited_documents(
    session: Session,
    *,
    context: SessionContext,
    recordal: IpPostRegistrationRecordal,
    interests: list[IpTitleInterest],
) -> list[IpDocumentRecord]:
    """Every document this recordal cites, current or retired, that the viewer may open.

    The instrument picker offers only current documents; the recordal's own
    history keeps naming what it cited even after that document is retired.
    """

    refs = [
        *recordal.supporting_instrument_refs_json,
        *(
            str(party.get("evidence_reference"))
            for party in recordal.parties_json
            if isinstance(party, dict) and party.get("evidence_reference")
        ),
        *recordal.filing_evidence_refs_json,
        *recordal.acceptance_evidence_refs_json,
        *(interest.evidence_reference for interest in interests),
    ]
    known = set(
        session.scalars(
            select(IpDocument.id).where(
                IpDocument.company_id == context.company.id,
                IpDocument.id.in_(set(refs)),
            )
        )
    ) if refs else set()
    cited: list[IpDocumentRecord] = []
    for document_id in dict.fromkeys(ref for ref in refs if ref in known):
        try:
            cited.append(get_ip_document(session, context=context, document_id=document_id))
        except HTTPException as exc:
            if exc.status_code != 404:
                raise
    return cited


def _validate_owned_refs(
    session: Session,
    *,
    context: SessionContext,
    docket_id: str,
    document_refs: list[str],
    cost_item_refs: list[str],
    deadline_refs: list[str],
) -> None:
    company_id = context.company.id
    refs = set(document_refs)
    citable = (
        set(
            session.scalars(
                select(IpDocumentLink.document_id).where(
                    docket_scoped_document_links(company_id=company_id, docket_id=docket_id),
                    IpDocumentLink.document_id.in_(refs),
                )
            )
        )
        if refs
        else set()
    )
    current = citable_ip_document_ids(
        session, company_id=company_id, document_ids=citable, lock=True
    )
    if refs - current or refs - (
        get_accessible_ip_document_ids(session, context=context, document_ids=current)
        if current
        else set()
    ):
        raise HTTPException(
            status_code=422,
            detail=(
                "Recordal documents must be current documents linked to the selected docket."
                if refs - current == refs - citable
                else "A selected recordal document was retired. Choose a current document."
            ),
        )

    def missing_ids(model, ids: list[str]) -> set[str]:
        if not ids:
            return set()
        found = set(
            session.scalars(
                select(model.id).where(
                    model.company_id == company_id,
                    model.docket_id == docket_id,
                    model.id.in_(set(ids)),
                )
            )
        )
        return set(ids) - found

    active_costs = set(
        session.scalars(
            select(IpCostItem.id).where(
                IpCostItem.company_id == company_id,
                IpCostItem.docket_id == docket_id,
                IpCostItem.id.in_(set(cost_item_refs)),
                active_ip_cost_predicate(),
            )
        )
    )
    if set(cost_item_refs) - active_costs:
        raise HTTPException(
            status_code=422,
            detail="Recordal cost references must be active and belong to the selected docket.",
        )
    if missing_ids(IpDeadline, deadline_refs):
        raise HTTPException(
            status_code=422,
            detail="Recordal deadline references must belong to the selected docket.",
        )


def _registry_snapshot_for_docket(
    session: Session,
    *,
    company_id: str,
    docket_id: str,
    snapshot_id: str,
    affected_registration_refs: list[str],
) -> IpRegistrySnapshot:
    normalized_refs = {
        normalize_ip_identifier(reference) for reference in affected_registration_refs
    }
    snapshot = session.scalar(
        select(IpRegistrySnapshot)
        .join(
            IpRegistryLink,
            (IpRegistryLink.id == IpRegistrySnapshot.link_id)
            & (IpRegistryLink.company_id == IpRegistrySnapshot.company_id),
        )
        .where(
            IpRegistrySnapshot.id == snapshot_id,
            IpRegistrySnapshot.company_id == company_id,
            IpRegistryLink.docket_id == docket_id,
            IpRegistryLink.match_status == "confirmed",
            IpRegistryLink.identifier_kind.in_({"application", "registration"}),
            IpRegistryLink.normalized_identifier.in_(normalized_refs),
        )
    )
    if snapshot is None:
        raise HTTPException(
            status_code=422,
            detail=(
                "Registry snapshot must belong to a confirmed application or registration "
                "link explicitly affected by this recordal."
            ),
        )
    return snapshot


def create_ip_recordal(
    session: Session,
    *,
    context: SessionContext,
    payload: IpRecordalCreateRequest,
) -> IpPostRegistrationRecordal:
    context = _lock_ip_writer_context(
        session,
        context=context,
        required_capability="ip:write",
    )
    docket = _lock_ip_dockets_in_stable_order(
        session,
        context=context,
        docket_ids={payload.docket_id},
        required_capability="ip:write",
    )[payload.docket_id]
    if docket.lifecycle_version != payload.expected_lifecycle_version:
        raise HTTPException(status_code=409, detail="IP lifecycle version changed; reload.")
    _validate_owned_refs(
        session,
        context=context,
        docket_id=docket.id,
        document_refs=payload.supporting_instrument_refs,
        cost_item_refs=payload.fee_cost_item_refs,
        deadline_refs=[],
    )
    row = IpPostRegistrationRecordal(
        company_id=context.company.id,
        docket_id=docket.id,
        recordal_type=payload.recordal_type,
        legal_basis=payload.legal_basis.strip(),
        form_code=payload.form_code.strip(),
        parties_json=[party.model_dump(mode="json") for party in payload.parties],
        executed_on=payload.executed_on,
        effective_on=payload.effective_on,
        affected_registration_refs_json=payload.affected_registration_refs,
        affected_classes_json=payload.affected_classes,
        scope_json={"scope_kind": payload.scope_kind, **payload.scope_details},
        supporting_instrument_refs_json=payload.supporting_instrument_refs,
        fee_cost_item_refs_json=payload.fee_cost_item_refs,
        deadline_rule_key=payload.deadline_rule_key,
        status="draft",
        created_by_membership_id=context.membership.id,
        updated_by_membership_id=context.membership.id,
    )
    session.add(row)
    session.flush()
    event = append_ip_docket_event(
        session,
        context=context,
        docket_id=docket.id,
        payload=IpDocketEventCreateRequest(
            expected_lifecycle_version=payload.expected_lifecycle_version,
            event_kind="post_registration_recordal_transaction",
            source="manual",
            effective_at=datetime.now(UTC),
            responsible_membership_id=payload.responsible_membership_id,
            reason=payload.reason,
            evidence_refs=payload.supporting_instrument_refs,
            document_refs=payload.supporting_instrument_refs,
            payload={
                "recordal_id": row.id,
                "transaction_kind": "created",
                "status_before": None,
                "status_after": "draft",
                "recordal_version_before": 0,
                "recordal_version_after": 1,
            },
        ),
        commit=False,
    )
    event.recordal_id = row.id
    record_from_context(
        session,
        context,
        action="ip_recordal.created",
        target_type="ip_post_registration_recordal",
        target_id=row.id,
        matter_id=docket.matter_id,
        ip_docket_id=docket.id,
        metadata={"recordal_type": row.recordal_type, "event_id": event.id},
    )
    try:
        session.commit()
    except IntegrityError as exc:
        session.rollback()
        raise HTTPException(status_code=409, detail="Recordal identity changed; retry.") from exc
    session.refresh(row)
    return row


def record_ip_recordal_transaction(
    session: Session,
    *,
    context: SessionContext,
    recordal_id: str,
    payload: IpRecordalTransactionRequest,
) -> IpRecordalTransactionResponse:
    visible = get_ip_recordal(session, context=context, recordal_id=recordal_id)
    required_capability = (
        "ip:approve"
        if payload.transaction_kind in {"review_approved", "accepted", "rejected"}
        else "ip:write"
    )
    context = _lock_ip_writer_context(
        session,
        context=context,
        required_capability=required_capability,
    )
    docket = _lock_ip_dockets_in_stable_order(
        session,
        context=context,
        docket_ids={visible.docket_id},
        required_capability=required_capability,
    )[visible.docket_id]
    row = session.scalar(
        select(IpPostRegistrationRecordal)
        .where(
            IpPostRegistrationRecordal.id == visible.id,
            IpPostRegistrationRecordal.company_id == context.company.id,
        )
        .with_for_update()
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Post-registration recordal not found.")
    if row.version != payload.expected_version:
        raise HTTPException(status_code=409, detail="Recordal version changed; reload.")
    if docket.lifecycle_version != payload.expected_lifecycle_version:
        raise HTTPException(status_code=409, detail="IP lifecycle version changed; reload.")
    target_status = _TRANSITIONS.get(row.status, {}).get(payload.transaction_kind)
    if target_status is None:
        raise HTTPException(
            status_code=409,
            detail=f"Transaction {payload.transaction_kind} is not valid from {row.status}.",
        )
    _validate_owned_refs(
        session,
        context=context,
        docket_id=docket.id,
        document_refs=payload.document_refs,
        cost_item_refs=payload.cost_item_refs,
        deadline_refs=payload.deadline_refs,
    )
    registry_snapshot: IpRegistrySnapshot | None = None
    registry_party_conflict = False
    if payload.registry_snapshot_id:
        registry_snapshot = _registry_snapshot_for_docket(
            session,
            company_id=context.company.id,
            docket_id=docket.id,
            snapshot_id=payload.registry_snapshot_id,
            affected_registration_refs=row.affected_registration_refs_json,
        )
        if (
            payload.source_url
            and str(payload.source_url).rstrip("/")
            != registry_snapshot.source_url.rstrip("/")
        ):
            raise HTTPException(
                status_code=422,
                detail="Registry source URL must match the selected immutable snapshot.",
            )
        registry_party_conflict = _registry_party_conflict(row, registry_snapshot)
        if (
            registry_party_conflict
            and payload.details.get("client_registry_conflict_reviewed") is not True
        ):
            raise HTTPException(
                status_code=422,
                detail=(
                    "Client and Registry party evidence conflict; an IP approver must "
                    "record the conflict review before acceptance."
                ),
            )

    status_before = row.status
    version_before = row.version
    row.status = target_status
    row.version += 1
    row.updated_by_membership_id = context.membership.id
    row.updated_at = datetime.now(UTC)
    if payload.transaction_kind == "filed":
        row.filing_evidence_refs_json = sorted(
            set(row.filing_evidence_refs_json) | set(payload.evidence_refs)
        )
    if payload.transaction_kind == "accepted":
        row.acceptance_evidence_refs_json = sorted(
            set(row.acceptance_evidence_refs_json) | set(payload.evidence_refs)
        )
        row.registry_snapshot_id = payload.registry_snapshot_id

    projected: list[IpTitleInterest] = []
    title_status = _TITLE_STATUS.get(target_status)
    if title_status:
        projected = project_ip_recordal_title_interests(
            session,
            context=context,
            docket=docket,
            recordal=row,
            recordal_status=title_status,
            registry_recorded_on=payload.registry_recorded_on,
        )

    event = append_ip_docket_event(
        session,
        context=context,
        docket_id=docket.id,
        payload=IpDocketEventCreateRequest(
            expected_lifecycle_version=payload.expected_lifecycle_version,
            event_kind="post_registration_recordal_transaction",
            source="manual",
            source_reference=payload.source_reference,
            effective_at=payload.effective_at or datetime.now(UTC),
            responsible_membership_id=payload.responsible_membership_id,
            reason=payload.reason,
            evidence_refs=payload.evidence_refs,
            document_refs=payload.document_refs,
            resulting_deadline_refs=payload.deadline_refs,
            payload={
                **payload.details,
                "client_registry_conflict_detected": registry_party_conflict,
                "recordal_id": row.id,
                "transaction_kind": payload.transaction_kind,
                "status_before": status_before,
                "status_after": target_status,
                "recordal_version_before": version_before,
                "recordal_version_after": row.version,
                "source_url": str(payload.source_url) if payload.source_url else None,
                "registry_evidence_source": (
                    "immutable_snapshot" if registry_snapshot is not None else None
                ),
                "registry_snapshot_id": payload.registry_snapshot_id,
                "registry_recorded_on": (
                    payload.registry_recorded_on.isoformat()
                    if payload.registry_recorded_on
                    else None
                ),
                "cost_item_refs": payload.cost_item_refs,
                "projected_title_interest_ids": [interest.id for interest in projected],
            },
        ),
        commit=False,
    )
    event.recordal_id = row.id
    record_from_context(
        session,
        context,
        action="ip_recordal.transaction_recorded",
        target_type="ip_post_registration_recordal",
        target_id=row.id,
        matter_id=docket.matter_id,
        ip_docket_id=docket.id,
        metadata={
            "transaction_kind": payload.transaction_kind,
            "status_before": status_before,
            "status_after": target_status,
            "event_id": event.id,
            "registry_projection_applied": target_status == "accepted" and bool(projected),
        },
    )
    try:
        session.commit()
    except IntegrityError as exc:
        session.rollback()
        raise HTTPException(status_code=409, detail="Recordal version changed; reload.") from exc
    session.refresh(row)
    session.refresh(event)
    for interest in projected:
        session.refresh(interest)
    return IpRecordalTransactionResponse(
        recordal=IpRecordalResponse.model_validate(row),
        event=IpDocketEventResponse.model_validate(event),
        projected_title_interests=[
            IpTitleInterestRecord.model_validate(interest) for interest in projected
        ],
        registry_projection_applied=target_status == "accepted" and bool(projected),
    )


def ip_recordal_workspace(
    session: Session,
    *,
    context: SessionContext,
    recordal_id: str,
) -> IpRecordalWorkspaceResponse:
    row = get_ip_recordal(session, context=context, recordal_id=recordal_id)
    events = list(
        session.scalars(
            select(IpDocketEvent)
            .where(
                IpDocketEvent.company_id == context.company.id,
                IpDocketEvent.recordal_id == row.id,
            )
            .order_by(IpDocketEvent.sequence, IpDocketEvent.id)
        ).all()
    )
    interests = list(
        session.scalars(
            select(IpTitleInterest)
            .where(
                IpTitleInterest.company_id == context.company.id,
                IpTitleInterest.docket_id == row.docket_id,
                IpTitleInterest.source_recordal_id == row.id,
            )
            .order_by(IpTitleInterest.effective_from, IpTitleInterest.id)
        ).all()
    )
    today = company_today(context.company)
    registered = [
        interest
        for interest in interests
        if interest.recordal_status == "recorded"
        and interest.effective_from <= today
        and (interest.effective_until is None or interest.effective_until >= today)
    ]
    pending = [
        interest for interest in interests if interest.recordal_status in {"pending", "filed"}
    ]
    docket = get_ip_docket(session, context=context, docket_id=row.docket_id)
    documents = list_recordal_instruments(
        session,
        context=context,
        docket_id=row.docket_id,
    )
    cited_documents = _cited_documents(session, context=context, recordal=row, interests=interests)
    registry_workspaces = list_registry_workspaces(
        session,
        context=context,
        docket_id=row.docket_id,
    )
    deadlines = deadline_workspace(
        session,
        context=context,
        docket_id=row.docket_id,
    )
    return IpRecordalWorkspaceResponse(
        recordal=IpRecordalResponse.model_validate(row),
        docket=docket,
        documents=documents.items,
        cited_documents=cited_documents,
        registry_workspaces=registry_workspaces.items,
        deadline_workspace=deadlines,
        transactions=[IpDocketEventResponse.model_validate(event) for event in events],
        title_interests=[IpTitleInterestRecord.model_validate(interest) for interest in interests],
        current_registered_interests=[
            IpTitleInterestRecord.model_validate(interest) for interest in registered
        ],
        pending_interests=[IpTitleInterestRecord.model_validate(interest) for interest in pending],
    )
