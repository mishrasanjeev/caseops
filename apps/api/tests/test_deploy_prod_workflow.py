"""Contract & security regression tests for .github/workflows/deploy-prod.yml
and scripts/setup-github-wif-deploy.sh (keyless GCP WIF production deploys).
"""

from __future__ import annotations

import re
import subprocess
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[3]
DEPLOY_WORKFLOW = ROOT / ".github/workflows/deploy-prod.yml"
SECURITY_WORKFLOW = ROOT / ".github/workflows/security.yml"
WIF_SETUP_SCRIPT = ROOT / "scripts/setup-github-wif-deploy.sh"

PINNED_SHA_RE = re.compile(r"^[^@]+@[0-9a-f]{40}$")


def _load_yaml(path: Path) -> dict:
    loaded = yaml.safe_load(path.read_text(encoding="utf-8"))
    assert isinstance(loaded, dict)
    return loaded


def test_deploy_prod_workflow_trigger_concurrency_permissions_and_cache_fence() -> None:
    wf = _load_yaml(DEPLOY_WORKFLOW)

    # PyYAML parses top-level `on:` as boolean True under YAML 1.1.
    triggers = wf.get("on", wf.get(True))
    assert isinstance(triggers, dict)
    assert set(triggers.keys()) == {"workflow_dispatch"}, (
        "deploy-prod.yml must trigger ONLY on explicit workflow_dispatch"
    )
    inputs = triggers["workflow_dispatch"]["inputs"]
    assert inputs["expected_sha"]["required"] is True
    assert inputs["expected_sha"]["type"] == "string"
    assert inputs["private_projection_scheduler_hold"]["default"] is True

    # Serialized rollouts must never cancel an in-flight migration/deploy.
    assert wf["concurrency"] == {
        "group": "deploy-prod",
        "cancel-in-progress": False,
    }

    # Minimal top-level permissions and disabled Actions cache tokens.
    assert wf["permissions"] == {"contents": "read"}
    assert wf.get("cache-mode") == "none"

    assert set(wf["jobs"].keys()) == {"deploy-production"}
    job = wf["jobs"]["deploy-production"]
    assert job["runs-on"] == "ubuntu-24.04"
    assert job["timeout-minutes"] >= 60
    assert job["permissions"] == {
        "contents": "read",
        "id-token": "write",
        "actions": "write",
    }
    assert "cache-mode" not in job


