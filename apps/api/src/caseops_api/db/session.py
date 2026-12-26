from __future__ import annotations

from collections.abc import AsyncGenerator
from threading import Lock

import anyio
from sqlalchemy import create_engine, event
from sqlalchemy.engine import Connection, Engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.sql.dml import UpdateBase
from sqlalchemy.sql.elements import ColumnClause, TextClause
from sqlalchemy.sql.functions import FunctionElement
from sqlalchemy.sql.selectable import SelectBase, TextualSelect
from sqlalchemy.sql.visitors import Visitable
from starlette.concurrency import run_in_threadpool

from caseops_api.core.settings import get_settings
from caseops_api.db import models
from caseops_api.db.base import Base
from caseops_api.db.connection_safety import (
    DISABLE_JIT_OPTION,
    postgres_timeout_options,
    postgres_url_options,
)
from caseops_api.db.statement_clock import StatementUtc

if models.__name__ != "caseops_api.db.models":
    raise RuntimeError("caseops_api.db.models did not import correctly")

# Cache key includes pool settings so that an env change between
# tests / processes produces a fresh engine instead of returning the
# stale one. Production use only constructs the engine once per
# process (settings are env-frozen) so this has no overhead in real
# deployments. Tests that monkeypatch CASEOPS_DB_POOL_SIZE etc. get
# a fresh engine without needing ``clear_engine_cache()``.
_EngineCacheKey = tuple[str, int, int, int, int, int, int, int]
_ENGINE_CACHE: dict[_EngineCacheKey, Engine] = {}
_ENGINE_CACHE_LOCK = Lock()
_SESSION_FACTORY_CACHE: dict[Engine, sessionmaker[Session]] = {}
_SQLITE_WRITE_LOCK = Lock()
_SQLITE_WRITE_LOCK_HELD_KEY = "caseops_sqlite_write_lock_held"
_WRITTEN_TRANSACTION_KEY = "caseops_written_transaction"
_LOCKED_TRANSACTION_KEY = "caseops_locked_transaction"
_CONNECTION_OWNER_KEY = "caseops_transaction_owner"
_OWNED_CONNECTIONS_KEY = "caseops_owned_connection_info"
_READ_FUNCTIONS = frozenset({
    "abs", "avg", "char_length", "coalesce", "count", "current_date", "current_timestamp",
    "convert_to", "date", "date_trunc", "datetime", "distinct", "encode", "extract",
    "greatest", "json_array_length",
    # PostgreSQL standard pure value constructor and non-assigning
    # transaction observation. Assigning variants and packaged calls remain denied.
    "jsonb_array_elements", "jsonb_array_elements_text", "jsonb_array_length",
    "jsonb_build_object", "jsonb_typeof", "julianday",
    "txid_current_if_assigned",
    "least", "length", "lower", "max", "min", "now", "nullif", "octet_length", "pg_backend_pid",
    "pg_current_xact_id_if_assigned", "plainto_tsquery", "replace", "round", "row_number",
    "strftime", "substr",
    "sha256", "substring", "sum", "time", "to_tsvector", "ts_rank", "upper",
})


