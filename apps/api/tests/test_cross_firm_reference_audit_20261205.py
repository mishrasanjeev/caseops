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
* Platform operator (fixed): the finance record writers (refunds,
  chargebacks, credit notes, TDS rows and manual invoices) stored the firm and
  the record ids from the request without checking that the records belong to
  that firm. The caller is a platform operator, not a firm user, so this was a
  record consistency gap rather than a way for one firm to reach another. Every
  writer now passes its ids through ``resolve_finance_references``: a record
  of another firm, an unknown id and a record that belongs to no firm get the
  same 404 for that kind of record, an unknown firm gets 404 "Company not
  found.", and a row that names no firm takes the firm of its records.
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
    # Each sign-up sets a session cookie, and authentication reads the cookie
    # before the bearer header. The SQLite client drops cookies from bearer
    # requests; the PostgreSQL client keeps them. Every request here names its
    # actor with a bearer token, so clear the jar rather than let firm B's
    # cookie speak for firm A.
    client.cookies.clear()
    # The second sign-up must not have changed who the bearer token speaks for.
    me = client.get("/api/auth/me", headers=headers_a)
    assert me.status_code == 200, me.text
    assert me.json()["company"]["id"] == firm_a["company"]["id"]
    me_b = client.get("/api/auth/me", headers=auth_headers(str(firm_b.json()["access_token"])))
    assert me_b.status_code == 200, me_b.text
    assert me_b.json()["company"]["id"] == firm_b.json()["company"]["id"]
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

    for missing in (str(uuid4()), "", "not-a-membership-id", "nul\u0000id"):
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


REFERENCE_REFUSALS = {
    "subscription_id": "Subscription not found.",
    "payment_order_id": "Payment order not found.",
    "refund_record_id": "Refund record not found.",
    "invoice_id": "Invoice not found.",
    "credit_note_id": "Credit note not found.",
}


def _refusal(detail: str) -> dict[str, object]:
    return {"http": 404, "status": 404, "detail": detail}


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
    before = _counts()

    foreign = client.post(
        target["path"],  # type: ignore[arg-type]
        headers=operator.headers,
        json={**base, field: operator.foreign[field]},
    )
    assert _rows(target["model"], firms.company_a, field) == [], (
        f"a {writer} for firm A naming firm B's {field} was written"
    )
    assert foreign.status_code in (400, 404, 409, 422), foreign.text
    refused = _refusal(REFERENCE_REFUSALS[field])
    foreign_answer = _answer(foreign)
    assert {key: foreign_answer[key] for key in refused} == refused, foreign.text

    for missing in (str(uuid4()), "", "nul\u0000id"):
        unknown = client.post(
            target["path"],  # type: ignore[arg-type]
            headers=operator.headers,
            json={**base, field: missing},
        )
        assert _answer(unknown) == _answer(foreign), (missing, unknown.text)
    assert _rows(target["model"], firms.company_a, field) == []
    # Nothing at all was written: no finance row and no platform audit event.
    assert _counts() == before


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


# --------------------------------------------------------------------------
# Platform operator: the whole resolver contract
# --------------------------------------------------------------------------


def _row(model, row_id: str, *columns: str) -> tuple | None:
    from caseops_api.db.session import get_session_factory

    with get_session_factory()() as session:
        row = session.get(model, row_id)
        return None if row is None else tuple(getattr(row, column) for column in columns)


def _counts() -> dict[str, int]:
    """Every finance table plus the platform audit trail, to prove a refusal wrote nothing."""
    from sqlalchemy import func

    from caseops_api.db.models import PlatformAdminAuditEvent
    from caseops_api.db.session import get_session_factory

    models = [target["model"] for target in _operator_writers().values()]
    with get_session_factory()() as session:
        return {
            model.__tablename__: session.scalar(select(func.count()).select_from(model))
            for model in [*models, PlatformAdminAuditEvent]
        }


