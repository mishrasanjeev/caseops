"""Uday workbook, 2026-11-29: intake promotion, Matter tags and claim amounts.

Each test drives the HTTP contract the web screens use, so the rule the
screen relies on cannot drift away from the endpoint that enforces it.
"""
from __future__ import annotations

from fastapi.testclient import TestClient
from sqlalchemy import select

from caseops_api.db.models import AuditEvent
from caseops_api.db.session import get_session_factory
from caseops_api.schemas.matters import MAX_CLAIM_AMOUNT_MINOR, MAX_MATTER_LIST_TAGS
from tests.test_legalworkspace_matter_search_tags import (
    _auth,
    _bootstrap,
    _create_matter,
    _invite_member,
)

INTAKE_STATUSES = ("new", "triaging", "in_progress", "completed", "rejected")
PROMOTABLE_STATUSES = {"new", "triaging", "in_progress"}


def _create_intake(client: TestClient, token: str, title: str) -> dict[str, object]:
    response = client.post(
        "/api/intake/requests",
        headers=_auth(token),
        json={
            "title": title,
            "category": "litigation_support",
            "priority": "medium",
            "requester_name": "Uday Requester",
            "description": "Please review this request before it becomes a matter.",
        },
    )
    assert response.status_code == 200, response.text
    return response.json()


def _set_intake_status(
    client: TestClient, token: str, request_id: str, status: str
) -> dict[str, object]:
    response = client.patch(
        f"/api/intake/requests/{request_id}",
        headers=_auth(token),
        json={"status": status},
    )
    assert response.status_code == 200, response.text
    return response.json()


def test_intake_promotable_matches_promote_endpoint_for_every_status(
    client: TestClient,
) -> None:
    """The queue shows Promote exactly when the promote endpoint accepts it."""

    boot = _bootstrap(client, "uday-intake", "owner")
    token = str(boot["access_token"])

    for index, status in enumerate(INTAKE_STATUSES):
        created = _create_intake(client, token, f"Intake in {status} state")
        assert created["promotable"] is True
        updated = _set_intake_status(client, token, str(created["id"]), status)
        expected = status in PROMOTABLE_STATUSES
        assert updated["promotable"] is expected, status

        listed = client.get("/api/intake/requests", headers=_auth(token))
        assert listed.status_code == 200, listed.text
        row = next(r for r in listed.json()["requests"] if r["id"] == created["id"])
        assert row["promotable"] is expected, status

        promote = client.post(
            f"/api/intake/requests/{created['id']}/promote",
            headers=_auth(token),
            json={"matter_code": f"UDAY-INTAKE-{index}"},
        )
        if expected:
            assert promote.status_code == 200, (status, promote.text)
            body = promote.json()
            assert body["linked_matter_id"]
            # Once linked, the same request is no longer promotable.
            assert body["promotable"] is False
        else:
            assert promote.status_code == 409, (status, promote.text)
            detail = promote.json()["detail"]
            assert detail == f"Cannot promote a {status} intake request."
            assert "MatterIntakeStatus" not in detail


def test_rejected_intake_reopened_to_new_is_promotable_again(client: TestClient) -> None:
    """Rejection hides Promote; moving the request back restores it."""

    boot = _bootstrap(client, "uday-intake-reopen", "owner")
    token = str(boot["access_token"])
    created = _create_intake(client, token, "Rejected then reconsidered")
    rejected = _set_intake_status(client, token, str(created["id"]), "rejected")
    assert rejected["promotable"] is False
    reopened = _set_intake_status(client, token, str(created["id"]), "triaging")
    assert reopened["promotable"] is True
    promote = client.post(
        f"/api/intake/requests/{created['id']}/promote",
        headers=_auth(token),
        json={"matter_code": "UDAY-REOPENED-1"},
    )
    assert promote.status_code == 200, promote.text


def _tag(client: TestClient, token: str, name: str) -> dict[str, object]:
    response = client.post("/api/matter-tags/", headers=_auth(token), json={"name": name})
    assert response.status_code == 201, response.text
    return response.json()


def _assign(client: TestClient, token: str, matter_id: object, tag_id: object) -> None:
    response = client.post(
        f"/api/matters/{matter_id}/tags",
        headers=_auth(token),
        json={"tag_id": tag_id},
    )
    assert response.status_code == 200, response.text


def _codes(response) -> set[str]:
    assert response.status_code == 200, response.text
    return {row["matter_code"] for row in response.json()["matters"]}


