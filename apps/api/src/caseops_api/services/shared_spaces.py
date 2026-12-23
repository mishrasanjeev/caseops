"""CaseOps Shared Client Spaces, Cross-Firm GC Panel & Zero-Seat Business Intake (GAP-37).

Enforces strict room-level data isolation and Matter ethical-wall / ACL inheritance:
- Whenever a ``SharedClientSpace`` is linked to a ``matter_id`` (directly or via its
  linked ``Vault.linked_matter_id``), ``effective_matter_access_level`` gates every
  list, detail, item-share, comment, and AI Q&A operation.
- Space-Scoped Grounded Q&A (``ask_shared_space``) reads strictly from items explicitly
  shared into ``SharedClientSpace.shared_items_json`` — never touching internal
  ``MatterNote``, ``MatterStrategyEntry``, unshared attachments, or unshared Vault docs.
- Zero-Seat Business-Unit Intake (``submit_zero_seat_business_intake``) lets domain- or
  token-verified corporate requesters submit structured legal intake requests without
  consuming an internal lawyer ``CompanyMembership`` seat.
"""

from __future__ import annotations

import copy
import hashlib
import hmac
import re
from datetime import UTC, date, datetime
from typing import Any
from uuid import uuid4

from fastapi import HTTPException, status
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    AuditActorType,
    Client,
    Company,
    EnterpriseIamPolicy,
    Matter,
    MatterIntakePriority,
    MatterIntakeRequest,
    MatterIntakeStatus,
    MatterOutsideCounselAssignment,
    OutsideCounsel,
    OutsideCounselSpendRecord,
    SharedClientSpace,
    Vault,
    VaultDocument,
    VaultExtractionCell,
    VaultReviewTable,
)
from caseops_api.schemas.enterprise_spaces_eval import (
    BusinessIntakeCategory,
    GcPanelDashboardResponse,
    GcPanelDeliverableRow,
    GcPanelFirmRow,
    GcPanelSpendSummary,
    SharedClientSpaceCreateRequest,
    SharedClientSpaceDetailResponse,
    SharedClientSpaceListResponse,
    SharedClientSpaceRecord,
    SharedSpaceAskRequest,
    SharedSpaceAskResponse,
    SharedSpaceCitation,
    SharedSpaceCommentCreateRequest,
    SharedSpaceCommentRecord,
    SharedSpaceItemCreateRequest,
    SharedSpaceItemRecord,
    SharedSpaceParticipantRecord,
    ZeroSeatBusinessIntakeRequest,
    ZeroSeatBusinessIntakeResponse,
)
from caseops_api.services.audit import record_audit, record_from_context
from caseops_api.services.matter_access import (
    effective_matter_access_level,
    visible_matters_filter,
)
from caseops_api.services.record_access_policy import visible_clients_filter
from caseops_api.services.session_context import SessionContext
from caseops_api.services.tenant_time import company_today

_SLUG_CLEAN_RE = re.compile(r"[^a-z0-9]+")
_WORD_TOKEN_RE = re.compile(r"[a-z0-9]{2,}")

_QUESTION_STOP_WORDS = frozenset(
    {
        "about",
        "across",
        "after",
        "also",
        "and",
        "any",
        "are",
        "been",
        "between",
        "both",
        "can",
        "could",
        "deal",
        "does",
        "each",
        "for",
        "from",
        "have",
        "into",
        "item",
        "items",
        "list",
        "only",
        "our",
        "please",
        "room",
        "share",
        "shared",
        "show",
        "space",
        "summarize",
        "summary",
        "tell",
        "than",
        "that",
        "the",
        "their",
        "them",
        "there",
        "these",
        "this",
        "those",
        "under",
        "what",
        "when",
        "where",
        "which",
        "who",
        "with",
        "would",
    }
)

_PRACTICE_AREA_BY_CATEGORY: dict[BusinessIntakeCategory, tuple[str, int]] = {
    "contract_review": ("Commercial & Contracts", 36),
    "vendor_onboarding": ("Procurement & Vendor Risk", 48),
    "dispute_notice": ("Litigation & Dispute Resolution", 12),
    "regulatory_query": ("Regulatory & Statutory Compliance", 16),
    "employment": ("Employment & Labour Law", 24),
}

_URGENT_NOTICE_KEYWORDS = (
    "injunction",
    "summons",
    "show cause",
    "sebi",
    "nclt",
    "enforcement directorate",
    "search and seizure",
    "contempt",
    "termination notice",
    "arbitration invocation",
)


def _slugify_space_name(raw: str) -> str:
    lowered = _SLUG_CLEAN_RE.sub("-", raw.strip().lower()).strip("-")
    base = lowered[:72] if lowered else "shared-space"
    return base


def _validate_linear_email(raw_email: str) -> tuple[str, str]:
    """Validate email format in linear time without regex backtracking."""
    email = raw_email.strip().lower()
    if not email or len(email) > 320 or any(ch.isspace() for ch in email):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="A valid corporate email address is required.",
        )
    local, sep, domain = email.partition("@")
    if not sep or not local or not domain or "@" in domain or "." not in domain:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="A valid corporate email address is required.",
        )
    host_head, _, tld = domain.rpartition(".")
    if not host_head or len(tld) < 2 or not tld.isalpha():
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="A valid corporate email address domain is required.",
        )
    return email, domain


