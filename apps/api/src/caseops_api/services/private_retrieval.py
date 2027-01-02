"""Fail-closed tenant-private search and saved-output access foundation.

The public authority corpus has a different owner and never enters these
tables.  Candidate IDs are tenant/ACL/generation filtered in SQL before any
lexical or vector ranking, then every returned row is authorized again during
hydration.  Cache entries contain IDs only and hydration is mandatory on hits.
"""

from __future__ import annotations

import hashlib
import json
import math
import re
import threading
from collections import Counter, OrderedDict
from collections.abc import Callable, Iterable, Iterator, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Literal
from uuid import uuid4
from weakref import WeakSet

from sqlalchemy import (
    Boolean,
    Float,
    Integer,
    String,
    and_,
    cast,
    delete,
    exists,
    false,
    func,
    insert,
    literal,
    not_,
    or_,
    select,
    table,
    text,
    true,
    update,
)
from sqlalchemy import column as core_column
from sqlalchemy.engine import Connection, Engine
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_dirty, set_committed_value
from sqlalchemy.sql import util as sql_util
from sqlalchemy.types import UserDefinedType

from caseops_api.core.settings import Settings, get_settings
from caseops_api.db.models import (
    AssistantTurn,
    Client,
    Company,
    CompanyMembership,
    IpAsset,
    IpDocketRecord,
    IpDocument,
    IpDocumentLink,
    IpProceeding,
    Matter,
    MatterAttachment,
    PrivateIndexGeneration,
    PrivateIndexProjection,
    PrivateIndexProjectionScope,
    PrivateProjectionEvent,
    PrivateSavedOutputAccess,
    TrademarkApplication,
    User,
)
from caseops_api.services.capabilities import (
    membership_has_capability,
    resolve_membership_capabilities,
)
from caseops_api.services.ip_capability_catalog import (
    IPFeatureDecision,
    evaluate_ip_feature,
)
from caseops_api.services.ip_document_policy import get_ip_document_policies
from caseops_api.services.ip_domain_policy import (
    IP_DOCUMENT_CHILD_TARGET_MODELS,
    general_ip_disclosure_filter,
)
from caseops_api.services.record_access_policy import (
    visible_clients_filter,
    visible_ip_dockets_filter,
    visible_matters_filter,
)
from caseops_api.services.session_context import SessionContext
from caseops_api.services.tenant_ai_policy import resolve_tenant_policy

PrivateSourceType = Literal["client", "matter", "matter_document", "ip_docket", "ip_document"]
PrivateScopeType = Literal["client", "matter", "ip_docket"]
PrivateEventType = Literal["source_changed", "access_changed", "revoked", "tombstoned", "reindex"]

MAX_PREFILTER_CANDIDATES = 200
MAX_PRIVATE_RESULTS = 20
MAX_QUERY_TERMS = 16
_QUERY_STOPWORDS = frozenset(
    {
        "a",
        "about",
        "all",
        "also",
        "an",
        "and",
        "any",
        "are",
        "as",
        "at",
        "be",
        "been",
        "being",
        "by",
        "can",
        "could",
        "describe",
        "did",
        "do",
        "does",
        "explain",
        "for",
        "from",
        "give",
        "had",
        "has",
        "have",
        "he",
        "help",
        "her",
        "here",
        "him",
        "his",
        "how",
        "in",
        "into",
        "is",
        "it",
        "its",
        "just",
        "kindly",
        "list",
        "me",
        "more",
        "my",
        "not",
        "of",
        "on",
        "or",
        "our",
        "out",
        "over",
        "please",
        "provide",
        "selected",
        "share",
        "she",
        "should",
        "show",
        "some",
        "summarise",
        "summarize",
        "tell",
        "than",
        "that",
        "the",
        "their",
        "them",
        "then",
        "there",
        "these",
        "they",
        "this",
        "those",
        "to",
        "us",
        "very",
        "was",
        "we",
        "were",
        "what",
        "when",
        "where",
        "which",
        "who",
        "whom",
        "why",
        "will",
        "with",
        "would",
        "you",
        "your",
    }
)
PRIVATE_PGVECTOR_DIMENSIONS = 1024
_PRIVATE_PGVECTOR_HNSW_EF_SEARCH = 200
PRIVATE_PROJECTION_EVENT_KEY_MAX_LENGTH = 120
PRIVATE_SAVED_SOURCE_SCHEMA = "caseops.private-saved-output-source.v1"
STALE_PRIVATE_PROJECTION_WRITER_DETAIL = (
    "A stale private projection writer cannot cross an access or tombstone change."
)
_CACHE_TTL = timedelta(seconds=30)
_CACHE_MAX_ENTRIES = 256
_CACHE_LOCK = threading.Lock()
_CANDIDATE_CACHE: OrderedDict[str, tuple[datetime, tuple[str, ...]]] = OrderedDict()
_PGVECTOR_ENGINES_LOCK = threading.Lock()
_PGVECTOR_ENGINES: WeakSet[Engine] = WeakSet()
_TERM_RE = re.compile(r"[\w-]+", re.UNICODE)


class _PostgresVector(UserDefinedType):
    cache_ok = True

    def get_col_spec(self, **_kwargs):
        return "vector"


class _PostgresRegClass(UserDefinedType):
    cache_ok = True

    def get_col_spec(self, **_kwargs):
        return "regclass"


_PG_ATTRIBUTE = table(
    "pg_attribute",
    core_column("attrelid", _PostgresRegClass()),
    core_column("attname", String),
    core_column("attnum", Integer),
    core_column("attisdropped", Boolean),
    schema="pg_catalog",
)
_PG_PRIVATE_PROJECTION_EMBEDDING_VECTOR = core_column("embedding_vector", _PostgresVector())
_PG_PRIVATE_PROJECTION_UPDATE_TABLE = table(
    PrivateIndexProjection.__tablename__,
    *[core_column(col.name, col.type) for col in PrivateIndexProjection.__table__.columns],
    core_column("embedding_vector", _PostgresVector()),
)
_PG_PRIVATE_PROJECTION_ADAPTER = sql_util.ClauseAdapter(
    _PG_PRIVATE_PROJECTION_UPDATE_TABLE,
    equivalents={
        PrivateIndexProjection.__table__.c[col.name]: {
            _PG_PRIVATE_PROJECTION_UPDATE_TABLE.c[col.name]
        }
        for col in PrivateIndexProjection.__table__.columns
    },
)


def private_projection_pgvector_column():
    """Return the PG-only ``embedding_vector`` column clause without altering the ORM."""

    return _PG_PRIVATE_PROJECTION_EMBEDDING_VECTOR


def private_projection_pgvector_update(predicate, values: dict[str, object]):
    """Build a single-statement PG UPDATE that also clears ``embedding_vector``."""

    adapted_predicate = _PG_PRIVATE_PROJECTION_ADAPTER.traverse(predicate)
    return (
        update(_PG_PRIVATE_PROJECTION_UPDATE_TABLE)
        .where(adapted_predicate)
        .values(**values, embedding_vector=None)
    )


def has_private_projection_pgvector(session: Session) -> bool:
    """Return True only on PostgreSQL schemas that already have ``embedding_vector``.

    Historical migration tests run ``private_retrieval_jobs`` against databases
    upgraded only to ``20261106_0001`` / ``20261106_0002``. Cache positive hits
    per ``Engine`` (the Wave 2 migration is restore-forward only) while leaving
    negative checks uncached so upgrading the same engine immediately enables
    pgvector. Uses a pure SQLAlchemy Core ``SelectBase`` over ``pg_attribute``
    so ``CaseOpsSession`` never mistakes the probe for a write.
    """

    try:
        bind = session.get_bind()
    except Exception:
        return False
    if bind is None or bind.dialect.name != "postgresql":
        return False
    cacheable_engine = (
        bind if isinstance(bind, Engine) and not isinstance(bind, Connection) else None
    )
    if cacheable_engine is not None:
        with _PGVECTOR_ENGINES_LOCK:
            if cacheable_engine in _PGVECTOR_ENGINES:
                return True
    probe = session.execute(
        select(literal(1))
        .select_from(_PG_ATTRIBUTE)
        .where(
            _PG_ATTRIBUTE.c.attrelid
            == cast(literal("private_index_projections"), _PostgresRegClass()),
            _PG_ATTRIBUTE.c.attname == "embedding_vector",
            _PG_ATTRIBUTE.c.attnum > 0,
            _PG_ATTRIBUTE.c.attisdropped.is_(False),
        )
        .limit(1)
    ).first()
    found = probe is not None
    if found and cacheable_engine is not None:
        with _PGVECTOR_ENGINES_LOCK:
            _PGVECTOR_ENGINES.add(cacheable_engine)
    return found


def _encode_pgvector(values: Sequence[float]) -> str:
    return json.dumps([float(value) for value in values], separators=(",", ":"))


def _apply_private_pgvector_batch(
    session: Session,
    *,
    rows: Sequence[tuple[str, Sequence[float]]],
) -> None:
    if not rows:
        return
    if len(rows) == 1:
        row_id, vector = rows[0]
        session.execute(
            text(
                "UPDATE private_index_projections "
                "SET embedding_vector = CAST(:vec AS vector) "
                "WHERE id = :id"
            ),
            {"vec": _encode_pgvector(vector), "id": row_id},
        )
        return
    # Issue one multi-row UPDATE ... FROM (VALUES ...) per bounded chunk instead
    # of one UPDATE statement per projection row.
    chunk_size = 100
    for offset in range(0, len(rows), chunk_size):
        chunk = rows[offset : offset + chunk_size]
        placeholders = ", ".join(f"(:id_{idx}, :vec_{idx})" for idx in range(len(chunk)))
        params: dict[str, str] = {}
        for idx, (row_id, vector) in enumerate(chunk):
            params[f"id_{idx}"] = row_id
            params[f"vec_{idx}"] = _encode_pgvector(vector)
        session.execute(
            text(
                "UPDATE private_index_projections AS p "
                "SET embedding_vector = CAST(v.vec AS vector) "
                f"FROM (VALUES {placeholders}) AS v(id, vec) "
                "WHERE p.id = CAST(v.id AS VARCHAR(36))"
            ),
            params,
        )
# Workspace Assistant sources whose visibility follows their IP docket's ACL.
_DOCKET_RECORD_SOURCE_MODELS = (
    ("ip_asset", IpAsset),
    ("trademark_application", TrademarkApplication),
    ("ip_proceeding", IpProceeding),
)
# Each child target an IP document can link to has its own typed link column.
_DOCUMENT_LINK_CHILD_COLUMNS = {
    target_type: getattr(IpDocumentLink, f"{target_type}_id")
    for target_type in IP_DOCUMENT_CHILD_TARGET_MODELS
}


class PrivateRetrievalInvariantError(RuntimeError):
    """A private-index state transition would weaken a security invariant."""


class PrivateRetrievalConcurrencyError(PrivateRetrievalInvariantError):
    """A private-index operation lost a bounded race to another valid writer."""


def build_private_projection_event_key(raw_key: str) -> str:
    """Return the stable database key for one projection event operation.

    Existing keys that already fit remain byte-for-byte compatible. Oversized
    keys retain a readable prefix and the full SHA-256 digest of the unbounded
    operation identity, so every producer gets the same 120-character boundary
    without weakening retry semantics or truncating away collision resistance.
    """

    if not raw_key:
        raise PrivateRetrievalInvariantError(
            "A private projection event requires an idempotency key."
        )
    if len(raw_key) <= PRIVATE_PROJECTION_EVENT_KEY_MAX_LENGTH:
        return raw_key
    marker = ":sha256:"
    digest = hashlib.sha256(raw_key.encode("utf-8")).hexdigest()
    prefix_length = PRIVATE_PROJECTION_EVENT_KEY_MAX_LENGTH - len(marker) - len(digest)
    return f"{raw_key[:prefix_length]}{marker}{digest}"


@dataclass(frozen=True, slots=True)
class ProjectionScopeInput:
    scope_type: PrivateScopeType
    scope_id: str
    access_policy_version: int


@dataclass(frozen=True, slots=True)
class PrivateProjectionInput:
    source_type: PrivateSourceType
    source_id: str
    source_version: str
    chunk_ordinal: int
    label: str
    content: str
    scopes: tuple[ProjectionScopeInput, ...]
    confidentiality: Literal["internal", "confidential", "restricted"] = "internal"
    is_privileged: bool = False
    source_state: Literal[
        "active", "approved", "filed", "indexed", "quarantined", "retired", "deleted"
    ] = "active"
    approval_state: Literal["not_required", "approved", "rejected", "withdrawn"] = "not_required"
    embedding_model: str | None = None
    embedding_version: str | None = None
    embedding: tuple[float, ...] | None = None


