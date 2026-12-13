"""Comprehensive Bugs (7) backend verification for Lane A:
BUG-001, BUG-002, BUG-003, BUG-004, BUG-007, BUG-008, BUG-009, BUG-010,
BUG-013, BUG-014, BUG-015, BUG-020, and BUG-026.
"""

from __future__ import annotations

import json
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import select, text
from sqlalchemy.exc import DatabaseError

from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    AuditEvent,
    CompanyNotice,
    CompanyNoticeMatterLink,
    IpFilingTransaction,
    IpFilingTransactionCorrection,
    MatterAccessGrant,
)
from caseops_api.db.session import get_session_factory
from caseops_api.schemas.ip_access import IpAccessChangeRequest
from caseops_api.schemas.ip_filing import (
    IpFilingConfirmationTransactionRequest,
    IpFilingPreparationTransactionRequest,
    IpFilingTransactionCorrectionRequest,
)
from caseops_api.schemas.ip_international import TrademarkInternationalRecordCreateRequest
from caseops_api.schemas.ip_lifecycle import IpLifecycleTransitionRequest
from caseops_api.schemas.ip_operations import (
    IpCostItemCorrectionRequest,
    IpCostItemCreateRequest,
    IpDocketCreateRequest,
    IpRelatedRightObligationCompleteRequest,
    IpRelatedRightObligationCreateRequest,
    IpTitleInterestCreateRequest,
    ManualTrademarkApplicationCreateRequest,
)
from caseops_api.schemas.ip_records import (
    IpApplicationNumberCreate,
    IpIdentifierCreate,
)
from caseops_api.schemas.ip_renewal_tracker import IpPortfolioDatesUpdate
from caseops_api.schemas.shared_work import (
    IpSharedHearingCreateRequest,
    IpSharedHearingUpdateRequest,
)
from tests.test_auth_company import auth_headers, bootstrap_company
from tests.test_clients import _mk_matter


def _manual_tm_payload(
    *,
    title: str = "Aster Core Trademark",
    asset_title: str = "ASTER",
    jurisdiction: str = "IN",
    office: str = "Trade Marks Registry Mumbai",
    filing_phase: str = "pre_filing",
    application_number: str | None = None,
    applicant_name: str = "Aster Ventures Pvt Ltd",
    classes: list[dict[str, object]] | None = None,
    confirm_duplicate: bool = False,
    matter_id: str | None = None,
) -> dict[str, object]:
    return {
        "title": title,
        "matter_id": matter_id,
        "restricted": False,
        "confirm_duplicate": confirm_duplicate,
        "asset_title": asset_title,
        "jurisdiction": jurisdiction,
        "office": office,
        "filing_phase": filing_phase,
        "source_pending_identifier_allocation": False,
        "application_number": (
            {
                "raw_value": application_number,
                "source": "manual",
                "effective_from": "2026-08-15",
                "is_primary": True,
            }
            if application_number is not None
            else None
        ),
        "particulars": {
            "form_key": "TM-A",
            "form_version": "2026.1",
            "mark_kind": "word",
            "representation": {
                "text": asset_title,
                "evidence_reference": "document:mark-specimen",
            },
            "classes": classes
            or [{"class_number": 9, "specification": "Downloadable software applications"}],
            "use_priority": None,
            "parties": [{"role": "applicant", "name": applicant_name}],
            "agent": None,
            "filing_manifest": [
                {
                    "key": "representation",
                    "label": "Mark representation",
                    "required": True,
                    "evidence_reference": "document:mark-specimen",
                }
            ],
        },
    }


def _docket_payload(
    *,
    title: str = "Solara Brand Docket",
    mark: str = "SOLARA",
    primary_identifier: str | None = None,
    matter_id: str | None = None,
    restricted: bool = False,
) -> dict[str, object]:
    return {
        "title": title,
        "matter_id": matter_id,
        "primary_identifier": primary_identifier,
        "restricted": restricted,
        "particulars": {
            "form_key": "TM-A",
            "form_version": "2026.1",
            "mark_kind": "word",
            "representation": {
                "text": mark,
                "evidence_reference": "document:solara-mark",
            },
            "classes": [
                {"class_number": 35, "specification": "Advertising and business consultancy"}
            ],
            "use_priority": None,
            "parties": [{"role": "applicant", "name": "Solara Holdings LLP"}],
            "agent": None,
            "filing_manifest": [
                {
                    "key": "representation",
                    "label": "Mark representation",
                    "required": True,
                    "evidence_reference": "document:solara-mark",
                }
            ],
        },
    }


def _invite_user(
    client: TestClient,
    *,
    owner_token: str,
    company_slug: str,
    name: str,
    email: str,
    role: str = "admin",
) -> tuple[str, dict[str, str]]:
    created = client.post(
        "/api/companies/current/users",
        headers=auth_headers(owner_token),
        json={
            "full_name": name,
            "email": email,
            "role": role,
            "password": "Bugs7Password123!",
        },
    )
    assert created.status_code == 200, created.text
    login = client.post(
        "/api/auth/login",
        json={
            "company_slug": company_slug,
            "email": email,
            "password": "Bugs7Password123!",
        },
    )
    assert login.status_code == 200, login.text
    client.cookies.clear()
    return str(created.json()["membership_id"]), auth_headers(str(login.json()["access_token"]))


# ---------------------------------------------------------------------------
# BUG-001: Duplicate IP Docket Creation + primary_identifier normalization
# ---------------------------------------------------------------------------


