"""Comprehensive regression tests for BUG-001 (Court Profile Dropdown Filtering)
and BUG-004 (Dynamic Intelligent Auto-Population + Universal Field-Wise Validation
Across All 46 Drafting Templates).
"""
from __future__ import annotations

import uuid
from datetime import date
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

from caseops_api.db.models import (
    Client,
    ClientType,
    Company,
    DocumentProcessingStatus,
    Matter,
    MatterAttachment,
    MatterBillingProfile,
    MatterClientAssignment,
    MatterCourtOrder,
    MatterHearing,
    MatterStatuteReference,
    Statute,
    StatuteSection,
)
from caseops_api.db.session import get_session_factory
from caseops_api.schemas.drafting_templates import (
    DraftTemplateType,
    get_template_facts_model,
    get_template_schema,
)
from caseops_api.services.court_format_profiles import list_profiles, resolve_profile
from caseops_api.services.drafting_prefill import (
    classify_field_semantic_role,
    validate_draft_facts_semantics,
)
from caseops_api.services.llm import LLMCompletion
from tests.test_auth_company import auth_headers, bootstrap_company
from tests.test_bugs6_drafting import ALL_25_HIGH_COURT_KEYS
from tests.test_drafting_studio import _create_matter

# ---------------------------------------------------------------------------
# BUG-001: Fuzzy High Court abbreviations & strict category filtering.
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("court_name", "expected_key"),
    [
        ("Punjab-Haryana High Court", "punjab_haryana_hc"),
        ("P&H HC", "punjab_haryana_hc"),
        ("P&H High Court", "punjab_haryana_hc"),
        ("Delhi HC", "delhi_hc"),
        ("Bombay HC", "bombay_hc"),
        ("Madras HC", "madras_hc"),
        ("Calcutta HC", "calcutta_hc"),
        ("Kolkata High Court", "calcutta_hc"),
        ("Karnataka HC", "karnataka_hc"),
        ("Allahabad HC", "allahabad_hc"),
        ("Kerala HC", "kerala_hc"),
        ("Gujarat HC", "gujarat_hc"),
        ("Rajasthan HC", "rajasthan_hc"),
        ("Patna HC", "patna_hc"),
        ("Telangana HC", "telangana_hc"),
        ("Andhra Pradesh HC", "andhra_pradesh_hc"),
        ("Madhya Pradesh HC", "madhya_pradesh_hc"),
        ("MP HC", "madhya_pradesh_hc"),
        ("Orissa HC", "orissa_hc"),
        ("Odisha HC", "orissa_hc"),
        ("High Court of Odisha", "orissa_hc"),
        ("Supreme Court of India", "supreme_court"),
    ],
)
def test_bug001_court_name_fuzzy_patterns_resolve_expected_profile(
    court_name: str,
    expected_key: str,
) -> None:
    profile = resolve_profile(court_name=court_name)
    assert profile.key == expected_key


def test_bug001_high_court_and_supreme_court_categories_stay_isolated() -> None:
    hc_profiles = list_profiles(category="high_court")
    hc_keys = {p.key for p in hc_profiles}
    assert len(hc_profiles) == 26  # generic high_court + 25 Indian High Courts
    assert "high_court" in hc_keys
    assert ALL_25_HIGH_COURT_KEYS.issubset(hc_keys)
    assert all(p.category == "high_court" for p in hc_profiles)
    assert "supreme_court" not in hc_keys
    assert "district_court" not in hc_keys
    assert "nclt" not in hc_keys

    sc_profiles = list_profiles(category="supreme_court")
    assert [p.key for p in sc_profiles] == ["supreme_court"]
    assert all(p.category == "supreme_court" for p in sc_profiles)


# ---------------------------------------------------------------------------
# BUG-004: Dynamic intelligent auto-population across all 46 templates.
# ---------------------------------------------------------------------------


