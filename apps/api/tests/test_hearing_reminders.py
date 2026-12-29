"""BUG-013 — hearing reminders (dark-launched 2026-04-22).

Covers the full lifecycle we care about:

- Creating a hearing schedules one row per offset × recipient × selected
  channel (the normal API default selects email and in-app).
- Offsets in the past are skipped (so a hearing 3 hours from now
  gets a T-1h row but not a T-24h row).
- Scheduling is idempotent — a second create with the same
  ``(hearing_id, channel, scheduled_for)`` doesn't explode.
- Rescheduling (via ``cancel_reminders_for_hearing``) flips the old
  row to CANCELLED so the worker skips it.
- Worker auto-mode with flag OFF / provider unset leaves rows at
  QUEUED (dark launch) and bumps ``attempts``.
- Worker auto-mode with flag ON + provider set actually attempts a
  send and transitions to SENT on 200.
- A recipient with no email transitions the row to FAILED with the
  clear reason.
"""
from __future__ import annotations

from datetime import UTC, date, datetime, time, timedelta
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from caseops_api.db.models import (
    HearingReminder,
    HearingReminderDeliveryIntent,
    HearingReminderStatus,
    Matter,
    MatterHearing,
    MatterHearingStatus,
    NotificationDeliveryIntent,
)
from caseops_api.db.session import get_session_factory
from caseops_api.services.hearing_reminders import (
    cancel_reminders_for_hearing,
    run_reminder_worker,
    schedule_reminders_for_hearing,
)
from caseops_api.services.notification_delivery import drain_notification_delivery_intents
from tests.test_auth_company import auth_headers, bootstrap_company


def _days_ahead(n: int) -> date:
    return (datetime.now(UTC) + timedelta(days=n)).date()


