"""Canonical IPLF-052 journal ingestion, watch review, and handoff service."""

from __future__ import annotations

import json
import re
import unicodedata
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from difflib import SequenceMatcher
from hashlib import sha256
from typing import TYPE_CHECKING, Any

from fastapi import HTTPException, status
from sqlalchemy import case, false, func, or_, select, true
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from caseops_api.core.jurisdictions import canonical_jurisdiction
from caseops_api.db.models import (
    CompanyMembership,
    IpDocketRecord,
    IpJournalIngestionRun,
    IpJournalPublication,
    IpWatchHandoff,
    IpWatchHit,
    IpWatchProfile,
    Matter,
    MatterStatus,
    TrademarkApplication,
)
from caseops_api.schemas.ip_lifecycle import IpDocketEventCreateRequest
from caseops_api.schemas.ip_matter_links import IpMatterLinkCreateRequest
from caseops_api.schemas.ip_records import IpProceedingCreateRequest
from caseops_api.schemas.ip_watch import (
    IpJournalIngestionRunResponse,
    IpJournalPublicationResponse,
    IpWatchHandoffResponse,
    IpWatchHitResponse,
    IpWatchProfileResponse,
    IpWatchProfileStatusResponse,
    IpWatchWorkspaceResponse,
)
from caseops_api.schemas.matters import MatterCreateRequest
from caseops_api.schemas.shared_work import (
    IpOperationalDeadlineCreateRequest,
    IpSharedTaskCreateRequest,
)
from caseops_api.services.audit import record_from_context
from caseops_api.services.display_dates import format_display_date
from caseops_api.services.domain_outbox import enqueue_domain_event
from caseops_api.services.ip_lifecycle import (
    TERMINAL_APPLICATION_PHASES,
    TERMINAL_IP_DOCKET_STATUSES,
    append_ip_docket_event,
)
from caseops_api.services.ip_matter_links import create_matter_link
from caseops_api.services.ip_operations import _docket_or_404, _lock_ip_writer_context
from caseops_api.services.ip_records import create_ip_proceeding
from caseops_api.services.matter_access import visible_ip_dockets_filter
from caseops_api.services.matter_write_fence import lock_matter_private_authority
from caseops_api.services.matters import create_matter
from caseops_api.services.notification_delivery import (
    enqueue_notification_delivery_intent,
    process_notification_delivery_intent,
)
from caseops_api.services.pagination import (
    Cursor,
    decode_keyset_payload,
    decode_timestamp_cursor,
    encode_cursor,
    encode_keyset_payload,
    keyset_3_desc,
    keyset_desc_desc,
    validate_cursor_offset_exclusivity,
)
from caseops_api.services.session_context import SessionContext
from caseops_api.services.shared_work import (
    create_ip_operational_deadline,
    create_ip_shared_task,
)

if TYPE_CHECKING:
    from caseops_api.schemas.ip_watch import (
        IpJournalIngestRequest,
        IpJournalPublicationCreate,
        IpWatchHandoffRequest,
        IpWatchHitDispositionRequest,
        IpWatchProfileCreateRequest,
        IpWatchProfileUpdateRequest,
    )


CRITERIA_VERSION = "ip-watch-criteria-v1"
SIMILARITY_VERSION = "ip-watch-similarity-v1"
AI_ADVISORY_NOTICE = (
    "Similarity scoring is advisory. Verify the official source and apply independent "
    "legal judgment before filing, infringement advice, or enforcement."
)
FINAL_SOURCE_DEPENDENT_DISPOSITIONS = {
    "relevant",
    "not_relevant",
    "client_instruction",
    "enforcement_opened",
    "closed",
}
ACTIONABLE_DISPOSITIONS = {"relevant", "client_instruction", "enforcement_opened"}
STALE_AFTER_HOURS = 72
MAX_INGEST_PUBLICATIONS = 50
MAX_ACTIVE_PROFILES_PER_INGEST = 100
MAX_PROFILE_PUBLICATION_COMPARISONS = 2_500
MAX_HITS_PER_INGEST = 250
# Profiles a capture is evaluated against; ingestion resets a quota pause itself.
INTAKE_PROFILE_STATUSES = ("active", "paused_cost_quota")
# The operator records each journal entry; no journal source is polled.
MANUAL_JOURNAL_PROVIDER = "manual-journal"
# Prefix of scheduler-written runs; manual-profile ones were "succeeded 0/0"
# rows that polled nothing (B4-ADJ-20) and are not ingestion history.
SCHEDULER_RUN_PREFIX = "scheduler:"


@dataclass(frozen=True, slots=True)
class JournalWatchSchedulerResult:
    due_profiles: int
    #: Profiles whose automated source was actually checked. No journal
    #: provider is activated yet, so a profile paused for that is not one.
    checked_profiles: int
    cost_paused_profiles: int
    provider_paused_profiles: int
    external_calls: int
    #: Manual-only profiles: no run is recorded and nothing is polled.
    manual_profiles: int = 0


def _assert_automated_watch_available(session: Session, *, context: SessionContext) -> None:
    """Gate anything that claims an automated journal source.

    Readiness models journal watch as the automated ``watch_operations``
    feature with manual docketing as its fallback, and the watch page says
    manual intake needs only journal-watch management. Manual profiles and
    captures therefore stay capability-gated; an automated profile, its
    reactivation, or a capture claiming an external call needs the complete
    decision (capability, ip_watch entitlement and rollout).
    """

    from caseops_api.services.ip_capability_catalog import assert_ip_feature_available

    assert_ip_feature_available(session, context=context, feature_id="watch_operations")


def _now() -> datetime:
    return datetime.now(UTC)


def _canonical(value: object) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=True)


def _fingerprint(value: object) -> str:
    return sha256(_canonical(value).encode("utf-8")).hexdigest()


def _normalize(value: str | None) -> str:
    if not value:
        return ""
    folded = unicodedata.normalize("NFKD", value.casefold())
    ascii_value = "".join(char for char in folded if not unicodedata.combining(char))
    return " ".join(re.findall(r"[a-z0-9]+", ascii_value))


def _soundex(value: str) -> str:
    normalized = _normalize(value).replace(" ", "")
    if not normalized:
        return ""
    groups = {
        **dict.fromkeys("bfpv", "1"),
        **dict.fromkeys("cgjkqsxz", "2"),
        **dict.fromkeys("dt", "3"),
        "l": "4",
        **dict.fromkeys("mn", "5"),
        "r": "6",
    }
    first = normalized[0].upper()
    digits: list[str] = []
    previous = groups.get(normalized[0], "")
    for char in normalized[1:]:
        digit = groups.get(char, "")
        if digit and digit != previous:
            digits.append(digit)
        previous = digit
    return (first + "".join(digits) + "000")[:4]


def _next_poll(frequency: str, current: datetime) -> datetime:
    return (
        current
        + {
            "publication": timedelta(days=1),
            "daily": timedelta(days=1),
            "weekly": timedelta(days=7),
            "monthly": timedelta(days=30),
        }[frequency]
    )


