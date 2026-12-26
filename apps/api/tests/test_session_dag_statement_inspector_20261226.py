"""Bounded DAG statement inspection for CaseOpsSession read/lock tracking.

Production ``CaseOpsSession`` hooks inspect every statement executed in an
unwritten/unlocked transaction to prove read-only status and detect ``FOR
UPDATE`` row locks. Multi-stage CTE pipelines (such as IP portfolio families
and renewal tracker reads) share CTE and subquery objects across dozens of
column references; naive ``visitors.iterate`` expands shared nodes as a tree
and grows exponentially with pipeline depth, burning seconds of Python CPU on
empty 0-row queries.

These regressions prove:
* Shared CTE DAGs visit each unique Visitable node once (linear time).
* Recursive CTE reads and real ORM ``with_only_columns`` projections remain
  accepted on both PostgreSQL and SQLite dialects.
* Writable/DML, ``TextClause``, ``TextualSelect``, ``FOR UPDATE``, qualified
  functions, opaque non-Visitable nodes, cyclic graphs, and over-bound DAGs
  all fail closed (``_proven_read_statement -> False``,
  ``_statement_acquires_row_lock -> True``).
* Strong references prevent lazy-child identity reuse and identity tracking
  never invokes SQL ``__eq__`` / ``__hash__``.
"""

from __future__ import annotations

import weakref
from time import perf_counter

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, func, insert, literal, select, text, update
from sqlalchemy.dialects import postgresql, sqlite
from sqlalchemy.sql.selectable import SelectBase
from sqlalchemy.sql.visitors import Visitable

from caseops_api.db import session as db_session
from caseops_api.db.models import Company, IpDocketRecord, TrademarkApplication
from caseops_api.db.session import (
    _proven_read_statement,
    _statement_acquires_row_lock,
    get_session_factory,
)
from tests.test_auth_company import auth_headers, bootstrap_company


class _FakeSelectNode(SelectBase):
    """Minimal SelectBase/Visitable graph node for DAG bound and cycle tests."""

    is_select = True
    is_dml = False
    _for_update_arg = None

    def __init__(self, edges=()):
        self.edges = list(edges)

    def get_children(self, **kwargs):
        return iter(self.edges)


def _diamond_cte_statement(depth: int = 12):
    """Build a shared-CTE diamond whose tree walk has >2**depth paths."""
    current = select(literal(1).label("a"), literal(2).label("b")).cte("stage_0")
    for idx in range(1, depth):
        current = select(
            (current.c.a + current.c.b).label("a"),
            (current.c.a - current.c.b).label("b"),
        ).cte(f"stage_{idx}")
    return select(current.c.a, current.c.b)


def test_shared_cte_diamond_visits_each_unique_node_once_in_linear_time(monkeypatch) -> None:
    statement = _diamond_cte_statement(depth=12)
    # Count get_children calls on all unique nodes discovered in one DAG pass.
    unique_nodes = list(db_session._iter_statement_dag(statement))
    assert len(unique_nodes) < 400

    calls: list[int] = []
    for node in unique_nodes:
        original = node.get_children
        node_id = id(node)

        def _wrapped(*args, _orig=original, _nid=node_id, **kwargs):
            calls.append(_nid)
            return _orig(*args, **kwargs)

        monkeypatch.setattr(node, "get_children", _wrapped)

    started = perf_counter()
    assert _proven_read_statement(statement) is True
    elapsed_read = perf_counter() - started
    assert len(calls) == len(set(calls)) == len(unique_nodes)
    assert elapsed_read < 0.5

    calls.clear()
    started = perf_counter()
    assert _statement_acquires_row_lock(statement) is False
    elapsed_lock = perf_counter() - started
    assert len(calls) == len(set(calls)) == len(unique_nodes)
    assert elapsed_lock < 0.5


@pytest.mark.parametrize("dialect", [postgresql.dialect(), sqlite.dialect()], ids=["pg", "sqlite"])
def test_recursive_cte_and_orm_with_only_columns_are_accepted_on_both_dialects(dialect) -> None:
    seed = select(literal(1).label("n")).cte("recursive_counter", recursive=True)
    recursive = seed.union_all(select(seed.c.n + 1).where(seed.c.n < 4))
    recursive_select = select(recursive.c.n)
    assert _proven_read_statement(recursive_select) is True
    assert _statement_acquires_row_lock(recursive_select) is False
    compiled_recursive = recursive_select.compile(dialect=dialect).statement
    assert _proven_read_statement(compiled_recursive) is True
    assert _statement_acquires_row_lock(compiled_recursive) is False

    # Real ORM with_only_columns projection retains ORM entity containers that
    # are Visitable but not ClauseElement instances.
    orm_projection = (
        select(TrademarkApplication, IpDocketRecord)
        .join(IpDocketRecord, IpDocketRecord.id == TrademarkApplication.docket_id)
        .with_only_columns(
            TrademarkApplication.id.label("application_id"),
            IpDocketRecord.id.label("docket_id"),
        )
    )
    assert _proven_read_statement(orm_projection) is True
    assert _statement_acquires_row_lock(orm_projection) is False
    compiled_orm = orm_projection.compile(dialect=dialect).statement
    assert _proven_read_statement(compiled_orm) is True
    assert _statement_acquires_row_lock(compiled_orm) is False

    # Locked sibling MUST be detected as acquiring a row lock.
    locked_orm = orm_projection.with_for_update()
    assert _statement_acquires_row_lock(locked_orm) is True


