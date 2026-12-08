from pathlib import Path

import pytest
import yaml

REPO_ROOT = Path(__file__).resolve().parents[3]


def test_production_deploy_refreshes_recurring_jobs_with_immutable_image() -> None:
    script = (REPO_ROOT / "scripts" / "deploy-prod.sh").read_text(encoding="utf-8")

    assert "API_IMMUTABLE_IMAGE=" in script
    assert "gcloud artifacts docker images describe" in script
    assert "python scripts/scheduler_inventory.py reconcile" in script
    assert '--image "${API_IMMUTABLE_IMAGE}"' in script


def test_production_deploy_only_refreshes_jobs_provisioned_in_production() -> None:
    script = (REPO_ROOT / "scripts" / "deploy-prod.sh").read_text(encoding="utf-8")

    # The document worker is optional and intentionally absent from the
    # production scheduler inventory.
    assert "caseops-document-worker" not in script


def test_api_image_preloads_production_embedding_tokenizer() -> None:
    dockerfile = (REPO_ROOT / "apps" / "api" / "Dockerfile").read_text(encoding="utf-8")

    assert "Tokenizer.from_pretrained('voyageai/voyage-4-large')" in dockerfile


def test_api_image_bakes_hash_checked_bytecode_for_both_runtime_import_paths() -> None:
    dockerfile = (REPO_ROOT / "apps" / "api" / "Dockerfile").read_text(encoding="utf-8")
    dependency_compile = dockerfile.index(
        "python -m compileall -q --invalidation-mode checked-hash "
        "/usr/local/lib/python3.13/site-packages"
    )
    source_copy = dockerfile.index("COPY src ./src")
    editable_install = dockerfile.index("uv pip install --system --no-deps --editable .")
    source_compile = dockerfile.index(
        "python -m compileall -q --invalidation-mode checked-hash /app/src"
    )
    assert dependency_compile < source_copy < editable_install < source_compile
    assert "/usr/local/lib/python3.13/site-packages/caseops_api" not in dockerfile
    assert dockerfile.count("--invalidation-mode checked-hash") == 2
    assert "PYTHONDONTWRITEBYTECODE=1" in dockerfile


def test_api_image_forces_runtime_model_resolution_offline_after_preloads() -> None:
    dockerfile = (REPO_ROOT / "apps" / "api" / "Dockerfile").read_text(encoding="utf-8")

    tokenizer_preload = dockerfile.index("Tokenizer.from_pretrained('voyageai/voyage-4-large')")
    reranker_preload = dockerfile.index(
        "TextCrossEncoder(model_name='jinaai/jina-reranker-v1-tiny-en')"
    )
    offline_runtime = dockerfile.index("HF_HUB_OFFLINE=1")

    assert offline_runtime > tokenizer_preload
    assert offline_runtime > reranker_preload
    assert "TRANSFORMERS_OFFLINE=1" in dockerfile[offline_runtime:]


def test_api_image_uses_baked_tesseract_without_runtime_model_downloads() -> None:
    dockerfile = (REPO_ROOT / "apps" / "api" / "Dockerfile").read_text(encoding="utf-8")

    tesseract_install = dockerfile.index("tesseract-ocr")
    provider_default = dockerfile.index("CASEOPS_OCR_PROVIDER=tesseract")

    assert provider_default > tesseract_install


def test_api_ci_shards_disable_network_backed_ocr() -> None:
    workflow = (REPO_ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")
    shard_job = workflow.split("  api-test-shards:", maxsplit=1)[1].split("\n  api:", maxsplit=1)[0]

    assert "CASEOPS_OCR_PROVIDER: none" in shard_job


@pytest.mark.parametrize(
    ("workflow_name", "job_name"),
    [
        ("ci.yml", "e2e-projects"),
        ("prod-verify.yml", "prod-playwright-shards"),
        ("release-verify.yml", "release-playwright"),
        ("mobile-source.yml", "source"),
        ("mobile-source.yml", "browser-handoff"),
    ],
)
def test_playwright_ci_verifies_chromium_without_apt_network_dependency(
    workflow_name: str, job_name: str
) -> None:
    workflow = (REPO_ROOT / ".github" / "workflows" / workflow_name).read_text(encoding="utf-8")
    job = yaml.safe_load(workflow)["jobs"][job_name]
    steps = job["steps"]
    commands = "\n".join(str(step.get("run", "")) for step in steps)
    install_command = (
        "node scripts/mobile/npm-tooling.mjs --npx --no-install playwright install chromium"
        if workflow_name == "mobile-source.yml"
        else "npx playwright install chromium"
    )
    install = next(step for step in steps if step.get("run") == install_command)
    smoke = next(step for step in steps if step.get("name") == "Verify Playwright Chromium runtime")

    assert install["timeout-minutes"] <= 5
    assert smoke["timeout-minutes"] <= 2
    assert steps.index(install) < steps.index(smoke)
    assert "chromium.launch({ headless: true })" in smoke["run"]
    assert "await page.title()" in smoke["run"]
    assert "await browser.close()" in smoke["run"]
    assert "process.exit(1)" in smoke["run"]
    assert "install-deps" not in commands
    assert "--with-deps" not in commands
    assert "apt-get" not in commands
    assert "/etc/apt/" not in commands
    assert job["runs-on"] == "ubuntu-24.04"
    for step in (install, smoke):
        assert step.get("if") is None
        assert not step.get("continue-on-error", False)
    if workflow_name == "mobile-source.yml":
        canonical = yaml.safe_load(
            (REPO_ROOT / ".github/workflows/ci.yml").read_text(encoding="utf-8")
        )["jobs"]["e2e-projects"]["steps"]
        canonical_smoke = next(
            step for step in canonical if step.get("name") == "Verify Playwright Chromium runtime"
        )
        assert smoke["run"] == canonical_smoke["run"]
        assert install["env"] == smoke["env"] == canonical_smoke["env"]
        assert not install.get("working-directory")
        assert not smoke.get("working-directory")
        suite_command = (
            "node ../../scripts/mobile/npm-tooling.mjs test"
            if job_name == "source"
            else "node scripts/mobile/npm-tooling.mjs run test:e2e:mobile-handoff"
        )
        suite = next(step for step in steps if step.get("run") == suite_command)
        assert steps.index(smoke) < steps.index(suite)
        assert suite.get("if") is None
        assert not suite.get("continue-on-error", False)


def test_production_deploy_converges_clamav_startup_probe() -> None:
    script = (REPO_ROOT / "scripts" / "deploy-prod.sh").read_text(encoding="utf-8")

    # Multi-container Cloud Run deploys must name exactly one ingress port.
    # Once the command switches to the ClamAV container, gcloud can no longer
    # infer that the API container owns HTTP ingress from the existing service.
    assert '--container api \\\n  --port 8080 \\\n  --image "${API_IMAGE}"' in script
    assert "CLAMAV_IMAGE=$(gcloud run services describe caseops-api" in script
    assert '--container clamav \\\n  --image "${CLAMAV_IMAGE}"' in script
    assert "--container clamav" in script
    assert "initialDelaySeconds=0" in script
    assert "periodSeconds=2" in script
    assert "failureThreshold=120" in script
    assert "CLAMAV_PROBE_DELAY=${CLAMAV_PROBE_DELAY:-0}" in script
