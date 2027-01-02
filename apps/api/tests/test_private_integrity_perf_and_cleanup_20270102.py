"""Tests for 20270102_0001 integrity covering index, lean source scan, and IP13/15/17 cleanup."""

from __future__ import annotations

import os
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

import pytest
import sqlalchemy as sa
from alembic.config import Config
from sqlalchemy import event, inspect, text

from alembic import command
from caseops_api.core.settings import get_settings
from caseops_api.db.base import Base
from caseops_api.db.models import (
    Client,
    Company,
    CompanyMembership,
    IpDocketRecord,
    Matter,
    PrivateIndexGeneration,
    PrivateIndexProjection,
    PrivateIndexProjectionScope,
    User,
)
from caseops_api.db.session import clear_engine_cache, get_engine, get_session_factory
from caseops_api.scripts import cleanup_test_legal_synthetic_data
from caseops_api.services.private_retrieval import (
    private_client_projection_text,
    private_ip_docket_projection_text,
    private_matter_projection_text,
    private_source_projection_text,
)
from caseops_api.services.private_retrieval_jobs import (
    inspect_private_index_integrity,
    rebuild_private_index,
)
from tests.fixtures_postgres_client import temporary_http_database
from tests.test_auth_company import auth_headers, bootstrap_company


def test_covering_live_integrity_index_registered_in_metadata_and_sqlite(client) -> None:
    assert client is not None
    table = Base.metadata.tables["private_index_projections"]
    by_name = {idx.name: idx for idx in table.indexes}
    assert "ix_private_projection_live_integrity" in by_name
    expected_cols = [
        "company_id",
        "generation_id",
        "id",
        "source_type",
        "source_id",
        "source_version",
        "content_sha256",
    ]
    assert [col.name for col in by_name["ix_private_projection_live_integrity"].columns] == (
        expected_cols
    )

    insp = inspect(get_engine())
    db_indexes = {idx["name"]: idx for idx in insp.get_indexes("private_index_projections")}
    assert "ix_private_projection_live_integrity" in db_indexes
    assert db_indexes["ix_private_projection_live_integrity"]["column_names"] == expected_cols


def test_private_projection_field_helpers_match_orm_formatter_exactly() -> None:
    client_row = Client(
        id=str(uuid4()),
        company_id=str(uuid4()),
        name="  Aster   Holdings ",
        client_type="corporate",
        kyc_status="verified",
    )
    assert private_source_projection_text(client_row) == private_client_projection_text(
        name=client_row.name,
        client_type=client_row.client_type,
        kyc_status=client_row.kyc_status,
    )

    matter_row = Matter(
        id=str(uuid4()),
        company_id=client_row.company_id,
        matter_code="M-2027-01",
        title="Trademark Opposition Appeal",
        status="active",
        practice_area="Intellectual Property",
        forum_level="high_court",
        court_name="Delhi High Court",
        client_name="Aster Holdings",
        description="  Urgent interim injunction  ",
    )
    assert private_source_projection_text(matter_row) == private_matter_projection_text(
        matter_code=matter_row.matter_code,
        title=matter_row.title,
        status=matter_row.status,
        practice_area=matter_row.practice_area,
        court_name=matter_row.court_name,
        forum_level=matter_row.forum_level,
        client_name=matter_row.client_name,
        description=matter_row.description,
    )

    docket_row = IpDocketRecord(
        id=str(uuid4()),
        company_id=client_row.company_id,
        title="PINE LABS",
        record_type="trademark",
        status="registered",
        primary_identifier=None,
    )
    assert private_source_projection_text(docket_row) == private_ip_docket_projection_text(
        title=docket_row.title,
        record_type=docket_row.record_type,
        status=docket_row.status,
        primary_identifier=docket_row.primary_identifier,
    )


def test_integrity_scan_uses_lean_scalar_queries_and_omits_giant_in_list_above_500(
    client,
) -> None:
    auth = bootstrap_company(client)
    headers = auth_headers(auth["access_token"])
    company_id = str(auth["company"]["id"])
    assert headers["Authorization"].startswith("Bearer ")

    # Seed 515 active IP dockets so grouped_sources["ip_docket"] exceeds the 500-ID IN threshold.
    with get_session_factory()() as session:
        dockets = [
            IpDocketRecord(
                id=str(uuid4()),
                company_id=company_id,
                title=f"Bulk Integrity Docket {idx:04d}",
                record_type="trademark",
                status="filed",
                primary_identifier=f"TM-2027-{idx:04d}",
                is_active=True,
            )
            for idx in range(515)
        ]
        session.add_all(dockets)
        session.commit()
        first_docket_id = dockets[0].id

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
    assert report.live_projection_count >= 515
    assert report.stale_source_count == 0

    docket_selects = [
        sql
        for sql in statements
        if "FROM ip_docket_records" in sql
        and "ip_docket_records.primary_identifier" in sql
    ]
    assert len(docket_selects) == 1
    # Must NOT emit a giant IN (...) clause or fetch unused ORM columns.
    assert " IN (" not in docket_selects[0]
    assert "metadata_json" not in docket_selects[0]
    assert "jurisdiction" not in docket_selects[0]

    # Mutate one docket directly and confirm the lean scan still catches stale_source_count == 1.
    with get_session_factory()() as session:
        row = session.get(IpDocketRecord, first_docket_id)
        assert row is not None
        row.title = "Mutated Bulk Integrity Docket 0000"
        session.commit()

    with get_session_factory()() as session:
        stale_report = inspect_private_index_integrity(
            session,
            company_id=company_id,
            event_lag_slo_seconds=60,
        )
    assert stale_report.stale_source_count == 1
    assert "stale_or_ineligible_sources" in stale_report.blockers


