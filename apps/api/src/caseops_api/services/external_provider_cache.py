"""Shared content-aware cache for eCourtsIndia and Indian Kanoon responses.

Provides a two-layer persistence primitive (PostgreSQL metadata/JSON payload in
``external_provider_cache`` plus optional content-addressed binary objects in
``document_storage`` for immutable court orders/judgments) with SHA-256 change
detection, conditional HTTP validator storage (``ETag`` / ``Last-Modified``),
and explicit license/TTL retention bounds.

Security & governance invariants:
- Never stores or caches tenant ACLs, user permissions, or private matter notes.
  Callers MUST enforce authorization and active provider license readiness on
  every read before serving cached content.
- Binary artifact reads open a single file descriptor, enforce a strict byte
  ceiling, and verify SHA-256 against ``content_sha256`` before returning bytes.
"""

from __future__ import annotations

import hashlib
import io
import json
import os
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from caseops_api.db.models import ExternalProviderCache
from caseops_api.services.document_storage import (
    persist_workspace_attachment,
    resolve_storage_path,
)

MAX_CACHED_BINARY_BYTES = 32 * 1024 * 1024


@dataclass(frozen=True, slots=True)
class CachedJsonEntry:
    row_id: str
    provider: str
    resource_kind: str
    cache_key: str
    canonical_ref: str
    content_sha256: str
    payload: dict[str, Any]
    etag: str | None
    last_modified: str | None
    provider_updated_at: datetime | None
    fetched_at: datetime
    validated_at: datetime
    expires_at: datetime | None
    license_policy_version: str | None

    def age_seconds(self, *, now: datetime | None = None) -> int:
        ref = _as_utc(now or datetime.now(UTC))
        val = _as_utc(self.validated_at)
        assert ref is not None and val is not None
        return max(0, int((ref - val).total_seconds()))

    def fetch_age_seconds(self, *, now: datetime | None = None) -> int:
        ref = _as_utc(now or datetime.now(UTC))
        fetched = _as_utc(self.fetched_at)
        assert ref is not None and fetched is not None
        return max(0, int((ref - fetched).total_seconds()))

    def is_expired(self, *, now: datetime | None = None) -> bool:
        if self.expires_at is None:
            return False
        ref = _as_utc(now or datetime.now(UTC))
        exp = _as_utc(self.expires_at)
        assert ref is not None and exp is not None
        return ref >= exp


@dataclass(frozen=True, slots=True)
class CachedBinaryEntry:
    row_id: str
    content: bytes
    content_sha256: str
    media_type: str
    filename: str
    etag: str | None
    last_modified: str | None
    fetched_at: datetime
    validated_at: datetime
    expires_at: datetime | None


def _as_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)


def make_cache_key(*parts: object) -> str:
    """Build a deterministic SHA-256 hex cache key from normalized string parts."""
    normalized = "|".join(str(part or "").strip() for part in parts)
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()


def normalize_search_text(value: str | None) -> str:
    """Normalize search text (lowercase + collapsed whitespace) for cache keys."""
    if not value:
        return ""
    return " ".join(value.strip().lower().split())


def compute_json_sha256(payload: dict[str, Any]) -> str:
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def compute_bytes_sha256(content: bytes) -> str:
    return hashlib.sha256(content).hexdigest()


def get_cached_row(
    session: Session,
    *,
    provider: str,
    resource_kind: str,
    cache_key: str,
) -> ExternalProviderCache | None:
    return session.scalar(
        select(ExternalProviderCache).where(
            ExternalProviderCache.provider == provider,
            ExternalProviderCache.resource_kind == resource_kind,
            ExternalProviderCache.cache_key == cache_key,
        )
    )


def get_cached_json(
    session: Session,
    *,
    provider: str,
    resource_kind: str,
    cache_key: str,
    allow_expired: bool = False,
    required_license_policy_version: str | None = None,
    now: datetime | None = None,
) -> CachedJsonEntry | None:
    row = get_cached_row(
        session,
        provider=provider,
        resource_kind=resource_kind,
        cache_key=cache_key,
    )
    if row is None or not row.payload_json:
        return None
    if (
        required_license_policy_version is not None
        and row.license_policy_version != required_license_policy_version
    ):
        return None
    try:
        payload = json.loads(row.payload_json)
    except ValueError:
        return None
    if not isinstance(payload, dict):
        return None
    entry = CachedJsonEntry(
        row_id=row.id,
        provider=row.provider,
        resource_kind=row.resource_kind,
        cache_key=row.cache_key,
        canonical_ref=row.canonical_ref,
        content_sha256=row.content_sha256,
        payload=payload,
        etag=row.etag,
        last_modified=row.last_modified,
        provider_updated_at=_as_utc(row.provider_updated_at),
        fetched_at=_as_utc(row.fetched_at) or datetime.now(UTC),
        validated_at=_as_utc(row.validated_at) or datetime.now(UTC),
        expires_at=_as_utc(row.expires_at),
        license_policy_version=row.license_policy_version,
    )
    if not allow_expired and entry.is_expired(now=now):
        return None
    return entry


