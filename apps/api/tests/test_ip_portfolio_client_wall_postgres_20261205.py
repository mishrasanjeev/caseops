"""Portfolio reads stay linear with the Matter rule on every read of a Matter's facts (SEC-038).

The portfolio names, groups on, filters by and searches a linked Matter's
client, responsible lawyer and team only where the reader can open that
Matter. For anyone but the owner that puts the Matter policy's wall, grant
and team seeks inside the group key and beside the client, lawyer and team
filters and search. A policy seek planned badly is how the portfolio
reached the 60 s statement timeout on 2026-11-06, so these reads are planned
here on PostgreSQL with a matter-linked portfolio, active walls and the
retained revoked rows a long-lived tenant has.

The group-by-client view had no plan coverage before this (the earlier tests
read the families grouped by mark), so the owner's reads are checked too.
"""

import pytest
from sqlalchemy import text

from tests.test_auth_company import auth_headers
from tests.test_client_matter_links import _link, _member, _mk_client, _mk_matter
from tests.test_client_wall_visibility_20261205 import _wall
from tests.test_ip_portfolio_policy_estimate_postgres_20261106 import WIDTH, _portfolio_rescans

pytestmark = pytest.mark.postgres

CLIENTS = 50
# At this size PostgreSQL reads the whole assignments table (one row per
# Matter) for each record's client rather than use its matter_id index, so
# the owner's family reads do MATTERS x linked records of work: 200,000 here,
# under the harness's 250,000 bound. Raise MATTERS and that bound trips
# without any change in plan shape.
MATTERS = 200
UNLINKED_EVERY = 7
RETAINED_REVOKED_PER_MATTER = 2
SEARCH = "Wall estimate client"
TEAM = "Brand desk"
# The bootstrap owner, who is every Matter's responsible lawyer here.
LAWYER = "sanjay"


def _client_name(index: int) -> str:
    return f"{SEARCH} {index:02d}"


