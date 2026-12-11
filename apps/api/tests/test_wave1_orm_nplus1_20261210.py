"""Wave 1 Track 1 regression & SQL query-count tests:
- today_view.build_matter_next_action per-matter SQL scoping + LIMIT 1
- 5 review queues (calendar, drive, gmail messages, gmail attachments, inbound email)
  batched SQL visibility + ethical-wall enforcement
- saas_billing _projected_ai_credit_balance & expire_due_ai_credits NOT EXISTS batching
- ip_deadline_workflow.deadline_workspace batched preloading
- legal_updates batched watchlist matching & alert dedup
- drafting._verify_version_citations & research_answers._statute_sections/_candidates batching
- matters list/dashboard/portfolio SQL EXISTS flags without order_text
- judge_mapping (service + route) load_only without document_text
- clients server-side q & limit search with ethical-wall isolation
- MatterWorkspaceResponse enrichment (responsible_lawyer_name, next_action)
- matter_imports batched commits with per-row savepoint failure isolation
"""

from __future__ import annotations

import json
from contextlib import contextmanager
from datetime import UTC, date, datetime, timedelta
from uuid import uuid4

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import event, func, select

from caseops_api.db.models import (
    AuditEvent,
    AuthorityDocument,
    AuthorityDocumentChunk,
    AuthorityDocumentType,
    BillingCreditLedger,
    BillingCreditLedgerEventType,
    CalendarEventCandidate,
    CalendarEventCandidateStatus,
    Company,
    CompanyMembership,
    Court,
    Draft,
    DraftStatus,
    DriveFileCandidate,
    DriveProvider,
    InboundEmailEvent,
    InboundEmailEventStatus,
    InvoiceStatus,
    IpDeadline,
    IpDocketRecord,
    IpResponsibilityAssignment,
    IpRuleSet,
    IpRuleVersion,
    Judge,
    JudgeMappingReview,
    LegalUpdateSourceRecord,
    LegalUpdateWatchlist,
    LegalWorkingCalendar,
    LegalWorkingCalendarVersion,
    MailboxAttachmentCandidate,
    MailboxAttachmentCandidateStatus,
    MailboxConnectionStatus,
    MailboxImportStatus,
    MailboxMessageImport,
    MailboxProvider,
    Matter,
    MatterCourtOrder,
    MatterDeadline,
    MatterDeadlineStatus,
    MatterHearing,
    MatterHearingStatus,
    MatterInvoice,
    MatterStatuteReference,
    MatterTask,
    MatterTaskStatus,
    ReviewCandidateStatus,
    Statute,
    StatuteSection,
    User,
    UserMailboxConnection,
)
from caseops_api.db.session import get_session_factory
from caseops_api.schemas.authorities import AuthoritySearchResult
from caseops_api.schemas.legal_updates import LegalUpdateRunRequest
from caseops_api.services import (
    calendar_event_candidates,
    drive_sync,
    gmail_sync,
    inbound_email,
    ip_deadline_workflow,
    judge_mapping,
    legal_updates,
    matter_imports,
    research_answers,
    saas_billing,
    today_view,
)
from caseops_api.services import clients as clients_service
from caseops_api.services import drafting as drafting_service
from caseops_api.services import matters as matters_service
from caseops_api.services.session_context import SessionContext
from tests.test_auth_company import auth_headers


def _bootstrap(client: TestClient, slug: str) -> dict:
    client.cookies.clear()
    response = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": f"Wave1 {slug}",
            "company_slug": slug,
            "company_type": "law_firm",
            "owner_full_name": f"Owner {slug}",
            "owner_email": f"owner@{slug}.example",
            "owner_password": "Wave1OwnerPass123!",
        },
    )
    assert response.status_code == 200, response.text
    client.cookies.clear()
    return response.json()


def _create_user_and_login(
    client: TestClient,
    *,
    owner_token: str,
    company_slug: str,
    email: str,
    full_name: str,
    role: str = "member",
) -> tuple[str, str]:
    created = client.post(
        "/api/companies/current/users",
        headers=auth_headers(owner_token),
        json={
            "full_name": full_name,
            "email": email,
            "role": role,
            "password": "Wave1UserPass123!",
        },
    )
    assert created.status_code == 200, created.text
    membership_id = str(created.json()["membership_id"])
    login = client.post(
        "/api/auth/login",
        json={
            "company_slug": company_slug,
            "email": email,
            "password": "Wave1UserPass123!",
        },
    )
    assert login.status_code == 200, login.text
    client.cookies.clear()
    return membership_id, str(login.json()["access_token"])


def _create_matter(
    client: TestClient,
    token: str,
    *,
    code: str,
    title: str,
    status: str = "active",
    assignee_membership_id: str | None = None,
    responsible_lawyer_membership_id: str | None = None,
    next_hearing_on: str | None = None,
) -> dict:
    payload: dict[str, object] = {
        "title": title,
        "matter_code": code,
        "practice_area": "Commercial",
        "forum_level": "high_court",
        "status": status,
    }
    if assignee_membership_id is not None:
        payload["assignee_membership_id"] = assignee_membership_id
    if responsible_lawyer_membership_id is not None:
        payload["responsible_lawyer_membership_id"] = responsible_lawyer_membership_id
    if next_hearing_on is not None:
        payload["next_hearing_on"] = next_hearing_on
    response = client.post(
        "/api/matters/",
        headers=auth_headers(token),
        json=payload,
    )
    assert response.status_code == 200, response.text
    return response.json()


def _wall_membership(
    client: TestClient,
    *,
    owner_token: str,
    matter_id: str,
    membership_id: str,
) -> None:
    response = client.post(
        f"/api/matters/{matter_id}/access/walls",
        headers=auth_headers(owner_token),
        json={"excluded_membership_id": membership_id, "reason": "Conflict wall."},
    )
    assert response.status_code == 200, response.text


def _session_context(session, *, membership_id: str) -> SessionContext:
    membership = session.get(CompanyMembership, membership_id)
    assert membership is not None
    company = session.get(Company, membership.company_id)
    user = session.get(User, membership.user_id)
    assert company is not None and user is not None
    return SessionContext(company=company, membership=membership, user=user)


@contextmanager
def _capture_sql(session):
    statements: list[str] = []
    engine = session.get_bind()

    def _before_cursor_execute(
        _conn, _cursor, statement, _parameters, _context, _executemany
    ) -> None:
        statements.append(str(statement))

    event.listen(engine, "before_cursor_execute", _before_cursor_execute)
    try:
        yield statements
    finally:
        event.remove(engine, "before_cursor_execute", _before_cursor_execute)


def _select_statements(statements: list[str]) -> list[str]:
    return [stmt for stmt in statements if stmt.lstrip().upper().startswith("SELECT")]


# ---------------------------------------------------------------------------
# 1. today_view.build_matter_next_action SQL scoping & O(1) queries
# ---------------------------------------------------------------------------