def upsert_cached_json(
    session: Session,
    *,
    provider: str,
    resource_kind: str,
    cache_key: str,
    canonical_ref: str,
    payload: dict[str, Any],
    ttl_seconds: int | None = None,
    max_expires_at: datetime | None = None,
    etag: str | None = None,
    last_modified: str | None = None,
    provider_updated_at: datetime | None = None,
    license_policy_version: str | None = None,
    now: datetime | None = None,
) -> tuple[ExternalProviderCache, bool]:
    """Insert or update a cached JSON payload; returns ``(row, content_changed)``."""
    ts = _as_utc(now or datetime.now(UTC))
    assert ts is not None
    serialized = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    digest = hashlib.sha256(serialized.encode("utf-8")).hexdigest()
    expires_at: datetime | None = (
        ts + timedelta(seconds=ttl_seconds) if ttl_seconds is not None and ttl_seconds > 0 else None
    )
    max_exp = _as_utc(max_expires_at)
    if max_exp is not None:
        expires_at = min(expires_at, max_exp) if expires_at is not None else max_exp

    def _apply(target: ExternalProviderCache) -> bool:
        changed = target.content_sha256 != digest
        target.canonical_ref = canonical_ref[:255]
        target.content_sha256 = digest
        target.payload_json = serialized
        target.byte_size = len(serialized.encode("utf-8"))
        if etag is not None:
            target.etag = etag[:255]
        if last_modified is not None:
            target.last_modified = last_modified[:128]
        if provider_updated_at is not None:
            target.provider_updated_at = _as_utc(provider_updated_at)
        target.fetched_at = ts
        target.validated_at = ts
        target.expires_at = expires_at
        if license_policy_version is not None:
            target.license_policy_version = license_policy_version[:64]
        target.updated_at = ts
        return changed

    existing = get_cached_row(
        session,
        provider=provider,
        resource_kind=resource_kind,
        cache_key=cache_key,
    )
    if existing is not None:
        changed = _apply(existing)
        session.flush()
        return existing, changed

    row = ExternalProviderCache(
        provider=provider[:40],
        resource_kind=resource_kind[:40],
        cache_key=cache_key[:64],
        canonical_ref=canonical_ref[:255],
        content_sha256=digest,
        etag=etag[:255] if etag else None,
        last_modified=last_modified[:128] if last_modified else None,
        provider_updated_at=_as_utc(provider_updated_at),
        payload_json=serialized,
        byte_size=len(serialized.encode("utf-8")),
        fetched_at=ts,
        validated_at=ts,
        expires_at=expires_at,
        license_policy_version=license_policy_version[:64] if license_policy_version else None,
        created_at=ts,
        updated_at=ts,
    )
    try:
        with session.begin_nested():
            session.add(row)
            session.flush()
        return row, True
    except IntegrityError:
        existing = get_cached_row(
            session,
            provider=provider,
            resource_kind=resource_kind,
            cache_key=cache_key,
        )
        if existing is None:
            raise
        changed = _apply(existing)
        session.flush()
        return existing, changed


def touch_cache_validated(
    session: Session,
    *,
    provider: str,
    resource_kind: str,
    cache_key: str,
    ttl_seconds: int | None = None,
    max_expires_at: datetime | None = None,
    etag: str | None = None,
    last_modified: str | None = None,
    provider_updated_at: datetime | None = None,
    now: datetime | None = None,
) -> ExternalProviderCache | None:
    """Refresh ``validated_at`` / ``expires_at`` after upstream confirms unchanged."""
    row = get_cached_row(
        session,
        provider=provider,
        resource_kind=resource_kind,
        cache_key=cache_key,
    )
    if row is None:
        return None
    ts = _as_utc(now or datetime.now(UTC))
    assert ts is not None
    row.validated_at = ts
    row.updated_at = ts
    if ttl_seconds is not None and ttl_seconds > 0:
        expires_at: datetime | None = ts + timedelta(seconds=ttl_seconds)
        max_exp = _as_utc(max_expires_at)
        if max_exp is not None:
            expires_at = min(expires_at, max_exp)
        row.expires_at = expires_at
    if etag is not None:
        row.etag = etag[:255]
    if last_modified is not None:
        row.last_modified = last_modified[:128]
    if provider_updated_at is not None:
        row.provider_updated_at = _as_utc(provider_updated_at)
    session.flush()
    return row


def _read_verified_file_bytes(
    storage_key: str,
    *,
    expected_sha256: str,
    max_bytes: int = MAX_CACHED_BINARY_BYTES,
) -> bytes | None:
    try:
        path = resolve_storage_path(storage_key)
    except Exception:
        return None
    if not path.is_file():
        return None
    try:
        fd = os.open(path, os.O_RDONLY | getattr(os, "O_BINARY", 0))
    except OSError:
        return None
    handle = None
    try:
        handle = os.fdopen(fd, "rb")
        with handle:
            raw = handle.read(max_bytes + 1)
    except Exception:
        if handle is None:
            try:
                os.close(fd)
            except OSError:
                # Best-effort cleanup if os.fdopen failed after already taking or closing fd.
                return None
        return None
    if len(raw) > max_bytes or not raw:
        return None
    if compute_bytes_sha256(raw) != expected_sha256:
        return None
    return raw


