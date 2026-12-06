"""Search over the stored IP India journals (owner decision 2026-12-04).

"Keep the old ones stored ... this will make the local search itself deliver
better results." The search reads only the shared public stores, sends no
request anywhere, and cites the journal issue and page of every result. All
journal content here is synthetic.
"""

from __future__ import annotations

from datetime import date

from fastapi.testclient import TestClient

from tests.test_auth_company import auth_headers, bootstrap_company
from tests.test_ip_official_search_20261123 import _create_member
from tests.test_ip_patent_journal_archive_20261204 import NEW, _run, _site
from tests.test_ip_registry_journal_sync_20261204 import _advertise

URL = "/api/ip/journal-search"


def _archive() -> None:
    """Read the whole synthetic issue (two files a pass)."""

    source = _site()
    first = _run(source)
    assert first.documents_fetched == 2
    from datetime import timedelta

    from tests.test_ip_patent_journal_archive_20261204 import NOW

    assert _run(source, NOW + timedelta(hours=2)).documents_pending == 0


def _headers(client: TestClient) -> dict[str, str]:
    return auth_headers(str(bootstrap_company(client)["access_token"]))


def _search(client: TestClient, headers: dict[str, str], **params) -> dict:
    response = client.get(URL, headers=headers, params=params)
    assert response.status_code == 200, response.text
    return response.json()


def test_a_number_finds_every_notice_about_it_with_its_citation(client: TestClient) -> None:
    headers = _headers(client)
    _archive()

    grant = _search(client, headers, q="201911990021")
    [item] = grant["items"]
    assert (item["notice_kind"], item["patent_number"], item["office"]) == (
        "patent_grant",
        "699001",
        "DELHI",
    )
    # The citation a lawyer needs to check the source.
    assert (item["journal_number"], item["journal_date"], item["journal_page"]) == (
        "48/2026",
        "2026-11-27",
        "155237",
    )
    assert item["source_url"].startswith("https://search.ipindia.gov.in/IPOJournal/Journal/")
    assert "SYNTHETIC SYSTEM AND METHOD" in item["summary"]
    assert grant["has_more"] is False

    # The patent number and the design number find the same kind of row.
    assert _search(client, headers, q="699001")["items"][0]["application_number"] == (
        "201911990021"
    )
    design = _search(client, headers, q="499001-001")["items"]
    assert [row["notice_kind"] for row in design] == ["design_registration"]
    assert design[0]["classification"] == "24-02"
    # Typed without the view suffix.
    assert [row["design_number"] for row in _search(client, headers, q="499001")["items"]] == [
        "499001-001"
    ]
    # A number no stored issue prints finds nothing.
    assert _search(client, headers, q="145/MUM/2014")["items"] == []


def test_words_match_title_applicant_and_inventor_and_all_words_are_required(
    client: TestClient,
) -> None:
    headers = _headers(client)
    _archive()

    by_title = _search(client, headers, q="occupancy sensing")["items"]
    assert {row["application_number"] for row in by_title} == {"202611990001", "202611990777"}
    assert all(row["notice_kind"] == "patent_publication" for row in by_title)
    newest = by_title[0]
    assert newest["journal_number"] == "48/2026"
    assert newest["parties"][0] == "Synthetic University"
    assert newest["summary"].startswith("A synthetic system")
    # Applicant and inventor names are searchable; the address is not stored.
    assert _search(client, headers, q="SYNTHETIC UNIVERSITY")["items"]
    assert _search(client, headers, q="inventor two")["items"]
    assert _search(client, headers, q="example road")["items"] == []
    # Every word must be present.
    assert _search(client, headers, q="occupancy submarine")["items"] == []
    # LIKE wildcards are literal.
    assert _search(client, headers, q="%%")["items"] == []
    assert _search(client, headers, q="sens_ng")["items"] == []


