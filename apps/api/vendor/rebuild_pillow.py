"""Reproduce and verify the reviewed CaseOps Pillow 13.0.0+caseops1 security backport wheel.

Patches ONLY ``PIL/_imagingmath.cpython-313-x86_64-linux-gnu.so`` (rebuilt from the
official PyPI ``pillow-13.0.0.tar.gz`` sdist with upstream Pillow PR #10641 / commit
``f1d7ae17507a9131ee5f7599dd045a6ef4d40e08`` for CVE-2026-137940 / GHSA-rr9w-vmjp-9cg9),
``PIL/_version.py``, and ``pillow-13.0.0+caseops1.dist-info/{METADATA,WHEEL,RECORD}``.
Every other upstream module, bundled library, license, and SBOM stays byte-identical.
"""

from __future__ import annotations

import argparse
import base64
import csv
import difflib
import hashlib
import io
import json
from email import policy
from email.message import EmailMessage
from email.parser import BytesParser
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

UPSTREAM_VERSION = "13.0.0"
LOCAL_VERSION = "13.0.0+caseops1"
UPSTREAM_WHEEL_NAME = (
    "pillow-13.0.0-cp313-cp313-manylinux_2_27_x86_64.manylinux_2_28_x86_64.whl"
)
UPSTREAM_WHEEL_SHA256 = "5f56499c1a74d2b862beb0c33b8016f99d095858455df9d21583bbbc1c15b582"
UPSTREAM_WHEEL_URL = (
    "https://files.pythonhosted.org/packages/ef/fe/"
    "f5cdaa2d1c4086e757430f368c271a58ee29cfe7378e7ae7b9d964015c25/" + UPSTREAM_WHEEL_NAME
)
UPSTREAM_SDIST_NAME = "pillow-13.0.0.tar.gz"
UPSTREAM_SDIST_SHA256 = "cdcd1ba258178f7356d74170c9a81ba4eab6a5d55748bc402a5a2a6fe6be3510"
UPSTREAM_SDIST_URL = (
    "https://files.pythonhosted.org/packages/ce/a4/"
    "9cc30690a394a8305e8be4c9036aa16d0dfddadd09079860b582f562496d/" + UPSTREAM_SDIST_NAME
)
UPSTREAM_COMMIT = "f1d7ae17507a9131ee5f7599dd045a6ef4d40e08"
UPSTREAM_COMMIT_URL = (
    "https://github.com/python-pillow/Pillow/commit/" + UPSTREAM_COMMIT
)
ADVISORY_ID = "GHSA-rr9w-vmjp-9cg9"
CVE_ID = "CVE-2026-137940"
ADVISORY_URL = "https://github.com/python-pillow/Pillow/security/advisories/" + ADVISORY_ID
BUILDER_IMAGE = (
    "quay.io/pypa/manylinux_2_28_x86_64@"
    "sha256:70ef1f19865cfe172f19bc340a8937d119f29a00822803ae3f1880a6e5ae4de7"
)
PATCHED_SO_MEMBER = "PIL/_imagingmath.cpython-313-x86_64-linux-gnu.so"
PATCHED_SO_SHA256 = "71ac851613c856229eefa9f791ea9fc95e80f2ec080853bd56b9f8728b81ce1e"
PATCHED_SO_BYTES = 26240
WHEEL_NAME = (
    "pillow-13.0.0+caseops1-cp313-cp313-manylinux_2_27_x86_64.manylinux_2_28_x86_64.whl"
)
MANIFEST_NAME = "pillow-13.0.0+caseops1.json"
UPSTREAM_INFO = f"pillow-{UPSTREAM_VERSION}.dist-info/"
REBUILT_INFO = f"pillow-{LOCAL_VERSION}.dist-info/"
PROVENANCE_URL = (
    "https://github.com/mishrasanjeev/caseops/blob/main/apps/api/vendor/" + MANIFEST_NAME
)

