"""BugsRam (2026-12-14) regression tests for BUG-002 (OC work-product docs) and BUG-003 (Courts)."""

from __future__ import annotations

from collections.abc import Iterator
from datetime import UTC, date, datetime
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from caseops_api.db.models import (
    AuthorityDocument,
    AuthorityDocumentType,
    Court,
    Judge,
    Matter,
    MatterAttachment,
    PortalUser,
)
from caseops_api.db.session import get_session_factory
from caseops_api.scripts.seed_hc_judges import seed_all_available_courts
from caseops_api.services.courts_analytics import build_court_profile
from caseops_api.services.judge_mapping import resolve_authority_court
from caseops_api.services.matters import _attachment_record_map
from caseops_api.services.portal_outside_counsel import upload_oc_work_product
from tests.test_auth_company import auth_headers, bootstrap_company


@pytest.fixture
def db_session(client: TestClient) -> Iterator[Session]:
    del client
    with get_session_factory()() as session:
        yield session


def _make_court(
    session: Session,
    *,
    court_id: str,
    name: str,
    short_name: str,
    forum_level: str = "high_court",
    seat_city: str | None = None,
    hc_catalog_key: str | None = None,
) -> Court:
    existing = session.scalar(select(Court).where(Court.id == court_id))
    if existing is not None:
        return existing
    court = Court(
        id=court_id,
        name=name,
        short_name=short_name,
        forum_level=forum_level,
        jurisdiction=name,
        seat_city=seat_city,
        hc_catalog_key=hc_catalog_key,
        is_active=True,
    )
    session.add(court)
    session.flush()
    return court


def test_bugsram_bug002_direct_oc_work_product_classifies_out_of_unclassified(
    client: TestClient,
    db_session: Session,
) -> None:
    """Direct OC portal uploads classify as OC submissions; client/internal stay separate."""
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    company_id = str(boot["company"]["id"])
    membership_id = str(boot["membership"]["id"])
    headers = auth_headers(token)

    matter_resp = client.post(
        "/api/matters/",
        headers=headers,
        json={
            "title": "Satish Kumar Mehani v Punjab National Bank",
            "matter_code": "BUG002-OC",
            "practice_area": "Banking & Finance",
            "client_name": "Punjab National Bank",
            "opposing_party": "Satish Kumar Mehani",
            "forum_level": "high_court",
            "court_name": "Delhi High Court",
        },
    )
    assert matter_resp.status_code in (200, 201), matter_resp.text
    matter_id = str(matter_resp.json()["id"])

    # Create an Outside Counsel portal user and a Client portal user.
    oc_portal_user = PortalUser(
        id=str(uuid4()),
        company_id=company_id,
        email=f"oc-{uuid4().hex[:8]}@counsel.test",
        full_name="Adv. Vikram Malhotra",
        role="outside_counsel",
        is_active=True,
        invited_by_membership_id=membership_id,
    )
    client_portal_user = PortalUser(
        id=str(uuid4()),
        company_id=company_id,
        email=f"client-{uuid4().hex[:8]}@client.test",
        full_name="Bank Officer",
        role="client",
        is_active=True,
        invited_by_membership_id=membership_id,
    )
    db_session.add_all([oc_portal_user, client_portal_user])
    db_session.flush()

    # 1. Legacy direct OC work-product row (like prod attachment e201ae10...):
    #    document_type=None, lifecycle_stage=None, outside_counsel_id=None,
    #    submitted_by_portal_user_id=oc_portal_user.id
    legacy_oc_att = MatterAttachment(
        id=str(uuid4()),
        matter_id=matter_id,
        uploaded_by_membership_id=None,
        submitted_by_portal_user_id=oc_portal_user.id,
        original_filename="legacy-oc-submission.pdf",
        storage_key=f"test/{uuid4().hex}.pdf",
        content_type="application/pdf",
        size_bytes=512,
        sha256_hex="a" * 64,
        document_type=None,
        lifecycle_stage=None,
    )
    # 2. Client portal upload (role="client") must NOT be misclassified as Outside Counsel.
    client_portal_att = MatterAttachment(
        id=str(uuid4()),
        matter_id=matter_id,
        uploaded_by_membership_id=None,
        submitted_by_portal_user_id=client_portal_user.id,
        original_filename="client-statement.pdf",
        storage_key=f"test/{uuid4().hex}.pdf",
        content_type="application/pdf",
        size_bytes=256,
        sha256_hex="b" * 64,
        document_type=None,
        lifecycle_stage=None,
    )
    # 3. Internal firm unclassified upload must remain unclassified.
    internal_unclassified = MatterAttachment(
        id=str(uuid4()),
        matter_id=matter_id,
        uploaded_by_membership_id=membership_id,
        submitted_by_portal_user_id=None,
        original_filename="internal-notes.pdf",
        storage_key=f"test/{uuid4().hex}.pdf",
        content_type="application/pdf",
        size_bytes=128,
        sha256_hex="c" * 64,
        document_type=None,
        lifecycle_stage=None,
    )
    db_session.add_all([legacy_oc_att, client_portal_att, internal_unclassified])
    db_session.commit()

    records = {
        rec.id: rec
        for rec in _attachment_record_map(
            db_session,
            [legacy_oc_att, client_portal_att, internal_unclassified],
            company_id=company_id,
        )
    }
    assert records[legacy_oc_att.id].submitted_by_portal_user_id == oc_portal_user.id
    assert records[legacy_oc_att.id].oc_counsel_name == "Adv. Vikram Malhotra"
    assert records[client_portal_att.id].submitted_by_portal_user_id == client_portal_user.id
    assert records[client_portal_att.id].oc_counsel_name is None
    assert records[internal_unclassified.id].submitted_by_portal_user_id is None
    assert records[internal_unclassified.id].oc_counsel_name is None
    assert records[internal_unclassified.id].document_type is None

    # Verify the live /workspace endpoint exposes the exact same classification.
    ws = client.get(f"/api/matters/{matter_id}/workspace", headers=headers)
    assert ws.status_code == 200, ws.text
    by_id = {att["id"]: att for att in ws.json()["attachments"]}
    assert by_id[legacy_oc_att.id]["oc_counsel_name"] == "Adv. Vikram Malhotra"
    assert by_id[legacy_oc_att.id]["submitted_by_portal_user_id"] == oc_portal_user.id
    assert by_id[client_portal_att.id]["oc_counsel_name"] is None
    assert by_id[internal_unclassified.id]["oc_counsel_name"] is None


