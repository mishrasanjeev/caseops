"""BUG-100..105 regression tests for Predictive Intelligence pipeline."""
from __future__ import annotations

import json
from datetime import date, timedelta
from uuid import uuid4

from fastapi.testclient import TestClient
from sqlalchemy import select

from caseops_api.db.models import (
    AffidavitIntelligenceRun,
    AffidavitIntelligenceRunStatus,
    AffidavitStatement,
    AffidavitStatementType,
    AuthorityDocument,
    AuthorityDocumentType,
    Court,
    Judge,
    JudgeDecisionIndex,
    Matter,
    MatterAttachment,
    MatterComplianceExtractionRun,
    MatterComplianceExtractionStatus,
    MatterComplianceItem,
    MatterComplianceReviewStatus,
    MatterComplianceStatus,
    MatterCourtOrder,
    MatterDeadline,
    MatterDeadlineStatus,
    MatterHearing,
    MatterHearingStatus,
    MatterProceedingReviewStatus,
    MatterProceedingSignal,
    MatterProceedingSignalType,
    MatterStayStatus,
    MockHearingQuestion,
    MockHearingQuestionStatus,
    MockHearingResponse,
    MockHearingSession,
    MockHearingSessionStatus,
    PredictiveOutcomeAggregateSnapshot,
    PredictiveOutcomeClassification,
)
from caseops_api.db.session import get_session_factory
from caseops_api.services.authority_sources import (
    is_source_allowed_for_predictive_aggregates,
    list_predictive_aggregate_authority_source_keys,
)
from caseops_api.services.predictive_outcomes import (
    backfill_predictive_outcomes,
    classify_authority_document,
    load_predictive_aggregate_snapshots_for_matter,
    refresh_predictive_aggregate_snapshots,
    stats_to_dict,
)
from caseops_api.services.source_actions import authority_source_verified
from tests.test_auth_company import auth_headers, bootstrap_company
from tests.test_predictive_intelligence import _enable_predictive_policy


def _create_matter(
    client: TestClient,
    token: str,
    *,
    code: str,
    court_name: str | None = None,
    judge_name: str | None = None,
    forum_level: str = "high_court",
    practice_area: str = "Commercial",
) -> str:
    resp = client.post(
        "/api/matters/",
        headers=auth_headers(token),
        json={
            "title": f"Predictive BUGS6 {code}",
            "matter_code": code,
            "practice_area": practice_area,
            "forum_level": forum_level,
            "court_name": court_name,
            "judge_name": judge_name,
            "status": "active",
        },
    )
    assert resp.status_code == 200, resp.text
    return str(resp.json()["id"])


def _seed_authority_doc(
    session,
    *,
    source: str = "ecourts-hc",
    court_name: str = "High Court of Delhi",
    forum_level: str = "high_court",
    title: str = "Indexed Judgment",
    text: str | None,
    decision_date: date | None = date(2025, 6, 15),
    case_reference: str | None = "CS(COMM) 100/2024",
    judge_id: str | None = None,
    source_access_state: str = "available",
    legal_review_status: str = "unreviewed",
) -> AuthorityDocument:
    doc = AuthorityDocument(
        id=str(uuid4()),
        source=source,
        adapter_name="corpus-ingest",
        court_name=court_name,
        forum_level=forum_level,
        document_type=AuthorityDocumentType.JUDGMENT,
        title=title,
        case_reference=case_reference,
        neutral_citation=f"2025:DHC:{uuid4().hex[:6]}",
        decision_date=decision_date,
        canonical_key=f"bugs6-pi:{uuid4()}",
        source_reference=f"ecourts:{uuid4().hex[:8]}.pdf",
        summary=(text or title)[:200],
        document_text=text,
        extracted_char_count=len(text or ""),
        source_access_state=source_access_state,
        legal_review_status=legal_review_status,
    )
    session.add(doc)
    session.flush()
    if judge_id:
        session.add(
            JudgeDecisionIndex(
                id=str(uuid4()),
                judge_id=judge_id,
                authority_document_id=doc.id,
                role="sat_on",
                year=decision_date.year if decision_date else None,
                matched_alias="Mapped Judge",
                match_confidence="exact",
                is_analytics_eligible=True,
            )
        )
        session.flush()
    return doc


