"""Custom court cards, workspace active alerts, and cross-India search (MOM-002..004)."""

from __future__ import annotations

import re
from datetime import UTC, date, datetime, timedelta
from urllib.parse import quote_plus, urlparse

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
    MatterOutsideCounselAssignment,
    MatterStatus,
    MatterTag,
    MatterTagAssignment,
    OutsideCounsel,
    TrackedCase,
    TrackedCaseBookmark,
    TrackedCaseUpdate,
    WorkspaceAlertPartyAlias,
    WorkspaceAlertState,
)
from caseops_api.schemas.matters import (
    AddExternalCaseToWorkspaceRequest,
    AddExternalCaseToWorkspaceResponse,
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
    WorkspaceAlertActionRequest,
    WorkspaceAlertActionResponse,
    WorkspaceAlertPartyRuleCreateRequest,
    WorkspaceAlertPartyRuleListResponse,
    WorkspaceAlertPartyRuleRecord,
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
from caseops_api.services.court_registry import (
    list_court_registry,
    lookup_court_registry_entry,
)
from caseops_api.services.field_validation import (
    has_letter,
    validate_case_number,
    validate_meaningful_text,
    validate_person_or_org_name,
)
from caseops_api.services.matter_access import visible_matters_filter
from caseops_api.services.official_cause_lists import is_generic_court_portal_url
from caseops_api.services.session_context import SessionContext
from caseops_api.services.tenant_time import company_today

MAX_COURT_CARDS_PER_COMPANY = 50
_ACTIVE_ALERTS_SOURCE_CAP = 1000
_PENDING_MATTER_STATUSES = frozenset({"active", "on_hold"})
_DISPOSED_MATTER_STATUSES = frozenset({"disposed", "closed"})
_ALLOWED_SEARCH_STATUSES = frozenset(
    {"all", "pending", "active", "disposed", "intake", "closed", "on_hold"}
)
_ALLOWED_FORUM_HIERARCHIES = frozenset(
    {"supreme_court", "high_court", "district_court", "tribunal"}
)
_STRICT_CNR_RE = re.compile(r"^[A-Z]{4}[0-9]{12}$")
_CASE_NUM_YEAR_RE = re.compile(r"^\d{1,7}/\d{4}$")
_MALICIOUS_INPUT_RE = re.compile(
    r"(?:< ?/? ?(?:script|iframe|img|svg|object|embed|style|link|meta|body)\b"
    r"|(?:javascript|vbscript) ?:"
    r"|on(?:error|load|click|mouseover) ?="
    r"|['\"] ?(?:or|and) ?['\"]? ?\d+ ?= ?\d+"
    r"|; ?(?:drop|delete|truncate|alter|insert|update|exec)\b"
    r"|\bunion (?:all )?select\b|--$|/\*|\*/)",
    re.IGNORECASE,
)
_DUPLICATE_COURT_WORD_RE = re.compile(r"\bCourt\s+Court\b", re.IGNORECASE)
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


def is_authenticated_partner_api_url(url: str | None) -> bool:
    """Return True when URL points at an authenticated eCourtsIndia Partner API endpoint."""
    if not url:
        return False
    cleaned = url.strip()
    if not cleaned:
        return False
    lowered = cleaned.lower()
    if lowered.startswith("/api/partner/"):
        return True
    parsed = urlparse(cleaned)
    host = (parsed.hostname or "").lower()
    path = (parsed.path or "").lower()
    if "/api/partner/" in path:
        return True
    if host == "webapi.ecourtsindia.com" or host.endswith(".ecourtsindia.com"):
        return True
    configured_base = (get_settings().ecourtsindia_api_base_url or "").strip()
    if configured_base:
        configured_host = (urlparse(configured_base).hostname or "").lower()
        if configured_host and host == configured_host:
            return True
    return False


def safe_alert_source_url(
    raw_url: str | None,
    *,
    bookmark_id: str | None = None,
    update_id: str | None = None,
) -> str | None:
    """Never expose raw authenticated partner API URLs to browsers (BUG-04 2026-12-23)."""
    if not raw_url:
        return None
    cleaned = raw_url.strip()
    if not cleaned:
        return None
    if is_authenticated_partner_api_url(cleaned):
        if bookmark_id and update_id:
            return f"/api/case-tracking/bookmarks/{bookmark_id}/updates/{update_id}/source"
        return None
    if cleaned.startswith("/api/"):
        return cleaned
    if cleaned.startswith("https://"):
        return cleaned
    return None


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


def _norm_cnr(value: str | None) -> str:
    return "".join(ch for ch in (value or "").upper() if ch.isalnum())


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
        {(m.court_name or "").strip() for m in visible_matters if (m.court_name or "").strip()},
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
                "Keep at least one filter criterion (court name, forum level, or practice area)."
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


def _valid_alert_type(raw: str | None) -> str:
    allowed = {
        "new_order",
        "hearing_update",
        "related_matter",
        "court_update",
        "hearing_suggestion",
        "status_changed",
        "cause_list_update",
        "new_notice",
        "new_related_case",
    }
    cleaned = (raw or "").strip().lower()
    return cleaned if cleaned in allowed else "court_update"


def list_workspace_active_alerts(
    session: Session,
    *,
    context: SessionContext,
    limit: int = 30,
    offset: int = 0,
    q: str | None = None,
    court: str | None = None,
    state: str | None = None,
    event_type: str | None = None,
    matter_id: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    read_state: str = "all",
    include_dismissed: bool = False,
) -> WorkspaceActiveAlertsResponse:
    """Return Active Alerts Centre feed tied to actor-visible matters (MOM-003 & ENH-002)."""
    now = datetime.now(UTC)
    visible_matters = _load_visible_active_matters(session, context=context)
    # Include recently disposed visible matters so eCourts status_changed alerts stay visible.
    all_visible_matters = list(
        session.scalars(
            select(Matter)
            .where(
                Matter.company_id == context.company.id,
                visible_matters_filter(session, context=context),
            )
            .order_by(Matter.updated_at.desc(), Matter.id.desc())
        ).all()
    )
    matter_by_id = {m.id: m for m in all_visible_matters}
    live_enabled = _ecourts_live_enabled()
    source_note = (
        "Monitoring connected eCourts updates, official cause-list matches, orders, hearing "
        "changes, and workspace party matches on a 30-minute background cycle."
        if live_enabled
        else (
            "Monitoring workspace matters, court orders, official cause-list ingests, and "
            "tracked-case updates. Automated live eCourts polling activates when partner "
            "credentials are configured."
        )
    )
    if not matter_by_id:
        return WorkspaceActiveAlertsResponse(
            alerts=[],
            tracked_matter_count=0,
            ecourts_sync_enabled=live_enabled,
            unread_count=0,
            filtered_unread_count=0,
            total_count=0,
            offset=offset,
            limit=limit,
            has_more=False,
            last_checked_at=now,
            source_status_note=source_note,
        )

    visible_ids = list(matter_by_id.keys())

    # Load persisted alert states & party alias/mute rules for this tenant.
    state_rows = list(
        session.scalars(
            select(WorkspaceAlertState).where(WorkspaceAlertState.company_id == context.company.id)
        ).all()
    )
    state_by_key: dict[str, WorkspaceAlertState] = {row.alert_key: row for row in state_rows}

    party_rules = list(
        session.scalars(
            select(WorkspaceAlertPartyAlias).where(
                WorkspaceAlertPartyAlias.company_id == context.company.id,
                WorkspaceAlertPartyAlias.rule_kind.in_(("alias", "muted")),
            )
        ).all()
    )
    muted_tokens: set[str] = {
        row.normalized_alias for row in party_rules if row.rule_kind == "muted"
    }
    alias_to_canonical: dict[str, str] = {
        row.normalized_alias: row.canonical_party for row in party_rules if row.rule_kind == "alias"
    }

    alerts: list[WorkspaceActiveAlertRecord] = []
    seen_alert_ids: set[str] = set()

    # 1. Tracked-case eCourts updates linked strictly to visible workspace matters.
    bookmark_rows = list(
        session.execute(
            select(
                TrackedCaseBookmark.id,
                TrackedCaseBookmark.tracked_case_id,
                TrackedCaseBookmark.matter_id,
            ).where(
                TrackedCaseBookmark.company_id == context.company.id,
                TrackedCaseBookmark.is_archived.is_(False),
                TrackedCaseBookmark.matter_id.in_(visible_ids),
            )
        ).all()
    )
    tracked_case_to_matter_ids: dict[str, list[str]] = {}
    tracked_case_to_bookmark_id: dict[str, str] = {}
    tracked_matter_ids: set[str] = set()
    for bm_id, tc_id, m_id in bookmark_rows:
        if m_id is None or m_id not in matter_by_id:
            continue
        tracked_matter_ids.add(m_id)
        tracked_case_to_bookmark_id.setdefault(tc_id, bm_id)
        tracked_case_to_matter_ids.setdefault(tc_id, [])
        if m_id not in tracked_case_to_matter_ids[tc_id]:
            tracked_case_to_matter_ids[tc_id].append(m_id)

    seen_order_keys: set[tuple[str, str]] = set()
    partner_url_to_proxy: dict[tuple[str, str], str] = {}
    if tracked_case_to_matter_ids:
        tc_updates = list(
            session.scalars(
                select(TrackedCaseUpdate)
                .where(
                    TrackedCaseUpdate.company_id == context.company.id,
                    TrackedCaseUpdate.tracked_case_id.in_(list(tracked_case_to_matter_ids.keys())),
                )
                .order_by(TrackedCaseUpdate.created_at.desc(), TrackedCaseUpdate.id.desc())
                .limit(_ACTIVE_ALERTS_SOURCE_CAP)
            ).all()
        )
        for upd in tc_updates:
            linked_m_ids = tracked_case_to_matter_ids.get(upd.tracked_case_id, [])
            if not linked_m_ids:
                continue
            matter = matter_by_id[linked_m_ids[0]]
            bookmark_id = tracked_case_to_bookmark_id.get(upd.tracked_case_id)
            raw_type = (upd.update_type or "").strip().lower()
            if "order" in raw_type or "judgment" in raw_type:
                alert_type = "new_order"
                severity = "high"
                seen_order_keys.add((matter.id, _norm_token(upd.title)))
            elif "hearing" in raw_type:
                alert_type = "hearing_update"
                severity = "high"
            elif "status" in raw_type:
                alert_type = "status_changed"
                severity = "high"
            else:
                alert_type = "court_update"
                severity = "medium"
            alert_id = f"tc-update:{upd.id}"
            seen_alert_ids.add(alert_id)
            st = state_by_key.get(alert_id)
            summary_text = (upd.summary or "").strip() or (
                f"eCourts update on {matter.court_name or 'tracked court'}"
                + (f" (hearing {upd.hearing_date.isoformat()})" if upd.hearing_date else "")
            )
            proxied_source_url = safe_alert_source_url(
                upd.source_url,
                bookmark_id=bookmark_id,
                update_id=upd.id,
            )
            if upd.source_url and proxied_source_url and proxied_source_url.startswith("/api/"):
                for linked_mid in linked_m_ids:
                    partner_url_to_proxy.setdefault(
                        (linked_mid, upd.source_url.strip()),
                        proxied_source_url,
                    )
            alerts.append(
                WorkspaceActiveAlertRecord(
                    id=alert_id,
                    alert_type=alert_type,
                    severity=severity,
                    title=upd.title,
                    summary=summary_text[:320],
                    matter_id=matter.id,
                    matter_code=matter.matter_code,
                    matter_title=matter.title,
                    court_name=matter.court_name,
                    case_number=matter.case_number,
                    cnr_number=matter.cnr_number,
                    matched_party=matter.client_name or matter.opposing_party,
                    match_confidence="confirmed",
                    match_reason="Tracked case linked directly to workspace matter",
                    source="ecourts",
                    source_name="eCourts India",
                    source_url=proxied_source_url,
                    order_pdf_url=proxied_source_url if alert_type == "new_order" else None,
                    occurred_at=_as_utc(upd.created_at),
                    last_checked_at=now,
                    is_read=bool(st.is_read) if st else False,
                    acknowledged_at=st.acknowledged_at if st else None,
                    dismissed_at=st.dismissed_at if st else None,
                    href=f"/app/matters/{matter.id}",
                )
            )

    # 2. Recent court orders on visible matters (last 45 days).
    recent_cutoff = now - timedelta(days=45)
    recent_orders = list(
        session.scalars(
            select(MatterCourtOrder)
            .where(
                MatterCourtOrder.matter_id.in_(visible_ids),
                MatterCourtOrder.created_at >= recent_cutoff,
            )
            .order_by(MatterCourtOrder.order_date.desc(), MatterCourtOrder.created_at.desc())
            .limit(_ACTIVE_ALERTS_SOURCE_CAP)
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
        alert_id = f"court-order:{order.id}"
        seen_alert_ids.add(alert_id)
        st = state_by_key.get(alert_id)
        raw_ref = (order.source_reference or "").strip()
        source_link = (
            partner_url_to_proxy.get((matter.id, raw_ref))
            or safe_alert_source_url(raw_ref)
            if raw_ref
            else None
        )
        alerts.append(
            WorkspaceActiveAlertRecord(
                id=alert_id,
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
                case_number=matter.case_number,
                cnr_number=matter.cnr_number,
                matched_party=matter.client_name or matter.opposing_party,
                match_confidence="confirmed",
                match_reason=f"Court order recorded for {matter.matter_code}",
                source="ecourts" if order_source == "ecourts" else "court_order",
                source_name=order.source or "Court Order",
                source_url=source_link,
                order_pdf_url=source_link,
                occurred_at=_as_utc(order.created_at),
                last_checked_at=now,
                is_read=bool(st.is_read) if st else False,
                acknowledged_at=st.acknowledged_at if st else None,
                dismissed_at=st.dismissed_at if st else None,
                # ENH-002 fix: /orders does not exist; hearings tab hosts orders/proceedings.
                href=f"/app/matters/{matter.id}/hearings",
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
            .limit(_ACTIVE_ALERTS_SOURCE_CAP)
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
        alert_id = f"hearing-suggestion:{suggestion.id}"
        seen_alert_ids.add(alert_id)
        st = state_by_key.get(alert_id)
        alerts.append(
            WorkspaceActiveAlertRecord(
                id=alert_id,
                alert_type="hearing_suggestion",
                severity="high",
                title=f"Proposed hearing date: {suggestion.suggested_date.isoformat()}",
                summary=(suggestion.reason or default_reason)[:320],
                matter_id=matter.id,
                matter_code=matter.matter_code,
                matter_title=matter.title,
                court_name=matter.court_name,
                case_number=matter.case_number,
                cnr_number=matter.cnr_number,
                matched_party=matter.client_name or matter.opposing_party,
                match_confidence="confirmed",
                match_reason=f"Hearing date change detected via {suggestion.source}",
                source="ecourts" if "track" in (suggestion.source or "").lower() else "workspace",
                source_name=suggestion.source,
                occurred_at=_as_utc(suggestion.created_at),
                last_checked_at=now,
                is_read=bool(st.is_read) if st else False,
                acknowledged_at=st.acknowledged_at if st else None,
                dismissed_at=st.dismissed_at if st else None,
                href=f"/app/matters/{matter.id}/hearings",
            )
        )

    # 4. Persisted standalone WorkspaceAlertState rows (status/cause-list/related/notice).
    for row in state_rows:
        if row.alert_key in seen_alert_ids:
            continue
        if row.matter_id is not None and row.matter_id not in matter_by_id:
            # Never disclose alerts anchored to ethical-walled / hidden matters.
            continue
        matter = matter_by_id.get(row.matter_id) if row.matter_id else None
        ev_type = _valid_alert_type(row.event_type)
        src: str = (
            "official_cause_list"
            if ev_type == "cause_list_update"
            else (
                "ecourts" if (row.source_name or "").lower().startswith("ecourt") else "workspace"
            )
        )
        effective_court = row.court_name or (matter.court_name if matter else None)
        if ev_type == "cause_list_update":
            cl_params: list[str] = []
            if row.event_date is not None:
                cl_params.append(f"date={row.event_date.isoformat()}")
            if effective_court:
                cl_params.append(f"court={quote_plus(effective_court)}")
            href = f"/app/cause-list?{'&'.join(cl_params)}" if cl_params else "/app/cause-list"
        else:
            href = f"/app/matters/{matter.id}" if matter else "/app/matters"

        raw_row_url = (row.source_url or "").strip()
        raw_pdf_url = (row.order_pdf_url or "").strip()
        resolved_row_url = (
            (
                partner_url_to_proxy.get((matter.id, raw_row_url))
                if matter is not None and raw_row_url
                else None
            )
            or safe_alert_source_url(raw_row_url)
            if raw_row_url
            else None
        )
        resolved_pdf_url = (
            (
                partner_url_to_proxy.get((matter.id, raw_pdf_url))
                if matter is not None and raw_pdf_url
                else None
            )
            or safe_alert_source_url(raw_pdf_url)
            if raw_pdf_url
            else None
        )
        # BUG-03 (2026-12-23): Strip generic court landing pages from cause-list alerts
        # (including legacy persisted rows) so clicking Source never redirects to an
        # unrelated court homepage like delhihighcourt.nic.in/web/cause-lists.
        if ev_type == "cause_list_update" and is_generic_court_portal_url(resolved_row_url):
            resolved_row_url = None
        if ev_type == "cause_list_update" and is_generic_court_portal_url(resolved_pdf_url):
            resolved_pdf_url = None

        raw_summary = (row.summary or row.title)[:320]
        cleaned_summary = _DUPLICATE_COURT_WORD_RE.sub("Court", raw_summary)
        alerts.append(
            WorkspaceActiveAlertRecord(
                id=row.alert_key,
                alert_type=ev_type,
                severity="high"
                if ev_type in {"status_changed", "cause_list_update", "new_order"}
                else "medium",
                title=row.title,
                summary=cleaned_summary,
                matter_id=matter.id if matter else None,
                matter_code=matter.matter_code if matter else None,
                matter_title=matter.title if matter else None,
                court_name=effective_court,
                forum_state=row.forum_state,
                case_number=row.case_number or (matter.case_number if matter else None),
                cnr_number=row.cnr_number or (matter.cnr_number if matter else None),
                matched_party=row.matched_party,
                match_confidence="possible" if row.match_confidence == "possible" else "confirmed",
                match_reason=row.match_reason,
                source=src,
                source_name=row.source_name,
                source_url=resolved_row_url,
                order_pdf_url=resolved_pdf_url,
                occurred_at=_as_utc(row.created_at),
                last_checked_at=_as_utc(row.last_checked_at or row.updated_at),
                is_read=bool(row.is_read),
                acknowledged_at=row.acknowledged_at,
                dismissed_at=row.dismissed_at,
                href=href,
            )
        )
        seen_alert_ids.add(row.alert_key)

    # 5. Related workspace matters sharing client, opposing party, verified alias, or CNR.
    by_client: dict[str, list[Matter]] = {}
    by_opposing: dict[str, list[Matter]] = {}
    by_cnr: dict[str, list[Matter]] = {}
    for matter in visible_matters:
        if matter.client_name and len(_norm_token(matter.client_name)) >= 3:
            key = _norm_token(
                alias_to_canonical.get(_norm_token(matter.client_name), matter.client_name)
            )
            by_client.setdefault(key, []).append(matter)
        if matter.opposing_party and len(_norm_token(matter.opposing_party)) >= 3:
            key = _norm_token(
                alias_to_canonical.get(_norm_token(matter.opposing_party), matter.opposing_party)
            )
            by_opposing.setdefault(key, []).append(matter)
        if matter.cnr_number and len(_norm_token(matter.cnr_number)) >= 8:
            by_cnr.setdefault(_norm_cnr(matter.cnr_number), []).append(matter)

    related_cutoff = now - timedelta(days=30)
    seen_related_matter_ids: set[str] = set()
    for matter in visible_matters:
        if _as_utc(matter.created_at) < related_cutoff:
            continue
        if matter.id in seen_related_matter_ids:
            continue
        peers: list[tuple[str, str, str, Matter]] = []
        if matter.cnr_number:
            for peer in by_cnr.get(_norm_cnr(matter.cnr_number), []):
                if peer.id != matter.id:
                    peers.append(
                        (
                            "confirmed",
                            matter.cnr_number,
                            f"Exact CNR match ({matter.cnr_number})",
                            peer,
                        )
                    )
        if matter.opposing_party:
            opp_key = _norm_token(
                alias_to_canonical.get(_norm_token(matter.opposing_party), matter.opposing_party)
            )
            for peer in by_opposing.get(opp_key, []):
                if peer.id != matter.id:
                    conf = (
                        "confirmed"
                        if _norm_token(matter.opposing_party) == _norm_token(peer.opposing_party)
                        or _norm_token(matter.opposing_party) in alias_to_canonical
                        else "possible"
                    )
                    peers.append(
                        (
                            conf,
                            matter.opposing_party,
                            f"Shared opposing party ({matter.opposing_party})",
                            peer,
                        )
                    )
        if matter.client_name:
            cli_key = _norm_token(
                alias_to_canonical.get(_norm_token(matter.client_name), matter.client_name)
            )
            for peer in by_client.get(cli_key, []):
                if peer.id != matter.id:
                    conf = (
                        "confirmed"
                        if _norm_token(matter.client_name) == _norm_token(peer.client_name)
                        or _norm_token(matter.client_name) in alias_to_canonical
                        else "possible"
                    )
                    peers.append(
                        (conf, matter.client_name, f"Shared client ({matter.client_name})", peer)
                    )
        if not peers:
            continue
        confidence, matched_party, reason_label, peer = peers[0]
        seen_related_matter_ids.add(matter.id)
        alert_id = f"related-matter:{matter.id}:{peer.id}"
        if alert_id in seen_alert_ids:
            continue
        st = state_by_key.get(alert_id)
        rel_summary = (
            f"{matter.title} is connected to {peer.matter_code} ({peer.title}) via {reason_label}."
        )
        alerts.append(
            WorkspaceActiveAlertRecord(
                id=alert_id,
                alert_type="related_matter",
                severity="info",
                title=f"Related matter identified: {matter.matter_code}",
                summary=rel_summary[:320],
                matter_id=matter.id,
                matter_code=matter.matter_code,
                matter_title=matter.title,
                court_name=matter.court_name,
                case_number=matter.case_number,
                cnr_number=matter.cnr_number,
                matched_party=matched_party,
                match_confidence="possible" if confidence == "possible" else "confirmed",
                match_reason=reason_label,
                source="workspace",
                source_name="CaseOps Workspace",
                occurred_at=_as_utc(matter.created_at),
                last_checked_at=now,
                is_read=bool(st.is_read) if st else False,
                acknowledged_at=st.acknowledged_at if st else None,
                dismissed_at=st.dismissed_at if st else None,
                href=f"/app/matters/{matter.id}",
            )
        )
        seen_alert_ids.add(alert_id)

    # Apply mute rules & Active Alerts Centre filters over the full dataset (BUG-05).
    filtered: list[WorkspaceActiveAlertRecord] = []
    q_norm = _norm_token(q)
    court_norm = _norm_token(court)
    state_norm = _norm_token(state)
    ev_norm = _norm_token(event_type)
    rs_norm = _norm_token(read_state or "all")
    global_unread_count = 0

    for alert in alerts:
        party_norm = _norm_token(alert.matched_party)
        case_norm = _norm_token(alert.case_number)
        cnr_norm = _norm_token(alert.cnr_number)
        is_muted = bool(
            (party_norm and party_norm in muted_tokens)
            or (case_norm and case_norm in muted_tokens)
            or (cnr_norm and cnr_norm in muted_tokens)
        )
        alert.is_muted = is_muted
        if (
            not is_muted
            and alert.dismissed_at is None
            and not alert.is_read
            and (not matter_id or alert.matter_id == matter_id)
        ):
            global_unread_count += 1
        if is_muted and rs_norm != "muted":
            continue
        if alert.dismissed_at is not None and not include_dismissed and rs_norm != "dismissed":
            continue
        if rs_norm == "unread" and alert.is_read:
            continue
        if rs_norm == "read" and not alert.is_read:
            continue
        if rs_norm == "acknowledged" and alert.acknowledged_at is None:
            continue
        if rs_norm == "dismissed" and alert.dismissed_at is None:
            continue
        if matter_id and alert.matter_id != matter_id:
            continue
        if ev_norm and ev_norm != "all" and alert.alert_type != ev_norm:
            continue
        if court_norm and court_norm not in _norm_token(alert.court_name):
            continue
        if state_norm and state_norm not in _norm_token(alert.forum_state or alert.court_name):
            continue
        if date_from is not None and alert.occurred_at.date() < date_from:
            continue
        if date_to is not None and alert.occurred_at.date() > date_to:
            continue
        if q_norm:
            haystack = _norm_token(
                " ".join(
                    [
                        alert.title,
                        alert.summary,
                        alert.matter_code or "",
                        alert.matter_title or "",
                        alert.matched_party or "",
                        alert.court_name or "",
                        alert.case_number or "",
                        alert.cnr_number or "",
                        alert.match_reason or "",
                    ]
                )
            )
            if q_norm not in haystack:
                continue
        filtered.append(alert)

    filtered.sort(key=lambda item: (item.occurred_at, item.id), reverse=True)
    filtered_unread_count = sum(1 for a in filtered if not a.is_read and a.dismissed_at is None)
    safe_offset = max(0, offset)
    page = filtered[safe_offset : safe_offset + limit]
    return WorkspaceActiveAlertsResponse(
        alerts=page,
        tracked_matter_count=len(tracked_matter_ids),
        ecourts_sync_enabled=live_enabled,
        unread_count=global_unread_count,
        filtered_unread_count=filtered_unread_count,
        total_count=len(filtered),
        offset=safe_offset,
        limit=limit,
        has_more=(safe_offset + len(page)) < len(filtered),
        last_checked_at=now,
        source_status_note=source_note,
    )


def perform_workspace_alert_action(
    session: Session,
    *,
    context: SessionContext,
    alert_key: str,
    payload: WorkspaceAlertActionRequest,
) -> WorkspaceAlertActionResponse:
    """Persist read/unread, acknowledge, dismiss, restore, or mute on an Active Alert (ENH-002)."""
    cleaned_key = alert_key.strip()[:240]
    if not cleaned_key:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Alert key is required.",
        )

    now = datetime.now(UTC)
    row = session.scalar(
        select(WorkspaceAlertState).where(
            WorkspaceAlertState.company_id == context.company.id,
            WorkspaceAlertState.alert_key == cleaned_key,
        )
    )
    if row is None:
        safe_matter_id: str | None = None
        if payload.matter_id:
            visible = session.scalar(
                select(Matter.id).where(
                    Matter.id == payload.matter_id,
                    Matter.company_id == context.company.id,
                    visible_matters_filter(session, context=context),
                )
            )
            safe_matter_id = visible
        row = WorkspaceAlertState(
            company_id=context.company.id,
            alert_key=cleaned_key,
            event_type=_valid_alert_type(payload.event_type),
            matter_id=safe_matter_id,
            title=(payload.title or f"Alert {cleaned_key}")[:300],
            matched_party=payload.matched_party[:255] if payload.matched_party else None,
            court_name=payload.court_name[:255] if payload.court_name else None,
            case_number=payload.case_number[:160] if payload.case_number else None,
            cnr_number=payload.cnr_number[:64] if payload.cnr_number else None,
            last_checked_at=now,
        )
        session.add(row)
        session.flush()

    muted_rule_id: str | None = None
    if payload.action == "mark_read":
        row.is_read = True
    elif payload.action == "mark_unread":
        row.is_read = False
    elif payload.action == "acknowledge":
        row.is_read = True
        row.acknowledged_at = now
        row.acknowledged_by_membership_id = context.membership.id
    elif payload.action == "dismiss":
        row.is_read = True
        row.dismissed_at = now
        row.dismissed_by_membership_id = context.membership.id
    elif payload.action == "restore":
        row.dismissed_at = None
        row.dismissed_by_membership_id = None
    elif payload.action == "mute_party":
        target_label = (
            payload.matched_party
            or row.matched_party
            or payload.case_number
            or row.case_number
            or payload.cnr_number
            or row.cnr_number
            or ""
        ).strip()
        if not target_label:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Provide a party name, case number, or CNR to mute.",
            )
        norm_alias = _norm_token(target_label)
        existing_rule = session.scalar(
            select(WorkspaceAlertPartyAlias).where(
                WorkspaceAlertPartyAlias.company_id == context.company.id,
                WorkspaceAlertPartyAlias.normalized_alias == norm_alias,
                WorkspaceAlertPartyAlias.rule_kind == "muted",
            )
        )
        if existing_rule is None:
            existing_rule = WorkspaceAlertPartyAlias(
                company_id=context.company.id,
                matter_id=row.matter_id,
                rule_kind="muted",
                canonical_party=target_label[:255],
                alias_name=target_label[:255],
                normalized_alias=norm_alias[:255],
                created_by_membership_id=context.membership.id,
            )
            session.add(existing_rule)
            session.flush()
        muted_rule_id = existing_rule.id
        row.is_read = True

    row.updated_at = now
    session.add(row)
    record_from_context(
        session,
        context,
        action=f"workspace_alert.{payload.action}",
        target_type="workspace_alert_state",
        target_id=row.id,
        matter_id=row.matter_id,
        metadata={
            "alert_key": cleaned_key,
            "action": payload.action,
            "muted_rule_id": muted_rule_id,
        },
    )
    session.commit()
    updated_unread_count = list_workspace_active_alerts(
        session,
        context=context,
        limit=1,
    ).unread_count
    return WorkspaceAlertActionResponse(
        alert_key=cleaned_key,
        action=payload.action,
        is_read=bool(row.is_read),
        acknowledged_at=row.acknowledged_at,
        dismissed_at=row.dismissed_at,
        muted_rule_id=muted_rule_id,
        unread_count=updated_unread_count,
    )


def list_workspace_alert_party_rules(
    session: Session,
    *,
    context: SessionContext,
) -> WorkspaceAlertPartyRuleListResponse:
    rows = list(
        session.scalars(
            select(WorkspaceAlertPartyAlias)
            .where(
                WorkspaceAlertPartyAlias.company_id == context.company.id,
                WorkspaceAlertPartyAlias.rule_kind.in_(("alias", "muted")),
            )
            .order_by(WorkspaceAlertPartyAlias.created_at.desc())
        ).all()
    )
    return WorkspaceAlertPartyRuleListResponse(
        rules=[
            WorkspaceAlertPartyRuleRecord(
                id=r.id,
                matter_id=r.matter_id,
                rule_kind="muted" if r.rule_kind == "muted" else "alias",
                canonical_party=r.canonical_party,
                alias_name=r.alias_name,
                created_at=_as_utc(r.created_at),
            )
            for r in rows
        ]
    )


def create_workspace_alert_party_rule(
    session: Session,
    *,
    context: SessionContext,
    payload: WorkspaceAlertPartyRuleCreateRequest,
) -> WorkspaceAlertPartyRuleRecord:
    norm_alias = _norm_token(payload.alias_name)
    existing = session.scalar(
        select(WorkspaceAlertPartyAlias).where(
            WorkspaceAlertPartyAlias.company_id == context.company.id,
            WorkspaceAlertPartyAlias.normalized_alias == norm_alias,
            WorkspaceAlertPartyAlias.rule_kind == payload.rule_kind,
        )
    )
    if existing is not None:
        return WorkspaceAlertPartyRuleRecord(
            id=existing.id,
            matter_id=existing.matter_id,
            rule_kind="muted" if existing.rule_kind == "muted" else "alias",
            canonical_party=existing.canonical_party,
            alias_name=existing.alias_name,
            created_at=_as_utc(existing.created_at),
        )
    rule = WorkspaceAlertPartyAlias(
        company_id=context.company.id,
        matter_id=payload.matter_id,
        rule_kind=payload.rule_kind,
        canonical_party=payload.canonical_party.strip()[:255],
        alias_name=payload.alias_name.strip()[:255],
        normalized_alias=norm_alias[:255],
        created_by_membership_id=context.membership.id,
    )
    session.add(rule)
    session.flush()
    record_from_context(
        session,
        context,
        action="workspace_alert.party_rule_created",
        target_type="workspace_alert_party_alias",
        target_id=rule.id,
        matter_id=rule.matter_id,
        metadata={
            "rule_kind": rule.rule_kind,
            "canonical_party": rule.canonical_party,
            "alias_name": rule.alias_name,
        },
    )
    session.commit()
    return WorkspaceAlertPartyRuleRecord(
        id=rule.id,
        matter_id=rule.matter_id,
        rule_kind="muted" if rule.rule_kind == "muted" else "alias",
        canonical_party=rule.canonical_party,
        alias_name=rule.alias_name,
        created_at=_as_utc(rule.created_at),
    )


def delete_workspace_alert_party_rule(
    session: Session,
    *,
    context: SessionContext,
    rule_id: str,
) -> None:
    rule = session.scalar(
        select(WorkspaceAlertPartyAlias).where(
            WorkspaceAlertPartyAlias.id == rule_id,
            WorkspaceAlertPartyAlias.company_id == context.company.id,
        )
    )
    if rule is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Alert party rule not found.",
        )
    record_from_context(
        session,
        context,
        action="workspace_alert.party_rule_deleted",
        target_type="workspace_alert_party_alias",
        target_id=rule.id,
        metadata={"rule_kind": rule.rule_kind, "alias_name": rule.alias_name},
    )
    session.delete(rule)
    session.commit()


def _reject_malicious_payload(value: str, *, field_label: str) -> None:
    normalized = " ".join(value.split())
    if _MALICIOUS_INPUT_RE.search(normalized):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"{field_label} contains unsupported script, HTML, or SQL syntax.",
        )


def _validate_search_query_text(value: str, *, field_label: str = "Search query") -> str:
    cleaned = value.strip()
    if not cleaned:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"{field_label} cannot contain only spaces.",
        )
    if len(cleaned) < 2:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"{field_label} must be at least 2 characters.",
        )
    if len(cleaned) > 200:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"{field_label} must be at most 200 characters.",
        )
    _reject_malicious_payload(cleaned, field_label=field_label)
    if _CASE_NUM_YEAR_RE.match(cleaned):
        return cleaned
    if not has_letter(cleaned):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=(
                f"{field_label} must contain letters (or a valid case number like 101/2026) "
                "and cannot be only special characters or symbols."
            ),
        )
    try:
        validated = validate_meaningful_text(
            cleaned,
            field_label=field_label,
            required=True,
            min_length=2,
            max_length=200,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc
    assert validated is not None
    return validated


def _validate_related_search_params(
    session: Session,
    *,
    today: date,
    q: str | None,
    forum_hierarchy: str | None,
    state: str | None,
    court_name: str | None,
    bench_name: str | None,
    case_type: str | None,
    case_number: str | None,
    case_year: int | None,
    cnr_number: str | None,
    party_name: str | None,
    advocate_name: str | None,
    status_filter: str | None,
) -> dict[str, object]:
    """Validate every Search Related Matters field before executing queries (BUG-06 2026-12-23)."""
    max_year = today.year + 1

    # Detect explicit whitespace-only values when the user typed spaces into a field.
    if q is not None and q != "" and not q.strip():
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Search query cannot contain only spaces.",
        )
    if party_name is not None and party_name != "" and not party_name.strip():
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Party name cannot contain only spaces.",
        )
    if advocate_name is not None and advocate_name != "" and not advocate_name.strip():
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Advocate name cannot contain only spaces.",
        )
    if case_number is not None and case_number != "" and not case_number.strip():
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Case number cannot contain only spaces.",
        )
    if cnr_number is not None and cnr_number != "" and not cnr_number.strip():
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="CNR number cannot contain only spaces.",
        )

    cleaned_q: str | None = None
    if q and q.strip():
        cleaned_q = _validate_search_query_text(q, field_label="Case name, party, CNR, or keyword")

    cleaned_hierarchy = (forum_hierarchy or "").strip().lower() or None
    if cleaned_hierarchy and cleaned_hierarchy not in _ALLOWED_FORUM_HIERARCHIES:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=(
                "Select a valid court hierarchy (Supreme Court, High Court, "
                "District Court, or Tribunal)."
            ),
        )

    cleaned_state: str | None = None
    if state and state.strip():
        _reject_malicious_payload(state.strip(), field_label="State")
        try:
            cleaned_state = validate_meaningful_text(
                state, field_label="State", required=True, min_length=2, max_length=120
            )
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)
            ) from exc

    cleaned_court: str | None = None
    if court_name and court_name.strip():
        _reject_malicious_payload(court_name.strip(), field_label="Court / Tribunal")
        try:
            cleaned_court = validate_meaningful_text(
                court_name,
                field_label="Court / Tribunal",
                required=True,
                min_length=2,
                max_length=255,
            )
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)
            ) from exc

    cleaned_bench: str | None = None
    if bench_name and bench_name.strip():
        _reject_malicious_payload(bench_name.strip(), field_label="Bench")
        try:
            cleaned_bench = validate_meaningful_text(
                bench_name, field_label="Bench", required=True, min_length=2, max_length=255
            )
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)
            ) from exc

    # Cross-validate court / hierarchy / state combination against the court registry.
    reg_entry: dict[str, object] | None = None
    if cleaned_court:
        full_reg = list_court_registry(session)
        all_courts = full_reg.get("courts") if isinstance(full_reg, dict) else []
        matched_any = None
        if isinstance(all_courts, list):
            for row in all_courts:
                if (
                    isinstance(row, dict)
                    and _norm_token(str(row.get("court_name") or "")) == _norm_token(cleaned_court)
                ):
                    matched_any = row
                    break
        if matched_any is not None:
            reg_entry = matched_any
            matched_hierarchy = str(matched_any.get("forum_hierarchy") or "")
            if cleaned_hierarchy and matched_hierarchy != cleaned_hierarchy:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail=(
                        f"{cleaned_court} does not belong to the selected court hierarchy. "
                        "Select a matching court hierarchy or court."
                    ),
                )
            entry_state = str(matched_any.get("state") or "")
            if (
                cleaned_state
                and _norm_token(entry_state) not in {"all india", _norm_token(cleaned_state)}
            ):
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail=(
                        f"{cleaned_court} is not located in {cleaned_state}. "
                        "Select a matching state or court."
                    ),
                )
        else:
            reg_entry = lookup_court_registry_entry(
                session, court_name=cleaned_court, forum_hierarchy=cleaned_hierarchy
            )
    elif cleaned_hierarchy:
        reg_entry = lookup_court_registry_entry(session, forum_hierarchy=cleaned_hierarchy)

    cleaned_case_type: str | None = None
    if case_type and case_type.strip():
        raw_ct = case_type.strip()
        _reject_malicious_payload(raw_ct, field_label="Case type")
        if not cleaned_court and not cleaned_hierarchy:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Select a court or court hierarchy before filtering by case type.",
            )
        try:
            cleaned_case_type = validate_meaningful_text(
                raw_ct, field_label="Case type", required=True, min_length=2, max_length=80
            )
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)
            ) from exc
        if reg_entry is not None:
            allowed_types = reg_entry.get("case_types")
            if isinstance(allowed_types, list) and allowed_types:
                allowed_norm = {_norm_token(str(ct)) for ct in allowed_types}
                if _norm_token(cleaned_case_type) not in allowed_norm:
                    raise HTTPException(
                        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                        detail=(
                            f"Case type '{cleaned_case_type}' is not supported for "
                            f"{cleaned_court or cleaned_hierarchy}. Select an applicable case type."
                        ),
                    )

    cleaned_case_number: str | None = None
    if case_number and case_number.strip():
        _reject_malicious_payload(case_number.strip(), field_label="Case number")
        try:
            cleaned_case_number = validate_case_number(case_number, field_label="Case number")
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)
            ) from exc

    if case_year is not None and not (1900 <= case_year <= max_year):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"Case year must be a valid four-digit year between 1900 and {max_year}.",
        )

    cleaned_cnr: str | None = None
    if cnr_number and cnr_number.strip():
        _reject_malicious_payload(cnr_number.strip(), field_label="CNR number")
        compact_cnr = re.sub(r"[\s\-]", "", cnr_number.strip().upper())
        if not _STRICT_CNR_RE.match(compact_cnr):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=(
                    "CNR number must be a valid 16-character eCourts CNR "
                    "(4 letters followed by 12 digits, e.g. DLHC010317282019)."
                ),
            )
        cleaned_cnr = compact_cnr

    cleaned_party: str | None = None
    if party_name and party_name.strip():
        _reject_malicious_payload(party_name.strip(), field_label="Party name")
        try:
            cleaned_party = validate_person_or_org_name(
                party_name,
                field_label="Party name",
                required=True,
                min_length=2,
                max_length=200,
            )
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)
            ) from exc

    cleaned_advocate: str | None = None
    if advocate_name and advocate_name.strip():
        _reject_malicious_payload(advocate_name.strip(), field_label="Advocate name")
        try:
            cleaned_advocate = validate_person_or_org_name(
                advocate_name,
                field_label="Advocate name",
                required=True,
                min_length=2,
                max_length=200,
            )
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)
            ) from exc

    cleaned_status = (status_filter or "").strip().lower() or None
    if cleaned_status and cleaned_status not in _ALLOWED_SEARCH_STATUSES:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=(
                "Select a valid status option "
                "(All, Pending, Active, Disposed, Intake, or Closed)."
            ),
        )

    structured_parts = [
        part
        for part in (
            cleaned_cnr,
            " ".join(
                str(p)
                for p in (cleaned_case_type, cleaned_case_number, case_year)
                if p is not None and str(p).strip()
            ).strip()
            or None,
            cleaned_party,
            cleaned_advocate,
            cleaned_court,
        )
        if part and str(part).strip()
    ]
    effective_query = cleaned_q or " ".join(str(p).strip() for p in structured_parts[:2]).strip()
    if len(effective_query) < 2:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Enter at least 2 characters or select court-wise case search fields.",
        )

    return {
        "q": cleaned_q,
        "effective_query": effective_query,
        "forum_hierarchy": cleaned_hierarchy,
        "state": cleaned_state,
        "court_name": cleaned_court,
        "bench_name": cleaned_bench,
        "case_type": cleaned_case_type,
        "case_number": cleaned_case_number,
        "case_year": case_year,
        "cnr_number": cleaned_cnr,
        "party_name": cleaned_party,
        "advocate_name": cleaned_advocate,
        "status_filter": cleaned_status,
        "reg_entry": reg_entry,
    }