@dataclass(frozen=True, slots=True)
class HydratedPrivateResult:
    projection_id: str
    source_type: str
    source_id: str
    source_version: str
    label: str
    content: str
    score: float


@dataclass(frozen=True, slots=True)
class PrivateAutocompleteSuggestion:
    """Content-free private suggestion released only after final reauthorization."""

    projection_id: str
    source_type: str
    source_id: str
    source_version: str
    label: str


@dataclass(frozen=True, slots=True)
class PrivateRetrievalFence:
    """Exact identity and security epochs captured before asynchronous work."""

    company_id: str
    membership_id: str
    user_id: str
    generation_id: str
    access_policy_generation: int
    tombstone_generation: int
    required_capability: str
    activation_required: bool


@dataclass(frozen=True, slots=True)
class PrivateRetrievalActivation:
    """Current server-owned activation decision for a private consumer."""

    available: bool
    reason: str
    feature: IPFeatureDecision


def private_retrieval_activation(
    session: Session,
    *,
    context: SessionContext,
    settings: Settings | None = None,
) -> PrivateRetrievalActivation:
    """Re-evaluate auth, entitlement, rollout and tenant AI policy.

    A frontend flag or a context captured at login is never sufficient to
    activate private retrieval. ``workspace_core`` is the existing canonical
    IP entitlement/rollout owner; the tenant AI policy remains the independent
    consent boundary for sending workspace content to an assistant.

    The entitlement here is the company's explicit billing ``ip_workspace``
    grant, not ``included_ip_entitlements``: since 2026-12-03 every plan
    includes the IP module, but private retrieval (and the private-index builds
    and AI spend it implies) still needs that explicit grant.
    """

    current = _refreshed_context(
        session,
        context=context,
        required_capability="ai:generate",
    )
    capabilities = (
        resolve_membership_capabilities(session, current.membership)
        if current is not None
        else set()
    )
    # BUG-001 (2026-12-21): Litigation Associates with `ai:generate` (whose
    # visible Matters are governed by `visible_matters_filter` rather than an
    # `ip:read` capability) must be able to retrieve their visible Matter PDFs.
    # IP docket/document projections remain strictly gated on `ip:read` inside
    # `_authorized_projection_ids_statement`, while entitlement (`ip_workspace`),
    # rollout (`CASEOPS_IP_WORKSPACE_ENABLED`), `ai:generate`, and tenant AI policy
    # stay unchanged.
    effective_capabilities = (
        capabilities | {"ip:read"} if current is not None else capabilities
    )
    from caseops_api.services.billing_entitlements import current_entitlements_for_company

    feature = evaluate_ip_feature(
        "workspace_core",
        granted_capabilities=effective_capabilities,
        entitlements=current_entitlements_for_company(session, context.company.id),
        settings=settings or get_settings(),
    )
    if current is None:
        return PrivateRetrievalActivation(
            available=False,
            reason="missing_capability",
            feature=feature,
        )
    policy = resolve_tenant_policy(session, company_id=context.company.id)
    if not policy.workspace_assistant_enabled:
        return PrivateRetrievalActivation(
            available=False,
            reason="tenant_ai_policy_disabled",
            feature=feature,
        )
    return PrivateRetrievalActivation(
        available=feature.available,
        reason=feature.reason,
        feature=feature,
    )


def private_source_version(row: Client | Matter | IpDocketRecord) -> str:
    """Version only the source content and access state copied into retrieval."""

    content_hash = hashlib.sha256(
        private_source_projection_text(row).encode("utf-8")
    ).hexdigest()
    is_active = int(bool(row.is_active))
    if isinstance(row, (Matter, IpDocketRecord)):
        return f"{int(row.access_policy_version or 0)}:{is_active}:{content_hash}"
    return f"{is_active}:{content_hash}"


def normalize_private_projection_text(content: str) -> str:
    """Use the same bytes for stored text, content hashes and embedding reuse."""

    return " ".join(content.split())


def private_client_projection_text(
    *,
    name: str,
    client_type: str,
    kyc_status: str,
) -> str:
    return normalize_private_projection_text(
        f"Client {name}. Type {client_type}. KYC {kyc_status}."
    )


def private_matter_projection_text(
    *,
    matter_code: str,
    title: str,
    status: str,
    practice_area: str,
    court_name: str | None,
    forum_level: str,
    client_name: str | None,
    description: str | None,
) -> str:
    content = " ".join(
        value
        for value in (
            f"Matter {matter_code}: {title}.",
            f"Status {status}.",
            f"Practice area {practice_area}.",
            f"Forum {court_name or forum_level}.",
            f"Client {client_name}." if client_name else "",
            description or "",
        )
        if value
    )
    return normalize_private_projection_text(content)


def private_ip_docket_projection_text(
    *,
    title: str,
    record_type: str,
    status: str,
    primary_identifier: str | None,
) -> str:
    return normalize_private_projection_text(
        f"IP docket {title}. Type {record_type}. Status {status}. "
        f"Primary identifier {primary_identifier or 'not allocated'}."
    )


def private_source_projection_text(row: Client | Matter | IpDocketRecord) -> str:
    """Canonical text used by both indexing and source-currentness checks."""

    if isinstance(row, Client):
        return private_client_projection_text(
            name=row.name,
            client_type=row.client_type,
            kyc_status=row.kyc_status,
        )
    if isinstance(row, Matter):
        return private_matter_projection_text(
            matter_code=row.matter_code,
            title=row.title,
            status=row.status,
            practice_area=row.practice_area,
            court_name=row.court_name,
            forum_level=row.forum_level,
            client_name=row.client_name,
            description=row.description,
        )
    return private_ip_docket_projection_text(
        title=row.title,
        record_type=row.record_type,
        status=row.status,
        primary_identifier=row.primary_identifier,
    )


def _active_generation_statement(company_id: str):
    return select(PrivateIndexGeneration).where(
        PrivateIndexGeneration.company_id == company_id,
        PrivateIndexGeneration.state == "active",
    )


def _lock_private_company(session: Session, *, company_id: str) -> Company:
    """Serialize authority changes without blocking tenant foreign-key checks.

    Idempotency claims can hold Company KEY SHARE while waiting for a source
    parent. A lifecycle writer owns that parent before advancing private epochs;
    FOR UPDATE here would deadlock those two otherwise ordered transactions.
    NO KEY UPDATE remains exclusive against authority writers and deletion.
    """

    company = session.scalar(
        select(Company)
        .where(Company.id == company_id)
        .with_for_update(of=Company, key_share=True)
        .execution_options(populate_existing=True)
    )
    if company is None:
        raise PrivateRetrievalInvariantError("Private index company does not exist.")
    return company


def lock_private_authority_writer(session: Session, *, company_id: str) -> None:
    """Acquire the tenant authority fence before source or actor row locks."""

    _lock_private_company(session, company_id=company_id)


def ensure_active_private_generation(
    session: Session, *, company_id: str
) -> PrivateIndexGeneration:
    """Return the one active generation, creating an empty bootstrap safely."""

    rows = list(
        session.scalars(
            _active_generation_statement(company_id).execution_options(populate_existing=True)
        ).all()
    )
    if len(rows) > 1:
        raise PrivateRetrievalInvariantError("More than one private index generation is active.")
    if rows:
        return rows[0]
    _lock_private_company(session, company_id=company_id)
    row = session.scalar(
        _active_generation_statement(company_id).execution_options(populate_existing=True)
    )
    if row is not None:
        return row
    now = datetime.now(UTC)
    row = PrivateIndexGeneration(
        company_id=company_id,
        generation_number=1,
        state="active",
        access_policy_generation=1,
        tombstone_generation=0,
        expected_projection_count=0,
        verified_projection_count=0,
        verification_sha256=hashlib.sha256(b"").hexdigest(),
        verified_at=now,
        activated_at=now,
        created_at=now,
    )
    session.add(row)
    session.flush()
    return row


