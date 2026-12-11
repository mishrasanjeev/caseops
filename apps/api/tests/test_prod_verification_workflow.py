from __future__ import annotations

import ast
import hashlib
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[3]
TESTER_VERSION_GUARD = (
    "version=2\n"
    "if grep -Fxq 'BATCH5_CONTRACT_VERSION = 1' scripts/prod_playwright_evidence.py; "
    "then version=3; fi\n"
    'python scripts/prod_playwright_evidence.py tester-partition-contract '
    '--required-version "$version"\n'
)


def _assert_playwright_provider_marker(name: str, config: str, helper: str) -> None:
    inherited = {
        "playwright.app.self-hosted.config.ts",
        "playwright.docker.config.ts",
    }
    if name in inherited:
        assert 'from "./playwright.app.config"' in config
        assert "...appConfig" in config
        return
    assert 'from "./tests/e2e/support/cost-controls"' in config
    if name in {"playwright.app.config.ts", "playwright.config.ts"}:
        assert 'import { localTransportHeaders }' in config
        assert "extraHTTPHeaders: localTransportHeaders(webBaseUrl)" in config
        assert '"X-CaseOps-Automated-Test": "no-paid-providers"' in helper
        assert (
            'return { ...noPaidProviderHeaders, ...(local ? { Connection: "close" } : {}) };'
        ) in helper
    else:
        assert "extraHTTPHeaders: noPaidProviderHeaders" in config


def test_every_playwright_config_blocks_paid_provider_requests() -> None:
    helper = (REPO_ROOT / "tests/e2e/support/cost-controls.ts").read_text(encoding="utf-8")
    assert '"X-CaseOps-Automated-Test": "no-paid-providers"' in helper
    inherited = {"playwright.app.self-hosted.config.ts", "playwright.docker.config.ts"}
    explicitly_nonbillable = {"playwright.provider-nonbillable-live.config.ts"}
    configs = sorted(REPO_ROOT.glob("playwright*.config.ts"))
    assert {path.name for path in configs} >= inherited | explicitly_nonbillable
    for config_path in configs:
        config = config_path.read_text(encoding="utf-8")
        _assert_playwright_provider_marker(config_path.name, config, helper)

def test_oct13_production_mutations_own_test_legal_credentials_and_release_code() -> None:
    import yaml

    workflow = yaml.safe_load((REPO_ROOT / ".github/workflows/prod-verify.yml").read_text(
        encoding="utf-8",
    ))
    selected = [
        step
        for job in workflow["jobs"].values()
        if {"test-legal-core-a", "test-legal-core-b"}
        & set(job.get("strategy", {}).get("matrix", {}).get("suite", []))
        for step in job.get("steps", [])
        if step.get("name") == "Run release-owned test-legal portfolio and Calendar regressions"
    ]
    assert len(selected) == 2 and selected[0] == selected[1]
    step = selected[0]
    assert step["if"] == (
        "always() && !cancelled() && "
        "steps.prod-playwright-prerequisites.outputs.ready == 'true' && "
        "(matrix.suite == 'test-legal-write-oct13-a' || "
        "matrix.suite == 'test-legal-write-oct13-b' || "
        "matrix.suite == 'test-legal-core-a' || "
        "matrix.suite == 'test-legal-core-b')"
    )
    assert step["env"]["CASEOPS_RAM_PROD_SLUG"] == "test-legal"
    assert "secrets.CASEOPS_TEST_LEGAL_PROD_PASSWORD" in step["env"]["CASEOPS_RAM_PROD_PASSWORD"]
    assert (
        "needs.resolve-release.outputs.release_sha" in step["env"]["CASEOPS_EXPECTED_RELEASE_SHA"]
    )
    assert (
        "git merge-base --is-ancestor HEAD 30e7229368de013123e9a48db2b19230829ddac2" in step["run"]
    )
    assert "test -f tests/e2e/ram-2026-10-13-ip-portfolio.spec.ts" in step["run"]
    assert "--project=test-legal-write-prod-chromium --workers=1 --retries=0" in step["run"]
    config = (REPO_ROOT / "playwright.prod-ram.config.ts").read_text(encoding="utf-8")
    project = config.split('name: "test-legal-write-prod-chromium"', 1)[1].split("name:", 1)[0]
    assert (
        "testMatch: [OCT13_PORTFOLIO_CALENDAR_SPECS, NOTES22_PROD_SPEC, "
        "OFFICIAL_REFERENCE_PROD_SPEC]" in project
    )
    assert "storageState: { cookies: [], origins: [] }" in project
    evidence_step = [step for step in workflow["jobs"]["prod-playwright-shards"]["steps"]
                     if step.get("name") == "Reconcile required native Playwright evidence"]
    assert len(evidence_step) == 1
    assert (
        'tester|tester-catalog|tester-index|test-legal-write-oct13-a|'
        'test-legal-write-oct13-b) required=("$SUITE")'
    ) in (
        evidence_step[0]["run"]
    )



def test_notes22_production_case_uses_its_required_tenant_project() -> None:
    import yaml

    config = (REPO_ROOT / "playwright.prod-ram.config.ts").read_text(encoding="utf-8")
    tester = config.split('name: "tester-prod-chromium"', 1)[1].split("name:", 1)[0]
    writer = config.split('name: "test-legal-write-prod-chromium"', 1)[1].split("name:", 1)[0]
    assert (
        "testIgnore: [RETAINED_INDEX_PROD_SPECS, NOTES22_PROD_SPEC, "
        "OFFICIAL_REFERENCE_PROD_SPEC, WORKSPACE_REQUIREMENTS_SPECS]"
        in tester
    )
    assert (
        "testMatch: [OCT13_PORTFOLIO_CALENDAR_SPECS, NOTES22_PROD_SPEC, "
        "OFFICIAL_REFERENCE_PROD_SPEC]" in writer
    )
    source = (REPO_ROOT / "tests/e2e/ram-2026-10-22-prod.spec.ts").read_text(encoding="utf-8")
    assert 'if (!local && credentials.company_slug !== "test-legal")' in source
    workflow = yaml.safe_load((REPO_ROOT / ".github/workflows/prod-verify.yml").read_text(
        encoding="utf-8",
    ))
    step = next(
        item for item in workflow["jobs"]["prod-playwright-shards"]["steps"]
        if item.get("name") == "Run release-owned test-legal portfolio and Calendar regressions"
    )
    assert step["env"]["CASEOPS_RAM_PROD_SLUG"] == "test-legal"
    assert step["env"]["CASEOPS_RAM_PROD_EMAIL"] == "ram@testfirm.com"
    assert "secrets.CASEOPS_TEST_LEGAL_PROD_PASSWORD" in step["env"]["CASEOPS_RAM_PROD_PASSWORD"]
    assert step["if"] == (
        "always() && !cancelled() && "
        "steps.prod-playwright-prerequisites.outputs.ready == 'true' && "
        "(matrix.suite == 'test-legal-write-oct13-a' || "
        "matrix.suite == 'test-legal-write-oct13-b' || "
        "matrix.suite == 'test-legal-core-a' || "
        "matrix.suite == 'test-legal-core-b')"
    )
    assert "--project=test-legal-write-prod-chromium --workers=1 --retries=0" in step["run"]


def test_batch3_production_gate_owns_source_credentials_and_all_three_native_roles() -> None:
    import yaml

    workflow = yaml.safe_load((REPO_ROOT / ".github/workflows/prod-verify.yml").read_text(
        encoding="utf-8",
    ))
    steps = workflow["jobs"]["prod-playwright-shards"]["steps"]
    name = "Run release-owned Batch3 client and retained drafting acceptance"
    step = next(item for item in steps if item.get("name") == name)
    assert step["if"] == (
        "always() && !cancelled() && "
        "steps.prod-playwright-prerequisites.outputs.ready == 'true' && "
        "(matrix.suite == 'batch3' || matrix.suite == 'test-legal-core-b')"
    )
    assert step["env"]["CASEOPS_RAM_PROD_SLUG"] == "test-legal"
    assert "secrets.CASEOPS_TEST_LEGAL_PROD_PASSWORD" in step["env"]["CASEOPS_RAM_PROD_PASSWORD"]
    assert (
        "needs.resolve-release.outputs.release_sha" in step["env"]["CASEOPS_EXPECTED_RELEASE_SHA"]
    )
    assert "if [ ! -f tests/e2e/ram-2026-10-22-drafting.prod.spec.ts ]" in step["run"]
    ancestor = "git merge-base --is-ancestor HEAD 38b700facbbadc7e730aca09329a436a9008e3ac"
    assert ancestor in step["run"]
    roles = {
        "batch3-clients-desktop": "batch3-clients-prod-chromium",
        "batch3-clients-mobile": "batch3-clients-prod-mobile",
        "batch3-drafts-readonly": "batch3-drafts-readonly-prod-chromium",
    }
    for role, project in roles.items():
        assert f'" {role} --config=playwright.prod-ram.config.ts --project={project}' in step["run"]
    assert step["run"].count("--workers=1 --retries=0 --reporter=list") == 3
    reconcile = next(item for item in steps
                     if item.get("name") == "Reconcile required native Playwright evidence")
    required = "required+=(batch3-clients-desktop batch3-clients-mobile batch3-drafts-readonly)"
    assert required in reconcile["run"]
    config = (REPO_ROOT / "playwright.prod-ram.config.ts").read_text(encoding="utf-8")
    for project in roles.values():
        block = config.split(f'name: "{project}"', 1)[1].split("name:", 1)[0]
        assert "retries: 0" in block and "dependencies: []" in block
        assert "storageState: { cookies: [], origins: [] }" in block
        assert 'trace: "off", screenshot: "off", video: "off"' in block
    tester = config.split('name: "tester-prod-chromium"', 1)[1].split("name:", 1)[0]
    assert "BATCH3_DRAFT_READONLY_SPEC" not in tester
    mobile = config.split('name: "batch3-clients-prod-mobile"', 1)[1].split("name:", 1)[0]
    assert "hasTouch: true" in mobile and "isMobile: true" in mobile
    assert "launchOptions" not in mobile


BATCH4_STEP = "Run release-owned Batch4 tester acceptance"
# The origin/main first-parent commit just before Batch4: it has no Batch4 specs.
BATCH4_BASE = "02d0b0e48ec86e1ff59866cb9bc53f8c35ddf232"
BATCH4_ROLES = {
    "batch4-desktop": "batch4-prod-chromium",
    "batch4-mobile": "batch4-prod-mobile",
    "batch4-governance-desktop": "batch4-governance-prod-chromium",
    "batch4-governance-mobile": "batch4-governance-prod-mobile",
}
GOVERNANCE_STATE = {
    "schema_version": 1, "enabled": False, "rollout_expires_at": None, "approved_by": None,
    "evidence": None,
}


def _shard_step(name: str) -> dict:
    import yaml

    workflow = yaml.safe_load((REPO_ROOT / ".github/workflows/prod-verify.yml").read_text(
        encoding="utf-8",
    ))
    matches = [step for step in workflow["jobs"]["prod-playwright-shards"]["steps"]
               if step.get("name") == name]
    assert len(matches) == 1
    return matches[0]


def test_batch4_production_gate_owns_tester_credentials_and_governance_split() -> None:
    import yaml

    workflow = yaml.safe_load((REPO_ROOT / ".github/workflows/prod-verify.yml").read_text(
        encoding="utf-8",
    ))
    steps = workflow["jobs"]["prod-playwright-shards"]["steps"]
    names = [step.get("name") for step in steps]
    assert names.index(BATCH4_STEP) == names.index(
        "Run release-owned Batch3 client and retained drafting acceptance"
    ) + 1
    step = steps[names.index(BATCH4_STEP)]
    assert step["id"] == "batch4-tester"
    assert step["if"] == "matrix.suite == 'batch4' || matrix.suite == 'test-legal-batches-a'"
    assert step["env"] == {
        "CASEOPS_RAM_PROD_SLUG": "test-legal",
        "CASEOPS_RAM_PROD_EMAIL": "ram@testfirm.com",
        "CASEOPS_RAM_PROD_PASSWORD": "${{ secrets.CASEOPS_TEST_LEGAL_PROD_PASSWORD }}",
        "PROD_BASE_URL": "${{ vars.PROD_BASE_URL }}",
        "PROD_API_BASE_URL": "${{ vars.PROD_API_BASE_URL }}",
        "CASEOPS_EXPECTED_RELEASE_SHA": "${{ needs.resolve-release.outputs.release_sha }}",
        # Node runs only under the prepared host trust policy, like every other
        # Node step (scripts/mobile/tooling.test.mjs owns that contract).
        **{
            key: "${{ steps.node_trust.outputs." + key + " }}"
            for key in (
                "NODE_OPTIONS",
                "SSL_CERT_FILE",
                "SSL_CERT_DIR",
                "CASEOPS_HOST_NODE_TRUST_POLICY_FILE",
                "CASEOPS_HOST_NODE_TRUST_POLICY_SHA256",
                "NPM_CONFIG_USERCONFIG",
                "NPM_CONFIG_GLOBALCONFIG",
                "NPM_CONFIG_STRICT_SSL",
                "NPM_CONFIG_REGISTRY",
            )
        },
    }
    # Every variable the Batch4 production runtime requires is supplied by the step.
    support = (REPO_ROOT / "tests/e2e/support/ram-bugs4.ts").read_text(encoding="utf-8")
    for key in ("PROD_API_BASE_URL", "CASEOPS_EXPECTED_RELEASE_SHA", "CASEOPS_RAM_PROD_EMAIL",
                "CASEOPS_RAM_PROD_PASSWORD"):
        assert f'required("{key}")' in support
        assert key in step["env"]
    assert "process.env.CASEOPS_RAM_PROD_SLUG" in support
    assert f"git merge-base --is-ancestor HEAD {BATCH4_BASE}" in step["run"]
    for role, project in BATCH4_ROLES.items():
        assert step["run"].count(
            f'caseops-prod-playwright" {role} --config=playwright.prod-ram.config.ts '
            f"--project={project} --workers=1 --retries=0 --reporter=list "
            f"--output=test-results/{role}\n"
        ) == 1
    reconcile = next(item for item in steps
                     if item.get("name") == "Reconcile required native Playwright evidence")
    assert "required+=(batch4-desktop batch4-mobile)" in reconcile["run"]
    assert "enabled) required+=(batch4-governance-desktop batch4-governance-mobile) ;;" in (
        reconcile["run"]
    )
    # Reconcile owes exactly the roles the step ran against the live state.
    assert reconcile["env"]["BATCH4_GOVERNANCE"] == "${{ steps.batch4-tester.outputs.governance }}"
    assert "batch4-governance)" not in reconcile["run"]
    assert step["run"].count("python scripts/prod_rule_governance_live.py") == 1
    assert 'echo "governance=$governance" >> "$GITHUB_OUTPUT"' in step["run"]
    config = (REPO_ROOT / "playwright.prod-ram.config.ts").read_text(encoding="utf-8")
    assert "const BATCH4_GOVERNANCE_SPEC = /ram-2026-10-31-governance-ui\\.spec\\.ts$/;" in config
    for project in BATCH4_ROLES.values():
        block = config.split(f'name: "{project}"', 1)[1].split("name:", 1)[0]
        governance = "governance" in project
        assert ("testMatch: BATCH4_GOVERNANCE_SPEC," in block) is governance
        excluded = "testMatch: BATCH4_SPECS,\n      testIgnore: BATCH4_GOVERNANCE_SPEC,"
        assert (excluded in block) is not governance
        assert "retries: 0" in block and "fullyParallel: false" in block
        assert "storageState: { cookies: [], origins: [] }" in block
        assert 'trace: "off", screenshot: "off", video: "off"' in block
        if project.endswith("-mobile"):
            assert "grep: /\\[mobile\\]/," in block and "grepInvert: /\\[local-only\\]/," in block
            assert "hasTouch: true" in block and "isMobile: true" in block
        else:
            assert "grepInvert: /\\[mobile\\]|\\[local-only\\]/," in block
    # Mutating halves of read-only tester checks never join the reviewed tester union.
    tester = config.split('name: "tester-prod-chromium"', 1)[1].split("name:", 1)[0]
    assert "grepInvert: /\\[local-only\\]/," in tester


def _git(*args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["git", *args], cwd=REPO_ROOT, capture_output=True, text=True, timeout=60, check=False,
    )


def test_batch4_predates_anchor_is_a_main_first_parent_commit_without_batch4_specs() -> None:
    # Ordinary CI test shards are shallow and must not fetch; full-history checkouts
    # (local and release review) prove the anchor against real history.
    if _git("rev-parse", "--is-shallow-repository").stdout.strip() != "false":
        pytest.skip("Shallow or absent Git history; the anchor needs the full repository history.")
    assert _git("cat-file", "-e", f"{BATCH4_BASE}^{{commit}}").returncode == 0
    for spec in ("ram-2026-10-31-control-crawl.spec.ts", "ram-2026-10-31-governance-ui.spec.ts"):
        assert _git("cat-file", "-e", f"{BATCH4_BASE}:tests/e2e/{spec}").returncode != 0
    main = "refs/remotes/origin/main"
    assert _git("rev-parse", "--verify", "--quiet", main).returncode == 0
    # A first-parent main commit: no commit from inside the Batch4 branch is its ancestor.
    first_parent = _git("rev-list", "--first-parent", main).stdout.split()
    assert BATCH4_BASE in first_parent


def _git_bash() -> str:
    bash = "C:/Program Files/Git/bin/bash.exe" if os.name == "nt" else shutil.which("bash")
    assert bash and Path(bash).is_file()
    return bash


def _batch4_checkout(tmp_path: Path, *, specs: bool, governance: object) -> Path:
    root = tmp_path / "checkout"
    (root / "scripts").mkdir(parents=True)
    shutil.copy(REPO_ROOT / "scripts/prod_playwright_evidence.py", root / "scripts")
    if specs:
        (root / "tests/e2e").mkdir(parents=True)
        for name in ("ram-2026-10-31-control-crawl.spec.ts", "ram-2026-10-31-governance-ui.spec.ts",
                     "ram-2026-10-22-drafting.prod.spec.ts"):
            (root / "tests/e2e" / name).touch()
    if governance is not None:
        (root / "deploy").mkdir()
        text = governance if isinstance(governance, str) else json.dumps(
            {**GOVERNANCE_STATE, "enabled": governance}
        )
        (root / "deploy/ip-rule-governance-state.json").write_text(text, encoding="utf-8")
    return root


def _run_offline_step(
    tmp_path: Path, script: str, root: Path, env: dict[str, str], ancestor: int = 1,
    live: str = "disabled", head_sha: str = "a" * 40, tracked_specs: str = "",
    git_error: str = "",
) -> tuple[subprocess.CompletedProcess[str], list[list[str]], list[str], list[str]]:
    if git_error not in {"", "head", "tree"}:
        raise ValueError("Unsupported offline Git failure boundary")
    runner = tmp_path / "runner"
    runner.mkdir()
    calls = tmp_path / "calls.log"
    validated = tmp_path / "validated.log"
    outputs = tmp_path / "github-output"
    (runner / "caseops-prod-playwright").write_text(
        'printf \'%s\\n\' "$*" >> "$CASEOPS_TEST_CALLS"\n', encoding="utf-8", newline="\n",
    )
    # Only shell shims run: no Playwright, network, or real git history is touched.
    shims = (
        'git() { case "$*" in\n'
        '"merge-base --is-ancestor HEAD ' + BATCH4_BASE + '") '
        'return "$CASEOPS_TEST_ANCESTOR" ;;\n'
        '"rev-parse HEAD") [[ "$CASEOPS_TEST_GIT_ERROR" != head ]] || return 1; '
        'printf \'%s\\n\' "$CASEOPS_TEST_HEAD_SHA" ;;\n'
        '"ls-tree --name-only HEAD -- tests/e2e/ram-2026-10-31-control-crawl.spec.ts '
        'tests/e2e/ram-2026-10-31-governance-ui.spec.ts") '
        '[[ "$CASEOPS_TEST_GIT_ERROR" != tree ]] || return 1; '
        'printf \'%s\' "$CASEOPS_TEST_TRACKED_SPECS" ;;\n'
        '*) return 97 ;; esac; }\n'
        'python() { if [[ "$#" -ge 4 && "${1:-}" == scripts/prod_playwright_evidence.py '
        '&& "${2:-}" == validate && "${3:-}" == --required ]]; then '
        'printf \'%s\\n\' "${@:4}" > "$CASEOPS_TEST_VALIDATED"; return 0; fi; '
        # The live production probe is replaced: no credentials leave the test.
        'if [[ "${1:-}" == scripts/prod_rule_governance_live.py ]]; then '
        '[[ "$CASEOPS_TEST_LIVE" != fail ]] || return 1; '
        'printf \'%s\\n\' "$CASEOPS_TEST_LIVE"; return 0; fi; '
        'if [[ "$#" == 2 && "${1:-}" == scripts/prod_playwright_evidence.py '
        '&& "${2:-}" == batch4-governance ]]; then '
        '"$CASEOPS_TEST_PYTHON" "$@"; return; fi; '
        'if [[ "$#" == 2 && "${1:-}" == - && "${2:-}" == '
        'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa ]]; then '
        '"$CASEOPS_TEST_PYTHON" "$@"; return; fi; return 98; }\n'
    )
    environment = {
        key: value for key, value in os.environ.items()
        if not key.startswith(("CASEOPS_", "PROD_"))
    }
    environment.update({
        "RUNNER_TEMP": runner.as_posix(), "CASEOPS_TEST_CALLS": calls.as_posix(),
        "CASEOPS_TEST_VALIDATED": validated.as_posix(), "CASEOPS_TEST_ANCESTOR": str(ancestor),
        "CASEOPS_TEST_PYTHON": Path(sys.executable).as_posix(), "PYTHONUTF8": "1",
        "CASEOPS_TEST_LIVE": live, "CASEOPS_TEST_HEAD_SHA": head_sha,
        "CASEOPS_TEST_TRACKED_SPECS": tracked_specs, "CASEOPS_TEST_GIT_ERROR": git_error,
        "GITHUB_OUTPUT": outputs.as_posix(), **env,
    })
    result = subprocess.run(
        [_git_bash(), "-c", shims + script], cwd=root, env=environment,
        capture_output=True, text=True, timeout=60, check=False,
    )
    invoked = [line.split() for line in calls.read_text(
        encoding="utf-8",
    ).splitlines()] if calls.exists() else []
    required = validated.read_text(encoding="utf-8").split() if validated.exists() else []
    recorded = outputs.read_text(encoding="utf-8").split() if outputs.exists() else []
    return result, invoked, required, recorded


BATCH4_PRESENT_ENV = {
    "CASEOPS_RAM_PROD_SLUG": "test-legal", "CASEOPS_RAM_PROD_EMAIL": "ram@testfirm.com",
    "CASEOPS_RAM_PROD_PASSWORD": "offline-not-used", "CASEOPS_EXPECTED_RELEASE_SHA": "a" * 40,
}