def _seed_full_prefill_matter(
    client: TestClient,
    *,
    forum_level: str = "high_court",
    court_name: str = "Delhi High Court",
    practice_area: str = "Commercial",
    with_billing_address: bool = True,
    with_forum_city: bool = True,
    with_client_city: bool = True,
) -> tuple[str, str, dict[str, str]]:
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    company_id = str(boot["company"]["id"])
    headers = auth_headers(token)

    matter_payload: dict[str, object] = {
        "title": "Apex Infrastructure v. National Highways Authority",
        "matter_code": f"RAM-{uuid.uuid4().hex[:6]}",
        "practice_area": practice_area,
        "forum_level": forum_level,
        "status": "active",
        "description": "Breach of highway EPC contract and wrongful bank guarantee invocation.",
        "court_name": court_name,
        "case_number": "OMP(I)(COMM) 412/2026",
        "judge_name": "Hon'ble Mr. Justice Khanna",
        "client_name": "Apex Infrastructure Pvt. Ltd.",
        "opposing_party": "National Highways Authority of India",
        "opposing_counsel": "Adv. R.K. Malhotra",
        "claim_amount_minor": 450000000,
    }
    if with_forum_city:
        matter_payload["forum_city"] = "New Delhi"
    resp = client.post("/api/matters/", headers=headers, json=matter_payload)
    assert resp.status_code == 200, resp.text
    matter_id = str(resp.json()["id"])

    with get_session_factory()() as session:
        company = session.get(Company, company_id)
        assert company is not None
        company.headquarters = "Suite 900, Barakhamba Road, New Delhi 110001"

        matter = session.get(Matter, matter_id)
        assert matter is not None
        matter.matter_type = "Arbitration Petition"
        matter.court_forum_number = "Court Room No. 14"
        matter.filing_date = date(2026, 2, 10)
        matter.next_hearing_on = date(2026, 6, 18)

        # Two visible assigned clients -> co-party block composition.
        primary_client = Client(
            id=str(uuid.uuid4()),
            company_id=company_id,
            name="Apex Infrastructure Pvt. Ltd.",
            client_type=ClientType.CORPORATE,
            primary_contact_name="Meera Krishnan",
            primary_contact_email="meera@apexinfra.in",
            primary_contact_phone="+91-9811122334",
            address_line_1="Plot 18, Sector 44",
            city="Gurugram" if with_client_city else None,
            state="Haryana" if with_client_city else None,
            postal_code="122003" if with_client_city else None,
            country="India",
        )
        co_client = Client(
            id=str(uuid.uuid4()),
            company_id=company_id,
            name="Apex Joint Venture Holdings",
            client_type=ClientType.CORPORATE,
            primary_contact_name="Sandeep Rao",
            primary_contact_email="sandeep@apexjv.in",
            address_line_1="Plot 19, Sector 44",
            city="Gurugram" if with_client_city else None,
            country="India",
        )
        session.add_all([primary_client, co_client])
        session.flush()
        session.add_all(
            [
                MatterClientAssignment(
                    matter_id=matter_id,
                    client_id=primary_client.id,
                    role="petitioner",
                    is_primary=True,
                ),
                MatterClientAssignment(
                    matter_id=matter_id,
                    client_id=co_client.id,
                    role="co-petitioner",
                    is_primary=False,
                ),
            ]
        )

        session.add(
            MatterBillingProfile(
                company_id=company_id,
                name="Default Billing",
                is_default=True,
                firm_legal_name="Veritas Legal LLP",
                firm_address=(
                    "Chamber 402, Delhi High Court, New Delhi"
                    if with_billing_address
                    else None
                ),
                default_place_of_supply="07-Delhi",
            )
        )

        # Seed multiple orders & hearings (more than 1) to verify enriched chronology/particulars.
        for idx in range(1, 5):
            session.add(
                MatterCourtOrder(
                    matter_id=matter_id,
                    order_date=date(2026, 3, idx * 5),
                    title=f"Order No. {idx}",
                    summary=f"Directions issued on interim stay stage {idx}.",
                    source="manual",
                )
            )
            session.add(
                MatterHearing(
                    company_id=company_id,
                    matter_id=matter_id,
                    hearing_on=date(2026, 4, idx * 5),
                    forum_name=court_name,
                    purpose=f"Arguments round {idx}",
                    outcome_note=f"Adjourned after stage {idx}",
                )
            )

        # Seed attached statutes for governing_law & fallback section fields.
        statute = Statute(
            id=str(uuid.uuid4()),
            short_name="ACA",
            long_name="Arbitration and Conciliation Act",
            enacted_year=1996,
            jurisdiction="India",
        )
        session.add(statute)
        session.flush()
        sec = StatuteSection(
            id=str(uuid.uuid4()),
            statute_id=statute.id,
            section_number="9",
            section_label="Interim measures by Court",
        )
        session.add(sec)
        session.flush()
        session.add(
            MatterStatuteReference(
                matter_id=matter_id,
                section_id=sec.id,
                relevance="Primary statutory remedy",
            )
        )

        # Seed notice attachment with structured notice metadata.
        session.add(
            MatterAttachment(
                matter_id=matter_id,
                original_filename="BG_Invocation_Notice.pdf",
                storage_key=f"test/{uuid.uuid4().hex}.pdf",
                content_type="application/pdf",
                size_bytes=1024,
                sha256_hex=(uuid.uuid4().hex + uuid.uuid4().hex)[:64],
                processing_status=DocumentProcessingStatus.INDEXED,
                document_type="notice",
                notice_subject="Demand Notice for Invocation of Performance Bank Guarantee",
                notice_summary="Demanded Rs. 4.5 Crore alleging delayed highway milestones.",
                notice_authority="Project Director, NHAI",
                notice_sent_on=date(2026, 2, 1),
                notice_received_on=date(2026, 2, 4),
                notice_reply_due_on=date(2026, 2, 19),
                notice_mode="Registered Post AD & Email",
            )
        )
        session.commit()

    return company_id, matter_id, headers


