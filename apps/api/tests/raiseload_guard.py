"""CI ORM accidental lazy-load guard using SQLAlchemy 2.0 ``do_orm_execute``.

Uses two complementary hooks on ``CaseOpsSession`` (or any target ``Session``
subclass) to eliminate false positives while catching every accidental N+1 /
lazy relationship load:

1. Statement-level ``raiseload("*")`` injection on top-level ORM ``SELECT``
   statements (excluding relationship and deferred-column sub-loads). Explicit
   ``selectinload(...)`` / ``joinedload(...)`` options keep precedence over the
   wildcard ``raiseload("*")``, while any unloaded top-level or nested
   relationship immediately raises ``sqlalchemy.exc.InvalidRequestError``.
2. Runtime ``_lazy_loaded_from`` tripwire on relationship loads, catching
   accidental lazy loads even on objects already residing in the session
   identity map before the guard was activated.
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager

from sqlalchemy import event
from sqlalchemy.orm import ORMExecuteState, Session, raiseload

from caseops_api.db.session import CaseOpsSession


def _make_raiseload_listener():
    def _enforce_raiseload(orm_execute_state: ORMExecuteState) -> None:
        # Defense-in-depth tripwire: catches lazy loads even on instances
        # already loaded into the session identity map before the guard
        # entered. Eager selectinload/joinedload queries leave
        # ``_lazy_loaded_from`` as None.
        if (
            orm_execute_state.is_relationship_load
            and getattr(orm_execute_state.load_options, "_lazy_loaded_from", None) is not None
        ):
            raise AssertionError(
                f"Unexpected ORM lazy load detected: {orm_execute_state.loader_strategy_path}"
            )

        if (
            orm_execute_state.is_select
            and orm_execute_state.is_orm_statement
            and not orm_execute_state.is_relationship_load
            and not orm_execute_state.is_column_load
        ):
            orm_execute_state.statement = orm_execute_state.statement.options(raiseload("*"))

    return _enforce_raiseload


@contextmanager
def forbid_lazy_loads(
    session_class: type[Session] = CaseOpsSession,
) -> Iterator[None]:
    """Forbid accidental ORM relationship lazy loads inside the ``with`` block.

    Supports arbitrary nesting (each entry registers and removes its own
    listener closure) and works cleanly with ``session.get(...)``, ORM
    ``select(...)``, explicit ``selectinload``/``joinedload`` chains, Core
    ``select(Table)``, and aggregate/scalar selects.
    """
    listener = _make_raiseload_listener()
    event.listen(session_class, "do_orm_execute", listener)
    try:
        yield
    finally:
        event.remove(session_class, "do_orm_execute", listener)