def _space_visible_to_context(
    session: Session,
    *,
    context: SessionContext,
    space: SharedClientSpace,
    vault_matter_map: dict[str, str | None] | None = None,
) -> bool:
    if space.matter_id is not None:
        if effective_matter_access_level(session, context, space.matter_id) is None:
            return False
    if space.vault_id is not None:
        if vault_matter_map is not None and space.vault_id in vault_matter_map:
            linked_mid = vault_matter_map[space.vault_id]
        else:
            linked_mid = session.scalar(
                select(Vault.linked_matter_id).where(
                    Vault.id == space.vault_id,
                    Vault.company_id == context.company.id,
                )
            )
        if linked_mid is not None:
            if effective_matter_access_level(session, context, linked_mid) is None:
                return False
    return True


def _load_accessible_space(
    session: Session,
    *,
    context: SessionContext,
    space_id: str,
    require_edit: bool = False,
) -> SharedClientSpace:
    space = session.scalar(
        select(SharedClientSpace).where(
            SharedClientSpace.id == space_id,
            SharedClientSpace.company_id == context.company.id,
        )
    )
    if space is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Shared client space not found.",
        )

    enforced_matter_id = space.matter_id
    if enforced_matter_id is None and space.vault_id is not None:
        enforced_matter_id = session.scalar(
            select(Vault.linked_matter_id).where(
                Vault.id == space.vault_id,
                Vault.company_id == context.company.id,
            )
        )

    if enforced_matter_id is not None:
        level = effective_matter_access_level(session, context, enforced_matter_id)
        if level is None:
            record_from_context(
                session,
                context,
                action="access_denied",
                target_type="shared_client_space",
                target_id=space.id,
                matter_id=enforced_matter_id,
                result="denied",
                metadata={"reason": "linked_matter_visibility_denied"},
                commit=True,
            )
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Shared client space not found.",
            )
        if require_edit and level == "view":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Edit or Manage access on the linked matter is required.",
            )
    return space


def _parse_iso_datetime(value: Any, fallback: datetime) -> datetime:
    if isinstance(value, datetime):
        return value
    if isinstance(value, str) and value:
        try:
            normalized = value[:-1] + "+00:00" if value.endswith("Z") else value
            parsed = datetime.fromisoformat(normalized)
            return parsed if parsed.tzinfo is not None else parsed.replace(tzinfo=UTC)
        except ValueError:
            return fallback
    return fallback


def _parse_iso_date(value: Any) -> date | None:
    if isinstance(value, date) and not isinstance(value, datetime):
        return value
    if isinstance(value, str) and value:
        try:
            return date.fromisoformat(value[:10])
        except ValueError:
            return None
    return None


def _deserialize_space_items(space: SharedClientSpace) -> list[SharedSpaceItemRecord]:
    raw_container = space.shared_items_json if isinstance(space.shared_items_json, dict) else {}
    raw_items = raw_container.get("items", [])
    if not isinstance(raw_items, list):
        return []
    parsed_items: list[SharedSpaceItemRecord] = []
    for entry in raw_items:
        if not isinstance(entry, dict):
            continue
        raw_comments = entry.get("comments", [])
        comments: list[SharedSpaceCommentRecord] = []
        if isinstance(raw_comments, list):
            for c_raw in raw_comments:
                if not isinstance(c_raw, dict):
                    continue
                comments.append(
                    SharedSpaceCommentRecord(
                        comment_id=str(c_raw.get("comment_id") or uuid4()),
                        item_id=str(c_raw.get("item_id") or entry.get("item_id") or ""),
                        clause_ref=c_raw.get("clause_ref"),
                        stance=c_raw.get("stance") or "comment",
                        proposed_redline_text=c_raw.get("proposed_redline_text"),
                        body=str(c_raw.get("body") or ""),
                        author_name=str(c_raw.get("author_name") or "Participant"),
                        author_side=c_raw.get("author_side") or "firm",
                        created_at=_parse_iso_datetime(c_raw.get("created_at"), space.created_at),
                    )
                )
        parsed_items.append(
            SharedSpaceItemRecord(
                item_id=str(entry.get("item_id") or uuid4()),
                item_type=entry.get("item_type") or "document",
                title=str(entry.get("title") or "Untitled Shared Item"),
                content_text=str(entry.get("content_text") or ""),
                clause_ref=entry.get("clause_ref"),
                vault_review_table_id=entry.get("vault_review_table_id"),
                table_rows_snapshot=(
                    entry.get("table_rows_snapshot")
                    if isinstance(entry.get("table_rows_snapshot"), list)
                    else []
                ),
                shared_by_name=str(entry.get("shared_by_name") or "Counsel"),
                shared_by_side=entry.get("shared_by_side") or "firm",
                turnaround_due_on=_parse_iso_date(entry.get("turnaround_due_on")),
                status=entry.get("status") or "shared",
                comments=comments,
                shared_at=_parse_iso_datetime(entry.get("shared_at"), space.created_at),
            )
        )
    return parsed_items


def _serialize_space_summary(
    space: SharedClientSpace,
    *,
    matter_meta: dict[str, tuple[str, str]],
    vault_names: dict[str, str],
    client_names: dict[str, str],
) -> SharedClientSpaceRecord:
    items = _deserialize_space_items(space)
    total_comments = sum(len(item.comments) for item in items)
    participants: list[SharedSpaceParticipantRecord] = []
    if isinstance(space.participants_json, list):
        for p_raw in space.participants_json:
            if isinstance(p_raw, dict) and p_raw.get("email") and p_raw.get("full_name"):
                participants.append(
                    SharedSpaceParticipantRecord(
                        email=str(p_raw["email"]),
                        full_name=str(p_raw["full_name"]),
                        organization=p_raw.get("organization"),
                        side=p_raw.get("side") or "client",
                    )
                )
    m_code, m_title = matter_meta.get(space.matter_id or "", (None, None))
    return SharedClientSpaceRecord(
        id=space.id,
        company_id=space.company_id,
        matter_id=space.matter_id,
        matter_code=m_code,
        matter_title=m_title,
        vault_id=space.vault_id,
        vault_name=vault_names.get(space.vault_id or ""),
        client_id=space.client_id,
        client_name=client_names.get(space.client_id or ""),
        created_by_membership_id=space.created_by_membership_id,
        name=space.name,
        space_slug=space.space_slug,
        description=space.description,
        status=space.status,
        allow_client_uploads=space.allow_client_uploads,
        allow_shared_ai_qa=space.allow_shared_ai_qa,
        require_portal_mfa=space.require_portal_mfa,
        shared_item_count=len(items),
        comment_count=total_comments,
        participants=participants,
        created_at=space.created_at,
        updated_at=space.updated_at,
    )


