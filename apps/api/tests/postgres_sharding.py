"""Partition the complete marked collection and reconcile every executed node."""

from __future__ import annotations

import argparse
import json
import os
import re
from datetime import datetime
from pathlib import Path
from xml.etree import ElementTree

import pytest

# Source685 hosted run40634043720 measured complete phase costs. Retain this
# sixteen-parent inventory, including these four routes, when splitting32 jobs.
_MEASURED_SIXTEEN_SHARD_DESTINATIONS = {
    (
        "tests/test_ip_import_review_gaps_20261013.py::"
        "test_thousand_same_mark_distinct_applicants_commit_has_linear_materialization"
    ): 10,
    (
        "tests/test_matter_readthrough_page_worker_20261028_postgres.py::"
        "test_named_0008_waits_for_acknowledged_historical_source_writer_"
        "before_current_head[hearing_pack_items]"
    ): 3,
    (
        "tests/test_matter_readthrough_page_worker_20261028_postgres.py::"
        "test_named_0008_waits_for_acknowledged_historical_source_writer_"
        "before_current_head[hearing_packs]"
    ): 6,
    (
        "tests/test_matter_readthrough_page_worker_20261028_postgres.py::"
        "test_named_0008_waits_for_acknowledged_historical_source_writer_"
        "before_current_head[recommendation_decisions]"
    ): 16,
}

# CI43916301900 measured132 complete cases in both children of parent3:
# child3 used188.42 phase seconds, child19 used633.54 and crossed its unchanged
# twelve-minute job bound after native exit0. Exchange the108.81-second backfill
# with the0.017-second guard only when both retain opposite reviewed children.
# This preserves every parent, child count, test body and timeout.
_READTHROUGH_BACKFILL = (
    "tests/test_matter_readthrough_page_migration_20261028.py::"
    "test_named_0007_to_0008_backfill_old_column_crud_and_restart_preserve_every_source[postgres]"
)
_MEASURED_CHILD_EXCHANGES = {
    3: ((
        _READTHROUGH_BACKFILL,
        "tests/test_ip_upload_admission_postgres.py::"
        "test_ip_upload_sqlite_guard_uses_actual_legacy_transaction_state[explicit-begin-True]",
    ),),
    # CI44993022903 recorded 242.32 and 640.65 phase seconds in children 6 and
    # 22. The latter passed all 132 cases but crossed the twelve-minute job
    # deadline. Move the two measured readthrough cases (107.57s and 110.39s)
    # against two measured counterparts under 0.07s, only in the observed
    # direction and only when both still belong to this same parent.
    6: (
        (
            _READTHROUGH_BACKFILL,
            "tests/test_drive_attachment_admission_postgres.py::"
            "test_drive_metadata_review_preserves_dirty_caller[ignore]",
        ),
        (
            "tests/test_matter_readthrough_page_worker_20261028_postgres.py::"
            "test_named_0008_waits_for_acknowledged_historical_source_writer_before_current_head[hearing_packs]",
            "tests/test_notice_upload_admission_postgres.py::"
            "test_upload_cannot_release_an_externally_owned_connection_transaction"
            "[False-True-create_savepoint-ip-False]",
        ),
    ),
    # CI47639806623 recorded449.41 and628.95 phase seconds in children16/32.
    # Child32 passed136 cases but reached the unchanged12-minute job deadline
    # before its native exit receipt completed. Exchange only this observed
    # 116.78-second case and its0.028-second counterpart within parent16.
    16: ((
        "tests/test_matter_readthrough_page_worker_20261028_postgres.py::"
        "test_named_0008_waits_for_acknowledged_historical_source_writer_"
        "before_current_head[recommendation_decisions]",
        "tests/test_postgres_validation.py::"
        "test_invoice_number_cannot_be_rewritten_on_postgres",
    ),),
}

# CI46993837181 recorded 615.55 and 350.79 phase seconds in children 12 and 28.
# Child 12 passed all 135 cases but crossed the twelve-minute job deadline.
# Move its measured 149.43-second renewal case against a 0.026-second
# counterpart, the opposite direction to the exchanges above, only when both
# still belong to parent 12 in the observed children.
_MEASURED_FIRST_CHILD_EXCHANGES = {
    12: ((
        "tests/test_ip_renewal_tracker_postgres_20261015.py::"
        "test_dense_retained_history_bounds_actual_current_reads_and_catchup",
        "tests/test_postgres_validation.py::"
        "test_invoice_amounts_remain_updatable_on_postgres",
    ),),
    # CI47739416380 recorded 624.74 and 308.33 phase seconds in children 16 and
    # 32. Child 16 passed all 137 cases but crossed the twelve-minute job
    # deadline, and again on rerun: sixteen cases added earlier in sort order
    # moved this 98.32-second sibling of the decisions case exchanged above into
    # the same child. Move it against a measured 0.058-second counterpart, only
    # when both still belong to parent 16 in the observed children.
    16: ((
        "tests/test_matter_readthrough_page_worker_20261028_postgres.py::"
        "test_named_0008_waits_for_acknowledged_historical_source_writer_"
        "before_current_head[recommendation_options]",
        "tests/test_postgres_validation.py::"
        "test_iplf057a_madrid_tenant_fks_and_designation_identity_on_postgres",
    ),),
}