def _aware(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def _cost_period_bounds(frequency: str, current: datetime) -> tuple[datetime, datetime]:
    current = _aware(current)
    day_start = current.replace(hour=0, minute=0, second=0, microsecond=0)
    if frequency == "monthly":
        start = day_start.replace(day=1)
        end = (
            start.replace(year=start.year + 1, month=1)
            if start.month == 12
            else start.replace(month=start.month + 1)
        )
    elif frequency == "weekly":
        start = day_start - timedelta(days=day_start.weekday())
        end = start + timedelta(days=7)
    else:
        # Publication-triggered profiles use the publication-day cost period.
        start = day_start
        end = start + timedelta(days=1)
    return start, end


def _reset_cost_period_if_due(profile: IpWatchProfile, current: datetime) -> None:
    start, _ = _cost_period_bounds(profile.frequency, current)
    last_polled = _aware(profile.last_polled_at) if profile.last_polled_at else None
    if profile.spent_cost_minor_in_period and (last_polled is None or last_polled < start):
        profile.spent_cost_minor_in_period = 0
        if profile.poll_status == "paused_cost_quota":
            profile.poll_status = "active"
            profile.pause_reason = None


def _profile_or_404(
    session: Session, *, context: SessionContext, profile_id: str, for_update: bool = False
) -> IpWatchProfile:
    statement = select(IpWatchProfile).where(
        IpWatchProfile.id == profile_id,
        IpWatchProfile.company_id == context.company.id,
    )
    if for_update:
        statement = statement.with_for_update().execution_options(populate_existing=True)
    profile = session.scalar(statement)
    if profile is None:
        raise HTTPException(status_code=404, detail="Watch profile not found.")
    _docket_or_404(session, context=context, docket_id=profile.docket_id, for_update=for_update)
    return profile


def _hit_context(
    session: Session, *, context: SessionContext, hit_id: str, for_update: bool = False
) -> tuple[IpWatchHit, IpWatchProfile, IpJournalPublication, IpDocketRecord]:
    statement = select(IpWatchHit).where(
        IpWatchHit.id == hit_id,
        IpWatchHit.company_id == context.company.id,
    )
    if for_update:
        statement = statement.with_for_update(of=IpWatchHit).execution_options(
            populate_existing=True
        )
    hit = session.scalar(statement)
    if hit is None:
        raise HTTPException(status_code=404, detail="Watch hit not found.")
    profile = session.scalar(
        select(IpWatchProfile).where(
            IpWatchProfile.id == hit.profile_id,
            IpWatchProfile.company_id == context.company.id,
        )
    )
    if profile is None:
        raise HTTPException(status_code=404, detail="Watch hit not found.")
    try:
        docket = _docket_or_404(
            session, context=context, docket_id=profile.docket_id, for_update=for_update
        )
    except HTTPException as exc:
        if exc.status_code != 404:
            raise
        raise HTTPException(status_code=404, detail="Watch hit not found.") from exc
    # A lock wait can span a revocation. Authorize the linked source in a
    # fresh statement after the existing hit and target-docket locks.
    visible_dockets = watch_visible_dockets(session, context=context)
    publication = session.scalar(
        select(IpJournalPublication).where(
            IpJournalPublication.id == hit.publication_id,
            IpJournalPublication.company_id == context.company.id,
            watch_source_access(context.company.id, visible_dockets),
        )
    )
    if publication is None:
        raise HTTPException(status_code=404, detail="Watch hit not found.")
    return hit, profile, publication, docket


def create_watch_profile(
    session: Session,
    *,
    context: SessionContext,
    payload: IpWatchProfileCreateRequest,
) -> IpWatchProfile:
    locked = _lock_ip_writer_context(
        session, context=context, required_capability="ip:watch_manage"
    )
    if payload.provider_key.strip() != MANUAL_JOURNAL_PROVIDER:
        _assert_automated_watch_available(session, context=locked)
    docket = _docket_or_404(session, context=locked, docket_id=payload.docket_id, for_update=True)
    recipient_ids = sorted(set(payload.recipient_membership_ids))
    recipients = list(
        session.scalars(
            select(CompanyMembership).where(
                CompanyMembership.company_id == locked.company.id,
                CompanyMembership.id.in_(recipient_ids),
                CompanyMembership.is_active.is_(True),
            )
        )
    )
    if {item.id for item in recipients} != set(recipient_ids):
        raise HTTPException(status_code=422, detail="Every watch recipient must be active.")
    now = _now()
    row = IpWatchProfile(
        company_id=locked.company.id,
        docket_id=docket.id,
        name=payload.name.strip(),
        provider_key=payload.provider_key.strip(),
        word_terms_json=sorted(
            {_normalize(item) for item in payload.word_terms if _normalize(item)}
        ),
        phonetic_terms_json=sorted(
            {_normalize(item) for item in payload.phonetic_terms if _normalize(item)}
        ),
        device_references_json=sorted(set(payload.device_references)),
        class_numbers_json=sorted(set(payload.class_numbers)),
        proprietor_terms_json=sorted(
            {_normalize(item) for item in payload.proprietor_terms if _normalize(item)}
        ),
        jurisdictions_json=sorted({item.strip().upper() for item in payload.jurisdictions}),
        frequency=payload.frequency,
        recipient_membership_ids_json=recipient_ids,
        max_cost_minor_per_period=payload.max_cost_minor_per_period,
        spent_cost_minor_in_period=0,
        cost_currency=payload.cost_currency.upper(),
        poll_status="active",
        # A manual profile is compared at intake; it has no poll to schedule.
        next_poll_at=None if payload.provider_key.strip() == MANUAL_JOURNAL_PROVIDER else now,
        criteria_version=CRITERIA_VERSION,
        created_by_membership_id=locked.membership.id,
    )
    session.add(row)
    session.flush()
    record_from_context(
        session,
        locked,
        action="ip_watch.profile_created",
        target_type="ip_watch_profile",
        target_id=row.id,
        matter_id=docket.matter_id,
        ip_docket_id=docket.id,
        metadata={"frequency": row.frequency, "recipient_count": len(recipient_ids)},
    )
    session.commit()
    session.refresh(row)
    return row


def update_watch_profile_status(
    session: Session,
    *,
    context: SessionContext,
    profile_id: str,
    payload: IpWatchProfileUpdateRequest,
) -> IpWatchProfileStatusResponse:
    locked = _lock_ip_writer_context(
        session, context=context, required_capability="ip:watch_manage"
    )
    profile = _profile_or_404(session, context=locked, profile_id=profile_id, for_update=True)
    if profile.version != payload.expected_version:
        raise HTTPException(status_code=409, detail="Watch profile changed; reload and retry.")
    manual = profile.provider_key == MANUAL_JOURNAL_PROVIDER
    if payload.poll_status == "active" and not manual:
        _assert_automated_watch_available(session, context=locked)
    profile.poll_status = payload.poll_status
    profile.pause_reason = None if payload.poll_status == "active" else payload.reason.strip()
    # Only an automated source has a poll to schedule.
    profile.next_poll_at = _now() if payload.poll_status == "active" and not manual else None
    profile.version += 1
    record_from_context(
        session,
        locked,
        action="ip_watch.profile_status_changed",
        target_type="ip_watch_profile",
        target_id=profile.id,
        ip_docket_id=profile.docket_id,
        metadata={"poll_status": profile.poll_status, "reason": payload.reason},
    )
    # Count after our own write, under the existing writer/context fences.
    # Resolve the whole receipt before commit: a failed count read must not
    # report a failed save after the profile and its audit were committed.
    session.flush()
    result = IpWatchProfileStatusResponse(
        **IpWatchProfileResponse.model_validate(profile).model_dump(),
        intake_profile_count=_intake_profile_count(session, context=locked),
    )
    session.commit()
    return result


def _publication_fingerprint(provider_key: str, payload: IpJournalPublicationCreate) -> str:
    return _fingerprint(
        {
            "provider": provider_key,
            "journal": payload.journal_number,
            "date": payload.journal_date.isoformat(),
            "kind": payload.publication_kind,
            "application": _normalize(payload.application_number),
            "classes": sorted(payload.class_numbers),
            "source_page": payload.source_page,
            "source_url": payload.source_url,
        }
    )


def _publication_content(
    item: IpJournalPublicationCreate | IpJournalPublication,
) -> dict[str, Any]:
    """What the operator recorded beyond the fingerprint identity."""

    if isinstance(item, IpJournalPublication):
        return {
            "application_id": item.application_id,
            "mark_text": item.mark_text,
            "device_reference": item.device_reference,
            "proprietor_name": item.proprietor_name,
            "goods_services": item.goods_services_json,
            "publication_scope": item.publication_scope_json,
            "raw_evidence": item.raw_evidence_json,
        }
    return {
        "application_id": item.application_id,
        "mark_text": item.mark_text.strip() if item.mark_text else None,
        "device_reference": item.device_reference,
        "proprietor_name": item.proprietor_name.strip() if item.proprietor_name else None,
        "goods_services": item.goods_services,
        "publication_scope": item.publication_scope,
        "raw_evidence": item.raw_evidence,
    }


def _intake_profiles_statement(session: Session, *, context: SessionContext) -> Any:
    """Visible watch profiles a journal capture is compared with (one predicate)."""

    return (
        select(IpWatchProfile)
        .join(
            IpDocketRecord,
            (IpDocketRecord.id == IpWatchProfile.docket_id)
            & (IpDocketRecord.company_id == IpWatchProfile.company_id),
        )
        .outerjoin(
            Matter,
            (Matter.id == IpDocketRecord.matter_id)
            & (Matter.company_id == IpDocketRecord.company_id),
        )
        .where(
            IpWatchProfile.company_id == context.company.id,
            IpWatchProfile.poll_status.in_(INTAKE_PROFILE_STATUSES),
            IpDocketRecord.is_active.is_(True),
            IpDocketRecord.archived_by_matter_disposal.is_(False),
            or_(IpDocketRecord.matter_id.is_(None), Matter.is_active.is_(True)),
            visible_ip_dockets_filter(session, context=context),
        )
    )


def _intake_profile_count(session: Session, *, context: SessionContext) -> int:
    return session.scalar(
        select(func.count()).select_from(
            _intake_profiles_statement(session, context=context)
            .with_only_columns(IpWatchProfile.id)
            .subquery()
        )
    ) or 0


# A viewer's own recent captures stay visible to them without a hit. Bounded so
# the listing query stays cheap; older own zero-hit captures fall back to the
# hit and docket rules below.
OWN_CAPTURE_RUN_WINDOW = 500


def watch_visible_dockets(
    session: Session, *, context: SessionContext, operational: bool = False
) -> Any:
    active_profile = (
        IpDocketRecord.is_active.is_(True)
        & IpDocketRecord.archived_by_matter_disposal.is_(False)
        & or_(IpDocketRecord.matter_id.is_(None), Matter.is_active.is_(True))
    )
    statement = (
        select(IpDocketRecord.id, IpDocketRecord.title, active_profile.label("active_profile"))
        .outerjoin(
            Matter,
            (Matter.id == IpDocketRecord.matter_id)
            & (Matter.company_id == IpDocketRecord.company_id),
        )
        .where(
            IpDocketRecord.company_id == context.company.id,
            visible_ip_dockets_filter(session, context=context),
        )
    )
    if operational:
        statement = statement.where(
            active_profile,
            IpDocketRecord.status.notin_(TERMINAL_IP_DOCKET_STATUSES),
            or_(
                IpDocketRecord.matter_id.is_(None),
                Matter.status.in_((MatterStatus.INTAKE, MatterStatus.ACTIVE, MatterStatus.ON_HOLD)),
            ),
        )
    return statement.cte("watch_visible_dockets")


def _visible_source_applications(
    company_id: str, visible_dockets: Any, *, operational: bool = False
) -> Any:
    statement = select(TrademarkApplication.id).where(
        TrademarkApplication.company_id == company_id,
        TrademarkApplication.docket_id.in_(select(visible_dockets.c.id)),
    )
    if operational:
        statement = statement.where(
            TrademarkApplication.is_active.is_(True),
            TrademarkApplication.filing_phase.notin_(TERMINAL_APPLICATION_PHASES),
        )
    return statement


def watch_source_access(
    company_id: str, visible_dockets: Any, *, operational: bool = False
) -> Any:
    """A watch on one docket never grants access to a different source docket."""
    return or_(
        IpJournalPublication.application_id.is_(None),
        IpJournalPublication.application_id.in_(
            _visible_source_applications(company_id, visible_dockets, operational=operational)
        ),
    )


def _visible_profiles(company_id: str, visible_dockets: Any, *, active_only: bool = False) -> Any:
    dockets = select(visible_dockets.c.id)
    if active_only:
        dockets = dockets.where(visible_dockets.c.active_profile)
    return select(IpWatchProfile.id).where(
        IpWatchProfile.company_id == company_id,
        IpWatchProfile.docket_id.in_(dockets),
    )


def _visible_hits_statement(company_id: str, visible_dockets: Any, *, profiles: Any = None) -> Any:
    if profiles is None:
        profiles = _visible_profiles(company_id, visible_dockets)
    return (
        select(IpWatchHit)
        .join(
            IpJournalPublication,
            (IpJournalPublication.id == IpWatchHit.publication_id)
            & (IpJournalPublication.company_id == IpWatchHit.company_id),
        )
        .where(
            IpWatchHit.company_id == company_id,
            IpWatchHit.profile_id.in_(profiles),
            watch_source_access(company_id, visible_dockets),
        )
    )


def _visible_publications_condition(
    session: Session, *, context: SessionContext, visible_dockets: Any = None
) -> Any:
    """The one predicate for which journal entries a viewer may see.

    An entry linked to an application is visible when that application's docket
    is visible. An unlinked entry is visible when it produced a hit on a watch
    profile the viewer can see, or the viewer recorded it. An unlinked capture
    whose only hits are on walled dockets therefore stays behind the wall, with
    its capture notes.
    """

    if visible_dockets is None:
        visible_dockets = watch_visible_dockets(session, context=context)
    has_visible_hit = (
        select(IpWatchHit.id)
        .where(
            IpWatchHit.company_id == context.company.id,
            IpWatchHit.publication_id == IpJournalPublication.id,
            IpWatchHit.profile_id.in_(_visible_profiles(context.company.id, visible_dockets)),
        )
        .exists()
    )
    own_ids: set[str] = set()
    for ids in session.scalars(
        select(IpJournalIngestionRun.publication_ids_json)
        .where(
            IpJournalIngestionRun.company_id == context.company.id,
            IpJournalIngestionRun.requested_by_membership_id == context.membership.id,
            IpJournalIngestionRun.publications_seen > 0,
        )
        .order_by(IpJournalIngestionRun.created_at.desc())
        .limit(OWN_CAPTURE_RUN_WINDOW)
    ):
        own_ids.update(ids or [])
    unlinked_visible = [has_visible_hit]
    if own_ids:
        unlinked_visible.append(IpJournalPublication.id.in_(sorted(own_ids)))
    return watch_source_access(context.company.id, visible_dockets) & or_(
        IpJournalPublication.application_id.is_not(None), *unlinked_visible
    )


def _visible_runs_condition(
    session: Session, *, context: SessionContext, visible_dockets: Any, publications: Any = None
) -> Any:
    # Run counters and fingerprints describe the entire capture. Do not present a
    # partly hidden run as if those original counters described only visible rows.
    company_id = context.company.id
    if publications is None:
        publications = _visible_publications_condition(
            session, context=context, visible_dockets=visible_dockets
        )
    publication_ids = select(IpJournalPublication.id).where(
        IpJournalPublication.company_id == company_id, publications
    )
    hit_ids = _visible_hits_statement(company_id, visible_dockets).with_only_columns(IpWatchHit.id)
    postgresql = session.get_bind().dialect.name == "postgresql"
    array_elements = func.jsonb_array_elements_text if postgresql else func.json_each
    json_type = func.jsonb_typeof if postgresql else func.json_type

    def all_visible(column: Any, allowed: Any) -> Any:
        ids = array_elements(column).table_valued("value")
        hidden_id = (
            select(1)
            .select_from(ids)
            .where(or_(ids.c.value.is_(None), ids.c.value.not_in(allowed.correlate(None))))
            .correlate(IpJournalIngestionRun)
            .exists()
        )
        # CASE keeps a malformed (non-array) capture from reaching the array
        # expansion, which would fail the whole read; such a run is hidden.
        return case((json_type(column) == "array", ~hidden_id), else_=false())

    return all_visible(IpJournalIngestionRun.publication_ids_json, publication_ids) & all_visible(
        IpJournalIngestionRun.hit_ids_json, hit_ids
    )


def _evidence_responses(
    session: Session,
    *,
    context: SessionContext,
    publications: Iterable[IpJournalPublication] = (),
    hits: Iterable[IpWatchHit] = (),
    handoffs: Iterable[IpWatchHandoff] = (),
) -> tuple[
    list[IpJournalPublicationResponse], list[IpWatchHitResponse], list[IpWatchHandoffResponse]
]:
    publication_rows = [IpJournalPublicationResponse.model_validate(row) for row in publications]
    hit_rows = [IpWatchHitResponse.model_validate(row) for row in hits]
    handoff_rows = [IpWatchHandoffResponse.model_validate(row) for row in handoffs]
    snapshots = [*hit_rows, *handoff_rows]
    predecessor_ids = {row.supersedes_publication_id for row in publication_rows} | {
        row.source_snapshot_json.get("supersedes_publication_id") for row in snapshots
    }
    predecessor_ids.discard(None)
    prior_hit_ids = {row.duplicate_of_hit_id for row in hit_rows if row.duplicate_of_hit_id}
    if not predecessor_ids and not prior_hit_ids:
        return publication_rows, hit_rows, handoff_rows
    visible_dockets = watch_visible_dockets(session, context=context)
    if predecessor_ids:
        allowed = set(session.scalars(
            select(IpJournalPublication.id).where(
                IpJournalPublication.company_id == context.company.id,
                IpJournalPublication.id.in_(predecessor_ids),
                _visible_publications_condition(
                    session, context=context, visible_dockets=visible_dockets
                ),
            )
        ))
        for row in publication_rows:
            if row.supersedes_publication_id not in allowed:
                row.supersedes_publication_id = None
        for row in snapshots:
            predecessor_id = row.source_snapshot_json.get("supersedes_publication_id")
            if predecessor_id is not None and predecessor_id not in allowed:
                row.source_snapshot_json = {
                    **row.source_snapshot_json, "supersedes_publication_id": None
                }
    if prior_hit_ids:
        allowed_hits = set(session.scalars(
            _visible_hits_statement(context.company.id, visible_dockets)
            .with_only_columns(IpWatchHit.id)
            .where(IpWatchHit.id.in_(prior_hit_ids))
        ))
        for row in hit_rows:
            if row.duplicate_of_hit_id not in allowed_hits:
                row.duplicate_of_hit_id = None
    return publication_rows, hit_rows, handoff_rows


def _similarity(profile: IpWatchProfile, publication: IpJournalPublication) -> dict[str, Any]:
    candidate = _normalize(publication.mark_text)
    word_rows = [
        {
            "term": term,
            "score": round(SequenceMatcher(None, term, candidate).ratio(), 4) if candidate else 0,
            "contains": bool(term and candidate and (term in candidate or candidate in term)),
        }
        for term in profile.word_terms_json
    ]
    phonetic_rows = [
        {
            "term": term,
            "term_code": _soundex(term),
            "candidate_code": _soundex(candidate),
            "matched": bool(candidate and _soundex(term) == _soundex(candidate)),
        }
        for term in profile.phonetic_terms_json
    ]
    publication_classes = set(publication.class_numbers_json)
    profile_classes = set(profile.class_numbers_json)
    class_overlap = sorted(publication_classes & profile_classes)
    proprietor = _normalize(publication.proprietor_name)
    proprietor_matches = (
        [term for term in profile.proprietor_terms_json if term in proprietor or proprietor in term]
        if proprietor
        else []
    )
    # Normalised on match, so profiles saved before the canonical vocabulary
    # (for example "INDIA") still match without migrating stored text.
    profile_jurisdictions = {
        canonical_jurisdiction(item) or item.strip().upper() for item in profile.jurisdictions_json
    }
    jurisdiction_match = not profile_jurisdictions or (
        canonical_jurisdiction(publication.jurisdiction) or publication.jurisdiction.upper()
    ) in profile_jurisdictions
    supplied_device = (publication.raw_evidence_json or {}).get("device_similarity")
    supplied_device_match = bool(
        isinstance(supplied_device, dict)
        and supplied_device.get("matched") is True
        and supplied_device.get("profile_reference") in profile.device_references_json
        and supplied_device.get("candidate_reference") == publication.device_reference
    )
    device_match = bool(
        publication.device_reference
        and profile.device_references_json
        and (
            publication.device_reference in profile.device_references_json or supplied_device_match
        )
    )
    matched = (
        bool(
            any(row["contains"] or row["score"] >= 0.6 for row in word_rows)
            or any(row["matched"] for row in phonetic_rows)
            or device_match
            or class_overlap
            or proprietor_matches
        )
        and jurisdiction_match
    )
    ai_advisory = bool(isinstance(supplied_device, dict) and supplied_device.get("method") == "ai")
    return {
        "version": SIMILARITY_VERSION,
        "matched": matched,
        "word": word_rows,
        "phonetic": phonetic_rows,
        "device": {
            "matched": device_match,
            "profile_references": profile.device_references_json,
            "candidate_reference": publication.device_reference,
            "supplied_evidence": supplied_device,
        },
        "class_overlap": class_overlap,
        "proprietor_matches": proprietor_matches,
        "jurisdiction_match": jurisdiction_match,
        "ai_advisory": ai_advisory,
    }


def _source_snapshot(publication: IpJournalPublication) -> dict[str, Any]:
    return {
        "publication_id": publication.id,
        "journal_number": publication.journal_number,
        "journal_date": publication.journal_date.isoformat(),
        "publication_kind": publication.publication_kind,
        "application_number": publication.application_number,
        "mark_text": publication.mark_text,
        "device_reference": publication.device_reference,
        "proprietor_name": publication.proprietor_name,
        "office": publication.office,
        "jurisdiction": publication.jurisdiction,
        "class_numbers": publication.class_numbers_json,
        "goods_services": publication.goods_services_json,
        "publication_scope": publication.publication_scope_json,
        "source_url": publication.source_url,
        "source_page": publication.source_page,
        "source_status": publication.source_status,
        "source_fingerprint": publication.source_fingerprint,
        "supersedes_publication_id": publication.supersedes_publication_id,
        "raw_evidence": publication.raw_evidence_json,
    }


def _record_hit_event(
    session: Session,
    *,
    context: SessionContext,
    profile: IpWatchProfile,
    publication: IpJournalPublication,
    hit: IpWatchHit,
) -> None:
    docket = _docket_or_404(session, context=context, docket_id=profile.docket_id, for_update=True)
    application = None
    if publication.application_id:
        application = session.scalar(
            select(TrademarkApplication).where(
                TrademarkApplication.id == publication.application_id,
                TrademarkApplication.company_id == context.company.id,
                TrademarkApplication.docket_id == docket.id,
            )
        )
    effective_at = datetime.combine(publication.journal_date, time.min, tzinfo=UTC)
    event = append_ip_docket_event(
        session,
        context=context,
        docket_id=docket.id,
        payload=IpDocketEventCreateRequest(
            expected_lifecycle_version=docket.lifecycle_version,
            expected_application_version=application.version if application else None,
            application_id=application.id if application else None,
            event_kind="publication",
            source="integration",
            source_reference=publication.id,
            effective_at=effective_at,
            responsible_membership_id=profile.recipient_membership_ids_json[0],
            reason="Journal watch candidate requires attorney review.",
            evidence_refs=[publication.source_url],
            candidate_status="candidate",
            payload={
                "watch_hit_id": hit.id,
                "watch_profile_id": profile.id,
                "recipient_membership_ids": profile.recipient_membership_ids_json,
                "source_status": publication.source_status,
                "ai_advisory": hit.ai_advisory,
            },
        ),
        commit=False,
    )
    enqueue_domain_event(
        session,
        company_id=context.company.id,
        event_key=f"ip-watch-hit:{hit.id}:1",
        event_type="ip.watch_hit.created",
        schema_version=1,
        aggregate_type="ip_watch_hit",
        aggregate_id=hit.id,
        aggregate_version=hit.version,
        occurred_at=_now(),
        effective_at=effective_at,
        source_command_id=f"ip_watch_hit:{hit.id}",
        source_event_id=event.id,
        producer="caseops.ip_watch",
        confidentiality="privileged",
        correlation_id=f"ip-watch-hit:{hit.id}",
        payload={
            "watch_hit_id": hit.id,
            "target_id": docket.id,
            "source_evidence_id": publication.id,
            "recipient_profile_id": profile.id,
        },
    )
    recipients = list(
        session.scalars(
            select(CompanyMembership).where(
                CompanyMembership.company_id == context.company.id,
                CompanyMembership.id.in_(profile.recipient_membership_ids_json),
                CompanyMembership.is_active.is_(True),
            )
        )
    )
    for recipient in recipients:
        intent = enqueue_notification_delivery_intent(
            session,
            context=context,
            recipient_membership=recipient,
            channel="in_app",
            event_type="ip_watch_hit_created",
            source_type="ip_watch_hit",
            source_id=hit.id,
            ip_docket=docket,
            title=(
                "Trademark journal watch hit: "
                f"{publication.mark_text or publication.application_number}"
            ),
            body=(
                f"Review journal {publication.journal_number} evidence for {docket.title}. "
                "Similarity is advisory; verify the official source before acting."
            ),
            scheduled_for=_now(),
            critical=False,
            schedule_source_type="ip_watch_profile",
            schedule_source_id=profile.id,
        )
        if intent is not None:
            process_notification_delivery_intent(
                session,
                intent_id=intent.id,
                context=context,
            )


def ingest_journal(
    session: Session,
    *,
    context: SessionContext,
    payload: IpJournalIngestRequest,
) -> tuple[
    IpJournalIngestionRun, list[IpJournalPublicationResponse], list[IpWatchHitResponse], bool
]:
    locked = _lock_ip_writer_context(
        session, context=context, required_capability="ip:watch_manage"
    )
    if payload.external_call:
        _assert_automated_watch_available(session, context=locked)
    request_sha256 = _fingerprint(payload.model_dump(mode="json", exclude={"idempotency_key"}))
    replay = session.scalar(
        select(IpJournalIngestionRun).where(
            IpJournalIngestionRun.company_id == locked.company.id,
            IpJournalIngestionRun.idempotency_key == payload.idempotency_key,
        )
    )
    if replay is not None:
        visible_dockets = watch_visible_dockets(session, context=locked)
        if session.scalar(
            select(IpJournalIngestionRun.id).where(
                IpJournalIngestionRun.id == replay.id,
                _visible_runs_condition(session, context=locked, visible_dockets=visible_dockets),
            )
        ) is None:
            raise HTTPException(status_code=404, detail="Journal ingestion not found.")
        if replay.request_sha256 != request_sha256:
            raise HTTPException(
                status_code=409,
                detail="This idempotency key was already used for a different journal payload.",
            )
        publications = (
            list(
                session.scalars(
                    select(IpJournalPublication).where(
                        IpJournalPublication.company_id == locked.company.id,
                        IpJournalPublication.id.in_(replay.publication_ids_json),
                    )
                )
            )
            if replay.publication_ids_json
            else []
        )
        hits = (
            list(
                session.scalars(
                    select(IpWatchHit).where(
                        IpWatchHit.company_id == locked.company.id,
                        IpWatchHit.id.in_(replay.hit_ids_json),
                    )
                )
            )
            if replay.hit_ids_json
            else []
        )
        publication_rows, hit_rows, _ = _evidence_responses(
            session, context=locked, publications=publications, hits=hits
        )
        return replay, publication_rows, hit_rows, True

    now = _now()
    profiles = list(
        session.scalars(
            _intake_profiles_statement(session, context=locked)
            .with_for_update(of=IpWatchProfile)
            .limit(MAX_ACTIVE_PROFILES_PER_INGEST + 1)
        )
    )
    if not profiles:
        # Recording a run that compares nothing would read as a completed check.
        raise HTTPException(
            status_code=409,
            detail=(
                "No active watch profile can be compared with this journal entry. "
                "Create or resume a watch profile, then capture the entry."
            ),
        )
    if len(payload.publications) > MAX_INGEST_PUBLICATIONS:
        raise HTTPException(
            status_code=422,
            detail=f"Journal ingestion is limited to {MAX_INGEST_PUBLICATIONS} publications.",
        )
    if len(profiles) > MAX_ACTIVE_PROFILES_PER_INGEST:
        raise HTTPException(
            status_code=422,
            detail=(
                "Too many active watch profiles for one interactive ingestion; "
                "pause or partition profiles before retrying."
            ),
        )
    comparison_count = len(profiles) * len(payload.publications)
    if comparison_count > MAX_PROFILE_PUBLICATION_COMPARISONS:
        raise HTTPException(
            status_code=422,
            detail=(
                "Journal ingestion exceeds the bounded profile/publication comparison limit "
                f"of {MAX_PROFILE_PUBLICATION_COMPARISONS}."
            ),
        )
    active_profiles: list[IpWatchProfile] = []
    paused = False
    request_currency = payload.currency.upper()
    for profile in profiles:
        _reset_cost_period_if_due(profile, now)
        if payload.cost_minor and request_currency != profile.cost_currency.upper():
            raise HTTPException(
                status_code=422,
                detail=(
                    "Journal ingestion currency must match every charged watch profile "
                    f"({profile.cost_currency.upper()})."
                ),
            )
        would_spend = profile.spent_cost_minor_in_period + payload.cost_minor
        if profile.max_cost_minor_per_period and would_spend > profile.max_cost_minor_per_period:
            _, period_end = _cost_period_bounds(profile.frequency, now)
            profile.poll_status = "paused_cost_quota"
            profile.pause_reason = (
                f"Cost quota {profile.max_cost_minor_per_period} {profile.cost_currency} minor "
                "units would be exceeded."
            )
            profile.next_poll_at = period_end
            profile.version += 1
            paused = True
            continue
        active_profiles.append(profile)
    run = IpJournalIngestionRun(
        company_id=locked.company.id,
        provider_key=payload.provider_key,
        idempotency_key=payload.idempotency_key,
        request_sha256=request_sha256,
        status="paused_cost_quota" if paused and not active_profiles else "pending",
        external_call=payload.external_call,
        cost_minor=payload.cost_minor,
        currency=request_currency,
        publications_seen=len(payload.publications),
        requested_by_membership_id=locked.membership.id,
        started_at=now,
    )
    session.add(run)
    session.flush()
    if not active_profiles:
        run.completed_at = now
        session.commit()
        session.refresh(run)
        return run, [], [], False

    created_publications: list[IpJournalPublication] = []
    created_hits: list[IpWatchHit] = []
    duplicate_hits = 0
    stale_alert = False
    item_fingerprints = [
        (item, _publication_fingerprint(payload.provider_key, item))
        for item in payload.publications
    ]
    fingerprints = [fingerprint for _, fingerprint in item_fingerprints]
    existing_publications = list(
        session.scalars(
            select(IpJournalPublication).where(
                IpJournalPublication.company_id == locked.company.id,
                IpJournalPublication.source_fingerprint.in_(fingerprints),
            )
        )
    )
    publications_by_fingerprint = {
        publication.source_fingerprint: publication for publication in existing_publications
    }
    application_ids = {item.application_id for item in payload.publications if item.application_id}
    if application_ids:
        visible_dockets = watch_visible_dockets(session, context=locked)
        visible_ids = set(session.scalars(
            _visible_source_applications(locked.company.id, visible_dockets).where(
                TrademarkApplication.id.in_(application_ids)
            )
        ))
        if visible_ids != application_ids:
            raise HTTPException(status_code=404, detail="Trademark application not found.")
    predecessor_ids = {
        item.supersedes_publication_id
        for item in payload.publications
        if item.supersedes_publication_id
    }
    predecessors = (
        list(
            session.scalars(
                select(IpJournalPublication).where(
                    IpJournalPublication.company_id == locked.company.id,
                    IpJournalPublication.id.in_(predecessor_ids),
                    # Only an entry the operator can see can be corrected.
                    _visible_publications_condition(session, context=locked),
                )
            )
        )
        if predecessor_ids
        else []
    )
    predecessors_by_id = {publication.id: publication for publication in predecessors}
    candidate_publications_by_id: dict[str, IpJournalPublication] = {}
    for index, (item, fingerprint) in enumerate(item_fingerprints):
        publication = publications_by_fingerprint.get(fingerprint)
        if publication is not None and _publication_content(publication) != _publication_content(
            item
        ):
            # The record is append-only; silently keeping the old content would
            # drop what the operator just captured. Point at the recorded entry
            # (when the operator may see it); a correction is recorded only when
            # the journal itself publishes one.
            visible = session.scalar(
                select(IpJournalPublication.id).where(
                    IpJournalPublication.id == publication.id,
                    _visible_publications_condition(session, context=locked),
                )
            )
            raise HTTPException(
                status_code=409,
                detail={
                    "type": "journal_entry_already_recorded",
                    "detail": (
                        f"Journal {publication.journal_number}, application "
                        f"{publication.application_number} is already recorded with "
                        "different details or evidence. The first capture is kept "
                        "unchanged. Review the recorded entry; record a correction or "
                        "re-advertisement only if the journal itself published one."
                    ),
                    "publication_id": visible,
                },
            )
        if publication is None:
            predecessor = None
            if item.supersedes_publication_id:
                predecessor = predecessors_by_id.get(item.supersedes_publication_id)
                if predecessor is None:
                    raise HTTPException(status_code=404, detail="Superseded publication not found.")
                if _normalize(predecessor.application_number) != _normalize(
                    item.application_number
                ):
                    raise HTTPException(
                        status_code=422,
                        detail=[
                            {
                                "loc": ["body", "publications", index, "application_number"],
                                "msg": (
                                    "A correction keeps the application number of the entry "
                                    f"it corrects ({predecessor.application_number})."
                                ),
                                "type": "value_error",
                            }
                        ],
                    )
            retrieved = item.source_retrieved_at
            delay = max(
                0,
                int(
                    (
                        (retrieved or now)
                        - datetime.combine(item.journal_date, time.min, tzinfo=UTC)
                    ).total_seconds()
                    // 3600
                ),
            )
            stale = item.source_status == "stale" or delay > STALE_AFTER_HOURS
            stale_alert = stale_alert or stale
            publication = IpJournalPublication(
                company_id=locked.company.id,
                application_id=item.application_id,
                provider_key=payload.provider_key,
                journal_number=item.journal_number.strip(),
                journal_date=item.journal_date,
                publication_kind=item.publication_kind,
                application_number=item.application_number.strip(),
                mark_text=item.mark_text.strip() if item.mark_text else None,
                device_reference=item.device_reference,
                proprietor_name=item.proprietor_name.strip() if item.proprietor_name else None,
                office=item.office.strip(),
                jurisdiction=item.jurisdiction.strip().upper(),
                class_numbers_json=sorted(item.class_numbers),
                goods_services_json=item.goods_services,
                publication_scope_json=item.publication_scope,
                source_url=item.source_url,
                source_page=item.source_page,
                source_status=item.source_status,
                source_retrieved_at=retrieved,
                parser_version=item.parser_version,
                attribution_json=item.attribution,
                raw_evidence_json=item.raw_evidence,
                source_fingerprint=fingerprint,
                supersedes_publication_id=item.supersedes_publication_id,
                correction_reason=item.correction_reason,
                ingestion_delay_hours=delay,
            )
            session.add(publication)
            session.flush()
            created_publications.append(publication)
            publications_by_fingerprint[fingerprint] = publication
        stale_alert = stale_alert or (
            publication.source_status == "stale"
            or publication.ingestion_delay_hours > STALE_AFTER_HOURS
        )
        candidate_publications_by_id[publication.id] = publication

    candidate_publications = list(candidate_publications_by_id.values())
    profile_ids = [profile.id for profile in active_profiles]
    publication_ids = [publication.id for publication in candidate_publications]
    existing_hits = list(
        session.scalars(
            select(IpWatchHit).where(
                IpWatchHit.company_id == locked.company.id,
                IpWatchHit.profile_id.in_(profile_ids),
                IpWatchHit.publication_id.in_(publication_ids),
            )
        )
    )
    hits_by_pair = {(hit.profile_id, hit.publication_id): hit for hit in existing_hits}
    application_keys = {
        publication.application_number.lower() for publication in candidate_publications
    }
    history_rows = list(
        session.execute(
            select(IpWatchHit, IpJournalPublication.application_number)
            .join(
                IpJournalPublication,
                (IpJournalPublication.id == IpWatchHit.publication_id)
                & (IpJournalPublication.company_id == IpWatchHit.company_id),
            )
            .where(
                IpWatchHit.company_id == locked.company.id,
                IpWatchHit.profile_id.in_(profile_ids),
                func.lower(IpJournalPublication.application_number).in_(application_keys),
            )
            .order_by(IpWatchHit.created_at.desc())
        )
    )
    latest_by_application: dict[tuple[str, str], IpWatchHit] = {}
    for historical_hit, application_number in history_rows:
        latest_by_application.setdefault(
            (historical_hit.profile_id, _normalize(application_number)), historical_hit
        )

    planned_hits: list[tuple[IpWatchProfile, IpJournalPublication, dict[str, Any]]] = []
    for publication in candidate_publications:
        for profile in active_profiles:
            evidence = _similarity(profile, publication)
            if not evidence["matched"]:
                continue
            existing = hits_by_pair.get((profile.id, publication.id))
            if existing is not None:
                duplicate_hits += 1
                continue
            planned_hits.append((profile, publication, evidence))
    if len(planned_hits) > MAX_HITS_PER_INGEST:
        raise HTTPException(
            status_code=422,
            detail=f"Journal ingestion is limited to {MAX_HITS_PER_INGEST} resulting hits.",
        )

    for profile, publication, evidence in planned_hits:
        prior = None
        if publication.supersedes_publication_id:
            prior = hits_by_pair.get((profile.id, publication.supersedes_publication_id))
        if prior is None:
            prior = latest_by_application.get(
                (profile.id, _normalize(publication.application_number))
            )
        hit = IpWatchHit(
            company_id=locked.company.id,
            profile_id=profile.id,
            publication_id=publication.id,
            duplicate_of_hit_id=prior.id if prior else None,
            compared_mark_json={
                "word_terms": profile.word_terms_json,
                "phonetic_terms": profile.phonetic_terms_json,
                "device_references": profile.device_references_json,
            },
            candidate_mark_json={
                "mark_text": publication.mark_text,
                "device_reference": publication.device_reference,
                "application_number": publication.application_number,
                "proprietor_name": publication.proprietor_name,
            },
            classes_goods_json={
                "classes": publication.class_numbers_json,
                "goods_services": publication.goods_services_json,
                "scope": publication.publication_scope_json,
            },
            similarity_evidence_json=evidence,
            ai_advisory=evidence["ai_advisory"],
            advisory_notice=AI_ADVISORY_NOTICE,
            source_url=publication.source_url,
            source_status=publication.source_status,
            source_snapshot_json=_source_snapshot(publication),
            hit_date=publication.journal_date,
            stale_source_alert=(
                publication.source_status == "stale"
                or publication.ingestion_delay_hours > STALE_AFTER_HOURS
            ),
            deadline_confirmation_state="pending_confirmation",
        )
        session.add(hit)
        session.flush()
        _record_hit_event(
            session,
            context=locked,
            profile=profile,
            publication=publication,
            hit=hit,
        )
        created_hits.append(hit)
        hits_by_pair[(profile.id, publication.id)] = hit
        latest_by_application[(profile.id, _normalize(publication.application_number))] = hit

    for profile in active_profiles:
        profile.spent_cost_minor_in_period += payload.cost_minor
        profile.last_polled_at = now
        profile.next_poll_at = (
            None
            if profile.provider_key == MANUAL_JOURNAL_PROVIDER
            else _next_poll(profile.frequency, now)
        )
        profile.poll_status = "active"
        profile.pause_reason = None
        profile.version += 1
    run.status = "succeeded"
    run.publications_created = len(created_publications)
    run.hits_created = len(created_hits)
    run.duplicate_hits = duplicate_hits
    run.publication_ids_json = [row.id for row in candidate_publications]
    run.hit_ids_json = [row.id for row in created_hits]
    run.stale_source_alert = stale_alert
    run.completed_at = _now()
    record_from_context(
        session,
        locked,
        action="ip_watch.journal_ingested",
        target_type="ip_journal_ingestion_run",
        target_id=run.id,
        metadata={
            "publications_created": run.publications_created,
            "hits_created": run.hits_created,
            "duplicate_hits": run.duplicate_hits,
            "stale_source_alert": run.stale_source_alert,
            "external_call": run.external_call,
        },
    )
    publication_rows, hit_rows, _ = _evidence_responses(
        session, context=locked, publications=candidate_publications, hits=created_hits
    )
    try:
        session.commit()
    except IntegrityError as exc:
        session.rollback()
        raise HTTPException(
            status_code=409,
            detail="Journal ingestion conflicted; retry safely.",
        ) from exc
    session.refresh(run)
    return run, publication_rows, hit_rows, False


def decide_watch_hit(
    session: Session,
    *,
    context: SessionContext,
    hit_id: str,
    payload: IpWatchHitDispositionRequest,
) -> IpWatchHitResponse:
    locked = _lock_ip_writer_context(
        session, context=context, required_capability="ip:watch_manage"
    )
    hit, _, publication, _ = _hit_context(session, context=locked, hit_id=hit_id, for_update=True)
    if hit.version != payload.expected_version:
        raise HTTPException(status_code=409, detail="Watch hit changed; reload and retry.")
    if payload.disposition == "new" and hit.disposition != "new":
        raise HTTPException(status_code=422, detail="A reviewed hit cannot return to new.")
    if payload.disposition in FINAL_SOURCE_DEPENDENT_DISPOSITIONS and (
        publication.source_status != "available" or not payload.source_confirmed
    ):
        raise HTTPException(
            status_code=422,
            detail="Open and confirm the available official source before final disposition.",
        )
    now = _now()
    hit.disposition = payload.disposition
    hit.disposition_reason = payload.reason.strip()
    hit.reviewed_by_membership_id = locked.membership.id
    hit.reviewed_at = now
    hit.reviewer_decision_json = {
        "disposition": payload.disposition,
        "reason": payload.reason.strip(),
        "source_confirmed": payload.source_confirmed,
        "source_fingerprint": publication.source_fingerprint,
        "ai_was_advisory": hit.ai_advisory,
        "reviewed_at": now.isoformat(),
    }
    hit.deadline_confirmation_state = (
        "confirmed"
        if payload.source_confirmed and payload.disposition in ACTIONABLE_DISPOSITIONS
        else "pending_confirmation"
    )
    hit.version += 1
    if publication.supersedes_publication_id and payload.source_confirmed:
        prior = session.scalar(
            _visible_hits_statement(
                locked.company.id, watch_visible_dockets(session, context=locked)
            ).where(
                IpWatchHit.profile_id == hit.profile_id,
                IpWatchHit.publication_id == publication.supersedes_publication_id,
            )
        )
        if prior is not None:
            prior.deadline_confirmation_state = "superseded"
            prior.version += 1
    record_from_context(
        session,
        locked,
        action="ip_watch.hit_disposed",
        target_type="ip_watch_hit",
        target_id=hit.id,
        metadata={
            "disposition": hit.disposition,
            "source_confirmed": payload.source_confirmed,
            "deadline_confirmation_state": hit.deadline_confirmation_state,
        },
    )
    session.flush()
    _, hit_rows, _ = _evidence_responses(session, context=locked, hits=[hit])
    session.commit()
    return hit_rows[0]


def create_watch_handoff(
    session: Session,
    *,
    context: SessionContext,
    hit_id: str,
    payload: IpWatchHandoffRequest,
) -> IpWatchHandoffResponse:
    lock_matter_private_authority(session, company_id=context.company.id)
    locked = _lock_ip_writer_context(
        session, context=context, required_capability="ip:watch_manage"
    )
    hit, profile, publication, docket = _hit_context(
        session, context=locked, hit_id=hit_id, for_update=True
    )
    if hit.disposition not in ACTIONABLE_DISPOSITIONS:
        raise HTTPException(status_code=422, detail="Mark the hit relevant before opening action.")
    if publication.source_status != "available" or not hit.reviewer_decision_json.get(
        "source_confirmed"
    ):
        raise HTTPException(status_code=422, detail="Confirmed official source is required.")
    existing = session.scalar(
        select(IpWatchHandoff).where(
            IpWatchHandoff.company_id == locked.company.id,
            IpWatchHandoff.hit_id == hit.id,
            IpWatchHandoff.handoff_kind == payload.handoff_kind,
        )
    )
    if existing is not None:
        return _evidence_responses(session, context=locked, handoffs=[existing])[2][0]
    evidence_note = (
        f"Watch hit {hit.id}; journal {publication.journal_number} dated "
        f"{format_display_date(publication.journal_date)}; source {publication.source_url}; "
        f"review decision: {hit.disposition} - {hit.disposition_reason}."
    )
    target_type: str
    target_id: str
    if payload.handoff_kind == "opposition":
        proceeding = create_ip_proceeding(
            session,
            context=locked,
            docket_id=docket.id,
            payload=IpProceedingCreateRequest(
                application_id=payload.application_id or publication.application_id,
                proceeding_kind="opposition",
                side=payload.represented_side,
                office=publication.office,
                jurisdiction=publication.jurisdiction,
                origin_kind="watch_hit",
                stage="draft",
                source_pending_identifier_allocation=True,
            ),
            commit=False,
        )
        target_type, target_id = "ip_proceeding", proceeding.id
    elif payload.handoff_kind == "task":
        task = create_ip_shared_task(
            session,
            context=locked,
            payload=IpSharedTaskCreateRequest(
                docket_id=docket.id,
                title=payload.title or "Review watch hit",
                description=f"{payload.notes or ''}\n\n{evidence_note}".strip(),
                owner_membership_id=payload.assignee_membership_id,
                due_on=payload.due_on,
                priority="high",
            ),
            commit=False,
        )
        target_type, target_id = "matter_task", task.id
    elif payload.handoff_kind == "deadline":
        assert payload.due_on is not None
        deadline = create_ip_operational_deadline(
            session,
            context=locked,
            payload=IpOperationalDeadlineCreateRequest(
                docket_id=docket.id,
                source="custom",
                kind="opposition_window",
                title=payload.title or "Opposition window",
                notes=f"{payload.notes or ''}\n\n{evidence_note}".strip(),
                due_on=payload.due_on,
                assignee_membership_id=payload.assignee_membership_id,
            ),
            commit=False,
        )
        target_type, target_id = "matter_deadline", deadline.id
    elif payload.handoff_kind == "enforcement_matter":
        matter = create_matter(
            session,
            context=locked,
            payload=MatterCreateRequest(
                title=payload.title or "Trademark enforcement",
                matter_code=payload.matter_code or f"IP-WATCH-{hit.id[:8]}",
                matter_type="trademark_enforcement",
                opposing_party=publication.proprietor_name,
                practice_area="intellectual_property",
                forum_level="advisory",
                description=f"{payload.notes or ''}\n\n{evidence_note}".strip(),
                assignee_membership_id=payload.assignee_membership_id,
                responsible_lawyer_membership_id=payload.assignee_membership_id,
            ),
            commit=False,
            required_capability="matters:create",
        )
        session.refresh(docket)
        create_matter_link(
            session,
            context=locked,
            docket_id=docket.id,
            payload=IpMatterLinkCreateRequest(
                matter_id=matter.id,
                relation_role="enforcement",
                source_reference=publication.source_url,
                reason="Created from confirmed trademark watch hit.",
                expected_docket_updated_at=docket.updated_at,
            ),
            commit=False,
        )
        target_type, target_id = "matter", matter.id
    else:
        session.refresh(docket)
        event = append_ip_docket_event(
            session,
            context=locked,
            docket_id=docket.id,
            payload=IpDocketEventCreateRequest(
                expected_lifecycle_version=docket.lifecycle_version,
                event_kind="publication",
                source="system",
                source_reference=publication.id,
                effective_at=_now(),
                responsible_membership_id=(
                    payload.assignee_membership_id or profile.recipient_membership_ids_json[0]
                ),
                reason="Confirmed watch hit added to the client-report evidence queue.",
                evidence_refs=[publication.source_url],
                payload={
                    "client_report_item": True,
                    "watch_hit_id": hit.id,
                    "reviewer_decision": hit.reviewer_decision_json,
                    "source_snapshot": hit.source_snapshot_json,
                },
            ),
            commit=False,
        )
        target_type, target_id = "ip_docket_event", event.id
    handoff = IpWatchHandoff(
        company_id=locked.company.id,
        hit_id=hit.id,
        handoff_kind=payload.handoff_kind,
        status="completed",
        target_type=target_type,
        target_id=target_id,
        source_snapshot_json=hit.source_snapshot_json,
        reviewer_decision_json=hit.reviewer_decision_json,
        request_json=payload.model_dump(mode="json"),
        created_by_membership_id=locked.membership.id,
        completed_at=_now(),
    )
    session.add(handoff)
    hit.disposition = (
        "enforcement_opened"
        if payload.handoff_kind == "enforcement_matter"
        else "client_instruction"
        if payload.handoff_kind == "client_report_item"
        else hit.disposition
    )
    hit.version += 1
    session.flush()
    record_from_context(
        session,
        locked,
        action="ip_watch.handoff_completed",
        target_type="ip_watch_handoff",
        target_id=handoff.id,
        matter_id=target_id if target_type == "matter" else docket.matter_id,
        ip_docket_id=docket.id,
        metadata={
            "hit_id": hit.id,
            "handoff_kind": handoff.handoff_kind,
            "canonical_target_type": target_type,
            "canonical_target_id": target_id,
        },
    )
    _, _, handoff_rows = _evidence_responses(session, context=locked, handoffs=[handoff])
    session.commit()
    return handoff_rows[0]


def search_journal_publications(
    session: Session,
    *,
    context: SessionContext,
    query: str | None = None,
    limit: int = 25,
) -> list[IpJournalPublicationResponse]:
    """Recorded journal entries the viewer may see, newest first, by text."""

    statement = select(IpJournalPublication).where(
        IpJournalPublication.company_id == context.company.id,
        _visible_publications_condition(session, context=context),
    )
    term = (query or "").strip().lower()
    if term:
        # LIKE wildcards typed by the user are dropped so they cannot widen the search.
        pattern = f"%{re.sub(r'[%_\\]', '', term)}%"
        statement = statement.where(
            or_(
                func.lower(IpJournalPublication.journal_number).like(pattern),
                func.lower(IpJournalPublication.application_number).like(pattern),
                func.lower(func.coalesce(IpJournalPublication.mark_text, "")).like(pattern),
            )
        )
    publications, _, _ = _evidence_responses(
        session, context=context, publications=session.scalars(
            statement.order_by(
                IpJournalPublication.created_at.desc(), IpJournalPublication.id.desc()
            ).limit(limit)
        )
    )
    return publications


WATCH_RUN_LIMIT = 20


def _count(session: Session, statement: Any) -> int:
    return session.scalar(select(func.count()).select_from(statement.subquery())) or 0


def _encode_watch_hit_cursor(hit_date: date, created_at: datetime, hit_id: str) -> str:
    return encode_keyset_payload(
        {"d": hit_date.isoformat(), "c": created_at.isoformat(), "i": hit_id}
    )


def _decode_watch_hit_cursor(value: str) -> tuple[date, datetime, str]:
    detail = "Invalid watch hits pagination cursor."
    payload = decode_keyset_payload(value, detail=detail)
    if set(payload.keys()) != {"d", "c", "i"}:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=detail)
    raw_d, raw_c, raw_i = payload.get("d"), payload.get("c"), payload.get("i")
    if (
        type(raw_d) is not str
        or not raw_d
        or type(raw_c) is not str
        or not raw_c
        or type(raw_i) is not str
        or not raw_i
    ):
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=detail)
    try:
        parsed_d = date.fromisoformat(raw_d)
        parsed_c = datetime.fromisoformat(raw_c)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=detail,
        ) from exc
    return parsed_d, parsed_c, raw_i


