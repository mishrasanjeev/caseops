"""Seed local Docker PostgreSQL with the `test-legal` QA workspace & Bugs (6) fixtures.

Reads credentials strictly from environment variables (never hardcoded):
  CASEOPS_DATABASE_URL       (required, loopback PostgreSQL only)
  CASEOPS_LOCAL_TEST_SLUG    (default: test-legal)
  CASEOPS_LOCAL_TEST_EMAIL   (default: ram@testfirm.com)
  CASEOPS_LOCAL_TEST_PASSWORD (required)

Idempotent: safe to re-run against the same local Docker database.
"""

from __future__ import annotations

import hashlib
import json
import os
import sys
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from urllib.parse import urlparse

REPO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO_ROOT / "apps" / "api" / "src"))

from sqlalchemy import select  # noqa: E402

from caseops_api.core.security import hash_password  # noqa: E402
from caseops_api.db.models import (  # noqa: E402
    AuthorityCitation,
    AuthorityCitationTreatment,
    AuthorityDocument,
    BillingSubscription,
    Client,
    ClientKycStatus,
    Company,
    CompanyMembership,
    Contract,
    ContractClause,
    Court,
    Judge,
    JudgeDecisionIndex,
    Matter,
    MatterAttachment,
    MatterAttachmentChunk,
    MatterClientAssignment,
    MatterComplianceExtractionRun,
    MatterComplianceItem,
    MatterCourtOrder,
    MatterHearing,
    MatterProceedingSignal,
    MatterStatus,
    MatterTask,
    MembershipRole,
    MockHearingQuestion,
    MockHearingResponse,
    MockHearingSession,
    OutsideCounsel,
    OutsideCounselPanelStatus,
    User,
)
from caseops_api.db.session import get_session_factory  # noqa: E402
from caseops_api.scripts.seed_statutes import _seed as seed_statutes  # noqa: E402
from caseops_api.services.matter_tags import ensure_default_matter_tags  # noqa: E402


def _assert_loopback_db(url: str) -> None:
    parsed = urlparse(url.replace("postgresql+psycopg://", "postgresql://"))
    if parsed.hostname not in {"127.0.0.1", "localhost", "::1"}:
        raise SystemExit(f"Refusing to seed non-loopback database host: {parsed.hostname!r}")


def _ensure_user_membership(
    session,
    *,
    company: Company,
    email: str,
    full_name: str,
    password: str,
    role: MembershipRole,
) -> tuple[User, CompanyMembership]:
    user = session.scalar(select(User).where(User.email == email.lower()))
    if user is None:
        user = User(
            email=email.lower(),
            full_name=full_name,
            password_hash=hash_password(password),
            is_active=True,
        )
        session.add(user)
        session.flush()
    else:
        user.password_hash = hash_password(password)
        user.is_active = True
    membership = session.scalar(
        select(CompanyMembership).where(
            CompanyMembership.company_id == company.id,
            CompanyMembership.user_id == user.id,
        )
    )
    if membership is None:
        membership = CompanyMembership(
            company_id=company.id,
            user_id=user.id,
            role=role,
            is_active=True,
        )
        session.add(membership)
        session.flush()
    else:
        membership.role = role
        membership.is_active = True
    return user, membership


