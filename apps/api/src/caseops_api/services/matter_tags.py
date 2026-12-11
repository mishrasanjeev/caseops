from __future__ import annotations

import re

from fastapi import HTTPException, status
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload

from caseops_api.db.models import (
    Client,
    Matter,
    MatterTag,
    MatterTagAssignment,
    MembershipRole,
)
from caseops_api.schemas.matter_tags import (
    MatterBulkTagAssignRequest,
    MatterBulkTagAssignResponse,
    MatterTagAssignmentCreateRequest,
    MatterTagAssignmentRecord,
    MatterTagCreateRequest,
    MatterTagListResponse,
    MatterTagRecord,
    MatterTagSuggestionRecord,
    MatterTagSuggestionsResponse,
    MatterTagUpdateRequest,
)
from caseops_api.services.audit import record_from_context
from caseops_api.services.field_validation import validate_meaningful_text
from caseops_api.services.matter_access import assert_access, visible_matters_filter
from caseops_api.services.matter_operational_guard import require_operational_matter
from caseops_api.services.record_access_policy import visible_clients_filter
from caseops_api.services.session_context import SessionContext

# BUG-007: Canonical 47 default Indian legal matter tags seeded idempotently per company.
DEFAULT_MATTER_TAGS: tuple[str, ...] = (
    "Accident",
    "Admiralty",
    "Administrative",
    "Agricultural",
    "Arbitration",
    "Banking",
    "Cheque Bounce",
    "Civil",
    "Commercial",
    "Competition",
    "Consumer",
    "Constitutional",
    "Contempt",
    "Corporate",
    "Criminal",
    "Customs",
    "Cyber Crime",
    "Education",
    "Election",
    "Environment",
    "Execution",
    "Extradition",
    "Family",
    "FEMA",
    "Human Rights",
    "Immigration",
    "Insolvency",
    "Insurance",
    "IP",
    "Labour",
    "Land",
    "Motor Accident",
    "PMLA",
    "PIL",
    "Property",
    "Probate",
    "Regulatory",
    "Rent",
    "Review",
    "Revision",
    "RTI",
    "Service",
    "Special Offences",
    "Succession",
    "Tax",
    "Trust",
    "Writ",
)

_TAG_SPLIT_RE = re.compile(r"[,;]+")


