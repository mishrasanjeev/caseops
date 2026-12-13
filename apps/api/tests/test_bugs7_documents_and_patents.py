"""Bugs (7) regression tests for IP Documents (BUG-006, 025) and Patents (BUG-021..024)."""

from __future__ import annotations

import io
import json
from copy import deepcopy
from datetime import UTC, date, datetime, timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from caseops_api.db.models import (
    IpDocument,
    IpDocumentTaxonomyAlias,
    IpPatentFamily,
    MatterAccessGrant,
)
from caseops_api.db.session import get_session_factory
from caseops_api.schemas.ip_documents import IpDocumentLinkTarget, IpDocumentUploadMetadata
from caseops_api.services.identity import get_session_context
from caseops_api.services.ip_document_workflow import upload_ip_document
from tests.test_ip_document_workflow import _seed_and_dockets, _upload
from tests.test_ip_patent_applications import (
    BASE as APPLICATIONS_BASE,
)
from tests.test_ip_patent_applications import (
    _closed,
)
from tests.test_ip_patent_applications import (
    _create as _create_application,
)
from tests.test_ip_patent_applications import (
    _setup as _setup_application,
)
from tests.test_ip_patent_families import (
    BASE as FAMILIES_BASE,
)
from tests.test_ip_patent_families import (
    _correction as _family_correction,
)
from tests.test_ip_patent_families import (
    _create as _create_family,
)
from tests.test_ip_patent_families import (
    _setup as _setup_family,
)
from tests.test_ip_patent_parties import (
    _fixture as _party_fixture,
)
from tests.test_ip_patent_parties import (
    _post as _post_party,
)


def _upload_raw(
    client: TestClient,
    headers: dict[str, str],
    metadata: dict,
    *,
    filename: str = "filing-receipt.txt",
    content: bytes | None = None,
):
    payload_bytes = content or (f"Unique document content {uuid4()}. " * 15).encode("utf-8")
    return client.post(
        "/api/ip/documents/upload",
        headers=headers,
        data={"metadata_json": json.dumps(metadata)},
        files={"upload": (filename, payload_bytes, "text/plain")},
    )


# ---------------------------------------------------------------------------
# BUG-006 & BUG-025: Document upload metadata, naming preview, empty title
# ---------------------------------------------------------------------------


