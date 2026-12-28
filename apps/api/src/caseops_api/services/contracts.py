from __future__ import annotations

import logging
from datetime import UTC, date, datetime
from typing import BinaryIO
from uuid import uuid4

from fastapi import HTTPException, status
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session, joinedload, raiseload, selectinload

from caseops_api.db.models import (
    CompanyMembership,
    Contract,
    ContractActivity,
    ContractAttachment,
    ContractAttachmentChunk,
    ContractAttachmentRole,
    ContractClause,
    ContractLegalReference,
    ContractLegalReferenceSource,
    ContractObligation,
    ContractPlaybookRule,
    ContractReviewStatus,
    ContractStatus,
    ContractTermSuggestion,
    ContractTypeKey,
    DocumentProcessingAction,
    DocumentProcessingStatus,
    DocumentProcessingTargetType,
    Matter,
    MembershipRole,
    utcnow,
)
from caseops_api.schemas.contracts import (
    ContractActivityRecord,
    ContractArchiveScopeLiteral,
    ContractAttachmentMetadataUpdateRequest,
    ContractAttachmentRecord,
    ContractClauseCreateRequest,
    ContractClauseRecord,
    ContractCreateRequest,
    ContractLegalReferenceCreateRequest,
    ContractLegalReferenceRecord,
    ContractLegalReferenceUpdateRequest,
    ContractLinkedMatterRecord,
    ContractListResponse,
    ContractMetadataUpdateRequest,
    ContractObligationCreateRequest,
    ContractObligationRecord,
    ContractObligationUpdateRequest,
    ContractPlaybookHitRecord,
    ContractPlaybookRuleCreateRequest,
    ContractPlaybookRuleRecord,
    ContractRecord,
    ContractRestoreRequest,
    ContractTermSuggestionCreateRequest,
    ContractTermSuggestionRecord,
    ContractTermSuggestionUpdateRequest,
    ContractUpdateRequest,
    ContractWorkspaceMembership,
    ContractWorkspaceResponse,
)
from caseops_api.schemas.document_processing import DocumentProcessingJobRecord
from caseops_api.services.assignment_memberships import (
    lock_company_memberships_for_assignment,
    require_locked_membership_capability,
)
from caseops_api.services.audit import record_from_context
from caseops_api.services.document_jobs import (
    enqueue_processing_job,
    load_latest_processing_jobs,
)
from caseops_api.services.document_storage import (
    delete_stored_document,
    persist_contract_attachment,
    resolve_storage_path,
    sanitize_filename,
)
from caseops_api.services.identity import get_session_context
from caseops_api.services.matter_access import (
    assert_access,
    can_access,
    visible_matters_filter,
)
from caseops_api.services.matter_operational_guard import require_operational_matter
from caseops_api.services.session_context import SessionContext
from caseops_api.services.upload_session import require_read_only_upload_session

logger = logging.getLogger(__name__)

_PRIORITY_SORT_ORDER = {"high": 0, "medium": 1, "low": 2}
_SEVERITY_SORT_ORDER = {"high": 0, "medium": 1, "low": 2}


def _sort_obligations(obligations: list[ContractObligation]) -> list[ContractObligation]:
    return sorted(
        obligations,
        key=lambda obligation: (
            _PRIORITY_SORT_ORDER.get(obligation.priority, 1),
            obligation.due_on is None,
            obligation.due_on or date.max,
            _contract_timestamp_utc(obligation.created_at),
            obligation.id,
        ),
    )


def _sort_playbook_rules(rules: list[ContractPlaybookRule]) -> list[ContractPlaybookRule]:
    return sorted(
        rules,
        key=lambda rule: (
            _SEVERITY_SORT_ORDER.get(rule.severity, 1),
            _contract_timestamp_utc(rule.created_at),
            rule.id,
        ),
    )


def _release_read_only_tx_before_io(session: Session) -> None:
    checker = getattr(session, "has_read_only_unlocked_transaction", None)
    if callable(checker) and checker():
        session.rollback()


def _normalize_contract_type_label(value: str | None) -> str:
    if not value:
        return ""
    normalized = value.strip().lower().replace("_", " ").replace("-", " ")
    return " ".join(normalized.split())


_CONTRACT_TYPE_KEY_BY_LEGACY_LABEL = {
    "agreement": ContractTypeKey.AGREEMENT,
    "general agreement": ContractTypeKey.AGREEMENT,
    "nda": ContractTypeKey.NDA,
    "non disclosure agreement": ContractTypeKey.NDA,
    "nondisclosure agreement": ContractTypeKey.NDA,
    "addendum": ContractTypeKey.ADDENDUM,
    "purchase order": ContractTypeKey.PURCHASE_ORDER,
    "po": ContractTypeKey.PURCHASE_ORDER,
    "master services agreement": ContractTypeKey.MASTER_SERVICES_AGREEMENT,
    "master service agreement": ContractTypeKey.MASTER_SERVICES_AGREEMENT,
    "msa": ContractTypeKey.MASTER_SERVICES_AGREEMENT,
    "statement of work": ContractTypeKey.STATEMENT_OF_WORK,
    "sow": ContractTypeKey.STATEMENT_OF_WORK,
    "lease": ContractTypeKey.LEASE,
    "lease agreement": ContractTypeKey.LEASE,
    "employment": ContractTypeKey.EMPLOYMENT,
    "employment agreement": ContractTypeKey.EMPLOYMENT,
    "settlement": ContractTypeKey.SETTLEMENT,
    "settlement agreement": ContractTypeKey.SETTLEMENT,
    "amendment": ContractTypeKey.AMENDMENT,
}


def _resolve_contract_type_values(
    contract_type: str | None,
    contract_type_key: str | None,
    contract_type_notes: str | None,
) -> tuple[str, str | None]:
    cleaned_key = contract_type_key.strip() if isinstance(contract_type_key, str) else None
    cleaned_notes = contract_type_notes.strip() if isinstance(contract_type_notes, str) else None
    cleaned_notes = cleaned_notes or None
    if cleaned_key:
        return cleaned_key, cleaned_notes

    mapped_key = _CONTRACT_TYPE_KEY_BY_LEGACY_LABEL.get(
        _normalize_contract_type_label(contract_type)
    )
    if mapped_key:
        return mapped_key.value, cleaned_notes

    legacy_label = contract_type.strip() if isinstance(contract_type, str) else None
    return ContractTypeKey.OTHER.value, cleaned_notes or legacy_label


def _contract_record(
    contract: Contract,
    *,
    linked_matter_visible: bool = True,
) -> ContractRecord:
    resolved_key, resolved_notes = _resolve_contract_type_values(
        contract.contract_type,
        contract.contract_type_key,
        contract.contract_type_notes,
    )
    updates: dict[str, object] = {
        "contract_type_key": resolved_key,
        "contract_type_notes": resolved_notes,
        "is_archived": bool(
            contract.archived_at is not None
            or contract.status == ContractStatus.TERMINATED
        ),
    }
    if not linked_matter_visible:
        updates["linked_matter_id"] = None
    return ContractRecord.model_validate(contract).model_copy(update=updates)


def _visible_linked_matter_ids(
    session: Session,
    *,
    context: SessionContext,
    matter_ids: set[str],
) -> set[str]:
    if not matter_ids:
        return set()
    return set(
        session.scalars(
            select(Matter.id).where(
                Matter.company_id == context.company.id,
                Matter.id.in_(matter_ids),
                visible_matters_filter(session, context=context),
            )
        )
    )


def _contract_linked_matter_visible(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str | None,
) -> bool:
    if not matter_id:
        return True
    return matter_id in _visible_linked_matter_ids(
        session, context=context, matter_ids={matter_id}
    )


def _membership_summary(membership: CompanyMembership) -> ContractWorkspaceMembership:
    return ContractWorkspaceMembership(
        membership_id=membership.id,
        user_id=membership.user.id,
        full_name=membership.user.full_name,
        email=membership.user.email,
        role=membership.role,
        is_active=membership.is_active and membership.user.is_active,
    )


def _linked_matter_record(matter: Matter) -> ContractLinkedMatterRecord:
    return ContractLinkedMatterRecord(
        id=matter.id,
        matter_code=matter.matter_code,
        title=matter.title,
        status=matter.status,
        forum_level=matter.forum_level,
    )


def _clause_record(clause: ContractClause) -> ContractClauseRecord:
    return ContractClauseRecord(
        id=clause.id,
        contract_id=clause.contract_id,
        created_by_membership_id=clause.created_by_membership_id,
        created_by_name=(
            clause.created_by_membership.user.full_name
            if clause.created_by_membership and clause.created_by_membership.user
            else None
        ),
        title=clause.title,
        clause_type=clause.clause_type,
        clause_text=clause.clause_text,
        risk_level=clause.risk_level,
        notes=clause.notes,
        created_at=clause.created_at,
    )


def _obligation_record(
    obligation: ContractObligation, *, company_id: str,
) -> ContractObligationRecord:
    owner = obligation.owner_membership
    if owner is not None and owner.company_id != company_id:
        owner = None
    return ContractObligationRecord(
        id=obligation.id,
        contract_id=obligation.contract_id,
        owner_membership_id=owner.id if owner is not None else None,
        owner_name=owner.user.full_name if owner is not None and owner.user else None,
        title=obligation.title,
        description=obligation.description,
        due_on=obligation.due_on,
        status=obligation.status,
        priority=obligation.priority,
        completed_at=(
            _contract_timestamp_utc(obligation.completed_at)
            if obligation.completed_at is not None else None
        ),
        created_at=_contract_timestamp_utc(obligation.created_at),
    )


def _playbook_rule_record(rule: ContractPlaybookRule) -> ContractPlaybookRuleRecord:
    return ContractPlaybookRuleRecord(
        id=rule.id,
        contract_id=rule.contract_id,
        created_by_membership_id=rule.created_by_membership_id,
        created_by_name=(
            rule.created_by_membership.user.full_name
            if rule.created_by_membership and rule.created_by_membership.user
            else None
        ),
        rule_name=rule.rule_name,
        clause_type=rule.clause_type,
        expected_position=rule.expected_position,
        severity=rule.severity,
        keyword_pattern=rule.keyword_pattern,
        fallback_text=rule.fallback_text,
        created_at=rule.created_at,
    )


def _activity_record(activity: ContractActivity) -> ContractActivityRecord:
    return ContractActivityRecord(
        id=activity.id,
        contract_id=activity.contract_id,
        actor_membership_id=activity.actor_membership_id,
        actor_name=(
            activity.actor_membership.user.full_name
            if activity.actor_membership and activity.actor_membership.user
            else None
        ),
        event_type=activity.event_type,
        title=activity.title,
        detail=activity.detail,
        created_at=activity.created_at,
    )


