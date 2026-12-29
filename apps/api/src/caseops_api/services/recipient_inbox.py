"""Recipient-owned delivered alerts with bounded candidate work and fresh ACLs.

Pagination advances over at most 50 owned receipt candidates, including obsolete
receipts. It never scans history until a page fills. A page may therefore be
empty with a continuation. Only currently correlated, authorized source labels
are returned. Cursor contents are authenticated and encrypted.
"""

import base64
import hashlib
import hmac
import json
import re
from datetime import UTC, datetime

from cryptography.fernet import Fernet, InvalidToken
from fastapi import HTTPException
from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import aliased

from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    Company,
    CompanyMembership,
    HearingReminder,
    HearingReminderDeliveryIntent,
    InAppNotification,
    Matter,
    MatterHearing,
    NotificationDeliveryIntent,
    User,
)
from caseops_api.schemas.recipient_inbox import InboxPage, InboxRecord, InboxTarget
from caseops_api.services.assignment_memberships import lock_company_memberships_for_assignment
from caseops_api.services.audit import record_from_context
from caseops_api.services.capabilities import membership_has_capability
from caseops_api.services.in_app_notifications import current_receipt_targets
from caseops_api.services.matter_access import visible_matters_filter

CURSOR_TTL_SECONDS = 3600
MAX_CANDIDATES = 50
_REMINDER_SOURCE = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}:v1")
_CURSOR_FIELDS = {"v", "company", "member", "user", "view", "limit", "created", "id", "iat", "exp"}


def _utc(value):
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def _cursor_cipher():
    key = hmac.new(
        get_settings().auth_secret.encode(),
        b"caseops-recipient-inbox-cursor-v1",
        hashlib.sha256,
    ).digest()
    return Fernet(base64.urlsafe_b64encode(key))


def _cursor_scope(context, view, limit):
    return {
        "v": 1,
        "company": context.company.id,
        "member": context.membership.id,
        "user": context.user.id,
        "view": view,
        "limit": limit,
    }


def encode_inbox_cursor(context, view, limit, created_at, row_id, *, now=None):
    now = _utc(now or datetime.now(UTC))
    issued = int(now.timestamp())
    payload = {
        **_cursor_scope(context, view, limit),
        "created": _utc(created_at).isoformat(),
        "id": row_id,
        "iat": issued,
        "exp": issued + CURSOR_TTL_SECONDS,
    }
    return (
        _cursor_cipher()
        .encrypt_at_time(
            json.dumps(payload, sort_keys=True, separators=(",", ":")).encode(), issued
        )
        .decode("ascii")
    )


def decode_inbox_cursor(value, context, view, limit, *, now=None):
    """This clock is cursor-local; authentication JWT time is never changed."""
    now = _utc(now or datetime.now(UTC))
    try:
        if not isinstance(value, str) or not value or len(value) > 4000:
            raise ValueError
        payload = json.loads(
            _cursor_cipher().decrypt_at_time(
                value.encode("ascii"), CURSOR_TTL_SECONDS, int(now.timestamp())
            )
        )
        if not isinstance(payload, dict) or set(payload) != _CURSOR_FIELDS:
            raise ValueError
        if any(
            payload.get(key) != expected
            for key, expected in _cursor_scope(context, view, limit).items()
        ):
            raise ValueError
        if (
            type(payload["v"]) is not int
            or type(payload["limit"]) is not int
            or type(payload["iat"]) is not int
            or type(payload["exp"]) is not int
            or payload["exp"] - payload["iat"] != CURSOR_TTL_SECONDS
            or payload["iat"] > now.timestamp()
            or now.timestamp() >= payload["exp"]
        ):
            raise ValueError
        row_id = payload["id"]
        if (
            not isinstance(row_id, str)
            or not 1 <= len(row_id) <= 36
            or any(ord(ch) < 32 for ch in row_id)
        ):
            raise ValueError
        created = datetime.fromisoformat(payload["created"])
        if created.tzinfo is None or created.utcoffset() is None:
            raise ValueError
        return _utc(created), row_id
    except (InvalidToken, ValueError, TypeError, KeyError, UnicodeError, OverflowError) as exc:
        raise HTTPException(
            400, "Invalid notification continuation. Reload notifications."
        ) from exc


