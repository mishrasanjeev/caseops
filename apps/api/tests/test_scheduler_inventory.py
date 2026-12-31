from __future__ import annotations

import base64
import importlib.util
import io
import json
import os
import threading
from pathlib import Path
from urllib import error as urllib_error
from urllib import parse as urllib_parse

import pytest

REPO_ROOT = Path(__file__).resolve().parents[3]
SCRIPT_PATH = REPO_ROOT / "scripts" / "scheduler_inventory.py"
SPEC = importlib.util.spec_from_file_location("scheduler_inventory", SCRIPT_PATH)
assert SPEC is not None and SPEC.loader is not None
scheduler_inventory = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(scheduler_inventory)
INVENTORY_PATH = REPO_ROOT / "infra" / "cloudrun" / "scheduler-inventory.json"


@pytest.fixture(autouse=True)
def _reset_scheduler_token_cache() -> None:
    scheduler_inventory.clear_access_token_cache()
    yield
    scheduler_inventory.clear_access_token_cache()


def _v2_run_job_payload(
    job: dict,
    *,
    image: str,
    timeout_override: str | None = None,
    command_override: list[str] | None = None,
    omit_zero_retries: bool = False,
    cpu_override: str | None = None,
) -> dict:
    bootstrap = job["bootstrap"]
    env_rows: list[dict] = [
        {"name": key, "value": value} for key, value in bootstrap["environment"].items()
    ]
    for key, ref in bootstrap["secrets"].items():
        secret_name, version = ref.split(":", 1)
        env_rows.append(
            {
                "name": key,
                "valueSource": {"secretKeyRef": {"secret": secret_name, "version": version}},
            }
        )
    task_template: dict = {
        "containers": [
            {
                "image": image,
                "command": (
                    bootstrap["command"] if command_override is None else command_override
                ),
                "args": list(bootstrap["args"]),
                "env": env_rows,
                "resources": {
                    "limits": {
                        "cpu": bootstrap["cpu"] if cpu_override is None else cpu_override,
                        "memory": bootstrap["memory"],
                    }
                },
                "volumeMounts": [{"name": "cloudsql", "mountPath": "/cloudsql"}],
            }
        ],
        "volumes": [
            {
                "name": "cloudsql",
                "cloudSqlInstance": {
                    "instances": [bootstrap["cloud_sql_instances"]],
                },
            }
        ],
        "serviceAccount": bootstrap["service_account"],
        "timeout": (
            f"{job['task_timeout_seconds']}s"
            if timeout_override is None
            else timeout_override
        ),
    }
    if not (omit_zero_retries and bootstrap["max_retries"] == 0):
        task_template["maxRetries"] = bootstrap["max_retries"]
    return {"template": {"template": task_template}}


def test_checked_in_inventory_is_complete_and_valid() -> None:
    inventory = scheduler_inventory.load_inventory(INVENTORY_PATH)

    assert scheduler_inventory.validate_inventory(inventory) == []
    assert len(inventory["jobs"]) == 20
    document_job = next(
        job for job in inventory["jobs"] if job["run_job_name"] == "caseops-document-processing"
    )
    assert document_job["schedule"] == "*/5 * * * *"
    assert document_job["task_timeout_seconds"] == 600
    assert document_job["bootstrap"]["command"] == ["caseops-document-worker"]
    assert document_job["bootstrap"]["args"] == [
        "--documents-only",
        "--once",
        "--batch-size=5",
        "--skip-migrations",
    ]
    assert document_job["bootstrap"]["max_retries"] == 0
    assert document_job["additional_invoker_service_accounts"] == [
        "caseops-runtime@perfect-period-305406.iam.gserviceaccount.com"
    ]
    assert {job["run_job_name"] for job in inventory["jobs"]} == {
        "caseops-legal-update-sync",
        "caseops-case-tracking-poll",
        "caseops-activity-report",
        "caseops-reminders-job",
        "caseops-private-projection-maintenance",
        "caseops-extract-authority-metadata",
        "caseops-db-index-health",
        "caseops-ip-journal-watch",
        "caseops-judge-mapping-refresh",
        "caseops-document-processing",
        "caseops-court-sync",
        "caseops-ai-jobs",
        "caseops-portfolio-export-recovery",
        "caseops-instant-causelist-sync",
        "caseops-instant-causelist-sync-courthours",
        "caseops-causelist-digest",
        "caseops-display-board-poll",
        "caseops-judgment-crawler-sync",
        "caseops-corpus-s3-regular-sync",
        "caseops-billing-reconcile",
    }
    authority_job = next(
        job
        for job in inventory["jobs"]
        if job["run_job_name"] == "caseops-extract-authority-metadata"
    )
    assert authority_job["desired_state"] == "PAUSED"
    assert authority_job["task_timeout_seconds"] == 43_200
    watch_job = next(
        job for job in inventory["jobs"] if job["run_job_name"] == "caseops-ip-journal-watch"
    )
    assert watch_job["bootstrap"]["command"] == ["caseops-ip-journal-watch"]
    assert watch_job["bootstrap"]["args"] == []
    index_job = next(
        job for job in inventory["jobs"] if job["run_job_name"] == "caseops-db-index-health"
    )
    assert index_job["task_timeout_seconds"] == 600
    assert index_job["bootstrap"]["command"] == ["caseops-db-index-health"]
    assert index_job["bootstrap"]["args"] == []
    assert index_job["bootstrap"]["max_retries"] == 0
    reminders_job = next(
        job for job in inventory["jobs"] if job["run_job_name"] == "caseops-reminders-job"
    )
    assert reminders_job["bootstrap"]["max_retries"] == 0
    assert (
        reminders_job["bootstrap"]["environment"]["CASEOPS_NOTIFICATION_EXTERNAL_DELIVERY_ENABLED"]
        == "true"
    )
    private_job = next(
        job
        for job in inventory["jobs"]
        if job["run_job_name"] == "caseops-private-projection-maintenance"
    )
    assert private_job["schedule"] == "*/5 * * * *"
    assert private_job["task_timeout_seconds"] == 900
    assert private_job["bootstrap"]["command"] == ["caseops-private-projection-maintenance"]
    assert private_job["bootstrap"]["memory"] == "4Gi"
    assert private_job["bootstrap"]["max_retries"] == 0
    assert private_job["retry"] == {
        "max_retry_attempts": 5,
        "max_retry_duration_seconds": 900,
        "min_backoff_seconds": 10,
        "max_backoff_seconds": 300,
        "max_doublings": 5,
    }
    mapping_job = next(
        job for job in inventory["jobs"] if job["run_job_name"] == "caseops-judge-mapping-refresh"
    )
    assert mapping_job["schedule"] == "15 1 * * *"
    assert mapping_job["time_zone"] == "Asia/Kolkata"
    assert mapping_job["desired_state"] == "PAUSED"
    assert mapping_job["task_timeout_seconds"] == 3_600
    assert mapping_job["image_policy"] == "release_digest"
    assert mapping_job["canary_policy"] == "manual_safe"
    assert mapping_job["bootstrap"]["command"] == ["caseops-refresh-bench-analysis-layers"]
    assert mapping_job["bootstrap"]["args"] == []
    assert all(job.get("bootstrap") for job in inventory["jobs"])
    assert all(
        job["bootstrap"]["command"][0].casefold() not in {"uv", "uvx"} for job in inventory["jobs"]
    )
    assert all(
        job["desired_state"] == "ENABLED"
        for job in inventory["jobs"]
        if job not in (authority_job, mapping_job)
    )
    assert inventory["legacy_schedulers_to_pause"] == [
        "caseops-case-tracking-poll-midnight",
        "caseops-case-tracking-poll-1630-ist",
    ]
    tracking_job = next(
        job for job in inventory["jobs"] if job["run_job_name"] == "caseops-case-tracking-poll"
    )
    assert (
        tracking_job["bootstrap"]["environment"]["CASEOPS_PAID_PROVIDER_BLOCKED_COMPANY_SLUGS"]
        == "caseops-qa;caseops-ip-qa;test-legal"
    )
    assert tracking_job["scheduler_name"] == "caseops-case-tracking-poll-1800-ist"
    assert tracking_job["schedule"] == "*/5 18-19 * * *"
    assert tracking_job["time_zone"] == "Asia/Kolkata"
    environment = tracking_job["bootstrap"]["environment"]
    assert environment["CASEOPS_CASE_TRACKING_DAILY_WINDOW_START"] == "18:00"
    assert environment["CASEOPS_CASE_TRACKING_DAILY_WINDOW_END"] == "20:00"
    causelist_job = next(
        job for job in inventory["jobs"] if job["run_job_name"] == "caseops-instant-causelist-sync"
    )
    assert causelist_job["scheduler_name"] == "caseops-instant-causelist-sync-peak-ist"
    assert causelist_job["schedule"] == "*/5 7-10,17-23 * * *"
    assert causelist_job["time_zone"] == "Asia/Kolkata"
    assert causelist_job["bootstrap"]["command"] == ["caseops-sync-instant-causelists"]
    assert causelist_job["bootstrap"]["args"] == ["--mode=auto", "--include-supplementary"]
    assert causelist_job["bootstrap"]["max_retries"] == 0
    assert (
        causelist_job["bootstrap"]["environment"]["CASEOPS_PAID_PROVIDER_BLOCKED_COMPANY_SLUGS"]
        == "caseops-qa;caseops-ip-qa;test-legal"
    )
    courthours_job = next(
        job
        for job in inventory["jobs"]
        if job["run_job_name"] == "caseops-instant-causelist-sync-courthours"
    )
    assert courthours_job["scheduler_name"] == "caseops-instant-causelist-sync-courthours-ist"
    assert courthours_job["schedule"] == "*/10 11-16 * * 1-6"
    assert courthours_job["time_zone"] == "Asia/Kolkata"
    assert courthours_job["bootstrap"]["command"] == ["caseops-sync-instant-causelists"]
    assert courthours_job["bootstrap"]["args"] == ["--mode=auto", "--include-supplementary"]
    digest_job = next(
        job for job in inventory["jobs"] if job["run_job_name"] == "caseops-causelist-digest"
    )
    assert digest_job["scheduler_name"] == "caseops-causelist-digest-ist"
    assert digest_job["schedule"] == "30 7,20 * * *"
    assert digest_job["time_zone"] == "Asia/Kolkata"
    assert digest_job["bootstrap"]["command"] == ["caseops-send-causelist-digest"]
    display_board_job = next(
        job for job in inventory["jobs"] if job["run_job_name"] == "caseops-display-board-poll"
    )
    assert display_board_job["scheduler_name"] == "caseops-display-board-poll-ist"
    assert display_board_job["schedule"] == "*/5 10-16 * * 1-6"
    assert display_board_job["time_zone"] == "Asia/Kolkata"
    assert display_board_job["bootstrap"]["command"] == ["caseops-poll-display-boards"]
    crawler_job = next(
        job for job in inventory["jobs"] if job["run_job_name"] == "caseops-judgment-crawler-sync"
    )
    assert crawler_job["scheduler_name"] == "caseops-judgment-crawler-sync-daily"
    assert crawler_job["schedule"] == "0 2 * * *"
    assert crawler_job["time_zone"] == "Asia/Kolkata"
    assert crawler_job["desired_state"] == "ENABLED"
    assert crawler_job["bootstrap"]["command"] == ["caseops-sync-judgment-crawlers"]
    assert crawler_job["bootstrap"]["environment"]["CASEOPS_EMBEDDING_MODEL"] == "voyage-4-large"
    assert crawler_job["bootstrap"]["environment"]["CASEOPS_VOYAGE_DAILY_CAP_USD"] == "10"
    assert crawler_job["bootstrap"]["max_retries"] == 0
    s3_sync_job = next(
        job for job in inventory["jobs"] if job["run_job_name"] == "caseops-corpus-s3-regular-sync"
    )
    assert s3_sync_job["scheduler_name"] == "caseops-corpus-s3-regular-sync-daily"
    assert s3_sync_job["schedule"] == "30 3 * * *"
    assert s3_sync_job["time_zone"] == "Asia/Kolkata"
    assert s3_sync_job["desired_state"] == "ENABLED"
    assert s3_sync_job["bootstrap"]["command"] == ["caseops-sync-corpus-s3"]
    assert s3_sync_job["bootstrap"]["environment"]["CASEOPS_EMBEDDING_MODEL"] == "voyage-4-large"
    assert s3_sync_job["bootstrap"]["environment"]["CASEOPS_VOYAGE_DAILY_CAP_USD"] == "15"
    assert s3_sync_job["bootstrap"]["max_retries"] == 0


