from __future__ import annotations

import hashlib
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime

from fastapi import HTTPException, status
from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session

from caseops_api.db.models import (
    CauseListExport,
    CompanyMembership,
    Court,
    ForumCatalogEntry,
    Matter,
    MatterCauseListEntry,
    MatterHearing,
    MatterHearingStatus,
    MatterStatus,
    User,
)
from caseops_api.schemas.cause_lists import (
    CauseListPreviewRequest,
    CauseListPreviewResponse,
    CauseListRow,
    CauseListRowNoteUpdateRequest,
    CauseListRowNoteUpdateResponse,
    CauseListRowOverride,
)
from caseops_api.services.audit import record_from_context
from caseops_api.services.display_dates import format_display_date
from caseops_api.services.matter_access import visible_matters_filter
from caseops_api.services.pdf_layout import pdf_text, write_wrapped_table
from caseops_api.services.session_context import SessionContext

PDF_TEMPLATE_VERSION = "caseops-cause-list-v5"
# Column order and relative widths for the landscape PDF table
# (BUG-033, BUG-004 2026-12-21, BUG-02 2026-12-22).
CAUSE_LIST_PDF_HEADINGS = (
    "Sr",
    "Date",
    "File",
    "Court",
    "Case No",
    "Title",
    "Judge",
    "Court No",
    "Item No",
    "Lawyer",
    "Notes",
)
CAUSE_LIST_PDF_WEIGHTS = (7, 16, 20, 29, 23, 41, 24, 14, 14, 36, 34)
_MISSING = "Not available"


def _now() -> datetime:
    return datetime.now(UTC)


def _filters(payload: CauseListPreviewRequest) -> dict[str, object]:
    # Per-row edits are not filters; the audit records them separately.
    return payload.model_dump(mode="json", exclude={"overrides"})


def _clean(value: str | None) -> str | None:
    cleaned = (value or "").strip()
    return cleaned or None


def _value_or_missing(value: str | None, warnings: list[str], label: str) -> str:
    cleaned = _clean(value)
    if cleaned:
        return cleaned
    warnings.append(f"{label} not available")
    return _MISSING


def court_item_label(court_number: str | None, item_number: str | None) -> str:
    """The single Court/Item text the preview shows and the PDF prints.

    BUG-004 (Ram, 2026-12-02): a hearing row printed "Not available" for
    Court/Item although the Matter recorded court number 04. A row prints the
    parts it has: "04/12", "04", "Item 12", or "Not available".
    """

    court = _clean(court_number)
    item = _clean(item_number)
    if court and item:
        return f"{court}/{item}"
    if court:
        return court
    if item:
        return f"Item {item}"
    return _MISSING


def effective_lawyer_membership_id(
    matter: Matter, hearing: MatterHearing | None = None
) -> str | None:
    """Who appears for this listing.

    The hearing's own responsible member is the most specific choice, then the
    Matter's Responsible lawyer (what the Matter overview shows), then the
    Matter owner for matters that record only an owner. BUG-004: the cause list
    read the owner alone, so a matter with only a Responsible lawyer printed
    "Not available". The row, the lawyer filter and the lawyer sort all use
    this one rule.
    """

    candidates = (
        hearing.responsible_membership_id if hearing is not None else None,
        matter.responsible_lawyer_membership_id,
        matter.assignee_membership_id,
    )
    for candidate in candidates:
        if candidate:
            return candidate
    return None


def _membership_labels(
    session: Session, *, company_id: str, membership_ids: Iterable[str | None]
) -> dict[str, str]:
    ids = sorted({value for value in membership_ids if value})
    if not ids:
        return {}
    rows = session.execute(
        select(CompanyMembership.id, User.full_name, User.email)
        .join(User, User.id == CompanyMembership.user_id)
        .where(CompanyMembership.company_id == company_id, CompanyMembership.id.in_(ids))
    ).all()
    return {
        membership_id: (_clean(full_name) or _clean(email) or _MISSING)
        for membership_id, full_name, email in rows
    }


def _case_number(matter: Matter, source_ref: str | None, warnings: list[str]) -> str:
    value = matter.case_number or matter.cnr_number or source_ref
    return _value_or_missing(value, warnings, "case number")


def _case_title(matter: Matter, warnings: list[str]) -> str:
    return _value_or_missing(matter.title, warnings, "case title")