def test_bug004_prefill_hijacks_fixed_and_rich_sources_across_all_46_templates(
    client: TestClient,
) -> None:
    _company_id, matter_id, headers = _seed_full_prefill_matter(client)

    results_by_type: dict[str, dict] = {}
    sources_by_type: dict[str, dict[str, str]] = {}
    for tt in DraftTemplateType:
        resp = client.get(
            f"/api/drafting/matters/{matter_id}/prefill/{tt.value}",
            headers=headers,
        )
        assert resp.status_code == 200, f"{tt.value}: {resp.text}"
        body = resp.json()
        assert body["populated_count"] >= 1, f"{tt.value} populated 0 fields"
        values = body["values"]
        # Every auto-populated field value across all 46 templates must pass validation!
        val_errors = validate_draft_facts_semantics(tt.value, values, today=date(2026, 12, 14))
        assert val_errors == [], f"{tt.value} prefill failed validation: {val_errors}"
        results_by_type[tt.value] = values
        sources_by_type[tt.value] = body["sources"]

    # Hijack #1: case number fields are NEVER hijacked by court name!
    slp = results_by_type["special_leave_petition"]
    assert slp["high_court_case_number"] == "OMP(I)(COMM) 412/2026"
    assert slp["high_court_name"] == "Delhi High Court"
    assert slp["slp_kind"] == "civil"  # Commercial -> civil

    tp = results_by_type["transfer_petition"]
    assert tp["case_number_in_transferor_court"] == "OMP(I)(COMM) 412/2026"
    # Hijack #3: transferor_court_name populates for High Court matters too!
    assert tp["transferor_court_name"] == "Delhi High Court"
    assert "transferee_court_proposed" not in tp

    # Hijack #2: underlying_cause_of_action populates from matter.description (NOT order summary)!
    arb = results_by_type["arbitration_section_9"]
    assert "Breach of highway EPC contract" in arb["underlying_cause_of_action"]
    assert "Directions issued on interim stay" not in arb["underlying_cause_of_action"]

    # criminal_complaint.narrative uses matter.description; compromise maps Commercial -> civil.
    assert "Breach of highway EPC contract" in results_by_type["criminal_complaint"]["narrative"]
    assert results_by_type["compromise_petition"]["matter_type"] == "civil"

    # Attached MatterStatuteReference populates governing_law across all 16 templates that define
    # it and falls back for statute section fields when confirmed extractions are absent.
    governing_law_templates = [
        tt.value
        for tt in DraftTemplateType
        if any(f.name == "governing_law" for f in get_template_schema(tt).fields)
    ]
    assert len(governing_law_templates) == 16
    for tt_name in governing_law_templates:
        gov_law = results_by_type[tt_name]["governing_law"]
        assert "Arbitration and Conciliation Act, 1996, Section 9" in gov_law
        assert sources_by_type[tt_name]["governing_law"] == "matter.statute_references"

    assert "ACA s.9" in results_by_type["bail"]["sections_charged"]
    assert sources_by_type["bail"]["sections_charged"] == "matter.statute_references"

    # Notice metadata populates legal_notice_reply, government_suit_notice, property_dispute_notice.
    lnr = results_by_type["legal_notice_reply"]
    assert lnr["subject"] == "Demand Notice for Invocation of Performance Bank Guarantee"
    assert "Project Director, NHAI" in lnr["reference_document"]
    assert "Registered Post AD & Email" in lnr["service_details"]
    assert "2026" in lnr["deadline_terms"]

    gsn = results_by_type["government_suit_notice"]
    assert gsn["subject"] == "Demand Notice for Invocation of Performance Bank Guarantee"
    assert "Project Director, NHAI" in gsn["reference_document"]
    assert "Registered Post AD & Email" in gsn["service_details"]
    assert "2026" in gsn["deadline_terms"]

    pdn = results_by_type["property_dispute_notice"]
    assert "Registered Post AD & Email" in pdn["notice_requirements"]

    # Multi-client co-party block & template-aware party labels.
    deed_parties = results_by_type["conveyancing_deed"]["parties"]
    assert "First Party 1: Apex Infrastructure Pvt. Ltd." in deed_parties
    assert "First Party 2: Apex Joint Venture Holdings" in deed_parties
    assert "Second Party: National Highways Authority of India" in deed_parties

    exec_parties = results_by_type["execution_application"]["parties"]
    assert "Decree-Holder 1: Apex Infrastructure Pvt. Ltd." in exec_parties
    assert "Judgment-Debtor: National Highways Authority of India" in exec_parties

    mcd_parties = results_by_type["mutual_consent_divorce"]["parties"]
    assert "First Petitioner 1: Apex Infrastructure Pvt. Ltd." in mcd_parties
    assert "Second Petitioner: National Highways Authority of India" in mcd_parties

    cb_parties = results_by_type["cheque_bounce_complaint"]["parties"]
    assert "Complainant 1: Apex Infrastructure Pvt. Ltd." in cb_parties
    assert "Accused: National Highways Authority of India" in cb_parties

    # Enriched case_particulars & chronology include matter_type, bench room & orders/hearings.
    exec_particulars = results_by_type["execution_application"]["case_particulars"]
    assert "Arbitration Petition" in exec_particulars
    assert "Court Room No. 14" in exec_particulars
    assert "Next Hearing Date:" in exec_particulars

    chron = results_by_type["synopsis_list_of_dates"]["chronology"]
    assert "Order No. 1" in chron and "Order No. 4" in chron
    assert "Arguments round 1" in chron and "Arguments round 4" in chron
    assert "Next hearing scheduled" in chron


