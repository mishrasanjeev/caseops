from __future__ import annotations

import hashlib
import hmac
import json
import re
from base64 import b64decode, urlsafe_b64encode
from dataclasses import asdict, dataclass, replace
from datetime import UTC, date, datetime, timedelta
from datetime import time as datetime_time
from typing import Any
from urllib.parse import unquote, urljoin, urlparse
from uuid import uuid4
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import httpx
from fastapi import HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import String, and_, cast, exists, func, or_, select, text, tuple_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, contains_eager, defer, joinedload, raiseload, selectinload

from caseops_api.core.automated_test_context import provider_replay_requested
from caseops_api.core.redaction import redact_provider_error
from caseops_api.core.settings import get_settings, is_non_local_env
from caseops_api.db.models import (
    AuditActorType,
    AuthorityDocument,
    BillingSubscription,
    CaseTrackingSupportMatrix,
    Company,
    CompanyMembership,
    Matter,
    MatterActivity,
    MatterHearing,
    MatterHearingStatus,
    MatterStatus,
    NotificationDeliveryChannel,
    TrackedCase,
    TrackedCaseBackfillCursor,
    TrackedCaseBookmark,
    TrackedCasePollRun,
    TrackedCaseProviderOperation,
    TrackedCaseProviderSnapshot,
    TrackedCaseUpdate,
    User,
)
from caseops_api.schemas.case_tracking import (
    CaseTrackingBookmarkCreateRequest,
    CaseTrackingBookmarkListResponse,
    CaseTrackingBookmarkRecord,
    CaseTrackingBookmarkUpdateRequest,
    CaseTrackingExistingMatter,
    CaseTrackingPollRunRecord,
    CaseTrackingProviderStatusResponse,
    CaseTrackingRefreshResponse,
    CaseTrackingReleaseSmokeResponse,
    CaseTrackingSearchReplay,
    CaseTrackingSearchRequest,
    CaseTrackingSearchResponse,
    CaseTrackingSearchResultRecord,
    CaseTrackingUpdateListResponse,
    CaseTrackingUpdateRecord,
    MatterCaseCandidateRecord,
    MatterCaseLinkRequest,
    MatterCaseResolutionResponse,
    MatterEcourtsLookupRequest,
    MatterEcourtsLookupResponse,
    TrackedCaseRecord,
)
from caseops_api.services.audit import record_audit, record_from_context
from caseops_api.services.case_tracking_providers import (
    CaseSearchQuery,
    CaseTrackingProvider,
    CaseTrackingProviderError,
    CaseTrackingProviderUnavailable,
    EcourtsIndiaApiProvider,
    ProviderCaseEvent,
    ProviderCaseSnapshot,
    case_tracking_transport_budget,
    deserialize_provider_snapshot,
    download_provider_source,
    get_case_tracking_provider,
    provider_status,
    serialize_provider_snapshot,
)
from caseops_api.services.case_tracking_verification import (
    PROVIDER_EVIDENCE_MAX_AGE,
    REPLAY_HISTORY_LIMIT,
    REPLAY_SERVED,
    REPLAY_SUPERSEDING_RESPONSE_CLASSES,
    VERIFICATION_FIXTURE_DAILY_CALL_CAP,
    VERIFICATION_FIXTURE_OPERATION_TYPE,
    ProviderVerificationFixture,
    evidence_age,
    evidence_is_fresh,
    fixtures_for_company,
    local_day_start_utc,
    snapshot_from_evidence,
    verification_fixture_for,
)
from caseops_api.services.external_provider_cache import (
    get_cached_binary,
    get_cached_json,
    make_cache_key,
    normalize_search_text,
    touch_cache_validated,
    upsert_cached_binary,
    upsert_cached_json,
)
from caseops_api.services.hearing_matching import (
    IDENTITY_GAP_MESSAGES,
    IDENTITY_REQUIRED,
    MAX_MATCH_CANDIDATES,
    HearingIdentity,
    identity_gap,
    identity_matches,
    reliable_identity,
    search_number,
)
from caseops_api.services.hearing_matching_scopes import (
    HearingScope,
    automatic_matter_link,
    capture_hearing_scopes,
    matter_identity,
)
from caseops_api.services.llm import LLMProvider
from caseops_api.services.matter_access import assert_access, visible_matters_filter
from caseops_api.services.matter_operational_guard import (
    matter_is_operational,
    require_operational_matter,
)
from caseops_api.services.next_hearing import (
    apply_next_hearing_update,
    backfill_legacy_next_hearings,
    clear_next_hearing,
)
from caseops_api.services.notification_delivery import enqueue_notification_delivery_intent
from caseops_api.services.pagination import DEFAULT_PAGE_SIZE, decode_cursor, encode_cursor
from caseops_api.services.paid_provider_safety import (
    assert_paid_provider_call_allowed,
    paid_provider_block_reason,
)
from caseops_api.services.provider_spend import (
    dispatch_provider_spend,
    provider_spend_rows,
    release_provider_spend,
    release_provider_spend_in_session,
    reserve_provider_spend_in_session,
    retain_unconfirmed_provider_spend,
    settle_provider_spend,
)
from caseops_api.services.session_context import SessionContext
from caseops_api.services.tenant_time import company_today

_MAX_BODY_LENGTH = 500
_MATTER_SELECTION_TTL = timedelta(minutes=15)
_MATTER_SELECTION_DOMAIN = b"caseops:matter-case-selection:v1:"
_PROVIDER_LEASE = timedelta(seconds=180)
_RELEASE_SMOKE_MAX_SNAPSHOT_EVENTS = 200


def _ecourts_cache_enabled() -> bool:
    return bool(getattr(get_settings(), "ecourtsindia_shared_cache_enabled", True))


def _ecourts_search_cache_identity(
    provider_key: str, query: CaseSearchQuery
) -> tuple[str, str, str, int]:
    settings = get_settings()
    if query.cnr_number:
        ttl = int(getattr(settings, "ecourtsindia_case_cache_ttl_seconds", 86400))
        return (
            "case_detail",
            make_cache_key(provider_key, "case_detail", query.cnr_number),
            query.cnr_number,
            ttl,
        )
    ttl = int(getattr(settings, "ecourtsindia_search_cache_ttl_seconds", 21600))
    cache_key = make_cache_key(
        provider_key,
        "search",
        normalize_search_text(query.query),
        normalize_search_text(query.case_number),
        normalize_search_text(query.court_code),
        normalize_search_text(query.state),
        normalize_search_text(query.court_name),
        "complete" if query.require_complete_results else "open",
    )
    ref_parts = [
        part
        for part in (query.query, query.case_number, query.court_code, query.court_name)
        if part
    ]
    canonical_ref = ("search:" + " ".join(ref_parts))[:255] or "search"
    return ("search", cache_key, canonical_ref, ttl)


def _read_cached_provider_snapshots(
    session: Session,
    *,
    provider_key: str,
    resource_kind: str,
    cache_key: str,
    min_validated_after: datetime | None = None,
) -> list[ProviderCaseSnapshot] | None:
    if not _ecourts_cache_enabled():
        return None
    entry = get_cached_json(
        session,
        provider=provider_key,
        resource_kind=resource_kind,
        cache_key=cache_key,
        allow_expired=False,
    )
    if entry is None:
        return None
    if min_validated_after is not None:
        min_after_utc = _aware_utc(min_validated_after)
        if min_after_utc is not None and entry.validated_at <= min_after_utc:
            return None
    raw_items = entry.payload.get("snapshots")
    if not isinstance(raw_items, list):
        return None
    return [deserialize_provider_snapshot(item) for item in raw_items if isinstance(item, dict)]


def _write_cached_provider_snapshots(
    session: Session,
    *,
    provider_key: str,
    resource_kind: str,
    cache_key: str,
    canonical_ref: str,
    snapshots: list[ProviderCaseSnapshot],
    ttl_seconds: int,
) -> None:
    if not _ecourts_cache_enabled() or ttl_seconds <= 0 or not snapshots:
        return
    upsert_cached_json(
        session,
        provider=provider_key,
        resource_kind=resource_kind,
        cache_key=cache_key,
        canonical_ref=canonical_ref,
        payload={"snapshots": [serialize_provider_snapshot(item) for item in snapshots]},
        ttl_seconds=ttl_seconds,
    )


def _write_cached_cnr_snapshot(
    session: Session,
    *,
    provider_key: str,
    snapshot: ProviderCaseSnapshot,
) -> None:
    cnr = normalize_cnr(snapshot.cnr_number)
    if not cnr:
        return
    ttl = int(getattr(get_settings(), "ecourtsindia_case_cache_ttl_seconds", 86400))
    _write_cached_provider_snapshots(
        session,
        provider_key=provider_key,
        resource_kind="case_detail",
        cache_key=make_cache_key(provider_key, "case_detail", cnr),
        canonical_ref=cnr,
        snapshots=[snapshot],
        ttl_seconds=ttl,
    )


_RED_PROVIDER_RESPONSE_CLASSES = {
    "ambiguous_match",
    "authentication",
    "billing",
    "case_not_found",
    "match_validation_failed",
    "parse_error",
    "provider_error",
    "rate_limit",
    "timeout",
}
_TRANSIENT_PROVIDER_RESPONSE_CLASSES = {
    "provider_pending",
    "ambiguous_match",
    "billing",
    "case_not_found",
    "concurrent_refresh",
    "match_validation_failed",
    "provider_error",
    "rate_limit",
    "timeout",
}
_KNOWN_PROVIDER_RESPONSE_CLASSES = (
    _RED_PROVIDER_RESPONSE_CLASSES | _TRANSIENT_PROVIDER_RESPONSE_CLASSES
)
_TRANSIENT_RECOVERY_COOLDOWN = timedelta(hours=1)
_TENANT_METADATA_BLOCKLIST = (
    "secret",
    "token",
    "signature",
    "raw",
    "payload",
    "url",
    "pdf",
    "authorization",
)


class CaseUpdateSummaryPayload(BaseModel):
    concise_summary: str = Field(min_length=1, max_length=1200)
    procedural_impact: str = Field(min_length=1, max_length=1200)
    next_hearing_or_action_signals: list[str] = Field(default_factory=list, max_length=8)
    risks_or_unknowns: list[str] = Field(default_factory=list, max_length=8)
    source_reference: str | None = None
    confidence: str = "low"
    summary_source: str = Field(default="caseops", max_length=40)
    review_framing: str = "Source-backed case update summary for lawyer review."


def _now() -> datetime:
    return datetime.now(UTC)


@dataclass(frozen=True, slots=True)
class CaseTrackingWindowState:
    timezone: str
    window_start: str
    window_end: str
    local_now: datetime
    inside_window: bool
    seconds_until_end: int

    def metadata(self) -> dict[str, object]:
        return {
            "timezone": self.timezone,
            "window_start": self.window_start,
            "window_end": self.window_end,
            "local_now": self.local_now.isoformat(),
            "inside_window": self.inside_window,
            "seconds_until_end": self.seconds_until_end,
        }


@dataclass(frozen=True, slots=True)
class BookmarkMutationResult:
    bookmark: TrackedCaseBookmark
    tracked_case: TrackedCase
    created: bool


@dataclass(frozen=True, slots=True)
class MatterCaseTrackingAutoLinkResult:
    status: str
    reason: str | None = None
    bookmark_id: str | None = None
    tracked_case_id: str | None = None

    def metadata(self) -> dict[str, object]:
        data: dict[str, object] = {"status": self.status}
        if self.reason:
            data["reason"] = self.reason
        if self.bookmark_id:
            data["bookmark_id_sha256"] = _hash_value(self.bookmark_id)
        if self.tracked_case_id:
            data["tracked_case_id_sha256"] = _hash_value(self.tracked_case_id)
        return data


@dataclass(frozen=True, slots=True)
class MatterCaseTrackingBackfillResult:
    evaluated_count: int = 0
    linked_count: int = 0
    existing_case_link_count: int = 0
    skipped_count: int = 0
    blocked_count: int = 0

    def metadata(self) -> dict[str, int]:
        return {
            "evaluated_count": self.evaluated_count,
            "linked_count": self.linked_count,
            "existing_case_link_count": self.existing_case_link_count,
            "skipped_count": self.skipped_count,
            "blocked_count": self.blocked_count,
        }


def _parse_window_time(value: str, *, field: str) -> datetime_time:
    try:
        hour, minute = value.split(":", 1)
        return datetime_time(hour=int(hour), minute=int(minute))
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{field} must use HH:MM 24-hour format.") from exc


def case_tracking_window_state(now: datetime | None = None) -> CaseTrackingWindowState:
    settings = get_settings()
    start = _parse_window_time(
        settings.case_tracking_daily_window_start,
        field="CASEOPS_CASE_TRACKING_DAILY_WINDOW_START",
    )
    end = _parse_window_time(
        settings.case_tracking_daily_window_end,
        field="CASEOPS_CASE_TRACKING_DAILY_WINDOW_END",
    )
    if start >= end:
        raise ValueError("Case tracking daily window start must be before end.")
    try:
        timezone = ZoneInfo(settings.case_tracking_daily_timezone)
    except ZoneInfoNotFoundError as exc:
        raise ValueError(
            "CASEOPS_CASE_TRACKING_DAILY_TIMEZONE must be a valid IANA timezone.",
        ) from exc
    local_now = (now or _now()).astimezone(timezone)
    inside = start <= local_now.time() < end
    end_at = local_now.replace(hour=end.hour, minute=end.minute, second=0, microsecond=0)
    seconds_until_end = max(0, int((end_at - local_now).total_seconds()))
    return CaseTrackingWindowState(
        timezone=settings.case_tracking_daily_timezone,
        window_start=settings.case_tracking_daily_window_start,
        window_end=settings.case_tracking_daily_window_end,
        local_now=local_now,
        inside_window=inside,
        seconds_until_end=seconds_until_end,
    )


def should_enforce_case_tracking_window(*, force: bool = False) -> bool:
    if force:
        return False
    return is_non_local_env(get_settings().env)


def _hash_value(value: object) -> str:
    blob = json.dumps(value, default=str, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(blob.encode("utf-8")).hexdigest()


def _next_refresh_at(now: datetime | None = None) -> datetime:
    """Return the next configured window start without requiring elapsed-day proof."""
    state = case_tracking_window_state(now)
    settings = get_settings()
    start = _parse_window_time(
        settings.case_tracking_daily_window_start,
        field="CASEOPS_CASE_TRACKING_DAILY_WINDOW_START",
    )
    local_target = state.local_now.replace(
        hour=start.hour, minute=start.minute, second=0, microsecond=0
    )
    if local_target <= state.local_now:
        local_target += timedelta(days=1)
    return local_target.astimezone(UTC)


def _response_class(exc: BaseException) -> str:
    explicit = getattr(exc, "response_class", None)
    if explicit in _KNOWN_PROVIDER_RESPONSE_CLASSES:
        return str(explicit)
    value = f"{type(exc).__name__} {exc}".lower()
    if "timeout" in value:
        return "timeout"
    if any(token in value for token in ("401", "403", "auth", "token", "credential")):
        return "authentication"
    if any(token in value for token in ("402", "billing", "payment")):
        return "billing"
    if any(token in value for token in ("429", "rate", "quota")):
        return "rate_limit"
    if any(token in value for token in ("parse", "schema", "malformed", "decode")):
        return "parse_error"
    return "provider_error"


def _aware_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    return value if value.tzinfo else value.replace(tzinfo=UTC)


def _is_transient_provider_failure(tracked_case: TrackedCase) -> bool:
    return tracked_case.last_response_class in _TRANSIENT_PROVIDER_RESPONSE_CLASSES


def _transient_recovery_due(tracked_case: TrackedCase) -> bool:
    due_at = _aware_utc(tracked_case.next_provider_refresh_at)
    return due_at is None or due_at <= _now()


def _release_legacy_transient_quarantine(tracked_case: TrackedCase) -> None:
    if tracked_case.quarantined_at is None or not _is_transient_provider_failure(tracked_case):
        return
    tracked_case.quarantined_at = None
    tracked_case.quarantine_reason_redacted = None
    tracked_case.provider_freshness_status = (
        "stale" if tracked_case.last_provider_successful_at else "never_succeeded"
    )


def _case_tracking_call_cost(
    session: Session,
    *,
    provider: str,
    court_code: str | None,
    court_name: str | None,
    operation: str = "detail",
) -> tuple[int, str]:
    from caseops_api.services.production_safety import support_matrix_match

    row = support_matrix_match(
        session,
        provider=provider,
        court_code=court_code,
        court_name=court_name,
    )
    if row is not None:
        amount, currency = int(row.refresh_cost_minor), row.currency
    else:
        from caseops_api.services.provider_costs import effective_cost_minor

        amount, _ = effective_cost_minor(
            session,
            category="case_refresh",
            provider=provider,
        )
        currency = "INR"
    if amount <= 0 or currency != "INR":
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "provider_cost_policy",
                "message": (
                    "The eCourts provider call price is unavailable or is not denominated "
                    "in INR; no external request was made."
                ),
                "provider": provider,
            },
        )
    # PAYG is the published upper rate when a reviewed subscription price is
    # unavailable. These are estimates, not claims about the provider invoice.
    # A scrape request and the subsequent case-detail read are separate charges.
    if provider == "ecourtsindia":
        upper_rate_minor = {
            "search": 60,
            "detail": 150,
            "refresh_and_detail": 165,
            "source_download": 375,
        }
        amount = max(amount, upper_rate_minor[operation])
    return amount, currency


def _manual_refresh_cost(session: Session, tracked_case: TrackedCase) -> tuple[int, str]:
    return _case_tracking_call_cost(
        session,
        provider=tracked_case.provider,
        court_code=tracked_case.court_code,
        court_name=tracked_case.court_name,
        operation="detail" if tracked_case.cnr_number else "search",
    )


def _record_case_tracking_provider_usage(
    session: Session,
    *,
    context: SessionContext,
    provider_key: str,
    usage_type: str,
    feature_key: str,
    display_label: str,
    cost_minor: int,
    tracked_case_id: str | None = None,
    source_type: str | None = None,
    source_id: str | None = None,
) -> None:
    from caseops_api.services.saas_billing import record_usage

    subscription_id = session.scalar(
        select(BillingSubscription.id)
        .where(BillingSubscription.company_id == context.company.id)
        .order_by(BillingSubscription.created_at.desc())
        .limit(1)
    )
    record_usage(
        session,
        company_id=context.company.id,
        subscription_id=subscription_id,
        usage_type=usage_type,
        feature_key=feature_key,
        provider_key=provider_key,
        quantity=1,
        unit="provider_call",
        actor_membership_id=context.membership.id,
        tracked_case_id=tracked_case_id,
        estimated_cost_minor=cost_minor,
        display_label=display_label,
        source_type=source_type,
        source_id=source_id,
        metadata={"provider": provider_key},
    )
    if cost_minor > 0:
        from caseops_api.services.saas_wallet_and_invoicing import (
            debit_wallet_for_metered_provider_usage,
        )

        debit_wallet_for_metered_provider_usage(
            session,
            company_id=context.company.id,
            amount_minor=cost_minor,
            purpose_or_feature=feature_key,
            category="case_tracking",
            provider_key=provider_key,
            quantity=1,
            unit="provider_call",
            actor_membership_id=context.membership.id,
            tracked_case_id=tracked_case_id,
            reference_code=source_id[:80] if source_id else None,
            extra=display_label,
            enforce_if_prepaid=False,
        )


def _new_operation(
    session: Session,
    *,
    context: SessionContext,
    tracked_case: TrackedCase,
    operation_type: str,
    poll_run_id: str | None = None,
    correlation_id: str | None = None,
) -> TrackedCaseProviderOperation:
    bind = session.get_bind()
    if bind.dialect.name == "postgresql":
        session.execute(
            text("SELECT pg_advisory_xact_lock(hashtextextended(:lock_key, 0))"),
            {"lock_key": f"case-tracking:{tracked_case.id}"},
        )
    running = session.scalar(
        select(TrackedCaseProviderOperation.id).where(
            TrackedCaseProviderOperation.tracked_case_id == tracked_case.id,
            TrackedCaseProviderOperation.status == "running",
        )
    )
    if running is not None:
        raise CaseTrackingProviderError(
            "A refresh is already running for this tracked case.",
            response_class="concurrent_refresh",
        )
    automatic_retry: TrackedCaseProviderOperation | None = None
    if operation_type == "scheduled":
        queued = session.scalar(
            select(TrackedCaseProviderOperation)
            .where(
                TrackedCaseProviderOperation.company_id == context.company.id,
                TrackedCaseProviderOperation.tracked_case_id == tracked_case.id,
                TrackedCaseProviderOperation.status == "pending",
                or_(
                    TrackedCaseProviderOperation.next_attempt_at.is_(None),
                    TrackedCaseProviderOperation.next_attempt_at <= _now(),
                ),
            )
            .order_by(TrackedCaseProviderOperation.created_at.asc())
            .limit(1)
        )
        if queued is not None:
            queued.cost_minor, queued.currency = _case_tracking_call_cost(
                session,
                provider=tracked_case.provider,
                court_code=tracked_case.court_code,
                court_name=tracked_case.court_name,
                operation="refresh_and_detail" if tracked_case.cnr_number else "search",
            )
            queued.status = "running"
            queued.operation_type = "replay"
            queued.poll_run_id = poll_run_id
            queued.started_at = _now()
            queued.completed_at = None
            queued.next_attempt_at = None
            queued.attempts += 1
            queued.lease_token = str(uuid4())
            queued.lease_expires_at = _now() + _PROVIDER_LEASE
            session.add(queued)
            session.flush()
            tracked_case.last_provider_attempted_at = queued.started_at
            tracked_case.last_operation_id = queued.id
            tracked_case.next_provider_refresh_at = _next_refresh_at(queued.started_at)
            session.add(tracked_case)
            return queued
        automatic_retry = session.scalar(
            select(TrackedCaseProviderOperation)
            .where(
                TrackedCaseProviderOperation.company_id == context.company.id,
                TrackedCaseProviderOperation.tracked_case_id == tracked_case.id,
                TrackedCaseProviderOperation.status == "failed",
                TrackedCaseProviderOperation.next_attempt_at.is_not(None),
                TrackedCaseProviderOperation.next_attempt_at <= _now(),
                TrackedCaseProviderOperation.attempts < TrackedCaseProviderOperation.max_attempts,
            )
            .order_by(TrackedCaseProviderOperation.created_at.desc())
            .limit(1)
        )
    cost_minor, currency = _case_tracking_call_cost(
        session,
        provider=tracked_case.provider,
        court_code=tracked_case.court_code,
        court_name=tracked_case.court_name,
        operation=(
            "refresh_and_detail"
            if operation_type == "scheduled" and tracked_case.cnr_number
            else "detail"
            if tracked_case.cnr_number
            else "search"
        ),
    )
    operation = TrackedCaseProviderOperation(
        company_id=context.company.id,
        tracked_case_id=tracked_case.id,
        poll_run_id=poll_run_id,
        requested_by_membership_id=(
            context.membership.id if operation_type in {"manual", "replay", "canary"} else None
        ),
        provider=tracked_case.provider,
        operation_type="retry" if automatic_retry is not None else operation_type,
        correlation_id=correlation_id or uuid4().hex,
        status="running",
        attempts=(automatic_retry.attempts + 1 if automatic_retry is not None else 1),
        max_attempts=(automatic_retry.max_attempts if automatic_retry is not None else 3),
        cost_minor=cost_minor,
        currency=currency,
        started_at=_now(),
        lease_token=str(uuid4()),
        lease_expires_at=_now() + _PROVIDER_LEASE,
        metadata_json={
            "scope": "single_tracked_case",
            "cost_disclosed": True,
            **(
                {"retry_of_operation_id": automatic_retry.id} if automatic_retry is not None else {}
            ),
        },
    )
    session.add(operation)
    session.flush()
    if automatic_retry is not None:
        automatic_retry.next_attempt_at = None
        automatic_retry.metadata_json = {
            **dict(automatic_retry.metadata_json or {}),
            "automatic_retry_operation_id": operation.id,
        }
        session.add(automatic_retry)
    attempted_at = operation.started_at or _now()
    tracked_case.last_provider_attempted_at = attempted_at
    tracked_case.last_operation_id = operation.id
    tracked_case.next_provider_refresh_at = _next_refresh_at(attempted_at)
    tracked_case.provider_freshness_status = (
        "stale" if tracked_case.last_provider_successful_at else "never_succeeded"
    )
    session.add(tracked_case)
    return operation


@dataclass(frozen=True, slots=True)
class _ProviderAttempt:
    company_id: str
    membership_id: str
    token_issued_at: float | None
    tracked_case_id: str
    operation_id: str
    lease_token: str
    cnr_number: str | None
    case_number: str | None
    court_code: str | None
    court_name: str | None
    reservation_id: str | None
    cost_minor: int
    provider_key: str
    hearing_scopes: tuple[HearingScope, ...]
    search_case_number: str | None


def _lock_provider_company(session: Session, company_id: str) -> None:
    if (
        session.scalar(
            select(Company.id).where(Company.id == company_id).with_for_update(key_share=True)
        )
        is None
    ):
        raise HTTPException(status_code=404, detail="Company not found.")


def _scope_identity_gap(scopes: tuple[HearingScope, ...]) -> str | None:
    """The first reason a hearing scope cannot establish its case, if any.

    A Matter scope is the user's recorded identity and gets exactly the
    identity_gap decision that manual search, resolve and link apply, so a bare
    number/year cannot find a case automatically either. A bookmark without a
    Matter carries the tracked case's stored fields, where an automatic link keeps
    a filing number in case_number, so it keeps the coarse reliability check.
    """

    for scope in scopes:
        if scope.matter_id is not None:
            gap = identity_gap(scope.identity)
        elif not reliable_identity(scope.identity):
            gap = "missing_identifiers"
        else:
            gap = None
        if gap is not None:
            return gap
    return None


def _capture_provider_attempt(
    session: Session,
    *,
    context: SessionContext,
    tracked_case: TrackedCase,
    operation: TrackedCaseProviderOperation,
    reservation_id: str | None,
) -> _ProviderAttempt:
    hearing_scopes = capture_hearing_scopes(session, context=context, tracked_case=tracked_case)
    if tracked_case.cnr_number:
        if not reliable_identity(HearingIdentity(cnr=tracked_case.cnr_number)):
            raise HTTPException(409, IDENTITY_REQUIRED)
    else:
        # Without a CNR the provider search establishes the case, so every scope
        # must name one case under the same decision as manual linking.
        gap = _scope_identity_gap(hearing_scopes) if hearing_scopes else "missing_identifiers"
        if gap is not None:
            raise HTTPException(409, IDENTITY_GAP_MESSAGES[gap])
    operation.spend_reservation_id = reservation_id
    operation.metadata_json = {
        **(operation.metadata_json or {}),
        "hearing_match_scope_sha256": _hash_value([asdict(scope) for scope in hearing_scopes]),
        "hearing_match_scope_count": len(hearing_scopes),
        "hearing_match_policy": "cnr_primary_combined_exact_v1",
    }
    dispatch_provider_spend(session, reservation_id=reservation_id, company_id=context.company.id)
    assert operation.lease_token is not None
    return _ProviderAttempt(
        company_id=context.company.id,
        membership_id=context.membership.id,
        token_issued_at=context.token_issued_at,
        tracked_case_id=tracked_case.id,
        operation_id=operation.id,
        lease_token=operation.lease_token,
        cnr_number=tracked_case.cnr_number,
        case_number=tracked_case.case_number,
        court_code=tracked_case.court_code,
        court_name=tracked_case.court_name,
        reservation_id=reservation_id,
        cost_minor=operation.cost_minor,
        provider_key=tracked_case.provider,
        hearing_scopes=hearing_scopes,
        search_case_number=(
            hearing_scopes[0].identity.case_number or hearing_scopes[0].identity.filing_number
        )
        if hearing_scopes
        else None,
    )


def _refresh_automatic_source_identity(
    session: Session,
    *,
    context: SessionContext,
    tracked_case: TrackedCase,
) -> None:
    if not automatic_matter_link(tracked_case):
        return
    scopes = capture_hearing_scopes(session, context=context, tracked_case=tracked_case)
    identities = tuple(scope.identity for scope in scopes)
    if not identities:
        raise HTTPException(409, IDENTITY_REQUIRED)
    # An automatic link's case, and any CNR later learned for it, is only as good
    # as the Matter identity that found it: apply the manual link decision.
    gap = _scope_identity_gap(scopes)
    if gap is not None:
        raise HTTPException(409, IDENTITY_GAP_MESSAGES[gap])
    first = identities[0]
    if any(
        (item.cnr, item.case_number, item.filing_number, item.court_name)
        != (first.cnr, first.case_number, first.filing_number, first.court_name)
        for item in identities
    ):
        if tracked_case.cnr_number and not any(
            item.cnr and normalize_cnr(item.cnr) != normalize_cnr(tracked_case.cnr_number)
            for item in identities
        ):
            # Canonical convergence can retain registration-only and filing-only
            # Matters for one CNR. Recheck every source against fresh details.
            return
        raise HTTPException(409, "The linked Matters have conflicting case identities.")
    source_hash = _hash_value([asdict(identity) for identity in identities])
    previous = (tracked_case.metadata_json or {}).get("hearing_source_identity_sha256")
    if first.cnr:
        tracked_case.cnr_number = normalize_cnr(first.cnr)
    elif previous != source_hash:
        # A corrected source invalidates a previously learned CNR. Discovery
        # starts again under the same bookmark and existing paid-work claim.
        tracked_case.cnr_number = None
    tracked_case.normalized_cnr_number = normalize_cnr(tracked_case.cnr_number)
    tracked_case.case_number = first.case_number or first.filing_number
    tracked_case.normalized_case_number = normalize_case_number(tracked_case.case_number)
    if tracked_case.court_name != first.court_name:
        tracked_case.court_code = None
    tracked_case.court_name = first.court_name
    tracked_case.metadata_json = {
        **(tracked_case.metadata_json or {}),
        "hearing_source_identity_sha256": source_hash,
    }


