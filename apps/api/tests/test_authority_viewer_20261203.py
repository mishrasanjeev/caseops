"""Aishwarya 2026-12-03 row 5: Source on a court's case list opens the judgment.

The court page rendered ``<a href={source_reference}>``. Corpus ingest stores
``source_reference = path.name`` (a bare PDF filename) and deletes the PDF, so
the browser resolved the filename against ``/app/courts/delhi-hc`` and opened
``/app/courts/<file>.pdf`` - a court profile that does not exist ("Court not
found"). These tests drive the real ingest writer over a real multi-page PDF,
then read the judgment through the in-app viewer route.
"""

from __future__ import annotations

import json
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    AuditEvent,
    AuthorityDocument,
    AuthorityDocumentType,
    CompanyMembership,
    CustomRole,
    MembershipRole,
)
from caseops_api.db.session import get_session_factory
from caseops_api.services import indian_kanoon as ik
from caseops_api.services.corpus_ingest import ingest_local_directory
from caseops_api.services.embeddings import MockProvider
from tests.test_auth_company import auth_headers, bootstrap_company

# The tester's case, as the Delhi High Court corpus prints it: a cause title,
# numbered paragraphs, and a "Page N of M" footer on every page.
_TITLE = "ASHOK KUMAR vs MUNICIPAL CORPORATION OF DELHI & ORS"
_PAGES = (
    (
        "IN THE HIGH COURT OF DELHI AT NEW DELHI\n"
        "W.P.(C) 4521/2019\n"
        f"{_TITLE}\n"
        "Pronounced on: 14th February 2023\n"
        "1. The petitioner challenges the demolition notice issued by the respondents.\n"
        "The notice under Section 343 of the Delhi Municipal Corporation Act was\n"
        "served on the petitioner without a hearing on the alleged deviation.\n"
        "W.P.(C) 4521/2019 Page 1 of 3"
    ),
    (
        "2. The respondents submit that the construction was unauthorised.\n"
        "3. The sanctioned plan on record does not cover the third floor.\n"
        "Counsel for the petitioner points to the regularisation policy notified\n"
        "by the Corporation and to the pending application under that policy.\n"
        "W.P.(C) 4521/2019 Page 2 of 3"
    ),
    (
        "4. The writ petition is disposed of with liberty to seek regularisation.\n"
        "No coercive action shall be taken for four weeks after the decision on\n"
        "the application is communicated to the petitioner.\n"
        "W.P.(C) 4521/2019 Page 3 of 3"
    ),
)


