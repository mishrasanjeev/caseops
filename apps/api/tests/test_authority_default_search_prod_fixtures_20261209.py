"""Production verification still finds its own synthetic judgments.

J05/M04, M15 (FT-020B). The production-only spec
``tests/e2e/iplf-063b-intelligent-review-2026-08-28-prod.spec.ts`` starts by
searching for three one-sentence synthetic judgments that
``scripts/bootstrap_ip_production_qa.py`` writes into the shared collection.
A judgment search now leaves out judgments under 3,000 characters, so that
search must ask for them. The spec runs only against production, after a
release; a mistake there is found three hours into production verification.
These tests hold the spec's request to what the API needs, here.
"""
from __future__ import annotations

import re
from pathlib import Path

from fastapi.testclient import TestClient

from caseops_api.db.session import get_session_factory
from caseops_api.scripts.bootstrap_ip_production_qa import (
    ensure_ip_production_qa,
    ensure_ip_production_qa_review_fixture,
)
from tests.test_auth_company import auth_headers, bootstrap_company

REPO = Path(__file__).resolve().parents[3]
SPEC = REPO / "tests" / "e2e" / "iplf-063b-intelligent-review-2026-08-28-prod.spec.ts"
FIXTURE_TITLES = {
    "IPLF 063B production QA supporting authority",
    "IPLF 063B production QA contrary authority",
    "IPLF 063B production QA inaccessible authority",
}


def _spec_search_body() -> dict[str, object]:
    """The body the production spec posts to the judgment search."""
    source = SPEC.read_text(encoding="utf-8")
    call = source.split("/api/authorities/search`", 1)[1]
    data = call.split("data: {", 1)[1].split("},", 1)[0]
    body: dict[str, object] = {}
    for key, value in re.findall(r"^\s*([a-z_]+):\s*(\"[^\"]*\"|true|false),?\s*$", data, re.M):
        body[key] = {"true": True, "false": False}.get(value, value.strip('"'))
    return body


def _seed_review_fixtures() -> None:
    with get_session_factory()() as session:
        tenant = ensure_ip_production_qa(
            session,
            company_name="CaseOps IP QA Default Search",
            company_slug="caseops-ip-qa-default-search",
            owner_full_name="CaseOps IP QA Bot",
            owner_email="ip-qa-default-search@caseops.ai",
            owner_password="ProductionQa2026!Safe",
        )
        ensure_ip_production_qa_review_fixture(
            session, company_id=tenant.company_id, membership_id=tenant.membership_id,
        )


def _titles(client: TestClient, token: str, body: dict[str, object]) -> set[str]:
    response = client.post("/api/authorities/search", headers=auth_headers(token), json=body)
    assert response.status_code == 200, response.text
    return {result["title"] for result in response.json()["results"]}


def test_the_production_spec_asks_for_short_judgments() -> None:
    assert _spec_search_body() == {
        "query": "IPLF 063B production QA",
        "mode": "keyword",
        "language": "any",
        "include_short": True,
    }


def test_the_production_spec_request_finds_the_review_fixtures(client: TestClient) -> None:
    token = str(bootstrap_company(client)["access_token"])
    _seed_review_fixtures()

    assert _titles(client, token, _spec_search_body()) == FIXTURE_TITLES


def test_without_that_request_the_review_fixtures_are_left_out(client: TestClient) -> None:
    """They are one sentence long. This is the request the spec made before:
    had it been left alone, production verification would have found none."""
    token = str(bootstrap_company(client)["access_token"])
    _seed_review_fixtures()
    before = {key: value for key, value in _spec_search_body().items() if key != "include_short"}

    assert _titles(client, token, before) == set()
