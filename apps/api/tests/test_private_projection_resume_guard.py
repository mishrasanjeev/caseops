from __future__ import annotations

import copy
import json
import re
import socket
import subprocess
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
import yaml

from tests.test_batch5_release_wiring import batch5_capture as _batch5_capture
from tests.test_batch5_release_wiring import capture as _native_capture
from tests.test_batch5_release_wiring import evidence as native_evidence
from tests.test_scheduler_inventory import INVENTORY_PATH
from tests.test_scheduler_inventory import scheduler_inventory as guard

capture = _native_capture
batch5_capture = _batch5_capture

SCHEDULER = guard.PRIVATE_PROJECTION_SCHEDULER
JOB = "caseops-private-projection-maintenance"
SHA = "a" * 40
IMAGE = "registry.example/caseops-api@sha256:" + "b" * 64
SERVICE_TAG_IMAGE = "registry.example/caseops-api:release-tag"
API_REVISION = "caseops-api-test-revision"
RUN_ID = 12345
NAMES = (f"{JOB}-second", f"{JOB}-first", f"{JOB}-historical-blocked")
REQUIRED_JOBS = (
    "Resolve exact production release",
    "Prod Playwright (tester)",
    "Prod Playwright (public-pages)",
    "Prod Playwright (test-legal-readonly)",
    "Prod Playwright (tester-catalog)",
    "Prod Playwright (legacy)",
    "Prod Playwright (supporting)",
    "Prod Playwright (patent-statute)",
    "Prod Playwright (test-legal-core-a)",
    "Prod Playwright (test-legal-core-b)",
    "Prod Playwright (test-legal-batches-a)",
    "Prod Playwright (test-legal-batches-b)",
    "Prod Playwright (test-legal-recent)",
    "Prod Playwright (nova-dec03)",
    "Record exact-release evidence",
)
NEW_PARTITION_SUITES = (
    "public-pages", "test-legal-readonly", "test-legal-core-a", "test-legal-core-b",
    "test-legal-batches-a", "test-legal-batches-b", "test-legal-recent", "nova-dec03",
)
# Names that earlier splits retired. The last four ran two of today's VMs in
# one job until 2026-12-10, when both reached the 38-minute limit. None may
# stand in for a current role.
RETIRED_UNSPLIT_NAMES = (
    "Prod Playwright (test-legal-write-oct13)",
    "Prod Playwright (test-legal-write-oct13) (test-legal-write-oct13)",
    "Prod Playwright (test-legal-core)",
    "Prod Playwright (test-legal-core) (test-legal-core)",
    "Prod Playwright (test-legal-batches)",
    "Prod Playwright (test-legal-batches) (test-legal-batches)",
)
MATRIX_ALIAS_SUITES = ("tester", *NEW_PARTITION_SUITES)
BATCH5_NATIVE_ROLES = ("batch5-desktop", "batch5-mobile")


def stamp(value: datetime) -> str:
    return value.isoformat().replace("+00:00", "Z")