def test_bug004_prefill_company_hq_place_of_supply_and_tribunal_transferor_fallbacks(
    client: TestClient,
) -> None:
    _company_id, matter_id, headers = _seed_full_prefill_matter(
        client,
        forum_level="tribunal",
        court_name="NCLT Mumbai Bench",
        practice_area="Criminal",
        with_billing_address=False,
        with_forum_city=False,
        with_client_city=False,
    )

    vak = client.get(
        f"/api/drafting/matters/{matter_id}/prefill/vakalatnama",
        headers=headers,
    )
    assert vak.status_code == 200, vak.text
    assert vak.json()["values"]["counsel_address"] == "Suite 900, Barakhamba Road, New Delhi 110001"
    assert vak.json()["sources"]["counsel_address"] == "company.headquarters"

    aff = client.get(
        f"/api/drafting/matters/{matter_id}/prefill/affidavit",
        headers=headers,
    )
    assert aff.status_code == 200, aff.text
    assert aff.json()["values"]["sworn_place"] == "Delhi"
    assert aff.json()["sources"]["sworn_place"] == "billing_profile.default_place_of_supply"

    deed = client.get(
        f"/api/drafting/matters/{matter_id}/prefill/conveyancing_deed",
        headers=headers,
    )
    assert deed.status_code == 200, deed.text
    assert deed.json()["values"]["execution_place"] == "Delhi"

    tp = client.get(
        f"/api/drafting/matters/{matter_id}/prefill/transfer_petition",
        headers=headers,
    )
    assert tp.status_code == 200, tp.text
    assert tp.json()["values"]["transferor_court_name"] == "NCLT Mumbai Bench"

    slp = client.get(
        f"/api/drafting/matters/{matter_id}/prefill/special_leave_petition",
        headers=headers,
    )
    assert slp.status_code == 200, slp.text
    assert slp.json()["values"]["slp_kind"] == "criminal"