def test_release_hold_pauses_only_the_named_effective_scheduler() -> None:
    inventory = scheduler_inventory.load_inventory(INVENTORY_PATH)
    scheduler_name = "caseops-private-projection-maintenance-cadence"

    effective = scheduler_inventory.hold_schedulers_paused(
        inventory,
        [scheduler_name],
    )

    canonical_job = next(
        job for job in inventory["jobs"] if job["scheduler_name"] == scheduler_name
    )
    effective_job = next(
        job for job in effective["jobs"] if job["scheduler_name"] == scheduler_name
    )
    assert canonical_job["desired_state"] == "ENABLED"
    assert effective_job["desired_state"] == "PAUSED"
    assert sum(job["desired_state"] == "PAUSED" for job in effective["jobs"]) == 3


def test_activity_report_reuses_its_scheduler_at_0730_with_four_private_recipients() -> None:
    inventory = scheduler_inventory.load_inventory(INVENTORY_PATH)
    reports = [job for job in inventory["jobs"] if job["run_job_name"] == "caseops-activity-report"]
    assert len(reports) == 1
    report = reports[0]
    assert report["scheduler_name"] == "caseops-activity-report-0800-ist"
    assert report["schedule"] == "30 7 * * *"
    assert report["time_zone"] == "Asia/Kolkata"
    assert report["bootstrap"]["max_retries"] == 0
    assert report["bootstrap"]["environment"]["CASEOPS_ACTIVITY_REPORT_RECIPIENT_EMAIL"] == (
        "mishra.sanjeev@gmail.com;sanjeev@orchestrum.in;"
        "ram.gupta@edumatica.io;uday.chauhan@edumatica.io"
    )
    arguments = scheduler_inventory._bootstrap_arguments(
        report, action="update", project="offline-project", region="asia-south1",
        image="asia-south1-docker.pkg.dev/project/repo/api@sha256:" + "a" * 64,
    )
    environment = arguments[arguments.index("--set-env-vars") + 1]
    assert (
        "CASEOPS_ACTIVITY_REPORT_RECIPIENT_EMAIL="
        + report["bootstrap"]["environment"]["CASEOPS_ACTIVITY_REPORT_RECIPIENT_EMAIL"]
    ) in environment.split(",")
    assert len(inventory["jobs"]) == 20


def test_release_hold_rejects_an_unknown_scheduler() -> None:
    inventory = scheduler_inventory.load_inventory(INVENTORY_PATH)

    with pytest.raises(scheduler_inventory.InventoryError, match="unknown scheduler"):
        scheduler_inventory.hold_schedulers_paused(
            inventory,
            ["invented-private-projection-scheduler"],
        )


@pytest.mark.parametrize("job_name, admission_key, protocol_key", [
    ("caseops-document-processing", "CASEOPS_DOCUMENT_WORKER_ADMISSION_ENABLED",
     "CASEOPS_DOCUMENT_WORKER_ADMISSION_PROTOCOL_VERSION"),
    ("caseops-court-sync", "CASEOPS_COURT_SYNC_WORKER_ADMISSION_ENABLED",
     "CASEOPS_COURT_SYNC_WORKER_ADMISSION_PROTOCOL_VERSION"),
    ("caseops-ai-jobs", "CASEOPS_AI_JOB_WORKER_ADMISSION_ENABLED",
     "CASEOPS_AI_JOB_WORKER_ADMISSION_PROTOCOL_VERSION"),
])
def test_execution_release_hold_disables_only_its_worker_admission(
    job_name, admission_key, protocol_key,
) -> None:
    canonical = scheduler_inventory.load_inventory(INVENTORY_PATH)
    held = scheduler_inventory.hold_schedulers_paused(
        canonical,
        [job_name + "-cadence"],
    )
    original = next(
        job for job in canonical["jobs"] if job["run_job_name"] == job_name
    )
    effective = next(
        job for job in held["jobs"] if job["run_job_name"] == job_name
    )
    assert (
        original["bootstrap"]["environment"][admission_key] == "true"
    )
    assert (
        effective["bootstrap"]["environment"][admission_key]
        == "false"
    )
    assert (
        effective["bootstrap"]["environment"][protocol_key]
        == "1"
    )
    assert effective["desired_state"] == "PAUSED" and original["desired_state"] == "ENABLED"
    assert [job for job in held["jobs"] if job["run_job_name"] != job_name] == [
        job for job in canonical["jobs"] if job["run_job_name"] != job_name
    ]


def test_court_worker_contract_is_bounded_and_contains_no_court_provider_secrets() -> None:
    inventory = scheduler_inventory.load_inventory(INVENTORY_PATH)
    job = next(row for row in inventory["jobs"] if row["run_job_name"] == "caseops-court-sync")
    assert job["schedule"] == "*/15 * * * *" and job["task_timeout_seconds"] == 600
    assert job["bootstrap"]["command"] == ["caseops-court-sync-worker"]
    assert job["bootstrap"]["args"] == ["--once", "--batch-size=3", "--skip-migrations"]
    assert job["bootstrap"]["max_retries"] == 0
    assert job["bootstrap"]["environment"]["CASEOPS_COURT_SYNC_STALE_AFTER_MINUTES"] == "15"
    assert set(job["bootstrap"]["secrets"]) == {
        "CASEOPS_DATABASE_URL", "CASEOPS_AUTH_SECRET",
    }


def test_ai_worker_contract_is_bounded_and_mirrors_the_api_ai_configuration() -> None:
    inventory = scheduler_inventory.load_inventory(INVENTORY_PATH)
    job = next(row for row in inventory["jobs"] if row["run_job_name"] == "caseops-ai-jobs")
    # The 600 s task timeout bounds every execution so a release drain fits.
    assert job["schedule"] == "*/5 * * * *" and job["task_timeout_seconds"] == 600
    assert job["scheduler_name"] == "caseops-ai-jobs-cadence"
    assert job["bootstrap"]["command"] == ["caseops-ai-job-worker"]
    assert job["bootstrap"]["args"] == ["--once", "--batch-size=3", "--skip-migrations"]
    assert job["bootstrap"]["max_retries"] == 0
    assert job["additional_invoker_service_accounts"] == [
        "caseops-runtime@perfect-period-305406.iam.gserviceaccount.com"
    ]
    environment = job["bootstrap"]["environment"]
    assert environment["CASEOPS_AI_JOB_WORKER_ADMISSION_PROTOCOL_VERSION"] == "1"
    assert environment["CASEOPS_AI_JOB_WORKER_BATCH_SIZE"] == "3"
    # Research answers retrieve with production Voyage embeddings and rerank;
    # reviews use the recommendations model; exports write the document bucket.
    for name, value in {
        "CASEOPS_LLM_MODEL_RECOMMENDATIONS": "gemini-3.8-flash",
        "CASEOPS_LLM_GEMINI_PROJECT": "perfect-period-305406",
        "CASEOPS_LLM_GEMINI_LOCATION": "global",
        "CASEOPS_EMBEDDING_PROVIDER": "voyage",
        "CASEOPS_EMBEDDING_MODEL": "voyage-4-large",
        "CASEOPS_EMBEDDING_DIMENSIONS": "1024",
        "CASEOPS_RERANK_ENABLED": "true",
        "CASEOPS_DOCUMENT_STORAGE_BACKEND": "gcs",
        "CASEOPS_DOCUMENT_STORAGE_GCS_BUCKET": "caseops-prod-documents",
    }.items():
        assert environment[name] == value, name
    assert job["bootstrap"]["secrets"] == {
        "CASEOPS_DATABASE_URL": "caseops-database-url:latest",
        "CASEOPS_AUTH_SECRET": "caseops-auth-secret:latest",
        "CASEOPS_EMBEDDING_API_KEY": "caseops-voyage-api-key:latest",
    }


@pytest.mark.parametrize(
    "job_name", ["caseops-document-processing", "caseops-court-sync", "caseops-ai-jobs"],
)
def test_independent_worker_configuration_preserves_api_provider_and_transaction_policy(
    job_name,
) -> None:
    inventory = scheduler_inventory.load_inventory(INVENTORY_PATH)
    job = next(row for row in inventory["jobs"] if row["run_job_name"] == job_name)
    environment = job["bootstrap"]["environment"]
    assert environment["CASEOPS_LLM_PROVIDER"] == "gemini"
    assert environment["CASEOPS_LLM_MODEL"] == "gemini-3.8-flash"
    assert environment["CASEOPS_LLM_GEMINI_PROJECT"] == "perfect-period-305406"
    assert environment["CASEOPS_LLM_GEMINI_LOCATION"] == "global"
    assert environment["CASEOPS_COMPLIANCE_AI_EXTRACTION_ENABLED"] == "false"
    assert environment["CASEOPS_COMPLIANCE_AI_EXTRACTION_AUTO_RUN_ENABLED"] == "false"
    assert environment["CASEOPS_DB_STATEMENT_TIMEOUT_MS"] == "60000"
    assert environment["CASEOPS_DB_LOCK_TIMEOUT_MS"] == "5000"
    assert environment["CASEOPS_DB_IDLE_TRANSACTION_TIMEOUT_MS"] == "60000"
    assert "CASEOPS_LLM_API_KEY" not in job["bootstrap"]["secrets"]
    assert "CASEOPS_OPENAI_API_KEY" not in job["bootstrap"]["secrets"]
    assert environment["CASEOPS_PAID_PROVIDER_BLOCKED_COMPANY_SLUGS"] == (
        "caseops-qa;caseops-ip-qa;test-legal"
    )