def evidence(monkeypatch):
    now = datetime.now(UTC)
    qa_end = now - timedelta(minutes=15)
    first_start = now - timedelta(minutes=12)
    first_end = now - timedelta(minutes=11)
    second_start = now - timedelta(minutes=10)
    second_end = now - timedelta(minutes=9)
    times = {
        NAMES[0]: (second_start, second_end),
        NAMES[1]: (first_start, first_end),
        NAMES[2]: (now - timedelta(minutes=20), now - timedelta(minutes=19)),
    }
    state = {
        "qa_end": qa_end,
        "active": False,
        "latest": True,
        "qa_sha": SHA,
        "qa_conclusion": "success",
        "release_log": (
            f"Record exact serving identity release_sha={SHA} api_revision={API_REVISION}"
        ),
        "service_image": SERVICE_TAG_IMAGE,
        "service_revision": API_REVISION,
        "service_traffic": [{
            "revisionName": API_REVISION, "percent": 100,
            "latestRevision": True,
        }],
        "revision_image": IMAGE,
        "latest_execution": NAMES[0],
        "missing_log": False,
        "active_on_second_check": False,
        "queued_checks": 0,
        "execution_images": {name: IMAGE for name in NAMES},
        "times": times,
        "records": {},
        "calls": [],
        "qa_jobs": None,
        "access_token": "token",
        # None derives the newest-first v2 page from ``times`` at request time.
        "v2_executions": None,
        "v2_next_page_token": "older-history",
        "v2_requests": [],
        "log_offsets": {},
        "duplicate_log": False,
    }

    def report(name: str, rebuilds: int) -> dict:
        start, end = times[name]
        return {
            "mode": "maintain", "status": "ok", "severity": "INFO",
            "release_blocked": False, "event_lag_slo_seconds": 300,
            "candidate_scan_truncated": False, "candidate_company_count": 1,
            "rebuild_count": rebuilds,
            "started_at": stamp(start + timedelta(seconds=1)),
            "completed_at": stamp(end - timedelta(seconds=1)),
            "companies": [{
                "company_id": "qa-tenant", "rebuilt": bool(rebuilds),
                "pending_event_count_after": 0, "failed_event_count_after": 0,
                "repair_deferred": False, "repair_lag_slo_breached": False,
                "lag_slo_breached_before_recovery": False, "blockers_after": [],
                "oldest_pending_lag_seconds_before": 120,
                "oldest_repair_lag_seconds_after": None,
            }],
        }

    state["records"] = {NAMES[0]: report(NAMES[0], 0), NAMES[1]: report(NAMES[1], 1)}
    state["records"][NAMES[2]] = report(NAMES[2], 0)
    state["records"][NAMES[2]]["status"] = "blocked"
    state["records"][NAMES[2]]["release_blocked"] = True
    state["records"][NAMES[2]]["companies"][0]["oldest_repair_lag_seconds_after"] = 701
    state["records"][NAMES[2]]["companies"][0]["repair_lag_slo_breached"] = True
    inventory = guard.load_inventory(INVENTORY_PATH)
    private_job = next(row for row in inventory["jobs"] if row["scheduler_name"] == SCHEDULER)

    def fake_gh(arguments):
        state["calls"].append(("gh", arguments))
        if "--status" in arguments:
            if arguments[arguments.index("--status") + 1] == "queued":
                state["queued_checks"] += 1
                if state["active_on_second_check"] and state["queued_checks"] > 1:
                    state["active"] = True
            return [{"databaseId": 999}] if state["active"] else []
        if arguments[1] == "list":
            if not state["latest"]:
                return []
            return [{
                "databaseId": RUN_ID, "event": "workflow_dispatch",
                "headSha": state["qa_sha"], "status": "completed",
                "conclusion": state["qa_conclusion"],
            }]
        return {
            "databaseId": RUN_ID, "event": "workflow_dispatch",
            "headSha": state["qa_sha"], "status": "completed",
            "conclusion": state["qa_conclusion"],
            "workflowName": "Prod verification (Playwright)",
            "jobs": copy.deepcopy(state["qa_jobs"]) if state["qa_jobs"] is not None else [{
                "name": name, "databaseId": index + 101,
                "status": "completed", "conclusion": "success",
                "startedAt": stamp(state["qa_end"] - timedelta(seconds=1)),
                "completedAt": stamp(state["qa_end"]),
            } for index, name in enumerate(REQUIRED_JOBS)],
        }

    def fake_gcloud(arguments, *, expect_json=False, timeout=60):
        state["calls"].append(("gcloud", arguments))
        if arguments[:3] == ["scheduler", "jobs", "resume"]:
            assert not expect_json
            return ""
        if arguments == ["auth", "print-access-token"]:
            assert not expect_json
            return state["access_token"]
        assert expect_json
        if arguments[:3] == ["run", "services", "describe"]:
            return {
                "spec": {"template": {"spec": {"containers": [
                    {"name": "api", "image": state["service_image"]}
                ]}}},
                "status": {
                    "latestReadyRevisionName": state["service_revision"],
                    "traffic": state["service_traffic"],
                },
            }
        if arguments[:3] == ["run", "revisions", "describe"]:
            assert arguments[3] == API_REVISION
            return {"spec": {"containers": [
                {"name": "api", "image": state["revision_image"]},
                {"name": "clamav", "image": "registry.example/clamav@sha256:" + "d" * 64},
            ]}}
        if arguments[:3] == ["run", "jobs", "describe"]:
            return {"status": {"latestCreatedExecution": {"name": state["latest_execution"]}}}
        if arguments[:4] == ["run", "jobs", "executions", "describe"]:
            name = arguments[4]
            start, end = state["times"][name]
            return {
                "metadata": {"name": name, "labels": {"run.googleapis.com/job": JOB}},
                "spec": {"taskCount": 1, "template": {"spec": {"containers": [{
                    "image": state["execution_images"][name],
                    "command": private_job["bootstrap"]["command"],
                    "args": private_job["bootstrap"]["args"],
                }]}}},
                "status": {
                    "startTime": stamp(start), "completionTime": stamp(end),
                    "succeededCount": 1, "failedCount": 0,
                    "conditions": [{"type": "Completed", "status": "True"}],
                },
            }
        if arguments[:2] == ["logging", "read"]:
            if state["missing_log"]:
                return []
            name = next(name for name in NAMES if f'execution_name"="{name}"' in arguments[2])
            record = state["records"][name]
            # Honour the filter's time window like Cloud Logging would.
            low, high = log_window(arguments[2])
            written = state["times"][name][1] - timedelta(seconds=1)
            written += state["log_offsets"].get(name, timedelta())
            if not low <= written <= high:
                return []
            entry = {
                "resource": {"type": "cloud_run_job", "labels": {"job_name": JOB}},
                "labels": {"run.googleapis.com/execution_name": name},
                "timestamp": stamp(written),
                "textPayload": "CASEOPS_PRIVATE_PROJECTION " + guard.json.dumps(record),
            }
            return [entry, copy.deepcopy(entry)] if state["duplicate_log"] else [entry]
        raise AssertionError(arguments)

    class V2Response:
        def __init__(self, payload):
            self.payload = payload

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

        def read(self):
            return guard.json.dumps(self.payload).encode("utf-8")

    def fake_urlopen(request, *, timeout):
        state["v2_requests"].append({
            "url": request.full_url,
            "authorization": request.get_header("Authorization"),
            "timeout": timeout,
        })
        if callable(state["v2_executions"]):
            return state["v2_executions"]()
        rows = state["v2_executions"]
        if rows is None:
            parent = (
                f"projects/{inventory['production_project']}/locations/"
                f"{inventory['location']}/jobs/{JOB}/executions"
            )
            rows = [{
                "name": f"{parent}/{name}", "job": JOB,
                "createTime": stamp(state["times"][name][0]),
            } for name in NAMES]
        payload = {"executions": rows}
        if state["v2_next_page_token"]:
            payload["nextPageToken"] = state["v2_next_page_token"]
        return V2Response(payload)

    monkeypatch.setattr(guard, "_run_gh", fake_gh)
    monkeypatch.setattr(guard, "_run_gh_text", lambda _args: state["release_log"])
    monkeypatch.setattr(guard, "run_gcloud", fake_gcloud)
    monkeypatch.setattr(
        guard, "inspect_live", lambda selected, **_kwargs: (
            [], {"result": "pass", "state": selected["jobs"][0]["desired_state"]}
        ),
    )
    monkeypatch.setattr(guard.urllib_request, "urlopen", fake_urlopen)
    monkeypatch.setattr(
        socket, "create_connection",
        lambda *_args, **_kwargs: pytest.fail("network access is forbidden"),
    )
    return inventory, state


def log_window(log_filter: str) -> tuple[datetime, datetime]:
    lows = re.findall(r'timestamp>="([^"]+)"', log_filter)
    highs = re.findall(r'timestamp<="([^"]+)"', log_filter)
    assert len(lows) == 1 and len(highs) == 1, log_filter
    return (
        datetime.fromisoformat(lows[0].replace("Z", "+00:00")),
        datetime.fromisoformat(highs[0].replace("Z", "+00:00")),
    )


def resume(inventory):
    return guard.resume_verified(
        inventory, scheduler=SCHEDULER,
        project=inventory["production_project"], region=inventory["location"],
        image=IMAGE, release_sha=SHA, qa_run_id=RUN_ID,
    )


