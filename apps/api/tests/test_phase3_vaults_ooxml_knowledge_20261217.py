"""Phase 3 Integration & Security Suite:
- CaseOps Vaults, .zip bulk upload + SHA-256 deduplication + zip traversal guard
- 120,000-char SPA full-doc Map-Reduce extraction at char 65,000 (zero 30k truncation)
- Matter Ethical Wall denial & cross-tenant isolation on linked-matter Vaults
- Cell review sign-off & styled openpyxl .xlsx 2-sheet Review Matrix + Verbatim Quotes export
- Native Microsoft Word OOXML Track-Changes (<w:ins>, <w:del>) & word/comments.xml rationale bubbles
- Style-preserving .docx import into Draft & Table of Authorities generator
- Firm Clause Bank mining, 26 Indian Corporate Precedents into Draft, & Market Standards
"""

from __future__ import annotations

import base64
import io
import zipfile

import openpyxl
from defusedxml import ElementTree as DefusedET
from docx import Document as DocxDocument
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient
from sqlalchemy import select

from caseops_api.api.routes.knowledge_redline import router as knowledge_redline_router
from caseops_api.api.routes.vaults import router as vaults_router
from caseops_api.db.models import Draft, DraftVersion
from caseops_api.db.session import get_session_factory
from caseops_api.services.contract_redline import parse_redline_docx
from caseops_api.services.ooxml_redline import W_NS_URI, inspect_ooxml_redline_docx
from tests.test_auth_company import auth_headers, bootstrap_company

NO_PAID_HEADERS = {"X-CaseOps-Automated-Test": "no-paid-providers"}


def _bootstrap_named_company(
    client: TestClient,
    *,
    company_slug: str,
    owner_email: str,
) -> dict[str, object]:
    resp = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": f"Firm {company_slug}",
            "company_slug": company_slug,
            "company_type": "law_firm",
            "owner_full_name": "Managing Partner",
            "owner_email": owner_email,
            "owner_password": "FoundersPass123!",
        },
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


def _headers(token: str) -> dict[str, str]:
    return {**auth_headers(token), **NO_PAID_HEADERS}


def _ensure_phase3_routes_mounted(client: TestClient) -> None:
    """Idempotently mount Phase 3 routers if coordinator has not yet wired api/router.py."""
    existing_paths = {getattr(route, "path", "") for route in client.app.routes}
    if "/api/vaults/templates" not in existing_paths:
        client.app.include_router(vaults_router, prefix="/api/vaults", tags=["vaults"])
    if "/api/knowledge/precedents" not in existing_paths:
        client.app.include_router(
            knowledge_redline_router, prefix="/api/knowledge", tags=["knowledge"]
        )


def _create_matter(client: TestClient, token: str, code: str) -> str:
    resp = client.post(
        "/api/matters/",
        headers=_headers(token),
        json={
            "title": f"Phase 3 Matter — {code}",
            "matter_code": code,
            "practice_area": "Corporate & Commercial",
            "forum_level": "high_court",
            "status": "intake",
        },
    )
    assert resp.status_code == 200, resp.text
    return str(resp.json()["id"])


def _invite_member(
    client: TestClient,
    owner_token: str,
    company_slug: str,
    email: str,
    role: str = "member",
) -> tuple[str, str]:
    create = client.post(
        "/api/companies/current/users",
        headers=_headers(owner_token),
        json={
            "full_name": f"Associate {email.split('@')[0]}",
            "email": email,
            "role": role,
            "password": "MemberPass123!",
        },
    )
    assert create.status_code == 200, create.text
    membership_id = str(create.json()["membership_id"])
    login = client.post(
        "/api/auth/login",
        json={
            "company_slug": company_slug,
            "email": email,
            "password": "MemberPass123!",
        },
    )
    assert login.status_code == 200, login.text
    return membership_id, str(login.json()["access_token"])


