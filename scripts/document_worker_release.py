#!/usr/bin/env python3
"""Fence queue admission and prove legacy executor quiescence before activation."""

from __future__ import annotations

import argparse
import copy
import json
import re
import sys
import time
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from urllib import parse as urllib_parse

import scheduler_inventory as inventory
from worker_stop_evidence import RETENTION, prove_stopped

SERVICE = "caseops-api"
JOB = "caseops-document-processing"
SCHEDULER = "caseops-document-processing-cadence"
PROTOCOL = "CASEOPS_DOCUMENT_WORKER_ADMISSION_PROTOCOL_VERSION"
ADMISSION = "CASEOPS_DOCUMENT_WORKER_ADMISSION_ENABLED"
REVISION = re.compile(r"caseops-api-[a-z0-9-]{1,63}")
MAX_REVISIONS = 1000
_REGION_NAME = re.compile(r"^[a-z0-9-]+$")
_RESOURCE_NAME = re.compile(r"^[A-Za-z0-9._-]+$")
_REVISION_LIST_PAGE_SIZE = 100
_REVISION_LIST_MAX_PAGES = 25
_REVISION_LIST_MAX_RESPONSE_BYTES = 16 * 1024 * 1024


@dataclass(frozen=True)
class Executor:
    job: str
    scheduler: str
    protocol: str
    admission: str
    command: str
    args: tuple[str, ...]
    mode_key: str
    target_key: str
    region_key: str


DOCUMENT = Executor(
    JOB, SCHEDULER, PROTOCOL, ADMISSION, "caseops-document-worker",
    ("--documents-only", "--once", "--batch-size=5", "--skip-migrations"),
    "CASEOPS_DOCUMENT_PROCESSING_DISPATCH_MODE", "CASEOPS_DOCUMENT_PROCESSING_RUN_JOB",
    "CASEOPS_DOCUMENT_PROCESSING_RUN_REGION",
)
COURT = Executor(
    "caseops-court-sync", "caseops-court-sync-cadence",
    "CASEOPS_COURT_SYNC_WORKER_ADMISSION_PROTOCOL_VERSION",
    "CASEOPS_COURT_SYNC_WORKER_ADMISSION_ENABLED", "caseops-court-sync-worker",
    ("--once", "--batch-size=3", "--skip-migrations"), "CASEOPS_COURT_SYNC_DISPATCH_MODE",
    "CASEOPS_COURT_SYNC_RUN_JOB", "CASEOPS_COURT_SYNC_RUN_REGION",
)
AI = Executor(
    "caseops-ai-jobs", "caseops-ai-jobs-cadence",
    "CASEOPS_AI_JOB_WORKER_ADMISSION_PROTOCOL_VERSION",
    "CASEOPS_AI_JOB_WORKER_ADMISSION_ENABLED", "caseops-ai-job-worker",
    ("--once", "--batch-size=3", "--skip-migrations"), "CASEOPS_AI_JOB_DISPATCH_MODE",
    "CASEOPS_AI_JOB_RUN_JOB", "CASEOPS_AI_JOB_RUN_REGION",
)
EXECUTORS = {"document": DOCUMENT, "court": COURT, "ai": AI}

# Settings the AI job reads for research retrieval and model calls. The API
# keeps them on its service and the job has its own copy in the scheduler
# inventory, so a change to one side alone would silently degrade the other: an
# unreranked or lexical-only answer, another model, other database timeouts.
AI_PARITY_VALUES = (
    "CASEOPS_RERANK_ENABLED",
    "CASEOPS_RERANK_BACKEND",
    "CASEOPS_EMBEDDING_PROVIDER",
    "CASEOPS_EMBEDDING_MODEL",
    "CASEOPS_EMBEDDING_DIMENSIONS",
    "CASEOPS_LLM_PROVIDER",
    "CASEOPS_LLM_MODEL",
    "CASEOPS_LLM_MODEL_RECOMMENDATIONS",
    "CASEOPS_LLM_MAX_OUTPUT_TOKENS_RECOMMENDATIONS",
    "CASEOPS_LLM_GEMINI_PROJECT",
    "CASEOPS_LLM_GEMINI_LOCATION",
    "CASEOPS_DB_STATEMENT_TIMEOUT_MS",
    "CASEOPS_DB_LOCK_TIMEOUT_MS",
    "CASEOPS_DB_IDLE_TRANSACTION_TIMEOUT_MS",
    "CASEOPS_PAID_PROVIDER_BLOCKED_COMPANY_SLUGS",
    "CASEOPS_STATUTE_SEMANTIC_RETRIEVAL_ENABLED",
)
# Secret-backed: both sides must carry the same keys (values are never read here).
AI_PARITY_SECRETS = (
    "CASEOPS_EMBEDDING_API_KEY",
    "CASEOPS_LLM_GEMINI_API_KEY",
    "CASEOPS_LLM_API_KEY",
)


def _require_ai_parity(api_env: dict, worker_env: dict) -> None:
    differing = [key for key in AI_PARITY_VALUES if api_env.get(key) != worker_env.get(key)]
    differing += [key for key in AI_PARITY_SECRETS if (key in api_env) != (key in worker_env)]
    if differing:
        raise inventory.InventoryError(
            "AI job research settings differ from the API revision: " + ", ".join(differing)
        )


def _validate_rest_segment(value: str, label: str, pattern: re.Pattern[str]) -> str:
    if not isinstance(value, str) or not pattern.fullmatch(value):
        raise inventory.InventoryError(f"invalid {label} for Cloud Run REST call")
    return value