def assert_no_resume(state):
    assert not any(
        args[:3] == ["scheduler", "jobs", "resume"]
        for kind, args in state["calls"] if kind == "gcloud"
    )


def test_private_resume_accepts_two_later_serial_clean_runs_after_historical_breach(monkeypatch):
    inventory, state = evidence(monkeypatch)
    original = copy.deepcopy(inventory)
    assert len(REQUIRED_JOBS) == 15

    result = resume(inventory)

    assert result["state"] == "ENABLED"
    assert result["private_resume_evidence"]["maintenance_executions"] == [
        NAMES[1], NAMES[0]
    ]
    assert result["private_resume_evidence"]["rebuild_counts"] == [1, 0]
    assert state["records"][NAMES[2]]["companies"][0]["oldest_repair_lag_seconds_after"] == 701
    assert sum(
        args[:3] == ["scheduler", "jobs", "resume"]
        for kind, args in state["calls"] if kind == "gcloud"
    ) == 1
    assert inventory == original


@pytest.mark.parametrize("name", REQUIRED_JOBS)
@pytest.mark.parametrize("outcome", ["missing", "failure", "cancelled", "skipped"])
def test_private_resume_requires_each_regular_job_even_with_recorded_evidence(
    monkeypatch, name, outcome,
):
    inventory, state = evidence(monkeypatch)
    original_gh = guard._run_gh

    def changed_qa(arguments):
        result = original_gh(arguments)
        if arguments[:2] == ["run", "view"]:
            if outcome == "missing":
                result["jobs"] = [job for job in result["jobs"] if job["name"] != name]
            else:
                next(job for job in result["jobs"] if job["name"] == name)[
                    "conclusion"
                ] = outcome
            if name != "Record exact-release evidence":
                assert next(job for job in result["jobs"] if job["name"] == (
                    "Record exact-release evidence"
                ))["conclusion"] == "success"
        return result

    monkeypatch.setattr(guard, "_run_gh", changed_qa)
    with pytest.raises(guard.InventoryError, match="every required QA job"):
        resume(inventory)
    assert_no_resume(state)


def _regular_dispatch_inventory(jobs):
    partitions = [
        key for key, job in jobs.items()
        if job.get("name") == "Prod Playwright (${{ matrix.suite }})"
    ]
    assert partitions == [
        "prod-playwright-shards", "prod-public-pages", "prod-test-legal-readonly",
        "prod-qa-shards", "prod-test-legal-core-a", "prod-test-legal-core-b",
        "prod-test-legal-batches-a", "prod-test-legal-batches-b",
        "prod-test-legal-recent", "prod-nova-dec03-tester",
    ], "Complete regular QA partition inventory changed"
    regular = {"Resolve exact production release", "Record exact-release evidence"}
    for key in partitions:
        regular.update("Prod Playwright (" + suite + ")"
                       for suite in jobs[key]["strategy"]["matrix"]["suite"])
    return regular


def test_private_resume_required_jobs_are_exactly_the_regular_dispatch_inventory():
    workflow_path = INVENTORY_PATH.parents[2] / ".github/workflows/prod-verify.yml"
    jobs = yaml.safe_load(workflow_path.read_text())["jobs"]
    regular = _regular_dispatch_inventory(jobs)
    assert len(regular) == 15 and set(REQUIRED_JOBS) == regular
    assert "prod-test-legal-write-oct13" not in jobs
    assert "prod-test-legal-core" not in jobs and "prod-test-legal-batches" not in jobs
    assert not regular & set(RETIRED_UNSPLIT_NAMES)
    assert "Scheduled read-only statute verification" not in regular


def test_private_resume_batch5_job_binds_both_required_native_receipts():
    workflow_path = INVENTORY_PATH.parents[2] / ".github/workflows/prod-verify.yml"
    jobs = yaml.safe_load(workflow_path.read_text())["jobs"]
    batch5 = jobs["prod-test-legal-batches-b"]
    assert batch5["strategy"]["matrix"]["suite"] == ["test-legal-batches-b"]
    assert batch5["strategy"]["max-parallel"] == 1
    step = next(row for row in batch5["steps"]
                if row.get("name") == "Run release-owned Batch5 tester acceptance")
    invocations = [line.split('caseops-prod-playwright" ', 1)[1].split(" ", 1)[0]
                   for line in step["run"].splitlines()
                   if line.strip().startswith('bash "$RUNNER_TEMP/caseops-prod-playwright" ')]
    assert invocations == list(BATCH5_NATIVE_ROLES)
    assert "set -euo pipefail" in step["run"]
    assert not step.get("continue-on-error", False)
    record = jobs["record-release-evidence"]
    assert "prod-test-legal-batches-b" in record["needs"]
    assert "needs.prod-test-legal-batches-b.result == 'success'" in record["if"]
    validation = next(row for row in record["steps"] if row.get("name") == (
        "Require current release-owned Batch5 evidence before certification"
    ))
    assert "validate --required batch5-desktop batch5-mobile" in validation["run"]
    assert "batch5-predates.json" in validation["run"] and "exit 1" in validation["run"]
    assert not validation.get("if")
    assert not validation.get("continue-on-error", False)


@pytest.mark.parametrize("role", BATCH5_NATIVE_ROLES)
@pytest.mark.parametrize("damage", [None, "missing", "failure", "duplicate"])
def test_private_resume_batch5_native_contract_requires_each_complete_positive_role(
    batch5_capture, role, damage,
):
    state = batch5_capture
    assert native_evidence.BATCH5_PROJECTS == {
        "batch5-desktop": "batch5-prod-chromium", "batch5-mobile": "batch5-prod-mobile",
    }
    for current in BATCH5_NATIVE_ROLES:
        if damage == "missing" and current == role:
            continue
        if current == role and damage == "failure":
            test = state.batch5_documents[current][1]["suites"][0]["specs"][0]["tests"][0]
            test["status"] = "unexpected"
            test["results"][0]["status"] = "failed"
        elif current == role and damage == "duplicate":
            discovery = state.batch5_documents[current][0]
            discovery["suites"][-1] = copy.deepcopy(discovery["suites"][0])
        rejected = current == role and damage in {"failure", "duplicate"}
        assert state.batch5_run(current) == int(rejected)
        if rejected:
            completion = state.root / native_evidence.EVIDENCE / current / "completion.json"
            assert not completion.exists()
    if damage is None:
        native_evidence.validate(
            state.root, list(BATCH5_NATIVE_ROLES), state.env["CASEOPS_EXPECTED_RELEASE_SHA"]
        )
    else:
        with pytest.raises((native_evidence.EvidenceError, OSError)):
            native_evidence.validate(
                state.root, list(BATCH5_NATIVE_ROLES), state.env["CASEOPS_EXPECTED_RELEASE_SHA"]
            )


