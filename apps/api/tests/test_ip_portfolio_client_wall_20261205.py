"""The IP portfolio shows a Matter's facts only to a reader who can open that Matter (SEC-038).

IP docket access is its own policy: a person may open an IP docket whose linked
Matter they cannot open. The portfolio used to hand that person the Matter's
client, responsible lawyer and team all the same, in each row, in the
group-by-client view, through its filters, through search, and in the export.
A person walled from a Matter could read who it is for and who runs it from
the mark, or confirm a guess by filtering for a name.

The rule now: the portfolio shows, groups on, filters by, searches and exports
a linked Matter's client, responsible lawyer and team only when that Matter
passes ``visible_matters_filter`` for the reader. Otherwise the row stays in
the portfolio without them, as a record that has none, and the
group-by-client view counts it with the records that have no client.

That one test also covers the older free-text ``Matter.client_name``, which has
no ``Client`` record for the client rule to hide.
"""

from __future__ import annotations

import csv
import io
import re
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from tests.test_auth_company import auth_headers, bootstrap_company
from tests.test_client_matter_links import _link, _member, _mk_client, _mk_matter
from tests.test_client_wall_visibility_20261205 import _restrict, _wall
from tests.test_ip_portfolio_listing import _application, _asset, _docket
from tests.test_ip_report_foundation import _preview

SERVICES = Path(__file__).resolve().parents[1] / "src" / "caseops_api" / "services"

# Mark title -> the client each reader is shown for it.
OWNER_SEES = {
    "Halcyon": "Kingfisher Holdings",
    "Pelagic": "Osprey Shipping",
    "Mariner": "Osprey Shipping",
    "Wader": "Heron Capital",
    "Loomcraft": "Sparrow Textiles",
    "Talon": "Falcon Traders",
    "Plainmark": None,
}
MEMBER_SEES = {
    # Walled from the only Matter of this client.
    "Halcyon": None,
    # Walled from this Matter; the same client's other Matter is open.
    "Pelagic": None,
    "Mariner": "Osprey Shipping",
    # The Matter is restricted, with no wall: still a Matter the member cannot open.
    "Wader": None,
    "Loomcraft": "Sparrow Textiles",
    # Walled Matter whose client is only the older free-text name.
    "Talon": None,
    "Plainmark": None,
}
HIDDEN_NAMES = ("Kingfisher", "Heron", "Falcon")


@pytest.fixture(
    params=["client", pytest.param("isolated_postgres_client", marks=pytest.mark.postgres)]
)
def api(request) -> TestClient:
    """Every case runs on SQLite and, with ``-m postgres``, on PostgreSQL.

    The client families are worked out in a materialised step that only
    PostgreSQL has, and the two databases type a boolean column differently.
    """
    return request.getfixturevalue(request.param)


def _mark(api: TestClient, owner: str, matter: dict, title: str) -> dict:
    headers = auth_headers(owner)
    docket = _docket(api, headers, matter_id=matter["id"], title=title)
    asset = _asset(api, headers, docket_id=docket["id"], title=title)
    return _application(api, headers, docket_id=docket["id"], asset_id=asset["id"])