def create_shadow_private_generation(
    session: Session, *, company_id: str
) -> PrivateIndexGeneration:
    _lock_private_company(session, company_id=company_id)
    current = ensure_active_private_generation(session, company_id=company_id)
    open_generations = list(
        session.scalars(
            select(PrivateIndexGeneration)
            .where(
                PrivateIndexGeneration.company_id == company_id,
                PrivateIndexGeneration.state.in_(("active", "building", "ready")),
            )
            .order_by(PrivateIndexGeneration.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        ).all()
    )
    if any(row.state in {"building", "ready"} for row in open_generations):
        raise PrivateRetrievalConcurrencyError("A private shadow generation is already open.")
    max_generation_number = int(
        session.scalar(
            select(func.max(PrivateIndexGeneration.generation_number)).where(
                PrivateIndexGeneration.company_id == company_id
            )
        )
        or current.generation_number
    )
    row = PrivateIndexGeneration(
        company_id=company_id,
        generation_number=max_generation_number + 1,
        state="building",
        access_policy_generation=current.access_policy_generation,
        tombstone_generation=current.tombstone_generation,
        created_at=datetime.now(UTC),
    )
    session.add(row)
    session.flush()
    return row


def mark_private_generation_ready(
    session: Session,
    *,
    company_id: str,
    generation_id: str,
    expected_projection_count: int,
    expected_access_policy_generation: int | None = None,
    expected_tombstone_generation: int | None = None,
) -> PrivateIndexGeneration:
    """Verify a shadow generation under the tenant's canonical lock order.

    Access/tombstone events (including Matter disposal) lock the Company row
    before any active or shadow generation.  Readiness followed by activation
    runs in one transaction, so taking a generation lock first here inverted
    that order and could deadlock a lifecycle write.  Serialize on Company
    first everywhere a generation can transition.
    """

    _lock_private_company(session, company_id=company_id)
    row = session.scalar(
        select(PrivateIndexGeneration)
        .where(
            PrivateIndexGeneration.id == generation_id,
            PrivateIndexGeneration.company_id == company_id,
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if row is None or row.state != "building":
        raise PrivateRetrievalInvariantError("Only a building private generation can be verified.")
    if (
        expected_access_policy_generation is not None
        and row.access_policy_generation != expected_access_policy_generation
    ) or (
        expected_tombstone_generation is not None
        and row.tombstone_generation != expected_tombstone_generation
    ):
        raise PrivateRetrievalConcurrencyError(
            "A stale private rebuild cannot verify after an access or tombstone change."
        )
    projection_hashes = list(
        session.scalars(
            select(PrivateIndexProjection.content_sha256)
            .where(
                PrivateIndexProjection.company_id == company_id,
                PrivateIndexProjection.generation_id == generation_id,
                PrivateIndexProjection.is_tombstoned.is_(False),
            )
            .order_by(PrivateIndexProjection.id)
        ).all()
    )
    count = len(projection_hashes)
    if count != expected_projection_count:
        raise PrivateRetrievalInvariantError(
            "Private generation projection count does not match its verification manifest."
        )
    row.expected_projection_count = expected_projection_count
    row.verified_projection_count = count
    row.verification_sha256 = hashlib.sha256(
        "\n".join(projection_hashes).encode("ascii")
    ).hexdigest()
    row.verified_at = datetime.now(UTC)
    row.state = "ready"
    session.flush()
    return row


def activate_private_generation(
    session: Session,
    *,
    company_id: str,
    generation_id: str,
    expected_active_generation_id: str,
) -> PrivateIndexGeneration:
    _lock_private_company(session, company_id=company_id)
    generations = list(
        session.scalars(
            select(PrivateIndexGeneration)
            .where(
                PrivateIndexGeneration.company_id == company_id,
                or_(
                    PrivateIndexGeneration.state.in_(("active", "ready")),
                    PrivateIndexGeneration.id.in_((generation_id, expected_active_generation_id)),
                ),
            )
            .order_by(PrivateIndexGeneration.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        ).all()
    )
    current = next((row for row in generations if row.state == "active"), None)
    target = next((row for row in generations if row.id == generation_id), None)
    if current is None or current.id != expected_active_generation_id:
        raise PrivateRetrievalConcurrencyError("The active private generation changed.")
    if target is None or target.state != "ready" or target.verified_at is None:
        raise PrivateRetrievalConcurrencyError("The shadow private generation is not verified.")
    if (
        target.access_policy_generation < current.access_policy_generation
        or target.tombstone_generation < current.tombstone_generation
    ):
        raise PrivateRetrievalConcurrencyError(
            "A stale private generation cannot bypass access or tombstone changes."
        )
    pending = session.scalar(
        select(PrivateProjectionEvent.id)
        .where(
            PrivateProjectionEvent.company_id == company_id,
            PrivateProjectionEvent.status != "applied",
        )
        .limit(1)
    )
    if pending is not None:
        raise PrivateRetrievalConcurrencyError(
            "A private generation cannot activate while projection events are unresolved."
        )
    now = datetime.now(UTC)
    current.state = "retired"
    current.retired_at = now
    session.flush()
    target.state = "active"
    target.activated_at = now
    session.flush()
    invalidate_private_retrieval_cache(company_id=company_id)
    return target


def _typed_scope_values(scope: ProjectionScopeInput) -> dict[str, str | None]:
    values = {"client_id": None, "matter_id": None, "ip_docket_id": None}
    values[f"{scope.scope_type}_id"] = scope.scope_id
    return values


def _assert_projection_input(payload: PrivateProjectionInput) -> None:
    if not payload.scopes:
        raise PrivateRetrievalInvariantError("A private projection needs an ACL scope.")
    if payload.chunk_ordinal < 0:
        raise PrivateRetrievalInvariantError(
            "A private projection chunk ordinal cannot be negative."
        )
    if not payload.content.strip():
        raise PrivateRetrievalInvariantError("A live private projection cannot have blank content.")
    if payload.is_privileged or payload.confidentiality != "internal":
        raise PrivateRetrievalInvariantError(
            "Privileged or non-internal content is not eligible for private AI retrieval."
        )
    if payload.source_state not in {"active", "approved", "filed", "indexed"}:
        raise PrivateRetrievalInvariantError("The private projection source is not active.")
    if payload.approval_state not in {"not_required", "approved"}:
        raise PrivateRetrievalInvariantError("The private projection source is not approved.")
    if len({(scope.scope_type, scope.scope_id) for scope in payload.scopes}) != len(payload.scopes):
        raise PrivateRetrievalInvariantError("Private projection scopes must be unique.")


def upsert_private_projection(
    session: Session,
    *,
    company_id: str,
    generation_id: str,
    payload: PrivateProjectionInput,
    expected_access_policy_generation: int,
    expected_tombstone_generation: int,
) -> PrivateIndexProjection:
    """Write one chunk only under the security epochs that produced its payload."""

    _assert_projection_input(payload)
    generation = session.scalar(
        select(PrivateIndexGeneration)
        .where(
            PrivateIndexGeneration.id == generation_id,
            PrivateIndexGeneration.company_id == company_id,
            PrivateIndexGeneration.state.in_(("building", "active")),
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if generation is None:
        raise PrivateRetrievalInvariantError("Private generation is not writable.")
    if (
        generation.access_policy_generation != expected_access_policy_generation
        or generation.tombstone_generation != expected_tombstone_generation
    ):
        raise PrivateRetrievalConcurrencyError(STALE_PRIVATE_PROJECTION_WRITER_DETAIL)
    row = session.scalar(
        select(PrivateIndexProjection).where(
            PrivateIndexProjection.generation_id == generation_id,
            PrivateIndexProjection.source_type == payload.source_type,
            PrivateIndexProjection.source_id == payload.source_id,
            PrivateIndexProjection.source_version == payload.source_version,
            PrivateIndexProjection.chunk_ordinal == payload.chunk_ordinal,
        )
    )
    now = datetime.now(UTC)
    is_new = row is None
    if row is None:
        row = PrivateIndexProjection(
            company_id=company_id,
            generation_id=generation_id,
            source_type=payload.source_type,
            source_id=payload.source_id,
            source_version=payload.source_version,
            chunk_ordinal=payload.chunk_ordinal,
            created_at=now,
        )
        session.add(row)
    use_pgvector = has_private_projection_pgvector(session)
    store_in_pgvector = (
        use_pgvector
        and payload.embedding is not None
        and len(payload.embedding) == PRIVATE_PGVECTOR_DIMENSIONS
    )
    _apply_private_projection_payload(
        row,
        payload=payload,
        generation=generation,
        now=now,
        store_in_pgvector=store_in_pgvector,
    )
    session.flush()
    if store_in_pgvector and payload.embedding is not None:
        _apply_private_pgvector_batch(session, rows=[(row.id, payload.embedding)])
    elif not is_new and use_pgvector:
        session.execute(
            text(
                "UPDATE private_index_projections "
                "SET embedding_vector = NULL "
                "WHERE id = :id"
            ),
            {"id": row.id},
        )
    session.execute(
        delete(PrivateIndexProjectionScope).where(
            PrivateIndexProjectionScope.company_id == company_id,
            PrivateIndexProjectionScope.projection_id == row.id,
        )
    )
    session.add_all(_projection_scope_rows(row=row, payload=payload, now=now))
    session.flush()
    invalidate_private_retrieval_cache(company_id=company_id)
    return row


def _apply_private_projection_payload(
    row: PrivateIndexProjection,
    *,
    payload: PrivateProjectionInput,
    generation: PrivateIndexGeneration,
    now: datetime,
    store_in_pgvector: bool = False,
) -> None:
    content = normalize_private_projection_text(payload.content)
    encoded_embedding = (
        None
        if store_in_pgvector or payload.embedding is None
        else json.dumps(list(payload.embedding), separators=(",", ":"))
    )
    row.label = payload.label.strip()[:255]
    row.content_text = content
    row.content_sha256 = hashlib.sha256(content.encode("utf-8")).hexdigest()
    row.confidentiality = payload.confidentiality
    row.is_privileged = payload.is_privileged
    row.source_state = payload.source_state
    row.approval_state = payload.approval_state
    row.access_policy_version = max(scope.access_policy_version for scope in payload.scopes)
    row.access_policy_generation = generation.access_policy_generation
    row.tombstone_generation = generation.tombstone_generation
    row.embedding_model = payload.embedding_model
    row.embedding_version = payload.embedding_version
    row.embedding_dimensions = len(payload.embedding) if payload.embedding is not None else None
    row.embedding_json = encoded_embedding
    row.is_tombstoned = False
    row.tombstoned_at = None
    row.tombstone_reason = None
    row.updated_at = now


def _projection_scope_rows(
    *,
    row: PrivateIndexProjection,
    payload: PrivateProjectionInput,
    now: datetime,
) -> list[PrivateIndexProjectionScope]:
    return [
        PrivateIndexProjectionScope(
            company_id=row.company_id,
            projection_id=row.id,
            scope_type=scope.scope_type,
            scope_id=scope.scope_id,
            access_policy_version=scope.access_policy_version,
            created_at=now,
            **_typed_scope_values(scope),
        )
        for scope in payload.scopes
    ]


def _lock_projection_scope_parents(
    session: Session,
    *,
    company_id: str,
    payloads: Sequence[PrivateProjectionInput],
) -> None:
    """Take bounded FK parent locks before the generation write fence.

    PostgreSQL validates each projection-scope foreign key with a ``KEY SHARE``
    lock.  If the generation is locked first, an interactive lifecycle writer
    that already owns the Matter/IP row can form a cycle while it advances the
    private generation epoch.  Acquire the exact, bounded scope parents in a
    stable order before touching the generation so the interactive writer can
    always finish and the later epoch check can reject this stale batch.
    """

    scope_models = {
        "client": Client,
        "matter": Matter,
        "ip_docket": IpDocketRecord,
    }
    for scope_type in ("client", "matter", "ip_docket"):
        scope_ids = sorted(
            {
                scope.scope_id
                for payload in payloads
                for scope in payload.scopes
                if scope.scope_type == scope_type
            }
        )
        if not scope_ids:
            continue
        model = scope_models[scope_type]
        locked_ids = tuple(
            session.scalars(
                select(model.id)
                .where(
                    model.company_id == company_id,
                    model.id.in_(scope_ids),
                )
                .order_by(model.id)
                .with_for_update(read=True, key_share=True)
            ).all()
        )
        if locked_ids != tuple(scope_ids):
            raise PrivateRetrievalConcurrencyError(STALE_PRIVATE_PROJECTION_WRITER_DETAIL)


def insert_private_projection_batch(
    session: Session,
    *,
    company_id: str,
    generation_id: str,
    payloads: Sequence[PrivateProjectionInput],
    expected_access_policy_generation: int,
    expected_tombstone_generation: int,
) -> tuple[PrivateIndexProjection, ...]:
    """Insert one fresh shadow batch under a single epoch fence.

    Rebuild shadows are write-once. Batching removes per-projection generation
    locks, existence reads, scope deletes, flushes and cache invalidations while
    preserving the same fail-closed epoch check at every commit boundary.
    """

    batch = tuple(payloads)
    if not batch:
        return ()
    for payload in batch:
        _assert_projection_input(payload)
    keys = {
        (
            payload.source_type,
            payload.source_id,
            payload.source_version,
            payload.chunk_ordinal,
        )
        for payload in batch
    }
    if len(keys) != len(batch):
        raise PrivateRetrievalInvariantError(
            "A private projection rebuild batch contains duplicate source chunks."
        )

    _lock_projection_scope_parents(
        session,
        company_id=company_id,
        payloads=batch,
    )
    generation = session.scalar(
        select(PrivateIndexGeneration)
        .where(
            PrivateIndexGeneration.id == generation_id,
            PrivateIndexGeneration.company_id == company_id,
            PrivateIndexGeneration.state == "building",
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if generation is None:
        raise PrivateRetrievalInvariantError("Private generation is not writable.")
    if (
        generation.access_policy_generation != expected_access_policy_generation
        or generation.tombstone_generation != expected_tombstone_generation
    ):
        raise PrivateRetrievalConcurrencyError(STALE_PRIVATE_PROJECTION_WRITER_DETAIL)

    projection_table = PrivateIndexProjection.__table__
    scope_table = PrivateIndexProjectionScope.__table__
    projection_columns = tuple(column.name for column in projection_table.columns)
    scope_columns = tuple(column.name for column in scope_table.columns)
    now = datetime.now(UTC)
    use_pgvector = has_private_projection_pgvector(session)
    rows: list[PrivateIndexProjection] = []
    projection_values: list[dict[str, object]] = []
    pgvector_rows: list[tuple[str, Sequence[float]]] = []
    scope_values: list[dict[str, object]] = []
    for payload in batch:
        row_id = str(uuid4())
        row = PrivateIndexProjection(
            id=row_id,
            company_id=company_id,
            generation_id=generation_id,
            source_type=payload.source_type,
            source_id=payload.source_id,
            source_version=payload.source_version,
            chunk_ordinal=payload.chunk_ordinal,
            created_at=now,
        )
        store_in_pgvector = (
            use_pgvector
            and payload.embedding is not None
            and len(payload.embedding) == PRIVATE_PGVECTOR_DIMENSIONS
        )
        _apply_private_projection_payload(
            row,
            payload=payload,
            generation=generation,
            now=now,
            store_in_pgvector=store_in_pgvector,
        )
        rows.append(row)
        projection_values.append({name: getattr(row, name) for name in projection_columns})
        if store_in_pgvector and payload.embedding is not None:
            pgvector_rows.append((row_id, payload.embedding))
        for scope_row in _projection_scope_rows(row=row, payload=payload, now=now):
            scope_row.id = str(uuid4())
            scope_values.append({name: getattr(scope_row, name) for name in scope_columns})

    # Issue one multi-row INSERT per bounded chunk instead of psycopg3
    # executemany's per-row INSERT execution while keeping the exact batch,
    # parent lock order, and epoch fence invariants unchanged.
    for offset in range(0, len(projection_values), 250):
        session.execute(insert(projection_table).values(projection_values[offset : offset + 250]))
    if pgvector_rows:
        _apply_private_pgvector_batch(session, rows=pgvector_rows)
    for offset in range(0, len(scope_values), 250):
        session.execute(insert(scope_table).values(scope_values[offset : offset + 250]))
    invalidate_private_retrieval_cache(company_id=company_id)
    return tuple(rows)


def _refreshed_context(
    session: Session,
    *,
    context: SessionContext,
    required_capability: str,
) -> SessionContext | None:
    membership = session.scalar(
        select(CompanyMembership).where(
            CompanyMembership.id == context.membership.id,
            CompanyMembership.company_id == context.company.id,
            CompanyMembership.is_active.is_(True),
        )
    )
    company = session.scalar(
        select(Company).where(Company.id == context.company.id, Company.is_active.is_(True))
    )
    user = session.scalar(select(User).where(User.id == context.user.id, User.is_active.is_(True)))
    if (
        membership is None
        or company is None
        or user is None
        or membership.user_id != user.id
        or not membership_has_capability(session, membership, required_capability)
    ):
        return None
    return SessionContext(
        company=company,
        membership=membership,
        user=user,
        token_issued_at=context.token_issued_at,
    )


def capture_private_retrieval_fence(
    session: Session,
    *,
    context: SessionContext,
    required_capability: str = "ai:generate",
    require_activation: bool = False,
) -> PrivateRetrievalFence | None:
    """Capture the exact active generation and actor boundary for later delivery."""

    current = _refreshed_context(
        session,
        context=context,
        required_capability=required_capability,
    )
    if current is None:
        return None
    generation = session.scalar(_active_generation_statement(current.company.id))
    if generation is None:
        return None
    return PrivateRetrievalFence(
        company_id=current.company.id,
        membership_id=current.membership.id,
        user_id=current.user.id,
        generation_id=generation.id,
        access_policy_generation=generation.access_policy_generation,
        tombstone_generation=generation.tombstone_generation,
        required_capability=required_capability,
        activation_required=require_activation,
    )


def _private_delivery_context(
    session: Session,
    *,
    fence: PrivateRetrievalFence,
) -> tuple[SessionContext, PrivateIndexGeneration] | None:
    """Reopen an asynchronous delivery only at its exact current security epochs."""

    actor = session.execute(
        select(Company, CompanyMembership, User)
        .join(
            CompanyMembership,
            and_(
                CompanyMembership.company_id == Company.id,
                CompanyMembership.id == fence.membership_id,
                CompanyMembership.user_id == fence.user_id,
                CompanyMembership.is_active.is_(True),
            ),
        )
        .join(
            User,
            and_(
                User.id == CompanyMembership.user_id,
                User.id == fence.user_id,
                User.is_active.is_(True),
            ),
        )
        .where(
            Company.id == fence.company_id,
            Company.is_active.is_(True),
        )
    ).one_or_none()
    if actor is None:
        return None
    company, membership, user = actor
    if not membership_has_capability(session, membership, fence.required_capability):
        return None
    generation = session.scalar(
        _active_generation_statement(fence.company_id).where(
            PrivateIndexGeneration.id == fence.generation_id,
            PrivateIndexGeneration.access_policy_generation == fence.access_policy_generation,
            PrivateIndexGeneration.tombstone_generation == fence.tombstone_generation,
        )
    )
    if generation is None:
        return None
    current = SessionContext(
        company=company,
        membership=membership,
        user=user,
    )
    if fence.activation_required:
        activation = private_retrieval_activation(session, context=current)
        if not activation.available:
            return None
    return current, generation


def _authorized_projection_ids_statement(
    session: Session,
    *,
    context: SessionContext,
    generation: PrivateIndexGeneration,
):
    has_ip_read = membership_has_capability(session, context.membership, "ip:read")
    visible_matter_ids = select(Matter.id).where(
        Matter.company_id == context.company.id,
        Matter.is_active.is_(True),
        visible_matters_filter(session, context=context),
    )
    visible_docket_ids = (
        select(IpDocketRecord.id).where(
            IpDocketRecord.company_id == context.company.id,
            general_ip_disclosure_filter(),
            IpDocketRecord.is_active.is_(True),
            visible_ip_dockets_filter(session, context=context),
        )
        if has_ip_read
        else select(IpDocketRecord.id).where(false())
    )
    active_client_ids = select(Client.id).where(
        Client.company_id == context.company.id,
        Client.is_active.is_(True),
        visible_clients_filter(session, context=context),
    )
    invalid_scope = exists(
        select(PrivateIndexProjectionScope.id).where(
            PrivateIndexProjectionScope.company_id == context.company.id,
            PrivateIndexProjectionScope.projection_id == PrivateIndexProjection.id,
            or_(
                and_(
                    PrivateIndexProjectionScope.scope_type == "client",
                    PrivateIndexProjectionScope.client_id.not_in(active_client_ids),
                ),
                and_(
                    PrivateIndexProjectionScope.scope_type == "matter",
                    or_(
                        PrivateIndexProjectionScope.matter_id.not_in(visible_matter_ids),
                        exists(
                            select(Matter.id).where(
                                Matter.id == PrivateIndexProjectionScope.matter_id,
                                Matter.company_id == context.company.id,
                                Matter.access_policy_version
                                != PrivateIndexProjectionScope.access_policy_version,
                            )
                        ),
                    ),
                ),
                and_(
                    PrivateIndexProjectionScope.scope_type == "ip_docket",
                    or_(
                        PrivateIndexProjectionScope.ip_docket_id.not_in(visible_docket_ids),
                        exists(
                            select(IpDocketRecord.id).where(
                                IpDocketRecord.id == PrivateIndexProjectionScope.ip_docket_id,
                                IpDocketRecord.company_id == context.company.id,
                                IpDocketRecord.access_policy_version
                                != PrivateIndexProjectionScope.access_policy_version,
                            )
                        ),
                    ),
                ),
            ),
        )
    )
    has_scope = exists(
        select(PrivateIndexProjectionScope.id).where(
            PrivateIndexProjectionScope.company_id == context.company.id,
            PrivateIndexProjectionScope.projection_id == PrivateIndexProjection.id,
        )
    )
    clauses = [
        PrivateIndexProjection.company_id == context.company.id,
        PrivateIndexProjection.generation_id == generation.id,
        PrivateIndexProjection.is_tombstoned.is_(False),
        PrivateIndexProjection.is_privileged.is_(False),
        PrivateIndexProjection.confidentiality == "internal",
        PrivateIndexProjection.source_state.in_(("active", "approved", "filed", "indexed")),
        PrivateIndexProjection.approval_state.in_(("not_required", "approved")),
        has_scope,
        not_(invalid_scope),
    ]
    if not has_ip_read:
        clauses.append(PrivateIndexProjection.source_type.notin_(("ip_docket", "ip_document")))
    return select(PrivateIndexProjection.id).where(*clauses)


def _query_terms(query: str) -> tuple[str, ...]:
    raw_terms: list[str] = []
    filtered_terms: list[str] = []
    seen_raw: set[str] = set()
    for term in _TERM_RE.findall(query.casefold()):
        if len(term) < 2 or term in seen_raw:
            continue
        seen_raw.add(term)
        if len(raw_terms) < MAX_QUERY_TERMS:
            raw_terms.append(term)
        if term not in _QUERY_STOPWORDS:
            filtered_terms.append(term)
            if len(filtered_terms) == MAX_QUERY_TERMS:
                break
    if filtered_terms:
        return tuple(filtered_terms)
    return tuple(raw_terms)


def prefilter_private_projection_ids(
    session: Session,
    *,
    context: SessionContext,
    query: str,
    source_types: set[PrivateSourceType] | None = None,
    filters: dict[str, object] | None = None,
    query_embedding: Sequence[float] | None = None,
    required_capability: str = "ai:generate",
    require_lexical_match: bool | None = None,
    limit: int = MAX_PREFILTER_CANDIDATES,
) -> tuple[str, ...]:
    """Return only SQL-prefiltered IDs; callers must still hydrate/reauthorize."""

    current_context = _refreshed_context(
        session,
        context=context,
        required_capability=required_capability,
    )
    if current_context is None:
        return ()
    generation = session.scalar(_active_generation_statement(context.company.id))
    if generation is None:
        return ()
    statement = _authorized_projection_ids_statement(
        session,
        context=current_context,
        generation=generation,
    )
    if source_types:
        statement = statement.where(PrivateIndexProjection.source_type.in_(source_types))
    normalized_filters = filters or {}
    supported_filters = {
        "client_id",
        "matter_id",
        "ip_docket_id",
        "document_id",
        "source_id",
        "source_version",
        "scope_ids",
        "source_refs",
    }
    unknown_filters = set(normalized_filters) - supported_filters
    if unknown_filters:
        raise PrivateRetrievalInvariantError(
            f"Unsupported private retrieval filters: {sorted(unknown_filters)}"
        )
    for key in ("client_id", "matter_id", "ip_docket_id"):
        value = normalized_filters.get(key)
        if value is None:
            continue
        if not isinstance(value, str) or not value.strip():
            raise PrivateRetrievalInvariantError(
                f"Private retrieval filter {key!r} must be one non-empty identifier."
            )
        scope_type = key.removesuffix("_id")
        statement = statement.where(
            exists(
                select(PrivateIndexProjectionScope.id).where(
                    PrivateIndexProjectionScope.company_id == context.company.id,
                    PrivateIndexProjectionScope.projection_id == PrivateIndexProjection.id,
                    PrivateIndexProjectionScope.scope_type == scope_type,
                    PrivateIndexProjectionScope.scope_id == value,
                )
            )
        )
    selection_predicates = []
    requested_scopes = normalized_filters.get("scope_ids")
    if requested_scopes is not None:
        if not isinstance(requested_scopes, dict) or not requested_scopes:
            raise PrivateRetrievalInvariantError(
                "Private retrieval scope_ids must be a non-empty mapping."
            )
        scope_predicates = []
        for scope_type, raw_ids in sorted(requested_scopes.items()):
            if scope_type not in {"client", "matter", "ip_docket"}:
                raise PrivateRetrievalInvariantError(
                    f"Unsupported private retrieval scope type: {scope_type!r}"
                )
            if not isinstance(raw_ids, (list, tuple, set)):
                raise PrivateRetrievalInvariantError(
                    "Private retrieval scoped identifiers must be a bounded collection."
                )
            scope_ids = tuple(
                sorted(
                    {value.strip() for value in raw_ids if isinstance(value, str) and value.strip()}
                )
            )
            if not scope_ids or len(scope_ids) > 24 or len(scope_ids) != len(raw_ids):
                raise PrivateRetrievalInvariantError(
                    "Private retrieval accepts 1 to 24 unique non-empty scope identifiers."
                )
            scope_predicates.append(
                exists(
                    select(PrivateIndexProjectionScope.id).where(
                        PrivateIndexProjectionScope.company_id == context.company.id,
                        PrivateIndexProjectionScope.projection_id == PrivateIndexProjection.id,
                        PrivateIndexProjectionScope.scope_type == scope_type,
                        PrivateIndexProjectionScope.scope_id.in_(scope_ids),
                    )
                )
            )
        selection_predicates.extend(scope_predicates)
    requested_sources = normalized_filters.get("source_refs")
    if requested_sources is not None:
        if not isinstance(requested_sources, dict) or not requested_sources:
            raise PrivateRetrievalInvariantError(
                "Private retrieval source_refs must be a non-empty mapping."
            )
        source_predicates = []
        for source_type, raw_ids in sorted(requested_sources.items()):
            if source_type not in {
                "client",
                "matter",
                "matter_document",
                "ip_docket",
                "ip_document",
            }:
                raise PrivateRetrievalInvariantError(
                    f"Unsupported private retrieval source type: {source_type!r}"
                )
            if not isinstance(raw_ids, (list, tuple, set)):
                raise PrivateRetrievalInvariantError(
                    "Private retrieval source identifiers must be a bounded collection."
                )
            source_ids = tuple(
                sorted(
                    {value.strip() for value in raw_ids if isinstance(value, str) and value.strip()}
                )
            )
            if not source_ids or len(source_ids) > 24 or len(source_ids) != len(raw_ids):
                raise PrivateRetrievalInvariantError(
                    "Private retrieval accepts 1 to 24 unique non-empty source identifiers."
                )
            source_predicates.append(
                and_(
                    PrivateIndexProjection.source_type == source_type,
                    PrivateIndexProjection.source_id.in_(source_ids),
                )
            )
        selection_predicates.extend(source_predicates)
    if selection_predicates:
        statement = statement.where(or_(*selection_predicates))
    document_id = normalized_filters.get("document_id")
    if document_id is not None:
        if not isinstance(document_id, str) or not document_id.strip():
            raise PrivateRetrievalInvariantError(
                "Private retrieval document_id must be one non-empty identifier."
            )
        statement = statement.where(
            PrivateIndexProjection.source_type.in_(("matter_document", "ip_document")),
            PrivateIndexProjection.source_id == document_id,
        )
    for key, column in (
        ("source_id", PrivateIndexProjection.source_id),
        ("source_version", PrivateIndexProjection.source_version),
    ):
        value = normalized_filters.get(key)
        if value is None:
            continue
        if not isinstance(value, str) or not value.strip():
            raise PrivateRetrievalInvariantError(
                f"Private retrieval filter {key!r} must be one non-empty value."
            )
        statement = statement.where(column == value)
    effective_require_lexical = (
        query_embedding is None if require_lexical_match is None else require_lexical_match
    )
    terms = _query_terms(query)
    if effective_require_lexical and not terms:
        # A punctuation-only or one-character query must not degrade into a
        # newest-row listing of otherwise private content.
        return ()
    bounded = max(1, min(limit, MAX_PREFILTER_CANDIDATES))
    order_by = (
        PrivateIndexProjection.updated_at.desc(),
        PrivateIndexProjection.id,
    )

    def _lexical_candidates(cap: int) -> tuple[str, ...]:
        lowered = func.lower(PrivateIndexProjection.content_text)
        lowered_label = func.lower(PrivateIndexProjection.label)

        def _term_clause(term: str):
            return or_(lowered.contains(term), lowered_label.contains(term))

        all_term_ids: tuple[str, ...] = ()
        if len(terms) > 1:
            all_term_ids = tuple(
                session.scalars(
                    statement.where(and_(*(_term_clause(term) for term in terms)))
                    .order_by(*order_by)
                    .limit(cap)
                ).all()
            )
            if len(all_term_ids) >= cap:
                return all_term_ids[:cap]
        any_term_ids = tuple(
            session.scalars(
                statement.where(or_(*(_term_clause(term) for term in terms)))
                .order_by(*order_by)
                .limit(cap)
            ).all()
        )
        if not all_term_ids:
            return any_term_ids
        return tuple(dict.fromkeys((*all_term_ids, *any_term_ids)))[:cap]

    if terms and effective_require_lexical:
        return _lexical_candidates(bounded)

    vector_ids: tuple[str, ...] = ()
    if (
        query_embedding is not None
        and len(query_embedding) == PRIVATE_PGVECTOR_DIMENSIONS
        and has_private_projection_pgvector(session)
    ):
        vector_cap = max(1, bounded // 2) if terms else bounded
        vec_col = _PG_PRIVATE_PROJECTION_EMBEDDING_VECTOR
        distance = vec_col.op("<=>", return_type=Float)(
            cast(literal(_encode_pgvector(query_embedding)), _PostgresVector())
        )
        # Keep hnsw.ef_search aligned with MAX_PREFILTER_CANDIDATES and
        # CaseOpsSession's read-proven allowlist.
        session.execute(text(f"SET LOCAL hnsw.ef_search = {_PRIVATE_PGVECTOR_HNSW_EF_SEARCH}"))
        vector_stmt = (
            statement.where(
                PrivateIndexProjection.is_tombstoned == false(),
                vec_col.is_not(None),
            )
            .order_by(distance)
            .limit(vector_cap)
        )
        vector_ids = tuple(session.scalars(vector_stmt).all())

    if terms and not effective_require_lexical:
        # Hybrid vector + lexical + recency candidate union: preserves HNSW
        # semantic recall, prevents older lexically matching rows beyond the
        # newest 200 projections from becoming invisible, and retains recency
        # slots for legacy/SQLite rows without pgvector embeddings.
        lexical_cap = max(1, bounded // 3) if vector_ids else max(1, bounded // 2)
        lexical_ids = _lexical_candidates(lexical_cap)
        recent_ids = tuple(
            session.scalars(statement.order_by(*order_by).limit(bounded)).all()
        )
        return tuple(dict.fromkeys((*vector_ids, *lexical_ids, *recent_ids)))[:bounded]
    recent_ids = tuple(session.scalars(statement.order_by(*order_by).limit(bounded)).all())
    if vector_ids:
        return tuple(dict.fromkeys((*vector_ids, *recent_ids)))[:bounded]
    return recent_ids


def _cosine_similarity(left: Sequence[float], right: Sequence[float]) -> float:
    if not left or len(left) != len(right):
        return 0.0
    denominator = math.sqrt(sum(value * value for value in left)) * math.sqrt(
        sum(value * value for value in right)
    )
    if denominator == 0:
        return 0.0
    return sum(a * b for a, b in zip(left, right, strict=True)) / denominator


def _source_versions_still_current(
    session: Session,
    *,
    context: SessionContext,
    projections: list[PrivateIndexProjection],
) -> set[str]:
    allowed: set[str] = set()
    grouped: dict[str, set[str]] = {}
    for row in projections:
        grouped.setdefault(row.source_type, set()).add(row.source_id)

    client_ids = grouped.get("client", set())
    if client_ids:
        for row in session.scalars(
            select(Client).where(
                Client.company_id == context.company.id,
                Client.id.in_(client_ids),
                Client.is_active.is_(True),
                visible_clients_filter(session, context=context),
            )
        ).all():
            expected_content_hash = hashlib.sha256(
                private_source_projection_text(row).encode("utf-8")
            ).hexdigest()
            allowed.update(
                item.id
                for item in projections
                if item.source_type == "client"
                and item.source_id == row.id
                and item.content_sha256 == expected_content_hash
            )

    matter_ids = grouped.get("matter", set())
    if matter_ids:
        for row in session.scalars(
            select(Matter).where(
                Matter.company_id == context.company.id,
                Matter.id.in_(matter_ids),
                Matter.is_active.is_(True),
                visible_matters_filter(session, context=context),
            )
        ).all():
            expected_content_hash = hashlib.sha256(
                private_source_projection_text(row).encode("utf-8")
            ).hexdigest()
            allowed.update(
                item.id
                for item in projections
                if item.source_type == "matter"
                and item.source_id == row.id
                and item.content_sha256 == expected_content_hash
            )

    attachment_ids = grouped.get("matter_document", set())
    if attachment_ids:
        for attachment, _matter in session.execute(
            select(MatterAttachment, Matter)
            .join(Matter, Matter.id == MatterAttachment.matter_id)
            .where(
                Matter.company_id == context.company.id,
                Matter.is_active.is_(True),
                MatterAttachment.processing_status == "indexed",
                MatterAttachment.id.in_(attachment_ids),
                visible_matters_filter(session, context=context),
            )
        ).all():
            allowed.update(
                item.id
                for item in projections
                if item.source_type == "matter_document"
                and item.source_id == attachment.id
                and item.source_version == attachment.sha256_hex
            )

    docket_ids = grouped.get("ip_docket", set())
    if docket_ids:
        for row in session.scalars(
            select(IpDocketRecord).where(
                IpDocketRecord.company_id == context.company.id,
                IpDocketRecord.id.in_(docket_ids),
                IpDocketRecord.is_active.is_(True),
                general_ip_disclosure_filter(),
                visible_ip_dockets_filter(session, context=context),
            )
        ).all():
            expected_content_hash = hashlib.sha256(
                private_source_projection_text(row).encode("utf-8")
            ).hexdigest()
            allowed.update(
                item.id
                for item in projections
                if item.source_type == "ip_docket"
                and item.source_id == row.id
                and item.content_sha256 == expected_content_hash
            )

    document_ids = grouped.get("ip_document", set())
    if document_ids:
        policies = get_ip_document_policies(
            session,
            context=context,
            document_ids=document_ids,
        )
        current_versions = dict(
            session.execute(
                select(IpDocument.id, IpDocument.current_version).where(
                    IpDocument.company_id == context.company.id,
                    IpDocument.id.in_(set(policies)),
                )
            ).all()
        )
        allowed.update(
            item.id
            for item in projections
            if item.source_type == "ip_document"
            and item.source_id in policies
            and policies[item.source_id].ai_retrieval_allowed
            and item.source_version == str(current_versions[item.source_id])
        )
    return allowed


def _current_authorized_projection_rows(
    session: Session,
    *,
    context: SessionContext,
    generation: PrivateIndexGeneration,
    projection_ids: Iterable[str],
) -> tuple[PrivateIndexProjection, ...]:
    ids = tuple(dict.fromkeys(projection_ids))[:MAX_PREFILTER_CANDIDATES]
    if not ids:
        return ()
    authorized_ids = set(
        session.scalars(
            _authorized_projection_ids_statement(
                session,
                context=context,
                generation=generation,
            ).where(PrivateIndexProjection.id.in_(ids))
        ).all()
    )
    if not authorized_ids:
        return ()
    rows = list(
        session.scalars(
            select(PrivateIndexProjection).where(
                PrivateIndexProjection.company_id == context.company.id,
                PrivateIndexProjection.generation_id == generation.id,
                PrivateIndexProjection.id.in_(authorized_ids),
            )
        ).all()
    )
    current_source_ids = _source_versions_still_current(
        session,
        context=context,
        projections=rows,
    )
    by_id = {
        row.id: row for row in rows if row.id in authorized_ids and row.id in current_source_ids
    }
    return tuple(by_id[row_id] for row_id in ids if row_id in by_id)


def _rank_authorized_projections(
    session: Session,
    *,
    rows: tuple[PrivateIndexProjection, ...],
    query: str,
    query_embedding: Sequence[float] | None,
    limit: int,
) -> tuple[HydratedPrivateResult, ...]:
    pg_similarities: dict[str, float] = {}
    if (
        rows
        and query_embedding is not None
        and len(query_embedding) == PRIVATE_PGVECTOR_DIMENSIONS
        and has_private_projection_pgvector(session)
    ):
        vec_col = _PG_PRIVATE_PROJECTION_EMBEDDING_VECTOR
        distance = vec_col.op("<=>", return_type=Float)(
            cast(literal(_encode_pgvector(query_embedding)), _PostgresVector())
        )
        sim_rows = session.execute(
            select(
                PrivateIndexProjection.id,
                (literal(1.0) - distance).label("similarity"),
            ).where(
                PrivateIndexProjection.id.in_([row.id for row in rows]),
                vec_col.is_not(None),
            )
        ).all()
        pg_similarities = {
            str(sim_row.id): float(sim_row.similarity)
            for sim_row in sim_rows
            if getattr(sim_row, "similarity", None) is not None
        }

    terms = _query_terms(query)
    ranked: list[tuple[float, PrivateIndexProjection]] = []
    for row in rows:
        lowered = f"{row.label} {row.content_text}".casefold()
        lexical = sum(lowered.count(term) for term in terms) / max(1, len(terms))
        vector = 0.0
        if query_embedding is not None:
            if row.id in pg_similarities:
                vector = pg_similarities[row.id]
            elif row.embedding_json:
                try:
                    embedding = tuple(float(value) for value in json.loads(row.embedding_json))
                except (TypeError, ValueError, json.JSONDecodeError):
                    embedding = ()
                vector = _cosine_similarity(tuple(query_embedding), embedding)
        ranked.append((lexical + vector, row))
    ranked.sort(key=lambda item: (-item[0], item[1].id))
    bounded = max(1, min(limit, MAX_PRIVATE_RESULTS))
    return tuple(
        HydratedPrivateResult(
            projection_id=row.id,
            source_type=row.source_type,
            source_id=row.source_id,
            source_version=row.source_version,
            label=row.label,
            content=row.content_text,
            score=score,
        )
        for score, row in ranked[:bounded]
    )


def hydrate_private_projection_results(
    session: Session,
    *,
    context: SessionContext,
    projection_ids: Iterable[str],
    query: str,
    query_embedding: Sequence[float] | None = None,
    required_capability: str = "ai:generate",
    limit: int = MAX_PRIVATE_RESULTS,
) -> tuple[HydratedPrivateResult, ...]:
    """Reauthorize candidates and expose no metadata for stale/revoked rows."""

    ids = tuple(dict.fromkeys(projection_ids))[:MAX_PREFILTER_CANDIDATES]
    if not ids:
        return ()
    current_context = _refreshed_context(
        session,
        context=context,
        required_capability=required_capability,
    )
    if current_context is None:
        return ()
    generation = session.scalar(_active_generation_statement(context.company.id))
    if generation is None:
        return ()
    rows = _current_authorized_projection_rows(
        session,
        context=current_context,
        generation=generation,
        projection_ids=ids,
    )
    return _rank_authorized_projections(
        session,
        rows=rows,
        query=query,
        query_embedding=query_embedding,
        limit=limit,
    )


def private_retrieval_cache_key(
    *,
    company_id: str,
    membership_id: str,
    generation_id: str,
    access_policy_generation: int,
    tombstone_generation: int,
    query: str,
    source_types: set[str] | None,
    filters: dict[str, object] | None,
    locale: str,
    required_capability: str = "ai:generate",
    query_embedding_sha256: str | None = None,
    require_lexical_match: bool | None = None,
) -> str:
    payload_dict: dict[str, object] = {
        "company_id": company_id,
        "membership_id": membership_id,
        "required_capability": required_capability,
        "generation_id": generation_id,
        "access_policy_generation": access_policy_generation,
        "tombstone_generation": tombstone_generation,
        "query_sha256": hashlib.sha256(query.encode("utf-8")).hexdigest(),
        "source_types": sorted(source_types or ()),
        "filters": filters or {},
        "locale": locale.casefold(),
    }
    if query_embedding_sha256 is not None:
        payload_dict["query_embedding_sha256"] = query_embedding_sha256
    if require_lexical_match is not None:
        payload_dict["require_lexical_match"] = bool(require_lexical_match)
    material = json.dumps(
        payload_dict,
        sort_keys=True,
        separators=(",", ":"),
        default=str,
    )
    return f"private:{company_id}:{hashlib.sha256(material.encode('utf-8')).hexdigest()}"


def invalidate_private_retrieval_cache(*, company_id: str) -> None:
    prefix = f"private:{company_id}:"
    with _CACHE_LOCK:
        for key in tuple(_CANDIDATE_CACHE):
            if key.startswith(prefix):
                _CANDIDATE_CACHE.pop(key, None)


def retrieve_private_content(
    session: Session,
    *,
    context: SessionContext,
    query: str,
    source_types: set[PrivateSourceType] | None = None,
    filters: dict[str, object] | None = None,
    locale: str = "en-IN",
    query_embedding: Sequence[float] | None = None,
    required_capability: str = "ai:generate",
    require_activation: bool = False,
    require_lexical_match: bool | None = None,
    limit: int = MAX_PRIVATE_RESULTS,
) -> tuple[HydratedPrivateResult, ...]:
    fence = capture_private_retrieval_fence(
        session,
        context=context,
        required_capability=required_capability,
        require_activation=require_activation,
    )
    if fence is None:
        return ()
    query_embedding_sha256 = (
        hashlib.sha256(_encode_pgvector(query_embedding).encode("ascii")).hexdigest()
        if query_embedding is not None
        else None
    )
    effective_require_lexical = (
        query_embedding is None if require_lexical_match is None else bool(require_lexical_match)
    )
    key = private_retrieval_cache_key(
        company_id=context.company.id,
        membership_id=context.membership.id,
        generation_id=fence.generation_id,
        access_policy_generation=fence.access_policy_generation,
        tombstone_generation=fence.tombstone_generation,
        query=query,
        source_types=set(source_types or ()),
        filters=filters,
        locale=locale,
        required_capability=required_capability,
        query_embedding_sha256=query_embedding_sha256,
        require_lexical_match=require_lexical_match,
    )
    now = datetime.now(UTC)
    with _CACHE_LOCK:
        cached = _CANDIDATE_CACHE.get(key)
        if cached is not None and now - cached[0] <= _CACHE_TTL:
            candidate_ids = cached[1]
            _CANDIDATE_CACHE.move_to_end(key)
        else:
            if cached is not None:
                _CANDIDATE_CACHE.pop(key, None)
            candidate_ids = ()
    if not candidate_ids:
        candidate_ids = prefilter_private_projection_ids(
            session,
            context=context,
            query=query,
            source_types=source_types,
            filters=filters,
            query_embedding=query_embedding,
            required_capability=required_capability,
            require_lexical_match=effective_require_lexical,
        )
        with _CACHE_LOCK:
            _CANDIDATE_CACHE[key] = (now, candidate_ids)
            _CANDIDATE_CACHE.move_to_end(key)
            while len(_CANDIDATE_CACHE) > _CACHE_MAX_ENTRIES:
                _CANDIDATE_CACHE.popitem(last=False)
    # Cached IDs are never returned directly.  This reauthorization is the
    # security boundary that makes a stale cache harmless after revocation.
    return _private_results_for_delivery(
        session,
        fence=fence,
        projection_ids=candidate_ids,
        query=query,
        query_embedding=query_embedding,
        limit=limit,
    )


def _private_results_for_delivery(
    session: Session,
    *,
    fence: PrivateRetrievalFence,
    projection_ids: Iterable[str],
    query: str,
    query_embedding: Sequence[float] | None = None,
    limit: int = MAX_PRIVATE_RESULTS,
) -> tuple[HydratedPrivateResult, ...]:
    """Reauthorize exact epochs and sources immediately before serialization."""

    ids = tuple(dict.fromkeys(projection_ids))[:MAX_PREFILTER_CANDIDATES]
    delivery = _private_delivery_context(session, fence=fence)
    if delivery is None or not ids:
        return ()
    context, generation = delivery
    rows = _current_authorized_projection_rows(
        session,
        context=context,
        generation=generation,
        projection_ids=ids,
    )
    # This function is called only at the final serialization boundary. Stream
    # callers open a fresh session for each row, so this one bounded query set
    # is both the last authorization decision and resistant to N+1 work.
    return _rank_authorized_projections(
        session,
        rows=rows,
        query=query,
        query_embedding=query_embedding,
        limit=limit,
    )


def autocomplete_private_content(
    session: Session,
    *,
    context: SessionContext,
    query: str,
    source_types: set[PrivateSourceType] | None = None,
    filters: dict[str, object] | None = None,
    required_capability: str = "ai:generate",
    limit: int = 12,
) -> tuple[PrivateAutocompleteSuggestion, ...]:
    """Return authorized labels only; private content never enters the response."""

    fence = capture_private_retrieval_fence(
        session,
        context=context,
        required_capability=required_capability,
        require_activation=True,
    )
    if fence is None:
        return ()
    candidate_ids = prefilter_private_projection_ids(
        session,
        context=context,
        query=query,
        source_types=source_types,
        filters=filters,
        required_capability=required_capability,
        limit=min(limit, MAX_PRIVATE_RESULTS),
    )
    rows = _private_results_for_delivery(
        session,
        fence=fence,
        projection_ids=candidate_ids,
        query=query,
        limit=limit,
    )
    return tuple(
        PrivateAutocompleteSuggestion(
            projection_id=row.projection_id,
            source_type=row.source_type,
            source_id=row.source_id,
            source_version=row.source_version,
            label=row.label,
        )
        for row in rows
    )


def count_private_content(
    session: Session,
    *,
    context: SessionContext,
    query: str,
    source_types: set[PrivateSourceType] | None = None,
    filters: dict[str, object] | None = None,
    required_capability: str = "ai:generate",
) -> int:
    """Count only bounded, current rows reauthorized at count delivery time."""

    fence = capture_private_retrieval_fence(
        session,
        context=context,
        required_capability=required_capability,
        require_activation=True,
    )
    if fence is None:
        return 0
    candidate_ids = prefilter_private_projection_ids(
        session,
        context=context,
        query=query,
        source_types=source_types,
        filters=filters,
        required_capability=required_capability,
        limit=MAX_PREFILTER_CANDIDATES,
    )
    delivery = _private_delivery_context(session, fence=fence)
    if delivery is None:
        return 0
    current_context, generation = delivery
    rows = _current_authorized_projection_rows(
        session,
        context=current_context,
        generation=generation,
        projection_ids=candidate_ids,
    )
    return len(rows)


def stream_private_content(
    *,
    fence: PrivateRetrievalFence,
    projection_ids: Iterable[str],
    query: str,
    session_factory: Callable[[], Session],
    limit: int = MAX_PRIVATE_RESULTS,
) -> Iterator[HydratedPrivateResult]:
    """Stream rows with a fresh security/source check before every emission."""

    candidate_ids = tuple(dict.fromkeys(projection_ids))[:MAX_PREFILTER_CANDIDATES]
    if not candidate_ids:
        return
    with session_factory() as ordering_session:
        ordered = _private_results_for_delivery(
            ordering_session,
            fence=fence,
            projection_ids=candidate_ids,
            query=query,
            limit=limit,
        )
        ordered_ids = tuple(row.projection_id for row in ordered)
    for projection_id in ordered_ids:
        with session_factory() as delivery_session:
            delivered = _private_results_for_delivery(
                delivery_session,
                fence=fence,
                projection_ids=(projection_id,),
                query=query,
                limit=1,
            )
        if len(delivered) != 1:
            # Do not skip and continue: absence may mean a mid-stream revoke.
            # Termination exposes neither which row changed nor any later text.
            return
        yield delivered[0]


def capture_private_saved_source_manifest(
    session: Session,
    *,
    context: SessionContext,
    sources: Iterable[tuple[str, str]],
) -> tuple[dict[str, object], ...]:
    """Freeze exact private projection/ACL epochs for a saved output.

    Tenants without an active private generation remain on the existing
    default-off path. Once a generation exists, a saved output may not claim a
    private source unless every requested source has a current, authorized
    projection in that exact generation.
    """

    requested = tuple(dict.fromkeys(sources))
    if not requested:
        return ()
    if any(
        source_type not in {"client", "matter", "matter_document", "ip_docket", "ip_document"}
        or not source_id
        for source_type, source_id in requested
    ):
        raise PrivateRetrievalInvariantError("Saved-output private sources are invalid.")
    generation = session.scalar(_active_generation_statement(context.company.id))
    if generation is None:
        return ()
    requested_predicate = or_(
        *(
            and_(
                PrivateIndexProjection.source_type == source_type,
                PrivateIndexProjection.source_id == source_id,
            )
            for source_type, source_id in requested
        )
    )
    rows = list(
        session.scalars(
            select(PrivateIndexProjection).where(
                PrivateIndexProjection.company_id == context.company.id,
                PrivateIndexProjection.generation_id == generation.id,
                requested_predicate,
            )
        ).all()
    )
    authorized_ids = set(
        session.scalars(
            _authorized_projection_ids_statement(
                session,
                context=context,
                generation=generation,
            ).where(requested_predicate)
        ).all()
    )
    current_ids = _source_versions_still_current(
        session,
        context=context,
        projections=rows,
    )
    current_rows = [row for row in rows if row.id in authorized_ids and row.id in current_ids]
    available = {(row.source_type, row.source_id) for row in current_rows}
    if available != set(requested):
        raise PrivateRetrievalInvariantError(
            "A current authorized private projection is required before saving output."
        )
    return tuple(
        {
            "schema": PRIVATE_SAVED_SOURCE_SCHEMA,
            "generation_id": generation.id,
            "access_policy_generation": generation.access_policy_generation,
            "tombstone_generation": generation.tombstone_generation,
            "projection_id": row.id,
            "source_type": row.source_type,
            "source_id": row.source_id,
            "source_version": row.source_version,
            "source_sha256": row.content_sha256,
        }
        for row in sorted(current_rows, key=lambda item: item.id)
    )


def _later_event_reaches_projection():
    """Whether an event recorded after a projection was built reaches it.

    An event tombstones rows only in the generation active when it applies,
    so a generation retired earlier never records it; the event ledger does.
    An event stores the tenant epochs it advanced and a projection stores the
    epochs of the generation that built it. Epochs only grow, and an event
    that overlaps a rebuild fences that shadow out of activation, so a higher
    access or tombstone epoch marks an event after the build. The targets are
    the ones ``_affected_projection_statement`` tombstones: the tenant, the
    projection's own source, and each of its parent scopes. Pending and failed
    events count, and every lookup uses the event target index.
    """

    after_build = or_(
        PrivateProjectionEvent.access_policy_generation
        > PrivateIndexProjection.access_policy_generation,
        PrivateProjectionEvent.tombstone_generation > PrivateIndexProjection.tombstone_generation,
    )
    tenant_event = (
        select(PrivateProjectionEvent.id)
        .where(
            PrivateProjectionEvent.company_id == PrivateIndexProjection.company_id,
            PrivateProjectionEvent.target_type == "tenant",
            after_build,
        )
        .correlate(PrivateIndexProjection)
        .exists()
    )
    source_event = (
        select(PrivateProjectionEvent.id)
        .where(
            PrivateProjectionEvent.company_id == PrivateIndexProjection.company_id,
            PrivateProjectionEvent.target_type == PrivateIndexProjection.source_type,
            PrivateProjectionEvent.target_id == PrivateIndexProjection.source_id,
            after_build,
        )
        .correlate(PrivateIndexProjection)
        .exists()
    )
    scope_event = (
        select(PrivateIndexProjectionScope.id)
        .where(
            PrivateIndexProjectionScope.company_id == PrivateIndexProjection.company_id,
            PrivateIndexProjectionScope.projection_id == PrivateIndexProjection.id,
            select(PrivateProjectionEvent.id)
            .where(
                PrivateProjectionEvent.company_id == PrivateIndexProjectionScope.company_id,
                PrivateProjectionEvent.target_type == PrivateIndexProjectionScope.scope_type,
                PrivateProjectionEvent.target_id == PrivateIndexProjectionScope.scope_id,
                after_build,
            )
            .correlate(PrivateIndexProjectionScope, PrivateIndexProjection)
            .exists(),
        )
        .correlate(PrivateIndexProjection)
        .exists()
    )
    return or_(tenant_event, source_event, scope_event)


def _saved_entry_matches_projection(
    item: dict,
    row: PrivateIndexProjection | None,
    *,
    generation_id: str,
) -> bool:
    return not (
        row is None
        or row.generation_id != generation_id
        or row.is_tombstoned
        or item.get("source_type") != row.source_type
        or item.get("source_id") != row.source_id
        or item.get("source_version") != row.source_version
        or item.get("source_sha256") != row.content_sha256
    )


def private_saved_source_manifest_is_current(
    session: Session,
    *,
    context: SessionContext,
    manifest: Iterable[object],
) -> bool:
    """Reauthorize one saved-output manifest; see the batch decision below."""

    return private_saved_source_manifests_are_current(
        session,
        context=context,
        manifests=(manifest,),
    )[0]


def private_saved_source_manifests_are_current(
    session: Session,
    *,
    context: SessionContext,
    manifests: Sequence[Iterable[object]],
) -> tuple[bool, ...]:
    """Reauthorize saved-output manifests without exposing failed entries.

    A shadow rebuild gives every equivalent projection a new generation and
    projection ID.  That generation change alone is not an access or source
    change: unrelated source creation must not make every previously saved
    draft unreadable.  When the saved generation has been retired, compare
    the complete source/version/hash multiset with the active generation and
    re-run current-source plus ACL authorization there.

    The saved projection is still part of the security proof, in whichever
    generation it was saved.  An event tombstones affected rows only in the
    generation active when it applies; a generation retired earlier keeps its
    rows.  Each saved row is therefore also checked against the event ledger:
    any event recorded after the row was built for the tenant, the row's
    source or one of its parent scopes keeps the manifest fail-closed for
    good, even if a later rebuild happens to contain equivalent text.  An
    unrelated event or rebuild does not.  Checking only the tombstone
    let a manifest saved one generation before such an event come back after
    the next rebuild, while the same manifest saved one generation later
    stayed locked.

    Each manifest keeps its own decision; only the lookups are shared.  Every
    shared lookup is a per-row predicate over a union of identifiers, so one
    manifest's rows cannot satisfy another manifest's proof, and a list page
    costs the same bounded query set whether it carries one manifest or a
    hundred.  A per-row loop over this decision was the 2026-09-27 review
    history N+1.
    """

    entry_sets = [
        [
            item
            for item in manifest
            if isinstance(item, dict) and item.get("schema") == PRIVATE_SAVED_SOURCE_SCHEMA
        ]
        for manifest in manifests
    ]
    decisions: list[bool | None] = [None if entries else True for entries in entry_sets]
    if all(decision is not None for decision in decisions):
        return tuple(decision is True for decision in decisions)
    generation = session.scalar(_active_generation_statement(context.company.id))
    if generation is None:
        return tuple(decision is True for decision in decisions)

    saved_generation_by_index: dict[int, str] = {}
    projection_ids_by_index: dict[int, set[str]] = {}
    for index, entries in enumerate(entry_sets):
        if decisions[index] is not None:
            continue
        projection_ids = {
            str(item.get("projection_id")) for item in entries if item.get("projection_id")
        }
        saved_generation_ids = {str(item.get("generation_id")) for item in entries}
        if (
            len(projection_ids) != len(entries)
            or len(saved_generation_ids) != 1
            or "None" in saved_generation_ids
        ):
            decisions[index] = False
            continue
        projection_ids_by_index[index] = projection_ids
        saved_generation_by_index[index] = next(iter(saved_generation_ids))

    saved_by_id: dict[str, PrivateIndexProjection] = {}
    reached_by_later_event: set[str] = set()
    known_generation_ids: set[str] = set()
    if projection_ids_by_index:
        for row, reached in session.execute(
            select(
                PrivateIndexProjection,
                _later_event_reaches_projection().label("reached_by_later_event"),
            ).where(
                PrivateIndexProjection.company_id == context.company.id,
                PrivateIndexProjection.id.in_(set().union(*projection_ids_by_index.values())),
            )
        ).all():
            saved_by_id[row.id] = row
            if reached:
                reached_by_later_event.add(row.id)
        known_generation_ids = set(
            session.scalars(
                select(PrivateIndexGeneration.id).where(
                    PrivateIndexGeneration.id.in_(set(saved_generation_by_index.values())),
                    PrivateIndexGeneration.company_id == context.company.id,
                )
            ).all()
        )

    current_rows_by_index: dict[int, list[PrivateIndexProjection]] = {}
    retired_pairs_by_index: dict[int, set[tuple[str, str]]] = {}
    for index, projection_ids in projection_ids_by_index.items():
        entries = entry_sets[index]
        saved_generation_id = saved_generation_by_index[index]
        saved_rows = [
            saved_by_id[projection_id]
            for projection_id in projection_ids
            if projection_id in saved_by_id
        ]
        if len(saved_rows) != len(entries) or saved_generation_id not in known_generation_ids:
            decisions[index] = False
            continue
        if projection_ids & reached_by_later_event or not all(
            _saved_entry_matches_projection(
                item,
                saved_by_id.get(str(item["projection_id"])),
                generation_id=saved_generation_id,
            )
            for item in entries
        ):
            decisions[index] = False
            continue
        if saved_generation_id == generation.id:
            if any(
                item.get("access_policy_generation") != generation.access_policy_generation
                or item.get("tombstone_generation") != generation.tombstone_generation
                for item in entries
            ):
                decisions[index] = False
                continue
            current_rows_by_index[index] = saved_rows
        else:
            retired_pairs_by_index[index] = {
                (str(item.get("source_type")), str(item.get("source_id"))) for item in entries
            }

    if retired_pairs_by_index:
        active_rows_by_pair: dict[tuple[str, str], list[PrivateIndexProjection]] = {}
        for row in session.scalars(
            select(PrivateIndexProjection).where(
                PrivateIndexProjection.company_id == context.company.id,
                PrivateIndexProjection.generation_id == generation.id,
                PrivateIndexProjection.is_tombstoned.is_(False),
                or_(
                    *(
                        and_(
                            PrivateIndexProjection.source_type == source_type,
                            PrivateIndexProjection.source_id == source_id,
                        )
                        for source_type, source_id in sorted(
                            set().union(*retired_pairs_by_index.values())
                        )
                    )
                ),
            )
        ).all():
            active_rows_by_pair.setdefault((row.source_type, row.source_id), []).append(row)
        for index, source_pairs in retired_pairs_by_index.items():
            current_rows = [
                row for pair in source_pairs for row in active_rows_by_pair.get(pair, [])
            ]
            saved_keys = Counter(
                (
                    str(item.get("source_type")),
                    str(item.get("source_id")),
                    str(item.get("source_version")),
                    str(item.get("source_sha256")),
                )
                for item in entry_sets[index]
            )
            current_keys = Counter(
                (row.source_type, row.source_id, row.source_version, row.content_sha256)
                for row in current_rows
            )
            if saved_keys != current_keys:
                decisions[index] = False
                continue
            current_rows_by_index[index] = current_rows

    for index, current_rows in list(current_rows_by_index.items()):
        if len({row.id for row in current_rows}) != len(entry_sets[index]):
            decisions[index] = False
            del current_rows_by_index[index]
    if current_rows_by_index:
        rows_by_id = {
            row.id: row for current_rows in current_rows_by_index.values() for row in current_rows
        }
        authorized_ids = set(
            session.scalars(
                _authorized_projection_ids_statement(
                    session,
                    context=context,
                    generation=generation,
                ).where(PrivateIndexProjection.id.in_(set(rows_by_id)))
            ).all()
        )
        current_ids = _source_versions_still_current(
            session,
            context=context,
            projections=list(rows_by_id.values()),
        )
        for index, current_rows in current_rows_by_index.items():
            current_projection_ids = {row.id for row in current_rows}
            decisions[index] = (
                current_projection_ids <= authorized_ids and current_projection_ids <= current_ids
            )
    return tuple(decision is True for decision in decisions)


def enqueue_private_projection_event(
    session: Session,
    *,
    company_id: str,
    actor_membership_id: str,
    idempotency_key: str,
    event_type: PrivateEventType,
    target_type: str,
    target_id: str,
    target_version: str | None,
    reason_code: str,
) -> PrivateProjectionEvent:
    canonical_key = build_private_projection_event_key(idempotency_key)
    _lock_private_company(session, company_id=company_id)
    existing = session.scalar(
        select(PrivateProjectionEvent).where(
            PrivateProjectionEvent.company_id == company_id,
            PrivateProjectionEvent.idempotency_key == canonical_key,
        )
    )
    if existing is not None:
        if (
            existing.event_type != event_type
            or existing.target_type != target_type
            or existing.target_id != target_id
            or existing.target_version != target_version
            or existing.reason_code != reason_code[:120]
            or existing.actor_membership_id != actor_membership_id
        ):
            raise PrivateRetrievalInvariantError(
                "A private projection idempotency key cannot identify a different event."
            )
        return existing
    generation = session.scalar(
        _active_generation_statement(company_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if generation is None:
        generation = ensure_active_private_generation(session, company_id=company_id)
    if event_type == "access_changed":
        generation.access_policy_generation += 1
    else:
        generation.tombstone_generation += 1
    row = PrivateProjectionEvent(
        company_id=company_id,
        generation_id=generation.id,
        idempotency_key=canonical_key,
        event_type=event_type,
        target_type=target_type,
        target_id=target_id,
        target_version=target_version,
        access_policy_generation=generation.access_policy_generation,
        tombstone_generation=generation.tombstone_generation,
        status="pending",
        reason_code=reason_code[:120],
        actor_membership_id=actor_membership_id,
        created_at=datetime.now(UTC),
    )
    session.add(row)
    session.flush()
    invalidate_private_retrieval_cache(company_id=company_id)
    return row


def _affected_projection_statement(event: PrivateProjectionEvent):
    # Only the event's own generation is tombstoned; retired generations keep
    # their rows. Saved-output proofs from a retired generation read this
    # event from the ledger instead (``_later_event_reaches_projection``).
    direct = and_(
        PrivateIndexProjection.source_type == event.target_type,
        PrivateIndexProjection.source_id == event.target_id,
    )
    if event.target_type in {"client", "matter", "ip_docket"}:
        scoped = exists(
            select(PrivateIndexProjectionScope.id).where(
                PrivateIndexProjectionScope.company_id == event.company_id,
                PrivateIndexProjectionScope.projection_id == PrivateIndexProjection.id,
                PrivateIndexProjectionScope.scope_type == event.target_type,
                PrivateIndexProjectionScope.scope_id == event.target_id,
            )
        )
    else:
        scoped = False
    target = True if event.target_type == "tenant" else or_(direct, scoped)
    return select(PrivateIndexProjection).where(
        PrivateIndexProjection.company_id == event.company_id,
        PrivateIndexProjection.generation_id == event.generation_id,
        PrivateIndexProjection.is_tombstoned.is_(False),
        target,
    )


def _saved_outputs_reached_by_event(
    event: PrivateProjectionEvent,
    *,
    affected_sources: set[tuple[str, str]],
):
    """Saved outputs of the event's target and of every record under it.

    A saved Workspace Assistant answer keeps the exact version of each source,
    and a document's version (its SHA-256 or document version) and a typed IP
    record's version never move when its parent's access or lifecycle does.
    So an event reaches the target itself, a Matter's documents, and an IP
    docket's typed records and the IP documents linked to the docket or to one
    of its children, found from the canonical tables rather than from the
    projections the event's generation happens to hold. The projections the
    event tombstoned still count.
    """

    if event.target_type == "tenant":
        return true()

    def saved(source_type: str, source_ids):
        return and_(
            PrivateSavedOutputAccess.source_type == source_type,
            PrivateSavedOutputAccess.source_id.in_(source_ids),
        )

    reached = [
        and_(
            PrivateSavedOutputAccess.source_type == event.target_type,
            PrivateSavedOutputAccess.source_id == event.target_id,
        )
    ]
    if event.target_type == "matter":
        reached.append(
            saved(
                "matter_document",
                select(MatterAttachment.id).where(MatterAttachment.matter_id == event.target_id),
            )
        )
        # Workspace Assistant Matter-record evidence is keyed by the Matter id.
        from caseops_api.schemas.workspace_assistant import MATTER_RECORD_SOURCE_TYPES

        reached.append(
            and_(
                PrivateSavedOutputAccess.source_type.in_(sorted(MATTER_RECORD_SOURCE_TYPES)),
                PrivateSavedOutputAccess.source_id == event.target_id,
            )
        )
    elif event.target_type == "ip_docket":
        for source_type, model in _DOCKET_RECORD_SOURCE_MODELS:
            reached.append(
                saved(
                    source_type,
                    select(model.id).where(
                        model.company_id == event.company_id,
                        model.docket_id == event.target_id,
                    ),
                )
            )
        linked = [IpDocumentLink.docket_id == event.target_id]
        for target_type, column in _DOCUMENT_LINK_CHILD_COLUMNS.items():
            model = IP_DOCUMENT_CHILD_TARGET_MODELS[target_type]
            linked.append(
                column.in_(
                    select(model.id).where(
                        model.company_id == event.company_id,
                        model.docket_id == event.target_id,
                    )
                )
            )
        reached.append(
            saved(
                "ip_document",
                select(IpDocumentLink.document_id).where(
                    IpDocumentLink.company_id == event.company_id,
                    or_(*linked),
                ),
            )
        )
    reached.extend(
        and_(
            PrivateSavedOutputAccess.source_type == source_type,
            PrivateSavedOutputAccess.source_id == source_id,
        )
        for source_type, source_id in sorted(affected_sources)
    )
    return or_(*reached)


def _apply_private_invalidation(
    session: Session,
    *,
    model,
    predicate,
    values,
    collect_sources: bool = False,
    clear_pgvector: bool = False,
) -> tuple[int, set[tuple[str, str]]]:
    # ORM fetch synchronization buffers one identity per matching retained row.
    # Stream only narrow metadata and synchronize objects already in this session.
    if session.autoflush and not session._flushing:
        session.flush()
    cached = {
        state.identity[0]: state.object
        for state in session.identity_map.all_states()
        if state.class_ is model and state.object is not None
    }
    if clear_pgvector and model is PrivateIndexProjection:
        target_table = _PG_PRIVATE_PROJECTION_UPDATE_TABLE
        statement = private_projection_pgvector_update(predicate, values)
    else:
        target_table = model.__table__
        statement = update(target_table).where(predicate).values(**values)
    columns = [target_table.c.id] if cached else []
    if collect_sources:
        columns.extend((target_table.c.source_type, target_table.c.source_id))
    if columns:
        statement = statement.returning(*columns)
    result = session.execute(statement)
    try:
        if not columns:
            return max(int(result.rowcount or 0), 0), set()
        count = 0
        sources: set[tuple[str, str]] = set()
        source_offset = int(bool(cached))
        for batch in result.partitions(100):
            count += len(batch)
            for row in batch:
                if cached and (instance := cached.get(row[0])) is not None:
                    for key, value in values.items():
                        set_committed_value(instance, key, value)
                    # Preserve savepoint rollback expiry without another SQL update.
                    flag_dirty(instance)
                if collect_sources:
                    sources.add((row[source_offset], row[source_offset + 1]))
            del batch
        return count, sources
    finally:
        result.close()


def apply_private_projection_event(session: Session, *, event_id: str) -> PrivateProjectionEvent:
    event = session.scalar(
        select(PrivateProjectionEvent)
        .where(PrivateProjectionEvent.id == event_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if event is None:
        raise PrivateRetrievalInvariantError("Private projection event does not exist.")
    if event.status == "applied":
        return event
    now = datetime.now(UTC)
    use_pgvector = has_private_projection_pgvector(session)
    if event.target_type == "tenant":
        # Tenant disposition must neutralize active, retired, and unreadable
        # shadow generations. A set-based update tolerates a concurrent failed-
        # shadow delete without retaining ORM instances that later go stale.
        payload_checks = [
            PrivateIndexProjection.is_tombstoned.is_(False),
            PrivateIndexProjection.content_text != "",
            PrivateIndexProjection.embedding_json.is_not(None),
        ]
        if use_pgvector:
            payload_checks.append(_PG_PRIVATE_PROJECTION_EMBEDDING_VECTOR.is_not(None))
        projection_predicate = and_(
            PrivateIndexProjection.company_id == event.company_id,
            or_(*payload_checks),
        )
    else:
        # Strip private bytes in the database while retaining only source
        # identities for saved-output closure. Lifecycle writes must not hydrate
        # every chunk's text and embedding while holding the tenant fence.
        projection_predicate = _affected_projection_statement(event).whereclause
    affected_projection_count, affected_sources = _apply_private_invalidation(
        session,
        model=PrivateIndexProjection,
        predicate=projection_predicate,
        values={
            # The label is the source's name or title (B4-ADJ-40); nothing
            # reads a tombstone's label, so it goes with the text and vector.
            "label": "",
            "content_text": "",
            "embedding_json": None,
            "embedding_dimensions": None,
            "is_tombstoned": True,
            "tombstoned_at": now,
            "tombstone_reason": event.reason_code,
            "tombstone_generation": event.tombstone_generation,
            "updated_at": now,
        },
        collect_sources=event.target_type != "tenant",
        clear_pgvector=use_pgvector,
    )

    if event.event_type in {"source_changed", "reindex"} and (
        event.target_type == "tenant" or affected_projection_count == 0
    ):
        # A newly created source has no old projection to tombstone. Explicitly
        # invalidate the active manifest so bounded maintenance rebuilds the
        # tenant instead of treating the still internally consistent old
        # generation as complete forever.
        active_generation = session.scalar(
            select(PrivateIndexGeneration)
            .where(
                PrivateIndexGeneration.company_id == event.company_id,
                PrivateIndexGeneration.state == "active",
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if active_generation is None:
            raise PrivateRetrievalInvariantError(
                "A source-creation event requires an active private generation."
            )
        active_generation.expected_projection_count = None
        active_generation.verified_projection_count = None
        active_generation.verification_sha256 = None
        active_generation.verified_at = None

    # Every event, access changes included, locks a saved output for good, as
    # Reviews and Drafts stay locked. One set-based update, bounded by the
    # tenant's saved outputs for the reached sources, replaces a per-row load.
    affected_saved_output_count, _ = _apply_private_invalidation(
        session,
        model=PrivateSavedOutputAccess,
        predicate=and_(
            PrivateSavedOutputAccess.company_id == event.company_id,
            PrivateSavedOutputAccess.state.not_in(("locked", "redacted")),
            _saved_outputs_reached_by_event(event, affected_sources=affected_sources),
        ),
        values={
            "state": "locked",
            "locked_reason": event.reason_code,
            "locked_at": now,
            "access_policy_generation": event.access_policy_generation,
            "tombstone_generation": event.tombstone_generation,
            "updated_at": now,
        },
    )
    shadow_generations = list(
        session.scalars(
            select(PrivateIndexGeneration)
            .where(
                PrivateIndexGeneration.company_id == event.company_id,
                PrivateIndexGeneration.state.in_(("building", "ready")),
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        ).all()
    )
    for generation in shadow_generations:
        generation.access_policy_generation = max(
            generation.access_policy_generation,
            event.access_policy_generation,
        )
        generation.tombstone_generation = max(
            generation.tombstone_generation,
            event.tombstone_generation,
        )
        # An event after readiness invalidates the old verification manifest.
        if generation.state == "ready":
            generation.state = "building"
            generation.expected_projection_count = None
            generation.verified_projection_count = None
            generation.verification_sha256 = None
            generation.verified_at = None
    event.affected_projection_count = affected_projection_count
    event.affected_saved_output_count = affected_saved_output_count
    event.status = "applied"
    event.applied_at = now
    event.error_code = None
    event.next_attempt_at = None
    session.flush()
    invalidate_private_retrieval_cache(company_id=event.company_id)
    return event


def propagate_private_projection_change(
    session: Session,
    *,
    company_id: str,
    actor_membership_id: str,
    idempotency_key: str,
    event_type: PrivateEventType,
    target_type: str,
    target_id: str,
    target_version: str | None,
    reason_code: str,
) -> PrivateProjectionEvent:
    event = enqueue_private_projection_event(
        session,
        company_id=company_id,
        actor_membership_id=actor_membership_id,
        idempotency_key=idempotency_key,
        event_type=event_type,
        target_type=target_type,
        target_id=target_id,
        target_version=target_version,
        reason_code=reason_code,
    )
    return apply_private_projection_event(session, event_id=event.id)


def propagate_private_source_change_if_indexed(
    session: Session,
    *,
    company_id: str,
    actor_membership_id: str,
    idempotency_key: str,
    event_type: PrivateEventType,
    target_type: PrivateSourceType,
    target_id: str,
    target_version: str | None,
    reason_code: str,
) -> PrivateProjectionEvent | None:
    """Fence a source change when a tenant already has a private index.

    A tenant that has never activated private retrieval retains the existing
    default-off path. Once an active generation exists, a newly created source
    must not remain invisible forever merely because there was no prior
    projection for the event consumer to tombstone. The same guard prevents
    ordinary writes from creating an otherwise-unused active generation.
    """

    generation_id = session.scalar(
        select(PrivateIndexGeneration.id).where(
            PrivateIndexGeneration.company_id == company_id,
            PrivateIndexGeneration.state == "active",
        )
    )
    if generation_id is None:
        return None
    return propagate_private_projection_change(
        session,
        company_id=company_id,
        actor_membership_id=actor_membership_id,
        idempotency_key=idempotency_key,
        event_type=event_type,
        target_type=target_type,
        target_id=target_id,
        target_version=target_version,
        reason_code=reason_code,
    )


def propagate_private_source_creation(
    session: Session,
    *,
    company_id: str,
    actor_membership_id: str,
    idempotency_key: str,
    target_type: Literal["client", "matter", "matter_document", "ip_docket", "ip_document"],
    target_id: str,
    target_version: str,
    reason_code: str,
) -> PrivateProjectionEvent | None:
    """Schedule a rebuild when a newly created source has no old projection."""

    return propagate_private_source_change_if_indexed(
        session,
        company_id=company_id,
        actor_membership_id=actor_membership_id,
        idempotency_key=idempotency_key,
        event_type="source_changed",
        target_type=target_type,
        target_id=target_id,
        target_version=target_version,
        reason_code=reason_code,
    )


def register_private_saved_output(
    session: Session,
    *,
    company_id: str,
    assistant_turn_id: str,
    sources: Iterable[tuple[str, str, str, str | None]],
) -> tuple[PrivateSavedOutputAccess, ...]:
    turn = session.scalar(
        select(AssistantTurn).where(
            AssistantTurn.id == assistant_turn_id,
            AssistantTurn.company_id == company_id,
        )
    )
    if turn is None:
        raise PrivateRetrievalInvariantError("Saved assistant output does not exist.")
    generation = ensure_active_private_generation(session, company_id=company_id)
    now = datetime.now(UTC)
    source_rows = tuple(sources)
    existing_rows = list(
        session.scalars(
            select(PrivateSavedOutputAccess).where(
                PrivateSavedOutputAccess.company_id == company_id,
                PrivateSavedOutputAccess.assistant_turn_id == assistant_turn_id,
            )
        ).all()
    )
    existing_by_key = {
        (row.source_type, row.source_id, row.source_version): row for row in existing_rows
    }
    rows: list[PrivateSavedOutputAccess] = []
    for source_type, source_id, source_version, source_sha256 in source_rows:
        row = existing_by_key.get((source_type, source_id, source_version))
        if row is None:
            row = PrivateSavedOutputAccess(
                company_id=company_id,
                assistant_turn_id=assistant_turn_id,
                generation_id=generation.id,
                source_type=source_type,
                source_id=source_id,
                source_version=source_version,
                source_sha256=source_sha256,
                access_policy_generation=generation.access_policy_generation,
                tombstone_generation=generation.tombstone_generation,
                state="accessible",
                last_reauthorized_at=now,
                created_at=now,
                updated_at=now,
            )
            session.add(row)
        rows.append(row)
    session.flush()
    return tuple(rows)


def private_saved_output_turns_to_hide(
    rows: Iterable[PrivateSavedOutputAccess],
    *,
    accessible_sources: set[tuple[str, str, str]],
) -> set[str]:
    """Return the assistant turns whose saved output must stay hidden.

    Only projection events change a saved output's state, and every event
    locks it for good. A read decides and writes nothing: an answer is served
    only while each saved source is still ``accessible`` and still resolves for
    the reader at its saved version. A ``reauthorization_required`` row from
    before 2026-09-28 therefore stays hidden, and the turn list, the export
    and a citation open always reach the same decision.
    """

    return {
        row.assistant_turn_id
        for row in rows
        if row.state != "accessible"
        or (row.source_type, row.source_id, row.source_version) not in accessible_sources
    }


__all__ = [
    "HydratedPrivateResult",
    "MAX_PREFILTER_CANDIDATES",
    "PRIVATE_PROJECTION_EVENT_KEY_MAX_LENGTH",
    "PRIVATE_SAVED_SOURCE_SCHEMA",
    "STALE_PRIVATE_PROJECTION_WRITER_DETAIL",
    "PrivateAutocompleteSuggestion",
    "PrivateProjectionInput",
    "PrivateRetrievalActivation",
    "PrivateRetrievalConcurrencyError",
    "PrivateRetrievalFence",
    "PrivateRetrievalInvariantError",
    "ProjectionScopeInput",
    "activate_private_generation",
    "apply_private_projection_event",
    "autocomplete_private_content",
    "build_private_projection_event_key",
    "capture_private_retrieval_fence",
    "capture_private_saved_source_manifest",
    "count_private_content",
    "create_shadow_private_generation",
    "ensure_active_private_generation",
    "has_private_projection_pgvector",
    "hydrate_private_projection_results",
    "insert_private_projection_batch",
    "mark_private_generation_ready",
    "normalize_private_projection_text",
    "prefilter_private_projection_ids",
    "private_projection_pgvector_column",
    "private_projection_pgvector_update",
    "private_retrieval_activation",
    "private_retrieval_cache_key",
    "private_saved_output_turns_to_hide",
    "private_saved_source_manifest_is_current",
    "private_saved_source_manifests_are_current",
    "private_source_version",
    "propagate_private_source_change_if_indexed",
    "propagate_private_source_creation",
    "propagate_private_projection_change",
    "register_private_saved_output",
    "retrieve_private_content",
    "stream_private_content",
    "upsert_private_projection",
]