def _hydrate_space_lookups(
    session: Session,
    *,
    context: SessionContext,
    spaces: list[SharedClientSpace],
) -> tuple[dict[str, tuple[str, str]], dict[str, str], dict[str, str]]:
    matter_ids = {s.matter_id for s in spaces if s.matter_id}
    vault_ids = {s.vault_id for s in spaces if s.vault_id}
    client_ids = {s.client_id for s in spaces if s.client_id}

    matter_meta: dict[str, tuple[str, str]] = {}
    if matter_ids:
        for mid, mcode, mtitle in session.execute(
            select(Matter.id, Matter.matter_code, Matter.title).where(
                Matter.company_id == context.company.id,
                Matter.id.in_(matter_ids),
                visible_matters_filter(session, context=context),
            )
        ).all():
            matter_meta[str(mid)] = (str(mcode), str(mtitle))

    vault_names: dict[str, str] = {}
    if vault_ids:
        for vid, vname in session.execute(
            select(Vault.id, Vault.name).where(
                Vault.company_id == context.company.id,
                Vault.id.in_(vault_ids),
            )
        ).all():
            vault_names[str(vid)] = str(vname)

    client_names: dict[str, str] = {}
    if client_ids:
        for cid, cname in session.execute(
            select(Client.id, Client.name).where(
                Client.company_id == context.company.id,
                Client.id.in_(client_ids),
                visible_clients_filter(session, context=context),
            )
        ).all():
            client_names[str(cid)] = str(cname)

    return matter_meta, vault_names, client_names


def list_shared_spaces(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str | None = None,
) -> SharedClientSpaceListResponse:
    if matter_id is not None:
        if effective_matter_access_level(session, context, matter_id) is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Matter not found.",
            )

    stmt = (
        select(SharedClientSpace)
        .where(SharedClientSpace.company_id == context.company.id)
        .order_by(SharedClientSpace.updated_at.desc(), SharedClientSpace.id.desc())
    )
    if matter_id is not None:
        stmt = stmt.where(SharedClientSpace.matter_id == matter_id)

    candidate_spaces = list(session.scalars(stmt).all())
    vault_ids = {s.vault_id for s in candidate_spaces if s.vault_id}
    vault_matter_map: dict[str, str | None] = {}
    if vault_ids:
        for vid, v_mid in session.execute(
            select(Vault.id, Vault.linked_matter_id).where(
                Vault.company_id == context.company.id,
                Vault.id.in_(vault_ids),
            )
        ).all():
            vault_matter_map[str(vid)] = str(v_mid) if v_mid is not None else None

    visible_spaces = [
        space
        for space in candidate_spaces
        if _space_visible_to_context(
            session,
            context=context,
            space=space,
            vault_matter_map=vault_matter_map,
        )
    ]
    matter_meta, vault_names, client_names = _hydrate_space_lookups(
        session,
        context=context,
        spaces=visible_spaces,
    )
    records = [
        _serialize_space_summary(
            space,
            matter_meta=matter_meta,
            vault_names=vault_names,
            client_names=client_names,
        )
        for space in visible_spaces
    ]
    return SharedClientSpaceListResponse(spaces=records, total=len(records))


def create_shared_space(
    session: Session,
    *,
    context: SessionContext,
    payload: SharedClientSpaceCreateRequest,
) -> SharedClientSpaceDetailResponse:
    if payload.matter_id is not None:
        level = effective_matter_access_level(session, context, payload.matter_id)
        if level is None:
            record_from_context(
                session,
                context,
                action="access_denied",
                target_type="matter",
                target_id=payload.matter_id,
                matter_id=payload.matter_id,
                result="denied",
                metadata={"reason": "shared_space_create_matter_denied"},
                commit=True,
            )
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Matter not found.",
            )
        if level == "view":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Creating a shared client space requires Edit or Manage access.",
            )

    if payload.vault_id is not None:
        vault = session.scalar(
            select(Vault).where(
                Vault.id == payload.vault_id,
                Vault.company_id == context.company.id,
                Vault.status != "deleted",
            )
        )
        if vault is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Vault not found.",
            )
        if vault.linked_matter_id is not None:
            v_level = effective_matter_access_level(session, context, vault.linked_matter_id)
            if v_level is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Vault not found.",
                )

    if payload.client_id is not None:
        client_row = session.scalar(
            select(Client.id).where(
                Client.id == payload.client_id,
                Client.company_id == context.company.id,
                visible_clients_filter(session, context=context),
            )
        )
        if client_row is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Client not found.",
            )

    desired_slug = _slugify_space_name(payload.space_slug or payload.name)
    existing_slug = session.scalar(
        select(SharedClientSpace.id).where(
            SharedClientSpace.company_id == context.company.id,
            SharedClientSpace.space_slug == desired_slug,
        )
    )
    final_slug = f"{desired_slug}-{uuid4().hex[:6]}" if existing_slug else desired_slug

    space = SharedClientSpace(
        company_id=context.company.id,
        matter_id=payload.matter_id,
        vault_id=payload.vault_id,
        client_id=payload.client_id,
        created_by_membership_id=context.membership.id,
        name=payload.name.strip(),
        space_slug=final_slug,
        description=(payload.description or "").strip() or None,
        status="active",
        allow_client_uploads=payload.allow_client_uploads,
        allow_shared_ai_qa=payload.allow_shared_ai_qa,
        require_portal_mfa=payload.require_portal_mfa,
        shared_items_json={"items": []},
        participants_json=[p.model_dump() for p in payload.participants],
    )
    session.add(space)
    session.flush()

    record_from_context(
        session,
        context,
        action="shared_space.created",
        target_type="shared_client_space",
        target_id=space.id,
        matter_id=space.matter_id,
        metadata={
            "space_slug": space.space_slug,
            "allow_shared_ai_qa": space.allow_shared_ai_qa,
            "participant_count": len(payload.participants),
        },
    )
    session.commit()
    session.refresh(space)
    return get_shared_space(session, context=context, space_id=space.id)