IMAGINGMATH_OLD_BLOCK = (
    "#define DIV_I(type, v1, v2) ((v2) != 0) ? (v1) / (v2) : 0\n"
    "#define DIV_F(type, v1, v2) ((v2) != 0.0F) ? (v1) / (v2) : 0.0F\n"
    "\n"
    "#define MOD_I(type, v1, v2) ((v2) != 0) ? (v1) % (v2) : 0\n"
    "#define MOD_F(type, v1, v2) ((v2) != 0.0F) ? fmod((v1), (v2)) : 0.0F\n"
)
IMAGINGMATH_NEW_BLOCK = (
    "/* Handle potential overflow of INT32_MIN / -1 */\n"
    "#define DIV_I(type, v1, v2) \\\n"
    "    ((v2) == 0) ? 0 : ((v2) == -1 && (v1) == INT32_MIN) ? INT32_MIN : (v1) / (v2)\n"
    "#define DIV_F(type, v1, v2) ((v2) == 0.0F) ? 0.0F : (v1) / (v2)\n"
    "\n"
    "#define MOD_I(type, v1, v2) ((v2) == 0 || (v2) == -1) ? 0 : (v1) % (v2)\n"
    "#define MOD_F(type, v1, v2) ((v2) == 0.0F) ? 0.0F : fmod((v1), (v2))\n"
)


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def read_members(data: bytes) -> dict[str, bytes]:
    with ZipFile(io.BytesIO(data)) as wheel:
        names = [info.filename for info in wheel.infolist() if not info.is_dir()]
        if len(names) != len(set(names)) or len(names) > 512:
            raise ValueError("Unexpected wheel member inventory")
        return {name: wheel.read(name) for name in names}


def check_record(members: dict[str, bytes], info_prefix: str) -> None:
    record_name = info_prefix + "RECORD"
    rows = list(csv.reader(io.StringIO(members[record_name].decode())))
    if len(rows) != len(members) or {row[0] for row in rows} != members.keys():
        raise ValueError("RECORD does not cover the complete wheel")
    for name, digest, size in rows:
        if name == record_name:
            if digest or size:
                raise ValueError("RECORD cannot hash itself")
            continue
        expected = base64.urlsafe_b64encode(hashlib.sha256(members[name]).digest())
        if digest != "sha256=" + expected.rstrip(b"=").decode() or size != str(len(members[name])):
            raise ValueError(f"Invalid RECORD hash or size: {name}")