@pytest.mark.parametrize("role", BATCH5_NATIVE_ROLES)
@pytest.mark.parametrize("damage", ["missing", "duplicate", "substitute"])
def test_private_resume_batch5_native_union_refuses_missing_or_duplicate_role_scope(
    tmp_path, role, damage,
):
    roles = [*native_evidence.TESTER_PARTITIONS, *BATCH5_NATIVE_ROLES]
    if damage == "missing":
        roles.remove(role)
    elif damage == "duplicate":
        roles.append(role)
    else:
        roles[roles.index(role)] = next(value for value in BATCH5_NATIVE_ROLES if value != role)
    with pytest.raises(
        native_evidence.EvidenceError, match="missing_or_duplicate_batch5_release_role"
    ):
        native_evidence.validate_batch5_release_union(tmp_path, roles, "a" * 40)


@pytest.mark.parametrize("name", [
    "Prod Playwright (batch5-desktop)", "Prod Playwright (batch5-mobile)",
    "Prod Playwright (batch5) (batch5-desktop)", "Prod Playwright (batch5) (batch5-mobile)",
    "Prod Playwright (test-legal-batches-b) (batch5-desktop)",
])
def test_private_resume_native_width_is_not_a_github_batch5_job_alias(monkeypatch, name):
    inventory, state = evidence(monkeypatch)
    original_gh = guard._run_gh

    def changed_qa(arguments):
        result = original_gh(arguments)
        if arguments[:2] == ["run", "view"]:
            job = next(
                row for row in result["jobs"]
                if row["name"] == "Prod Playwright (test-legal-batches-b)"
            )
            job["name"] = name
        return result

    monkeypatch.setattr(guard, "_run_gh", changed_qa)
    with pytest.raises(guard.InventoryError, match="job name is unknown"):
        resume(inventory)
    assert_no_resume(state)


def test_private_resume_nov27_job_is_two_required_serial_partitions():
    workflow_path = INVENTORY_PATH.parents[2] / ".github/workflows/prod-verify.yml"
    jobs = yaml.safe_load(workflow_path.read_text())["jobs"]
    batches = jobs["prod-test-legal-batches-b"]
    assert batches["strategy"]["matrix"]["suite"] == ["test-legal-batches-b"]
    assert batches["strategy"]["max-parallel"] == 1
    assert "Prod Playwright (test-legal-batches-b)" in set(REQUIRED_JOBS)
    record = jobs["record-release-evidence"]
    assert "prod-test-legal-batches-b" in record["needs"]
    assert "needs.prod-test-legal-batches-b.result == 'success'" in record["if"]


@pytest.mark.parametrize("name", [
    "Prod Playwright (nov27-a) (nov27-a)", "Prod Playwright (nov27-ocr)",
    "Prod Playwright (nov27)", "Prod Playwright (nov27-a) (nov27-b)",
])
def test_private_resume_nov27_partition_has_no_alias_or_role_substitute(monkeypatch, name):
    inventory, state = evidence(monkeypatch)
    original_gh = guard._run_gh

    def changed_qa(arguments):
        result = original_gh(arguments)
        if arguments[:2] == ["run", "view"]:
            job = next(
                row for row in result["jobs"]
                if row["name"] == "Prod Playwright (test-legal-batches-b)"
            )
            job["name"] = name
        return result

    monkeypatch.setattr(guard, "_run_gh", changed_qa)
    with pytest.raises(guard.InventoryError, match="job name is unknown"):
        resume(inventory)
    assert_no_resume(state)


@pytest.mark.parametrize("job_id", ["scheduled-statute-verification", "record-release-evidence"])
@pytest.mark.parametrize("suite", ["tester", "unreviewed-extra"])
def test_private_resume_inventory_rejects_existing_non_qa_job_repurposed_as_matrix(job_id, suite):
    if job_id not in {"scheduled-statute-verification", "record-release-evidence"} or suite not in {
        "tester", "unreviewed-extra",
    }:
        raise ValueError("Unsupported repurposed QA inventory fixture")
    workflow_path = INVENTORY_PATH.parents[2] / ".github/workflows/prod-verify.yml"
    jobs = copy.deepcopy(yaml.safe_load(workflow_path.read_text())["jobs"])
    regular = _regular_dispatch_inventory(jobs)
    assert regular == set(REQUIRED_JOBS) and len(regular) == 15
    original_ids = set(jobs)
    original_steps = copy.deepcopy(jobs[job_id]["steps"])
    assert jobs[job_id]["name"] != "Prod Playwright (${{ matrix.suite }})"
    assert original_steps[1]["name"] == "Validate canonical serving commit before release code"
    # Keep this existing job's identity and valid guard. A duplicate legitimate
    # suite also defeats an inventory that merely collapses all roles to a set.
    jobs[job_id]["name"] = "Prod Playwright (${{ matrix.suite }})"
    jobs[job_id]["strategy"] = {"matrix": {"suite": [suite]}}
    with pytest.raises(AssertionError, match="Complete regular QA partition inventory"):
        _regular_dispatch_inventory(jobs)
    assert set(jobs) == original_ids
    assert jobs[job_id]["steps"] == original_steps


def captured_jobs():
    # Retain the original eleven-successful-job capture as historical evidence;
    # never rewrite it to look like a complete current dispatch.
    path = Path(__file__).with_name("fixtures") / "prod_verify_38942699099_jobs.json"
    return json.loads(path.read_text(encoding="utf-8"))["jobs"]