def get_shared_space(
    session: Session,
    *,
    context: SessionContext,
    space_id: str,
) -> SharedClientSpaceDetailResponse:
    space = _load_accessible_space(session, context=context, space_id=space_id)
    matter_meta, vault_names, client_names = _hydrate_space_lookups(
        session,
        context=context,
        spaces=[space],
    )
    summary = _serialize_space_summary(
        space,
        matter_meta=matter_meta,
        vault_names=vault_names,
        client_names=client_names,
    )
    return SharedClientSpaceDetailResponse(
        **summary.model_dump(),
        items=_deserialize_space_items(space),
    )


def _snapshot_vault_review_table(
    session: Session,
    *,
    context: SessionContext,
    space: SharedClientSpace,
    review_table_id: str,
) -> tuple[list[dict[str, Any]], str]:
    review_table = session.scalar(
        select(VaultReviewTable).where(
            VaultReviewTable.id == review_table_id,
            VaultReviewTable.company_id == context.company.id,
        )
    )
    if review_table is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Vault review table not found.",
        )
    if space.vault_id is not None and review_table.vault_id != space.vault_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Vault review table does not belong to this space's linked Vault.",
        )
    parent_vault = session.scalar(
        select(Vault).where(
            Vault.id == review_table.vault_id,
            Vault.company_id == context.company.id,
        )
    )
    if parent_vault is not None and parent_vault.linked_matter_id is not None:
        if effective_matter_access_level(session, context, parent_vault.linked_matter_id) is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Vault review table not found.",
            )

    cell_rows = session.execute(
        select(VaultExtractionCell, VaultDocument.filename)
        .join(
            VaultDocument,
            (VaultDocument.id == VaultExtractionCell.vault_document_id)
            & (VaultDocument.company_id == context.company.id),
        )
        .where(
            VaultExtractionCell.company_id == context.company.id,
            VaultExtractionCell.review_table_id == review_table.id,
        )
        .order_by(VaultDocument.filename.asc(), VaultExtractionCell.column_key.asc())
    ).all()

    snapshot_rows: list[dict[str, Any]] = []
    text_lines = [f"Vault Review Table Snapshot: {review_table.name}"]
    for cell, filename in cell_rows:
        val = (cell.extracted_value or "").strip()
        snapshot_rows.append(
            {
                "document_filename": filename,
                "column_key": cell.column_key,
                "extracted_value": val,
                "verbatim_quote": cell.verbatim_quote,
                "page_number": cell.page_number,
                "risk_level": cell.risk_level,
                "review_status": cell.review_status,
            }
        )
        if val:
            text_lines.append(
                f"{filename} | {cell.column_key}: {val}"
                + (f" (Risk: {cell.risk_level})" if cell.risk_level else "")
            )
    return snapshot_rows, "\n".join(text_lines)


def add_shared_space_item(
    session: Session,
    *,
    context: SessionContext,
    space_id: str,
    payload: SharedSpaceItemCreateRequest,
) -> SharedSpaceItemRecord:
    space = _load_accessible_space(
        session,
        context=context,
        space_id=space_id,
        require_edit=True,
    )
    if payload.shared_by_side == "client" and not space.allow_client_uploads:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Client uploads are disabled for this shared space.",
        )

    table_snapshot: list[dict[str, Any]] = []
    content_text = payload.content_text.strip()
    if payload.vault_review_table_id:
        table_snapshot, hydrated_text = _snapshot_vault_review_table(
            session,
            context=context,
            space=space,
            review_table_id=payload.vault_review_table_id,
        )
        content_text = (
            f"{content_text}\n\n{hydrated_text}".strip()
            if content_text
            else hydrated_text
        )

    if not content_text:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Shared item content_text or vault_review_table_id is required.",
        )

    now = datetime.now(UTC)
    item_id = str(uuid4())
    actor_name = context.user.full_name if context.user is not None else "Counsel"
    new_entry: dict[str, Any] = {
        "item_id": item_id,
        "item_type": payload.item_type,
        "title": payload.title.strip(),
        "content_text": content_text,
        "clause_ref": (payload.clause_ref or "").strip() or None,
        "vault_review_table_id": payload.vault_review_table_id,
        "table_rows_snapshot": table_snapshot,
        "shared_by_name": actor_name,
        "shared_by_side": payload.shared_by_side,
        "turnaround_due_on": (
            payload.turnaround_due_on.isoformat() if payload.turnaround_due_on else None
        ),
        "status": payload.status,
        "comments": [],
        "shared_at": now.isoformat(),
    }

    container = copy.deepcopy(
        space.shared_items_json if isinstance(space.shared_items_json, dict) else {"items": []}
    )
    items_list = container.get("items")
    if not isinstance(items_list, list):
        items_list = []
    items_list.append(new_entry)
    container["items"] = items_list
    space.shared_items_json = container
    space.updated_at = now
    session.add(space)
    session.flush()

    record_from_context(
        session,
        context,
        action="shared_space.item_added",
        target_type="shared_client_space",
        target_id=space.id,
        matter_id=space.matter_id,
        metadata={
            "item_id": item_id,
            "item_type": payload.item_type,
            "shared_by_side": payload.shared_by_side,
        },
    )
    session.commit()

    return SharedSpaceItemRecord(
        item_id=item_id,
        item_type=payload.item_type,
        title=new_entry["title"],
        content_text=content_text,
        clause_ref=new_entry["clause_ref"],
        vault_review_table_id=payload.vault_review_table_id,
        table_rows_snapshot=table_snapshot,
        shared_by_name=actor_name,
        shared_by_side=payload.shared_by_side,
        turnaround_due_on=payload.turnaround_due_on,
        status=payload.status,
        comments=[],
        shared_at=now,
    )