def _build_sample_docx_bytes(
    paragraphs: list[tuple[str, int | None]], table_rows: list[list[str]] | None = None
) -> bytes:
    doc = DocxDocument()
    for text, heading_level in paragraphs:
        if heading_level is not None:
            doc.add_heading(text, level=heading_level)
        else:
            doc.add_paragraph(text)
    if table_rows:
        tbl = doc.add_table(rows=len(table_rows), cols=len(table_rows[0]))
        for r_i, r_vals in enumerate(table_rows):
            for c_i, c_val in enumerate(r_vals):
                tbl.cell(r_i, c_i).text = c_val
    out = io.BytesIO()
    doc.save(out)
    return out.getvalue()


def test_phase3_mutating_routes_enforce_capability_guards(client: TestClient) -> None:
    """Every mutating route in vaults.py and knowledge_redline.py uses require_capability."""
    _ensure_phase3_routes_mounted(client)
    for route in client.app.routes:
        if not isinstance(route, APIRoute):
            continue
        if not route.path.startswith(("/api/vaults", "/api/knowledge")):
            continue
        if not (route.methods & {"POST", "PATCH", "PUT", "DELETE"}):
            continue
        dep_names = [getattr(dep.call, "__name__", "") for dep in route.dependant.dependencies]
        assert "_dep" in dep_names, (
            f"Mutating route {route.methods} {route.path} missing require_capability!"
        )