def _file_number(matter: Matter, warnings: list[str]) -> str:
    return _value_or_missing(matter.matter_code, warnings, "file number")


_SPECIALIST_FORUM_CATEGORIES = frozenset(
    {
        "drt_drat",
        "recovery_forum",
        "company_law_tribunal",
        "tdsat",
        "appellate_tribunal",
    }
)


def _apply_matter_filters(
    session: Session,
    stmt,
    *,
    context: SessionContext,
    payload: CauseListPreviewRequest,
    row_forum_column=None,
):
    stmt = stmt.where(Matter.company_id == context.company.id)
    stmt = stmt.where(visible_matters_filter(session, context=context))
    status_filter = _clean(payload.matter_status)
    # BUG-001: when the caller explicitly filters by status=disposed, do not
    # also emit Matter.status != DISPOSED (which previously always returned 0 rows).
    if not payload.include_disposed and (status_filter or "").casefold() != MatterStatus.DISPOSED:
        stmt = stmt.where(Matter.status != MatterStatus.DISPOSED)
    if payload.practice_area:
        stmt = stmt.where(Matter.practice_area == payload.practice_area)
    if status_filter:
        stmt = stmt.where(Matter.status == status_filter)

    entry_id = _clean(payload.forum_catalog_entry_id)
    court_id = _clean(payload.court_id)
    forum_category = _clean(payload.forum_category)
    forum_state = _clean(payload.forum_state)
    court_text = _clean(payload.court)

    if entry_id or court_id:
        entry = session.get(ForumCatalogEntry, entry_id) if entry_id else None
        effective_court_id = court_id or (entry.court_id if entry is not None else None)
        court_obj = session.get(Court, effective_court_id) if effective_court_id else None
        exact_names = {
            name.casefold()
            for name in (
                entry.name if entry is not None else None,
                court_obj.name if court_obj is not None else None,
                court_text,
            )
            if name and name.strip()
        }
        predicates = []
        if entry_id:
            predicates.append(Matter.forum_catalog_entry_id == entry_id)
        if effective_court_id:
            predicates.append(Matter.court_id == effective_court_id)
        if exact_names:
            lowered_names = sorted(exact_names)
            predicates.append(func.lower(Matter.court_name).in_(lowered_names))
            if row_forum_column is not None:
                predicates.append(func.lower(row_forum_column).in_(lowered_names))
        if predicates:
            stmt = stmt.where(or_(*predicates))
        return stmt

    if forum_category and forum_category != "legacy":
        if forum_category == "supreme_court":
            stmt = stmt.where(Matter.forum_level == "supreme_court")
        elif forum_category == "high_court":
            stmt = stmt.where(Matter.forum_level == "high_court")
        elif forum_category == "district_court":
            stmt = stmt.where(Matter.forum_level == "lower_court")
        elif forum_category == "ncdrc":
            stmt = stmt.where(
                Matter.forum_level == "tribunal",
                Matter.forum_consumer_level == "national",
            )
        elif forum_category == "state_commission":
            stmt = stmt.where(
                Matter.forum_level == "tribunal",
                Matter.forum_consumer_level == "state",
            )
        elif forum_category == "district_commission":
            stmt = stmt.where(
                Matter.forum_level == "tribunal",
                Matter.forum_consumer_level == "district",
            )
        elif forum_category in _SPECIALIST_FORUM_CATEGORIES:
            matching_entries = select(ForumCatalogEntry.id).where(
                ForumCatalogEntry.forum_type == forum_category
            )
            stmt = stmt.where(
                or_(
                    Matter.forum_catalog_entry_id.in_(matching_entries),
                    and_(
                        Matter.forum_catalog_entry_id.is_(None),
                        Matter.forum_level == "tribunal",
                    ),
                )
            )

    if forum_state:
        stmt = stmt.where(func.lower(Matter.forum_state) == forum_state.casefold())

    if court_text and row_forum_column is not None:
        stmt = stmt.where(
            or_(
                row_forum_column.ilike(f"%{court_text}%"),
                Matter.court_name.ilike(f"%{court_text}%"),
            )
        )
    return stmt


@dataclass
class _DraftRow:
    row: CauseListRow
    lawyer_membership_id: str | None