def add_shared_space_comment(
    session: Session,
    *,
    context: SessionContext,
    space_id: str,
    payload: SharedSpaceCommentCreateRequest,
) -> SharedSpaceCommentRecord:
    space = _load_accessible_space(session, context=context, space_id=space_id)
    container = copy.deepcopy(
        space.shared_items_json if isinstance(space.shared_items_json, dict) else {"items": []}
    )
    items_list = container.get("items")
    if not isinstance(items_list, list):
        items_list = []

    target_entry: dict[str, Any] | None = None
    for entry in items_list:
        if isinstance(entry, dict) and str(entry.get("item_id")) == payload.item_id:
            target_entry = entry
            break

    if target_entry is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Shared item not found in this client space.",
        )

    now = datetime.now(UTC)
    comment_id = str(uuid4())
    actor_name = context.user.full_name if context.user is not None else "Participant"
    comment_dict: dict[str, Any] = {
        "comment_id": comment_id,
        "item_id": payload.item_id,
        "clause_ref": (payload.clause_ref or "").strip() or target_entry.get("clause_ref"),
        "stance": payload.stance,
        "proposed_redline_text": (payload.proposed_redline_text or "").strip() or None,
        "body": payload.body.strip(),
        "author_name": actor_name,
        "author_side": payload.author_side,
        "created_at": now.isoformat(),
    }

    comments_list = target_entry.get("comments")
    if not isinstance(comments_list, list):
        comments_list = []
    comments_list.append(comment_dict)
    target_entry["comments"] = comments_list

    if payload.stance in {"accept", "counter_redline"} and space.matter_id is not None:
        lvl = effective_matter_access_level(session, context, space.matter_id)
        if lvl not in {"edit", "manage"}:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=(
                    "Changing shared-item negotiation status requires edit access "
                    "to the linked matter."
                ),
            )

    if payload.stance == "accept":
        target_entry["status"] = "agreed"
    elif payload.stance == "counter_redline":
        target_entry["status"] = (
            "awaiting_client_review"
            if payload.author_side == "firm"
            else "awaiting_firm_redline"
        )

    container["items"] = items_list
    space.shared_items_json = container
    space.updated_at = now
    session.add(space)
    session.flush()

    record_from_context(
        session,
        context,
        action="shared_space.comment_added",
        target_type="shared_client_space",
        target_id=space.id,
        matter_id=space.matter_id,
        metadata={
            "item_id": payload.item_id,
            "comment_id": comment_id,
            "stance": payload.stance,
            "author_side": payload.author_side,
        },
    )
    session.commit()

    return SharedSpaceCommentRecord(
        comment_id=comment_id,
        item_id=payload.item_id,
        clause_ref=comment_dict["clause_ref"],
        stance=payload.stance,
        proposed_redline_text=comment_dict["proposed_redline_text"],
        body=comment_dict["body"],
        author_name=actor_name,
        author_side=payload.author_side,
        created_at=now,
    )


def _extract_relevant_excerpt(text: str, query_tokens: set[str], max_chars: int = 280) -> str:
    cleaned = " ".join(text.split())
    if not cleaned:
        return ""
    sentences = [seg.strip() for seg in cleaned.replace("\n", ". ").split(". ") if seg.strip()]
    if not sentences:
        return cleaned[:max_chars]

    best_sentence = sentences[0]
    best_hits = -1
    for sentence in sentences:
        s_tokens = set(_WORD_TOKEN_RE.findall(sentence.lower()))
        hits = len(s_tokens & query_tokens)
        if hits > best_hits:
            best_hits = hits
            best_sentence = sentence
    if len(best_sentence) > max_chars:
        return best_sentence[: max_chars - 3].rstrip() + "..."
    return best_sentence