def recipient_candidate_statement(context, *, limit, after=None):
    """The recipient chronological index bounds membership before policy work."""
    statement = select(InAppNotification.id, InAppNotification.created_at).where(
        InAppNotification.company_id == context.company.id,
        InAppNotification.recipient_membership_id == context.membership.id,
    )
    if after is not None:
        created, row_id = after
        statement = statement.where(
            or_(
                InAppNotification.created_at < created,
                and_(InAppNotification.created_at == created, InAppNotification.id < row_id),
            )
        )
    return statement.order_by(
        InAppNotification.created_at.desc(), InAppNotification.id.desc()
    ).limit(limit + 1)


def receipt_link_statement(context, candidate_ids):
    """Seek two linked IDs, before policy; never count arbitrary link history."""
    if not candidate_ids or len(candidate_ids) > MAX_CANDIDATES:
        raise ValueError("Bounded receipt candidates required.")
    first_intent = aliased(NotificationDeliveryIntent, name="inbox_first_intent")
    second_intent = aliased(NotificationDeliveryIntent, name="inbox_second_intent")
    first = (
        select(first_intent.id)
        .where(
            first_intent.in_app_notification_id == InAppNotification.id,
        )
        .order_by(first_intent.id)
        .limit(1)
        .correlate(InAppNotification)
        .scalar_subquery()
    )
    second = (
        select(second_intent.id)
        .where(
            second_intent.in_app_notification_id == InAppNotification.id,
            second_intent.id > first,
        )
        .order_by(second_intent.id)
        .limit(1)
        .correlate(InAppNotification)
        .scalar_subquery()
    )
    return select(
        InAppNotification.id,
        first.label("first_id"),
        second.label("second_id"),
        func.substr(InAppNotification.source_id, 1, 40).label("bounded_source_id"),
        InAppNotification.source_type,
    ).where(
        InAppNotification.id.in_(candidate_ids),
        InAppNotification.company_id == context.company.id,
        InAppNotification.recipient_membership_id == context.membership.id,
    )


