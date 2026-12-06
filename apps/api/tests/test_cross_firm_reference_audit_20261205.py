"""A request id is stored in a foreign key only when its row belongs to the firm.

Audit of 5 December 2026 (ledger entry ``EH-TENANT-FK-02``). After the
communication client defect (``EH-TENANT-FK-01``), every column that points at
a firm-owned table through a plain single-column foreign key was traced from
each writer back to its source. Almost every writer resolves the id through a
firm-scoped lookup or sets it on the server. The writers pinned here still
store the id from the request as sent.

Every test marked "finding" failed on the audited commit (``b247c470``): its
writer stored the other firm's id. Once the writer resolves the id first,
nothing is stored and the answer is the same as for an id that does not exist.
The tests marked "control" keep the accepted cases accepted.

Two groups:

* Firm user (fixed): ``POST /api/admin/matter-billing/{profile_id}/rates``
  stored ``membership_id`` unchecked, so a workspace admin of one firm could
  save a rate that names a member of another firm, and an unknown id raised an
  unhandled foreign-key error. The writer now resolves the id within the
  caller's firm and answers 404 "Company membership not found." for both.
* Platform operator (open, failing by design): the finance record writers
  store the firm and the record ids from the request without checking that the
  records belong to that firm. The caller is a platform operator, not a firm
  user, so this is a record consistency gap rather than a way for one firm to
  reach another.
"""

from __future__ import annotations

import ast
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from caseops_api.core.settings import get_settings
from tests.test_auth_company import auth_headers, bootstrap_company
from tests.test_p0_paid_production_safety import _seed_platform_step_up

# bootstrap_company() signs this owner up; naming the same address as the
# platform founder lets one sign-in drive the firm writers and the operator
# writers.
FOUNDER_EMAIL = "owner@asterlegal.in"

RATES = "/api/admin/matter-billing"
PLATFORM = "/api/platform-admin"
SOURCE = Path(__file__).resolve().parents[1] / "src" / "caseops_api"

MEMBERSHIP_REFUSED = {"http": 404, "status": 404, "detail": "Company membership not found."}


def _answer(response) -> dict[str, object]:
    """The parts of a refusal a caller could tell two misses apart by."""
    body = response.json()
    parts = {key: body.get(key) for key in ("type", "title", "status", "detail", "code")}
    return {"http": response.status_code, **parts}


def _rows(model, company_id: str, *columns: str) -> list[tuple]:
    from caseops_api.db.session import get_session_factory

    with get_session_factory()() as session:
        return [
            tuple(getattr(row, column) for column in columns)
            for row in session.scalars(select(model).where(model.company_id == company_id))
        ]


@pytest.fixture
def firms(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> SimpleNamespace:
    """Firm A (the caller) and firm B, whose rows firm A must never reference."""
    monkeypatch.setenv("CASEOPS_PLATFORM_SUPER_ADMIN_EMAIL", FOUNDER_EMAIL)
    get_settings.cache_clear()
    firm_a = bootstrap_company(client)
    headers_a = auth_headers(str(firm_a["access_token"]))
    firm_b = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": "Firm B LLP",
            "company_slug": "firm-b-reference-audit",
            "company_type": "law_firm",
            "owner_full_name": "Firm B Owner",
            "owner_email": "owner@firm-b.example",
            "owner_password": "OtherStrong!234",
        },
    )
    assert firm_b.status_code == 200, firm_b.text
    # The second sign-up must not have changed who the bearer token speaks for.
    me = client.get("/api/auth/me", headers=headers_a)
    assert me.status_code == 200, me.text
    assert me.json()["company"]["id"] == firm_a["company"]["id"]
    return SimpleNamespace(
        company_a=str(firm_a["company"]["id"]),
        membership_a=str(firm_a["membership"]["id"]),
        headers_a=headers_a,
        company_b=str(firm_b.json()["company"]["id"]),
        membership_b=str(firm_b.json()["membership"]["id"]),
        headers_b=auth_headers(str(firm_b.json()["access_token"])),
    )