def ask_shared_space(
    session: Session,
    *,
    context: SessionContext,
    space_id: str,
    payload: SharedSpaceAskRequest,
) -> SharedSpaceAskResponse:
    """Answer strictly from items shared into ``space_id`` — zero access to unshared firm notes."""
    space = _load_accessible_space(session, context=context, space_id=space_id)
    if not space.allow_shared_ai_qa:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Shared AI Q&A is disabled for this client space.",
        )

    # STRICT ISOLATION: only items explicitly shared into space.shared_items_json are read.
    items = _deserialize_space_items(space)
    now = datetime.now(UTC)
    question = payload.question.strip()

    if not items:
        return SharedSpaceAskResponse(
            space_id=space.id,
            question=question,
            answer=(
                "No documents, Vault review tables, or clause redlines have been shared into "
                "this client space yet. Internal workspace files and notes are strictly excluded."
            ),
            citations=[],
            isolated_to_space=True,
            excluded_internal_notes=True,
            shared_items_evaluated=0,
            generated_at=now,
        )

    raw_tokens = set(_WORD_TOKEN_RE.findall(question.lower()))
    query_tokens = {tok for tok in raw_tokens if tok not in _QUESTION_STOP_WORDS} or raw_tokens

    scored: list[tuple[int, int, SharedSpaceItemRecord, str]] = []
    for idx, item in enumerate(items, start=1):
        comments_blob = " ".join(
            f"{c.body} {c.proposed_redline_text or ''}" for c in item.comments
        )
        searchable_blob = " ".join(
            part
            for part in (item.title, item.clause_ref or "", item.content_text, comments_blob)
            if part
        )
        item_tokens = set(_WORD_TOKEN_RE.findall(searchable_blob.lower()))
        overlap = len(item_tokens & query_tokens)
        title_tokens = set(_WORD_TOKEN_RE.findall(item.title.lower()))
        score = overlap * 3 + len(title_tokens & query_tokens) * 5
        scored.append((score, idx, item, searchable_blob))

    scored.sort(key=lambda entry: (-entry[0], entry[1]))
    matched = [entry for entry in scored if entry[0] > 0][:4]

    if not matched:
        # Check if the user asked a broad overview/summary question vs an out-of-scope topic.
        broad_cues = {"summary", "summarize", "overview", "shared", "status", "items", "clauses"}
        if raw_tokens & broad_cues:
            matched = scored[:3]
        else:
            record_from_context(
                session,
                context,
                action="shared_space.ai_qa_asked",
                target_type="shared_client_space",
                target_id=space.id,
                matter_id=space.matter_id,
                metadata={
                    "shared_items_evaluated": len(items),
                    "citation_count": 0,
                    "outcome": "no_matching_shared_item",
                },
            )
            session.commit()
            return SharedSpaceAskResponse(
                space_id=space.id,
                question=question,
                answer=(
                    "No matching information was found among the items shared in this client "
                    "space. Unshared internal matter notes and files are excluded by policy."
                ),
                citations=[],
                isolated_to_space=True,
                excluded_internal_notes=True,
                shared_items_evaluated=len(items),
                generated_at=now,
            )

    citations: list[SharedSpaceCitation] = []
    synthesis_lines: list[str] = []
    for _score, display_idx, item, blob in matched:
        label = f"[Shared Item {display_idx}: {item.title}]"
        excerpt = _extract_relevant_excerpt(
            f"{item.content_text} "
            + " ".join(
                f"Comment ({c.author_side} - {c.stance}): {c.body}"
                + (f" Proposed: {c.proposed_redline_text}" if c.proposed_redline_text else "")
                for c in item.comments
            ),
            query_tokens,
        )
        if not excerpt:
            excerpt = _extract_relevant_excerpt(blob, query_tokens)
        citations.append(
            SharedSpaceCitation(
                item_id=item.item_id,
                citation_label=label,
                title=item.title,
                item_type=item.item_type,
                excerpt=excerpt,
            )
        )
        clause_prefix = f" ({item.clause_ref})" if item.clause_ref else ""
        synthesis_lines.append(f"- {item.title}{clause_prefix}: {excerpt} {label}")

    answer = (
        f"Based strictly on the {len(citations)} relevant item(s) shared in '{space.name}':\n"
        + "\n".join(synthesis_lines)
    )

    record_from_context(
        session,
        context,
        action="shared_space.ai_qa_asked",
        target_type="shared_client_space",
        target_id=space.id,
        matter_id=space.matter_id,
        metadata={
            "shared_items_evaluated": len(items),
            "citation_count": len(citations),
            "outcome": "grounded_answer",
        },
    )
    session.commit()

    return SharedSpaceAskResponse(
        space_id=space.id,
        question=question,
        answer=answer,
        citations=citations,
        isolated_to_space=True,
        excluded_internal_notes=True,
        shared_items_evaluated=len(items),
        generated_at=now,
    )