def slugify_tag(value: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", value.strip().lower()).strip("-")
    return slug or "tag"


def parse_tag_names_cell(raw: str | None) -> tuple[list[str], list[str]]:
    """Split comma/semicolon-separated tag names and validate each entry."""

    if not raw or not raw.strip():
        return [], []
    valid: list[str] = []
    errors: list[str] = []
    seen: set[str] = set()
    for part in _TAG_SPLIT_RE.split(raw):
        cleaned = part.strip()
        if not cleaned:
            continue
        try:
            validated = validate_meaningful_text(
                cleaned,
                field_label="Tag",
                required=True,
                min_length=2,
                max_length=120,
            )
        except ValueError as exc:
            errors.append(str(exc))
            continue
        assert validated is not None
        key = slugify_tag(validated)
        if key in seen:
            continue
        seen.add(key)
        valid.append(validated)
    return valid, errors


def ensure_default_matter_tags(
    session: Session,
    *,
    company_id: str,
    created_by_membership_id: str | None = None,
) -> int:
    """Ensure all 47 default legal matter tags exist for the company (idempotent)."""

    existing_rows = list(
        session.execute(
            select(MatterTag.slug, MatterTag.name).where(MatterTag.company_id == company_id)
        )
    )
    existing_slugs = {str(slug).lower() for slug, _ in existing_rows}
    existing_names = {str(name).strip().casefold() for _, name in existing_rows}

    inserted = 0
    for tag_name in DEFAULT_MATTER_TAGS:
        slug = slugify_tag(tag_name)
        if slug in existing_slugs or tag_name.casefold() in existing_names:
            continue
        try:
            with session.begin_nested():
                session.add(
                    MatterTag(
                        company_id=company_id,
                        name=tag_name,
                        slug=slug,
                        color_key=None,
                        created_by_membership_id=created_by_membership_id,
                    )
                )
                session.flush()
            existing_slugs.add(slug)
            existing_names.add(tag_name.casefold())
            inserted += 1
        except IntegrityError:
            existing_slugs.add(slug)
            existing_names.add(tag_name.casefold())
    return inserted


def _tag_record(tag: MatterTag) -> MatterTagRecord:
    return MatterTagRecord.model_validate(tag)


def _assignment_record(assignment: MatterTagAssignment) -> MatterTagAssignmentRecord:
    return MatterTagAssignmentRecord(
        id=assignment.id,
        matter_id=assignment.matter_id,
        tag=_tag_record(assignment.tag),
        source=assignment.source,  # type: ignore[arg-type]
        created_at=assignment.created_at,
    )


def _can_see_all_tags(context: SessionContext) -> bool:
    # Only the workspace owner bypasses ethical walls and restricted-matter
    # boundaries (matching record_access_policy._is_owner). Admins can be
    # ethically walled from matters, so they must not enumerate tags used
    # exclusively on hidden matters.
    return context.membership.role == MembershipRole.OWNER


def _visible_tags_query(session: Session, *, context: SessionContext):
    stmt = select(MatterTag).where(MatterTag.company_id == context.company.id)
    if _can_see_all_tags(context):
        return stmt.order_by(MatterTag.name.asc(), MatterTag.id.asc())
    # Members see a tag that is on at least one Matter they can see, or that is
    # on no Matter yet (a freshly created tag names no Matter, so it reveals
    # nothing). A tag used only on Matters hidden from them stays hidden: its
    # name may mirror a restricted or walled client.
    on_visible_matter = (
        select(MatterTagAssignment.id)
        .join(Matter, Matter.id == MatterTagAssignment.matter_id)
        .where(MatterTagAssignment.tag_id == MatterTag.id)
        .where(MatterTagAssignment.company_id == context.company.id)
        .where(Matter.company_id == context.company.id)
        .where(visible_matters_filter(session, context=context))
    )
    on_any_matter = select(MatterTagAssignment.id).where(
        MatterTagAssignment.tag_id == MatterTag.id
    )
    return stmt.where(or_(on_visible_matter.exists(), ~on_any_matter.exists())).order_by(
        MatterTag.name.asc(), MatterTag.id.asc()
    )


def _tag_visible_to_context(
    session: Session,
    *,
    context: SessionContext,
    tag_id: str,
) -> bool:
    if _can_see_all_tags(context):
        return True
    visible = session.scalar(
        _visible_tags_query(session, context=context)
        .where(MatterTag.id == tag_id)
        .limit(1)
    )
    return visible is not None


def _load_tag(
    session: Session,
    *,
    context: SessionContext,
    tag_id: str,
    require_visible: bool = False,
) -> MatterTag:
    tag = session.scalar(
        select(MatterTag)
        .where(MatterTag.id == tag_id)
        .where(MatterTag.company_id == context.company.id)
    )
    if tag is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tag not found.")
    if require_visible and not _tag_visible_to_context(
        session,
        context=context,
        tag_id=tag.id,
    ):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tag not found.")
    return tag


def _load_matter(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
) -> Matter:
    matter = session.scalar(
        select(Matter)
        .where(Matter.id == matter_id)
        .where(Matter.company_id == context.company.id)
    )
    if matter is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Matter not found.")
    assert_access(session, context=context, matter=matter)
    return matter


def _load_operational_matter(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    operation: str,
) -> Matter:
    """Load, authorize, refresh, and lock the parent before tag writes."""

    matter = _load_matter(session, context=context, matter_id=matter_id)
    return require_operational_matter(
        session,
        matter=matter,
        operation=operation,
    )


def list_tags(session: Session, *, context: SessionContext) -> MatterTagListResponse:
    ensure_default_matter_tags(
        session,
        company_id=context.company.id,
        created_by_membership_id=context.membership.id,
    )
    rows = list(
        session.scalars(_visible_tags_query(session, context=context)).unique()
    )
    return MatterTagListResponse(tags=[_tag_record(row) for row in rows])


def _validate_tag_name(raw_name: str) -> str:
    try:
        validated = validate_meaningful_text(
            raw_name,
            field_label="Tag name",
            required=True,
            min_length=2,
            max_length=120,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc
    assert validated is not None
    return validated


def create_tag(
    session: Session,
    *,
    context: SessionContext,
    payload: MatterTagCreateRequest,
) -> MatterTagRecord:
    name = _validate_tag_name(payload.name)
    slug = payload.slug or slugify_tag(name)
    existing = session.scalar(
        select(MatterTag.id)
        .where(MatterTag.company_id == context.company.id)
        .where(
            or_(
                MatterTag.slug == slug,
                func.lower(MatterTag.name) == name.lower(),
            )
        )
    )
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A tag with this name already exists.",
        )
    tag = MatterTag(
        company_id=context.company.id,
        name=name,
        slug=slug,
        color_key=payload.color_key,
        created_by_membership_id=context.membership.id,
    )
    session.add(tag)
    session.flush()
    record_from_context(
        session,
        context,
        action="matter_tag.created",
        target_type="matter_tag",
        target_id=tag.id,
        metadata={"name": tag.name, "slug": tag.slug, "color_key": tag.color_key},
    )
    return _tag_record(tag)


def attach_tags_to_matter_in_tx(
    session: Session,
    *,
    context: SessionContext,
    matter: Matter,
    tag_ids: list[str] | None = None,
    tag_names: list[str] | None = None,
    source: str = "manual",
) -> list[MatterTag]:
    """Resolve/create and attach tags to a matter inside the caller's transaction."""

    cleaned_ids = list(dict.fromkeys(tid.strip() for tid in (tag_ids or []) if tid and tid.strip()))
    cleaned_names = list(
        dict.fromkeys(name.strip() for name in (tag_names or []) if name and name.strip())
    )
    if not cleaned_ids and not cleaned_names:
        return []

    if cleaned_names:
        ensure_default_matter_tags(
            session,
            company_id=context.company.id,
            created_by_membership_id=context.membership.id,
        )

    resolved: dict[str, MatterTag] = {}
    for tid in cleaned_ids:
        tag = _load_tag(session, context=context, tag_id=tid, require_visible=True)
        resolved[tag.id] = tag

    for raw_name in cleaned_names:
        clean_name = _validate_tag_name(raw_name)
        slug = slugify_tag(clean_name)
        tag = session.scalar(
            select(MatterTag)
            .where(MatterTag.company_id == context.company.id)
            .where(
                or_(
                    MatterTag.slug == slug,
                    func.lower(MatterTag.name) == clean_name.lower(),
                )
            )
            .limit(1)
        )
        if tag is None:
            tag = MatterTag(
                company_id=context.company.id,
                name=clean_name,
                slug=slug,
                color_key=None,
                created_by_membership_id=context.membership.id,
            )
            session.add(tag)
            session.flush()
            record_from_context(
                session,
                context,
                action="matter_tag.created",
                target_type="matter_tag",
                target_id=tag.id,
                metadata={"name": tag.name, "slug": tag.slug, "color_key": tag.color_key},
            )
        resolved[tag.id] = tag

    existing_assigned_ids = set(
        session.scalars(
            select(MatterTagAssignment.tag_id)
            .where(MatterTagAssignment.company_id == context.company.id)
            .where(MatterTagAssignment.matter_id == matter.id)
            .where(MatterTagAssignment.tag_id.in_(list(resolved)))
        )
    )
    attached: list[MatterTag] = []
    for tag_id, tag in resolved.items():
        if tag_id in existing_assigned_ids:
            attached.append(tag)
            continue
        assignment = MatterTagAssignment(
            company_id=context.company.id,
            matter_id=matter.id,
            tag_id=tag.id,
            source=source,
            created_by_membership_id=context.membership.id,
        )
        assignment.tag = tag
        session.add(assignment)
        session.flush()
        record_from_context(
            session,
            context,
            action="matter_tag.assigned",
            target_type="matter_tag_assignment",
            target_id=assignment.id,
            matter_id=matter.id,
            metadata={
                "matter_id": matter.id,
                "tag_id": tag.id,
                "tag_slug": tag.slug,
                "source": assignment.source,
            },
        )
        attached.append(tag)
    return attached


def update_tag(
    session: Session,
    *,
    context: SessionContext,
    tag_id: str,
    payload: MatterTagUpdateRequest,
) -> MatterTagRecord:
    tag = _load_tag(session, context=context, tag_id=tag_id, require_visible=True)
    before = {"name": tag.name, "slug": tag.slug, "color_key": tag.color_key}
    if payload.name is not None:
        next_name = _validate_tag_name(payload.name)
        next_slug = slugify_tag(next_name)
        if next_slug != tag.slug:
            conflict = session.scalar(
                select(MatterTag.id)
                .where(MatterTag.company_id == context.company.id)
                .where(MatterTag.slug == next_slug)
                .where(MatterTag.id != tag.id)
            )
            if conflict:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="A tag with this name already exists.",
                )
        tag.name = next_name
        tag.slug = next_slug
    if payload.color_key is not None:
        tag.color_key = payload.color_key
    session.add(tag)
    session.flush()
    after = {"name": tag.name, "slug": tag.slug, "color_key": tag.color_key}
    if after != before:
        record_from_context(
            session,
            context,
            action="matter_tag.updated",
            target_type="matter_tag",
            target_id=tag.id,
            metadata={"before": before, "after": after},
        )
    return _tag_record(tag)