def _lock_operation_lease(
    session: Session, *, company_id: str, operation_id: str, lease_token: str
) -> TrackedCaseProviderOperation:
    _lock_provider_company(session, company_id)
    operation = session.scalar(
        select(TrackedCaseProviderOperation)
        .where(
            TrackedCaseProviderOperation.id == operation_id,
            TrackedCaseProviderOperation.company_id == company_id,
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    expires = _aware_utc(operation.lease_expires_at) if operation else None
    if (
        operation is None
        or operation.status != "running"
        or operation.lease_token != lease_token
        or expires is None
        or expires <= _now()
    ):
        raise CaseTrackingProviderError(
            "This provider attempt is no longer current; automatic recovery owns the work.",
            response_class="concurrent_refresh",
        )
    return operation


def _lock_provider_attempt(
    session: Session, attempt: _ProviderAttempt
) -> TrackedCaseProviderOperation:
    return _lock_operation_lease(
        session,
        company_id=attempt.company_id,
        operation_id=attempt.operation_id,
        lease_token=attempt.lease_token,
    )


def _resume_provider_attempt(
    session: Session,
    attempt: _ProviderAttempt,
) -> tuple[SessionContext, TrackedCase, TrackedCaseProviderOperation]:
    from caseops_api.services.capabilities import membership_has_capability
    from caseops_api.services.identity import get_session_context

    session.expire_all()
    operation = _lock_provider_attempt(session, attempt)
    context = get_session_context(
        session, attempt.membership_id, token_issued_at=attempt.token_issued_at
    )
    if context.company.id != attempt.company_id or not membership_has_capability(
        session, context.membership, "authorities:search"
    ):
        raise HTTPException(status_code=403, detail="Case tracking access has changed.")
    tracked_case = session.scalar(
        select(TrackedCase)
        .where(
            TrackedCase.id == attempt.tracked_case_id,
            TrackedCase.company_id == attempt.company_id,
        )
        .options(selectinload(TrackedCase.bookmarks))
        .execution_options(populate_existing=True)
    )
    if tracked_case is None or (
        tracked_case.provider,
        tracked_case.cnr_number,
        tracked_case.case_number,
        tracked_case.court_code,
        tracked_case.court_name,
    ) != (
        attempt.provider_key,
        attempt.cnr_number,
        attempt.case_number,
        attempt.court_code,
        attempt.court_name,
    ):
        raise HTTPException(
            status_code=409, detail="Tracked case identity changed during provider work."
        )
    if not session.scalar(
        select(TrackedCase.id).where(
            TrackedCase.id == tracked_case.id,
            _eligible_tracked_case_predicate(company_id=attempt.company_id),
        )
    ):
        raise HTTPException(status_code=409, detail="No active case-tracking scope remains.")
    current_scopes = capture_hearing_scopes(
        session,
        context=context,
        tracked_case=tracked_case,
        lock=True,
    )
    if current_scopes != attempt.hearing_scopes:
        raise HTTPException(
            409,
            "Matter identity, access, lifecycle or bookmark scope changed during provider work.",
        )
    return context, tracked_case, operation


def _settle_provider_attempt(
    session: Session,
    attempt: _ProviderAttempt,
    *,
    context: SessionContext,
    succeeded: bool,
    error: BaseException | None = None,
    confirmed_cost_minor: int | None = None,
    uncertain_charge: bool = False,
) -> None:
    try:
        operation = _lock_provider_attempt(session, attempt)
    except CaseTrackingProviderError as exc:
        session.rollback()
        raise _safe_provider_error(exc) from exc
    metadata = dict(operation.metadata_json or {})
    if not metadata.get("spend_finalized"):
        paid_minor = attempt.cost_minor if succeeded else 0
        if confirmed_cost_minor is not None:
            if not 0 <= confirmed_cost_minor <= attempt.cost_minor:
                raise ValueError("Provider receipt exceeds its reserved cost.")
            paid_minor = confirmed_cost_minor
        if paid_minor:
            _record_case_tracking_provider_usage(
                session,
                context=context,
                provider_key=attempt.provider_key,
                usage_type="case_refresh",
                feature_key="case_tracking_scheduled_refresh"
                if operation.poll_run_id
                else "case_tracking_manual_refresh",
                display_label="Scheduled case refresh"
                if operation.poll_run_id
                else "Manual case refresh",
                cost_minor=paid_minor,
                tracked_case_id=attempt.tracked_case_id,
                source_type="tracked_case_provider_operation",
                source_id=attempt.operation_id,
            )
        if confirmed_cost_minor is not None and uncertain_charge:
            retain_unconfirmed_provider_spend(
                session,
                reservation_id=attempt.reservation_id,
                company_id=attempt.company_id,
                confirmed_minor=paid_minor,
            )
            metadata["spend_outcome"] = "pending_confirmation"
        elif paid_minor:
            settle_provider_spend(
                session, reservation_id=attempt.reservation_id, amount_minor=paid_minor
            )
            metadata["spend_outcome"] = "confirmed_estimate"
        else:
            # Published eCourts pricing excludes failed HTTP requests. A lost
            # response is different: its hold survives the ordinary ten-minute TTL.
            confirmed_no_charge = (
                confirmed_cost_minor == 0
                or error is None
                or (
                    isinstance(error, CaseTrackingProviderError)
                    and (
                        (error.http_status_code is not None and error.http_status_code >= 400)
                        or error.response_class == "window_closed"
                    )
                )
            )
            release_provider_spend_in_session(
                session,
                reservation_id=attempt.reservation_id,
                confirmed_no_charge=confirmed_no_charge,
            )
            metadata["spend_outcome"] = (
                "not_charged" if confirmed_no_charge else "pending_confirmation"
            )
        operation.metadata_json = {**metadata, "spend_finalized": True}
        operation.metadata_json = {**operation.metadata_json, "confirmed_cost_minor": paid_minor}
    session.commit()


def _cancel_provider_attempt(session: Session, attempt: _ProviderAttempt) -> None:
    session.rollback()
    try:
        operation = _lock_provider_attempt(session, attempt)
    except CaseTrackingProviderError:
        session.rollback()
        return
    operation.status = "cancelled"
    operation.response_class = "scope_changed"
    operation.completed_at = _now()
    operation.next_attempt_at = None
    session.commit()


def _recover_expired_provider_attempts(session: Session, *, company_id: str) -> int:
    _lock_provider_company(session, company_id)
    now = _now()
    expired = list(
        session.scalars(
            select(TrackedCaseProviderOperation)
            .where(
                TrackedCaseProviderOperation.company_id == company_id,
                TrackedCaseProviderOperation.status == "running",
                or_(
                    TrackedCaseProviderOperation.lease_expires_at <= now,
                    and_(
                        TrackedCaseProviderOperation.lease_expires_at.is_(None),
                        TrackedCaseProviderOperation.started_at <= now - _PROVIDER_LEASE,
                    ),
                ),
            )
            .order_by(
                TrackedCaseProviderOperation.lease_expires_at, TrackedCaseProviderOperation.id
            )
            .limit(50)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    )
    for operation in expired:
        operation.status = "failed"
        operation.response_class = "timeout"
        operation.completed_at = now
        operation.next_attempt_at = now + (
            _TRANSIENT_RECOVERY_COOLDOWN
            if operation.attempts >= operation.max_attempts
            else timedelta(0)
        )
        operation.error_redacted = "Provider worker lease expired; automatic recovery is scheduled."
        operation.metadata_json = {**dict(operation.metadata_json or {}), "lease_expired": True}
        if operation.operation_type == VERIFICATION_FIXTURE_OPERATION_TYPE:
            # Verification evidence never publishes to a tracked case, and a
            # fixture attempt is never retried: it already used today's call.
            operation.next_attempt_at = None
            operation.error_redacted = (
                "Provider worker lease expired; the verification lookup is not retried today."
            )
            continue
        tracked_case = session.get(TrackedCase, operation.tracked_case_id)
        if tracked_case is not None and tracked_case.company_id == company_id:
            tracked_case.next_provider_refresh_at = operation.next_attempt_at
            tracked_case.last_response_class = "timeout"
            tracked_case.last_error = operation.error_redacted
    session.flush()
    orphan_runs = list(
        session.scalars(
            select(TrackedCasePollRun)
            .where(
                TrackedCasePollRun.company_id == company_id,
                TrackedCasePollRun.status == "running",
                TrackedCasePollRun.started_at <= now - _PROVIDER_LEASE,
                ~select(TrackedCaseProviderOperation.id)
                .where(
                    TrackedCaseProviderOperation.poll_run_id == TrackedCasePollRun.id,
                    TrackedCaseProviderOperation.status == "running",
                )
                .exists(),
            )
            .order_by(TrackedCasePollRun.started_at, TrackedCasePollRun.id)
            .limit(50)
            .with_for_update()
        )
    )
    for run in orphan_runs:
        run.status = "interrupted"
        run.completed_at = now
        # Per-case commits survive, but a worker may disappear before persisting
        # aggregate counters. Keep their last observation explicitly incomplete.
        run.metadata_json = {
            **dict(run.metadata_json or {}),
            "worker_interrupted": True,
            "counters_complete": False,
            "operation_recovery": "automatic",
        }
    session.flush()
    return len(expired)


def _snapshot_payload(snapshot: ProviderCaseSnapshot) -> dict[str, object]:
    payload = asdict(snapshot)
    payload["metadata"] = _tenant_safe_metadata(snapshot.metadata)
    for collection in ("orders", "judgments", "hearings"):
        for event in payload.get(collection, []):
            if isinstance(event, dict) and isinstance(event.get("metadata"), dict):
                event["metadata"] = _tenant_safe_metadata(event["metadata"])
            if isinstance(event, dict) and isinstance(event.get("text"), str):
                text = event["text"]
                if len(text) > 4000:
                    event["text"] = text[:4000]
                    event["snapshot_text_preview_truncated"] = True
    return json.loads(json.dumps(payload, default=str))


def _record_operation_snapshot(
    session: Session,
    *,
    tracked_case: TrackedCase,
    operation: TrackedCaseProviderOperation,
    snapshot: ProviderCaseSnapshot,
) -> None:
    raw = _snapshot_payload(snapshot)
    normalized = {
        "cnr_number": normalize_cnr(snapshot.cnr_number),
        "case_number": normalize_case_number(snapshot.case_number),
        "court_code": _normalize_court_code(snapshot.court_code),
        "court_name": snapshot.court_name,
        "case_title": snapshot.case_title,
        "current_status": snapshot.current_status,
        "current_stage": snapshot.current_stage,
        "next_hearing_on": snapshot.next_hearing_on.isoformat()
        if snapshot.next_hearing_on
        else None,
        "orders": [event.source_record_key for event in snapshot.orders],
        "judgments": [event.source_record_key for event in snapshot.judgments],
    }
    previous = {
        "current_status": tracked_case.current_status,
        "current_stage": tracked_case.current_stage,
        "next_hearing_on": tracked_case.next_hearing_on.isoformat()
        if tracked_case.next_hearing_on
        else None,
        "snapshot_hash": tracked_case.last_snapshot_hash,
    }
    current_hash = _hash_value(normalized)
    session.add(
        TrackedCaseProviderSnapshot(
            company_id=tracked_case.company_id,
            tracked_case_id=tracked_case.id,
            operation_id=operation.id,
            raw_hash=_hash_value(raw),
            normalized_hash=current_hash,
            raw_json=raw,
            normalized_json=normalized,
            diff_json={
                "previous": previous,
                "changed_fields": sorted(
                    key
                    for key in ("current_status", "current_stage", "next_hearing_on")
                    if previous.get(key) != normalized.get(key)
                ),
            },
            source_url=snapshot.source_url,
        )
    )


def _converge_snapshot_identity(
    session: Session,
    *,
    context: SessionContext,
    tracked_case: TrackedCase,
    operation: TrackedCaseProviderOperation,
    snapshot: ProviderCaseSnapshot,
) -> TrackedCase:
    """Converge a verified provider identity without violating uniqueness.

    Case-number bookmarks can legitimately learn their CNR on the first
    provider refresh. If the tenant already has the CNR-form tracked row, a
    blind identity-key update violates ``uq_tracked_cases_provider_identity``
    and poisons the poll transaction. Keep the older row as immutable lineage,
    move its active consumers to the canonical CNR row, and continue the same
    operation there. No user or administrator replay is required.
    """

    target_identity = _tracked_case_identity_key(
        cnr_number=snapshot.cnr_number or tracked_case.cnr_number,
        case_number=snapshot.case_number or tracked_case.case_number,
        court_code=snapshot.court_code or tracked_case.court_code,
        court_name=snapshot.court_name or tracked_case.court_name,
    )
    if target_identity == tracked_case.identity_key:
        return tracked_case
    canonical = session.scalar(
        select(TrackedCase)
        .options(selectinload(TrackedCase.bookmarks))
        .where(
            TrackedCase.company_id == context.company.id,
            TrackedCase.provider == tracked_case.provider,
            TrackedCase.identity_key == target_identity,
            TrackedCase.id != tracked_case.id,
        )
        .with_for_update(of=TrackedCase)
    )
    if canonical is None:
        return tracked_case

    competing_operation = session.scalar(
        select(TrackedCaseProviderOperation.id).where(
            TrackedCaseProviderOperation.tracked_case_id == canonical.id,
            TrackedCaseProviderOperation.status == "running",
            TrackedCaseProviderOperation.id != operation.id,
        )
    )
    if competing_operation is not None:
        raise CaseTrackingProviderError(
            "The canonical tracked case is already being refreshed.",
            response_class="concurrent_refresh",
        )

    now = _now()
    canonical_scopes = {
        (bookmark.created_by_membership_id, bookmark.active_scope_key)
        for bookmark in canonical.bookmarks
        if bookmark.active_scope_key is not None
    }
    moved_bookmark_count = 0
    archived_duplicate_count = 0
    for bookmark in list(tracked_case.bookmarks):
        scope = (bookmark.created_by_membership_id, bookmark.active_scope_key)
        if bookmark.active_scope_key is not None and scope in canonical_scopes:
            bookmark.is_archived = True
            bookmark.active_scope_key = None
            bookmark.archived_at = now
            archived_duplicate_count += 1
            session.add(bookmark)
            continue
        bookmark.tracked_case = canonical
        bookmark.tracked_case_id = canonical.id
        session.add(bookmark)
        moved_bookmark_count += 1
        if bookmark.active_scope_key is not None:
            canonical_scopes.add(scope)

    canonical_update_keys = set(
        session.execute(
            select(TrackedCaseUpdate.source_record_key, TrackedCaseUpdate.update_type).where(
                TrackedCaseUpdate.tracked_case_id == canonical.id
            )
        ).all()
    )
    for update_row in list(tracked_case.updates):
        key = (update_row.source_record_key, update_row.update_type)
        if key not in canonical_update_keys:
            update_row.tracked_case = canonical
            update_row.tracked_case_id = canonical.id
            session.add(update_row)
            canonical_update_keys.add(key)

    from caseops_api.db.models import BillingUsageAttribution, IpTrackedCaseLink

    for attribution in session.scalars(
        select(BillingUsageAttribution).where(
            BillingUsageAttribution.tracked_case_id == tracked_case.id
        )
    ):
        attribution.tracked_case_id = canonical.id
        session.add(attribution)

    canonical_ip_keys = set(
        session.execute(
            select(IpTrackedCaseLink.docket_id, IpTrackedCaseLink.proceeding_id).where(
                IpTrackedCaseLink.tracked_case_id == canonical.id
            )
        ).all()
    )
    for link in session.scalars(
        select(IpTrackedCaseLink).where(IpTrackedCaseLink.tracked_case_id == tracked_case.id)
    ):
        key = (link.docket_id, link.proceeding_id)
        if key in canonical_ip_keys:
            link.link_status = "retired"
        else:
            link.tracked_case_id = canonical.id
            canonical_ip_keys.add(key)
        session.add(link)

    tracked_case.identity_key = f"merged:{tracked_case.id}"
    tracked_case.metadata_json = {
        **dict(tracked_case.metadata_json or {}),
        "identity_state": "merged_into_canonical",
        "canonical_tracked_case_id_sha256": _hash_value(canonical.id),
        "identity_merged_at": now.isoformat(),
    }
    if tracked_case.last_operation_id == operation.id:
        tracked_case.last_operation_id = None
    operation.tracked_case = canonical
    operation.tracked_case_id = canonical.id
    canonical.last_operation_id = operation.id
    canonical.last_provider_attempted_at = tracked_case.last_provider_attempted_at
    canonical.next_provider_refresh_at = tracked_case.next_provider_refresh_at
    session.add_all([tracked_case, canonical, operation])
    session.flush()
    record_from_context(
        session,
        context,
        action="case_tracking.identity_converged",
        target_type="tracked_case",
        target_id=canonical.id,
        metadata={
            "retired_tracked_case_id_sha256": _hash_value(tracked_case.id),
            "canonical_identity_sha256": _hash_value(target_identity),
            "moved_bookmark_count": moved_bookmark_count,
            "archived_duplicate_count": archived_duplicate_count,
        },
    )
    return canonical


def _complete_operation(
    session: Session,
    *,
    tracked_case: TrackedCase,
    operation: TrackedCaseProviderOperation,
    created_update_count: int,
) -> None:
    completed_at = _now()
    response_class = "success" if created_update_count else "no_change"
    operation.status = "succeeded" if created_update_count else "no_change"
    operation.response_class = response_class
    operation.error_redacted = None
    operation.completed_at = completed_at
    operation.next_attempt_at = None
    tracked_case.last_provider_successful_at = completed_at
    tracked_case.last_provider_checked_at = completed_at
    tracked_case.last_response_class = response_class
    tracked_case.last_error = None
    tracked_case.provider_freshness_status = "fresh"
    tracked_case.quarantined_at = None
    tracked_case.quarantine_reason_redacted = None
    session.add_all([operation, tracked_case])


def _fail_operation(
    session: Session,
    *,
    context: SessionContext,
    tracked_case: TrackedCase,
    operation: TrackedCaseProviderOperation,
    exc: BaseException,
) -> None:
    error = redact_provider_error(exc)
    response_class = _response_class(exc)
    operation.status = "failed"
    operation.response_class = response_class
    operation.error_redacted = error
    operation.completed_at = _now()
    if response_class == "provider_pending":
        operation.next_attempt_at = operation.completed_at + timedelta(minutes=2)
        tracked_case.next_provider_refresh_at = operation.next_attempt_at
        tracked_case.last_response_class = response_class
        tracked_case.last_error = None
        tracked_case.provider_freshness_status = (
            "stale" if tracked_case.last_provider_successful_at else "never_succeeded"
        )
        operation.metadata_json = {
            **dict(operation.metadata_json or {}),
            "automatic_recovery_scheduled": True,
        }
        session.add_all([operation, tracked_case])
        return
    exhausted = operation.attempts >= operation.max_attempts
    transient_failure = response_class in _TRANSIENT_PROVIDER_RESPONSE_CLASSES
    operation.status = "quarantined" if exhausted and not transient_failure else "failed"
    operation.next_attempt_at = operation.completed_at + (
        _TRANSIENT_RECOVERY_COOLDOWN if exhausted and transient_failure else timedelta(minutes=15)
    )
    if exhausted and not transient_failure:
        operation.next_attempt_at = None
    tracked_case.last_error = error
    tracked_case.last_response_class = response_class
    tracked_case.next_provider_refresh_at = operation.next_attempt_at
    if exhausted and not transient_failure:
        tracked_case.quarantined_at = operation.completed_at
        tracked_case.quarantine_reason_redacted = error
        operation.quarantined_at = operation.completed_at
        operation.quarantine_reason_redacted = error
        tracked_case.provider_freshness_status = "blocked"
    else:
        tracked_case.provider_freshness_status = (
            "stale" if tracked_case.last_provider_successful_at else "never_succeeded"
        )
        if exhausted:
            operation.metadata_json = {
                **dict(operation.metadata_json or {}),
                "automatic_recovery_scheduled": True,
                "automatic_recovery_at": operation.next_attempt_at.isoformat(),
            }
    session.add_all([operation, tracked_case])
    admins = list(
        session.scalars(
            select(CompanyMembership)
            .options(joinedload(CompanyMembership.user))
            .where(
                CompanyMembership.company_id == context.company.id,
                CompanyMembership.is_active.is_(True),
                CompanyMembership.role.in_(("owner", "admin")),
            )
        )
    )
    for membership in admins:
        enqueue_notification_delivery_intent(
            session,
            context=context,
            recipient_membership=membership,
            channel=NotificationDeliveryChannel.IN_APP,
            event_type="case_tracking.provider_unhealthy",
            source_type="tracked_case_provider_operation",
            source_id=operation.id,
            title=(
                "Case tracking provider recovery scheduled"
                if transient_failure
                else "Case tracking provider needs attention"
            ),
            body=(
                f"{operation.provider} returned {response_class}. "
                + (
                    f"Automatic recovery is scheduled for {operation.next_attempt_at.isoformat()}."
                    if transient_failure and operation.next_attempt_at is not None
                    else "Review the correlated provider operation before replay."
                )
            ),
        )


def normalize_cnr(value: str | None) -> str | None:
    if not value:
        return None
    normalized = re.sub(r"[^A-Za-z0-9]", "", value).upper()
    return normalized or None


def normalize_case_number(value: str | None) -> str | None:
    if not value:
        return None
    normalized = re.sub(r"\s+", " ", value).strip().upper()
    return normalized or None


def _normalize_court_name(value: str | None) -> str | None:
    if not value:
        return None
    normalized = re.sub(r"[^A-Za-z0-9]+", " ", value).strip().upper()
    return re.sub(r"\s+", " ", normalized) or None


def _normalize_court_code(value: str | None) -> str | None:
    if not value:
        return None
    normalized = re.sub(r"\s+", "", value).strip().upper()
    return normalized or None


_CANONICAL_COURT_CODES: dict[str, str] = {
    "SUPREME COURT OF INDIA": "SC",
    "DELHI HIGH COURT": "DLHC",
    "HIGH COURT OF DELHI": "DLHC",
    "BOMBAY HIGH COURT": "MHHC",
    "HIGH COURT OF BOMBAY": "MHHC",
    "HIGH COURT OF JUDICATURE AT BOMBAY": "MHHC",
    "MADRAS HIGH COURT": "TNHC",
    "HIGH COURT OF MADRAS": "TNHC",
    "CALCUTTA HIGH COURT": "WBHC",
    "HIGH COURT OF CALCUTTA": "WBHC",
    "KARNATAKA HIGH COURT": "KAHC",
    "HIGH COURT OF KARNATAKA": "KAHC",
    "ALLAHABAD HIGH COURT": "UPHC",
    "HIGH COURT OF JUDICATURE AT ALLAHABAD": "UPHC",
    "GUJARAT HIGH COURT": "GJHC",
    "HIGH COURT OF GUJARAT": "GJHC",
    "KERALA HIGH COURT": "KLHC",
    "HIGH COURT OF KERALA": "KLHC",
    "PUNJAB AND HARYANA HIGH COURT": "PBHC",
    "RAJASTHAN HIGH COURT": "RJHC",
    "TELANGANA HIGH COURT": "TSHC",
    "ANDHRA PRADESH HIGH COURT": "APHC",
    "MADHYA PRADESH HIGH COURT": "MPHC",
    "PATNA HIGH COURT": "BRHC",
    "ORISSA HIGH COURT": "ODHC",
    "ODISHA HIGH COURT": "ODHC",
    "GAUHATI HIGH COURT": "ASHC",
    "JHARKHAND HIGH COURT": "JHHC",
    "CHHATTISGARH HIGH COURT": "CGHC",
    "UTTARAKHAND HIGH COURT": "UKHC",
    "HIMACHAL PRADESH HIGH COURT": "HPHC",
    "JAMMU AND KASHMIR AND LADAKH HIGH COURT": "JKHC",
    "NATIONAL COMPANY LAW TRIBUNAL": "NCLT",
    "NATIONAL COMPANY LAW APPELLATE TRIBUNAL": "NCLAT",
}


def _resolve_court_code_for_name(session: Session, court_name: str | None) -> str | None:
    """Resolve a canonical court code from court_name using Court catalog or built-in map."""
    normalized = _normalize_court_name(court_name)
    if not normalized:
        return None
    if normalized in _CANONICAL_COURT_CODES:
        return _CANONICAL_COURT_CODES[normalized]
    for canonical, code in _CANONICAL_COURT_CODES.items():
        if canonical in normalized or normalized in canonical:
            return code
    try:
        from caseops_api.db.models import Court

        for row in session.scalars(select(Court).limit(200)).all():
            row_norm = _normalize_court_name(row.name)
            if row_norm and (
                row_norm == normalized or row_norm in normalized or normalized in row_norm
            ):
                if getattr(row, "code", None):
                    return _normalize_court_code(row.code)
    except Exception:  # noqa: BLE001
        return None
    return None


def _tracked_case_identity_key(
    *,
    cnr_number: str | None,
    case_number: str | None,
    court_code: str | None,
    court_name: str | None = None,
) -> str:
    normalized_cnr = normalize_cnr(cnr_number)
    if normalized_cnr:
        return f"cnr:{normalized_cnr}"
    normalized_case = normalize_case_number(case_number) or "UNKNOWN"
    normalized_court = _normalize_court_code(court_code)
    if normalized_court:
        return f"case:{normalized_case}|court:{normalized_court}"
    normalized_name = _normalize_court_name(court_name)
    if normalized_name:
        court_digest = hashlib.sha256(normalized_name.encode("utf-8")).hexdigest()[:24]
        return f"case:{normalized_case}|court-name:{court_digest}"
    normalized_court = "UNKNOWN"
    return f"case:{normalized_case}|court:{normalized_court}"


def _verified_sync_snapshot_identity(
    tracked_case: TrackedCase,
    snapshots: list[ProviderCaseSnapshot],
    *,
    identities: tuple[HearingIdentity, ...] = (),
) -> ProviderCaseSnapshot:
    """Return exactly one identity-verified provider result or fail closed."""

    expected_cnr = normalize_cnr(tracked_case.cnr_number)
    if expected_cnr:
        if len(snapshots) != 1:
            raise CaseTrackingProviderError(
                "The provider did not return exactly one CNR record.",
                response_class="case_not_found" if not snapshots else "ambiguous_match",
            )
        snapshot = snapshots[0]
        if normalize_cnr(snapshot.cnr_number) != expected_cnr:
            raise CaseTrackingProviderError(
                "The provider CNR did not match the tracked matter.",
                response_class="match_validation_failed",
            )
        if identities and not all(
            identity_matches(identity, _snapshot_matching_identity(snapshot))
            for identity in identities
            if reliable_identity(identity)
        ):
            raise CaseTrackingProviderError(
                "The current Matter identity differs from the provider case.",
                response_class="match_validation_failed",
            )
        return snapshot

    expected = identities or (
        HearingIdentity(
            case_number=tracked_case.case_number,
            court_code=tracked_case.court_code,
            court_name=tracked_case.court_name,
        ),
    )
    if any(not reliable_identity(identity) for identity in expected):
        raise CaseTrackingProviderError(
            "The tracked matter lacks a reliable case-number and court identity.",
            response_class="match_validation_failed",
        )
    verified: list[ProviderCaseSnapshot] = []
    if len(snapshots) > MAX_MATCH_CANDIDATES:
        raise CaseTrackingProviderError(
            "The bounded match inventory is incomplete.", response_class="ambiguous_match"
        )
    for snapshot in snapshots:
        candidate = _snapshot_matching_identity(snapshot)
        if all(identity_matches(identity, candidate) for identity in expected):
            verified.append(snapshot)
    if not snapshots:
        response_class = "case_not_found"
    elif not verified:
        response_class = "match_validation_failed"
    elif len(verified) > 1:
        response_class = "ambiguous_match"
    else:
        return verified[0]
    raise CaseTrackingProviderError(
        "The provider search did not produce one verified tracked-matter match.",
        response_class=response_class,
    )


def _snapshot_matching_identity(snapshot: ProviderCaseSnapshot) -> HearingIdentity:
    return snapshot.matching_identity or HearingIdentity(
        cnr=snapshot.cnr_number,
        case_number=snapshot.case_number,
        court_code=snapshot.court_code,
        court_name=snapshot.court_name,
        parties=tuple(snapshot.party_names),
    )


def _resolved_next_hearing_snapshot(
    snapshot: ProviderCaseSnapshot,
    *,
    as_of: date,
) -> ProviderCaseSnapshot:
    """Resolve the nearest evidenced upcoming date without prediction.

    ``as_of`` is the tracking company's calendar day: a hearing listed
    yesterday in India is past even while the server's UTC day says today.
    """

    today = as_of
    candidates = [
        value
        for value in [snapshot.next_hearing_on, *(event.event_date for event in snapshot.hearings)]
        if value is not None and value >= today
    ]
    resolved = min(candidates) if candidates else None
    evidence = snapshot.metadata.get("next_hearing_evidence")
    evidence_state = str(evidence.get("state")) if isinstance(evidence, dict) else None
    if resolved is not None:
        resolution = "verified_upcoming"
    elif evidence_state == "confirmed_absent":
        resolution = "confirmed_absent"
    else:
        resolution = "unavailable"
    return replace(
        snapshot,
        next_hearing_on=resolved,
        metadata={
            **snapshot.metadata,
            "next_hearing_resolution": {
                "state": resolution,
                "as_of": today.isoformat(),
                "candidate_count": len(candidates),
            },
        },
    )


def _validated_sync_snapshot(
    tracked_case: TrackedCase,
    snapshots: list[ProviderCaseSnapshot],
    *,
    identities: tuple[HearingIdentity, ...] = (),
    as_of: date,
) -> ProviderCaseSnapshot:
    return _resolved_next_hearing_snapshot(
        _verified_sync_snapshot_identity(tracked_case, snapshots, identities=identities),
        as_of=as_of,
    )


def _bookmark_scope_key(matter: Matter | None) -> str:
    return matter.id if matter else "company"


def provider_status_response(
    session: Session,
    *,
    context: SessionContext,
) -> CaseTrackingProviderStatusResponse:
    enabled, provider, configured, reason = provider_status()
    from caseops_api.services.paid_provider_safety import scheduled_paid_provider_tenant_reason

    settings = get_settings()
    scheduled_reason = (
        "tracking_disabled"
        if not enabled
        else "provider_not_configured"
        if not configured
        else scheduled_paid_provider_tenant_reason(
            context, base_url=settings.ecourtsindia_api_base_url
        )
    )
    spend = next(
        row
        for row in provider_spend_rows(session, company=context.company)
        if row.provider_key == "ecourtsindia"
    )
    return CaseTrackingProviderStatusResponse(
        enabled=enabled,
        provider=provider,
        configured=configured,
        reason=reason,
        scheduled_sync_eligible=scheduled_reason is None,
        scheduled_sync_disabled_reason=scheduled_reason,
        scheduled_sync_local_time=settings.case_tracking_daily_window_start,
        scheduled_sync_window_end_local_time=settings.case_tracking_daily_window_end,
        scheduled_sync_timezone=settings.case_tracking_daily_timezone,
        workspace_monthly_spend_minor=spend.budget_spent_minor,
        workspace_monthly_reserved_minor=spend.reserved_minor,
        workspace_monthly_limit_minor=spend.monthly_limit_minor,
        workspace_monthly_remaining_minor=spend.remaining_minor,
        workspace_monthly_limit_unlimited=spend.unlimited,
        workspace_monthly_budget_scope=spend.budget_scope,
        workspace_monthly_limit_currency=spend.currency,
        workspace_monthly_limit_policy_source=spend.policy_source,
    )


def _safe_provider_error(exc: BaseException) -> HTTPException:
    if isinstance(exc, CaseTrackingProviderUnavailable):
        return HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        )
    if _response_class(exc) == "billing":
        return HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=(
                "Case search is temporarily unavailable because the provider "
                "prepaid balance is exhausted. The service owner must replenish "
                "the provider account before retrying."
            ),
        )
    if _response_class(exc) == "case_not_found":
        return HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No verified provider case matched this tracked matter.",
        )
    if _response_class(exc) in {
        "ambiguous_match",
        "concurrent_refresh",
        "match_validation_failed",
    }:
        return HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=redact_provider_error(exc),
        )
    return HTTPException(
        status_code=status.HTTP_502_BAD_GATEWAY,
        detail=redact_provider_error(exc),
    )


def _snapshot_hash(snapshot: ProviderCaseSnapshot) -> str:
    return _hash_value(
        {
            "cnr_number": normalize_cnr(snapshot.cnr_number),
            "case_number": normalize_case_number(snapshot.case_number),
            "court_code": snapshot.court_code,
            "status": snapshot.current_status,
            "stage": snapshot.current_stage,
            "next_hearing_on": snapshot.next_hearing_on,
            "orders": [event.source_record_key for event in snapshot.orders],
            "judgments": [event.source_record_key for event in snapshot.judgments],
        }
    )


def _event_hash(event: ProviderCaseEvent) -> str:
    return _hash_value(
        {
            "key": event.source_record_key,
            "title": event.title,
            "event_date": event.event_date,
            "source_url": event.source_url,
            "summary": event.provider_summary,
        }
    )


def _search_record(snapshot: ProviderCaseSnapshot) -> CaseTrackingSearchResultRecord:
    return CaseTrackingSearchResultRecord(
        provider=snapshot.provider,
        cnr_number=normalize_cnr(snapshot.cnr_number),
        case_number=snapshot.case_number,
        court_code=snapshot.court_code,
        court_name=snapshot.court_name,
        case_title=snapshot.case_title,
        party_names=snapshot.party_names,
        current_status=snapshot.current_status,
        current_stage=snapshot.current_stage,
        next_hearing_on=snapshot.next_hearing_on,
        # Source documents/case links can require provider bearer auth. Tenant
        # browsers must use CaseOps-controlled routes, not provider URLs.
        source_url=None,
        metadata=dict(snapshot.metadata) if isinstance(snapshot.metadata, dict) else {},
    )