def _attachment_record(attachment: ContractAttachment) -> ContractAttachmentRecord:
    return _attachment_record_with_job(attachment)


def _attachment_record_with_job(
    attachment: ContractAttachment,
    *,
    latest_job: DocumentProcessingJobRecord | None = None,
) -> ContractAttachmentRecord:
    return ContractAttachmentRecord(
        id=attachment.id,
        contract_id=attachment.contract_id,
        uploaded_by_membership_id=attachment.uploaded_by_membership_id,
        uploaded_by_name=(
            attachment.uploaded_by_membership.user.full_name
            if attachment.uploaded_by_membership and attachment.uploaded_by_membership.user
            else None
        ),
        original_filename=attachment.original_filename,
        content_type=attachment.content_type,
        size_bytes=attachment.size_bytes,
        sha256_hex=attachment.sha256_hex,
        processing_status=attachment.processing_status,
        extracted_char_count=attachment.extracted_char_count,
        extraction_error=attachment.extraction_error,
        attachment_role=attachment.attachment_role,
        parent_attachment_id=attachment.parent_attachment_id,
        document_date=attachment.document_date,
        notes=attachment.notes,
        processed_at=attachment.processed_at,
        latest_job=latest_job,
        created_at=attachment.created_at,
    )


def _legal_reference_record(
    reference: ContractLegalReference,
) -> ContractLegalReferenceRecord:
    evidence_attachment = reference.evidence_attachment
    return ContractLegalReferenceRecord(
        id=reference.id,
        company_id=reference.company_id,
        contract_id=reference.contract_id,
        act_name=reference.act_name,
        section_label=reference.section_label,
        clause_label=reference.clause_label,
        authority_id=reference.authority_id,
        statute_id=reference.statute_id,
        source=reference.source,
        confidence=float(reference.confidence) if reference.confidence is not None else None,
        evidence_attachment_id=reference.evidence_attachment_id,
        evidence_attachment_name=(
            evidence_attachment.original_filename if evidence_attachment else None
        ),
        evidence_quote=reference.evidence_quote,
        status=reference.status,
        created_by_membership_id=reference.created_by_membership_id,
        reviewed_by_membership_id=reference.reviewed_by_membership_id,
        reviewed_at=reference.reviewed_at,
        created_at=reference.created_at,
        updated_at=reference.updated_at,
    )


def _term_suggestion_record(
    suggestion: ContractTermSuggestion,
) -> ContractTermSuggestionRecord:
    source_attachment = suggestion.source_attachment
    evidence_json = suggestion.evidence_json if isinstance(suggestion.evidence_json, dict) else {}
    return ContractTermSuggestionRecord(
        id=suggestion.id,
        company_id=suggestion.company_id,
        contract_id=suggestion.contract_id,
        source_attachment_id=suggestion.source_attachment_id,
        source_attachment_name=(
            source_attachment.original_filename if source_attachment else None
        ),
        suggested_effective_on=suggestion.suggested_effective_on,
        suggested_expires_on=suggestion.suggested_expires_on,
        suggested_renewal_on=suggestion.suggested_renewal_on,
        suggested_duration_months=suggestion.suggested_duration_months,
        evidence_json=evidence_json,
        status=suggestion.status,
        created_by_membership_id=suggestion.created_by_membership_id,
        reviewed_by_membership_id=suggestion.reviewed_by_membership_id,
        reviewed_at=suggestion.reviewed_at,
        created_at=suggestion.created_at,
        updated_at=suggestion.updated_at,
    )


def _append_activity(
    session: Session,
    *,
    contract_id: str,
    actor_membership_id: str | None,
    event_type: str,
    title: str,
    detail: str | None = None,
) -> None:
    session.add(
        ContractActivity(
            contract_id=contract_id,
            actor_membership_id=actor_membership_id,
            event_type=event_type,
            title=title,
            detail=detail,
        )
    )


def _raise_processing_permission_error() -> None:
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="Only owners and admins can retry or reindex contract attachments.",
    )


def _attachment_record_map(
    session: Session,
    attachments: list[ContractAttachment],
    *,
    company_id: str,
) -> list[ContractAttachmentRecord]:
    with session.no_autoflush:
        latest_jobs = load_latest_processing_jobs(
            session,
            company_id=company_id,
            target_type=DocumentProcessingTargetType.CONTRACT_ATTACHMENT,
            attachment_ids=[attachment.id for attachment in attachments],
        )
        return [
            _attachment_record_with_job(attachment, latest_job=latest_jobs.get(attachment.id))
            for attachment in attachments
        ]


def _get_company_membership(
    session: Session,
    *,
    company_id: str,
    membership_id: str,
    not_found_detail: str,
) -> CompanyMembership:
    membership = session.scalar(
        select(CompanyMembership)
        .options(joinedload(CompanyMembership.user))
        .where(
            CompanyMembership.id == membership_id,
            CompanyMembership.company_id == company_id,
            CompanyMembership.is_active.is_(True),
        )
    )
    if not membership or not membership.user.is_active:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=not_found_detail)
    return membership


def _get_operational_linked_matter(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
) -> Matter:
    matter = session.scalar(
        select(Matter).where(Matter.id == matter_id, Matter.company_id == context.company.id)
    )
    if not matter:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Linked matter not found in the current company.",
        )
    try:
        assert_access(session, context=context, matter=matter)
    except HTTPException as exc:
        if exc.status_code == status.HTTP_404_NOT_FOUND:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Linked matter not found in the current company.",
            ) from exc
        raise
    return require_operational_matter(
        session,
        matter=matter,
        operation="link a contract to this matter",
    )


def _get_contract_model(session: Session, *, context: SessionContext, contract_id: str) -> Contract:
    contract = session.scalar(
        select(Contract)
        .options(
            joinedload(Contract.linked_matter),
            joinedload(Contract.owner_membership).joinedload(CompanyMembership.user),
            selectinload(Contract.clauses)
            .joinedload(ContractClause.created_by_membership)
            .joinedload(CompanyMembership.user),
            selectinload(Contract.attachments)
            .joinedload(ContractAttachment.uploaded_by_membership)
            .joinedload(CompanyMembership.user),
            selectinload(Contract.attachments).selectinload(ContractAttachment.chunks),
            selectinload(Contract.obligations)
            .joinedload(ContractObligation.owner_membership.and_(
                CompanyMembership.company_id == context.company.id,
            ))
            .joinedload(CompanyMembership.user),
            selectinload(Contract.playbook_rules)
            .joinedload(ContractPlaybookRule.created_by_membership)
            .joinedload(CompanyMembership.user),
            selectinload(Contract.legal_references).joinedload(
                ContractLegalReference.evidence_attachment
            ),
            selectinload(Contract.term_suggestions).joinedload(
                ContractTermSuggestion.source_attachment
            ),
            selectinload(Contract.activity_events)
            .joinedload(ContractActivity.actor_membership)
            .joinedload(CompanyMembership.user),
        )
        .where(Contract.id == contract_id, Contract.company_id == context.company.id)
    )
    if not contract:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Contract not found.")
    return contract


def _get_locked_contract(
    session: Session, *, context: SessionContext, contract_id: str,
    new_linked_matter_id: str | None = None,
    owner_membership_id: str | None = None,
) -> Contract:
    lock_contract_actor(session, context=context, capability="contracts:edit",
                        additional_membership_ids=(owner_membership_id,))
    observed = session.execute(select(Contract.linked_matter_id).where(
        Contract.id == contract_id, Contract.company_id == context.company.id,
    )).one_or_none()
    if observed is None:
        raise HTTPException(status_code=404, detail="Contract not found.")
    parent_ids = sorted(
        {value for value in (observed.linked_matter_id, new_linked_matter_id) if value}
    )
    # Discover without a child lock, then lock all old/new parents in one order.
    # A concurrent relink must not make us acquire a new parent after the child.
    for matter_id in parent_ids:
        parent = session.scalar(select(Matter.id).where(
            Matter.id == matter_id, Matter.company_id == context.company.id,
        ).with_for_update())
        if parent is None:
            raise HTTPException(
                status_code=404, detail="Linked matter not found in the current company."
            )
    contract = session.scalar(
        select(Contract)
        .where(Contract.id == contract_id, Contract.company_id == context.company.id)
        .options(raiseload("*"))
        .with_for_update(of=Contract, key_share=True)
        .execution_options(populate_existing=True)
    )
    if contract is None:
        raise HTTPException(status_code=404, detail="Contract not found.")
    if contract.linked_matter_id != observed.linked_matter_id:
        raise HTTPException(
            status_code=409,
            detail="The contract's linked matter changed. Reload before saving.",
        )
    return contract


def lock_contract_actor(
    session: Session, *, context: SessionContext, capability: str | None = None,
    additional_membership_ids: tuple[str | None, ...] = (),
) -> None:
    """Use the lifecycle writer's principal fence before any parent/child lock."""
    company_id, actor_id, user_id = context.company.id, context.membership.id, context.user.id
    actors = lock_company_memberships_for_assignment(
        session, company_id=company_id,
        membership_ids=(actor_id, *additional_membership_ids),
    )
    actor = actors.get(actor_id)
    if actor is None or actor.user_id != user_id:
        raise HTTPException(status_code=403, detail="Contract access is no longer available.")
    if capability is not None:
        require_locked_membership_capability(session, actor, capability)
    session.refresh(context.company)
    current = get_session_context(session, actor_id, token_issued_at=context.token_issued_at)
    if current.company.id != company_id or current.user.id != user_id:
        raise HTTPException(status_code=403, detail="Contract access is no longer available.")
    context.company, context.membership, context.user = (
        current.company, current.membership, current.user,
    )


def _contract_timestamp_utc(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def _assert_contract_version(contract: Contract, expected: datetime | None) -> None:
    if expected is not None and (
        _contract_timestamp_utc(expected) != _contract_timestamp_utc(contract.updated_at)
    ):
        raise HTTPException(
            status_code=409,
            detail="This contract changed after you opened it. Reload before saving your changes.",
        )


def _apply_contract_metadata(contract: Contract, updates: dict[str, object]) -> None:
    if not updates:
        return
    effective = updates.get("effective_on", contract.effective_on)
    expiry = updates.get("expires_on", contract.expires_on)
    if effective and expiry and expiry < effective:
        raise HTTPException(
            status_code=422, detail="Expiry date cannot be before the effective date."
        )
    for field_name, value in updates.items():
        if isinstance(value, str):
            value = value.strip() or None
        setattr(contract, field_name, value)
    if {"contract_type", "contract_type_key", "contract_type_notes"} & set(updates):
        contract.contract_type_key, contract.contract_type_notes = _resolve_contract_type_values(
            contract.contract_type, contract.contract_type_key, contract.contract_type_notes,
        )


def _get_contract_attachment_model(
    session: Session,
    *,
    context: SessionContext,
    contract_id: str,
    attachment_id: str,
) -> ContractAttachment:
    attachment = session.scalar(
        select(ContractAttachment)
        .options(
            joinedload(ContractAttachment.uploaded_by_membership).joinedload(
                CompanyMembership.user
            ),
            selectinload(ContractAttachment.chunks),
        )
        .join(Contract, Contract.id == ContractAttachment.contract_id)
        .where(
            ContractAttachment.id == attachment_id,
            ContractAttachment.contract_id == contract_id,
            Contract.company_id == context.company.id,
        )
    )
    if not attachment:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Contract attachment not found.",
        )
    return attachment