def _draft_row(
    *,
    matter: Matter,
    lawyer_membership_id: str | None,
    lawyer_labels: dict[str, str],
    court_name: str | None,
    judge_name: str | None,
    court_number: str | None,
    item_number: str | None,
    case_source_ref: str | None,
    hearing_date: date,
    source: str,
    source_ref: str,
    hearing_notes: str | None = None,
    meeting_url: str | None = None,
) -> _DraftRow:
    warnings: list[str] = []
    lawyer = lawyer_labels.get(lawyer_membership_id or "")
    if not lawyer:
        warnings.append("lawyers appearing not available")
    row = CauseListRow(
        serial_number=0,
        file_number=_file_number(matter, warnings),
        court_name=_value_or_missing(court_name, warnings, "court name"),
        case_number=_case_number(matter, case_source_ref, warnings),
        case_title=_case_title(matter, warnings),
        judge_name=_value_or_missing(judge_name, warnings, "judge name"),
        court_number=_value_or_missing(court_number, warnings, "court number"),
        item_number=_value_or_missing(item_number, warnings, "item number"),
        court_item=court_item_label(court_number, item_number),
        lawyers_appearing=lawyer or _MISSING,
        hearing_date=hearing_date,
        source=source,
        source_ref=source_ref,
        matter_id=matter.id,
        hearing_notes=_clean(hearing_notes),
        meeting_url=_clean(meeting_url),
        missing_field_warnings=warnings,
    )
    return _DraftRow(row=row, lawyer_membership_id=lawyer_membership_id)


def _rows_from_hearings(
    session: Session,
    *,
    context: SessionContext,
    payload: CauseListPreviewRequest,
) -> list[_DraftRow]:
    stmt = (
        select(MatterHearing, Matter)
        .join(Matter, Matter.id == MatterHearing.matter_id)
        .where(
            MatterHearing.hearing_on >= payload.date_from,
            MatterHearing.hearing_on <= payload.date_to,
            # A cancelled hearing is not listed before any court.
            MatterHearing.status != MatterHearingStatus.CANCELLED,
        )
    )
    stmt = _apply_matter_filters(
        session,
        stmt,
        context=context,
        payload=payload,
        row_forum_column=MatterHearing.forum_name,
    )
    pairs = session.execute(stmt).all()
    lawyer_ids = {
        hearing.id: effective_lawyer_membership_id(matter, hearing) for hearing, matter in pairs
    }
    labels = _membership_labels(
        session, company_id=context.company.id, membership_ids=lawyer_ids.values()
    )
    return [
        _draft_row(
            matter=matter,
            lawyer_membership_id=lawyer_ids[hearing.id],
            lawyer_labels=labels,
            court_name=hearing.forum_name,
            judge_name=hearing.judge_name or matter.judge_name,
            court_number=hearing.court_number or matter.court_forum_number,
            item_number=hearing.item_number or matter.item_number,
            case_source_ref=None,
            hearing_date=hearing.hearing_on,
            source="hearings",
            source_ref=hearing.id,
            hearing_notes=hearing.cause_list_notes,
            meeting_url=hearing.meeting_url,
        )
        for hearing, matter in pairs
    ]


def _rows_from_cause_entries(
    session: Session,
    *,
    context: SessionContext,
    payload: CauseListPreviewRequest,
) -> list[_DraftRow]:
    stmt = (
        select(MatterCauseListEntry, Matter)
        .join(Matter, Matter.id == MatterCauseListEntry.matter_id)
        .where(
            MatterCauseListEntry.listing_date >= payload.date_from,
            MatterCauseListEntry.listing_date <= payload.date_to,
        )
    )
    stmt = _apply_matter_filters(
        session,
        stmt,
        context=context,
        payload=payload,
        row_forum_column=MatterCauseListEntry.forum_name,
    )
    pairs = session.execute(stmt).all()
    lawyer_ids = {entry.id: effective_lawyer_membership_id(matter) for entry, matter in pairs}
    labels = _membership_labels(
        session, company_id=context.company.id, membership_ids=lawyer_ids.values()
    )
    return [
        _draft_row(
            matter=matter,
            lawyer_membership_id=lawyer_ids[entry.id],
            lawyer_labels=labels,
            court_name=entry.forum_name,
            judge_name=entry.bench_name or matter.judge_name,
            # The court's own listing wins; the Matter's number fills a gap.
            court_number=entry.courtroom or matter.court_forum_number,
            item_number=entry.item_number or matter.item_number,
            case_source_ref=entry.source_reference,
            hearing_date=entry.listing_date,
            source="cause_list_entries",
            source_ref=entry.id,
            hearing_notes=entry.notes,
        )
        for entry, matter in pairs
    ]