def test_build_matter_next_action_sql_scoped_and_constant_queries(
    client: TestClient,
) -> None:
    slug = "w1-next-action"
    boot = _bootstrap(client, slug)
    owner_token = str(boot["access_token"])
    company_id = str(boot["company"]["id"])
    owner_mid = str(boot["membership"]["id"])
    member_mid, _member_token = _create_user_and_login(
        client,
        owner_token=owner_token,
        company_slug=slug,
        email="member@w1-next-action.example",
        full_name="Associate One",
    )

    today = date(2026, 12, 10)
    target = _create_matter(client, owner_token, code="W1-NA-TARGET", title="Target Matter")
    target_id = str(target["id"])
    walled = _create_matter(client, owner_token, code="W1-NA-WALLED", title="Walled Matter")
    walled_id = str(walled["id"])
    _wall_membership(client, owner_token=owner_token, matter_id=walled_id, membership_id=member_mid)

    def _seed_items(session, matter_id: str, idx: int) -> None:
        session.add(
            MatterHearing(
                id=str(uuid4()),
                company_id=company_id,
                matter_id=matter_id,
                hearing_on=today + timedelta(days=2),
                forum_name="Delhi High Court",
                purpose=f"Arguments {idx}",
                status=MatterHearingStatus.SCHEDULED,
            )
        )
        session.add(
            MatterTask(
                id=str(uuid4()),
                company_id=company_id,
                matter_id=matter_id,
                title=f"Soon task {idx}",
                due_on=today + timedelta(days=1),
                status=MatterTaskStatus.TODO,
                priority="medium",
                owner_membership_id=None,
            )
        )
        session.add(
            MatterDeadline(
                id=str(uuid4()),
                matter_id=matter_id,
                source="custom",
                kind="filing",
                title=f"Statutory deadline {idx}",
                due_on=today + timedelta(days=3),
                status=MatterDeadlineStatus.OPEN,
            )
        )
        session.add(
            Draft(
                id=str(uuid4()),
                company_id=company_id,
                matter_id=matter_id,
                created_by_membership_id=owner_mid,
                title=f"Draft {idx}",
                draft_type="brief",
                status=DraftStatus.IN_REVIEW,
            )
        )

    with get_session_factory()() as session:
        _seed_items(session, target_id, 0)
        _seed_items(session, walled_id, 99)
        session.commit()

        owner_ctx = _session_context(session, membership_id=owner_mid)
        with _capture_sql(session) as sql_small:
            action_small = today_view.build_matter_next_action(
                session, context=owner_ctx, matter_id=target_id, today=today
            )

    assert action_small is not None
    assert action_small.kind == "task"
    assert action_small.severity == "soon"

    # Seed 12 unrelated matters with urgent items — must NOT alter query count or result.
    other_ids = [
        str(_create_matter(client, owner_token, code=f"W1-NA-OTHER-{i}", title=f"Other {i}")["id"])
        for i in range(12)
    ]
    with get_session_factory()() as session:
        for i, mid in enumerate(other_ids, start=1):
            _seed_items(session, mid, i)
            session.add(
                MatterInvoice(
                    id=str(uuid4()),
                    company_id=company_id,
                    matter_id=mid,
                    invoice_number=f"INV-OTHER-{i}",
                    client_name="Other Client",
                    status=InvoiceStatus.ISSUED,
                    currency="INR",
                    subtotal_amount_minor=10000,
                    tax_amount_minor=0,
                    total_amount_minor=10000,
                    balance_due_minor=10000,
                    issued_on=today - timedelta(days=30),
                    due_on=today - timedelta(days=10),
                )
            )
        session.commit()

        owner_ctx = _session_context(session, membership_id=owner_mid)
        member_ctx = _session_context(session, membership_id=member_mid)

        with _capture_sql(session) as sql_large:
            action_large = today_view.build_matter_next_action(
                session, context=owner_ctx, matter_id=target_id, today=today
            )

        # Walled matter must still yield None for the walled member.
        walled_action = today_view.build_matter_next_action(
            session, context=member_ctx, matter_id=walled_id, today=today
        )

    assert action_large == action_small
    assert walled_action is None
    selects_small = _select_statements(sql_small)
    selects_large = _select_statements(sql_large)
    assert len(selects_small) == len(selects_large) <= 5
    for stmt in selects_large:
        upper = stmt.upper()
        assert "LIMIT" in upper, f"Expected LIMIT in query: {stmt}"
        assert "MATTERS.ID =" in upper, f"Expected Matter.id SQL predicate: {stmt}"


# ---------------------------------------------------------------------------
# 2. Five Review Queues: O(1) SQL visibility + ethical-wall isolation
# ---------------------------------------------------------------------------