def _rest_list_revisions(
    *,
    project: str,
    region: str,
    service: str,
    max_items: int,
    timeout: float,
) -> list[dict]:
    _validate_rest_segment(region, "region", _REGION_NAME)
    _validate_rest_segment(project, "project", _RESOURCE_NAME)
    _validate_rest_segment(service, "service", _RESOURCE_NAME)
    project_q = urllib_parse.quote(project, safe="")
    base_url = (
        f"https://{region}-run.googleapis.com/apis/serving.knative.dev/v1"
        f"/namespaces/{project_q}/revisions"
    )
    access_token = inventory.get_access_token(timeout=timeout)
    items: list[dict] = []
    seen_tokens: set[str] = set()
    continue_token: str | None = None
    for _ in range(_REVISION_LIST_MAX_PAGES):
        remaining = max_items - len(items)
        if remaining <= 0:
            break
        params = {
            "labelSelector": f"serving.knative.dev/service={service}",
            "limit": str(min(_REVISION_LIST_PAGE_SIZE, remaining)),
        }
        if continue_token:
            params["continue"] = continue_token
        url = f"{base_url}?{urllib_parse.urlencode(params)}"
        page = inventory._gcp_rest_request(
            "GET",
            url,
            access_token=access_token,
            timeout=timeout,
            max_response_bytes=_REVISION_LIST_MAX_RESPONSE_BYTES,
        )
        if not isinstance(page, dict):
            raise inventory.InventoryError("Cloud Run revision list returned invalid envelope")
        raw_items = page.get("items")
        if raw_items is None:
            raw_items = []
        if not isinstance(raw_items, list) or any(
            not isinstance(row, dict) for row in raw_items
        ):
            raise inventory.InventoryError("Cloud Run revision list returned invalid items")
        items.extend(raw_items)
        if len(items) >= max_items:
            break
        metadata = page.get("metadata")
        next_token = metadata.get("continue") if isinstance(metadata, dict) else None
        if not next_token:
            return items
        if not isinstance(next_token, str) or next_token in seen_tokens:
            raise inventory.InventoryError("Cloud Run revision list pagination token is invalid")
        seen_tokens.add(next_token)
        continue_token = next_token
    else:
        raise inventory.InventoryError("Cloud Run revision list pagination exceeded its bound")
    return items


def _call_run_v1_rest(
    arguments: list[str], *, project: str, region: str, timeout: float
) -> tuple[bool, object]:
    """Fast-path read-only Cloud Run v1 describes/lists over HTTPS REST."""
    if not _REGION_NAME.fullmatch(region) or not _RESOURCE_NAME.fullmatch(project):
        return False, None
    project_q = urllib_parse.quote(project, safe="")
    if (
        len(arguments) == 5
        and arguments[:3] == ["run", "services", "describe"]
        and arguments[4] == "--format=json"
    ):
        service = _validate_rest_segment(arguments[3], "service", _RESOURCE_NAME)
        url = (
            f"https://{region}-run.googleapis.com/apis/serving.knative.dev/v1"
            f"/namespaces/{project_q}/services/{urllib_parse.quote(service, safe='')}"
        )
        token = inventory.get_access_token(timeout=timeout)
        return True, inventory._gcp_rest_request("GET", url, access_token=token, timeout=timeout)
    if (
        len(arguments) == 5
        and arguments[:3] == ["run", "revisions", "describe"]
        and arguments[4] == "--format=json"
    ):
        revision = _validate_rest_segment(arguments[3], "revision", _RESOURCE_NAME)
        url = (
            f"https://{region}-run.googleapis.com/apis/serving.knative.dev/v1"
            f"/namespaces/{project_q}/revisions/{urllib_parse.quote(revision, safe='')}"
        )
        token = inventory.get_access_token(timeout=timeout)
        return True, inventory._gcp_rest_request("GET", url, access_token=token, timeout=timeout)
    if arguments[:3] == ["run", "revisions", "list"] and "--filter" not in arguments:
        service = None
        max_items = MAX_REVISIONS + 1
        idx = 3
        while idx < len(arguments):
            arg = arguments[idx]
            if arg == "--service" and idx + 1 < len(arguments):
                service = arguments[idx + 1]
                idx += 2
            elif arg.startswith("--service="):
                service = arg.split("=", 1)[1]
                idx += 1
            elif arg.startswith("--limit="):
                raw_limit = arg.split("=", 1)[1]
                if not raw_limit.isdecimal() or int(raw_limit) < 1:
                    return False, None
                max_items = int(raw_limit)
                idx += 1
            elif arg.startswith("--format=json"):
                idx += 1
            else:
                return False, None
        if service:
            return True, _rest_list_revisions(
                project=project,
                region=region,
                service=service,
                max_items=max_items,
                timeout=timeout,
            )
    if (
        len(arguments) == 5
        and arguments[:3] == ["run", "jobs", "describe"]
        and arguments[4] == "--format=json"
    ):
        job = _validate_rest_segment(arguments[3], "job", _RESOURCE_NAME)
        url = (
            f"https://{region}-run.googleapis.com/apis/run.googleapis.com/v1"
            f"/namespaces/{project_q}/jobs/{urllib_parse.quote(job, safe='')}"
        )
        token = inventory.get_access_token(timeout=timeout)
        return True, inventory._gcp_rest_request("GET", url, access_token=token, timeout=timeout)
    if (
        len(arguments) == 6
        and arguments[:4] == ["run", "jobs", "executions", "describe"]
        and arguments[5] == "--format=json"
    ):
        execution = _validate_rest_segment(arguments[4], "execution", _RESOURCE_NAME)
        url = (
            f"https://{region}-run.googleapis.com/apis/run.googleapis.com/v1"
            f"/namespaces/{project_q}/executions/{urllib_parse.quote(execution, safe='')}"
        )
        token = inventory.get_access_token(timeout=timeout)
        return True, inventory._gcp_rest_request("GET", url, access_token=token, timeout=timeout)
    return False, None


def _call(arguments: list[str], *, project: str, region: str, json_result=True, timeout=90):
    if json_result:
        handled, result = _call_run_v1_rest(
            arguments, project=project, region=region, timeout=timeout
        )
        if handled:
            return result
    return inventory.run_gcloud(
        [*arguments, "--project", project, "--region", region],
        expect_json=json_result,
        timeout=timeout,
    )


def _env(container: dict) -> dict:
    rows = container.get("env", [])
    if not isinstance(rows, list) or any(not isinstance(row, dict) for row in rows):
        raise inventory.InventoryError("invalid executor environment")
    names = [row.get("name") for row in rows]
    if len(names) != len(set(names)):
        raise inventory.InventoryError("duplicate executor environment keys")
    return {row.get("name"): row.get("value") for row in rows}


