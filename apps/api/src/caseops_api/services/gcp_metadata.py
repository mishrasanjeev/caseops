"""Shared bounded GCP metadata access-token fetcher with thread-safe TTL cache."""

from __future__ import annotations

import json
import time
from threading import Lock

import httpx

METADATA_TOKEN_URL = (
    "http://metadata.google.internal/computeMetadata/v1/"
    "instance/service-accounts/default/token"
)
DEFAULT_METADATA_TOKEN_TTL_SECONDS = 300.0
MAX_METADATA_RESPONSE_BYTES = 16_384
MAX_METADATA_TOKEN_LENGTH = 4096

_TOKEN_CACHE_LOCK = Lock()
_TOKEN_CACHE: dict[str, tuple[str, float] | None] = {"entry": None}


def clear_gcp_metadata_token_cache() -> None:
    """Clear the cached GCP metadata access token (for tests and credential rotation)."""
    with _TOKEN_CACHE_LOCK:
        _TOKEN_CACHE["entry"] = None


def _is_valid_token(token: object) -> bool:
    return (
        isinstance(token, str)
        and 1 <= len(token) <= MAX_METADATA_TOKEN_LENGTH
        and not any(ord(char) < 33 or ord(char) > 126 for char in token)
    )


async def fetch_gcp_metadata_access_token(
    transport: httpx.AsyncClient,
    *,
    extra_headers: dict[str, str] | None = None,
    ttl_seconds: float = DEFAULT_METADATA_TOKEN_TTL_SECONDS,
) -> str | None:
    """Fetch (or reuse a TTL-cached) GCP metadata service-account access token.

    Uses the caller-provided bounded ``transport`` so callers keep control over
    request deadlines, redirect refusal, proxy suppression, and test doubles.
    """
    now = time.monotonic()
    with _TOKEN_CACHE_LOCK:
        cached = _TOKEN_CACHE["entry"]
        if cached is not None and cached[1] > now:
            return cached[0]

    headers = {"Metadata-Flavor": "Google"}
    if extra_headers:
        headers = {**extra_headers, **headers}

    async with transport.stream("GET", METADATA_TOKEN_URL, headers=headers) as metadata:
        if metadata.status_code != 200:
            return None
        raw = bytearray()
        async for chunk in metadata.aiter_bytes():
            if len(raw) + len(chunk) > MAX_METADATA_RESPONSE_BYTES:
                return None
            raw.extend(chunk)
        payload = json.loads(raw)

    token = payload.get("access_token") if isinstance(payload, dict) else None
    if not _is_valid_token(token):
        return None
    assert isinstance(token, str)

    effective_ttl = ttl_seconds
    expires_in = payload.get("expires_in") if isinstance(payload, dict) else None
    if isinstance(expires_in, (int, float)) and not isinstance(expires_in, bool):
        # Leave a 60s safety margin before actual GCP token expiry.
        effective_ttl = min(effective_ttl, max(0.0, float(expires_in) - 60.0))

    if effective_ttl > 0:
        with _TOKEN_CACHE_LOCK:
            _TOKEN_CACHE["entry"] = (token, time.monotonic() + effective_ttl)
    return token


__all__ = [
    "DEFAULT_METADATA_TOKEN_TTL_SECONDS",
    "MAX_METADATA_RESPONSE_BYTES",
    "MAX_METADATA_TOKEN_LENGTH",
    "METADATA_TOKEN_URL",
    "clear_gcp_metadata_token_cache",
    "fetch_gcp_metadata_access_token",
]
