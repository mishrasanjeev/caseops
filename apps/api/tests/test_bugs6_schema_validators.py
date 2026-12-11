"""Focused schema validator coverage for Bugs (6) and Enhancement Pydantic contracts."""

from __future__ import annotations

from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal

import pytest
from pydantic import ValidationError

from caseops_api.schemas.matter_billing import (
    MatterBillingProfileCreateRequest,
    MatterBillingRateCreateRequest,
    MatterBillingRateUpdateRequest,
    _validate_gst_state_code_value,
    _validate_place_of_supply_value,
)
from caseops_api.schemas.matters import (
    MatterCourtOrderCreateRequest,
    MatterCourtOrderSyncItem,
    MatterCourtOrderUpdateRequest,
    MatterHearingCreateRequest,
    MatterLifecycleStatusRequest,
    MatterUpdateRequest,
    _clean_judge_names,
    _normalize_claim_currency,
    claim_amount_cell_text,
    claim_amount_number_text,
    normalize_matter_code,
)
from caseops_api.schemas.notices import NoticeCreateRequest, NoticeUpdateRequest
from caseops_api.schemas.outside_counsel import (
    OutsideCounselCreateRequest,
    OutsideCounselUpdateRequest,
    _blank_to_none,
)
from caseops_api.schemas.teams import (
    TeamCreateRequest,
    TeamUpdateRequest,
    _clean_optional_label,
    _validate_strict_slug,
)


def test_matters_schema_helpers_and_validators() -> None:
    with pytest.raises(ValueError, match="Matter code must be text"):
        normalize_matter_code(123)
    with pytest.raises(ValueError, match="at most 80 characters"):
        normalize_matter_code("A" * 81)
    with pytest.raises(ValueError, match="3-letter currency code"):
        _normalize_claim_currency(123)

    assert claim_amount_cell_text(timedelta(hours=1)) == "1:00:00"
    assert claim_amount_cell_text(0) == "0"
    assert claim_amount_cell_text(Decimal("12.50")) == "12.5"
    assert claim_amount_cell_text(Decimal("NaN")) == "NaN"
    assert claim_amount_cell_text(Decimal("1e80")) == "1E+80"
    assert claim_amount_number_text("not-a-decimal") == "not-a-decimal"
    assert _clean_judge_names(None) is None

    now = datetime(2026, 12, 10, 10, 0, tzinfo=UTC)
    with pytest.raises(ValidationError):
        MatterUpdateRequest(expected_updated_at=now, claim_amount_minor=True)  # type: ignore[arg-type]

    upd = MatterUpdateRequest(
        expected_updated_at=now,
        matter_code=None,
        title=None,
        practice_area=None,
        opposing_counsel="Adv. Rajesh Khanna",
        tag_names=None,
    )
    assert upd.matter_code is None
    assert upd.opposing_counsel == "Adv. Rajesh Khanna"

    upd_practice = MatterUpdateRequest(
        expected_updated_at=now,
        practice_area="Commercial Litigation",
    )
    assert upd_practice.practice_area == "Commercial Litigation"

    lifecycle = MatterLifecycleStatusRequest(
        to_status="disposed",
        expected_from_status="active",
        expected_updated_at=now,
        reason="Matter settled via consent terms on record.",
    )
    assert lifecycle.expected_updated_at.tzinfo is not None

    with pytest.raises(ValidationError):
        MatterLifecycleStatusRequest(
            to_status="disposed",
            expected_from_status="active",
            expected_updated_at=now,
            reason="shortreason",
        )


