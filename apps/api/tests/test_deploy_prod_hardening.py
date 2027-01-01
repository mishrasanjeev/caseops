from __future__ import annotations

import ast
import fnmatch
import hashlib
import importlib.util
import json
import os
import re
import shlex
import shutil
import socket
import subprocess
import sys
import time
import tomllib
from datetime import UTC, datetime, timedelta
from functools import cache
from itertools import pairwise
from pathlib import Path

import pytest
import yaml

REPO_ROOT = Path(__file__).resolve().parents[3]


def _read_repo_text(relative_path: str) -> str:
    return (REPO_ROOT / relative_path).read_text(encoding="utf-8")


def _main_refresh_ordinal(phase: str) -> int:
    phases = [
        shlex.split(line)[1]
        for line in _read_repo_text("scripts/deploy-prod.sh").splitlines()
        if line.startswith("assert_current_main ")
    ]
    assert phases.count(phase) == 1, f"Missing or duplicated main fence: {phase}"
    return phases.index(phase) + 1


def test_shell_scripts_are_checked_out_with_lf_line_endings() -> None:
    attributes = _read_repo_text(".gitattributes").splitlines()

    assert "*.sh text eol=lf" in attributes


def test_test_tools_require_explicit_current_source_entrypoint(tmp_path: Path) -> None:
    lines = _read_repo_text("scripts/docker-test-tools.Dockerfile").splitlines()
    entrypoint = json.loads(next(line.removeprefix("ENTRYPOINT ") for line in lines
                                 if line.startswith("ENTRYPOINT ")))
    message = "Test tools require an explicit --entrypoint and a current-source runner."
    assert entrypoint == ["python", "-c", f"raise SystemExit({message!r})"]
    assert "CMD []" in lines
    result = subprocess.run(
        [sys.executable, *entrypoint[1:], "tests/test_deploy_prod_hardening.py"],
        cwd=tmp_path, capture_output=True, text=True, timeout=5, check=False,
    )
    assert result.returncode == 1
    assert message in result.stderr
    assert list(tmp_path.iterdir()) == []


def test_web_gcloudignore_blocks_local_build_artifacts() -> None:
    """Regression for the 2026-06-26 Windows deploy archive failure.

    Docker's .dockerignore is applied after gcloud has already staged
    the source archive. The web Cloud Build context needs its own
    .gcloudignore so local node_modules/.next never get uploaded.
    """
    ignore_text = _read_repo_text("apps/web/.gcloudignore")

    required_patterns = {
        "node_modules/",
        ".next/",
        ".env.local",
        ".env*.local",
        "tsconfig.tsbuildinfo",
        "test-results/",
        "playwright-report/",
    }
    for pattern in required_patterns:
        assert pattern in ignore_text


def test_local_playwright_api_negotiates_connection_close() -> None:
    config = _read_repo_text("playwright.app.config.ts")
    cost_spec = _read_repo_text("tests/e2e/iplf-039f-cost-items-2026-08-21.spec.ts")

    assert config.count("--header Connection:close") == 2
    assert "--timeout-keep-alive 0" not in config
    assert "BOOTSTRAP_TRANSPORT_ATTEMPTS" not in cost_spec
    assert "isConnectionReset" not in cost_spec


def test_uvicorn_connection_close_is_advertised_and_body_completes(tmp_path: Path) -> None:
    app_path = tmp_path / "connection_close_app.py"
    app_path.write_text(
        """async def app(scope, receive, send):
    assert scope[\"type\"] == \"http\"
    assert (b\"x-caseops-automated-test\", b\"no-paid-providers\") in scope[\"headers\"]
    await send({
        \"type\": \"http.response.start\",
        \"status\": 200,
        \"headers\": [(b\"content-length\", b\"10\")],
    })
    await send({\"type\": \"http.response.body\", \"body\": b\"caseops-ok\"})
""",
        encoding="utf-8",
    )
    with socket.socket() as reserved:
        reserved.bind(("127.0.0.1", 0))
        port = reserved.getsockname()[1]

    server = subprocess.Popen(
        [
            sys.executable,
            "-m",
            "uvicorn",
            "connection_close_app:app",
            "--host",
            "127.0.0.1",
            "--port",
            str(port),
            "--header",
            "Connection:close",
            "--app-dir",
            str(tmp_path),
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        text=True,
    )
    try:
        response = b""
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            if server.poll() is not None:
                pytest.fail(f"Uvicorn exited before serving: {server.stderr.read()}")
            try:
                with socket.create_connection(("127.0.0.1", port), timeout=1) as client:
                    client.settimeout(2)
                    client.sendall(
                        b"GET / HTTP/1.1\r\nHost: 127.0.0.1\r\n"
                        b"X-CaseOps-Automated-Test: no-paid-providers\r\n"
                        b"Connection: keep-alive\r\n\r\n"
                    )
                    while chunk := client.recv(4096):
                        response += chunk
                break
            except (ConnectionRefusedError, TimeoutError):
                response = b""
                time.sleep(0.05)
        else:
            pytest.fail("Uvicorn did not complete a loopback response in time")

        headers, body = response.split(b"\r\n\r\n", maxsplit=1)
        assert b"\r\nconnection: close\r\n" in headers.lower() + b"\r\n"
        assert body == b"caseops-ok"
    finally:
        server.terminate()
        try:
            server.wait(timeout=5)
        except subprocess.TimeoutExpired:
            server.kill()
            server.wait(timeout=5)


def test_production_deploy_seeds_verified_statutes_before_routing_traffic() -> None:
    deploy = _read_repo_text("scripts/deploy-prod.sh")

    seed_update = 'gcloud run jobs "${STATUTE_SEED_ACTION}" "${STATUTE_SEED_JOB}"'
    seed_execute = 'gcloud run jobs execute "${STATUTE_SEED_JOB}"'
    api_deploy = "gcloud run deploy caseops-api"
    assert "caseops_api.scripts.seed_statutes" in deploy
    assert "STATUTE_SEED_JOB=caseops-seed-statutes" in deploy
    assert '--image "${API_IMMUTABLE_IMAGE}"' in deploy
    assert seed_update in deploy
    assert seed_execute in deploy
    assert deploy.index(seed_update) < deploy.index(seed_execute) < deploy.index(api_deploy)


def test_production_deploy_materializes_legacy_hearings_before_qa() -> None:
    deploy = _read_repo_text("scripts/deploy-prod.sh")

    backfill_update = 'gcloud run jobs "${HEARING_BACKFILL_ACTION}" "${HEARING_BACKFILL_JOB}"'
    backfill_execute = 'gcloud run jobs execute "${HEARING_BACKFILL_JOB}"'
    assert "caseops_api.scripts.backfill_next_hearings" in deploy
    assert "HEARING_BACKFILL_JOB=caseops-backfill-next-hearings" in deploy
    assert deploy.index(backfill_update) < deploy.index(backfill_execute)
    assert deploy.index(backfill_execute) < deploy.index("gcloud run deploy caseops-api")
    assert deploy.index(backfill_execute) < deploy.index("gh workflow run prod-verify.yml")


def test_production_deploy_owns_indian_kanoon_activation_without_manual_data_entry() -> None:
    deploy = _read_repo_text("scripts/deploy-prod.sh")

    seed_update = (
        'gcloud run jobs "${INDIAN_KANOON_COST_SEED_ACTION}" "${INDIAN_KANOON_COST_SEED_JOB}"'
    )
    seed_execute = 'gcloud run jobs execute "${INDIAN_KANOON_COST_SEED_JOB}"'
    api_deploy = "gcloud run deploy caseops-api"
    assert "caseops_api.scripts.seed_indian_kanoon_costs" in deploy
    assert "INDIAN_KANOON_COST_SEED_JOB=caseops-seed-indian-kanoon-costs" in deploy
    assert deploy.index(seed_update) < deploy.index(seed_execute) < deploy.index(api_deploy)
    assert "CASEOPS_INDIAN_KANOON_API_TOKEN=${INDIAN_KANOON_API_TOKEN_SECRET}:latest" in deploy
    assert "CASEOPS_INDIAN_KANOON_ENABLED=true" in deploy
    assert '--update-env-vars "^|^CASEOPS_RELEASE_SHA=${HEAD_SHA}|' in deploy
    assert "|CASEOPS_INDIAN_KANOON_PERMITTED_USES=${INDIAN_KANOON_PERMITTED_USES}|" in deploy
    assert 'env.get("CASEOPS_INDIAN_KANOON_API_TOKEN")' in deploy
    assert "expected_indian_kanoon_env" in deploy
    assert 'INDIAN_KANOON_TERMS_OWNER="Orchestrum Technologies LLP"' in deploy
    assert "INDIAN_KANOON_API_TOKEN_SECRET=caseops-indian-kanoon-api-token" in deploy


def test_production_deploy_binds_ocr_and_translation_providers_with_readback() -> None:
    deploy = _read_repo_text("scripts/deploy-prod.sh")

    assert "SARVAM_API_KEY_SECRET=caseops-sarvam-api-key" in deploy
    assert "GOOGLE_TRANSLATION_LOCATION=us-central1" in deploy
    assert ",CASEOPS_SARVAM_API_KEY=${SARVAM_API_KEY_SECRET}:latest" in deploy
    assert (
        "|CASEOPS_SARVAM_DOCUMENT_AI_ENABLED=true|CASEOPS_GOOGLE_TRANSLATION_ENABLED=true"
        "|CASEOPS_GOOGLE_TRANSLATION_LOCATION=${GOOGLE_TRANSLATION_LOCATION}"
    ) in deploy
    assert 'env.get("CASEOPS_SARVAM_API_KEY")' in deploy
    assert "expected_document_rendition_env" in deploy
    # The secret is checked before any image build or migration.
    preflight = deploy.index("--- read-only OCR provider secret preflight ---")
    assert preflight < deploy.index("--- 1/6 build images (parallel) ---")

    inventory = json.loads(_read_repo_text("infra/cloudrun/scheduler-inventory.json"))
    job = next(
        row["bootstrap"] for row in inventory["jobs"]
        if row["run_job_name"] == "caseops-document-processing"
    )
    assert job["secrets"]["CASEOPS_SARVAM_API_KEY"] == "caseops-sarvam-api-key:latest"
    assert job["environment"]["CASEOPS_SARVAM_DOCUMENT_AI_ENABLED"] == "true"
    assert job["environment"]["CASEOPS_GOOGLE_TRANSLATION_ENABLED"] == "true"
    assert job["environment"]["CASEOPS_GOOGLE_TRANSLATION_LOCATION"] == "us-central1"
    # Google falls back to the project id; both targets set it.
    assert job["environment"]["CASEOPS_GCP_PROJECT_ID"] == "perfect-period-305406"


def test_production_deploy_pins_gemini_and_removes_openai_secret() -> None:
    deploy = _read_repo_text("scripts/deploy-prod.sh")

    assert "LLM_PROVIDER=gemini" in deploy
    assert "LLM_MODEL=gemini-3.8-flash" in deploy
    assert "LLM_RECOMMENDATIONS_MODEL=gemini-3.8-flash" in deploy
    assert 'LLM_GEMINI_PROJECT="${PROJECT}"' in deploy
    assert "LLM_GEMINI_LOCATION=global" in deploy
    assert "GEMINI_API_KEY_SECRET=caseops-gemini-api-key" in deploy
    assert "LLM_API_KEY_SECRET=caseops-openai-api-key" not in deploy
    assert 'API_REMOVE_SECRETS="CASEOPS_LLM_API_KEY,CASEOPS_OPENAI_API_KEY"' in deploy
    assert '--remove-secrets "${API_REMOVE_SECRETS}"' in deploy
    assert "CASEOPS_LLM_PROVIDER=${LLM_PROVIDER}" in deploy
    assert "CASEOPS_LLM_MODEL=${LLM_MODEL}" in deploy
    assert "CASEOPS_LLM_MODEL_RECOMMENDATIONS=${LLM_RECOMMENDATIONS_MODEL}" in deploy
    assert "CASEOPS_LLM_GEMINI_PROJECT=${LLM_GEMINI_PROJECT}" in deploy
    assert "CASEOPS_LLM_GEMINI_LOCATION=${LLM_GEMINI_LOCATION}" in deploy
    assert "CASEOPS_LLM_FALLBACK_ENABLED=false" in deploy
    assert '"CASEOPS_LLM_PROVIDER": "gemini"' in deploy
    assert '"CASEOPS_LLM_MODEL": "gemini-3.8-flash"' in deploy
    assert '"CASEOPS_LLM_MODEL_RECOMMENDATIONS": "gemini-3.8-flash"' in deploy
    assert '"CASEOPS_LLM_GEMINI_PROJECT": "perfect-period-305406"' in deploy
    assert '"CASEOPS_LLM_GEMINI_LOCATION": "global"' in deploy
    assert 'env.get("CASEOPS_LLM_GEMINI_API_KEY")' in deploy
    assert 'ref_name == "caseops-openai-api-key"' in deploy


def test_production_definitions_block_paid_providers_for_test_tenants() -> None:
    blocked_slugs = "caseops-qa;caseops-ip-qa;test-legal"
    inventory = json.loads(_read_repo_text("infra/cloudrun/scheduler-inventory.json"))
    poll_job = next(
        job for job in inventory["jobs"] if job["run_job_name"] == "caseops-case-tracking-poll"
    )
    deploy = _read_repo_text("scripts/deploy-prod.sh")

    # The inventory bootstrap contract is the only definition of the poll job,
    # and scheduler_inventory.py verifies it against the live job every release.
    assert (
        poll_job["bootstrap"]["environment"]["CASEOPS_PAID_PROVIDER_BLOCKED_COMPANY_SLUGS"]
        == blocked_slugs
    )
    assert f'PAID_PROVIDER_BLOCKED_COMPANY_SLUGS="{blocked_slugs}"' in deploy
    assert (
        "CASEOPS_PAID_PROVIDER_BLOCKED_COMPANY_SLUGS="
        "${PAID_PROVIDER_BLOCKED_COMPANY_SLUGS}" in deploy
    )
    assert 'env.get("CASEOPS_PAID_PROVIDER_BLOCKED_COMPANY_SLUGS")' in deploy


def test_live_provider_probe_is_nonbillable_and_excluded_from_regular_e2e() -> None:
    config = _read_repo_text("playwright.provider-nonbillable-live.config.ts")
    regular_config = _read_repo_text("playwright.config.ts")
    spec = _read_repo_text("tests/e2e/provider-nonbillable-live-2026-09-04-prod.spec.ts")

    assert "CASEOPS_ALLOW_LIVE_PROVIDER_READONLY_TESTS" in config
    assert "extraHTTPHeaders: noPaidProviderHeaders" in config
    assert "provider-nonbillable-live-2026-09-04-prod" in regular_config
    assert 'required("CASEOPS_EXPECTED_RELEASE_SHA")' in spec
    assert "`${API_BASE_URL}/api/build`" in spec
    assert "`${BASE_URL}/api/release-identity`" in spec
    assert "/api/admin/provider-operations/readiness" in spec
    assert "/api/authorities/providers/indian-kanoon/health" in spec
    assert "paid_provider_blocked_for_test" in spec
    assert "max_results" not in spec
    assert "bulk-refresh" not in spec


@pytest.mark.parametrize(
    "config_path",
    [
        "playwright.prod-ram.config.ts",
        "playwright.notice-prod.config.ts",
        "playwright.ip-a0-prod.config.ts",
        "playwright.ip-cost-prod.config.ts",
        "playwright.ip-guard-first-prod.config.ts",
    ],
)
def test_production_playwright_does_not_retain_authenticated_media(
    config_path: str,
) -> None:
    config = _read_repo_text(config_path)

    for setting in ('trace: "off"', 'screenshot: "off"', 'video: "off"'):
        assert setting in config
    assert "retain-on-failure" not in config
    assert "only-on-failure" not in config


def _assert_private_revocation_probe_inventory(spec: str, fixtures: str) -> None:
    retained_branch = spec.split('if (matter.status === "disposed") {', 1)[1].split(
        "    return;", 1
    )[0]
    first_run_disposal = spec.split(
        "await disposeFixture(page.request, cleanupState);", 1
    )[1]
    assert "await verifyRetainedPrivateRevocation(page, {" in retained_branch
    assert "headers, matter, filename, evidenceToken," in retained_branch
    assert "await verifyRetainedPrivateRevocation(page, {" in first_run_disposal
    assert "matter: await disposedSource.json(), filename, evidenceToken," in first_run_disposal

    # Both lifecycle branches must execute the same six negative retrieval probes.
    source_matrix = fixtures.split("for (const source of [", 1)[1].split(
        "  ]) {", 1
    )[0]
    assert [line.strip() for line in source_matrix.strip().splitlines()] == [
        '{ sourceType: "matter_document", query: evidenceToken },',
        '{ sourceType: "matter", query: matter.matter_code },',
    ]
    assert 'for (const endpoint of ["search", "autocomplete", "count"]) {' in fixtures
    assert "query: source.query, source_types: [source.sourceType]" in fixtures
    assert "scope_ids: { matter: [matter.id] }, limit: 10" in fixtures
    assert (
        "post(`${api}/api/private-retrieval/${endpoint}`, { headers, data: filters })"
    ) in fixtures
    assert (
        "await expectStatus(response, 200, `retained ${source.sourceType} revocation ${endpoint}`)"
    ) in fixtures
    assert (
        'if (endpoint === "count") expect(body).toMatchObject({ '
        "visible_match_count: 0, count_is_capped: false });"
    ) in fixtures
    assert "else expect(body.items).toEqual([]);" in fixtures

    for assurance in (
        "const headers = { ...input.headers, ...noPaidProviderHeaders };",
        'expect(matter.status).toBe("disposed");',
        'status: "disposed", is_active: false,',
        "updated_at: matter.updated_at,",
        'expect(answers.length, "retained evidence must contain an actual prior answer")'
        ".toBeGreaterThan(0);",
        'expect(matches.length, "a retired fixture needs retained answer evidence")'
        ".toBeGreaterThan(0);",
        'params: { title: `Ask \\u00b7 ${filename}`, limit: 100, offset: 0 },',
        'expect(body.has_more, "exact retained-session lookup must remain bounded").toBe(false);',
        'expect(body.has_more, "QA conversation must remain bounded").toBe(false);',
        'expect(answer.render_status).toBe("permission_changed");',
        "expect(answer.content).not.toContain(evidenceToken);",
        "expect(answer.citations).toEqual([]);",
        "expect(answer.proposed_actions).toEqual([]);",
        "assertRevokedTurns(body.items, evidenceToken);",
        "assertRevokedTurns((await exported.json()).turns, evidenceToken);",
        "for (const width of [1280, 360])",
        "for (const query of [filename, matter.matter_code])",
        'url.pathname === "/api/workspace-assistant/scope-options"',
        'url.searchParams.get("q") === query',
        'headerValue("X-CaseOps-Automated-Test")).toBe("no-paid-providers")',
        "expect((await response.json()).items).toEqual([]);",
        "for (const label of [filename, matter.title])",
        "name: `Add ${label}`, exact: true })).toHaveCount(0);",
        "expect(final).toEqual(initial);",
    ):
        assert assurance in fixtures, assurance
    assert "/lifecycle/status" not in fixtures
    for method in ("patch", "put", "delete"):
        assert f"page.request.{method}(" not in fixtures


def test_private_retrieval_production_acceptance_is_exact_and_release_owned() -> None:
    config = _read_repo_text("playwright.prod-ram.config.ts")
    workflow = _read_repo_text(".github/workflows/prod-verify.yml")
    deploy = _read_repo_text("scripts/deploy-prod.sh")
    bootstrap = _read_repo_text("apps/api/src/caseops_api/scripts/bootstrap_ip_production_qa.py")
    spec = _read_repo_text("tests/e2e/iplf-066b-private-retrieval-2026-08-31-prod.spec.ts")
    fixtures = _read_repo_text("tests/e2e/support/private-release-fixtures.ts")

    assert config.count("iplf-066b-private-retrieval-2026-08-31-prod") == 2
    assert "playwright.prod-ram.config.ts" in workflow
    assert 'required("CASEOPS_EXPECTED_RELEASE_SHA")' in spec
    assert 'required("CASEOPS_IP_QA_PASSWORD")' in spec
    assert "`${API}/api/build`" in spec
    assert "`${WEB}/api/release-identity`" in spec
    _assert_private_revocation_probe_inventory(spec, fixtures)
    assert 'source_types: ["matter"]' in spec
    assert 'source_types: ["matter_document"]' in spec
    assert "expect(source.description).toBe(whitespaceDescription);" in spec
    assert "expect(projectedMatters[0].content).toBe(canonicalContent);" in spec
    assert 'createHash("sha256").update(canonicalContent).digest("hex")' in spec
    assert "expect(beforeItems[0].content).toContain(evidenceToken);" in spec
    assert "expect((await after.json()).items).toEqual([]);" in spec
    assert "expect((await revokedMatter.json()).items).toEqual([]);" in spec
    assert "/lifecycle/status" in spec
    assert "expected_updated_at: current.updated_at" in spec
    assert "This answer is hidden because access" in spec
    assert "spawnSync" not in spec
    assert "DATABASE_URL" not in spec
    assert '_required_env("CASEOPS_QA_RELEASE_SHA")' in bootstrap
    assert "fixture_pattern = re.compile" in bootstrap
    assert 'candidate.status == "active"' in bootstrap
    assert 'candidate.status not in {"closed", "disposed"}' in bootstrap
    assert "max(iterations.values(), default=0) + 1" in bootstrap
    assert '--update-env-vars "CASEOPS_QA_RELEASE_SHA=${HEAD_SHA}"' in deploy
    assert deploy.index("run deploy caseops-web") < deploy.index(
        "run jobs execute caseops-ip-qa-bootstrap"
    )
    assert deploy.index("run jobs execute caseops-ip-qa-bootstrap") < deploy.index(
        "gh workflow run prod-verify.yml"
    )


@pytest.mark.parametrize(
    "missing",
    [
        '{ sourceType: "matter_document", query: evidenceToken },',
        '{ sourceType: "matter", query: matter.matter_code },',
        '"search", ',
        '"autocomplete", ',
        ', "count"',
        "source_types: [source.sourceType]",
        "scope_ids: { matter: [matter.id] }",
        "{ headers, data: filters }",
        (
            "await expectStatus(response, 200, "
            + "`retained ${source.sourceType} revocation ${endpoint}`);"
        ),
        "visible_match_count: 0",
        "count_is_capped: false",
        "else expect(body.items).toEqual([]);",
        "...noPaidProviderHeaders",
        'expect(matter.status).toBe("disposed");',
        'is_active: false',
        "updated_at: matter.updated_at",
        (
            'expect(answers.length, "retained evidence must contain an actual prior answer")'
            + ".toBeGreaterThan(0);"
        ),
        (
            'expect(matches.length, "a retired fixture needs retained answer evidence")'
            + ".toBeGreaterThan(0);"
        ),
        'params: { title: `Ask \\u00b7 ${filename}`, limit: 100, offset: 0 },',
        'expect(body.has_more, "exact retained-session lookup must remain bounded").toBe(false);',
        'expect(body.has_more, "QA conversation must remain bounded").toBe(false);',
        'expect(answer.render_status).toBe("permission_changed");',
        "expect(answer.content).not.toContain(evidenceToken);",
        "expect(answer.citations).toEqual([]);",
        "expect(answer.proposed_actions).toEqual([]);",
        "assertRevokedTurns(body.items, evidenceToken);",
        "assertRevokedTurns((await exported.json()).turns, evidenceToken);",
        "for (const width of [1280, 360])",
        "for (const query of [filename, matter.matter_code])",
        'url.pathname === "/api/workspace-assistant/scope-options"',
        'url.searchParams.get("q") === query',
        'headerValue("X-CaseOps-Automated-Test")).toBe("no-paid-providers")',
        "expect((await response.json()).items).toEqual([]);",
        "for (const label of [filename, matter.title])",
        "name: `Add ${label}`, exact: true })).toHaveCount(0);",
        "expect(final).toEqual(initial);",
    ],
)
def test_private_revocation_contract_rejects_missing_probe_or_assurance(missing: str) -> None:
    spec = _read_repo_text("tests/e2e/iplf-066b-private-retrieval-2026-08-31-prod.spec.ts")
    fixtures = _read_repo_text("tests/e2e/support/private-release-fixtures.ts")
    assert missing in fixtures
    with pytest.raises(AssertionError):
        _assert_private_revocation_probe_inventory(spec, fixtures.replace(missing, "", 1))


@pytest.mark.parametrize("branch", ["retained", "first-run"])
def test_private_revocation_contract_rejects_an_unprobed_lifecycle_branch(branch: str) -> None:
    spec = _read_repo_text("tests/e2e/iplf-066b-private-retrieval-2026-08-31-prod.spec.ts")
    fixtures = _read_repo_text("tests/e2e/support/private-release-fixtures.ts")
    call = "await verifyRetainedPrivateRevocation(page, {"
    before, retained, first_run = spec.split(call)
    if branch == "retained":
        changed = before + "await omittedRevocation(page, {" + retained + call + first_run
    else:
        changed = before + call + retained + "await omittedRevocation(page, {" + first_run
    with pytest.raises(AssertionError):
        _assert_private_revocation_probe_inventory(changed, fixtures)


def test_a0_production_acceptance_is_an_isolated_verify_only_gate() -> None:
    import yaml

    workflow = _read_repo_text(".github/workflows/prod-verify.yml")
    config = _read_repo_text("playwright.ip-a0-prod.config.ts")
    app_config = _read_repo_text("playwright.app.config.ts")
    root_config = _read_repo_text("playwright.config.ts")
    broad_config = _read_repo_text("playwright.prod-ram.config.ts")
    spec = _read_repo_text("tests/e2e/iplf-027b-a0-quiescence-2026-08-14-prod.spec.ts")

    parsed = yaml.safe_load(workflow)
    shard_steps = parsed["jobs"]["prod-playwright-shards"]["steps"]
    by_name = {step.get("name"): step for step in shard_steps}
    a0 = by_name["Run IPLF-027B A0 quiescence acceptance"]
    assert "always() && !cancelled()" in a0["if"]
    assert "matrix.suite == 'supporting'" in a0["if"]
    assert "steps.prod-playwright-prerequisites.outputs.ready == 'true'" in a0["if"]
    assert "inputs.run_historical_a0_gate == true" in a0["if"]
    assert a0["env"]["CASEOPS_IP_A0_PROD_MODE"] == "verify"
    assert "--config=playwright.ip-a0-prod.config.ts" in a0["run"]
    assert shard_steps.index(a0) < shard_steps.index(
        by_name["Run prod-Playwright suite (notice module)"]
    )
    assert "testMatch: /iplf-027b-a0-quiescence-2026-08-14-prod\\.spec\\.ts$/" in config
    assert "testIgnore: /iplf-027b-a0-quiescence-2026-08-14-prod\\.spec\\.ts$/" in app_config
    assert "/iplf-027b-a0-quiescence-2026-08-14-prod\\.spec\\.ts$/" in root_config
    assert "iplf-027b-a0-quiescence-2026-08-14-prod" not in broad_config
    assert 'process.env.CASEOPS_IP_A0_PROD_MODE ?? "verify"' in spec
    assert 'const PROD_BASE_URL = "https://caseops.ai"' in spec
    assert 'const PROD_API_BASE_URL = "https://api.caseops.ai"' in spec
    assert 'const IP_QA_SLUG = "caseops-ip-qa"' in spec
    assert 'const IP_QA_EMAIL = "ip-qa-bot@caseops.ai"' in spec
    assert "process.env.PROD_BASE_URL" not in spec
    assert "process.env.PROD_API_BASE_URL" not in spec
    assert 'required("CASEOPS_EXPECTED_RELEASE_SHA")' in spec
    assert "`${PROD_API_BASE_URL}/api/build`" in spec
    assert "`${PROD_BASE_URL}/api/release-identity`" in spec
    assert spec.count("await expectQuiesced(") == 3
    assert spec.count("newContext({ maxRedirects: 0 })") == 2
    test_body = spec.rsplit(
        'test("IPLF-027B A0 production quiescence and legal-deadline continuity"',
        maxsplit=1,
    )[1]
    assert (
        test_body.index("assertCanonicalProductionOrigins();")
        < test_body.index("newContext({ maxRedirects: 0 })")
        < test_body.index("assertExactRelease(api)")
    )
    for endpoint in (
        "/api/ip/deadline-rules",
        "/activate",
        "/transition",
        "/api/ip/dockets/${docket.id}/deadlines",
        "/deadlines/${proposed.id}/confirm",
        "/deadlines/${proposed.id}/recalculate",
        "/deadlines/${confirmed.id}/override",
        "/deadlines/${overridden.id}/complete",
    ):
        assert endpoint in spec
    assert "caseops-ip-qa-password --project perfect-period-305406" in spec
    assert "$LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace" in spec
    assert "Remove-Item Env:CASEOPS_IP_QA_PASSWORD" in spec
    assert "isReservedPreparationAdmin" in spec
    assert 'user.role === "admin"' in spec
    assert "iplf-027b-a0-(?:reviewer|legal-approver)-" in spec
    assert "@example\\.com$" in spec
    assert spec.index("await reconcilePreparationAdmins") < spec.index(
        "if (calendar && rule && selected)"
    )
    assert 'right_kind: "trademark"' in spec
    assert 'right_kind: "patent"' in spec
    assert "await reconcilePriorSyntheticMatters" in spec
    assert "/api/matters/${matterId}/lifecycle/status" in spec
    assert "expected_from_status: current.status" in spec
    assert "notification_intent_ids: []" in spec
    verify_body = spec.split("async function verifyQuiescenceAndDeadlineWriters", maxsplit=1)[
        1
    ].split("/**\n * One-time fixture preparation", maxsplit=1)[0]
    assert verify_body.index("createFreshMatter") < verify_body.index("try {")
    assert (
        verify_body.index("persistedRecalculation")
        < verify_body.index("finally {")
        < verify_body.index("disposeSyntheticMatter")
    )
    assert "test.skip" not in spec
    a0_step = workflow.split("Run IPLF-027B A0 quiescence acceptance", maxsplit=1)[1].split(
        "Run prod-Playwright suite (notice module)", maxsplit=1
    )[0]
    assert "timeout-minutes: 5" in a0_step
    assert "PROD_BASE_URL:" not in a0_step
    assert "PROD_API_BASE_URL:" not in a0_step
    assert "CASEOPS_IP_QA_EMAIL:" not in a0_step
    assert "CASEOPS_IP_QA_SLUG:" not in a0_step


def test_renewal_production_acceptance_is_exact_release_and_fail_closed() -> None:
    workflow = _read_repo_text(".github/workflows/prod-verify.yml")
    config = _read_repo_text("playwright.ip-renewal-prod.config.ts")
    broad_config = _read_repo_text("playwright.prod-ram.config.ts")
    spec = _read_repo_text("tests/e2e/iplf-037b-renewal-2026-08-22-prod.spec.ts")

    assert "Run IPLF-037B renewal acceptance" in workflow
    assert "Check IPLF-037B renewal acceptance configuration" in workflow
    assert "playwright.ip-renewal-prod.config.ts" in workflow
    assert 'required("CASEOPS_EXPECTED_RELEASE_SHA")' in spec
    assert 'required("CASEOPS_IP_QA_PASSWORD")' in spec
    for fixture_id in (
        "CASEOPS_IP_RENEWAL_CALENDAR_VERSION_ID",
        "CASEOPS_IP_RENEWAL_RULE_VERSION_ID",
        "CASEOPS_IP_RENEWAL_GRACE_RULE_VERSION_ID",
        "CASEOPS_IP_RENEWAL_NEXT_TERM_RULE_VERSION_ID",
    ):
        assert fixture_id in workflow
        assert fixture_id in spec
    assert 'if [[ "$configured" -eq 0 ]]' in workflow
    assert 'elif [[ "$configured" -ne 4 ]]' in workflow
    assert "the external legal-governance activation blocker remains open" in workflow
    assert "steps.renewal-prerequisites.outputs.configured == 'true'" in workflow
    assert 'const WEB = "https://caseops.ai"' in spec
    assert 'const API = "https://api.caseops.ai"' in spec
    assert 'const SLUG = "caseops-ip-qa"' in spec
    assert "process.env.PROD_BASE_URL" not in spec
    assert "process.env.PROD_API_BASE_URL" not in spec
    assert "cleanup refuses non-reserved Matter shapes" in spec
    assert "await disposeMatter(matter)" in spec
    assert "await deactivateSupervisor()" in spec
    assert 'trace: "off"' in config
    assert 'screenshot: "off"' in config
    assert 'video: "off"' in config
    assert "iplf-037b-renewal-2026-08-22-prod" not in broad_config


def test_guard_first_production_acceptance_is_isolated_and_recoverable() -> None:
    root_config = _read_repo_text("playwright.config.ts")
    config = _read_repo_text("playwright.ip-guard-first-prod.config.ts")
    spec = _read_repo_text("tests/e2e/iplf-039c-guard-first-2026-08-16-prod.spec.ts")
    plan = _read_repo_text(
        "docs/ip-implementation/evidence/m3/IPLF-039C/"
        "guard-first-production-acceptance-plan-2026-08-16.md"
    )

    guard_pattern = "/iplf-039c-guard-first-2026-08-16-prod\\.spec\\.ts$/"
    assert guard_pattern in root_config
    assert f"testMatch: {guard_pattern}" in config
    assert "retries: 0" in config
    for setting in ('trace: "off"', 'screenshot: "off"', 'video: "off"'):
        assert setting in config

    assert 'required("CASEOPS_IP_GUARD_RUN_ID")' in spec
    assert 'required("CASEOPS_EXPECTED_RELEASE_SHA")' in spec
    assert 'required("CASEOPS_IP_GUARD_QA_ACK")' in spec
    assert 'const PROD_BASE_URL = "https://caseops.ai"' in spec
    assert 'const PROD_API_BASE_URL = "https://api.caseops.ai"' in spec
    assert "process.env.PROD_BASE_URL" not in spec
    assert "process.env.PROD_API_BASE_URL" not in spec
    assert "playwrightRequest.newContext({ maxRedirects: 0 })" in spec
    assert spec.count("await newNoRedirectContext()") == 2
    assert "request: api" not in spec
    test_body = spec.rsplit(
        'test("guard-first writers reject role collapse and preserve disposable QA state"',
        maxsplit=1,
    )[1]
    assert (
        test_body.index("assertCanonicalProductionOrigins();")
        < test_body.index("await newNoRedirectContext()")
        < test_body.index("await authenticateOwner(api, run)")
    )
    assert "ownerApi: api" in test_body
    assert "await cleanupReservedRun(state.ownerApi, state)" in spec
    assert "const replacementApi = await newNoRedirectContext()" in test_body
    assert "authenticateUser(\n      replacementApi," in test_body
    assert "await assertCurrentActor(api, run, owner)" in test_body
    assert "await replacementApi.post(" in test_body
    assert "authHeaders(replacementAuth)" in test_body
    assert "`${run.apiBaseUrl}/api/companies/current`" in spec
    assert "await assertCurrentActor(api, run, auth)" in spec
    assert 'expect(auth.membership.role).toBe("member")' in spec
    assert 'expect(auth.capabilities).not.toContain("ip:approve")' in spec
    assert 'expect(auth.capabilities).not.toContain("company:manage_users")' in spec
    assert 'randomBytes(24).toString("base64url")' in spec
    assert "QaGuard-${runId}" not in spec
    assert "JSON.stringify(await body(response))" not in spec
    assert "await response.text()" not in spec
    assert "unexpected HTTP status" in spec
    assert "async function assertDeadlineGovernancePrerequisites" in spec
    assert (
        test_body.index("await assertDeadlineGovernancePrerequisites(")
        < test_body.index("const conflictDeadline = await createOperationalDeadline(")
        < test_body.index("const collapsedCreate = await api.post(")
    )
    assert spec.count("await assertExactRelease(api, run)") == 2
    assert "test.afterEach" in spec
    assert "testInfo.setTimeout(CLEANUP_TIMEOUT_MS)" in spec
    assert "recoverReservedUsers" in spec
    assert "recoverReservedMatters" in spec
    assert "recoverReservedDockets" in spec
    assert "CLEANUP_REQUEST_TIMEOUT_MS" in spec
    assert "cleanup_failure_${index + 1}; phase=${failure.phase}; target=${failure.target}" in spec
    assert "error.message" not in spec
    assert "new AggregateError" not in spec
    assert "/lifecycle/status" in spec
    assert "randomUUID" not in spec
    assert "## Manual recovery" in plan
    assert "Do not reuse the recovered run id" in plan


def test_local_playwright_enables_rule_governance_journey_explicitly() -> None:
    e2e_env = _read_repo_text("tests/e2e/support/env.ts")

    assert 'CASEOPS_IP_RULE_GOVERNANCE_ENABLED: "true"' in e2e_env


def test_deploy_prod_uses_web_gcloudignore_explicitly() -> None:
    script = _read_repo_text("scripts/deploy-prod.sh")

    assert "WEB_GCLOUDIGNORE_FILE=.gcloudignore" in script
    assert "WEB_GCLOUDIGNORE_PATH=.gcloudignore" in script
    assert "WEB_CLOUD_BUILD_CONFIG=apps/web/cloudbuild.yaml" in script
    assert '--ignore-file "${WEB_GCLOUDIGNORE_FILE}"' in script
    assert '--config "${WEB_CLOUD_BUILD_CONFIG}"' in script
    assert '"_WEB_IMAGE=${WEB_IMAGE},_RELEASE_SHA=${HEAD_SHA}"' in script
    assert '[[ ! -f "${WEB_GCLOUDIGNORE_PATH}" ]]' in script


def test_web_image_uses_committed_workspace_lockfile() -> None:
    dockerfile = _read_repo_text("apps/web/Dockerfile")
    compose = _read_repo_text("docker-compose.yml")
    cloudbuild = _read_repo_text("apps/web/cloudbuild.yaml")
    dockerignore = _read_repo_text(".dockerignore")
    gcloudignore = _read_repo_text(".gcloudignore")

    assert "COPY package.json package-lock.json ./" in dockerfile
    assert (
        "RUN node /opt/caseops/scripts/mobile/npm-tooling.mjs ci --no-audit --no-fund"
        in dockerfile
    )
    assert "npm install" not in dockerfile
    assert "npm-tooling.mjs prune --omit=dev" in dockerfile
    assert "context: ." in compose
    assert "dockerfile: apps/web/Dockerfile" in compose
    assert "apps/web/Dockerfile" in cloudbuild
    assert "CASEOPS_RELEASE_SHA=${_RELEASE_SHA}" in cloudbuild
    assert "machineType: E2_HIGHCPU_8" in cloudbuild
    assert "logging: CLOUD_LOGGING_ONLY" in cloudbuild
    assert "DOCKER_BUILDKIT=1" in cloudbuild
    assert "BUILDKIT_INLINE_CACHE=1" in cloudbuild
    assert "caseops-web:buildcache" in cloudbuild
    assert "rm -rf /app/apps/web/.next/cache" in dockerfile
    for ignore in (dockerignore, gcloudignore):
        assert "!package-lock.json" in ignore
        assert "!apps/web/**" in ignore
        assert "apps/web/node_modules/" in ignore


def test_workstation_docker_gate_is_migration_first_and_exact_release() -> None:
    compose = _read_repo_text("docker-compose.yml")
    docker_script = _read_repo_text("scripts/verify-docker.ps1")
    playwright_config = _read_repo_text("playwright.docker.config.ts")
    e2e_env = _read_repo_text("tests/e2e/support/env.ts")
    e2e_helpers = _read_repo_text("tests/e2e/support/helpers.ts")

    assert "NEXT_PUBLIC_API_BASE_URL: ${CASEOPS_DOCKER_PUBLIC_API_URL" in compose
    assert 'command: ["alembic", "upgrade", "head"]' in compose
    assert compose.count("condition: service_completed_successfully") == 2
    assert compose.count('CASEOPS_AUTO_MIGRATE: "false"') == 3
    assert compose.count("org.opencontainers.image.revision") == 0
    assert "condition: service_healthy" in compose
    assert "${CASEOPS_DOCKER_VALKEY_PORT:-16379}:6379" in compose

    assert '$RunNonce = [Guid]::NewGuid().ToString("N").Substring(0, 12)' in docker_script
    assert (
        '$ComposeProject = "caseops-acceptance-$($ReleaseSha.Substring(0, 12))-$RunNonce"'
        in docker_script
    )
    assert (
        "$PortBlock = [Convert]::ToInt32($RunNonce.Substring(0, 6), 16) % 6000" in docker_script
    )
    assert "$PreferredPortBase = 20000 + ($PortBlock * 5)" in docker_script
    assert "function Test-TcpPortBlockAvailable" in docker_script
    assert "foreach ($Offset in 0..4)" in docker_script
    assert "$Listener.ExclusiveAddressUse = $true" in docker_script
    assert "function Get-AvailablePortBase" in docker_script
    assert "foreach ($ProbeOffset in 0..5999)" in docker_script
    assert "$PortBase = Get-AvailablePortBase -InitialBlock $PortBlock" in docker_script
    assert "is reserved or occupied" in docker_script
    assert 'CASEOPS_DOCKER_PUBLIC_API_URL = "http://127.0.0.1:$TestApiPort"' in docker_script
    assert "CASEOPS_E2E_API_PORT = $TestApiPort" in docker_script
    assert (
        '$TestApiProxyScript = Join-Path $RepoRoot "scripts\\docker-acceptance-api-proxy.mjs"'
        in docker_script
    )
    assert '-ArgumentList @("`"$TestApiProxyScript`"", $TestApiPort, $ApiPort)' in docker_script
    assert "if ($PlaywrightArgs.Count -eq 0)" in docker_script
    assert 'Get-Content -LiteralPath (Join-Path $RepoRoot ".nvmrc")' in docker_script
    assert "$ActualNodeVersion -ne $PinnedNodeVersion" in docker_script
    assert "Activate the pinned runtime before retrying" in docker_script
    assert "& $NpmPath ci --no-audit --no-fund" in docker_script
    # Browser acceptance runs the candidate's own Playwright with an absolute
    # config (the listing preflight and the launcher), never a CWD lookup.
    assert docker_script.count("& $NodePath $PlaywrightCli test --config $PlaywrightConfig") == 2
    assert "--config playwright.docker.config.ts" not in docker_script
    assert docker_script.count("Invoke-CandidatePlaywright -Arguments") == 4
    assert (
        'Invoke-CandidatePlaywright -Arguments @("--project=app-chromium", "--shard=1/2")'
        in docker_script
    )
    assert (
        'Invoke-CandidatePlaywright -Arguments @("--project=app-chromium", "--shard=2/2")'
        in docker_script
    )
    assert 'Invoke-CandidatePlaywright -Arguments @("--project=app-mobile")' in docker_script
    assert "Invoke-CandidatePlaywright -Arguments $PlaywrightArgs" in docker_script
    assert "Assert-CandidatePlaywrightSuite -Arguments $PlaywrightArgs" in docker_script
    assert "Docker Playwright focused acceptance failed" in docker_script
    assert "--retries" not in docker_script
    assert "git -C $RepoRoot status" in docker_script
    assert "| Out-String).Trim()" in docker_script
    assert "$SourceFingerprint.Substring(0, 40)" in docker_script
    assert 'SourceFingerprint -notmatch "^[0-9a-f]{64}$"' in docker_script
    assert 'Write-Host "[docker-acceptance] derived runtime revision $ReleaseSha"' in docker_script
    assert "down --volumes --remove-orphans" in docker_script
    assert "if (-not $KeepRunning)" in docker_script
    assert "building API and web production images" in docker_script
    assert "MigrationExitCode" in docker_script
    assert "org.opencontainers.image.revision" in docker_script
    assert "docker image inspect $ImageId | ConvertFrom-Json" in docker_script
    assert "ApiIdentity.release_sha" in docker_script
    assert "WebIdentity.release_sha" in docker_script
    assert "PostTestHealth" in docker_script
    assert "CASEOPS_E2E_DATABASE_URL" in docker_script
    assert "CASEOPS_E2E_DOCKER_PROJECT" in docker_script
    assert "CASEOPS_E2E_DOCKER_COMPOSE_FILE" in docker_script
    assert "exec --no-TTY api caseops-db-index-health" in docker_script
    assert "PostgreSQL index health gate failed" in docker_script
    assert "--memory 512m" in docker_script
    assert "--memory-swap 512m" in docker_script
    assert "label=com.docker.compose.network=default" in docker_script
    assert "exceeded its 512 MiB production job ceiling" in docker_script
    assert "function Get-ComposeServiceState" in docker_script
    assert "stop --timeout 30 worker" in docker_script
    assert "start worker" in docker_script
    assert '$WorkerStateAfterRestart -ne "running"' in docker_script
    assert '$WorkerStateAfterPlaywright -ne "running"' in docker_script
    native_execution = docker_script.index("& $ApiPython @NativeArguments")
    assert docker_script.index("stop --timeout 30 worker") < native_execution
    assert native_execution < docker_script.index("start worker")
    assert native_execution < docker_script.index(
        "PostgreSQL post-rehearsal index health gate failed."
    ) < docker_script.index("start worker")
    assert docker_script.index("start worker") < docker_script.index(
        "$WorkerStateAfterPlaywright = Get-ComposeServiceState"
    )

    assert "globalSetup: undefined" in playwright_config
    assert "webServer: undefined" in playwright_config
    assert "CASEOPS_WEB_BASE_URL" in playwright_config
    assert "process.env.CASEOPS_E2E_DATABASE_URL" in e2e_env
    assert "process.env.CASEOPS_WEB_BASE_URL" in e2e_env
    assert "CASEOPS_E2E_DOCKER_PROJECT" in e2e_helpers
    assert '"caseops-document-worker"' in e2e_helpers
    assert '"--skip-migrations"' in e2e_helpers


def _assert_complete_postgres_selection(command: str) -> None:
    tokens = shlex.split(command)
    assert tokens.count("pytest") == 1, command
    arguments = tokens[tokens.index("pytest") + 1:]
    assert arguments[:3] == ["-q", "-m", "postgres"], command
    reporting = arguments[3:]
    assert not reporting or (
        len(reporting) == 1
        and reporting[0].startswith("--junitxml=")
        and reporting[0].removeprefix("--junitxml=").strip()
    ), command


@pytest.mark.parametrize("shape", ["inline", "folded"])
def test_ci_rejects_a_second_postgres_command_outside_the_named_job(monkeypatch, shape):
    original_read = _read_repo_text
    text = original_read(".github/workflows/ci.yml")
    command = (
        "      - run: python -m pytest -q -m postgres tests/test_narrowed.py\n"
        if shape == "inline" else
        "      - run: >-\n          python -m pytest -q\n"
        "          -m postgres tests/test_narrowed.py\n"
    )
    changed = text + "\n  extra-pg-probe:\n    runs-on: ubuntu-latest\n    steps:\n" + command

    def read(name):
        return changed if name == ".github/workflows/ci.yml" else original_read(name)

    monkeypatch.setitem(globals(), "_read_repo_text", read)
    with pytest.raises(AssertionError):
        test_all_postgres_marked_modules_are_selected_locally_and_in_ci()


def test_all_postgres_marked_modules_are_selected_locally_and_in_ci() -> None:
    text = _read_repo_text(".github/workflows/ci.yml")
    lines = text.splitlines()
    commands = [line.strip() for line in lines if "pytest" in line and "-m postgres" in line]
    assert len(commands) == 1
    workflow = yaml.safe_load(text)
    steps = workflow["jobs"]["postgres-validation-shards"]["steps"]
    step = next(item for item in steps if item.get("name") == "Pytest -m postgres")
    assert commands[0] == "run: " + step["run"]
    global_pg_steps = [
        item for job in workflow["jobs"].values() for item in job.get("steps", [])
        if "pytest" in item.get("run", "") and "-m postgres" in item.get("run", "")
    ]
    assert len(global_pg_steps) == 1 and global_pg_steps[0] is step
    command = shlex.split(step["run"])
    assert command[:6] == [
        "uv", "run", "python", "../../scripts/pytest_native_receipt.py",
        "postgres-native-exit-${{ matrix.shard }}.json", "--",
    ]
    _assert_complete_postgres_selection("python -m pytest " + shlex.join(command[6:]))

    wrapper = _read_repo_text("scripts/verify-docker.ps1")
    assert wrapper.count("& $ApiPython @NativeArguments") == 1
    assert '(Join-Path $RepoRoot "scripts\\run_postgres_acceptance.py")' in wrapper
    assert '"--api-dir", $ApiDir, "--results-directory", $ResultsDirectory' in wrapper
    tree = ast.parse(_read_repo_text("scripts/run_postgres_acceptance.py"))
    functions = {node.name: node for node in tree.body if isinstance(node, ast.FunctionDef)}
    command = next(
        node.value for node in ast.walk(functions["execute"])
        if isinstance(node, ast.Assign)
        and any(isinstance(target, ast.Name) and target.id == "command" for target in node.targets)
    )
    assert isinstance(command, ast.List) and len(command.elts) == 8
    assert ast.unparse(command.elts[0]) == "sys.executable"
    assert [ast.literal_eval(node) for node in command.elts[1:6]] == [
        "-m", "pytest", "-q", "-m", "postgres"
    ]
    assert ast.unparse(command.elts[6]) == "'--basetemp=' + str(runtime / 'fixtures')"
    assert isinstance(command.elts[7], ast.Starred)
    assert ast.unparse(command.elts[7].value) == "forwarded"
    forwarding = next(
        node for node in ast.walk(functions["execute"])
        if isinstance(node, ast.For) and ast.unparse(node.target) == "argument"
    )
    assert ast.unparse(forwarding.iter) == "arguments"
    assert ast.unparse(forwarding.body[-1]) == "forwarded.append(argument)"
    calls = [
        node for node in ast.walk(functions["run"])
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name)
        and node.func.id == "execute"
    ]
    assert len(calls) == 2
    assert ast.literal_eval(calls[0].args[2]) == ["--collect-only"]
    assert ast.unparse(calls[0].args[0]) == "api"
    assert ast.unparse(calls[0].args[1]) == "collection"
    assert ast.unparse(calls[1].args[2]) == (
        "['--junitxml=' + str(folder / 'results.xml'), *group['files']]"
    )
    plan_calls = [
        node for node in ast.walk(functions["run"])
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name)
        and node.func.id == "plan"
    ]
    assert len(plan_calls) == 1
    assert [ast.unparse(argument) for argument in plan_calls[0].args] == ["identities", "api"]


