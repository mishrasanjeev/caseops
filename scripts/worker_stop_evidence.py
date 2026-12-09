"""Positive Cloud Monitoring stop evidence, never absence-as-zero."""

from __future__ import annotations

import http.client
import json
import re
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import UTC, datetime, timedelta
from urllib import error, parse, request

import scheduler_inventory as inventory

METRIC = "run.googleapis.com/container/instance_count"
MAX_RESPONSE_BYTES = 262_144
MAX_MONITORING_WORKERS = 8
RETENTION = timedelta(weeks=6)
MAX_REVISIONS = 1000
# Only these Monitoring outcomes are retried. Every other status, an invalid
# body and any sample shape defect fails closed on the first occurrence.
TRANSIENT_HTTP_STATUSES = frozenset({429, 500, 502, 503, 504})
TRANSIENT_BACKOFF_SECONDS = (2, 4, 8, 16, 30)
MAX_TRANSIENT_ATTEMPTS = 8
# The error body is read with a bound larger than the excerpt plus the longest
# admitted bearer, so redaction always sees a whole token before truncation.
MAX_ERROR_BODY_BYTES = 16_384
MAX_ERROR_EXCERPT = 240
_SECRET_TEXT = re.compile(r"(?i)bearer\s+\S+|ya29\.[0-9A-Za-z._~+/=-]+")


class TransientMonitoringError(inventory.InventoryError):
    """A retryable Monitoring transport failure; never evidence of a stop."""


def _redacted_excerpt(raw: bytes, token: str) -> str:
    text = raw.decode("utf-8", "replace")
    if token:
        text = text.replace(token, "[redacted]")
    text = _SECRET_TEXT.sub("[redacted]", text)
    text = "".join(char if 32 <= ord(char) < 127 else " " for char in text)
    return " ".join(text.split())[:MAX_ERROR_EXCERPT]


def _is_transient(exc: BaseException) -> bool:
    if isinstance(exc, error.HTTPError):
        return exc.code in TRANSIENT_HTTP_STATUSES
    if isinstance(exc, error.URLError):
        exc = exc.reason
    # RemoteDisconnected is a ConnectionResetError; socket.timeout is TimeoutError.
    return isinstance(exc, (TimeoutError, ConnectionResetError))


def _failure_cause(exc: BaseException, token: str) -> str:
    if isinstance(exc, error.HTTPError):
        try:
            raw = exc.read(MAX_ERROR_BODY_BYTES) if exc.fp is not None else b""
        except (OSError, ValueError, http.client.HTTPException):
            raw = b""
        finally:
            exc.close()
        return f"HTTPError status={exc.code} body={_redacted_excerpt(raw, token)!r}"
    if isinstance(exc, error.URLError):
        reason = exc.reason
        return (
            f"URLError reason={type(reason).__name__} "
            f"detail={_redacted_excerpt(str(reason).encode(), token)!r}"
        )
    return f"{type(exc).__name__} detail={_redacted_excerpt(str(exc).encode(), token)!r}"


