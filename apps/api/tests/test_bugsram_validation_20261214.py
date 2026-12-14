"""BUGS-RAM validation regressions for BUG-005 (Clients) and BUG-007 (Matters + sibling forms).

Covers:
- BUG-005: Add/Edit Client all fields, international PATCH postal without country,
  country-change postal revalidation, KYC reject/verification rejection_reason,
  and client-matter link role validation.
- BUG-007: Create/Edit Matter all fields (including `--` matter_code rejection
  while keeping numeric cause-list codes valid, court_forum_number, claim_amount_notes,
  client_contact_number, matter_type, client_code, forum fallback place fields,
  date bounds), MatterAttachmentRecord.submitted_by_portal_user_id (BUG-002 contract),
  Matter sub-entities (notes, tasks, deadlines, hearings, court orders whitespace fix,
  attachment metadata), plus product-wide sibling forms: Intake, Billing, Outside
  Counsel, Teams, and Notices.
"""

from __future__ import annotations

from datetime import UTC, date, datetime

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from caseops_api.schemas.billing import (
    InvoiceCreateRequest,
    InvoiceManualItemCreateRequest,
    PaymentLinkCreateRequest,
    TimeEntryCreateRequest,
)
from caseops_api.schemas.clients import (
    ClientVerificationUpdateRequest,
    KycRejectRequest,
    MatterClientAssignRequest,
)
from caseops_api.schemas.intake import (
    IntakeRequestCreateRequest,
    IntakeRequestPromoteRequest,
    IntakeRequestUpdateRequest,
)
from caseops_api.schemas.matters import (
    MatterAttachmentMetadataUpdateRequest,
    MatterAttachmentRecord,
    MatterCourtOrderCreateRequest,
    MatterCourtOrderUpdateRequest,
    MatterCreateRequest,
    MatterDeadlineCreateRequest,
    MatterHearingCreateRequest,
    MatterNoteCreateRequest,
    MatterTaskCreateRequest,
    MatterUpdateRequest,
    normalize_matter_code,
)
from caseops_api.schemas.notices import NoticeCreateRequest
from caseops_api.schemas.outside_counsel import (
    OutsideCounselAssignmentCreateRequest,
    OutsideCounselCreateRequest,
    OutsideCounselSpendRecordCreateRequest,
    OutsideCounselSpendRecordUpdateRequest,
)
from caseops_api.schemas.teams import (
    TeamBulkAssignMattersRequest,
    TeamCreateRequest,
    TeamMatterAccessUpdateRequest,
    TeamUpdateRequest,
)
from tests.kyc_test_support import upload_complete_kyc_pack, verify_kyc
from tests.test_auth_company import auth_headers, bootstrap_company

# ---------------------------------------------------------------------------
# BUG-005: Clients — Add, Edit, International PATCH, Country Change, KYC, Role
# ---------------------------------------------------------------------------