def test_kind_and_date_filters_and_paging(client: TestClient) -> None:
    headers = _headers(client)
    _archive()

    designs = _search(client, headers, q="synthetic", kind="design_registration")["items"]
    assert designs and all(row["notice_kind"] == "design_registration" for row in designs)
    recent = _search(client, headers, q="occupancy", published_from="2026-11-25")["items"]
    assert [row["journal_number"] for row in recent] == ["48/2026"]
    older = _search(client, headers, q="occupancy", published_to="2026-11-21")["items"]
    assert [row["journal_number"] for row in older] == ["47/2026"]

    page_one = _search(client, headers, q="occupancy", limit=1)
    assert (len(page_one["items"]), page_one["has_more"]) == (1, True)
    page_two = _search(client, headers, q="occupancy", limit=1, offset=1)
    assert (len(page_two["items"]), page_two["has_more"]) == (1, False)
    assert page_one["items"][0]["id"] != page_two["items"][0]["id"]


def test_the_response_says_what_the_archive_covers(client: TestClient) -> None:
    headers = _headers(client)
    empty = _search(client, headers, q="anything")
    assert empty["items"] == []
    assert empty["coverage"] == {
        "files_read": 0,
        "earliest_journal_date": None,
        "latest_journal_date": None,
        "files_pending": 0,
    }

    source = _site()
    _run(source)  # two of four files read
    partial = _search(client, headers, q="anything")["coverage"]
    assert (partial["files_read"], partial["files_pending"]) == (2, 2)
    assert partial["latest_journal_date"] == "2026-11-27"


def test_trade_mark_advertisements_are_searched_separately(client: TestClient) -> None:
    headers = _headers(client)
    _archive()
    _advertise()
    _advertise(application_number="7099999", mark="SYNTHETIC BOREALIS", proprietor="Other Owner")

    by_mark = _search(client, headers, q="synthetic astra", source="trademark")
    [item] = by_mark["items"]
    assert (item["notice_kind"], item["application_number"], item["title"]) == (
        "trade_mark_advertisement",
        "7012345",
        "SYNTHETIC ASTRA",
    )
    assert item["parties"] == ["Synthetic Proprietor Private Limited"]
    assert item["classification"] == "9"
    assert (item["journal_number"], item["journal_page"]) == ("2190", "412")
    assert by_mark["coverage"]["files_read"] == 1
    assert _search(client, headers, q="other owner", source="trademark")["items"][0][
        "application_number"
    ] == "7099999"
    assert _search(client, headers, q="7012345", source="trademark")["items"][0]["title"] == (
        "SYNTHETIC ASTRA"
    )
    # The two sources do not bleed into each other.
    assert _search(client, headers, q="synthetic astra")["items"] == []
    assert _search(client, headers, q="occupancy", source="trademark")["items"] == []


def test_review_rows_are_never_returned(client: TestClient) -> None:
    headers = _headers(client)
    _advertise(application_number=None, status="needs_review", mark="UNREADABLE MARK")
    assert _search(client, headers, q="unreadable", source="trademark")["items"] == []


def test_search_needs_a_signed_in_member_who_can_read_ip_work(client: TestClient) -> None:
    assert client.get(URL, params={"q": "anything"}).status_code == 401
    owner = bootstrap_company(client)
    member_headers = auth_headers(_create_member(client, str(owner["access_token"])))
    # A member reads IP work, so can search the public archive.
    assert client.get(URL, headers=member_headers, params={"q": "anything"}).status_code == 200
    headers = auth_headers(str(owner["access_token"]))
    refused = ({"q": "a"}, {"q": "x" * 201}, {"q": "ok", "limit": 51}, {"q": "ok", "kind": "x"})
    for params in refused:
        assert client.get(URL, headers=headers, params=params).status_code == 422, params


def test_results_are_the_same_for_every_tenant(client: TestClient) -> None:
    """Public reference data: no tenant column, so nothing to leak or hide."""

    from tests.test_authorities import _bootstrap_second_company

    headers = _headers(client)
    other = auth_headers(str(_bootstrap_second_company(client)["access_token"]))
    _archive()
    assert NEW  # the synthetic issue the archive read
    first = _search(client, headers, q="occupancy sensing")
    second = _search(client, other, q="occupancy sensing")
    assert first == second
    assert first["items"][0]["event_date"] == date(2026, 11, 27).isoformat()