def search_cases(
    session: Session,
    *,
    context: SessionContext,
    payload: CaseTrackingSearchRequest,
    provider: CaseTrackingProvider | None = None,
    require_complete_results: bool = False,
    required_capability: str = "authorities:search",
) -> CaseTrackingSearchResponse:
    matter = _matter_or_none(session, context=context, matter_id=payload.matter_id)
    frozen_matter = None
    complete_results_for_matter = False
    if matter is not None:
        require_operational_matter(session, matter=matter, operation="search case tracking")
        identity = matter_identity(matter)
        # Linking establishes identity, so the Matter must name one readable
        # case: WP(C) 6209/2019 and CRL.A. 6209/2019 share a number and a court.
        gap = identity_gap(identity)
        if gap is not None:
            raise HTTPException(409, IDENTITY_GAP_MESSAGES[gap])
        complete_results_for_matter = not identity.cnr
        frozen_matter = (
            matter.lifecycle_version,
            matter.access_policy_version,
            _hash_value(asdict(identity)),
        )

    raw_cnr = normalize_cnr(payload.cnr_number)
    effective_case_number = payload.case_number or payload.filing_number
    if (
        payload.year is not None
        and effective_case_number
        and str(payload.year) not in effective_case_number
    ):
        effective_case_number = f"{effective_case_number}/{payload.year}"
    has_other_criteria = bool(
        payload.query
        or effective_case_number
        or payload.court_code
        or payload.court_name
        or payload.state
        or payload.year
    )
    # When searching independently with other criteria (party/keyword, case/filing number,
    # court code, court name, state, or year), a non-16-char or non-eCourts CNR must not
    # short-circuit or block search.
    effective_cnr = raw_cnr
    if raw_cnr and has_other_criteria and not re.fullmatch(r"[A-Z]{4}[0-9]{12}", raw_cnr):
        effective_cnr = None

    query = CaseSearchQuery(
        query=payload.query,
        cnr_number=effective_cnr,
        case_number=effective_case_number,
        court_code=payload.court_code,
        state=payload.state,
        court_name=payload.court_name,
        filing_date_from=(
            f"{payload.year}-01-01"
            if payload.year is not None and not effective_case_number
            else None
        ),
        filing_date_to=(
            f"{payload.year}-12-31"
            if payload.year is not None and not effective_case_number
            else None
        ),
        require_complete_results=require_complete_results or complete_results_for_matter,
    )
    if provider_replay_requested():
        replayed = _replay_fixture_search(
            session,
            context=context,
            payload=payload,
            query=query,
            provider=provider,
            matter=matter,
        )
        if replayed is not None:
            return replayed
    reservation_id: str | None = None
    served_from_cache = False
    cost_minor = 0
    company_id, membership_id, token_issued_at = (
        context.company.id,
        context.membership.id,
        context.token_issued_at,
    )
    try:
        active_provider = provider or get_case_tracking_provider()
        _require_search_ready_court_code(
            provider=active_provider,
            cnr_number=query.cnr_number,
            court_code=query.court_code,
            exact_case_search=query.require_complete_results,
        )
        from caseops_api.services.production_safety import assert_case_tracking_supported

        assert_case_tracking_supported(
            session,
            provider=active_provider.provider_key,
            court_code=payload.court_code,
            court_name=payload.court_name,
        )
        assert_paid_provider_call_allowed(
            context=context,
            provider=active_provider.provider_key,
            base_url=getattr(active_provider, "base_url", None),
            transport_is_mocked=getattr(active_provider, "transport", None) is not None,
        )
        cache_resource_kind, cache_key, cache_ref, cache_ttl = _ecourts_search_cache_identity(
            active_provider.provider_key, query
        )
        cached_snapshots = _read_cached_provider_snapshots(
            session,
            provider_key=active_provider.provider_key,
            resource_kind=cache_resource_kind,
            cache_key=cache_key,
        )
        if cached_snapshots is not None:
            snapshots = cached_snapshots
            served_from_cache = True
        else:
            cost_minor, _currency = _case_tracking_call_cost(
                session,
                provider=active_provider.provider_key,
                court_code=payload.court_code,
                court_name=payload.court_name,
                operation="detail" if payload.cnr_number else "search",
            )
            reservation_id = reserve_provider_spend_in_session(
                session,
                company_id=context.company.id,
                actor_membership_id=context.membership.id,
                provider_key=active_provider.provider_key,
                operation_key="case_tracking_search",
                amount_minor=cost_minor,
            )
            dispatch_provider_spend(session, reservation_id=reservation_id, company_id=company_id)
            session.commit()
            try:
                snapshots = active_provider.search_cases(query=query)
            except CaseTrackingProviderError as provider_exc:
                # For open user searches (not strict matter-resolution calls), a
                # provider 404/case_not_found means no matching case was found
                # rather than a transport failure.
                if (
                    provider_exc.response_class == "case_not_found"
                    and not query.require_complete_results
                    and matter is None
                ):
                    snapshots = []
                else:
                    raise
    except (CaseTrackingProviderUnavailable, CaseTrackingProviderError, HTTPException) as exc:
        release_provider_spend_in_session(
            session,
            reservation_id=reservation_id,
            confirmed_no_charge=isinstance(exc, CaseTrackingProviderError)
            and exc.http_status_code is not None
            and exc.http_status_code >= 400,
        )
        session.commit()
        if isinstance(exc, HTTPException):
            raise exc
        raise _safe_provider_error(exc) from exc
    if not served_from_cache:
        _lock_provider_company(session, company_id)
        if snapshots:
            _record_case_tracking_provider_usage(
                session,
                context=context,
                provider_key=active_provider.provider_key,
                usage_type="case_tracking_search",
                feature_key="case_tracking_search",
                display_label="eCourts case search",
                cost_minor=cost_minor,
                source_type="case_tracking_provider",
                source_id=active_provider.provider_key,
            )
            settle_provider_spend(session, reservation_id=reservation_id)
            cacheable = cache_resource_kind != "case_detail" or (
                len(snapshots) == 1 and normalize_cnr(snapshots[0].cnr_number) == query.cnr_number
            )
            if cacheable:
                _write_cached_provider_snapshots(
                    session,
                    provider_key=active_provider.provider_key,
                    resource_kind=cache_resource_kind,
                    cache_key=cache_key,
                    canonical_ref=cache_ref,
                    snapshots=snapshots,
                    ttl_seconds=cache_ttl,
                )
        else:
            release_provider_spend_in_session(
                session, reservation_id=reservation_id, confirmed_no_charge=True
            )
        session.commit()
    from caseops_api.services.capabilities import membership_has_capability
    from caseops_api.services.identity import get_session_context

    session.expire_all()
    context = get_session_context(session, membership_id, token_issued_at=token_issued_at)
    if context.company.id != company_id or not membership_has_capability(
        session, context.membership, required_capability
    ):
        raise HTTPException(status_code=403, detail="Case tracking access has changed.")
    assert_paid_provider_call_allowed(
        context=context,
        provider=active_provider.provider_key,
        base_url=getattr(active_provider, "base_url", None),
        transport_is_mocked=getattr(active_provider, "transport", None) is not None,
    )
    current_matter = _matter_or_none(session, context=context, matter_id=payload.matter_id)
    if current_matter is not None:
        current_identity = matter_identity(current_matter)
        if (
            not matter_is_operational(current_matter)
            or (
                current_matter.lifecycle_version,
                current_matter.access_policy_version,
                _hash_value(asdict(current_identity)),
            )
            != frozen_matter
        ):
            raise HTTPException(409, "Matter identity or access changed during lookup.")
        if len(snapshots) > MAX_MATCH_CANDIDATES:
            raise HTTPException(409, "Provider candidate list exceeded the match limit.")
    record_from_context(
        session,
        context,
        action="case_tracking.search",
        target_type="case_tracking_provider",
        target_id=active_provider.provider_key,
        metadata={
            "provider": active_provider.provider_key,
            "has_general_query": bool(query.query),
            "has_cnr": bool(query.cnr_number),
            "has_case_number": bool(query.case_number),
            "has_court_filter": bool(query.court_code or query.state or query.court_name),
            "result_count": len(snapshots),
            "cache_hit": served_from_cache,
        },
    )
    session.commit()
    return CaseTrackingSearchResponse(
        provider=active_provider.provider_key,
        results=_search_response_records(
            session, context=context, snapshots=snapshots, matter=current_matter
        ),
    )


def _search_response_records(
    session: Session,
    *,
    context: SessionContext,
    snapshots: list[ProviderCaseSnapshot],
    matter: Matter | None,
) -> list[CaseTrackingSearchResultRecord]:
    """Present provider snapshots identically for live and replayed lookups."""

    records = [_search_record(snapshot) for snapshot in snapshots]
    if matter is not None:
        identity = matter_identity(matter)
        if identity_gap(identity) is None:
            for result, snapshot in zip(records, snapshots, strict=True):
                candidate = _snapshot_matching_identity(snapshot)
                if _matter_case_candidate_matches(identity, candidate):
                    result.link_token = _matter_selection_token(
                        context=context, matter=matter, result=result, candidate=candidate
                    )
    _annotate_existing_matters(session, context=context, records=records, scope_matter=matter)
    return records


def _fixture_identity_key(fixture: ProviderVerificationFixture) -> str:
    return _tracked_case_identity_key(cnr_number=fixture.cnr, case_number=None, court_code=None)


@dataclass(frozen=True, slots=True)
class _FixtureReplayDecision:
    status: str
    now: datetime
    fixture: ProviderVerificationFixture | None = None
    operation: TrackedCaseProviderOperation | None = None
    snapshot_row: TrackedCaseProviderSnapshot | None = None
    snapshot: ProviderCaseSnapshot | None = None
    latest_response_class: str | None = None

    @property
    def captured_at(self) -> datetime | None:
        return _aware_utc(self.operation.started_at) if self.operation is not None else None

    @property
    def age_seconds(self) -> int | None:
        captured_at = self.captured_at
        if captured_at is None:
            return None
        return max(0, int(evidence_age(captured_at=captured_at, now=self.now).total_seconds()))

    def public(self) -> dict[str, object]:
        body: dict[str, object] = {
            "status": self.status,
            "max_age_seconds": int(PROVIDER_EVIDENCE_MAX_AGE.total_seconds()),
        }
        if self.fixture is not None:
            body["fixture_key"] = self.fixture.key
        if self.status in {REPLAY_SERVED, "stale"} and self.captured_at is not None:
            body["evidence_captured_at"] = self.captured_at.isoformat()
            body["evidence_age_seconds"] = self.age_seconds
        if self.latest_response_class:
            body["latest_response_class"] = self.latest_response_class
        return body


def _fixture_replay_decision(
    session: Session,
    *,
    context: SessionContext,
    provider_key: str,
    cnr: str | None,
    now: datetime,
) -> _FixtureReplayDecision:
    """Choose stored evidence that may stand in for a live CNR lookup, or say why not.

    The live adapter answers every search that carries a CNR with one detail
    lookup of that CNR, which is exactly what the scheduled fixture refresh
    stores. Only the newest provider answer counts: a later "not found" or
    unreadable answer supersedes an older success, while availability failures
    (timeouts, rate limits, billing, outages) say nothing about the case.
    """

    wanted = normalize_cnr(cnr)
    if not wanted:
        return _FixtureReplayDecision(status="unsupported_query", now=now)
    fixture = verification_fixture_for(
        company_slug=context.company.slug, provider=provider_key, cnr=wanted
    )
    if fixture is None:
        return _FixtureReplayDecision(status="not_a_verification_fixture", now=now)
    tracked_case_id = session.scalar(
        select(TrackedCase.id).where(
            TrackedCase.company_id == context.company.id,
            TrackedCase.provider == provider_key,
            TrackedCase.identity_key == _fixture_identity_key(fixture),
        )
    )
    if tracked_case_id is None:
        return _FixtureReplayDecision(status="missing", now=now, fixture=fixture)
    operations = list(
        session.scalars(
            select(TrackedCaseProviderOperation)
            .where(
                TrackedCaseProviderOperation.company_id == context.company.id,
                TrackedCaseProviderOperation.tracked_case_id == tracked_case_id,
                TrackedCaseProviderOperation.provider == provider_key,
                TrackedCaseProviderOperation.operation_type == VERIFICATION_FIXTURE_OPERATION_TYPE,
                TrackedCaseProviderOperation.started_at.is_not(None),
                TrackedCaseProviderOperation.completed_at.is_not(None),
            )
            .order_by(
                TrackedCaseProviderOperation.started_at.desc(),
                TrackedCaseProviderOperation.id.desc(),
            )
            .limit(REPLAY_HISTORY_LIMIT)
        )
    )
    latest_response_class = operations[0].response_class if operations else None
    for operation in operations:
        if operation.status == "succeeded" and operation.response_class == "success":
            return _fixture_evidence_decision(
                session,
                context=context,
                provider_key=provider_key,
                fixture=fixture,
                operation=operation,
                now=now,
            )
        if operation.response_class in REPLAY_SUPERSEDING_RESPONSE_CLASSES:
            return _FixtureReplayDecision(
                status="superseded",
                now=now,
                fixture=fixture,
                latest_response_class=operation.response_class,
            )
    return _FixtureReplayDecision(
        status="missing", now=now, fixture=fixture, latest_response_class=latest_response_class
    )


def _fixture_evidence_decision(
    session: Session,
    *,
    context: SessionContext,
    provider_key: str,
    fixture: ProviderVerificationFixture,
    operation: TrackedCaseProviderOperation,
    now: datetime,
) -> _FixtureReplayDecision:
    snapshot_row = session.scalar(
        select(TrackedCaseProviderSnapshot).where(
            TrackedCaseProviderSnapshot.operation_id == operation.id,
            TrackedCaseProviderSnapshot.company_id == context.company.id,
            TrackedCaseProviderSnapshot.tracked_case_id == operation.tracked_case_id,
        )
    )
    integrity_failed = _FixtureReplayDecision(
        status="integrity_failed", now=now, fixture=fixture, operation=operation
    )
    if snapshot_row is None or not _snapshot_hashes_verified(snapshot_row):
        return integrity_failed
    try:
        snapshot = snapshot_from_evidence(dict(snapshot_row.raw_json))
    except (KeyError, TypeError, ValueError):
        return integrity_failed
    if snapshot.provider != provider_key or normalize_cnr(snapshot.cnr_number) != normalize_cnr(
        fixture.cnr
    ):
        return integrity_failed
    captured_at = _aware_utc(operation.started_at)
    assert captured_at is not None
    if not evidence_is_fresh(captured_at=captured_at, now=now):
        return _FixtureReplayDecision(status="stale", now=now, fixture=fixture, operation=operation)
    return _FixtureReplayDecision(
        status=REPLAY_SERVED,
        now=now,
        fixture=fixture,
        operation=operation,
        snapshot_row=snapshot_row,
        snapshot=snapshot,
    )


def _replay_fixture_search(
    session: Session,
    *,
    context: SessionContext,
    payload: CaseTrackingSearchRequest,
    query: CaseSearchQuery,
    provider: CaseTrackingProvider | None,
    matter: Matter | None,
) -> CaseTrackingSearchResponse | None:
    """Answer an opted-in automated search from fresh fixture evidence, or refuse it.

    Returns None when this runtime's provider would not be refused anyway (an
    emulator or injected transport), so the ordinary lookup runs unchanged.
    """

    try:
        active_provider = provider or get_case_tracking_provider()
    except CaseTrackingProviderUnavailable as exc:
        raise _safe_provider_error(exc) from exc
    from caseops_api.services.production_safety import assert_case_tracking_supported

    assert_case_tracking_supported(
        session,
        provider=active_provider.provider_key,
        court_code=payload.court_code,
        court_name=payload.court_name,
    )
    block_reason = paid_provider_block_reason(
        context=context,
        provider=active_provider.provider_key,
        base_url=getattr(active_provider, "base_url", None),
        transport_is_mocked=getattr(active_provider, "transport", None) is not None,
    )
    if block_reason is None:
        return None
    decision = _fixture_replay_decision(
        session,
        context=context,
        provider_key=active_provider.provider_key,
        cnr=query.cnr_number,
        now=_now(),
    )
    if decision.status != REPLAY_SERVED:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "paid_provider_blocked_for_test",
                "message": (
                    "Automated verification may replay only a server-owned verification "
                    "fixture's stored provider lookup retrieved within the last 24 hours. "
                    "None is available for this search, so nothing was replayed; no "
                    "external request was made."
                ),
                "provider": active_provider.provider_key,
                "reason": block_reason,
                "replay": decision.public(),
            },
        )
    assert decision.fixture is not None and decision.operation is not None
    assert decision.snapshot_row is not None and decision.snapshot is not None
    records = _search_response_records(
        session, context=context, snapshots=[decision.snapshot], matter=matter
    )
    replay = CaseTrackingSearchReplay(
        status="served",
        fixture_key=decision.fixture.key,
        evidence_captured_at=decision.captured_at,
        evidence_age_seconds=decision.age_seconds or 0,
        max_age_seconds=int(PROVIDER_EVIDENCE_MAX_AGE.total_seconds()),
        snapshot_sha256=decision.snapshot_row.raw_hash,
    )
    record_from_context(
        session,
        context,
        action="case_tracking.search_replay",
        target_type="tracked_case_provider_operation",
        target_id=decision.operation.id,
        metadata={
            "provider": active_provider.provider_key,
            "fixture_key": decision.fixture.key,
            "provider_call_performed": False,
            "evidence_operation_id": decision.operation.id,
            "evidence_snapshot_id": decision.snapshot_row.id,
            "snapshot_raw_sha256": decision.snapshot_row.raw_hash,
            "evidence_captured_at": replay.evidence_captured_at.isoformat(),
            "evidence_age_seconds": replay.evidence_age_seconds,
            "max_age_seconds": replay.max_age_seconds,
            "matter_scoped": matter is not None,
            "result_count": len(records),
        },
    )
    session.commit()
    return CaseTrackingSearchResponse(
        provider=active_provider.provider_key, results=records, replay=replay
    )


def _matter_case_candidate_matches(
    identity: HearingIdentity,
    candidate: HearingIdentity,
) -> bool:
    """Decide Matter/provider identity with the one policy every path shares.

    Search, resolve and link previously used a stricter private matcher that
    rejected a CNR-identical case whenever the free-text court or party wording
    differed, while refresh, polling and next-hearing sync accepted the same case
    on its CNR. A normalized CNR identifies an eCourts case on its own; without a
    CNR, ``identity_matches`` requires the exact case number plus court and fails
    closed on conflicting corroboration.
    """

    return identity_matches(identity, candidate)


_IDENTITY_TEXT_FIELDS = (
    "cnr",
    "case_number",
    "filing_number",
    "case_type",
    "court_code",
    "court_name",
    "court_complex",
    "state",
    "district",
    "city",
)
_IDENTITY_NAME_FIELDS = ("parties", "advocates")


def _identity_from_claims(raw: object) -> HearingIdentity:
    if not isinstance(raw, dict) or set(raw) != {
        *_IDENTITY_TEXT_FIELDS,
        *_IDENTITY_NAME_FIELDS,
    }:
        raise HTTPException(409, "This case selection is invalid. Find the case again.")
    values: dict[str, object] = {}
    for field in _IDENTITY_TEXT_FIELDS:
        value = raw[field]
        if value is not None and not isinstance(value, str):
            raise HTTPException(409, "This case selection is invalid. Find the case again.")
        values[field] = value
    for field in _IDENTITY_NAME_FIELDS:
        names = raw[field]
        if not isinstance(names, list) or not all(isinstance(name, str) for name in names):
            raise HTTPException(409, "This case selection is invalid. Find the case again.")
        values[field] = tuple(names)
    return HearingIdentity(**values)  # type: ignore[arg-type]


def _matter_cnr_key(session: Session) -> Any:
    """SQL counterpart of normalize_cnr: every non-alphanumeric character is dropped."""

    if session.get_bind().dialect.name == "postgresql":
        return func.upper(func.regexp_replace(Matter.cnr_number, "[^A-Za-z0-9]", "", "g"))
    # SQLite (tests only) has no regexp_replace; strip the separators a CNR field carries.
    key: Any = Matter.cnr_number
    for separator in ("-", "_", "/", ".", ":", "\\", "(", ")", "[", "]", ",", " ", "	"):
        key = func.replace(key, separator, "")
    return func.upper(key)


def _annotate_existing_matters(
    session: Session,
    *,
    context: SessionContext,
    records: list[CaseTrackingSearchResultRecord],
    scope_matter: Matter | None,
) -> None:
    """Attach visible Matters that already record each result's CNR.

    Bounded to the provider candidate list (at most MAX_MATCH_CANDIDATES CNRs)
    and to the signed-in user's visible Matters in this tenant.
    """

    cnrs = sorted({record.cnr_number for record in records if record.cnr_number})
    if not cnrs:
        return
    rows = session.execute(
        select(Matter.id, Matter.matter_code, Matter.title, Matter.status, Matter.cnr_number)
        .where(
            Matter.company_id == context.company.id,
            Matter.cnr_number.is_not(None),
            _matter_cnr_key(session).in_(cnrs),
            visible_matters_filter(session, context=context),
        )
        .order_by(Matter.created_at.desc(), Matter.id)
        .limit(MAX_MATCH_CANDIDATES * 3)
    ).all()
    by_cnr: dict[str, list[CaseTrackingExistingMatter]] = {}
    for row in rows:
        key = normalize_cnr(row.cnr_number)
        if key in cnrs:
            by_cnr.setdefault(key, []).append(
                CaseTrackingExistingMatter(
                    matter_id=row.id,
                    matter_code=row.matter_code,
                    title=row.title,
                    status=str(getattr(row.status, "value", row.status)),
                )
            )
    linked: set[str] = set()
    if scope_matter is not None:
        linked = set(
            session.scalars(
                select(TrackedCase.normalized_cnr_number)
                .join(TrackedCaseBookmark, TrackedCaseBookmark.tracked_case_id == TrackedCase.id)
                .where(
                    TrackedCaseBookmark.company_id == context.company.id,
                    TrackedCaseBookmark.matter_id == scope_matter.id,
                    TrackedCaseBookmark.is_archived.is_(False),
                    TrackedCase.normalized_cnr_number.in_(cnrs),
                )
            )
        )
    for record in records:
        if not record.cnr_number:
            continue
        record.existing_matters = by_cnr.get(record.cnr_number, [])[:3]
        record.linked_to_matter = record.cnr_number in linked


def _matter_selection_token(
    *,
    context: SessionContext,
    matter: Matter,
    result: CaseTrackingSearchResultRecord,
    candidate: HearingIdentity | None = None,
) -> str:
    # Search passes the provider's published matching identity. A selection
    # minted from the displayed result alone carries that result's identity.
    if candidate is None:
        candidate = HearingIdentity(
            cnr=result.cnr_number,
            case_number=result.case_number,
            court_code=result.court_code,
            court_name=result.court_name,
            parties=tuple(result.party_names),
        )
    result_data = result.model_dump(
        mode="json",
        exclude={"source_url", "link_token", "existing_matters", "linked_to_matter"},
    )
    claims = {
        "company_id": context.company.id,
        "membership_id": context.membership.id,
        "matter_id": matter.id,
        "lifecycle_version": matter.lifecycle_version,
        "access_policy_version": matter.access_policy_version,
        "identity_hash": _hash_value(asdict(matter_identity(matter))),
        "expires_at": int((_now() + _MATTER_SELECTION_TTL).timestamp()),
        "result": result_data,
        # The link-time recheck must judge the same provider evidence as search.
        "candidate": asdict(candidate),
    }
    body = json.dumps(claims, sort_keys=True, separators=(",", ":")).encode("utf-8")
    if len(body) > 5_800:
        raise HTTPException(409, "Provider candidate is too large to link safely.")
    signature = hmac.digest(
        get_settings().auth_secret.encode("utf-8"), _MATTER_SELECTION_DOMAIN + body, "sha256"
    )
    token = f"{urlsafe_b64encode(body).decode().rstrip('=')}.{signature.hex()}"
    if len(token) > 8192:
        raise HTTPException(409, "Provider candidate is too large to link safely.")
    return token


def _read_matter_selection_token(token: str) -> dict[str, object]:
    try:
        encoded, signature = token.split(".", 1)
        body = b64decode(encoded + "=" * (-len(encoded) % 4), altchars=b"-_", validate=True)
        expected = hmac.digest(
            get_settings().auth_secret.encode("utf-8"), _MATTER_SELECTION_DOMAIN + body, "sha256"
        )
        if not hmac.compare_digest(bytes.fromhex(signature), expected):
            raise ValueError("Invalid signature")
        claims = json.loads(body)
        if not isinstance(claims, dict) or not isinstance(claims.get("expires_at"), int):
            raise ValueError("Invalid claims")
        if claims["expires_at"] < int(_now().timestamp()):
            raise ValueError("Expired selection")
        return claims
    except (ValueError, TypeError, KeyError, UnicodeDecodeError) as exc:
        raise HTTPException(
            409, "This case selection expired or is invalid. Find the case again."
        ) from exc


def resolve_matter_case(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    provider: CaseTrackingProvider | None = None,
) -> MatterCaseResolutionResponse:
    matter = _matter_or_none(session, context=context, matter_id=matter_id)
    assert matter is not None
    if not matter_is_operational(matter):
        raise HTTPException(status_code=409, detail="Disposed matters cannot resolve court cases.")
    identity = matter_identity(matter)
    gap = identity_gap(identity)
    if gap is not None:
        return MatterCaseResolutionResponse(
            status="insufficient_identifiers",
            reason=gap,
            case_number=identity.case_number,
            cnr_number=identity.cnr,
        )
    # Search input is server-owned. A case number is searched using its public
    # number/year; the provider must certify completeness before we pick one.
    # Never fabricate an unverified court code from court_name for exact live
    # eCourts resolution; an unsearchable Matter must stop before the provider.
    query = CaseTrackingSearchRequest(
        matter_id=matter_id,
        cnr_number=identity.cnr,
        case_number=None if identity.cnr else search_number(identity),
        court_name=identity.court_name,
    )
    frozen = (matter.lifecycle_version, matter.access_policy_version, identity)
    response = search_cases(
        session,
        context=context,
        payload=query,
        provider=provider,
        require_complete_results=not bool(identity.cnr),
    )
    session.expire_all()
    current = _matter_or_none(session, context=context, matter_id=matter_id)
    assert current is not None
    if (
        not matter_is_operational(current)
        or (
            current.lifecycle_version,
            current.access_policy_version,
            matter_identity(current),
        )
        != frozen
    ):
        raise HTTPException(
            status_code=409, detail="Matter identity or access changed during lookup."
        )
    if len(response.results) > MAX_MATCH_CANDIDATES:
        raise HTTPException(
            status_code=409, detail="Provider candidate list exceeded the match limit."
        )
    verified = [result for result in response.results if result.link_token]
    return MatterCaseResolutionResponse(
        provider=response.provider,
        status=(
            "no_match" if not verified else "matched" if len(verified) == 1 else "multiple_matches"
        ),
        results=[MatterCaseCandidateRecord(**result.model_dump()) for result in verified],
    )


def link_matter_case(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    payload: MatterCaseLinkRequest,
) -> CaseTrackingBookmarkRecord:
    claims = _read_matter_selection_token(payload.link_token)
    if (
        claims.get("company_id") != context.company.id
        or claims.get("membership_id") != context.membership.id
        or claims.get("matter_id") != matter_id
    ):
        raise HTTPException(409, "This case selection belongs to a different Matter or user.")
    matter = session.scalar(
        select(Matter)
        .where(Matter.id == matter_id, Matter.company_id == context.company.id)
        .with_for_update(of=Matter)
        .execution_options(populate_existing=True)
    )
    if matter is None:
        raise HTTPException(404, "Matter not found.")
    assert_access(session, context=context, matter=matter)
    require_operational_matter(session, matter=matter, operation="link case tracking")
    identity = matter_identity(matter)
    if (
        matter.lifecycle_version != claims.get("lifecycle_version")
        or matter.access_policy_version != claims.get("access_policy_version")
        or _hash_value(asdict(identity)) != claims.get("identity_hash")
    ):
        raise HTTPException(409, "Matter identity or access changed. Find the case again.")
    gap = identity_gap(identity)
    if gap is not None:
        raise HTTPException(409, IDENTITY_GAP_MESSAGES[gap])
    try:
        result = CaseTrackingSearchResultRecord.model_validate(claims["result"])
    except (KeyError, ValueError) as exc:
        raise HTTPException(409, "This case selection is invalid. Find the case again.") from exc
    # The signed selection binds the displayed result to the provider identity
    # that search judged; link repeats exactly that decision and no other.
    candidate = _identity_from_claims(claims.get("candidate"))
    if result.provider != "ecourtsindia" or not _matter_case_candidate_matches(identity, candidate):
        raise HTTPException(409, "The selected case no longer matches this Matter.")

    from caseops_api.services.production_safety import assert_case_tracking_supported

    assert_case_tracking_supported(
        session,
        provider=result.provider,
        court_code=result.court_code,
        court_name=result.court_name,
    )
    bookmark_payload = CaseTrackingBookmarkCreateRequest(
        provider=result.provider,
        cnr_number=result.cnr_number,
        case_number=result.case_number,
        court_code=result.court_code,
        court_name=result.court_name,
        case_title=result.case_title,
        party_names=result.party_names,
        current_status=result.current_status,
        current_stage=result.current_stage,
        next_hearing_on=result.next_hearing_on,
        matter_id=matter.id,
        name=matter.matter_code,
        notification_enabled=True,
    )
    mutation = _create_or_get_bookmark(
        session, context=context, payload=bookmark_payload, matter=matter
    )
    reconciled = _reconcile_legacy_matter_links(
        session,
        context=context,
        matter=matter,
        selected=mutation.bookmark,
        selected_case=mutation.tracked_case,
    )
    if mutation.created:
        record_from_context(
            session,
            context,
            action="case_tracking.matter_case_linked",
            target_type="tracked_case_bookmark",
            target_id=mutation.bookmark.id,
            matter_id=matter.id,
            metadata={
                "provider": result.provider,
                "tracked_case_id_sha256": _hash_value(mutation.tracked_case.id),
            },
        )
    if mutation.created or reconciled:
        session.commit()
        session.refresh(mutation.bookmark)
    return _bookmark_record(session, mutation.bookmark, context=context)


def _reconcile_legacy_matter_links(
    session: Session,
    *,
    context: SessionContext,
    matter: Matter,
    selected: TrackedCaseBookmark,
    selected_case: TrackedCase,
) -> bool:
    case_number = normalize_case_number(matter.case_number)
    if not case_number:
        return False
    max_links = 500
    legacy = list(
        session.scalars(
            select(TrackedCaseBookmark)
            .join(TrackedCase, TrackedCaseBookmark.tracked_case_id == TrackedCase.id)
            .options(selectinload(TrackedCaseBookmark.tracked_case))
            .where(
                TrackedCaseBookmark.company_id == context.company.id,
                TrackedCaseBookmark.matter_id == matter.id,
                TrackedCaseBookmark.is_archived.is_(False),
                TrackedCaseBookmark.id != selected.id,
                TrackedCase.provider == selected_case.provider,
                TrackedCase.cnr_number.is_(None),
                TrackedCase.court_code.is_(None),
                TrackedCase.normalized_case_number == case_number,
                TrackedCase.metadata_json["source"]
                .as_string()
                .in_(("matter_create_auto_link", "scheduled_existing_matter_backfill")),
            )
            .order_by(TrackedCaseBookmark.id)
            .limit(max_links + 1)
            .with_for_update(of=TrackedCaseBookmark)
        )
    )
    if len(legacy) > max_links:
        raise HTTPException(409, "Too many existing case links to reconcile safely.")
    if not legacy:
        return False
    canonical_member_rows = list(
        session.scalars(
            select(TrackedCaseBookmark.created_by_membership_id)
            .where(
                TrackedCaseBookmark.company_id == context.company.id,
                TrackedCaseBookmark.matter_id == matter.id,
                TrackedCaseBookmark.tracked_case_id == selected_case.id,
                TrackedCaseBookmark.is_archived.is_(False),
            )
            .limit(max_links + 1)
        )
    )
    if len(canonical_member_rows) > max_links:
        raise HTTPException(409, "Too many existing case links to reconcile safely.")
    canonical_members = set(canonical_member_rows)
    now = _now()
    moved = archived = 0
    for bookmark in legacy:
        if bookmark.created_by_membership_id in canonical_members:
            bookmark.is_archived = True
            bookmark.active_scope_key = None
            bookmark.archived_at = now
            archived += 1
        else:
            bookmark.tracked_case = selected_case
            bookmark.tracked_case_id = selected_case.id
            canonical_members.add(bookmark.created_by_membership_id)
            moved += 1
        session.add(bookmark)
    record_from_context(
        session,
        context,
        action="case_tracking.legacy_matter_link_reconciled",
        target_type="tracked_case_bookmark",
        target_id=selected.id,
        matter_id=matter.id,
        metadata={"moved_bookmark_count": moved, "archived_duplicate_count": archived},
    )
    return True


def _matter_or_none(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str | None,
) -> Matter | None:
    if matter_id is None:
        return None
    matter = session.scalar(
        select(Matter).where(
            Matter.id == matter_id,
            Matter.company_id == context.company.id,
        )
    )
    if matter is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Matter not found.")
    assert_access(session, context=context, matter=matter)
    return matter