def test_document_upload_rejects_spaces_only_garbage_and_implausible_dates(
    client: TestClient,
) -> None:
    bootstrap, headers, dockets = _seed_and_dockets(client)
    base_metadata = {
        "taxonomy_key": "evidence",
        "title": "Form TM-A Filing Receipt",
        "confidentiality": "internal",
        "is_privileged": False,
        "client_code": "ACME-01",
        "asset_type": "Trademark",
        "mark": "3M",
        "jurisdiction": "IN",
        "application_no": "5432109",
        "proceeding_type": "Opposition",
        "proceeding_no": "OPP-2026-44",
        "document_date": "2026-08-09",
        "links": [{"target_type": "docket", "target_id": dockets[0]}],
    }

    # Valid alphanumeric & numeric identifiers and marks succeed.
    ok = _upload_raw(client, headers, base_metadata)
    assert ok.status_code == 200, ok.text
    doc = ok.json()["document"]
    assert doc["title"] == "Form TM-A Filing Receipt"

    # Empty optional title falls back to filename stem and never stores "".
    fallback = _upload_raw(
        client,
        headers,
        {**base_metadata, "title": None},
        filename="  executed-assignment-deed.txt",
    )
    assert fallback.status_code == 200, fallback.text
    assert fallback.json()["document"]["title"] == "executed-assignment-deed"

    empty_title_fallback = _upload_raw(
        client,
        headers,
        {**base_metadata, "title": ""},
        filename="fallback-filing.txt",
    )
    assert empty_title_fallback.status_code == 200, empty_title_fallback.text
    assert empty_title_fallback.json()["document"]["title"] == "fallback-filing"

    # Service-layer defense: even if metadata.title is spaces-only via model_construct,
    # upload_ip_document falls back to filename stem and NEVER persists "".
    with get_session_factory()() as session:
        context = get_session_context(session, str(bootstrap["membership"]["id"]))
        bypassed = IpDocumentUploadMetadata.model_construct(
            taxonomy_key="evidence",
            title="   ",
            confidentiality="internal",
            is_privileged=False,
            client_code="ACME-01",
            asset_type="Trademark",
            mark="3M",
            jurisdiction="IN",
            application_no="5432109",
            proceeding_type=None,
            proceeding_no=None,
            document_date=date(2026, 8, 9),
            links=[IpDocumentLinkTarget(target_type="docket", target_id=dockets[0])],
        )
        session.rollback()
        service_resp, _ = upload_ip_document(
            session,
            context=context,
            metadata=bypassed,
            filename="service-layer-stem.txt",
            content_type="text/plain",
            stream=io.BytesIO(f"Service fallback body {uuid4()}. ".encode() * 15),
        )
        assert service_resp.outcome == "created"
        assert service_resp.document is not None
        assert service_resp.document.title == "service-layer-stem"
        stored = session.get(IpDocument, service_resp.document.id)
        assert stored is not None and stored.title == "service-layer-stem"

    # Numeric mark "501" and valid punctuation marks like "YAHOO!" / "AT&T" succeed.
    for mark_value in ("501", "YAHOO!", "AT&T"):
        accepted = _upload_raw(client, headers, {**base_metadata, "mark": mark_value})
        assert accepted.status_code == 200, (mark_value, accepted.text)

    # Invalid inputs across every metadata field return 422.
    invalid_cases = [
        {"title": "   "},
        {"title": "@@@@####"},
        {"title": "123456789"},
        {"title": "a"},
        {"title": "bad\x00title"},
        {"client_code": "   "},
        {"client_code": "@@@@####"},
        {"client_code": "@@@123###"},
        {"application_no": "   "},
        {"application_no": "@@@@####"},
        {"application_no": "@@@123###"},
        {"proceeding_no": "   "},
        {"proceeding_no": "@@@@####"},
        {"proceeding_no": "@@@123###"},
        {"jurisdiction": "   "},
        {"jurisdiction": "@@@@####"},
        {"jurisdiction": "123456789"},
        {"proceeding_type": "   "},
        {"proceeding_type": "@@@@####"},
        {"proceeding_type": "123456789"},
        {"mark": "   "},
        {"mark": "@@@@####"},
        {"mark": "@@@123###"},
        {"mark": "***"},
        {"mark": "bad\x00mark"},
        {"document_date": "1799-12-31"},
        {"document_date": "2101-01-01"},
    ]
    for override in invalid_cases:
        resp = _upload_raw(client, headers, {**base_metadata, **override})
        assert resp.status_code == 422, (override, resp.text)

    # New-version metadata enforces the same validation rules.
    for override in (
        {"client_code": "   "},
        {"client_code": "@@@@####"},
        {"application_no": "@@@123###"},
        {"jurisdiction": "123456789"},
        {"proceeding_type": "@@@@####"},
        {"proceeding_no": "@@@@####"},
        {"mark": "@@@@####"},
        {"document_date": "1750-01-01"},
    ):
        resp = client.post(
            f"/api/ip/documents/{doc['id']}/new-version",
            headers=headers,
            data={
                "metadata_json": json.dumps(
                    {
                        "expected_current_version": 1,
                        "client_code": "ACME-01",
                        "asset_type": "Trademark",
                        "mark": "3M",
                        "jurisdiction": "IN",
                        "application_no": "5432109",
                        "document_date": "2026-08-09",
                        **override,
                    }
                )
            },
            files={"upload": ("v2.txt", b"Replacement version bytes " * 20, "text/plain")},
        )
        assert resp.status_code == 422, (override, resp.text)

    # Naming preview rejects spaces-only, symbol garbage, and implausible dates.
    for override in (
        {"client_code": "   "},
        {"client_code": "@@@@####"},
        {"application_no": "@@@123###"},
        {"proceeding_no": "@@@@####"},
        {"jurisdiction": "123456789"},
        {"proceeding_type": "@@@@####"},
        {"mark": "   "},
        {"mark": "@@@@####"},
        {"mark": "@@@123###"},
        {"document_date": "1799-01-01"},
        {"document_date": "2150-01-01"},
    ):
        resp = client.post(
            "/api/ip/documents/naming-preview",
            headers=headers,
            json={"version": 1, "document_type": "evidence", **override},
        )
        assert resp.status_code == 422, (override, resp.text)


# ---------------------------------------------------------------------------
# BUG-025: Law-firm taxonomy alias import 500 fixes & collision guards
# ---------------------------------------------------------------------------


