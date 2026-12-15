"""Phase B / J08 / M08 — unified calendar route.

GET /api/calendar/events — aggregates hearings, tasks, and deadlines
for the caller's company in one call, returning a date-sorted list
the cockpit calendar grid renders directly.
"""

from __future__ import annotations

from datetime import date, timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import Response

from caseops_api.api.dependencies import DbSession, require_capability
from caseops_api.api.oauth_browser import OAuthCallbackRoute, complete_browser_oauth, oauth_callback
from caseops_api.schemas.calendar import (
    CalendarAvailabilityResponse,
    CalendarConnectionCallbackResponse,
    CalendarConnectionListResponse,
    CalendarConnectionRecord,
    CalendarConnectionStartResponse,
    CalendarDailyBriefingResponse,
    CalendarDateSuggestionExtractRequest,
    CalendarDateSuggestionExtractResponse,
    CalendarDateSuggestionListResponse,
    CalendarDateSuggestionReviewRequest,
    CalendarDateSuggestionReviewResponse,
    CalendarDateSuggestionSourceLiteral,
    CalendarEventDetailResponse,
    CalendarEventDisplayType,
    CalendarEventKind,
    CalendarEventListResponse,
    CalendarEventSyncResponse,
    CalendarEventUpdateRequest,
    CalendarProviderEventCandidateCreateRequest,
    CalendarProviderEventCandidateListResponse,
    CalendarProviderEventCandidateRecord,
    CalendarProviderEventCandidateReviewRequest,
    CalendarProviderEventCandidateReviewResponse,
    CalendarQuickViewLiteral,
    CalendarSummaryResponse,
    CalendarSyncPreviewRequest,
    CalendarSyncPreviewResponse,
    CalendarSyncStatusResponse,
    EmailInvitationCandidateExtractRequest,
    EmailInvitationCandidateExtractResponse,
    EmailInvitationCandidateListResponse,
    EmailInvitationCandidateRecord,
    EmailInvitationCandidateReviewRequest,
    OutlookBulkSyncRequest,
    OutlookBulkSyncResponse,
)
from caseops_api.services.calendar import (
    aggregate_calendar_events,
    render_events_as_ical,
    summarize_calendar_days,
)
from caseops_api.services.calendar_enhanced import (
    extract_calendar_date_suggestions,
    get_calendar_availability,
    get_calendar_daily_briefing,
    get_calendar_event_detail,
    list_calendar_date_suggestions,
    preview_calendar_sync,
    review_calendar_date_suggestion,
    update_calendar_event,
)
from caseops_api.services.calendar_event_candidates import (
    create_calendar_event_candidate,
    list_calendar_event_candidates,
    review_calendar_event_candidate,
)
from caseops_api.services.calendar_sync import (
    complete_google_calendar_connection,
    complete_outlook_connection,
    delete_hearing_from_google_calendar,
    list_connections,
    revoke_connection,
    start_google_calendar_connection,
    start_outlook_connection,
    sync_deadline_to_google_calendar,
    sync_deadline_to_outlook,
    sync_google_calendar_bulk,
    sync_hearing_to_google_calendar,
    sync_hearing_to_outlook,
    sync_outlook_bulk,
    sync_status,
    sync_task_to_google_calendar,
    sync_task_to_outlook,
)
from caseops_api.services.connector_health import refresh_connector_health_records
from caseops_api.services.email_calendar_candidates import (
    extract_email_invitation_candidates,
    list_email_invitation_candidates,
    review_email_invitation_candidate,
)
from caseops_api.services.security import require_recent_step_up
from caseops_api.services.session_context import SessionContext


class ICalendarResponse(Response):
    """RFC 5545 iCalendar response. P0-003 (2026-04-24): the prior
    implementation used ``response_class=PlainTextResponse`` which
    forced FastAPI to declare ``text/plain`` in OpenAPI even though
    the runtime response set ``text/calendar`` on the wire.
    Subclassing ``Response`` with the correct ``media_type`` keeps
    OpenAPI and the wire header in sync, which test_openapi_quality
    asserts."""

    media_type = "text/calendar; charset=utf-8"


router = APIRouter(route_class=OAuthCallbackRoute)
CalendarViewer = Annotated[SessionContext, Depends(require_capability("calendar:view"))]
CalendarSyncer = Annotated[SessionContext, Depends(require_capability("calendar:sync"))]