def _tracked_case_record(
    session: Session, case: TrackedCase, *, matching_matter: Matter | None = None
) -> TrackedCaseRecord:
    enabled, _provider, configured, provider_reason = provider_status()
    cost_minor, currency = _manual_refresh_cost(session, case)
    freshness = case.provider_freshness_status or "never_succeeded"
    last_success = case.last_provider_successful_at or case.last_provider_checked_at
    if last_success is not None:
        aware = last_success if last_success.tzinfo else last_success.replace(tzinfo=UTC)
        freshness = "fresh" if (_now() - aware) <= timedelta(hours=24) else "stale"
    transient_failure = _is_transient_provider_failure(case)
    transient_recovery_due = _transient_recovery_due(case)
    effective_quarantine = case.quarantined_at is not None and not transient_failure
    if transient_failure:
        freshness = "stale" if last_success else "never_succeeded"
    if effective_quarantine:
        freshness = "quarantined"
    elif not enabled or not configured:
        freshness = "disabled"
    provider_health_red = (
        case.last_response_class in _RED_PROVIDER_RESPONSE_CLASSES and not transient_failure
    )
    # Automatic links identify the case from the Matter's recorded identifiers,
    # so readiness uses the same identity_gap decision as refresh and linking.
    if matching_matter is not None and automatic_matter_link(case):
        identity_problem = identity_gap(matter_identity(matching_matter))
    else:
        identity_problem = (
            None
            if reliable_identity(
                HearingIdentity(
                    cnr=case.cnr_number,
                    case_number=case.case_number,
                    court_code=case.court_code,
                    court_name=case.court_name,
                )
            )
            else "missing_identifiers"
        )
    current_cnr = (
        matching_matter.cnr_number
        if matching_matter is not None and automatic_matter_link(case)
        else case.cnr_number
    )
    provider_court_code_missing = (
        case.provider == "ecourtsindia" and not current_cnr and not (case.court_code or "").strip()
    )
    identity_ready = identity_problem is None and not provider_court_code_missing
    manual_allowed = bool(
        enabled
        and identity_ready
        and configured
        and not effective_quarantine
        and not provider_health_red
        and (not transient_failure or transient_recovery_due)
    )
    disabled_reason = None
    if effective_quarantine:
        disabled_reason = "Provider work is quarantined; an administrator must review it."
    elif case.last_response_class == "provider_pending" and not transient_recovery_due:
        disabled_reason = "The court refresh is queued. Automatic status recovery is scheduled."
    elif transient_failure and not transient_recovery_due:
        recovery_at = _aware_utc(case.next_provider_refresh_at)
        disabled_reason = (
            "The provider is temporarily unavailable. Automatic recovery is scheduled"
            + (f" for {recovery_at.isoformat()}." if recovery_at else ".")
        )
    elif provider_health_red:
        disabled_reason = (
            "Provider health is red after the latest failed operation; "
            "an administrator must review or replay it."
        )
    elif not enabled or not configured:
        disabled_reason = provider_reason or "Case tracking provider health is red."
    elif identity_problem is not None:
        disabled_reason = IDENTITY_GAP_MESSAGES[identity_problem]
    elif provider_court_code_missing:
        disabled_reason = "Add the provider court code or CNR before refreshing this case."

    has_searchable_details = bool(
        (case.case_title or "").strip()
        or (case.court_name or "").strip()
        or (case.case_number or "").strip()
        or (case.cnr_number or "").strip()
        or (case.court_code or "").strip()
        or bool(case.party_names_json)
    )
    can_search_with_available_details = bool(
        enabled
        and configured
        and not effective_quarantine
        and not provider_health_red
        and not manual_allowed
        and (identity_problem is not None or provider_court_code_missing)
        and has_searchable_details
    )
    safe_metadata = _tenant_safe_metadata(case.metadata_json or {})
    if can_search_with_available_details:
        safe_metadata["can_search_with_available_details"] = True
        if last_success is None and not case.last_error:
            safe_metadata["lookup_readiness"] = "ready_to_search"

    return TrackedCaseRecord(
        id=case.id,
        provider=case.provider,
        cnr_number=case.cnr_number,
        case_number=case.case_number,
        court_code=case.court_code,
        court_name=case.court_name,
        case_title=case.case_title,
        party_names=list(case.party_names_json or []),
        current_status=case.current_status,
        current_stage=case.current_stage,
        next_hearing_on=case.next_hearing_on,
        last_provider_checked_at=case.last_provider_checked_at,
        last_provider_attempted_at=case.last_provider_attempted_at,
        last_provider_successful_at=last_success,
        next_provider_refresh_at=case.next_provider_refresh_at,
        freshness_status=freshness,
        response_class=case.last_response_class,
        last_operation_id=case.last_operation_id,
        provider_health=(
            "quarantined"
            if effective_quarantine
            else "disabled"
            if not enabled or not configured
            else "unhealthy"
            if provider_health_red
            else "healthy"
            if freshness == "fresh"
            else "degraded"
        ),
        manual_refresh_allowed=manual_allowed,
        manual_refresh_disabled_reason=disabled_reason,
        can_search_with_available_details=can_search_with_available_details,
        refresh_cost_minor=cost_minor,
        refresh_currency=currency,
        last_error=case.last_error,
        metadata=safe_metadata,
    )


def _visible_bookmark_matter_codes(
    session: Session,
    *,
    context: SessionContext,
    matter_ids: set[str],
) -> dict[str, str]:
    """Matter codes for linked Matters the signed-in member may currently see.

    A bookmark keeps its Matter link after an ethical wall or team scope hides
    that Matter; its code is then withheld rather than leaked.
    """

    if not matter_ids:
        return {}
    rows = session.execute(
        select(Matter.id, Matter.matter_code).where(
            Matter.company_id == context.company.id,
            Matter.id.in_(sorted(matter_ids)),
            visible_matters_filter(session, context=context),
        )
    ).all()
    return {row.id: row.matter_code for row in rows}


def _bookmark_record(
    session: Session,
    bookmark: TrackedCaseBookmark,
    *,
    context: SessionContext,
    matter_codes: dict[str, str] | None = None,
) -> CaseTrackingBookmarkRecord:
    if matter_codes is None:
        matter_codes = _visible_bookmark_matter_codes(
            session,
            context=context,
            matter_ids={bookmark.matter_id} if bookmark.matter_id else set(),
        )
    # Auto-linked bookmarks carry the Matter code as their name; withhold it
    # with the code while a wall or team scope hides that Matter.
    linked_matter_hidden = bool(bookmark.matter_id) and bookmark.matter_id not in matter_codes
    update_count = session.scalar(
        select(func.count()).where(
            TrackedCaseUpdate.company_id == bookmark.company_id,
            TrackedCaseUpdate.tracked_case_id == bookmark.tracked_case_id,
        )
    )
    return CaseTrackingBookmarkRecord(
        id=bookmark.id,
        company_id=bookmark.company_id,
        tracked_case_id=bookmark.tracked_case_id,
        created_by_membership_id=bookmark.created_by_membership_id,
        matter_id=bookmark.matter_id,
        matter_code=matter_codes.get(bookmark.matter_id) if bookmark.matter_id else None,
        name=None if linked_matter_hidden else bookmark.name,
        notification_enabled=bookmark.notification_enabled,
        is_archived=bookmark.is_archived,
        created_at=bookmark.created_at,
        updated_at=bookmark.updated_at,
        archived_at=bookmark.archived_at,
        tracked_case=_tracked_case_record(
            session, bookmark.tracked_case, matching_matter=bookmark.matter
        ),
        update_count=int(update_count or 0),
    )


def _find_tracked_case(
    session: Session,
    *,
    company_id: str,
    provider: str,
    cnr_number: str | None,
    case_number: str | None,
    court_code: str | None,
    court_name: str | None = None,
) -> TrackedCase | None:
    statement = select(TrackedCase).where(
        TrackedCase.company_id == company_id,
        TrackedCase.provider == provider,
        TrackedCase.identity_key
        == _tracked_case_identity_key(
            cnr_number=cnr_number,
            case_number=case_number,
            court_code=court_code,
            court_name=court_name,
        ),
    )
    return session.scalar(statement)


def _create_or_get_bookmark(
    session: Session,
    *,
    context: SessionContext,
    payload: CaseTrackingBookmarkCreateRequest,
    matter: Matter | None,
) -> BookmarkMutationResult:
    if matter is not None:
        matter = require_operational_matter(
            session,
            matter=matter,
            operation="link case tracking",
        )
    normalized_cnr = normalize_cnr(payload.cnr_number)
    normalized_case = normalize_case_number(payload.case_number)
    normalized_court = _normalize_court_code(payload.court_code)
    identity_key = _tracked_case_identity_key(
        cnr_number=payload.cnr_number,
        case_number=payload.case_number,
        court_code=payload.court_code,
        court_name=payload.court_name,
    )
    tracked_case = _find_tracked_case(
        session,
        company_id=context.company.id,
        provider=payload.provider,
        cnr_number=payload.cnr_number,
        case_number=payload.case_number,
        court_code=payload.court_code,
        court_name=payload.court_name,
    )
    scope_key = _bookmark_scope_key(matter)
    if tracked_case is not None:
        existing = session.scalar(
            select(TrackedCaseBookmark).where(
                TrackedCaseBookmark.company_id == context.company.id,
                TrackedCaseBookmark.tracked_case_id == tracked_case.id,
                TrackedCaseBookmark.created_by_membership_id == context.membership.id,
                TrackedCaseBookmark.active_scope_key == scope_key,
            )
        )
        if existing is not None:
            return BookmarkMutationResult(
                bookmark=existing,
                tracked_case=tracked_case,
                created=False,
            )

    if tracked_case is None:
        from caseops_api.services.saas_billing import assert_tracked_case_limit

        assert_tracked_case_limit(session, context=context)
        tracked_case = TrackedCase(
            company_id=context.company.id,
            provider=payload.provider,
            identity_key=identity_key,
            cnr_number=normalized_cnr,
            normalized_cnr_number=normalized_cnr,
            case_number=payload.case_number,
            normalized_case_number=normalized_case,
            court_code=normalized_court,
            court_name=payload.court_name,
            case_title=payload.case_title,
            party_names_json=payload.party_names,
            current_status=payload.current_status,
            current_stage=payload.current_stage,
            next_hearing_on=payload.next_hearing_on,
            last_snapshot_hash=_hash_value(
                {
                    "status": payload.current_status,
                    "stage": payload.current_stage,
                    "next_hearing_on": payload.next_hearing_on,
                }
            ),
            metadata_json=payload.metadata,
        )
        session.add(tracked_case)
        session.flush()
    bookmark = TrackedCaseBookmark(
        company_id=context.company.id,
        tracked_case_id=tracked_case.id,
        created_by_membership_id=context.membership.id,
        matter_id=matter.id if matter else None,
        scope_key=scope_key,
        active_scope_key=scope_key,
        name=payload.name,
        notification_enabled=payload.notification_enabled,
    )
    session.add(bookmark)
    session.flush()
    return BookmarkMutationResult(bookmark=bookmark, tracked_case=tracked_case, created=True)


def _tenant_safe_metadata(metadata: dict[str, object]) -> dict[str, object]:
    safe: dict[str, object] = {}
    for key, value in metadata.items():
        lowered = key.lower()
        if any(blocked in lowered for blocked in _TENANT_METADATA_BLOCKLIST):
            continue
        safe_value = _tenant_safe_value(value)
        if safe_value is not _UNSAFE_METADATA_VALUE:
            safe[key] = safe_value
    return safe


_UNSAFE_METADATA_VALUE = object()


def _tenant_safe_value(value: object) -> object:
    if isinstance(value, (str, int, float, bool)) or value is None:
        return value
    if isinstance(value, list):
        cleaned = []
        for item in value[:20]:
            safe_item = _tenant_safe_value(item)
            if safe_item is not _UNSAFE_METADATA_VALUE:
                cleaned.append(safe_item)
        return cleaned
    if isinstance(value, dict):
        return _tenant_safe_metadata(value)
    return _UNSAFE_METADATA_VALUE


def _source_proxy_path(*, bookmark_id: str | None, update_id: str) -> str | None:
    if not bookmark_id:
        return None
    return f"/api/case-tracking/bookmarks/{bookmark_id}/updates/{update_id}/source"


def _safe_ai_summary(
    update: TrackedCaseUpdate,
    *,
    bookmark_id: str | None,
) -> dict[str, object] | None:
    if not update.ai_summary_json:
        return None
    summary = dict(update.ai_summary_json)
    if "source_reference" in summary:
        summary["source_reference"] = (
            _source_proxy_path(bookmark_id=bookmark_id, update_id=update.id)
            if update.source_url
            else None
        )
    return _tenant_safe_metadata(summary)


def create_bookmark(
    session: Session,
    *,
    context: SessionContext,
    payload: CaseTrackingBookmarkCreateRequest,
) -> CaseTrackingBookmarkRecord:
    from caseops_api.services.production_safety import assert_case_tracking_supported

    if payload.matter_id is not None:
        raise HTTPException(
            409,
            "Link a Matter through its verified case selection, not a bookmark request.",
        )
    assert_case_tracking_supported(
        session,
        provider=payload.provider,
        court_code=payload.court_code,
        court_name=payload.court_name,
    )
    matter = _matter_or_none(session, context=context, matter_id=payload.matter_id)
    mutation = _create_or_get_bookmark(
        session,
        context=context,
        payload=payload,
        matter=matter,
    )
    bookmark = mutation.bookmark
    tracked_case = mutation.tracked_case
    if not mutation.created:
        return _bookmark_record(session, bookmark, context=context)
    record_from_context(
        session,
        context,
        action="case_tracking.bookmark_created",
        target_type="tracked_case_bookmark",
        target_id=bookmark.id,
        matter_id=bookmark.matter_id,
        metadata={
            "tracked_case_id_sha256": _hash_value(tracked_case.id),
            "provider": tracked_case.provider,
            "has_cnr": bool(tracked_case.cnr_number),
            "has_case_number": bool(tracked_case.case_number),
            "notification_enabled": bookmark.notification_enabled,
        },
    )
    session.commit()
    session.refresh(bookmark)
    return _bookmark_record(session, bookmark, context=context)


def auto_link_matter_case_tracking(
    session: Session,
    *,
    context: SessionContext,
    matter: Matter,
) -> MatterCaseTrackingAutoLinkResult:
    if str(matter.status) in {"closed", "disposed"} or not matter.is_active:
        return MatterCaseTrackingAutoLinkResult(
            status="skipped",
            reason="matter_disposed",
        )
    enabled, provider, configured, reason = provider_status()
    if not enabled:
        return MatterCaseTrackingAutoLinkResult(
            status="skipped",
            reason="case_tracking_disabled",
        )
    if not configured or provider != "ecourtsindia":
        return MatterCaseTrackingAutoLinkResult(
            status="skipped",
            reason=reason or "case_tracking_provider_unconfigured",
        )

    normalized_cnr = normalize_cnr(matter.cnr_number)
    cnr_number = matter.cnr_number if normalized_cnr and len(normalized_cnr) >= 8 else None
    case_number = matter.case_number or matter.filing_number
    # Linking establishes identity: the same decision as manual search and link.
    gap = identity_gap(matter_identity(matter))
    if gap is not None:
        return MatterCaseTrackingAutoLinkResult(
            status="skipped",
            reason=IDENTITY_GAP_MESSAGES[gap],
        )

    party_names = [
        value for value in [matter.client_name, matter.opposing_party] if value and value.strip()
    ]
    payload = CaseTrackingBookmarkCreateRequest(
        provider=provider,
        cnr_number=cnr_number,
        case_number=case_number,
        court_name=matter.court_name,
        case_title=matter.title,
        party_names=party_names,
        next_hearing_on=matter.next_hearing_on,
        matter_id=matter.id,
        name=matter.matter_code,
        notification_enabled=True,
        metadata={
            "source": "matter_create_auto_link",
            "matter_code": matter.matter_code,
        },
    )
    try:
        from caseops_api.services.production_safety import assert_case_tracking_supported

        assert_case_tracking_supported(
            session,
            provider=payload.provider,
            court_code=payload.court_code,
            court_name=payload.court_name,
        )
        mutation = _create_or_get_bookmark(
            session,
            context=context,
            payload=payload,
            matter=matter,
        )
    except HTTPException as exc:
        return MatterCaseTrackingAutoLinkResult(
            status="blocked",
            reason=str(exc.detail),
        )

    if mutation.created:
        record_from_context(
            session,
            context,
            action="case_tracking.bookmark_created",
            target_type="tracked_case_bookmark",
            target_id=mutation.bookmark.id,
            matter_id=mutation.bookmark.matter_id,
            metadata={
                "tracked_case_id_sha256": _hash_value(mutation.tracked_case.id),
                "provider": mutation.tracked_case.provider,
                "has_cnr": bool(mutation.tracked_case.cnr_number),
                "has_case_number": bool(mutation.tracked_case.case_number),
                "notification_enabled": mutation.bookmark.notification_enabled,
                "origin": "matter_create_auto_link",
            },
        )
    return MatterCaseTrackingAutoLinkResult(
        status="linked" if mutation.created else "already_linked",
        bookmark_id=mutation.bookmark.id,
        tracked_case_id=mutation.tracked_case.id,
    )


def _get_bookmark(
    session: Session,
    *,
    context: SessionContext,
    bookmark_id: str,
) -> TrackedCaseBookmark:
    bookmark = session.scalar(
        select(TrackedCaseBookmark)
        .options(joinedload(TrackedCaseBookmark.tracked_case))
        .where(
            TrackedCaseBookmark.id == bookmark_id,
            TrackedCaseBookmark.company_id == context.company.id,
            TrackedCaseBookmark.created_by_membership_id == context.membership.id,
        )
    )
    if bookmark is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Case tracking bookmark not found.",
        )
    if bookmark.matter_id:
        _matter_or_none(session, context=context, matter_id=bookmark.matter_id)
    return bookmark


BOOKMARK_SEARCH_MAX_LENGTH = 120
BOOKMARK_PAGE_MAX_SIZE = 100


def _bookmark_search_clause(session: Session, *, context: SessionContext, needle: str) -> Any:
    """One search box over every field a lawyer recognises a bookmark by.

    Matter code (only for Matters the member can see), CNR in any spelling,
    case number, case title, bookmark name and party names. It runs in SQL
    over every active bookmark, so a match on a page the browser never loaded
    is still found.
    """

    def visible_linked_matter(*conditions: Any) -> Any:
        return exists(
            select(Matter.id).where(
                Matter.id == TrackedCaseBookmark.matter_id,
                Matter.company_id == context.company.id,
                visible_matters_filter(session, context=context),
                *conditions,
            )
        )

    clauses: list[Any] = [
        TrackedCase.case_title.icontains(needle, autoescape=True),
        TrackedCase.case_number.icontains(needle, autoescape=True),
        TrackedCase.cnr_number.icontains(needle, autoescape=True),
        # Auto-linked bookmarks are named after the Matter code; a hidden
        # Matter's bookmark name is withheld, so it must not match either.
        and_(
            TrackedCaseBookmark.name.icontains(needle, autoescape=True),
            or_(TrackedCaseBookmark.matter_id.is_(None), visible_linked_matter()),
        ),
        visible_linked_matter(Matter.matter_code.icontains(needle, autoescape=True)),
    ]
    cnr_key = normalize_cnr(needle)
    if cnr_key and cnr_key != needle:
        clauses.append(TrackedCase.normalized_cnr_number.icontains(cnr_key, autoescape=True))
    # Party names are matched in their stored JSON text, so a needle carrying
    # JSON punctuation would match the array syntax of every row.
    if not set(needle) & set('"[],\\'):
        party_text = cast(TrackedCase.party_names_json, String)
        clauses.append(party_text.icontains(needle, autoescape=True))
        # JSON storage escapes non-ASCII names; match that spelling as well.
        escaped = json.dumps(needle)[1:-1]
        if escaped != needle:
            clauses.append(party_text.icontains(escaped, autoescape=True))
    return or_(*clauses)


def list_bookmarks(
    session: Session,
    *,
    context: SessionContext,
    q: str | None = None,
    limit: int | None = None,
    cursor: str | None = None,
    include_total: bool = False,
) -> CaseTrackingBookmarkListResponse:
    """Active bookmarks for the signed-in member.

    Without ``limit`` or ``cursor`` the response is the complete (optionally
    searched) list, as earlier clients expect. With either, it is one keyset
    page ordered newest-updated first; ``next_cursor`` continues it and
    ``include_total`` adds the server count of every match.
    """

    needle = (q or "").strip()
    if len(needle) > BOOKMARK_SEARCH_MAX_LENGTH:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"Bookmark search is limited to {BOOKMARK_SEARCH_MAX_LENGTH} characters.",
        )
    paged = limit is not None or cursor is not None
    decoded = decode_cursor(cursor) if cursor else None
    if cursor and decoded is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="The bookmark page cursor is invalid. Reload the bookmark list.",
        )
    scope: list[Any] = [
        TrackedCaseBookmark.company_id == context.company.id,
        TrackedCaseBookmark.created_by_membership_id == context.membership.id,
        TrackedCaseBookmark.is_archived.is_(False),
        TrackedCase.company_id == context.company.id,
    ]
    if needle:
        scope.append(_bookmark_search_clause(session, context=context, needle=needle))
    total_count = (
        int(
            session.scalar(
                select(func.count(TrackedCaseBookmark.id))
                .join(TrackedCase, TrackedCase.id == TrackedCaseBookmark.tracked_case_id)
                .where(*scope)
            )
            or 0
        )
        if include_total
        else None
    )
    statement = (
        select(TrackedCaseBookmark)
        .join(TrackedCase, TrackedCase.id == TrackedCaseBookmark.tracked_case_id)
        .options(
            contains_eager(TrackedCaseBookmark.tracked_case),
            joinedload(TrackedCaseBookmark.matter),
        )
        .where(*scope)
        .order_by(TrackedCaseBookmark.updated_at.desc(), TrackedCaseBookmark.id.desc())
    )
    if decoded is not None:
        statement = statement.where(
            or_(
                TrackedCaseBookmark.updated_at < decoded.updated_at,
                and_(
                    TrackedCaseBookmark.updated_at == decoded.updated_at,
                    TrackedCaseBookmark.id < decoded.id,
                ),
            )
        )
    next_cursor: str | None = None
    if paged:
        page_size = min(limit or DEFAULT_PAGE_SIZE, BOOKMARK_PAGE_MAX_SIZE)
        rows = list(session.scalars(statement.limit(page_size + 1)).unique())
        if len(rows) > page_size:
            rows = rows[:page_size]
            next_cursor = encode_cursor(rows[-1].updated_at, rows[-1].id)
    else:
        rows = list(session.scalars(statement).unique())
    matter_codes = _visible_bookmark_matter_codes(
        session,
        context=context,
        matter_ids={row.matter_id for row in rows if row.matter_id},
    )
    return CaseTrackingBookmarkListResponse(
        bookmarks=[
            _bookmark_record(session, row, context=context, matter_codes=matter_codes)
            for row in rows
        ],
        next_cursor=next_cursor,
        total_count=total_count,
    )


def update_bookmark(
    session: Session,
    *,
    context: SessionContext,
    bookmark_id: str,
    payload: CaseTrackingBookmarkUpdateRequest,
) -> CaseTrackingBookmarkRecord:
    bookmark = _get_bookmark(session, context=context, bookmark_id=bookmark_id)
    fields = payload.model_fields_set
    if "name" in fields:
        bookmark.name = payload.name
    if "notification_enabled" in fields and payload.notification_enabled is not None:
        bookmark.notification_enabled = payload.notification_enabled
    if "is_archived" in fields and payload.is_archived is not None:
        if payload.is_archived:
            bookmark.is_archived = True
            bookmark.active_scope_key = None
            bookmark.archived_at = _now()
        else:
            existing = session.scalar(
                select(TrackedCaseBookmark).where(
                    TrackedCaseBookmark.company_id == context.company.id,
                    TrackedCaseBookmark.tracked_case_id == bookmark.tracked_case_id,
                    TrackedCaseBookmark.created_by_membership_id
                    == bookmark.created_by_membership_id,
                    TrackedCaseBookmark.active_scope_key == bookmark.scope_key,
                    TrackedCaseBookmark.id != bookmark.id,
                )
            )
            if existing is not None:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="An active bookmark already exists for this case scope.",
                )
            bookmark.is_archived = False
            bookmark.active_scope_key = bookmark.scope_key
            bookmark.archived_at = None
    session.add(bookmark)
    record_from_context(
        session,
        context,
        action="case_tracking.bookmark_updated",
        target_type="tracked_case_bookmark",
        target_id=bookmark.id,
        matter_id=bookmark.matter_id,
        metadata={
            "updated_field_count": len(fields),
            "is_archived": bookmark.is_archived,
            "notification_enabled": bookmark.notification_enabled,
        },
    )
    session.commit()
    return _bookmark_record(session, bookmark, context=context)


def _summary_for_update(
    session: Session,
    *,
    tracked_case: TrackedCase,
    update_type: str,
    event: ProviderCaseEvent | None,
    title: str,
    provider: LLMProvider | None = None,
) -> tuple[str | None, dict[str, object] | None, str | None]:
    # Snapshot application owns lifecycle locks. Only a terms-authorized
    # provider fallback belongs here; generation is an outbox consumer effect.
    source_text = event.text if event else None
    provider_summary_terms_permitted = bool(
        event and event.provider_summary and event.metadata.get("summary_terms_permitted") is True
    )
    provider_summary = (
        event.provider_summary if event and provider_summary_terms_permitted else None
    )
    source_url = event.source_url if event else None
    fallback = {
        "concise_summary": provider_summary
        or f"Source-backed case update detected for {tracked_case.case_title}: {title}.",
        "procedural_impact": "Review the provider source before relying on this update.",
        "next_hearing_or_action_signals": [],
        "risks_or_unknowns": ["Provider data may be incomplete or delayed."],
        "source_reference": source_url,
        "confidence": "medium" if provider_summary or source_text else "low",
        "summary_source": "provider" if provider_summary else "caseops",
        "review_framing": "Source-backed case update summary for lawyer review.",
    }
    return str(fallback["concise_summary"]), fallback, None


def _update_record(
    update: TrackedCaseUpdate,
    *,
    bookmark_id: str | None = None,
) -> CaseTrackingUpdateRecord:
    return CaseTrackingUpdateRecord(
        id=update.id,
        company_id=update.company_id,
        tracked_case_id=update.tracked_case_id,
        update_type=update.update_type,  # type: ignore[arg-type]
        source_record_key=update.source_record_key,
        title=update.title,
        summary=update.summary,
        ai_summary=_safe_ai_summary(update, bookmark_id=bookmark_id),
        source_url=_source_proxy_path(bookmark_id=bookmark_id, update_id=update.id)
        if update.source_url
        else None,
        order_date=update.order_date,
        hearing_date=update.hearing_date,
        provider_metadata=_tenant_safe_metadata(update.provider_metadata_json or {}),
        created_at=update.created_at,
    )


def _notification_event_type(update_type: str) -> str:
    return {
        "new_order": "case_tracking.new_order",
        "new_judgment": "case_tracking.new_judgment",
        "hearing_update": "case_tracking.hearing_updated",
        "status_change": "case_tracking.status_changed",
        "case_metadata_change": "case_tracking.status_changed",
    }.get(update_type, "case_tracking.status_changed")


def _notification_title(update: TrackedCaseUpdate, tracked_case: TrackedCase) -> str:
    if update.update_type == "new_order":
        return f"New order detected for {tracked_case.case_title}"[:255]
    if update.update_type == "new_judgment":
        return f"New judgment detected for {tracked_case.case_title}"[:255]
    if update.update_type == "hearing_update":
        return f"Next hearing changed for {tracked_case.case_title}"[:255]
    return f"Case status updated for {tracked_case.case_title}"[:255]


def _notification_body(update: TrackedCaseUpdate, tracked_case: TrackedCase) -> str:
    parts = [
        update.summary or update.title,
        tracked_case.court_name,
        "Open the source from the CaseOps case-tracking update. In-app only.",
    ]
    text = " ".join(part for part in parts if part)
    return text[: _MAX_BODY_LENGTH - 3].rstrip() + "..." if len(text) > _MAX_BODY_LENGTH else text


def _notify_bookmark_users(
    session: Session,
    *,
    context: SessionContext,
    tracked_case: TrackedCase,
    update: TrackedCaseUpdate,
) -> int:
    bookmarks = list(
        session.scalars(
            select(TrackedCaseBookmark)
            .options(
                joinedload(TrackedCaseBookmark.created_by_membership),
                joinedload(TrackedCaseBookmark.matter),
            )
            .where(
                TrackedCaseBookmark.company_id == tracked_case.company_id,
                TrackedCaseBookmark.tracked_case_id == tracked_case.id,
                TrackedCaseBookmark.is_archived.is_(False),
                TrackedCaseBookmark.notification_enabled.is_(True),
            )
        )
    )
    from caseops_api.services.alert_dispatcher import emit_workspace_alert
    from caseops_api.services.notification_links import resolve_notification_action_path

    event_type = _notification_event_type(update.update_type)
    is_critical_court_event = event_type in {
        "case_tracking.new_order",
        "case_tracking.new_judgment",
        "case_tracking.hearing_updated",
    }
    count = 0
    for bookmark in bookmarks:
        if bookmark.matter is not None and (
            str(bookmark.matter.status) in {"closed", "disposed"} or not bookmark.matter.is_active
        ):
            continue
        if bookmark.created_by_membership is None:
            continue
        action_path = resolve_notification_action_path(
            source_type="tracked_case_update",
            event_type=event_type,
            matter_id=bookmark.matter_id,
            source_id=update.id,
        )
        intents = emit_workspace_alert(
            session,
            context=context,
            recipient_memberships=[bookmark.created_by_membership],
            tier="super_critical" if is_critical_court_event else "in_app_only",
            event_type=event_type,
            source_type="tracked_case_update",
            source_id=update.id,
            matter=bookmark.matter,
            title=_notification_title(update, tracked_case),
            body=_notification_body(update, tracked_case),
            action_path=action_path,
            category="court_updates",
            deliver_in_app_immediately=True,
        )
        for intent in intents:
            count += 1
            record_from_context(
                session,
                context,
                action="case_tracking.notification_enqueued",
                target_type="notification_delivery_intent",
                target_id=intent.id,
                matter_id=bookmark.matter_id,
                metadata={
                    "tracked_case_id_sha256": _hash_value(tracked_case.id),
                    "tracked_case_update_id_sha256": _hash_value(update.id),
                    "recipient_membership_id_sha256": _hash_value(
                        bookmark.created_by_membership_id
                    ),
                    "event_type": event_type,
                },
            )
    return count


def _create_update(
    session: Session,
    *,
    context: SessionContext,
    tracked_case: TrackedCase,
    update_type: str,
    source_record_key: str,
    title: str,
    current_hash: str,
    previous_hash: str | None = None,
    event: ProviderCaseEvent | None = None,
    order_date=None,
    hearing_date=None,
    provider: LLMProvider | None = None,
) -> TrackedCaseUpdate | None:
    from caseops_api.services.case_tracking_summary import enqueue_update_summary

    existing = session.scalar(
        select(TrackedCaseUpdate).where(
            TrackedCaseUpdate.tracked_case_id == tracked_case.id,
            TrackedCaseUpdate.source_record_key == source_record_key,
            TrackedCaseUpdate.update_type == update_type,
        )
    )
    if existing is not None:
        if (
            event
            and event.text
            and (
                existing.source_text is None
                or (existing.source_text_truncated and not event.text_truncated)
            )
        ):
            existing.source_text = event.text
            existing.source_text_sha256 = hashlib.sha256(event.text.encode("utf-8")).hexdigest()
            existing.source_text_truncated = event.text_truncated
            if not existing.source_url and event.source_url:
                existing.source_url = event.source_url
            record_from_context(
                session,
                context,
                action="case_tracking.source_text_backfilled",
                target_type="tracked_case_update",
                target_id=existing.id,
                metadata={
                    "tracked_case_id_sha256": _hash_value(tracked_case.id),
                    "source_record_key_sha256": _hash_value(source_record_key),
                    "source_text_sha256": existing.source_text_sha256,
                    "source_text_truncated": existing.source_text_truncated,
                },
            )
            session.add(existing)
            # A complete backfill is a new immutable source request. Any older
            # in-flight result is fenced by its pinned source hash.
            existing.model_run_id = None
            existing.summary, existing.ai_summary_json, _ = _summary_for_update(
                session,
                tracked_case=tracked_case,
                update_type=update_type,
                event=event,
                title=existing.title,
            )
        if existing.source_text and existing.model_run_id is None:
            enqueue_update_summary(
                session,
                context=context,
                tracked_case=tracked_case,
                update=existing,
            )
        return None
    summary, ai_summary, model_run_id = _summary_for_update(
        session,
        tracked_case=tracked_case,
        update_type=update_type,
        event=event,
        title=title,
        provider=provider,
    )
    update = TrackedCaseUpdate(
        company_id=tracked_case.company_id,
        tracked_case_id=tracked_case.id,
        update_type=update_type,
        source_record_key=source_record_key,
        title=title,
        summary=summary,
        ai_summary_json=ai_summary,
        source_url=event.source_url if event else None,
        source_text=event.text if event else None,
        source_text_sha256=(
            hashlib.sha256(event.text.encode("utf-8")).hexdigest() if event and event.text else None
        ),
        source_text_truncated=event.text_truncated if event else False,
        order_date=order_date,
        hearing_date=hearing_date,
        previous_hash=previous_hash,
        current_hash=current_hash,
        provider_metadata_json=event.metadata if event else {},
        model_run_id=model_run_id,
    )
    session.add(update)
    session.flush()
    enqueue_update_summary(session, context=context, tracked_case=tracked_case, update=update)
    record_from_context(
        session,
        context,
        action="case_tracking.update_detected",
        target_type="tracked_case_update",
        target_id=update.id,
        metadata={
            "tracked_case_id_sha256": _hash_value(tracked_case.id),
            "update_type": update_type,
            "source_record_key_sha256": _hash_value(source_record_key),
        },
    )
    _notify_bookmark_users(session, context=context, tracked_case=tracked_case, update=update)
    return update


