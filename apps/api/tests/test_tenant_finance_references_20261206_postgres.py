"""The cross-firm reference audit, run over HTTP against PostgreSQL.

``test_cross_firm_reference_audit_20261205`` runs on SQLite. This module
collects the same tests and fixtures, with ``client`` bound to an isolated
PostgreSQL database cloned from the migrated template, so the firm checks,
the 404 answers, the rows written and the source audits are proven on the
production dialect too.

The file name sorts after every case that ``tests/postgres_sharding.py`` pins
or exchanges by measurement. The PostgreSQL partition is round-robin over the
sorted node ids, so adding these cases here leaves those measured placements
where they are.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from tests.test_cross_firm_reference_audit_20261205 import (  # noqa: F401
    firms,
    operator,
    own,
    test_control_billing_rate_keeps_a_member_of_the_firm_and_stays_optional,
    test_control_operator_finance_record_keeps_each_record_of_its_own_firm,
    test_control_operator_finance_records_keep_the_firms_own_records,
    test_every_finance_row_stores_only_resolved_ids,
    test_finding_billing_rate_refuses_a_member_of_another_firm_like_one_that_does_not_exist,
    test_finding_credit_note_refuses_a_refund_that_belongs_to_no_firm,
    test_finding_operator_finance_record_refuses_a_firm_that_does_not_exist,
    test_finding_operator_finance_record_refuses_a_record_of_another_firm,
    test_finding_operator_finance_row_without_a_firm_takes_one_firm_from_its_records,
    test_finding_provider_reference_of_another_firms_order_is_refused,
    test_finding_provider_reference_shared_by_two_firms_is_never_guessed,
    test_only_a_resolved_membership_reaches_a_billing_rate_row,
)
from tests.test_postgres_validation import _ensure_migrations  # noqa: F401

# These imports are this module's public pytest collection surface. Keep the
# shared cases and fixtures visible to collection on the PostgreSQL dialect.
__all__ = [
    "firms",
    "operator",
    "own",
    "pytestmark",
    "test_control_billing_rate_keeps_a_member_of_the_firm_and_stays_optional",
    "test_control_operator_finance_record_keeps_each_record_of_its_own_firm",
    "test_control_operator_finance_records_keep_the_firms_own_records",
    "test_every_finance_row_stores_only_resolved_ids",
    "test_finding_billing_rate_refuses_a_member_of_another_firm_like_one_that_does_not_exist",
    "test_finding_credit_note_refuses_a_refund_that_belongs_to_no_firm",
    "test_finding_operator_finance_record_refuses_a_firm_that_does_not_exist",
    "test_finding_operator_finance_record_refuses_a_record_of_another_firm",
    "test_finding_operator_finance_row_without_a_firm_takes_one_firm_from_its_records",
    "test_finding_provider_reference_of_another_firms_order_is_refused",
    "test_finding_provider_reference_shared_by_two_firms_is_never_guessed",
    "test_only_a_resolved_membership_reaches_a_billing_rate_row",
    "_ensure_migrations",
]

pytestmark = pytest.mark.postgres


@pytest.fixture
def client(isolated_postgres_client: TestClient) -> TestClient:
    return isolated_postgres_client
