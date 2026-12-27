from __future__ import annotations

from datetime import UTC, timedelta

from fastapi.testclient import TestClient
from sqlalchemy import select

from caseops_api.db.models import ProviderCostCategory, ProviderCostProfile
from caseops_api.db.session import get_session_factory
from caseops_api.scripts.seed_whatsapp_costs import (
    EFFECTIVE_FROM,
    EVIDENCE_REF,
    PRICING_URL,
    PROVIDER,
    UNIT_AMOUNT_MINOR,
    _seed,
)
from caseops_api.services.provider_costs import verified_actual_cost_minor
from tests.test_auth_company import bootstrap_company


def test_seed_creates_verified_meta_whatsapp_india_rate(client: TestClient) -> None:
    bootstrap_company(client)
    with get_session_factory()() as session:
        inserted, updated = _seed(session)
        rows = list(
            session.scalars(
                select(ProviderCostProfile).where(ProviderCostProfile.provider == PROVIDER)
            )
        )
        cost = verified_actual_cost_minor(
            session, category=ProviderCostCategory.WHATSAPP, provider=PROVIDER
        )

    assert (inserted, updated) == (1, 0)
    assert len(rows) == 1
    row = rows[0]
    assert row.category == ProviderCostCategory.WHATSAPP
    assert row.currency == "INR"
    assert row.unit_amount_minor == UNIT_AMOUNT_MINOR == 14
    assert row.status == "active"
    assert row.source == PRICING_URL
    assert row.evidence_ref == EVIDENCE_REF
    assert row.cost_basis == "actual"
    assert row.confidence_level == "high"
    assert row.effective_from.replace(tzinfo=UTC) == EFFECTIVE_FROM
    assert cost == 14


def test_seed_whatsapp_costs_is_idempotent_and_repairs_drift(client: TestClient) -> None:
    bootstrap_company(client)
    with get_session_factory()() as session:
        _seed(session)
        row = session.scalar(
            select(ProviderCostProfile).where(
                ProviderCostProfile.provider == PROVIDER,
                ProviderCostProfile.evidence_ref == EVIDENCE_REF,
            )
        )
        assert row is not None
        row.unit_amount_minor = 999
        row.status = "inactive"
        row.effective_from = EFFECTIVE_FROM + timedelta(days=30)
        session.commit()

    with get_session_factory()() as session:
        inserted, updated = _seed(session)
        rows = list(
            session.scalars(
                select(ProviderCostProfile).where(ProviderCostProfile.provider == PROVIDER)
            )
        )

    assert (inserted, updated) == (0, 1)
    assert len(rows) == 1
    assert rows[0].unit_amount_minor == 14
    assert rows[0].status == "active"
    assert rows[0].effective_from.replace(tzinfo=UTC) == EFFECTIVE_FROM