def _firm(api: TestClient) -> dict[str, object]:
    """One firm and one admin member, with a mark on a Matter of every kind.

    The member is an admin: a wall binds admins too, and an admin holds every
    IP capability, so each portfolio route is reached. Every IP docket is
    unrestricted, so the member may open all seven records.
    """
    owner = str(bootstrap_company(api)["access_token"])
    member_id, member = _member(api, owner, role="admin")

    kingfisher = _mk_client(api, owner, "Kingfisher Holdings")
    osprey = _mk_client(api, owner, "Osprey Shipping")
    heron = _mk_client(api, owner, "Heron Capital")
    sparrow = _mk_client(api, owner, "Sparrow Textiles")

    def matter(code: str, linked: dict | None = None, **extra: object) -> dict:
        row = _mk_matter(api, owner, code, **extra)
        if linked is not None:
            assert _link(api, owner, row["id"], linked["id"]).status_code == 200
        return row

    walled = matter("WALL-ONLY", kingfisher)
    wall_id = _wall(api, owner, walled["id"], member_id)
    second_walled = matter("WALL-TWO", osprey)
    _wall(api, owner, second_walled["id"], member_id)
    also_open = matter("OPEN-TWO", osprey)
    restricted = matter("REST-ONLY", heron)
    _restrict(api, owner, restricted["id"])
    plain = matter("OPEN-ONLY", sparrow)
    legacy = matter("WALL-LEGACY", client_name="Falcon Traders")
    _wall(api, owner, legacy["id"], member_id)
    no_client = matter("NO-CLIENT")

    marks = {
        title: _mark(api, owner, linked_matter, title)
        for title, linked_matter in (
            ("Halcyon", walled),
            ("Pelagic", second_walled),
            ("Mariner", also_open),
            ("Wader", restricted),
            ("Loomcraft", plain),
            ("Talon", legacy),
            ("Plainmark", no_client),
        )
    }
    return {
        "owner": owner,
        "member": member,
        "member_id": member_id,
        "marks": marks,
        "kingfisher": kingfisher,
        "osprey": osprey,
        "walled_matter": walled,
        "wall_id": wall_id,
    }


def _rows(api: TestClient, token: str, **params: object) -> dict:
    response = api.get("/api/ip/portfolio", headers=auth_headers(token), params=params)
    assert response.status_code == 200, response.text
    return response.json()


def _clients_by_mark(body: dict) -> dict[str, str | None]:
    return {row["asset_title"]: row["client_name"] for row in body["rows"]}


def _families(api: TestClient, token: str, **params: object) -> dict:
    response = api.get(
        "/api/ip/portfolio/families",
        headers=auth_headers(token),
        params={"grouping": "client", **params},
    )
    assert response.status_code == 200, response.text
    return response.json()


def _export(
    api: TestClient,
    token: str,
    *,
    filters: dict | None = None,
    columns: list[str] | None = None,
) -> list[dict[str, str]]:
    headers = auth_headers(token)
    payload = {
        "format": "csv",
        "filters": filters or {},
        "columns": columns or ["mark", "client"],
        "row_limit": 50000,
    }
    preview = api.post("/api/ip/portfolio/exports/preview", headers=headers, json=payload)
    assert preview.status_code == 200, preview.text
    queued = api.post(
        "/api/ip/portfolio/exports",
        headers=headers,
        json={**payload, "preview_token": preview.json()["preview_token"]},
    )
    assert queued.status_code == 202, queued.text
    job_id = queued.json()["id"]
    job = api.get(f"/api/ip/portfolio/exports/{job_id}", headers=headers)
    assert job.json()["status"] == "completed", job.text
    assert job.json()["row_count"] == preview.json()["row_count"]
    download = api.get(f"/api/ip/portfolio/exports/{job_id}/download", headers=headers)
    assert download.status_code == 200, download.text
    return list(csv.DictReader(io.StringIO(download.content.decode("utf-8-sig"))))


def test_rows_name_a_client_only_for_a_matter_the_reader_can_open(api: TestClient) -> None:
    firm = _firm(api)

    # Positive control: the owner reads every client, as before.
    by_owner = _rows(api, str(firm["owner"]))
    assert by_owner["counts"]["total"] == 7
    assert _clients_by_mark(by_owner) == OWNER_SEES

    # The member may open all seven IP records; the wall is on the Matter.
    listed = api.get("/api/ip/portfolio", headers=auth_headers(str(firm["member"])))
    assert listed.status_code == 200, listed.text
    assert listed.json()["counts"]["total"] == 7
    assert _clients_by_mark(listed.json()) == MEMBER_SEES
    for name in HIDDEN_NAMES:
        assert name not in listed.text, name
    assert str(firm["kingfisher"]["id"]) not in listed.text  # type: ignore[index]