def test_matter_list_filters_by_any_of_several_tags(client: TestClient) -> None:
    boot = _bootstrap(client, "uday-tags", "owner")
    token = str(boot["access_token"])
    consumer = _create_matter(client, token, "UDAY-TAG-1", status="intake")
    arbitration = _create_matter(client, token, "UDAY-TAG-2", status="intake")
    _create_matter(client, token, "UDAY-TAG-3", status="intake")
    tag_consumer = _tag(client, token, "Consumer")
    tag_arbitration = _tag(client, token, "Arbitration")
    _tag(client, token, "Unused")
    _assign(client, token, consumer["id"], tag_consumer["id"])
    _assign(client, token, arbitration["id"], tag_arbitration["id"])

    def listed(**params: str) -> set[str]:
        return _codes(client.get("/api/matters/", headers=_auth(token), params=params))

    assert listed(tags="consumer") == {"UDAY-TAG-1"}
    assert listed(tags="consumer,arbitration") == {"UDAY-TAG-1", "UDAY-TAG-2"}
    # Ids are accepted as well as slugs, and duplicates do not matter.
    assert listed(tags=f"{tag_arbitration['id']},arbitration") == {"UDAY-TAG-2"}
    assert listed(tags="unused") == set()
    # The single-tag parameter keeps working for existing callers.
    assert listed(tag="consumer") == {"UDAY-TAG-1"}
    # Combined with another filter the tag set still narrows the result.
    assert listed(tags="consumer,arbitration", q="UDAY-TAG-2") == {"UDAY-TAG-2"}

    too_many = ",".join(f"tag-{n}" for n in range(MAX_MATTER_LIST_TAGS + 1))
    refused = client.get("/api/matters/", headers=_auth(token), params={"tags": too_many})
    assert refused.status_code == 422, refused.text


def test_tags_filter_is_tenant_and_wall_scoped(client: TestClient) -> None:
    boot = _bootstrap(client, "uday-tags-acl", "owner")
    token = str(boot["access_token"])
    member_id, member_token = _invite_member(
        client,
        owner_token=token,
        company_slug=str(boot["company"]["slug"]),
        email="member@uday-tags-acl.in",
    )
    open_matter = _create_matter(client, token, "UDAY-ACL-OPEN", status="intake")
    walled = _create_matter(client, token, "UDAY-ACL-WALL", status="intake")
    shared = _tag(client, token, "Shared")
    secret = _tag(client, token, "Secret Client")
    _assign(client, token, open_matter["id"], shared["id"])
    _assign(client, token, walled["id"], secret["id"])
    wall = client.post(
        f"/api/matters/{walled['id']}/access/walls",
        headers=_auth(token),
        json={"excluded_membership_id": member_id, "reason": "Conflict"},
    )
    assert wall.status_code == 200, wall.text

    from caseops_api.services.matter_tags import DEFAULT_MATTER_TAGS, slugify_tag

    default_slugs = {slugify_tag(name) for name in DEFAULT_MATTER_TAGS}
    member_tags = client.get("/api/matter-tags/", headers=_auth(member_token)).json()
    member_slugs = [t["slug"] for t in member_tags["tags"]]
    assert "secret-client" not in member_slugs
    assert [slug for slug in member_slugs if slug not in default_slugs] == ["shared"]
    assert _codes(
        client.get(
            "/api/matters/",
            headers=_auth(member_token),
            params={"tags": "shared,secret-client"},
        )
    ) == {"UDAY-ACL-OPEN"}

    other = _bootstrap(client, "uday-tags-other", "owner")
    other_token = str(other["access_token"])
    _create_matter(client, other_token, "UDAY-OTHER-1", status="intake")
    assert _codes(
        client.get(
            "/api/matters/",
            headers=_auth(other_token),
            params={"tags": f"shared,{shared['id']}"},
        )
    ) == set()


