"""Real two-connection PostgreSQL concurrency proof for per-tenant DER1 locking.

Proves that replacing the cluster-wide `pg_advisory_xact_lock(1145393713, 0)`
mutex with per-tenant `pg_advisory_xact_lock(1145393713, hashtext(company_id))`:

1. Eliminates cross-tenant commit blocking across all three deferred projection
   finalizers (`caseops_counsel_finalize_v1`, `caseops_finalize_task_queue`,
   `caseops_readthrough_finalize_v1`).
2. Preserves strict same-tenant serialization and fresh-snapshot consistency.
3. Remains deadlock-free when a single User belongs to multiple companies and
   commits concurrently with per-tenant writes.
4. Keeps the migration SQL in `20261208_0001` aligned with `deferred_finalize_v2`.
"""

from __future__ import annotations

import importlib.util
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from pathlib import Path
from threading import Event
from uuid import uuid4

import pytest
from sqlalchemy import func, select, text, update

from caseops_api.db import deferred_finalize_v2
from caseops_api.db.models import (
    CompanyMembership,
    CounselReadPage,
    CounselReadPageDirty,
    MatterOutsideCounselAssignment,
    MatterReadthroughDirty,
    MatterRecommendationReadPage,
    MatterTask,
    MatterTaskQueueDirty,
    OutsideCounselSpendRecord,
    Recommendation,
    User,
)
from caseops_api.db.session import get_engine, get_session_factory
from tests.test_auth_company import auth_headers
from tests.test_counsel_read_pages_20261027_postgres import (
    begin,
    entered_or_exception,
    require_blocker,
)
from tests.test_matter_work_queue_20261027 import task as create_task
from tests.test_outside_counsel import _create_matter

STAMP = datetime(2026, 12, 8, 9, 0, 0, tzinfo=UTC)


def _seed_tenant(client, *, slug: str, email: str) -> dict:
    client.cookies.clear()
    bootstrap = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": f"DER1 Firm {slug}",
            "company_slug": slug,
            "company_type": "law_firm",
            "owner_full_name": f"Owner {slug}",
            "owner_email": email,
            "owner_password": "FoundersPass123!",
        },
    )
    assert bootstrap.status_code == 200, bootstrap.text
    auth = bootstrap.json()
    client.cookies.clear()
    headers = auth_headers(auth["access_token"])
    matter = _create_matter(
        client,
        auth["access_token"],
        title=f"Matter {slug}",
        matter_code=f"DER1-{slug.upper().replace('-', '')[:12]}",
    )
    profile = client.post(
        "/api/outside-counsel/profiles",
        headers=headers,
        json={
            "name": f"Counsel {slug}",
            "primary_contact_name": "Contact",
            "primary_contact_email": f"contact-{slug}@der1test.in",
            "firm_city": "New Delhi",
            "jurisdictions": ["Delhi High Court"],
            "practice_areas": ["Commercial Litigation"],
            "panel_status": "preferred",
        },
    )
    assert profile.status_code == 200, profile.text
    counsel = profile.json()
    assignment = client.post(
        "/api/outside-counsel/assignments",
        headers=headers,
        json={
            "matter_id": matter["id"],
            "counsel_id": counsel["id"],
            "role_summary": "Lead counsel",
            "budget_amount_minor": 10000,
            "currency": "INR",
            "status": "approved",
        },
    )
    assert assignment.status_code == 200, assignment.text
    spend = client.post(
        "/api/outside-counsel/spend-records",
        headers=headers,
        json={
            "matter_id": matter["id"],
            "counsel_id": counsel["id"],
            "assignment_id": assignment.json()["id"],
            "description": f"Initial spend {slug}",
            "currency": "INR",
            "amount_minor": 5000,
            "approved_amount_minor": 1000,
            "status": "approved",
            "notes": f"Initial note {slug}",
        },
    )
    assert spend.status_code == 200, spend.text
    owner = {**auth, "headers": headers}
    created_task = create_task(
        client,
        owner,
        matter,
        auth["membership"]["id"],
        title=f"Initial task {slug}",
    )
    rec_id = str(uuid4())
    with get_session_factory()() as session:
        session.add(
            Recommendation(
                id=rec_id,
                company_id=auth["company"]["id"],
                matter_id=matter["id"],
                type="authority",
                title=f"Initial rec {slug}",
                rationale="Initial rationale",
                primary_option_index=0,
                assumptions_json="[]",
                missing_facts_json="[]",
                retrieved_authorities_json="[]",
                confidence="low",
                review_required=True,
                status="proposed",
                created_at=STAMP,
                updated_at=STAMP,
            )
        )
        session.commit()
    return {
        "auth": auth,
        "company_id": auth["company"]["id"],
        "membership_id": auth["membership"]["id"],
        "user_id": auth["user"]["id"],
        "headers": headers,
        "matter_id": matter["id"],
        "counsel_id": counsel["id"],
        "assignment_id": assignment.json()["id"],
        "spend_id": spend.json()["id"],
        "task_id": created_task["id"],
        "rec_id": rec_id,
    }