def test_five_review_queues_constant_queries_and_ethical_wall_isolation(
    client: TestClient,
) -> None:
    slug = "w1-review-queues"
    boot = _bootstrap(client, slug)
    owner_token = str(boot["access_token"])
    company_id = str(boot["company"]["id"])
    owner_mid = str(boot["membership"]["id"])
    member_mid, _member_token = _create_user_and_login(
        client,
        owner_token=owner_token,
        company_slug=slug,
        email="member@w1-review-queues.example",
        full_name="Queue Reviewer",
    )

    visible_matters = [
        _create_matter(client, owner_token, code=f"W1-Q-VIS-{i}", title=f"Visible Queue {i}")
        for i in range(8)
    ]
    walled_matter = _create_matter(
        client, owner_token, code="W1-Q-WALL-SECRET", title="Secret Walled Case"
    )
    walled_id = str(walled_matter["id"])
    _wall_membership(client, owner_token=owner_token, matter_id=walled_id, membership_id=member_mid)

    now = datetime.now(UTC)
    with get_session_factory()() as session:
        owner_conn = UserMailboxConnection(
            company_id=company_id,
            membership_id=owner_mid,
            provider=MailboxProvider.GMAIL,
            provider_account_id="owner-gmail",
            display_email="owner@w1-review-queues.example",
            status=MailboxConnectionStatus.CONNECTED,
            encrypted_token_ref="enc-owner",
        )
        member_conn = UserMailboxConnection(
            company_id=company_id,
            membership_id=member_mid,
            provider=MailboxProvider.GMAIL,
            provider_account_id="member-gmail",
            display_email="member@w1-review-queues.example",
            status=MailboxConnectionStatus.CONNECTED,
            encrypted_token_ref="enc-member",
        )
        session.add_all([owner_conn, member_conn])
        session.flush()

        # Unlinked items
        session.add(
            CalendarEventCandidate(
                company_id=company_id,
                provider="google_calendar",
                provider_event_id="cal-unlinked",
                title="Unlinked Hearing",
                starts_at=now + timedelta(days=2),
                status=CalendarEventCandidateStatus.NEW,
            )
        )
        session.add(
            DriveFileCandidate(
                company_id=company_id,
                provider=DriveProvider.GOOGLE_DRIVE,
                provider_file_id="drive-unlinked",
                provider_version="v1",
                name="unlinked.pdf",
                status=ReviewCandidateStatus.NEW,
            )
        )
        session.add(
            InboundEmailEvent(
                company_id=company_id,
                provider="mock",
                provider_message_id="inb-unlinked",
                subject="Unlinked Inbound",
                received_at=now,
                status=InboundEmailEventStatus.NEW,
            )
        )
        # Personal unlinked mailbox imports: member should see only member_conn, not owner_conn
        session.add(
            MailboxMessageImport(
                company_id=company_id,
                mailbox_connection_id=owner_conn.id,
                matter_id=None,
                provider_message_id="msg-owner-personal",
                subject="Owner Private Email",
                status=MailboxImportStatus.NEW,
            )
        )
        session.add(
            MailboxMessageImport(
                company_id=company_id,
                mailbox_connection_id=member_conn.id,
                matter_id=None,
                provider_message_id="msg-member-personal",
                subject="Member Personal Email",
                status=MailboxImportStatus.NEW,
            )
        )

        # Linked visible + walled items across all 5 queues
        all_targets = [*(str(m["id"]) for m in visible_matters), walled_id]
        for idx, mid in enumerate(all_targets):
            session.add(
                CalendarEventCandidate(
                    company_id=company_id,
                    provider="google_calendar",
                    provider_event_id=f"cal-{idx}",
                    title=f"Event {idx}",
                    starts_at=now + timedelta(days=3),
                    suggested_matter_id=mid,
                    status=CalendarEventCandidateStatus.NEW,
                )
            )
            session.add(
                DriveFileCandidate(
                    company_id=company_id,
                    provider=DriveProvider.GOOGLE_DRIVE,
                    provider_file_id=f"drive-{idx}",
                    provider_version="v1",
                    name=f"file-{idx}.pdf",
                    suggested_matter_id=mid,
                    status=ReviewCandidateStatus.NEW,
                )
            )
            msg = MailboxMessageImport(
                company_id=company_id,
                mailbox_connection_id=owner_conn.id,
                matter_id=mid,
                provider_message_id=f"msg-{idx}",
                subject=f"Subject {idx}",
                attachment_count=1,
                status=MailboxImportStatus.NEW,
            )
            session.add(msg)
            session.flush()
            session.add(
                MailboxAttachmentCandidate(
                    company_id=company_id,
                    message_import_id=msg.id,
                    matter_id=mid,
                    provider_attachment_ref_hash=f"att-hash-{idx}",
                    filename=f"order-{idx}.pdf",
                    status=MailboxAttachmentCandidateStatus.NEEDS_REVIEW,
                )
            )
            session.add(
                InboundEmailEvent(
                    company_id=company_id,
                    matched_matter_id=mid,
                    provider="mock",
                    provider_message_id=f"inb-{idx}",
                    subject=f"Inbound {idx}",
                    received_at=now,
                    status=InboundEmailEventStatus.NEW,
                )
            )

        # Candidate relinked to visible matter while suggested_matter_id points to walled matter:
        # must NOT expose walled matter id to walled member.
        session.add(
            CalendarEventCandidate(
                company_id=company_id,
                provider="google_calendar",
                provider_event_id="cal-cross-suggested-walled",
                title="Cross Walled Suggested",
                starts_at=now + timedelta(days=4),
                linked_matter_id=str(visible_matters[0]["id"]),
                suggested_matter_id=walled_id,
                status=CalendarEventCandidateStatus.ACCEPTED,
            )
        )
        session.commit()

        member_ctx = _session_context(session, membership_id=member_mid)

        with _capture_sql(session) as cal_sql:
            cal_res = calendar_event_candidates.list_calendar_event_candidates(
                session, context=member_ctx, limit=50
            )
        with _capture_sql(session) as drv_sql:
            drv_res = drive_sync.list_drive_candidates(session, context=member_ctx, limit=50)
        with _capture_sql(session) as msg_sql:
            msg_res = gmail_sync.list_message_imports(session, context=member_ctx, limit=50)
        with _capture_sql(session) as att_sql:
            att_res = gmail_sync.list_attachment_candidates(session, context=member_ctx, limit=50)
        with _capture_sql(session) as inb_sql:
            inb_res = inbound_email.list_inbound_email_events(
                session, context=member_ctx, limit=50
            )

        # Listing review queues must NEVER write access_denied audit rows.
        denials = session.scalar(
            select(func.count())
            .select_from(AuditEvent)
            .where(AuditEvent.company_id == company_id, AuditEvent.action == "access_denied")
        )
        assert denials == 0

    # Every single review queue must execute in exactly 1 SELECT query!
    assert len(_select_statements(cal_sql)) == 1
    assert len(_select_statements(drv_sql)) == 1
    assert len(_select_statements(msg_sql)) == 1
    assert len(_select_statements(att_sql)) == 1
    assert len(_select_statements(inb_sql)) == 1

    # Verify exact row counts and zero ethical-wall leakage.
    assert len(cal_res.candidates) == 9  # 8 visible + 1 unlinked; walled & cross-walled excluded
    assert walled_id not in cal_res.model_dump_json()

    assert len(drv_res.candidates) == 9  # 8 visible + 1 unlinked
    assert walled_id not in drv_res.model_dump_json()

    # 8 visible matter imports + 1 member personal unlinked (owner personal & walled excluded)
    assert len(msg_res.imports) == 9
    assert walled_id not in msg_res.model_dump_json()
    assert "Owner Private Email" not in msg_res.model_dump_json()
    assert "Member Personal Email" in msg_res.model_dump_json()

    assert len(att_res.candidates) == 8  # 8 visible only
    assert walled_id not in att_res.model_dump_json()

    assert len(inb_res.events) == 9  # 8 visible + 1 unlinked
    assert walled_id not in inb_res.model_dump_json()


# ---------------------------------------------------------------------------
# 3. saas_billing: _projected_ai_credit_balance & expire_due_ai_credits O(1)
# ---------------------------------------------------------------------------


