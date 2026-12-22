"""Comprehensive regression tests for Aishwarya 21 Dec 2026 Bug List, CaseOps Requirements,
and Provakil Meeting MoM (`BUG-001`..`BUG-007`, `REQ-001`..`REQ-002`, `MOM-001`..`MOM-005`).
"""

from __future__ import annotations

import io
from datetime import UTC, date, datetime, timedelta
from unittest.mock import patch

import pypdfium2 as pdfium
from fastapi.testclient import TestClient
from sqlalchemy import select

from caseops_api.db.models import (
    AuthorityDocument,
    BillingSubscription,
    Client,
    Communication,
    Company,
    CompanyMembership,
    EmailSuppression,
    EthicalWall,
    IpDocketRecord,
    Matter,
    MatterClientAssignment,
    MatterCourtOrder,
    MatterHearing,
    MatterHearingStatus,
    MatterInvoice,
    MatterNextHearingSuggestion,
    OutsideCounsel,
    PrivateIndexGeneration,
    PrivateIndexProjection,
    PrivateIndexProjectionScope,
    Statute,
    StatuteSection,
    TrackedCase,
    TrackedCaseBookmark,
    TrackedCaseUpdate,
    User,
)
from caseops_api.db.session import get_session_factory
from caseops_api.services.case_tracking import (
    _resolve_court_code_for_name,
    _tracked_case_identity_key,
    apply_snapshot,
)
from caseops_api.services.case_tracking_providers import ProviderCaseEvent, ProviderCaseSnapshot
from caseops_api.services.private_retrieval import (
    _authorized_projection_ids_statement,
    private_retrieval_activation,
)
from caseops_api.services.session_context import SessionContext
from caseops_api.services.workspace_assistant import (
    ABSTENTION_SUGGESTION,
    _public_law_sources_for_question,
)
from tests.test_auth_company import auth_headers


def _bootstrap(client: TestClient, slug: str) -> dict:
    resp = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": f"Dec21 Firm {slug}",
            "company_slug": f"dec21-{slug}",
            "company_type": "law_firm",
            "owner_full_name": f"Owner {slug.title()}",
            "owner_email": f"owner-{slug}@dec21.example",
            "owner_password": "Dec21Owner123!",
        },
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


def _create_matter(client: TestClient, headers: dict, **overrides) -> dict:
    code = str(overrides.get("matter_code", "DEC21-001"))
    payload = {
        "title": "Northstar vs BluePeak Arbitration Dispute",
        "matter_code": code,
        "practice_area": "Arbitration",
        "forum_level": "high_court",
        "court_name": "Delhi High Court",
        "court_forum_number": "Court 07",
        "item_number": "Item 14",
        "case_number": f"O.M.P.(COMM) {code}/2026",
        "client_name": "Northstar Systems Pvt Ltd",
        "opposing_party": "BluePeak Logistics Ltd",
        "judge_name": "Hon'ble Mr. Justice R. Sharma",
        "filing_date": "2026-01-15",
        "status": "active",
    }
    payload.update(overrides)
    resp = client.post("/api/matters/", json=payload, headers=headers)
    assert resp.status_code == 200, resp.text
    return resp.json()


def _create_member_and_login(
    client: TestClient,
    owner_headers: dict,
    *,
    slug: str,
    email: str,
    full_name: str,
    role: str = "member",
) -> tuple[dict, str]:
    invite = client.post(
        "/api/companies/current/users",
        json={
            "email": email,
            "full_name": full_name,
            "role": role,
            "password": "Dec21Member123!",
        },
        headers=owner_headers,
    )
    assert invite.status_code in (200, 201), invite.text
    membership_id = invite.json()["membership_id"]
    login = client.post(
        "/api/auth/login",
        json={"company_slug": slug, "email": email, "password": "Dec21Member123!"},
    )
    assert login.status_code == 200, login.text
    return auth_headers(login.json()["access_token"]), membership_id


