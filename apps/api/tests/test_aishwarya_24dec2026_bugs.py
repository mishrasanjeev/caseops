"""Regression tests for Aishwarya 24 Dec 2026 bug suite (BUG-01..BUG-06).

Covers:
- BUG-02: Global table column headers across apps/web have zero CSS uppercase
  and use consistent Title Case.
- BUG-03: IP Client Portal invite (`PortalInvitePayload`) and sibling Shared
  Client Space participants reject numeric-only and special-character-only
  names while accepting valid person/organization names.
- BUG-04: International Trademarks / Madrid Intake
  (`TrademarkInternationalRecordCreateRequest`) and sibling actions
  (`TrademarkInternationalActionRequest`) reject numeric-only / symbol-only
  values across Docket Title, Mark, Holder, WIPO Reference, Source URL, Source
  Reference, Goods/Services, and Designation fields while preserving valid
  numeric `ir_number` and WIPO URLs.
- BUG-05: Product Guide navigation groups, Sidebar headers/subheaders, and
  Mobile section labels use consistent Title Case without ALL-CAPS transforms.
- BUG-06: Topbar profile menu no longer duplicates the sidebar User guide link.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import select

from caseops_api.api.routes.portal import PortalInvitePayload
from caseops_api.db.models import PortalUser
from caseops_api.db.session import get_session_factory
from caseops_api.schemas.enterprise_spaces_eval import SharedClientSpaceCreateRequest
from caseops_api.schemas.ip_international import (
    TrademarkInternationalActionRequest,
    TrademarkInternationalRecordCreateRequest,
)
from caseops_api.services.field_validation import validate_http_url
from tests.test_ip_international import _registration_payload
from tests.test_ip_portfolio_workflow import _rich_portfolio_fixture
from tests.test_ip_record_workflow import _application, _asset, _bootstrap_tenant, _docket

REPO_ROOT = Path(__file__).resolve().parents[3]


# ---------------------------------------------------------------------------
# BUG-03: IP Client Portal (and sibling portal/shared-space) client name checks
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "bad_name",
    [
        "123456789",
        "000000",
        "98765 43210",
        "@@@@",
        "^^$%^",
        "!@#$%^&*()",
        "---...",
        "   ",
    ],
)
def test_bug03_portal_invite_payload_rejects_invalid_client_names(bad_name: str) -> None:
    with pytest.raises(ValidationError):
        PortalInvitePayload(
            email="client-ip@example.com",
            full_name=bad_name,
            role="client",
            ip_docket_ids=["00000000-0000-0000-0000-000000000001"],
        )


@pytest.mark.parametrize(
    "valid_name",
    [
        "Asha Rao",
        "M/s. Singh & Associates",
        "O'Brien-Patel LLP",
        "1st Avenue Legal Services",
        "Dr. K. Subramanian",
    ],
)
def test_bug03_portal_invite_payload_accepts_valid_client_names(valid_name: str) -> None:
    payload = PortalInvitePayload(
        email="client-ip@example.com",
        full_name=valid_name,
        role="client",
        ip_docket_ids=["00000000-0000-0000-0000-000000000001"],
    )
    assert payload.full_name == valid_name


@pytest.mark.parametrize("bad_name", ["123456789", "@@@@", "^^$%^"])
def test_bug03_portal_invite_http_rejects_invalid_name_and_persists_nothing(
    client: TestClient,
    bad_name: str,
) -> None:
    headers, docket, _application = _rich_portfolio_fixture(client)
    docket_id = docket["id"]

    res = client.post(
        "/api/admin/portal/invitations",
        headers=headers,
        json={
            "email": "invalid-name-client@example.com",
            "full_name": bad_name,
            "role": "client",
            "ip_docket_ids": [docket_id],
            "event_kinds": ["registry_snapshot_accepted"],
            "deadline_kinds": ["opposition_evidence"],
            "document_categories": ["evidence"],
            "can_submit_instructions": True,
        },
    )
    assert res.status_code == 422, res.text
    assert "letter" in res.text.lower() or "valid" in res.text.lower()

    with get_session_factory()() as db:
        rows = db.scalars(
            select(PortalUser).where(PortalUser.email == "invalid-name-client@example.com")
        ).all()
        assert rows == []


@pytest.mark.parametrize("bad_name", ["123456789", "@@@@", "^^$%^"])
def test_bug03_sibling_shared_space_participant_rejects_invalid_name(bad_name: str) -> None:
    with pytest.raises(ValidationError):
        SharedClientSpaceCreateRequest(
            name="Acme Litigation Room",
            participants=[
                {
                    "email": "guest@example.com",
                    "full_name": bad_name,
                    "role": "viewer",
                }
            ],
        )


# ---------------------------------------------------------------------------
# BUG-04: International Trademarks / Madrid Intake & Action validation
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "bad_url",
    [
        "12345678",
        "https://12345678",
        "https://@@@@",
        "http://---",
        "ftp://www.wipo.int/madrid/1888001",
        "javascript:alert(1)",
        "https://www.wipo.int/has space/1",
        "not a url",
    ],
)
def test_bug04_validate_http_url_rejects_invalid_urls(bad_url: str) -> None:
    with pytest.raises(ValueError):
        validate_http_url(bad_url, field_label="Madrid source URL", required=True)


@pytest.mark.parametrize(
    "good_url",
    [
        "https://www.wipo.int/madrid/monitor/en/showData.jsp?ID=1888001",
        "http://localhost:8000/mock-wipo/1888001",
        "https://ipindiaonline.gov.in/tmrpublicsearch/",
    ],
)
def test_bug04_validate_http_url_accepts_valid_urls(good_url: str) -> None:
    assert validate_http_url(good_url, field_label="Madrid source URL", required=True) == good_url


@pytest.mark.parametrize(
    ("overrides", "expected_snippet"),
    [
        ({"docket_title": "123456789"}, "Docket title"),
        ({"docket_title": "@#$%^&*"}, "Docket title"),
        ({"mark_name": "123456789"}, "Mark"),
        ({"mark_name": "@#$%^&*"}, "Mark"),
        ({"holder_name": "123456789"}, "Holder"),
        ({"holder_name": "@#$%^&*"}, "Holder"),
        ({"wipo_reference": "123456789"}, "WIPO reference"),
        ({"wipo_reference": "@#$%^&*"}, "WIPO reference"),
        ({"source_url": "12345678"}, "source URL"),
        ({"source_url": "https://12345678"}, "source URL"),
        ({"source_url": "@#$%^&*!"}, "source URL"),
        ({"source_reference": "123456789"}, "Source reference"),
        ({"source_reference": "@#$%^&*"}, "Source reference"),
        ({"goods_services": {"9": "123456789", "42": "Software services"}}, "Class 9"),
        ({"goods_services": {"9": "Software", "42": "@#$%^&*"}}, "Class 42"),
        ({"classes": [], "goods_services": {}}, "Nice class"),
        ({"classes": [0], "goods_services": {"0": "Software"}}, "Nice class"),
        ({"classes": [46], "goods_services": {"46": "Software"}}, "Nice class"),
        ({"local_agent_name": "123456789"}, "Local agent"),
        ({"local_agent_name": "@@@@"}, "Local agent"),
    ],
)
def test_bug04_madrid_create_schema_rejects_malformed_inputs(
    overrides: dict[str, object],
    expected_snippet: str,
) -> None:
    payload = _registration_payload(
        basic_application_id="00000000-0000-0000-0000-000000000001",
    )
    payload.update(overrides)
    with pytest.raises(ValidationError) as exc_info:
        TrademarkInternationalRecordCreateRequest(**payload)
    assert expected_snippet.lower() in str(exc_info.value).lower()


@pytest.mark.parametrize(
    "overrides",
    [
        {"reason": "123456789"},
        {"reason": "@#$%^&*"},
        {"source_url": "12345678"},
        {"source_reference": "@#$%^&*"},
        {"local_agent_name": "123456789"},
    ],
)
def test_bug04_madrid_action_schema_rejects_malformed_inputs(
    overrides: dict[str, object],
) -> None:
    base: dict[str, object] = {
        "action_kind": "wipo_status_update",
        "expected_version": 1,
        "reason": "Updated from WIPO Madrid Monitor",
        "source_url": "https://www.wipo.int/madrid/monitor/1888001",
        "source_reference": "WIPO-UPD-2026-01",
        "source_retrieved_at": "2026-12-24T06:00:00Z",
    }
    base.update(overrides)
    with pytest.raises(ValidationError):
        TrademarkInternationalActionRequest(**base)


def test_bug04_madrid_http_rejects_garbage_and_accepts_valid_registration(
    client: TestClient,
) -> None:
    tenant = _bootstrap_tenant(
        client,
        slug="bug04madrid",
        email="bug04madrid@example.com",
    )
    headers = {"Authorization": f"Bearer {tenant['access_token']}"}
    docket = _docket(client, headers, title="ASTER TM")
    asset = _asset(client, headers, docket_id=docket["id"], title="ASTER")
    app_row = _application(client, headers, docket_id=docket["id"], asset_id=asset["id"])

    bad_payload = _registration_payload(basic_application_id=app_row["id"])
    bad_payload.update(
        {
            "docket_title": "123456789",
            "mark_name": "@#$%^&*",
            "holder_name": "123456789",
            "wipo_reference": "123456789",
            "source_url": "12345678",
            "source_reference": "@#$%^&*",
            "goods_services": {"9": "123456789", "42": "@#$%^&*"},
        }
    )
    bad_res = client.post("/api/ip/international-registrations", headers=headers, json=bad_payload)
    assert bad_res.status_code == 422, bad_res.text

    good_payload = _registration_payload(basic_application_id=app_row["id"], ir_number="1888001")
    good_res = client.post(
        "/api/ip/international-registrations",
        headers=headers,
        json=good_payload,
    )
    assert good_res.status_code == 201, good_res.text
    assert good_res.json()["ir_number"] == "1888001"


# ---------------------------------------------------------------------------
# BUG-02, BUG-05, BUG-06: Global table casing, navigation headers, single Guide
# ---------------------------------------------------------------------------


def test_bug05_product_guide_navigation_groups_use_title_case() -> None:
    catalog_path = REPO_ROOT / "docs/ip-implementation/PRODUCT_GUIDE_CATALOG.json"
    catalog = json.loads(catalog_path.read_text(encoding="utf-8"))
    groups = catalog["navigation_groups"]
    assert groups["primary"] == "Daily Work"
    assert groups["ip"] == "Intellectual Property"
    assert groups["more"] == "More"
    assert groups["admin"] == "Admin"


def test_bug05_and_bug06_sidebar_topbar_mobile_headers_and_single_guide() -> None:
    sidebar_src = (REPO_ROOT / "apps/web/components/app/Sidebar.tsx").read_text(encoding="utf-8")
    assert '"AI & Workflows"' in sidebar_src
    assert '"Contracts & Diligence"' in sidebar_src
    assert '"Court & Reference"' in sidebar_src
    assert '"Workspace & Files"' in sidebar_src
    # No uppercase transform on sidebar group or cluster buttons
    for line in sidebar_src.splitlines():
        if "sidebar-group-" in line or "sidebar-more-cluster-" in line:
            assert "uppercase" not in line

    topbar_src = (REPO_ROOT / "apps/web/components/app/Topbar.tsx").read_text(encoding="utf-8")
    assert "user-menu-guide" not in topbar_src
    assert 'href="/app/guide"' not in topbar_src

    mobile_theme = (REPO_ROOT / "apps/mobile/src/components/theme.ts").read_text(encoding="utf-8")
    section_block = mobile_theme.split("sectionLabel:", 1)[1].split("},", 1)[0]
    assert 'textTransform: "uppercase"' not in section_block


def test_bug02_all_web_table_headers_have_no_css_uppercase_and_use_title_case() -> None:
    web_root = REPO_ROOT / "apps/web"
    thead_pat = re.compile(r"<thead\b[^>]*>.*?</thead>", re.S)
    th_inner_pat = re.compile(r"<th\b[^>]*>(.*?)</th>", re.S)
    col_pat = re.compile(r"""\bheader\s*:\s*(["'])([^"']+)\1""")
    tag_strip = re.compile(r"<[^>]+>")

    acronyms = {
        "ID", "IP", "CNR", "KYC", "WIPO", "GST", "GSTIN", "SAC", "HSN", "IST",
        "LLM", "PDF", "CSV", "URL", "API", "MFA", "SSO", "SCIM", "AI", "OC",
        "VC", "HC", "SC", "IPR", "IR", "TM", "GI", "DM", "DPDP", "NDA", "SLA",
        "PO", "PIN", "PAN", "CIN", "URN", "UTN", "UTR", "OTP", "TTL", "HTTP",
        "HTTPS", "DNS", "OAuth", "M365", "DMS", "FAQ", "QA", "ETA", "TAT",
        "INR", "USD", "EUR", "GBP", "CHF", "SMS", "CC", "BCC", "IP/TM",
        "SAC/HSN", "PDF/A", "eCourts", "iOS", "macOS", "CI", "OCR", "AI/ML",
        "No.", "vs.", "P25", "P50", "P75", "P90",
    }
    minor = {
        "a", "an", "and", "as", "at", "by", "for", "from", "in", "of", "on",
        "or", "per", "the", "to", "vs", "with", "&", "/", "-", "–", "—",
    }

    def is_bad_case(label: str) -> bool:
        cleaned = " ".join(label.split())
        if not cleaned or "{" in cleaned or "}" in cleaned:
            return False
        words = cleaned.split(" ")
        for idx, raw in enumerate(words):
            for sub_idx, part in enumerate(raw.split("/")):
                word = part.strip("().,:#%")
                if not word or word.isdigit() or (word[0].isdigit() and word.endswith("%")):
                    continue
                if word in acronyms:
                    continue
                if 0 < idx < len(words) - 1 and sub_idx == 0 and word.lower() in minor:
                    continue
                if word[0].islower():
                    return True
                if word.isupper() and len(word) > 2 and word not in acronyms:
                    return True
        return False

    violations: list[str] = []
    for path in sorted(web_root.rglob("*.tsx")):
        if ".test." in path.name:
            continue
        rel = path.relative_to(REPO_ROOT).as_posix()
        text = path.read_text(encoding="utf-8")
        for match in thead_pat.finditer(text):
            block = match.group(0)
            line_no = text[: match.start()].count("\n") + 1
            if "uppercase" in block:
                violations.append(f"{rel}:{line_no}: uppercase class inside <thead>")
            for th in th_inner_pat.finditer(block):
                plain = " ".join(tag_strip.sub(" ", th.group(1)).split())
                if is_bad_case(plain):
                    violations.append(f"{rel}:{line_no}: non-Title-Case <th> {plain!r}")
        for match in col_pat.finditer(text):
            label = match.group(2)
            if is_bad_case(label):
                line_no = text[: match.start()].count("\n") + 1
                violations.append(f"{rel}:{line_no}: non-Title-Case ColumnDef header {label!r}")

    assert violations == [], "BUG-02 table header casing violations:\n" + "\n".join(violations)