def test_bugs6_100_bulk_corpus_sources_allowed_for_predictive_aggregates() -> None:
    keys = list_predictive_aggregate_authority_source_keys()
    assert "ecourts-hc" in keys
    assert "ecourts-sc" in keys
    assert is_source_allowed_for_predictive_aggregates("ecourts-hc") is True
    assert is_source_allowed_for_predictive_aggregates("ecourts-sc") is True
    # Mirror keys must remain untrusted for external link verification (FMB-01).
    assert authority_source_verified("ecourts-hc", "https://main.sci.gov.in/x.pdf") is False
    assert authority_source_verified("ecourts-sc", "https://main.sci.gov.in/x.pdf") is False


def test_bugs6_100_backfill_diagnostics_idempotency_and_private_order_isolation(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    unique_court = f"Diag High Court {uuid4().hex[:6]}"
    matter_id = _create_matter(
        client,
        token,
        code=f"BUG100-{uuid4().hex[:5]}",
        court_name=unique_court,
    )

    factory = get_session_factory()
    with factory() as session:
        court = Court(
            id=str(uuid4()),
            name=unique_court,
            short_name="DHC-DIAG",
            forum_level="high_court",
            jurisdiction="india",
            is_active=True,
        )
        judge = Judge(
            id=str(uuid4()),
            court_id=court.id,
            full_name="Diagnostic Justice",
            honorific="Justice",
            is_active=True,
        )
        session.add_all([court, judge])
        session.flush()

        for idx in range(5):
            _seed_authority_doc(
                session,
                source="ecourts-hc",
                court_name=unique_court,
                text=(
                    f"Indexed High Court judgment {idx}. Notice is issued returnable "
                    "within four weeks to the respondent."
                ),
                judge_id=judge.id,
            )
        # Disallowed source, rejected review, short text, and blank court.
        _seed_authority_doc(
            session,
            source="test_fixture",
            court_name=unique_court,
            text="Notice is issued to respondent in test fixture source.",
        )
        _seed_authority_doc(
            session,
            source="ecourts-hc",
            court_name=unique_court,
            text="Notice is issued to respondent in rejected legal review document.",
            legal_review_status="rejected",
        )
        _seed_authority_doc(
            session,
            source="ecourts-hc",
            court_name=unique_court,
            text="Short text",
        )
        order = MatterCourtOrder(
            id=str(uuid4()),
            matter_id=matter_id,
            order_date=date(2025, 5, 1),
            title="Private Matter Interim Order",
            summary="Interim relief granted.",
            order_text=(
                "The petitioner seeks urgent interim relief. Interim relief is granted "
                "until the next date of hearing."
            ),
            source="manual_upload",
            source_reference="private:order-1",
        )
        session.add(order)
        session.commit()

        first = backfill_predictive_outcomes(
            session,
            court_name=unique_court,
            matter_id=matter_id,
            include_matter_orders=True,
            judge_ids=(judge.id,),
        )
        first_dict = stats_to_dict(first)
        assert first.processed == 6
        assert first_dict["excluded_reasons"]["disallowed_source"] == 2
        assert first_dict["excluded_reasons"]["short_text"] == 1

        # Private order classification retains judge IDs and matter scope,
        # and NEVER leaks into public snapshots.
        order_rows = list(
            session.scalars(
                select(PredictiveOutcomeClassification).where(
                    PredictiveOutcomeClassification.source_type == "matter_court_order",
                    PredictiveOutcomeClassification.source_id == order.id,
                )
            )
        )
        assert order_rows
        assert all(row.matter_id == matter_id for row in order_rows)
        assert all(judge.id in json.loads(row.judge_ids_json) for row in order_rows)

        public_snaps = list(
            session.scalars(
                select(PredictiveOutcomeAggregateSnapshot).where(
                    PredictiveOutcomeAggregateSnapshot.company_id.is_(None),
                    PredictiveOutcomeAggregateSnapshot.matter_id.is_(None),
                    PredictiveOutcomeAggregateSnapshot.court_name == unique_court,
                )
            )
        )
        assert public_snaps
        for snap in public_snaps:
            assert order.id not in snap.evidence_source_ids_json

        # Second run is idempotent: no duplicates created, existing rows skipped.
        second = backfill_predictive_outcomes(
            session,
            court_name=unique_court,
            matter_id=matter_id,
            include_matter_orders=True,
            judge_ids=(judge.id,),
        )
        assert second.processed == 0
        assert second.excluded_reasons["duplicate_skipped"] >= 6


def test_bugs6_100_on_demand_sync_discovers_existing_ecourts_hc_judgments(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    _enable_predictive_policy(client, token)

    factory = get_session_factory()
    with factory() as session:
        court = session.get(Court, "delhi-hc")
        if court is None:
            court = Court(
                id="delhi-hc",
                name="Delhi High Court",
                short_name="Delhi HC",
                forum_level="high_court",
                jurisdiction="india",
                is_active=True,
            )
            session.add(court)
            session.flush()
        for idx, year in enumerate((2022, 2023, 2024, 2025, 2026)):
            _seed_authority_doc(
                session,
                source="ecourts-hc",
                court_name="High Court of Delhi" if idx % 2 == 0 else "Delhi High Court",
                decision_date=date(year, 3, 10),
                text=(
                    f"Judgment {idx} of {year}: The petitioner seeks interim relief. "
                    + (
                        "Interim relief is granted pending final disposal."
                        if idx < 3
                        else "Interim relief is denied for lack of prima facie case."
                    )
                ),
            )
        session.commit()

    matter_id = _create_matter(
        client,
        token,
        code=f"BUG100-AUTO-{uuid4().hex[:5]}",
        court_name="Delhi High Court",
    )
    resp = client.get(
        f"/api/matters/{matter_id}/predictive-intelligence",
        headers=auth_headers(token),
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    signals = {s["signal_type"]: s for s in body["bench_summary"]["signals"]}
    interim = signals["interim_relief_likelihood"]
    assert interim["status"] == "supported"
    assert interim["sample_size"] == 5
    assert interim["confidence"]["confidence_band_low"] is not None
    assert interim["evidence"]

    calibrated = {s["signal_type"]: s for s in body["calibrated_signals"]}
    cal_interim = calibrated["interim_relief_likelihood"]
    assert cal_interim["status"] == "supported"
    assert cal_interim["observed_rate"] == 0.6
    assert cal_interim["scope"]["year_start"] == 2022
    assert cal_interim["scope"]["year_end"] == 2026


def test_bugs6_101_judge_resolution_handles_honorifics_and_rejects_ambiguity(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    _enable_predictive_policy(client, token)

    factory = get_session_factory()
    with factory() as session:
        court = session.get(Court, "delhi-hc")
        if court is None:
            court = Court(
                id="delhi-hc",
                name="Delhi High Court",
                short_name="Delhi HC",
                forum_level="high_court",
                jurisdiction="india",
                is_active=True,
            )
            session.add(court)
            session.flush()
        amit_mahajan = Judge(
            id=str(uuid4()),
            court_id=court.id,
            full_name="Amit Mahajan",
            honorific="Hon'ble Mr. Justice",
            is_active=True,
        )
        amit_sharma = Judge(
            id=str(uuid4()),
            court_id=court.id,
            full_name="Amit Sharma",
            honorific="Hon'ble Mr. Justice",
            is_active=True,
        )
        anil_sharma = Judge(
            id=str(uuid4()),
            court_id=court.id,
            full_name="Anil Sharma",
            honorific="Hon'ble Mr. Justice",
            is_active=True,
        )
        session.add_all([amit_mahajan, amit_sharma, anil_sharma])
        session.commit()
        mahajan_id = amit_mahajan.id
        amit_sharma_id = amit_sharma.id
        canonical_delhi_name = court.name

    # 1. Exact BUG-101 scenario: court_id=None, "High Court of Delhi" alias, honorific full caps.
    matter_ok = _create_matter(
        client,
        token,
        code=f"BUG101-OK-{uuid4().hex[:5]}",
        court_name="High Court of Delhi",
        judge_name="HON'BLE MR. JUSTICE AMIT MAHAJAN",
    )
    res_ok = client.get(
        f"/api/matters/{matter_ok}/predictive-intelligence",
        headers=auth_headers(token),
    )
    assert res_ok.status_code == 200, res_ok.text
    body_ok = res_ok.json()
    assert body_ok["bench_summary"]["bench_judge_ids"] == [mahajan_id]
    assert body_ok["bench_context"]["scope"]["judge_ids"] == [mahajan_id]
    assert body_ok["bench_context"]["scope"]["judge_names"] == ["Amit Mahajan"]
    assert body_ok["bench_context"]["scope"]["court_name"] == canonical_delhi_name
    assert body_ok["bench_context"]["scope"]["unresolved_judge_names"] == []

    # 2. Ambiguous initial + surname ("Justice A. Sharma" matches Amit & Anil Sharma).
    matter_ambig = _create_matter(
        client,
        token,
        code=f"BUG101-AMBIG-{uuid4().hex[:5]}",
        court_name="Delhi High Court",
        judge_name="Justice A. Sharma",
    )
    res_ambig = client.get(
        f"/api/matters/{matter_ambig}/predictive-intelligence",
        headers=auth_headers(token),
    )
    assert res_ambig.status_code == 200, res_ambig.text
    scope_ambig = res_ambig.json()["bench_context"]["scope"]
    assert scope_ambig["judge_ids"] == []
    assert scope_ambig["unresolved_judge_names"] == ["Justice A. Sharma"]

    # 3. Division bench: one resolvable, one unknown -> resolves only the known one.
    matter_div = _create_matter(
        client,
        token,
        code=f"BUG101-DIV-{uuid4().hex[:5]}",
        court_name="Delhi High Court",
        judge_name="Hon'ble Mr. Justice Amit Sharma & Hon'ble Mr. Justice Unknown Bench",
    )
    res_div = client.get(
        f"/api/matters/{matter_div}/predictive-intelligence",
        headers=auth_headers(token),
    )
    assert res_div.status_code == 200, res_div.text
    scope_div = res_div.json()["bench_context"]["scope"]
    assert scope_div["judge_ids"] == [amit_sharma_id]
    assert scope_div["unresolved_judge_names"] == ["Hon'ble Mr. Justice Unknown Bench"]


def test_bugs6_102_matter_type_snapshot_retrieval_and_source_lineage(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    unique_court = f"Lineage High Court {uuid4().hex[:6]}"
    matter_id = _create_matter(
        client,
        token,
        code=f"BUG102-{uuid4().hex[:5]}",
        court_name=None,
        forum_level="high_court",
        practice_area="Commercial",
    )

    factory = get_session_factory()
    with factory() as session:
        doc_ids: list[str] = []
        for idx, year in enumerate((2022, 2023, 2024, 2025, 2026)):
            doc = _seed_authority_doc(
                session,
                source="ecourts-hc",
                court_name=unique_court,
                decision_date=date(year, 7, 1),
                text=(
                    f"Commercial dispute {idx}: Notice is issued returnable to "
                    "the respondent in commercial recovery suit."
                ),
            )
            doc_ids.append(doc.id)
            classify_authority_document(session, doc)
        refresh_predictive_aggregate_snapshots(session)
        session.commit()

        matter = session.get(Matter, matter_id)
        assert matter is not None
        matter.court_name = None
        matter.forum_level = None  # Force matter_type scope lookup
        snaps = load_predictive_aggregate_snapshots_for_matter(
            session,
            matter=matter,
            judge_ids=(),
        )
        by_sig = {snap.signal_type: snap for snap in snaps}
        notice_snap = by_sig["notice_issuance_likelihood"]
        assert notice_snap.scope_type == "matter_type"
        assert notice_snap.status == "supported"
        assert notice_snap.sample_size == 5
        assert notice_snap.year_start == 2022
        assert notice_snap.year_end == 2026
        summary = json.loads(notice_snap.feature_summary_json)
        assert set(summary["source_authority_document_ids"]) == set(doc_ids)


def test_bugs6_103_independent_signals_and_true_negative_denominators(
    client: TestClient,
) -> None:
    factory = get_session_factory()
    court_no_party = f"NoParty High Court {uuid4().hex[:6]}"
    court_mixed = f"MixedSignals High Court {uuid4().hex[:6]}"

    with factory() as session:
        # A. 5 dispositive judgments WITHOUT party-side words:
        # bench_outcome_tendency must be supported while
        # bench_party_side_tendency stays insufficient.
        for idx in range(5):
            text = (
                f"Order {idx}: The civil revision is allowed after detailed merits hearing."
                if idx < 3
                else f"Order {idx}: The civil revision is dismissed for want of merit."
            )
            doc = _seed_authority_doc(
                session,
                source="ecourts-hc",
                court_name=court_no_party,
                text=text,
            )
            classify_authority_document(session, doc)
        refresh_predictive_aggregate_snapshots(session, court_name=court_no_party)

        outcome_snap = session.scalar(
            select(PredictiveOutcomeAggregateSnapshot).where(
                PredictiveOutcomeAggregateSnapshot.court_name == court_no_party,
                PredictiveOutcomeAggregateSnapshot.signal_type == "bench_outcome_tendency",
                PredictiveOutcomeAggregateSnapshot.matter_type.is_(None),
            )
        )
        party_snap = session.scalar(
            select(PredictiveOutcomeAggregateSnapshot).where(
                PredictiveOutcomeAggregateSnapshot.court_name == court_no_party,
                PredictiveOutcomeAggregateSnapshot.signal_type == "bench_party_side_tendency",
                PredictiveOutcomeAggregateSnapshot.matter_type.is_(None),
            )
        )
        assert outcome_snap is not None
        assert outcome_snap.status == "supported"
        assert outcome_snap.sample_size == 5
        assert outcome_snap.positive_count == 3
        assert outcome_snap.negative_count == 2
        assert party_snap is None

        # B. Mixed baseline samples verifying adjournment, settlement, forum_practice,
        # and disposal_delay have non-trivial ratios (strictly between 0 and 1).
        mixed_texts = [
            (
                "CS(COMM) 10/2020",
                date(2025, 1, 10),
                "Matter is adjourned to next month for compliance.",
            ),
            (
                "CS(COMM) 11/2020",
                date(2025, 2, 10),
                "Matter is adjourned; renotify after four weeks.",
            ),
            (
                "CS(COMM) 12/2021",
                date(2025, 3, 10),
                "Adjournment refused; arguments heard at length and order reserved.",
            ),
            (
                "CS(COMM) 13/2025",
                date(2025, 4, 10),
                "Arguments heard at length; petitioner appeal is allowed.",
            ),
            (
                "CS(COMM) 14/2025",
                date(2025, 5, 10),
                "Matter heard finally; petitioner petition is dismissed.",
            ),
            (
                "CS(COMM) 15/2025",
                date(2025, 6, 10),
                "Settlement recorded in consent terms between the parties.",
            ),
            (
                "CS(COMM) 16/2025",
                date(2025, 7, 10),
                "Parties reached mediated settlement and compromise terms.",
            ),
            (
                "CS(COMM) 17/2025",
                date(2025, 8, 10),
                "Mediation failed and no settlement was possible; contested on merits.",
            ),
            (
                "CS(COMM) 18/2025",
                date(2025, 9, 10),
                "Mediation unsuccessful; settlement declined by respondent.",
            ),
            (
                "CS(COMM) 19/2025",
                date(2025, 10, 10),
                "Settlement refused; parties unable to settle on record.",
            ),
        ]
        for ref, dt, text in mixed_texts:
            doc = _seed_authority_doc(
                session,
                source="ecourts-hc",
                court_name=court_mixed,
                case_reference=ref,
                decision_date=dt,
                text=f"Detailed High Court order record: {text}",
            )
            classify_authority_document(session, doc)
        refresh_predictive_aggregate_snapshots(session, court_name=court_mixed)
        session.commit()

        snaps = {
            snap.signal_type: snap
            for snap in session.scalars(
                select(PredictiveOutcomeAggregateSnapshot).where(
                    PredictiveOutcomeAggregateSnapshot.court_name == court_mixed,
                    PredictiveOutcomeAggregateSnapshot.scope_type == "court_forum",
                    PredictiveOutcomeAggregateSnapshot.matter_type.is_(None),
                    PredictiveOutcomeAggregateSnapshot.party_side.is_(None),
                )
            )
        }
        for sig_type in (
            "adjournment_likelihood",
            "settlement_inclination_signal",
            "forum_practice_pattern",
            "disposal_delay_risk",
        ):
            snap = snaps[sig_type]
            assert snap.status == "supported", sig_type
            assert snap.sample_size >= 5, sig_type
            assert snap.positive_count > 0, sig_type
            assert snap.negative_count > 0, sig_type
            rate = snap.positive_count / snap.sample_size
            assert 0.0 < rate < 1.0, (sig_type, rate)


def test_bugs6_104_independent_matter_risk_context_without_bench_data(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    company_id = str(boot["company"]["id"])
    _enable_predictive_policy(client, token)
    matter_id = _create_matter(
        client,
        token,
        code=f"BUG104-{uuid4().hex[:5]}",
        court_name=f"Unindexed Risk Court {uuid4().hex[:6]}",
    )

    factory = get_session_factory()
    with factory() as session:
        attachment = MatterAttachment(
            id=str(uuid4()),
            matter_id=matter_id,
            original_filename="counter-affidavit.pdf",
            content_type="application/pdf",
            size_bytes=2048,
            sha256_hex="1" * 64,
            storage_key=f"matters/{matter_id}/counter-affidavit.pdf",
        )
        session.add(attachment)
        session.flush()

        order = MatterCourtOrder(
            id=str(uuid4()),
            matter_id=matter_id,
            order_date=date(2025, 4, 15),
            title="Interim stay vacated order",
            summary="Stay vacated.",
            order_text="The ad-interim stay previously granted is hereby vacated.",
            source="manual_upload",
            source_reference="order:vacated",
            stay_status=MatterStayStatus.VACATED,
        )
        session.add(order)
        session.flush()

        # Overdue deadline
        session.add(
            MatterDeadline(
                id=str(uuid4()),
                company_id=company_id,
                matter_id=matter_id,
                source="manual",
                kind="filing",
                title="File rejoinder affidavit",
                notes="Past due filing deadline.",
                due_on=date(2020, 1, 15),
                status=MatterDeadlineStatus.OPEN,
            )
        )
        # Unresolved compliance item
        comp_run = MatterComplianceExtractionRun(
            id=str(uuid4()),
            company_id=company_id,
            matter_id=matter_id,
            court_order_id=order.id,
            source_type="manual_order",
            trigger="manual_order_create",
            status=MatterComplianceExtractionStatus.COMPLETED,
            parser_version="test-v1",
        )
        session.add(comp_run)
        session.flush()
        session.add(
            MatterComplianceItem(
                id=str(uuid4()),
                company_id=company_id,
                matter_id=matter_id,
                court_order_id=order.id,
                extraction_run_id=comp_run.id,
                description="Deposit 50% disputed amount with Registrar",
                due_on=date(2020, 2, 1),
                source_snippet="Petitioner shall deposit 50% with Registrar.",
                status=MatterComplianceStatus.PENDING,
                review_status=MatterComplianceReviewStatus.REVIEW_REQUIRED,
                dedupe_key=f"comp-{uuid4().hex[:6]}",
            )
        )
        # Pending proceeding defect
        session.add(
            MatterProceedingSignal(
                id=str(uuid4()),
                company_id=company_id,
                matter_id=matter_id,
                court_order_id=order.id,
                signal_type=MatterProceedingSignalType.FILING_DEFECT,
                signal_text="Index pagination defect noted by Registry.",
                source_snippet="Registry pointed out pagination defect.",
                review_status=MatterProceedingReviewStatus.REVIEW_REQUIRED,
                parser_version="test-v1",
                source_hash="a" * 64,
                dedupe_key=f"sig-{uuid4().hex[:6]}",
            )
        )
        # Two adjourned hearings
        for offset in (30, 15):
            session.add(
                MatterHearing(
                    id=str(uuid4()),
                    company_id=company_id,
                    matter_id=matter_id,
                    hearing_on=date(2025, 4, 1) - timedelta(days=offset),
                    forum_name="Unindexed Risk Court",
                    purpose="Arguments on interim application",
                    status=MatterHearingStatus.ADJOURNED,
                    outcome_note="Adjourned at request of counsel.",
                )
            )
        # Affidavit contradiction and evidence gap
        aff_run = AffidavitIntelligenceRun(
            id=str(uuid4()),
            company_id=company_id,
            matter_id=matter_id,
            attachment_id=attachment.id,
            status=AffidavitIntelligenceRunStatus.COMPLETED,
            parser_version="test-v1",
            source_hash="b" * 64,
            disclaimer="Affidavit intelligence disclaimer.",
        )
        session.add(aff_run)
        session.flush()
        session.add_all(
            [
                AffidavitStatement(
                    id=str(uuid4()),
                    run_id=aff_run.id,
                    company_id=company_id,
                    matter_id=matter_id,
                    attachment_id=attachment.id,
                    statement_type=AffidavitStatementType.CONTRADICTION,
                    statement_text="Dates of delivery conflict between para 4 and para 9.",
                    source_quote="Delivered on 01.02.2024 vs 15.05.2024.",
                    dedupe_key=f"contra-{uuid4().hex[:6]}",
                ),
                AffidavitStatement(
                    id=str(uuid4()),
                    run_id=aff_run.id,
                    company_id=company_id,
                    matter_id=matter_id,
                    attachment_id=attachment.id,
                    statement_type=AffidavitStatementType.EVIDENCE_GAP,
                    statement_text="No bank receipt annexed for Rs. 5 lakh payment.",
                    source_quote="Paid Rs. 5 lakh without annexing receipt.",
                    dedupe_key=f"gap-{uuid4().hex[:6]}",
                ),
            ]
        )
        session.commit()

    resp = client.get(
        f"/api/matters/{matter_id}/predictive-intelligence",
        headers=auth_headers(token),
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    signals = {s["signal_type"]: s for s in body["bench_summary"]["signals"]}
    assert signals["bench_outcome_tendency"]["status"] == "insufficient_evidence"

    risk = body["matter_risk_summary"]
    assert risk["status"] == "supported"
    # Must NOT fabricate an overall bench risk band when historical bench data is missing.
    assert risk["risk_band"] is None
    feature_keys = {feat["feature_key"] for feat in risk["features"]}
    assert {
        "matter_risk_overdue_deadlines",
        "matter_risk_unresolved_compliance",
        "matter_risk_pending_proceeding_defects",
        "matter_risk_stay_exposure",
        "matter_risk_repeated_adjournments",
        "matter_risk_affidavit_contradictions",
        "matter_risk_evidence_gaps",
    } <= feature_keys
    assert risk["evidence"]
    assert any("Historical bench/forum" in item for item in risk["missing_data"])


def test_bugs6_105_hearing_scorecard_from_real_mock_hearing_transcripts(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    company_id = str(boot["company"]["id"])
    _enable_predictive_policy(client, token)
    matter_id = _create_matter(
        client,
        token,
        code=f"BUG105-{uuid4().hex[:5]}",
    )

    factory = get_session_factory()
    with factory() as session:
        attachment = MatterAttachment(
            id=str(uuid4()),
            matter_id=matter_id,
            original_filename="affidavit-main.pdf",
            content_type="application/pdf",
            size_bytes=1024,
            sha256_hex="2" * 64,
            storage_key=f"matters/{matter_id}/affidavit-main.pdf",
        )
        session.add(attachment)
        session.flush()

        mock_session = MockHearingSession(
            id=str(uuid4()),
            company_id=company_id,
            matter_id=matter_id,
            status=MockHearingSessionStatus.COMPLETED,
            disclaimer="Mock hearing disclaimer.",
            total_questions=5,
            answered_questions=5,
            average_response_seconds=45.0,
        )
        session.add(mock_session)
        session.flush()

        turn_specs = [
            (True, False, False, False, 30),
            (True, False, False, False, 45),
            (True, False, False, False, 60),
            (True, False, False, False, 50),
            (False, True, True, True, 40),
        ]
        for idx, (consistent, contradiction, unsupported, missing_doc, elapsed) in enumerate(
            turn_specs
        ):
            question = MockHearingQuestion(
                id=str(uuid4()),
                company_id=company_id,
                matter_id=matter_id,
                session_id=mock_session.id,
                source_attachment_id=attachment.id,
                turn_index=idx,
                category="document_support",
                question_text=f"Question {idx + 1} regarding Annexure A?",
                reason="Verify document alignment.",
                source_quote=f"Annexure A invoice dated 2024-01-0{idx + 1}.",
                status=MockHearingQuestionStatus.ANSWERED,
            )
            session.add(question)
            session.flush()
            session.add(
                MockHearingResponse(
                    id=str(uuid4()),
                    company_id=company_id,
                    matter_id=matter_id,
                    session_id=mock_session.id,
                    question_id=question.id,
                    response_text=f"Answer {idx + 1} referencing Annexure A.",
                    response_word_count=6,
                    elapsed_seconds=elapsed,
                    answered_question=True,
                    consistency_with_affidavit=consistent,
                    unsupported_assertion_added=unsupported,
                    missing_document_reference=missing_doc,
                    contradiction_with_source=contradiction,
                    feedback_text="Observable review feedback.",
                    source_quote=question.source_quote,
                )
            )
        session.commit()

    resp = client.get(
        f"/api/matters/{matter_id}/predictive-intelligence",
        headers=auth_headers(token),
    )
    assert resp.status_code == 200, resp.text
    scorecard = resp.json()["hearing_prep_scorecard"]
    assert scorecard["status"] == "supported"
    assert scorecard["confidence"]["sample_size"] == 5
    assert scorecard["confidence"]["confidence_band_low"] is not None
    assert scorecard["overall_band"] is not None
    assert scorecard["evidence"]

    metrics = {m["feature_key"]: m for m in scorecard["observable_metrics"]}
    assert metrics["response_consistency"]["weight"] == 0.8
    assert metrics["response_consistency"]["direction"] == "supports"
    assert "4 of 5" in metrics["response_consistency"]["explanation"]
    assert metrics["source_support_rate"]["weight"] == 0.8
    assert metrics["unsupported_new_fact_rate"]["weight"] == 0.2
    assert "45.0s" in metrics["response_timing_discipline"]["explanation"]

    rendered = json.dumps(scorecard["observable_metrics"]).lower()
    for banned in ("emotional", "psychological", "biometric", "voice stress", "personality"):
        assert banned not in rendered


def test_bugs6_105_hearing_scorecard_null_timing_and_below_threshold_sample(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    company_id = str(boot["company"]["id"])
    _enable_predictive_policy(client, token)
    matter_id = _create_matter(
        client,
        token,
        code=f"BUG105-SMALL-{uuid4().hex[:5]}",
    )

    factory = get_session_factory()
    with factory() as session:
        mock_session = MockHearingSession(
            id=str(uuid4()),
            company_id=company_id,
            matter_id=matter_id,
            status=MockHearingSessionStatus.ACTIVE,
            disclaimer="Mock hearing disclaimer.",
            total_questions=2,
            answered_questions=2,
            average_response_seconds=None,
        )
        session.add(mock_session)
        session.flush()
        for idx in range(2):
            question = MockHearingQuestion(
                id=str(uuid4()),
                company_id=company_id,
                matter_id=matter_id,
                session_id=mock_session.id,
                turn_index=idx,
                category="fact_based",
                question_text=f"Fact question {idx + 1}?",
                reason="Check consistency.",
                source_quote="Para 2 states contract signed on 10-03-2024.",
                status=MockHearingQuestionStatus.ANSWERED,
            )
            session.add(question)
            session.flush()
            session.add(
                MockHearingResponse(
                    id=str(uuid4()),
                    company_id=company_id,
                    matter_id=matter_id,
                    session_id=mock_session.id,
                    question_id=question.id,
                    response_text="Confirmed per Para 2.",
                    response_word_count=4,
                    elapsed_seconds=None,
                    answered_question=True,
                    consistency_with_affidavit=True,
                    unsupported_assertion_added=False,
                    missing_document_reference=False,
                    contradiction_with_source=False,
                    feedback_text="Consistent.",
                    source_quote=question.source_quote,
                )
            )
        session.commit()

    resp = client.get(
        f"/api/matters/{matter_id}/predictive-intelligence",
        headers=auth_headers(token),
    )
    assert resp.status_code == 200, resp.text
    scorecard = resp.json()["hearing_prep_scorecard"]
    assert scorecard["status"] == "insufficient_evidence"
    assert scorecard["confidence"]["sample_size"] == 2
    assert scorecard["confidence"]["confidence_band_low"] is None
    metrics = {m["feature_key"]: m for m in scorecard["observable_metrics"]}
    assert metrics["response_consistency"]["weight"] == 1.0
    assert "2 of 2" in metrics["response_consistency"]["explanation"]
    assert metrics["response_timing_discipline"]["direction"] == "unknown"
    assert "no timing captured" in metrics["response_timing_discipline"]["explanation"].lower()
