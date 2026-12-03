"""India Code moved from www.indiacode.nic.in to indiacode.gov.in (bugs5 row 4).

The tester opened the Arbitration and Conciliation Act's India Code link from
Statutes and got an Akamai error: CaseOps still stored and emitted the retired
address ``https://www.indiacode.nic.in/indiacode/handle/123456789/1978?view_type=browse``.
The new site did not keep the old handles, so a host swap is wrong too
(``https://indiacode.gov.in/handle/123456789/1978`` is "No item found").

These tests store the exact legacy shapes production rows hold today and
assert every API that emits a statute link returns the verified current
destination, never the retired host.
"""

from __future__ import annotations

import json
from datetime import UTC, datetime
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, update

import caseops_api
from caseops_api.db.models import (
    LegalUpdateAlert,
    Statute,
    StatuteSection,
    StatuteSourceVersion,
)
from caseops_api.db.session import get_session_factory
from caseops_api.scripts.seed_statutes import _seed
from tests.test_auth_company import auth_headers, bootstrap_company

# Resolve files through the imported package so the same tests can be pointed
# at an older checkout's source tree (``-o pythonpath=<old src>``).
PACKAGE_ROOT = Path(caseops_api.__file__).resolve().parent
API_ROOT = PACKAGE_ROOT.parents[1]
SEED_DATA = PACKAGE_ROOT / "scripts/seed_data"
REPO_ROOT = API_ROOT.parents[1]

# The exact URL the tester clicked, as production stores it (Statute.source_url).
REPORTED_LEGACY_ACT_URL = (
    "https://www.indiacode.nic.in/indiacode/handle/123456789/1978?view_type=browse"
)
ARBITRATION_ACT_PAGE = "https://indiacode.gov.in/handle/123456789/496493"
# The Arbitration edition pinned on 7 Sep 2026 is not republished on the new site.
ARBITRATION_LEGACY_PDF = (
    "https://www.indiacode.nic.in/indiacode/bitstream/123456789/1978/1/A199626.pdf"
)
# The BNS edition is republished byte for byte (stored MD5 and size equal).
BNS_LEGACY_PDF = "https://www.indiacode.nic.in/indiacode/bitstream/123456789/20062/1/a202345.pdf"
BNS_CURRENT_PDF = (
    "https://indiacode.gov.in/server/api/core/bitstreams/"
    "8007a80e-259b-429d-9ca4-1a2f474b5000/content"
)
IPC_LEGACY_PDF = "https://www.indiacode.nic.in/indiacode/repealedfileopen?rfilename=A1860-45.pdf"
IPC_CURRENT_PDF = (
    "https://indiacode.gov.in/server/api/core/bitstreams/"
    "337c7a03-60c6-4953-8dd6-90e65c343629/content"
)
LEGACY_HOST = "indiacode.nic.in"


def _seed_with_production_legacy_rows(client: TestClient) -> str:
    """Seed the catalogue, then put back the legacy URLs production rows hold."""

    token = str(bootstrap_company(client)["access_token"])
    with get_session_factory()() as session:
        _seed(session)
        session.execute(
            update(Statute)
            .where(Statute.id == "arbitration-1996")
            .values(source_url=REPORTED_LEGACY_ACT_URL)
        )
        session.execute(
            update(Statute)
            .where(Statute.id == "bns-2023")
            .values(
                source_url=(
                    "https://www.indiacode.nic.in/indiacode/handle/123456789/20062"
                    "?view_type=browse"
                )
            )
        )
        for statute_id, legacy_pdf in (
            ("arbitration-1996", ARBITRATION_LEGACY_PDF),
            ("bns-2023", BNS_LEGACY_PDF),
            ("ipc-1860", IPC_LEGACY_PDF),
        ):
            rows = session.scalars(
                select(StatuteSection).where(
                    StatuteSection.statute_id == statute_id,
                    StatuteSection.source_locator_type == "section_deep_link",
                )
            ).all()
            for row in rows:
                page = (row.source_policy_json or {}).get("official_pdf_page")
                if page:
                    row.section_url = f"{legacy_pdf}#page={page}"
        session.commit()
    return token


def _section(statute_id: str, number: str) -> StatuteSection:
    with get_session_factory()() as session:
        row = session.scalar(
            select(StatuteSection).where(
                StatuteSection.statute_id == statute_id,
                StatuteSection.section_number == number,
            )
        )
        assert row is not None
        session.expunge(row)
        return row