def matter_receipt_targets(session, *, context, candidate_ids, intent_ids, reminder_ids):
    """Actual delivered Matter hearing receipts, not generic unverified titles."""
    if (
        not reminder_ids
        or len(reminder_ids) > len(candidate_ids)
        or len(candidate_ids) > MAX_CANDIDATES
    ):
        raise ValueError("Bounded exact reminder candidates required.")
    # Fixed primary-key candidates before current policy. Keeping a tenant or
    # status filter inside this boundary lets a low estimate choose a broad
    # company/history index. The outer query still checks every current source,
    # tenant, recipient, lifecycle, delivery and parent-visibility predicate.
    candidates = (
        select(
            HearingReminder.id,
            HearingReminder.company_id,
            HearingReminder.hearing_id,
            HearingReminder.matter_id,
            HearingReminder.ip_docket_id,
            HearingReminder.recipient_membership_id,
            HearingReminder.channel,
            HearingReminder.scheduled_for,
            HearingReminder.status,
            HearingReminder.schedule_generation,
        )
        .where(HearingReminder.id.in_(reminder_ids))
        .order_by(HearingReminder.id)
        .limit(len(reminder_ids))
    )
    candidates = candidates.cte("inbox_exact_reminders").prefix_with(
        "MATERIALIZED", dialect="postgresql"
    )
    reminder = aliased(HearingReminder, candidates)
    newer = aliased(HearingReminder)
    # Seek the exact schedule PK from its canonical public source identity.
    # Keeping only `reminder.id || ':v1' = source_id` can instead inspect every
    # reminder generation for the hearing. These scalar checks are portable on
    # SQLite/PostgreSQL and bounded by the fixed 39-byte source shape.
    reminder_id = func.substr(InAppNotification.source_id, 1, 36)
    digits = func.replace(reminder_id, "-", "")
    nonhex = digits
    for digit in "0123456789abcdef":
        nonhex = func.replace(nonhex, digit, "")
    canonical_source = and_(
        func.length(InAppNotification.source_id) == 39,
        func.substr(InAppNotification.source_id, 37, 3) == ":v1",
        *(func.substr(reminder_id, position, 1) == "-" for position in (9, 14, 19, 24)),
        func.length(digits) == 32,
        nonhex == "",
    )
    return (
        select(InAppNotification.id, Matter.id, Matter.title)
        .join(
            NotificationDeliveryIntent,
            and_(
                NotificationDeliveryIntent.in_app_notification_id == InAppNotification.id,
                NotificationDeliveryIntent.company_id == InAppNotification.company_id,
                NotificationDeliveryIntent.recipient_membership_id
                == InAppNotification.recipient_membership_id,
                NotificationDeliveryIntent.source_id == InAppNotification.source_id,
                NotificationDeliveryIntent.source_type == InAppNotification.source_type,
                NotificationDeliveryIntent.event_type == InAppNotification.event_type,
                NotificationDeliveryIntent.matter_id == InAppNotification.matter_id,
            ),
        )
        .join(
            Matter,
            and_(Matter.id == InAppNotification.matter_id, Matter.company_id == context.company.id),
        )
        .join(
            MatterHearing,
            and_(
                MatterHearing.id == NotificationDeliveryIntent.schedule_source_id,
                MatterHearing.company_id == context.company.id,
                MatterHearing.matter_id == Matter.id,
                MatterHearing.ip_docket_id.is_(None),
            ),
        )
        .join(
            reminder,
            and_(
                reminder.id == reminder_id,
                reminder.id + ":v1" == InAppNotification.source_id,
                canonical_source,
                reminder.company_id == context.company.id,
                reminder.hearing_id == MatterHearing.id,
                reminder.matter_id == Matter.id,
                reminder.ip_docket_id.is_(None),
                reminder.recipient_membership_id == context.membership.id,
                reminder.channel == "in_app",
                reminder.scheduled_for == NotificationDeliveryIntent.scheduled_for,
            ),
        )
        .join(
            CompanyMembership,
            and_(
                CompanyMembership.id == InAppNotification.recipient_membership_id,
                CompanyMembership.company_id == context.company.id,
            ),
        )
        .join(User, User.id == CompanyMembership.user_id)
        .join(Company, Company.id == context.company.id)
        .where(
            InAppNotification.id.in_(candidate_ids),
            NotificationDeliveryIntent.id.in_(intent_ids),
            InAppNotification.company_id == context.company.id,
            InAppNotification.recipient_membership_id == context.membership.id,
            InAppNotification.status.in_(("unread", "read", "dismissed")),
            Company.is_active.is_(True),
            CompanyMembership.is_active.is_(True),
            User.id == context.user.id,
            User.is_active.is_(True),
            InAppNotification.source_type == "hearing_reminder",
            InAppNotification.event_type == "hearing_upcoming",
            NotificationDeliveryIntent.ip_docket_id.is_(None),
            NotificationDeliveryIntent.channel == "in_app",
            NotificationDeliveryIntent.status == "delivered",
            NotificationDeliveryIntent.delivered_at.is_not(None),
            NotificationDeliveryIntent.neutralized_at.is_(None),
            NotificationDeliveryIntent.superseded_by_intent_id.is_(None),
            NotificationDeliveryIntent.schedule_source_type == "matter_hearing",
            Matter.is_active.is_(True),
            Matter.status.in_(("intake", "active", "on_hold")),
            MatterHearing.status.not_in(("completed", "cancelled")),
            MatterHearing.cancelled_by_matter_disposal.is_(False),
            reminder.status.in_(("sent", "delivered")),
            select(HearingReminderDeliveryIntent.id)
            .where(
                HearingReminderDeliveryIntent.hearing_reminder_id == reminder.id,
                HearingReminderDeliveryIntent.intent_id == NotificationDeliveryIntent.id,
                HearingReminderDeliveryIntent.is_primary.is_(True),
            )
            .correlate(reminder, NotificationDeliveryIntent)
            .exists(),
            # A scalar LIMIT retains the parameterized generation seek. EXISTS
            # may decorrelate into an anti join that scans all older schedules.
            select(newer.schedule_generation)
            .where(
                newer.company_id == context.company.id,
                newer.hearing_id == MatterHearing.id,
                newer.schedule_generation > reminder.schedule_generation,
            )
            .order_by(newer.schedule_generation)
            .limit(1)
            .correlate(
                MatterHearing,
                reminder,
            )
            .scalar_subquery()
            .is_(None),
            visible_matters_filter(session, context=context),
        )
    )


