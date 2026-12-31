"""Track 3 tests: Human-Solved Assisted Official Capture & NCLAT PDF fallback hardening."""

from __future__ import annotations

from datetime import date
from hashlib import sha256

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from caseops_api.db.models import (
    AuditEvent,
    IpDocketRecord,
    Matter,
    MatterNextHearingSuggestion,
    TrackedCase,
    TrackedCaseBookmark,
)
from caseops_api.db.session import get_session_factory
from caseops_api.services.causelist_official_fetchers import _extract_pdf_text_bytes
from caseops_api.services.ecourts_assisted_capture import parse_assisted_capture_content
from tests.test_auth_company import auth_headers


def _bootstrap_firm(client: TestClient, *, slug: str, email: str) -> dict[str, object]:
    resp = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": f"Firm {slug}",
            "company_slug": slug,
            "company_type": "law_firm",
            "owner_full_name": "Lead Counsel",
            "owner_email": email,
            "owner_password": "StrongPassword!2026",
        },
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


def _make_minimal_pdf(lines: list[str]) -> bytes:
    """Create a valid minimal single-page PDF containing the supplied ASCII lines."""
    escaped = [
        line.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)") for line in lines
    ]
    ops = ["BT", "/F1 11 Tf", "36 760 Td", "14 TL"]
    for idx, line in enumerate(escaped):
        ops.append(f"({line}) Tj" if idx == 0 else f"T* ({line}) Tj")
    ops.append("ET")
    stream = "\n".join(ops).encode("latin-1")
    objs = [
        b"1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n",
        b"2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n",
        b"3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
        + b"/Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >> endobj\n",
        b"4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n",
        b"5 0 obj << /Length "
        + str(len(stream)).encode("ascii")
        + b" >> stream\n"
        + stream
        + b"\nendstream endobj\n",
    ]
    out = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for obj in objs:
        offsets.append(len(out))
        out.extend(obj)
    xref_pos = len(out)
    out.extend(f"xref\n0 {len(offsets)}\n0000000000 65535 f \n".encode("ascii"))
    for off in offsets[1:]:
        out.extend(f"{off:010d} 00000 n \n".encode("ascii"))
    out.extend(
        f"trailer << /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode(
            "ascii"
        )
    )
    return bytes(out)


