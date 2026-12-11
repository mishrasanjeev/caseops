"""Comprehensive regression tests for Wave 1 Lane 1D — Drafting Suite
(BUG-078, BUG-094 backend parity, BUG-095, BUG-112, BUG-113, BUG-114, BUG-115).
"""
from __future__ import annotations

import uuid
from datetime import date

from fastapi.testclient import TestClient
from sqlalchemy import select

from caseops_api.db.models import (
    AuditEvent,
    Client,
    ClientType,
    DocumentProcessingStatus,
    DraftingDataConfidenceBand,
    DraftingDataExtractionField,
    DraftingDataExtractionStatus,
    MatterAttachment,
    MatterBillingProfile,
    MatterClientAssignment,
    MatterCourtOrder,
    MatterHearing,
)
from caseops_api.db.session import get_session_factory
from caseops_api.schemas.drafting_templates import DraftTemplateType
from caseops_api.services import drafting as drafting_service
from caseops_api.services.court_format_profiles import list_profiles, resolve_profile
from tests.test_auth_company import auth_headers, bootstrap_company
from tests.test_drafting_studio import _create_matter, _seed_authority

ALL_25_HIGH_COURT_KEYS = {
    "allahabad_hc",
    "andhra_pradesh_hc",
    "bombay_hc",
    "calcutta_hc",
    "chhattisgarh_hc",
    "delhi_hc",
    "gauhati_hc",
    "gujarat_hc",
    "himachal_pradesh_hc",
    "jk_ladakh_hc",
    "jharkhand_hc",
    "karnataka_hc",
    "kerala_hc",
    "madhya_pradesh_hc",
    "madras_hc",
    "manipur_hc",
    "meghalaya_hc",
    "orissa_hc",
    "patna_hc",
    "punjab_haryana_hc",
    "rajasthan_hc",
    "sikkim_hc",
    "telangana_hc",
    "tripura_hc",
    "uttarakhand_hc",
}


def _seed_rich_matter_context(
    *,
    company_id: str,
    matter_id: str,
    client_name: str = "Aster Industries",
) -> None:
    """Seed Client, BillingProfile, CourtOrder, Hearing, Attachments & Confirmed Extractions."""
    factory = get_session_factory()
    with factory() as session:
        client_row = Client(
            id=str(uuid.uuid4()),
            company_id=company_id,
            name=client_name,
            client_type=ClientType.CORPORATE,
            primary_contact_name="Rohan Deshmukh",
            primary_contact_email="rohan@asterindustries.in",
            primary_contact_phone="+91-9810011223",
            address_line_1="Plot 42, Okhla Industrial Estate",
            address_line_2="Phase III",
            city="New Delhi",
            state="Delhi",
            postal_code="110020",
            country="India",
        )
        session.add(client_row)
        session.flush()
        session.add(
            MatterClientAssignment(
                matter_id=matter_id,
                client_id=client_row.id,
                role="petitioner",
                is_primary=True,
            )
        )
        session.add(
            MatterBillingProfile(
                company_id=company_id,
                name="Primary Chambers",
                is_default=True,
                firm_legal_name="Lex Chambers LLP",
                firm_address="Chamber 108, Lawyers Chambers, Delhi High Court, New Delhi",
            )
        )
        session.add(
            MatterCourtOrder(
                matter_id=matter_id,
                order_date=date(2026, 4, 15),
                title="Interim Stay Order",
                summary=(
                    "Ad-interim stay granted restraining coercive recovery pending final hearing."
                ),
                source="manual",
                bench_name="Hon'ble Mr. Justice Bench",
            )
        )
        session.add(
            MatterHearing(
                company_id=company_id,
                matter_id=matter_id,
                hearing_on=date(2026, 5, 10),
                forum_name="Delhi High Court",
                judge_name="Hon'ble Mr. Justice Bench",
                purpose="Final arguments on interim relief",
            )
        )
        # Indexed visible attachment (included in context)
        session.add(
            MatterAttachment(
                matter_id=matter_id,
                original_filename="Demand_Notice_Exhibit_A.pdf",
                storage_key=f"test/{uuid.uuid4().hex}.pdf",
                content_type="application/pdf",
                size_bytes=2048,
                sha256_hex=(uuid.uuid4().hex + uuid.uuid4().hex)[:64],
                processing_status=DocumentProcessingStatus.INDEXED,
                extracted_char_count=120,
                extracted_text=(
                    "Demand notice dated 01-03-2026 claiming Rs. 25,00,000 towards unpaid invoices."
                ),
                document_type="notice",
                native_local_processing_only=False,
            )
        )
        # Native-local-only attachment (must NEVER leak to third-party LLM prompt)
        session.add(
            MatterAttachment(
                matter_id=matter_id,
                original_filename="Private_Local_Only.pdf",
                storage_key=f"test/{uuid.uuid4().hex}.pdf",
                content_type="application/pdf",
                size_bytes=512,
                sha256_hex=(uuid.uuid4().hex + uuid.uuid4().hex)[:64],
                processing_status=DocumentProcessingStatus.INDEXED,
                extracted_char_count=60,
                extracted_text="TOP SECRET LOCAL ONLY CONTENT DO NOT SEND TO PROVIDER",
                document_type="evidence",
                native_local_processing_only=True,
            )
        )
        for field_key, label, value in (
            ("fir_number", "FIR number", "FIR 145/2026"),
            ("police_station", "Police station", "PS Connaught Place"),
            ("statute_sections", "Statute sections", "BNS s.318, BNSS s.483"),
        ):
            session.add(
                DraftingDataExtractionField(
                    company_id=company_id,
                    matter_id=matter_id,
                    field_key=field_key,
                    label=label,
                    proposed_value=value,
                    reviewed_value=value,
                    status=DraftingDataExtractionStatus.CONFIRMED,
                    confidence_band=DraftingDataConfidenceBand.HIGH,
                    value_hash=uuid.uuid4().hex,
                )
            )
        session.commit()