WAITS = (
    "::notice::Rule governance is disabled in production; BUG-003..006 production proof waits "
    "for the enabled state."
)
AHEAD = (
    "::notice::Production enables rule governance ahead of the checked-in state (IPLF-027B A2); "
    "BUG-003..006 run against the live state."
)


@pytest.mark.parametrize(("checked_in", "live", "roles", "notice"), [
    (False, "disabled", ["batch4-desktop", "batch4-mobile"], WAITS),
    (True, "enabled", list(BATCH4_ROLES), None),
    # IPLF-027B A2: config-only enable on the unchanged release must prove BUG-003..006.
    (False, "enabled", list(BATCH4_ROLES), AHEAD),
])
def test_batch4_step_runs_exactly_the_roles_the_live_governance_state_allows(
    tmp_path: Path, checked_in: bool, live: str, roles: list[str], notice: str | None,
) -> None:
    root = _batch4_checkout(tmp_path, specs=True, governance=checked_in)
    result, invoked, _, recorded = _run_offline_step(
        tmp_path, _shard_step(BATCH4_STEP)["run"], root, BATCH4_PRESENT_ENV, live=live,
    )
    assert result.returncode == 0, result.stderr
    assert invoked == [[
        role, "--config=playwright.prod-ram.config.ts", f"--project={BATCH4_ROLES[role]}",
        "--workers=1", "--retries=0", "--reporter=list", f"--output=test-results/{role}",
    ] for role in roles]
    assert [line for line in result.stdout.splitlines() if line.startswith("::")] == (
        [notice] if notice else []
    )
    assert recorded == [f"governance={live}"]


@pytest.mark.parametrize(("live", "message"), [
    ("disabled", "::error::The serving release enables rule governance but production reports "
     "it disabled."),
    ("fail", "::error::Could not read the live production rule-governance state."),
])
def test_batch4_step_fails_before_any_browser_when_the_live_state_is_wrong_or_unknown(
    tmp_path: Path, live: str, message: str,
) -> None:
    root = _batch4_checkout(tmp_path, specs=True, governance=True)
    result, invoked, _, recorded = _run_offline_step(
        tmp_path, _shard_step(BATCH4_STEP)["run"], root, BATCH4_PRESENT_ENV, live=live,
    )
    assert result.returncode == 1
    assert result.stdout.strip() == message
    assert invoked == [] and recorded == []


@pytest.mark.parametrize(("ancestor", "code", "message"), [
    (0, 0, "::notice::Serving source predates Batch4 acceptance; no new-feature certification."),
    (1, 1, "::error::Newer serving release is missing Batch4 acceptance."),
])
def test_batch4_step_admits_only_an_ancestor_release_without_batch4_specs(
    tmp_path: Path, ancestor: int, code: int, message: str,
) -> None:
    root = _batch4_checkout(tmp_path, specs=False, governance=False)
    result, invoked, _, _ = _run_offline_step(
        tmp_path, _shard_step(BATCH4_STEP)["run"], root, BATCH4_PRESENT_ENV, ancestor=ancestor,
    )
    assert result.returncode == code
    assert result.stdout.strip() == message
    assert invoked == []


@pytest.mark.parametrize("governance", [None, "not json", '{"enabled": "true"}', json.dumps(
    {**GOVERNANCE_STATE, "enabled": "true"})])
def test_batch4_step_fails_closed_without_a_valid_governance_state(
    tmp_path: Path, governance: str | None,
) -> None:
    root = _batch4_checkout(tmp_path, specs=True, governance=governance)
    result, invoked, _, recorded = _run_offline_step(
        tmp_path, _shard_step(BATCH4_STEP)["run"], root, BATCH4_PRESENT_ENV, live="enabled",
    )
    assert result.returncode == 1
    assert "::error::Serving release has no valid deploy/ip-rule-governance-state.json." in (
        result.stdout
    )
    assert invoked == [] and recorded == []


@pytest.mark.parametrize("key", sorted(BATCH4_PRESENT_ENV))
@pytest.mark.parametrize("value", [None, "", " \t"])
def test_batch4_step_fails_before_any_browser_without_a_required_key(
    tmp_path: Path, key: str, value: str | None,
) -> None:
    root = _batch4_checkout(tmp_path, specs=True, governance=True)
    env = dict(BATCH4_PRESENT_ENV)
    if value is None:
        env.pop(key)
    else:
        env[key] = value
    result, invoked, _, _ = _run_offline_step(
        tmp_path, _shard_step(BATCH4_STEP)["run"], root, env,
    )
    assert result.returncode == 1
    assert result.stderr.strip() == f"::error::Missing Batch4 fixture key: {key}"
    assert "offline-not-used" not in result.stdout + result.stderr
    assert invoked == []


@pytest.mark.parametrize(("specs", "checked_in", "live", "batch4"), [
    (False, False, "", []),
    (True, False, "disabled", ["batch4-desktop", "batch4-mobile"]),
    (True, True, "enabled", list(BATCH4_ROLES)),
    # The live state, not the checked-in file, decides the owed receipts (A2).
    (True, False, "enabled", list(BATCH4_ROLES)),
])
def test_batch4_receipts_are_required_exactly_when_the_step_runs_them(
    tmp_path: Path, specs: bool, checked_in: bool, live: str, batch4: list[str],
) -> None:
    root = _batch4_checkout(tmp_path, specs=specs, governance=checked_in)
    result, _, required, _ = _run_offline_step(
        tmp_path, _shard_step("Reconcile required native Playwright evidence")["run"], root,
        {"SUITE": "batch4", "BATCH4_GOVERNANCE": live},
    )
    if not specs:
        # A pre-feature step notice is history, never current mandatory-job proof.
        assert result.returncode == 1 and required == []
        assert "Newer serving release is missing Batch4 acceptance." in result.stdout
    else:
        assert result.returncode == 0, result.stderr
        assert required == batch4


@pytest.mark.parametrize("live", [None, "", "Enabled", "enabled\nenabled", "unknown"])
def test_batch4_receipts_fail_closed_without_a_recorded_live_state(
    tmp_path: Path, live: str | None,
) -> None:
    root = _batch4_checkout(tmp_path, specs=True, governance=True)
    env = {"SUITE": "batch4"}
    if live is not None:
        env["BATCH4_GOVERNANCE"] = live
    result, _, required, _ = _run_offline_step(
        tmp_path, _shard_step("Reconcile required native Playwright evidence")["run"], root, env,
    )
    assert result.returncode == 1
    assert "::error::Batch4 acceptance recorded no live rule-governance state." in result.stdout
    assert required == []


def test_historical_provider_uat_explicitly_selects_legacy_qa_project() -> None:
    import shlex

    import yaml

    workflow = yaml.safe_load((REPO_ROOT / ".github/workflows/release-verify.yml").read_text(
        encoding="utf-8",
    ))
    step = next(item for item in workflow["jobs"]["release-playwright"]["steps"]
                if item.get("name") == "Run release-mode Playwright (CASEOPS_RELEASE_MODE=true)")
    calls = [shlex.split(line.strip()) for line in step["run"].splitlines()
             if line.strip().startswith("npx playwright test ")]
    production = [call for call in calls if "--config=playwright.prod-ram.config.ts" in call]
    assert len(production) == 1
    assert [arg for arg in production[0] if arg.startswith("--project=")] == [
        "--project=prod-chromium"
    ]
    assert any("--config=playwright.app.config.ts" in call for call in calls)
    assert step["env"]["CASEOPS_RELEASE_MODE"] == "true"
    assert "--grep-invert" in production[0]
    assert "Ram 2026-08-16 PR #237 production-safe UX proof" in production[0]


@pytest.mark.parametrize(
    ("name", "target", "old", "replacement"),
    [
        ("playwright.app.config.ts", "config", "localTransportHeaders(webBaseUrl)", "{}"),
        ("playwright.config.ts", "config", "import { localTransportHeaders }", "import {}"),
        ("playwright.docker.config.ts", "config", "...appConfig", "...{}"),
        (
            "playwright.app.self-hosted.config.ts", "config",
            "./playwright.app.config", "./unreviewed",
        ),
        (
            "playwright.prod-ram.config.ts", "config",
            "extraHTTPHeaders: noPaidProviderHeaders", "extraHTTPHeaders: {}",
        ),
        ("playwright.app.config.ts", "helper", "...noPaidProviderHeaders,", ""),
        ("playwright.config.ts", "helper", '"no-paid-providers"', '"paid-providers"'),
    ],
)
def test_provider_marker_guard_rejects_missing_or_unreviewed_headers(
    name: str, target: str, old: str, replacement: str
) -> None:
    config = (REPO_ROOT / name).read_text(encoding="utf-8")
    helper = (REPO_ROOT / "tests/e2e/support/cost-controls.ts").read_text(encoding="utf-8")
    _assert_playwright_provider_marker(name, config, helper)
    original = config if target == "config" else helper
    assert old in original
    changed = original.replace(old, replacement)
    with pytest.raises(AssertionError):
        _assert_playwright_provider_marker(
            name, changed if target == "config" else config,
            changed if target == "helper" else helper,
        )


def test_live_provider_config_is_nonbillable_bounded_and_explicitly_opted_in() -> None:
    config = (REPO_ROOT / "playwright.provider-nonbillable-live.config.ts").read_text(
        encoding="utf-8"
    )
    spec = (
        REPO_ROOT / "tests/e2e/provider-nonbillable-live-2026-09-04-prod.spec.ts"
    ).read_text(encoding="utf-8")

    assert 'CASEOPS_ALLOW_LIVE_PROVIDER_READONLY_TESTS !== "true"' in config
    assert "provider-nonbillable-live-2026-09-04-prod\\.spec\\.ts" in config
    assert "fullyParallel: false" in config
    assert "workers: 1" in config
    assert "noPaidProviderHeaders" in config
    assert "extraHTTPHeaders: noPaidProviderHeaders" in config
    assert 'required("CASEOPS_EXPECTED_RELEASE_SHA")' in spec
    assert "`${API_BASE_URL}/api/build`" in spec
    assert "`${BASE_URL}/api/release-identity`" in spec
    assert "/api/admin/provider-operations/readiness" in spec
    assert "/api/authorities/providers/indian-kanoon/health" in spec
    assert "paid_provider_blocked_for_test" in spec
    assert "max_results" not in spec


def test_exact_release_case_tracking_uses_only_stored_evidence() -> None:
    spec = (REPO_ROOT / "tests/e2e/ram-2026-08-05-prod.spec.ts").read_text(encoding="utf-8")

    assert "/api/case-tracking/search" not in spec
    assert 'expect(canaryBody.evidence_mode).toBe("verified_cached")' in spec
    assert "expect(canaryBody.provider_call_performed).toBe(false)" in spec
    assert '"provider-markdown"' in spec
    assert '"live_provider"' not in spec


def test_prod_verification_is_deploy_triggered_not_push_triggered() -> None:
    workflow = (REPO_ROOT / ".github" / "workflows" / "prod-verify.yml").read_text(encoding="utf-8")

    trigger_block = workflow.split("on:", 1)[1].split("concurrency:", 1)[0]
    assert "push:" not in trigger_block
    assert "workflow_dispatch:" in trigger_block
    assert "required: true" in trigger_block
    assert "--wait-seconds 180" in workflow
    assert "--wait-seconds 1500" not in workflow


def test_prod_verification_cancels_superseded_runs() -> None:
    workflow = (REPO_ROOT / ".github" / "workflows" / "prod-verify.yml").read_text(encoding="utf-8")

    concurrency = workflow.split("concurrency:", 1)[1].split("permissions:", 1)[0]
    assert "group: prod-verify-${{ github.event_name }}" in concurrency
    assert "cancel-in-progress: true" in concurrency


