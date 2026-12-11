"""PYSEC-2026-4403 / 4405 / 4406 (2026-12-10): eliminate vulnerable transitive orjson.

On 2026-12-10, PyPA published PYSEC-2026-4403 (hash-collision key substitution in
orjson.loads), PYSEC-2026-4405 (use-after-free in orjson.loads on released
memoryview), and PYSEC-2026-4406 (heap buffer overflow in orjson.dumps) affecting
all orjson releases through 3.13.0 with no upstream orjson patch.

An initial remediation upgraded langsmith to 0.16.12 (migrating to meteorjson),
but meteorjson's build script still selected yyjson source affected by
GHSA-f4vc-345x-4mvm. On 2026-12-11, CaseOps superseded that workaround with the
reviewed local voyageai wheel (vendor/voyageai-0.3.7-1caseops1-py3-none-any.whl)
that makes langchain-text-splitters optional, eliminating orjson, meteorjson,
langsmith, langchain-*, httpx2, and httpcore2 from the lock and runtime while
explicitly locking zstandard via httpx[zstd]==0.28.1 for eCourtsIndia CDN zstd
decoding.
"""

from __future__ import annotations

import importlib
import importlib.metadata
import tomllib
from pathlib import Path

import pytest
from packaging.version import Version

API_ROOT = Path(__file__).resolve().parents[1]


def test_lock_and_runtime_exclude_orjson_and_langsmith_closure() -> None:
    lock = tomllib.loads((API_ROOT / "uv.lock").read_text(encoding="utf-8"))
    by_name = {row["name"]: row for row in lock["package"]}

    for excluded in (
        "orjson",
        "meteorjson",
        "langsmith",
        "langchain-core",
        "langchain-text-splitters",
        "httpx2",
        "httpcore2",
    ):
        assert excluded not in by_name, f"Unexpected package {excluded} in uv.lock"
        with pytest.raises(importlib.metadata.PackageNotFoundError):
            importlib.metadata.version(excluded)

    assert by_name["voyageai"]["source"] == {
        "path": "vendor/voyageai-0.3.7-1caseops1-py3-none-any.whl",
    }
    zstd = by_name["zstandard"]
    assert Version(zstd["version"]) >= Version("0.25.0")
    assert zstd.get("wheels"), "Missing wheel hashes for zstandard"
    assert all(wheel["hash"].startswith("sha256:") for wheel in zstd["wheels"])
    assert Version(importlib.metadata.version("zstandard")) >= Version("0.25.0")


def test_voyageai_imports_cleanly_without_orjson() -> None:
    voyage = importlib.import_module("voyageai")
    assert hasattr(voyage, "Client")
