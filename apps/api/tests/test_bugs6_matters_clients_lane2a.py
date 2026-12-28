"""BUGS-6 Wave 2 Lane 2A end-to-end backend tests.

Covers:
- BUG-007: 47 canonical default legal matter tags seeded idempotently per company
- BUG-008: Field-wise input validation on Create Matter & Edit Matter
- BUG-010: Multi-select tags & custom Other tag names on Create Matter
- BUG-011: Tags column in Bulk Upload & Bulk Update CSV/XLSX templates & parsers
- BUG-013 (Policy A3): Client KYC default `required` & verified-KYC linking gate
- BUG-019 (Policy A2): Auto conflict check + hold on Create / Bulk Upload / Bulk Update
- BUG-047: Full field-level validation on Add Client & Edit Client
- BUG-073: `GET /api/matters/?status=active&idle_days=30` exact parity with portfolio health
"""

from __future__ import annotations

import csv
import io
import zipfile
from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient
from openpyxl import Workbook, load_workbook
from sqlalchemy import select

from caseops_api.db.models import (
    AuditEvent,
    Client,
    ClientKycStatus,
    Matter,
    MatterClientAssignment,
    MatterConflictCheck,
)
from caseops_api.db.session import get_session_factory
from caseops_api.services.matter_bulk_updates import HEADERS as BULK_UPDATE_HEADERS
from caseops_api.services.matter_imports import MATTER_IMPORT_TEMPLATE_HEADERS
from caseops_api.services.matter_tags import DEFAULT_MATTER_TAGS
from tests.kyc_test_support import (
    upload_complete_kyc_pack,
    verify_kyc,
)
from tests.test_auth_company import auth_headers, bootstrap_company

XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def _invite_user(
    client: TestClient,
    *,
    owner_token: str,
    company_slug: str,
    email: str,
    role: str,
) -> tuple[str, str]:
    created = client.post(
        "/api/companies/current/users",
        headers=auth_headers(owner_token),
        json={
            "full_name": f"Test {role.title()}",
            "email": email,
            "password": "StrongPassword123!",
            "role": role,
        },
    )
    assert created.status_code == 200, created.text
    login = client.post(
        "/api/auth/login",
        json={
            "email": email,
            "password": "StrongPassword123!",
            "company_slug": company_slug,
        },
    )
    assert login.status_code == 200, login.text
    client.cookies.clear()
    return str(created.json()["membership_id"]), str(login.json()["access_token"])


def _csv_bytes(headers: list[str], rows: list[list[str]]) -> bytes:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(headers)
    writer.writerows(rows)
    return buf.getvalue().encode("utf-8")


def _xlsx_bytes(headers: list[str], rows: list[list[object]]) -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.append(headers)
    for row in rows:
        ws.append(row)
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


# ---------------------------------------------------------------------------
# BUG-007 & BUG-010: 47 Default Matter Tags & Create Matter Multi-Select Tags
# ---------------------------------------------------------------------------


