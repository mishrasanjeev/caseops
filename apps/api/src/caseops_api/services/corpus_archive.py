"""Content-addressed immutable archive for public court judgments (PDF + full text).

Stores raw court-published PDFs and extracted canonical UTF-8 full judgment text
either in Google Cloud Storage (``gs://<bucket>/<prefix>/...``) or in a bounded
local directory (``local://<relative-key>``) keyed by SHA-256 so repeated runs
never re-upload identical artifacts.

Supports atomic purge by URI so DPDP Act 2023 / Right-to-Be-Forgotten takedowns
remove archived objects alongside SQL rows and pgvector chunks.
"""

from __future__ import annotations

import hashlib
import logging
import os
import re
import stat
from dataclasses import dataclass
from pathlib import Path

from caseops_api.core.settings import get_settings

logger = logging.getLogger(__name__)

_SLUG_SANITIZER = re.compile(r"[^a-z0-9_-]+")
_SAFE_PART = re.compile(r"^[A-Za-z0-9._-]{1,128}$")
_GCS_URI_RE = re.compile(r"^gs://([a-z0-9][a-z0-9._-]{1,220})/(.+)$")


@dataclass(frozen=True, slots=True)
class CorpusArchiveReceipt:
    backend: str
    raw_pdf_uri: str | None
    full_text_uri: str | None
    pdf_sha256: str | None
    text_sha256: str | None


def _clean_slug(raw: str) -> str:
    cleaned = _SLUG_SANITIZER.sub("-", (raw or "unknown").strip().lower()).strip("-_")
    return (cleaned or "unknown")[:64]


def _archive_backend() -> str:
    backend = (get_settings().corpus_archive_backend or "local").strip().lower()
    if backend not in {"local", "gcs"}:
        raise ValueError(f"Unsupported corpus_archive_backend: {backend!r}")
    return backend


def _local_root() -> Path:
    root = Path(get_settings().corpus_archive_local_dir).expanduser().resolve()
    root.mkdir(parents=True, exist_ok=True)
    return root


def _gcs_bucket_name() -> str:
    settings = get_settings()
    bucket = (
        settings.corpus_archive_gcs_bucket
        or settings.document_storage_gcs_bucket
        or ""
    ).strip()
    if not bucket:
        raise RuntimeError(
            "CASEOPS_CORPUS_ARCHIVE_GCS_BUCKET (or CASEOPS_DOCUMENT_STORAGE_GCS_BUCKET) "
            "must be set when corpus_archive_backend='gcs'."
        )
    return bucket


def _gcs_client():
    from google.cloud import storage

    settings = get_settings()
    return storage.Client(project=settings.gcp_project_id)


def _validated_relative_key(relative_key: str) -> Path:
    parts = [part for part in relative_key.split("/") if part != ""]
    if not parts or any(part in {".", ".."} or not _SAFE_PART.fullmatch(part) for part in parts):
        raise ValueError(f"Unsafe archive key: {relative_key!r}")
    return Path(*parts)


def _checked_local_path(root: Path, relative_key: str) -> Path:
    rel = _validated_relative_key(relative_key)
    prefix = os.path.join(str(root), "")
    candidate = os.path.abspath(root / rel)
    if not candidate.startswith(prefix):
        raise ValueError("Archive path escaped archive root.")
    lexical = Path(candidate)
    resolved = lexical.resolve()
    if not str(resolved).startswith(prefix):
        raise ValueError("Resolved archive path escaped archive root.")
    for current in (lexical, *lexical.parents):
        if current == root:
            break
        try:
            meta = current.lstat()
        except FileNotFoundError:
            continue
        if stat.S_ISLNK(meta.st_mode):
            raise ValueError("Archive path cannot traverse a symbolic link.")
    return resolved


def _build_relative_key(
    *, kind: str, court_slug: str, year: int | None, sha256_hex: str, ext: str
) -> str:
    prefix = (get_settings().corpus_archive_gcs_prefix or "legal-corpus").strip().strip("/")
    year_seg = str(year) if year and 1900 <= year <= 2100 else "undated"
    parts = [
        p
        for p in (
            prefix,
            kind,
            _clean_slug(court_slug),
            year_seg,
            sha256_hex[:2],
            f"{sha256_hex}.{ext}",
        )
        if p
    ]
    return "/".join(parts)


