"""Hearings: one "Past listing date" list, each matter once (Aishwarya, nova-legal, 3 Dec 2026).

The Hearings page showed two "Past listing date" sections (6 and 7) with the
same matters. Two lists answered the same question with different rules: the
follow-up queue read ``status == active`` and the server's UTC calendar day,
while the portfolio bucket read every open status and the browser's day.

The contract now: past listings come only from the follow-up queue, which uses
the shared operational-matter rule and the tenant's calendar day; the
portfolio's ``upcoming`` view returns only hearings on or after that same day.
Together they partition every operational matter with a hearing date: each
appears in exactly one of the two.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from caseops_api.db.models import Matter
from caseops_api.db.session import get_session_factory
from caseops_api.services import tenant_time
from tests.test_auth_company import auth_headers, bootstrap_company

# 20:00 UTC on 15 June 2031 is 01:30 on 16 June in India. A server that reads
# its own (UTC) calendar day still thinks it is the 15th.
FROZEN = datetime(2031, 6, 15, 20, 0, tzinfo=UTC)
TENANT_TODAY = date(2031, 6, 16)


class _FrozenDatetime(datetime):
    @classmethod
    def now(cls, tz=None):  # type: ignore[override]
        return FROZEN.astimezone(tz) if tz is not None else FROZEN.replace(tzinfo=None)


@pytest.fixture
def frozen_clock(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(tenant_time, "datetime", _FrozenDatetime)


def _company_id(client: TestClient, token: str) -> str:
    response = client.get("/api/companies/current", headers=auth_headers(token))
    assert response.status_code == 200, response.text
    return response.json()["company"]["id"]


def _add(company_id: str, code: str, *, status: str, hearing: date | None, is_active=True) -> str:
    with get_session_factory()() as session:
        matter = Matter(
            company_id=company_id,
            title=f"Hearing partition {code}",
            matter_code=code,
            status=status,
            is_active=is_active,
            practice_area="Civil",
            forum_level="high_court",
            next_hearing_on=hearing,
        )
        session.add(matter)
        session.commit()
        return matter.id


def _overdue(client: TestClient, token: str) -> dict:
    response = client.get(
        "/api/matters/hearing-follow-up",
        headers=auth_headers(token),
        params={"queue": "overdue", "limit": 500},
    )
    assert response.status_code == 200, response.text
    return response.json()


def _upcoming(client: TestClient, token: str) -> dict:
    response = client.get(
        "/api/matters/hearing-portfolio",
        headers=auth_headers(token),
        params={"upcoming": "true", "limit": 1000},
    )
    assert response.status_code == 200, response.text
    return response.json()


def test_past_listing_queue_covers_every_operational_status(
    client: TestClient, frozen_clock: None
) -> None:
    token = str(bootstrap_company(client)["access_token"])
    company_id = _company_id(client, token)
    # Past on every clock (frozen tenant day, server UTC day, real today), so this
    # test isolates the status rule from the calendar-day rule.
    past = date(2026, 1, 15)
    active = _add(company_id, "PL-ACTIVE", status="active", hearing=past)
    intake = _add(company_id, "PL-INTAKE", status="intake", hearing=past)
    on_hold = _add(company_id, "PL-HOLD", status="on_hold", hearing=past)
    _add(company_id, "PL-DISPOSED", status="disposed", hearing=past, is_active=False)

    body = _overdue(client, token)

    # The tester saw a matter in one "Past listing date" list and not the other.
    # An intake or on-hold matter whose listing date passed still needs a date.
    assert body["overdue_count"] == 3
    assert {row["id"] for row in body["overdue_matters"]} == {active, intake, on_hold}


def test_past_listing_uses_the_tenant_calendar_day(
    client: TestClient, frozen_clock: None
) -> None:
    token = str(bootstrap_company(client)["access_token"])
    company_id = _company_id(client, token)
    yesterday_in_india = _add(
        company_id, "PL-TZ-YDAY", status="active", hearing=TENANT_TODAY - timedelta(days=1)
    )
    today_in_india = _add(company_id, "PL-TZ-TODAY", status="active", hearing=TENANT_TODAY)

    overdue = _overdue(client, token)
    upcoming = _upcoming(client, token)

    assert [row["id"] for row in overdue["overdue_matters"]] == [yesterday_in_india]
    assert [row["id"] for row in upcoming["matters"]] == [today_in_india]
    # The page buckets by the server's tenant day, never the browser's own clock.
    assert overdue["today"] == TENANT_TODAY.isoformat()
    assert upcoming["today"] == TENANT_TODAY.isoformat()


def test_overdue_queue_and_upcoming_portfolio_partition_every_hearing(
    client: TestClient, frozen_clock: None
) -> None:
    token = str(bootstrap_company(client)["access_token"])
    company_id = _company_id(client, token)
    expected: set[str] = set()
    offsets = (-40, -8, -2, -1, 0, 1, 6, 7, 8, 29, 31, 90)
    for status in ("active", "intake", "on_hold"):
        for offset in offsets:
            expected.add(
                _add(
                    company_id,
                    f"PL-P-{status}-{offset}",
                    status=status,
                    hearing=TENANT_TODAY + timedelta(days=offset),
                )
            )
    _add(company_id, "PL-P-NONE", status="active", hearing=None)
    _add(company_id, "PL-P-DISP", status="disposed", hearing=TENANT_TODAY, is_active=False)

    overdue_ids = [row["id"] for row in _overdue(client, token)["overdue_matters"]]
    upcoming = _upcoming(client, token)
    upcoming_ids = [row["id"] for row in upcoming["matters"]]

    # Each matter appears exactly once across the two lists, and no operational
    # matter with a hearing date is missing from both.
    assert len(overdue_ids) == len(set(overdue_ids))
    assert len(upcoming_ids) == len(set(upcoming_ids))
    assert set(overdue_ids).isdisjoint(upcoming_ids)
    assert set(overdue_ids) | set(upcoming_ids) == expected
    assert upcoming["total_count"] == len(upcoming_ids) == 3 * 8
    assert all(row["next_hearing_on"] >= TENANT_TODAY.isoformat() for row in upcoming["matters"])


def test_exact_date_and_unscoped_portfolio_reads_are_unchanged(
    client: TestClient, frozen_clock: None
) -> None:
    token = str(bootstrap_company(client)["access_token"])
    company_id = _company_id(client, token)
    past_day = TENANT_TODAY - timedelta(days=5)
    past = _add(company_id, "PL-EX-PAST", status="active", hearing=past_day)
    future = _add(
        company_id, "PL-EX-FUT", status="active", hearing=TENANT_TODAY + timedelta(days=5)
    )

    exact = client.get(
        "/api/matters/hearing-portfolio",
        headers=auth_headers(token),
        params={"date": past_day.isoformat(), "upcoming": "true"},
    )
    assert exact.status_code == 200, exact.text
    # An exact date filter is the tester's explicit choice and wins over "upcoming".
    assert [row["id"] for row in exact.json()["matters"]] == [past]

    unscoped = client.get("/api/matters/hearing-portfolio", headers=auth_headers(token))
    assert unscoped.status_code == 200, unscoped.text
    assert {row["id"] for row in unscoped.json()["matters"]} == {past, future}


def test_editing_a_matter_next_hearing_date_reads_the_workspace_day_without_a_crash(
    client: TestClient, frozen_clock: None
) -> None:
    """The tenant-day sweep first read ``matter.company`` here, which the edit
    path loads ``lazy='raise'``: every manual next-hearing edit returned 500.
    """
    token = str(bootstrap_company(client)["access_token"])
    company_id = _company_id(client, token)
    matter_id = _add(company_id, "PL-EDIT", status="active", hearing=TENANT_TODAY)
    current = client.get(f"/api/matters/{matter_id}", headers=auth_headers(token))
    assert current.status_code == 200, current.text
    changed = client.patch(
        f"/api/matters/{matter_id}",
        headers=auth_headers(token),
        json={
            "next_hearing_on": (TENANT_TODAY + timedelta(days=9)).isoformat(),
            "expected_updated_at": current.json()["updated_at"],
        },
    )
    assert changed.status_code == 200, changed.text
    assert changed.json()["next_hearing_on"] == (TENANT_TODAY + timedelta(days=9)).isoformat()