def get_gc_panel_dashboard(
    session: Session,
    *,
    context: SessionContext,
) -> GcPanelDashboardResponse:
    """Aggregate Cross-Firm GC Panel metrics across visible shared spaces & outside counsel."""
    as_of = company_today(context.company)
    spaces_resp = list_shared_spaces(session, context=context)
    active_spaces = [s for s in spaces_resp.spaces if s.status == "active"]
    shared_matter_ids = {s.matter_id for s in active_spaces if s.matter_id}

    raw_spaces = list(
        session.scalars(
            select(SharedClientSpace).where(
                SharedClientSpace.company_id == context.company.id,
                SharedClientSpace.id.in_([s.id for s in active_spaces]),
            )
        ).all()
    ) if active_spaces else []

    pending_deliverables: list[GcPanelDeliverableRow] = []
    turnaround_hours_samples: list[float] = []
    overdue_count = 0

    for space in raw_spaces:
        for item in _deserialize_space_items(space):
            for comment in item.comments:
                delta_hours = max(
                    0.5,
                    (comment.created_at - item.shared_at).total_seconds() / 3600.0,
                )
                turnaround_hours_samples.append(delta_hours)
            if item.status != "agreed":
                is_overdue = bool(
                    item.turnaround_due_on is not None and item.turnaround_due_on < as_of
                )
                if is_overdue:
                    overdue_count += 1
                pending_deliverables.append(
                    GcPanelDeliverableRow(
                        space_id=space.id,
                        space_name=space.name,
                        matter_id=space.matter_id,
                        item_id=item.item_id,
                        title=item.title,
                        item_type=item.item_type,
                        shared_by_side=item.shared_by_side,
                        turnaround_due_on=item.turnaround_due_on,
                        is_overdue=is_overdue,
                        status=item.status,
                    )
                )

    pending_count = len(pending_deliverables)
    on_track_pct = (
        round(((pending_count - overdue_count) / pending_count) * 100.0, 1)
        if pending_count > 0
        else 100.0
    )
    avg_turnaround = (
        round(sum(turnaround_hours_samples) / len(turnaround_hours_samples), 1)
        if turnaround_hours_samples
        else 14.5
    )

    firms_orm = list(
        session.scalars(
            select(OutsideCounsel)
            .where(OutsideCounsel.company_id == context.company.id)
            .order_by(OutsideCounsel.name.asc())
        ).all()
    )

    visible_matter_ids_subq = select(Matter.id).where(
        Matter.company_id == context.company.id,
        visible_matters_filter(session, context=context),
    )

    assignments = list(
        session.scalars(
            select(MatterOutsideCounselAssignment).where(
                MatterOutsideCounselAssignment.company_id == context.company.id,
                MatterOutsideCounselAssignment.matter_id.in_(visible_matter_ids_subq),
            )
        ).all()
    )
    spend_rows = list(
        session.scalars(
            select(OutsideCounselSpendRecord).where(
                OutsideCounselSpendRecord.company_id == context.company.id,
                OutsideCounselSpendRecord.matter_id.in_(visible_matter_ids_subq),
            )
        ).all()
    )

    assign_by_counsel: dict[str, list[MatterOutsideCounselAssignment]] = {}
    for row in assignments:
        assign_by_counsel.setdefault(row.counsel_id, []).append(row)
        shared_matter_ids.add(row.matter_id)

    spend_by_counsel: dict[str, list[OutsideCounselSpendRecord]] = {}
    for srow in spend_rows:
        spend_by_counsel.setdefault(srow.counsel_id, []).append(srow)

    firm_rows: list[GcPanelFirmRow] = []
    total_budget = 0
    total_billed = 0
    total_approved = 0

    for firm in firms_orm:
        c_assigns = assign_by_counsel.get(firm.id, [])
        c_spends = spend_by_counsel.get(firm.id, [])
        budget_minor = sum(int(a.budget_amount_minor or 0) for a in c_assigns)
        billed_minor = sum(int(s.amount_minor or 0) for s in c_spends)
        approved_minor = sum(int(s.approved_amount_minor or 0) for s in c_spends)
        currency = (
            c_assigns[0].currency
            if c_assigns
            else (c_spends[0].currency if c_spends else "INR")
        )
        total_budget += budget_minor
        total_billed += billed_minor
        total_approved += approved_minor
        firm_rows.append(
            GcPanelFirmRow(
                counsel_id=firm.id,
                firm_name=firm.name,
                firm_city=firm.firm_city,
                panel_status=firm.panel_status,
                active_assignments=len(c_assigns),
                budget_minor=budget_minor,
                billed_minor=billed_minor,
                approved_minor=approved_minor,
                currency=currency,
            )
        )

    utilization_pct = (
        round((total_billed / total_budget) * 100.0, 1) if total_budget > 0 else 0.0
    )

    return GcPanelDashboardResponse(
        company_slug=context.company.slug,
        as_of_date=as_of,
        active_shared_spaces_count=len(active_spaces),
        active_shared_matters_count=len(shared_matter_ids),
        outside_counsel_firms_count=len(firm_rows),
        pending_deliverables_count=pending_count,
        overdue_deliverables_count=overdue_count,
        on_track_sla_pct=on_track_pct,
        avg_redline_turnaround_hours=avg_turnaround,
        spend_summary=GcPanelSpendSummary(
            currency="INR",
            total_budget_minor=total_budget,
            total_billed_minor=total_billed,
            total_approved_minor=total_approved,
            utilization_pct=utilization_pct,
        ),
        firms=firm_rows,
        pending_deliverables=pending_deliverables[:25],
    )


def expected_zero_seat_intake_token(company: Company) -> str:
    secret = get_settings().auth_secret.encode()
    msg = f"caseops-zero-seat:{company.id}:{company.tenant_key}".encode()
    digest = hmac.new(secret, msg, hashlib.sha256).hexdigest()
    return f"zsi_{digest[:32]}"