# --------------------------------------------------------------------------
# Firm user: matter billing rate
# --------------------------------------------------------------------------


def _billing_profile(client: TestClient, headers: dict[str, str]) -> str:
    response = client.post(RATES, headers=headers, json={"name": "Standard rates"})
    assert response.status_code == 200, response.text
    return str(response.json()["id"])


def _stored_rates(company_id: str) -> list[tuple]:
    from caseops_api.db.models import MatterBillingRate

    return _rows(MatterBillingRate, company_id, "membership_id")


def test_finding_billing_rate_refuses_a_member_of_another_firm_like_one_that_does_not_exist(
    client: TestClient, firms: SimpleNamespace,
) -> None:
    profile = _billing_profile(client, firms.headers_a)
    path = f"{RATES}/{profile}/rates"
    body = {"rate_scope": "user", "amount_minor_per_hour": 450000}

    foreign = client.post(
        path, headers=firms.headers_a, json={**body, "membership_id": firms.membership_b},
    )
    assert _stored_rates(firms.company_a) == [], (
        "a billing rate naming a member of another firm was written"
    )
    foreign_answer = _answer(foreign)
    assert {key: foreign_answer[key] for key in MEMBERSHIP_REFUSED} == MEMBERSHIP_REFUSED, (
        foreign.text
    )

    for missing in (str(uuid4()), "", "not-a-membership-id"):
        unknown = client.post(
            path, headers=firms.headers_a, json={**body, "membership_id": missing},
        )
        assert _answer(unknown) == foreign_answer, (missing, unknown.text)
    assert _stored_rates(firms.company_a) == []
    listing = client.get(RATES, headers=firms.headers_a)
    assert [p["rates"] for p in listing.json()["profiles"]] == [[]]

    # Firm B's own rates are untouched by firm A's attempts, and firm B can
    # still name its own member.
    own_b = client.post(
        f"{RATES}/{_billing_profile(client, firms.headers_b)}/rates",
        headers=firms.headers_b,
        json={**body, "membership_id": firms.membership_b},
    )
    assert own_b.status_code == 200, own_b.text
    assert _stored_rates(firms.company_b) == [(firms.membership_b,)]


def test_only_a_resolved_membership_reaches_a_billing_rate_row() -> None:
    """Source audit of every ``MatterBillingRate(...)`` constructor in the API.

    The one writer passes the local name ``membership_id`` that it assigned
    from ``_rate_membership_id``. A new writer that sets the column, or one
    that goes back to the request value, fails here until it resolves the id
    the same way. Attribute assignment on a loaded rate is outside what this
    can see; there is none today.
    """
    passed: dict[str, list[str]] = {}
    for path in sorted(SOURCE.rglob("*.py")):
        source = path.read_text(encoding="utf-8")
        if "MatterBillingRate(" not in source:
            continue
        for node in ast.walk(ast.parse(source)):
            if not (
                isinstance(node, ast.Call) and getattr(node.func, "id", "") == "MatterBillingRate"
            ):
                continue
            for keyword in node.keywords:
                # ``**values`` could carry the column unseen, so it counts too.
                if keyword.arg in ("membership_id", None):
                    module = path.relative_to(SOURCE).as_posix()
                    passed.setdefault(module, []).append(ast.unparse(keyword.value))
    assert passed == {"services/matter_billing.py": ["membership_id"]}

    writer = ast.parse((SOURCE / "services" / "matter_billing.py").read_text(encoding="utf-8"))
    function = next(
        node for node in ast.walk(writer)
        if isinstance(node, ast.FunctionDef) and node.name == "add_billing_rate"
    )
    assigned = [
        ast.unparse(node.value.func if isinstance(node.value, ast.Call) else node.value)
        for node in ast.walk(function)
        if isinstance(node, ast.Assign)
        and any(isinstance(t, ast.Name) and t.id == "membership_id" for t in node.targets)
    ]
    assert assigned == ["_rate_membership_id"]


