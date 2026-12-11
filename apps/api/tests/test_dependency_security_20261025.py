"""QG-SEC-004: patched cache-lock closure without external model/provider calls."""

import importlib.metadata
import json
import subprocess
import sys
import tomllib
from pathlib import Path

import pytest
from filelock import Timeout
from huggingface_hub.utils import WeakFileLock
from packaging.version import Version


@pytest.mark.parametrize(
    "name,minimum,specifier",
    [("dnspython", "2.9.2", ">=2.9.2"), ("fpdf2", "2.8.9", "==2.8.9")],
)
def test_dns_and_pdf_security_floor_matches_manifest_lock_and_runtime(name, minimum, specifier):
    api = Path(__file__).resolve().parents[1]
    manifest = tomllib.loads((api / "pyproject.toml").read_text(encoding="utf-8"))
    lock = tomllib.loads((api / "uv.lock").read_text(encoding="utf-8"))
    assert f"{name}{specifier}" in manifest["project"]["dependencies"]
    rows = [row for row in lock["package"] if row["name"] == name]
    assert len(rows) == 1
    assert Version(rows[0]["version"]) >= Version(minimum)
    assert rows[0]["wheels"]
    assert all(wheel["hash"].startswith("sha256:") for wheel in rows[0]["wheels"])
    assert Version(importlib.metadata.version(name)) >= Version(minimum)


def test_strict_dependency_audit_installs_every_supported_optional_extra():
    import shlex

    import yaml

    root = Path(__file__).resolve().parents[3]
    workflow = yaml.safe_load((root / ".github/workflows/security.yml").read_text(encoding="utf-8"))
    steps = workflow["jobs"]["pip-audit"]["steps"]
    sync = next(step for step in steps if step.get("name") == "Sync API deps")
    assert sync["working-directory"] == "apps/api"
    assert shlex.split(sync["run"]) == [
        "uv", "sync", "--frozen", "--all-extras", "--no-install-project"
    ]
    audit = next(step for step in steps if step.get("name") == "Run pip-audit")["run"]
    assert "uv pip check" in audit
    assert "--strict" in audit and "--vulnerability-service osv" in audit
    assert '--path "$site_packages"' in audit
    assert "ignore-vuln" not in audit and "continue-on-error" not in audit
    ci = yaml.safe_load((root / ".github/workflows/ci.yml").read_text(encoding="utf-8"))
    gate = next(step for step in ci["jobs"]["api-ruff"]["steps"]
                if step.get("name") == "Require optional traceparent security acceptance")
    assert gate["env"]["CASEOPS_REQUIRE_OBSERVABILITY_TESTS"] == "1"
    assert shlex.split(gate["run"])[:5] == ["uv", "run", "python", "-m", "pytest"]
    assert "tests/test_opentelemetry_traceparent_security_20261114.py" in gate["run"]
    assert "continue-on-error" not in gate


@pytest.mark.parametrize("required", [False, True], ids=["core-only", "mandatory-extra-gate"])
def test_traceparent_collection_declares_optional_absence_but_required_gate_fails(
    monkeypatch, required
):
    import runpy

    real_version = importlib.metadata.version

    def without_optional_distribution(name):
        if name == "opentelemetry-api":
            raise importlib.metadata.PackageNotFoundError(name)
        return real_version(name)

    monkeypatch.setattr(importlib.metadata, "version", without_optional_distribution)
    if required:
        monkeypatch.setenv("CASEOPS_REQUIRE_OBSERVABILITY_TESTS", "1")
    else:
        monkeypatch.delenv("CASEOPS_REQUIRE_OBSERVABILITY_TESTS", raising=False)
    expected = importlib.metadata.PackageNotFoundError if required else pytest.skip.Exception
    with pytest.raises(expected):
        runpy.run_path(str(Path(__file__).with_name("test_opentelemetry_traceparent_security_20261114.py")))


def test_patched_dns_parser_rejects_a_self_referencing_compression_pointer():
    import dns.name

    with pytest.raises(dns.name.BadPointer):
        dns.name.from_wire(b"\xc0\x00", 0)
    value, consumed = dns.name.from_wire(b"\x07caseops\x02ai\x00", 0)
    assert value.to_text() == "caseops.ai."
    assert consumed == 12