def test_statutes_list_links_the_arbitration_act_to_its_current_india_code_page(
    client: TestClient,
) -> None:
    token = _seed_with_production_legacy_rows(client)
    response = client.get("/api/statutes/", headers=auth_headers(token))
    assert response.status_code == 200, response.text
    statutes = {item["id"]: item for item in response.json()["statutes"]}
    assert statutes["arbitration-1996"]["source_url"] == ARBITRATION_ACT_PAGE
    # Not a host swap of the dead handle.
    assert statutes["arbitration-1996"]["source_url"] != (
        "https://indiacode.gov.in/indiacode/handle/123456789/1978?view_type=browse"
    )
    assert statutes["bns-2023"]["source_url"] == "https://indiacode.gov.in/handle/123456789/496548"
    assert LEGACY_HOST not in response.text


def test_act_and_section_pages_never_emit_the_retired_host(client: TestClient) -> None:
    token = _seed_with_production_legacy_rows(client)
    listing = client.get("/api/statutes/arbitration-1996/sections", headers=auth_headers(token))
    assert listing.status_code == 200, listing.text
    assert listing.json()["statute"]["source_url"] == ARBITRATION_ACT_PAGE
    assert LEGACY_HOST not in listing.text
    detail = client.get(
        "/api/statutes/arbitration-1996/sections/Section%207", headers=auth_headers(token)
    )
    assert detail.status_code == 200, detail.text
    assert detail.json()["statute"]["source_url"] == ARBITRATION_ACT_PAGE
    assert LEGACY_HOST not in detail.text


def test_republished_edition_keeps_the_exact_pdf_page(client: TestClient) -> None:
    token = _seed_with_production_legacy_rows(client)
    stored = _section("bns-2023", "Section 106")
    page = stored.source_policy_json["official_pdf_page"]
    assert stored.section_url == f"{BNS_LEGACY_PDF}#page={page}"
    detail = client.get(
        "/api/statutes/bns-2023/sections/Section%20106", headers=auth_headers(token)
    )
    assert detail.status_code == 200, detail.text
    section = detail.json()["section"]
    assert section["section_url"] == f"{BNS_CURRENT_PDF}#page={page}"
    assert section["section_text"], "verified text must stay visible"
    assert section["source_action"]["state"] == "available"
    assert section["source_action"]["label"] == "Open source"
    # The legacy page link that the publisher's note cites is rewritten as well.
    assert LEGACY_HOST not in (section["editorial_notes"] or "")
    assert f"{BNS_CURRENT_PDF}#page=16" in section["editorial_notes"]

    opened = client.get(
        section["source_action"]["open_url"] + "?origin=statute",
        headers=auth_headers(token),
        follow_redirects=False,
    )
    assert opened.status_code == 307, opened.text
    assert opened.headers["location"] == f"{BNS_CURRENT_PDF}#page={page}"


def test_repealed_edition_republished_under_repeal_acts_keeps_its_page(
    client: TestClient,
) -> None:
    token = _seed_with_production_legacy_rows(client)
    stored = _section("ipc-1860", "Section 302")
    page = stored.source_policy_json["official_pdf_page"]
    detail = client.get(
        "/api/statutes/ipc-1860/sections/Section%20302", headers=auth_headers(token)
    )
    assert detail.status_code == 200, detail.text
    assert detail.json()["section"]["section_url"] == f"{IPC_CURRENT_PDF}#page={page}"


def test_edition_not_republished_opens_the_act_page_and_keeps_verified_text(
    client: TestClient,
) -> None:
    token = _seed_with_production_legacy_rows(client)
    detail = client.get(
        "/api/statutes/arbitration-1996/sections/Section%207", headers=auth_headers(token)
    )
    assert detail.status_code == 200, detail.text
    section = detail.json()["section"]
    assert section["verification_status"] == "verified_official"
    assert section["section_text"], "the pinned, hash-verified text stays visible"
    assert section["section_url"] == ARBITRATION_ACT_PAGE
    assert section["source_action"]["state"] == "available"
    assert section["source_action"]["label"] == "Open Act on India Code"

    listing = client.get("/api/statutes/arbitration-1996/sections", headers=auth_headers(token))
    row = next(item for item in listing.json()["sections"] if item["id"] == section["id"])
    assert row["section_url"] == ARBITRATION_ACT_PAGE
    assert row["source_action"]["label"] == "Open Act on India Code"

    opened = client.get(
        section["source_action"]["open_url"] + "?origin=statute",
        headers=auth_headers(token),
        follow_redirects=False,
    )
    assert opened.status_code == 307, opened.text
    assert opened.headers["location"] == ARBITRATION_ACT_PAGE