def test_taxonomy_aliases_reject_long_numeric_symbol_and_handle_normalized_duplicates(
    client: TestClient,
) -> None:
    bootstrap, headers, _ = _seed_and_dockets(client)
    company_id = str(bootstrap["company"]["id"])

    # Over-160-char, symbol-only, numeric-only, and repeated-symbol aliases return 422 (never 500).
    for bad_alias in ("a" * 161, "@@@@####", "123456789", "@@@abc###", "   "):
        resp = client.post(
            "/api/ip/document-taxonomy/import-aliases",
            headers=headers,
            json={
                "dry_run": True,
                "entries": [{"taxonomy_key": "evidence", "aliases": [bad_alias]}],
            },
        )
        assert resp.status_code == 422, (bad_alias, resp.text)

        upsert_resp = client.put(
            "/api/ip/document-taxonomy/evidence",
            headers=headers,
            json={
                "expected_version": 1,
                "label": "Evidence",
                "aliases": [bad_alias],
            },
        )
        assert upsert_resp.status_code == 422, (bad_alias, upsert_resp.text)

    # Normalized intra-request duplicates under the same classification do NOT 500 IntegrityError.
    preview = client.post(
        "/api/ip/document-taxonomy/import-aliases",
        headers=headers,
        json={
            "dry_run": True,
            "entries": [
                {"taxonomy_key": "evidence", "aliases": ["Filing-Receipt", "Filing Receipt"]}
            ],
        },
    )
    assert preview.status_code == 200, preview.text
    assert preview.json() == {
        "dry_run": True,
        "imported_count": 1,
        "unchanged_count": 1,
        "conflicts": [],
    }

    applied = client.post(
        "/api/ip/document-taxonomy/import-aliases",
        headers=headers,
        json={
            "dry_run": False,
            "entries": [
                {"taxonomy_key": "evidence", "aliases": ["Filing-Receipt", "Filing Receipt"]}
            ],
        },
    )
    assert applied.status_code == 200, applied.text
    assert applied.json() == {
        "dry_run": False,
        "imported_count": 1,
        "unchanged_count": 1,
        "conflicts": [],
    }

    with get_session_factory()() as session:
        matches = list(
            session.scalars(
                select(IpDocumentTaxonomyAlias).where(
                    IpDocumentTaxonomyAlias.company_id == company_id,
                    IpDocumentTaxonomyAlias.normalized_alias == "filing receipt",
                )
            ).all()
        )
        assert len(matches) == 1

    # Re-importing reports both as unchanged.
    reimport = client.post(
        "/api/ip/document-taxonomy/import-aliases",
        headers=headers,
        json={
            "dry_run": False,
            "entries": [
                {"taxonomy_key": "evidence", "aliases": ["Filing-Receipt", "Filing Receipt"]}
            ],
        },
    )
    assert reimport.status_code == 200, reimport.text
    assert reimport.json() == {
        "dry_run": False,
        "imported_count": 0,
        "unchanged_count": 2,
        "conflicts": [],
    }

    # Existing-tenant collision reports exact alias and existing_taxonomy_key, blocking apply.
    collision_preview = client.post(
        "/api/ip/document-taxonomy/import-aliases",
        headers=headers,
        json={
            "dry_run": True,
            "entries": [
                {"taxonomy_key": "order", "aliases": ["Filing Receipt", "Unique Order Alias"]}
            ],
        },
    )
    assert collision_preview.status_code == 200, collision_preview.text
    assert collision_preview.json()["conflicts"] == [
        {
            "alias": "Filing Receipt",
            "normalized_alias": "filing receipt",
            "existing_taxonomy_key": "evidence",
            "requested_taxonomy_key": "order",
        }
    ]

    collision_apply = client.post(
        "/api/ip/document-taxonomy/import-aliases",
        headers=headers,
        json={
            "dry_run": False,
            "entries": [
                {"taxonomy_key": "order", "aliases": ["Filing Receipt", "Unique Order Alias"]}
            ],
        },
    )
    assert collision_apply.status_code == 409, collision_apply.text
    # Ensure atomic rejection: neither colliding nor sibling alias was persisted.
    with get_session_factory()() as session:
        assert (
            session.scalar(
                select(IpDocumentTaxonomyAlias).where(
                    IpDocumentTaxonomyAlias.company_id == company_id,
                    IpDocumentTaxonomyAlias.normalized_alias == "unique order alias",
                )
            )
            is None
        )

    # Cross-classification collision in one request is reported in preview & blocked on apply.
    intra_collision_preview = client.post(
        "/api/ip/document-taxonomy/import-aliases",
        headers=headers,
        json={
            "dry_run": True,
            "entries": [
                {"taxonomy_key": "hearing", "aliases": ["Notice-of-Hearing"]},
                {"taxonomy_key": "order", "aliases": ["Notice of Hearing"]},
            ],
        },
    )
    assert intra_collision_preview.status_code == 200, intra_collision_preview.text
    assert intra_collision_preview.json()["conflicts"] == [
        {
            "alias": "Notice of Hearing",
            "normalized_alias": "notice of hearing",
            "existing_taxonomy_key": "hearing",
            "requested_taxonomy_key": "order",
        }
    ]

    intra_collision_apply = client.post(
        "/api/ip/document-taxonomy/import-aliases",
        headers=headers,
        json={
            "dry_run": False,
            "entries": [
                {"taxonomy_key": "hearing", "aliases": ["Notice-of-Hearing"]},
                {"taxonomy_key": "order", "aliases": ["Notice of Hearing"]},
            ],
        },
    )
    assert intra_collision_apply.status_code == 409, intra_collision_apply.text
    with get_session_factory()() as session:
        assert (
            session.scalar(
                select(IpDocumentTaxonomyAlias).where(
                    IpDocumentTaxonomyAlias.company_id == company_id,
                    IpDocumentTaxonomyAlias.normalized_alias == "notice of hearing",
                )
            )
            is None
        )