def _validated_contract_attachment_id(
    session: Session,
    *,
    context: SessionContext,
    contract_id: str,
    attachment_id: str | None,
    not_found_detail: str = "Contract attachment was not found in this workspace.",
) -> str | None:
    if not attachment_id:
        return None
    attachment = _get_contract_attachment_model(
        session,
        context=context,
        contract_id=contract_id,
        attachment_id=attachment_id,
    )
    if attachment.contract_id != contract_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=not_found_detail)
    return attachment.id


def _ensure_attachment_parent_does_not_cycle(
    session: Session,
    *,
    context: SessionContext,
    contract_id: str,
    attachment_id: str,
    parent_attachment_id: str | None,
) -> None:
    current_parent_id = parent_attachment_id
    seen: set[str] = set()
    while current_parent_id:
        if current_parent_id == attachment_id:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Contract attachment parent links cannot create a cycle.",
            )
        if current_parent_id in seen:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Contract attachment parent links cannot create a cycle.",
            )
        seen.add(current_parent_id)
        current_parent_id = session.scalar(
            select(ContractAttachment.parent_attachment_id)
            .join(Contract, Contract.id == ContractAttachment.contract_id)
            .where(
                ContractAttachment.id == current_parent_id,
                ContractAttachment.contract_id == contract_id,
                Contract.company_id == context.company.id,
            )
        )


def _get_contract_legal_reference_model(
    session: Session,
    *,
    context: SessionContext,
    contract_id: str,
    reference_id: str,
) -> ContractLegalReference:
    reference = session.scalar(
        select(ContractLegalReference)
        .options(joinedload(ContractLegalReference.evidence_attachment))
        .where(
            ContractLegalReference.id == reference_id,
            ContractLegalReference.contract_id == contract_id,
            ContractLegalReference.company_id == context.company.id,
        )
    )
    if reference is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Contract legal reference not found.",
        )
    return reference


def _get_contract_term_suggestion_model(
    session: Session,
    *,
    context: SessionContext,
    contract_id: str,
    suggestion_id: str,
) -> ContractTermSuggestion:
    suggestion = session.scalar(
        select(ContractTermSuggestion)
        .options(joinedload(ContractTermSuggestion.source_attachment))
        .where(
            ContractTermSuggestion.id == suggestion_id,
            ContractTermSuggestion.contract_id == contract_id,
            ContractTermSuggestion.company_id == context.company.id,
        )
        .execution_options(populate_existing=True)
    )
    if suggestion is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Contract term suggestion not found.",
        )
    return suggestion


def _contract_metadata_snapshot(contract: Contract) -> dict[str, object]:
    return {
        "title": contract.title,
        "counterparty_name": contract.counterparty_name,
        "jurisdiction": contract.jurisdiction,
        "summary": contract.summary,
        "contract_type": contract.contract_type,
        "contract_type_key": contract.contract_type_key,
        "contract_type_notes": contract.contract_type_notes,
        "effective_on": contract.effective_on,
        "expires_on": contract.expires_on,
        "renewal_on": contract.renewal_on,
        "auto_renewal": contract.auto_renewal,
    }


def _legal_reference_snapshot(reference: ContractLegalReference) -> dict[str, object]:
    return {
        "act_name": reference.act_name,
        "section_label": reference.section_label,
        "clause_label": reference.clause_label,
        "authority_id": reference.authority_id,
        "statute_id": reference.statute_id,
        "source": reference.source,
        "confidence": float(reference.confidence) if reference.confidence is not None else None,
        "evidence_attachment_id": reference.evidence_attachment_id,
        "evidence_quote": reference.evidence_quote,
        "status": reference.status,
    }


def _term_suggestion_snapshot(suggestion: ContractTermSuggestion) -> dict[str, object]:
    evidence_json = suggestion.evidence_json if isinstance(suggestion.evidence_json, dict) else {}
    return {
        "source_attachment_id": suggestion.source_attachment_id,
        "suggested_effective_on": suggestion.suggested_effective_on,
        "suggested_expires_on": suggestion.suggested_expires_on,
        "suggested_renewal_on": suggestion.suggested_renewal_on,
        "suggested_duration_months": suggestion.suggested_duration_months,
        "evidence_json": evidence_json,
        "status": suggestion.status,
    }


def _attachment_metadata_snapshot(attachment: ContractAttachment) -> dict[str, object]:
    return {
        "attachment_role": attachment.attachment_role,
        "parent_attachment_id": attachment.parent_attachment_id,
        "document_date": attachment.document_date,
        "notes": attachment.notes,
    }


def _canonical_term_snapshot(contract: Contract) -> dict[str, object]:
    return {
        "effective_on": contract.effective_on,
        "expires_on": contract.expires_on,
        "renewal_on": contract.renewal_on,
    }


def _term_suggestion_canonical_updates(
    suggestion: ContractTermSuggestion,
) -> dict[str, date | None]:
    updates: dict[str, date | None] = {}
    if suggestion.suggested_effective_on is not None:
        updates["effective_on"] = suggestion.suggested_effective_on
    if suggestion.suggested_expires_on is not None:
        updates["expires_on"] = suggestion.suggested_expires_on
    if suggestion.suggested_renewal_on is not None:
        updates["renewal_on"] = suggestion.suggested_renewal_on
    return updates


def _legal_reference_has_source_grounding(reference: ContractLegalReference) -> bool:
    has_source_pointer = bool(
        reference.evidence_attachment_id or reference.authority_id or reference.statute_id
    )
    has_quote = bool(reference.evidence_quote and reference.evidence_quote.strip())
    return has_source_pointer and has_quote


def _ensure_ai_legal_reference_can_be_accepted(reference: ContractLegalReference) -> None:
    if (
        reference.source == ContractLegalReferenceSource.AI_SUGGESTED
        and reference.status == ContractReviewStatus.ACCEPTED
        and not _legal_reference_has_source_grounding(reference)
    ):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=(
                "AI-suggested legal references require source lineage and an evidence "
                "quote before acceptance."
            ),
        )


def _term_suggestion_has_source_grounding(suggestion: ContractTermSuggestion) -> bool:
    evidence = suggestion.evidence_json if isinstance(suggestion.evidence_json, dict) else {}
    return bool(suggestion.source_attachment_id and evidence)


def _ensure_term_suggestion_can_be_accepted(suggestion: ContractTermSuggestion) -> None:
    if not _term_suggestion_has_source_grounding(suggestion):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=(
                "Term suggestions require a source attachment and evidence before "
                "they can update canonical contract dates."
            ),
        )


def _build_playbook_hits(contract: Contract) -> list[ContractPlaybookHitRecord]:
    clauses_by_type: dict[str, list[ContractClause]] = {}
    for clause in contract.clauses:
        clauses_by_type.setdefault(clause.clause_type.strip().lower(), []).append(clause)

    hits: list[ContractPlaybookHitRecord] = []
    for rule in _sort_playbook_rules(list(contract.playbook_rules)):
        relevant_clauses = clauses_by_type.get(rule.clause_type.strip().lower(), [])
        matched_clause: ContractClause | None = None
        normalized_keyword = rule.keyword_pattern.strip().lower() if rule.keyword_pattern else None

        if relevant_clauses:
            if normalized_keyword:
                matched_clause = next(
                    (
                        clause
                        for clause in relevant_clauses
                        if normalized_keyword in clause.clause_text.lower()
                        or normalized_keyword in clause.title.lower()
                    ),
                    None,
                )
            else:
                matched_clause = relevant_clauses[0]

        if matched_clause is not None:
            hits.append(
                ContractPlaybookHitRecord(
                    rule_id=rule.id,
                    rule_name=rule.rule_name,
                    clause_type=rule.clause_type,
                    severity=rule.severity,
                    expected_position=rule.expected_position,
                    keyword_pattern=rule.keyword_pattern,
                    fallback_text=rule.fallback_text,
                    matched_clause_id=matched_clause.id,
                    matched_clause_title=matched_clause.title,
                    status="matched",
                    detail=(
                        f"Matched against clause '{matched_clause.title}'"
                        + (
                            f" using keyword '{rule.keyword_pattern}'."
                            if rule.keyword_pattern
                            else "."
                        )
                    ),
                )
            )
            continue

        if relevant_clauses:
            hits.append(
                ContractPlaybookHitRecord(
                    rule_id=rule.id,
                    rule_name=rule.rule_name,
                    clause_type=rule.clause_type,
                    severity=rule.severity,
                    expected_position=rule.expected_position,
                    keyword_pattern=rule.keyword_pattern,
                    fallback_text=rule.fallback_text,
                    matched_clause_id=None,
                    matched_clause_title=None,
                    status="flagged",
                    detail=(
                        f"Found {len(relevant_clauses)} clause(s) of type '{rule.clause_type}', "
                        f"but none matched keyword '{rule.keyword_pattern}'."
                        if rule.keyword_pattern
                        else f"Clause type '{rule.clause_type}' exists but needs manual review."
                    ),
                )
            )
            continue

        hits.append(
            ContractPlaybookHitRecord(
                rule_id=rule.id,
                rule_name=rule.rule_name,
                clause_type=rule.clause_type,
                severity=rule.severity,
                expected_position=rule.expected_position,
                keyword_pattern=rule.keyword_pattern,
                fallback_text=rule.fallback_text,
                matched_clause_id=None,
                matched_clause_title=None,
                status="missing",
                detail=(
                    f"No clause of type '{rule.clause_type}' is currently "
                    "tracked on this contract."
                ),
            )
        )
    return hits


