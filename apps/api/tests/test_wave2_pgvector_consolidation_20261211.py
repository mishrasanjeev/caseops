"""Wave 2 Track 2.2: pgvector consolidation everywhere (SQLite + PostgreSQL 17).

Proves:
1. Migration ``20261211_0002`` passes static preflight, preserves
   ``ORM_SCHEMA_FINGERPRINT``, relaxes ``statute_section_chunks.embedding_json``
   to nullable on SQLite and PostgreSQL, refuses downgrade before any DDL, and
   on PostgreSQL adds ``private_index_projections.embedding_vector vector(1024)``,
   strengthens ``ck_private_projection_tombstone_shape``, builds the valid partial
   HNSW index ``ix_private_index_projections_embedding_hnsw`` concurrently, and
   leaves ``ix_private_projection_retained_payload`` untouched.
2. SQLite backwards compatibility for all 4 embedded tables,
   ``RetrievalCandidate.vector_similarity``, and nullable
   ``statute_section_chunks.embedding_json``.
3. PostgreSQL 17 end-to-end proof:
   - All 4 tables write ``embedding_vector IS NOT NULL`` and
     ``embedding_json IS NULL`` for 1024-dim vectors, while retaining
     ``embedding_json`` (with ``embedding_vector IS NULL``) for synthetic
     non-1024-dim vectors.
   - ``has_private_projection_pgvector(session)`` respects historical schemas
     before ``20261211_0002`` and activates immediately after upgrading the same
     engine.
   - ``private_index_projections`` HNSW semantic search, EXPLAIN plan proof,
     rebuild embedding reuse from pgvector without re-calling the provider,
     single-UPDATE invalidation & retained-payload purge clearing
     ``embedding_vector``, and tombstone check constraint enforcement.
   - ``authorities.search_authority_catalog`` and
     ``matter_file_qa.ask_matter_file_question`` execute hybrid pgvector scoring
     with ``embedding_json IS NULL`` and zero SQL reads of ``embedding_json``.
"""

from __future__ import annotations

import hashlib
import importlib.util
import json
import math
import sys
from datetime import UTC, date, datetime
from pathlib import Path
from uuid import uuid4

import pytest
from sqlalchemy import create_engine, delete, event, inspect, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from alembic import command
from caseops_api.db.models import (
    Client,
    Company,
    CompanyMembership,
    DocumentProcessingStatus,
    Matter,
    MatterAttachment,
    MatterAttachmentChunk,
    PrivateIndexProjection,
    Statute,
    StatuteSection,
    StatuteSectionChunk,
    User,
)
from caseops_api.db.session import CaseOpsSession, clear_engine_cache
from caseops_api.governance import generated_data_class_projection as compiled_projection
from caseops_api.governance.schema_fingerprint import orm_schema_fingerprint
from caseops_api.schemas.matter_file_qa import MatterFileQARequest
from caseops_api.scripts import backfill_title_chunks
from caseops_api.services import (
    authorities,
    corpus_ingest,
    document_processing,
    embeddings,
    matter_file_qa,
    private_retrieval,
    private_retrieval_jobs,
    statute_vectors,
)
from caseops_api.services.embeddings import EmbeddingResult
from caseops_api.services.llm import LLMCompletion
from caseops_api.services.retrieval import RetrievalCandidate, rank_candidates
from caseops_api.services.session_context import SessionContext
from tests.fixtures_postgres_client import temporary_http_database
from tests.test_ip_document_taxonomy_defaults_migration_20261031 import _alembic_config

REPO_ROOT = Path(__file__).resolve().parents[3]
MIGRATION_PATH = (
    REPO_ROOT
    / "apps"
    / "api"
    / "alembic"
    / "versions"
    / "20261211_0002_wave2_pgvector_consolidation.py"
)
PARENT_REVISION = "20261210_0001"
TARGET_REVISION = "20261211_0002"


def _basis_vector(axis: int, *, dims: int = 1024, secondary_axis: int | None = None) -> list[float]:
    vec = [0.0] * dims
    vec[axis % dims] = 1.0
    if secondary_axis is not None:
        vec[secondary_axis % dims] = 0.25
        norm = math.sqrt(sum(v * v for v in vec))
        vec = [v / norm for v in vec]
    return vec


class _FixedAxisEmbedder:
    """Deterministic local embedder assigning distinct vectors by keyword."""

    def __init__(
        self,
        *,
        dims: int = 1024,
        model: str = "wave2-local-test-v1",
        shared_baseline: float = 0.0,
    ) -> None:
        self.name = "mock"
        self.model = model
        self.dimensions = dims
        self.shared_baseline = shared_baseline
        self.calls: list[tuple[str, list[str]]] = []

    def _vector_for(self, text_value: str) -> list[float]:
        lowered = text_value.lower()
        if "maritime" in lowered or "admiralty" in lowered or "vessel" in lowered:
            axis = 0
        elif "tax" in lowered or "deduct" in lowered or "withhold" in lowered:
            axis = 1
        elif "arbitration" in lowered or "award" in lowered or "tribunal" in lowered:
            axis = 2
        elif "invoice" in lowered or "default" in lowered or "payment" in lowered:
            axis = 3
        else:
            axis = 4
        if self.shared_baseline > 0.0:
            vec = [0.0] * self.dimensions
            vec[axis % self.dimensions] = 1.0
            vec[5 % self.dimensions] = self.shared_baseline
            norm = math.sqrt(sum(v * v for v in vec))
            return [v / norm for v in vec]
        return _basis_vector(axis, dims=self.dimensions)

    def embed(self, texts: list[str], *, input_type: str = "document") -> EmbeddingResult:
        self.calls.append((input_type, list(texts)))
        return EmbeddingResult(
            vectors=[self._vector_for(item) for item in texts],
            model=self.model,
            dimensions=self.dimensions,
            provider=self.name,
        )


def _seed_identity(session: Session) -> SessionContext:
    suffix = uuid4().hex[:10]
    company = Company(
        name=f"Wave2 Firm {suffix}",
        slug=f"wave2-{suffix}",
        tenant_key=f"wave2-{suffix}",
        company_type="law_firm",
        is_active=True,
    )
    user = User(
        email=f"wave2-{suffix}@example.com",
        full_name="Wave2 Counsel",
        password_hash="not-a-real-hash",
        is_active=True,
    )
    session.add_all([company, user])
    session.flush()
    membership = CompanyMembership(
        company_id=company.id,
        user_id=user.id,
        role="owner",
        is_active=True,
    )
    session.add(membership)
    session.flush()
    return SessionContext(company=company, membership=membership, user=user)


