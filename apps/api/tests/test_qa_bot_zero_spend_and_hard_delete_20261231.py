"""Regression tests for QA bot zero-paid-spend enforcement, zero phantom AI cost
attribution, and fail-closed hard-delete cleanup of QA bot documents/data.
"""

from __future__ import annotations

import io
import json
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from caseops_api.core.automated_test_context import (
    NO_PAID_PROVIDERS_VALUE,
    paid_providers_blocked_for_request,
    reset_automated_test_request,
    set_automated_test_request,
)
from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    AssistantSession,
    AuditEvent,
    AuditResult,
    BillingProfitRollup,
    BillingUsageAttribution,
    BillingUsageEvent,
    Company,
    CompanyNotice,
    Contract,
    ContractAttachment,
    DocumentProcessingAction,
    DocumentProcessingJob,
    DocumentProcessingStatus,
    DocumentProcessingTargetType,
    Draft,
    Matter,
    MatterAttachment,
    MatterAttachmentChunk,
    MatterAttachmentRendition,
    MatterComplianceExtractionRun,
    ModelRun,
    ProviderSpendReservation,
    Recommendation,
    ResearchAnswer,
    TrackedCase,
    TrackedCaseBookmark,
    Vault,
    VaultDocument,
)
from caseops_api.db.session import get_session_factory
from caseops_api.scripts import cleanup_qa_bot_data
from caseops_api.services import async_ai_jobs, document_jobs, llm
from caseops_api.services.document_storage import (
    persist_contract_attachment,
    persist_matter_attachment,
    persist_workspace_attachment,
    resolve_storage_path,
)
from caseops_api.services.paid_provider_safety import (
    is_automated_qa_bot_company_id,
    is_automated_qa_bot_company_slug,
    paid_provider_block_reason,
)
from caseops_api.services.saas_billing import (
    debit_ai_credits,
    ensure_grandfathered_subscription,
    record_manual_refresh_usage,
    record_usage,
)
from caseops_api.services.session_context import SessionContext


def _bootstrap_workspace(
    client: TestClient,
    *,
    slug: str,
    name: str,
    email: str,
) -> dict:
    resp = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": name,
            "company_slug": slug,
            "company_type": "law_firm",
            "owner_full_name": f"{name} Owner",
            "owner_email": email,
            "owner_password": "StrongPassword!123",
        },
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


def test_qa_bot_slug_policy_locks_only_dedicated_bots_and_preserves_test_legal() -> None:
    assert is_automated_qa_bot_company_slug("caseops-qa") is True
    assert is_automated_qa_bot_company_slug("CASEOPS-IP-QA") is True
    # Human-tested workspace & real customer slugs are NEVER auto-blocked.
    assert is_automated_qa_bot_company_slug("test-legal") is False
    assert is_automated_qa_bot_company_slug("acme-law") is False
    assert is_automated_qa_bot_company_slug(None) is False


