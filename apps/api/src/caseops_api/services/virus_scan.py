"""ClamAV virus scan for uploaded files (§9.3).

Runs alongside ``file_security.verify_upload`` (§6.3), which does
extension/magic-byte/content-type checks. Those catch the common
"malware renamed to .pdf" attacks but don't identify known-malicious
content. ClamAV closes that gap with a signature database.

Design:

- We talk to a ClamAV daemon over TCP (network) or a Unix socket.
  The daemon runs either as a sidecar container on Cloud Run or as a
  separate Cloud Run service in prod.
- Every upload route calls ``scan_file_for_viruses(path)`` before
  accepting persistence. A positive match raises HTTPException(400).
- When ``CASEOPS_CLAMAV_HOST`` is NOT set, scanning is skipped —
  local dev stays fast and no daemon is required.
- EG-003 (2026-04-23): production / cloud envs default ``required=true``
  so an upload route fail-closes when the scanner isn't wired.
  Set ``CASEOPS_CLAMAV_REQUIRED=false`` to opt-out (e.g. a staging
  env that intentionally doesn't run a scanner). When the scanner
  IS wired but unreachable we already fail-closed; this just closes
  the "no scanner configured at all" hole that was the EG-003 gap.

Env vars:
  CASEOPS_CLAMAV_HOST       — daemon host (e.g., 127.0.0.1 or a sidecar)
  CASEOPS_CLAMAV_PORT       — TCP port (default 3310)
  CASEOPS_CLAMAV_TIMEOUT_S  — socket timeout in seconds (default 30)
  CASEOPS_CLAMAV_REQUIRED   — "true" to require scanning; defaults to
                              "true" automatically in production/cloud
                              env, "false" otherwise. Explicit values
                              always win.

Dependency: ``clamd>=1.0.2`` — the actively maintained client.
"""
from __future__ import annotations

import logging
import os
import socket
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

from fastapi import HTTPException, status

logger = logging.getLogger(__name__)

ScanStatus = Literal["clean", "infected", "skipped", "error"]


@dataclass(frozen=True)
class ScanResult:
    status: ScanStatus
    signature: str | None
    detail: str | None = None


def _is_truthy(value: str | None) -> bool:
    return (value or "").strip().lower() in {"1", "true", "yes", "on"}


def _is_falsy(value: str | None) -> bool:
    return (value or "").strip().lower() in {"0", "false", "no", "off"}


def _required_default_for_env() -> bool:
    """EG-003: production / cloud envs require scanning by default.
    Reuses the same NON_LOCAL_ENVS allow-list the auth-secret guard
    uses so the policy is consistent across security controls.
    """
    from caseops_api.core.settings import is_non_local_env

    return is_non_local_env(os.environ.get("CASEOPS_ENV"))


def _config_from_env() -> tuple[str | None, int, float, bool]:
    host = os.environ.get("CASEOPS_CLAMAV_HOST", "").strip() or None
    port = int(os.environ.get("CASEOPS_CLAMAV_PORT", "3310"))
    timeout_s = float(os.environ.get("CASEOPS_CLAMAV_TIMEOUT_S", "30"))
    required_raw = os.environ.get("CASEOPS_CLAMAV_REQUIRED")
    if _is_truthy(required_raw):
        required = True
    elif _is_falsy(required_raw):
        required = False
    else:
        # Unset → fall back to the env-aware default.
        required = _required_default_for_env()
    return host, port, timeout_s, required


def _bound_clamd_connect_timeout(client: Any) -> None:
    """Apply the configured timeout before the clamd TCP connect starts.

    clamd 1.0.2 calls ``socket.connect`` before ``settimeout``. A black-holed
    local sidecar connection can therefore inherit the operating system's
    multi-minute TCP retry window even though CASEOPS_CLAMAV_TIMEOUT_S is set.
    Replace that private initializer on the real network client so connect,
    send, and receive are all bounded by the same fail-closed timeout.
    """
    if not all(hasattr(client, attr) for attr in ("_init_socket", "host", "port")):
        return

    def _init_socket() -> None:
        timeout = getattr(client, "timeout", None)
        clamd_socket = socket.create_connection(
            (client.host, client.port),
            timeout=timeout,
        )
        clamd_socket.settimeout(timeout)
        client.clamd_socket = clamd_socket

    client._init_socket = _init_socket


