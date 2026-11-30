"""The Act picker and attached references say when the law is repealed.

Workbook row 1 adjacent defect (2026-11-29): repealed Acts (Income-tax Act,
1961, IPC, CrPC, Evidence Act) were offered in the Add reference Act picker,
and listed as attached references, with no repeal status. Only the section
option and the section page said so. The two responses that feed those
surfaces must carry the status the database records, so the UI can never
present a retained historical edition as current law.
"""

from __future__ import annotations

from fastapi.testclient import TestClient
from sqlalchemy import select

from caseops_api.db.models import Statute, StatuteSection
from caseops_api.db.session import get_session_factory
from tests.test_auth_company import auth_headers
from tests.test_matter_statute_references import _bootstrap_with_statutes_and_matter

REPEALED_ACTS = {"income-tax-1961", "ipc-1860", "crpc-1973", "iea-1872"}
CURRENT_ACTS = {"constitution-india", "bns-2023"}


def test_act_list_carries_the_recorded_legal_status_of_every_act(client: TestClient) -> None:
    token, _, _ = _bootstrap_with_statutes_and_matter(client)
    response = client.get("/api/statutes/", headers=auth_headers(token))
    assert response.status_code == 200, response.text
    listed = {row["id"]: row["legal_status"] for row in response.json()["statutes"]}

    with get_session_factory()() as session:
        recorded = {
            row.id: row.legal_status
            for row in session.scalars(select(Statute).where(Statute.is_active.is_(True)))
        }
    assert listed == recorded
    for act in REPEALED_ACTS:
        assert listed[act] == "repealed", act
    for act in CURRENT_ACTS:
        assert listed[act] == "enacted", act


def _section_id(session, statute_id: str, number: str) -> str:
    row = session.scalar(
        select(StatuteSection).where(
            StatuteSection.statute_id == statute_id,
            StatuteSection.section_number == number,
        )
    )
    assert row is not None, f"{statute_id} {number} is not catalogued"
    return str(row.id)


def test_attached_references_carry_the_provision_legal_status(client: TestClient) -> None:
    token, matter_id, _ = _bootstrap_with_statutes_and_matter(client)
    with get_session_factory()() as session:
        attach = {
            ("income-tax-1961", "Section 80C"): "repealed",
            ("crpc-1973", "Section 482"): "repealed",
            ("constitution-india", "Article 21"): "enacted",
        }
        ids = {key: _section_id(session, *key) for key in attach}

    for key, section_id in ids.items():
        created = client.post(
            f"/api/matters/{matter_id}/statute-references",
            json={"section_id": section_id, "relevance": "cited"},
            headers=auth_headers(token),
        )
        assert created.status_code == 201, created.text
        assert created.json()["legal_status"] == attach[key], key
        # The idempotent re-post returns the same status.
        again = client.post(
            f"/api/matters/{matter_id}/statute-references",
            json={"section_id": section_id, "relevance": "cited"},
            headers=auth_headers(token),
        )
        assert again.json()["legal_status"] == attach[key], key

    listed = client.get(
        f"/api/matters/{matter_id}/statute-references", headers=auth_headers(token)
    )
    assert listed.status_code == 200, listed.text
    by_key = {
        (row["statute_id"], row["section_number"]): row["legal_status"]
        for row in listed.json()["references"]
    }
    assert by_key == attach