class CaseOpsSession(Session):
    def require_read_only_transaction(self) -> None:
        if isinstance(self.get_bind(), Connection) or self.in_nested_transaction():
            raise RuntimeError(
                "The caller owns an external or nested transaction; cannot release it.",
            )
        transaction = self.get_transaction()
        if (
            self.new or self.dirty or self.deleted
            or (transaction is not None and self.info.get(_WRITTEN_TRANSACTION_KEY) is transaction)
        ):
            raise RuntimeError("The caller transaction contains writes and cannot be released.")

    def has_transaction_writes(self) -> bool:
        transaction = self.get_transaction()
        return bool(
            self.new
            or self.dirty
            or self.deleted
            or (
                transaction is not None
                and self.info.get(_WRITTEN_TRANSACTION_KEY) is transaction
            )
        )

    def has_read_only_unlocked_transaction(self) -> bool:
        """Return True when the active transaction has neither writes nor row locks."""
        transaction = self.get_transaction()
        if transaction is None:
            return False
        try:
            self.require_read_only_transaction()
        except RuntimeError:
            return False
        return self.info.get(_LOCKED_TRANSACTION_KEY) is not transaction

    def _uses_sqlite_bind(self) -> bool:
        bind = self.get_bind()
        engine = getattr(bind, "engine", bind)
        return isinstance(engine, Engine) and engine.url.get_backend_name() == "sqlite"

    def _acquire_sqlite_write_lock(self) -> None:
        if self.info.get(_SQLITE_WRITE_LOCK_HELD_KEY) or not self._uses_sqlite_bind():
            return
        _SQLITE_WRITE_LOCK.acquire()
        self.info[_SQLITE_WRITE_LOCK_HELD_KEY] = True

    def serialize_sqlite_writer(self) -> None:
        """Serialize an absent-row lookup with its later SQLite write.

        Reliability claims must acquire this lock *before* checking whether a
        unique key exists.  Acquiring it only from ``flush()`` leaves a race in
        which two sessions both observe absence and the loser poisons its outer
        transaction with a uniqueness violation.  Commit, rollback, and close
        retain responsibility for releasing the transaction-scoped lock.
        """

        self._acquire_sqlite_write_lock()

    def _release_sqlite_write_lock(self) -> None:
        if not self.info.pop(_SQLITE_WRITE_LOCK_HELD_KEY, False):
            return
        _SQLITE_WRITE_LOCK.release()

    def commit(self) -> None:
        try:
            super().commit()
        finally:
            self._release_sqlite_write_lock()

    def rollback(self) -> None:
        try:
            super().rollback()
        finally:
            self._release_sqlite_write_lock()

    def close(self) -> None:
        try:
            super().close()
        finally:
            self._release_sqlite_write_lock()


@event.listens_for(CaseOpsSession, "before_flush")
def _remember_flushed_writes(session, _flush_context, _instances) -> None:
    if session.new or session.dirty or session.deleted:
        session.info[_WRITTEN_TRANSACTION_KEY] = session.get_transaction()


_MAX_STATEMENT_UNIQUE_NODES = 20_000
_MAX_STATEMENT_RAW_EDGES = 100_000


class _StatementTraversalError(Exception):
    """Raised when a statement AST is opaque, cyclic, or exceeds DAG traversal bounds."""


def _statement_children(node: object):
    if not isinstance(node, Visitable) or not callable(getattr(node, "get_children", None)):
        raise _StatementTraversalError("Statement graph contains a non-Visitable node")
    return iter(node.get_children())


def _iter_statement_dag(statement: object):
    """Yield each unique Visitable node in a SQLAlchemy statement DAG once.

    Multi-stage CTE pipelines share CTE and subquery objects across many column
    references; ``visitors.iterate`` expands shared nodes as a tree and grows
    exponentially with CTE depth. Retain strong references to visited nodes so
    lazily constructed children cannot reuse object identities, charge raw edges
    before deduplication, and fail closed on cycles, opaque nodes, or over-bound
    graphs.
    """
    seen: dict[int, object] = {id(statement): statement}
    active: set[int] = {id(statement)}
    frontier: list[tuple[int, object]] = [(id(statement), _statement_children(statement))]
    edges = 0
    yield statement
    while frontier:
        parent_id, iterator = frontier[-1]
        try:
            node = next(iterator)
        except StopIteration:
            active.remove(parent_id)
            frontier.pop()
            continue
        edges += 1
        if edges > _MAX_STATEMENT_RAW_EDGES:
            raise _StatementTraversalError("Statement graph exceeded raw-edge limit")
        node_id = id(node)
        if node_id in active:
            raise _StatementTraversalError("Statement graph encountered a cycle")
        if node_id in seen:
            continue
        if len(seen) >= _MAX_STATEMENT_UNIQUE_NODES:
            raise _StatementTraversalError("Statement graph exceeded unique-node limit")
        child_iter = _statement_children(node)
        seen[node_id] = node
        yield node
        active.add(node_id)
        frontier.append((node_id, child_iter))


