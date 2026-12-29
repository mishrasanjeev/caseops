"""An ethical wall also hides the client (owner decision, 5 December 2026; SEC-038).

A client is a firm-wide record, but that the firm acts for a client can be the
very thing a wall protects. The rule, in one place
(``record_access_policy.visible_clients_filter``): a member who is walled from
at least one of a client's Matters and can open none of that client's Matters
does not see the client. The owner sees every client.

These tests pin the rule on every reader that names a client to a firm member
or lets one be picked, and pin the list of readers itself, so a new reader of
client records has to be classified before it can ship.
"""

from __future__ import annotations

import re
from pathlib import Path

from fastapi.testclient import TestClient

from tests.test_auth_company import auth_headers, bootstrap_company
from tests.test_client_matter_links import _link, _member, _mk_client, _mk_matter

SERVICES = Path(__file__).resolve().parents[1] / "src" / "caseops_api"


def _wall(client: TestClient, owner: str, matter_id: str, membership_id: str) -> str:
    response = client.post(
        f"/api/matters/{matter_id}/access/walls",
        headers=auth_headers(owner),
        json={"excluded_membership_id": membership_id, "reason": "Acts for the other side."},
    )
    assert response.status_code == 200, response.text
    return str(response.json()["id"])


def _restrict(client: TestClient, owner: str, matter_id: str) -> None:
    response = client.post(
        f"/api/matters/{matter_id}/access/restricted",
        headers=auth_headers(owner),
        json={"restricted": True},
    )
    assert response.status_code == 200, response.text


def _problem(response) -> dict[str, object]:  # noqa: ANN001
    """The parts of an error a caller could tell two misses apart by."""
    body = response.json()
    return {key: body.get(key) for key in ("type", "title", "status", "detail", "code")}


def _client_names(client: TestClient, token: str) -> set[str]:
    response = client.get("/api/clients/", headers=auth_headers(token))
    assert response.status_code == 200, response.text
    return {row["name"] for row in response.json()["clients"]}


def _firm(client: TestClient) -> dict[str, object]:
    """One firm, one walled member, and a client for every case the rule names.

    The walled person is an admin: a wall binds admins too, and an admin holds
    every client capability, so each client route is reached and answers for
    the client itself rather than refusing the role first.
    """
    owner = str(bootstrap_company(client)["access_token"])
    member_id, member = _member(client, owner, role="admin")

    walled_only = _mk_client(client, owner, "Kingfisher Holdings")
    walled_and_open = _mk_client(client, owner, "Osprey Shipping")
    restricted_only = _mk_client(client, owner, "Heron Capital")
    no_matters = _mk_client(client, owner, "Kestrel Foods")
    open_only = _mk_client(client, owner, "Sparrow Textiles")

    walled = _mk_matter(client, owner, "WALL-ONLY", title="Kingfisher takeover defence")
    assert _link(client, owner, walled["id"], walled_only["id"]).status_code == 200
    wall_id = _wall(client, owner, walled["id"], member_id)

    second_walled = _mk_matter(client, owner, "WALL-TWO", title="Osprey merger advice")
    also_open = _mk_matter(client, owner, "OPEN-TWO", title="Osprey charter dispute")
    for matter in (second_walled, also_open):
        assert _link(client, owner, matter["id"], walled_and_open["id"]).status_code == 200
    _wall(client, owner, second_walled["id"], member_id)

    restricted = _mk_matter(client, owner, "REST-ONLY", title="Heron board inquiry")
    assert _link(client, owner, restricted["id"], restricted_only["id"]).status_code == 200
    _restrict(client, owner, restricted["id"])

    plain = _mk_matter(client, owner, "OPEN-ONLY", title="Sparrow supply dispute")
    assert _link(client, owner, plain["id"], open_only["id"]).status_code == 200

    return {
        "owner": owner,
        "member": member,
        "member_id": member_id,
        "hidden": walled_only,
        "walled_and_open": walled_and_open,
        "restricted_only": restricted_only,
        "no_matters": no_matters,
        "walled_matter": walled,
        "open_matter": plain,
        "wall_id": wall_id,
    }


