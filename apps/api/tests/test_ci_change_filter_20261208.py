"""Contracts for CI path-based gating, CodeQL concurrency, and fail-closed aggregators."""

from __future__ import annotations

import importlib.util
import os
import subprocess
import sys
from pathlib import Path

import pytest
import yaml

from tests.test_deploy_prod_hardening import _find_working_bash

REPO_ROOT = Path(__file__).resolve().parents[3]
SCRIPT_PATH = REPO_ROOT / "scripts" / "ci_change_filter.py"
SPEC = importlib.util.spec_from_file_location("ci_change_filter", SCRIPT_PATH)
assert SPEC is not None and SPEC.loader is not None
ci_change_filter = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = ci_change_filter
SPEC.loader.exec_module(ci_change_filter)

REQUIRED_BRANCH_PROTECTION_CHECKS = (
    "API (ruff + pytest)",
    "Postgres + pgvector validation",
    "Web (typecheck + vitest + build)",
    "Windows web (typecheck + complete coverage)",
    "Playwright app suite",
    "npm audit (high+critical)",
    "pip-audit (high+critical)",
    "Secret scan (gitleaks)",
    "License allow-list",
    "OpenAPI -> generated client clean diff (QG-API-012, P1-010)",
    "Cloud Run manifests use secret refs (QG-OPS-006)",
    "JS workspace production lock policy",
    "Native Cloud Build web upload context",
    "Analyze (actions)",
    "Analyze (javascript-typescript)",
    "Analyze (python)",
)


def _load_workflow(name: str) -> dict:
    return yaml.safe_load(
        (REPO_ROOT / ".github" / "workflows" / name).read_text(encoding="utf-8")
    )


def _run_bash_guard(script: str, env_overrides: dict[str, str]) -> int:
    result = subprocess.run(
        [_find_working_bash(), "--noprofile", "--norc", "-e", "-c", script],
        env={**os.environ, **env_overrides},
        capture_output=True,
        text=True,
        timeout=10,
        check=False,
    )
    return result.returncode


def test_all_sixteen_required_checks_remain_unique_and_never_use_top_level_pr_paths() -> None:
    reported: list[str] = []
    for name in ("ci.yml", "security.yml", "codeql.yml"):
        workflow = _load_workflow(name)
        triggers = workflow[True]
        assert "paths" not in triggers["pull_request"], (
            f"{name} must never filter pull_request.paths or required checks stay pending"
        )
        for job_id, job in workflow["jobs"].items():
            job_name = job.get("name", job_id)
            if name == "codeql.yml" and job_id == "analyze":
                for item in job["strategy"]["matrix"]["include"]:
                    reported.append(f"Analyze ({item['language']})")
            else:
                reported.append(job_name)

    for required in REQUIRED_BRANCH_PROTECTION_CHECKS:
        assert reported.count(required) == 1, f"Expected exact once for {required}"


def test_codeql_cancels_superseded_pull_requests_without_cancelling_main_or_schedule() -> None:
    codeql = _load_workflow("codeql.yml")
    assert codeql["concurrency"] == {
        "group": "codeql-${{ github.ref }}-${{ github.event_name }}",
        "cancel-in-progress": "${{ github.event_name == 'pull_request' }}",
    }


@pytest.mark.parametrize("event_name", ["schedule", "workflow_dispatch", "push", "unknown"])
def test_non_pull_request_events_always_fail_closed_to_all_true(event_name: str) -> None:
    assert ci_change_filter.classify_changes(event_name, ["README.md"]) == {
        "docs_only": False,
        "run_api": True,
        "run_statute_evidence": True,
        "run_postgres": True,
        "run_web": True,
        "run_windows_web": True,
        "run_e2e": True,
    }