def test_group_by_client_counts_a_hidden_client_with_the_records_that_have_none(
    api: TestClient,
) -> None:
    firm = _firm(api)
    marks: dict[str, dict] = firm["marks"]  # type: ignore[assignment]

    by_owner = _families(api, str(firm["owner"]))
    assert [(row["label"], row["member_count"]) for row in by_owner["families"]] == [
        ("Osprey Shipping", 2),
        ("Falcon Traders", 1),
        ("Heron Capital", 1),
        ("Kingfisher Holdings", 1),
        ("Sparrow Textiles", 1),
    ]
    assert by_owner["ungrouped_member_count"] == 1

    grouped = api.get(
        "/api/ip/portfolio/families",
        headers=auth_headers(str(firm["member"])),
        params={"grouping": "client"},
    )
    assert grouped.status_code == 200, grouped.text
    by_member = grouped.json()
    assert [(row["label"], row["member_count"]) for row in by_member["families"]] == [
        ("Osprey Shipping", 1),
        ("Sparrow Textiles", 1),
    ]
    # Five records have no client to show: the one that never had one, and
    # the four whose Matter the member cannot open.
    assert by_member["ungrouped_member_count"] == 5
    for name in HIDDEN_NAMES:
        assert name not in grouped.text, name
    assert str(firm["kingfisher"]["id"]) not in grouped.text  # type: ignore[index]
    # The client the member knows is grouped on the open Matter's record only.
    osprey = by_member["families"][0]
    assert osprey["family_key"] == firm["osprey"]["id"]  # type: ignore[index]
    assert [row["application_id"] for row in osprey["members"]] == [marks["Mariner"]["id"]]


def test_families_and_the_list_agree_for_each_reader_under_the_same_filter(
    api: TestClient,
) -> None:
    """Every record of a filtered scope is in one family or in the ungrouped count."""
    firm = _firm(api)
    known = {
        str(firm["owner"]): {name for name in OWNER_SEES.values() if name},
        str(firm["member"]): {name for name in MEMBER_SEES.values() if name},
    }
    for token, labels in known.items():
        for params in (
            {},
            {"include_inactive": True},
            {"jurisdiction": "IN"},
            {"query": "mark"},
            {"client": "Osprey Shipping"},
            {"renewal_tracker_state": "missing"},
            {"application_date_from": "2000-01-01"},
        ):
            total = _rows(api, token, **params)["counts"]["total"]
            grouped = _families(api, token, limit=100, **params)
            assert grouped["next_cursor"] is None
            assert {row["label"] for row in grouped["families"]} <= labels, params
            members = [
                member["application_id"]
                for family in grouped["families"]
                for member in family["members"]
            ]
            assert len(members) == len(set(members)), params
            assert len(members) + grouped["ungrouped_member_count"] == total, params


def test_group_by_client_pages_each_family_once_with_a_steady_ungrouped_count(
    api: TestClient,
) -> None:
    firm = _firm(api)
    for token, expected, ungrouped in (
        (
            str(firm["owner"]),
            [
                ("Osprey Shipping", 2),
                ("Falcon Traders", 1),
                ("Heron Capital", 1),
                ("Kingfisher Holdings", 1),
                ("Sparrow Textiles", 1),
            ],
            1,
        ),
        (str(firm["member"]), [("Osprey Shipping", 1), ("Sparrow Textiles", 1)], 5),
    ):
        seen: list[tuple[str, int]] = []
        members: list[str] = []
        cursor: str | None = None
        for _page in range(len(expected) + 1):
            params: dict[str, object] = {"limit": 1}
            if cursor:
                params["cursor"] = cursor
            page = _families(api, token, **params)
            assert page["ungrouped_member_count"] == ungrouped
            for family in page["families"]:
                seen.append((family["label"], family["member_count"]))
                members += [member["application_id"] for member in family["members"]]
            cursor = page["next_cursor"]
            if cursor is None:
                break
        assert cursor is None, "the last page must not offer another"
        assert seen == expected
        # No record is listed under two families, and none of the seven is lost.
        assert len(members) == len(set(members)) == 7 - ungrouped