def test_deploy_prod_workflow_pins_actions_matches_gcloud_version_and_forbids_injection() -> None:
    wf = _load_yaml(DEPLOY_WORKFLOW)
    sec_wf = _load_yaml(SECURITY_WORKFLOW)
    steps = wf["jobs"]["deploy-production"]["steps"]

    # Checkout must pin canonical main inside a child directory (`repo`) so
    # google-github-actions/auth's $GITHUB_WORKSPACE/gha-creds-*.json stays
    # strictly outside the frozen git worktree.
    job = wf["jobs"]["deploy-production"]
    assert job["defaults"] == {"run": {"working-directory": "repo"}}
    checkouts = [s for s in steps if s.get("uses", "").startswith("actions/checkout@")]
    assert len(checkouts) == 1
    assert checkouts[0]["with"] == {
        "ref": "main",
        "path": "repo",
        "fetch-depth": 0,
        "persist-credentials": False,
    }

    # Every non-actions/* action and setup-python must be pinned to a full 40-char commit SHA.
    for step in steps:
        uses = step.get("uses", "")
        if not uses:
            continue
        if uses.startswith(("google-github-actions/", "actions/setup-python@")):
            assert PINNED_SHA_RE.fullmatch(uses), f"Action must be pinned to 40-char SHA: {uses}"
        assert not uses.startswith("actions/cache"), "Production deploy must not use Actions cache"

    # setup-gcloud commit SHA and version must match security.yml's audited baseline.
    sec_gcloud_steps = [
        s
        for s in sec_wf["jobs"]["web-upload-context"]["steps"]
        if s.get("uses", "").startswith("google-github-actions/setup-gcloud@")
    ]
    assert len(sec_gcloud_steps) == 1
    deploy_gcloud_steps = [
        s for s in steps if s.get("uses", "").startswith("google-github-actions/setup-gcloud@")
    ]
    assert len(deploy_gcloud_steps) == 1
    assert deploy_gcloud_steps[0]["uses"] == sec_gcloud_steps[0]["uses"]
    assert deploy_gcloud_steps[0]["with"]["version"] == sec_gcloud_steps[0]["with"]["version"]
    assert deploy_gcloud_steps[0]["with"]["project_id"] == "perfect-period-305406"

    # google-github-actions/auth must use keyless WIF (never credentials_json)
    # and execute before setup-gcloud.
    auth_indices = [
        idx
        for idx, s in enumerate(steps)
        if s.get("uses", "").startswith("google-github-actions/auth@")
    ]
    gcloud_indices = [
        idx
        for idx, s in enumerate(steps)
        if s.get("uses", "").startswith("google-github-actions/setup-gcloud@")
    ]
    assert len(auth_indices) == 1
    assert auth_indices[0] < gcloud_indices[0]
    auth_with = steps[auth_indices[0]]["with"]
    assert auth_with["project_id"] == "perfect-period-305406"
    expected_wif_secret = "${{ secrets.GCP_WORKLOAD_IDENTITY_PROVIDER }}"
    assert auth_with["workload_identity_provider"] == expected_wif_secret
    assert auth_with["service_account"] == "${{ secrets.GCP_DEPLOY_SERVICE_ACCOUNT }}"
    assert "credentials_json" not in auth_with

    # Pre-auth guard must execute BEFORE google-github-actions/auth and verify main + 40-hex SHA.
    pre_auth_runs = "\n".join(s.get("run", "") for s in steps[: auth_indices[0]])
    assert "refs/heads/main" in pre_auth_runs
    assert "^[0-9a-f]{40}$" in pre_auth_runs
    assert "refs/remotes/origin/main" in pre_auth_runs

    # Zero direct ${{ inputs.* }} interpolation inside run: shell scripts (prevents injection).
    for step in steps:
        run_block = step.get("run", "")
        assert "${{ inputs." not in run_block, (
            f"Step {step.get('name')!r} must pass inputs via env:, not inline in run:"
        )
        assert "${{ github.event.inputs." not in run_block

    # Post-auth verification must fail fast if anything dirtied the frozen checkout.
    post_auth_before_deploy = "\n".join(s.get("run", "") for s in steps[auth_indices[0] + 1 : -1])
    assert "git status --porcelain --untracked-files=all" in post_auth_before_deploy

    # Final step runs canonical scripts/deploy-prod.sh with EXPECTED_SHA and GH_TOKEN.
    deploy_step = steps[-1]
    assert 'bash scripts/deploy-prod.sh "${EXPECTED_SHA}"' in deploy_step["run"]
    assert deploy_step["env"]["EXPECTED_SHA"] == "${{ inputs.expected_sha }}"
    assert deploy_step["env"]["GH_TOKEN"] == "${{ github.token }}"
    assert (
        deploy_step["env"]["CASEOPS_PROBE_VERTEX_DRAFTING"]
        == "${{ inputs.probe_vertex_gemini_drafting }}"
    )
    assert (
        deploy_step["env"]["CASEOPS_PROBE_VERTEX_FALLBACK"]
        == "${{ inputs.probe_vertex_gemini_fallback }}"
    )
    assert (
        deploy_step["env"]["CASEOPS_RUN_MISSING_HC_INGEST"]
        == "${{ inputs.run_missing_hc_ingest }}"
    )
    assert (
        deploy_step["env"]["CASEOPS_RUN_S3_METADATA_GRAPH_SYNC"]
        == "${{ inputs.run_s3_metadata_graph_sync }}"
    )
    assert (
        deploy_step["env"]["CASEOPS_RUN_JUDGMENT_CRAWLER_BACKFILL"]
        == "${{ inputs.run_judgment_crawler_backfill }}"
    )
    assert (
        deploy_step["env"]["CASEOPS_RUN_CORPUS_S3_SYNC_NOW"]
        == "${{ inputs.run_corpus_s3_sync_now }}"
    )
    assert (
        deploy_step["env"]["CASEOPS_RUN_QA_BOT_CLEANUP"]
        == "${{ inputs.run_qa_bot_cleanup }}"
    )
    assert (
        deploy_step["env"]["CASEOPS_RUN_TEST_LEGAL_SYNTHETIC_CLEANUP"]
        == "${{ inputs.run_test_legal_synthetic_cleanup }}"
    )
    triggers = wf.get("on", wf.get(True))
    inputs = triggers["workflow_dispatch"]["inputs"]
    assert inputs["probe_vertex_gemini_drafting"]["default"] is False
    assert inputs["probe_vertex_gemini_drafting"]["type"] == "boolean"
    assert inputs["probe_vertex_gemini_fallback"]["default"] is False
    assert inputs["probe_vertex_gemini_fallback"]["type"] == "boolean"
    assert inputs["run_missing_hc_ingest"]["default"] is False
    assert inputs["run_missing_hc_ingest"]["type"] == "boolean"
    assert inputs["run_s3_metadata_graph_sync"]["default"] is False
    assert inputs["run_s3_metadata_graph_sync"]["type"] == "boolean"
    assert inputs["run_judgment_crawler_backfill"]["default"] is False
    assert inputs["run_judgment_crawler_backfill"]["type"] == "boolean"
    assert inputs["run_corpus_s3_sync_now"]["default"] is False
    assert inputs["run_corpus_s3_sync_now"]["type"] == "boolean"
    assert inputs["run_qa_bot_cleanup"]["default"] is False
    assert inputs["run_qa_bot_cleanup"]["type"] == "boolean"
    assert inputs["run_test_legal_synthetic_cleanup"]["default"] is False
    assert inputs["run_test_legal_synthetic_cleanup"]["type"] == "boolean"


def test_wif_bootstrap_script_syntax_strict_condition_and_no_static_keys() -> None:
    text = WIF_SETUP_SCRIPT.read_text(encoding="utf-8")

    # Valid bash syntax.
    checked = subprocess.run(
        ["bash", "-n", str(WIF_SETUP_SCRIPT)],
        capture_output=True,
        text=True,
        check=False,
    )
    assert checked.returncode == 0, checked.stderr

    # Strict OIDC provider condition locks impersonation to repo + main + exact deploy-prod.yml.
    assert "assertion.repository == '${GITHUB_REPO}'" in text
    assert "assertion.ref == 'refs/heads/main'" in text
    assert (
        "assertion.job_workflow_ref == '${GITHUB_REPO}/${WORKFLOW_PATH}@refs/heads/main'" in text
    )
    assert 'PROJECT="perfect-period-305406"' in text
    assert 'GITHUB_REPO="mishrasanjeev/caseops"' in text
    assert 'WORKFLOW_PATH=".github/workflows/deploy-prod.yml"' in text

    # Never mints static JSON service-account keys in executable commands.
    executable_text = "\n".join(
        line for line in text.splitlines() if not line.lstrip().startswith("#")
    )
    assert not re.search(r"\bkeys\s+create\b", executable_text)
    assert "credentials_json" not in executable_text