def _service(*, project: str, region: str) -> tuple[str, dict]:
    payload = _call(
        ["run", "services", "describe", SERVICE, "--format=json"],
        project=project,
        region=region,
    )
    status = payload.get("status", {})
    traffic = status.get("traffic", [])
    desired = payload.get("spec", {}).get("traffic", [])
    annotations = payload.get("metadata", {}).get("annotations", {})
    revision = status.get("latestReadyRevisionName", "")
    if (
        not REVISION.fullmatch(revision)
        or status.get("latestCreatedRevisionName") != revision
    ):
        raise inventory.InventoryError("API latest revision is not ready")
    if (
        len(traffic) != 1
        or traffic[0].get("revisionName") != revision
        or traffic[0].get("percent") != 100
        or traffic[0].get("latestRevision") is not True
        or traffic[0].get("tag")
        or not isinstance(desired, list)
        or len(desired) != 1
        or not isinstance(desired[0], dict)
        or desired[0].get("latestRevision") is not True
        or desired[0].get("percent") != 100
        or desired[0].get("revisionName")
        or desired[0].get("tag")
    ):
        raise inventory.InventoryError(
            "API must have untagged latest-only 100% traffic"
        )
    if (
        not isinstance(annotations, dict)
        or annotations.get("run.googleapis.com/scalingMode", "automatic") != "automatic"
    ):
        raise inventory.InventoryError("API service must use automatic scaling")
    conditions = {
        row.get("type"): row.get("status") for row in status.get("conditions", [])
    }
    if any(
        conditions.get(name) != "True"
        for name in ("Ready", "RoutesReady", "ConfigurationsReady")
    ):
        raise inventory.InventoryError("API service is not healthy")
    return revision, payload


def _revision(name: str, *, project: str, region: str) -> tuple[str, dict]:
    if not REVISION.fullmatch(name):
        raise inventory.InventoryError("invalid captured API revision")
    payload = _call(
        ["run", "revisions", "describe", name, "--format=json"],
        project=project,
        region=region,
    )
    metadata = payload.get("metadata", {})
    containers = payload.get("spec", {}).get("containers", [])
    if (
        metadata.get("name") != name
        or metadata.get("labels", {}).get("serving.knative.dev/service") != SERVICE
        or not containers
        or not inventory.DIGEST_IMAGE.fullmatch(containers[0].get("image", ""))
    ):
        raise inventory.InventoryError("API revision identity/image is unverified")
    return containers[0]["image"], _env(containers[0])


def _retired_revision_inventory(
    current: str, *, project: str, region: str
) -> dict[str, dict]:
    rows = _call(
        [
            "run",
            "revisions",
            "list",
            "--service",
            SERVICE,
            f"--limit={MAX_REVISIONS + 1}",
            "--format=json(metadata.name,metadata.annotations,status.conditions,spec.timeoutSeconds)",
        ],
        project=project,
        region=region,
    )
    if not isinstance(rows, list) or not rows or len(rows) > MAX_REVISIONS:
        raise inventory.InventoryError(
            "API revision inventory is missing or exceeds its bound"
        )
    names: list[str] = []
    retired_revisions: dict[str, dict] = {}
    for row in rows:
        name = row.get("metadata", {}).get("name", "")
        if not REVISION.fullmatch(name) or name in names:
            raise inventory.InventoryError(
                "invalid or duplicate API revision inventory"
            )
        names.append(name)
        if name == current:
            continue
        active = [
            item
            for item in row.get("status", {}).get("conditions", [])
            if item.get("type") == "Active"
        ]
        if (
            len(active) != 1
            or active[0].get("status") != "False"
            or active[0].get("reason") != "Retired"
        ):
            raise inventory.InventoryError(
                "another API revision may execute legacy background work"
            )
        retired = active[0].get("lastTransitionTime")
        inventory._evidence_time(retired, "revision retirement")
        retired_revisions[name] = {
            "retired_at": retired,
            "timeout_seconds": row.get("spec", {}).get("timeoutSeconds"),
            "annotations": row.get("metadata", {}).get("annotations", {}),
        }
    if current not in names:
        raise inventory.InventoryError("serving API revision missing from inventory")
    return retired_revisions


def _older_retired_revisions(current: str, *, project: str, region: str) -> dict[str, str]:
    return {
        name: row["retired_at"] for name, row in _retired_revision_inventory(
            current, project=project, region=region
        ).items()
    }


def _stop_proof(
    revisions: dict[str, dict], *, project: str, region: str,
    native_required: str | None = None,
) -> dict[str, dict]:
    now = datetime.now(UTC)
    native: dict[str, str] = {}
    proof: dict[str, dict] = {}
    for name, row in revisions.items():
        retired = inventory._evidence_time(row["retired_at"], "revision retirement")
        if name == native_required or retired + timedelta(minutes=30) >= now - RETENTION:
            native[name] = row["retired_at"]
            continue
        timeout = row.get("timeout_seconds")
        annotations = row.get("annotations")
        if (
            type(timeout) is not int or not 1 <= timeout <= 3600
            or not isinstance(annotations, dict)
            or annotations.get("run.googleapis.com/cpu-throttling", "true") != "true"
            or annotations.get("run.googleapis.com/scalingMode", "automatic") != "automatic"
        ):
            raise inventory.InventoryError("historical runtime bounds are unverified")
        # No traffic, effective minimum or manual scaling can reactivate this
        # expired cohort. Autoscaling supplies operational retirement evidence,
        # not a physical execution deadline or fabricated missing metric zero.
        proof[name] = {
            "basis": "historical_autoscale_inference",
            "verdict": "operational_retirement_inference_not_physical_stop_proof",
            "retired_at": row["retired_at"], "checked_at": now.isoformat(),
            "request_timeout_seconds": timeout,
            "retirement_age_seconds": int((now - retired).total_seconds()),
            "routing": "untagged_unreferenced_retired", "minimum_allocation": 0,
            "source": "https://docs.cloud.google.com/run/docs/about-instance-autoscaling",
            "minimum_source": "https://docs.cloud.google.com/run/docs/configuring/min-instances",
            "limits": [
                "not_native_instance_measurement_or_physical_termination_proof",
                "does_not_release_prior_locks_or_cancel_already_issued_provider_work",
            ],
        }
    proof.update(prove_stopped(native, project=project, region=region))
    return proof


