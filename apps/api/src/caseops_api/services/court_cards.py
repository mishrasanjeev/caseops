"""Custom court cards, workspace active alerts, and cross-India search (MOM-002..004)."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta

from fastapi import HTTPException, status
from sqlalchemy import exists, func, or_, select
from sqlalchemy.orm import Session, defer, raiseload

from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    AuthorityDocument,
    Matter,
    MatterCourtCard,
    MatterCourtOrder,
    MatterNextHearingSuggestion,
    MatterNextHearingSuggestionStatus,
    MatterTag,
    MatterTagAssignment,
    TrackedCase,
    TrackedCaseBookmark,
    TrackedCaseUpdate,
)
from caseops_api.schemas.matters import (
    MatterCourtCardCreateRequest,
    MatterCourtCardListResponse,
    MatterCourtCardRecord,
    MatterCourtCardUpdateRequest,
    RelatedIndianCourtRecord,
    RelatedMattersSearchResponse,
    RelatedTrackedCaseRecord,
    RelatedWorkspaceMatterRecord,
    WorkspaceActiveAlertRecord,
    WorkspaceActiveAlertsResponse,
)
from caseops_api.services.audit import record_from_context
from caseops_api.services.authorities import (
    _indexed_search_text,
    _is_postgresql_session,
)
from caseops_api.services.case_tracking_providers import (
    CaseTrackingProviderUnavailable,
    get_case_tracking_provider,
)
from caseops_api.services.matter_access import visible_matters_filter
from caseops_api.services.session_context import SessionContext

MAX_COURT_CARDS_PER_COMPANY = 50
_PENDING_MATTER_STATUSES = frozenset({"active", "on_hold"})
_DISPOSED_MATTER_STATUSES = frozenset({"disposed", "closed"})
_COURT_QUERY_HINTS = (
    "court",
    "bench",
    "tribunal",
    "nclt",
    "nclat",
    "itat",
    "drt",
    "drat",
    "sat",
    "high",
    "supreme",
    "district",
    "commercial",
    "sessions",
    "family",
    "consumer",
    "cestat",
    "aptel",
    "cat",
)


def _as_utc(value: datetime | None) -> datetime:
    if value is None:
        return datetime.now(UTC)
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)


def _escape_like(term: str) -> str:
    return term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _norm_token(value: str | None) -> str:
    return " ".join((value or "").strip().lower().split())


def _ecourts_live_enabled() -> bool:
    settings = get_settings()
    if not getattr(settings, "case_tracking_enabled", False):
        return False
    try:
        get_case_tracking_provider()
        return True
    except CaseTrackingProviderUnavailable:
        return False
    except Exception:
        return False


def _card_matches_matter(card: MatterCourtCard, matter: Matter) -> bool:
    if card.court_name:
        needle = _norm_token(card.court_name)
        court_haystack = _norm_token(matter.court_name)
        if not court_haystack or needle not in court_haystack:
            return False
    if card.forum_level:
        if (matter.forum_level or "").strip().lower() != card.forum_level.strip().lower():
            return False
    if card.practice_area:
        needle = _norm_token(card.practice_area)
        area_haystack = _norm_token(matter.practice_area)
        if not area_haystack or needle not in area_haystack:
            return False
    return True


def _serialize_court_card(
    card: MatterCourtCard,
    visible_matters: list[Matter],
) -> MatterCourtCardRecord:
    pending = 0
    disposed = 0
    intake = 0
    total = 0
    for matter in visible_matters:
        if not _card_matches_matter(card, matter):
            continue
        total += 1
        matter_status = (matter.status or "").strip().lower()
        if matter_status == "intake":
            intake += 1
        elif matter_status in _DISPOSED_MATTER_STATUSES:
            disposed += 1
        elif matter_status in _PENDING_MATTER_STATUSES:
            pending += 1
    return MatterCourtCardRecord(
        id=card.id,
        title=card.title,
        court_name=card.court_name,
        forum_level=card.forum_level,
        practice_area=card.practice_area,
        position=card.position,
        pending_count=pending,
        disposed_count=disposed,
        intake_count=intake,
        total_count=total,
        created_at=_as_utc(card.created_at),
        updated_at=_as_utc(card.updated_at),
    )


def _load_visible_active_matters(session: Session, *, context: SessionContext) -> list[Matter]:
    return list(
        session.scalars(
            select(Matter)
            .where(
                Matter.company_id == context.company.id,
                Matter.is_active.is_(True),
                visible_matters_filter(session, context=context),
            )
            .order_by(Matter.updated_at.desc(), Matter.id.desc())
        ).all()
    )


def list_court_cards(
    session: Session,
    *,
    context: SessionContext,
) -> MatterCourtCardListResponse:
    """Return every custom court-wise monitoring card with live actor-visible counts."""
    cards = list(
        session.scalars(
            select(MatterCourtCard)
            .where(MatterCourtCard.company_id == context.company.id)
            .order_by(
                MatterCourtCard.position.asc(),
                MatterCourtCard.created_at.asc(),
                MatterCourtCard.id.asc(),
            )
        ).all()
    )
    visible_matters = _load_visible_active_matters(session, context=context)
    available_courts = sorted(
        {
            (m.court_name or "").strip()
            for m in visible_matters
            if (m.court_name or "").strip()
        },
        key=str.casefold,
    )
    return MatterCourtCardListResponse(
        cards=[_serialize_court_card(card, visible_matters) for card in cards],
        available_courts=available_courts,
    )


def create_court_card(
    session: Session,
    *,
    context: SessionContext,
    payload: MatterCourtCardCreateRequest,
) -> MatterCourtCardRecord:
    """Create a custom court-wise card for the current workspace and return its live counts."""
    existing_count = int(
        session.scalar(
            select(func.count(MatterCourtCard.id)).where(
                MatterCourtCard.company_id == context.company.id
            )
        )
        or 0
    )
    if existing_count >= MAX_COURT_CARDS_PER_COMPANY:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                f"You can keep at most {MAX_COURT_CARDS_PER_COMPANY} "
                "custom court cards per workspace."
            ),
        )

    max_position = session.scalar(
        select(func.max(MatterCourtCard.position)).where(
            MatterCourtCard.company_id == context.company.id
        )
    )
    card = MatterCourtCard(
        company_id=context.company.id,
        created_by_membership_id=context.membership.id,
        title=payload.title.strip(),
        court_name=payload.court_name.strip() if payload.court_name else None,
        forum_level=payload.forum_level,
        practice_area=payload.practice_area.strip() if payload.practice_area else None,
        position=0 if max_position is None else int(max_position) + 1,
    )
    session.add(card)
    session.flush()
    record_from_context(
        session,
        context=context,
        action="matter_court_card.created",
        target_type="matter_court_card",
        target_id=card.id,
        metadata={
            "title": card.title,
            "court_name": card.court_name,
            "forum_level": card.forum_level,
            "practice_area": card.practice_area,
        },
    )
    session.commit()
    session.refresh(card)
    visible_matters = _load_visible_active_matters(session, context=context)
    return _serialize_court_card(card, visible_matters)


def update_court_card(
    session: Session,
    *,
    context: SessionContext,
    card_id: str,
    payload: MatterCourtCardUpdateRequest,
) -> MatterCourtCardRecord:
    card = session.scalar(
        select(MatterCourtCard).where(
            MatterCourtCard.id == card_id,
            MatterCourtCard.company_id == context.company.id,
        )
    )
    if card is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Custom court card not found.",
        )
    updates = payload.model_dump(exclude_unset=True)
    if "title" in updates and payload.title is not None:
        card.title = payload.title.strip()
    if "court_name" in updates:
        card.court_name = payload.court_name.strip() if payload.court_name else None
    if "forum_level" in updates:
        card.forum_level = payload.forum_level
    if "practice_area" in updates:
        card.practice_area = payload.practice_area.strip() if payload.practice_area else None
    if "position" in updates and payload.position is not None:
        card.position = payload.position
    if not (card.court_name or card.forum_level or card.practice_area):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=(
                "Keep at least one filter criterion "
                "(court name, forum level, or practice area)."
            ),
        )
    session.add(card)
    record_from_context(
        session,
        context=context,
        action="matter_court_card.updated",
        target_type="matter_court_card",
        target_id=card.id,
        metadata={"updated_fields": sorted(updates.keys())},
    )
    session.commit()
    session.refresh(card)
    visible_matters = _load_visible_active_matters(session, context=context)
    return _serialize_court_card(card, visible_matters)


def delete_court_card(
    session: Session,
    *,
    context: SessionContext,
    card_id: str,
) -> None:
    card = session.scalar(
        select(MatterCourtCard).where(
            MatterCourtCard.id == card_id,
            MatterCourtCard.company_id == context.company.id,
        )
    )
    if card is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Custom court card not found.",
        )
    record_from_context(
        session,
        context=context,
        action="matter_court_card.deleted",
        target_type="matter_court_card",
        target_id=card.id,
        metadata={"title": card.title},
    )
    session.delete(card)
    session.commit()


def list_workspace_active_alerts(
    session: Session,
    *,
    context: SessionContext,
    limit: int = 30,
) -> WorkspaceActiveAlertsResponse:
    """Return actionable alerts strictly tied to actor-visible workspace matters (MOM-003).

    Never surfaces unrelated general court news: every alert is anchored to a
    visible matter in the current company via:
      1. eCourts / tracked-case updates linked to a visible workspace matter,
      2. Newly recorded or synced court orders on visible matters,
      3. Pending eCourts/order hearing-date suggestions awaiting confirmation,
      4. Newly created or identified related workspace matters sharing a client,
         opposing party, or CNR number with another visible matter.
    """
    visible_matters = _load_visible_active_matters(session, context=context)
    matter_by_id = {m.id: m for m in visible_matters}
    if not matter_by_id:
        return WorkspaceActiveAlertsResponse(
            alerts=[],
            tracked_matter_count=0,
            ecourts_sync_enabled=_ecourts_live_enabled(),
        )

    visible_ids = list(matter_by_id.keys())
    alerts: list[WorkspaceActiveAlertRecord] = []

    # 1. Tracked-case eCourts updates linked strictly to visible workspace matters.
    bookmark_rows = list(
        session.execute(
            select(TrackedCaseBookmark.tracked_case_id, TrackedCaseBookmark.matter_id)
            .where(
                TrackedCaseBookmark.company_id == context.company.id,
                TrackedCaseBookmark.is_archived.is_(False),
                TrackedCaseBookmark.matter_id.in_(visible_ids),
            )
        ).all()
    )
    tracked_case_to_matter_ids: dict[str, list[str]] = {}
    tracked_matter_ids: set[str] = set()
    for tc_id, m_id in bookmark_rows:
        if m_id is None or m_id not in matter_by_id:
            continue
        tracked_matter_ids.add(m_id)
        tracked_case_to_matter_ids.setdefault(tc_id, [])
        if m_id not in tracked_case_to_matter_ids[tc_id]:
            tracked_case_to_matter_ids[tc_id].append(m_id)

    seen_order_keys: set[tuple[str, str]] = set()
    if tracked_case_to_matter_ids:
        tc_updates = list(
            session.scalars(
                select(TrackedCaseUpdate)
                .where(
                    TrackedCaseUpdate.company_id == context.company.id,
                    TrackedCaseUpdate.tracked_case_id.in_(list(tracked_case_to_matter_ids.keys())),
                )
                .order_by(TrackedCaseUpdate.created_at.desc(), TrackedCaseUpdate.id.desc())
                .limit(limit * 2)
            ).all()
        )
        for upd in tc_updates:
            linked_m_ids = tracked_case_to_matter_ids.get(upd.tracked_case_id, [])
            if not linked_m_ids:
                continue
            matter = matter_by_id[linked_m_ids[0]]
            raw_type = (upd.update_type or "").strip().lower()
            if "order" in raw_type or "judgment" in raw_type:
                alert_type = "new_order"
                severity = "high"
                seen_order_keys.add((matter.id, _norm_token(upd.title)))
            elif "hearing" in raw_type:
                alert_type = "hearing_update"
                severity = "high"
            else:
                alert_type = "court_update"
                severity = "medium"
            summary_text = (upd.summary or "").strip() or (
                f"eCourts update on {matter.court_name or 'tracked court'}"
                + (f" (hearing {upd.hearing_date.isoformat()})" if upd.hearing_date else "")
            )
            alerts.append(
                WorkspaceActiveAlertRecord(
                    id=f"tc-update:{upd.id}",
                    alert_type=alert_type,
                    severity=severity,
                    title=upd.title,
                    summary=summary_text[:320],
                    matter_id=matter.id,
                    matter_code=matter.matter_code,
                    matter_title=matter.title,
                    court_name=matter.court_name,
                    cnr_number=matter.cnr_number,
                    source="ecourts",
                    occurred_at=_as_utc(upd.created_at),
                    href=f"/app/matters/{matter.id}",
                )
            )

    # 2. Recent court orders on visible matters (last 45 days).
    recent_cutoff = datetime.now(UTC) - timedelta(days=45)
    recent_orders = list(
        session.scalars(
            select(MatterCourtOrder)
            .where(
                MatterCourtOrder.matter_id.in_(visible_ids),
                MatterCourtOrder.created_at >= recent_cutoff,
            )
            .order_by(MatterCourtOrder.order_date.desc(), MatterCourtOrder.created_at.desc())
            .limit(limit)
        ).all()
    )
    for order in recent_orders:
        matter = matter_by_id.get(order.matter_id)
        if matter is None:
            continue
        if (matter.id, _norm_token(order.title)) in seen_order_keys:
            continue
        seen_order_keys.add((matter.id, _norm_token(order.title)))
        order_source: str = (
            "ecourts"
            if "ecourt" in (order.source or "").lower() or "track" in (order.source or "").lower()
            else "court_order"
        )
        alerts.append(
            WorkspaceActiveAlertRecord(
                id=f"court-order:{order.id}",
                alert_type="new_order",
                severity="high" if order.is_interim_order else "medium",
                title=f"New order: {order.title}",
                summary=(order.summary or f"Order dated {order.order_date.isoformat()}").strip()[
                    :320
                ],
                matter_id=matter.id,
                matter_code=matter.matter_code,
                matter_title=matter.title,
                court_name=matter.court_name,
                cnr_number=matter.cnr_number,
                source="ecourts" if order_source == "ecourts" else "court_order",
                occurred_at=_as_utc(order.created_at),
                href=f"/app/matters/{matter.id}/orders",
            )
        )

    # 3. Pending hearing-date suggestions on visible matters.
    pending_suggestions = list(
        session.scalars(
            select(MatterNextHearingSuggestion)
            .where(
                MatterNextHearingSuggestion.company_id == context.company.id,
                MatterNextHearingSuggestion.matter_id.in_(visible_ids),
                MatterNextHearingSuggestion.status
                == MatterNextHearingSuggestionStatus.PENDING.value,
            )
            .order_by(MatterNextHearingSuggestion.created_at.desc())
            .limit(limit)
        ).all()
    )
    for suggestion in pending_suggestions:
        if suggestion.matter_id is None:
            continue
        matter = matter_by_id.get(suggestion.matter_id)
        if matter is None:
            continue
        default_reason = (
            f"Detected via {suggestion.source} — review and confirm for {matter.matter_code}."
        )
        alerts.append(
            WorkspaceActiveAlertRecord(
                id=f"hearing-suggestion:{suggestion.id}",
                alert_type="hearing_suggestion",
                severity="high",
                title=f"Proposed hearing date: {suggestion.suggested_date.isoformat()}",
                summary=(suggestion.reason or default_reason)[:320],
                matter_id=matter.id,
                matter_code=matter.matter_code,
                matter_title=matter.title,
                court_name=matter.court_name,
                cnr_number=matter.cnr_number,
                source="ecourts" if "track" in (suggestion.source or "").lower() else "workspace",
                occurred_at=_as_utc(suggestion.created_at),
                href=f"/app/matters/{matter.id}/hearings",
            )
        )

    # 4. Newly created / identified related matters sharing client, opposing party, or CNR.
    by_client: dict[str, list[Matter]] = {}
    by_opposing: dict[str, list[Matter]] = {}
    by_cnr: dict[str, list[Matter]] = {}
    for matter in visible_matters:
        if matter.client_name and len(_norm_token(matter.client_name)) >= 3:
            by_client.setdefault(_norm_token(matter.client_name), []).append(matter)
        if matter.opposing_party and len(_norm_token(matter.opposing_party)) >= 3:
            by_opposing.setdefault(_norm_token(matter.opposing_party), []).append(matter)
        if matter.cnr_number and len(_norm_token(matter.cnr_number)) >= 8:
            by_cnr.setdefault(_norm_token(matter.cnr_number), []).append(matter)

    related_cutoff = datetime.now(UTC) - timedelta(days=30)
    seen_related_matter_ids: set[str] = set()
    for matter in visible_matters:
        if _as_utc(matter.created_at) < related_cutoff:
            continue
        if matter.id in seen_related_matter_ids:
            continue
        peers: list[tuple[str, Matter]] = []
        if matter.cnr_number:
            for peer in by_cnr.get(_norm_token(matter.cnr_number), []):
                if peer.id != matter.id:
                    peers.append((f"matching CNR {matter.cnr_number}", peer))
        if matter.opposing_party:
            for peer in by_opposing.get(_norm_token(matter.opposing_party), []):
                if peer.id != matter.id:
                    peers.append((f"shared opposing party ({matter.opposing_party})", peer))
        if matter.client_name:
            for peer in by_client.get(_norm_token(matter.client_name), []):
                if peer.id != matter.id:
                    peers.append((f"shared client ({matter.client_name})", peer))
        if not peers:
            continue
        reason_label, peer = peers[0]
        seen_related_matter_ids.add(matter.id)
        rel_summary = (
            f"{matter.title} is connected to {peer.matter_code} "
            f"({peer.title}) via {reason_label}."
        )
        alerts.append(
            WorkspaceActiveAlertRecord(
                id=f"related-matter:{matter.id}:{peer.id}",
                alert_type="related_matter",
                severity="info",
                title=f"Related matter identified: {matter.matter_code}",
                summary=rel_summary[:320],
                matter_id=matter.id,
                matter_code=matter.matter_code,
                matter_title=matter.title,
                court_name=matter.court_name,
                cnr_number=matter.cnr_number,
                source="workspace",
                occurred_at=_as_utc(matter.created_at),
                href=f"/app/matters/{matter.id}",
            )
        )

    alerts.sort(key=lambda item: item.occurred_at, reverse=True)
    return WorkspaceActiveAlertsResponse(
        alerts=alerts[:limit],
        tracked_matter_count=len(tracked_matter_ids),
        ecourts_sync_enabled=_ecourts_live_enabled(),
    )


def search_related_matters_across_india(
    session: Session,
    *,
    context: SessionContext,
    q: str,
    limit: int = 25,
) -> RelatedMattersSearchResponse:
    """Search workspace matters, tracked eCourts cases, and Indian court records (MOM-004)."""
    cleaned = q.strip()
    if len(cleaned) < 2:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Enter at least 2 characters to search related matters.",
        )

    pattern = f"%{_escape_like(cleaned)}%"
    visible_clause = visible_matters_filter(session, context=context)

    # 1. Direct workspace matches (actor-visible only).
    direct_matters = list(
        session.scalars(
            select(Matter)
            .where(
                Matter.company_id == context.company.id,
                Matter.is_active.is_(True),
                visible_clause,
                or_(
                    Matter.title.ilike(pattern, escape="\\"),
                    Matter.matter_code.ilike(pattern, escape="\\"),
                    Matter.case_number.ilike(pattern, escape="\\"),
                    Matter.cnr_number.ilike(pattern, escape="\\"),
                    Matter.client_name.ilike(pattern, escape="\\"),
                    Matter.opposing_party.ilike(pattern, escape="\\"),
                    Matter.court_name.ilike(pattern, escape="\\"),
                    Matter.judge_name.ilike(pattern, escape="\\"),
                    Matter.item_number.ilike(pattern, escape="\\"),
                    Matter.description.ilike(pattern, escape="\\"),
                    exists(
                        select(1)
                        .select_from(MatterTagAssignment)
                        .join(MatterTag, MatterTag.id == MatterTagAssignment.tag_id)
                        .where(
                            MatterTagAssignment.matter_id == Matter.id,
                            MatterTag.company_id == context.company.id,
                            MatterTag.name.ilike(pattern, escape="\\"),
                        )
                    ),
                ),
            )
            .order_by(Matter.updated_at.desc(), Matter.id.desc())
            .limit(limit)
        ).all()
    )

    workspace_results: list[RelatedWorkspaceMatterRecord] = []
    seen_matter_ids: set[str] = set()
    seed_clients: set[str] = set()
    seed_opposing: set[str] = set()
    seed_cnrs: set[str] = set()
    for m in direct_matters:
        seen_matter_ids.add(m.id)
        if m.client_name and len(_norm_token(m.client_name)) >= 3:
            seed_clients.add(m.client_name.strip())
        if m.opposing_party and len(_norm_token(m.opposing_party)) >= 3:
            seed_opposing.add(m.opposing_party.strip())
        if m.cnr_number and len(_norm_token(m.cnr_number)) >= 8:
            seed_cnrs.add(m.cnr_number.strip())
        workspace_results.append(
            RelatedWorkspaceMatterRecord(
                matter_id=m.id,
                matter_code=m.matter_code,
                title=m.title,
                status=m.status,
                court_name=m.court_name,
                case_number=m.case_number,
                cnr_number=m.cnr_number,
                client_name=m.client_name,
                opposing_party=m.opposing_party,
                next_hearing_on=m.next_hearing_on,
                match_reason="Direct keyword match",
            )
        )

    # 1b. Connected workspace matters sharing client, opposing party, or CNR with a direct hit.
    if len(workspace_results) < limit and (seed_clients or seed_opposing or seed_cnrs):
        rel_clauses = []
        for c_name in list(seed_clients)[:5]:
            rel_clauses.append(Matter.client_name.ilike(f"%{_escape_like(c_name)}%", escape="\\"))
        for o_name in list(seed_opposing)[:5]:
            rel_clauses.append(
                Matter.opposing_party.ilike(f"%{_escape_like(o_name)}%", escape="\\")
            )
        for cnr in list(seed_cnrs)[:5]:
            rel_clauses.append(Matter.cnr_number.ilike(f"%{_escape_like(cnr)}%", escape="\\"))
        connected = list(
            session.scalars(
                select(Matter)
                .where(
                    Matter.company_id == context.company.id,
                    Matter.is_active.is_(True),
                    visible_clause,
                    Matter.id.notin_(list(seen_matter_ids)),
                    or_(*rel_clauses),
                )
                .order_by(Matter.updated_at.desc())
                .limit(max(1, limit - len(workspace_results)))
            ).all()
        )
        for m in connected:
            seen_matter_ids.add(m.id)
            reason = "Connected workspace matter"
            if m.cnr_number and any(
                _norm_token(c) == _norm_token(m.cnr_number) for c in seed_cnrs
            ):
                reason = f"Connected via CNR {m.cnr_number}"
            elif m.opposing_party and any(
                _norm_token(o) in _norm_token(m.opposing_party) for o in seed_opposing
            ):
                reason = f"Connected via opposing party ({m.opposing_party})"
            elif m.client_name and any(
                _norm_token(c) in _norm_token(m.client_name) for c in seed_clients
            ):
                reason = f"Connected via client ({m.client_name})"
            workspace_results.append(
                RelatedWorkspaceMatterRecord(
                    matter_id=m.id,
                    matter_code=m.matter_code,
                    title=m.title,
                    status=m.status,
                    court_name=m.court_name,
                    case_number=m.case_number,
                    cnr_number=m.cnr_number,
                    client_name=m.client_name,
                    opposing_party=m.opposing_party,
                    next_hearing_on=m.next_hearing_on,
                    match_reason=reason,
                )
            )

    # 2. Tenant-tracked eCourts cases matching the keyword (respecting matter visibility).
    visible_matter_ids = set(
        session.scalars(
            select(Matter.id).where(
                Matter.company_id == context.company.id,
                Matter.is_active.is_(True),
                visible_clause,
            )
        ).all()
    )
    tracked_cases = list(
        session.scalars(
            select(TrackedCase)
            .where(
                TrackedCase.company_id == context.company.id,
                or_(
                    TrackedCase.case_title.ilike(pattern, escape="\\"),
                    TrackedCase.case_number.ilike(pattern, escape="\\"),
                    TrackedCase.cnr_number.ilike(pattern, escape="\\"),
                    TrackedCase.court_name.ilike(pattern, escape="\\"),
                ),
            )
            .order_by(TrackedCase.updated_at.desc())
            .limit(limit)
        ).all()
    )
    tc_ids = [tc.id for tc in tracked_cases]
    bookmark_map: dict[str, list[str | None]] = {}
    if tc_ids:
        for tc_id, m_id in session.execute(
            select(TrackedCaseBookmark.tracked_case_id, TrackedCaseBookmark.matter_id).where(
                TrackedCaseBookmark.company_id == context.company.id,
                TrackedCaseBookmark.is_archived.is_(False),
                TrackedCaseBookmark.tracked_case_id.in_(tc_ids),
            )
        ).all():
            bookmark_map.setdefault(tc_id, []).append(m_id)

    tracked_results: list[RelatedTrackedCaseRecord] = []
    for tc in tracked_cases:
        linked_ids = bookmark_map.get(tc.id, [])
        non_null_links = [mid for mid in linked_ids if mid is not None]
        # If the tracked case is linked exclusively to hidden/walled matters, do not disclose it.
        if non_null_links and not any(mid in visible_matter_ids for mid in non_null_links):
            continue
        visible_link = next((mid for mid in non_null_links if mid in visible_matter_ids), None)
        tracked_results.append(
            RelatedTrackedCaseRecord(
                tracked_case_id=tc.id,
                case_title=tc.case_title,
                case_number=tc.case_number,
                cnr_number=tc.cnr_number,
                court_name=tc.court_name,
                current_status=tc.current_status,
                next_hearing_on=tc.next_hearing_on,
                linked_matter_id=visible_link,
                provider=tc.provider,
            )
        )

    # 3. Indian court records across India from CaseOps's verified judgments/orders corpus.
    authorities = _search_indexed_indian_court_records(
        session,
        cleaned=cleaned,
        pattern=pattern,
        limit=limit,
    )
    indian_records = [
        RelatedIndianCourtRecord(
            authority_id=doc.id,
            title=doc.title,
            court_name=doc.court_name,
            forum_level=doc.forum_level,
            case_number=doc.case_number or doc.case_reference,
            citation=doc.neutral_citation or doc.case_reference,
            decision_date=doc.decision_date,
            source=doc.source,
            summary=(doc.summary or "")[:280] or None,
            href=f"/app/research?q={cleaned}",
        )
        for doc in authorities
    ]

    live_enabled = _ecourts_live_enabled()
    if live_enabled:
        ecourts_live_status = "available"
        ecourts_portal_note = (
            "Showing matching workspace matters, tracked eCourts cases, and Indian court records. "
            "Use Case Tracking for live CNR or case-number lookups across eCourts India."
        )
    else:
        ecourts_live_status = "provider_not_configured"
        ecourts_portal_note = (
            "Showing matching workspace matters, tracked eCourts bookmarks, and CaseOps's verified "
            "Indian court corpus. Live external eCourts party-name search requires an enabled "
            "eCourts provider integration (CaseOps never bypasses official eCourts CAPTCHAs)."
        )

    return RelatedMattersSearchResponse(
        query=cleaned,
        workspace_matters=workspace_results,
        tracked_cases=tracked_results,
        indian_court_records=indian_records,
        ecourts_live_status=ecourts_live_status,
        ecourts_portal_note=ecourts_portal_note,
    )


def _build_indian_court_record_probes(
    *,
    cleaned: str,
    pattern: str,
    is_pg: bool,
) -> list[object]:
    """Build bounded GIN-trigram-indexed filter clauses for ``authority_documents``.

    Production holds 800k+ judgments, so related-matter search must ONLY query
    the immutable expressions covered by existing ``pg_trgm`` GIN indexes
    (``ix_authority_documents_party_trgm``, ``ix_authority_documents_citation_trgm``,
    and ``ix_authority_documents_court_name_trgm``) — never unindexed ``summary``
    or ``case_number`` columns and never with SQL ``ORDER BY decision_date DESC``.
    """
    if is_pg and len(cleaned) < 3:
        return []

    party_expr = _indexed_search_text(
        AuthorityDocument.parties_json,
        AuthorityDocument.title,
    )
    citation_expr = _indexed_search_text(
        AuthorityDocument.case_reference,
        AuthorityDocument.neutral_citation,
    )
    clauses: list[object] = [party_expr.ilike(pattern, escape="\\")]

    folded = cleaned.casefold()
    looks_like_citation_or_docket = (
        any(ch.isdigit() for ch in cleaned)
        or "/" in cleaned
        or ":" in cleaned
        or "-" in cleaned
    )
    if not is_pg or looks_like_citation_or_docket:
        clauses.append(citation_expr.ilike(pattern, escape="\\"))

    if not is_pg or any(hint in folded for hint in _COURT_QUERY_HINTS):
        clauses.append(AuthorityDocument.court_name.ilike(pattern, escape="\\"))

    if not is_pg:
        clauses.append(AuthorityDocument.case_number.ilike(pattern, escape="\\"))

    return clauses


def _search_indexed_indian_court_records(
    session: Session,
    *,
    cleaned: str,
    pattern: str,
    limit: int,
) -> list[AuthorityDocument]:
    """Run bounded indexed trigram probes and hydrate metadata with deferred body text."""
    is_pg = _is_postgresql_session(session)
    probes = _build_indian_court_record_probes(
        cleaned=cleaned,
        pattern=pattern,
        is_pg=is_pg,
    )
    if not probes:
        return []

    probe_limit = max(limit * 2, 20)
    matched_ids: list[str] = []
    seen_ids: set[str] = set()
    for clause in probes:
        remaining = probe_limit - len(matched_ids)
        if remaining <= 0:
            break
        batch_ids = list(
            session.scalars(
                select(AuthorityDocument.id)
                .where(
                    AuthorityDocument.source_access_state == "available",
                    clause,
                )
                .limit(remaining)
            ).all()
        )
        for doc_id in batch_ids:
            if doc_id not in seen_ids:
                seen_ids.add(doc_id)
                matched_ids.append(doc_id)

    if not matched_ids:
        return []

    docs = list(
        session.scalars(
            select(AuthorityDocument)
            .options(
                defer(AuthorityDocument.document_text),
                raiseload(AuthorityDocument.chunks),
            )
            .where(AuthorityDocument.id.in_(matched_ids))
        ).all()
    )
    docs.sort(
        key=lambda doc: (doc.decision_date or date.min, doc.id),
        reverse=True,
    )
    return docs[:limit]