def partition(nodeids: list[str], shard: int, total: int) -> list[str]:
    if type(shard) is not int or type(total) is not int or not 1 <= shard <= total <= 32:
        raise ValueError("Require 1 <= shard <= total <= 32")
    if (
        type(nodeids) is not list
        or not nodeids
        or any(type(node) is not str or not node for node in nodeids)
        or len(set(nodeids)) != len(nodeids)
    ):
        raise ValueError("The complete PostgreSQL collection must be nonempty and unique")
    ordered = sorted(nodeids)
    if total == 32:
        parent = (shard - 1) % 16 + 1
        parent_nodes = partition(nodeids, parent, 16)
        child = int(shard > 16)
        # ABBA remains the default split of each frozen sixteen-shard parent.
        children = {node: (index + 1) // 2 % 2
                    for index, node in enumerate(parent_nodes)}
        for heavy, light in _MEASURED_CHILD_EXCHANGES.get(parent, ()):
            if children.get(heavy) == 1 and children.get(light) == 0:
                children[heavy], children[light] = 0, 1
        for heavy, light in _MEASURED_FIRST_CHILD_EXCHANGES.get(parent, ()):
            if children.get(heavy) == 0 and children.get(light) == 1:
                children[heavy], children[light] = 1, 0
        selected = [
            node for node in parent_nodes if children[node] == child
        ]
    elif total == 16:
        selected = [
            node
            for index, node in enumerate(ordered)
            if _MEASURED_SIXTEEN_SHARD_DESTINATIONS.get(node, index % total + 1) == shard
        ]
    else:
        selected = ordered[shard - 1 :: total]
    if not selected:
        raise ValueError("A PostgreSQL shard may not be empty")
    return selected


def pytest_addoption(parser):
    group = parser.getgroup("postgres-sharding")
    group.addoption("--postgres-shard", type=int, required=True)
    group.addoption("--postgres-shards", type=int, required=True)
    group.addoption("--postgres-inventory", required=True)


@pytest.hookimpl(trylast=True)
def pytest_collection_modifyitems(config, items):
    if any(item.get_closest_marker("postgres") is None for item in items):
        raise pytest.UsageError("PostgreSQL sharding requires the complete -m postgres selection")
    nodeids = sorted(item.nodeid for item in items)
    shard, total = config.getoption("--postgres-shard"), config.getoption("--postgres-shards")
    try:
        selected = partition(nodeids, shard, total)
    except ValueError as exc:
        raise pytest.UsageError(str(exc)) from exc
    target = Path(config.getoption("--postgres-inventory"))
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps({"shard": shard, "total": total, "nodeids": nodeids,
                                  "selected": selected}, indent=2), encoding="utf-8")
    selected_set = set(selected)
    config.hook.pytest_deselected(items=[item for item in items if item.nodeid not in selected_set])
    items[:] = [item for item in items if item.nodeid in selected_set]


def _junit_identity(nodeid: str) -> tuple[str, str]:
    module, *parts = nodeid.split("::")
    return ".".join([module.removesuffix(".py").replace("/", "."), *parts[:-1]]), parts[-1]