def _snapshot_indicates_closed_or_disposed(snapshot: ProviderCaseSnapshot) -> bool:
    tokens = f"{snapshot.current_status or ''} {snapshot.current_stage or ''}".casefold()
    return any(
        marker in tokens for marker in ("disposed", "closed", "dismissed", "decided", "withdrawn")
    )


def apply_snapshot(
    session: Session,
    *,
    context: SessionContext,
    tracked_case: TrackedCase,
    snapshot: ProviderCaseSnapshot,
    provider: LLMProvider | None = None,
    system_poll: bool = False,
) -> list[TrackedCaseUpdate]:
    hearing_resolution = snapshot.metadata.get("next_hearing_resolution")
    if isinstance(hearing_resolution, dict):
        hearing_resolution_state = str(hearing_resolution.get("state") or "unavailable")
    elif snapshot.next_hearing_on is not None:
        hearing_resolution_state = "verified_upcoming"
    else:
        hearing_resolution_state = "unavailable"
    today = company_today(context.company)
    snapshot_is_disposed = _snapshot_indicates_closed_or_disposed(snapshot)
    has_future_tracked_date = (
        tracked_case.next_hearing_on is not None and tracked_case.next_hearing_on >= today
    )
    if hearing_resolution_state == "verified_upcoming":
        effective_next_hearing = snapshot.next_hearing_on
    elif hearing_resolution_state == "confirmed_absent":
        # BUG-077: retain an existing valid future next_hearing_on on active
        # non-disposed bookmarked cases when a daily refresh reports no new date;
        # clear only if the case is disposed/closed or the existing date passed.
        effective_next_hearing = (
            None
            if snapshot_is_disposed or not has_future_tracked_date
            else tracked_case.next_hearing_on
        )
    else:
        effective_next_hearing = tracked_case.next_hearing_on
    active_bookmarks = [bookmark for bookmark in tracked_case.bookmarks if not bookmark.is_archived]
    linked_matter_ids = [bookmark.matter_id for bookmark in active_bookmarks if bookmark.matter_id]
    has_unlinked_bookmark = any(bookmark.matter_id is None for bookmark in active_bookmarks)
    locked_linked_matters: list[Matter] = []
    if linked_matter_ids:
        matter_filters = [
            Matter.company_id == context.company.id,
            Matter.id.in_(sorted(set(linked_matter_ids))),
        ]
        # Interactive refreshes remain fenced by the requesting user's visible
        # matters; unattended company-wide scheduled polls must update every
        # operational linked Matter in the tenant regardless of ethical-wall
        # exclusion on one representative membership (BUG-11).
        if not system_poll:
            matter_filters.append(visible_matters_filter(session, context=context))
        locked_linked_matters = list(
            session.scalars(
                select(Matter)
                .where(*matter_filters)
                .order_by(Matter.id)
                .with_for_update(of=Matter)
                .execution_options(populate_existing=True)
            )
        )
    operational_linked_matters = [
        matter for matter in locked_linked_matters if matter_is_operational(matter)
    ]
    # Convergence may add canonical bookmarks after the transport-scope check.
    # Their current source identifiers must also agree before any date is written.
    for matter in operational_linked_matters:
        identity = matter_identity(matter)
        if reliable_identity(identity) and not identity_matches(
            identity, _snapshot_matching_identity(snapshot)
        ):
            raise CaseTrackingProviderError(
                "A linked Matter no longer identifies this provider case.",
                response_class="match_validation_failed",
            )
    if linked_matter_ids and not has_unlinked_bookmark:
        if not operational_linked_matters:
            record_from_context(
                session,
                context,
                action="case_tracking.snapshot_ignored",
                target_type="tracked_case",
                target_id=tracked_case.id,
                result="denied",
                metadata={"reason": "all_linked_matters_disposed"},
            )
            return []

    created: list[TrackedCaseUpdate] = []
    for event in snapshot.orders:
        update = _create_update(
            session,
            context=context,
            tracked_case=tracked_case,
            update_type="new_order",
            source_record_key=event.source_record_key,
            title=event.title,
            current_hash=_event_hash(event),
            event=event,
            order_date=event.event_date,
            provider=provider,
        )
        if update:
            created.append(update)
    for event in snapshot.judgments:
        update = _create_update(
            session,
            context=context,
            tracked_case=tracked_case,
            update_type="new_judgment",
            source_record_key=event.source_record_key,
            title=event.title,
            current_hash=_event_hash(event),
            event=event,
            order_date=event.event_date,
            provider=provider,
        )
        if update:
            created.append(update)
    previous_status_hash = _hash_value(
        {
            "status": tracked_case.current_status,
            "stage": tracked_case.current_stage,
        }
    )
    current_status_hash = _hash_value(
        {
            "status": snapshot.current_status,
            "stage": snapshot.current_stage,
        }
    )
    if tracked_case.last_provider_checked_at and previous_status_hash != current_status_hash:
        update = _create_update(
            session,
            context=context,
            tracked_case=tracked_case,
            update_type="status_change",
            source_record_key=f"status:{current_status_hash}",
            title=f"Case status changed to {snapshot.current_status or snapshot.current_stage}",
            current_hash=current_status_hash,
            previous_hash=previous_status_hash,
            event=None,
        )
        if update:
            created.append(update)
    if (
        tracked_case.last_provider_checked_at
        and hearing_resolution_state != "unavailable"
        and tracked_case.next_hearing_on != effective_next_hearing
    ):
        hearing_hash = _hash_value({"next_hearing_on": effective_next_hearing})
        update = _create_update(
            session,
            context=context,
            tracked_case=tracked_case,
            update_type="hearing_update",
            source_record_key=f"hearing:{hearing_hash}",
            title=f"Next hearing changed to {effective_next_hearing or 'no upcoming date'}",
            current_hash=hearing_hash,
            previous_hash=_hash_value({"next_hearing_on": tracked_case.next_hearing_on}),
            event=None,
            hearing_date=effective_next_hearing,
        )
        if update:
            created.append(update)
    tracked_case.cnr_number = normalize_cnr(snapshot.cnr_number) or tracked_case.cnr_number
    tracked_case.normalized_cnr_number = normalize_cnr(tracked_case.cnr_number)
    tracked_case.case_number = snapshot.case_number or tracked_case.case_number
    tracked_case.normalized_case_number = normalize_case_number(tracked_case.case_number)
    tracked_case.court_code = _normalize_court_code(snapshot.court_code) or tracked_case.court_code
    tracked_case.identity_key = _tracked_case_identity_key(
        cnr_number=tracked_case.cnr_number,
        case_number=tracked_case.case_number,
        court_code=tracked_case.court_code,
        court_name=snapshot.court_name or tracked_case.court_name,
    )
    tracked_case.court_name = snapshot.court_name or tracked_case.court_name
    tracked_case.case_title = snapshot.case_title or tracked_case.case_title
    tracked_case.party_names_json = snapshot.party_names or tracked_case.party_names_json
    tracked_case.current_status = snapshot.current_status
    tracked_case.current_stage = snapshot.current_stage
    tracked_case.next_hearing_on = effective_next_hearing
    tracked_case.last_snapshot_hash = _snapshot_hash(snapshot)
    tracked_case.last_provider_checked_at = _now()
    tracked_case.last_error = None
    tracked_case.metadata_json = {
        **(tracked_case.metadata_json or {}),
        **snapshot.metadata,
        "source_url": snapshot.source_url,
    }
    session.add(tracked_case)
    if operational_linked_matters:
        future_hearing_events = [
            ev for ev in snapshot.hearings if ev.event_date is not None and ev.event_date >= today
        ]
        # Emit TrackedCaseUpdate rows for any additional future hearings beyond
        # the primary next_hearing_on so Active Alerts surfaces every new date.
        if tracked_case.last_provider_checked_at:
            for ev in future_hearing_events:
                if ev.event_date == effective_next_hearing:
                    continue
                ev_key = f"hearing_event:{ev.source_record_key or ev.event_date.isoformat()}"
                ev_update = _create_update(
                    session,
                    context=context,
                    tracked_case=tracked_case,
                    update_type="hearing_update",
                    source_record_key=ev_key,
                    title=(
                        ev.title or f"New future hearing scheduled on {ev.event_date.isoformat()}"
                    ),
                    current_hash=_event_hash(ev),
                    event=ev,
                    hearing_date=ev.event_date,
                )
                if ev_update:
                    created.append(ev_update)
        snap_meta = snapshot.metadata if isinstance(snapshot.metadata, dict) else {}
        snapshot_court_no = (
            str(snap_meta.get("court_number") or snap_meta.get("court_forum_number") or "")
            .strip()[:120]
            or None
        )
        snapshot_item_no = str(snap_meta.get("item_number") or "").strip()[:80] or None
        snapshot_judge = (
            str(snap_meta.get("judge_name") or snap_meta.get("bench_name") or "").strip()[:255]
            or None
        )
        snapshot_filing_no = str(snap_meta.get("filing_number") or "").strip()[:120] or None
        snapshot_filing_date = _parse_iso_date_optional(snap_meta.get("filing_date"))
        snapshot_client_name, snapshot_opposing_party = _split_parties(
            snapshot.party_names, snapshot.case_title
        )
        snapshot_cnr = normalize_cnr(snapshot.cnr_number)
        snapshot_case_no = (snapshot.case_number or "").strip()[:120] or None
        snapshot_court_name = (snapshot.court_name or "").strip()[:255] or None
        for matter in operational_linked_matters:
            if snapshot_court_no and not matter.court_forum_number:
                matter.court_forum_number = snapshot_court_no
            if snapshot_item_no:
                matter.item_number = snapshot_item_no
            if snapshot_judge and not (matter.judge_name or "").strip():
                matter.judge_name = snapshot_judge
            if snapshot_filing_date and matter.filing_date is None:
                matter.filing_date = snapshot_filing_date
            if snapshot_filing_no and not (matter.filing_number or "").strip():
                matter.filing_number = snapshot_filing_no
            if snapshot_opposing_party and not (matter.opposing_party or "").strip():
                matter.opposing_party = snapshot_opposing_party[:255]
            if snapshot_client_name and not (matter.client_name or "").strip():
                matter.client_name = snapshot_client_name[:255]
            if snapshot_cnr and not (matter.cnr_number or "").strip():
                matter.cnr_number = snapshot_cnr
            if snapshot_case_no and not (matter.case_number or "").strip():
                matter.case_number = snapshot_case_no
            if snapshot_court_name and not (matter.court_name or "").strip():
                matter.court_name = snapshot_court_name
            if hearing_resolution_state == "verified_upcoming" and snapshot.next_hearing_on:
                apply_next_hearing_update(
                    session,
                    matter=matter,
                    new_date=snapshot.next_hearing_on,
                    source="case_tracking",
                    actor_membership_id=context.membership.id,
                    context=context,
                    source_ref_type="tracked_case",
                    source_ref_id=tracked_case.id,
                    reason="tracked_case_snapshot",
                    confidence_label="high",
                    authoritative_automatic=True,
                )
                # Populate eCourts court_number, item_number & judge_name on synced hearing row.
                if snapshot_court_no or snapshot_item_no or snapshot_judge:
                    primary_row = session.scalar(
                        select(MatterHearing)
                        .where(
                            MatterHearing.company_id == matter.company_id,
                            MatterHearing.matter_id == matter.id,
                            MatterHearing.hearing_on == snapshot.next_hearing_on,
                            MatterHearing.status == MatterHearingStatus.SCHEDULED,
                        )
                        .order_by(MatterHearing.created_at.desc())
                        .limit(1)
                    )
                    if primary_row is not None:
                        if snapshot_court_no and not primary_row.court_number:
                            primary_row.court_number = snapshot_court_no
                        if snapshot_item_no:
                            primary_row.item_number = snapshot_item_no
                        if snapshot_judge and not primary_row.judge_name:
                            primary_row.judge_name = snapshot_judge
                        session.add(primary_row)
                # Sync any additional future hearing dates in snapshot.hearings
                # without duplicating existing rows on the same date.
                seen_dates = {snapshot.next_hearing_on}
                for ev in future_hearing_events:
                    if ev.event_date is None or ev.event_date in seen_dates:
                        continue
                    seen_dates.add(ev.event_date)
                    existing_row = session.scalar(
                        select(MatterHearing)
                        .where(
                            MatterHearing.company_id == matter.company_id,
                            MatterHearing.matter_id == matter.id,
                            MatterHearing.hearing_on == ev.event_date,
                            MatterHearing.status == MatterHearingStatus.SCHEDULED,
                        )
                        .limit(1)
                    )
                    ev_meta = ev.metadata if isinstance(ev.metadata, dict) else {}
                    ev_court_no = (
                        str(ev_meta.get("court_number") or snapshot_court_no or "").strip()[:120]
                        or None
                    )
                    ev_item_no = (
                        str(ev_meta.get("item_number") or snapshot_item_no or "").strip()[:80]
                        or None
                    )
                    if existing_row is None:
                        ev_ref_id = (
                            ev.source_record_key or f"{tracked_case.id}:{ev.event_date.isoformat()}"
                        )[:120]
                        ev_forum = (matter.court_name or tracked_case.court_name or "Court")[:255]
                        session.add(
                            MatterHearing(
                                company_id=matter.company_id,
                                matter_id=matter.id,
                                hearing_on=ev.event_date,
                                time_status="time_not_published",
                                timezone="Asia/Kolkata",
                                source="case_tracking",
                                source_ref_type="tracked_case_hearing",
                                source_ref_id=ev_ref_id,
                                forum_name=ev_forum,
                                court_number=ev_court_no,
                                item_number=ev_item_no,
                                judge_name=matter.judge_name,
                                purpose=(ev.title or "Next hearing")[:255],
                                status=MatterHearingStatus.SCHEDULED,
                            )
                        )
                    else:
                        if ev_court_no and not existing_row.court_number:
                            existing_row.court_number = ev_court_no
                        if ev_item_no and not existing_row.item_number:
                            existing_row.item_number = ev_item_no
                        session.add(existing_row)
            elif hearing_resolution_state == "confirmed_absent":
                clear_next_hearing(
                    session,
                    matter=matter,
                    source="case_tracking",
                    actor_membership_id=context.membership.id,
                    context=context,
                    source_ref_type="tracked_case",
                    source_ref_id=tracked_case.id,
                    reason="provider_confirmed_no_upcoming_hearing",
                    respect_manual_lock=True,
                )

    sync_matter_status_from_ecourts_snapshot(
        session,
        context=context,
        tracked_case=tracked_case,
        snapshot=snapshot,
        linked_matters=operational_linked_matters,
    )
    try:
        from caseops_api.services.judicial_case_graph import (
            record_public_snapshot_from_case_tracking,
        )

        with session.begin_nested():
            record_public_snapshot_from_case_tracking(
                session,
                tracked_case=tracked_case,
                snapshot=snapshot,
            )
    except Exception:
        import logging

        logging.getLogger(__name__).warning(
            "Public case-graph flywheel sync skipped for tracked_case=%s",
            tracked_case.id,
            exc_info=True,
        )
    session.flush()
    return created


_ECOURTS_DISPOSED_TOKENS = (
    "disposed",
    "decided",
    "dismissed",
    "closed",
    "withdrawn",
    "quashed",
    "settled",
    "compromised",
)
_ECOURTS_PENDING_TOKENS = (
    "pending",
    "active",
    "listed",
    "admitted",
    "ongoing",
    "in progress",
    "for hearing",
    "for arguments",
    "for orders",
    "reopened",
    "restored",
)


def map_ecourts_status_to_matter_status(
    current_status: str | None,
    current_stage: str | None = None,
) -> str | None:
    """Map eCourts India status text to CaseOps Matter status (P2-001).

    Returns ``"disposed"`` for disposed/decided/dismissed/closed cases,
    ``"active"`` for pending/active/listed cases, or ``None`` when ambiguous.
    """
    combined = " ".join(
        part.strip().lower()
        for part in (current_status or "", current_stage or "")
        if part and part.strip()
    )
    if not combined:
        return None
    if any(token in combined for token in _ECOURTS_DISPOSED_TOKENS):
        return MatterStatus.DISPOSED.value
    if any(token in combined for token in _ECOURTS_PENDING_TOKENS):
        return MatterStatus.ACTIVE.value
    return None


def _normalized_cnr(value: str | None) -> str:
    return re.sub(r"[^A-Za-z0-9]", "", value or "").upper()


def sync_matter_status_from_ecourts_snapshot(
    session: Session,
    *,
    context: SessionContext,
    tracked_case: TrackedCase,
    snapshot: ProviderCaseSnapshot,
    linked_matters: list[Matter] | None = None,
) -> list[str]:
    """Automatically synchronize CaseOps Matter status from an eCourts snapshot (P2-001).

    Matches both bookmark-linked matters and same-tenant matters carrying the exact
    normalized CNR. Uses canonical disposal neutralization to keep
    ``ck_matters_status_active_consistent`` valid and emits an audit event and
    deduplicated Active Alert on every status transition.
    """
    target_status = map_ecourts_status_to_matter_status(
        snapshot.current_status,
        snapshot.current_stage,
    )
    if target_status is None:
        return []

    candidate_by_id: dict[str, Matter] = {}
    for matter in linked_matters or []:
        if matter.company_id == context.company.id:
            candidate_by_id[matter.id] = matter

    norm_cnr = _normalized_cnr(snapshot.cnr_number or tracked_case.cnr_number)
    if norm_cnr:
        cnr_matches = list(
            session.scalars(
                select(Matter).where(
                    Matter.company_id == context.company.id,
                    Matter.cnr_number.is_not(None),
                )
            ).all()
        )
        for matter in cnr_matches:
            if _normalized_cnr(matter.cnr_number) == norm_cnr:
                candidate_by_id.setdefault(matter.id, matter)

    if not candidate_by_id:
        return []

    from caseops_api.db.models import MatterActivity, WorkspaceAlertState
    from caseops_api.services.matter_disposal_cleanup import (
        _neutralize_disposed_matter_operations,
    )

    updated_matter_ids: list[str] = []
    now = _now()
    for matter in candidate_by_id.values():
        prior_status = str(matter.status or "").strip().lower()
        if target_status == MatterStatus.DISPOSED.value:
            if prior_status in {MatterStatus.DISPOSED.value, "closed"}:
                continue
            matter.status = MatterStatus.DISPOSED.value
            matter.is_active = False
            matter.lifecycle_version = int(matter.lifecycle_version or 0) + 1
            matter.updated_at = now
            session.add(matter)
            _neutralize_disposed_matter_operations(session, context=context, matter=matter)
        elif target_status == MatterStatus.ACTIVE.value:
            # Transition intake -> active cleanly; preserve manual on_hold and manual disposal.
            if prior_status != MatterStatus.INTAKE.value:
                continue
            matter.status = MatterStatus.ACTIVE.value
            matter.is_active = True
            matter.lifecycle_version = int(matter.lifecycle_version or 0) + 1
            matter.updated_at = now
            session.add(matter)
        else:
            continue

        updated_matter_ids.append(matter.id)
        ecourts_label = snapshot.current_status or snapshot.current_stage or target_status
        record_from_context(
            session,
            context,
            action="matter.lifecycle.ecourts_status_synced",
            target_type="matter",
            target_id=matter.id,
            matter_id=matter.id,
            metadata={
                "tracked_case_id": tracked_case.id,
                "cnr_number": norm_cnr,
                "prior_status": prior_status,
                "new_status": target_status,
                "ecourts_status": ecourts_label,
                "provider": tracked_case.provider,
            },
        )
        session.add(
            MatterActivity(
                matter_id=matter.id,
                actor_membership_id=context.membership.id,
                event_type="status_synced_ecourts",
                title=f"Matter marked {target_status.capitalize()} via eCourts sync",
                detail=(
                    f"eCourts status '{ecourts_label}' automatically updated this matter "
                    f"from {prior_status} to {target_status}."
                ),
            )
        )
        ref_id = norm_cnr or tracked_case.id
        alert_key = f"status_changed:{matter.id}:{prior_status}:{target_status}:{ref_id}"[:240]
        existing_alert = session.scalar(
            select(WorkspaceAlertState).where(
                WorkspaceAlertState.company_id == context.company.id,
                WorkspaceAlertState.alert_key == alert_key,
            )
        )
        if existing_alert is None:
            ref_label = norm_cnr or tracked_case.case_number
            session.add(
                WorkspaceAlertState(
                    company_id=context.company.id,
                    alert_key=alert_key,
                    event_type="status_changed",
                    matter_id=matter.id,
                    tracked_case_id=tracked_case.id,
                    title=(
                        f"Matter status changed to {target_status.capitalize()}: "
                        f"{matter.matter_code}"
                    ),
                    summary=(
                        f"eCourts India reported '{ecourts_label}'. CaseOps automatically "
                        f"updated {matter.title} from {prior_status} to {target_status}."
                    ),
                    matched_party=matter.client_name or matter.opposing_party,
                    match_confidence="confirmed",
                    match_reason=f"Exact CNR / tracked-case match ({ref_label})",
                    court_name=matter.court_name or tracked_case.court_name,
                    case_number=matter.case_number or tracked_case.case_number,
                    cnr_number=norm_cnr or matter.cnr_number,
                    source_name="eCourts India",
                    source_url=snapshot.source_url,
                    event_date=now.date(),
                    last_checked_at=now,
                )
            )
    return updated_matter_ids


def refresh_bookmark(
    session: Session,
    *,
    context: SessionContext,
    bookmark_id: str,
    provider: CaseTrackingProvider | None = None,
    operation_type: str = "manual",
    correlation_id: str | None = None,
    enforce_manual_limit: bool = True,
) -> CaseTrackingRefreshResponse:
    bookmark = _get_bookmark(session, context=context, bookmark_id=bookmark_id)
    if bookmark.is_archived:
        raise HTTPException(status_code=409, detail="Cannot refresh an archived bookmark.")
    tracked_case = bookmark.tracked_case
    transient_failure = _is_transient_provider_failure(tracked_case)
    if tracked_case.quarantined_at is not None and not transient_failure:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Case tracking provider work is quarantined pending administrator review.",
        )
    if transient_failure and not _transient_recovery_due(tracked_case):
        recovery_at = _aware_utc(tracked_case.next_provider_refresh_at)
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=(
                "The provider is temporarily unavailable; automatic recovery is scheduled"
                + (f" for {recovery_at.isoformat()}." if recovery_at else ".")
            ),
        )
    if tracked_case.last_response_class in _RED_PROVIDER_RESPONSE_CLASSES and not transient_failure:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "Case tracking provider health is red after the latest failed operation; "
                "an administrator must review or replay it."
            ),
        )
    _release_legacy_transient_quarantine(tracked_case)
    if bookmark.matter_id:
        linked_matter = _matter_or_none(
            session,
            context=context,
            matter_id=bookmark.matter_id,
        )
        if linked_matter is not None and (
            str(linked_matter.status) in {"closed", "disposed"} or not linked_matter.is_active
        ):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Cannot refresh case tracking for a disposed matter.",
            )
    if enforce_manual_limit:
        from caseops_api.services.saas_billing import assert_manual_refresh_limit

        assert_manual_refresh_limit(
            session,
            context=context,
            tracked_case_id=tracked_case.id,
        )
    _refresh_automatic_source_identity(session, context=context, tracked_case=tracked_case)
    if not reliable_identity(
        HearingIdentity(
            cnr=tracked_case.cnr_number,
            case_number=tracked_case.case_number,
            court_code=tracked_case.court_code,
            court_name=tracked_case.court_name,
        )
    ):
        raise HTTPException(409, IDENTITY_REQUIRED)
    reservation_id: str | None = None
    try:
        active_provider = provider or get_case_tracking_provider()
        _require_search_ready_court_code(
            provider=active_provider,
            cnr_number=tracked_case.cnr_number,
            court_code=tracked_case.court_code,
            exact_case_search=True,
        )
        from caseops_api.services.production_safety import assert_case_tracking_supported

        assert_case_tracking_supported(
            session,
            provider=active_provider.provider_key,
            court_code=tracked_case.court_code,
            court_name=tracked_case.court_name,
        )
        assert_paid_provider_call_allowed(
            context=context,
            provider=active_provider.provider_key,
            base_url=getattr(active_provider, "base_url", None),
            transport_is_mocked=getattr(active_provider, "transport", None) is not None,
        )
        cost_minor, _currency = _manual_refresh_cost(session, tracked_case)
        reservation_id = reserve_provider_spend_in_session(
            session,
            company_id=context.company.id,
            actor_membership_id=context.membership.id,
            provider_key=active_provider.provider_key,
            operation_key=f"case_tracking_{operation_type}_refresh",
            amount_minor=cost_minor,
        )
    except (CaseTrackingProviderUnavailable, CaseTrackingProviderError, HTTPException) as exc:
        release_provider_spend(reservation_id=reservation_id)
        if isinstance(exc, HTTPException):
            raise exc
        raise _safe_provider_error(exc) from exc
    tracked_case.last_provider_refresh_requested_at = _now()
    try:
        _recover_expired_provider_attempts(session, company_id=context.company.id)
        operation = _new_operation(
            session,
            context=context,
            tracked_case=tracked_case,
            operation_type=operation_type,
            correlation_id=correlation_id,
        )
    except CaseTrackingProviderError as exc:
        session.rollback()
        raise _safe_provider_error(exc) from exc
    attempt = _capture_provider_attempt(
        session,
        context=context,
        tracked_case=tracked_case,
        operation=operation,
        reservation_id=reservation_id,
    )
    session.commit()
    try:
        if attempt.cnr_number:
            results = [active_provider.get_case_by_cnr(cnr=attempt.cnr_number)]
        else:
            results = active_provider.search_cases(
                query=CaseSearchQuery(
                    case_number=attempt.search_case_number,
                    court_code=attempt.court_code,
                    court_name=attempt.court_name,
                    require_complete_results=True,
                )
            )
    except Exception as exc:
        _settle_provider_attempt(session, attempt, context=context, succeeded=False, error=exc)
        try:
            context, tracked_case, operation = _resume_provider_attempt(session, attempt)
            _fail_operation(
                session, context=context, tracked_case=tracked_case, operation=operation, exc=exc
            )
            session.commit()
        except HTTPException:
            _cancel_provider_attempt(session, attempt)
        if isinstance(exc, HTTPException):
            raise exc
        raise _safe_provider_error(exc) from exc
    _settle_provider_attempt(session, attempt, context=context, succeeded=bool(results))
    try:
        context, tracked_case, operation = _resume_provider_attempt(session, attempt)
        bookmark = _get_bookmark(session, context=context, bookmark_id=bookmark_id)
        if bookmark.is_archived or bookmark.tracked_case_id != attempt.tracked_case_id:
            raise HTTPException(
                status_code=409, detail="Bookmark scope changed during provider work."
            )
        if bookmark.matter_id:
            matter = _matter_or_none(session, context=context, matter_id=bookmark.matter_id)
            assert matter is not None
            require_operational_matter(session, matter=matter, operation="refresh case tracking")
        assert_paid_provider_call_allowed(
            context=context,
            provider=active_provider.provider_key,
            base_url=getattr(active_provider, "base_url", None),
            transport_is_mocked=getattr(active_provider, "transport", None) is not None,
        )
        snapshot = _validated_sync_snapshot(
            tracked_case,
            results,
            identities=tuple(scope.identity for scope in attempt.hearing_scopes),
            as_of=company_today(context.company, at=_now()),
        )
    except HTTPException:
        _cancel_provider_attempt(session, attempt)
        raise
    except CaseTrackingProviderError as exc:
        if _response_class(exc) == "concurrent_refresh":
            session.rollback()
            raise _safe_provider_error(exc) from exc
        _fail_operation(
            session, context=context, tracked_case=tracked_case, operation=operation, exc=exc
        )
        session.commit()
        raise _safe_provider_error(exc) from exc
    original_tracked_case = tracked_case
    try:
        with session.begin_nested():
            tracked_case = _converge_snapshot_identity(
                session,
                context=context,
                tracked_case=tracked_case,
                operation=operation,
                snapshot=snapshot,
            )
            _record_operation_snapshot(
                session,
                tracked_case=tracked_case,
                operation=operation,
                snapshot=snapshot,
            )
            created = apply_snapshot(
                session,
                context=context,
                tracked_case=tracked_case,
                snapshot=snapshot,
            )
    except Exception as exc:
        _fail_operation(
            session,
            context=context,
            tracked_case=original_tracked_case,
            operation=operation,
            exc=exc,
        )
        session.commit()
        if isinstance(exc, HTTPException):
            raise exc
        raise _safe_provider_error(exc) from exc
    _complete_operation(
        session,
        tracked_case=tracked_case,
        operation=operation,
        created_update_count=len(created),
    )
    _write_cached_cnr_snapshot(
        session,
        provider_key=active_provider.provider_key,
        snapshot=snapshot,
    )
    record_from_context(
        session,
        context,
        action="case_tracking.refresh",
        target_type="tracked_case_bookmark",
        target_id=bookmark.id,
        matter_id=bookmark.matter_id,
        metadata={
            "tracked_case_id_sha256": _hash_value(tracked_case.id),
            "created_update_count": len(created),
            "provider": active_provider.provider_key,
            "operation_id": operation.id,
            "correlation_id": operation.correlation_id,
            "response_class": operation.response_class,
            "cost_minor": operation.cost_minor,
            "currency": operation.currency,
        },
    )
    session.commit()
    return CaseTrackingRefreshResponse(
        bookmark=_bookmark_record(session, bookmark, context=context),
        created_updates=[_update_record(update, bookmark_id=bookmark.id) for update in created],
    )


def _release_smoke_source_update(
    session: Session,
    *,
    bookmark: TrackedCaseBookmark,
    update_id: str | None = None,
    require_verified_cache: bool = False,
    allow_missing: bool = False,
) -> TrackedCaseUpdate | None:
    filters = [
        TrackedCaseUpdate.company_id == bookmark.company_id,
        TrackedCaseUpdate.tracked_case_id == bookmark.tracked_case_id,
        TrackedCaseUpdate.source_url.is_not(None),
    ]
    if update_id is not None:
        filters.append(TrackedCaseUpdate.id == update_id)
    if require_verified_cache:
        filters.extend(
            [
                TrackedCaseUpdate.source_text.is_not(None),
                TrackedCaseUpdate.source_text_sha256.is_not(None),
                TrackedCaseUpdate.source_text_truncated.is_(False),
            ]
        )
    source_update = session.scalar(
        select(TrackedCaseUpdate)
        .where(*filters)
        .order_by(TrackedCaseUpdate.created_at.desc())
        .limit(1)
    )
    if source_update is None:
        if allow_missing:
            return None
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "The release-smoke fixture has no complete provider source evidence; "
                "production release proof remains incomplete."
            ),
        )
    if require_verified_cache:
        _verified_cached_source(source_update)
    return source_update


def _snapshot_hashes_verified(snapshot: TrackedCaseProviderSnapshot) -> bool:
    return bool(
        re.fullmatch(r"[0-9a-f]{64}", snapshot.raw_hash or "")
        and re.fullmatch(r"[0-9a-f]{64}", snapshot.normalized_hash or "")
        and _hash_value(snapshot.raw_json) == snapshot.raw_hash
        and _hash_value(snapshot.normalized_json) == snapshot.normalized_hash
    )