def test_private_resume_rejects_historical_unsplit_matrix_display_names(monkeypatch):
    inventory, state = evidence(monkeypatch)
    jobs = captured_jobs()
    assert len(jobs) == 12
    assert sum(job["conclusion"] == "success" for job in jobs) == 11
    state["qa_jobs"] = jobs
    state["qa_end"] = datetime.fromisoformat("2026-10-16T19:29:46+00:00")
    for name, minutes in zip(NAMES, (5, 3, -5), strict=True):
        start = state["qa_end"] + timedelta(minutes=minutes)
        end = start + timedelta(minutes=1)
        state["times"][name] = (start, end)
        state["records"][name].update(
            started_at=stamp(start + timedelta(seconds=1)),
            completed_at=stamp(end - timedelta(seconds=1)),
        )
    with pytest.raises(guard.InventoryError, match="job name is unknown"):
        resume(inventory)
    assert_no_resume(state)


@pytest.mark.parametrize("suite", MATRIX_ALIAS_SUITES)
@pytest.mark.parametrize("outcome", [
    "success", "missing", "failure", "cancelled", "skipped", "queued", "in_progress",
])
def test_private_resume_requires_each_current_matrix_alias_to_complete(
    monkeypatch, suite, outcome,
):
    if suite not in MATRIX_ALIAS_SUITES or outcome not in {
        "success", "missing", "failure", "cancelled", "skipped", "queued", "in_progress",
    }:
        raise ValueError("unsupported current matrix-alias case")
    inventory, state = evidence(monkeypatch)
    original_gh = guard._run_gh

    def changed_qa(arguments):
        result = original_gh(arguments)
        if arguments[:2] != ["run", "view"]:
            return result
        assert len(result["jobs"]) == 15
        job = next(row for row in result["jobs"]
                   if row["name"] == f"Prod Playwright ({suite})")
        job["name"] += f" ({suite})"
        if outcome == "missing":
            result["jobs"].remove(job)
        elif outcome in {"queued", "in_progress"}:
            job["status"] = outcome
        elif outcome != "success":
            job["conclusion"] = outcome
        return result

    monkeypatch.setattr(guard, "_run_gh", changed_qa)
    if outcome == "success":
        result = resume(inventory)
        assert result["state"] == "ENABLED"
        assert sum(
            args[:3] == ["scheduler", "jobs", "resume"]
            for kind, args in state["calls"] if kind == "gcloud"
        ) == 1
    else:
        with pytest.raises(guard.InventoryError, match="every required QA job"):
            resume(inventory)
        assert_no_resume(state)


@pytest.mark.parametrize("suite", [*NEW_PARTITION_SUITES, None])
@pytest.mark.parametrize("old_name", RETIRED_UNSPLIT_NAMES)
def test_private_resume_rejects_retired_unsplit_role_as_substitute_or_extra(
    monkeypatch, suite, old_name,
):
    if (
        suite is not None and suite not in NEW_PARTITION_SUITES
    ) or old_name not in RETIRED_UNSPLIT_NAMES:
        raise ValueError("unsupported retired-role case")
    inventory, state = evidence(monkeypatch)
    original_gh = guard._run_gh

    def changed_qa(arguments):
        result = original_gh(arguments)
        if arguments[:2] != ["run", "view"]:
            return result
        if suite is None:
            extra = copy.deepcopy(result["jobs"][0])
            extra.update(name=old_name, databaseId=999999)
            result["jobs"].append(extra)
        else:
            job = next(row for row in result["jobs"]
                       if row["name"] == f"Prod Playwright ({suite})")
            job["name"] = old_name
        return result

    monkeypatch.setattr(guard, "_run_gh", changed_qa)
    with pytest.raises(guard.InventoryError, match="job name is unknown"):
        resume(inventory)
    assert_no_resume(state)


@pytest.mark.parametrize("suite", NEW_PARTITION_SUITES)
@pytest.mark.parametrize("damage", [
    "duplicate_id", "wrong_role_suffix", "double_suffix", "unexpected_prefix", "unexpected_suffix",
])
def test_private_resume_rejects_unreviewed_or_ambiguous_current_aliases(
    monkeypatch, suite, damage,
):
    if suite not in NEW_PARTITION_SUITES or damage not in {
        "duplicate_id", "wrong_role_suffix", "double_suffix",
        "unexpected_prefix", "unexpected_suffix",
    }:
        raise ValueError("unsupported current alias-identity case")
    inventory, state = evidence(monkeypatch)
    original_gh = guard._run_gh

    def changed_qa(arguments):
        result = original_gh(arguments)
        if arguments[:2] != ["run", "view"]:
            return result
        job = next(row for row in result["jobs"]
                   if row["name"] == f"Prod Playwright ({suite})")
        job["name"] += f" ({suite})"
        if damage == "duplicate_id":
            job["databaseId"] = next(
                row["databaseId"] for row in result["jobs"] if row is not job
            )
        elif damage == "wrong_role_suffix":
            job["name"] = f"Prod Playwright ({suite}) (tester)"
        elif damage == "double_suffix":
            job["name"] += f" ({suite})"
        elif damage == "unexpected_prefix":
            job["name"] = "unreviewed " + job["name"]
        else:
            job["name"] += " (unreviewed)"
        return result

    monkeypatch.setattr(guard, "_run_gh", changed_qa)
    with pytest.raises(guard.InventoryError):
        resume(inventory)
    assert_no_resume(state)