def test_bug001_hybrid_legal_mode_associate_access_and_arbitration_relevance(
    client: TestClient,
) -> None:
    """BUG-001: Associate without ip:read gets ACL-visible Matter private retrieval while IP
    projections stay fenced on ip:read; Arbitration Act s.12(5) & Perkins Eastman beat BNS noise.
    """
    boot = _bootstrap(client, "bug001")
    owner_headers = auth_headers(boot["access_token"])
    company_id = boot["company"]["id"]
    slug = boot["company"]["slug"]
    matter = _create_matter(client, owner_headers, matter_code="MAT-QA-2026-001")
    assoc_headers, assoc_membership_id = _create_member_and_login(
        client,
        owner_headers,
        slug=slug,
        email="assoc-bug001@dec21.example",
        full_name="Associate QA",
        role="member",
    )
    _ = assoc_headers

    # Enable Workspace Assistant in tenant AI policy.
    ai_pol = client.patch(
        "/api/admin/tenant-ai-policy",
        headers=owner_headers,
        json={
            "workspace_assistant_enabled": True,
            "assistant_retention_days": 45,
            "allowed_models_assistant": ["caseops-mock-1"],
            "expected_version": 1,
        },
    )
    assert ai_pol.status_code == 200, ai_pol.text

    SessionLocal = get_session_factory()
    with SessionLocal() as session:
        company = session.get(Company, company_id)
        membership = session.get(CompanyMembership, assoc_membership_id)
        assert company is not None and membership is not None
        user = session.get(User, membership.user_id)
        assert user is not None
        matter_row = session.get(Matter, matter["id"])
        assert matter_row is not None

        # Grant standard paid-plan entitlement so private retrieval activation tests the
        # capability fence (ai:generate without ip:read) rather than unentitled tenant block.
        session.add(
            BillingSubscription(
                company_id=company_id,
                status="manual_active",
                segment="law_firm",
                source="dec21-test",
                externally_billable=False,
                entitlement_overrides_json={"ip_workspace": True},
            )
        )
        # Seed active PrivateIndexGeneration with one matter projection and one IP projection.
        gen = PrivateIndexGeneration(
            company_id=company_id,
            generation_number=1,
            state="active",
            access_policy_generation=1,
            tombstone_generation=0,
            activated_at=datetime.now(UTC),
        )
        session.add(gen)
        session.flush()
        docket = IpDocketRecord(
            company_id=company_id,
            record_type="trademark_application",
            title="Secret IP Docket",
            status="filed",
        )
        session.add(docket)
        session.flush()
        matter_proj = PrivateIndexProjection(
            company_id=company_id,
            generation_id=gen.id,
            source_type="matter_document",
            source_id="att-1",
            source_version="1",
            chunk_ordinal=0,
            label="Vendor MSA Clause 18",
            content_text="Clause 18 grants Customer unilateral right to appoint sole arbitrator.",
            content_sha256="a" * 64,
            access_policy_generation=1,
            tombstone_generation=0,
        )
        ip_proj = PrivateIndexProjection(
            company_id=company_id,
            generation_id=gen.id,
            source_type="ip_docket",
            source_id=docket.id,
            source_version="1",
            chunk_ordinal=0,
            label="Confidential Trademark Prosecution",
            content_text="Private IP prosecution note.",
            content_sha256="b" * 64,
            access_policy_generation=1,
            tombstone_generation=0,
        )
        session.add_all([matter_proj, ip_proj])
        session.flush()
        session.add_all(
            [
                PrivateIndexProjectionScope(
                    company_id=company_id,
                    projection_id=matter_proj.id,
                    scope_type="matter",
                    scope_id=matter_row.id,
                    matter_id=matter_row.id,
                    access_policy_version=matter_row.access_policy_version,
                ),
                PrivateIndexProjectionScope(
                    company_id=company_id,
                    projection_id=ip_proj.id,
                    scope_type="ip_docket",
                    scope_id=docket.id,
                    ip_docket_id=docket.id,
                    access_policy_version=docket.access_policy_version,
                ),
            ]
        )

        # Seed Arbitration Act s.12(5), BNS s.303 noise, Perkins Eastman, and MCD Electricity noise.
        arb_act = Statute(
            id="arbitration-1996-dec21",
            short_name="Arbitration and Conciliation Act, 1996",
            long_name="The Arbitration and Conciliation Act, 1996",
            jurisdiction="India",
            source_status="verified",
            verification_status="verified_official",
        )
        bns_act = Statute(
            id="bns-2023-dec21",
            short_name="Bharatiya Nyaya Sanhita, 2023",
            long_name="The Bharatiya Nyaya Sanhita, 2023",
            jurisdiction="India",
            source_status="verified",
            verification_status="verified_official",
        )
        session.add_all([arb_act, bns_act])
        session.flush()
        now_ts = datetime.now(UTC)
        session.add_all(
            [
                StatuteSection(
                    statute_id=arb_act.id,
                    section_number="12",
                    section_label="Grounds for challenge — Section 12(5) Seventh Schedule",
                    section_text=(
                        "Section 12(5): Any person whose relationship with the parties falls under "
                        "the Seventh Schedule shall be ineligible to be appointed as an arbitrator."
                    ),
                    section_text_source="official",
                    legal_status="enacted",
                    verification_status="verified_official",
                    source_sha256="a" * 64,
                    source_publisher="India Code",
                    issuing_body="Parliament of India",
                    section_text_fetched_at=now_ts,
                    exact_source_version="1996-as-amended-2019",
                    source_locator_type="section_deep_link",
                    link_health_status="available",
                ),
                StatuteSection(
                    statute_id=bns_act.id,
                    section_number="303",
                    section_label="Theft",
                    section_text=(
                        "Whoever intends to take dishonestly any movable property commits theft."
                    ),
                    section_text_source="official",
                    legal_status="enacted",
                    verification_status="verified_official",
                    source_sha256="b" * 64,
                    source_publisher="India Code",
                    issuing_body="Parliament of India",
                    section_text_fetched_at=now_ts,
                    exact_source_version="2023-enacted",
                    source_locator_type="section_deep_link",
                    link_health_status="available",
                ),
                AuthorityDocument(
                    source="ecourts-sc",
                    adapter_name="test",
                    court_name="Supreme Court of India",
                    forum_level="supreme_court",
                    document_type="judgment",
                    title="Perkins Eastman Architects DPC & Anr. v. HSCC (India) Ltd.",
                    case_reference="Arbitration Application No. 32 of 2019",
                    neutral_citation="2019 INSC 1286",
                    decision_date=date(2019, 11, 26),
                    canonical_key="dec21-perkins-eastman-2019",
                    source_access_state="available",
                    legal_review_status="verified",
                    summary=(
                        "A party with an interest in the dispute cannot unilaterally appoint "
                        "a sole arbitrator under Section 12(5) of the Arbitration Act, 1996."
                    ),
                    document_text=(
                        "Perkins Eastman Architects DPC v HSCC India Ltd. Under Section 12(5) "
                        "of the Arbitration and Conciliation Act 1996, unilateral appointment "
                        "of a sole arbitrator is impermissible."
                    ),
                    extracted_char_count=3500,
                    language="en",
                ),
                AuthorityDocument(
                    source="ecourts-sc",
                    adapter_name="test",
                    court_name="Supreme Court of India",
                    forum_level="supreme_court",
                    document_type="judgment",
                    title="Municipal Corporation of Delhi v. Gagan Narang & Ors.",
                    case_reference="Civil Appeal No. 10/2025",
                    neutral_citation="2025 INSC 2",
                    decision_date=date(2025, 1, 2),
                    canonical_key="dec21-mcd-gagan-narang-2025",
                    source_access_state="available",
                    legal_review_status="verified",
                    summary="Tariff determination under the Electricity Act, 2003.",
                    document_text="Tariff determination under the Electricity Act 2003.",
                    extracted_char_count=3500,
                    language="en",
                ),
            ]
        )
        session.commit()

        # Verify Associate with ai:generate and NO ip:read gets private retrieval for matters
        # while IP docket projections stay fenced on ip:read.
        assoc_ctx = SessionContext(user=user, company=company, membership=membership)

        def _cap_without_ip(_sess, _memb, capability: str) -> bool:
            return capability in {"ai:generate", "drafts:create", "matters:read"}

        with patch(
            "caseops_api.services.private_retrieval.membership_has_capability",
            side_effect=_cap_without_ip,
        ):
            activation = private_retrieval_activation(session, context=assoc_ctx)
            assert activation.available is True, f"Expected available, got {activation}"

            authorized_ids = set(
                session.scalars(
                    _authorized_projection_ids_statement(
                        session,
                        context=assoc_ctx,
                        generation=gen,
                    )
                ).all()
            )
        assert matter_proj.id in authorized_ids
        assert ip_proj.id not in authorized_ids, "IP projections must stay fenced on ip:read"

        # Hybrid public law retrieval should surface Arbitration Act s.12 + Perkins Eastman,
        # NOT BNS s.303 or MCD Electricity Act!
        question = (
            "Evaluate Clause 18 of our Vendor MSA against Section 12(5) "
            "of the Arbitration Act and Perkins Eastman"
        )
        public_hits, _ = _public_law_sources_for_question(
            session,
            context=assoc_ctx,
            question=question,
            workspace_candidates=[],
        )
        titles_and_refs = " | ".join(
            f"{h.label} {h.text}" for h in public_hits
        )
        assert "Arbitration and Conciliation Act" in titles_and_refs
        assert "Perkins Eastman" in titles_and_refs
        assert "Gagan Narang" not in titles_and_refs
        assert "Bharatiya Nyaya Sanhita" not in titles_and_refs

        # Abstention suggestion string itself must return empty (never fallback criminal noise).
        abstain_hits, _ = _public_law_sources_for_question(
            session,
            context=assoc_ctx,
            question=ABSTENTION_SUGGESTION,
            workspace_candidates=[],
        )
        assert abstain_hits == []