def _verified_provider_snapshot(
    session: Session,
    *,
    bookmark: TrackedCaseBookmark,
    operation_id: str | None = None,
) -> tuple[TrackedCaseProviderOperation, TrackedCaseProviderSnapshot] | None:
    filters = [
        TrackedCaseProviderOperation.company_id == bookmark.company_id,
        TrackedCaseProviderOperation.tracked_case_id == bookmark.tracked_case_id,
        TrackedCaseProviderOperation.status.in_(("succeeded", "no_change")),
        TrackedCaseProviderOperation.response_class.in_(("success", "no_change")),
        TrackedCaseProviderOperation.completed_at.is_not(None),
    ]
    if operation_id is not None:
        filters.append(TrackedCaseProviderOperation.id == operation_id)
    operation = session.scalar(
        select(TrackedCaseProviderOperation)
        .join(
            TrackedCaseProviderSnapshot,
            TrackedCaseProviderSnapshot.operation_id == TrackedCaseProviderOperation.id,
        )
        .where(*filters)
        .order_by(TrackedCaseProviderOperation.completed_at.desc())
        .limit(1)
    )
    if operation is None:
        return None
    snapshot = session.scalar(
        select(TrackedCaseProviderSnapshot).where(
            TrackedCaseProviderSnapshot.operation_id == operation.id,
            TrackedCaseProviderSnapshot.company_id == bookmark.company_id,
            TrackedCaseProviderSnapshot.tracked_case_id == bookmark.tracked_case_id,
        )
    )
    if snapshot is None:  # pragma: no cover - protected by the join
        return None
    if not _snapshot_hashes_verified(snapshot):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Stored provider snapshot failed integrity verification.",
        )
    return operation, snapshot


@dataclass(frozen=True, slots=True)
class _ReleaseSmokeCachedEvidence:
    operation: TrackedCaseProviderOperation
    snapshot: TrackedCaseProviderSnapshot
    source_update: TrackedCaseUpdate


def _release_smoke_authority_source_text(
    session: Session,
    *,
    bookmark: TrackedCaseBookmark,
    update: TrackedCaseUpdate,
) -> tuple[str, AuthorityDocument, str] | None:
    """Resolve one exact, accessible corpus copy for a legacy provider event."""

    tracked_case = bookmark.tracked_case
    case_number = normalize_case_number(tracked_case.case_number)
    court_name = (tracked_case.court_name or "").strip()
    if update.order_date is None:
        return None
    ecourts_source_reference: str | None = None
    cnr = normalize_cnr(tracked_case.cnr_number)
    if tracked_case.provider == "ecourtsindia" and cnr and update.source_url:
        order_match = re.search(
            rf"/case/{re.escape(cnr)}/order/order-([1-9][0-9]*)\.pdf$",
            unquote(urlparse(update.source_url).path),
            flags=re.IGNORECASE,
        )
        if order_match:
            ecourts_source_reference = (
                f"{cnr}_{order_match.group(1)}_{update.order_date.isoformat()}.pdf"
            )
    # An order-specific eCourts reference is authoritative. Falling back to a
    # generic case/court identity when that reference is available can attach
    # order 1's text to order 2 when the documents share a decision date.
    if ecourts_source_reference:
        identity_predicates = [
            and_(
                AuthorityDocument.source == "ecourts-hc",
                func.upper(func.trim(AuthorityDocument.source_reference))
                == ecourts_source_reference.upper(),
            )
        ]
    elif case_number and court_name:
        identity_predicates = [
            and_(
                func.upper(func.trim(AuthorityDocument.court_name)) == court_name.upper(),
                or_(
                    func.upper(func.trim(AuthorityDocument.case_reference)) == case_number,
                    func.upper(func.trim(AuthorityDocument.case_number)) == case_number,
                ),
            )
        ]
    else:
        identity_predicates = []
    if not identity_predicates:
        return None
    rows = list(
        session.scalars(
            select(AuthorityDocument)
            .where(
                AuthorityDocument.source_access_state == "available",
                AuthorityDocument.document_text.is_not(None),
                AuthorityDocument.decision_date == update.order_date,
                or_(*identity_predicates),
            )
            .order_by(AuthorityDocument.id)
            .limit(3)
        )
    )
    matches: list[tuple[AuthorityDocument, str]] = []
    for row in rows:
        if (
            ecourts_source_reference
            and row.source == "ecourts-hc"
            and (row.source_reference or "").strip().upper() == ecourts_source_reference.upper()
        ):
            matches.append((row, "ecourts_cnr_order_reference"))
        elif not ecourts_source_reference and (
            court_name
            and row.court_name.strip().upper() == court_name.upper()
            and (
                normalize_case_number(row.case_reference) == case_number
                or normalize_case_number(row.case_number) == case_number
            )
        ):
            matches.append((row, "case_number_court"))
    if len(matches) != 1:
        return None
    authority, match_mode = matches[0]
    source_text = authority.document_text or ""
    if not source_text.strip() or not (authority.source_reference or authority.canonical_url):
        return None
    source_hash = hashlib.sha256(source_text.encode("utf-8")).hexdigest()
    if authority.content_hash and authority.content_hash != source_hash:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Stored authority source failed integrity verification.",
        )
    return source_text, authority, match_mode


def _backfill_release_smoke_source_from_snapshot(
    session: Session,
    *,
    context: SessionContext,
    bookmark: TrackedCaseBookmark,
    operation: TrackedCaseProviderOperation,
    snapshot: TrackedCaseProviderSnapshot,
) -> TrackedCaseUpdate | None:
    raw = snapshot.raw_json
    if not isinstance(raw, dict):  # pragma: no cover - verified JSON model invariant
        return None
    candidates: dict[tuple[str, str], dict[str, object]] = {}
    ambiguous: set[tuple[str, str]] = set()
    inspected = 0
    for collection, update_type in (
        ("orders", "new_order"),
        ("judgments", "new_judgment"),
    ):
        events = raw.get(collection)
        if not isinstance(events, list):
            continue
        for event in events:
            if inspected >= _RELEASE_SMOKE_MAX_SNAPSHOT_EVENTS:
                break
            inspected += 1
            if not isinstance(event, dict):
                continue
            source_record_key = event.get("source_record_key")
            source_url = event.get("source_url")
            if (
                not isinstance(source_record_key, str)
                or not source_record_key
                or not isinstance(source_url, str)
                or not source_url
            ):
                continue
            key = (update_type, source_record_key)
            if key in candidates:
                ambiguous.add(key)
                candidates.pop(key, None)
                continue
            if key not in ambiguous:
                candidates[key] = event
        if inspected >= _RELEASE_SMOKE_MAX_SNAPSHOT_EVENTS:
            break
    if not candidates:
        return None

    rows = list(
        session.scalars(
            select(TrackedCaseUpdate)
            .where(
                TrackedCaseUpdate.company_id == bookmark.company_id,
                TrackedCaseUpdate.tracked_case_id == bookmark.tracked_case_id,
                TrackedCaseUpdate.update_type.in_(
                    sorted({update_type for update_type, _ in candidates})
                ),
                TrackedCaseUpdate.source_record_key.in_(
                    sorted({source_key for _, source_key in candidates})
                ),
                TrackedCaseUpdate.source_url.is_not(None),
                TrackedCaseUpdate.source_text.is_(None),
                TrackedCaseUpdate.source_text_sha256.is_(None),
                TrackedCaseUpdate.source_text_truncated.is_(False),
            )
            .order_by(TrackedCaseUpdate.created_at.desc())
            .limit(_RELEASE_SMOKE_MAX_SNAPSHOT_EVENTS)
        )
    )
    for update in rows:
        event = candidates.get((update.update_type, update.source_record_key))
        if event is None or update.source_url != event["source_url"]:
            continue
        authority: AuthorityDocument | None = None
        authority_match_mode: str | None = None
        event_text = event.get("text")
        if (
            isinstance(event_text, str)
            and event_text.strip()
            and event.get("text_truncated") is False
            and event.get("snapshot_text_preview_truncated") is not True
        ):
            source_text = event_text
            provenance = "verified_provider_snapshot"
        else:
            authority_source = _release_smoke_authority_source_text(
                session,
                bookmark=bookmark,
                update=update,
            )
            if authority_source is None:
                continue
            source_text, authority, authority_match_mode = authority_source
            provenance = "verified_authority_document"
        source_text_sha256 = hashlib.sha256(source_text.encode("utf-8")).hexdigest()
        update.source_text = source_text
        update.source_text_sha256 = source_text_sha256
        update.source_text_truncated = False
        update.provider_metadata_json = {
            **(update.provider_metadata_json or {}),
            "source_text_provenance": provenance,
            **(
                {
                    "authority_document_id": authority.id,
                    "authority_source": authority.source,
                    "authority_source_reference": authority.source_reference
                    or authority.canonical_url,
                    "authority_content_hash": authority.content_hash or source_text_sha256,
                    "authority_match_mode": authority_match_mode,
                }
                if authority is not None
                else {}
            ),
        }
        session.add(update)
        record_from_context(
            session,
            context,
            action="case_tracking.source_text_backfilled",
            target_type="tracked_case_update",
            target_id=update.id,
            matter_id=bookmark.matter_id,
            metadata={
                "provenance": provenance,
                "tracked_case_id_sha256": _hash_value(bookmark.tracked_case_id),
                "source_record_key_sha256": _hash_value(update.source_record_key),
                "source_text_sha256": source_text_sha256,
                "provider_evidence_operation_id": operation.id,
                "provider_snapshot_id": snapshot.id,
                "provider_snapshot_raw_hash": snapshot.raw_hash,
                **(
                    {
                        "authority_document_id": authority.id,
                        "authority_source": authority.source,
                        "authority_content_hash": authority.content_hash or source_text_sha256,
                        "authority_match_mode": authority_match_mode,
                    }
                    if authority is not None
                    else {}
                ),
            },
        )
        session.flush()
        return update
    return None


def _release_smoke_cached_evidence(
    session: Session,
    *,
    context: SessionContext,
    bookmark: TrackedCaseBookmark,
) -> _ReleaseSmokeCachedEvidence | None:
    provider_evidence = _verified_provider_snapshot(session, bookmark=bookmark)
    if provider_evidence is None:
        return None
    operation, snapshot = provider_evidence
    source_update = _release_smoke_source_update(
        session,
        bookmark=bookmark,
        require_verified_cache=True,
        allow_missing=True,
    )
    if source_update is None:
        source_update = _backfill_release_smoke_source_from_snapshot(
            session,
            context=context,
            bookmark=bookmark,
            operation=operation,
            snapshot=snapshot,
        )
        if source_update is None:
            return None
    return _ReleaseSmokeCachedEvidence(
        operation=operation,
        snapshot=snapshot,
        source_update=source_update,
    )


def _create_cached_release_smoke_operation(
    session: Session,
    *,
    context: SessionContext,
    bookmark: TrackedCaseBookmark,
    correlation_id: str,
    evidence: _ReleaseSmokeCachedEvidence,
) -> TrackedCaseProviderOperation:
    now = _now()
    operation = TrackedCaseProviderOperation(
        company_id=context.company.id,
        tracked_case_id=bookmark.tracked_case_id,
        requested_by_membership_id=context.membership.id,
        provider=bookmark.tracked_case.provider,
        operation_type="canary",
        correlation_id=correlation_id,
        # Keep the durable operation lifecycle on the canonical terminal status;
        # response_class records that no provider call was made.
        status="succeeded",
        response_class="verified_cached",
        cost_minor=0,
        currency=evidence.operation.currency,
        attempts=0,
        max_attempts=1,
        started_at=now,
        completed_at=now,
        metadata_json={
            "scope": "exact_release_stored_provider_evidence",
            "cost_disclosed": True,
            "verification_mode": "verified_cached",
            "provider_call_performed": False,
            "provider_evidence_operation_id": evidence.operation.id,
            "provider_evidence_completed_at": evidence.operation.completed_at.isoformat(),
            "provider_snapshot_id": evidence.snapshot.id,
            "provider_snapshot_raw_hash": evidence.snapshot.raw_hash,
            "provider_snapshot_normalized_hash": evidence.snapshot.normalized_hash,
            "source_update_id": evidence.source_update.id,
            "source_text_sha256": evidence.source_update.source_text_sha256,
        },
    )
    session.add(operation)
    session.flush()
    return operation


def _release_smoke_response(
    session: Session,
    *,
    context: SessionContext,
    bookmark: TrackedCaseBookmark,
    operation: TrackedCaseProviderOperation,
    release_sha: str,
    reused: bool,
) -> CaseTrackingReleaseSmokeResponse:
    if operation.response_class not in {"success", "no_change", "verified_cached"}:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "The exact-release canary did not complete successfully; review "
                "the correlated provider operation before replay."
            ),
        )
    metadata = dict(operation.metadata_json or {})
    cached = operation.response_class == "verified_cached"
    evidence_mode = "verified_cached" if cached else "live_provider"
    provider_evidence = operation
    if cached:
        evidence_operation_id = str(metadata.get("provider_evidence_operation_id") or "")
        verified = _verified_provider_snapshot(
            session,
            bookmark=bookmark,
            operation_id=evidence_operation_id,
        )
        if verified is None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    "Stored release evidence no longer resolves to a successful provider snapshot."
                ),
            )
        provider_evidence = verified[0]
    if provider_evidence.completed_at is None:  # pragma: no cover - success invariant
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Provider evidence has no completion timestamp.",
        )
    source_update = _release_smoke_source_update(
        session,
        bookmark=bookmark,
        update_id=(str(metadata.get("source_update_id")) if cached else None),
        require_verified_cache=cached,
    )
    if source_update is None:  # pragma: no cover - allow_missing is false
        raise RuntimeError("release source evidence was not persisted")
    evidence_completed_at = provider_evidence.completed_at
    if evidence_completed_at.tzinfo is None:
        evidence_completed_at = evidence_completed_at.replace(tzinfo=UTC)
    return CaseTrackingReleaseSmokeResponse(
        release_sha=release_sha,
        operation_id=operation.id,
        response_class=operation.response_class,
        evidence_mode=evidence_mode,
        provider_call_performed=not cached,
        provider_evidence_operation_id=provider_evidence.id,
        provider_evidence_completed_at=evidence_completed_at,
        provider_evidence_age_seconds=max(0, int((_now() - evidence_completed_at).total_seconds())),
        source_text_sha256=source_update.source_text_sha256,
        bookmark=_bookmark_record(session, bookmark, context=context),
        source_update=_update_record(source_update, bookmark_id=bookmark.id),
        reused=reused,
    )


def run_release_smoke(
    session: Session,
    *,
    context: SessionContext,
    bookmark_id: str,
    release_sha: str,
    provider: CaseTrackingProvider | None = None,
) -> CaseTrackingReleaseSmokeResponse:
    """Verify one exact release without coupling deployment health to provider billing."""
    configured_sha = (get_settings().release_sha or "").strip().lower()
    if not re.fullmatch(r"[0-9a-f]{40}", configured_sha) or configured_sha != release_sha:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Release-smoke SHA does not match the exact serving API revision.",
        )
    bookmark = _get_bookmark(session, context=context, bookmark_id=bookmark_id)
    tracked_case = bookmark.tracked_case
    if (tracked_case.metadata_json or {}).get("release_smoke_fixture") is not True:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Release smoke is restricted to an explicitly approved QA fixture.",
        )
    # Serialize the check-and-create section on the fixture. This makes the
    # provider-cost promise true even if two operators dispatch the same
    # release workflow concurrently; the second transaction observes the
    # first transaction's correlated operation after this lock is released.
    session.scalar(
        select(TrackedCase)
        .where(
            TrackedCase.id == tracked_case.id,
            TrackedCase.company_id == context.company.id,
        )
        .with_for_update()
    )
    correlation_id = f"release:{release_sha}"
    existing = session.scalar(
        select(TrackedCaseProviderOperation).where(
            TrackedCaseProviderOperation.company_id == context.company.id,
            TrackedCaseProviderOperation.correlation_id == correlation_id,
        )
    )
    if existing is not None:
        if existing.tracked_case_id != tracked_case.id:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="This release canary is already bound to another QA fixture.",
            )
        return _release_smoke_response(
            session,
            context=context,
            bookmark=bookmark,
            operation=existing,
            release_sha=release_sha,
            reused=True,
        )

    cached_evidence = _release_smoke_cached_evidence(
        session,
        context=context,
        bookmark=bookmark,
    )
    if cached_evidence is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "release_smoke_evidence_missing",
                "message": (
                    "Release verification requires stored provider evidence. "
                    "No paid provider request was made."
                ),
            },
        )
    operation = _create_cached_release_smoke_operation(
        session,
        context=context,
        bookmark=bookmark,
        correlation_id=correlation_id,
        evidence=cached_evidence,
    )
    record_from_context(
        session,
        context,
        action="case_tracking.release_smoke",
        target_type="tracked_case_bookmark",
        target_id=bookmark.id,
        matter_id=bookmark.matter_id,
        metadata={
            "release_sha": release_sha,
            "operation_id": operation.id,
            "response_class": operation.response_class,
            "cost_minor": operation.cost_minor,
            "currency": operation.currency,
            "verification_mode": dict(operation.metadata_json or {}).get(
                "verification_mode", "live_provider"
            ),
            "provider_call_performed": operation.response_class != "verified_cached",
        },
    )
    session.commit()
    return _release_smoke_response(
        session,
        context=context,
        bookmark=bookmark,
        operation=operation,
        release_sha=release_sha,
        reused=False,
    )


def list_updates(
    session: Session,
    *,
    context: SessionContext,
    bookmark_id: str,
) -> CaseTrackingUpdateListResponse:
    bookmark = _get_bookmark(session, context=context, bookmark_id=bookmark_id)
    rows = list(
        session.scalars(
            select(TrackedCaseUpdate)
            .where(
                TrackedCaseUpdate.company_id == context.company.id,
                TrackedCaseUpdate.tracked_case_id == bookmark.tracked_case_id,
            )
            .order_by(TrackedCaseUpdate.created_at.desc())
        )
    )
    return CaseTrackingUpdateListResponse(
        updates=[_update_record(row, bookmark_id=bookmark.id) for row in rows]
    )


@dataclass(frozen=True, slots=True)
class CaseTrackingSourceDownload:
    content: bytes
    content_type: str
    filename: str
    source_format: str


def _get_update_for_bookmark(
    session: Session,
    *,
    context: SessionContext,
    bookmark: TrackedCaseBookmark,
    update_id: str,
) -> TrackedCaseUpdate:
    update = session.scalar(
        select(TrackedCaseUpdate).where(
            TrackedCaseUpdate.id == update_id,
            TrackedCaseUpdate.company_id == context.company.id,
            TrackedCaseUpdate.tracked_case_id == bookmark.tracked_case_id,
        )
    )
    if update is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Case tracking update not found.",
        )
    return update


def _validated_ecourts_source_url(raw_url: str, *, base_url: str) -> str:
    base = base_url.rstrip("/")
    parsed_base = urlparse(base)
    if not parsed_base.scheme or not parsed_base.netloc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Case tracking provider base URL is not configured correctly.",
        )
    absolute = raw_url
    if raw_url.startswith("/"):
        absolute = urljoin(f"{parsed_base.scheme}://{parsed_base.netloc}", raw_url)
    parsed = urlparse(absolute)
    if parsed.scheme not in {"http", "https"}:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Case tracking source URL is not downloadable.",
        )
    if parsed.netloc.lower() != parsed_base.netloc.lower():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Case tracking source is outside the configured provider.",
        )
    if "/api/partner/case/" not in parsed.path or "/order/" not in parsed.path:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Case tracking source path is not an order document.",
        )
    return absolute


def _filename_from_disposition(disposition: str | None) -> str | None:
    if not disposition:
        return None
    match = re.search(r'filename\*?=(?:UTF-8\'\')?"?([^";]+)"?', disposition, re.I)
    if not match:
        return None
    return unquote(match.group(1)).strip() or None


def _safe_source_filename(update: TrackedCaseUpdate, response: httpx.Response) -> str:
    header_name = _filename_from_disposition(response.headers.get("content-disposition"))
    base_name = header_name or update.title or update.source_record_key or "case-source"
    safe = re.sub(r"[^A-Za-z0-9._-]+", "-", base_name.strip()).strip(".-")
    if not safe:
        safe = "case-source"
    if "." not in safe:
        content_type = response.headers.get("content-type", "").lower()
        safe = f"{safe}.pdf" if "pdf" in content_type else f"{safe}.bin"
    return safe[:180]


def _safe_markdown_filename(update: TrackedCaseUpdate) -> str:
    base_name = update.title or update.source_record_key or "case-source"
    safe = re.sub(r"[^A-Za-z0-9._-]+", "-", base_name.strip()).strip(".-")
    if not safe:
        safe = "case-source"
    if not safe.lower().endswith(".md"):
        safe = f"{safe}.md"
    return safe[:180]


def _provider_payment_required(exc: httpx.HTTPError) -> bool:
    """Recognize the provider's HTTP payment boundary without trusting its body shape."""

    return isinstance(exc, httpx.HTTPStatusError) and exc.response.status_code == 402


def _verified_cached_source(update: TrackedCaseUpdate) -> bytes | None:
    if not update.source_text or update.source_text_truncated:
        return None
    content = update.source_text.encode("utf-8")
    actual_hash = hashlib.sha256(content).hexdigest()
    if not update.source_text_sha256 or actual_hash != update.source_text_sha256:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Cached provider source failed integrity verification.",
        )
    return content


def download_case_tracking_source(
    session: Session,
    *,
    context: SessionContext,
    bookmark_id: str,
    update_id: str,
    transport: httpx.AsyncBaseTransport | None = None,
) -> CaseTrackingSourceDownload:
    bookmark = _get_bookmark(session, context=context, bookmark_id=bookmark_id)
    update = _get_update_for_bookmark(
        session,
        context=context,
        bookmark=bookmark,
        update_id=update_id,
    )
    if not update.source_url:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No source document is available for this case tracking update.",
        )
    settings = get_settings()
    enabled, provider, configured, reason = provider_status()
    if not enabled or not configured or provider != "ecourtsindia":
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=reason or "Case tracking provider credentials are not configured.",
        )
    if not settings.ecourtsindia_api_base_url or not settings.ecourtsindia_api_token:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="eCourtsIndia provider credentials are not configured.",
        )
    source_url = _validated_ecourts_source_url(
        update.source_url,
        base_url=settings.ecourtsindia_api_base_url,
    )
    provider_block = paid_provider_block_reason(
        context=context,
        provider=provider,
        base_url=settings.ecourtsindia_api_base_url,
        transport_is_mocked=transport is not None,
    )
    if provider_block is not None:
        cached_source = _verified_cached_source(update)
        if cached_source is None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={
                    "code": "paid_provider_blocked_for_test",
                    "message": (
                        "Paid provider source downloads are disabled for tests and this "
                        "record has no complete verified cache. No external request was made."
                    ),
                    "provider": provider,
                    "reason": provider_block,
                },
            )
        record_from_context(
            session,
            context,
            action="case_tracking.source_downloaded",
            target_type="tracked_case_update",
            target_id=update.id,
            matter_id=bookmark.matter_id,
            metadata={
                "tracked_case_id_sha256": _hash_value(update.tracked_case_id),
                "bookmark_id_sha256": _hash_value(bookmark.id),
                "provider": provider,
                "provider_response_class": provider_block,
                "source_format": "provider-markdown",
                "update_type": update.update_type,
                "source_record_key_sha256": _hash_value(update.source_record_key),
                "source_text_sha256": update.source_text_sha256,
            },
        )
        session.commit()
        return CaseTrackingSourceDownload(
            content=cached_source,
            content_type="text/markdown; charset=utf-8",
            filename=_safe_markdown_filename(update),
            source_format="provider-markdown",
        )
    order_cache_enabled = _ecourts_cache_enabled() and bool(
        getattr(settings, "ecourtsindia_order_cache_enabled", True)
    )
    order_cache_key = make_cache_key(provider, "order_document", source_url)
    expired_cached_binary = None
    if order_cache_enabled:
        cached_binary = get_cached_binary(
            session,
            provider=provider,
            resource_kind="order_document",
            cache_key=order_cache_key,
            allow_expired=False,
        )
        if cached_binary is not None:
            record_from_context(
                session,
                context,
                action="case_tracking.source_downloaded",
                target_type="tracked_case_update",
                target_id=update.id,
                matter_id=bookmark.matter_id,
                metadata={
                    "tracked_case_id_sha256": _hash_value(update.tracked_case_id),
                    "bookmark_id_sha256": _hash_value(bookmark.id),
                    "provider": provider,
                    "source_format": "provider-document",
                    "update_type": update.update_type,
                    "source_record_key_sha256": _hash_value(update.source_record_key),
                    "content_sha256": cached_binary.content_sha256,
                    "cache_hit": True,
                },
            )
            session.commit()
            return CaseTrackingSourceDownload(
                content=cached_binary.content,
                content_type=cached_binary.media_type,
                filename=cached_binary.filename,
                source_format="provider-document",
            )
        expired_cached_binary = get_cached_binary(
            session,
            provider=provider,
            resource_kind="order_document",
            cache_key=order_cache_key,
            allow_expired=True,
        )
    company_id, membership_id, token_issued_at = (
        context.company.id,
        context.membership.id,
        context.token_issued_at,
    )
    original_source = (
        bookmark.tracked_case_id,
        bookmark.matter_id,
        bookmark.created_by_membership_id,
        update.source_url,
        update.source_text_sha256,
        update.current_hash,
    )
    canonical_order_ref = (
        f"{bookmark.tracked_case.cnr_number or bookmark.tracked_case_id}:{update.source_record_key}"
    )[:255]

    def reload_authorized_source() -> tuple[SessionContext, TrackedCaseBookmark, TrackedCaseUpdate]:
        from caseops_api.services.capabilities import membership_has_capability
        from caseops_api.services.identity import get_session_context

        session.expire_all()
        current = get_session_context(session, membership_id, token_issued_at=token_issued_at)
        if current.company.id != company_id or not membership_has_capability(
            session, current.membership, "authorities:search"
        ):
            raise HTTPException(status_code=403, detail="Case tracking access has changed.")
        current_bookmark = _get_bookmark(session, context=current, bookmark_id=bookmark_id)
        current_update = _get_update_for_bookmark(
            session, context=current, bookmark=current_bookmark, update_id=update_id
        )
        if (
            current_bookmark.tracked_case_id,
            current_bookmark.matter_id,
            current_bookmark.created_by_membership_id,
            current_update.source_url,
            current_update.source_text_sha256,
            current_update.current_hash,
        ) != original_source:
            raise HTTPException(status_code=409, detail="The source changed during download.")
        return current, current_bookmark, current_update

    download_cost_minor, _currency = _case_tracking_call_cost(
        session,
        provider=provider,
        court_code=bookmark.tracked_case.court_code,
        court_name=bookmark.tracked_case.court_name,
        operation="source_download",
    )
    reservation_id = reserve_provider_spend_in_session(
        session,
        company_id=context.company.id,
        actor_membership_id=context.membership.id,
        provider_key=provider,
        operation_key="case_tracking_source_download",
        amount_minor=download_cost_minor,
    )
    dispatch_provider_spend(session, reservation_id=reservation_id, company_id=company_id)
    session.commit()
    try:
        response = download_provider_source(
            url=source_url,
            token=settings.ecourtsindia_api_token,
            transport=transport,
            etag=expired_cached_binary.etag if expired_cached_binary is not None else None,
            last_modified=(
                expired_cached_binary.last_modified if expired_cached_binary is not None else None
            ),
        )
    except httpx.HTTPError as exc:
        release_provider_spend_in_session(
            session,
            reservation_id=reservation_id,
            confirmed_no_charge=isinstance(exc, httpx.HTTPStatusError)
            and exc.response.status_code >= 400,
        )
        session.commit()
        context, bookmark, update = reload_authorized_source()
        if _provider_payment_required(exc):
            cached_source = _verified_cached_source(update)
            if cached_source is not None:
                record_from_context(
                    session,
                    context,
                    action="case_tracking.source_downloaded",
                    target_type="tracked_case_update",
                    target_id=update.id,
                    matter_id=bookmark.matter_id,
                    metadata={
                        "tracked_case_id_sha256": _hash_value(update.tracked_case_id),
                        "bookmark_id_sha256": _hash_value(bookmark.id),
                        "provider": provider,
                        "provider_response_class": "billing",
                        "source_format": "provider-markdown",
                        "update_type": update.update_type,
                        "source_record_key_sha256": _hash_value(update.source_record_key),
                        "source_text_sha256": update.source_text_sha256,
                    },
                )
                session.commit()
                return CaseTrackingSourceDownload(
                    content=cached_source,
                    content_type="text/markdown; charset=utf-8",
                    filename=_safe_markdown_filename(update),
                    source_format="provider-markdown",
                )
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=(
                    "The certified provider document is temporarily unavailable and "
                    "no complete verified provider text is cached."
                ),
            ) from exc
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=redact_provider_error(exc),
        ) from exc
    if response.status_code == 304 and expired_cached_binary is not None:
        release_provider_spend_in_session(
            session, reservation_id=reservation_id, confirmed_no_charge=True
        )
        touch_cache_validated(
            session,
            provider=provider,
            resource_kind="order_document",
            cache_key=order_cache_key,
            etag=response.headers.get("etag") or expired_cached_binary.etag,
            last_modified=(
                response.headers.get("last-modified") or expired_cached_binary.last_modified
            ),
        )
        session.commit()
        context, bookmark, update = reload_authorized_source()
        record_from_context(
            session,
            context,
            action="case_tracking.source_downloaded",
            target_type="tracked_case_update",
            target_id=update.id,
            matter_id=bookmark.matter_id,
            metadata={
                "tracked_case_id_sha256": _hash_value(update.tracked_case_id),
                "bookmark_id_sha256": _hash_value(bookmark.id),
                "provider": provider,
                "source_format": "provider-document",
                "update_type": update.update_type,
                "source_record_key_sha256": _hash_value(update.source_record_key),
                "content_sha256": expired_cached_binary.content_sha256,
                "cache_hit": True,
                "not_modified_304": True,
            },
        )
        session.commit()
        return CaseTrackingSourceDownload(
            content=expired_cached_binary.content,
            content_type=expired_cached_binary.media_type,
            filename=expired_cached_binary.filename,
            source_format="provider-document",
        )
    content_type = response.headers.get("content-type") or "application/octet-stream"
    if "application/json" in content_type.lower():
        # An HTTP 200 error-shaped payload does not prove the call was free.
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Case tracking provider returned an error instead of a source document.",
        )
    resolved_filename = _safe_source_filename(update, response)
    _record_case_tracking_provider_usage(
        session,
        context=context,
        provider_key=provider,
        usage_type="case_tracking_source_download",
        feature_key="case_tracking_source_download",
        display_label="eCourts source download",
        cost_minor=download_cost_minor,
        tracked_case_id=bookmark.tracked_case_id,
        source_type="tracked_case_update",
        source_id=update.id,
    )
    settle_provider_spend(session, reservation_id=reservation_id)
    if order_cache_enabled and response.content:
        upsert_cached_binary(
            session,
            provider=provider,
            resource_kind="order_document",
            cache_key=order_cache_key,
            canonical_ref=canonical_order_ref,
            content=response.content,
            media_type=content_type,
            filename=resolved_filename,
            etag=response.headers.get("etag"),
            last_modified=response.headers.get("last-modified"),
        )
    session.commit()
    context, bookmark, update = reload_authorized_source()
    record_from_context(
        session,
        context,
        action="case_tracking.source_downloaded",
        target_type="tracked_case_update",
        target_id=update.id,
        matter_id=bookmark.matter_id,
        metadata={
            "tracked_case_id_sha256": _hash_value(update.tracked_case_id),
            "bookmark_id_sha256": _hash_value(bookmark.id),
            "provider": provider,
            "source_format": "provider-document",
            "update_type": update.update_type,
            "source_record_key_sha256": _hash_value(update.source_record_key),
            "cache_hit": False,
        },
    )
    session.commit()
    return CaseTrackingSourceDownload(
        content=response.content,
        content_type=content_type,
        filename=resolved_filename,
        source_format="provider-document",
    )