def test_two_families_with_one_name_are_each_paged_once(api: TestClient) -> None:
    """A client record and a typed name that read alike are two families.

    They tie on size and on name, so the page order falls to the family key.
    """
    owner = str(bootstrap_company(api)["access_token"])
    linked = _mk_matter(api, owner, "TWIN-LINKED")
    twin = _mk_client(api, owner, "Twin Harbour")
    assert _link(api, owner, linked["id"], twin["id"]).status_code == 200
    typed = _mk_matter(api, owner, "TWIN-TYPED", client_name="Twin Harbour")
    marks = {
        _mark(api, owner, linked, "Quayside")["id"],
        _mark(api, owner, typed, "Breakwater")["id"],
    }

    keys: list[str] = []
    members: list[str] = []
    cursor: str | None = None
    for _page in range(3):
        params: dict[str, object] = {"limit": 1}
        if cursor:
            params["cursor"] = cursor
        page = _families(api, owner, **params)
        for family in page["families"]:
            assert (family["label"], family["member_count"]) == ("Twin Harbour", 1)
            keys.append(family["family_key"])
            members += [member["application_id"] for member in family["members"]]
        cursor = page["next_cursor"]
        if cursor is None:
            break
    assert cursor is None
    assert keys == sorted(keys) and len(set(keys)) == 2, keys
    assert twin["id"] in keys
    assert set(members) == marks and len(members) == 2


def test_a_team_scoped_matter_keeps_its_client_from_a_person_outside_the_team(
    api: TestClient,
) -> None:
    """The gate is the whole Matter rule, so team scoping hides the client too."""
    owner = str(bootstrap_company(api)["access_token"])
    _member_id, member = _member(api, owner, role="admin")
    created = api.post(
        "/api/teams/",
        headers=auth_headers(owner),
        json={"name": "Patent group", "slug": "patent-group"},
    )
    assert created.status_code == 201, created.text
    matter = _mk_matter(api, owner, "TEAM-ONLY", team_id=created.json()["id"])
    wren = _mk_client(api, owner, "Wren Robotics")
    assert _link(api, owner, matter["id"], wren["id"]).status_code == 200
    _mark(api, owner, matter, "Nestbox")

    # Until scoping is on, the Matter is open to the member, and so is its client.
    assert _clients_by_mark(_rows(api, member)) == {"Nestbox": "Wren Robotics"}

    scoped = api.put("/api/teams/scoping", headers=auth_headers(owner), json={"enabled": True})
    assert scoped.status_code == 200, scoped.text

    assert _clients_by_mark(_rows(api, member)) == {"Nestbox": None}
    assert _rows(api, member, client="Wren Robotics")["counts"]["total"] == 0
    assert _rows(api, member, query="wren")["counts"]["total"] == 0
    grouped = _families(api, member)
    assert (grouped["families"], grouped["ungrouped_member_count"]) == ([], 1)
    assert _clients_by_mark(_rows(api, owner)) == {"Nestbox": "Wren Robotics"}
    # The team the Matter is scoped to is the Matter's too.
    team_id = created.json()["id"]
    assert [row["team_id"] for row in _rows(api, member)["rows"]] == [None]
    assert _rows(api, member, team_id=team_id)["counts"]["total"] == 0
    assert _rows(api, member, query="patent group")["counts"]["total"] == 0
    assert [row["team_name"] for row in _rows(api, owner)["rows"]] == ["Patent group"]