# ---------------------------------------------------------------
# BUG-078 & BUG-113: Dynamic prefill across ALL 46 templates + validations.
# ---------------------------------------------------------------


def test_prefill_populates_all_46_templates_dynamically_without_fabricating(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    company_id = str(boot["company"]["id"])
    headers = auth_headers(token)

    matter_resp = client.post(
        "/api/matters/",
        headers=headers,
        json={
            "title": "Aster Industries v. State of Karnataka",
            "matter_code": "PREFILL-46",
            "practice_area": "Commercial",
            "forum_level": "high_court",
            "status": "active",
            "description": "Commercial recovery dispute over unpaid supply invoices.",
            "court_name": "Delhi High Court",
            "case_number": "CS(COMM) 412/2026",
            "judge_name": "Hon'ble Mr. Justice Bench",
            "client_name": "Aster Industries",
            "opposing_party": "State of Karnataka",
            "claim_amount_minor": 250000000,
        },
    )
    assert matter_resp.status_code == 200, matter_resp.text
    matter_id = str(matter_resp.json()["id"])
    _seed_rich_matter_context(company_id=company_id, matter_id=matter_id)

    all_templates = list(DraftTemplateType)
    assert len(all_templates) == 46

    results_by_type: dict[str, dict] = {}
    for tt in all_templates:
        resp = client.get(
            f"/api/drafting/matters/{matter_id}/prefill/{tt.value}",
            headers=headers,
        )
        assert resp.status_code == 200, f"{tt.value}: {resp.text}"
        body = resp.json()
        assert body["matter_id"] == matter_id
        assert body["template_type"] == tt.value
        assert body["populated_count"] >= 1, f"{tt.value} populated zero fields"
        assert body["populated_count"] == len(body["values"])
        results_by_type[tt.value] = body["values"]

    # Affidavit: BUG-113 specific checks — prefill real facts, NEVER fabricate age/occupation.
    affidavit = results_by_type["affidavit"]
    assert affidavit["deponent_name"] == "Rohan Deshmukh"
    assert "Okhla Industrial Estate" in affidavit["deponent_address"]
    assert affidavit["sworn_place"] == "New Delhi"
    assert affidavit["sworn_date"]  # tenant calendar day ISO
    assert "deponent_age" not in affidavit
    assert "deponent_occupation" not in affidavit

    # Defensive role orientation checks.
    ws = results_by_type["written_statement"]
    assert ws["defendant_name"] == "Aster Industries"
    assert ws["plaintiff_name"] == "State of Karnataka"
    assert ws["suit_number"] == "CS(COMM) 412/2026"

    bail = results_by_type["bail"]
    assert bail["accused_name"] == "Aster Industries"
    assert bail["fir_number"] == "FIR 145/2026"
    assert bail["police_station"] == "PS Connaught Place"

    cb = results_by_type["cheque_bounce_notice"]
    assert cb["drawee_name"] == "Aster Industries"
    assert cb["drawer_name"] == "State of Karnataka"
    assert cb["cheque_amount_inr"] == 2500000.0

    # Vakalatnama pulls counsel + firm address without fabricating bar enrollment number.
    vak = results_by_type["vakalatnama"]
    assert vak["client_name"] == "Aster Industries"
    assert "Okhla Industrial Estate" in vak["client_address"]
    assert vak["counsel_name"]
    assert "Chamber 108" in vak["counsel_address"]
    assert "counsel_enrollment_number" not in vak

    # Conveyancing deed must NEVER silently prefill instrument_type.
    deed = results_by_type["conveyancing_deed"]
    assert "instrument_type" not in deed
    assert "Aster Industries" in deed["parties"]


def test_prefill_tenant_isolation_and_unknown_template(client: TestClient) -> None:
    boot_a = bootstrap_company(client)
    token_a = str(boot_a["access_token"])
    matter_id = _create_matter(client, token_a, "PREFILL-ISO-A")

    # Unknown template -> 404.
    bad_tpl = client.get(
        f"/api/drafting/matters/{matter_id}/prefill/not_a_real_template",
        headers=auth_headers(token_a),
    )
    assert bad_tpl.status_code == 404

    # Other tenant -> 404.
    boot_b = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": "Other Tenant LLP",
            "company_slug": f"other-{uuid.uuid4().hex[:8]}",
            "company_type": "law_firm",
            "owner_full_name": "Other Owner",
            "owner_email": f"other-{uuid.uuid4().hex[:6]}@other.in",
            "owner_password": "FoundersPass123!",
        },
    )
    assert boot_b.status_code == 200, boot_b.text
    token_b = str(boot_b.json()["access_token"])
    cross = client.get(
        f"/api/drafting/matters/{matter_id}/prefill/affidavit",
        headers=auth_headers(token_b),
    )
    assert cross.status_code == 404