def create_contract(
    session: Session,
    *,
    context: SessionContext,
    payload: ContractCreateRequest,
) -> ContractRecord:
    lock_contract_actor(session, context=context, capability="contracts:create",
                        additional_membership_ids=(payload.owner_membership_id,))
    existing_contract = session.scalar(
        select(Contract).where(
            Contract.company_id == context.company.id,
            func.lower(Contract.contract_code) == payload.contract_code.strip().lower(),
        )
    )
    if existing_contract:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A contract with this code already exists for the current company.",
        )

    linked_matter = None
    if payload.linked_matter_id:
        linked_matter = _get_operational_linked_matter(
            session,
            context=context,
            matter_id=payload.linked_matter_id,
        )

    owner_membership_id = context.membership.id
    if payload.owner_membership_id:
        owner_membership_id = _get_company_membership(
            session,
            company_id=context.company.id,
            membership_id=payload.owner_membership_id,
            not_found_detail="Contract owner membership was not found in the current company.",
        ).id

    contract_type_key, contract_type_notes = _resolve_contract_type_values(
        payload.contract_type,
        payload.contract_type_key,
        payload.contract_type_notes,
    )
    contract = Contract(
        company_id=context.company.id,
        linked_matter_id=linked_matter.id if linked_matter else None,
        owner_membership_id=owner_membership_id,
        title=payload.title.strip(),
        contract_code=payload.contract_code.strip(),
        counterparty_name=payload.counterparty_name.strip() if payload.counterparty_name else None,
        contract_type=payload.contract_type.strip(),
        contract_type_key=contract_type_key,
        contract_type_notes=contract_type_notes,
        status=payload.status,
        archived_at=utcnow() if payload.status == ContractStatus.TERMINATED else None,
        jurisdiction=payload.jurisdiction.strip() if payload.jurisdiction else None,
        effective_on=payload.effective_on,
        expires_on=payload.expires_on,
        renewal_on=payload.renewal_on,
        auto_renewal=payload.auto_renewal,
        currency=payload.currency.strip().upper(),
        total_value_minor=payload.total_value_minor,
        summary=payload.summary.strip() if payload.summary else None,
    )
    session.add(contract)
    session.flush()
    _append_activity(
        session,
        contract_id=contract.id,
        actor_membership_id=context.membership.id,
        event_type="contract_created",
        title="Contract created",
        detail=f"{contract.contract_code} created as {contract.status}.",
    )
    record_from_context(
        session,
        context,
        action="contract.created",
        target_type="contract",
        target_id=contract.id,
        metadata={
            "contract_code": contract.contract_code,
            "status": contract.status,
            "linked_matter_id": contract.linked_matter_id,
            "contract_type": contract.contract_type,
            "contract_type_key": contract.contract_type_key,
        },
    )
    session.commit()
    session.refresh(contract)
    return _contract_record(contract)


def list_contracts(
    session: Session,
    *,
    context: SessionContext,
    limit: int | None = None,
    cursor: str | None = None,
    q: str | None = None,
    include_total: bool = False,
    archive_scope: ContractArchiveScopeLiteral = "active",
) -> ContractListResponse:
    from sqlalchemy import and_, func, or_

    from caseops_api.services.pagination import (
        clamp_limit,
        decode_cursor,
        encode_cursor,
    )

    page_size = clamp_limit(limit)
    decoded = decode_cursor(cursor)

    # Search runs on the server over every contract, so a contract on a page
    # the browser has not loaded is still found (Nov 24 workbook adjacent path).
    archived_cond = or_(
        Contract.archived_at.is_not(None),
        Contract.status == ContractStatus.TERMINATED,
    )
    active_cond = and_(
        Contract.archived_at.is_(None),
        Contract.status != ContractStatus.TERMINATED,
    )
    scope = [Contract.company_id == context.company.id]
    if archive_scope == "active":
        scope.append(active_cond)
    elif archive_scope == "archived":
        scope.append(archived_cond)

    needle = (q or "").strip()
    if needle:
        pattern = f"%{needle}%"
        scope.append(
            or_(
                Contract.title.ilike(pattern),
                Contract.contract_code.ilike(pattern),
                Contract.counterparty_name.ilike(pattern),
                Contract.contract_type.ilike(pattern),
                Contract.jurisdiction.ilike(pattern),
                Contract.status.ilike(pattern),
            )
        )
    total_count = (
        session.scalar(select(func.count(Contract.id)).where(*scope)) or 0
        if include_total
        else None
    )
    archived_count = (
        session.scalar(
            select(func.count(Contract.id)).where(
                Contract.company_id == context.company.id,
                archived_cond,
            )
        )
        or 0
        if include_total
        else None
    )
    stmt = (
        select(Contract)
        .where(*scope)
        .order_by(Contract.updated_at.desc(), Contract.id.desc())
    )
    if decoded is not None:
        stmt = stmt.where(
            or_(
                Contract.updated_at < decoded.updated_at,
                and_(
                    Contract.updated_at == decoded.updated_at,
                    Contract.id < decoded.id,
                ),
            )
        )

    rows = list(session.scalars(stmt.limit(page_size + 1)))
    has_more = len(rows) > page_size
    if has_more:
        rows = rows[:page_size]
    next_cursor = (
        encode_cursor(rows[-1].updated_at, rows[-1].id) if has_more and rows else None
    )
    visible_linked_ids = _visible_linked_matter_ids(
        session,
        context=context,
        matter_ids={contract.linked_matter_id for contract in rows if contract.linked_matter_id},
    )
    return ContractListResponse(
        company_id=context.company.id,
        contracts=[
            _contract_record(
                contract,
                linked_matter_visible=(
                    contract.linked_matter_id is None
                    or contract.linked_matter_id in visible_linked_ids
                ),
            )
            for contract in rows
        ],
        next_cursor=next_cursor,
        total_count=total_count,
        archived_count=archived_count,
    )


def get_contract(session: Session, *, context: SessionContext, contract_id: str) -> ContractRecord:
    # ContractRecord contains scalar metadata only. Workspace children are not
    # needed here, and their cardinality must not control a single-record read.
    contract = session.scalar(
        select(Contract)
        .where(Contract.id == contract_id, Contract.company_id == context.company.id)
        .options(raiseload("*"))
        .execution_options(populate_existing=True)
    )
    if contract is None:
        raise HTTPException(status_code=404, detail="Contract not found.")
    return _contract_record(
        contract,
        linked_matter_visible=_contract_linked_matter_visible(
            session, context=context, matter_id=contract.linked_matter_id
        ),
    )


def update_contract(
    session: Session,
    *,
    context: SessionContext,
    contract_id: str,
    payload: ContractUpdateRequest,
) -> ContractRecord:
    raw_updates = payload.model_dump(exclude_unset=True, exclude={"expected_updated_at"})
    original_update_keys = set(raw_updates.keys())
    # Lock the Matter parent before loading or mutating the Contract child. This
    # keeps lifecycle disposal and contract linking in one deterministic lock
    # order and makes the operational check authoritative through commit.
    contract = _get_locked_contract(session, context=context, contract_id=contract_id,
                                    new_linked_matter_id=raw_updates.get("linked_matter_id"),
                                    owner_membership_id=raw_updates.get("owner_membership_id"))
    _assert_contract_version(contract, payload.expected_updated_at)
    before_status = contract.status
    before_values = {field: getattr(contract, field) for field in raw_updates}
    metadata_before = _contract_metadata_snapshot(contract)

    locked_linked_matter = None
    if raw_updates.get("linked_matter_id"):
        locked_linked_matter = _get_operational_linked_matter(
            session, context=context, matter_id=raw_updates["linked_matter_id"],
        )

    metadata_updates = {field: raw_updates.pop(field) for field in list(raw_updates)
                        if field in ContractMetadataUpdateRequest.model_fields}
    _apply_contract_metadata(contract, metadata_updates)

    if "linked_matter_id" in raw_updates:
        linked_matter_id = raw_updates.pop("linked_matter_id")
        if linked_matter_id:
            assert locked_linked_matter is not None
            contract.linked_matter_id = locked_linked_matter.id
        elif _contract_linked_matter_visible(
            session, context=context, matter_id=contract.linked_matter_id
        ):
            contract.linked_matter_id = None

    if "owner_membership_id" in raw_updates:
        owner_membership_id = raw_updates.pop("owner_membership_id")
        contract.owner_membership_id = (
            _get_company_membership(
                session,
                company_id=context.company.id,
                membership_id=owner_membership_id,
                not_found_detail="Contract owner membership was not found in the current company.",
            ).id
            if owner_membership_id
            else None
        )

    for field_name, value in raw_updates.items():
        if isinstance(value, str):
            value = value.strip()
        setattr(contract, field_name, value)

    if contract.currency:
        contract.currency = contract.currency.upper()

    if (
        all(getattr(contract, field) == value for field, value in before_values.items())
        and _contract_metadata_snapshot(contract) == metadata_before
    ):
        session.commit()
        return _contract_record(
            contract,
            linked_matter_visible=_contract_linked_matter_visible(
                session, context=context, matter_id=contract.linked_matter_id
            ),
        )

    archived_now = False
    restored_now = False
    if contract.status == ContractStatus.TERMINATED and before_status != ContractStatus.TERMINATED:
        contract.previous_status = before_status
        contract.archived_at = utcnow()
        archived_now = True
    elif contract.status != ContractStatus.TERMINATED and (
        before_status == ContractStatus.TERMINATED or contract.archived_at is not None
    ):
        contract.archived_at = None
        contract.previous_status = None
        restored_now = True

    session.add(contract)
    _append_activity(
        session,
        contract_id=contract.id,
        actor_membership_id=context.membership.id,
        event_type=(
            "contract_archived"
            if archived_now
            else ("contract_restored" if restored_now else "contract_updated")
        ),
        title=(
            "Contract archived"
            if archived_now
            else ("Contract restored" if restored_now else "Contract updated")
        ),
        detail=(
            "Marked as terminated and automatically moved to Archived contracts."
            if archived_now
            else (
                f"Restored to active contracts with status {contract.status}."
                if restored_now
                else f"Status is now {contract.status}."
            )
        ),
    )
    record_from_context(
        session,
        context,
        action="contract.updated",
        target_type="contract",
        target_id=contract.id,
        metadata={
            "contract_code": contract.contract_code,
            "status": contract.status,
            "fields": sorted(original_update_keys),
            "archived": contract.archived_at is not None,
        },
    )
    if archived_now:
        record_from_context(
            session,
            context,
            action="contract.archived",
            target_type="contract",
            target_id=contract.id,
            metadata={
                "contract_code": contract.contract_code,
                "previous_status": contract.previous_status,
                "status": contract.status,
            },
        )
    elif restored_now:
        record_from_context(
            session,
            context,
            action="contract.restored",
            target_type="contract",
            target_id=contract.id,
            metadata={
                "contract_code": contract.contract_code,
                "status": contract.status,
            },
        )
    metadata_after = _contract_metadata_snapshot(contract)
    if metadata_after != metadata_before:
        record_from_context(
            session,
            context,
            action="contract.metadata.updated",
            target_type="contract",
            target_id=contract.id,
            metadata={"before": metadata_before, "after": metadata_after},
        )
    session.commit()
    session.refresh(contract)
    return _contract_record(
        contract,
        linked_matter_visible=_contract_linked_matter_visible(
            session, context=context, matter_id=contract.linked_matter_id
        ),
    )