def test_bug007_seeds_47_default_matter_tags_idempotently_and_validates_names(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    token = str(boot["access_token"])

    first = client.get("/api/matter-tags/", headers=auth_headers(token))
    assert first.status_code == 200, first.text
    first_tags = first.json()["tags"]
    assert len(first_tags) == 47
    assert {tag["name"] for tag in first_tags} == set(DEFAULT_MATTER_TAGS)

    # Repeated listing is strictly idempotent.
    second = client.get("/api/matter-tags/", headers=auth_headers(token))
    assert second.status_code == 200
    assert len(second.json()["tags"]) == 47

    # Invalid custom tag names are rejected.
    bad_numeric = client.post(
        "/api/matter-tags/",
        headers=auth_headers(token),
        json={"name": "123456"},
    )
    assert bad_numeric.status_code == 422
    bad_symbols = client.post(
        "/api/matter-tags/",
        headers=auth_headers(token),
        json={"name": "@@@!!!"},
    )
    assert bad_symbols.status_code == 422


def test_bug010_create_matter_attaches_selected_tags_and_custom_other_tags(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    owner_token = str(boot["access_token"])
    slug = str(boot["company"]["slug"])
    _, member_token = _invite_user(
        client,
        owner_token=owner_token,
        company_slug=slug,
        email="associate-tags@asterlegal.in",
        role="member",
    )

    tags_resp = client.get("/api/matter-tags/", headers=auth_headers(member_token))
    assert tags_resp.status_code == 200
    tags_by_name = {tag["name"]: tag for tag in tags_resp.json()["tags"]}

    # Associate creates a matter with existing tag_ids + case-insensitive existing + new Other tag.
    created = client.post(
        "/api/matters/",
        headers=auth_headers(member_token),
        json={
            "title": "Sharma v. State — Cross Border Commercial Claim",
            "matter_code": "TAG-CREATE-001",
            "practice_area": "Commercial",
            "forum_level": "high_court",
            "status": "active",
            "tag_ids": [tags_by_name["Commercial"]["id"], tags_by_name["Writ"]["id"]],
            "tag_names": ["arbitration", "Cross Border Enforcement"],
        },
    )
    assert created.status_code == 200, created.text
    body = created.json()
    attached_names = {tag["name"] for tag in body["tags"]}
    assert attached_names == {"Commercial", "Writ", "Arbitration", "Cross Border Enforcement"}

    # Verify reload returns all 4 tags and catalog now has 48 tags (no duplicate Arbitration).
    fetched = client.get(f"/api/matters/{body['id']}", headers=auth_headers(member_token))
    assert fetched.status_code == 200
    assert {tag["name"] for tag in fetched.json()["tags"]} == attached_names
    catalog = client.get("/api/matter-tags/", headers=auth_headers(owner_token))
    assert catalog.status_code == 200
    assert len(catalog.json()["tags"]) == 48


# ---------------------------------------------------------------------------
# BUG-008: Field-wise Input Validation on Create Matter & Edit Matter
# ---------------------------------------------------------------------------


def test_bug008_matter_create_and_edit_field_validation(client: TestClient) -> None:
    token = str(bootstrap_company(client)["access_token"])
    base_payload = {
        "title": "Sharma v. State (2026) — Section 138 NI Act",
        "matter_code": "VAL-2026-001",
        "practice_area": "Criminal",
        "forum_level": "high_court",
        "court_name": "Delhi High Court",
        "client_name": "R. K. Sharma",
        "opposing_party": "State of NCT of Delhi",
        "case_number": "WP(C) 123/2026",
        "cnr_number": "DLHC010123452026",
        "description": "Appeal against conviction under Section 138.",
        "status": "active",
    }

    # Invalid inputs rejected with 422.
    invalid_cases = [
        {"title": "123456"},
        {"title": "@@@###"},
        {"practice_area": "99999"},
        {"client_name": "12345"},
        {"opposing_party": "!!!@@@"},
        {"case_number": "@@@---"},
        {"cnr_number": "12"},
        {"description": "123456789"},
        {"claim_amount_minor": -100},
        {"claim_amount_minor": True},
        {"tag_names": ["12345"]},
    ]
    for bad_override in invalid_cases:
        resp = client.post(
            "/api/matters/",
            headers=auth_headers(token),
            json=base_payload | bad_override,
        )
        assert resp.status_code == 422, (bad_override, resp.status_code, resp.text)

    # Valid payload succeeds.
    ok = client.post("/api/matters/", headers=auth_headers(token), json=base_payload)
    assert ok.status_code == 200, ok.text
    matter = ok.json()

    # Invalid edit fails with 422 and preserves stored values.
    bad_edit = client.patch(
        f"/api/matters/{matter['id']}",
        headers=auth_headers(token),
        json={
            "title": "999999",
            "expected_updated_at": matter["updated_at"],
        },
    )
    assert bad_edit.status_code == 422, bad_edit.text
    persisted = client.get(f"/api/matters/{matter['id']}", headers=auth_headers(token))
    assert persisted.json()["title"] == base_payload["title"]


# ---------------------------------------------------------------------------
# BUG-011: Tags Column in Bulk Upload & Bulk Update Templates & Parsers
# ---------------------------------------------------------------------------


def test_bug011_bulk_upload_and_bulk_update_templates_and_tags_parsing(
    client: TestClient,
) -> None:
    token = str(bootstrap_company(client)["access_token"])

    # 1. Bulk Upload CSV & XLSX templates include Tags column.
    assert "Tags" in MATTER_IMPORT_TEMPLATE_HEADERS
    upload_csv = client.get(
        "/api/matters/imports/template?format=csv", headers=auth_headers(token)
    )
    assert upload_csv.status_code == 200
    csv_headers = next(csv.reader(io.StringIO(upload_csv.content.decode("utf-8-sig"))))
    assert "Tags" in csv_headers

    upload_xlsx = client.get(
        "/api/matters/imports/template?format=xlsx", headers=auth_headers(token)
    )
    assert upload_xlsx.status_code == 200
    wb = load_workbook(io.BytesIO(upload_xlsx.content))
    assert "Tags" in [cell.value for cell in wb["Matter Import"][1]]

    # 2. Bulk Upload parses comma/semicolon tags, matches existing + creates custom.
    import_headers = [
        "Matter Title",
        "Matter Code",
        "Practice Area",
        "Forum",
        "Tags",
    ]
    import_rows = [
        [
            "Alpha Bulk Tag Matter",
            "BLK-TAG-001",
            "Commercial",
            "High Court",
            "commercial, Cheque Bounce; Custom Maritime Lien",
        ],
    ]
    preview = client.post(
        "/api/matters/imports/preview",
        headers=auth_headers(token),
        files={"file": ("matters.csv", _csv_bytes(import_headers, import_rows), "text/csv")},
    )
    assert preview.status_code == 200, preview.text
    job = preview.json()
    assert job["valid_rows"] == 1
    assert job["rows"][0]["normalized"]["tags"] == [
        "commercial",
        "Cheque Bounce",
        "Custom Maritime Lien",
    ]

    committed = client.post(
        f"/api/matters/imports/{job['id']}/commit",
        headers=auth_headers(token),
    )
    assert committed.status_code == 200, committed.text
    matter_id = committed.json()["created_matter_ids"][0]
    fetched = client.get(f"/api/matters/{matter_id}", headers=auth_headers(token))
    assert fetched.status_code == 200
    assert {tag["name"] for tag in fetched.json()["tags"]} == {
        "Commercial",
        "Cheque Bounce",
        "Custom Maritime Lien",
    }

    # 3. Bulk Update CSV & XLSX templates include Tags column and attach tags on apply.
    assert "Tags" in BULK_UPDATE_HEADERS
    upd_csv = client.get(
        "/api/matters/bulk-update/template?format=csv", headers=auth_headers(token)
    )
    assert upd_csv.status_code == 200
    upd_headers = next(csv.reader(io.StringIO(upd_csv.content.decode("utf-8-sig"))))
    assert "Tags" in upd_headers

    upd_xlsx = client.get(
        "/api/matters/bulk-update/template?format=xlsx", headers=auth_headers(token)
    )
    assert upd_xlsx.status_code == 200
    with zipfile.ZipFile(io.BytesIO(upd_xlsx.content)):
        wb_upd = load_workbook(io.BytesIO(upd_xlsx.content))
        assert "Tags" in [cell.value for cell in wb_upd.active[1]]

    update_row = [""] * len(BULK_UPDATE_HEADERS)
    update_row[BULK_UPDATE_HEADERS.index("Matter Code")] = "BLK-TAG-001"
    update_row[BULK_UPDATE_HEADERS.index("Tags")] = "Arbitration; Urgent Interim Relief"
    upd_bytes = _xlsx_bytes(BULK_UPDATE_HEADERS, [update_row])

    upd_preview = client.post(
        "/api/matters/bulk-update/preview",
        headers=auth_headers(token),
        files={"file": ("updates.xlsx", upd_bytes, XLSX_TYPE)},
    )
    assert upd_preview.status_code == 200, upd_preview.text
    assert "tags" in upd_preview.json()["rows"][0]["changes"]

    upd_apply = client.post(
        "/api/matters/bulk-update/apply",
        headers=auth_headers(token),
        data={"preview_token": upd_preview.json()["preview_token"]},
        files={"file": ("updates.xlsx", upd_bytes, XLSX_TYPE)},
    )
    assert upd_apply.status_code == 200, upd_apply.text
    assert upd_apply.json()["applied_rows"] == 1

    after = client.get(f"/api/matters/{matter_id}", headers=auth_headers(token))
    assert {tag["name"] for tag in after.json()["tags"]} == {
        "Commercial",
        "Cheque Bounce",
        "Custom Maritime Lien",
        "Arbitration",
        "Urgent Interim Relief",
    }


# ---------------------------------------------------------------------------
# BUG-013 & U-5 (Admin Override) & BUG-047: Client KYC Default, Linking & Validation
# ---------------------------------------------------------------------------


def test_bug013_client_kyc_default_required_and_allows_unverified_linking_preserving_archive_guard(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    company_id = str(boot["company"]["id"])

    # 1. New client still defaults to kyc_status == "required".
    created_client = client.post(
        "/api/clients/",
        headers=auth_headers(token),
        json={
            "name": "Meridian Infrastructure Ltd",
            "client_type": "corporate",
            "primary_contact_name": "Ananya Iyer",
            "primary_contact_email": "ananya@meridian.example",
            "primary_contact_phone": "+91 98765 43210",
            "city": "Bengaluru",
            "postal_code": "560001",
            "country": "India",
        },
    )
    assert created_client.status_code == 200, created_client.text
    cid = created_client.json()["id"]
    assert created_client.json()["kyc_status"] == "required"

    # 2. U-5 admin override: creating a matter linked to an unverified client succeeds (200).
    create_with_unverified = client.post(
        "/api/matters/",
        headers=auth_headers(token),
        json={
            "title": "Meridian arbitration claim",
            "matter_code": "KYC-GATE-001",
            "practice_area": "Arbitration",
            "forum_level": "arbitration",
            "client_id": cid,
        },
    )
    assert create_with_unverified.status_code == 200, create_with_unverified.text
    assert create_with_unverified.json()["client_name"] == "Meridian Infrastructure Ltd"

    # 3. U-5 admin override: linking an unverified client to an existing matter succeeds (200).
    matter = client.post(
        "/api/matters/",
        headers=auth_headers(token),
        json={
            "title": "Standalone matter",
            "matter_code": "KYC-GATE-002",
            "practice_area": "Commercial",
            "forum_level": "high_court",
        },
    )
    assert matter.status_code == 200
    mid = matter.json()["id"]

    link_unverified = client.post(
        f"/api/matters/{mid}/clients",
        headers=auth_headers(token),
        json={"client_id": cid, "is_primary": True},
    )
    assert link_unverified.status_code == 200, link_unverified.text
    assert link_unverified.json()["client_id"] == cid

    # 4. Updating an existing link (role / primary flag) for an unverified client succeeds.
    with get_session_factory()() as session:
        legacy_client = Client(
            company_id=company_id,
            name="Legacy Pre-Policy Client Ltd",
            client_type="corporate",
            kyc_status=ClientKycStatus.REQUIRED,
            is_active=True,
        )
        session.add(legacy_client)
        session.flush()
        session.add(
            MatterClientAssignment(
                matter_id=mid,
                client_id=legacy_client.id,
                role="petitioner",
                is_primary=False,
            )
        )
        session.commit()
        legacy_cid = legacy_client.id

    update_existing = client.post(
        f"/api/matters/{mid}/clients",
        headers=auth_headers(token),
        json={"client_id": legacy_cid, "role": "respondent", "is_primary": True},
    )
    assert update_existing.status_code == 200, update_existing.text

    # 5. KYC submission & verification workflow still transitions cleanly to verified.
    upload_complete_kyc_pack(client, token, cid)
    sub = client.post(
        f"/api/clients/{cid}/kyc/submit",
        headers=auth_headers(token),
        json={"documents": []},
    )
    assert sub.status_code == 200, sub.text
    ver = verify_kyc(client, token, cid)
    assert ver.status_code == 200, ver.text
    assert ver.json()["kyc_status"] == "verified"

    link_verified = client.post(
        f"/api/matters/{mid}/clients",
        headers=auth_headers(token),
        json={"client_id": cid, "is_primary": True},
    )
    assert link_verified.status_code == 200, link_verified.text


def test_bug047_client_create_and_edit_field_validation(client: TestClient) -> None:
    token = str(bootstrap_company(client)["access_token"])
    valid_body = {
        "name": "A. B. Mehta & Sons Pvt Ltd",
        "client_type": "corporate",
        "primary_contact_name": "Arjun Mehta",
        "primary_contact_email": "arjun@mehta.example",
        "primary_contact_phone": "+91 98200 12345",
        "address_line_1": "12 MG Road",
        "address_line_2": "4th Floor, Suite B",
        "city": "Mumbai",
        "state": "Maharashtra",
        "postal_code": "400001",
        "country": "India",
        "pan": "ABCDE1234F",
        "gstin": "27ABCDE1234F1Z5",
        "internal_notes": "Key commercial litigation retainer.",
    }

    for invalid_override in [
        {"name": "123456"},
        {"name": "@@@!!!"},
        {"primary_contact_name": "987654"},
        {"primary_contact_email": "not-an-email"},
        {"primary_contact_phone": "12345"},
        {"primary_contact_phone": "abc-phone"},
        {"postal_code": "40001"},  # Indian PIN must be 6 digits
        {"postal_code": "000001"},  # Indian PIN cannot start with 0
        {"address_line_1": "----"},
        {"city": "12345"},
        {"state": "!!!"},
        {"pan": "INVALIDPAN"},
        {"gstin": "INVALIDGSTIN"},
        {"internal_notes": "12345"},
    ]:
        bad = client.post(
            "/api/clients/",
            headers=auth_headers(token),
            json=valid_body | invalid_override,
        )
        assert bad.status_code == 422, (invalid_override, bad.status_code, bad.text)

    created = client.post("/api/clients/", headers=auth_headers(token), json=valid_body)
    assert created.status_code == 200, created.text
    cid = created.json()["id"]

    # International postal code accepted when country is not India.
    uk = client.post(
        "/api/clients/",
        headers=auth_headers(token),
        json={
            "name": "Thames Ventures LLP",
            "client_type": "corporate",
            "city": "London",
            "postal_code": "SW1A 1AA",
            "country": "United Kingdom",
        },
    )
    assert uk.status_code == 200, uk.text

    # Invalid edit returns 422 and leaves existing client untouched.
    bad_patch = client.patch(
        f"/api/clients/{cid}",
        headers=auth_headers(token),
        json={"postal_code": "1234"},
    )
    assert bad_patch.status_code == 422, bad_patch.text
    reloaded = client.get(f"/api/clients/{cid}", headers=auth_headers(token))
    assert reloaded.json()["postal_code"] == "400001"


# ---------------------------------------------------------------------------
# BUG-019 (Policy A2): Automatic Conflict Check + Hold on Create / Bulk Upload / Bulk Update
# ---------------------------------------------------------------------------


def test_bug019_auto_conflict_hold_on_create_and_partner_only_clearance(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    owner_token = str(boot["access_token"])
    company_id = str(boot["company"]["id"])
    slug = str(boot["company"]["slug"])
    _, member_token = _invite_user(
        client,
        owner_token=owner_token,
        company_slug=slug,
        email="associate-conflict@asterlegal.in",
        role="member",
    )
    _, partner_token = _invite_user(
        client,
        owner_token=owner_token,
        company_slug=slug,
        email="partner-conflict@asterlegal.in",
        role="partner",
    )

    # Seed existing client & matter.
    seed_client = client.post(
        "/api/clients/",
        headers=auth_headers(owner_token),
        json={"name": "Tata Power Limited", "client_type": "corporate"},
    )
    assert seed_client.status_code == 200

    # Opening a new matter FOR the same firm client against an unrelated party stays active.
    same_client_matter = client.post(
        "/api/matters/",
        headers=auth_headers(owner_token),
        json={
            "title": "Tata Power tariff advisory",
            "matter_code": "CONF-SAFE-001",
            "practice_area": "Regulatory",
            "forum_level": "tribunal",
            "client_name": "Tata Power Limited",
            "opposing_party": "Maharashtra Electricity Board",
            "status": "active",
        },
    )
    assert same_client_matter.status_code == 200, same_client_matter.text
    assert same_client_matter.json()["status"] == "active"

    # Opposing party matching existing client triggers automatic conflict hold.
    conflicting = client.post(
        "/api/matters/",
        headers=auth_headers(member_token),
        json={
            "title": "Vendor recovery against Tata Power",
            "matter_code": "CONF-HOLD-001",
            "practice_area": "Commercial",
            "forum_level": "high_court",
            "client_name": "Orion Generators Pvt Ltd",
            "opposing_party": "Tata Power Limited",
            "status": "active",
        },
    )
    assert conflicting.status_code == 200, conflicting.text
    held = conflicting.json()
    assert held["status"] == "on_hold"
    assert held["conflict_status"] == "on_hold"
    assert held["conflict_check"] is not None
    check_id = held["conflict_check"]["id"]
    assert held["conflict_check"]["status"] == "pending"
    assert held["conflict_check"]["candidates"]

    # Associate cannot clear conflict hold (403).
    member_clear = client.post(
        f"/api/conflict-checks/{check_id}/approve-hold",
        headers=auth_headers(member_token),
        json={"status": "cleared", "resolution_note": "Trying to bypass"},
    )
    assert member_clear.status_code == 403

    member_patch_check = client.patch(
        f"/api/conflict-checks/{check_id}",
        headers=auth_headers(member_token),
        json={"status": "cleared"},
    )
    assert member_patch_check.status_code == 403

    # Direct status edit cannot bypass an active conflict hold (409).
    bypass_status = client.patch(
        f"/api/matters/{held['id']}",
        headers=auth_headers(member_token),
        json={"status": "active", "expected_updated_at": held["updated_at"]},
    )
    assert bypass_status.status_code == 409
    assert "conflict hold" in bypass_status.json()["detail"].lower()

    # Partner approves/waives hold -> transitions matter to active & writes audit event.
    partner_approve = client.post(
        f"/api/conflict-checks/{check_id}/approve-hold",
        headers=auth_headers(partner_token),
        json={
            "status": "waived",
            "resolution_note": "Written informed conflict waiver signed by both parties.",
        },
    )
    assert partner_approve.status_code == 200, partner_approve.text
    assert partner_approve.json()["status"] == "waived"

    reloaded = client.get(f"/api/matters/{held['id']}", headers=auth_headers(partner_token))
    assert reloaded.status_code == 200
    assert reloaded.json()["status"] == "active"

    with get_session_factory()() as session:
        actions = list(
            session.scalars(
                select(AuditEvent.action).where(
                    AuditEvent.company_id == company_id,
                    AuditEvent.matter_id == held["id"],
                )
            )
        )
    assert "conflict_check.auto_hold" in actions
    assert "conflict_hold.cleared" in actions


def test_bug019_bulk_upload_and_bulk_update_hold_conflicting_rows_only(
    client: TestClient,
) -> None:
    token = str(bootstrap_company(client)["access_token"])
    # Seed existing client "Apex Steel Corp".
    seed = client.post(
        "/api/clients/",
        headers=auth_headers(token),
        json={"name": "Apex Steel Corp", "client_type": "corporate"},
    )
    assert seed.status_code == 200

    # Bulk Upload: Row 1 is clean, Row 2 conflicts with Apex Steel Corp.
    headers = [
        "Matter Title",
        "Matter Code",
        "Practice Area",
        "Forum",
        "Client Name",
        "Opposing Party",
    ]
    rows = [
        [
            "Clean Supply Dispute",
            "IMP-CLEAN-001",
            "Commercial",
            "High Court",
            "Beacon Logistics",
            "Silverline Trading",
        ],
        [
            "Conflicting Steel Dispute",
            "IMP-CONF-002",
            "Commercial",
            "High Court",
            "Delta Contractors",
            "Apex Steel Corp",
        ],
    ]
    preview = client.post(
        "/api/matters/imports/preview",
        headers=auth_headers(token),
        files={"file": ("mixed.csv", _csv_bytes(headers, rows), "text/csv")},
    )
    assert preview.status_code == 200, preview.text
    commit = client.post(
        f"/api/matters/imports/{preview.json()['id']}/commit",
        headers=auth_headers(token),
    )
    assert commit.status_code == 200, commit.text
    commit_job = commit.json()["job"]
    assert commit_job["created_count"] == 2
    assert commit_job["conflict_hold_count"] == 1
    by_code = {row["normalized"]["matter_code"]: row for row in commit_job["rows"]}
    assert not by_code["IMP-CLEAN-001"]["normalized"].get("conflict_hold")
    assert by_code["IMP-CONF-002"]["normalized"]["conflict_hold"] is True

    clean_matter = client.get(
        f"/api/matters/{by_code['IMP-CLEAN-001']['created_matter_id']}",
        headers=auth_headers(token),
    ).json()
    conf_matter = client.get(
        f"/api/matters/{by_code['IMP-CONF-002']['created_matter_id']}",
        headers=auth_headers(token),
    ).json()
    assert clean_matter["status"] == "active"
    assert conf_matter["status"] == "on_hold"

    # Bulk Update: create a second clean matter, then update clean vs conflicting rows.
    second_clean = client.post(
        "/api/matters/",
        headers=auth_headers(token),
        json={
            "title": "Second clean matter",
            "matter_code": "UPD-CLEAN-003",
            "practice_area": "Civil",
            "forum_level": "high_court",
            "client_name": "Pinecrest Holdings",
            "opposing_party": "Riverbend Builders",
            "status": "active",
        },
    )
    assert second_clean.status_code == 200
    second_id = second_clean.json()["id"]

    row_safe = [""] * len(BULK_UPDATE_HEADERS)
    row_safe[BULK_UPDATE_HEADERS.index("Matter Code")] = "IMP-CLEAN-001"
    row_safe[BULK_UPDATE_HEADERS.index("Matter Description")] = "Clean description edit"

    row_conflict = [""] * len(BULK_UPDATE_HEADERS)
    row_conflict[BULK_UPDATE_HEADERS.index("Matter Code")] = "UPD-CLEAN-003"
    row_conflict[BULK_UPDATE_HEADERS.index("Opposing Party Name")] = "Apex Steel Corp"

    upd_content = _xlsx_bytes(BULK_UPDATE_HEADERS, [row_safe, row_conflict])
    upd_preview = client.post(
        "/api/matters/bulk-update/preview",
        headers=auth_headers(token),
        files={"file": ("mixed-updates.xlsx", upd_content, XLSX_TYPE)},
    )
    assert upd_preview.status_code == 200, upd_preview.text
    preview_by_code = {r["matter_code"]: r for r in upd_preview.json()["rows"]}
    assert "conflict_hold" not in preview_by_code["IMP-CLEAN-001"]["changes"]
    assert "conflict_hold" in preview_by_code["UPD-CLEAN-003"]["changes"]
    assert preview_by_code["UPD-CLEAN-003"]["changes"]["status"]["new"] == "on_hold"

    upd_apply = client.post(
        "/api/matters/bulk-update/apply",
        headers=auth_headers(token),
        data={"preview_token": upd_preview.json()["preview_token"]},
        files={"file": ("mixed-updates.xlsx", upd_content, XLSX_TYPE)},
    )
    assert upd_apply.status_code == 200, upd_apply.text
    assert upd_apply.json()["applied_rows"] == 2

    clean_after = client.get(
        f"/api/matters/{clean_matter['id']}", headers=auth_headers(token)
    ).json()
    held_after = client.get(f"/api/matters/{second_id}", headers=auth_headers(token)).json()
    assert clean_after["status"] == "active"
    assert clean_after["description"] == "Clean description edit"
    assert held_after["status"] == "on_hold"
    with get_session_factory()() as session:
        checks = list(
            session.scalars(
                select(MatterConflictCheck).where(MatterConflictCheck.matter_id == second_id)
            )
        )
    assert len(checks) == 1
    assert checks[0].status == "pending"


# ---------------------------------------------------------------------------
# BUG-073: GET /api/matters/?status=active&idle_days=30 matches Portfolio Health
# ---------------------------------------------------------------------------


def test_bug073_matters_idle_days_filter_matches_portfolio_health_count(
    client: TestClient,
) -> None:
    token = str(bootstrap_company(client)["access_token"])
    recent = client.post(
        "/api/matters/",
        headers=auth_headers(token),
        json={
            "title": "Recent active dispute",
            "matter_code": "IDLE-RECENT-1",
            "practice_area": "Commercial",
            "forum_level": "high_court",
            "status": "active",
        },
    ).json()
    stale = client.post(
        "/api/matters/",
        headers=auth_headers(token),
        json={
            "title": "Stale idle dispute",
            "matter_code": "IDLE-STALE-2",
            "practice_area": "Commercial",
            "forum_level": "high_court",
            "status": "active",
        },
    ).json()

    with get_session_factory()() as session:
        stale_row = session.get(Matter, stale["id"])
        assert stale_row is not None
        stale_row.updated_at = datetime.now(UTC) - timedelta(days=45)
        session.add(stale_row)
        session.commit()

    health = client.get("/api/matters/portfolio-health", headers=auth_headers(token))
    assert health.status_code == 200, health.text
    assert health.json()["idle_active_count"] == 1

    filtered = client.get(
        "/api/matters/",
        headers=auth_headers(token),
        params={"status": "active", "idle_days": 30, "include_total": True},
    )
    assert filtered.status_code == 200, filtered.text
    body = filtered.json()
    assert body["total_count"] == 1
    assert [m["id"] for m in body["matters"]] == [stale["id"]]
    assert recent["id"] not in [m["id"] for m in body["matters"]]