@pytest.mark.parametrize("changed", [None, [], [""]])
def test_pull_request_empty_or_missing_diff_fails_closed(changed: list[str] | None) -> None:
    assert ci_change_filter.classify_changes("pull_request", changed) == {
        "docs_only": False,
        "run_api": True,
        "run_statute_evidence": True,
        "run_postgres": True,
        "run_web": True,
        "run_windows_web": True,
        "run_e2e": True,
    }


def test_docs_only_pr_skips_heavy_suites_and_sets_docs_only() -> None:
    flags = ci_change_filter.classify_changes(
        "pull_request",
        ["README.md", "docs/runbooks/release-signoff-2026-12-08.md", "docs/PLAN.md"],
    )
    assert flags == {
        "docs_only": True,
        "run_api": False,
        "run_statute_evidence": False,
        "run_postgres": False,
        "run_web": False,
        "run_windows_web": False,
        "run_e2e": False,
    }


def test_security_and_ip_manifest_docs_do_not_bypass_suites() -> None:
    for path in (
        "docs/security/js-license-compliance-review-2026-10-12.md",
        "docs/ip-implementation/ARCH_OPS_CONTRACT.yaml",
    ):
        flags = ci_change_filter.classify_changes("pull_request", [path])
        assert flags["docs_only"] is False
        assert flags["run_api"] is True
        assert flags["run_web"] is True
        assert flags["run_windows_web"] is True
        assert flags["run_e2e"] is True


def test_mobile_only_pr_skips_backend_and_web_but_vendor_tarball_runs_them() -> None:
    mobile_only = ci_change_filter.classify_changes(
        "pull_request",
        ["apps/mobile/src/application/screens/WorkScreen.tsx", "docs/mobile/NOTE.md"],
    )
    assert mobile_only == {
        "docs_only": False,
        "run_api": False,
        "run_statute_evidence": False,
        "run_postgres": False,
        "run_web": False,
        "run_windows_web": False,
        "run_e2e": False,
    }

    vendor_change = ci_change_filter.classify_changes(
        "pull_request",
        ["apps/mobile/vendor/picomatch-4.0.7-caseops.1/picomatch-4.0.7-caseops.1.tgz"],
    )
    assert vendor_change["run_web"] is True
    assert vendor_change["run_windows_web"] is True
    assert vendor_change["run_e2e"] is True


def test_pure_api_pr_skips_windows_web_and_statute_evidence() -> None:
    flags = ci_change_filter.classify_changes(
        "pull_request",
        [
            "apps/api/src/caseops_api/api/routes/matters.py",
            "apps/api/tests/test_matters.py",
            "docs/notes.md",
        ],
    )
    assert flags == {
        "docs_only": False,
        "run_api": True,
        "run_statute_evidence": False,
        "run_postgres": True,
        "run_web": True,
        "run_windows_web": False,
        "run_e2e": True,
    }


@pytest.mark.parametrize(
    "path",
    [
        "apps/api/src/caseops_api/services/authorities_search.py",
        "apps/api/src/caseops_api/services/official_statute_loader.py",
        "apps/api/src/caseops_api/services/corpus_ingestion.py",
        "apps/api/src/caseops_api/scripts/seed_data/verified_statute_documents.json",
        "apps/api/tests/test_statute_catalogue_postgres.py",
        "tests/fixtures/statutes/structured-schedule-api.json",
        "scripts/build_verified_statute_bundle.py",
        "scripts/tests/test_statute_bundle_compiler.py",
        ".github/workflows/ci.yml",
        "apps/api/pyproject.toml",
        "apps/api/uv.lock",
    ],
)
def test_statute_and_workflow_paths_enable_statute_evidence(path: str) -> None:
    flags = ci_change_filter.classify_changes("pull_request", [path])
    assert flags["run_statute_evidence"] is True


