"""Phase 1 (2026-12-17): Hybrid Assistant, SSE Streaming, Ephemeral Files & PDF Page Citations."""

from __future__ import annotations

import hashlib
import io
import json
from datetime import UTC, date, datetime
from uuid import uuid4

from fastapi.testclient import TestClient
from sqlalchemy import func, select

from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    AuthorityDocument,
    AuthorityDocumentChunk,
    BillingSubscription,
    EthicalWall,
    MatterAttachment,
    MatterAttachmentChunk,
    MatterStatuteReference,
    Statute,
    StatuteSection,
)
from caseops_api.db.session import get_session_factory
from caseops_api.schemas.workspace_assistant import AssistantTurnRecord
from caseops_api.services import workspace_assistant as assistant_service
from caseops_api.services.document_processing import (
    extract_pdf_pages_and_text,
    infer_page_number_from_chunk,
    parse_attachment,
)
from caseops_api.services.document_storage import persist_matter_attachment
from caseops_api.services.llm_types import LLMCompletion
from caseops_api.services.private_retrieval_jobs import rebuild_private_index
from tests.test_auth_company import auth_headers, bootstrap_company


def _build_multipage_pdf(*pages: str) -> bytes:
    """Construct a valid multi-page PDF readable by pdfminer and pdfium."""
    objects = [b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
    page_ids: list[int] = []
    for source in pages:
        escaped = source.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
        stream_body = f"BT /F1 12 Tf 72 720 Td ({escaped}) Tj ET".encode("ascii")
        objects.append(
            b"<< /Length "
            + str(len(stream_body)).encode("ascii")
            + b" >>\nstream\n"
            + stream_body
            + b"\nendstream"
        )
        content_id = len(objects)
        objects.append(
            (
                "<< /Type /Page /Parent PARENT /MediaBox [0 0 612 792] "
                f"/Resources << /Font << /F1 1 0 R >> >> /Contents {content_id} 0 R >>"
            ).encode("ascii")
        )
        page_ids.append(len(objects))
    parent_id = len(objects) + 1
    for page_id in page_ids:
        objects[page_id - 1] = objects[page_id - 1].replace(
            b"PARENT", f"{parent_id} 0 R".encode("ascii")
        )
    kids = " ".join(f"{pid} 0 R" for pid in page_ids)
    objects.append(f"<< /Type /Pages /Count {len(pages)} /Kids [{kids}] >>".encode("ascii"))
    objects.append(f"<< /Type /Catalog /Pages {parent_id} 0 R >>".encode("ascii"))
    buf = bytearray(b"%PDF-1.5\n")
    offsets = [0]
    for obj_num, payload in enumerate(objects, start=1):
        offsets.append(len(buf))
        buf.extend(f"{obj_num} 0 obj\n".encode("ascii") + payload + b"\nendobj\n")
    xref_pos = len(buf)
    buf.extend(f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode("ascii"))
    for off in offsets[1:]:
        buf.extend(f"{off:010d} 00000 n \n".encode("ascii"))
    buf.extend(
        (
            f"trailer\n<< /Size {len(objects) + 1} /Root {len(objects)} 0 R >>\n"
            f"startxref\n{xref_pos}\n%%EOF\n"
        ).encode("ascii")
    )
    return bytes(buf)


def _activate_private_retrieval(monkeypatch, *, company_id: str) -> None:
    monkeypatch.setenv("CASEOPS_IP_ROLLOUT_WORKSPACE_CORE", "true")
    get_settings.cache_clear()
    with get_session_factory()() as session:
        subscription = session.scalar(
            select(BillingSubscription)
            .where(BillingSubscription.company_id == company_id)
            .order_by(BillingSubscription.created_at.desc())
        )
        if subscription is None:
            subscription = BillingSubscription(
                company_id=company_id,
                status="manual_active",
                segment="law_firm",
                source="phase1-hybrid-test",
                externally_billable=False,
                entitlement_overrides_json={"ip_workspace": True},
            )
            session.add(subscription)
        else:
            overrides = dict(subscription.entitlement_overrides_json or {})
            overrides["ip_workspace"] = True
            subscription.entitlement_overrides_json = overrides
        session.commit()


def _enable_assistant(client: TestClient, token: str, *, enabled: bool = True) -> None:
    current = client.get("/api/admin/tenant-ai-policy", headers=auth_headers(token))
    assert current.status_code == 200, current.text
    body = current.json()
    version = body.get("policy_version") or body.get("version") or 1
    response = client.patch(
        "/api/admin/tenant-ai-policy",
        headers=auth_headers(token),
        json={
            "workspace_assistant_enabled": enabled,
            "assistant_retention_days": 45,
            "allowed_models_assistant": ["caseops-mock-1"],
            "expected_version": version,
        },
    )
    assert response.status_code == 200, response.text


def _seed_verified_statute_and_authority(matter_id: str | None = None) -> tuple[str, str, str]:
    """Seed one verified selectable StatuteSection and one verified AuthorityDocument."""
    now = datetime.now(UTC)
    suffix = uuid4().hex[:8]
    statute_id = f"statute-nia-1881-{suffix}"
    section_text = (
        "Where any cheque drawn by a person on an account maintained by him with a banker "
        "for payment of any amount of money to another person from out of that account for "
        "the discharge, in whole or in part, of any debt or other liability, is returned by "
        "the bank unpaid for insufficiency of funds, such person shall be deemed to have "
        "committed an offence under Section 138."
    )
    section_sha = hashlib.sha256(section_text.encode("utf-8")).hexdigest()

    authority_body = (
        "In Dashrath Rupsingh Rathod v State of Maharashtra, the Supreme Court held that "
        "dishonour of a cheque under Section 138 of the Negotiable Instruments Act requires "
        "presentation within validity, a statutory demand notice within thirty days of receipt "
        "of bank return memo, and failure of the drawer to make payment within fifteen days "
        "of receipt of the statutory demand notice. "
        + ("Jurisdiction and territorial venue principles under Section 138 NI Act apply. " * 45)
    )
    authority_sha = hashlib.sha256(authority_body.encode("utf-8")).hexdigest()

    factory = get_session_factory()
    with factory() as session:
        statute = Statute(
            id=statute_id,
            short_name=f"NIA-{suffix}",
            long_name="Negotiable Instruments Act, 1881",
            enacted_year=1881,
            jurisdiction="India",
            source_url="https://www.indiacode.gov.in/handle/123456789/2189",
            issuing_body="Parliament of India",
            source_category="statute",
            source_status="verified",
            legal_status="enacted",
            verification_status="verified_official",
            source_retrieved_at=now,
            source_sha256=section_sha,
            exact_source_version="1881-26-v1",
            history_status="current",
            source_policy_json={"official": True},
            is_active=True,
        )
        session.add(statute)
        session.flush()

        section = StatuteSection(
            statute_id=statute.id,
            section_number="138",
            section_label="Dishonour of cheque for insufficiency, etc., of funds in the account",
            section_text=section_text,
            section_text_source="indiacode",
            section_text_fetched_at=now,
            is_provisional=False,
            verification_status="verified_official",
            source_sha256=section_sha,
            source_publisher="India Code",
            issuing_body="Ministry of Law and Justice",
            source_category="statute",
            source_status="verified",
            legal_status="enacted",
            amendment_metadata_json={},
            history_status="current",
            exact_source_version="1881-26-s138",
            source_locator_type="section_deep_link",
            source_policy_json={"official": True},
            link_health_status="available",
            source_version=1,
            verified_at=now,
            section_url="https://www.indiacode.gov.in/show-data?actid=AC_CEN_2_33_00042_00042_1523271998701&sectionId=41763",
            ordinal=138,
            is_active=True,
        )
        session.add(section)
        session.flush()

        if matter_id is not None:
            session.add(
                MatterStatuteReference(
                    matter_id=matter_id,
                    section_id=section.id,
                    relevance="primary",
                )
            )

        authority = AuthorityDocument(
            source="ecourts-sc",
            adapter_name="supreme_court",
            court_name="Supreme Court of India",
            forum_level="supreme_court",
            document_type="judgment",
            title=f"Dashrath Rupsingh Rathod v State of Maharashtra ({suffix})",
            case_reference=f"(2014) 9 SCC 129 [{suffix}]",
            neutral_citation=f"2014 INSC 495 ({suffix})",
            decision_date=date(2014, 8, 1),
            canonical_key=f"sc-dashrath-rathod-138-{suffix}",
            source_reference="https://main.sci.gov.in/judgments/dashrath-138.pdf",
            content_hash=authority_sha,
            source_version="v1",
            source_access_state="available",
            legal_review_status="verified",
            summary=(
                "Supreme Court precedent explaining statutory ingredients of cheque dishonour "
                "offence and fifteen-day demand notice compliance under Section 138 of the "
                "Negotiable Instruments Act."
            ),
            document_text=authority_body,
            extracted_char_count=len(authority_body),
            language="en",
            sections_cited_json=json.dumps(["Section 138 Negotiable Instruments Act"]),
        )
        session.add(authority)
        session.flush()
        session.add(
            AuthorityDocumentChunk(
                authority_document_id=authority.id,
                chunk_index=0,
                content=authority_body,
                token_count=len(authority_body.split()),
            )
        )
        session.commit()
        return statute.id, section.id, authority.id


def _parse_sse_events(raw_body: str) -> list[tuple[str, dict]]:
    events: list[tuple[str, dict]] = []
    for block in raw_body.split("\n\n"):
        if not block.strip():
            continue
        event_name = "message"
        data_lines: list[str] = []
        for line in block.splitlines():
            if line.startswith("event:"):
                event_name = line.split(":", 1)[1].strip()
            elif line.startswith("data:"):
                data_lines.append(line.split(":", 1)[1].lstrip())
        if data_lines:
            events.append((event_name, json.loads("\n".join(data_lines))))
    return events


def test_multipage_pdf_chunking_page_inference_and_deep_link_citations(
    client: TestClient,
    monkeypatch,
) -> None:
    """GAP-03: Multi-page PDFs retain `[Page N]` markers and deep-link page citations."""
    assert infer_page_number_from_chunk("Plain unpaginated text paragraph", 2) is None
    assert infer_page_number_from_chunk("[Page 4] Indemnity cap is Rs. 50,00,000.", 0) == 4
    assert infer_page_number_from_chunk("\f\fThird page after two form feeds.") == 3

    pdf_bytes = _build_multipage_pdf(
        "Cover recitals between Aurora Textiles Ltd and Zenith Logistics.",
        "Clause 9 Payment schedule requires settlement within thirty days.",
        "Clause 24 Exclusive arbitration seated in Mumbai with Rs 75 lakh cap.",
    )
    _, _, page_count = extract_pdf_pages_and_text("First page\fSecond page\fThird page\f")
    assert page_count == 3

    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    company_id = str(boot["company"]["id"])
    _enable_assistant(client, token)
    _activate_private_retrieval(monkeypatch, company_id=company_id)

    matter = client.post(
        "/api/matters",
        headers=auth_headers(token),
        json={
            "matter_code": "PDF-DEEP-001",
            "title": "Aurora arbitration dispute",
            "practice_area": "Commercial Litigation",
            "forum_level": "high_court",
        },
    ).json()
    matter_id = matter["id"]
    attachment_id = str(uuid4())
    stored = persist_matter_attachment(
        company_id=company_id,
        matter_id=matter_id,
        attachment_id=attachment_id,
        filename="multipage-contract.pdf",
        stream=io.BytesIO(pdf_bytes),
    )
    parsed = parse_attachment(stored.storage_key, "application/pdf")
    assert parsed.status == "indexed"
    assert parsed.extracted_text is not None
    assert "[Page 1]" in parsed.extracted_text
    assert "[Page 2]" in parsed.extracted_text
    assert "[Page 3]" in parsed.extracted_text
    assert len(parsed.chunks) == 3
    inferred_pages = [infer_page_number_from_chunk(c, idx) for idx, c in enumerate(parsed.chunks)]
    assert inferred_pages == [1, 2, 3]

    factory = get_session_factory()
    with factory() as session:
        digest = hashlib.sha256(pdf_bytes).hexdigest()
        attachment = MatterAttachment(
            id=attachment_id,
            matter_id=matter_id,
            uploaded_by_membership_id=str(boot["membership"]["id"]),
            original_filename="multipage-contract.pdf",
            storage_key=stored.storage_key,
            content_type="application/pdf",
            size_bytes=len(pdf_bytes),
            sha256_hex=digest,
            document_type="contract",
            processing_status="indexed",
            extracted_char_count=len(parsed.extracted_text),
            extracted_text=parsed.extracted_text,
        )
        session.add(attachment)
        session.flush()
        for idx, chunk_body in enumerate(parsed.chunks):
            session.add(
                MatterAttachmentChunk(
                    attachment_id=attachment.id,
                    chunk_index=idx,
                    content=chunk_body,
                    token_count=len(chunk_body.split()),
                )
            )
        session.commit()
        rebuild_private_index(session, company_id=company_id, activate=True)
        session.commit()

    # Matter File Q&A populates page_number = 3 and `#page=3` on source_action.
    qa_resp = client.post(
        f"/api/ai/matters/{matter_id}/file-qa",
        headers=auth_headers(token),
        json={"question": "What does Clause 24 say about arbitration seated in Mumbai?"},
    )
    assert qa_resp.status_code == 200, qa_resp.text
    qa_body = qa_resp.json()
    assert qa_body["status"] == "answered"
    page_3_source = next(s for s in qa_body["sources"] if s["page_number"] == 3)
    assert "#page=3" in page_3_source["source_action"]["open_url"]

    # Workspace Assistant deep-links matter_document citation to /documents?attachment=...&page=3.
    assistant_session = client.post(
        "/api/workspace-assistant/sessions",
        headers=auth_headers(token),
        json={
            "title": "PDF page check",
            "scopes": [{"scope_type": "matter_document", "scope_id": attachment_id}],
        },
    ).json()
    ask_resp = client.post(
        f"/api/workspace-assistant/sessions/{assistant_session['id']}/ask",
        headers=auth_headers(token),
        json={
            "expected_version": assistant_session["version"],
            "question": "What is the arbitration seat and cap in Clause 24?",
        },
    )
    assert ask_resp.status_code == 200, ask_resp.text
    doc_citation = next(
        c
        for c in ask_resp.json()["assistant_turn"]["citations"]
        if c["source_type"] == "matter_document"
    )
    assert (
        doc_citation["source_url"]
        == f"/app/matters/{matter_id}/documents?attachment={attachment_id}&page=3"
    )
    assert "(p. 3)" in doc_citation["label"]

    opened = client.post(
        f"/api/workspace-assistant/sessions/{assistant_session['id']}"
        f"/citations/{doc_citation['id']}/open",
        headers=auth_headers(token),
    )
    assert opened.status_code == 200, opened.text
    assert (
        opened.json()["source_url"]
        == f"/app/matters/{matter_id}/documents?attachment={attachment_id}&page=3"
    )


def test_hybrid_legal_grounding_preserves_default_abstention_and_enforces_walls_and_quotes(
    client: TestClient,
    monkeypatch,
) -> None:
    """GAP-01: Default abstains on pure law; include_public_law=True grounds hybrid turns."""
    boot = bootstrap_company(client)
    owner_token = str(boot["access_token"])
    company_id = str(boot["company"]["id"])
    _enable_assistant(client, owner_token)

    matter = client.post(
        "/api/matters",
        headers=auth_headers(owner_token),
        json={
            "matter_code": "NI-138-HYB",
            "title": "Cheque dishonour recovery against Neptune Traders",
            "practice_area": "Negotiable Instruments",
            "forum_level": "lower_court",
            "description": (
                "Cheque No. 884120 for Rs. 12,50,000 returned unpaid for insufficiency "
                "of funds; statutory demand notice served on Neptune Traders."
            ),
        },
    ).json()
    matter_id = matter["id"]
    statute_id, _section_id, authority_id = _seed_verified_statute_and_authority(matter_id)

    assistant_session = client.post(
        "/api/workspace-assistant/sessions",
        headers=auth_headers(owner_token),
        json={
            "title": "NI 138 Hybrid Analysis",
            "scopes": [{"scope_type": "matter", "scope_id": matter_id}],
        },
    ).json()

    question = (
        "What is the legal position under Section 138 case law and Dashrath Rupsingh Rathod "
        "for the dishonoured cheque in this matter?"
    )

    # 1. Default include_public_law=False MUST abstain on legal propositions (legacy contract).
    default_resp = client.post(
        f"/api/workspace-assistant/sessions/{assistant_session['id']}/ask",
        headers=auth_headers(owner_token),
        json={
            "expected_version": assistant_session["version"],
            "question": question,
        },
    )
    assert default_resp.status_code == 200, default_resp.text
    default_body = default_resp.json()
    assert default_body["assistant_turn"]["status"] == "abstained"
    assert default_body["assistant_turn"]["citations"] == []
    assistant_session = default_body["session"]

    # 2. include_public_law=True synthesizes Workspace + Verified Statute + Verified Authority.
    hybrid_resp = client.post(
        f"/api/workspace-assistant/sessions/{assistant_session['id']}/ask",
        headers=auth_headers(owner_token),
        json={
            "expected_version": assistant_session["version"],
            "question": question,
            "include_public_law": True,
        },
    )
    assert hybrid_resp.status_code == 200, hybrid_resp.text
    hybrid_body = hybrid_resp.json()
    turn = hybrid_body["assistant_turn"]
    assistant_session = hybrid_body["session"]
    assert turn["status"] == "completed"
    assert "[Workspace Record]" in turn["content"]
    assert "[Verified Statute]" in turn["content"]
    assert "[Verified Authority]" in turn["content"]

    citations_by_type = {c["source_type"]: c for c in turn["citations"]}
    assert "matter" in citations_by_type
    assert "statute_section" in citations_by_type
    assert "authority_document" in citations_by_type
    assert citations_by_type["matter"]["source_url"] == f"/app/matters/{matter_id}"
    assert citations_by_type["statute_section"]["source_url"] == f"/app/statutes/{statute_id}"
    assert (
        citations_by_type["authority_document"]["source_url"]
        == f"/app/research/authorities/{authority_id}"
    )

    for kind in ("statute_section", "authority_document"):
        opened = client.post(
            f"/api/workspace-assistant/sessions/{assistant_session['id']}"
            f"/citations/{citations_by_type[kind]['id']}/open",
            headers=auth_headers(owner_token),
        )
        assert opened.status_code == 200, opened.text
        assert opened.json()["source_url"] == citations_by_type[kind]["source_url"]

    # 3. Fabricated >=30-char double-quoted passage is rejected / abstained.
    fabricated_quote = (
        '"Section 138 imposes automatic triple damages without any '
        'demand notice requirement whatsoever"'
    )

    class FabricatingProvider:
        name = "custom-test"
        model = "caseops-mock-1"

        def generate(self, messages, **_kwargs):
            return LLMCompletion(
                text=json.dumps(
                    {
                        "status": "answered",
                        "answer": f"The statute states {fabricated_quote}.",
                        "confidence": "high",
                        "used_source_ids": [f"matter:{matter_id}"],
                        "suggested_searches": [],
                    }
                ),
                provider=self.name,
                model=self.model,
                prompt_tokens=50,
                completion_tokens=30,
                latency_ms=5,
            )

    monkeypatch.setattr(assistant_service, "build_provider", lambda purpose: FabricatingProvider())
    fab_resp = client.post(
        f"/api/workspace-assistant/sessions/{assistant_session['id']}/ask",
        headers=auth_headers(owner_token),
        json={
            "expected_version": assistant_session["version"],
            "question": question,
            "include_public_law": True,
        },
    )
    assert fab_resp.status_code == 200, fab_resp.text
    fab_turn = fab_resp.json()["assistant_turn"]
    assert fab_turn["status"] == "abstained"
    assert "triple damages" not in fab_turn["content"]
    monkeypatch.undo()

    # 4. Ethical-wall enforcement before & after wall imposition:
    # Invite a second lawyer; before the wall, they run a hybrid turn on NI-138-HYB.
    # Once the ethical wall is imposed, their retained hybrid turn is hidden (`permission_changed`),
    # even the public statute citation on that turn returns 409 on open, direct scope creation
    # returns 404, and tenant-wide hybrid search never leaks the walled Matter!
    second_email = f"walled-associate-{uuid4().hex[:6]}@asterlegal.in"
    invite = client.post(
        "/api/companies/current/users",
        headers=auth_headers(owner_token),
        json={
            "email": second_email,
            "full_name": "Walled Associate",
            "password": "StrongPassword!234",
            "role": "member",
        },
    )
    assert invite.status_code in (200, 201), invite.text
    second_membership_id = str(invite.json()["membership_id"])

    login = client.post(
        "/api/auth/login",
        json={
            "email": second_email,
            "password": "StrongPassword!234",
            "company_slug": str(boot["company"]["slug"]),
        },
    )
    assert login.status_code == 200, login.text
    associate_token = str(login.json()["access_token"])

    assoc_session = client.post(
        "/api/workspace-assistant/sessions",
        headers=auth_headers(associate_token),
        json={
            "title": "Associate Pre-Wall Hybrid",
            "scopes": [{"scope_type": "matter", "scope_id": matter_id}],
        },
    ).json()
    assoc_pre_wall = client.post(
        f"/api/workspace-assistant/sessions/{assoc_session['id']}/ask",
        headers=auth_headers(associate_token),
        json={
            "expected_version": assoc_session["version"],
            "question": question,
            "include_public_law": True,
        },
    )
    assert assoc_pre_wall.status_code == 200, assoc_pre_wall.text
    assoc_turn = assoc_pre_wall.json()["assistant_turn"]
    assert assoc_turn["status"] == "completed"
    assoc_statute_cite = next(
        c for c in assoc_turn["citations"] if c["source_type"] == "statute_section"
    )

    factory = get_session_factory()
    with factory() as session:
        wall = EthicalWall(
            company_id=company_id,
            matter_id=matter_id,
            excluded_membership_id=second_membership_id,
            reason="Conflict screen",
            created_by_membership_id=str(boot["membership"]["id"]),
        )
        session.add(wall)
        session.commit()

    walled_denied = client.post(
        "/api/workspace-assistant/sessions",
        headers=auth_headers(associate_token),
        json={
            "title": "Attempt walled matter",
            "scopes": [{"scope_type": "matter", "scope_id": matter_id}],
        },
    )
    assert walled_denied.status_code == 404

    walled_tenant_session = client.post(
        "/api/workspace-assistant/sessions",
        headers=auth_headers(associate_token),
        json={
            "title": "Tenant-wide hybrid",
            "scopes": [{"scope_type": "tenant", "scope_id": company_id}],
        },
    )
    assert walled_tenant_session.status_code == 201, walled_tenant_session.text
    walled_sess = walled_tenant_session.json()
    walled_ask = client.post(
        f"/api/workspace-assistant/sessions/{walled_sess['id']}/ask",
        headers=auth_headers(associate_token),
        json={
            "expected_version": walled_sess["version"],
            "question": "What does Section 138 say about Neptune Traders cheque 884120?",
            "include_public_law": True,
        },
    )
    assert walled_ask.status_code == 200, walled_ask.text
    walled_turn = walled_ask.json()["assistant_turn"]
    assert "884120" not in walled_turn["content"]
    assert "Neptune Traders" not in walled_turn["content"]
    assert all(c["source_id"] != matter_id for c in walled_turn["citations"])

    turns_after_wall = client.get(
        f"/api/workspace-assistant/sessions/{assoc_session['id']}/turns",
        headers=auth_headers(associate_token),
    )
    assert turns_after_wall.status_code == 200
    reloaded_hybrid = next(
        item for item in turns_after_wall.json()["items"] if item["id"] == assoc_turn["id"]
    )
    assert reloaded_hybrid["render_status"] == "permission_changed"
    assert reloaded_hybrid["citations"] == []

    blocked_public_cite = client.post(
        f"/api/workspace-assistant/sessions/{assoc_session['id']}"
        f"/citations/{assoc_statute_cite['id']}/open",
        headers=auth_headers(associate_token),
    )
    assert blocked_public_cite.status_code == 409


def test_ephemeral_extract_attachment_endpoint_and_matterless_turn_grounding(
    client: TestClient,
) -> None:
    """GAP-04: /extract-attachment enforces auth/validation and grounds turns without a Matter."""
    # 401 unauthenticated (invalid/missing bearer credentials)
    unauth = client.post(
        "/api/workspace-assistant/extract-attachment",
        headers={"Authorization": "Bearer invalid-token"},
        files={"file": ("notice.txt", b"Unauthenticated test", "text/plain")},
    )
    assert unauth.status_code == 401

    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    company_id = str(boot["company"]["id"])

    # 403 when workspace assistant policy is disabled
    _enable_assistant(client, token, enabled=False)
    disabled_resp = client.post(
        "/api/workspace-assistant/extract-attachment",
        headers=auth_headers(token),
        files={"file": ("notice.txt", b"Policy disabled test", "text/plain")},
    )
    assert disabled_resp.status_code == 403

    _enable_assistant(client, token, enabled=True)

    # 422 on unsupported extension and empty upload
    bad_ext = client.post(
        "/api/workspace-assistant/extract-attachment",
        headers=auth_headers(token),
        files={"file": ("payload.exe", b"MZ-binary", "application/octet-stream")},
    )
    assert bad_ext.status_code == 422

    empty_file = client.post(
        "/api/workspace-assistant/extract-attachment",
        headers=auth_headers(token),
        files={"file": ("empty.txt", b"", "text/plain")},
    )
    assert empty_file.status_code == 422

    factory = get_session_factory()
    with factory() as session:
        attachments_before = int(session.scalar(select(func.count(MatterAttachment.id))) or 0)

    # Positive .txt extraction
    txt_resp = client.post(
        "/api/workspace-assistant/extract-attachment",
        headers=auth_headers(token),
        files={
            "file": (
                "demand-notice.txt",
                (
                    b"Statutory notice demanding payment of Rs. 18,40,000 "
                    b"within 15 days under Clause 11."
                ),
                "text/plain",
            )
        },
    )
    assert txt_resp.status_code == 200, txt_resp.text
    txt_data = txt_resp.json()
    assert txt_data["filename"] == "demand-notice.txt"
    assert txt_data["page_count"] == 1
    assert txt_data["char_count"] == len(txt_data["content_text"])
    assert "18,40,000" in txt_data["content_text"]

    # Positive multi-page .pdf extraction
    pdf_bytes = _build_multipage_pdf(
        "Master Supply Agreement dated 14-03-2026 between Helios Solar and Kaveri Grid.",
        "Section 7 Service Levels require ninety nine percent uptime.",
        "Section 19 Termination requires sixty days written notice and Rs 42 lakh break fee.",
    )
    pdf_resp = client.post(
        "/api/workspace-assistant/extract-attachment",
        headers=auth_headers(token),
        files={"file": ("supply-agreement.pdf", pdf_bytes, "application/pdf")},
    )
    assert pdf_resp.status_code == 200, pdf_resp.text
    pdf_data = pdf_resp.json()
    assert pdf_data["filename"] == "supply-agreement.pdf"
    assert pdf_data["page_count"] == 3
    assert "[Page 3]" in pdf_data["content_text"]
    assert "sixty days written notice" in pdf_data["content_text"]

    # Zero persistence to MatterAttachment
    with factory() as session:
        attachments_after = int(session.scalar(select(func.count(MatterAttachment.id))) or 0)
    assert attachments_after == attachments_before

    # Ground an answer directly on the ad-hoc uploaded PDF in a tenant session with NO Matter.
    tenant_session = client.post(
        "/api/workspace-assistant/sessions",
        headers=auth_headers(token),
        json={
            "title": "Ad-hoc contract review",
            "scopes": [{"scope_type": "tenant", "scope_id": company_id}],
        },
    ).json()

    ask_resp = client.post(
        f"/api/workspace-assistant/sessions/{tenant_session['id']}/ask",
        headers=auth_headers(token),
        json={
            "expected_version": tenant_session["version"],
            "question": "What termination notice period and break fee are in Section 19?",
            "ephemeral_attachments": [
                {
                    "filename": pdf_data["filename"],
                    "content_text": pdf_data["content_text"],
                }
            ],
        },
    )
    assert ask_resp.status_code == 200, ask_resp.text
    turn = ask_resp.json()["assistant_turn"]
    assert turn["status"] == "completed"
    assert "[Uploaded File]" in turn["content"]
    assert "sixty days" in turn["content"]
    ephemeral_citation = next(
        c for c in turn["citations"] if c["source_type"] == "ephemeral_attachment"
    )
    assert ephemeral_citation["label"] == "supply-agreement.pdf (p. 3)"
    assert ephemeral_citation["source_url"] is None


def test_sse_streaming_ask_endpoint_emits_status_delta_and_authorized_turn(
    client: TestClient,
) -> None:
    """GAP-02: /sessions/{session_id}/ask/stream streams status, delta, and turn SSE frames."""
    unauth = client.post(
        "/api/workspace-assistant/sessions/nonexistent/ask/stream",
        headers={"Authorization": "Bearer invalid-token"},
        json={"expected_version": 1, "question": "Unauthenticated stream?"},
    )
    assert unauth.status_code == 401

    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    _enable_assistant(client, token, enabled=True)

    matter = client.post(
        "/api/matters",
        headers=auth_headers(token),
        json={
            "matter_code": "SSE-138-001",
            "title": "Streaming cheque dishonour review",
            "practice_area": "Negotiable Instruments",
            "forum_level": "high_court",
            "description": "Cheque dishonour claim for Rs. 9,20,000 against Orion Exports.",
        },
    ).json()
    _seed_verified_statute_and_authority(matter["id"])

    assistant_session = client.post(
        "/api/workspace-assistant/sessions",
        headers=auth_headers(token),
        json={
            "title": "SSE Hybrid Stream",
            "scopes": [{"scope_type": "matter", "scope_id": matter["id"]}],
        },
    ).json()

    # 422 validation check
    invalid_resp = client.post(
        f"/api/workspace-assistant/sessions/{assistant_session['id']}/ask/stream",
        headers=auth_headers(token),
        json={"expected_version": assistant_session["version"], "question": "a"},
    )
    assert invalid_resp.status_code == 422

    # 403 policy disabled check
    _enable_assistant(client, token, enabled=False)
    forbidden_resp = client.post(
        f"/api/workspace-assistant/sessions/{assistant_session['id']}/ask/stream",
        headers=auth_headers(token),
        json={
            "expected_version": assistant_session["version"],
            "question": "Explain Section 138 for Orion Exports.",
        },
    )
    assert forbidden_resp.status_code == 403
    _enable_assistant(client, token, enabled=True)

    # Positive 200 SSE stream with include_public_law=True
    with client.stream(
        "POST",
        f"/api/workspace-assistant/sessions/{assistant_session['id']}/ask/stream",
        headers=auth_headers(token),
        json={
            "expected_version": assistant_session["version"],
            "question": (
                "How do Section 138 and Dashrath Rupsingh Rathod apply to "
                "Orion Exports cheque dishonour?"
            ),
            "include_public_law": True,
        },
    ) as stream_resp:
        assert stream_resp.status_code == 200
        assert stream_resp.headers["content-type"].startswith("text/event-stream")
        assert stream_resp.headers["cache-control"] == "no-cache"
        assert stream_resp.headers["x-accel-buffering"] == "no"
        assert stream_resp.headers["x-content-type-options"] == "nosniff"
        raw_sse = "".join(stream_resp.iter_text())

    events = _parse_sse_events(raw_sse)
    event_names = [name for name, _ in events]
    assert "status" in event_names
    assert "delta" in event_names
    assert "turn" in event_names

    status_messages = [payload["message"] for name, payload in events if name == "status"]
    assert status_messages == [
        "Verifying workspace permissions & retrieving records",
        "Searching verified judgments & statutes",
        "Synthesizing & verifying citations",
    ]

    streamed_text = "".join(payload["text"] for name, payload in events if name == "delta")
    turn_payload = next(payload for name, payload in events if name == "turn")
    validated_turn = AssistantTurnRecord.model_validate(turn_payload)
    assert validated_turn.role == "assistant"
    assert validated_turn.status == "completed"
    assert validated_turn.render_status == "visible"
    assert streamed_text == validated_turn.content
    assert "[Workspace Record]" in validated_turn.content
    assert "[Verified Statute]" in validated_turn.content
    assert "[Verified Authority]" in validated_turn.content
    assert {c.source_type for c in validated_turn.citations} >= {
        "matter",
        "statute_section",
        "authority_document",
    }