def test_wall_hides_only_the_client_whose_every_matter_is_out_of_reach(client: TestClient) -> None:
    firm = _firm(client)
    everyone = {
        "Kingfisher Holdings",
        "Osprey Shipping",
        "Heron Capital",
        "Kestrel Foods",
        "Sparrow Textiles",
    }

    # The owner sees every client, as with Matters.
    assert _client_names(client, str(firm["owner"])) == everyone
    # The member loses exactly one: walled from its only Matter.
    #  - Osprey: walled from one Matter, can open another, so already knows the client.
    #  - Heron: out of reach by a restriction, not a wall, so the client stays.
    #  - Kestrel: no Matters at all.
    listed = client.get("/api/clients/", headers=auth_headers(str(firm["member"])))
    assert {row["name"] for row in listed.json()["clients"]} == everyone - {"Kingfisher Holdings"}
    assert "Kingfisher" not in listed.text
    assert str(firm["hidden"]["id"]) not in listed.text  # type: ignore[index]


def test_a_hidden_client_is_a_plain_miss_on_every_client_route(client: TestClient) -> None:
    firm = _firm(client)
    member = auth_headers(str(firm["member"]))
    hidden_id = firm["hidden"]["id"]  # type: ignore[index]
    unknown_id = "00000000-0000-0000-0000-000000000000"

    def call(method: str, suffix: str, body: dict[str, object] | None, client_id: str):  # noqa: ANN202
        return getattr(client, method)(
            f"/api/clients/{client_id}{suffix}", headers=member, **({"json": body} if body else {}),
        )

    for method, suffix, body in (
        ("get", "", None),
        ("patch", "", {"primary_contact_name": "Probe"}),
        ("delete", "", None),
        ("post", "/unarchive", None),
        ("get", "/kyc/documents", None),
    ):
        response = call(method, suffix, body, hidden_id)
        missing = call(method, suffix, body, unknown_id)
        # The route exists and answers a client that does not exist with its
        # own "Client not found"; the hidden client gets exactly that answer.
        assert missing.status_code == 404, (method, suffix, missing.text)
        assert missing.json()["detail"] == "Client not found.", (method, suffix, missing.text)
        assert response.status_code == 404, (method, suffix, response.text)
        assert _problem(response) == _problem(missing), (method, suffix)
        assert "Kingfisher" not in response.text

    # It cannot be linked to a Matter the member can open either.
    refused = _link(
        client, str(firm["member"]), firm["open_matter"]["id"], hidden_id,  # type: ignore[index]
    )
    assert refused.status_code == 404, refused.text
    assert "Kingfisher" not in refused.text

    # Nothing changed underneath: the owner still reads the client unchanged.
    seen = client.get(f"/api/clients/{hidden_id}", headers=auth_headers(str(firm["owner"])))
    assert seen.status_code == 200
    assert seen.json()["name"] == "Kingfisher Holdings"
    assert seen.json()["primary_contact_name"] is None
    assert seen.json()["is_active"] is True


def test_tag_suggestions_and_the_assistant_do_not_name_a_hidden_client(client: TestClient) -> None:
    firm = _firm(client)
    owner, member = auth_headers(str(firm["owner"])), auth_headers(str(firm["member"]))
    open_matter_id = firm["open_matter"]["id"]  # type: ignore[index]

    # Tag suggestions offer known clients as tags.
    for headers, expected in ((owner, True), (member, False)):
        suggestions = client.get(f"/api/matters/{open_matter_id}/tag-suggestions", headers=headers)
        assert suggestions.status_code == 200, suggestions.text
        assert ("Kingfisher" in suggestions.text) is expected, suggestions.text
        assert "Sparrow" in suggestions.text

    # The assistant's scope search lists clients to choose from.
    policy = client.patch(
        "/api/admin/tenant-ai-policy",
        headers=owner,
        json={
            "expected_version": 1,
            "workspace_assistant_enabled": True,
            "assistant_retention_days": 30,
            "allowed_models_assistant": ["caseops-mock-1"],
        },
    )
    assert policy.status_code == 200, policy.text
    for headers, expected in ((owner, True), (member, False)):
        options = client.get(
            "/api/workspace-assistant/scope-options", headers=headers, params={"q": "Kingfisher"},
        )
        assert options.status_code == 200, options.text
        clients = [row for row in options.json()["items"] if row["scope_type"] == "client"]
        assert bool(clients) is expected, options.text
    # A client the member may see is still offered to them.
    visible = client.get(
        "/api/workspace-assistant/scope-options", headers=member, params={"q": "Sparrow"},
    )
    assert [row["label"] for row in visible.json()["items"] if row["scope_type"] == "client"] == [
        "Sparrow Textiles",
    ]


