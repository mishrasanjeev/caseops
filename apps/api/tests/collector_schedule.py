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

import pytest

IN_TEST_FACTOR = 20

# The interpreter's own number of middle-generation collections before a full
# one, read when collection finishes. ``None`` until the schedule is installed.
_due: int | None = None
_thresholds_before: tuple[int, int, int] | None = None
_owner: pytest.Config | None = None


def full_collection_due() -> int | None:
    """Middle-generation collections after which a full one runs between
    tests, or ``None`` when the schedule is not installed."""

    return _due


@pytest.hookimpl(trylast=True)
def pytest_collection_finish(session: pytest.Session) -> None:
    global _due, _thresholds_before, _owner
    if _owner is not None:
        return
    _owner = session.config
    gc.collect()
    gc.freeze()
    young, middle, old = gc.get_threshold()
    if old <= 0:
        # Python 3.14.0 to 3.14.4 collect the old generation in increments and
        # report no such number. There is no schedule to move.
        return
    _thresholds_before = (young, middle, old)
    _due = old
    gc.set_threshold(young, middle, old * IN_TEST_FACTOR)


def collect_between_tests() -> bool:
    """Run a full collection if one is due. Returns whether it ran."""

    if _due is None or gc.get_count()[2] < _due:
        return False
    gc.collect()
    return True


def pytest_runtest_logfinish() -> None:
    collect_between_tests()


def pytest_unconfigure(config: pytest.Config) -> None:
    global _due, _thresholds_before, _owner
    if config is not _owner:
        return
    if _thresholds_before is not None:
        gc.set_threshold(*_thresholds_before)
    # The freeze stays. The process is about to exit, and pytest's own final
    # collections would otherwise walk the whole heap five times.
    _due = None
    _thresholds_before = None
    _owner = None