@pytest.mark.parametrize("command", [
    "uv run python -m pytest -q -m postgres",
    '& $ApiPython -m pytest -q -m postgres "--junitxml=$PostgresReport"',
    'python -m pytest -q -m postgres "--junitxml=reports/all postgres.xml"',
])
def test_complete_postgres_selector_accepts_reporting_only(command: str) -> None:
    _assert_complete_postgres_selection(command)


@pytest.mark.parametrize("arguments", [
    "-q -m postgres tests/test_postgres_validation.py",
    "-q -m postgres tests/test_hearing_backfill_postgres.py::test_one_case",
    "-q -m postgres -k migration",
    "-q -m postgres --ignore=tests/test_hearing_backfill_postgres.py",
    "-q -m postgres --deselect=tests/test_postgres_validation.py::test_one_case",
    '-q -m "postgres and not slow"',
    "-q -m postgres --junitxml=report.xml tests/test_postgres_validation.py",
    "-q -m postgres --junitxml=report.xml --collect-only",
    "-q -m postgres --junitxml=",
])
def test_complete_postgres_selector_rejects_narrowed_or_nonexecuting_gates(
    arguments: str,
) -> None:
    with pytest.raises(AssertionError):
        _assert_complete_postgres_selection(f"python -m pytest {arguments}")


def test_postgres_ci_requires_complete_disjoint_shard_results_before_browser_acceptance() -> None:
    workflow = yaml.safe_load(_read_repo_text(".github/workflows/ci.yml"))
    shards = workflow["jobs"]["postgres-validation-shards"]
    assert shards["strategy"]["matrix"] == {"total_shards": [16], "shard": list(range(1, 17))}
    total = shards["strategy"]["matrix"]["total_shards"][0]
    assert shards["strategy"]["max-parallel"] == 8
    assert shards["name"] == (
        "Postgres + pgvector shard ${{ matrix.shard }}/${{ matrix.total_shards }}"
    )
    assert shards["strategy"]["fail-fast"] is False
    assert shards["timeout-minutes"] == 25
    step = next(item for item in shards["steps"] if item.get("name") == "Pytest -m postgres")
    assert "-p tests.postgres_sharding" in step["env"]["PYTEST_ADDOPTS"]
    assert "--postgres-shards=${{ matrix.total_shards }}" in step["env"]["PYTEST_ADDOPTS"]
    assert step["env"]["CASEOPS_TEST_RESULT_JOURNAL"] == (
        "postgres-shard-${{ matrix.shard }}.jsonl"
    )
    upload = next(item for item in shards["steps"]
                  if item.get("name") == "Upload exact PostgreSQL collection and results")
    assert "postgres-shard-${{ matrix.shard }}.jsonl" in upload["with"]["path"]
    assert upload["if"] == "always()"
    aggregate = workflow["jobs"]["postgres-validation"]
    assert aggregate["needs"] == ["changes", "postgres-validation-shards"]
    assert any(f"tests.postgres_sharding postgres-evidence --total {total}" in item.get("run", "")
               for item in aggregate["steps"])
    assert "postgres-validation" in workflow["jobs"]["e2e"]["needs"]


def test_forum_alias_journey_is_discovered_with_an_isolated_docker_founder() -> None:
    app_config = _read_repo_text("playwright.app.config.ts")
    compose = _read_repo_text("docker-compose.yml")
    docker_script = _read_repo_text("scripts/verify-docker.ps1")
    spec = _read_repo_text("tests/e2e/forum-alias-admin-2026-09-04.spec.ts")

    assert "/forum-alias-admin-2026-09-04\\.spec\\.ts/" in app_config
    assert "CASEOPS_PLATFORM_SUPER_ADMIN_EMAIL: ${CASEOPS_PLATFORM_SUPER_ADMIN_EMAIL:-}" in compose
    assert 'CASEOPS_PLATFORM_SUPER_ADMIN_EMAIL = "platform-admin-e2e@example.com"' in docker_script
    assert 'page.goto("/sign-in")' in spec
    assert 'page.goto("/app/platform-admin/forum-aliases")' in spec
    assert "test.info().project.use.baseURL" in spec
    assert "localhost" in spec


def test_dated_hearing_statute_and_summary_regressions_remain_in_app_discovery() -> None:
    config = _read_repo_text("playwright.app.config.ts")
    assert r"/ram-\d{4}-\d{2}-\d{2}-(?:statutes|hearings)\.spec\.ts$/" in config
    assert r"/case-tracking-summary-\d{4}-\d{2}-\d{2}\.spec\.ts$/" in config
    assert 'from "./playwright.app.config"' in _read_repo_text("playwright.docker.config.ts")


@pytest.mark.parametrize("dockerfile", ["apps/api/Dockerfile", "apps/web/Dockerfile"])
def test_release_images_carry_exact_revision_label(dockerfile: str) -> None:
    image = _read_repo_text(dockerfile)

    assert "ARG CASEOPS_RELEASE_SHA=unavailable" in image
    assert "LABEL org.opencontainers.image.revision=$CASEOPS_RELEASE_SHA" in image


def test_docker_acceptance_rechecks_the_exact_source_before_certification() -> None:
    script = _read_repo_text("scripts/verify-docker.ps1")
    assert "$SourceFingerprint = Get-WorkingTreeFingerprint" in script
    guard = script.split("function Assert-CandidateSourceUnchanged {", 1)[1].split(
        "\nfunction ", 1
    )[0]
    assert "(Get-WorkingTreeFingerprint) -ne $SourceFingerprint" in guard
    assert "$CurrentHead -ne $ReleaseSha" in guard
    assert "this run cannot certify it" in guard
    assert script.index(
        'Assert-CandidateSourceUnchanged -Stage "after image build"'
    ) < script.index(
        'Write-Host "[docker-acceptance] starting migration-first stack"'
    )
    assert script.index(
        'Assert-CandidateSourceUnchanged -Stage "before browser acceptance"'
    ) < script.index(
        'Write-Host "[docker-acceptance] running Playwright against Docker + PostgreSQL"'
    )
    assert script.index(
        'Assert-CandidateSourceUnchanged -Stage "before acceptance certification"'
    ) < script.index("$Succeeded = $true")


def test_docker_acceptance_restores_release_statutes_after_database_rehearsals() -> None:
    script = _read_repo_text("scripts/verify-docker.ps1")
    seed_command = (
        "& docker compose --project-name $ComposeProject --file $ComposeFile "
        "exec --no-TTY api python -m caseops_api.scripts.seed_statutes"
    )
    assert script.count(seed_command) == 1
    seed_at = script.index(seed_command)
    assert script.index("$ImageRevision -ne $ReleaseSha") < seed_at
    assert script.index("& $ApiPython @NativeArguments") < seed_at
    assert script.index('throw "PostgreSQL post-rehearsal index health gate failed."') < seed_at
    assert seed_at < script.index(
        'Assert-CandidateSourceUnchanged -Stage "before browser acceptance"'
    )
    next_line = script[seed_at:].splitlines()[1].strip()
    assert next_line == (
        'if ($LASTEXITCODE -ne 0) { throw "Release statute catalog seed failed." }'
    )


def test_api_release_image_uses_frozen_dependencies_before_source_layers() -> None:
    image = _read_repo_text("apps/api/Dockerfile")

    assert "COPY pyproject.toml uv.lock README.md ./" in image
    # Installed integrity checks require independent single-link files on Linux
    # as well as macOS, rather than UV's shared-cache hardlink default.
    assert "    UV_LINK_MODE=copy \\" in image
    bootstrap = (
        "COPY --from=ghcr.io/astral-sh/uv:0.13.5@sha256:"
        "32a7bb39b496babbd997b0a39a4d66c126bdaf5661b302bf6f06abda8deca6ff "
        "/uv /uvx /usr/local/bin/"
    )
    assert image.count(bootstrap) == 1
    assert image.index("UV_LINK_MODE=copy") < image.index(bootstrap)
    assert image.index(bootstrap) < image.index("FROM runtime-base AS api")
    assert "uv export \\" in image
    assert "--frozen" in image
    assert "--no-emit-project" in image
    # Keep the frozen artifact URLs/hashes instead of resolving names again
    # through large live Simple indexes. The local archive path is lock-relative.
    dependencies = image[image.index("RUN uv export"):image.index("Tokenizer.from_pretrained")]
    assert "--offline" in dependencies
    assert "--format pylock.toml" in dependencies
    assert "--no-hashes" not in dependencies
    assert "--output-file /app/pylock.toml" in dependencies
    assert "uv pip install --system --requirements /app/pylock.toml" in dependencies
    assert "rm /app/pylock.toml" in dependencies
    # The unchanged graph contains a source distribution whose build system
    # still needs its normal isolated admission; do not invent binary-only closure.
    assert "--no-index" not in dependencies
    assert "--only-binary" not in dependencies
    assert "uv pip install --system --no-deps --editable ." in image
    assert image.index("--frozen") < image.index("COPY src ./src")
    assert image.index("Tokenizer.from_pretrained") < image.index("COPY src ./src")
    assert image.index("TextCrossEncoder") < image.index("COPY src ./src")


def test_api_release_declares_cross_platform_timezone_data() -> None:
    project = tomllib.loads(_read_repo_text("apps/api/pyproject.toml"))["project"]

    assert "tzdata==2026.1" in project["dependencies"]


def test_deploy_prod_uses_api_gcloudignore_explicitly() -> None:
    script = _read_repo_text("scripts/deploy-prod.sh")
    cloudbuild = _read_repo_text("apps/api/cloudbuild.yaml")

    assert "API_GCLOUDIGNORE_FILE=.gcloudignore" in script
    assert 'API_GCLOUDIGNORE_PATH="${API_SOURCE_DIR}/${API_GCLOUDIGNORE_FILE}"' in script
    assert "API_CLOUD_BUILD_CONFIG=apps/api/cloudbuild.yaml" in script
    assert '--ignore-file "${API_GCLOUDIGNORE_FILE}"' in script
    assert '--config "${API_CLOUD_BUILD_CONFIG}"' in script
    assert '"_API_IMAGE=${API_IMAGE},_RELEASE_SHA=${HEAD_SHA}"' in script
    assert '[[ ! -f "${API_GCLOUDIGNORE_PATH}" ]]' in script
    assert "CASEOPS_RELEASE_SHA=${_RELEASE_SHA}" in cloudbuild
    assert "${_API_IMAGE}" in cloudbuild
    assert "machineType: E2_HIGHCPU_8" in cloudbuild
    assert "logging: CLOUD_LOGGING_ONLY" in cloudbuild
    assert "DOCKER_BUILDKIT=1" in cloudbuild
    assert "BUILDKIT_INLINE_CACHE=1" in cloudbuild
    assert "caseops-api:buildcache" in cloudbuild


def test_deploy_prod_uses_service_minimums_and_clears_stale_revision_tags() -> None:
    script = _read_repo_text("scripts/deploy-prod.sh")

    assert '--min "${API_MIN_INSTANCES}"' in script
    assert '--min "${WEB_MIN_INSTANCES}"' in script
    assert script.count("--min-instances default") == 2
    assert "--to-latest --clear-tags --quiet" in script
    assert '--min-instances "${API_MIN_INSTANCES}"' not in script
    assert '--min-instances "${WEB_MIN_INSTANCES}"' not in script
    assert "API_MIN_INSTANCES=4" in script
    assert "49.758s queued request" in script
    assert 'annotations.get("run.googleapis.com/minScale")' in script
    assert "MIGRATION_TASK_TIMEOUT=30m" in script
    assert '--task-timeout "${MIGRATION_TASK_TIMEOUT}"' in script


def test_migration_job_binds_and_verifies_dedicated_database_timeouts() -> None:
    script = _read_repo_text("scripts/deploy-prod.sh")
    expected = {
        "CASEOPS_MIGRATION_DB_CONNECT_TIMEOUT_SECONDS": "10",
        "CASEOPS_MIGRATION_DB_STATEMENT_TIMEOUT_MS": "900000",
        "CASEOPS_MIGRATION_DB_LOCK_TIMEOUT_MS": "5000",
        "CASEOPS_MIGRATION_DB_IDLE_TRANSACTION_TIMEOUT_MS": "60000",
    }

    # The release is the job's only checked-in definition. The retired
    # migrate-job.yaml was never applied: the live job was created with
    # `gcloud run jobs create` on 2026-04-23, and the YAML's environment lacked
    # CASEOPS_AUTO_MIGRATE=false, which the cloud settings validator requires.
    assert not (REPO_ROOT / "infra" / "cloudrun" / "migrate-job.yaml").exists()
    assert "MIGRATION_TASK_TIMEOUT=30m" in script
    assert "MIGRATION_JOB=caseops-migrate-job" in script
    for name, value in expected.items():
        shell_name = name.removeprefix("CASEOPS_")
        assert f"{shell_name}={value}" in script
        assert f"{name}=${{{shell_name}}}" in script

    converge_index = script.index('gcloud run jobs "${MIGRATION_JOB_ACTION}" "${MIGRATION_JOB}"')
    verify_index = script.index('MIGRATION_JOB_JSON=$(gcloud run jobs describe "${MIGRATION_JOB}"')
    execute_index = script.index('gcloud run jobs execute "${MIGRATION_JOB}"')
    assert converge_index < verify_index < execute_index
    assert "caseops-migrate-job contract drift" in script


_GOVERNANCE_STATE_FILE = "deploy/ip-rule-governance-state.json"


def test_deploy_prod_fences_rule_governance_and_verifies_exact_traffic() -> None:
    script = _read_repo_text("scripts/deploy-prod.sh")

    # The flag comes only from the checked-in release state, never a literal.
    assert f"IP_RULE_GOVERNANCE_STATE_FILE={_GOVERNANCE_STATE_FILE}" in script
    assert "CASEOPS_IP_RULE_GOVERNANCE_ENABLED=false" not in script
    assert "|${IP_RULE_GOVERNANCE_ENV}|" in script
    assert '${API_REMOVE_ENV_FLAGS[@]+"${API_REMOVE_ENV_FLAGS[@]}"}' in script
    state = json.loads(_read_repo_text(_GOVERNANCE_STATE_FILE))
    assert set(state) == {
        "schema_version", "enabled", "rollout_expires_at", "approved_by", "evidence",
    }
    assert state["schema_version"] == 1
    assert ("MACHINE_READINESS_EVIDENCE_SECRET=caseops-machine-readiness-evidence-secret") in script
    assert (
        'CASEOPS_MACHINE_READINESS_EVIDENCE_SECRET='
        "${MACHINE_READINESS_EVIDENCE_SECRET}:latest,"
    ) in script
    assert "LIVE_API_SERVICE_JSON=$(gcloud run services describe caseops-api" in script
    assert 'str(metadata.get("generation")) != str(status.get("observedGeneration"))' in script
    assert "len(status_traffic) != 1" in script
    assert 'env.get("CASEOPS_RELEASE_SHA") or {}' in script
    assert 'env.get("CASEOPS_IP_RULE_GOVERNANCE_ENABLED") or {}' in script
    assert 'env.get("CASEOPS_MACHINE_READINESS_EVIDENCE_SECRET")' in script
    assert 'str(machine_secret_ref.get("name")) != expected_machine_readiness_secret' in script
    assert 'str(machine_secret_ref.get("key")) != "latest"' in script
    assert "LIVE_API_REVISION_IMAGE=$(gcloud run revisions describe" in script
    assert '"${LIVE_API_REVISION_IMAGE}" != "${API_IMMUTABLE_IMAGE}"' in script


def test_deploy_prod_preserves_single_request_instances_with_scale_headroom() -> None:
    """Bounded concurrency (4) and DB pool sizing (3+3) cap Cloud SQL connections."""

    script = _read_repo_text("scripts/deploy-prod.sh")
    runbook = _read_repo_text("docs/GCP_DEPLOY.md")

    assert "API_CONCURRENCY=4" in script
    assert "API_DB_POOL_SIZE=3" in script
    assert "API_DB_MAX_OVERFLOW=3" in script
    assert (
        "CASEOPS_DB_POOL_SIZE=${API_DB_POOL_SIZE}|CASEOPS_DB_MAX_OVERFLOW=${API_DB_MAX_OVERFLOW}"
        in script
    )
    assert 'API_MAX_INSTANCES="${API_MAX_INSTANCES:-12}"' in script
    assert '--max "${API_MAX_INSTANCES}"' in script
    assert '--max-instances "${API_MAX_INSTANCES}"' in script
    # Warm capacity is service-level only; a revision-level minimum kept
    # obsolete tagged revisions alive, so every release clears it.
    assert "API_MIN_INSTANCES=4" in script
    assert '--min "${API_MIN_INSTANCES}" \\\n  --min-instances default' in script
    assert 'str(annotations.get("run.googleapis.com/minScale")) != expected_min' in script
    assert "--concurrency=4" in runbook
    assert "--max=12" in runbook
    assert "--max-instances=12" in runbook
    assert "CASEOPS_DB_POOL_SIZE=3" in runbook
    assert "CASEOPS_DB_MAX_OVERFLOW=3" in runbook
    assert "--min=4" in runbook
    assert "--min-instances=default" in runbook
    assert "--min-instances=0" not in runbook


def _ignore_matches(ignore_text: str, relative_path: str) -> bool:
    """Evaluate the root-level canary subset used by these ignore files."""
    ignored = False
    for raw_pattern in ignore_text.splitlines():
        pattern = raw_pattern.strip()
        if not pattern or pattern.startswith("#"):
            continue
        negated = pattern.startswith("!")
        if negated:
            pattern = pattern[1:]
        if pattern.endswith("/"):
            directory = pattern.rstrip("/")
            matches = relative_path == directory or relative_path.startswith(f"{directory}/")
        else:
            matches = fnmatch.fnmatchcase(relative_path, pattern)
        if matches:
            ignored = not negated
    return ignored


@pytest.mark.parametrize("ignore_path", ["apps/api/.gcloudignore", "apps/api/.dockerignore"])
def test_api_certificate_build_policy_is_in_both_upload_contexts(ignore_path: str) -> None:
    policy = "docker/remove_compromised_ca.py"
    assert (REPO_ROOT / "apps/api" / policy).is_file()
    assert not _ignore_matches(_read_repo_text(ignore_path), policy)
    assert f"COPY {policy} /tmp/caseops-remove-compromised-ca.py" in _read_repo_text(
        "apps/api/Dockerfile"
    )


@pytest.mark.parametrize("ignore_path", [".gcloudignore", ".dockerignore"])
def test_web_diagnostic_unit_helper_is_narrow_and_builder_only(ignore_path: str) -> None:
    required = _web_external_unit_dependencies(REPO_ROOT)
    assert {
        "tests/fixtures/statutes/structured-schedule-api.json",
        "tests/fixtures/node-default-tls-probe.cjs",
        "tests/fixtures/node-local-tls-certificates.cjs",
        "tests/e2e/support/prod-failure-diagnostics.ts",
        "tests/e2e/support/bounded-network-evidence.ts",
        "tests/e2e/support/prod-api-response-evidence.ts",
        "tests/e2e/support/cost-controls.ts",
        "tests/e2e/support/public-release-identity.ts",
        "tests/e2e/support/ip-import-acknowledgements.ts",
        "tests/e2e/support/ip-portfolio-export-completion.ts",
        "tests/e2e/support/ip18-owned-view-cleanup.ts",
        "tests/e2e/support/run-id.ts",
    } <= required
    _assert_web_builder_inputs(
        _read_repo_text("apps/web/Dockerfile"), _read_repo_text(ignore_path), required,
    )


def _web_external_unit_dependencies(root: Path) -> set[str]:
    """Inventory literal fixture imports; the CI Docker compiler checks full TS semantics."""
    web = root / "apps/web"
    pending = []
    for directory, children, files in os.walk(web):
        children[:] = [name for name in children if not name.startswith(".") and name not in {
            "node_modules", "coverage", "test-results", "playwright-report",
        }]
        pending.extend(Path(directory) / name for name in sorted(files)
                       if name.endswith((".test.ts", ".test.tsx")))
    assert pending, "Colocated web unit inventory must not be empty"
    required = set()
    visited = set()
    references = re.compile(
        r"\b(?:from\s*|import\s*(?:\(\s*)?|require\s*\(\s*)[\"'](\.[^\"']+)[\"']",
    )
    fixture_urls = re.compile(
        r"\bnew\s+URL\(\s*[\"'](\.[^\"']+)[\"']\s*,\s*import\.meta\.url\s*\)",
    )
    while pending:
        importer = pending.pop()
        if importer in visited:
            continue
        visited.add(importer)
        source = importer.read_text(encoding="utf-8")
        for reference in [*references.findall(source), *fixture_urls.findall(source)]:
            base = (importer.parent / reference).resolve()
            assert base.is_relative_to(root.resolve()), "Fixture import escapes repository"
            candidates = [base, *(Path(str(base) + suffix) for suffix in (".ts", ".tsx", ".json")),
                          base / "index.ts", base / "index.tsx"]
            dependency = next((path for path in candidates if path.is_file()), None)
            assert dependency is not None, f"Unresolved fixture import: {importer}: {reference}"
            if dependency.is_relative_to(web.resolve()):
                continue
            required.add(dependency.relative_to(root.resolve()).as_posix())
            if dependency.suffix in {".ts", ".tsx", ".js", ".mjs", ".cjs"}:
                pending.append(dependency)
    return required