_PUBLIC_COURT_INBOX_SOURCE_TYPES = ("official_cause_list", "display_board_alert")
_OPERATIONAL_INBOX_SOURCE_TYPES = frozenset(
    {
        "matter_task",
        "matter_deadline",
        "matter_attachment",
        "matter_draft",
        "matter_hearing",
        "matter_stay",
        "tracked_case_update",
        "tracked_case_provider_operation",
        "matter_invoice",
        "outside_counsel_task",
        "company_notice",
        "contract",
        "contract_obligation",
        "client_conflict_check",
        "client_kyc",
        "matter_intake",
        "ip_deadline",
        "ip_watch_hit",
        "ip_rule_version",
        "ip_renewal_term",
        "ip_foreign_associate_instruction",
        "billing_wallet",
        "saas_billing",
        "team_membership",
        "team_matter_bulk",
        "team_matter_grant",
        "matter_compliance_item",
        "matter_compliance_extraction_run",
        "data_operation_approval",
        "legal_hold",
        "matter_import",
        "legal_update_alert",
        "self_service_test",
    }
)


def causelist_receipt_targets(session, *, context, candidate_ids, intent_ids):
    """Actual delivered cause-list and live display-board Matter receipts with fresh ACLs."""
    if not candidate_ids or len(candidate_ids) > MAX_CANDIDATES or not intent_ids:
        raise ValueError("Bounded exact cause-list candidates required.")
    return (
        select(InAppNotification.id, Matter.id, Matter.title)
        .join(
            NotificationDeliveryIntent,
            and_(
                NotificationDeliveryIntent.in_app_notification_id == InAppNotification.id,
                NotificationDeliveryIntent.company_id == InAppNotification.company_id,
                NotificationDeliveryIntent.recipient_membership_id
                == InAppNotification.recipient_membership_id,
                NotificationDeliveryIntent.source_id == InAppNotification.source_id,
                NotificationDeliveryIntent.source_type == InAppNotification.source_type,
                NotificationDeliveryIntent.event_type == InAppNotification.event_type,
                NotificationDeliveryIntent.matter_id == InAppNotification.matter_id,
            ),
        )
        .join(
            Matter,
            and_(Matter.id == InAppNotification.matter_id, Matter.company_id == context.company.id),
        )
        .join(
            CompanyMembership,
            and_(
                CompanyMembership.id == InAppNotification.recipient_membership_id,
                CompanyMembership.company_id == context.company.id,
            ),
        )
        .join(User, User.id == CompanyMembership.user_id)
        .join(Company, Company.id == context.company.id)
        .where(
            InAppNotification.id.in_(candidate_ids),
            NotificationDeliveryIntent.id.in_(intent_ids),
            InAppNotification.company_id == context.company.id,
            InAppNotification.recipient_membership_id == context.membership.id,
            InAppNotification.status.in_(("unread", "read", "dismissed")),
            InAppNotification.source_type.in_(_PUBLIC_COURT_INBOX_SOURCE_TYPES),
            Company.is_active.is_(True),
            CompanyMembership.is_active.is_(True),
            User.id == context.user.id,
            User.is_active.is_(True),
            NotificationDeliveryIntent.ip_docket_id.is_(None),
            NotificationDeliveryIntent.channel == "in_app",
            NotificationDeliveryIntent.status == "delivered",
            NotificationDeliveryIntent.delivered_at.is_not(None),
            NotificationDeliveryIntent.neutralized_at.is_(None),
            NotificationDeliveryIntent.superseded_by_intent_id.is_(None),
            Matter.is_active.is_(True),
            Matter.status.in_(("intake", "active", "on_hold")),
            visible_matters_filter(session, context=context),
        )
    )