def _counted_evidence_page(
    session: Session,
    statement: Any,
    model: Any,
    *,
    limit: int,
    offset: int = 0,
    cursor: Cursor | None = None,
    include_total: bool = True,
) -> tuple[list[Any], int | None, bool]:
    if not include_total:
        page_stmt = statement
        if cursor is not None:
            page_stmt = page_stmt.where(
                keyset_desc_desc(model.created_at, model.id, cursor.updated_at, cursor.id)
            )
        page_stmt = page_stmt.order_by(model.created_at.desc(), model.id.desc())
        if cursor is None and offset > 0:
            page_stmt = page_stmt.offset(offset)
        items = list(
            session.scalars(
                page_stmt.limit(limit + 1).execution_options(populate_existing=True)
            ).all()
        )
        has_more = len(items) > limit
        return items[:limit], None, has_more

    candidates = statement.with_only_columns(model.id, model.created_at).cte()
    totals = select(func.count().label("total")).select_from(candidates).subquery()
    page_stmt = select(candidates)
    if cursor is not None:
        page_stmt = page_stmt.where(
            keyset_desc_desc(
                candidates.c.created_at,
                candidates.c.id,
                cursor.updated_at,
                cursor.id,
            )
        )
    page_stmt = page_stmt.order_by(candidates.c.created_at.desc(), candidates.c.id.desc())
    if cursor is None and offset > 0:
        page_stmt = page_stmt.offset(offset)
    page = page_stmt.limit(limit + 1).subquery()
    rows = session.execute(
        select(model, totals.c.total)
        .select_from(totals)
        .outerjoin(page, true())
        .outerjoin(model, model.id == page.c.id)
        .order_by(page.c.created_at.desc(), page.c.id.desc())
        .execution_options(populate_existing=True)
    ).all()
    items = [row for row, _ in rows if row is not None]
    has_more = len(items) > limit
    return items[:limit], int(rows[0].total), has_more