def test_bug002_automatic_client_billing_emails_dedup_and_oc_exclusion(
    client: TestClient,
) -> None:
    """BUG-002: Invoice issued, partial payment, and full payment automatically notify all
    associated active clients with PDF attachments after commit, prevent duplicates, respect
    suppression, and never notify clients for Outside Counsel AP bills.
    """
    boot = _bootstrap(client, "bug002")
    headers = auth_headers(boot["access_token"])
    company_id = boot["company"]["id"]
    matter = _create_matter(client, headers, matter_code="BILL-DEC21-01")

    SessionLocal = get_session_factory()
    with SessionLocal() as session:
        c1 = Client(
            company_id=company_id,
            name="Primary Client One",
            primary_contact_name="Asha Rao",
            primary_contact_email="client1@dec21.example",
            is_active=True,
        )
        c2 = Client(
            company_id=company_id,
            name="Co-Client Two",
            primary_contact_name="Vikram Sen",
            primary_contact_email="client2@dec21.example",
            is_active=True,
        )
        c3 = Client(
            company_id=company_id,
            name="Suppressed Client",
            primary_contact_name="Muted User",
            primary_contact_email="suppressed@dec21.example",
            is_active=True,
        )
        session.add_all([c1, c2, c3])
        session.flush()
        for cl in (c1, c2, c3):
            session.add(
                MatterClientAssignment(
                    matter_id=matter["id"],
                    client_id=cl.id,
                )
            )
        session.add(
            EmailSuppression(
                company_id=company_id,
                recipient_email="suppressed@dec21.example",
                reason="unsubscribe",
            )
        )
        session.commit()

    from types import SimpleNamespace

    sent_payloads: list[dict] = []
    send_seq = [0]

    def _fake_sendgrid(**kwargs):
        sent_payloads.append(kwargs)
        send_seq[0] += 1
        return (True, f"sg-msg-test-{send_seq[0]}-{kwargs.get('to_email')}", None)

    fake_settings = SimpleNamespace(
        sendgrid_api_key="SG.test-key",
        sendgrid_sender_email="billing@caseops.ai",
        sendgrid_sender_name="CaseOps Billing",
    )

    with (
        patch(
            "caseops_api.services.invoice_notifications.get_settings",
            return_value=fake_settings,
        ),
        patch(
            "caseops_api.services.sendgrid_transport._send_via_sendgrid_with_attachments",
            side_effect=_fake_sendgrid,
        ),
    ):
        # 1. Create draft invoice -> NO email yet.
        draft_inv = client.post(
            f"/api/matters/{matter['id']}/invoices",
            json={
                "invoice_number": "INV-DEC21-001",
                "status": "draft",
                "issued_on": date.today().isoformat(),
                "due_on": (date.today() + timedelta(days=15)).isoformat(),
                "include_uninvoiced_time_entries": False,
                "manual_items": [
                    {
                        "description": "Arbitration representation fee",
                        "amount_minor": 100_000,
                    }
                ],
            },
            headers=headers,
        )
        assert draft_inv.status_code == 200, draft_inv.text
        invoice_id = draft_inv.json()["id"]
        assert len(sent_payloads) == 0

        # 2. Issue draft invoice -> sends invoice_issued with PDF attachment to c1 & c2 (skips c3).
        issued = client.post(
            f"/api/matters/{matter['id']}/invoices/{invoice_id}/issue",
            headers=headers,
        )
        assert issued.status_code == 200, issued.text
        assert len(sent_payloads) == 2
        issued_recipients = {p["to_email"] for p in sent_payloads}
        assert issued_recipients == {"client1@dec21.example", "client2@dec21.example"}
        assert all(p.get("attachments") for p in sent_payloads)
        assert all(p["attachments"][0]["type"] == "application/pdf" for p in sent_payloads)

        # 3. Partial payment (40,000 minor of 100,000) -> sends invoice_partial_payment to c1 & c2.
        sent_payloads.clear()
        p1 = client.post(
            f"/api/matters/{matter['id']}/invoices/{invoice_id}/payments",
            json={
                "amount_minor": 40_000,
                "paid_on": date.today().isoformat(),
                "payment_mode": "neft",
                "payment_reference": "UTR-PART-01",
            },
            headers=headers,
        )
        assert p1.status_code == 201, p1.text
        assert len(sent_payloads) == 2
        assert all("partial payment" in p["subject"].lower() for p in sent_payloads)

        # 4. Remaining payment (60,000 minor) -> sends invoice_full_payment with PDF receipt.
        sent_payloads.clear()
        p2 = client.post(
            f"/api/matters/{matter['id']}/invoices/{invoice_id}/payments",
            json={
                "amount_minor": 60_000,
                "paid_on": date.today().isoformat(),
                "payment_mode": "neft",
                "payment_reference": "UTR-FULL-02",
            },
            headers=headers,
        )
        assert p2.status_code == 201, p2.text
        assert len(sent_payloads) == 2
        assert all("payment confirmation" in p["subject"].lower() for p in sent_payloads)
        assert all(p.get("attachments") for p in sent_payloads)

        # 5. Notification history endpoint returns all 6 events (2 issued + 2 partial + 2 full).
        hist = client.get(
            f"/api/matters/{matter['id']}/invoices/{invoice_id}/notifications",
            headers=headers,
        )
        assert hist.status_code == 200, hist.text
        items = hist.json()["items"]
        assert len(items) == 6
        event_types = [item["event_type"] for item in items]
        assert event_types.count("invoice_issued") == 2
        assert event_types.count("invoice_partial_payment") == 2
        assert event_types.count("invoice_full_payment") == 2

        # 6. Negative security control: Outside Counsel AP invoice NEVER emails clients.
        sent_payloads.clear()
        with SessionLocal() as session:
            oc_profile = OutsideCounsel(
                company_id=company_id,
                name="External Senior Counsel LLP",
                primary_contact_email="oc@external.example",
                panel_status="active",
            )
            session.add(oc_profile)
            session.flush()
            oc_inv = MatterInvoice(
                company_id=company_id,
                matter_id=matter["id"],
                outside_counsel_id=oc_profile.id,
                invoice_number="OC-AP-001",
                status="draft",
                issued_on=date.today(),
                subtotal_amount_minor=50_000,
                total_amount_minor=50_000,
                balance_due_minor=50_000,
                currency="INR",
            )
            session.add(oc_inv)
            session.commit()
            oc_inv_id = oc_inv.id

        oc_issue = client.post(
            f"/api/matters/{matter['id']}/invoices/{oc_inv_id}/issue",
            headers=headers,
        )
        assert oc_issue.status_code == 200, oc_issue.text
        assert len(sent_payloads) == 0
        with SessionLocal() as session:
            comms = list(
                session.scalars(
                    select(Communication).where(Communication.matter_id == matter["id"])
                ).all()
            )
            assert len(comms) == 6