def test_saas_billing_credit_projection_and_expiry_constant_queries(
    client: TestClient,
) -> None:
    slug = "w1-saas-credits"
    boot = _bootstrap(client, slug)
    company_id = str(boot["company"]["id"])
    now = datetime.now(UTC)

    with get_session_factory()() as session:
        company = session.get(Company, company_id)
        assert company is not None
        sub = saas_billing.ensure_grandfathered_subscription(session, company)
        # Clear any initial grant so balances are deterministic.
        existing_rows = list(
            session.scalars(
                select(BillingCreditLedger).where(BillingCreditLedger.company_id == company_id)
            )
        )
        for existing_row in existing_rows:
            session.delete(existing_row)
        session.flush()
        base_time = now - timedelta(days=40)
        balance = 0

        # 20 already-expired grants with matching EXPIRY ledger rows
        for idx in range(20):
            grant_id = str(uuid4())
            balance += 10
            session.add(
                BillingCreditLedger(
                    id=grant_id,
                    company_id=company_id,
                    subscription_id=sub.id,
                    credit_bucket="included",
                    event_type=BillingCreditLedgerEventType.INCLUDED_MONTHLY_GRANT,
                    delta=10,
                    balance_after=balance,
                    expires_at=base_time + timedelta(days=1, minutes=idx),
                    created_at=base_time + timedelta(minutes=idx * 2),
                )
            )
            balance -= 10
            session.add(
                BillingCreditLedger(
                    id=str(uuid4()),
                    company_id=company_id,
                    subscription_id=sub.id,
                    credit_bucket="included",
                    event_type=BillingCreditLedgerEventType.EXPIRY,
                    delta=-10,
                    balance_after=balance,
                    source_object_type="billing_credit_ledger",
                    source_object_id=grant_id,
                    created_at=base_time + timedelta(minutes=idx * 2 + 1),
                )
            )

        # 5 newly due grants (no EXPIRY rows yet), total 50, plus 1 active non-expiring topup of 25
        due_grant_ids: list[str] = []
        for idx in range(5):
            gid = str(uuid4())
            due_grant_ids.append(gid)
            balance += 10
            session.add(
                BillingCreditLedger(
                    id=gid,
                    company_id=company_id,
                    subscription_id=sub.id,
                    credit_bucket="included",
                    event_type=BillingCreditLedgerEventType.INCLUDED_MONTHLY_GRANT,
                    delta=10,
                    balance_after=balance,
                    expires_at=now - timedelta(hours=5 - idx),
                    created_at=now - timedelta(days=2) + timedelta(minutes=idx),
                )
            )
        balance += 25
        session.add(
            BillingCreditLedger(
                id=str(uuid4()),
                company_id=company_id,
                subscription_id=sub.id,
                credit_bucket="topup",
                event_type=BillingCreditLedgerEventType.TOPUP_PURCHASE,
                delta=25,
                balance_after=balance,
                expires_at=None,
                created_at=now - timedelta(hours=1),
            )
        )
        session.commit()

        # Projected balance must deduct all 5 due grants (75 - 50 = 25) in <= 3 SELECTs (not 25+).
        with _capture_sql(session) as proj_sql:
            projected = saas_billing._projected_ai_credit_balance(
                session,
                subscription=sub,
                entitlements={"ai_credits_monthly": 0},
            )
        assert projected == 25
        assert len(_select_statements(proj_sql)) <= 3

        # First expire_due_ai_credits: 2 SELECTs (NOT EXISTS + latest balance) + batched insert.
        with _capture_sql(session) as exp_sql_first:
            saas_billing.expire_due_ai_credits(session, company_id=company_id)
        session.commit()
        assert len(_select_statements(exp_sql_first)) == 2
        assert saas_billing._latest_credit_balance(session, company_id) == 25

        # All 5 due grants received exact EXPIRY rows keyed by source_object_id.
        expiry_source_ids = set(
            session.scalars(
                select(BillingCreditLedger.source_object_id).where(
                    BillingCreditLedger.company_id == company_id,
                    BillingCreditLedger.event_type == BillingCreditLedgerEventType.EXPIRY,
                    BillingCreditLedger.source_object_type == "billing_credit_ledger",
                    BillingCreditLedger.source_object_id.in_(due_grant_ids),
                )
            )
        )
        assert expiry_source_ids == set(due_grant_ids)

        # Second call is idempotent and runs EXACTLY 1 SELECT query!
        with _capture_sql(session) as exp_sql_second:
            saas_billing.expire_due_ai_credits(session, company_id=company_id)
        assert len(_select_statements(exp_sql_second)) == 1
        assert saas_billing._latest_credit_balance(session, company_id) == 25


# ---------------------------------------------------------------------------
# 4. ip_deadline_workflow.deadline_workspace O(1) across deadlines
# ---------------------------------------------------------------------------


def test_ip_deadline_workspace_constant_queries_across_deadlines(
    client: TestClient,
) -> None:
    slug = "w1-ip-deadlines"
    boot = _bootstrap(client, slug)
    company_id = str(boot["company"]["id"])
    owner_mid = str(boot["membership"]["id"])
    today = date(2026, 12, 10)

    with get_session_factory()() as session:
        docket = IpDocketRecord(
            company_id=company_id,
            record_type="trademark",
            title="Wave1 Trademark Docket",
            status="pending",
            is_active=True,
            created_by_membership_id=owner_mid,
        )
        rule_set = IpRuleSet(
            company_id=company_id,
            key=f"in-tm-reply-{uuid4().hex[:6]}",
            rule_kind="deadline",
            jurisdiction="IN",
            right_kind="trademark",
            stage="examination",
        )
        cal = LegalWorkingCalendar(
            company_id=company_id,
            key=f"in-tmr-{uuid4().hex[:6]}",
            name="India TMR Working Calendar",
            jurisdiction="IN",
        )
        session.add_all([docket, rule_set, cal])
        session.flush()

        rule_ver = IpRuleVersion(
            rule_set_id=rule_set.id,
            version=1,
            status="active",
            source_record_id="tm-rules-2017-w1",
            source_hash="a" * 64,
            source_reference="TM Rules 2017",
            effective_from=today - timedelta(days=365),
            engine_compatibility="caseops-ip-deadline-v1",
            definition_json={"offset_days": 30},
            fixture_set_json=[],
            proposed_by_membership_id=owner_mid,
            proposer_label_snapshot="Owner",
        )
        cal_ver = LegalWorkingCalendarVersion(
            calendar_id=cal.id,
            company_id=company_id,
            version=1,
            status="active",
            timezone="Asia/Kolkata",
            weekend_days_json=[5, 6],
            holidays_json=[],
            exceptional_working_days_json=[],
            source_priority_json=["official_gazette"],
            source_hash="b" * 64,
            source_reference="TMR Gazette",
            effective_from=today - timedelta(days=365),
            proposed_by_membership_id=owner_mid,
            proposer_label_snapshot="Owner",
        )
        session.add_all([rule_ver, cal_ver])
        session.flush()

        def _add_deadline(idx: int) -> None:
            dl = IpDeadline(
                company_id=company_id,
                docket_id=docket.id,
                rule_version_id=rule_ver.id,
                calendar_version_id=cal_ver.id,
                deadline_kind="legal_deadline",
                title=f"Reply Deadline {idx}",
                trigger_kind="manual",
                base_date=today - timedelta(days=40),
                date_precision="date",
                certainty="certain",
                calendar_method="calendar_days",
                result_on=today - timedelta(days=1),
                timezone="Asia/Kolkata",
                calculation_inputs_json={},
                calculation_trace_json=[],
                explanation="30 days from examination report",
                rule_citation="Rule 33",
                engine_version="v1",
                source_version="1",
                is_critical=True,
                state="confirmed",
                creator_label_snapshot="Owner",
            )
            session.add(dl)
            session.flush()
            session.add(
                IpResponsibilityAssignment(
                    company_id=company_id,
                    docket_id=docket.id,
                    deadline_id=dl.id,
                    membership_id=owner_mid,
                    membership_label_snapshot="Owner",
                    role="primary",
                    effective_from=today - timedelta(days=30),
                    replacement_source="manual",
                    escalation_policy_json={},
                    creator_label_snapshot="Owner",
                )
            )

        _add_deadline(0)
        session.commit()

        owner_ctx = _session_context(session, membership_id=owner_mid)
        with _capture_sql(session) as sql_1:
            ws_1 = ip_deadline_workflow.deadline_workspace(
                session, context=owner_ctx, docket_id=docket.id
            )
        assert len(ws_1.deadlines) == 1
        assert len(ws_1.exceptions) == 1

        for i in range(1, 12):
            _add_deadline(i)
        session.commit()

        with _capture_sql(session) as sql_12:
            ws_12 = ip_deadline_workflow.deadline_workspace(
                session, context=owner_ctx, docket_id=docket.id
            )
        assert len(ws_12.deadlines) == 12
        assert len(ws_12.exceptions) == 12
        assert all(len(item.responsibilities) == 1 for item in ws_12.deadlines)

    # Zero additional SELECT queries when scaling from 1 to 12 deadlines!
    assert len(_select_statements(sql_12)) == len(_select_statements(sql_1))