_OVERRIDE_WARNINGS = {
    "court_number": ("court number not available",),
    "item_number": ("item number not available",),
    "court_item": ("court number not available", "item number not available"),
    "lawyers_appearing": ("lawyers appearing not available",),
}


def _apply_overrides(
    rows: Sequence[CauseListRow], overrides: Sequence[CauseListRowOverride]
) -> None:
    """Apply per-list edits. The Matter and its hearings are never written."""

    if not overrides:
        return
    by_key = {(item.source, item.source_ref): item for item in overrides}
    applied: set[tuple[str, str]] = set()
    for row in rows:
        key = (row.source, row.source_ref or "")
        edit = by_key.get(key)
        if edit is None:
            continue
        applied.add(key)
        edited: list[str] = []
        if edit.court_number is not None or edit.item_number is not None:
            for field in ("court_number", "item_number"):
                value = getattr(edit, field)
                if value is None:
                    continue
                setattr(row, field, value)
                edited.append(field)
            row.court_item = court_item_label(
                None if row.court_number == _MISSING else row.court_number,
                None if row.item_number == _MISSING else row.item_number,
            )
        elif edit.court_item is not None:
            row.court_item = edit.court_item
            edited.append("court_item")
            if "/" in edit.court_item:
                left, right = edit.court_item.split("/", 1)
                if left.strip():
                    row.court_number = left.strip()
                if right.strip():
                    row.item_number = right.strip()
            else:
                row.court_number = edit.court_item
        if edit.lawyers_appearing is not None:
            row.lawyers_appearing = edit.lawyers_appearing
            edited.append("lawyers_appearing")
        if edit.hearing_notes is not None:
            row.hearing_notes = edit.hearing_notes or None
            edited.append("hearing_notes")
        cleared = {warning for field in edited for warning in _OVERRIDE_WARNINGS.get(field, ())}
        row.overridden_fields = edited
        row.missing_field_warnings = [
            warning for warning in row.missing_field_warnings if warning not in cleared
        ]
    if set(by_key) - applied:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=(
                "Some edited rows are no longer in this cause list. Preview the list "
                "again and reapply the edits."
            ),
        )


def update_cause_list_row_notes(
    session: Session,
    *,
    context: SessionContext,
    payload: CauseListRowNoteUpdateRequest,
) -> CauseListRowNoteUpdateResponse:
    """Persist per-hearing cause list notes (and optional court/item numbers) on the backing row."""
    visible_matter_ids = select(Matter.id).where(
        Matter.company_id == context.company.id,
        visible_matters_filter(session, context=context),
    )
    cleaned_notes = (
        None
        if payload.clear_hearing_notes
        else (_clean(payload.hearing_notes) if payload.hearing_notes is not None else None)
    )
    if payload.source == "hearings":
        hearing = session.scalar(
            select(MatterHearing).where(
                MatterHearing.id == payload.source_ref,
                MatterHearing.company_id == context.company.id,
                MatterHearing.matter_id.in_(visible_matter_ids),
            )
        )
        if hearing is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Hearing not found.")
        if payload.clear_hearing_notes or payload.hearing_notes is not None:
            hearing.cause_list_notes = cleaned_notes
        if payload.court_number is not None:
            hearing.court_number = _clean(payload.court_number)
        if payload.item_number is not None:
            hearing.item_number = _clean(payload.item_number)
        session.add(hearing)
        # Persist court_number and item_number on the hearing row itself (BUG-02 2026-12-23)
        # without mutating the parent Matter record (preserves BUG-004 2026-12-02 contract:
        # cause-list row edits stay scoped to that hearing/cause-list row).
        record_from_context(
            session,
            context,
            action="cause_list.hearing_note_updated",
            target_type="matter_hearing",
            target_id=hearing.id,
            matter_id=hearing.matter_id,
            metadata={
                "source": payload.source,
                "has_notes": bool(hearing.cause_list_notes),
                "court_number": hearing.court_number,
                "item_number": hearing.item_number,
            },
        )
        session.commit()
        return CauseListRowNoteUpdateResponse(
            source="hearings",
            source_ref=hearing.id,
            court_number=hearing.court_number,
            item_number=hearing.item_number,
            hearing_notes=hearing.cause_list_notes,
            saved=True,
        )

    entry = session.scalar(
        select(MatterCauseListEntry).where(
            MatterCauseListEntry.id == payload.source_ref,
            MatterCauseListEntry.matter_id.in_(visible_matter_ids),
        )
    )
    if entry is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Cause list entry not found.",
        )
    if payload.clear_hearing_notes or payload.hearing_notes is not None:
        entry.notes = cleaned_notes
    if payload.court_number is not None:
        entry.courtroom = _clean(payload.court_number)
    if payload.item_number is not None:
        entry.item_number = _clean(payload.item_number)
    session.add(entry)
    record_from_context(
        session,
        context,
        action="cause_list.hearing_note_updated",
        target_type="matter_cause_list_entry",
        target_id=entry.id,
        matter_id=entry.matter_id,
        metadata={
            "source": payload.source,
            "has_notes": bool(entry.notes),
            "court_number": entry.courtroom,
            "item_number": entry.item_number,
        },
    )
    session.commit()
    return CauseListRowNoteUpdateResponse(
        source="cause_list_entries",
        source_ref=entry.id,
        court_number=entry.courtroom,
        item_number=entry.item_number,
        hearing_notes=entry.notes,
        saved=True,
    )