def test_generic_open_redirect_never_sends_a_user_to_the_retired_host(
    client: TestClient,
) -> None:
    token = _seed_with_production_legacy_rows(client)
    opened = client.get(
        "/api/source-actions/open",
        params={"url": f"{BNS_LEGACY_PDF}#page=47"},
        headers=auth_headers(token),
        follow_redirects=False,
    )
    assert opened.status_code == 307, opened.text
    assert opened.headers["location"] == f"{BNS_CURRENT_PDF}#page=47"
    unknown = client.get(
        "/api/source-actions/open",
        params={"url": "https://www.indiacode.nic.in/handle/123456789/99999999"},
        headers=auth_headers(token),
        follow_redirects=False,
    )
    assert unknown.status_code == 400
    assert LEGACY_HOST not in unknown.headers.get("location", "")


def test_matter_statute_reference_links_use_the_current_site(client: TestClient) -> None:
    token = _seed_with_production_legacy_rows(client)
    matter = client.post(
        "/api/matters",
        json={
            "matter_code": "IC-20261203",
            "title": "India Code links",
            "practice_area": "Arbitration",
            "forum_level": "high_court",
        },
        headers=auth_headers(token),
    )
    assert matter.status_code == 200, matter.text
    matter_id = matter.json()["id"]
    section = _section("arbitration-1996", "Section 7")
    attached = client.post(
        f"/api/matters/{matter_id}/statute-references",
        json={"section_id": section.id, "relevance": "cited"},
        headers=auth_headers(token),
    )
    assert attached.status_code == 201, attached.text
    assert attached.json()["section_url"] == ARBITRATION_ACT_PAGE
    listed = client.get(
        f"/api/matters/{matter_id}/statute-references", headers=auth_headers(token)
    )
    assert listed.status_code == 200, listed.text
    assert [ref["section_url"] for ref in listed.json()["references"]] == [ARBITRATION_ACT_PAGE]

    from caseops_api.services.drafting import _attached_statute_refs

    with get_session_factory()() as session:
        refs = _attached_statute_refs(session, matter_id)
    assert [ref["section_url"] for ref in refs] == [ARBITRATION_ACT_PAGE]


def test_drafting_prompt_points_unindexed_sections_to_the_current_site() -> None:
    import inspect

    from caseops_api.services import drafting

    source = inspect.getsource(drafting)
    assert "refer to indiacode.nic.in" not in source
    assert "refer to indiacode.gov.in" in source


def test_legal_update_alerts_raised_before_the_move_open_the_current_site() -> None:
    from caseops_api.services.legal_updates import _alert_record

    now = datetime.now(UTC)
    alert = LegalUpdateAlert(
        id="alert-1",
        company_id="company-1",
        watchlist_id="watch-1",
        source_record_key="statute_section:x",
        update_type="amendment",
        title="Arbitration and Conciliation Act Section 7",
        statute_id="arbitration-1996",
        statute_name="Arbitration and Conciliation Act",
        section_number="Section 7",
        source_key="caseops-statute-catalog",
        source_category="statutory_bare_act",
        source_url=f"{ARBITRATION_LEGACY_PDF}#page=9",
        provenance_status="source_metadata_available",
        relevance_explanation="Matched watchlist terms.",
        is_read=False,
        created_at=now,
    )
    assert _alert_record(alert).source_url == ARBITRATION_ACT_PAGE


def test_trust_policy_treats_india_code_gov_in_as_official_and_retires_the_old_host() -> None:
    from caseops_api.services.source_actions import (
        inspect_source_action,
        is_official_source_reference,
    )

    assert is_official_source_reference(ARBITRATION_ACT_PAGE)
    assert is_official_source_reference(f"{BNS_CURRENT_PDF}#page=4")
    assert not is_official_source_reference(REPORTED_LEGACY_ACT_URL)
    assert not is_official_source_reference("https://indiacode.nic.in/handle/123456789/1978")
    mapped = inspect_source_action(REPORTED_LEGACY_ACT_URL, verified=True)
    assert mapped.state == "available"
    assert mapped.source_reference == ARBITRATION_ACT_PAGE
    assert mapped.label == "Open Act on India Code"
    unmapped = inspect_source_action(
        "https://www.indiacode.nic.in/show-data?actid=unknown", verified=True
    )
    assert unmapped.state == "missing"
    assert unmapped.source_reference is None
    assert unmapped.open_url is None


def test_curators_cannot_propose_a_retired_india_code_address(client: TestClient) -> None:
    from fastapi import HTTPException

    from caseops_api.services.statute_source_governance import _validate_source_policy

    with pytest.raises(HTTPException) as refused:
        _validate_source_policy(
            source_status="official",
            source_url=f"{BNS_LEGACY_PDF}#page=47",
            source_policy={},
        )
    assert refused.value.status_code == 422
    assert "indiacode.gov.in" in str(refused.value.detail)
    _validate_source_policy(
        source_status="official", source_url=f"{BNS_CURRENT_PDF}#page=47", source_policy={}
    )