def search_related_matters_across_india(
    session: Session,
    *,
    context: SessionContext,
    q: str | None = None,
    limit: int = 25,
    forum_hierarchy: str | None = None,
    state: str | None = None,
    court_name: str | None = None,
    bench_name: str | None = None,
    case_type: str | None = None,
    case_number: str | None = None,
    case_year: int | None = None,
    cnr_number: str | None = None,
    party_name: str | None = None,
    advocate_name: str | None = None,
    status_filter: str | None = None,
) -> RelatedMattersSearchResponse:
    """Search workspace matters, tracked eCourts cases, and Indian court records (ENH-001)."""
    now = datetime.now(UTC)
    validated = _validate_related_search_params(
        session,
        today=company_today(context.company),
        q=q,
        forum_hierarchy=forum_hierarchy,
        state=state,
        court_name=court_name,
        bench_name=bench_name,
        case_type=case_type,
        case_number=case_number,
        case_year=case_year,
        cnr_number=cnr_number,
        party_name=party_name,
        advocate_name=advocate_name,
        status_filter=status_filter,
    )
    cleaned = str(validated["effective_query"])
    q_clean = validated["q"] if isinstance(validated["q"], str) else None
    forum_hierarchy = (
        validated["forum_hierarchy"] if isinstance(validated["forum_hierarchy"], str) else None
    )
    state = validated["state"] if isinstance(validated["state"], str) else None
    court_name = validated["court_name"] if isinstance(validated["court_name"], str) else None
    bench_name = validated["bench_name"] if isinstance(validated["bench_name"], str) else None
    case_type = validated["case_type"] if isinstance(validated["case_type"], str) else None
    case_number = validated["case_number"] if isinstance(validated["case_number"], str) else None
    case_year = validated["case_year"] if isinstance(validated["case_year"], int) else None
    cnr_number = validated["cnr_number"] if isinstance(validated["cnr_number"], str) else None
    party_name = validated["party_name"] if isinstance(validated["party_name"], str) else None
    advocate_name = (
        validated["advocate_name"] if isinstance(validated["advocate_name"], str) else None
    )
    status_filter = (
        validated["status_filter"] if isinstance(validated["status_filter"], str) else None
    )

    pattern = f"%{_escape_like(q_clean or cleaned)}%"
    visible_clause = visible_matters_filter(session, context=context)

    # Load visible matters for duplicate detection across search results.
    all_visible = _load_visible_active_matters(session, context=context)
    matter_by_court_num: dict[tuple[str, str], Matter] = {
        (_norm_token(m.court_name), _norm_token(m.case_number)): m
        for m in all_visible
        if m.court_name and m.case_number
    }

    # 1. Direct workspace matches (actor-visible only).
    ws_stmt = select(Matter).where(
        Matter.company_id == context.company.id,
        Matter.is_active.is_(True),
        visible_clause,
    )
    if q_clean or not (cnr_number or case_number or party_name or advocate_name or court_name):
        ws_stmt = ws_stmt.where(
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
            )
        )
    if court_name:
        ws_stmt = ws_stmt.where(
            Matter.court_name.ilike(f"%{_escape_like(court_name)}%", escape="\\")
        )
    if cnr_number:
        ws_stmt = ws_stmt.where(
            Matter.cnr_number.ilike(f"%{_escape_like(cnr_number)}%", escape="\\")
        )
    if case_number:
        ws_stmt = ws_stmt.where(
            Matter.case_number.ilike(f"%{_escape_like(case_number)}%", escape="\\")
        )
    if case_type:
        ws_stmt = ws_stmt.where(
            or_(
                Matter.case_number.ilike(f"%{_escape_like(case_type)}%", escape="\\"),
                Matter.title.ilike(f"%{_escape_like(case_type)}%", escape="\\"),
            )
        )
    if case_year is not None:
        yr_pat = f"%{case_year}%"
        ws_stmt = ws_stmt.where(
            or_(
                Matter.case_number.ilike(yr_pat),
                Matter.cnr_number.ilike(yr_pat),
                Matter.title.ilike(yr_pat),
            )
        )
    if party_name:
        p_pat = f"%{_escape_like(party_name)}%"
        ws_stmt = ws_stmt.where(
            or_(
                Matter.client_name.ilike(p_pat, escape="\\"),
                Matter.opposing_party.ilike(p_pat, escape="\\"),
                Matter.title.ilike(p_pat, escape="\\"),
            )
        )
    if advocate_name:
        adv_pat = f"%{_escape_like(advocate_name)}%"
        ws_stmt = ws_stmt.where(
            or_(
                Matter.description.ilike(adv_pat, escape="\\"),
                Matter.title.ilike(adv_pat, escape="\\"),
                exists(
                    select(1)
                    .select_from(MatterOutsideCounselAssignment)
                    .join(
                        OutsideCounsel,
                        OutsideCounsel.id == MatterOutsideCounselAssignment.counsel_id,
                    )
                    .where(
                        MatterOutsideCounselAssignment.matter_id == Matter.id,
                        OutsideCounsel.company_id == context.company.id,
                        or_(
                            OutsideCounsel.name.ilike(adv_pat, escape="\\"),
                            OutsideCounsel.primary_contact_name.ilike(adv_pat, escape="\\"),
                        ),
                    )
                ),
            )
        )
    if status_filter in {"pending", "active"}:
        ws_stmt = ws_stmt.where(Matter.status.in_(tuple(_PENDING_MATTER_STATUSES)))
    elif status_filter == "disposed":
        ws_stmt = ws_stmt.where(Matter.status.in_(tuple(_DISPOSED_MATTER_STATUSES)))
    elif status_filter in {"intake", "closed", "on_hold"}:
        ws_stmt = ws_stmt.where(Matter.status == status_filter)

    direct_matters = list(
        session.scalars(
            ws_stmt.order_by(Matter.updated_at.desc(), Matter.id.desc()).limit(limit)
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
            if m.cnr_number and any(_norm_token(c) == _norm_token(m.cnr_number) for c in seed_cnrs):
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

    # 2. Tenant-tracked eCourts cases matching the query (respecting matter visibility).
    visible_matter_ids = {m.id for m in all_visible}
    tc_stmt = select(TrackedCase).where(TrackedCase.company_id == context.company.id)
    if q_clean or not (cnr_number or case_number or party_name or advocate_name or court_name):
        tc_stmt = tc_stmt.where(
            or_(
                TrackedCase.case_title.ilike(pattern, escape="\\"),
                TrackedCase.case_number.ilike(pattern, escape="\\"),
                TrackedCase.cnr_number.ilike(pattern, escape="\\"),
                TrackedCase.court_name.ilike(pattern, escape="\\"),
            )
        )
    if court_name:
        tc_stmt = tc_stmt.where(
            TrackedCase.court_name.ilike(f"%{_escape_like(court_name)}%", escape="\\")
        )
    if cnr_number:
        tc_stmt = tc_stmt.where(
            TrackedCase.cnr_number.ilike(f"%{_escape_like(cnr_number)}%", escape="\\")
        )
    if case_number:
        tc_stmt = tc_stmt.where(
            TrackedCase.case_number.ilike(f"%{_escape_like(case_number)}%", escape="\\")
        )
    if party_name:
        tc_stmt = tc_stmt.where(
            TrackedCase.case_title.ilike(f"%{_escape_like(party_name)}%", escape="\\")
        )
    tracked_cases = list(
        session.scalars(tc_stmt.order_by(TrackedCase.updated_at.desc()).limit(limit)).all()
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

    # 3. Indian court records across India from CaseOps's indexed court records corpus.
    probe_query = (
        cnr_number
        or case_number
        or party_name
        or advocate_name
        or cleaned
    )
    probe_pattern = f"%{_escape_like(probe_query)}%"
    authorities = _search_indexed_indian_court_records(
        session,
        cleaned=probe_query,
        pattern=probe_pattern,
        limit=limit,
    )
    if court_name:
        cn_low = _norm_token(court_name)
        court_filtered = [doc for doc in authorities if cn_low in _norm_token(doc.court_name)]
        if court_filtered:
            authorities = court_filtered
    if forum_hierarchy:
        fh_low = _norm_token(forum_hierarchy)
        fh_filtered = [doc for doc in authorities if fh_low in _norm_token(doc.forum_level)]
        if fh_filtered:
            authorities = fh_filtered

    indian_records: list[RelatedIndianCourtRecord] = []
    for doc in authorities:
        parties_list = (
            [str(p) for p in doc.parties_json if p] if isinstance(doc.parties_json, list) else []
        )
        pet = parties_list[0] if len(parties_list) >= 1 else None
        resp = parties_list[1] if len(parties_list) >= 2 else None
        doc_case_no = doc.case_number or doc.case_reference
        existing = matter_by_court_num.get((_norm_token(doc.court_name), _norm_token(doc_case_no)))
        indian_records.append(
            RelatedIndianCourtRecord(
                authority_id=doc.id,
                title=doc.title,
                court_name=doc.court_name,
                forum_level=doc.forum_level,
                state=state,
                bench_name=doc.bench_name or bench_name,
                case_type=case_type,
                case_number=doc_case_no,
                case_year=doc.decision_date.year if doc.decision_date else case_year,
                petitioner=pet,
                respondent=resp,
                status="Disposed" if doc.decision_date else None,
                last_order_date=doc.decision_date,
                judge_name=doc.bench_name,
                citation=doc.neutral_citation or doc.case_reference,
                decision_date=doc.decision_date,
                source=doc.source,
                source_url=doc.canonical_url
                if doc.canonical_url and doc.canonical_url.startswith("https://")
                else None,
                retrieved_at=now,
                summary=(doc.summary or "")[:280] or None,
                href=f"/app/research?q={quote_plus(probe_query)}",
                existing_matter_id=existing.id if existing else None,
                existing_matter_code=existing.matter_code if existing else None,
                is_duplicate_in_workspace=existing is not None,
            )
        )

    reg_entry = validated["reg_entry"] if isinstance(validated["reg_entry"], dict) else None
    if reg_entry is None:
        reg_entry = lookup_court_registry_entry(
            session,
            court_name=court_name,
            forum_hierarchy=forum_hierarchy,
        )
    connector_name = str(reg_entry["connector_name"]) if reg_entry else "CaseOps Indian Court Index"
    official_portal_url = (
        str(reg_entry["official_portal_url"]) if reg_entry else "https://services.ecourts.gov.in/"
    )
    requires_manual = bool(reg_entry["requires_captcha"]) if reg_entry else True

    live_enabled = _ecourts_live_enabled()
    if live_enabled:
        ecourts_live_status = "available"
        ecourts_portal_note = (
            "Showing matching workspace matters, tracked eCourts cases, and Indian court records. "
            "Review any court record and click Add to Workspace to import without duplicates."
        )
    else:
        ecourts_live_status = "provider_not_configured"
        ecourts_portal_note = (
            "Showing matching workspace matters, tracked eCourts bookmarks, and CaseOps's verified "
            "Indian court corpus. Direct automated queries to official CAPTCHA-protected portals "
            "require an enabled partner connector (CaseOps never bypasses CAPTCHAs)."
        )

    return RelatedMattersSearchResponse(
        query=cleaned,
        workspace_matters=workspace_results,
        tracked_cases=tracked_results,
        indian_court_records=indian_records,
        ecourts_live_status=ecourts_live_status,
        ecourts_portal_note=ecourts_portal_note,
        connector_name=connector_name,
        requires_manual_portal=requires_manual and not live_enabled,
        official_portal_url=official_portal_url,
        last_checked_at=now,
    )


def import_external_case_to_workspace(
    session: Session,
    *,
    context: SessionContext,
    payload: AddExternalCaseToWorkspaceRequest,
) -> AddExternalCaseToWorkspaceResponse:
    """Explicitly import an external Indian court record with deduplication (ENH-001)."""
    visible_matters = list(
        session.scalars(
            select(Matter).where(
                Matter.company_id == context.company.id,
                visible_matters_filter(session, context=context),
            )
        ).all()
    )
    norm_cnr = _norm_cnr(payload.cnr_number)
    composed_case_number = (payload.case_number or "").strip()
    if not composed_case_number and payload.case_type and payload.case_year:
        composed_case_number = f"{payload.case_type.strip()}/{payload.case_year}"
    elif (
        composed_case_number
        and payload.case_type
        and payload.case_type.strip().lower() not in composed_case_number.lower()
    ):
        composed_case_number = f"{payload.case_type.strip()} {composed_case_number}" + (
            f"/{payload.case_year}"
            if payload.case_year and str(payload.case_year) not in composed_case_number
            else ""
        )

    existing: Matter | None = None
    if norm_cnr and len(norm_cnr) >= 8:
        existing = next(
            (m for m in visible_matters if _norm_cnr(m.cnr_number) == norm_cnr),
            None,
        )
    if existing is None and composed_case_number:
        target_court = _norm_token(payload.court_name)
        target_num = _norm_token(composed_case_number)
        existing = next(
            (
                m
                for m in visible_matters
                if _norm_token(m.court_name) == target_court
                and _norm_token(m.case_number) == target_num
            ),
            None,
        )

    if existing is not None:
        if not payload.refresh_existing:
            return AddExternalCaseToWorkspaceResponse(
                outcome="already_exists",
                matter_id=existing.id,
                matter_code=existing.matter_code,
                matter_title=existing.title,
                practice_area=existing.practice_area or "General Litigation",
                practice_area_is_caseops_classification=False,
                message=(
                    f"This case is already in your workspace as {existing.matter_code}. "
                    "Open existing matter or refresh details instead of creating a duplicate."
                ),
            )
        # Refresh ONLY court-sourced metadata without touching internal notes/client/lawyer/billing.
        if payload.judge_name and not existing.judge_name:
            existing.judge_name = payload.judge_name.strip()[:255]
        if payload.courtroom and not existing.court_forum_number:
            existing.court_forum_number = payload.courtroom.strip()[:120]
        if payload.next_hearing_on and existing.is_active:
            existing.next_hearing_on = payload.next_hearing_on
        if norm_cnr and not existing.cnr_number:
            existing.cnr_number = norm_cnr
        if composed_case_number and not existing.case_number:
            existing.case_number = composed_case_number[:120]
        session.add(existing)
        record_from_context(
            session,
            context,
            action="related_matter.refreshed_from_source",
            target_type="matter",
            target_id=existing.id,
            matter_id=existing.id,
            metadata={"source_name": payload.source_name, "cnr_number": norm_cnr or None},
        )
        session.commit()
        return AddExternalCaseToWorkspaceResponse(
            outcome="refreshed",
            matter_id=existing.id,
            matter_code=existing.matter_code,
            matter_title=existing.title,
            practice_area=existing.practice_area or "General Litigation",
            practice_area_is_caseops_classification=False,
            message=f"Refreshed court-sourced details on existing matter {existing.matter_code}.",
        )

    # Create a new workspace Matter from verified external fields (never invent missing fields).
    practice_area_supplied = bool(payload.practice_area and payload.practice_area.strip())
    resolved_practice_area = (
        payload.practice_area.strip()[:120] if practice_area_supplied else "Litigation"
    )
    forum_level = (payload.forum_level or "").strip().lower() or (
        "supreme_court"
        if "supreme" in payload.court_name.lower()
        else (
            "high_court"
            if "high court" in payload.court_name.lower()
            else (
                "tribunal"
                if any(
                    t in payload.court_name.lower()
                    for t in ("tribunal", "nclt", "nclat", "ncdrc", "itat", "drt")
                )
                else "district_court"
            )
        )
    )
    from uuid import uuid4

    matter_code = f"EXT-{datetime.now(UTC).strftime('%Y%m%d')}-{uuid4().hex[:5].upper()}"
    is_disposed = bool(
        payload.status
        and any(
            tok in payload.status.lower() for tok in ("disposed", "decided", "dismissed", "closed")
        )
    )
    matter = Matter(
        company_id=context.company.id,
        matter_code=matter_code,
        title=payload.title.strip()[:255],
        client_name=payload.petitioner.strip()[:255] if payload.petitioner else None,
        opposing_party=payload.respondent.strip()[:255] if payload.respondent else None,
        practice_area=resolved_practice_area,
        forum_level=forum_level,
        court_name=payload.court_name.strip()[:255],
        judge_name=payload.judge_name.strip()[:255] if payload.judge_name else None,
        court_forum_number=payload.courtroom.strip()[:120] if payload.courtroom else None,
        case_number=composed_case_number[:120] if composed_case_number else None,
        cnr_number=norm_cnr[:32] if norm_cnr else None,
        filing_date=payload.filing_date,
        next_hearing_on=payload.next_hearing_on if not is_disposed else None,
        status=MatterStatus.DISPOSED.value if is_disposed else MatterStatus.ACTIVE.value,
        is_active=not is_disposed,
        assignee_membership_id=context.membership.id,
        responsible_lawyer_membership_id=context.membership.id,
    )
    session.add(matter)
    session.flush()

    # Link an external TrackedCase & bookmark when CNR or case number is present.
    tracked_case_id: str | None = None
    bookmark_id: str | None = None
    if norm_cnr or composed_case_number:
        from caseops_api.services.case_tracking import (
            _bookmark_scope_key,
            _tracked_case_identity_key,
            normalize_case_number,
        )

        identity_key = _tracked_case_identity_key(
            cnr_number=norm_cnr or None,
            case_number=composed_case_number or None,
            court_code=None,
            court_name=payload.court_name,
        )
        tracked = session.scalar(
            select(TrackedCase).where(
                TrackedCase.company_id == context.company.id,
                TrackedCase.provider == "ecourtsindia",
                TrackedCase.identity_key == identity_key,
            )
        )
        if tracked is None:
            tracked = TrackedCase(
                company_id=context.company.id,
                provider="ecourtsindia",
                identity_key=identity_key,
                cnr_number=norm_cnr[:32] if norm_cnr else None,
                normalized_cnr_number=norm_cnr[:32] if norm_cnr else None,
                case_number=composed_case_number[:120] if composed_case_number else None,
                normalized_case_number=(
                    normalize_case_number(composed_case_number)[:120]
                    if composed_case_number and normalize_case_number(composed_case_number)
                    else None
                ),
                court_name=payload.court_name.strip()[:255],
                case_title=payload.title.strip()[:500],
                party_names_json=[
                    p.strip() for p in (payload.petitioner, payload.respondent) if p and p.strip()
                ],
                current_status=payload.status.strip()[:160] if payload.status else None,
                next_hearing_on=payload.next_hearing_on,
                metadata_json={
                    "imported_source": payload.source_name,
                    "source_url": payload.source_url,
                    "bench_name": payload.bench_name,
                    "filing_number": payload.filing_number,
                },
            )
            session.add(tracked)
            session.flush()
        tracked_case_id = tracked.id
        scope_key = _bookmark_scope_key(matter)
        bm = TrackedCaseBookmark(
            company_id=context.company.id,
            tracked_case_id=tracked.id,
            matter_id=matter.id,
            created_by_membership_id=context.membership.id,
            scope_key=scope_key[:80],
            active_scope_key=scope_key[:80],
            name=matter.matter_code,
            notification_enabled=True,
        )
        session.add(bm)
        session.flush()
        bookmark_id = bm.id

    record_from_context(
        session,
        context,
        action="related_matter.imported_to_workspace",
        target_type="matter",
        target_id=matter.id,
        matter_id=matter.id,
        metadata={
            "matter_code": matter.matter_code,
            "source_name": payload.source_name,
            "source_url": payload.source_url,
            "cnr_number": norm_cnr or None,
            "tracked_case_id": tracked_case_id,
            "practice_area_is_caseops_classification": not practice_area_supplied,
        },
    )
    session.commit()
    return AddExternalCaseToWorkspaceResponse(
        outcome="imported",
        matter_id=matter.id,
        matter_code=matter.matter_code,
        matter_title=matter.title,
        tracked_case_id=tracked_case_id,
        bookmark_id=bookmark_id,
        practice_area=resolved_practice_area,
        practice_area_is_caseops_classification=not practice_area_supplied,
        message=f"Added {matter.title} to your workspace as {matter.matter_code}.",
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
        any(ch.isdigit() for ch in cleaned) or "/" in cleaned or ":" in cleaned or "-" in cleaned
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
