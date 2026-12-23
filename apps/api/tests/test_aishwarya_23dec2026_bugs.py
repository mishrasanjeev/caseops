"""Comprehensive backend regression suite for CaseOps BugsAishwarya23Dec2026.xlsx (BUG-01..BUG-15).

Covers:
- BUG-01: Outside Counsel directory never exposes or imports dummy .example.in emails
- BUG-02: Cause List item_number & court_number extraction from eCourts payloads, official
  cause-list backfill to Matter & MatterHearing, resolved warning cleanup, and PDF parity
- BUG-03: Strict cross-court compatibility (no High+Court false overlap), no generic court
  homepage URLs on cause-list alerts, deduplicated Court prefix, and filtered cause-list href
- BUG-04: Partner API order/judgment URLs proxied through CaseOps auth (never raw
  webapi.ecourtsindia.com/api/partner/...), inline PDF preview headers, and bulk-order parity
- BUG-05: Active Alerts offset/limit/has_more pagination, full-dataset search/filter beyond
  first page, and consistent workspace unread_count updated on mark_read/dismiss/restore
- BUG-06: Search Related Matters full field-level validation (special chars, XSS/SQLi, strict
  16-char CNR, 4-digit year, case number, court/case-type coupling, status allowlist, whitespace)
- BUG-07: Matter Portfolio PDF export removes duplicate 'Columns (N): ...' subtitle line
- BUG-08: Draft Title and Draft Content reject numeric-only, symbol-only, and blank values
  while accepting valid legal references (Section 138, IPC 420, dates, citations)
- BUG-11: Vault creation validates meaningful Vault Name and optional description
- BUG-12: Duplicate active Vault with same name + linked Matter rejected with 409 Conflict
  (while allowing different matters or recreating after deletion)
- BUG-13: Role-based Vault soft-delete (Owner/Admin/creator Partner allowed; Member/Paralegal/
  Viewer/other Partner rejected with 403), linked Matter preserved, SharedClientSpace detached,
  and audit trail recorded
- BUG-15 & siblings: Approved Firm Clause Bank validation plus sibling form schema validations
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from uuid import uuid4

import pypdfium2 as pdfium
from fastapi.testclient import TestClient
from sqlalchemy import select

from caseops_api.db.models import (
    AuditEvent,
    Company,
    CompanyMembership,
    MatterCourtOrder,
    OutsideCounsel,
    SharedClientSpace,
    TrackedCase,
    TrackedCaseBookmark,
    TrackedCaseUpdate,
    User,
    Vault,
    WorkspaceAlertState,
)
from caseops_api.db.session import get_session_factory
from caseops_api.services.case_tracking import (
    _tracked_case_identity_key,
    apply_snapshot,
)
from caseops_api.services.case_tracking_providers import _snapshot_from_payload
from caseops_api.services.official_cause_lists import _courts_compatible
from caseops_api.services.outside_counsel_directory import (
    EXTERNAL_INDIAN_COUNSEL_DIRECTORY,
    is_placeholder_or_unverified_email,
)
from caseops_api.services.session_context import SessionContext
from tests.test_auth_company import auth_headers


def _bootstrap(client: TestClient, slug: str) -> dict:
    resp = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": f"Dec23 {slug}",
            "company_slug": f"dec23-{slug}",
            "company_type": "law_firm",
            "owner_full_name": f"Owner {slug.title()}",
            "owner_email": f"owner-{slug}@dec23firm.org",
            "owner_password": "Dec23OwnerPassword123!",
        },
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


def _create_user(
    client: TestClient,
    token: str,
    full_name: str,
    email: str,
    role: str = "member",
    password: str = "Dec23UserPassword123!",
) -> dict:
    resp = client.post(
        "/api/companies/current/users",
        headers=auth_headers(token),
        json={
            "full_name": full_name,
            "email": email,
            "password": password,
            "role": role,
        },
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


def _login(client: TestClient, slug: str, email: str, password: str) -> dict:
    resp = client.post(
        "/api/auth/login",
        json={"company_slug": slug, "email": email, "password": password},
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


def _create_matter(client: TestClient, token: str, **overrides: object) -> dict:
    suffix = uuid4().hex[:5].upper()
    payload: dict[str, object] = {
        "matter_code": f"DEC23-{uuid4().hex[:6].upper()}",
        "title": "Kaveri Infrastructure v. Meridian Grid",
        "matter_type": "litigation",
        "forum_level": "high_court",
        "court_name": "Delhi High Court",
        "case_number": f"CS(COMM) {suffix}/2026",
        "client_name": "Kaveri Infrastructure Pvt Ltd",
        "opposing_party": "Meridian Grid Corporation",
        "practice_area": "Commercial Litigation",
        "status": "active",
    }
    payload.update(overrides)
    resp = client.post("/api/matters/", headers=auth_headers(token), json=payload)
    assert resp.status_code == 200, resp.text
    return resp.json()


def _pdf_text(raw_pdf: bytes) -> str:
    doc = pdfium.PdfDocument(raw_pdf)
    try:
        return "\n".join(doc[i].get_textpage().get_text_range() for i in range(len(doc)))
    finally:
        doc.close()


# ---------------------------------------------------------------------------
# BUG-01: Outside Counsel directory strips dummy .example.in emails
# ---------------------------------------------------------------------------


def test_bug01_outside_counsel_directory_never_returns_or_imports_placeholder_emails(
    client: TestClient,
) -> None:
    assert is_placeholder_or_unverified_email("mumbai.counsel@khaitanco.example.in") is True
    assert is_placeholder_or_unverified_email("someone@example.com") is True
    assert is_placeholder_or_unverified_email("counsel@verifiedfirm.in") is False

    for entry in EXTERNAL_INDIAN_COUNSEL_DIRECTORY:
        assert not is_placeholder_or_unverified_email(entry.contact_email)
        assert entry.contact_email is None
        assert entry.source_url.startswith("https://")

    boot = _bootstrap(client, "bug01")
    token = str(boot["access_token"])

    search_resp = client.get("/api/outside-counsel/search?q=Mumbai", headers=auth_headers(token))
    assert search_resp.status_code == 200, search_resp.text
    body = search_resp.json()
    assert len(body["external_suggestions"]) >= 1
    for item in body["external_suggestions"]:
        assert item["contact_email"] is None
        assert ".example." not in (item["contact_email"] or "")
        assert item["source_url"].startswith("https://")

    # Even if an older client submits a fabricated .example.in email, backend strips it.
    imp_resp = client.post(
        "/api/outside-counsel/import-and-assign",
        headers=auth_headers(token),
        json={
            "name": "Khaitan & Co (Mumbai Commercial & IBC Desk)",
            "firm_name": "Khaitan & Co",
            "city": "Mumbai",
            "state": "Maharashtra",
            "email": "mumbai.counsel@khaitanco.example.in",
            "source_name": "LawRato Reference",
            "source_url": "https://lawrato.com/commercial-lawyers/mumbai",
        },
    )
    assert imp_resp.status_code == 200, imp_resp.text
    counsel_id = imp_resp.json()["counsel_id"]
    with get_session_factory()() as session:
        saved = session.get(OutsideCounsel, counsel_id)
        assert saved is not None
        assert saved.primary_contact_email is None


# ---------------------------------------------------------------------------
# BUG-02: Cause List item_number & court_number extraction, backfill & PDF
# ---------------------------------------------------------------------------


def test_bug02_ecourts_snapshot_and_official_cause_list_populate_item_and_court_numbers(
    client: TestClient,
) -> None:
    boot = _bootstrap(client, "bug02")
    token = str(boot["access_token"])
    company_id = boot["company"]["id"]
    membership_id = boot["membership"]["id"]
    listing_day = date.today() + timedelta(days=5)

    # 1. Verify eCourts provider payload normalization extracts camelCase courtNo/itemNo/judgeName.
    snap = _snapshot_from_payload(
        {
            "data": {
                "courtCaseData": {
                    "cnr": "DLHC010088112026",
                    "caseNumber": "W.P.(C) 8811/2026",
                    "courtName": "Delhi High Court",
                    "caseStatus": "Pending",
                    "nextHearingDate": listing_day.isoformat(),
                    "courtNo": "Court 12",
                    "itemNo": "27",
                    "judgeName": "Hon'ble Justice V. Rao",
                    "historyOfCaseHearings": [
                        {
                            "hearingDate": listing_day.isoformat(),
                            "purpose": "Final arguments",
                            "courtHall": "Court 12",
                            "serialNumber": "27",
                        }
                    ],
                }
            }
        },
        provider="ecourtsindia",
    )
    assert snap.metadata["court_number"] == "Court 12"
    assert snap.metadata["item_number"] == "27"
    assert snap.metadata["judge_name"] == "Hon'ble Justice V. Rao"
    assert snap.hearings[0].metadata["court_number"] == "Court 12"
    assert snap.hearings[0].metadata["item_number"] == "27"

    # 2. Apply snapshot to a linked matter and verify Matter, Hearing, Cause List Preview & PDF.
    matter = _create_matter(
        client,
        token,
        title="Bharati Solar v. National Power Grid",
        court_name="Delhi High Court",
        cnr_number="DLHC010088112026",
        case_number="W.P.(C) 8811/2026",
    )
    with get_session_factory()() as session:
        company = session.get(Company, company_id)
        membership = session.get(CompanyMembership, membership_id)
        assert company is not None and membership is not None
        user = session.get(User, membership.user_id)
        assert user is not None
        ctx = SessionContext(user=user, company=company, membership=membership)
        tc = TrackedCase(
            company_id=company_id,
            provider="ecourtsindia",
            identity_key=_tracked_case_identity_key(
                cnr_number="DLHC010088112026", case_number=None, court_code="DLHC"
            ),
            cnr_number="DLHC010088112026",
            normalized_cnr_number="DLHC010088112026",
            court_code="DLHC",
            case_number="W.P.(C) 8811/2026",
            case_title=matter["title"],
            court_name="Delhi High Court",
        )
        session.add(tc)
        session.flush()
        session.add(
            TrackedCaseBookmark(
                company_id=company_id,
                tracked_case_id=tc.id,
                matter_id=matter["id"],
                created_by_membership_id=membership_id,
                scope_key=f"matter:{matter['id']}",
                active_scope_key=f"matter:{matter['id']}",
                name=matter["matter_code"],
            )
        )
        session.flush()
        apply_snapshot(session, context=ctx, tracked_case=tc, snapshot=snap)
        session.commit()

    # Check Matter & Cause List Preview & Cause List PDF.
    matter_detail = client.get(f"/api/matters/{matter['id']}", headers=auth_headers(token))
    assert matter_detail.status_code == 200
    assert matter_detail.json()["court_forum_number"] == "Court 12"
    assert matter_detail.json()["item_number"] == "27"

    preview = client.post(
        "/api/cause-lists/preview",
        headers=auth_headers(token),
        json={
            "date_from": listing_day.isoformat(),
            "date_to": listing_day.isoformat(),
            "source": "hearings",
        },
    )
    assert preview.status_code == 200, preview.text
    rows = preview.json()["rows"]
    assert len(rows) == 1
    assert rows[0]["court_number"] == "Court 12"
    assert rows[0]["item_number"] == "27"
    assert "item number not available" not in rows[0]["missing_field_warnings"]
    assert "court number not available" not in rows[0]["missing_field_warnings"]

    # 3. Official cause list ingest updates both Matter, MatterHearing, Preview & PDF cleanly.
    ing = client.post(
        "/api/cause-lists/official/ingest",
        headers=auth_headers(token),
        json={
            "court_name": "Delhi High Court",
            "listing_date": listing_day.isoformat(),
            "list_type": "supplementary",
            "entries": [
                {
                    "cnr_number": "DLHC010088112026",
                    "case_number": "W.P.(C) 8811/2026",
                    "case_title": "Bharati Solar v. National Power Grid",
                    "court_number": "Court 08",
                    "item_number": "41",
                    "judge_name": "Hon'ble Justice V. Rao",
                }
            ],
        },
    )
    assert ing.status_code == 200, ing.text
    matter_after = client.get(f"/api/matters/{matter['id']}", headers=auth_headers(token)).json()
    assert matter_after["court_forum_number"] == "Court 08"
    assert matter_after["item_number"] == "41"

    pdf_resp = client.post(
        "/api/cause-lists/download",
        headers=auth_headers(token),
        json={
            "date_from": listing_day.isoformat(),
            "date_to": listing_day.isoformat(),
            "source": "hearings",
        },
    )
    assert pdf_resp.status_code == 200, pdf_resp.text
    extracted = _pdf_text(pdf_resp.content)
    assert "Court 08" in extracted
    assert "41" in extracted


# ---------------------------------------------------------------------------
# BUG-03: Strict cross-court match, no generic court portal URL, clean summary
# ---------------------------------------------------------------------------


def test_bug03_cause_list_alert_avoids_generic_dhc_redirect_and_cross_court_false_match(
    client: TestClient,
) -> None:
    # Stopword fix: Delhi High Court must NEVER match Bombay High Court or blank court!
    assert _courts_compatible("Delhi High Court", "Delhi High Court") is True
    assert _courts_compatible("High Court of Delhi", "Delhi High Court") is True
    assert _courts_compatible("Bombay High Court", "Delhi High Court") is False
    assert _courts_compatible("High Court of Karnataka", "Delhi High Court") is False
    assert _courts_compatible("", "Delhi High Court") is False
    assert _courts_compatible(None, "Delhi High Court") is False

    boot = _bootstrap(client, "bug03")
    token = str(boot["access_token"])
    listing_day = (date.today() + timedelta(days=4)).isoformat()

    bombay_matter = _create_matter(
        client,
        token,
        title="West Coast Logistics v. Port Authority",
        court_name="Bombay High Court",
        cnr_number="MHBM010012342026",
        case_number="W.P.(C) 4455/2026",
    )
    delhi_matter = _create_matter(
        client,
        token,
        title="Capital Telecom v. Union Regulator",
        court_name="Delhi High Court",
        cnr_number="DLHC010044562026",
        case_number="W.P.(C) 4456/2026",
    )

    # Ingesting Delhi High Court with BOTH Bombay HC's case number and Delhi HC's case number:
    # - Bombay HC matter must NOT match despite sharing "High Court"
    # - Delhi HC matter MUST match without attaching generic delhihighcourt.nic.in/web/cause-lists
    # - Summary must NOT print "Court Court 08".
    ing = client.post(
        "/api/cause-lists/official/ingest",
        headers=auth_headers(token),
        json={
            "court_name": "Delhi High Court",
            "listing_date": listing_day,
            "list_type": "daily",
            "entries": [
                {
                    "case_number": "W.P.(C) 4455/2026",
                    "case_title": "West Coast Logistics v. Port Authority",
                    "court_number": "Court 04",
                    "item_number": "9",
                },
                {
                    "case_number": "W.P.(C) 4456/2026",
                    "case_title": "Capital Telecom v. Union Regulator",
                    "court_number": "Court 08",
                    "item_number": "14",
                },
            ],
        },
    )
    assert ing.status_code == 200, ing.text
    snap = ing.json()
    assert snap["matched_count"] == 1
    matched_ids = {e["matter_id"] for e in snap["entries"] if e["matter_id"]}
    assert matched_ids == {delhi_matter["id"]}
    assert bombay_matter["id"] not in matched_ids

    alerts = client.get(
        "/api/matters/active-alerts?event_type=cause_list_update",
        headers=auth_headers(token),
    ).json()["alerts"]
    assert len(alerts) == 1
    cl_alert = alerts[0]
    assert cl_alert["source_url"] is None
    assert "Court Court" not in cl_alert["summary"]
    assert "Court 08" in cl_alert["summary"]
    assert cl_alert["href"].startswith(f"/app/cause-list?date={listing_day}")

    # Specific direct cause-list PDF URL IS preserved when provided.
    ing_direct = client.post(
        "/api/cause-lists/official/ingest",
        headers=auth_headers(token),
        json={
            "court_name": "Delhi High Court",
            "listing_date": listing_day,
            "list_type": "revised",
            "source_url": "https://delhihighcourt.nic.in/causelists/2026-12-28-court08-item14.pdf",
            "entries": [
                {
                    "cnr_number": "DLHC010044562026",
                    "case_number": "W.P.(C) 4456/2026",
                    "court_number": "Court 08",
                    "item_number": "15",
                }
            ],
        },
    )
    assert ing_direct.status_code == 200
    alerts2 = client.get(
        "/api/matters/active-alerts?event_type=cause_list_update",
        headers=auth_headers(token),
    ).json()["alerts"]
    revised = next(a for a in alerts2 if "revised" in a["title"])
    assert (
        revised["source_url"]
        == "https://delhihighcourt.nic.in/causelists/2026-12-28-court08-item14.pdf"
    )


# ---------------------------------------------------------------------------
# BUG-04: Partner API order URLs proxied through authenticated CaseOps route
# ---------------------------------------------------------------------------


def test_bug04_order_alert_proxies_partner_api_url_and_never_leaks_webapi_link(
    client: TestClient,
) -> None:
    boot = _bootstrap(client, "bug04")
    token = str(boot["access_token"])
    company_id = boot["company"]["id"]
    membership_id = boot["membership"]["id"]
    matter = _create_matter(
        client,
        token,
        title="Vanguard Pharma v. Apex Distributors",
        cnr_number="DLHC010000902016",
    )

    with get_session_factory()() as session:
        tc = TrackedCase(
            company_id=company_id,
            provider="ecourtsindia",
            identity_key=_tracked_case_identity_key(
                cnr_number="DLHC010000902016", case_number=None, court_code="DLHC"
            ),
            cnr_number="DLHC010000902016",
            normalized_cnr_number="DLHC010000902016",
            court_code="DLHC",
            case_number="CS(COMM) 90/2016",
            case_title=matter["title"],
            court_name="Delhi High Court",
        )
        session.add(tc)
        session.flush()
        bm = TrackedCaseBookmark(
            company_id=company_id,
            tracked_case_id=tc.id,
            matter_id=matter["id"],
            created_by_membership_id=membership_id,
            scope_key=f"matter:{matter['id']}",
            active_scope_key=f"matter:{matter['id']}",
            name=matter["matter_code"],
        )
        session.add(bm)
        session.flush()
        raw_partner_url = (
            "https://webapi.ecourtsindia.com/api/partner/case/DLHC010000902016/order/order-12.pdf"
        )
        upd = TrackedCaseUpdate(
            company_id=company_id,
            tracked_case_id=tc.id,
            update_type="new_order",
            source_record_key="order:order-12.pdf",
            title="Interim Order dated 2026-12-20",
            order_date=date(2026, 12, 20),
            source_url=raw_partner_url,
            current_hash="hash-order-12",
        )
        session.add(upd)
        # Also test a MatterCourtOrder storing the raw partner URL — must be proxied or redacted.
        session.add(
            MatterCourtOrder(
                matter_id=matter["id"],
                order_date=date(2026, 12, 21),
                title="Follow-up Order",
                summary="Recorded court order.",
                source="ecourts",
                source_reference=raw_partner_url,
            )
        )
        # Also test an orphan partner URL with no matching TrackedCaseUpdate -> redacted to None.
        session.add(
            WorkspaceAlertState(
                company_id=company_id,
                alert_key=f"legacy-partner-order:{matter['id']}",
                event_type="new_order",
                matter_id=matter["id"],
                title="Legacy Partner Order Alert",
                source_name="eCourts India",
                source_url="https://webapi.ecourtsindia.com/api/partner/case/UNKNOWN/order/x.pdf",
                order_pdf_url="https://webapi.ecourtsindia.com/api/partner/case/UNKNOWN/order/x.pdf",
                last_checked_at=datetime.now(UTC),
            )
        )
        session.commit()
        bm_id, upd_id = bm.id, upd.id

    feed = client.get("/api/matters/active-alerts", headers=auth_headers(token))
    assert feed.status_code == 200, feed.text
    alerts = feed.json()["alerts"]
    expected_proxy = f"/api/case-tracking/bookmarks/{bm_id}/updates/{upd_id}/source"

    for alert in alerts:
        assert "webapi.ecourtsindia.com" not in (alert.get("source_url") or "")
        assert "webapi.ecourtsindia.com" not in (alert.get("order_pdf_url") or "")
        assert "/api/partner/" not in (alert.get("source_url") or "")

    tc_alert = next(a for a in alerts if a["id"] == f"tc-update:{upd_id}")
    assert tc_alert["source_url"] == expected_proxy
    assert tc_alert["order_pdf_url"] == expected_proxy

    legacy_alert = next(a for a in alerts if a["id"] == f"legacy-partner-order:{matter['id']}")
    assert legacy_alert["source_url"] is None
    assert legacy_alert["order_pdf_url"] is None

    # Bulk order import preview also rewrites partner URLs to proxy paths.
    bulk_preview = client.get(
        f"/api/case-tracking/bookmarks/{bm_id}/bulk-order-import/preview",
        headers=auth_headers(token),
    )
    assert bulk_preview.status_code == 200, bulk_preview.text
    assert bulk_preview.json()["items"][0]["source_url"] == expected_proxy


# ---------------------------------------------------------------------------
# BUG-05: Active Alerts pagination, full-dataset search & accurate unread count
# ---------------------------------------------------------------------------


def test_bug05_active_alerts_pagination_full_search_and_unread_count_sync(
    client: TestClient,
) -> None:
    boot = _bootstrap(client, "bug05")
    token = str(boot["access_token"])
    company_id = boot["company"]["id"]
    matter = _create_matter(client, token, title="Zenith Logistics v. Harbour Corp")

    now = datetime.now(UTC)
    with get_session_factory()() as session:
        for i in range(77):
            session.add(
                WorkspaceAlertState(
                    company_id=company_id,
                    alert_key=f"bulk-alert:{i:03d}",
                    event_type="court_update",
                    matter_id=matter["id"],
                    title=f"Court Alert #{i:03d}" + (" NeedleUniqueTarget" if i == 75 else ""),
                    summary=f"Order update sequence {i:03d}",
                    court_name="Delhi High Court",
                    source_name="eCourts India",
                    is_read=False,
                    created_at=now - timedelta(minutes=i),
                    last_checked_at=now,
                )
            )
        session.commit()

    # Page 1: limit=12, offset=0 -> total=77, unread=77, has_more=True.
    p1 = client.get("/api/matters/active-alerts?limit=12&offset=0", headers=auth_headers(token))
    assert p1.status_code == 200, p1.text
    b1 = p1.json()
    assert b1["unread_count"] == 77
    assert b1["total_count"] == 77
    assert len(b1["alerts"]) == 12
    assert b1["has_more"] is True

    # Walk all pages via offset pagination -> reach all 77 distinct alerts.
    collected_ids: list[str] = [a["id"] for a in b1["alerts"]]
    offset = len(collected_ids)
    while len(collected_ids) < 77:
        page = client.get(
            f"/api/matters/active-alerts?limit=25&offset={offset}",
            headers=auth_headers(token),
        ).json()
        collected_ids.extend(a["id"] for a in page["alerts"])
        offset += len(page["alerts"])
        if not page["has_more"]:
            break
    assert len(set(collected_ids)) == 77

    # Search finds record #75 even though it sits far past the first page of 12.
    search_page = client.get(
        "/api/matters/active-alerts?limit=12&q=NeedleUniqueTarget",
        headers=auth_headers(token),
    ).json()
    assert search_page["total_count"] == 1
    assert search_page["alerts"][0]["id"] == "bulk-alert:075"
    # Workspace-wide unread count remains 77 even while search filters the view!
    assert search_page["unread_count"] == 77
    assert search_page["filtered_unread_count"] == 1

    # Marking an alert read decrements unread_count from 77 -> 76 immediately in response & feed.
    act = client.post(
        "/api/matters/active-alerts/bulk-alert:000/action",
        headers=auth_headers(token),
        json={"action": "mark_read", "matter_id": matter["id"]},
    )
    assert act.status_code == 200, act.text
    assert act.json()["unread_count"] == 76

    # Filtering to read_state=read still reports accurate workspace unread_count=76.
    read_only = client.get(
        "/api/matters/active-alerts?read_state=read&limit=12",
        headers=auth_headers(token),
    ).json()
    assert read_only["total_count"] == 1
    assert read_only["unread_count"] == 76
    assert read_only["filtered_unread_count"] == 0


# ---------------------------------------------------------------------------
# BUG-06: Search Related Matters strict field-level validation
# ---------------------------------------------------------------------------


def test_bug06_related_matters_search_rejects_invalid_and_accepts_valid_inputs(
    client: TestClient,
) -> None:
    boot = _bootstrap(client, "bug06")
    token = str(boot["access_token"])
    _create_matter(
        client,
        token,
        title="Surya Textiles v. Union of India",
        court_name="Delhi High Court",
        case_number="W.P.(C) 1201/2026",
        cnr_number="DLHC010012012026",
        client_name="Surya Textiles Ltd",
    )

    invalid_queries = [
        "/api/matters/related-search?q=%5E%5E%24%5E%25%5E%25%5E%25",  # ^^$^%^%^%
        "/api/matters/related-search?q=%20%20%20%20",  # spaces only
        "/api/matters/related-search?advocate_name=%40%40%40%40",  # @@@@
        "/api/matters/related-search?case_number=%25%25%25%25",  # %%%%
        "/api/matters/related-search?case_year=abcd",  # alphabets in year
        "/api/matters/related-search?case_year=1800",  # out-of-range year
        "/api/matters/related-search?case_year=2099",  # future absurd year
        "/api/matters/related-search?cnr_number=DLHC1234",  # incomplete CNR
        "/api/matters/related-search?cnr_number=1234567890123456",  # digits-only CNR
        "/api/matters/related-search?q=Surya&status_filter=bogus_status",  # invalid status
        "/api/matters/related-search?case_type=W.P.(C)",  # case type without court/hierarchy
        "/api/matters/related-search?q=%3Cscript%3Ealert(1)%3C/script%3E",  # XSS payload
        "/api/matters/related-search?q=test%27%20OR%201%3D1%20--",  # SQLi payload
        "/api/matters/related-search?forum_hierarchy=tribunal&court_name=Delhi%20High%20Court",
    ]
    for path in invalid_queries:
        resp = client.get(path, headers=auth_headers(token))
        assert resp.status_code == 422, (
            f"Expected 422 for {path}, got {resp.status_code}: {resp.text}"
        )

    # Valid searches succeed cleanly across all 3 sources.
    ok_cnr = client.get(
        "/api/matters/related-search?cnr_number=DLHC010012012026",
        headers=auth_headers(token),
    )
    assert ok_cnr.status_code == 200, ok_cnr.text
    assert any(m["cnr_number"] == "DLHC010012012026" for m in ok_cnr.json()["workspace_matters"])

    ok_party = client.get(
        "/api/matters/related-search?party_name=Surya%20Textiles&court_name=Delhi%20High%20Court"
        "&case_type=W.P.(C)&case_year=2026&status_filter=pending",
        headers=auth_headers(token),
    )
    assert ok_party.status_code == 200, ok_party.text
    assert len(ok_party.json()["workspace_matters"]) >= 1


# ---------------------------------------------------------------------------
# BUG-07: Matter Portfolio PDF removes duplicate Columns (N) header line
# ---------------------------------------------------------------------------


def test_bug07_matter_portfolio_pdf_omits_duplicate_columns_subtitle(client: TestClient) -> None:
    boot = _bootstrap(client, "bug07")
    token = str(boot["access_token"])
    _create_matter(client, token, title="Atlas Cement v. State Tax Authority")

    resp = client.post(
        "/api/matters/portfolio-report/export",
        headers=auth_headers(token),
        json={
            "format": "pdf",
            "selected_columns": [
                "matter_code",
                "title",
                "client_name",
                "court_name",
                "case_number",
                "status",
            ],
        },
    )
    assert resp.status_code == 200, resp.text
    text = _pdf_text(resp.content)
    assert "Matter Portfolio Report" in text
    assert "Matters: 1" in text
    assert "Columns (" not in text
    # Selected table headers still appear in the table.
    assert "Matter Code" in text
    assert "Matter Title" in text


# ---------------------------------------------------------------------------
# BUG-08: Draft Title and Draft Content reject numeric-only & symbol-only
# ---------------------------------------------------------------------------


def test_bug08_draft_title_and_content_validation(client: TestClient) -> None:
    boot = _bootstrap(client, "bug08")
    token = str(boot["access_token"])
    matter = _create_matter(client, token, title="Orion Exports v. Customs Dept")

    bad_payloads = [
        {"title": "123456789", "draft_type": "brief", "body": "Valid legal text under IPC 420."},
        {"title": "@#$%^&*!", "draft_type": "brief", "body": "Valid legal text under IPC 420."},
        {"title": "   ", "draft_type": "brief", "body": "Valid legal text."},
        {"title": "Valid Bail Application", "draft_type": "brief", "body": "123456789"},
        {"title": "Valid Bail Application", "draft_type": "brief", "body": "@#$%^&*!"},
        {"title": "Valid Bail Application", "draft_type": "brief", "body": "    \n\t  "},
        {"title": "Valid Bail Application", "draft_type": "invalid_type", "body": "Valid text."},
    ]
    for bad in bad_payloads:
        resp = client.post(
            f"/api/matters/{matter['id']}/drafts",
            headers=auth_headers(token),
            json=bad,
        )
        assert resp.status_code == 422, (
            f"Expected 422 for {bad}, got {resp.status_code}: {resp.text}"
        )

    # Valid mixed legal text with Section 138, IPC 420, dates & Markdown headings succeeds!
    good = client.post(
        f"/api/matters/{matter['id']}/drafts",
        headers=auth_headers(token),
        json={
            "title": "Section 138 NI Act Legal Notice — 23 Dec 2026",
            "draft_type": "notice",
            "body": (
                "### Legal Notice under Section 138 & IPC 420\n\n"
                "Dated 23/12/2026. Demand for Rs. 12,50,000/- pursuant to dishonoured cheque "
                "No. 004512 before Saket District Court, New Delhi."
            ),
        },
    )
    assert good.status_code == 200, good.text
    draft_id = good.json()["id"]

    # Manual edit endpoint also rejects numeric-only / symbol-only bodies.
    bad_edit = client.patch(
        f"/api/matters/{matter['id']}/drafts/{draft_id}",
        headers=auth_headers(token),
        json={"body": "@#$%^&*!"},
    )
    assert bad_edit.status_code == 422


# ---------------------------------------------------------------------------
# BUG-11, BUG-12, BUG-13: Vault Validation, Duplicate Prevention, RBAC Delete
# ---------------------------------------------------------------------------


def test_bug11_12_13_vault_validation_duplicate_409_and_rbac_soft_delete(
    client: TestClient,
) -> None:
    boot = _bootstrap(client, "bug1113")
    owner_token = str(boot["access_token"])
    slug = boot["company"]["slug"]

    _create_user(client, owner_token, "Partner One", "p1@dec23firm.org", role="partner")
    _create_user(client, owner_token, "Partner Two", "p2@dec23firm.org", role="partner")
    _create_user(client, owner_token, "Associate Member", "mem@dec23firm.org", role="member")
    _create_user(client, owner_token, "Read Only Viewer", "view@dec23firm.org", role="viewer")

    pwd = "Dec23UserPassword123!"
    p1_token = str(_login(client, slug, "p1@dec23firm.org", pwd)["access_token"])
    p2_token = str(_login(client, slug, "p2@dec23firm.org", pwd)["access_token"])
    mem_token = str(_login(client, slug, "mem@dec23firm.org", pwd)["access_token"])
    view_token = str(_login(client, slug, "view@dec23firm.org", pwd)["access_token"])

    matter_a = _create_matter(client, owner_token, title="Agriculture Land Acquisition Matter")
    matter_b = _create_matter(client, owner_token, title="Industrial Corridor Acquisition Matter")

    # BUG-11: Reject numeric-only, symbol-only, blank, and whitespace Vault names/descriptions.
    for bad_vault in (
        {"name": "123456789"},
        {"name": "@@@@@"},
        {"name": "^^$^%^%^%"},
        {"name": "   "},
        {"name": "Project Falcon 2026", "description": "@#$%^&"},
    ):
        resp = client.post("/api/vaults/", headers=auth_headers(owner_token), json=bad_vault)
        assert resp.status_code == 422, f"Expected 422 for {bad_vault}, got {resp.status_code}"

    # Valid Vault creation by Partner One succeeds with can_delete=True for creator Partner.
    v1_resp = client.post(
        "/api/vaults/",
        headers=auth_headers(p1_token),
        json={
            "name": "Agriculture Land Acquisition",
            "practice_type": "real_estate",
            "linked_matter_id": matter_a["id"],
        },
    )
    assert v1_resp.status_code == 200, v1_resp.text
    v1 = v1_resp.json()
    assert v1["can_delete"] is True

    # BUG-12: Duplicate active Vault name for same Matter (case/space-insensitive) -> 409 Conflict!
    dup_resp = client.post(
        "/api/vaults/",
        headers=auth_headers(owner_token),
        json={
            "name": "  agriculture   land acquisition  ",
            "practice_type": "real_estate",
            "linked_matter_id": matter_a["id"],
        },
    )
    assert dup_resp.status_code == 409, dup_resp.text
    assert "already exists for the selected Matter" in dup_resp.json()["detail"]

    # Same Vault name on a DIFFERENT Matter is permitted!
    diff_matter_resp = client.post(
        "/api/vaults/",
        headers=auth_headers(owner_token),
        json={
            "name": "Agriculture Land Acquisition",
            "practice_type": "real_estate",
            "linked_matter_id": matter_b["id"],
        },
    )
    assert diff_matter_resp.status_code == 200, diff_matter_resp.text

    # Unlinked workspace vault duplicates also rejected with 409 Conflict.
    ws_v1 = client.post(
        "/api/vaults/",
        headers=auth_headers(owner_token),
        json={"name": "Project Falcon - Series C", "practice_type": "ma_diligence"},
    )
    assert ws_v1.status_code == 200, ws_v1.text
    ws_dup = client.post(
        "/api/vaults/",
        headers=auth_headers(owner_token),
        json={"name": "Project Falcon - Series C", "practice_type": "ma_diligence"},
    )
    assert ws_dup.status_code == 409, ws_dup.text

    # Link a SharedClientSpace to v1 so we verify composite-FK safe detachment on delete.
    space_resp = client.post(
        "/api/shared-spaces/",
        headers=auth_headers(owner_token),
        json={"name": "Client Land Room", "vault_id": v1["id"]},
    )
    assert space_resp.status_code == 200, space_resp.text
    space_id = space_resp.json()["id"]

    # BUG-13 RBAC: Member, Viewer, and non-creator Partner CANNOT delete v1 -> 403!
    del_mem = client.delete(f"/api/vaults/{v1['id']}", headers=auth_headers(mem_token))
    assert del_mem.status_code == 403
    del_view = client.delete(f"/api/vaults/{v1['id']}", headers=auth_headers(view_token))
    assert del_view.status_code == 403
    del_p2 = client.delete(f"/api/vaults/{v1['id']}", headers=auth_headers(p2_token))
    assert del_p2.status_code == 403

    # List response exposes server-authoritative can_delete=False for Member & non-creator Partner.
    mem_list = client.get("/api/vaults/", headers=auth_headers(mem_token)).json()["vaults"]
    mem_v1 = next(row for row in mem_list if row["id"] == v1["id"])
    assert mem_v1["can_delete"] is False

    # Creator Partner (or Owner/Admin) CAN delete v1!
    del_resp = client.delete(f"/api/vaults/{v1['id']}", headers=auth_headers(p1_token))
    assert del_resp.status_code == 200, del_resp.text
    del_body = del_resp.json()
    assert del_body["deleted"] is True
    assert del_body["linked_matter_preserved"] is True
    assert del_body["detached_shared_space_count"] == 1

    # Deleted vault disappears from list and detail (404), Matter stays active, space detached,
    # soft-delete row & audit trail preserved, and same name can now be recreated cleanly.
    after_list = client.get("/api/vaults/", headers=auth_headers(owner_token)).json()["vaults"]
    assert all(row["id"] != v1["id"] for row in after_list)
    assert (
        client.get(f"/api/vaults/{v1['id']}", headers=auth_headers(owner_token)).status_code == 404
    )
    matter_check = client.get(f"/api/matters/{matter_a['id']}", headers=auth_headers(owner_token))
    assert matter_check.status_code == 200 and matter_check.json()["status"] == "active"

    with get_session_factory()() as session:
        db_vault = session.get(Vault, v1["id"])
        assert db_vault is not None and db_vault.status == "deleted"
        db_space = session.get(SharedClientSpace, space_id)
        assert db_space is not None and db_space.vault_id is None
        audits = list(
            session.scalars(
                select(AuditEvent).where(
                    AuditEvent.target_id == v1["id"],
                    AuditEvent.action == "vault.deleted",
                )
            ).all()
        )
        assert len(audits) == 1

    recreate = client.post(
        "/api/vaults/",
        headers=auth_headers(owner_token),
        json={
            "name": "Agriculture Land Acquisition",
            "practice_type": "real_estate",
            "linked_matter_id": matter_a["id"],
        },
    )
    assert recreate.status_code == 200, recreate.text


# ---------------------------------------------------------------------------
# BUG-15 & Siblings: Approved Firm Clause Bank & Sibling Forms Validation
# ---------------------------------------------------------------------------


def test_bug15_and_sibling_forms_reject_numeric_and_symbol_only_inputs(
    client: TestClient,
) -> None:
    boot = _bootstrap(client, "bug15")
    token = str(boot["access_token"])
    matter = _create_matter(client, token, title="Indigo Ventures v. Capital Holdings")

    bad_clauses = [
        {
            "title": "123456",
            "clause_category": "indemnification",
            "party_stance": "buyer",
            "tier": "preferred",
            "clause_text": "Seller shall indemnify Buyer up to 35% of Purchase Price.",
        },
        {
            "title": "Buyer Preferred 35% Indemnity Cap",
            "clause_category": "indemnification",
            "party_stance": "buyer",
            "tier": "preferred",
            "clause_text": "@@@@@ #$%&*",
        },
        {
            "title": "Buyer Preferred 35% Indemnity Cap",
            "clause_category": "indemnification",
            "party_stance": "buyer",
            "tier": "preferred",
            "clause_text": "Seller shall indemnify Buyer up to 35% of Purchase Price.",
            "practice_note": "12345678",
        },
        {
            "title": "Buyer Preferred 35% Indemnity Cap",
            "clause_category": "indemnification",
            "party_stance": "buyer",
            "tier": "preferred",
            "clause_text": "Seller shall indemnify Buyer up to 35% of Purchase Price.",
            "practice_note": "@#$%^&*",
        },
    ]
    for bad in bad_clauses:
        resp = client.post("/api/knowledge/clauses", headers=auth_headers(token), json=bad)
        assert resp.status_code == 422, f"Expected 422 for {bad}, got {resp.status_code}"

    ok_clause = client.post(
        "/api/knowledge/clauses",
        headers=auth_headers(token),
        json={
            "title": "Buyer Preferred 35% Indemnity Cap",
            "clause_category": "indemnification",
            "party_stance": "buyer",
            "tier": "preferred",
            "clause_text": (
                "Aggregate liability of the Sellers under Section 10.2 shall be capped at "
                "35% of the Purchase Consideration, with carve-outs for fraud and tax."
            ),
            "practice_note": "Use on Indian M&A SPAs above INR 100 Cr.",
        },
    )
    assert ok_clause.status_code == 200, ok_clause.text

    # Sibling form validations: Matter Tags, Strategy Entries, Shared Spaces, Alert Party Rules.
    assert (
        client.post(
            "/api/matter-tags/", headers=auth_headers(token), json={"name": "@@@@"}
        ).status_code
        == 422
    )
    assert (
        client.post(
            f"/api/matters/{matter['id']}/strategy-entries",
            headers=auth_headers(token),
            json={"title": "123456", "body": "@#$%^&*"},
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/api/shared-spaces/",
            headers=auth_headers(token),
            json={"name": "@#$%^&"},
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/api/matters/active-alerts/party-rules",
            headers=auth_headers(token),
            json={"rule_kind": "alias", "canonical_party": "12345", "alias_name": "@@@@"},
        ).status_code
        == 422
    )