@pytest.mark.parametrize(
    "name,minimum",
    [
        ("opentelemetry-api", "1.45.2"),
        ("opentelemetry-sdk", "1.45.2"),
        ("opentelemetry-exporter-otlp-proto-http", "1.45.2"),
        ("opentelemetry-instrumentation-fastapi", "0.66b2"),
        ("opentelemetry-instrumentation-sqlalchemy", "0.66b2"),
        ("opentelemetry-instrumentation-httpx", "0.66b2"),
    ],
)
def test_observability_manifest_and_lock_exclude_vulnerable_tracestate_parser(name, minimum):
    api = Path(__file__).resolve().parents[1]
    manifest = tomllib.loads((api / "pyproject.toml").read_text(encoding="utf-8"))
    lock = tomllib.loads((api / "uv.lock").read_text(encoding="utf-8"))
    assert f"{name}=={minimum}" in manifest["project"]["optional-dependencies"]["observability"]
    rows = [row for row in lock["package"] if row["name"] == name]
    assert len(rows) == 1
    assert Version(rows[0]["version"]) >= Version(minimum)
    assert rows[0]["wheels"]
    assert all(wheel["hash"].startswith("sha256:") for wheel in rows[0]["wheels"])


@pytest.mark.parametrize("whitespace", [" ", "\t"])
def test_patched_optional_tracestate_parser_uses_literal_comma_split(whitespace, caplog):
    trace = pytest.importorskip(
        "opentelemetry.trace", reason="Observability extra is not installed"
    )
    assert Version(importlib.metadata.version("opentelemetry-api")) >= Version("1.45.2")
    splits = []

    class Header(str):
        def split(self, sep=None, maxsplit=-1):
            splits.append((sep, maxsplit))
            return super().split(sep, maxsplit)

    # Exercise the upstream fix without a load-sensitive wall-clock assertion.
    malformed = Header("a=b" + whitespace * 100_000 + "x")
    with caplog.at_level("CRITICAL", logger="opentelemetry.trace.span"):
        assert list(trace.TraceState.from_header([malformed]).items()) == []
    assert splits == [(",", -1)]
    valid = trace.TraceState.from_header([f"a=b{whitespace},{whitespace}vendor=legal"])
    assert list(valid.items()) == [
        ("a", "b"), ("vendor", "legal"),
    ]


def test_filelock_manifest_lock_and_installed_distribution_are_reviewed():
    api = Path(__file__).resolve().parents[1]
    manifest = tomllib.loads((api / "pyproject.toml").read_text(encoding="utf-8"))
    lock = tomllib.loads((api / "uv.lock").read_text(encoding="utf-8"))
    assert "filelock==4.3.3" in manifest["project"]["dependencies"]
    rows = [row for row in lock["package"] if row["name"] == "filelock"]
    assert len(rows) == 1
    assert rows[0]["version"] == "4.3.3"
    assert all(wheel["hash"].startswith("sha256:") for wheel in rows[0]["wheels"])
    assert importlib.metadata.version("filelock") == "4.3.3"


def test_huggingface_cache_lock_excludes_another_process_and_recovers(tmp_path):
    lock_path = tmp_path / "model-cache.lock"
    code = """
import json,sys
from filelock import Timeout
from huggingface_hub.utils import WeakFileLock
try:
    with WeakFileLock(sys.argv[1], timeout=0.1):
        print(json.dumps({'acquired': True}))
except Timeout:
    print(json.dumps({'acquired': False}))
"""

    def child():
        result = subprocess.run(
            [sys.executable, "-c", code, str(lock_path)],
            capture_output=True, text=True, timeout=15, check=True,
        )
        return json.loads(result.stdout)

    with WeakFileLock(lock_path, timeout=1):
        assert child() == {"acquired": False}
        with pytest.raises(Timeout), WeakFileLock(lock_path, timeout=0.01):
            pass
    assert child() == {"acquired": True}


def _locked(lock, name):
    return [row for row in lock["package"] if row["name"] == name]