def restore_contract(
    session: Session,
    *,
    context: SessionContext,
    contract_id: str,
    payload: ContractRestoreRequest,
) -> ContractRecord:
    """Restore a terminated/archived contract back to active contracts without data loss."""
    contract = _get_locked_contract(session, context=context, contract_id=contract_id)
    _assert_contract_version(contract, payload.expected_updated_at)
    if contract.archived_at is None and contract.status != ContractStatus.TERMINATED:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Contract is already active.",
        )
    fallback_status = (
        contract.previous_status
        if contract.previous_status and contract.previous_status != ContractStatus.TERMINATED
        else ContractStatus.DRAFT
    )
    next_status = payload.target_status or fallback_status
    contract.status = next_status
    contract.archived_at = None
    contract.previous_status = None
    session.add(contract)
    _append_activity(
        session,
        contract_id=contract.id,
        actor_membership_id=context.membership.id,
        event_type="contract_restored",
        title="Contract restored",
        detail=f"Restored from Archived contracts to status {next_status}.",
    )
    record_from_context(
        session,
        context,
        action="contract.restored",
        target_type="contract",
        target_id=contract.id,
        metadata={
            "contract_code": contract.contract_code,
            "status": next_status,
        },
    )
    session.commit()
    session.refresh(contract)
    return _contract_record(
        contract,
        linked_matter_visible=_contract_linked_matter_visible(
            session, context=context, matter_id=contract.linked_matter_id
        ),
    )


def get_contract_workspace(
    session: Session,
    *,
    context: SessionContext,
    contract_id: str,
) -> ContractWorkspaceResponse:
    contract = _get_contract_model(session, context=context, contract_id=contract_id)
    memberships = list(
        session.scalars(
            select(CompanyMembership)
            .options(joinedload(CompanyMembership.user))
            .where(CompanyMembership.company_id == context.company.id)
            .order_by(CompanyMembership.created_at.asc())
        )
    )
    available_owners = [
        _membership_summary(membership)
        for membership in memberships
        if membership.is_active and membership.user.is_active
    ]
    linked_matter_visible = (
        contract.linked_matter is not None
        and can_access(session, context=context, matter=contract.linked_matter)
    )
    return ContractWorkspaceResponse(
        contract=_contract_record(
            contract,
            linked_matter_visible=(
                contract.linked_matter_id is None or linked_matter_visible
            ),
        ),
        linked_matter=(
            _linked_matter_record(contract.linked_matter)
            if linked_matter_visible and contract.linked_matter is not None
            else None
        ),
        owner=_membership_summary(contract.owner_membership) if contract.owner_membership else None,
        available_owners=available_owners,
        attachments=_attachment_record_map(
            session, contract.attachments, company_id=context.company.id
        ),
        clauses=[_clause_record(clause) for clause in contract.clauses],
        obligations=[
            _obligation_record(obligation, company_id=context.company.id)
            for obligation in _sort_obligations(list(contract.obligations))
        ],
        playbook_rules=[
            _playbook_rule_record(rule)
            for rule in _sort_playbook_rules(list(contract.playbook_rules))
        ],
        playbook_hits=_build_playbook_hits(contract),
        legal_references=[
            _legal_reference_record(reference) for reference in contract.legal_references
        ],
        term_suggestions=[
            _term_suggestion_record(suggestion) for suggestion in contract.term_suggestions
        ],
        activity=[_activity_record(activity) for activity in contract.activity_events],
    )


def update_contract_metadata(
    session: Session,
    *,
    context: SessionContext,
    contract_id: str,
    payload: ContractMetadataUpdateRequest,
) -> ContractRecord:
    contract = _get_locked_contract(session, context=context, contract_id=contract_id)
    _assert_contract_version(contract, payload.expected_updated_at)
    before = _contract_metadata_snapshot(contract)
    updates = payload.model_dump(exclude_unset=True, exclude={"expected_updated_at"})
    _apply_contract_metadata(contract, updates)

    after = _contract_metadata_snapshot(contract)
    if after != before:
        session.add(contract)
        _append_activity(
            session,
            contract_id=contract.id,
            actor_membership_id=context.membership.id,
            event_type="contract_metadata_updated",
            title="Contract metadata updated",
            detail="Updated fields: " + ", ".join(sorted(updates)),
        )
        record_from_context(
            session,
            context,
            action="contract.metadata.updated",
            target_type="contract",
            target_id=contract.id,
            metadata={"before": before, "after": after},
        )
    session.commit()
    session.refresh(contract)
    return _contract_record(
        contract,
        linked_matter_visible=_contract_linked_matter_visible(
            session, context=context, matter_id=contract.linked_matter_id
        ),
    )


def list_contract_legal_references(
    session: Session,
    *,
    context: SessionContext,
    contract_id: str,
) -> list[ContractLegalReferenceRecord]:
    contract = _get_contract_model(session, context=context, contract_id=contract_id)
    rows = list(
        session.scalars(
            select(ContractLegalReference)
            .options(joinedload(ContractLegalReference.evidence_attachment))
            .where(
                ContractLegalReference.company_id == context.company.id,
                ContractLegalReference.contract_id == contract.id,
            )
            .order_by(
                ContractLegalReference.created_at.desc(),
                ContractLegalReference.id.desc(),
            )
        )
    )
    return [_legal_reference_record(row) for row in rows]


def create_contract_legal_reference(
    session: Session,
    *,
    context: SessionContext,
    contract_id: str,
    payload: ContractLegalReferenceCreateRequest,
) -> ContractLegalReferenceRecord:
    contract = _get_contract_model(session, context=context, contract_id=contract_id)
    evidence_attachment_id = _validated_contract_attachment_id(
        session,
        context=context,
        contract_id=contract.id,
        attachment_id=payload.evidence_attachment_id,
    )
    reference_status = payload.status
    if payload.source == ContractLegalReferenceSource.AI_SUGGESTED:
        reference_status = ContractReviewStatus.SUGGESTED
    elif reference_status is None:
        reference_status = (
            ContractReviewStatus.SUGGESTED
            if payload.source == ContractLegalReferenceSource.AI_SUGGESTED
            else ContractReviewStatus.ACCEPTED
        )
    reviewed_by_membership_id = (
        context.membership.id if reference_status != ContractReviewStatus.SUGGESTED else None
    )
    reviewed_at = utcnow() if reviewed_by_membership_id else None
    reference = ContractLegalReference(
        company_id=context.company.id,
        contract_id=contract.id,
        act_name=payload.act_name.strip(),
        section_label=payload.section_label.strip() if payload.section_label else None,
        clause_label=payload.clause_label.strip() if payload.clause_label else None,
        authority_id=payload.authority_id,
        statute_id=payload.statute_id,
        source=payload.source,
        confidence=payload.confidence,
        evidence_attachment_id=evidence_attachment_id,
        evidence_quote=payload.evidence_quote.strip() if payload.evidence_quote else None,
        status=reference_status,
        created_by_membership_id=context.membership.id,
        reviewed_by_membership_id=reviewed_by_membership_id,
        reviewed_at=reviewed_at,
    )
    session.add(reference)
    session.flush()
    snapshot = _legal_reference_snapshot(reference)
    _append_activity(
        session,
        contract_id=contract.id,
        actor_membership_id=context.membership.id,
        event_type="contract_legal_reference_added",
        title="Legal reference recorded",
        detail=f"{reference.act_name} {reference.section_label or ''}".strip(),
    )
    record_from_context(
        session,
        context,
        action="contract.legal_reference.created",
        target_type="contract_legal_reference",
        target_id=reference.id,
        metadata=snapshot,
    )
    session.commit()
    refreshed = _get_contract_legal_reference_model(
        session,
        context=context,
        contract_id=contract.id,
        reference_id=reference.id,
    )
    return _legal_reference_record(refreshed)


def update_contract_legal_reference(
    session: Session,
    *,
    context: SessionContext,
    contract_id: str,
    reference_id: str,
    payload: ContractLegalReferenceUpdateRequest,
) -> ContractLegalReferenceRecord:
    _get_contract_model(session, context=context, contract_id=contract_id)
    reference = _get_contract_legal_reference_model(
        session,
        context=context,
        contract_id=contract_id,
        reference_id=reference_id,
    )
    before = _legal_reference_snapshot(reference)
    updates = payload.model_dump(exclude_unset=True)
    if "evidence_attachment_id" in updates:
        updates["evidence_attachment_id"] = _validated_contract_attachment_id(
            session,
            context=context,
            contract_id=contract_id,
            attachment_id=updates["evidence_attachment_id"],
        )
    for field_name, value in updates.items():
        if isinstance(value, str):
            value = value.strip() or None
        setattr(reference, field_name, value)
    if "status" in updates:
        reference.reviewed_by_membership_id = context.membership.id
        reference.reviewed_at = utcnow()
    _ensure_ai_legal_reference_can_be_accepted(reference)
    after = _legal_reference_snapshot(reference)
    if after != before:
        session.add(reference)
        _append_activity(
            session,
            contract_id=contract_id,
            actor_membership_id=context.membership.id,
            event_type="contract_legal_reference_updated",
            title="Legal reference updated",
            detail=reference.act_name,
        )
        record_from_context(
            session,
            context,
            action="contract.legal_reference.updated",
            target_type="contract_legal_reference",
            target_id=reference.id,
            metadata={"before": before, "after": after},
        )
    session.commit()
    refreshed = _get_contract_legal_reference_model(
        session,
        context=context,
        contract_id=contract_id,
        reference_id=reference.id,
    )
    return _legal_reference_record(refreshed)


def create_contract_term_suggestion(
    session: Session,
    *,
    context: SessionContext,
    contract_id: str,
    payload: ContractTermSuggestionCreateRequest,
) -> ContractTermSuggestionRecord:
    contract = _get_locked_contract(session, context=context, contract_id=contract_id)
    source_attachment_id = _validated_contract_attachment_id(
        session,
        context=context,
        contract_id=contract.id,
        attachment_id=payload.source_attachment_id,
    )
    suggestion = ContractTermSuggestion(
        company_id=context.company.id,
        contract_id=contract.id,
        source_attachment_id=source_attachment_id,
        suggested_effective_on=payload.suggested_effective_on,
        suggested_expires_on=payload.suggested_expires_on,
        suggested_renewal_on=payload.suggested_renewal_on,
        suggested_duration_months=payload.suggested_duration_months,
        evidence_json=payload.evidence_json,
        status=ContractReviewStatus.SUGGESTED,
        created_by_membership_id=context.membership.id,
    )
    session.add(suggestion)
    session.flush()
    _append_activity(
        session,
        contract_id=contract.id,
        actor_membership_id=context.membership.id,
        event_type="contract_term_suggestion_added",
        title="Contract term suggestion recorded",
        detail="Suggested terms are pending human review.",
    )
    record_from_context(
        session,
        context,
        action="contract.term_suggestion.created",
        target_type="contract_term_suggestion",
        target_id=suggestion.id,
        metadata=_term_suggestion_snapshot(suggestion),
    )
    session.commit()
    refreshed = _get_contract_term_suggestion_model(
        session,
        context=context,
        contract_id=contract.id,
        suggestion_id=suggestion.id,
    )
    return _term_suggestion_record(refreshed)


