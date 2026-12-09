"""The workspace search box reads two existing lists and nothing else.

UX rework Phase 2 (5 December 2026, SEC-036): the search box in the top bar
shows matters from ``GET /api/matters/?q=`` and clients from
``GET /api/clients/``. It adds no endpoint, so the only way a record could
reach the box is through one of these two responses. These tests pin that a
matter search by the matter's own words returns nothing to a person who is
walled from it, not granted on it, in another firm, or not signed in, and that
the client list stops at the firm.

The client list: since the owner decision of 5 December 2026 an ethical wall
also hides the client. A person walled from at least one of a client's matters
who can open none of them is sent no such client, so the search box, which
shows that same list, cannot name it either. ``test_client_wall_visibility_20261205.py``
pins that rule and every reader it covers (SEC-038). A client hidden only by a
restriction or by team scoping, with no wall, is still listed.
"""

from __future__ import annotations

from fastapi.testclient import TestClient

from tests.test_auth_company import auth_headers, bootstrap_company
from tests.test_ethical_walls import _invite_member

SECRET_WORD = "Kingfisher"


def _create_matter(client: TestClient, token: str, code: str, title: str) -> str:
    response = client.post(
        "/api/matters/",
        headers=auth_headers(token),
        json={
            "title": title,
            "matter_code": code,
            "client_name": f"{SECRET_WORD} Holdings",
            "practice_area": "Commercial",
            "forum_level": "high_court",
            "status": "active",
        },
    )
    assert response.status_code == 200, response.text
    return str(response.json()["id"])


def _search(client: TestClient, token: str, query: str) -> list[dict[str, object]]:
    response = client.get(
        "/api/matters/",
        headers=auth_headers(token),
        params={"q": query, "limit": 5},
    )
    assert response.status_code == 200, response.text
    return list(response.json()["matters"])


def _second_tenant(client: TestClient) -> str:
    response = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": "Search Tenant B",
            "company_slug": "search-tenant-b",
            "company_type": "law_firm",
            "owner_full_name": "Owner B",
            "owner_email": "owner@searchtenantb.in",
            "owner_password": "TenantBPass123!",
        },
    )
    assert response.status_code == 200, response.text
    return str(response.json()["access_token"])


def test_matter_search_never_returns_a_walled_or_ungranted_matter(client: TestClient) -> None:
    owner = str(bootstrap_company(client)["access_token"])
    open_id = _create_matter(client, owner, "SRCH-OPEN", f"{SECRET_WORD} supply dispute")
    walled_id = _create_matter(client, owner, "SRCH-WALL", f"{SECRET_WORD} merger advice")
    restricted_id = _create_matter(client, owner, "SRCH-REST", f"{SECRET_WORD} board inquiry")
    member_id, member = _invite_member(client, owner, "search-member@asterlegal.in")

    wall = client.post(
        f"/api/matters/{walled_id}/access/walls",
        headers=auth_headers(owner),
        json={"excluded_membership_id": member_id, "reason": "Conflict."},
    )
    assert wall.status_code == 200, wall.text
    restricted = client.post(
        f"/api/matters/{restricted_id}/access/restricted",
        headers=auth_headers(owner),
        json={"restricted": True},
    )
    assert restricted.status_code == 200, restricted.text

    # Positive control: the owner's search finds all three by the shared word.
    assert {row["id"] for row in _search(client, owner, SECRET_WORD)} == {
        open_id,
        walled_id,
        restricted_id,
    }

    # The member finds only the open one, whether searching by the shared
    # word, the hidden matter's own title words, its code or its client.
    assert [row["id"] for row in _search(client, member, SECRET_WORD)] == [open_id]
    for query in ("merger advice", "board inquiry", "SRCH-WALL", "SRCH-REST"):
        assert _search(client, member, query) == [], query
    serialized = str(_search(client, member, f"{SECRET_WORD} Holdings"))
    assert "merger advice" not in serialized
    assert "board inquiry" not in serialized


def test_matter_and_client_search_sources_stop_at_the_tenant(client: TestClient) -> None:
    owner_a = str(bootstrap_company(client)["access_token"])
    matter_a = _create_matter(client, owner_a, "SRCH-TEN", f"{SECRET_WORD} tenant matter")
    created = client.post(
        "/api/clients/",
        headers=auth_headers(owner_a),
        json={"name": f"{SECRET_WORD} Holdings", "client_type": "corporate"},
    )
    assert created.status_code == 200, created.text
    client_a = str(created.json()["id"])

    owner_b = _second_tenant(client)

    assert [row["id"] for row in _search(client, owner_a, SECRET_WORD)] == [matter_a]
    assert _search(client, owner_b, SECRET_WORD) == []
    assert _search(client, owner_b, "SRCH-TEN") == []

    listed_a = client.get("/api/clients/", headers=auth_headers(owner_a))
    assert listed_a.status_code == 200, listed_a.text
    assert client_a in {row["id"] for row in listed_a.json()["clients"]}
    listed_b = client.get("/api/clients/", headers=auth_headers(owner_b))
    assert listed_b.status_code == 200, listed_b.text
    assert SECRET_WORD not in listed_b.text
    assert listed_b.json()["clients"] == []


def test_search_sources_require_a_session(client: TestClient) -> None:
    owner = str(bootstrap_company(client)["access_token"])
    _create_matter(client, owner, "SRCH-ANON", f"{SECRET_WORD} anonymous probe")
    # Bootstrap leaves a session cookie on the test client; drop it so the
    # next requests carry no credentials at all.
    client.cookies.clear()
    assert client.get("/api/matters/", params={"q": SECRET_WORD}).status_code == 401
    assert client.get("/api/clients/").status_code == 401