def test_causelist_pdf_extraction_recovers_from_pdf_text_extraction_error(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """NCLAT legacy-font PDF regression: never 500 when extract_pdf_text raises."""
    from caseops_api.services import causelist_official_fetchers as mod
    from caseops_api.services.pdf_extraction import PDFTextExtractionError

    def _always_fail(_pdf_bytes: bytes) -> str:
        raise PDFTextExtractionError("PDF fallback contains invalid text controls.")

    monkeypatch.setattr(mod, "extract_pdf_text", _always_fail)

    sample_pdf = _make_minimal_pdf(
        [
            "NCLAT DAILY CAUSE LIST 24.12.2026",
            "1 COMPANY APPEAL(AT)(INS) 1173/ND/2025 RIMJHIM ISPAT Vs LIQUIDATOR",
        ]
    )
    recovered = _extract_pdf_text_bytes(sample_pdf)
    assert "COMPANY APPEAL" in recovered
    assert "1173/ND/2025" in recovered

    # Truly corrupt bytes return "" safely instead of raising.
    assert _extract_pdf_text_bytes(b"%PDF-1.4-corrupt-garbage") == ""


def test_assisted_capture_parsers_ecourts_ipindia_and_captcha_refusal() -> None:
    """Deterministic parser covers eCourts HTML/text, IP India Patent/Design, and CAPTCHA guard."""
    # 1. eCourts District HTML with script injection attempt (stripped cleanly).
    ecourts_html = """<!doctype html>
    <html><body>
      <script>window.evil = "<script>alert(1)</script>";</script>
      <div style="display:none">CNR Number: FAKE000000000000</div>
      <table>
        <tr><td>CNR Number</td><td>DLND010078902026</td></tr>
        <tr><td>Registration Number</td><td>CS(COMM) 789/2026</td></tr>
        <tr><td>Court Name</td><td>District Court New Delhi, Patiala House</td></tr>
        <tr><td>Court Number and Judge</td><td>14 - Additional District Judge (Commercial)</td></tr>
        <tr><td>Filing Date</td><td>10-03-2026</td></tr>
        <tr><td>Next Hearing Date</td><td>22nd January 2027</td></tr>
        <tr><td>Case Status</td><td>Pending</td></tr>
        <tr><td>Case Stage</td><td>Arguments on Injunction</td></tr>
        <tr><td>Petitioner and Advocate</td><td>Bharat MedTech Pvt Ltd</td></tr>
        <tr><td>Respondent and Advocate</td><td>Apex Diagnostics LLP</td></tr>
        <tr><td>Under Act(s)</td><td>Commercial Courts Act, 2015</td></tr>
        <tr><td>1</td><td>15-12-2026</td><td>Interim injunction order continued</td></tr>
      </table>
    </body></html>
    """
    parsed_ec = parse_assisted_capture_content(
        portal_kind="ecourts_district_portal",
        input_kind="html",
        text_or_html=ecourts_html,
    )
    assert parsed_ec.status == "parsed"
    assert parsed_ec.fields["cnr_number"] == "DLND010078902026"
    assert parsed_ec.fields["case_number"] == "CS(COMM) 789/2026"
    assert parsed_ec.fields["court_number"] == "14"
    assert "Additional District Judge" in parsed_ec.fields["judge_name"]
    assert parsed_ec.fields["filing_date"] == "2026-03-10"
    assert parsed_ec.fields["next_hearing_on"] == "2027-01-22"
    assert parsed_ec.fields["case_title"] == "Bharat MedTech Pvt Ltd vs Apex Diagnostics LLP"
    assert "evil" not in str(parsed_ec.fields)
    assert len(parsed_ec.orders) == 1
    assert parsed_ec.orders[0].order_date == date(2026, 12, 15)

    # 2. CAPTCHA prompt page must be refused as unreadable.
    captcha_html = (
        "<html><body><p>Invalid Captcha! Please enter the captcha code.</p></body></html>"
    )
    parsed_cap = parse_assisted_capture_content(
        portal_kind="ecourts_high_court_portal",
        input_kind="html",
        text_or_html=captcha_html,
    )
    assert parsed_cap.status == "unreadable"
    assert any(r.reason == "verification_page_not_result" for r in parsed_cap.review_items)

    # 3. IP India Patent Status pasted text.
    patent_text = """
    Application Number: 202411054321
    Title of Invention: Solid-State Sodium Battery Electrolyte
    Applicant Name: Surya Energy Labs Private Limited
    Application Status: FER Issued - Reply Awaited
    Date of Filing: 12/07/2024
    Publication Date: 16/01/2026
    FER Issue Date: 20/11/2026
    IPC Classification: H01M 10/054
    Appropriate Office: Delhi
    """
    parsed_pat = parse_assisted_capture_content(
        portal_kind="ipindia_patent_status",
        input_kind="text",
        text_or_html=patent_text,
    )
    assert parsed_pat.status == "parsed"
    assert parsed_pat.fields["application_number"] == "202411054321"
    assert parsed_pat.fields["asset_kind"] == "patent"
    assert parsed_pat.fields["filing_date"] == "2024-07-12"
    assert parsed_pat.fields["fer_date"] == "2026-11-20"
    assert parsed_pat.fields["ip_status"] == "FER Issued - Reply Awaited"


def test_assisted_capture_end_to_end_routes_matter_lock_and_ip_docket(
    client: TestClient,
) -> None:
    """End-to-end HTTP tests: portals, parse (HTML/PDF/text), apply to Matter & IP Docket, ACLs."""
    firm_a = _bootstrap_firm(client, slug="assisted-firm-a", email="lead@assisted-a.example")
    token_a = firm_a["access_token"]
    company_a_id = firm_a["company"]["id"]

    firm_b = _bootstrap_firm(client, slug="assisted-firm-b", email="lead@assisted-b.example")
    token_b = firm_b["access_token"]

    # 1. Portals endpoint (401 invalid bearer + 200 valid).
    assert (
        client.get(
            "/api/case-tracking/assisted-capture/portals",
            headers={"Authorization": "Bearer bad-token"},
        ).status_code
        == 401
    )
    portals_resp = client.get(
        "/api/case-tracking/assisted-capture/portals",
        headers=auth_headers(token_a),
    )
    assert portals_resp.status_code == 200, portals_resp.text
    portal_kinds = {p["portal_kind"] for p in portals_resp.json()["portals"]}
    assert portal_kinds == {
        "ecourts_district_portal",
        "ecourts_high_court_portal",
        "ipindia_patent_status",
        "ipindia_design_status",
    }
    assert all(p["requires_captcha"] is True for p in portals_resp.json()["portals"])

    # Create a Matter in Firm A with matching CNR.
    matter_resp = client.post(
        "/api/matters/",
        headers=auth_headers(token_a),
        json={
            "matter_code": "MTR-2026-789",
            "title": "Bharat MedTech Commercial Suit",
            "practice_area": "Commercial Litigation",
            "forum_level": "lower_court",
            "court_name": "Patiala House Courts",
            "cnr_number": "DLND010078902026",
            "case_number": "CS(COMM) 789/2026",
        },
    )
    assert matter_resp.status_code in {200, 201}, matter_resp.text
    matter_id = matter_resp.json()["id"]

    # 2. Parse eCourts HTML upload and verify SHA-256 + matched Matter + cross-tenant isolation.
    html_bytes = (
        b"<!doctype html><html><body><table>"
        b"<tr><td>CNR Number</td><td>DLND010078902026</td></tr>"
        b"<tr><td>Case Number</td><td>CS(COMM) 789/2026</td></tr>"
        b"<tr><td>Court Name</td><td>District Court New Delhi, Patiala House</td></tr>"
        b"<tr><td>Court Number and Judge</td><td>14 - ADJ Commercial-02</td></tr>"
        b"<tr><td>Case Status</td><td>Pending</td></tr>"
        b"<tr><td>Case Stage</td><td>Final Arguments</td></tr>"
        b"<tr><td>Next Hearing Date</td><td>25-01-2027</td></tr>"
        b"</table></body></html>"
    )
    parse_resp = client.post(
        "/api/case-tracking/assisted-capture/parse",
        headers=auth_headers(token_a),
        data={"portal_kind": "ecourts_district_portal"},
        files={"file": ("ecourts_status.html", html_bytes, "text/html")},
    )
    assert parse_resp.status_code == 200, parse_resp.text
    parsed_body = parse_resp.json()
    expected_sha = sha256(html_bytes).hexdigest()
    assert parsed_body["capture_sha256"] == expected_sha
    assert parsed_body["parse_status"] == "parsed"
    assert parsed_body["official_url"] == "https://services.ecourts.gov.in/ecourtindia_v6/"
    assert any(m["matter_id"] == matter_id for m in parsed_body["candidate_matters"])

    # Firm B parsing the exact same HTML must NEVER see Firm A's Matter.
    parse_b = client.post(
        "/api/case-tracking/assisted-capture/parse",
        headers=auth_headers(token_b),
        data={"portal_kind": "ecourts_district_portal"},
        files={"file": ("ecourts_status.html", html_bytes, "text/html")},
    )
    assert parse_b.status_code == 200
    assert parse_b.json()["candidate_matters"] == []

    # 3. Validation failures: empty input, fake PDF magic bytes, cross-tenant apply 404.
    assert (
        client.post(
            "/api/case-tracking/assisted-capture/parse",
            headers=auth_headers(token_a),
            data={"portal_kind": "ecourts_district_portal"},
        ).status_code
        == 400
    )
    assert (
        client.post(
            "/api/case-tracking/assisted-capture/parse",
            headers=auth_headers(token_a),
            data={"portal_kind": "ecourts_district_portal"},
            files={"file": ("fake.pdf", b"not-a-pdf-body", "application/pdf")},
        ).status_code
        == 400
    )
    assert (
        client.post(
            "/api/case-tracking/assisted-capture/apply",
            headers=auth_headers(token_b),
            json={
                "portal_kind": "ecourts_district_portal",
                "capture_sha256": expected_sha,
                "matter_id": matter_id,
                "cnr_number": "DLND010078902026",
            },
        ).status_code
        == 404
    )

    # 4. Apply eCourts capture to Firm A Matter (Matter, TrackedCase, Bookmark, Hearing, Audit).
    apply_resp = client.post(
        "/api/case-tracking/assisted-capture/apply",
        headers=auth_headers(token_a),
        json={
            "portal_kind": "ecourts_district_portal",
            "capture_sha256": expected_sha,
            "matter_id": matter_id,
            "cnr_number": "DLND010078902026",
            "case_number": "CS(COMM) 789/2026",
            "court_name": "District Court New Delhi, Patiala House",
            "court_number": "14",
            "judge_name": "ADJ Commercial-02",
            "case_status": "Pending",
            "case_stage": "Final Arguments",
            "next_hearing_on": "2027-01-25",
            "apply_next_hearing": True,
            "create_tracked_case_bookmark": True,
        },
    )
    assert apply_resp.status_code == 200, apply_resp.text
    apply_body = apply_resp.json()
    assert apply_body["applied"] is True
    assert apply_body["next_hearing_outcome"] == "applied"
    assert apply_body["tracked_case_id"] is not None
    assert apply_body["bookmark_id"] is not None

    with get_session_factory()() as session:
        m_row = session.get(Matter, matter_id)
        assert m_row is not None
        assert m_row.next_hearing_on == date(2027, 1, 25)
        assert m_row.judge_name == "ADJ Commercial-02"
        assert m_row.court_forum_number == "14"
        tc_row = session.get(TrackedCase, apply_body["tracked_case_id"])
        assert tc_row is not None
        assert tc_row.provider == "assisted_official_capture"
        assert tc_row.last_snapshot_hash == expected_sha
        bm_row = session.get(TrackedCaseBookmark, apply_body["bookmark_id"])
        assert bm_row is not None and bm_row.matter_id == matter_id
        audit_row = session.scalar(
            select(AuditEvent).where(
                AuditEvent.company_id == company_a_id,
                AuditEvent.action == "case_tracking.assisted_capture_applied",
            )
        )
        assert audit_row is not None

        # Lock next_hearing manually so subsequent capture creates a suggestion instead.
        m_row.next_hearing_manual_lock = True
        session.commit()

    apply_locked = client.post(
        "/api/case-tracking/assisted-capture/apply",
        headers=auth_headers(token_a),
        json={
            "portal_kind": "ecourts_district_portal",
            "capture_sha256": "b" * 64,
            "matter_id": matter_id,
            "cnr_number": "DLND010078902026",
            "next_hearing_on": "2027-02-14",
            "apply_next_hearing": True,
            "create_tracked_case_bookmark": True,
        },
    )
    assert apply_locked.status_code == 200, apply_locked.text
    assert (apply_locked.json()["next_hearing_outcome"] or "").startswith("suggested:")
    with get_session_factory()() as session:
        m_row = session.get(Matter, matter_id)
        assert m_row is not None
        assert m_row.next_hearing_on == date(2027, 1, 25)
        sugg = session.scalar(
            select(MatterNextHearingSuggestion).where(
                MatterNextHearingSuggestion.matter_id == matter_id,
                MatterNextHearingSuggestion.suggested_date == date(2027, 2, 14),
            )
        )
        assert sugg is not None

    # 5. IP India Patent status capture: parse PDF + apply to visible IP Docket via M2 writer.
    with get_session_factory()() as session:
        docket = IpDocketRecord(
            company_id=company_a_id,
            title="Surya Sodium Electrolyte Patent",
            record_type="patent",
            primary_identifier="202411054321",
            is_active=True,
            archived_by_matter_disposal=False,
        )
        session.add(docket)
        session.commit()
        docket_id = docket.id

    pat_pdf = _make_minimal_pdf(
        [
            "Application Number: 202411054321",
            "Title of Invention: Solid-State Sodium Battery Electrolyte",
            "Application Status: Granted",
            "Date of Filing: 12-07-2024",
            "Date of Grant: 18-12-2026",
        ]
    )
    pat_parse = client.post(
        "/api/case-tracking/assisted-capture/parse",
        headers=auth_headers(token_a),
        data={"portal_kind": "ipindia_patent_status"},
        files={"file": ("patent_status.pdf", pat_pdf, "application/pdf")},
    )
    assert pat_parse.status_code == 200, pat_parse.text
    pat_body = pat_parse.json()
    assert pat_body["input_kind"] == "pdf"
    assert pat_body["parse_status"] == "parsed"
    assert pat_body["extracted_fields"]["application_number"] == "202411054321"
    assert any(d["docket_id"] == docket_id for d in pat_body["candidate_ip_dockets"])

    # Cross-domain apply must fail with 400.
    assert (
        client.post(
            "/api/case-tracking/assisted-capture/apply",
            headers=auth_headers(token_a),
            json={
                "portal_kind": "ecourts_district_portal",
                "capture_sha256": pat_body["capture_sha256"],
                "ip_docket_id": docket_id,
            },
        ).status_code
        == 400
    )

    pat_apply = client.post(
        "/api/case-tracking/assisted-capture/apply",
        headers=auth_headers(token_a),
        json={
            "portal_kind": "ipindia_patent_status",
            "capture_sha256": pat_body["capture_sha256"],
            "ip_docket_id": docket_id,
            "application_number": "202411054321",
            "ip_title": "Solid-State Sodium Battery Electrolyte",
            "ip_status": "Granted",
            "filing_date": "2024-07-12",
        },
    )
    assert pat_apply.status_code == 200, pat_apply.text
    pat_apply_body = pat_apply.json()
    assert pat_apply_body["target_kind"] == "ip_docket"
    assert "lifecycle_provenance" in pat_apply_body["updated_fields"]

    with get_session_factory()() as session:
        docket_row = session.get(IpDocketRecord, docket_id)
        assert docket_row is not None
        assert docket_row.lifecycle_source == "registry"
        assert docket_row.lifecycle_outcome == "Granted"
        assert docket_row.lifecycle_evidence_ref == f"sha256:{pat_body['capture_sha256']}"
        assert docket_row.lifecycle_version >= 1
        ip_audit = session.scalar(
            select(AuditEvent).where(
                AuditEvent.company_id == company_a_id,
                AuditEvent.action == "ip_registry.assisted_capture_applied",
            )
        )
        assert ip_audit is not None
