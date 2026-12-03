from __future__ import annotations

from datetime import UTC, datetime
from types import SimpleNamespace

import pytest

from caseops_api.services.tenant_time import company_today, tenant_today


def test_tenant_today_uses_the_tenant_calendar_across_utc_midnight() -> None:
    instant = datetime(2026, 8, 27, 20, 0, tzinfo=UTC)

    assert tenant_today("Asia/Calcutta", at=instant).isoformat() == "2026-08-28"
    assert tenant_today("UTC", at=instant).isoformat() == "2026-08-27"


def test_tenant_today_rejects_a_naive_instant() -> None:
    with pytest.raises(ValueError, match="timezone-aware"):
        tenant_today("Asia/Calcutta", at=datetime(2026, 8, 28, 1, 0))


def test_an_unknown_or_missing_zone_uses_the_default_legal_calendar_not_utc() -> None:
    # 20:00 UTC is already the next day in India; a UTC fallback would say the 27th.
    instant = datetime(2026, 8, 27, 20, 0, tzinfo=UTC)

    assert tenant_today("Not/AZone", at=instant).isoformat() == "2026-08-28"
    assert tenant_today("", at=instant).isoformat() == "2026-08-28"
    assert tenant_today(None, at=instant).isoformat() == "2026-08-28"


def test_company_today_reads_the_company_timezone() -> None:
    instant = datetime(2026, 8, 27, 20, 0, tzinfo=UTC)

    assert company_today(SimpleNamespace(timezone="Asia/Kolkata"), at=instant).isoformat() == (
        "2026-08-28"
    )
    assert company_today(
        SimpleNamespace(timezone="America/Los_Angeles"), at=instant
    ).isoformat() == "2026-08-27"
    assert company_today(None, at=instant).isoformat() == "2026-08-28"