class _NoRedirect(request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise inventory.InventoryError("instance-count API redirect is forbidden")


def positive_zero_samples(
    payload: dict,
    *,
    project: str,
    region: str,
    revision: str,
    retired_at: datetime,
    mature_at: datetime,
) -> list[str]:
    if payload.get("nextPageToken"):
        raise inventory.InventoryError("instance-count evidence is truncated")
    rows = payload.get("timeSeries")
    if not isinstance(rows, list) or len(rows) != 2:
        raise inventory.InventoryError(
            "both active and idle instance counts are required"
        )
    states: dict[str, dict[datetime, str]] = {}
    for row in rows:
        labels = row.get("resource", {}).get("labels", {})
        metric = row.get("metric", {})
        state = metric.get("labels", {}).get("state")
        if (
            row.get("resource", {}).get("type") != "cloud_run_revision"
            or labels.get("project_id") != project
            or labels.get("service_name") != "caseops-api"
            or labels.get("revision_name") != revision
            or labels.get("location") != region
            or metric.get("type") != METRIC
            or row.get("metricKind") != "GAUGE"
            or row.get("valueType") != "INT64"
            or state not in {"active", "idle"}
            or state in states
        ):
            raise inventory.InventoryError(
                "instance-count identity or native metric contract is invalid"
            )
        points = row.get("points")
        if not isinstance(points, list) or not 2 <= len(points) <= 128:
            raise inventory.InventoryError(
                "instance-count sample inventory is missing or unbounded"
            )
        parsed: dict[datetime, str] = {}
        for point in points:
            at = inventory._evidence_time(
                point.get("interval", {}).get("endTime"), "instance-count sample"
            )
            value = point.get("value", {}).get("int64Value")
            if at in parsed or not isinstance(value, str) or not value.isdecimal():
                raise inventory.InventoryError(
                    "invalid or duplicate native instance count"
                )
            parsed[at] = value
        states[state] = parsed
    active = sorted(states["active"])[-2:]
    idle = sorted(states["idle"])[-2:]
    if (
        active != idle
        or (active[1] - active[0]).total_seconds() < 60
        or active[0] <= retired_at
        or active[1] > mature_at
        or any(states[state][at] != "0" for state in states for at in active)
    ):
        raise inventory.InventoryError(
            "two mature post-retirement active/idle zero samples are not proved"
        )
    return [at.isoformat() for at in active]


def fetch_counts(
    *,
    project: str,
    region: str,
    revision: str,
    retired_at: datetime,
    mature_at: datetime,
    token: str,
    timeout: float,
) -> dict:
    end = min(retired_at + timedelta(minutes=30), mature_at)
    if end <= retired_at:
        raise inventory.InventoryError("post-retirement metrics are not mature")
    metric_filter = (
        f'metric.type="{METRIC}" AND resource.type="cloud_run_revision" '
        f'AND resource.labels.project_id="{project}" '
        'AND resource.labels.service_name="caseops-api" '
        f'AND resource.labels.revision_name="{revision}" AND resource.labels.location="{region}"'
    )
    query = parse.urlencode(
        {
            "filter": metric_filter,
            "interval.startTime": retired_at.isoformat(),
            "interval.endTime": end.isoformat(),
            "pageSize": "256",
        }
    )
    req = request.Request(
        f"https://monitoring.googleapis.com/v3/projects/{project}/timeSeries?{query}",
        headers={"Authorization": f"Bearer {token}"},
    )
    opener = request.build_opener(request.ProxyHandler({}), _NoRedirect())
    try:
        with opener.open(req, timeout=timeout) as response:
            body = response.read(MAX_RESPONSE_BYTES + 1)
    except (OSError, ValueError, http.client.HTTPException) as exc:
        # URLError, HTTPError, TimeoutError and ConnectionResetError are all
        # OSError. The cause names the failure; it never carries the bearer.
        cause = _failure_cause(exc, token)
        if _is_transient(exc):
            raise TransientMonitoringError(
                f"instance-count API evidence is unavailable (transient): {cause}"
            ) from exc
        raise inventory.InventoryError(
            f"instance-count API evidence is unavailable: {cause}"
        ) from exc
    if len(body) > MAX_RESPONSE_BYTES:
        raise inventory.InventoryError("instance-count response exceeded its bound")
    try:
        payload = json.loads(body)
    except ValueError as exc:
        raise inventory.InventoryError(
            "instance-count API evidence is unavailable: invalid JSON "
            f"({type(exc).__name__}, {len(body)} bytes)"
        ) from exc
    if not isinstance(payload, dict):
        raise inventory.InventoryError(
            "instance-count API returned an invalid envelope"
        )
    return payload


def prove_stopped(
    revisions: dict[str, str], *, project: str, region: str, wait_seconds: int = 600
) -> dict[str, dict]:
    if not 5 <= wait_seconds <= 600:
        raise inventory.InventoryError(
            "worker stop wait must be between 5 and 600 seconds"
        )
    if not isinstance(revisions, dict) or len(revisions) > MAX_REVISIONS:
        raise inventory.InventoryError("worker stop inventory is invalid or unbounded")
    if not revisions:
        return {}
    now = datetime.now(UTC)
    retired_times = {
        name: inventory._evidence_time(at, "revision retirement")
        for name, at in revisions.items()
    }
    if any(at > now for at in retired_times.values()):
        raise inventory.InventoryError("revision retirement is future-dated")
    expired = [
        name for name, at in retired_times.items()
        if at + timedelta(minutes=30) < now - RETENTION
    ]
    if expired:
        raise inventory.InventoryError(
            f"{len(expired)} legacy revision stop windows exceed Monitoring retention; "
            "admission remains disabled, missing metrics are not zero"
        )
    deadline = time.monotonic() + wait_seconds
    token = inventory.run_gcloud(
        ["auth", "print-access-token"], timeout=min(90, wait_seconds)
    )
    if not isinstance(token, str) or not token.strip():
        raise inventory.InventoryError("instance-count credential is unavailable")
    token = token.strip()
    if len(token) > 4096 or any(ord(char) < 33 or ord(char) > 126 for char in token):
        raise inventory.InventoryError("instance-count credential has an invalid format")
    pending = dict(revisions)
    proved: dict[str, dict] = {}
    next_queries: dict[str, float] = {}
    transient_failures: dict[str, int] = {}
    last_transient = ""

    def _handle_outcome(
        revision: str,
        retired: str,
        retired_at: datetime,
        mature_at: datetime,
        kind: str,
        value: object,
    ) -> None:
        nonlocal last_transient
        if kind == "fatal":
            raise value  # type: ignore[misc]
        if kind == "transient":
            exc = value
            assert isinstance(exc, TransientMonitoringError)
            attempts = transient_failures.get(revision, 0) + 1
            transient_failures[revision] = attempts
            last_transient = str(exc)
            if attempts >= MAX_TRANSIENT_ATTEMPTS:
                raise inventory.InventoryError(
                    f"instance-count API stayed unavailable after {attempts} "
                    f"transient failures; admission remains disabled: {exc}"
                ) from exc
            backoff = TRANSIENT_BACKOFF_SECONDS[
                min(attempts, len(TRANSIENT_BACKOFF_SECONDS)) - 1
            ]
            next_queries[revision] = time.monotonic() + backoff
            print(
                f"[worker-stop] {revision}: transient Monitoring failure "
                f"{attempts}/{MAX_TRANSIENT_ATTEMPTS}, retrying in at least "
                f"{backoff}s: {exc}",
                file=sys.stderr,
            )
            return
        transient_failures.pop(revision, None)
        try:
            samples = positive_zero_samples(
                value,  # type: ignore[arg-type]
                project=project,
                region=region,
                revision=revision,
                retired_at=retired_at,
                mature_at=mature_at,
            )
        except inventory.InventoryError:
            return
        proved[revision] = {
            "retired_at": retired,
            "zero_samples": samples,
            "active": 0,
            "idle": 0,
            "metric": METRIC,
        }
        del pending[revision]

    while pending:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            detail = (
                f"; last transient Monitoring failure: {last_transient}"
                if last_transient else ""
            )
            raise inventory.InventoryError(
                "legacy worker stop proof timed out; admission remains disabled"
                + detail
            )

        ready: list[tuple[str, str, datetime, datetime]] = []
        for revision, retired in list(pending.items()):
            now_mono = time.monotonic()
            remaining = deadline - now_mono
            if remaining <= 0:
                detail = (
                    f"; last transient Monitoring failure: {last_transient}"
                    if last_transient else ""
                )
                raise inventory.InventoryError(
                    "legacy worker stop proof timed out; admission remains disabled"
                    + detail
                )
            if now_mono < next_queries.get(revision, 0):
                continue
            next_queries[revision] = now_mono + 30
            retired_at = retired_times[revision]
            mature_at = datetime.now(UTC) - timedelta(seconds=120)
            # A just-retired revision has no queryable mature interval yet.
            if mature_at <= retired_at:
                continue
            ready.append((revision, retired, retired_at, mature_at))

        if len(ready) == 1:
            revision, retired, retired_at, mature_at = ready[0]
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                detail = (
                    f"; last transient Monitoring failure: {last_transient}"
                    if last_transient else ""
                )
                raise inventory.InventoryError(
                    "legacy worker stop proof timed out; admission remains disabled"
                    + detail
                )
            # Auth, client, body and envelope failures are not evidence that a
            # running process will become quiescent on the next poll, so they
            # abort. Only a transient transport failure is retried, with
            # backoff and a bounded attempt count, inside the same deadline.
            try:
                payload = fetch_counts(
                    project=project, region=region, revision=revision,
                    retired_at=retired_at, mature_at=mature_at, token=token,
                    timeout=min(20, remaining),
                )
            except TransientMonitoringError as exc:
                _handle_outcome(revision, retired, retired_at, mature_at, "transient", exc)
            else:
                _handle_outcome(revision, retired, retired_at, mature_at, "ok", payload)
        elif len(ready) > 1:
            abort = threading.Event()
            max_workers = min(MAX_MONITORING_WORKERS, len(ready))

            def _fetch_one(
                item: tuple[str, str, datetime, datetime],
            ) -> tuple[tuple[str, str, datetime, datetime], str, object]:
                revision, _retired, retired_at, mature_at = item
                if abort.is_set():
                    return item, "aborted", None
                rem = deadline - time.monotonic()
                if rem <= 0:
                    return item, "timeout", None
                try:
                    payload = fetch_counts(
                        project=project,
                        region=region,
                        revision=revision,
                        retired_at=retired_at,
                        mature_at=mature_at,
                        token=token,
                        timeout=min(20, rem),
                    )
                    return item, "ok", payload
                except TransientMonitoringError as exc:
                    return item, "transient", exc
                except BaseException as exc:
                    abort.set()
                    return item, "fatal", exc

            outcomes: list[tuple[tuple[str, str, datetime, datetime], str, object]] = []
            fatal_exc: BaseException | None = None
            executor = ThreadPoolExecutor(max_workers=max_workers)
            try:
                futures = [executor.submit(_fetch_one, item) for item in ready]
                for fut in as_completed(futures):
                    item, kind, value = fut.result()
                    if kind == "fatal":
                        abort.set()
                        for pending_fut in futures:
                            pending_fut.cancel()
                        if fatal_exc is None:
                            fatal_exc = value  # type: ignore[assignment]
                        continue
                    if kind != "aborted":
                        outcomes.append((item, kind, value))
            finally:
                executor.shutdown(wait=True, cancel_futures=True)

            if fatal_exc is not None:
                raise fatal_exc

            # Process outcomes in deterministic revision order.
            order = {item[0]: idx for idx, item in enumerate(ready)}
            outcomes.sort(key=lambda entry: order[entry[0][0]])
            for (revision, retired, retired_at, mature_at), kind, value in outcomes:
                if kind == "timeout":
                    detail = (
                        f"; last transient Monitoring failure: {last_transient}"
                        if last_transient else ""
                    )
                    raise inventory.InventoryError(
                        "legacy worker stop proof timed out; admission remains disabled"
                        + detail
                    )
                _handle_outcome(revision, retired, retired_at, mature_at, kind, value)

        if pending:
            time.sleep(min(5, max(0, deadline - time.monotonic())))
    return proved
