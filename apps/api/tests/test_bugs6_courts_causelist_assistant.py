"""Targeted regression tests for Wave 1 Lane 1C (BUG-001..004, BUG-070..071, BUG-074..075, BUG-077).

Covers:
- BUG-001: Cause List structured forum filters (forum_category, forum_state,
  forum_catalog_entry_id, court_id) and status=disposed without include_disposed.
- BUG-002: Cause List merged court_item row override in preview & PDF.
- BUG-003 & BUG-004: Cause List PDF header cleanup (no Generated/Filters lines)
  and DD-MM-YYYY date formatting in PDF header and rows.
- BUG-070: Workspace Assistant session search (?q=) by title and linked visible
  matter name/code/client.
- BUG-071: Rendition translation PDF omits internal AI model names and formats
  dates as DD-MM-YYYY.
- BUG-074 & BUG-075: Court profile eliminates duplicate authority query, matches
  canonical/alias court names (e.g., Jammu & Kashmir / High Court of Delhi), and
  enforces visible_matters_filter on portfolio_matter_count.
- BUG-077: Case Tracking 18:00-20:00 Asia/Kolkata daily window & apply_snapshot
  date retention on active non-disposed bookmarked cases.
"""

from __future__ import annotations

import io
from datetime import UTC, date, datetime, timedelta
from zoneinfo import ZoneInfo

import pypdfium2 as pdfium
from fastapi.testclient import TestClient
from sqlalchemy import event, select

from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    AuthorityDocument,
    CauseListExport,
    Company,
    CompanyMembership,
    Court,
    EthicalWall,
    Judge,
    Matter,
    TenantAIPolicy,
    TrackedCase,
    TrackedCaseBookmark,
    User,
)
from caseops_api.db.session import get_engine, get_session_factory
from caseops_api.services.case_tracking import (
    _resolved_next_hearing_snapshot,
    _tracked_case_identity_key,
    apply_snapshot,
    case_tracking_window_state,
    poll_tracked_cases,
)
from caseops_api.services.case_tracking_providers import ProviderCaseSnapshot
from caseops_api.services.rendition_pdf import render_translation_pdf
from caseops_api.services.session_context import SessionContext
from caseops_api.services.tenant_time import company_today
from tests.test_auth_company import auth_headers


def _bootstrap(client: TestClient, slug: str) -> dict:
    response = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": f"Lane1C {slug}",
            "company_slug": f"lane1c-{slug}",
            "company_type": "law_firm",
            "owner_full_name": f"Owner {slug.title()}",
            "owner_email": f"owner-{slug}@lane1c.example",
            "owner_password": "Lane1cOwner123!",
        },
    )
    assert response.status_code == 200, response.text
    return response.json()


def _create_member(client: TestClient, token: str, full_name: str, email: str) -> tuple[str, str]:
    response = client.post(
        "/api/companies/current/users",
        headers=auth_headers(token),
        json={
            "full_name": full_name,
            "email": email,
            "password": "Lane1cMember123!",
            "role": "member",
        },
    )
    assert response.status_code == 200, response.text
    membership_id = str(response.json()["membership_id"])
    login = client.post(
        "/api/auth/login",
        json={"email": email, "password": "Lane1cMember123!"},
    )
    assert login.status_code == 200, login.text
    return membership_id, str(login.json()["access_token"])


def _pdf_text(body: bytes) -> str:
    doc = pdfium.PdfDocument(io.BytesIO(body))
    try:
        return "\n".join(doc[i].get_textpage().get_text_range() for i in range(len(doc)))
    finally:
        doc.close()


def _create_matter(client: TestClient, token: str, code: str, **fields: object) -> dict:
    payload: dict[str, object] = {
        "title": f"Case {code}",
        "matter_code": code,
        "client_name": f"Client {code}",
        "practice_area": "Litigation",
        "forum_level": "high_court",
        "court_name": "Delhi High Court",
        "status": "active",
    }
    payload.update(fields)
    resp = client.post("/api/matters/", headers=auth_headers(token), json=payload)
    assert resp.status_code == 200, resp.text
    return resp.json()