def test_late_hidden_dml_text_and_row_locks_after_shared_ctes_are_rejected() -> None:
    shared = _diamond_cte_statement(depth=8)
    dml_insert = insert(Company).values(id="x", name="X", slug="x", tenant_key="x")
    dml_update = update(Company).values(name="Y")
    dml_delete = delete(Company)
    raw_text = text("SELECT 1")
    textual_select = text("SELECT 1 AS a").columns()
    qualified_func = select(func.pg_catalog.replace("a", "a", "b"))

    for forbidden in (dml_insert, dml_update, dml_delete, raw_text, textual_select, qualified_func):
        wrapped = _FakeSelectNode([shared, shared, forbidden])
        assert _proven_read_statement(wrapped) is False

    locked_leaf = select(Company.id).with_for_update()
    wrapped_locked = _FakeSelectNode([shared, shared, locked_leaf])
    assert _statement_acquires_row_lock(wrapped_locked) is True


@pytest.mark.parametrize("opaque", [None, object(), "SELECT 1"], ids=["none", "object", "str"])
def test_opaque_non_visitable_children_fail_closed(opaque) -> None:
    node = _FakeSelectNode([opaque])
    assert _proven_read_statement(node) is False
    assert _statement_acquires_row_lock(node) is True


@pytest.mark.parametrize("size", [1, 2, 25], ids=["self", "pair", "chain"])
def test_cyclic_statement_graphs_fail_closed(size: int) -> None:
    nodes = [_FakeSelectNode() for _ in range(size)]
    for idx, node in enumerate(nodes):
        node.edges = [nodes[(idx + 1) % size]]
    assert _proven_read_statement(nodes[0]) is False
    assert _statement_acquires_row_lock(nodes[0]) is True


def test_unique_node_and_raw_edge_limits_fail_closed(monkeypatch) -> None:
    monkeypatch.setattr(db_session, "_MAX_STATEMENT_UNIQUE_NODES", 25)
    monkeypatch.setattr(db_session, "_MAX_STATEMENT_RAW_EDGES", 40)

    # Exactly at unique-node limit -> passes.
    head = _FakeSelectNode()
    cur = head
    for _ in range(24):
        nxt = _FakeSelectNode()
        cur.edges = [nxt]
        cur = nxt
    assert _proven_read_statement(head) is True
    assert _statement_acquires_row_lock(head) is False

    # One node over limit -> fails closed.
    cur.edges = [_FakeSelectNode()]
    assert _proven_read_statement(head) is False
    assert _statement_acquires_row_lock(head) is True

    # Duplicate edges charged before deduplication: 40 passes, 41 fails closed.
    leaf = _FakeSelectNode()
    at_edge_limit = _FakeSelectNode([leaf] * 40)
    assert _proven_read_statement(at_edge_limit) is True
    assert _statement_acquires_row_lock(at_edge_limit) is False

    over_edge_limit = _FakeSelectNode([leaf] * 41)
    assert _proven_read_statement(over_edge_limit) is False
    assert _statement_acquires_row_lock(over_edge_limit) is True


def test_strong_references_and_identity_dedup_avoid_sql_equality() -> None:
    retained: weakref.WeakSet = weakref.WeakSet()

    class _LazySelect(_FakeSelectNode):
        def get_children(self, **kwargs):
            for idx in range(50):
                assert len(retained) == idx
                child = _FakeSelectNode()
                retained.add(child)
                yield child

    assert _proven_read_statement(_LazySelect()) is True

    class _IdentityOnly(Visitable):
        def get_children(self, **kwargs):
            return ()

        def __eq__(self, other):
            raise AssertionError("SQL equality must not be invoked during DAG deduplication")

        __hash__ = None

    left, right = _IdentityOnly(), _IdentityOnly()
    assert _proven_read_statement(_FakeSelectNode([left, right, left, right])) is True


def test_locked_transaction_short_circuits_subsequent_row_lock_scans(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    bootstrap = bootstrap_company(client)
    _ = auth_headers(str(bootstrap["access_token"]))
    company_id = str(bootstrap["company"]["id"])

    lock_checks = 0
    original_lock_check = db_session._statement_acquires_row_lock

    def _counting_lock_check(statement) -> bool:
        nonlocal lock_checks
        lock_checks += 1
        return original_lock_check(statement)

    monkeypatch.setattr(db_session, "_statement_acquires_row_lock", _counting_lock_check)

    with get_session_factory()() as session:
        session.scalar(
            select(Company.id).where(Company.id == company_id).with_for_update()
        )
        assert session.has_read_only_unlocked_transaction() is False
        checks_after_lock = lock_checks
        assert checks_after_lock >= 1
        for _ in range(5):
            session.scalar(select(Company.id).where(Company.id == company_id))
        assert lock_checks == checks_after_lock
        assert session.has_read_only_unlocked_transaction() is False
        session.rollback()
