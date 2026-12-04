"""Journal notices about a workspace's own patent and design records.

Owner decision 2026-12-04: after the archive and its search, show where a
stored journal notice prints a number held on one of the workspace's records.
Only an identical number matches, only records the member can see are
compared, and nothing is written. All journal content is synthetic.
"""

from __future__ import annotations

from fastapi.testclient import TestClient
from sqlalchemy import func, select

from caseops_api.db.models import AuditEvent, IpPatentProsecutionEvent
from caseops_api.db.session import get_session_factory
from tests.test_auth_company import auth_headers
from tests.test_authorities import _bootstrap_second_company
from tests.test_ip_journal_search_20261204 import _archive
from tests.test_ip_official_search_20261123 import _create_member
from tests.test_ip_patent_applications import _create, _setup
from tests.test_ip_specialist_workflows import (
    registered_intake,  # noqa: F401 - pytest fixture
    save,
    source_set,
    sourced,
    start,
)

URL = "/api/ip/journal-matches"


def _matches(client: TestClient, headers: dict, scope: str, **params) -> dict:
    response = client.get(URL, headers=headers, params={"scope": scope, **params})
    assert response.status_code == 200, response.text
    return response.json()


def _patent_application(client: TestClient) -> tuple[dict, dict, dict]:
    bootstrap, headers, _, payload = _setup(client)
    pin = payload["facts"]["source"]
    payload["facts"]["identifiers"] = [
        # As a lawyer might type it; the journal prints 202611990001.
        {"identifier_kind": "application", "raw_value": " 2026 1199 0001 ", "source": pin},
        {"identifier_kind": "grant", "raw_value": "699001", "source": pin},
    ]
    created = _create(client, headers, payload)
    assert created.status_code == 201, created.text
    return bootstrap, headers, created.json()


def _count(model) -> int:
    with get_session_factory()() as session:
        return session.scalar(select(func.count()).select_from(model)) or 0


def test_a_patent_application_is_matched_by_application_and_patent_number(
    client: TestClient,
) -> None:
    _, headers, application = _patent_application(client)
    # Nothing stored yet: nothing to report, and the numbers are still counted.
    empty = _matches(client, headers, "patent")
    assert (empty["items"], empty["tracked_numbers"]) == ([], 2)

    _archive()
    audits, events = _count(AuditEvent), _count(IpPatentProsecutionEvent)
    found = _matches(client, headers, "patent")
    assert found["records_truncated"] is False
    by_kind = {row["notice"]["notice_kind"]: row for row in found["items"]}
    assert set(by_kind) == {"patent_publication", "patent_grant"}
    publication = by_kind["patent_publication"]
    assert publication["record_kind"] == "patent_application"
    assert publication["record_id"] == application["id"]
    assert publication["docket_id"] == application["docket_id"]
    assert publication["record_title"]
    assert publication["matched_on"] == "application_number"
    assert publication["notice"]["application_number"] == "202611990001"
    assert publication["notice"]["journal_number"] == "48/2026"
    assert publication["notice"]["journal_page"] == "152531"
    grant = by_kind["patent_grant"]
    assert (grant["matched_on"], grant["matched_value"]) == ("patent_number", "699001")
    assert grant["notice"]["patent_number"] == "699001"
    # The older issue's publication carries another number and is not reported.
    assert all(row["notice"]["application_number"] != "202611990777" for row in found["items"])
    # Reading matches writes nothing: no prosecution event, no audit row.
    assert (_count(AuditEvent), _count(IpPatentProsecutionEvent)) == (audits, events)

    page = _matches(client, headers, "patent", limit=1)
    assert (len(page["items"]), page["has_more"]) == (1, True)
    assert _matches(client, headers, "patent", limit=1, offset=1)["has_more"] is False
    # Designs are a separate scope.
    assert _matches(client, headers, "design")["items"] == []


def test_a_member_behind_the_wall_and_another_tenant_see_no_matches(
    client: TestClient,
) -> None:
    bootstrap, headers, _ = _patent_application(client)
    _archive()
    assert _matches(client, headers, "patent")["items"]

    # A patent record is restricted to its creator; a colleague is not shown it.
    member = auth_headers(_create_member(client, str(bootstrap["access_token"])))
    walled = _matches(client, member, "patent")
    assert (walled["items"], walled["tracked_numbers"]) == ([], 0)

    other = auth_headers(str(_bootstrap_second_company(client)["access_token"]))
    foreign = _matches(client, other, "patent")
    assert (foreign["items"], foreign["tracked_numbers"]) == ([], 0)

    # The test client keeps the last sign-in cookie; drop it to be signed out.
    client.cookies.clear()
    assert client.get(URL).status_code == 401
    assert client.get(URL, headers=headers, params={"scope": "trademark"}).status_code == 422


def _design(client: TestClient, *, identifier: str, jurisdiction: str = "IN") -> tuple[dict, dict]:
    headers, record, pin = start(client, "design")
    representations = source_set(client, headers, record, pin, "representations")
    facts = {
        **sourced("design_application", representations),
        "registry": "The Patent Office, Kolkata",
        "jurisdiction": jurisdiction,
        "stage": "prepared",
    }
    application = save(client, headers, record, facts, status=201).json()
    facts.update(stage="filed", identifier_as_supplied=identifier)
    save(client, headers, record, facts, application, status=200)
    return headers, record


def test_a_design_record_is_matched_by_its_design_number(
    client: TestClient,
    registered_intake,  # noqa: F811
) -> None:
    # Typed without the view suffix; the journal prints 499001-001.
    headers, record = _design(client, identifier="499001")
    _archive()

    found = _matches(client, headers, "design")
    [row] = found["items"]
    assert (row["record_kind"], row["record_id"]) == ("design", record["id"])
    assert (row["matched_on"], row["matched_value"]) == ("design_number", "499001")
    assert row["notice"]["design_number"] == "499001-001"
    assert row["notice"]["notice_kind"] == "design_registration"
    assert row["notice"]["classification"] == "24-02"
    assert found["tracked_numbers"] == 1
    assert _matches(client, headers, "patent")["items"] == []


def test_a_design_identifier_that_is_not_a_bare_number_is_not_guessed(
    client: TestClient,
    registered_intake,  # noqa: F811
) -> None:
    headers, _ = _design(client, identifier="Source application 499001")
    _archive()
    nothing = _matches(client, headers, "design")
    assert (nothing["items"], nothing["tracked_numbers"]) == ([], 0)


def test_a_foreign_design_with_the_same_number_is_not_matched(
    client: TestClient,
    registered_intake,  # noqa: F811
) -> None:
    headers, _ = _design(client, identifier="499001-001", jurisdiction="EU")
    _archive()
    assert _matches(client, headers, "design")["items"] == []
