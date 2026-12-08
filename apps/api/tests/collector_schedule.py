"""Keep full garbage collections out of test bodies.

After collection the process holds about 1.8 million objects that live for the
whole session: every collected test, the imported application and its ORM
metadata. A full garbage collection walks all of them, which takes one to three
seconds, and the collector starts one whenever enough work has built up, in the
middle of whatever test is running. A test that bounds a step by wall-clock
time fails when such a pause lands inside it, and adding or removing any test
anywhere moves where the pauses land.

Three things change that:

1. What collection built is frozen, so no collection walks it again. Reference
   counting still frees a frozen object nothing uses any more.
2. The interpreter starts a full collection once a set number of
   middle-generation collections has built up. That number is raised twenty
   times over, so on ordinary work none starts inside a test. The raised
   number still bounds how much garbage a single test can hold.
3. Between two tests, a full collection runs once the original number has
   built up. It walks only what the tests themselves created.

Freezing alone is not enough. With the long-lived heap out of the way the
interpreter starts full collections more often, and each still walks the
application the running test built.

Collections of the two young generations are untouched. They take
milliseconds and keep running inside tests.
"""

from __future__ import annotations

import gc
from typing import NamedTuple

import pytest

IN_TEST_FACTOR = 20


class _Schedule(NamedTuple):
    owner: pytest.Config
    # The interpreter's thresholds as this session found them.
    thresholds: tuple[int, int, int]
    # Middle-generation collections before a full one runs between tests, or
    # ``None`` where the interpreter has no such number.
    due: int | None


_installed: _Schedule | None = None


def full_collection_due() -> int | None:
    """Middle-generation collections after which a full one runs between
    tests, or ``None`` when the schedule is not installed."""

    return None if _installed is None else _installed.due


@pytest.hookimpl(trylast=True)
def pytest_collection_finish(session: pytest.Session) -> None:
    global _installed
    if _installed is not None:
        return
    gc.collect()
    gc.freeze()
    thresholds = gc.get_threshold()
    young, middle, old = thresholds
    if old <= 0:
        # Python 3.14.0 to 3.14.4 collect the old generation in increments and
        # report no such number. There is no schedule to move.
        _installed = _Schedule(session.config, thresholds, None)
        return
    gc.set_threshold(young, middle, old * IN_TEST_FACTOR)
    _installed = _Schedule(session.config, thresholds, old)


def collect_between_tests() -> bool:
    """Run a full collection if one is due. Returns whether it ran."""

    due = full_collection_due()
    if due is None or gc.get_count()[2] < due:
        return False
    gc.collect()
    return True


def pytest_runtest_logfinish() -> None:
    collect_between_tests()


def pytest_unconfigure(config: pytest.Config) -> None:
    global _installed
    if _installed is None or config is not _installed.owner:
        return
    # The freeze stays. The process is about to exit, and pytest's own final
    # collections would otherwise walk the whole heap five times.
    gc.set_threshold(*_installed.thresholds)
    _installed = None