def scan_file_for_viruses(path: Path | str) -> ScanResult:
    """Scan a file through ClamAV.

    Returns a ``ScanResult``:

    - ``status="clean"`` — no signatures matched.
    - ``status="infected"`` — a signature matched; ``signature`` carries the name.
    - ``status="skipped"`` — no daemon is configured; scan bypassed.
    - ``status="error"`` — daemon configured but unreachable.

    Does not raise; the caller decides how to react. See ``reject_if_infected``
    for the HTTP-raising helper used by upload routes.
    """
    host, port, timeout_s, required = _config_from_env()
    if host is None:
        # EG-003: when the scanner is required (default in
        # production/cloud), an unset host is an "error" not a
        # "skipped" — reject_if_infected will turn it into a 503.
        # Outside non-local env, keep the legacy "skipped" path so
        # local dev stays fast.
        if required:
            return ScanResult(
                status="error",
                signature=None,
                detail="CASEOPS_CLAMAV_HOST not set in a required-scan environment",
            )
        return ScanResult(status="skipped", signature=None)

    try:
        import clamd  # type: ignore[import-not-found]
    except ImportError:
        logger.warning(
            "clamd package not installed; skipping scan. "
            "Add `clamd` to dependencies to enable virus scanning."
        )
        return ScanResult(
            status="error",
            signature=None,
            detail="clamd package not installed",
        )

    try:
        client = clamd.ClamdNetworkSocket(host=host, port=port, timeout=timeout_s)
        _bound_clamd_connect_timeout(client)
        # Stream scan — the client reads the file in chunks so ClamAV never
        # holds the whole payload in memory on very large DOCX/PDFs.
        with open(path, "rb") as fh:
            result = client.instream(fh)
    except Exception as exc:  # noqa: BLE001 — network + library exceptions
        logger.warning("ClamAV scan failed for %s: %s", path, exc)
        return ScanResult(
            status="error",
            signature=None,
            detail=f"scan failed: {exc.__class__.__name__}",
        )

    # clamd.instream returns {"stream": (status, signature)}
    # status is "OK" for clean, "FOUND" for infected.
    try:
        status_label, signature = result["stream"]
    except (KeyError, ValueError, TypeError) as exc:
        logger.warning("Unexpected ClamAV response for %s: %r (%s)", path, result, exc)
        return ScanResult(
            status="error",
            signature=None,
            detail="unexpected response shape",
        )

    if status_label == "OK":
        return ScanResult(status="clean", signature=None)
    if status_label == "FOUND":
        return ScanResult(status="infected", signature=signature)
    return ScanResult(
        status="error",
        signature=None,
        detail=f"unknown status label: {status_label}",
    )


def _sanitize_for_log(value: str | None, *, limit: int = 200) -> str:
    """Strip CR/LF and ASCII control characters before writing untrusted strings to logs."""
    cleaned = str(value or "").replace("\r", " ").replace("\n", " ")
    cleaned = "".join(" " if ord(ch) < 32 or ord(ch) == 127 else ch for ch in cleaned)
    return cleaned[:limit]


def reject_if_infected(path: Path | str, *, filename: str | None = None) -> ScanResult:
    """Scan and raise HTTPException(400) on infection / 503 when required + unreachable.

    Returns the ``ScanResult`` on success paths (clean / skipped). Call
    this from upload routes; it is a thin wrapper so the route stays
    readable.
    """
    _host, _port, _timeout_s, required = _config_from_env()
    result = scan_file_for_viruses(path)
    name = filename or str(path)

    if result.status == "infected":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                f"Upload {name!r} matched virus signature {result.signature!r}. "
                "Refusing to store the file."
            ),
        )
    if result.status == "error" and required:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=(
                "Virus scan is required but the scanner is unavailable. "
                "Please retry in a minute."
            ),
        )
    if result.status == "error":
        # Configured but unreachable — log, don't fail. Use CASEOPS_CLAMAV_REQUIRED=true
        # in prod to flip this to fail-closed.
        safe_name = _sanitize_for_log(name)
        safe_detail = _sanitize_for_log(result.detail)
        logger.warning(
            "Virus scan errored on %s (%s) but CASEOPS_CLAMAV_REQUIRED is off; allowing upload",
            safe_name,
            safe_detail,
        )
    return result


__all__ = [
    "ScanResult",
    "ScanStatus",
    "reject_if_infected",
    "scan_file_for_viruses",
]
