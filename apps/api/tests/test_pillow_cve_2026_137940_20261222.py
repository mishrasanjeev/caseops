"""Verify the CaseOps Pillow 13.0.0+caseops1 CVE-2026-137940 backport wheel and runtime fix."""

from __future__ import annotations

import hashlib
import importlib.util
import json
import subprocess
import sys
import tomllib
from importlib.metadata import distribution
from pathlib import Path
from zipfile import ZipFile

import pytest

from tests.test_fpdf2_packaging_20261027 import ignored

API_ROOT = Path(__file__).resolve().parents[1]
VENDOR = API_ROOT / "vendor"
SPEC = importlib.util.spec_from_file_location("rebuild_pillow", VENDOR / "rebuild_pillow.py")
assert SPEC and SPEC.loader
REBUILD = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(REBUILD)
MANIFEST = VENDOR / REBUILD.MANIFEST_NAME


def test_pillow_backport_wheel_is_pinned_and_installed_bytes_match_provenance() -> None:
    project = tomllib.loads((API_ROOT / "pyproject.toml").read_text(encoding="utf-8"))
    lock = tomllib.loads((API_ROOT / "uv.lock").read_text(encoding="utf-8"))
    provenance = json.loads(MANIFEST.read_text(encoding="utf-8"))
    artifact = provenance["rebuilt"]

    assert provenance["advisory"]["cve"] == "CVE-2026-137940"
    assert provenance["advisory"]["id"] == "GHSA-rr9w-vmjp-9cg9"
    assert provenance["advisory"]["upstream_fix_commit"] == REBUILD.UPSTREAM_COMMIT
    assert project["tool"]["uv"]["sources"]["pillow"] == [
        {
            "path": f"vendor/{artifact['filename']}",
            "marker": (
                "python_version == '3.13' and sys_platform == 'linux'"
                " and platform_machine == 'x86_64'"
            ),
        },
    ]

    pillow_entries = [package for package in lock["package"] if package["name"] == "pillow"]
    backports = [
        package for package in pillow_entries if package["version"] == REBUILD.LOCAL_VERSION
    ]
    assert len(backports) == 1
    pillow_lock = backports[0]
    assert pillow_lock["source"] == {"path": f"vendor/{artifact['filename']}"}
    assert pillow_lock["wheels"][0]["hash"] == "sha256:" + artifact["sha256"]

    wheel_path = VENDOR / artifact["filename"]
    wheel_bytes = wheel_path.read_bytes()
    assert (len(wheel_bytes), hashlib.sha256(wheel_bytes).hexdigest()) == (
        artifact["bytes"],
        artifact["sha256"],
    )
    REBUILD.verify(wheel_bytes, provenance)

    with pytest.raises(ValueError, match="digest differs"):
        REBUILD.verify(wheel_bytes + b"tampered", provenance)

    installed = distribution("pillow")
    assert installed.version == REBUILD.LOCAL_VERSION
    assert "CVE-2026-137940" in installed.read_text("METADATA")
    assert "CaseOps-Provenance" in installed.read_text("METADATA")

    expected = provenance["unchanged_members"] | {
        name: change["rebuilt_sha256"] for name, change in provenance["changed_members"].items()
    }
    with ZipFile(wheel_path) as archive:
        member_names = [info.filename for info in archive.infolist() if not info.is_dir()]
        assert len(member_names) == len(expected)
        assert set(member_names) == set(expected)
        for name, digest in expected.items():
            assert hashlib.sha256(archive.read(name)).hexdigest() == digest
            if name.endswith("/RECORD"):
                continue
            assert hashlib.sha256(installed.locate_file(name).read_bytes()).hexdigest() == digest

    license_info = provenance["license"]
    assert license_info["spdx"] == "MIT-CMU"
    assert expected[license_info["path"]] == license_info["sha256"]


def test_pillow_backport_reaches_api_image_and_gitattributes_closure() -> None:
    root = API_ROOT.parents[1]
    provenance = json.loads(MANIFEST.read_text(encoding="utf-8"))
    names = (MANIFEST.name, provenance["rebuilt"]["filename"])

    for context in (".dockerignore", ".gcloudignore"):
        rules = (API_ROOT / context).read_text(encoding="utf-8")
        for name in names:
            source = f"vendor/{name}"
            assert not ignored(source, rules)
            assert ignored(source, rules + "\nvendor/\n")

    attributes = (root / ".gitattributes").read_text(encoding="utf-8").splitlines()
    assert f"apps/api/vendor/{names[0]} text eol=lf" in attributes
    assert f"apps/api/vendor/{names[1]} -text" in attributes


def test_pillow_imagemath_int32_min_cve_2026_137940_no_sigfpe_in_subprocess() -> None:
    """Execute the exact GHSA-rr9w-vmjp-9cg9 PoC in an isolated child process.

    Unpatched Pillow 13.0.0 dies with SIGFPE (-8 / 136); the patched CaseOps
    backport matches upstream PR #10641 (INT32_MIN / -1 == INT32_MIN,
    INT32_MIN % -1 == 0) while preserving ordinary division, modulo, and
    divide-by-zero semantics.
    """
    script = (
        "from PIL import Image, ImageMath\n"
        "m = Image.new('I', (1, 1), -(2**31))\n"
        "n = Image.new('I', (1, 1), -1)\n"
        "z = Image.new('I', (1, 1), 0)\n"
        "ten = Image.new('I', (1, 1), 10)\n"
        "three = Image.new('I', (1, 1), 3)\n"
        "assert ImageMath.lambda_eval(lambda a: a['m'] / a['n'], m=m, n=n).getpixel((0, 0))"
        " == -(2**31)\n"
        "assert ImageMath.lambda_eval(lambda a: a['m'] % a['n'], m=m, n=n).getpixel((0, 0)) == 0\n"
        "assert ImageMath.lambda_eval(lambda a: a['ten'] / a['z'], ten=ten, z=z).getpixel((0, 0))"
        " == 0\n"
        "assert ImageMath.lambda_eval(lambda a: a['ten'] % a['z'], ten=ten, z=z).getpixel((0, 0))"
        " == 0\n"
        "assert ImageMath.lambda_eval(lambda a: a['ten'] / a['three'], ten=ten, three=three)"
        ".getpixel((0, 0)) == 3\n"
        "assert ImageMath.lambda_eval(lambda a: a['ten'] % a['three'], ten=ten, three=three)"
        ".getpixel((0, 0)) == 1\n"
    )
    proc = subprocess.run(
        [sys.executable, "-c", script],
        capture_output=True,
        text=True,
        timeout=15,
    )
    assert proc.returncode == 0, (
        f"ImageMath subprocess exited with rc={proc.returncode}, "
        f"stdout={proc.stdout!r}, stderr={proc.stderr!r}"
    )