def test_expanded_test_legal_cleanup_matches_ip13_ip15_ip17_and_preserves_pinned_docket(
    client,
) -> None:
    assert client is not None
    # Positive regex matches for per-run synthetic E2E leftovers.
    for title in (
        "IP13 batch 20270102-023052-c16fbb 101",
        "IP source 20270102-023052-c16fbb",
        "IP source 20270102-023052-c16fbb optional",
        "Synthetic IP15 date tracker 20270102-023422-809c9e",
        "Synthetic IP15 controls 20270102-023212-164798",
        "Synthetic IP17 renewal 20270102-023422-809c9e",
        "Synthetic IP17 hearing 20270102-023422-809c9e",
        "IP18 20270101-120000-abcdef mark",
        "PINE LABS foreign filing 20270101-120000-ab12cd",
    ):
        assert cleanup_test_legal_synthetic_data.SYNTHETIC_IP_DOCKET_TITLE_RE.match(title), title

    # Negative regex matches: never touch real human docket titles.
    for title in (
        "PINE LABS",
        "IP13 Trademark Portfolio",
        "Synthetic Rubber Brand",
        "IP source real trademark",
    ):
        assert not cleanup_test_legal_synthetic_data.SYNTHETIC_IP_DOCKET_TITLE_RE.match(
            title
        ), title

    for fname in (
        "ip13-batches-20270102-023052-c16fbb.csv",
        "ip13-native-20270102-023052-c16fbb.xlsx",
        "ip13-20270102-023052-c16fbb.csv",
        "ip17-20270102-023052-c16fbb.csv",
        "ip18-20270102-023052-c16fbb.csv",
    ):
        assert cleanup_test_legal_synthetic_data.SYNTHETIC_IP_IMPORT_FILENAME_RE.match(fname), fname
    assert not cleanup_test_legal_synthetic_data.SYNTHETIC_IP_IMPORT_FILENAME_RE.match(
        "client-trademark-portfolio.xlsx"
    )

    # DB-level check: pinned Batch4 docket UUID survives even if titled like a synthetic docket.
    pinned_id = next(iter(cleanup_test_legal_synthetic_data.PINNED_IP_DOCKET_IDS))
    with get_session_factory()() as session:
        tl = Company(
            id=str(uuid4()),
            name="Test Legal Firm",
            slug="test-legal",
            tenant_key="test-legal",
            company_type="law_firm",
            is_active=True,
        )
        u = User(
            id=str(uuid4()),
            email="ram-pin@testfirm.com",
            full_name="Ram",
            password_hash="x",
            is_active=True,
        )
        session.add_all([tl, u])
        session.flush()
        session.add(
            CompanyMembership(
                id=str(uuid4()),
                company_id=tl.id,
                user_id=u.id,
                role="owner",
                is_active=True,
            )
        )
        d_pinned = IpDocketRecord(
            id=pinned_id,
            company_id=tl.id,
            title="IP13 batch 20270102-023052-c16fbb 999",
            record_type="trademark",
            status="filed",
            primary_identifier="TM-PINNED-B4",
        )
        d_synth = IpDocketRecord(
            id=str(uuid4()),
            company_id=tl.id,
            title="IP13 batch 20270102-023052-c16fbb 101",
            record_type="trademark",
            status="filed",
            primary_identifier="20270102-023052-C16FBB-101",
        )
        session.add_all([d_pinned, d_synth])
        session.commit()

        collected = cleanup_test_legal_synthetic_data._collect_synthetic_ip_docket_ids(
            session, tl.id
        )
        assert collected == [d_synth.id]
        assert pinned_id not in collected