# ---------------------------------------------------------------------------
# 5. legal_updates batched watchlist matching & alert dedup
# ---------------------------------------------------------------------------


def test_legal_updates_batched_matching_and_alert_dedup(
    client: TestClient,
) -> None:
    slug = "w1-legal-updates"
    boot = _bootstrap(client, slug)
    owner_token = str(boot["access_token"])
    company_id = str(boot["company"]["id"])
    owner_mid = str(boot["membership"]["id"])
    matter = _create_matter(client, owner_token, code="W1-LU-1", title="Contract Dispute")
    matter_id = str(matter["id"])
    statute_id = f"w1-act-{uuid4().hex[:8]}"

    with get_session_factory()() as session:
        statute = Statute(
            id=statute_id,
            short_name="W1 Act",
            long_name="Wave 1 Commercial Act, 2026",
            jurisdiction="India",
            is_active=True,
        )
        section = StatuteSection(
            id=str(uuid4()),
            statute_id=statute_id,
            section_number="Section 10",
            section_label="Validity of contracts",
            section_text="All agreements are contracts if made by free consent.",
            ordinal=10,
            is_active=True,
        )
        session.add_all([statute, section])
        session.flush()
        session.add(
            MatterStatuteReference(
                matter_id=matter_id,
                section_id=section.id,
            )
        )
        watchlist = LegalUpdateWatchlist(
            company_id=company_id,
            created_by_membership_id=owner_mid,
            name="Wave1 Commercial Watch",
            practice_area="Commercial",
            statute_id=statute_id,
            matter_id=matter_id,
            source_key="prs_acts_parliament",
            source_category="prs_india",
            update_types_json=["amendment"],
        )
        session.add(watchlist)
        session.flush()

        def _add_source_record(idx: int) -> None:
            session.add(
                LegalUpdateSourceRecord(
                    source_record_key=f"w1-prs-{statute_id}-{idx}",
                    source_key="prs_acts_parliament",
                    source_category="prs_india",
                    update_type="amendment",
                    title=f"Commercial Amendment {idx} to W1 Act",
                    normalized_title=f"commercial amendment {idx} to w1 act",
                    statute_id=statute_id,
                    source_url=f"https://prsindia.org/w1/{idx}",
                    content_hash=f"{idx:064x}",
                    published_date=date(2026, 12, 1),
                    provenance_status="source_metadata_available",
                )
            )

        _add_source_record(0)
        session.commit()

        with _capture_sql(session) as match_sql_1:
            matches_1 = legal_updates._matches_for_watchlist(session, rule=watchlist)
        assert len(matches_1) == 1

        for idx in range(1, 10):
            _add_source_record(idx)
        session.commit()

        with _capture_sql(session) as match_sql_10:
            matches_10 = legal_updates._matches_for_watchlist(session, rule=watchlist)
        assert len(matches_10) == 10
        assert all(
            "matter statute references matched watched Act" in m.relevance_explanation
            for m in matches_10
        )

        # Scaling from 1 to 10 matches must add ZERO extra SELECT queries!
        assert len(_select_statements(match_sql_10)) == len(_select_statements(match_sql_1))

        owner_ctx = _session_context(session, membership_id=owner_mid)
        first_run = legal_updates.run_legal_update_watchlist(
            session,
            context=owner_ctx,
            watchlist_id=watchlist.id,
            payload=LegalUpdateRunRequest(preview_only=False, limit=25),
        )
        assert first_run.created_count == 10

        # Second run skips all 10 existing alerts in ONE batched IN query (not 10 per-match).
        with _capture_sql(session) as second_run_sql:
            second_run = legal_updates.run_legal_update_watchlist(
                session,
                context=owner_ctx,
                watchlist_id=watchlist.id,
                payload=LegalUpdateRunRequest(preview_only=False, limit=25),
            )
        assert second_run.created_count == 0
        alert_selects = [
            stmt
            for stmt in _select_statements(second_run_sql)
            if "legal_update_alerts" in stmt.lower()
        ]
        assert len(alert_selects) == 1


# ---------------------------------------------------------------------------
# 6. research_answers & drafting batching / no document_text on citation verify
# ---------------------------------------------------------------------------