def delete_tag(session: Session, *, context: SessionContext, tag_id: str) -> None:
    tag = _load_tag(session, context=context, tag_id=tag_id, require_visible=True)
    metadata = {"name": tag.name, "slug": tag.slug, "color_key": tag.color_key}
    record_from_context(
        session,
        context,
        action="matter_tag.deleted",
        target_type="matter_tag",
        target_id=tag.id,
        metadata=metadata,
    )
    session.delete(tag)


def assign_tag_to_matter(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    payload: MatterTagAssignmentCreateRequest,
) -> MatterTagAssignmentRecord:
    matter = _load_operational_matter(
        session,
        context=context,
        matter_id=matter_id,
        operation="assign a tag to this matter",
    )
    tag = _load_tag(
        session,
        context=context,
        tag_id=payload.tag_id,
        require_visible=True,
    )
    existing = session.scalar(
        select(MatterTagAssignment)
        .options(joinedload(MatterTagAssignment.tag))
        .where(MatterTagAssignment.company_id == context.company.id)
        .where(MatterTagAssignment.matter_id == matter.id)
        .where(MatterTagAssignment.tag_id == tag.id)
    )
    if existing:
        return _assignment_record(existing)
    assignment = MatterTagAssignment(
        company_id=context.company.id,
        matter_id=matter.id,
        tag_id=tag.id,
        source=payload.source,
        created_by_membership_id=context.membership.id,
    )
    assignment.tag = tag
    session.add(assignment)
    session.flush()
    record_from_context(
        session,
        context,
        action="matter_tag.assigned",
        target_type="matter_tag_assignment",
        target_id=assignment.id,
        matter_id=matter.id,
        metadata={
            "matter_id": matter.id,
            "tag_id": tag.id,
            "tag_slug": tag.slug,
            "source": assignment.source,
        },
    )
    return _assignment_record(assignment)