def test_inventory_contains_zero_openai_secrets_and_gemini_overlay_targets_all_llm_jobs() -> None:
    inventory = scheduler_inventory.load_inventory(INVENTORY_PATH)
    for job in inventory["jobs"]:
        secrets = job["bootstrap"]["secrets"]
        assert "CASEOPS_OPENAI_API_KEY" not in secrets
        assert "CASEOPS_LLM_API_KEY" not in secrets
        assert all("openai" not in ref.lower() for ref in secrets.values())
    overlaid = scheduler_inventory.apply_gemini_api_key_overlay(inventory)
    assert scheduler_inventory.validate_inventory(overlaid) == []
    overlaid_targets = {
        job["run_job_name"]
        for job in overlaid["jobs"]
        if job["bootstrap"]["secrets"].get("CASEOPS_LLM_GEMINI_API_KEY")
        == "caseops-gemini-api-key:latest"
    }
    assert overlaid_targets == scheduler_inventory.GEMINI_API_KEY_JOBS
    assert overlaid_targets == {
        "caseops-legal-update-sync",
        "caseops-case-tracking-poll",
        "caseops-extract-authority-metadata",
        "caseops-document-processing",
        "caseops-court-sync",
        "caseops-ai-jobs",
    }


def test_inventory_rejects_duplicate_owners_and_mutable_image_policy() -> None:
    inventory = json.loads(INVENTORY_PATH.read_text(encoding="utf-8"))
    inventory["jobs"][1]["scheduler_name"] = inventory["jobs"][0]["scheduler_name"]
    inventory["jobs"][1]["image_policy"] = "mutable_tag"
    inventory["jobs"][1]["desired_state"] = "RUNNING"
    inventory["jobs"][1]["task_timeout_seconds"] = "43200"

    errors = scheduler_inventory.validate_inventory(inventory)

    assert any("duplicate scheduler_name" in error for error in errors)
    assert any("image_policy must be release_digest" in error for error in errors)
    assert any("desired_state must be ENABLED or PAUSED" in error for error in errors)
    assert any("task_timeout_seconds must be null or an integer" in error for error in errors)


def test_inventory_rejects_unsafe_or_incomplete_bootstrap_contract() -> None:
    inventory = json.loads(INVENTORY_PATH.read_text(encoding="utf-8"))
    watch_job = inventory["jobs"][-1]
    watch_job["bootstrap"]["command"] = []
    watch_job["bootstrap"]["args"] = ["contains,comma"]
    watch_job["bootstrap"]["environment"]["UNSAFE"] = "one,two"
    watch_job["bootstrap"]["max_retries"] = 11

    errors = scheduler_inventory.validate_inventory(inventory)

    assert any("bootstrap.command" in error for error in errors)
    assert any("bootstrap.args" in error for error in errors)
    assert any("bootstrap.environment" in error for error in errors)
    assert any("bootstrap.max_retries" in error for error in errors)


def test_inventory_rejects_runtime_dependency_resolution_and_missing_contract() -> None:
    inventory = json.loads(INVENTORY_PATH.read_text(encoding="utf-8"))
    inventory["jobs"][0]["bootstrap"]["command"] = ["uv"]
    inventory["jobs"][0]["bootstrap"]["args"] = [
        "run",
        "caseops-sync-legal-updates",
    ]
    inventory["jobs"][1].pop("bootstrap")

    errors = scheduler_inventory.validate_inventory(inventory)

    assert any("uv/uvx job startup is forbidden" in error for error in errors)
    assert any("bootstrap is required" in error for error in errors)


def test_inventory_rejects_invalid_scheduler_retry_contract() -> None:
    inventory = json.loads(INVENTORY_PATH.read_text(encoding="utf-8"))
    private_job = next(
        job
        for job in inventory["jobs"]
        if job["run_job_name"] == "caseops-private-projection-maintenance"
    )
    private_job["retry"]["max_retry_attempts"] = 6
    private_job["retry"]["min_backoff_seconds"] = 301
    private_job["retry"]["max_backoff_seconds"] = 300

    errors = scheduler_inventory.validate_inventory(inventory)

    assert any("max_retry_attempts must be at most 5" in error for error in errors)
    assert any("max_backoff_seconds must be at least" in error for error in errors)


def test_reconcile_converges_inventory_owned_timeout_and_scheduler_state(
    monkeypatch,
) -> None:
    inventory = scheduler_inventory.load_inventory(INVENTORY_PATH)
    authority_job = next(
        job
        for job in inventory["jobs"]
        if job["run_job_name"] == "caseops-extract-authority-metadata"
    )
    enabled_job = inventory["jobs"][0]
    inventory["jobs"] = [enabled_job, authority_job]
    inventory["legacy_schedulers_to_pause"] = []
    expected_image = "registry.example/caseops-api@sha256:" + "a" * 64
    calls: list[tuple[str, str, dict | None]] = []
    calls_lock = threading.Lock()

    def fake_rest(method, url, *, access_token, payload=None, allow_not_found=False, **_kwargs):
        assert access_token == "test-token"
        with calls_lock:
            calls.append((method, url, payload))
        if method == "GET" and ":getIamPolicy" in url:
            return {"bindings": [], "etag": "etag-1"}
        if method == "POST" and ":setIamPolicy" in url:
            return payload["policy"]
        if method == "GET" and "run.googleapis.com/v2/" in url:
            return {"name": url.split("/v2/", 1)[1]}
        if method == "PATCH" and "run.googleapis.com/v2/" in url:
            return {"done": True, "response": payload}
        if method == "GET" and "cloudscheduler.googleapis.com/v1/" in url:
            name = url.rsplit("/", 1)[-1]
            return {
                "state": "ENABLED" if name == authority_job["scheduler_name"] else "PAUSED"
            }
        if method == "PATCH" and "cloudscheduler.googleapis.com/v1/" in url:
            name = url.split("?", 1)[0].rsplit("/", 1)[-1]
            return {
                "state": "ENABLED" if name == authority_job["scheduler_name"] else "PAUSED"
            }
        if method == "POST" and (url.endswith(":pause") or url.endswith(":resume")):
            return {"state": "PAUSED" if url.endswith(":pause") else "ENABLED"}
        raise AssertionError((method, url))

    monkeypatch.setattr(scheduler_inventory, "run_gcloud", lambda *_a, **_k: "test-token")
    monkeypatch.setattr(scheduler_inventory, "_gcp_rest_request", fake_rest)
    monkeypatch.setattr(
        scheduler_inventory,
        "inspect_live",
        lambda *_args, **_kwargs: ([], {"result": "pass"}),
    )

    scheduler_inventory.reconcile(
        inventory,
        project=inventory["production_project"],
        region=inventory["location"],
        image=expected_image,
    )

    patch_jobs = [
        (url, payload)
        for method, url, payload in calls
        if method == "PATCH" and "run.googleapis.com/v2/" in url
    ]
    authority_patch = next(
        payload for url, payload in patch_jobs if "caseops-extract-authority-metadata" in url
    )
    enabled_patch = next(
        payload for url, payload in patch_jobs if enabled_job["run_job_name"] in url
    )
    authority_task = authority_patch["template"]["template"]
    enabled_task = enabled_patch["template"]["template"]
    assert authority_task["timeout"] == "43200s"
    assert enabled_task["timeout"] == "1800s"
    assert authority_task["containers"][0]["args"] == [
        "-m",
        "caseops_api.scripts.extract_authority_metadata",
        "--concurrency",
        "8",
    ]
    assert any(
        method == "POST" and url.endswith(f"/{authority_job['scheduler_name']}:pause")
        for method, url, _ in calls
    )
    assert any(
        method == "POST" and url.endswith(f"/{enabled_job['scheduler_name']}:resume")
        for method, url, _ in calls
    )


def test_reconcile_converges_private_scheduler_retry_contract(monkeypatch) -> None:
    inventory = scheduler_inventory.load_inventory(INVENTORY_PATH)
    private_job = next(
        job
        for job in inventory["jobs"]
        if job["run_job_name"] == "caseops-private-projection-maintenance"
    )
    inventory["jobs"] = [private_job]
    inventory["legacy_schedulers_to_pause"] = []
    expected_image = "registry.example/caseops-api@sha256:" + "a" * 64
    calls: list[tuple[str, str, dict | None]] = []

    def fake_rest(method, url, *, access_token, payload=None, allow_not_found=False, **_kwargs):
        calls.append((method, url, payload))
        if method == "GET" and ":getIamPolicy" in url:
            return {"bindings": []}
        if method == "POST" and ":setIamPolicy" in url:
            return payload["policy"]
        if method == "GET" and "run.googleapis.com/v2/" in url:
            return {"name": "existing"}
        if method == "PATCH" and "run.googleapis.com/v2/" in url:
            return {"done": True}
        if "cloudscheduler.googleapis.com/v1/" in url:
            return {"state": "ENABLED"}
        raise AssertionError((method, url))

    monkeypatch.setattr(scheduler_inventory, "run_gcloud", lambda *_a, **_k: "test-token")
    monkeypatch.setattr(scheduler_inventory, "_gcp_rest_request", fake_rest)
    monkeypatch.setattr(
        scheduler_inventory,
        "inspect_live",
        lambda *_args, **_kwargs: ([], {"result": "pass"}),
    )

    scheduler_inventory.reconcile(
        inventory,
        project=inventory["production_project"],
        region=inventory["location"],
        image=expected_image,
    )

    sched_url, sched_payload = next(
        (url, payload)
        for method, url, payload in calls
        if method == "PATCH" and "cloudscheduler.googleapis.com/v1/" in url
    )
    query = urllib_parse.parse_qs(urllib_parse.urlparse(sched_url).query)
    assert "retryConfig" in query["updateMask"][0].split(",")
    assert sched_payload["retryConfig"] == {
        "retryCount": 5,
        "maxRetryDuration": "900s",
        "minBackoffDuration": "10s",
        "maxBackoffDuration": "300s",
        "maxDoublings": 5,
    }
    assert base64.b64decode(sched_payload["httpTarget"]["body"]) == b"{}"