def test_research_answers_statute_sections_and_drafting_citation_verify_batched(
    client: TestClient,
) -> None:
    _bootstrap(client, "w1-research-draft")
    statute_id = f"w1-ra-act-{uuid4().hex[:8]}"

    with get_session_factory()() as session:
        statute = Statute(
            id=statute_id,
            short_name="W1RA",
            long_name="Wave 1 Research Act, 2026",
            jurisdiction="India",
            is_active=True,
        )
        session.add(statute)
        session.flush()
        for num in range(1, 8):
            session.add(
                StatuteSection(
                    id=str(uuid4()),
                    statute_id=statute_id,
                    section_number=f"Section {num}",
                    section_label=f"Provision {num}",
                    section_text=(
                        f"Section {num} verbatim statutory text governing liability and procedure."
                    ),
                    legal_status="enacted",
                    verification_status="verified_official",
                    source_sha256="a" * 64,
                    source_publisher="India Code",
                    issuing_body="Parliament of India",
                    section_text_fetched_at=datetime.now(UTC),
                    exact_source_version="2026",
                    source_locator_type="section_deep_link",
                    link_health_status="available",
                    ordinal=num,
                    is_active=True,
                )
            )

        doc_ids: list[str] = []
        chunk_rows: list[tuple[str, str]] = []
        for idx in range(4):
            doc_id = str(uuid4())
            doc_ids.append(doc_id)
            doc = AuthorityDocument(
                id=doc_id,
                title=f"Alpha v. Beta {idx}",
                document_type=AuthorityDocumentType.JUDGMENT,
                source="indian_kanoon",
                adapter_name="indian_kanoon",
                forum_level="supreme_court",
                canonical_key=f"w1-ra-doc-{doc_id}",
                source_reference=f"https://example.test/case-{idx}",
                court_name="Supreme Court of India",
                neutral_citation=f"2026 INSC {100 + idx}",
                summary=f"Summary of judgment {idx}",
                document_text="VERY_LARGE_JUDGMENT_BODY_MARKER " * 50,
                sections_cited_json=json.dumps([f"{statute_id}|Section {idx + 1}"]),
            )
            session.add(doc)
            session.flush()
            chunk_id = str(uuid4())
            session.add(
                AuthorityDocumentChunk(
                    id=chunk_id,
                    authority_document_id=doc_id,
                    chunk_index=0,
                    content=f"Excerpt chunk content for case {idx}",
                )
            )
            chunk_rows.append((doc_id, chunk_id))
        session.commit()

        focus = research_answers._Focus(
            refs=tuple((statute_id, f"Section {i}") for i in range(1, 7)),
            origin="question",
            labels=tuple(f"Section {i}, Wave 1 Research Act, 2026" for i in range(1, 7)),
        )
        docs = list(
            session.scalars(
                select(AuthorityDocument).where(AuthorityDocument.id.in_(doc_ids))
            )
        )
        with _capture_sql(session) as sec_sql:
            matched_sections = research_answers._statute_sections(
                session, "Section 1", docs, focus=focus
            )
        assert len(matched_sections) == research_answers.MAX_STATUTE_SECTIONS
        # Single batched tuple-IN query instead of per-section loop queries.
        assert len(_select_statements(sec_sql)) == 1

        search_results: list[AuthoritySearchResult] = []
        for idx, (doc_id, chunk_id) in enumerate(chunk_rows):
            item = AuthoritySearchResult(
                authority_document_id=doc_id,
                title=f"Alpha v. Beta {idx}",
                document_type="judgment",
                court_name="Supreme Court of India",
                forum_level="supreme_court",
                decision_date=date(2026, 6, 1),
                case_reference=None,
                bench_name=None,
                summary=f"Summary of judgment {idx}",
                source="indian_kanoon",
                source_reference=f"https://example.test/case-{idx}",
                score=10,
                snippet="snippet",
                matched_terms=["section"],
            )
            item._grounding_chunks = ((chunk_id, 0, "abc"),)
            search_results.append(item)
        with _capture_sql(session) as cand_sql:
            cands = research_answers._candidates(session, search_results, focus)
        assert len(cands) == 4
        # 1 batched AuthorityDocument query + 1 batched AuthorityDocumentChunk query = 2 SELECTs.
        assert len(_select_statements(cand_sql)) == 2

        # Drafting citation verification must NOT select AuthorityDocument.document_text.
        with _capture_sql(session) as verify_sql:
            surviving, count = drafting_service._verify_version_citations(
                session, ["2026 INSC 100", "2026 INSC 101"]
            )
        assert count == 2
        assert len(surviving) == 2
        for stmt in _select_statements(verify_sql):
            assert "document_text" not in stmt.lower()


# ---------------------------------------------------------------------------
# 7. matters.list_matters (no order_text) & judge_mapping (no document_text)
# ---------------------------------------------------------------------------


def test_list_matters_and_judge_mapping_avoid_large_text_columns(
    client: TestClient,
) -> None:
    slug = "w1-load-only"
    boot = _bootstrap(client, slug)
    owner_token = str(boot["access_token"])
    owner_mid = str(boot["membership"]["id"])

    m_stay = _create_matter(
        client, owner_token, code="W1-ORD-STAY", title="Stay Order Matter",
        next_hearing_on="2026-12-20",
    )
    m_interim = _create_matter(
        client, owner_token, code="W1-ORD-INT", title="Interim Order Matter",
        next_hearing_on="2026-12-21",
    )
    m_plain = _create_matter(
        client, owner_token, code="W1-ORD-PLAIN", title="Plain Order Matter",
        next_hearing_on="2026-12-22",
    )

    with get_session_factory()() as session:
        session.add_all(
            [
                MatterCourtOrder(
                    matter_id=str(m_stay["id"]),
                    order_date=date(2026, 12, 1),
                    title="Stay Granted",
                    summary="Operation stayed",
                    order_text="HUGE_ORDER_TEXT_BLOB " * 200,
                    source="manual_upload",
                    order_kind="stay_order",
                    stay_status="granted",
                    is_interim_order=False,
                ),
                MatterCourtOrder(
                    matter_id=str(m_interim["id"]),
                    order_date=date(2026, 12, 2),
                    title="Interim Protection",
                    summary="Interim order granted",
                    order_text="HUGE_INTERIM_TEXT_BLOB " * 200,
                    source="manual_upload",
                    order_kind="interim_order",
                    stay_status="none",
                    is_interim_order=True,
                ),
                MatterCourtOrder(
                    matter_id=str(m_plain["id"]),
                    order_date=date(2026, 12, 3),
                    title="Daily Order",
                    summary="Listed next date",
                    order_text="HUGE_DAILY_TEXT_BLOB " * 200,
                    source="manual_upload",
                    order_kind="daily_order",
                    stay_status="none",
                    is_interim_order=False,
                ),
            ]
        )
        session.commit()

        owner_ctx = _session_context(session, membership_id=owner_mid)
        with _capture_sql(session) as list_sql:
            listed = matters_service.list_matters(session, context=owner_ctx, limit=50)
        with _capture_sql(session) as port_sql:
            portfolio = matters_service.list_matter_hearing_portfolio(
                session, context=owner_ctx, today=date(2026, 12, 10)
            )
        with _capture_sql(session) as dash_sql:
            dash = matters_service.get_matter_dashboard_summary(
                session, context=owner_ctx, today=date(2026, 12, 10)
            )

    by_code = {m.matter_code: m for m in listed.matters}
    assert by_code["W1-ORD-STAY"].has_stay is True
    assert by_code["W1-ORD-STAY"].has_interim_order is False
    assert by_code["W1-ORD-INT"].has_stay is False
    assert by_code["W1-ORD-INT"].has_interim_order is True
    assert by_code["W1-ORD-PLAIN"].has_stay is False
    assert by_code["W1-ORD-PLAIN"].has_interim_order is False
    assert len(portfolio.matters) == 3
    assert len(dash.upcoming_hearings) == 3

    for stmt in (
        _select_statements(list_sql)
        + _select_statements(port_sql)
        + _select_statements(dash_sql)
    ):
        assert "order_text" not in stmt.lower(), f"order_text leaked into SQL: {stmt}"

    # Judge mapping reviews route + service must NOT select AuthorityDocument.document_text.
    with get_session_factory()() as session:
        court = Court(
            id=str(uuid4()),
            name=f"Wave1 High Court {uuid4().hex[:6]}",
            short_name="W1HC",
            forum_level="high_court",
            is_active=True,
        )
        session.add(court)
        session.flush()
        judge = Judge(
            id=str(uuid4()),
            court_id=court.id,
            full_name="Justice Wave One",
            is_active=True,
        )
        doc = AuthorityDocument(
            id=str(uuid4()),
            title="Wave1 Mapped Judgment",
            document_type=AuthorityDocumentType.JUDGMENT,
            source="indian_kanoon",
            adapter_name="indian_kanoon",
            forum_level="high_court",
            canonical_key=f"w1-jm-doc-{uuid4().hex}",
            court_name=court.name,
            summary="Summary of Wave1 Mapped Judgment",
            judges_json=json.dumps(["Justice Unknown One"]),
            document_text="HUGE_AUTHORITY_BODY_NEVER_LOAD " * 500,
        )
        session.add_all([judge, doc])
        session.flush()
        review = JudgeMappingReview(
            authority_document_id=doc.id,
            court_id=court.id,
            raw_judge_name="Justice Unknown One",
            raw_judge_name_normalised="unknown one",
            source_ordinal=0,
            reason="unresolved",
            candidate_judge_ids_json=[judge.id],
            status="open",
            resolver_version="judge-alias-v2",
        )
        session.add(review)
        session.commit()

        with _capture_sql(session) as remap_sql:
            judge_mapping.rebuild_authority_mapping(
                session, authority_document_id=doc.id, commit=False
            )
        session.rollback()
        remap_selects = _select_statements(remap_sql)
        assert any("authority_documents" in stmt.lower() for stmt in remap_selects)
        for stmt in remap_selects:
            assert "document_text" not in stmt.lower()

        with _capture_sql(session) as reviews_sql:
            resp = client.get(
                "/api/judge-mapping/reviews",
                headers=auth_headers(owner_token),
            )
        assert resp.status_code == 200, resp.text
        reviews_selects = _select_statements(reviews_sql)
        assert any("authority_documents" in stmt.lower() for stmt in reviews_selects)
        for stmt in reviews_selects:
            assert "document_text" not in stmt.lower()