def _worker(*, project: str, region: str, executor: Executor = DOCUMENT) -> tuple[str, dict]:
    job = _call(
        ["run", "jobs", "describe", executor.job, "--format=json"],
        project=project,
        region=region,
    )
    containers = (
        job.get("spec", {})
        .get("template", {})
        .get("spec", {})
        .get("template", {})
        .get("spec", {})
        .get("containers", [])
    )
    if len(containers) != 1:
        raise inventory.InventoryError(
            "document worker container contract is unverified"
        )
    container = containers[0]
    env = _env(container)
    if (
        env.get(executor.protocol) != "1"
        or env.get(executor.admission) not in ("true", "false")
        or container.get("command") != [executor.command]
        or container.get("args") != list(executor.args)
        or not inventory.DIGEST_IMAGE.fullmatch(container.get("image", ""))
    ):
        raise inventory.InventoryError(
            "document worker does not prove admission protocol 1"
        )
    return container["image"], env


def _preflight_with_env(*, project: str, region: str, release_sha: str) -> tuple[dict, dict]:
    revision, _ = _service(project=project, region=region)
    image, env = _revision(revision, project=project, region=region)
    prior_sha = env.get("CASEOPS_RELEASE_SHA", "")
    if not inventory.RELEASE_SHA.fullmatch(prior_sha):
        raise inventory.InventoryError("captured API release SHA is unverified")
    older = _retired_revision_inventory(revision, project=project, region=region)
    older_stop_proof = _stop_proof(older, project=project, region=region)
    if _retired_revision_inventory(revision, project=project, region=region) != older:
        raise inventory.InventoryError("API retirement inventory changed during preflight")
    if _service(project=project, region=region)[0] != revision:
        raise inventory.InventoryError("API routing changed during preflight")
    return (
        {
            "schema_version": 1, "project": project, "region": region,
            "release_sha": release_sha, "prior_revision": revision,
            "prior_release_sha": prior_sha, "rollback_image": image,
            "older_retired_revisions": older, "older_instance_stop_proof": older_stop_proof,
        },
        env,
    )


def preflight(*, project: str, region: str, release_sha: str) -> dict:
    capture, _ = _preflight_with_env(
        project=project, region=region, release_sha=release_sha,
    )
    return capture


def _prepare_executor_read_only(
    executor: Executor, *, env: dict, project: str, region: str
) -> dict:
    job_exists = inventory.run_job_exists(executor.job, project=project, region=region)
    scheduler_exists = inventory.scheduler_exists(
        executor.scheduler, project=project, location=region
    )
    if job_exists != scheduler_exists:
        raise inventory.InventoryError("document job and scheduler existence disagree")
    prior_job_image = None
    if job_exists:
        prior_job_image, _ = _worker(project=project, region=region, executor=executor)
    elif env.get(executor.mode_key) == "cloud_run_job":
        raise inventory.InventoryError("independent API executor has no durable worker")
    return {"job_exists": job_exists, "prior_job_image": prior_job_image}


def _disable_executor_admission(
    executor: Executor, *, prior_job_image: str, project: str, region: str
) -> None:
    _call(
        [
            "run",
            "jobs",
            "update",
            executor.job,
            "--update-env-vars",
            f"{executor.admission}=false",
            "--quiet",
        ],
        project=project,
        region=region,
        json_result=False,
    )
    actual_image, actual_env = _worker(project=project, region=region, executor=executor)
    if actual_image != prior_job_image or actual_env.get(executor.admission) != "false":
        raise inventory.InventoryError(
            "document admission disablement was not verified"
        )


def _resolve_worker_names(worker_names: Sequence[str]) -> tuple[str, ...]:
    names = tuple(worker_names)
    if not names or len(names) != len(set(names)) or any(name not in EXECUTORS for name in names):
        raise inventory.InventoryError("invalid worker batch selection")
    return names


def prepare(
    *, project: str, region: str, release_sha: str, executor: Executor = DOCUMENT,
) -> dict:
    capture, env = _preflight_with_env(
        project=project, region=region, release_sha=release_sha,
    )
    checked = _prepare_executor_read_only(executor, env=env, project=project, region=region)
    if checked["job_exists"]:
        _disable_executor_admission(
            executor,
            prior_job_image=checked["prior_job_image"],
            project=project,
            region=region,
        )
    return {
        **capture,
        "executor": executor.job,
        "legacy_api_executor": env.get(executor.mode_key) != "cloud_run_job",
        "worker_preexisting": checked["job_exists"],
        "admission_disabled": True,
    }


def prepare_batch(
    *, project: str, region: str, release_sha: str, worker_names: Sequence[str],
) -> dict:
    names = _resolve_worker_names(worker_names)
    capture, env = _preflight_with_env(
        project=project, region=region, release_sha=release_sha,
    )
    # Validate every worker's existence and protocol contract before mutating any job.
    checked = {
        name: _prepare_executor_read_only(
            EXECUTORS[name], env=env, project=project, region=region,
        )
        for name in names
    }
    for name in names:
        item = checked[name]
        if item["job_exists"]:
            _disable_executor_admission(
                EXECUTORS[name],
                prior_job_image=item["prior_job_image"],
                project=project,
                region=region,
            )
    return {
        **capture,
        "batch_schema_version": 1,
        "workers": {
            name: {
                "executor": EXECUTORS[name].job,
                "legacy_api_executor": env.get(EXECUTORS[name].mode_key) != "cloud_run_job",
                "worker_preexisting": checked[name]["job_exists"],
                "admission_disabled": True,
            }
            for name in names
        },
    }