def test_matters_hearing_and_court_order_validators() -> None:
    base = {
        "hearing_on": date(2026, 12, 20),
        "forum_name": "Delhi High Court",
        "purpose": "Arguments",
    }
    with pytest.raises(ValidationError):
        MatterHearingCreateRequest(**base, time_status="exact", hearing_time=None)
    with pytest.raises(ValidationError):
        MatterHearingCreateRequest(
            **base, time_status="time_not_published", hearing_time=time(10, 30)
        )
    with pytest.raises(ValidationError):
        MatterHearingCreateRequest(**base, time_status="session", session_label="   ")
    with pytest.raises(ValidationError):
        MatterHearingCreateRequest(
            **base, time_status="time_not_published", session_label="Morning"
        )
    with pytest.raises(ValidationError):
        MatterHearingCreateRequest(
            **base,
            time_status="time_not_published",
            reminder_channels=["in_app", "in_app"],
        )
    with pytest.raises(ValidationError):
        MatterHearingCreateRequest(
            **base,
            time_status="time_not_published",
            reminder_channels=["email"],
            notification_critical=True,
        )
    with pytest.raises(ValidationError):
        MatterHearingCreateRequest(
            **base,
            time_status="time_not_published",
            reminder_offsets_hours=[0],
        )

    sync_item = MatterCourtOrderSyncItem(
        order_date=date(2026, 12, 10),
        title="Interim order",
        summary="Interim stay granted.",
        judge_names=None,
    )
    assert sync_item.judge_names is None
    sync_named = MatterCourtOrderSyncItem(
        order_date=date(2026, 12, 10),
        title="Interim order",
        summary="Interim stay granted.",
        judge_names=["Justice A. K. Verma"],
    )
    assert sync_named.judge_names == ["Justice A. K. Verma"]
    with pytest.raises(ValidationError):
        MatterCourtOrderSyncItem(
            order_date=date(2026, 12, 10),
            title="Interim order",
            summary="Interim stay granted.",
            judge_names="not-a-list",  # type: ignore[arg-type]
        )

    upd_none = MatterCourtOrderUpdateRequest(judge_names=None)
    assert upd_none.judge_names is None
    with pytest.raises(ValidationError):
        MatterCourtOrderUpdateRequest(judge_names="not-a-list")  # type: ignore[arg-type]

    create_none = MatterCourtOrderCreateRequest(
        order_date=date(2026, 12, 10),
        title="Daily order",
        summary="Listed for final disposal.",
        judge_names=None,
    )
    assert create_none.judge_names is None
    create_named = MatterCourtOrderCreateRequest(
        order_date=date(2026, 12, 10),
        title="Daily order",
        summary="Listed for final disposal.",
        judge_names=["Justice B. Rao"],
    )
    assert create_named.judge_names == ["Justice B. Rao"]
    with pytest.raises(ValidationError):
        MatterCourtOrderCreateRequest(
            order_date=date(2026, 12, 10),
            title="Daily order",
            summary="Listed for final disposal.",
            judge_names="not-a-list",  # type: ignore[arg-type]
        )
    with pytest.raises(ValidationError):
        MatterCourtOrderCreateRequest(
            order_date=date(2026, 12, 10),
            title=123,  # type: ignore[arg-type]
            summary="Listed for final disposal.",
        )


def test_notices_schema_validators() -> None:
    with pytest.raises(ValidationError):
        NoticeCreateRequest(direction="received", subject=123, status="open")  # type: ignore[arg-type]
    with pytest.raises(ValidationError):
        NoticeCreateRequest(direction="received", subject="GST Demand", currency=123)  # type: ignore[arg-type]
    with pytest.raises(ValidationError):
        NoticeCreateRequest(direction="received", subject="GST Demand", currency="12$")
    with pytest.raises(ValidationError):
        NoticeCreateRequest(
            direction="received",
            subject="GST Demand",
            sent_on=date(2026, 12, 10),
        )
    with pytest.raises(ValidationError):
        NoticeCreateRequest(
            direction="sent",
            subject="Demand Notice",
            received_from="Tax Authority",
        )
    with pytest.raises(ValidationError):
        NoticeCreateRequest(
            direction="sent",
            subject="Demand Notice",
            reply_required=True,
        )
    reply_sent_notice = NoticeCreateRequest(
        direction="received",
        subject="Show Cause Notice",
        currency=" inr ",
        reply_sent_on=date(2026, 12, 10),
    )
    assert reply_sent_notice.currency == "INR"
    assert reply_sent_notice.reply_sent is True
    assert reply_sent_notice.reply_required is True

    reply_flag_notice = NoticeCreateRequest(
        direction="received",
        subject="Show Cause Notice",
        reply_sent=True,
    )
    assert reply_flag_notice.reply_required is True

    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    with pytest.raises(ValidationError):
        NoticeUpdateRequest(expected_updated_at=now, subject=123)  # type: ignore[arg-type]
    with pytest.raises(ValidationError):
        NoticeUpdateRequest(expected_updated_at=now, currency=None)
    with pytest.raises(ValidationError):
        NoticeUpdateRequest(expected_updated_at=now, currency=123)  # type: ignore[arg-type]
    with pytest.raises(ValidationError):
        NoticeUpdateRequest(expected_updated_at=now, currency="12$")
    upd_ok = NoticeUpdateRequest(expected_updated_at=now, currency="usd", matter_ids=["m-1"])
    assert upd_ok.currency == "USD"
    with pytest.raises(ValidationError):
        NoticeUpdateRequest(expected_updated_at=now, matter_ids=None)
    with pytest.raises(ValidationError):
        NoticeUpdateRequest(
            expected_updated_at=now,
            direction="received",
            sent_on=date(2026, 12, 10),
        )
    with pytest.raises(ValidationError):
        NoticeUpdateRequest(
            expected_updated_at=now,
            direction="sent",
            received_on=date(2026, 12, 10),
        )
    with pytest.raises(ValidationError):
        NoticeUpdateRequest(
            expected_updated_at=now,
            direction="sent",
            received_from="Registrar",
        )
    with pytest.raises(ValidationError):
        NoticeUpdateRequest(
            expected_updated_at=now,
            direction="sent",
            reply_required=True,
        )
    with pytest.raises(ValidationError):
        NoticeUpdateRequest(
            expected_updated_at=now,
            reply_required=False,
            reply_due_on=date(2026, 12, 20),
        )
    with pytest.raises(ValidationError):
        NoticeUpdateRequest(
            expected_updated_at=now,
            reply_sent=False,
            reply_sent_on=date(2026, 12, 10),
        )