@pytest.mark.parametrize("name", REQUIRED_JOBS)
@pytest.mark.parametrize("failure", [
    "duplicate_success", "duplicate_failure", "in_progress", "queued", "missing_status",
    "bool_id", "zero_id", "negative_id", "float_id", "string_id", "missing_id",
    "duplicate_id", "unexpected_suffix", "unexpected_prefix", "missing_start",
    "missing_end", "timezone_free", "reversed_time", "future_time",
])
def test_private_resume_rejects_ambiguous_or_incomplete_job_identity(monkeypatch, name, failure):
    inventory, state = evidence(monkeypatch)
    original_gh = guard._run_gh

    def changed_qa(arguments):
        result = original_gh(arguments)
        if arguments[:2] != ["run", "view"]:
            return result
        jobs = result["jobs"]
        job = next(row for row in jobs if row["name"] == name)
        if failure.startswith("duplicate_") and failure != "duplicate_id":
            duplicate = copy.deepcopy(job)
            duplicate["databaseId"] += 1000
            if failure == "duplicate_failure":
                duplicate["conclusion"] = "failure"
            jobs.append(duplicate)
        elif failure in {"in_progress", "queued", "missing_status"}:
            job["status"] = None if failure == "missing_status" else failure
        elif failure.endswith("_id"):
            replacements = {
                "bool_id": True, "zero_id": 0, "negative_id": -1,
                "float_id": 123.0, "string_id": "123", "missing_id": None,
                "duplicate_id": next(row["databaseId"] for row in jobs if row is not job),
            }
            job["databaseId"] = replacements[failure]
        elif failure == "unexpected_suffix":
            job["name"] += " (unreviewed)"
        elif failure == "unexpected_prefix":
            job["name"] = "unreviewed " + name
        elif failure == "missing_start":
            job.pop("startedAt")
        elif failure == "missing_end":
            job.pop("completedAt")
        elif failure == "timezone_free":
            job["completedAt"] = "2026-10-16T19:29:46"
        elif failure == "reversed_time":
            job["startedAt"] = stamp(state["qa_end"] + timedelta(seconds=1))
        elif failure == "future_time":
            job["completedAt"] = stamp(datetime.now(UTC) + timedelta(minutes=1))
        return result

    monkeypatch.setattr(guard, "_run_gh", changed_qa)
    with pytest.raises(guard.InventoryError):
        resume(inventory)
    assert_no_resume(state)


@pytest.mark.parametrize("suite", MATRIX_ALIAS_SUITES)
@pytest.mark.parametrize("conclusion", ["success", "failure", "cancelled", "skipped"])
def test_private_resume_rejects_canonical_plus_legacy_alias_even_when_failed(
    monkeypatch, suite, conclusion,
):
    inventory, state = evidence(monkeypatch)
    original_gh = guard._run_gh

    def changed_qa(arguments):
        result = original_gh(arguments)
        if arguments[:2] == ["run", "view"]:
            job = next(row for row in result["jobs"]
                       if row["name"] == f"Prod Playwright ({suite})")
            duplicate = copy.deepcopy(job)
            duplicate.update(name=job["name"] + f" ({suite})", databaseId=999999,
                             conclusion=conclusion)
            result["jobs"].append(duplicate)
        return result

    monkeypatch.setattr(guard, "_run_gh", changed_qa)
    with pytest.raises(guard.InventoryError):
        resume(inventory)
    assert_no_resume(state)


def test_private_resume_rechecks_resolver_identity_before_mutation(monkeypatch):
    inventory, state = evidence(monkeypatch)
    calls = []

    def resolver_log(arguments):
        calls.append(arguments)
        return state["release_log"] if len(calls) == 1 else (
            f"release_sha={SHA} api_revision=caseops-api-different"
        )

    monkeypatch.setattr(guard, "_run_gh_text", resolver_log)
    with pytest.raises(guard.InventoryError, match="evidence changed"):
        resume(inventory)
    assert len(calls) == 2
    assert_no_resume(state)


def test_mutable_service_template_tag_does_not_override_revision_digest(monkeypatch):
    inventory, state = evidence(monkeypatch)
    assert state["service_image"] == SERVICE_TAG_IMAGE
    assert state["revision_image"] == IMAGE

    assert resume(inventory)["private_resume_evidence"]["qa_api_revision"] == API_REVISION


def test_long_qa_delay_needs_fresh_post_qa_maintenance_not_a_new_dispatch(monkeypatch):
    inventory, state = evidence(monkeypatch)
    state["qa_end"] = datetime.now(UTC) - timedelta(hours=8)

    result = resume(inventory)

    assert result["private_resume_evidence"]["qa_run_id"] == RUN_ID
    assert result["private_resume_evidence"]["rebuild_counts"] == [1, 0]


@pytest.mark.parametrize("failure", [
    "missing_qa", "unavailable_qa", "future_qa", "active_qa", "wrong_qa_sha",
    "failed_qa", "wrong_recorded_sha",
    "wrong_qa_revision_image", "changed_api_revision",
    "missing_traffic", "split_traffic", "partial_traffic", "tagged_traffic",
    "wrong_execution_image", "blockers", "deferred", "slo_breach",
    "prior_slo_breach", "second_rebuild", "overlap", "missing_log",
    "stale_execution_list", "active_after_maintenance",
])
def test_private_resume_fails_closed_on_unverified_evidence(monkeypatch, failure):
    inventory, state = evidence(monkeypatch)
    if failure == "missing_qa":
        state["latest"] = False
    elif failure == "unavailable_qa":
        monkeypatch.setattr(guard, "_run_gh", lambda _args: (_ for _ in ()).throw(
            guard.InventoryError("GitHub unavailable")
        ))
    elif failure == "future_qa":
        state["qa_end"] = datetime.now(UTC) + timedelta(minutes=1)
    elif failure == "active_qa":
        state["active"] = True
    elif failure == "wrong_qa_sha":
        state["qa_sha"] = "c" * 40
    elif failure == "failed_qa":
        state["qa_conclusion"] = "failure"
    elif failure == "wrong_recorded_sha":
        state["release_log"] = "release_sha=" + "c" * 40
    elif failure == "wrong_qa_revision_image":
        state["revision_image"] = "registry.example/api@sha256:" + "c" * 64
    elif failure == "changed_api_revision":
        state["service_revision"] = "caseops-api-newer-revision"
    elif failure == "missing_traffic":
        state["service_traffic"] = []
    elif failure == "split_traffic":
        state["service_traffic"].append({
            "revisionName": "caseops-api-older-revision", "percent": 0,
        })
    elif failure == "partial_traffic":
        state["service_traffic"][0]["percent"] = 99
    elif failure == "tagged_traffic":
        state["service_traffic"][0]["tag"] = "qa-tag"
    elif failure == "wrong_execution_image":
        state["execution_images"][NAMES[0]] = "registry.example/api@sha256:" + "c" * 64
    elif failure == "blockers":
        state["records"][NAMES[1]]["companies"][0]["blockers_after"] = [
            "active_generation_manifest_mismatch"
        ]
    elif failure == "deferred":
        state["records"][NAMES[1]]["companies"][0]["repair_deferred"] = True
    elif failure == "slo_breach":
        state["records"][NAMES[0]]["companies"][0]["repair_lag_slo_breached"] = True
    elif failure == "prior_slo_breach":
        state["records"][NAMES[1]]["companies"][0]["lag_slo_breached_before_recovery"] = True
    elif failure == "second_rebuild":
        state["records"][NAMES[0]]["rebuild_count"] = 1
        state["records"][NAMES[0]]["companies"][0]["rebuilt"] = True
    elif failure == "overlap":
        state["times"][NAMES[1]] = (
            state["times"][NAMES[1]][0], state["times"][NAMES[0]][0] + timedelta(seconds=1)
        )
    elif failure == "missing_log":
        state["missing_log"] = True
    elif failure == "stale_execution_list":
        state["latest_execution"] = NAMES[1]
    elif failure == "active_after_maintenance":
        state["active_on_second_check"] = True

    with pytest.raises(guard.InventoryError):
        resume(inventory)
    assert_no_resume(state)


