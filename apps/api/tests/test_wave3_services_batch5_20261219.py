"""Wave 3 coverage suite 5: closes high-miss services brief_analysis,
knowledge_clause_bank, portal_outside_counsel, and calendar_enhanced."""

from __future__ import annotations

import base64
import io
from contextlib import nullcontext
from datetime import UTC, date, datetime, timedelta
from types import SimpleNamespace

import pytest
from docx import Document as DocxDocument
from fastapi import HTTPException

from caseops_api.db.models import InvoiceStatus
from caseops_api.schemas.calendar import (
    CalendarDateSuggestionReviewRequest,
    CalendarEventUpdateRequest,
)
from caseops_api.schemas.vaults_and_knowledge import MineClausesRequest
from caseops_api.services import (
    brief_analysis,
    calendar_enhanced,
    knowledge_clause_bank,
    portal_outside_counsel,
)

# ---------------------------------------------------------------------------
# 1. services/brief_analysis.py (68% -> ~93%+)
# ---------------------------------------------------------------------------


def test_brief_analysis_upload_extraction_guards(monkeypatch: pytest.MonkeyPatch) -> None:
    def _upload(name: str, data: bytes) -> SimpleNamespace:
        return SimpleNamespace(filename=name, file=io.BytesIO(data))

    # Unsupported extension -> 422
    with pytest.raises(HTTPException, match="Unsupported file format"):
        brief_analysis.extract_brief_upload_text(_upload("brief.exe", b"abc"))  # type: ignore[arg-type]

    # Oversize upload -> 422
    monkeypatch.setattr(brief_analysis, "MAX_BRIEF_UPLOAD_BYTES", 8)
    with pytest.raises(HTTPException, match="15 MB maximum"):
        brief_analysis.extract_brief_upload_text(_upload("brief.txt", b"0123456789"))  # type: ignore[arg-type]
    monkeypatch.setattr(brief_analysis, "MAX_BRIEF_UPLOAD_BYTES", 15 * 1024 * 1024)

    # Empty upload -> 422
    with pytest.raises(HTTPException, match="empty"):
        brief_analysis.extract_brief_upload_text(_upload("brief.txt", b""))  # type: ignore[arg-type]

    monkeypatch.setattr(
        brief_analysis,
        "reject_if_infected",
        lambda *_a, **_kw: SimpleNamespace(status="clean"),
    )
    monkeypatch.setattr(brief_analysis.document_processing, "extract_attachment_text", None, False)

    # PDF primary fails -> scanned fallback fails -> 422
    monkeypatch.setattr(
        brief_analysis.document_processing,
        "_extract_pdf_text",
        lambda _p: (_ for _ in ()).throw(RuntimeError("bad pdf")),
    )
    monkeypatch.setattr(
        brief_analysis.document_processing,
        "_extract_scanned_pdf_text",
        lambda _p: (_ for _ in ()).throw(RuntimeError("ocr err")),
    )
    with pytest.raises(HTTPException, match="Could not extract readable text from PDF"):
        brief_analysis.extract_brief_upload_text(_upload("brief.pdf", b"%PDF-1.4"))  # type: ignore[arg-type]

    # DOCX extraction error -> 422
    monkeypatch.setattr(
        brief_analysis.document_processing,
        "_extract_docx_text",
        lambda _p: (_ for _ in ()).throw(RuntimeError("bad docx")),
    )
    with pytest.raises(HTTPException, match="Could not extract readable text from DOCX"):
        brief_analysis.extract_brief_upload_text(_upload("brief.docx", b"PK\x03\x04"))  # type: ignore[arg-type]

    # Short text -> 422
    with pytest.raises(HTTPException, match="readable characters"):
        brief_analysis.extract_brief_upload_text(_upload("brief.txt", b"short"))  # type: ignore[arg-type]

    # Long text -> truncated=True
    monkeypatch.setattr(brief_analysis, "MAX_BRIEF_TEXT_CHARS", 120)
    res = brief_analysis.extract_brief_upload_text(
        _upload("brief.txt", ("Written submissions on behalf of respondent. " * 10).encode("utf-8"))  # type: ignore[arg-type]
    )
    assert res.truncated is True and res.char_count == 120 and res.virus_scan_status == "clean"