@pytest.fixture
def own(client: TestClient, firms: SimpleNamespace, operator: SimpleNamespace) -> dict[str, str]:
    """Firm A's own record of every kind a finance row can name."""
    from caseops_api.db.models import BillingPaymentOrder
    from caseops_api.db.session import get_session_factory

    with get_session_factory()() as session:
        order = BillingPaymentOrder(
            company_id=firms.company_a,
            subscription_id=operator.subscription_a,
            merchant_reference="reference-audit-firm-a-order",
        )
        session.add(order)
        session.commit()
        order_a = order.id
    created = {}
    for name, path, body in (
        (
            "refund_record_id",
            "finance/refunds",
            {"payment_order_id": order_a, "provider_reference_id": "RF-FIRM-A-OWN"},
        ),
        ("credit_note_id", "finance/credit-notes", {"credit_note_number": "CN-FIRM-A-OWN"}),
        (
            "invoice_id",
            "manual-invoices",
            {"invoice_number": "MI-FIRM-A-OWN", "reason": "Firm A own invoice"},
        ),
    ):
        response = client.post(
            f"{PLATFORM}/{path}",
            headers=operator.headers,
            json={**body, "company_id": firms.company_a, "amount_minor": 100},
        )
        assert response.status_code == 200, response.text
        created[name] = str(response.json()["id"])
    return {
        "subscription_id": operator.subscription_a,
        "payment_order_id": order_a,
        **created,
    }


@pytest.mark.parametrize(("writer", "field"), OPERATOR_FINDINGS)
def test_control_operator_finance_record_keeps_each_record_of_its_own_firm(
    client: TestClient,
    firms: SimpleNamespace,
    operator: SimpleNamespace,
    own: dict[str, str],
    writer: str,
    field: str,
) -> None:
    target = _operator_writers()[writer]
    response = client.post(
        target["path"],  # type: ignore[arg-type]
        headers=operator.headers,
        json={**target["body"], "company_id": firms.company_a, field: own[field]},  # type: ignore[dict-item]
    )
    assert response.status_code == 200, response.text
    assert _row(target["model"], str(response.json()["id"]), "company_id", field) == (
        firms.company_a,
        own[field],
    )
    if (writer, field) == ("refund", "payment_order_id"):
        # With no subscription named, a refund takes its own order's subscription.
        assert _row(target["model"], str(response.json()["id"]), "subscription_id") == (
            operator.subscription_a,
        )


@pytest.mark.parametrize(
    "writer", ["credit-note", "tds-row", "refund", "chargeback", "manual-invoice"],
)
def test_finding_operator_finance_record_refuses_a_firm_that_does_not_exist(
    client: TestClient, operator: SimpleNamespace, writer: str,
) -> None:
    target = _operator_writers()[writer]
    before = _counts()
    for missing in (str(uuid4()), "", "nul\u0000id"):
        response = client.post(
            target["path"],  # type: ignore[arg-type]
            headers=operator.headers,
            json={**target["body"], "company_id": missing},  # type: ignore[dict-item]
        )
        answer = _answer(response)
        assert {key: answer[key] for key in ("http", "status", "detail")} == _refusal(
            "Company not found."
        ), (missing, response.text)
    assert _counts() == before


def test_finding_operator_finance_row_without_a_firm_takes_one_firm_from_its_records(
    client: TestClient, firms: SimpleNamespace, operator: SimpleNamespace, own: dict[str, str],
) -> None:
    from caseops_api.db.models import BillingRefundRecord, BillingTDSReconciliationRow

    tds = f"{PLATFORM}/finance/tds"
    body = {"financial_year": "2026-27", "gross_amount_minor": 100}

    # Records of two firms cannot meet on one row, whichever comes first.
    before = _counts()
    mixed = client.post(
        tds,
        headers=operator.headers,
        json={
            **body,
            "subscription_id": operator.foreign["subscription_id"],
            "invoice_id": own["invoice_id"],
        },
    )
    answer = _answer(mixed)
    assert {key: answer[key] for key in ("http", "status", "detail")} == _refusal(
        "Invoice not found."
    ), mixed.text
    assert _counts() == before

    # Records of one firm give the row that firm.
    same = client.post(
        tds,
        headers=operator.headers,
        json={
            **body,
            "subscription_id": operator.foreign["subscription_id"],
            "invoice_id": operator.foreign["invoice_id"],
        },
    )
    assert same.status_code == 200, same.text
    assert _row(
        BillingTDSReconciliationRow, str(same.json()["id"]), "company_id", "invoice_id",
    ) == (firms.company_b, operator.foreign["invoice_id"])

    # A refund naming only an order takes the order's firm and subscription,
    # as it did before the fix.
    by_order = client.post(
        f"{PLATFORM}/finance/refunds",
        headers=operator.headers,
        json={"payment_order_id": operator.foreign["payment_order_id"], "amount_minor": 1},
    )
    assert by_order.status_code == 200, by_order.text
    assert _row(
        BillingRefundRecord,
        str(by_order.json()["id"]),
        "company_id",
        "subscription_id",
        "payment_order_id",
    ) == (
        firms.company_b,
        operator.foreign["subscription_id"],
        operator.foreign["payment_order_id"],
    )

    # A row with no firm and no records stays an unattributed row, as before.
    bare = client.post(tds, headers=operator.headers, json=body)
    assert bare.status_code == 200, bare.text
    assert _row(BillingTDSReconciliationRow, str(bare.json()["id"]), "company_id") == (None,)