def update_contract_term_suggestion(
    session: Session,
    *,
    context: SessionContext,
    contract_id: str,
    suggestion_id: str,
    payload: ContractTermSuggestionUpdateRequest,
) -> ContractTermSuggestionRecord:
    contract = _get_locked_contract(session, context=context, contract_id=contract_id)
    suggestion = _get_contract_term_suggestion_model(
        session, context=context, contract_id=contract.id, suggestion_id=suggestion_id,
    )
    if suggestion.status != ContractReviewStatus.SUGGESTED:
        raise HTTPException(
            status_code=409,
            detail="Contract term suggestions cannot change after review.",
        )
    if _contract_timestamp_utc(payload.expected_updated_at) != _contract_timestamp_utc(
        suggestion.updated_at
    ):
        raise HTTPException(
            status_code=409,
            detail="This suggestion has changed. Reload it before saving.",
        )

    before = _term_suggestion_snapshot(suggestion)
    requested = payload.model_dump(exclude_unset=True, exclude={"expected_updated_at"})
    if "source_attachment_id" in requested:
        requested["source_attachment_id"] = _validated_contract_attachment_id(
            session,
            context=context,
            contract_id=contract.id,
            attachment_id=requested["source_attachment_id"],
        )
    if "evidence_json" in requested and requested["evidence_json"] is None:
        requested["evidence_json"] = {}
    fields = (
        "suggested_effective_on",
        "suggested_expires_on",
        "suggested_renewal_on",
        "suggested_duration_months",
        "source_attachment_id",
        "evidence_json",
    )
    merged = {field: requested.get(field, before[field]) for field in fields}
    if not any(
        merged[field] is not None
        for field in ("suggested_effective_on", "suggested_expires_on", "suggested_renewal_on")
    ):
        raise HTTPException(
            status_code=422,
            detail="Enter at least one suggested date (effective, expiry, or renewal).",
        )
    effective_on = merged["suggested_effective_on"]
    expires_on = merged["suggested_expires_on"]
    renewal_on = merged["suggested_renewal_on"]
    if effective_on and expires_on and expires_on < effective_on:
        raise HTTPException(
            status_code=422,
            detail="Suggested expiry date cannot be before the suggested effective date.",
        )
    if effective_on and renewal_on and renewal_on < effective_on:
        raise HTTPException(
            status_code=422,
            detail="Suggested renewal date cannot be before the suggested effective date.",
        )
    changes = {field: value for field, value in merged.items() if value != before[field]}
    if not changes:
        return _term_suggestion_record(suggestion)

    for field, value in changes.items():
        setattr(suggestion, field, value)
    # Accepted terms are fenced against the contract version. Advance it even
    # though the date fields on the contract itself are still untouched.
    contract.updated_at = utcnow()
    _append_activity(
        session, contract_id=contract.id, actor_membership_id=context.membership.id,
        event_type="contract_term_suggestion_updated", title="Contract term suggestion updated",
        detail="Suggested terms are pending human review.",
    )
    record_from_context(
        session, context, action="contract.term_suggestion.updated",
        target_type="contract_term_suggestion", target_id=suggestion.id,
        metadata={
            "source_attachment_id": suggestion.source_attachment_id,
            "before": {field: before[field] for field in changes},
            "after": changes,
        },
    )
    session.commit()
    return _term_suggestion_record(_get_contract_term_suggestion_model(
        session, context=context, contract_id=contract.id, suggestion_id=suggestion_id,
    ))


def review_contract_term_suggestion(
    session: Session,
    *,
    context: SessionContext,
    contract_id: str,
    suggestion_id: str,
    accepted: bool,
    expected_updated_at: datetime | None = None,
) -> ContractTermSuggestionRecord:
    contract = _get_locked_contract(session, context=context, contract_id=contract_id)
    suggestion = _get_contract_term_suggestion_model(
        session,
        context=context,
        contract_id=contract.id,
        suggestion_id=suggestion_id,
    )
    desired_status = (
        ContractReviewStatus.ACCEPTED if accepted else ContractReviewStatus.REJECTED
    )
    if suggestion.status in {
        ContractReviewStatus.ACCEPTED,
        ContractReviewStatus.REJECTED,
    }:
        if suggestion.status == desired_status:
            return _term_suggestion_record(suggestion)
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Contract term suggestions cannot change after review.",
        )
    if accepted and expected_updated_at is None:
        raise HTTPException(
            status_code=422,
            detail="The observed contract version is required before accepting terms.",
        )
    _assert_contract_version(contract, expected_updated_at)
    if accepted:
        _ensure_term_suggestion_can_be_accepted(suggestion)
    before_suggestion = _term_suggestion_snapshot(suggestion)
    before_terms = _canonical_term_snapshot(contract)
    if accepted:
        _apply_contract_metadata(contract, _term_suggestion_canonical_updates(suggestion))
    suggestion.status = desired_status
    suggestion.reviewed_by_membership_id = context.membership.id
    suggestion.reviewed_at = utcnow()
    after_suggestion = _term_suggestion_snapshot(suggestion)
    after_terms = _canonical_term_snapshot(contract)
    session.add(suggestion)
    session.add(contract)
    _append_activity(
        session,
        contract_id=contract.id,
        actor_membership_id=context.membership.id,
        event_type=(
            "contract_term_suggestion_accepted"
            if accepted
            else "contract_term_suggestion_rejected"
        ),
        title=(
            "Contract term suggestion accepted"
            if accepted
            else "Contract term suggestion rejected"
        ),
        detail="Canonical term dates updated." if accepted else "No canonical dates changed.",
    )
    record_from_context(
        session,
        context,
        action=(
            "contract.term_suggestion.accepted"
            if accepted
            else "contract.term_suggestion.rejected"
        ),
        target_type="contract_term_suggestion",
        target_id=suggestion.id,
        metadata={
            "before": before_suggestion,
            "after": after_suggestion,
            "contract_terms_before": before_terms,
            "contract_terms_after": after_terms,
        },
    )
    if accepted and after_terms != before_terms:
        record_from_context(
            session,
            context,
            action="contract.metadata.updated",
            target_type="contract",
            target_id=contract.id,
            metadata={"before": before_terms, "after": after_terms},
        )
    session.commit()
    refreshed = _get_contract_term_suggestion_model(
        session,
        context=context,
        contract_id=contract.id,
        suggestion_id=suggestion.id,
    )
    return _term_suggestion_record(refreshed)


def update_contract_attachment_metadata(
    session: Session,
    *,
    context: SessionContext,
    contract_id: str,
    attachment_id: str,
    payload: ContractAttachmentMetadataUpdateRequest,
) -> ContractAttachmentRecord:
    _get_contract_model(session, context=context, contract_id=contract_id)
    attachment = _get_contract_attachment_model(
        session,
        context=context,
        contract_id=contract_id,
        attachment_id=attachment_id,
    )
    before = _attachment_metadata_snapshot(attachment)
    updates = payload.model_dump(exclude_unset=True)
    if "parent_attachment_id" in updates:
        parent_attachment_id = _validated_contract_attachment_id(
            session,
            context=context,
            contract_id=contract_id,
            attachment_id=updates["parent_attachment_id"],
            not_found_detail="Parent contract attachment was not found in this workspace.",
        )
        if parent_attachment_id == attachment.id:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="A contract attachment cannot be its own parent.",
            )
        _ensure_attachment_parent_does_not_cycle(
            session,
            context=context,
            contract_id=contract_id,
            attachment_id=attachment.id,
            parent_attachment_id=parent_attachment_id,
        )
        updates["parent_attachment_id"] = parent_attachment_id
    for field_name, value in updates.items():
        if isinstance(value, str):
            value = value.strip() or None
        setattr(attachment, field_name, value)
    after = _attachment_metadata_snapshot(attachment)
    if after != before:
        session.add(attachment)
        _append_activity(
            session,
            contract_id=contract_id,
            actor_membership_id=context.membership.id,
            event_type="contract_attachment_metadata_updated",
            title="Contract attachment metadata updated",
            detail=attachment.original_filename,
        )
        record_from_context(
            session,
            context,
            action="contract_attachment.metadata.updated",
            target_type="contract_attachment",
            target_id=attachment.id,
            metadata={"before": before, "after": after},
        )
    session.commit()
    refreshed = _get_contract_attachment_model(
        session,
        context=context,
        contract_id=contract_id,
        attachment_id=attachment.id,
    )
    latest_jobs = load_latest_processing_jobs(
        session,
        company_id=context.company.id,
        target_type=DocumentProcessingTargetType.CONTRACT_ATTACHMENT,
        attachment_ids=[refreshed.id],
    )
    return _attachment_record_with_job(refreshed, latest_job=latest_jobs.get(refreshed.id))


def create_contract_clause(
    session: Session,
    *,
    context: SessionContext,
    contract_id: str,
    payload: ContractClauseCreateRequest,
) -> ContractClauseRecord:
    contract = _get_contract_model(session, context=context, contract_id=contract_id)
    clause = ContractClause(
        contract_id=contract.id,
        created_by_membership_id=context.membership.id,
        title=payload.title.strip(),
        clause_type=payload.clause_type.strip(),
        clause_text=payload.clause_text.strip(),
        risk_level=payload.risk_level,
        notes=payload.notes.strip() if payload.notes else None,
    )
    session.add(clause)
    session.flush()
    _append_activity(
        session,
        contract_id=contract.id,
        actor_membership_id=context.membership.id,
        event_type="contract_clause_added",
        title="Contract clause added",
        detail=f"{clause.clause_type} clause '{clause.title}' recorded.",
    )
    session.commit()
    refreshed_clause = session.scalar(
        select(ContractClause)
        .options(
            joinedload(ContractClause.created_by_membership).joinedload(CompanyMembership.user)
        )
        .where(ContractClause.id == clause.id)
    )
    assert refreshed_clause is not None
    return _clause_record(refreshed_clause)