# Largest range the API will serve in one call. The cockpit only ever
# fetches a single month at a time, so 92 days is generous for a
# possible "next 3 months" view without ever pulling thousands of
# rows in a single response.
_MAX_RANGE_DAYS = 92
# The Year view reads counts only, never event rows, so its payload is
# bounded by the number of dates (at most 366) rather than firm volume.
# 365 days of difference covers Jan 1 - Dec 31 of a leap year.
_MAX_SUMMARY_RANGE_DAYS = 365


@router.get(
    "/events",
    response_model=CalendarEventListResponse,
    summary=(
        "Aggregate hearings, tasks, deadlines, renewals, and client instructions "
        "into one calendar feed."
    ),
)
def list_calendar_events(
    context: CalendarViewer,
    session: DbSession,
    range_from: Annotated[
        date,
        Query(
            alias="from",
            description="Inclusive start date (yyyy-mm-dd).",
        ),
    ],
    range_to: Annotated[
        date,
        Query(
            alias="to",
            description="Inclusive end date (yyyy-mm-dd).",
        ),
    ],
    kinds: Annotated[
        list[CalendarEventKind] | None,
        Query(
            description=(
                "Filter to a subset of event kinds. Default returns all "
                "three (hearing, task, deadline)."
            ),
        ),
    ] = None,
    display_types: Annotated[
        list[CalendarEventDisplayType] | None,
        Query(description="Optional display-type filter."),
    ] = None,
    matter_id: Annotated[str | None, Query(description="Filter by matter ID.")] = None,
    client_q: Annotated[str | None, Query(description="Filter by client or matter query.")] = None,
    court_q: Annotated[str | None, Query(description="Filter by court or forum query.")] = None,
    assignee_membership_id: Annotated[
        str | None, Query(description="Filter by assigned team member ID.")
    ] = None,
    status_filter: Annotated[
        str | None, Query(alias="status", description="Filter by event status.")
    ] = None,
    priority: Annotated[str | None, Query(description="Filter by priority.")] = None,
    quick_view: Annotated[
        CalendarQuickViewLiteral | None,
        Query(description="Optional quick view preset."),
    ] = None,
    include_completed: Annotated[
        bool, Query(description="Include completed events in the feed.")
    ] = False,
) -> CalendarEventListResponse:
    if range_from > range_to:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="`from` must be on or before `to`.",
        )
    if (range_to - range_from) > timedelta(days=_MAX_RANGE_DAYS):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                f"Calendar range is capped at {_MAX_RANGE_DAYS} days. Request a narrower window."
            ),
        )
    events = aggregate_calendar_events(
        session,
        context=context,
        range_from=range_from,
        range_to=range_to,
        kinds=kinds,
        display_types=display_types,
        matter_id=matter_id,
        client_q=client_q,
        court_q=court_q,
        assignee_membership_id=assignee_membership_id,
        status_filter=status_filter,
        priority=priority,
        quick_view=quick_view,
        include_completed=include_completed,
    )
    return CalendarEventListResponse(
        range_from=range_from,
        range_to=range_to,
        events=events,
    )


@router.get(
    "/summary",
    response_model=CalendarSummaryResponse,
    summary="Per-day open-item counts by display type for up to one year.",
)
def summarize_calendar(
    context: CalendarViewer,
    session: DbSession,
    range_from: Annotated[
        date, Query(alias="from", description="Inclusive start date (yyyy-mm-dd).")
    ],
    range_to: Annotated[date, Query(alias="to", description="Inclusive end date (yyyy-mm-dd).")],
) -> CalendarSummaryResponse:
    if range_from > range_to:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="`from` must be on or before `to`.",
        )
    if (range_to - range_from) > timedelta(days=_MAX_SUMMARY_RANGE_DAYS):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Calendar summary is capped at one year (366 days). Request a narrower window.",
        )
    days = summarize_calendar_days(
        session, context=context, range_from=range_from, range_to=range_to
    )
    return CalendarSummaryResponse(
        range_from=range_from,
        range_to=range_to,
        total=sum(day.total for day in days),
        days=days,
    )


