"""Bounded workers and release checks for the tenant-private index.

Every invocation owns exactly one tenant.  Source enumeration, provider
batches, projection writes, verification and activation never combine tenant
payloads.  Public authorities are intentionally absent from this module.
"""

from __future__ import annotations

import hashlib
import json
import logging
import time
from collections import defaultdict
from collections.abc import Iterator, Sequence
from concurrent.futures import ThreadPoolExecutor
from concurrent.futures import TimeoutError as FuturesTimeoutError
from contextlib import contextmanager
from dataclasses import dataclass, replace
from datetime import UTC, datetime, timedelta

from sqlalchemy import (
    Text,
    and_,
    bindparam,
    cast,
    delete,
    exists,
    false,
    func,
    literal_column,
    or_,
    select,
    text,
    update,
)
from sqlalchemy.orm import Session, load_only

from caseops_api.db.models import (
    Client,
    IpDocketRecord,
    IpDocument,
    IpDocumentLink,
    IpDocumentVersion,
    Matter,
    MatterAttachment,
    MatterAttachmentChunk,
    PrivateIndexGeneration,
    PrivateIndexProjection,
    PrivateIndexProjectionScope,
    PrivateProjectionEvent,
)
from caseops_api.services.embeddings import EmbeddingProvider
from caseops_api.services.ip_domain_policy import (
    IP_DOCUMENT_CHILD_TARGET_MODELS,
    general_ip_disclosure_filter,
    general_ip_document_disclosure_filter,
)
from caseops_api.services.private_retrieval import (
    PrivateProjectionInput,
    PrivateRetrievalConcurrencyError,
    PrivateRetrievalInvariantError,
    ProjectionScopeInput,
    _lock_private_company,
    activate_private_generation,
    apply_private_projection_event,
    create_shadow_private_generation,
    ensure_active_private_generation,
    has_private_projection_pgvector,
    insert_private_projection_batch,
    mark_private_generation_ready,
    normalize_private_projection_text,
    private_client_projection_text,
    private_ip_docket_projection_text,
    private_matter_projection_text,
    private_projection_pgvector_column,
    private_projection_pgvector_update,
    private_source_projection_text,
    private_source_version,
    upsert_private_projection,
)

logger = logging.getLogger(__name__)

# Production had 9,820 eligible rows for one tenant on 2026-09-01 and more than
# 20,000 on 2026-12-02, when the old 20,000 bound stopped the post-release
# repair. Keep the rebuild bounded, but size the bound from observed tenant
# volume with enough headroom that the automatic repair path can actually
# finish inside the maintenance job's 4 GiB and 900 s.
MAX_PRIVATE_REBUILD_PROJECTIONS = 50_000
MAX_PRIVATE_SOURCE_SCAN_BATCH = 500
MAX_PRIVATE_REUSE_SCAN_BATCH = 1_000
MAX_PRIVATE_PROVIDER_BATCH = 32
MAX_PRIVATE_WRITE_BATCH = 50
MAX_PRIVATE_EMBED_TEXT_CHARS = 4_000
MAX_PENDING_EVENTS_PER_RUN = 100
MAX_PRIVATE_MAINTENANCE_COMPANIES = 50
MAX_PRIVATE_EVENT_ATTEMPTS = 3
DEFAULT_PRIVATE_EVENT_RETRY_BACKOFF_SECONDS = 30
DEFAULT_PRIVATE_EVENT_LAG_SLO_SECONDS = 300
DEFAULT_PRIVATE_PROVIDER_DEADLINE_SECONDS = 30.0
LOW_OCR_QUALITY_THRESHOLD = 0.65
PRIVATE_REBUILD_LIMIT_DETAIL = (
    "Private rebuild exceeded its bounded projection limit; leave the "
    "last verified generation active and resume through a larger offline plan."
)
PRIVATE_REBUILD_SERIALIZATION_TIMEOUT_SECONDS = 45.0
PRIVATE_REBUILD_SERIALIZATION_POLL_SECONDS = 0.25
PRIVATE_REBUILD_SERIALIZATION_TIMEOUT_DETAIL = (
    "Another private projection rebuild did not release its tenant lease within the bounded wait."
)
PRIVATE_REBUILD_STALE_SHADOW_SECONDS = 15 * 60
PRIVATE_REBUILD_STALE_SHADOW_FAILURE_CODE = "stale_rebuild_recovered"
PRIVATE_REBUILD_PENDING_EVENTS_DETAIL = (
    "Private rebuild requires every projection event to reach a terminal applied state."
)
# B4-ADJ-40: retired generations and tombstones keep identity and hash metadata
# for saved outputs, never a label, text or vector. One call blanks at most
# 50,000 rows in separately committed 500-row batches; a larger pre-fix backlog
# drains over several maintenance runs while the integrity scan reports it.
MAX_PRIVATE_RETAINED_PURGE_BATCH = 500
MAX_PRIVATE_RETAINED_PURGE_BATCHES = 100
PRIVATE_RETAINED_PAYLOAD_STATES = ("retired", "failed")
RETAINED_PRIVATE_PAYLOAD_BLOCKER = "retained_private_payload"
# The integrity scan reports "at least this many" rows. Until the pre-fix
# backlog drains, every row of every retired generation still holds a payload
# (about 150 generations per tenant), so an exact count would heap-read all of
# them inside the integrity request.
MAX_RETAINED_PAYLOAD_REPORT = 100


@contextmanager
def _serialize_private_rebuild(
    session: Session,
    *,
    company_id: str,
    wait_seconds: float = PRIVATE_REBUILD_SERIALIZATION_TIMEOUT_SECONDS,
) -> Iterator[None]:
    """Hold one PostgreSQL session-level rebuild lease across worker commits."""

    bind = session.get_bind()
    if bind.dialect.name != "postgresql":
        yield
        return

    engine = getattr(bind, "engine", bind)
    resource = f"caseops:private-projection-rebuild:{company_id}"
    lock_sql = text("SELECT pg_try_advisory_lock(hashtextextended(:resource, 0))")
    unlock_sql = text("SELECT pg_advisory_unlock(hashtextextended(:resource, 0))")
    deadline = time.monotonic() + max(0.01, wait_seconds)
    with engine.connect() as lock_connection:
        while True:
            acquired = bool(lock_connection.scalar(lock_sql, {"resource": resource}))
            lock_connection.commit()
            if acquired:
                break
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise PrivateRetrievalConcurrencyError(PRIVATE_REBUILD_SERIALIZATION_TIMEOUT_DETAIL)
            time.sleep(min(PRIVATE_REBUILD_SERIALIZATION_POLL_SECONDS, remaining))

        def release() -> bool:
            try:
                released = bool(lock_connection.scalar(unlock_sql, {"resource": resource}))
                lock_connection.commit()
                if released:
                    return True
            except Exception:
                # An unlock failure is not fatal: invalidating the dedicated
                # connection below ends its session and drops the advisory lock.
                pass
            lock_connection.invalidate()
            return False

        try:
            yield
        except BaseException:
            release()
            raise
        if not release():
            raise PrivateRetrievalInvariantError(
                "The private projection rebuild lease could not be released safely."
            )


@dataclass(frozen=True, slots=True)
class PrivateRebuildSummary:
    company_id: str
    previous_generation_id: str
    generation_id: str
    projection_count: int
    provider_batch_count: int
    provider_text_count: int
    activated: bool
    recovered_stale_shadow_count: int = 0
    retained_payload_purged_count: int = 0
    retained_payload_drained: bool = True


@dataclass(frozen=True, slots=True)
class PrivateRetainedPayloadPurge:
    company_id: str
    purged_count: int
    batch_count: int
    drained: bool


def _holds_private_payload():
    """A label, text or vector: ix_private_projection_retained_payload's predicate.

    Literal empty strings, not bound parameters: PostgreSQL proves a partial
    index predicate only against constants, so a generic plan with a parameter
    would read every retained row of the tenant instead.
    """

    return or_(
        PrivateIndexProjection.content_text != literal_column("''"),
        PrivateIndexProjection.embedding_json.is_not(None),
        PrivateIndexProjection.label != literal_column("''"),
    )


def _retained_payload_conditions(company_id: str):
    """The two disjoint row sets that must hold no payload, each one index seek.

    A tombstone in any generation, and any row of a retired or failed
    generation. Retrieval opens only the active generation, embedding reuse
    reads the generation active when a rebuild starts, and saved-output proofs
    compare only the identity and hash columns kept here.
    """

    retained_generations = select(PrivateIndexGeneration.id).where(
        PrivateIndexGeneration.company_id == company_id,
        PrivateIndexGeneration.state.in_(PRIVATE_RETAINED_PAYLOAD_STATES),
    )
    tenant = (PrivateIndexProjection.company_id == company_id, _holds_private_payload())
    return (
        # "IS true", not "= true": PostgreSQL still seeks the is_tombstoned key
        # column with it, but never proves ix_private_projection_tombstoned's
        # predicate from it. With "= true" the planner chose that index and
        # heap-read every tombstone the tenant retains (2,082 blocks for 6,000
        # tombstones in the B4-ADJ-40 plan test) to find the few with a label.
        and_(*tenant, PrivateIndexProjection.is_tombstoned.is_(True)),
        and_(
            *tenant,
            PrivateIndexProjection.is_tombstoned == false(),
            PrivateIndexProjection.generation_id.in_(retained_generations),
        ),
    )