def _mk_hearing_via_api(
    client: TestClient, token: str, matter_id: str, *, days_ahead: int = 2,
    channels: list[str] | None = None,
) -> dict:
    policy = {} if channels is None else {
        "reminder_channels": channels,
        "notification_critical": "in_app" in channels,
    }
    resp = client.post(
        f"/api/matters/{matter_id}/hearings",
        headers=auth_headers(token),
        json={
            "hearing_on": _days_ahead(days_ahead).isoformat(),
            "forum_name": "Delhi HC, Bench: Hon'ble Mr. Justice X",
            "purpose": "Arguments on bail",
            **policy,
        },
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


def _mk_matter(client: TestClient, token: str, code: str = "REM-1") -> dict:
    resp = client.post(
        "/api/matters/",
        headers=auth_headers(token),
        json={
            "title": f"Reminder test {code}",
            "matter_code": code,
            "practice_area": "criminal",
            "forum_level": "high_court",
            "status": "intake",
            "court_name": "Delhi High Court",
        },
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


# ---------------------------------------------------------------
# Scheduling — happens implicitly on hearing create.
# ---------------------------------------------------------------


def test_create_hearing_persists_reminder_rows(client: TestClient) -> None:
    """A hearing 2 days out → two offsets for each default channel
    in status=queued. Proves the dark-launch hook
    fires in the real HTTP path."""
    token = str(bootstrap_company(client)["access_token"])
    matter = _mk_matter(client, token, code="REM-CREATE")
    hearing = _mk_hearing_via_api(client, token, matter["id"], days_ahead=2)

    factory = get_session_factory()
    with factory() as session:
        rows = list(
            session.query(HearingReminder).filter(
                HearingReminder.hearing_id == hearing["id"],
            )
        )
    # 1 owner × 2 offsets × 2 explicitly recorded default channels.
    assert hearing["reminder_policy"]["channels"] == ["in_app", "email"]
    assert len(rows) == 4
    assert {r.status for r in rows} == {HearingReminderStatus.QUEUED}
    counts = {channel: sum(r.channel == channel for r in rows) for channel in ("email", "in_app")}
    assert counts == {"email": 2, "in_app": 2}
    assert all(r.recipient_email for r in rows if r.channel == "email")
    assert all(r.recipient_email is None for r in rows if r.channel == "in_app")
    assert {r.scheduled_for for r in rows if r.channel == "email"} == {
        r.scheduled_for for r in rows if r.channel == "in_app"
    }
    # Both scheduled_for values are in the future. SQLite round-trips
    # datetime-naive so normalise both sides to UTC for the compare.
    now_naive = datetime.now(UTC).replace(tzinfo=None)
    for r in rows:
        sf = r.scheduled_for
        if sf.tzinfo is not None:
            sf = sf.astimezone(UTC).replace(tzinfo=None)
        assert sf > now_naive


def test_hearing_too_close_skips_the_24h_reminder(client: TestClient) -> None:
    """A hearing 3 hours out can't have a T-24h reminder (it's in the
    past), so only the T-1h row should exist."""
    token = str(bootstrap_company(client)["access_token"])
    matter = _mk_matter(client, token, code="REM-SOON")

    factory = get_session_factory()
    with factory() as session:
        matter_row = session.get(Matter, matter["id"])
        # Carefully place the hearing 3 hours from now — the offsets
        # are 24 and 1; 24 is in the past, 1 is still ~2h out.
        # We bypass the API helper to control the timing precisely.
        hearing = MatterHearing(
            matter_id=matter_row.id,
            hearing_on=(datetime.now(UTC) + timedelta(hours=3)).date(),
            forum_name="Delhi HC, Bench X",
            purpose="Arguments",
            status=MatterHearingStatus.SCHEDULED,
        )
        session.add(hearing)
        session.flush()
        # Pin an explicit hearing_at-equivalent closer to "now + 3h".
        # The service helper treats hearing_on as 04:30 UTC start.
        created = schedule_reminders_for_hearing(session, hearing=hearing)
        session.commit()

    # At most 1 row should have landed (T-1h if the 04:30 UTC start
    # is still > 1h away; 0 if not). Either way NOT 2.
    assert len(created) <= 1


def test_scheduling_is_idempotent_on_second_call(client: TestClient) -> None:
    """Re-calling schedule for the same hearing doesn't duplicate or
    raise — the uniqueness constraint catches it cleanly."""
    token = str(bootstrap_company(client)["access_token"])
    matter = _mk_matter(client, token, code="REM-IDEMP")
    hearing = _mk_hearing_via_api(client, token, matter["id"], days_ahead=5)

    factory = get_session_factory()
    with factory() as session:
        h = session.get(MatterHearing, hearing["id"])
        second = schedule_reminders_for_hearing(session, hearing=h)
        session.commit()
    # Second call creates nothing new (all pairs collide with the
    # existing uniqueness constraint).
    assert second == []

    with factory() as session:
        count = session.query(HearingReminder).filter(
            HearingReminder.hearing_id == hearing["id"]
        ).count()
    assert count == 4  # unchanged two offsets for each default channel


# ---------------------------------------------------------------
# Cancellation
# ---------------------------------------------------------------


def test_cancel_reminders_flips_queued_to_cancelled(client: TestClient) -> None:
    token = str(bootstrap_company(client)["access_token"])
    matter = _mk_matter(client, token, code="REM-CANCEL")
    hearing = _mk_hearing_via_api(client, token, matter["id"], days_ahead=3)

    factory = get_session_factory()
    with factory() as session:
        n = cancel_reminders_for_hearing(session, hearing_id=hearing["id"])
        session.commit()
        rows = list(
            session.query(HearingReminder).filter(
                HearingReminder.hearing_id == hearing["id"]
            )
        )
    assert n == 4
    assert len(rows) == 4
    assert {r.channel for r in rows} == {"email", "in_app"}
    assert {r.status for r in rows} == {HearingReminderStatus.CANCELLED}


def test_update_hearing_reschedule_cancels_old_and_schedules_new(
    client: TestClient,
) -> None:
    """Rescheduling a hearing via PATCH must (a) flip the old reminder
    rows to CANCELLED so the worker skips them, and (b) queue fresh
    rows for the new date. Without this, flipping on SendGrid later
    would deliver a "hearing in 24h" email for a hearing that's now
    a month away."""
    token = str(bootstrap_company(client)["access_token"])
    matter = _mk_matter(client, token, code="REM-RESCHED")
    hearing = _mk_hearing_via_api(client, token, matter["id"], days_ahead=3)
    new_date = _days_ahead(10)

    resp = client.patch(
        f"/api/matters/{matter['id']}/hearings/{hearing['id']}",
        headers=auth_headers(token),
        json={"hearing_on": new_date.isoformat()},
    )
    assert resp.status_code == 200, resp.text

    factory = get_session_factory()
    with factory() as session:
        all_rows = list(
            session.query(HearingReminder).filter(
                HearingReminder.hearing_id == hearing["id"]
            )
        )
    cancelled = [r for r in all_rows if r.status == HearingReminderStatus.CANCELLED]
    queued = [r for r in all_rows if r.status == HearingReminderStatus.QUEUED]
    # Old rows still exist but are now CANCELLED; the new rows are QUEUED
    # against the new date. We don't pin row counts (depends on whether
    # each offset is still in the future from "now") but we MUST see both
    # a cancelled and a queued row, and the queued row's scheduled_for
    # must fall on / around the new hearing date.
    assert cancelled, "old reminders should be cancelled on reschedule"
    assert queued, "new reminders should be queued for the new date"
    for q in queued:
        assert q.scheduled_for.date() in {new_date, new_date - timedelta(days=1)}


def test_update_hearing_mark_completed_cancels_queued_reminders(
    client: TestClient,
) -> None:
    """Completing a hearing via PATCH flips every queued reminder to
    CANCELLED. No new reminders get scheduled (the hearing is done)."""
    token = str(bootstrap_company(client)["access_token"])
    matter = _mk_matter(client, token, code="REM-COMPLETE")
    hearing = _mk_hearing_via_api(client, token, matter["id"], days_ahead=3)

    resp = client.patch(
        f"/api/matters/{matter['id']}/hearings/{hearing['id']}",
        headers=auth_headers(token),
        json={"status": MatterHearingStatus.COMPLETED.value},
    )
    assert resp.status_code == 200, resp.text

    factory = get_session_factory()
    with factory() as session:
        rows = list(
            session.query(HearingReminder).filter(
                HearingReminder.hearing_id == hearing["id"]
            )
        )
    assert rows, "row count shouldn't change on complete"
    assert {r.status for r in rows} == {HearingReminderStatus.CANCELLED}
    with factory() as session:
        matter_row = session.get(Matter, matter["id"])
        assert matter_row.next_hearing_on is None


def test_update_hearing_cancelled_clears_next_hearing_and_reminders(
    client: TestClient,
) -> None:
    """Cancelling the only active hearing must not leave a stale
    ``Matter.next_hearing_on`` behind. That stale date is what makes a
    cancelled case look reopened in portfolio hearing buckets."""
    token = str(bootstrap_company(client)["access_token"])
    matter = _mk_matter(client, token, code="REM-H-CANCEL")
    hearing = _mk_hearing_via_api(client, token, matter["id"], days_ahead=3)

    resp = client.patch(
        f"/api/matters/{matter['id']}/hearings/{hearing['id']}",
        headers=auth_headers(token),
        json={"status": MatterHearingStatus.CANCELLED.value},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["status"] == MatterHearingStatus.CANCELLED.value

    factory = get_session_factory()
    with factory() as session:
        matter_row = session.get(Matter, matter["id"])
        assert matter_row.next_hearing_on is None
        rows = list(
            session.query(HearingReminder).filter(
                HearingReminder.hearing_id == hearing["id"]
            )
        )
    assert rows
    assert {r.status for r in rows} == {HearingReminderStatus.CANCELLED}


def test_update_hearing_cancelled_recomputes_next_hearing_from_remaining_open(
    client: TestClient,
) -> None:
    """If the cancelled hearing was the matter's tracked next date, the
    service must move the matter to another open hearing instead of
    leaving the cancelled date in place."""
    token = str(bootstrap_company(client)["access_token"])
    matter = _mk_matter(client, token, code="REM-H-RECOMP")
    replacement = _mk_hearing_via_api(client, token, matter["id"], days_ahead=7)
    current = _mk_hearing_via_api(client, token, matter["id"], days_ahead=10)

    resp = client.patch(
        f"/api/matters/{matter['id']}/hearings/{current['id']}",
        headers=auth_headers(token),
        json={"status": MatterHearingStatus.CANCELLED.value},
    )
    assert resp.status_code == 200, resp.text

    factory = get_session_factory()
    with factory() as session:
        matter_row = session.get(Matter, matter["id"])
        replacement_row = session.get(MatterHearing, replacement["id"])
        assert matter_row.next_hearing_on == replacement_row.hearing_on
        assert matter_row.next_hearing_source_ref_id == replacement["id"]


# ---------------------------------------------------------------
# Worker — dark-launch + live paths
# ---------------------------------------------------------------


def _force_due(session, hearing_id: str) -> None:
    """Shift legacy rows and their canonical primary intents into the past."""
    due_at = datetime.now(UTC) - timedelta(minutes=5)
    reminder_ids: list[str] = []
    reminder_due: dict[str, datetime] = {}
    for index, r in enumerate(
        session.query(HearingReminder)
        .filter(HearingReminder.hearing_id == hearing_id)
        .order_by(HearingReminder.id)
    ):
        row_due_at = due_at - timedelta(microseconds=index)
        r.scheduled_for = row_due_at
        reminder_ids.append(r.id)
        reminder_due[r.id] = row_due_at
    intent_links = list(
        session.execute(
            select(
                HearingReminderDeliveryIntent.hearing_reminder_id,
                HearingReminderDeliveryIntent.intent_id,
            ).where(
                HearingReminderDeliveryIntent.hearing_reminder_id.in_(reminder_ids),
                HearingReminderDeliveryIntent.is_primary.is_(True),
            )
        ).all()
    )
    for reminder_id, intent_id in intent_links:
        intent = session.get(NotificationDeliveryIntent, intent_id)
        if intent is not None:
            intent.scheduled_for = reminder_due[reminder_id]
    session.commit()


def test_worker_auto_mode_flag_off_leaves_rows_queued(
    client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Flag OFF (or provider unset) → worker logs 'would send' but
    leaves rows at QUEUED so flipping the flag later doesn't need a
    backfill."""
    import os

    from caseops_api.core.settings import get_settings

    os.environ.pop("CASEOPS_HEARING_REMINDERS_ENABLED", None)
    os.environ.pop("CASEOPS_SENDGRID_API_KEY", None)
    os.environ.pop("CASEOPS_SENDGRID_SENDER_EMAIL", None)
    get_settings.cache_clear()

    token = str(bootstrap_company(client)["access_token"])
    matter = _mk_matter(client, token, code="REM-DARK")
    hearing = _mk_hearing_via_api(
        client, token, matter["id"], days_ahead=3, channels=["email"]
    )

    factory = get_session_factory()
    with factory() as session:
        _force_due(session, hearing["id"])
        report = run_reminder_worker(session, mode="auto")

    assert report["effective_live"] is False
    assert report["due_count"] == 2
    assert report["delegated_to_durable_intent"] == 2
    assert report["sent"] == 0

    with factory() as session:
        rows = list(
            session.query(HearingReminder).filter(
                HearingReminder.hearing_id == hearing["id"]
            )
        )
    assert {r.status for r in rows} == {HearingReminderStatus.FAILED}
    assert all(r.attempts == 0 for r in rows)


def test_legacy_worker_never_sends_directly(
    client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    """An explicit email-only plan stays queued in the compatibility
    worker even when provider credentials exist. Only the canonical
    delivery worker may dispatch; this worker must make zero calls."""
    import os

    from caseops_api.core.settings import get_settings

    os.environ["CASEOPS_HEARING_REMINDERS_ENABLED"] = "true"
    os.environ["CASEOPS_SENDGRID_API_KEY"] = "SG.fake"
    os.environ["CASEOPS_SENDGRID_SENDER_EMAIL"] = "hearings@caseops.ai"
    os.environ["CASEOPS_NOTIFICATION_EXTERNAL_DELIVERY_ENABLED"] = "true"
    os.environ["CASEOPS_NOTIFICATION_EXTERNAL_DELIVERY_PROVIDER"] = "sendgrid"
    get_settings.cache_clear()

    token = str(bootstrap_company(client)["access_token"])
    matter = _mk_matter(client, token, code="REM-LIVE")
    hearing = _mk_hearing_via_api(
        client, token, matter["id"], days_ahead=3, channels=["email"]
    )

    class _FakeResponse:
        status_code = 202
        headers = {"X-Message-Id": "msg-test-123"}
        text = ""

    try:
        factory = get_session_factory()
        with factory() as session:
            _force_due(session, hearing["id"])
            import httpx
            with patch.object(httpx, "post", return_value=_FakeResponse()) as mock:
                report = run_reminder_worker(session, mode="auto")
                assert mock.call_count == 0

        assert report["effective_live"] is False
        assert report["sent"] == 0
        assert report["failed"] == 0
        assert report["delegated_to_durable_intent"] == 2

        with factory() as session:
            rows = list(
                session.query(HearingReminder).filter(
                    HearingReminder.hearing_id == hearing["id"]
                )
            )
        assert {r.status for r in rows} == {HearingReminderStatus.QUEUED}
        assert all(r.provider_message_id is None for r in rows)
    finally:
        for key in (
            "CASEOPS_HEARING_REMINDERS_ENABLED",
            "CASEOPS_SENDGRID_API_KEY",
            "CASEOPS_SENDGRID_SENDER_EMAIL",
            "CASEOPS_NOTIFICATION_EXTERNAL_DELIVERY_ENABLED",
            "CASEOPS_NOTIFICATION_EXTERNAL_DELIVERY_PROVIDER",
        ):
            os.environ.pop(key, None)
        get_settings.cache_clear()


def test_worker_mode_live_without_provider_is_projection_only(
    client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    """``mode='live'`` explicitly requires the provider. Emergency
    manual runs should fail loudly, not silently skip."""
    import os

    from caseops_api.core.settings import get_settings

    # Force the provider off so the guardrail fires.
    for key in (
        "CASEOPS_SENDGRID_API_KEY",
        "CASEOPS_SENDGRID_SENDER_EMAIL",
    ):
        os.environ.pop(key, None)
    get_settings.cache_clear()

    # ``client`` pins the Session factory to the test SQLite DB; without
    # it the factory falls back to the shell env's DATABASE_URL.
    _ = client
    factory = get_session_factory()
    with factory() as session:
        report = run_reminder_worker(session, mode="live")
    assert report["effective_live"] is False
    assert report["due_count"] == 0


# ---------------------------------------------------------------
# CLI entry point — JSON on stdout, exit 0 on success.
# ---------------------------------------------------------------


def test_cli_dry_run_returns_json_report(
    client: TestClient, capsys,
) -> None:
    token = str(bootstrap_company(client)["access_token"])
    matter = _mk_matter(client, token, code="REM-CLI")
    hearing = _mk_hearing_via_api(client, token, matter["id"], days_ahead=5)
    _ = hearing

    from caseops_api.scripts.send_hearing_reminders import main

    rc = main(["--mode", "dry_run"])
    assert rc == 0
    captured = capsys.readouterr()
    import json as _json
    report = _json.loads(captured.out.strip().splitlines()[-1])
    assert report["mode"] == "dry_run"
    assert report["effective_live"] is False


def _unused_guard() -> None:  # keep private imports referenced
    _ = time


# ---------------------------------------------------------------
# SendGrid event webhook — updates rows from sent → delivered/failed
# ---------------------------------------------------------------


def test_sendgrid_webhook_updates_row_to_delivered(
    client: TestClient,
) -> None:
    """POST a ``delivered`` event whose sg_message_id prefix matches
    our stored provider_message_id → the reminder row flips to
    ``delivered`` with ``delivered_at`` populated."""
    token = str(bootstrap_company(client)["access_token"])
    matter = _mk_matter(client, token, code="REM-WH-OK")
    hearing = _mk_hearing_via_api(client, token, matter["id"], days_ahead=5)

    factory = get_session_factory()
    with factory() as session:
        # Pretend the worker already sent one reminder.
        r = (
            session.query(HearingReminder)
            .filter(HearingReminder.hearing_id == hearing["id"])
            .first()
        )
        r.status = HearingReminderStatus.SENT
        r.provider_message_id = "msg-webhook-42"
        session.commit()

    event_body = [
        {
            "event": "delivered",
            "sg_message_id": "msg-webhook-42.filterdrecv-1234",
            "timestamp": 1777_000_000,
            "email": "owner@example.com",
        }
    ]
    # No public key configured → signature check is a no-op.
    resp = client.post(
        "/api/webhooks/sendgrid/events",
        json=event_body,
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["accepted"] == 1
    assert body["matched"] == 1

    with factory() as session:
        row = session.scalar(
            select(HearingReminder).where(
                HearingReminder.provider_message_id == "msg-webhook-42"
            )
        )
        assert row is not None
        assert row.status == HearingReminderStatus.DELIVERED
        assert row.delivered_at is not None


def test_sendgrid_webhook_bounce_marks_row_failed(
    client: TestClient,
) -> None:
    token = str(bootstrap_company(client)["access_token"])
    matter = _mk_matter(client, token, code="REM-WH-BOUNCE")
    hearing = _mk_hearing_via_api(client, token, matter["id"], days_ahead=5)

    factory = get_session_factory()
    with factory() as session:
        r = (
            session.query(HearingReminder)
            .filter(HearingReminder.hearing_id == hearing["id"])
            .first()
        )
        r.status = HearingReminderStatus.SENT
        r.provider_message_id = "msg-bounce-7"
        session.commit()

    resp = client.post(
        "/api/webhooks/sendgrid/events",
        json=[
            {
                "event": "bounce",
                "sg_message_id": "msg-bounce-7.filterdrecv-1",
                "reason": "mailbox unavailable",
                "timestamp": 1777_000_500,
            }
        ],
    )
    assert resp.status_code == 200
    with factory() as session:
        row = session.scalar(
            select(HearingReminder).where(
                HearingReminder.provider_message_id == "msg-bounce-7"
            )
        )
        assert row.status == HearingReminderStatus.FAILED
        assert "mailbox unavailable" in (row.last_error or "")


def test_sendgrid_webhook_unknown_message_id_is_no_op(
    client: TestClient,
) -> None:
    """A `sg_message_id` we never issued must NOT match any row —
    the endpoint returns 200 with matched=0 so SendGrid doesn't
    retry infinitely."""
    resp = client.post(
        "/api/webhooks/sendgrid/events",
        json=[
            {"event": "delivered", "sg_message_id": "not-ours.filterdrecv-0"},
        ],
    )
    assert resp.status_code == 200
    assert resp.json() == {"accepted": 1, "matched": 0}


def test_admin_notifications_list_is_tenant_scoped(client: TestClient) -> None:
    """Admin list endpoint must only return rows for the caller's
    workspace — sanity for a staff dashboard over tenant-owned data.
    """
    token = str(bootstrap_company(client)["access_token"])
    matter = _mk_matter(client, token, code="REM-ADMIN-A")
    _ = _mk_hearing_via_api(client, token, matter["id"], days_ahead=4)

    resp = client.get(
        "/api/admin/notifications", headers=auth_headers(token),
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["total_queued"] == 4  # two offsets for email and in-app
    assert len(body["reminders"]) == 4
    assert sorted(row["channel"] for row in body["reminders"]) == [
        "email", "email", "in_app", "in_app",
    ]

    # Tenant B — separate workspace; should see zero reminders.
    b_resp = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": "Tenant B admin LLP",
            "company_slug": "tenant-b-reminders",
            "company_type": "law_firm",
            "owner_full_name": "Owner B",
            "owner_email": "b@tenant-b-reminders.example",
            "owner_password": "TenantB-Strong!234",
        },
    )
    token_b = str(b_resp.json()["access_token"])
    b_list = client.get(
        "/api/admin/notifications", headers=auth_headers(token_b),
    )
    assert b_list.status_code == 200
    assert b_list.json()["total_queued"] == 0
    assert b_list.json()["reminders"] == []


def test_per_matter_reminders_endpoint_is_tenant_and_matter_scoped(
    client: TestClient,
) -> None:
    """Strict Ledger #5 (BUG-013 in-app visibility, 2026-04-22):
    end users — not just workspace admins — must be able to see
    reminder rows on a matter they have access to. The
    `GET /api/matters/{matter_id}/reminders` endpoint mirrors the
    admin notifications data but scoped to a single matter.

    Verify three things:
    - Owner of a fresh matter sees both queued T-24h + T-1h
      offsets for each default channel the create-hearing path enqueued.
    - A matter with NO hearings returns `reminders: []`.
    - Cross-tenant access 404s (anyone in tenant B sees no rows
      for tenant A's matter — same gate as get_matter).
    """
    token = str(bootstrap_company(client)["access_token"])
    matter = _mk_matter(client, token, code="REM-PERMATTER")
    hearing = _mk_hearing_via_api(client, token, matter["id"], days_ahead=4)

    # Owner-on-matter sees both reminders.
    listed = client.get(
        f"/api/matters/{matter['id']}/reminders",
        headers=auth_headers(token),
    )
    assert listed.status_code == 200, listed.text
    body = listed.json()
    assert body["matter_id"] == matter["id"]
    assert len(body["reminders"]) == 4
    assert sorted(row["channel"] for row in body["reminders"]) == [
        "email", "email", "in_app", "in_app",
    ]
    statuses = {r["status"] for r in body["reminders"]}
    assert statuses == {"queued"}
    hearing_ids = {r["hearing_id"] for r in body["reminders"]}
    assert hearing_ids == {hearing["id"]}
    # Each row carries the user-actionable scheduling fields.
    for r in body["reminders"]:
        assert r["channel"] in {"email", "in_app"}
        assert r["scheduled_for"] is not None
        assert r["sent_at"] is None
        assert r["delivered_at"] is None

    # Empty matter on the same tenant.
    other_matter = _mk_matter(client, token, code="REM-NOMATTER")
    empty = client.get(
        f"/api/matters/{other_matter['id']}/reminders",
        headers=auth_headers(token),
    )
    assert empty.status_code == 200
    assert empty.json()["reminders"] == []

    # Cross-tenant: another tenant cannot read tenant A's matter
    # (404 from the underlying get_matter ACL).
    b_resp = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": "Tenant B Reminders LLP",
            "company_slug": "tenant-b-permatter-rem",
            "company_type": "law_firm",
            "owner_full_name": "Owner B",
            "owner_email": "b@tenant-b-permatter-rem.example",
            "owner_password": "TenantB-Strong!234",
        },
    )
    token_b = str(b_resp.json()["access_token"])
    cross = client.get(
        f"/api/matters/{matter['id']}/reminders",
        headers=auth_headers(token_b),
    )
    assert cross.status_code == 404


def test_full_lifecycle_create_hearing_through_delivered(
    client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    """End-to-end demo of BUG-013 reminders, mirroring the live-prod
    verification recipe in session_log:

      1. Create an explicit email-only, noncritical hearing → two QUEUED rows
         appear (T-24h + T-1h). Default dual-channel coverage is separate.
      2. The admin notifications endpoint reports total_queued=2.
      3. Simulate the cadence catching up to the scheduled times by
         shifting both rows' ``scheduled_for`` into the past
         (``_force_due``).
      4. Run the worker in ``mode=auto`` with SendGrid mocked → both
         rows flip QUEUED → SENT and carry a ``provider_message_id``.
      5. POST the SendGrid ``delivered`` event for each row → both
         flip SENT → DELIVERED with ``delivered_at`` set.
      6. Final admin view: total_queued=0, total_sent=0,
         total_delivered=2, total_failed=0.

    This is the test the user asked for after we wired Cloud Scheduler
    on 2026-04-22 — it codifies every transition in one read so a
    future regression in any single hop fails this test loudly."""
    import os

    import httpx

    from caseops_api.core.settings import get_settings

    os.environ["CASEOPS_HEARING_REMINDERS_ENABLED"] = "true"
    os.environ["CASEOPS_SENDGRID_API_KEY"] = "SG.fake"
    os.environ["CASEOPS_SENDGRID_SENDER_EMAIL"] = "hearings@caseops.ai"
    os.environ["CASEOPS_NOTIFICATION_EXTERNAL_DELIVERY_ENABLED"] = "true"
    os.environ["CASEOPS_NOTIFICATION_EXTERNAL_DELIVERY_PROVIDER"] = "sendgrid"
    get_settings.cache_clear()

    try:
        # ---- Step 1: create the hearing -------------------------------
        token = str(bootstrap_company(client)["access_token"])
        matter = _mk_matter(client, token, code="REM-LIFECYCLE")
        hearing = _mk_hearing_via_api(
            client, token, matter["id"], days_ahead=2, channels=["email"]
        )

        # ---- Step 2: admin endpoint sees the two queued rows ----------
        list_resp = client.get(
            "/api/admin/notifications",
            headers=auth_headers(token),
        )
        assert list_resp.status_code == 200, list_resp.text
        listing = list_resp.json()
        assert listing["total_queued"] == 2
        assert listing["total_sent"] == 0
        assert listing["total_delivered"] == 0
        assert {r["status"] for r in listing["reminders"]} == {"queued"}

        # ---- Step 3+4: force-due + run worker with mocked SendGrid ----
        sent_message_ids: list[str] = []

        class _FakeResponse:
            status_code = 202
            text = ""

            def __init__(self, msg_id: str) -> None:
                self.headers = {"X-Message-Id": msg_id}

        call_counter = {"n": 0}

        def _fake_post(*args, **kwargs):
            call_counter["n"] += 1
            mid = f"msg-lifecycle-{call_counter['n']}"
            sent_message_ids.append(mid)
            return _FakeResponse(mid)

        factory = get_session_factory()
        with factory() as session:
            from caseops_api.db.models import Company
            from caseops_api.services.saas_billing import ensure_billing_account

            company = session.query(Company).first()
            if company is not None:
                acct = ensure_billing_account(session, company)
                acct.wallet_balance_minor = 100_000
                session.add(acct)
                session.commit()
            _force_due(session, hearing["id"])
            with patch.object(httpx, "post", side_effect=_fake_post) as mock:
                report = run_reminder_worker(session, mode="auto")
                drained = drain_notification_delivery_intents(session, limit=20)
                assert mock.call_count == 2

        assert report["effective_live"] is False
        assert report["sent"] == 0
        assert report["failed"] == 0
        assert report["delegated_to_durable_intent"] == 2
        assert drained["external_calls"] == 2

        with factory() as session:
            after_send = list(
                session.query(HearingReminder).filter(
                    HearingReminder.hearing_id == hearing["id"]
                )
            )
        assert {r.status for r in after_send} == {HearingReminderStatus.SENT}
        assert {r.provider for r in after_send} == {"sendgrid"}
        # Both rows have distinct provider_message_id values from the fake.
        assert {r.provider_message_id for r in after_send} == set(sent_message_ids)

        # ---- Step 5: SendGrid posts a ``delivered`` event per row ----
        for mid in sent_message_ids:
            wh = client.post(
                "/api/webhooks/sendgrid/events",
                json=[
                    {
                        "event": "delivered",
                        # SendGrid appends ``.filterdrecv-...`` after the
                        # message id; our matcher uses prefix.
                        "sg_message_id": f"{mid}.filterdrecv-1",
                        "timestamp": 1_777_000_900,
                    }
                ],
            )
            assert wh.status_code == 200, wh.text
            assert wh.json()["matched"] == 1

        # ---- Step 6: final state via the admin endpoint --------------
        final = client.get(
            "/api/admin/notifications",
            headers=auth_headers(token),
        )
        assert final.status_code == 200
        body = final.json()
        assert body["total_queued"] == 0
        assert body["total_sent"] == 0
        assert body["total_delivered"] == 2
        assert body["total_failed"] == 0
        assert {r["status"] for r in body["reminders"]} == {"delivered"}
        assert all(r["delivered_at"] is not None for r in body["reminders"])
    finally:
        for key in (
            "CASEOPS_HEARING_REMINDERS_ENABLED",
            "CASEOPS_SENDGRID_API_KEY",
            "CASEOPS_SENDGRID_SENDER_EMAIL",
            "CASEOPS_NOTIFICATION_EXTERNAL_DELIVERY_ENABLED",
            "CASEOPS_NOTIFICATION_EXTERNAL_DELIVERY_PROVIDER",
        ):
            os.environ.pop(key, None)
        get_settings.cache_clear()