def _walled(matter: int) -> bool:
    """Matter ``matter`` belongs to client ``matter % CLIENTS`` (four Matters each).

    The member is walled from every Matter of the first twenty clients, which
    hides those clients, and from two of the four Matters of the next ten.
    """
    client = matter % CLIENTS
    return client < 20 or (client < 30 and matter < MATTERS // 2)


# Dockets in id order, numbered from one. Every seventh stays unlinked, as an
# imported portfolio is; the rest are spread over the Matters in code order.
# Seven shares no factor with the Matter count, so every Matter of every
# client carries four or five records.
LINKED_MATTERS = [
    number % MATTERS for number in range(1, WIDTH + 1) if number % UNLINKED_EVERY
]
UNLINKED = WIDTH - len(LINKED_MATTERS)
HIDDEN_FROM_MEMBER = sum(_walled(matter) for matter in LINKED_MATTERS)
assert set(LINKED_MATTERS) == set(range(MATTERS))


def _records_of(client: int, *, member: bool) -> int:
    return sum(
        1
        for matter in LINKED_MATTERS
        if matter % CLIENTS == client and not (member and _walled(matter))
    )


def _first_page_of_families(*, member: bool) -> list[tuple[str, int]]:
    """The 25 largest client families a reader is shown, in the page's order."""
    families = [
        (_client_name(client), _records_of(client, member=member)) for client in range(CLIENTS)
    ]
    shown = [family for family in families if family[1]]
    return sorted(shown, key=lambda family: (-family[1], family[0].lower()))[:25]


def _matter_linked_portfolio(state: dict):
    def readers(client, actor):
        owner = str(actor["access_token"])
        member_id, member = _member(client, owner, role="admin")
        clients = [_mk_client(client, owner, _client_name(index)) for index in range(CLIENTS)]
        team = client.post(
            "/api/teams/", headers=auth_headers(owner), json={"name": TEAM, "slug": "brand-desk"}
        )
        assert team.status_code == 201, team.text
        state.update(team_id=team.json()["id"], lawyer_id=actor["membership"]["id"])
        for _path, params in state["requests"].values():
            for key, value in params.items():
                if value in ("{team_id}", "{lawyer_id}"):
                    params[key] = state[value.strip("{}")]
        for index in range(MATTERS):
            matter = _mk_matter(
                client,
                owner,
                f"CWE-{index:04d}",
                team_id=state["team_id"],
                responsible_lawyer_membership_id=state["lawyer_id"],
            )
            linked = _link(client, owner, matter["id"], clients[index % CLIENTS]["id"])
            assert linked.status_code == 200, linked.text
            if _walled(index):
                _wall(client, owner, matter["id"], member_id)
        state.update(company_id=actor["company"]["id"], member_id=member_id)
        headers = {**actor["headers"], **auth_headers(member)}
        return {label: headers for label in state["member_labels"]}

    def prepare(connection):
        scope = {"company": state["company_id"], "member": state["member_id"]}
        linked = connection.execute(
            text(
                "WITH dockets AS ("
                "  SELECT id, row_number() OVER (ORDER BY id) AS number FROM ip_docket_records"
                "  WHERE company_id = CAST(:company AS VARCHAR)"
                "), linked_matters AS ("
                "  SELECT id, row_number() OVER (ORDER BY matter_code) - 1 AS position FROM matters"
                "  WHERE company_id = CAST(:company AS VARCHAR) AND matter_code LIKE 'CWE-%'"
                ") UPDATE ip_docket_records AS record SET matter_id = linked_matters.id"
                " FROM dockets JOIN linked_matters"
                "   ON linked_matters.position = dockets.number % :matters"
                " WHERE record.id = dockets.id AND dockets.number % :unlinked_every <> 0"
            ),
            {**scope, "matters": MATTERS, "unlinked_every": UNLINKED_EVERY},
        )
        assert linked.rowcount == len(LINKED_MATTERS)
        # Revoked rows never match the policy, but they give the Matter walls
        # and grants the statistics a long-lived tenant has.
        for table, subject, extra_column, extra_value in (
            ("ethical_walls", "excluded_membership_id", "", ""),
            ("matter_access_grants", "membership_id", ", access_level", ", 'member'"),
        ):
            connection.execute(
                text(
                    f"INSERT INTO {table} (id, company_id, matter_id, {subject}, revoked_at, "
                    f"record_version, created_at{extra_column}) "
                    "SELECT gen_random_uuid()::text, CAST(:company AS VARCHAR), matters.id, "
                    f"CAST(:member AS VARCHAR), now(), 1, now(){extra_value} "
                    "FROM matters, generate_series(1, :copies) "
                    "WHERE matters.company_id = CAST(:company AS VARCHAR)"
                ),
                {**scope, "copies": RETAINED_REVOKED_PER_MATTER},
            )

    return readers, prepare


def test_client_reads_of_a_matter_linked_portfolio_never_rescan_per_docket(
    isolated_postgres_client, monkeypatch, record_property
):
    hidden, half_hidden, open_client = _client_name(3), _client_name(25), _client_name(41)
    member_requests = {
        "member-page": ("/api/ip/portfolio", {"limit": 50}),
        "member-families": ("/api/ip/portfolio/families", {"grouping": "client"}),
        "member-filter-hidden": ("/api/ip/portfolio", {"client": hidden, "limit": 50}),
        "member-filter-half": ("/api/ip/portfolio", {"client": half_hidden, "limit": 50}),
        "member-filter-open": ("/api/ip/portfolio", {"client": open_client, "limit": 50}),
        "member-filter-families": (
            "/api/ip/portfolio/families",
            {"grouping": "client", "client": half_hidden},
        ),
        "member-search": ("/api/ip/portfolio", {"query": SEARCH, "limit": 50}),
        "member-search-families": (
            "/api/ip/portfolio/families",
            {"grouping": "client", "query": SEARCH},
        ),
        # The renewal filter stages its own materialised facts inside the scope.
        "member-tracker-families": (
            "/api/ip/portfolio/families",
            {"grouping": "client", "renewal_tracker_state": "missing"},
        ),
        # The responsible lawyer and team are the Matter's facts too.
        "member-filter-team": ("/api/ip/portfolio", {"team_id": "{team_id}", "limit": 50}),
        "member-filter-lawyer": (
            "/api/ip/portfolio",
            {"responsible_membership_id": "{lawyer_id}", "limit": 50},
        ),
        "member-search-lawyer": ("/api/ip/portfolio", {"query": LAWYER, "limit": 50}),
        "member-search-team": ("/api/ip/portfolio", {"query": TEAM, "limit": 50}),
    }
    owner_requests = {
        "owner-families": ("/api/ip/portfolio/families", {"grouping": "client"}),
        "owner-filter": ("/api/ip/portfolio", {"client": hidden, "limit": 50}),
        "owner-filter-team": ("/api/ip/portfolio", {"team_id": "{team_id}", "limit": 50}),
        "owner-search-lawyer": ("/api/ip/portfolio", {"query": LAWYER, "limit": 50}),
        "owner-search": ("/api/ip/portfolio", {"query": SEARCH, "limit": 50}),
        "owner-search-families": (
            "/api/ip/portfolio/families",
            {"grouping": "client", "query": SEARCH},
        ),
    }
    # Ids that exist only once the hook has made them are filled in there.
    state: dict = {
        "member_labels": set(member_requests),
        "requests": {**member_requests, **owner_requests},
    }
    readers, prepare = _matter_linked_portfolio(state)
    bodies: dict = {}
    rescans = _portfolio_rescans(
        isolated_postgres_client,
        monkeypatch,
        record_property,
        {**member_requests, **owner_requests},
        prepare=prepare,
        bodies=bodies,
        readers=readers,
    )

    # The plans are only worth reading if the reads returned the right scope.
    assert bodies["member-page"]["counts"]["total"] == WIDTH
    assert {row["client_name"] for row in bodies["member-page"]["rows"]}.isdisjoint(
        {_client_name(index) for index in range(20)}
    )
    for label, expected in (
        ("member-filter-hidden", 0),
        ("member-filter-half", _records_of(25, member=True)),
        ("member-filter-open", _records_of(41, member=True)),
        ("owner-filter", _records_of(3, member=False)),
        ("member-search", len(LINKED_MATTERS) - HIDDEN_FROM_MEMBER),
        ("owner-search", len(LINKED_MATTERS)),
        ("member-filter-team", len(LINKED_MATTERS) - HIDDEN_FROM_MEMBER),
        ("member-filter-lawyer", len(LINKED_MATTERS) - HIDDEN_FROM_MEMBER),
        ("member-search-lawyer", len(LINKED_MATTERS) - HIDDEN_FROM_MEMBER),
        ("member-search-team", len(LINKED_MATTERS) - HIDDEN_FROM_MEMBER),
        ("owner-filter-team", len(LINKED_MATTERS)),
        ("owner-search-lawyer", len(LINKED_MATTERS)),
    ):
        assert bodies[label]["counts"]["total"] == expected, label
    # The hidden client has records, and the half-hidden one loses some of its own.
    assert _records_of(3, member=False) > 0
    assert 0 < _records_of(25, member=True) < _records_of(25, member=False)

    assert bodies["owner-families"]["ungrouped_member_count"] == UNLINKED
    assert bodies["member-families"]["ungrouped_member_count"] == UNLINKED + HIDDEN_FROM_MEMBER
    # A search that matched by client leaves out what the member cannot be shown.
    assert bodies["owner-search-families"]["ungrouped_member_count"] == 0
    assert bodies["member-search-families"]["ungrouped_member_count"] == 0
    half = bodies["member-filter-families"]
    assert [(row["label"], row["member_count"]) for row in half["families"]] == [
        (half_hidden, _records_of(25, member=True))
    ]
    assert half["ungrouped_member_count"] == 0
    # Each family is the size the reader may see, in the page's own order: the
    # member is shown none of the twenty hidden clients, and only the open
    # half of the ten half-hidden ones.
    for label, member in (("member-families", True), ("owner-families", False)):
        page = [(row["label"], row["member_count"]) for row in bodies[label]["families"]]
        assert page == _first_page_of_families(member=member), label
    assert {row["label"] for row in bodies["member-families"]["families"]}.isdisjoint(
        {_client_name(index) for index in range(20)}
    )

    assert rescans == {}