def rebuild(upstream_wheel: bytes, patched_so: bytes, source_diff: str) -> tuple[bytes, dict]:
    if sha256(upstream_wheel) != UPSTREAM_WHEEL_SHA256:
        raise ValueError("Input is not the exact reviewed official Pillow 13.0.0 wheel")
    if sha256(patched_so) != PATCHED_SO_SHA256 or len(patched_so) != PATCHED_SO_BYTES:
        raise ValueError("Input _imagingmath shared library does not match reviewed build")
    original = read_members(upstream_wheel)
    check_record(original, UPSTREAM_INFO)
    if PATCHED_SO_MEMBER not in original:
        raise ValueError("Expected upstream _imagingmath shared library missing")

    # Rename pillow-13.0.0.dist-info/ -> pillow-13.0.0+caseops1.dist-info/
    renamed: dict[str, bytes] = {}
    origin_map: dict[str, str] = {}
    for name, payload in original.items():
        target = (
            REBUILT_INFO + name[len(UPSTREAM_INFO) :]
            if name.startswith(UPSTREAM_INFO)
            else name
        )
        renamed[target] = payload
        origin_map[target] = name

    members = dict(renamed)
    members[PATCHED_SO_MEMBER] = patched_so

    metadata = BytesParser(policy=policy.default).parsebytes(original[UPSTREAM_INFO + "METADATA"])
    label = (
        f"CaseOps security backport {LOCAL_VERSION} of upstream Pillow {UPSTREAM_VERSION}. "
        f"Applies upstream commit {UPSTREAM_COMMIT} (PR #10641) to src/_imagingmath.c "
        f"for {CVE_ID} / {ADVISORY_ID} (INT32_MIN / -1 and INT32_MIN % -1 overflow guard). "
        "All other upstream runtime modules, bundled shared libraries, LICENSE, and SBOMs "
        "are byte-identical to official PyPI Pillow 13.0.0. This is not an upstream release."
    )
    updated = EmailMessage(policy=policy.default.clone(max_line_length=0, linesep="\n", utf8=True))
    version_seen = False
    for name, value in metadata.raw_items():
        if name.lower() == "version":
            value = LOCAL_VERSION
            version_seen = True
        updated[name] = value
    if not version_seen:
        raise ValueError("Upstream METADATA missing Version header")
    updated["Project-URL"] = f"CaseOps-Provenance, {PROVENANCE_URL}"
    updated.set_payload(label.encode("utf-8") + b"\n\n" + metadata.get_payload(decode=True))
    members[REBUILT_INFO + "METADATA"] = updated.as_bytes()

    wheel_text = original[UPSTREAM_INFO + "WHEEL"].decode("utf-8")
    expected_wheel = (
        "Wheel-Version: 1.0\n"
        "Generator: setuptools (84.0.0)\n"
        "Root-Is-Purelib: false\n"
        "Tag: cp313-cp313-manylinux_2_27_x86_64\n"
        "Tag: cp313-cp313-manylinux_2_28_x86_64\n\n"
    )
    if wheel_text != expected_wheel:
        raise ValueError(f"Unexpected upstream WHEEL metadata: {wheel_text!r}")
    members[REBUILT_INFO + "WHEEL"] = wheel_text.replace(
        "Generator: setuptools (84.0.0)\n",
        "Generator: CaseOps security backport (upstream setuptools 84.0.0)\n",
        1,
    ).encode("utf-8")

    record = io.StringIO(newline="")
    writer = csv.writer(record, lineterminator="\n")
    for name in sorted(members):
        if name != REBUILT_INFO + "RECORD":
            digest = base64.urlsafe_b64encode(hashlib.sha256(members[name]).digest())
            writer.writerow((name, "sha256=" + digest.rstrip(b"=").decode(), len(members[name])))
    writer.writerow((REBUILT_INFO + "RECORD", "", ""))
    members[REBUILT_INFO + "RECORD"] = record.getvalue().encode("utf-8")
    check_record(members, REBUILT_INFO)

    output = io.BytesIO()
    with ZipFile(output, "w", compression=ZIP_DEFLATED, compresslevel=9) as archive:
        for name in sorted(members, key=lambda item: (item.startswith(REBUILT_INFO), item)):
            entry = ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
            entry.compress_type = ZIP_DEFLATED
            entry.create_system = 3
            mode = 0o100755 if name.endswith(".so") or ".so." in name else 0o100644
            entry.external_attr = mode << 16
            archive.writestr(entry, members[name], compress_type=ZIP_DEFLATED, compresslevel=9)
    result = output.getvalue()

    changed = [name for name in sorted(members) if members[name] != renamed[name]]
    expected_changed = sorted([
        PATCHED_SO_MEMBER,
        REBUILT_INFO + "METADATA",
        REBUILT_INFO + "RECORD",
        REBUILT_INFO + "WHEEL",
    ])
    if changed != expected_changed:
        raise ValueError(f"Unexpected changed members: {changed}")

    changed_entries: dict[str, dict] = {}
    for name in changed:
        orig_bytes = renamed[name]
        new_bytes = members[name]
        entry_info: dict[str, object] = {
            "upstream_member": origin_map[name],
            "upstream_sha256": sha256(orig_bytes),
            "rebuilt_sha256": sha256(new_bytes),
            "rebuilt_bytes": len(new_bytes),
        }
        if name == PATCHED_SO_MEMBER:
            entry_info["source_patch_commit"] = UPSTREAM_COMMIT
            entry_info["source_patch_url"] = UPSTREAM_COMMIT_URL
            entry_info["source_diff"] = source_diff
            entry_info["builder_image"] = BUILDER_IMAGE
        elif name != REBUILT_INFO + "RECORD":
            entry_info["diff"] = "".join(
                difflib.unified_diff(
                    orig_bytes.decode("utf-8").splitlines(keepends=True),
                    new_bytes.decode("utf-8").splitlines(keepends=True),
                    fromfile="upstream/" + origin_map[name],
                    tofile="caseops/" + name,
                )
            )
        changed_entries[name] = entry_info

    license_path = REBUILT_INFO + "licenses/LICENSE"
    manifest = {
        "distribution": "pillow",
        "upstream_version": UPSTREAM_VERSION,
        "version": LOCAL_VERSION,
        "advisory": {
            "id": ADVISORY_ID,
            "cve": CVE_ID,
            "url": ADVISORY_URL,
            "upstream_fix_commit": UPSTREAM_COMMIT,
            "upstream_fix_url": UPSTREAM_COMMIT_URL,
        },
        "description": label,
        "provenance_url": PROVENANCE_URL,
        "license": {
            "spdx": "MIT-CMU",
            "path": license_path,
            "sha256": sha256(members[license_path]),
        },
        "upstream": {
            "wheel": {
                "filename": UPSTREAM_WHEEL_NAME,
                "url": UPSTREAM_WHEEL_URL,
                "sha256": UPSTREAM_WHEEL_SHA256,
            },
            "sdist": {
                "filename": UPSTREAM_SDIST_NAME,
                "url": UPSTREAM_SDIST_URL,
                "sha256": UPSTREAM_SDIST_SHA256,
            },
        },
        "rebuilt": {
            "filename": WHEEL_NAME,
            "sha256": sha256(result),
            "bytes": len(result),
        },
        "changed_members": changed_entries,
        "unchanged_members": {
            name: sha256(members[name]) for name in sorted(members) if name not in changed
        },
    }
    return result, manifest