def test_bugsram_bug002_new_oc_work_product_sets_document_type(
    client: TestClient,
    db_session: Session,
) -> None:
    """New upload_oc_work_product sets document_type and oc_submitted_at."""
    import io

    from caseops_api.db.models import MatterPortalGrant

    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    company_id = str(boot["company"]["id"])
    membership_id = str(boot["membership"]["id"])
    headers = auth_headers(token)

    matter_resp = client.post(
        "/api/matters/",
        headers=headers,
        json={
            "title": "OC Direct Upload Classification Test",
            "matter_code": "BUG002-NEW",
            "practice_area": "Commercial",
            "client_name": "Acme Enterprises",
            "opposing_party": "Apex Industries",
            "forum_level": "high_court",
            "court_name": "Delhi High Court",
        },
    )
    assert matter_resp.status_code in (200, 201), matter_resp.text
    matter_id = str(matter_resp.json()["id"])
    oc_user = PortalUser(
        id=str(uuid4()),
        company_id=company_id,
        email=f"oc-new-{uuid4().hex[:8]}@counsel.test",
        full_name="Adv. Meera Nair",
        role="outside_counsel",
        is_active=True,
        invited_by_membership_id=membership_id,
    )
    db_session.add(oc_user)
    db_session.flush()
    db_session.add(
        MatterPortalGrant(
            id=str(uuid4()),
            company_id=company_id,
            matter_id=matter_id,
            portal_user_id=oc_user.id,
            role="outside_counsel",
            scope_json={"can_upload": True},
            granted_by_membership_id=membership_id,
            granted_by_label_snapshot="Test Owner",
            granted_at=datetime.now(UTC),
        )
    )
    db_session.commit()

    # Keep session read-only before upload_oc_work_product's I/O boundary.
    db_session.rollback()
    pdf_bytes = b"%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n"
    created = upload_oc_work_product(
        db_session,
        portal_user=oc_user,
        matter_id=matter_id,
        filename="oc-opinion.pdf",
        content_type="application/pdf",
        stream=io.BytesIO(pdf_bytes),
    )
    assert created.document_type == "outside_counsel_submission"
    assert created.oc_submitted_at is not None
    assert created.submitted_by_portal_user_id == oc_user.id