@pytest.mark.parametrize(
    ("url", "probe", "status", "expected"),
    [
        (
            f"{BNS_CURRENT_PDF}#page=47",
            BNS_CURRENT_PDF.removesuffix("/content"),
            200,
            "available",
        ),
        (
            ARBITRATION_ACT_PAGE,
            "https://indiacode.gov.in/server/api/pid/find?id=123456789/496493",
            302,
            "available",
        ),
        (
            "https://indiacode.gov.in/handle/123456789/1978",
            "https://indiacode.gov.in/server/api/pid/find?id=123456789/1978",
            404,
            "missing",
        ),
    ],
)
def test_link_health_checks_india_code_through_its_rest_api(url, probe, status, expected) -> None:
    """DSpace 9 answers HEAD with 405 and its app answers 200 for any path."""

    from caseops_api.services.statute_source_governance import probe_statute_source

    seen: list[tuple[str, str]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append((request.method, str(request.url)))
        if request.method == "HEAD":
            return httpx.Response(405)
        if str(request.url) == probe:
            return httpx.Response(status, headers={"Location": "https://indiacode.gov.in/x"})
        return httpx.Response(200)

    with httpx.Client(transport=httpx.MockTransport(handler), follow_redirects=False) as http:
        health, _error = probe_statute_source(
            source_url=url, source_status="official", source_policy={}, client=http
        )
    assert health == expected
    assert seen == [("GET", probe)]


def test_link_health_falls_back_to_get_when_a_publisher_refuses_head() -> None:
    from caseops_api.services.statute_source_governance import probe_statute_source

    seen: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request.method)
        return httpx.Response(405 if request.method == "HEAD" else 200)

    with httpx.Client(transport=httpx.MockTransport(handler), follow_redirects=False) as http:
        health, _error = probe_statute_source(
            source_url="https://www.legislative.gov.in/static/uploads/2025/08/a.pdf",
            source_status="official",
            source_policy={},
            client=http,
        )
    assert (health, seen) == ("available", ["HEAD", "GET"])


def test_fresh_seed_writes_only_current_india_code_addresses(client: TestClient) -> None:
    bootstrap_company(client)
    with get_session_factory()() as session:
        _seed(session)
        urls = [
            *session.scalars(select(Statute.source_url)).all(),
            *session.scalars(select(StatuteSection.section_url)).all(),
            *session.scalars(select(StatuteSourceVersion.source_url)).all(),
            *session.scalars(select(StatuteSection.editorial_notes)).all(),
        ]
        arbitration = session.get(Statute, "arbitration-1996")
        assert arbitration is not None
        assert arbitration.source_url == ARBITRATION_ACT_PAGE
    assert urls
    assert not [url for url in urls if url and LEGACY_HOST in url]


def test_seed_data_and_api_fixtures_hold_no_retired_india_code_address() -> None:
    """Source audit: the retired host may appear only as mapping keys."""

    scanned = [
        *sorted(SEED_DATA.glob("*.json")),
        *sorted((REPO_ROOT / "tests/fixtures").rglob("*.json")),
    ]
    offenders = [
        str(path.relative_to(REPO_ROOT))
        for path in scanned
        if LEGACY_HOST in path.read_text(encoding="utf-8", errors="ignore")
    ]
    assert scanned
    assert offenders == []


def test_api_source_mentions_the_retired_host_only_in_the_migration_map() -> None:
    allowed = {
        API_ROOT / "src/caseops_api/services/india_code_links.py",
        API_ROOT / "src/caseops_api/assets/india_code_migration.json",
    }
    offenders = []
    for path in sorted((API_ROOT / "src/caseops_api").rglob("*")):
        if path.suffix not in {".py", ".json", ".md", ".txt"} or path in allowed:
            continue
        if "seed_data" in path.parts:
            continue
        if LEGACY_HOST in path.read_text(encoding="utf-8", errors="ignore"):
            offenders.append(str(path.relative_to(API_ROOT)))
    assert offenders == []