# ---------------------------------------------------------------------------
# BUG-004: Universal field-wise validation matrix across ALL 46 templates.
# ---------------------------------------------------------------------------


def _invalid_sample_for_field(
    template_type: DraftTemplateType,
    field_name: str,
    role: str,
) -> object:
    if role == "boolean":
        return "not-a-boolean"
    if role == "enum":
        return "UNSUPPORTED_ENUM_OPTION_SECRET"
    if role == "age":
        return 150
    if role == "number":
        jschema = get_template_facts_model(template_type).model_json_schema()
        prop = jschema.get("properties", {}).get(field_name, {})
        if "anyOf" in prop:
            for branch in prop["anyOf"]:
                if isinstance(branch, dict) and branch.get("type") != "null":
                    prop = {**prop, **branch}
                    break
        if "exclusiveMinimum" in prop:
            return 0
        if "minimum" in prop:
            return prop["minimum"] - 1
        return "not-a-number"
    if role == "date":
        return "2026-02-30"
    if role == "identifier":
        return "@@@###"
    if role in {
        "name",
        "place",
        "address",
        "court_or_forum",
        "occupation",
        "statement_paragraphs",
        "meaningful_text",
    }:
        return "@@@###"
    return "@@@###"


def test_bug004_universal_validation_covers_every_field_of_all_46_templates() -> None:
    today = date(2026, 12, 14)
    checked_fields = 0

    for tt in DraftTemplateType:
        schema = get_template_schema(tt)
        # Shell draft with empty facts remains valid!
        assert validate_draft_facts_semantics(tt.value, {}, today=today) == []

        for field_spec in schema.fields:
            checked_fields += 1
            role = classify_field_semantic_role(
                field_spec.name, label=field_spec.label, kind=field_spec.kind
            )
            assert role is not None, f"Unclassified field: {tt.value}.{field_spec.name}"

            # Whitespace-only string rejected on every non-boolean field.
            if field_spec.kind != "boolean":
                ws_errs = validate_draft_facts_semantics(
                    tt.value, {field_spec.name: "   "}, today=today
                )
                assert ws_errs, f"Whitespace accepted for {tt.value}.{field_spec.name}"
                assert ws_errs[0]["loc"] == ["body", "facts", field_spec.name]

            # Role-specific invalid payload rejected without echoing secret value.
            bad_val = _invalid_sample_for_field(tt, field_spec.name, role)
            errs = validate_draft_facts_semantics(
                tt.value, {field_spec.name: bad_val}, today=today
            )
            assert errs, f"Invalid {role} accepted for {tt.value}.{field_spec.name}: {bad_val!r}"
            assert errs[0]["loc"] == ["body", "facts", field_spec.name]
            assert "UNSUPPORTED_ENUM_OPTION_SECRET" not in str(errs[0]["msg"])

    assert checked_fields >= 350