def test_bug001_manual_trademark_duplicate_detection_and_confirm_override(
    client: TestClient,
) -> None:
    headers = auth_headers(str(bootstrap_company(client)["access_token"]))

    # 1. Unnumbered pre-filing duplicate detection (same docket title + office + jurisdiction)
    first = client.post(
        "/api/ip/trademark-applications/manual",
        headers=headers,
        json=_manual_tm_payload(title="Nova Pulse Pre-Filing", asset_title="NOVA PULSE"),
    )
    assert first.status_code == 201, first.text
    first_docket_id = first.json()["docket"]["id"]

    dup_semantic = client.post(
        "/api/ip/trademark-applications/manual",
        headers=headers,
        json=_manual_tm_payload(
            title="  nova pulse pre-filing  ",
            asset_title="nova pulse",
            office="  trade marks registry mumbai  ",
            applicant_name="aster ventures pvt ltd",
        ),
    )
    assert dup_semantic.status_code == 409, dup_semantic.text
    body = dup_semantic.json()
    assert body["code"] == "ip_docket_duplicate"
    assert first_docket_id in body["matching_docket_ids"]
    assert "Nova Pulse Pre-Filing" in body["matching_titles"]

    # Distinct docket title for the same unnumbered word mark (e.g. separate logo/foreign series)
    # is allowed without false-positive 409 collisions.
    distinct_series = client.post(
        "/api/ip/trademark-applications/manual",
        headers=headers,
        json=_manual_tm_payload(
            title="Nova Pulse Logo Series",
            asset_title="nova pulse",
            office="Trade Marks Registry Mumbai",
            applicant_name="Aster Ventures Pvt Ltd",
        ),
    )
    assert distinct_series.status_code == 201, distinct_series.text

    # 2. Same (docket.title, asset.title, jurisdiction, office) even with different class
    dup_title = client.post(
        "/api/ip/trademark-applications/manual",
        headers=headers,
        json=_manual_tm_payload(
            title="Nova Pulse Pre-Filing",
            asset_title="NOVA PULSE",
            classes=[{"class_number": 42, "specification": "Cloud computing services"}],
        ),
    )
    assert dup_title.status_code == 409, dup_title.text
    assert dup_title.json()["code"] == "ip_docket_duplicate"

    # 3. Application-number collision blocked until confirm_duplicate=True
    numbered = client.post(
        "/api/ip/trademark-applications/manual",
        headers=headers,
        json=_manual_tm_payload(
            title="Apex Filed Mark",
            asset_title="APEX",
            filing_phase="draft",
            application_number="5432109",
        ),
    )
    assert numbered.status_code == 201, numbered.text
    numbered_docket_id = numbered.json()["docket"]["id"]

    dup_number = client.post(
        "/api/ip/trademark-applications/manual",
        headers=headers,
        json=_manual_tm_payload(
            title="Completely Other Title",
            asset_title="OTHERMARK",
            filing_phase="draft",
            application_number=" 5432109 ",
        ),
    )
    assert dup_number.status_code == 409, dup_number.text
    assert dup_number.json()["code"] == "ip_docket_duplicate"
    assert numbered_docket_id in dup_number.json()["matching_docket_ids"]

    # Confirming duplicate succeeds AND preserves needs_review reconciliation flag
    confirmed = client.post(
        "/api/ip/trademark-applications/manual",
        headers=headers,
        json=_manual_tm_payload(
            title="Completely Other Title",
            asset_title="OTHERMARK",
            filing_phase="draft",
            application_number="5432109",
            confirm_duplicate=True,
        ),
    )
    assert confirmed.status_code == 201, confirmed.text
    assert confirmed.json()["identifier"]["reconciliation_status"] == "needs_review"
    assert [c["id"] for c in confirmed.json()["duplicate_candidates"]] == [
        numbered.json()["identifier"]["id"]
    ]

    # 4. create_ip_docket normalizes blank primary_identifier to None and rejects symbol garbage
    blank_id = client.post(
        "/api/ip/dockets",
        headers=headers,
        json=_docket_payload(title="Blank Identifier Docket", primary_identifier="   "),
    )
    assert blank_id.status_code == 201, blank_id.text
    assert blank_id.json()["primary_identifier"] is None

    bad_id = client.post(
        "/api/ip/dockets",
        headers=headers,
        json=_docket_payload(title="Bad Identifier Docket", primary_identifier="@@@@####"),
    )
    assert bad_id.status_code == 422, bad_id.text


# ---------------------------------------------------------------------------
# BUG-002: Portfolio Search Predicate (title, mark, identifier substring, party)
# ---------------------------------------------------------------------------


def test_bug002_portfolio_search_matches_title_mark_partial_identifier_and_party(
    client: TestClient,
) -> None:
    headers = auth_headers(str(bootstrap_company(client)["access_token"]))
    created = client.post(
        "/api/ip/trademark-applications/manual",
        headers=headers,
        json=_manual_tm_payload(
            title="Monsoon Tea Filing",
            asset_title="DARJEELING CREST",
            application_number="TM-MUM-2026-008451",
            applicant_name="Mehta Heritage Exports Private Limited",
        ),
    )
    assert created.status_code == 201, created.text
    docket_id = created.json()["docket"]["id"]

    other = client.post(
        "/api/ip/trademark-applications/manual",
        headers=headers,
        json=_manual_tm_payload(
            title="Unrelated Software Docket",
            asset_title="KINETIC",
            application_number="9911223",
            applicant_name="Zenith Labs LLP",
        ),
    )
    assert other.status_code == 201, other.text

    for query in (
        "monsoon tea",          # docket title substring
        "darjeeling",           # asset title / mark substring
        "008451",               # active IpIdentifier normalized substring
        "tm-mum-2026",          # active IpIdentifier partial formatted prefix
        "mehta heritage",       # active IpPartyAndRole applicant name substring
    ):
        resp = client.get("/api/ip/dockets", headers=headers, params={"query": query})
        assert resp.status_code == 200, (query, resp.text)
        assert [row["id"] for row in resp.json()["dockets"]] == [docket_id], query


# ---------------------------------------------------------------------------
# BUG-003: Renewal Due Date >= Application Date (full, partial, Madrid, import)
# ---------------------------------------------------------------------------