def _multi_page_pdf(pages: tuple[str, ...]) -> bytes:
    """A PDF with one text page per entry that pdfminer parses page by page."""
    objects: list[bytes] = []

    def add(payload: bytes) -> int:
        objects.append(payload)
        return len(objects)

    font_id = add(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    pages_id = add(b"PAGES")
    page_ids: list[int] = []
    for body in pages:
        ops = ["BT", "/F1 10 Tf", "50 760 Td"]
        for index, line in enumerate(body.splitlines()):
            if index:
                ops.append("0 -14 Td")
            safe = line.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
            ops.append(f"({safe}) Tj")
        ops.append("ET")
        stream = "\n".join(ops).encode("latin-1")
        content_id = add(
            f"<< /Length {len(stream)} >>\nstream\n".encode() + stream + b"\nendstream"
        )
        page_ids.append(
            add(
                f"<< /Type /Page /Parent {pages_id} 0 R /MediaBox [0 0 612 792] "
                f"/Resources << /Font << /F1 {font_id} 0 R >> >> "
                f"/Contents {content_id} 0 R >>".encode()
            )
        )
    kids = " ".join(f"{page_id} 0 R" for page_id in page_ids)
    objects[pages_id - 1] = (
        f"<< /Type /Pages /Count {len(page_ids)} /Kids [{kids}] >>".encode()
    )
    catalog_id = add(f"<< /Type /Catalog /Pages {pages_id} 0 R >>".encode())

    out = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets: list[int] = []
    for index, obj in enumerate(objects, start=1):
        offsets.append(len(out))
        out.extend(f"{index} 0 obj\n".encode() + obj + b"\nendobj\n")
    xref = len(out)
    out.extend(f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode())
    for offset in offsets:
        out.extend(f"{offset:010d} 00000 n \n".encode())
    out.extend(
        f"trailer\n<< /Size {len(objects) + 1} /Root {catalog_id} 0 R >>\n"
        f"startxref\n{xref}\n%%EOF\n".encode()
    )
    return bytes(out)


def _ingest_delhi_judgment(tmp_path: Path) -> tuple[str, str]:
    """Run the production corpus writer; returns (authority id, stored reference)."""
    file_name = f"DLHC01045{uuid4().hex[:8].upper()}_1_2023-02-14.pdf"
    pdf = tmp_path / file_name
    pdf.write_bytes(_multi_page_pdf(_PAGES))
    with get_session_factory()() as session:
        summary = ingest_local_directory(
            session,
            directory=tmp_path,
            court="7_26",
            court_display="Delhi High Court",
            forum_level="high_court",
            year=2023,
            embedding_provider=MockProvider(dimensions=64),
            delete_after=True,
        )
    assert summary.inserted_documents == 1, summary
    assert not pdf.exists(), "corpus ingest deletes the PDF after parsing"
    with get_session_factory()() as session:
        row = session.scalar(
            select(AuthorityDocument).where(AuthorityDocument.source_reference == file_name)
        )
        assert row is not None
        # Layer-2 metadata runs next in the production pipeline and writes the
        # cause title, bench and case number exactly as corpus_structured does.
        judges = ["Hon'ble Mr. Justice Sachin Datta"]
        row.title = _TITLE
        row.judges_json = json.dumps(judges)
        row.bench_name = ", ".join(judges)
        row.case_number = "W.P.(C) 4521/2019"
        row.case_reference = row.case_reference or row.case_number
        row.sections_cited_json = json.dumps(
            ["Section 343 Delhi Municipal Corporation Act, 1957"]
        )
        row.structured_version = 2
        session.commit()
        return row.id, row.source_reference or ""


def _seed_authority(**overrides: object) -> str:
    values: dict[str, object] = {
        "source": "supreme_court_latest_orders",
        "adapter_name": "authority-viewer-test",
        "court_name": "Supreme Court of India",
        "forum_level": "supreme_court",
        "document_type": AuthorityDocumentType.JUDGMENT,
        "title": "Viewer Policy Proof v Union of India",
        "case_reference": "C.A. 77/2026",
        "neutral_citation": "2026 INSC 77",
        "decision_date": date(2026, 3, 2),
        "canonical_key": f"authority-viewer-{uuid4()}",
        "source_reference": "https://www.sci.gov.in/judgment/77.pdf",
        "summary": "Viewer policy fixture.",
        "document_text": "Paragraph one of the viewer policy fixture judgment.",
        "extracted_char_count": 52,
    }
    values.update(overrides)
    with get_session_factory()() as session:
        row = AuthorityDocument(**values)
        session.add(row)
        session.commit()
        return row.id


def test_corpus_ingested_case_opens_in_the_viewer_not_a_court_profile(
    client: TestClient, tmp_path: Path
) -> None:
    token = str(bootstrap_company(client)["access_token"])
    authority_id, stored_reference = _ingest_delhi_judgment(tmp_path)

    # The court page's Source-backed case list carries this exact record.
    profile = client.get("/api/courts/delhi-hc", headers=auth_headers(token))
    assert profile.status_code == 200, profile.text
    case = next(
        item for item in profile.json()["analytics"]["case_list"] if item["id"] == authority_id
    )
    assert case["title"] == _TITLE
    # The stored reference is a bare filename: nothing to open outside CaseOps.
    assert case["source_reference"] == stored_reference
    assert stored_reference.endswith(".pdf") and "/" not in stored_reference
    assert case["source_action"]["state"] == "blocked"
    assert case["source_action"]["open_url"] is None
    assert "file name" in case["source_action"]["reason"]

    response = client.get(
        f"/api/authorities/documents/{authority_id}", headers=auth_headers(token)
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["id"] == authority_id
    assert body["title"] == _TITLE
    assert body["court_name"] == "Delhi High Court"
    assert body["decision_date"] == "2023-02-14"
    assert body["text_state"] == "available"
    assert body["text_withheld_reason"] is None
    # Readable judgment text, split on the pages the judgment itself prints.
    assert body["page_boundaries"] == "source_page_markers"
    assert body["stated_page_count"] == 3
    assert [page["page_number"] for page in body["pages"]] == [1, 2, 3]
    assert "challenges the demolition notice" in body["pages"][0]["text"]
    assert "construction was unauthorised" in body["pages"][1]["text"]
    assert "disposed of with liberty" in body["pages"][2]["text"]
    assert "challenges the demolition notice" not in body["pages"][1]["text"]
    assert body["text_truncated"] is False
    # Honest provenance: the PDF was not retained and nothing external opens.
    assert body["original_file_retained"] is False
    assert body["source_file_name"] == stored_reference
    assert stored_reference in body["provenance_note"]
    assert "not retained" in body["provenance_note"]
    assert body["source_action"]["state"] == "blocked"
    assert body["source_action"]["open_url"] is None


def test_viewer_requires_auth_and_returns_404_for_unknown_or_filename_ids(
    client: TestClient, tmp_path: Path
) -> None:
    token = str(bootstrap_company(client)["access_token"])
    authority_id, stored_reference = _ingest_delhi_judgment(tmp_path)

    client.cookies.clear()
    assert client.get(f"/api/authorities/documents/{authority_id}").status_code == 401
    unknown = client.get(
        f"/api/authorities/documents/{uuid4()}", headers=auth_headers(token)
    )
    assert unknown.status_code == 404
    # The old relative link's destination must not resolve to a document either.
    by_filename = client.get(
        f"/api/authorities/documents/{stored_reference}", headers=auth_headers(token)
    )
    assert by_filename.status_code == 404
    # The pre-existing literal route is still matched before the id route.
    recent = client.get("/api/authorities/documents/recent", headers=auth_headers(token))
    assert recent.status_code == 200, recent.text


def test_viewer_denies_a_role_without_authority_search(
    client: TestClient, tmp_path: Path
) -> None:
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    authority_id, _ = _ingest_delhi_judgment(tmp_path)
    company_id = str(boot["company"]["id"])  # type: ignore[index]
    membership_id = str(boot["membership"]["id"])  # type: ignore[index]
    with get_session_factory()() as session:
        membership = session.get(CompanyMembership, membership_id)
        assert membership is not None
        role = CustomRole(
            company_id=company_id,
            name="Calendar only",
            slug="calendar-only",
            base_role=MembershipRole.MEMBER,
            permissions_json=["calendar:view"],
            is_system=False,
            is_active=True,
            created_by_membership_id=membership_id,
            updated_by_membership_id=membership_id,
        )
        session.add(role)
        session.flush()
        membership.role = MembershipRole.MEMBER
        membership.custom_role_id = role.id
        session.commit()

    denied = client.get(
        f"/api/authorities/documents/{authority_id}", headers=auth_headers(token)
    )
    assert denied.status_code == 403
    assert "challenges the demolition notice" not in denied.text


def test_verified_official_source_offers_the_opaque_open_action(client: TestClient) -> None:
    token = str(bootstrap_company(client)["access_token"])
    authority_id = _seed_authority()
    body = client.get(
        f"/api/authorities/documents/{authority_id}", headers=auth_headers(token)
    ).json()
    assert body["source_action"]["state"] == "available"
    assert (
        body["source_action"]["open_url"]
        == f"/api/source-actions/targets/authority_document/{authority_id}/open"
    )
    assert body["page_boundaries"] == "not_preserved"
    assert body["pages"] == [
        {"page_number": None, "text": "Paragraph one of the viewer policy fixture judgment."}
    ]
    assert body["source_file_name"] is None


@pytest.mark.parametrize(
    ("overrides", "reason_fragment"),
    [
        ({"source_access_state": "unavailable"}, "unavailable"),
        ({"source_access_state": "withdrawn"}, "unavailable"),
        ({"legal_review_status": "rejected"}, "rejected"),
        ({"source": "third_party_case_database_unlicensed"}, "not licensed"),
    ],
)
def test_viewer_withholds_text_the_source_rules_do_not_allow(
    client: TestClient, overrides: dict[str, object], reason_fragment: str
) -> None:
    token = str(bootstrap_company(client)["access_token"])
    authority_id = _seed_authority(
        document_text="SECRET-WITHHELD-PARAGRAPH of a withheld judgment.",
        summary="SECRET-WITHHELD-SUMMARY",
        **overrides,
    )
    response = client.get(
        f"/api/authorities/documents/{authority_id}", headers=auth_headers(token)
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["text_state"] == "withheld"
    assert reason_fragment in body["text_withheld_reason"].lower()
    assert body["pages"] == []
    assert "SECRET-WITHHELD" not in response.text
    # Metadata still identifies the case so the user knows what was withheld.
    assert body["title"] == "Viewer Policy Proof v Union of India"


def _licensed_settings(**updates: object):
    now = datetime.now(UTC)
    return get_settings().model_copy(
        update={
            "indian_kanoon_terms_approved_at": now - timedelta(days=1),
            "indian_kanoon_terms_expires_at": now + timedelta(days=30),
            "indian_kanoon_permitted_uses": "search,document_display,research_storage",
            **updates,
        }
    )


@pytest.mark.parametrize(
    ("updates", "displayed"),
    [
        ({}, True),
        ({"indian_kanoon_permitted_uses": "search,research_storage"}, False),
        (
            {"indian_kanoon_terms_expires_at": datetime.now(UTC) - timedelta(days=1)},
            False,
        ),
        ({"indian_kanoon_terms_approved_at": None}, False),
    ],
)
def test_licensed_text_is_shown_only_while_the_licence_permits_display(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
    updates: dict[str, object],
    displayed: bool,
) -> None:
    token = str(bootstrap_company(client)["access_token"])
    authority_id = _seed_authority(
        source="indian_kanoon_licensed",
        source_reference="https://indiankanoon.org/doc/7701/",
        canonical_url="https://indiankanoon.org/doc/7701/",
        document_text="LICENSED-TEXT paragraph from the licensed feed.",
        summary="LICENSED-SUMMARY",
    )
    monkeypatch.setattr(ik, "get_settings", lambda: _licensed_settings(**updates))
    response = client.get(
        f"/api/authorities/documents/{authority_id}", headers=auth_headers(token)
    )
    assert response.status_code == 200, response.text
    body = response.json()
    if displayed:
        assert body["text_state"] == "available"
        assert "LICENSED-TEXT" in body["pages"][0]["text"]
    else:
        assert body["text_state"] == "withheld"
        assert "licence" in body["text_withheld_reason"].lower()
        assert "LICENSED-TEXT" not in response.text
        assert "LICENSED-SUMMARY" not in response.text


def test_viewer_never_returns_another_tenants_review_identity_and_audits_the_view(
    client: TestClient,
) -> None:
    reviewer = bootstrap_company(client)
    reviewer_membership = str(reviewer["membership"]["id"])  # type: ignore[index]
    reader = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": "Nova Legal",
            "company_slug": "nova-legal-viewer",
            "company_type": "law_firm",
            "owner_full_name": "Nova Owner",
            "owner_email": "owner@nova-legal-viewer.in",
            "owner_password": "StrongPass123!",
        },
    ).json()
    authority_id = _seed_authority(
        legal_review_status="first_reviewed",
        first_reviewed_by_membership_id=reviewer_membership,
        first_reviewed_at=datetime.now(UTC),
        legal_review_note="PRIVATE-REVIEW-NOTE from the reviewing firm",
    )
    response = client.get(
        f"/api/authorities/documents/{authority_id}",
        headers=auth_headers(str(reader["access_token"])),
    )
    assert response.status_code == 200, response.text
    assert reviewer_membership not in response.text
    assert "PRIVATE-REVIEW-NOTE" not in response.text
    assert response.json()["legal_review_status"] == "first_reviewed"

    with get_session_factory()() as session:
        events = list(
            session.scalars(
                select(AuditEvent).where(
                    AuditEvent.action == "authority_document.viewed",
                    AuditEvent.target_id == authority_id,
                )
            )
        )
    assert [event.company_id for event in events] == [str(reader["company"]["id"])]
    metadata = events[0].metadata_json
    if isinstance(metadata, str):
        metadata = json.loads(metadata)
    assert metadata["display_state"] == "available"
    assert metadata["source"] == "supreme_court_latest_orders"


def test_split_pages_follows_footer_and_header_markers_and_refuses_guesses() -> None:
    from caseops_api.services.authority_viewer import split_judgment_pages

    footer = "a\nX Page 1 of 3\nb\nX Page 2 of 3\nc\nX Page 3 of 3"
    pages, stated = split_judgment_pages(footer)
    assert stated == 3
    assert pages == [(1, "a\nX Page 1 of 3"), (2, "b\nX Page 2 of 3"), (3, "c\nX Page 3 of 3")]

    header = "cause title\nPage 2 of 3\nsecond\nPage 3 of 3\nthird"
    pages, stated = split_judgment_pages(header)
    assert stated == 3
    assert pages == [(1, "cause title"), (2, "Page 2 of 3\nsecond"), (3, "Page 3 of 3\nthird")]

    # A missing final footer still yields the last page.
    pages, _ = split_judgment_pages("a\nPage 1 of 3\nb\nPage 2 of 3\nc")
    assert pages == [(1, "a\nPage 1 of 3"), (2, "b\nPage 2 of 3"), (3, "c")]

    for text in (
        "no markers at all",
        "a\nPage 1 of 3\nb",  # one marker is not a pattern
        "a\nPage 1 of 3\nb\nPage 3 of 3\nc",  # skipped page
        "a\nPage 1 of 2\nb\nPage 2 of 5\nc",  # inconsistent totals
        "a\nPage 1 of 2\nb\nPage 1 of 2\nc\nPage 2 of 2",  # two orders bundled
        "see page 4 of 9 and page 5 of 9 of the agreement",  # body text, not page 1/2
    ):
        pages, stated = split_judgment_pages(text)
        assert pages == [(None, text)], text
        assert stated is None