def operational_receipt_targets(session, *, context, candidate_ids, intent_ids):
    """Delivered operational alerts (matter-bound, IP-bound, or workspace-level) with fresh ACLs."""
    from caseops_api.db.models import IpDocketRecord
    from caseops_api.services.matter_access import visible_ip_dockets_filter

    if not candidate_ids or len(candidate_ids) > MAX_CANDIDATES or not intent_ids:
        raise ValueError("Bounded operational candidates required.")
    return (
        select(
            InAppNotification.id,
            InAppNotification.matter_id,
            Matter.title,
            NotificationDeliveryIntent.ip_docket_id,
            IpDocketRecord.title,
            Company.name,
        )
        .join(
            NotificationDeliveryIntent,
            and_(
                NotificationDeliveryIntent.in_app_notification_id == InAppNotification.id,
                NotificationDeliveryIntent.company_id == InAppNotification.company_id,
                NotificationDeliveryIntent.recipient_membership_id
                == InAppNotification.recipient_membership_id,
                NotificationDeliveryIntent.source_id == InAppNotification.source_id,
                NotificationDeliveryIntent.source_type == InAppNotification.source_type,
                NotificationDeliveryIntent.event_type == InAppNotification.event_type,
                NotificationDeliveryIntent.matter_id.is_not_distinct_from(
                    InAppNotification.matter_id
                ),
            ),
        )
        .outerjoin(
            Matter,
            and_(Matter.id == InAppNotification.matter_id, Matter.company_id == context.company.id),
        )
        .outerjoin(
            IpDocketRecord,
            and_(
                IpDocketRecord.id == NotificationDeliveryIntent.ip_docket_id,
                IpDocketRecord.company_id == context.company.id,
            ),
        )
        .join(
            CompanyMembership,
            and_(
                CompanyMembership.id == InAppNotification.recipient_membership_id,
                CompanyMembership.company_id == context.company.id,
            ),
        )
        .join(User, User.id == CompanyMembership.user_id)
        .join(Company, Company.id == context.company.id)
        .where(
            InAppNotification.id.in_(candidate_ids),
            NotificationDeliveryIntent.id.in_(intent_ids),
            InAppNotification.company_id == context.company.id,
            InAppNotification.recipient_membership_id == context.membership.id,
            InAppNotification.status.in_(("unread", "read", "dismissed")),
            Company.is_active.is_(True),
            CompanyMembership.is_active.is_(True),
            User.id == context.user.id,
            User.is_active.is_(True),
            NotificationDeliveryIntent.channel == "in_app",
            NotificationDeliveryIntent.status == "delivered",
            NotificationDeliveryIntent.delivered_at.is_not(None),
            NotificationDeliveryIntent.neutralized_at.is_(None),
            NotificationDeliveryIntent.superseded_by_intent_id.is_(None),
            or_(
                InAppNotification.matter_id.is_(None),
                and_(
                    Matter.id.is_not(None),
                    Matter.is_active.is_(True),
                    Matter.status.in_(("intake", "active", "on_hold")),
                    visible_matters_filter(session, context=context),
                ),
            ),
            or_(
                NotificationDeliveryIntent.ip_docket_id.is_(None),
                and_(
                    IpDocketRecord.id.is_not(None),
                    IpDocketRecord.is_active.is_(True),
                    IpDocketRecord.archived_by_matter_disposal.is_(False),
                    visible_ip_dockets_filter(session, context=context),
                ),
            ),
        )
    )


def _inbox_copy(source_type: str, raw_title: str | None, raw_body: str | None) -> tuple[str, str]:
    if source_type in _PUBLIC_COURT_INBOX_SOURCE_TYPES:
        title = (raw_title or "").strip()[:200] or (
            "Live display board alert"
            if source_type == "display_board_alert"
            else "Cause-list update"
        )
        body = (
            (raw_body or "").strip()[:480]
            or "Open the cause list to review listing coordinates."
        )
        return title, body
    if source_type == "hearing_reminder":
        return "Hearing reminder", "Open the current record to review its details."
    if source_type in _OPERATIONAL_INBOX_SOURCE_TYPES:
        title = (raw_title or "").strip()[:200] or "CaseOps alert"
        body = (raw_body or "").strip()[:480] or "Open this item in CaseOps to take action."
        return title, body
    return "IP renewal alert", "Open the current record to review its details."


def _build_inbox_record(
    *,
    note_id: str,
    status_value: str,
    created_at,
    read_at,
    source_type: str,
    source_id: str,
    event_type: str,
    raw_title: str | None,
    raw_body: str | None,
    metadata_json: dict | None,
    kind: str,
    target_id: str,
    label: str | None,
) -> InboxRecord:
    from caseops_api.services.notification_links import (
        build_public_action_url,
        resolve_notification_action_path,
    )

    title, body = _inbox_copy(source_type, raw_title, raw_body)
    action_path = resolve_notification_action_path(
        source_type=source_type,
        event_type=event_type,
        matter_id=target_id if kind == "matter" else None,
        ip_docket_id=target_id if kind == "ip_docket" else None,
        source_id=source_id,
        metadata=(metadata_json if isinstance(metadata_json, dict) else None),
    )
    action_url = build_public_action_url(action_path)
    return InboxRecord(
        id=note_id,
        title=title,
        body=body,
        status=status_value,
        created_at=_utc(created_at),
        read_at=_utc(read_at) if read_at is not None else None,
        target=InboxTarget(kind=kind, id=target_id),
        target_label=label,
        action_path=action_path,
        action_url=action_url,
        event_type=event_type,
    )