def test_bug004_numeric_bounds_dates_and_cross_field_chronology_validation() -> None:
    today = date(2026, 12, 14)

    # Numeric bounds from Pydantic facts models.
    assert validate_draft_facts_semantics("civil_suit", {"suit_valuation_inr": 0}, today=today)
    assert validate_draft_facts_semantics("civil_suit", {"suit_valuation_inr": -100}, today=today)
    assert (
        validate_draft_facts_semantics("civil_suit", {"suit_valuation_inr": 0.5}, today=today)
        == []
    )

    assert validate_draft_facts_semantics(
        "property_dispute_notice", {"response_deadline_days": 3}, today=today
    )
    assert validate_draft_facts_semantics(
        "property_dispute_notice", {"response_deadline_days": 90}, today=today
    )
    assert validate_draft_facts_semantics(
        "property_dispute_notice", {"response_deadline_days": 15.5}, today=today
    )
    assert (
        validate_draft_facts_semantics(
            "property_dispute_notice", {"response_deadline_days": 15}, today=today
        )
        == []
    )

    assert validate_draft_facts_semantics("bail", {"prior_bail_applications": 25}, today=today)
    assert validate_draft_facts_semantics("bail", {"prior_bail_applications": -1}, today=today)
    assert validate_draft_facts_semantics("bail", {"prior_bail_applications": 2}, today=today) == []

    # Out-of-range calendar years (1900-2100).
    assert validate_draft_facts_semantics(
        "divorce_petition", {"marriage_date": "1850-05-01"}, today=today
    )
    assert validate_draft_facts_semantics(
        "affidavit", {"sworn_date": "2150-01-01"}, today=today
    )

    # Age preserves exact legacy error messages.
    age_alpha = validate_draft_facts_semantics("affidavit", {"deponent_age": "abc"}, today=today)
    assert age_alpha[0]["msg"] == "Age must be a whole number between 1 and 120."
    age_range = validate_draft_facts_semantics("affidavit", {"deponent_age": 150}, today=today)
    assert age_range[0]["msg"] == "Age must be between 1 and 120."

    # Cross-field chronological date checks (all 4 pairs).
    div_err = validate_draft_facts_semantics(
        "divorce_petition",
        {"marriage_date": "2022-05-10", "separation_date": "2021-01-01"},
        today=today,
    )
    assert any(e["loc"] == ["body", "facts", "separation_date"] for e in div_err)
    assert (
        validate_draft_facts_semantics(
            "divorce_petition",
            {"marriage_date": "2020-05-10", "separation_date": "2022-01-01"},
            today=today,
        )
        == []
    )

    cb_err = validate_draft_facts_semantics(
        "cheque_bounce_notice",
        {"cheque_date": "2026-03-15", "bank_memo_date": "2026-03-01"},
        today=today,
    )
    assert any(e["loc"] == ["body", "facts", "bank_memo_date"] for e in cb_err)
    assert (
        validate_draft_facts_semantics(
            "cheque_bounce_notice",
            {"cheque_date": "2026-03-01", "bank_memo_date": "2026-03-15"},
            today=today,
        )
        == []
    )

    probate_err = validate_draft_facts_semantics(
        "probate_petition",
        {"will_date": "2025-12-01", "deceased_date_of_death": "2025-06-01"},
        today=today,
    )
    assert any(e["loc"] == ["body", "facts", "will_date"] for e in probate_err)
    assert (
        validate_draft_facts_semantics(
            "probate_petition",
            {"will_date": "2024-03-21", "deceased_date_of_death": "2025-11-12"},
            today=today,
        )
        == []
    )

    cur_err = validate_draft_facts_semantics(
        "curative_petition",
        {"impugned_order_date": "2025-12-10", "review_dismissed_date": "2025-08-01"},
        today=today,
    )
    assert any(e["loc"] == ["body", "facts", "review_dismissed_date"] for e in cur_err)
    assert (
        validate_draft_facts_semantics(
            "curative_petition",
            {"impugned_order_date": "2025-08-14", "review_dismissed_date": "2025-12-09"},
            today=today,
        )
        == []
    )