def test_semantic_validation_rejects_invalid_and_accepts_valid_draft_facts(
    client: TestClient,
) -> None:
    token = str(bootstrap_company(client)["access_token"])
    headers = auth_headers(token)
    matter_id = _create_matter(client, token, "VAL-113")

    invalid_cases = [
        {"deponent_name": "123456"},
        {"deponent_name": "@@@###"},
        {"deponent_age": "abc"},
        {"deponent_age": -5},
        {"deponent_age": 0},
        {"deponent_age": 150},
        {"deponent_occupation": "987654"},
        {"deponent_address": "@@@###"},
        {"sworn_place": "12345"},
        {"sworn_date": "2026-02-30"},
        {"sworn_date": "2099-01-01"},
        {"statement_paragraphs": "@@@###"},
    ]
    for bad_facts in invalid_cases:
        resp = client.post(
            f"/api/matters/{matter_id}/drafts",
            headers=headers,
            json={
                "title": "Affidavit — Validation Test",
                "draft_type": "other",
                "template_type": "affidavit",
                "facts": bad_facts,
            },
        )
        assert resp.status_code == 422, f"Expected 422 for {bad_facts}, got {resp.status_code}"

    # Valid realistic Indian legal facts MUST pass!
    valid_resp = client.post(
        f"/api/matters/{matter_id}/drafts",
        headers=headers,
        json={
            "title": "Affidavit — A.K. Sharma",
            "draft_type": "other",
            "template_type": "affidavit",
            "facts": {
                "deponent_name": "A.K. D'Souza (M/s. Aster Infra Pvt. Ltd.)",
                "deponent_age": 42,
                "deponent_occupation": "Authorized Signatory & Director",
                "deponent_address": "Flat 4B, 12-A Connaught Place, New Delhi 110001",
                "statement_paragraphs": (
                    "1. I am the authorized signatory of the Petitioner company.\n"
                    "2. The annexures filed herewith are true copies of the originals."
                ),
                "sworn_place": "New Delhi",
                "sworn_date": "2026-05-01",
            },
        },
    )
    assert valid_resp.status_code == 200, valid_resp.text