_DIRECT_IN_APP_INBOX_SOURCE_TYPES = frozenset(
    {
        "team_membership",
        "team_matter_bulk",
        "team_matter_grant",
        "matter_invoice",
        "outside_counsel_task",
        "document_processing",
    }
)


def direct_receipt_targets(session, *, context, candidate_ids):
    """Direct in-app team/OC/invoice receipts (no delivery intent row) with fresh ACLs."""
    if not candidate_ids or len(candidate_ids) > MAX_CANDIDATES:
        raise ValueError("Bounded direct receipt candidates required.")
    return (
        select(
            InAppNotification.id,
            InAppNotification.matter_id,
            Matter.title,
            Company.name,
        )
        .outerjoin(
            Matter,
            and_(Matter.id == InAppNotification.matter_id, Matter.company_id == context.company.id),
        )
        .join(
            CompanyMembership,
            and_(
                CompanyMembership.id == InAppNotification.recipient_membership_id,
                CompanyMembership.company_id == context.company.id,
            ),
        )
        .join(User, User.id == CompanyMembership.user_id)
        .join(Company, Company.id == context.company.id)
        .where(
            InAppNotification.id.in_(candidate_ids),
            InAppNotification.company_id == context.company.id,
            InAppNotification.recipient_membership_id == context.membership.id,
            InAppNotification.status.in_(("unread", "read", "dismissed")),
            InAppNotification.source_type.in_(_DIRECT_IN_APP_INBOX_SOURCE_TYPES),
            Company.is_active.is_(True),
            CompanyMembership.is_active.is_(True),
            User.id == context.user.id,
            User.is_active.is_(True),
            or_(
                InAppNotification.matter_id.is_(None),
                and_(
                    Matter.id.is_not(None),
                    Matter.is_active.is_(True),
                    Matter.status.in_(("intake", "active", "on_hold")),
                    visible_matters_filter(session, context=context),
                ),
            ),
        )
    )


def eligible_inbox_targets(session, context, candidate_ids):
    links = list(session.execute(receipt_link_statement(context, candidate_ids)))
    # More than one linked intent is an ambiguous receipt, even if only one
    # would pass a later source filter. No body/target is selected arbitrarily.
    sole = {row.id: row.first_id for row in links if row.first_id and row.second_id is None}
    direct_ids = tuple(
        row.id
        for row in links
        if row.first_id is None and row.source_type in _DIRECT_IN_APP_INBOX_SOURCE_TYPES
    )
    if not sole and not direct_ids:
        return {}
    ids, intents = tuple(sole), tuple(sole.values())
    # This bounded hint narrows only the PK candidate read. It grants no
    # authority: the SQL below rechecks the complete original source binding.
    reminder_ids = tuple(
        sorted(
            {
                row.bounded_source_id[:36]
                for row in links
                if row.id in sole and _REMINDER_SOURCE.fullmatch(row.bounded_source_id or "")
            }
        )
    )
    rows = (
        [
            (row[0], "matter", row[1], row[2])
            for row in session.execute(
                matter_receipt_targets(
                    session,
                    context=context,
                    candidate_ids=ids,
                    intent_ids=intents,
                    reminder_ids=reminder_ids,
                )
            )
        ]
        if reminder_ids
        else []
    )
    causelist_ids = tuple(
        row.id
        for row in links
        if row.id in sole and row.source_type in _PUBLIC_COURT_INBOX_SOURCE_TYPES
    )
    matched_causelist_ids: set[str] = set()
    if causelist_ids:
        causelist_intents = tuple(sole[cid] for cid in causelist_ids)
        for row in session.execute(
            causelist_receipt_targets(
                session,
                context=context,
                candidate_ids=causelist_ids,
                intent_ids=causelist_intents,
            )
        ):
            matched_causelist_ids.add(row[0])
            rows.append((row[0], "matter", row[1], row[2]))
    unmatched_causelist_ids = tuple(
        cid for cid in causelist_ids if cid not in matched_causelist_ids
    )
    operational_ids = tuple(
        row.id
        for row in links
        if row.id in sole and row.source_type in _OPERATIONAL_INBOX_SOURCE_TYPES
    ) + unmatched_causelist_ids
    if operational_ids:
        operational_intents = tuple(sole[oid] for oid in operational_ids)
        can_read_ip = membership_has_capability(session, context.membership, "ip:read")
        for row in session.execute(
            operational_receipt_targets(
                session,
                context=context,
                candidate_ids=operational_ids,
                intent_ids=operational_intents,
            )
        ):
            note_id, matter_id, matter_title, docket_id, docket_title, company_name = row
            if matter_id:
                rows.append((note_id, "matter", matter_id, matter_title))
            elif docket_id:
                if can_read_ip:
                    rows.append((note_id, "ip_docket", docket_id, docket_title or company_name))
            else:
                rows.append((note_id, "workspace", context.company.id, company_name))
    if direct_ids:
        for row in session.execute(
            direct_receipt_targets(session, context=context, candidate_ids=direct_ids)
        ):
            note_id, matter_id, matter_title, company_name = row
            if matter_id:
                rows.append((note_id, "matter", matter_id, matter_title))
            else:
                rows.append((note_id, "workspace", context.company.id, company_name))
    if ids and membership_has_capability(session, context.membership, "ip:read"):
        rows.extend(
            (row[0], "ip_docket", row[1], row[2])
            for row in session.execute(
                current_receipt_targets(
                    session, context=context, candidate_ids=ids, intent_ids=intents
                )
            )
        )
    counts = {}
    for row in rows:
        counts[row[0]] = counts.get(row[0], 0) + 1
    return {row[0]: (row[1], row[2], row[3]) for row in rows if counts[row[0]] == 1}