def test_postgres_explain_uses_covering_live_integrity_index_only_scan() -> None:
    pg_url = (
        os.environ.get("CASEOPS_POSTGRES_TEST_URL")
        or os.environ.get("CASEOPS_TEST_POSTGRES_URL")
        or ""
    ).strip()
    if not pg_url:
        pytest.skip("CASEOPS_POSTGRES_TEST_URL / CASEOPS_TEST_POSTGRES_URL not configured")

    with temporary_http_database(sa.engine.make_url(pg_url)) as temp_db:
        url = temp_db.url.render_as_string(hide_password=False)
        root = Path(__file__).resolve().parents[1]
        config = Config(str(root / "alembic.ini"))
        config.set_main_option("script_location", str(root / "alembic"))
        config.set_main_option("sqlalchemy.url", url)
        with pytest.MonkeyPatch.context() as patch:
            patch.setenv("CASEOPS_ENV", "local")
            patch.setenv("CASEOPS_DATABASE_URL", url)
            get_settings.cache_clear()
            clear_engine_cache()
            try:
                command.upgrade(config, "head")
            finally:
                clear_engine_cache()
                get_settings.cache_clear()

        engine = sa.create_engine(url, future=True)
        try:
            company_id = str(uuid4())
            gen_id = str(uuid4())
            retired_gen_id = str(uuid4())
            now = datetime.now(UTC)
            slug = f"pg-int-{uuid4().hex[:8]}"
            with engine.begin() as conn:
                conn.execute(
                    text(
                        "INSERT INTO companies (id, name, slug, tenant_key, company_type, "
                        "is_active, team_scoping_enabled, timezone, created_at) "
                        "VALUES (:id, :name, :slug, :slug, 'law_firm', true, false, "
                        "'Asia/Calcutta', :ts)"
                    ),
                    {
                        "id": company_id,
                        "name": "PG Integrity Perf Firm",
                        "slug": slug,
                        "ts": now,
                    },
                )
                conn.execute(
                    text(
                        "INSERT INTO private_index_generations (id, company_id, generation_number, "
                        "state, created_at, activated_at, retired_at) "
                        "VALUES (:id, :cid, 1, 'retired', :ts, :ts, :ts), "
                        "(:active_id, :cid, 2, 'active', :ts, :ts, NULL)"
                    ),
                    {"id": retired_gen_id, "active_id": gen_id, "cid": company_id, "ts": now},
                )
                wide_body = "x" * 1800
                rows = [
                    {
                        "id": str(uuid4()),
                        "cid": company_id,
                        "gid": gen_id,
                        "sid": str(uuid4()),
                        "sha": f"{idx:064x}",
                        "body": wide_body,
                        "tomb": False,
                        "tomb_at": None,
                        "tomb_reason": None,
                        "ts": now,
                    }
                    for idx in range(600)
                ] + [
                    {
                        "id": str(uuid4()),
                        "cid": company_id,
                        "gid": retired_gen_id,
                        "sid": str(uuid4()),
                        "sha": f"{(idx + 10000):064x}",
                        "body": "" if idx % 2 == 0 else wide_body,
                        "tomb": idx % 2 == 0,
                        "tomb_at": now if idx % 2 == 0 else None,
                        "tomb_reason": "retired_rebuild" if idx % 2 == 0 else None,
                        "ts": now,
                    }
                    for idx in range(2400)
                ]
                conn.execute(
                    text(
                        "INSERT INTO private_index_projections "
                        "(id, company_id, generation_id, source_type, source_id, source_version, "
                        "chunk_ordinal, label, content_text, content_sha256, confidentiality, "
                        "is_privileged, source_state, approval_state, access_policy_version, "
                        "access_policy_generation, tombstone_generation, is_tombstoned, "
                        "tombstoned_at, tombstone_reason, created_at, updated_at) "
                        "VALUES (:id, :cid, :gid, 'ip_docket', :sid, 'v1', 0, 'lbl', "
                        ":body, :sha, 'internal', false, 'active', "
                        "'not_required', 0, 1, 0, :tomb, :tomb_at, :tomb_reason, :ts, :ts)"
                    ),
                    rows,
                )

            with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
                conn.execute(text("VACUUM ANALYZE private_index_projections"))
                plan_lines = [
                    row[0]
                    for row in conn.execute(
                        text(
                            "EXPLAIN (ANALYZE, BUFFERS) "
                            "SELECT source_type, source_id, source_version, content_sha256 "
                            "FROM private_index_projections "
                            "WHERE company_id = :cid AND generation_id = :gid "
                            "AND NOT is_tombstoned "
                            "ORDER BY id LIMIT 1000"
                        ),
                        {"cid": company_id, "gid": gen_id},
                    ).all()
                ]
                plan = "\n".join(plan_lines)
                assert "Index Only Scan" in plan, plan
                assert "ix_private_projection_live_integrity" in plan, plan
                assert "Heap Fetches: 0" in plan, plan
        finally:
            # Ensure unused model imports remain cleanly referenced.
            assert all(
                cls is not None
                for cls in (
                    PrivateIndexGeneration,
                    PrivateIndexProjection,
                    PrivateIndexProjectionScope,
                )
            )
            engine.dispose()