@pytest.mark.parametrize(
    ("desired_state", "current_state", "expected_action"),
    [
        ("ENABLED", "ENABLED", None),
        ("PAUSED", "PAUSED", None),
        ("ENABLED", "PAUSED", "resume"),
        ("PAUSED", "ENABLED", "pause"),
    ],
)
def test_reconcile_transitions_scheduler_state_only_on_mismatch(
    monkeypatch,
    desired_state: str,
    current_state: str,
    expected_action: str | None,
) -> None:
    inventory = scheduler_inventory.load_inventory(INVENTORY_PATH)
    job = next(
        candidate for candidate in inventory["jobs"] if candidate["desired_state"] == desired_state
    )
    inventory["jobs"] = [job]
    inventory["legacy_schedulers_to_pause"] = []
    calls: list[tuple[str, str, dict | None]] = []

    def fake_rest(method, url, *, access_token, payload=None, allow_not_found=False, **_kwargs):
        calls.append((method, url, payload))
        if method == "GET" and ":getIamPolicy" in url:
            return {"bindings": []}
        if method == "POST" and ":setIamPolicy" in url:
            return payload["policy"]
        if method == "GET" and "run.googleapis.com/v2/" in url:
            return {"name": "existing"}
        if method == "PATCH" and "run.googleapis.com/v2/" in url:
            return {"done": True}
        if "cloudscheduler.googleapis.com/v1/" in url:
            return {"state": current_state}
        raise AssertionError((method, url))

    monkeypatch.setattr(scheduler_inventory, "run_gcloud", lambda *_a, **_k: "test-token")
    monkeypatch.setattr(scheduler_inventory, "_gcp_rest_request", fake_rest)
    monkeypatch.setattr(
        scheduler_inventory,
        "inspect_live",
        lambda *_args, **_kwargs: ([], {"result": "pass"}),
    )

    scheduler_inventory.reconcile(
        inventory,
        project=inventory["production_project"],
        region=inventory["location"],
        image="registry.example/caseops-api@sha256:" + "b" * 64,
    )

    state_calls = [
        url
        for method, url, _ in calls
        if method == "POST" and (url.endswith(":pause") or url.endswith(":resume"))
    ]
    if expected_action is None:
        assert state_calls == []
    else:
        assert len(state_calls) == 1
        assert state_calls[0].endswith(f"/{job['scheduler_name']}:{expected_action}")


def test_reconcile_requires_an_immutable_release_image() -> None:
    inventory = scheduler_inventory.load_inventory(INVENTORY_PATH)

    with pytest.raises(scheduler_inventory.InventoryError, match="immutable"):
        scheduler_inventory.reconcile(
            inventory,
            project=inventory["production_project"],
            region=inventory["location"],
            image="registry.example/caseops-api:latest",
        )


def test_reconcile_bootstraps_a_missing_declared_run_job(monkeypatch) -> None:
    inventory = scheduler_inventory.load_inventory(INVENTORY_PATH)
    watch_job = next(
        job for job in inventory["jobs"] if job["run_job_name"] == "caseops-ip-journal-watch"
    )
    inventory["jobs"] = [watch_job]
    inventory["legacy_schedulers_to_pause"] = []
    expected_image = "registry.example/caseops-api@sha256:" + "c" * 64
    calls: list[tuple[str, str, dict | None]] = []

    def fake_rest(method, url, *, access_token, payload=None, allow_not_found=False, **_kwargs):
        calls.append((method, url, payload))
        if method == "GET" and allow_not_found:
            return None
        if method == "POST" and "run.googleapis.com/v2/" in url and ":setIamPolicy" not in url:
            return {"name": "projects/p/locations/r/operations/op-1", "done": False}
        if method == "GET" and "/operations/op-1" in url:
            return {"name": "projects/p/locations/r/operations/op-1", "done": True, "response": {}}
        if method == "GET" and ":getIamPolicy" in url:
            return {"bindings": []}
        if method == "POST" and ":setIamPolicy" in url:
            return payload["policy"]
        if method == "POST" and "cloudscheduler.googleapis.com/v1/" in url:
            return {"state": "ENABLED"}
        raise AssertionError((method, url))

    monkeypatch.setattr(scheduler_inventory, "run_gcloud", lambda *_a, **_k: "test-token")
    monkeypatch.setattr(scheduler_inventory, "_gcp_rest_request", fake_rest)
    monkeypatch.setattr(scheduler_inventory.time, "sleep", lambda _s: None)
    monkeypatch.setattr(
        scheduler_inventory,
        "inspect_live",
        lambda *_args, **_kwargs: ([], {"result": "pass"}),
    )

    scheduler_inventory.reconcile(
        inventory,
        project=inventory["production_project"],
        region=inventory["location"],
        image=expected_image,
    )

    create_url, create_payload = next(
        (url, payload)
        for method, url, payload in calls
        if method == "POST" and "jobId=caseops-ip-journal-watch" in url
    )
    assert create_url.endswith("/jobs?jobId=caseops-ip-journal-watch")
    task = create_payload["template"]["template"]
    assert create_payload["template"]["taskCount"] == 1
    container = task["containers"][0]
    assert container["image"] == expected_image
    assert container["command"] == ["caseops-ip-journal-watch"]
    assert container["args"] == []
    assert task["timeout"] == "900s"
    assert task["maxRetries"] == 1
    assert any(
        row.get("name") == "CASEOPS_DATABASE_URL"
        and row.get("valueSource") == {
            "secretKeyRef": {"secret": "caseops-database-url", "version": "latest"}
        }
        for row in container["env"]
    )
    assert any(method == "GET" and "/operations/op-1" in url for method, url, _ in calls)


def test_reconcile_converges_an_existing_bootstrap_contract(monkeypatch) -> None:
    inventory = scheduler_inventory.load_inventory(INVENTORY_PATH)
    watch_job = next(
        job for job in inventory["jobs"] if job["run_job_name"] == "caseops-ip-journal-watch"
    )
    inventory["jobs"] = [watch_job]
    inventory["legacy_schedulers_to_pause"] = []
    calls: list[tuple[str, str, dict | None]] = []

    def fake_rest(method, url, *, access_token, payload=None, allow_not_found=False, **_kwargs):
        calls.append((method, url, payload))
        if method == "GET" and ":getIamPolicy" in url:
            return {"bindings": []}
        if method == "POST" and ":setIamPolicy" in url:
            return payload["policy"]
        if method == "GET" and "run.googleapis.com/v2/" in url:
            return {
                "name": (
                    "projects/perfect-period-305406/locations/asia-south1/"
                    "jobs/caseops-ip-journal-watch"
                ),
                "uid": "server-output-only-uid",
                "generation": "7",
                "launchStage": "GA",
                "template": {
                    "taskCount": 1,
                    "template": {
                        "executionEnvironment": "EXECUTION_ENVIRONMENT_GEN2",
                        "vpcAccess": {"connector": "projects/p/locations/r/connectors/c"},
                    },
                },
            }
        if method == "PATCH" and "run.googleapis.com/v2/" in url:
            return {"done": True}
        if "cloudscheduler.googleapis.com/v1/" in url:
            return {"state": "ENABLED"}
        raise AssertionError((method, url))

    monkeypatch.setattr(scheduler_inventory, "run_gcloud", lambda *_a, **_k: "test-token")
    monkeypatch.setattr(scheduler_inventory, "_gcp_rest_request", fake_rest)
    monkeypatch.setattr(
        scheduler_inventory,
        "inspect_live",
        lambda *_args, **_kwargs: ([], {"result": "pass"}),
    )

    scheduler_inventory.reconcile(
        inventory,
        project=inventory["production_project"],
        region=inventory["location"],
        image="registry.example/caseops-api@sha256:" + "e" * 64,
    )

    patch_url, patch_payload = next(
        (url, payload)
        for method, url, payload in calls
        if method == "PATCH" and "caseops-ip-journal-watch" in url
    )
    # Cloud Run v2 jobs.patch replaces the Job resource and rejects updateMask.
    query = urllib_parse.parse_qs(urllib_parse.urlparse(patch_url).query)
    assert "updateMask" not in query
    assert "update_mask" not in query
    assert "uid" not in patch_payload
    assert "generation" not in patch_payload
    assert patch_payload["launchStage"] == "GA"
    assert patch_payload["template"]["taskCount"] == 1
    task = patch_payload["template"]["template"]
    assert task["executionEnvironment"] == "EXECUTION_ENVIRONMENT_GEN2"
    assert task["vpcAccess"] == {"connector": "projects/p/locations/r/connectors/c"}
    assert task["serviceAccount"] == watch_job["bootstrap"]["service_account"]
    assert task["maxRetries"] == watch_job["bootstrap"]["max_retries"]
    assert task["timeout"] == f"{watch_job['task_timeout_seconds']}s"
    assert task["volumes"] == [
        {
            "name": "cloudsql",
            "cloudSqlInstance": {"instances": ["perfect-period-305406:asia-south1:caseops-db"]},
        }
    ]
    assert task["containers"][0]["volumeMounts"] == [
        {"name": "cloudsql", "mountPath": "/cloudsql"}
    ]


def test_bootstrap_arguments_bind_leading_dash_values_to_gcloud_args_flag() -> None:
    inventory = scheduler_inventory.load_inventory(INVENTORY_PATH)
    reminders_job = next(
        job for job in inventory["jobs"] if job["run_job_name"] == "caseops-reminders-job"
    )

    arguments = scheduler_inventory._bootstrap_arguments(
        reminders_job,
        action="update",
        project=inventory["production_project"],
        region=inventory["location"],
        image="registry.example/caseops-api@sha256:" + "f" * 64,
    )

    assert "--args=--mode=auto,--limit=200" in arguments
    assert "--args" not in arguments
    assert "--mode=auto,--limit=200" not in arguments


def test_reconcile_fails_closed_when_a_missing_job_has_no_bootstrap(monkeypatch) -> None:
    inventory = scheduler_inventory.load_inventory(INVENTORY_PATH)
    job = inventory["jobs"][0]
    job.pop("bootstrap")
    inventory["jobs"] = [job]
    inventory["legacy_schedulers_to_pause"] = []
    mutations: list[tuple[str, str]] = []

    def fake_rest(method, url, *, access_token, payload=None, allow_not_found=False, **_kwargs):
        if method == "GET" and allow_not_found:
            return None
        mutations.append((method, url))
        return {}

    monkeypatch.setattr(scheduler_inventory, "run_gcloud", lambda *_a, **_k: "test-token")
    monkeypatch.setattr(scheduler_inventory, "_gcp_rest_request", fake_rest)

    with pytest.raises(scheduler_inventory.InventoryError, match="bootstrap contract"):
        scheduler_inventory.reconcile(
            inventory,
            project=inventory["production_project"],
            region=inventory["location"],
            image="registry.example/caseops-api@sha256:" + "d" * 64,
        )

    assert mutations == []


def _reconcile_through_rest(
    monkeypatch,
    inventory: dict,
    calls: list[tuple[str, str, dict | None]],
    *,
    failing_invoker_job: str | None = None,
) -> list[list[str]]:
    """Drive reconcile through the real REST client with mocked urllib opener."""
    desired_state = {job["scheduler_name"]: job["desired_state"] for job in inventory["jobs"]}
    calls_lock = threading.Lock()
    token_calls: list[list[str]] = []

    def fake_gcloud(arguments: list[str], *, expect_json: bool = False, timeout: float = 60):
        token_calls.append(arguments)
        assert arguments == ["auth", "print-access-token"]
        return "ya29.test-secret-token"

    def fake_rest(method, url, *, access_token, payload=None, allow_not_found=False, **_kwargs):
        assert access_token == "ya29.test-secret-token"
        with calls_lock:
            calls.append((method, url, payload))
        if (
            failing_invoker_job
            and method == "POST"
            and f"/jobs/{failing_invoker_job}:setIamPolicy" in url
        ):
            raise scheduler_inventory.InventoryError(
                "PERMISSION_DENIED: invoker grant refused"
            )
        if method == "GET" and ":getIamPolicy" in url:
            return {"bindings": [], "etag": "e1"}
        if method == "POST" and ":setIamPolicy" in url:
            return payload["policy"]
        if method == "GET" and "run.googleapis.com/v2/" in url:
            return {"name": "existing"}
        if method == "PATCH" and "run.googleapis.com/v2/" in url:
            return {"done": True}
        if "cloudscheduler.googleapis.com/v1/" in url:
            name = url.split("?", 1)[0].rsplit("/", 1)[-1].split(":", 1)[0]
            return {"state": desired_state[name]}
        raise AssertionError((method, url))

    monkeypatch.setattr(scheduler_inventory, "run_gcloud", fake_gcloud)
    monkeypatch.setattr(scheduler_inventory, "_gcp_rest_request", fake_rest)
    monkeypatch.setattr(
        scheduler_inventory,
        "inspect_live",
        lambda *_args, **_kwargs: ([], {"result": "pass"}),
    )
    scheduler_inventory.reconcile(
        inventory,
        project=inventory["production_project"],
        region=inventory["location"],
        image="registry.example/caseops-api@sha256:" + "9" * 64,
    )
    return token_calls