@pytest.mark.parametrize(
    "path",
    [
        "apps/web/components/matters/MatterCard.tsx",
        "package.json",
        "package-lock.json",
        ".github/workflows/ci.yml",
        "tests/e2e/app-spine.spec.ts",
        "license-policy/reviewed-packages.json",
        "scripts/ci_change_filter.py",
        "apps/api/pyproject.toml",
        "apps/api/uv.lock",
        "apps/api/src/caseops_api/assets/pdf_fonts/OFL-Noto.txt",
        "apps/api/vendor/uharfbuzz-0.57.0/LICENSE",
    ],
)
def test_web_shared_and_license_paths_enable_windows_web(path: str) -> None:
    flags = ci_change_filter.classify_changes("pull_request", [path])
    assert flags["run_windows_web"] is True


def test_api_aggregate_guard_fails_closed_for_every_combination() -> None:
    guard = _load_workflow("ci.yml")["jobs"]["api"]["steps"][0]["run"]
    assert _run_bash_guard(
        guard,
        {
            "CHANGES_RESULT": "success",
            "RUN_API": "true",
            "RUN_STATUTE_EVIDENCE": "true",
            "API_RUFF_RESULT": "success",
            "API_SHARDS_RESULT": "success",
            "STATUTE_RESULT": "success",
        },
    ) == 0
    # Docs-only PR: api-ruff passes, shards and statute skipped.
    assert _run_bash_guard(
        guard,
        {
            "CHANGES_RESULT": "success",
            "RUN_API": "false",
            "RUN_STATUTE_EVIDENCE": "false",
            "API_RUFF_RESULT": "success",
            "API_SHARDS_RESULT": "skipped",
            "STATUTE_RESULT": "skipped",
        },
    ) == 0
    # Regular non-statute API PR: api-ruff + shards pass, statute skipped.
    assert _run_bash_guard(
        guard,
        {
            "CHANGES_RESULT": "success",
            "RUN_API": "true",
            "RUN_STATUTE_EVIDENCE": "false",
            "API_RUFF_RESULT": "success",
            "API_SHARDS_RESULT": "success",
            "STATUTE_RESULT": "skipped",
        },
    ) == 0
    # Unexpected skip when RUN_API=true must fail.
    assert _run_bash_guard(
        guard,
        {
            "CHANGES_RESULT": "success",
            "RUN_API": "true",
            "RUN_STATUTE_EVIDENCE": "false",
            "API_RUFF_RESULT": "success",
            "API_SHARDS_RESULT": "skipped",
            "STATUTE_RESULT": "skipped",
        },
    ) != 0
    # Failed api-ruff on docs-only PR must still fail.
    assert _run_bash_guard(
        guard,
        {
            "CHANGES_RESULT": "success",
            "RUN_API": "false",
            "RUN_STATUTE_EVIDENCE": "false",
            "API_RUFF_RESULT": "failure",
            "API_SHARDS_RESULT": "skipped",
            "STATUTE_RESULT": "skipped",
        },
    ) != 0
    # Failed changes job must fail closed.
    assert _run_bash_guard(
        guard,
        {
            "CHANGES_RESULT": "failure",
            "RUN_API": "false",
            "RUN_STATUTE_EVIDENCE": "false",
            "API_RUFF_RESULT": "success",
            "API_SHARDS_RESULT": "skipped",
            "STATUTE_RESULT": "skipped",
        },
    ) != 0


def test_postgres_and_windows_web_gate_guards_fail_closed() -> None:
    jobs = _load_workflow("ci.yml")["jobs"]
    pg_guard = jobs["postgres-validation"]["steps"][0]["run"]
    win_guard = jobs["web-windows-gate"]["steps"][0]["run"]

    for guard, flag_var, res_var in (
        (pg_guard, "RUN_POSTGRES", "PG_SHARDS_RESULT"),
        (win_guard, "RUN_WINDOWS_WEB", "WEB_WINDOWS_RESULT"),
    ):
        assert _run_bash_guard(
            guard, {"CHANGES_RESULT": "success", flag_var: "true", res_var: "success"}
        ) == 0
        assert _run_bash_guard(
            guard, {"CHANGES_RESULT": "success", flag_var: "false", res_var: "skipped"}
        ) == 0
        for bad_res in ("failure", "cancelled", "skipped", ""):
            assert _run_bash_guard(
                guard, {"CHANGES_RESULT": "success", flag_var: "true", res_var: bad_res}
            ) != 0
        for bad_res in ("failure", "cancelled", "success", ""):
            assert _run_bash_guard(
                guard, {"CHANGES_RESULT": "success", flag_var: "false", res_var: bad_res}
            ) != 0
        assert _run_bash_guard(
            guard, {"CHANGES_RESULT": "failure", flag_var: "false", res_var: "skipped"}
        ) != 0