def _proven_read_statement(statement) -> bool:
    # Exact existing forms only: observe state or bound this transaction's
    # statements. Neither mutates data; arbitrary SQL/configuration stays denied.
    if isinstance(statement, TextClause):
        return statement.text in {
            "SELECT pg_current_xact_id_if_assigned() IS NULL",
            "SET LOCAL statement_timeout = '60000'",
            "SET LOCAL hnsw.ef_search = 200",
        }
    if not isinstance(statement, SelectBase):
        return False
    try:
        for node in _iter_statement_dag(statement):
            if isinstance(node, (UpdateBase, TextClause, TextualSelect)) or getattr(
                node, "is_dml", False
            ):
                return False
            if isinstance(node, ColumnClause) and node.is_literal and node.name not in {
                "1", "*", "NULL", "true", "false",
            }:
                return False
            if isinstance(node, StatementUtc) and type(node._deannotate()) is StatementUtc:
                if len(node.clauses) != 0:
                    return False
                continue
            if isinstance(node, FunctionElement) and (
                str(getattr(node, "name", "")).lower() not in _READ_FUNCTIONS
                or getattr(node, "packagenames", ())
                or (
                    str(getattr(node, "name", "")).lower() == "row_number"
                    and len(node.clauses) != 0
                )
            ):
                return False
    except _StatementTraversalError:
        return False
    return True


def _statement_acquires_row_lock(statement) -> bool:
    if not isinstance(statement, SelectBase):
        return False
    try:
        return any(
            getattr(node, "_for_update_arg", None) is not None
            for node in _iter_statement_dag(statement)
        )
    except _StatementTraversalError:
        return True


@event.listens_for(Engine, "before_execute")
def _remember_connection_writes(connection, statement, _multiparams, _params, _options) -> None:
    owner = connection.info.get(_CONNECTION_OWNER_KEY)
    if owner is None:
        return
    session, transaction = owner
    if session.get_transaction() is not transaction:
        return
    if (
        session.info.get(_LOCKED_TRANSACTION_KEY) is not transaction
        and _statement_acquires_row_lock(statement)
    ):
        session.info[_LOCKED_TRANSACTION_KEY] = transaction
    if session.info.get(_WRITTEN_TRANSACTION_KEY) is transaction:
        return
    if not _proven_read_statement(statement):
        session.info[_WRITTEN_TRANSACTION_KEY] = transaction


@event.listens_for(Engine, "before_cursor_execute")
def _remember_driver_writes(connection, _cursor, _sql, _params, context, _many) -> None:
    if context.compiled is not None:
        return
    owner = connection.info.get(_CONNECTION_OWNER_KEY)
    if owner is None:
        return
    session, transaction = owner
    if session.get_transaction() is not transaction:
        return
    # exec_driver_sql bypasses SQLAlchemy's structured statement tree.
    session.info[_WRITTEN_TRANSACTION_KEY] = transaction


@event.listens_for(CaseOpsSession, "after_begin")
def _track_connection_owner(session, _transaction, connection) -> None:
    owner = (session, session.get_transaction())
    information = connection.info
    information[_CONNECTION_OWNER_KEY] = owner
    session.info.setdefault(_OWNED_CONNECTIONS_KEY, []).append((information, owner))


@event.listens_for(CaseOpsSession, "after_transaction_end")
def _forget_ended_writes(session, transaction) -> None:
    if transaction.parent is None:
        session.info.pop(_WRITTEN_TRANSACTION_KEY, None)
        session.info.pop(_LOCKED_TRANSACTION_KEY, None)
        for information, owner in session.info.pop(_OWNED_CONNECTIONS_KEY, ()):
            if information.get(_CONNECTION_OWNER_KEY) is owner:
                information.pop(_CONNECTION_OWNER_KEY, None)


def _configure_sqlite_connection(dbapi_connection: object, _connection_record: object) -> None:
    cursor = dbapi_connection.cursor()
    try:
        # SQLite does not enforce declared foreign keys unless every
        # connection opts in.  Without this, local/test databases silently
        # accept cross-tenant rows that PostgreSQL rejects in production.
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.execute("PRAGMA busy_timeout=30000")
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.execute("PRAGMA synchronous=NORMAL")
    finally:
        cursor.close()