def list_recipient_inbox(session, *, context, view="active", limit=25, cursor=None):
    if (
        view not in {"active", "dismissed"}
        or type(limit) is not int
        or not 1 <= limit <= MAX_CANDIDATES
    ):
        raise HTTPException(422, "Invalid notification page bounds.")
    after = decode_inbox_cursor(cursor, context, view, limit) if cursor is not None else None
    candidates = list(
        session.execute(recipient_candidate_statement(context, limit=limit, after=after))
    )
    page = candidates[:limit]
    targets = (
        eligible_inbox_targets(session, context, tuple(row.id for row in page)) if page else {}
    )
    items = []
    if targets:
        records = {
            row.id: row
            for row in session.execute(
                select(
                    InAppNotification.id,
                    InAppNotification.status,
                    InAppNotification.created_at,
                    InAppNotification.read_at,
                    InAppNotification.source_type,
                    InAppNotification.source_id,
                    InAppNotification.event_type,
                    InAppNotification.title,
                    InAppNotification.body,
                    InAppNotification.metadata_json,
                ).where(
                    InAppNotification.id.in_(tuple(targets)),
                    InAppNotification.company_id == context.company.id,
                    InAppNotification.recipient_membership_id == context.membership.id,
                )
            )
        }
        for candidate in page:
            record = records.get(candidate.id)
            if record is None or (record.status == "dismissed") != (view == "dismissed"):
                continue
            if record.status not in {"unread", "read", "dismissed"}:
                continue
            kind, target_id, label = targets[candidate.id]
            items.append(
                _build_inbox_record(
                    note_id=record.id,
                    status_value=record.status,
                    created_at=record.created_at,
                    read_at=record.read_at,
                    source_type=record.source_type,
                    source_id=record.source_id,
                    event_type=record.event_type,
                    raw_title=record.title,
                    raw_body=record.body,
                    metadata_json=record.metadata_json,
                    kind=kind,
                    target_id=target_id,
                    label=label,
                )
            )
    more = len(candidates) > limit
    return InboxPage(
        items=items,
        next_cursor=encode_inbox_cursor(context, view, limit, page[-1].created_at, page[-1].id)
        if more
        else None,
        history_exhausted=not more,
    )


def _one_inbox_record(session, context, notification_id):
    target = eligible_inbox_targets(session, context, (notification_id,)).get(notification_id)
    note = (
        session.scalar(
            select(InAppNotification)
            .where(
                InAppNotification.id == notification_id,
                InAppNotification.company_id == context.company.id,
                InAppNotification.recipient_membership_id == context.membership.id,
            )
            .execution_options(populate_existing=True)
        )
        if target
        else None
    )
    if note is None:
        raise HTTPException(404, "Notification not found.")
    kind, target_id, label = target
    return _build_inbox_record(
        note_id=note.id,
        status_value=note.status,
        created_at=note.created_at,
        read_at=note.read_at,
        source_type=note.source_type,
        source_id=note.source_id,
        event_type=note.event_type,
        raw_title=note.title,
        raw_body=note.body,
        metadata_json=note.metadata_json,
        kind=kind,
        target_id=target_id,
        label=label,
    )