def _assert_web_builder_inputs(dockerfile: str, ignore: str, required: set[str]) -> None:
    assert "FROM node:22.23.5-alpine AS trusted-base" in dockerfile
    builder, runner = dockerfile.split("FROM trusted-base AS runner", 1)
    builder = builder.split("FROM deps AS builder", 1)[1]
    lines = set(builder.splitlines())
    patterns = set(ignore.splitlines())
    assert ignore.splitlines()[0] == "**"
    parents = {str(parent).replace("\\", "/") + "/" for path in required
               for parent in Path(path).parents if parent != Path(".")}
    for path in sorted(required):
        assert f"COPY {path} /app/{path}" in lines, f"Missing builder input: {path}"
        assert f"!{path}" in patterns, f"Missing context input: {path}"
    assert {f"!{parent}" for parent in parents} <= patterns, "Missing context ancestor"
    assert {line[1:] for line in patterns if line.startswith("!tests/")} == (
        {path for path in required | parents if path.startswith("tests/")}
    ), "Test build context must admit only its explicit dependency closure"
    assert all(not line.startswith("COPY tests/") or line in {
        f"COPY {path} /app/{path}" for path in required
    } for line in lines), "Do not copy the whole test tree"
    assert "/app/tests" not in runner and "COPY tests/" not in runner
    _assert_web_npm_tooling_inputs(dockerfile, ignore, _web_npm_tooling_inputs(REPO_ROOT))


def _web_npm_tooling_inputs(root: Path) -> set[str]:
    helper = "scripts/mobile/npm-tooling.mjs"
    source = (root / helper).read_text(encoding="utf-8")
    assert "from './npm-registry.mjs'" in source
    artifact = re.findall(r"relative: '([^']+)'", source)
    assert artifact == [
        "apps/mobile/vendor/npm-11.12.1-caseops-security/"
        "npm-11.12.1-caseops-security.tgz"
    ]
    matcher = "apps/mobile/vendor/picomatch-4.0.7-caseops.1/picomatch-4.0.7-caseops.1.tgz"
    required = {helper, "scripts/mobile/npm-registry.mjs", artifact[0], matcher}
    assert all((root / path).is_file() for path in required), "Missing pinned npm source input"
    return required


def _assert_web_npm_tooling_inputs(dockerfile: str, ignore: str, required: set[str]) -> None:
    tooling = dockerfile.split("FROM trusted-base AS builder-tooling", 1)[1].split(
        "FROM builder-tooling AS deps", 1)[0]
    assert (
        "COPY scripts/mobile/npm-tooling.mjs scripts/mobile/npm-registry.mjs "
        "/opt/caseops/scripts/mobile/" in tooling
    )
    artifact = next(path for path in required if path.endswith("/npm-11.12.1-caseops-security.tgz"))
    assert f"COPY {artifact} /opt/caseops/{artifact}" in tooling, "Missing pinned npm archive COPY"
    matcher = "apps/mobile/vendor/picomatch-4.0.7-caseops.1/picomatch-4.0.7-caseops.1.tgz"
    deps = dockerfile.split("FROM builder-tooling AS deps", 1)[1].split("FROM deps AS", 1)[0]
    assert f"COPY {matcher} /app/{matcher}" in deps, "Missing pinned matcher archive COPY"
    patterns = set(ignore.splitlines())
    parents = {parent.as_posix() + "/" for path in required for parent in Path(path).parents
               if parent != Path(".")}
    assert {
        f"!{path}" for path in required | parents
    } <= patterns, "Missing pinned npm context input"
    actual = {line[1:] for line in patterns if line.startswith(("!scripts/", "!apps/mobile/"))}
    assert actual == {
        path for path in required | parents if path.startswith(("scripts/", "apps/mobile/"))
    }, "Npm context must admit only its exact source closure"
    runner = dockerfile.split("FROM trusted-base AS runner", 1)[1]
    assert all(
        value not in runner for value in (
            "builder-tooling", "COPY scripts/", "COPY apps/mobile/",
            "/opt/caseops/scripts/mobile",
        )
    ), "Npm tooling must remain builder only"


@pytest.mark.parametrize("boundary", ["copy", ".dockerignore", ".gcloudignore"])
@pytest.mark.parametrize("path", [
    "scripts/mobile/npm-tooling.mjs", "scripts/mobile/npm-registry.mjs",
    "apps/mobile/vendor/npm-11.12.1-caseops-security/npm-11.12.1-caseops-security.tgz",
    "apps/mobile/vendor/picomatch-4.0.7-caseops.1/picomatch-4.0.7-caseops.1.tgz",
])
def test_web_npm_tooling_closure_rejects_each_omission(boundary: str, path: str) -> None:
    dockerfile = _read_repo_text("apps/web/Dockerfile")
    ignore = _read_repo_text(".dockerignore" if boundary == "copy" else boundary)
    if boundary == "copy":
        dockerfile = dockerfile.replace(path, "missing-tooling-input")
    else:
        ignore = ignore.replace(f"!{path}\n", "")
    with pytest.raises(AssertionError):
        _assert_web_npm_tooling_inputs(dockerfile, ignore, _web_npm_tooling_inputs(REPO_ROOT))


@pytest.mark.parametrize("ignore_path", [".dockerignore", ".gcloudignore"])
def test_web_npm_tooling_closure_rejects_broad_sibling_admission(ignore_path: str) -> None:
    with pytest.raises(AssertionError, match="exact source closure"):
        _assert_web_npm_tooling_inputs(
            _read_repo_text("apps/web/Dockerfile"),
            _read_repo_text(ignore_path) + "\n!scripts/mobile/**\n",
            _web_npm_tooling_inputs(REPO_ROOT),
        )


def _assert_native_tls_fixture_omission(path: str, boundary: str) -> None:
    required = _web_external_unit_dependencies(REPO_ROOT)
    assert path in required
    dockerfile = _read_repo_text("apps/web/Dockerfile")
    ignore = _read_repo_text(".dockerignore" if boundary == "copy" else boundary)
    if boundary == "copy":
        dockerfile = dockerfile.replace(f"COPY {path} /app/{path}", "")
        message = f"Missing builder input: {re.escape(path)}"
    else:
        ignore = ignore.replace(f"!{path}", "")
        message = f"Missing context input: {re.escape(path)}"
    with pytest.raises(AssertionError, match=message):
        _assert_web_builder_inputs(dockerfile, ignore, required)


@pytest.mark.parametrize("boundary", ["copy", ".dockerignore", ".gcloudignore"])
def test_web_native_tls_fixture_closure_rejects_omission(boundary: str) -> None:
    _assert_native_tls_fixture_omission("tests/fixtures/node-default-tls-probe.cjs", boundary)


@pytest.mark.parametrize("boundary", ["copy", ".dockerignore", ".gcloudignore"])
def test_web_native_tls_certificate_factory_closure_rejects_omission(boundary: str) -> None:
    _assert_native_tls_fixture_omission("tests/fixtures/node-local-tls-certificates.cjs", boundary)


def test_web_fixture_dependency_inventory_follows_transitive_literal_forms(tmp_path: Path) -> None:
    files = {
        "apps/web/lib/fixture.test.ts": 'import { value } from "../../../tests/e2e/support/first";',
        "tests/e2e/support/first.ts": 'export { value } from "./second";',
        "tests/e2e/support/second.ts": (
            'import("./third"); require("./fourth"); '
            'new URL("./native.cjs", import.meta.url);'
        ),
        "tests/e2e/support/native.cjs": 'require("./leaf.json");',
        "tests/e2e/support/third.ts": 'import "./leaf.json";',
        "tests/e2e/support/fourth.ts": 'import { value } from "./first";',
        "tests/e2e/support/leaf.json": '{}',
    }
    for name, content in files.items():
        path = tmp_path / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")
    assert _web_external_unit_dependencies(tmp_path) == set(files) - {
        "apps/web/lib/fixture.test.ts",
    }


def test_public_release_identity_static_import_closure() -> None:
    unit = _read_repo_text("apps/web/lib/public-release-identity.test.ts")
    helper = _read_repo_text("tests/e2e/support/public-release-identity.ts")
    assert (
        'import { assertPublicReleaseIdentity } from '
        '"../../../tests/e2e/support/public-release-identity";'
    ) in unit
    assert 'from "@playwright/test"' in helper
    assert 'from "./cost-controls"' in helper
    assert {
        "tests/e2e/support/public-release-identity.ts",
        "tests/e2e/support/cost-controls.ts",
    } <= _web_external_unit_dependencies(REPO_ROOT)


def test_web_communications_ast_read_follows_complete_fixture_closure() -> None:
    unit = _read_repo_text("apps/web/lib/communications-journey.test.ts")
    assert "ts.createSourceFile(" in unit
    assert 'new URL("../../../tests/e2e/ram-2026-11-11-bugs.spec.ts", import.meta.url)' in unit
    assert {
        "tests/e2e/ram-2026-11-11-bugs.spec.ts",
        "tests/e2e/support/env.ts",
        "tests/e2e/support/ram-bugs4.ts",
    } <= _web_external_unit_dependencies(REPO_ROOT)


def test_web_assistant_pagination_ast_read_follows_complete_fixture_closure() -> None:
    unit = _read_repo_text("apps/web/lib/assistant-pagination-fixture.test.ts")
    assert unit.startswith("// @vitest-environment node\n")
    assert (
        'new URL("../../../tests/e2e/ram-2026-12-02-assistant-conversations.spec.ts", '
        'import.meta.url)' in unit
    )
    assert {
        "tests/e2e/ram-2026-12-02-assistant-conversations.spec.ts",
        "tests/e2e/support/billing-pdf-proof.ts",
        "tests/e2e/support/external-journey-loaders.ts",
        "tests/e2e/support/ram-2026-12-02.ts",
    } <= _web_external_unit_dependencies(REPO_ROOT)


@pytest.mark.parametrize("boundary", ["copy", ".dockerignore", ".gcloudignore"])
@pytest.mark.parametrize("path", [
    "tests/e2e/ram-2026-12-02-assistant-conversations.spec.ts",
    "tests/e2e/support/billing-pdf-proof.ts",
    "tests/e2e/support/external-journey-loaders.ts",
    "tests/e2e/support/ram-2026-12-02.ts",
])
def test_web_assistant_pagination_ast_read_closure_rejects_each_omission(
    boundary: str, path: str,
) -> None:
    dockerfile = _read_repo_text("apps/web/Dockerfile")
    ignore = _read_repo_text(".dockerignore" if boundary == "copy" else boundary)
    required = _web_external_unit_dependencies(REPO_ROOT)
    _assert_web_builder_inputs(dockerfile, ignore, required)
    if boundary == "copy":
        dockerfile = dockerfile.replace(f"COPY {path} /app/{path}", "")
        message = f"Missing builder input: {re.escape(path)}"
    else:
        ignore = ignore.replace(f"!{path}\n", "")
        message = f"Missing context input: {re.escape(path)}"
    with pytest.raises(AssertionError, match=message):
        _assert_web_builder_inputs(dockerfile, ignore, required)


@pytest.mark.parametrize("boundary", ["copy", ".dockerignore", ".gcloudignore"])
@pytest.mark.parametrize("path", [
    "tests/e2e/ram-2026-11-11-bugs.spec.ts",
    "tests/e2e/support/env.ts",
    "tests/e2e/support/ram-bugs4.ts",
])
def test_web_communications_ast_read_closure_rejects_each_omission(
    boundary: str, path: str,
) -> None:
    dockerfile = _read_repo_text("apps/web/Dockerfile")
    ignore = _read_repo_text(".dockerignore" if boundary == "copy" else boundary)
    if boundary == "copy":
        dockerfile = dockerfile.replace(f"COPY {path} /app/{path}", "")
        message = f"Missing builder input: {re.escape(path)}"
    else:
        ignore = ignore.replace(f"!{path}\n", "")
        message = f"Missing context input: {re.escape(path)}"
    with pytest.raises(AssertionError, match=message):
        _assert_web_builder_inputs(dockerfile, ignore, _web_external_unit_dependencies(REPO_ROOT))


@pytest.mark.parametrize("helper", [
    "bounded-network-evidence.ts", "prod-api-response-evidence.ts", "cost-controls.ts",
    "ip-import-acknowledgements.ts", "public-release-identity.ts",
    "ip-portfolio-export-completion.ts",
    "ip18-owned-view-cleanup.ts",
])
def test_web_fixture_closure_rejects_omitted_direct_or_transitive_copy(helper: str) -> None:
    path = f"tests/e2e/support/{helper}"
    dockerfile = _read_repo_text("apps/web/Dockerfile").replace(f"COPY {path} /app/{path}", "")
    with pytest.raises(AssertionError, match=f"Missing builder input: {re.escape(path)}"):
        _assert_web_builder_inputs(
            dockerfile, _read_repo_text(".dockerignore"),
            _web_external_unit_dependencies(REPO_ROOT),
        )


@pytest.mark.parametrize("ignore_path", [".dockerignore", ".gcloudignore"])
@pytest.mark.parametrize("helper", [
    "bounded-network-evidence.ts", "prod-api-response-evidence.ts", "cost-controls.ts",
    "ip-import-acknowledgements.ts", "public-release-identity.ts",
    "ip-portfolio-export-completion.ts",
    "ip18-owned-view-cleanup.ts",
])
def test_web_fixture_closure_rejects_omitted_context_input(ignore_path: str, helper: str) -> None:
    path = f"tests/e2e/support/{helper}"
    ignore = _read_repo_text(ignore_path).replace(f"!{path}", "")
    with pytest.raises(AssertionError, match=f"Missing context input: {re.escape(path)}"):
        _assert_web_builder_inputs(
            _read_repo_text("apps/web/Dockerfile"), ignore,
            _web_external_unit_dependencies(REPO_ROOT),
        )


@pytest.mark.parametrize("ignore_path", [".dockerignore", ".gcloudignore"])
def test_web_fixture_closure_rejects_broad_test_admission(ignore_path: str) -> None:
    ignore = _read_repo_text(ignore_path) + "\n!tests/e2e/support/**\n"
    with pytest.raises(AssertionError, match="only its explicit dependency closure"):
        _assert_web_builder_inputs(
            _read_repo_text("apps/web/Dockerfile"), ignore,
            _web_external_unit_dependencies(REPO_ROOT),
        )


def test_web_builder_preserves_strict_colocated_unit_typechecking() -> None:
    config = json.loads(_read_repo_text("apps/web/tsconfig.json"))
    assert config["compilerOptions"]["strict"] is True
    assert {"**/*.ts", "**/*.tsx"} <= set(config["include"])
    assert config["exclude"] == ["node_modules"]
    assert "ignoreBuildErrors" not in _read_repo_text("apps/web/next.config.ts")
    assert (
        "RUN node /opt/caseops/scripts/mobile/npm-tooling.mjs run build"
        in _read_repo_text("apps/web/Dockerfile")
    )


@pytest.mark.skipif(os.name != "posix", reason="Container checkout modes use POSIX permissions")
@pytest.mark.parametrize("input_kind", ["regular", "absent", "symlink", "directory"])
def test_web_runner_normalizes_restrictive_native_link_input(
    tmp_path: Path, input_kind: str,
) -> None:
    runner = _read_repo_text("apps/web/Dockerfile").split("FROM trusted-base AS runner", 1)[1]
    runner_instructions = runner.replace("\\\n", " ").splitlines()
    copy_index = runner_instructions.index(
        "COPY --from=builder /app/apps/web/native-links ./native-links"
    )
    next_copy = next(index for index in range(copy_index + 1, len(runner_instructions))
                     if runner_instructions[index].startswith("COPY "))
    (normalization,) = [instruction.removeprefix("RUN ")
                        for instruction in runner_instructions[copy_index + 1:next_copy]
                        if instruction.startswith("RUN ")]
    runtime_check = runner_instructions[runner_instructions.index("USER nextjs") + 1]
    assert runtime_check.startswith("RUN test -x ./native-links && test ! -w ./native-links")

    config_dir = tmp_path / "native-links"
    config_dir.mkdir(mode=0o700)
    config = config_dir / "production.json"
    config_bytes = _native_link_config().encode("utf-8")
    target = tmp_path / "other.json"
    target.write_bytes(config_bytes)
    target.chmod(0o600)
    if input_kind == "regular":
        config.write_bytes(config_bytes)
        config.chmod(0o600)
    elif input_kind == "symlink":
        config.symlink_to(target)
    elif input_kind == "directory":
        config.mkdir(mode=0o700)

    try:
        result = subprocess.run(
            ["sh", "-ec", normalization], cwd=tmp_path,
            capture_output=True, text=True, timeout=5, check=False,
        )
        assert config_dir.stat().st_mode & 0o777 == 0o555
        if input_kind in {"symlink", "directory"}:
            assert result.returncode != 0
            assert target.stat().st_mode & 0o777 == 0o600
        else:
            assert result.returncode == 0, result.stderr
            if input_kind == "regular":
                assert config.stat().st_mode & 0o777 == 0o444
                assert config.read_bytes() == config_bytes
            else:
                assert list(config_dir.iterdir()) == []
    finally:
        config_dir.chmod(0o700)


WEB_REQUIRED_CHECK = "Web (typecheck + vitest + build)"
WEB_GATE_GUARD = (
    'echo "Changes classifier: $CHANGES_RESULT (run_web=$RUN_WEB)"\n'
    'echo "Web checks: $WEB_CHECKS_RESULT"\n'
    'echo "Web Docker builder: $WEB_DOCKER_BUILDER_RESULT"\n'
    'test "$CHANGES_RESULT" = success || exit 1\n'
    'if [ "$RUN_WEB" = true ]; then\n'
    '  test "$WEB_CHECKS_RESULT" = success && test "$WEB_DOCKER_BUILDER_RESULT" = success\n'
    'elif [ "$RUN_WEB" = false ]; then\n'
    '  test "$WEB_CHECKS_RESULT" = skipped && test "$WEB_DOCKER_BUILDER_RESULT" = skipped\n'
    'else\n'
    '  exit 1\n'
    'fi\n'
)
# The web job is the job main had before the split, without its image build,
# plus Chromium browser cache and shared e2e .next artifact upload.
WEB_JOB_STEPS = [
    ("actions/checkout@v4", None, None),
    ("actions/setup-node@v4", None, None),
    ("./.github/actions/node-trust", None, None),
    ("npm ci", None, None),
    ("npm run test:functional-qa-runner", None, None),
    ("node --experimental-strip-types --test scripts/summary-fixture-support.test.mjs",
     None, None),
    ("npm run typecheck:web", None, None),
    ("npm run typecheck:e2e", None, None),
    ("actions/cache@v4", None, None),
    ("npx --no-install playwright install chromium", None, None),
    ("pwsh -NoProfile -NonInteractive -File tests/e2e/fixtures/metadata-marker-runtime.ps1",
     None, 1),
    ("node --test scripts/tests/frontend-phase-scheduling.test.mjs", None, 2),
    ("npm run test:coverage --workspace @caseops/web", None, None),
    ("actions/upload-artifact@v4", "always()", None),
    ("actions/upload-artifact@v4", "always()", None),
    ("actions/upload-artifact@v4", "always()", None),
    ("npm run build:web", None, 12),
    ("tar -cf apps/web/e2e-next-build.tar --exclude='.next/cache' -C apps/web .next",
     "github.event_name != 'push' && needs.changes.outputs.run_e2e == 'true'", None),
    ("actions/upload-artifact@v4",
     "github.event_name != 'push' && needs.changes.outputs.run_e2e == 'true'", None),
]
JOB_RESULTS = ("success", "failure", "cancelled", "skipped")


def _assert_ci_required_web_check(workflow: dict) -> dict:
    jobs = workflow["jobs"]
    # Branch protection requires this name. It was the name of the job that
    # ran typecheck, vitest, the Next build and the Docker builder. The builder
    # now has its own job, so one gate job reports the name and needs both.
    reporters = [job_id for job_id, job in jobs.items() if job.get("name") == WEB_REQUIRED_CHECK]
    assert reporters == ["web-gate"], "one job, the gate, reports the required Web check"
    gate = jobs["web-gate"]
    assert set(gate) == {"name", "runs-on", "needs", "if", "timeout-minutes", "steps"}
    assert gate["needs"] == ["changes", "web", "web-docker-builder"]
    # always(): without it a failed need skips this job, and branch protection
    # accepts a skipped required check. !cancelled(): a cancelled run must not
    # keep this job queued and hold the branch's concurrency group.
    assert gate["if"] == "always() && !cancelled()"
    assert gate["runs-on"] == "ubuntu-24.04"
    assert gate["timeout-minutes"] == 5
    assert len(gate["steps"]) == 1
    guard = gate["steps"][0]
    assert set(guard) == {"name", "env", "run"}, "the guard is unconditional and never ignored"
    assert guard["env"] == {
        "CHANGES_RESULT": "${{ needs.changes.result }}",
        "RUN_WEB": "${{ needs.changes.outputs.run_web }}",
        "WEB_CHECKS_RESULT": "${{ needs.web.result }}",
        "WEB_DOCKER_BUILDER_RESULT": "${{ needs['web-docker-builder'].result }}",
    }
    assert guard["run"] == WEB_GATE_GUARD
    for needed in ("web", "web-docker-builder"):
        job = jobs[needed]
        assert job["needs"] == ["changes"], needed
        assert job["if"] == "needs.changes.outputs.run_web == 'true'", needed
        assert not job.get("continue-on-error", False), needed
        assert not any(step.get("continue-on-error", False) for step in job["steps"]), needed
    web = jobs["web"]
    assert web["timeout-minutes"] == 15
    assert [
        (step.get("run") or step.get("uses"), step.get("if"), step.get("timeout-minutes"))
        for step in web["steps"]
    ] == WEB_JOB_STEPS, "the web job keeps every step, condition and step limit it had"
    return guard


def _run_ci_web_gate_guard(
    guard: dict,
    web_result: str,
    builder_result: str,
    *,
    errexit: bool,
    changes_result: str = "success",
    run_web: str = "true",
) -> int:
    # GitHub runs a `run` step on Linux with `bash -e`. The guard must fail
    # closed with or without that flag.
    return subprocess.run(
        [_find_working_bash(), "--noprofile", "--norc", *(["-e"] if errexit else []),
         "-c", guard["run"]],
        env={
            **os.environ,
            "CHANGES_RESULT": changes_result,
            "RUN_WEB": run_web,
            "WEB_CHECKS_RESULT": web_result,
            "WEB_DOCKER_BUILDER_RESULT": builder_result,
        },
        capture_output=True, text=True, timeout=10, check=False,
    ).returncode


def _assert_ci_web_builder_gate(workflow: dict) -> None:
    jobs = workflow["jobs"]
    # The builder runs in its own job beside the Web job (whose 15-minute
    # budget it pushed past on slower runners). The Web job keeps its own Next
    # build. The required Web check and the App suite both need the builder, so
    # a failing image build still fails "Web (typecheck + vitest + build)" and
    # "Playwright app suite".
    _assert_ci_required_web_check(workflow)
    web, job = jobs["web"], jobs["web-docker-builder"]
    assert sum(step.get("run") == "npm run build:web" for step in web["steps"]) == 1
    assert not any(step.get("name") == "Web Docker builder" for step in web["steps"])
    assert job["name"] == "Web Docker builder"
    assert job["runs-on"] == "ubuntu-24.04"
    assert job["timeout-minutes"] == 15
    assert job["if"] == "needs.changes.outputs.run_web == 'true'"
    assert not job.get("continue-on-error", False)
    assert job["needs"] == ["changes"]
    assert "web-docker-builder" in jobs["e2e-projects"]["needs"]
    steps = job["steps"]
    assert steps[0] == {"uses": "actions/checkout@v4"}
    builders = [step for step in steps if step.get("name") == "Web Docker builder"]
    assert len(builders) == 1, "CI must build the actual web Docker builder"
    builder = builders[0]
    assert steps == [steps[0], builder], "the builder context must be the clean checkout"
    assert shlex.split(builder["run"]) == [
        "docker", "build", "--pull", "--target", "builder", "--file", "apps/web/Dockerfile",
        "--tag", "caseops-web-builder:${{ github.sha }}", ".",
    ]
    assert "if" not in builder and not builder.get("continue-on-error", False)
    assert builder.get("working-directory", ".") == "."
    assert workflow.get("defaults", {}).get("run", {}).get("working-directory", ".") == "."
    assert job.get("defaults", {}).get("run", {}).get("working-directory", ".") == "."
    assert builder["timeout-minutes"] == 12


def test_ci_web_builds_actual_root_context_builder_from_clean_checkout() -> None:
    _assert_ci_web_builder_gate(yaml.safe_load(_read_repo_text(".github/workflows/ci.yml")))


@pytest.mark.parametrize("old,new", [
    ("--target builder", "--target runner"),
    ("--file apps/web/Dockerfile", "--file apps/api/Dockerfile"),
    (' }}" .', ' }}" apps/web'),
    ("--pull ", ""),
])
def test_ci_web_builder_contract_rejects_context_or_target_drift(old: str, new: str) -> None:
    workflow = yaml.safe_load(_read_repo_text(".github/workflows/ci.yml"))
    _assert_ci_web_builder_gate(workflow)
    builder = next(step for step in workflow["jobs"]["web-docker-builder"]["steps"]
                   if step.get("name") == "Web Docker builder")
    assert old in builder["run"]
    builder["run"] = builder["run"].replace(old, new)
    with pytest.raises(AssertionError):
        _assert_ci_web_builder_gate(workflow)


@pytest.mark.parametrize("damage", [
    "not_needed_by_app_suite", "conditional_job", "ignored_job_failure",
    "host_install_in_context", "builder_back_in_web_job", "web_next_build_removed",
])
def test_ci_web_builder_job_stays_a_merge_gate(damage: str) -> None:
    workflow = yaml.safe_load(_read_repo_text(".github/workflows/ci.yml"))
    _assert_ci_web_builder_gate(workflow)
    jobs = workflow["jobs"]
    job = jobs["web-docker-builder"]
    if damage == "not_needed_by_app_suite":
        jobs["e2e-projects"]["needs"].remove("web-docker-builder")
    elif damage == "conditional_job":
        job["if"] = "github.event_name != 'push'"
    elif damage == "ignored_job_failure":
        job["continue-on-error"] = True
    elif damage == "host_install_in_context":
        job["steps"].insert(1, {"run": "npm ci"})
    elif damage == "builder_back_in_web_job":
        jobs["web"]["steps"].append(dict(job["steps"][-1]))
    else:
        jobs["web"]["steps"] = [step for step in jobs["web"]["steps"]
                                if step.get("run") != "npm run build:web"]
    with pytest.raises(AssertionError):
        _assert_ci_web_builder_gate(workflow)


def _assert_ci_web_gate_guard_fails_closed(guard: dict) -> None:
    for errexit in (True, False):
        for web_result in JOB_RESULTS:
            for builder_result in JOB_RESULTS:
                passed = _run_ci_web_gate_guard(
                    guard, web_result, builder_result, errexit=errexit, run_web="true",
                ) == 0
                assert passed is (web_result == "success" and builder_result == "success"), (
                    f"errexit={errexit} run_web=true web={web_result} "
                    f"builder={builder_result} passed={passed}"
                )
                skipped_passed = _run_ci_web_gate_guard(
                    guard, web_result, builder_result, errexit=errexit, run_web="false",
                ) == 0
                assert skipped_passed is (
                    web_result == "skipped" and builder_result == "skipped"
                ), (
                    f"errexit={errexit} run_web=false web={web_result} "
                    f"builder={builder_result} passed={skipped_passed}"
                )
        # Failing or missing changes classifier must fail closed.
        assert _run_ci_web_gate_guard(
            guard, "skipped", "skipped", errexit=errexit,
            changes_result="failure", run_web="false",
        ) != 0
        assert _run_ci_web_gate_guard(
            guard, "success", "success", errexit=errexit,
            changes_result="success", run_web="",
        ) != 0


def test_ci_required_web_check_passes_only_when_web_and_builder_both_succeed() -> None:
    workflow = yaml.safe_load(_read_repo_text(".github/workflows/ci.yml"))
    _assert_ci_web_gate_guard_fails_closed(_assert_ci_required_web_check(workflow))


@pytest.mark.parametrize("old,new", [
    ('test "$WEB_DOCKER_BUILDER_RESULT" = success', 'test "$WEB_DOCKER_BUILDER_RESULT" != failure'),
    (' && test "$WEB_DOCKER_BUILDER_RESULT" = success', ""),
    ('test "$WEB_CHECKS_RESULT" = success', 'test "$WEB_CHECKS_RESULT" != failure'),
    (" && test", " || test"),
    # Two statements pass a failed web job whenever the shell lacks errexit.
    (" && test", "\ntest"),
])
def test_ci_required_web_check_guard_rejects_weaker_scripts(old: str, new: str) -> None:
    workflow = yaml.safe_load(_read_repo_text(".github/workflows/ci.yml"))
    guard = _assert_ci_required_web_check(workflow)
    assert old in guard["run"]
    weakened = {**guard, "run": guard["run"].replace(old, new)}
    with pytest.raises(AssertionError):
        _assert_ci_web_gate_guard_fails_closed(weakened)


def _web_step(web: dict, command: str) -> dict:
    return next(step for step in web["steps"] if step.get("run") == command)


@pytest.mark.parametrize("damage", [
    "layout_before_the_split", "builder_split_without_a_gate", "gate_without_builder",
    "gate_without_web_job", "gate_skipped_when_a_need_fails", "gate_kept_after_cancellation",
    "gate_skips_pushes", "gate_ignored", "guard_conditional", "guard_ignored",
    "guard_reads_another_job", "guard_passes_on_a_push", "second_job_reports_the_name",
    "web_job_conditional", "web_job_ignored", "web_step_ignored", "web_typecheck_removed",
    "web_e2e_typecheck_removed", "web_runner_tests_conditional", "web_vitest_conditional",
    "web_next_build_limit_raised", "web_next_build_limit_removed", "web_limit_raised",
])
def test_ci_required_web_check_rejects_a_weaker_layout(damage: str) -> None:
    workflow = yaml.safe_load(_read_repo_text(".github/workflows/ci.yml"))
    _assert_ci_required_web_check(workflow)
    jobs = workflow["jobs"]
    web, gate = jobs["web"], jobs["web-gate"]
    guard = gate["steps"][0]
    if damage == "layout_before_the_split":
        # main before the builder got its own job: one job, no gate.
        web["name"] = WEB_REQUIRED_CHECK
        web["steps"].append(dict(jobs.pop("web-docker-builder")["steps"][-1]))
        del jobs["web-gate"]
    elif damage == "builder_split_without_a_gate":
        # The builder beside a Web check that no longer depends on it.
        web["name"] = WEB_REQUIRED_CHECK
        del jobs["web-gate"]
    elif damage == "gate_without_builder":
        gate["needs"] = ["web"]
    elif damage == "gate_without_web_job":
        gate["needs"] = ["web-docker-builder"]
    elif damage == "gate_skipped_when_a_need_fails":
        del gate["if"]
    elif damage == "gate_kept_after_cancellation":
        gate["if"] = "always()"
    elif damage == "gate_skips_pushes":
        gate["if"] = "github.event_name != 'push' && always() && !cancelled()"
    elif damage == "gate_ignored":
        gate["continue-on-error"] = True
    elif damage == "guard_conditional":
        guard["if"] = "failure()"
    elif damage == "guard_ignored":
        guard["continue-on-error"] = True
    elif damage == "guard_reads_another_job":
        guard["env"]["WEB_DOCKER_BUILDER_RESULT"] = "${{ needs.web.result }}"
    elif damage == "guard_passes_on_a_push":
        guard["run"] = '[ "$GITHUB_EVENT_NAME" = push ] && exit 0\n' + guard["run"]
    elif damage == "second_job_reports_the_name":
        jobs["web-docker-builder"]["name"] = WEB_REQUIRED_CHECK
    elif damage == "web_job_conditional":
        web["if"] = "github.event_name != 'push'"
    elif damage == "web_job_ignored":
        web["continue-on-error"] = True
    elif damage == "web_step_ignored":
        _web_step(web, "npm run test:coverage --workspace @caseops/web")["continue-on-error"] = True
    elif damage == "web_typecheck_removed":
        web["steps"].remove(_web_step(web, "npm run typecheck:web"))
    elif damage == "web_e2e_typecheck_removed":
        web["steps"].remove(_web_step(web, "npm run typecheck:e2e"))
    elif damage == "web_runner_tests_conditional":
        _web_step(web, "npm run test:functional-qa-runner")["if"] = "false"
    elif damage == "web_vitest_conditional":
        _web_step(web, "npm run test:coverage --workspace @caseops/web")["if"] = (
            "github.event_name != 'push'"
        )
    elif damage == "web_next_build_limit_raised":
        _web_step(web, "npm run build:web")["timeout-minutes"] = 20
    elif damage == "web_next_build_limit_removed":
        del _web_step(web, "npm run build:web")["timeout-minutes"]
    else:
        web["timeout-minutes"] = 20
    with pytest.raises(AssertionError):
        _assert_ci_required_web_check(workflow)


@pytest.mark.parametrize("job_id", ["api", "postgres-validation"])
def test_ci_aggregate_fails_closed_without_retaining_cancelled_runs(job_id: str) -> None:
    aggregate = yaml.safe_load(_read_repo_text(".github/workflows/ci.yml"))["jobs"][job_id]
    assert aggregate["if"] == "github.event_name != 'push' && always() && !cancelled()"
    expected_needs = (
        ["changes", "api-ruff", "api-test-shards", "statute-evidence"]
        if job_id == "api"
        else ["changes", "postgres-validation-shards"]
    )
    assert aggregate["needs"] == expected_needs
    failure_guard = aggregate["steps"][0]
    env_values = " ".join(str(v) for v in failure_guard.get("env", {}).values())
    for prerequisite in expected_needs:
        assert prerequisite in env_values
    assert "= success || exit 1" in failure_guard["run"]
    assert "exit 1" in failure_guard["run"]


def test_docker_acceptance_cleanup_includes_owned_profile_emulator() -> None:
    script = _read_repo_text("scripts/verify-docker.ps1")
    cleanup = [line.strip() for line in script.splitlines() if " down --volumes" in line]
    assert len(cleanup) == 2
    assert all("--profile acceptance --project-name $ComposeProject" in line for line in cleanup)
    assert all("--file $ComposeFile down --volumes --remove-orphans" in line for line in cleanup)
    assert "docker system prune" not in script


def test_docker_web_server_origin_is_not_the_browser_loopback_origin() -> None:
    web = yaml.safe_load(_read_repo_text("docker-compose.yml"))["services"]["web"]
    assert web["environment"]["CASEOPS_API_BASE_URL"] == "http://api:8000"
    assert web["environment"]["NEXT_PUBLIC_API_BASE_URL"] == (
        "${CASEOPS_DOCKER_PUBLIC_API_URL:-http://localhost:8000}"
    )
    script = _read_repo_text("scripts/verify-docker.ps1")
    assert "base!=='http://api:8000'" in script
    assert "exec --no-TTY web node -e $ServerOriginProbe" in script
    assert "AbortSignal.timeout(5000)" in script
    assert "Internal API identity mismatch" in script
    assert script.index("server-to-server API origin/identity preflight failed") < script.index(
        "running the complete PostgreSQL + pgvector validation suite",
    )


@pytest.mark.parametrize("ignore_path", ["apps/api/.gcloudignore", "apps/api/.dockerignore"])
def test_api_build_context_excludes_secret_and_cache_canaries(ignore_path: str) -> None:
    ignore_text = _read_repo_text(ignore_path)

    excluded_canaries = {
        ".env",
        ".env.cloud",
        ".env.production.local",
        ".venv/Scripts/python.exe",
        ".uv-cache/archive-v0/package.whl",
        "__pycache__/settings.cpython-313.pyc",
        ".pytest_cache/v/cache/nodeids",
        ".pytest-tmp/session/data",
        ".mypy_cache/3.13/cache.json",
        ".ruff_cache/content",
        "tests/test_deploy_prod_hardening.py",
    }
    for canary in excluded_canaries:
        assert _ignore_matches(ignore_text, canary), (
            f"{ignore_path} would include sensitive/cache canary {canary}"
        )

    assert not _ignore_matches(ignore_text, ".env.example")