def activate(
    state: dict, *, project: str, region: str, release_sha: str, image: str,
    executor: Executor = DOCUMENT,
) -> dict:
    if (
        state.get("schema_version") != 1
        or state.get("executor") != executor.job
        or state.get("project") != project
        or state.get("region") != region
        or state.get("release_sha") != release_sha
        or state.get("admission_disabled") is not True
        or not inventory.DIGEST_IMAGE.fullmatch(state.get("rollback_image", ""))
    ):
        raise inventory.InventoryError("document release capture is invalid or stale")
    current, _ = _service(project=project, region=region)
    current_image, env = _revision(current, project=project, region=region)
    if (
        current_image != image
        or env.get("CASEOPS_RELEASE_SHA") != release_sha
        or env.get(executor.mode_key) != "cloud_run_job"
        or env.get(executor.target_key) != executor.job
        or env.get(executor.region_key) != region
        or env.get("CASEOPS_GCP_PROJECT_ID") != project
    ):
        raise inventory.InventoryError(
            "independent exact-release API executor is unverified"
        )
    worker_image, worker_env = _worker(project=project, region=region, executor=executor)
    if worker_image != image or worker_env.get(executor.admission) != "false":
        raise inventory.InventoryError(
            "replacement document worker is not disabled at the exact image"
        )
    if executor is AI:
        _require_ai_parity(env, worker_env)
    prior = state.get("prior_revision", "")
    if prior == current and state.get("legacy_api_executor") is True:
        raise inventory.InventoryError("captured legacy executor is still serving")
    if prior != current:
        prior_image, prior_env = _revision(prior, project=project, region=region)
        if prior_image != state["rollback_image"] or prior_env.get(
            "CASEOPS_RELEASE_SHA"
        ) != state.get("prior_release_sha"):
            raise inventory.InventoryError("legacy API revision changed since capture")
    retired = _retired_revision_inventory(current, project=project, region=region)
    # The captured serving revision always requires measured active/idle zeros,
    # even if an interrupted rollout is resumed after Monitoring retention.
    stop_proof = _stop_proof(
        retired, project=project, region=region, native_required=prior,
    )
    if _retired_revision_inventory(current, project=project, region=region) != retired:
        raise inventory.InventoryError(
            "API retirement inventory changed during stop verification"
        )
    if _service(project=project, region=region)[0] != current:
        raise inventory.InventoryError("API routing changed before document admission")
    try:
        _call(
            [
                "run",
                "jobs",
                "update",
                executor.job,
                "--update-env-vars",
                f"{executor.admission}=true",
                "--quiet",
            ],
            project=project,
            region=region,
            json_result=False,
        )
        actual_image, actual_env = _worker(project=project, region=region, executor=executor)
        if actual_image != image or actual_env.get(executor.admission) != "true":
            raise inventory.InventoryError("document admission readback failed")
    except inventory.InventoryError:
        _call(
            [
                "run",
                "jobs",
                "update",
                executor.job,
                "--update-env-vars",
                f"{executor.admission}=false",
                "--quiet",
            ],
            project=project,
            region=region,
            json_result=False,
        )
        raise
    return {
        **state,
        "serving_revision": current,
        "prior_revision_preserved": prior,
        "instance_stop_proof": stop_proof,
        "worker_image": image,
        "admission_enabled": True,
    }


def activate_batch(
    state: dict, *, project: str, region: str, release_sha: str, image: str,
    worker_names: Sequence[str],
) -> dict:
    names = _resolve_worker_names(worker_names)
    workers_state = state.get("workers")
    if (
        state.get("schema_version") != 1
        or state.get("batch_schema_version") != 1
        or state.get("project") != project
        or state.get("region") != region
        or state.get("release_sha") != release_sha
        or not inventory.DIGEST_IMAGE.fullmatch(state.get("rollback_image", ""))
        or not isinstance(workers_state, dict)
        or set(workers_state) != set(names)
    ):
        raise inventory.InventoryError("document release capture is invalid or stale")
    for name in names:
        row = workers_state.get(name)
        if (
            not isinstance(row, dict)
            or row.get("executor") != EXECUTORS[name].job
            or row.get("admission_disabled") is not True
        ):
            raise inventory.InventoryError("document release capture is invalid or stale")

    current, _ = _service(project=project, region=region)
    current_image, env = _revision(current, project=project, region=region)
    if (
        current_image != image
        or env.get("CASEOPS_RELEASE_SHA") != release_sha
        or env.get("CASEOPS_GCP_PROJECT_ID") != project
    ):
        raise inventory.InventoryError(
            "independent exact-release API executor is unverified"
        )

    prior = state.get("prior_revision", "")
    # Validate every worker's API wiring, exact-image contract, AI parity and legacy
    # state before running stop proof or mutating any worker.
    for name in names:
        executor = EXECUTORS[name]
        if (
            env.get(executor.mode_key) != "cloud_run_job"
            or env.get(executor.target_key) != executor.job
            or env.get(executor.region_key) != region
        ):
            raise inventory.InventoryError(
                "independent exact-release API executor is unverified"
            )
        worker_image, worker_env = _worker(project=project, region=region, executor=executor)
        if worker_image != image or worker_env.get(executor.admission) != "false":
            raise inventory.InventoryError(
                "replacement document worker is not disabled at the exact image"
            )
        if executor is AI:
            _require_ai_parity(env, worker_env)
        if prior == current and workers_state[name].get("legacy_api_executor") is True:
            raise inventory.InventoryError("captured legacy executor is still serving")

    if prior != current:
        prior_image, prior_env = _revision(prior, project=project, region=region)
        if prior_image != state["rollback_image"] or prior_env.get(
            "CASEOPS_RELEASE_SHA"
        ) != state.get("prior_release_sha"):
            raise inventory.InventoryError("legacy API revision changed since capture")

    retired = _retired_revision_inventory(current, project=project, region=region)
    stop_proof = _stop_proof(
        retired, project=project, region=region, native_required=prior,
    )
    if _retired_revision_inventory(current, project=project, region=region) != retired:
        raise inventory.InventoryError(
            "API retirement inventory changed during stop verification"
        )
    if _service(project=project, region=region)[0] != current:
        raise inventory.InventoryError("API routing changed before document admission")

    attempted: list[Executor] = []
    try:
        for name in names:
            executor = EXECUTORS[name]
            attempted.append(executor)
            _call(
                [
                    "run",
                    "jobs",
                    "update",
                    executor.job,
                    "--update-env-vars",
                    f"{executor.admission}=true",
                    "--quiet",
                ],
                project=project,
                region=region,
                json_result=False,
            )
            actual_image, actual_env = _worker(project=project, region=region, executor=executor)
            if actual_image != image or actual_env.get(executor.admission) != "true":
                raise inventory.InventoryError("document admission readback failed")
    except inventory.InventoryError:
        for rollback_executor in reversed(attempted):
            try:
                _call(
                    [
                        "run",
                        "jobs",
                        "update",
                        rollback_executor.job,
                        "--update-env-vars",
                        f"{rollback_executor.admission}=false",
                        "--quiet",
                    ],
                    project=project,
                    region=region,
                    json_result=False,
                )
            except inventory.InventoryError as rollback_exc:
                print(
                    f"[worker-release] rollback failed for {rollback_executor.job}: "
                    f"{rollback_exc}",
                    file=sys.stderr,
                )
        raise

    return {
        **state,
        "serving_revision": current,
        "prior_revision_preserved": prior,
        "instance_stop_proof": stop_proof,
        "worker_image": image,
        "admission_enabled": True,
        "workers": {
            name: {
                **workers_state[name],
                "worker_image": image,
                "admission_enabled": True,
            }
            for name in names
        },
    }