def _retained_payload_reads(company_id: str):
    """Each condition with the order its bounded read must follow.

    The tombstone read is ordered by the index key. With fresh statistics the
    planner treats the payload columns as independent of ``is_tombstoned`` and
    expects most tombstones to hold a payload (5,966 estimated, 80 actual in
    the B4-ADJ-40 plan test), so under a LIMIT it chose a sequential scan that
    read the whole table (4,151 blocks). The key order makes a sequential scan
    also sort every row, so the index scan wins. The retired read already seeks
    each retired generation and stops at its limit.
    """

    tombstones, retired = _retained_payload_conditions(company_id)
    return (
        (
            tombstones,
            (
                PrivateIndexProjection.company_id,
                PrivateIndexProjection.is_tombstoned,
                PrivateIndexProjection.generation_id,
            ),
        ),
        (retired, ()),
    )


def count_retained_private_payload(
    session: Session,
    *,
    company_id: str,
    limit: int = MAX_RETAINED_PAYLOAD_REPORT,
) -> int:
    """Rows of one tenant that hold a payload no read path may use, capped at ``limit``.

    Each condition reads at most the rows still needed to reach the cap, so
    the work is bounded however large the backlog is. A result equal to
    ``limit`` means "at least ``limit``"; zero is exact.
    """

    bounded = max(1, int(limit))
    found = 0
    for condition, order in _retained_payload_reads(company_id):
        if found >= bounded:
            break
        capped = (
            select(PrivateIndexProjection.id)
            .where(condition)
            .order_by(*order)
            .limit(bounded - found)
            .subquery()
        )
        found += int(session.scalar(select(func.count()).select_from(capped)) or 0)
    return found


def purge_retained_private_payloads(
    session: Session,
    *,
    company_id: str,
    batch_size: int = MAX_PRIVATE_RETAINED_PURGE_BATCH,
    max_batches: int = MAX_PRIVATE_RETAINED_PURGE_BATCHES,
) -> PrivateRetainedPayloadPurge:
    """Blank the label, text and vector of one tenant's unreadable rows.

    Each rebuild retires the previous generation and keeps its rows, and an
    event tombstones only the generation active when it applies. Before
    B4-ADJ-40 every retired generation therefore kept the full text and vector
    of every source it had projected, deleted sources included, and every
    tombstone kept its source's name. The identity, version and hash columns
    stay: saved-output proofs read only those, and the event ledger still
    fences them.

    Rows are claimed with ``SKIP LOCKED`` so this never waits on a concurrent
    tenant disposition or event; a skipped row stays visible to the integrity
    scan and the next run. Every batch commits on its own.
    """

    if session.new or session.dirty or session.deleted:
        raise PrivateRetrievalInvariantError(
            "Private payload purge requires a clean worker session; it commits each batch."
        )
    bounded_batch = max(1, min(int(batch_size), MAX_PRIVATE_RETAINED_PURGE_BATCH))
    bounded_batches = max(1, min(int(max_batches), MAX_PRIVATE_RETAINED_PURGE_BATCHES))
    table = PrivateIndexProjection.__table__
    use_pgvector = has_private_projection_pgvector(session)
    purged = 0
    batches = 0
    for condition, order in _retained_payload_reads(company_id):
        while batches < bounded_batches:
            ids = list(
                session.scalars(
                    select(PrivateIndexProjection.id)
                    .where(condition)
                    .order_by(*order)
                    .limit(bounded_batch)
                    .with_for_update(skip_locked=True, of=PrivateIndexProjection)
                ).all()
            )
            if not ids:
                break
            purge_values = {
                "label": "",
                "content_text": "",
                "embedding_json": None,
                "embedding_dimensions": None,
                "updated_at": datetime.now(UTC),
            }
            if use_pgvector:
                purge_stmt = private_projection_pgvector_update(
                    and_(table.c.id.in_(ids), condition),
                    purge_values,
                )
            else:
                purge_stmt = (
                    update(table)
                    .where(table.c.id.in_(ids), condition)
                    .values(**purge_values)
                )
            result = session.execute(purge_stmt)
            purged += max(int(result.rowcount or 0), 0)
            batches += 1
            session.commit()
            if len(ids) < bounded_batch:
                break
    # Existence only: one row is enough to say the tenant is not drained.
    remaining = count_retained_private_payload(session, company_id=company_id, limit=1)
    session.commit()
    logger.info(
        "retained_payload_purge purged=%d batches=%d remaining=%d",
        purged,
        batches,
        remaining,
    )
    return PrivateRetainedPayloadPurge(
        company_id=company_id,
        purged_count=purged,
        batch_count=batches,
        drained=remaining == 0,
    )


@dataclass(frozen=True, slots=True)
class PrivateIntegrityReport:
    company_id: str
    state: str
    active_generation_id: str | None
    live_projection_count: int
    tombstoned_projection_count: int
    pending_event_count: int
    failed_event_count: int
    oldest_pending_lag_seconds: int | None
    oldest_repair_lag_seconds: int | None
    orphan_scope_count: int
    stale_source_count: int
    unsafe_tombstone_count: int
    generation_manifest_matches: bool
    blockers: tuple[str, ...]
    retained_payload_count: int = 0
    retained_payload_count_capped: bool = False

    @property
    def release_blocked(self) -> bool:
        return bool(self.blockers)