def verify(wheel: bytes, manifest: dict) -> None:
    if sha256(wheel) != manifest["rebuilt"]["sha256"]:
        raise ValueError("Rebuilt wheel digest differs from provenance")
    if len(wheel) != manifest["rebuilt"]["bytes"]:
        raise ValueError("Rebuilt wheel byte length differs from provenance")
    members = read_members(wheel)
    expected = manifest["unchanged_members"] | {
        name: item["rebuilt_sha256"] for name, item in manifest["changed_members"].items()
    }
    if {name: sha256(data) for name, data in members.items()} != expected:
        raise ValueError("Wheel member bytes differ from reviewed provenance")
    check_record(members, REBUILT_INFO)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--upstream-wheel", type=Path, required=True)
    parser.add_argument("--patched-so", type=Path, required=True)
    parser.add_argument("--orig-c", type=Path, required=True)
    parser.add_argument("--patched-c", type=Path, required=True)
    parser.add_argument("--output", type=Path, default=Path(__file__).resolve().parent)
    args = parser.parse_args()

    source_diff = "".join(
        difflib.unified_diff(
            args.orig_c.read_text(encoding="utf-8").splitlines(keepends=True),
            args.patched_c.read_text(encoding="utf-8").splitlines(keepends=True),
            fromfile="upstream/src/_imagingmath.c",
            tofile="caseops/src/_imagingmath.c",
        )
    )
    wheel, manifest = rebuild(
        args.upstream_wheel.read_bytes(),
        args.patched_so.read_bytes(),
        source_diff,
    )
    verify(wheel, manifest)
    args.output.mkdir(parents=True, exist_ok=True)
    wheel_path = args.output / WHEEL_NAME
    manifest_path = args.output / MANIFEST_NAME
    wheel_path.write_bytes(wheel)
    manifest_path.write_text(
        json.dumps(manifest, indent=2, sort_keys=True, ensure_ascii=True) + "\n",
        encoding="utf-8",
    )
    print(f"Wrote {wheel_path} ({len(wheel)} bytes, sha256={manifest['rebuilt']['sha256']})")
    print(f"Wrote {manifest_path}")


if __name__ == "__main__":
    main()