# ---------------------------------------------------------------------------
# BUG-021: Patent source document listing across family and child applications
# ---------------------------------------------------------------------------


def test_family_document_listing_includes_direct_and_child_application_documents(
    client: TestClient,
) -> None:
    _, headers, family, app_payload = _setup_application(client)
    created_app = _create_application(client, headers, app_payload)
    assert created_app.status_code == 201, created_app.text
    application = created_app.json()
    family_doc_id = app_payload["facts"]["source"]["document_id"]

    # Upload a document linked ONLY to the child patent application docket.
    child_doc = _upload(
        client,
        headers,
        filename="child-application-spec.txt",
        content=b"Child patent application specification document. " * 25,
        docket_id=application["docket_id"],
        confidentiality="restricted",
    )["document"]

    # Upload and retire a second document on the child application docket.
    retired_doc = _upload(
        client,
        headers,
        filename="retired-child-draft.txt",
        content=b"Retired child application draft document. " * 25,
        docket_id=application["docket_id"],
        confidentiality="restricted",
    )["document"]
    retired = client.post(
        f"/api/ip/documents/{retired_doc['id']}/retire",
        headers=headers,
        json={
            "expected_current_version": 1,
            "reason": "Superseded draft uploaded to the wrong classification.",
        },
    )
    assert retired.status_code == 200, retired.text

    listed = client.get(
        "/api/ip/documents",
        headers=headers,
        params={"docket_id": family["docket_id"]},
    )
    assert listed.status_code == 200, listed.text
    listed_ids = {row["id"] for row in listed.json()["items"]}
    assert listed_ids == {family_doc_id, child_doc["id"]}
    assert retired_doc["id"] not in listed_ids

    with_history = client.get(
        "/api/ip/documents",
        headers=headers,
        params={"docket_id": family["docket_id"], "include_history": True},
    )
    assert with_history.status_code == 200, with_history.text
    assert retired_doc["id"] in {row["id"] for row in with_history.json()["items"]}

    # Fail-closed: revoking access to the child application hides the child-only document.
    with get_session_factory()() as session:
        grant = session.scalar(
            select(MatterAccessGrant).where(
                MatterAccessGrant.ip_docket_id == application["docket_id"]
            )
        )
        assert grant is not None
        grant.revoked_at = datetime.now(UTC)
        session.commit()

    after_revoke = client.get(
        "/api/ip/documents",
        headers=headers,
        params={"docket_id": family["docket_id"]},
    )
    assert after_revoke.status_code == 200, after_revoke.text
    assert child_doc["id"] not in {row["id"] for row in after_revoke.json()["items"]}


# ---------------------------------------------------------------------------
# BUG-022: Patent disclosure validation and duplicate prevention
# ---------------------------------------------------------------------------