def update_inbox_record(session, *, context, notification_id, payload):
    """Change only this recipient's receipt, under the canonical parent fence."""
    from caseops_api.services.in_app_notifications import update_recipient_notification
    from caseops_api.services.matters import _get_matter_model

    current = _one_inbox_record(session, context, notification_id)
    if current.target.kind == "ip_docket":
        from caseops_api.services.ip_docket_access import _docket_or_404

        memberships = lock_company_memberships_for_assignment(
            session,
            company_id=context.company.id,
            membership_ids={context.membership.id},
        )
        actor = memberships.get(context.membership.id)
        if actor is None or not actor.is_active or actor.user is None or not actor.user.is_active:
            raise HTTPException(403, "An active membership is required.")
        context.membership, context.user = actor, actor.user

        _docket_or_404(
            session,
            context=context,
            docket_id=current.target.id,
            for_update=True,
            required_capability="ip:read",
        )
        # Hold the receipt through the global sole-link check and canonical
        # mutation. A second, even ineligible, link must not be ignored by the
        # narrower per-docket reader and discovered only after the commit.
        note = session.scalar(
            select(InAppNotification)
            .where(
                InAppNotification.id == notification_id,
                InAppNotification.company_id == context.company.id,
                InAppNotification.recipient_membership_id == context.membership.id,
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if note is None or eligible_inbox_targets(session, context, (notification_id,)).get(
            notification_id
        ) != (current.target.kind, current.target.id, current.target_label):
            raise HTTPException(404, "Notification not found.")
        if note.source_type in {
            "ip_portfolio_renewal_occurrence",
            "ip_trademark_particular_version",
            "hearing_reminder",
        }:
            update_recipient_notification(
                session,
                context=context,
                docket_id=current.target.id,
                notification_id=notification_id,
                payload=payload,
            )
            return _one_inbox_record(session, context, notification_id)
        if note.status != payload.status:
            if note.status != payload.expected_status:
                raise HTTPException(409, "Notification changed. Reload its current state.")
            before = note.status
            note.status = payload.status
            if payload.status == "read" and note.read_at is None:
                note.read_at = datetime.now(UTC)
            record_from_context(
                session,
                context,
                action="in_app_notification.status_changed",
                target_type="in_app_notification",
                target_id=note.id,
                ip_docket_id=current.target.id,
                metadata={"before": before, "after": note.status},
            )
            session.commit()
        return _one_inbox_record(session, context, notification_id)

    # Read access is sufficient to manage an owned receipt. No Matter-write,
    # staff, founder or other tenant authority is fabricated for this action.
    memberships = lock_company_memberships_for_assignment(
        session,
        company_id=context.company.id,
        membership_ids={context.membership.id},
    )
    actor = memberships.get(context.membership.id)
    if actor is None or not actor.is_active or actor.user is None or not actor.user.is_active:
        raise HTTPException(403, "An active membership is required.")
    context.membership, context.user = actor, actor.user
    if current.target.kind == "matter":
        _get_matter_model(
            session,
            context=context,
            matter_id=current.target.id,
            lock_for_update=True,
            load_locked_children=False,
            commit_access_denial=False,
            required_access_level="view",
        )
    note = session.scalar(
        select(InAppNotification)
        .where(
            InAppNotification.id == notification_id,
            InAppNotification.company_id == context.company.id,
            InAppNotification.recipient_membership_id == context.membership.id,
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if note is None or eligible_inbox_targets(session, context, (notification_id,)).get(
        notification_id
    ) != (current.target.kind, current.target.id, current.target_label):
        raise HTTPException(404, "Notification not found.")
    if note.status != payload.status:
        if note.status != payload.expected_status:
            raise HTTPException(409, "Notification changed. Reload its current state.")
        before = note.status
        note.status = payload.status
        if payload.status == "read" and note.read_at is None:
            note.read_at = datetime.now(UTC)
        record_from_context(
            session,
            context,
            action="in_app_notification.status_changed",
            target_type="in_app_notification",
            target_id=note.id,
            matter_id=current.target.id if current.target.kind == "matter" else None,
            metadata={"before": before, "after": note.status},
        )
        session.add(note)
        session.commit()
    return _one_inbox_record(session, context, notification_id)