def test_bug004_draft_create_and_preview_reject_invalid_facts_and_preserve_partial_preview(
    client: TestClient,
) -> None:
    token = str(bootstrap_company(client)["access_token"])
    headers = auth_headers(token)
    matter_id = _create_matter(client, token, "BUG004-VAL")

    # Shell draft creation with facts={} still works.
    shell = client.post(
        f"/api/matters/{matter_id}/drafts",
        headers=headers,
        json={
            "title": "Shell Bail Draft",
            "draft_type": "brief",
            "template_type": "bail",
            "facts": {},
        },
    )
    assert shell.status_code == 200, shell.text

    # Invalid text, whitespace-only, bad identifier & out-of-range numbers rejected on create.
    for tpl, bad_facts, bad_field in (
        ("bail", {"police_station": "123456"}, "police_station"),
        ("bail", {"police_station": "   "}, "police_station"),
        ("bail", {"fir_number": "@@@###"}, "fir_number"),
        ("civil_suit", {"suit_valuation_inr": -50}, "suit_valuation_inr"),
        (
            "divorce_petition",
            {"marriage_date": "2023-05-01", "separation_date": "2022-01-01"},
            "separation_date",
        ),
        (
            "execution_application",
            {
                "court_name": "Delhi High Court",
                "parties": "Decree-Holder: Apex Ltd. | Judgment-Debtor: State",
                "material_facts": "Decree dated 10 March 2026 remains unsatisfied.",
                "governing_law": "@@@###",
                "grounds": "Execution warranted under Order XXI CPC.",
                "relief_sought": "Attach judgment-debtor bank accounts.",
            },
            "governing_law",
        ),
    ):
        resp = client.post(
            f"/api/matters/{matter_id}/drafts",
            headers=headers,
            json={
                "title": "Invalid Test Draft",
                "draft_type": "brief",
                "template_type": tpl,
                "facts": bad_facts,
            },
        )
        assert resp.status_code == 422, f"{tpl} {bad_facts} -> {resp.status_code} {resp.text}"
        errors = resp.json().get("errors", [])
        assert any(err["loc"] == ["body", "facts", bad_field] for err in errors), errors

    # Preview validates entered facts BEFORE calling provider while preserving partial previews.
    provider_calls: list[str] = []

    class _StubProvider:
        provider = "stub"
        model = "stub-model"

        def generate(self, *, messages, temperature, max_tokens):
            _ = messages, temperature, max_tokens
            provider_calls.append("called")
            return LLMCompletion(
                provider=self.provider,
                model=self.model,
                text="PARTIAL PREVIEW OK",
                prompt_tokens=10,
                completion_tokens=10,
                latency_ms=5,
            )

    with patch(
        "caseops_api.services.drafting_preview._default_preview_provider",
        return_value=_StubProvider(),
    ):
        bad_preview = client.post(
            "/api/drafting/preview",
            headers=headers,
            json={"template_type": "bail", "facts": {"accused_name": "123456"}},
        )
        assert bad_preview.status_code == 422, bad_preview.text
        assert provider_calls == []  # Never burned LLM tokens on invalid facts!

        ws_preview = client.post(
            "/api/drafting/preview",
            headers=headers,
            json={"template_type": "bail", "facts": {"police_station": "   "}},
        )
        assert ws_preview.status_code == 422, ws_preview.text
        assert provider_calls == []

        # Partial preview with omitted required fields still succeeds!
        ok_partial = client.post(
            "/api/drafting/preview",
            headers=headers,
            json={"template_type": "bail", "facts": {"accused_name": "Ramesh Kumar"}},
        )
        assert ok_partial.status_code == 200, ok_partial.text
        assert len(provider_calls) == 1