def _verify_native_exit(folder: Path, shard: int, source_sha: str) -> None:
    row = json.loads((folder / f"postgres-native-exit-{shard}.json").read_text(encoding="utf-8"))
    if type(row) is not dict or set(row) != {
        "schema_version", "stage", "source_sha", "launcher_pid", "child_pid", "planned_at",
        "started_at", "finished_at", "native_returncode", "native_signal", "exit_code",
        "publication_errors", "runtime",
    }:
        raise ValueError("PostgreSQL native exit receipt schema is not current")
    runtime = row.get("runtime", {})
    if (
        type(row.get("schema_version")) is not int or row["schema_version"] != 1
        or row.get("stage") != "exited" or row.get("source_sha") != source_sha
        or type(row.get("launcher_pid")) is not int or row["launcher_pid"] <= 0
        or type(row.get("child_pid")) is not int or row["child_pid"] <= 0
        or row["child_pid"] == row["launcher_pid"]
        or type(row.get("native_returncode")) is not int or row["native_returncode"] != 0
        or row.get("native_signal", "missing") is not None
        or type(row.get("exit_code")) is not int or row["exit_code"] != 0
        or row.get("publication_errors") != []
        or type(runtime) is not dict or set(runtime) != {
            "executable", "resolved", "sha256", "bytes", "device", "inode",
        }
        or type(runtime.get("bytes")) is not int or runtime["bytes"] <= 0
        or type(runtime.get("sha256")) is not str
        or not re.fullmatch(r"[0-9a-f]{64}", runtime["sha256"])
        or any(type(runtime.get(key)) is not int or runtime[key] < 0
               for key in ("device", "inode"))
        or any(type(runtime.get(key)) is not str or not Path(runtime[key]).is_absolute()
               for key in ("executable", "resolved"))
    ):
        raise ValueError("PostgreSQL native exit receipt is incomplete or unsuccessful")
    try:
        values = [row[key] for key in ("planned_at", "started_at", "finished_at")]
        if any(type(value) is not str or not value.endswith("+00:00") for value in values):
            raise ValueError("Require explicit UTC observations")
        times = [datetime.fromisoformat(value) for value in values]
        if not times[0] <= times[1] <= times[2]:
            raise ValueError("Native observations are not ordered")
        journal = [json.loads(line) for line in
                   (folder / f"postgres-shard-{shard}.jsonl").read_text().splitlines()]
        if journal[0] != {"event": "session_started", "pid": row["child_pid"]}:
            raise ValueError("Native child does not own the recorded pytest session")
        if (type(journal[-1]) is not dict or type(journal[-1].get("exitstatus")) is not int
                or journal[-1] != {"event": "session_finished", "exitstatus": 0}):
            raise ValueError("The native pytest session did not complete")
    except (OSError, KeyError, IndexError, TypeError, ValueError) as error:
        raise ValueError("PostgreSQL native exit observations do not reconcile") from error


def verify_reports(
    folder: Path, total: int, *, require_native_exit: bool = False, source_sha: str | None = None,
) -> dict:
    if require_native_exit:
        source_sha = os.getenv("GITHUB_SHA") if source_sha is None else source_sha
        expected = {folder / f"postgres-native-exit-{shard}.json"
                    for shard in range(1, total + 1)}
        if (type(source_sha) is not str or not re.fullmatch(r"[0-9a-f]{40}", source_sha)
                or set(folder.glob("postgres-native-exit-*.json")) != expected):
            raise ValueError("Missing, unexpected or unbound PostgreSQL native exit receipts")
    inventories = sorted(folder.glob("postgres-shard-*.json"))
    reports = sorted(folder.glob("postgres-shard-*.xml"))
    if len(inventories) != total or len(reports) != total:
        raise ValueError("Missing or unexpected PostgreSQL shard artifacts")
    complete = None
    seen_shards: set[int] = set()
    executed: set[str] = set()
    for path in inventories:
        row = json.loads(path.read_text(encoding="utf-8"))
        shard = row["shard"]
        if row["total"] != total or shard in seen_shards:
            raise ValueError("Conflicting or duplicate PostgreSQL shard identity")
        seen_shards.add(shard)
        if complete is None:
            complete = row["nodeids"]
        if row["nodeids"] != complete or row["selected"] != partition(complete, shard, total):
            raise ValueError("PostgreSQL shard collection or partition drifted")
        report = folder / f"postgres-shard-{shard}.xml"
        cases = list(ElementTree.parse(report).iter("testcase"))
        expected = {_junit_identity(nodeid) for nodeid in row["selected"]}
        actual = {(case.get("classname"), case.get("name")) for case in cases}
        if len(cases) != len(expected) or actual != expected:
            raise ValueError("Executed PostgreSQL identities do not match the shard inventory")
        if any(
            case.find(tag) is not None
            for case in cases for tag in ("skipped", "failure", "error")
        ):
            raise ValueError("PostgreSQL acceptance contains a skipped, failed or errored node")
        executed.update(row["selected"])
        if require_native_exit:
            _verify_native_exit(folder, shard, source_sha)
    if seen_shards != set(range(1, total + 1)) or executed != set(complete or []):
        raise ValueError("PostgreSQL acceptance did not execute the entire collection")
    result = {"status": "passed", "shards": total, "collected": len(executed), "skipped": 0}
    if require_native_exit:
        result.update(native_exit_receipts=total, source_sha=source_sha)
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("folder", type=Path)
    parser.add_argument("--total", type=int, required=True)
    parser.add_argument("--require-native-exit", action="store_true")
    args = parser.parse_args()
    print(json.dumps(verify_reports(args.folder, args.total,
                                    require_native_exit=args.require_native_exit)))