@pytest.mark.parametrize("writer", ["refund", "chargeback"])
def test_finding_provider_reference_of_another_firms_order_is_refused(
    client: TestClient, firms: SimpleNamespace, operator: SimpleNamespace, writer: str,
) -> None:
    """A provider reference that matches an order is held to the firm like an order id."""
    target = _operator_writers()[writer]
    path = target["path"]
    model = target["model"]
    reference = "reference-audit-firm-b-order"  # firm B's order, by merchant reference

    before = _counts()
    foreign = client.post(
        path,  # type: ignore[arg-type]
        headers=operator.headers,
        json={**target["body"], "company_id": firms.company_a, "provider_order_id": reference},  # type: ignore[dict-item]
    )
    answer = _answer(foreign)
    assert {key: answer[key] for key in ("http", "status", "detail")} == _refusal(
        "Payment order not found."
    ), foreign.text
    assert _counts() == before

    # Named without a firm, the reference links the order and takes its firm.
    linked = client.post(
        path,  # type: ignore[arg-type]
        headers=operator.headers,
        json={**target["body"], "provider_order_id": reference},  # type: ignore[dict-item]
    )
    assert linked.status_code == 200, linked.text
    assert _row(model, str(linked.json()["id"]), "company_id", "payment_order_id") == (
        firms.company_b,
        operator.foreign["payment_order_id"],
    )

    # A reference that matches no order is still kept on an unmatched row.
    unmatched = client.post(
        path,  # type: ignore[arg-type]
        headers=operator.headers,
        json={
            **target["body"],  # type: ignore[dict-item]
            "provider_reference_id": f"{writer}-unmatched",
            "company_id": firms.company_a,
            "provider_order_id": "provider-order-with-no-match",
        },
    )
    assert unmatched.status_code == 200, unmatched.text
    assert _row(model, str(unmatched.json()["id"]), "company_id", "payment_order_id") == (
        firms.company_a,
        None,
    )


def test_finding_credit_note_refuses_a_refund_that_belongs_to_no_firm(
    client: TestClient, firms: SimpleNamespace, operator: SimpleNamespace,
) -> None:
    """A refund recorded with no firm and no order cannot be shown to be any firm's."""
    refund = client.post(
        f"{PLATFORM}/finance/refunds",
        headers=operator.headers,
        json={"provider_reference_id": "RF-NO-FIRM", "amount_minor": 1},
    )
    assert refund.status_code == 200, refund.text
    refund_id = str(refund.json()["id"])

    before = _counts()
    for company_id in (firms.company_a, firms.company_b):
        response = client.post(
            f"{PLATFORM}/finance/credit-notes",
            headers=operator.headers,
            json={
                "company_id": company_id,
                "credit_note_number": f"CN-{company_id[:8]}",
                "refund_record_id": refund_id,
            },
        )
        answer = _answer(response)
        assert {key: answer[key] for key in ("http", "status", "detail")} == _refusal(
            "Refund record not found."
        ), response.text
    assert _counts() == before