def remove_tag_from_matter(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    tag_id: str,
) -> None:
    matter = _load_operational_matter(
        session,
        context=context,
        matter_id=matter_id,
        operation="remove a tag from this matter",
    )
    tag = _load_tag(session, context=context, tag_id=tag_id, require_visible=True)
    assignment = session.scalar(
        select(MatterTagAssignment)
        .where(MatterTagAssignment.company_id == context.company.id)
        .where(MatterTagAssignment.matter_id == matter.id)
        .where(MatterTagAssignment.tag_id == tag.id)
    )
    if assignment is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Tag assignment not found.",
        )
    record_from_context(
        session,
        context,
        action="matter_tag.unassigned",
        target_type="matter_tag_assignment",
        target_id=assignment.id,
        matter_id=matter.id,
        metadata={"matter_id": matter.id, "tag_id": tag.id, "tag_slug": tag.slug},
    )
    session.delete(assignment)


def bulk_assign_tag(
    session: Session,
    *,
    context: SessionContext,
    payload: MatterBulkTagAssignRequest,
) -> MatterBulkTagAssignResponse:
    tag = _load_tag(
        session,
        context=context,
        tag_id=payload.tag_id,
        require_visible=True,
    )
    matter_ids = list(dict.fromkeys(payload.matter_ids))
    # Lock every parent in a deterministic order before inspecting or creating
    # any assignment rows.  This both prevents disposal races and avoids a
    # reverse-order deadlock between overlapping bulk requests.
    matters_by_id = {
        matter_id: _load_operational_matter(
            session,
            context=context,
            matter_id=matter_id,
            operation="assign a tag to this matter",
        )
        for matter_id in sorted(matter_ids)
    }
    matters = [matters_by_id[matter_id] for matter_id in matter_ids]
    created: list[MatterTagAssignment] = []
    skipped = 0
    for matter in matters:
        existing = session.scalar(
            select(MatterTagAssignment.id)
            .where(MatterTagAssignment.company_id == context.company.id)
            .where(MatterTagAssignment.matter_id == matter.id)
            .where(MatterTagAssignment.tag_id == tag.id)
        )
        if existing:
            skipped += 1
            continue
        assignment = MatterTagAssignment(
            company_id=context.company.id,
            matter_id=matter.id,
            tag_id=tag.id,
            source=payload.source,
            created_by_membership_id=context.membership.id,
        )
        assignment.tag = tag
        session.add(assignment)
        created.append(assignment)
    session.flush()
    if created:
        record_from_context(
            session,
            context,
            action="matter_tag.bulk_assigned",
            target_type="matter_tag",
            target_id=tag.id,
            metadata={
                "tag_id": tag.id,
                "tag_slug": tag.slug,
                "matter_ids": [assignment.matter_id for assignment in created],
                "assigned_count": len(created),
                "skipped_count": skipped,
            },
        )
    return MatterBulkTagAssignResponse(
        assigned_count=len(created),
        skipped_count=skipped,
        assignments=[_assignment_record(assignment) for assignment in created],
    )