def get_cached_binary(
    session: Session,
    *,
    provider: str,
    resource_kind: str,
    cache_key: str,
    allow_expired: bool = False,
    now: datetime | None = None,
) -> CachedBinaryEntry | None:
    row = get_cached_row(
        session,
        provider=provider,
        resource_kind=resource_kind,
        cache_key=cache_key,
    )
    if row is None or not row.storage_object_key:
        return None
    ref = _as_utc(now or datetime.now(UTC))
    exp = _as_utc(row.expires_at)
    if not allow_expired and exp is not None and ref is not None and ref >= exp:
        return None
    content = _read_verified_file_bytes(
        row.storage_object_key,
        expected_sha256=row.content_sha256,
    )
    if content is None:
        return None
    return CachedBinaryEntry(
        row_id=row.id,
        content=content,
        content_sha256=row.content_sha256,
        media_type=row.media_type or "application/octet-stream",
        filename=row.filename or "document.bin",
        etag=row.etag,
        last_modified=row.last_modified,
        fetched_at=_as_utc(row.fetched_at) or datetime.now(UTC),
        validated_at=_as_utc(row.validated_at) or datetime.now(UTC),
        expires_at=exp,
    )


def upsert_cached_binary(
    session: Session,
    *,
    provider: str,
    resource_kind: str,
    cache_key: str,
    canonical_ref: str,
    content: bytes,
    media_type: str,
    filename: str,
    ttl_seconds: int | None = None,
    etag: str | None = None,
    last_modified: str | None = None,
    provider_updated_at: datetime | None = None,
    license_policy_version: str | None = None,
    now: datetime | None = None,
) -> tuple[ExternalProviderCache, bool]:
    """Persist content-addressed binary bytes in ``document_storage`` + SQL cache."""
    if not content or len(content) > MAX_CACHED_BINARY_BYTES:
        raise ValueError("Cached binary artifact is empty or exceeds maximum size.")
    ts = _as_utc(now or datetime.now(UTC))
    assert ts is not None
    digest = compute_bytes_sha256(content)
    stored = persist_workspace_attachment(
        company_id="external-provider-cache",
        namespace=provider,
        workspace_id=resource_kind,
        attachment_id=f"{cache_key[:24]}-{digest[:12]}",
        filename=filename,
        stream=io.BytesIO(content),
    )
    expires_at: datetime | None = (
        ts + timedelta(seconds=ttl_seconds) if ttl_seconds is not None and ttl_seconds > 0 else None
    )

    def _apply(target: ExternalProviderCache) -> bool:
        changed = target.content_sha256 != digest
        target.canonical_ref = canonical_ref[:255]
        target.content_sha256 = digest
        target.storage_object_key = stored.storage_key[:512]
        target.media_type = media_type[:128]
        target.filename = filename[:255]
        target.byte_size = stored.size_bytes
        if etag is not None:
            target.etag = etag[:255]
        if last_modified is not None:
            target.last_modified = last_modified[:128]
        if provider_updated_at is not None:
            target.provider_updated_at = _as_utc(provider_updated_at)
        target.fetched_at = ts
        target.validated_at = ts
        target.expires_at = expires_at
        if license_policy_version is not None:
            target.license_policy_version = license_policy_version[:64]
        target.updated_at = ts
        return changed

    existing = get_cached_row(
        session,
        provider=provider,
        resource_kind=resource_kind,
        cache_key=cache_key,
    )
    if existing is not None:
        changed = _apply(existing)
        session.flush()
        return existing, changed

    row = ExternalProviderCache(
        provider=provider[:40],
        resource_kind=resource_kind[:40],
        cache_key=cache_key[:64],
        canonical_ref=canonical_ref[:255],
        content_sha256=digest,
        etag=etag[:255] if etag else None,
        last_modified=last_modified[:128] if last_modified else None,
        provider_updated_at=_as_utc(provider_updated_at),
        storage_object_key=stored.storage_key[:512],
        media_type=media_type[:128],
        filename=filename[:255],
        byte_size=stored.size_bytes,
        fetched_at=ts,
        validated_at=ts,
        expires_at=expires_at,
        license_policy_version=license_policy_version[:64] if license_policy_version else None,
        created_at=ts,
        updated_at=ts,
    )
    try:
        with session.begin_nested():
            session.add(row)
            session.flush()
        return row, True
    except IntegrityError:
        existing = get_cached_row(
            session,
            provider=provider,
            resource_kind=resource_kind,
            cache_key=cache_key,
        )
        if existing is None:
            raise
        changed = _apply(existing)
        session.flush()
        return existing, changed
