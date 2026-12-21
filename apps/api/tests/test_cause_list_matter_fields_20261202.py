"""BUG-004 (Ram, 2026-12-02): the cause list ignored the Matter's own fields.

Matter 9587 recorded Court / forum number 04 and Responsible lawyer Arjun Mehta,
yet the preview and the PDF printed "Not available" for Court/Item and Lawyer:
hearing rows hard-coded both court and item, and Lawyer read the Matter owner
(``assignee_membership_id``), a different field from the Responsible lawyer the
overview shows. The tester also asked to correct a printed list without
changing the Matter.

These tests drive the API the cause-list page uses and read the generated PDF.
"""

from __future__ import annotations

import io
import json
from datetime import date

import pypdfium2 as pdfium
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from caseops_api.db.models import AuditEvent, CompanyMembership, MatterHearing
from caseops_api.db.session import get_session_factory
from tests.test_auth_company import auth_headers

DAY = "2026-12-01"


def _bootstrap(client: TestClient, slug: str) -> dict:
    response = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": f"Cause List {slug}",
            "company_slug": f"cause-list-{slug}",
            "company_type": "law_firm",
            "owner_full_name": f"Owner {slug.title()}",
            "owner_email": f"owner-{slug}@causelist.example",
            "owner_password": "CauseListOwner123!",
        },
    )
    assert response.status_code == 200, response.text
    return response.json()


def _member(client: TestClient, token: str, full_name: str, email: str) -> str:
    response = client.post(
        "/api/companies/current/users",
        headers=auth_headers(token),
        json={
            "full_name": full_name,
            "email": email,
            "password": "CauseListMember123!",
            "role": "member",
        },
    )
    assert response.status_code == 200, response.text
    return str(response.json()["membership_id"])


def _matter(client: TestClient, token: str, code: str, **fields: object) -> dict:
    payload: dict[str, object] = {
        "title": f"Satish Kumar Mehani v State {code}",
        "matter_code": code,
        "client_name": "Satish Kumar Mehani",
        "practice_area": "Criminal",
        "forum_level": "high_court",
        "court_name": "Delhi High Court",
        "status": "active",
    }
    payload.update(fields)
    response = client.post("/api/matters/", headers=auth_headers(token), json=payload)
    assert response.status_code == 200, response.text
    return response.json()


def _hearing(client: TestClient, token: str, matter_id: str, *, status: str = "scheduled") -> dict:
    response = client.post(
        f"/api/matters/{matter_id}/hearings",
        headers=auth_headers(token),
        json={
            "hearing_on": DAY,
            "forum_name": "Delhi High Court",
            "purpose": "Arguments",
            "status": status,
        },
    )
    assert response.status_code == 200, response.text
    return response.json()


def _preview(client: TestClient, token: str, **fields: object) -> list[dict]:
    payload: dict[str, object] = {"date": DAY, "source": "both", "sort": "court"}
    payload.update(fields)
    response = client.post("/api/cause-lists/preview", headers=auth_headers(token), json=payload)
    assert response.status_code == 200, response.text
    return response.json()["rows"]


def _pdf_text(body: bytes) -> str:
    document = pdfium.PdfDocument(io.BytesIO(body))
    try:
        return "\n".join(
            document[index].get_textpage().get_text_range() for index in range(len(document))
        )
    finally:
        document.close()


def test_hearing_row_prints_the_matters_court_number_and_responsible_lawyer(
    client: TestClient,
) -> None:
    boot = _bootstrap(client, "ram-9587")
    token = str(boot["access_token"])
    arjun = _member(client, token, "Arjun Mehta", "arjun@causelist.example")
    # Exactly what the tester recorded: court number and Responsible lawyer,
    # no Matter owner.
    matter = _matter(
        client, token, "9587", court_forum_number="04", responsible_lawyer_membership_id=arjun
    )
    assert matter["assignee_membership_id"] is None
    _hearing(client, token, matter["id"])

    rows = _preview(client, token)
    assert len(rows) == 1
    row = rows[0]
    assert row["court_number"] == "04"
    assert row["court_item"] == "04"
    assert row["lawyers_appearing"] == "Arjun Mehta"
    warnings = " ".join(row["missing_field_warnings"])
    assert "court number" not in warnings
    assert "lawyers appearing" not in warnings
    # The item number is genuinely unknown until a court list is imported.
    assert row["item_number"] == "Not available"

    pdf = client.post(
        "/api/cause-lists/download",
        headers=auth_headers(token),
        json={"date": DAY, "source": "both", "sort": "court"},
    )
    assert pdf.status_code == 200, pdf.text
    text = _pdf_text(pdf.content)
    assert "Arjun Mehta" in text
    assert "04" in text
    assert "Not available/Not available" not in text
    assert "04/Not available" not in text