def _enrich_rows_from_tracked_cases(
    session: Session,
    *,
    company_id: str,
    rows: list[CauseListRow],
) -> None:
    """Backfill missing court/item/judge fields from linked TrackedCase snapshots."""
    from caseops_api.db.models import TrackedCase, TrackedCaseBookmark

    missing_matter_ids = {
        row.matter_id
        for row in rows
        if row.matter_id
        and (
            row.item_number == _MISSING
            or row.court_number == _MISSING
            or row.judge_name == _MISSING
        )
    }
    if not missing_matter_ids:
        return
    pairs = session.execute(
        select(TrackedCaseBookmark.matter_id, TrackedCase)
        .join(
            TrackedCase,
            (TrackedCase.id == TrackedCaseBookmark.tracked_case_id)
            & (TrackedCase.company_id == TrackedCaseBookmark.company_id),
        )
        .where(
            TrackedCaseBookmark.company_id == company_id,
            TrackedCaseBookmark.matter_id.in_(missing_matter_ids),
            TrackedCaseBookmark.is_archived.is_(False),
        )
        .order_by(TrackedCase.updated_at.desc())
    ).all()
    tracked_by_matter: dict[str, TrackedCase] = {}
    for mid, tracked in pairs:
        if mid and mid not in tracked_by_matter:
            tracked_by_matter[mid] = tracked
    if not tracked_by_matter:
        return
    for row in rows:
        if not row.matter_id:
            continue
        tracked = tracked_by_matter.get(row.matter_id)
        if tracked is None:
            continue
        meta = tracked.metadata_json if isinstance(tracked.metadata_json, dict) else {}
        t_court = str(
            meta.get("court_number") or meta.get("court_forum_number") or ""
        ).strip()[:120]
        t_judge = str(
            meta.get("judge_name") or meta.get("bench_name") or ""
        ).strip()[:255]
        t_item = str(meta.get("item_number") or "").strip()[:80]
        changed = False
        if row.court_number == _MISSING and t_court:
            row.court_number = t_court
            row.missing_field_warnings = [
                w for w in row.missing_field_warnings if w != "court number not available"
            ]
            changed = True
        if row.judge_name == _MISSING and t_judge:
            row.judge_name = t_judge
            row.missing_field_warnings = [
                w for w in row.missing_field_warnings if w != "judge name not available"
            ]
            changed = True
        # Only use TrackedCase.item_number when it belongs to this hearing date (or no date set).
        if (
            row.item_number == _MISSING
            and t_item
            and (tracked.next_hearing_on is None or tracked.next_hearing_on == row.hearing_date)
        ):
            row.item_number = t_item
            row.missing_field_warnings = [
                w for w in row.missing_field_warnings if w != "item number not available"
            ]
            changed = True
        if changed:
            row.court_item = court_item_label(
                None if row.court_number == _MISSING else row.court_number,
                None if row.item_number == _MISSING else row.item_number,
            )