@router.get(
    "/events.ics",
    response_class=ICalendarResponse,
    summary="Download the calendar as iCalendar (FT-043).",
)
def list_calendar_events_ical(
    context: CalendarViewer,
    session: DbSession,
    range_from: Annotated[date, Query(alias="from")],
    range_to: Annotated[date, Query(alias="to")],
    kinds: Annotated[list[CalendarEventKind] | None, Query()] = None,
) -> ICalendarResponse:
    """Return the same event feed as :func:`list_calendar_events` but
    wire-formatted as RFC 5545 vCalendar.

    This route is authenticated. Browsers can download/import the file, but
    direct external calendar subscription needs a future tokenized feed or a
    provider OAuth connector.
    """
    if range_from > range_to:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="`from` must be on or before `to`.",
        )
    if (range_to - range_from) > timedelta(days=_MAX_RANGE_DAYS):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                f"Calendar range is capped at {_MAX_RANGE_DAYS} days. Request a narrower window."
            ),
        )
    events = aggregate_calendar_events(
        session,
        context=context,
        range_from=range_from,
        range_to=range_to,
        kinds=kinds,
    )
    body = render_events_as_ical(
        events,
        calendar_name=f"CaseOps — {context.company.name}",
    )
    return ICalendarResponse(
        content=body,
        headers={
            # Content-Disposition so a browser "download" button yields a
            # nicely-named .ics file for import clients. The range is in the
            # name so the Year view's four quarterly files stay distinct (a
            # cross-origin link's download attribute is ignored).
            "Content-Disposition": (
                f'inline; filename="caseops-calendar-{range_from.isoformat()}'
                f'-to-{range_to.isoformat()}.ics"'
            ),
        },
    )


@router.get(
    "/connections",
    response_model=CalendarConnectionListResponse,
    summary="List the caller's calendar connection state.",
)
def list_calendar_connections(
    context: CalendarViewer,
    session: DbSession,
) -> CalendarConnectionListResponse:
    return list_connections(session, context=context)


@router.post(
    "/connections/outlook/start",
    response_model=CalendarConnectionStartResponse,
    summary="Start Outlook calendar OAuth without exposing tokens.",
)
def start_calendar_outlook_connection(
    context: CalendarSyncer,
    session: DbSession,
) -> CalendarConnectionStartResponse:
    return start_outlook_connection(session, context=context)


@router.get(
    "/connections/outlook/callback",
    response_model=CalendarConnectionCallbackResponse,
    summary="Complete Outlook calendar OAuth callback.",
)
@oauth_callback("outlook")
def complete_calendar_outlook_connection(
    request: Request,
    context: CalendarSyncer,
    session: DbSession,
    code: Annotated[str, Query(min_length=1)],
    state: Annotated[str, Query(min_length=1)],
) -> CalendarConnectionCallbackResponse | Response:
    return complete_browser_oauth(
        request,
        provider="outlook",
        complete=lambda: CalendarConnectionCallbackResponse(
            connected=True,
            connection=complete_outlook_connection(
                session,
                context=context,
                code=code,
                state=state,
            ),
        ),
    )


@router.post(
    "/connections/google-calendar/start",
    response_model=CalendarConnectionStartResponse,
    summary="Start Google Calendar OAuth without exposing tokens.",
)
def start_calendar_google_connection(
    context: CalendarSyncer,
    session: DbSession,
) -> CalendarConnectionStartResponse:
    return start_google_calendar_connection(session, context=context)


@router.get(
    "/connections/google-calendar/callback",
    response_model=CalendarConnectionCallbackResponse,
    summary="Complete Google Calendar OAuth callback.",
)
@oauth_callback("google_calendar")
def complete_calendar_google_connection(
    request: Request,
    context: CalendarSyncer,
    session: DbSession,
    code: Annotated[str, Query(min_length=1)],
    state: Annotated[str, Query(min_length=1)],
) -> CalendarConnectionCallbackResponse | Response:
    return complete_browser_oauth(
        request,
        provider="google_calendar",
        complete=lambda: CalendarConnectionCallbackResponse(
            provider="google_calendar",
            connected=True,
            connection=complete_google_calendar_connection(
                session,
                context=context,
                code=code,
                state=state,
            ),
        ),
    )


@router.delete(
    "/connections/{connection_id}",
    response_model=CalendarConnectionRecord,
    summary="Revoke one calendar connection for the caller.",
)
def revoke_calendar_connection(
    context: CalendarSyncer,
    session: DbSession,
    connection_id: str,
) -> CalendarConnectionRecord:
    require_recent_step_up(session, context=context, purpose="connector_disconnect")
    response = revoke_connection(session, context=context, connection_id=connection_id)
    refresh_connector_health_records(session, context=context)
    session.commit()
    return response


@router.post(
    "/sync/hearings/{hearing_id}",
    response_model=CalendarEventSyncResponse,
    summary="Manually sync one hearing to Outlook.",
)
def sync_hearing(
    context: CalendarSyncer,
    session: DbSession,
    hearing_id: str,
) -> CalendarEventSyncResponse:
    return sync_hearing_to_outlook(session, context=context, hearing_id=hearing_id)