def test_bugsram_bug003_court_name_variants_judge_mapping_and_seed_all(
    client: TestClient,
    db_session: Session,
) -> None:
    """Variant court names (Punjab-Haryana, High Court at Calcutta, Odisha, SC) resolve cleanly."""
    boot = bootstrap_company(client)
    company_id = str(boot["company"]["id"])

    punjab = _make_court(
        db_session,
        court_id="punjab-hc",
        name="Punjab and Haryana High Court",
        short_name="P&H HC",
        seat_city="Chandigarh",
        hc_catalog_key="punjab",
    )
    calcutta = _make_court(
        db_session,
        court_id="calcutta-hc",
        name="Calcutta High Court",
        short_name="Calcutta HC",
        seat_city="Kolkata",
        hc_catalog_key="calcutta",
    )
    orissa = _make_court(
        db_session,
        court_id="orissa-hc",
        name="Orissa High Court",
        short_name="Orissa HC",
        seat_city="Cuttack",
        hc_catalog_key="orissa",
    )
    telangana = _make_court(
        db_session,
        court_id="telangana-hc",
        name="Telangana High Court",
        short_name="Telangana HC",
        seat_city="Hyderabad",
        hc_catalog_key="telangana",
    )
    sc = _make_court(
        db_session,
        court_id="supreme-court-india",
        name="Supreme Court of India",
        short_name="SC",
        forum_level="supreme_court",
        seat_city="New Delhi",
    )

    # Seed sitting judges via the new idempotent seed_all_available_courts helper.
    first_seed = seed_all_available_courts(db_session)
    assert "punjab-hc" in first_seed
    assert first_seed["punjab-hc"][0] >= 40
    # Re-running is idempotent (0 new inserts, all updates).
    second_seed = seed_all_available_courts(db_session)
    assert second_seed["punjab-hc"][0] == 0
    assert second_seed["punjab-hc"][1] >= 40

    # Add a matter using the short_name ("P&H HC") with court_id=None.
    db_session.add(
        Matter(
            id=str(uuid4()),
            company_id=company_id,
            title="Short Name Matter at P&H HC",
            matter_code="PH-SHORT-1",
            practice_area="Writ",
            court_name="P&H HC",
            forum_level="high_court",
        )
    )

    # Add 5 authorities using real external corpus spellings for punjab-hc.
    punjab_spellings = [
        "Punjab-Haryana High Court",
        "High Court of Punjab and Haryana at Chandigarh",
        "Punjab and Haryana High Court, Chandigarh",
        "High Court of Punjab & Haryana",
        "Punjab and Haryana High Court",
    ]
    for idx, court_name in enumerate(punjab_spellings):
        db_session.add(
            AuthorityDocument(
                id=str(uuid4()),
                canonical_key=f"bugsram-punjab-{idx}-{uuid4().hex[:8]}",
                title=f"Sample Punjab Case {idx + 1} v State of Punjab",
                court_name=court_name,
                forum_level="high_court",
                document_type=AuthorityDocumentType.JUDGMENT,
                decision_date=date(2025, 1, idx + 1),
                case_reference=f"CWP {100 + idx}/2025",
                source="indian-kanoon",
                adapter_name="test",
                source_reference=f"ik:punjab:{idx}",
                summary="Test summary",
                document_text="Test judgment body",
            )
        )
    db_session.commit()

    profile = build_court_profile(db_session, company_id=company_id, court_id=punjab.id)
    assert len(profile.judges) >= 40
    assert profile.portfolio_matter_count == 1
    assert profile.authority_document_count == 5
    assert profile.analytics is not None
    assert profile.analytics.sample_size == 5
    assert profile.analytics.sample_size_label == "descriptive"
    assert len(profile.analytics.case_list) == 5

    # Verify resolve_authority_court handles every variant unambiguously!
    cases = [
        ("Punjab-Haryana High Court", punjab.id),
        ("High Court of Punjab and Haryana at Chandigarh", punjab.id),
        ("High Court at Calcutta", calcutta.id),
        ("Kolkata High Court", calcutta.id),
        ("Odisha High Court", orissa.id),
        ("High Court for the State of Telangana", telangana.id),
        ("Supreme Court", sc.id),
        ("Hon'ble Supreme Court of India", sc.id),
    ]
    for raw_name, expected_id in cases:
        doc = AuthorityDocument(
            id=str(uuid4()),
            canonical_key=f"resolve-{uuid4().hex[:8]}",
            title="Test",
            court_name=raw_name,
            forum_level="high_court",
            document_type=AuthorityDocumentType.JUDGMENT,
            source="test",
            adapter_name="test",
            source_reference="test",
        )
        resolved = resolve_authority_court(db_session, doc)
        assert resolved is not None, f"Failed to resolve {raw_name!r}"
        assert resolved.id == expected_id, (
            f"{raw_name!r} resolved to {resolved.id}, expected {expected_id}"
        )

    # Verify judges exist in DB for punjab-hc.
    judge_count = len(
        db_session.scalars(select(Judge).where(Judge.court_id == punjab.id)).all()
    )
    assert judge_count >= 40