def _qa_object(value: object) -> dict:
    if not isinstance(value, dict):
        raise inventory.InventoryError("QA quiescence resource metadata is invalid")
    return value


def _qa_environment(container: dict) -> dict:
    environment = container.get("env")
    if not isinstance(environment, list) or any(
        not isinstance(row, dict) or not isinstance(row.get("name"), str) or not row["name"]
        for row in environment
    ):
        raise inventory.InventoryError("QA quiescence database environment is invalid")
    return _env(container)


def _qa_database_reference(container: dict) -> dict:
    _qa_environment(container)
    environment = container["env"]
    rows = [row for row in environment if row.get("name") == "CASEOPS_DATABASE_URL"]
    if len(rows) != 1:
        raise inventory.InventoryError("QA quiescence database secret is missing or ambiguous")
    reference = _qa_object(_qa_object(rows[0].get("valueFrom")).get("secretKeyRef"))
    if (
        set(reference) != {"name", "key"}
        or reference.get("name") != "caseops-database-url"
        or not isinstance(reference.get("key"), str)
        or not re.fullmatch(r"latest|[1-9][0-9]*", reference["key"])
        or rows[0]
        != {
            "name": "CASEOPS_DATABASE_URL",
            "valueFrom": {"secretKeyRef": reference},
        }
    ):
        raise inventory.InventoryError("QA quiescence database secret binding is invalid")
    return copy.deepcopy(reference)


def _qa_database_alias(annotations: dict, *, project: str, namespace: str) -> None:
    aliases = annotations.get("run.googleapis.com/secrets")
    if aliases is None:
        return
    if not isinstance(aliases, str) or len(aliases) > 65_536:
        raise inventory.InventoryError("QA quiescence secret alias metadata is invalid")
    matches = []
    for binding in aliases.split(","):
        alias, separator, resource = binding.partition(":")
        if alias.strip() == "caseops-database-url":
            matches.append(resource.strip() if separator else "")
    if len(matches) > 1 or any(
        value
        not in {
            f"projects/{project}/secrets/caseops-database-url",
            f"projects/{namespace}/secrets/caseops-database-url",
        }
        for value in matches
    ):
        raise inventory.InventoryError("QA quiescence database alias targets another authority")


def _qa_database_version(reference: dict, *, project: str, namespace: str) -> str:
    # Secret Manager is global. Never use the regional Cloud Run wrapper or access values.
    payload = _qa_object(
        inventory.run_gcloud(
            [
                "secrets",
                "versions",
                "describe",
                reference["key"],
                "--secret",
                "caseops-database-url",
                "--project",
                project,
                "--quiet",
                "--format=json",
            ],
            expect_json=True,
            timeout=30,
        )
    )
    name = payload.get("name")
    match = re.fullmatch(
        r"projects/([^/]+)/secrets/caseops-database-url/versions/([1-9][0-9]*)",
        name if isinstance(name, str) else "",
    )
    if (
        match is None
        or match[1] not in (project, namespace)
        or payload.get("state") != "ENABLED"
        or reference["key"] not in ("latest", match[2])
    ):
        raise inventory.InventoryError("QA quiescence database secret version is unverified")
    return match[2]