@router.post(
    "/sync/tasks/{task_id}",
    response_model=CalendarEventSyncResponse,
    summary="Manually sync one dated task to Outlook.",
)
def sync_task_outlook(
    context: CalendarSyncer,
    session: DbSession,
    task_id: str,
) -> CalendarEventSyncResponse:
    return sync_task_to_outlook(session, context=context, task_id=task_id)


@router.post(
    "/sync/deadlines/{deadline_id}",
    response_model=CalendarEventSyncResponse,
    summary="Manually sync one deadline to Outlook.",
)
def sync_deadline_outlook(
    context: CalendarSyncer,
    session: DbSession,
    deadline_id: str,
) -> CalendarEventSyncResponse:
    return sync_deadline_to_outlook(
        session,
        context=context,
        deadline_id=deadline_id,
    )


@router.post(
    "/sync/google-calendar/hearings/{hearing_id}",
    response_model=CalendarEventSyncResponse,
    summary="Manually sync one hearing to Google Calendar.",
)
def sync_hearing_google_calendar(
    context: CalendarSyncer,
    session: DbSession,
    hearing_id: str,
) -> CalendarEventSyncResponse:
    return sync_hearing_to_google_calendar(
        session,
        context=context,
        hearing_id=hearing_id,
    )


@router.delete(
    "/sync/google-calendar/hearings/{hearing_id}",
    response_model=CalendarEventSyncResponse,
    summary="Delete one previously synced hearing event from Google Calendar.",
)
def delete_hearing_google_calendar(
    context: CalendarSyncer,
    session: DbSession,
    hearing_id: str,
) -> CalendarEventSyncResponse:
    return delete_hearing_from_google_calendar(
        session,
        context=context,
        hearing_id=hearing_id,
    )


@router.post(
    "/sync/google-calendar/tasks/{task_id}",
    response_model=CalendarEventSyncResponse,
    summary="Manually sync one dated task to Google Calendar.",
)
def sync_task_google_calendar(
    context: CalendarSyncer,
    session: DbSession,
    task_id: str,
) -> CalendarEventSyncResponse:
    return sync_task_to_google_calendar(
        session,
        context=context,
        task_id=task_id,
    )


@router.post(
    "/sync/google-calendar/deadlines/{deadline_id}",
    response_model=CalendarEventSyncResponse,
    summary="Manually sync one deadline to Google Calendar.",
)
def sync_deadline_google_calendar(
    context: CalendarSyncer,
    session: DbSession,
    deadline_id: str,
) -> CalendarEventSyncResponse:
    return sync_deadline_to_google_calendar(
        session,
        context=context,
        deadline_id=deadline_id,
    )


@router.post(
    "/sync/outlook",
    response_model=OutlookBulkSyncResponse,
    summary=(
        "Manually sync the caller's visible hearings within a date range "
        "to Outlook. Bounded; no durable background automation."
    ),
)
def sync_outlook_visible_range(
    context: CalendarSyncer,
    session: DbSession,
    payload: OutlookBulkSyncRequest,
) -> OutlookBulkSyncResponse:
    """BUG-039 (Hari 2026-05-09): companion to the per-hearing
    `POST /sync/hearings/{hearing_id}` endpoint. The frontend
    `Sync visible range to Outlook` button on `/app/calendar`
    posts the currently-rendered date window here. Per-row sync
    reuses the same idempotent `CalendarEventSync (connection,
    source_type, source_id)` unique constraint, so re-running
    never produces duplicates.

    Tenant + ethical-wall enforcement happens via
    `visible_matters_filter` at the SQL layer, with a defensive
    `assert_access` re-check inside the per-hearing function.
    Hearings the caller cannot see never enter the loop and never
    appear in the response. The `durable_automation` field on the
    response explicitly notes that Temporal-backed background sync
    is not yet available — this endpoint is the only sync path.
    """
    return sync_outlook_bulk(session, context=context, payload=payload)


@router.post(
    "/sync/google-calendar",
    response_model=OutlookBulkSyncResponse,
    summary=(
        "Manually sync the caller's visible hearings within a date range "
        "to Google Calendar. Bounded; no durable background automation."
    ),
)
def sync_google_calendar_visible_range(
    context: CalendarSyncer,
    session: DbSession,
    payload: OutlookBulkSyncRequest,
) -> OutlookBulkSyncResponse:
    return sync_google_calendar_bulk(session, context=context, payload=payload)