def test_bug005_client_create_and_edit_field_validation(client: TestClient) -> None:
    boot = bootstrap_company(client)
    headers = auth_headers(str(boot["access_token"]))

    # Disallowed symbols / numeric-only values rejected on Add Client.
    bad_payloads = [
        {"name": "123456"},
        {"name": "Acme @ Corp"},
        {"name": "Valid Client LLP", "primary_contact_name": "987654"},
        {"name": "Valid Client LLP", "primary_contact_name": "Ravi @ Sharma"},
        {"name": "Valid Client LLP", "primary_contact_email": "not-an-email"},
        {"name": "Valid Client LLP", "primary_contact_phone": "abc-12345"},
        {"name": "Valid Client LLP", "address_line_1": "123456"},
        {"name": "Valid Client LLP", "address_line_2": "@@@@"},
        {"name": "Valid Client LLP", "city": "Mumbai@@"},
        {"name": "Valid Client LLP", "state": "12345"},
        {"name": "Valid Client LLP", "country": "@@@@"},
        {"name": "Valid Client LLP", "country": "India", "postal_code": "011001"},
        {"name": "Valid Client LLP", "pan": "1234567890"},
        {"name": "Valid Client LLP", "gstin": "90ABCDE1234F1Z5"},
        {"name": "Valid Client LLP", "gstin": "271234567890123"},
        {"name": "Valid Client LLP", "internal_notes": "123456"},
    ]
    for payload in bad_payloads:
        resp = client.post("/api/clients/", headers=headers, json=payload)
        assert resp.status_code == 422, (
            f"Expected 422 for {payload}, got {resp.status_code}: {resp.text}"
        )

    # Valid Indian legal entity succeeds.
    ok = client.post(
        "/api/clients/",
        headers=headers,
        json={
            "name": "M/s Sharma & Associates LLP",
            "client_type": "corporate",
            "primary_contact_name": "Dr. A. K. Verma (HUF)",
            "primary_contact_email": "counsel@sharma-llp.in",
            "primary_contact_phone": "+91 98765 43210",
            "address_line_1": "Flat 12B, Connaught Place",
            "city": "New Delhi",
            "state": "Delhi",
            "country": "India",
            "postal_code": "110001",
            "pan": "ABCDE1234F",
            "gstin": "07ABCDE1234F1Z5",
            "internal_notes": "Retainer approved.\nPrimary litigation contact.",
        },
    )
    assert ok.status_code == 200, ok.text
    client_id = ok.json()["id"]

    # Schema-level symbol-only postal code rejected even without country on PATCH.
    bad_sym = client.patch(
        f"/api/clients/{client_id}",
        headers=headers,
        json={"postal_code": "@@@@"},
    )
    assert bad_sym.status_code == 422, bad_sym.text

    # Indian client cannot PATCH an international postal code without changing country.
    bad_in_patch = client.patch(
        f"/api/clients/{client_id}",
        headers=headers,
        json={"postal_code": "SW1A 1AA"},
    )
    assert bad_in_patch.status_code == 422, bad_in_patch.text