def test_lawyer_precedence_filter_and_sort_follow_one_rule(client: TestClient) -> None:
    boot = _bootstrap(client, "precedence")
    token = str(boot["access_token"])
    owner = _member(client, token, "Zara Owner", "zara@causelist.example")
    responsible = _member(client, token, "Arjun Mehta", "arjun-p@causelist.example")
    attending = _member(client, token, "Bina Attending", "bina@causelist.example")

    owner_only = _matter(client, token, "OWN-1", assignee_membership_id=owner)
    both = _matter(
        client,
        token,
        "BOTH-1",
        assignee_membership_id=owner,
        responsible_lawyer_membership_id=responsible,
    )
    per_hearing = _matter(client, token, "HEAR-1", responsible_lawyer_membership_id=responsible)
    for matter in (owner_only, both, per_hearing):
        _hearing(client, token, matter["id"])
    before_assignment = _preview(client, token, lawyer_membership_id=responsible)
    with get_session_factory()() as session:
        hearing = session.scalar(
            select(MatterHearing).where(MatterHearing.matter_id == per_hearing["id"])
        )
        assert hearing is not None
        hearing.responsible_membership_id = attending
        session.commit()

    by_code = {row["file_number"]: row for row in _preview(client, token)}
    assert by_code["OWN-1"]["lawyers_appearing"] == "Zara Owner"
    # The Responsible lawyer the overview shows wins over the owner.
    assert by_code["BOTH-1"]["lawyers_appearing"] == "Arjun Mehta"
    # A hearing's own responsible member is the most specific choice.
    assert by_code["HEAR-1"]["lawyers_appearing"] == "Bina Attending"

    # The filter matches the lawyer the row prints, never the owner field alone.
    assert len(before_assignment) == 2
    filtered = _preview(client, token, lawyer_membership_id=responsible)
    assert [row["file_number"] for row in filtered] == ["BOTH-1"]
    assert [row["file_number"] for row in _preview(client, token, lawyer_membership_id=owner)] == [
        "OWN-1"
    ]
    ordered = [row["lawyers_appearing"] for row in _preview(client, token, sort="lawyer")]
    assert ordered == sorted(ordered)


def test_preview_only_reads(client: TestClient) -> None:
    """The cause-list page asks for a preview as it opens (5 December 2026), and
    the production sidebar check lets that one POST through its block on
    writes. Both rest on the preview only reading. An audit entry is the write
    most likely to be added to it one day, so that is what this watches."""
    boot = _bootstrap(client, "readonly")
    token = str(boot["access_token"])
    matter = _matter(client, token, "RO-1", court_forum_number="3")
    _hearing(client, token, matter["id"])

    def audit_ids() -> list[str]:
        with get_session_factory()() as session:
            return sorted(str(value) for value in session.scalars(select(AuditEvent.id)))

    before = audit_ids()
    assert len(_preview(client, token)) == 1
    assert audit_ids() == before


def test_cancelled_hearings_are_not_listed(client: TestClient) -> None:
    boot = _bootstrap(client, "cancelled")
    token = str(boot["access_token"])
    matter = _matter(client, token, "CXL-1", court_forum_number="7")
    hearing = _hearing(client, token, matter["id"])
    with get_session_factory()() as session:
        row = session.get(MatterHearing, hearing["id"])
        assert row is not None
        row.status = "cancelled"
        session.commit()
    assert _preview(client, token) == []


def test_cause_list_entry_keeps_the_courts_room_and_fills_a_gap_from_the_matter(
    client: TestClient,
) -> None:
    from caseops_api.db.models import MatterCauseListEntry

    boot = _bootstrap(client, "entries")
    token = str(boot["access_token"])
    listed = _matter(client, token, "LIST-1", court_forum_number="04")
    gap = _matter(client, token, "GAP-1", court_forum_number="11")
    with get_session_factory()() as session:
        for matter, courtroom in ((listed, "Court 12"), (gap, None)):
            session.add(
                MatterCauseListEntry(
                    matter_id=matter["id"],
                    listing_date=date(2026, 12, 1),
                    forum_name="Delhi High Court",
                    courtroom=courtroom,
                    item_number="42",
                    source="court_sync",
                )
            )
        session.commit()
    rows = {row["file_number"]: row for row in _preview(client, token, source="cause_list_entries")}
    assert rows["LIST-1"]["court_item"] == "Court 12/42"
    assert rows["GAP-1"]["court_item"] == "11/42"