def test_claim_amount_round_trips_through_edit_list_filters_and_audit(
    client: TestClient,
) -> None:
    boot = _bootstrap(client, "uday-claim", "owner")
    token = str(boot["access_token"])
    matter = _create_matter(client, token, "UDAY-CLAIM-1", status="intake")
    other = _create_matter(client, token, "UDAY-CLAIM-2", status="intake")
    assert matter["claim_amount_minor"] is None

    patched = client.patch(
        f"/api/matters/{matter['id']}",
        headers=_auth(token),
        json={
            "claim_amount_minor": 250_000_050,
            "claim_currency": "inr",
            "claim_amount_notes": "Principal plus interest to filing",
            "expected_updated_at": matter["updated_at"],
        },
    )
    assert patched.status_code == 200, patched.text
    body = patched.json()
    assert body["claim_amount_minor"] == 250_000_050
    assert body["claim_currency"] == "INR"
    assert body["claim_amount_notes"] == "Principal plus interest to filing"

    def listed(**params: int) -> set[str]:
        return _codes(client.get("/api/matters/", headers=_auth(token), params=params))

    assert listed(min_claim_amount_minor=250_000_000) == {"UDAY-CLAIM-1"}
    assert listed(max_claim_amount_minor=250_000_049) == set()
    assert "UDAY-CLAIM-2" not in listed(min_claim_amount_minor=0)

    with get_session_factory()() as session:
        events = list(
            session.scalars(
                select(AuditEvent)
                .where(AuditEvent.action == "matter.claim_amount.updated")
                .where(AuditEvent.target_id == matter["id"])
            )
        )
    assert len(events) == 1

    cleared = client.patch(
        f"/api/matters/{matter['id']}",
        headers=_auth(token),
        json={"claim_amount_minor": None, "expected_updated_at": body["updated_at"]},
    )
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["claim_amount_minor"] is None
    assert listed(min_claim_amount_minor=1) == set()
    assert other["claim_amount_minor"] is None


def test_claim_amount_ceiling_is_a_validation_error_not_a_server_error(
    client: TestClient,
) -> None:
    boot = _bootstrap(client, "uday-claim-max", "owner")
    token = str(boot["access_token"])
    matter = _create_matter(client, token, "UDAY-CLAIM-MAX", status="intake")

    at_ceiling = client.patch(
        f"/api/matters/{matter['id']}",
        headers=_auth(token),
        json={
            "claim_amount_minor": MAX_CLAIM_AMOUNT_MINOR,
            "expected_updated_at": matter["updated_at"],
        },
    )
    assert at_ceiling.status_code == 200, at_ceiling.text
    assert at_ceiling.json()["claim_amount_minor"] == MAX_CLAIM_AMOUNT_MINOR

    over = client.patch(
        f"/api/matters/{matter['id']}",
        headers=_auth(token),
        json={
            "claim_amount_minor": MAX_CLAIM_AMOUNT_MINOR + 1,
            "expected_updated_at": at_ceiling.json()["updated_at"],
        },
    )
    assert over.status_code == 422, over.text

    create_over = client.post(
        "/api/matters/",
        headers=_auth(token),
        json={
            "title": "Too large a claim",
            "matter_code": "UDAY-CLAIM-OVER",
            "practice_area": "Commercial",
            "forum_level": "high_court",
            "claim_amount_minor": MAX_CLAIM_AMOUNT_MINOR + 1,
        },
    )
    assert create_over.status_code == 422, create_over.text

    filter_over = client.get(
        "/api/matters/",
        headers=_auth(token),
        params={"min_claim_amount_minor": MAX_CLAIM_AMOUNT_MINOR + 1},
    )
    assert filter_over.status_code == 422, filter_over.text


def test_members_can_use_a_new_tag_but_not_one_used_only_on_hidden_matters(
    client: TestClient,
) -> None:
    """Review finding: members could never see a tag before it was assigned."""

    boot = _bootstrap(client, "uday-tags-member", "owner")
    token = str(boot["access_token"])
    member_id, member_token = _invite_member(
        client,
        owner_token=token,
        company_slug=str(boot["company"]["slug"]),
        email="associate@uday-tags-member.in",
    )
    open_matter = _create_matter(client, token, "UDAY-MEM-OPEN", status="intake")
    walled = _create_matter(client, token, "UDAY-MEM-WALL", status="intake")
    fresh = _tag(client, token, "Fresh Vocabulary")
    secret = _tag(client, token, "Walled Client Name")
    _assign(client, token, walled["id"], secret["id"])
    wall = client.post(
        f"/api/matters/{walled['id']}/access/walls",
        headers=_auth(token),
        json={"excluded_membership_id": member_id, "reason": "Conflict"},
    )
    assert wall.status_code == 200, wall.text

    listed = client.get("/api/matter-tags/", headers=_auth(member_token))
    assert listed.status_code == 200, listed.text
    slugs = [t["slug"] for t in listed.json()["tags"]]
    assert "fresh-vocabulary" in slugs
    assert "walled-client-name" not in slugs

    # The member can attach the unassigned tag, but not the hidden one.
    attached = client.post(
        f"/api/matters/{open_matter['id']}/tags",
        headers=_auth(member_token),
        json={"tag_id": fresh["id"]},
    )
    assert attached.status_code == 200, attached.text
    hidden = client.post(
        f"/api/matters/{open_matter['id']}/tags",
        headers=_auth(member_token),
        json={"tag_id": secret["id"]},
    )
    assert hidden.status_code == 404, hidden.text
    # Members still cannot add to the firm's vocabulary.
    create = client.post(
        "/api/matter-tags/", headers=_auth(member_token), json={"name": "Member Tag"}
    )
    assert create.status_code == 403, create.text