def test_ci_caching_shared_next_build_and_vitest_linux_workers() -> None:
    ci = _load_workflow("ci.yml")
    jobs = ci["jobs"]

    # Playwright Chromium cache precedes install in web, web-windows, and e2e-projects.
    for job_id, expected_path in (
        ("web", "~/.cache/ms-playwright"),
        ("web-windows", "~/AppData/Local/ms-playwright"),
        ("e2e-projects", "~/.cache/ms-playwright"),
    ):
        steps = jobs[job_id]["steps"]
        cache_idx = next(
            i for i, s in enumerate(steps) if s.get("name") == "Cache Playwright Chromium browser"
        )
        install_idx = next(
            i for i, s in enumerate(steps)
            if "playwright install chromium" in str(s.get("run", ""))
        )
        assert cache_idx < install_idx
        assert steps[cache_idx]["with"]["path"] == expected_path

    # Shared Next.js build baked with 127.0.0.1:8000 is uploaded by web and reused by e2e-projects.
    web_build = next(s for s in jobs["web"]["steps"] if s.get("name") == "Next build")
    assert web_build["env"]["NEXT_PUBLIC_API_BASE_URL"] == "http://127.0.0.1:8000"
    assert not any(
        s.get("run") == "npm run build:web" for s in jobs["e2e-projects"]["steps"]
    )
    assert any(
        s.get("name") == "Download shared Next build for e2e"
        and s.get("with", {}).get("name") == "e2e-next-build-${{ github.sha }}"
        for s in jobs["e2e-projects"]["steps"]
    )

    # Postgres ephemeral durability tuning runs without altering work_mem.
    pg_enable = next(
        s for s in jobs["postgres-validation-shards"]["steps"]
        if s.get("name") == "Enable pgvector extension on the test DB"
    )
    assert "ALTER SYSTEM SET fsync = off;" in pg_enable["run"]
    assert "ALTER SYSTEM SET synchronous_commit = off;" in pg_enable["run"]
    assert "ALTER SYSTEM SET full_page_writes = off;" in pg_enable["run"]
    assert "SELECT pg_reload_conf();" in pg_enable["run"]
    assert "SET work_mem" not in pg_enable["run"]

    # Linux Vitest uses 4 workers while Windows remains pinned at 2.
    vitest_cfg = (REPO_ROOT / "apps/web/vitest.config.ts").read_text(encoding="utf-8")
    assert 'maxWorkers: process.platform === "win32" ? 2 : 4' in vitest_cfg


def test_changes_job_uses_full_checkout_history_and_mobile_pr_triggers_cover_matters() -> None:
    ci_raw = (REPO_ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")
    assert "&& 0 || 1" not in ci_raw

    ci = _load_workflow("ci.yml")
    changes_steps = ci["jobs"]["changes"]["steps"]
    checkout = next(
        step for step in changes_steps if str(step.get("uses", "")).startswith("actions/checkout@")
    )
    assert checkout["with"]["fetch-depth"] == 0
    assert type(checkout["with"]["fetch-depth"]) is int

    mobile = _load_workflow("mobile-source.yml")
    pr_paths = mobile[True]["pull_request"]["paths"]
    assert "apps/api/src/caseops_api/api/routes/matters.py" in pr_paths
    assert "apps/api/src/caseops_api/services/matters.py" in pr_paths