def test_bug005_international_client_patch_postal_and_country_change_revalidation(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    headers = auth_headers(str(boot["access_token"]))

    created = client.post(
        "/api/clients/",
        headers=headers,
        json={
            "name": "Global Holdings Inc.",
            "client_type": "corporate",
            "country": "United States",
            "postal_code": "10001",
            "city": "New York",
            "state": "New York",
        },
    )
    assert created.status_code == 200, created.text
    client_id = created.json()["id"]

    # PATCH postal_code alone on an international client must succeed.
    patch_us = client.patch(
        f"/api/clients/{client_id}",
        headers=headers,
        json={"postal_code": "94107"},
    )
    assert patch_us.status_code == 200, patch_us.text
    assert patch_us.json()["postal_code"] == "94107"

    # Changing country to India while keeping 5-digit US ZIP "94107" must fail 422.
    country_only_in = client.patch(
        f"/api/clients/{client_id}",
        headers=headers,
        json={"country": "India"},
    )
    assert country_only_in.status_code == 422, country_only_in.text

    # Changing country to India alongside a valid 6-digit Indian PIN succeeds.
    country_and_pin = client.patch(
        f"/api/clients/{client_id}",
        headers=headers,
        json={"country": "India", "postal_code": "400001"},
    )
    assert country_and_pin.status_code == 200, country_and_pin.text
    assert country_and_pin.json()["country"] == "India"
    assert country_and_pin.json()["postal_code"] == "400001"


def test_bug005_kyc_reject_reason_and_matter_link_role_validation(client: TestClient) -> None:
    # Schema checks for KYC reject, verification update, and matter link role.
    for bad_reason in ("123456", "@@@@", "   ", "Aadhaar 2345 6789 0124 mismatch"):
        with pytest.raises(ValidationError):
            KycRejectRequest(reason=bad_reason)
    for bad_reason in ("123456", "@@@@", "Aadhaar 2345 6789 0124 mismatch"):
        with pytest.raises(ValidationError):
            ClientVerificationUpdateRequest(
                status="rejected",
                rejection_reason=bad_reason,
            )

    req = KycRejectRequest(reason="PAN card image is blurred; please re-upload.")
    assert req.reason.startswith("PAN card")
    assert (
        ClientVerificationUpdateRequest(
            status="rejected",
            rejection_reason="Address proof expired.",
        ).rejection_reason
        == "Address proof expired."
    )

    for bad_role in ("12345", "@@@@", "A"):
        with pytest.raises(ValidationError):
            MatterClientAssignRequest(
                client_id="00000000-0000-0000-0000-000000000001", role=bad_role
            )

    # End-to-end KYC reject and client-matter link role checks.
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    headers = auth_headers(token)
    created_client = client.post(
        "/api/clients/",
        headers=headers,
        json={"name": "Mehta Textiles Pvt. Ltd.", "client_type": "corporate"},
    )
    assert created_client.status_code == 200, created_client.text
    client_id = created_client.json()["id"]

    # Reject with garbage reason fails 422.
    bad_reject = client.post(
        f"/api/clients/{client_id}/kyc/reject",
        headers=headers,
        json={"reason": "123456"},
    )
    assert bad_reject.status_code == 422, bad_reject.text

    # Complete, submit & verify KYC, create matter, then test link role validation.
    upload_complete_kyc_pack(client, token, client_id)
    submitted = client.post(
        f"/api/clients/{client_id}/kyc/submit",
        headers=headers,
        json={},
    )
    assert submitted.status_code == 200, submitted.text
    verified = verify_kyc(client, token, client_id)
    assert verified.status_code == 200, verified.text
    created_matter = client.post(
        "/api/matters/",
        headers=headers,
        json={
            "title": "Mehta Textiles v. Union of India",
            "matter_code": "MEH-2026-01",
            "practice_area": "Commercial",
            "forum_level": "high_court",
            "court_name": "Delhi High Court",
        },
    )
    assert created_matter.status_code == 200, created_matter.text
    matter_id = created_matter.json()["id"]

    bad_link = client.post(
        f"/api/matters/{matter_id}/clients",
        headers=headers,
        json={"client_id": client_id, "role": "@@@@"},
    )
    assert bad_link.status_code == 422, bad_link.text

    good_link = client.post(
        f"/api/matters/{matter_id}/clients",
        headers=headers,
        json={"client_id": client_id, "role": "Lead Petitioner", "is_primary": True},
    )
    assert good_link.status_code == 200, good_link.text
    assert good_link.json()["role"] == "Lead Petitioner"


# ---------------------------------------------------------------------------
# BUG-007: Matter Create/Edit, MatterAttachmentRecord, Matter Sub-entities
# ---------------------------------------------------------------------------


def test_bug007_matter_code_and_attachment_record_contract() -> None:
    # Consecutive hyphens rejected; numeric cause-list codes preserved.
    assert normalize_matter_code("9587") == "9587"
    assert normalize_matter_code("5926") == "5926"
    assert normalize_matter_code("blr-2026-001") == "BLR-2026-001"

    for bad_code in ("MAT--2026", "BLR---01", "--AB", "AB--"):
        with pytest.raises(ValueError):
            normalize_matter_code(bad_code)

    # BUG-002 schema contract on MatterAttachmentRecord.
    now = datetime.now(UTC)
    common = {
        "matter_id": "mat-1",
        "uploaded_by_membership_id": None,
        "uploaded_by_name": "Outside Counsel",
        "original_filename": "brief.pdf",
        "content_type": "application/pdf",
        "size_bytes": 1024,
        "sha256_hex": "0" * 64,
        "processing_status": "indexed",
        "extracted_char_count": 420,
        "extraction_error": None,
        "processed_at": now,
        "latest_job": None,
        "created_at": now,
    }
    record = MatterAttachmentRecord(
        id="att-1",
        submitted_by_portal_user_id="portal-user-123",
        **common,
    )
    assert record.submitted_by_portal_user_id == "portal-user-123"
    default_record = MatterAttachmentRecord(id="att-2", **common)
    assert default_record.submitted_by_portal_user_id is None


def test_bug007_matter_create_and_edit_extended_field_validation(client: TestClient) -> None:
    boot = bootstrap_company(client)
    headers = auth_headers(str(boot["access_token"]))

    base = {
        "title": "Apex Infrastructure v. State of Maharashtra",
        "matter_code": "APX-2026-01",
        "practice_area": "Arbitration",
        "forum_level": "high_court",
        "court_name": "Bombay High Court",
    }

    bad_fields = [
        {"matter_code": "APX--2026"},
        {"forum_state": "123456"},
        {"forum_district": "South@@"},
        {"forum_city": "99999"},
        {"court_forum_number": "@@@@"},
        {"court_forum_number": "####"},
        {"court_forum_number": "Court ##12"},
        {"claim_amount_notes": "123456"},
        {"claim_amount_notes": "@@@@"},
        {"client_contact_number": "abc12345"},
        {"client_contact_number": "0000000000"},
        {"matter_type": "12345"},
        {"matter_type": "@@@@"},
        {"client_code": "@@@@"},
        {"client_code": "#bad!"},
        {"next_hearing_on": "1899-12-31"},
        {"next_hearing_on": "2101-01-01"},
        {"filing_date": "1899-05-01"},
        {"filing_date": "2150-01-01"},
    ]
    for override in bad_fields:
        payload = {**base, **override}
        resp = client.post("/api/matters/", headers=headers, json=payload)
        assert resp.status_code == 422, (
            f"Expected 422 for {override}, got {resp.status_code}: {resp.text}"
        )

    # Valid numeric cause-list code + rich metadata including `#` in court_forum_number succeeds.
    created = client.post(
        "/api/matters/",
        headers=headers,
        json={
            **base,
            "matter_code": "9587",
            "forum_state": "Maharashtra",
            "forum_district": "Mumbai City",
            "forum_city": "Mumbai",
            "court_forum_number": "Court / Forum #12-A",
            "claim_amount_notes": "Principal INR 45L\nPlus 12% p.a. interest from filing",
            "client_contact_number": "+91 98201 11223",
            "matter_type": "Commercial Arbitration Petition",
            "client_code": "CL-2026-09",
            "next_hearing_on": "2026-12-28",
            "filing_date": "2026-01-15",
        },
    )
    assert created.status_code == 200, created.text
    matter_json = created.json()
    matter_id = matter_json["id"]
    assert matter_json["matter_code"] == "9587"
    assert matter_json["court_forum_number"] == "Court / Forum #12-A"

    # PATCH validation enforces the same rules.
    for bad_patch in (
        {"matter_code": "9587--A"},
        {"forum_district": "123456"},
        {"court_forum_number": "@@@@"},
        {"claim_amount_notes": "@@@@"},
        {"client_contact_number": "phone-bad"},
        {"next_hearing_on": "2105-01-01"},
    ):
        resp = client.patch(f"/api/matters/{matter_id}", headers=headers, json=bad_patch)
        assert resp.status_code == 422, f"Expected 422 on PATCH {bad_patch}, got {resp.status_code}"

    # Valid PATCH succeeds.
    patched = client.patch(
        f"/api/matters/{matter_id}",
        headers=headers,
        json={
            "court_forum_number": "04",
            "claim_amount_notes": "Updated after rejoinder filing.",
            "next_hearing_on": "2027-01-12",
            "expected_updated_at": matter_json["updated_at"],
        },
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()["court_forum_number"] == "04"


def test_bug007_matter_subentity_schemas_and_court_order_whitespace_fix() -> None:
    # Notes
    with pytest.raises(ValidationError):
        MatterNoteCreateRequest(body="123456")
    with pytest.raises(ValidationError):
        MatterNoteCreateRequest(body="@@@@")
    with pytest.raises(ValidationError):
        MatterNoteCreateRequest(body="   ")
    assert (
        MatterNoteCreateRequest(body="  Adjourned for final arguments.  ").body
        == "Adjourned for final arguments."
    )

    # Tasks (preserve full ISO date horizon 0001-01-01..9999-12-31 per work-queue contract)
    with pytest.raises(ValidationError):
        MatterTaskCreateRequest(title="123456")
    assert (
        MatterTaskCreateRequest(title="File vakalatnama", due_on=date(9999, 12, 31)).due_on
        == date(9999, 12, 31)
    )
    assert (
        MatterTaskCreateRequest(title="File vakalatnama", due_on=date(2026, 12, 20)).title
        == "File vakalatnama"
    )

    # Deadlines
    with pytest.raises(ValidationError):
        MatterDeadlineCreateRequest(title="@@@@", due_on=date(2026, 12, 20))
    with pytest.raises(ValidationError):
        MatterDeadlineCreateRequest(title="Limitation deadline", due_on=date(1899, 1, 1))

    # Hearings
    with pytest.raises(ValidationError):
        MatterHearingCreateRequest(
            hearing_on=date(2026, 12, 20), forum_name="Delhi High Court", purpose="12345"
        )
    with pytest.raises(ValidationError):
        MatterHearingCreateRequest(
            hearing_on=date(2102, 1, 1), forum_name="Delhi High Court", purpose="Arguments"
        )
    with pytest.raises(ValidationError):
        MatterHearingCreateRequest(
            hearing_on=date(2026, 12, 20),
            forum_name="Delhi High Court",
            time_status="session",
            session_label="@@@@",
        )
    assert (
        MatterHearingCreateRequest(
            hearing_on=date(2026, 12, 20),
            forum_name="Delhi High Court",
            purpose="Final arguments",
            judge_name="Hon'ble Justice R. Nariman",
        ).purpose
        == "Final arguments"
    )

    # Court Orders — whitespace-only title MUST be rejected (fixes `stripped or value` bug!).
    with pytest.raises(ValidationError):
        MatterCourtOrderCreateRequest(
            order_date=date(2026, 12, 1),
            title="   ",
            summary="Interim stay granted pending next hearing.",
        )
    with pytest.raises(ValidationError):
        MatterCourtOrderCreateRequest(
            order_date=date(2026, 12, 1),
            title="12345",
            summary="Interim stay granted pending next hearing.",
        )
    with pytest.raises(ValidationError):
        MatterCourtOrderCreateRequest(
            order_date=date(2026, 12, 1), title="Interim Stay", summary="@@@@"
        )
    with pytest.raises(ValidationError):
        MatterCourtOrderCreateRequest(
            order_date=date(2101, 1, 1),
            title="Interim Stay",
            summary="Interim stay granted pending next hearing.",
        )
    with pytest.raises(ValidationError):
        MatterCourtOrderUpdateRequest(bench_name="12345")
    with pytest.raises(ValidationError):
        MatterCourtOrderUpdateRequest(judge_names=["@@@@"])
    with pytest.raises(ValidationError):
        MatterCourtOrderUpdateRequest(stay_effective_until=date(2105, 1, 1))
    assert (
        MatterCourtOrderCreateRequest(
            order_date=date(2026, 12, 1),
            title="Interim stay granted",
            summary="Interim stay granted pending next hearing.",
            bench_name="Division Bench I",
            judge_names=["Hon'ble Justice A. Sharma"],
        ).title
        == "Interim stay granted"
    )

    # Attachment Metadata (including notice metadata fields).
    with pytest.raises(ValidationError):
        MatterAttachmentMetadataUpdateRequest(notice_subject="123456")
    with pytest.raises(ValidationError):
        MatterAttachmentMetadataUpdateRequest(notice_authority="@@@@")
    with pytest.raises(ValidationError):
        MatterAttachmentMetadataUpdateRequest(notice_summary="123456")
    with pytest.raises(ValidationError):
        MatterAttachmentMetadataUpdateRequest(notice_currency="123")
    with pytest.raises(ValidationError):
        MatterAttachmentMetadataUpdateRequest(document_date=date(1899, 6, 1))
    valid_meta = MatterAttachmentMetadataUpdateRequest(
        notice_subject="GST Demand Notice",
        notice_authority="Commissioner of GST",
        notice_currency="inr",
        document_date=date(2026, 11, 1),
    )
    assert valid_meta.notice_currency == "INR"


# ---------------------------------------------------------------------------
# BUG-007 Sibling Forms: Intake, Billing, Outside Counsel, Teams, Notices
# ---------------------------------------------------------------------------


def test_bug007_intake_validation(client: TestClient) -> None:
    with pytest.raises(ValidationError):
        IntakeRequestCreateRequest(
            title="12345",
            requester_name="Priya Nair",
            description="Review vendor MSA clauses for indemnity caps.",
        )
    with pytest.raises(ValidationError):
        IntakeRequestCreateRequest(
            title="Vendor MSA review",
            requester_name="Priya @ Nair",
            description="Review vendor MSA clauses for indemnity caps.",
        )
    with pytest.raises(ValidationError):
        IntakeRequestCreateRequest(
            title="Vendor MSA review",
            requester_name="Priya Nair",
            business_unit="12345",
            description="Review vendor MSA clauses for indemnity caps.",
        )
    with pytest.raises(ValidationError):
        IntakeRequestCreateRequest(
            title="Vendor MSA review",
            requester_name="Priya Nair",
            description="123456789012345",
        )
    with pytest.raises(ValidationError):
        IntakeRequestUpdateRequest(triage_notes="@@@@")
    with pytest.raises(ValidationError):
        IntakeRequestPromoteRequest(matter_code="INT--2026")
    with pytest.raises(ValidationError):
        IntakeRequestPromoteRequest(matter_code="INT-2026-01", matter_title="12345")
    with pytest.raises(ValidationError):
        IntakeRequestPromoteRequest(matter_code="INT-2026-01", practice_area="@@@@")

    # End-to-end API check
    boot = bootstrap_company(client)
    headers = auth_headers(str(boot["access_token"]))
    bad = client.post(
        "/api/intake/requests",
        headers=headers,
        json={
            "title": "123456",
            "requester_name": "Priya Nair",
            "description": "Review vendor MSA clauses for indemnity caps.",
        },
    )
    assert bad.status_code == 422, bad.text

    good = client.post(
        "/api/intake/requests",
        headers=headers,
        json={
            "title": "Review cloud vendor MSA",
            "requester_name": "Priya Nair",
            "business_unit": "Procurement",
            "description": "Review liability cap, governing law, and termination rights.",
            "desired_by": "2026-12-30",
        },
    )
    assert good.status_code in (200, 201), good.text


def test_bug007_billing_validation() -> None:
    # Time Entry
    with pytest.raises(ValidationError):
        TimeEntryCreateRequest(
            work_date=date(2026, 12, 10),
            description="123456",
            duration_minutes=30,
        )
    with pytest.raises(ValidationError):
        TimeEntryCreateRequest(
            work_date=date(1899, 1, 1),
            description="Drafted rejoinder",
            duration_minutes=30,
        )
    assert (
        TimeEntryCreateRequest(
            work_date=date(2026, 12, 10),
            description="Drafted rejoinder & checked citations",
            duration_minutes=45,
            rate_currency="inr",
        ).rate_currency
        == "INR"
    )

    # Manual item & Invoice
    with pytest.raises(ValidationError):
        InvoiceManualItemCreateRequest(description="@@@@", amount_minor=10000)
    with pytest.raises(ValidationError):
        InvoiceManualItemCreateRequest(
            description="Court fees", amount_minor=10000, sac_hsn="ABC123"
        )
    with pytest.raises(ValidationError):
        InvoiceCreateRequest(issued_on=date(2026, 12, 10), client_name="12345")
    with pytest.raises(ValidationError):
        InvoiceCreateRequest(issued_on=date(2026, 12, 10), client_billing_address="@@@@")
    with pytest.raises(ValidationError):
        InvoiceCreateRequest(issued_on=date(2026, 12, 10), place_of_supply="Delhi@@")
    with pytest.raises(ValidationError):
        InvoiceCreateRequest(issued_on=date(2026, 12, 10), client_gstin="90ABCDE1234F1Z5")
    with pytest.raises(ValidationError):
        InvoiceCreateRequest(issued_on=date(2026, 12, 10), notes="123456")

    valid_inv = InvoiceCreateRequest(
        issued_on=date(2026, 12, 10),
        due_on=date(2026, 12, 25),
        client_name="M/s Apex Infra Pvt. Ltd.",
        client_billing_address="12 MG Road, Bengaluru 560001",
        place_of_supply="Karnataka",
        client_gstin="29abcde1234f1z5",
        sac_hsn="998211",
        notes="Payable within 15 days.",
        manual_items=[
            InvoiceManualItemCreateRequest(
                description="Court filing fee reimbursement",
                amount_minor=500000,
                sac_hsn="998211",
            )
        ],
    )
    assert valid_inv.client_gstin == "29ABCDE1234F1Z5"

    # Payment Link
    with pytest.raises(ValidationError):
        PaymentLinkCreateRequest(customer_email="bad-email")
    with pytest.raises(ValidationError):
        PaymentLinkCreateRequest(customer_phone="not-a-phone")
    with pytest.raises(ValidationError):
        PaymentLinkCreateRequest(customer_name="12345")
    with pytest.raises(ValidationError):
        PaymentLinkCreateRequest(description="@@@@")
    valid_link = PaymentLinkCreateRequest(
        customer_name="Rohan Kapoor",
        customer_email="rohan@kapoor.in",
        customer_phone="+91 98765 43210",
        description="Retainer invoice payment",
    )
    assert valid_link.customer_email == "rohan@kapoor.in"


def test_bug007_outside_counsel_teams_and_notices_validation() -> None:
    # Outside Counsel
    with pytest.raises(ValidationError):
        OutsideCounselCreateRequest(name="Khaitan & Co.", firm_city="Mumbai@@")
    with pytest.raises(ValidationError):
        OutsideCounselCreateRequest(name="Khaitan & Co.", internal_notes="123456")
    with pytest.raises(ValidationError):
        OutsideCounselAssignmentCreateRequest(
            matter_id="00000000-0000-0000-0000-000000000001",
            counsel_id="00000000-0000-0000-0000-000000000002",
            role_summary="@@@@",
        )
    with pytest.raises(ValidationError):
        OutsideCounselAssignmentCreateRequest(
            matter_id="00000000-0000-0000-0000-000000000001",
            counsel_id="00000000-0000-0000-0000-000000000002",
            currency="123",
        )
    with pytest.raises(ValidationError):
        OutsideCounselSpendRecordCreateRequest(
            matter_id="00000000-0000-0000-0000-000000000001",
            counsel_id="00000000-0000-0000-0000-000000000002",
            description="123456",
            amount_minor=10000,
        )
    with pytest.raises(ValidationError):
        OutsideCounselSpendRecordCreateRequest(
            matter_id="00000000-0000-0000-0000-000000000001",
            counsel_id="00000000-0000-0000-0000-000000000002",
            invoice_reference="@@@@",
            description="Hearing appearance fee",
            amount_minor=10000,
        )
    with pytest.raises(ValidationError):
        OutsideCounselSpendRecordUpdateRequest(stage_label="12345")
    with pytest.raises(ValidationError):
        OutsideCounselSpendRecordUpdateRequest(notes="@@@@")
    assert (
        OutsideCounselSpendRecordCreateRequest(
            matter_id="00000000-0000-0000-0000-000000000001",
            counsel_id="00000000-0000-0000-0000-000000000002",
            invoice_reference="INV-2026/042",
            stage_label="Arguments",
            description="Appearance before Delhi High Court",
            amount_minor=2500000,
            currency="usd",
        ).currency
        == "USD"
    )

    # Teams
    with pytest.raises(ValidationError):
        TeamCreateRequest(name="Litigation Team", description="123456")
    with pytest.raises(ValidationError):
        TeamUpdateRequest(description="@@@@")
    # Preserves empty string clear on update!
    assert TeamUpdateRequest(description="").description == ""
    with pytest.raises(ValidationError):
        TeamBulkAssignMattersRequest(
            matter_ids=["00000000-0000-0000-0000-000000000001"],
            reason="@@@@",
        )
    with pytest.raises(ValidationError):
        TeamMatterAccessUpdateRequest(access_level="edit", reason="12345")
    assert (
        TeamMatterAccessUpdateRequest(
            access_level="edit",
            reason="Assigned for Supreme Court SLP drafting.",
        ).reason
        == "Assigned for Supreme Court SLP drafting."
    )

    # Notices
    with pytest.raises(ValidationError):
        NoticeCreateRequest(subject="12345", direction="received")
    with pytest.raises(ValidationError):
        NoticeCreateRequest(subject="GST Notice", authority="@@@@", direction="received")
    with pytest.raises(ValidationError):
        NoticeCreateRequest(subject="GST Notice", summary="123456", direction="received")
    assert (
        NoticeCreateRequest(
            subject="Section 138 Demand Notice",
            authority="Registrar of Companies",
            summary="Statutory demand for dishonoured cheque.",
            direction="received",
        ).subject
        == "Section 138 Demand Notice"
    )


def test_bug007_matter_create_and_update_direct_schema_normalization() -> None:
    m = MatterCreateRequest(
        title="State v. Kapoor",
        matter_code="5926",
        practice_area="Criminal",
        forum_level="high_court",
        forum_state="   ",
        forum_district="  ",
        court_forum_number="Court #4 / Bench-A",
        claim_amount_notes="  ",
    )
    assert m.matter_code == "5926"
    assert m.forum_state is None
    assert m.forum_district is None
    assert m.claim_amount_notes is None

    u = MatterUpdateRequest(
        matter_code="5926",
        court_forum_number="Bench-2B",
        expected_updated_at=datetime.now(UTC),
    )
    assert u.matter_code == "5926"
    assert u.court_forum_number == "Bench-2B"