@pytest.mark.parametrize("writer", ["refund", "chargeback"])
def test_finding_provider_reference_shared_by_two_firms_is_never_guessed(
    client: TestClient, firms: SimpleNamespace, operator: SimpleNamespace, writer: str,
) -> None:
    """Provider ids are not unique across firms, so the lookup must not pick one at random."""
    from caseops_api.db.models import BillingPaymentOrder
    from caseops_api.db.session import get_session_factory

    shared = f"shared-provider-order-{writer}"
    orders = {}
    with get_session_factory()() as session:
        # Firm B's order is the older one, so an unscoped lookup would find it first.
        for company_id in (firms.company_b, firms.company_a):
            order = BillingPaymentOrder(
                company_id=company_id,
                merchant_reference=f"{shared}-{company_id}",
                provider_order_id=shared,
            )
            session.add(order)
            session.commit()
            orders[company_id] = order.id
    target = _operator_writers()[writer]
    path, model = target["path"], target["model"]

    # A named firm links its own order, never the other firm's.
    own = client.post(
        path,  # type: ignore[arg-type]
        headers=operator.headers,
        json={**target["body"], "company_id": firms.company_a, "provider_order_id": shared},  # type: ignore[dict-item]
    )
    assert own.status_code == 200, own.text
    assert _row(model, str(own.json()["id"]), "company_id", "payment_order_id") == (
        firms.company_a,
        orders[firms.company_a],
    )

    # With no firm named, a reference two firms share is refused, not guessed.
    before = _counts()
    unnamed = client.post(
        path,  # type: ignore[arg-type]
        headers=operator.headers,
        json={
            **target["body"],  # type: ignore[dict-item]
            "provider_reference_id": f"{writer}-unnamed",
            "provider_order_id": shared,
        },
    )
    assert unnamed.status_code == 409, unnamed.text
    assert "more than one firm" in unnamed.json()["detail"]
    assert _counts() == before

    # An empty payment order id is an unknown id, not "no id": the matching
    # provider reference does not stand in for it.
    empty = client.post(
        path,  # type: ignore[arg-type]
        headers=operator.headers,
        json={
            **target["body"],  # type: ignore[dict-item]
            "provider_reference_id": f"{writer}-empty",
            "company_id": firms.company_a,
            "payment_order_id": "",
            "provider_order_id": shared,
        },
    )
    answer = _answer(empty)
    assert {key: answer[key] for key in ("http", "status", "detail")} == _refusal(
        "Payment order not found."
    ), empty.text
    assert _counts() == before


# Every firm-owned foreign key a finance row can carry, by model. Introspected
# below so a new column cannot slip past the source audit.
FINANCE_MODELS = (
    "BillingRefundRecord",
    "BillingChargebackDispute",
    "BillingCreditNote",
    "BillingTDSReconciliationRow",
    "BillingManualInvoice",
)
_SCOPES = (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Lambda)


def _own_nodes(scope: ast.AST):
    """The nodes of one scope, not descending into nested functions or classes."""
    stack = list(ast.iter_child_nodes(scope))
    while stack:
        node = stack.pop()
        yield node
        if not isinstance(node, _SCOPES):
            stack.extend(ast.iter_child_nodes(node))


def _model_named(node: ast.AST) -> str | None:
    """``BillingCreditNote`` or ``models.BillingCreditNote`` -> the model name."""
    name = node.id if isinstance(node, ast.Name) else getattr(node, "attr", None)
    return name if name in FINANCE_MODELS else None