def _best_effort_sync_cause_list_for_preview(
    session: Session,
    *,
    context: SessionContext,
    payload: CauseListPreviewRequest,
    rows: list[CauseListRow],
) -> bool:
    """Trigger bounded, cached official + eCourtsIndia sync during interactive Preview if needed."""
    from caseops_api.core.automated_test_context import paid_providers_blocked_for_request
    from caseops_api.core.settings import get_settings

    if payload.date_from is None or payload.date_to is None:
        return False
    day_span = (payload.date_to - payload.date_from).days
    if day_span < 0 or day_span > 2:
        return False
    settings = get_settings()
    if not settings.cause_list_live_sync_enabled or paid_providers_blocked_for_request():
        return False
    # Only run interactive sync if no rows exist yet or any row is missing listing fields.
    needs_sync = (not rows) or any(
        row.item_number == _MISSING
        or row.court_number == _MISSING
        or row.judge_name == _MISSING
        for row in rows
    )
    if not needs_sync:
        return False
    try:
        from datetime import timedelta

        from caseops_api.schemas.cause_lists import OfficialCauseListAutoSyncRequest
        from caseops_api.services.official_cause_lists import auto_sync_official_cause_lists

        for offset in range(day_span + 1):
            day = payload.date_from + timedelta(days=offset)
            auto_sync_official_cause_lists(
                session,
                context=context,
                payload=OfficialCauseListAutoSyncRequest(
                    listing_date=day,
                    court_name=_clean(payload.court),
                    include_public_feeds=True,
                    include_ecourtsindia_batch=True,
                    notify_portal_clients=False,
                ),
                dispatch_now=False,
                wall_budget_seconds=4.0,
                interactive=True,
            )
        return True
    except Exception:  # noqa: BLE001
        session.rollback()
        return False


def _overlay_official_cause_list_rows(
    session: Session,
    *,
    context: SessionContext,
    payload: CauseListPreviewRequest,
    rows: list[CauseListRow],
) -> None:
    """Overlay verified OfficialCauseListEntry rows and surface official-only matched rows."""
    if payload.date_from is None or payload.date_to is None:
        return
    from caseops_api.db.models import OfficialCauseListEntry, OfficialCauseListSnapshot
    from caseops_api.services.official_cause_lists import (
        load_latest_official_matches_for_rows,
        official_entry_effective_values,
    )

    existing_pairs = {(row.matter_id, row.hearing_date) for row in rows if row.matter_id}
    matched_stmt = (
        select(OfficialCauseListEntry, OfficialCauseListSnapshot, Matter)
        .join(
            OfficialCauseListSnapshot,
            (OfficialCauseListSnapshot.id == OfficialCauseListEntry.snapshot_id)
            & (OfficialCauseListSnapshot.company_id == OfficialCauseListEntry.company_id),
        )
        .join(Matter, Matter.id == OfficialCauseListEntry.matter_id)
        .where(
            OfficialCauseListEntry.company_id == context.company.id,
            OfficialCauseListEntry.match_status == "matched",
            OfficialCauseListEntry.listing_date >= payload.date_from,
            OfficialCauseListEntry.listing_date <= payload.date_to,
        )
        .order_by(
            OfficialCauseListSnapshot.version_number.desc(),
            OfficialCauseListSnapshot.retrieved_at.desc(),
        )
    )
    matched_stmt = _apply_matter_filters(
        session,
        matched_stmt,
        context=context,
        payload=payload,
        row_forum_column=OfficialCauseListSnapshot.court_name,
    )
    matched_triples = session.execute(matched_stmt).all()
    if matched_triples:
        extra_lawyer_ids = {
            entry.id: effective_lawyer_membership_id(matter, None)
            for entry, _snap, matter in matched_triples
        }
        extra_labels = _membership_labels(
            session,
            company_id=context.company.id,
            membership_ids=extra_lawyer_ids.values(),
        )
        for entry, snap, matter in matched_triples:
            pair_key = (matter.id, entry.listing_date)
            if pair_key in existing_pairs:
                continue
            lawyer_mid = extra_lawyer_ids[entry.id]
            if payload.lawyer_membership_id and lawyer_mid != payload.lawyer_membership_id:
                continue
            eff_item, eff_court, eff_judge, _ov, _orig = official_entry_effective_values(entry)
            extra_draft = _draft_row(
                matter=matter,
                lawyer_membership_id=lawyer_mid,
                lawyer_labels=extra_labels,
                court_name=matter.court_name or snap.court_name,
                judge_name=eff_judge or matter.judge_name,
                court_number=eff_court or matter.court_forum_number,
                item_number=eff_item or matter.item_number,
                case_source_ref=entry.case_number,
                hearing_date=entry.listing_date,
                source="cause_list_entries",
                source_ref=entry.id,
            )
            rows.append(extra_draft.row)
            existing_pairs.add(pair_key)

    matter_ids = {row.matter_id for row in rows if row.matter_id}
    if matter_ids:
        official_matches = load_latest_official_matches_for_rows(
            session,
            company_id=context.company.id,
            matter_ids=matter_ids,
            date_from=payload.date_from,
            date_to=payload.date_to,
        )
        for row in rows:
            if not row.matter_id:
                continue
            hit = official_matches.get((row.matter_id, row.hearing_date))
            if hit is None:
                continue
            snap, official_entry = hit
            eff_item, eff_court, eff_judge, ov_fields, orig_vals = (
                official_entry_effective_values(official_entry)
            )
            if eff_court:
                row.court_number = eff_court
                row.missing_field_warnings = [
                    w for w in row.missing_field_warnings if w != "court number not available"
                ]
            if eff_item:
                row.item_number = eff_item
                row.missing_field_warnings = [
                    w for w in row.missing_field_warnings if w != "item number not available"
                ]
            if eff_judge:
                row.judge_name = eff_judge
                row.missing_field_warnings = [
                    w for w in row.missing_field_warnings if w != "judge name not available"
                ]
            row.court_item = court_item_label(
                None if row.court_number == _MISSING else row.court_number,
                None if row.item_number == _MISSING else row.item_number,
            )
            row.official_entry_id = official_entry.id
            row.official_match_status = official_entry.match_status
            row.official_match_reason = official_entry.match_reason
            row.official_list_type = snap.list_type
            row.official_version = snap.version_number
            row.official_source_name = snap.source_name
            row.official_source_url = snap.source_url
            row.official_published_at = snap.published_at
            row.official_retrieved_at = snap.retrieved_at
            row.official_manual_override_fields = ov_fields
            row.official_original_values = orig_vals