def test_patent_disclosure_validation_and_duplicate_conflict(client: TestClient) -> None:
    _, headers, facts = _setup_family(client)
    future_date = (date.today() + timedelta(days=30)).isoformat()

    for override in (
        {"title": "@@@@####"},
        {"title": "123456789"},
        {"title": "   "},
        {"title": "a"},
        {"title": "bad\x00title"},
        {"disclosure_narrative": "@@@@####"},
        {"disclosure_narrative": "123456789"},
        {"disclosure_narrative": "   "},
        {"disclosure_narrative": "abcd"},
        {"disclosure_narrative": "bad\x00narrative"},
        {"disclosure_date": "1899-12-31"},
        {"disclosure_date": future_date},
    ):
        rejected = _create_family(client, headers, {**facts, **override})
        assert rejected.status_code == 422, (override, rejected.text)

    # First disclosure succeeds.
    first_key = str(uuid4())
    first = _create_family(client, headers, facts, key=first_key)
    assert first.status_code == 201, first.text
    first_family = first.json()

    # Exact replay with the SAME Idempotency-Key returns the created record (201).
    replay = _create_family(client, headers, facts, key=first_key)
    assert replay.status_code == 201 and replay.json() == first_family

    # New submission with same client + same title (case/spacing variant) returns 409 duplicate.
    duplicate = _create_family(
        client,
        headers,
        {**facts, "title": f"  {facts['title'].upper()}  "},
    )
    assert duplicate.status_code == 409, duplicate.text
    assert duplicate.json()["code"] == "patent_disclosure_duplicate"

    # Same title for a DIFFERENT client is allowed.
    other_client = client.post(
        "/api/clients",
        headers=headers,
        json={"name": "Second Patent Client", "client_type": "corporate"},
    )
    assert other_client.status_code == 200, other_client.text
    other_client_family = _create_family(
        client,
        headers,
        {**facts, "client_id": other_client.json()["id"]},
    )
    assert other_client_family.status_code == 201, other_client_family.text

    # Second distinct disclosure for first client cannot be corrected to duplicate first's title.
    second = _create_family(
        client, headers, {**facts, "title": "Distinct second invention"}
    ).json()
    rename_collision = client.post(
        f"{FAMILIES_BASE}/{second['id']}/corrections",
        headers=headers,
        json=_family_correction(second, title=facts["title"].lower()),
    )
    assert rename_collision.status_code == 409, rename_collision.text
    assert rename_collision.json()["code"] == "patent_disclosure_duplicate"

    # Correction reason rejects pre-strip bypass and numeric/symbol-only text.
    for bad_reason in ("   hi   ", "@@@@@@@@", "12345678", "        "):
        bad_corr = client.post(
            f"{FAMILIES_BASE}/{first_family['id']}/corrections",
            headers=headers,
            json={**_family_correction(first_family), "reason": bad_reason},
        )
        assert bad_corr.status_code == 422, (bad_reason, bad_corr.text)

    # Closing the first disclosure permits a new active disclosure with the same title.
    _closed(client, headers, first_family["docket_id"])
    reopened_new = _create_family(client, headers, facts)
    assert reopened_new.status_code == 201, reopened_new.text
    with get_session_factory()() as session:
        assert session.scalar(select(func.count()).select_from(IpPatentFamily)) == 4


# ---------------------------------------------------------------------------
# BUG-023: Patent application validation and raw identifier spacing
# ---------------------------------------------------------------------------