def test_the_client_returns_when_the_wall_goes_or_a_matter_opens(client: TestClient) -> None:
    firm = _firm(client)
    owner, member = str(firm["owner"]), str(firm["member"])
    assert "Kingfisher Holdings" not in _client_names(client, member)

    # A second, open Matter for the same client: the member now knows the client.
    second = _mk_matter(client, owner, "WALL-OPEN", title="Kingfisher lease renewal")
    assert _link(client, owner, second["id"], firm["hidden"]["id"]).status_code == 200  # type: ignore[index]
    assert "Kingfisher Holdings" in _client_names(client, member)
    profile = client.get(f"/api/clients/{firm['hidden']['id']}", headers=auth_headers(member))  # type: ignore[index]
    assert profile.status_code == 200
    # The walled Matter itself stays out of the profile.
    assert [row["matter_code"] for row in profile.json()["matters"]] == ["WALL-OPEN"]
    assert "takeover defence" not in profile.text


def test_removing_the_wall_shows_the_client_again(client: TestClient) -> None:
    firm = _firm(client)
    owner, member = str(firm["owner"]), str(firm["member"])
    assert "Kingfisher Holdings" not in _client_names(client, member)

    removed = client.delete(
        f"/api/matters/{firm['walled_matter']['id']}/access/walls/{firm['wall_id']}",  # type: ignore[index]
        headers=auth_headers(owner),
    )
    assert removed.status_code == 204, removed.text
    assert "Kingfisher Holdings" in _client_names(client, member)


def test_another_firm_is_unaffected_and_sees_nothing(client: TestClient) -> None:
    firm = _firm(client)
    other = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": "Client Wall Tenant B",
            "company_slug": "client-wall-tenant-b",
            "company_type": "law_firm",
            "owner_full_name": "Owner B",
            "owner_email": "owner@clientwallb.in",
            "owner_password": "TenantBPass123!",
        },
    )
    assert other.status_code == 200, other.text
    other_owner = str(other.json()["access_token"])
    client.cookies.clear()
    assert _client_names(client, other_owner) == set()
    probe = client.get(
        f"/api/clients/{firm['hidden']['id']}", headers=auth_headers(other_owner),  # type: ignore[index]
    )
    assert probe.status_code == 404


def test_unlinking_or_naming_a_hidden_client_answers_like_a_client_that_does_not_exist(
    client: TestClient,
) -> None:
    firm = _firm(client)
    member = str(firm["member"])
    hidden_id = str(firm["hidden"]["id"])  # type: ignore[index]
    unknown_id = "00000000-0000-0000-0000-000000000000"
    open_matter_id = str(firm["open_matter"]["id"])  # type: ignore[index]

    # Unlink: without the rule a hidden client would answer "no such
    # assignment" and an unknown one "Client not found", which tells them apart.
    hidden = client.delete(
        f"/api/matters/{open_matter_id}/clients/{hidden_id}", headers=auth_headers(member),
    )
    unknown = client.delete(
        f"/api/matters/{open_matter_id}/clients/{unknown_id}", headers=auth_headers(member),
    )
    assert unknown.status_code == 404, unknown.text
    assert hidden.status_code == 404, hidden.text
    assert _problem(hidden) == _problem(unknown)

    # A new Matter cannot name the hidden client either, and is not created.
    for client_id in (hidden_id, unknown_id):
        refused = client.post(
            "/api/matters/",
            headers=auth_headers(member),
            json={
                "title": "Probe matter",
                "matter_code": f"PROBE-{client_id[:4]}",
                "practice_area": "civil",
                "forum_level": "high_court",
                "status": "active",
                "client_id": client_id,
            },
        )
        assert refused.status_code == 404, (client_id, refused.text)
        assert "Kingfisher" not in refused.text
    listed = client.get(
        "/api/matters/", headers=auth_headers(str(firm["owner"])), params={"q": "PROBE-"},
    )
    assert listed.json()["matters"] == []