def test_every_finance_row_stores_only_resolved_ids() -> None:
    """Source audit of every place a platform finance record is created.

    For each of the five finance models, in every module under ``caseops_api``
    that mentions one:

    * every constructor (``BillingX(...)`` or ``module.BillingX(...)``) sits in
      a function, passes no ``**`` mapping, and passes every firm-owned foreign
      key (the firm included) as the same-named attribute of a local that
      ``resolve_finance_references`` returned in that function;
    * no ``insert(...)`` or ``update(...)`` statement targets one of them;
    * no function that names one of them assigns one of those columns as an
      attribute or calls ``setattr``.

    What this cannot see: raw SQL text, an assignment in a function that is
    handed a row without naming its model, and code outside ``caseops_api``
    (``scripts/``). None of these writes a finance row today.
    """
    from caseops_api.db import models

    platform_tables = {"platform_admin_memberships"}
    columns = {
        name: {
            column.name
            for column in getattr(models, name).__table__.columns
            if any(fk.column.table.name not in platform_tables for fk in column.foreign_keys)
        }
        for name in FINANCE_MODELS
    }
    assert columns == {
        "BillingRefundRecord": {"payment_order_id", "company_id", "subscription_id"},
        "BillingChargebackDispute": {"payment_order_id", "company_id"},
        "BillingCreditNote": {
            "company_id", "subscription_id", "payment_order_id", "refund_record_id",
        },
        "BillingTDSReconciliationRow": {
            "company_id", "subscription_id", "invoice_id", "credit_note_id",
        },
        "BillingManualInvoice": {
            "company_id",
            "subscription_id",
            "payment_order_id",
            "checkout_session_id",
        },
    }
    every_column = set().union(*columns.values())

    constructors: dict[str, list[str]] = {}
    for path in sorted(SOURCE.rglob("*.py")):
        source = path.read_text(encoding="utf-8")
        if not any(name in source for name in FINANCE_MODELS):
            continue
        module = path.relative_to(SOURCE).as_posix()
        tree = ast.parse(source)
        scopes = [tree, *(node for node in ast.walk(tree) if isinstance(node, _SCOPES))]
        for scope in scopes:
            where = f"{module}:{getattr(scope, 'name', '<module>')}"
            nodes = list(_own_nodes(scope))
            is_function = isinstance(scope, ast.FunctionDef | ast.AsyncFunctionDef)
            resolved = {
                target.id
                for node in nodes
                if isinstance(node, ast.Assign)
                and isinstance(node.value, ast.Call)
                and (
                    getattr(node.value.func, "id", None)
                    or getattr(node.value.func, "attr", None)
                ) == "resolve_finance_references"
                for target in node.targets
                if isinstance(target, ast.Name)
            }
            names_a_model = any(_model_named(node) for node in nodes)
            for node in nodes:
                if not isinstance(node, ast.Call):
                    continue
                callee = getattr(node.func, "id", None) or getattr(node.func, "attr", None)
                assert not (
                    callee in ("insert", "update")
                    and any(_model_named(argument) for argument in node.args)
                ), f"{where} writes with {ast.unparse(node)[:80]}"
                assert not (names_a_model and callee == "setattr"), f"{where} calls setattr"
                model = _model_named(node.func)
                if model is None:
                    continue
                assert is_function, f"{where} constructs {model} outside a function"
                constructors.setdefault(module, []).append(f"{scope.name}:{model}")  # type: ignore[attr-defined]
                passed = {}
                for keyword in node.keywords:
                    assert keyword.arg is not None, f"{where} passes ** to {model}"
                    if keyword.arg in columns[model]:
                        passed[keyword.arg] = keyword.value
                for column, value in passed.items():
                    assert (
                        isinstance(value, ast.Attribute)
                        and value.attr == column
                        and isinstance(value.value, ast.Name)
                        and value.value.id in resolved
                    ), f"{where} stores {model}.{column} = {ast.unparse(value)}"
                assert set(passed) == columns[model], (
                    f"{where} leaves {sorted(columns[model] - set(passed))} unset"
                )
            if names_a_model:
                for node in nodes:
                    targets = (
                        node.targets if isinstance(node, ast.Assign)
                        else [node.target] if isinstance(node, ast.AugAssign | ast.AnnAssign)
                        else []
                    )
                    for target in targets:
                        assert not (
                            isinstance(target, ast.Attribute) and target.attr in every_column
                        ), f"{where} assigns {ast.unparse(target)}"

    for found in constructors.values():
        found.sort()
    assert constructors == {
        "services/production_safety.py": [
            "create_chargeback_record:BillingChargebackDispute",
            "create_credit_note:BillingCreditNote",
            "create_refund_record:BillingCreditNote",
            "create_refund_record:BillingRefundRecord",
            "create_refund_record:BillingRefundRecord",
            "create_tds_row:BillingTDSReconciliationRow",
        ],
        "services/saas_billing.py": [
            "_record_refund_accounting:BillingCreditNote",
            "_record_refund_accounting:BillingRefundRecord",
            "platform_create_manual_invoice:BillingManualInvoice",
        ],
        "services/saas_wallet_and_invoicing.py": [
            "issue_saas_invoice_for_payment:BillingManualInvoice",
        ],
    }