def test_bug003_portfolio_dates_reject_renewal_before_application_on_full_and_partial_updates(
    client: TestClient,
) -> None:
    headers = auth_headers(str(bootstrap_company(client)["access_token"]))
    created = client.post(
        "/api/ip/dockets",
        headers=headers,
        json=_docket_payload(title="Date Ordering Docket"),
    )
    assert created.status_code == 201, created.text
    docket_id = created.json()["id"]

    # Both supplied inverted -> 422 from schema
    both_bad = client.patch(
        f"/api/ip/dockets/{docket_id}/portfolio-dates",
        headers=headers,
        json={
            "expected_current_version": 1,
            "application_date": "2026-06-15",
            "renewal_due_date": "2026-06-14",
            "reason": "Testing inverted date rejection.",
        },
    )
    assert both_bad.status_code == 422, both_bad.text
    assert "earlier than the application date" in both_bad.text.lower()

    # Set valid application_date first
    set_app = client.patch(
        f"/api/ip/dockets/{docket_id}/portfolio-dates",
        headers=headers,
        json={
            "expected_current_version": 1,
            "application_date": "2026-06-15",
            "reason": "Recording verified filing date.",
        },
    )
    assert set_app.status_code == 200, set_app.text
    assert set_app.json()["current_version"] == 2

    # Partial update setting renewal_due_date earlier than stored application_date -> 422
    partial_bad_renewal = client.patch(
        f"/api/ip/dockets/{docket_id}/portfolio-dates",
        headers=headers,
        json={
            "expected_current_version": 2,
            "renewal_due_date": "2025-12-01",
            "reason": "Attempt invalid earlier renewal date.",
        },
    )
    assert partial_bad_renewal.status_code == 422, partial_bad_renewal.text
    assert "earlier than the application date" in partial_bad_renewal.text.lower()

    # Set valid renewal_due_date >= application_date -> 200
    valid_renewal = client.patch(
        f"/api/ip/dockets/{docket_id}/portfolio-dates",
        headers=headers,
        json={
            "expected_current_version": 2,
            "renewal_due_date": "2036-06-15",
            "reason": "Recording ten-year renewal due date.",
        },
    )
    assert valid_renewal.status_code == 200, valid_renewal.text
    assert valid_renewal.json()["current_version"] == 3

    # Partial update moving application_date AFTER stored renewal_due_date -> 422
    partial_bad_app = client.patch(
        f"/api/ip/dockets/{docket_id}/portfolio-dates",
        headers=headers,
        json={
            "expected_current_version": 3,
            "application_date": "2037-01-01",
            "reason": "Attempt invalid later application date.",
        },
    )
    assert partial_bad_app.status_code == 422, partial_bad_app.text
    assert "earlier than the application date" in partial_bad_app.text.lower()

    # Clearing renewal_due_date with null remains allowed
    cleared = client.patch(
        f"/api/ip/dockets/{docket_id}/portfolio-dates",
        headers=headers,
        json={
            "expected_current_version": 3,
            "renewal_due_date": None,
            "reason": "Clearing unverified renewal date.",
        },
    )
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["source_renewal_due_on"] is None


def test_bug003_schema_international_and_import_reject_inverted_dates(
    client: TestClient,
) -> None:
    with pytest.raises(ValidationError, match="earlier than the application date"):
        IpPortfolioDatesUpdate(
            expected_current_version=1,
            reason="Checking direct schema validator.",
            application_date=date(2026, 10, 1),
            renewal_due_date=date(2026, 9, 30),
        )

    with pytest.raises(ValidationError, match="earlier than the application date"):
        TrademarkInternationalRecordCreateRequest(
            record_kind="international_registration",
            direction="inbound",
            wipo_reference="WIPO-IR-998811",
            holder_name="Global Brand Corp",
            mark_name="GLOBEX",
            classes=[9],
            goods_services={"9": "Software"},
            source_url="https://www3.wipo.int/madrid/monitor/en/",
            source_reference="wipo:monitor:998811",
            source_retrieved_at=datetime(2026, 10, 1, 9, 0, tzinfo=UTC),
            application_date=date(2026, 5, 10),
            renewal_due_date=date(2026, 5, 9),
        )

    # Bulk import row validation flags renewal_before_application_date
    headers = auth_headers(str(bootstrap_company(client)["access_token"]))
    preview = client.post(
        "/api/ip/imports",
        headers=headers,
        json={
            "filename": "inverted_dates.csv",
            "rows": [
                {
                    "row_number": 1,
                    "values": {
                        "Mark": "Inverted Mark",
                        "Applicant": "Aster Exports LLP",
                        "Jurisdiction": "IN",
                        "Office": "IP India",
                        "Class": "9",
                        "Goods/Services": "Computer software",
                        "Application Date": "2026-08-01",
                        "Renewal Due Date": "2026-07-01",
                    },
                }
            ],
        },
    )
    assert preview.status_code == 201, preview.text
    row = preview.json()["rows"][0]
    assert row["validation_status"] == "invalid"
    assert {"field": "renewal_due_date", "code": "renewal_before_application_date"} in row["errors"]


# ---------------------------------------------------------------------------
# BUG-004: IP Identifier & Manual TM Creation Validation
# ---------------------------------------------------------------------------


def test_bug004_identifier_and_trademark_creation_validation() -> None:
    # Valid registry numbers (pure numeric, spaced/punctuated, Unicode) stay raw-preserved
    for raw in ("5432109", "123456789", "TM-A / 123 456", "  OPP.  99/2026 ", "ＴＭ–Ａ–१२३"):
        ident = IpIdentifierCreate(
            identifier_kind="application",
            raw_value=raw,
            office="IP India",
            jurisdiction="IN",
            source="manual",
            effective_from=date(2026, 8, 1),
            application_id="app-1",
        )
        assert ident.raw_value == raw
        app_num = IpApplicationNumberCreate(
            raw_value=raw,
            source="manual",
            effective_from=date(2026, 8, 1),
        )
        assert app_num.raw_value == raw

    # Symbol garbage and spaces-only are rejected
    for bad in ("@@@@####", "@@@123###", "   ", "TM$123!"):
        with pytest.raises(ValidationError):
            IpIdentifierCreate(
                identifier_kind="application",
                raw_value=bad,
                office="IP India",
                jurisdiction="IN",
                source="manual",
                effective_from=date(2026, 8, 1),
                application_id="app-1",
            )
        with pytest.raises(ValidationError):
            IpApplicationNumberCreate(
                raw_value=bad,
                source="manual",
                effective_from=date(2026, 8, 1),
            )

    # Numeric/alphanumeric trademark marks ("501", "3M") and short "IN" jurisdiction are accepted
    for mark in ("501", "3M"):
        valid = ManualTrademarkApplicationCreateRequest.model_validate(
            _manual_tm_payload(title=f"Mark {mark} Filing", asset_title=mark, jurisdiction="IN")
        )
        assert valid.asset_title == mark
        assert valid.jurisdiction == "IN"

    # Whitespace-only, symbol-only, numeric-only text fields are rejected
    for field, bad_val in (
        ("title", "     "),
        ("title", "@@@@####"),
        ("title", "123456789"),
        ("asset_title", "   "),
        ("asset_title", "@@@@####"),
        ("asset_title", "@@@123###"),
        ("jurisdiction", "12345"),
        ("office", "@@@@####"),
    ):
        payload = _manual_tm_payload()
        payload[field] = bad_val
        with pytest.raises(ValidationError, match=r".+"):
            ManualTrademarkApplicationCreateRequest.model_validate(payload)

    # Blank / symbol-only party name and class specification are rejected
    bad_party = _manual_tm_payload(applicant_name="   ")
    with pytest.raises(ValidationError):
        ManualTrademarkApplicationCreateRequest.model_validate(bad_party)

    bad_spec = _manual_tm_payload(classes=[{"class_number": 9, "specification": "@@@@####"}])
    with pytest.raises(ValidationError):
        ManualTrademarkApplicationCreateRequest.model_validate(bad_spec)

    bad_docket = _docket_payload(title="123456789")
    with pytest.raises(ValidationError):
        IpDocketCreateRequest.model_validate(bad_docket)