def test_teams_matter_billing_and_outside_counsel_validators() -> None:
    with pytest.raises(ValueError, match="Team slug must be a string"):
        _validate_strict_slug(123)  # type: ignore[arg-type]
    assert _clean_optional_label(None, field_label="Department") is None
    assert _clean_optional_label(123, field_label="Department") == 123  # type: ignore[arg-type]
    assert _clean_optional_label("   ", field_label="Department") is None

    created = TeamCreateRequest(
        name="Dispute Team",
        slug="dispute-team",
        leader_membership_id=None,
        member_membership_ids=None,  # type: ignore[arg-type]
    )
    assert created.member_membership_ids == []
    with pytest.raises(ValidationError):
        TeamCreateRequest(
            name="Dispute Team",
            slug="dispute-team",
            member_membership_ids="not-a-list",  # type: ignore[arg-type]
        )
    with pytest.raises(ValidationError):
        TeamCreateRequest(
            name="Dispute Team",
            slug="dispute-team",
            member_membership_ids=[123],  # type: ignore[list-item]
        )

    upd_team_none = TeamUpdateRequest(
        name=None,
        slug=None,
        department=None,
        practice_area=None,
    )
    assert upd_team_none.slug is None
    upd_team_vals = TeamUpdateRequest(
        slug="updated-slug",
        department="   ",
        practice_area="   ",
    )
    assert upd_team_vals.slug == "updated-slug"
    assert upd_team_vals.department == ""
    assert upd_team_vals.practice_area == ""
    upd_team_filled = TeamUpdateRequest(
        department="Litigation",
        practice_area="Arbitration",
    )
    assert upd_team_filled.department == "Litigation"
    assert upd_team_filled.practice_area == "Arbitration"

    assert _validate_gst_state_code_value(None) is None
    assert _validate_gst_state_code_value("  ") is None
    assert _validate_place_of_supply_value(None) is None
    assert _validate_place_of_supply_value("  ") is None

    with pytest.raises(ValidationError):
        MatterBillingRateCreateRequest(
            rate_scope="practice_area",
            amount_minor_per_hour=1000,
            practice_area=None,
        )
    with pytest.raises(ValidationError):
        MatterBillingRateCreateRequest(currency=123, amount_minor_per_hour=1000)  # type: ignore[arg-type]

    upd_rate = MatterBillingRateUpdateRequest(
        currency=" inr ",
        role="Partner",
        practice_area="Commercial",
    )
    assert upd_rate.currency == "INR"
    assert upd_rate.role == "Partner"
    with pytest.raises(ValidationError):
        MatterBillingRateUpdateRequest(currency=123)  # type: ignore[arg-type]
    with pytest.raises(ValidationError):
        MatterBillingRateUpdateRequest(
            effective_from=date(2026, 12, 20),
            effective_to=date(2026, 12, 10),
        )

    profile = MatterBillingProfileCreateRequest(
        name="Primary Firm Billing",
        firm_pan=None,
        firm_gstin=None,
    )
    assert profile.firm_pan is None
    with pytest.raises(ValidationError):
        MatterBillingProfileCreateRequest(name=123)  # type: ignore[arg-type]
    with pytest.raises(ValidationError):
        MatterBillingProfileCreateRequest(name="Primary Firm Billing", currency=123)  # type: ignore[arg-type]
    with pytest.raises(ValidationError):
        MatterBillingProfileCreateRequest(name="Primary Firm Billing", invoice_prefix=123)  # type: ignore[arg-type]

    assert _blank_to_none(123) == 123
    oc_create = OutsideCounselCreateRequest(
        name="Verma Legal Associates",
        primary_contact_name="   ",
        jurisdictions=["Delhi High Court"],
        practice_areas=["Litigation"],
    )
    assert oc_create.primary_contact_name is None
    oc_upd_none = OutsideCounselUpdateRequest(
        name=None,
        primary_contact_name=None,
        primary_contact_email=None,
        jurisdictions=None,
        practice_areas=None,
    )
    assert oc_upd_none.name is None
    oc_upd_vals = OutsideCounselUpdateRequest(
        primary_contact_name="Adv. Meera Verma",
        primary_contact_email="meera@vermalegal.in",
        jurisdictions=["Supreme Court of India"],
        practice_areas=["Arbitration"],
    )
    assert oc_upd_vals.jurisdictions == ["Supreme Court of India"]
    assert oc_upd_vals.practice_areas == ["Arbitration"]