def test_patent_application_validation_rejects_garbage_and_preserves_raw_identifier_spacing(
    client: TestClient,
) -> None:
    _, headers, _, payload = _setup_application(client)

    invalid_fact_overrides = [
        {"title": "@@@@####"},
        {"title": "123456789"},
        {"title": "   "},
        {"office": "@@@@####"},
        {"office": "123456789"},
        {"office": "   "},
        {"jurisdiction": "XX"},
        {"jurisdiction": "ZZ"},
        {"jurisdiction": "in"},
        {"jurisdiction": "India"},
        {"filing_date": "1799-01-01"},
        {"publication_date": "2150-01-01"},
        {"filing_date": "2026-09-10", "publication_date": "2026-09-09"},
    ]
    for override in invalid_fact_overrides:
        req = deepcopy(payload)
        req["facts"].update(override)
        resp = _create_application(client, headers, req)
        assert resp.status_code == 422, (override, resp.text)

    for bad_raw in ("@@@@####", "@@@123###", "   ", "bad\x00id"):
        req = deepcopy(payload)
        req["facts"]["identifiers"][0]["raw_value"] = bad_raw
        resp = _create_application(client, headers, req)
        assert resp.status_code == 422, (bad_raw, resp.text)

    # Legitimate identifier with leading/trailing spaces is preserved verbatim.
    raw_with_spaces = "  IN/2026-001-A  "
    valid = deepcopy(payload)
    valid["facts"]["identifiers"][0]["raw_value"] = raw_with_spaces
    created = _create_application(client, headers, valid)
    assert created.status_code == 201, created.text
    app = created.json()
    assert app["facts"]["identifiers"][0]["raw_value"] == raw_with_spaces

    # Application correction reason rejects pre-strip bypass & garbage.
    for bad_reason in ("   hi   ", "@@@@@@@@", "12345678"):
        resp = client.post(
            f"{APPLICATIONS_BASE}/{app['id']}/corrections",
            headers=headers,
            json={
                "expected_version": app["version"],
                "expected_lifecycle_version": app["lifecycle_version"],
                "reason": bad_reason,
                "facts": app["facts"],
            },
        )
        assert resp.status_code == 422, (bad_reason, resp.text)


# ---------------------------------------------------------------------------
# BUG-024: Patent parties validation
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "mutator",
    [
        lambda p: p["fact"].update(name="@@@@####"),
        lambda p: p["fact"].update(name="123456789"),
        lambda p: p["fact"].update(name="   "),
        lambda p: p["fact"]["address"].update(address_lines=["@@@@####"]),
        lambda p: p["fact"]["address"].update(address_lines=["123 Main St", "   "]),
        lambda p: p["fact"]["address"].update(city="@@@@####"),
        lambda p: p["fact"]["address"].update(city="123456789"),
        lambda p: p["fact"]["address"].update(city="   "),
        lambda p: p["fact"]["address"].update(region="@@@@####"),
        lambda p: p["fact"]["address"].update(region="123456"),
        lambda p: p["fact"]["address"].update(postal_code="012345"),  # invalid IN PIN
        lambda p: p["fact"]["address"].update(postal_code="123"),  # too short for IN
        lambda p: p["fact"]["address"].update(postal_code="@@@@@@"),
        lambda p: p["fact"]["address"].update(country_code="XX"),
        lambda p: p["fact"]["address"].update(country_code="ZZ"),
        lambda p: p["fact"]["address"].update(country_code="in"),
        lambda p: p["fact"].update(effective_until="2026-08-31"),
        lambda p: p["fact"].update(effective_from="1799-01-01"),
        lambda p: p.update(reason="   hi   "),
        lambda p: p.update(reason="@@@@@@@@"),
        lambda p: p.update(reason="12345678"),
        lambda p: p.update(reason="        "),
    ],
)
def test_patent_party_rejects_invalid_fields_and_reason_bypasses(
    client: TestClient,
    mutator,
) -> None:
    _, headers, _, _, base, payload = _party_fixture(client)
    bad = deepcopy(payload)
    mutator(bad)
    resp = _post_party(client, base, headers, bad)
    assert resp.status_code == 422, resp.text


def test_patent_party_accepts_clean_optional_blank_region_postal_and_us_zip(
    client: TestClient,
) -> None:
    _, headers, _, _, base, payload = _party_fixture(client)

    # Whitespace/empty optional region and postal_code coerce cleanly to None.
    blank_opt = deepcopy(payload)
    blank_opt["fact"]["address"]["region"] = "   "
    blank_opt["fact"]["address"]["postal_code"] = ""
    first = _post_party(client, base, headers, blank_opt)
    assert first.status_code == 201, first.text
    assert first.json()["fact"]["address"]["region"] is None
    assert first.json()["fact"]["address"]["postal_code"] is None

    # Non-India country with valid international postal code succeeds.
    us_party = deepcopy(payload)
    us_party["expected_party_sequence"] = 1
    us_party["fact"]["name"] = "Dr. Elena Vance"
    us_party["fact"]["address"] = {
        "address_lines": ["500 Market Street", "Suite 1200"],
        "city": "San Francisco",
        "region": "California",
        "postal_code": "94105",
        "country_code": "US",
    }
    second = _post_party(client, base, headers, us_party)
    assert second.status_code == 201, second.text
    assert second.json()["fact"]["address"]["postal_code"] == "94105"