def test_private_resume_reads_newest_executions_through_one_bounded_v2_page(monkeypatch):
    inventory, state = evidence(monkeypatch)

    result = resume(inventory)

    # Newest-first selection: the qualifying pair is the two newest rows, and
    # the API's nextPageToken (older history) is never followed.
    assert result["private_resume_evidence"]["maintenance_executions"] == [
        NAMES[1], NAMES[0]
    ]
    assert len(state["v2_requests"]) == 1
    request = state["v2_requests"][0]
    parsed = guard.urllib_parse.urlparse(request["url"])
    assert (parsed.scheme, parsed.netloc, parsed.path) == (
        "https", "run.googleapis.com",
        f"/v2/projects/{inventory['production_project']}/locations/"
        f"{inventory['location']}/jobs/{JOB}/executions",
    )
    assert guard.urllib_parse.parse_qs(parsed.query) == {
        "pageSize": ["3"],
        "fields": ["executions(name,job,createTime),nextPageToken"],
    }
    assert guard.RESUME_EXECUTION_PAGE_SIZE == 3
    assert request["authorization"] == "Bearer token"
    assert 0 < request["timeout"] <= 30
    gcloud = [args for kind, args in state["calls"] if kind == "gcloud"]
    assert gcloud.count(["auth", "print-access-token"]) == 1
    assert not any(args[:4] == ["run", "jobs", "executions", "list"] for args in gcloud)
    assert not any(
        str(arg).startswith("--sort-by") for args in gcloud for arg in args
    )


def test_private_resume_log_reads_are_time_bounded_to_each_execution(monkeypatch):
    inventory, state = evidence(monkeypatch)

    resume(inventory)

    reads = [args for kind, args in state["calls"]
             if kind == "gcloud" and args[:2] == ["logging", "read"]]
    assert [
        next(name for name in NAMES if f'execution_name"="{name}"' in args[2])
        for args in reads
    ] == [NAMES[0], NAMES[1]]
    slack = guard.MAINTENANCE_LOG_WINDOW_SLACK
    assert slack == timedelta(minutes=5)
    for args, name in zip(reads, (NAMES[0], NAMES[1]), strict=True):
        start, end = state["times"][name]
        assert args[3:] == [
            "--project", inventory["production_project"],
            "--order=desc", "--limit=3", "--format=json",
        ]
        log_filter = args[2]
        assert f'timestamp>="{stamp(start - slack)}"' in log_filter
        assert f'timestamp<="{stamp(end + slack)}"' in log_filter
        assert log_window(log_filter) == (start - slack, end + slack)
        for clause in (
            'resource.type="cloud_run_job"',
            f'resource.labels.job_name="{JOB}"',
            f'labels."run.googleapis.com/execution_name"="{name}"',
            f'logName="projects/{inventory["production_project"]}/logs/'
            'run.googleapis.com%2Fstdout"',
            'textPayload:"CASEOPS_PRIVATE_PROJECTION"',
        ):
            assert clause in log_filter


def _v2_row(inventory, name, created):
    parent = (
        f"projects/{inventory['production_project']}/locations/"
        f"{inventory['location']}/jobs/{JOB}/executions"
    )
    return {"name": f"{parent}/{name}", "job": JOB, "createTime": created}


@pytest.mark.parametrize("damage", [
    "empty", "missing", "extra", "out_of_order", "oldest_first", "duplicate_name",
    "duplicate_time", "omitted_newest", "wrong_job", "foreign_parent",
    "unprefixed_name", "missing_create_time", "timezone_free_create_time",
    "invalid_name", "non_dict_row", "non_list", "non_object_page",
    "request_failure", "invalid_json", "empty_token",
])
def test_private_resume_refuses_ambiguous_latest_execution_page(monkeypatch, damage):
    inventory, state = evidence(monkeypatch)
    times = state["times"]
    rows = [_v2_row(inventory, name, stamp(times[name][0])) for name in NAMES]
    if damage == "empty":
        rows = []
    elif damage == "missing":
        rows = rows[:1]
    elif damage == "extra":
        rows.append(_v2_row(inventory, f"{JOB}-older", stamp(
            times[NAMES[2]][0] - timedelta(minutes=5)
        )))
    elif damage == "out_of_order":
        rows[0], rows[1] = rows[1], rows[0]
    elif damage == "oldest_first":
        rows.reverse()
    elif damage == "duplicate_name":
        rows[1] = _v2_row(inventory, NAMES[0], rows[1]["createTime"])
    elif damage == "duplicate_time":
        rows[1]["createTime"] = rows[0]["createTime"]
    elif damage == "omitted_newest":
        rows = rows[1:]
    elif damage == "wrong_job":
        rows[0]["job"] = "caseops-other-job"
    elif damage == "foreign_parent":
        rows[0]["name"] = rows[0]["name"].replace(f"/jobs/{JOB}/", "/jobs/caseops-other/")
    elif damage == "unprefixed_name":
        rows[0]["name"] = NAMES[0]
    elif damage == "missing_create_time":
        rows[1].pop("createTime")
    elif damage == "timezone_free_create_time":
        rows[1]["createTime"] = rows[1]["createTime"].removesuffix("Z")
    elif damage == "invalid_name":
        rows[0]["name"] = rows[0]["name"].replace(NAMES[0], "unrelated-execution")
    elif damage == "non_dict_row":
        rows[1] = "not-an-execution"
    elif damage == "non_list":
        rows = {"name": rows[0]["name"]}
    elif damage == "empty_token":
        state["access_token"] = "  "
    state["v2_executions"] = rows
    if damage == "non_object_page":
        state["v2_executions"] = lambda: _RawResponse(b"[]")
    elif damage == "invalid_json":
        state["v2_executions"] = lambda: _RawResponse(b"{not json")
    elif damage == "request_failure":
        def offline():
            raise guard.urllib_error.URLError("offline")
        state["v2_executions"] = offline

    with pytest.raises(guard.InventoryError):
        resume(inventory)
    assert len(state["v2_requests"]) == (0 if damage == "empty_token" else 1)
    assert not any(
        args[:2] == ["logging", "read"] for kind, args in state["calls"] if kind == "gcloud"
    )
    assert_no_resume(state)