def test_orjson_is_out_of_the_manifest_lock_and_installed_runtime():
    # PYSEC-2026-4403, -4405 and -4406: no orjson release is patched, and
    # meteorjson's published build script pulled yyjson affected by
    # GHSA-f4vc-345x-4mvm. The reviewed vendored voyageai wheel removes the
    # entire LangChain/LangSmith/orjson/meteorjson/httpx2 closure while
    # httpx[zstd]==0.28.1 keeps zstandard explicitly locked.
    import importlib.util

    api = Path(__file__).resolve().parents[1]
    manifest = tomllib.loads((api / "pyproject.toml").read_text(encoding="utf-8"))
    lock = tomllib.loads((api / "uv.lock").read_text(encoding="utf-8"))
    deps = manifest["project"]["dependencies"]
    assert "httpx[zstd]==0.28.1" in deps
    assert manifest["tool"]["uv"]["sources"]["voyageai"] == {
        "path": "vendor/voyageai-0.3.7-1caseops1-py3-none-any.whl",
    }
    excluded = (
        "orjson",
        "meteorjson",
        "langsmith",
        "langchain-core",
        "langchain-text-splitters",
        "httpx2",
        "httpcore2",
    )
    for name in excluded:
        assert not any(dep.startswith(name) for dep in deps), (
            f"{name} must not be in pyproject.toml"
        )
        assert _locked(lock, name) == [], f"{name} must not be in uv.lock"
        with pytest.raises(importlib.metadata.PackageNotFoundError):
            importlib.metadata.version(name)
        assert importlib.util.find_spec(name.replace("-", "_")) is None
    requirers = sorted(
        row["name"]
        for row in lock["package"]
        for group in (row.get("dependencies", []), *row.get("optional-dependencies", {}).values())
        if any(dependency["name"] in {"orjson", "meteorjson"} for dependency in group)
    )
    assert requirers == []
    (zstd,) = _locked(lock, "zstandard")
    assert Version(zstd["version"]) >= Version("0.25.0")
    assert zstd["wheels"]
    assert all(wheel["hash"].startswith("sha256:") for wheel in zstd["wheels"])
    assert Version(importlib.metadata.version("zstandard")) >= Version("0.25.0")


@pytest.mark.parametrize("name", ["httpx2", "httpcore2"])
def test_http_client_that_langsmith_requires_is_removed_from_lock_and_runtime(name):
    # PYSEC-2026-3846, -3848, -3849 (httpx2) and PYSEC-2026-3844 (httpcore2):
    # removing langsmith via the reviewed local voyageai wheel eliminates this
    # second HTTP client entirely.
    import importlib.util

    api = Path(__file__).resolve().parents[1]
    manifest = tomllib.loads((api / "pyproject.toml").read_text(encoding="utf-8"))
    lock = tomllib.loads((api / "uv.lock").read_text(encoding="utf-8"))
    assert not any(dep.startswith(name) for dep in manifest["project"]["dependencies"])
    assert _locked(lock, name) == []
    assert importlib.util.find_spec(name) is None
    with pytest.raises(importlib.metadata.PackageNotFoundError):
        importlib.metadata.version(name)


def test_voyage_sdk_imports_cleanly_without_orjson_meteorjson_or_langsmith():
    # A child process, so that what this session has already imported cannot
    # decide the answer.
    code = """
import json, sys
import voyageai
blocked = (
    "orjson",
    "meteorjson",
    "langsmith",
    "langchain_core",
    "langchain_text_splitters",
    "httpx2",
    "httpcore2",
)
loaded = sorted(name for name in blocked if name in sys.modules)
print(json.dumps({"loaded": loaded, "has_client": hasattr(voyageai, "Client")}))
"""
    result = subprocess.run(
        [sys.executable, "-c", code], capture_output=True, text=True, timeout=120, check=True,
    )
    assert json.loads(result.stdout.splitlines()[-1]) == {
        "loaded": [],
        "has_client": True,
    }


def test_caseops_source_imports_none_of_the_packages_the_voyage_sdk_brings():
    import re

    source = Path(__file__).resolve().parents[1] / "src" / "caseops_api"
    direct_import = re.compile(
        r"^\s*(?:import|from)\s+(?:orjson|meteorjson|langsmith|langchain\w*|httpx2|httpcore2)\b",
        re.MULTILINE,
    )
    importers = sorted(
        path.relative_to(source).as_posix()
        for path in source.rglob("*.py")
        if direct_import.search(path.read_text(encoding="utf-8"))
    )
    assert importers == []