# ---------------------------------------------------------------------------
# 8. Clients server-side search & limit (with ethical-wall isolation)
# ---------------------------------------------------------------------------


def test_clients_server_side_search_and_limit_with_wall_isolation(
    client: TestClient,
) -> None:
    slug = "w1-clients-search"
    boot = _bootstrap(client, slug)
    owner_token = str(boot["access_token"])
    owner_mid = str(boot["membership"]["id"])
    member_mid, member_token = _create_user_and_login(
        client,
        owner_token=owner_token,
        company_slug=slug,
        email="member@w1-clients-search.example",
        full_name="Client Reader",
    )

    def _make_client(name: str, contact: str, city: str) -> dict:
        resp = client.post(
            "/api/clients/",
            headers=auth_headers(owner_token),
            json={
                "name": name,
                "client_type": "corporate",
                "primary_contact_name": contact,
                "city": city,
            },
        )
        assert resp.status_code == 200, resp.text
        return resp.json()

    acme = _make_client("Acme Logistics Pvt Ltd", "Ravi Sharma", "Mumbai")
    for idx in range(8):
        _make_client(f"Zenith Ventures {idx}", f"Contact {idx}", "Bengaluru")
    walled_client = _make_client("Acme Secret Holdings", "Hidden Exec", "Delhi")

    # Link walled_client to a walled matter so member cannot see it.
    walled_matter = _create_matter(client, owner_token, code="W1-CL-WALL", title="Secret Deal")
    with get_session_factory()() as session:
        from caseops_api.db.models import Client

        row = session.get(Client, walled_client["id"])
        assert row is not None
        row.kyc_status = "verified"
        session.commit()
    link_resp = client.post(
        f"/api/matters/{walled_matter['id']}/clients",
        headers=auth_headers(owner_token),
        json={"client_id": walled_client["id"], "is_primary": True},
    )
    assert link_resp.status_code == 200, link_resp.text
    _wall_membership(
        client,
        owner_token=owner_token,
        matter_id=str(walled_matter["id"]),
        membership_id=member_mid,
    )

    # Backwards-compatible default without q/limit returns all 10 clients for owner.
    all_resp = client.get("/api/clients/", headers=auth_headers(owner_token))
    assert all_resp.status_code == 200, all_resp.text
    assert len(all_resp.json()["clients"]) == 10

    # Multi-token server-side search matches name + primary_contact_name.
    search_resp = client.get(
        "/api/clients/?q=Acme+Ravi&limit=10",
        headers=auth_headers(owner_token),
    )
    assert search_resp.status_code == 200, search_resp.text
    found = search_resp.json()["clients"]
    assert [c["id"] for c in found] == [acme["id"]]

    # Walled member searching "Acme" sees ONLY Acme Logistics, NEVER Acme Secret Holdings.
    member_search = client.get(
        "/api/clients/?q=Acme&limit=10",
        headers=auth_headers(member_token),
    )
    assert member_search.status_code == 200, member_search.text
    member_ids = [c["id"] for c in member_search.json()["clients"]]
    assert member_ids == [acme["id"]]
    assert walled_client["id"] not in member_search.text

    # Limit bounds are enforced in SQL (LIMIT + scoped client_id IN) and validated by FastAPI.
    with get_session_factory()() as session:
        owner_ctx = _session_context(session, membership_id=owner_mid)
        with _capture_sql(session) as client_sql:
            limited = clients_service.list_clients(
                session, context=owner_ctx, q="Zenith", limit=3
            )
    assert len(limited.clients) == 3
    selects = _select_statements(client_sql)
    assert len(selects) == 2
    assert "LIMIT" in selects[0].upper()
    assert "IN (" in selects[1].upper()

    bad_low = client.get("/api/clients/?limit=0", headers=auth_headers(owner_token))
    bad_high = client.get("/api/clients/?limit=501", headers=auth_headers(owner_token))
    assert bad_low.status_code == 422
    assert bad_high.status_code == 422


# ---------------------------------------------------------------------------
# 9. MatterWorkspaceResponse enrichment (responsible_lawyer_name, next_action)
# ---------------------------------------------------------------------------