def test_control_billing_rate_keeps_a_member_of_the_firm_and_stays_optional(
    client: TestClient, firms: SimpleNamespace,
) -> None:
    profile = _billing_profile(client, firms.headers_a)
    path = f"{RATES}/{profile}/rates"

    named = client.post(
        path,
        headers=firms.headers_a,
        json={
            "rate_scope": "user",
            "membership_id": firms.membership_a,
            "amount_minor_per_hour": 450000,
        },
    )
    default = client.post(
        path, headers=firms.headers_a, json={"rate_scope": "default", "amount_minor_per_hour": 1},
    )

    assert named.status_code == 200, named.text
    assert named.json()["membership_id"] == firms.membership_a
    assert default.status_code == 200, default.text
    assert default.json()["membership_id"] is None
    assert sorted(_stored_rates(firms.company_a), key=str) == sorted(
        [(firms.membership_a,), (None,)], key=str,
    )


# --------------------------------------------------------------------------
# Platform operator: finance records
# --------------------------------------------------------------------------


@pytest.fixture
def operator(client: TestClient, firms: SimpleNamespace) -> SimpleNamespace:
    """The platform operator, plus finance records that belong to firm B.

    Firm B's records are created the way production creates them: its
    subscription by the billing service, its refund, credit note and manual
    invoice through the operator API with firm B named throughout. Only the
    payment order is inserted directly (a provider checkout creates it).
    """
    from caseops_api.db.models import BillingPaymentOrder, Company
    from caseops_api.db.session import get_session_factory
    from caseops_api.services.saas_billing import ensure_grandfathered_subscription

    headers = firms.headers_a
    seeded = client.get(f"{PLATFORM}/pine-labs/uat-readiness", headers=headers)
    assert seeded.status_code == 200, seeded.text
    _seed_platform_step_up(purpose="billing_export")

    with get_session_factory()() as session:
        subscriptions = {}
        for company_id in (firms.company_a, firms.company_b):
            company = session.get(Company, company_id)
            assert company is not None
            subscriptions[company_id] = ensure_grandfathered_subscription(session, company).id
        order = BillingPaymentOrder(
            company_id=firms.company_b,
            subscription_id=subscriptions[firms.company_b],
            merchant_reference="reference-audit-firm-b-order",
        )
        session.add(order)
        session.commit()
        order_b = order.id
    subscription_b = subscriptions[firms.company_b]

    refund = client.post(
        f"{PLATFORM}/finance/refunds",
        headers=headers,
        json={
            "company_id": firms.company_b,
            "subscription_id": subscription_b,
            "payment_order_id": order_b,
            "provider_reference_id": "RF-FIRM-B",
            "amount_minor": 100,
        },
    )
    assert refund.status_code == 200, refund.text
    credit_note = client.post(
        f"{PLATFORM}/finance/credit-notes",
        headers=headers,
        json={
            "company_id": firms.company_b,
            "subscription_id": subscription_b,
            "credit_note_number": "CN-FIRM-B",
            "amount_minor": 100,
        },
    )
    assert credit_note.status_code == 200, credit_note.text
    invoice = client.post(
        f"{PLATFORM}/manual-invoices",
        headers=headers,
        json={
            "company_id": firms.company_b,
            "subscription_id": subscription_b,
            "invoice_number": "MI-FIRM-B",
            "amount_minor": 100,
            "reason": "Firm B annual invoice",
        },
    )
    assert invoice.status_code == 200, invoice.text
    return SimpleNamespace(
        headers=headers,
        subscription_a=subscriptions[firms.company_a],
        foreign={
            "subscription_id": subscription_b,
            "payment_order_id": order_b,
            "refund_record_id": str(refund.json()["id"]),
            "credit_note_id": str(credit_note.json()["id"]),
            "invoice_id": str(invoice.json()["id"]),
        },
    )