def _system_contexts(session: Session) -> list[SessionContext]:
    memberships = list(
        session.scalars(
            select(CompanyMembership)
            .options(
                joinedload(CompanyMembership.company),
                joinedload(CompanyMembership.user),
            )
            .join(User, User.id == CompanyMembership.user_id)
            .join(Company, Company.id == CompanyMembership.company_id)
            .where(
                CompanyMembership.is_active.is_(True),
                User.is_active.is_(True),
                Company.is_active.is_(True),
            )
            .order_by(CompanyMembership.company_id, CompanyMembership.created_at.asc())
        )
    )
    role_priority = {
        "company_admin": 0,
        "managing_partner": 1,
        "partner": 2,
    }
    memberships.sort(
        key=lambda m: (
            m.company_id,
            role_priority.get(str(getattr(m.role, "value", m.role) or "").lower(), 9),
            m.created_at,
        )
    )
    contexts: list[SessionContext] = []
    seen: set[str] = set()
    for membership in memberships:
        if membership.company_id in seen:
            continue
        contexts.append(
            SessionContext(
                company=membership.company,
                user=membership.user,
                membership=membership,
            )
        )
        seen.add(membership.company_id)
    return contexts


def _support_row_for_matter(
    rows: list[CaseTrackingSupportMatrix],
    *,
    court_name: str | None,
) -> CaseTrackingSupportMatrix | None:
    normalized_court = (court_name or "").strip().lower()
    exact = [
        row for row in rows if normalized_court and row.court.strip().lower() == normalized_court
    ]
    wildcard = [row for row in rows if row.court.strip() == "*"]
    selected = exact or wildcard
    return selected[0] if len(selected) == 1 else None