def _qa_quiescence_runtime(
    *,
    project: str,
    region: str,
    release_sha: str,
    image: str,
) -> tuple[str, dict, dict]:
    revision, _ = _service(project=project, region=region)
    serving = _qa_object(
        _call(
            ["run", "revisions", "describe", revision, "--format=json"],
            project=project,
            region=region,
            timeout=30,
        )
    )
    metadata = _qa_object(serving.get("metadata"))
    namespace = metadata.get("namespace")
    containers = _qa_object(serving.get("spec")).get("containers")
    if (
        metadata.get("name") != revision
        or _qa_object(metadata.get("labels")).get("serving.knative.dev/service") != SERVICE
        or not isinstance(namespace, str)
        or not re.fullmatch(r"[1-9][0-9]*", namespace)
        or not isinstance(containers, list)
        or any(not isinstance(row, dict) for row in containers)
    ):
        raise inventory.InventoryError("QA quiescence serving API authority is invalid")
    api = [row for row in containers if row.get("name") == "api"]
    if len(api) != 1:
        raise inventory.InventoryError("QA quiescence serving API container is ambiguous")
    job = _qa_object(
        _call(
            ["run", "jobs", "describe", JOB, "--format=json"],
            project=project,
            region=region,
            timeout=30,
        )
    )
    job_metadata = _qa_object(job.get("metadata"))
    template = _qa_object(_qa_object(job.get("spec")).get("template"))
    execution_spec = _qa_object(template.get("spec"))
    task = _qa_object(_qa_object(execution_spec.get("template")).get("spec"))
    if (
        type(execution_spec.get("taskCount")) is not int
        or execution_spec["taskCount"] != 1
        or "taskCount" in task
    ):
        raise inventory.InventoryError("QA quiescence requires an explicit single-task worker template")
    workers = task.get("containers")
    if not isinstance(workers, list) or len(workers) != 1 or not isinstance(workers[0], dict):
        raise inventory.InventoryError("QA quiescence worker template is invalid")
    worker = workers[0]
    env = _qa_environment(worker)
    if (
        api[0].get("image") != image
        or worker.get("image") != image
        or _qa_environment(api[0]).get("CASEOPS_RELEASE_SHA") != release_sha
        or env.get(PROTOCOL) != "1"
        or env.get(ADMISSION) != "true"
        or worker.get("command") != [DOCUMENT.command]
        or worker.get("args") != list(DOCUMENT.args)
        or type(task.get("maxRetries")) is not int
        or task["maxRetries"] != 0
    ):
        raise inventory.InventoryError("QA quiescence requires the enabled exact-release worker")
    generation = str(job_metadata.get("generation", ""))
    status = _qa_object(job.get("status"))
    conditions = status.get("conditions")
    if not isinstance(conditions, list) or any(not isinstance(row, dict) for row in conditions):
        raise inventory.InventoryError("QA quiescence worker readiness metadata is invalid")
    ready = [row for row in conditions if row.get("type") == "Ready"]
    if (
        job_metadata.get("name") != JOB
        or job_metadata.get("namespace") != namespace
        or not re.fullmatch(r"[1-9][0-9]*", generation)
        or str(status.get("observedGeneration")) != generation
        or len(ready) != 1
        or ready[0].get("status") != "True"
    ):
        raise inventory.InventoryError("QA quiescence worker generation or namespace is invalid")
    cloud_sql = f"{project}:{region}:caseops-db"
    annotation = "run.googleapis.com/cloudsql-instances"
    api_annotations = _qa_object(metadata.get("annotations"))
    worker_annotations = _qa_object(_qa_object(template.get("metadata")).get("annotations"))
    if (
        api_annotations.get(annotation) != cloud_sql
        or worker_annotations.get(annotation) != cloud_sql
    ):
        raise inventory.InventoryError("QA quiescence Cloud SQL database authority is invalid")
    _qa_database_alias(api_annotations, project=project, namespace=namespace)
    _qa_database_alias(worker_annotations, project=project, namespace=namespace)
    api_reference = _qa_database_reference(api[0])
    worker_reference = _qa_database_reference(worker)
    api_version = _qa_database_version(api_reference, project=project, namespace=namespace)
    worker_version = _qa_database_version(worker_reference, project=project, namespace=namespace)
    if api_version != worker_version:
        raise inventory.InventoryError("QA quiescence API and worker database versions differ")
    return (
        revision,
        job,
        {
            "api_revision": revision,
            "namespace": namespace,
            "api_database_reference": api_reference,
            "worker_database_reference": worker_reference,
            "database_version": api_version,
            "cloud_sql_instance": cloud_sql,
            "worker_generation": generation,
            "worker_task": copy.deepcopy(task),
            "api_annotations": api_annotations,
            "worker_annotations": worker_annotations,
        },
    )


