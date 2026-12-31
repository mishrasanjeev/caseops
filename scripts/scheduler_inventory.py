#!/usr/bin/env python3
"""Validate, reconcile, and audit the production recurring-job inventory.

The checked-in JSON file is the sole source for scheduler names, targets,
cadences, time zones, desired states, invoker identity, release-image policy,
task timeouts, and complete Cloud Run runtime contracts. Every recurring job
is converged and verified on every release.
"""

from __future__ import annotations

import argparse
import base64
import copy
import http.client
import json
import re
import shutil
import subprocess
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from urllib import error as urllib_error
from urllib import parse as urllib_parse
from urllib import request as urllib_request

REPO_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_INVENTORY = REPO_ROOT / "infra" / "cloudrun" / "scheduler-inventory.json"
DIGEST_IMAGE = re.compile(r"^.+@sha256:[a-f0-9]{64}$")
# The five-minute private-projection job retained 1,899 executions in production
# on 2026-09-23. Keep a bounded unfiltered scan so an older active execution
# cannot hide behind newer completed rows, with room above the observed volume.
# Read the v2 API in bounded pages: gcloud's client-side materialization took
# 44 seconds for the same inventory and exceeded the drain's sub-deadline.
EXECUTION_DRAIN_SCAN_SENTINEL = 3001
EXECUTION_API_PAGE_SIZE = 1000
# Private resume reads one v2 page of the newest executions. The v2 list is
# documented as sorted by creation time, descending; gcloud's client-side
# --sort-by materialized ~2,100 executions and took 2m40s on 2026-11-08.
RESUME_EXECUTION_PAGE_SIZE = 3
# The execution-scoped log read is bounded to the execution's own run window.
# An unbounded read fell back to gcloud's one-day freshness and took 66 seconds.
MAINTENANCE_LOG_WINDOW_SLACK = timedelta(minutes=5)
PRIVATE_PROJECTION_SCHEDULER = "caseops-private-projection-maintenance-cadence"
PROD_VERIFY_REPOSITORY = "mishrasanjeev/caseops"
PROD_VERIFY_WORKFLOW = "prod-verify.yml"
RELEASE_SHA = re.compile(r"[a-f0-9]{40}")
RUN_V2_API = "https://run.googleapis.com/v2"
SCHEDULER_V1_API = "https://cloudscheduler.googleapis.com/v1"
MAX_REST_WORKERS = 8
MAX_REST_RESPONSE_BYTES = 4 * 1024 * 1024
MAX_ERROR_BODY_BYTES = 16_384
MAX_ERROR_EXCERPT = 300
TRANSIENT_HTTP_STATUSES = frozenset({429, 500, 502, 503, 504})
_TOKEN_TTL_SECONDS = 2700.0
_SECRET_TEXT = re.compile(r"(?i)bearer\s+\S+|ya29\.[0-9A-Za-z._~+/=-]+")
_TOKEN_LOCK = threading.Lock()
_TOKEN_CACHE: dict[str, tuple[str, float]] = {}
_PRINT_LOCK = threading.Lock()


class InventoryError(RuntimeError):
    pass


class _RestConflictError(InventoryError):
    """HTTP 409/412 optimistic-concurrency conflict eligible for bounded IAM retry."""