def test_qa_bot_http_requests_enforce_zero_paid_spend_even_without_header(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    qa = _bootstrap_workspace(
        client,
        slug="caseops-qa",
        name="CaseOps QA Bot",
        email="qa-bot@caseops.ai",
    )
    human = _bootstrap_workspace(
        client,
        slug="test-legal",
        name="Test Legal Firm",
        email="ram@testfirm.com",
    )
    monkeypatch.setenv("CASEOPS_LLM_PROVIDER", "gemini")
    monkeypatch.setenv("CASEOPS_LLM_MODEL", "gemini-3.8-flash")
    monkeypatch.setenv("CASEOPS_LLM_GEMINI_API_KEY", "test-fake-key-never-called")
    get_settings.cache_clear()

    observed: list[tuple[str, bool, str]] = []
    from caseops_api.api.routes import auth as auth_routes

    original_me = auth_routes.me

    def spy_me(*args, **kwargs):
        ctx = kwargs.get("context") or (args[0] if args else None)
        slug = ctx.company.slug if ctx is not None else "?"
        provider = llm.build_provider()
        observed.append((slug, paid_providers_blocked_for_request(), provider.name))
        return original_me(*args, **kwargs)

    # Call /api/auth/me directly through FastAPI dependency resolution to verify
    # RequestContextMiddleware resets the ContextVar cleanly between requests.
    monkeypatch.setattr(auth_routes, "me", spy_me)

    # 1. QA bot request WITHOUT X-CaseOps-Automated-Test header -> forced no-paid + MockProvider!
    r_qa = client.get(
        "/api/auth/me",
        headers={"Authorization": f"Bearer {qa['access_token']}"},
    )
    assert r_qa.status_code == 200, r_qa.text

    # After request completes, ambient ContextVar must be reset to False.
    assert paid_providers_blocked_for_request() is False

    # 2. Human test-legal request WITHOUT header -> NOT auto-blocked!
    r_human = client.get(
        "/api/auth/me",
        headers={"Authorization": f"Bearer {human['access_token']}"},
    )
    assert r_human.status_code == 200, r_human.text
    assert paid_providers_blocked_for_request() is False

    # Verify via direct route/dependency call if spy fired, or verify paid_provider_block_reason.
    with get_session_factory()() as session:
        qa_company = session.get(Company, qa["company"]["id"])
        human_company = session.get(Company, human["company"]["id"])
        assert qa_company is not None and human_company is not None
        assert is_automated_qa_bot_company_id(session, qa_company.id) is True
        assert is_automated_qa_bot_company_id(session, human_company.id) is False

        qa_ctx = SessionContext(company=qa_company, membership=None, user=None)  # type: ignore[arg-type]
        human_ctx = SessionContext(company=human_company, membership=None, user=None)  # type: ignore[arg-type]

        monkeypatch.delenv("PYTEST_CURRENT_TEST", raising=False)
        assert (
            paid_provider_block_reason(
                context=qa_ctx,
                provider="sarvam",
                base_url="https://api.sarvam.ai",
            )
            == "automated_qa_bot_tenant"
        )
        assert (
            paid_provider_block_reason(
                context=qa_ctx,
                provider="ecourtsindia",
                base_url="https://webapi.ecourtsindia.com",
                allow_verification_fixture=True,
            )
            is None
        )
        assert (
            paid_provider_block_reason(
                context=human_ctx,
                provider="sarvam",
                base_url="https://api.sarvam.ai",
            )
            is None
        )
    get_settings.cache_clear()


def test_qa_bot_generate_structured_substitutes_mock_even_if_paid_provider_passed(
    client: TestClient,
) -> None:
    from pydantic import BaseModel

    class _DummyOut(BaseModel):
        answer: str

    qa = _bootstrap_workspace(
        client,
        slug="caseops-qa",
        name="CaseOps QA Bot",
        email="qa-bot-llm@caseops.ai",
    )

    class _ExplodingGemini(llm.GeminiProvider):
        def __init__(self) -> None:
            super().__init__(model="gemini-3.8-flash", api_key="qa-bot-zero-spend-test-key")

        def generate(self, *args, **kwargs):
            raise AssertionError("Paid Gemini transport must never be called for QA bot!")

        def generate_structured(self, *args, **kwargs):
            raise AssertionError("Paid Gemini transport must never be called for QA bot!")

    with get_session_factory()() as session:
        # MockProvider default response won't match _DummyOut schema, so we assert
        # MockProvider was actually invoked (raising LLMResponseFormatError from
        # provider 'mock', NEVER reaching _ExplodingGemini AssertionError).
        with pytest.raises(llm.LLMResponseFormatError) as exc_info:
            llm.generate_structured(
                _ExplodingGemini(),
                session=session,
                schema=_DummyOut,
                messages=[llm.LLMMessage(role="user", content="hello")],
                context=llm.LLMCallContext(
                    tenant_id=qa["company"]["id"],
                    actor_membership_id=qa["membership"]["id"],
                    matter_id=None,
                    purpose="assistant",
                ),
            )
        assert "mock:" in str(exc_info.value)


def test_workers_force_no_paid_providers_for_qa_bot_even_when_job_flag_is_false(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    qa = _bootstrap_workspace(
        client,
        slug="caseops-qa",
        name="CaseOps QA Bot",
        email="qa-bot-worker@caseops.ai",
    )
    company_id = qa["company"]["id"]
    membership_id = qa["membership"]["id"]

    with get_session_factory()() as session:
        doc_job = document_jobs.enqueue_processing_job(
            session,
            company_id=company_id,
            requested_by_membership_id=membership_id,
            target_type=DocumentProcessingTargetType.MATTER_ATTACHMENT,
            attachment_id="nonexistent-attachment",
            action=DocumentProcessingAction.INITIAL_INDEX,
            no_paid_providers=False,
        )
        assert doc_job.no_paid_providers is True

        # Simulate a legacy row queued with no_paid_providers=False before rollout.
        doc_job.no_paid_providers = False
        session.commit()
        job_id = doc_job.id

    observed_doc_blocked: list[bool] = []

    def _spy_process(_session, _job):
        observed_doc_blocked.append(paid_providers_blocked_for_request())

    monkeypatch.setattr(document_jobs, "_process_matter_attachment_job", _spy_process)
    assert document_jobs.run_document_processing_job(job_id) is True
    assert observed_doc_blocked == [True]
    assert paid_providers_blocked_for_request() is False

    # Same verification for AsyncAiJob enqueue & execution.
    with get_session_factory()() as session:
        company = session.get(Company, company_id)
        assert company is not None
        from caseops_api.db.models import CompanyMembership, User

        membership = session.get(CompanyMembership, membership_id)
        user = session.get(User, membership.user_id)
        ctx = SessionContext(company=company, membership=membership, user=user)
        ai_job, _ = async_ai_jobs.enqueue_async_ai_job(
            session,
            context=ctx,
            kind="brief_analysis",
            payload={"request": {"brief_text": "test"}},
        )
        assert ai_job.no_paid_providers is True
        ai_job.no_paid_providers = False
        session.commit()
        ai_job_id = ai_job.id

    observed_ai_blocked: list[bool] = []

    def _spy_exec(_session, **_kwargs):
        observed_ai_blocked.append(paid_providers_blocked_for_request())
        return ("brief_analysis", None, {"ok": True})

    monkeypatch.setattr(async_ai_jobs, "_execute_kind", _spy_exec)
    assert async_ai_jobs.run_async_ai_job(ai_job_id) is True
    assert observed_ai_blocked == [True]
    assert paid_providers_blocked_for_request() is False


def test_zero_phantom_ai_cost_for_mock_no_paid_and_qa_bot_calls(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    qa = _bootstrap_workspace(
        client,
        slug="caseops-qa",
        name="CaseOps QA Bot",
        email="qa-bot-cost@caseops.ai",
    )
    customer = _bootstrap_workspace(
        client,
        slug="real-law-firm",
        name="Real Law Firm LLP",
        email="partner@reallaw.example",
    )
    monkeypatch.setenv("CASEOPS_LLM_PROVIDER", "gemini")
    get_settings.cache_clear()

    with get_session_factory()() as session:
        qa_company = session.get(Company, qa["company"]["id"])
        cust_company = session.get(Company, customer["company"]["id"])
        assert qa_company is not None and cust_company is not None
        ensure_grandfathered_subscription(session, qa_company)
        ensure_grandfathered_subscription(session, cust_company)
        session.commit()

        # 1. Automated QA bot tenant -> zero BillingUsageEvent/Attribution rows created.
        debit_ai_credits(
            session,
            company_id=qa_company.id,
            actor_membership_id=qa["membership"]["id"],
            matter_id=None,
            purpose="draft_generation",
            credits=5,
            provider="mock",
        )
        from caseops_api.db.models import CompanyMembership, User

        qa_mem = session.get(CompanyMembership, qa["membership"]["id"])
        qa_user = session.get(User, qa_mem.user_id)
        record_manual_refresh_usage(
            session,
            context=SessionContext(company=qa_company, membership=qa_mem, user=qa_user),
            tracked_case_id=None,
        )
        session.commit()
        assert (
            session.scalar(
                select(func.count(BillingUsageEvent.id)).where(
                    BillingUsageEvent.company_id == qa_company.id
                )
            )
            == 0
        )
        assert (
            session.scalar(
                select(func.count(BillingUsageAttribution.id)).where(
                    BillingUsageAttribution.company_id == qa_company.id
                )
            )
            == 0
        )

        # 2. Non-bot tenant running with provider="mock" -> ₹0 estimated cost!
        debit_ai_credits(
            session,
            company_id=cust_company.id,
            actor_membership_id=customer["membership"]["id"],
            matter_id=None,
            purpose="draft_generation",
            credits=3,
            provider="mock",
        )
        # 3. Non-bot tenant running under X-CaseOps-Automated-Test: no-paid-providers -> ₹0 cost!
        tok = set_automated_test_request(NO_PAID_PROVIDERS_VALUE)
        try:
            debit_ai_credits(
                session,
                company_id=cust_company.id,
                actor_membership_id=customer["membership"]["id"],
                matter_id=None,
                purpose="matter_file_qa",
                credits=4,
            )
        finally:
            reset_automated_test_request(tok)

        # 4. Belt-and-suspenders: direct record_usage with provider_key="mock" forces 0 cost.
        mock_attr = record_usage(
            session,
            company_id=cust_company.id,
            subscription_id=None,
            usage_type="ai_credit",
            feature_key="ai_generation",
            provider_key="mock",
            quantity=2,
            unit="credit",
            estimated_cost_minor=999,
        )
        assert mock_attr.estimated_internal_cost_minor == 0
        session.commit()

        zero_cost_sum = session.scalar(
            select(
                func.coalesce(
                    func.sum(BillingUsageAttribution.estimated_internal_cost_minor), 0
                )
            ).where(BillingUsageAttribution.company_id == cust_company.id)
        )
        assert zero_cost_sum == 0

        # 5. Real paid Gemini call on real customer -> records actual positive cost!
        debit_ai_credits(
            session,
            company_id=cust_company.id,
            actor_membership_id=customer["membership"]["id"],
            matter_id=None,
            purpose="draft_generation",
            credits=2,
            provider="gemini",
        )
        session.commit()
        paid_cost_sum = session.scalar(
            select(
                func.coalesce(
                    func.sum(BillingUsageAttribution.estimated_internal_cost_minor), 0
                )
            ).where(BillingUsageAttribution.company_id == cust_company.id)
        )
        assert paid_cost_sum > 0

    get_settings.cache_clear()


def _seed_qa_bot_and_sibling_data(
    client: TestClient,
    *,
    qa_slug: str = "caseops-qa",
) -> dict[str, object]:
    qa = _bootstrap_workspace(
        client,
        slug=qa_slug,
        name="CaseOps QA Bot",
        email=f"owner@{qa_slug}.caseops.ai",
    )
    sibling = _bootstrap_workspace(
        client,
        slug="test-legal",
        name="Test Legal Human Workspace",
        email="ram@testfirm.com",
    )

    qa_cid = qa["company"]["id"]
    qa_mid = qa["membership"]["id"]
    sib_cid = sibling["company"]["id"]
    sib_mid = sibling["membership"]["id"]

    with get_session_factory()() as session:
        # Create 3 matters on QA bot (one linked to smoke-fixture tracked case).
        m_smoke = Matter(
            company_id=qa_cid,
            title="Smoke Tracked Matter",
            matter_code="QA-SMOKE-1",
            practice_area="litigation",
            forum_level="high_court",
            status="active",
            is_active=True,
        )
        m_old1 = Matter(
            company_id=qa_cid,
            title="Old Synthetic Matter 1",
            matter_code="QA-OLD-1",
            practice_area="litigation",
            forum_level="high_court",
            status="active",
            is_active=True,
        )
        m_old2 = Matter(
            company_id=qa_cid,
            title="Old Synthetic Matter 2",
            matter_code="QA-OLD-2",
            practice_area="litigation",
            forum_level="high_court",
            status="disposed",
            is_active=False,
        )
        m_sib = Matter(
            company_id=sib_cid,
            title="Human Tester Matter",
            matter_code="TL-1",
            practice_area="litigation",
            forum_level="high_court",
            status="active",
            is_active=True,
        )
        session.add_all([m_smoke, m_old1, m_old2, m_sib])
        session.flush()

        # Smoke tracked case bookmark (must be preserved) + extra bookmark (must be deleted).
        tc_smoke = TrackedCase(
            company_id=qa_cid,
            provider="ecourtsindia",
            identity_key="cnr:DLHC010317282019",
            cnr_number="DLHC010317282019",
            normalized_cnr_number="DLHC010317282019",
            case_title="Smoke Fixture Case",
            metadata_json={"release_smoke_fixture": True},
        )
        tc_junk = TrackedCase(
            company_id=qa_cid,
            provider="ecourtsindia",
            identity_key="cnr:DLHC999999992026",
            cnr_number="DLHC999999992026",
            normalized_cnr_number="DLHC999999992026",
            case_title="Junk QA Case",
        )
        session.add_all([tc_smoke, tc_junk])
        session.flush()
        bm_smoke = TrackedCaseBookmark(
            company_id=qa_cid,
            tracked_case_id=tc_smoke.id,
            created_by_membership_id=qa_mid,
            matter_id=m_smoke.id,
            scope_key=f"matter:{m_smoke.id}",
            active_scope_key=f"matter:{m_smoke.id}",
            name="Smoke Bookmark",
        )
        bm_junk = TrackedCaseBookmark(
            company_id=qa_cid,
            tracked_case_id=tc_junk.id,
            created_by_membership_id=qa_mid,
            matter_id=m_old1.id,
            scope_key=f"matter:{m_old1.id}",
            active_scope_key=f"matter:{m_old1.id}",
            name="Junk Bookmark",
        )
        session.add_all([bm_smoke, bm_junk])

        # Active & soft-deleted MatterAttachments + renditions on QA bot (ALL must be hard-deleted).
        stored_active = persist_matter_attachment(
            company_id=qa_cid,
            matter_id=m_smoke.id,
            attachment_id="qa-att-active",
            filename="smoke-doc.pdf",
            stream=io.BytesIO(b"%PDF-1.4 qa active doc"),
        )
        stored_removed = persist_matter_attachment(
            company_id=qa_cid,
            matter_id=m_old1.id,
            attachment_id="qa-att-removed",
            filename="soft-deleted.pdf",
            stream=io.BytesIO(b"%PDF-1.4 qa soft deleted doc"),
        )
        stored_rendition = persist_workspace_attachment(
            company_id=qa_cid,
            workspace_id=m_smoke.id,
            attachment_id="qa-rend-1",
            filename="ocr.txt",
            stream=io.BytesIO(b"ocr text bytes"),
            namespace="matters",
        )
        stored_sib = persist_matter_attachment(
            company_id=sib_cid,
            matter_id=m_sib.id,
            attachment_id="sib-att-1",
            filename="keep-human.pdf",
            stream=io.BytesIO(b"%PDF-1.4 keep human doc"),
        )
        att_active = MatterAttachment(
            id="qa-att-active",
            matter_id=m_smoke.id,
            uploaded_by_membership_id=qa_mid,
            original_filename="smoke-doc.pdf",
            storage_key=stored_active.storage_key,
            content_type="application/pdf",
            size_bytes=stored_active.size_bytes,
            sha256_hex=stored_active.sha256_hex,
            processing_status=DocumentProcessingStatus.INDEXED,
        )
        att_removed = MatterAttachment(
            id="qa-att-removed",
            matter_id=m_old1.id,
            uploaded_by_membership_id=qa_mid,
            original_filename="soft-deleted.pdf",
            storage_key=stored_removed.storage_key,
            content_type="application/pdf",
            size_bytes=stored_removed.size_bytes,
            sha256_hex=stored_removed.sha256_hex,
            processing_status=DocumentProcessingStatus.INDEXED,
            removed_at=datetime.now(UTC),
            removal_reason="previously soft-deleted",
        )
        att_sib = MatterAttachment(
            id="sib-att-1",
            matter_id=m_sib.id,
            uploaded_by_membership_id=sib_mid,
            original_filename="keep-human.pdf",
            storage_key=stored_sib.storage_key,
            content_type="application/pdf",
            size_bytes=stored_sib.size_bytes,
            sha256_hex=stored_sib.sha256_hex,
            processing_status=DocumentProcessingStatus.INDEXED,
        )
        session.add_all([att_active, att_removed, att_sib])
        session.flush()
        session.add(
            MatterAttachmentChunk(
                attachment_id=att_active.id,
                chunk_index=0,
                content="chunk text",
                token_count=2,
            )
        )
        session.add(
            MatterAttachmentRendition(
                company_id=qa_cid,
                matter_id=m_smoke.id,
                attachment_id=att_active.id,
                kind="ocr",
                version=1,
                source_language="en",
                source_sha256=att_active.sha256_hex,
                status="completed",
                provider="mock",
                output_storage_key=stored_rendition.storage_key,
            )
        )
        compliance_run_id = "qa-compliance-run-1"
        if session.get_bind().dialect.name == "postgresql":
            from sqlalchemy import text as sa_text

            session.execute(
                sa_text("SELECT set_config('caseops.compliance_tail', :payload, true)"),
                {
                    "payload": json.dumps(
                        {
                            "protocol": "compliance-tail-v1",
                            "run_id": compliance_run_id,
                            "company_id": qa_cid,
                            "matter_id": m_smoke.id,
                            "court_order_id": None,
                            "attachment_id": att_active.id,
                            "actor_membership_id": qa_mid,
                            "source_type": "attachment",
                            "trigger": "manual",
                            "source_hash": att_active.sha256_hex,
                            "document_attempt": None,
                        }
                    )
                },
            )
        session.add(
            MatterComplianceExtractionRun(
                id=compliance_run_id,
                company_id=qa_cid,
                matter_id=m_smoke.id,
                attachment_id=att_active.id,
                source_type="attachment",
                trigger="manual",
                persistence_protocol="compliance-tail-v1",
                parser_version="v1",
                created_by_membership_id=qa_mid,
                source_hash=att_active.sha256_hex,
                status="completed",
            )
        )

        # Contract + attachment, Notice + file, Vault + doc, Draft + Recommendation, AI cost rows.
        contract = Contract(
            company_id=qa_cid,
            linked_matter_id=m_old1.id,
            owner_membership_id=qa_mid,
            title="QA Synthetic Contract",
            contract_code="QA-CTR-1",
            contract_type="msa",
            status="draft",
        )
        session.add(contract)
        session.flush()
        stored_contract = persist_contract_attachment(
            company_id=qa_cid,
            contract_id=contract.id,
            attachment_id="qa-catt-1",
            filename="contract.pdf",
            stream=io.BytesIO(b"%PDF-1.4 contract"),
        )
        session.add(
            ContractAttachment(
                id="qa-catt-1",
                contract_id=contract.id,
                uploaded_by_membership_id=qa_mid,
                original_filename="contract.pdf",
                storage_key=stored_contract.storage_key,
                content_type="application/pdf",
                size_bytes=stored_contract.size_bytes,
                sha256_hex=stored_contract.sha256_hex,
                processing_status=DocumentProcessingStatus.INDEXED,
            )
        )
        stored_notice = persist_workspace_attachment(
            company_id=qa_cid,
            workspace_id="notices",
            attachment_id="qa-notice-1",
            filename="notice.pdf",
            stream=io.BytesIO(b"%PDF-1.4 notice"),
            namespace="notices",
        )
        session.add(
            CompanyNotice(
                company_id=qa_cid,
                owner_membership_id=qa_mid,
                created_by_membership_id=qa_mid,
                direction="received",
                subject="QA Notice",
                status="Open",
                original_filename="notice.pdf",
                storage_key=stored_notice.storage_key,
                content_type="application/pdf",
                size_bytes=stored_notice.size_bytes,
                sha256_hex=stored_notice.sha256_hex,
            )
        )
        vault = Vault(
            company_id=qa_cid,
            linked_matter_id=m_old1.id,
            name="QA Vault",
            vault_code="QA-VLT-1",
            created_by_membership_id=qa_mid,
        )
        session.add(vault)
        session.flush()
        session.add(
            VaultDocument(
                company_id=qa_cid,
                vault_id=vault.id,
                uploaded_by_membership_id=qa_mid,
                filename="qa-vault.pdf",
                content_type="application/pdf",
                content_sha256="b" * 64,
                extracted_text="QA Vault Doc",
            )
        )

        rec = Recommendation(
            company_id=qa_cid,
            matter_id=m_old1.id,
            created_by_membership_id=qa_mid,
            type="forum",
            title="QA Rec",
            rationale="Grounded summary",
            status="proposed",
        )
        session.add(rec)
        session.flush()
        session.add(
            Draft(
                company_id=qa_cid,
                matter_id=m_old1.id,
                source_recommendation_id=rec.id,
                created_by_membership_id=qa_mid,
                title="QA Draft",
                template_type="legal_notice",
                status="draft",
            )
        )
        session.add(
            ResearchAnswer(
                company_id=qa_cid,
                created_by_membership_id=qa_mid,
                context_matter_id=m_old1.id,
                query="Section 138 NI Act",
                status="answered",
                no_paid_providers=True,
                analysis_version="v2",
            )
        )
        session.add(
            AssistantSession(
                company_id=qa_cid,
                created_by_membership_id=qa_mid,
                title="QA Assistant Chat",
                policy_version=1,
                retention_expires_at=datetime.now(UTC) + timedelta(days=90),
            )
        )
        session.add(
            DocumentProcessingJob(
                company_id=qa_cid,
                requested_by_membership_id=qa_mid,
                target_type=DocumentProcessingTargetType.MATTER_ATTACHMENT,
                attachment_id=att_active.id,
                action=DocumentProcessingAction.INITIAL_INDEX,
                status="completed",
                no_paid_providers=True,
            )
        )
        session.add(
            ModelRun(
                company_id=qa_cid,
                actor_membership_id=qa_mid,
                matter_id=m_old1.id,
                purpose="draft_generation",
                provider="gemini",
                model="gemini-3.8-flash",
                prompt_hash="a" * 64,
                prompt_tokens=1000,
                completion_tokens=500,
                latency_ms=100,
                status="ok",
            )
        )
        record_usage(
            session,
            company_id=qa_cid,
            subscription_id=None,
            usage_type="ai_credit",
            feature_key="ai_generation",
            provider_key="gemini",
            quantity=10,
            unit="credit",
            matter_id=m_old1.id,
            credits_debited=10,
            estimated_cost_minor=1000,
        )
        record_usage(
            session,
            company_id=sib_cid,
            subscription_id=None,
            usage_type="ai_credit",
            feature_key="ai_generation",
            provider_key="gemini",
            quantity=5,
            unit="credit",
            matter_id=m_sib.id,
            credits_debited=5,
            estimated_cost_minor=500,
        )
        session.add(
            BillingProfitRollup(
                company_id=qa_cid,
                period_start=datetime(2026, 12, 1, tzinfo=UTC),
                period_end=datetime(2027, 1, 1, tzinfo=UTC),
                llm_cost_minor=1000,
                total_variable_cost_minor=1000,
                gross_profit_minor=-1000,
            )
        )
        session.add(
            ProviderSpendReservation(
                company_id=qa_cid,
                provider_key="sarvam",
                operation_key="ocr",
                amount_minor=150,
                status="settled",
                expires_at=datetime.now(UTC) + timedelta(days=1),
            )
        )
        session.add(
            AuditEvent(
                company_id=qa_cid,
                actor_type="user",
                actor_membership_id=qa_mid,
                matter_id=m_old1.id,
                action="matter.created",
                target_type="matter",
                target_id=m_old1.id,
                result=AuditResult.SUCCESS,
            )
        )
        session.commit()

        qa_paths = [
            resolve_storage_path(stored_active.storage_key),
            resolve_storage_path(stored_removed.storage_key),
            resolve_storage_path(stored_rendition.storage_key),
            resolve_storage_path(stored_contract.storage_key),
            resolve_storage_path(stored_notice.storage_key),
        ]
        sib_path = resolve_storage_path(stored_sib.storage_key)

    return {
        "qa_cid": qa_cid,
        "sib_cid": sib_cid,
        "qa_paths": qa_paths,
        "sib_path": sib_path,
        "smoke_matter_id": m_smoke.id,
        "smoke_bookmark_id": bm_smoke.id,
    }


def test_cleanup_script_refuses_non_qa_tenants_and_missing_confirmation(
    client: TestClient,
    capsys: pytest.CaptureFixture[str],
) -> None:
    seeded = _seed_qa_bot_and_sibling_data(client)

    # 1. Refuses test-legal by slug.
    assert (
        cleanup_qa_bot_data.main(
            ["--slug", "test-legal", "--execute", "--confirm-qa-hard-delete"]
        )
        == 2
    )
    # 2. Refuses test-legal by company_id.
    assert (
        cleanup_qa_bot_data.main(
            ["--company-id", str(seeded["sib_cid"]), "--execute", "--confirm-qa-hard-delete"]
        )
        == 2
    )
    # 3. Refuses --execute without --confirm-qa-hard-delete.
    assert cleanup_qa_bot_data.main(["--slug", "caseops-qa", "--execute"]) == 2
    # 4. Dry-run succeeds with 0 mutations.
    assert cleanup_qa_bot_data.main(["--slug", "caseops-qa"]) == 0
    out = capsys.readouterr().out
    payload = json.loads(out.split("CASEOPS_QA_BOT_CLEANUP ", 1)[1])
    assert payload["mode"] == "dry_run"
    assert payload["companies"][0]["before"]["matter_attachments"] == 2
    assert payload["companies"][0]["before"]["billing_usage_cost_minor"] == 1000
    for path in seeded["qa_paths"]:
        assert isinstance(path, Path) and path.exists()


def test_cleanup_script_hard_deletes_qa_bot_documents_and_costs_preserving_baseline(
    client: TestClient,
    capsys: pytest.CaptureFixture[str],
) -> None:
    seeded = _seed_qa_bot_and_sibling_data(client)
    qa_cid = str(seeded["qa_cid"])
    sib_cid = str(seeded["sib_cid"])

    rc = cleanup_qa_bot_data.main(
        ["--company-id", qa_cid, "--execute", "--confirm-qa-hard-delete"]
    )
    assert rc == 0
    out = capsys.readouterr().out
    payload = json.loads(out.split("CASEOPS_QA_BOT_CLEANUP ", 1)[1])
    report = payload["companies"][0]
    assert report["company_id"] == qa_cid
    assert report["mode"] == "executed"
    assert report["before"]["matter_attachments"] == 2
    assert report["deleted"]["matter_attachments"] == 2
    assert report["after"]["matter_attachments"] == 0
    assert report["after"]["matters"] == 1
    assert report["after"]["billing_usage_events"] == 0
    assert report["after"]["billing_usage_attributions"] == 0
    assert report["after"]["billing_usage_cost_minor"] == 0
    assert report["after"]["billing_profit_rollups"] == 0
    assert report["after"]["model_runs"] == 0
    assert report["storage"]["objects_deleted"] == 5
    assert report["storage"]["object_delete_errors"] == 0

    # Every QA bot storage file on disk is physically unlinked.
    for path in seeded["qa_paths"]:
        assert isinstance(path, Path) and not path.exists()
    # Sibling test-legal file is untouched.
    sib_path = seeded["sib_path"]
    assert isinstance(sib_path, Path) and sib_path.exists()

    with get_session_factory()() as session:
        # QA bot tenant identity + smoke bookmark + 1 clean operational matter preserved.
        assert session.get(Company, qa_cid) is not None
        assert session.get(TrackedCaseBookmark, str(seeded["smoke_bookmark_id"])) is not None
        remaining_matters = list(
            session.scalars(select(Matter).where(Matter.company_id == qa_cid))
        )
        assert [m.id for m in remaining_matters] == [str(seeded["smoke_matter_id"])]
        # Retained audit row survived with matter_id nulled cleanly.
        audit_rows = list(
            session.scalars(
                select(AuditEvent).where(
                    AuditEvent.company_id == qa_cid, AuditEvent.action == "matter.created"
                )
            )
        )
        assert len(audit_rows) == 1 and audit_rows[0].matter_id is None
        # Sibling test-legal records & billing rows are 100% untouched.
        assert (
            session.scalar(
                select(func.count(MatterAttachment.id))
                .join(Matter, Matter.id == MatterAttachment.matter_id)
                .where(Matter.company_id == sib_cid)
            )
            == 1
        )
        assert (
            session.scalar(
                select(func.sum(BillingUsageAttribution.estimated_internal_cost_minor)).where(
                    BillingUsageAttribution.company_id == sib_cid
                )
            )
            == 500
        )


@pytest.mark.postgres
def test_cleanup_script_postgres_with_production_triggers(
    isolated_postgres_client: TestClient,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """Verify hard-delete cleanup succeeds cleanly under PostgreSQL triggers and FKs."""
    seeded = _seed_qa_bot_and_sibling_data(isolated_postgres_client)
    qa_cid = str(seeded["qa_cid"])
    sib_cid = str(seeded["sib_cid"])

    rc = cleanup_qa_bot_data.main(
        ["--company-id", qa_cid, "--execute", "--confirm-qa-hard-delete"]
    )
    assert rc == 0
    out = capsys.readouterr().out
    payload = json.loads(out.split("CASEOPS_QA_BOT_CLEANUP ", 1)[1])
    report = payload["companies"][0]
    assert report["after"]["matter_attachments"] == 0
    assert report["after"]["matters"] == 1
    assert report["after"]["billing_usage_attributions"] == 0
    assert report["after"]["billing_usage_cost_minor"] == 0
    assert report["after"]["billing_profit_rollups"] == 0
    assert report["after"]["model_runs"] == 0
    assert report["storage"]["objects_deleted"] == 5
    assert report["storage"]["object_delete_errors"] == 0

    for path in seeded["qa_paths"]:
        assert isinstance(path, Path) and not path.exists()
    sib_path = seeded["sib_path"]
    assert isinstance(sib_path, Path) and sib_path.exists()

    with get_session_factory()() as session:
        assert session.get(Company, qa_cid) is not None
        assert session.get(TrackedCaseBookmark, str(seeded["smoke_bookmark_id"])) is not None
        assert (
            session.scalar(
                select(func.count(MatterAttachment.id))
                .join(Matter, Matter.id == MatterAttachment.matter_id)
                .where(Matter.company_id == sib_cid)
            )
            == 1
        )


def test_delete_gcs_blob_names_handles_concurrency_not_found_and_errors() -> None:
    from google.api_core.exceptions import NotFound

    deleted_names: list[str] = []

    class _FakeBlob:
        def __init__(self, name: str) -> None:
            self.name = name

        def delete(self) -> None:
            if self.name.endswith("already-gone.pdf"):
                raise NotFound("already deleted")
            if self.name.endswith("transient-err.pdf"):
                raise RuntimeError("transient network error")
            deleted_names.append(self.name)

    class _FakeBucket:
        def blob(self, name: str) -> _FakeBlob:
            return _FakeBlob(name)

    deleted, errors = cleanup_qa_bot_data._delete_gcs_blob_names(
        _FakeBucket(),
        [
            "cid/matters/doc1.pdf",
            "cid/matters/already-gone.pdf",
            "cid/matters/doc2.pdf",
            "cid/matters/transient-err.pdf",
        ],
    )
    assert deleted == 3
    assert errors == 1
    assert sorted(deleted_names) == ["cid/matters/doc1.pdf", "cid/matters/doc2.pdf"]


def test_cleanup_main_processes_caseops_qa_before_caseops_ip_qa(
    client: TestClient,
    capsys: pytest.CaptureFixture[str],
) -> None:
    _bootstrap_workspace(
        client,
        slug="caseops-ip-qa",
        name="CaseOps IP QA LLP",
        email="ip-qa-order@caseops.ai",
    )
    _bootstrap_workspace(
        client,
        slug="caseops-qa",
        name="CaseOps QA Bot",
        email="qa-order@caseops.ai",
    )
    assert cleanup_qa_bot_data.main([]) == 0
    out = capsys.readouterr().out
    payload = json.loads(out.split("CASEOPS_QA_BOT_CLEANUP ", 1)[1])
    assert [c["slug"] for c in payload["companies"]] == ["caseops-qa", "caseops-ip-qa"]


def test_cleanup_preserves_pinned_qa_stress_matter_and_runs_private_index_cleanly(
    client: TestClient,
    capsys: pytest.CaptureFixture[str],
) -> None:
    qa = _bootstrap_workspace(
        client,
        slug="caseops-qa",
        name="CaseOps QA Bot",
        email="qa-stress-keep@caseops.ai",
    )
    qa_cid = qa["company"]["id"]
    with get_session_factory()() as session:
        m_stress = Matter(
            company_id=qa_cid,
            title="BUG-015 HNSW stress probe",
            matter_code="QA-BUG015-HNSW-STRESS",
            practice_area="Arbitration",
            forum_level="high_court",
            status="active",
            is_active=True,
        )
        m_extra = Matter(
            company_id=qa_cid,
            title="Disposable synthetic matter",
            matter_code="QA-DISP-1",
            practice_area="litigation",
            forum_level="high_court",
            status="active",
            is_active=True,
        )
        session.add_all([m_stress, m_extra])
        session.commit()
        stress_id = m_stress.id

    rc = cleanup_qa_bot_data.main(
        ["--company-id", qa_cid, "--execute", "--confirm-qa-hard-delete"]
    )
    assert rc == 0
    out = capsys.readouterr().out
    payload = json.loads(out.split("CASEOPS_QA_BOT_CLEANUP ", 1)[1])
    report = payload["companies"][0]
    assert report["deleted"]["matters"] == 1
    assert report["after"]["matters"] == 1
    assert "warning" not in report["private_index"]
    with get_session_factory()() as session:
        remaining = list(session.scalars(select(Matter.id).where(Matter.company_id == qa_cid)))
        assert remaining == [stress_id]