# ---------------------------------------------------------------
# BUG-095: Pre-filing checklist persistence, audit & authorization.
# ---------------------------------------------------------------


def test_filing_checklist_save_and_reload_persists_ticks_and_audits(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    headers = auth_headers(token)
    matter_id = _create_matter(client, token, "CHK-095")

    create = client.post(
        f"/api/matters/{matter_id}/drafts",
        headers=headers,
        json={"title": "Bail Checklist Draft", "draft_type": "brief", "template_type": "bail"},
    )
    assert create.status_code == 200, create.text
    draft_id = str(create.json()["id"])

    initial = client.get(
        f"/api/drafting/matters/{matter_id}/drafts/{draft_id}/filing-checklist",
        headers=headers,
    )
    assert initial.status_code == 200, initial.text
    initial_body = initial.json()
    by_id = {it["id"]: it for it in initial_body["items"]}
    assert by_id["memorandum"]["checked"] is False
    assert by_id["court_fee"]["checked"] is False

    # Save ticked selections.
    saved = client.put(
        f"/api/drafting/matters/{matter_id}/drafts/{draft_id}/filing-checklist",
        headers=headers,
        json={"items": {"memorandum": True, "court_fee": True}},
    )
    assert saved.status_code == 200, saved.text
    saved_body = saved.json()
    saved_by_id = {it["id"]: it for it in saved_body["items"]}
    assert saved_by_id["memorandum"]["checked"] is True
    assert saved_by_id["court_fee"]["checked"] is True
    assert saved_body["checked_items"]["memorandum"] is True

    # Reload via GET — persisted state survives refresh!
    reloaded = client.get(
        f"/api/drafting/matters/{matter_id}/drafts/{draft_id}/filing-checklist",
        headers=headers,
    )
    assert reloaded.status_code == 200
    reloaded_by_id = {it["id"]: it for it in reloaded.json()["items"]}
    assert reloaded_by_id["memorandum"]["checked"] is True
    assert reloaded_by_id["court_fee"]["checked"] is True

    # Update selections again (uncheck court_fee, check index).
    updated = client.put(
        f"/api/drafting/matters/{matter_id}/drafts/{draft_id}/filing-checklist",
        headers=headers,
        json={"items": {"court_fee": False, "index": True}},
    )
    assert updated.status_code == 200
    updated_by_id = {it["id"]: it for it in updated.json()["items"]}
    assert updated_by_id["memorandum"]["checked"] is True
    assert updated_by_id["court_fee"]["checked"] is False
    assert updated_by_id["index"]["checked"] is True

    # Invalid checklist item id -> 422.
    bad_item = client.put(
        f"/api/drafting/matters/{matter_id}/drafts/{draft_id}/filing-checklist",
        headers=headers,
        json={"items": {"nonexistent_item": True}},
    )
    assert bad_item.status_code == 422

    # Audit event recorded.
    with get_session_factory()() as session:
        audit_rows = list(
            session.scalars(
                select(AuditEvent).where(
                    AuditEvent.target_id == draft_id,
                    AuditEvent.action == "draft.filing_checklist_saved",
                )
            ).all()
        )
        assert len(audit_rows) >= 2


def test_filing_checklist_save_forbids_viewer_role(client: TestClient) -> None:
    boot = bootstrap_company(client)
    owner_token = str(boot["access_token"])
    company_slug = str(boot["company"]["slug"])
    matter_id = _create_matter(client, owner_token, "CHK-RBAC")

    draft_id = str(
        client.post(
            f"/api/matters/{matter_id}/drafts",
            headers=auth_headers(owner_token),
            json={"title": "RBAC Draft", "draft_type": "brief", "template_type": "bail"},
        ).json()["id"]
    )

    viewer_email = f"viewer-{uuid.uuid4().hex[:6]}@rbac.in"
    invite = client.post(
        "/api/companies/current/users",
        headers=auth_headers(owner_token),
        json={
            "full_name": "Read Only Viewer",
            "email": viewer_email,
            "password": "ViewerPass123!",
            "role": "viewer",
        },
    )
    assert invite.status_code == 200, invite.text
    login = client.post(
        "/api/auth/login",
        json={"email": viewer_email, "password": "ViewerPass123!", "company_slug": company_slug},
    )
    assert login.status_code == 200, login.text
    viewer_token = str(login.json()["access_token"])

    forbidden = client.put(
        f"/api/drafting/matters/{matter_id}/drafts/{draft_id}/filing-checklist",
        headers=auth_headers(viewer_token),
        json={"items": {"memorandum": True}},
    )
    assert forbidden.status_code == 403


# ---------------------------------------------------------------
# BUG-112: Context-aware generation, retrieval packs & missing facts.
# ---------------------------------------------------------------


def test_context_aware_prompt_injects_verified_facts_and_excludes_local_only_docs(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    company_id = str(boot["company"]["id"])
    headers = auth_headers(token)
    matter_id = _create_matter(client, token, "CTX-112")
    _seed_rich_matter_context(company_id=company_id, matter_id=matter_id)
    _seed_authority(neutral_citation="2024 SCC OnLine SC 9112")

    create = client.post(
        f"/api/matters/{matter_id}/drafts",
        headers=headers,
        json={
            "title": "Civil Suit — Aster Industries",
            "draft_type": "brief",
            "template_type": "civil_suit",
            "facts": {"plaintiff_name": "Aster Industries", "defendant_name": "State of Karnataka"},
        },
    )
    assert create.status_code == 200, create.text
    draft_id = str(create.json()["id"])

    # Verify prompt construction carries Client, Advocate/Firm, Orders, Hearings,
    # Indexed Docs, Court Profile directives, and excludes local-only documents!
    from caseops_api.db.models import Company, CompanyMembership, Draft, Matter, User
    from caseops_api.services.session_context import SessionContext

    with get_session_factory()() as session:
        matter = session.get(Matter, matter_id)
        draft = session.get(Draft, draft_id)
        company = session.get(Company, company_id)
        membership = session.scalar(
            select(CompanyMembership).where(CompanyMembership.company_id == company_id).limit(1)
        )
        assert matter and draft and company and membership
        user = session.get(User, membership.user_id)
        assert user
        ctx = SessionContext(company=company, user=user, membership=membership)
        matter_ctx = drafting_service._collect_matter_generation_context(
            session, context=ctx, matter=matter
        )
        missing = drafting_service._compute_missing_facts(
            matter, draft, matter_context=matter_ctx
        )
        messages = drafting_service._build_messages(
            matter,
            draft,
            [],
            focus_note="Seek decree for Rs. 25,00,000.",
            matter_context=matter_ctx,
            court_profile=resolve_profile(explicit_key="delhi_hc"),
            missing_facts=missing,
        )
        system_text = messages[0].content
        user_text = messages[1].content

        assert "NEVER emit generic unresolved placeholders" in system_text
        assert "Okhla Industrial Estate" in user_text
        assert "Lex Chambers LLP" in user_text
        assert "Interim Stay Order" in user_text
        assert "Final arguments on interim relief" in user_text
        assert "Demand_Notice_Exhibit_A.pdf" in user_text
        assert "TOP SECRET LOCAL ONLY CONTENT" not in user_text
        assert "IN THE HIGH COURT OF DELHI AT NEW DELHI" in user_text
        assert len(missing) >= 1  # e.g. cause_of_action_date / suit_valuation_inr etc.

    # Verify expanded retrieval packs cover non-bail templates.
    with get_session_factory()() as session:
        matter = session.get(Matter, matter_id)
        assert matter is not None
        for tpl_type, expected_token in (
            ("civil_suit", "Order VII"),
            ("affidavit", "Order XIX"),
            ("writ_petition", "Article 226"),
            ("appeal_memorandum", "Section 96"),
            ("consumer_complaint", "Consumer Protection Act"),
            ("arbitration_section_9", "Arbitration and Conciliation Act"),
            ("divorce_petition", "Hindu Marriage Act"),
            ("cheque_bounce_notice", "Section 138"),
            ("government_suit_notice", "Section 80 CPC"),
        ):
            queries = drafting_service._retrieval_queries(matter, None, template_type=tpl_type)
            assert any(expected_token in q for q in queries), f"{tpl_type} missing {expected_token}"

    # Verify missing_facts surfaces on draft generation & court-profile state endpoint.
    gen = client.post(
        f"/api/drafting/matters/{matter_id}/drafts/{draft_id}/generate",
        headers=headers,
        json={"court_profile": "delhi_hc"},
    )
    assert gen.status_code == 200, gen.text
    assert len(gen.json()["missing_facts"]) >= 1

    state = client.get(
        f"/api/drafting/matters/{matter_id}/drafts/{draft_id}/court-profile",
        headers=headers,
    )
    assert state.status_code == 200, state.text
    assert state.json()["court_profile_key"] == "delhi_hc"
    assert state.json()["generated_court_profile_key"] == "delhi_hc"
    assert state.json()["needs_profile_regeneration"] is False
    assert len(state.json()["missing_facts"]) >= 1


# ---------------------------------------------------------------
# BUG-114: Court Profile persistence & regeneration on profile change.
# ---------------------------------------------------------------


def test_court_profile_change_regenerates_body_and_preserves_facts(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    headers = auth_headers(token)
    matter_id = _create_matter(client, token, "PROF-114")
    _seed_authority(neutral_citation="2024 SCC OnLine SC 9114")

    create = client.post(
        f"/api/matters/{matter_id}/drafts",
        headers=headers,
        json={
            "title": "Writ Petition — Aster Industries",
            "draft_type": "brief",
            "template_type": "writ_petition",
            "facts": {
                "petitioner_name": "Aster Industries",
                "respondent_name": "State of Karnataka",
                "impugned_action": "Arbitrary cancellation of industrial allotment order.",
            },
        },
    )
    assert create.status_code == 200, create.text
    draft_id = str(create.json()["id"])

    # Generate initial version under Delhi HC.
    v1_resp = client.post(
        f"/api/drafting/matters/{matter_id}/drafts/{draft_id}/generate",
        headers=headers,
        json={"court_profile": "delhi_hc"},
    )
    assert v1_resp.status_code == 200, v1_resp.text
    v1_data = v1_resp.json()
    assert v1_data["court_profile_key"] == "delhi_hc"
    assert v1_data["generated_court_profile_key"] == "delhi_hc"
    assert v1_data["needs_profile_regeneration"] is False
    v1_body = v1_data["versions"][-1]["body"]
    assert "IN THE HIGH COURT OF DELHI AT NEW DELHI" in v1_body
    assert "ASTER INDUSTRIES" in v1_body
    assert "Arbitrary cancellation of industrial allotment order." in v1_body

    # Change Court Profile to Bombay HC with regenerate=True -> creates revision 2!
    v2_resp = client.patch(
        f"/api/drafting/matters/{matter_id}/drafts/{draft_id}/court-profile",
        headers=headers,
        json={"court_profile": "bombay_hc", "regenerate": True},
    )
    assert v2_resp.status_code == 200, v2_resp.text
    v2_data = v2_resp.json()
    assert len(v2_data["versions"]) == 2
    assert v2_data["court_profile_key"] == "bombay_hc"
    assert v2_data["generated_court_profile_key"] == "bombay_hc"
    assert v2_data["needs_profile_regeneration"] is False
    v2_body = v2_data["versions"][-1]["body"]
    assert "IN THE HIGH COURT OF JUDICATURE AT BOMBAY" in v2_body
    assert "IN THE HIGH COURT OF DELHI AT NEW DELHI" not in v2_body
    # Facts & parties preserved!
    assert "ASTER INDUSTRIES" in v2_body
    assert "Arbitrary cancellation of industrial allotment order." in v2_body

    # Change profile WITHOUT regenerating -> flags needs_profile_regeneration=True!
    pending = client.patch(
        f"/api/drafting/matters/{matter_id}/drafts/{draft_id}/court-profile",
        headers=headers,
        json={"court_profile": "kerala_hc", "regenerate": False},
    )
    assert pending.status_code == 200, pending.text
    assert pending.json()["court_profile_key"] == "kerala_hc"
    assert pending.json()["generated_court_profile_key"] == "bombay_hc"
    assert pending.json()["needs_profile_regeneration"] is True

    # Regenerate now applies Kerala HC!
    v3_resp = client.post(
        f"/api/drafting/matters/{matter_id}/drafts/{draft_id}/generate",
        headers=headers,
        json={"court_profile": "kerala_hc"},
    )
    assert v3_resp.status_code == 200, v3_resp.text
    v3_body = v3_resp.json()["versions"][-1]["body"]
    assert "IN THE HIGH COURT OF KERALA AT ERNAKULAM" in v3_body
    assert v3_resp.json()["needs_profile_regeneration"] is False

    # Unknown profile returns 422.
    invalid = client.patch(
        f"/api/drafting/matters/{matter_id}/drafts/{draft_id}/court-profile",
        headers=headers,
        json={"court_profile": "pluto_court", "regenerate": False},
    )
    assert invalid.status_code == 422


# ---------------------------------------------------------------
# BUG-115: Complete Indian High Court profiles + category filtering.
# ---------------------------------------------------------------


def test_all_25_indian_high_courts_and_category_filtering(client: TestClient) -> None:
    token = str(bootstrap_company(client)["access_token"])
    headers = auth_headers(token)

    # Category = high_court -> ONLY High Court profiles, containing ALL 25 Indian High Courts!
    hc_resp = client.get(
        "/api/drafting/court-profiles?category=high_court",
        headers=headers,
    )
    assert hc_resp.status_code == 200, hc_resp.text
    hc_profiles = hc_resp.json()["profiles"]
    hc_keys = {p["key"] for p in hc_profiles}
    assert all(p["category"] == "high_court" for p in hc_profiles)
    assert ALL_25_HIGH_COURT_KEYS.issubset(hc_keys)
    assert "supreme_court" not in hc_keys
    assert "district_court" not in hc_keys
    assert "nclt" not in hc_keys
    assert "generic" not in hc_keys

    # Every one of the 25 High Courts resolves cleanly with its own court header!
    for key in ALL_25_HIGH_COURT_KEYS:
        prof = resolve_profile(explicit_key=key)
        assert prof.category == "high_court"
        assert prof.court_header_text and "HIGH COURT" in prof.court_header_text

    # Category = supreme_court -> ONLY Supreme Court profile(s) preserved!
    sc_resp = client.get(
        "/api/drafting/court-profiles?category=supreme_court",
        headers=headers,
    )
    assert sc_resp.status_code == 200, sc_resp.text
    sc_profiles = sc_resp.json()["profiles"]
    assert [p["key"] for p in sc_profiles] == ["supreme_court"]
    assert all(p["category"] == "supreme_court" for p in sc_profiles)

    # Unknown category -> 422.
    bad_cat = client.get(
        "/api/drafting/court-profiles?category=invalid_court_category",
        headers=headers,
    )
    assert bad_cat.status_code == 422

    # Service-level list_profiles(include_all_high_courts=True) exposes all 25 + other categories.
    all_keys = {p.key for p in list_profiles(include_all_high_courts=True)}
    assert ALL_25_HIGH_COURT_KEYS.issubset(all_keys)
    assert {"supreme_court", "district_court", "nclt", "nclat", "drt", "generic"}.issubset(all_keys)

    # Checklist copy count works for newly added High Courts (e.g. Kerala HC -> 3 copies).
    matter_id = _create_matter(client, token, "HC-COPY-115")
    draft_id = str(
        client.post(
            f"/api/matters/{matter_id}/drafts",
            headers=headers,
            json={"title": "Kerala Writ", "draft_type": "brief", "template_type": "writ_petition"},
        ).json()["id"]
    )
    chk = client.get(
        f"/api/drafting/matters/{matter_id}/drafts/{draft_id}/filing-checklist?court_profile=kerala_hc",
        headers=headers,
    )
    assert chk.status_code == 200, chk.text
    assert chk.json()["court_profile_key"] == "kerala_hc"
    assert chk.json()["copies_required"] == 3
