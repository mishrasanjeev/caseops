"""Give a release commit the CI runners, then hand them back.

A push to main runs only the fast CI gates, so a release dispatches the complete
suite on the exact release commit. On a busy day that dispatched run waited
behind every open pull request's CI and took 3.5 hours, of which the median job
spent 74 minutes queued and 8 minutes running.

  hold     Confirm origin/main is the release commit, cancel queued and running
           pull-request runs (every workflow), record them in a receipt, and
           dispatch the complete CI suite on main unless one already exists for
           that commit.
  check    Report whether main is still the release commit and the state of its
           complete CI run. Exit 0 only when main has not moved and CI succeeded.
  release  Re-run the pull-request runs recorded by `hold`, except branches that
           already have a newer pull-request run.

A newer commit on main is never accepted in place of the tested one: `check`
fails and the next release must test the new commit. The tool does not decide
that two commits are equivalent; tests read docs and other non-code files.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path

REPOSITORY = "mishrasanjeev/caseops"
CI_WORKFLOW = "ci.yml"
ACTIVE_STATUSES = ("queued", "in_progress", "waiting", "pending", "requested")
MAX_RUNS = 500
GH_TIMEOUT_SECONDS = 30

Gh = Callable[[list[str]], object]


class WindowError(RuntimeError):
    """A release-window precondition failed; nothing further was changed."""


def _gh(args: list[str]) -> object:
    executable = shutil.which("gh")
    if executable is None:
        raise WindowError("github_cli_unavailable")
    try:
        result = subprocess.run(
            [executable, "api", "--hostname", "github.com",
             "-H", "Accept: application/vnd.github+json",
             "-H", "X-GitHub-Api-Version: 2022-11-28", *args],
            capture_output=True, timeout=GH_TIMEOUT_SECONDS, check=False,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise WindowError(f"github_api_unavailable: {type(exc).__name__}") from exc
    if result.returncode != 0:
        detail = result.stderr.decode("utf-8", "replace").strip().splitlines()
        raise WindowError(
            f"github_api_failed: {' '.join(args[:3])}: {detail[-1][:200] if detail else ''}"
        )
    text = result.stdout.decode("utf-8", "replace").strip()
    return json.loads(text) if text else {}


def _main_sha(gh: Gh) -> str:
    payload = gh([f"repos/{REPOSITORY}/commits/main"])
    sha = payload.get("sha") if isinstance(payload, dict) else None
    if not isinstance(sha, str) or len(sha) != 40:
        raise WindowError("main_commit_unreadable")
    return sha


def _runs(gh: Gh, query: str) -> list[dict]:
    runs: list[dict] = []
    page = 1
    while True:
        payload = gh([f"repos/{REPOSITORY}/actions/runs?{query}&per_page=100&page={page}"])
        rows = payload.get("workflow_runs") if isinstance(payload, dict) else None
        if not isinstance(rows, list):
            raise WindowError("workflow_run_inventory_unreadable")
        runs.extend(row for row in rows if isinstance(row, dict))
        if len(runs) > MAX_RUNS:
            raise WindowError("workflow_run_inventory_exceeded_bound")
        if len(rows) < 100:
            return runs
        page += 1


def _active_pull_request_runs(gh: Gh) -> list[dict]:
    seen: dict[int, dict] = {}
    for status in ACTIVE_STATUSES:
        for run in _runs(gh, f"event=pull_request&status={status}"):
            run_id = run.get("id")
            if isinstance(run_id, int) and run.get("event") == "pull_request":
                seen[run_id] = run
    return [seen[key] for key in sorted(seen)]


def _complete_ci_runs(gh: Gh, sha: str) -> list[dict]:
    payload = gh([
        f"repos/{REPOSITORY}/actions/workflows/{CI_WORKFLOW}/runs"
        f"?event=workflow_dispatch&head_sha={sha}&per_page=20"
    ])
    rows = payload.get("workflow_runs") if isinstance(payload, dict) else None
    if not isinstance(rows, list):
        raise WindowError("ci_run_inventory_unreadable")
    return sorted(
        (row for row in rows if isinstance(row, dict) and row.get("head_sha") == sha),
        key=lambda row: str(row.get("created_at", "")),
        reverse=True,
    )


def _write_receipt(path: Path, receipt: dict) -> None:
    if path.exists():
        raise WindowError(f"receipt_already_exists: {path}")
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + ".tmp")
    temporary.write_text(json.dumps(receipt, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    os.replace(temporary, path)


def hold(sha: str, receipt_path: Path, *, gh: Gh = _gh, dispatch: bool = True) -> dict:
    if _main_sha(gh) != sha:
        raise WindowError("main_is_not_the_release_commit")
    cancelled = []
    for run in _active_pull_request_runs(gh):
        gh(["--method", "POST", f"repos/{REPOSITORY}/actions/runs/{run['id']}/cancel"])
        cancelled.append({
            "id": run["id"],
            "workflow": run.get("name"),
            "head_branch": run.get("head_branch"),
            "head_sha": run.get("head_sha"),
            "created_at": run.get("created_at"),
        })
    existing = _complete_ci_runs(gh, sha)
    dispatched = False
    if dispatch and not existing:
        gh(["--method", "POST",
            f"repos/{REPOSITORY}/actions/workflows/{CI_WORKFLOW}/dispatches",
            "-f", "ref=main"])
        dispatched = True
    receipt = {
        "sha": sha,
        "held_at": datetime.now(UTC).isoformat(),
        "cancelled_pull_request_runs": cancelled,
        "complete_ci_dispatched": dispatched,
        "existing_complete_ci_run": existing[0]["id"] if existing else None,
    }
    _write_receipt(receipt_path, receipt)
    return receipt


def check(sha: str, *, gh: Gh = _gh) -> dict:
    main = _main_sha(gh)
    runs = _complete_ci_runs(gh, sha)
    latest = runs[0] if runs else None
    report = {
        "sha": sha,
        "main": main,
        "main_moved": main != sha,
        "complete_ci_run": latest.get("id") if latest else None,
        "status": latest.get("status") if latest else None,
        "conclusion": latest.get("conclusion") if latest else None,
    }
    report["ready"] = (
        not report["main_moved"]
        and report["status"] == "completed"
        and report["conclusion"] == "success"
    )
    return report


def release(receipt_path: Path, *, gh: Gh = _gh) -> dict:
    receipt = json.loads(receipt_path.read_text(encoding="utf-8"))
    held_at = receipt.get("held_at")
    cancelled = receipt.get("cancelled_pull_request_runs")
    if not isinstance(held_at, str) or not isinstance(cancelled, list):
        raise WindowError("receipt_is_invalid")
    newer = {
        (run.get("name"), run.get("head_branch"))
        for run in _runs(gh, f"event=pull_request&created=>{held_at[:19]}Z")
    }
    rerun, skipped = [], []
    for run in cancelled:
        if (run.get("workflow"), run.get("head_branch")) in newer:
            skipped.append(run["id"])
            continue
        gh(["--method", "POST", f"repos/{REPOSITORY}/actions/runs/{run['id']}/rerun"])
        rerun.append(run["id"])
    return {"rerun": rerun, "skipped_newer_run_exists": skipped}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    hold_parser = commands.add_parser("hold")
    hold_parser.add_argument("--sha", required=True)
    hold_parser.add_argument("--receipt", required=True, type=Path)
    hold_parser.add_argument("--no-dispatch", action="store_true")
    check_parser = commands.add_parser("check")
    check_parser.add_argument("--sha", required=True)
    release_parser = commands.add_parser("release")
    release_parser.add_argument("--receipt", required=True, type=Path)
    args = parser.parse_args(argv)
    try:
        if args.command == "hold":
            result = hold(args.sha, args.receipt, gh=_gh, dispatch=not args.no_dispatch)
        elif args.command == "check":
            result = check(args.sha, gh=_gh)
        else:
            result = release(args.receipt, gh=_gh)
    except (WindowError, OSError, ValueError) as exc:
        print(json.dumps({"command": args.command, "error": str(exc)}), file=sys.stderr)
        return 1
    print(json.dumps(result, indent=2, sort_keys=True))
    if args.command == "check" and not result["ready"]:
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