def _seed_statute_section(
    session: Session,
    *,
    statute_id: str,
    section_number: str,
    section_label: str,
    section_text: str,
    ordinal: int = 1,
) -> StatuteSection:
    if session.get(Statute, statute_id) is None:
        session.add(
            Statute(
                id=statute_id,
                short_name="Wave2 Act",
                long_name="Wave2 Consolidation Act",
            )
        )
        session.flush()
    section = StatuteSection(
        statute_id=statute_id,
        section_number=section_number,
        section_label=section_label,
        section_text=section_text,
        section_text_source="official_release_manifest",
        section_text_fetched_at=datetime.now(UTC),
        verification_status="verified_official",
        source_sha256=hashlib.sha256(section_text.encode("utf-8")).hexdigest(),
        source_publisher="India Code",
        issuing_body="Legislative Department",
        source_status="official",
        legal_status="enacted",
        exact_source_version="wave2 test edition",
        source_locator_type="section_deep_link",
        link_health_status="available",
        ordinal=ordinal,
        is_active=True,
    )
    session.add(section)
    session.flush()
    return section


# ---------------------------------------------------------------------------
# SQLite & Unit Tests
# ---------------------------------------------------------------------------


def test_migration_static_preflight_and_orm_schema_fingerprint() -> None:
    spec = importlib.util.spec_from_file_location(
        "migration_preflight", REPO_ROOT / "scripts" / "migration_preflight.py"
    )
    assert spec is not None and spec.loader is not None
    preflight = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = preflight
    spec.loader.exec_module(preflight)

    source = MIGRATION_PATH.read_text(encoding="utf-8")
    assert "DATA-GOVERNANCE-MAP: updated" in source
    assert "MIGRATION-LOCK-RISK: acknowledged" in source
    assert "MIGRATION-ROLLBACK: restore-forward" in source
    assert preflight.analyze(MIGRATION_PATH) == []
    # PrivateIndexProjection.embedding_vector stays PG-only (not an ORM column),
    # and relaxing StatuteSectionChunk.embedding_json nullability keeps the
    # ORM table/column fingerprint unchanged.
    assert orm_schema_fingerprint() == compiled_projection.ORM_SCHEMA_FINGERPRINT