def test_bug003_ecourts_hearing_reschedule_future_sync_and_cancel(client: TestClient) -> None:
    """BUG-003: eCourts snapshot rescheduling updates existing case_tracking row without
    stale duplicates, syncs multiple future hearings with court/item numbers, and cancels
    removed hearings cleanly.
    """
    boot = _bootstrap(client, "bug003")
    headers = auth_headers(boot["access_token"])
    company_id = boot["company"]["id"]
    membership_id = boot["membership"]["id"]
    matter = _create_matter(
        client,
        headers,
        matter_code="TRK-DEC21-01",
        cnr_number="DLHC010099992026",
        court_name="Delhi High Court",
    )

    SessionLocal = get_session_factory()
    with SessionLocal() as session:
        assert _resolve_court_code_for_name(session, "Delhi High Court") == "DLHC"
        company = session.get(Company, company_id)
        membership = session.get(CompanyMembership, membership_id)
        assert company is not None and membership is not None
        user = session.get(User, membership.user_id)
        assert user is not None
        ctx = SessionContext(user=user, company=company, membership=membership)

        identity = _tracked_case_identity_key(
            cnr_number="DLHC010099992026",
            case_number=None,
            court_code="DLHC",
        )
        tc = TrackedCase(
            company_id=company_id,
            provider="ecourtsindia",
            identity_key=identity,
            cnr_number="DLHC010099992026",
            normalized_cnr_number="DLHC010099992026",
            court_code="DLHC",
            court_name="Delhi High Court",
            case_title="Northstar vs BluePeak",
        )
        session.add(tc)
        session.flush()
        session.add(
            TrackedCaseBookmark(
                company_id=company_id,
                tracked_case_id=tc.id,
                created_by_membership_id=membership_id,
                matter_id=matter["id"],
                scope_key=f"matter:{matter['id']}",
                active_scope_key=f"matter:{matter['id']}",
            )
        )
        session.commit()

        d1 = date.today() + timedelta(days=10)
        d2 = date.today() + timedelta(days=18)
        d3 = date.today() + timedelta(days=25)

        # Snapshot 1: initial hearing on d1 with Court 07 / Item 11.
        apply_snapshot(
            session,
            context=ctx,
            tracked_case=tc,
            snapshot=ProviderCaseSnapshot(
                provider="ecourtsindia",
                cnr_number="DLHC010099992026",
                case_number="O.M.P.(COMM) 99/2026",
                court_code="DLHC",
                case_title="Northstar vs BluePeak",
                court_name="Delhi High Court",
                next_hearing_on=d1,
                current_status="Pending",
                metadata={"court_number": "07", "item_number": "11"},
            ),
        )
        session.commit()

        # Snapshot 2: reschedule d1 -> d2 AND add additional future hearing d3.
        apply_snapshot(
            session,
            context=ctx,
            tracked_case=tc,
            snapshot=ProviderCaseSnapshot(
                provider="ecourtsindia",
                cnr_number="DLHC010099992026",
                case_number="O.M.P.(COMM) 99/2026",
                court_code="DLHC",
                case_title="Northstar vs BluePeak",
                court_name="Delhi High Court",
                next_hearing_on=d2,
                current_status="Pending",
                metadata={"court_number": "09", "item_number": "22"},
                hearings=[
                    ProviderCaseEvent(
                        source_record_key="hr-d2",
                        event_date=d2,
                        title="Arguments",
                        metadata={"court_number": "09", "item_number": "22"},
                    ),
                    ProviderCaseEvent(
                        source_record_key="hr-d3",
                        event_date=d3,
                        title="Final disposal",
                        metadata={"court_number": "09", "item_number": "03"},
                    ),
                ],
            ),
        )
        session.commit()

        scheduled = list(
            session.scalars(
                select(MatterHearing).where(
                    MatterHearing.matter_id == matter["id"],
                    MatterHearing.status == MatterHearingStatus.SCHEDULED,
                )
            ).all()
        )
        scheduled_dates = {h.hearing_on for h in scheduled}
        assert d1 not in scheduled_dates, "Rescheduled old date must not linger as duplicate"
        assert {d2, d3}.issubset(scheduled_dates)
        row_d3 = next(h for h in scheduled if h.hearing_on == d3)
        assert row_d3.court_number == "09"
        assert row_d3.item_number == "03"