def backfill_existing_matter_case_tracking(
    session: Session,
    *,
    context: SessionContext,
    provider_key: str,
) -> MatterCaseTrackingBackfillResult:
    """Advance a bounded cyclic scan without letting rejected rows starve it."""

    settings = get_settings()
    if session.get_bind().dialect.name == "postgresql":
        from sqlalchemy.dialects.postgresql import insert
    else:
        from sqlalchemy.dialects.sqlite import insert
    session.execute(
        insert(TrackedCaseBackfillCursor)
        .values(company_id=context.company.id, provider=provider_key, updated_at=_now())
        .on_conflict_do_nothing(index_elements=["company_id", "provider"])
    )
    cursor = session.scalar(
        select(TrackedCaseBackfillCursor)
        .where(
            TrackedCaseBackfillCursor.company_id == context.company.id,
            TrackedCaseBackfillCursor.provider == provider_key,
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    assert cursor is not None
    statement = (
        select(Matter.id, Matter.created_at)
        .where(Matter.company_id == context.company.id)
        .order_by(Matter.created_at, Matter.id)
        .limit(settings.case_tracking_auto_link_limit)
    )
    page = list(
        session.execute(
            statement.where(
                tuple_(Matter.created_at, Matter.id)
                > tuple_(cursor.last_created_at, cursor.last_matter_id)
            )
            if cursor.last_matter_id is not None
            else statement
        )
    )
    if not page and cursor.last_matter_id is not None:
        page = list(session.execute(statement))
    cursor.last_created_at = (
        page[-1].created_at if len(page) == settings.case_tracking_auto_link_limit else None
    )
    cursor.last_matter_id = (
        page[-1].id if len(page) == settings.case_tracking_auto_link_limit else None
    )
    cursor.updated_at = _now()
    if not page:
        return MatterCaseTrackingBackfillResult()
    # Lock only this bounded page, in the same deterministic parent order used
    # by other bulk writers, then discover current links after those locks.
    candidates = list(
        session.scalars(
            select(Matter)
            .where(Matter.company_id == context.company.id, Matter.id.in_([row.id for row in page]))
            .order_by(Matter.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    )
    if not candidates:
        return MatterCaseTrackingBackfillResult(evaluated_count=len(page), skipped_count=len(page))
    linked_matter_ids = set(
        session.scalars(
            select(Matter.id).where(
                Matter.company_id == context.company.id,
                Matter.id.in_([matter.id for matter in candidates]),
                select(TrackedCaseBookmark.id)
                .where(
                    TrackedCaseBookmark.company_id == context.company.id,
                    TrackedCaseBookmark.matter_id == Matter.id,
                    TrackedCaseBookmark.is_archived.is_(False),
                )
                .exists(),
            )
        )
    )

    support_rows = list(
        session.scalars(
            select(CaseTrackingSupportMatrix).where(
                CaseTrackingSupportMatrix.provider == provider_key,
                CaseTrackingSupportMatrix.tenant_visible.is_(True),
            )
        )
    )
    prepared: list[tuple[Matter, str, str | None, str | None]] = []
    skipped = len(page) - len(candidates)
    blocked = 0
    for matter in candidates:
        if not matter_is_operational(matter) or matter.id in linked_matter_ids:
            skipped += 1
            continue
        normalized_cnr = normalize_cnr(matter.cnr_number)
        cnr = matter.cnr_number if normalized_cnr and len(normalized_cnr) >= 8 else None
        case_number = matter.case_number or matter.filing_number
        if identity_gap(matter_identity(matter)) is not None:
            skipped += 1
            continue
        support_row = _support_row_for_matter(support_rows, court_name=matter.court_name)
        if (
            support_row is None
            or not support_row.enabled
            or support_row.legal_tos_status.strip().lower() != "approved"
        ):
            blocked += 1
            continue
        resolved_court_code = (
            None if cnr else _resolve_court_code_for_name(session, matter.court_name)
        )
        identity_key = _tracked_case_identity_key(
            cnr_number=cnr,
            case_number=case_number,
            court_code=resolved_court_code,
            court_name=matter.court_name,
        )
        prepared.append((matter, identity_key, cnr, case_number, resolved_court_code))
    if not prepared:
        return MatterCaseTrackingBackfillResult(
            evaluated_count=len(page),
            skipped_count=skipped,
            blocked_count=blocked,
        )

    identity_keys = sorted({identity_key for _, identity_key, _, _, _ in prepared})
    existing_cases = {
        row.identity_key: row
        for row in session.scalars(
            select(TrackedCase).where(
                TrackedCase.company_id == context.company.id,
                TrackedCase.provider == provider_key,
                TrackedCase.identity_key.in_(identity_keys),
            )
        )
    }
    from caseops_api.services.saas_billing import tracked_case_remaining_capacity

    remaining_capacity = tracked_case_remaining_capacity(session, context=context)
    linked = 0
    existing_case_links = 0
    for matter, identity_key, cnr, case_number, resolved_court_code in prepared:
        tracked_case = existing_cases.get(identity_key)
        if tracked_case is None:
            if remaining_capacity is not None and remaining_capacity < 1:
                blocked += 1
                continue
            tracked_case = TrackedCase(
                id=str(uuid4()),
                company_id=context.company.id,
                provider=provider_key,
                identity_key=identity_key,
                cnr_number=normalize_cnr(cnr),
                normalized_cnr_number=normalize_cnr(cnr),
                case_number=case_number,
                normalized_case_number=normalize_case_number(case_number),
                court_code=resolved_court_code,
                court_name=matter.court_name,
                case_title=matter.title,
                party_names_json=[
                    value
                    for value in (matter.client_name, matter.opposing_party)
                    if value and value.strip()
                ],
                next_hearing_on=matter.next_hearing_on,
                last_snapshot_hash=_hash_value(
                    {"next_hearing_on": matter.next_hearing_on, "source": "matter_backfill"}
                ),
                metadata_json={
                    "source": "scheduled_existing_matter_backfill",
                    "matter_code": matter.matter_code,
                },
            )
            session.add(tracked_case)
            existing_cases[identity_key] = tracked_case
            if remaining_capacity is not None:
                remaining_capacity -= 1
        else:
            existing_case_links += 1
        bookmark = TrackedCaseBookmark(
            id=str(uuid4()),
            company_id=context.company.id,
            tracked_case_id=tracked_case.id,
            created_by_membership_id=context.membership.id,
            matter_id=matter.id,
            scope_key=matter.id,
            active_scope_key=matter.id,
            name=matter.matter_code,
            notification_enabled=True,
        )
        session.add(bookmark)
        session.add(
            MatterActivity(
                matter_id=matter.id,
                actor_membership_id=context.membership.id,
                event_type="case_tracking_linked",
                title="Case tracking linked",
                detail="eCourt case tracking was linked by the daily eligibility backfill.",
            )
        )
        record_from_context(
            session,
            context,
            action="case_tracking.bookmark_created",
            target_type="tracked_case_bookmark",
            target_id=bookmark.id,
            matter_id=matter.id,
            metadata={
                "tracked_case_id_sha256": _hash_value(tracked_case.id),
                "provider": provider_key,
                "has_cnr": bool(tracked_case.cnr_number),
                "has_case_number": bool(tracked_case.case_number),
                "notification_enabled": True,
                "origin": "scheduled_existing_matter_backfill",
            },
        )
        linked += 1
    session.flush()
    return MatterCaseTrackingBackfillResult(
        evaluated_count=len(page),
        linked_count=linked,
        existing_case_link_count=existing_case_links,
        skipped_count=skipped,
        blocked_count=blocked,
    )


def _eligible_tracked_case_predicate(*, company_id: str):
    return (
        select(TrackedCaseBookmark.id)
        .outerjoin(Matter, Matter.id == TrackedCaseBookmark.matter_id)
        .where(
            TrackedCaseBookmark.company_id == company_id,
            TrackedCaseBookmark.tracked_case_id == TrackedCase.id,
            TrackedCaseBookmark.is_archived.is_(False),
            or_(
                TrackedCaseBookmark.matter_id.is_(None),
                and_(
                    Matter.company_id == company_id,
                    Matter.is_active.is_(True),
                    Matter.status.notin_(("closed", "disposed")),
                ),
            ),
        )
        .exists()
    )


def _require_search_ready_court_code(
    *,
    provider: CaseTrackingProvider,
    cnr_number: str | None,
    court_code: str | None,
    exact_case_search: bool,
) -> None:
    if (
        isinstance(provider, EcourtsIndiaApiProvider)
        and exact_case_search
        and not cnr_number
        and not (court_code or "").strip()
    ):
        raise HTTPException(
            409,
            "A search-ready court code or CNR is required before an exact eCourts case lookup. "
            "No external request was made.",
        )


def _eligible_tracked_case_count(session: Session, *, company_id: str) -> int:
    return int(
        session.scalar(
            select(func.count(TrackedCase.id)).where(
                TrackedCase.company_id == company_id,
                _eligible_tracked_case_predicate(company_id=company_id),
            )
        )
        or 0
    )


def _poll_run_record(run: TrackedCasePollRun) -> CaseTrackingPollRunRecord:
    return CaseTrackingPollRunRecord(
        id=run.id,
        company_id=run.company_id,
        status=run.status,
        started_at=run.started_at,
        completed_at=run.completed_at,
        checked_count=run.checked_count,
        update_count=run.update_count,
        error_count=run.error_count,
        skipped_count=run.skipped_count,
        blocked_count=run.blocked_count,
        provider_call_count=run.provider_call_count,
        backlog_remaining_count=run.backlog_remaining_count,
        metadata=dict(run.metadata_json or {}),
    )


def _record_safe_poll_run(
    session: Session,
    *,
    context: SessionContext,
    status_value: str,
    reason: str,
    window: CaseTrackingWindowState,
    provider_key: str,
    force: bool,
    extra_metadata: dict[str, object] | None = None,
    provider_call_count: int = 0,
) -> CaseTrackingPollRunRecord:
    eligible_count = _eligible_tracked_case_count(session, company_id=context.company.id)
    run = TrackedCasePollRun(
        company_id=context.company.id,
        status=status_value,
        started_at=_now(),
        completed_at=_now(),
        skipped_count=eligible_count,
        blocked_count=eligible_count if status_value == "blocked" else 0,
        provider_call_count=provider_call_count,
        backlog_remaining_count=eligible_count,
        metadata_json={
            "provider": provider_key,
            "reason": reason,
            "tracked_count": eligible_count,
            "attempted_count": 0,
            "eligibility": "active_matter_links_and_explicit_bookmarks",
            "force": force,
            "window": window.metadata(),
            **(extra_metadata or {}),
        },
    )
    session.add(run)
    session.flush()
    record_from_context(
        session,
        context,
        action="case_tracking.poll_run",
        target_type="tracked_case_poll_run",
        target_id=run.id,
        metadata=dict(run.metadata_json or {}),
    )
    session.commit()
    return _poll_run_record(run)


@dataclass(frozen=True, slots=True)
class _FixtureClaim:
    fixture: ProviderVerificationFixture
    company_id: str
    provider_key: str
    tracked_case_id: str
    operation_id: str
    lease_token: str
    reservation_id: str | None
    cost_minor: int


def _advisory_xact_lock(session: Session, key: str) -> None:
    if session.get_bind().dialect.name == "postgresql":
        session.execute(
            text("SELECT pg_advisory_xact_lock(hashtextextended(:lock_key, 0))"),
            {"lock_key": key},
        )


def _claim_verification_fixture(
    session: Session,
    *,
    context: SessionContext,
    provider_key: str,
    fixture: ProviderVerificationFixture,
) -> tuple[_FixtureClaim | None, dict[str, object]]:
    """Durably claim today's single paid lookup for one fixture, or report why not."""

    company_id = context.company.id
    _lock_provider_company(session, company_id)
    from caseops_api.services.production_safety import assert_case_tracking_supported

    # A court or provider whose tracked-case support is disabled stops the
    # fixture exactly as it stops a live search, before any claim or spend.
    assert_case_tracking_supported(
        session, provider=provider_key, court_code=None, court_name=fixture.court_name
    )
    # Serializes concurrent scheduler executions for this fixture, including
    # creation of its tracked case, until the claim commits.
    _advisory_xact_lock(session, f"case-tracking-fixture:{company_id}:{fixture.key}")
    identity_key = _fixture_identity_key(fixture)
    tracked_case = session.scalar(
        select(TrackedCase).where(
            TrackedCase.company_id == company_id,
            TrackedCase.provider == provider_key,
            TrackedCase.identity_key == identity_key,
        )
    )
    if tracked_case is None:
        cnr = normalize_cnr(fixture.cnr)
        # Server-owned and bookmark-free: it is never polled, listed or
        # published to; it only anchors the stored verification evidence.
        tracked_case = TrackedCase(
            company_id=company_id,
            provider=provider_key,
            identity_key=identity_key,
            cnr_number=cnr,
            normalized_cnr_number=cnr,
            court_name=fixture.court_name,
            case_title=f"eCourts case {cnr}",
            provider_freshness_status="never_succeeded",
            metadata_json={"verification_fixture": fixture.key},
        )
        session.add(tracked_case)
        session.flush()
    # The same per-case lock as every other provider operation on this case.
    _advisory_xact_lock(session, f"case-tracking:{tracked_case.id}")
    if (
        session.scalar(
            select(TrackedCaseProviderOperation.id).where(
                TrackedCaseProviderOperation.tracked_case_id == tracked_case.id,
                TrackedCaseProviderOperation.status == "running",
            )
        )
        is not None
    ):
        return None, {"outcome": "concurrent_refresh"}
    day_start = local_day_start_utc(case_tracking_window_state().local_now)
    calls_today = int(
        session.scalar(
            select(func.count(TrackedCaseProviderOperation.id)).where(
                TrackedCaseProviderOperation.company_id == company_id,
                TrackedCaseProviderOperation.tracked_case_id == tracked_case.id,
                TrackedCaseProviderOperation.operation_type == VERIFICATION_FIXTURE_OPERATION_TYPE,
                TrackedCaseProviderOperation.started_at >= day_start,
            )
        )
        or 0
    )
    if calls_today >= VERIFICATION_FIXTURE_DAILY_CALL_CAP:
        return None, {"outcome": "daily_cap_reached", "calls_today": calls_today}
    cost_minor, currency = _case_tracking_call_cost(
        session,
        provider=provider_key,
        court_code=None,
        court_name=fixture.court_name,
        operation="detail",
    )
    reservation_id = reserve_provider_spend_in_session(
        session,
        company_id=company_id,
        actor_membership_id=None,
        provider_key=provider_key,
        operation_key="case_tracking_verification_fixture",
        amount_minor=cost_minor,
    )
    started_at = _now()
    operation = TrackedCaseProviderOperation(
        company_id=company_id,
        tracked_case_id=tracked_case.id,
        provider=provider_key,
        operation_type=VERIFICATION_FIXTURE_OPERATION_TYPE,
        correlation_id=uuid4().hex,
        status="running",
        attempts=1,
        max_attempts=1,
        cost_minor=cost_minor,
        currency=currency,
        started_at=started_at,
        lease_token=str(uuid4()),
        lease_expires_at=started_at + _PROVIDER_LEASE,
        spend_reservation_id=reservation_id,
        metadata_json={
            "scope": "verification_fixture",
            "fixture_key": fixture.key,
            "cost_disclosed": True,
            "daily_call_cap": VERIFICATION_FIXTURE_DAILY_CALL_CAP,
            "provider_request": "cnr_lookup",
            "publishes_to_tracked_case": False,
        },
    )
    session.add(operation)
    session.flush()
    dispatch_provider_spend(session, reservation_id=reservation_id, company_id=company_id)
    assert operation.lease_token is not None
    return (
        _FixtureClaim(
            fixture=fixture,
            company_id=company_id,
            provider_key=provider_key,
            tracked_case_id=tracked_case.id,
            operation_id=operation.id,
            lease_token=operation.lease_token,
            reservation_id=reservation_id,
            cost_minor=cost_minor,
        ),
        {"outcome": "claimed"},
    )


def _settle_verification_fixture(
    session: Session,
    *,
    context: SessionContext,
    claim: _FixtureClaim,
    snapshots: list[ProviderCaseSnapshot],
    error: BaseException | None,
) -> dict[str, object]:
    outcome: dict[str, object] = {
        "fixture_key": claim.fixture.key,
        "operation_id": claim.operation_id,
    }
    try:
        operation = _lock_operation_lease(
            session,
            company_id=claim.company_id,
            operation_id=claim.operation_id,
            lease_token=claim.lease_token,
        )
    except CaseTrackingProviderError:
        # Lease recovery already failed the attempt; its budget hold stays
        # pending confirmation and the daily cap still counts it.
        session.rollback()
        return {**outcome, "outcome": "lease_lost"}
    tracked_case = session.get(TrackedCase, claim.tracked_case_id)
    snapshot: ProviderCaseSnapshot | None = None
    if error is None:
        wanted = normalize_cnr(claim.fixture.cnr)
        matching = [item for item in snapshots if normalize_cnr(item.cnr_number) == wanted]
        if len(snapshots) == 1 and len(matching) == 1:
            snapshot = matching[0]
            response_class, error_text = "success", None
        else:
            response_class = "case_not_found" if not snapshots else "parse_error"
            error_text = "The provider did not return exactly the verification case."
        # The provider answered, so the lookup was billed whatever it said.
        paid_minor = claim.cost_minor
    else:
        response_class = _response_class(error)
        error_text = redact_provider_error(error)
        paid_minor = 0
    if snapshot is not None and tracked_case is not None:
        _record_operation_snapshot(
            session, tracked_case=tracked_case, operation=operation, snapshot=snapshot
        )
    if paid_minor:
        _record_case_tracking_provider_usage(
            session,
            context=context,
            provider_key=claim.provider_key,
            usage_type="case_tracking_verification_fixture",
            feature_key="case_tracking_verification_fixture",
            display_label="Verification case refresh",
            cost_minor=paid_minor,
            tracked_case_id=claim.tracked_case_id,
            source_type="tracked_case_provider_operation",
            source_id=claim.operation_id,
        )
        settle_provider_spend(session, reservation_id=claim.reservation_id, amount_minor=paid_minor)
        spend_outcome = "confirmed_estimate"
    else:
        confirmed_no_charge = (
            isinstance(error, CaseTrackingProviderError)
            and error.http_status_code is not None
            and error.http_status_code >= 400
        )
        release_provider_spend_in_session(
            session,
            reservation_id=claim.reservation_id,
            confirmed_no_charge=confirmed_no_charge,
        )
        spend_outcome = "not_charged" if confirmed_no_charge else "pending_confirmation"
    operation.status = "succeeded" if snapshot is not None else "failed"
    operation.response_class = response_class
    operation.error_redacted = error_text
    operation.completed_at = _now()
    operation.next_attempt_at = None
    operation.metadata_json = {
        **dict(operation.metadata_json or {}),
        "spend_finalized": True,
        "spend_outcome": spend_outcome,
        "confirmed_cost_minor": paid_minor,
    }
    record_audit(
        session,
        company_id=claim.company_id,
        actor_type=AuditActorType.SYSTEM,
        actor_label="Case tracking scheduler",
        action="case_tracking.verification_fixture_refresh",
        target_type="tracked_case_provider_operation",
        target_id=claim.operation_id,
        metadata={
            "provider": claim.provider_key,
            "fixture_key": claim.fixture.key,
            "response_class": response_class,
            "cost_minor": paid_minor,
            "spend_outcome": spend_outcome,
            "publishes_to_tracked_case": False,
        },
    )
    session.commit()
    return {
        **outcome,
        "outcome": "refreshed" if snapshot is not None else "failed",
        "response_class": response_class,
    }


def _refresh_verification_fixture(
    session: Session,
    *,
    context: SessionContext,
    active_provider: CaseTrackingProvider,
    fixture: ProviderVerificationFixture,
) -> dict[str, object]:
    try:
        with session.begin_nested():
            claim, outcome = _claim_verification_fixture(
                session,
                context=context,
                provider_key=active_provider.provider_key,
                fixture=fixture,
            )
    except HTTPException as exc:
        # Court support, cost policy or budget refused the call before any
        # provider request.
        session.commit()
        detail = exc.detail if isinstance(exc.detail, dict) else {}
        reason = detail.get("code") or (
            "court_not_enabled"
            if exc.status_code == status.HTTP_402_PAYMENT_REQUIRED
            else f"http_{exc.status_code}"
        )
        return {"fixture_key": fixture.key, "outcome": "blocked", "reason": str(reason)}
    except IntegrityError:
        session.commit()
        return {"fixture_key": fixture.key, "outcome": "concurrent_refresh"}
    # The claim, its lease and the budget hold are durable before transport,
    # and no transaction is open while the provider is called.
    session.commit()
    if claim is None:
        return {"fixture_key": fixture.key, **outcome}
    snapshots: list[ProviderCaseSnapshot] = []
    error: BaseException | None = None
    try:
        with case_tracking_transport_budget():
            # The exact provider request a live search carrying this CNR makes.
            snapshots = active_provider.search_cases(query=CaseSearchQuery(cnr_number=fixture.cnr))
    except Exception as exc:
        error = exc
    settled = _settle_verification_fixture(
        session, context=context, claim=claim, snapshots=snapshots, error=error
    )
    # Transport was attempted, whatever the outcome; poll runs count it.
    return {**settled, "provider_call_performed": True}


def _refresh_verification_fixtures(
    session: Session,
    *,
    context: SessionContext,
    active_provider: CaseTrackingProvider,
    scheduled_window_open: bool,
) -> list[dict[str, object]]:
    """Refresh this tenant's registry-listed verification fixtures, once a day at most.

    Only the scheduled run that enforces the daily refresh window may do this;
    a forced or unwindowed run never does. It deliberately skips the unattended
    test-tenant filter for the listed fixture alone, because the fixture exists
    so automated verification can replay fresh evidence instead of calling the
    provider. Every request and process boundary still applies.
    """

    fixtures = fixtures_for_company(
        company_slug=context.company.slug, provider=active_provider.provider_key
    )
    if not fixtures:
        return []
    if not scheduled_window_open or not case_tracking_window_state().inside_window:
        return [
            {"fixture_key": fixture.key, "outcome": "outside_scheduled_window"}
            for fixture in fixtures
        ]
    block_reason = paid_provider_block_reason(
        context=context,
        provider=active_provider.provider_key,
        base_url=getattr(active_provider, "base_url", None),
        transport_is_mocked=getattr(active_provider, "transport", None) is not None,
        allow_verification_fixture=True,
    )
    if block_reason is not None:
        return [
            {"fixture_key": fixture.key, "outcome": "blocked", "reason": block_reason}
            for fixture in fixtures
        ]
    return [
        _refresh_verification_fixture(
            session, context=context, active_provider=active_provider, fixture=fixture
        )
        for fixture in fixtures
    ]


def poll_tracked_cases(
    session: Session,
    *,
    provider: CaseTrackingProvider | None = None,
    enforce_window: bool = False,
    force: bool = False,
    now: datetime | None = None,
) -> list[CaseTrackingPollRunRecord]:
    settings = get_settings()
    window = case_tracking_window_state(now)
    contexts = _system_contexts(session)
    runs: list[CaseTrackingPollRunRecord] = []

    # The hearing migration is independent of provider availability and paid
    # eligibility. A failed page must fail the job, not be hidden as a green poll.
    for context in contexts:
        backfill_legacy_next_hearings(session, company_id=context.company.id)
        session.commit()

    if enforce_window and not force and not window.inside_window:
        for context in contexts:
            runs.append(
                _record_safe_poll_run(
                    session,
                    context=context,
                    status_value="blocked",
                    reason="outside_configured_refresh_window",
                    window=window,
                    provider_key=settings.case_tracking_provider,
                    force=force,
                )
            )
        return runs

    if not settings.case_tracking_enabled:
        for context in contexts:
            runs.append(
                _record_safe_poll_run(
                    session,
                    context=context,
                    status_value="skipped",
                    reason="case_tracking_disabled",
                    window=window,
                    provider_key="disabled",
                    force=force,
                )
            )
        return runs

    try:
        active_provider = provider or get_case_tracking_provider()
    except CaseTrackingProviderUnavailable as exc:
        redacted = redact_provider_error(exc)
        for context in contexts:
            runs.append(
                _record_safe_poll_run(
                    session,
                    context=context,
                    status_value="blocked",
                    reason=redacted,
                    window=window,
                    provider_key=settings.case_tracking_provider,
                    force=force,
                )
            )
        return runs

    for context in contexts:
        _lock_provider_company(session, context.company.id)
        recovered_count = _recover_expired_provider_attempts(session, company_id=context.company.id)
        try:
            with session.begin_nested():
                backfill = backfill_existing_matter_case_tracking(
                    session,
                    context=context,
                    provider_key=active_provider.provider_key,
                )
            backfill_metadata: dict[str, object] = {
                "auto_link_backfill": backfill.metadata(),
                "recovered_attempt_count": recovered_count,
            }
        except Exception as exc:
            backfill_metadata = {
                "auto_link_backfill": {
                    "status": "failed",
                    "error": redact_provider_error(exc),
                }
            }
        # Commit recovery + auto-link backfill and release the Company row lock
        # before fixture refresh (which performs external provider HTTP I/O).
        session.commit()
        fixture_refresh = _refresh_verification_fixtures(
            session,
            context=context,
            active_provider=active_provider,
            scheduled_window_open=enforce_window and not force and window.inside_window,
        )
        if fixture_refresh:
            backfill_metadata["verification_fixture_refresh"] = fixture_refresh
        fixture_call_count = sum(
            1 for outcome in fixture_refresh if outcome.get("provider_call_performed")
        )
        provider_block = paid_provider_block_reason(
            context=context,
            provider=active_provider.provider_key,
            base_url=getattr(active_provider, "base_url", None),
            transport_is_mocked=getattr(active_provider, "transport", None) is not None,
            scheduled_tenant_filter=True,
        )
        if provider_block is not None:
            runs.append(
                _record_safe_poll_run(
                    session,
                    context=context,
                    status_value="skipped",
                    reason=provider_block,
                    window=window,
                    provider_key=active_provider.provider_key,
                    force=force,
                    extra_metadata=backfill_metadata,
                    provider_call_count=fixture_call_count,
                )
            )
            continue
        _lock_provider_company(session, context.company.id)
        total_eligible = _eligible_tracked_case_count(session, company_id=context.company.id)
        exact_search_requires_code = isinstance(active_provider, EcourtsIndiaApiProvider)
        missing_search_code = and_(
            TrackedCase.cnr_number.is_(None),
            or_(
                TrackedCase.court_code.is_(None),
                func.length(func.trim(TrackedCase.court_code)) == 0,
            ),
        )
        identity_blocked_count = (
            int(
                session.scalar(
                    select(func.count(TrackedCase.id)).where(
                        TrackedCase.company_id == context.company.id,
                        TrackedCase.provider == active_provider.provider_key,
                        _eligible_tracked_case_predicate(company_id=context.company.id),
                        missing_search_code,
                    )
                )
                or 0
            )
            if exact_search_requires_code
            else 0
        )
        cases = list(
            session.scalars(
                select(TrackedCase)
                .options(selectinload(TrackedCase.bookmarks))
                .where(
                    TrackedCase.company_id == context.company.id,
                    TrackedCase.provider == active_provider.provider_key,
                    _eligible_tracked_case_predicate(company_id=context.company.id),
                    ~missing_search_code if exact_search_requires_code else True,
                    or_(
                        TrackedCase.quarantined_at.is_(None),
                        TrackedCase.last_response_class.in_(
                            tuple(_TRANSIENT_PROVIDER_RESPONSE_CLASSES)
                        ),
                    ),
                    or_(
                        TrackedCase.next_provider_refresh_at.is_(None),
                        TrackedCase.next_provider_refresh_at <= _now(),
                    ),
                )
                .order_by(
                    # Refresh canonical CNR rows before registration/filing
                    # rows that may learn the same CNR in this batch. Provider
                    # attempts are captured before transport, so a UUID-based
                    # order can otherwise report a same-run merge as a live
                    # concurrent refresh.
                    TrackedCase.cnr_number.is_(None),
                    TrackedCase.last_provider_checked_at.asc().nullsfirst(),
                    TrackedCase.created_at.asc(),
                )
                .limit(min(50, settings.case_tracking_poll_limit))
            )
        )
        run = TrackedCasePollRun(
            company_id=context.company.id,
            status="running",
            started_at=_now(),
            metadata_json={
                "provider": active_provider.provider_key,
                "tracked_count": total_eligible,
                "attempted_count": 0,
                "eligibility": "active_matter_links_and_explicit_bookmarks",
                "force": force,
                "window": window.metadata(),
                **backfill_metadata,
            },
        )
        session.add(run)
        session.flush()
        run_id = run.id
        run_metadata = dict(run.metadata_json or {})
        attempts: list[_ProviderAttempt] = []
        concurrent_skips = 0
        blocked_count = 0
        from caseops_api.services.production_safety import assert_case_tracking_supported

        for tracked_case in cases:
            try:
                with session.begin_nested():
                    _refresh_automatic_source_identity(
                        session, context=context, tracked_case=tracked_case
                    )
                    _require_search_ready_court_code(
                        provider=active_provider,
                        cnr_number=tracked_case.cnr_number,
                        court_code=tracked_case.court_code,
                        exact_case_search=True,
                    )
                    assert_case_tracking_supported(
                        session,
                        provider=active_provider.provider_key,
                        court_code=tracked_case.court_code,
                        court_name=tracked_case.court_name,
                    )
                    _release_legacy_transient_quarantine(tracked_case)
                    operation = _new_operation(
                        session,
                        context=context,
                        tracked_case=tracked_case,
                        operation_type="scheduled",
                        poll_run_id=run_id,
                    )
                    reservation_id = reserve_provider_spend_in_session(
                        session,
                        company_id=context.company.id,
                        actor_membership_id=None,
                        provider_key=active_provider.provider_key,
                        operation_key="case_tracking_scheduled_poll",
                        amount_minor=operation.cost_minor,
                    )
                    attempt = _capture_provider_attempt(
                        session,
                        context=context,
                        tracked_case=tracked_case,
                        operation=operation,
                        reservation_id=reservation_id,
                    )
                attempts.append(attempt)
            except CaseTrackingProviderError as exc:
                if _response_class(exc) != "concurrent_refresh":
                    raise
                concurrent_skips += 1
            except HTTPException:
                blocked_count += 1
        cached_results_by_op: dict[str, list[ProviderCaseSnapshot]] = {}
        if (
            not force
            and _ecourts_cache_enabled()
            and int(getattr(settings, "ecourtsindia_case_cache_ttl_seconds", 86400)) > 0
        ):
            last_checked_by_case = {c.id: c.last_provider_checked_at for c in cases}
            for attempt in attempts:
                if not attempt.cnr_number:
                    continue
                cached_snaps = _read_cached_provider_snapshots(
                    session,
                    provider_key=active_provider.provider_key,
                    resource_kind="case_detail",
                    cache_key=make_cache_key(
                        active_provider.provider_key, "case_detail", attempt.cnr_number
                    ),
                    min_validated_after=last_checked_by_case.get(attempt.tracked_case_id),
                )
                if cached_snaps:
                    cached_results_by_op[attempt.operation_id] = cached_snaps
        run.metadata_json = {**run_metadata, "attempted_count": len(attempts)}
        session.commit()

        # No ORM objects are inspected or mutated until all bounded transport
        # has returned. Even assigning a mapped counter would autobegin a session.
        bulk_snapshots: dict[str, list[ProviderCaseSnapshot]] = {}
        bulk_errors: dict[str, str] = {}
        bulk_costs: dict[str, int] = {}
        bulk_uncertain: set[str] = set()
        # The verification-fixture lookup above also contacted the provider.
        provider_call_count = fixture_call_count
        cnrs = list(
            dict.fromkeys(
                attempt.cnr_number
                for attempt in attempts
                if attempt.cnr_number and attempt.operation_id not in cached_results_by_op
            )
        )
        results_by_id: dict[str, list[ProviderCaseSnapshot]] = dict(cached_results_by_op)
        failures: dict[str, Exception] = {}
        window_closed = (
            enforce_window and not force and not case_tracking_window_state().inside_window
        )
        with case_tracking_transport_budget():
            if cnrs and not window_closed:
                try:
                    bulk_result = active_provider.refresh_cases(cnrs=cnrs)
                    provider_call_count += max(1, bulk_result.provider_call_count)
                    for snapshot in bulk_result.snapshots:
                        normalized = normalize_cnr(snapshot.cnr_number)
                        if normalized:
                            bulk_snapshots.setdefault(normalized, []).append(snapshot)
                    bulk_errors = {
                        normalize_cnr(cnr) or cnr: message
                        for cnr, message in bulk_result.errors.items()
                    }
                    bulk_costs = bulk_result.confirmed_cost_minor_by_cnr
                    bulk_uncertain = bulk_result.uncertain_charge_cnrs
                except Exception as exc:
                    provider_call_count += 1
                    failures.update(
                        {
                            attempt.operation_id: exc
                            for attempt in attempts
                            if attempt.cnr_number
                            and attempt.operation_id not in cached_results_by_op
                        }
                    )
            for attempt in attempts:
                if attempt.operation_id in failures or attempt.operation_id in cached_results_by_op:
                    continue
                try:
                    if window_closed or (
                        enforce_window
                        and not force
                        and not case_tracking_window_state().inside_window
                    ):
                        raise CaseTrackingProviderError(
                            "Refresh window closed before transport.",
                            response_class="window_closed",
                        )
                    if attempt.cnr_number:
                        error = bulk_errors.get(attempt.cnr_number)
                        if error:
                            classified = re.search(
                                r"\[(authentication|billing|case_not_found|parse_error|provider_error|provider_pending|rate_limit|timeout)\]$",
                                error,
                            )
                            raise CaseTrackingProviderError(
                                error,
                                response_class=classified.group(1)
                                if classified
                                else "provider_error",
                            )
                        results = bulk_snapshots.get(attempt.cnr_number, [])
                        if not results:
                            provider_call_count += 1
                            results = [active_provider.get_case_by_cnr(cnr=attempt.cnr_number)]
                    else:
                        provider_call_count += 1
                        results = active_provider.search_cases(
                            query=CaseSearchQuery(
                                case_number=attempt.search_case_number,
                                court_code=attempt.court_code,
                                court_name=attempt.court_name,
                                require_complete_results=True,
                            )
                        )
                    results_by_id[attempt.operation_id] = results
                except Exception as exc:
                    failures[attempt.operation_id] = exc

        checked_count = update_count = error_count = charged_case_count = charged_cost_minor = 0
        pending_count = 0
        for attempt in attempts:
            error = failures.get(attempt.operation_id)
            results = results_by_id.get(attempt.operation_id, [])
            served_from_cache = attempt.operation_id in cached_results_by_op
            confirmed_cost = 0 if served_from_cache else bulk_costs.get(attempt.cnr_number or "")
            try:
                _settle_provider_attempt(
                    session,
                    attempt,
                    context=context,
                    succeeded=bool(results),
                    error=error,
                    confirmed_cost_minor=confirmed_cost,
                    uncertain_charge=(
                        False if served_from_cache else attempt.cnr_number in bulk_uncertain
                    ),
                )
                confirmed_minor = (
                    0
                    if served_from_cache
                    else bulk_costs.get(
                        attempt.cnr_number or "", attempt.cost_minor if results else 0
                    )
                )
                if confirmed_minor:
                    charged_case_count += 1
                    charged_cost_minor += confirmed_minor
                current_context, tracked_case, operation = _resume_provider_attempt(
                    session, attempt
                )
            except HTTPException:
                _cancel_provider_attempt(session, attempt)
                error_count += 1
                continue
            except CaseTrackingProviderError:
                session.rollback()
                error_count += 1
                continue
            original_tracked_case = tracked_case
            try:
                if error is not None:
                    raise error
                snapshot = _validated_sync_snapshot(
                    tracked_case,
                    results,
                    identities=tuple(scope.identity for scope in attempt.hearing_scopes),
                    as_of=company_today(current_context.company, at=_now()),
                )
                with session.begin_nested():
                    tracked_case = _converge_snapshot_identity(
                        session,
                        context=current_context,
                        tracked_case=tracked_case,
                        operation=operation,
                        snapshot=snapshot,
                    )
                    _record_operation_snapshot(
                        session,
                        tracked_case=tracked_case,
                        operation=operation,
                        snapshot=snapshot,
                    )
                    created = apply_snapshot(
                        session,
                        context=current_context,
                        tracked_case=tracked_case,
                        snapshot=snapshot,
                        system_poll=True,
                    )
                checked_count += 1
                update_count += len(created)
                _complete_operation(
                    session,
                    tracked_case=tracked_case,
                    operation=operation,
                    created_update_count=len(created),
                )
                if not served_from_cache:
                    _write_cached_cnr_snapshot(
                        session,
                        provider_key=active_provider.provider_key,
                        snapshot=snapshot,
                    )
            except Exception as exc:
                _fail_operation(
                    session,
                    context=current_context,
                    tracked_case=original_tracked_case,
                    operation=operation,
                    exc=exc,
                )
                if _response_class(exc) == "provider_pending":
                    pending_count += 1
                else:
                    error_count += 1
            session.commit()
        run = session.get(TrackedCasePollRun, run_id)
        assert run is not None
        run.checked_count = checked_count
        run.update_count = update_count
        run.error_count = error_count
        run.blocked_count = blocked_count + identity_blocked_count
        run.provider_call_count = provider_call_count
        run.backlog_remaining_count = int(
            session.scalar(
                select(func.count(TrackedCase.id)).where(
                    TrackedCase.provider == active_provider.provider_key,
                    _eligible_tracked_case_predicate(company_id=context.company.id),
                    or_(
                        TrackedCase.next_provider_refresh_at.is_(None),
                        TrackedCase.next_provider_refresh_at <= _now(),
                        TrackedCase.last_response_class.in_(
                            tuple(_KNOWN_PROVIDER_RESPONSE_CLASSES)
                        ),
                    ),
                )
            )
            or 0
        )
        run.skipped_count = max(0, total_eligible - len(attempts))
        run.completed_at = _now()
        run.status = (
            "partial"
            if error_count or run.blocked_count or run.backlog_remaining_count
            else "completed"
        )
        run.metadata_json = {
            **dict(run.metadata_json or {}),
            "checked_count": run.checked_count,
            "update_count": run.update_count,
            "error_count": run.error_count,
            "skipped_count": run.skipped_count,
            "blocked_count": run.blocked_count,
            "identity_blocked_count": identity_blocked_count,
            "provider_call_count": run.provider_call_count,
            "backlog_remaining_count": run.backlog_remaining_count,
            "bulk_cnr_count": len(cnrs),
            "cache_hit_count": len(cached_results_by_op),
            "charged_case_count": charged_case_count,
            "charged_cost_minor": charged_cost_minor,
            "concurrent_refresh_skip_count": concurrent_skips,
            "provider_pending_count": pending_count,
        }
        session.add(run)
        record_from_context(
            session,
            context,
            action="case_tracking.poll_run",
            target_type="tracked_case_poll_run",
            target_id=run.id,
            metadata=dict(run.metadata_json or {}),
        )
        session.commit()
        runs.append(_poll_run_record(run))
    return runs


def _infer_practice_area_from_case_number(
    case_number: str | None, title: str | None = None
) -> str | None:
    sample = f"{case_number or ''} {title or ''}".upper()
    if any(tok in sample for tok in ("ARB", "OMP", "ARBITRATION", "O.M.P.")):
        return "Arbitration"
    if any(tok in sample for tok in ("COMM", "CS(COMM)", "COM.", "COMMERCIAL")):
        return "Commercial"
    if any(tok in sample for tok in ("CRL", "CRLP", "CRR", "BAIL", "CRIMINAL", "FIR")):
        return "Criminal"
    if any(tok in sample for tok in ("IB", "IBC", "CP(IB)", "INSOLVENCY", "NCLT", "NCLAT")):
        return "Insolvency"
    if any(tok in sample for tok in ("TM", "PATENT", "COPYRIGHT", "IP", "CS(COMM) IP")):
        return "Intellectual Property"
    if any(tok in sample for tok in ("TAX", "ITA", "GST", "CESTAT")):
        return "Tax"
    if any(tok in sample for tok in ("CC/", "CONSUMER", "NCDRC", "SCDRC", "DCDRC")):
        return "Consumer"
    if any(tok in sample for tok in ("MAT", "HMA", "FAMILY", "DIVORCE")):
        return "Family"
    if any(tok in sample for tok in ("CS", "OS", "RCA", "RFA", "WP", "SLP", "CIVIL")):
        return "Civil"
    return None


def _parse_iso_date_optional(value: object) -> date | None:
    if isinstance(value, date) and not isinstance(value, datetime):
        return value
    if isinstance(value, datetime):
        return value.date()
    if not isinstance(value, str):
        return None
    raw = value.strip()
    if not raw:
        return None
    for fmt in ("%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y", "%Y/%m/%d"):
        try:
            return datetime.strptime(raw[:10], fmt).date()
        except ValueError:
            continue
    return None


def _split_parties(parties: list[str] | None, title: str | None) -> tuple[str | None, str | None]:
    cleaned = [str(p).strip() for p in (parties or []) if str(p).strip()]
    if len(cleaned) >= 2:
        return cleaned[0][:255], cleaned[1][:255]
    if title:
        for sep in (" vs. ", " vs ", " v. ", " v ", " versus ", " VS. ", " VS ", " V. ", " V "):
            if sep in title:
                left, right = title.split(sep, 1)
                left_c = left.strip()[:255] or None
                right_c = right.strip()[:255] or None
                if left_c or right_c:
                    return left_c, right_c
    return (cleaned[0][:255] if cleaned else None), None


def _lookup_indexed_authority_for_case(
    session: Session,
    *,
    needle: str,
) -> AuthorityDocument | None:
    """Bounded, index-backed authority catalog lookup for eCourts fallback.

    Never combines an unindexed predicate with ``ORDER BY decision_date DESC``:
    on an 800K+ PostgreSQL corpus, an unindexed ``case_number ILIKE`` or bare
    ``title ILIKE`` with recency ordering forces a full recency scan that can
    exceed Cloud Run's 60 s statement timeout.
    """
    cleaned = needle.strip()
    if not cleaned:
        return None
    opts = (
        defer(AuthorityDocument.document_text),
        raiseload(AuthorityDocument.chunks),
    )

    def _pick_newest(rows: list[AuthorityDocument]) -> AuthorityDocument | None:
        if not rows:
            return None
        return max(
            rows,
            key=lambda doc: (doc.decision_date or date.min, doc.id),
        )

    # 1. Exact btree lookup on indexed citation columns (<1ms).
    exact_rows = list(
        session.scalars(
            select(AuthorityDocument)
            .options(*opts)
            .where(
                or_(
                    AuthorityDocument.case_reference == cleaned,
                    AuthorityDocument.neutral_citation == cleaned,
                )
            )
            .limit(10)
        )
    )
    if exact_rows:
        return _pick_newest(exact_rows)

    if len(cleaned) < 3:
        return None

    from caseops_api.services.authorities import (
        _escape_sql_like,
        _indexed_search_text,
        _is_postgresql_session,
    )

    pat = f"%{_escape_sql_like(cleaned)}%"
    needle_cf = cleaned.casefold()
    if _is_postgresql_session(session):
        # 2a. Indexed GIN trigram lookup on (case_reference || ' ' || neutral_citation)
        #     (ix_authority_documents_citation_trgm) — no SQL ORDER BY recency.
        citation_expr = _indexed_search_text(
            AuthorityDocument.case_reference,
            AuthorityDocument.neutral_citation,
        )
        cit_rows = list(
            session.scalars(
                select(AuthorityDocument)
                .options(*opts)
                .where(citation_expr.ilike(pat, escape="\\"))
                .limit(10)
            )
        )
        if cit_rows:
            return _pick_newest(cit_rows)

        # 2b. Indexed GIN trigram lookup on (parties_json || ' ' || title)
        #     (ix_authority_documents_party_trgm) — verify case/title match.
        party_title_expr = _indexed_search_text(
            AuthorityDocument.parties_json,
            AuthorityDocument.title,
        )
        title_rows = [
            doc
            for doc in session.scalars(
                select(AuthorityDocument)
                .options(*opts)
                .where(party_title_expr.ilike(pat, escape="\\"))
                .limit(10)
            )
            if needle_cf in (doc.title or "").casefold()
            or needle_cf in (doc.case_number or "").casefold()
            or needle_cf in (doc.case_reference or "").casefold()
        ]
        return _pick_newest(title_rows)

    # SQLite / local test fallback (bounded to 10 rows; never scans PG corpus).
    sqlite_rows = list(
        session.scalars(
            select(AuthorityDocument)
            .options(*opts)
            .where(
                or_(
                    AuthorityDocument.case_number.ilike(pat, escape="\\"),
                    AuthorityDocument.case_reference.ilike(pat, escape="\\"),
                    AuthorityDocument.title.ilike(pat, escape="\\"),
                )
            )
            .limit(10)
        )
    )
    return _pick_newest(sqlite_rows)


def lookup_matter_details_from_ecourts(
    session: Session,
    *,
    context: SessionContext,
    payload: MatterEcourtsLookupRequest,
    provider: CaseTrackingProvider | None = None,
    allow_live_provider: bool = True,
    allow_authority_catalog: bool = True,
) -> MatterEcourtsLookupResponse:
    """Fetch structured case details from eCourts India (with tracked-case and catalog fallbacks).

    BUG-005 (2026-12-21) & BUG-002 (2026-12-31): Powers one-click & automatic
    auto-populate in manual Matter creation and optional enrichment in Bulk
    Matter Import. Never bypasses official portal CAPTCHAs and always reports
    its exact source and provider readiness honestly.
    """
    raw_cnr = (payload.cnr_number or "").strip() or None
    norm_cnr = normalize_cnr(raw_cnr)
    raw_case = (payload.case_number or "").strip() or None
    norm_case = normalize_case_number(raw_case)
    raw_party = (getattr(payload, "party_name", None) or "").strip() or None
    court_name = (payload.court_name or "").strip() or None
    explicit_court_code = _normalize_court_code(payload.court_code)
    resolved_court_code = explicit_court_code or _resolve_court_code_for_name(
        session, court_name
    )
    # Only send 6-char eCourts establishment codes (e.g. DLND02) to /api/partner/search;
    # short aliases like "DLHC" do not match eCourtsIndia's courtCodes filter and cause 0 hits.
    provider_court_code = (
        resolved_court_code
        if resolved_court_code
        and (
            explicit_court_code is not None
            or re.fullmatch(r"[A-Z]{4}\d{2}", resolved_court_code)
        )
        else None
    )

    # 1. Check tenant-scoped TrackedCase cache first (zero external spend).
    tracked: TrackedCase | None = None
    if norm_cnr:
        tracked = session.scalar(
            select(TrackedCase)
            .where(
                TrackedCase.company_id == context.company.id,
                TrackedCase.normalized_cnr_number == norm_cnr,
            )
            .order_by(TrackedCase.updated_at.desc())
            .limit(1)
        )
    if tracked is None and norm_case:
        stmt = select(TrackedCase).where(
            TrackedCase.company_id == context.company.id,
            TrackedCase.normalized_case_number == norm_case,
        )
        if resolved_court_code:
            stmt = stmt.where(
                or_(
                    TrackedCase.court_code == resolved_court_code,
                    TrackedCase.court_code.is_(None),
                )
            )
        tracked = session.scalar(stmt.order_by(TrackedCase.updated_at.desc()).limit(1))

    if tracked is not None:
        meta = tracked.metadata_json if isinstance(tracked.metadata_json, dict) else {}
        client_name, opposing_party = _split_parties(tracked.party_names_json, tracked.case_title)
        judge_val = str(meta.get("judge_name") or meta.get("bench_name") or "").strip()[:255]
        court_num_val = str(
            meta.get("court_number") or meta.get("court_forum_number") or ""
        ).strip()[:120]
        filing_num_val = str(meta.get("filing_number") or "").strip()[:120]
        return MatterEcourtsLookupResponse(
            found=True,
            source="tracked_case_cache",
            provider_status="ok",
            message="Populated from your workspace's synced eCourts case record.",
            title=tracked.case_title or None,
            judge_name=judge_val or None,
            client_name=client_name,
            opposing_party=opposing_party,
            court_name=tracked.court_name or court_name,
            court_forum_number=court_num_val or None,
            item_number=str(meta.get("item_number") or "").strip()[:80] or None,
            practice_area=(
                str(meta.get("practice_area") or "").strip()[:120]
                or _infer_practice_area_from_case_number(tracked.case_number, tracked.case_title)
            ),
            next_hearing_on=tracked.next_hearing_on,
            cnr_number=tracked.cnr_number,
            case_number=tracked.case_number or raw_case,
            filing_number=filing_num_val or None,
            filing_date=_parse_iso_date_optional(meta.get("filing_date")),
        )

    # 2. Direct-First: check workspace synced official cause-list entries (zero external spend).
    from caseops_api.db.models import OfficialCauseListEntry, OfficialCauseListSnapshot

    cl_entry_pair: tuple[OfficialCauseListEntry, OfficialCauseListSnapshot] | None = None
    if norm_cnr or norm_case:
        cl_predicates = []
        if norm_cnr:
            cl_predicates.append(OfficialCauseListEntry.cnr_number.ilike(f"%{norm_cnr[-8:]}%"))
        if norm_case and raw_case:
            digit_tokens = re.findall(r"\d+", raw_case)
            non_year_tokens = [
                tok
                for tok in digit_tokens
                if not (len(tok) == 4 and tok[:2] in {"19", "20"})
            ]
            sql_tok = (
                non_year_tokens[0]
                if non_year_tokens
                else (digit_tokens[0] if digit_tokens else raw_case.strip()[:32])
            )
            escaped_tok = sql_tok.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
            if escaped_tok:
                cl_predicates.append(
                    OfficialCauseListEntry.case_number.ilike(f"%{escaped_tok}%", escape="\\")
                )

        cl_stmt = (
            select(OfficialCauseListEntry, OfficialCauseListSnapshot)
            .join(
                OfficialCauseListSnapshot,
                (OfficialCauseListSnapshot.id == OfficialCauseListEntry.snapshot_id)
                & (OfficialCauseListSnapshot.company_id == OfficialCauseListEntry.company_id),
            )
            .where(OfficialCauseListEntry.company_id == context.company.id)
        )
        if cl_predicates:
            cl_stmt = cl_stmt.where(or_(*cl_predicates))
        cl_stmt = cl_stmt.order_by(
            OfficialCauseListEntry.listing_date.desc(),
            OfficialCauseListEntry.updated_at.desc(),
        ).limit(200)

        for cand_entry, cand_snap in session.execute(cl_stmt).all():
            if norm_cnr and normalize_cnr(cand_entry.cnr_number) == norm_cnr:
                cl_entry_pair = (cand_entry, cand_snap)
                break
            if norm_case:
                cand_direct = normalize_case_number(cand_entry.case_number)
                composed_parts = " ".join(
                    p for p in [cand_entry.case_type, cand_entry.case_number] if p
                )
                if cand_entry.case_year and str(cand_entry.case_year) not in composed_parts:
                    composed_parts = f"{composed_parts}/{cand_entry.case_year}"
                cand_composed = normalize_case_number(composed_parts)
                if norm_case in {cand_direct, cand_composed}:
                    cl_entry_pair = (cand_entry, cand_snap)
                    break

    if cl_entry_pair is not None:
        cl_entry, cl_snap = cl_entry_pair
        client_name, opposing_party = _split_parties(None, cl_entry.case_title)
        formatted_case_no = (cl_entry.case_number or "").strip()
        if cl_entry.case_type and cl_entry.case_type.lower() not in formatted_case_no.lower():
            formatted_case_no = f"{cl_entry.case_type.strip()} {formatted_case_no}".strip()
        if cl_entry.case_year and str(cl_entry.case_year) not in formatted_case_no:
            formatted_case_no = f"{formatted_case_no}/{cl_entry.case_year}"
        return MatterEcourtsLookupResponse(
            found=True,
            source="official_cause_list",
            provider_status="skipped_direct_first",
            message=(
                "Populated directly from CaseOps's synced official cause-list archive "
                "(zero external vendor spend)."
            ),
            title=(cl_entry.case_title or "").strip()[:255] or None,
            judge_name=(cl_entry.judge_name or "").strip()[:255] or None,
            client_name=client_name,
            opposing_party=opposing_party,
            court_name=cl_snap.court_name or court_name,
            court_forum_number=(cl_entry.court_number or "").strip()[:120] or None,
            item_number=(cl_entry.item_number or "").strip()[:80] or None,
            practice_area=_infer_practice_area_from_case_number(
                formatted_case_no or cl_entry.case_number, cl_entry.case_title
            ),
            next_hearing_on=cl_entry.listing_date,
            cnr_number=normalize_cnr(cl_entry.cnr_number) or norm_cnr,
            case_number=formatted_case_no or raw_case,
            filing_number=None,
            filing_date=None,
        )

    # 3. Direct-First: check CaseOps's free indexed public judicial corpus (AWS Open Data S3
    # 25-HC + SCI judgments) BEFORE calling any optional paid vendor.
    auth_doc: AuthorityDocument | None = None
    if allow_authority_catalog and (raw_case or norm_cnr):
        needle = raw_case or norm_cnr or ""
        auth_doc = _lookup_indexed_authority_for_case(session, needle=needle)
    if auth_doc is not None:
        parties_list: list[str] = []
        if isinstance(auth_doc.parties_json, list):
            parties_list = [str(item) for item in auth_doc.parties_json if item]
        client_name, opposing_party = _split_parties(parties_list, auth_doc.title)
        matched_case_num = auth_doc.case_number or auth_doc.case_reference
        inferred_area = _infer_practice_area_from_case_number(matched_case_num, auth_doc.title)
        return MatterEcourtsLookupResponse(
            found=True,
            source="authority_catalog",
            provider_status="skipped_direct_first",
            message=(
                "Matched directly from CaseOps's free Indian court judgment corpus "
                "(zero external vendor spend)."
            ),
            title=auth_doc.title[:255] if auth_doc.title else None,
            judge_name=(auth_doc.bench_name or "").strip()[:255] or None,
            client_name=client_name,
            opposing_party=opposing_party,
            court_name=auth_doc.court_name or court_name,
            court_forum_number=None,
            item_number=None,
            practice_area=inferred_area,
            next_hearing_on=None,
            cnr_number=norm_cnr,
            case_number=matched_case_num or raw_case,
            filing_number=None,
            filing_date=None,
        )

    # 4. Optional paid fallback: query live configured eCourtsIndia provider ONLY when
    # direct TrackedCase, official cause-list, and public judicial corpus lookups missed.
    provider_status_reason = "provider_unconfigured"
    active_provider = provider if allow_live_provider else None
    if allow_live_provider and active_provider is None:
        try:
            status_resp = provider_status_response(session, context=context)
            if status_resp.enabled and status_resp.configured:
                active_provider = get_case_tracking_provider()
            else:
                provider_status_reason = status_resp.reason or "provider_unavailable"
        except Exception:  # noqa: BLE001
            provider_status_reason = "provider_unavailable"

    if active_provider is not None:
        try:
            search_resp = search_cases(
                session,
                context=context,
                payload=CaseTrackingSearchRequest(
                    query=raw_party if not norm_cnr and not raw_case else None,
                    cnr_number=norm_cnr,
                    case_number=None if norm_cnr else raw_case,
                    court_code=provider_court_code,
                    court_name=court_name,
                ),
                provider=active_provider,
                require_complete_results=False,
                required_capability="matters:create",
            )
            if search_resp.results:
                hit = search_resp.results[0]
                raw_meta = getattr(hit, "metadata", None)
                meta = dict(raw_meta) if isinstance(raw_meta, dict) else {}
                hit_cnr = normalize_cnr(hit.cnr_number) or norm_cnr
                # When a case-number/party search returns a 16-char CNR with sparse detail
                # fields, follow up with a cached CNR detail lookup to hydrate judge,
                # court number, filing date, filing number, and next hearing date.
                if (
                    not norm_cnr
                    and hit_cnr
                    and re.fullmatch(r"[A-Z]{4}\d{12}", hit_cnr)
                    and not (
                        meta.get("judge_name")
                        and meta.get("filing_date")
                        and meta.get("filing_number")
                        and hit.next_hearing_on
                    )
                ):
                    try:
                        detail_resp = search_cases(
                            session,
                            context=context,
                            payload=CaseTrackingSearchRequest(cnr_number=hit_cnr),
                            provider=active_provider,
                            require_complete_results=False,
                            required_capability="matters:create",
                        )
                        if detail_resp.results:
                            detail_hit = detail_resp.results[0]
                            detail_meta = (
                                dict(detail_hit.metadata)
                                if isinstance(getattr(detail_hit, "metadata", None), dict)
                                else {}
                            )
                            merged_meta = {**meta, **{k: v for k, v in detail_meta.items() if v}}
                            hit = detail_hit
                            meta = merged_meta
                    except Exception:  # noqa: BLE001
                        pass
                client_name, opposing_party = _split_parties(hit.party_names, hit.case_title)
                hit_judge = str(meta.get("judge_name") or meta.get("bench_name") or "").strip()[
                    :255
                ]
                hit_court_num = str(
                    meta.get("court_number") or meta.get("court_forum_number") or ""
                ).strip()[:120]
                hit_filing_num = str(meta.get("filing_number") or "").strip()[:120]
                return MatterEcourtsLookupResponse(
                    found=True,
                    source="ecourts_provider",
                    provider_status="ok",
                    message="Fetched live case details from eCourtsIndia.",
                    title=hit.case_title or None,
                    judge_name=hit_judge or None,
                    client_name=client_name,
                    opposing_party=opposing_party,
                    court_name=hit.court_name or court_name,
                    court_forum_number=hit_court_num or None,
                    item_number=str(meta.get("item_number") or "").strip()[:80] or None,
                    practice_area=(
                        str(meta.get("practice_area") or "").strip()[:120]
                        or _infer_practice_area_from_case_number(hit.case_number, hit.case_title)
                    ),
                    next_hearing_on=hit.next_hearing_on,
                    cnr_number=hit.cnr_number or norm_cnr,
                    case_number=hit.case_number or raw_case,
                    filing_number=hit_filing_num or None,
                    filing_date=_parse_iso_date_optional(meta.get("filing_date")),
                )
            provider_status_reason = "no_match"
        except HTTPException as exc:
            provider_status_reason = f"provider_http_{exc.status_code}"
        except Exception:  # noqa: BLE001
            provider_status_reason = "provider_error"

    return MatterEcourtsLookupResponse(
        found=False,
        source="unavailable",
        provider_status=provider_status_reason,
        message=(
            "No matching eCourts record found for that CNR or case number. "
            "You can enter the remaining matter details manually or use Assisted Official Capture."
            if provider_status_reason == "no_match"
            else (
                "No direct local/official match found and optional live fallback is disabled; "
                "enter details manually or use Assisted Official Capture."
            )
        ),
        cnr_number=norm_cnr,
        case_number=raw_case,
        court_name=court_name,
    )


def enrich_matter_from_ecourts_post_commit(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    provider: CaseTrackingProvider | None = None,
) -> bool:
    """Post-commit, lock-free eCourts enrichment for a newly created Matter (BUG-002).

    Runs strictly AFTER ``create_matter`` has committed and released all DB locks.
    Backfills ONLY blank fields on the Matter without clobbering user-supplied values
    and respects ``next_hearing_manual_lock``, ``paid_providers_blocked_for_request``,
    and shared eCourtsIndia cache.
    """
    from caseops_api.core.automated_test_context import paid_providers_blocked_for_request
    from caseops_api.services.paid_provider_safety import is_automated_qa_bot_company_slug

    try:
        matter = session.scalar(
            select(Matter).where(
                Matter.id == matter_id,
                Matter.company_id == context.company.id,
            )
        )
        if matter is None:
            return False
        norm_cnr = normalize_cnr(matter.cnr_number)
        has_valid_cnr = bool(norm_cnr and re.fullmatch(r"[A-Z]{4}\d{12}", norm_cnr))
        raw_case = (matter.case_number or "").strip() or None
        if not has_valid_cnr and not raw_case:
            return False
        needs_enrichment = not all(
            (
                (matter.judge_name or "").strip(),
                matter.filing_date is not None,
                (matter.filing_number or "").strip(),
                (matter.court_forum_number or "").strip(),
                matter.next_hearing_on is not None,
                (matter.opposing_party or "").strip(),
            )
        )
        if not needs_enrichment:
            return False
        allow_live = (
            provider is not None
            or (
                not paid_providers_blocked_for_request()
                and not is_automated_qa_bot_company_slug(context.company.slug)
            )
        )
        lookup = lookup_matter_details_from_ecourts(
            session,
            context=context,
            payload=MatterEcourtsLookupRequest(
                cnr_number=norm_cnr if has_valid_cnr else None,
                case_number=raw_case,
                court_name=matter.court_name,
            ),
            provider=provider,
            allow_live_provider=allow_live,
            allow_authority_catalog=False,
        )
        if not lookup.found:
            return False
        # Re-fetch Matter cleanly after any network call so we never hold stale ORM state.
        matter = session.scalar(
            select(Matter).where(
                Matter.id == matter_id,
                Matter.company_id == context.company.id,
            )
        )
        if matter is None or not matter_is_operational(matter):
            return False
        changed = False
        if lookup.judge_name and not (matter.judge_name or "").strip():
            matter.judge_name = lookup.judge_name[:255]
            changed = True
        if lookup.court_forum_number and not (matter.court_forum_number or "").strip():
            matter.court_forum_number = lookup.court_forum_number[:120]
            changed = True
        if lookup.item_number and not (matter.item_number or "").strip():
            matter.item_number = lookup.item_number[:80]
            changed = True
        if lookup.filing_date and matter.filing_date is None:
            matter.filing_date = lookup.filing_date
            changed = True
        if lookup.filing_number and not (matter.filing_number or "").strip():
            matter.filing_number = lookup.filing_number[:120]
            changed = True
        if lookup.opposing_party and not (matter.opposing_party or "").strip():
            matter.opposing_party = lookup.opposing_party[:255]
            changed = True
        if lookup.client_name and not (matter.client_name or "").strip():
            matter.client_name = lookup.client_name[:255]
            changed = True
        if lookup.cnr_number and not (matter.cnr_number or "").strip():
            matter.cnr_number = normalize_cnr(lookup.cnr_number)
            changed = True
        if lookup.case_number and not (matter.case_number or "").strip():
            matter.case_number = lookup.case_number[:120]
            changed = True
        if lookup.court_name and not (matter.court_name or "").strip():
            matter.court_name = lookup.court_name[:255]
            changed = True
        if (
            lookup.next_hearing_on is not None
            and matter.next_hearing_on is None
            and not getattr(matter, "next_hearing_manual_lock", False)
        ):
            apply_next_hearing_update(
                session,
                matter=matter,
                new_date=lookup.next_hearing_on,
                source="case_tracking",
                actor_membership_id=context.membership.id,
                context=context,
                source_ref_type="ecourts_auto_lookup",
                source_ref_id=matter.id,
                reason="matter_created_ecourts_enrichment",
                confidence_label="high",
                authoritative_automatic=True,
            )
            changed = True
        if changed:
            session.add(matter)
            session.commit()
        return changed
    except Exception:  # noqa: BLE001
        session.rollback()
        return False