def test_migration_sqlite_makes_statute_embedding_json_nullable_and_refuses_downgrade(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    engine = create_engine(
        "sqlite+pysqlite:///" + (tmp_path / "wave2-pgvector.db").as_posix()
    )
    config = _alembic_config(engine, monkeypatch)
    try:
        command.upgrade(config, PARENT_REVISION)
        before_cols = {
            col["name"]: col for col in inspect(engine).get_columns("statute_section_chunks")
        }
        assert before_cols["embedding_json"]["nullable"] is False

        command.upgrade(config, TARGET_REVISION)
        after_cols = {
            col["name"]: col for col in inspect(engine).get_columns("statute_section_chunks")
        }
        assert after_cols["embedding_json"]["nullable"] is True
        private_cols = {
            col["name"] for col in inspect(engine).get_columns("private_index_projections")
        }
        assert "embedding_vector" not in private_cols

        with pytest.raises(RuntimeError, match="restore-forward only"):
            command.downgrade(config, PARENT_REVISION)
        with engine.connect() as conn:
            assert conn.scalar(text("SELECT version_num FROM alembic_version")) == TARGET_REVISION
    finally:
        clear_engine_cache()
        engine.dispose()


def test_retrieval_candidate_vector_similarity_preferred_over_python_cosine() -> None:
    # Both candidates have identical lexical score on "arbitration award".
    high_sim = RetrievalCandidate(
        attachment_id="doc-high",
        attachment_name="Order A",
        content="The arbitration award was upheld by the division bench.",
        embedding=[0.0, 1.0],
        vector_similarity=0.95,
    )
    low_sim = RetrievalCandidate(
        attachment_id="doc-low",
        attachment_name="Order B",
        content="The arbitration award was upheld by the division bench.",
        embedding=[1.0, 0.0],
        vector_similarity=0.10,
    )
    # Python cosine would prefer doc-low if vector_similarity were ignored.
    ranked = rank_candidates(
        query="arbitration award",
        candidates=[low_sim, high_sim],
        limit=2,
        query_vector=[1.0, 0.0],
    )
    assert [item.attachment_id for item in ranked] == ["doc-high", "doc-low"]
    assert ranked[0].score > ranked[1].score

    # Negative vector_similarity clamps to 0.0 (falls back cleanly to pure lexical score).
    neg_sim = RetrievalCandidate(
        attachment_id="doc-neg",
        attachment_name="Order C",
        content="The arbitration award was upheld by the division bench.",
        vector_similarity=-0.8,
    )
    lexical_only = RetrievalCandidate(
        attachment_id="doc-lex",
        attachment_name="Order C",
        content="The arbitration award was upheld by the division bench.",
    )
    ranked_neg = rank_candidates(query="arbitration award", candidates=[neg_sim], limit=1)
    ranked_lex = rank_candidates(query="arbitration award", candidates=[lexical_only], limit=1)
    assert ranked_neg[0].score == ranked_lex[0].score

    # When vector_similarity is None, Python _cosine fallback still works.
    fallback_high = RetrievalCandidate(
        attachment_id="fb-high",
        attachment_name="Order D",
        content="The arbitration award was upheld by the division bench.",
        embedding=[1.0, 0.0],
    )
    fallback_low = RetrievalCandidate(
        attachment_id="fb-low",
        attachment_name="Order E",
        content="The arbitration award was upheld by the division bench.",
        embedding=[0.0, 1.0],
    )
    ranked_fb = rank_candidates(
        query="arbitration award",
        candidates=[fallback_low, fallback_high],
        limit=2,
        query_vector=[1.0, 0.0],
    )
    assert [item.attachment_id for item in ranked_fb] == ["fb-high", "fb-low"]


def test_sqlite_backwards_compatibility_for_all_four_tables(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    engine = create_engine(
        "sqlite+pysqlite:///" + (tmp_path / "wave2-sqlite-compat.db").as_posix()
    )
    config = _alembic_config(engine, monkeypatch)
    embedder = _FixedAxisEmbedder(dims=1024)
    try:
        command.upgrade(config, "head")

        with Session(engine) as session:
            assert private_retrieval.has_private_projection_pgvector(session) is False
            context = _seed_identity(session)
            client_row = Client(
                company_id=context.company.id,
                name="Maritime Shipping Corp",
                client_type="corporate",
                kyc_status="verified",
                is_active=True,
            )
            matter = Matter(
                company_id=context.company.id,
                matter_code="W2-SQL-01",
                title="Maritime Charterparty Dispute",
                practice_area="maritime",
                forum_level="high_court",
                status="active",
                is_active=True,
            )
            session.add_all([client_row, matter])
            session.flush()
            attachment = MatterAttachment(
                matter_id=matter.id,
                uploaded_by_membership_id=context.membership.id,
                original_filename="charterparty.txt",
                storage_key="test/charterparty.txt",
                content_type="text/plain",
                size_bytes=120,
                sha256_hex="b" * 64,
                processing_status=DocumentProcessingStatus.INDEXED,
            )
            session.add(attachment)
            session.flush()
            session.add(
                MatterAttachmentChunk(
                    attachment_id=attachment.id,
                    chunk_index=0,
                    content="The vessel owner defaulted on maritime charterparty invoice payment.",
                    token_count=9,
                )
            )
            session.commit()
            company_id = context.company.id
            matter_id = matter.id
            attachment_id = attachment.id
            client_id = client_row.id

        # 1. AuthorityDocumentChunk on SQLite keeps embedding_json.
        parsed = corpus_ingest.ParsedJudgment(
            source="indian_kanoon",
            adapter_name="wave2_test",
            court_name="Bombay High Court",
            forum_level="high_court",
            document_type="judgment",
            title="Alpha Vessel v. Beta Maritime",
            case_reference="ADML 12/2026",
            decision_date=date(2026, 5, 1),
            canonical_key=f"wave2-sqlite-{uuid4().hex}",
            source_reference="https://example.invalid/judgment-1",
            summary="Admiralty vessel arrest and maritime lien judgment.",
            document_text=(
                "The Admiralty Court considered whether a maritime lien attaches to the "
                "vessel for unpaid charterparty dues under admiralty jurisdiction. "
            ) * 30,
        )
        with Session(engine) as session:
            doc, chunks = corpus_ingest.persist_judgment(
                session, parsed=parsed, embedding_provider=embedder
            )
            session.commit()
            assert chunks
            assert all(chunk.embedding_json is not None for chunk in chunks)
            results = authorities.search_authority_catalog(
                session, query="maritime vessel arrest", limit=5
            )
            assert any(r.authority_document_id == doc.id for r in results)

        # 2. MatterAttachmentChunk on SQLite keeps embedding_json.
        monkeypatch.setattr(embeddings, "build_provider", lambda: embedder)
        with Session(engine) as session:
            att = session.get(MatterAttachment, attachment_id)
            assert att is not None
            embedded_count = document_processing.embed_matter_attachment_chunks(session, att)
            session.commit()
            assert embedded_count == 1
            chunk_row = session.scalar(
                select(MatterAttachmentChunk).where(
                    MatterAttachmentChunk.attachment_id == attachment_id
                )
            )
            assert chunk_row is not None and chunk_row.embedding_json is not None

        # 3. StatuteSectionChunk on SQLite keeps embedding_json AND safely skips NULL rows.
        statute_id = f"wave2-sql-statute-{uuid4().hex[:8]}"
        with Session(engine) as session:
            section = _seed_statute_section(
                session,
                statute_id=statute_id,
                section_number="Section 44",
                section_label="Tax deduction",
                section_text=(
                    "Every payer making a cross-border remittance shall deduct tax at source."
                ),
            )
            session.commit()
            section_id = section.id
        with Session(engine) as session:
            summary = statute_vectors.sync_statute_section_chunks(session, embedder=embedder)
            assert summary.errors == 0 and summary.embedded_chunks == 1
            stored = session.scalar(
                select(StatuteSectionChunk).where(StatuteSectionChunk.section_id == section_id)
            )
            assert stored is not None and stored.embedding_json is not None
            # Nullable embedding_json is accepted on SQLite and skipped cleanly by _nearest_chunks.
            stored.embedding_json = None
            session.commit()
            nearest = statute_vectors._nearest_chunks(
                session,
                query_vector=_basis_vector(1, dims=1024),
                model=embedder.model,
                dimensions=1024,
                statute_id=statute_id,
            )
            assert nearest == []

        # 4. PrivateIndexProjection on SQLite writes embedding_json, searches, reuses, and purges.
        with Session(engine) as session:
            rebuild1 = private_retrieval_jobs.rebuild_private_index(
                session, company_id=company_id, provider=embedder, activate=True
            )
            assert rebuild1.projection_count >= 3
            assert rebuild1.provider_text_count >= 3
            rows = list(
                session.scalars(
                    select(PrivateIndexProjection).where(
                        PrivateIndexProjection.company_id == company_id,
                        PrivateIndexProjection.generation_id == rebuild1.generation_id,
                    )
                ).all()
            )
            assert rows and all(row.embedding_json is not None for row in rows)
            rebuild2 = private_retrieval_jobs.rebuild_private_index(
                session, company_id=company_id, provider=embedder, activate=True
            )
            assert rebuild2.provider_text_count == 0
            assert rebuild2.provider_batch_count == 0
            assert matter_id and client_id
    finally:
        clear_engine_cache()
        engine.dispose()


# ---------------------------------------------------------------------------
# PostgreSQL 17 End-to-End Tests
# ---------------------------------------------------------------------------


@pytest.mark.postgres
def test_pg17_migration_schema_constraint_hnsw_and_historical_guard(
    pg_engine,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    with temporary_http_database(pg_engine.url) as engine:
        config = _alembic_config(engine, monkeypatch)
        try:
            # At 20261210_0001 (before Wave 2), embedding_vector does not exist yet.
            command.upgrade(config, PARENT_REVISION)
            with Session(engine) as session:
                assert private_retrieval.has_private_projection_pgvector(session) is False
                # Retained-payload check and integrity scan work safely before upgrade.
                context = _seed_identity(session)
                session.commit()
                company_id = context.company.id
            with Session(engine) as session:
                report = private_retrieval_jobs.inspect_private_index_integrity(
                    session, company_id=company_id
                )
                assert report.unsafe_tombstone_count == 0

            # Capture retained-payload index definition BEFORE upgrade so we prove
            # migration 20261211_0002 never alters ix_private_projection_retained_payload.
            with engine.connect() as conn:
                retained_idx_before = conn.scalar(
                    text(
                        "SELECT indexdef FROM pg_indexes "
                        "WHERE schemaname = current_schema() "
                        "AND indexname = 'ix_private_projection_retained_payload'"
                    )
                )

            # Upgrade the SAME engine to 20261211_0002.
            command.upgrade(config, TARGET_REVISION)

            # Positive detection flips immediately on the SAME engine!
            with Session(engine) as session:
                assert private_retrieval.has_private_projection_pgvector(session) is True

            with engine.connect() as conn:
                statute_nullable = conn.scalar(
                    text(
                        "SELECT is_nullable FROM information_schema.columns "
                        "WHERE table_schema = current_schema() "
                        "AND table_name = 'statute_section_chunks' "
                        "AND column_name = 'embedding_json'"
                    )
                )
                assert statute_nullable == "YES"

                vector_type = conn.scalar(
                    text(
                        "SELECT format_type(atttypid, atttypmod) FROM pg_attribute "
                        "WHERE attrelid = CAST('private_index_projections' AS regclass) "
                        "AND attname = 'embedding_vector'"
                    )
                )
                assert vector_type == "vector(1024)"

                idx_row = conn.execute(
                    text(
                        "SELECT i.indisvalid, i.indisready, pg_get_indexdef(i.indexrelid) "
                        "FROM pg_class c "
                        "JOIN pg_namespace n ON n.oid = c.relnamespace "
                        "JOIN pg_index i ON i.indexrelid = c.oid "
                        "WHERE n.nspname = current_schema() "
                        "AND c.relname = 'ix_private_index_projections_embedding_hnsw'"
                    )
                ).one()
                assert idx_row[0] is True and idx_row[1] is True
                indexdef = str(idx_row[2]).lower()
                assert "using hnsw" in indexdef
                assert "vector_cosine_ops" in indexdef
                assert "is_tombstoned" in indexdef and "embedding_vector is not null" in indexdef

                retained_idx_after = conn.scalar(
                    text(
                        "SELECT indexdef FROM pg_indexes "
                        "WHERE schemaname = current_schema() "
                        "AND indexname = 'ix_private_projection_retained_payload'"
                    )
                )
                assert retained_idx_after == retained_idx_before

                constraint_def = conn.scalar(
                    text(
                        "SELECT pg_get_constraintdef(c.oid) "
                        "FROM pg_constraint c "
                        "JOIN pg_class t ON t.oid = c.conrelid "
                        "JOIN pg_namespace n ON n.oid = t.relnamespace "
                        "WHERE n.nspname = current_schema() "
                        "AND t.relname = 'private_index_projections' "
                        "AND c.conname = 'ck_private_projection_tombstone_shape'"
                    )
                )
                assert "embedding_vector IS NULL" in str(constraint_def)

            # Downgrade from TARGET_REVISION refuses before any DDL.
            with pytest.raises(RuntimeError, match="restore-forward only"):
                command.downgrade(config, PARENT_REVISION)
            with engine.connect() as conn:
                version = conn.scalar(text("SELECT version_num FROM alembic_version"))
                assert version == TARGET_REVISION

            # Upgrade to head so live ORM models match the database before runtime checks.
            command.upgrade(config, "head")

            # Prove ck_private_projection_tombstone_shape rejects a tombstoned row with
            # a non-null embedding_vector.
            with Session(engine) as session:
                gen = private_retrieval.ensure_active_private_generation(
                    session, company_id=company_id
                )
                now = datetime.now(UTC)
                bad_id = str(uuid4())
                vec_literal = json.dumps(_basis_vector(0, dims=1024), separators=(",", ":"))
                with pytest.raises(IntegrityError):
                    session.execute(
                        text(
                            "INSERT INTO private_index_projections ("
                            "id, company_id, generation_id, source_type, source_id, "
                            "source_version, chunk_ordinal, label, content_text, content_sha256, "
                            "confidentiality, is_privileged, source_state, approval_state, "
                            "access_policy_version, access_policy_generation, "
                            "tombstone_generation, "
                            "embedding_json, embedding_vector, is_tombstoned, tombstoned_at, "
                            "tombstone_reason, created_at, updated_at"
                            ") VALUES ("
                            ":id, :company_id, :generation_id, 'client', :source_id, "
                            "'v1', 0, '', '', :sha, "
                            "'internal', false, 'active', 'not_required', "
                            "1, 1, 1, NULL, CAST(:vec AS vector), true, :now, "
                            "'test_tombstone', :now, :now)"
                        ),
                        {
                            "id": bad_id,
                            "company_id": company_id,
                            "generation_id": gen.id,
                            "source_id": str(uuid4()),
                            "sha": "a" * 64,
                            "vec": vec_literal,
                            "now": now,
                        },
                    )
                session.rollback()
        finally:
            clear_engine_cache()


@pytest.mark.postgres
def test_pg17_all_four_tables_skip_embedding_json_for_1024_and_keep_for_non_1024(
    http_pg_engine,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    embedder_1024 = _FixedAxisEmbedder(dims=1024, model="wave2-pg-1024")
    embedder_4 = _FixedAxisEmbedder(dims=4, model="wave2-pg-4")

    # 1. authority_document_chunks: persist_judgment, reembed_corpus, backfill_title_chunks
    key_1024 = f"wave2-pg-auth-1024-{uuid4().hex}"
    key_4 = f"wave2-pg-auth-4-{uuid4().hex}"
    parsed_1024 = corpus_ingest.ParsedJudgment(
        source="indian_kanoon",
        adapter_name="wave2_pg",
        court_name="Supreme Court of India",
        forum_level="supreme_court",
        document_type="judgment",
        title="Oceanic Lines v. Port Authority",
        case_reference="CA 101/2026",
        decision_date=date(2026, 6, 1),
        canonical_key=key_1024,
        source_reference="https://example.invalid/sc-1024",
        summary="Maritime vessel arrest precedent.",
        document_text="Maritime lien and vessel arrest precedent in admiralty proceedings.",
    )
    parsed_4 = corpus_ingest.ParsedJudgment(
        source="indian_kanoon",
        adapter_name="wave2_pg",
        court_name="Supreme Court of India",
        forum_level="supreme_court",
        document_type="judgment",
        title="Synthetic Test v. Small Vector",
        case_reference="CA 102/2026",
        decision_date=date(2026, 6, 2),
        canonical_key=key_4,
        source_reference="https://example.invalid/sc-4",
        summary="Small synthetic vector test.",
        document_text="Arbitration award enforcement dispute with small synthetic vector.",
    )
    with Session(http_pg_engine) as session:
        doc_1024, chunks_1024 = corpus_ingest.persist_judgment(
            session, parsed=parsed_1024, embedding_provider=embedder_1024
        )
        session.commit()
        doc_1024_id = doc_1024.id
        chunk_1024_ids = [c.id for c in chunks_1024]

    with Session(http_pg_engine) as session:
        doc_4, chunks_4 = corpus_ingest.persist_judgment(
            session, parsed=parsed_4, embedding_provider=embedder_4
        )
        session.commit()
        doc_4_id = doc_4.id
        chunk_4_ids = [c.id for c in chunks_4]

    with http_pg_engine.connect() as conn:
        row_1024 = conn.execute(
            text(
                "SELECT count(*) FILTER (WHERE embedding_vector IS NOT NULL), "
                "count(*) FILTER (WHERE embedding_json IS NULL) "
                "FROM authority_document_chunks WHERE id = ANY(:ids)"
            ),
            {"ids": chunk_1024_ids},
        ).one()
        assert tuple(row_1024) == (len(chunk_1024_ids), len(chunk_1024_ids))

        row_4 = conn.execute(
            text(
                "SELECT count(*) FILTER (WHERE embedding_vector IS NULL), "
                "count(*) FILTER (WHERE embedding_json IS NOT NULL) "
                "FROM authority_document_chunks WHERE id = ANY(:ids)"
            ),
            {"ids": chunk_4_ids},
        ).one()
        assert tuple(row_4) == (len(chunk_4_ids), len(chunk_4_ids))

    # Refresh title-header chunk via backfill_title_chunks._run on PG -> no embedding_json!
    with Session(http_pg_engine) as session:
        backfill_summary = backfill_title_chunks._run(
            session,
            embedder=embedder_1024,
            limit=10,
            batch_size=10,
            refresh=True,
            court_names=frozenset({"Supreme Court of India"}),
        )
        assert backfill_summary.errors == 0 and backfill_summary.inserted >= 1
    with http_pg_engine.connect() as conn:
        meta_row = conn.execute(
            text(
                "SELECT embedding_json IS NULL, embedding_vector IS NOT NULL "
                "FROM authority_document_chunks "
                "WHERE authority_document_id = :doc_id AND chunk_role = 'metadata'"
            ),
            {"doc_id": doc_1024_id},
        ).one()
        assert tuple(meta_row) == (True, True)

    # reembed_corpus upgrades 4-dim doc to 1024-dim -> clears embedding_json, sets embedding_vector!
    with Session(http_pg_engine) as session:
        reembed_summary = corpus_ingest.reembed_corpus(
            session, embedding_provider=embedder_1024, batch_size=32, force=False
        )
        assert reembed_summary.failed_chunks == 0 and reembed_summary.reembedded_chunks >= 1
    with http_pg_engine.connect() as conn:
        reembedded = conn.execute(
            text(
                "SELECT count(*) FILTER (WHERE embedding_vector IS NOT NULL), "
                "count(*) FILTER (WHERE embedding_json IS NULL) "
                "FROM authority_document_chunks WHERE authority_document_id = :doc_id"
            ),
            {"doc_id": doc_4_id},
        ).one()
        assert reembedded[0] == reembedded[1] and reembedded[0] >= 1

    # 2. matter_attachment_chunks: 1024-dim vs 4-dim
    with Session(http_pg_engine) as session:
        context = _seed_identity(session)
        matter = Matter(
            company_id=context.company.id,
            matter_code=f"W2-MAT-{uuid4().hex[:6]}",
            title="Wave2 Matter Embeddings",
            practice_area="commercial",
            forum_level="high_court",
            status="active",
            is_active=True,
        )
        session.add(matter)
        session.flush()
        att_1024 = MatterAttachment(
            matter_id=matter.id,
            uploaded_by_membership_id=context.membership.id,
            original_filename="inv_1024.txt",
            storage_key=f"test/{uuid4().hex}.txt",
            content_type="text/plain",
            size_bytes=80,
            sha256_hex=uuid4().hex + uuid4().hex,
            processing_status=DocumentProcessingStatus.INDEXED,
        )
        att_4 = MatterAttachment(
            matter_id=matter.id,
            uploaded_by_membership_id=context.membership.id,
            original_filename="inv_4.txt",
            storage_key=f"test/{uuid4().hex}.txt",
            content_type="text/plain",
            size_bytes=80,
            sha256_hex=uuid4().hex + uuid4().hex,
            processing_status=DocumentProcessingStatus.INDEXED,
        )
        session.add_all([att_1024, att_4])
        session.flush()
        session.add_all(
            [
                MatterAttachmentChunk(
                    attachment_id=att_1024.id,
                    chunk_index=0,
                    content="Invoice default of Rs 9 lakh due under commercial supply contract.",
                    token_count=11,
                ),
                MatterAttachmentChunk(
                    attachment_id=att_4.id,
                    chunk_index=0,
                    content="Synthetic 4-dim attachment chunk for fallback check.",
                    token_count=7,
                ),
            ]
        )
        session.commit()
        att_1024_id, att_4_id = att_1024.id, att_4.id
        company_id, matter_id = context.company.id, matter.id

    monkeypatch.setattr(embeddings, "build_provider", lambda: embedder_1024)
    with Session(http_pg_engine) as session:
        document_processing.embed_matter_attachment_chunks(
            session, session.get(MatterAttachment, att_1024_id)
        )
        session.commit()

    monkeypatch.setattr(embeddings, "build_provider", lambda: embedder_4)
    with Session(http_pg_engine) as session:
        document_processing.embed_matter_attachment_chunks(
            session, session.get(MatterAttachment, att_4_id)
        )
        session.commit()

    with http_pg_engine.connect() as conn:
        assert tuple(
            conn.execute(
                text(
                    "SELECT embedding_json IS NULL, embedding_vector IS NOT NULL "
                    "FROM matter_attachment_chunks WHERE attachment_id = :id"
                ),
                {"id": att_1024_id},
            ).one()
        ) == (True, True)
        assert tuple(
            conn.execute(
                text(
                    "SELECT embedding_json IS NOT NULL, embedding_vector IS NULL "
                    "FROM matter_attachment_chunks WHERE attachment_id = :id"
                ),
                {"id": att_4_id},
            ).one()
        ) == (True, True)

    # 3. statute_section_chunks: 1024-dim vs 4-dim
    statute_1024 = f"w2-st-1024-{uuid4().hex[:8]}"
    statute_4 = f"w2-st-4-{uuid4().hex[:8]}"
    with Session(http_pg_engine) as session:
        _seed_statute_section(
            session,
            statute_id=statute_1024,
            section_number="Section 195A",
            section_label="Tax deduction on non-resident sums",
            section_text=(
                "Any person paying interest or royalties to a non-resident shall deduct tax."
            ),
        )
        session.commit()
    with Session(http_pg_engine) as session:
        s1024 = statute_vectors.sync_statute_section_chunks(session, embedder=embedder_1024)
        assert s1024.errors == 0 and s1024.embedded_chunks >= 1
    with http_pg_engine.connect() as conn:
        assert tuple(
            conn.execute(
                text(
                    "SELECT embedding_json IS NULL, embedding_vector IS NOT NULL "
                    "FROM statute_section_chunks WHERE statute_id = :sid"
                ),
                {"sid": statute_1024},
            ).one()
        ) == (True, True)
    with Session(http_pg_engine) as session:
        _seed_statute_section(
            session,
            statute_id=statute_4,
            section_number="Section 195B",
            section_label="Small dim synthetic check",
            section_text="Synthetic statute section embedded with 4-dim vector.",
        )
        session.commit()
    with Session(http_pg_engine) as session:
        # Clean up statute_1024 chunks or let sync re-embed with 4-dim only for new statute:
        session.execute(delete(StatuteSection).where(StatuteSection.statute_id == statute_1024))
        session.commit()
    with Session(http_pg_engine) as session:
        s4 = statute_vectors.sync_statute_section_chunks(session, embedder=embedder_4)
        assert s4.errors == 0 and s4.embedded_chunks >= 1
    with http_pg_engine.connect() as conn:
        assert tuple(
            conn.execute(
                text(
                    "SELECT embedding_json IS NOT NULL, embedding_vector IS NULL "
                    "FROM statute_section_chunks WHERE statute_id = :sid"
                ),
                {"sid": statute_4},
            ).one()
        ) == (True, True)

    # 4. private_index_projections: upsert & batch with 1024-dim vs 3-dim
    with Session(http_pg_engine) as session:
        gen = private_retrieval.ensure_active_private_generation(session, company_id=company_id)
        scope = (
            private_retrieval.ProjectionScopeInput(
                scope_type="matter", scope_id=matter_id, access_policy_version=1
            ),
        )
        p1024 = private_retrieval.upsert_private_projection(
            session,
            company_id=company_id,
            generation_id=gen.id,
            payload=private_retrieval.PrivateProjectionInput(
                source_type="matter",
                source_id=matter_id,
                source_version="v1024",
                chunk_ordinal=0,
                label="Matter 1024",
                content="Maritime vessel lien recovery memo.",
                scopes=scope,
                embedding_model="wave2-pg-1024",
                embedding_version="mock:1024",
                embedding=tuple(_basis_vector(0, dims=1024)),
            ),
            expected_access_policy_generation=gen.access_policy_generation,
            expected_tombstone_generation=gen.tombstone_generation,
        )
        p3 = private_retrieval.upsert_private_projection(
            session,
            company_id=company_id,
            generation_id=gen.id,
            payload=private_retrieval.PrivateProjectionInput(
                source_type="matter",
                source_id=matter_id,
                source_version="v3",
                chunk_ordinal=1,
                label="Matter 3-dim",
                content="Synthetic 3-dim private projection.",
                scopes=scope,
                embedding_model="wave2-pg-3",
                embedding_version="mock:3",
                embedding=(1.0, 0.0, 0.0),
            ),
            expected_access_policy_generation=gen.access_policy_generation,
            expected_tombstone_generation=gen.tombstone_generation,
        )
        session.commit()
        p1024_id, p3_id = p1024.id, p3.id

    with http_pg_engine.connect() as conn:
        assert tuple(
            conn.execute(
                text(
                    "SELECT embedding_json IS NULL, embedding_vector IS NOT NULL "
                    "FROM private_index_projections WHERE id = :id"
                ),
                {"id": p1024_id},
            ).one()
        ) == (True, True)
        assert tuple(
            conn.execute(
                text(
                    "SELECT embedding_json IS NOT NULL, embedding_vector IS NULL "
                    "FROM private_index_projections WHERE id = :id"
                ),
                {"id": p3_id},
            ).one()
        ) == (True, True)


@pytest.mark.postgres
def test_pg17_private_projection_hnsw_search_reuse_and_single_update_invalidation(
    http_pg_engine,
) -> None:
    embedder = _FixedAxisEmbedder(dims=1024, model="wave2-private-1024")
    with Session(http_pg_engine) as session:
        context = _seed_identity(session)
        company_id = context.company.id
        actor_membership_id = context.membership.id
        matter_maritime = Matter(
            company_id=company_id,
            matter_code=f"MAR-{uuid4().hex[:6]}",
            title="Vessel Arrest Maritime Lien",
            practice_area="admiralty",
            forum_level="high_court",
            status="active",
            is_active=True,
        )
        matter_arbitration = Matter(
            company_id=company_id,
            matter_code=f"ARB-{uuid4().hex[:6]}",
            title="Arbitration Award Challenge",
            practice_area="arbitration",
            forum_level="high_court",
            status="active",
            is_active=True,
        )
        session.add_all([matter_maritime, matter_arbitration])
        session.commit()
        maritime_id, arbitration_id = matter_maritime.id, matter_arbitration.id

    # Build active generation #1 via rebuild_private_index with 1024-dim embedder.
    with Session(http_pg_engine) as session:
        build1 = private_retrieval_jobs.rebuild_private_index(
            session, company_id=company_id, provider=embedder, activate=True
        )
        assert build1.projection_count == 2
        assert build1.provider_text_count == 2
        assert build1.provider_batch_count == 1
        gen1_id = build1.generation_id

    # Confirm 1024-dim rows have embedding_json IS NULL and embedding_vector IS NOT NULL.
    with http_pg_engine.connect() as conn:
        counts = conn.execute(
            text(
                "SELECT count(*) FILTER (WHERE embedding_json IS NULL), "
                "count(*) FILTER (WHERE embedding_vector IS NOT NULL) "
                "FROM private_index_projections "
                "WHERE company_id = :cid AND generation_id = :gid"
            ),
            {"cid": company_id, "gid": gen1_id},
        ).one()
        assert tuple(counts) == (2, 2)

    # Pure semantic query (NO lexical overlap!) ranks maritime matter #1 using pgvector!
    maritime_query_vec = _basis_vector(0, dims=1024)
    with CaseOpsSession(http_pg_engine) as session:
        # Ensure CaseOpsSession read-only provenance remains clean across pgvector search!
        refreshed_ctx = SessionContext(
            company=session.get(Company, company_id),
            membership=session.get(CompanyMembership, actor_membership_id),
            user=session.get(CompanyMembership, actor_membership_id).user,
        )
        results = private_retrieval.retrieve_private_content(
            session,
            context=refreshed_ctx,
            query="seagoing ship detention security",
            query_embedding=maritime_query_vec,
            limit=5,
        )
        assert len(results) == 2
        assert results[0].source_id == maritime_id
        assert results[0].score > results[1].score
        # Must still be proven read-only so callers can release tx before LLM I/O!
        session.require_read_only_transaction()

    # Verify PostgreSQL planner can use ix_private_index_projections_embedding_hnsw.
    vec_literal = json.dumps(maritime_query_vec, separators=(",", ":"))
    with http_pg_engine.connect() as conn:
        conn.execute(text("SET enable_seqscan = off"))
        conn.execute(text("SET enable_bitmapscan = off"))
        plan = "\n".join(
            row[0]
            for row in conn.execute(
                text(
                    "EXPLAIN SELECT id FROM private_index_projections "
                    "WHERE is_tombstoned = false AND embedding_vector IS NOT NULL "
                    "ORDER BY embedding_vector <=> CAST(:q AS vector) LIMIT 20"
                ),
                {"q": vec_literal},
            ).all()
        )
        conn.rollback()
    assert "ix_private_index_projections_embedding_hnsw" in plan, plan

    # Rebuild #2 reuses pgvector embeddings (COALESCE(embedding_vector::text, embedding_json))
    # with ZERO provider calls, and purges retired gen1's embedding_vector to NULL!
    with Session(http_pg_engine) as session:
        build2 = private_retrieval_jobs.rebuild_private_index(
            session, company_id=company_id, provider=embedder, activate=True
        )
        assert build2.projection_count == 2
        assert build2.provider_text_count == 0
        assert build2.provider_batch_count == 0
        gen2_id = build2.generation_id

    with http_pg_engine.connect() as conn:
        retired_vectors = conn.scalar(
            text(
                "SELECT count(*) FROM private_index_projections "
                "WHERE company_id = :cid AND generation_id = :gid "
                "AND embedding_vector IS NOT NULL"
            ),
            {"cid": company_id, "gid": gen1_id},
        )
        active_vectors = conn.scalar(
            text(
                "SELECT count(*) FROM private_index_projections "
                "WHERE company_id = :cid AND generation_id = :gid "
                "AND embedding_vector IS NOT NULL AND embedding_json IS NULL"
            ),
            {"cid": company_id, "gid": gen2_id},
        )
        assert retired_vectors == 0
        assert active_vectors == 2

    # Invalidation clears embedding_vector in ONE single UPDATE statement!
    statements: list[str] = []

    def _capture(_conn, _cursor, sql, _params, _ctx, _many):
        statements.append(sql)

    event.listen(http_pg_engine, "before_cursor_execute", _capture)
    try:
        with Session(http_pg_engine) as session:
            evt = private_retrieval.propagate_private_projection_change(
                session,
                company_id=company_id,
                actor_membership_id=actor_membership_id,
                idempotency_key=f"wave2-revoke-{uuid4().hex}",
                event_type="revoked",
                target_type="matter",
                target_id=maritime_id,
                target_version="v1",
                reason_code="wave2_revoked",
            )
            session.commit()
            assert evt.affected_projection_count == 1
    finally:
        event.remove(http_pg_engine, "before_cursor_execute", _capture)

    projection_updates = [
        sql for sql in statements if sql.startswith("UPDATE private_index_projections")
    ]
    assert len(projection_updates) == 1
    assert "embedding_vector" in projection_updates[0]

    with http_pg_engine.connect() as conn:
        tomb_row = conn.execute(
            text(
                "SELECT is_tombstoned, embedding_json IS NULL, embedding_vector IS NULL "
                "FROM private_index_projections "
                "WHERE company_id = :cid AND generation_id = :gid AND source_id = :sid"
            ),
            {"cid": company_id, "gid": gen2_id, "sid": maritime_id},
        ).one()
        assert tuple(tomb_row) == (True, True, True)

    with Session(http_pg_engine) as session:
        report = private_retrieval_jobs.inspect_private_index_integrity(
            session, company_id=company_id
        )
        assert report.unsafe_tombstone_count == 0
        assert arbitration_id


@pytest.mark.postgres
def test_pg17_authorities_and_matter_file_qa_score_via_pgvector_without_reading_embedding_json(
    http_pg_engine,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    embedder = _FixedAxisEmbedder(dims=1024, model="wave2-hybrid-1024", shared_baseline=0.3)
    monkeypatch.setattr(embeddings, "build_provider", lambda: embedder)
    monkeypatch.setattr(authorities, "build_provider", lambda: embedder)

    # --- Part A: Authorities hybrid scoring with embedding_json IS NULL ---
    # Two realistic-length judgments with IDENTICAL lexical overlap on
    # "commercial dispute" (neither mentions "vessel"), so ONLY pgvector
    # similarity (1.0 vs 0.0) promotes doc_maritime strictly above doc_other
    # even though embedding_json IS NULL on PostgreSQL!
    boilerplate = (
        "The petitioner placed reliance upon the record of proceedings, affidavits, "
        "and documentary exhibits filed before the registry of the court. "
    ) * 28
    doc_maritime_key = f"w2-auth-mar-{uuid4().hex}"
    doc_other_key = f"w2-auth-oth-{uuid4().hex}"
    with Session(http_pg_engine) as session:
        doc_maritime, _ = corpus_ingest.persist_judgment(
            session,
            parsed=corpus_ingest.ParsedJudgment(
                source="indian_kanoon",
                adapter_name="wave2_hybrid",
                court_name="Bombay High Court",
                forum_level="high_court",
                document_type="judgment",
                title="Commercial Dispute Order One",
                case_reference="COM 1/2026",
                decision_date=date(2026, 7, 1),
                canonical_key=doc_maritime_key,
                source_reference="https://example.invalid/com-1",
                summary="Commercial dispute regarding admiralty security deposit.",
                document_text=(
                    "This commercial dispute order examines admiralty security deposit "
                    "and enforceable contractual remedies. "
                    + boilerplate
                ),
            ),
            embedding_provider=embedder,
        )
        session.commit()
        doc_maritime_id = doc_maritime.id

    with Session(http_pg_engine) as session:
        doc_other, _ = corpus_ingest.persist_judgment(
            session,
            parsed=corpus_ingest.ParsedJudgment(
                source="indian_kanoon",
                adapter_name="wave2_hybrid",
                court_name="Bombay High Court",
                forum_level="high_court",
                document_type="judgment",
                title="Commercial Dispute Order Two",
                case_reference="COM 2/2026",
                decision_date=date(2026, 7, 1),
                canonical_key=doc_other_key,
                source_reference="https://example.invalid/com-2",
                summary="Commercial dispute regarding arbitration award challenge.",
                document_text=(
                    "This commercial dispute order examines arbitration award challenge "
                    "and enforceable contractual remedies. "
                    + boilerplate
                ),
            ),
            embedding_provider=embedder,
        )
        session.commit()
        doc_other_id = doc_other.id

    auth_sql: list[str] = []

    def _capture_auth(_conn, _cursor, sql, _params, _ctx, _many):
        auth_sql.append(sql)

    event.listen(http_pg_engine, "before_cursor_execute", _capture_auth)
    try:
        with CaseOpsSession(http_pg_engine) as session:
            results = authorities.search_authority_catalog(
                session,
                query="commercial dispute vessel",
                limit=5,
                court_name="Bombay High Court",
            )
    finally:
        event.remove(http_pg_engine, "before_cursor_execute", _capture_auth)

    result_ids = [r.authority_document_id for r in results]
    assert doc_maritime_id in result_ids
    assert doc_other_id in result_ids
    assert result_ids[0] == doc_maritime_id
    assert results[0].score > next(
        r.score for r in results if r.authority_document_id == doc_other_id
    )
    # Zero SQL statements should read authority_document_chunks.embedding_json on PG!
    assert not any(
        "authority_document_chunks.embedding_json" in sql for sql in auth_sql
    ), [sql for sql in auth_sql if "embedding_json" in sql]

    # --- Part B: Matter File Q&A scoring via pgvector with embedding_json IS NULL ---
    with Session(http_pg_engine) as session:
        context = _seed_identity(session)
        matter = Matter(
            company_id=context.company.id,
            matter_code=f"MFQ-W2-{uuid4().hex[:6]}",
            title="Wave2 PG Matter File QA",
            practice_area="commercial",
            forum_level="high_court",
            status="active",
            is_active=True,
        )
        session.add(matter)
        session.flush()
        att = MatterAttachment(
            matter_id=matter.id,
            uploaded_by_membership_id=context.membership.id,
            original_filename="pleading_bundle.txt",
            storage_key=f"test/{uuid4().hex}.txt",
            content_type="text/plain",
            size_bytes=200,
            sha256_hex=uuid4().hex + uuid4().hex,
            processing_status=DocumentProcessingStatus.INDEXED,
            document_type="complaint_petition",
        )
        session.add(att)
        session.flush()
        c_match = MatterAttachmentChunk(
            attachment_id=att.id,
            chunk_index=0,
            content="Commercial claim note: invoice default of Rs 12 lakh remains unpaid.",
            token_count=11,
        )
        c_other = MatterAttachmentChunk(
            attachment_id=att.id,
            chunk_index=1,
            content="Commercial claim note: arbitration tribunal hearing adjourned once.",
            token_count=9,
        )
        session.add_all([c_match, c_other])
        session.commit()
        company_id = context.company.id
        membership_id = context.membership.id
        matter_id = matter.id
        att_id = att.id
        c_match_id = c_match.id

    with Session(http_pg_engine) as session:
        embedded_n = document_processing.embed_matter_attachment_chunks(
            session, session.get(MatterAttachment, att_id)
        )
        session.commit()
        assert embedded_n == 2

    class _StubLLMProvider:
        name = "stub-llm"
        model = "stub-llm-v1"

        def generate(self, messages, **_kwargs):
            return LLMCompletion(
                text=json.dumps(
                    {
                        "status": "answered",
                        "answer": "The invoice default of Rs 12 lakh remains unpaid.",
                        "local_language_analysis": None,
                        "confidence": "high",
                        "source_ids": ["src_1"],
                        "structured_items": [],
                        "limitations": ["Only uploaded matter document chunks were used."],
                    }
                ),
                model=self.model,
                provider=self.name,
                prompt_tokens=50,
                completion_tokens=20,
                latency_ms=5,
            )

    monkeypatch.setattr(matter_file_qa, "build_provider", lambda **_kw: _StubLLMProvider())

    qa_sql: list[str] = []

    def _capture_qa(_conn, _cursor, sql, _params, _ctx, _many):
        qa_sql.append(sql)

    event.listen(http_pg_engine, "before_cursor_execute", _capture_qa)
    try:
        with CaseOpsSession(http_pg_engine) as session:
            membership = session.get(CompanyMembership, membership_id)
            qa_ctx = SessionContext(
                company=session.get(Company, company_id),
                membership=membership,
                user=membership.user,
            )
            response = matter_file_qa.ask_matter_file_question(
                session,
                context=qa_ctx,
                matter_id=matter_id,
                payload=MatterFileQARequest(
                    question="What commercial claim invoice default occurred?",
                    limit=3,
                ),
            )
    finally:
        event.remove(http_pg_engine, "before_cursor_execute", _capture_qa)

    assert response.status == "answered"
    assert response.sources and response.sources[0].chunk_id == c_match_id
    # Zero SQL queries should select matter_attachment_chunks.embedding_json on PG!
    assert not any(
        "matter_attachment_chunks.embedding_json" in sql for sql in qa_sql
    ), [sql for sql in qa_sql if "embedding_json" in sql]
    # Confirm pgvector similarity query actually ran scoped to attachment_id!
    assert any(
        "matter_attachment_chunks.embedding_vector <=>" in sql for sql in qa_sql
    ), qa_sql

    # Also verify no-provider graceful degradation on PG17: embedding provider error
    # degrades cleanly to lexical scoring without breaking Matter File Q&A.
    def _raise_provider_error():
        raise embeddings.EmbeddingProviderError("embeddings offline")

    monkeypatch.setattr(embeddings, "build_provider", _raise_provider_error)
    with CaseOpsSession(http_pg_engine) as session:
        membership = session.get(CompanyMembership, membership_id)
        qa_ctx = SessionContext(
            company=session.get(Company, company_id),
            membership=membership,
            user=membership.user,
        )
        degraded = matter_file_qa.ask_matter_file_question(
            session,
            context=qa_ctx,
            matter_id=matter_id,
            payload=MatterFileQARequest(
                question="What commercial claim invoice default occurred?",
                limit=3,
            ),
        )
    assert degraded.status == "answered"
    assert degraded.sources and degraded.sources[0].chunk_id == c_match_id


def test_matter_file_qa_embedding_rejects_unsafe_transactions_before_provider_io(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Codex P1 guard: never invoke the embedding provider with dirty/locked/unproven tx."""
    db_file = tmp_path / "wave2_qa_tx_guard.sqlite3"
    engine = create_engine("sqlite+pysqlite:///" + db_file.as_posix())
    config = _alembic_config(engine, monkeypatch)
    command.upgrade(config, TARGET_REVISION)
    provider_calls: list[str] = []

    def _forbidden_build_provider():
        provider_calls.append("called")
        return _FixedAxisEmbedder(dims=1024, model="must-not-run")

    monkeypatch.setattr(embeddings, "build_provider", _forbidden_build_provider)
    try:
        # 1. Ordinary SQLAlchemy Session with an active caller transaction must fail closed.
        with Session(engine) as plain_session:
            plain_session.execute(text("SELECT 1")).scalar_one()
            assert plain_session.in_transaction()
            with pytest.raises(RuntimeError):
                matter_file_qa._embed_matter_qa_query(plain_session, "What is the claim amount?")

        # 2. CaseOpsSession with a flushed write must fail closed before provider construction.
        with CaseOpsSession(engine) as write_session:
            _seed_identity(write_session)
            with pytest.raises(RuntimeError):
                matter_file_qa._embed_matter_qa_query(write_session, "What is the claim amount?")
            write_session.rollback()
        assert not provider_calls

        # 3. Clean read-only CaseOpsSession releases its read transaction BEFORE calling provider.
        observed_in_tx: list[bool] = []

        class _CheckingEmbedder(_FixedAxisEmbedder):
            def embed(self, texts, *, input_type="document"):
                observed_in_tx.append(read_session.in_transaction())
                return super().embed(texts, input_type=input_type)

        monkeypatch.setattr(
            embeddings, "build_provider", lambda: _CheckingEmbedder(dims=1024, model="ok")
        )
        with CaseOpsSession(engine) as read_session:
            read_session.execute(select(Company.id).limit(1)).all()
            assert read_session.in_transaction()
            vector = matter_file_qa._embed_matter_qa_query(
                read_session, "What is the claim amount?"
            )
            assert vector is not None and len(vector) == 1024
        assert observed_in_tx == [False]
    finally:
        engine.dispose()