def create_contract_obligation(
    session: Session,
    *,
    context: SessionContext,
    contract_id: str,
    payload: ContractObligationCreateRequest,
) -> ContractObligationRecord:
    contract = _get_contract_model(session, context=context, contract_id=contract_id)
    owner_membership_id = None
    if payload.owner_membership_id:
        owner_membership_id = _get_company_membership(
            session,
            company_id=context.company.id,
            membership_id=payload.owner_membership_id,
            not_found_detail="Contract obligation owner was not found in the current company.",
        ).id

    completed_at = None
    if payload.status == "completed":
        from caseops_api.db.models import utcnow

        completed_at = utcnow()

    obligation = ContractObligation(
        contract_id=contract.id,
        owner_membership_id=owner_membership_id,
        title=payload.title.strip(),
        description=payload.description.strip() if payload.description else None,
        due_on=payload.due_on,
        status=payload.status,
        priority=payload.priority,
        completed_at=completed_at,
    )
    session.add(obligation)
    session.flush()
    _append_activity(
        session,
        contract_id=contract.id,
        actor_membership_id=context.membership.id,
        event_type="contract_obligation_added",
        title="Contract obligation added",
        detail=f"{obligation.title} created with status {obligation.status}.",
    )
    session.commit()
    refreshed_obligation = session.scalar(
        select(ContractObligation)
        .options(
            joinedload(ContractObligation.owner_membership.and_(
                CompanyMembership.company_id == context.company.id,
            )).joinedload(CompanyMembership.user)
        )
        .where(ContractObligation.id == obligation.id)
    )
    assert refreshed_obligation is not None
    return _obligation_record(refreshed_obligation, company_id=context.company.id)


def update_contract_obligation(
    session: Session,
    *,
    context: SessionContext,
    contract_id: str,
    obligation_id: str,
    payload: ContractObligationUpdateRequest,
) -> ContractObligationRecord:
    raw_updates = payload.model_dump(exclude_unset=True)
    contract = _get_locked_contract(
        session,
        context=context,
        contract_id=contract_id,
        owner_membership_id=raw_updates.get("owner_membership_id"),
    )
    obligation = session.scalar(
        select(ContractObligation)
        .where(
            ContractObligation.id == obligation_id,
            ContractObligation.contract_id == contract.id,
        )
        .with_for_update(of=ContractObligation)
    )
    if obligation is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Contract obligation not found.",
        )

    before = {
        "owner_membership_id": obligation.owner_membership_id,
        "title": obligation.title,
        "description": obligation.description,
        "due_on": obligation.due_on,
        "status": obligation.status,
        "priority": obligation.priority,
    }
    if "owner_membership_id" in raw_updates:
        owner_id = raw_updates["owner_membership_id"]
        if owner_id:
            obligation.owner_membership_id = _get_company_membership(
                session,
                company_id=context.company.id,
                membership_id=owner_id,
                not_found_detail="Contract obligation owner was not found in the current company.",
            ).id
        else:
            obligation.owner_membership_id = None
    if "title" in raw_updates:
        obligation.title = str(raw_updates["title"]).strip()
    if "description" in raw_updates:
        description = raw_updates["description"]
        obligation.description = description.strip() if isinstance(description, str) else None
    if "due_on" in raw_updates:
        obligation.due_on = raw_updates["due_on"]
    if "priority" in raw_updates:
        obligation.priority = raw_updates["priority"]
    if "status" in raw_updates:
        next_status = raw_updates["status"]
        obligation.status = next_status
        if next_status == "completed":
            if obligation.completed_at is None:
                obligation.completed_at = utcnow()
        else:
            obligation.completed_at = None

    after = {
        "owner_membership_id": obligation.owner_membership_id,
        "title": obligation.title,
        "description": obligation.description,
        "due_on": obligation.due_on,
        "status": obligation.status,
        "priority": obligation.priority,
    }
    changed_fields = sorted(key for key in before if before[key] != after[key])
    if changed_fields:
        session.add(obligation)
        _append_activity(
            session,
            contract_id=contract.id,
            actor_membership_id=context.membership.id,
            event_type="contract_obligation_updated",
            title="Contract obligation updated",
            detail=(
                f"{obligation.title} updated (status: {obligation.status}, "
                f"priority: {obligation.priority})."
            ),
        )
        record_from_context(
            session,
            context,
            action="contract.obligation.updated",
            target_type="contract_obligation",
            target_id=obligation.id,
            metadata={
                "contract_id": contract.id,
                "changed_fields": changed_fields,
                "status": obligation.status,
                "priority": obligation.priority,
            },
        )
        session.commit()
    else:
        session.commit()

    refreshed_obligation = session.scalar(
        select(ContractObligation)
        .options(
            joinedload(
                ContractObligation.owner_membership.and_(
                    CompanyMembership.company_id == context.company.id,
                )
            ).joinedload(CompanyMembership.user)
        )
        .where(ContractObligation.id == obligation.id)
    )
    assert refreshed_obligation is not None
    return _obligation_record(refreshed_obligation, company_id=context.company.id)


def create_contract_playbook_rule(
    session: Session,
    *,
    context: SessionContext,
    contract_id: str,
    payload: ContractPlaybookRuleCreateRequest,
) -> ContractPlaybookRuleRecord:
    contract = _get_contract_model(session, context=context, contract_id=contract_id)
    rule = ContractPlaybookRule(
        contract_id=contract.id,
        created_by_membership_id=context.membership.id,
        rule_name=payload.rule_name.strip(),
        clause_type=payload.clause_type.strip(),
        expected_position=payload.expected_position.strip(),
        severity=payload.severity,
        keyword_pattern=payload.keyword_pattern.strip() if payload.keyword_pattern else None,
        fallback_text=payload.fallback_text.strip() if payload.fallback_text else None,
    )
    session.add(rule)
    session.flush()
    _append_activity(
        session,
        contract_id=contract.id,
        actor_membership_id=context.membership.id,
        event_type="contract_playbook_rule_added",
        title="Playbook rule added",
        detail=f"{rule.rule_name} now checks clause type {rule.clause_type}.",
    )
    session.commit()
    refreshed_rule = session.scalar(
        select(ContractPlaybookRule)
        .options(
            joinedload(ContractPlaybookRule.created_by_membership).joinedload(
                CompanyMembership.user
            )
        )
        .where(ContractPlaybookRule.id == rule.id)
    )
    assert refreshed_rule is not None
    return _playbook_rule_record(refreshed_rule)


def create_contract_attachment(
    session: Session,
    *,
    context: SessionContext,
    contract_id: str,
    filename: str,
    content_type: str | None,
    stream: BinaryIO,
    attachment_role: str | None = None,
    parent_attachment_id: str | None = None,
    document_date: date | None = None,
    notes: str | None = None,
) -> tuple[ContractAttachmentRecord, str]:
    require_read_only_upload_session(
        session,
        detail="Contract attachment upload requires a read-only session before its I/O boundary.",
    )
    company_id = context.company.id
    actor_id = context.membership.id
    user_id = context.user.id
    token_issued_at = context.token_issued_at

    contract_exists = session.scalar(
        select(Contract.id).where(
            Contract.id == contract_id,
            Contract.company_id == company_id,
        )
    )
    if contract_exists is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Contract not found.")

    # §6.3: reject uploads that lie about themselves before disk write.
    from caseops_api.services.file_security import verify_upload

    verify_upload(filename=filename, content_type=content_type, stream=stream)
    normalized_role = attachment_role.strip() if isinstance(attachment_role, str) else None
    if normalized_role == "":
        normalized_role = None
    if normalized_role and normalized_role not in {role.value for role in ContractAttachmentRole}:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Unsupported contract attachment role.",
        )
    validated_parent_attachment_id = _validated_contract_attachment_id(
        session,
        context=context,
        contract_id=contract_exists,
        attachment_id=parent_attachment_id,
        not_found_detail="Parent contract attachment was not found in this workspace.",
    )
    attachment_id = str(uuid4())
    attachment = ContractAttachment(
        id=attachment_id,
        contract_id=contract_exists,
        uploaded_by_membership_id=actor_id,
        original_filename=sanitize_filename(filename),
        storage_key="pending",
        content_type=content_type,
        size_bytes=0,
        sha256_hex="0" * 64,
        attachment_role=normalized_role,
        parent_attachment_id=validated_parent_attachment_id,
        document_date=document_date,
        notes=notes.strip() if notes else None,
    )
    # Keep the attachment transient until Phase 2 admission: release the
    # read-only DB transaction before ClamAV scanning and GCS object upload.
    session.rollback()
    stored_key: str | None = None
    commit_attempted = False

    def discard_unpublished_object() -> None:
        if stored_key is not None:
            try:
                delete_stored_document(stored_key)
            except Exception:  # noqa: BLE001
                logger.exception(
                    "Could not remove unpublished contract attachment %s",
                    attachment_id,
                )

    try:
        from caseops_api.services.virus_scan import reject_if_infected

        stored = persist_contract_attachment(
            company_id=company_id,
            contract_id=contract_exists,
            attachment_id=attachment_id,
            filename=filename,
            stream=stream,
            validate_temp_file=lambda path: reject_if_infected(
                path,
                filename=filename,
            ),
        )
        stored_key = stored.storage_key

        # Phase 2: re-lock actor and contract in a fresh short write transaction
        # and verify authorization and target rows before persisting.
        actors = lock_company_memberships_for_assignment(
            session,
            company_id=company_id,
            membership_ids=(actor_id,),
            no_key_update=True,
        )
        actor = actors.get(actor_id)
        if actor is None or actor.user_id != user_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Contract access is no longer available.",
            )
        require_locked_membership_capability(session, actor, "documents:upload")
        current = get_session_context(session, actor_id, token_issued_at=token_issued_at)
        if current.company.id != company_id or current.user.id != user_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Contract access is no longer available.",
            )
        context.company, context.membership, context.user = (
            current.company,
            current.membership,
            current.user,
        )
        contract = session.scalar(
            select(Contract)
            .where(Contract.id == contract_exists, Contract.company_id == company_id)
            .options(raiseload("*"))
            .with_for_update(of=Contract, key_share=True)
            .execution_options(populate_existing=True)
        )
        if contract is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Contract not found.",
            )
        attachment.parent_attachment_id = _validated_contract_attachment_id(
            session,
            context=context,
            contract_id=contract.id,
            attachment_id=parent_attachment_id,
            not_found_detail="Parent contract attachment was not found in this workspace.",
        )
        attachment.storage_key = stored.storage_key
        attachment.size_bytes = stored.size_bytes
        attachment.sha256_hex = stored.sha256_hex
        session.add(attachment)
        session.flush()
        job = enqueue_processing_job(
            session,
            company_id=company_id,
            requested_by_membership_id=actor_id,
            target_type=DocumentProcessingTargetType.CONTRACT_ATTACHMENT,
            attachment_id=attachment.id,
            action=DocumentProcessingAction.INITIAL_INDEX,
        )
        job_id = job.id
        _append_activity(
            session,
            contract_id=contract.id,
            actor_membership_id=actor_id,
            event_type="contract_attachment_added",
            title="Contract document uploaded",
            detail=(
                f"{attachment.original_filename} uploaded to the contract workspace "
                "and queued for processing."
            ),
        )
        if _attachment_metadata_snapshot(attachment) != {
            "attachment_role": None,
            "parent_attachment_id": None,
            "document_date": None,
            "notes": None,
        }:
            record_from_context(
                session,
                context,
                action="contract_attachment.metadata.updated",
                target_type="contract_attachment",
                target_id=attachment.id,
                metadata={"after": _attachment_metadata_snapshot(attachment)},
            )
        commit_attempted = True
        session.commit()
    except Exception:
        session.rollback()
        if not commit_attempted:
            discard_unpublished_object()
        else:
            logger.warning(
                "Contract attachment upload commit outcome is uncertain: %s",
                attachment_id,
            )
        raise

    refreshed_attachment = session.scalar(
        select(ContractAttachment)
        .options(
            joinedload(ContractAttachment.uploaded_by_membership).joinedload(
                CompanyMembership.user
            )
        )
        .where(ContractAttachment.id == attachment_id)
    )
    assert refreshed_attachment is not None
    latest_jobs = load_latest_processing_jobs(
        session,
        company_id=company_id,
        target_type=DocumentProcessingTargetType.CONTRACT_ATTACHMENT,
        attachment_ids=[refreshed_attachment.id],
    )
    return (
        _attachment_record_with_job(
            refreshed_attachment,
            latest_job=latest_jobs.get(refreshed_attachment.id),
        ),
        job_id,
    )