def test_client_filter_cannot_confirm_a_client_the_reader_may_not_see(
    api: TestClient,
) -> None:
    firm = _firm(api)
    owner, member = str(firm["owner"]), str(firm["member"])

    for name, owner_marks, member_marks in (
        ("Kingfisher Holdings", {"Halcyon"}, set()),
        ("Falcon Traders", {"Talon"}, set()),
        ("Heron Capital", {"Wader"}, set()),
        ("Osprey Shipping", {"Pelagic", "Mariner"}, {"Mariner"}),
        ("Sparrow Textiles", {"Loomcraft"}, {"Loomcraft"}),
    ):
        for token, expected in ((owner, owner_marks), (member, member_marks)):
            body = _rows(api, token, client=name)
            assert {row["asset_title"] for row in body["rows"]} == expected, (name, token == owner)
            # The count is of the filtered scope, so it cannot confirm the name either.
            assert body["counts"]["total"] == len(expected), (name, token == owner)
            grouped = _families(api, token, client=name)
            assert sum(row["member_count"] for row in grouped["families"]) == len(expected)
            assert grouped["ungrouped_member_count"] == 0


def test_search_cannot_find_a_record_by_a_client_the_reader_may_not_see(
    api: TestClient,
) -> None:
    firm = _firm(api)
    owner, member = str(firm["owner"]), str(firm["member"])

    for query, owner_marks, member_marks in (
        ("kingfisher", {"Halcyon"}, set()),
        ("falcon", {"Talon"}, set()),
        ("heron", {"Wader"}, set()),
        ("osprey", {"Pelagic", "Mariner"}, {"Mariner"}),
        ("sparrow", {"Loomcraft"}, {"Loomcraft"}),
        # A record is still found by its own facts, whoever its client is.
        ("halcyon", {"Halcyon"}, {"Halcyon"}),
    ):
        for token, expected in ((owner, owner_marks), (member, member_marks)):
            body = _rows(api, token, query=query)
            assert {row["asset_title"] for row in body["rows"]} == expected, (query, token == owner)
            assert body["counts"]["total"] == len(expected), (query, token == owner)


def test_export_leaves_the_client_column_empty_for_a_matter_the_reader_cannot_open(
    api: TestClient,
) -> None:
    firm = _firm(api)
    owner, member = str(firm["owner"]), str(firm["member"])

    by_owner = {row["Mark"]: row["Client"] or None for row in _export(api, owner)}
    assert by_owner == OWNER_SEES

    by_member = {row["Mark"]: row["Client"] or None for row in _export(api, member)}
    assert by_member == MEMBER_SEES

    # An export filtered by a hidden client is empty, like the screen.
    assert _export(api, member, filters={"client": ["Kingfisher Holdings"]}) == []
    by_owner_filtered = _export(api, owner, filters={"client": ["Kingfisher Holdings"]})
    assert [row["Mark"] for row in by_owner_filtered] == ["Halcyon"]


def test_the_portfolio_register_report_carries_the_same_rows(api: TestClient) -> None:
    """The register report is built from the portfolio rows, client included."""
    firm = _firm(api)
    for token, expected in (
        (str(firm["owner"]), OWNER_SEES),
        (str(firm["member"]), MEMBER_SEES),
    ):
        report = _preview(api, auth_headers(token), "portfolio_register")
        assert report.status_code == 200, report.text
        for name in {name for name in OWNER_SEES.values() if name}:
            assert (name in report.text) is (name in expected.values()), name


STAFF = ("responsible_lawyer", "responsible_membership_id", "team_name", "team_id")