def test_scheduled_prod_verification_is_read_only() -> None:
    import yaml

    workflow = (REPO_ROOT / ".github" / "workflows" / "prod-verify.yml").read_text(
        encoding="utf-8"
    )
    parsed = yaml.safe_load(workflow)
    jobs = parsed["jobs"]
    dispatch = jobs["prod-playwright-shards"]
    scheduled = jobs["scheduled-statute-verification"]

    assert jobs["prod-public-pages"]["if"] == "github.event_name == 'workflow_dispatch'"
    assert jobs["prod-test-legal-readonly"]["if"] == "github.event_name == 'workflow_dispatch'"
    assert "github.event_name == 'workflow_dispatch'" in dispatch["if"]
    assert scheduled["if"] == "github.event_name == 'schedule'"
    scheduled_names = {step.get("name") for step in scheduled["steps"]}
    assert "Verify every release-owned statute source record" in scheduled_names
    assert "Run IPLF-037B renewal acceptance" not in scheduled_names
    assert "Run IPLF-039F cost acceptance" not in scheduled_names
    assert "Run prod-Playwright suite (notice module)" not in scheduled_names
    assert "Run exact-release patent and domain journeys" not in scheduled_names

    # A new or edited scheduled step needs explicit read-only review. Named
    # deny-lists alone missed the 22 September mutating-QA/projection overlap.
    steps_digest = hashlib.sha256(
        json.dumps(scheduled["steps"], sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()
    # Reviewed 28 October against the retained 15 October step projection:
    # Node is pinned to22.23.4; one trust preparation and nine scoped outputs
    # cover npm, Chromium, wrapper preparation and its actual Node invocation.
    # Removing exactly that reviewed delta reproduces the original7667cd82
    # projection. Every original read-only step, argument and bound remains.
    assert steps_digest == "9cb14295f2fe2118958676830220a8c734272f7f233bc12a6e77918f2e39f19f"
    config = (REPO_ROOT / "playwright.prod-ram.config.ts").read_text(encoding="utf-8")
    assert (
        'name: "statute-source-prod-chromium",\n'
        '      testMatch: /ram-2026-09-07-statute-source-data\\.spec\\.ts$/,'
    ) in config
    # The Motor Vehicles cases reuse the original bounded GET-only loop.
    # The checkout pins these exact reviewed bytes on both host platforms.
    statute_spec = (
        REPO_ROOT / "tests/e2e/ram-2026-09-07-statute-source-data.spec.ts"
    ).read_bytes()
    spec_digest = hashlib.sha256(statute_spec).hexdigest()
    assert spec_digest == "7d261c6a8ee6e8bc20bf8c798e1b545005346b52ab9fc6afb67985573c5d3fdd"


def test_prod_verification_runs_notice_suite_after_ram_failure() -> None:
    """The required Notice signal must not disappear behind another failure."""

    workflow = (REPO_ROOT / ".github" / "workflows" / "prod-verify.yml").read_text(encoding="utf-8")
    notice_step = workflow.split("- name: Run prod-Playwright suite (notice module)", 1)[1]
    next_step = notice_step.split("- name: Check release-owned patent and statute acceptance", 1)[0]

    assert "if: always()" in next_step
    assert "playwright.notice-prod.config.ts" in next_step
    assert "fail-fast: false" in workflow


def test_prod_verification_preserves_each_suite_failure_artifact() -> None:
    workflow = (REPO_ROOT / ".github" / "workflows" / "prod-verify.yml").read_text(encoding="utf-8")

    for output_directory in (
        "tester",
        "legacy",
        "test-legal-readonly",
        "ip-a0",
        "ip-renewal",
        "ip-cost",
        "notice",
        "patent",
        "statute-sources",
    ):
        assert f"--output=test-results/{output_directory}" in workflow
    upload_step = workflow.split("- name: Upload native Playwright evidence", 1)[1].split(
        "  scheduled-statute-verification:", 1
    )[0]
    assert "if: always()" in upload_step
    assert "test-results/prod-native-evidence/" in upload_step
    assert (
        "steps.prod-playwright-prerequisites.outputs.ready == 'true' && 'error' || 'warn'"
        in upload_step
    )
    assert "prod-playwright-report-${{ matrix.suite }}" in upload_step


def test_historical_a0_acceptance_is_opt_in_not_a_recurring_release_gate() -> None:
    workflow = (REPO_ROOT / ".github" / "workflows" / "prod-verify.yml").read_text(encoding="utf-8")
    trigger_block = workflow.split("on:", 1)[1].split("concurrency:", 1)[0]
    a0_step = workflow.split("- name: Run IPLF-027B A0 quiescence acceptance", 1)[1].split(
        "- name: Check IPLF-037B renewal acceptance configuration", 1
    )[0]

    assert "run_historical_a0_gate:" in trigger_block
    assert "default: false" in trigger_block
    assert "type: boolean" in trigger_block
    assert "inputs.run_historical_a0_gate == true" in a0_step
    assert "CASEOPS_IP_A0_PROD_MODE: verify" in a0_step
    # The A0 journey asserts the governance fence; after A2 it must refuse,
    # not report the intended enabled state as a failure.
    guard = a0_step.index("deploy/ip-rule-governance-state.json")
    run = a0_step.index('bash "$RUNNER_TEMP/caseops-prod-playwright" ip-a0')
    assert guard < run
    assert '["enabled"] is True' in a0_step
    assert "exit 1" in a0_step[guard:run]


def test_ip_cost_acceptance_is_isolated_and_partially_configured_runs_fail_closed() -> None:
    workflow = (REPO_ROOT / ".github" / "workflows" / "prod-verify.yml").read_text(encoding="utf-8")
    broad = (REPO_ROOT / "playwright.prod-ram.config.ts").read_text(encoding="utf-8")
    release = (REPO_ROOT / ".github" / "workflows" / "release-verify.yml").read_text(
        encoding="utf-8"
    )
    dedicated = (REPO_ROOT / "playwright.ip-cost-prod.config.ts").read_text(encoding="utf-8")

    assert "iplf-039f-cost-items-2026-08-30-prod" not in broad
    assert "playwright.ip-cost-prod.config.ts" not in release
    assert "iplf-039f-cost-items-2026-08-30-prod\\.spec\\.ts" in dedicated
    assert "Check IPLF-039F cost acceptance configuration" in workflow
    assert "Run IPLF-039F cost acceptance" in workflow
    for fixture_name in (
        "CASEOPS_IP_COST_PROD_TEST_TENANT_ACK",
        "CASEOPS_IP_COST_PROD_BILLING_MATTER_IDS_JSON",
        "CASEOPS_IP_COST_PROD_COMPANY_SLUG",
        "CASEOPS_IP_COST_PROD_EMAIL",
        "CASEOPS_IP_COST_PROD_PASSWORD",
        "CASEOPS_IP_COST_PROD_DOCKET_ID",
    ):
        assert workflow.count(fixture_name) >= 3
    assert 'if [[ "$configured" -eq 0 ]]' in workflow
    assert 'elif [[ "$configured" -ne 6 ]]' in workflow
    assert "elif [[ ! -f playwright.ip-cost-prod.config.ts ]]" in workflow
    assert "newer workflow control plane will not run unreleased test code" in workflow
    assert "Deploy the current main release before certifying IPLF-039F" in workflow
    assert "generic scheduled production verification continues independently" in workflow
    assert "steps.ip-cost-prerequisites.outputs.configured == 'true'" in workflow
    assert "--config=playwright.ip-cost-prod.config.ts" in workflow


def test_exact_release_dispatch_records_only_the_claim_proven_by_the_suite() -> None:
    import yaml

    workflow = (REPO_ROOT / ".github" / "workflows" / "prod-verify.yml").read_text(encoding="utf-8")
    parsed = yaml.safe_load(workflow)
    job = parsed["jobs"]["record-release-evidence"]
    writer = next(
        step
        for step in job["steps"]
        if step.get("name") == "Record exact-release public-claims evidence"
    )

    assert "needs.prod-playwright-shards.result == 'success'" in job["if"]
    assert job["needs"] == [
        "resolve-release", "prod-public-pages", "prod-test-legal-readonly",
        "prod-playwright-shards", "prod-qa-shards", "prod-test-legal-core-a",
        "prod-test-legal-core-b", "prod-test-legal-batches-a",
        "prod-test-legal-batches-b", "prod-test-legal-recent",
        "prod-nova-dec03-tester",
    ]
    for name in ("prod-public-pages", "prod-test-legal-readonly",
                 "prod-playwright-shards", "prod-qa-shards",
                 "prod-test-legal-core-a", "prod-test-legal-core-b",
                 "prod-test-legal-batches-a", "prod-test-legal-batches-b",
                 "prod-test-legal-recent", "prod-nova-dec03-tester"):
        assert f"needs.{name}.result == 'success'" in job["if"]
    assert "CASEOPS_MACHINE_READINESS_EVIDENCE_SECRET" in writer["env"]
    assert "needs.resolve-release.outputs.release_sha" in writer["env"]["SERVING_RELEASE_SHA"]
    assert '--run-id "github-actions:${GITHUB_RUN_ID}:${GITHUB_RUN_ATTEMPT}"' in writer["run"]
    assert "--operational public_claims_reviewed=pass" in writer["run"]
    assert "--billing" not in writer["run"]
    assert "--pine" not in writer["run"]


def test_tester_capacity_partitions_have_explicit_serial_dependencies_and_union_gate() -> None:
    import yaml

    workflow = yaml.safe_load((REPO_ROOT / ".github/workflows/prod-verify.yml").read_text(
        encoding="utf-8",
    ))
    jobs = workflow["jobs"]
    original = jobs["prod-playwright-shards"]
    assert original["strategy"]["matrix"]["suite"] == ["tester"]
    assert jobs["prod-public-pages"]["needs"] == "resolve-release"
    assert jobs["prod-public-pages"]["strategy"]["matrix"]["suite"] == ["public-pages"]
    assert jobs["prod-test-legal-readonly"]["needs"] == "resolve-release"
    assert jobs["prod-test-legal-readonly"]["strategy"]["matrix"]["suite"] == [
        "test-legal-readonly",
    ]
    assert jobs["prod-qa-shards"]["needs"] == ["resolve-release", "prod-playwright-shards"]
    assert jobs["prod-qa-shards"]["strategy"]["matrix"]["suite"] == [
        "tester-catalog", "legacy", "supporting", "patent-statute",
    ]
    for name, predecessor, suite in (
        ("prod-playwright-shards", "prod-test-legal-readonly", "tester"),
        ("prod-test-legal-core-a", "prod-playwright-shards", "test-legal-core-a"),
        ("prod-test-legal-core-b", "prod-test-legal-core-a", "test-legal-core-b"),
        ("prod-test-legal-batches-a", "prod-test-legal-core-b", "test-legal-batches-a"),
        ("prod-test-legal-batches-b", "prod-test-legal-batches-a", "test-legal-batches-b"),
        ("prod-test-legal-recent", "prod-test-legal-batches-b", "test-legal-recent"),
        ("prod-nova-dec03-tester", "prod-test-legal-recent", "nova-dec03"),
    ):
        job = jobs[name]
        assert job["name"] == "Prod Playwright (${{ matrix.suite }})"
        assert job["needs"] == ["resolve-release", predecessor]
        assert "always()" in job["if"] and "!cancelled()" in job["if"]
        assert f"needs.{predecessor}.result == 'failure'" in job["if"]
        assert f"needs.{predecessor}.result == 'cancelled'" in job["if"]
        assert "needs.resolve-release.result == 'success'" in job["if"]
        assert job["strategy"]["matrix"]["suite"] == [suite]
        assert job["steps"] == original["steps"]
    for name in ("prod-public-pages", "prod-test-legal-readonly",
                 "prod-playwright-shards", "prod-qa-shards",
                 "prod-test-legal-core-a", "prod-test-legal-core-b",
                 "prod-test-legal-batches-a", "prod-test-legal-batches-b",
                 "prod-test-legal-recent", "prod-nova-dec03-tester"):
        job = jobs[name]
        # The Aishwarya 3 Dec suite runs twelve UI-created journeys (three QA
        # matters, a seven-question conversation, uploads) and owns a longer budget.
        assert job["timeout-minutes"] == (60 if name == "prod-nova-dec03-tester" else 38)
        assert job["strategy"]["max-parallel"] == 1
        assert job["strategy"]["fail-fast"] is False
    certificate = jobs["record-release-evidence"]
    steps = certificate["steps"]
    union_index = next(
        i for i, step in enumerate(steps)
        if step.get("name") == "Require complete source-bound tester partition union"
    )
    writer_index = next(i for i, step in enumerate(steps)
                        if step.get("name") == "Record exact-release public-claims evidence")
    assert union_index < writer_index
    assert "--tester-partition-union" in steps[union_index]["run"]
    assert (
        "--required tester tester-catalog tester-index "
        "test-legal-write-oct13-a test-legal-write-oct13-b"
        in steps[union_index]["run"]
    )
    downloaded = {
        step["with"]["name"] for step in steps
        if step.get("uses") == "actions/download-artifact@v4"
    }
    assert downloaded == {
        "prod-playwright-report-tester",
        "prod-playwright-report-tester-catalog",
        "prod-playwright-report-test-legal-core-a",
        "prod-playwright-report-test-legal-core-b",
        "prod-playwright-report-test-legal-batches-a",
        "prod-playwright-report-test-legal-batches-b",
        "prod-playwright-report-test-legal-recent",
        "prod-playwright-report-nova-dec03",
    }


def test_tester_budget_split_requires_release_owned_contract_before_either_partition() -> None:
    import yaml

    workflow = yaml.safe_load((REPO_ROOT / ".github/workflows/prod-verify.yml").read_text(
        encoding="utf-8",
    ))
    job = workflow["jobs"]["prod-playwright-shards"]
    assert job["strategy"]["matrix"]["suite"] == ["tester"]
    assert workflow["jobs"]["prod-qa-shards"]["strategy"]["matrix"]["suite"][0] == "tester-catalog"
    steps = {step.get("name"): step for step in job["steps"]}
    guard = steps["Require release-owned bounded tester partition contract"]
    assert guard["if"] == (
        "matrix.suite == 'tester' || matrix.suite == 'tester-catalog' || "
        "matrix.suite == 'tester-index' || "
        "matrix.suite == 'test-legal-write-oct13-a' || "
        "matrix.suite == 'test-legal-write-oct13-b' || "
        "matrix.suite == 'test-legal-core-a' || "
        "matrix.suite == 'test-legal-core-b'"
    )
    assert guard["run"].strip() == TESTER_VERSION_GUARD.strip()
    assert job["steps"].index(guard) < job["steps"].index(
        steps["Run canonical tester production regressions"]
    )
    catalog = steps["Run source-bound September 05 catalog regressions"]
    assert job["steps"].index(guard) < job["steps"].index(catalog)
    assert catalog["if"] == "matrix.suite == 'tester-catalog'"
    assert catalog["env"] == steps["Run canonical tester production regressions"]["env"]
    assert catalog["run"] == (
        'bash "$RUNNER_TEMP/caseops-prod-playwright" tester-catalog '
        '--config=playwright.prod-ram.config.ts --project=tester-prod-chromium '
        '--workers=1 --retries=0 --reporter=list --output=test-results/tester-catalog'
    )


@pytest.mark.parametrize("release_contract", ["current", "old", "old_v1", "missing"])
def test_release_owned_tester_split_contract_cli_fails_closed_before_browser(
    tmp_path, release_contract,
):
    script = tmp_path / "scripts/prod_playwright_evidence.py"
    script.parent.mkdir()
    if release_contract == "current":
        script.write_bytes((REPO_ROOT / "scripts/prod_playwright_evidence.py").read_bytes())
    elif release_contract == "old":
        script.write_text(
            "import argparse\n"
            "p=argparse.ArgumentParser(); s=p.add_subparsers(required=True)\n"
            "s.add_parser('run'); s.add_parser('validate'); p.parse_args()\n"
            "raise AssertionError('No browser execution is permitted')\n"
        )
    elif release_contract == "old_v1":
        script.write_text("import argparse\n"
                          "p=argparse.ArgumentParser();s=p.add_subparsers(required=True)\n"
                          "s.add_parser('tester-partition-contract');p.parse_args()\n"
                          "raise AssertionError('No browser execution is permitted')\n")
    result = subprocess.run(
        [sys.executable, "-B", str(script), "tester-partition-contract", "--required-version", "3"],
        cwd=tmp_path, capture_output=True, encoding="utf-8", check=False, timeout=15,
    )
    assert not (tmp_path / "test-results").exists()
    if release_contract == "current":
        assert result.returncode == 0, result.stderr
        # Nov7 remains in B5; Nov14 references use the serialized reporting role.
        assert json.loads(result.stdout) == {
            "tester_partition_contract": 3,
            "partitions": {"tester": 97, "tester-catalog": 18,
                           "tester-index": 6, "test-legal-write-oct13-a": 40,
                           "test-legal-write-oct13-b": 15},
            "catalog_file": "ram-2026-09-05-bugs.spec.ts",
        }
    else:
        assert result.returncode != 0
        assert "No browser execution is permitted" not in result.stderr


def test_public_claims_attestation_requires_exact_release_nonmutating_browser_evidence() -> None:
    import yaml

    parsed = yaml.safe_load((REPO_ROOT / ".github/workflows/prod-verify.yml").read_text(
        encoding="utf-8",
    ))
    job = parsed["jobs"]["prod-public-pages"]
    assert "public-pages" in job["strategy"]["matrix"]["suite"]
    steps = {step.get("name"): step for step in job["steps"]}
    selected = steps["Run exact-release public SEO read-only acceptance"]
    assert "matrix.suite == 'public-pages'" in selected["if"]
    assert 'test "${{ steps.native-evidence.outputs.mode }}" = native' in selected["run"]
    assert "test -f playwright.public-seo.config.ts" in selected["run"]
    assert '--invocation' not in selected["run"]
    assert 'caseops-prod-playwright" public-pages --config=playwright.public-seo.config.ts' in (
        selected["run"]
    )
    assert "--workers=1 --retries=0 --reporter=list" in selected["run"]
    assert selected["env"]["CASEOPS_WEB_BASE_URL"] == "https://caseops.ai"
    reconcile = steps["Reconcile required native Playwright evidence"]["run"]
    public_branch = reconcile.split("public-pages)", 1)[1].split(";;", 1)[0]
    assert " ".join(public_branch.split()) == (
        'required=(public-pages) '
        'if [[ "$PLATFORM_REPORT_READY" == true ]]; then required+=(platform-reports); fi'
    )
    assert steps["Reconcile required native Playwright evidence"]["env"][
        "PLATFORM_REPORT_READY"
    ] == "${{ steps.platform-report-prerequisites.outputs.ready }}"
    config = (REPO_ROOT / "playwright.public-seo.config.ts").read_text(encoding="utf-8")
    assert "public-content\\.spec\\.ts" in config
    assert "seo_demo_20261009\\.spec\\.ts" in config
    assert "marketing\\.spec\\.ts" in config
    assert (
        "public CTA and truthful copy|public read-only prototype source rejection|"
        "FAQ panels expand and collapse"
    ) in config
    assert "globalSetup: undefined" in config and "webServer: undefined" in config
    for policy in ('trace: "off"', 'screenshot: "off"', 'video: "off"',
                   "extraHTTPHeaders: noPaidProviderHeaders"):
        assert policy in config
    assert "public-pages" not in steps.get("Run legacy QA production regressions", {}).get(
        "run", ""
    )


def test_app_ci_retains_the_complete_native_browser_inventory() -> None:
    import yaml

    workflow = yaml.safe_load((REPO_ROOT / ".github/workflows/ci.yml").read_text(encoding="utf-8"))
    steps = {step.get("name"): step for step in workflow["jobs"]["e2e-projects"]["steps"]}
    execute = steps["Playwright (app config)"]
    assert execute["id"] == "app-playwright"
    assert execute["env"]["CASEOPS_EXPECTED_RELEASE_SHA"] == "${{ github.sha }}"
    assert execute["env"]["CASEOPS_RELEASE_SHA"] == "${{ github.sha }}"
    assert execute["env"]["CASEOPS_WEB_BASE_URL"] == "http://127.0.0.1:3100"
    assert execute["run"].strip() == (
        "uv run --project apps/api --python 3.13 python "
        "scripts/prod_playwright_evidence.py run --invocation ci-${{ matrix.partition }} -- "
        "--config=playwright.app.config.ts --project=${{ matrix.project }} --workers=1 --retries=0 "
        "--reporter=list --output=test-results/${{ matrix.project }}"
    )
    reconcile = steps["Reconcile app native Playwright evidence"]
    assert reconcile["if"] == (
        "always() && steps.app-playwright.outcome != 'skipped'"
    )
    assert reconcile["env"]["CASEOPS_EXPECTED_RELEASE_SHA"] == "${{ github.sha }}"
    assert reconcile["run"].strip() == (
        "uv run --project apps/api --python 3.13 python "
        "scripts/prod_playwright_evidence.py validate --required ci-${{ matrix.partition }}"
    )
    upload = steps["Upload Playwright report"]
    assert upload["if"] == "always()"
    assert "test-results/" in upload["with"]["path"]
    assert "test-results/prod-native-evidence/ci-${{ matrix.partition }}/" in upload["with"]["path"]
    assert upload["with"]["name"] == "playwright-report-${{ matrix.partition }}"
    native = steps["Upload App native evidence"]
    assert native["if"] == "always()"
    assert native["with"] == {
        "name": "playwright-native-${{ matrix.partition }}",
        "path": "test-results/prod-native-evidence/ci-${{ matrix.partition }}/",
        "retention-days": 7, "if-no-files-found": "error",
    }


def test_app_ci_matrix_and_union_name_every_reviewed_app_partition_once() -> None:
    import importlib.util

    import yaml

    spec = importlib.util.spec_from_file_location(
        "app_partition_evidence", REPO_ROOT / "scripts/prod_playwright_evidence.py"
    )
    assert spec and spec.loader
    evidence = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(evidence)

    workflow = yaml.safe_load((REPO_ROOT / ".github/workflows/ci.yml").read_text(encoding="utf-8"))
    projects = workflow["jobs"]["e2e-projects"]
    assert projects["timeout-minutes"] == 60
    assert projects["strategy"]["fail-fast"] is False
    include = projects["strategy"]["matrix"]["include"]
    assert set(projects["strategy"]["matrix"]) == {"include"}
    # All four app partitions run concurrently in one wave.
    assert projects["strategy"]["max-parallel"] == 4 == len(include)
    assert {f"ci-{row['partition']}": row["project"] for row in include} == (
        evidence.APP_PROJECT_PARTITIONS
    )
    assert [f"ci-{row['partition']}" for row in include] == list(evidence.APP_PROJECT_PARTITIONS)
    union = workflow["jobs"]["e2e"]
    downloads = [
        step["with"] for step in union["steps"]
        if step.get("uses", "").startswith("actions/download-artifact@")
    ]
    assert downloads == [
        {"name": f"playwright-native-{invocation.removeprefix('ci-')}",
         "path": f"test-results/prod-native-evidence/{invocation}"}
        for invocation in evidence.APP_PROJECT_PARTITIONS
    ]
    reconcile = next(
        step for step in union["steps"]
        if step.get("name") == "Reconcile complete App project union"
    )
    assert reconcile["run"].split() == [
        "python3", "-B", "scripts/prod_playwright_evidence.py", "validate", "--required",
        *evidence.APP_PROJECT_PARTITIONS, "--app-project-union", ">", "app-project-union.json",
    ]


def test_web_ci_initializes_only_the_powershell_sdk_before_unchanged_metadata_tests() -> None:
    import yaml

    job = yaml.safe_load((REPO_ROOT / ".github/workflows/ci.yml").read_text(
        encoding="utf-8",
    ))["jobs"]["web"]
    steps = job["steps"]
    ready = next(
        step for step in steps if step.get("name") == "Verify PowerShell metadata fixture runtime"
    )
    coverage = next(
        step for step in steps
        if step.get("name") == "Vitest with coverage (AQ-002 reliability + threshold ratchet)"
    )
    assert steps.index(ready) < steps.index(coverage)
    assert ready == {
        "name": "Verify PowerShell metadata fixture runtime",
        "timeout-minutes": 1,
        "run": (
            "pwsh -NoProfile -NonInteractive -File "
            "tests/e2e/fixtures/metadata-marker-runtime.ps1"
        ),
    }
    source = (REPO_ROOT / "tests/e2e/fixtures/metadata-marker-runtime.ps1").read_text(
        encoding="utf-8",
    )
    for required in (
        "Parser]::ParseInput(", "AssignmentStatementAst",
        "[ScriptBlock]::Create('6 * 7')", "ConvertTo-Json",
    ):
        assert required in source
    for forbidden in (
        "-RepoRoot", "Read-SourceAst", "Read-ScalarAssignment", "Invoke-RestMethod",
        "Get-Content", "ReadAllText", "scripts/verify-", "Start-Sleep",
    ):
        assert forbidden not in source
    probe = (REPO_ROOT / "apps/web/lib/verification-metadata-markers.test.ts").read_text(
        encoding="utf-8",
    )
    assert '"-File", path.join(fixtures, "metadata-marker-probes.ps1"), "-RepoRoot", root' in probe
    assert 'timeout: 30000' in probe
    assert 'testTimeout: 15_000' in (REPO_ROOT / "apps/web/vitest.config.ts").read_text(
        encoding="utf-8",
    )
    assert coverage["run"] == "npm run test:coverage --workspace @caseops/web"
    assert "continue-on-error" not in coverage and "if" not in coverage


@pytest.mark.parametrize("stage", ["execute", "reconcile"])
@pytest.mark.parametrize("exit_code", [0, 7])
@pytest.mark.parametrize("partition,project", [
    ("app-chromium-1", "app-chromium"), ("app-chromium-2", "app-chromium"),
    ("app-chromium-3", "app-chromium"), ("app-mobile", "app-mobile"),
])
def test_app_ci_native_commands_preserve_failures_offline(
    tmp_path, stage, exit_code, partition, project,
):
    import yaml

    workflow = yaml.safe_load((REPO_ROOT / ".github/workflows/ci.yml").read_text(encoding="utf-8"))
    name = (
        "Playwright (app config)" if stage == "execute"
        else "Reconcile app native Playwright evidence"
    )
    step = next(step for step in workflow["jobs"]["e2e-projects"]["steps"]
                if step.get("name") == name)
    assert step["run"].startswith("uv run --project apps/api --python 3.13 python ")
    # A shell function cannot fall through to a real uv or external service.
    script = (
        'uv() { printf "%s\\n" "$@" > native-arguments; return "$OFFLINE_EXIT"; }\n'
        + step["run"].replace("${{ matrix.partition }}", partition)
        .replace("${{ matrix.project }}", project)
    )
    bash = "C:/Program Files/Git/bin/bash.exe" if os.name == "nt" else shutil.which("bash")
    assert bash and Path(bash).is_file()
    result = subprocess.run(
        [bash, "-e", "-c", script], cwd=tmp_path, capture_output=True, encoding="utf-8",
        env={**os.environ, "OFFLINE_EXIT": str(exit_code)},
    )
    assert result.returncode == exit_code
    arguments = (tmp_path / "native-arguments").read_text(encoding="utf-8").splitlines()
    assert arguments[:7] == [
        "run", "--project", "apps/api", "--python", "3.13", "python",
        "scripts/prod_playwright_evidence.py",
    ]
    assert arguments[7:] == (
        ["run", "--invocation", f"ci-{partition}", "--", "--config=playwright.app.config.ts",
         f"--project={project}", "--workers=1", "--retries=0", "--reporter=list",
         f"--output=test-results/{project}"]
        if stage == "execute" else ["validate", "--required", f"ci-{partition}"]
    )


@pytest.mark.parametrize("mode", ["missing-native", "missing-config", "ready", "failed-wrapper"])
def test_public_claims_shell_cannot_run_unreleased_tests_or_hide_native_failure(tmp_path, mode):
    import yaml

    parsed = yaml.safe_load((REPO_ROOT / ".github/workflows/prod-verify.yml").read_text(
        encoding="utf-8",
    ))
    step = next(
        step for step in parsed["jobs"]["prod-playwright-shards"]["steps"]
        if step.get("name") == "Run exact-release public SEO read-only acceptance"
    )
    native_mode = "legacy" if mode == "missing-native" else "native"
    script = step["run"].replace("${{ steps.native-evidence.outputs.mode }}", native_mode)
    if mode != "missing-config":
        (tmp_path / "playwright.public-seo.config.ts").write_text(
            "// Offline shell fixture only.\n"
        )
    (tmp_path / "caseops-prod-playwright").write_text(
        'printf "%s\\n" "$@" > wrapper-called\nexit "$OFFLINE_EXIT"\n'
    )
    bash = "C:/Program Files/Git/bin/bash.exe" if os.name == "nt" else shutil.which("bash")
    assert bash and Path(bash).is_file()
    result = subprocess.run(
        [bash, "-e", "-c", script], cwd=tmp_path, capture_output=True, encoding="utf-8",
        env={**os.environ, "RUNNER_TEMP": tmp_path.as_posix(),
             "OFFLINE_EXIT": "7" if mode == "failed-wrapper" else "0"},
    )
    called = tmp_path / "wrapper-called"
    assert (result.returncode == 0) is (mode == "ready")
    assert called.exists() is (mode in {"ready", "failed-wrapper"})
    if called.exists():
        assert called.read_text(encoding="utf-8").splitlines() == [
            "public-pages", "--config=playwright.public-seo.config.ts", "--workers=1",
            "--retries=0", "--reporter=list", "--output=test-results/public-pages",
        ]


def test_exact_release_verification_is_serialized_into_bounded_jobs() -> None:
    import yaml

    workflow = yaml.safe_load(
        (REPO_ROOT / ".github/workflows/prod-verify.yml").read_text(encoding="utf-8")
    )
    shard_job = workflow["jobs"]["prod-playwright-shards"]
    qa_job = workflow["jobs"]["prod-qa-shards"]
    for bounded_job in (
        shard_job, qa_job, workflow["jobs"]["prod-public-pages"],
        workflow["jobs"]["prod-test-legal-readonly"],
    ):
        assert bounded_job["timeout-minutes"] < 40
        assert bounded_job["strategy"]["fail-fast"] is False
        assert bounded_job["strategy"]["max-parallel"] == 1
    assert shard_job["strategy"]["matrix"]["suite"] == ["tester"]
    assert workflow["jobs"]["prod-public-pages"]["strategy"]["matrix"]["suite"] == ["public-pages"]
    assert workflow["jobs"]["prod-test-legal-readonly"]["strategy"]["matrix"]["suite"] == [
        "test-legal-readonly",
    ]
    assert qa_job["strategy"]["matrix"]["suite"] == [
        "tester-catalog",
        "legacy",
        "supporting",
        "patent-statute",
    ]

    by_name = {step.get("name"): step for step in shard_job["steps"]}
    boundary = by_name["Recheck exact serving identity at shard boundary"]
    assert "--expected-sha" in boundary["run"]
    assert "needs.resolve-release.outputs.release_sha" in boundary["run"]
    tester = by_name["Run canonical tester production regressions"]["run"]
    test_legal = by_name["Run test-legal read-only hearing acceptance"]
    legacy = by_name["Run legacy QA production regressions"]["run"]
    assert "--project=tester-prod-chromium" in tester
    assert "--project=prod-chromium" not in tester
    assert "matrix.suite == 'test-legal-readonly'" in test_legal["if"]
    assert "--project=test-legal-readonly-prod-chromium" in test_legal["run"]
    assert (
        "secrets.CASEOPS_TEST_LEGAL_PROD_PASSWORD"
        in test_legal["env"]["CASEOPS_RAM_PROD_PASSWORD"]
    )
    assert "--project=prod-chromium" in legacy
    assert "--project=tester-prod-chromium" not in legacy


def test_patent_and_statute_production_phases_are_release_owned_and_bounded() -> None:
    import yaml

    workflow = yaml.safe_load((REPO_ROOT / ".github/workflows/prod-verify.yml").read_text(
        encoding="utf-8",
    ))
    steps = workflow["jobs"]["prod-playwright-shards"]["steps"]
    by_name = {step.get("name"): step for step in steps}
    check = by_name["Check release-owned patent and statute acceptance"]
    assert "-f tests/e2e/support/patent-acceptance.ts" in check["run"]
    assert "test -f tests/e2e/ram-2026-09-07-statute-source-data.spec.ts" in check["run"]
    patent = by_name["Run exact-release patent and domain journeys"]
    statutes = by_name["Verify every release-owned statute source record"]
    for step in (patent, statutes):
        assert "always() && !cancelled()" in step["if"]
        assert "steps.patent-statute-prerequisites.outputs.ready == 'true'" in step["if"]
        assert "--retries=0" in step["run"]
        assert "CASEOPS_EXPECTED_RELEASE_SHA" in step["env"]
    assert "--project=patent-prod-chromium --workers=1" in patent["run"]
    assert "--project=statute-source-prod-chromium --workers=4" in statutes["run"]
    tester = by_name["Run canonical tester production regressions"]["run"]
    legacy = by_name["Run legacy QA production regressions"]["run"]
    assert "--project=tester-prod-chromium" in tester
    assert "--project=prod-chromium" in legacy
    assert steps.index(by_name["Run prod-Playwright suite (notice module)"]) < steps.index(check)
    assert steps.index(check) < steps.index(patent) < steps.index(statutes)


def test_reference_journeys_keep_the_existing_serialized_reporting_credentials() -> None:
    import yaml

    workflow = yaml.safe_load(
        (REPO_ROOT / ".github/workflows/prod-verify.yml").read_text(encoding="utf-8")
    )
    steps = workflow["jobs"]["prod-playwright-shards"]["steps"]
    step = next(item for item in steps if item.get("name") == (
        "Run release-owned test-legal portfolio and Calendar regressions"
    ))
    assert step["env"]["CASEOPS_RAM_PROD_SLUG"] == "test-legal"
    assert step["env"]["CASEOPS_RAM_PROD_EMAIL"] == "ram@testfirm.com"
    assert step["env"]["CASEOPS_RAM_PROD_PASSWORD"] == (
        "${{ secrets.CASEOPS_TEST_LEGAL_PROD_PASSWORD }}"
    )
    assert step["if"] == (
        "always() && !cancelled() && "
        "steps.prod-playwright-prerequisites.outputs.ready == 'true' && "
        "(matrix.suite == 'test-legal-write-oct13-a' || "
        "matrix.suite == 'test-legal-write-oct13-b' || "
        "matrix.suite == 'test-legal-core-a' || "
        "matrix.suite == 'test-legal-core-b')"
    )
    assert "--workers=1 --retries=0" in step["run"]
    assert not any("CASEOPS_IP_REFERENCE_PROD_" in key for key in step["env"])


def test_notice_acceptance_is_in_the_exact_release_tester_inventory() -> None:
    import yaml

    workflow = yaml.safe_load((REPO_ROOT / ".github/workflows/prod-verify.yml").read_text(
        encoding="utf-8",
    ))
    steps = workflow["jobs"]["prod-playwright-shards"]["steps"]
    tester = next(
        step for step in steps
        if step.get("name") == "Run canonical tester production regressions"
    )
    assert tester["env"]["CASEOPS_NOTICE_QA_SLUG"] == "test-legal"
    assert tester["env"]["CASEOPS_NOTICE_OWNER_EMAIL"] == "ram@testfirm.com"
    assert (
        "secrets.CASEOPS_TEST_LEGAL_PROD_PASSWORD"
        in tester["env"]["CASEOPS_NOTICE_OWNER_PASSWORD"]
    )
    assert tester["env"]["CASEOPS_NOTICE_CREATE_TEST_LEGAL_MEMBER"] == "true"
    assert (
        "needs.resolve-release.outputs.release_sha"
        in tester["env"]["CASEOPS_EXPECTED_RELEASE_SHA"]
    )
    assert "--project=tester-prod-chromium --workers=1 --retries=0" in tester["run"]
    for name in ("playwright.app.config.ts", "playwright.prod-ram.config.ts"):
        config = (REPO_ROOT / name).read_text(encoding="utf-8")
        assert r"/ram-2026-10-08-notices\.spec\.ts$/" in config
    spec = (REPO_ROOT / "tests/e2e/ram-2026-10-08-notices.spec.ts").read_text(encoding="utf-8")
    assert "noPaidProviderHeaders" in spec
    assert "for (const width of [1280, 393])" in spec
    assert "test.skip" not in spec


_INDEX_FIXTURE_KEYS = (
    "CASEOPS_NOTICE_QA_SLUG",
    "CASEOPS_NOTICE_OWNER_EMAIL",
    "CASEOPS_NOTICE_OWNER_PASSWORD",
)


def _index_fixture_step() -> dict:
    import yaml

    workflow = yaml.safe_load((REPO_ROOT / ".github/workflows/prod-verify.yml").read_text(
        encoding="utf-8",
    ))
    matches = [
        step for step in workflow["jobs"]["prod-test-legal-core-a"]["steps"]
        if step.get("name") == "Run retained indexing and Contract AI production regressions"
    ]
    assert len(matches) == 1
    assert matches[0]["if"] == (
        "matrix.suite == 'tester-index' || matrix.suite == 'test-legal-core-a'"
    )
    return matches[0]


def _assert_index_fixture_environment(step: dict) -> None:
    assert step["env"]["CASEOPS_NOTICE_QA_SLUG"] == "test-legal"
    assert step["env"]["CASEOPS_NOTICE_OWNER_EMAIL"] == "ram@testfirm.com"
    assert step["env"]["CASEOPS_NOTICE_OWNER_PASSWORD"] == (
        "${{ secrets.CASEOPS_TEST_LEGAL_PROD_PASSWORD }}"
    )
    assert "CASEOPS_NOTICE_CREATE_TEST_LEGAL_MEMBER" not in step["env"]


def test_every_selected_index_dated_consumer_has_its_required_fixture_keys() -> None:
    import re

    step = _index_fixture_step()
    _assert_index_fixture_environment(step)
    config = (REPO_ROOT / "playwright.prod-ram.config.ts").read_text(encoding="utf-8")
    declaration = re.search(r"const RETAINED_INDEX_PROD_SPECS = /(.+)/;", config)
    assert declaration is not None
    pattern = re.compile(declaration.group(1))
    consumers = {
        path.name: path.read_text(encoding="utf-8")
        for path in (REPO_ROOT / "tests/e2e").glob("*.spec.ts")
        if pattern.fullmatch(path.name)
    }
    assert set(consumers) == {
        "ram-2026-10-10-prod.spec.ts", "ram-2026-10-12-prod.spec.ts"
    }
    project = config.split('name: "tester-index-prod-chromium"', 1)[1].split("name:", 1)[0]
    assert "testMatch: RETAINED_INDEX_PROD_SPECS" in project
    for name, source in consumers.items():
        consumed = set(re.findall(r'required\("(CASEOPS_NOTICE_[A-Z_]+)"\)', source))
        assert consumed == set(_INDEX_FIXTURE_KEYS), name
        assert consumed <= step["env"].keys(), name
        assert "noPaidProviderHeaders" in source, name
    assert step["env"]["CASEOPS_EXPECTED_RELEASE_SHA"] == (
        "${{ needs.resolve-release.outputs.release_sha }}"
    )
    assert "--project=tester-index-prod-chromium --workers=1 --retries=0" in step["run"]


@pytest.mark.parametrize("key", _INDEX_FIXTURE_KEYS)
def test_index_fixture_contract_rejects_a_missing_step_local_key(key: str) -> None:
    step = _index_fixture_step()
    step["env"].pop(key)
    with pytest.raises((AssertionError, KeyError)):
        _assert_index_fixture_environment(step)


def _run_index_fixture_guard(overrides: dict[str, str | None]) -> subprocess.CompletedProcess[str]:
    bash = "C:/Program Files/Git/bin/bash.exe" if os.name == "nt" else shutil.which("bash")
    assert bash and Path(bash).is_file()
    guard, invocation = _index_fixture_step()["run"].strip().rsplit("\n", 1)
    assert invocation == (
        'bash "$RUNNER_TEMP/caseops-prod-playwright" tester-index '
        "--config=playwright.prod-ram.config.ts --project=tester-index-prod-chromium "
        "--workers=1 --retries=0 --reporter=list --output=test-results/tester-index"
    )
    environment = dict(os.environ)
    environment.update({key: "offline" for key in _INDEX_FIXTURE_KEYS})
    for key, value in overrides.items():
        if value is None:
            environment.pop(key, None)
        else:
            environment[key] = value
    # Only the actual presence guard and a shell builtin run, never Playwright or a CLI.
    return subprocess.run(
        [bash, "-c", guard + "\nprintf '%s\\n' fixture-guard-passed\n"],
        env=environment, capture_output=True, text=True, timeout=5, check=False,
    )


@pytest.mark.parametrize("key", _INDEX_FIXTURE_KEYS)
@pytest.mark.parametrize("value", [None, "", " \t"])
def test_index_fixture_guard_fails_before_runner_without_printing_values(
    key: str, value: str | None,
) -> None:
    result = _run_index_fixture_guard({key: value})
    assert result.returncode == 1
    assert result.stdout == ""
    assert result.stderr == f"::error::Missing required tester-index fixture key: {key}\n"


def test_index_fixture_guard_admits_all_present_keys_without_printing_values() -> None:
    result = _run_index_fixture_guard({})
    assert result.returncode == 0
    assert result.stdout == "fixture-guard-passed\n"
    assert result.stderr == ""


def test_existing_patent_qa_helper_does_not_rewrite_live_configuration() -> None:
    helper = (REPO_ROOT / "tests/e2e/support/patent-acceptance.ts").read_text(encoding="utf-8")
    assert 'required("CASEOPS_EXPECTED_RELEASE_SHA")' in helper
    assert "`${apiBaseUrl}/api/build`" in helper
    assert '/api/release-identity`' in helper
    assert 'expect(session.company.slug).toBe(slug)' in helper
    assert 'other ? "caseops-qa" : "caseops-ip-qa"' in helper
    assert 'if (!existingQa) return bootstrapIntelligentReviewTenant(api)' in helper
    assert 'if (!existingQa) return enableIntelligentReviewIpWorkspace(api, tenant)' in helper
    assert 'api.get(`${apiBaseUrl}/api/ip/workspace/configuration`' in helper
    for forbidden in (
        "spawnSync", "DATABASE_URL", "api.put(",
        "/api/bootstrap/company", "/api/ip/workspace/enable",
    ):
        assert forbidden not in helper
    assert "noPaidProviderHeaders" in helper
    assert "patentScreenshot" in helper
    assert 'new URL(apiBaseUrl).hostname' in helper


def test_parallel_statute_source_audit_authenticates_once_per_worker() -> None:
    spec = (REPO_ROOT / "tests/e2e/ram-2026-09-07-statute-source-data.spec.ts").read_text(
        encoding="utf-8",
    )
    assert 'scope: "worker"' in spec
    assert "async ({ sourceApi: api })" in spec
    assert "test.beforeAll" not in spec
    assert "await use(api)" in spec
    assert "await api?.dispose()" in spec
    assert "await setup.dispose()" in spec
    assert "noPaidProviderHeaders" in spec


BROWSER_WORKFLOW_JOBS = {
    "ci.yml": ("web", "e2e-projects", "web-windows"),
    "prod-verify.yml": (
        "prod-playwright-shards", "prod-public-pages", "prod-test-legal-readonly",
        "prod-qa-shards", "prod-test-legal-core-a", "prod-test-legal-core-b",
        "prod-test-legal-batches-a", "prod-test-legal-batches-b",
        "prod-test-legal-recent", "prod-nova-dec03-tester",
        "scheduled-statute-verification",
    ),
    "release-verify.yml": ("release-playwright",),
    "mobile-source.yml": ("source", "browser-handoff"),
}


def _browser_command(command: str, scripts: dict[str, str], seen: tuple[str, ...] = ()) -> bool:
    import re

    if re.search(
        r"\bplaywright\s+(?:install(?:-deps)?|test)\b|"
        r"\b(?:chromium|firefox|webkit)\.launch\s*\(|"
        r"scripts/(?:run-public-content-e2e\.mjs|run-functional-qa-e2e\.mjs|verify-docker\.ps1)|"
        r"scripts/prod_playwright_evidence\.py\s+run\b",
        command,
    ):
        return True
    for name, body in scripts.items():
        if name not in seen and re.search(
            r"\b(?:npm\s+run|pnpm(?:\s+run)?)\s+" + re.escape(name) + r"(?=\s|$)",
            command,
        ) and _browser_command(body, scripts, (*seen, name)):
            return True
    return False


def _browser_workflows() -> tuple[dict, dict]:
    import yaml

    directory = REPO_ROOT / ".github/workflows"
    workflows = {
        path.name: yaml.safe_load(path.read_text(encoding="utf-8"))
        for path in sorted((*directory.glob("*.yml"), *directory.glob("*.yaml")))
    }
    scripts = json.loads((REPO_ROOT / "package.json").read_text(encoding="utf-8"))["scripts"]
    return workflows, scripts


def _assert_browser_workflow_runners(workflows: dict, scripts: dict) -> None:
    expected = {(name, job) for name, jobs in BROWSER_WORKFLOW_JOBS.items() for job in jobs}
    actual = {
        (name, job_id): job
        for name, workflow in workflows.items()
        for job_id, job in workflow["jobs"].items()
        if any(_browser_command(step.get("run", ""), scripts) for step in job.get("steps", []))
    }
    assert set(actual) == expected, "Complete browser-job inventory changed; review every caller"
    for (name, job), value in actual.items():
        runner = (
            "windows-2025-vs2026" if (name, job) == ("ci.yml", "web-windows")
            else "ubuntu-24.04"
        )
        assert value.get("runs-on") == runner, (
            f"Locked Playwright browser job {name}/{job} requires literal {runner}: "
            f"{value.get('runs-on')}"
        )


def test_browser_workflow_jobs_pin_the_locked_playwright_supported_runner() -> None:
    workflows, scripts = _browser_workflows()
    _assert_browser_workflow_runners(workflows, scripts)


@pytest.mark.parametrize("workflow,job", [
    (name, job) for name, jobs in BROWSER_WORKFLOW_JOBS.items() for job in jobs
])
@pytest.mark.parametrize("runner", ["ubuntu-latest", "ubuntu-26.04", "${{ matrix.os }}"])
def test_browser_runner_contract_rejects_floating_unsupported_or_dynamic_labels(
    workflow: str, job: str, runner: str,
) -> None:
    workflows, scripts = _browser_workflows()
    for name, jobs in BROWSER_WORKFLOW_JOBS.items():
        for job_id in jobs:
            workflows[name]["jobs"][job_id]["runs-on"] = (
                "windows-2025-vs2026" if (name, job_id) == ("ci.yml", "web-windows")
                else "ubuntu-24.04"
            )
    workflows[workflow]["jobs"][job]["runs-on"] = runner
    required = (
        "windows-2025-vs2026" if (workflow, job) == ("ci.yml", "web-windows")
        else "ubuntu-24.04"
    )
    with pytest.raises(AssertionError, match=f"literal {required}"):
        _assert_browser_workflow_runners(workflows, scripts)


@pytest.mark.parametrize("runner", ["windows-latest", "windows-2022", "ubuntu-24.04",
                                    "${{ matrix.os }}"])
def test_windows_browser_runner_refuses_floating_foreign_or_dynamic_labels(runner: str) -> None:
    workflows, scripts = _browser_workflows()
    workflows["ci.yml"]["jobs"]["web-windows"]["runs-on"] = runner
    with pytest.raises(AssertionError, match="literal windows-2025-vs2026"):
        _assert_browser_workflow_runners(workflows, scripts)


@pytest.mark.parametrize("workflow,job", [
    (name, job) for name, jobs in BROWSER_WORKFLOW_JOBS.items() for job in jobs
    if (name, job) != ("ci.yml", "web-windows")
])
def test_windows_browser_runner_is_not_admitted_for_any_existing_linux_job(
    workflow: str, job: str,
) -> None:
    workflows, scripts = _browser_workflows()
    workflows[workflow]["jobs"][job]["runs-on"] = "windows-2025-vs2026"
    with pytest.raises(AssertionError, match="literal ubuntu-24.04"):
        _assert_browser_workflow_runners(workflows, scripts)


@pytest.mark.parametrize("command", [
    "npx playwright install chromium", "pnpm exec playwright test",
    "npm run test:e2e:app", "pnpm run test:e2e:public-content",
    "pwsh -File scripts/verify-docker.ps1",
])
def test_browser_runner_inventory_rejects_unreviewed_direct_or_script_callers(command: str) -> None:
    workflows, scripts = _browser_workflows()
    workflows["ci.yml"]["jobs"]["unreviewed-browser"] = {
        "runs-on": "ubuntu-24.04", "steps": [{"run": command}],
    }
    with pytest.raises(AssertionError, match="Complete browser-job inventory"):
        _assert_browser_workflow_runners(workflows, scripts)


@pytest.mark.parametrize("job", [
    "prod-public-pages", "prod-test-legal-readonly", "prod-qa-shards",
    "prod-test-legal-core-a", "prod-test-legal-core-b", "prod-test-legal-batches-a",
    "prod-test-legal-batches-b", "prod-test-legal-recent", "prod-nova-dec03-tester",
])
def test_browser_runner_inventory_keeps_both_yaml_anchor_consumers(job: str) -> None:
    workflows, scripts = _browser_workflows()
    del workflows["prod-verify.yml"]["jobs"][job]
    with pytest.raises(AssertionError, match="Complete browser-job inventory"):
        _assert_browser_workflow_runners(workflows, scripts)


@pytest.mark.parametrize("suffix", ["yml", "yaml"])
def test_browser_runner_inventory_discovers_a_new_workflow_file(tmp_path, monkeypatch, suffix):
    import yaml

    original_root = REPO_ROOT
    directory = tmp_path / ".github/workflows"
    directory.mkdir(parents=True)
    for name in BROWSER_WORKFLOW_JOBS:
        shutil.copyfile(REPO_ROOT / ".github/workflows" / name, directory / name)
    shutil.copyfile(REPO_ROOT / "package.json", tmp_path / "package.json")
    new_name = f"unreviewed-browser.{suffix}"
    (directory / new_name).write_text(yaml.safe_dump({"jobs": {
        "browser": {"runs-on": "ubuntu-24.04", "steps": [{"run": "pnpm exec playwright test"}]}
    }}), encoding="utf-8")
    with monkeypatch.context() as override:
        override.setattr(sys.modules[__name__], "REPO_ROOT", tmp_path)
        workflows, scripts = _browser_workflows()
        assert new_name in workflows
        with pytest.raises(AssertionError, match="Complete browser-job inventory"):
            _assert_browser_workflow_runners(workflows, scripts)
    assert REPO_ROOT is original_root


SPLIT_QA_JOBS = (
    ("prod-qa-shards", "prod-playwright-shards", "tester-catalog"),
    ("prod-test-legal-core-a", "prod-playwright-shards", "test-legal-core-a"),
    ("prod-test-legal-core-b", "prod-test-legal-core-a", "test-legal-core-b"),
    ("prod-test-legal-batches-a", "prod-test-legal-core-b", "test-legal-batches-a"),
    ("prod-test-legal-batches-b", "prod-test-legal-batches-a", "test-legal-batches-b"),
    ("prod-test-legal-recent", "prod-test-legal-batches-b", "test-legal-recent"),
    ("prod-nova-dec03-tester", "prod-test-legal-recent", "nova-dec03"),
)


def test_capacity_split_requires_v2_before_all_consumers_and_final_union():
    import yaml
    jobs = yaml.safe_load((REPO_ROOT / ".github/workflows/prod-verify.yml").read_text(
        encoding="utf-8",
    ))["jobs"]
    steps = jobs["prod-playwright-shards"]["steps"]
    guard = next(
        step for step in steps
        if step.get("name") == "Require release-owned bounded tester partition contract"
    )
    assert guard["if"] == (
        "matrix.suite == 'tester' || matrix.suite == 'tester-catalog' || "
        "matrix.suite == 'tester-index' || "
        "matrix.suite == 'test-legal-write-oct13-a' || "
        "matrix.suite == 'test-legal-write-oct13-b' || "
        "matrix.suite == 'test-legal-core-a' || "
        "matrix.suite == 'test-legal-core-b'"
    )
    assert guard["run"] == TESTER_VERSION_GUARD
    names = [step.get("name") for step in steps]
    for name in ("Run canonical tester production regressions",
                 "Run source-bound September 05 catalog regressions",
                 "Run retained indexing and Contract AI production regressions",
                 "Run release-owned test-legal portfolio and Calendar regressions"):
        assert names.index(guard["name"]) < names.index(name)
    final = next(step for step in jobs["record-release-evidence"]["steps"]
                 if step.get("name") == "Require complete source-bound tester partition union")
    assert final["run"].splitlines()[0] == "set -euo pipefail"
    assert final["run"].startswith("set -euo pipefail\n" + TESTER_VERSION_GUARD)
    assert (
        "--required tester tester-catalog tester-index "
        "test-legal-write-oct13-a test-legal-write-oct13-b"
    ) in final["run"]
    assert "--tester-partition-union" in final["run"]


def test_capacity_split_keeps_exact_oct13_commands_and_independent_batch_routes():
    step = _shard_step("Run release-owned test-legal portfolio and Calendar regressions")
    assert step["if"] == (
        "always() && !cancelled() && "
        "steps.prod-playwright-prerequisites.outputs.ready == 'true' && "
        "(matrix.suite == 'test-legal-write-oct13-a' || "
        "matrix.suite == 'test-legal-write-oct13-b' || "
        "matrix.suite == 'test-legal-core-a' || "
        "matrix.suite == 'test-legal-core-b')"
    )
    lines = [line.strip() for line in step["run"].splitlines()
             if line.strip().startswith('bash "$RUNNER_TEMP/caseops-prod-playwright" ')]
    assert lines == [
        (
            'bash "$RUNNER_TEMP/caseops-prod-playwright" '
            + 'test-legal-write-oct13-a --config=playwright.prod-ram.config.ts '
            + '--project=test-legal-write-prod-chromium --workers=1 --retries=0 '
            + '--reporter=list --output=test-results/test-legal-write-oct13-a '
            + '|| failed+=(test-legal-write-oct13-a) ;;'
        ),
        (
            'bash "$RUNNER_TEMP/caseops-prod-playwright" '
            + 'test-legal-write-oct13-b --config=playwright.prod-ram.config.ts '
            + '--project=test-legal-write-prod-chromium --workers=1 --retries=0 '
            + '--reporter=list --output=test-results/test-legal-write-oct13-b '
            + '|| failed+=(test-legal-write-oct13-b) ;;'
        ),
    ]
    assert '*) echo "::error::Unreviewed October13 partition."; exit 1 ;;' in step["run"]
    assert _shard_step(
        "Run release-owned Batch3 client and retained drafting acceptance"
    )["if"] == (
        "always() && !cancelled() && "
        "steps.prod-playwright-prerequisites.outputs.ready == 'true' && "
        "(matrix.suite == 'batch3' || matrix.suite == 'test-legal-core-b')"
    )
    assert _shard_step(BATCH4_STEP)["if"] == (
        "matrix.suite == 'batch4' || matrix.suite == 'test-legal-batches-a'"
    )


@pytest.mark.parametrize("part", [
    "test-legal-write-oct13-a", "test-legal-write-oct13-b",
    "test-legal-core-a", "test-legal-core-b",
    "test-legal-core", "test-legal-write-oct13-c",
])
def test_oct13_split_shell_dispatch_is_literal_and_has_no_unknown_fallback(tmp_path, part):
    root = _batch4_checkout(tmp_path, specs=True, governance=False)
    for file in ("ram-2026-10-13-hearings.spec.ts", "ram-2026-10-13-ip-portfolio.spec.ts"):
        (root / "tests/e2e" / file).touch()
    script = _shard_step("Run release-owned test-legal portfolio and Calendar regressions")["run"]
    script = script.replace("${{ matrix.suite }}", part)
    result, invoked, required, recorded = _run_offline_step(
        tmp_path, script, root, BATCH4_PRESENT_ENV,
    )
    assert required == [] and recorded == []
    # The retired unsplit value ran both halves in one job; it is refused now.
    if part in {"test-legal-core", "test-legal-write-oct13-c"}:
        assert result.returncode == 1 and invoked == []
        assert "::error::Unreviewed October13 partition." in result.stdout
    else:
        subpart = {
            "test-legal-core-a": "test-legal-write-oct13-a",
            "test-legal-core-b": "test-legal-write-oct13-b",
        }.get(part, part)
        assert result.returncode == 0
        assert invoked == [[
            subpart, "--config=playwright.prod-ram.config.ts",
            "--project=test-legal-write-prod-chromium",
            "--workers=1", "--retries=0", "--reporter=list", f"--output=test-results/{subpart}",
        ]]


@pytest.mark.parametrize("suite,expected", [
    ("test-legal-write-oct13-a", ["test-legal-write-oct13-a"]),
    ("test-legal-write-oct13-b", ["test-legal-write-oct13-b"]),
    ("batch3", ["batch3-clients-desktop", "batch3-clients-mobile", "batch3-drafts-readonly"]),
    ("test-legal-core-a", ["tester-index", "test-legal-write-oct13-a"]),
    (
        "test-legal-core-b",
        [
            "test-legal-write-oct13-b",
            "batch3-clients-desktop", "batch3-clients-mobile", "batch3-drafts-readonly",
        ],
    ),
])
def test_each_split_suite_owes_only_its_exact_native_receipts(tmp_path, suite, expected):
    root = _batch4_checkout(tmp_path, specs=True, governance=False)
    result, invoked, required, _ = _run_offline_step(
        tmp_path, _shard_step("Reconcile required native Playwright evidence")["run"], root,
        {"SUITE": suite},
    )
    assert result.returncode == 0 and invoked == []
    assert required == expected


@pytest.mark.parametrize("governance,extra", [
    ("disabled", []), ("enabled", ["batch4-governance-desktop", "batch4-governance-mobile"]),
])
def test_final_claim_requires_all_owned_batch_roles_and_governance_receipts(
    tmp_path, governance, extra,
):
    import yaml
    jobs = yaml.safe_load((REPO_ROOT / ".github/workflows/prod-verify.yml").read_text(
        encoding="utf-8",
    ))["jobs"]
    claim = jobs["record-release-evidence"]
    for job, _, _ in SPLIT_QA_JOBS:
        assert job in claim["needs"] and f"needs.{job}.result == 'success'" in claim["if"]
    owned = next(step for step in claim["steps"]
                 if step.get("name") == (
                     "Require complete release-owned Batch3 and Batch4 role evidence"
                 ))
    assert owned["env"]["BATCH4_GOVERNANCE"] == (
        "${{ needs.prod-test-legal-batches-a.outputs.governance }}"
    )
    assert jobs["prod-test-legal-batches-a"]["outputs"]["governance"] == (
        "${{ steps.batch4-tester.outputs.governance }}"
    )
    assert "outputs" not in jobs["prod-test-legal-batches-b"]
    root = _batch4_checkout(tmp_path, specs=True, governance=governance == "enabled")
    result, invoked, required, _ = _run_offline_step(tmp_path, owned["run"], root,
                                                  {"BATCH4_GOVERNANCE": governance})
    assert result.returncode == 0 and invoked == []
    assert required == ["batch3-clients-desktop", "batch3-clients-mobile", "batch3-drafts-readonly",
                        "batch4-desktop", "batch4-mobile", *extra]
    names = [step.get("name") for step in claim["steps"]]
    assert names.index(owned["name"]) < names.index("Record exact-release public-claims evidence")


@pytest.mark.parametrize("governance", [None, "", "unknown", "Enabled", "enabled\nenabled"])
def test_final_claim_has_no_empty_or_unknown_batch4_governance_waiver(tmp_path, governance):
    import yaml
    job = yaml.safe_load(
        (REPO_ROOT / ".github/workflows/prod-verify.yml").read_text(encoding="utf-8")
    )["jobs"]["record-release-evidence"]
    step = next(step for step in job["steps"]
                if step.get("name") == (
                    "Require complete release-owned Batch3 and Batch4 role evidence"
                ))
    root = _batch4_checkout(tmp_path, specs=True, governance=False)
    env = {} if governance is None else {"BATCH4_GOVERNANCE": governance}
    result, invoked, required, _ = _run_offline_step(tmp_path, step["run"], root, env)
    assert result.returncode == 1 and invoked == [] and required == []


LATE_SPLIT_LINKS = (
    ("prod-playwright-shards", "prod-test-legal-readonly"),
    ("prod-qa-shards", "prod-playwright-shards"),
    ("prod-test-legal-core-a", "prod-playwright-shards"),
    ("prod-test-legal-core-b", "prod-test-legal-core-a"),
    ("prod-test-legal-batches-a", "prod-test-legal-core-b"),
    ("prod-test-legal-batches-b", "prod-test-legal-batches-a"),
    ("prod-test-legal-recent", "prod-test-legal-batches-b"),
    ("prod-nova-dec03-tester", "prod-test-legal-recent"),
)
HISTORICAL_BATCH4_CLASSIFIER = (
    "Reject historical Batch4 markers before current-release certification"
)


def _split_condition(
    condition: str, predecessor: str, result: str, *, whole_cancelled: bool,
    resolve: str = "success", event: str = "workflow_dispatch",
) -> bool:
    replacements = {
        "always()": True, "!cancelled()": not whole_cancelled,
        "github.event_name": event, "needs.resolve-release.result": resolve,
        f"needs.{predecessor}.result": result,
    }
    for token, value in replacements.items():
        condition = condition.replace(token, repr(value))
    expression = ast.parse(condition.replace("&&", "and").replace("||", "or"), mode="eval")

    def evaluate(node):
        if isinstance(node, ast.Expression):
            return evaluate(node.body)
        if isinstance(node, ast.Constant) and type(node.value) in {str, bool}:
            return node.value
        if isinstance(node, ast.BoolOp) and isinstance(node.op, (ast.And, ast.Or)):
            values = [evaluate(value) for value in node.values]
            return all(values) if isinstance(node.op, ast.And) else any(values)
        if isinstance(node, ast.Compare) and len(node.ops) == 1 and isinstance(node.ops[0], ast.Eq):
            return evaluate(node.left) == evaluate(node.comparators[0])
        raise ValueError("Unreviewed production split condition")

    value = evaluate(expression)
    if type(value) is not bool:
        raise ValueError("Production split condition did not produce a Boolean")
    return value


@pytest.mark.parametrize("job,predecessor", LATE_SPLIT_LINKS)
@pytest.mark.parametrize("result", [
    "success", "failure", "cancelled", "skipped", "queued", "in_progress",
])
@pytest.mark.parametrize("whole_cancelled", [False, True])
def test_late_split_jobs_continue_after_individual_cancellation_but_not_workflow_cancellation(
    job, predecessor, result, whole_cancelled,
):
    import yaml

    workflow = yaml.safe_load((REPO_ROOT / ".github/workflows/prod-verify.yml").read_text(
        encoding="utf-8",
    ))
    selected = workflow["jobs"][job]
    assert selected["needs"] == ["resolve-release", predecessor]
    actual = _split_condition(selected["if"], predecessor, result,
                              whole_cancelled=whole_cancelled)
    assert actual is (not whole_cancelled and result in {"success", "failure", "cancelled"})


@pytest.mark.parametrize("job,predecessor", LATE_SPLIT_LINKS)
@pytest.mark.parametrize("resolve,event", [("failure", "workflow_dispatch"), ("success", "push")])
def test_late_split_continuation_keeps_resolver_and_manual_dispatch_fences(
    job, predecessor, resolve, event,
):
    import yaml

    workflow = yaml.safe_load((REPO_ROOT / ".github/workflows/prod-verify.yml").read_text(
        encoding="utf-8",
    ))
    actual = _split_condition(workflow["jobs"][job]["if"], predecessor, "cancelled",
                              whole_cancelled=False, resolve=resolve, event=event)
    assert actual is False


@pytest.mark.parametrize("part", ["test-legal-write-oct13-a", "test-legal-write-oct13-b"])
@pytest.mark.parametrize("specs", [False, True])
@pytest.mark.parametrize("live", ["", "disabled", "enabled"])
def test_october13_partition_no_longer_owes_batch4_receipts(tmp_path, part, specs, live):
    root = _batch4_checkout(tmp_path, specs=specs, governance=live == "enabled")
    result, invoked, required, recorded = _run_offline_step(
        tmp_path, _shard_step("Reconcile required native Playwright evidence")["run"], root,
        {"SUITE": part, "BATCH4_GOVERNANCE": live},
    )
    marker_exists = (root / "test-results/prod-native-evidence/batch4-predates.json").exists()
    assert result.returncode == 0, result.stderr
    assert invoked == [] and recorded == [] and required == [part]
    assert marker_exists is False


@pytest.mark.parametrize("ancestor,code,message", [
    (0, 0, "::notice::Serving source predates Batch4 acceptance; no Batch4 receipts are owed."),
    (1, 1, "::error::Newer serving release is missing Batch4 acceptance."),
])
def test_batch4_partition_owes_nothing_only_for_a_release_that_predates_batch4(
    tmp_path, ancestor, code, message,
):
    root = _batch4_checkout(tmp_path, specs=False, governance=False)
    result, invoked, required, recorded = _run_offline_step(
        tmp_path, _shard_step("Reconcile required native Playwright evidence")["run"], root,
        {"SUITE": "batch4", "CASEOPS_EXPECTED_RELEASE_SHA": "a" * 40}, ancestor=ancestor,
    )
    marker = root / "test-results/prod-native-evidence/batch4-predates.json"
    marker_bytes = marker.read_bytes() if marker.exists() else None
    assert result.returncode == code and result.stdout.strip() == message
    assert invoked == [] and required == [] and recorded == []
    assert marker_bytes == (
        b'{"release_sha": "' + b"a" * 40 +
        b'", "completed": false, "reason": "serving_release_predates_batch4_acceptance"}\n'
        if code == 0 else None
    )


@pytest.mark.parametrize("fault", [
    "head_mismatch", "head_unreadable", "tree_contains_spec", "tree_unreadable",
    "partial_workspace", "partial_control", "malformed_expected_sha", "lineage_unknown",
])
def test_batch4_historical_marker_requires_exact_sha_and_both_source_absence_observations(
    tmp_path, fault,
):
    faults = {"head_mismatch", "head_unreadable", "tree_contains_spec", "tree_unreadable",
              "partial_workspace", "partial_control", "malformed_expected_sha", "lineage_unknown"}
    if fault not in faults:
        raise ValueError("Unsupported historical Batch4 source fault")
    root = _batch4_checkout(tmp_path, specs=False, governance=False)
    if fault in {"partial_workspace", "partial_control"}:
        (root / "tests/e2e").mkdir(parents=True)
        spec = ("ram-2026-10-31-governance-ui.spec.ts" if fault == "partial_workspace"
                else "ram-2026-10-31-control-crawl.spec.ts")
        (root / "tests/e2e" / spec).touch()
    result, invoked, required, recorded = _run_offline_step(
        tmp_path, _shard_step("Reconcile required native Playwright evidence")["run"], root,
        {"SUITE": "batch4", "CASEOPS_EXPECTED_RELEASE_SHA": (
            "invalid" if fault == "malformed_expected_sha" else "a" * 40)},
        ancestor=2 if fault == "lineage_unknown" else 0,
        head_sha="b" * 40 if fault == "head_mismatch" else "a" * 40,
        tracked_specs="tests/e2e/ram-2026-10-31-control-crawl.spec.ts"
        if fault == "tree_contains_spec" else "",
        git_error={"head_unreadable": "head", "tree_unreadable": "tree"}.get(fault, ""),
    )
    marker_exists = (root / "test-results/prod-native-evidence/batch4-predates.json").exists()
    assert result.returncode == 1 and invoked == [] and required == [] and recorded == []
    assert marker_exists is False
    if fault == "partial_workspace":
        message = "Batch4 historical marker requires both acceptance source files absent."
    elif fault in {"partial_control", "lineage_unknown"}:
        message = "Newer serving release is missing Batch4 acceptance."
    elif fault in {"tree_contains_spec", "tree_unreadable"}:
        message = "Batch4 acceptance source absence is not proven by the serving tree."
    else:
        message = "Batch4 historical marker requires the exact serving SHA."
    assert message in result.stdout


def _historical_classifier_step():
    import yaml

    job = yaml.safe_load(
        (REPO_ROOT / ".github/workflows/prod-verify.yml").read_text(encoding="utf-8")
    )["jobs"]["record-release-evidence"]
    return job, next(step for step in job["steps"]
                     if step.get("name") == HISTORICAL_BATCH4_CLASSIFIER)


@pytest.mark.parametrize("case", [
    "current", "historical", "newer_missing", "marker_on_current", "missing_marker",
    "wrong_sha", "wrong_payload", "extra_payload", "tree_contains_spec", "tree_unreadable",
    "head_mismatch", "head_unreadable", "malformed_expected_sha", "partial_workspace",
])
def test_historical_marker_cannot_publish_current_release_claims(tmp_path, case):
    supported = {"current", "historical", "newer_missing", "marker_on_current", "missing_marker",
                 "wrong_sha", "wrong_payload", "extra_payload", "tree_contains_spec",
                 "tree_unreadable", "head_mismatch", "head_unreadable",
                 "malformed_expected_sha", "partial_workspace"}
    if case not in supported:
        raise ValueError("Unsupported historical certification fixture")
    modern = case in {"current", "marker_on_current"}
    root = _batch4_checkout(tmp_path, specs=modern, governance=False)
    if case == "partial_workspace":
        (root / "tests/e2e").mkdir(parents=True)
        (root / "tests/e2e/ram-2026-10-31-governance-ui.spec.ts").touch()
    marker = root / "test-results/prod-native-evidence/batch4-predates.json"
    if case not in {"current", "missing_marker"}:
        marker.parent.mkdir(parents=True)
        payload = {"release_sha": "b" * 40 if case == "wrong_sha" else "a" * 40,
                   "completed": case == "wrong_payload",
                   "reason": "serving_release_predates_batch4_acceptance"}
        if case == "extra_payload":
            payload["extra"] = True
        marker.write_bytes((json.dumps(payload) + "\n").encode("ascii"))
    original_marker = marker.read_bytes() if marker.exists() else None
    _, step = _historical_classifier_step()
    writer = tmp_path / "writer-reached"
    # The sentinel is an owned offline publication stand-in; no live writer may run.
    script = ('set -euo pipefail\n(\n' + step["run"]
              + '\n)\nprintf reached > "$CASEOPS_TEST_WRITER"\n')
    result, invoked, required, recorded = _run_offline_step(
        tmp_path, script, root,
        {"CASEOPS_EXPECTED_RELEASE_SHA": (
            "invalid" if case == "malformed_expected_sha" else "a" * 40),
         "CASEOPS_TEST_WRITER": writer.as_posix()},
        ancestor=1 if case == "newer_missing" else 0,
        head_sha="b" * 40 if case == "head_mismatch" else "a" * 40,
        tracked_specs="tests/e2e/ram-2026-10-31-control-crawl.spec.ts"
        if case == "tree_contains_spec" else "",
        git_error={"tree_unreadable": "tree", "head_unreadable": "head"}.get(case, ""),
    )
    writer_reached = writer.exists()
    retained_marker = marker.read_bytes() if marker.exists() else None
    assert result.returncode == (0 if case == "current" else 1)
    assert writer_reached is (case == "current")
    assert invoked == [] and required == [] and recorded == []
    assert retained_marker == original_marker
    if case == "current":
        writer_bytes = writer.read_bytes()
        assert writer_bytes == b"reached"
        return
    if case == "historical":
        message = "diagnostic only. Current-release certification is incomplete."
    elif case in {"newer_missing", "marker_on_current", "partial_workspace"}:
        message = "Batch4 historical marker does not match a pre-feature serving source."
    elif case == "missing_marker":
        message = "Missing Batch4 source has no verified historical marker"
    elif case in {"tree_contains_spec", "tree_unreadable"}:
        message = "Batch4 acceptance source absence is not proven by the serving tree."
    elif case in {"head_mismatch", "head_unreadable", "malformed_expected_sha"}:
        message = "Batch4 certification requires the exact serving SHA."
    else:
        message = "Batch4 historical marker payload does not match the exact serving release."
    assert message in result.stdout + result.stderr


def test_historical_classifier_never_replaces_current_union_roles_or_successful_qa_jobs():
    job, classifier = _historical_classifier_step()
    names = [step.get("name") for step in job["steps"]]
    assert (
        names.index(classifier["name"])
        < names.index("Require complete source-bound tester partition union")
        < names.index("Record exact-release public-claims evidence")
    )
    union = next(
        step
        for step in job["steps"]
        if step.get("name") == "Require complete source-bound tester partition union"
    )
    assert TESTER_VERSION_GUARD in union["run"] and "--tester-partition-union" in union["run"]
    assert (
        "--required tester tester-catalog tester-index "
        "test-legal-write-oct13-a test-legal-write-oct13-b"
    ) in union["run"]
    for name, _, _ in SPLIT_QA_JOBS:
        assert f"needs.{name}.result == 'success'" in job["if"]
    writer = next(
        step
        for step in job["steps"]
        if step.get("name") == "Record exact-release public-claims evidence"
    )
    assert "if" not in writer


def _assert_app_project_workflow(workflow):
    jobs = workflow["jobs"]
    browser, aggregate = jobs["e2e-projects"], jobs["e2e"]
    assert browser["strategy"] == {
        "fail-fast": False,
        "max-parallel": 4,
        "matrix": {"include": [
            {"partition": "app-chromium-1", "project": "app-chromium"},
            {"partition": "app-chromium-2", "project": "app-chromium"},
            {"partition": "app-chromium-3", "project": "app-chromium"},
            {"partition": "app-mobile", "project": "app-mobile"},
        ]},
    }
    assert browser["timeout-minutes"] == 60
    assert browser["runs-on"] == "ubuntu-24.04"
    assert browser["needs"] == ["changes", "api-ruff", "web", "web-docker-builder"]
    assert browser["if"] == "github.event_name != 'push' && needs.changes.outputs.run_e2e == 'true'"
    assert "continue-on-error" not in browser
    steps = {step.get("name"): step for step in browser["steps"]}
    execute = steps["Playwright (app config)"]
    assert "continue-on-error" not in execute and "if" not in execute
    assert "--project=${{ matrix.project }} --workers=1 --retries=0" in execute["run"]
    assert "--grep" not in execute["run"] and "--shard" not in execute["run"]
    assert "--repeat" not in execute["run"]
    assert execute["env"]["CASEOPS_RELEASE_SHA"] == "${{ github.sha }}"
    assert execute["env"]["CASEOPS_EXPECTED_RELEASE_SHA"] == "${{ github.sha }}"
    # Same source-owned global setup/separate SQLite stack, credential-free
    # synthetic tenant and no-paid runtime recipe on each fresh hosted runner.
    assert any(step.get("uses") == "./.github/actions/node-trust" for step in browser["steps"])
    assert any(
        step.get("name") == "Verify local IP fixture protocol and database parity"
        for step in browser["steps"]
    )
    assert not browser.get("services")
    for step in browser["steps"]:
        assert "continue-on-error" not in step
        for key in step.get("env", {}):
            assert "secrets." not in str(step["env"][key])
    raw, native = steps["Upload Playwright report"], steps["Upload App native evidence"]
    ordered_names = [step.get("name") for step in browser["steps"]]
    assert ordered_names.index("Reconcile app native Playwright evidence") < ordered_names.index(
        "Upload App native evidence"
    ) < ordered_names.index("Upload Playwright report")
    assert native.get("timeout-minutes") == 2
    assert raw.get("timeout-minutes") == 3
    assert raw["if"] == native["if"] == "always()"
    assert raw["with"]["name"] == "playwright-report-${{ matrix.partition }}"
    assert raw["with"]["path"].splitlines() == [
        "playwright-report/", "test-results/",
        "test-results/prod-native-evidence/ci-${{ matrix.partition }}/",
    ]
    assert native["with"] == {
        "name": "playwright-native-${{ matrix.partition }}",
        "path": "test-results/prod-native-evidence/ci-${{ matrix.partition }}/",
        "retention-days": 7,
        "if-no-files-found": "error",
    }
    assert aggregate["name"] == "Playwright app suite"
    assert aggregate["needs"] == [
        "changes", "api", "web-gate", "postgres-validation", "e2e-projects",
    ]
    assert aggregate["if"] == "github.event_name != 'push' && always() && !cancelled()"
    assert aggregate["timeout-minutes"] == 5
    assert "continue-on-error" not in aggregate
    required = aggregate["steps"][0]
    assert required["env"] == {
        "CHANGES_RESULT": "${{ needs.changes.result }}",
        "RUN_E2E": "${{ needs.changes.outputs.run_e2e }}",
        "API_RESULT": "${{ needs.api.result }}",
        "WEB_GATE_RESULT": "${{ needs['web-gate'].result }}",
        "POSTGRES_RESULT": "${{ needs['postgres-validation'].result }}",
        "APP_PROJECT_RESULT": "${{ needs['e2e-projects'].result }}",
    }
    assert 'test "$APP_PROJECT_RESULT" = success' in required["run"]
    assert 'test "$CHANGES_RESULT" = success || exit 1' in required["run"]
    downloads = [
        step for step in aggregate["steps"] if step.get("uses") == "actions/download-artifact@v4"
    ]
    assert [step["with"] for step in downloads] == [
        {
            "name": f"playwright-native-{partition}",
            "path": f"test-results/prod-native-evidence/ci-{partition}",
        }
        for partition in ("app-chromium-1", "app-chromium-2", "app-chromium-3", "app-mobile")
    ]
    union = next(
        step
        for step in aggregate["steps"]
        if step.get("name") == "Reconcile complete App project union"
    )
    assert union["env"] == {"CASEOPS_EXPECTED_RELEASE_SHA": "${{ github.sha }}"}
    assert union["run"].strip() == (
        "python3 -B scripts/prod_playwright_evidence.py validate --required "
        "ci-app-chromium-1 ci-app-chromium-2 ci-app-chromium-3 ci-app-mobile "
        "--app-project-union > app-project-union.json"
    )
    assert union["if"] == "needs.changes.outputs.run_e2e == 'true'"
    assert "continue-on-error" not in union
    receipt = aggregate["steps"][-1]
    assert receipt["if"] == "always() && needs.changes.outputs.run_e2e == 'true'"
    assert receipt["with"] == {
        "name": "playwright-app-union",
        "path": "app-project-union.json",
        "retention-days": 7,
        "if-no-files-found": "error",
    }
    assert jobs["deploy-staging"]["needs"] == ["api", "web", "e2e"]


def test_app_project_matrix_keeps_isolated_original_budgets_and_complete_native_aggregate():
    import yaml

    workflow = yaml.safe_load((REPO_ROOT / ".github/workflows/ci.yml").read_text(encoding="utf-8"))
    _assert_app_project_workflow(workflow)
    config = (REPO_ROOT / "playwright.app.config.ts").read_text(encoding="utf-8")
    for policy in (
        "fullyParallel: false",
        "workers: 1",
        "timeout: 120_000",
        "expect: { timeout: 15_000 }",
        "globalSetup:",
        "reuseExistingServer: false",
        "extraHTTPHeaders: localTransportHeaders(webBaseUrl)",
    ):
        assert policy in config


@pytest.mark.parametrize(
    "damage",
    [
        "omit_project",
        "duplicate_project",
        "unknown_project",
        "wrong_range_project",
        "more_parallel",
        "fail_fast",
        "workers",
        "retry",
        "skip_browser",
        "continue",
        "shared_artifact",
        "shared_download",
        "missing_download",
        "missing_union_role",
        "skip_union",
        "wrong_source",
        "missing_native",
        "missing_needs",
        "late_native_upload",
        "missing_native_upload_bound",
        "missing_report_upload_bound",
        "raw_path_omission",
        "ignored_upload_failure",
    ],
)
def test_app_project_workflow_contract_rejects_partial_or_mixed_native_evidence(damage):
    import yaml

    workflow = yaml.safe_load((REPO_ROOT / ".github/workflows/ci.yml").read_text(encoding="utf-8"))
    browser, aggregate = workflow["jobs"]["e2e-projects"], workflow["jobs"]["e2e"]
    steps = {step.get("name"): step for step in browser["steps"]}
    include = browser["strategy"]["matrix"]["include"]
    if damage == "omit_project":
        del include[1]
    elif damage == "duplicate_project":
        include[1] = dict(include[0])
    elif damage == "unknown_project":
        include[3] = {"partition": "app-tablet", "project": "app-tablet"}
    elif damage == "wrong_range_project":
        include[2]["project"] = "app-mobile"
    elif damage == "more_parallel":
        browser["strategy"]["max-parallel"] = len(include) + 1
    elif damage == "fail_fast":
        browser["strategy"]["fail-fast"] = True
    elif damage in {"workers", "retry"}:
        old, new = (
            ("--workers=1", "--workers=2")
            if damage == "workers"
            else ("--retries=0", "--retries=1")
        )
        steps["Playwright (app config)"]["run"] = steps["Playwright (app config)"]["run"].replace(
            old, new
        )
    elif damage == "skip_browser":
        browser["if"] = "false"
    elif damage == "continue":
        browser["continue-on-error"] = True
    elif damage == "shared_artifact":
        steps["Upload Playwright report"]["with"]["name"] = "playwright-report"
    elif damage == "missing_native":
        steps["Upload App native evidence"]["with"]["if-no-files-found"] = "warn"
    elif damage == "late_native_upload":
        native = steps["Upload App native evidence"]
        browser["steps"].remove(native)
        browser["steps"].append(native)
    elif damage == "missing_native_upload_bound":
        del steps["Upload App native evidence"]["timeout-minutes"]
    elif damage == "missing_report_upload_bound":
        del steps["Upload Playwright report"]["timeout-minutes"]
    elif damage == "raw_path_omission":
        steps["Upload Playwright report"]["with"]["path"] = "playwright-report/\n"
    elif damage == "ignored_upload_failure":
        steps["Upload Playwright report"]["continue-on-error"] = True
    elif damage in {"shared_download", "missing_download"}:
        downloads = [
            s for s in aggregate["steps"] if s.get("uses") == "actions/download-artifact@v4"
        ]
        if damage == "shared_download":
            downloads[1]["with"]["path"] = downloads[0]["with"]["path"]
        else:
            aggregate["steps"].remove(downloads[1])
    elif damage == "missing_needs":
        aggregate["needs"].remove("e2e-projects")
    else:
        union = next(
            s for s in aggregate["steps"] if s.get("name") == "Reconcile complete App project union"
        )
        if damage == "skip_union":
            union["if"] = "false"
        elif damage == "wrong_source":
            union["env"]["CASEOPS_EXPECTED_RELEASE_SHA"] = "0" * 40
        else:
            union["run"] = union["run"].replace(" ci-app-chromium-2", "")
    with pytest.raises(AssertionError):
        _assert_app_project_workflow(workflow)


@pytest.mark.parametrize("run_e2e", ["true", "false", ""])
@pytest.mark.parametrize("result", ["success", "failure", "cancelled", "skipped", ""])
def test_app_aggregate_native_guard_rejects_every_non_successful_matrix(tmp_path, run_e2e, result):
    import yaml

    workflow = yaml.safe_load((REPO_ROOT / ".github/workflows/ci.yml").read_text(encoding="utf-8"))
    command = workflow["jobs"]["e2e"]["steps"][0]["run"]
    bash = "C:/Program Files/Git/bin/bash.exe" if os.name == "nt" else shutil.which("bash")
    assert bash and Path(bash).is_file()
    child = subprocess.run(
        [bash, "-e", "-c", command],
        cwd=tmp_path,
        capture_output=True,
        env={
            **os.environ,
            "CHANGES_RESULT": "success",
            "RUN_E2E": run_e2e,
            "API_RESULT": "success",
            "WEB_GATE_RESULT": "success",
            "POSTGRES_RESULT": "success",
            "APP_PROJECT_RESULT": result,
        },
        timeout=10,
    )
    expected_pass = (
        (run_e2e == "true" and result == "success")
        or (run_e2e == "false" and result == "skipped")
    )
    assert (child.returncode == 0) is expected_pass


RESEARCH_ANSWER_INTRODUCED = "dc78a26088f403100382a98da929dd5c0417afaf"


def test_research_answer_acceptance_runs_as_the_test_legal_tester_after_notice() -> None:
    import yaml

    workflow = yaml.safe_load((REPO_ROOT / ".github/workflows/prod-verify.yml").read_text(
        encoding="utf-8",
    ))
    names = [step.get("name") for step in workflow["jobs"]["prod-playwright-shards"]["steps"]]
    check = names.index("Check release-owned research answer acceptance")
    assert names.index("Run prod-Playwright suite (notice module)") < check
    assert names[check + 1] == "Run research answer acceptance (Section 138 benchmark)"
    step = _shard_step("Run research answer acceptance (Section 138 benchmark)")
    assert "matrix.suite == 'test-legal-recent'" in step["if"]
    assert "steps.research-answer-prerequisites.outputs.configured == 'true'" in step["if"]
    assert step["env"]["CASEOPS_RAM_PROD_SLUG"] == "test-legal"
    assert step["env"]["CASEOPS_RAM_PROD_EMAIL"] == "ram@testfirm.com"
    assert step["env"]["CASEOPS_RAM_PROD_PASSWORD"] == (
        "${{ secrets.CASEOPS_TEST_LEGAL_PROD_PASSWORD }}"
    )
    assert step["env"]["CASEOPS_EXPECTED_RELEASE_SHA"] == (
        "${{ needs.resolve-release.outputs.release_sha }}"
    )
    assert 'test -n "${CASEOPS_RAM_PROD_PASSWORD:-}"' in step["run"]
    assert (
        'bash "$RUNNER_TEMP/caseops-prod-playwright" research-answer '
        "--config=playwright.research-answer-prod.config.ts --reporter=list "
        "--output=test-results/research-answer"
    ) in step["run"]
    config = (REPO_ROOT / "playwright.research-answer-prod.config.ts").read_text(encoding="utf-8")
    assert r"/research-answer-2026-11-24\.spec\.ts$/" in config
    # BUG-001 (2026-11-26) layout geometry runs on the same deployed answer page.
    assert r"/research-answer-layout-2026-11-26\.spec\.ts$/" in config
    # BUG-002/003/004 (2026-11-26) focus, timing and guidance as the tester.
    assert r"/research-answer-2026-11-26\.spec\.ts$/" in config
    assert "extraHTTPHeaders: noPaidProviderHeaders" in config


def test_research_answer_anchor_is_the_commit_that_introduced_the_journey() -> None:
    if _git("rev-parse", "--is-shallow-repository").stdout.strip() != "false":
        pytest.skip("Shallow or absent Git history; the anchor needs the full repository history.")
    for name in (
        "playwright.research-answer-prod.config.ts",
        "tests/e2e/research-answer-2026-11-24.spec.ts",
    ):
        assert _git("cat-file", "-e", f"{RESEARCH_ANSWER_INTRODUCED}:{name}").returncode == 0
        assert _git("cat-file", "-e", f"{RESEARCH_ANSWER_INTRODUCED}^:{name}").returncode != 0
    assert _git("merge-base", "--is-ancestor", RESEARCH_ANSWER_INTRODUCED, "HEAD").returncode == 0


@pytest.mark.parametrize("files,descendant,code,configured,message", [
    (True, 0, 0, "configured=true", ""),
    (False, 1, 0, "configured=false", "::notice::Serving release predates"),
    (False, 0, 1, None, "::error::Newer serving release is missing the research answer"),
])
def test_research_answer_check_owes_the_journey_to_every_release_that_carries_it(
    tmp_path, files, descendant, code, configured, message,
):
    root = tmp_path / "checkout"
    (root / "tests/e2e").mkdir(parents=True)
    if files:
        (root / "playwright.research-answer-prod.config.ts").touch()
        (root / "tests/e2e/research-answer-2026-11-24.spec.ts").touch()
    outputs = tmp_path / "github-output"
    shim = (
        'git() { [[ "$*" == "merge-base --is-ancestor ' + RESEARCH_ANSWER_INTRODUCED
        + ' HEAD" ]] || return 97; return ' + str(descendant) + "; }\n"
    )
    script = _shard_step("Check release-owned research answer acceptance")["run"]
    result = subprocess.run(
        [_git_bash(), "-c", shim + script], cwd=root,
        env={**os.environ, "GITHUB_OUTPUT": outputs.as_posix()},
        capture_output=True, text=True, timeout=60, check=False,
    )
    assert result.returncode == code, result.stdout + result.stderr
    recorded = outputs.read_text(encoding="utf-8").split() if outputs.exists() else []
    assert recorded == ([configured] if configured else [])
    assert message in result.stdout


@pytest.mark.parametrize("suite,configured,expected,code", [
    ("supporting", "true", ["notice"], 0),
    ("supporting", "false", ["notice"], 0),
    (
        "test-legal-recent", "true",
        ["uday-nov29-desktop", "uday-nov29-mobile",
         "ram-dec02-desktop", "ram-dec02-mobile", "research-answer"],
        0,
    ),
    (
        "test-legal-recent", "false",
        ["uday-nov29-desktop", "uday-nov29-mobile",
         "ram-dec02-desktop", "ram-dec02-mobile"],
        0,
    ),
    ("test-legal-recent", "", [], 1),
])
def test_supporting_suite_owes_the_research_receipt_exactly_when_it_ran(
    tmp_path, suite, configured, expected, code,
):
    root = _batch4_checkout(tmp_path, specs=True, governance=False)
    result, invoked, required, _ = _run_offline_step(
        tmp_path, _shard_step("Reconcile required native Playwright evidence")["run"], root,
        {"SUITE": suite, "HISTORICAL_A0": "false", "RENEWAL_CONFIGURED": "",
         "COST_CONFIGURED": "", "RESEARCH_ANSWER_CONFIGURED": configured,
         "UDAY_NOV29_STATE": "current", "RAM_DEC02_STATE": "current"},
    )
    assert result.returncode == code and invoked == []
    assert required == expected


UDAY_NOV29_BASE = "22b55648838a9b0001d1ecc921429fa9061dac43"
UDAY_NOV29_SPECS = tuple(
    f"tests/e2e/uday-2026-11-29-{name}.spec.ts" for name in ("guide", "bugs", "api-only-fields")
)
UDAY_NOV29_RUN_STEP = "Run release-owned Uday November 29 tester acceptance"
UDAY_NOV29_CERTIFY_STEP = (
    "Require current release-owned Uday November 29 evidence before certification"
)


def test_uday_nov29_workflow_is_serial_test_legal_authenticated_and_required_for_certification():
    import yaml

    jobs = yaml.safe_load((REPO_ROOT / ".github/workflows/prod-verify.yml").read_text(
        encoding="utf-8",
    ))["jobs"]
    job = jobs["prod-test-legal-recent"]
    assert job["needs"] == ["resolve-release", "prod-test-legal-batches-b"]
    assert job["strategy"]["matrix"]["suite"] == ["test-legal-recent"]
    assert job["steps"] == jobs["prod-playwright-shards"]["steps"]
    guard = _shard_step("Require release-owned Uday November 29 configuration")
    assert guard["id"] == "uday-nov29-prerequisites"
    assert guard["if"] == "matrix.suite == 'uday-nov29' || matrix.suite == 'test-legal-recent'"
    step = _shard_step(UDAY_NOV29_RUN_STEP)
    assert step["if"] == (
        "(matrix.suite == 'uday-nov29' || matrix.suite == 'test-legal-recent') && "
        "steps.uday-nov29-prerequisites.outputs.state == 'current'"
    )
    assert step["env"]["CASEOPS_RAM_PROD_SLUG"] == "test-legal"
    assert step["env"]["CASEOPS_RAM_PROD_EMAIL"] == "ram@testfirm.com"
    assert step["env"]["CASEOPS_RAM_PROD_PASSWORD"] == (
        "${{ secrets.CASEOPS_TEST_LEGAL_PROD_PASSWORD }}"
    )
    assert step["env"]["CASEOPS_EXPECTED_RELEASE_SHA"] == (
        "${{ needs.resolve-release.outputs.release_sha }}"
    )
    assert "CASEOPS_QA_PASSWORD" not in step["env"]
    reconcile = _shard_step("Reconcile required native Playwright evidence")
    assert reconcile["env"]["UDAY_NOV29_STATE"] == (
        "${{ steps.uday-nov29-prerequisites.outputs.state }}"
    )
    claim = jobs["record-release-evidence"]
    names = [row.get("name") for row in claim["steps"]]
    retain = next(row for row in claim["steps"]
                  if row.get("name") == "Retain test-legal recent partition evidence")
    assert retain["with"]["name"] == "prod-playwright-report-test-legal-recent"
    assert (names.index(retain["name"]) < names.index(UDAY_NOV29_CERTIFY_STEP)
            < names.index("Record exact-release public-claims evidence"))


def test_uday_nov29_run_step_invokes_exactly_both_reviewed_roles(tmp_path):
    root = _batch4_checkout(tmp_path, specs=True, governance=False)
    result, invoked, required, recorded = _run_offline_step(
        tmp_path, _shard_step(UDAY_NOV29_RUN_STEP)["run"], root, BATCH4_PRESENT_ENV,
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert required == [] and recorded == []
    assert invoked == [[
        f"uday-nov29-{width}", "--config=playwright.prod-ram.config.ts",
        f"--project=uday-nov29-prod-{project}", "--workers=1", "--retries=0",
        "--reporter=list", f"--output=test-results/uday-nov29-{width}",
    ] for width, project in (("desktop", "chromium"), ("mobile", "mobile"))]


@pytest.mark.parametrize("key", [
    "CASEOPS_RAM_PROD_SLUG", "CASEOPS_RAM_PROD_EMAIL", "CASEOPS_RAM_PROD_PASSWORD",
    "CASEOPS_EXPECTED_RELEASE_SHA",
])
@pytest.mark.parametrize("value", [None, "", "  "])
def test_uday_nov29_run_step_refuses_missing_tester_setup(tmp_path, key, value):
    root = _batch4_checkout(tmp_path, specs=True, governance=False)
    env = {name: item for name, item in BATCH4_PRESENT_ENV.items() if name != key}
    if value is not None:
        env[key] = value
    result, invoked, _, _ = _run_offline_step(
        tmp_path, _shard_step(UDAY_NOV29_RUN_STEP)["run"], root, env,
    )
    assert result.returncode == 1 and invoked == []
    assert f"Missing Uday November 29 fixture key: {key}" in result.stderr


@pytest.mark.parametrize("state,code,expected", [
    ("current", 0, ["uday-nov29-desktop", "uday-nov29-mobile"]),
    ("historical", 0, []), ("historical-without-marker", 1, []), ("", 1, []), ("unknown", 1, []),
])
def test_uday_nov29_suite_owes_both_native_receipts_unless_the_release_predates_it(
    tmp_path, state, code, expected,
):
    root = _batch4_checkout(tmp_path, specs=True, governance=False)
    if state == "historical":
        marker = root / "test-results/prod-native-evidence/uday-nov29-predates.json"
        marker.parent.mkdir(parents=True)
        marker.write_text("{}\n", encoding="utf-8")
    result, invoked, required, _ = _run_offline_step(
        tmp_path, _shard_step("Reconcile required native Playwright evidence")["run"], root,
        {"SUITE": "uday-nov29", "UDAY_NOV29_STATE": state.split("-")[0]},
    )
    assert result.returncode == code, result.stdout + result.stderr
    assert invoked == [] and required == expected


@pytest.mark.parametrize("marker,code", [(False, 0), (True, 1)])
def test_uday_nov29_certification_rejects_historical_markers_and_requires_both_roles(
    tmp_path, marker, code,
):
    import yaml

    claim = yaml.safe_load((REPO_ROOT / ".github/workflows/prod-verify.yml").read_text(
        encoding="utf-8",
    ))["jobs"]["record-release-evidence"]
    assert "prod-test-legal-recent" in claim["needs"]
    assert "needs.prod-test-legal-recent.result == 'success'" in claim["if"]
    step = next(row for row in claim["steps"] if row.get("name") == UDAY_NOV29_CERTIFY_STEP)
    root = _batch4_checkout(tmp_path, specs=True, governance=False)
    if marker:
        path = root / "test-results/prod-native-evidence/uday-nov29-predates.json"
        path.parent.mkdir(parents=True)
        path.write_text("{}\n", encoding="utf-8")
    result, invoked, required, _ = _run_offline_step(
        tmp_path, step["run"], root, {"CASEOPS_EXPECTED_RELEASE_SHA": "a" * 40},
    )
    assert result.returncode == code, result.stdout + result.stderr
    assert invoked == []
    assert required == ([] if marker else ["uday-nov29-desktop", "uday-nov29-mobile"])
    if marker:
        assert "Historical Uday November 29 diagnostics cannot certify" in result.stdout


@pytest.mark.parametrize(
    "mode", ["older", "newer-missing", "partial", "current", "dirty", "wrong-sha"],
)
def test_actual_uday_nov29_guard_never_executes_new_contract_on_old_source(tmp_path, mode):
    def git(*args):
        return subprocess.run(
            ["git", *args], cwd=tmp_path, capture_output=True, check=True, encoding="utf-8",
        ).stdout.strip()

    def commit(message):
        git("add", ".")
        git("-c", "user.name=Offline", "-c", "user.email=offline@example.invalid",
            "commit", "--allow-empty", "-m", message)

    git("init")
    helper = tmp_path / "scripts/prod_playwright_evidence.py"
    helper.parent.mkdir()
    helper.write_text("BATCH5_CONTRACT_VERSION = 1\n", encoding="utf-8")
    config = tmp_path / "playwright.prod-ram.config.ts"
    config.write_text('name: "batch5-prod-chromium"\n', encoding="utf-8")
    commit("independent pre-Uday boundary")
    boundary = git("rev-parse", "HEAD")
    if mode in {"partial", "current", "dirty"}:
        helper.write_text("UDAY_NOV29_MANDATORY_CASES = {\n", encoding="utf-8")
        config.write_text(
            'name: "uday-nov29-prod-chromium"\nname: "uday-nov29-prod-mobile"\n',
            encoding="utf-8",
        )
        if mode != "partial":
            for file in UDAY_NOV29_SPECS:
                (tmp_path / file).parent.mkdir(parents=True, exist_ok=True)
                (tmp_path / file).touch()
    if mode != "older":
        commit("independent later release")
    if mode == "dirty":
        helper.write_text(helper.read_text() + "# changed after checkout\n")
    guard = _shard_step("Require release-owned Uday November 29 configuration")["run"]
    assert guard.count(UDAY_NOV29_BASE) == 1
    script = tmp_path / "guard.sh"
    script.write_text(guard.replace(UDAY_NOV29_BASE, boundary), newline="\n")
    output = tmp_path / "guard-output"
    env = dict(
        os.environ, GITHUB_OUTPUT=str(output),
        CASEOPS_EXPECTED_RELEASE_SHA="f" * 40 if mode == "wrong-sha" else git("rev-parse", "HEAD"),
    )
    result = subprocess.run(
        [_git_bash(), str(script)], cwd=tmp_path, env=env,
        capture_output=True, encoding="utf-8", timeout=60, check=False,
    )
    marker = tmp_path / "test-results/prod-native-evidence/uday-nov29-predates.json"
    if mode in {"older", "current"}:
        assert result.returncode == 0, result.stdout + result.stderr
        assert output.read_text().strip() == (
            "state=historical" if mode == "older" else "state=current"
        )
        if mode == "older":
            assert json.loads(marker.read_text()) == {
                "release_sha": boundary, "completed": False,
                "reason": "serving_release_predates_uday_nov29_acceptance",
            }
        else:
            assert not marker.exists()
    else:
        assert result.returncode != 0
        assert not output.exists() and not marker.exists()


# Ram workbook 2 Dec 2026: the newest main commit before these journeys landed.
RAM_DEC02_BASE = "78d8b5059f51ea92f22e39a8e961a178f852a245"
RAM_DEC02_SPECS = tuple(
    f"tests/e2e/ram-2026-12-02-{name}.spec.ts" for name in (
        "ocr-tables", "ask-workspace-modules", "cause-list", "invoice-view",
        "assistant-conversations",
    )
)
RAM_DEC02_GUARD_STEP = "Require release-owned Ram December 2 configuration"
RAM_DEC02_RUN_STEP = "Run release-owned Ram December 2 tester acceptance"
RAM_DEC02_CERTIFY_STEP = (
    "Require current release-owned Ram December 2 evidence before certification"
)


def test_ram_dec02_predates_anchor_is_a_main_first_parent_commit_without_its_specs() -> None:
    if _git("rev-parse", "--is-shallow-repository").stdout.strip() != "false":
        pytest.skip("Shallow or absent Git history; the anchor needs the full repository history.")
    assert _git("cat-file", "-e", f"{RAM_DEC02_BASE}^{{commit}}").returncode == 0
    for spec in RAM_DEC02_SPECS:
        assert (REPO_ROOT / spec).is_file(), spec
        assert _git("cat-file", "-e", f"{RAM_DEC02_BASE}:{spec}").returncode != 0, spec
    main = "refs/remotes/origin/main"
    assert _git("rev-parse", "--verify", "--quiet", main).returncode == 0
    assert RAM_DEC02_BASE in _git("rev-list", "--first-parent", main).stdout.split()


def test_ram_dec02_workflow_is_serial_test_legal_authenticated_and_required_for_certification():
    import yaml

    jobs = yaml.safe_load((REPO_ROOT / ".github/workflows/prod-verify.yml").read_text(
        encoding="utf-8",
    ))["jobs"]
    job = jobs["prod-test-legal-recent"]
    assert job["needs"] == ["resolve-release", "prod-test-legal-batches-b"]
    assert job["strategy"]["matrix"]["suite"] == ["test-legal-recent"]
    assert job["steps"] == jobs["prod-playwright-shards"]["steps"]
    guard = _shard_step(RAM_DEC02_GUARD_STEP)
    assert guard["id"] == "ram-dec02-prerequisites"
    assert guard["if"] == (
        "always() && !cancelled() && "
        "steps.prod-playwright-prerequisites.outputs.ready == 'true' && "
        "(matrix.suite == 'ram-dec02' || matrix.suite == 'test-legal-recent')"
    )
    step = _shard_step(RAM_DEC02_RUN_STEP)
    assert step["if"] == (
        "always() && !cancelled() && "
        "steps.prod-playwright-prerequisites.outputs.ready == 'true' && "
        "(matrix.suite == 'ram-dec02' || matrix.suite == 'test-legal-recent') && "
        "steps.ram-dec02-prerequisites.outputs.state == 'current'"
    )
    assert step["env"]["CASEOPS_RAM_PROD_SLUG"] == "test-legal"
    assert step["env"]["CASEOPS_RAM_PROD_EMAIL"] == "ram@testfirm.com"
    assert step["env"]["CASEOPS_RAM_PROD_PASSWORD"] == (
        "${{ secrets.CASEOPS_TEST_LEGAL_PROD_PASSWORD }}"
    )
    assert step["env"]["CASEOPS_EXPECTED_RELEASE_SHA"] == (
        "${{ needs.resolve-release.outputs.release_sha }}"
    )
    assert "CASEOPS_QA_PASSWORD" not in step["env"]
    reconcile = _shard_step("Reconcile required native Playwright evidence")
    assert reconcile["env"]["RAM_DEC02_STATE"] == (
        "${{ steps.ram-dec02-prerequisites.outputs.state }}"
    )
    claim = jobs["record-release-evidence"]
    names = [row.get("name") for row in claim["steps"]]
    retain = next(row for row in claim["steps"]
                  if row.get("name") == "Retain test-legal recent partition evidence")
    assert retain["with"]["name"] == "prod-playwright-report-test-legal-recent"
    assert (names.index(retain["name"]) < names.index(RAM_DEC02_CERTIFY_STEP)
            < names.index("Record exact-release public-claims evidence"))


def test_ram_dec02_run_step_invokes_exactly_both_reviewed_roles(tmp_path):
    root = _batch4_checkout(tmp_path, specs=True, governance=False)
    result, invoked, required, recorded = _run_offline_step(
        tmp_path, _shard_step(RAM_DEC02_RUN_STEP)["run"], root, BATCH4_PRESENT_ENV,
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert required == [] and recorded == []
    assert invoked == [[
        f"ram-dec02-{width}", "--config=playwright.prod-ram.config.ts",
        f"--project=ram-dec02-prod-{project}", "--workers=1", "--retries=0",
        "--reporter=list", f"--output=test-results/ram-dec02-{width}",
    ] for width, project in (("desktop", "chromium"), ("mobile", "mobile"))]


@pytest.mark.parametrize("key", [
    "CASEOPS_RAM_PROD_SLUG", "CASEOPS_RAM_PROD_EMAIL", "CASEOPS_RAM_PROD_PASSWORD",
    "CASEOPS_EXPECTED_RELEASE_SHA",
])
@pytest.mark.parametrize("value", [None, "", "  "])
def test_ram_dec02_run_step_refuses_missing_tester_setup(tmp_path, key, value):
    root = _batch4_checkout(tmp_path, specs=True, governance=False)
    env = {name: item for name, item in BATCH4_PRESENT_ENV.items() if name != key}
    if value is not None:
        env[key] = value
    result, invoked, _, _ = _run_offline_step(
        tmp_path, _shard_step(RAM_DEC02_RUN_STEP)["run"], root, env,
    )
    assert result.returncode == 1 and invoked == []
    assert f"Missing Ram December 2 fixture key: {key}" in result.stderr


@pytest.mark.parametrize("state,code,expected", [
    ("current", 0, ["ram-dec02-desktop", "ram-dec02-mobile"]),
    ("historical", 0, []), ("historical-without-marker", 1, []), ("", 1, []), ("unknown", 1, []),
])
def test_ram_dec02_suite_owes_both_native_receipts_unless_the_release_predates_it(
    tmp_path, state, code, expected,
):
    root = _batch4_checkout(tmp_path, specs=True, governance=False)
    if state == "historical":
        marker = root / "test-results/prod-native-evidence/ram-dec02-predates.json"
        marker.parent.mkdir(parents=True)
        marker.write_text("{}\n", encoding="utf-8")
    result, invoked, required, _ = _run_offline_step(
        tmp_path, _shard_step("Reconcile required native Playwright evidence")["run"], root,
        {"SUITE": "ram-dec02", "RAM_DEC02_STATE": state.split("-")[0]},
    )
    assert result.returncode == code, result.stdout + result.stderr
    assert invoked == [] and required == expected


@pytest.mark.parametrize("marker,code", [(False, 0), (True, 1)])
def test_ram_dec02_certification_rejects_historical_markers_and_requires_both_roles(
    tmp_path, marker, code,
):
    import yaml

    claim = yaml.safe_load((REPO_ROOT / ".github/workflows/prod-verify.yml").read_text(
        encoding="utf-8",
    ))["jobs"]["record-release-evidence"]
    assert "prod-test-legal-recent" in claim["needs"]
    assert "needs.prod-test-legal-recent.result == 'success'" in claim["if"]
    step = next(row for row in claim["steps"] if row.get("name") == RAM_DEC02_CERTIFY_STEP)
    root = _batch4_checkout(tmp_path, specs=True, governance=False)
    if marker:
        path = root / "test-results/prod-native-evidence/ram-dec02-predates.json"
        path.parent.mkdir(parents=True)
        path.write_text("{}\n", encoding="utf-8")
    result, invoked, required, _ = _run_offline_step(
        tmp_path, step["run"], root, {"CASEOPS_EXPECTED_RELEASE_SHA": "a" * 40},
    )
    assert result.returncode == code, result.stdout + result.stderr
    assert invoked == []
    assert required == ([] if marker else ["ram-dec02-desktop", "ram-dec02-mobile"])
    if marker:
        assert "Historical Ram December 2 diagnostics cannot certify" in result.stdout


@pytest.mark.parametrize(
    "mode", ["older", "newer-missing", "partial", "current", "dirty", "wrong-sha"],
)
def test_actual_ram_dec02_guard_never_executes_new_contract_on_old_source(tmp_path, mode):
    def git(*args):
        return subprocess.run(
            ["git", *args], cwd=tmp_path, capture_output=True, check=True, encoding="utf-8",
        ).stdout.strip()

    def commit(message):
        git("add", ".")
        git("-c", "user.name=Offline", "-c", "user.email=offline@example.invalid",
            "commit", "--allow-empty", "-m", message)

    git("init")
    helper = tmp_path / "scripts/prod_playwright_evidence.py"
    helper.parent.mkdir()
    helper.write_text("UDAY_NOV29_MANDATORY_CASES = {\n", encoding="utf-8")
    config = tmp_path / "playwright.prod-ram.config.ts"
    config.write_text('name: "uday-nov29-prod-chromium"\n', encoding="utf-8")
    commit("independent pre-Ram-Dec02 boundary")
    boundary = git("rev-parse", "HEAD")
    if mode in {"partial", "current", "dirty"}:
        helper.write_text("RAM_DEC02_MANDATORY_CASES = {\n", encoding="utf-8")
        config.write_text(
            'name: "ram-dec02-prod-chromium"\nname: "ram-dec02-prod-mobile"\n',
            encoding="utf-8",
        )
        if mode != "partial":
            for file in RAM_DEC02_SPECS:
                (tmp_path / file).parent.mkdir(parents=True, exist_ok=True)
                (tmp_path / file).touch()
    if mode != "older":
        commit("independent later release")
    if mode == "dirty":
        helper.write_text(helper.read_text() + "# changed after checkout\n")
    guard = _shard_step(RAM_DEC02_GUARD_STEP)["run"]
    assert guard.count(RAM_DEC02_BASE) == 1
    script = tmp_path / "guard.sh"
    script.write_text(guard.replace(RAM_DEC02_BASE, boundary), newline="\n")
    output = tmp_path / "guard-output"
    env = dict(
        os.environ, GITHUB_OUTPUT=str(output),
        CASEOPS_EXPECTED_RELEASE_SHA="f" * 40 if mode == "wrong-sha" else git("rev-parse", "HEAD"),
    )
    result = subprocess.run(
        [_git_bash(), str(script)], cwd=tmp_path, env=env,
        capture_output=True, encoding="utf-8", timeout=60, check=False,
    )
    marker = tmp_path / "test-results/prod-native-evidence/ram-dec02-predates.json"
    if mode in {"older", "current"}:
        assert result.returncode == 0, result.stdout + result.stderr
        assert output.read_text().strip() == (
            "state=historical" if mode == "older" else "state=current"
        )
        if mode == "older":
            assert json.loads(marker.read_text()) == {
                "release_sha": boundary, "completed": False,
                "reason": "serving_release_predates_ram_dec02_acceptance",
            }
        else:
            assert not marker.exists()
    else:
        assert result.returncode != 0
        assert not output.exists() and not marker.exists()


# Aishwarya workbook 3 Dec 2026 (reported in nova-legal, run as test-legal): the
# newest main commit before these journeys landed.
NOVA_DEC03_BASE = "9c99f650a4a7c86d08728e09cc6d61aef50795ca"
NOVA_DEC03_SPECS = tuple(
    f"tests/e2e/aishwarya-2026-12-03-{name}.spec.ts" for name in (
        "hearings-past-listing", "assistant-composer", "team-delete-confirm",
        "india-code-link", "court-source", "document-delete",
    )
)
NOVA_DEC03_GUARD_STEP = "Require release-owned Nova December 3 configuration"
NOVA_DEC03_RUN_STEP = "Run release-owned Nova December 3 tester acceptance"
NOVA_DEC03_CERTIFY_STEP = (
    "Require current release-owned Nova December 3 evidence before certification"
)


def test_nova_dec03_predates_anchor_is_a_main_first_parent_commit_without_its_specs() -> None:
    if _git("rev-parse", "--is-shallow-repository").stdout.strip() != "false":
        pytest.skip("Shallow or absent Git history; the anchor needs the full repository history.")
    assert _git("cat-file", "-e", f"{NOVA_DEC03_BASE}^{{commit}}").returncode == 0
    for spec in NOVA_DEC03_SPECS:
        assert (REPO_ROOT / spec).is_file(), spec
        assert _git("cat-file", "-e", f"{NOVA_DEC03_BASE}:{spec}").returncode != 0, spec
    main = "refs/remotes/origin/main"
    assert _git("rev-parse", "--verify", "--quiet", main).returncode == 0
    assert NOVA_DEC03_BASE in _git("rev-list", "--first-parent", main).stdout.split()


def test_nova_dec03_workflow_is_serial_test_legal_authenticated_and_required_for_certification():
    import yaml

    jobs = yaml.safe_load((REPO_ROOT / ".github/workflows/prod-verify.yml").read_text(
        encoding="utf-8",
    ))["jobs"]
    job = jobs["prod-nova-dec03-tester"]
    assert job["needs"] == ["resolve-release", "prod-test-legal-recent"]
    assert job["strategy"]["matrix"]["suite"] == ["nova-dec03"]
    assert job["steps"] == jobs["prod-playwright-shards"]["steps"]
    guard = _shard_step(NOVA_DEC03_GUARD_STEP)
    assert guard["id"] == "nova-dec03-prerequisites"
    assert guard["if"] == "matrix.suite == 'nova-dec03'"
    step = _shard_step(NOVA_DEC03_RUN_STEP)
    assert step["if"] == (
        "matrix.suite == 'nova-dec03' && "
        "steps.nova-dec03-prerequisites.outputs.state == 'current'"
    )
    assert step["env"]["CASEOPS_RAM_PROD_SLUG"] == "test-legal"
    assert step["env"]["CASEOPS_RAM_PROD_EMAIL"] == "ram@testfirm.com"
    assert step["env"]["CASEOPS_RAM_PROD_PASSWORD"] == (
        "${{ secrets.CASEOPS_TEST_LEGAL_PROD_PASSWORD }}"
    )
    assert step["env"]["CASEOPS_EXPECTED_RELEASE_SHA"] == (
        "${{ needs.resolve-release.outputs.release_sha }}"
    )
    assert "CASEOPS_QA_PASSWORD" not in step["env"]
    reconcile = _shard_step("Reconcile required native Playwright evidence")
    assert reconcile["env"]["NOVA_DEC03_STATE"] == (
        "${{ steps.nova-dec03-prerequisites.outputs.state }}"
    )
    claim = jobs["record-release-evidence"]
    names = [row.get("name") for row in claim["steps"]]
    retain = next(row for row in claim["steps"]
                  if row.get("name") == "Retain Nova December 3 partition evidence")
    assert retain["with"]["name"] == "prod-playwright-report-nova-dec03"
    assert (names.index(retain["name"]) < names.index(NOVA_DEC03_CERTIFY_STEP)
            < names.index("Record exact-release public-claims evidence"))


def test_nova_dec03_run_step_invokes_exactly_both_reviewed_roles(tmp_path):
    root = _batch4_checkout(tmp_path, specs=True, governance=False)
    result, invoked, required, recorded = _run_offline_step(
        tmp_path, _shard_step(NOVA_DEC03_RUN_STEP)["run"], root, BATCH4_PRESENT_ENV,
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert required == [] and recorded == []
    assert invoked == [[
        f"nova-dec03-{width}", "--config=playwright.prod-ram.config.ts",
        f"--project=nova-dec03-prod-{project}", "--workers=1", "--retries=0",
        "--reporter=list", f"--output=test-results/nova-dec03-{width}",
    ] for width, project in (("desktop", "chromium"), ("mobile", "mobile"))]


@pytest.mark.parametrize("key", [
    "CASEOPS_RAM_PROD_SLUG", "CASEOPS_RAM_PROD_EMAIL", "CASEOPS_RAM_PROD_PASSWORD",
    "CASEOPS_EXPECTED_RELEASE_SHA",
])
@pytest.mark.parametrize("value", [None, "", "  "])
def test_nova_dec03_run_step_refuses_missing_tester_setup(tmp_path, key, value):
    root = _batch4_checkout(tmp_path, specs=True, governance=False)
    env = {name: item for name, item in BATCH4_PRESENT_ENV.items() if name != key}
    if value is not None:
        env[key] = value
    result, invoked, _, _ = _run_offline_step(
        tmp_path, _shard_step(NOVA_DEC03_RUN_STEP)["run"], root, env,
    )
    assert result.returncode == 1 and invoked == []
    assert f"Missing Nova December 3 fixture key: {key}" in result.stderr


@pytest.mark.parametrize("state,code,expected", [
    ("current", 0, ["nova-dec03-desktop", "nova-dec03-mobile"]),
    ("historical", 0, []), ("historical-without-marker", 1, []), ("", 1, []), ("unknown", 1, []),
])
def test_nova_dec03_suite_owes_both_native_receipts_unless_the_release_predates_it(
    tmp_path, state, code, expected,
):
    root = _batch4_checkout(tmp_path, specs=True, governance=False)
    if state == "historical":
        marker = root / "test-results/prod-native-evidence/nova-dec03-predates.json"
        marker.parent.mkdir(parents=True)
        marker.write_text("{}\n", encoding="utf-8")
    result, invoked, required, _ = _run_offline_step(
        tmp_path, _shard_step("Reconcile required native Playwright evidence")["run"], root,
        {"SUITE": "nova-dec03", "NOVA_DEC03_STATE": state.split("-")[0]},
    )
    assert result.returncode == code, result.stdout + result.stderr
    assert invoked == [] and required == expected


@pytest.mark.parametrize("marker,code", [(False, 0), (True, 1)])
def test_nova_dec03_certification_rejects_historical_markers_and_requires_both_roles(
    tmp_path, marker, code,
):
    import yaml

    claim = yaml.safe_load((REPO_ROOT / ".github/workflows/prod-verify.yml").read_text(
        encoding="utf-8",
    ))["jobs"]["record-release-evidence"]
    assert "prod-nova-dec03-tester" in claim["needs"]
    assert "needs.prod-nova-dec03-tester.result == 'success'" in claim["if"]
    step = next(row for row in claim["steps"] if row.get("name") == NOVA_DEC03_CERTIFY_STEP)
    root = _batch4_checkout(tmp_path, specs=True, governance=False)
    if marker:
        path = root / "test-results/prod-native-evidence/nova-dec03-predates.json"
        path.parent.mkdir(parents=True)
        path.write_text("{}\n", encoding="utf-8")
    result, invoked, required, _ = _run_offline_step(
        tmp_path, step["run"], root, {"CASEOPS_EXPECTED_RELEASE_SHA": "a" * 40},
    )
    assert result.returncode == code, result.stdout + result.stderr
    assert invoked == []
    assert required == ([] if marker else ["nova-dec03-desktop", "nova-dec03-mobile"])
    if marker:
        assert "Historical Nova December 3 diagnostics cannot certify" in result.stdout


@pytest.mark.parametrize(
    "mode", ["older", "newer-missing", "partial", "current", "dirty", "wrong-sha"],
)
def test_actual_nova_dec03_guard_never_executes_new_contract_on_old_source(tmp_path, mode):
    def git(*args):
        return subprocess.run(
            ["git", *args], cwd=tmp_path, capture_output=True, check=True, encoding="utf-8",
        ).stdout.strip()

    def commit(message):
        git("add", ".")
        git("-c", "user.name=Offline", "-c", "user.email=offline@example.invalid",
            "commit", "--allow-empty", "-m", message)

    git("init")
    helper = tmp_path / "scripts/prod_playwright_evidence.py"
    helper.parent.mkdir()
    helper.write_text("UDAY_NOV29_MANDATORY_CASES = {\n", encoding="utf-8")
    config = tmp_path / "playwright.prod-ram.config.ts"
    config.write_text('name: "uday-nov29-prod-chromium"\n', encoding="utf-8")
    commit("independent pre-Ram-Dec02 boundary")
    boundary = git("rev-parse", "HEAD")
    if mode in {"partial", "current", "dirty"}:
        helper.write_text("NOVA_DEC03_MANDATORY_CASES = {\n", encoding="utf-8")
        config.write_text(
            'name: "nova-dec03-prod-chromium"\nname: "nova-dec03-prod-mobile"\n',
            encoding="utf-8",
        )
        if mode != "partial":
            for file in NOVA_DEC03_SPECS:
                (tmp_path / file).parent.mkdir(parents=True, exist_ok=True)
                (tmp_path / file).touch()
    if mode != "older":
        commit("independent later release")
    if mode == "dirty":
        helper.write_text(helper.read_text() + "# changed after checkout\n")
    guard = _shard_step(NOVA_DEC03_GUARD_STEP)["run"]
    assert guard.count(NOVA_DEC03_BASE) == 1
    script = tmp_path / "guard.sh"
    script.write_text(guard.replace(NOVA_DEC03_BASE, boundary), newline="\n")
    output = tmp_path / "guard-output"
    env = dict(
        os.environ, GITHUB_OUTPUT=str(output),
        CASEOPS_EXPECTED_RELEASE_SHA="f" * 40 if mode == "wrong-sha" else git("rev-parse", "HEAD"),
    )
    result = subprocess.run(
        [_git_bash(), str(script)], cwd=tmp_path, env=env,
        capture_output=True, encoding="utf-8", timeout=60, check=False,
    )
    marker = tmp_path / "test-results/prod-native-evidence/nova-dec03-predates.json"
    if mode in {"older", "current"}:
        assert result.returncode == 0, result.stdout + result.stderr
        assert output.read_text().strip() == (
            "state=historical" if mode == "older" else "state=current"
        )
        if mode == "older":
            assert json.loads(marker.read_text()) == {
                "release_sha": boundary, "completed": False,
                "reason": "serving_release_predates_nova_dec03_acceptance",
            }
        else:
            assert not marker.exists()
    else:
        assert result.returncode != 0
        assert not output.exists() and not marker.exists()


# November 27 workbook journeys: exact-release only, serial, as the test-legal tester.
NOV27_ANCHOR = "48ba3235565e0433e28acb166152a83d4a7d2e1e"
NOV27_SPECS = (
    "ram-2026-11-27-ocr-images.spec.ts", "bugs7-2026-11-27-bench-statutes.spec.ts",
    "ram-2026-11-27-case-tracking.spec.ts", "notice-validation-2026-11-27.spec.ts",
    "ram-2026-11-27-invoice-branding.spec.ts", "nova-2026-11-27-matter.spec.ts",
    "ram-2026-11-27-kyc-documents.spec.ts",
)
NOV27_ROLES = {
    "nov27-a": (
        ("nov27-tracking", "nov27-tracking-prod-chromium"),
        ("nov27-ocr", "nov27-ocr-prod-chromium"),
    ),
    "nov27-b": (
        ("nov27-statutes-desktop", "nov27-statutes-prod-chromium"),
        ("nov27-statutes-mobile", "nov27-statutes-prod-mobile"),
        ("nov27-notices", "nov27-notices-prod-chromium"),
        ("nov27-invoice-desktop", "nov27-invoice-prod-chromium"),
        ("nov27-invoice-mobile", "nov27-invoice-prod-mobile"),
        ("nov27-matter-desktop", "nov27-matter-prod-chromium"),
        ("nov27-matter-mobile", "nov27-matter-prod-mobile"),
        ("nov27-kyc", "nov27-kyc-prod-chromium"),
    ),
}
NOV27_ALL_ROLES = [label for roles in NOV27_ROLES.values() for label, _ in roles]
NOV27_RUN_STEP = "Run release-owned Nov27 tester acceptance"
NOV27_PREREQUISITES = "Require release-owned Nov27 configuration"
NOV27_CERTIFICATION = "Require current release-owned Nov27 evidence before certification"
NOV27_TESTER_ENV = {
    "NOV27_SUITE": "nov27-a", "CASEOPS_RAM_PROD_SLUG": "test-legal",
    "CASEOPS_RAM_PROD_EMAIL": "ram@testfirm.com", "CASEOPS_RAM_PROD_PASSWORD": "offline-not-used",
    "CASEOPS_EXPECTED_RELEASE_SHA": "a" * 40,
}


def _nov27_jobs() -> dict:
    import yaml

    return yaml.safe_load(
        (REPO_ROOT / ".github/workflows/prod-verify.yml").read_text(encoding="utf-8")
    )["jobs"]


def _nov27_command(label: str, project: str) -> str:
    return (
        f'bash "$RUNNER_TEMP/caseops-prod-playwright" {label} '
        f"--config=playwright.prod-ram.config.ts --project={project} --workers=1 --retries=0 "
        f"--reporter=list --output=test-results/{label} || failed+=({label})"
    )


def test_nov27_journeys_are_exact_release_serial_test_legal_roles() -> None:
    jobs = _nov27_jobs()
    job = jobs["prod-test-legal-batches-b"]
    assert job["name"] == "Prod Playwright (${{ matrix.suite }})"
    assert job["needs"] == ["resolve-release", "prod-test-legal-batches-a"]
    assert job["if"] == (
        "always() && !cancelled() && github.event_name == 'workflow_dispatch' && "
        "needs.resolve-release.result == 'success' && "
        "(needs.prod-test-legal-batches-a.result == 'success' || "
        "needs.prod-test-legal-batches-a.result == 'failure' || "
        "needs.prod-test-legal-batches-a.result == 'cancelled')"
    )
    assert job["runs-on"] == "ubuntu-24.04" and job["timeout-minutes"] == 38
    assert job["env"] == {
        "CASEOPS_EXPECTED_RELEASE_SHA": "${{ needs.resolve-release.outputs.release_sha }}",
    }
    assert job["strategy"] == {
        "fail-fast": False, "max-parallel": 1,
        "matrix": {"suite": ["test-legal-batches-b"]},
    }
    assert job["steps"] == jobs["prod-playwright-shards"]["steps"]
    # Write journeys never run on the 6-hourly schedule or in any other job.
    assert jobs["scheduled-statute-verification"]["if"] == "github.event_name == 'schedule'"
    assert "nov27" not in json.dumps(jobs["scheduled-statute-verification"])
    for name, other in jobs.items():
        suites = other.get("strategy", {}).get("matrix", {}).get("suite", [])
        assert (name == "prod-test-legal-batches-b") is ("test-legal-batches-b" in suites)

    steps = job["steps"]
    names = [step.get("name") for step in steps]
    by_name = {step.get("name"): step for step in steps}
    prerequisites, run = by_name[NOV27_PREREQUISITES], by_name[NOV27_RUN_STEP]
    reconcile = by_name["Reconcile required native Playwright evidence"]
    assert (
        names.index("Prepare release-owned native Playwright evidence")
        < names.index(NOV27_PREREQUISITES) < names.index(NOV27_RUN_STEP)
        < names.index(reconcile["name"])
    )
    assert prerequisites["id"] == "nov27-prerequisites"
    assert prerequisites["if"] == (
        "always() && !cancelled() && "
        "steps.prod-playwright-prerequisites.outputs.ready == 'true' && "
        "(matrix.suite == 'nov27-a' || matrix.suite == 'nov27-b' || "
        "matrix.suite == 'test-legal-batches-b')"
    )
    assert prerequisites["env"] == {"NOV27_SUITE": "${{ matrix.suite }}"}
    assert f"git merge-base --is-ancestor HEAD {NOV27_ANCHOR}" in prerequisites["run"]
    assert all(f"tests/e2e/{spec}" in prerequisites["run"] for spec in NOV27_SPECS)
    assert run["if"] == (
        "always() && !cancelled() && "
        "steps.prod-playwright-prerequisites.outputs.ready == 'true' && "
        "(matrix.suite == 'nov27-a' || matrix.suite == 'nov27-b' || "
        "matrix.suite == 'test-legal-batches-b') && "
        "steps.nov27-prerequisites.outputs.state == 'current'"
    )
    assert not run.get("continue-on-error", False)
    env = run["env"]
    assert {key: env[key] for key in (
        "NOV27_SUITE", "CASEOPS_RAM_PROD_SLUG", "CASEOPS_RAM_PROD_EMAIL",
        "CASEOPS_RAM_PROD_PASSWORD", "CASEOPS_EXPECTED_RELEASE_SHA",
        "PROD_BASE_URL", "PROD_API_BASE_URL",
    )} == {
        "NOV27_SUITE": "${{ matrix.suite }}",
        "CASEOPS_RAM_PROD_SLUG": "test-legal",
        "CASEOPS_RAM_PROD_EMAIL": "ram@testfirm.com",
        "CASEOPS_RAM_PROD_PASSWORD": "${{ secrets.CASEOPS_TEST_LEGAL_PROD_PASSWORD }}",
        "CASEOPS_EXPECTED_RELEASE_SHA": "${{ needs.resolve-release.outputs.release_sha }}",
        "PROD_BASE_URL": "${{ vars.PROD_BASE_URL }}",
        "PROD_API_BASE_URL": "${{ vars.PROD_API_BASE_URL }}",
    }
    # The test-legal password is the only secret; no other tenant's credentials leak in.
    assert [value for value in env.values() if "secrets." in value] == [
        "${{ secrets.CASEOPS_TEST_LEGAL_PROD_PASSWORD }}"
    ]
    assert not any(key.startswith(("CASEOPS_QA_", "CASEOPS_IP_")) for key in env)
    lines = [line.strip() for line in run["run"].splitlines()
             if line.strip().startswith('bash "$RUNNER_TEMP/caseops-prod-playwright" ')]
    assert lines == [_nov27_command(label, project)
                     for roles in NOV27_ROLES.values() for label, project in roles]
    assert reconcile["env"]["NOV27_STATE"] == "${{ steps.nov27-prerequisites.outputs.state }}"


def test_nov27_receipts_gate_release_certification() -> None:
    jobs = _nov27_jobs()
    record = jobs["record-release-evidence"]
    assert record["needs"][-3:] == [
        "prod-test-legal-batches-b", "prod-test-legal-recent", "prod-nova-dec03-tester",
    ]
    assert record["if"].endswith(
        "&& needs.prod-test-legal-batches-b.result == 'success'"
        " && needs.prod-test-legal-recent.result == 'success'"
        " && needs.prod-nova-dec03-tester.result == 'success'"
    )
    names = [step.get("name") for step in record["steps"]]
    by_name = {step.get("name"): step for step in record["steps"]}
    download = by_name["Retain test-legal batches B partition evidence"]
    assert download["uses"] == "actions/download-artifact@v4"
    assert download["with"] == {
        "name": "prod-playwright-report-test-legal-batches-b",
        "path": "test-results/prod-native-evidence",
    }
    assert names.index(download["name"]) < names.index(NOV27_CERTIFICATION)
    certification = by_name[NOV27_CERTIFICATION]
    assert certification["env"] == {
        "CASEOPS_EXPECTED_RELEASE_SHA": "${{ needs.resolve-release.outputs.release_sha }}",
    }
    assert certification["run"].rstrip().endswith(
        "validate --required " + " ".join(NOV27_ALL_ROLES)
    )
    assert names.index(NOV27_CERTIFICATION) < names.index(
        "Record exact-release public-claims evidence"
    )


def _run_nov27_script(
    tmp_path: Path, script: str, env: dict[str, str], *, fail: tuple[str, ...] = (),
    head_sha: str = "a" * 40, root: Path | None = None,
) -> tuple[subprocess.CompletedProcess[str], list[list[str]], list[str]]:
    """Run one Nov27 step body with shell shims: no browser, network or real history."""
    runner = tmp_path / "runner"
    runner.mkdir()
    calls, validated = tmp_path / "calls.log", tmp_path / "validated.log"
    (runner / "caseops-prod-playwright").write_text(
        'printf \'%s\\n\' "$*" >> "$CASEOPS_TEST_CALLS"\n'
        'case " $CASEOPS_TEST_FAIL " in *" $1 "*) exit 9 ;; esac\n',
        encoding="utf-8", newline="\n",
    )
    shims = (
        'git() { [[ "$*" == "rev-parse HEAD" ]] || return 97; '
        'printf \'%s\\n\' "$CASEOPS_TEST_HEAD_SHA"; }\n'
        'python() { if [[ "${1:-}" == scripts/prod_playwright_evidence.py '
        '&& "${2:-}" == validate && "${3:-}" == --required ]]; then '
        'printf \'%s\\n\' "${@:4}" > "$CASEOPS_TEST_VALIDATED"; return 0; fi; '
        'if [[ "$#" == 2 && "${1:-}" == scripts/prod_playwright_evidence.py '
        '&& "${2:-}" == nov27-contract ]]; then return 0; fi; return 98; }\n'
    )
    root = root or tmp_path / "checkout"
    (root / "scripts").mkdir(parents=True, exist_ok=True)
    shutil.copy(REPO_ROOT / "scripts/prod_playwright_evidence.py", root / "scripts")
    environment = {
        key: value for key, value in os.environ.items()
        if not key.startswith(("CASEOPS_", "PROD_", "NOV27_"))
    }
    environment.update({
        "RUNNER_TEMP": runner.as_posix(), "CASEOPS_TEST_CALLS": calls.as_posix(),
        "CASEOPS_TEST_VALIDATED": validated.as_posix(), "CASEOPS_TEST_FAIL": " ".join(fail),
        "CASEOPS_TEST_HEAD_SHA": head_sha, **env,
    })
    result = subprocess.run(
        [_git_bash(), "-c", shims + script], cwd=root, env=environment,
        capture_output=True, text=True, timeout=60, check=False,
    )
    invoked = [line.split() for line in calls.read_text(encoding="utf-8").splitlines()
               ] if calls.exists() else []
    required = validated.read_text(encoding="utf-8").split() if validated.exists() else []
    return result, invoked, required


@pytest.mark.parametrize("suite", ["nov27-a", "nov27-b"])
def test_nov27_step_runs_exactly_its_partition_roles_serially(tmp_path, suite):
    script = _shard_step(NOV27_RUN_STEP)["run"]
    result, invoked, required = _run_nov27_script(
        tmp_path, script, {**NOV27_TESTER_ENV, "NOV27_SUITE": suite},
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert required == []
    assert invoked == [[
        label, "--config=playwright.prod-ram.config.ts", f"--project={project}",
        "--workers=1", "--retries=0", "--reporter=list", f"--output=test-results/{label}",
    ] for label, project in NOV27_ROLES[suite]]


def test_nov27_failed_role_keeps_later_verdicts_and_fails_the_step(tmp_path):
    script = _shard_step(NOV27_RUN_STEP)["run"]
    result, invoked, _ = _run_nov27_script(
        tmp_path, script, {**NOV27_TESTER_ENV, "NOV27_SUITE": "nov27-b"},
        fail=("nov27-statutes-mobile", "nov27-matter-desktop"),
    )
    assert result.returncode == 1
    assert [row[0] for row in invoked] == [label for label, _ in NOV27_ROLES["nov27-b"]]
    assert (
        "::error::Nov27 production journeys failed: nov27-statutes-mobile nov27-matter-desktop"
        in result.stdout
    )


@pytest.mark.parametrize("suite", ["nov27-c", "", "batch5", "test-legal-batches"])
def test_nov27_step_has_no_unknown_partition_fallback(tmp_path, suite):
    script = _shard_step(NOV27_RUN_STEP)["run"]
    result, invoked, _ = _run_nov27_script(
        tmp_path, script, {**NOV27_TESTER_ENV, "NOV27_SUITE": suite},
    )
    assert result.returncode == 1 and invoked == []
    assert "::error::Unreviewed Nov27 partition." in result.stdout


@pytest.mark.parametrize("key", [key for key in NOV27_TESTER_ENV if key != "NOV27_SUITE"])
@pytest.mark.parametrize("value", [None, "", " \t"])
def test_nov27_step_fails_before_any_browser_without_tester_setup(tmp_path, key, value):
    env = {**NOV27_TESTER_ENV}
    if value is None:
        del env[key]
    else:
        env[key] = value
    result, invoked, _ = _run_nov27_script(tmp_path, _shard_step(NOV27_RUN_STEP)["run"], env)
    assert result.returncode == 1 and invoked == []
    assert f"Missing Nov27 fixture key: {key}" in result.stderr
    assert "offline-not-used" not in result.stdout + result.stderr


@pytest.mark.parametrize(("state", "suite", "marker", "code", "expected"), [
    ("current", "nov27-a", False, 0, ["nov27-tracking", "nov27-ocr"]),
    ("current", "nov27-b", False, 0, [label for label, _ in NOV27_ROLES["nov27-b"]]),
    ("historical", "nov27-a", True, 0, []),
    ("historical", "nov27-b", False, 1, []),
    ("", "nov27-a", False, 1, []),
    ("unknown", "nov27-b", False, 1, []),
])
def test_nov27_partition_owes_exactly_its_native_receipts(
    tmp_path, state, suite, marker, code, expected,
):
    root = tmp_path / "checkout"
    if marker:
        (root / "test-results/prod-native-evidence").mkdir(parents=True)
        (root / f"test-results/prod-native-evidence/{suite}-predates.json").write_text("{}")
    result, invoked, required = _run_nov27_script(
        tmp_path, _shard_step("Reconcile required native Playwright evidence")["run"],
        {"SUITE": suite, "NOV27_STATE": state}, root=root,
    )
    assert result.returncode == code, result.stdout + result.stderr
    assert invoked == [] and required == expected


@pytest.mark.parametrize("marker", [None, "nov27-a", "nov27-b"])
@pytest.mark.parametrize("head", ["a" * 40, "b" * 40])
def test_nov27_certification_refuses_historical_markers_and_requires_every_role(
    tmp_path, marker, head,
):
    certification = next(step for step in _nov27_jobs()["record-release-evidence"]["steps"]
                         if step.get("name") == NOV27_CERTIFICATION)
    root = tmp_path / "checkout"
    if marker:
        (root / "test-results/prod-native-evidence").mkdir(parents=True)
        (root / f"test-results/prod-native-evidence/{marker}-predates.json").write_text("{}")
    result, invoked, required = _run_nov27_script(
        tmp_path, certification["run"], {"CASEOPS_EXPECTED_RELEASE_SHA": "a" * 40},
        head_sha=head, root=root,
    )
    assert invoked == []
    if marker is None and head == "a" * 40:
        assert result.returncode == 0, result.stdout + result.stderr
        assert required == NOV27_ALL_ROLES
    else:
        assert result.returncode == 1 and required == []


@pytest.mark.parametrize(
    "mode", ["older", "newer-missing", "partial", "current", "dirty", "wrong-sha"]
)
def test_nov27_guard_never_runs_new_journeys_on_old_source_or_skips_new_ones(tmp_path, mode):
    def git(*args):
        return subprocess.run(
            ["git", *args], cwd=tmp_path, capture_output=True, check=True, encoding="utf-8"
        ).stdout.strip()

    def commit(message):
        git("add", ".")
        git("-c", "user.name=Offline", "-c", "user.email=offline@example.invalid",
            "commit", "--allow-empty", "-m", message)

    git("init")
    helper = tmp_path / "scripts/prod_playwright_evidence.py"
    helper.parent.mkdir()
    helper.write_text("raise RuntimeError('Old helper must not run the new contract')\n")
    (tmp_path / "playwright.prod-ram.config.ts").write_text("// older release\n")
    commit("independent pre-Nov27 boundary")
    boundary = git("rev-parse", "HEAD")
    if mode in {"partial", "current", "dirty"}:
        shutil.copy(REPO_ROOT / "scripts/prod_playwright_evidence.py", helper)
        shutil.copy(REPO_ROOT / "playwright.prod-ram.config.ts", tmp_path)
        if mode != "partial":
            for file in NOV27_SPECS:
                path = tmp_path / "tests/e2e" / file
                path.parent.mkdir(parents=True, exist_ok=True)
                path.touch()
        else:
            # The serving source carries the projects but not this evidence contract.
            helper.write_text("# predates the Nov27 contract\n")
    if mode != "older":
        commit("independent later release")
    if mode == "dirty":
        helper.write_text(helper.read_text() + "# changed after checkout\n")
    guard = _shard_step(NOV27_PREREQUISITES)["run"].replace(NOV27_ANCHOR, boundary)
    script = tmp_path / "guard.sh"
    script.write_text(guard, newline="\n")
    output = tmp_path / "guard-output"
    env = {
        **{key: value for key, value in os.environ.items()
           if not key.startswith(("CASEOPS_", "PROD_", "NOV27_"))},
        "GITHUB_OUTPUT": str(output), "NOV27_SUITE": "nov27-a", "PYTHONUTF8": "1",
        "CASEOPS_EXPECTED_RELEASE_SHA": "f" * 40 if mode == "wrong-sha" else git(
            "rev-parse", "HEAD"),
    }
    env["PATH"] = str(Path(sys.executable).parent) + os.pathsep + env["PATH"]
    result = subprocess.run([_git_bash(), str(script)], cwd=tmp_path, env=env,
                            capture_output=True, encoding="utf-8", timeout=60, check=False)
    recorded = output.read_text().split() if output.exists() else []
    marker = tmp_path / "test-results/prod-native-evidence/nov27-a-predates.json"
    if mode in {"older", "current"}:
        assert result.returncode == 0, result.stdout + result.stderr
        assert recorded == ["state=historical" if mode == "older" else "state=current"]
        assert marker.exists() is (mode == "older")
        if mode == "older":
            assert json.loads(marker.read_text()) == {
                "release_sha": env["CASEOPS_EXPECTED_RELEASE_SHA"], "completed": False,
                "reason": "serving_release_predates_nov27_acceptance",
            }
        else:
            assert '"nov27_contract": 1' in result.stdout
    else:
        assert result.returncode != 0 and recorded == [] and not marker.exists()
        if mode == "partial":
            assert "::error::Partial Nov27 release-owned configuration." in result.stdout
        if mode == "newer-missing":
            assert "::error::Newer serving release is missing Nov27 acceptance." in result.stdout


def test_nov27_predates_anchor_is_a_main_first_parent_commit_without_nov27_specs() -> None:
    if _git("rev-parse", "--is-shallow-repository").stdout.strip() != "false":
        pytest.skip("Shallow or absent Git history; the anchor needs the full repository history.")
    assert _git("cat-file", "-e", f"{NOV27_ANCHOR}^{{commit}}").returncode == 0
    for spec in NOV27_SPECS:
        assert _git("cat-file", "-e", f"{NOV27_ANCHOR}:tests/e2e/{spec}").returncode != 0
    main = "refs/remotes/origin/main"
    assert _git("rev-parse", "--verify", "--quiet", main).returncode == 0
    assert NOV27_ANCHOR in _git("rev-list", "--first-parent", main).stdout.split()


def test_prod_verify_three_lane_parallel_dag_keeps_disjoint_tenant_boundaries() -> None:
    import yaml

    jobs = yaml.safe_load((REPO_ROOT / ".github/workflows/prod-verify.yml").read_text(
        encoding="utf-8",
    ))["jobs"]
    # Lane 1: read-only public pages and read-only test-legal hearings run concurrently.
    assert jobs["prod-public-pages"]["needs"] == "resolve-release"
    assert jobs["prod-test-legal-readonly"]["needs"] == "resolve-release"
    # Multi-tenant tester waits for test-legal-readonly before mutating test-legal.
    assert jobs["prod-playwright-shards"]["needs"] == [
        "resolve-release", "prod-test-legal-readonly",
    ]
    # Lane 2 (caseops-qa / caseops-ip-qa) and Lane 3 (test-legal) fork concurrently.
    assert jobs["prod-qa-shards"]["needs"] == ["resolve-release", "prod-playwright-shards"]
    assert jobs["prod-test-legal-core-a"]["needs"] == [
        "resolve-release", "prod-playwright-shards",
    ]
    # Lane 3 remains strictly serialized on test-legal across all consolidated VMs.
    assert jobs["prod-test-legal-core-b"]["needs"] == [
        "resolve-release", "prod-test-legal-core-a",
    ]
    assert jobs["prod-test-legal-batches-a"]["needs"] == [
        "resolve-release", "prod-test-legal-core-b",
    ]
    assert jobs["prod-test-legal-batches-b"]["needs"] == [
        "resolve-release", "prod-test-legal-batches-a",
    ]
    assert jobs["prod-test-legal-recent"]["needs"] == [
        "resolve-release", "prod-test-legal-batches-b",
    ]
    assert jobs["prod-nova-dec03-tester"]["needs"] == ["resolve-release", "prod-test-legal-recent"]
    # No supporting step runs on test-legal (research-answer moved into test-legal-recent).
    for step in jobs["prod-playwright-shards"]["steps"]:
        if "matrix.suite == 'supporting'" in str(step.get("if", "")):
            env = step.get("env") or {}
            assert env.get("CASEOPS_RAM_PROD_SLUG") != "test-legal"
            assert "CASEOPS_TEST_LEGAL_PROD_PASSWORD" not in json.dumps(env)


@pytest.mark.parametrize("governance,extra", [
    ("disabled", []), ("enabled", ["batch4-governance-desktop", "batch4-governance-mobile"]),
])
@pytest.mark.parametrize("suite", ["test-legal-batches-a", "test-legal-batches-b"])
def test_split_test_legal_batches_reconcile_all_three_cohorts_between_them(
    tmp_path, suite, governance, extra,
) -> None:
    root = _batch4_checkout(tmp_path, specs=True, governance=governance == "enabled")
    result, invoked, required, _ = _run_offline_step(
        tmp_path, _shard_step("Reconcile required native Playwright evidence")["run"], root,
        {
            "SUITE": suite,
            "BATCH4_GOVERNANCE": governance,
            "BATCH5_STATE": "current",
            "NOV27_STATE": "current",
        },
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert invoked == []
    assert required == (
        ["batch4-desktop", "batch4-mobile", *extra] if suite == "test-legal-batches-a"
        else ["batch5-desktop", "batch5-mobile", *NOV27_ALL_ROLES]
    )


@pytest.mark.parametrize("suite", ["test-legal-core", "test-legal-batches"])
def test_retired_unsplit_suite_values_owe_and_run_nothing(tmp_path, suite) -> None:
    root = _batch4_checkout(tmp_path, specs=True, governance=False)
    result, invoked, required, _ = _run_offline_step(
        tmp_path, _shard_step("Reconcile required native Playwright evidence")["run"], root,
        {
            "SUITE": suite,
            "BATCH4_GOVERNANCE": "disabled",
            "BATCH5_STATE": "current",
            "NOV27_STATE": "current",
        },
    )
    assert result.returncode == 1, result.stdout + result.stderr
    assert invoked == [] and required == []


SPLIT_SUITE_STEPS = {
    "Require release-owned bounded tester partition contract": {
        "test-legal-core-a", "test-legal-core-b",
    },
    "Run retained indexing and Contract AI production regressions": {"test-legal-core-a"},
    "Run release-owned test-legal portfolio and Calendar regressions": {
        "test-legal-core-a", "test-legal-core-b",
    },
    "Run release-owned Batch3 client and retained drafting acceptance": {"test-legal-core-b"},
    BATCH4_STEP: {"test-legal-batches-a"},
    "Require release-owned Batch5 configuration": {"test-legal-batches-b"},
    "Run release-owned Batch5 tester acceptance": {"test-legal-batches-b"},
    NOV27_PREREQUISITES: {"test-legal-batches-b"},
    NOV27_RUN_STEP: {"test-legal-batches-b"},
}


def test_each_test_legal_step_runs_in_exactly_its_split_job() -> None:
    import re

    import yaml

    jobs = yaml.safe_load((REPO_ROOT / ".github/workflows/prod-verify.yml").read_text(
        encoding="utf-8",
    ))["jobs"]
    # The 2026-12-10 split: each retired job ran two VMs' worth of journeys and
    # reached the 38-minute limit. Its halves keep the limit and the order.
    assert "prod-test-legal-core" not in jobs and "prod-test-legal-batches" not in jobs
    assert not re.search(r"test-legal-(?:core|batches)(?![-\w])", json.dumps(jobs))
    for name in ("prod-test-legal-core-a", "prod-test-legal-core-b",
                 "prod-test-legal-batches-a", "prod-test-legal-batches-b"):
        assert jobs[name]["timeout-minutes"] == 38
        assert jobs[name]["strategy"]["matrix"]["suite"] == [name.removeprefix("prod-")]
    owners = {}
    for step in jobs["prod-playwright-shards"]["steps"]:
        found = set(re.findall(
            r"matrix\.suite == '(test-legal-(?:core|batches)[^']*)'", str(step.get("if", "")),
        ))
        if found:
            owners[step["name"]] = found
    assert owners == SPLIT_SUITE_STEPS


def test_consolidated_nov27_runs_all_ten_roles_serially(tmp_path) -> None:
    result, calls, validated = _run_nov27_script(
        tmp_path, _shard_step(NOV27_RUN_STEP)["run"],
        {**NOV27_TESTER_ENV, "NOV27_SUITE": "test-legal-batches-b"},
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert validated == []
    assert [call[0] for call in calls] == NOV27_ALL_ROLES