def preview_cause_list(
    session: Session,
    *,
    context: SessionContext,
    payload: CauseListPreviewRequest,
) -> CauseListPreviewResponse:
    drafts: list[_DraftRow] = []
    if payload.source in {"hearings", "both"}:
        drafts.extend(_rows_from_hearings(session, context=context, payload=payload))
    if payload.source in {"cause_list_entries", "both"}:
        drafts.extend(_rows_from_cause_entries(session, context=context, payload=payload))
    if payload.lawyer_membership_id:
        drafts = [
            draft for draft in drafts if draft.lawyer_membership_id == payload.lawyer_membership_id
        ]
    rows = [draft.row for draft in drafts]

    # First apply already-synced official cause lists and linked TrackedCase metadata
    # so complete rows return immediately with zero network wait.
    _overlay_official_cause_list_rows(session, context=context, payload=payload, rows=rows)
    _enrich_rows_from_tracked_cases(session, company_id=context.company.id, rows=rows)

    # Best-effort bounded live/cached sync ONLY if rows are still empty or missing listing fields.
    if _best_effort_sync_cause_list_for_preview(
        session, context=context, payload=payload, rows=rows
    ):
        _overlay_official_cause_list_rows(session, context=context, payload=payload, rows=rows)
        _enrich_rows_from_tracked_cases(session, company_id=context.company.id, rows=rows)

    _apply_overrides(rows, payload.overrides)
    if payload.sort == "court":
        rows.sort(key=lambda row: (row.court_name, row.hearing_date, row.file_number))
    elif payload.sort == "lawyer":
        rows.sort(key=lambda row: (row.lawyers_appearing, row.hearing_date, row.file_number))
    else:
        rows.sort(key=lambda row: (row.hearing_date, row.court_name, row.file_number))
    for index, row in enumerate(rows, start=1):
        row.serial_number = index
    return CauseListPreviewResponse(
        generated_at=_now(),
        filters=_filters(payload),
        rows=rows,
    )