def test_matter_workspace_enrichment_responsible_lawyer_and_next_action(
    client: TestClient,
) -> None:
    slug = "w1-workspace-enrich"
    boot = _bootstrap(client, slug)
    owner_token = str(boot["access_token"])
    lawyer_mid, _lawyer_token = _create_user_and_login(
        client,
        owner_token=owner_token,
        company_slug=slug,
        email="lead@w1-workspace-enrich.example",
        full_name="Adv. Meera Nair",
        role="admin",
    )
    assignee_mid, _assignee_token = _create_user_and_login(
        client,
        owner_token=owner_token,
        company_slug=slug,
        email="owner2@w1-workspace-enrich.example",
        full_name="Adv. Rohan Kapoor",
        role="member",
    )

    m_resp = _create_matter(
        client,
        owner_token,
        code="W1-WS-RESP",
        title="Enriched Workspace Matter",
        assignee_membership_id=assignee_mid,
        responsible_lawyer_membership_id=lawyer_mid,
    )
    m_assignee_only = _create_matter(
        client,
        owner_token,
        code="W1-WS-ASSG",
        title="Assignee Fallback Matter",
        assignee_membership_id=assignee_mid,
    )
    m_unassigned = _create_matter(
        client,
        owner_token,
        code="W1-WS-NONE",
        title="Unassigned Matter",
    )

    # Seed an overdue task on m_resp so next_action is populated.
    with get_session_factory()() as session:
        session.add(
            MatterTask(
                id=str(uuid4()),
                company_id=str(boot["company"]["id"]),
                matter_id=str(m_resp["id"]),
                title="File counter affidavit",
                due_on=date.today() - timedelta(days=2),
                status=MatterTaskStatus.TODO,
                priority="high",
                owner_membership_id=None,
            )
        )
        session.commit()

    ws_resp = client.get(
        f"/api/matters/{m_resp['id']}/workspace",
        headers=auth_headers(owner_token),
    )
    assert ws_resp.status_code == 200, ws_resp.text
    ws_body = ws_resp.json()

    na_resp = client.get(
        f"/api/matters/{m_resp['id']}/next-action",
        headers=auth_headers(owner_token),
    )
    assert na_resp.status_code == 200, na_resp.text

    assert ws_body["responsible_lawyer_name"] == "Adv. Meera Nair"
    assert ws_body["responsible_lawyer_email"] == "lead@w1-workspace-enrich.example"
    assert ws_body["next_action"] is not None
    assert ws_body["next_action"] == na_resp.json()

    ws_assg = client.get(
        f"/api/matters/{m_assignee_only['id']}/workspace",
        headers=auth_headers(owner_token),
    )
    assert ws_assg.status_code == 200, ws_assg.text
    assert ws_assg.json()["responsible_lawyer_name"] == "Adv. Rohan Kapoor"
    assert ws_assg.json()["responsible_lawyer_email"] == "owner2@w1-workspace-enrich.example"
    assert ws_assg.json()["next_action"] is None

    ws_none = client.get(
        f"/api/matters/{m_unassigned['id']}/workspace",
        headers=auth_headers(owner_token),
    )
    assert ws_none.status_code == 200, ws_none.text
    assert ws_none.json()["responsible_lawyer_name"] is None
    assert ws_none.json()["responsible_lawyer_email"] is None
    assert ws_none.json()["next_action"] is None


# ---------------------------------------------------------------------------
# 10. matter_imports batched commits with per-row savepoint failure isolation
# ---------------------------------------------------------------------------


def test_matter_imports_batched_commits_preserve_per_row_isolation(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    slug = "w1-bulk-batch"
    boot = _bootstrap(client, slug)
    owner_token = str(boot["access_token"])
    company_id = str(boot["company"]["id"])
    owner_mid = str(boot["membership"]["id"])

    lines = ["Matter Title,Matter Code,Practice Area,Matter Status,Client Name,Forum"]
    for idx in range(1, 31):
        lines.append(
            f"Imported Matter {idx},W1-IMP-{idx:03d},Commercial,active,Client {idx},high_court"
        )
    csv_bytes = ("\n".join(lines) + "\n").encode("utf-8")

    preview = client.post(
        "/api/matters/imports/preview",
        headers=auth_headers(owner_token),
        files={"file": ("batch30.csv", csv_bytes, "text/csv")},
    )
    assert preview.status_code == 200, preview.text
    job_id = str(preview.json()["id"])
    assert preview.json()["valid_rows"] == 30

    # Inject two mid-batch failures during create_matter:
    # - Row 15 (batch 1): HTTPException(409) after partial flush -> savepoint rolls back.
    # - Row 27 (batch 2): unexpected RuntimeError after partial flush -> savepoint rolls back.
    real_create_matter = matter_imports.create_matter

    def _flaky_create_matter(session, *, context, payload, commit=True, **kwargs):
        if payload.matter_code == "W1-IMP-015":
            # Flush a dummy row before raising to prove savepoint rolls back partial writes.
            session.add(
                Matter(
                    company_id=context.company.id,
                    title="Should Be Rolled Back 15",
                    matter_code="W1-IMP-015-LEAK",
                    practice_area="Commercial",
                    forum_level="high_court",
                    status="active",
                )
            )
            session.flush()
            raise HTTPException(status_code=409, detail="Simulated mid-batch conflict on row 15.")
        if payload.matter_code == "W1-IMP-027":
            session.add(
                Matter(
                    company_id=context.company.id,
                    title="Should Be Rolled Back 27",
                    matter_code="W1-IMP-027-LEAK",
                    practice_area="Commercial",
                    forum_level="high_court",
                    status="active",
                )
            )
            session.flush()
            raise RuntimeError("Simulated unexpected error on row 27.")
        return real_create_matter(
            session, context=context, payload=payload, commit=commit, **kwargs
        )

    monkeypatch.setattr(matter_imports, "create_matter", _flaky_create_matter)

    with get_session_factory()() as session:
        owner_ctx = _session_context(session, membership_id=owner_mid)
        commit_count = 0
        real_commit = session.commit

        def _counting_commit() -> None:
            nonlocal commit_count
            commit_count += 1
            real_commit()

        monkeypatch.setattr(session, "commit", _counting_commit)
        result = matter_imports.commit_matter_import(
            session,
            context=owner_ctx,
            job_id=job_id,
        )

    # 30 rows across batch size 25 => 1 claim + 2 batch + 1 finalize = 4 commits
    # (down from 32 commits under commit-per-row!).
    assert commit_count <= 5, f"Expected batched commits, got {commit_count}"

    assert result.job.status == "completed_with_errors"
    assert result.job.created_count == 28
    assert result.job.failed_count == 2
    assert len(result.created_matter_ids) == 28

    rows_by_code = {str(row.normalized["matter_code"]): row for row in result.job.rows}
    assert rows_by_code["W1-IMP-015"].status == "failed"
    assert rows_by_code["W1-IMP-015"].errors == ["Simulated mid-batch conflict on row 15."]
    assert rows_by_code["W1-IMP-027"].status == "failed"
    assert rows_by_code["W1-IMP-027"].errors == ["Matter could not be created after validation."]
    assert rows_by_code["W1-IMP-014"].status == "created"
    assert rows_by_code["W1-IMP-016"].status == "created"
    assert rows_by_code["W1-IMP-026"].status == "created"
    assert rows_by_code["W1-IMP-028"].status == "created"

    # Confirm zero leaked Matter rows from the rolled-back savepoints.
    with get_session_factory()() as session:
        leaked = session.scalar(
            select(func.count())
            .select_from(Matter)
            .where(
                Matter.company_id == company_id,
                Matter.matter_code.in_(
                    ("W1-IMP-015", "W1-IMP-015-LEAK", "W1-IMP-027", "W1-IMP-027-LEAK")
                ),
            )
        )
        total_created = session.scalar(
            select(func.count()).select_from(Matter).where(Matter.company_id == company_id)
        )
    assert leaked == 0
    assert total_created == 28