# ---------------------------------------------------------------------------
# BUG-007 & BUG-026: Lifecycle Validation & Preview/Apply Parity
# ---------------------------------------------------------------------------


def test_bug007_and_bug026_lifecycle_validation_and_preview_parity(
    client: TestClient,
) -> None:
    # Schema rejects spaces-only, symbol-only, numeric-only, and naive datetime
    base = {
        "expected_lifecycle_version": 0,
        "to_status": "closed",
        "effective_at": "2026-09-10T10:00:00Z",
        "reason": "Client instructed docket closure.",
        "outcome": "closed",
        "source": "client_instruction",
        "evidence_ref": "attachment:closure-1",
    }
    for field, bad in (
        ("reason", "     "),
        ("reason", "@@@@####"),
        ("reason", "123456789"),
        ("outcome", "   "),
        ("outcome", "@@@@####"),
        ("outcome", "123456789"),
        ("evidence_ref", "   "),
        ("evidence_ref", "@@@@####"),
        ("evidence_ref", "123456789"),
        ("effective_at", datetime(2026, 9, 10, 10, 0)),  # naive
    ):
        with pytest.raises(ValidationError):
            IpLifecycleTransitionRequest.model_validate({**base, field: bad})

    bootstrap = bootstrap_company(client)
    headers = auth_headers(str(bootstrap["access_token"]))
    actor_membership_id = str(bootstrap["membership"]["id"])
    docket = client.post("/api/ip/dockets", headers=headers, json=_docket_payload()).json()
    docket_id = docket["id"]

    # Preview rejects active -> active transition (same 409 boundary check as Apply!)
    same_side = client.post(
        f"/api/ip/dockets/{docket_id}/lifecycle/preview",
        headers=headers,
        json={**base, "to_status": "ready"},
    )
    assert same_side.status_code == 409, same_side.text
    assert "active/terminal boundary" in same_side.text.lower()

    # Preview rejects self as second approver (same 422 check as Apply!)
    self_approver = client.post(
        f"/api/ip/dockets/{docket_id}/lifecycle/preview",
        headers=headers,
        json={**base, "second_approver_membership_id": actor_membership_id},
    )
    assert self_approver.status_code == 422, self_approver.text

    # Preview rejects self as successor docket for transferred (same 422 check as Apply!)
    self_successor = client.post(
        f"/api/ip/dockets/{docket_id}/lifecycle/preview",
        headers=headers,
        json={**base, "to_status": "transferred", "successor_docket_id": docket_id},
    )
    assert self_successor.status_code == 422, self_successor.text


# ---------------------------------------------------------------------------
# BUG-008: Filing Transactions Validation + Append-Only Corrections + Triggers
# ---------------------------------------------------------------------------