def render_cause_list_pdf(
    session: Session,
    *,
    context: SessionContext,
    payload: CauseListPreviewRequest,
) -> tuple[bytes, str, str, int]:
    from caseops_api.services.pdf_layout import safe_pdf_class

    pdf_class = safe_pdf_class()

    preview = preview_cause_list(session, context=context, payload=payload)

    class _CauseListPdf(pdf_class):  # type: ignore[misc]
        def footer(self) -> None:
            self.set_y(-10)
            self.set_font("Helvetica", "", 8)
            self.cell(0, 5, f"Page {self.page_no()} of {{nb}}", align="C")

    # Landscape A4 gives the eleven columns 277 mm; every cell wraps inside its
    # own column and rows grow (BUG-033, BUG-004 2026-12-21, BUG-02 2026-12-22).
    pdf = _CauseListPdf(orientation="L", format="A4", unit="mm")
    pdf.set_auto_page_break(auto=True, margin=14)
    pdf.alias_nb_pages()  # resolves {nb} in the footer to the total page count
    pdf.add_page()
    pdf.set_font("Helvetica", "B", 12)
    pdf.cell(0, 8, "Cause List", new_x="LMARGIN", new_y="NEXT")
    pdf.set_font("Helvetica", "", 8)
    pdf.multi_cell(
        0,
        5,
        pdf_text(
            f"Dates: {format_display_date(payload.date_from)} to "
            f"{format_display_date(payload.date_to)}"
        ),
        new_x="LMARGIN",
        new_y="NEXT",
    )
    official_rows = [row for row in preview.rows if row.official_match_status == "matched"]
    if official_rows:
        sources = sorted(
            {row.official_source_name or "Official cause list" for row in official_rows}
        )
        pdf.multi_cell(
            0,
            5,
            pdf_text(
                f"Official cause list matched: {len(official_rows)} row(s) "
                f"({', '.join(sources[:3])})."
            ),
            new_x="LMARGIN",
            new_y="NEXT",
        )
    edited_rows = [row for row in preview.rows if row.overridden_fields]
    if edited_rows:
        plural = "" if len(edited_rows) == 1 else "s"
        pdf.multi_cell(
            0,
            5,
            pdf_text(
                f"Edited for this list: {len(edited_rows)} row{plural} (matter records unchanged)."
            ),
            new_x="LMARGIN",
            new_y="NEXT",
        )
    pdf.ln(2)
    if preview.rows:
        write_wrapped_table(
            pdf,
            headings=CAUSE_LIST_PDF_HEADINGS,
            weights=CAUSE_LIST_PDF_WEIGHTS,
            rows=[
                (
                    row.serial_number,
                    format_display_date(row.hearing_date),
                    row.file_number,
                    row.court_name,
                    row.case_number,
                    row.case_title,
                    row.judge_name,
                    row.court_number,
                    row.item_number,
                    row.lawyers_appearing,
                    row.hearing_notes or "",
                )
                for row in preview.rows
            ],
        )
    else:
        pdf.cell(0, 8, "No matters found for the selected filters.", new_x="LMARGIN", new_y="NEXT")
    body = bytes(pdf.output())
    checksum = hashlib.sha256(body).hexdigest()
    filename = f"cause-list-{payload.date_from.isoformat()}-to-{payload.date_to.isoformat()}.pdf"
    export = CauseListExport(
        company_id=context.company.id,
        generated_by_membership_id=context.membership.id,
        date_from=payload.date_from,
        date_to=payload.date_to,
        filters_json=_filters(payload),
        row_count=len(preview.rows),
        format="pdf",
        file_name=filename,
        checksum=checksum,
    )
    session.add(export)
    record_from_context(
        session,
        context,
        action="cause_list.pdf.downloaded",
        target_type="cause_list_export",
        target_id=export.id,
        metadata={
            "filters": _filters(payload),
            "row_count": len(preview.rows),
            "file_name": filename,
            "checksum": checksum,
            "template_version": PDF_TEMPLATE_VERSION,
            "edited_rows": [
                {
                    "source": row.source,
                    "source_ref": row.source_ref,
                    "fields": row.overridden_fields,
                }
                for row in edited_rows
            ],
        },
    )
    session.commit()
    return body, filename, checksum, len(preview.rows)