def test_bug004_req002_cause_list_split_columns_and_hearing_notes_pdf(
    client: TestClient,
) -> None:
    """BUG-004 & REQ-002: Cause list returns separate Court number and Item number, persists
    per-hearing notes via PATCH /api/cause-lists/rows, and prints notes under each hearing in PDF.
    """
    boot = _bootstrap(client, "bug004")
    headers = auth_headers(boot["access_token"])
    matter = _create_matter(
        client,
        headers,
        matter_code="CL-DEC21-01",
        court_forum_number="05",
        item_number="19",
    )
    hearing_day = (date.today() + timedelta(days=3)).isoformat()
    hr = client.post(
        f"/api/matters/{matter['id']}/hearings",
        json={
            "hearing_on": hearing_day,
            "forum_name": "Delhi High Court",
            "purpose": "Arguments on interim relief",
            "court_number": "05",
            "item_number": "19",
            "hearing_mode": "virtual",
            "meeting_url": "https://www.webex.com/",
        },
        headers=headers,
    )
    assert hr.status_code == 200, hr.text
    hearing_id = hr.json()["id"]

    # Persist hearing note.
    save_note = client.patch(
        "/api/cause-lists/rows",
        json={
            "source": "hearings",
            "source_ref": hearing_id,
            "hearing_notes": "Carry signed vakalatnama and compilation of Perkins Eastman",
        },
        headers=headers,
    )
    assert save_note.status_code == 200, save_note.text
    assert (
        save_note.json()["hearing_notes"]
        == "Carry signed vakalatnama and compilation of Perkins Eastman"
    )

    preview = client.post(
        "/api/cause-lists/preview",
        json={"date_from": hearing_day, "date_to": hearing_day, "source": "hearings"},
        headers=headers,
    )
    assert preview.status_code == 200, preview.text
    rows = preview.json()["rows"]
    assert len(rows) == 1
    assert rows[0]["court_number"] == "05"
    assert rows[0]["item_number"] == "19"
    assert rows[0]["hearing_notes"] == (
        "Carry signed vakalatnama and compilation of Perkins Eastman"
    )
    assert rows[0]["meeting_url"] == "https://www.webex.com/"

    # Download PDF and confirm separate headings + hearing note printed inside PDF text!
    pdf_resp = client.post(
        "/api/cause-lists/download",
        json={"date_from": hearing_day, "date_to": hearing_day, "source": "hearings"},
        headers=headers,
    )
    assert pdf_resp.status_code == 200, pdf_resp.text
    assert pdf_resp.content.startswith(b"%PDF")
    pdf_doc = pdfium.PdfDocument(pdf_resp.content)
    full_text = "\n".join(
        pdf_doc[i].get_textpage().get_text_range() for i in range(len(pdf_doc))
    )
    pdf_doc.close()
    assert "Court No" in full_text
    assert "Item No" in full_text
    assert "Notes" in full_text
    assert "Hearing notes:" not in full_text
    assert "Perkins Eastman" in " ".join(full_text.split())

    # Clearing note removes it cleanly.
    clear_note = client.patch(
        "/api/cause-lists/rows",
        json={
            "source": "hearings",
            "source_ref": hearing_id,
            "clear_hearing_notes": True,
        },
        headers=headers,
    )
    assert clear_note.status_code == 200, clear_note.text
    assert clear_note.json()["hearing_notes"] is None


def test_bug005_ecourts_lookup_filing_date_and_bulk_import_enrichment(
    client: TestClient,
) -> None:
    """BUG-005: Date of filing & Item number persist on manual create/update, eCourts lookup
    populates cached tracked case metadata, and bulk import template & preview enrich rows.
    """
    boot = _bootstrap(client, "bug005")
    headers = auth_headers(boot["access_token"])
    company_id = boot["company"]["id"]

    # Seed a synced TrackedCase so lookup + bulk preview enrichment can populate fields.
    SessionLocal = get_session_factory()
    with SessionLocal() as session:
        session.add(
            TrackedCase(
                company_id=company_id,
                provider="ecourtsindia",
                identity_key="cnr:DLHC010077772026",
                cnr_number="DLHC010077772026",
                normalized_cnr_number="DLHC010077772026",
                case_number="O.M.P.(COMM) 77/2026",
                normalized_case_number="OMPCOMM772026",
                court_code="DLHC",
                court_name="Delhi High Court",
                case_title="Apex Builders v. Metro Corp",
                party_names_json=["Apex Builders", "Metro Corp"],
                next_hearing_on=date.today() + timedelta(days=12),
                metadata_json={
                    "judge_name": "Hon'ble Justice K. Verma",
                    "court_number": "Court 12",
                    "item_number": "Item 08",
                    "filing_date": "2026-02-10",
                },
            )
        )
        session.commit()

    lookup = client.post(
        "/api/case-tracking/lookup-matter-details",
        json={"cnr_number": "DLHC010077772026"},
        headers=headers,
    )
    assert lookup.status_code == 200, lookup.text
    data = lookup.json()
    assert data["found"] is True
    assert data["source"] == "tracked_case_cache"
    assert data["client_name"] == "Apex Builders"
    assert data["opposing_party"] == "Metro Corp"
    assert data["court_forum_number"] == "Court 12"
    assert data["item_number"] == "Item 08"
    assert data["filing_date"] == "2026-02-10"
    assert data["practice_area"] == "Arbitration"

    # Bulk template includes Filing Date, Item Number, Judge Name, Next Hearing Date.
    tpl = client.get("/api/matters/imports/template?format=csv", headers=headers)
    assert tpl.status_code == 200
    header_line = tpl.text.splitlines()[0]
    for col in ("Filing Date", "Item Number", "Judge Name", "Next Hearing Date"):
        assert col in header_line

    # Bulk preview enriches missing fields from TrackedCase cache using CNR Number.
    csv_body = (
        b"Matter Title,Matter Code,Practice Area,Forum,CNR Number,Filing Date,Item Number\n"
        b"Apex Builders v. Metro Corp,IMP-DEC21-01,Arbitration,high_court,DLHC010077772026,,\n"
    )
    prev = client.post(
        "/api/matters/imports/preview",
        files={"file": ("matters.csv", io.BytesIO(csv_body), "text/csv")},
        headers=headers,
    )
    assert prev.status_code == 200, prev.text
    job = prev.json()
    commit = client.post(
        f"/api/matters/imports/{job['id']}/commit",
        json={"row_numbers": [1]},
        headers=headers,
    )
    assert commit.status_code == 200, commit.text
    listed = client.get("/api/matters/?q=IMP-DEC21-01", headers=headers)
    assert listed.status_code == 200
    created_matter = listed.json()["matters"][0]
    assert created_matter["filing_date"] == "2026-02-10"
    assert created_matter["item_number"] == "Item 08"
    assert created_matter["court_forum_number"] == "Court 12"