def _add_hearing(
    client: TestClient,
    token: str,
    matter_id: str,
    hearing_on: str,
    forum_name: str,
) -> dict:
    resp = client.post(
        f"/api/matters/{matter_id}/hearings",
        headers=auth_headers(token),
        json={
            "hearing_on": hearing_on,
            "forum_name": forum_name,
            "purpose": "Arguments",
            "status": "scheduled",
        },
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


# ---------------------------------------------------------------------------
# BUG-001, BUG-002, BUG-003, BUG-004: Cause List
# ---------------------------------------------------------------------------


def test_bug001_cause_list_forum_filters_and_disposed_status(client: TestClient) -> None:
    boot = _bootstrap(client, "bug001")
    token = str(boot["access_token"])
    day = "2026-12-08"

    catalog = client.get("/api/courts/forum-catalog", headers=auth_headers(token))
    assert catalog.status_code == 200, catalog.text
    entries = catalog.json()["entries"]
    delhi_entry = next(e for e in entries if e["id"] == "hc:delhi")
    bombay_entry = next(e for e in entries if e["id"] == "hc:bombay")

    delhi_matter = _create_matter(
        client,
        token,
        "CL-DEL-1",
        court_name=delhi_entry["name"],
        court_id=delhi_entry["court_id"],
        forum_catalog_entry_id=delhi_entry["id"],
        forum_state=delhi_entry["state"],
        status="active",
    )
    bombay_matter = _create_matter(
        client,
        token,
        "CL-BOM-1",
        court_name=bombay_entry["name"],
        court_id=bombay_entry["court_id"],
        forum_catalog_entry_id=bombay_entry["id"],
        forum_state=bombay_entry["state"],
        status="active",
    )
    disposed_matter = _create_matter(
        client,
        token,
        "CL-DISP-1",
        court_name=delhi_entry["name"],
        court_id=delhi_entry["court_id"],
        forum_catalog_entry_id=delhi_entry["id"],
        forum_state=delhi_entry["state"],
        status="active",
    )
    _add_hearing(client, token, delhi_matter["id"], day, delhi_entry["name"])
    _add_hearing(client, token, bombay_matter["id"], day, bombay_entry["name"])
    _add_hearing(client, token, disposed_matter["id"], day, delhi_entry["name"])

    # Mark disposed_matter as disposed directly in DB so hearing stays on that date.
    with get_session_factory()() as session:
        row = session.get(Matter, disposed_matter["id"])
        assert row is not None
        row.status = "disposed"
        row.is_active = False
        session.commit()

    # Exact forum_catalog_entry_id filter returns only Delhi active matter.
    resp = client.post(
        "/api/cause-lists/preview",
        headers=auth_headers(token),
        json={
            "date": day,
            "forum_category": "high_court",
            "forum_state": delhi_entry["state"],
            "forum_catalog_entry_id": delhi_entry["id"],
            "court_id": delhi_entry["court_id"],
        },
    )
    assert resp.status_code == 200, resp.text
    assert [row["file_number"] for row in resp.json()["rows"]] == ["CL-DEL-1"]

    # State-only filter (Maharashtra) returns Bombay matter only.
    state_resp = client.post(
        "/api/cause-lists/preview",
        headers=auth_headers(token),
        json={
            "date": day,
            "forum_category": "high_court",
            "forum_state": bombay_entry["state"],
        },
    )
    assert state_resp.status_code == 200, state_resp.text
    assert [row["file_number"] for row in state_resp.json()["rows"]] == ["CL-BOM-1"]

    # BUG-001 latent fix: status="disposed" returns disposed matters even when
    # include_disposed is False (default).
    disposed_resp = client.post(
        "/api/cause-lists/preview",
        headers=auth_headers(token),
        json={"date": day, "matter_status": "disposed", "include_disposed": False},
    )
    assert disposed_resp.status_code == 200, disposed_resp.text
    assert [row["file_number"] for row in disposed_resp.json()["rows"]] == ["CL-DISP-1"]


def test_bug002_bug003_bug004_court_item_override_and_clean_ddmmyyyy_pdf(
    client: TestClient,
) -> None:
    boot = _bootstrap(client, "bug00234")
    token = str(boot["access_token"])
    day = "2026-12-08"

    matter = _create_matter(client, token, "CL-PDF-1", court_forum_number="04")
    hearing = _add_hearing(client, token, matter["id"], day, "Delhi High Court")

    override = {
        "source": "hearings",
        "source_ref": hearing["id"],
        "court_item": "Court 07 / Item 19",
        "lawyers_appearing": "Adv. Meera Sharma",
    }
    preview = client.post(
        "/api/cause-lists/preview",
        headers=auth_headers(token),
        json={"date_from": day, "date_to": "2026-12-10", "overrides": [override]},
    )
    assert preview.status_code == 200, preview.text
    rows = preview.json()["rows"]
    assert len(rows) == 1
    assert rows[0]["court_item"] == "Court 07 / Item 19"
    assert rows[0]["lawyers_appearing"] == "Adv. Meera Sharma"
    assert rows[0]["overridden_fields"] == ["court_item", "lawyers_appearing"]
    assert not any(
        w in rows[0]["missing_field_warnings"]
        for w in ("court number not available", "item number not available")
    )

    # Matter record must stay unchanged.
    matter_after = client.get(f"/api/matters/{matter['id']}", headers=auth_headers(token))
    assert matter_after.json()["court_forum_number"] == "04"

    # BUG-003 & BUG-004: PDF removes Generated timestamp and Filters line, and uses DD-MM-YYYY.
    pdf = client.post(
        "/api/cause-lists/download",
        headers=auth_headers(token),
        json={"date_from": day, "date_to": "2026-12-10", "overrides": [override]},
    )
    assert pdf.status_code == 200, pdf.text
    text = _pdf_text(pdf.content)
    flat_text = " ".join(text.split())
    assert "Dates: 08-12-2026 to 10-12-2026" in flat_text
    assert "08-12-2026" in flat_text
    assert "2026-12-08" not in flat_text
    assert "Generated:" not in flat_text
    assert "Filters:" not in flat_text
    assert "Court 07" in flat_text
    assert "Item 19" in flat_text
    assert "Adv. Meera Sharma" in flat_text

    # DB export still retains structured filters_json.
    with get_session_factory()() as session:
        export = session.scalar(
            select(CauseListExport).order_by(CauseListExport.generated_at.desc())
        )
        assert export is not None
        assert export.filters_json["date_from"] == day


# ---------------------------------------------------------------------------
# BUG-070: Ask This Workspace — Search Recent Conversations
# ---------------------------------------------------------------------------


def test_bug070_assistant_sessions_search_by_title_and_visible_matter(
    client: TestClient,
) -> None:
    boot = _bootstrap(client, "bug070")
    owner_token = str(boot["access_token"])
    company_id = str(boot["company"]["id"])
    member_id, member_token = _create_member(
        client, owner_token, "Member Seven", "member70@lane1c.example"
    )

    with get_session_factory()() as session:
        policy = session.scalar(
            select(TenantAIPolicy).where(TenantAIPolicy.company_id == company_id)
        )
        if policy is None:
            policy = TenantAIPolicy(
                company_id=company_id,
                workspace_assistant_enabled=True,
                predictive_bench_strategy_enabled=False,
            )
            session.add(policy)
        else:
            policy.workspace_assistant_enabled = True
        session.commit()

    matter_visible = _create_matter(
        client,
        owner_token,
        "MTR-ALPHA-70",
        title="Trident Arbitration Dispute",
        client_name="Zenith Healthcare",
    )
    matter_walled = _create_matter(
        client,
        owner_token,
        "MTR-SECRET-70",
        title="Confidential Merger Litigation",
        client_name="Hidden Corp",
    )

    # Member creates two sessions: one linked to visible matter, one to walled matter.
    s1 = client.post(
        "/api/workspace-assistant/sessions",
        headers=auth_headers(member_token),
        json={
            "title": "Morning briefing thread",
            "scopes": [{"scope_type": "matter", "scope_id": matter_visible["id"]}],
        },
    )
    assert s1.status_code == 201, s1.text
    s2 = client.post(
        "/api/workspace-assistant/sessions",
        headers=auth_headers(member_token),
        json={
            "title": "General review notes",
            "scopes": [{"scope_type": "matter", "scope_id": matter_walled["id"]}],
        },
    )
    assert s2.status_code == 201, s2.text

    # Wall member off from matter_walled after session creation.
    with get_session_factory()() as session:
        session.add(
            EthicalWall(
                company_id=company_id,
                matter_id=matter_walled["id"],
                excluded_membership_id=member_id,
                reason="Conflict wall",
            )
        )
        session.commit()

    # Search by conversation title.
    by_title = client.get(
        "/api/workspace-assistant/sessions?status=active&q=briefing",
        headers=auth_headers(member_token),
    )
    assert by_title.status_code == 200, by_title.text
    assert [item["id"] for item in by_title.json()["items"]] == [s1.json()["id"]]
    assert by_title.json()["total"] == 1

    # Search by linked visible matter title & code (not present in session title!).
    for term in ("Trident Arbitration", "MTR-ALPHA-70", "Zenith Healthcare"):
        by_matter = client.get(
            f"/api/workspace-assistant/sessions?status=active&q={term}",
            headers=auth_headers(member_token),
        )
        assert by_matter.status_code == 200, by_matter.text
        assert [item["id"] for item in by_matter.json()["items"]] == [s1.json()["id"]]

    # Walled-off matter's title must NOT match via search.
    walled_search = client.get(
        "/api/workspace-assistant/sessions?status=active&q=Confidential Merger",
        headers=auth_headers(member_token),
    )
    assert walled_search.status_code == 200, walled_search.text
    assert walled_search.json()["items"] == []
    assert walled_search.json()["total"] == 0


# ---------------------------------------------------------------------------
# BUG-071: Rendition PDF removes internal AI model names & formats DD-MM-YYYY
# ---------------------------------------------------------------------------


def test_bug071_rendition_pdf_omits_model_name_and_uses_ddmmyyyy() -> None:
    body = render_translation_pdf(
        title="Petition Order",
        source_language="Hindi",
        target_language="English",
        model="gpt-5.1-preview",
        version=2,
        generated_at=datetime(2026, 12, 8, 10, 30, tzinfo=UTC),
        pages=[
            {
                "page": 1,
                "source": "native",
                "paragraphs": [
                    {"kind": "paragraph", "translated": "Notice issued to respondent."}
                ],
            }
        ],
    )
    text = _pdf_text(body)
    assert "Machine translation (Hindi to English)." in text
    assert "08-12-2026" in text
    assert "gpt-5.1" not in text.lower()
    assert "by gpt" not in text.lower()


# ---------------------------------------------------------------------------
# BUG-074 & BUG-075: Courts performance, alias matching, visibility fence
# ---------------------------------------------------------------------------


def test_bug074_bug075_court_profile_aliases_visibility_and_single_authority_scan(
    client: TestClient,
) -> None:
    boot = _bootstrap(client, "bug07475")
    owner_token = str(boot["access_token"])
    company_id = str(boot["company"]["id"])
    member_id, member_token = _create_member(
        client, owner_token, "Member Court", "member75@lane1c.example"
    )

    with get_session_factory()() as session:
        jk_court = session.get(Court, "jammu-kashmir-hc")
        if jk_court is None:
            jk_court = Court(
                id="jammu-kashmir-hc",
                name="Jammu & Kashmir and Ladakh High Court",
                short_name="J&K HC",
                forum_level="high_court",
                jurisdiction="Jammu & Kashmir",
                seat_city="Srinagar",
                hc_catalog_key="jammu-kashmir",
                is_active=True,
            )
            session.add(jk_court)
            session.flush()

        session.add(
            Judge(
                court_id=jk_court.id,
                full_name="Justice Test JK",
                honorific="Hon'ble",
                current_position="Judge",
                is_active=True,
            )
        )
        # Seed authorities under corpus alias names rather than exact Court.name.
        for idx, court_label in enumerate(
            (
                "Jammu & Kashmir High Court",
                "High Court of Jammu and Kashmir",
                "Jammu & Kashmir and Ladakh High Court",
            ),
            start=1,
        ):
            session.add(
                AuthorityDocument(
                    source="ecourts-hc",
                    adapter_name="test-bug075",
                    court_name=court_label,
                    forum_level="high_court",
                    document_type="judgment",
                    title=f"JK Alias Decision {idx}",
                    case_reference=f"WP(C) {idx}/2026",
                    decision_date=date(2026, 5, idx),
                    canonical_key=f"bug075-jk-{idx}",
                    summary=f"Descriptive summary for JK alias decision {idx}.",
                    extracted_char_count=500,
                )
            )
        session.commit()

    # Create two matters using alias court name; wall one off from member.
    visible_m = _create_matter(
        client,
        owner_token,
        "JK-M-1",
        court_name="Jammu & Kashmir High Court",
    )
    walled_m = _create_matter(
        client,
        owner_token,
        "JK-M-2",
        court_name="High Court of Jammu & Kashmir and Ladakh",
    )
    with get_session_factory()() as session:
        session.add(
            EthicalWall(
                company_id=company_id,
                matter_id=walled_m["id"],
                excluded_membership_id=member_id,
                reason="Wall test",
            )
        )
        session.commit()

    # Count SQL SELECTs touching authority_documents to verify BUG-074 eliminated
    # the duplicate recent_authorities query (only count + bounded working set = 2).
    authority_selects: list[str] = []

    def _before_cursor_execute(_conn, _cursor, statement, _params, _context, _execmany):
        lower = statement.lower()
        if "from authority_documents" in lower:
            authority_selects.append(statement)

    engine = get_engine()
    event.listen(engine, "before_cursor_execute", _before_cursor_execute)
    try:
        owner_resp = client.get(
            "/api/courts/jammu-kashmir-hc",
            headers=auth_headers(owner_token),
        )
    finally:
        event.remove(engine, "before_cursor_execute", _before_cursor_execute)

    assert owner_resp.status_code == 200, owner_resp.text
    owner_body = owner_resp.json()
    assert owner_body["authority_document_count"] == 3
    assert len(owner_body["recent_authorities"]) == 3
    assert owner_body["analytics"]["sample_size"] == 3
    assert owner_body["portfolio_matter_count"] == 2
    assert len(authority_selects) == 2, (
        f"Expected 2 authority queries, got {len(authority_selects)}"
    )

    # Member sees only the 1 non-walled matter (BUG-075 visibility fence).
    member_resp = client.get(
        "/api/courts/jammu-kashmir-hc",
        headers=auth_headers(member_token),
    )
    assert member_resp.status_code == 200, member_resp.text
    assert member_resp.json()["portfolio_matter_count"] == 1
    assert visible_m["id"] != walled_m["id"]


# ---------------------------------------------------------------------------
# BUG-077: Case Tracking daily window & next_hearing_on preservation
# ---------------------------------------------------------------------------


def test_bug077_scheduler_window_18_to_20_ist_and_date_preservation(
    client: TestClient,
    monkeypatch,
) -> None:
    ist = ZoneInfo("Asia/Kolkata")
    inside = case_tracking_window_state(datetime(2026, 12, 8, 18, 30, tzinfo=ist))
    assert inside.timezone == "Asia/Kolkata"
    assert inside.window_start == "18:00"
    assert inside.window_end == "20:00"
    assert inside.inside_window is True

    before = case_tracking_window_state(datetime(2026, 12, 8, 17, 59, tzinfo=ist))
    assert before.inside_window is False

    at_end = case_tracking_window_state(datetime(2026, 12, 8, 20, 0, tzinfo=ist))
    assert at_end.inside_window is False

    boot = _bootstrap(client, "bug077")
    company_id = str(boot["company"]["id"])
    membership_id = str(boot["membership"]["id"])
    user_id = str(boot["user"]["id"])

    # Outside window with enforce_window=True blocks scheduled polling cleanly.
    monkeypatch.setenv("CASEOPS_CASE_TRACKING_ENABLED", "true")
    get_settings.cache_clear()
    try:
        with get_session_factory()() as session:
            blocked_runs = poll_tracked_cases(
                session,
                enforce_window=True,
                now=datetime(2026, 12, 8, 15, 0, tzinfo=ist),
            )
            assert blocked_runs
            assert all(run.status == "blocked" for run in blocked_runs)
    finally:
        get_settings.cache_clear()

    # apply_snapshot date preservation tests.
    with get_session_factory()() as session:
        company = session.get(Company, company_id)
        membership = session.get(CompanyMembership, membership_id)
        user = session.get(User, user_id)
        assert company and membership and user
        ctx = SessionContext(user=user, company=company, membership=membership)
        today = company_today(company)
        existing_future = today + timedelta(days=10)

        tracked = TrackedCase(
            company_id=company_id,
            provider="ecourtsindia",
            identity_key=_tracked_case_identity_key(
                cnr_number="DLHC010077772026",
                case_number="WP(C) 7777/2026",
                court_code="DLHC",
                court_name="Delhi High Court",
            ),
            cnr_number="DLHC010077772026",
            normalized_cnr_number="DLHC010077772026",
            case_number="WP(C) 7777/2026",
            normalized_case_number="WPC77772026",
            court_code="DLHC",
            court_name="Delhi High Court",
            case_title="Active Case v State",
            current_status="Pending",
            next_hearing_on=existing_future,
            last_provider_checked_at=datetime.now(UTC) - timedelta(days=1),
        )
        session.add(tracked)
        session.flush()
        session.add(
            TrackedCaseBookmark(
                company_id=company_id,
                tracked_case_id=tracked.id,
                created_by_membership_id=membership_id,
                scope_key="company",
                active_scope_key="company",
                notification_enabled=True,
            )
        )
        session.commit()
        session.refresh(tracked)

        # 1. Active non-disposed case receiving confirmed_absent MUST retain existing future date.
        absent_active = _resolved_next_hearing_snapshot(
            ProviderCaseSnapshot(
                provider="ecourtsindia",
                cnr_number="DLHC010077772026",
                case_number="WP(C) 7777/2026",
                court_code="DLHC",
                court_name="Delhi High Court",
                case_title="Active Case v State",
                current_status="Pending",
                current_stage="Arguments",
                next_hearing_on=None,
                metadata={"next_hearing_evidence": {"state": "confirmed_absent"}},
            ),
            as_of=today,
        )
        updates = apply_snapshot(
            session,
            context=ctx,
            tracked_case=tracked,
            snapshot=absent_active,
        )
        assert tracked.next_hearing_on == existing_future
        assert not any(u.update_type == "hearing_update" for u in updates)

        # 2. New upcoming hearing date supersedes existing date and creates hearing_update.
        updated_future = today + timedelta(days=20)
        new_date_snap = _resolved_next_hearing_snapshot(
            ProviderCaseSnapshot(
                provider="ecourtsindia",
                cnr_number="DLHC010077772026",
                case_number="WP(C) 7777/2026",
                court_code="DLHC",
                court_name="Delhi High Court",
                case_title="Active Case v State",
                current_status="Pending",
                current_stage="Arguments",
                next_hearing_on=updated_future,
            ),
            as_of=today,
        )
        updates2 = apply_snapshot(
            session,
            context=ctx,
            tracked_case=tracked,
            snapshot=new_date_snap,
        )
        assert tracked.next_hearing_on == updated_future
        assert any(u.update_type == "hearing_update" for u in updates2)

        # 3. Disposed case with confirmed_absent DOES clear next_hearing_on.
        disposed_snap = _resolved_next_hearing_snapshot(
            ProviderCaseSnapshot(
                provider="ecourtsindia",
                cnr_number="DLHC010077772026",
                case_number="WP(C) 7777/2026",
                court_code="DLHC",
                court_name="Delhi High Court",
                case_title="Active Case v State",
                current_status="Disposed",
                current_stage="Disposed",
                next_hearing_on=None,
                metadata={"next_hearing_evidence": {"state": "confirmed_absent"}},
            ),
            as_of=today,
        )
        apply_snapshot(
            session,
            context=ctx,
            tracked_case=tracked,
            snapshot=disposed_snap,
        )
        assert tracked.next_hearing_on is None