def _recover_stale_private_shadows(
    session: Session,
    *,
    company_id: str,
    now: datetime | None = None,
) -> int:
    """Retire crashed, unreadable shadows before starting the next rebuild.

    The advisory lease serializes compliant rebuild workers. Once this worker
    owns that lease, a building/ready shadow older than the bounded recovery
    window cannot be an active worker; it is durable residue from a crashed or
    interrupted rebuild. Keep the active generation untouched, remove only
    the unreadable shadow payload, and retain the failed generation row as
    evidence of recovery.
    """

    _lock_private_company(session, company_id=company_id)
    current = now or datetime.now(UTC)
    stale_before = current - timedelta(seconds=PRIVATE_REBUILD_STALE_SHADOW_SECONDS)
    shadows = list(
        session.scalars(
            select(PrivateIndexGeneration)
            .where(
                PrivateIndexGeneration.company_id == company_id,
                PrivateIndexGeneration.state.in_(("building", "ready")),
                PrivateIndexGeneration.created_at < stale_before,
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        ).all()
    )
    for shadow in shadows:
        session.execute(
            delete(PrivateIndexProjection).where(
                PrivateIndexProjection.company_id == company_id,
                PrivateIndexProjection.generation_id == shadow.id,
            )
        )
        shadow.state = "failed"
        shadow.failure_code = PRIVATE_REBUILD_STALE_SHADOW_FAILURE_CODE
        shadow.expected_projection_count = None
        shadow.verified_projection_count = None
        shadow.verification_sha256 = None
        shadow.verified_at = None
        session.flush()
    return len(shadows)

@dataclass(frozen=True, slots=True)
class PrivateMaintenanceCandidates:
    company_ids: tuple[str, ...]
    truncated: bool


def list_private_maintenance_companies(
    session: Session,
    *,
    limit: int = MAX_PRIVATE_MAINTENANCE_COMPANIES,
) -> PrivateMaintenanceCandidates:
    """Select a bounded tenant set from indexed private operational state."""

    bounded = max(1, min(limit, MAX_PRIVATE_MAINTENANCE_COMPANIES))
    event_companies = select(PrivateProjectionEvent.company_id.label("company_id")).where(
        PrivateProjectionEvent.status.in_(("pending", "failed"))
    )
    generation_companies = select(PrivateIndexGeneration.company_id.label("company_id")).where(
        PrivateIndexGeneration.state.in_(("building", "ready", "active", "failed"))
    )
    candidates = event_companies.union(generation_companies).subquery()
    rows = tuple(
        str(value)
        for value in session.scalars(
            select(candidates.c.company_id).order_by(candidates.c.company_id).limit(bounded + 1)
        ).all()
    )
    return PrivateMaintenanceCandidates(
        company_ids=rows[:bounded],
        truncated=len(rows) > bounded,
    )


def _bounded_append(
    payloads: list[PrivateProjectionInput],
    payload: PrivateProjectionInput,
    *,
    limit: int,
) -> None:
    if len(payloads) >= limit:
        raise PrivateRetrievalInvariantError(PRIVATE_REBUILD_LIMIT_DETAIL)
    payloads.append(payload)


def _private_projection_inputs(
    session: Session,
    *,
    company_id: str,
    limit: int,
) -> list[PrivateProjectionInput]:
    """Read only canonical, currently active, tenant-owned source rows.

    Streams sources in bounded keyset chunks using projected/minimal columns so
    rebuilding a 50k-row tenant never materializes 50k full ORM rows at once.
    """

    bounded = max(1, min(limit, MAX_PRIVATE_REBUILD_PROJECTIONS))
    payloads: list[PrivateProjectionInput] = []

    last_client_id: str | None = None
    while True:
        remaining = (bounded - len(payloads)) + 1
        batch_limit = min(MAX_PRIVATE_SOURCE_SCAN_BATCH, remaining)
        stmt = (
            select(Client)
            .options(
                load_only(
                    Client.id,
                    Client.name,
                    Client.client_type,
                    Client.kyc_status,
                    Client.is_active,
                )
            )
            .where(Client.company_id == company_id, Client.is_active.is_(True))
        )
        if last_client_id is not None:
            stmt = stmt.where(Client.id > last_client_id)
        clients = session.scalars(stmt.order_by(Client.id).limit(batch_limit)).all()
        if not clients:
            break
        for row in clients:
            row_id = row.id
            _bounded_append(
                payloads,
                PrivateProjectionInput(
                    source_type="client",
                    source_id=row_id,
                    source_version=private_source_version(row),
                    chunk_ordinal=0,
                    label=row.name,
                    content=private_source_projection_text(row),
                    scopes=(
                        ProjectionScopeInput(
                            scope_type="client",
                            scope_id=row_id,
                            access_policy_version=1,
                        ),
                    ),
                ),
                limit=bounded,
            )
            last_client_id = row_id
            session.expunge(row)
        if len(clients) < batch_limit:
            break

    last_matter_id: str | None = None
    while True:
        remaining = (bounded - len(payloads)) + 1
        batch_limit = min(MAX_PRIVATE_SOURCE_SCAN_BATCH, remaining)
        stmt = (
            select(Matter)
            .options(
                load_only(
                    Matter.id,
                    Matter.matter_code,
                    Matter.title,
                    Matter.status,
                    Matter.practice_area,
                    Matter.court_name,
                    Matter.forum_level,
                    Matter.client_name,
                    Matter.description,
                    Matter.is_active,
                    Matter.access_policy_version,
                )
            )
            .where(Matter.company_id == company_id, Matter.is_active.is_(True))
        )
        if last_matter_id is not None:
            stmt = stmt.where(Matter.id > last_matter_id)
        matters = session.scalars(stmt.order_by(Matter.id).limit(batch_limit)).all()
        if not matters:
            break
        for row in matters:
            row_id = row.id
            _bounded_append(
                payloads,
                PrivateProjectionInput(
                    source_type="matter",
                    source_id=row_id,
                    source_version=private_source_version(row),
                    chunk_ordinal=0,
                    label=f"{row.matter_code} · {row.title}",
                    content=private_source_projection_text(row),
                    scopes=(
                        ProjectionScopeInput(
                            scope_type="matter",
                            scope_id=row_id,
                            access_policy_version=row.access_policy_version,
                        ),
                    ),
                ),
                limit=bounded,
            )
            last_matter_id = row_id
            session.expunge(row)
        if len(matters) < batch_limit:
            break

    last_attachment_key: tuple[str, int] | None = None
    while True:
        remaining = (bounded - len(payloads)) + 1
        batch_limit = min(MAX_PRIVATE_SOURCE_SCAN_BATCH, remaining)
        stmt = (
            select(
                MatterAttachment.id.label("attachment_id"),
                MatterAttachment.sha256_hex.label("sha256_hex"),
                MatterAttachment.original_filename.label("original_filename"),
                MatterAttachmentChunk.chunk_index.label("chunk_index"),
                MatterAttachmentChunk.content.label("content"),
                Matter.id.label("matter_id"),
                Matter.access_policy_version.label("access_policy_version"),
            )
            .select_from(MatterAttachmentChunk)
            .join(MatterAttachment, MatterAttachment.id == MatterAttachmentChunk.attachment_id)
            .join(Matter, Matter.id == MatterAttachment.matter_id)
            .where(
                Matter.company_id == company_id,
                Matter.is_active.is_(True),
                MatterAttachment.processing_status == "indexed",
                MatterAttachmentChunk.content != "",
            )
        )
        if last_attachment_key is not None:
            last_att_id, last_chunk_idx = last_attachment_key
            stmt = stmt.where(
                or_(
                    MatterAttachment.id > last_att_id,
                    and_(
                        MatterAttachment.id == last_att_id,
                        MatterAttachmentChunk.chunk_index > last_chunk_idx,
                    ),
                )
            )
        attachment_rows = session.execute(
            stmt.order_by(MatterAttachment.id, MatterAttachmentChunk.chunk_index).limit(batch_limit)
        ).all()
        if not attachment_rows:
            break
        for row in attachment_rows:
            _bounded_append(
                payloads,
                PrivateProjectionInput(
                    source_type="matter_document",
                    source_id=row.attachment_id,
                    source_version=row.sha256_hex,
                    chunk_ordinal=row.chunk_index,
                    label=row.original_filename,
                    content=row.content[:MAX_PRIVATE_EMBED_TEXT_CHARS],
                    scopes=(
                        ProjectionScopeInput(
                            scope_type="matter",
                            scope_id=row.matter_id,
                            access_policy_version=row.access_policy_version,
                        ),
                    ),
                ),
                limit=bounded,
            )
            last_attachment_key = (row.attachment_id, row.chunk_index)
        if len(attachment_rows) < batch_limit:
            break

    last_docket_id: str | None = None
    while True:
        remaining = (bounded - len(payloads)) + 1
        batch_limit = min(MAX_PRIVATE_SOURCE_SCAN_BATCH, remaining)
        stmt = (
            select(IpDocketRecord)
            .options(
                load_only(
                    IpDocketRecord.id,
                    IpDocketRecord.title,
                    IpDocketRecord.record_type,
                    IpDocketRecord.status,
                    IpDocketRecord.primary_identifier,
                    IpDocketRecord.is_active,
                    IpDocketRecord.access_policy_version,
                )
            )
            .where(
                IpDocketRecord.company_id == company_id,
                general_ip_disclosure_filter(),
                IpDocketRecord.is_active.is_(True),
            )
        )
        if last_docket_id is not None:
            stmt = stmt.where(IpDocketRecord.id > last_docket_id)
        dockets = session.scalars(stmt.order_by(IpDocketRecord.id).limit(batch_limit)).all()
        if not dockets:
            break
        for row in dockets:
            row_id = row.id
            _bounded_append(
                payloads,
                PrivateProjectionInput(
                    source_type="ip_docket",
                    source_id=row_id,
                    source_version=private_source_version(row),
                    chunk_ordinal=0,
                    label=row.title,
                    content=private_source_projection_text(row),
                    scopes=(
                        ProjectionScopeInput(
                            scope_type="ip_docket",
                            scope_id=row_id,
                            access_policy_version=row.access_policy_version,
                        ),
                    ),
                ),
                limit=bounded,
            )
            last_docket_id = row_id
            session.expunge(row)
        if len(dockets) < batch_limit:
            break

    target_models = IP_DOCUMENT_CHILD_TARGET_MODELS
    last_document_id: str | None = None
    while True:
        remaining = (bounded - len(payloads)) + 1
        batch_limit = min(MAX_PRIVATE_SOURCE_SCAN_BATCH, remaining)
        stmt = (
            select(
                IpDocument.id.label("document_id"),
                IpDocument.current_version.label("current_version"),
                IpDocument.title.label("title"),
                IpDocumentVersion.extracted_text.label("extracted_text"),
            )
            .select_from(IpDocument)
            .join(
                IpDocumentVersion,
                and_(
                    IpDocumentVersion.document_id == IpDocument.id,
                    IpDocumentVersion.version == IpDocument.current_version,
                ),
            )
            .where(
                IpDocument.company_id == company_id,
                general_ip_document_disclosure_filter(),
                IpDocument.confidentiality == "internal",
                IpDocument.is_privileged.is_(False),
                IpDocumentVersion.processing_status == "indexed",
                IpDocumentVersion.extracted_text.is_not(None),
                or_(
                    IpDocumentVersion.ocr_quality_score.is_(None),
                    IpDocumentVersion.ocr_quality_score >= LOW_OCR_QUALITY_THRESHOLD,
                ),
            )
        )
        if last_document_id is not None:
            stmt = stmt.where(IpDocument.id > last_document_id)
        document_rows = session.execute(stmt.order_by(IpDocument.id).limit(batch_limit)).all()
        if not document_rows:
            break
        document_ids = {row.document_id for row in document_rows}
        links = session.execute(
            select(
                IpDocumentLink.document_id,
                IpDocumentLink.target_type,
                IpDocumentLink.target_id,
            ).where(
                IpDocumentLink.company_id == company_id,
                IpDocumentLink.document_id.in_(document_ids),
            )
        ).all()
        targets: dict[tuple[str, str], str] = {}
        grouped_targets: dict[str, set[str]] = defaultdict(set)
        links_by_document: dict[str, list[tuple[str, str]]] = defaultdict(list)
        for doc_id, target_type, target_id in links:
            links_by_document[doc_id].append((target_type, target_id))
            if target_type == "docket":
                targets[(target_type, target_id)] = target_id
            elif target_type in target_models:
                grouped_targets[target_type].add(target_id)
        for target_type, target_ids in grouped_targets.items():
            model = target_models[target_type]
            rows = session.execute(
                select(model.id, model.docket_id).where(
                    model.company_id == company_id,
                    model.id.in_(target_ids),
                )
            ).all()
            targets.update(
                {(target_type, str(target_id)): str(docket_id) for target_id, docket_id in rows}
            )
        docket_ids = set(targets.values())
        docket_versions = (
            {
                str(docket_id): int(access_policy_version)
                for docket_id, access_policy_version in session.execute(
                    select(IpDocketRecord.id, IpDocketRecord.access_policy_version).where(
                        IpDocketRecord.company_id == company_id,
                        IpDocketRecord.id.in_(docket_ids),
                        general_ip_disclosure_filter(),
                        IpDocketRecord.is_active.is_(True),
                    )
                ).all()
            }
            if docket_ids
            else {}
        )
        for doc_row in document_rows:
            last_document_id = doc_row.document_id
            linked = links_by_document.get(doc_row.document_id, [])
            linked_dockets = {targets.get(target_ref) for target_ref in linked}
            if not linked or None in linked_dockets or not linked_dockets:
                continue
            if not set(linked_dockets).issubset(docket_versions):
                continue
            scopes = tuple(
                ProjectionScopeInput(
                    scope_type="ip_docket",
                    scope_id=docket_id,
                    access_policy_version=docket_versions[docket_id],
                )
                for docket_id in sorted(linked_dockets)
                if docket_id is not None
            )
            extracted = " ".join((doc_row.extracted_text or "").split())
            for ordinal, offset in enumerate(
                range(0, len(extracted), MAX_PRIVATE_EMBED_TEXT_CHARS)
            ):
                chunk_text = extracted[offset : offset + MAX_PRIVATE_EMBED_TEXT_CHARS]
                if not chunk_text:
                    continue
                _bounded_append(
                    payloads,
                    PrivateProjectionInput(
                        source_type="ip_document",
                        source_id=doc_row.document_id,
                        source_version=str(doc_row.current_version),
                        chunk_ordinal=ordinal,
                        label=doc_row.title,
                        content=chunk_text,
                        scopes=scopes,
                        source_state="indexed",
                    ),
                    limit=bounded,
                )
        if len(document_rows) < batch_limit:
            break
    latest_events = (
        select(
            PrivateProjectionEvent.target_type.label("target_type"),
            PrivateProjectionEvent.target_id.label("target_id"),
            PrivateProjectionEvent.event_type.label("event_type"),
            func.row_number()
            .over(
                partition_by=(
                    PrivateProjectionEvent.target_type,
                    PrivateProjectionEvent.target_id,
                ),
                order_by=(
                    PrivateProjectionEvent.created_at.desc(),
                    PrivateProjectionEvent.id.desc(),
                ),
            )
            .label("event_rank"),
        )
        .where(
            PrivateProjectionEvent.company_id == company_id,
            PrivateProjectionEvent.status == "applied",
        )
        .subquery()
    )
    tombstone_rows = session.execute(
        select(latest_events.c.target_type, latest_events.c.target_id)
        .where(
            latest_events.c.event_rank == 1,
            latest_events.c.event_type.in_(("revoked", "tombstoned")),
        )
        .order_by(latest_events.c.target_type, latest_events.c.target_id)
        .limit(bounded + 1)
    ).all()
    if len(tombstone_rows) > bounded:
        raise PrivateRetrievalInvariantError(
            "Private tombstone ledger exceeds the bounded rebuild limit."
        )
    tombstones = {(str(kind), str(target_id)) for kind, target_id in tombstone_rows}
    if ("tenant", company_id) in tombstones:
        return []
    return [
        payload
        for payload in payloads
        if (payload.source_type, payload.source_id) not in tombstones
        and not any((scope.scope_type, scope.scope_id) in tombstones for scope in payload.scopes)
    ]


def _reuse_current_embeddings(
    session: Session,
    *,
    company_id: str,
    generation_id: str,
    payloads: Sequence[PrivateProjectionInput],
    limit: int,
) -> list[PrivateProjectionInput]:
    payload_hashes = [
        hashlib.sha256(
            normalize_private_projection_text(payload.content).encode("utf-8")
        ).hexdigest()
        for payload in payloads
    ]
    needed_keys = {
        (payload.source_type, payload.source_id, payload.chunk_ordinal, content_hash)
        for payload, content_hash in zip(payloads, payload_hashes, strict=True)
    }
    reusable: dict[
        tuple[str, str, int, str],
        tuple[tuple[float, ...], str | None, str | None],
    ] = {}
    use_pgvector = has_private_projection_pgvector(session)
    embedding_column = (
        func.coalesce(
            cast(private_projection_pgvector_column(), Text),
            PrivateIndexProjection.embedding_json,
        ).label("embedding_json")
        if use_pgvector
        else PrivateIndexProjection.embedding_json
    )
    total_seen = 0
    last_id: str | None = None
    while True:
        remaining = (limit + 1) - total_seen
        batch_limit = min(MAX_PRIVATE_REUSE_SCAN_BATCH, remaining)
        stmt = select(
            PrivateIndexProjection.id,
            PrivateIndexProjection.source_type,
            PrivateIndexProjection.source_id,
            PrivateIndexProjection.chunk_ordinal,
            PrivateIndexProjection.content_sha256,
            embedding_column,
            PrivateIndexProjection.embedding_dimensions,
            PrivateIndexProjection.embedding_model,
            PrivateIndexProjection.embedding_version,
        ).where(
            PrivateIndexProjection.company_id == company_id,
            PrivateIndexProjection.generation_id == generation_id,
            PrivateIndexProjection.is_tombstoned.is_(False),
        )
        if last_id is not None:
            stmt = stmt.where(PrivateIndexProjection.id > last_id)
        chunk = session.execute(
            stmt.order_by(PrivateIndexProjection.id).limit(batch_limit)
        ).all()
        if not chunk:
            break
        total_seen += len(chunk)
        if total_seen > limit:
            raise PrivateRetrievalInvariantError(
                "Private embedding reuse exceeds the bounded rebuild limit."
            )
        for row in chunk:
            key = (row.source_type, row.source_id, row.chunk_ordinal, row.content_sha256)
            if key not in needed_keys or row.embedding_json is None:
                continue
            try:
                vector = tuple(float(value) for value in json.loads(row.embedding_json))
            except (TypeError, ValueError, json.JSONDecodeError):
                continue
            if not vector or row.embedding_dimensions != len(vector):
                continue
            reusable[key] = (vector, row.embedding_model, row.embedding_version)
        if len(chunk) < batch_limit:
            break
        last_id = chunk[-1].id

    reused: list[PrivateProjectionInput] = []
    for payload, content_hash in zip(payloads, payload_hashes, strict=True):
        cached = reusable.get(
            (
                payload.source_type,
                payload.source_id,
                payload.chunk_ordinal,
                content_hash,
            )
        )
        if cached is None:
            reused.append(payload)
            continue
        vector, embedding_model, embedding_version = cached
        reused.append(
            replace(
                payload,
                embedding=vector,
                embedding_model=embedding_model,
                embedding_version=embedding_version,
            )
        )
    return reused


def _embed_private_payloads(
    payloads: Sequence[PrivateProjectionInput],
    *,
    provider: EmbeddingProvider,
    allow_external_provider: bool,
    provider_deadline_seconds: float,
) -> tuple[list[PrivateProjectionInput], int]:
    provider_name = str(provider.name).casefold()
    if provider_name not in {"mock", "fastembed"} and not allow_external_provider:
        raise PrivateRetrievalInvariantError(
            "External private embedding is disabled until tenant/provider policy permits it."
        )
    embedded: list[PrivateProjectionInput] = list(payloads)
    pending_indices = [
        index for index, payload in enumerate(embedded) if payload.embedding is None
    ]
    if not pending_indices:
        return embedded, 0
    batch_count = 0
    deadline = max(0.01, min(float(provider_deadline_seconds), 120.0))
    executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="private-embed")
    timed_out = False
    try:
        for offset in range(0, len(pending_indices), MAX_PRIVATE_PROVIDER_BATCH):
            batch_indices = pending_indices[offset : offset + MAX_PRIVATE_PROVIDER_BATCH]
            batch = [embedded[index] for index in batch_indices]
            # The provider receives only the already-approved, bounded source text.
            # Labels, tenant IDs, record IDs, ACLs and projection metadata stay local.
            texts = [payload.content[:MAX_PRIVATE_EMBED_TEXT_CHARS] for payload in batch]
            future = executor.submit(provider.embed, texts, input_type="document")
            try:
                result = future.result(timeout=deadline)
            except FuturesTimeoutError as exc:
                timed_out = True
                future.cancel()
                raise PrivateRetrievalInvariantError(
                    "The private embedding provider exceeded its bounded deadline."
                ) from exc
            if len(result.vectors) != len(batch):
                raise PrivateRetrievalInvariantError(
                    "The embedding provider returned an incomplete private batch."
                )
            batch_count += 1
            for index, payload, vector in zip(
                batch_indices, batch, result.vectors, strict=True
            ):
                embedded[index] = replace(
                    payload,
                    embedding=tuple(float(value) for value in vector),
                    embedding_model=result.model,
                    embedding_version=f"{result.provider}:{result.dimensions}",
                )
    finally:
        # Join cleanly on normal completion/non-timeout errors so worker threads
        # never accumulate across batches; detach on timeout so the caller never
        # blocks past provider_deadline_seconds.
        executor.shutdown(wait=not timed_out, cancel_futures=True)
    return embedded, batch_count