def quiesce_qa(*, project: str, region: str, release_sha: str, image: str) -> dict:
    revision, job, authority = _qa_quiescence_runtime(
        project=project,
        region=region,
        release_sha=release_sha,
        image=image,
    )
    arguments = [*DOCUMENT.args, "--require-qa-quiescence"]
    expected_task = (
        job.get("spec", {}).get("template", {}).get("spec", {}).get("template", {}).get("spec", {})
    )
    expected_containers = expected_task.get("containers", [])
    if (
        len(expected_containers) != 1
        or expected_containers[0].get("image") != image
        or expected_containers[0].get("command") != [DOCUMENT.command]
        or expected_containers[0].get("args") != list(DOCUMENT.args)
        or _env(expected_containers[0]).get(ADMISSION) != "true"
        or expected_task.get("maxRetries") != 0
    ):
        raise inventory.InventoryError("QA quiescence worker template changed before execution")
    expected_container = copy.deepcopy(expected_containers[0])
    expected_container["args"] = arguments
    dispatched_at = datetime.now(UTC)
    response = _call(
        [
            "run",
            "jobs",
            "execute",
            JOB,
            "--async",
            "--quiet",
            "--format=json",
            inventory._gcloud_args_flag(arguments),
        ],
        project=project,
        region=region,
    )
    name = str(response.get("metadata", {}).get("name", "")).rsplit("/", 1)[-1]
    if not re.fullmatch(r"caseops-document-processing-[a-z0-9]+", name):
        raise inventory.InventoryError("QA quiescence execution identity is missing")
    deadline = time.monotonic() + 360
    while True:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise inventory.InventoryError("QA quiescence execution deadline; no QA dispatched")
        execution = _qa_object(
            _call(
                [
                    "run",
                    "jobs",
                    "executions",
                    "describe",
                    name,
                    "--format=json",
                ],
                project=project,
                region=region,
                timeout=min(30, remaining),
            )
        )
        status = _qa_object(execution.get("status"))
        if "conditions" not in status:
            # Cloud Run omits the empty repeated `conditions` field for the
            # first ~1s while a freshly launched `--async` execution provisions.
            if any(
                status.get(key) not in (None, 0)
                for key in ("succeededCount", "failedCount", "cancelledCount", "completionTime")
            ):
                raise inventory.InventoryError("QA quiescence execution outcome metadata is invalid")
            time.sleep(min(5, max(0, deadline - time.monotonic())))
            continue
        outcomes = status.get("conditions")
        if not isinstance(outcomes, list) or any(not isinstance(row, dict) for row in outcomes):
            raise inventory.InventoryError("QA quiescence execution outcome metadata is invalid")
        conditions = [row for row in outcomes if row.get("type") == "Completed"]
        if len(conditions) > 1:
            raise inventory.InventoryError("QA quiescence execution has conflicting outcomes")
        if conditions and str(conditions[0].get("status")).lower() in {"true", "false"}:
            break
        time.sleep(min(5, max(0, deadline - time.monotonic())))
    metadata = _qa_object(execution.get("metadata"))
    labels = _qa_object(metadata.get("labels"))
    annotations = _qa_object(metadata.get("annotations"))
    spec = _qa_object(execution.get("spec"))
    task = _qa_object(_qa_object(spec.get("template")).get("spec"))
    containers = task.get("containers", [])
    if (
        str(metadata.get("name", "")).rsplit("/", 1)[-1] != name
        or labels.get("run.googleapis.com/job") != JOB
        or metadata.get("namespace") != authority["namespace"]
        or labels.get("run.googleapis.com/jobGeneration") != authority["worker_generation"]
        or annotations.get("run.googleapis.com/cloudsql-instances")
        != authority["cloud_sql_instance"]
        or type(spec.get("taskCount")) is not int
        or spec["taskCount"] != 1
        or not isinstance(containers, list)
        or len(containers) != 1
        or containers[0] != expected_container
        or containers[0].get("image") != image
        or containers[0].get("command") != [DOCUMENT.command]
        or containers[0].get("args") != arguments
        or str(conditions[0].get("status")).lower() != "true"
        or type(status.get("succeededCount")) is not int
        or status["succeededCount"] != 1
        or status.get("failedCount", 0) not in (None, 0)
        or status.get("cancelledCount", 0) not in (None, 0)
        or type(task.get("maxRetries")) is not int
        or task["maxRetries"] != 0
        or task.get("serviceAccountName") != expected_task.get("serviceAccountName")
    ):
        raise inventory.InventoryError("QA quiescence execution contract or outcome is invalid")
    _qa_database_alias(annotations, project=project, namespace=authority["namespace"])
    started = inventory._evidence_time(status.get("startTime"), "QA quiescence start")
    completed = inventory._evidence_time(status.get("completionTime"), "QA quiescence completion")
    if not dispatched_at <= started < completed <= datetime.now(UTC):
        raise inventory.InventoryError("QA quiescence execution timing is invalid")
    _, _, current_authority = _qa_quiescence_runtime(
        project=project,
        region=region,
        release_sha=release_sha,
        image=image,
    )
    if current_authority != authority:
        raise inventory.InventoryError(
            "API or worker database authority changed during QA quiescence"
        )
    return {
        "schema_version": 1,
        "release_sha": release_sha,
        "image": image,
        "api_revision": revision,
        "execution": name,
        "qa_queues_quiescent": True,
        "basis": "exact-image read-only queue gate completed successfully",
        "database_secret": "caseops-database-url",
        "database_version": authority["database_version"],
        "cloud_sql_instance": authority["cloud_sql_instance"],
        "worker_generation": authority["worker_generation"],
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=("preflight", "prepare", "activate", "quiesce-qa"))
    parser.add_argument("--project", required=True)
    parser.add_argument("--region", required=True)
    parser.add_argument("--release-sha", required=True)
    parser.add_argument("--state", type=Path)
    parser.add_argument("--image")
    parser.add_argument("--worker", choices=tuple(EXECUTORS), default=None)
    parser.add_argument("--workers", default=None)
    args = parser.parse_args(argv)
    try:
        canonical = inventory.load_inventory(inventory.DEFAULT_INVENTORY)
        if (
            args.project != canonical["production_project"]
            or args.region != canonical["location"]
            or not inventory.RELEASE_SHA.fullmatch(args.release_sha)
        ):
            raise inventory.InventoryError(
                "document rollout requires canonical production and exact SHA"
            )
        if args.worker is not None and args.workers is not None:
            raise inventory.InventoryError("use either --worker or --workers, not both")
        worker_batch: tuple[str, ...] | None = None
        if args.workers is not None:
            worker_batch = _resolve_worker_names(
                [part.strip() for part in args.workers.split(",") if part.strip()]
            )
        single_worker = args.worker or "document"
        if args.command == "preflight":
            receipt = preflight(
                project=args.project, region=args.region, release_sha=args.release_sha,
            )
        elif args.command == "prepare":
            if worker_batch is not None:
                receipt = prepare_batch(
                    project=args.project,
                    region=args.region,
                    release_sha=args.release_sha,
                    worker_names=worker_batch,
                )
            else:
                receipt = prepare(
                    project=args.project, region=args.region, release_sha=args.release_sha,
                    executor=EXECUTORS[single_worker],
                )
        elif args.command == "quiesce-qa":
            if (
                worker_batch is not None
                or single_worker != "document"
                or not inventory.DIGEST_IMAGE.fullmatch(args.image or "")
            ):
                raise inventory.InventoryError("QA quiescence requires the immutable document image")
            receipt = quiesce_qa(
                project=args.project, region=args.region, release_sha=args.release_sha,
                image=args.image,
            )
        else:
            if args.state is None or not inventory.DIGEST_IMAGE.fullmatch(
                args.image or ""
            ):
                raise inventory.InventoryError(
                    "activation requires captured state and immutable image"
                )
            state = json.loads(args.state.read_text(encoding="utf-8"))
            if worker_batch is not None:
                receipt = activate_batch(
                    state,
                    project=args.project,
                    region=args.region,
                    release_sha=args.release_sha,
                    image=args.image,
                    worker_names=worker_batch,
                )
            else:
                receipt = activate(
                    state,
                    project=args.project,
                    region=args.region,
                    release_sha=args.release_sha,
                    image=args.image,
                    executor=EXECUTORS[single_worker],
                )
        print(json.dumps(receipt, indent=2, sort_keys=True))
        return 0
    except (inventory.InventoryError, OSError, ValueError, TypeError, KeyError) as exc:
        print(f"document worker release failed closed: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
