"""Make the reviewed VoyageAI 0.3.7 wheel with contextualized chunking optional."""

from __future__ import annotations

import argparse
import base64
import csv
import hashlib
import io
import json
from pathlib import Path
from zipfile import ZIP_STORED, ZipFile, ZipInfo

UPSTREAM_WHEEL = "voyageai-0.3.7-py3-none-any.whl"
UPSTREAM_URL = (
    "https://files.pythonhosted.org/packages/60/64/"
    "89f6325666d6836979f94ac88b96fefc7527e02e61abc81359843585e088/"
    + UPSTREAM_WHEEL
)
UPSTREAM_SHA256 = "909f6c033001e5a3b3caf970525bf3614a1bfef9003cf3c3b68207dfdb53e86d"
BUILD = "1caseops1"
WHEEL = f"voyageai-0.3.7-{BUILD}-py3-none-any.whl"
MANIFEST = f"voyageai-0.3.7-{BUILD}.json"
INFO = "voyageai-0.3.7.dist-info/"
LICENSE = INFO + "LICENSE"
RECORD = INFO + "RECORD"
CHUNKING = "voyageai/chunking.py"


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def record_entry(name: str, data: bytes) -> tuple[str, str, str]:
    digest = base64.urlsafe_b64encode(hashlib.sha256(data).digest()).decode().rstrip("=")
    return (name, "sha256=" + digest, str(len(data)))


def replace_once(data: bytes, old: bytes, new: bytes) -> bytes:
    if data.count(old) != 1:
        raise ValueError("The reviewed VoyageAI patch input changed")
    return data.replace(old, new, 1)


def rebuild(upstream: bytes) -> tuple[bytes, dict]:
    if sha256(upstream) != UPSTREAM_SHA256:
        raise ValueError("Input must match the published VoyageAI 0.3.7 wheel")
    with ZipFile(io.BytesIO(upstream)) as archive:
        names = archive.namelist()
        if len(names) != 28 or len(set(names)) != 28:
            raise ValueError("Unexpected VoyageAI wheel member inventory")
        original = {name: archive.read(name) for name in names}

    original_entries = list(csv.reader(io.StringIO(original[RECORD].decode())))
    expected_entries = {
        record_entry(name, content) for name, content in original.items() if name != RECORD
    } | {(RECORD, "", "")}
    if len(original_entries) != len(expected_entries) or {
        tuple(row) for row in original_entries
    } != expected_entries:
        raise ValueError("Official VoyageAI wheel RECORD does not match its members")

    members = dict(original)
    chunking = replace_once(
        original[CHUNKING],
        b"from langchain_text_splitters import RecursiveCharacterTextSplitter\n\n",
        b"",
    )
    members[CHUNKING] = replace_once(
        chunking,
        b"    splitter = RecursiveCharacterTextSplitter(\n",
        b"    try:\n"
        b"        from langchain_text_splitters import RecursiveCharacterTextSplitter\n"
        b"    except ModuleNotFoundError as exc:\n"
        b"        if exc.name != 'langchain_text_splitters':\n"
        b"            raise\n"
        b"        raise ImportError(\n"
        b"            'Install voyageai[contextualized-chunking] to use the default chunker'\n"
        b"        ) from exc\n\n"
        b"    splitter = RecursiveCharacterTextSplitter(\n",
    )
    members[INFO + "METADATA"] = replace_once(
        original[INFO + "METADATA"],
        b"Requires-Dist: langchain-text-splitters (>=0.3.8)\n",
        b"Provides-Extra: contextualized-chunking\n"
        b'Requires-Dist: langchain-text-splitters (>=0.3.8) ; extra == "contextualized-chunking"\n',
    )
    members[INFO + "WHEEL"] = replace_once(
        original[INFO + "WHEEL"],
        b"Generator: poetry-core 1.9.1\n",
        b"Generator: CaseOps compatibility rebuild (upstream poetry-core 1.9.1)\n"
        + f"Build: {BUILD}\n".encode(),
    )
    record = io.StringIO(newline="")
    writer = csv.writer(record, lineterminator="\n")
    for name, data in sorted(members.items()):
        if name != RECORD:
            writer.writerow(record_entry(name, data))
    writer.writerow((RECORD, "", ""))
    members[RECORD] = record.getvalue().encode()

    output = io.BytesIO()
    # Stored data and fixed headers make the rebuild independent of ZIP compression libraries.
    with ZipFile(output, "w", compression=ZIP_STORED) as archive:
        for name in sorted(members, key=lambda name: (name.startswith(INFO), name)):
            entry = ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, members[name])

    result = output.getvalue()
    changed = {name for name in members if members[name] != original[name]}
    if changed != {CHUNKING, INFO + "METADATA", INFO + "WHEEL", RECORD}:
        raise ValueError("Rebuild changed a member outside the reviewed scope")
    return result, {
        "distribution": "voyageai",
        "version": "0.3.7",
        "build": BUILD,
        "description": "Move the default contextualized chunker's dependency to an extra.",
        "upstream": {"filename": UPSTREAM_WHEEL, "url": UPSTREAM_URL, "sha256": UPSTREAM_SHA256},
        "rebuilt": {"filename": WHEEL, "sha256": sha256(result), "bytes": len(result)},
        "license": {"spdx": "MIT", "path": LICENSE, "sha256": sha256(original[LICENSE])},
        "changed_members": {
            name: {
                "upstream_sha256": sha256(original[name]),
                "rebuilt_sha256": sha256(members[name]),
            }
            for name in sorted(changed)
        },
        "unchanged_members": {
            name: sha256(data) for name, data in sorted(members.items()) if name not in changed
        },
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--upstream", type=Path, required=True)
    parser.add_argument("--output", type=Path, default=Path(__file__).resolve().parent)
    parser.add_argument("--verify", action="store_true")
    args = parser.parse_args()
    wheel, manifest = rebuild(args.upstream.read_bytes())
    provenance = (json.dumps(manifest, indent=2, sort_keys=True) + "\n").encode()
    for name, data in ((WHEEL, wheel), (MANIFEST, provenance)):
        target = args.output / name
        if args.verify:
            if target.read_bytes() != data:
                raise ValueError(f"Local {name} differs from the reviewed rebuild")
        else:
            with target.open("xb") as destination:
                destination.write(data)


if __name__ == "__main__":
    main()