def _run_check(client: TestClient, token: str, matter_id: str, name: str) -> dict:
    response = client.post(
        f"/api/matters/{matter_id}/conflict-checks",
        headers=auth_headers(token),
        json={"opposing_party_name": name, "related_party_names": []},
    )
    assert response.status_code == 200, response.text
    return response.json()


def test_a_conflict_check_does_not_name_a_client_or_matter_the_reader_cannot_open(
    client: TestClient,
) -> None:
    firm = _firm(client)
    owner, member = str(firm["owner"]), str(firm["member"])
    open_matter_id = str(firm["open_matter"]["id"])  # type: ignore[index]
    hidden_id = str(firm["hidden"]["id"])  # type: ignore[index]
    walled_matter_id = str(firm["walled_matter"]["id"])  # type: ignore[index]

    # Positive control: the owner's scan names the client.
    by_owner = _run_check(client, owner, open_matter_id, "Kingfisher Holdings")
    assert {(row["kind"], row["id"]) for row in by_owner["candidates"]} >= {("client", hidden_id)}
    assert "Kingfisher Holdings" in {row["name"] for row in by_owner["candidates"]}

    # The walled member's own scan finds the same match, and is told only
    # that a record they cannot open matched.
    by_member = _run_check(client, member, open_matter_id, "Kingfisher Holdings")
    assert by_member["status"] == "pending", "a hidden match still needs review"
    assert by_member["candidates"] == [
        {
            "kind": "matter",
            "id": "hidden",
            "name": "A record you cannot open",
            "overlap_reason": (
                "One of these names matched a client or matter you cannot open. "
                "Ask the workspace owner to review this check."
            ),
            "similarity": 0.0,
        },
    ]

    # The owner's earlier scan, stored on a Matter the member can open, is cut
    # the same way when the member reads it; nothing of the hidden record
    # reaches them by name, id or Matter code.
    listed = client.get(
        f"/api/matters/{open_matter_id}/conflict-checks", headers=auth_headers(member),
    )
    assert listed.status_code == 200, listed.text
    # (The name the checker typed is the check's own input on a Matter the
    # member can open, so it is there; no match carries it.)
    for needle in (hidden_id, walled_matter_id, "WALL-ONLY", "takeover"):
        assert needle not in listed.text, needle
    for check in listed.json()["checks"]:
        assert [row["id"] for row in check["candidates"]] == ["hidden"]
        assert [row["name"] for row in check["candidates"]] == ["A record you cannot open"]
    # The owner reads the same stored checks whole.
    whole = client.get(
        f"/api/matters/{open_matter_id}/conflict-checks", headers=auth_headers(owner),
    )
    assert all(
        ("client", hidden_id) in {(row["kind"], row["id"]) for row in check["candidates"]}
        for check in whole.json()["checks"]
    )

    # A match one cannot see cannot be cleared or waived by that person...
    refused = client.patch(
        f"/api/conflict-checks/{by_member['id']}",
        headers=auth_headers(member),
        json={"status": "cleared"},
    )
    assert refused.status_code == 403, refused.text
    assert "Kingfisher" not in refused.text
    # ...and can by the owner, who sees it.
    cleared = client.patch(
        f"/api/conflict-checks/{by_member['id']}",
        headers=auth_headers(owner),
        json={"status": "cleared"},
    )
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["status"] == "cleared"

    # A match the member may see is shown to them as before.
    seen = _run_check(client, member, open_matter_id, "Osprey Shipping")
    assert "Osprey Shipping" in {row["name"] for row in seen["candidates"]}
    assert all(row["id"] != "hidden" for row in seen["candidates"] if row["kind"] == "client")