def test_reconcile_grants_each_job_invoker_before_its_scheduler(monkeypatch) -> None:
    inventory = scheduler_inventory.load_inventory(INVENTORY_PATH)
    inventory["legacy_schedulers_to_pause"] = []
    member = f"serviceAccount:{inventory['invoker_service_account']}"
    calls: list[tuple[str, str, dict | None]] = []

    token_calls = _reconcile_through_rest(monkeypatch, inventory, calls)

    assert len(inventory["jobs"]) == 20
    assert token_calls == [["auth", "print-access-token"]]
    for job in inventory["jobs"]:
        run_job = job["run_job_name"]
        job_write = next(
            index
            for index, (method, url, _) in enumerate(calls)
            if method in {"POST", "PATCH"}
            and f"/jobs/{run_job}" in url
            and "run.googleapis.com/v2/" in url
            and ":setIamPolicy" not in url
        )
        grant_index, grant_payload = next(
            (index, payload)
            for index, (method, url, payload) in enumerate(calls)
            if method == "POST" and url.endswith(f"/jobs/{run_job}:setIamPolicy")
        )
        invoker_members = {
            m
            for binding in grant_payload["policy"]["bindings"]
            if binding.get("role") == "roles/run.invoker" and not binding.get("condition")
            for m in binding.get("members", [])
        }
        assert member in invoker_members
        for account in job.get("additional_invoker_service_accounts", []):
            assert f"serviceAccount:{account}" in invoker_members
        scheduler_write = next(
            index
            for index, (method, url, _) in enumerate(calls)
            if method in {"POST", "PATCH"}
            and "cloudscheduler.googleapis.com/v1/" in url
            and f"/jobs/{job['scheduler_name']}" in url
        )
        assert job_write < grant_index < scheduler_write, run_job


def test_reconcile_stops_before_any_scheduler_write_when_an_invoker_grant_fails(
    monkeypatch,
) -> None:
    inventory = scheduler_inventory.load_inventory(INVENTORY_PATH)
    inventory["jobs"] = [inventory["jobs"][0]]
    inventory["legacy_schedulers_to_pause"] = []
    first_job = inventory["jobs"][0]["run_job_name"]
    calls: list[tuple[str, str, dict | None]] = []

    with pytest.raises(scheduler_inventory.InventoryError, match="PERMISSION_DENIED"):
        _reconcile_through_rest(
            monkeypatch, inventory, calls, failing_invoker_job=first_job
        )

    assert calls[-1][0] == "POST" and calls[-1][1].endswith(f"/jobs/{first_job}:setIamPolicy")
    assert not any(
        method in {"POST", "PATCH"} and "cloudscheduler.googleapis.com/v1/" in url
        for method, url, _ in calls
    )


@pytest.mark.skipif(os.name != "nt", reason="Windows gcloud uses a .CMD shim")
def test_gcloud_runner_resolves_windows_command_shim(monkeypatch) -> None:
    calls: list[list[str]] = []

    class _Completed:
        returncode = 0
        stdout = "ok"
        stderr = ""

    monkeypatch.setattr(
        scheduler_inventory.shutil,
        "which",
        lambda _name: r"C:\Cloud SDK\bin\gcloud.CMD",
    )
    monkeypatch.setattr(
        scheduler_inventory.subprocess,
        "run",
        lambda arguments, **_kwargs: calls.append(arguments) or _Completed(),
    )

    assert scheduler_inventory.run_gcloud(["--version"]) == "ok"
    assert calls == [[r"C:\Cloud SDK\bin\gcloud.CMD", "--version"]]


@pytest.mark.parametrize("allow_missing", [False, True])
def test_quiesce_allows_slow_control_plane_calls_without_skipping_drain(
    monkeypatch,
    allow_missing,
) -> None:
    inventory = scheduler_inventory.load_inventory(INVENTORY_PATH)
    scheduler = "caseops-case-tracking-poll-1800-ist"
    job_name = "caseops-case-tracking-poll"
    calls: list[tuple[list[str], float]] = []
    scans: list[dict] = []

    def fake_gcloud(arguments, *, expect_json=False, timeout=60):
        calls.append((arguments, timeout))
        if arguments[:2] == ["auth", "print-access-token"]:
            return "test-token"
        if arguments[:3] == ["scheduler", "jobs", "pause"]:
            return ""
        assert expect_json and arguments[:3] == ["scheduler", "jobs", "describe"]
        return {
            "state": "PAUSED",
            "httpTarget": {
                "uri": scheduler_inventory.scheduler_uri(
                    inventory["production_project"], inventory["location"], job_name
                )
            },
        }

    def fake_executions(**kwargs):
        scans.append(kwargs)
        return []

    monkeypatch.setattr(scheduler_inventory, "run_gcloud", fake_gcloud)
    monkeypatch.setattr(scheduler_inventory, "_list_job_executions_v2", fake_executions)
    monkeypatch.setattr(scheduler_inventory, "scheduler_exists", lambda *a, **k: True)
    monkeypatch.setattr(scheduler_inventory.time, "sleep", lambda _seconds: None)

    result = scheduler_inventory.quiesce(
        inventory,
        scheduler=scheduler,
        project=inventory["production_project"],
        region=inventory["location"],
        wait_seconds=300,
        allow_missing=allow_missing,
    )

    assert result["state"] == "PAUSED"
    assert result["clean_samples"] == 2
    assert result["drained"] is True
    assert len(scans) == 2
    assert len(calls) == 4  # token, pause, and two verified state samples
    assert all(timeout == 90 for _, timeout in calls)


@pytest.mark.parametrize(
    "accounts",
    [None, ["invalid"], ["same@example.test"] * 2, [{}], ["x"] * 5],
)
def test_inventory_rejects_invalid_additional_invoker_accounts(accounts) -> None:
    inventory = scheduler_inventory.load_inventory(INVENTORY_PATH)
    inventory["jobs"][-1]["additional_invoker_service_accounts"] = accounts
    assert any(
        "additional_invoker_service_accounts" in error
        for error in scheduler_inventory.validate_inventory(inventory)
    )


@pytest.mark.parametrize("job_exists", [False, True])
@pytest.mark.parametrize(
    "job_name", ["caseops-document-processing", "caseops-court-sync", "caseops-ai-jobs"],
)
def test_first_execution_release_allows_absence_only_when_both_resources_are_missing(
    monkeypatch,
    job_exists,
    job_name,
) -> None:
    inventory = scheduler_inventory.load_inventory(INVENTORY_PATH)
    calls = []
    monkeypatch.setattr(scheduler_inventory, "scheduler_exists", lambda *a, **k: False)
    monkeypatch.setattr(scheduler_inventory, "run_job_exists", lambda *a, **k: job_exists)
    monkeypatch.setattr(scheduler_inventory, "run_gcloud", lambda *a, **k: calls.append(a))
    kwargs = dict(
        scheduler=job_name + "-cadence",
        project=inventory["production_project"],
        region=inventory["location"],
        wait_seconds=600,
        allow_missing=True,
    )
    if job_exists:
        with pytest.raises(scheduler_inventory.InventoryError, match="cannot certify its drain"):
            scheduler_inventory.quiesce(inventory, **kwargs)
    else:
        assert scheduler_inventory.quiesce(inventory, **kwargs) == {
            "scheduler": kwargs["scheduler"],
            "absent": True,
            "drained": True,
            "observed_executions": [],
        }
    assert not calls


@pytest.mark.parametrize("wait_seconds", [0, 4, 601])
@pytest.mark.parametrize(
    "job_name", ["caseops-document-processing", "caseops-court-sync", "caseops-ai-jobs"],
)
def test_allow_missing_cannot_bypass_execution_drain_budget(
    monkeypatch, wait_seconds, job_name,
) -> None:
    inventory = scheduler_inventory.load_inventory(INVENTORY_PATH)
    monkeypatch.setattr(
        scheduler_inventory,
        "scheduler_exists",
        lambda *a, **k: pytest.fail("probe before budget validation"),
    )
    with pytest.raises(scheduler_inventory.InventoryError, match="between 5 and 600"):
        scheduler_inventory.quiesce(
            inventory,
            scheduler=job_name + "-cadence",
            project=inventory["production_project"],
            region=inventory["location"],
            wait_seconds=wait_seconds,
            allow_missing=True,
        )


@pytest.mark.parametrize(
    "condition, accepted", [("missing", False), ("conditional", False), ("unconditional", True)]
)
@pytest.mark.parametrize(
    "job_name", ["caseops-document-processing", "caseops-court-sync", "caseops-ai-jobs"],
)
def test_execution_live_readback_requires_unconditional_runtime_invoker(
    monkeypatch,
    condition,
    accepted,
    job_name,
):
    inventory = scheduler_inventory.load_inventory(INVENTORY_PATH)
    job = next(row for row in inventory["jobs"] if row["run_job_name"] == job_name)
    inventory["jobs"] = [job]
    expected_image = "registry.example/api@sha256:" + "a" * 64
    binding = {
        "role": "roles/run.invoker",
        "members": [
            "serviceAccount:caseops-runtime@perfect-period-305406.iam.gserviceaccount.com",
        ],
    }
    if condition == "conditional":
        binding["condition"] = {"expression": "false"}
    bindings = [] if condition == "missing" else [binding]

    def fake_rest(method, url, *, access_token, **_kwargs):
        assert method == "GET" and access_token == "test-token"
        if "cloudscheduler.googleapis.com/v1/" in url:
            return {
                "state": job["desired_state"],
                "schedule": job["schedule"],
                "timeZone": job["time_zone"],
                "httpTarget": {
                    "uri": scheduler_inventory.scheduler_uri(
                        inventory["production_project"],
                        inventory["location"],
                        job["run_job_name"],
                    ),
                    "oauthToken": {"serviceAccountEmail": inventory["invoker_service_account"]},
                },
            }
        if ":getIamPolicy" in url:
            return {"bindings": bindings}
        return _v2_run_job_payload(job, image=expected_image)

    monkeypatch.setattr(scheduler_inventory, "run_gcloud", lambda *_a, **_k: "test-token")
    monkeypatch.setattr(scheduler_inventory, "_gcp_rest_request", fake_rest)
    errors, _ = scheduler_inventory.inspect_live(
        inventory,
        project=inventory["production_project"],
        region=inventory["location"],
        expected_image=expected_image,
    )
    assert (f"{job['scheduler_name']}: additional_invoker_iam drift" not in errors) == accepted