def test_brief_analysis_reporters_clusters_quotes_and_statutes(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # _canonicalize_reporter_match across all reporter families & edge cases
    assert brief_analysis._canonicalize_reporter_match("scc", ("bad", "1", "2")) is None
    assert brief_analysis._canonicalize_reporter_match("scc", ("1800", "1", "2")) is None
    assert brief_analysis._canonicalize_reporter_match("unknown", ("2024", "1", "2")) is None
    for kind, groups in [
        ("scc_supp", ("1992", "2", "100")),
        ("scc", ("2020", "4", "12")),
        ("scc_online", ("2023", "SC", "450")),
        ("air", ("2018", "SC", "1234")),
        ("scr", ("2015", "3", "77")),
        ("crlj", ("2019", "2", "310")),
        ("scale", ("2021", "8", "55")),
        ("jt", ("2017", "5", "401")),
        ("insc_colon", ("2024", "0042")),
        ("insc", ("2024", "99")),
        ("hc_neutral", ("2024", "DHC", "555")),
    ]:
        out = brief_analysis._canonicalize_reporter_match(kind, groups)
        assert out is not None and out[0] and out[1]

    # _clean_party_citation guards
    assert brief_analysis._clean_party_citation("Ab", "Cd", 0) is None
    assert brief_analysis._clean_party_citation("alpha", "Beta", 0) is None
    assert brief_analysis._clean_party_citation("Section 420", "Section 318", 0) is None
    cleaned = brief_analysis._clean_party_citation("See Kesavananda Bharati", "State of Kerala", 0)
    assert cleaned is not None and cleaned[0] == "Kesavananda Bharati v. State of Kerala"

    # _extract_citation_clusters with party+reporter merge, repeat merge, supra, and ibid.
    sample_brief = (
        "In Kesavananda Bharati v. State of Kerala, (1973) 4 SCC 225, the Court held basic "
        "structure applies.\n\n"
        "> Parliament cannot alter the basic structure of the Constitution under Article 368 "
        "in any circumstance whatsoever.\n\n"
        "As reaffirmed in Bharati (supra) and ibid., the following passage controls:\n"
        "    The amending power under Article 368 does not include the power to destroy "
        "the essential features of the Constitution.\n\n"
        "See also (1973) 4 SCC 225 and AIR 2018 SC 1234.\n"
        'The respondent relies on "Every contractual obligation must be performed in good '
        'faith by all contracting parties." (2024:INSC:42).'
    )
    clusters = brief_analysis._extract_citation_clusters(sample_brief)
    assert len(clusters) >= 3
    kb = next(c for c in clusters if c.party_title and "Kesavananda" in c.party_title)
    assert kb.supra_count >= 2 and len(kb.mention_spans) >= 3

    # _extract_quoted_blocks + _scan_blockquote_lines + _attribute_quote_to_cluster
    quotes = brief_analysis._extract_quoted_blocks(sample_brief)
    assert len(quotes) >= 3
    attributed = [
        brief_analysis._attribute_quote_to_cluster(sample_brief, qs, qe, clusters)
        for qs, qe, _ in quotes
    ]
    assert any(cl is not None for cl in attributed)

    # _citation_has_exact_numeric_boundary
    assert brief_analysis._citation_has_exact_numeric_boundary("", "2022 INSC 8") is False
    assert brief_analysis._citation_has_exact_numeric_boundary("2022:INSC:815", "2022 INSC 815")
    assert not brief_analysis._citation_has_exact_numeric_boundary("(2020) 4 SCC 410", "SCC 41")

    # _closest_corpus_passage edge cases + _audit_single_quote all 4 statuses
    assert brief_analysis._closest_corpus_passage("   ", "quote") == (None, 0.0, None)
    assert brief_analysis._closest_corpus_passage("Some text here.", "!!!") == (None, 0.0, None)
    cluster0 = clusters[0]
    res_missing = brief_analysis._audit_single_quote(
        quote_index=1, quoted_text="Any quote here", cluster=cluster0, resolved_doc=None
    )
    assert res_missing.verification_status == "source_not_in_corpus"

    doc_text = (
        "Para 14. The petitioner may invoke writ jurisdiction, subject to the availability "
        "of an efficacious statutory remedy, and the Court shall consider delay. "
        "Para 15. Another completely separate observation about costs in civil appeals."
    )
    fake_doc = SimpleNamespace(
        id="auth-1",
        title="Alpha v. Beta",
        case_reference="(2020) 4 SCC 12",
        neutral_citation="2020:INSC:12",
        court_name="Supreme Court of India",
        document_text=doc_text,
    )
    # Exact match
    res_exact = brief_analysis._audit_single_quote(
        quote_index=1,
        quoted_text="The petitioner may invoke writ jurisdiction",
        cluster=cluster0,
        resolved_doc=fake_doc,  # type: ignore[arg-type]
    )
    assert res_exact.verification_status == "exact_match" and res_exact.paragraph_ref == "Para 14"

    # Ellipsis omitting qualifier ("subject to")
    res_ellip_qual = brief_analysis._audit_single_quote(
        quote_index=2,
        quoted_text=(
            "The petitioner may invoke writ jurisdiction ... "
            "and the Court shall consider delay"
        ),
        cluster=cluster0,
        resolved_doc=fake_doc,  # type: ignore[arg-type]
    )
    assert res_ellip_qual.verification_status == "ellipsis_omission_risk"
    assert res_ellip_qual.detected_qualifiers

    # Ellipsis omitting non-qualifier intervening text
    res_ellip_plain = brief_analysis._audit_single_quote(
        quote_index=3,
        quoted_text="availability of an efficacious ... and the Court shall consider delay",
        cluster=cluster0,
        resolved_doc=fake_doc,  # type: ignore[arg-type]
    )
    assert res_ellip_plain.verification_status == "ellipsis_omission_risk"
    assert res_ellip_plain.detected_qualifiers == []

    # Quote mismatch -> closest passage lookup
    res_mis = brief_analysis._audit_single_quote(
        quote_index=4,
        quoted_text=(
            "The petitioner enjoys an absolute unconditional right "
            "to relief in all matters"
        ),
        cluster=cluster0,
        resolved_doc=fake_doc,  # type: ignore[arg-type]
    )
    assert res_mis.verification_status == "quote_mismatch"
    assert res_mis.actual_corpus_passage is not None

    # _extract_brief_statutes: empty vs sub-section + repealed IPC/CrPC
    class _EmptyScalarSession:
        def scalars(self, _stmt):
            return SimpleNamespace(all=lambda: [])

    assert brief_analysis._extract_brief_statutes(_EmptyScalarSession(), "No statutes.") == []  # type: ignore[arg-type]
    monkeypatch.setattr(brief_analysis, "hydrate_crosswalk_specs", lambda *_a, **_kw: [])
    stat_items = brief_analysis._extract_brief_statutes(
        _EmptyScalarSession(),  # type: ignore[arg-type]
        "Offences under Section 420 IPC, Section 156(3) CrPC, and Article 226 of the Constitution.",
    )
    assert any(item.is_repealed_code for item in stat_items)


# ---------------------------------------------------------------------------
# 2. services/knowledge_clause_bank.py (64.9% -> ~95%+)
# ---------------------------------------------------------------------------


def test_knowledge_clause_bank_mining_categorization_and_benchmarks(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # _categorize_mined_block across all 11 categories & all 3 tiers
    cases = [
        (
            "Indemnification",
            "Seller indemnifies Buyer up to 20% with a 1% tipping basket.",
            "indemnification",
            "fallback_1",
        ),
        (
            "Hold Harmless",
            "Deductible basket of 0.5% applies with uncapped fraud carveout.",
            "indemnification",
            "walk_away",
        ),
        (
            "Limitation of Liability",
            "Aggregate liability capped at 2x fees paid.",
            "limitation_of_liability",
            "preferred",
        ),
        (
            "Consequential Damages",
            "Aggregate liability capped at preceding 12 months fees.",
            "limitation_of_liability",
            "preferred",
        ),
        (
            "Arbitration",
            "Seated in Delhi under Laws of India.",
            "dispute_resolution",
            "preferred",
        ),
        (
            "Governing Law",
            "Seat of arbitration shall be Bangalore and Singapore fallback.",
            "dispute_resolution",
            "preferred",
        ),
        (
            "Survival",
            "General warranties survive 18 months and tax warranties 7 years.",
            "survival",
            "preferred",
        ),
        (
            "Termination",
            "30 days cure period applies prior to termination.",
            "termination",
            "preferred",
        ),
        (
            "Data Fiduciary",
            "DPDP 2023 personal data obligations apply.",
            "data_protection",
            "preferred",
        ),
        (
            "Confidentiality",
            "Non-disclosure obligations survive 3 years.",
            "confidentiality",
            "preferred",
        ),
        (
            "Non-Compete",
            "Non-solicitation restraint applies during term.",
            "restrictive_covenants",
            "preferred",
        ),
        (
            "Intellectual Property",
            "Assignment of copyright and royalty.",
            "intellectual_property",
            "preferred",
        ),
        (
            "Reserved Matters",
            "Tag-along and drag-along on change of control.",
            "governance_transfer",
            "preferred",
        ),
        (
            "Notices",
            "Written notices delivered by courier.",
            "commercial_general",
            "preferred",
        ),
    ]
    for heading, body, exp_cat, exp_tier in cases:
        cat, tier, _metrics, tags = knowledge_clause_bank._categorize_mined_block(heading, body)
        assert cat == exp_cat and tier == exp_tier and exp_cat in tags

    ctx = SimpleNamespace(
        company=SimpleNamespace(id="co-1", name="Acme Legal", timezone="Asia/Kolkata"),
        membership=SimpleNamespace(id="mem-1", role="member"),
    )

    # Invalid docx_base64 -> 400; non-DOCX archive -> 422; empty text -> 422
    monkeypatch.setenv("CASEOPS_ENV", "local")
    with pytest.raises(HTTPException, match="Invalid base64"):
        knowledge_clause_bank.mine_clauses_from_document(
            SimpleNamespace(),  # type: ignore[arg-type]
            context=ctx,  # type: ignore[arg-type]
            payload=MineClausesRequest(docx_base64="!!!bad-base64!!!", filename="bad.docx"),
        )
    with pytest.raises(HTTPException, match="Invalid DOCX zip structure"):
        knowledge_clause_bank.mine_clauses_from_document(
            SimpleNamespace(),  # type: ignore[arg-type]
            context=ctx,  # type: ignore[arg-type]
            payload=MineClausesRequest(
                docx_base64=base64.b64encode(b"not-a-zip-docx").decode("ascii"),
                filename="bad.docx",
            ),
        )
    with pytest.raises(HTTPException, match="Provide document_text"):
        knowledge_clause_bank.mine_clauses_from_document(
            SimpleNamespace(),  # type: ignore[arg-type]
            context=ctx,  # type: ignore[arg-type]
            payload=MineClausesRequest(document_text="   ", filename="empty.txt"),
        )

    # Valid DOCX preview mining (persist_to_bank=False) exercising all heading split branches
    doc = DocxDocument()
    doc.add_paragraph("SHARE PURCHASE AGREEMENT — Preview Document for Clause Mining Tests.")
    doc.add_paragraph(
        "Indemnification Cap\n"
        "The Seller shall indemnify Buyer up to 20% of the Purchase Price subject to 1% basket."
    )
    doc.add_paragraph(
        "Governing Law: This Agreement shall be governed by the laws of India with Mumbai seat."
    )
    doc.add_paragraph(
        "12. Termination and Cure Period shall require 30 days written notice before termination."
    )
    doc.add_paragraph(
        "Parties agree to deliver all commercial operational notices by registered post only."
    )
    buf = io.BytesIO()
    doc.save(buf)
    docx_b64 = base64.b64encode(buf.getvalue()).decode("ascii")

    mined = knowledge_clause_bank.mine_clauses_from_document(
        SimpleNamespace(),  # type: ignore[arg-type]
        context=ctx,  # type: ignore[arg-type]
        payload=MineClausesRequest(
            docx_base64=docx_b64,
            filename="spa.docx",
            party_stance="buyer",
            persist_to_bank=False,
        ),
    )
    assert mined.detected_contract_type_key == "spa"
    assert mined.persisted_count == 0 and len(mined.clauses) >= 4

    # _percentile edge cases
    assert knowledge_clause_bank._percentile([], 50.0) == 0.0
    assert knowledge_clause_bank._percentile([42.0], 50.0) == 42.0
    assert knowledge_clause_bank._percentile([10.0, 20.0, 30.0], 50.0) == 20.0

    # get_market_standards_benchmarks with tenant FirmClause + VaultExtractionCell rows
    class _BenchSession:
        def __init__(self) -> None:
            self.calls = 0

        def scalars(self, _stmt):
            self.calls += 1
            if self.calls == 1:
                return [
                    SimpleNamespace(
                        deal_metrics_json={
                            "indemnity_cap_pct": 22.0,
                            "arbitration_seat": "Mumbai",
                            "basket_type": "Tipping basket",
                        }
                    ),
                    SimpleNamespace(
                        deal_metrics_json={
                            "cure_days": 30,
                            "basket_type": "True Deductible",
                        }
                    ),
                ]
            return [
                SimpleNamespace(column_key="indemnity_cap", extracted_value="Capped at 25%"),
                SimpleNamespace(column_key="survival_period", extracted_value="24 months general"),
                SimpleNamespace(
                    column_key="governing_law_seat", extracted_value="Seated in Bengaluru"
                ),
            ]

    bench = knowledge_clause_bank.get_market_standards_benchmarks(
        _BenchSession(),  # type: ignore[arg-type]
        context=ctx,  # type: ignore[arg-type]
        contract_type_key="spa",
    )
    assert bench.firm_clause_sample_count == 2 and bench.vault_cell_sample_count == 3


# ---------------------------------------------------------------------------
# 3. services/portal_outside_counsel.py (68.4% -> ~92%+)
# ---------------------------------------------------------------------------


def test_portal_outside_counsel_guards_and_isolation(monkeypatch: pytest.MonkeyPatch) -> None:
    # _grant_allows / _require_grant_permission
    assert portal_outside_counsel._grant_allows(SimpleNamespace(scope_json=None), "can_upload")
    with pytest.raises(portal_outside_counsel.PortalOcPermissionDenied):
        portal_outside_counsel._require_grant_permission(
            SimpleNamespace(scope_json={"can_upload": False}), "can_upload"  # type: ignore[arg-type]
        )

    inactive_user = SimpleNamespace(
        id="pu-1", company_id="co-1", is_active=False, role="outside_counsel", email="oc@ex.com"
    )
    assert portal_outside_counsel.list_oc_assigned_matters(
        SimpleNamespace(), portal_user=inactive_user  # type: ignore[arg-type]
    ) == []
    with pytest.raises(HTTPException) as e_inact:
        portal_outside_counsel._assert_oc_grant(
            SimpleNamespace(), portal_user=inactive_user, matter_id="m1"  # type: ignore[arg-type]
        )
    assert e_inact.value.status_code == 404

    active_user = SimpleNamespace(
        id="pu-1",
        company_id="co-1",
        is_active=True,
        role="outside_counsel",
        email="oc@ex.com",
        full_name="Adv. Rao",
        sessions_valid_after=datetime(2026, 1, 1, tzinfo=UTC),
    )

    # _admit_oc_upload guard matrix
    monkeypatch.setattr(
        portal_outside_counsel, "lock_matter_private_authority", lambda *_a, **_kw: None
    )

    class _AdmitSession:
        def __init__(self, company, grant, user):
            self.no_autoflush = nullcontext()
            self._company = company
            self._vals = [grant, user]

        def get(self, _model, _pk):
            return self._company

        def scalar(self, _stmt):
            return self._vals.pop(0)

    # Inactive company -> 403
    with pytest.raises(HTTPException) as e_co:
        portal_outside_counsel._admit_oc_upload(
            _AdmitSession(SimpleNamespace(is_active=False), None, None),  # type: ignore[arg-type]
            company_id="co-1",
            portal_user_id="pu-1",
            matter_id="m1",
            session_cutoff=None,
        )
    assert e_co.value.status_code == 403

    # Missing grant -> 404
    with pytest.raises(HTTPException) as e_ng:
        portal_outside_counsel._admit_oc_upload(
            _AdmitSession(SimpleNamespace(is_active=True), None, None),  # type: ignore[arg-type]
            company_id="co-1",
            portal_user_id="pu-1",
            matter_id="m1",
            session_cutoff=None,
        )
    assert e_ng.value.status_code == 404

    # Inactive user -> 401
    ok_grant = SimpleNamespace(
        scope_json=None, expires_at=datetime.now(UTC) - timedelta(minutes=5)
    )
    with pytest.raises(HTTPException) as e_iu:
        portal_outside_counsel._admit_oc_upload(
            _AdmitSession(SimpleNamespace(is_active=True), ok_grant, inactive_user),  # type: ignore[arg-type]
            company_id="co-1",
            portal_user_id="pu-1",
            matter_id="m1",
            session_cutoff=None,
        )
    assert e_iu.value.status_code == 401

    # Revoked session cutoff mismatch -> 401
    with pytest.raises(HTTPException) as e_rev:
        portal_outside_counsel._admit_oc_upload(
            _AdmitSession(SimpleNamespace(is_active=True), ok_grant, active_user),  # type: ignore[arg-type]
            company_id="co-1",
            portal_user_id="pu-1",
            matter_id="m1",
            session_cutoff=datetime(2025, 1, 1, tzinfo=UTC),
        )
    assert e_rev.value.status_code == 401

    # Wrong role -> 404
    wrong_role_user = SimpleNamespace(**{**active_user.__dict__, "role": "client"})
    with pytest.raises(HTTPException) as e_wr:
        portal_outside_counsel._admit_oc_upload(
            _AdmitSession(SimpleNamespace(is_active=True), ok_grant, wrong_role_user),  # type: ignore[arg-type]
            company_id="co-1",
            portal_user_id="pu-1",
            matter_id="m1",
            session_cutoff=active_user.sessions_valid_after,
        )
    assert e_wr.value.status_code == 404

    # Expired grant after _assert_oc_grant -> 404
    matter_ok = SimpleNamespace(id="m1", company_id="co-1", oc_cross_visibility_enabled=False)
    monkeypatch.setattr(
        portal_outside_counsel, "_assert_oc_grant", lambda *_a, **_kw: (matter_ok, ok_grant)
    )
    monkeypatch.setattr(
        portal_outside_counsel, "require_operational_matter", lambda *_a, **kw: kw["matter"]
    )
    with pytest.raises(HTTPException) as e_exp:
        portal_outside_counsel._admit_oc_upload(
            _AdmitSession(SimpleNamespace(is_active=True), ok_grant, active_user),  # type: ignore[arg-type]
            company_id="co-1",
            portal_user_id="pu-1",
            matter_id="m1",
            session_cutoff=active_user.sessions_valid_after,
        )
    assert e_exp.value.status_code == 404

    # submit_oc_invoice validation matrix
    inv_kw = dict(
        portal_user=active_user,
        matter_id="m1",
        invoice_number="INV-1",
        currency="INR",
        issued_on=date(2026, 3, 1),
        due_on=date(2026, 3, 30),
        notes=None,
        line_items=[{"description": "Briefing", "amount_minor": 1000}],
    )
    with pytest.raises(HTTPException, match="invoice_number is required"):
        portal_outside_counsel.submit_oc_invoice(
            SimpleNamespace(), **{**inv_kw, "invoice_number": "   "}  # type: ignore[arg-type]
        )
    with pytest.raises(HTTPException, match="At least one line item"):
        portal_outside_counsel.submit_oc_invoice(
            SimpleNamespace(), **{**inv_kw, "line_items": []}  # type: ignore[arg-type]
        )

    class _InvSession:
        def __init__(self, scalars_seq, scalar_seq):
            self._scalars = list(scalars_seq)
            self._scalar = list(scalar_seq)

        def scalar(self, _stmt):
            return self._scalar.pop(0) if self._scalar else None

        def scalars(self, _stmt):
            return self._scalars.pop(0) if self._scalars else []

    # Duplicate invoice -> 409
    with pytest.raises(HTTPException, match="already exists"):
        portal_outside_counsel.submit_oc_invoice(_InvSession([], ["dup-id"]), **inv_kw)  # type: ignore[arg-type]

    # Unowned linked task -> 422
    with pytest.raises(HTTPException, match="not assigned to you"):
        portal_outside_counsel.submit_oc_invoice(
            _InvSession([[]], [None]),  # type: ignore[arg-type]
            **{**inv_kw, "linked_task_ids": ["t-other"]},
        )

    # Supersedes missing -> 404; paid -> 409; already superseded -> 409; negative -> 422
    with pytest.raises(HTTPException, match="Original invoice to revise"):
        portal_outside_counsel.submit_oc_invoice(
            _InvSession([], [None, None]),  # type: ignore[arg-type]
            **{**inv_kw, "supersedes_invoice_id": "inv-missing"},
        )
    paid_inv = SimpleNamespace(
        id="inv-paid", status=InvoiceStatus.ISSUED, amount_received_minor=500
    )
    with pytest.raises(HTTPException, match="Only rejected, void"):
        portal_outside_counsel.submit_oc_invoice(
            _InvSession([], [None, paid_inv]),  # type: ignore[arg-type]
            **{**inv_kw, "supersedes_invoice_id": "inv-paid"},
        )
    rev_inv = SimpleNamespace(
        id="inv-old", status=InvoiceStatus.REJECTED, amount_received_minor=0
    )
    with pytest.raises(HTTPException, match="already been superseded"):
        portal_outside_counsel.submit_oc_invoice(
            _InvSession([], [None, rev_inv, "inv-newer"]),  # type: ignore[arg-type]
            **{**inv_kw, "supersedes_invoice_id": "inv-old"},
        )
    with pytest.raises(HTTPException, match="non-negative"):
        portal_outside_counsel.submit_oc_invoice(
            _InvSession([], [None]),  # type: ignore[arg-type]
            **{**inv_kw, "line_items": [{"description": "Bad", "amount_minor": -10}]},
        )

    # submit_oc_time_entry guards + list_oc_invoices / list_oc_time_entries
    with pytest.raises(HTTPException, match="must be positive"):
        portal_outside_counsel.submit_oc_time_entry(
            SimpleNamespace(),  # type: ignore[arg-type]
            portal_user=active_user,  # type: ignore[arg-type]
            matter_id="m1",
            work_date=date(2026, 3, 1),
            description="Work",
            duration_minutes=0,
            billable=True,
            rate_currency="INR",
            rate_amount_minor=100,
        )
    with pytest.raises(HTTPException, match="description is required"):
        portal_outside_counsel.submit_oc_time_entry(
            SimpleNamespace(),  # type: ignore[arg-type]
            portal_user=active_user,  # type: ignore[arg-type]
            matter_id="m1",
            work_date=date(2026, 3, 1),
            description="   ",
            duration_minutes=30,
            billable=True,
            rate_currency="INR",
            rate_amount_minor=100,
        )

    class _ListSession:
        def scalars(self, _stmt):
            return SimpleNamespace(all=lambda: ["row1"])

    assert portal_outside_counsel.list_oc_invoices(
        _ListSession(), portal_user=active_user, matter_id="m1"  # type: ignore[arg-type]
    ) == ["row1"]
    assert portal_outside_counsel.list_oc_time_entries(
        _ListSession(), portal_user=active_user, matter_id="m1"  # type: ignore[arg-type]
    ) == ["row1"]


# ---------------------------------------------------------------------------
# 4. services/calendar_enhanced.py (58.7% -> ~85%+)
# ---------------------------------------------------------------------------


def test_calendar_enhanced_helpers_detail_update_and_review_guards(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    ctx = SimpleNamespace(
        company=SimpleNamespace(id="co-1", timezone="Asia/Kolkata"),
        membership=SimpleNamespace(id="mem-1", role="partner"),
    )

    # _parse_event_id
    with pytest.raises(HTTPException, match="Invalid calendar event"):
        calendar_enhanced._parse_event_id("no-colon")
    with pytest.raises(HTTPException, match="Unsupported calendar event"):
        calendar_enhanced._parse_event_id("bogus:123")
    assert calendar_enhanced._parse_event_id("hearing:h1") == ("hearing", "h1")

    # _membership_name_map empty + _parse_audit_metadata all branches
    assert calendar_enhanced._membership_name_map(SimpleNamespace(), "co-1", set()) == {}  # type: ignore[arg-type]
    assert calendar_enhanced._parse_audit_metadata({"k": 1}) == {"k": 1}
    assert calendar_enhanced._parse_audit_metadata('{"k": 2}') == {"k": 2}
    assert calendar_enhanced._parse_audit_metadata("not-json") == {}
    assert calendar_enhanced._parse_audit_metadata("[1, 2]") == {}

    # _infer_page_number & _extract_first_date_with_passage
    assert calendar_enhanced._infer_page_number(None, "x") is None
    assert calendar_enhanced._infer_page_number("P1\fP2", None) == 1
    assert calendar_enhanced._infer_page_number("Some doc text", "missing snippet") is None
    page_text = "[Page 4]\nNext hearing on 15 May 2026"
    assert calendar_enhanced._infer_page_number(page_text, "Next hearing") == 4
    assert calendar_enhanced._infer_page_number("P1\fP2\fReply due soon", "Reply due") == 3
    assert calendar_enhanced._infer_page_number("Single page reply due", "reply due") == 1
    assert calendar_enhanced._extract_first_date_with_passage("tiny") is None
    bad_date_text = "Invalid date 31/02/2026 only"
    assert calendar_enhanced._extract_first_date_with_passage(bad_date_text) is None
    ext = calendar_enhanced._extract_first_date_with_passage(
        "Order directs filing reply by 15 May 2026 before the Registrar."
    )
    assert ext is not None and ext[0] == date(2026, 5, 15)

    # _load_accessible_matter / _load_accessible_docket 404s + restricted _assignable_members
    class _NoneSession:
        def scalar(self, _stmt):
            return None

        def scalars(self, _stmt):
            return []

        def execute(self, _stmt):
            return SimpleNamespace(
                all=lambda: [
                    (
                        SimpleNamespace(id="m-assoc", role="associate"),
                        SimpleNamespace(full_name="Assoc", email="a@ex.com"),
                    ),
                    (
                        SimpleNamespace(id="m-partner", role="partner"),
                        SimpleNamespace(full_name="Partner", email="p@ex.com"),
                    ),
                ]
            )

    with pytest.raises(HTTPException, match="Matter not found"):
        calendar_enhanced._load_accessible_matter(
            _NoneSession(), context=ctx, matter_id="m-miss"  # type: ignore[arg-type]
        )
    with pytest.raises(HTTPException, match="IP docket not found"):
        calendar_enhanced._load_accessible_docket(
            _NoneSession(), context=ctx, docket_id="d-miss"  # type: ignore[arg-type]
        )

    restricted_matter = SimpleNamespace(
        restricted_access=True,
        assignee_membership_id="m-other",
        responsible_lawyer_membership_id="m-other",
    )
    members = calendar_enhanced._assignable_members_for_matter(
        _NoneSession(), context=ctx, matter=restricted_matter  # type: ignore[arg-type]
    )
    assert [m.membership_id for m in members] == ["m-partner"]

    # _external_sync_info_for_event with connected account & sync row
    class _SyncSession:
        def __init__(self) -> None:
            self.n = 0

        def scalars(self, _stmt):
            self.n += 1
            if self.n == 1:
                return [
                    SimpleNamespace(
                        id="conn-1",
                        provider="google_calendar",
                        display_email="a@firm.in",
                        scopes_json=["calendar.events"],
                    )
                ]
            return [
                SimpleNamespace(
                    calendar_connection_id="conn-1",
                    sync_status="synced",
                    provider_event_id="g-ev-1",
                    last_synced_at=datetime(2026, 3, 1, tzinfo=UTC),
                )
            ]

    sync_info = calendar_enhanced._external_sync_info_for_event(
        _SyncSession(), context=ctx, source_type="matter_hearing", source_id="h1"  # type: ignore[arg-type]
    )
    assert len(sync_info) == 1 and sync_info[0].sync_status == "synced"

    # get_calendar_event_detail 404s across all 6 prefixes
    for ev_id in (
        "hearing:1",
        "task:1",
        "deadline:1",
        "renewal:1",
        "client_instruction:1",
        "notice:1",
    ):
        with pytest.raises(HTTPException) as e_det:
            calendar_enhanced.get_calendar_event_detail(
                _NoneSession(), context=ctx, event_id=ev_id  # type: ignore[arg-type]
            )
        assert e_det.value.status_code == 404

    # update_calendar_event 404s, IP-docket 409s, and unsupported prefix 409
    upd_payload = CalendarEventUpdateRequest(notes="Updated", clear_assignee=True)
    for ev_id in ("hearing:1", "task:1", "deadline:1"):
        with pytest.raises(HTTPException) as e_u404:
            calendar_enhanced.update_calendar_event(
                _NoneSession(), context=ctx, event_id=ev_id, payload=upd_payload  # type: ignore[arg-type]
            )
        assert e_u404.value.status_code == 404

    class _IpScopedSession:
        def scalar(self, _stmt):
            return SimpleNamespace(id="r1", matter_id=None)

    for ev_id in ("hearing:1", "task:1", "deadline:1", "notice:1"):
        with pytest.raises(HTTPException) as e_u409:
            calendar_enhanced.update_calendar_event(
                _IpScopedSession(), context=ctx, event_id=ev_id, payload=upd_payload  # type: ignore[arg-type]
            )
        assert e_u409.value.status_code == 409

    # review_calendar_date_suggestion invalid ID, 404s, and unsupported prefix
    rev_req = CalendarDateSuggestionReviewRequest(action="reject", reason="Not relevant")
    with pytest.raises(HTTPException, match="Invalid suggestion"):
        calendar_enhanced.review_calendar_date_suggestion(
            _NoneSession(), context=ctx, suggestion_id="nocolon", payload=rev_req  # type: ignore[arg-type]
        )
    for sid in (
        "email:1",
        "hearing_suggestion:1",
        "compliance:1",
        "signal:1",
        "cause_list:1",
        "notice_doc:1",
    ):
        with pytest.raises(HTTPException) as e_r404:
            calendar_enhanced.review_calendar_date_suggestion(
                _NoneSession(), context=ctx, suggestion_id=sid, payload=rev_req  # type: ignore[arg-type]
            )
        assert e_r404.value.status_code == 404
    with pytest.raises(HTTPException) as e_badpref:
        calendar_enhanced.review_calendar_date_suggestion(
            _NoneSession(), context=ctx, suggestion_id="other:1", payload=rev_req  # type: ignore[arg-type]
        )
    assert e_badpref.value.status_code == 400