def test_a_patent_family_keeps_its_own_client_for_a_writer_later_walled_from_it(
    client: TestClient,
) -> None:
    """The family record already shows its client to anyone who can open it.

    Refusing that same client on a correction would stop a person fixing a
    record they hold; a different hidden client still cannot be chosen.
    """
    owner = str(bootstrap_company(client)["access_token"])
    member_id, member = _member(client, owner, role="admin")
    held = _mk_client(client, owner, "Kingfisher Holdings")
    other_hidden = _mk_client(client, owner, "Merlin Aerospace")
    families = "/api/ip/patents/families"
    created = client.post(
        families,
        headers={**auth_headers(member), "Idempotency-Key": "client-wall-family-1"},
        json={
            "title": "Confidential substrate invention",
            "client_id": held["id"],
            "disclosure_date": "2026-09-05",
            "disclosure_narrative": "Original inventor disclosure.",
        },
    )
    assert created.status_code == 201, created.text
    family = created.json()

    # Afterwards the member is walled from the only Matter of each client.
    for code, target in (("WALL-FAM", held), ("WALL-OTH", other_hidden)):
        matter = _mk_matter(client, owner, code)
        assert _link(client, owner, matter["id"], target["id"]).status_code == 200
        _wall(client, owner, matter["id"], member_id)
    assert {"Kingfisher Holdings", "Merlin Aerospace"}.isdisjoint(_client_names(client, member))

    def correct(current: dict, **changes: object):  # noqa: ANN202
        return client.post(
            f"{families}/{current['id']}/corrections",
            headers=auth_headers(member),
            json={
                "expected_version": current["version"],
                "expected_lifecycle_version": current["lifecycle_version"],
                "reason": "Correct original inventor disclosure transcription.",
                "facts": {**current["facts"], **changes},
            },
        )

    # Keeping the family's own client: the correction is saved.
    kept = correct(family, title="Corrected invention title")
    assert kept.status_code == 200, kept.text
    assert kept.json()["facts"]["client_id"] == held["id"]
    assert kept.json()["facts"]["title"] == "Corrected invention title"

    # Moving it to another hidden client is refused like a client that does
    # not exist, and the family is unchanged.
    moved = correct(kept.json(), client_id=other_hidden["id"])
    assert moved.status_code == 404, moved.text
    assert "Merlin" not in moved.text
    unknown = correct(kept.json(), client_id="00000000-0000-0000-0000-000000000000")
    assert _problem(moved) == _problem(unknown)
    after = client.get(f"{families}/{family['id']}", headers=auth_headers(member))
    assert after.json()["facts"]["client_id"] == held["id"]


def test_known_limit_a_taken_name_is_refused_even_when_its_client_is_hidden(
    client: TestClient,
) -> None:
    """A recorded limit, not a goal.

    Client names are unique per firm and type. A walled person who tries to
    create a client under a hidden client's exact name is refused, and the
    refusal tells them the name is taken. Allowing the duplicate would give
    the firm two records for one client, which is worse; the plan records
    this as a limit of the rule for the owner (section 15).
    """
    firm = _firm(client)
    refused = client.post(
        "/api/clients/",
        headers=auth_headers(str(firm["member"])),
        json={"name": "Kingfisher Holdings", "client_type": "corporate"},
    )
    assert refused.status_code == 409, refused.text


# Every module that reads Client rows, and how the rule applies to it. A module
# that composes the rule is "filtered". A module that does not is listed with
# the reason it is exempt. A new reader fails this test until it is classified.
CLIENT_READERS: dict[str, str] = {
    "services/clients.py": "filtered",
    "services/client_access.py": "filtered",
    "services/matter_tags.py": "filtered",
    "services/ip_specialist.py": "filtered",
    "services/ip_patent_families.py": "filtered",
    "services/private_retrieval.py": "filtered",
    "services/workspace_assistant.py": "filtered",
    "services/workspace_assistant_transcript.py": "filtered",
    # The scan compares against every client of the firm on purpose; the rule
    # is applied to what a reader is shown (see the conflict-check test above).
    "services/conflict_checks.py": "filtered",
    "services/drafting_prefill.py": "filtered",
    # Firm-side Shared Client Space hydration and creation compose visible_clients_filter;
    # the unauthenticated zero-seat business intake pre-check scans all firm clients on
    # purpose without naming any client record.
    "services/shared_spaces.py": "filtered",
    "services/enterprise_iam_governance.py": (
        "India DPDP Act 2023 statutory DSAR export, legal-hold check, and Right-to-Erasure "
        "compliance jobs executed by workspace owners/admins across all tenant records for "
        "a verified data principal."
    ),
    "services/invoice_notifications.py": (
        "Reads only active clients explicitly linked to the updated Matter within the same "
        "company to queue automatic billing emails; never exposes Client rows to firm readers."
    ),
    "services/next_hearing.py": (
        "Reads only clients explicitly linked to the updated Matter within the same "
        "company to queue automatic next-hearing emails; never exposes Client rows to firm readers."
    ),
    "services/portal_matters.py": (
        "Read for an external portal user, who is scoped by a grant on one Matter, "
        "not by firm membership or walls."
    ),
    "services/client_kyc_documents.py": (
        "The firm-side paths load the client through client_access.get_client_model, which "
        "is filtered; the read in this module is the portal user's, scoped by a Matter grant."
    ),
    # Reads a client only through the Matter an IP docket is linked to, and names,
    # groups on, filters by and searches it only where that Matter passes the
    # Matter rule for the reader. That rule is stricter and implies this one: a
    # person who can open one of a client's Matters may see the client. It also
    # covers the client name typed on a Matter, which has no Client row.
    # tests/test_ip_portfolio_client_wall_20261205.py proves it for each reader.
    "services/ip_portfolio.py": "filtered by the Matter rule",
    "services/private_retrieval_jobs.py": (
        "Builds and repairs the search index as the system. No member reads through it; "
        "private_retrieval applies the rule when a member retrieves."
    ),
    "services/notice_email.py": "filtered",
}


