"""A provider calendar event becomes a hearing on the workspace's calendar day.

Same mechanism as the 3 Dec 2026 Hearings row (Aishwarya, nova-legal, row 2):
accepting a Google or Outlook event candidate set the hearing date from the
UTC date of the event's start. An event at 01:30 in India (20:00 UTC the day
before) became a hearing one day early, on the matter, the Hearings page and
the cause list.
"""

from __future__ import annotations

from datetime import UTC, date, datetime
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from tests.test_legalworkspace_calendar_sync import _auth, _bootstrap_company, _create_matter

EVENT_START = datetime(2031, 6, 15, 20, 0, tzinfo=UTC)  # 16 June 2031, 01:30 IST
INDIA_DAY = date(2031, 6, 16)


@pytest.mark.parametrize("provider", ["google_calendar", "outlook"])
def test_accepted_provider_event_lands_on_the_workspace_day(client: TestClient, provider: str):
    boot = _bootstrap_company(
        client, slug=f"cal-day-{uuid4()}", email=f"cal-day-{uuid4()}@example.com",
    )
    token = str(boot["access_token"])
    matter = _create_matter(client, token, f"CALDAY-{uuid4().hex[:8]}")
    headers = {**_auth(token), "X-CaseOps-Automated-Test": "no-paid-providers"}
    created = client.post("/api/calendar/provider-event-candidates", headers=headers, json={
        "provider": provider,
        "provider_event_id": f"event-{uuid4()}",
        "title": f"Hearing {matter['matter_code']}",
        "starts_at": EVENT_START.isoformat(),
        "suggested_matter_id": matter["id"],
    })
    assert created.status_code == 200, created.text
    reviewed = client.patch(
        f"/api/calendar/provider-event-candidates/{created.json()['id']}",
        headers=headers,
        json={"action": "accept", "matter_id": matter["id"]},
    )
    assert reviewed.status_code == 200, reviewed.text

    after = client.get(f"/api/matters/{matter['id']}", headers=_auth(token))
    assert after.status_code == 200, after.text
    assert after.json()["next_hearing_on"] == INDIA_DAY.isoformat()
    workspace = client.get(f"/api/matters/{matter['id']}/workspace", headers=_auth(token))
    assert workspace.status_code == 200, workspace.text
    rows = workspace.json()["hearings"]
    assert [row["hearing_on"] for row in rows] == [INDIA_DAY.isoformat()]