@router.get(
    "/sync-status",
    response_model=CalendarSyncStatusResponse,
    summary="List manual calendar sync status for the caller.",
)
def get_calendar_sync_status(
    context: CalendarViewer,
    session: DbSession,
) -> CalendarSyncStatusResponse:
    return sync_status(session, context=context)


@router.get(
    "/provider-event-candidates",
    response_model=CalendarProviderEventCandidateListResponse,
    summary="List provider calendar event candidates and conflicts.",
)
def get_provider_event_candidates(
    context: CalendarViewer,
    session: DbSession,
    provider: str | None = Query(default=None),
    matter_id: str | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status"),
    limit: int = Query(default=50, ge=1, le=100),
) -> CalendarProviderEventCandidateListResponse:
    return list_calendar_event_candidates(
        session,
        context=context,
        provider=provider,
        matter_id=matter_id,
        status_filter=status_filter,
        limit=limit,
    )


@router.post(
    "/provider-event-candidates",
    response_model=CalendarProviderEventCandidateRecord,
    summary="Create a local-safe provider calendar event candidate.",
)
def post_provider_event_candidate(
    payload: CalendarProviderEventCandidateCreateRequest,
    context: CalendarSyncer,
    session: DbSession,
) -> CalendarProviderEventCandidateRecord:
    return create_calendar_event_candidate(session, context=context, payload=payload)


@router.patch(
    "/provider-event-candidates/{candidate_id}",
    response_model=CalendarProviderEventCandidateReviewResponse,
    summary="Review one provider calendar event candidate.",
)
def patch_provider_event_candidate(
    candidate_id: str,
    payload: CalendarProviderEventCandidateReviewRequest,
    context: CalendarSyncer,
    session: DbSession,
) -> CalendarProviderEventCandidateReviewResponse:
    return review_calendar_event_candidate(
        session,
        context=context,
        candidate_id=candidate_id,
        payload=payload,
    )


@router.get(
    "/email-invitation-candidates",
    response_model=EmailInvitationCandidateListResponse,
    summary="List reviewable email invitation calendar candidates.",
)
def get_email_invitation_candidates(
    context: CalendarViewer,
    session: DbSession,
    matter_id: str | None = None,
    status_filter: str | None = Query(default=None, alias="status"),
    limit: int = Query(default=50, ge=1, le=100),
) -> EmailInvitationCandidateListResponse:
    return list_email_invitation_candidates(
        session,
        context=context,
        matter_id=matter_id,
        status_filter=status_filter,
        limit=limit,
    )


@router.post(
    "/email-invitation-candidates/extract",
    response_model=EmailInvitationCandidateExtractResponse,
    summary=(
        "Deterministically extract reviewable calendar candidates from "
        "already imported email metadata."
    ),
)
def post_email_invitation_candidate_extract(
    context: CalendarSyncer,
    session: DbSession,
    payload: EmailInvitationCandidateExtractRequest,
) -> EmailInvitationCandidateExtractResponse:
    return extract_email_invitation_candidates(
        session,
        context=context,
        payload=payload,
    )


@router.patch(
    "/email-invitation-candidates/{candidate_id}",
    response_model=EmailInvitationCandidateRecord,
    summary="Approve or reject one email invitation calendar candidate.",
)
def patch_email_invitation_candidate(
    candidate_id: str,
    payload: EmailInvitationCandidateReviewRequest,
    context: CalendarSyncer,
    session: DbSession,
) -> EmailInvitationCandidateRecord:
    return review_email_invitation_candidate(
        session,
        context=context,
        candidate_id=candidate_id,
        payload=payload,
    )


@router.get(
    "/events/{event_id:path}/detail",
    response_model=CalendarEventDetailResponse,
    summary=(
        "Load full event details, source lineage, reminders, assignable members, "
        "and change history."
    ),
)
def get_calendar_event_detail_route(
    event_id: str,
    context: CalendarViewer,
    session: DbSession,
) -> CalendarEventDetailResponse:
    return get_calendar_event_detail(session, context=context, event_id=event_id)


@router.patch(
    "/events/{event_id:path}",
    response_model=CalendarEventDetailResponse,
    summary="Update a calendar event in place on its canonical source record without duplicates.",
)
def patch_calendar_event_route(
    event_id: str,
    payload: CalendarEventUpdateRequest,
    context: CalendarViewer,
    session: DbSession,
) -> CalendarEventDetailResponse:
    return update_calendar_event(
        session,
        context=context,
        event_id=event_id,
        payload=payload,
    )