def _rebuild_private_index_owned(
    session: Session,
    *,
    company_id: str,
    provider: EmbeddingProvider | None = None,
    allow_external_provider: bool = False,
    provider_deadline_seconds: float = DEFAULT_PRIVATE_PROVIDER_DEADLINE_SECONDS,
    projection_limit: int = MAX_PRIVATE_REBUILD_PROJECTIONS,
    write_batch_size: int = MAX_PRIVATE_WRITE_BATCH,
    activate: bool = False,
) -> PrivateRebuildSummary:
    """Build and verify one tenant shadow without stale-worker resurrection.

    Shadow creation is committed before source enumeration or any provider
    call. The worker therefore never scans a tenant corpus while retaining the
    company/generation authority locks. Projection writes are committed in
    bounded batches because scope FKs take ``KEY SHARE`` locks on canonical
    Matters and IP dockets. Every batch presents the exact access/tombstone
    epochs captured with the shadow; an event landing during enumeration,
    provider I/O, or writes makes the job stale, removes partial shadow rows,
    and prevents activation.
    """

    if session.new or session.dirty or session.deleted:
        raise PrivateRetrievalInvariantError(
            "Private rebuild requires a clean worker session before its provider boundary."
        )
    unresolved_event_count = int(
        session.scalar(
            select(func.count(PrivateProjectionEvent.id)).where(
                PrivateProjectionEvent.company_id == company_id,
                PrivateProjectionEvent.status.in_(("pending", "failed")),
            )
        )
        or 0
    )
    if unresolved_event_count:
        raise PrivateRetrievalConcurrencyError(PRIVATE_REBUILD_PENDING_EVENTS_DETAIL)
    recovered_stale_shadow_count = _recover_stale_private_shadows(
        session,
        company_id=company_id,
    )
    active = ensure_active_private_generation(session, company_id=company_id)
    shadow = create_shadow_private_generation(session, company_id=company_id)
    previous_generation_id = str(active.id)
    shadow_generation_id = str(shadow.id)
    expected_access_policy_generation = int(shadow.access_policy_generation)
    expected_tombstone_generation = int(shadow.tombstone_generation)
    # Creating the shadow serializes on the Company row. Release that stable
    # tenant lock before corpus enumeration, which can be production-sized.
    # Source/access changes advance one of the captured epochs and update the
    # building shadow, so later writes still reject a stale enumeration.
    session.commit()
    payloads: list[PrivateProjectionInput] = []
    provider_batches = 0
    provider_texts = 0
    try:
        payloads = _private_projection_inputs(
            session,
            company_id=company_id,
            limit=projection_limit,
        )
        payloads = _reuse_current_embeddings(
            session,
            company_id=company_id,
            generation_id=previous_generation_id,
            payloads=payloads,
            limit=max(1, min(projection_limit, MAX_PRIVATE_REBUILD_PROJECTIONS)),
        )
        # A provider callback must be able to commit a revocation while this
        # job is waiting. Release the read-only enumeration transaction as
        # well; the published shadow remains empty and non-readable until
        # bounded writes.
        session.commit()
        if provider is not None and payloads:
            provider_texts = sum(1 for payload in payloads if payload.embedding is None)
            payloads, provider_batches = _embed_private_payloads(
                payloads,
                provider=provider,
                allow_external_provider=allow_external_provider,
                provider_deadline_seconds=provider_deadline_seconds,
            )
        projection_keys = {
            (
                payload.source_type,
                payload.source_id,
                payload.source_version,
                payload.chunk_ordinal,
            )
            for payload in payloads
        }
        if len(projection_keys) != len(payloads):
            raise PrivateRetrievalInvariantError(
                "Private rebuild source enumeration produced duplicate source chunks."
            )
        bounded_write_batch = max(1, min(write_batch_size, MAX_PRIVATE_WRITE_BATCH))
        for offset in range(0, len(payloads), bounded_write_batch):
            insert_private_projection_batch(
                session,
                company_id=company_id,
                generation_id=shadow_generation_id,
                payloads=payloads[offset : offset + bounded_write_batch],
                expected_access_policy_generation=expected_access_policy_generation,
                expected_tombstone_generation=expected_tombstone_generation,
            )
            # The shadow is unreadable while building. Commit each bounded
            # batch so generation and scope-parent locks cannot accumulate
            # across a production-sized corpus. The next batch revalidates the
            # captured security epochs.
            session.commit()
        mark_private_generation_ready(
            session,
            company_id=company_id,
            generation_id=shadow_generation_id,
            expected_projection_count=len(payloads),
            expected_access_policy_generation=expected_access_policy_generation,
            expected_tombstone_generation=expected_tombstone_generation,
        )
        if activate:
            activate_private_generation(
                session,
                company_id=company_id,
                generation_id=shadow_generation_id,
                expected_active_generation_id=previous_generation_id,
            )
        session.flush()
    except Exception as exc:
        session.rollback()
        failed_shadow = session.scalar(
            select(PrivateIndexGeneration)
            .where(
                PrivateIndexGeneration.id == shadow_generation_id,
                PrivateIndexGeneration.company_id == company_id,
                PrivateIndexGeneration.state.in_(("building", "ready")),
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if failed_shadow is not None:
            # Earlier batches may already be committed. A failed/building
            # shadow is never readable, so remove its partial payloads before
            # recording the failure instead of retaining unreachable data.
            session.execute(
                delete(PrivateIndexProjection).where(
                    PrivateIndexProjection.generation_id == shadow_generation_id,
                    PrivateIndexProjection.company_id == company_id,
                )
            )
            failed_shadow.state = "failed"
            failed_shadow.failure_code = type(exc).__name__[:80]
            session.commit()
        raise
    return PrivateRebuildSummary(
        company_id=company_id,
        previous_generation_id=previous_generation_id,
        generation_id=shadow_generation_id,
        projection_count=len(payloads),
        provider_batch_count=provider_batches,
        provider_text_count=provider_texts,
        activated=activate,
        recovered_stale_shadow_count=recovered_stale_shadow_count,
    )


def rebuild_private_index(
    session: Session,
    *,
    company_id: str,
    provider: EmbeddingProvider | None = None,
    allow_external_provider: bool = False,
    provider_deadline_seconds: float = DEFAULT_PRIVATE_PROVIDER_DEADLINE_SECONDS,
    projection_limit: int = MAX_PRIVATE_REBUILD_PROJECTIONS,
    write_batch_size: int = MAX_PRIVATE_WRITE_BATCH,
    activate: bool = False,
) -> PrivateRebuildSummary:
    """Serialize one tenant rebuild while preserving interactive writer progress."""

    with _serialize_private_rebuild(session, company_id=company_id):
        summary = _rebuild_private_index_owned(
            session,
            company_id=company_id,
            provider=provider,
            allow_external_provider=allow_external_provider,
            provider_deadline_seconds=provider_deadline_seconds,
            projection_limit=projection_limit,
            write_batch_size=write_batch_size,
            activate=activate,
        )
        # Activation is the final ownership change. Commit it before releasing
        # the session-level lease so the next rebuild owner cannot observe the
        # predecessor generation as active.
        session.commit()
        if not activate:
            return summary
        # The predecessor is now retired and unreadable. Blank its payload
        # while this worker still owns the tenant lease; a crash here leaves the
        # rows to the next maintenance run, which the integrity scan enforces.
        purge = purge_retained_private_payloads(session, company_id=company_id)
        return replace(
            summary,
            retained_payload_purged_count=purge.purged_count,
            retained_payload_drained=purge.drained,
        )


def process_pending_private_projection_events(
    session: Session,
    *,
    company_id: str,
    limit: int = MAX_PENDING_EVENTS_PER_RUN,
    max_attempts: int = MAX_PRIVATE_EVENT_ATTEMPTS,
    retry_backoff_seconds: int = DEFAULT_PRIVATE_EVENT_RETRY_BACKOFF_SECONDS,
    now: datetime | None = None,
    commit_after_each_event: bool = False,
) -> tuple[str, ...]:
    """Claim and apply a bounded tenant event batch with durable retry state.

    ``commit_after_each_event`` is reserved for a dedicated worker session. It
    prevents one maintenance run from retaining the active-generation lock
    across the whole batch and starving unrelated interactive writes. Request
    paths keep the default caller-owned transaction boundary.
    """

    bounded = max(1, min(limit, MAX_PENDING_EVENTS_PER_RUN))
    bounded_attempts = max(1, min(max_attempts, 10))
    bounded_backoff = max(1, min(retry_backoff_seconds, 3_600))
    current = now or datetime.now(UTC)
    applied: list[str] = []
    for _offset in range(bounded):
        event_id = session.scalar(
            select(PrivateProjectionEvent.id)
            .where(
                PrivateProjectionEvent.company_id == company_id,
                PrivateProjectionEvent.status == "pending",
                or_(
                    PrivateProjectionEvent.next_attempt_at.is_(None),
                    PrivateProjectionEvent.next_attempt_at <= current,
                ),
            )
            .order_by(PrivateProjectionEvent.created_at, PrivateProjectionEvent.id)
            .limit(1)
            .with_for_update(skip_locked=True)
        )
        if event_id is None:
            break
        try:
            with session.begin_nested():
                apply_private_projection_event(session, event_id=event_id)
        except Exception as exc:
            event = session.get(PrivateProjectionEvent, event_id)
            if event is not None:
                with session.begin_nested():
                    event.attempt_count = int(event.attempt_count or 0) + 1
                    event.last_attempt_at = current
                    event.error_code = type(exc).__name__[:80]
                    if event.attempt_count >= bounded_attempts:
                        event.status = "failed"
                        event.next_attempt_at = None
                    else:
                        event.status = "pending"
                        event.next_attempt_at = current + timedelta(
                            seconds=bounded_backoff * (2 ** (event.attempt_count - 1))
                        )
                    session.flush()
        else:
            event = session.get(PrivateProjectionEvent, event_id)
            if event is not None:
                event.attempt_count = int(event.attempt_count or 0) + 1
                event.last_attempt_at = current
                event.next_attempt_at = None
                event.error_code = None
                session.flush()
            applied.append(event_id)
        if commit_after_each_event:
            session.commit()
    return tuple(applied)


def inspect_private_index_integrity(
    session: Session,
    *,
    company_id: str,
    now: datetime | None = None,
    event_lag_slo_seconds: int = DEFAULT_PRIVATE_EVENT_LAG_SLO_SECONDS,
) -> PrivateIntegrityReport:
    """Return safe aggregate integrity state; never return source identifiers."""

    current = now or datetime.now(UTC)
    # Per-phase wall time, logged once per scan, so production names its own
    # slow phase (B4-ADJ-36). Counts and milliseconds only, never identifiers.
    phase_ms: dict[str, int] = {}
    scan_started = phase_started = time.perf_counter()

    def mark(phase: str) -> None:
        nonlocal phase_started
        now_counter = time.perf_counter()
        phase_ms[phase] = round((now_counter - phase_started) * 1000)
        phase_started = now_counter

    generation = session.scalar(
        select(PrivateIndexGeneration).where(
            PrivateIndexGeneration.company_id == company_id,
            PrivateIndexGeneration.state == "active",
        )
    )
    mark("generation")
    active_generation_id = generation.id if generation is not None else ""
    live_count = 0
    tombstoned_count = 0
    manifest_matches = False
    live_sources = []
    source_scan_truncated = False
    if generation is not None:
        # Single bounded scan over the active generation's identity/hash columns
        # supplies live_count, manifest SHA-256, and source-currentness rows in
        # one pass (never selecting content_text or embedding_json). Using
        # `~is_tombstoned` matches ix_private_projection_live_integrity's
        # `WHERE NOT is_tombstoned` predicate for a PostgreSQL Index-Only Scan.
        live_rows = list(
            session.execute(
                select(
                    PrivateIndexProjection.source_type,
                    PrivateIndexProjection.source_id,
                    PrivateIndexProjection.source_version,
                    PrivateIndexProjection.content_sha256,
                )
                .where(
                    PrivateIndexProjection.company_id == company_id,
                    PrivateIndexProjection.generation_id == generation.id,
                    ~PrivateIndexProjection.is_tombstoned,
                )
                .order_by(PrivateIndexProjection.id)
                .limit(MAX_PRIVATE_REBUILD_PROJECTIONS + 1)
            ).all()
        )
        source_scan_truncated = len(live_rows) > MAX_PRIVATE_REBUILD_PROJECTIONS
        live_sources = live_rows[:MAX_PRIVATE_REBUILD_PROJECTIONS]
        tombstoned_count = int(
            session.scalar(
                select(func.count(PrivateIndexProjection.id)).where(
                    PrivateIndexProjection.company_id == company_id,
                    PrivateIndexProjection.generation_id == generation.id,
                    # Bare boolean matches ix_private_projection_tombstoned.
                    PrivateIndexProjection.is_tombstoned,
                )
            )
            or 0
        )
        if source_scan_truncated:
            hashes = tuple(
                session.scalars(
                    select(PrivateIndexProjection.content_sha256)
                    .where(
                        PrivateIndexProjection.company_id == company_id,
                        PrivateIndexProjection.generation_id == generation.id,
                        ~PrivateIndexProjection.is_tombstoned,
                    )
                    .order_by(PrivateIndexProjection.id)
                ).all()
            )
            live_count = len(hashes)
        else:
            hashes = tuple(row.content_sha256 for row in live_sources)
            live_count = len(live_sources)
        digest = hashlib.sha256("\n".join(hashes).encode("ascii")).hexdigest()
        manifest_matches = (
            generation.expected_projection_count == live_count
            and generation.verified_projection_count == live_count
            and generation.verification_sha256 == digest
        )
    mark("manifest")

    pending_count = int(
        session.scalar(
            select(func.count(PrivateProjectionEvent.id)).where(
                PrivateProjectionEvent.company_id == company_id,
                PrivateProjectionEvent.status == "pending",
            )
        )
        or 0
    )
    failed_count = int(
        session.scalar(
            select(func.count(PrivateProjectionEvent.id)).where(
                PrivateProjectionEvent.company_id == company_id,
                PrivateProjectionEvent.status == "failed",
            )
        )
        or 0
    )
    oldest = session.scalar(
        select(func.min(PrivateProjectionEvent.created_at)).where(
            PrivateProjectionEvent.company_id == company_id,
            PrivateProjectionEvent.status == "pending",
        )
    )
    oldest_lag = None
    if oldest is not None:
        normalized_oldest = oldest.replace(tzinfo=UTC) if oldest.tzinfo is None else oldest
        oldest_lag = max(0, int((current - normalized_oldest).total_seconds()))
    mark("events")

    # Evaluate each mutually exclusive scope_type with its own top-level
    # NOT EXISTS predicate so PostgreSQL rewrites each branch into a Hash
    # Anti-Join (~10-50ms) instead of three correlated SubPlans inside OR
    # (~7-30s at 8k-28k projections).
    orphan_scope_count = 0
    for scope_type, target_exists in (
        (
            "client",
            exists(
                select(Client.id).where(
                    Client.company_id == company_id,
                    Client.id == PrivateIndexProjectionScope.client_id,
                    Client.is_active.is_(True),
                )
            ),
        ),
        (
            "matter",
            exists(
                select(Matter.id).where(
                    Matter.company_id == company_id,
                    Matter.id == PrivateIndexProjectionScope.matter_id,
                    Matter.is_active.is_(True),
                    Matter.access_policy_version
                    == PrivateIndexProjectionScope.access_policy_version,
                )
            ),
        ),
        (
            "ip_docket",
            exists(
                select(IpDocketRecord.id).where(
                    IpDocketRecord.company_id == company_id,
                    IpDocketRecord.id == PrivateIndexProjectionScope.ip_docket_id,
                    IpDocketRecord.is_active.is_(True),
                    IpDocketRecord.access_policy_version
                    == PrivateIndexProjectionScope.access_policy_version,
                )
            ),
        ),
    ):
        orphan_scope_count += int(
            session.scalar(
                select(func.count(PrivateIndexProjectionScope.id))
                .join(
                    PrivateIndexProjection,
                    and_(
                        PrivateIndexProjection.id == PrivateIndexProjectionScope.projection_id,
                        PrivateIndexProjection.company_id
                        == PrivateIndexProjectionScope.company_id,
                    ),
                )
                .where(
                    PrivateIndexProjectionScope.company_id == company_id,
                    PrivateIndexProjectionScope.scope_type == scope_type,
                    PrivateIndexProjection.generation_id == active_generation_id,
                    ~PrivateIndexProjection.is_tombstoned,
                    ~target_exists,
                )
            )
            or 0
        )
    unscoped = int(
        session.scalar(
            select(func.count(PrivateIndexProjection.id)).where(
                PrivateIndexProjection.company_id == company_id,
                PrivateIndexProjection.generation_id == active_generation_id,
                ~PrivateIndexProjection.is_tombstoned,
                ~exists(
                    select(PrivateIndexProjectionScope.id).where(
                        PrivateIndexProjectionScope.company_id == company_id,
                        PrivateIndexProjectionScope.projection_id == PrivateIndexProjection.id,
                    )
                ),
            )
        )
        or 0
    )
    orphan_scope_count += unscoped
    mark("scopes")
    # Fetch only the scalar columns required for currentness hashing/versioning
    # (no full ORM entity hydration). When a tenant has >500 sources of one type,
    # scan the tenant's active rows once instead of emitting a multi-megabyte
    # IN ($1..$35000) bind list, then match against the target set in O(1).
    source_in_threshold = 500
    current_versions: dict[tuple[str, str], str] = {}
    current_content_hashes: dict[tuple[str, str], str] = {}
    grouped_sources: dict[str, set[str]] = defaultdict(set)
    for row in live_sources:
        grouped_sources[row.source_type].add(row.source_id)
    client_ids = grouped_sources.get("client")
    if client_ids:
        client_stmt = select(
            Client.id,
            Client.name,
            Client.client_type,
            Client.kyc_status,
        ).where(
            Client.company_id == company_id,
            Client.is_active.is_(True),
        )
        if len(client_ids) <= source_in_threshold:
            client_stmt = client_stmt.where(Client.id.in_(client_ids))
        for cid, name, client_type, kyc_status in session.execute(client_stmt).all():
            if cid in client_ids:
                current_content_hashes[("client", cid)] = hashlib.sha256(
                    private_client_projection_text(
                        name=name,
                        client_type=client_type,
                        kyc_status=kyc_status,
                    ).encode("utf-8")
                ).hexdigest()
    matter_ids = grouped_sources.get("matter")
    if matter_ids:
        matter_stmt = select(
            Matter.id,
            Matter.matter_code,
            Matter.title,
            Matter.status,
            Matter.practice_area,
            Matter.court_name,
            Matter.forum_level,
            Matter.client_name,
            Matter.description,
        ).where(
            Matter.company_id == company_id,
            Matter.is_active.is_(True),
        )
        if len(matter_ids) <= source_in_threshold:
            matter_stmt = matter_stmt.where(Matter.id.in_(matter_ids))
        for (
            mid,
            matter_code,
            title,
            status_val,
            practice_area,
            court_name,
            forum_level,
            client_name,
            description,
        ) in session.execute(matter_stmt).all():
            if mid in matter_ids:
                current_content_hashes[("matter", mid)] = hashlib.sha256(
                    private_matter_projection_text(
                        matter_code=matter_code,
                        title=title,
                        status=status_val,
                        practice_area=practice_area,
                        court_name=court_name,
                        forum_level=forum_level,
                        client_name=client_name,
                        description=description,
                    ).encode("utf-8")
                ).hexdigest()
    matter_doc_ids = grouped_sources.get("matter_document")
    if matter_doc_ids:
        matter_doc_stmt = (
            select(MatterAttachment.id, MatterAttachment.sha256_hex)
            .join(Matter, Matter.id == MatterAttachment.matter_id)
            .where(
                Matter.company_id == company_id,
                MatterAttachment.processing_status == "indexed",
            )
        )
        if len(matter_doc_ids) <= source_in_threshold:
            matter_doc_stmt = matter_doc_stmt.where(MatterAttachment.id.in_(matter_doc_ids))
        for attachment_id, sha256_hex in session.execute(matter_doc_stmt).all():
            if attachment_id in matter_doc_ids:
                current_versions[("matter_document", attachment_id)] = sha256_hex
    docket_ids = grouped_sources.get("ip_docket")
    if docket_ids:
        docket_stmt = select(
            IpDocketRecord.id,
            IpDocketRecord.title,
            IpDocketRecord.record_type,
            IpDocketRecord.status,
            IpDocketRecord.primary_identifier,
        ).where(
            IpDocketRecord.company_id == company_id,
            IpDocketRecord.is_active.is_(True),
        )
        if len(docket_ids) <= source_in_threshold:
            docket_stmt = docket_stmt.where(IpDocketRecord.id.in_(docket_ids))
        for did, title, record_type, status_val, primary_identifier in session.execute(
            docket_stmt
        ).all():
            if did in docket_ids:
                current_content_hashes[("ip_docket", did)] = hashlib.sha256(
                    private_ip_docket_projection_text(
                        title=title,
                        record_type=record_type,
                        status=status_val,
                        primary_identifier=primary_identifier,
                    ).encode("utf-8")
                ).hexdigest()
    ip_doc_ids = grouped_sources.get("ip_document")
    if ip_doc_ids:
        ip_doc_stmt = (
            select(IpDocument.id, IpDocument.current_version)
            .join(
                IpDocumentVersion,
                and_(
                    IpDocumentVersion.document_id == IpDocument.id,
                    IpDocumentVersion.version == IpDocument.current_version,
                ),
            )
            .where(
                IpDocument.company_id == company_id,
                IpDocument.confidentiality == "internal",
                IpDocument.is_privileged.is_(False),
                IpDocumentVersion.processing_status == "indexed",
                or_(
                    IpDocumentVersion.ocr_quality_score.is_(None),
                    IpDocumentVersion.ocr_quality_score >= LOW_OCR_QUALITY_THRESHOLD,
                ),
            )
        )
        if len(ip_doc_ids) <= source_in_threshold:
            ip_doc_stmt = ip_doc_stmt.where(IpDocument.id.in_(ip_doc_ids))
        for doc_id, current_version in session.execute(ip_doc_stmt).all():
            if doc_id in ip_doc_ids:
                current_versions[("ip_document", doc_id)] = str(current_version)
    stale_source_count = sum(
        (
            current_content_hashes.get((row.source_type, row.source_id))
            != row.content_sha256
            if row.source_type in {"client", "matter", "ip_docket"}
            else current_versions.get((row.source_type, row.source_id))
            != row.source_version
        )
        for row in live_sources
    )
    mark("sources")
    unsafe_checks = [
        PrivateIndexProjection.content_text != "",
        PrivateIndexProjection.embedding_json.is_not(None),
    ]
    if has_private_projection_pgvector(session):
        unsafe_checks.append(private_projection_pgvector_column().is_not(None))
    unsafe_tombstones = int(
        session.scalar(
            select(func.count(PrivateIndexProjection.id)).where(
                PrivateIndexProjection.company_id == company_id,
                # The bare column matches ix_private_projection_tombstoned's
                # predicate; PostgreSQL never uses that index for "IS true",
                # and this count then reads every retained generation (B4-ADJ-36).
                PrivateIndexProjection.is_tombstoned,
                or_(*unsafe_checks),
            )
        )
        or 0
    )
    retained_payload = count_retained_private_payload(session, company_id=company_id)
    mark("tombstones")
    blockers: list[str] = []
    if generation is None:
        blockers.append("missing_active_generation")
    elif not manifest_matches:
        blockers.append("active_generation_manifest_mismatch")
    if pending_count:
        blockers.append("pending_projection_events")
    if oldest_lag is not None and oldest_lag > max(1, event_lag_slo_seconds):
        blockers.append("projection_event_lag_slo_exceeded")
    if failed_count:
        blockers.append("failed_projection_events")
    if orphan_scope_count:
        blockers.append("orphan_or_stale_scopes")
    if source_scan_truncated:
        blockers.append("integrity_scan_limit_exceeded")
    if stale_source_count:
        blockers.append("stale_or_ineligible_sources")
    if unsafe_tombstones:
        blockers.append("unsafe_tombstone_payload")
    if retained_payload:
        blockers.append(RETAINED_PRIVATE_PAYLOAD_BLOCKER)
    repairable_blockers = {
        "active_generation_manifest_mismatch",
        "orphan_or_stale_scopes",
        "stale_or_ineligible_sources",
    }
    oldest_repair_lag = None
    # Retained payload is drained by the purge, not a rebuild (B4-ADJ-40); a
    # stale active generation still has a repair age while that backlog drains.
    repair_blockers = set(blockers) - {RETAINED_PRIVATE_PAYLOAD_BLOCKER}
    if generation is not None and repair_blockers and repair_blockers <= repairable_blockers:
        generation_started_at = generation.activated_at or generation.created_at
        repair_started_at = session.scalar(
            select(func.min(PrivateProjectionEvent.applied_at)).where(
                PrivateProjectionEvent.company_id == company_id,
                PrivateProjectionEvent.status == "applied",
                PrivateProjectionEvent.applied_at.is_not(None),
                PrivateProjectionEvent.applied_at >= generation_started_at,
            )
        )
        if repair_started_at is None:
            # A missing propagation event is itself abnormal. Use the last
            # verified/activated generation boundary as a conservative age so
            # an untracked stale source cannot be deferred indefinitely.
            repair_started_at = (
                generation.verified_at or generation.activated_at or generation.created_at
            )
        normalized_repair_started_at = (
            repair_started_at.replace(tzinfo=UTC)
            if repair_started_at.tzinfo is None
            else repair_started_at
        )
        oldest_repair_lag = max(
            0,
            int((current - normalized_repair_started_at).total_seconds()),
        )
    mark("repair")
    state = "blocked" if blockers else "ready"
    logger.info(
        "integrity_scan_timing generation_ms=%d manifest_ms=%d events_ms=%d "
        "scopes_ms=%d sources_ms=%d tombstones_ms=%d repair_ms=%d total_ms=%d "
        "live=%d tombstoned=%d scanned_sources=%d state=%s",
        phase_ms["generation"],
        phase_ms["manifest"],
        phase_ms["events"],
        phase_ms["scopes"],
        phase_ms["sources"],
        phase_ms["tombstones"],
        phase_ms["repair"],
        round((time.perf_counter() - scan_started) * 1000),
        live_count,
        tombstoned_count,
        len(live_sources),
        state,
    )
    return PrivateIntegrityReport(
        company_id=company_id,
        state=state,
        active_generation_id=generation.id if generation is not None else None,
        live_projection_count=live_count,
        tombstoned_projection_count=tombstoned_count,
        pending_event_count=pending_count,
        failed_event_count=failed_count,
        oldest_pending_lag_seconds=oldest_lag,
        oldest_repair_lag_seconds=oldest_repair_lag,
        orphan_scope_count=orphan_scope_count,
        stale_source_count=stale_source_count,
        unsafe_tombstone_count=unsafe_tombstones,
        generation_manifest_matches=manifest_matches,
        blockers=tuple(blockers),
        retained_payload_count=retained_payload,
        retained_payload_count_capped=retained_payload >= MAX_RETAINED_PAYLOAD_REPORT,
    )


def sync_matter_attachment_private_projections_if_indexed(
    session: Session,
    *,
    company_id: str,
    attachment_id: str,
) -> int:
    """Upsert indexed MatterAttachment chunks into an existing active generation.

    BUG-001 (2026-12-21): Uploading a PDF to a Matter used to invalidate
    ``verified_at`` without inserting ``PrivateIndexProjection`` rows until the
    scheduled offline rebuild ran. Syncing chunks directly when an active
    generation already exists makes newly uploaded Matter PDFs immediately
    retrievable by Ask Workspace without creating a generation for tenants that
    have never activated private retrieval.
    """
    from caseops_api.services.private_retrieval import PRIVATE_PGVECTOR_DIMENSIONS

    generation = session.scalar(
        select(PrivateIndexGeneration).where(
            PrivateIndexGeneration.company_id == company_id,
            PrivateIndexGeneration.state == "active",
        )
    )
    if generation is None:
        return 0
    row = session.execute(
        select(MatterAttachment, Matter)
        .join(Matter, Matter.id == MatterAttachment.matter_id)
        .where(
            Matter.company_id == company_id,
            Matter.is_active.is_(True),
            MatterAttachment.id == attachment_id,
            MatterAttachment.processing_status == "indexed",
            MatterAttachment.native_local_processing_only.is_(False),
            MatterAttachment.removed_at.is_(None),
        )
    ).one_or_none()
    if row is None:
        return 0
    attachment, matter = row
    chunks = list(
        session.scalars(
            select(MatterAttachmentChunk)
            .where(
                MatterAttachmentChunk.attachment_id == attachment.id,
                MatterAttachmentChunk.content != "",
            )
            .order_by(MatterAttachmentChunk.chunk_index.asc())
            .limit(MAX_PRIVATE_REBUILD_PROJECTIONS)
        ).all()
    )
    if not chunks:
        return 0
    pg_vectors_by_chunk_id: dict[str, tuple[float, ...]] = {}
    bind = session.get_bind()
    if bind is not None and bind.dialect.name == "postgresql":
        has_chunk_vec = bool(
            session.scalar(
                text(
                    "SELECT 1 FROM pg_attribute a "
                    "JOIN pg_class c ON c.oid = a.attrelid "
                    "JOIN pg_namespace n ON n.oid = c.relnamespace "
                    "WHERE c.relname = 'matter_attachment_chunks' "
                    "AND a.attname = 'embedding_vector' "
                    "AND NOT a.attisdropped "
                    "AND n.nspname = current_schema() "
                    "LIMIT 1"
                )
            )
        )
        if has_chunk_vec:
            chunk_ids = [chunk.id for chunk in chunks]
            vec_stmt = text(
                "SELECT id, embedding_vector::text "
                "FROM matter_attachment_chunks "
                "WHERE id IN :chunk_ids AND embedding_vector IS NOT NULL"
            ).bindparams(bindparam("chunk_ids", expanding=True))
            for row_id, raw_vec in session.execute(vec_stmt, {"chunk_ids": chunk_ids}).all():
                if not raw_vec:
                    continue
                try:
                    parsed_vec = json.loads(raw_vec)
                    if (
                        isinstance(parsed_vec, list)
                        and len(parsed_vec) == PRIVATE_PGVECTOR_DIMENSIONS
                        and all(isinstance(v, (int, float)) for v in parsed_vec)
                    ):
                        pg_vectors_by_chunk_id[str(row_id)] = tuple(float(v) for v in parsed_vec)
                except (TypeError, ValueError, json.JSONDecodeError):
                    continue
    written = 0
    for chunk in chunks:
        content = (chunk.content or "")[:MAX_PRIVATE_EMBED_TEXT_CHARS].strip()
        if not content:
            continue
        embedding: tuple[float, ...] | None = pg_vectors_by_chunk_id.get(chunk.id)
        if embedding is None and chunk.embedding_json:
            try:
                parsed = json.loads(chunk.embedding_json)
                if (
                    isinstance(parsed, list)
                    and len(parsed) == PRIVATE_PGVECTOR_DIMENSIONS
                    and all(isinstance(v, (int, float)) for v in parsed)
                ):
                    embedding = tuple(float(v) for v in parsed)
            except (TypeError, ValueError, json.JSONDecodeError):
                embedding = None
        embedding_model = chunk.embedding_model if embedding is not None else None
        upsert_private_projection(
            session,
            company_id=company_id,
            generation_id=generation.id,
            expected_access_policy_generation=generation.access_policy_generation,
            expected_tombstone_generation=generation.tombstone_generation,
            payload=PrivateProjectionInput(
                source_type="matter_document",
                source_id=attachment.id,
                source_version=attachment.sha256_hex,
                chunk_ordinal=chunk.chunk_index,
                label=attachment.original_filename,
                content=content,
                scopes=(
                    ProjectionScopeInput(
                        scope_type="matter",
                        scope_id=matter.id,
                        access_policy_version=matter.access_policy_version,
                    ),
                ),
                embedding_model=embedding_model,
                embedding=embedding,
            ),
        )
        written += 1
    return written


__all__ = [
    "DEFAULT_PRIVATE_EVENT_LAG_SLO_SECONDS",
    "DEFAULT_PRIVATE_EVENT_RETRY_BACKOFF_SECONDS",
    "DEFAULT_PRIVATE_PROVIDER_DEADLINE_SECONDS",
    "MAX_PRIVATE_EVENT_ATTEMPTS",
    "MAX_PENDING_EVENTS_PER_RUN",
    "MAX_PRIVATE_PROVIDER_BATCH",
    "MAX_PRIVATE_WRITE_BATCH",
    "MAX_PRIVATE_MAINTENANCE_COMPANIES",
    "MAX_PRIVATE_REBUILD_PROJECTIONS",
    "PRIVATE_REBUILD_STALE_SHADOW_SECONDS",
    "PRIVATE_REBUILD_STALE_SHADOW_FAILURE_CODE",
    "PRIVATE_REBUILD_LIMIT_DETAIL",
    "PRIVATE_REBUILD_PENDING_EVENTS_DETAIL",
    "PRIVATE_REBUILD_SERIALIZATION_TIMEOUT_DETAIL",
    "MAX_RETAINED_PAYLOAD_REPORT",
    "RETAINED_PRIVATE_PAYLOAD_BLOCKER",
    "PrivateIntegrityReport",
    "PrivateRebuildSummary",
    "PrivateRetainedPayloadPurge",
    "count_retained_private_payload",
    "inspect_private_index_integrity",
    "list_private_maintenance_companies",
    "process_pending_private_projection_events",
    "purge_retained_private_payloads",
    "rebuild_private_index",
    "sync_matter_attachment_private_projections_if_indexed",
]