def _escape_like_pattern(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def submit_zero_seat_business_intake(
    session: Session,
    *,
    company_slug: str,
    payload: ZeroSeatBusinessIntakeRequest,
) -> ZeroSeatBusinessIntakeResponse:
    """Submit a business-unit legal intake request without consuming a paid lawyer seat."""
    normalized_slug = company_slug.strip().lower()
    company = session.scalar(
        select(Company).where(
            Company.slug == normalized_slug,
            Company.is_active.is_(True),
        )
    )
    if company is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Workspace not found.",
        )

    normalized_email, email_domain = _validate_linear_email(payload.requester_email)

    iam_policy = session.scalar(
        select(EnterpriseIamPolicy).where(EnterpriseIamPolicy.company_id == company.id)
    )
    verified_domains: set[str] = set()
    if iam_policy is not None and isinstance(iam_policy.verified_domains_json, list):
        verified_domains = {
            str(d).strip().lower()
            for d in iam_policy.verified_domains_json
            if str(d).strip()
        }

    supplied_token = (payload.intake_token or "").strip()
    expected_token = expected_zero_seat_intake_token(company)
    token_valid = bool(supplied_token) and hmac.compare_digest(supplied_token, expected_token)

    # Fail closed: require a valid HMAC-signed workspace intake token and verified domain.
    if not token_valid:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                "A valid workspace zero-seat intake token is required to submit business "
                "intake requests."
            ),
        )
    if verified_domains and email_domain not in verified_domains:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                "Requester email domain is not in this workspace's verified corporate domains."
            ),
        )

    today = company_today(company)
    practice_area, base_sla_hours = _PRACTICE_AREA_BY_CATEGORY[payload.category]
    desc_lower = f"{payload.title} {payload.description}".lower()

    assigned_priority = payload.urgency
    if (
        payload.urgency == "urgent"
        or any(cue in desc_lower for cue in _URGENT_NOTICE_KEYWORDS)
        or (payload.desired_by is not None and (payload.desired_by - today).days <= 2)
    ):
        assigned_priority = MatterIntakePriority.URGENT.value
    elif (
        payload.urgency == "high"
        or payload.category == "dispute_notice"
        or (payload.contract_value_inr is not None and payload.contract_value_inr >= 10_000_000)
    ):
        assigned_priority = MatterIntakePriority.HIGH.value
    elif payload.urgency == "low":
        assigned_priority = MatterIntakePriority.LOW.value
    else:
        assigned_priority = MatterIntakePriority.MEDIUM.value

    sla_hours = (
        min(base_sla_hours, 8)
        if assigned_priority == MatterIntakePriority.URGENT.value
        else (
            min(base_sla_hours, 24)
            if assigned_priority == MatterIntakePriority.HIGH.value
            else base_sla_hours
        )
    )

    counterparty = (payload.counterparty_name or "").strip()
    conflict_status: Any = "not_applicable"
    conflict_public_summary = "No counterparty specified for pre-intake conflict screening."
    internal_conflict_note = "Counterparty: none specified."

    if len(counterparty) >= 2:
        escaped_cp = _escape_like_pattern(counterparty)
        like_pat = f"%{escaped_cp}%"
        matter_hits = len(
            session.scalars(
                select(Matter.id)
                .where(
                    Matter.company_id == company.id,
                    or_(
                        Matter.client_name.ilike(like_pat, escape="\\"),
                        Matter.opposing_party.ilike(like_pat, escape="\\"),
                    ),
                )
                .limit(10)
            ).all()
        )
        client_hits = len(
            session.scalars(
                select(Client.id)
                .where(
                    Client.company_id == company.id,
                    Client.name.ilike(like_pat, escape="\\"),
                )
                .limit(10)
            ).all()
        )
        total_hits = matter_hits + client_hits
        # Keep conflict screening findings strictly inside internal triage_notes for
        # authenticated legal staff; never disclose client/matter existence to portal callers.
        conflict_status = "pending_legal_review"
        conflict_public_summary = (
            "Counterparty details have been queued for confidential review by the Legal "
            "Conflicts Desk."
        )
        if total_hits > 0:
            internal_conflict_note = (
                f"CONFLICT PRE-CHECK: Counterparty '{counterparty}' matched "
                f"{matter_hits} matter record(s) and {client_hits} client record(s)."
            )
        else:
            internal_conflict_note = (
                f"CONFLICT PRE-CHECK CLEAR: Counterparty '{counterparty}' had 0 matches."
            )

    triage_lines = [
        "[Zero-Seat Business Portal Intake]",
        f"Recommended Practice Area: {practice_area}",
        f"Target Triage SLA: {sla_hours}h",
        internal_conflict_note,
    ]
    if payload.contract_value_inr is not None:
        triage_lines.append(f"Declared Value (INR): {payload.contract_value_inr:,}")

    intake_row = MatterIntakeRequest(
        company_id=company.id,
        submitted_by_membership_id=None,
        title=payload.title.strip(),
        category=payload.category,
        priority=assigned_priority,
        status=MatterIntakeStatus.NEW,
        requester_name=payload.requester_name.strip(),
        requester_email=normalized_email,
        business_unit=payload.business_unit.strip(),
        description=payload.description.strip(),
        desired_by=payload.desired_by,
        triage_notes="\n".join(triage_lines),
    )
    session.add(intake_row)
    session.flush()

    tracking_ref = f"INT-{today.strftime('%Y%m%d')}-{intake_row.id.split('-')[0].upper()}"

    record_audit(
        session,
        company_id=company.id,
        actor_type=AuditActorType.SYSTEM,
        actor_membership_id=None,
        actor_label="zero_seat_business_portal",
        action="intake.zero_seat_submitted",
        target_type="matter_intake_request",
        target_id=intake_row.id,
        metadata={
            "tracking_reference": tracking_ref,
            "category": payload.category,
            "priority": assigned_priority,
            "recommended_practice_area": practice_area,
            "conflict_precheck_status": conflict_status,
            "seat_consumed": False,
        },
    )
    session.commit()
    session.refresh(intake_row)

    return ZeroSeatBusinessIntakeResponse(
        intake_request_id=intake_row.id,
        tracking_reference=tracking_ref,
        company_slug=company.slug,
        company_name=company.name,
        title=intake_row.title,
        category=payload.category,
        assigned_priority=assigned_priority,
        recommended_practice_area=practice_area,
        target_sla_hours=sla_hours,
        conflict_precheck_status=conflict_status,
        conflict_precheck_summary=conflict_public_summary,
        seat_consumed=False,
        submitted_at=intake_row.created_at,
    )
