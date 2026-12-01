from __future__ import annotations

import importlib
import json
import sys
from pathlib import Path

import pytest

SCRIPTS = Path(__file__).resolve().parents[3] / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

RELEASE = "a" * 40
OTHER = "b" * 40


@pytest.fixture()
def window():
    return importlib.import_module("ci_release_window")


class FakeGitHub:
    def __init__(self, *, main=RELEASE, active=None, dispatched=None, newer=None):
        self.main = main
        self.active = active or {}
        self.dispatched = dispatched or []
        self.newer = newer or []
        self.calls: list[list[str]] = []

    def __call__(self, args):
        self.calls.append(list(args))
        if args[0] == "--method":
            return {}
        path = args[0]
        if path.endswith("/commits/main"):
            return {"sha": self.main}
        if "workflows/ci.yml/runs" in path:
            return {"workflow_runs": self.dispatched}
        if "created=>" in path:
            return {"workflow_runs": self.newer}
        for status, rows in self.active.items():
            if f"status={status}&" in path:
                return {"workflow_runs": rows}
        return {"workflow_runs": []}

    def mutations(self):
        return [call for call in self.calls if call[0] == "--method"]


def _run(run_id, branch, name="CI", event="pull_request"):
    return {"id": run_id, "name": name, "head_branch": branch, "event": event,
            "head_sha": OTHER, "created_at": "2026-12-01T05:00:00Z"}


def test_hold_cancels_every_active_pull_request_run_and_dispatches_once(window, tmp_path):
    gh = FakeGitHub(active={
        "queued": [_run(11, "fix/a"), _run(12, "fix/b", name="CodeQL Advanced")],
        "in_progress": [_run(13, "fix/c"), _run(11, "fix/a")],
    })
    receipt_path = tmp_path / "window.json"

    receipt = window.hold(RELEASE, receipt_path, gh=gh)

    cancels = [c[2] for c in gh.mutations() if c[2].endswith("/cancel")]
    assert cancels == [f"repos/{window.REPOSITORY}/actions/runs/{i}/cancel" for i in (11, 12, 13)]
    dispatches = [c for c in gh.mutations() if c[2].endswith("/dispatches")]
    assert dispatches == [["--method", "POST",
                           f"repos/{window.REPOSITORY}/actions/workflows/ci.yml/dispatches",
                           "-f", "ref=main"]]
    assert receipt["complete_ci_dispatched"] is True
    assert json.loads(receipt_path.read_text())["cancelled_pull_request_runs"][1]["workflow"] == (
        "CodeQL Advanced"
    )


def test_hold_never_cancels_push_schedule_or_dispatch_runs(window, tmp_path):
    gh = FakeGitHub(active={"queued": [_run(21, "main", event="push"),
                                       _run(22, "main", event="workflow_dispatch")]})
    window.hold(RELEASE, tmp_path / "w.json", gh=gh)
    assert not [c for c in gh.mutations() if c[2].endswith("/cancel")]


def test_hold_refuses_when_main_is_not_the_release_commit(window, tmp_path):
    gh = FakeGitHub(main=OTHER, active={"queued": [_run(11, "fix/a")]})
    with pytest.raises(window.WindowError, match="main_is_not_the_release_commit"):
        window.hold(RELEASE, tmp_path / "w.json", gh=gh)
    assert gh.mutations() == []
    assert not (tmp_path / "w.json").exists()


def test_hold_reuses_an_existing_complete_run_for_the_same_commit(window, tmp_path):
    gh = FakeGitHub(dispatched=[{"id": 99, "head_sha": RELEASE, "created_at": "x",
                                 "status": "in_progress", "conclusion": None}])
    receipt = window.hold(RELEASE, tmp_path / "w.json", gh=gh)
    assert receipt["complete_ci_dispatched"] is False
    assert receipt["existing_complete_ci_run"] == 99
    assert not [c for c in gh.mutations() if c[2].endswith("/dispatches")]


def test_hold_refuses_to_overwrite_an_earlier_receipt(window, tmp_path):
    path = tmp_path / "w.json"
    path.write_text("{}")
    with pytest.raises(window.WindowError, match="receipt_already_exists"):
        window.hold(RELEASE, path, gh=FakeGitHub())
    assert path.read_text() == "{}"


@pytest.mark.parametrize(
    ("main", "status", "conclusion", "ready"),
    [
        (RELEASE, "completed", "success", True),
        (OTHER, "completed", "success", False),
        (RELEASE, "in_progress", None, False),
        (RELEASE, "completed", "failure", False),
        (RELEASE, "completed", "cancelled", False),
    ],
)
def test_check_is_ready_only_for_unmoved_main_with_successful_ci(
    window, main, status, conclusion, ready
):
    gh = FakeGitHub(main=main, dispatched=[
        {"id": 7, "head_sha": RELEASE, "created_at": "2026-12-01T06:00:00Z",
         "status": status, "conclusion": conclusion},
        {"id": 6, "head_sha": RELEASE, "created_at": "2026-12-01T05:00:00Z",
         "status": "completed", "conclusion": "success"},
    ])
    report = window.check(RELEASE, gh=gh)
    assert report["ready"] is ready
    assert report["complete_ci_run"] == 7
    assert report["main_moved"] is (main != RELEASE)


def test_check_is_not_ready_without_a_complete_run(window):
    report = window.check(RELEASE, gh=FakeGitHub())
    assert report["ready"] is False and report["complete_ci_run"] is None


def test_release_reruns_held_runs_except_branches_with_a_newer_run(window, tmp_path):
    path = tmp_path / "w.json"
    window.hold(RELEASE, path, gh=FakeGitHub(active={
        "queued": [_run(11, "fix/a"), _run(12, "fix/b"), _run(13, "fix/b", name="CodeQL")],
    }))
    gh = FakeGitHub(newer=[_run(40, "fix/b")])

    result = window.release(path, gh=gh)

    assert result == {"rerun": [11, 13], "skipped_newer_run_exists": [12]}
    assert [c[2] for c in gh.mutations()] == [
        f"repos/{window.REPOSITORY}/actions/runs/11/rerun",
        f"repos/{window.REPOSITORY}/actions/runs/13/rerun",
    ]


def test_check_exit_code_reports_not_ready(window, monkeypatch, capsys):
    monkeypatch.setattr(window, "_gh", FakeGitHub(main=OTHER))
    assert window.main(["check", "--sha", RELEASE]) == 2
    assert json.loads(capsys.readouterr().out)["main_moved"] is True