def list_watch_workspace(
    session: Session,
    *,
    context: SessionContext,
    docket_id: str | None = None,
    limit: int = 100,
    offset: int = 0,
    profiles_cursor: str | None = None,
    hits_cursor: str | None = None,
    publications_cursor: str | None = None,
    include_total: bool = True,
) -> IpWatchWorkspaceResponse:
    """One page of each watch list with optional whole-list totals (B4-ADJ-05).

    The lists used to stop at `limit` with no total, and hits were read only
    for the profiles on that page, so hits on later profiles never appeared.
    """
    if docket_id:
        _docket_or_404(session, context=context, docket_id=docket_id, for_update=False)
    for cursor_value in (profiles_cursor, hits_cursor, publications_cursor):
        validate_cursor_offset_exclusivity(cursor=cursor_value, offset=offset)
    decoded_profiles_cursor = (
        decode_timestamp_cursor(profiles_cursor, detail="Invalid watch profiles pagination cursor.")
        if profiles_cursor is not None
        else None
    )
    decoded_hits_cursor = (
        _decode_watch_hit_cursor(hits_cursor) if hits_cursor is not None else None
    )
    decoded_publications_cursor = (
        decode_timestamp_cursor(
            publications_cursor,
            detail="Invalid watch publications pagination cursor.",
        )
        if publications_cursor is not None
        else None
    )
    company_id = context.company.id
    visible_dockets = watch_visible_dockets(session, context=context)
    profile_statement = select(IpWatchProfile).where(
        IpWatchProfile.id.in_(_visible_profiles(company_id, visible_dockets, active_only=True))
    )
    if docket_id:
        profile_statement = profile_statement.where(IpWatchProfile.docket_id == docket_id)
    profile_page_stmt = profile_statement
    if decoded_profiles_cursor is not None:
        profile_page_stmt = profile_page_stmt.where(
            keyset_desc_desc(
                IpWatchProfile.updated_at,
                IpWatchProfile.id,
                decoded_profiles_cursor.updated_at,
                decoded_profiles_cursor.id,
            )
        )
    profile_page_stmt = profile_page_stmt.order_by(
        IpWatchProfile.updated_at.desc(), IpWatchProfile.id.desc()
    )
    if decoded_profiles_cursor is None and offset > 0:
        profile_page_stmt = profile_page_stmt.offset(offset)
    profile_rows = list(session.scalars(profile_page_stmt.limit(limit + 1)))
    profiles_has_more = len(profile_rows) > limit
    profiles = profile_rows[:limit]
    next_profiles_cursor = (
        encode_cursor(profiles[-1].updated_at, profiles[-1].id)
        if profiles_has_more and profiles
        else None
    )
    if include_total:
        profile_total: int | None = _count(
            session, profile_statement.with_only_columns(IpWatchProfile.id)
        )
        paused_profile_total: int | None = _count(
            session,
            profile_statement.with_only_columns(IpWatchProfile.id).where(
                IpWatchProfile.poll_status != "active"
            ),
        )
    else:
        profile_total = None
        paused_profile_total = None
    hit_candidates = (
        _visible_hits_statement(
            company_id,
            visible_dockets,
            profiles=profile_statement.with_only_columns(IpWatchProfile.id),
        )
        .with_only_columns(IpWatchHit.id, IpWatchHit.hit_date, IpWatchHit.created_at)
        .cte("watch_workspace_hits")
    )
    hit_page_stmt = select(
        hit_candidates.c.id, hit_candidates.c.hit_date, hit_candidates.c.created_at
    )
    if decoded_hits_cursor is not None:
        h_date, h_created, h_id = decoded_hits_cursor
        hit_page_stmt = hit_page_stmt.where(
            keyset_3_desc(
                hit_candidates.c.hit_date,
                hit_candidates.c.created_at,
                hit_candidates.c.id,
                h_date,
                h_created,
                h_id,
            )
        )
    hit_page_stmt = hit_page_stmt.order_by(
        hit_candidates.c.hit_date.desc(),
        hit_candidates.c.created_at.desc(),
        hit_candidates.c.id.desc(),
    )
    if decoded_hits_cursor is None and offset > 0:
        hit_page_stmt = hit_page_stmt.offset(offset)
    hit_page_stmt = hit_page_stmt.limit(limit + 1)

    if include_total:
        hit_page = hit_page_stmt.subquery("watch_workspace_hit_page")
        hit_stats = select(func.count().label("hit_total")).select_from(hit_candidates).subquery()
        raw_hit_rows = session.execute(
            select(
                hit_stats.c.hit_total,
                hit_page.c.id,
                hit_page.c.hit_date,
                hit_page.c.created_at,
            )
            .select_from(hit_stats)
            .outerjoin(hit_page, true())
            .order_by(
                hit_page.c.hit_date.desc(),
                hit_page.c.created_at.desc(),
                hit_page.c.id.desc(),
            )
        ).all()
        hit_total: int | None = int(raw_hit_rows[0][0]) if raw_hit_rows else 0
        page_hit_entries = [
            (row_id, row_date, row_created)
            for _total, row_id, row_date, row_created in raw_hit_rows
            if row_id is not None
        ]
    else:
        hit_total = None
        page_hit_entries = [
            (row_id, row_date, row_created)
            for row_id, row_date, row_created in session.execute(hit_page_stmt).all()
        ]

    hits_has_more = len(page_hit_entries) > limit
    page_hit_entries = page_hit_entries[:limit]
    next_hits_cursor = (
        _encode_watch_hit_cursor(
            page_hit_entries[-1][1], page_hit_entries[-1][2], page_hit_entries[-1][0]
        )
        if hits_has_more and page_hit_entries
        else None
    )
    page_hit_ids = [row_id for row_id, _row_date, _row_created in page_hit_entries]
    listed_profile_ids = {item.id for item in profiles}
    hits, handoffs = {}, {}
    hit_profiles, hit_publications = {}, {}
    if page_hit_ids:
        for hit, profile, publication, handoff in session.execute(
            select(IpWatchHit, IpWatchProfile, IpJournalPublication, IpWatchHandoff)
            .join(IpWatchProfile, IpWatchProfile.id == IpWatchHit.profile_id)
            .join(IpJournalPublication, IpJournalPublication.id == IpWatchHit.publication_id)
            .outerjoin(IpWatchHandoff, IpWatchHandoff.hit_id == IpWatchHit.id)
            .where(IpWatchHit.id.in_(page_hit_ids))
            .order_by(
                IpWatchHit.hit_date.desc(),
                IpWatchHit.created_at.desc(),
                IpWatchHit.id.desc(),
                IpWatchHandoff.created_at.desc(),
            )
            .execution_options(populate_existing=True)
        ):
            hits[hit.id] = hit
            if profile.id not in listed_profile_ids:
                hit_profiles[profile.id] = profile
            hit_publications[publication.id] = publication
            if handoff is not None:
                handoffs[handoff.id] = handoff
    publication_condition = _visible_publications_condition(
        session, context=context, visible_dockets=visible_dockets
    )
    # List recent visible entries even without a hit, so a capture is visible
    # and can be corrected (visibility: _visible_publications_condition).
    recent_statement = select(IpJournalPublication).where(
        IpJournalPublication.company_id == context.company.id,
        publication_condition,
    )
    recent_publications, publication_total, publications_has_more = _counted_evidence_page(
        session,
        recent_statement,
        IpJournalPublication,
        limit=limit,
        offset=offset,
        cursor=decoded_publications_cursor,
        include_total=include_total,
    )
    next_publications_cursor = (
        encode_cursor(recent_publications[-1].created_at, recent_publications[-1].id)
        if publications_has_more and recent_publications
        else None
    )
    publications = sorted(
        {**hit_publications, **{item.id: item for item in recent_publications}}.values(),
        key=lambda item: (item.journal_date, item.created_at),
        reverse=True,
    )
    intake_profile_count: int | None = (
        (_intake_profile_count(session, context=context) or 0) if include_total else None
    )
    run_statement = select(IpJournalIngestionRun).where(
        IpJournalIngestionRun.company_id == context.company.id,
        _visible_runs_condition(
            session, context=context, visible_dockets=visible_dockets,
            publications=publication_condition,
        ),
        # Legacy scheduler rows for manual profiles polled nothing.
        ~(
            (IpJournalIngestionRun.provider_key == MANUAL_JOURNAL_PROVIDER)
            & IpJournalIngestionRun.idempotency_key.startswith(SCHEDULER_RUN_PREFIX)
        ),
    )
    runs, run_total, _runs_has_more = _counted_evidence_page(
        session,
        run_statement,
        IpJournalIngestionRun,
        limit=WATCH_RUN_LIMIT,
        include_total=include_total,
    )
    publication_rows, hit_rows, handoff_rows = _evidence_responses(
        session, context=context, publications=publications, hits=hits.values(),
        handoffs=sorted(handoffs.values(), key=lambda item: item.created_at, reverse=True),
    )
    return IpWatchWorkspaceResponse(
        limit=limit,
        offset=offset,
        profiles=[IpWatchProfileResponse.model_validate(item) for item in profiles],
        profile_total=profile_total,
        paused_profile_total=paused_profile_total,
        next_profiles_cursor=next_profiles_cursor,
        hits=hit_rows,
        hit_total=hit_total,
        next_hits_cursor=next_hits_cursor,
        hit_profiles=[
            IpWatchProfileResponse.model_validate(item) for item in hit_profiles.values()
        ],
        publications=publication_rows,
        publication_total=publication_total,
        next_publications_cursor=next_publications_cursor,
        ingestion_runs=[IpJournalIngestionRunResponse.model_validate(item) for item in runs],
        ingestion_run_total=run_total,
        ingestion_run_limit=WATCH_RUN_LIMIT,
        handoffs=handoff_rows,
        intake_profile_count=intake_profile_count,
    )