def _staffed_firm(api: TestClient) -> dict[str, object]:
    """Three Matters run by one lawyer in one team: walled, restricted and open.

    The walled admin may open all three IP records. Team scoping is off, so
    the team itself hides nothing.
    """
    owner = str(bootstrap_company(api)["access_token"])
    member_id, member = _member(api, owner, role="admin")
    hired = api.post(
        "/api/companies/current/users",
        headers=auth_headers(owner),
        json={
            "full_name": "Priya Raman",
            "email": "priya.raman@asterlegal.in",
            "password": "PriyaRaman123!",
            "role": "member",
        },
    )
    assert hired.status_code == 200, hired.text
    lawyer_id = str(hired.json()["membership_id"])
    team = api.post(
        "/api/teams/",
        headers=auth_headers(owner),
        json={"name": "Trademark desk", "slug": "trademark-desk"},
    )
    assert team.status_code == 201, team.text
    team_id = str(team.json()["id"])

    def matter(code: str) -> dict:
        # The lawyer is also the assignee, who keeps a restricted Matter: an IP
        # record's lawyer must be able to reach its Matter.
        return _mk_matter(
            api,
            owner,
            code,
            assignee_membership_id=lawyer_id,
            responsible_lawyer_membership_id=lawyer_id,
            team_id=team_id,
        )

    walled, restricted = matter("STAFF-WALL"), matter("STAFF-REST")
    open_matter = matter("STAFF-OPEN")
    wall_id = _wall(api, owner, walled["id"], member_id)
    _restrict(api, owner, restricted["id"])
    for linked, title in ((walled, "Halcyon"), (restricted, "Wader"), (open_matter, "Loomcraft")):
        _mark(api, owner, linked, title)
    return {
        "owner": owner,
        "member": member,
        "lawyer_id": lawyer_id,
        "team_id": team_id,
        "walled_matter": walled,
        "wall_id": wall_id,
    }


def _staff_by_mark(body: dict) -> dict[str, tuple]:
    return {row["asset_title"]: tuple(row[key] for key in STAFF) for row in body["rows"]}


def test_rows_name_the_lawyer_and_team_only_for_a_matter_the_reader_can_open(
    api: TestClient,
) -> None:
    firm = _staffed_firm(api)
    staffed = ("Priya Raman", firm["lawyer_id"], "Trademark desk", firm["team_id"])
    blank = (None, None, None, None)

    by_owner = _rows(api, str(firm["owner"]))
    assert _staff_by_mark(by_owner) == {"Halcyon": staffed, "Wader": staffed, "Loomcraft": staffed}

    by_member = _rows(api, str(firm["member"]))
    assert by_member["counts"]["total"] == 3
    assert _staff_by_mark(by_member) == {"Halcyon": blank, "Wader": blank, "Loomcraft": staffed}

    # The register report is built from the same rows.
    report = _preview(api, auth_headers(str(firm["member"])), "portfolio_register")
    assert report.status_code == 200, report.text
    assert _staff_by_mark(report.json()) == _staff_by_mark(by_member)


def test_lawyer_and_team_filters_and_search_cannot_confirm_who_runs_a_hidden_matter(
    api: TestClient,
) -> None:
    firm = _staffed_firm(api)
    owner, member = str(firm["owner"]), str(firm["member"])
    everything = {"Halcyon", "Wader", "Loomcraft"}

    for params in (
        {"responsible_membership_id": firm["lawyer_id"]},
        {"team_id": firm["team_id"]},
        {"query": "priya"},
        {"query": "trademark desk"},
    ):
        for token, expected in ((owner, everything), (member, {"Loomcraft"})):
            body = _rows(api, token, **params)
            assert {row["asset_title"] for row in body["rows"]} == expected, params
            assert body["counts"]["total"] == len(expected), params
    # A record is still found by its own facts.
    assert _rows(api, member, query="halcyon")["counts"]["total"] == 1


def test_export_leaves_the_lawyer_and_team_empty_for_a_matter_the_reader_cannot_open(
    api: TestClient,
) -> None:
    firm = _staffed_firm(api)
    columns = ["mark", "responsible_lawyer", "team"]
    staffed, blank = ("Priya Raman", "Trademark desk"), ("", "")

    def exported(token: str, filters: dict | None = None) -> dict[str, tuple[str, str]]:
        rows = _export(api, token, filters=filters, columns=columns)
        return {row["Mark"]: (row["Responsible lawyer"], row["Team"]) for row in rows}

    owner, member = str(firm["owner"]), str(firm["member"])
    assert exported(owner) == {"Halcyon": staffed, "Wader": staffed, "Loomcraft": staffed}
    assert exported(member) == {"Halcyon": blank, "Wader": blank, "Loomcraft": staffed}
    assert exported(member, {"team_id": [firm["team_id"]]}) == {"Loomcraft": staffed}