def test_existence_probe_distinguishes_not_found_from_control_plane_failure(
    monkeypatch,
) -> None:
    class _Completed:
        returncode = 1
        stdout = ""
        stderr = "NOT_FOUND: Job could not be found"

    monkeypatch.setattr(scheduler_inventory.shutil, "which", lambda _name: "gcloud")
    monkeypatch.setattr(
        scheduler_inventory.subprocess,
        "run",
        lambda *_args, **_kwargs: _Completed(),
    )
    assert not scheduler_inventory.run_job_exists("missing", project="project", region="region")

    _Completed.stderr = "Cannot find job [missing]."
    assert not scheduler_inventory.run_job_exists("missing", project="project", region="region")

    _Completed.stderr = "PERMISSION_DENIED: caller is not authorized"
    with pytest.raises(scheduler_inventory.InventoryError, match="PERMISSION_DENIED"):
        scheduler_inventory.scheduler_exists("unknown", project="project", location="region")


def test_live_inspection_detects_identity_and_image_drift(monkeypatch) -> None:
    inventory = scheduler_inventory.load_inventory(INVENTORY_PATH)
    inventory["jobs"] = [inventory["jobs"][0]]
    expected_image = "registry.example/caseops-api@sha256:" + "a" * 64

    def fake_rest(method, url, *, access_token, **_kwargs):
        assert method == "GET" and access_token == "test-token"
        if "cloudscheduler.googleapis.com/v1/" in url:
            return {
                "state": "ENABLED",
                "schedule": "0 0 * * *",
                "timeZone": "Asia/Kolkata",
                "httpTarget": {
                    "uri": scheduler_inventory.scheduler_uri(
                        inventory["production_project"],
                        inventory["location"],
                        "caseops-legal-update-sync",
                    ),
                    "oauthToken": {"serviceAccountEmail": "wrong@example.test"},
                },
            }
        if ":getIamPolicy" in url:
            return {"bindings": []}
        return _v2_run_job_payload(inventory["jobs"][0], image="registry/image:mutable")

    monkeypatch.setattr(scheduler_inventory, "run_gcloud", lambda *_a, **_k: "test-token")
    monkeypatch.setattr(scheduler_inventory, "_gcp_rest_request", fake_rest)
    errors, summary = scheduler_inventory.inspect_live(
        inventory,
        project=inventory["production_project"],
        region=inventory["location"],
        expected_image=expected_image,
    )

    assert "caseops-legal-update-sync-midnight: identity drift" in errors
    assert "caseops-legal-update-sync-midnight: image drift" in errors
    assert "caseops-legal-update-sync-midnight: invoker_iam drift" in errors
    assert summary["result"] == "fail"


def test_live_inspection_detects_private_scheduler_retry_drift(monkeypatch) -> None:
    inventory = scheduler_inventory.load_inventory(INVENTORY_PATH)
    private_job = next(
        job
        for job in inventory["jobs"]
        if job["run_job_name"] == "caseops-private-projection-maintenance"
    )
    inventory["jobs"] = [private_job]
    expected_image = "registry.example/caseops-api@sha256:" + "d" * 64

    def fake_rest(method, url, *, access_token, **_kwargs):
        assert method == "GET" and access_token == "test-token"
        if "cloudscheduler.googleapis.com/v1/" in url:
            return {
                "state": private_job["desired_state"],
                "schedule": private_job["schedule"],
                "timeZone": private_job["time_zone"],
                "retryConfig": {"retryCount": 0},
                "httpTarget": {
                    "uri": scheduler_inventory.scheduler_uri(
                        inventory["production_project"],
                        inventory["location"],
                        private_job["run_job_name"],
                    ),
                    "oauthToken": {"serviceAccountEmail": inventory["invoker_service_account"]},
                },
            }
        if ":getIamPolicy" in url:
            return {
                "bindings": [
                    {
                        "role": "roles/run.invoker",
                        "members": [f"serviceAccount:{inventory['invoker_service_account']}"],
                    }
                ]
            }
        return _v2_run_job_payload(private_job, image=expected_image)

    monkeypatch.setattr(scheduler_inventory, "run_gcloud", lambda *_a, **_k: "test-token")
    monkeypatch.setattr(scheduler_inventory, "_gcp_rest_request", fake_rest)
    errors, summary = scheduler_inventory.inspect_live(
        inventory,
        project=inventory["production_project"],
        region=inventory["location"],
        expected_image=expected_image,
    )

    assert f"{private_job['scheduler_name']}: retry_config drift" in errors
    assert summary["jobs"][0]["configuration"] == "fail"


def test_live_inspection_detects_bootstrap_contract_drift(monkeypatch) -> None:
    inventory = scheduler_inventory.load_inventory(INVENTORY_PATH)
    watch_job = next(
        job for job in inventory["jobs"] if job["run_job_name"] == "caseops-ip-journal-watch"
    )
    inventory["jobs"] = [watch_job]
    expected_image = "registry.example/caseops-api@sha256:" + "f" * 64

    def fake_rest(method, url, *, access_token, **_kwargs):
        assert method == "GET" and access_token == "test-token"
        if "cloudscheduler.googleapis.com/v1/" in url:
            return {
                "state": "ENABLED",
                "schedule": watch_job["schedule"],
                "timeZone": watch_job["time_zone"],
                "httpTarget": {
                    "uri": scheduler_inventory.scheduler_uri(
                        inventory["production_project"],
                        inventory["location"],
                        watch_job["run_job_name"],
                    ),
                    "oauthToken": {"serviceAccountEmail": inventory["invoker_service_account"]},
                },
            }
        if ":getIamPolicy" in url:
            return {
                "bindings": [
                    {
                        "role": "roles/run.invoker",
                        "members": [f"serviceAccount:{inventory['invoker_service_account']}"],
                    }
                ]
            }
        return _v2_run_job_payload(
            watch_job, image=expected_image, command_override=["wrong-command"]
        )

    monkeypatch.setattr(scheduler_inventory, "run_gcloud", lambda *_a, **_k: "test-token")
    monkeypatch.setattr(scheduler_inventory, "_gcp_rest_request", fake_rest)
    errors, summary = scheduler_inventory.inspect_live(
        inventory,
        project=inventory["production_project"],
        region=inventory["location"],
        expected_image=expected_image,
    )

    assert f"{watch_job['scheduler_name']}: bootstrap_contract drift" in errors
    assert summary["jobs"][0]["configuration"] == "fail"


def test_live_inspection_detects_authority_state_and_timeout_drift(monkeypatch) -> None:
    inventory = scheduler_inventory.load_inventory(INVENTORY_PATH)
    authority_job = next(
        job
        for job in inventory["jobs"]
        if job["run_job_name"] == "caseops-extract-authority-metadata"
    )
    inventory["jobs"] = [authority_job]
    expected_image = "registry.example/caseops-api@sha256:" + "a" * 64

    def fake_rest(method, url, *, access_token, **_kwargs):
        assert method == "GET" and access_token == "test-token"
        if "cloudscheduler.googleapis.com/v1/" in url:
            return {
                "state": "ENABLED",
                "schedule": authority_job["schedule"],
                "timeZone": authority_job["time_zone"],
                "httpTarget": {
                    "uri": scheduler_inventory.scheduler_uri(
                        inventory["production_project"],
                        inventory["location"],
                        authority_job["run_job_name"],
                    ),
                    "oauthToken": {"serviceAccountEmail": inventory["invoker_service_account"]},
                },
            }
        if ":getIamPolicy" in url:
            return {
                "bindings": [
                    {
                        "role": "roles/run.invoker",
                        "members": [f"serviceAccount:{inventory['invoker_service_account']}"],
                    }
                ]
            }
        return _v2_run_job_payload(
            authority_job, image=expected_image, timeout_override="86400s"
        )

    monkeypatch.setattr(scheduler_inventory, "run_gcloud", lambda *_a, **_k: "test-token")
    monkeypatch.setattr(scheduler_inventory, "_gcp_rest_request", fake_rest)
    errors, summary = scheduler_inventory.inspect_live(
        inventory,
        project=inventory["production_project"],
        region=inventory["location"],
        expected_image=expected_image,
    )

    scheduler_name = authority_job["scheduler_name"]
    assert f"{scheduler_name}: state drift" in errors
    assert f"{scheduler_name}: task_timeout drift" in errors
    assert summary["jobs"][0]["desired_state"] == "PAUSED"
    assert summary["jobs"][0]["task_timeout_seconds"] == "86400"


def test_execution_summary_distinguishes_success_failure_and_missing() -> None:
    assert scheduler_inventory.summarize_execution([])["outcome"] == "missing"
    assert (
        scheduler_inventory.summarize_execution(
            [
                {
                    "metadata": {"name": "job-ok", "creationTimestamp": "2026-08-05T00:00:00Z"},
                    "status": {
                        "completionTime": "2026-08-05T00:01:00Z",
                        "conditions": [{"type": "Completed", "status": "True"}],
                        "succeededCount": 1,
                    },
                }
            ]
        )["outcome"]
        == "succeeded"
    )
    assert (
        scheduler_inventory.summarize_execution(
            [
                {
                    "metadata": {"name": "job-safe-stop"},
                    "status": {
                        "conditions": [{"type": "Completed", "status": "False"}],
                        "failedCount": 1,
                    },
                }
            ]
        )["outcome"]
        == "failed"
    )
    assert scheduler_inventory.summarize_execution(
        [
            {
                "name": "projects/p/locations/r/jobs/j/executions/job-v2-ok",
                "createTime": "2026-12-08T00:00:00Z",
                "completionTime": "2026-12-08T00:01:00Z",
                "conditions": [{"type": "Completed", "state": "CONDITION_SUCCEEDED"}],
                "succeededCount": 1,
            }
        ]
    ) == {
        "name": "job-v2-ok",
        "created_at": "2026-12-08T00:00:00Z",
        "completed_at": "2026-12-08T00:01:00Z",
        "outcome": "succeeded",
    }