def test_req001_manual_draft_create_from_scratch_and_empty_shell_edit(
    client: TestClient,
) -> None:
    """REQ-001: Create from scratch persists Revision 1 immediately; legacy empty-shell creation
    still starts empty AND can now be manually authored via PATCH without requiring AI generation.
    """
    boot = _bootstrap(client, "req001")
    headers = auth_headers(boot["access_token"])
    matter = _create_matter(client, headers, matter_code="DRF-DEC21-01")

    # 1. Create from scratch with initial body -> revision 1 immediately persisted.
    scratch = client.post(
        f"/api/matters/{matter['id']}/drafts",
        json={
            "title": "Written Submissions on Preliminary Issue",
            "draft_type": "brief",
            "body": "## Preliminary Objections\n\n1. Unilateral appointment is void.",
        },
        headers=headers,
    )
    assert scratch.status_code == 200, scratch.text
    draft = scratch.json()
    assert draft["current_version_id"] is not None
    assert len(draft["versions"]) == 1
    assert draft["versions"][0]["revision"] == 1
    assert draft["versions"][0]["model_run_id"] is None
    assert "Preliminary Objections" in draft["versions"][0]["body"]

    # Reopen & revise -> revision 2 saved cleanly.
    rev2 = client.patch(
        f"/api/matters/{matter['id']}/drafts/{draft['id']}",
        json={"body": "## Preliminary Objections\n\n1. Updated manual submission."},
        headers=headers,
    )
    assert rev2.status_code == 200, rev2.text
    assert len(rev2.json()["versions"]) == 2
    assert rev2.json()["versions"][-1]["revision"] == 2

    # 2. Legacy empty-shell draft still starts with zero versions, and PATCH now creates rev 1.
    shell = client.post(
        f"/api/matters/{matter['id']}/drafts",
        json={"title": "Empty Shell Draft", "draft_type": "memo"},
        headers=headers,
    )
    assert shell.status_code == 200, shell.text
    assert shell.json()["current_version_id"] is None
    assert shell.json()["versions"] == []

    first_manual = client.patch(
        f"/api/matters/{matter['id']}/drafts/{shell.json()['id']}",
        json={"body": "Manual note written directly on an empty draft shell."},
        headers=headers,
    )
    assert first_manual.status_code == 200, first_manual.text
    assert first_manual.json()["current_version_id"] is not None
    assert len(first_manual.json()["versions"]) == 1