def suggest_tags_for_matter(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
) -> MatterTagSuggestionsResponse:
    matter = _load_matter(session, context=context, matter_id=matter_id)
    existing_tags = {
        tag.slug: tag.id
        for tag in session.scalars(_visible_tags_query(session, context=context)).unique()
    }
    suggestions: dict[str, MatterTagSuggestionRecord] = {}

    def add(name: str | None, source: str) -> None:
        if not name:
            return
        clean = " ".join(name.strip().split())
        if len(clean) < 2:
            return
        slug = slugify_tag(clean)
        suggestions.setdefault(
            slug,
            MatterTagSuggestionRecord(
                name=clean,
                slug=slug,
                source=source,  # type: ignore[arg-type]
                existing_tag_id=existing_tags.get(slug),
            ),
        )

    add(matter.client_name, "client_name")
    add(matter.opposing_party, "opposing_party")

    for client in session.scalars(
        select(Client)
        .where(
            Client.company_id == context.company.id,
            visible_clients_filter(session, context=context),
        )
        .order_by(Client.name.asc())
        .limit(20)
    ):
        add(client.name, "known_client")

    return MatterTagSuggestionsResponse(
        matter_id=matter.id,
        suggestions=sorted(suggestions.values(), key=lambda item: item.name.lower()),
    )