def test_responsible_lawyer_cannot_be_a_member_walled_off_the_matter(
    client: TestClient,
) -> None:
    """Review finding 8: the Edit Matter picker lists every active member."""

    boot = _bootstrap(client, "uday-resp-wall", "owner")
    token = str(boot["access_token"])
    walled_id, _ = _invite_member(
        client,
        owner_token=token,
        company_slug=str(boot["company"]["slug"]),
        email="walled@uday-resp-wall.in",
    )
    allowed_id, _ = _invite_member(
        client,
        owner_token=token,
        company_slug=str(boot["company"]["slug"]),
        email="allowed@uday-resp-wall.in",
    )
    matter = _create_matter(client, token, "UDAY-RESP-1", status="intake")
    wall = client.post(
        f"/api/matters/{matter['id']}/access/walls",
        headers=_auth(token),
        json={"excluded_membership_id": walled_id, "reason": "Conflict"},
    )
    assert wall.status_code == 200, wall.text
    current = client.get(f"/api/matters/{matter['id']}", headers=_auth(token)).json()

    refused = client.patch(
        f"/api/matters/{matter['id']}",
        headers=_auth(token),
        json={
            "responsible_lawyer_membership_id": walled_id,
            "expected_updated_at": current["updated_at"],
        },
    )
    assert refused.status_code == 400, refused.text
    assert "access to this Matter" in refused.json()["detail"]
    after = client.get(f"/api/matters/{matter['id']}", headers=_auth(token)).json()
    assert after["responsible_lawyer_membership_id"] is None

    accepted = client.patch(
        f"/api/matters/{matter['id']}",
        headers=_auth(token),
        json={
            "responsible_lawyer_membership_id": allowed_id,
            "expected_updated_at": after["updated_at"],
        },
    )
    assert accepted.status_code == 200, accepted.text
    assert accepted.json()["responsible_lawyer_membership_id"] == allowed_id


def test_responsible_lawyer_candidates_are_exactly_who_the_save_accepts(
    client: TestClient,
) -> None:
    """Codex review on #686: the picker offered members the save refuses."""

    boot = _bootstrap(client, "uday-resp-cand", "owner")
    token = str(boot["access_token"])
    slug = str(boot["company"]["slug"])
    walled_id, _ = _invite_member(
        client, owner_token=token, company_slug=slug, email="walled@uday-resp-cand.in"
    )
    allowed_id, _ = _invite_member(
        client, owner_token=token, company_slug=slug, email="allowed@uday-resp-cand.in"
    )
    matter = _create_matter(client, token, "UDAY-CAND-1", status="intake")
    wall = client.post(
        f"/api/matters/{matter['id']}/access/walls",
        headers=_auth(token),
        json={"excluded_membership_id": walled_id, "reason": "Conflict"},
    )
    assert wall.status_code == 200, wall.text

    listed = client.get(
        f"/api/matters/{matter['id']}/responsible-lawyer-candidates", headers=_auth(token)
    )
    assert listed.status_code == 200, listed.text
    candidates = set(listed.json()["membership_ids"])
    assert allowed_id in candidates
    assert walled_id not in candidates

    for membership_id, should_accept in ((walled_id, False), *((m, True) for m in candidates)):
        current = client.get(f"/api/matters/{matter['id']}", headers=_auth(token)).json()
        saved = client.patch(
            f"/api/matters/{matter['id']}",
            headers=_auth(token),
            json={
                "responsible_lawyer_membership_id": membership_id,
                "expected_updated_at": current["updated_at"],
            },
        )
        assert (saved.status_code == 200) is should_accept, (membership_id, saved.text)

    other = _bootstrap(client, "uday-resp-cand-other", "owner")
    hidden = client.get(
        f"/api/matters/{matter['id']}/responsible-lawyer-candidates",
        headers=_auth(str(other["access_token"])),
    )
    assert hidden.status_code == 404, hidden.text