def test_bug008_filing_transaction_validation_corrections_audit_and_triggers(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("CASEOPS_IP_FILING_OPERATIONS_ENABLED", "true")
    get_settings.cache_clear()

    # Schema negative tests
    common = {
        "expected_lifecycle_version": 0,
        "expected_application_version": 1,
        "attempt_key": "attempt-1",
        "idempotency_key": "submit-key-0001",
        "external_reference": "TM-MUM-2026-008451",
        "evidence_reference": "document:receipt-1",
        "occurred_at": "2026-10-01T10:00:00Z",
        "transaction_kind": "submitted",
    }
    for bad_ext in ("@@@@####", "123456789", "   "):
        with pytest.raises(ValidationError):
            IpFilingPreparationTransactionRequest.model_validate(
                {**common, "external_reference": bad_ext}
            )
    for bad_ev in ("@@@@####", "   "):
        with pytest.raises(ValidationError):
            IpFilingPreparationTransactionRequest.model_validate(
                {**common, "evidence_reference": bad_ev}
            )
    # Reject future occurred_at
    future_ts = (datetime.now(UTC) + timedelta(days=1)).isoformat()
    with pytest.raises(ValidationError, match="future"):
        IpFilingPreparationTransactionRequest.model_validate({**common, "occurred_at": future_ts})
    with pytest.raises(ValidationError, match="future"):
        IpFilingTransactionCorrectionRequest.model_validate(
            {
                "expected_lifecycle_version": 0,
                "expected_application_version": 1,
                "external_reference": "TM-MUM-2026-008452",
                "evidence_reference": "document:receipt-2",
                "occurred_at": future_ts,
                "correction_reason": "Correcting typographical reference error.",
            }
        )
    # Confirmation validation rejects symbol garbage in document_refs
    with pytest.raises(ValidationError):
        IpFilingConfirmationTransactionRequest.model_validate(
            {
                **common,
                "transaction_kind": "accepted",
                "related_transaction_id": "ack-1",
                "authorized_confirmation": "Attorney verified acknowledgement",
                "document_refs": ["@@@@####"],
                "form_refs": ["TM-A 2026.1"],
                "fee_evidence_refs": ["receipt:fee-1"],
                "approval_reference": "approval:partner-1",
            }
        )

    bootstrap = bootstrap_company(client)
    headers = auth_headers(str(bootstrap["access_token"]))
    created = client.post(
        "/api/ip/trademark-applications/manual",
        headers=headers,
        json=_manual_tm_payload(title="Filing Correction Test", filing_phase="pre_filing"),
    )
    assert created.status_code == 201, created.text
    app_id = created.json()["application"]["id"]
    app_ver = created.json()["application"]["version"]

    # Record initial submission
    submitted = client.post(
        f"/api/ip/applications/{app_id}/filing-transactions/preparation",
        headers=headers,
        json={
            "expected_lifecycle_version": 0,
            "expected_application_version": app_ver,
            "attempt_key": "attempt-1",
            "idempotency_key": "bug008-submit-0001",
            "external_reference": "TM-MUM-2026-000111",
            "evidence_reference": "document:initial-filing-pdf",
            "occurred_at": "2026-10-01T10:00:00Z",
            "transaction_kind": "submitted",
        },
    )
    assert submitted.status_code == 201, submitted.text
    sub_id = submitted.json()["transaction"]["id"]

    # Unlinked fee_paid predating submission in same attempt -> 409
    bad_fee = client.post(
        f"/api/ip/applications/{app_id}/filing-transactions/preparation",
        headers=headers,
        json={
            "expected_lifecycle_version": 0,
            "expected_application_version": app_ver,
            "attempt_key": "attempt-1",
            "idempotency_key": "bug008-fee-bad-01",
            "external_reference": "FEE-MUM-2026-000111",
            "evidence_reference": "document:fee-receipt",
            "occurred_at": "2026-10-01T09:00:00Z",
            "transaction_kind": "fee_paid",
        },
    )
    assert bad_fee.status_code == 409, bad_fee.text
    assert bad_fee.json()["code"] == "ip_filing_transaction_time_invalid"

    # Valid acknowledgement after submission
    ack = client.post(
        f"/api/ip/applications/{app_id}/filing-transactions/confirmation",
        headers=headers,
        json={
            "expected_lifecycle_version": 0,
            "expected_application_version": app_ver,
            "attempt_key": "attempt-1",
            "idempotency_key": "bug008-ack-0001",
            "related_transaction_id": sub_id,
            "external_reference": "ACK-MUM-2026-000111",
            "evidence_reference": "document:ack-receipt",
            "occurred_at": "2026-10-01T12:00:00Z",
            "transaction_kind": "acknowledgement_received",
        },
    )
    assert ack.status_code == 201, ack.text

    # Correction violating child chronology (moving submission AFTER ack) -> 409
    bad_corr = client.post(
        f"/api/ip/applications/{app_id}/filing-transactions/{sub_id}/corrections",
        headers=headers,
        json={
            "expected_lifecycle_version": 0,
            "expected_application_version": app_ver,
            "external_reference": "TM-MUM-2026-000112",
            "evidence_reference": "document:corrected-filing-pdf",
            "occurred_at": "2026-10-01T13:00:00Z",
            "correction_reason": "Attempting impossible timestamp after acknowledgement.",
        },
    )
    assert bad_corr.status_code == 409, bad_corr.text
    assert bad_corr.json()["code"] == "ip_filing_transaction_time_invalid"

    # Valid append-only correction on submission
    corr = client.post(
        f"/api/ip/applications/{app_id}/filing-transactions/{sub_id}/corrections",
        headers=headers,
        json={
            "expected_lifecycle_version": 0,
            "expected_application_version": app_ver,
            "external_reference": "TM-MUM-2026-000112",
            "evidence_reference": "document:corrected-filing-pdf",
            "occurred_at": "2026-10-01T10:30:00Z",
            "correction_reason": "Corrected portal docket number typo from receipt.",
        },
    )
    assert corr.status_code == 201, corr.text
    corr_body = corr.json()
    assert corr_body["application"]["version"] == app_ver + 1
    assert corr_body["transaction"]["external_reference"] == "TM-MUM-2026-000112"
    assert corr_body["transaction"]["evidence_reference"] == "document:corrected-filing-pdf"
    assert corr_body["transaction"]["correction_count"] == 1
    assert corr_body["transaction"]["correction_reason"] == (
        "Corrected portal docket number typo from receipt."
    )
    assert corr_body["transaction"]["last_corrected_at"] is not None

    # Listing overlays latest correction values cleanly
    listed = client.get(
        f"/api/ip/applications/{app_id}/filing-transactions",
        headers=headers,
    )
    assert listed.status_code == 200, listed.text
    sub_listed = next(row for row in listed.json()["transactions"] if row["id"] == sub_id)
    assert sub_listed["external_reference"] == "TM-MUM-2026-000112"
    assert sub_listed["correction_count"] == 1

    # Verify original row stayed untouched, audit logged, and BOTH tables are append-only!
    with get_session_factory()() as session:
        orig_txn = session.get(IpFilingTransaction, sub_id)
        assert orig_txn is not None
        assert orig_txn.external_reference == "TM-MUM-2026-000111"

        corr_row = session.scalar(
            select(IpFilingTransactionCorrection).where(
                IpFilingTransactionCorrection.transaction_id == sub_id
            )
        )
        assert corr_row is not None

        audit = session.scalar(
            select(AuditEvent).where(
                AuditEvent.action == "ip_filing.transaction_corrected",
                AuditEvent.target_id == sub_id,
            )
        )
        assert audit is not None
        audit_meta = json.loads(audit.metadata_json or "{}")
        assert audit_meta["before"]["external_reference"] == "TM-MUM-2026-000111"
        assert audit_meta["after"]["external_reference"] == "TM-MUM-2026-000112"

        # Original table append-only trigger still active
        with pytest.raises(DatabaseError):
            session.execute(
                text(
                    "UPDATE ip_filing_transactions SET external_reference = 'MUTATED' "
                    "WHERE id = :id"
                ),
                {"id": sub_id},
            )
        session.rollback()

        # Corrections table append-only triggers abort UPDATE and DELETE
        with pytest.raises(DatabaseError):
            session.execute(
                text(
                    "UPDATE ip_filing_transaction_corrections "
                    "SET external_reference = 'MUTATED' WHERE id = :id"
                ),
                {"id": corr_row.id},
            )
        session.rollback()

        with pytest.raises(DatabaseError):
            session.execute(
                text("DELETE FROM ip_filing_transaction_corrections WHERE id = :id"),
                {"id": corr_row.id},
            )
        session.rollback()


# ---------------------------------------------------------------------------
# BUG-009: Matter Evidence Intake (batch source_still_linked + reject unlinked)
# ---------------------------------------------------------------------------


def test_bug009_evidence_candidate_allows_reject_when_unlinked_and_reports_link_state(
    client: TestClient,
) -> None:
    bootstrap = bootstrap_company(client)
    token = str(bootstrap["access_token"])
    headers = auth_headers(token)
    company_id = str(bootstrap["company"]["id"])
    matter = _mk_matter(client, token, "BUG009-EVIDENCE")
    matter_id = str(matter["id"])

    docket = client.post(
        "/api/ip/dockets",
        headers=headers,
        json=_docket_payload(title="Evidence Intake Docket", matter_id=matter_id),
    )
    assert docket.status_code == 201, docket.text
    docket_id = docket.json()["id"]

    # Seed two CompanyNotices linked to the Matter
    membership_id = str(bootstrap["membership"]["id"])
    with get_session_factory()() as session:
        notice_live = CompanyNotice(
            company_id=company_id,
            created_by_membership_id=membership_id,
            direction="received",
            subject="Live Registry Notice",
            notice_type="official_notice",
            status="Open",
            summary="Live examination notice",
        )
        notice_orphan = CompanyNotice(
            company_id=company_id,
            created_by_membership_id=membership_id,
            direction="received",
            subject="Unlinked Registry Notice",
            notice_type="official_notice",
            status="Open",
            summary="Notice that will be unlinked",
        )
        session.add_all([notice_live, notice_orphan])
        session.flush()
        link_live = CompanyNoticeMatterLink(
            company_id=company_id,
            notice_id=notice_live.id,
            matter_id=matter_id,
        )
        link_orphan = CompanyNoticeMatterLink(
            company_id=company_id,
            notice_id=notice_orphan.id,
            matter_id=matter_id,
        )
        session.add_all([link_live, link_orphan])
        session.commit()
        live_notice_id = notice_live.id
        orphan_notice_id = notice_orphan.id
        orphan_link_id = link_orphan.id

    discovered = client.post(
        f"/api/ip/dockets/{docket_id}/evidence/discover",
        headers=headers,
    )
    assert discovered.status_code == 200, discovered.text
    assert all(c["source_still_linked"] is True for c in discovered.json()["candidates"])
    by_source = {c["source_id"]: c["id"] for c in discovered.json()["candidates"]}
    live_cand_id = by_source[live_notice_id]
    orphan_cand_id = by_source[orphan_notice_id]

    # Remove the upstream Matter link for the orphan notice
    with get_session_factory()() as session:
        link = session.get(CompanyNoticeMatterLink, orphan_link_id)
        assert link is not None
        session.delete(link)
        session.commit()

    # GET docket reflects batch-computed source_still_linked accurately
    fetched = client.get(f"/api/ip/dockets/{docket_id}", headers=headers)
    assert fetched.status_code == 200, fetched.text
    linked_flags = {
        c["id"]: c["source_still_linked"] for c in fetched.json()["evidence_candidates"]
    }
    assert linked_flags[live_cand_id] is True
    assert linked_flags[orphan_cand_id] is False

    # Accepting the unlinked candidate still fails closed with 409
    accept_orphan = client.post(
        f"/api/ip/dockets/{docket_id}/evidence/{orphan_cand_id}/review",
        headers=headers,
        json={"expected_status": "needs_review", "action": "accept"},
    )
    assert accept_orphan.status_code == 409, accept_orphan.text

    # Rejecting the unlinked candidate SUCCEEDS!
    reject_orphan = client.post(
        f"/api/ip/dockets/{docket_id}/evidence/{orphan_cand_id}/review",
        headers=headers,
        json={"expected_status": "needs_review", "action": "reject"},
    )
    assert reject_orphan.status_code == 200, reject_orphan.text
    rejected_row = next(
        c for c in reject_orphan.json()["evidence_candidates"] if c["id"] == orphan_cand_id
    )
    assert rejected_row["status"] == "rejected"

    # Accepting the still-linked candidate succeeds normally
    accept_live = client.post(
        f"/api/ip/dockets/{docket_id}/evidence/{live_cand_id}/review",
        headers=headers,
        json={"expected_status": "needs_review", "action": "accept"},
    )
    assert accept_live.status_code == 200, accept_live.text
    accepted_row = next(
        c for c in accept_live.json()["evidence_candidates"] if c["id"] == live_cand_id
    )
    assert accepted_row["status"] == "accepted"


# ---------------------------------------------------------------------------
# BUG-010: Physical Hearing Mode Disallows Virtual Link
# ---------------------------------------------------------------------------


def test_bug010_physical_hearing_disallows_and_clears_meeting_url(
    client: TestClient,
) -> None:
    with pytest.raises(ValidationError, match="physical hearing"):
        IpSharedHearingCreateRequest(
            docket_id="docket-1",
            hearing_on=date(2026, 12, 20),
            forum_name="Trade Marks Registry Mumbai",
            purpose="Show cause hearing",
            hearing_mode="physical",
            meeting_url="https://meet.example.com/room-1",
        )
    with pytest.raises(ValidationError, match="physical hearing"):
        IpSharedHearingUpdateRequest(
            docket_id="docket-1",
            hearing_mode="physical",
            meeting_url="https://meet.example.com/room-1",
        )

    headers = auth_headers(str(bootstrap_company(client)["access_token"]))
    docket_id = client.post("/api/ip/dockets", headers=headers, json=_docket_payload()).json()["id"]

    # Create virtual hearing with meeting_url
    created = client.post(
        "/api/ip/hearings",
        headers=headers,
        json={
            "docket_id": docket_id,
            "hearing_on": "2026-12-22",
            "forum_name": "Trade Marks Registry Delhi",
            "purpose": "Show cause hearing",
            "hearing_mode": "virtual",
            "meeting_url": "https://meet.example.com/tm-hearing",
        },
    )
    assert created.status_code == 201, created.text
    hearing_id = created.json()["id"]
    assert created.json()["meeting_url"] == "https://meet.example.com/tm-hearing"

    # Switching virtual -> physical automatically clears stored meeting_url
    switched = client.patch(
        f"/api/ip/hearings/{hearing_id}",
        headers=headers,
        json={"docket_id": docket_id, "hearing_mode": "physical"},
    )
    assert switched.status_code == 200, switched.text
    assert switched.json()["hearing_mode"] == "physical"
    assert switched.json()["meeting_url"] is None

    # Adding meeting_url onto an already-physical hearing fails with 422
    refused = client.patch(
        f"/api/ip/hearings/{hearing_id}",
        headers=headers,
        json={"docket_id": docket_id, "meeting_url": "https://meet.example.com/disallowed"},
    )
    assert refused.status_code == 422, refused.text
    assert "physical hearing" in refused.text.lower()


# ---------------------------------------------------------------------------
# BUG-013, BUG-014, BUG-015: Chain of Title, Obligations, IP Cost Evidence
# ---------------------------------------------------------------------------


def test_bug013_bug014_bug015_operations_schema_validations() -> None:
    # BUG-013: Title Interest
    for bad_name in ("   ", "@@@@####", "123456789"):
        with pytest.raises(ValidationError):
            IpTitleInterestCreateRequest(
                interest_type="assignment",
                party_name=bad_name,
                effective_from=date(2026, 8, 1),
                evidence_reference="deed:assignment-2026",
            )
    for bad_ev in ("   ", "@@@@####"):
        with pytest.raises(ValidationError):
            IpTitleInterestCreateRequest(
                interest_type="assignment",
                party_name="Aster Holdings LLP",
                effective_from=date(2026, 8, 1),
                evidence_reference=bad_ev,
            )

    # BUG-014: Related Right Obligation
    for bad_title in ("   ", "@@@@####", "123456789"):
        with pytest.raises(ValidationError):
            IpRelatedRightObligationCreateRequest(
                obligation_type="royalty",
                title=bad_title,
                owner_membership_id="member-1",
                evidence_reference="agreement:royalty-1",
            )
    with pytest.raises(ValidationError):
        IpRelatedRightObligationCreateRequest(
            obligation_type="royalty",
            title="Annual royalty filing",
            owner_membership_id="   ",
            evidence_reference="agreement:royalty-1",
        )
    for bad_ev in ("   ", "@@@@####"):
        with pytest.raises(ValidationError):
            IpRelatedRightObligationCompleteRequest(completion_evidence_reference=bad_ev)

    # BUG-015: IP Cost Item & Correction (including multi-currency)
    for bad_cost in (
        {"description": "   "},
        {"description": "@@@@####"},
        {"description": "123456789"},
        {"amount_minor": 0},
        {"amount_minor": -100},
        {"currency": "123"},
        {"currency": "   "},
        {"currency": "$$$"},
        {"evidence_reference": "   "},
        {"evidence_reference": "@@@@####"},
        {
            "currency": "USD",
            "fx_rate": Decimal("84.25"),
            "fx_rate_source": "RBI Rate",
            "fx_converted_at": datetime(2026, 10, 1, tzinfo=UTC),
            "base_amount_minor": 0,
            "base_currency": "INR",
        },
        {
            "currency": "USD",
            "fx_rate": Decimal("NaN"),
            "fx_rate_source": "RBI Rate",
            "fx_converted_at": datetime(2026, 10, 1, tzinfo=UTC),
            "base_amount_minor": 842500,
            "base_currency": "INR",
        },
        {
            "currency": "USD",
            "fx_rate": Decimal("1.0"),
            "fx_rate_source": "RBI Rate",
            "fx_converted_at": datetime(2026, 10, 1, tzinfo=UTC),
            "base_amount_minor": 10000,
            "base_currency": "USD",
        },
        {
            "currency": "USD",
            "fx_rate": Decimal("84.25"),
            "fx_rate_source": "@@@@####",
            "fx_converted_at": datetime(2026, 10, 1, tzinfo=UTC),
            "base_amount_minor": 842500,
            "base_currency": "INR",
        },
    ):
        payload = {
            "category": "official_fee",
            "description": "Registry filing fee",
            "amount_minor": 900000,
            "currency": "INR",
            "evidence_reference": "receipt:tm-fee-001",
            **bad_cost,
        }
        with pytest.raises(ValidationError):
            IpCostItemCreateRequest.model_validate(payload)

    # Valid multi-currency cost item succeeds
    valid_fx = IpCostItemCreateRequest(
        category="associate_fee",
        description="US foreign associate filing fee",
        amount_minor=120000,
        currency="usd",
        evidence_reference="invoice:us-counsel-2026",
        fx_rate=Decimal("84.50"),
        fx_rate_source="RBI reference rate 2026-10-01",
        fx_converted_at=datetime(2026, 10, 1, 9, 0, tzinfo=UTC),
        base_amount_minor=10140000,
        base_currency="inr",
    )
    assert valid_fx.currency == "USD"
    assert valid_fx.base_currency == "INR"

    for bad_corr in (
        {"reason": "   ", "evidence_reference": "receipt:void-1"},
        {"reason": "@@@@####", "evidence_reference": "receipt:void-1"},
        {"reason": "Duplicate entry voided", "evidence_reference": "@@@@####"},
    ):
        with pytest.raises(ValidationError):
            IpCostItemCorrectionRequest(action="void", **bad_corr)


# ---------------------------------------------------------------------------
# BUG-020: Edit Grant History (update_grant) + Matter Grant Update Audit
# ---------------------------------------------------------------------------


def test_bug020_ip_access_update_grant_workflow_and_matter_grant_audit(
    client: TestClient,
) -> None:
    with pytest.raises(ValidationError, match="grant_id is required for update_grant"):
        IpAccessChangeRequest(
            action="update_grant",
            expected_access_policy_version=1,
            reason="Updating grant scope.",
        )

    bootstrap = bootstrap_company(client)
    owner_token = str(bootstrap["access_token"])
    owner_headers = auth_headers(owner_token)
    company_slug = str(bootstrap["company"]["slug"])
    member_id, member_headers = _invite_user(
        client,
        owner_token=owner_token,
        company_slug=company_slug,
        name="IP Grant Editor Target",
        email="grant-target@asterlegal.in",
        role="admin",
    )

    docket = client.post(
        "/api/ip/dockets",
        headers=owner_headers,
        json=_docket_payload(title="Restricted Grant Edit Docket", restricted=True),
    )
    assert docket.status_code == 201, docket.text
    docket_id = docket.json()["id"]

    panel0 = client.get(f"/api/ip/dockets/{docket_id}/access", headers=owner_headers).json()
    policy_ver = panel0["access_policy_version"]

    # Grant access to member_id
    grant_payload = {
        "action": "grant",
        "expected_access_policy_version": policy_ver,
        "subject_type": "membership",
        "subject_id": member_id,
        "reason": "Initial assignment for opposition review.",
    }
    grant_preview = client.post(
        f"/api/ip/dockets/{docket_id}/access/preview",
        headers=owner_headers,
        json=grant_payload,
    )
    assert grant_preview.status_code == 200, grant_preview.text
    grant_applied = client.post(
        f"/api/ip/dockets/{docket_id}/access/apply",
        headers=owner_headers,
        json={**grant_payload, "preview_token": grant_preview.json()["preview_token"]},
    )
    assert grant_applied.status_code == 200, grant_applied.text
    panel1 = grant_applied.json()["panel"]
    target_grant = next(g for g in panel1["grants"] if g["subject_id"] == member_id)
    initial_grant_version = target_grant["record_version"]

    # Edit grant via update_grant preview -> apply
    new_expiry = (datetime.now(UTC) + timedelta(days=30)).isoformat()
    update_payload = {
        "action": "update_grant",
        "expected_access_policy_version": panel1["access_policy_version"],
        "grant_id": target_grant["id"],
        "reason": "Extended scope to cover counterstatement preparation.",
        "expires_at": new_expiry,
    }
    upd_preview = client.post(
        f"/api/ip/dockets/{docket_id}/access/preview",
        headers=owner_headers,
        json=update_payload,
    )
    assert upd_preview.status_code == 200, upd_preview.text
    assert upd_preview.json()["action"] == "update_grant"

    upd_applied = client.post(
        f"/api/ip/dockets/{docket_id}/access/apply",
        headers=owner_headers,
        json={**update_payload, "preview_token": upd_preview.json()["preview_token"]},
    )
    assert upd_applied.status_code == 200, upd_applied.text
    panel2 = upd_applied.json()["panel"]
    updated_grant = next(g for g in panel2["grants"] if g["id"] == target_grant["id"])
    assert updated_grant["reason"] == "Extended scope to cover counterstatement preparation."
    assert updated_grant["expires_at"] is not None
    assert updated_grant["record_version"] == initial_grant_version + 1
    assert panel2["access_policy_version"] == panel1["access_policy_version"] + 1

    # Member can still open docket
    assert client.get(f"/api/ip/dockets/{docket_id}", headers=member_headers).status_code == 200

    # Verify AuditEvent ip.access.update_grant recorded with before/after metadata
    with get_session_factory()() as session:
        audit = session.scalar(
            select(AuditEvent).where(
                AuditEvent.action == "ip.access.update_grant",
                AuditEvent.target_id == docket_id,
            )
        )
        assert audit is not None
        ip_audit_meta = json.loads(audit.metadata_json or "{}")
        assert ip_audit_meta["grant_before"]["reason"] == (
            "Initial assignment for opposition review."
        )
        assert ip_audit_meta["grant_after"]["reason"] == (
            "Extended scope to cover counterstatement preparation."
        )

    # Anti-lockout: owner cannot edit their own last grant to start in the future
    owner_grant = next(
        g for g in panel2["grants"] if g["subject_id"] == str(bootstrap["membership"]["id"])
    )
    lockout = client.post(
        f"/api/ip/dockets/{docket_id}/access/preview",
        headers=owner_headers,
        json={
            "action": "update_grant",
            "expected_access_policy_version": panel2["access_policy_version"],
            "grant_id": owner_grant["id"],
            "reason": "Deferring my own access start date.",
            "effective_from": (datetime.now(UTC) + timedelta(days=2)).isoformat(),
        },
    )
    assert lockout.status_code == 409, lockout.text
    assert "last effective access" in lockout.text.lower()

    # Revoke target_grant, then verify editing a revoked grant is refused with 409
    revoke_payload = {
        "action": "revoke_grant",
        "expected_access_policy_version": panel2["access_policy_version"],
        "grant_id": target_grant["id"],
        "reason": "Assignment completed; revoking grant.",
    }
    rev_preview = client.post(
        f"/api/ip/dockets/{docket_id}/access/preview",
        headers=owner_headers,
        json=revoke_payload,
    )
    assert rev_preview.status_code == 200, rev_preview.text
    rev_applied = client.post(
        f"/api/ip/dockets/{docket_id}/access/apply",
        headers=owner_headers,
        json={**revoke_payload, "preview_token": rev_preview.json()["preview_token"]},
    )
    assert rev_applied.status_code == 200, rev_applied.text
    panel3 = rev_applied.json()["panel"]

    edit_revoked = client.post(
        f"/api/ip/dockets/{docket_id}/access/preview",
        headers=owner_headers,
        json={
            "action": "update_grant",
            "expected_access_policy_version": panel3["access_policy_version"],
            "grant_id": target_grant["id"],
            "reason": "Trying to edit a revoked grant.",
        },
    )
    assert edit_revoked.status_code == 409, edit_revoked.text
    assert "revoked grants cannot be edited" in edit_revoked.text.lower()

    # Product-wide: Matter add_access_grant supports reason-only update AND writes audit event
    matter = _mk_matter(client, owner_token, "BUG020-MATTER-GRANT")
    matter_id = str(matter["id"])
    added = client.post(
        f"/api/matters/{matter_id}/access/grants",
        headers=owner_headers,
        json={
            "membership_id": member_id,
            "access_level": "member",
            "reason": "Initial matter collaboration",
        },
    )
    assert added.status_code == 200, added.text
    updated_matter_grant = client.post(
        f"/api/matters/{matter_id}/access/grants",
        headers=owner_headers,
        json={
            "membership_id": member_id,
            "access_level": "member",
            "reason": "Updated matter reason for trial prep",
        },
    )
    assert updated_matter_grant.status_code == 200, updated_matter_grant.text
    with get_session_factory()() as session:
        grant_row = session.scalar(
            select(MatterAccessGrant).where(
                MatterAccessGrant.matter_id == matter_id,
                MatterAccessGrant.membership_id == member_id,
                MatterAccessGrant.revoked_at.is_(None),
            )
        )
        assert grant_row is not None
        assert grant_row.reason == "Updated matter reason for trial prep"
        assert grant_row.record_version == 1
        matter_audit = session.scalar(
            select(AuditEvent).where(
                AuditEvent.action == "matter.access_grant_updated",
                AuditEvent.target_id == grant_row.id,
            )
        )
        assert matter_audit is not None
        matter_audit_meta = json.loads(matter_audit.metadata_json or "{}")
        assert matter_audit_meta["reason_before"] == "Initial matter collaboration"
        assert matter_audit_meta["reason_after"] == "Updated matter reason for trial prep"