def main() -> int:
    db_url = os.environ.get("CASEOPS_DATABASE_URL", "").strip()
    if not db_url:
        raise SystemExit("CASEOPS_DATABASE_URL is required")
    _assert_loopback_db(db_url)

    slug = os.environ.get("CASEOPS_LOCAL_TEST_SLUG", "test-legal").strip()
    email = os.environ.get("CASEOPS_LOCAL_TEST_EMAIL", "ram@testfirm.com").strip()
    password = os.environ.get("CASEOPS_LOCAL_TEST_PASSWORD", "").strip()
    if not password:
        raise SystemExit("CASEOPS_LOCAL_TEST_PASSWORD is required")

    now = datetime.now(UTC)
    today = now.date()

    with get_session_factory()() as session:
        # 1. Seed statutes catalog (includes Industrial Disputes Act, 1947).
        seed_statutes(session)

        # 2. Ensure `test-legal` company & active unlimited manual subscription.
        company = session.scalar(select(Company).where(Company.slug == slug))
        if company is None:
            company = Company(
                name="Test Legal Associates",
                slug=slug,
                tenant_key=slug,
                company_type="law_firm",
                primary_contact_email=email,
                is_active=True,
            )
            session.add(company)
            session.flush()

        sub = session.scalar(
            select(BillingSubscription).where(BillingSubscription.company_id == company.id)
        )
        if sub is None:
            session.add(
                BillingSubscription(
                    company_id=company.id,
                    status="manual_active",
                    segment="law_firm",
                    source="local_docker_bugs6_seed",
                    externally_billable=False,
                    entitlement_overrides_json={
                        "ip_workspace": True,
                        "ip_registry_sync": True,
                        "ip_deadline_automation": True,
                        "ip_notification_automation": True,
                        "ip_filing_operations": True,
                        "ip_watch": True,
                        "ip_costs": True,
                        "ip_rule_governance": True,
                    },
                )
            )
            session.flush()

        # 3. Seed owner (`ram@testfirm.com`), partner, team leader, and 2 team members.
        _, owner_m = _ensure_user_membership(
            session,
            company=company,
            email=email,
            full_name="Ram Gupta",
            password=password,
            role=MembershipRole.OWNER,
        )
        _, partner_m = _ensure_user_membership(
            session,
            company=company,
            email="partner@testfirm.com",
            full_name="Meera Deshmukh",
            password=password,
            role=MembershipRole.PARTNER,
        )
        _, lead_m = _ensure_user_membership(
            session,
            company=company,
            email="lead@testfirm.com",
            full_name="Arjun Nair",
            password=password,
            role=MembershipRole.MEMBER,
        )
        _, member1_m = _ensure_user_membership(
            session,
            company=company,
            email="member1@testfirm.com",
            full_name="Priya Menon",
            password=password,
            role=MembershipRole.MEMBER,
        )
        _, _member2_m = _ensure_user_membership(
            session,
            company=company,
            email="member2@testfirm.com",
            full_name="Rohan Kulkarni",
            password=password,
            role=MembershipRole.MEMBER,
        )

        # Ensure all 47 default legal matter tags exist.
        ensure_default_matter_tags(session, company_id=company.id)

        # 4. Seed verified & unverified clients.
        verified_client = session.scalar(
            select(Client).where(
                Client.company_id == company.id,
                Client.name == "Trident Consumer Solutions Pvt Ltd",
            )
        )
        if verified_client is None:
            verified_client = Client(
                company_id=company.id,
                name="Trident Consumer Solutions Pvt Ltd",
                client_type="corporate",
                primary_contact_name="Vikram Rao",
                primary_contact_email="vikram.rao@trident-qa.example",
                primary_contact_phone="+919811122233",
                city="New Delhi",
                state="Delhi",
                country="India",
                postal_code="110001",
                pan="ABCDE1234F",
                kyc_status=ClientKycStatus.VERIFIED,
            )
            session.add(verified_client)
            session.flush()
        else:
            verified_client.client_type = "corporate"
            verified_client.kyc_status = ClientKycStatus.VERIFIED

        unverified_client = session.scalar(
            select(Client).where(
                Client.company_id == company.id,
                Client.name == "Pending KYC Enterprises",
            )
        )
        if unverified_client is None:
            unverified_client = Client(
                company_id=company.id,
                name="Pending KYC Enterprises",
                client_type="corporate",
                primary_contact_name="Suresh Jain",
                primary_contact_email="suresh@pending-kyc.example",
                kyc_status=ClientKycStatus.REQUIRED,
            )
            session.add(unverified_client)
            session.flush()
        else:
            unverified_client.client_type = "corporate"
            unverified_client.kyc_status = ClientKycStatus.REQUIRED

        # 5. Seed Court + Judge master + 8 ecourts-hc indexed judgments + Shepard's citations.
        delhi_hc = session.scalar(select(Court).where(Court.id == "delhi-hc"))
        if delhi_hc is None:
            delhi_hc = Court(
                id="delhi-hc",
                name="Delhi High Court",
                short_name="DHC",
                forum_level="high_court",
                jurisdiction="Delhi",
                seat_city="New Delhi",
                is_active=True,
            )
            session.add(delhi_hc)
            session.flush()

        judge_amit = session.scalar(
            select(Judge).where(
                Judge.court_id == delhi_hc.id,
                Judge.full_name == "Justice Amit Mahajan",
            )
        )
        if judge_amit is None:
            judge_amit = Judge(
                court_id=delhi_hc.id,
                full_name="Justice Amit Mahajan",
                honorific="Hon'ble Mr. Justice",
                current_position="Judge",
                source_name="delhi_high_court_official",
                is_active=True,
            )
            session.add(judge_amit)
            session.flush()

        authority_docs: list[AuthorityDocument] = []
        sample_cases = [
            (
                "BUGS6-DHC-01",
                "Apex Builders v. Union of India (2025 DHC 1001)",
                "The interim relief application is allowed and stay is granted pending disposal. "
                "The petition is allowed on merits against the respondent. "
                "Following settled principles under Section 25F of the Industrial Disputes Act, 1947, "
                "retrenchment without one month's written notice or retrenchment compensation is void ab initio.",
                "en",
                date(2025, 4, 15),
                "allowed",
            ),
            (
                "BUGS6-DHC-02",
                "Trident Commercial v. Metro Infrastructure (2025 DHC 1002)",
                "Interim stay application is dismissed and interim relief is refused. "
                "Notice is issued to the respondent returnable in four weeks. "
                "The bench observed that Section 25F Industrial Disputes Act notice requirements "
                "apply strictly to workmen with 240 days of continuous service under Section 25B.",
                "en",
                date(2025, 6, 20),
                "dismissed",
            ),
            (
                "BUGS6-DHC-03",
                "Shakti Logistics v. Horizon Corp (2025 DHC 1003)",
                "The petition is allowed with costs and interim injunction is granted. "
                "Adjournment requested by counsel was refused and the hearing proceeded on merits.",
                "en",
                date(2025, 8, 10),
                "allowed",
            ),
            (
                "BUGS6-DHC-04",
                "Verma Exports v. Capital Ventures (2024 DHC 2004)",
                "The writ petition is dismissed as devoid of merit. Stay application refused. "
                "Parties declined settlement and contested the dispute on merits.",
                "en",
                date(2024, 11, 5),
                "dismissed",
            ),
            (
                "BUGS6-DHC-05",
                "Zenith Manufacturing v. Labour Commissioner (2024 DHC 2005)",
                "Petition allowed. Termination of employment without domestic enquiry or notice under "
                "Section 25F and Section 11A of the Industrial Disputes Act, 1947 is illegal retrenchment. "
                "Reinstatement with back wages ordered.",
                "en",
                date(2024, 9, 12),
                "allowed",
            ),
            (
                "BUGS6-DHC-06",
                "Kiran Retailers v. Apex Logistics (2023 DHC 3006)",
                "The commercial suit is allowed and interim relief is granted. "
                "Parties entered a mediated settlement recorded by the Court.",
                "en",
                date(2023, 7, 18),
                "allowed",
            ),
            (
                "BUGS6-DHC-07",
                "Mehta Textiles v. Union of India (2023 DHC 3007)",
                "Hearing adjourned on joint request of counsel. Notice issued on stay application.",
                "en",
                date(2023, 5, 22),
                "adjourned",
            ),
            (
                "BUGS6-DHC-08",
                "राम प्रकाश बनाम दिल्ली राज्य (2025 DHC 4008)",
                "यह याचिका औद्योगिक विवाद अधिनियम 1947 की धारा 25F के अंतर्गत सेवा समाप्ति के विरुद्ध है। "
                "न्यायालय ने पाया कि बिना नोटिस और मुआवजे के छंटनी अवैध है और कर्मचारी की बहाली का आदेश दिया।",
                "hi",
                date(2025, 10, 1),
                "allowed",
            ),
        ]
        for key, title, body, lang, dec_date, outcome in sample_cases:
            canonical_key = f"ecourts-hc:{key}"
            doc = session.scalar(
                select(AuthorityDocument).where(AuthorityDocument.canonical_key == canonical_key)
            )
            full_text = body + " " + (
                "Detailed legal reasoning on commercial, employment, and statutory compliance. " * 45
            )
            if doc is None:
                doc = AuthorityDocument(
                    source="ecourts-hc",
                    adapter_name="ecourts-hc-bulk",
                    court_name="Delhi High Court",
                    forum_level="high_court",
                    document_type="judgment",
                    title=title,
                    case_reference=key,
                    bench_name="Single Bench — Justice Amit Mahajan",
                    neutral_citation=title.split("(")[-1].rstrip(")"),
                    decision_date=dec_date,
                    canonical_key=canonical_key,
                    provider_document_id=key,
                    publisher_name="Delhi High Court eCourts Corpus",
                    jurisdiction="Delhi",
                    source_category="court_corpus",
                    authority_status="binding",
                    binding_status="binding",
                    content_hash=hashlib.sha256(full_text.encode("utf-8")).hexdigest(),
                    source_access_state="available",
                    legal_review_status="approved",
                    summary=body[:320],
                    document_text=full_text,
                    extracted_char_count=len(full_text),
                    language=lang,
                    case_number=key,
                    judges_json=["Justice Amit Mahajan"],
                    outcome_label=outcome,
                )
                session.add(doc)
                session.flush()
            authority_docs.append(doc)
            existing_jdi = session.scalar(
                select(JudgeDecisionIndex).where(
                    JudgeDecisionIndex.judge_id == judge_amit.id,
                    JudgeDecisionIndex.authority_document_id == doc.id,
                )
            )
            if existing_jdi is None:
                session.add(
                    JudgeDecisionIndex(
                        judge_id=judge_amit.id,
                        authority_document_id=doc.id,
                        role="author",
                        year=dec_date.year,
                        matched_alias="Justice Amit Mahajan",
                        match_confidence=1.0,
                        raw_judge_name="HON'BLE MR. JUSTICE AMIT MAHAJAN",
                        mapping_status="verified",
                        is_analytics_eligible=True,
                    )
                )

        # Seed Shepard's citations onto BUGS6-DHC-01 (Followed + Distinguished + Questioned).
        target_doc = authority_docs[0]
        for citing_doc, treatment, excerpt in [
            (
                authority_docs[1],
                AuthorityCitationTreatment.FOLLOWED,
                "Explicitly followed the ratio on mandatory notice under Section 25F.",
            ),
            (
                authority_docs[2],
                AuthorityCitationTreatment.DISTINGUISHED,
                "Distinguished on facts where employee was in managerial cadre.",
            ),
            (
                authority_docs[3],
                AuthorityCitationTreatment.QUESTIONED,
                "Questioned the automatic full back-wages presumption in short-tenure cases.",
            ),
        ]:
            existing_cit = session.scalar(
                select(AuthorityCitation).where(
                    AuthorityCitation.source_authority_document_id == citing_doc.id,
                    AuthorityCitation.cited_authority_document_id == target_doc.id,
                )
            )
            if existing_cit is None:
                session.add(
                    AuthorityCitation(
                        source_authority_document_id=citing_doc.id,
                        cited_authority_document_id=target_doc.id,
                        citation_text=target_doc.neutral_citation or target_doc.title,
                        normalized_reference=target_doc.case_reference or target_doc.title,
                        treatment=treatment,
                        treatment_evidence_text=excerpt,
                        treatment_confidence=0.92,
                        treatment_classified_at=now,
                        proposition_text="Mandatory retrenchment notice under Section 25F ID Act",
                        paragraph_ref="Para 14",
                        statutory_outcome="applied",
                    )
                )

        # 6. Seed primary showcase Matter (Active, Delhi HC, Justice Amit Mahajan, verified client).
        primary_matter = session.scalar(
            select(Matter).where(
                Matter.company_id == company.id,
                Matter.matter_code == "MTR-2026-B6-01",
            )
        )
        if primary_matter is None:
            primary_matter = Matter(
                company_id=company.id,
                matter_code="MTR-2026-B6-01",
                title="Trident Commercial Dispute v. Metro Infrastructure",
                client_name=verified_client.name,
                opposing_party="Metro Infrastructure Ltd",
                practice_area="Commercial",
                forum_level="high_court",
                court_id=delhi_hc.id,
                court_name="Delhi High Court",
                judge_name="HON'BLE MR. JUSTICE AMIT MAHAJAN",
                case_number="CS(COMM) 412/2026",
                status=MatterStatus.ACTIVE,
                assignee_membership_id=owner_m.id,
                next_hearing_on=today + timedelta(days=10),
                filing_date=today - timedelta(days=90),
            )
            session.add(primary_matter)
            session.flush()
            session.add(
                MatterClientAssignment(
                    matter_id=primary_matter.id,
                    client_id=verified_client.id,
                    role="primary",
                    is_primary=True,
                )
            )

        # Seed an idle >30d active matter for Portfolio BUG-073 card verification.
        idle_matter = session.scalar(
            select(Matter).where(
                Matter.company_id == company.id,
                Matter.matter_code == "MTR-2026-IDLE-30",
            )
        )
        if idle_matter is None:
            idle_matter = Matter(
                company_id=company.id,
                matter_code="MTR-2026-IDLE-30",
                title="Dormant Commercial Recovery Suit",
                client_name=verified_client.name,
                opposing_party="Old Debtor Corp",
                practice_area="Civil",
                forum_level="high_court",
                court_name="Delhi High Court",
                status=MatterStatus.ACTIVE,
                assignee_membership_id=owner_m.id,
                updated_at=now - timedelta(days=45),
                created_at=now - timedelta(days=60),
            )
            session.add(idle_matter)
            session.flush()

        # Seed a restricted matter for Team Management bulk-assignment testing.
        team_matter = session.scalar(
            select(Matter).where(
                Matter.company_id == company.id,
                Matter.matter_code == "MTR-2026-TEAM-01",
            )
        )
        if team_matter is None:
            team_matter = Matter(
                company_id=company.id,
                matter_code="MTR-2026-TEAM-01",
                title="Apex Labour Arbitration Reference",
                client_name=verified_client.name,
                opposing_party="Eastern Logistics Ltd",
                practice_area="Labour",
                forum_level="high_court",
                court_name="Delhi High Court",
                status=MatterStatus.ACTIVE,
                restricted_access=True,
                assignee_membership_id=owner_m.id,
            )
            session.add(team_matter)
            session.flush()

        # 7. Seed Past & Future Hearings + Court Order + Proceeding Signals & Compliance Items.
        existing_hearings = session.scalars(
            select(MatterHearing).where(MatterHearing.matter_id == primary_matter.id)
        ).all()
        if not existing_hearings:
            session.add(
                MatterHearing(
                    company_id=company.id,
                    matter_id=primary_matter.id,
                    hearing_on=today - timedelta(days=12),
                    forum_name="Delhi High Court — Court No. 14",
                    judge_name="Justice Amit Mahajan",
                    purpose="Preliminary Admission Hearing",
                    status="scheduled",
                )
            )
            session.add(
                MatterHearing(
                    company_id=company.id,
                    matter_id=primary_matter.id,
                    hearing_on=today + timedelta(days=10),
                    forum_name="Delhi High Court — Court No. 14",
                    judge_name="Justice Amit Mahajan",
                    purpose="Arguments on Interim Relief",
                    status="scheduled",
                )
            )

        existing_orders = session.scalars(
            select(MatterCourtOrder).where(MatterCourtOrder.matter_id == primary_matter.id)
        ).all()
        if not existing_orders:
            order = MatterCourtOrder(
                matter_id=primary_matter.id,
                title="Interim Notice & Affidavit Direction Order",
                order_date=today - timedelta(days=5),
                summary="Respondent directed to file counter affidavit within 2 weeks.",
                order_text=(
                    "Notice issued. Respondent directed to file counter affidavit within 14 days. "
                    "Rejoinder thereafter."
                ),
                bench_name="Court No. 14",
                judge_names_json=["Justice Amit Mahajan"],
                source="delhi_high_court_live",
                source_reference="https://delhihighcourt.nic.in/app/show-order/CS-COMM-412-2026",
                order_kind="interim_order",
                is_interim_order=True,
            )
            session.add(order)
            session.flush()
            sig_hash = hashlib.sha256(
                f"{order.id}:counter-affidavit".encode("utf-8")
            ).hexdigest()
            session.add(
                MatterProceedingSignal(
                    company_id=company.id,
                    matter_id=primary_matter.id,
                    court_order_id=order.id,
                    signal_type="compliance_direction",
                    signal_text="File counter affidavit within 2 weeks",
                    action_required="Respondent directed to file counter affidavit within 14 days.",
                    due_on=today + timedelta(days=9),
                    review_status="review_required",
                    confidence_label="medium",
                    source_snippet="Respondent directed to file counter affidavit within 14 days.",
                    parser_version="deterministic-v1",
                    source_hash=sig_hash,
                    dedupe_key=f"seed-signal-{order.id}",
                )
            )
            seeded_order_id = order.id
        else:
            existing_orders[0].order_kind = "interim_order"
            seeded_order_id = existing_orders[0].id
            for sig in session.scalars(
                select(MatterProceedingSignal).where(
                    MatterProceedingSignal.matter_id == primary_matter.id,
                    MatterProceedingSignal.signal_type == "direction",
                )
            ):
                sig.signal_type = "compliance_direction"

        # 8. Seed indexed attachment + mock hearing session for File Q&A & Predictive Scorecard.
        existing_att = session.scalar(
            select(MatterAttachment).where(MatterAttachment.matter_id == primary_matter.id)
        )
        if existing_att is None:
            chunk_text = (
                "Trident Consumer Solutions Pvt Ltd filed CS(COMM) 412/2026 before the "
                "Delhi High Court seeking recovery of INR 45,00,000 against Metro Infrastructure Ltd "
                "for breach of the Supply Agreement dated 15-01-2026."
            )
            att = MatterAttachment(
                matter_id=primary_matter.id,
                uploaded_by_membership_id=owner_m.id,
                original_filename="plaint-trident-commercial-2026.pdf",
                content_type="application/pdf",
                size_bytes=2048,
                storage_key="local-seed/plaint-trident-commercial-2026.pdf",
                sha256_hex=hashlib.sha256(chunk_text.encode("utf-8")).hexdigest(),
                processing_status="indexed",
                extracted_char_count=len(chunk_text),
                extracted_text=chunk_text,
                processed_at=now,
                document_type="complaint_petition",
                lifecycle_stage="initiation",
                document_date=today - timedelta(days=30),
            )
            session.add(att)
            session.flush()
            session.add(
                MatterAttachmentChunk(
                    attachment_id=att.id,
                    chunk_index=0,
                    content=chunk_text,
                    token_count=len(chunk_text.split()),
                )
            )
        elif existing_att.document_type == "plaint":
            existing_att.document_type = "complaint_petition"

        existing_mock = session.scalar(
            select(MockHearingSession).where(MockHearingSession.matter_id == primary_matter.id)
        )
        if existing_mock is None:
            mh = MockHearingSession(
                company_id=company.id,
                matter_id=primary_matter.id,
                created_by_membership_id=owner_m.id,
                mode="counsel_practice",
                participant_label="Lead Counsel",
                status="completed",
                review_status="reviewed",
                disclaimer="Preparation aid grounded in matter documents only.",
                total_questions=3,
                answered_questions=3,
                unsupported_assertion_count=0,
                missing_document_reference_count=0,
                contradiction_count=0,
                review_required_count=0,
                average_response_seconds=52.0,
                started_at=now - timedelta(minutes=15),
                completed_at=now - timedelta(minutes=5),
            )
            session.add(mh)
            session.flush()
            for q_idx in range(1, 4):
                quote = "Supply Agreement dated 15-01-2026: INR 45,00,000 payable within 30 days."
                q = MockHearingQuestion(
                    company_id=company.id,
                    matter_id=primary_matter.id,
                    session_id=mh.id,
                    turn_index=q_idx,
                    category="document_support",
                    question_text=f"Explain the contractual basis for claim item {q_idx}.",
                    reason="Verify claim basis against Supply Agreement",
                    source_quote=quote,
                    difficulty_label="standard",
                    status="answered",
                )
                session.add(q)
                session.flush()
                ans_text = (
                    "As recorded in the Supply Agreement dated 15-01-2026 and plaint, "
                    "Metro Infrastructure defaulted on INR 45,00,000 payable within 30 days."
                )
                session.add(
                    MockHearingResponse(
                        company_id=company.id,
                        matter_id=primary_matter.id,
                        session_id=mh.id,
                        question_id=q.id,
                        response_text=ans_text,
                        response_word_count=len(ans_text.split()),
                        elapsed_seconds=42 + q_idx * 5,
                        answered_question=True,
                        consistency_with_affidavit=True,
                        unsupported_assertion_added=False,
                        missing_document_reference=False,
                        contradiction_with_source=False,
                        response_completeness="high",
                        confidence_label="high",
                        feedback_text="Grounded in plaint and Supply Agreement.",
                        source_quote=quote,
                        evaluation_json=json.dumps(
                            {
                                "supported_claims": 2,
                                "unsupported_claims": 0,
                                "consistency_score": 0.9,
                            }
                        ),
                        review_required=False,
                        review_status="reviewed",
                    )
                )
        else:
            existing_mock.mode = "counsel_practice"
            for q in session.scalars(
                select(MockHearingQuestion).where(MockHearingQuestion.session_id == existing_mock.id)
            ):
                if q.category == "document_grounding":
                    q.category = "document_support"
            for resp in session.scalars(
                select(MockHearingResponse).where(MockHearingResponse.session_id == existing_mock.id)
            ):
                if resp.response_completeness == "complete":
                    resp.response_completeness = "high"

        # 9. Seed Outside Counsel profiles (1 active, 1 inactive) for BUG-064..068 & OC Enhancement.
        active_oc = session.scalar(
            select(OutsideCounsel).where(
                OutsideCounsel.company_id == company.id,
                OutsideCounsel.primary_contact_email == "adv.sharma@counsel-qa.example",
            )
        )
        if active_oc is None:
            session.add(
                OutsideCounsel(
                    company_id=company.id,
                    name="Adv. Raghav Sharma Chambers",
                    primary_contact_name="Raghav Sharma",
                    primary_contact_email="adv.sharma@counsel-qa.example",
                    primary_contact_phone="+919810011223",
                    firm_city="New Delhi",
                    jurisdictions_json=["India"],
                    practice_areas_json=["Commercial", "Arbitration"],
                    panel_status=OutsideCounselPanelStatus.ACTIVE,
                    internal_notes="Senior High Court arguing counsel.",
                )
            )
        inactive_oc = session.scalar(
            select(OutsideCounsel).where(
                OutsideCounsel.company_id == company.id,
                OutsideCounsel.primary_contact_email == "inactive.counsel@counsel-qa.example",
            )
        )
        if inactive_oc is None:
            session.add(
                OutsideCounsel(
                    company_id=company.id,
                    name="Former Panel Counsel LLP",
                    primary_contact_name="K. Nair",
                    primary_contact_email="inactive.counsel@counsel-qa.example",
                    primary_contact_phone="+919810099887",
                    firm_city="Mumbai",
                    jurisdictions_json=["India"],
                    practice_areas_json=["Civil"],
                    panel_status=OutsideCounselPanelStatus.INACTIVE,
                    internal_notes="Inactive panel member for Archive verification.",
                )
            )

        # 10. Seed a Contract for BUG-050..063 verification.
        existing_contract = session.scalar(
            select(Contract).where(
                Contract.company_id == company.id,
                Contract.contract_code == "CTR-2026-B6-01",
            )
        )
        if existing_contract is None:
            ctr = Contract(
                company_id=company.id,
                contract_code="CTR-2026-B6-01",
                title="Trident Master Supply Agreement",
                contract_type="Master Services Agreement",
                contract_type_key="master_services_agreement",
                counterparty_name="Metro Infrastructure Ltd",
                status="executed",
                currency="INR",
                total_value_minor=450000000,
                effective_on=today - timedelta(days=60),
                expires_on=today + timedelta(days=305),
                jurisdiction="New Delhi, India",
                owner_membership_id=owner_m.id,
            )
            session.add(ctr)
            session.flush()
            for c_idx in range(1, 6):
                session.add(
                    ContractClause(
                        contract_id=ctr.id,
                        created_by_membership_id=owner_m.id,
                        clause_type="termination" if c_idx == 1 else "indemnity",
                        title=f"Clause {c_idx}: Commercial Liability & Notice",
                        clause_text=(
                            f"Either party may terminate with 30 days written notice (clause {c_idx})."
                        ),
                        risk_level="high" if c_idx == 1 else "medium",
                        extracted_by_ai=True,
                    )
                )
        else:
            existing_contract.contract_type = "Master Services Agreement"
            existing_contract.contract_type_key = "master_services_agreement"
            existing_contract.status = "executed"

        # 11. Seed a user-created Task for BUG-018.
        existing_task = session.scalar(
            select(MatterTask).where(MatterTask.matter_id == primary_matter.id)
        )
        if existing_task is None:
            session.add(
                MatterTask(
                    company_id=company.id,
                    matter_id=primary_matter.id,
                    title="Prepare Rejoinder Affidavit Bundle",
                    description="Compile annexures and index for rejoinder.",
                    due_on=today + timedelta(days=5),
                    priority="high",
                    status="todo",
                    created_by_membership_id=owner_m.id,
                    owner_membership_id=member1_m.id,
                )
            )
        elif existing_task.status == "pending":
            existing_task.status = "todo"

        # 12. Ensure TenantAIPolicy enables Ask Workspace and Predictive Intelligence locally.
        from caseops_api.db.models import TenantAIPolicy

        ai_policy = session.scalar(
            select(TenantAIPolicy).where(TenantAIPolicy.company_id == company.id)
        )
        if ai_policy is None:
            session.add(
                TenantAIPolicy(
                    company_id=company.id,
                    workspace_assistant_enabled=True,
                    predictive_bench_strategy_enabled=True,
                )
            )
        else:
            ai_policy.workspace_assistant_enabled = True
            ai_policy.predictive_bench_strategy_enabled = True

        session.commit()

        # Run canonical compliance extraction on the seeded court order (honoring PG tail protocol).
        from caseops_api.services.compliance_extraction import (
            run_compliance_extraction_for_order,
        )
        from caseops_api.services.session_context import SessionContext

        owner_user = session.get(User, owner_m.user_id)
        seeded_order = session.get(MatterCourtOrder, seeded_order_id)
        if owner_user is not None and seeded_order is not None:
            owner_ctx = SessionContext(
                user=owner_user,
                company=company,
                membership=owner_m,
            )
            existing_ci = session.scalar(
                select(MatterComplianceItem).where(
                    MatterComplianceItem.matter_id == primary_matter.id
                )
            )
            if existing_ci is None:
                run_compliance_extraction_for_order(
                    session,
                    matter=primary_matter,
                    order=seeded_order,
                    actor_membership_id=owner_m.id,
                    context=owner_ctx,
                )
                session.commit()

        print(
            json.dumps(
                {
                    "seeded": True,
                    "company_slug": company.slug,
                    "company_id": company.id,
                    "owner_email": email,
                    "primary_matter_id": primary_matter.id,
                    "idle_matter_id": idle_matter.id,
                    "team_matter_id": team_matter.id,
                    "partner_membership_id": partner_m.id,
                    "lead_membership_id": lead_m.id,
                    "member1_membership_id": member1_m.id,
                },
                indent=2,
            )
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