class _RawResponse:
    def __init__(self, body):
        self.body = body

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False

    def read(self):
        return self.body


@pytest.mark.parametrize("damage", ["before_window", "after_window", "duplicate_log"])
def test_private_resume_refuses_record_outside_window_or_duplicated(monkeypatch, damage):
    inventory, state = evidence(monkeypatch)
    slack = guard.MAINTENANCE_LOG_WINDOW_SLACK
    start, end = state["times"][NAMES[0]]
    written = end - timedelta(seconds=1)
    if damage == "before_window":
        state["log_offsets"][NAMES[0]] = (start - slack - timedelta(seconds=1)) - written
    elif damage == "after_window":
        state["log_offsets"][NAMES[0]] = (end + slack + timedelta(seconds=1)) - written
    else:
        state["duplicate_log"] = True

    with pytest.raises(guard.InventoryError, match="one execution-scoped maintenance record"):
        resume(inventory)
    assert_no_resume(state)


def test_private_resume_accepts_record_at_window_edges(monkeypatch):
    inventory, state = evidence(monkeypatch)
    slack = guard.MAINTENANCE_LOG_WINDOW_SLACK
    for name, edge in ((NAMES[0], "end"), (NAMES[1], "start")):
        start, end = state["times"][name]
        written = end - timedelta(seconds=1)
        target = end + slack if edge == "end" else start - slack
        state["log_offsets"][name] = target - written

    assert resume(inventory)["state"] == "ENABLED"


def test_private_resume_requires_qa_arguments_but_paid_resume_does_not(monkeypatch):
    inventory, state = evidence(monkeypatch)
    with pytest.raises(guard.InventoryError, match="exact release SHA"):
        guard.resume_verified(
            inventory, scheduler=SCHEDULER,
            project=inventory["production_project"], region=inventory["location"],
            image=IMAGE,
        )
    assert_no_resume(state)
    state["calls"].clear()
    result = guard.resume_verified(
        inventory, scheduler="caseops-case-tracking-poll-1800-ist",
        project=inventory["production_project"], region=inventory["location"],
        image=IMAGE,
    )
    assert result["state"] == "ENABLED"
    assert not any(kind == "gh" for kind, _args in state["calls"])


def test_resume_cli_requires_evidence_and_accepts_verified_ids(monkeypatch, capsys):
    inventory, state = evidence(monkeypatch)
    common = [
        "resume", "--scheduler", SCHEDULER,
        "--project", inventory["production_project"],
        "--region", inventory["location"], "--image", IMAGE,
    ]
    assert guard.main(common) == 1
    assert_no_resume(state)
    assert "requires --release-sha and --qa-run-id" in capsys.readouterr().err

    assert guard.main([
        *common, "--release-sha", SHA, "--qa-run-id", str(RUN_ID),
    ]) == 0
    summary = guard.json.loads(capsys.readouterr().out)
    assert summary["private_resume_evidence"]["qa_run_id"] == RUN_ID


def test_reconcile_cannot_resume_private_cadence_without_evidence(monkeypatch):
    guard.clear_access_token_cache()
    inventory, state = evidence(monkeypatch)
    inventory["jobs"] = [
        next(row for row in inventory["jobs"] if row["scheduler_name"] == SCHEDULER)
    ]
    inventory["legacy_schedulers_to_pause"] = []
    rest_calls: list[tuple[str, str]] = []

    def fake_rest(method, url, *, access_token, payload=None, allow_not_found=False, **_kwargs):
        rest_calls.append((method, url))
        if method == "GET" and "cloudscheduler.googleapis.com/v1/" in url:
            return {"state": "PAUSED"}
        raise AssertionError((method, url))

    monkeypatch.setattr(guard, "_gcp_rest_request", fake_rest)
    with pytest.raises(guard.InventoryError, match="evidence-checked resume"):
        guard.reconcile(
            inventory, project=inventory["production_project"],
            region=inventory["location"], image=IMAGE,
        )
    assert_no_resume(state)
    assert rest_calls == [
        (
            "GET",
            f"https://cloudscheduler.googleapis.com/v1/projects/{inventory['production_project']}"
            f"/locations/{inventory['location']}/jobs/{SCHEDULER}",
        )
    ]


def test_gh_cli_evidence_transport_is_bounded_and_fails_closed(monkeypatch):
    calls = []
    monkeypatch.setattr(guard.shutil, "which", lambda _name: "fake-gh")

    def fake_cli(arguments, **kwargs):
        calls.append((arguments, kwargs))
        return subprocess.CompletedProcess(arguments, 0, '[{"databaseId":12345}]', "")

    monkeypatch.setattr(guard.subprocess, "run", fake_cli)
    assert guard._run_gh(["run", "list"]) == [{"databaseId": 12345}]
    assert calls == [
        (["fake-gh", "run", "list"], {
            "check": False, "capture_output": True, "text": True,
            "encoding": "utf-8", "timeout": 30,
        })
    ]

    monkeypatch.setattr(
        guard.subprocess, "run",
        lambda arguments, **_kwargs: subprocess.CompletedProcess(arguments, 1, "", "offline"),
    )
    with pytest.raises(guard.InventoryError, match="unavailable"):
        guard._run_gh(["run", "list"])