def _begin_sqlite_savepoint_transaction_immediate(connection: Connection, _name: object) -> None:
    # pysqlite never emits BEGIN for reads, so a SAVEPOINT on an idle
    # connection opens a DEFERRED transaction. Its reads pin a snapshot, and
    # the later write must upgrade it: SQLite skips busy_timeout for that
    # upgrade and fails at once (SQLITE_BUSY / SQLITE_BUSY_SNAPSHOT) when any
    # other connection is writing or has committed. Releasing that savepoint
    # also commits it, behind the caller's back. Take the write lock up front
    # instead: it waits for busy_timeout like every other writer, and the
    # savepoint stays inside the caller's transaction.
    dbapi_connection = connection.connection.dbapi_connection
    if dbapi_connection.in_transaction:
        return
    cursor = dbapi_connection.cursor()
    try:
        cursor.execute("BEGIN IMMEDIATE")
    finally:
        cursor.close()


def _install_sqlite_pragmas(engine: Engine) -> None:
    event.listen(engine, "connect", _configure_sqlite_connection)
    event.listen(engine, "savepoint", _begin_sqlite_savepoint_transaction_immediate)


def get_engine(database_url: str | None = None) -> Engine:
    settings = get_settings()
    resolved_url = database_url or settings.database_url
    cache_key: _EngineCacheKey = (
        resolved_url,
        settings.db_pool_size,
        settings.db_max_overflow,
        settings.db_pool_timeout,
        settings.db_connect_timeout_seconds,
        settings.db_statement_timeout_ms,
        settings.db_lock_timeout_ms,
        settings.db_idle_transaction_timeout_ms,
    )
    engine = _ENGINE_CACHE.get(cache_key)
    if engine is not None:
        return engine
    with _ENGINE_CACHE_LOCK:
        engine = _ENGINE_CACHE.get(cache_key)
        if engine is not None:
            return engine
        if resolved_url.startswith("sqlite"):
            connect_args: dict[str, object] = {
                "check_same_thread": False,
                # CI Playwright uses one SQLite file behind the API server.
                # Give legitimate writes time to finish; connection PRAGMAs
                # below also enable WAL so readers don't block those writes.
                "timeout": 30,
            }
            # SQLite uses StaticPool / SingletonThreadPool depending on
            # url; explicit pool_size/max_overflow/pool_timeout don't
            # apply (and SQLAlchemy will raise if passed). Keep SQLite
            # kwargs minimal — every pool tuning knob in this file is
            # for the Postgres-backed engines only.
            engine_kwargs: dict[str, object] = {"future": True}
        else:
            # TCP keepalive on the Postgres socket. Without these, a long-
            # running ingest or Layer-2 extraction that idles between
            # statements gets its connection silently dropped by Cloud
            # SQL's proxy / the workstation's NAT / Windows' socket
            # timer, and the NEXT UPDATE fails with
            # "Software caused connection abort (0x00002745/10053)".
            # Observed on 2026-04-20 across SC 2021 sweep + refresh-v2 +
            # Layer 2. These four kwargs map directly to libpq
            # connection parameters so psycopg forwards them to the
            # server without surprise.
            connect_args = {
                "keepalives": 1,
                "keepalives_idle": 30,
                "keepalives_interval": 10,
                "keepalives_count": 5,
                "connect_timeout": settings.db_connect_timeout_seconds,
            }
            # JIT goes last (see DISABLE_JIT_OPTION): request reads must not
            # pay a cost-threshold compile that the server default enables.
            connect_args["options"] = (
                postgres_timeout_options(
                    statement_timeout_ms=settings.db_statement_timeout_ms,
                    lock_timeout_ms=settings.db_lock_timeout_ms,
                    idle_transaction_timeout_ms=settings.db_idle_transaction_timeout_ms,
                    existing_options=postgres_url_options(resolved_url),
                )
                + f" {DISABLE_JIT_OPTION}"
            )
            # pool_pre_ping costs one lightweight SELECT 1 per checkout
            # but turns an already-dead pooled connection into a clean
            # reconnect instead of a crash. pool_recycle caps connection
            # age so we never hang onto a TCP socket Cloud SQL has
            # quietly closed under us.
            #
            # 2026-04-29: pool_recycle dropped 1800 → 300 after a
            # multi-hour false-positive watchdog reset loop. The corpus
            # ingest script does long OCR work between DB statements
            # (RapidOCR can take 30-60s per HC PDF). Even with
            # pool_pre_ping firing on checkout, the connection can be
            # silently closed between checkout and the next statement
            # if it's held longer than Cloud SQL's idle timeout. 300s
            # (5min) recycle is well under any reasonable idle-timeout
            # threshold and the ~3ms cost of reconnecting is negligible
            # vs the cost of a failed insert + retry.
            #
            # 2026-05-04: pool_size / max_overflow / pool_timeout
            # surfaced as env-tunable settings. Defaults still match
            # SQLAlchemy's own (5 / 10 / 30) so Cloud Run instance
            # multiplication doesn't pin Cloud SQL. The ingest VM
            # overrides these via env before launching concurrent
            # backfill workers — PR #9's independent audit-row session
            # means each Layer-2 call needs 2 connections at peak, so
            # the rule of thumb is pool_size + max_overflow >=
            # 2 * concurrency + buffer.
            engine_kwargs = {
                "future": True,
                "pool_pre_ping": True,
                "pool_recycle": 300,
                "pool_size": settings.db_pool_size,
                "max_overflow": settings.db_max_overflow,
                "pool_timeout": settings.db_pool_timeout,
            }
        engine = create_engine(resolved_url, connect_args=connect_args, **engine_kwargs)
        if resolved_url.startswith("sqlite") and isinstance(engine, Engine):
            _install_sqlite_pragmas(engine)
        _ENGINE_CACHE[cache_key] = engine
        return engine


