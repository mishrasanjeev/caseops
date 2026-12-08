"""A full garbage collection must not start inside a test on ordinary work.

After collection the process holds about 1.8 million long-lived objects. Every
full collection used to walk all of them, in the middle of whatever test was
running: a pause of one to three seconds, about twenty times in one PostgreSQL
shard. Where the pauses fell depended only on how many tests existed, so a
pull request that added four unrelated tests moved one onto a test that bounds
a step at 0.3 seconds, and that test then failed on every run of that pull
request (#756, 7 December 2026).

``tests.collector_schedule`` freezes what collection built, stops full
collections from starting inside a test, and runs them between tests instead.
"""

from __future__ import annotations

import gc

import pytest

from tests import collector_schedule


def test_the_schedule_is_installed_for_this_session(request: pytest.FixtureRequest) -> None:
    assert request.config.pluginmanager.hasplugin("tests.collector_schedule")
    assert collector_schedule.full_collection_due() is not None
    # The collection between tests is a hook: it runs only while registered.
    assert any(
        implementation.plugin is collector_schedule
        for implementation in request.config.hook.pytest_runtest_logfinish.get_hookimpls()
    )


def test_what_collection_built_is_out_of_the_collectors_reach(
    request: pytest.FixtureRequest,
) -> None:
    assert gc.get_freeze_count() > 0, "nothing was frozen after collection"

    # The collected tests are the last long-lived objects pytest creates, so
    # this test's own item is frozen only if the freeze came after collection.
    # ``gc.get_objects()`` lists what the collector still walks.
    item = request.node
    assert gc.is_tracked(item)
    assert not any(candidate is item for candidate in gc.get_objects()), (
        "the collected tests are still walked by every full garbage collection"
    )


def test_no_full_collection_starts_inside_a_test_on_ordinary_work() -> None:
    due = collector_schedule.full_collection_due()
    assert due is not None
    assert gc.get_threshold()[2] == due * collector_schedule.IN_TEST_FACTOR > due

    # The interpreter starts a full collection when more middle-generation
    # collections than its threshold have built up and the objects that have
    # newly grown old are at least a quarter of those it already knew. Meet
    # both conditions for the original threshold, then allocate so that it
    # decides what to collect.
    gc.collect()
    known_old = len(gc.get_objects())
    full_before = gc.get_stats()[2]["collections"]
    for _ in range(due + 2):
        gc.collect(1)
    assert gc.get_count()[2] > due
    size = min(max(50_000, known_old), 1_000_000)
    assert len([[index] for index in range(size)]) == size
    assert gc.get_stats()[2]["collections"] == full_before


def test_a_full_collection_runs_between_tests_once_the_usual_work_has_built_up() -> None:
    due = collector_schedule.full_collection_due()
    assert due is not None

    gc.collect()
    assert collector_schedule.collect_between_tests() is False

    for _ in range(due):
        gc.collect(1)
    full_before = gc.get_stats()[2]["collections"]
    # The hook itself, as pytest calls it after each test.
    collector_schedule.pytest_runtest_logfinish()
    assert gc.get_stats()[2]["collections"] == full_before + 1
    assert gc.get_count()[2] == 0


def test_objects_a_test_creates_are_still_collected() -> None:
    class Node:
        def __init__(self) -> None:
            self.other: Node | None = None

    first, second = Node(), Node()
    first.other, second.other = second, first
    marker = id(first)
    assert any(id(candidate) == marker for candidate in gc.get_objects())

    del first, second
    assert gc.collect() >= 2
    assert not any(type(candidate) is Node for candidate in gc.get_objects())