def test_every_reader_of_client_records_is_classified() -> None:
    pattern = re.compile(r"select\(\s*Client\b|\.join\(\s*Client\b")
    found: dict[str, bool] = {}
    for path in sorted(SERVICES.rglob("*.py")):
        text = path.read_text(encoding="utf-8")
        if pattern.search(text):
            relative = path.relative_to(SERVICES).as_posix()
            found[relative] = "visible_clients_filter" in text

    assert sorted(found) == sorted(CLIENT_READERS), (
        "A module reads Client rows without being classified here, or a classified "
        "module no longer reads them."
    )
    for module, classification in CLIENT_READERS.items():
        if classification == "filtered":
            assert found[module], f"{module} is marked filtered but does not compose the rule"
        elif classification == "filtered by the Matter rule":
            assert module in MATTER_RULE_USES, f"{module} needs its counts in MATTER_RULE_USES"
        else:
            assert len(classification) > 40, f"{module} needs a real reason for its exemption"


# How many times each module composes the rule. The check above only proves
# the name appears somewhere in a module; a module with several client reads
# could lose the rule on one of them unseen. A change to any count must be a
# decision: a new read that composes the rule raises it, and a read that drops
# the rule lowers it and fails here.
RULE_USES: dict[str, int] = {
    "services/client_access.py": 1,
    "services/clients.py": 4,
    "services/conflict_checks.py": 1,
    "services/drafting_prefill.py": 2,
    "services/ip_patent_families.py": 1,
    "services/ip_specialist.py": 1,
    "services/matter_tags.py": 1,
    "services/notice_email.py": 1,
    "services/private_retrieval.py": 2,
    "services/shared_spaces.py": 2,
    "services/workspace_assistant.py": 3,
    "services/workspace_assistant_transcript.py": 1,
}


def test_each_module_composes_the_rule_the_recorded_number_of_times() -> None:
    uses: dict[str, int] = {}
    for path in sorted(SERVICES.rglob("*.py")):
        relative = path.relative_to(SERVICES).as_posix()
        if relative == "services/record_access_policy.py":
            continue
        count = len(re.findall(r"\bvisible_clients_filter\(", path.read_text(encoding="utf-8")))
        if count:
            uses[relative] = count
    assert uses == RULE_USES


# Modules that show a client by way of a Matter, and so compose the Matter rule
# in place of the client rule, with how many times each composes either. The
# portfolio builds its one gate from visible_matters_filter; its export prints
# the client from the portfolio's rows and composes neither.
MATTER_RULE_USES: dict[str, dict[str, int]] = {
    "services/ip_portfolio.py": {"visible_clients_filter": 0, "visible_matters_filter": 1},
    "services/ip_portfolio_workflow.py": {"visible_clients_filter": 0, "visible_matters_filter": 0},
}


def test_each_matter_rule_module_composes_it_the_recorded_number_of_times() -> None:
    for module, expected in MATTER_RULE_USES.items():
        text = (SERVICES / module).read_text(encoding="utf-8")
        uses = {rule: len(re.findall(rf"\b{rule}\(", text)) for rule in expected}
        assert uses == expected, module