def test_the_lawyer_and_team_return_when_the_wall_is_removed(api: TestClient) -> None:
    firm = _staffed_firm(api)
    owner, member = str(firm["owner"]), str(firm["member"])
    assert _staff_by_mark(_rows(api, member))["Halcyon"] == (None, None, None, None)

    removed = api.delete(
        f"/api/matters/{firm['walled_matter']['id']}/access/walls/{firm['wall_id']}",  # type: ignore[index]
        headers=auth_headers(owner),
    )
    assert removed.status_code == 204, removed.text
    assert _staff_by_mark(_rows(api, member))["Halcyon"] == (
        "Priya Raman", firm["lawyer_id"], "Trademark desk", firm["team_id"],
    )
    assert _rows(api, member, query="priya")["counts"]["total"] == 2


def test_the_client_returns_when_the_wall_is_removed(api: TestClient) -> None:
    firm = _firm(api)
    owner, member = str(firm["owner"]), str(firm["member"])
    assert _clients_by_mark(_rows(api, member))["Halcyon"] is None

    removed = api.delete(
        f"/api/matters/{firm['walled_matter']['id']}/access/walls/{firm['wall_id']}",  # type: ignore[index]
        headers=auth_headers(owner),
    )
    assert removed.status_code == 204, removed.text

    assert _clients_by_mark(_rows(api, member))["Halcyon"] == "Kingfisher Holdings"
    filtered = _rows(api, member, client="Kingfisher Holdings")
    assert {row["asset_title"] for row in filtered["rows"]} == {"Halcyon"}
    assert ("Kingfisher Holdings", 1) in [
        (row["label"], row["member_count"]) for row in _families(api, member)["families"]
    ]


# The portfolio reads a Matter's client, lawyer and team only through the
# Matter an IP docket is linked to, so its gate is the Matter rule rather than
# the client rule, which it implies: a person who can open one of a client's
# Matters may see the client. The cases above are the proof. This is a
# tripwire beside them: it counts the reads the portfolio makes today, so
# adding one in the same words changes a number and sends its author here. A
# read spelt another way is not caught.
def test_the_portfolio_reads_a_matters_facts_in_the_counted_places_only() -> None:
    portfolio = (SERVICES / "ip_portfolio.py").read_text(encoding="utf-8")

    def count(pattern: str) -> int:
        return len(re.findall(pattern, portfolio, flags=re.MULTILINE))

    # One gate, built from the Matter policy and nothing else...
    assert count(r"\bvisible_matters_filter\(") == 1
    # ...built once for the scope, once for the rows and once for the families...
    assert count(r"\b_linked_matter_readable\(session, context=context\)") == 3
    # ...leading the client, lawyer and team filters and the Matter part of search...
    assert count(r"^\s+matter_readable,$") == 3
    assert count(r"\bwhere\(matter_readable, Matter\.team_id\.in_\(") == 1
    # ...and both group expressions, the key and the label.
    assert count(r"\(matter_readable, func\.coalesce\(") == 2
    # The reads: a linked client's name and id, the name typed on the Matter,
    # and the Matter's responsible lawyer and team.
    assert count(r"\bClient\.name\b") == 4
    assert count(r"\bselect\(MatterClientAssignment\.client_id\)") == 1
    assert count(r"\b[Mm]atter\.client_name\b") == 4
    assert count(r"\b[Mm]atter\.responsible_lawyer_membership_id\b") == 3
    assert count(r"\b[Mm]atter\.team_id\b") == 3

    # The export takes these from the portfolio row and reads none itself.
    workflow = (SERVICES / "ip_portfolio_workflow.py").read_text(encoding="utf-8")
    assert '"client": ("Client", lambda row: row.client_name or "")' in workflow
    assert "lambda row: row.responsible_lawyer or" in workflow
    assert '"team": ("Team", lambda row: row.team_name or "")' in workflow
    assert not re.search(
        r"\bClient\b|\bMatter\.(client_name|responsible_lawyer_membership_id|team_id)\b",
        workflow.replace('("Client",', ""),
    )