def test_edits_apply_to_this_list_only_and_never_change_the_matter(client: TestClient) -> None:
    boot = _bootstrap(client, "edits")
    token = str(boot["access_token"])
    arjun = _member(client, token, "Arjun Mehta", "arjun-e@causelist.example")
    matter = _matter(
        client, token, "9587", court_forum_number="04", responsible_lawyer_membership_id=arjun
    )
    hearing = _hearing(client, token, matter["id"])
    override = {
        "source": "hearings",
        "source_ref": hearing["id"],
        "court_number": " 05 ",
        "item_number": "17",
        "lawyers_appearing": "Arjun Mehta with Priya Rao",
    }

    rows = _preview(client, token, overrides=[override])
    assert rows[0]["court_item"] == "05/17"
    assert rows[0]["lawyers_appearing"] == "Arjun Mehta with Priya Rao"
    assert rows[0]["overridden_fields"] == ["court_number", "item_number", "lawyers_appearing"]
    assert not any("item number" in warning for warning in rows[0]["missing_field_warnings"])

    pdf = client.post(
        "/api/cause-lists/download",
        headers=auth_headers(token),
        json={"date": DAY, "source": "both", "overrides": [override]},
    )
    assert pdf.status_code == 200, pdf.text
    text = _pdf_text(pdf.content)
    assert "05 17 Arjun Mehta" in text
    assert "Priya Rao" in text
    assert "Edited for this list: 1 row (matter records unchanged)." in text

    # The Matter and its hearing are untouched.
    fresh = client.get(f"/api/matters/{matter['id']}", headers=auth_headers(token))
    assert fresh.status_code == 200, fresh.text
    assert fresh.json()["court_forum_number"] == "04"
    assert fresh.json()["responsible_lawyer_membership_id"] == arjun
    assert _preview(client, token)[0]["court_item"] == "04"

    with get_session_factory()() as session:
        audit = session.scalar(
            select(AuditEvent)
            .where(AuditEvent.action == "cause_list.pdf.downloaded")
            .order_by(AuditEvent.created_at.desc())
        )
        assert audit is not None
        metadata = json.loads(audit.metadata_json or "{}")
        assert metadata["edited_rows"] == [
            {
                "source": "hearings",
                "source_ref": hearing["id"],
                "fields": ["court_number", "item_number", "lawyers_appearing"],
            }
        ]
        assert "overrides" not in metadata["filters"]


def test_stale_duplicate_and_empty_edits_are_refused(client: TestClient) -> None:
    boot = _bootstrap(client, "stale")
    token = str(boot["access_token"])
    matter = _matter(client, token, "ST-1")
    hearing = _hearing(client, token, matter["id"])

    stale = client.post(
        "/api/cause-lists/download",
        headers=auth_headers(token),
        json={
            "date": DAY,
            "overrides": [{"source": "hearings", "source_ref": "missing-row", "court_number": "1"}],
        },
    )
    assert stale.status_code == 422
    assert "no longer in this cause list" in stale.text

    duplicate = client.post(
        "/api/cause-lists/preview",
        headers=auth_headers(token),
        json={
            "date": DAY,
            "overrides": [
                {"source": "hearings", "source_ref": hearing["id"], "court_number": "1"},
                {"source": "hearings", "source_ref": hearing["id"], "item_number": "2"},
            ],
        },
    )
    assert duplicate.status_code == 422

    empty = client.post(
        "/api/cause-lists/preview",
        headers=auth_headers(token),
        json={"date": DAY, "overrides": [{"source": "hearings", "source_ref": hearing["id"]}]},
    )
    assert empty.status_code == 422


def test_lawyer_label_never_crosses_tenants(client: TestClient) -> None:
    other = _bootstrap(client, "other-firm")
    foreign = str(other["membership"]["id"])
    boot = _bootstrap(client, "home-firm")
    token = str(boot["access_token"])
    matter = _matter(client, token, "XT-1")
    hearing = _hearing(client, token, matter["id"])
    # Composite tenant FK fk_matter_hearings_responsible_membership_company
    # prevents assigning a foreign tenant's membership to this hearing at the DB layer.
    with get_session_factory()() as session:
        row = session.get(MatterHearing, hearing["id"])
        assert row is not None
        assert session.get(CompanyMembership, foreign) is not None
        row.responsible_membership_id = foreign
        with pytest.raises(IntegrityError):
            session.commit()
        session.rollback()
    rows = _preview(client, token)
    assert rows[0]["lawyers_appearing"] == "Not available"
    assert "Owner Other-Firm" not in json.dumps(rows)