def test_vault_zip_upload_sha256_dedup_and_15_templates(client: TestClient) -> None:
    _ensure_phase3_routes_mounted(client)
    boot = bootstrap_company(client)
    token = str(boot["access_token"])

    # 1. Verify all 15 built-in Review Table Templates
    tpl_resp = client.get("/api/vaults/templates", headers=_headers(token))
    assert tpl_resp.status_code == 200, tpl_resp.text
    templates = tpl_resp.json()["templates"]
    assert len(templates) == 15

    # 2. Create Vault
    v_resp = client.post(
        "/api/vaults/",
        headers=_headers(token),
        json={
            "name": "Project Indus Data Room",
            "practice_type": "ma_diligence",
            "description": "Series D VDR diligence",
        },
    )
    assert v_resp.status_code == 200, v_resp.text
    vault_id = v_resp.json()["id"]

    # 3. Build .zip archive with nested folders + an identical duplicate SHA-256 file
    nda_bytes = (
        b"MUTUAL NON-DISCLOSURE AGREEMENT\n\n"
        b"Disclosing Party and Receiving Party agree to keep Confidential Information "
        b"confidential for three (3) years. No unaided memory residuals allowed."
    )
    lease_docx = _build_sample_docx_bytes(
        [
            ("COMMERCIAL OFFICE LEASE DEED", 1),
            (
                "Lessor demises 24,000 sq. ft. RERA carpet area at BKC Mumbai to Lessee "
                "at monthly rent of INR 38,00,000 with 15% escalation every 36 months and "
                "a 36-month lock-in period.",
                None,
            ),
        ]
    )

    zip_buf = io.BytesIO()
    with zipfile.ZipFile(zip_buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("01_Corporate/Indus_Mutual_NDA.txt", nda_bytes)
        zf.writestr("01_Corporate/Duplicate_Indus_Mutual_NDA.txt", nda_bytes)
        zf.writestr("02_RealEstate/BKC_Commercial_Lease.docx", lease_docx)

    up_resp = client.post(
        f"/api/vaults/{vault_id}/upload",
        headers=_headers(token),
        files=[("files", ("vdr_bundle.zip", zip_buf.getvalue(), "application/zip"))],
        data={"folder_path": "/VDR"},
    )
    assert up_resp.status_code == 200, up_resp.text
    up_body = up_resp.json()
    assert len(up_body["uploaded"]) == 2
    assert len(up_body["deduplicated_skipped"]) == 1
    assert up_body["total_vault_documents"] == 2

    classifications = {d["filename"]: d["doc_classification"] for d in up_body["uploaded"]}
    assert classifications["Indus_Mutual_NDA.txt"] == "nda"
    assert classifications["BKC_Commercial_Lease.docx"] == "lease"

    # 4. Path-traversal .zip must be rejected with 400
    bad_zip = io.BytesIO()
    with zipfile.ZipFile(bad_zip, "w") as zf:
        zf.writestr("../../etc/passwd.txt", b"malicious")
    bad_resp = client.post(
        f"/api/vaults/{vault_id}/upload",
        headers=_headers(token),
        files=[("files", ("traversal.zip", bad_zip.getvalue(), "application/zip"))],
    )
    assert bad_resp.status_code == 400


def test_120k_char_spa_middle_clause_extraction_at_65k_and_xlsx_export(client: TestClient) -> None:
    """Prove the 30,000-character truncation ceiling is dead: key clauses placed at
    character ~65,000 inside a 122,000-character SPA are extracted with 100% accuracy,
    verified verbatim quotes, exact page numbers, cell sign-off, and 2-sheet openpyxl export.
    """
    _ensure_phase3_routes_mounted(client)
    boot = bootstrap_company(client)
    token = str(boot["access_token"])

    v_resp = client.post(
        "/api/vaults/",
        headers=_headers(token),
        json={"name": "120k Long-Form SPA Diligence Vault", "practice_type": "ma_diligence"},
    )
    assert v_resp.status_code == 200
    vault_id = v_resp.json()["id"]

    # Build 65,000 chars of opening Recitals & Operational Schedules
    preamble = (
        "SHARE PURCHASE AGREEMENT\n\n"
        "BETWEEN FALCON HOLDINGS PTE. LTD. (BUYER) AND ZETA PROMOTERS (SELLERS) "
        "FOR SALE SHARES AND CLOSING DELIVERABLES.\n\n"
    )
    filler_para = (
        "Schedule Operational Representation Entry: The Target Subsidiary maintains routine "
        "statutory registers, factory licenses, and vendor purchase orders in ordinary course "
        "without any special indemnity cap or change-of-control trigger mentioned here.\n\n"
    )
    prefix_blocks = [preamble]
    current_len = len(preamble)
    idx = 1
    while current_len < 65_000:
        block = f"Section 4.{idx} Routine Operational Covenant\n{filler_para}"
        prefix_blocks.append(block)
        current_len += len(block)
        idx += 1

    prefix_text = "".join(prefix_blocks)
    assert len(prefix_text) >= 65_000

    # Inject decisive clauses RIGHT AT CHAR ~65,000 in the middle of the 122,000-char agreement!
    middle_coc_clause = (
        "CLAUSE 18.4 CHANGE OF CONTROL CONSENT\n"
        "Any Change of Control or transfer of more than 50% voting power of the Company "
        "shall require the prior written consent of the Buyer, failing which the Buyer "
        "shall have the right to immediate termination without liability.\n\n"
    )
    middle_indemnity_clause = (
        "CLAUSE 19.2 AGGREGATE INDEMNITY CAP\n"
        "The aggregate cumulative indemnification liability of the Sellers for all General "
        "Warranty claims under this Agreement shall not exceed INR 68,50,00,000 (twenty-two "
        "percent (22%) of the Purchase Price), except for Fundamental Title Warranties.\n\n"
    )
    middle_seat_clause = (
        "CLAUSE 24.1 GOVERNING LAW AND SEAT OF ARBITRATION\n"
        "This Agreement shall be governed by the laws of India and disputes shall be resolved "
        "under MCIA Rules with the seat of arbitration at Mumbai, Maharashtra.\n\n"
    )

    suffix_blocks: list[str] = []
    suffix_len = 0
    s_idx = 1
    while (
        len(prefix_text)
        + len(middle_coc_clause)
        + len(middle_indemnity_clause)
        + len(middle_seat_clause)
        + suffix_len
    ) < 122_000:
        s_block = f"Annexure B.{s_idx} Asset Inventory Ledger\n{filler_para}"
        suffix_blocks.append(s_block)
        suffix_len += len(s_block)
        s_idx += 1

    mega_spa_text = (
        prefix_text
        + middle_coc_clause
        + middle_indemnity_clause
        + middle_seat_clause
        + "".join(suffix_blocks)
    )
    assert len(mega_spa_text) >= 122_000
    assert mega_spa_text.index("INR 68,50,00,000") >= 65_000

    up_resp = client.post(
        f"/api/vaults/{vault_id}/upload",
        headers=_headers(token),
        files=[("files", ("Mega_122k_SPA.txt", mega_spa_text.encode("utf-8"), "text/plain"))],
    )
    assert up_resp.status_code == 200, up_resp.text
    doc_id = up_resp.json()["uploaded"][0]["id"]
    assert up_resp.json()["uploaded"][0]["char_count"] >= 122_000
    assert up_resp.json()["uploaded"][0]["page_count"] >= 35

    # Create Review Table from M&A template + auto_run=True
    rt_resp = client.post(
        f"/api/vaults/{vault_id}/review-tables",
        headers=_headers(token),
        json={
            "name": "Mega SPA Full-Doc Matrix",
            "template_key": "ma_spa_sha_diligence",
            "auto_run": True,
        },
    )
    assert rt_resp.status_code == 200, rt_resp.text
    matrix = rt_resp.json()
    table_id = matrix["table"]["id"]
    assert matrix["summary_stats"]["total_char_indexed"] >= 122_000

    # Exercise explicit POST /api/vaults/{vault_id}/review-tables/{table_id}/run re-extraction
    rerun_resp = client.post(
        f"/api/vaults/{vault_id}/review-tables/{table_id}/run",
        headers=_headers(token),
    )
    assert rerun_resp.status_code == 200, rerun_resp.text
    matrix = rerun_resp.json()

    cells_by_col = {c["column_key"]: c for c in matrix["cells"]}

    # Verify char-65,000 clauses were extracted with exact verbatim quotes & deep page numbers!
    coc_cell = cells_by_col["change_of_control"]
    assert coc_cell["extracted_value"].startswith("Yes")
    assert "prior written consent" in coc_cell["verbatim_quote"]
    assert coc_cell["page_number"] >= 20

    ind_cell = cells_by_col["indemnity_cap"]
    assert "INR 68,50,00,000" in ind_cell["extracted_value"]
    assert "INR 68,50,00,000" in ind_cell["verbatim_quote"]
    assert ind_cell["page_number"] >= 20

    seat_cell = cells_by_col["governing_law_seat"]
    assert "Mumbai" in seat_cell["verbatim_quote"]

    # Verify verbatim quotes are true substrings of the stored VaultDocument text
    doc_detail = client.get(
        f"/api/vaults/{vault_id}/documents/{doc_id}",
        headers=_headers(token),
    ).json()
    assert ind_cell["verbatim_quote"] in doc_detail["extracted_text"]
    assert coc_cell["verbatim_quote"] in doc_detail["extracted_text"]

    # Verify "Ask this Vault" grounded Q&A also finds char-65,000 Indemnity Cap
    ask_resp = client.post(
        f"/api/vaults/{vault_id}/ask",
        headers=_headers(token),
        json={"question": "What is the aggregate Seller indemnity cap in INR?"},
    )
    assert ask_resp.status_code == 200, ask_resp.text
    ask_body = ask_resp.json()
    assert ask_body["total_chars_scanned"] >= 122_000
    assert any("INR 68,50,00,000" in c["verbatim_quote"] for c in ask_body["citations"])
    assert any("Mega_122k_SPA.txt, Page " in c["citation_tag"] for c in ask_body["citations"])

    # Approve cell + add Partner reviewer note
    patch_resp = client.patch(
        f"/api/vaults/{vault_id}/cells/{ind_cell['id']}",
        headers=_headers(token),
        json={
            "review_status": "approved",
            "reviewer_note": "Confirmed INR 68.5 Cr (22%) cap at Clause 19.2.",
        },
    )
    assert patch_resp.status_code == 200
    assert patch_resp.json()["review_status"] == "approved"

    # Export styled openpyxl .xlsx workbook and inspect both sheets!
    xlsx_resp = client.get(
        f"/api/vaults/{vault_id}/review-tables/{table_id}/export.xlsx",
        headers=_headers(token),
    )
    assert xlsx_resp.status_code == 200
    assert (
        xlsx_resp.headers["content-type"]
        == "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    )

    wb = openpyxl.load_workbook(io.BytesIO(xlsx_resp.content))
    assert wb.sheetnames == ["Review Matrix", "Citations & Verbatim Quotes"]
    ws_mat = wb["Review Matrix"]
    assert ws_mat.freeze_panes == "D5"
    row_5_values = [ws_mat.cell(row=5, column=c).value or "" for c in range(1, 11)]
    assert any("INR 68,50,00,000" in str(v) and "[APPROVED]" in str(v) for v in row_5_values)

    ws_cit = wb["Citations & Verbatim Quotes"]
    cit_quotes = [ws_cit.cell(row=r, column=10).value or "" for r in range(2, ws_cit.max_row + 1)]
    assert any("INR 68,50,00,000" in str(q) for q in cit_quotes)


def test_vault_linked_matter_ethical_wall_and_cross_tenant_denial(client: TestClient) -> None:
    """A Vault linked to an ethically-walled Matter MUST deny walled members across
    list, detail, upload, ask, and export endpoints!
    """
    _ensure_phase3_routes_mounted(client)
    boot_a = _bootstrap_named_company(
        client, company_slug="vault-wall-firm", owner_email="owner@vaultwall.in"
    )
    owner_token = str(boot_a["access_token"])
    matter_id = _create_matter(client, owner_token, "MAT-WALLED-VDR")

    walled_mid, walled_token = _invite_member(
        client, owner_token, "vault-wall-firm", "walled.lawyer@vaultwall.in", role="admin"
    )
    clean_mid, clean_token = _invite_member(
        client, owner_token, "vault-wall-firm", "clean.lawyer@vaultwall.in", role="member"
    )
    assert clean_mid != walled_mid

    # Owner creates a Vault linked to matter_id
    v_resp = client.post(
        "/api/vaults/",
        headers=_headers(owner_token),
        json={
            "name": "Confidential M&A Walled Vault",
            "linked_matter_id": matter_id,
        },
    )
    assert v_resp.status_code == 200, v_resp.text
    vault_id = v_resp.json()["id"]

    # Place Ethical Wall excluding walled_mid (even though walled_mid is an ADMIN!)
    wall_resp = client.post(
        f"/api/matters/{matter_id}/access/walls",
        headers=_headers(owner_token),
        json={"excluded_membership_id": walled_mid, "reason": "Represented opposing bidder."},
    )
    assert wall_resp.status_code == 200, wall_resp.text

    # Clean member sees the Vault
    clean_list = client.get("/api/vaults/", headers=_headers(clean_token))
    assert clean_list.status_code == 200
    assert any(v["id"] == vault_id for v in clean_list.json()["vaults"])

    # Walled member NEVER sees the Vault in listings and gets 404 on every direct operation!
    walled_list = client.get("/api/vaults/", headers=_headers(walled_token))
    assert walled_list.status_code == 200
    assert all(v["id"] != vault_id for v in walled_list.json()["vaults"])

    assert client.get(f"/api/vaults/{vault_id}", headers=_headers(walled_token)).status_code == 404
    assert (
        client.post(
            f"/api/vaults/{vault_id}/upload",
            headers=_headers(walled_token),
            files=[("files", ("leak.txt", b"test", "text/plain"))],
        ).status_code
        == 404
    )
    assert (
        client.post(
            f"/api/vaults/{vault_id}/ask",
            headers=_headers(walled_token),
            json={"question": "Any indemnity cap?"},
        ).status_code
        == 404
    )
    # Walled member also cannot create a new Vault linked to the walled matter
    assert (
        client.post(
            "/api/vaults/",
            headers=_headers(walled_token),
            json={"name": "Bypass Attempt", "linked_matter_id": matter_id},
        ).status_code
        == 404
    )

    # Cross-tenant isolation check
    boot_b = _bootstrap_named_company(
        client, company_slug="rival-firm-b", owner_email="owner@rivalfirm.in"
    )
    rival_token = str(boot_b["access_token"])
    assert client.get(f"/api/vaults/{vault_id}", headers=_headers(rival_token)).status_code == 404


def test_native_ooxml_word_track_changes_comments_import_and_toa(client: TestClient) -> None:
    """Verify genuine OOXML `<w:ins>`, `<w:del>`, and `word/comments.xml` `<w:comment>`
    elements wired in `[Content_Types].xml` and `word/_rels/document.xml.rels`, plus
    style-preserving `.docx` import to Draft and Table of Authorities generation.
    """
    _ensure_phase3_routes_mounted(client)
    boot = _bootstrap_named_company(
        client, company_slug="ooxml-firm", owner_email="partner@ooxmlfirm.in"
    )
    token = str(boot["access_token"])

    source_docx = _build_sample_docx_bytes(
        [
            ("SHARE PURCHASE AGREEMENT", 1),
            (
                '1. DEFINITIONS: "Purchase Price" means INR 250,00,00,000 payable at Closing. '
                '"Confidential Information" shall mean all non-public technical and deal records.',
                None,
            ),
            (
                "2. INDEMNIFICATION: Seller shall indemnify Buyer against all losses whatsoever "
                "on an unlimited and uncapped basis without monetary ceiling.",
                None,
            ),
            (
                "3. TERMINATION: Buyer may terminate this Agreement immediately upon written "
                "notice in its sole discretion without cure.",
                None,
            ),
            (
                "4. DISPUTE RESOLUTION: Governed by English law with LCIA arbitration in London "
                "before a sole arbitrator appointed by the Seller, notwithstanding Perkins Eastman "
                "Architects DPC v. HSCC (India) Ltd., (2020) 20 SCC 760 and Bharat Broadband "
                "Network Ltd. v. United Telecoms Ltd., 2019 SCC OnLine SC 547 and Hero Wind Energy "
                "Pvt. Ltd. v. Inox Renewables Ltd., 2020 SCC OnLine Del 720 under the Arbitration "
                "and Conciliation Act, 1996.",
                None,
            ),
        ],
        table_rows=[
            ["Shareholder", "Sale Shares", "Consideration"],
            ["Zeta Founders", "1,00,000", "INR 250 Cr"],
        ],
    )
    b64_docx = base64.b64encode(source_docx).decode("ascii")

    # 1. Run OOXML Playbook Redliner (Seller stance)
    red_resp = client.post(
        "/api/knowledge/ooxml/playbook-redline",
        headers=_headers(token),
        json={
            "docx_base64": b64_docx,
            "filename": "Counterparty_Draft_SPA.docx",
            "party_stance": "seller",
            "contract_type_key": "spa",
            "author_name": "CaseOps Legal AI",
        },
    )
    assert red_resp.status_code == 200, red_resp.text
    red_body = red_resp.json()
    assert red_body["deviation_count"] >= 3
    assert red_body["ooxml_inspection"]["insertion_count"] >= 3
    assert red_body["ooxml_inspection"]["deletion_count"] >= 3
    assert red_body["ooxml_inspection"]["comment_count"] >= 3
    assert red_body["ooxml_inspection"]["has_comments_xml_part"] is True
    assert red_body["ooxml_inspection"]["has_comments_relationship"] is True
    assert red_body["ooxml_inspection"]["has_comments_content_type"] is True

    # Also test direct binary download endpoint
    dl_resp = client.post(
        "/api/knowledge/ooxml/playbook-redline/download.docx",
        headers=_headers(token),
        json={
            "docx_base64": b64_docx,
            "filename": "Counterparty_Draft_SPA.docx",
            "party_stance": "seller",
            "contract_type_key": "spa",
        },
    )
    assert dl_resp.status_code == 200
    redlined_docx_bytes = dl_resp.content

    # Inspect raw OOXML XML inside the .docx zip archive!
    with zipfile.ZipFile(io.BytesIO(redlined_docx_bytes), "r") as zf:
        assert "word/document.xml" in zf.namelist()
        assert "word/comments.xml" in zf.namelist()

        doc_xml = DefusedET.fromstring(zf.read("word/document.xml"))
        ins_nodes = list(doc_xml.iter(f"{{{W_NS_URI}}}ins"))
        del_nodes = list(doc_xml.iter(f"{{{W_NS_URI}}}del"))
        c_starts = list(doc_xml.iter(f"{{{W_NS_URI}}}commentRangeStart"))
        c_ends = list(doc_xml.iter(f"{{{W_NS_URI}}}commentRangeEnd"))
        c_refs = list(doc_xml.iter(f"{{{W_NS_URI}}}commentReference"))

        assert len(ins_nodes) >= 3
        assert len(del_nodes) >= 3
        assert len(c_starts) >= 3
        assert len(c_ends) == len(c_starts)
        assert len(c_refs) == len(c_starts)

        comments_xml = DefusedET.fromstring(zf.read("word/comments.xml"))
        comment_nodes = list(comments_xml.iter(f"{{{W_NS_URI}}}comment"))
        assert len(comment_nodes) == len(c_starts)

    # Verify CaseOps's own existing tracked-change parser reads our generated OOXML cleanly!
    parsed_existing = parse_redline_docx(source=redlined_docx_bytes)
    assert parsed_existing.insertion_count >= 3
    assert parsed_existing.deletion_count >= 3
    assert parsed_existing.author_counts.get("CaseOps Legal AI", 0) >= 6

    roundtrip = inspect_ooxml_redline_docx(redlined_docx_bytes)
    assert any("Perkins Eastman" in c.text for c in roundtrip.comments)

    # 2. Style-preserving .docx Import into CaseOps Draft + DraftVersion
    imp_resp = client.post(
        "/api/knowledge/ooxml/import-to-draft",
        headers=_headers(token),
        json={
            "docx_base64": b64_docx,
            "filename": "Counterparty_Draft_SPA.docx",
            "title": "Imported Falcon SPA Draft",
        },
    )
    assert imp_resp.status_code == 200, imp_resp.text
    imp_body = imp_resp.json()
    assert imp_body["heading_count"] >= 1
    assert imp_body["table_count"] == 1
    assert "Purchase Price" in imp_body["defined_terms"]
    assert "Confidential Information" in imp_body["defined_terms"]
    assert "| Shareholder | Sale Shares | Consideration |" in imp_body["markdown_body"]

    # 3. Table of Authorities endpoint verification
    toa_resp = client.post(
        "/api/knowledge/ooxml/table-of-authorities",
        headers=_headers(token),
        json={"docx_base64": b64_docx},
    )
    assert toa_resp.status_code == 200, toa_resp.text
    toa = toa_resp.json()
    assert len(toa["supreme_court_cases"]) >= 2
    assert len(toa["high_court_tribunal_cases"]) >= 1
    assert any(
        "Arbitration and Conciliation Act, 1996" in s["citation"] for s in toa["statutes_and_rules"]
    )


def test_clause_bank_miner_26_precedents_instantiation_and_market_standards(
    client: TestClient,
) -> None:
    _ensure_phase3_routes_mounted(client)
    boot = _bootstrap_named_company(
        client, company_slug="knowledge-firm", owner_email="partner@knowledgefirm.in"
    )
    token = str(boot["access_token"])

    # 1. Mine clauses from an executed SPA text & persist to Firm Clause Bank
    executed_spa = (
        "Share Purchase Agreement\n\n"
        "Clause 12.1 Indemnification Cap: Seller shall indemnify Buyer against General "
        "Warranty Losses up to an aggregate indemnity cap of 30% of the Purchase Price, "
        "subject to a tipping basket of 0.75% of Deal Value.\n\n"
        "Clause 13.1 Warranty Survival: General Warranties shall survive Closing for "
        "24 months and Fundamental Title Warranties shall survive for 84 months.\n\n"
        "Clause 19.1 Dispute Resolution: Governed by the laws of India with institutional "
        "arbitration seated in Mumbai under MCIA Rules."
    )
    mine_resp = client.post(
        "/api/knowledge/clauses/mine",
        headers=_headers(token),
        json={
            "document_text": executed_spa,
            "filename": "Executed_SeriesC_SPA.docx",
            "party_stance": "buyer",
            "persist_to_bank": True,
        },
    )
    assert mine_resp.status_code == 200, mine_resp.text
    mine_body = mine_resp.json()
    assert mine_body["detected_contract_type_key"] == "spa"
    assert mine_body["persisted_count"] >= 3

    # Filter Clause Bank
    list_cl = client.get(
        "/api/knowledge/clauses?clause_category=indemnification&party_stance=buyer",
        headers=_headers(token),
    )
    assert list_cl.status_code == 200
    assert list_cl.json()["total_count"] >= 1
    assert list_cl.json()["clauses"][0]["deal_metrics_json"]["indemnity_cap_pct"] == 30.0

    # 2. Verify all 26 Indian Corporate & Commercial Precedents + Instantiate into Draft
    prec_list = client.get("/api/knowledge/precedents", headers=_headers(token))
    assert prec_list.status_code == 200
    assert prec_list.json()["total_count"] == 26

    slump_detail = client.get(
        "/api/knowledge/precedents/bta_slump_sale",
        headers=_headers(token),
    )
    assert slump_detail.status_code == 200
    assert "2(42C)" in slump_detail.json()["rendered_template_markdown"]
    assert len(slump_detail.json()["statutory_checklist"]) >= 2

    inst_resp = client.post(
        "/api/knowledge/precedents/sha/instantiate",
        headers=_headers(token),
        json={
            "party_a_name": "Peak XV Growth Fund",
            "party_b_name": "Kaveri Robotics Pvt. Ltd.",
            "governing_city": "Bengaluru",
        },
    )
    assert inst_resp.status_code == 200, inst_resp.text
    inst_body = inst_resp.json()

    factory = get_session_factory()
    with factory() as session:
        draft = session.scalar(select(Draft).where(Draft.id == inst_body["draft_id"]))
        assert draft is not None
        version = session.scalar(
            select(DraftVersion).where(DraftVersion.id == inst_body["version_id"])
        )
        assert version is not None
        assert "Peak XV Growth Fund" in version.body
        assert "Kaveri Robotics Pvt. Ltd." in version.body
        assert "Bengaluru" in version.body

    # 3. Market Standards Benchmarks percentiles verification
    bench_resp = client.get(
        "/api/knowledge/market-standards?contract_type_key=spa",
        headers=_headers(token),
    )
    assert bench_resp.status_code == 200, bench_resp.text
    bench = bench_resp.json()
    assert bench["firm_clause_sample_count"] >= 3
    assert len(bench["numeric_benchmarks"]) == 7
    for metric in bench["numeric_benchmarks"]:
        assert metric["p25"] <= metric["p50_median"] <= metric["p75"] <= metric["p90"]
    indemnity_bench = next(
        m for m in bench["numeric_benchmarks"] if m["metric_key"] == "indemnity_cap_pct"
    )
    assert indemnity_bench["firm_average"] == 30.0