def test_migration_sql_matches_deferred_finalize_v2_module() -> None:
    migration_path = (
        Path(__file__).resolve().parents[1]
        / "alembic"
        / "versions"
        / "20261208_0001_per_tenant_der1_and_duplicate_index_cleanup.py"
    )
    spec = importlib.util.spec_from_file_location("migration_20261208_0001", migration_path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    assert tuple(deferred_finalize_v2.postgres_statements(include_counsel=True)) == (
        module._POSTGRES_FINALIZER_STATEMENTS
    )
    for sql in deferred_finalize_v2.postgres_statements(include_counsel=True):
        assert "pg_advisory_xact_lock(1145393713, 0)" not in sql
        assert "pg_advisory_xact_lock(1145393713,0)" not in sql


@pytest.mark.postgres
def test_cross_tenant_commits_do_not_block_each_other_while_same_tenant_serializes(
    isolated_postgres_client,
) -> None:
    tenant_a = _seed_tenant(
        isolated_postgres_client,
        slug="der1-tenant-a",
        email="owner-a@der1test.in",
    )
    tenant_b = _seed_tenant(
        isolated_postgres_client,
        slug="der1-tenant-b",
        email="owner-b@der1test.in",
    )
    # Ensure Tenant A and Tenant B hash to distinct DER1 keys (non-colliding UUIDs).
    with get_engine().connect() as connection:
        hash_a, hash_b = connection.execute(
            text("SELECT hashtext(:a), hashtext(:b)"),
            {"a": tenant_a["company_id"], "b": tenant_b["company_id"]},
        ).one()
    assert hash_a != hash_b

    engine = get_engine()
    same_tenant_ready = Event()
    same_tenant_pid: dict[str, int] = {}

    def tenant_b_commit_all_three_projections() -> None:
        with get_session_factory()() as session:
            session.execute(text("SET LOCAL lock_timeout = '2s'"))
            session.execute(text("SET LOCAL statement_timeout = '5s'"))
            session.execute(
                update(Recommendation)
                .where(Recommendation.id == tenant_b["rec_id"])
                .values(title="Tenant B concurrent rec", updated_at=STAMP + timedelta(seconds=5))
            )
            session.execute(
                update(MatterTask)
                .where(MatterTask.id == tenant_b["task_id"])
                .values(title="Tenant B concurrent task")
            )
            session.execute(
                update(OutsideCounselSpendRecord)
                .where(OutsideCounselSpendRecord.id == tenant_b["spend_id"])
                .values(notes="Tenant B concurrent spend")
            )
            session.commit()

    def tenant_a_peer_commit() -> None:
        with get_session_factory()() as session:
            session.execute(text("SET LOCAL lock_timeout = '5s'"))
            session.execute(text("SET LOCAL statement_timeout = '5s'"))
            same_tenant_pid["pid"] = int(session.scalar(text("SELECT pg_backend_pid()")))
            session.execute(
                update(Recommendation)
                .where(Recommendation.id == tenant_a["rec_id"])
                .values(title="Tenant A peer rec", updated_at=STAMP + timedelta(seconds=10))
            )
            same_tenant_ready.set()
            session.commit()

    # Connection 1 holds Tenant A's per-tenant DER1 lock across a deferred commit.
    with engine.connect() as tenant_a_holder, ThreadPoolExecutor(max_workers=2) as pool:
        holder_pid = begin(tenant_a_holder)
        tenant_a_holder.execute(
            text("SELECT pg_advisory_xact_lock(1145393713, hashtext(:company_id))"),
            {"company_id": tenant_a["company_id"]},
        )

        # 1. Tenant B MUST commit immediately without waiting for Tenant A!
        tenant_b_future = pool.submit(tenant_b_commit_all_three_projections)
        tenant_b_future.result(timeout=3)

        # 2. A concurrent Tenant A writer MUST still block on Tenant A's DER1 lock.
        tenant_a_peer_future = pool.submit(tenant_a_peer_commit)
        try:
            entered_or_exception(same_tenant_ready, tenant_a_peer_future)
            require_blocker(same_tenant_pid["pid"], holder_pid, tenant_a_peer_future)
            assert not tenant_a_peer_future.done()
        finally:
            tenant_a_holder.commit()

        tenant_a_peer_future.result(timeout=5)

    # Verify both Tenant B's and Tenant A's derived read-through pages are fully consistent
    # and all dirty tables are drained.
    with get_session_factory()() as session:
        assert session.scalar(select(func.count()).select_from(CounselReadPageDirty)) == 0
        assert session.scalar(select(func.count()).select_from(MatterTaskQueueDirty)) == 0
        assert session.scalar(select(func.count()).select_from(MatterReadthroughDirty)) == 0

        rec_b_page = session.scalar(
            select(MatterRecommendationReadPage).where(
                MatterRecommendationReadPage.company_id == tenant_b["company_id"],
                MatterRecommendationReadPage.matter_id == tenant_b["matter_id"],
                MatterRecommendationReadPage.layout == "chron",
            )
        )
        assert rec_b_page is not None
        assert rec_b_page.payload[0]["title"] == "Tenant B concurrent rec"

        rec_a_page = session.scalar(
            select(MatterRecommendationReadPage).where(
                MatterRecommendationReadPage.company_id == tenant_a["company_id"],
                MatterRecommendationReadPage.matter_id == tenant_a["matter_id"],
                MatterRecommendationReadPage.layout == "chron",
            )
        )
        assert rec_a_page is not None
        assert rec_a_page.payload[0]["title"] == "Tenant A peer rec"

        spend_b_page = session.scalar(
            select(CounselReadPage).where(
                CounselReadPage.company_id == tenant_b["company_id"],
                CounselReadPage.matter_id == tenant_b["matter_id"],
                CounselReadPage.record_kind == "spend",
            )
        )
        assert spend_b_page is not None
        assert spend_b_page.note_00 == "Tenant B concurrent spend"


@pytest.mark.postgres
def test_multi_tenant_user_rename_is_deadlock_free_and_updates_both_tenants(
    isolated_postgres_client,
) -> None:
    tenant_a = _seed_tenant(
        isolated_postgres_client,
        slug="der1-multi-a",
        email="multi-a@der1test.in",
    )
    tenant_b = _seed_tenant(
        isolated_postgres_client,
        slug="der1-multi-b",
        email="multi-b@der1test.in",
    )
    shared_user_id = tenant_a["user_id"]
    membership_in_b_id = str(uuid4())
    with get_session_factory()() as session:
        session.add(
            CompanyMembership(
                id=membership_in_b_id,
                company_id=tenant_b["company_id"],
                user_id=shared_user_id,
                role="member",
                is_active=True,
            )
        )
        session.flush()
        session.execute(
            update(MatterOutsideCounselAssignment)
            .where(MatterOutsideCounselAssignment.id == tenant_b["assignment_id"])
            .values(assigned_by_membership_id=membership_in_b_id)
        )
        session.commit()

    # Order the two tenants in reverse hash order for concurrent updates to exercise
    # sorted per-tenant DER1 acquisition without deadlocking.
    with get_engine().connect() as connection:
        hash_a, hash_b = connection.execute(
            text("SELECT hashtext(:a), hashtext(:b)"),
            {"a": tenant_a["company_id"], "b": tenant_b["company_id"]},
        ).one()
    higher_tenant = tenant_a if hash_a > hash_b else tenant_b
    lower_tenant = tenant_b if hash_a > hash_b else tenant_a

    def rename_shared_user() -> None:
        with get_session_factory()() as session:
            session.execute(text("SET LOCAL lock_timeout = '5s'"))
            session.execute(text("SET LOCAL statement_timeout = '5s'"))
            session.execute(
                update(User)
                .where(User.id == shared_user_id)
                .values(full_name="Updated Multi-Tenant Counsel Name")
            )
            session.commit()

    def write_higher_then_lower_tenant() -> None:
        with get_session_factory()() as session:
            session.execute(text("SET LOCAL lock_timeout = '5s'"))
            session.execute(text("SET LOCAL statement_timeout = '5s'"))
            session.execute(
                update(OutsideCounselSpendRecord)
                .where(OutsideCounselSpendRecord.id == higher_tenant["spend_id"])
                .values(notes="Higher hash tenant write")
            )
            session.execute(
                update(MatterTask)
                .where(MatterTask.id == lower_tenant["task_id"])
                .values(title="Lower hash tenant write")
            )
            session.commit()

    with ThreadPoolExecutor(max_workers=2) as pool:
        f1 = pool.submit(rename_shared_user)
        f2 = pool.submit(write_higher_then_lower_tenant)
        f1.result(timeout=5)
        f2.result(timeout=5)

    with get_session_factory()() as session:
        for tenant in (tenant_a, tenant_b):
            page = session.scalar(
                select(CounselReadPage).where(
                    CounselReadPage.company_id == tenant["company_id"],
                    CounselReadPage.matter_id == tenant["matter_id"],
                    CounselReadPage.record_kind == "assignment",
                )
            )
            assert page is not None
            assert page.payload[0]["actor_name"] == "Updated Multi-Tenant Counsel Name"
