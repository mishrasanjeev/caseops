"""PYSEC-2026-4403 / 4405 / 4406 (2026-12-10): eliminate vulnerable transitive orjson.

On 2026-12-10, PyPA published PYSEC-2026-4403 (hash-collision key substitution in
orjson.loads), PYSEC-2026-4405 (use-after-free in orjson.loads on released
memoryview), and PYSEC-2026-4406 (heap buffer overflow in orjson.dumps) affecting
all orjson releases through 3.13.0 with no upstream orjson patch.

langsmith 0.16.12 (published 2026-12-10T20:27:47Z) migrated off orjson to
meteorjson>=3.13.0; upgrading langsmith and idna in apps/api/uv.lock removes
orjson completely while keeping httpx2/httpcore2 at 2.18.1 (0 OSV advisories).
"""

from __future__ import annotations

import importlib
import importlib.metadata
import tomllib
from pathlib import Path

import pytest
from packaging.version import Version

API_ROOT = Path(__file__).resolve().parents[1]


def test_lock_and_runtime_exclude_orjson_and_pin_safe_langsmith_closure() -> None:
    lock = tomllib.loads((API_ROOT / "uv.lock").read_text(encoding="utf-8"))
    by_name = {row["name"]: row for row in lock["package"]}

    assert "orjson" not in by_name
    with pytest.raises(importlib.metadata.PackageNotFoundError):
        importlib.metadata.version("orjson")

    for pkg_name, minimum in (
        ("langsmith", "0.16.12"),
        ("meteorjson", "3.13.0"),
        ("httpx2", "2.18.1"),
        ("httpcore2", "2.18.1"),
        ("idna", "3.22"),
    ):
        assert pkg_name in by_name, f"Missing expected package {pkg_name} in uv.lock"
        row = by_name[pkg_name]
        assert Version(row["version"]) >= Version(minimum)
        assert row.get("wheels"), f"Missing wheel hashes for {pkg_name}"
        assert all(wheel["hash"].startswith("sha256:") for wheel in row["wheels"])
        assert Version(importlib.metadata.version(pkg_name)) >= Version(minimum)


def test_voyageai_imports_cleanly_without_orjson() -> None:
    voyage = importlib.import_module("voyageai")
    assert hasattr(voyage, "Client")