@router.get(
    "/date-suggestions",
    response_model=CalendarDateSuggestionListResponse,
    summary=(
        "List legal date suggestions from orders, notices, cause lists, and emails "
        "awaiting review."
    ),
)
def list_calendar_date_suggestions_route(
    context: CalendarViewer,
    session: DbSession,
    source_kind: Annotated[
        CalendarDateSuggestionSourceLiteral | None,
        Query(description="Optional source filter (order, notice, cause_list, email)."),
    ] = None,
    matter_id: Annotated[str | None, Query(description="Filter by matter ID.")] = None,
    status_filter: Annotated[
        Literal["review_required", "all"],
        Query(alias="status", description="Filter by review status."),
    ] = "review_required",
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> CalendarDateSuggestionListResponse:
    return list_calendar_date_suggestions(
        session,
        context=context,
        source_kind=source_kind,
        matter_id=matter_id,
        status_filter=status_filter,
        limit=limit,
    )


@router.post(
    "/date-suggestions/extract",
    response_model=CalendarDateSuggestionExtractResponse,
    summary=(
        "Scan visible emails, orders, notices, and cause lists for review-required "
        "legal dates."
    ),
)
def extract_calendar_date_suggestions_route(
    payload: CalendarDateSuggestionExtractRequest,
    context: CalendarSyncer,
    session: DbSession,
) -> CalendarDateSuggestionExtractResponse:
    return extract_calendar_date_suggestions(
        session,
        context=context,
        matter_id=payload.matter_id,
        limit=payload.limit,
    )


@router.post(
    "/date-suggestions/{suggestion_id:path}/review",
    response_model=CalendarDateSuggestionReviewResponse,
    summary="Confirm or dismiss one review-required legal date suggestion.",
)
def review_calendar_date_suggestion_route(
    suggestion_id: str,
    payload: CalendarDateSuggestionReviewRequest,
    context: CalendarSyncer,
    session: DbSession,
) -> CalendarDateSuggestionReviewResponse:
    return review_calendar_date_suggestion(
        session,
        context=context,
        suggestion_id=suggestion_id,
        payload=payload,
    )


@router.get(
    "/daily-briefing",
    response_model=CalendarDailyBriefingResponse,
    summary=(
        "Build a daily legal agenda summary with overdue alerts, pending reviews, "
        "and reminder counts."
    ),
)
def get_calendar_daily_briefing_route(
    context: CalendarViewer,
    session: DbSession,
    briefing_date: Annotated[
        date | None,
        Query(
            alias="date",
            description="Optional ISO date (yyyy-mm-dd). Defaults to workspace today.",
        ),
    ] = None,
) -> CalendarDailyBriefingResponse:
    return get_calendar_daily_briefing(
        session,
        context=context,
        briefing_date=briefing_date,
    )


@router.get(
    "/availability",
    response_model=CalendarAvailabilityResponse,
    summary="Check workspace scheduling availability and suggested free time slots for a date.",
)
def get_calendar_availability_route(
    context: CalendarViewer,
    session: DbSession,
    target_date: Annotated[
        date,
        Query(alias="date", description="ISO date (yyyy-mm-dd) to check availability for."),
    ],
    duration_minutes: Annotated[int, Query(ge=15, le=240)] = 30,
    assignee_membership_id: Annotated[
        str | None, Query(description="Optional team member ID to check availability for.")
    ] = None,
    hours_mode: Annotated[
        Literal["business", "full"],
        Query(description="Business hours (09:00-19:00) or full day (00:00-23:00)."),
    ] = "business",
) -> CalendarAvailabilityResponse:
    return get_calendar_availability(
        session,
        context=context,
        target_date=target_date,
        duration_minutes=duration_minutes,
        assignee_membership_id=assignee_membership_id,
        hours_mode=hours_mode,
    )


@router.post(
    "/sync/preview",
    response_model=CalendarSyncPreviewResponse,
    summary=(
        "Preview external Google Calendar or Outlook creates, updates, or "
        "cancellations before user confirmation."
    ),
)
def preview_calendar_sync_route(
    payload: CalendarSyncPreviewRequest,
    context: CalendarSyncer,
    session: DbSession,
) -> CalendarSyncPreviewResponse:
    return preview_calendar_sync(
        session,
        context=context,
        payload=payload,
    )