def run_journal_watch_scheduler(
    session: Session,
    *,
    now: datetime | None = None,
) -> JournalWatchSchedulerResult:
    """Advance due watch profiles without inventing an external provider call."""

    current = now or _now()
    profiles = list(
        session.scalars(
            select(IpWatchProfile)
            .join(
                IpDocketRecord,
                (IpDocketRecord.id == IpWatchProfile.docket_id)
                & (IpDocketRecord.company_id == IpWatchProfile.company_id),
            )
            .outerjoin(
                Matter,
                (Matter.id == IpDocketRecord.matter_id)
                & (Matter.company_id == IpDocketRecord.company_id),
            )
            .where(
                IpWatchProfile.poll_status.in_(("active", "paused_cost_quota")),
                or_(
                    IpWatchProfile.next_poll_at.is_(None),
                    IpWatchProfile.next_poll_at <= current,
                ),
                # A manual-only profile has nothing to poll; it is due only
                # when its cost-quota period ends.
                or_(
                    IpWatchProfile.provider_key != MANUAL_JOURNAL_PROVIDER,
                    (IpWatchProfile.poll_status == "paused_cost_quota")
                    & IpWatchProfile.next_poll_at.is_not(None),
                ),
                IpDocketRecord.is_active.is_(True),
                IpDocketRecord.archived_by_matter_disposal.is_(False),
                or_(IpDocketRecord.matter_id.is_(None), Matter.is_active.is_(True)),
            )
            .order_by(IpWatchProfile.company_id, IpWatchProfile.id)
            .with_for_update(of=IpWatchProfile)
        )
    )
    cost_paused = 0
    provider_paused = 0
    manual_profiles = 0
    for profile in profiles:
        _reset_cost_period_if_due(profile, current)
        if (
            profile.max_cost_minor_per_period
            and profile.spent_cost_minor_in_period >= profile.max_cost_minor_per_period
        ):
            profile.poll_status = "paused_cost_quota"
            profile.pause_reason = (
                f"Cost quota {profile.max_cost_minor_per_period} {profile.cost_currency} "
                "minor units is exhausted."
            )
            _, period_end = _cost_period_bounds(profile.frequency, current)
            profile.next_poll_at = period_end
            profile.version += 1
            cost_paused += 1
            continue
        if profile.provider_key == MANUAL_JOURNAL_PROVIDER:
            # No automated source: nothing is polled, so no run is recorded
            # and nothing claims a check. The quota reset above was the only
            # scheduled work; it changed the profile, so its version moves.
            profile.next_poll_at = None
            profile.version += 1
            manual_profiles += 1
            continue
        scheduled = current.strftime("%Y%m%dT%H%M%SZ")
        scheduler_key = f"{SCHEDULER_RUN_PREFIX}{profile.id}:{scheduled}"
        request_sha256 = _fingerprint(
            {
                "profile_id": profile.id,
                "provider_key": profile.provider_key,
                "scheduled_at": current.isoformat(),
            }
        )
        run = IpJournalIngestionRun(
            company_id=profile.company_id,
            provider_key=profile.provider_key,
            idempotency_key=scheduler_key,
            request_sha256=request_sha256,
            status="failed",
            external_call=False,
            cost_minor=0,
            currency=profile.cost_currency,
            publications_seen=0,
            publications_created=0,
            hits_created=0,
            duplicate_hits=0,
            stale_source_alert=False,
            error_redacted="Journal provider is not activated; no external call was attempted.",
            requested_by_membership_id=profile.created_by_membership_id,
            started_at=current,
            completed_at=current,
        )
        session.add(run)
        profile.last_polled_at = current
        profile.poll_status = "paused"
        profile.pause_reason = (
            "Journal provider activation, licensing, and credentials are required."
        )
        profile.next_poll_at = None
        provider_paused += 1
        profile.version += 1
    session.commit()
    return JournalWatchSchedulerResult(
        due_profiles=len(profiles),
        # No activated journal provider exists, so nothing is checked yet.
        checked_profiles=0,
        cost_paused_profiles=cost_paused,
        provider_paused_profiles=provider_paused,
        external_calls=0,
        manual_profiles=manual_profiles,
    )