@cache
def _find_working_bash() -> str:
    candidates: list[str | None]
    if os.name == "nt":
        git = shutil.which("git")
        discovered_git_bash = (
            str(Path(git).resolve().parents[1] / "bin" / "bash.exe") if git else None
        )
        candidates = [
            discovered_git_bash,
            r"C:\Program Files\Git\bin\bash.exe",
            r"C:\Program Files\Git\usr\bin\bash.exe",
            shutil.which("bash"),
        ]
    else:
        candidates = [shutil.which("bash")]
    for candidate in candidates:
        if not candidate or not Path(candidate).is_file():
            continue
        try:
            result = subprocess.run(
                [candidate, "--version"],
                capture_output=True,
                check=False,
                text=True,
                timeout=2,
            )
        except (OSError, subprocess.TimeoutExpired):
            continue
        if result.returncode == 0 and "GNU bash" in result.stdout:
            return candidate
    return pytest.skip("GNU bash is unavailable")


def _bash_path(path: Path) -> str:
    resolved = path.resolve()
    if os.name != "nt":
        return resolved.as_posix()
    drive = resolved.drive.rstrip(":").lower()
    return f"/{drive}{resolved.as_posix()[2:]}"


def _write_fake_executable(path: Path, source: str) -> None:
    path.write_text(source, encoding="utf-8", newline="\n")
    path.chmod(0o755)
    if os.name != "nt" and not os.access(path, os.X_OK):
        raise RuntimeError(
            "Deployment fixture is not executable; use an exec-enabled test "
            "filesystem so PATH cannot fall through to a real CLI."
        )


@pytest.mark.parametrize(
    ("dependencies", "expected_flags"),
    [('{"api":["clamav"]}', ["--depends-on", ""]), ("{}", []),
     ("", []), ('{"worker":["clamav"]}', [])],
)
def test_api_startup_dependency_removal_is_rerunnable(
    tmp_path: Path, dependencies: str, expected_flags: list[str]
) -> None:
    script = _read_repo_text("scripts/deploy-prod.sh")
    snippet = script.split("API_DEPENDENCY_FLAGS=()", 1)[1].split(
        "# Prepare only on canonical main", 1
    )[0]
    consumers = [line.strip().removesuffix("\\").strip()
                 for line in script.splitlines() if "API_DEPENDENCY_FLAGS[@]" in line]
    assert len(consumers) == 1
    fake = tmp_path / "gcloud"
    _write_fake_executable(
        fake, "#!/bin/sh\nprintf '%s' \"$TEST_DEPENDENCIES\"\n"
    )
    env = {**os.environ, "PATH": f"{tmp_path}{os.pathsep}{os.environ['PATH']}",
           "TEST_DEPENDENCIES": dependencies}
    result = subprocess.run(
        [_find_working_bash(), "-c", "set -euo pipefail\nREGION=local\nPROJECT=offline\n"
         "API_DEPENDENCY_FLAGS=()" + snippet
         + '\nprintf "<%s>" ' + consumers[0]],
        env=env, capture_output=True, text=True, timeout=5, check=False,
    )
    assert result.returncode == 0, result.stderr
    assert result.stdout == ("".join(f"<{flag}>" for flag in expected_flags) or "<>")


@pytest.mark.parametrize("dependencies", ["invalid-json", "[]", "null"])
def test_api_startup_dependency_rejects_invalid_runtime_metadata(
    tmp_path: Path, dependencies: str
) -> None:
    script = _read_repo_text("scripts/deploy-prod.sh")
    snippet = script.split("API_DEPENDENCY_FLAGS=()", 1)[1].split(
        "# Prepare only on canonical main", 1
    )[0]
    _write_fake_executable(
        tmp_path / "gcloud", "#!/bin/sh\nprintf '%s' \"$TEST_DEPENDENCIES\"\n"
    )
    result = subprocess.run(
        [_find_working_bash(), "-c", "set -euo pipefail\nREGION=local\nPROJECT=offline\n"
         "API_DEPENDENCY_FLAGS=()" + snippet + "\nprintf 'UNSAFE_CONTINUATION'"],
        env={**os.environ, "PATH": f"{tmp_path}{os.pathsep}{os.environ['PATH']}",
             "TEST_DEPENDENCIES": dependencies},
        capture_output=True, text=True, timeout=5, check=False,
    )
    assert result.returncode != 0
    assert "UNSAFE_CONTINUATION" not in result.stdout