def _operator_writers() -> dict[str, dict[str, object]]:
    from caseops_api.db.models import (
        BillingChargebackDispute,
        BillingCreditNote,
        BillingManualInvoice,
        BillingRefundRecord,
        BillingTDSReconciliationRow,
    )

    return {
        "credit-note": {
            "path": f"{PLATFORM}/finance/credit-notes",
            "model": BillingCreditNote,
            "body": {"credit_note_number": "CN-FIRM-A", "amount_minor": 100},
        },
        "tds-row": {
            "path": f"{PLATFORM}/finance/tds",
            "model": BillingTDSReconciliationRow,
            "body": {"financial_year": "2026-27", "gross_amount_minor": 100},
        },
        "refund": {
            "path": f"{PLATFORM}/finance/refunds",
            "model": BillingRefundRecord,
            "body": {"provider_reference_id": "RF-FIRM-A", "amount_minor": 100},
        },
        "chargeback": {
            "path": f"{PLATFORM}/finance/chargebacks",
            "model": BillingChargebackDispute,
            "body": {"provider_reference_id": "CB-FIRM-A", "amount_minor": 100},
        },
        "manual-invoice": {
            "path": f"{PLATFORM}/manual-invoices",
            "model": BillingManualInvoice,
            "body": {"invoice_number": "MI-FIRM-A", "amount_minor": 100, "reason": "Audit probe"},
        },
    }


# One case per unchecked column: (writer, request field that names the record).
OPERATOR_FINDINGS = [
    ("credit-note", "subscription_id"),
    ("credit-note", "payment_order_id"),
    ("credit-note", "refund_record_id"),
    ("tds-row", "subscription_id"),
    ("tds-row", "invoice_id"),
    ("tds-row", "credit_note_id"),
    ("refund", "subscription_id"),
    ("refund", "payment_order_id"),
    ("chargeback", "payment_order_id"),
    ("manual-invoice", "subscription_id"),
]


@pytest.mark.parametrize(("writer", "field"), OPERATOR_FINDINGS)
def test_finding_operator_finance_record_refuses_a_record_of_another_firm(
    client: TestClient,
    firms: SimpleNamespace,
    operator: SimpleNamespace,
    writer: str,
    field: str,
) -> None:
    target = _operator_writers()[writer]
    base = {**target["body"], "company_id": firms.company_a}  # type: ignore[dict-item]

    foreign = client.post(
        target["path"],  # type: ignore[arg-type]
        headers=operator.headers,
        json={**base, field: operator.foreign[field]},
    )
    assert _rows(target["model"], firms.company_a, field) == [], (
        f"a {writer} for firm A naming firm B's {field} was written"
    )
    assert foreign.status_code in (400, 404, 409, 422), foreign.text

    unknown = client.post(
        target["path"],  # type: ignore[arg-type]
        headers=operator.headers,
        json={**base, field: str(uuid4())},
    )
    assert _answer(unknown) == _answer(foreign), unknown.text
    assert _rows(target["model"], firms.company_a, field) == []


def test_control_operator_finance_records_keep_the_firms_own_records(
    client: TestClient, firms: SimpleNamespace, operator: SimpleNamespace,
) -> None:
    writers = _operator_writers()
    for writer in ("credit-note", "tds-row", "refund", "manual-invoice"):
        target = writers[writer]
        response = client.post(
            target["path"],  # type: ignore[arg-type]
            headers=operator.headers,
            json={
                **target["body"],  # type: ignore[dict-item]
                "company_id": firms.company_a,
                "subscription_id": operator.subscription_a,
            },
        )
        assert response.status_code == 200, (writer, response.text)
        assert _rows(target["model"], firms.company_a, "subscription_id") == [
            (operator.subscription_a,)
        ], writer