def test_mom002_003_004_005_court_cards_active_alerts_related_search_and_vc_links(
    client: TestClient,
) -> None:
    """MOM-002..MOM-005: Custom court cards (with ethical-wall count isolation), workspace-connected
    active alerts (walled isolation), cross-India related matter search, and hearing VC links
    (including Cisco Webex + strict HTTPS negative control).
    """
    boot = _bootstrap(client, "provakil")
    owner_headers = auth_headers(boot["access_token"])
    company_id = boot["company"]["id"]
    slug = boot["company"]["slug"]
    owner_membership_id = boot["membership"]["id"]
    member_headers, member_membership_id = _create_member_and_login(
        client,
        owner_headers,
        slug=slug,
        email="member-mom@dec21.example",
        full_name="Associate Member",
    )

    m_dhc_active = _create_matter(
        client,
        owner_headers,
        matter_code="DHC-ACT-01",
        title="Zenith Tech vs Alpha Infra (Main Petition)",
        court_name="Delhi High Court",
        client_name="Zenith Tech Pvt Ltd",
        opposing_party="Alpha Infra Ltd",
        status="active",
        cnr_number="DLHC010055552026",
    )
    m_dhc_intake = _create_matter(
        client,
        owner_headers,
        matter_code="DHC-INT-02",
        title="Zenith Tech vs Alpha Infra (Connected Interim Application)",
        court_name="Delhi High Court",
        client_name="Zenith Tech Pvt Ltd",
        opposing_party="Alpha Infra Ltd",
        status="intake",
        cnr_number="DLHC010055562026",
    )
    m_dhc_walled = _create_matter(
        client,
        owner_headers,
        matter_code="DHC-WALL-03",
        title="Confidential Walled Delhi HC Dispute",
        court_name="Delhi High Court",
        client_name="Secret Holdings",
        opposing_party="Hidden Corp",
        status="active",
        cnr_number="DLHC010055572026",
    )
    m_bom_active = _create_matter(
        client,
        owner_headers,
        matter_code="BHC-ACT-04",
        title="Bombay Commercial Suit",
        court_name="Bombay High Court",
        client_name="Coastal Shipping",
        opposing_party="Port Authority",
        status="active",
        cnr_number="MHHC010055582026",
    )
    _ = m_bom_active

    # Place an ethical wall barring member_membership_id from m_dhc_walled,
    # and seed eCourts updates + court order + suggestion + AuthorityDocument.
    SessionLocal = get_session_factory()
    with SessionLocal() as session:
        session.add(
            EthicalWall(
                company_id=company_id,
                matter_id=m_dhc_walled["id"],
                excluded_membership_id=member_membership_id,
                reason="Conflict isolation test",
                created_by_membership_id=owner_membership_id,
            )
        )
        # TrackedCaseUpdate on visible matter + one on walled matter.
        tc_vis = TrackedCase(
            company_id=company_id,
            provider="ecourtsindia",
            identity_key="cnr:DLHC010055552026",
            cnr_number="DLHC010055552026",
            court_name="Delhi High Court",
            case_title="Zenith Tech vs Alpha Infra",
        )
        tc_walled = TrackedCase(
            company_id=company_id,
            provider="ecourtsindia",
            identity_key="cnr:DLHC010055572026",
            cnr_number="DLHC010055572026",
            court_name="Delhi High Court",
            case_title="Confidential Walled Delhi HC Dispute",
        )
        session.add_all([tc_vis, tc_walled])
        session.flush()
        session.add_all(
            [
                TrackedCaseBookmark(
                    company_id=company_id,
                    tracked_case_id=tc_vis.id,
                    created_by_membership_id=owner_membership_id,
                    matter_id=m_dhc_active["id"],
                    scope_key=f"matter:{m_dhc_active['id']}",
                    active_scope_key=f"matter:{m_dhc_active['id']}",
                ),
                TrackedCaseBookmark(
                    company_id=company_id,
                    tracked_case_id=tc_walled.id,
                    created_by_membership_id=owner_membership_id,
                    matter_id=m_dhc_walled["id"],
                    scope_key=f"matter:{m_dhc_walled['id']}",
                    active_scope_key=f"matter:{m_dhc_walled['id']}",
                ),
                TrackedCaseUpdate(
                    company_id=company_id,
                    tracked_case_id=tc_vis.id,
                    update_type="order_added",
                    source_record_key="ord-vis-1",
                    title="Stay order granted by Delhi HC",
                    summary="Interim stay granted until next listing.",
                    current_hash="1" * 64,
                ),
                TrackedCaseUpdate(
                    company_id=company_id,
                    tracked_case_id=tc_walled.id,
                    update_type="order_added",
                    source_record_key="ord-walled-1",
                    title="TOP SECRET WALLED ORDER",
                    summary="Must never appear for walled member.",
                    current_hash="2" * 64,
                ),
                MatterCourtOrder(
                    matter_id=m_dhc_active["id"],
                    order_date=date.today(),
                    title="Interim Order on Maintainability",
                    summary="Court issued notice to respondent.",
                    source="ecourts",
                ),
                MatterNextHearingSuggestion(
                    company_id=company_id,
                    matter_id=m_dhc_active["id"],
                    suggested_date=date.today() + timedelta(days=20),
                    source="case_tracking",
                    source_ref_type="tracked_case",
                    source_ref_id=tc_vis.id,
                    reason="eCourts updated next hearing date.",
                ),
                AuthorityDocument(
                    source="ecourts-hc",
                    adapter_name="test",
                    court_name="High Court of Bombay",
                    forum_level="high_court",
                    document_type="judgment",
                    title="Zenith Tech Industries Ltd. v. Union of India",
                    case_reference="WP 441/2025",
                    neutral_citation="2025 BHC 441",
                    decision_date=date(2025, 6, 15),
                    canonical_key="dec21-zenith-tech-bhc-2025",
                    source_access_state="available",
                    legal_review_status="verified",
                    summary="Related procurement dispute involving Zenith Tech across India.",
                    extracted_char_count=4000,
                    language="en",
                ),
            ]
        )
        session.commit()

    # MOM-002: Custom court-wise card for Delhi High Court.
    card_resp = client.post(
        "/api/matters/court-cards",
        json={"title": "Delhi High Court Watch", "court_name": "Delhi High Court"},
        headers=owner_headers,
    )
    assert card_resp.status_code == 201, card_resp.text
    card = card_resp.json()
    assert card["pending_count"] == 2  # m_dhc_active + m_dhc_walled
    assert card["intake_count"] == 1  # m_dhc_intake
    assert card["disposed_count"] == 0
    assert card["total_count"] == 3

    # Ethical-wall isolation: walled member sees pending_count=1 (m_dhc_walled excluded!).
    member_cards = client.get("/api/matters/court-cards", headers=member_headers)
    assert member_cards.status_code == 200, member_cards.text
    m_card = next(c for c in member_cards.json()["cards"] if c["id"] == card["id"])
    assert m_card["pending_count"] == 1
    assert m_card["intake_count"] == 1
    assert m_card["total_count"] == 2

    # Delete card works cleanly.
    del_resp = client.delete(f"/api/matters/court-cards/{card['id']}", headers=owner_headers)
    assert del_resp.status_code == 204

    # MOM-003: Workspace-connected active alerts respect ethical wall!
    member_alerts = client.get("/api/matters/active-alerts", headers=member_headers)
    assert member_alerts.status_code == 200, member_alerts.text
    alerts = member_alerts.json()["alerts"]
    alert_types = {a["alert_type"] for a in alerts}
    assert "new_order" in alert_types
    assert "hearing_suggestion" in alert_types
    assert "related_matter" in alert_types
    assert all(a["matter_id"] != m_dhc_walled["id"] for a in alerts)
    assert all("TOP SECRET WALLED ORDER" not in a["title"] for a in alerts)

    # MOM-004: Related matters keyword search across workspace, tracked cases & India corpus.
    rel = client.get("/api/matters/related-search?q=Zenith%20Tech", headers=member_headers)
    assert rel.status_code == 200, rel.text
    rel_data = rel.json()
    ws_ids = {m["matter_id"] for m in rel_data["workspace_matters"]}
    assert m_dhc_active["id"] in ws_ids
    assert m_dhc_intake["id"] in ws_ids
    assert m_dhc_walled["id"] not in ws_ids
    assert any("Zenith Tech" in tc["case_title"] for tc in rel_data["tracked_cases"])
    assert any(
        "Zenith Tech Industries" in rec["title"] for rec in rel_data["indian_court_records"]
    )
    # Walled tracked case must NOT leak in related search either!
    walled_search = client.get("/api/matters/related-search?q=Walled", headers=member_headers)
    assert walled_search.status_code == 200
    assert walled_search.json()["tracked_cases"] == []

    # MOM-005: VC directory + Cisco Webex + strict HTTPS validation on hearings.
    vc_dir = client.get(
        "/api/matters/vc-directory?court=Delhi%20High%20Court",
        headers=owner_headers,
    )
    assert vc_dir.status_code == 200, vc_dir.text
    entries = vc_dir.json()["entries"]
    assert any(e["url"] == "https://www.webex.com/" for e in entries)
    assert vc_dir.json()["suggested_url"] == "https://delhihighcourt.nic.in/virtual-court"

    # Negative: non-HTTPS VC URL rejected with 422.
    bad_vc = client.post(
        f"/api/matters/{m_dhc_active['id']}/hearings",
        json={
            "hearing_on": (date.today() + timedelta(days=5)).isoformat(),
            "forum_name": "Delhi High Court",
            "purpose": "VC validation test",
            "hearing_mode": "virtual",
            "meeting_url": "javascript:alert(1)",
        },
        headers=owner_headers,
    )
    assert bad_vc.status_code == 422

    # Negative: physical hearing with meeting_url rejected with 422.
    phys_vc = client.post(
        f"/api/matters/{m_dhc_active['id']}/hearings",
        json={
            "hearing_on": (date.today() + timedelta(days=6)).isoformat(),
            "forum_name": "Delhi High Court",
            "purpose": "Physical mode guard",
            "hearing_mode": "physical",
            "meeting_url": "https://www.webex.com/",
        },
        headers=owner_headers,
    )
    assert phys_vc.status_code == 422

    # Positive: create virtual hearing with Cisco Webex link and edit via /details endpoint.
    good_vc = client.post(
        f"/api/matters/{m_dhc_active['id']}/hearings",
        json={
            "hearing_on": (date.today() + timedelta(days=7)).isoformat(),
            "forum_name": "Delhi High Court",
            "purpose": "Virtual hearing arguments",
            "hearing_mode": "virtual",
            "meeting_url": "https://www.webex.com/",
        },
        headers=owner_headers,
    )
    assert good_vc.status_code == 200, good_vc.text
    assert good_vc.json()["meeting_url"] == "https://www.webex.com/"
    assert good_vc.json()["hearing_mode"] == "virtual"

    patched = client.patch(
        f"/api/matters/{m_dhc_active['id']}/hearings/{good_vc.json()['id']}/details",
        json={
            "hearing_mode": "hybrid",
            "meeting_url": "https://delhihighcourt.nic.in/virtual-court",
        },
        headers=owner_headers,
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()["hearing_mode"] == "hybrid"
    assert patched.json()["meeting_url"] == "https://delhihighcourt.nic.in/virtual-court"


def test_prod_trigram_search_hygiene_related_matters_and_proper_noun_bounds() -> None:
    """2026-12-21 live prod regression:
    1) MOM-004 related-matter search on PostgreSQL must query ONLY immutable
       pg_trgm-indexed expressions (party/title, citation, court_name) — never
       unindexed summary/case_number columns and never <3-char trigram probes.
    2) BUG-001 proper-noun group extraction must not treat sentence-initial
       legal adjectives ('Unilateral') as party tokens or emit redundant
       fallback cross-pairs once an adjacent case-name pair is found.
    """
    from sqlalchemy.dialects import postgresql

    from caseops_api.services.authorities import _proper_noun_candidate_groups
    from caseops_api.services.court_cards import _build_indian_court_record_probes

    # 1. PostgreSQL probes for a pure party/case-name query hit ONLY party_trgm.
    pg_party_probes = _build_indian_court_record_probes(
        cleaned="Perkins Eastman",
        pattern="%Perkins Eastman%",
        is_pg=True,
    )
    assert len(pg_party_probes) == 1
    party_sql = str(
        pg_party_probes[0].compile(
            dialect=postgresql.dialect(),
            compile_kwargs={"literal_binds": True},
        )
    ).casefold()
    assert "parties_json" in party_sql and "title" in party_sql
    assert "summary" not in party_sql
    assert "case_number" not in party_sql

    # 2. Alphanumeric/citation query hits party_trgm + citation_trgm (never summary/court).
    pg_cit_probes = _build_indian_court_record_probes(
        cleaned="NorthstarSolar8500d1",
        pattern="%NorthstarSolar8500d1%",
        is_pg=True,
    )
    assert len(pg_cit_probes) == 2
    for clause in pg_cit_probes:
        sql = str(
            clause.compile(
                dialect=postgresql.dialect(),
                compile_kwargs={"literal_binds": True},
            )
        ).casefold()
        assert "summary" not in sql
        assert "case_number" not in sql

    # 3. Court query hits party_trgm + court_name_trgm.
    pg_court_probes = _build_indian_court_record_probes(
        cleaned="Delhi High Court",
        pattern="%Delhi High Court%",
        is_pg=True,
    )
    assert len(pg_court_probes) == 2
    assert any(
        "court_name"
        in str(
            clause.compile(
                dialect=postgresql.dialect(),
                compile_kwargs={"literal_binds": True},
            )
        ).casefold()
        for clause in pg_court_probes
    )

    # 4. <3-char queries skip PG trigram scans altogether.
    assert _build_indian_court_record_probes(cleaned="AB", pattern="%AB%", is_pg=True) == []

    # 5. Proper-noun group extraction ignores "Unilateral" and returns ONLY ["Perkins", "Eastman"].
    groups = _proper_noun_candidate_groups(
        "Unilateral appointment of sole arbitrator Section 12(5) "
        "Arbitration and Conciliation Act Perkins Eastman"
    )
    assert groups == [["Perkins", "Eastman"]]

    # Long analytical prompt with fictional contract parties + trailing precedent stays <= 2 groups.
    long_groups = _proper_noun_candidate_groups(
        "Evaluate Northstar vs BluePeak Vendor MSA against Section 12(5) "
        "of the Arbitration Act and Perkins Eastman"
    )
    assert len(long_groups) == 2
    assert ["Perkins", "Eastman"] in long_groups