def get_session_factory(database_url: str | None = None) -> sessionmaker[Session]:
    engine = get_engine(database_url)
    factory = _SESSION_FACTORY_CACHE.get(engine)
    if factory is not None:
        return factory
    with _ENGINE_CACHE_LOCK:
        factory = _SESSION_FACTORY_CACHE.get(engine)
        if factory is None:
            factory = sessionmaker(
                bind=engine,
                class_=CaseOpsSession,
                autoflush=False,
                expire_on_commit=False,
            )
            _SESSION_FACTORY_CACHE[engine] = factory
        return factory


def session_uses_sqlite(session: Session) -> bool:
    """Return True when ``session`` is bound to a SQLite engine/connection."""

    if isinstance(session, CaseOpsSession):
        return session._uses_sqlite_bind()
    try:
        bind = session.get_bind()
    except Exception:
        return False
    engine = getattr(bind, "engine", bind)
    if isinstance(engine, Engine):
        return engine.url.get_backend_name() == "sqlite"
    dialect = getattr(bind, "dialect", None)
    return getattr(dialect, "name", None) == "sqlite"


def serialize_sqlite_writer(session: Session) -> None:
    """Acquire CaseOps' transaction-scoped SQLite writer serialization.

    Production PostgreSQL sessions are a no-op.  A plain SQLAlchemy ``Session``
    over SQLite cannot provide the process-wide ordering guarantee and is
    rejected rather than silently reintroducing the absent-row race.
    """

    if session.get_bind().dialect.name != "sqlite":
        return
    if not isinstance(session, CaseOpsSession):
        raise RuntimeError("SQLite reliability writes require CaseOpsSession.")
    session.serialize_sqlite_writer()


async def get_db_session() -> AsyncGenerator[Session]:
    """Yield a request session and finalize it without stalling the event loop.

    Reliability workflows can explicitly hold CaseOps' process-wide SQLite
    writer lock. Keeping SQLite ``close()`` on the event-loop thread releases
    that transaction-scoped lock without waiting for Starlette's worker pool.
    On PostgreSQL (and other non-SQLite backends), ``close()`` performs a
    synchronous network ``ROLLBACK`` and pool check-in, so we offload it to
    the worker threadpool under a shielded cancel scope so cancellations
    cannot leak checked-out connections and teardown never blocks concurrent
    requests under ``API_CONCURRENCY > 1``.
    """

    session_factory = get_session_factory()
    session = session_factory()
    try:
        yield session
    finally:
        if session_uses_sqlite(session):
            session.close()
        else:
            with anyio.CancelScope(shield=True):
                await run_in_threadpool(session.close)


def create_database_schema() -> None:
    Base.metadata.create_all(bind=get_engine())


def clear_engine_cache() -> None:
    with _ENGINE_CACHE_LOCK:
        _SESSION_FACTORY_CACHE.clear()
        engines = list(_ENGINE_CACHE.values())
        _ENGINE_CACHE.clear()
    for engine in engines:
        engine.dispose()
