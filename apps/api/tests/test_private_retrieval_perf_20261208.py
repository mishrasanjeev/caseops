"""Regression tests for Wave 2 private-retrieval performance and hybrid prefiltering.

Covers:
1. Single-pass live-projection scan in `inspect_private_index_integrity` (1 SELECT
   over `private_index_projections` live rows instead of 3, and never reading
   payload columns `content_text` or `embedding_json`).
2. Hybrid lexical + recency candidate union in `prefilter_private_projection_ids`
   when `query_embedding` is supplied (`require_lexical_match=False`), preventing
   an older lexically matching projection beyond the newest 200 rows from
   becoming invisible while preserving pure semantic paraphrase recall.
3. Bounded generation locking in `create_shadow_private_generation` and
   `activate_private_generation` (never locking historical `retired`/`failed` rows).
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import uuid4

from sqlalchemy import event, select

from caseops_api.db.models import (
    Client,
    Company,
    CompanyMembership,
    PrivateIndexGeneration,
    PrivateIndexProjection,
    PrivateIndexProjectionScope,
    User,
)
from caseops_api.db.session import get_engine, get_session_factory
from caseops_api.services.identity import SessionContext
from caseops_api.services.private_retrieval import (
    MAX_PREFILTER_CANDIDATES,
    activate_private_generation,
    create_shadow_private_generation,
    mark_private_generation_ready,
    prefilter_private_projection_ids,
)
from caseops_api.services.private_retrieval_jobs import (
    MAX_PRIVATE_WRITE_BATCH,
    inspect_private_index_integrity,
    rebuild_private_index,
)
from tests.test_auth_company import auth_headers, bootstrap_company


def test_private_write_batch_size_preserves_50_row_lock_bound() -> None:
    assert MAX_PRIVATE_WRITE_BATCH == 50


def test_integrity_inspection_scans_live_projections_once_without_payload_columns(
    client,
) -> None:
    auth = bootstrap_company(client)
    headers = auth_headers(auth["access_token"])
    company_id = str(auth["company"]["id"])

    for idx in range(5):
        resp = client.post(
            "/api/clients/",
            headers=headers,
            json={
                "name": f"Integrity Scan Client {idx}",
                "client_type": "corporate",
                "primary_contact_email": f"scan{idx}@asterlegal.in",
            },
        )
        assert resp.status_code == 200, resp.text

    with get_session_factory()() as session:
        rebuild_private_index(session, company_id=company_id, activate=True)
        session.commit()

    statements: list[str] = []

    def _capture(_conn, _cursor, statement, _params, _context, _executemany):
        statements.append(statement)

    engine = get_engine()
    event.listen(engine, "before_cursor_execute", _capture)
    try:
        with get_session_factory()() as session:
            report = inspect_private_index_integrity(
                session,
                company_id=company_id,
                event_lag_slo_seconds=60,
            )
    finally:
        event.remove(engine, "before_cursor_execute", _capture)

    assert report.release_blocked is False
    assert report.blockers == ()
    assert report.live_projection_count >= 5

    # Only ONE SELECT should touch live (non-tombstoned) rows of the active
    # generation in private_index_projections, and it must never pull content_text
    # or embedding_json.
    live_projection_selects = [
        sql
        for sql in statements
        if "FROM private_index_projections" in sql
        and "is_tombstoned" in sql
        and "content_sha256" in sql
    ]
    assert len(live_projection_selects) == 1
    assert "content_text" not in live_projection_selects[0]
    assert "embedding_json" not in live_projection_selects[0]

    # No separate COUNT(*) query over active-generation live rows should run
    # (the B4-ADJ-40 retained-payload check uses a subquery over retired/failed
    # generations, not `generation_id = ?`, and the unscoped anti-join uses
    # `NOT (EXISTS ...)`).
    active_count_selects = [
        sql
        for sql in statements
        if "FROM private_index_projections" in sql
        and "count(" in sql.lower()
        and "generation_id = " in sql
        and "NOT (EXISTS" not in sql
        and "is_tombstoned IS false" in sql.replace("= 0", "IS false")
    ]
    assert active_count_selects == []

    # Orphan-scope verification must emit one top-level NOT EXISTS per scope_type
    # (never OR-wrapped correlated NOT EXISTS subqueries that block PostgreSQL
    # Hash Anti-Join rewrites on 8k-28k+ projection tenants).
    orphan_scope_selects = [
        sql
        for sql in statements
        if "FROM private_index_projection_scopes JOIN" in sql
        and "NOT (EXISTS" in sql
    ]
    assert len(orphan_scope_selects) == 3
    assert all(" OR " not in sql for sql in orphan_scope_selects)


def test_hybrid_prefilter_finds_old_lexical_match_beyond_200_and_recent_semantic_match(
    client,
) -> None:
    auth = bootstrap_company(client)
    headers = auth_headers(auth["access_token"])
    company_id = str(auth["company"]["id"])
    user_id = str(auth["user"]["id"])
    membership_id = str(auth["membership"]["id"])
    now = datetime(2026, 12, 8, 9, 0, 0, tzinfo=UTC)

    created_client = client.post(
        "/api/clients/",
        headers=headers,
        json={
            "name": "Solaris Refinery Holdings",
            "client_type": "corporate",
            "primary_contact_email": "legal@solarisrefinery.in",
        },
    )
    assert created_client.status_code == 200, created_client.text
    client_id = str(created_client.json()["id"])

    with get_session_factory()() as session:
        generation = PrivateIndexGeneration(
            id=str(uuid4()),
            company_id=company_id,
            generation_number=1,
            state="active",
            access_policy_generation=1,
            tombstone_generation=0,
            expected_projection_count=MAX_PREFILTER_CANDIDATES + 27,
            verified_projection_count=MAX_PREFILTER_CANDIDATES + 27,
            verification_sha256="a" * 64,
            verified_at=now,
            activated_at=now,
            created_at=now,
        )
        session.add(generation)
        session.flush()

        old_lexical_id = str(uuid4())
        recent_semantic_id = str(uuid4())
        rows: list[PrivateIndexProjection] = [
            PrivateIndexProjection(
                id=old_lexical_id,
                company_id=company_id,
                generation_id=generation.id,
                source_type="client",
                source_id=client_id,
                source_version="v-old",
                chunk_ordinal=0,
                label="Older Arbitration Clause",
                content_text="Exclusive arbitration indemnity covenant for Solaris refinery.",
                content_sha256="b" * 64,
                confidentiality="internal",
                is_privileged=False,
                source_state="active",
                approval_state="not_required",
                access_policy_version=0,
                access_policy_generation=1,
                tombstone_generation=0,
                is_tombstoned=False,
                created_at=now - timedelta(days=30),
                updated_at=now - timedelta(days=30),
            ),
            PrivateIndexProjection(
                id=recent_semantic_id,
                company_id=company_id,
                generation_id=generation.id,
                source_type="client",
                source_id=client_id,
                source_version="v-recent",
                chunk_ordinal=0,
                label="Recent Paraphrase",
                content_text="Recent neutral dispute settlement memo without keyword overlap.",
                content_sha256="c" * 64,
                confidentiality="internal",
                is_privileged=False,
                source_state="active",
                approval_state="not_required",
                access_policy_version=0,
                access_policy_generation=1,
                tombstone_generation=0,
                is_tombstoned=False,
                created_at=now,
                updated_at=now,
            ),
        ]
        # Insert 225 newer filler projections so `old_lexical_id` sits well past
        # the newest MAX_PREFILTER_CANDIDATES (200) window.
        for offset in range(1, MAX_PREFILTER_CANDIDATES + 26):
            ts = now - timedelta(seconds=offset)
            rows.append(
                PrivateIndexProjection(
                    id=str(uuid4()),
                    company_id=company_id,
                    generation_id=generation.id,
                    source_type="client",
                    source_id=client_id,
                    source_version=f"v-{offset}",
                    chunk_ordinal=0,
                    label=f"Filler {offset}",
                    content_text=f"Routine quarterly docket entry number {offset}.",
                    content_sha256=f"{offset:064x}",
                    confidentiality="internal",
                    is_privileged=False,
                    source_state="active",
                    approval_state="not_required",
                    access_policy_version=0,
                    access_policy_generation=1,
                    tombstone_generation=0,
                    is_tombstoned=False,
                    created_at=ts,
                    updated_at=ts,
                )
            )
        session.add_all(rows)
        session.flush()
        session.add_all(
            [
                PrivateIndexProjectionScope(
                    company_id=company_id,
                    projection_id=row.id,
                    scope_type="client",
                    scope_id=client_id,
                    client_id=client_id,
                    access_policy_version=0,
                )
                for row in rows
            ]
        )
        session.commit()

        company = session.get(Company, company_id)
        membership = session.get(CompanyMembership, membership_id)
        user = session.get(User, user_id)
        assert company is not None and membership is not None and user is not None
        context = SessionContext(
            user=user,
            company=company,
            membership=membership,
        )
        assert session.get(Client, client_id) is not None

        candidates = prefilter_private_projection_ids(
            session,
            context=context,
            query="Solaris arbitration indemnity",
            filters={"client_id": client_id},
            require_lexical_match=False,
        )

    assert len(candidates) <= MAX_PREFILTER_CANDIDATES
    assert old_lexical_id in candidates
    assert recent_semantic_id in candidates


def test_generation_lifecycle_queries_filter_out_retired_history(client) -> None:
    auth = bootstrap_company(client)
    company_id = str(auth["company"]["id"])
    now = datetime(2026, 12, 8, 9, 0, 0, tzinfo=UTC)

    with get_session_factory()() as session:
        # Seed 20 retired historical generations plus 1 active generation.
        for gen_num in range(1, 21):
            session.add(
                PrivateIndexGeneration(
                    id=str(uuid4()),
                    company_id=company_id,
                    generation_number=gen_num,
                    state="retired",
                    access_policy_generation=1,
                    tombstone_generation=0,
                    expected_projection_count=0,
                    verified_projection_count=0,
                    verification_sha256="d" * 64,
                    verified_at=now,
                    activated_at=now,
                    retired_at=now,
                    created_at=now,
                )
            )
        active = PrivateIndexGeneration(
            id=str(uuid4()),
            company_id=company_id,
            generation_number=21,
            state="active",
            access_policy_generation=1,
            tombstone_generation=0,
            expected_projection_count=0,
            verified_projection_count=0,
            verification_sha256="e" * 64,
            verified_at=now,
            activated_at=now,
            created_at=now,
        )
        session.add(active)
        session.commit()

        statements: list[str] = []

        def _capture(_conn, _cursor, statement, _params, _context, _executemany):
            statements.append(" ".join(statement.lower().split()))

        engine = get_engine()
        event.listen(engine, "before_cursor_execute", _capture)
        try:
            shadow = create_shadow_private_generation(
                session,
                company_id=company_id,
            )
            assert shadow.generation_number == 22
            mark_private_generation_ready(
                session,
                company_id=company_id,
                generation_id=shadow.id,
                expected_projection_count=0,
            )
            activated = activate_private_generation(
                session,
                company_id=company_id,
                generation_id=shadow.id,
                expected_active_generation_id=active.id,
            )
            session.commit()
        finally:
            event.remove(engine, "before_cursor_execute", _capture)

        assert activated.state == "active"
        assert activated.generation_number == 22
        # Verify create_shadow and activate generation queries filter by active/open states
        # rather than locking all retired historical generations.
        gen_selects = [
            sql
            for sql in statements
            if "from private_index_generations" in sql and "max(" not in sql
        ]
        assert any("state in" in sql for sql in gen_selects)
        # Retired rows remain intact for saved-manifest verification invariants.
        retired_count = len(
            session.scalars(
                select(PrivateIndexGeneration).where(
                    PrivateIndexGeneration.company_id == company_id,
                    PrivateIndexGeneration.state == "retired",
                )
            ).all()
        )
        assert retired_count == 21


def test_multi_term_prefilter_prioritizes_all_term_matches_over_200_partial_matches(
    client,
) -> None:
    auth = bootstrap_company(client)
    headers = auth_headers(auth["access_token"])
    company_id = str(auth["company"]["id"])
    user_id = str(auth["user"]["id"])
    membership_id = str(auth["membership"]["id"])

    other_resp = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": "Other Legal LLP",
            "company_slug": "other-legal",
            "company_type": "law_firm",
            "owner_full_name": "Other Owner",
            "owner_email": "owner@otherlegal.in",
            "owner_password": "FoundersPass123!",
        },
    )
    assert other_resp.status_code == 200, other_resp.text
    other_company_id = str(other_resp.json()["company"]["id"])

    now = datetime(2026, 12, 26, 12, 0, 0, tzinfo=UTC)

    created_client = client.post(
        "/api/clients/",
        headers=headers,
        json={
            "name": "Exact Release Review Holdings",
            "client_type": "corporate",
            "primary_contact_email": "ip@exactrelease.in",
        },
    )
    assert created_client.status_code == 200, created_client.text
    client_id = str(created_client.json()["id"])

    with get_session_factory()() as session:
        generation = PrivateIndexGeneration(
            id=str(uuid4()),
            company_id=company_id,
            generation_number=2,
            state="active",
            access_policy_generation=1,
            tombstone_generation=0,
            expected_projection_count=MAX_PREFILTER_CANDIDATES + 26,
            verified_projection_count=MAX_PREFILTER_CANDIDATES + 26,
            verification_sha256="f" * 64,
            verified_at=now,
            activated_at=now,
            created_at=now,
        )
        retired_generation = PrivateIndexGeneration(
            id=str(uuid4()),
            company_id=company_id,
            generation_number=1,
            state="retired",
            access_policy_generation=1,
            tombstone_generation=0,
            expected_projection_count=1,
            verified_projection_count=1,
            verification_sha256="d" * 64,
            verified_at=now - timedelta(hours=1),
            activated_at=now - timedelta(hours=1),
            retired_at=now,
            created_at=now - timedelta(hours=1),
        )
        other_generation = PrivateIndexGeneration(
            id=str(uuid4()),
            company_id=other_company_id,
            generation_number=1,
            state="active",
            access_policy_generation=1,
            tombstone_generation=0,
            expected_projection_count=1,
            verified_projection_count=1,
            verification_sha256="e" * 64,
            verified_at=now,
            activated_at=now,
            created_at=now,
        )
        session.add_all([generation, retired_generation, other_generation])
        session.flush()

        exact_match_id = str(uuid4())
        retired_gen_match_id = str(uuid4())
        cross_tenant_match_id = str(uuid4())

        rows: list[PrivateIndexProjection] = [
            PrivateIndexProjection(
                id=exact_match_id,
                company_id=company_id,
                generation_id=generation.id,
                source_type="client",
                source_id=client_id,
                source_version="v-exact",
                chunk_ordinal=0,
                label="IPLF-063B exact-release review 5eaa282d0784",
                content_text="IPLF-063B exact-release review 5eaa282d0784 trademark opposition",
                content_sha256="1" * 64,
                confidentiality="internal",
                is_privileged=False,
                source_state="active",
                approval_state="not_required",
                access_policy_version=0,
                access_policy_generation=1,
                tombstone_generation=0,
                is_tombstoned=False,
                created_at=now - timedelta(hours=2),
                updated_at=now - timedelta(hours=2),
            ),
            PrivateIndexProjection(
                id=retired_gen_match_id,
                company_id=company_id,
                generation_id=retired_generation.id,
                source_type="client",
                source_id=client_id,
                source_version="v-retired",
                chunk_ordinal=0,
                label="IPLF-063B exact-release review 5eaa282d0784",
                content_text="IPLF-063B exact-release review 5eaa282d0784 retired",
                content_sha256="2" * 64,
                confidentiality="internal",
                is_privileged=False,
                source_state="active",
                approval_state="not_required",
                access_policy_version=0,
                access_policy_generation=1,
                tombstone_generation=0,
                is_tombstoned=False,
                created_at=now,
                updated_at=now,
            ),
            PrivateIndexProjection(
                id=cross_tenant_match_id,
                company_id=other_company_id,
                generation_id=other_generation.id,
                source_type="client",
                source_id=str(uuid4()),
                source_version="v-other",
                chunk_ordinal=0,
                label="IPLF-063B exact-release review 5eaa282d0784",
                content_text="IPLF-063B exact-release review 5eaa282d0784 cross tenant",
                content_sha256="3" * 64,
                confidentiality="internal",
                is_privileged=False,
                source_state="active",
                approval_state="not_required",
                access_policy_version=0,
                access_policy_generation=1,
                tombstone_generation=0,
                is_tombstoned=False,
                created_at=now,
                updated_at=now,
            ),
        ]

        # Seed >200 newer rows matching 3 of the 4 query terms so an OR-only
        # LIMIT 200 prefilter would drop the older exact all-term row.
        for offset in range(1, MAX_PREFILTER_CANDIDATES + 26):
            ts = now - timedelta(seconds=offset)
            rows.append(
                PrivateIndexProjection(
                    id=str(uuid4()),
                    company_id=company_id,
                    generation_id=generation.id,
                    source_type="client",
                    source_id=client_id,
                    source_version=f"v-hist-{offset}",
                    chunk_ordinal=0,
                    label=f"IPLF-063B exact-release review deadbeef{offset:04x}",
                    content_text=f"IPLF-063B exact-release review deadbeef{offset:04x}",
                    content_sha256=f"{offset + 1000:064x}",
                    confidentiality="internal",
                    is_privileged=False,
                    source_state="active",
                    approval_state="not_required",
                    access_policy_version=0,
                    access_policy_generation=1,
                    tombstone_generation=0,
                    is_tombstoned=False,
                    created_at=ts,
                    updated_at=ts,
                )
            )
        session.add_all(rows)
        session.flush()
        session.add_all(
            [
                PrivateIndexProjectionScope(
                    company_id=company_id,
                    projection_id=row.id,
                    scope_type="client",
                    scope_id=client_id,
                    client_id=client_id,
                    access_policy_version=0,
                )
                for row in rows
                if row.company_id == company_id
            ]
        )
        session.commit()

        company = session.get(Company, company_id)
        membership = session.get(CompanyMembership, membership_id)
        user = session.get(User, user_id)
        assert company is not None and membership is not None and user is not None
        context = SessionContext(user=user, company=company, membership=membership)

        lexical_candidates = prefilter_private_projection_ids(
            session,
            context=context,
            query="IPLF-063B exact-release review 5eaa282d0784",
            filters={"client_id": client_id},
            require_lexical_match=True,
        )
        autocomplete_candidates = prefilter_private_projection_ids(
            session,
            context=context,
            query="IPLF-063B exact-release review 5eaa282d0784",
            filters={"client_id": client_id},
            require_lexical_match=True,
            limit=12,
        )
        hybrid_candidates = prefilter_private_projection_ids(
            session,
            context=context,
            query="IPLF-063B exact-release review 5eaa282d0784",
            filters={"client_id": client_id},
            require_lexical_match=False,
        )
        partial_fallback = prefilter_private_projection_ids(
            session,
            context=context,
            query="IPLF-063B nonexistent-token-xyz",
            filters={"client_id": client_id},
            require_lexical_match=True,
            limit=12,
        )

    assert len(lexical_candidates) == MAX_PREFILTER_CANDIDATES
    assert lexical_candidates[0] == exact_match_id
    assert retired_gen_match_id not in lexical_candidates
    assert cross_tenant_match_id not in lexical_candidates

    assert len(autocomplete_candidates) == 12
    assert autocomplete_candidates[0] == exact_match_id
    assert retired_gen_match_id not in autocomplete_candidates
    assert cross_tenant_match_id not in autocomplete_candidates

    assert len(hybrid_candidates) <= MAX_PREFILTER_CANDIDATES
    assert exact_match_id in hybrid_candidates
    assert retired_gen_match_id not in hybrid_candidates
    assert cross_tenant_match_id not in hybrid_candidates

    # Partial-term OR fallback still returns matching rows when no row has every term.
    assert len(partial_fallback) == 12
    assert retired_gen_match_id not in partial_fallback
    assert cross_tenant_match_id not in partial_fallback


def test_private_rebuild_uses_multi_row_inserts_not_executemany(client) -> None:
    auth = bootstrap_company(client)
    headers = auth_headers(auth["access_token"])
    company_id = str(auth["company"]["id"])

    for idx in range(12):
        resp = client.post(
            "/api/clients/",
            headers=headers,
            json={
                "name": f"Multi Row Client {idx}",
                "client_type": "corporate",
                "primary_contact_email": f"multirow{idx}@asterlegal.in",
            },
        )
        assert resp.status_code == 200, resp.text

    insert_events: list[tuple[str, bool]] = []

    def _capture(_conn, _cursor, statement, _params, _context, executemany):
        upper = statement.lstrip().upper()
        if upper.startswith("INSERT INTO PRIVATE_INDEX_PROJECTION"):
            insert_events.append((statement, bool(executemany)))

    engine = get_engine()
    event.listen(engine, "before_cursor_execute", _capture)
    try:
        with get_session_factory()() as session:
            summary = rebuild_private_index(session, company_id=company_id, activate=True)
            session.commit()
    finally:
        event.remove(engine, "before_cursor_execute", _capture)

    assert summary.projection_count >= 12
    projection_inserts = [
        (sql, em) for sql, em in insert_events if "private_index_projections" in sql.lower()
    ]
    scope_inserts = [
        (sql, em) for sql, em in insert_events if "private_index_projection_scopes" in sql.lower()
    ]
    assert len(projection_inserts) == 1
    assert len(scope_inserts) == 1
    assert projection_inserts[0][1] is False
    assert scope_inserts[0][1] is False