def test_attempt_audit_requires_delivery_but_reports_workload_failure(monkeypatch) -> None:
    inventory = scheduler_inventory.load_inventory(INVENTORY_PATH)
    inventory["jobs"] = [inventory["jobs"][0]]
    expected_image = "registry.example/caseops-api@sha256:" + "a" * 64

    def fake_rest(method, url, *, access_token, **_kwargs):
        assert method == "GET" and access_token == "test-token"
        if "cloudscheduler.googleapis.com/v1/" in url:
            return {
                "state": "ENABLED",
                "schedule": "0 0 * * *",
                "timeZone": "Asia/Kolkata",
                "lastAttemptTime": "",
                "status": {"code": 7, "message": "delivery rejected"},
                "httpTarget": {
                    "uri": scheduler_inventory.scheduler_uri(
                        inventory["production_project"],
                        inventory["location"],
                        "caseops-legal-update-sync",
                    ),
                    "oauthToken": {"serviceAccountEmail": inventory["invoker_service_account"]},
                },
            }
        if "/executions?pageSize=1" in url:
            return {
                "executions": [
                    {
                        "name": "projects/p/locations/r/jobs/j/executions/execution-failed",
                        "conditions": [{"type": "Completed", "state": "CONDITION_FAILED"}],
                        "failedCount": 1,
                    }
                ]
            }
        if ":getIamPolicy" in url:
            return {
                "bindings": [
                    {
                        "role": "roles/run.invoker",
                        "members": [f"serviceAccount:{inventory['invoker_service_account']}"],
                    }
                ]
            }
        return _v2_run_job_payload(inventory["jobs"][0], image=expected_image)

    monkeypatch.setattr(scheduler_inventory, "run_gcloud", lambda *_a, **_k: "test-token")
    monkeypatch.setattr(scheduler_inventory, "_gcp_rest_request", fake_rest)
    errors, summary = scheduler_inventory.inspect_live(
        inventory,
        project=inventory["production_project"],
        region=inventory["location"],
        expected_image=expected_image,
        audit_attempts=True,
    )

    assert "caseops-legal-update-sync-midnight: natural_or_canary_attempt drift" in errors
    assert "caseops-legal-update-sync-midnight: scheduler_delivery drift" in errors
    assert summary["jobs"][0]["latest_execution"]["outcome"] == "failed"


def test_attempt_audit_does_not_require_delivery_for_paused_scheduler(monkeypatch) -> None:
    inventory = scheduler_inventory.load_inventory(INVENTORY_PATH)
    authority_job = next(
        job
        for job in inventory["jobs"]
        if job["run_job_name"] == "caseops-extract-authority-metadata"
    )
    inventory["jobs"] = [authority_job]
    expected_image = "registry.example/caseops-api@sha256:" + "c" * 64

    def fake_rest(method, url, *, access_token, **_kwargs):
        assert method == "GET" and access_token == "test-token"
        if "cloudscheduler.googleapis.com/v1/" in url:
            return {
                "state": "PAUSED",
                "schedule": authority_job["schedule"],
                "timeZone": authority_job["time_zone"],
                "lastAttemptTime": "",
                "status": {"code": -1, "message": "paused"},
                "httpTarget": {
                    "uri": scheduler_inventory.scheduler_uri(
                        inventory["production_project"],
                        inventory["location"],
                        authority_job["run_job_name"],
                    ),
                    "oauthToken": {"serviceAccountEmail": inventory["invoker_service_account"]},
                },
            }
        if "/executions?pageSize=1" in url:
            return {
                "executions": [
                    {
                        "name": "projects/p/locations/r/jobs/j/executions/authority-last-execution",
                        "conditions": [{"type": "Completed", "state": "CONDITION_FAILED"}],
                        "failedCount": 1,
                    }
                ]
            }
        if ":getIamPolicy" in url:
            return {
                "bindings": [
                    {
                        "role": "roles/run.invoker",
                        "members": [f"serviceAccount:{inventory['invoker_service_account']}"],
                    }
                ]
            }
        return _v2_run_job_payload(
            authority_job,
            image=expected_image,
            omit_zero_retries=True,
            cpu_override="2000m",
        )

    monkeypatch.setattr(scheduler_inventory, "run_gcloud", lambda *_a, **_k: "test-token")
    monkeypatch.setattr(scheduler_inventory, "_gcp_rest_request", fake_rest)
    errors, summary = scheduler_inventory.inspect_live(
        inventory,
        project=inventory["production_project"],
        region=inventory["location"],
        expected_image=expected_image,
        audit_attempts=True,
    )

    assert errors == []
    job_summary = summary["jobs"][0]
    assert job_summary["scheduler_delivery"] == "not_required_paused"
    assert job_summary["latest_execution"]["name"] == "authority-last-execution"
    assert job_summary["latest_execution"]["outcome"] == "failed"


def test_parallel_rest_reconcile_and_inspect_reuse_single_token_and_execute_concurrently(
    monkeypatch,
) -> None:
    inventory = scheduler_inventory.load_inventory(INVENTORY_PATH)
    inventory["jobs"] = inventory["jobs"][:4]
    inventory["legacy_schedulers_to_pause"] = ["caseops-case-tracking-poll-midnight"]
    expected_image = "registry.example/caseops-api@sha256:" + "a" * 64
    jobs_by_run = {job["run_job_name"]: job for job in inventory["jobs"]}
    jobs_by_sched = {job["scheduler_name"]: job for job in inventory["jobs"]}

    reconcile_barrier = threading.Barrier(4, timeout=5)
    inspect_barrier = threading.Barrier(4, timeout=5)
    token_calls: list[list[str]] = []
    paused_legacy: list[str] = []

    def fake_gcloud(arguments, **_kwargs):
        token_calls.append(arguments)
        return "ya29.cached-once-token"

    def fake_rest(method, url, *, access_token, payload=None, allow_not_found=False, **_kwargs):
        assert access_token == "ya29.cached-once-token"
        if method == "PATCH" and "run.googleapis.com/v2/" in url:
            reconcile_barrier.wait()
            return {"done": True}
        if method == "GET" and ":getIamPolicy" in url:
            run_name = url.split("/jobs/", 1)[1].split(":", 1)[0]
            job = jobs_by_run[run_name]
            members = [
                f"serviceAccount:{inventory['invoker_service_account']}",
                *(
                    f"serviceAccount:{acc}"
                    for acc in job.get("additional_invoker_service_accounts", [])
                ),
            ]
            return {"bindings": [{"role": "roles/run.invoker", "members": members}]}
        if method == "GET" and "run.googleapis.com/v2/" in url:
            run_name = url.rsplit("/", 1)[-1]
            if not allow_not_found:
                inspect_barrier.wait()
            return _v2_run_job_payload(
                jobs_by_run[run_name], image=expected_image, omit_zero_retries=True
            )
        if method == "POST" and url.endswith(":pause"):
            paused_legacy.append(url.rsplit("/", 1)[-1].split(":", 1)[0])
            return {"state": "PAUSED"}
        if "cloudscheduler.googleapis.com/v1/" in url:
            sched_name = url.split("?", 1)[0].rsplit("/", 1)[-1]
            if sched_name in jobs_by_sched:
                job = jobs_by_sched[sched_name]
                return {
                    "state": job["desired_state"],
                    "schedule": job["schedule"],
                    "timeZone": job["time_zone"],
                    "httpTarget": {
                        "uri": scheduler_inventory.scheduler_uri(
                            inventory["production_project"],
                            inventory["location"],
                            job["run_job_name"],
                        ),
                        "oauthToken": {
                            "serviceAccountEmail": inventory["invoker_service_account"]
                        },
                    },
                }
            return {"state": "ENABLED"}
        raise AssertionError((method, url))

    monkeypatch.setattr(scheduler_inventory, "run_gcloud", fake_gcloud)
    monkeypatch.setattr(scheduler_inventory, "_gcp_rest_request", fake_rest)

    scheduler_inventory.reconcile(
        inventory,
        project=inventory["production_project"],
        region=inventory["location"],
        image=expected_image,
    )
    errors, summary = scheduler_inventory.inspect_live(
        inventory,
        project=inventory["production_project"],
        region=inventory["location"],
        expected_image=expected_image,
    )

    assert token_calls == [["auth", "print-access-token"]]
    assert paused_legacy == ["caseops-case-tracking-poll-midnight"]
    assert errors == []
    assert [row["run_job"] for row in summary["jobs"]] == [
        job["run_job_name"] for job in inventory["jobs"]
    ]


def test_parallel_reconcile_propagates_failure_and_never_pauses_legacy(monkeypatch) -> None:
    inventory = scheduler_inventory.load_inventory(INVENTORY_PATH)
    inventory["jobs"] = inventory["jobs"][:4]
    inventory["legacy_schedulers_to_pause"] = ["caseops-case-tracking-poll-midnight"]
    failing_job = inventory["jobs"][2]["run_job_name"]
    paused_legacy: list[str] = []

    def fake_rest(method, url, *, access_token, payload=None, allow_not_found=False, **_kwargs):
        if method == "POST" and url.endswith(":pause"):
            paused_legacy.append(url)
            return {"state": "PAUSED"}
        if method == "PATCH" and f"/jobs/{failing_job}" in url:
            return {"done": True, "error": {"code": 13, "message": "internal error"}}
        if method == "GET" and ":getIamPolicy" in url:
            return {
                "bindings": [
                    {
                        "role": "roles/run.invoker",
                        "members": [f"serviceAccount:{inventory['invoker_service_account']}"],
                    }
                ]
            }
        if method == "GET" and "run.googleapis.com/v2/" in url:
            return {"name": "existing"}
        if method == "PATCH" and "run.googleapis.com/v2/" in url:
            return {"done": True}
        if "cloudscheduler.googleapis.com/v1/" in url:
            return {"state": "ENABLED"}
        raise AssertionError((method, url))

    monkeypatch.setattr(scheduler_inventory, "run_gcloud", lambda *_a, **_k: "test-token")
    monkeypatch.setattr(scheduler_inventory, "_gcp_rest_request", fake_rest)

    with pytest.raises(scheduler_inventory.InventoryError, match="Cloud Run job operation failed"):
        scheduler_inventory.reconcile(
            inventory,
            project=inventory["production_project"],
            region=inventory["location"],
            image="registry.example/caseops-api@sha256:" + "a" * 64,
        )

    assert paused_legacy == []


def test_gcp_rest_request_redacts_bearer_token_and_forbids_redirects(monkeypatch) -> None:
    secret = "ya29.super-secret-token-value-12345"
    captured: list = []

    class Opener:
        def open(self, req, timeout):
            assert req.get_header("Authorization") == f"Bearer {secret}"
            raise urllib_error.HTTPError(
                req.full_url,
                403,
                "Forbidden",
                {},
                io.BytesIO(f"denied for Bearer {secret}".encode()),
            )

    def build(*handlers):
        captured.extend(handlers)
        return Opener()

    monkeypatch.setattr(scheduler_inventory.urllib_request, "build_opener", build)
    with pytest.raises(scheduler_inventory.InventoryError) as exc_info:
        scheduler_inventory._gcp_rest_request(
            "POST",
            "https://run.googleapis.com/v2/projects/p/locations/r/jobs/j:setIamPolicy",
            access_token=secret,
            payload={"policy": {}},
        )
    assert "HTTP 403" in str(exc_info.value)
    assert secret not in str(exc_info.value)
    assert "ya29." not in str(exc_info.value)
    assert isinstance(captured[0], scheduler_inventory.urllib_request.ProxyHandler)
    assert captured[0].proxies == {}
    with pytest.raises(scheduler_inventory.InventoryError, match="redirect is forbidden"):
        captured[1].redirect_request(None, None, 302, "", {}, "https://attacker.invalid")