def _store_bytes(*, relative_key: str, payload: bytes, content_type: str) -> str:
    backend = _archive_backend()
    if backend == "gcs":
        bucket_name = _gcs_bucket_name()
        client = _gcs_client()
        blob = client.bucket(bucket_name).blob(relative_key)
        if not blob.exists():
            blob.upload_from_string(payload, content_type=content_type)
        return f"gs://{bucket_name}/{relative_key}"

    root = _local_root()
    target = _checked_local_path(root, relative_key)
    if not target.exists():
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp = target.with_suffix(target.suffix + ".tmp")
        tmp.write_bytes(payload)
        os.replace(tmp, target)
    return f"local://{relative_key}"


def archive_judgment_artifacts(
    *,
    court_slug: str,
    year: int | None,
    pdf_bytes: bytes | None = None,
    full_text: str | None = None,
) -> CorpusArchiveReceipt:
    """Persist raw PDF bytes and/or canonical UTF-8 full text in content-addressed storage."""
    backend = _archive_backend()
    raw_pdf_uri: str | None = None
    full_text_uri: str | None = None
    pdf_sha: str | None = None
    text_sha: str | None = None

    if pdf_bytes:
        pdf_sha = hashlib.sha256(pdf_bytes).hexdigest()
        pdf_key = _build_relative_key(
            kind="raw-pdf", court_slug=court_slug, year=year, sha256_hex=pdf_sha, ext="pdf"
        )
        raw_pdf_uri = _store_bytes(
            relative_key=pdf_key, payload=pdf_bytes, content_type="application/pdf"
        )

    if full_text is not None and full_text.strip():
        encoded = full_text.encode("utf-8")
        text_sha = hashlib.sha256(encoded).hexdigest()
        text_key = _build_relative_key(
            kind="full-text", court_slug=court_slug, year=year, sha256_hex=text_sha, ext="txt"
        )
        full_text_uri = _store_bytes(
            relative_key=text_key, payload=encoded, content_type="text/plain; charset=utf-8"
        )

    return CorpusArchiveReceipt(
        backend=backend,
        raw_pdf_uri=raw_pdf_uri,
        full_text_uri=full_text_uri,
        pdf_sha256=pdf_sha,
        text_sha256=text_sha,
    )


def read_archived_text(uri: str | None) -> str | None:
    """Read UTF-8 full judgment text back from its archived URI."""
    if not uri:
        return None
    if uri.startswith("local://"):
        rel = uri[len("local://") :]
        target = _checked_local_path(_local_root(), rel)
        if not target.is_file():
            return None
        return target.read_text(encoding="utf-8")
    match = _GCS_URI_RE.match(uri)
    if match:
        bucket_name, blob_name = match.group(1), match.group(2)
        blob = _gcs_client().bucket(bucket_name).blob(blob_name)
        if not blob.exists():
            return None
        return blob.download_as_bytes().decode("utf-8")
    raise ValueError(f"Unsupported archive URI scheme: {uri!r}")


def purge_archived_uri(uri: str | None) -> bool:
    """Permanently delete one archived judgment artifact (used by RTBF takedown)."""
    if not uri:
        return False
    if uri.startswith("local://"):
        rel = uri[len("local://") :]
        target = _checked_local_path(_local_root(), rel)
        if target.is_file():
            target.unlink(missing_ok=True)
            return True
        return False
    match = _GCS_URI_RE.match(uri)
    if match:
        bucket_name, blob_name = match.group(1), match.group(2)
        blob = _gcs_client().bucket(bucket_name).blob(blob_name)
        if blob.exists():
            blob.delete()
            return True
        return False
    logger.warning("Ignoring unknown archive URI during purge: %s", uri)
    return False


__all__ = [
    "CorpusArchiveReceipt",
    "archive_judgment_artifacts",
    "purge_archived_uri",
    "read_archived_text",
]
