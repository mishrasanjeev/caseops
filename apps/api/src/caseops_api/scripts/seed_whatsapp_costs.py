"""Seed the verified Meta WhatsApp Business Platform India INR Utility tariff.

Meta charges per delivered Utility/Authentication template message to Indian
recipients on its published INR rate card (INR 0.1150 + 18% GST = INR 0.1357,
conservatively rounded up to 14 paise per message). Incoming customer messages
(including 1-tap inbound ``VERIFY <code>`` messages) are free.

CLI: ``python -m caseops_api.scripts.seed_whatsapp_costs``
"""

from __future__ import annotations

import logging
import sys
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from caseops_api.db.models import ProviderCostCategory, ProviderCostProfile
from caseops_api.db.session import get_session_factory

logger = logging.getLogger("seed_whatsapp_costs")

PROVIDER = "meta-whatsapp"
PRICING_URL = "https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing"
EFFECTIVE_FROM = datetime(2026, 10, 1, tzinfo=UTC)
PRICING_CHECKED_AT = datetime(2026, 12, 26, tzinfo=UTC)
EVIDENCE_REF = f"{PRICING_URL} checked {PRICING_CHECKED_AT.date().isoformat()}"
# Published Meta India INR Utility/Auth tariff: INR 0.1150 + 18% GST = INR 0.1357.
# Store 14 paise (minor INR units) as a conservative ceiling inclusive of GST.
UNIT_AMOUNT_MINOR = 14


def _seed(session: Session) -> tuple[int, int]:
    """Return ``(inserted, updated)`` after an idempotent price refresh."""

    inserted = updated = 0
    now = datetime.now(UTC)
    row = session.scalar(
        select(ProviderCostProfile).where(
            ProviderCostProfile.category == ProviderCostCategory.WHATSAPP,
            ProviderCostProfile.provider == PROVIDER,
            ProviderCostProfile.currency == "INR",
            ProviderCostProfile.evidence_ref == EVIDENCE_REF,
        )
    )
    if row is None:
        row = ProviderCostProfile(
            category=ProviderCostCategory.WHATSAPP,
            provider=PROVIDER,
            currency="INR",
            effective_from=EFFECTIVE_FROM,
            created_at=now,
        )
        session.add(row)
        inserted += 1
    else:
        updated += 1

    row.unit_amount_minor = UNIT_AMOUNT_MINOR
    row.unit_amount_bps = None
    row.unit_label = "message"
    row.effective_from = EFFECTIVE_FROM
    row.effective_until = None
    row.status = "active"
    row.source = PRICING_URL
    row.tax_fee_notes = (
        "Meta published India INR Utility/Auth rate INR 0.1150 + 18% GST "
        "(INR 0.1357, rounded up to 14 paise ceiling)."
    )
    row.cost_basis = "actual"
    row.confidence_level = "high"
    row.evidence_ref = EVIDENCE_REF
    row.founder_approval_status = "pending"
    row.approved_at = None
    row.approved_by_platform_admin_id = None
    row.notes = (
        "Release-owned Meta WhatsApp Business Platform India INR Utility "
        "rate card; safe to refresh idempotently during deployment."
    )
    row.updated_at = now

    session.commit()
    return inserted, updated


def main() -> int:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )
    with get_session_factory()() as session:
        inserted, updated = _seed(session)
    logger.info("seed_whatsapp_costs: inserted=%d updated=%d", inserted, updated)
    return 0


if __name__ == "__main__":
    sys.exit(main())