def replace_contract_attachment(
    session: Session,
    *,
    context: SessionContext,
    contract_id: str,
    attachment_id: str,
    filename: str,
    content_type: str | None,
    stream: BinaryIO,
) -> tuple[ContractAttachmentRecord, str]:
    require_read_only_upload_session(
        session,
        detail=(
            "Contract attachment replacement requires a read-only session "
            "before its I/O boundary."
        ),
    )
    company_id = context.company.id
    actor_id = context.membership.id
    user_id = context.user.id
    token_issued_at = context.token_issued_at

    existing_pair = session.execute(
        select(Contract.id, ContractAttachment.id)
        .join(ContractAttachment, ContractAttachment.contract_id == Contract.id)
        .where(
            Contract.id == contract_id,
            Contract.company_id == company_id,
            ContractAttachment.id == attachment_id,
        )
    ).one_or_none()
    if existing_pair is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Contract attachment not found.",
        )

    from caseops_api.services.file_security import verify_upload

    verify_upload(filename=filename, content_type=content_type, stream=stream)
    sanitized_name = sanitize_filename(filename)

    # Release the read-only transaction before ClamAV scanning and object storage I/O.
    session.rollback()
    stored_key: str | None = None
    previous_storage_key: str | None = None
    commit_attempted = False

    def discard_unpublished_object() -> None:
        if stored_key is not None:
            try:
                delete_stored_document(stored_key)
            except Exception:  # noqa: BLE001
                logger.exception(
                    "Could not remove unpublished replacement contract attachment",
                )

    try:
        from caseops_api.services.virus_scan import reject_if_infected

        # Allocate a fresh unique storage object identifier so the previous blob
        # stays completely intact until the replacement transaction commits.
        storage_object_id = f"{attachment_id}-{uuid4().hex[:12]}"
        stored = persist_contract_attachment(
            company_id=company_id,
            contract_id=contract_id,
            attachment_id=storage_object_id,
            filename=filename,
            stream=stream,
            validate_temp_file=lambda path: reject_if_infected(
                path,
                filename=filename,
            ),
        )
        stored_key = stored.storage_key

        # Phase 2: re-lock actor, contract, and attachment in a fresh write transaction.
        actors = lock_company_memberships_for_assignment(
            session,
            company_id=company_id,
            membership_ids=(actor_id,),
            no_key_update=True,
        )
        actor = actors.get(actor_id)
        if actor is None or actor.user_id != user_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Contract access is no longer available.",
            )
        require_locked_membership_capability(session, actor, "documents:upload")
        current = get_session_context(session, actor_id, token_issued_at=token_issued_at)
        if current.company.id != company_id or current.user.id != user_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Contract access is no longer available.",
            )
        context.company, context.membership, context.user = (
            current.company,
            current.membership,
            current.user,
        )
        contract = session.scalar(
            select(Contract)
            .where(Contract.id == contract_id, Contract.company_id == company_id)
            .options(raiseload("*"))
            .with_for_update(of=Contract, key_share=True)
            .execution_options(populate_existing=True)
        )
        if contract is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Contract not found.",
            )
        attachment = session.scalar(
            select(ContractAttachment)
            .where(
                ContractAttachment.id == attachment_id,
                ContractAttachment.contract_id == contract.id,
            )
            .options(raiseload("*"))
            .with_for_update(of=ContractAttachment)
            .execution_options(populate_existing=True)
        )
        if attachment is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Contract attachment not found.",
            )

        previous_storage_key = attachment.storage_key
        previous_filename = attachment.original_filename
        previous_sha256 = attachment.sha256_hex

        # Preserve id, attachment_role, parent_attachment_id, document_date, notes.
        attachment.uploaded_by_membership_id = actor_id
        attachment.original_filename = sanitized_name
        attachment.storage_key = stored.storage_key
        attachment.content_type = content_type
        attachment.size_bytes = stored.size_bytes
        attachment.sha256_hex = stored.sha256_hex
        attachment.processing_status = DocumentProcessingStatus.PENDING
        attachment.extracted_char_count = 0
        attachment.extraction_error = None
        attachment.extracted_text = None
        attachment.processed_at = None

        session.execute(
            delete(ContractAttachmentChunk).where(
                ContractAttachmentChunk.attachment_id == attachment.id
            )
        )
        session.add(attachment)
        session.flush()

        job = enqueue_processing_job(
            session,
            company_id=company_id,
            requested_by_membership_id=actor_id,
            target_type=DocumentProcessingTargetType.CONTRACT_ATTACHMENT,
            attachment_id=attachment.id,
            action=DocumentProcessingAction.REINDEX,
        )
        job_id = job.id
        _append_activity(
            session,
            contract_id=contract.id,
            actor_membership_id=actor_id,
            event_type="contract_attachment_replaced",
            title="Contract document replaced",
            detail=(
                f"{attachment.original_filename} replaced {previous_filename} "
                "and queued for processing."
            ),
        )
        record_from_context(
            session,
            context,
            action="contract_attachment.replaced",
            target_type="contract_attachment",
            target_id=attachment.id,
            metadata={
                "contract_id": contract.id,
                "previous_sha256_hex": previous_sha256,
                "new_sha256_hex": attachment.sha256_hex,
                "size_bytes": attachment.size_bytes,
                "content_type": attachment.content_type,
                "attachment_role": attachment.attachment_role,
            },
        )
        commit_attempted = True
        session.commit()
    except Exception:
        session.rollback()
        if not commit_attempted:
            discard_unpublished_object()
        else:
            logger.warning(
                "Contract attachment replacement commit outcome is uncertain",
            )
        raise

    if previous_storage_key and previous_storage_key != stored_key:
        try:
            delete_stored_document(previous_storage_key)
        except Exception:  # noqa: BLE001
            logger.exception(
                "Could not remove superseded contract attachment blob",
            )

    refreshed_attachment = session.scalar(
        select(ContractAttachment)
        .options(
            joinedload(ContractAttachment.uploaded_by_membership).joinedload(
                CompanyMembership.user
            )
        )
        .where(ContractAttachment.id == attachment_id)
    )
    assert refreshed_attachment is not None
    latest_jobs = load_latest_processing_jobs(
        session,
        company_id=company_id,
        target_type=DocumentProcessingTargetType.CONTRACT_ATTACHMENT,
        attachment_ids=[refreshed_attachment.id],
    )
    return (
        _attachment_record_with_job(
            refreshed_attachment,
            latest_job=latest_jobs.get(refreshed_attachment.id),
        ),
        job_id,
    )


def request_contract_attachment_processing(
    session: Session,
    *,
    context: SessionContext,
    contract_id: str,
    attachment_id: str,
    action: str,
) -> tuple[ContractAttachmentRecord, str]:
    if context.membership.role not in {MembershipRole.OWNER, MembershipRole.ADMIN}:
        _raise_processing_permission_error()

    attachment = _get_contract_attachment_model(
        session,
        context=context,
        contract_id=contract_id,
        attachment_id=attachment_id,
    )
    job = enqueue_processing_job(
        session,
        company_id=context.company.id,
        requested_by_membership_id=context.membership.id,
        target_type=DocumentProcessingTargetType.CONTRACT_ATTACHMENT,
        attachment_id=attachment.id,
        action=action,
    )
    session.add(attachment)
    _append_activity(
        session,
        contract_id=attachment.contract_id,
        actor_membership_id=context.membership.id,
        event_type=(
            "contract_attachment_retry_requested"
            if action == DocumentProcessingAction.RETRY
            else "contract_attachment_reindex_requested"
        ),
        title=(
            "Contract attachment retry requested"
            if action == DocumentProcessingAction.RETRY
            else "Contract attachment reindex requested"
        ),
        detail=f"{attachment.original_filename} queued for {action.replace('_', ' ')}.",
    )
    session.commit()
    refreshed_attachment = _get_contract_attachment_model(
        session,
        context=context,
        contract_id=contract_id,
        attachment_id=attachment.id,
    )
    latest_jobs = load_latest_processing_jobs(
        session,
        company_id=context.company.id,
        target_type=DocumentProcessingTargetType.CONTRACT_ATTACHMENT,
        attachment_ids=[refreshed_attachment.id],
    )
    return (
        _attachment_record_with_job(
            refreshed_attachment,
            latest_job=latest_jobs.get(refreshed_attachment.id),
        ),
        job.id,
    )


def get_contract_attachment_download(
    session: Session,
    *,
    context: SessionContext,
    contract_id: str,
    attachment_id: str,
) -> tuple[ContractAttachment, str]:
    attachment = session.scalar(
        select(ContractAttachment)
        .options(
            joinedload(ContractAttachment.uploaded_by_membership).joinedload(
                CompanyMembership.user
            )
        )
        .join(Contract, Contract.id == ContractAttachment.contract_id)
        .where(
            ContractAttachment.id == attachment_id,
            ContractAttachment.contract_id == contract_id,
            Contract.company_id == context.company.id,
        )
    )
    if not attachment:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Contract attachment not found.",
        )

    storage_key = attachment.storage_key
    _release_read_only_tx_before_io(session)
    storage_path = resolve_storage_path(storage_key)
    if not storage_path.exists():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Contract attachment file is no longer available.",
        )
    return attachment, str(storage_path)