def test_every_catalogued_act_has_a_verified_current_destination() -> None:
    mapping = json.loads(
        (API_ROOT / "src/caseops_api/assets/india_code_migration.json").read_text(
            encoding="utf-8"
        )
    )
    catalog = json.loads((SEED_DATA / "statutes.json").read_text(encoding="utf-8"))
    documents = {
        item["statute_id"]: item
        for name in ("verified_statute_documents.json", "verified_ip_statute_documents.json")
        for item in json.loads((SEED_DATA / name).read_text(encoding="utf-8"))["documents"]
    }
    assert set(documents) | {act["id"] for act in catalog} <= set(mapping["acts"])
    for statute_id, act in mapping["acts"].items():
        assert LEGACY_HOST not in act["act_url"], statute_id
        edition = act.get("edition") or {}
        if statute_id in documents and edition.get("pinned_sha256"):
            # The map's edition evidence is about the very file the manifest pins.
            assert edition["pinned_sha256"] == documents[statute_id]["sha256"], statute_id
        if edition.get("status") == "republished_byte_identical":
            delivered = edition["delivered"]
            assert delivered["page_count"] == delivered["pinned_page_count"]
            assert delivered["pages_with_equal_text"] == delivered["page_count"]
            assert delivered["content_disposition"].startswith("inline")
            assert documents[statute_id]["source_url"] == edition["bitstream_url"]
        elif edition.get("status") == "not_republished":
            assert documents[statute_id]["source_url"] is None
            assert documents[statute_id]["act_url"] == act["act_url"]


@pytest.mark.parametrize(
    "legacy",
    [
        REPORTED_LEGACY_ACT_URL,
        "http://www.indiacode.nic.in/indiacode/handle/123456789/1978?view_type=browse",
        "https://indiacode.nic.in/handle/123456789/1978/",
        "www.indiacode.nic.in/indiacode/handle/123456789/1978",
    ],
)
def test_every_legacy_spelling_of_the_reported_link_maps_to_the_act_page(legacy) -> None:
    from caseops_api.services.india_code_links import normalise_india_code_url

    assert normalise_india_code_url(legacy) == ARBITRATION_ACT_PAGE


def test_catalogue_placeholder_handles_resolve_by_the_rows_own_act() -> None:
    """One retired catalogue handle was reused for three Acts; the row decides."""

    from caseops_api.services.india_code_links import normalise_india_code_url

    shared = "https://www.indiacode.nic.in/handle/123456789/15389"
    assert normalise_india_code_url(shared, statute_id="limitation-1963") == (
        "https://indiacode.gov.in/handle/123456789/496389"
    )
    assert normalise_india_code_url(shared, statute_id="prevention-of-corruption-1988") == (
        "https://indiacode.gov.in/handle/123456789/496166"
    )
    assert normalise_india_code_url(shared) is None


def test_constitution_and_income_tax_editions_keep_their_publishers() -> None:
    documents = {
        item["statute_id"]: item
        for item in json.loads(
            (SEED_DATA / "verified_statute_documents.json").read_text(encoding="utf-8")
        )["documents"]
    }
    assert documents["constitution-india"]["source_url"].startswith(
        "https://www.legislative.gov.in/"
    )
    assert documents["constitution-india"]["act_url"] == (
        "https://indiacode.gov.in/handle/123456789/618394"
    )
    assert documents["income-tax-1961"]["act_url"].startswith("https://www.incometaxindia.gov.in/")


@pytest.mark.parametrize(
    ("statute_id", "field", "value", "error"),
    [
        (
            "arbitration-1996",
            "source_url",
            ARBITRATION_LEGACY_PDF,
            "outside the reviewed publisher contract",
        ),
        (
            "arbitration-1996",
            "act_url",
            "https://indiacode.gov.in/indiacode/handle/123456789/1978?view_type=browse",
            "not the verified migrated item",
        ),
        ("bns-2023", "source_url", None, "must be verified as unpublished"),
    ],
)
def test_release_manifest_refuses_retired_host_swapped_or_unproven_addresses(
    tmp_path, monkeypatch, statute_id, field, value, error
) -> None:
    import hashlib

    from caseops_api.scripts import official_statute_release as release

    documents = json.loads(release.DOCUMENT_PATH.read_text(encoding="utf-8"))
    document = next(item for item in documents["documents"] if item["statute_id"] == statute_id)
    document[field] = value
    raw = release.BUNDLE_PATH.read_text(encoding="utf-8")
    manifest = tmp_path / "documents.json"
    manifest.write_text(json.dumps(documents), encoding="utf-8")
    checksum = tmp_path / "bundle.sha256"
    checksum.write_text(hashlib.sha256(raw.encode()).hexdigest(), encoding="utf-8")
    monkeypatch.setattr(release, "DOCUMENT_PATH", manifest)
    monkeypatch.setattr(release, "CHECKSUM_PATH", checksum)
    with pytest.raises(ValueError, match=error):
        release.load_release_bundle()