def test_extract_run_job_contract_rejects_cross_project_secret_and_unmounted_sql() -> None:
    inventory = scheduler_inventory.load_inventory(INVENTORY_PATH)
    job = inventory["jobs"][0]
    project = inventory["production_project"]
    payload = _v2_run_job_payload(job, image="registry.example/api@sha256:" + "a" * 64)
    # Cross-project secret must never be normalized away.
    for row in payload["template"]["template"]["containers"][0]["env"]:
        if row["name"] == "CASEOPS_DATABASE_URL":
            row["valueSource"]["secretKeyRef"]["secret"] = (
                "projects/other-project/secrets/caseops-database-url"
            )
    # Removing the /cloudsql volumeMount must clear reported Cloud SQL attachment.
    payload["template"]["template"]["containers"][0]["volumeMounts"] = []

    contract = scheduler_inventory._extract_run_job_contract(payload, project=project)
    assert (
        contract["secrets"]["CASEOPS_DATABASE_URL"]
        == "projects/other-project/secrets/caseops-database-url:latest"
    )
    assert contract["cloud_sql_instances"] == ""


RETIRED_OPENAI_MODELS = frozenset(
    {"gpt-5", "gpt-5-mini", "gpt-5-nano", "gpt-5-pro", "o3", "o3-pro"}
)


def test_scheduler_inventory_never_configures_retired_openai_models() -> None:
    inventory = scheduler_inventory.load_inventory(INVENTORY_PATH)
    for job in inventory["jobs"]:
        env = job.get("bootstrap", {}).get("environment", {})
        for key, value in env.items():
            if "LLM_MODEL" in key:
                assert value not in RETIRED_OPENAI_MODELS, (
                    f"{job['run_job_name']} sets {key}={value!r} (retired OpenAI model)"
                )


def test_apply_whatsapp_delivery_overlay_targets_only_four_alert_jobs() -> None:
    base = scheduler_inventory.load_inventory(INVENTORY_PATH)
    overlaid = scheduler_inventory.apply_whatsapp_delivery_overlay(base)
    overlaid_with_otp = scheduler_inventory.apply_whatsapp_delivery_overlay(
        base, include_otp_template=True
    )

    assert scheduler_inventory.validate_inventory(overlaid) == []
    assert scheduler_inventory.validate_inventory(overlaid_with_otp) == []

    expected_jobs = {
        "caseops-reminders-job",
        "caseops-instant-causelist-sync",
        "caseops-instant-causelist-sync-courthours",
        "caseops-display-board-poll",
    }
    for base_job, wa_job, otp_job in zip(
        base["jobs"], overlaid["jobs"], overlaid_with_otp["jobs"], strict=True
    ):
        name = base_job["run_job_name"]
        if name in expected_jobs:
            assert "CASEOPS_WHATSAPP_ACCESS_TOKEN" not in base_job["bootstrap"]["secrets"]
            assert wa_job["bootstrap"]["secrets"]["CASEOPS_WHATSAPP_ACCESS_TOKEN"] == (
                "caseops-whatsapp-access-token:latest"
            )
            assert wa_job["bootstrap"]["secrets"]["CASEOPS_WHATSAPP_APP_SECRET"] == (
                "caseops-whatsapp-app-secret:latest"
            )
            assert wa_job["bootstrap"]["secrets"]["CASEOPS_WHATSAPP_WEBHOOK_VERIFY_TOKEN"] == (
                "caseops-whatsapp-webhook-verify-token:latest"
            )
            assert wa_job["bootstrap"]["secrets"]["CASEOPS_WHATSAPP_PHONE_NUMBER_ID"] == (
                "caseops-whatsapp-phone-number-id:latest"
            )
            assert wa_job["bootstrap"]["secrets"]["CASEOPS_WHATSAPP_BUSINESS_PHONE_E164"] == (
                "caseops-whatsapp-business-phone:latest"
            )
            assert wa_job["bootstrap"]["environment"]["CASEOPS_WHATSAPP_ENABLED"] == "true"
            assert (
                wa_job["bootstrap"]["environment"]["CASEOPS_WHATSAPP_HEARING_TEMPLATE_NAME"]
                == "caseops_hearing_reminder"
            )
            assert (
                wa_job["bootstrap"]["environment"]["CASEOPS_WHATSAPP_ALERT_TEMPLATE_NAME"]
                == "caseops_alert"
            )
            assert "CASEOPS_WHATSAPP_OTP_TEMPLATE_NAME" not in wa_job["bootstrap"]["environment"]
            assert (
                otp_job["bootstrap"]["environment"]["CASEOPS_WHATSAPP_OTP_TEMPLATE_NAME"]
                == "caseops_otp"
            )
        else:
            assert wa_job == base_job
            assert otp_job == base_job


def test_billing_reconcile_job_pins_production_public_urls() -> None:
    inventory = scheduler_inventory.load_inventory(INVENTORY_PATH)
    billing_job = next(
        job for job in inventory["jobs"] if job["run_job_name"] == "caseops-billing-reconcile"
    )
    assert billing_job["scheduler_name"] == "caseops-billing-reconcile-4h"
    env = billing_job["bootstrap"]["environment"]
    assert env["CASEOPS_PUBLIC_APP_URL"] == "https://caseops.ai"
    assert env["CASEOPS_PUBLIC_API_URL"] == "https://api.caseops.ai"


def test_apply_pine_labs_billing_overlay_targets_only_billing_reconcile_job() -> None:
    base = scheduler_inventory.load_inventory(INVENTORY_PATH)
    overlaid = scheduler_inventory.apply_pine_labs_billing_overlay(base)

    assert scheduler_inventory.validate_inventory(overlaid) == []

    for base_job, pl_job in zip(base["jobs"], overlaid["jobs"], strict=True):
        name = base_job["run_job_name"]
        if name == "caseops-billing-reconcile":
            for key in scheduler_inventory.PINE_LABS_BILLING_SECRETS:
                assert key not in base_job["bootstrap"]["secrets"]
            for key in scheduler_inventory.PINE_LABS_BILLING_ENV:
                assert key not in base_job["bootstrap"]["environment"]

            secrets = pl_job["bootstrap"]["secrets"]
            assert secrets["CASEOPS_DATABASE_URL"] == "caseops-database-url:latest"
            assert secrets["CASEOPS_AUTH_SECRET"] == "caseops-auth-secret:latest"
            assert secrets["CASEOPS_SENDGRID_API_KEY"] == "caseops-sendgrid-api-key:latest"
            assert secrets["CASEOPS_PINE_LABS_MERCHANT_ID"] == (
                "caseops-pine-labs-merchant-id:latest"
            )
            assert secrets["CASEOPS_PINE_LABS_CLIENT_ID"] == (
                "caseops-pine-labs-client-id:latest"
            )
            assert secrets["CASEOPS_PINE_LABS_CLIENT_SECRET"] == (
                "caseops-pine-labs-client-secret:latest"
            )
            assert secrets["CASEOPS_PINE_LABS_WEBHOOK_SECRET"] == (
                "caseops-pine-labs-webhook-secret:latest"
            )

            env = pl_job["bootstrap"]["environment"]
            assert env["CASEOPS_PUBLIC_APP_URL"] == "https://caseops.ai"
            assert env["CASEOPS_PUBLIC_API_URL"] == "https://api.caseops.ai"
            assert env["CASEOPS_PINE_LABS_ENV"] == "production"
            assert env["CASEOPS_PINE_LABS_API_BASE_URL"] == "https://api.pluralpay.in"
            assert env["CASEOPS_PINE_LABS_LIVE_CHECKOUT_ENABLED"] == "true"
            assert env["CASEOPS_PINE_LABS_SUBSCRIPTIONS_ENABLED"] == "true"
            assert env["CASEOPS_PINE_LABS_PAYMENT_LINKS_ENABLED"] == "true"
            assert env["CASEOPS_PINE_LABS_PAYMENT_ORDER_PATH"] == "/api/checkout/v1/orders"
            assert env["CASEOPS_PINE_LABS_PAYMENT_LINK_PATH"] == "/api/pay/v1/paymentlink"
            assert env["CASEOPS_PINE_LABS_SETTLEMENT_PATH"] == "/api/settlements/v1/list"
        else:
            assert pl_job == base_job


@pytest.mark.parametrize("command", ["validate", "quiesce", "resume"])
def test_enable_pine_labs_billing_flag_rejected_for_non_reconcile_commands(
    command: str,
    capsys: pytest.CaptureFixture[str],
) -> None:
    rc = scheduler_inventory.main(
        [
            command,
            "--inventory",
            str(INVENTORY_PATH),
            "--enable-pine-labs-billing",
        ]
    )
    captured = capsys.readouterr()
    assert rc == 1
    assert (
        "--enable-pine-labs-billing is valid only for reconcile, verify, or audit"
        in captured.err
    )


@pytest.mark.parametrize("command", ["reconcile", "verify", "audit"])
def test_enable_pine_labs_billing_flag_applies_overlay_for_reconcile_verify_audit(
    command: str,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    image = (
        "asia-south1-docker.pkg.dev/perfect-period-305406/caseops-images/"
        "caseops-api@sha256:" + ("a" * 64)
    )
    seen_reconcile: list[dict] = []
    seen_inspect: list[dict] = []

    def fake_reconcile(
        inventory: dict, *, project: str, region: str, image: str
    ) -> None:
        seen_reconcile.append(inventory)

    def fake_inspect_live(
        inventory: dict,
        *,
        project: str,
        region: str,
        expected_image: str,
        audit_attempts: bool = False,
    ) -> tuple[list[str], dict]:
        seen_inspect.append(inventory)
        return [], {"command": command, "audit_attempts": audit_attempts}

    monkeypatch.setattr(scheduler_inventory, "reconcile", fake_reconcile)
    monkeypatch.setattr(scheduler_inventory, "inspect_live", fake_inspect_live)

    rc = scheduler_inventory.main(
        [
            command,
            "--inventory",
            str(INVENTORY_PATH),
            "--image",
            image,
            "--enable-pine-labs-billing",
        ]
    )
    captured = capsys.readouterr()
    assert rc == 0, captured.err

    assert len(seen_inspect) == 1
    if command == "reconcile":
        assert len(seen_reconcile) == 1
        inventories = [seen_reconcile[0], seen_inspect[0]]
    else:
        assert seen_reconcile == []
        inventories = [seen_inspect[0]]

    for inv in inventories:
        billing_job = next(
            job for job in inv["jobs"] if job["run_job_name"] == "caseops-billing-reconcile"
        )
        for key, value in scheduler_inventory.PINE_LABS_BILLING_SECRETS.items():
            assert billing_job["bootstrap"]["secrets"][key] == value
        for key, value in scheduler_inventory.PINE_LABS_BILLING_ENV.items():
            assert billing_job["bootstrap"]["environment"][key] == value
        other_jobs = [
            job for job in inv["jobs"] if job["run_job_name"] != "caseops-billing-reconcile"
        ]
        assert all(
            "CASEOPS_PINE_LABS_MERCHANT_ID" not in job["bootstrap"]["secrets"]
            for job in other_jobs
        )