@pytest.mark.skipif(os.name == "nt", reason="POSIX mount execution policy")
def test_fake_cli_rejects_non_executable_filesystem(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(os, "access", lambda path, mode: False)
    with pytest.raises(RuntimeError, match="PATH cannot fall through to a real CLI"):
        _write_fake_executable(tmp_path / "git", "#!/bin/sh\nexit 0\n")


def _a0_fingerprint_json() -> str:
    datasets = {
        "ip_rule_sets": {
            "content_sha256": "1" * 64,
            "count": 0,
            "max_timestamp": None,
            "max_timestamps": {"created_at": None},
        },
        "ip_rule_versions": {
            "content_sha256": "2" * 64,
            "count": 0,
            "max_timestamp": None,
            "max_timestamps": {
                "activated_at": None,
                "created_at": None,
                "disabled_at": None,
                "fixtures_passed_at": None,
            },
        },
        "company_ip_rule_policies": {
            "content_sha256": "3" * 64,
            "count": 0,
            "max_timestamp": None,
            "max_timestamps": {"created_at": None, "updated_at": None},
        },
        "audit_events_ip_rule_governance": {
            "content_sha256": "4" * 64,
            "count": 0,
            "max_timestamp": None,
            "max_timestamps": {"created_at": None},
        },
    }
    body = {
        "database_context": {
            "alembic_heads": ["20260813_0002"],
            "database_schema": "public",
            "dialect": "postgresql",
        },
        "datasets": datasets,
        "schema_version": 1,
        "scope": {
            "audit_filter": {
                "action_prefix": "ip.rule_version.",
                "match": "action_prefix_or_target_type",
                "target_types": [
                    "company_ip_rule_policy",
                    "ip_rule_set",
                    "ip_rule_version",
                ],
            },
            "datasets": [
                "ip_rule_sets",
                "ip_rule_versions",
                "company_ip_rule_policies",
                "audit_events_ip_rule_governance",
            ],
            "read_control": {
                "statement_timeout_ms": 60_000,
                "stream_batch_size": 500,
            },
        },
    }
    canonical = json.dumps(body, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
    snapshot = {
        **body,
        "captured_at": "2026-08-14T16:00:00.000000Z",
        "overall_sha256": hashlib.sha256(canonical.encode()).hexdigest(),
    }
    return json.dumps(snapshot, separators=(",", ":"), sort_keys=True)


def _a0_qa_job_json(
    image: str,
    generation: int,
    *,
    execution_count: int = 9,
    release_sha: str | None = None,
    latest_execution: str = "caseops-ip-qa-bootstrap-old",
) -> str:
    environment = [
        {
            "name": "CASEOPS_AUTO_MIGRATE",
            "value": "false",
        }
    ]
    if release_sha is not None:
        environment.append(
            {
                "name": "CASEOPS_QA_RELEASE_SHA",
                "value": release_sha,
            }
        )
    return json.dumps(
        {
            "metadata": {"generation": generation},
            "spec": {
                "template": {
                    "metadata": {
                        "annotations": {
                            "client.knative.dev/nonce": f"nonce-{generation}",
                            "run.googleapis.com/execution-environment": "gen2",
                            "run.googleapis.com/cloudsql-instances": (
                                "perfect-period-305406:asia-south1:caseops-db"
                            ),
                        }
                    },
                    "spec": {
                        "taskCount": 1,
                        "template": {
                            "spec": {
                                "containers": [
                                    {
                                        "args": [],
                                        "command": ["caseops-bootstrap-ip-production-qa"],
                                        "env": environment,
                                        "image": image,
                                    }
                                ],
                                "maxRetries": 0,
                                "serviceAccountName": (
                                    "caseops-runtime@perfect-period-305406.iam.gserviceaccount.com"
                                ),
                                "timeoutSeconds": 600,
                            }
                        },
                    },
                }
            },
            "status": {
                "conditions": [{"status": "True", "type": "Ready"}],
                "executionCount": execution_count,
                "latestCreatedExecution": {"name": latest_execution},
                "observedGeneration": generation,
            },
        },
        separators=(",", ":"),
    )


def _qa_execution_json(*, job_generation: int, succeeded: bool = True) -> str:
    return json.dumps(
        {
            "metadata": {
                "labels": {
                    "run.googleapis.com/job": "caseops-ip-qa-bootstrap",
                    "run.googleapis.com/jobGeneration": str(job_generation),
                },
                "name": (
                    "caseops-ip-qa-bootstrap-new"
                    if job_generation == 5
                    else "caseops-ip-qa-bootstrap-old"
                ),
            },
            "status": {
                "conditions": [
                    {
                        "status": "True" if succeeded else "False",
                        "type": "Completed",
                    }
                ]
            },
        },
        separators=(",", ":"),
    )


def _a0_fingerprint_job_json(image: str) -> str:
    return json.dumps(
        {
            "metadata": {
                "generation": 2,
                "labels": {
                    "caseops-control": "ip-rule-fingerprint",
                    "caseops-release": "abcdef1234567890abcdef1234567890abcdef12",
                },
            },
            "spec": {
                "template": {
                    "metadata": {
                        "annotations": {
                            "run.googleapis.com/cloudsql-instances": (
                                "perfect-period-305406:asia-south1:caseops-db"
                            )
                        }
                    },
                    "spec": {
                        "taskCount": 1,
                        "template": {
                            "spec": {
                                "containers": [
                                    {
                                        "args": [
                                            "-m",
                                            "caseops_api.scripts.ip_rule_governance_fingerprint",
                                        ],
                                        "command": ["python"],
                                        "env": [
                                            {"name": "CASEOPS_ENV", "value": "cloud"},
                                            {
                                                "name": "CASEOPS_AUTO_MIGRATE",
                                                "value": "false",
                                            },
                                            {
                                                "name": "CASEOPS_AUTH_SECRET",
                                                "valueFrom": {
                                                    "secretKeyRef": {
                                                        "key": "latest",
                                                        "name": "caseops-auth-secret",
                                                    }
                                                },
                                            },
                                            {
                                                "name": "CASEOPS_DATABASE_URL",
                                                "valueFrom": {
                                                    "secretKeyRef": {
                                                        "key": "latest",
                                                        "name": "caseops-database-url",
                                                    }
                                                },
                                            },
                                        ],
                                        "image": image,
                                    }
                                ],
                                "maxRetries": 0,
                                "serviceAccountName": (
                                    "caseops-runtime@perfect-period-305406.iam.gserviceaccount.com"
                                ),
                                "timeoutSeconds": 600,
                            }
                        },
                    },
                }
            },
            "status": {
                "conditions": [{"status": "True", "type": "Ready"}],
                "observedGeneration": 2,
            },
        },
        separators=(",", ":"),
    )


def _a0_execution_json(
    image: str,
    *,
    succeeded: bool = True,
    expected_sha: str | None = None,
    execution_name: str = "caseops-ip-rule-governance-fingerprint-a0-test",
) -> str:
    arguments = ["-m", "caseops_api.scripts.ip_rule_governance_fingerprint"]
    if expected_sha is not None:
        arguments.append(f"--expect-sha256={expected_sha}")
    return json.dumps(
        {
            "metadata": {"name": execution_name},
            "spec": {
                "taskCount": 1,
                "template": {
                    "spec": {
                        "containers": [
                            {
                                "args": arguments,
                                "command": ["python"],
                                "image": image,
                            }
                        ]
                    }
                },
            },
            "status": {
                "completionTime": "2026-08-14T16:00:02Z",
                "conditions": [{"status": "True" if succeeded else "False", "type": "Completed"}],
                "failedCount": 0 if succeeded else 1,
                "startTime": "2026-08-14T16:00:01Z",
                "succeededCount": 1 if succeeded else 0,
            },
        },
        separators=(",", ":"),
    )


def _a0_pending_execution_json(image: str) -> str:
    value = json.loads(_a0_execution_json(image))
    value["status"] = {
        "conditions": [{"status": "Unknown", "type": "Completed"}],
        "startTime": "2026-08-14T16:00:01Z",
    }
    return json.dumps(value, separators=(",", ":"))


FAKE_IMMUTABLE_API_IMAGE = (
    "asia-south1-docker.pkg.dev/perfect-period-305406/caseops-images/caseops-api@sha256:"
    + "a" * 64
)


def _migration_job_payload(image: str, *, drift: str | None = None) -> dict[str, object]:
    """Return caseops-migrate-job as `jobs describe` reads it back, with one drift.

    The unmodified payload is the live job's contract as read on 2026-09-27.
    """

    environment = {
        "CASEOPS_ENV": "cloud",
        "CASEOPS_AUTO_MIGRATE": "false",
        "CASEOPS_MIGRATION_DB_CONNECT_TIMEOUT_SECONDS": "10",
        "CASEOPS_MIGRATION_DB_STATEMENT_TIMEOUT_MS": "900000",
        "CASEOPS_MIGRATION_DB_LOCK_TIMEOUT_MS": "5000",
        "CASEOPS_MIGRATION_DB_IDLE_TRANSACTION_TIMEOUT_MS": "60000",
    }
    secrets = {
        "CASEOPS_DATABASE_URL": ("caseops-database-url", "latest"),
        "CASEOPS_AUTH_SECRET": ("caseops-auth-secret", "latest"),
    }
    container: dict[str, object] = {
        "image": image,
        "command": ["python"],
        "args": ["-m", "alembic", "upgrade", "head"],
        "resources": {"limits": {"cpu": "1000m", "memory": "512Mi"}},
    }
    containers = [container]
    execution: dict[str, object] = {"taskCount": 1, "parallelism": 1}
    task: dict[str, object] = {
        "serviceAccountName": "caseops-runtime@perfect-period-305406.iam.gserviceaccount.com",
        "maxRetries": 1,
        "timeoutSeconds": "1800",
    }
    annotations = {
        "run.googleapis.com/cloudsql-instances": "perfect-period-305406:asia-south1:caseops-db"
    }
    if drift == "whole-cpu":
        # Not drift: `--cpu 1` reads back as "1", the live job as "1000m".
        container["resources"] = {"limits": {"cpu": "1", "memory": "512Mi"}}
    elif drift == "lock-timeout":
        environment["CASEOPS_MIGRATION_DB_LOCK_TIMEOUT_MS"] = "424242"
    elif drift == "auto-migrate-unset":
        del environment["CASEOPS_AUTO_MIGRATE"]
    elif drift == "extra-variable":
        environment["CASEOPS_EXTRA_TOKEN"] = "canary-extra-value"
    elif drift == "retired-manifest-command":
        container["command"] = ["python", "-m", "alembic", "upgrade", "head"]
        del container["args"]
    elif drift == "pinned-secret":
        secrets["CASEOPS_AUTH_SECRET"] = ("caseops-auth-secret", "7")
    elif drift == "cloud-sql-unset":
        annotations.clear()
    elif drift == "service-account":
        task["serviceAccountName"] = "default-compute@developer.gserviceaccount.com"
    elif drift == "stale-image":
        container["image"] = image.replace("a" * 64, "b" * 64)
    elif drift == "task-timeout":
        task["timeoutSeconds"] = "600"
    elif drift == "retries":
        task["maxRetries"] = 3
    elif drift == "memory":
        container["resources"] = {"limits": {"cpu": "1000m", "memory": "2Gi"}}
    elif drift == "second-container":
        containers.append({"image": "clamav/clamav:1.4"})
    elif drift == "task-count":
        execution["taskCount"] = 8
    elif drift == "task-count-unset":
        del execution["taskCount"]
    elif drift == "parallelism":
        execution["parallelism"] = 0
    elif drift == "parallelism-unset":
        del execution["parallelism"]
    elif drift == "parallel-migrations":
        execution.update(taskCount=8, parallelism=8)
    elif drift is not None:
        raise AssertionError(f"unknown migration job drift {drift!r}")
    container["env"] = [{"name": name, "value": value} for name, value in environment.items()] + [
        {"name": name, "valueFrom": {"secretKeyRef": {"name": secret, "key": version}}}
        for name, (secret, version) in secrets.items()
    ]
    task["containers"] = containers
    execution["template"] = {"spec": task}
    return {
        "spec": {
            "template": {
                "metadata": {"annotations": annotations},
                "spec": execution,
            }
        }
    }


def _deploy_constants(*names: str) -> dict[str, str]:
    values: dict[str, str] = {}
    for line in _read_repo_text("scripts/deploy-prod.sh").splitlines():
        name, separator, value = line.partition("=")
        if separator and name in names:
            values.setdefault(name, value.strip('"'))
    assert set(values) == set(names), names
    return values


def _run_migration_readback(payload: dict[str, object]) -> subprocess.CompletedProcess[str]:
    """Execute deploy-prod.sh's own migrate-job readback against one payload."""

    script = _read_repo_text("scripts/deploy-prod.sh").replace("\r\n", "\n")
    describe = script.index('MIGRATION_JOB_JSON=$(gcloud run jobs describe "${MIGRATION_JOB}"')
    start = script.index("python - <<'PY'\n", describe) + len("python - <<'PY'\n")
    readback = script[start : script.index("\nPY\n", start)]
    env = {
        **os.environ,
        **_deploy_constants(
            "PROJECT",
            "REGION",
            "MIGRATION_TASK_TIMEOUT",
            "MIGRATION_DB_CONNECT_TIMEOUT_SECONDS",
            "MIGRATION_DB_STATEMENT_TIMEOUT_MS",
            "MIGRATION_DB_LOCK_TIMEOUT_MS",
            "MIGRATION_DB_IDLE_TRANSACTION_TIMEOUT_MS",
        ),
        "API_IMMUTABLE_IMAGE": FAKE_IMMUTABLE_API_IMAGE,
        "MIGRATION_JOB_JSON": json.dumps(payload),
    }
    return subprocess.run(
        [sys.executable, "-c", readback],
        env=env,
        capture_output=True,
        check=False,
        text=True,
        timeout=30,
    )


def _security_gate_payloads() -> dict:
    sha = "abcdef1234567890abcdef1234567890abcdef12"
    names = (
        "npm audit (high+critical)", "pip-audit (high+critical)",
        "Secret scan (gitleaks)", "License allow-list",
        "OpenAPI -> generated client clean diff (QG-API-012, P1-010)",
        "Cloud Run manifests use secret refs (QG-OPS-006)",
        "JS workspace production lock policy", "Native Cloud Build web upload context",
    )
    run = {
        "id": 101, "workflow_id": 500, "run_number": 20, "run_attempt": 1,
        "name": "Security", "path": ".github/workflows/security.yml",
        "head_sha": sha, "head_branch": "main", "event": "push",
        "status": "completed", "conclusion": "success",
        "created_at": "2026-10-01T00:00:00Z", "updated_at": "2026-10-01T00:02:00Z",
        "repository": {"full_name": "mishrasanjeev/caseops"},
        "head_repository": {"full_name": "mishrasanjeev/caseops"},
    }
    jobs = [{
        "id": 1000 + index, "run_id": 101, "run_attempt": 1,
        "workflow_name": "Security", "head_branch": "main", "head_sha": sha,
        "name": name, "status": "completed", "conclusion": "success",
        "started_at": "2026-10-01T00:00:00Z", "completed_at": "2026-10-01T00:02:00Z",
        "steps": [{"name": "Verify", "status": "completed", "conclusion": "success"}],
    } for index, name in enumerate(names)]
    return {
        "workflow": {"id": 500, "name": "Security",
                     "path": ".github/workflows/security.yml", "state": "active"},
        "runs": {"total_count": 1, "workflow_runs": [run]},
        "jobs": {"total_count": len(jobs), "jobs": jobs},
    }


def _disabled_governance_state() -> dict[str, object]:
    return {
        "schema_version": 1,
        "enabled": False,
        "rollout_expires_at": None,
        "approved_by": None,
        "evidence": None,
    }


def _run_deploy_with_fakes(
    tmp_path: Path,
    *arguments: str,
    git_status: str = "",
    native_status_root: Path | None = None,
    curl_mode: str = "ok",
    traffic_mode: str = "ok",
    expected_tag: str = "abcdef1",
    a0_mode: str | None = None,
    gh_mode: str = "ok",
    index_health_mode: str = "ok",
    qa_execution_drift: bool = False,
    qa_already_completed: bool = False,
    qa_already_failed: bool = False,
    migration_job_drift: str | None = None,
    migration_job_missing: bool = False,
    python_crlf: bool = False,
    main_drift_after_fetches: int | None = None,
    local_branch: str | None = "main",
    local_main_sha: str = "abcdef1234567890abcdef1234567890abcdef12",
    private_projection_scheduler_hold: str | None = None,
    active_prod_verify_runs: str = "",
    artifact_describe_failures: int = 0,
    rate_identity_mode: str = "ok",
    document_worker_mode: str = "ok",
    portfolio_export_mode: str = "ok",
    backup_mode: str = "ok",
    security_mode: str = "ok",
    security_post_build_mode: str = "ok",
    governance_state: dict[str, object] | None = None,
    committed_files: tuple[str, ...] = (),
    a1_migration: bool = True,
    live_governance_flag: str = "false",
    live_governance_expiry: str | None = None,
    native_link_config: str | None = None,
    native_secret_state: str = "ENABLED",
    sarvam_secret_state: str = "ENABLED",
    gemini_secret_state: str = "",
    probe_vertex_drafting: str | None = None,
    probe_vertex_fallback: str | None = None,
    vertex_probe_mode: str = "ok",
    run_missing_hc_ingest: str | None = None,
    run_judgment_crawler_backfill: str | None = None,
    run_corpus_s3_sync_now: str | None = None,
    run_qa_bot_cleanup: str | None = None,
    run_test_legal_synthetic_cleanup: str | None = None,
    voyage_secret_state: str = "ENABLED",
    sql_disk_gb: str = "200",
) -> subprocess.CompletedProcess[str]:
    fake_bin = tmp_path / "fake-bin"
    fake_bin.mkdir()
    gcloud_log = tmp_path / "gcloud.log"
    # Keep the synthetic commit independent of ambient rollout state. The actual
    # committed policy has a separate positive replay with its exact evidence.
    (tmp_path / "live-governance-flag").write_text(live_governance_flag, encoding="utf-8")
    if live_governance_expiry is not None:
        (tmp_path / "live-governance-expiry").write_text(
            live_governance_expiry, encoding="utf-8"
        )
    security_payloads = tmp_path / "security-payloads.json"
    security_payloads.write_text(json.dumps(_security_gate_payloads()), encoding="utf-8")

    _write_fake_executable(
        fake_bin / "git",
        """#!/usr/bin/env bash
set -euo pipefail
if [[ "$*" == "symbolic-ref --quiet --short HEAD" ]]; then
  [[ -n "${FAKE_LOCAL_BRANCH}" ]] || exit 1
  printf '%s\n' "${FAKE_LOCAL_BRANCH}"
  exit 0
fi
if [[ "$*" == "rev-parse --verify refs/heads/main^{commit}" ]]; then
  [[ -n "${FAKE_LOCAL_MAIN_SHA}" ]] || exit 128
  printf '%s\n' "${FAKE_LOCAL_MAIN_SHA}"
  exit 0
fi
if [[ "$1" == "fetch" ]]; then
  printf '%s\n' "$*" >> "${FAKE_GIT_LOG}"
  fetch_count=0
  if [[ -f "${FAKE_GIT_FETCH_COUNT}" ]]; then
    fetch_count=$(cat "${FAKE_GIT_FETCH_COUNT}")
  fi
  fetch_count=$((fetch_count + 1))
  printf '%s\n' "${fetch_count}" > "${FAKE_GIT_FETCH_COUNT}"
  exit 0
fi
if [[ "$1" == "ls-remote" ]]; then
  printf '%s\n' "$*" >> "${FAKE_GIT_LOG}"
  fetch_count=0
  if [[ -f "${FAKE_GIT_FETCH_COUNT}" ]]; then
    fetch_count=$(cat "${FAKE_GIT_FETCH_COUNT}")
  fi
  fetch_count=$((fetch_count + 1))
  printf '%s\n' "${fetch_count}" > "${FAKE_GIT_FETCH_COUNT}"
  if [[ "${FAKE_MAIN_DRIFT_AFTER_FETCHES}" -gt 0 && \
    "${fetch_count}" -ge "${FAKE_MAIN_DRIFT_AFTER_FETCHES}" ]]; then
    printf '%s\trefs/heads/main\n' "dddddddddddddddddddddddddddddddddddddddd"
  else
    printf '%s\trefs/heads/main\n' "abcdef1234567890abcdef1234567890abcdef12"
  fi
  exit 0
fi
if [[ "$1" == "status" ]]; then
  if [[ -n "${FAKE_NATIVE_GIT:-}" ]]; then
    printf '%s\n' "$@" > "${FAKE_NATIVE_GIT_STATUS_ARGS}"
    exec "${FAKE_NATIVE_GIT}" -C "${FAKE_NATIVE_GIT_STATUS_ROOT}" "$@"
  fi
  if [[ -n "${FAKE_GIT_STATUS:-}" ]]; then
    printf '%s\n' "${FAKE_GIT_STATUS}"
  fi
  exit 0
fi
if [[ "$1" == "rev-parse" && "$*" == *"--short=7"* ]]; then
  printf '%s\n' "abcdef1"
  exit 0
fi
if [[ "$1" == "rev-parse" && "$*" == *"1111111"* ]]; then
  printf '%s\n' "1111111111111111111111111111111111111111"
  exit 0
fi
if [[ "$1" == "rev-parse" && "$*" == *"refs/remotes/origin/main"* ]]; then
  fetch_count=0
  if [[ -f "${FAKE_GIT_FETCH_COUNT}" ]]; then
    fetch_count=$(cat "${FAKE_GIT_FETCH_COUNT}")
  fi
  if [[ "${FAKE_MAIN_DRIFT_AFTER_FETCHES}" -gt 0 && \
    "${fetch_count}" -ge "${FAKE_MAIN_DRIFT_AFTER_FETCHES}" ]]; then
    printf '%s\n' "dddddddddddddddddddddddddddddddddddddddd"
  else
    printf '%s\n' "abcdef1234567890abcdef1234567890abcdef12"
  fi
  exit 0
fi
if [[ "$1" == "rev-parse" ]]; then
  printf '%s\n' "abcdef1234567890abcdef1234567890abcdef12"
  exit 0
fi
if [[ "$1" == "show" && \
  "$2" == "abcdef1234567890abcdef1234567890abcdef12:apps/web/native-links/production.json" ]]; then
  printf '%s' "${FAKE_NATIVE_LINK_CONFIG}"
  exit 0
fi
if [[ "$1" == "show" && \
  "$2" == "abcdef1234567890abcdef1234567890abcdef12:deploy/ip-rule-governance-state.json" ]]; then
  printf '%s\n' "${FAKE_GOVERNANCE_STATE}"
  exit 0
fi
if [[ "$1 $2" == "cat-file -t" && "$3" == abcdef1234567890abcdef1234567890abcdef12:* ]]; then
  while IFS= read -r committed; do
    if [[ -n "${committed}" && "${committed}" == "${3#*:}" ]]; then
      printf '%s\n' blob
      exit 0
    fi
  done <<< "${FAKE_COMMITTED_FILES}"
  printf '%s\n' "fatal: path is not in the fake release commit" >&2
  exit 128
fi
if [[ "$1" == "grep" ]]; then
  # Search the real checked-out commit, so the release pattern is proven
  # against the real A1 migration rather than a fixture shaped to match it.
  [[ "${FAKE_A1_MIGRATION}" == "present" ]] || exit 1
  arguments=()
  for argument in "$@"; do
    if [[ "${argument}" == "abcdef1234567890abcdef1234567890abcdef12" ]]; then
      arguments+=(HEAD)
    else
      arguments+=("${argument}")
    fi
  done
  exec "${FAKE_REAL_GIT}" "${arguments[@]}"
fi
exit 91
""",
    )
    _write_fake_executable(
        fake_bin / "gcloud",
        """#!/usr/bin/env bash
set -euo pipefail
for argument in "$@"; do
  if [[ "${argument}" == caseops-ip-qa-bootstrap-* && \
    "${argument}" == *$'\\r'* ]]; then
    printf 'carriage return reached QA execution name: %q\n' "${argument}" >&2
    exit 97
  fi
done
printf '%s\n' "$*" >> "${FAKE_GCLOUD_LOG}"
if [[ "${1:-} ${2:-} ${3:-}" == "run services describe" && \
  " $* " != *" --project perfect-period-305406 "* ]]; then
  printf '%s\n' 'Cloud Run service description requires an explicit release project.' >&2
  exit 98
fi
if [[ "$*" == "secrets versions describe latest --secret caseops-sarvam-api-key "* ]]; then
  printf '%s\n' "${FAKE_SARVAM_SECRET_STATE}"
  exit 0
fi
if [[ "$*" == "secrets versions describe latest --secret caseops-gemini-api-key "* ]]; then
  if [[ -n "${FAKE_GEMINI_SECRET_STATE}" ]]; then
    printf '%s\n' "${FAKE_GEMINI_SECRET_STATE}"
    exit 0
  fi
  exit 1
fi
if [[ "$*" == "secrets versions describe latest --secret caseops-native-signing-secret "* ]]; then
  printf '%s\n' "${FAKE_NATIVE_SECRET_STATE}"
  exit 0
fi
if [[ "$*" == "secrets versions describe latest --secret caseops-voyage-api-key "* ]]; then
  printf '%s\n' "${FAKE_VOYAGE_SECRET_STATE}"
  exit 0
fi
if [[ "$*" == "sql instances describe caseops-db "* && "$*" == *"settings.dataDiskSizeGb"* ]]; then
  printf '%s\n' "${FAKE_SQL_DISK_GB}"
  exit 0
fi
if [[ "$*" == "sql instances describe caseops-db "* && \
  "$*" == *"settings.storageAutoResize"* ]]; then
  printf '%s\n' "True"
  exit 0
fi
if [[ "$*" == *"run jobs execute caseops-probe-vertex-gemini"* ]]; then
  if [[ "${FAKE_VERTEX_PROBE_MODE}" == "fail" ]]; then
    exit 1
  fi
  exit 0
fi
if [[ "$*" == "run deploy caseops-api "* ]]; then
  # Apply the api container's governance edits as gcloud does: removals of
  # present keys first (absent keys are ignored), then updates.
  container=""
  previous=""
  updates=""
  for argument in "$@"; do
    if [[ "${previous}" == "--container" ]]; then
      container="${argument}"
    elif [[ "${container}" == "api" && "${previous}" == "--remove-env-vars" && \
      ",${argument}," == *",CASEOPS_IP_RULE_GOVERNANCE_ROLLOUT_EXPIRES_AT,"* ]]; then
      rm -f -- "${FAKE_LIVE_GOVERNANCE_EXPIRY}"
    elif [[ "${container}" == "api" && "${previous}" == "--update-env-vars" ]]; then
      updates="${argument#^|^}"
    fi
    previous="${argument}"
  done
  IFS='|' read -ra assignments <<< "${updates}"
  for assignment in "${assignments[@]}"; do
    case "${assignment}" in
      CASEOPS_IP_RULE_GOVERNANCE_ENABLED=*)
        printf '%s' "${assignment#*=}" > "${FAKE_LIVE_GOVERNANCE_FLAG}" ;;
      CASEOPS_IP_RULE_GOVERNANCE_ROLLOUT_EXPIRES_AT=*)
        printf '%s' "${assignment#*=}" > "${FAKE_LIVE_GOVERNANCE_EXPIRY}" ;;
    esac
  done
fi
if [[ "$*" == *"run jobs execute caseops-db-index-health"* && \
  "${FAKE_INDEX_HEALTH_MODE}" == "fail" ]]; then
  exit 56
elif [[ "$*" == *"artifacts docker images describe"* ]]; then
  count=0
  if [[ -f "${FAKE_ARTIFACT_DESCRIBE_COUNT}" ]]; then
    count=$(cat "${FAKE_ARTIFACT_DESCRIBE_COUNT}")
  fi
  count=$((count + 1))
  printf '%s\n' "${count}" > "${FAKE_ARTIFACT_DESCRIBE_COUNT}"
  if [[ "${count}" -le "${FAKE_ARTIFACT_DESCRIBE_FAILURES}" ]]; then
    exit 57
  fi
  printf '%s\n' 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
elif [[ "$*" == *"run jobs describe caseops-migrate-job"* && "$*" != *"--format=json"* && \
  "${FAKE_MIGRATION_JOB_MISSING}" == "true" && ! -f "${FAKE_MIGRATION_JOB_CREATED}" ]]; then
  printf '%s\n' 'ERROR: (gcloud.run.jobs.describe) Cannot find job [caseops-migrate-job].' >&2
  exit 1
elif [[ "$*" == *"run jobs create caseops-migrate-job"* ]]; then
  touch "${FAKE_MIGRATION_JOB_CREATED}"
elif [[ "$*" == *"run jobs describe caseops-migrate-job"* && "$*" == *"--format=json"* ]]; then
  printf '%s\n' "${FAKE_MIGRATION_JOB_JSON}"
elif [[ "$*" == *"run jobs update caseops-ip-qa-bootstrap"* ]]; then
  touch "${FAKE_QA_UPDATED}"
elif [[ "$*" == *"run jobs execute caseops-ip-qa-bootstrap"* ]]; then
  touch "${FAKE_QA_EXECUTED}"
elif [[ "$*" == *"run jobs describe caseops-ip-qa-bootstrap"* && "$*" == *"--format=json"* ]]; then
  if [[ -f "${FAKE_QA_EXECUTED}" ]]; then
    printf '%s\n' "${FAKE_QA_EXECUTED_JSON}"
  elif [[ -f "${FAKE_QA_UPDATED}" ]]; then
    printf '%s\n' "${FAKE_QA_AFTER_JSON}"
  else
    printf '%s\n' "${FAKE_QA_BEFORE_JSON}"
  fi
elif [[ "$*" == *"run jobs executions describe caseops-ip-qa-bootstrap-new"* ]]; then
  printf '%s\n' "${FAKE_QA_NEW_EXECUTION_JSON}"
elif [[ "$*" == *"run jobs executions describe caseops-ip-qa-bootstrap-old"* ]]; then
  printf '%s\n' "${FAKE_QA_OLD_EXECUTION_JSON}"
elif [[ "$*" == *"run jobs executions list"* ]]; then
  printf '%s\n' "${FAKE_EXECUTIONS_JSON}"
elif [[ "$*" == *"run jobs describe caseops-ip-rule-governance-fingerprint-a0"* ]]; then
  printf '%s\n' "${FAKE_FINGERPRINT_JOB_JSON}"
elif [[ "$*" == *"run jobs execute caseops-ip-rule-governance-fingerprint-a0"* ]]; then
  printf '%s\n' '{"metadata":{"name":"caseops-ip-rule-governance-fingerprint-a0-test"}}'
elif [[ "$*" == *"run jobs executions describe"* && \
  "$*" == *"caseops-ip-rule-governance-fingerprint-a0-test"* ]]; then
  if [[ "${FAKE_A0_MODE}" == pending-structured* && \
    ! -f "${FAKE_EXECUTION_POLLED}" ]]; then
    touch "${FAKE_EXECUTION_POLLED}"
    printf '%s\n' "${FAKE_PENDING_EXECUTION_JSON}"
  else
    printf '%s\n' "${FAKE_EXECUTION_JSON}"
  fi
elif [[ "$*" == *"logging read"* && "$*" == *"stdout"* ]]; then
  if [[ "${FAKE_A0_MODE}" == "pending-structured-timeout" ]]; then
    exit 124
  elif [[ "${FAKE_A0_MODE}" == "pending-structured-empty" ]]; then
    printf '%s\n' '[]'
    exit 0
  fi
  printf '%s\n' "${FAKE_FINGERPRINT_LOG_JSON}"
elif [[ "$*" == *"logging read"* && "$*" == *"stderr"* ]]; then
  printf ''
elif [[ "$*" == *"auth print-access-token"* ]]; then
  printf '%s\n' 'fake-access-token'
elif [[ "$*" == *"run jobs describe"* ]]; then
  printf '%s%s\n' \
    'asia-south1-docker.pkg.dev/perfect-period-305406/caseops-images/caseops-api@sha256:' \
    'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
elif [[ "$*" == *"services describe caseops-api"* && "$*" == *"--format=json"* ]]; then
  FAKE_TRAFFIC_REVISION='caseops-api-test'
  FAKE_TRAFFIC_LATEST='true'
  FAKE_OBSERVED_GENERATION='2'
  FAKE_GOVERNANCE_FLAG=$(cat "${FAKE_LIVE_GOVERNANCE_FLAG}")
  FAKE_GOVERNANCE_EXPIRY_ROW=''
  if [[ -f "${FAKE_LIVE_GOVERNANCE_EXPIRY}" ]]; then
    FAKE_GOVERNANCE_EXPIRY_ROW='{"name":"CASEOPS_IP_RULE_GOVERNANCE_ROLLOUT_EXPIRES_AT","value":"'
    FAKE_GOVERNANCE_EXPIRY_ROW+="$(cat "${FAKE_LIVE_GOVERNANCE_EXPIRY}")"'"},'
  fi
  FAKE_MACHINE_SECRET='caseops-machine-readiness-evidence-secret'
  FAKE_LLM_PROVIDER='gemini'
  FAKE_LLM_SECRET_ROW=''
  if [[ "${FAKE_GEMINI_SECRET_STATE}" == "ENABLED" ]]; then
    FAKE_LLM_SECRET_ROW=',{"name":"CASEOPS_LLM_GEMINI_API_KEY","valueFrom":{"secretKeyRef":{"key":"latest","name":"caseops-gemini-api-key"}}}'
  fi
  FAKE_SARVAM_SECRET='caseops-sarvam-api-key'
  FAKE_SARVAM_FLAG='true'
  FAKE_TRANSLATION_LOCATION='us-central1'
  FAKE_SERVICE_MIN='4'
  FAKE_SERVICE_MAX='12'
  FAKE_REVISION_MAX='12'
  FAKE_CONCURRENCY='4'
  FAKE_TIMEOUT='120'
  FAKE_DB_POOL_SIZE='3'
  FAKE_DB_MAX_OVERFLOW='3'
  # The live service on 2026-09-27: no cpu-throttling annotation (request-based
  # billing is the default) and startup-cpu-boost "true".
  FAKE_BILLING_ANNOTATION=''
  FAKE_CPU_BOOST_ANNOTATION='"run.googleapis.com/startup-cpu-boost":"true",'
  FAKE_API_OVERRIDE=''
  FAKE_API_SERVICE_ACCOUNT='caseops-runtime@perfect-period-305406.iam.gserviceaccount.com'
  FAKE_DOCUMENT_PROJECT='perfect-period-305406'
  FAKE_DOCUMENT_MODE='cloud_run_job'
  FAKE_DOCUMENT_REGION='asia-south1'
  FAKE_DOCUMENT_JOB='caseops-document-processing'
  FAKE_COURT_MODE='cloud_run_job'
  FAKE_COURT_REGION='asia-south1'
  FAKE_COURT_JOB='caseops-court-sync'
  FAKE_AI_MODE='cloud_run_job'
  FAKE_AI_REGION='asia-south1'
  FAKE_AI_JOB='caseops-ai-jobs'
  FAKE_SCANNER_REQUIRED='true'
  FAKE_API_PROBE_PERIOD='2'
  FAKE_STARTUP_DEPENDENCIES='{}'
  if [[ "${FAKE_TRAFFIC_MODE}" == "drift" ]]; then
    FAKE_TRAFFIC_REVISION='caseops-api-old'
    FAKE_TRAFFIC_LATEST='false'
  elif [[ "${FAKE_TRAFFIC_MODE}" == "generation-drift" ]]; then
    FAKE_OBSERVED_GENERATION='1'
  elif [[ "${FAKE_TRAFFIC_MODE}" == "flag-enabled" ]]; then
    FAKE_GOVERNANCE_FLAG='true'
  elif [[ "${FAKE_TRAFFIC_MODE}" == "flag-disabled" ]]; then
    FAKE_GOVERNANCE_FLAG='false'
  elif [[ "${FAKE_TRAFFIC_MODE}" == "governance-expiry-stale" ]]; then
    FAKE_GOVERNANCE_EXPIRY_ROW='{"name":"CASEOPS_IP_RULE_GOVERNANCE_ROLLOUT_EXPIRES_AT",'
    FAKE_GOVERNANCE_EXPIRY_ROW+='"value":"2026-11-30T00:00:00Z"},'
  elif [[ "${FAKE_TRAFFIC_MODE}" == "capacity-drift" ]]; then
    FAKE_SERVICE_MIN='1'
  elif [[ "${FAKE_TRAFFIC_MODE}" == "secret-drift" ]]; then
    FAKE_MACHINE_SECRET='wrong-machine-readiness-secret'
  elif [[ "${FAKE_TRAFFIC_MODE}" == "llm-provider-drift" ]]; then
    FAKE_LLM_PROVIDER='mock'
  elif [[ "${FAKE_TRAFFIC_MODE}" == "llm-secret-drift" ]]; then
    if [[ "${FAKE_GEMINI_SECRET_STATE}" == "ENABLED" ]]; then
      FAKE_LLM_SECRET_ROW=',{"name":"CASEOPS_LLM_GEMINI_API_KEY","valueFrom":{"secretKeyRef":{"key":"latest","name":"wrong-gemini-secret"}}}'
    else
      FAKE_LLM_SECRET_ROW=',{"name":"CASEOPS_LLM_API_KEY","valueFrom":{"secretKeyRef":{"key":"latest","name":"caseops-openai-api-key"}}}'
    fi
  elif [[ "${FAKE_TRAFFIC_MODE}" == "sarvam-secret-drift" ]]; then
    FAKE_SARVAM_SECRET='wrong-sarvam-secret'
  elif [[ "${FAKE_TRAFFIC_MODE}" == "sarvam-flag-drift" ]]; then
    FAKE_SARVAM_FLAG='false'
  elif [[ "${FAKE_TRAFFIC_MODE}" == "translation-location-drift" ]]; then
    FAKE_TRANSLATION_LOCATION='europe-west4'
  elif [[ "${FAKE_TRAFFIC_MODE}" == "scanner-disabled" ]]; then
    FAKE_SCANNER_REQUIRED='false'
  elif [[ "${FAKE_TRAFFIC_MODE}" == "api-probe-drift" ]]; then
    FAKE_API_PROBE_PERIOD='240'
  elif [[ "${FAKE_TRAFFIC_MODE}" == "startup-serialized" ]]; then
    FAKE_STARTUP_DEPENDENCIES='{\\"api\\":[\\"clamav\\"]}'
  elif [[ "${FAKE_TRAFFIC_MODE}" == "startup-malformed" ]]; then
    FAKE_STARTUP_DEPENDENCIES='[]'
  elif [[ "${FAKE_TRAFFIC_MODE}" == "gcloud-declared" ]]; then
    # gcloud writes --cpu-throttling and --cpu-boost as str(True).
    FAKE_BILLING_ANNOTATION='"run.googleapis.com/cpu-throttling":"True",'
    FAKE_CPU_BOOST_ANNOTATION='"run.googleapis.com/startup-cpu-boost":"True",'
  elif [[ "${FAKE_TRAFFIC_MODE}" == "billing-declared" ]]; then
    FAKE_BILLING_ANNOTATION='"run.googleapis.com/cpu-throttling":"true",'
  elif [[ "${FAKE_TRAFFIC_MODE}" == "billing-drift" ]]; then
    FAKE_BILLING_ANNOTATION='"run.googleapis.com/cpu-throttling":"false",'
  elif [[ "${FAKE_TRAFFIC_MODE}" == "cpu-boost-drift" ]]; then
    FAKE_CPU_BOOST_ANNOTATION='"run.googleapis.com/startup-cpu-boost":"false",'
  elif [[ "${FAKE_TRAFFIC_MODE}" == "cpu-boost-missing" ]]; then
    FAKE_CPU_BOOST_ANNOTATION=''
  elif [[ "${FAKE_TRAFFIC_MODE}" == "concurrency-drift" ]]; then
    FAKE_CONCURRENCY='80'
  elif [[ "${FAKE_TRAFFIC_MODE}" == "db-pool-size-drift" ]]; then
    FAKE_DB_POOL_SIZE='5'
  elif [[ "${FAKE_TRAFFIC_MODE}" == "db-max-overflow-drift" ]]; then
    FAKE_DB_MAX_OVERFLOW='10'
  elif [[ "${FAKE_TRAFFIC_MODE}" == "timeout-drift" ]]; then
    FAKE_TIMEOUT='300'
  elif [[ "${FAKE_TRAFFIC_MODE}" == "service-max-drift" ]]; then
    FAKE_SERVICE_MAX='10'
  elif [[ "${FAKE_TRAFFIC_MODE}" == "revision-max-drift" ]]; then
    FAKE_REVISION_MAX='10'
  elif [[ "${FAKE_TRAFFIC_MODE}" == "api-command-override" ]]; then
    FAKE_API_OVERRIDE='"command":["uv","run","uvicorn"],'
  elif [[ "${FAKE_TRAFFIC_MODE}" == "api-args-override" ]]; then
    FAKE_API_OVERRIDE='"args":["--workers","4"],'
  elif [[ "${FAKE_TRAFFIC_MODE}" == "api-service-account-drift" ]]; then
    FAKE_API_SERVICE_ACCOUNT='other@perfect-period-305406.iam.gserviceaccount.com'
  elif [[ "${FAKE_TRAFFIC_MODE}" == "document-project-drift" ]]; then
    FAKE_DOCUMENT_PROJECT='other-project'
  elif [[ "${FAKE_TRAFFIC_MODE}" == "document-mode-drift" ]]; then
    FAKE_DOCUMENT_MODE='local_background'
  elif [[ "${FAKE_TRAFFIC_MODE}" == "document-region-drift" ]]; then
    FAKE_DOCUMENT_REGION='other-region'
  elif [[ "${FAKE_TRAFFIC_MODE}" == "document-job-drift" ]]; then
    FAKE_DOCUMENT_JOB='other-job'
  elif [[ "${FAKE_TRAFFIC_MODE}" == "court-mode-drift" ]]; then
    FAKE_COURT_MODE='local_background'
  elif [[ "${FAKE_TRAFFIC_MODE}" == "court-region-drift" ]]; then
    FAKE_COURT_REGION='other-region'
  elif [[ "${FAKE_TRAFFIC_MODE}" == "court-job-drift" ]]; then
    FAKE_COURT_JOB='other-job'
  elif [[ "${FAKE_TRAFFIC_MODE}" == "ai-mode-drift" ]]; then
    FAKE_AI_MODE='local_background'
  elif [[ "${FAKE_TRAFFIC_MODE}" == "ai-region-drift" ]]; then
    FAKE_AI_REGION='other-region'
  elif [[ "${FAKE_TRAFFIC_MODE}" == "ai-job-drift" ]]; then
    FAKE_AI_JOB='other-job'
  fi
  FAKE_CLAMAV_TIMEOUT='1'
  FAKE_CLAMAV_FAILURES='120'
  if [[ "${FAKE_TRAFFIC_MODE}" == "clamav-probe-timeout-drift" ]]; then
    FAKE_CLAMAV_TIMEOUT='5'
  elif [[ "${FAKE_TRAFFIC_MODE}" == "clamav-probe-threshold-drift" ]]; then
    FAKE_CLAMAV_FAILURES='3'
  fi
  FAKE_CLAMAV_CONTAINER=',{"name":"clamav","image":"clamav/clamav:1.4","startupProbe":{"periodSeconds":2,"timeoutSeconds":'"${FAKE_CLAMAV_TIMEOUT}"',"failureThreshold":'"${FAKE_CLAMAV_FAILURES}"'}}'
  if [[ "${FAKE_TRAFFIC_MODE}" == "sidecar-missing" || \
    "${FAKE_TRAFFIC_MODE}" == "sidecar-dropped" ]]; then
    FAKE_CLAMAV_CONTAINER=''
  fi
  printf '%s' \
    '{"metadata":{"generation":2,"annotations":{' \
    '"run.googleapis.com/minScale":"' "${FAKE_SERVICE_MIN}" '",' \
    '"run.googleapis.com/maxScale":"' "${FAKE_SERVICE_MAX}" '"}},' \
    '"spec":{"traffic":[{"latestRevision":true,"percent":100}],' \
    '"template":{"metadata":{"annotations":{' \
    '"autoscaling.knative.dev/maxScale":"' "${FAKE_REVISION_MAX}" '",' \
    "${FAKE_BILLING_ANNOTATION}" "${FAKE_CPU_BOOST_ANNOTATION}" \
    '"run.googleapis.com/container-dependencies":"' "${FAKE_STARTUP_DEPENDENCIES}" \
    '"}},"spec":{"containerConcurrency":' "${FAKE_CONCURRENCY}" ',' \
    '"timeoutSeconds":' "${FAKE_TIMEOUT}" ',' \
    '"serviceAccountName":"' "${FAKE_API_SERVICE_ACCOUNT}" '",' \
    '"containers":[{"name":"api",' "${FAKE_API_OVERRIDE}" \
    '"startupProbe":{"tcpSocket":{"port":8080},"periodSeconds":' \
    "${FAKE_API_PROBE_PERIOD}" ',"timeoutSeconds":1,"failureThreshold":120},"env":[' \
    '{"name":"CASEOPS_CLAMAV_REQUIRED","value":"' "${FAKE_SCANNER_REQUIRED}" '"},' \
    '{"name":"CASEOPS_GCP_PROJECT_ID","value":"' "${FAKE_DOCUMENT_PROJECT}" '"},' \
    '{"name":"CASEOPS_DOCUMENT_PROCESSING_DISPATCH_MODE","value":"' "${FAKE_DOCUMENT_MODE}" '"},' \
    '{"name":"CASEOPS_DOCUMENT_PROCESSING_RUN_REGION","value":"' "${FAKE_DOCUMENT_REGION}" '"},' \
    '{"name":"CASEOPS_DOCUMENT_PROCESSING_RUN_JOB","value":"' "${FAKE_DOCUMENT_JOB}" '"},' \
    '{"name":"CASEOPS_COURT_SYNC_DISPATCH_MODE","value":"' "${FAKE_COURT_MODE}" '"},' \
    '{"name":"CASEOPS_COURT_SYNC_RUN_REGION","value":"' "${FAKE_COURT_REGION}" '"},' \
    '{"name":"CASEOPS_COURT_SYNC_RUN_JOB","value":"' "${FAKE_COURT_JOB}" '"},' \
    '{"name":"CASEOPS_AI_JOB_DISPATCH_MODE","value":"' "${FAKE_AI_MODE}" '"},' \
    '{"name":"CASEOPS_AI_JOB_RUN_REGION","value":"' "${FAKE_AI_REGION}" '"},' \
    '{"name":"CASEOPS_AI_JOB_RUN_JOB","value":"' "${FAKE_AI_JOB}" '"},' \
    '{"name":"CASEOPS_RELEASE_SHA",' \
    '"value":"abcdef1234567890abcdef1234567890abcdef12"},' \
    '{"name":"CASEOPS_IP_RULE_GOVERNANCE_ENABLED","value":"' \
    "${FAKE_GOVERNANCE_FLAG}" '"},' "${FAKE_GOVERNANCE_EXPIRY_ROW}" \
    '{"name":"CASEOPS_LLM_PROVIDER","value":"' "${FAKE_LLM_PROVIDER}" '"},' \
    '{"name":"CASEOPS_LLM_MODEL","value":"gemini-3.8-flash"},' \
    '{"name":"CASEOPS_LLM_MODEL_RECOMMENDATIONS","value":"gemini-3.8-flash"},' \
    '{"name":"CASEOPS_LLM_GEMINI_PROJECT","value":"perfect-period-305406"},' \
    '{"name":"CASEOPS_LLM_GEMINI_LOCATION","value":"global"},' \
    '{"name":"CASEOPS_LLM_FALLBACK_ENABLED","value":"false"},' \
    '{"name":"CASEOPS_PAID_PROVIDER_BLOCKED_COMPANY_SLUGS",' \
    '"value":"caseops-qa;caseops-ip-qa;test-legal"},' \
    '{"name":"CASEOPS_INDIAN_KANOON_ENABLED","value":"true"},' \
    '{"name":"CASEOPS_INDIAN_KANOON_API_BASE_URL",' \
    '"value":"https://api.indiankanoon.org"},' \
    '{"name":"CASEOPS_INDIAN_KANOON_TERMS_OWNER",' \
    '"value":"Orchestrum Technologies LLP"},' \
    '{"name":"CASEOPS_INDIAN_KANOON_TERMS_APPROVED_AT",' \
    '"value":"2026-09-03T00:00:00Z"},' \
    '{"name":"CASEOPS_INDIAN_KANOON_TERMS_EXPIRES_AT",' \
    '"value":"2027-09-03T00:00:00Z"},' \
    '{"name":"CASEOPS_INDIAN_KANOON_PERMITTED_USES",' \
    '"value":"search,document_display,research_storage"},' \
    '{"name":"CASEOPS_INDIAN_KANOON_DAILY_BUDGET_MINOR","value":"2500"},' \
    '{"name":"CASEOPS_INDIAN_KANOON_MONTHLY_BUDGET_MINOR","value":"50000"},' \
    '{"name":"CASEOPS_INDIAN_KANOON_RETENTION_DAYS","value":"30"},' \
    '{"name":"CASEOPS_INDIAN_KANOON_MAX_SEARCH_PAGE","value":"2"},' \
    '{"name":"CASEOPS_INDIAN_KANOON_MAX_RESULTS","value":"10"},' \
    '{"name":"CASEOPS_INDIAN_KANOON_API_TOKEN",' \
    '"valueFrom":{"secretKeyRef":{"key":"latest",' \
    '"name":"caseops-indian-kanoon-api-token"}}},' \
    '{"name":"CASEOPS_SARVAM_DOCUMENT_AI_ENABLED","value":"' \
    "${FAKE_SARVAM_FLAG}" '"},' \
    '{"name":"CASEOPS_GOOGLE_TRANSLATION_ENABLED","value":"true"},' \
    '{"name":"CASEOPS_GOOGLE_TRANSLATION_LOCATION","value":"' \
    "${FAKE_TRANSLATION_LOCATION}" '"},' \
    '{"name":"CASEOPS_DB_POOL_SIZE","value":"' "${FAKE_DB_POOL_SIZE}" '"},' \
    '{"name":"CASEOPS_DB_MAX_OVERFLOW","value":"' "${FAKE_DB_MAX_OVERFLOW}" '"},' \
    '{"name":"CASEOPS_SARVAM_API_KEY",' \
    '"valueFrom":{"secretKeyRef":{"key":"latest","name":"' \
    "${FAKE_SARVAM_SECRET}" '"}}},' \
    '{"name":"CASEOPS_MACHINE_READINESS_EVIDENCE_SECRET",' \
    '"valueFrom":{"secretKeyRef":{"key":"latest","name":"' \
    "${FAKE_MACHINE_SECRET}" '"}}}' \
    "${FAKE_LLM_SECRET_ROW}" \
    ']}' "${FAKE_CLAMAV_CONTAINER}" ']}}},' \
    '"status":{"observedGeneration":' "${FAKE_OBSERVED_GENERATION}" ',' \
    '"latestCreatedRevisionName":"caseops-api-test",' \
    '"latestReadyRevisionName":"caseops-api-test","conditions":[' \
    '{"type":"Ready","status":"True"},' \
    '{"type":"ConfigurationsReady","status":"True"},' \
    '{"type":"RoutesReady","status":"True"}],"traffic":[' \
    '{"revisionName":"' "${FAKE_TRAFFIC_REVISION}" '",' \
    '"latestRevision":' "${FAKE_TRAFFIC_LATEST}" ',"percent":100}]}}'
  printf '\n'
elif [[ "$*" == *"run revisions describe"* ]]; then
  if [[ "${FAKE_TRAFFIC_MODE}" == "image-drift" ]]; then
    printf '%s%s\n' \
      'asia-south1-docker.pkg.dev/perfect-period-305406/caseops-images/caseops-api@sha256:' \
      'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
  else
    printf '%s%s\n' \
      'asia-south1-docker.pkg.dev/perfect-period-305406/caseops-images/caseops-api@sha256:' \
      'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  fi
elif [[ "$*" == *"services describe caseops-api"* && "$*" == *"containers[0].image"* ]]; then
  printf 'registry.invalid/caseops-api:%s\n' "${FAKE_TAG}"
elif [[ "$*" == *"services describe caseops-api"* && "$*" == *"containers[1].image"* ]]; then
  if [[ "${FAKE_TRAFFIC_MODE}" != "sidecar-missing" ]]; then
    printf 'clamav/clamav:1.4\n'
  fi
elif [[ "$*" == *"services describe caseops-web"* ]]; then
  printf 'registry.invalid/caseops-web:%s\n' "${FAKE_TAG}"
elif [[ "$*" == *"services describe caseops-api"* && "$*" == *"containers[].name"* ]]; then
  if [[ "${FAKE_TRAFFIC_MODE}" == "sidecar-missing" || \
    "${FAKE_TRAFFIC_MODE}" == "sidecar-dropped" ]]; then
    printf 'api\n'
  else
    printf 'api;clamav\n'
  fi
elif [[ "$*" == *"services describe caseops-api"* && \
  "$*" == *"startupProbe.initialDelaySeconds"* ]]; then
  printf ''
elif [[ "$*" == *"services describe caseops-api"* && \
  "$*" == *"startupProbe.periodSeconds"* ]]; then
  printf '2\n'
elif [[ "$*" == *"services describe caseops-api"* && \
  "$*" == *"startupProbe.timeoutSeconds"* ]]; then
  if [[ "${FAKE_TRAFFIC_MODE}" == "clamav-probe-timeout-drift" ]]; then
    printf '5\n'
  else
    printf '1\n'
  fi
elif [[ "$*" == *"services describe caseops-api"* && \
  "$*" == *"startupProbe.failureThreshold"* ]]; then
  if [[ "${FAKE_TRAFFIC_MODE}" == "clamav-probe-threshold-drift" ]]; then
    printf '3\n'
  else
    printf '120\n'
  fi
fi
""",
    )
    _write_fake_executable(
        fake_bin / "gh",
        """#!/usr/bin/env bash
set -euo pipefail
printf 'gh %s\n' "$*" >> "${FAKE_GCLOUD_LOG}"
if [[ "${FAKE_GH_MODE}" == "fail" ]]; then
  exit 55
fi
if [[ "${1:-}" == "run" && "${2:-}" == "list" ]]; then
  if [[ ! -f "${FAKE_GH_RUNS_CLEARED}" ]]; then
    printf '%s\n' "${FAKE_GH_ACTIVE_RUNS}"
  fi
  exit 0
fi
if [[ "${1:-}" == "run" && "${2:-}" == "cancel" ]]; then
  touch "${FAKE_GH_RUNS_CLEARED}"
  exit 0
fi
""",
    )
    _write_fake_executable(
        fake_bin / "curl",
        """#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" >> "${FAKE_GCLOUD_LOG}"
if [[ "$*" == *"logging.googleapis.com/v2/entries:list"* ]]; then
  request_found=false
  for argument in "$@"; do
    candidate="${argument#@}"
    if [[ "${candidate}" != "${argument}" && -f "${candidate}" ]] && \
      grep -q '"resourceNames"' "${candidate}"; then
      request_found=true
      grep -q '"orderBy":"timestamp desc"' "${candidate}"
    fi
  done
  [[ "${request_found}" == "true" ]]
  printf '%s\n' "${FAKE_FINGERPRINT_REST_JSON}"
  exit 0
fi
case "${FAKE_CURL_MODE}" in
  network-fail) exit 22 ;;
  degraded) printf '%s\n' '{"status":"degraded"}' ;;
  *) printf '%s\n' '{"status":"ok"}' ;;
esac
""",
    )
    _write_fake_executable(
        fake_bin / "sleep",
        """#!/usr/bin/env bash
exit 0
""",
    )
    _write_fake_executable(
        fake_bin / "python",
        """#!/usr/bin/env bash
set -euo pipefail
if [[ "${1:-}" == "scripts/release_security_gate.py" ]]; then
  printf '%s\\n' "$*" >> "${FAKE_GCLOUD_LOG}"
  exec "${FAKE_REAL_PYTHON}" - "$@" <<'PY'
import copy
import importlib.util
import json
import os
import sys

args = sys.argv[1:]
spec = importlib.util.spec_from_file_location("offline_release_security", args[0])
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
with open(os.environ["FAKE_SECURITY_PAYLOADS"], encoding="utf-8") as stream:
    payloads = json.load(stream)
phase = args[args.index("--phase") + 1]
key = "FAKE_SECURITY_POST_BUILD_MODE" if phase == "post-build" else "FAKE_SECURITY_MODE"
mode = os.environ[key]
if mode == "failure":
    payloads["runs"]["workflow_runs"][0]["conclusion"] = "failure"
elif mode == "job-failure":
    payloads["jobs"]["jobs"][0]["conclusion"] = "failure"
elif mode == "queued":
    payloads["runs"]["workflow_runs"][0].update(status="queued", conclusion=None)

def read(endpoint, deadline):
    if "/attempts/" in endpoint:
        return copy.deepcopy(payloads["jobs"])
    if "/runs?" in endpoint:
        return copy.deepcopy(payloads["runs"])
    if endpoint.endswith("/actions/workflows/security.yml"):
        return copy.deepcopy(payloads["workflow"])
    raise AssertionError("Unexpected offline Security endpoint")

module._gh_json = read
raise SystemExit(module.main(args[1:]))
PY
fi
if [[ "${1:-}" == "scripts/scheduler_inventory.py" || \
      "${1:-}" == "scripts/reconcile_monitoring_alerts.py" ]]; then
  printf '%s\n' "$*" >> "${FAKE_GCLOUD_LOG}"
  exit 0
fi
if [[ "${1:-}" == "scripts/document_worker_release.py" ]]; then
  printf '%s\\n' "$*" >> "${FAKE_GCLOUD_LOG}"
  if [[ "${FAKE_DOCUMENT_WORKER_MODE}" == "${2:-}" ]]; then
    printf '%s\\n' 'Document worker release failed closed.' >&2
    exit 59
  fi
  printf '%s\\n' '{"schema_version":1,"admission_disabled":true}'
  exit 0
fi
if [[ "${1:-}" == "scripts/portfolio_export_release.py" ]]; then
  printf '%s\\n' "$*" >> "${FAKE_GCLOUD_LOG}"
  [[ "$#" == "8" && "${3:-}" == "--expected-sha" && \
     "${4:-}" == "abcdef1234567890abcdef1234567890abcdef12" && \
     "${5:-}" == "--project" && "${6:-}" == "perfect-period-305406" && \
     "${7:-}" == "--region" && "${8:-}" == "asia-south1" ]] || exit 97
  [[ "${2:-}" == "provision" || "${2:-}" == "verify" ]] || exit 97
  if [[ "${FAKE_PORTFOLIO_EXPORT_MODE}" == "${2:-}" ]]; then
    printf '%s\\n' 'Portfolio export release failed closed.' >&2
    exit 61
  fi
  printf '%s\\n' '{"dedicated_worker_key_verified":true}'
  exit 0
fi
if [[ "${1:-}" == "scripts/pre_migration_backup.py" ]]; then
  printf '%s\\n' "$*" >> "${FAKE_GCLOUD_LOG}"
  if [[ "${FAKE_BACKUP_MODE:-ok}" != "ok" ]]; then
    printf '%s\\n' 'Backup checkpoint failed closed.' >&2
    exit 60
  fi
  printf '%s\\n' '{"event":"backup_completed","backup_id":"fake-only-123"}'
  exit 0
fi
if [[ "${1:-}" == "scripts/reconcile_rate_identity_edge.py" ]]; then
  printf '%s\n' "$*" >> "${FAKE_GCLOUD_LOG}"
  if [[ "${FAKE_RATE_IDENTITY_MODE}" == "${2:-}" ]]; then
    printf '%s\n' 'Purpose edge verification failed closed.' >&2
    exit 58
  fi
  exec "${FAKE_REAL_PYTHON}" - "$@" <<'PY'
import json
import sys

args = sys.argv[1:]
sha = args[args.index("--expected-sha") + 1]
output = args[args.index("--output") + 1]
payload = {"expected_sha": sha, "secret_version": "1", "edge_tree_verified": True}
with open(output, "x", encoding="utf-8") as stream:
    json.dump(payload, stream)
PY
fi
if [[ "${FAKE_PYTHON_CRLF}" == "true" ]]; then
  set +e
  "${FAKE_REAL_PYTHON}" "$@" | sed $'s/$/\\r/'
  python_status=${PIPESTATUS[0]}
  set -e
  exit "${python_status}"
fi
exec "${FAKE_REAL_PYTHON}" "$@"
""",
    )

    immutable_image = (
        "asia-south1-docker.pkg.dev/perfect-period-305406/"
        "caseops-images/caseops-api@sha256:" + "a" * 64
    )
    release_sha = "abcdef1234567890abcdef1234567890abcdef12"
    env = os.environ.copy()
    env["FAKE_NATIVE_GIT"] = ""
    if native_status_root is not None:
        assert native_status_root.resolve().is_relative_to(tmp_path.resolve())
        native_git = shutil.which("git")
        assert native_git is not None
        env = {key: value for key, value in env.items() if not key.startswith("GIT_")}
        env.update({
            "GIT_CONFIG_NOSYSTEM": "1",
            "GIT_CONFIG_GLOBAL": os.devnull,
            "GIT_TERMINAL_PROMPT": "0",
            "FAKE_NATIVE_GIT": _bash_path(Path(native_git)),
            "FAKE_NATIVE_GIT_STATUS_ROOT": _bash_path(native_status_root),
            "FAKE_NATIVE_GIT_STATUS_ARGS": _bash_path(tmp_path / "native-status-args.txt"),
        })
    fingerprint_json = _a0_fingerprint_json()
    fingerprint_log_json = json.dumps(
        [
            {
                (
                    "jsonPayload"
                    if (a0_mode or "").startswith("pending-structured")
                    else "textPayload"
                ): (
                    json.loads(fingerprint_json)
                    if (a0_mode or "").startswith("pending-structured")
                    else fingerprint_json
                )
            }
        ],
        separators=(",", ":"),
    )
    migration_job_json = json.dumps(
        _migration_job_payload(immutable_image, drift=migration_job_drift),
        separators=(",", ":"),
    )
    env.update(
        {
            "FAKE_A0_MODE": a0_mode or "",
            "FAKE_CURL_MODE": curl_mode,
            "FAKE_EXECUTION_JSON": _a0_execution_json(
                immutable_image,
                succeeded=a0_mode != "fingerprint-fail",
            ),
            "FAKE_EXECUTION_POLLED": _bash_path(tmp_path / "execution-polled"),
            "FAKE_EXECUTIONS_JSON": json.dumps(
                [
                    {
                        "metadata": {
                            "name": (
                                "running-execution"
                                if a0_mode == "nonterminal"
                                else "historical-failure"
                            )
                        },
                        "status": {
                            "conditions": [
                                {
                                    "status": "True" if a0_mode == "nonterminal" else "False",
                                    "type": (
                                        "Started" if a0_mode == "nonterminal" else "Completed"
                                    ),
                                }
                            ]
                        },
                    }
                ],
                separators=(",", ":"),
            ),
            "FAKE_FINGERPRINT_JOB_JSON": _a0_fingerprint_job_json(immutable_image),
            "FAKE_FINGERPRINT_LOG_JSON": fingerprint_log_json,
            "FAKE_MIGRATION_JOB_JSON": migration_job_json,
            "FAKE_MIGRATION_JOB_MISSING": "true" if migration_job_missing else "false",
            "FAKE_MIGRATION_JOB_CREATED": _bash_path(tmp_path / "migration-job-created"),
            "FAKE_FINGERPRINT_REST_JSON": json.dumps(
                {"entries": [{"jsonPayload": json.loads(fingerprint_json)}]},
                separators=(",", ":"),
            ),
            "FAKE_GCLOUD_LOG": _bash_path(gcloud_log),
            "FAKE_BACKUP_MODE": backup_mode,
            "FAKE_GIT_FETCH_COUNT": _bash_path(tmp_path / "git-fetch-count"),
            "FAKE_GIT_LOG": _bash_path(tmp_path / "git.log"),
            "FAKE_GIT_STATUS": git_status,
            "FAKE_MAIN_DRIFT_AFTER_FETCHES": str(main_drift_after_fetches or 0),
            "FAKE_LOCAL_BRANCH": local_branch or "",
            "FAKE_LOCAL_MAIN_SHA": local_main_sha,
            "FAKE_GH_MODE": gh_mode,
            "FAKE_SECURITY_PAYLOADS": str(security_payloads),
            "FAKE_SECURITY_MODE": security_mode,
            "FAKE_SECURITY_POST_BUILD_MODE": security_post_build_mode,
            "FAKE_GH_ACTIVE_RUNS": active_prod_verify_runs,
            "FAKE_GH_RUNS_CLEARED": _bash_path(tmp_path / "gh-runs-cleared"),
            "FAKE_INDEX_HEALTH_MODE": index_health_mode,
            "FAKE_ARTIFACT_DESCRIBE_COUNT": _bash_path(tmp_path / "artifact-describe-count"),
            "FAKE_ARTIFACT_DESCRIBE_FAILURES": str(artifact_describe_failures),
            "FAKE_RATE_IDENTITY_MODE": rate_identity_mode,
            "FAKE_QA_AFTER_JSON": _a0_qa_job_json(
                immutable_image,
                5,
                execution_count=(
                    10
                    if a0_mode == "qa-executed"
                    or qa_execution_drift
                    or qa_already_completed
                    or qa_already_failed
                    else 9
                ),
                release_sha=release_sha,
                latest_execution=(
                    "caseops-ip-qa-bootstrap-new"
                    if qa_already_completed or qa_already_failed
                    else "caseops-ip-qa-bootstrap-old"
                ),
            ),
            "FAKE_QA_BEFORE_JSON": _a0_qa_job_json(
                immutable_image
                if qa_already_completed or qa_already_failed
                else "registry.invalid/caseops-api:old",
                5 if qa_already_completed or qa_already_failed else 4,
                execution_count=(10 if qa_already_completed or qa_already_failed else 9),
                release_sha=(release_sha if qa_already_completed or qa_already_failed else None),
                latest_execution=(
                    "caseops-ip-qa-bootstrap-new"
                    if qa_already_completed or qa_already_failed
                    else "caseops-ip-qa-bootstrap-old"
                ),
            ),
            "FAKE_QA_EXECUTED": _bash_path(tmp_path / "qa-executed"),
            "FAKE_QA_EXECUTED_JSON": _a0_qa_job_json(
                immutable_image,
                5,
                execution_count=10,
                release_sha=release_sha,
                latest_execution="caseops-ip-qa-bootstrap-new",
            ),
            "FAKE_QA_NEW_EXECUTION_JSON": _qa_execution_json(
                job_generation=5,
                succeeded=not qa_already_failed,
            ),
            "FAKE_QA_OLD_EXECUTION_JSON": _qa_execution_json(job_generation=4),
            "FAKE_QA_UPDATED": _bash_path(tmp_path / "qa-updated"),
            "FAKE_PENDING_EXECUTION_JSON": _a0_pending_execution_json(immutable_image),
            "FAKE_PYTHON_CRLF": "true" if python_crlf else "false",
            "FAKE_DOCUMENT_WORKER_MODE": document_worker_mode,
            "FAKE_PORTFOLIO_EXPORT_MODE": portfolio_export_mode,
            "FAKE_REAL_PYTHON": _bash_path(Path(sys.executable)),
            "FAKE_TAG": expected_tag,
            "FAKE_TRAFFIC_MODE": traffic_mode,
            "FAKE_GOVERNANCE_STATE": json.dumps(
                _disabled_governance_state()
                if governance_state is None
                else governance_state
            ),
            "FAKE_COMMITTED_FILES": "\n".join(
                committed_files
                + ((_NATIVE_LINK_SOURCE,) if native_link_config is not None else ())
            ),
            "FAKE_NATIVE_LINK_CONFIG": native_link_config or "",
            "FAKE_NATIVE_SECRET_STATE": native_secret_state,
            "FAKE_SARVAM_SECRET_STATE": sarvam_secret_state,
            "FAKE_GEMINI_SECRET_STATE": gemini_secret_state,
            "FAKE_VERTEX_PROBE_MODE": vertex_probe_mode,
            "FAKE_VOYAGE_SECRET_STATE": voyage_secret_state,
            "FAKE_SQL_DISK_GB": sql_disk_gb,
            "FAKE_A1_MIGRATION": "present" if a1_migration else "absent",
            "FAKE_REAL_GIT": _bash_path(Path(shutil.which("git") or "git")),
            "FAKE_LIVE_GOVERNANCE_FLAG": _bash_path(tmp_path / "live-governance-flag"),
            "FAKE_LIVE_GOVERNANCE_EXPIRY": _bash_path(tmp_path / "live-governance-expiry"),
        }
    )
    if a0_mode is not None:
        env.update(
            {
                "CASEOPS_A0_CAPTURE_RULE_GOVERNANCE_BASELINE": "true",
                "CASEOPS_A0_RULE_GOVERNANCE_BASELINE_OUTPUT": _bash_path(
                    tmp_path / "a0-baseline.json"
                ),
            }
        )
    if private_projection_scheduler_hold is not None:
        env["CASEOPS_PRIVATE_PROJECTION_SCHEDULER_HOLD"] = private_projection_scheduler_hold
    if probe_vertex_drafting is not None:
        env["CASEOPS_PROBE_VERTEX_DRAFTING"] = probe_vertex_drafting
    if probe_vertex_fallback is not None:
        env["CASEOPS_PROBE_VERTEX_FALLBACK"] = probe_vertex_fallback
    if run_missing_hc_ingest is not None:
        env["CASEOPS_RUN_MISSING_HC_INGEST"] = run_missing_hc_ingest
    if run_judgment_crawler_backfill is not None:
        env["CASEOPS_RUN_JUDGMENT_CRAWLER_BACKFILL"] = run_judgment_crawler_backfill
    if run_corpus_s3_sync_now is not None:
        env["CASEOPS_RUN_CORPUS_S3_SYNC_NOW"] = run_corpus_s3_sync_now
    if run_qa_bot_cleanup is not None:
        env["CASEOPS_RUN_QA_BOT_CLEANUP"] = run_qa_bot_cleanup
    if run_test_legal_synthetic_cleanup is not None:
        env["CASEOPS_RUN_TEST_LEGAL_SYNTHETIC_CLEANUP"] = run_test_legal_synthetic_cleanup
    command = [
        _find_working_bash(),
        "-c",
        'export PATH="$1:$PATH"; '
        + 'for cli in git gcloud gh curl sleep python; do '
        + 'selected=$(command -v "$cli"); '
        + '[[ "$selected" == "$1/$cli" && -x "$selected" ]] || exit 99; '
        + 'done; shift; bash scripts/deploy-prod.sh "$@"',
        "deploy-test",
        _bash_path(fake_bin),
        *arguments,
    ]
    return subprocess.run(
        command,
        cwd=REPO_ROOT,
        env=env,
        capture_output=True,
        check=False,
        text=True,
        timeout=90,
    )


def _run_fingerprint_wrapper_mismatch(tmp_path: Path) -> subprocess.CompletedProcess[str]:
    fake_bin = tmp_path / "wrapper-fake-bin"
    fake_bin.mkdir()
    gcloud_log = tmp_path / "wrapper-gcloud.log"
    image = (
        "asia-south1-docker.pkg.dev/perfect-period-305406/"
        "caseops-images/caseops-api@sha256:" + "a" * 64
    )
    expected_sha = "f" * 64
    _write_fake_executable(
        fake_bin / "gcloud",
        """#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" >> "${FAKE_GCLOUD_LOG}"
if [[ "$*" == *"run jobs describe caseops-ip-rule-governance-fingerprint-a0"* ]]; then
  printf '%s\n' "${FAKE_FINGERPRINT_JOB_JSON}"
elif [[ "$*" == *"run jobs execute caseops-ip-rule-governance-fingerprint-a0"* ]]; then
  printf '%s\n' '{"metadata":{"name":"caseops-ip-rule-governance-fingerprint-a0-mismatch"}}'
elif [[ "$*" == *"run jobs executions describe"* && \
  "$*" == *"caseops-ip-rule-governance-fingerprint-a0-mismatch"* ]]; then
  printf '%s\n' "${FAKE_EXECUTION_JSON}"
elif [[ "$*" == *"logging read"* && "$*" == *"stdout"* ]]; then
  printf '%s\n' "${FAKE_FINGERPRINT_JSON}"
elif [[ "$*" == *"logging read"* && "$*" == *"stderr"* ]]; then
  printf ''
fi
""",
    )
    env = os.environ.copy()
    env.update(
        {
            "FAKE_EXECUTION_JSON": _a0_execution_json(
                image,
                expected_sha=expected_sha,
                execution_name="caseops-ip-rule-governance-fingerprint-a0-mismatch",
            ),
            "FAKE_FINGERPRINT_JOB_JSON": _a0_fingerprint_job_json(image),
            "FAKE_FINGERPRINT_JSON": _a0_fingerprint_json(),
            "FAKE_GCLOUD_LOG": _bash_path(gcloud_log),
        }
    )
    return subprocess.run(
        [
            _find_working_bash(),
            "-c",
            (
                'export PATH="$1:$PATH"; '
                'bash scripts/ip-rule-governance-fingerprint-job.sh execute "$2" "$3"'
            ),
            "wrapper-test",
            _bash_path(fake_bin),
            image,
            expected_sha,
        ],
        cwd=REPO_ROOT,
        env=env,
        capture_output=True,
        check=False,
        text=True,
        timeout=90,
    )


def test_deploy_prod_rejects_a_requested_commit_that_is_not_head(tmp_path: Path) -> None:
    result = _run_deploy_with_fakes(tmp_path, "1111111", expected_tag="1111111")

    assert result.returncode != 0
    assert "does not match current HEAD" in result.stdout
    assert not (tmp_path / "gcloud.log").exists()


@pytest.mark.parametrize(
    ("local_branch", "local_main_sha", "error"),
    [
        (None, "abcdef1234567890abcdef1234567890abcdef12", "requires checked-out local main"),
        (
            "release-candidate", "abcdef1234567890abcdef1234567890abcdef12",
            "requires checked-out local main",
        ),
        ("main", "dddddddddddddddddddddddddddddddddddddddd", "local main does not match"),
        ("main", "", "local main does not match"),
    ],
    ids=["detached-at-exact-sha", "other-branch-at-exact-sha", "local-main-drift", "missing-ref"],
)
def test_deploy_prod_requires_local_main_before_remote_or_cloud(
    tmp_path: Path, local_branch: str | None, local_main_sha: str, error: str,
) -> None:
    result = _run_deploy_with_fakes(
        tmp_path, "abcdef1", local_branch=local_branch, local_main_sha=local_main_sha,
    )

    assert result.returncode == 1, result.stdout + result.stderr
    assert error in result.stdout
    assert "release preflight" in result.stdout
    assert not (tmp_path / "git-fetch-count").exists()
    assert not (tmp_path / "gcloud.log").exists()


def test_deploy_prod_rejects_dirty_build_context_before_gcloud(tmp_path: Path) -> None:
    result = _run_deploy_with_fakes(
        tmp_path,
        git_status=" M apps/api/src/caseops_api/main.py",
    )

    assert result.returncode != 0
    assert "build context is dirty" in result.stdout
    assert not (tmp_path / "gcloud.log").exists()


def test_deploy_prod_accepts_clean_head_and_healthy_api(tmp_path: Path) -> None:
    result = _run_deploy_with_fakes(tmp_path, "abcdef1")

    assert result.returncode == 0, result.stdout + result.stderr
    assert "DONE abcdef1" in result.stdout
    assert (tmp_path / "gcloud.log").is_file()
    calls = (tmp_path / "gcloud.log").read_text(encoding="utf-8").splitlines()

    def call_index(fragment: str) -> int:
        return next(index for index, call in enumerate(calls) if fragment in call)

    assert call_index("run jobs execute caseops-db-index-health") < call_index(
        "run jobs update caseops-ip-qa-bootstrap"
    )
    assert call_index("run jobs update caseops-ip-qa-bootstrap") < call_index(
        "run deploy caseops-api"
    )
    assert call_index("run deploy caseops-web") < call_index(
        "run jobs execute caseops-ip-qa-bootstrap"
    )
    assert call_index("reconcile_rate_identity_edge.py prepare") < call_index(
        "run deploy caseops-api"
    )
    assert call_index("run deploy caseops-web") < call_index(
        "reconcile_rate_identity_edge.py verify"
    ) < call_index("run jobs execute caseops-ip-qa-bootstrap")
    for name in ("api", "web"):
        deploy = next(call for call in calls if call.startswith(f"run deploy caseops-{name} "))
        assert "--update-secrets " in deploy
        assert "CASEOPS_RATE_IDENTITY_EDGE_SECRET=caseops-rate-identity-edge-token:1" in deploy
        assert "CASEOPS_RATE_IDENTITY_REQUIRED=true" in deploy
        assert "CASEOPS_RATE_IDENTITY_EDGE_HTTPS=true" in deploy
    assert call_index("run jobs execute caseops-ip-qa-bootstrap") < call_index(
        "gh workflow run prod-verify.yml"
    )
    assert sum("run jobs execute caseops-ip-qa-bootstrap" in call for call in calls) == 1
    assert any(
        "run jobs update caseops-ip-qa-bootstrap" in call
        and "--update-env-vars CASEOPS_QA_RELEASE_SHA=abcdef1234567890abcdef1234567890abcdef12"
        in call
        for call in calls
    )
    assert any(
        "run deploy caseops-api" in call
        and "CASEOPS_MACHINE_READINESS_EVIDENCE_SECRET="
        "caseops-machine-readiness-evidence-secret:latest"
        in call
        for call in calls
    )
    assert any(
        "run deploy caseops-api" in call
        and "--remove-secrets CASEOPS_LLM_API_KEY,CASEOPS_OPENAI_API_KEY,CASEOPS_LLM_GEMINI_API_KEY"
        in call
        and "caseops-openai-api-key" not in call
        and "CASEOPS_LLM_PROVIDER=gemini" in call
        and "CASEOPS_LLM_MODEL=gemini-3.8-flash" in call
        and "CASEOPS_LLM_MODEL_RECOMMENDATIONS=gemini-3.8-flash" in call
        and "CASEOPS_LLM_GEMINI_PROJECT=perfect-period-305406" in call
        and "CASEOPS_LLM_GEMINI_LOCATION=global" in call
        and "CASEOPS_LLM_FALLBACK_ENABLED=false" in call
        for call in calls
    )
    assert any(
        "run jobs update caseops-seed-indian-kanoon-costs" in call
        and "caseops_api.scripts.seed_indian_kanoon_costs" in call
        for call in calls
    )
    assert any("run jobs execute caseops-seed-indian-kanoon-costs" in call for call in calls)
    assert any(
        "run jobs update caseops-backfill-next-hearings" in call
        and "caseops_api.scripts.backfill_next_hearings" in call
        for call in calls
    )
    assert any("run jobs execute caseops-backfill-next-hearings" in call for call in calls)
    assert any(
        "run deploy caseops-api" in call
        and "CASEOPS_INDIAN_KANOON_API_TOKEN=caseops-indian-kanoon-api-token:latest" in call
        and "CASEOPS_INDIAN_KANOON_ENABLED=true" in call
        for call in calls
    )
    assert (
        "gh workflow run prod-verify.yml --repo mishrasanjeev/caseops --ref main "
        "-f expected_release_sha=abcdef1234567890abcdef1234567890abcdef12"
    ) in "\n".join(calls)


def test_deploy_prod_executes_the_complete_two_container_api_contract(tmp_path: Path) -> None:
    """scripts/deploy-prod.sh is the only writer of the caseops-api service.

    The retired infra/cloudrun/api-service.yaml disagreed with production on
    command, billing mode, sidecar, probes and CPU boost. Every release must
    redeploy both containers with their probes and capacity, declare
    request-based billing and startup CPU boost, and leave the image command
    and every environment value it does not own exactly as the live service
    has them.
    """
    result = _run_deploy_with_fakes(tmp_path, "abcdef1")

    assert result.returncode == 0, result.stdout + result.stderr
    calls = (tmp_path / "gcloud.log").read_text(encoding="utf-8").splitlines()
    api_deploys = [call for call in calls if call.startswith("run deploy caseops-api ")]
    assert len(api_deploys) == 1
    service, api, clamav = api_deploys[0].split(" --container ")
    assert {
        "--concurrency 4",
        "--max 12",
        "--max-instances 12",
        "--min 4",
        "--min-instances default",
        "--timeout 120s",
    } <= {" ".join(pair) for pair in pairwise(service.split())}
    # Revision-template flags: gcloud parses every argument after the first
    # --container as a per-container flag and rejects these there.
    declared = {"--cpu-throttling", "--cpu-boost"}
    assert declared <= set(service.split())
    assert not declared & set(api.split() + clamav.split())
    assert api.startswith(
        "api --port 8080 --image "
        "asia-south1-docker.pkg.dev/perfect-period-305406/caseops-images/caseops-api:abcdef1 "
    )
    assert (
        " --startup-probe tcpSocket.port=8080,initialDelaySeconds=0,periodSeconds=2,"
        "timeoutSeconds=1,failureThreshold=120 "
    ) in api
    assert "|CASEOPS_CLAMAV_REQUIRED=true|" in api
    assert "|CASEOPS_DB_POOL_SIZE=3|CASEOPS_DB_MAX_OVERFLOW=3|" in api
    assert api.endswith(" --cpu 2 --memory 4Gi")
    assert clamav == (
        "clamav --image clamav/clamav:1.4 --startup-probe tcpSocket.port=3310,"
        "initialDelaySeconds=0,periodSeconds=2,timeoutSeconds=1,failureThreshold=120"
    )
    arguments = set(api_deploys[0].split())
    for replacing_flag in (
        "--command",
        "--args",
        "--no-cpu-throttling",
        "--no-cpu-boost",
        "--set-env-vars",
        "--clear-env-vars",
        "--env-vars-file",
        "--set-secrets",
        "--clear-secrets",
        "--remove-containers",
    ):
        assert replacing_flag not in arguments
    assert (
        'CMD ["sh", "-c", "exec uvicorn caseops_api.main:create_application --factory '
        '--no-proxy-headers --host 0.0.0.0 --port ${PORT} --app-dir src"]'
    ) in _read_repo_text("apps/api/Dockerfile")


def test_portfolio_queue_provision_and_exact_readback_bracket_routing(tmp_path, monkeypatch):
    result = _run_deploy_with_fakes(tmp_path)
    assert result.returncode == 0, result.stdout + result.stderr
    calls = (tmp_path / "gcloud.log").read_text(encoding="utf-8").splitlines()
    provision = next(index for index, call in enumerate(calls)
                     if call.startswith("scripts/portfolio_export_release.py provision "))
    verify = next(index for index, call in enumerate(calls)
                  if call.startswith("scripts/portfolio_export_release.py verify "))
    api = next(index for index, call in enumerate(calls)
               if call.startswith("run deploy caseops-api "))
    web = next(index for index, call in enumerate(calls)
               if call.startswith("run deploy caseops-web "))
    qa = next(index for index, call in enumerate(calls)
              if call.startswith("run jobs execute caseops-ip-qa-bootstrap "))
    assert provision < api < web < verify < qa
    assert sum("scripts/portfolio_export_release.py provision " in call for call in calls) == 1
    assert sum("scripts/portfolio_export_release.py verify " in call for call in calls) == 1
    assert (
        "CASEOPS_PORTFOLIO_EXPORT_WORKER_SECRET=caseops-portfolio-export-worker-secret:latest"
    ) in calls[api]
    assert "CASEOPS_PORTFOLIO_EXPORT_DISPATCH_MODE=cloud_tasks" in calls[api]
    assert "CASEOPS_PORTFOLIO_EXPORT_TASK_QUEUE=caseops-portfolio-exports" in calls[api]
    arguments = shlex.split(calls[api])
    raw_env = arguments[arguments.index("--update-env-vars") + 1]
    assert raw_env.startswith("^|^")
    pairs = [value.split("=", 1) for value in raw_env[3:].split("|")]
    assert len(pairs) == len({name for name, _value in pairs})
    environment = dict(pairs)
    assert {
        name: environment[name] for name in (
            "CASEOPS_RELEASE_SHA", "CASEOPS_GCP_PROJECT_ID",
            "CASEOPS_PORTFOLIO_EXPORT_DISPATCH_MODE", "CASEOPS_PORTFOLIO_EXPORT_TASK_QUEUE",
            "CASEOPS_PORTFOLIO_EXPORT_TASK_REGION",
        )
    } == {
        "CASEOPS_RELEASE_SHA": "abcdef1234567890abcdef1234567890abcdef12",
        "CASEOPS_GCP_PROJECT_ID": "perfect-period-305406",
        "CASEOPS_PORTFOLIO_EXPORT_DISPATCH_MODE": "cloud_tasks",
        "CASEOPS_PORTFOLIO_EXPORT_TASK_QUEUE": "caseops-portfolio-exports",
        "CASEOPS_PORTFOLIO_EXPORT_TASK_REGION": "asia-south1",
    }
    bindings = arguments[arguments.index("--update-secrets") + 1].split(",")
    rows = [{"name": name, "value": value} for name, value in pairs]
    for binding in bindings:
        name, resource = binding.split("=", 1)
        secret, version = resource.rsplit(":", 1)
        rows.append({"name": name, "valueFrom": {"secretKeyRef": {
            "name": secret, "key": version,
        }}})
    monkeypatch.syspath_prepend(str(REPO_ROOT / "scripts"))
    spec = importlib.util.spec_from_file_location(
        "portfolio_export_deploy_coupling", REPO_ROOT / "scripts/portfolio_export_release.py",
    )
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    release = module.Release(environment["CASEOPS_RELEASE_SHA"])
    release._check_env(rows)
    for required in (
        "CASEOPS_RELEASE_SHA", "CASEOPS_GCP_PROJECT_ID",
        "CASEOPS_PORTFOLIO_EXPORT_DISPATCH_MODE", "CASEOPS_PORTFOLIO_EXPORT_TASK_QUEUE",
        "CASEOPS_PORTFOLIO_EXPORT_TASK_REGION", "CASEOPS_PORTFOLIO_EXPORT_WORKER_SECRET",
    ):
        with pytest.raises(module.Error):
            release._check_env([row for row in rows if row["name"] != required])


@pytest.mark.parametrize("mode", ["provision", "verify"])
def test_portfolio_queue_failure_never_bootstraps_or_dispatches_qa(tmp_path, mode):
    result = _run_deploy_with_fakes(tmp_path, portfolio_export_mode=mode)
    assert result.returncode != 0 and "Portfolio export release failed closed" in result.stderr
    calls = (tmp_path / "gcloud.log").read_text(encoding="utf-8").splitlines()
    assert any(f"portfolio_export_release.py {mode} " in call for call in calls)
    assert not any("run jobs execute caseops-ip-qa-bootstrap" in call for call in calls)
    assert not any("workflow run prod-verify.yml" in call for call in calls)
    if mode == "provision":
        assert not any(call.startswith("run deploy caseops-api ") for call in calls)
    else:
        assert any(call.startswith("run deploy caseops-web ") for call in calls)


@pytest.mark.parametrize("mode", ["prepare", "verify"])
def test_deploy_prod_withholds_qa_and_certification_after_rate_identity_failure(
    tmp_path: Path, mode: str,
) -> None:
    result = _run_deploy_with_fakes(tmp_path, "abcdef1", rate_identity_mode=mode)

    assert result.returncode != 0, result.stdout + result.stderr
    assert "Purpose edge verification failed closed." in result.stderr
    assert "DONE abcdef1" not in result.stdout
    calls = (tmp_path / "gcloud.log").read_text(encoding="utf-8").splitlines()
    assert any(f"reconcile_rate_identity_edge.py {mode} " in call for call in calls)
    assert not any("run jobs execute caseops-ip-qa-bootstrap" in call for call in calls)
    assert not any("gh workflow run prod-verify.yml" in call for call in calls)
    assert not any("scheduler_inventory.py resume" in call for call in calls)
    if mode == "prepare":
        assert not any(call.startswith("run deploy caseops-") for call in calls)
        assert not any("services update-traffic" in call for call in calls)
    else:
        assert sum(call.startswith("run deploy caseops-") for call in calls) == 2


def test_deploy_prod_refuses_a_single_container_api_before_routing(tmp_path: Path) -> None:
    # A full-spec replace from a stale manifest leaves no ClamAV container to
    # carry forward; the release must stop rather than deploy the API alone.
    result = _run_deploy_with_fakes(tmp_path, "abcdef1", traffic_mode="sidecar-missing")

    assert result.returncode != 0
    assert "cannot resolve the deployed ClamAV image" in result.stdout
    calls = (tmp_path / "gcloud.log").read_text(encoding="utf-8").splitlines()
    assert not any(call.startswith("run deploy caseops-") for call in calls)
    assert not any("services update-traffic" in call for call in calls)


def test_deploy_prod_withholds_certification_when_the_sidecar_disappears(
    tmp_path: Path,
) -> None:
    result = _run_deploy_with_fakes(tmp_path, "abcdef1", traffic_mode="sidecar-dropped")

    assert result.returncode != 0
    assert "EG-003 REGRESSION: clamav sidecar missing from caseops-api" in result.stdout
    calls = (tmp_path / "gcloud.log").read_text(encoding="utf-8").splitlines()
    assert any(call.startswith("run deploy caseops-api ") for call in calls)
    assert not any("run jobs execute caseops-ip-qa-bootstrap" in call for call in calls)
    assert not any("gh workflow run prod-verify.yml" in call for call in calls)


_API_RUNTIME_CONTRACT_ERRORS = {
    "api-service-account-drift": "API service identity does not match the document-job invoker",
    "document-project-drift": "CASEOPS_GCP_PROJECT_ID is missing or stale",
    "document-mode-drift": "CASEOPS_DOCUMENT_PROCESSING_DISPATCH_MODE is missing or stale",
    "document-region-drift": "CASEOPS_DOCUMENT_PROCESSING_RUN_REGION is missing or stale",
    "document-job-drift": "CASEOPS_DOCUMENT_PROCESSING_RUN_JOB is missing or stale",
    "court-mode-drift": "CASEOPS_COURT_SYNC_DISPATCH_MODE is missing or stale",
    "court-region-drift": "CASEOPS_COURT_SYNC_RUN_REGION is missing or stale",
    "court-job-drift": "CASEOPS_COURT_SYNC_RUN_JOB is missing or stale",
    "ai-mode-drift": "CASEOPS_AI_JOB_DISPATCH_MODE is missing or stale",
    "ai-region-drift": "CASEOPS_AI_JOB_RUN_REGION is missing or stale",
    "ai-job-drift": "CASEOPS_AI_JOB_RUN_JOB is missing or stale",
    "sarvam-secret-drift": (
        "CASEOPS_SARVAM_API_KEY is not bound to the dedicated latest Secret Manager version"
    ),
    "sarvam-flag-drift": "CASEOPS_SARVAM_DOCUMENT_AI_ENABLED is missing or stale",
    "translation-location-drift": "CASEOPS_GOOGLE_TRANSLATION_LOCATION is missing or stale",
    "billing-drift": "request-based billing is not in effect (cpu-throttling is not true)",
    "cpu-boost-drift": "startup CPU boost is not enabled",
    "cpu-boost-missing": "startup CPU boost is not enabled",
    "concurrency-drift": "containerConcurrency does not match API_CONCURRENCY",
    "db-pool-size-drift": "CASEOPS_DB_POOL_SIZE is missing or stale",
    "db-max-overflow-drift": "CASEOPS_DB_MAX_OVERFLOW is missing or stale",
    "timeout-drift": "request timeout does not match API_TIMEOUT_SECONDS",
    "service-max-drift": "service-level maximum capacity does not match API_MAX_INSTANCES",
    "revision-max-drift": "revision-level maximum capacity does not match API_MAX_INSTANCES",
    "api-command-override": "API container overrides the image command or arguments",
    "api-args-override": "API container overrides the image command or arguments",
}


@pytest.mark.parametrize(
    ("traffic_mode", "expected_error"),
    sorted(_API_RUNTIME_CONTRACT_ERRORS.items()),
    ids=sorted(_API_RUNTIME_CONTRACT_ERRORS),
)
def test_deploy_prod_readback_fails_closed_on_api_runtime_contract_drift(
    tmp_path: Path,
    traffic_mode: str,
    expected_error: str,
) -> None:
    result = _run_deploy_with_fakes(tmp_path, "abcdef1", traffic_mode=traffic_mode)

    assert result.returncode != 0, result.stdout + result.stderr
    assert "TRAFFIC/REVISION DRIFT" in result.stdout
    # Each mode drifts one field; the readback must report exactly that field.
    assert result.stderr.strip() == expected_error
    calls = (tmp_path / "gcloud.log").read_text(encoding="utf-8").splitlines()
    assert any(call.startswith("run deploy caseops-api ") for call in calls)
    assert not any("run jobs execute caseops-ip-qa-bootstrap" in call for call in calls)
    assert not any("gh workflow run prod-verify.yml" in call for call in calls)
    assert "DONE abcdef1" not in result.stdout


@pytest.mark.parametrize("traffic_mode", ["ok", "gcloud-declared", "billing-declared"])
def test_deploy_prod_readback_accepts_each_declared_billing_and_boost_spelling(
    tmp_path: Path,
    traffic_mode: str,
) -> None:
    # "ok" is the live service before the release declared billing: no
    # cpu-throttling annotation, which is Cloud Run's request-based default.
    # gcloud writes the declared flags as "True"; the service reports "true".
    result = _run_deploy_with_fakes(tmp_path, "abcdef1", traffic_mode=traffic_mode)

    assert result.returncode == 0, result.stdout + result.stderr
    assert "DONE abcdef1" in result.stdout


@pytest.mark.parametrize(
    ("traffic_mode", "reported_probe"),
    [
        ("clamav-probe-timeout-drift", "delay=0 period=2 timeout=5 failureThreshold=120"),
        ("clamav-probe-threshold-drift", "delay=0 period=2 timeout=1 failureThreshold=3"),
    ],
    ids=["clamav-probe-timeout-drift", "clamav-probe-threshold-drift"],
)
def test_deploy_prod_withholds_certification_on_clamav_probe_drift(
    tmp_path: Path,
    traffic_mode: str,
    reported_probe: str,
) -> None:
    result = _run_deploy_with_fakes(tmp_path, "abcdef1", traffic_mode=traffic_mode)

    assert result.returncode != 0, result.stdout + result.stderr
    assert (
        f"EG-003 REGRESSION: clamav startup probe {reported_probe}; expected 0/2/1/120."
    ) in result.stdout
    calls = (tmp_path / "gcloud.log").read_text(encoding="utf-8").splitlines()
    assert not any("run jobs execute caseops-ip-qa-bootstrap" in call for call in calls)
    assert not any("gh workflow run prod-verify.yml" in call for call in calls)


def test_deploy_prod_drains_active_prod_verification_before_build(tmp_path: Path) -> None:
    result = _run_deploy_with_fakes(
        tmp_path,
        "abcdef1",
        active_prod_verify_runs="987654321",
    )

    assert result.returncode == 0, result.stdout + result.stderr
    calls = (tmp_path / "gcloud.log").read_text(encoding="utf-8").splitlines()
    cancel_index = next(
        index for index, call in enumerate(calls) if "gh run cancel 987654321" in call
    )
    build_index = next(index for index, call in enumerate(calls) if "builds submit" in call)
    assert cancel_index < build_index
    assert "prod-verify run drain complete." in result.stdout


def test_deploy_prod_keeps_private_projection_scheduler_paused_during_incident(
    tmp_path: Path,
) -> None:
    result = _run_deploy_with_fakes(
        tmp_path,
        "abcdef1",
        private_projection_scheduler_hold="true",
    )

    assert result.returncode == 0, result.stdout + result.stderr
    assert "private projection scheduler remains paused" in result.stdout
    calls = (tmp_path / "gcloud.log").read_text(encoding="utf-8").splitlines()
    assert any(
        "scheduler_inventory.py reconcile" in call
        and "--hold-scheduler-paused caseops-private-projection-maintenance-cadence" in call
        for call in calls
    )


def test_deploy_prod_defaults_to_draining_and_holding_private_projection(
    tmp_path: Path,
) -> None:
    result = _run_deploy_with_fakes(tmp_path, "abcdef1")

    assert result.returncode == 0, result.stdout + result.stderr
    calls = (tmp_path / "gcloud.log").read_text(encoding="utf-8").splitlines()
    assert any(
        "scheduler_inventory.py quiesce" in call
        and "--scheduler caseops-private-projection-maintenance-cadence" in call
        and "--wait-seconds 300" in call
        for call in calls
    )
    assert any(
        "scheduler_inventory.py quiesce" in call
        and "--scheduler caseops-case-tracking-poll-1800-ist" in call
        and "--wait-seconds 300" in call
        for call in calls
    )
    assert any(
        "scheduler_inventory.py reconcile" in call
        and "--hold-scheduler-paused caseops-private-projection-maintenance-cadence" in call
        for call in calls
    )
    assert "private projection cadence remains paused" in result.stdout


def test_deploy_prod_retries_scheduler_reconciliation_with_a_finite_bound() -> None:
    script = _read_repo_text("scripts/deploy-prod.sh")

    reconcile = script.split("--- 3/6 reconcile recurring-job inventory ---", 1)[1].split(
        "# Private projection failures", 1
    )[0]
    assert "for reconcile_attempt in 1 2 3" in reconcile
    assert "failed after three bounded attempts" in reconcile


def test_document_worker_bridge_precedes_migration_and_activation_follows_exact_routing(
    tmp_path: Path,
) -> None:
    result = _run_deploy_with_fakes(tmp_path, "abcdef1")
    assert result.returncode == 0, result.stdout + result.stderr
    calls = (tmp_path / "gcloud.log").read_text(encoding="utf-8").splitlines()

    def index(value: str) -> int:
        return next(offset for offset, call in enumerate(calls) if value in call)

    assert index("document_worker_release.py prepare --workers document,court,ai") < index(
        "scheduler_inventory.py quiesce"
    )
    assert index("document_worker_release.py preflight") < index("builds submit")
    assert index("document_worker_release.py prepare --workers document,court,ai") < index(
        "run jobs execute caseops-migrate-job"
    )
    assert index("run deploy caseops-api") < index(
        "document_worker_release.py activate --workers document,court,ai"
    )
    assert index("document_worker_release.py activate --workers document,court,ai") < index(
        "scheduler_inventory.py resume"
    )
    assert index("document_worker_release.py activate --workers document,court,ai") < index(
        "workflow run prod-verify.yml"
    )
    assert index("document_worker_release.py prepare --workers document,court,ai") < index(
        "scheduler_inventory.py quiesce --scheduler caseops-ai-jobs-cadence"
    )
    assert index("scheduler_inventory.py quiesce --scheduler caseops-ai-jobs-cadence") < index(
        "run jobs execute caseops-migrate-job"
    )
    assert index("document_worker_release.py activate --workers document,court,ai") < index(
        "scheduler_inventory.py resume --scheduler caseops-ai-jobs-cadence"
    )
    assert sum("document_worker_release.py prepare" in call for call in calls) == 1
    assert sum("document_worker_release.py activate" in call for call in calls) == 1


def test_qa_queue_quiescence_precedes_bootstrap_rebuild_and_dispatch(tmp_path: Path) -> None:
    result = _run_deploy_with_fakes(tmp_path, "abcdef1")
    assert result.returncode == 0, result.stdout + result.stderr
    calls = (tmp_path / "gcloud.log").read_text(encoding="utf-8").splitlines()

    def index(value: str) -> int:
        return next(offset for offset, call in enumerate(calls) if value in call)

    assert index("run deploy caseops-web") < index("document_worker_release.py activate")
    assert index("document_worker_release.py activate") < index("scheduler_inventory.py resume")
    resumes = [
        offset for offset, call in enumerate(calls) if "scheduler_inventory.py resume" in call
    ]
    assert len(resumes) == 4
    assert max(resumes) < index("document_worker_release.py quiesce-qa")
    assert index("document_worker_release.py quiesce-qa") < index(
        "run jobs execute caseops-ip-qa-bootstrap"
    ) < index("gh workflow run prod-verify.yml")
    assert sum("run jobs execute caseops-ip-qa-bootstrap" in call for call in calls) == 1


def test_failed_qa_queue_observation_never_bootstraps_or_dispatches(tmp_path: Path) -> None:
    result = _run_deploy_with_fakes(tmp_path, "abcdef1", document_worker_mode="quiesce-qa")
    assert result.returncode != 0 and "Document worker release failed closed" in result.stderr
    calls = (tmp_path / "gcloud.log").read_text(encoding="utf-8")
    assert "document_worker_release.py quiesce-qa" in calls
    assert "run jobs execute caseops-ip-qa-bootstrap" not in calls
    assert "gh workflow run prod-verify.yml" not in calls


@pytest.mark.parametrize("required,phase", [
    ("scheduler_inventory.py resume", "pre-QA document-quiescence gate"),
    ("document_worker_release.py quiesce-qa", "post-QA document-quiescence gate"),
    ("run jobs execute caseops-ip-qa-bootstrap", "post-QA bootstrap gate"),
    ("run jobs execute caseops-ip-qa-bootstrap", "pre-QA dispatch gate"),
])
def test_main_drift_around_qa_queue_and_bootstrap_cannot_certify(
    tmp_path: Path, required: str, phase: str,
) -> None:
    result = _run_deploy_with_fakes(
        tmp_path, "abcdef1", main_drift_after_fetches=_main_refresh_ordinal(phase),
    )
    assert result.returncode != 0
    assert f"main advanced during release at {phase}" in result.stdout
    calls = (tmp_path / "gcloud.log").read_text(encoding="utf-8")
    assert required in calls
    if phase in {"pre-QA document-quiescence gate", "post-QA document-quiescence gate"}:
        assert "run jobs execute caseops-ip-qa-bootstrap" not in calls
    assert "gh workflow run prod-verify.yml" not in calls


@pytest.mark.parametrize("stage", ["preflight", "prepare", "activate"])
def test_document_worker_bridge_failure_never_resumes_or_certifies(
    tmp_path: Path, stage: str
) -> None:
    result = _run_deploy_with_fakes(tmp_path, "abcdef1", document_worker_mode=stage)
    assert result.returncode != 0 and "Document worker release failed closed" in result.stderr
    calls = (tmp_path / "gcloud.log").read_text(encoding="utf-8").splitlines()
    assert not any("scheduler_inventory.py resume" in call for call in calls)
    assert not any("workflow run prod-verify.yml" in call for call in calls)
    if stage in {"preflight", "prepare"}:
        assert not any("run jobs execute caseops-migrate-job" in call for call in calls)
    if stage == "preflight":
        assert not any("builds submit" in call for call in calls)


def test_deploy_prod_retries_transient_artifact_digest_lookup(tmp_path: Path) -> None:
    result = _run_deploy_with_fakes(
        tmp_path,
        "abcdef1",
        artifact_describe_failures=1,
    )

    assert result.returncode == 0, result.stdout + result.stderr
    assert (tmp_path / "artifact-describe-count").read_text(encoding="utf-8").strip() == "2"
    assert "Artifact Registry digest lookup failed (attempt 1/3)" in result.stderr


def test_deploy_prod_rejects_invalid_private_projection_scheduler_hold(
    tmp_path: Path,
) -> None:
    result = _run_deploy_with_fakes(
        tmp_path,
        "abcdef1",
        private_projection_scheduler_hold="yes",
    )

    assert result.returncode == 2
    assert "CASEOPS_PRIVATE_PROJECTION_SCHEDULER_HOLD must be true or false" in result.stdout
    assert not (tmp_path / "gcloud.log").exists()


@pytest.mark.parametrize(
    ("required_call", "forbidden_call", "phase"),
    [
        (None, None, "release preflight"),
        (
            "builds submit",
            "run jobs update caseops-migrate-job",
            "post-build pre-migration gate",
        ),
        (
            "scheduler_inventory.py quiesce",
            "pre_migration_backup.py",
            "pre-backup mutation gate",
        ),
        (
            "pre_migration_backup.py",
            "run jobs update caseops-migrate-job",
            "post-backup pre-migration gate",
        ),
        (
            "run jobs update caseops-ip-qa-bootstrap",
            "run deploy caseops-api",
            "final pre-route gate",
        ),
        (
            "run jobs update caseops-ip-qa-bootstrap",
            "reconcile_rate_identity_edge.py prepare",
            "before-purpose-edge-reconciliation",
        ),
        (
            "reconcile_rate_identity_edge.py prepare",
            "run deploy caseops-api",
            "after-purpose-edge-reconciliation",
        ),
        (
            "reconcile_rate_identity_edge.py prepare",
            "portfolio_export_release.py provision",
            "before-portfolio-export-queue",
        ),
        (
            "portfolio_export_release.py provision",
            "run deploy caseops-api",
            "after-portfolio-export-queue",
        ),
        (
            "run deploy caseops-web",
            "reconcile_rate_identity_edge.py verify",
            "before-effective-purpose-edge-proof",
        ),
        (
            "portfolio_export_release.py verify",
            "run jobs execute caseops-ip-qa-bootstrap",
            "post-route pre-certification gate",
        ),
        (
            "run deploy caseops-web",
            "document_worker_release.py activate",
            "pre-provider-scheduler-resume gate",
        ),
    ],
)
def test_deploy_prod_fails_closed_when_main_advances_during_release(
    tmp_path: Path,
    required_call: str | None,
    forbidden_call: str | None,
    phase: str,
) -> None:
    result = _run_deploy_with_fakes(
        tmp_path,
        "abcdef1",
        main_drift_after_fetches=_main_refresh_ordinal(phase),
    )

    assert result.returncode != 0
    assert f"main advanced during release at {phase}" in result.stdout
    assert "dddddddddddddddddddddddddddddddddddddddd" in result.stdout
    calls = (
        (tmp_path / "gcloud.log").read_text(encoding="utf-8")
        if (tmp_path / "gcloud.log").exists()
        else ""
    )
    if required_call is not None:
        assert required_call in calls
    if forbidden_call is not None:
        assert forbidden_call not in calls
    assert "gh workflow run prod-verify.yml" not in calls
    assert "=== deploy-prod.sh — DONE" not in result.stdout


@pytest.mark.parametrize("mode", ["failed", "unknown", "pending"])
def test_deploy_refuses_migration_and_routing_without_backup_completion(tmp_path, mode):
    result = _run_deploy_with_fakes(tmp_path, "abcdef1", backup_mode=mode)
    assert result.returncode != 0
    assert "Backup checkpoint failed closed." in result.stderr
    calls = (tmp_path / "gcloud.log").read_text(encoding="utf-8")
    assert "builds submit" in calls and calls.count("pre_migration_backup.py") == 1
    for forbidden in (
        "run jobs update caseops-migrate-job", "run jobs execute caseops-migrate-job",
        "run deploy caseops-api", "services update-traffic", "scheduler_inventory.py resume",
        "gh workflow run prod-verify.yml",
    ):
        assert forbidden not in calls


def test_deploy_prod_does_not_repeat_a_successful_current_generation_qa_bootstrap(
    tmp_path: Path,
) -> None:
    result = _run_deploy_with_fakes(tmp_path, "abcdef1", qa_already_completed=True)

    assert result.returncode == 0, result.stdout + result.stderr
    calls = (tmp_path / "gcloud.log").read_text(encoding="utf-8").splitlines()
    assert not any("run jobs execute caseops-ip-qa-bootstrap" in call for call in calls)
    assert "no second execution" in result.stdout
    assert any("gh workflow run prod-verify.yml" in call for call in calls)


def test_deploy_prod_normalizes_windows_crlf_before_qa_execution_arguments(
    tmp_path: Path,
) -> None:
    result = _run_deploy_with_fakes(tmp_path, "abcdef1", python_crlf=True)

    assert result.returncode == 0, result.stdout + result.stderr
    calls = (tmp_path / "gcloud.log").read_text(encoding="utf-8").splitlines()
    assert sum("run jobs execute caseops-ip-qa-bootstrap" in call for call in calls) == 1
    assert any("run jobs executions describe caseops-ip-qa-bootstrap-old" in call for call in calls)
    assert any("run jobs executions describe caseops-ip-qa-bootstrap-new" in call for call in calls)


def test_deploy_prod_refuses_to_retry_a_failed_current_generation_qa_bootstrap(
    tmp_path: Path,
) -> None:
    result = _run_deploy_with_fakes(tmp_path, "abcdef1", qa_already_failed=True)

    assert result.returncode != 0
    calls = (tmp_path / "gcloud.log").read_text(encoding="utf-8").splitlines()
    assert not any("run jobs execute caseops-ip-qa-bootstrap" in call for call in calls)
    assert not any("gh workflow run prod-verify.yml" in call for call in calls)
    assert "refusing an automatic retry" in result.stdout


@pytest.mark.parametrize("variant", [None, "whole-cpu"])
def test_migration_readback_accepts_the_declared_contract(variant: str | None) -> None:
    result = _run_migration_readback(
        _migration_job_payload(FAKE_IMMUTABLE_API_IMAGE, drift=variant)
    )

    assert result.returncode == 0, result.stdout + result.stderr
    assert "migrate-job contract verified." in result.stdout


@pytest.mark.parametrize(
    ("drift", "expected"),
    [
        ("lock-timeout", "environment (variables: CASEOPS_MIGRATION_DB_LOCK_TIMEOUT_MS)"),
        # The retired migrate-job.yaml omitted this variable, and Settings then
        # rejects CASEOPS_ENV=cloud before alembic can start.
        ("auto-migrate-unset", "environment (variables: CASEOPS_AUTO_MIGRATE)"),
        ("extra-variable", "environment (variables: CASEOPS_EXTRA_TOKEN)"),
        ("retired-manifest-command", "args, command"),
        ("pinned-secret", "secrets (variables: CASEOPS_AUTH_SECRET)"),
        ("cloud-sql-unset", "cloud_sql"),
        ("service-account", "service_account"),
        ("stale-image", "image"),
        ("task-timeout", "task_timeout"),
        ("retries", "max_retries"),
        ("memory", "memory"),
        ("task-count", "task_count"),
        ("task-count-unset", "task_count"),
        ("parallelism", "parallelism"),
        ("parallelism-unset", "parallelism"),
        ("parallel-migrations", "parallelism, task_count"),
        (
            "second-container",
            "args, command, cpu, environment, image, memory, secrets, single_container",
        ),
    ],
)
def test_migration_readback_names_each_drifted_field(drift: str, expected: str) -> None:
    result = _run_migration_readback(
        _migration_job_payload(FAKE_IMMUTABLE_API_IMAGE, drift=drift)
    )

    assert result.returncode != 0
    assert f"caseops-migrate-job contract drift: {expected}" in result.stderr
    output = result.stdout + result.stderr
    assert "migrate-job contract verified." not in output
    # Drifted values stay out of release logs; only field and variable names print.
    for value in ("424242", "canary-extra-value", "default-compute@"):
        assert value not in output


@pytest.mark.parametrize("migration_job_missing", [False, True], ids=["update", "create"])
@pytest.mark.parametrize(
    ("drift", "expected"),
    [
        ("lock-timeout", "environment (variables: CASEOPS_MIGRATION_DB_LOCK_TIMEOUT_MS)"),
        ("task-count", "task_count"),
        ("task-count-unset", "task_count"),
        ("parallelism", "parallelism"),
        ("parallelism-unset", "parallelism"),
        ("parallel-migrations", "parallelism, task_count"),
    ],
)
def test_deploy_prod_refuses_migration_job_drift_before_execution(
    tmp_path: Path,
    drift: str,
    expected: str,
    migration_job_missing: bool,
) -> None:
    result = _run_deploy_with_fakes(
        tmp_path, migration_job_drift=drift, migration_job_missing=migration_job_missing
    )

    assert result.returncode != 0
    assert result.stderr.strip() == f"caseops-migrate-job contract drift: {expected}"
    calls = (tmp_path / "gcloud.log").read_text(encoding="utf-8")
    action = "create" if migration_job_missing else "update"
    assert f"run jobs {action} caseops-migrate-job" in calls
    assert "run jobs describe caseops-migrate-job" in calls
    assert "run jobs execute caseops-migrate-job" not in calls
    assert "run deploy caseops-api" not in calls
    assert "gh workflow run prod-verify.yml" not in calls


MIGRATION_JOB_CONTRACT_FLAGS = (
    "--command python",
    "--args ^|^-m|alembic|upgrade|head",
    "--service-account caseops-runtime@perfect-period-305406.iam.gserviceaccount.com",
    "--set-env-vars CASEOPS_ENV=cloud,CASEOPS_AUTO_MIGRATE=false,"
    "CASEOPS_MIGRATION_DB_CONNECT_TIMEOUT_SECONDS=10,"
    "CASEOPS_MIGRATION_DB_STATEMENT_TIMEOUT_MS=900000,"
    "CASEOPS_MIGRATION_DB_LOCK_TIMEOUT_MS=5000,"
    "CASEOPS_MIGRATION_DB_IDLE_TRANSACTION_TIMEOUT_MS=60000 ",
    "--set-secrets CASEOPS_DATABASE_URL=caseops-database-url:latest,"
    "CASEOPS_AUTH_SECRET=caseops-auth-secret:latest ",
    "--set-cloudsql-instances perfect-period-305406:asia-south1:caseops-db",
    "--cpu 1 ",
    "--memory 512Mi",
    "--task-timeout 30m",
    "--max-retries 1 ",
    "--tasks 1 ",
    "--parallelism 1 ",
    f"--image {FAKE_IMMUTABLE_API_IMAGE}",
)


def _migration_calls(tmp_path: Path) -> list[str]:
    return [
        call
        for call in (tmp_path / "gcloud.log").read_text(encoding="utf-8").splitlines()
        if "caseops-migrate-job" in call
    ]


def test_deploy_prod_converges_the_complete_migration_job_contract(tmp_path: Path) -> None:
    result = _run_deploy_with_fakes(tmp_path, "abcdef1")

    assert result.returncode == 0, result.stdout + result.stderr
    assert "migrate-job contract verified." in result.stdout
    calls = _migration_calls(tmp_path)
    kinds = [call.split(" caseops-migrate-job", 1)[0] for call in calls]
    assert kinds == [
        "run jobs describe",
        "run jobs update",
        "run jobs describe",
        "run jobs execute",
    ], calls
    update = calls[1]
    for flag in MIGRATION_JOB_CONTRACT_FLAGS:
        assert flag in update, flag
    # A partial --update-env-vars would keep whatever else the live job carries.
    assert "--update-env-vars" not in update
    assert "--update-secrets" not in update
    assert "--format=json" in calls[2]


def test_deploy_prod_creates_a_missing_migration_job_with_the_complete_contract(
    tmp_path: Path,
) -> None:
    result = _run_deploy_with_fakes(tmp_path, "abcdef1", migration_job_missing=True)

    assert result.returncode == 0, result.stdout + result.stderr
    calls = _migration_calls(tmp_path)
    kinds = [call.split(" caseops-migrate-job", 1)[0] for call in calls]
    assert kinds == [
        "run jobs describe",
        "run jobs create",
        "run jobs describe",
        "run jobs execute",
    ], calls
    for flag in MIGRATION_JOB_CONTRACT_FLAGS:
        assert flag in calls[1], flag


def test_deploy_prod_fails_before_routing_if_qa_repin_executes_the_job(
    tmp_path: Path,
) -> None:
    result = _run_deploy_with_fakes(
        tmp_path,
        "abcdef1",
        qa_execution_drift=True,
    )

    assert result.returncode != 0, result.stdout + result.stderr
    calls = (tmp_path / "gcloud.log").read_text(encoding="utf-8")
    assert "run jobs update caseops-ip-qa-bootstrap" in calls
    assert "run deploy caseops-api" not in calls
    assert "DONE abcdef1" not in result.stdout


def test_deploy_prod_fails_if_exact_release_verification_cannot_be_dispatched(
    tmp_path: Path,
) -> None:
    result = _run_deploy_with_fakes(tmp_path, "abcdef1", gh_mode="fail")

    assert result.returncode != 0
    assert "DONE abcdef1" not in result.stdout


def test_deploy_prod_certifies_both_services_without_a_default_gcloud_project(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("CLOUDSDK_CORE_PROJECT", raising=False)

    result = _run_deploy_with_fakes(tmp_path, "abcdef1")

    assert result.returncode == 0, result.stdout + result.stderr
    calls = (tmp_path / "gcloud.log").read_text(encoding="utf-8").splitlines()
    assert any(
        call.startswith("run services describe caseops-web ")
        and "containers[0].image" in call for call in calls
    )
    assert any(
        call.startswith("run services describe caseops-api ")
        and "--project perfect-period-305406" in call
        and "--format=json" in call
        for call in calls
    )
    assert not any("startupProbe.failureThreshold" in call for call in calls)
    assert any(call.startswith("gh workflow run prod-verify.yml ") for call in calls)


def test_deploy_prod_uses_regional_cloud_build_single_git_fetch_and_cached_api_describe(
    tmp_path: Path,
) -> None:
    result = _run_deploy_with_fakes(tmp_path, "abcdef1")
    assert result.returncode == 0, result.stdout + result.stderr

    calls = (tmp_path / "gcloud.log").read_text(encoding="utf-8").splitlines()
    git_calls = (tmp_path / "git.log").read_text(encoding="utf-8").splitlines()

    total_fences = sum(
        1
        for line in _read_repo_text("scripts/deploy-prod.sh").splitlines()
        if line.startswith("assert_current_main ")
    )
    assert sum(line.startswith("fetch ") for line in git_calls) == 1
    assert sum(line.startswith("ls-remote ") for line in git_calls) == total_fences - 1

    build_calls = [call for call in calls if call.startswith("builds submit ")]
    assert len(build_calls) == 2
    for call in build_calls:
        assert "--region asia-south1" in call
        assert "--default-buckets-behavior=regional-user-owned-bucket" in call

    # EG-003 ClamAV checks read from LIVE_API_SERVICE_JSON instead of spawning
    # five consecutive `gcloud run services describe caseops-api` calls.
    assert not any("containers[].name" in call for call in calls)
    assert not any("containers[1].startupProbe" in call for call in calls)
    assert sum(
        call.startswith("run services describe caseops-api ") and "--format=json" in call
        for call in calls
    ) == 1


def test_deploy_prod_fails_before_routing_on_database_index_health_failure(
    tmp_path: Path,
) -> None:
    result = _run_deploy_with_fakes(tmp_path, "abcdef1", index_health_mode="fail")

    assert result.returncode != 0
    assert "DONE abcdef1" not in result.stdout
    calls = (tmp_path / "gcloud.log").read_text(encoding="utf-8")
    assert "run jobs execute caseops-db-index-health" in calls
    assert "run deploy caseops-api" not in calls


def test_a0_deploy_captures_final_pre_route_baseline_in_fail_closed_order(
    tmp_path: Path,
) -> None:
    result = _run_deploy_with_fakes(tmp_path, "abcdef1", a0_mode="ok")

    assert result.returncode == 0, result.stdout + result.stderr
    baseline = json.loads((tmp_path / "a0-baseline.json").read_text(encoding="utf-8"))
    assert len(baseline["overall_sha256"]) == 64
    calls = (tmp_path / "gcloud.log").read_text(encoding="utf-8").splitlines()

    def call_index(fragment: str) -> int:
        return next(index for index, call in enumerate(calls) if fragment in call)

    assert call_index("run jobs execute caseops-migrate-job") < call_index(
        "scheduler_inventory.py reconcile"
    )
    assert call_index("scheduler_inventory.py reconcile") < call_index(
        "reconcile_monitoring_alerts.py reconcile"
    )
    assert call_index("reconcile_monitoring_alerts.py reconcile") < call_index(
        "run jobs execute caseops-db-index-health"
    )
    assert call_index("run jobs execute caseops-db-index-health") < call_index(
        "run jobs update caseops-ip-qa-bootstrap"
    )
    assert call_index("run jobs update caseops-ip-qa-bootstrap") < call_index(
        "run jobs executions list"
    )
    assert call_index("run jobs executions list") < call_index(
        "run jobs execute caseops-ip-rule-governance-fingerprint-a0"
    )
    assert call_index("run jobs execute caseops-ip-rule-governance-fingerprint-a0") < call_index(
        "run deploy caseops-api"
    )
    assert sum("run jobs executions list" in call for call in calls) == 1


@pytest.mark.parametrize(
    "a0_mode",
    ["pending-structured-empty", "pending-structured-timeout"],
)
def test_a0_fingerprint_waits_for_terminal_status_and_reads_structured_log(
    tmp_path: Path,
    a0_mode: str,
) -> None:
    result = _run_deploy_with_fakes(
        tmp_path,
        "abcdef1",
        a0_mode=a0_mode,
    )

    assert result.returncode == 0, result.stdout + result.stderr
    baseline = json.loads((tmp_path / "a0-baseline.json").read_text(encoding="utf-8"))
    assert baseline["schema_version"] == 1
    calls = (tmp_path / "gcloud.log").read_text(encoding="utf-8").splitlines()
    execution_describes = [
        call
        for call in calls
        if "run jobs executions describe caseops-ip-rule-governance-fingerprint-a0-test" in call
    ]
    assert len(execution_describes) == 2
    assert any(
        "logging read" in call and "--order desc" in call and "--format=json" in call
        for call in calls
    )
    assert any("auth print-access-token" in call for call in calls)
    assert any("logging.googleapis.com/v2/entries:list" in call for call in calls)


@pytest.mark.parametrize(
    "a0_mode",
    ["qa-executed", "nonterminal", "fingerprint-fail"],
)
def test_a0_deploy_does_not_route_when_pre_route_control_fails(
    tmp_path: Path,
    a0_mode: str,
) -> None:
    result = _run_deploy_with_fakes(tmp_path, "abcdef1", a0_mode=a0_mode)

    assert result.returncode != 0, result.stdout + result.stderr
    calls = (tmp_path / "gcloud.log").read_text(encoding="utf-8")
    assert "run deploy caseops-api" not in calls
    assert not (tmp_path / "a0-baseline.json").exists()


def test_fingerprint_wrapper_fails_on_local_expected_digest_mismatch(
    tmp_path: Path,
) -> None:
    result = _run_fingerprint_wrapper_mismatch(tmp_path)

    assert result.returncode != 0
    assert "did not match the expected overall SHA-256" in result.stderr
    calls = (tmp_path / "wrapper-gcloud.log").read_text(encoding="utf-8")
    assert (
        "run jobs executions describe caseops-ip-rule-governance-fingerprint-a0-mismatch" in calls
    )
    assert 'execution_name"="caseops-ip-rule-governance-fingerprint-a0-mismatch' in calls


@pytest.mark.parametrize(
    ("traffic_mode", "expected_message"),
    [
        ("drift", "TRAFFIC/REVISION DRIFT"),
        ("generation-drift", "TRAFFIC/REVISION DRIFT"),
        ("flag-enabled", "TRAFFIC/REVISION DRIFT"),
        ("capacity-drift", "TRAFFIC/REVISION DRIFT"),
        ("secret-drift", "TRAFFIC/REVISION DRIFT"),
        ("llm-provider-drift", "TRAFFIC/REVISION DRIFT"),
        ("llm-secret-drift", "TRAFFIC/REVISION DRIFT"),
        ("scanner-disabled", "TRAFFIC/REVISION DRIFT"),
        ("api-probe-drift", "TRAFFIC/REVISION DRIFT"),
        ("startup-serialized", "TRAFFIC/REVISION DRIFT"),
        ("startup-malformed", "TRAFFIC/REVISION DRIFT"),
        ("image-drift", "REVISION IMAGE DRIFT"),
    ],
)
def test_deploy_prod_fails_closed_on_api_traffic_or_config_drift(
    tmp_path: Path,
    traffic_mode: str,
    expected_message: str,
) -> None:
    # A disabled release, so an enabled live flag is drift whatever the repo state says.
    result = _run_deploy_with_fakes(
        tmp_path, traffic_mode=traffic_mode, governance_state=_disabled_governance_state()
    )

    assert result.returncode != 0, result.stdout + result.stderr
    assert expected_message in result.stdout
    assert "DONE abcdef1" not in result.stdout


@pytest.mark.parametrize(
    ("curl_mode", "expected_message"),
    [
        ("network-fail", "API health request failed"),
        ("degraded", "API health response is not healthy"),
    ],
)
def test_deploy_prod_fails_closed_on_unhealthy_api(
    tmp_path: Path,
    curl_mode: str,
    expected_message: str,
) -> None:
    result = _run_deploy_with_fakes(tmp_path, curl_mode=curl_mode)

    assert result.returncode != 0, result.stdout + result.stderr
    assert expected_message in result.stdout
    assert "=== deploy-prod.sh — DONE" not in result.stdout


_GOVERNANCE_EVIDENCE = "docs/ip-implementation/evidence/m2/IPLF-027B/a2-enable-offline.json"


def _utc_in(days: float) -> str:
    return (datetime.now(UTC) + timedelta(days=days)).strftime("%Y-%m-%dT%H:%M:%SZ")


def _enabled_governance_state(**overrides: object) -> dict[str, object]:
    state: dict[str, object] = {
        "schema_version": 1,
        "enabled": True,
        "rollout_expires_at": _utc_in(30),
        "approved_by": "Release Owner",
        "evidence": _GOVERNANCE_EVIDENCE,
    }
    state.update(overrides)
    return state


def _api_deploy_call(tmp_path: Path) -> str:
    calls = (tmp_path / "gcloud.log").read_text(encoding="utf-8").splitlines()
    (deploy,) = [call for call in calls if call.startswith("run deploy caseops-api ")]
    return deploy.split(" --container ")[1]


_NATIVE_LINK_SOURCE = "apps/web/native-links/production.json"
_NATIVE_API_KEYS = (
    "CASEOPS_NATIVE_AUTH_ENABLED", "CASEOPS_NATIVE_SIGNING_ENABLED", "CASEOPS_NATIVE_REDIRECT_URIS",
)
_NATIVE_WEB_KEYS = ("CASEOPS_NATIVE_LINK_CONFIG_FILE", "CASEOPS_NATIVE_LINK_CONFIG_SHA256")


def _native_link_config(**overrides: object) -> str:
    return json.dumps({
        "schemaVersion": 1, "kind": "caseops-native-links", "syntheticDataOnly": False,
        "redirectUri": "https://caseops.ai/native/oauth/callback",
        "ios": {
            "bundleIdentifier": "ai.caseops.mobile", "applicationIdentifierPrefix": "X9Y8Z7W6V5",
        },
        "android": {"packageName": "ai.caseops.mobile", "signingCertificateSha256": [
            "ebf387aaef4a5bf0de29d82bac7f6267988895bc48f63a518d23b1fb4690ec8f"]},
        **overrides,
    }, separators=(",", ":"))


def _removed_env(call: str) -> set[str]:
    tokens = call.split(" ")
    removed = [
        tokens[index + 1] for index, token in enumerate(tokens) if token == "--remove-env-vars"
    ]
    assert len(removed) <= 1, call
    return set(removed[0].split(",")) if removed else set()


def _api_removed_env(api: str) -> set[str]:
    return _removed_env(api)


def _web_deploy_call(tmp_path: Path) -> str:
    calls = (tmp_path / "gcloud.log").read_text(encoding="utf-8").splitlines()
    (deploy,) = [call for call in calls if call.startswith("run deploy caseops-web ")]
    return deploy


def test_deploy_prod_without_native_link_input_removes_native_configuration(
    tmp_path: Path,
) -> None:
    result = _run_deploy_with_fakes(tmp_path)

    assert result.returncode == 0, result.stdout + result.stderr
    assert "native sign-in disabled" in result.stdout
    api, web = _api_deploy_call(tmp_path), _web_deploy_call(tmp_path)
    assert set(_NATIVE_API_KEYS) <= _api_removed_env(api)
    assert "CASEOPS_NATIVE_SIGNING_SECRET" not in api
    assert not any(f"{key}=" in api for key in _NATIVE_API_KEYS)
    assert _removed_env(web) == set(_NATIVE_WEB_KEYS)
    assert not any(f"{key}=" in web for key in _NATIVE_WEB_KEYS)
    calls = (tmp_path / "gcloud.log").read_text(encoding="utf-8")
    assert "caseops-native-signing-secret" not in calls


def test_deploy_prod_enables_native_sign_in_from_the_committed_link_input(
    tmp_path: Path,
) -> None:
    config = _native_link_config()
    result = _run_deploy_with_fakes(tmp_path, native_link_config=config)

    assert result.returncode == 0, result.stdout + result.stderr
    digest = hashlib.sha256(config.encode("utf-8")).hexdigest()
    assert f"native sign-in enabled from {_NATIVE_LINK_SOURCE} ({digest})" in result.stdout
    calls = (tmp_path / "gcloud.log").read_text(encoding="utf-8").splitlines()
    describe = "secrets versions describe latest --secret caseops-native-signing-secret "
    secret = next(index for index, call in enumerate(calls) if call.startswith(describe))
    api_index = next(index for index, call in enumerate(calls)
                     if call.startswith("run deploy caseops-api "))
    assert secret < api_index
    api, web = _api_deploy_call(tmp_path), _web_deploy_call(tmp_path)
    assert (
        "|CASEOPS_NATIVE_AUTH_ENABLED=true|CASEOPS_NATIVE_SIGNING_ENABLED=true"
        '|CASEOPS_NATIVE_REDIRECT_URIS=["https://caseops.ai/native/oauth/callback"] '
    ) in api
    assert ",CASEOPS_NATIVE_SIGNING_SECRET=caseops-native-signing-secret:latest " in api
    assert not _api_removed_env(api) & set(_NATIVE_API_KEYS)
    assert (
        ",CASEOPS_NATIVE_LINK_CONFIG_FILE=/app/apps/web/native-links/production.json"
        f",CASEOPS_NATIVE_LINK_CONFIG_SHA256={digest} "
    ) in web
    assert "--remove-env-vars" not in web


def test_deploy_prod_admits_an_android_only_native_link_input(tmp_path: Path) -> None:
    config = json.loads(_native_link_config())
    del config["ios"]
    encoded = json.dumps(config, separators=(",", ":"))
    result = _run_deploy_with_fakes(tmp_path, native_link_config=encoded)

    assert result.returncode == 0, result.stdout + result.stderr
    digest = hashlib.sha256(encoded.encode("utf-8")).hexdigest()
    assert f"CASEOPS_NATIVE_LINK_CONFIG_SHA256={digest} " in _web_deploy_call(tmp_path)
    assert "|CASEOPS_NATIVE_AUTH_ENABLED=true|" in _api_deploy_call(tmp_path)


@pytest.mark.parametrize("state", ["", "DISABLED", "DESTROYED"])
def test_deploy_prod_refuses_ocr_without_an_enabled_sarvam_secret_before_mutation(
    tmp_path: Path, state: str,
) -> None:
    result = _run_deploy_with_fakes(tmp_path, sarvam_secret_state=state)

    assert result.returncode == 2, result.stdout + result.stderr
    assert "OCR needs an enabled caseops-sarvam-api-key version" in result.stdout
    calls = (tmp_path / "gcloud.log").read_text(encoding="utf-8").splitlines()
    assert any(
        call.startswith("secrets versions describe latest --secret caseops-sarvam-api-key ")
        for call in calls
    )
    for mutation in ("builds submit", "run jobs", "run deploy", "scheduler jobs"):
        assert not any(call.startswith(mutation) for call in calls), mutation


def test_deploy_prod_refuses_native_sign_in_without_an_enabled_signing_secret(
    tmp_path: Path,
) -> None:
    result = _run_deploy_with_fakes(
        tmp_path, native_link_config=_native_link_config(), native_secret_state="",
    )

    assert result.returncode == 2
    assert "native sign-in needs an enabled caseops-native-signing-secret version" in result.stdout
    calls = (tmp_path / "gcloud.log").read_text(encoding="utf-8").splitlines()
    assert not any(call.startswith("run deploy caseops-api ") for call in calls)
    assert not any(call.startswith("run deploy caseops-web ") for call in calls)


@pytest.mark.parametrize("config", [
    _native_link_config(syntheticDataOnly=True),
    _native_link_config(
        ios={"bundleIdentifier": "ai.caseops.mobile", "applicationIdentifierPrefix": "ABCDE12345"},
    ),
    _native_link_config(redirectUri="https://caseops.ai/native/oauth/callback?x=1"),
    "{}",
])
def test_deploy_prod_refuses_an_invalid_native_link_input_before_cloud_work(
    tmp_path: Path, config: str,
) -> None:
    result = _run_deploy_with_fakes(tmp_path, native_link_config=config)

    assert result.returncode == 2
    release = "abcdef1234567890abcdef1234567890abcdef12"
    assert f"{_NATIVE_LINK_SOURCE} at {release} was refused" in result.stdout
    assert "NATIVE_LINK_RELEASE_REFUSED" in result.stderr
    log = tmp_path / "gcloud.log"
    calls = log.read_text(encoding="utf-8").splitlines() if log.exists() else []
    assert not any(call.startswith(("builds ", "run ")) for call in calls)


def test_deploy_prod_offline_default_does_not_read_ambient_governance_state(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    read_repo_text = _read_repo_text

    def reject_ambient_policy(relative_path: str) -> str:
        assert relative_path != _GOVERNANCE_STATE_FILE, (
            "An unrelated deployment rehearsal must declare its own policy"
        )
        return read_repo_text(relative_path)

    monkeypatch.setattr(sys.modules[__name__], "_read_repo_text", reject_ambient_policy)
    result = _run_deploy_with_fakes(tmp_path)

    assert result.returncode == 0, result.stdout + result.stderr
    assert "|CASEOPS_IP_RULE_GOVERNANCE_ENABLED=false|" in _api_deploy_call(tmp_path)
    assert "DONE abcdef1" in result.stdout


def test_deploy_prod_replays_actual_committed_governance_policy(tmp_path: Path) -> None:
    state_result = subprocess.run(
        ["git", "-C", str(REPO_ROOT), "show", f"HEAD:{_GOVERNANCE_STATE_FILE}"],
        capture_output=True, text=True, timeout=10, check=True,
    )
    state = json.loads(state_result.stdout)
    committed: tuple[str, ...] = ()
    if state["enabled"]:
        evidence = state["evidence"]
        assert isinstance(evidence, str)
        kind = subprocess.run(
            ["git", "-C", str(REPO_ROOT), "cat-file", "-t", f"HEAD:{evidence}"],
            capture_output=True, text=True, timeout=10, check=True,
        )
        assert kind.stdout.strip() == "blob"
        committed = (evidence,)

    result = _run_deploy_with_fakes(
        tmp_path, governance_state=state, committed_files=committed,
    )

    assert result.returncode == 0, result.stdout + result.stderr
    enabled = str(state["enabled"]).lower()
    api = _api_deploy_call(tmp_path)
    assert f"|CASEOPS_IP_RULE_GOVERNANCE_ENABLED={enabled}|" in api
    if state["enabled"]:
        assert (
            f"CASEOPS_IP_RULE_GOVERNANCE_ROLLOUT_EXPIRES_AT={state['rollout_expires_at']}|"
        ) in api
        assert _api_removed_env(api) == set(_NATIVE_API_KEYS)
    else:
        assert "CASEOPS_IP_RULE_GOVERNANCE_ROLLOUT_EXPIRES_AT" in _api_removed_env(api)
    assert f"rule governance explicitly {enabled}" in result.stdout
    assert "DONE abcdef1" in result.stdout


def test_deploy_prod_disabled_state_sets_false_and_removes_a_stale_expiry(
    tmp_path: Path,
) -> None:
    # The live service still carries an earlier A2 configuration.
    result = _run_deploy_with_fakes(
        tmp_path,
        governance_state=_disabled_governance_state(),
        live_governance_flag="true",
        live_governance_expiry=_utc_in(10),
    )

    assert result.returncode == 0, result.stdout + result.stderr
    api = _api_deploy_call(tmp_path)
    assert "|CASEOPS_IP_RULE_GOVERNANCE_ENABLED=false|" in api
    assert "CASEOPS_IP_RULE_GOVERNANCE_ROLLOUT_EXPIRES_AT" in _api_removed_env(api)
    assert "CASEOPS_IP_RULE_GOVERNANCE_ROLLOUT_EXPIRES_AT=" not in api
    assert (tmp_path / "live-governance-flag").read_text(encoding="utf-8") == "false"
    assert not (tmp_path / "live-governance-expiry").exists()
    assert "rule governance explicitly false" in result.stdout
    assert "DONE abcdef1" in result.stdout


def test_deploy_prod_disabled_readback_rejects_a_lingering_expiry(tmp_path: Path) -> None:
    result = _run_deploy_with_fakes(
        tmp_path,
        traffic_mode="governance-expiry-stale",
        governance_state=_disabled_governance_state(),
    )

    assert result.returncode != 0, result.stdout + result.stderr
    assert "TRAFFIC/REVISION DRIFT" in result.stdout
    assert result.stderr.strip() == (
        "CASEOPS_IP_RULE_GOVERNANCE_ROLLOUT_EXPIRES_AT remains while rule governance is disabled"
    )
    calls = (tmp_path / "gcloud.log").read_text(encoding="utf-8")
    assert "run jobs execute caseops-ip-qa-bootstrap" not in calls
    assert "gh workflow run prod-verify.yml" not in calls


@pytest.mark.parametrize(
    ("state", "committed", "a1_migration", "expected_error"),
    [
        (
            _enabled_governance_state(), (), True,
            f"evidence {_GOVERNANCE_EVIDENCE} is not a committed file",
        ),
        (
            _enabled_governance_state(), (_GOVERNANCE_EVIDENCE,), False,
            "without A1 migration 20261031_0002 in apps/api/alembic/versions",
        ),
        (
            _enabled_governance_state(rollout_expires_at=_utc_in(-1)),
            (_GOVERNANCE_EVIDENCE,), True, "has passed",
        ),
        (
            _enabled_governance_state(rollout_expires_at=_utc_in(181)),
            (_GOVERNANCE_EVIDENCE,), True, "is more than 180 days away",
        ),
        (
            _enabled_governance_state(rollout_expires_at="2026-12-31T18:30:00+00:00"),
            (_GOVERNANCE_EVIDENCE,), True, "must be a UTC timestamp",
        ),
        (
            {**_enabled_governance_state(), "note": "extra"},
            (_GOVERNANCE_EVIDENCE,), True, "must be an object with exactly the keys",
        ),
        (
            _enabled_governance_state(approved_by=" "),
            (_GOVERNANCE_EVIDENCE,), True, "approved_by must name the approving owner",
        ),
        (
            _enabled_governance_state(evidence="../outside.json"),
            ("../outside.json",), True, "evidence must be a repository-relative file path",
        ),
        (
            _enabled_governance_state(enabled="true"),
            (_GOVERNANCE_EVIDENCE,), True, "enabled must be true or false",
        ),
        (
            _enabled_governance_state(enabled=False),
            (_GOVERNANCE_EVIDENCE,), True, "must be null while disabled",
        ),
    ],
    ids=[
        "evidence-not-committed", "a1-migration-missing", "expired", "beyond-180-days",
        "offset-timestamp", "extra-key", "blank-approver", "evidence-outside-repo",
        "string-enabled", "disabled-with-expiry",
    ],
)
def test_deploy_prod_refuses_invalid_governance_state_before_any_cloud_call(
    tmp_path: Path,
    state: dict[str, object],
    committed: tuple[str, ...],
    a1_migration: bool,
    expected_error: str,
) -> None:
    result = _run_deploy_with_fakes(
        tmp_path,
        governance_state=state,
        committed_files=committed,
        a1_migration=a1_migration,
    )

    assert result.returncode == 2, result.stdout + result.stderr
    assert expected_error in result.stdout + result.stderr
    assert "ERROR:" in result.stdout
    assert not (tmp_path / "gcloud.log").exists(), "no gh, gcloud or curl call may run"


def test_deploy_prod_enabled_state_sets_flag_and_expiry_and_reads_both_back(
    tmp_path: Path,
) -> None:
    state = _enabled_governance_state()
    result = _run_deploy_with_fakes(
        tmp_path, governance_state=state, committed_files=(_GOVERNANCE_EVIDENCE,)
    )

    assert result.returncode == 0, result.stdout + result.stderr
    api = _api_deploy_call(tmp_path)
    assert (
        "|CASEOPS_IP_RULE_GOVERNANCE_ENABLED=true|"
        f"CASEOPS_IP_RULE_GOVERNANCE_ROLLOUT_EXPIRES_AT={state['rollout_expires_at']}|"
    ) in api
    assert _api_removed_env(api) == set(_NATIVE_API_KEYS)
    assert (tmp_path / "live-governance-flag").read_text(encoding="utf-8") == "true"
    assert (tmp_path / "live-governance-expiry").read_text(encoding="utf-8") == (
        state["rollout_expires_at"]
    )
    assert f"enabled=true until {state['rollout_expires_at']}" in result.stdout
    assert "rule governance explicitly true" in result.stdout
    assert "DONE abcdef1" in result.stdout


@pytest.mark.parametrize(
    ("traffic_mode", "expected_error"),
    [
        ("flag-disabled", "CASEOPS_IP_RULE_GOVERNANCE_ENABLED is not explicitly true"),
        (
            "governance-expiry-stale",
            "CASEOPS_IP_RULE_GOVERNANCE_ROLLOUT_EXPIRES_AT does not match the checked-in "
            "rollout expiry",
        ),
    ],
)
def test_deploy_prod_enabled_readback_requires_the_exact_state(
    tmp_path: Path, traffic_mode: str, expected_error: str
) -> None:
    result = _run_deploy_with_fakes(
        tmp_path,
        traffic_mode=traffic_mode,
        governance_state=_enabled_governance_state(),
        committed_files=(_GOVERNANCE_EVIDENCE,),
    )

    assert result.returncode != 0, result.stdout + result.stderr
    assert "TRAFFIC/REVISION DRIFT" in result.stdout
    assert result.stderr.strip() == expected_error
    assert "DONE abcdef1" not in result.stdout


_WEB_DIRTY_CLOSURE_REGRESSIONS = (
    ("picomatch-security-artifact",
     "apps/mobile/vendor/picomatch-4.0.7-caseops.1/picomatch-4.0.7-caseops.1.tgz"),
    ("ip18-owned-view-cleanup", "tests/e2e/support/ip18-owned-view-cleanup.ts"),
    ("communications-journey", "tests/e2e/ram-2026-11-11-bugs.spec.ts"),
    ("retained-draft-journey", "tests/e2e/ram-2026-10-22-drafting.prod.spec.ts"),
    ("draft-formats-journey", "tests/e2e/drafting-formats20261115.spec.ts"),
    ("conversation-journey", "tests/e2e/ram-2026-12-02-assistant-conversations.spec.ts"),
    ("conversation-pdf-proof", "tests/e2e/support/billing-pdf-proof.ts"),
    ("conversation-external-loaders", "tests/e2e/support/external-journey-loaders.ts"),
    ("conversation-runtime", "tests/e2e/support/ram-2026-12-02.ts"),
    ("e2e-env", "tests/e2e/support/env.ts"),
    ("ram-bugs4", "tests/e2e/support/ram-bugs4.ts"),
    ("canonical-api-validators", "tests/e2e/support/canonical-api-validators.ts"),
    ("local-python-fixture", "tests/e2e/support/local-python-fixture.ts"),
    ("local-python-file-fixture", "tests/e2e/support/local-python-file-fixture.ts"),
    ("draft-pdf-fixture", "tests/e2e/support/draft_pdf_fixture_20261111.py"),
    ("ram-draft-fixture", "tests/e2e/support/ram_batch3_draft_fixture.py"),
    ("assistant-history-fixture", "tests/e2e/support/assistant_history_fixture.py"),
    ("renewal-fixture", "tests/e2e/support/seed_iplf037b.py"),
    ("retained-assistant", "tests/e2e/support/retained-assistant-evidence.ts"),
    ("draft-pdf-oracle", "tests/e2e/support/draft_pdf_oracle_20261111.ts"),
    ("draft-pdf-production-policy", "tests/e2e/support/draft_pdf_production_policy_20261111.ts"),
    ("draft-pdf-production-journey", "tests/e2e/support/draft_pdf_production_20261111.ts"),
    ("draft-pdf-render-proof", "tests/e2e/support/draft_pdf_render_proof_20261111.ts"),
    ("production-diagnostic-test", "tests/e2e/support/prod-diagnostic-test.ts"),
    ("team-initial-read", "tests/e2e/support/team-initial-read.ts"),
    ("contract-preview-observer", "tests/e2e/support/bugs5_contract_reported_20261111.ts"),
    ("contract-preview-probe", "tests/fixtures/contract-preview-probe.ts"),
)


def _literal_build_path(value: str) -> str:
    assert re.fullmatch(r"[A-Za-z0-9_.+-]+(?:/[A-Za-z0-9_.+-]+)*/?", value), (
        f"Build input must be a literal repository path: {value!r}"
    )
    assert not {".", ".."}.intersection(value.split("/")), "Build input escapes its root"
    return value.rstrip("/")


def _deploy_dirty_build_paths(script: str) -> set[str]:
    matches = re.findall(r"(?ms)^DIRTY_BUILD_CONTEXT=\$\((.*?)\)\n", script)
    assert len(matches) == 1 and len(matches[0]) <= 16_384, "Expected one bounded dirty guard"
    try:
        arguments = shlex.split(matches[0].replace("\\\n", ""), comments=True)
        api_sources = [shlex.split(value, comments=True) for value in re.findall(
            r"(?m)^API_SOURCE_DIR=(.*)$", script,
        )]
    except ValueError as exc:
        raise AssertionError("Dirty guard must contain literal git status arguments") from exc
    assert arguments[:5] == ["git", "status", "--porcelain", "--untracked-files=all", "--"]
    assert api_sources == [["apps/api"]], "API context must remain the reviewed literal root"
    assert 0 < len(arguments[5:]) <= 128, "Dirty guard path count must be bounded"
    paths = [_literal_build_path("apps/api" if value == "${API_SOURCE_DIR}" else value)
             for value in arguments[5:]]
    assert len(paths) == len(set(paths)), "Duplicate dirty-build path"
    return set(paths)


def _docker_copy_build_inputs(root: Path) -> set[str]:
    required = set()
    for file, context in (("apps/api/Dockerfile", "apps/api/"), ("apps/web/Dockerfile", "")):
        source = (root / file).read_text(encoding="utf-8")
        assert len(source) <= 65_536, "Docker COPY inventory must be bounded"
        for line in source.replace("\\\n", "").splitlines():
            words = shlex.split(line, comments=True)
            if not words or words[0] != "COPY":
                continue
            if any(word.startswith("--from=") for word in words[1:]):
                continue
            sources = [word for word in words[1:-1] if not word.startswith("--chown=")]
            assert sources, "COPY must name a local build input"
            required.update(_literal_build_path(context + value) for value in sources)
    assert required, "Docker COPY input inventory must not be empty"
    return required


def _assert_deploy_dirty_build_closure(script: str, required: set[str]) -> None:
    paths = _deploy_dirty_build_paths(script)
    missing = sorted(value for value in required if not any(
        value == path or value.startswith(path + "/") for path in paths
    ))
    assert not missing, f"Missing dirty-build inputs: {missing}"
    assert {path for path in paths if path == "tests" or path.startswith("tests/")} == {
        path for path in required if path.startswith("tests/")
    }, "Test dirty guard must name only its exact dependency closure"


def test_deploy_dirty_guard_covers_every_copy_and_external_unit_input() -> None:
    required = _docker_copy_build_inputs(REPO_ROOT) | _web_external_unit_dependencies(REPO_ROOT)
    _assert_deploy_dirty_build_closure(_read_repo_text("scripts/deploy-prod.sh"), required)


@pytest.mark.parametrize("case,path", _WEB_DIRTY_CLOSURE_REGRESSIONS)
def test_deploy_dirty_guard_rejects_each_omission_even_when_named_in_comments(
    case: str, path: str,
) -> None:
    script = _read_repo_text("scripts/deploy-prod.sh")
    required = _docker_copy_build_inputs(REPO_ROOT) | _web_external_unit_dependencies(REPO_ROOT)
    _assert_deploy_dirty_build_closure(script, required)
    changed = script.replace(f'  "{path}" \\\n', "")
    assert changed != script, f"Missing regression input: {case}"
    changed += f"\n# This comment must not authorize {path}\n"
    with pytest.raises(AssertionError, match=f"Missing dirty-build inputs: .*{re.escape(path)}"):
        _assert_deploy_dirty_build_closure(changed, required)


@pytest.mark.parametrize("argument", [
    '"$(printf tests/e2e)"', '`printf tests/e2e`', '"${OTHER_ROOT}"',
    '"tests/**"', '"../outside"', '"/absolute"', '; printf ignored',
])
def test_deploy_dirty_guard_rejects_nonliteral_shell_arguments(argument: str) -> None:
    script = _read_repo_text("scripts/deploy-prod.sh").replace(
        '  "tests/e2e/support/run-id.ts")', f'  "tests/e2e/support/run-id.ts" {argument})',
    )
    with pytest.raises(AssertionError):
        _deploy_dirty_build_paths(script)


def test_deploy_dirty_guard_rejects_a_future_uncovered_unit_input() -> None:
    required = _docker_copy_build_inputs(REPO_ROOT) | _web_external_unit_dependencies(REPO_ROOT)
    future = "tests/e2e/support/future-unit-input.ts"
    with pytest.raises(AssertionError, match=f"Missing dirty-build inputs: .*{re.escape(future)}"):
        _assert_deploy_dirty_build_closure(
            _read_repo_text("scripts/deploy-prod.sh"), required | {future},
        )


def test_deploy_dirty_guard_rejects_whole_test_tree_admission() -> None:
    script = _read_repo_text("scripts/deploy-prod.sh").replace(
        '  "tests/e2e/support/run-id.ts")', '  "tests/e2e/support/run-id.ts" tests)',
    )
    required = _docker_copy_build_inputs(REPO_ROOT) | _web_external_unit_dependencies(REPO_ROOT)
    with pytest.raises(AssertionError, match="only its exact dependency closure"):
        _assert_deploy_dirty_build_closure(script, required)


@pytest.mark.parametrize("missing_cli", ["git", "gcloud", "gh", "curl", "sleep", "python"])
def test_deploy_fixture_stops_before_launch_if_any_fake_cli_is_missing(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, missing_cli: str,
) -> None:
    write = _write_fake_executable

    def write_except_missing(path: Path, source: str) -> None:
        if path.name != missing_cli:
            write(path, source)

    monkeypatch.setattr(sys.modules[__name__], "_write_fake_executable", write_except_missing)
    result = _run_deploy_with_fakes(tmp_path)
    assert result.returncode == 99, result.stdout + result.stderr
    assert not (tmp_path / "gcloud.log").exists(), "Missing fake must stop before release actions"


@pytest.mark.parametrize(
    ("case", "mutation_path", "mutation", "reject"),
    [
        ("clean", None, None, False),
        ("security-helper", "scripts/release_security_gate.py", "modify", True),
        ("security-policy", ".github/workflows/security.yml", "modify", True),
        ("npm-helper", "scripts/mobile/npm-tooling.mjs", "modify", True),
        ("npm-registry", "scripts/mobile/npm-registry.mjs", "modify", True),
        ("npm-archive",
         "apps/mobile/vendor/npm-11.12.1-caseops-security/npm-11.12.1-caseops-security.tgz",
         "modify", True),
        ("picomatch-archive",
         "apps/mobile/vendor/picomatch-4.0.7-caseops.1/picomatch-4.0.7-caseops.1.tgz",
         "modify", True),
        ("unrelated-doc", "docs/unrelated-note.md", "modify", False),
        ("registry", "license-policy/reviewed-packages.json", "modify", True),
        ("upstream", "license-policy/upstream/fake-package/LICENSE.txt", "modify", True),
        ("review-doc", "docs/security/js-license-compliance-review-2026-10-12.md",
         "modify", True),
        ("statute-fixture", "tests/fixtures/statutes/structured-schedule-api.json",
         "modify", True),
        ("native-tls-probe", "tests/fixtures/node-default-tls-probe.cjs", "modify", True),
        ("native-tls-certificates", "tests/fixtures/node-local-tls-certificates.cjs",
         "modify", True),
        ("diagnostics", "tests/e2e/support/prod-failure-diagnostics.ts", "modify", True),
        ("network-evidence", "tests/e2e/support/bounded-network-evidence.ts", "modify", True),
        ("api-evidence", "tests/e2e/support/prod-api-response-evidence.ts", "modify", True),
        ("cost-controls", "tests/e2e/support/cost-controls.ts", "modify", True),
        ("import-acknowledgements", "tests/e2e/support/ip-import-acknowledgements.ts",
         "modify", True),
        ("portfolio-export-completion", "tests/e2e/support/ip-portfolio-export-completion.ts",
         "modify", True),
        ("public-release-identity", "tests/e2e/support/public-release-identity.ts",
         "modify", True),
        *((case, path, "modify", True) for case, path in _WEB_DIRTY_CLOSURE_REGRESSIONS),
        *((case + "-new", path, "new", True) for case, path in _WEB_DIRTY_CLOSURE_REGRESSIONS
          if case.startswith("conversation-")),
        ("new-upstream", "license-policy/upstream/new-package/LICENSE.txt", "new", True),
        ("team-initial-read-new", "tests/e2e/support/team-initial-read.ts", "new", True),
        ("native-tls-certificates-new", "tests/fixtures/node-local-tls-certificates.cjs",
         "new", True),
        ("deleted-review", "docs/security/js-license-compliance-review-2026-10-12.md",
         "delete", True),
    ],
    ids=lambda value: value if isinstance(value, str) else None,
)
def test_deploy_prod_native_git_filters_complete_uploaded_build_context(
    tmp_path: Path,
    case: str,
    mutation_path: str | None,
    mutation: str | None,
    reject: bool,
) -> None:
    native_git = shutil.which("git")
    assert native_git is not None, "Real local Git is required, not a canned dirty status"
    repository = tmp_path / "native-status"
    repository.mkdir()
    empty_hooks = tmp_path / "empty-hooks"
    empty_hooks.mkdir()
    env = {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}
    env.update({"GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": os.devnull,
                "GIT_TERMINAL_PROMPT": "0"})
    git_commands = []

    def git(*arguments: str) -> subprocess.CompletedProcess[str]:
        command = [native_git, "-c", f"core.hooksPath={empty_hooks}",
                   "-c", "core.autocrlf=false", "-c", "core.longpaths=true",
                   "-c", "commit.gpgsign=false", "-c", "user.name=Offline fixture",
                   "-c", "user.email=fixture@example.invalid", "-C", str(repository),
                   *arguments]
        result = subprocess.run(command, env=env, capture_output=True, text=True,
                                check=False, timeout=10)
        git_commands.append({"argv": command, "exit_code": result.returncode,
                             "stdout": result.stdout, "stderr": result.stderr})
        assert result.returncode == 0, result.stdout + result.stderr
        return result

    git("init", "--quiet")
    initial_paths = {
        "apps/api/main.py", "apps/web/package.json", "package.json", "package-lock.json",
        ".dockerignore", ".gcloudignore", "docs/unrelated-note.md",
        "scripts/release_security_gate.py", ".github/workflows/security.yml",
        *(row[1] for row in [
            ("registry", "license-policy/reviewed-packages.json"),
            ("upstream", "license-policy/upstream/fake-package/LICENSE.txt"),
            ("review", "docs/security/js-license-compliance-review-2026-10-12.md"),
            ("fixture", "tests/fixtures/statutes/structured-schedule-api.json"),
            ("native-tls-probe", "tests/fixtures/node-default-tls-probe.cjs"),
            ("native-tls-certificates", "tests/fixtures/node-local-tls-certificates.cjs"),
            ("diagnostics", "tests/e2e/support/prod-failure-diagnostics.ts"),
            ("network", "tests/e2e/support/bounded-network-evidence.ts"),
            ("api", "tests/e2e/support/prod-api-response-evidence.ts"),
            ("cost", "tests/e2e/support/cost-controls.ts"),
            ("import-acknowledgements", "tests/e2e/support/ip-import-acknowledgements.ts"),
            ("portfolio-export-completion", "tests/e2e/support/ip-portfolio-export-completion.ts"),
            ("public-release-identity", "tests/e2e/support/public-release-identity.ts"),
        ]),
    }
    initial_paths.update(_web_npm_tooling_inputs(REPO_ROOT))
    initial_paths.update(path for _, path in _WEB_DIRTY_CLOSURE_REGRESSIONS)
    if mutation == "new":
        assert mutation_path is not None
        initial_paths.discard(mutation_path)
    for relative in initial_paths:
        target = repository / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text("FAKE offline dirty-path fixture; not licensed material.\n")
    git("add", ".")
    git("commit", "--quiet", "-m", "Offline context fixture baseline")
    assert git("status", "--porcelain", "--untracked-files=all").stdout == ""
    if mutation_path is not None:
        target = repository / mutation_path
        if mutation == "delete":
            target.unlink()
        else:
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text("FAKE changed offline fixture bytes.\n")
    actual_status = git("status", "--porcelain", "--untracked-files=all").stdout
    assert (mutation_path in actual_status) if mutation_path else actual_status == ""

    result = _run_deploy_with_fakes(tmp_path, native_status_root=repository)
    status_arguments = (tmp_path / "native-status-args.txt").read_text().splitlines()
    assert status_arguments[:4] == ["status", "--porcelain", "--untracked-files=all", "--"]
    assert set(status_arguments[4:]) == _deploy_dirty_build_paths(
        _read_repo_text("scripts/deploy-prod.sh"),
    )
    filtered = git(*status_arguments).stdout
    calls = tmp_path / "gcloud.log"
    evidence = os.environ.get("CASEOPS_DEPLOY_NATIVE_EVIDENCE")
    if evidence:
        directory = Path(evidence) / case
        directory.mkdir(parents=True, exist_ok=False)
        (directory / "receipt.json").write_text(json.dumps({
            "case": case, "mutation_path": mutation_path, "mutation": mutation,
            "expected_rejection": reject, "native_git_commands": git_commands,
            "actual_full_status": actual_status, "actual_guard_arguments": status_arguments,
            "actual_filtered_status": filtered, "deploy_exit_code": result.returncode,
            "fake_cloud_calls_exist": calls.exists(),
            "scope": "Only isolated native Git init/add/commit/status; all release CLI calls fake",
        }, indent=2), encoding="utf-8")
        (directory / "deploy.stdout").write_text(result.stdout, encoding="utf-8")
        (directory / "deploy.stderr").write_text(result.stderr, encoding="utf-8")
    if reject:
        assert mutation_path in filtered
        assert result.returncode != 0, result.stdout + result.stderr
        assert "build context is dirty" in result.stdout
        assert not calls.exists(), "Dirty uploaded bytes must stop before any fake cloud call"
    else:
        assert filtered == ""
        assert result.returncode == 0, result.stdout + result.stderr
        assert "DONE abcdef1" in result.stdout
        assert calls.is_file()


@pytest.mark.parametrize("mode", ["failure", "job-failure", "queued"])
def test_security_failure_stops_before_any_cloud(tmp_path: Path, mode: str) -> None:
    result = _run_deploy_with_fakes(tmp_path, security_mode=mode)
    assert result.returncode != 0
    calls = (tmp_path / "gcloud.log").read_text(encoding="utf-8")
    assert "release_security_gate.py" in calls
    assert "document_worker_release.py preflight" not in calls
    assert "builds submit" not in calls
    assert "gh run cancel" not in calls


@pytest.mark.parametrize("mode", ["failure", "job-failure", "queued"])
def test_new_security_failure_after_build_stops_mutations(tmp_path: Path, mode: str) -> None:
    result = _run_deploy_with_fakes(tmp_path, security_post_build_mode=mode)
    assert result.returncode != 0
    calls = (tmp_path / "gcloud.log").read_text(encoding="utf-8")
    assert calls.count("builds submit") == 2
    assert "--phase post-build" in calls
    assert "document_worker_release.py prepare" not in calls
    assert "scheduler_inventory.py quiesce" not in calls
    assert "pre_migration_backup.py" not in calls
    assert "gcloud run deploy" not in calls
    assert "gh workflow run" not in calls


def test_exact_main_security_guards_preserve_main_refresh_order(tmp_path: Path) -> None:
    result = _run_deploy_with_fakes(tmp_path)
    assert result.returncode == 0, result.stdout + result.stderr
    calls = (tmp_path / "gcloud.log").read_text(encoding="utf-8")
    assert calls.count("scripts/release_security_gate.py") == 2
    assert calls.index("--phase pre-cloud") < calls.index("document_worker_release.py preflight")
    assert calls.index("builds submit") < calls.index("--phase post-build")
    assert calls.index("--phase post-build") < calls.index("document_worker_release.py prepare")
    source = _read_repo_text("scripts/deploy-prod.sh")
    assert source.index('assert_current_main "release preflight"') < source.index(
        '--phase pre-cloud'
    )
    assert source.index('assert_current_main "post-build pre-migration gate"') < source.index(
        '--phase post-build'
    )


RETIRED_OPENAI_MODELS = frozenset(
    {"gpt-5", "gpt-5-mini", "gpt-5-nano", "gpt-5-pro", "o3", "o3-pro"}
)


def test_production_deploy_and_scripts_never_pin_retired_openai_models() -> None:
    script_paths = (
        "scripts/deploy-prod.sh",
        "scripts/extract-authority-metadata-job.sh",
        "scripts/vm/run_sweep.sh",
    )
    assign_re = re.compile(
        r'''(?:CASEOPS_)?LLM(?:_[A-Z0-9_]+)?_MODEL(?:_[A-Z0-9_]+)?\s*=\s*["']?([A-Za-z0-9._-]+)["']?'''
        r'''|"(?:CASEOPS_)?LLM_MODEL(?:_[A-Z0-9_]+)?"\s*:\s*"([^"]+)"'''
    )
    for rel_path in script_paths:
        text = _read_repo_text(rel_path)
        for match in assign_re.finditer(text):
            model = (match.group(1) or match.group(2) or "").strip()
            assert model not in RETIRED_OPENAI_MODELS, (
                f"{rel_path} references retired OpenAI model {model!r}"
            )
    inventory = json.loads(_read_repo_text("infra/cloudrun/scheduler-inventory.json"))
    for job in inventory["jobs"]:
        env = job.get("bootstrap", {}).get("environment", {})
        for key, value in env.items():
            if "LLM_MODEL" in key:
                assert value not in RETIRED_OPENAI_MODELS, (
                    f"scheduler-inventory job {job.get('run_job_name')} "
                    f"sets {key}={value!r} (retired OpenAI model)"
                )


def test_deploy_prod_vertex_probe_activates_gemini_4_neon_only_when_admitted(
    tmp_path: Path,
) -> None:
    admitted_dir = tmp_path / "admitted"
    admitted_dir.mkdir()
    admitted = _run_deploy_with_fakes(
        admitted_dir,
        probe_vertex_drafting="true",
        vertex_probe_mode="ok",
    )
    assert admitted.returncode == 0, admitted.stdout + admitted.stderr
    assert "drafting LLM: gemini/gemini-4-neon (thinking=high) via Vertex AI" in admitted.stdout
    admitted_calls = (admitted_dir / "gcloud.log").read_text(encoding="utf-8")
    assert "services enable aiplatform.googleapis.com" in admitted_calls
    assert "run jobs execute caseops-probe-vertex-gemini" in admitted_calls
    admitted_api = _api_deploy_call(admitted_dir)
    assert (
        "|CASEOPS_LLM_GEMINI_PROJECT=perfect-period-305406"
        "|CASEOPS_LLM_GEMINI_LOCATION=global|"
    ) in admitted_api
    assert (
        "|CASEOPS_LLM_PROVIDER_DRAFTING=gemini"
        "|CASEOPS_LLM_MODEL_DRAFTING=gemini-4-neon"
        "|CASEOPS_LLM_REASONING_EFFORT_DRAFTING=high"
    ) in admitted_api

    denied_dir = tmp_path / "denied"
    denied_dir.mkdir()
    denied = _run_deploy_with_fakes(
        denied_dir,
        probe_vertex_drafting="true",
        vertex_probe_mode="fail",
    )
    assert denied.returncode == 0, denied.stdout + denied.stderr
    assert (
        "Vertex AI probe did not admit gemini-4-neon; staying safely on gemini/gemini-3.8-flash"
        in denied.stdout
    )
    denied_api = _api_deploy_call(denied_dir)
    assert "CASEOPS_LLM_PROVIDER_DRAFTING=gemini" not in denied_api
    assert "CASEOPS_LLM_GEMINI_PROJECT=perfect-period-305406" in denied_api


def test_deploy_prod_vertex_fallback_probe_verifies_vertex_gemini_readiness(
    tmp_path: Path,
) -> None:
    admitted_dir = tmp_path / "fallback-admitted"
    admitted_dir.mkdir()
    admitted = _run_deploy_with_fakes(
        admitted_dir,
        probe_vertex_fallback="true",
        vertex_probe_mode="ok",
    )
    assert admitted.returncode == 0, admitted.stdout + admitted.stderr
    assert "Vertex AI Gemini readiness probe passed: gemini/gemini-3.8-flash" in admitted.stdout
    admitted_calls = (admitted_dir / "gcloud.log").read_text(encoding="utf-8")
    assert "services enable aiplatform.googleapis.com" in admitted_calls
    assert "run jobs execute caseops-probe-vertex-gemini-fallback" in admitted_calls
    probe_job_line = next(
        line
        for line in admitted_calls.splitlines()
        if "run jobs" in line
        and "caseops-probe-vertex-gemini-fallback" in line
        and "--args" in line
    )
    args_match = re.search(r"--args\s+(\S+)", probe_job_line)
    assert args_match is not None, probe_job_line
    raw_args = args_match.group(1)
    assert raw_args.startswith("^|^") and not raw_args.endswith("|"), raw_args
    tokens = [tok for tok in raw_args[3:].split("|") if tok]
    assert tokens[:2] == ["-m", "caseops_api.scripts.probe_vertex_gemini"]
    from caseops_api.scripts.probe_vertex_gemini import _build_parser

    parsed_probe = _build_parser().parse_args(tokens[2:])
    assert parsed_probe.project == "perfect-period-305406"
    assert parsed_probe.location == "global"
    assert parsed_probe.model == "gemini-3.8-flash"
    admitted_api = _api_deploy_call(admitted_dir)
    assert (
        "|CASEOPS_LLM_GEMINI_PROJECT=perfect-period-305406"
        "|CASEOPS_LLM_GEMINI_LOCATION=global"
        "|CASEOPS_LLM_FALLBACK_ENABLED=false|"
    ) in admitted_api

    denied_dir = tmp_path / "fallback-denied"
    denied_dir.mkdir()
    denied = _run_deploy_with_fakes(
        denied_dir,
        probe_vertex_fallback="true",
        vertex_probe_mode="fail",
    )
    assert denied.returncode == 0, denied.stdout + denied.stderr
    assert (
        "Vertex AI Gemini readiness probe did not admit gemini-3.8-flash"
        in denied.stdout
    )
    denied_api = _api_deploy_call(denied_dir)
    assert "CASEOPS_LLM_FALLBACK_ENABLED=false" in denied_api


def test_deploy_prod_mounts_gemini_api_key_across_api_and_jobs_when_enabled(
    tmp_path: Path,
) -> None:
    ok_dir = tmp_path / "gemini-key-ok"
    ok_dir.mkdir()
    result = _run_deploy_with_fakes(ok_dir, gemini_secret_state="ENABLED")
    assert result.returncode == 0, result.stdout + result.stderr
    assert (
        "primary LLM: gemini/gemini-3.8-flash + drafting gemini/gemini-4-neon "
        "(thinking=high) via caseops-gemini-api-key"
    ) in result.stdout
    calls = (ok_dir / "gcloud.log").read_text(encoding="utf-8").splitlines()
    reconcile_calls = [c for c in calls if "scripts/scheduler_inventory.py reconcile " in c]
    assert len(reconcile_calls) == 1
    assert "--enable-gemini-api-key" in reconcile_calls[0]
    resume_calls = [c for c in calls if "scripts/scheduler_inventory.py resume " in c]
    assert len(resume_calls) == 4
    assert all("--enable-gemini-api-key" in call for call in resume_calls)
    api_call = _api_deploy_call(ok_dir)
    assert "--remove-secrets CASEOPS_LLM_API_KEY,CASEOPS_OPENAI_API_KEY " in api_call
    assert "CASEOPS_LLM_GEMINI_API_KEY=caseops-gemini-api-key:latest" in api_call
    assert "caseops-openai-api-key" not in api_call
    assert (
        "|CASEOPS_LLM_PROVIDER_DRAFTING=gemini"
        "|CASEOPS_LLM_MODEL_DRAFTING=gemini-4-neon"
        "|CASEOPS_LLM_REASONING_EFFORT_DRAFTING=high"
    ) in api_call

    drift_dir = tmp_path / "gemini-key-drift"
    drift_dir.mkdir()
    drift = _run_deploy_with_fakes(
        drift_dir,
        gemini_secret_state="ENABLED",
        traffic_mode="llm-secret-drift",
    )
    assert drift.returncode != 0
    assert "TRAFFIC/REVISION DRIFT" in drift.stdout + drift.stderr


def test_deploy_prod_missing_hc_ingest_job_pins_voyage_4_large_and_launches_async(
    tmp_path: Path,
) -> None:
    ok_dir = tmp_path / "ok"
    ok_dir.mkdir()
    result = _run_deploy_with_fakes(
        ok_dir,
        run_missing_hc_ingest="true",
        sql_disk_gb="250",
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert "caseops-hc-missing-ingest started asynchronously" in result.stdout
    calls = (ok_dir / "gcloud.log").read_text(encoding="utf-8")
    assert "run jobs update caseops-hc-missing-ingest" in calls
    assert "CASEOPS_EMBEDDING_MODEL=voyage-4-large" in calls
    assert "CASEOPS_EMBEDDING_DIMENSIONS=1024" in calls
    assert "--db-disk-capacity-gb|250" in calls
    assert "run jobs execute caseops-hc-missing-ingest" in calls
    assert "--async" in calls

    # Disabled Voyage key refuses job launch cleanly.
    no_key_dir = tmp_path / "no-key"
    no_key_dir.mkdir()
    missing_key = _run_deploy_with_fakes(
        no_key_dir,
        run_missing_hc_ingest="true",
        voyage_secret_state="DISABLED",
    )
    assert missing_key.returncode == 2
    assert "caseops-voyage-api-key" in missing_key.stdout


def test_deploy_prod_crawler_and_s3_regular_sync_triggers_verify_digest_and_launch_async(
    tmp_path: Path,
) -> None:
    ok_dir = tmp_path / "ok"
    ok_dir.mkdir()
    result = _run_deploy_with_fakes(
        ok_dir,
        run_judgment_crawler_backfill="true",
        run_corpus_s3_sync_now="true",
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert "caseops-judgment-crawler-sync started asynchronously" in result.stdout
    assert "caseops-corpus-s3-regular-sync started asynchronously" in result.stdout
    calls = (ok_dir / "gcloud.log").read_text(encoding="utf-8")
    assert "run jobs describe caseops-judgment-crawler-sync" in calls
    assert "run jobs execute caseops-judgment-crawler-sync" in calls
    assert "run jobs describe caseops-corpus-s3-regular-sync" in calls
    assert "run jobs execute caseops-corpus-s3-regular-sync" in calls


@pytest.mark.parametrize(
    ("env_kwargs", "expected_error"),
    [
        ({"probe_vertex_drafting": "yes"}, "CASEOPS_PROBE_VERTEX_DRAFTING must be true or false"),
        ({"probe_vertex_fallback": "yes"}, "CASEOPS_PROBE_VERTEX_FALLBACK must be true or false"),
        ({"run_missing_hc_ingest": "1"}, "CASEOPS_RUN_MISSING_HC_INGEST must be true or false"),
        (
            {"run_judgment_crawler_backfill": "yes"},
            "CASEOPS_RUN_JUDGMENT_CRAWLER_BACKFILL must be true or false",
        ),
        (
            {"run_corpus_s3_sync_now": "1"},
            "CASEOPS_RUN_CORPUS_S3_SYNC_NOW must be true or false",
        ),
        (
            {"run_qa_bot_cleanup": "yes"},
            "CASEOPS_RUN_QA_BOT_CLEANUP must be true or false",
        ),
        (
            {"run_test_legal_synthetic_cleanup": "yes"},
            "CASEOPS_RUN_TEST_LEGAL_SYNTHETIC_CLEANUP must be true or false",
        ),
    ],
)
def test_deploy_prod_rejects_invalid_opt_in_boolean_flags_before_cloud_calls(
    tmp_path: Path,
    env_kwargs: dict[str, str],
    expected_error: str,
) -> None:
    result = _run_deploy_with_fakes(tmp_path, **env_kwargs)
    assert result.returncode == 2
    assert expected_error in result.stdout
    assert not (tmp_path / "gcloud.log").exists()


def test_deploy_prod_qa_bot_cleanup_job_runs_synchronously_before_qa_bootstrap(
    tmp_path: Path,
) -> None:
    ok_dir = tmp_path / "ok"
    ok_dir.mkdir()
    result = _run_deploy_with_fakes(
        ok_dir,
        run_qa_bot_cleanup="true",
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert "caseops-qa-bot-cleanup completed synchronously" in result.stdout
    calls = (ok_dir / "gcloud.log").read_text(encoding="utf-8").splitlines()
    update_idx = next(
        i for i, line in enumerate(calls) if "run jobs update caseops-qa-bot-cleanup" in line
    )
    exec_idx = next(
        i for i, line in enumerate(calls) if "run jobs execute caseops-qa-bot-cleanup" in line
    )
    bootstrap_exec_idx = next(
        i for i, line in enumerate(calls) if "run jobs execute caseops-ip-qa-bootstrap" in line
    )
    assert "--command caseops-cleanup-qa-bot-data" in calls[update_idx]
    assert "--confirm-qa-hard-delete" in calls[update_idx]
    assert "CASEOPS_LLM_PROVIDER=mock" in calls[update_idx]
    assert "CASEOPS_DB_STATEMENT_TIMEOUT_MS=300000" in calls[update_idx]
    assert "--wait" in calls[exec_idx]
    log_idx = next(
        i
        for i, line in enumerate(calls)
        if "logging read" in line and "caseops-qa-bot-cleanup" in line
    )
    assert update_idx < exec_idx < log_idx < bootstrap_exec_idx


def test_deploy_prod_test_legal_synthetic_cleanup_runs_synchronously_before_qa_bootstrap(
    tmp_path: Path,
) -> None:
    ok_dir = tmp_path / "ok-test-legal"
    ok_dir.mkdir()
    result = _run_deploy_with_fakes(
        ok_dir,
        run_test_legal_synthetic_cleanup="true",
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert "caseops-test-legal-synthetic-cleanup completed synchronously" in result.stdout
    calls = (ok_dir / "gcloud.log").read_text(encoding="utf-8").splitlines()
    update_idx = next(
        i
        for i, line in enumerate(calls)
        if "run jobs update caseops-test-legal-synthetic-cleanup" in line
    )
    exec_idx = next(
        i
        for i, line in enumerate(calls)
        if "run jobs execute caseops-test-legal-synthetic-cleanup" in line
    )
    bootstrap_exec_idx = next(
        i for i, line in enumerate(calls) if "run jobs execute caseops-ip-qa-bootstrap" in line
    )
    assert "--command caseops-cleanup-test-legal-synthetic" in calls[update_idx]
    assert "--confirm-test-legal-synthetic-purge" in calls[update_idx]
    assert "CASEOPS_LLM_PROVIDER=mock" in calls[update_idx]
    assert "--wait" in calls[exec_idx]
    log_idx = next(
        i
        for i, line in enumerate(calls)
        if "logging read" in line and "caseops-test-legal-synthetic-cleanup" in line
    )
    assert update_idx < exec_idx < log_idx < bootstrap_exec_idx



