"""Pin when the complete CI suite runs.

Pull requests, the nightly run on main and a dispatched run execute every
job. A push to main runs only the fast lint, web and build gates, because the
merged change already passed the complete suite on its pull request.
"""

from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[3]
PUSH_SKIPPED = {
    "api-test-shards",
    "statute-evidence",
    "api",
    "postgres-validation-shards",
    "postgres-validation",
    "web-windows",
    "web-windows-gate",
    "e2e-projects",
    "e2e",
}
PUSH_GATE = "github.event_name != 'push'"


def _workflow() -> dict:
    return yaml.safe_load((ROOT / ".github/workflows/ci.yml").read_text(encoding="utf-8"))


def test_complete_suite_runs_on_pull_requests_nightly_and_on_demand() -> None:
    workflow = _workflow()
    triggers = workflow[True]  # PyYAML reads the bare `on` key as boolean True.
    assert triggers["push"] == {"branches": ["main"]}
    assert triggers["pull_request"] == {"branches": ["main"]}
    assert triggers["schedule"] == [{"cron": "17 20 * * *"}]
    assert "workflow_dispatch" in triggers
    # A merge to main must not cancel the nightly or a dispatched complete run.
    assert workflow["concurrency"] == {
        "group": "ci-${{ github.ref }}-${{ github.event_name }}",
        "cancel-in-progress": True,
    }


def test_only_the_heavy_suites_skip_a_push_to_main() -> None:
    jobs = _workflow()["jobs"]
    gated = {name for name, job in jobs.items() if PUSH_GATE in str(job.get("if", ""))}
    assert gated == PUSH_SKIPPED
    for name in ("changes", "api-ruff"):
        assert "if" not in jobs[name], name
    for name in ("web", "web-docker-builder"):
        assert jobs[name]["if"] == "needs.changes.outputs.run_web == 'true'", name
        assert jobs[name]["needs"] == ["changes"], name
    # The required Web check is a gate over the web job and the Docker builder.
    # It reports on a push to main as well, and fails when either did not pass.
    assert jobs["web-gate"]["name"] == "Web (typecheck + vitest + build)"
    assert jobs["web-gate"]["needs"] == ["changes", "web", "web-docker-builder"]
    assert jobs["web-gate"]["if"] == "always() && !cancelled()"
    # Windows web checks skip on push to main and on API/docs-only PRs, while
    # the required gate job reports success when legitimately skipped.
    assert jobs["web-windows-gate"]["name"] == "Windows web (typecheck + complete coverage)"
    assert jobs["web-windows-gate"]["needs"] == ["changes", "web-windows"]
    assert jobs["web-windows-gate"]["if"] == f"{PUSH_GATE} && always() && !cancelled()"
    # e2e-projects skips push to main and docs/mobile-only PRs, and is decoupled
    # from postgres-validation and api so it starts as soon as web builds.
    assert jobs["e2e-projects"]["if"] == (
        f"{PUSH_GATE} && needs.changes.outputs.run_e2e == 'true'"
    )
    assert jobs["e2e-projects"]["needs"] == ["changes", "api-ruff", "web", "web-docker-builder"]
    # No job may skip pull requests, schedules or dispatches at the job-event level,
    # and every required aggregator still fails closed.
    for name, job in jobs.items():
        condition = str(job.get("if", ""))
        for event in ("pull_request", "schedule", "workflow_dispatch"):
            assert event not in condition, (name, condition)
    for name in ("api", "postgres-validation", "web-windows-gate", "e2e"):
        assert jobs[name]["if"] == f"{PUSH_GATE} && always() && !cancelled()"
    assert jobs["api"]["needs"] == ["changes", "api-ruff", "api-test-shards", "statute-evidence"]
    assert jobs["postgres-validation"]["needs"] == ["changes", "postgres-validation-shards"]
    assert jobs["e2e"]["needs"] == [
        "changes",
        "api",
        "web-gate",
        "postgres-validation",
        "e2e-projects",
    ]