class _NoRedirect(urllib_request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise InventoryError("GCP REST API redirect is forbidden")


def clear_access_token_cache() -> None:
    """Clear the process-level access token cache (primarily for unit tests)."""
    with _TOKEN_LOCK:
        _TOKEN_CACHE.clear()


def _validate_access_token(token: object) -> str:
    if not isinstance(token, str) or not token.strip():
        raise InventoryError("gcloud returned an empty access token")
    cleaned = token.strip()
    if len(cleaned) > 4096 or any(ord(char) < 33 or ord(char) > 126 for char in cleaned):
        raise InventoryError("access token has an invalid format")
    return cleaned


def get_access_token(*, timeout: float = 60.0, force_refresh: bool = False) -> str:
    """Fetch and cache an OAuth access token once per process for GCP REST calls."""
    with _TOKEN_LOCK:
        cached = _TOKEN_CACHE.get("default")
        if not force_refresh and cached is not None and time.monotonic() < cached[1]:
            return cached[0]
        token = _validate_access_token(
            run_gcloud(["auth", "print-access-token"], timeout=timeout)
        )
        _TOKEN_CACHE["default"] = (token, time.monotonic() + _TOKEN_TTL_SECONDS)
        return token


def _redacted_excerpt(raw: bytes, token: str) -> str:
    text = raw.decode("utf-8", "replace")
    if token:
        text = text.replace(token, "[redacted]")
    text = _SECRET_TEXT.sub("[redacted]", text)
    text = "".join(char if 32 <= ord(char) < 127 else " " for char in text)
    return " ".join(text.split())[:MAX_ERROR_EXCERPT]


def _sanitized_url(url: str) -> str:
    return url.split("?", 1)[0]


def _is_transient_rest_error(exc: BaseException) -> bool:
    if isinstance(exc, urllib_error.HTTPError):
        return exc.code in TRANSIENT_HTTP_STATUSES
    if isinstance(exc, urllib_error.URLError):
        exc = exc.reason
    return isinstance(exc, (TimeoutError, ConnectionResetError))


def _gcp_rest_request(
    method: str,
    url: str,
    *,
    access_token: str,
    payload: dict[str, Any] | None = None,
    timeout: float = 30.0,
    allow_not_found: bool = False,
    max_response_bytes: int = MAX_REST_RESPONSE_BYTES,
) -> dict[str, Any] | None:
    """Send one authenticated JSON request to a GCP REST API without redirects/proxies."""
    token = _validate_access_token(access_token)
    body_bytes: bytes | None = None
    headers = {
        "Accept": "application/json",
        "Authorization": f"Bearer {token}",
    }
    if payload is not None:
        body_bytes = json.dumps(payload, sort_keys=True).encode("utf-8")
        headers["Content-Type"] = "application/json"

    max_attempts = 3 if method == "GET" else 1
    opener = urllib_request.build_opener(urllib_request.ProxyHandler({}), _NoRedirect())
    for attempt in range(1, max_attempts + 1):
        req = urllib_request.Request(
            url, data=body_bytes, headers=headers, method=method
        )
        try:
            with opener.open(req, timeout=timeout) as response:
                raw = response.read(max_response_bytes + 1)
        except (OSError, ValueError, http.client.HTTPException) as exc:
            if isinstance(exc, urllib_error.HTTPError):
                code = exc.code
                try:
                    err_raw = (
                        exc.read(MAX_ERROR_BODY_BYTES) if exc.fp is not None else b""
                    )
                except (OSError, ValueError, http.client.HTTPException):
                    err_raw = b""
                finally:
                    exc.close()
                if allow_not_found and code == 404:
                    return None
                if attempt < max_attempts and code in TRANSIENT_HTTP_STATUSES:
                    time.sleep(float(attempt))
                    continue
                excerpt = _redacted_excerpt(err_raw, token)
                message = (
                    f"GCP REST {method} {_sanitized_url(url)} failed "
                    f"(HTTP {code}): {excerpt}"
                )
                if code in {409, 412}:
                    raise _RestConflictError(message) from exc
                raise InventoryError(message) from exc
            if attempt < max_attempts and _is_transient_rest_error(exc):
                time.sleep(float(attempt))
                continue
            detail = _redacted_excerpt(str(exc).encode("utf-8", "replace"), token)
            raise InventoryError(
                f"GCP REST {method} {_sanitized_url(url)} failed "
                f"({type(exc).__name__}): {detail}"
            ) from exc
        if len(raw) > max_response_bytes:
            raise InventoryError(
                f"GCP REST {method} {_sanitized_url(url)} response exceeded its bound"
            )
        if not raw:
            return {}
        try:
            decoded = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise InventoryError(
                f"GCP REST {method} {_sanitized_url(url)} returned invalid JSON"
            ) from exc
        if not isinstance(decoded, dict):
            raise InventoryError(
                f"GCP REST {method} {_sanitized_url(url)} returned non-object JSON"
            )
        return decoded
    raise InventoryError(f"GCP REST {method} {_sanitized_url(url)} exhausted retries")


def load_inventory(path: Path) -> dict[str, Any]:
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise InventoryError(f"cannot read inventory {path}: {exc}") from exc
    errors = validate_inventory(payload)
    if errors:
        raise InventoryError("invalid scheduler inventory:\n- " + "\n- ".join(errors))
    return payload


_WA_TARGET_JOBS = frozenset(
    {
        "caseops-reminders-job",
        "caseops-instant-causelist-sync",
        "caseops-instant-causelist-sync-courthours",
        "caseops-display-board-poll",
    }
)
_WA_GSM_BINDINGS: tuple[tuple[str, str], ...] = (
    ("CASEOPS_WHATSAPP_ACCESS_TOKEN", "caseops-whatsapp-access-token:latest"),
    ("CASEOPS_WHATSAPP_APP_SECRET", "caseops-whatsapp-app-secret:latest"),
    ("CASEOPS_WHATSAPP_WEBHOOK_VERIFY_TOKEN", "caseops-whatsapp-webhook-verify-token:latest"),
    ("CASEOPS_WHATSAPP_PHONE_NUMBER_ID", "caseops-whatsapp-phone-number-id:latest"),
    ("CASEOPS_WHATSAPP_BUSINESS_PHONE_E164", "caseops-whatsapp-business-phone:latest"),
)
_WA_ENV_OVERRIDES: tuple[tuple[str, str], ...] = (
    ("CASEOPS_WHATSAPP_ENABLED", "true"),
    ("CASEOPS_PHONE_NOTIFICATION_TRANSPORT", "live"),
    ("CASEOPS_PHONE_NOTIFICATIONS_KILL_SWITCH", "false"),
    ("CASEOPS_WHATSAPP_TEMPLATE_LANGUAGE", "en"),
    ("CASEOPS_WHATSAPP_HEARING_TEMPLATE_NAME", "caseops_hearing_reminder"),
    ("CASEOPS_WHATSAPP_ALERT_TEMPLATE_NAME", "caseops_alert"),
)
WHATSAPP_DELIVERY_JOBS = _WA_TARGET_JOBS
WHATSAPP_DELIVERY_SECRETS: dict[str, str] = dict(_WA_GSM_BINDINGS)
WHATSAPP_DELIVERY_ENV: dict[str, str] = dict(_WA_ENV_OVERRIDES)


def _overlay_whatsapp_jobs(
    inventory: dict[str, Any],
    *,
    with_template: bool = False,
) -> dict[str, Any]:
    effective = copy.deepcopy(inventory)
    for job in effective["jobs"]:
        if job["run_job_name"] not in _WA_TARGET_JOBS:
            continue
        bootstrap = job["bootstrap"]
        for env_key, ref_spec in _WA_GSM_BINDINGS:
            bootstrap["secrets"][env_key] = ref_spec
        for env_key, env_val in _WA_ENV_OVERRIDES:
            bootstrap["environment"][env_key] = env_val
        if with_template:
            bootstrap["environment"]["CASEOPS_WHATSAPP_OTP_TEMPLATE_NAME"] = "caseops_otp"
    return effective


def apply_whatsapp_delivery_overlay(
    inventory: dict[str, Any],
    *,
    include_otp_template: bool = False,
) -> dict[str, Any]:
    """Return a release-only inventory with WhatsApp Cloud API wired to alert jobs."""

    return _overlay_whatsapp_jobs(inventory, with_template=bool(include_otp_template))


_PL_TARGET_JOBS = frozenset({"caseops-billing-reconcile"})
_PL_GSM_BINDINGS: tuple[tuple[str, str], ...] = (
    ("CASEOPS_PINE_LABS_MERCHANT_ID", "caseops-pine-labs-merchant-id:latest"),
    ("CASEOPS_PINE_LABS_CLIENT_ID", "caseops-pine-labs-client-id:latest"),
    ("CASEOPS_PINE_LABS_CLIENT_SECRET", "caseops-pine-labs-client-secret:latest"),
    ("CASEOPS_PINE_LABS_WEBHOOK_SECRET", "caseops-pine-labs-webhook-secret:latest"),
)
_PL_ENV_OVERRIDES: tuple[tuple[str, str], ...] = (
    ("CASEOPS_PINE_LABS_ENV", "production"),
    ("CASEOPS_PINE_LABS_API_BASE_URL", "https://api.pluralpay.in"),
    ("CASEOPS_PINE_LABS_LIVE_CHECKOUT_ENABLED", "true"),
    ("CASEOPS_PINE_LABS_SUBSCRIPTIONS_ENABLED", "true"),
    ("CASEOPS_PINE_LABS_PAYMENT_LINKS_ENABLED", "true"),
    ("CASEOPS_PINE_LABS_PAYMENT_ORDER_PATH", "/api/checkout/v1/orders"),
    ("CASEOPS_PINE_LABS_PAYMENT_LINK_PATH", "/api/pay/v1/paymentlink"),
    ("CASEOPS_PINE_LABS_SETTLEMENT_PATH", "/api/settlements/v1/list"),
)
PINE_LABS_BILLING_JOBS = _PL_TARGET_JOBS
PINE_LABS_BILLING_SECRETS: dict[str, str] = dict(_PL_GSM_BINDINGS)
PINE_LABS_BILLING_ENV: dict[str, str] = dict(_PL_ENV_OVERRIDES)


def _overlay_gateway_jobs(inventory: dict[str, Any]) -> dict[str, Any]:
    effective = copy.deepcopy(inventory)
    for job in effective["jobs"]:
        if job["run_job_name"] not in _PL_TARGET_JOBS:
            continue
        bootstrap = job["bootstrap"]
        for env_key, ref_spec in _PL_GSM_BINDINGS:
            bootstrap["secrets"][env_key] = ref_spec
        for env_key, env_val in _PL_ENV_OVERRIDES:
            bootstrap["environment"][env_key] = env_val
    return effective


def apply_pine_labs_billing_overlay(
    inventory: dict[str, Any],
) -> dict[str, Any]:
    """Return a release-only inventory with Pine Labs Online wired to billing jobs."""

    return _overlay_gateway_jobs(inventory)


_GEMINI_TARGET_JOBS = frozenset(
    {
        "caseops-legal-update-sync",
        "caseops-case-tracking-poll",
        "caseops-extract-authority-metadata",
        "caseops-document-processing",
        "caseops-court-sync",
        "caseops-ai-jobs",
    }
)
_GEMINI_GSM_BINDINGS: tuple[tuple[str, str], ...] = (
    ("CASEOPS_LLM_GEMINI_API_KEY", "caseops-gemini-api-key:latest"),
)
GEMINI_API_KEY_JOBS = _GEMINI_TARGET_JOBS
GEMINI_API_KEY_SECRETS: dict[str, str] = dict(_GEMINI_GSM_BINDINGS)


def _overlay_gemini_jobs(inventory: dict[str, Any]) -> dict[str, Any]:
    effective = copy.deepcopy(inventory)
    for job in effective["jobs"]:
        if job["run_job_name"] not in _GEMINI_TARGET_JOBS:
            continue
        bootstrap = job["bootstrap"]
        for env_name, ref_spec in _GEMINI_GSM_BINDINGS:
            bootstrap["secrets"][env_name] = ref_spec
    return effective


def apply_gemini_api_key_overlay(
    inventory: dict[str, Any],
) -> dict[str, Any]:
    """Return a release-only inventory with caseops-gemini-api-key wired to LLM jobs."""

    return _overlay_gemini_jobs(inventory)


def hold_schedulers_paused(
    inventory: dict[str, Any],
    scheduler_names: list[str],
) -> dict[str, Any]:
    """Return a release-only inventory that keeps named schedulers paused."""

    requested = set(scheduler_names)
    canonical = {str(job["scheduler_name"]) for job in inventory["jobs"]}
    unknown = sorted(requested - canonical)
    if unknown:
        raise InventoryError(
            "cannot hold unknown scheduler(s) paused: " + ", ".join(unknown)
        )
    effective = copy.deepcopy(inventory)
    for job in effective["jobs"]:
        if job["scheduler_name"] in requested:
            job["desired_state"] = "PAUSED"
            admission_key = {
                "caseops-document-processing": "CASEOPS_DOCUMENT_WORKER_ADMISSION_ENABLED",
                "caseops-court-sync": "CASEOPS_COURT_SYNC_WORKER_ADMISSION_ENABLED",
                "caseops-ai-jobs": "CASEOPS_AI_JOB_WORKER_ADMISSION_ENABLED",
            }.get(job["run_job_name"])
            if admission_key:
                job["bootstrap"]["environment"][admission_key] = "false"
    return effective


def validate_inventory(payload: object) -> list[str]:
    errors: list[str] = []
    if not isinstance(payload, dict):
        return ["root must be an object"]
    if payload.get("schema_version") != 1:
        errors.append("schema_version must be 1")
    for field in ("production_project", "location", "invoker_service_account"):
        if not isinstance(payload.get(field), str) or not payload[field].strip():
            errors.append(f"{field} must be a non-empty string")
    jobs = payload.get("jobs")
    if not isinstance(jobs, list) or not jobs:
        errors.append("jobs must be a non-empty list")
        return errors
    required = {
        "scheduler_name",
        "run_job_name",
        "schedule",
        "time_zone",
        "desired_state",
        "task_timeout_seconds",
        "image_policy",
        "canary_policy",
    }
    string_fields = required - {"task_timeout_seconds"}
    seen_schedulers: set[str] = set()
    seen_jobs: set[str] = set()
    for index, job in enumerate(jobs):
        label = f"jobs[{index}]"
        if not isinstance(job, dict):
            errors.append(f"{label} must be an object")
            continue
        missing = sorted(required - job.keys())
        if missing:
            errors.append(f"{label} missing fields: {', '.join(missing)}")
            continue
        for field in string_fields:
            if not isinstance(job[field], str) or not job[field].strip():
                errors.append(f"{label}.{field} must be a non-empty string")
        scheduler = job["scheduler_name"]
        run_job = job["run_job_name"]
        if scheduler in seen_schedulers:
            errors.append(f"duplicate scheduler_name: {scheduler}")
        if run_job in seen_jobs:
            errors.append(f"duplicate run_job_name: {run_job}")
        seen_schedulers.add(scheduler)
        seen_jobs.add(run_job)
        additional_invokers = job.get("additional_invoker_service_accounts", [])
        if (
            not isinstance(additional_invokers, list)
            or len(additional_invokers) > 4
            or any(
                not isinstance(value, str)
                or not re.fullmatch(
                    r"[a-z][a-z0-9-]{4,28}[a-z0-9]@[a-z][a-z0-9-]{4,61}[a-z0-9]"
                    r"\.iam\.gserviceaccount\.com",
                    value,
                )
                for value in additional_invokers
            )
            or len(set(additional_invokers)) != len(additional_invokers)
        ):
            errors.append(
                f"{label}.additional_invoker_service_accounts must contain at most "
                "four distinct service accounts"
            )
        if job["image_policy"] != "release_digest":
            errors.append(f"{label}.image_policy must be release_digest")
        if job["canary_policy"] not in {"manual_safe", "scheduled_execution"}:
            errors.append(f"{label}.canary_policy is invalid")
        if job["desired_state"] not in {"ENABLED", "PAUSED"}:
            errors.append(f"{label}.desired_state must be ENABLED or PAUSED")
        timeout = job["task_timeout_seconds"]
        if timeout is not None and (
            isinstance(timeout, bool)
            or not isinstance(timeout, int)
            or not 1 <= timeout <= 86_400
        ):
            errors.append(
                f"{label}.task_timeout_seconds must be null or an integer "
                "between 1 and 86400"
            )
        bootstrap = job.get("bootstrap")
        if bootstrap is None:
            errors.append(f"{label}.bootstrap is required")
        else:
            errors.extend(_validate_bootstrap(bootstrap, label=label))
        retry = job.get("retry")
        if retry is not None:
            errors.extend(_validate_retry(retry, label=label))
    legacy = payload.get("legacy_schedulers_to_pause", [])
    if not isinstance(legacy, list) or any(
        not isinstance(value, str) for value in legacy
    ):
        errors.append("legacy_schedulers_to_pause must be a list of strings")
    elif seen_schedulers.intersection(legacy):
        errors.append("a canonical scheduler cannot also be marked legacy")
    return errors


def _validate_retry(retry: object, *, label: str) -> list[str]:
    if not isinstance(retry, dict):
        return [f"{label}.retry must be an object"]
    required = {
        "max_retry_attempts",
        "max_retry_duration_seconds",
        "min_backoff_seconds",
        "max_backoff_seconds",
        "max_doublings",
    }
    missing = sorted(required - retry.keys())
    if missing:
        return [f"{label}.retry missing fields: {', '.join(missing)}"]
    errors: list[str] = []
    for field in required:
        value = retry[field]
        if isinstance(value, bool) or not isinstance(value, int) or value < 0:
            errors.append(f"{label}.retry.{field} must be a non-negative integer")
    if errors:
        return errors
    if retry["max_retry_attempts"] > 5:
        errors.append(f"{label}.retry.max_retry_attempts must be at most 5")
    if retry["max_doublings"] > 16:
        errors.append(f"{label}.retry.max_doublings must be at most 16")
    if retry["min_backoff_seconds"] < 1:
        errors.append(f"{label}.retry.min_backoff_seconds must be at least 1")
    if retry["max_backoff_seconds"] < retry["min_backoff_seconds"]:
        errors.append(
            f"{label}.retry.max_backoff_seconds must be at least min_backoff_seconds"
        )
    if retry["max_retry_duration_seconds"] < retry["max_backoff_seconds"]:
        errors.append(
            f"{label}.retry.max_retry_duration_seconds must be at least max_backoff_seconds"
        )
    return errors


def _validate_bootstrap(bootstrap: object, *, label: str) -> list[str]:
    if not isinstance(bootstrap, dict):
        return [f"{label}.bootstrap must be an object"]
    required = {
        "command",
        "args",
        "environment",
        "secrets",
        "service_account",
        "cloud_sql_instances",
        "cpu",
        "memory",
        "max_retries",
    }
    errors: list[str] = []
    missing = sorted(required - bootstrap.keys())
    if missing:
        errors.append(f"{label}.bootstrap missing fields: {', '.join(missing)}")
        return errors
    for field in ("command", "args"):
        value = bootstrap[field]
        if (
            not isinstance(value, list)
            or (field == "command" and not value)
            or any(
                not isinstance(item, str) or not item or "," in item for item in value
            )
        ):
            errors.append(
                f"{label}.bootstrap.{field} must be "
                f"{'a non-empty' if field == 'command' else 'an'} array of strings"
            )
    command = bootstrap.get("command")
    if isinstance(command, list) and command:
        executable = str(command[0]).replace("\\", "/").rsplit("/", 1)[-1].casefold()
        if executable in {"uv", "uv.exe", "uvx", "uvx.exe"}:
            errors.append(
                f"{label}.bootstrap.command must invoke the baked runtime directly; "
                "uv/uvx job startup is forbidden"
            )
    for field in ("environment", "secrets"):
        value = bootstrap[field]
        if (
            not isinstance(value, dict)
            or not value
            or any(
                not isinstance(key, str)
                or not key
                or not isinstance(item, str)
                or not item
                or "," in key
                or "," in item
                for key, item in value.items()
            )
        ):
            errors.append(
                f"{label}.bootstrap.{field} must be a non-empty string map "
                "without commas"
            )
    for field in (
        "service_account",
        "cloud_sql_instances",
        "cpu",
        "memory",
    ):
        value = bootstrap[field]
        if not isinstance(value, str) or not value.strip():
            errors.append(f"{label}.bootstrap.{field} must be a non-empty string")
    retries = bootstrap["max_retries"]
    if (
        isinstance(retries, bool)
        or not isinstance(retries, int)
        or not 0 <= retries <= 10
    ):
        errors.append(
            f"{label}.bootstrap.max_retries must be an integer between 0 and 10"
        )
    return errors


def _invoke_gcloud(arguments: list[str], *, timeout: float = 60) -> Any:
    executable = shutil.which("gcloud")
    if not executable:
        raise InventoryError("gcloud CLI is required")
    try:
        return subprocess.run(
            [executable, *arguments],
            check=False,
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=timeout,
        )
    except subprocess.TimeoutExpired as exc:
        raise InventoryError("gcloud control-plane deadline exceeded") from exc


def run_gcloud(
    arguments: list[str], *, expect_json: bool = False, timeout: float = 60
) -> Any:
    completed = _invoke_gcloud(arguments, timeout=timeout)
    if completed.returncode:
        detail = (completed.stderr or completed.stdout).strip()
        raise InventoryError(f"gcloud {' '.join(arguments)} failed: {detail}")
    if not expect_json:
        return completed.stdout.strip()
    try:
        return json.loads(completed.stdout)
    except json.JSONDecodeError as exc:
        raise InventoryError(f"gcloud returned invalid JSON: {exc}") from exc


def _run_gh(arguments: list[str]) -> Any:
    output = _run_gh_text(arguments)
    try:
        return json.loads(output)
    except json.JSONDecodeError as exc:
        raise InventoryError("GitHub returned invalid verification evidence") from exc


def _run_gh_text(arguments: list[str]) -> str:
    executable = shutil.which("gh")
    if not executable:
        raise InventoryError("gh CLI is required for private cadence resume")
    try:
        completed = subprocess.run(
            [executable, *arguments], check=False, capture_output=True,
            text=True, encoding="utf-8", timeout=30,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise InventoryError("GitHub verification evidence is unavailable") from exc
    if completed.returncode:
        raise InventoryError("GitHub verification evidence is unavailable")
    if len(completed.stdout) > 2_000_000:
        raise InventoryError("GitHub verification evidence exceeds bounded output")
    return completed.stdout


def scheduler_uri(project: str, region: str, run_job_name: str) -> str:
    return (
        f"https://run.googleapis.com/v2/projects/{project}/locations/{region}/"
        f"jobs/{run_job_name}:run"
    )


def _gcloud_resource_exists(arguments: list[str]) -> bool:
    completed = _invoke_gcloud(arguments)
    if completed.returncode == 0:
        return True
    detail = (completed.stderr or completed.stdout).strip()
    lowered = detail.lower()
    if any(
        marker in lowered
        for marker in (
            "not found",
            "cannot find",
            "could not be found",
            "does not exist",
        )
    ):
        return False
    raise InventoryError(f"gcloud {' '.join(arguments)} failed: {detail}")


def scheduler_exists(name: str, *, project: str, location: str) -> bool:
    return _gcloud_resource_exists(
        [
            "scheduler",
            "jobs",
            "describe",
            name,
            "--project",
            project,
            "--location",
            location,
            "--format=json(name)",
        ]
    )


def run_job_exists(name: str, *, project: str, region: str) -> bool:
    return _gcloud_resource_exists(
        [
            "run",
            "jobs",
            "describe",
            name,
            "--project",
            project,
            "--region",
            region,
            "--format=json(name)",
        ]
    )


def _bootstrap_arguments(
    job: dict[str, Any], *, action: str, project: str, region: str, image: str
) -> list[str]:
    bootstrap = job.get("bootstrap")
    if bootstrap is None:
        raise InventoryError(
            f"Cloud Run job {job['run_job_name']!r} is missing and has no "
            "checked-in bootstrap contract"
        )
    arguments = [
        "run",
        "jobs",
        action,
        job["run_job_name"],
        "--image",
        image,
        "--region",
        region,
        "--project",
        project,
        "--command",
        ",".join(bootstrap["command"]),
        _gcloud_args_flag(bootstrap["args"]),
        "--set-env-vars",
        ",".join(f"{key}={value}" for key, value in bootstrap["environment"].items()),
        "--set-secrets",
        ",".join(f"{key}={value}" for key, value in bootstrap["secrets"].items()),
        "--service-account",
        bootstrap["service_account"],
        "--set-cloudsql-instances",
        bootstrap["cloud_sql_instances"],
        "--cpu",
        bootstrap["cpu"],
        "--memory",
        bootstrap["memory"],
        "--max-retries",
        str(bootstrap["max_retries"]),
        "--quiet",
    ]
    task_timeout = job["task_timeout_seconds"]
    if task_timeout is not None:
        arguments.extend(["--task-timeout", f"{task_timeout}s"])
    return arguments


def _gcloud_args_flag(values: list[str]) -> str:
    """Bind job args to the flag even when the first value starts with a dash."""
    return "--args=" + ",".join(values)


def _cpu_millicores(value: object) -> int | None:
    text = str(value if value is not None else "").strip()
    if not text:
        return None
    if text.endswith("m") and text[:-1].isdigit():
        return int(text[:-1])
    try:
        parsed = float(text)
    except ValueError:
        return None
    if parsed <= 0:
        return None
    return round(parsed * 1000)


def _rest_get_scheduler_job(
    name: str,
    *,
    project: str,
    location: str,
    access_token: str,
    allow_not_found: bool = False,
) -> dict[str, Any] | None:
    encoded = urllib_parse.quote(name, safe="")
    url = f"{SCHEDULER_V1_API}/projects/{project}/locations/{location}/jobs/{encoded}"
    return _gcp_rest_request(
        "GET",
        url,
        access_token=access_token,
        allow_not_found=allow_not_found,
    )


def _build_scheduler_v1_payload(
    job: dict[str, Any],
    *,
    project: str,
    region: str,
    location: str,
    invoker: str,
) -> dict[str, Any]:
    full_name = f"projects/{project}/locations/{location}/jobs/{job['scheduler_name']}"
    payload: dict[str, Any] = {
        "name": full_name,
        "schedule": job["schedule"],
        "timeZone": job["time_zone"],
        "httpTarget": {
            "uri": scheduler_uri(project, region, job["run_job_name"]),
            "httpMethod": "POST",
            "body": base64.b64encode(b"{}").decode("ascii"),
            "oauthToken": {
                "serviceAccountEmail": invoker,
                "scope": "https://www.googleapis.com/auth/cloud-platform",
            },
        },
    }
    retry = job.get("retry")
    if retry is not None:
        payload["retryConfig"] = {
            "retryCount": retry["max_retry_attempts"],
            "maxRetryDuration": f"{retry['max_retry_duration_seconds']}s",
            "minBackoffDuration": f"{retry['min_backoff_seconds']}s",
            "maxBackoffDuration": f"{retry['max_backoff_seconds']}s",
            "maxDoublings": retry["max_doublings"],
        }
    return payload


def _rest_upsert_scheduler_job(
    job: dict[str, Any],
    *,
    exists: bool,
    project: str,
    region: str,
    location: str,
    invoker: str,
    access_token: str,
) -> dict[str, Any]:
    payload = _build_scheduler_v1_payload(
        job,
        project=project,
        region=region,
        location=location,
        invoker=invoker,
    )
    if exists:
        update_mask = ["schedule", "timeZone", "httpTarget"]
        if job.get("retry") is not None:
            update_mask.append("retryConfig")
        encoded = urllib_parse.quote(job["scheduler_name"], safe="")
        query = urllib_parse.urlencode({"updateMask": ",".join(update_mask)})
        url = (
            f"{SCHEDULER_V1_API}/projects/{project}/locations/{location}/jobs/"
            f"{encoded}?{query}"
        )
        result = _gcp_rest_request(
            "PATCH", url, access_token=access_token, payload=payload
        )
    else:
        url = f"{SCHEDULER_V1_API}/projects/{project}/locations/{location}/jobs"
        result = _gcp_rest_request(
            "POST", url, access_token=access_token, payload=payload
        )
    if not isinstance(result, dict):
        raise InventoryError(
            f"Cloud Scheduler upsert returned invalid response for {job['scheduler_name']}"
        )
    return result


def _rest_set_scheduler_state(
    name: str,
    *,
    action: str,
    project: str,
    location: str,
    access_token: str,
) -> dict[str, Any]:
    if action not in {"pause", "resume"}:
        raise InventoryError(f"unsupported scheduler state action: {action!r}")
    encoded = urllib_parse.quote(name, safe="")
    url = (
        f"{SCHEDULER_V1_API}/projects/{project}/locations/{location}/jobs/"
        f"{encoded}:{action}"
    )
    result = _gcp_rest_request("POST", url, access_token=access_token, payload={})
    if not isinstance(result, dict):
        raise InventoryError(f"Cloud Scheduler {action} returned invalid response")
    return result


def _rest_get_run_job(
    name: str,
    *,
    project: str,
    region: str,
    access_token: str,
    allow_not_found: bool = False,
) -> dict[str, Any] | None:
    encoded = urllib_parse.quote(name, safe="")
    url = f"{RUN_V2_API}/projects/{project}/locations/{region}/jobs/{encoded}"
    return _gcp_rest_request(
        "GET",
        url,
        access_token=access_token,
        allow_not_found=allow_not_found,
    )


def _rest_wait_operation(
    operation: dict[str, Any],
    *,
    access_token: str,
    timeout: float = 120.0,
) -> dict[str, Any]:
    deadline = time.monotonic() + timeout
    current = operation
    poll_sleep = 0.5
    while True:
        if current.get("done") is True:
            error = current.get("error")
            if error:
                raise InventoryError(f"Cloud Run job operation failed: {error}")
            response = current.get("response")
            return response if isinstance(response, dict) else {}
        op_name = current.get("name")
        if (
            not isinstance(op_name, str)
            or not op_name.startswith("projects/")
            or "/operations/" not in op_name
        ):
            raise InventoryError("Cloud Run returned an invalid operation identity")
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise InventoryError(f"Cloud Run operation timed out: {op_name}")
        time.sleep(min(poll_sleep, remaining))
        poll_sleep = min(2.0, poll_sleep * 1.5)
        polled = _gcp_rest_request(
            "GET",
            f"{RUN_V2_API}/{op_name}",
            access_token=access_token,
            timeout=min(30.0, max(1.0, deadline - time.monotonic())),
        )
        if not isinstance(polled, dict):
            raise InventoryError("Cloud Run operation status payload is invalid")
        current = polled


def _build_run_job_v2_payload(
    job: dict[str, Any],
    *,
    image: str,
    for_create: bool = False,
) -> dict[str, Any]:
    bootstrap = job.get("bootstrap")
    if bootstrap is None:
        raise InventoryError(
            f"Cloud Run job {job['run_job_name']!r} is missing and has no "
            "checked-in bootstrap contract"
        )
    env_rows: list[dict[str, Any]] = [
        {"name": key, "value": value}
        for key, value in bootstrap["environment"].items()
    ]
    for key, secret_ref in bootstrap["secrets"].items():
        secret_name, separator, version = secret_ref.partition(":")
        if not separator or not secret_name or not version:
            raise InventoryError(f"invalid secret reference for {key}")
        env_rows.append(
            {
                "name": key,
                "valueSource": {
                    "secretKeyRef": {
                        "secret": secret_name,
                        "version": version,
                    }
                },
            }
        )
    cloud_sql_instances = [
        item.strip()
        for item in bootstrap["cloud_sql_instances"].split(",")
        if item.strip()
    ]
    container: dict[str, Any] = {
        "image": image,
        "command": list(bootstrap["command"]),
        "args": list(bootstrap["args"]),
        "env": env_rows,
        "resources": {
            "limits": {
                "cpu": bootstrap["cpu"],
                "memory": bootstrap["memory"],
            }
        },
        "volumeMounts": [{"name": "cloudsql", "mountPath": "/cloudsql"}],
    }
    task_template: dict[str, Any] = {
        "containers": [container],
        "volumes": [
            {
                "name": "cloudsql",
                "cloudSqlInstance": {"instances": cloud_sql_instances},
            }
        ],
        "serviceAccount": bootstrap["service_account"],
        "maxRetries": bootstrap["max_retries"],
    }
    task_timeout = job["task_timeout_seconds"]
    if task_timeout is not None:
        task_template["timeout"] = f"{task_timeout}s"
    execution_template: dict[str, Any] = {"template": task_template}
    if for_create:
        execution_template["taskCount"] = 1
    return {"template": execution_template}


_RUN_JOB_V2_MUTABLE_KEYS = (
    "labels",
    "annotations",
    "launchStage",
    "binaryAuthorization",
    "client",
    "clientVersion",
)
_RUN_JOB_V2_TEMPLATE_MUTABLE_KEYS = (
    "labels",
    "annotations",
    "parallelism",
    "taskCount",
)


def _merge_existing_run_job_v2_payload(
    existing: dict[str, Any],
    task_fields: dict[str, Any],
) -> dict[str, Any]:
    """Merge managed task fields onto an existing Cloud Run v2 Job body.

    Cloud Run Admin API v2 ``projects.locations.jobs.patch`` performs full
    resource replacement and rejects ``updateMask`` / ``update_mask`` query
    parameters (HTTP 400). Preserve unmanaged mutable job/template fields from
    ``existing`` while omitting server output-only fields.
    """
    body: dict[str, Any] = {}
    for key in _RUN_JOB_V2_MUTABLE_KEYS:
        if key in existing and existing[key] is not None:
            body[key] = copy.deepcopy(existing[key])
    existing_exec = existing.get("template")
    existing_exec_map = existing_exec if isinstance(existing_exec, dict) else {}
    execution_template: dict[str, Any] = {}
    for key in _RUN_JOB_V2_TEMPLATE_MUTABLE_KEYS:
        if key in existing_exec_map and existing_exec_map[key] is not None:
            execution_template[key] = copy.deepcopy(existing_exec_map[key])
    existing_task = existing_exec_map.get("template")
    merged_task = (
        copy.deepcopy(existing_task) if isinstance(existing_task, dict) else {}
    )
    merged_task.update(task_fields)
    execution_template["template"] = merged_task
    body["template"] = execution_template
    return body


def _rest_upsert_run_job(
    job: dict[str, Any],
    *,
    existing: dict[str, Any] | None,
    project: str,
    region: str,
    image: str,
    access_token: str,
) -> dict[str, Any]:
    run_job = job["run_job_name"]
    encoded = urllib_parse.quote(run_job, safe="")
    if job.get("bootstrap") is not None:
        if existing is not None:
            built = _build_run_job_v2_payload(job, image=image, for_create=False)
            payload = _merge_existing_run_job_v2_payload(
                existing, built["template"]["template"]
            )
            url = f"{RUN_V2_API}/projects/{project}/locations/{region}/jobs/{encoded}"
            operation = _gcp_rest_request(
                "PATCH", url, access_token=access_token, payload=payload
            )
        else:
            payload = _build_run_job_v2_payload(job, image=image, for_create=True)
            query = urllib_parse.urlencode({"jobId": run_job})
            url = f"{RUN_V2_API}/projects/{project}/locations/{region}/jobs?{query}"
            operation = _gcp_rest_request(
                "POST", url, access_token=access_token, payload=payload
            )
    elif existing is not None:
        existing_task = (existing.get("template") or {}).get("template") or {}
        containers = copy.deepcopy(existing_task.get("containers") or [{}])
        containers[0]["image"] = image
        task_fields: dict[str, Any] = {"containers": containers}
        task_timeout = job["task_timeout_seconds"]
        if task_timeout is not None:
            task_fields["timeout"] = f"{task_timeout}s"
        payload = _merge_existing_run_job_v2_payload(existing, task_fields)
        url = f"{RUN_V2_API}/projects/{project}/locations/{region}/jobs/{encoded}"
        operation = _gcp_rest_request(
            "PATCH",
            url,
            access_token=access_token,
            payload=payload,
        )
    else:
        raise InventoryError(
            f"Cloud Run job {run_job!r} is missing and has no "
            "checked-in bootstrap contract"
        )
    if not isinstance(operation, dict):
        raise InventoryError(f"Cloud Run job upsert returned invalid response for {run_job}")
    return _rest_wait_operation(operation, access_token=access_token)


def _rest_get_run_job_iam_policy(
    run_job: str,
    *,
    project: str,
    region: str,
    access_token: str,
) -> dict[str, Any]:
    encoded = urllib_parse.quote(run_job, safe="")
    url = (
        f"{RUN_V2_API}/projects/{project}/locations/{region}/jobs/"
        f"{encoded}:getIamPolicy"
    )
    policy = _gcp_rest_request("GET", url, access_token=access_token)
    if not isinstance(policy, dict):
        raise InventoryError(f"Cloud Run IAM policy response invalid for {run_job}")
    return policy


def _rest_set_run_job_iam_policy(
    run_job: str,
    *,
    policy: dict[str, Any],
    project: str,
    region: str,
    access_token: str,
) -> dict[str, Any]:
    encoded = urllib_parse.quote(run_job, safe="")
    url = (
        f"{RUN_V2_API}/projects/{project}/locations/{region}/jobs/"
        f"{encoded}:setIamPolicy"
    )
    result = _gcp_rest_request(
        "POST", url, access_token=access_token, payload={"policy": policy}
    )
    if not isinstance(result, dict):
        raise InventoryError(f"Cloud Run setIamPolicy response invalid for {run_job}")
    return result


def _rest_ensure_run_job_invokers(
    run_job: str,
    *,
    members: list[str],
    project: str,
    region: str,
    access_token: str,
) -> None:
    """Ensure every required unconditional roles/run.invoker member is granted."""
    for attempt in range(1, 4):
        policy = _rest_get_run_job_iam_policy(
            run_job, project=project, region=region, access_token=access_token
        )
        bindings = copy.deepcopy(policy.get("bindings") or [])
        if not isinstance(bindings, list):
            raise InventoryError(f"invalid IAM bindings for {run_job}")
        present: set[str] = set()
        target_binding: dict[str, Any] | None = None
        for binding in bindings:
            if (
                isinstance(binding, dict)
                and binding.get("role") == "roles/run.invoker"
                and not binding.get("condition")
            ):
                if target_binding is None:
                    target_binding = binding
                present.update(
                    member
                    for member in binding.get("members", [])
                    if isinstance(member, str)
                )
        missing = [member for member in members if member not in present]
        if not missing:
            return
        if target_binding is not None:
            existing_members = list(target_binding.get("members") or [])
            existing_members.extend(missing)
            target_binding["members"] = existing_members
        else:
            bindings.append({"role": "roles/run.invoker", "members": list(missing)})
        updated_policy: dict[str, Any] = {"bindings": bindings}
        if "etag" in policy:
            updated_policy["etag"] = policy["etag"]
        if "version" in policy:
            updated_policy["version"] = policy["version"]
        try:
            _rest_set_run_job_iam_policy(
                run_job,
                policy=updated_policy,
                project=project,
                region=region,
                access_token=access_token,
            )
            return
        except _RestConflictError:
            if attempt == 3:
                raise
            time.sleep(0.5 * attempt)


def _rest_list_latest_executions(
    run_job: str,
    *,
    project: str,
    region: str,
    access_token: str,
) -> list[dict[str, Any]]:
    encoded = urllib_parse.quote(run_job, safe="")
    url = (
        f"{RUN_V2_API}/projects/{project}/locations/{region}/jobs/"
        f"{encoded}/executions?pageSize=1"
    )
    payload = _gcp_rest_request("GET", url, access_token=access_token)
    rows = payload.get("executions", []) if isinstance(payload, dict) else None
    if not isinstance(rows, list):
        raise InventoryError(f"Cloud Run executions response invalid for {run_job}")
    return rows


def _extract_run_job_image_and_timeout(
    run_job: dict[str, Any],
) -> tuple[str, int | None]:
    """Extract only container image and task timeout without touching env/GSM refs."""
    if isinstance(run_job.get("template"), dict) and isinstance(
        run_job["template"].get("template"), dict
    ):
        task_spec = run_job["template"]["template"]
        containers = task_spec.get("containers") or [{}]
        container = containers[0] if isinstance(containers, list) and containers else {}
        return str(container.get("image") or ""), _duration_seconds(task_spec.get("timeout"))
    run_spec = (
        run_job.get("spec", {})
        .get("template", {})
        .get("spec", {})
        .get("template", {})
        .get("spec", {})
    )
    container = (run_spec.get("containers") or [{}])[0]
    return str(container.get("image") or ""), _duration_seconds(run_spec.get("timeoutSeconds"))


def _extract_run_job_contract(
    run_job: dict[str, Any], *, project: str
) -> dict[str, Any]:
    """Normalize Cloud Run Jobs v2 REST (or legacy v1 Knative) payloads."""
    if isinstance(run_job.get("template"), dict) and isinstance(
        run_job["template"].get("template"), dict
    ):
        task_spec = run_job["template"]["template"]
        containers = task_spec.get("containers") or [{}]
        container = containers[0] if isinstance(containers, list) and containers else {}
        actual_environment: dict[str, str] = {}
        gsm_refs: dict[str, str] = {}
        same_project_prefix = f"projects/{project}/secrets/"
        for item in container.get("env") or []:
            if not isinstance(item, dict):
                continue
            name = item.get("name")
            if not isinstance(name, str):
                continue
            ref_obj = (item.get("valueSource") or {}).get("secretKeyRef")
            if isinstance(ref_obj, dict):
                ref_name = str(ref_obj.get("secret", ""))
                if ref_name.startswith(same_project_prefix):
                    ref_name = ref_name.removeprefix(same_project_prefix)
                gsm_refs[name] = f"{ref_name}:{ref_obj.get('version', '')}"
            elif "valueSource" not in item and "valueFrom" not in item:
                value = item.get("value", "")
                if isinstance(value, str):
                    actual_environment[name] = value
        mounted_cloudsql_volumes = {
            mount.get("name")
            for mount in container.get("volumeMounts") or []
            if isinstance(mount, dict)
            and mount.get("mountPath") == "/cloudsql"
            and isinstance(mount.get("name"), str)
        }
        cloud_sql_instances: list[str] = []
        for volume in task_spec.get("volumes") or []:
            if not isinstance(volume, dict):
                continue
            sql = volume.get("cloudSqlInstance")
            if (
                isinstance(sql, dict)
                and volume.get("name") in mounted_cloudsql_volumes
                and isinstance(sql.get("instances"), list)
            ):
                cloud_sql_instances.extend(
                    str(instance) for instance in sql["instances"]
                )
        resources = (container.get("resources") or {}).get("limits") or {}
        raw_retries = task_spec.get("maxRetries", 0)
        max_retries = (
            raw_retries
            if not isinstance(raw_retries, bool) and isinstance(raw_retries, int)
            else None
        )
        return {
            "image": str(container.get("image") or ""),
            "timeout_seconds": _duration_seconds(task_spec.get("timeout")),
            "command": list(container.get("command") or []),
            "args": list(container.get("args") or []),
            "environment": actual_environment,
            "secrets": gsm_refs,
            "service_account": task_spec.get("serviceAccount"),
            "cloud_sql_instances": ",".join(cloud_sql_instances),
            "cpu": str(resources.get("cpu", "")),
            "memory": str(resources.get("memory", "")),
            "max_retries": max_retries,
        }

    # Legacy Knative v1 shape (retained for compatibility with existing fixtures).
    run_spec = (
        run_job.get("spec", {})
        .get("template", {})
        .get("spec", {})
        .get("template", {})
        .get("spec", {})
    )
    container = (run_spec.get("containers") or [{}])[0]
    actual_environment = {}
    gsm_refs = {}
    for item in container.get("env", []):
        name = item.get("name")
        if not isinstance(name, str):
            continue
        ref_obj = (item.get("valueFrom") or {}).get("secretKeyRef")
        if isinstance(ref_obj, dict):
            gsm_refs[name] = f"{ref_obj.get('name', '')}:{ref_obj.get('key', '')}"
        elif isinstance(item.get("value"), str):
            actual_environment[name] = item["value"]
    annotations = (
        run_job.get("spec", {})
        .get("template", {})
        .get("metadata", {})
        .get("annotations", {})
    )
    resources = container.get("resources", {}).get("limits", {})
    return {
        "image": str(container.get("image") or ""),
        "timeout_seconds": _duration_seconds(run_spec.get("timeoutSeconds")),
        "command": list(container.get("command", [])),
        "args": list(container.get("args", [])),
        "environment": actual_environment,
        "secrets": gsm_refs,
        "service_account": run_spec.get("serviceAccountName"),
        "cloud_sql_instances": annotations.get("run.googleapis.com/cloudsql-instances"),
        "cpu": str(resources.get("cpu", "")),
        "memory": str(resources.get("memory", "")),
        "max_retries": run_spec.get("maxRetries"),
    }


def _reconcile_single_job(
    job: dict[str, Any],
    *,
    project: str,
    region: str,
    location: str,
    image: str,
    invoker: str,
    access_token: str,
    abort_event: threading.Event,
) -> None:
    if abort_event.is_set():
        return
    run_job = job["run_job_name"]
    scheduler = job["scheduler_name"]
    with _PRINT_LOCK:
        print(f"converging {scheduler} -> {run_job}", flush=True)
    scheduler_before: dict[str, Any] | None = None
    scheduler_checked = False
    if (
        scheduler == PRIVATE_PROJECTION_SCHEDULER
        and job["desired_state"] == "ENABLED"
    ):
        scheduler_before = _rest_get_scheduler_job(
            scheduler,
            project=project,
            location=location,
            access_token=access_token,
            allow_not_found=True,
        )
        scheduler_checked = True
        if scheduler_before is None:
            raise InventoryError(
                "private cadence cannot be created enabled; hold it paused"
            )
        if scheduler_before.get("state") != "ENABLED":
            raise InventoryError(
                "private cadence must remain paused until the evidence-checked "
                "resume command succeeds"
            )
    if abort_event.is_set():
        return
    existing_job = _rest_get_run_job(
        run_job,
        project=project,
        region=region,
        access_token=access_token,
        allow_not_found=True,
    )
    if abort_event.is_set():
        return
    _rest_upsert_run_job(
        job,
        existing=existing_job,
        project=project,
        region=region,
        image=image,
        access_token=access_token,
    )
    if abort_event.is_set():
        return
    required_members = [
        f"serviceAccount:{invoker}",
        *(
            f"serviceAccount:{account}"
            for account in job.get("additional_invoker_service_accounts", [])
        ),
    ]
    _rest_ensure_run_job_invokers(
        run_job,
        members=required_members,
        project=project,
        region=region,
        access_token=access_token,
    )
    if abort_event.is_set():
        return
    if not scheduler_checked:
        scheduler_before = _rest_get_scheduler_job(
            scheduler,
            project=project,
            location=location,
            access_token=access_token,
            allow_not_found=True,
        )
    if abort_event.is_set():
        return
    scheduler_after_update = _rest_upsert_scheduler_job(
        job,
        exists=scheduler_before is not None,
        project=project,
        region=region,
        location=location,
        invoker=invoker,
        access_token=access_token,
    )
    actual_state = scheduler_after_update.get("state")
    if not actual_state:
        refreshed = _rest_get_scheduler_job(
            scheduler,
            project=project,
            location=location,
            access_token=access_token,
        )
        actual_state = refreshed.get("state") if isinstance(refreshed, dict) else None
    if actual_state != job["desired_state"]:
        state_action = "pause" if job["desired_state"] == "PAUSED" else "resume"
        if scheduler == PRIVATE_PROJECTION_SCHEDULER and state_action == "resume":
            raise InventoryError(
                "private cadence must remain paused until the evidence-checked "
                "resume command succeeds"
            )
        if abort_event.is_set():
            return
        _rest_set_scheduler_state(
            scheduler,
            action=state_action,
            project=project,
            location=location,
            access_token=access_token,
        )


def _pause_legacy_scheduler(
    scheduler: str,
    *,
    project: str,
    location: str,
    access_token: str,
) -> None:
    existing = _rest_get_scheduler_job(
        scheduler,
        project=project,
        location=location,
        access_token=access_token,
        allow_not_found=True,
    )
    if existing is not None:
        _rest_set_scheduler_state(
            scheduler,
            action="pause",
            project=project,
            location=location,
            access_token=access_token,
        )
        with _PRINT_LOCK:
            print(f"paused superseded scheduler {scheduler}", flush=True)


def reconcile(
    inventory: dict[str, Any],
    *,
    project: str,
    region: str,
    image: str,
    access_token: str | None = None,
) -> None:
    if project != inventory["production_project"]:
        raise InventoryError(
            f"project {project!r} does not match inventory production_project"
        )
    if not DIGEST_IMAGE.fullmatch(image):
        raise InventoryError("--image must be an immutable @sha256 reference")
    location = inventory["location"]
    invoker = inventory["invoker_service_account"]
    token = (
        _validate_access_token(access_token)
        if access_token is not None
        else get_access_token()
    )
    jobs = inventory["jobs"]
    abort_event = threading.Event()
    worker_count = min(MAX_REST_WORKERS, max(1, len(jobs)))

    def run_job_reconcile(job: dict[str, Any]) -> None:
        try:
            _reconcile_single_job(
                job,
                project=project,
                region=region,
                location=location,
                image=image,
                invoker=invoker,
                access_token=token,
                abort_event=abort_event,
            )
        except BaseException:
            abort_event.set()
            raise

    first_error: Exception | None = None
    if worker_count == 1:
        for job in jobs:
            run_job_reconcile(job)
    else:
        with ThreadPoolExecutor(max_workers=worker_count) as pool:
            futures = [pool.submit(run_job_reconcile, job) for job in jobs]
            for future in futures:
                try:
                    future.result()
                except Exception as exc:
                    if first_error is None:
                        first_error = exc
        if first_error is not None:
            raise first_error

    errors, _summary = inspect_live(
        inventory,
        project=project,
        region=region,
        expected_image=image,
        access_token=token,
    )
    if errors:
        raise InventoryError(
            "refusing legacy pause; canonical drift remains:\n- " + "\n- ".join(errors)
        )
    legacy_schedulers = inventory.get("legacy_schedulers_to_pause", [])
    if legacy_schedulers:
        legacy_workers = min(MAX_REST_WORKERS, len(legacy_schedulers))
        if legacy_workers == 1:
            for scheduler in legacy_schedulers:
                _pause_legacy_scheduler(
                    scheduler, project=project, location=location, access_token=token
                )
        else:
            with ThreadPoolExecutor(max_workers=legacy_workers) as pool:
                futures = [
                    pool.submit(
                        _pause_legacy_scheduler,
                        scheduler,
                        project=project,
                        location=location,
                        access_token=token,
                    )
                    for scheduler in legacy_schedulers
                ]
                for future in futures:
                    future.result()


def _inspect_single_job(
    job: dict[str, Any],
    *,
    project: str,
    region: str,
    location: str,
    invoker: str,
    expected_image: str,
    audit_attempts: bool,
    access_token: str,
) -> tuple[list[str], dict[str, Any]]:
    expected_member = f"serviceAccount:{invoker}"
    scheduler_name = job["scheduler_name"]
    run_job_name = job["run_job_name"]
    scheduler = _rest_get_scheduler_job(
        scheduler_name,
        project=project,
        location=location,
        access_token=access_token,
    )
    if not isinstance(scheduler, dict):
        raise InventoryError(f"Cloud Scheduler job {scheduler_name!r} is unavailable")
    run_job = _rest_get_run_job(
        run_job_name,
        project=project,
        region=region,
        access_token=access_token,
    )
    if not isinstance(run_job, dict):
        raise InventoryError(f"Cloud Run job {run_job_name!r} is unavailable")
    policy = _rest_get_run_job_iam_policy(
        run_job_name,
        project=project,
        region=region,
        access_token=access_token,
    )
    executions: list[dict[str, Any]] = []
    if audit_attempts:
        executions = _rest_list_latest_executions(
            run_job_name,
            project=project,
            region=region,
            access_token=access_token,
        )
    target = scheduler.get("httpTarget", {})
    contract = _extract_run_job_contract(run_job, project=project)
    actual_image, actual_timeout = _extract_run_job_image_and_timeout(run_job)
    actual_member = target.get("oauthToken", {}).get("serviceAccountEmail")
    checks = {
        "state": scheduler.get("state") == job["desired_state"],
        "schedule": scheduler.get("schedule") == job["schedule"],
        "time_zone": scheduler.get("timeZone") == job["time_zone"],
        "uri": target.get("uri") == scheduler_uri(project, region, run_job_name),
        "identity": actual_member == invoker,
        "image": actual_image == expected_image,
        "invoker_iam": any(
            binding.get("role") == "roles/run.invoker"
            and expected_member in binding.get("members", [])
            for binding in policy.get("bindings", [])
        ),
    }
    expected_timeout = job["task_timeout_seconds"]
    checks["additional_invoker_iam"] = all(
        any(
            binding.get("role") == "roles/run.invoker"
            and f"serviceAccount:{account}" in binding.get("members", [])
            and not binding.get("condition")
            for binding in policy.get("bindings", [])
        )
        for account in job.get("additional_invoker_service_accounts", [])
    )
    if expected_timeout is not None:
        checks["task_timeout"] = actual_timeout == expected_timeout
    retry = job.get("retry")
    if retry is not None:
        actual_retry = scheduler.get("retryConfig") or {}
        checks["retry_config"] = all(
            (
                actual_retry.get("retryCount") == retry["max_retry_attempts"],
                _duration_seconds(actual_retry.get("maxRetryDuration"))
                == retry["max_retry_duration_seconds"],
                _duration_seconds(actual_retry.get("minBackoffDuration"))
                == retry["min_backoff_seconds"],
                _duration_seconds(actual_retry.get("maxBackoffDuration"))
                == retry["max_backoff_seconds"],
                actual_retry.get("maxDoublings") == retry["max_doublings"],
            )
        )
    bootstrap = job.get("bootstrap")
    if bootstrap is not None:
        expected_cpu = _cpu_millicores(bootstrap["cpu"])
        actual_cpu = _cpu_millicores(contract["cpu"])
        cpu_matches = (
            expected_cpu is not None and actual_cpu == expected_cpu
            if expected_cpu is not None
            else contract["cpu"] == bootstrap["cpu"]
        )
        checks["bootstrap_contract"] = all(
            (
                contract["command"] == bootstrap["command"],
                contract["args"] == bootstrap["args"],
                contract["environment"] == bootstrap["environment"],
                contract["secrets"] == bootstrap["secrets"],
                contract["service_account"] == bootstrap["service_account"],
                contract["cloud_sql_instances"] == bootstrap["cloud_sql_instances"],
                cpu_matches,
                contract["memory"] == bootstrap["memory"],
                contract["max_retries"] == bootstrap["max_retries"],
            )
        )
    scheduler_status = scheduler.get("status") or {}
    last_attempt = str(scheduler.get("lastAttemptTime") or "")
    scheduler_attempt_required = job["desired_state"] == "ENABLED"
    if audit_attempts and scheduler_attempt_required:
        checks["natural_or_canary_attempt"] = bool(last_attempt)
        checks["scheduler_delivery"] = not scheduler_status.get("code")
    job_errors = [
        f"{scheduler_name}: {check} drift"
        for check, passed in checks.items()
        if not passed
    ]
    summary: dict[str, Any] = {
        "scheduler": scheduler_name,
        "run_job": run_job_name,
        "state": str(scheduler.get("state", "")),
        "desired_state": job["desired_state"],
        "schedule": str(scheduler.get("schedule", "")),
        "time_zone": str(scheduler.get("timeZone", "")),
        # Report the reviewed inventory identity, never a value read from the
        # scheduler's OAuth token configuration.
        "identity": invoker if checks["identity"] else "mismatch",
        "image": str(actual_image),
        "task_timeout_seconds": str(actual_timeout or ""),
        "configuration": "pass" if all(checks.values()) else "fail",
    }
    if audit_attempts:
        summary.update(
            {
                "last_attempt": last_attempt,
                "scheduler_delivery": (
                    ("pass" if not scheduler_status.get("code") else "fail")
                    if scheduler_attempt_required
                    else "not_required_paused"
                ),
                "latest_execution": summarize_execution(executions),
            }
        )
    return job_errors, summary


def inspect_live(
    inventory: dict[str, Any],
    *,
    project: str,
    region: str,
    expected_image: str,
    audit_attempts: bool = False,
    access_token: str | None = None,
) -> tuple[list[str], dict[str, Any]]:
    location = inventory["location"]
    invoker = inventory["invoker_service_account"]
    token = (
        _validate_access_token(access_token)
        if access_token is not None
        else get_access_token()
    )
    jobs = inventory["jobs"]
    worker_count = min(MAX_REST_WORKERS, max(1, len(jobs)))

    def inspect_job(job: dict[str, Any]) -> tuple[list[str], dict[str, Any]]:
        return _inspect_single_job(
            job,
            project=project,
            region=region,
            location=location,
            invoker=invoker,
            expected_image=expected_image,
            audit_attempts=audit_attempts,
            access_token=token,
        )

    if worker_count == 1:
        results = [inspect_job(job) for job in jobs]
    else:
        with ThreadPoolExecutor(max_workers=worker_count) as pool:
            futures = [pool.submit(inspect_job, job) for job in jobs]
            results = [future.result() for future in futures]

    errors: list[str] = []
    summaries: list[dict[str, Any]] = []
    for job_errors, summary in results:
        errors.extend(job_errors)
        summaries.append(summary)
    return errors, {"jobs": summaries, "result": "pass" if not errors else "fail"}


def _duration_seconds(value: object) -> int | None:
    """Normalize Cloud Run's integer or protobuf-duration JSON rendering."""
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, str):
        match = re.fullmatch(r"(\d+)(?:s)?", value.strip())
        if match:
            return int(match.group(1))
    return None


def summarize_execution(executions: object) -> dict[str, str]:
    """Return a bounded operational result without treating a job failure as IAM drift."""
    if not isinstance(executions, list) or not executions:
        return {"name": "", "created_at": "", "completed_at": "", "outcome": "missing"}
    execution = executions[0]
    if not isinstance(execution, dict):
        return {"name": "", "created_at": "", "completed_at": "", "outcome": "unknown"}
    if isinstance(execution.get("name"), str) and "metadata" not in execution:
        conditions = execution.get("conditions") or []
        completed = next(
            (
                condition
                for condition in conditions
                if isinstance(condition, dict) and condition.get("type") == "Completed"
            ),
            {},
        )
        condition_state = str(completed.get("state") or "").upper()
        if execution.get("succeededCount") or condition_state == "CONDITION_SUCCEEDED":
            outcome = "succeeded"
        elif execution.get("failedCount") or condition_state == "CONDITION_FAILED":
            outcome = "failed"
        else:
            outcome = "running_or_unknown"
        return {
            "name": str(execution.get("name") or "").rsplit("/", 1)[-1],
            "created_at": str(execution.get("createTime") or ""),
            "completed_at": str(execution.get("completionTime") or ""),
            "outcome": outcome,
        }
    metadata = execution.get("metadata") or {}
    status = execution.get("status") or {}
    conditions = status.get("conditions") or []
    completed = next(
        (
            condition
            for condition in conditions
            if isinstance(condition, dict) and condition.get("type") == "Completed"
        ),
        {},
    )
    condition_status = str(completed.get("status") or "").lower()
    if status.get("succeededCount") or condition_status == "true":
        outcome = "succeeded"
    elif status.get("failedCount") or condition_status == "false":
        outcome = "failed"
    else:
        outcome = "running_or_unknown"
    return {
        "name": str(metadata.get("name") or ""),
        "created_at": str(metadata.get("creationTimestamp") or ""),
        "completed_at": str(status.get("completionTime") or ""),
        "outcome": outcome,
    }


def _selected_job(inventory: dict[str, Any], scheduler: str) -> dict[str, Any]:
    for job in inventory["jobs"]:
        if job["scheduler_name"] == scheduler:
            return job
    raise InventoryError("rollout guard requires a canonical scheduler")


def _unfinished_executions(payload: object, *, job_name: str) -> list[str]:
    # Read the unfiltered history: a newest-only sample can hide an older worker.
    if (
        not isinstance(payload, list)
        or len(payload) >= EXECUTION_DRAIN_SCAN_SENTINEL
    ):
        raise InventoryError("execution inventory is invalid or truncated")
    unfinished: list[str] = []
    seen: set[str] = set()
    for row in payload:
        if not isinstance(row, dict):
            raise InventoryError("invalid execution record")
        metadata, status = row.get("metadata"), row.get("status", {})
        if not isinstance(metadata, dict) or not isinstance(status, dict):
            raise InventoryError("invalid execution metadata/status")
        name = metadata.get("name")
        labels = metadata.get("labels", {})
        if (
            not isinstance(name, str)
            or not name
            or name in seen
            or not isinstance(labels, dict)
            or labels.get("run.googleapis.com/job") != job_name
        ):
            raise InventoryError(
                "execution identity is missing, duplicated or mismatched"
            )
        seen.add(name)
        completed = status.get("completionTime")
        running = status.get("runningCount", 0)
        if isinstance(running, bool) or not isinstance(running, int) or running < 0:
            raise InventoryError("invalid execution running count")
        if completed:
            try:
                parsed = datetime.fromisoformat(completed.replace("Z", "+00:00"))
                if parsed.tzinfo is None:
                    raise ValueError("missing timezone")
            except (AttributeError, TypeError, ValueError) as exc:
                raise InventoryError("invalid execution completion time") from exc
        if not completed or running:
            unfinished.append(name)
    return unfinished


def _run_v2_get(url: str, *, access_token: str, timeout: float) -> Any:
    request = urllib_request.Request(
        url,
        headers={
            "Accept": "application/json",
            "Authorization": f"Bearer {access_token.strip()}",
        },
    )
    try:
        with urllib_request.urlopen(request, timeout=timeout) as response:
            return json.loads(response.read().decode("utf-8"))
    except (
        json.JSONDecodeError,
        OSError,
        TimeoutError,
        UnicodeDecodeError,
        urllib_error.URLError,
    ) as exc:
        raise InventoryError("Cloud Run execution inventory request failed") from exc


def _latest_job_executions_v2(
    *,
    job_name: str,
    project: str,
    region: str,
    access_token: str,
) -> list[dict[str, str]]:
    """Read one bounded v2 page of the newest executions, newest first.

    The v2 executions.list contract is "sorted by creation time, descending".
    Exactly one page of RESUME_EXECUTION_PAGE_SIZE rows is requested; a longer
    page is refused and later pages are never followed. Callers still verify the
    order, uniqueness and the job's latestCreatedExecution independently.
    """

    if not access_token.strip():
        raise InventoryError("gcloud returned an empty access token")
    parent = f"projects/{project}/locations/{region}/jobs/{job_name}/executions"
    query = urllib_parse.urlencode({
        "pageSize": RESUME_EXECUTION_PAGE_SIZE,
        "fields": "executions(name,job,createTime),nextPageToken",
    })
    payload = _run_v2_get(
        f"https://run.googleapis.com/v2/{parent}?{query}",
        access_token=access_token,
        timeout=30,
    )
    rows = payload.get("executions", []) if isinstance(payload, dict) else None
    if not isinstance(rows, list) or len(rows) > RESUME_EXECUTION_PAGE_SIZE:
        raise InventoryError("Cloud Run returned an invalid latest execution page")
    latest: list[dict[str, str]] = []
    for row in rows:
        name = row.get("name") if isinstance(row, dict) else None
        if (
            not isinstance(name, str)
            or not name.startswith(f"{parent}/")
            or row.get("job") != job_name
            or not isinstance(row.get("createTime"), str)
        ):
            raise InventoryError("Cloud Run returned a mismatched execution identity")
        latest.append(
            {"name": name.rsplit("/", 1)[-1], "createTime": row["createTime"]}
        )
    return latest


def _list_job_executions_v2(
    *,
    job_name: str,
    project: str,
    region: str,
    access_token: str,
    timeout: float,
) -> list[dict[str, Any]]:
    """Read the complete retained execution inventory through bounded API pages."""

    if not access_token.strip():
        raise InventoryError("gcloud returned an empty access token")
    deadline = time.monotonic() + timeout
    parent = (
        f"projects/{project}/locations/{region}/jobs/{job_name}/executions"
    )
    endpoint = f"https://run.googleapis.com/v2/{parent}"
    fields = (
        "executions(name,job,createTime,completionTime,runningCount),"
        "nextPageToken"
    )
    page_token = ""
    seen_page_tokens: set[str] = set()
    executions: list[dict[str, Any]] = []

    while True:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise InventoryError("Cloud Run execution inventory deadline exceeded")
        query: dict[str, str | int] = {
            "pageSize": min(
                EXECUTION_API_PAGE_SIZE,
                EXECUTION_DRAIN_SCAN_SENTINEL - len(executions),
            ),
            "fields": fields,
        }
        if page_token:
            query["pageToken"] = page_token
        payload = _run_v2_get(
            f"{endpoint}?{urllib_parse.urlencode(query)}",
            access_token=access_token,
            timeout=min(30, remaining),
        )
        if not isinstance(payload, dict) or not isinstance(
            payload.get("executions", []), list
        ):
            raise InventoryError("Cloud Run returned an invalid execution inventory")
        for execution in payload.get("executions", []):
            if not isinstance(execution, dict):
                raise InventoryError("Cloud Run returned an invalid execution record")
            name = execution.get("name")
            job = execution.get("job")
            if not isinstance(name, str) or not name.startswith(f"{parent}/"):
                raise InventoryError("Cloud Run returned a mismatched execution identity")
            executions.append(
                {
                    "metadata": {
                        "name": name.rsplit("/", 1)[-1],
                        "labels": {"run.googleapis.com/job": job},
                    },
                    "status": {
                        **(
                            {"completionTime": execution["completionTime"]}
                            if "completionTime" in execution
                            else {}
                        ),
                        "runningCount": execution.get("runningCount", 0),
                    },
                }
            )
            if len(executions) >= EXECUTION_DRAIN_SCAN_SENTINEL:
                raise InventoryError("execution inventory is invalid or truncated")
        next_page_token = payload.get("nextPageToken", "")
        if not next_page_token:
            return executions
        if (
            not isinstance(next_page_token, str)
            or next_page_token in seen_page_tokens
        ):
            raise InventoryError("Cloud Run returned an invalid execution page token")
        seen_page_tokens.add(next_page_token)
        page_token = next_page_token


def quiesce(
    inventory: dict[str, Any],
    *,
    scheduler: str,
    project: str,
    region: str,
    wait_seconds: int = 180,
    allow_missing: bool = False,
) -> dict[str, Any]:
    job = _selected_job(inventory, scheduler)
    if not 5 <= wait_seconds <= 600:
        raise InventoryError("drain wait must be between 5 and 600 seconds")
    if allow_missing and not scheduler_exists(
        scheduler, project=project, location=region
    ):
        if run_job_exists(job["run_job_name"], project=project, region=region):
            raise InventoryError(
                "missing scheduler has an existing job; cannot certify its drain"
            )
        return {
            "scheduler": scheduler,
            "absent": True,
            "drained": True,
            "observed_executions": [],
        }
    deadline = time.monotonic() + wait_seconds

    # Hosted and Windows gcloud control-plane calls can exceed 30 seconds.
    # Keep each call bounded by both the per-call cap and the drain deadline.
    access_token = run_gcloud(
        ["auth", "print-access-token"], timeout=min(90, wait_seconds)
    )
    if not isinstance(access_token, str) or not access_token.strip():
        raise InventoryError("gcloud returned an empty access token")

    def call(arguments: list[str], *, expect_json: bool = False) -> Any:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise InventoryError(
                "execution drain deadline exceeded; scheduler remains paused; "
                "rerun this release after inspecting the active executions"
            )
        return run_gcloud(
            arguments, expect_json=expect_json, timeout=min(90, remaining)
        )

    location = ["--project", project, "--location", region]
    call(["scheduler", "jobs", "pause", scheduler, *location, "--quiet"])
    consecutive_clean = 0
    observed: set[str] = set()
    while True:
        state = call(
            ["scheduler", "jobs", "describe", scheduler, *location, "--format=json"],
            expect_json=True,
        )
        if (
            not isinstance(state, dict)
            or state.get("state") != "PAUSED"
            or state.get("httpTarget", {}).get("uri")
            != scheduler_uri(project, region, job["run_job_name"])
        ):
            raise InventoryError("scheduler pause/target could not be verified")
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise InventoryError(
                "execution drain deadline exceeded; scheduler remains paused; "
                "rerun this release after inspecting the active executions"
            )
        executions = _list_job_executions_v2(
            job_name=job["run_job_name"],
            project=project,
            region=region,
            access_token=access_token,
            timeout=remaining,
        )
        active = _unfinished_executions(executions, job_name=job["run_job_name"])
        observed.update(active)
        consecutive_clean = 0 if active else consecutive_clean + 1
        if consecutive_clean == 2:
            return {
                "scheduler": scheduler,
                "state": "PAUSED",
                "drained": True,
                "observed_executions": sorted(observed),
                "clean_samples": 2,
            }
        time.sleep(min(5, max(0, deadline - time.monotonic())))


def _evidence_time(value: object, label: str) -> datetime:
    if not isinstance(value, str) or not value:
        raise InventoryError(f"missing {label} timestamp")
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as exc:
        raise InventoryError(f"invalid {label} timestamp") from exc
    if parsed.tzinfo is None:
        raise InventoryError(f"timezone-free {label} timestamp")
    return parsed.astimezone(UTC)


def _active_prod_verification() -> None:
    for status in ("queued", "in_progress", "waiting", "requested", "pending"):
        runs = _run_gh([
            "run", "list", "--repo", PROD_VERIFY_REPOSITORY,
            "--workflow", PROD_VERIFY_WORKFLOW, "--status", status,
            "--limit", "1", "--json", "databaseId",
        ])
        if not isinstance(runs, list):
            raise InventoryError("invalid active prod-verify inventory")
        if runs:
            raise InventoryError("prod-verify is active; private cadence stays paused")


def _successful_qa_dispatch(release_sha: str, qa_run_id: int) -> tuple[datetime, str]:
    if not RELEASE_SHA.fullmatch(release_sha) or qa_run_id <= 0:
        raise InventoryError("private resume requires an exact release SHA and QA run ID")
    _active_prod_verification()
    latest = _run_gh([
        "run", "list", "--repo", PROD_VERIFY_REPOSITORY,
        "--workflow", PROD_VERIFY_WORKFLOW, "--event", "workflow_dispatch",
        "--limit", "1", "--json", "databaseId,event,headSha,status,conclusion",
    ])
    if (
        not isinstance(latest, list) or len(latest) != 1
        or latest[0].get("databaseId") != qa_run_id
        or latest[0].get("event") != "workflow_dispatch"
        or latest[0].get("headSha") != release_sha
        or latest[0].get("status") != "completed"
        or latest[0].get("conclusion") != "success"
    ):
        raise InventoryError("latest exact-SHA prod-verify dispatch is not successful")
    detail = _run_gh([
        "run", "view", str(qa_run_id), "--repo", PROD_VERIFY_REPOSITORY,
        "--json", "databaseId,event,headSha,status,conclusion,workflowName,jobs",
    ])
    if (
        not isinstance(detail, dict)
        or detail.get("databaseId") != qa_run_id
        or detail.get("event") != "workflow_dispatch"
        or detail.get("headSha") != release_sha
        or detail.get("status") != "completed"
        or detail.get("conclusion") != "success"
        or detail.get("workflowName") != "Prod verification (Playwright)"
    ):
        raise InventoryError("prod-verify dispatch identity changed or is incomplete")
    jobs = detail.get("jobs")
    required = {
        "Resolve exact production release",
        "Prod Playwright (tester)",
        "Prod Playwright (public-pages)",
        "Prod Playwright (test-legal-readonly)",
        "Prod Playwright (tester-catalog)",
        "Prod Playwright (legacy)",
        "Prod Playwright (supporting)",
        "Prod Playwright (patent-statute)",
        "Prod Playwright (test-legal-core-a)",
        "Prod Playwright (test-legal-core-b)",
        "Prod Playwright (test-legal-batches-a)",
        "Prod Playwright (test-legal-batches-b)",
        "Prod Playwright (test-legal-recent)",
        "Prod Playwright (nova-dec03)",
        "Record exact-release evidence",
    }
    if not isinstance(jobs, list):
        raise InventoryError("prod-verify job evidence is missing")
    role_by_name = {name: name for name in required}
    # Admit only these reviewed one-value matrix display shapes. Retired
    # unsplit or superseded job names are never substitutes for current roles.
    role_by_name.update({
        "Prod Playwright (tester) (tester)": "Prod Playwright (tester)",
        "Prod Playwright (public-pages) (public-pages)": "Prod Playwright (public-pages)",
        "Prod Playwright (test-legal-readonly) (test-legal-readonly)":
        "Prod Playwright (test-legal-readonly)",
        "Prod Playwright (test-legal-core-a) (test-legal-core-a)":
        "Prod Playwright (test-legal-core-a)",
        "Prod Playwright (test-legal-core-b) (test-legal-core-b)":
        "Prod Playwright (test-legal-core-b)",
        "Prod Playwright (test-legal-batches-a) (test-legal-batches-a)":
        "Prod Playwright (test-legal-batches-a)",
        "Prod Playwright (test-legal-batches-b) (test-legal-batches-b)":
        "Prod Playwright (test-legal-batches-b)",
        "Prod Playwright (test-legal-recent) (test-legal-recent)":
        "Prod Playwright (test-legal-recent)",
        "Prod Playwright (nova-dec03) (nova-dec03)": "Prod Playwright (nova-dec03)",
    })
    completed: list[datetime] = []
    successful: set[str] = set()
    seen_ids: set[int] = set()
    seen_names: set[str] = set()
    release_job_id: int | None = None
    for job in jobs:
        if not isinstance(job, dict):
            raise InventoryError("invalid prod-verify job evidence")
        name, job_id = job.get("name"), job.get("databaseId")
        if (
            not isinstance(name, str) or name in seen_names
            or type(job_id) is not int or job_id <= 0 or job_id in seen_ids
        ):
            raise InventoryError("prod-verify required QA job identity is invalid or duplicated")
        seen_names.add(name)
        seen_ids.add(job_id)
        if name == "Scheduled read-only statute verification":
            continue
        role = role_by_name.get(name)
        if role is None or role in successful:
            raise InventoryError("prod-verify required QA job name is unknown or duplicated")
        if job.get("status") != "completed" or job.get("conclusion") != "success":
            raise InventoryError("prod-verify did not complete every required QA job")
        started = _evidence_time(job.get("startedAt"), "QA job start")
        ended = _evidence_time(job.get("completedAt"), "QA job completion")
        if not started <= ended <= datetime.now(UTC):
            raise InventoryError("prod-verify required QA job timing is invalid")
        successful.add(role)
        completed.append(ended)
        if role == "Resolve exact production release":
            release_job_id = job_id
    if successful != required:
        raise InventoryError("prod-verify did not complete every required QA job")
    if not isinstance(release_job_id, int) or release_job_id <= 0:
        raise InventoryError("prod-verify release identity job is missing")
    release_log = _run_gh_text([
        "run", "view", str(qa_run_id), "--repo", PROD_VERIFY_REPOSITORY,
        "--job", str(release_job_id), "--log",
    ])
    recorded_shas = set(re.findall(r"\brelease_sha=([a-f0-9]{40})\b", release_log))
    if recorded_shas != {release_sha}:
        raise InventoryError("prod-verify did not record the exact serving SHA")
    api_revisions = set(re.findall(r"\bapi_revision=(caseops-api-[a-z0-9-]+)\b", release_log))
    if len(api_revisions) != 1:
        raise InventoryError("prod-verify did not record one serving API revision")
    qa_completed = max(completed)
    if qa_completed > datetime.now(UTC):
        raise InventoryError("prod-verify completion is future-dated")
    return qa_completed, api_revisions.pop()


def _clean_maintenance_record(record: object, *, second: bool) -> dict[str, Any]:
    if not isinstance(record, dict):
        raise InventoryError("maintenance log has no structured record")
    if (
        record.get("mode") != "maintain"
        or record.get("status") != "ok"
        or record.get("severity") != "INFO"
        or record.get("release_blocked") is not False
        or record.get("event_lag_slo_seconds") != 300
        or record.get("candidate_scan_truncated") is not False
        or record.get("error_code")
    ):
        raise InventoryError("maintenance execution is blocked or incomplete")
    candidates = record.get("candidate_company_count")
    rebuilds = record.get("rebuild_count")
    companies = record.get("companies")
    if (
        isinstance(candidates, bool) or not isinstance(candidates, int)
        or not 0 <= candidates <= 50
        or isinstance(rebuilds, bool) or not isinstance(rebuilds, int)
        or not 0 <= rebuilds <= 5
        or not isinstance(companies, list) or len(companies) != candidates
        or (second and rebuilds != 0)
    ):
        raise InventoryError("maintenance candidate/rebuild accounting is invalid")
    rebuilt = 0
    for company in companies:
        if not isinstance(company, dict):
            raise InventoryError("invalid maintenance company record")
        if company.get("rebuilt") is True:
            rebuilt += 1
        elif company.get("rebuilt") is not False:
            raise InventoryError("maintenance rebuild result is missing")
        if (
            company.get("blockers_after") != []
            or company.get("repair_deferred") is not False
            or company.get("repair_lag_slo_breached") is not False
            or company.get("lag_slo_breached_before_recovery") is not False
            or company.get("error_code")
        ):
            raise InventoryError("maintenance retained a blocker, deferral or SLO breach")
        for field in ("pending_event_count_after", "failed_event_count_after"):
            count = company.get(field)
            if isinstance(count, bool) or not isinstance(count, int) or count != 0:
                raise InventoryError("maintenance retained pending or failed events")
        for field in (
            "oldest_pending_lag_seconds_before", "oldest_repair_lag_seconds_after"
        ):
            lag = company.get(field)
            if lag is not None and (
                isinstance(lag, bool) or not isinstance(lag, (int, float))
                or not 0 <= lag <= 300
            ):
                raise InventoryError("maintenance lag evidence is invalid")
    if rebuilt != rebuilds:
        raise InventoryError("maintenance rebuild accounting disagrees")
    return record


def _maintenance_execution(
    name: str, *, job: dict[str, Any], project: str, region: str,
    image: str, second: bool,
) -> tuple[datetime, datetime, dict[str, Any]]:
    execution = run_gcloud([
        "run", "jobs", "executions", "describe", name,
        "--project", project, "--region", region, "--format=json",
    ], expect_json=True)
    if not isinstance(execution, dict):
        raise InventoryError("maintenance execution detail is unavailable")
    metadata = execution.get("metadata") or {}
    status = execution.get("status") or {}
    spec = execution.get("spec") or {}
    containers = ((spec.get("template") or {}).get("spec") or {}).get("containers") or []
    completed = [
        row for row in status.get("conditions", [])
        if isinstance(row, dict) and row.get("type") == "Completed"
    ]
    bootstrap = job["bootstrap"]
    if (
        str(metadata.get("name", "")).rsplit("/", 1)[-1] != name
        or (metadata.get("labels") or {}).get("run.googleapis.com/job")
        != job["run_job_name"]
        or spec.get("taskCount") != 1
        or len(containers) != 1
        or containers[0].get("image") != image
        or containers[0].get("command") != bootstrap["command"]
        or containers[0].get("args") != bootstrap["args"]
        or len(completed) != 1 or str(completed[0].get("status")).lower() != "true"
        or status.get("succeededCount") != 1
        or status.get("failedCount", 0) not in (0, None)
        or status.get("cancelledCount", 0) not in (0, None)
    ):
        raise InventoryError("maintenance execution identity, image or outcome is invalid")
    started = _evidence_time(status.get("startTime"), "maintenance start")
    ended = _evidence_time(status.get("completionTime"), "maintenance completion")
    if not started < ended <= datetime.now(UTC):
        raise InventoryError("maintenance execution timing is invalid")
    # Bound the scan to the execution's own run window. The execution-name label
    # still selects the record; a window that misses it yields zero rows and
    # fails closed below.
    window_start = (started - MAINTENANCE_LOG_WINDOW_SLACK).isoformat()
    window_end = (ended + MAINTENANCE_LOG_WINDOW_SLACK).isoformat()
    log_filter = (
        'resource.type="cloud_run_job" AND '
        f'resource.labels.job_name="{job["run_job_name"]}" AND '
        f'labels."run.googleapis.com/execution_name"="{name}" AND '
        f'logName="projects/{project}/logs/run.googleapis.com%2Fstdout" AND '
        f'timestamp>="{window_start.replace("+00:00", "Z")}" AND '
        f'timestamp<="{window_end.replace("+00:00", "Z")}" AND '
        'textPayload:"CASEOPS_PRIVATE_PROJECTION"'
    )
    logs = run_gcloud([
        "logging", "read", log_filter, "--project", project,
        "--order=desc", "--limit=3", "--format=json",
    ], expect_json=True)
    if not isinstance(logs, list) or len(logs) != 1:
        raise InventoryError("one execution-scoped maintenance record is required")
    log = logs[0]
    if not isinstance(log, dict):
        raise InventoryError("invalid maintenance log entry")
    payload = log.get("textPayload")
    if (
        (log.get("resource") or {}).get("type") != "cloud_run_job"
        or ((log.get("resource") or {}).get("labels") or {}).get("job_name")
        != job["run_job_name"]
        or (log.get("labels") or {}).get("run.googleapis.com/execution_name") != name
        or not isinstance(payload, str)
        or not payload.startswith("CASEOPS_PRIVATE_PROJECTION ")
    ):
        raise InventoryError("maintenance log is not bound to the execution")
    try:
        record = json.loads(payload.removeprefix("CASEOPS_PRIVATE_PROJECTION "))
    except json.JSONDecodeError as exc:
        raise InventoryError("invalid structured maintenance log") from exc
    _clean_maintenance_record(record, second=second)
    if not (
        started <= _evidence_time(record.get("started_at"), "maintenance log start")
        <= _evidence_time(record.get("completed_at"), "maintenance log completion")
        <= ended
    ):
        raise InventoryError("maintenance log time does not match execution")
    return started, ended, record


def _private_resume_evidence(
    *, job: dict[str, Any], project: str, region: str, image: str,
    release_sha: str, qa_run_id: int,
) -> dict[str, Any]:
    qa_completed, qa_api_revision = _successful_qa_dispatch(release_sha, qa_run_id)
    service = run_gcloud([
        "run", "services", "describe", "caseops-api", "--project", project,
        "--region", region, "--format=json",
    ], expect_json=True)
    if not isinstance(service, dict):
        raise InventoryError("serving API image evidence is unavailable")
    service_status = service.get("status")
    traffic = service_status.get("traffic") if isinstance(service_status, dict) else None
    if (
        not isinstance(service_status, dict)
        or service_status.get("latestReadyRevisionName") != qa_api_revision
        or not isinstance(traffic, list)
        or len(traffic) != 1
        or not isinstance(traffic[0], dict)
        or traffic[0].get("revisionName") != qa_api_revision
        or isinstance(traffic[0].get("percent"), bool)
        or traffic[0].get("percent") != 100
        or traffic[0].get("tag") not in (None, "")
    ):
        raise InventoryError("serving API revision or traffic differs from QA evidence")
    revision = run_gcloud([
        "run", "revisions", "describe", qa_api_revision,
        "--project", project, "--region", region, "--format=json",
    ], expect_json=True)
    revision_containers = (
        (revision.get("spec") or {}).get("containers")
        if isinstance(revision, dict) else None
    )
    revision_api = [
        row for row in revision_containers or []
        if isinstance(row, dict) and row.get("name") == "api"
    ]
    if (
        not isinstance(revision_containers, list)
        or len(revision_api) != 1
        or revision_api[0].get("image") != image
    ):
        raise InventoryError("QA serving revision does not use the maintenance image")
    access_token = run_gcloud(["auth", "print-access-token"])
    if not isinstance(access_token, str) or not access_token.strip():
        raise InventoryError("gcloud returned an empty access token")
    rows = _latest_job_executions_v2(
        job_name=job["run_job_name"], project=project, region=region,
        access_token=access_token,
    )
    if not isinstance(rows, list) or len(rows) < 2 or len(rows) > 3:
        raise InventoryError("two latest maintenance executions are unavailable")
    names: list[str] = []
    created: list[datetime] = []
    for row in rows:
        if not isinstance(row, dict):
            raise InventoryError("invalid maintenance execution listing")
        name = row.get("name")
        if not isinstance(name, str) or not re.fullmatch(
            re.escape(job["run_job_name"]) + r"-[a-z0-9-]+", name
        ) or name in names:
            raise InventoryError("invalid maintenance execution identity")
        names.append(name)
        created.append(_evidence_time(row.get("createTime"), "execution creation"))
    if created != sorted(created, reverse=True) or len(set(created)) != len(created):
        raise InventoryError("latest maintenance execution order is unverified")
    job_status = run_gcloud([
        "run", "jobs", "describe", job["run_job_name"],
        "--project", project, "--region", region, "--format=json",
    ], expect_json=True)
    latest_execution = (
        ((job_status.get("status") or {}).get("latestCreatedExecution") or {})
        if isinstance(job_status, dict) else {}
    )
    if str(latest_execution.get("name", "")).rsplit("/", 1)[-1] != names[0]:
        raise InventoryError("maintenance execution list is not current")
    second_started, second_ended, second_record = _maintenance_execution(
        names[0], job=job, project=project, region=region, image=image, second=True,
    )
    first_started, first_ended, first_record = _maintenance_execution(
        names[1], job=job, project=project, region=region, image=image, second=False,
    )
    if not qa_completed < first_started < first_ended <= second_started < second_ended:
        raise InventoryError("maintenance runs are not serial and after completed QA")
    if _successful_qa_dispatch(release_sha, qa_run_id) != (qa_completed, qa_api_revision):
        raise InventoryError("prod-verify evidence changed during maintenance inspection")
    return {
        "qa_run_id": qa_run_id, "release_sha": release_sha,
        "qa_completed_at": qa_completed.isoformat(),
        "qa_api_revision": qa_api_revision, "image": image,
        "maintenance_executions": [names[1], names[0]],
        "rebuild_counts": [first_record["rebuild_count"], second_record["rebuild_count"]],
    }


def resume_verified(
    inventory: dict[str, Any],
    *,
    scheduler: str,
    project: str,
    region: str,
    image: str,
    release_sha: str = "",
    qa_run_id: int = 0,
) -> dict[str, Any]:
    job = _selected_job(inventory, scheduler)
    if not DIGEST_IMAGE.fullmatch(image) or job["desired_state"] != "ENABLED":
        raise InventoryError(
            "resume requires an immutable image and enabled canonical job"
        )
    if scheduler == PRIVATE_PROJECTION_SCHEDULER and (
        project != inventory["production_project"] or region != inventory["location"]
    ):
        raise InventoryError("private cadence evidence must target production project and region")
    selected = copy.deepcopy(inventory)
    selected["jobs"] = [copy.deepcopy(job)]
    selected["legacy_schedulers_to_pause"] = []
    selected["jobs"][0]["desired_state"] = "PAUSED"
    errors, _ = inspect_live(
        selected, project=project, region=region, expected_image=image
    )
    if errors:
        raise InventoryError(
            "paused release job failed verification: " + "; ".join(errors)
        )
    evidence = None
    if scheduler == PRIVATE_PROJECTION_SCHEDULER:
        evidence = _private_resume_evidence(
            job=job, project=project, region=region, image=image,
            release_sha=release_sha, qa_run_id=qa_run_id,
        )
    try:
        run_gcloud(
            [
                "scheduler",
                "jobs",
                "resume",
                scheduler,
                "--project",
                project,
                "--location",
                region,
                "--quiet",
            ]
        )
        selected["jobs"][0]["desired_state"] = "ENABLED"
        errors, summary = inspect_live(
            selected, project=project, region=region, expected_image=image
        )
        if errors:
            raise InventoryError(
                "resumed release job failed verification: " + "; ".join(errors)
            )
    except InventoryError:
        run_gcloud(
            [
                "scheduler",
                "jobs",
                "pause",
                scheduler,
                "--project",
                project,
                "--location",
                region,
                "--quiet",
            ]
        )
        raise
    if evidence is not None:
        summary["private_resume_evidence"] = evidence
    return summary


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "command",
        choices=("validate", "reconcile", "verify", "audit", "quiesce", "resume"),
        nargs="?",
        default="validate",
    )
    parser.add_argument("--inventory", type=Path, default=DEFAULT_INVENTORY)
    parser.add_argument("--project")
    parser.add_argument("--region")
    parser.add_argument("--image")
    parser.add_argument("--scheduler")
    parser.add_argument("--release-sha")
    parser.add_argument("--qa-run-id", type=int)
    parser.add_argument("--wait-seconds", type=int, default=180)
    parser.add_argument("--allow-missing", action="store_true")
    parser.add_argument(
        "--hold-scheduler-paused",
        action="append",
        default=[],
        help="Keep one canonical scheduler paused during this reconcile only.",
    )
    parser.add_argument(
        "--enable-whatsapp-delivery",
        action="store_true",
        help="Overlay live Meta WhatsApp secrets/env onto the four alert delivery jobs.",
    )
    parser.add_argument(
        "--whatsapp-otp-template",
        action="store_true",
        help="Also set CASEOPS_WHATSAPP_OTP_TEMPLATE_NAME=caseops_otp with WhatsApp delivery.",
    )
    parser.add_argument(
        "--enable-pine-labs-billing",
        action="store_true",
        help="Overlay live Pine Labs Online secrets/env onto the billing reconcile job.",
    )
    parser.add_argument(
        "--enable-gemini-api-key",
        dest="enable_gemini_overlay",
        action="store_true",
        help="Overlay caseops-gemini-api-key onto LLM Cloud Run Jobs.",
    )
    args = parser.parse_args(argv)
    try:
        inventory = load_inventory(args.inventory)
        if args.hold_scheduler_paused and args.command != "reconcile":
            raise InventoryError("--hold-scheduler-paused is valid only for reconcile")
        if args.allow_missing and args.command != "quiesce":
            raise InventoryError("--allow-missing is valid only for quiesce")
        if args.whatsapp_otp_template and not args.enable_whatsapp_delivery:
            raise InventoryError(
                "--whatsapp-otp-template requires --enable-whatsapp-delivery"
            )
        if args.enable_whatsapp_delivery and args.command not in {
            "reconcile",
            "verify",
            "audit",
        }:
            raise InventoryError(
                "--enable-whatsapp-delivery is valid only for reconcile, verify, or audit"
            )
        if args.enable_pine_labs_billing and args.command not in {
            "reconcile",
            "verify",
            "audit",
        }:
            raise InventoryError(
                "--enable-pine-labs-billing is valid only for reconcile, verify, or audit"
            )
        if args.enable_gemini_overlay and args.command not in {
            "reconcile",
            "verify",
            "audit",
            "resume",
        }:
            raise InventoryError(
                "--enable-gemini-api-key is valid only for reconcile, verify, audit, or resume"
            )
        if args.command == "validate":
            print(f"scheduler inventory valid: {len(inventory['jobs'])} recurring jobs")
            return 0
        project = args.project or inventory["production_project"]
        region = args.region or inventory["location"]
        if args.command in {"quiesce", "resume"}:
            if not args.scheduler:
                raise InventoryError("--scheduler is required for the rollout guard")
            if args.command == "quiesce":
                summary = quiesce(
                    inventory,
                    scheduler=args.scheduler,
                    project=project,
                    region=region,
                    wait_seconds=args.wait_seconds,
                    allow_missing=args.allow_missing,
                )
            else:
                if args.enable_gemini_overlay:
                    inventory = _overlay_gemini_jobs(inventory)
                if args.scheduler == PRIVATE_PROJECTION_SCHEDULER and (
                    not args.release_sha or not args.qa_run_id
                ):
                    raise InventoryError(
                        "private cadence resume requires --release-sha and --qa-run-id"
                    )
                if args.scheduler != PRIVATE_PROJECTION_SCHEDULER and (
                    args.release_sha or args.qa_run_id
                ):
                    raise InventoryError(
                        "QA evidence arguments apply only to private cadence resume"
                    )
                summary = resume_verified(
                    inventory,
                    scheduler=args.scheduler,
                    project=project,
                    region=region,
                    image=args.image or "",
                    release_sha=args.release_sha or "",
                    qa_run_id=args.qa_run_id or 0,
                )
            print(json.dumps(summary, indent=2, sort_keys=True))
            return 0
        if not args.image:
            raise InventoryError("--image is required for reconcile, verify, and audit")
        if args.enable_whatsapp_delivery:
            if args.whatsapp_otp_template:
                inventory = _overlay_whatsapp_jobs(inventory, with_template=True)
            else:
                inventory = _overlay_whatsapp_jobs(inventory, with_template=False)
        if args.enable_pine_labs_billing:
            inventory = _overlay_gateway_jobs(inventory)
        if args.enable_gemini_overlay:
            inventory = _overlay_gemini_jobs(inventory)
        if args.hold_scheduler_paused:
            inventory = hold_schedulers_paused(
                inventory,
                args.hold_scheduler_paused,
            )
        if args.command == "reconcile":
            reconcile(inventory, project=project, region=region, image=args.image)
        errors, summary = inspect_live(
            inventory,
            project=project,
            region=region,
            expected_image=args.image,
            audit_attempts=args.command == "audit",
        )
        print(json.dumps(summary, indent=2, sort_keys=True))
        if errors:
            raise InventoryError("live scheduler drift:\n- " + "\n- ".join(errors))
        return 0
    except InventoryError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
