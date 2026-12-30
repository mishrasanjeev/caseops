"""Offline deterministic rebuild of private glob 14.0.6-caseops.4.

glob 14.0.6-caseops.4 is glob 14.0.6-caseops.3 with its four default
CommonJS/ESM minified bundle leaves rebuilt by official esbuild 0.28.2 against
official minimatch 11.0.31, @isaacs/nonrecursive-glob-match 1.1.14 and
brace-expansion 5.1.6 instead of 11.0.10 / 1.1.0 / 5.0.13 (GHSA-p9q2-3w37-w9wr).
Every other member is retained byte-for-byte except the version and the CaseOps
records.

The build first requires a minimatch 11.0.10 control build to reproduce the
reviewed caseops.3 leaves exactly, then two fresh minimatch 11.0.31 builds to be
byte-equal. Every bundled source must equal its official package source. No
network access, npm lifecycle or package script is used.
"""
from pathlib import Path
import argparse
import base64
import gzip
import hashlib
import importlib.util
import io
import json
import os
import platform
import posixpath
import subprocess
import sys
import tarfile
import tempfile
import time
import zlib

ROOT = Path(__file__).resolve().parents[2]
_spec = importlib.util.spec_from_file_location("caseops_npm_rebundle", Path(__file__).with_name("rebuild-picomatch-compat.py"))
_rebundle = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_rebundle)
read_pinned, verify_output = _rebundle.read_pinned, _rebundle.verify_output

PREVIOUS_PATH = ROOT / "apps/mobile/vendor/glob-14.0.6-caseops.3/glob-14.0.6-caseops.3.tgz"
PREVIOUS_VERSION = "14.0.6-caseops.3"
PREVIOUS_SHA256 = "5276e0b13328feede786c2f3ab40c26580572c46fdaddb4376f3fa8fd5010a86"
VERSION = "14.0.6-caseops.4"
ARCHIVE = "glob-" + VERSION + ".tgz"
PROVENANCE = "glob-" + VERSION + ".provenance.json"
ADVISORY = "GHSA-p9q2-3w37-w9wr"
OLD_MINIMATCH, NEW_MINIMATCH = "11.0.10", "11.0.31"
OLD_BRACE, NEW_BRACE = "5.0.13", "5.1.6"
OLD_NONRECURSIVE, NEW_NONRECURSIVE = "1.1.0", "1.1.14"
REPLACED_EMBEDDED = {
    "minimatch": (OLD_MINIMATCH, NEW_MINIMATCH),
    "@isaacs/nonrecursive-glob-match": (OLD_NONRECURSIVE, NEW_NONRECURSIVE),
    "brace-expansion": (OLD_BRACE, NEW_BRACE),
}
REGISTRY = "https://registry.npmjs.org/"
# Official registry archives, named by their registry leaf: sha256, integrity, size.
OFFICIAL = {
    ("glob", "14.0.6"): ("25783530017d408140b709492053f419379b272ecd6ec36b09e23b65bc2e7467",
                         "sha512-OwXjVP2svY5EyLY75Vek96C8qK43gqrt4xsZ+qSILdnaEiJPXkd62mcfUSNx/TQErQRdu5uM5kF67sfONragKw==", 445513),
    ("minimatch", OLD_MINIMATCH): ("d40cebf4cdc8685dc7d4dad80e9da37e37d40a182d23232a9468062a46304258",
                                   "sha512-L3/cjhQ5E6lft0VCp/2mO3Ic74RnutKy3rz7iGwp/6w1hKcO262g2rbfacFyw6eBig5OdI0nu5PpuA0/WQs9Tw==", 123772),
    ("minimatch", NEW_MINIMATCH): ("fbfb998d076616014b0c0a0c6c5a7ec497cf86e94fbd5d38e5acd7af0a341f6f",
                                   "sha512-0VVQGntbs5RFfnaw6ANgBB/l2Vxwxah4TK+yhXnTkpSpnQiBksd+msHqiZj3qhn3iTwZpFWTXZPfnOQCMTtcfA==", 210176),
    ("@isaacs/nonrecursive-glob-match", OLD_NONRECURSIVE): (
        "d8eab172188bcaa83b950160fcd7c0b9dc68f44f7c470660e5d7f4c8a437d658",
        "sha512-GPm/Dbvk5RLmhRnxXIa7nTpK0xtl4E0wj0MslsuNiJ1FIROU+2+9lgUC/dgF7Ey4QCWhfEsgxilMRMCdHPfDfw==", 106359),
    ("@isaacs/nonrecursive-glob-match", NEW_NONRECURSIVE): (
        "4af8d31b918f985641bf6defbe90a6985e505e0fd227734827483ba1e5f2d296",
        "sha512-eqjzNmPw1AyLqUOgS+CPLPCYk05vmZ1yXZeUg+Mv0Fg2YTCtPWVT87/Mf9Ybmhdvp4MSpUQofsme45w6pj+p9Q==", 56304),
    ("path-scurry", "3.0.0"): ("28d5862f70595973f00d63bb219083d6ed7a28488685a73a1c3340ba55688675",
                               "sha512-1pTbQqH1wIwMi/eleQ5leFTTCkzFsPcgXNjwOA8YGGW/W4/kHT3dssE7Z6NH+zuqNLOzOB0uaD61yl7cAcVhgg==", 103785),
    ("minipass", "7.1.3"): ("52ac61be743755e3fdc98e560086d0d4a1e2c7fd3643387792db38e322d27d12",
                            "sha512-tEBHqDnIoM/1rXME1zgka9g6Q2lcoCkxHLuc7ODJ5BxbP5d4c2Z5cGgtXAku59200Cx7diuHTOYfSBD8n6mm8A==", 83605),
    ("lru-cache", "11.5.3"): ("d18739bbd7d0091d30d2cca58e120c8b70ac09a5a21aa4b2b3e9afb2dc4084d8",
                              "sha512-U4N8FgzmWxc8k1VH8Kr6lQg18U7Fjvby6wXHVRX/ZZ7IwWbRMgrRbP0Wrb5q5NVinryp4SQampHKdvtecItxUg==", 697866),
    ("brace-expansion", OLD_BRACE): ("015c8761629e59fc31f3a6e472a940f6d759fc8227e67882c399dfb9a703ae6e",
                                     "sha512-Vh3dmFbc4wZeox7M9I/0L9GfFd83Su4+yCck/OF9Gi/P/dAHn0RT7X4K9R7gMNMhDck3DvhR6QXsnQdjjgwNvQ==", 32333),
    ("brace-expansion", NEW_BRACE): ("b48af9ac230f8fc465a12e6d71dc825fad1816d006e8bddbb324d96b80ec85d5",
                                     "sha512-5lEFQ+l0ycwynRkc7f9Cny32Pe2tmBvE2G7qtlXR+bFo270j9N0v5pUDuJQDzbzFPwVjEEijs70FMeAnv4bsSw==", 51499),
    ("balanced-match", "4.0.4"): ("9025508d9125eee531bbc49ce3ae560183975ad595f058c378bd56af4152fb16",
                                  "sha512-BLrgEcRTwX2o6gGxGOCNyMvGSp35YofuYzw9h1IMTRmKqttAZZVU67bdb9Pr2vUHA8+j3i2tJfjO6C6+4myGTA==", 4199),
}
# Order of CASEOPS-BUNDLE-SOURCES.json sourceArchives and the attribution blocks.
EMBEDDED = ("glob", "minimatch", "@isaacs/nonrecursive-glob-match", "path-scurry", "minipass",
            "lru-cache", "brace-expansion", "balanced-match")
UNCHANGED_VERSIONS = {"glob": "14.0.6", "path-scurry": "3.0.0", "minipass": "7.1.3",
                      "lru-cache": "11.5.3", "balanced-match": "4.0.4"}
# Security-fixed suppliers whose bundled sources are listed as proofs.
FIXED = ("brace-expansion", "@isaacs/nonrecursive-glob-match", "minimatch")
LEAVES = ("dist/commonjs/index.min.js", "dist/commonjs/index.min.js.map",
          "dist/esm/index.min.js", "dist/esm/index.min.js.map")
RECORDS = ("CASEOPS-BACKPORT-NOTICE.txt", "CASEOPS-BUNDLE-LICENSES.txt", "CASEOPS-BUNDLE-SOURCES.json",
           "package.json")
CONTROL_FLAGS = ["--minify", "--platform=node", "--sourcemap", "--bundle", "--outfile", "--format"]
RAW_ALIAS_FLAGS = ["--alias:minimatch=minimatch/raw",
                   "--alias:@isaacs/nonrecursive-glob-match=@isaacs/nonrecursive-glob-match/raw"]
FLAGS = CONTROL_FLAGS + RAW_ALIAS_FLAGS
ESBUILD_VERSION = "0.28.2"
# Official esbuild 0.28.2 platform packages. All three produce identical output;
# the darwin-arm64 binary is the compiler recorded for caseops.2.
# package, integrity, archive sha256, archive size, binary member, binary sha256, binary size
ESBUILD = {
    "darwin-arm64": ("@esbuild/darwin-arm64",
                     "sha512-n4KqkOQrraxHJcgjM1RvwbigfQKIKJVpM7xp+KsxiyUSrRdIXnt73VhrPAx0fV44hgfmIVKjxMN9J1t5jySVkw==",
                     "1980cde09749094452b20d36ff267585ccb3f72749c7bc97291cd9996ccf5a2a", 4434422,
                     "package/bin/esbuild", "10b6243df618d374bb2d5c9cfbe7052e1405f6aa4e53a6164f11a91b9f2e1384", 10590882),
    "linux-x64": ("@esbuild/linux-x64",
                  "sha512-4xTZr1FUmSoQW4XIWmit3tzQrUTZM+N3P0XV8xROKYF50XfI7xeO90+1bZvNwxIufQ9hDQVRJH5YhgPVF8A/HQ==",
                  "9573bb2233aab0f9ea7647d5cca9726113cc1768de61d66b17267f4db84488f6", 4741809,
                  "package/bin/esbuild", "e1698a3d5c6c0798fee4fd3b5cc816651f460c63d390a7a26ea4beb0b1884100", 11427952),
    "win32-x64": ("@esbuild/win32-x64",
                  "sha512-5ebpxr3nWMzrL/rnUI755Jkuee0bHL/Gq0WTF9lvcpv73wAp5eu8MfBUgWK9bhWvZjj7yX8etf/8tI8Ney695g==",
                  "7286c3611b6f1f4c4d9ec90adcbc478407ff0d28ead96567f361d53e67613e19", 4829680,
                  "package/esbuild.exe", "c7bee37877d0aa6a046e52783fa0a2cf1a9ce5579d68bb3083bda99d4bff18ef", 11694592),
}
HOSTS = {("win32", "AMD64"): "win32-x64", ("linux", "x86_64"): "linux-x64", ("darwin", "arm64"): "darwin-arm64"}
COMPILER = {"flags": FLAGS, "name": "esbuild", "version": ESBUILD_VERSION,
            "officialPlatformBinaries": [
                {"package": package, "integrity": integrity, "member": member, "sha256": sha, "sizeBytes": size,
                 "url": REGISTRY + package + "/-/" + package.split("/")[1] + "-" + ESBUILD_VERSION + ".tgz"}
                for package, integrity, _, _, member, sha, size in sorted(ESBUILD.values())]}
SEPARATOR = "=" * 72 + "\n"
LICENCE_HEADER = "CaseOps glob bundle dependency attributions\nOriginal package notices are retained verbatim.\n\n"
NOTICE = """CaseOps dependency artifact repair

glob 14.0.6-caseops.4 retains official glob 14.0.6 source, raw dist, types and APIs.
Only the default CommonJS/ESM minified bundles and maps are rebuilt with official
minimatch 11.0.31, @isaacs/nonrecursive-glob-match 1.1.14 and brace-expansion 5.1.6 inputs.
minimatch 11.0.31 fixes GHSA-p9q2-3w37-w9wr; 14.0.6-caseops.3 embedded minimatch 11.0.10.
Glob's upstream main and Ignore braceExpandMax guards are retained unchanged.
Full bundled notices and immutable official input identities are retained.
No network access or npm lifecycle is used during rebuilding.
"""


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def sri(raw):
    return "sha512-" + base64.b64encode(hashlib.sha512(raw).digest()).decode()


def compact(value):
    return (json.dumps(value, sort_keys=True, separators=(",", ":")) + "\n").encode()


def registry_url(name, version):
    return REGISTRY + name + "/-/" + name.rsplit("/", 1)[-1] + "-" + version + ".tgz"


def official(raw, name, version):
    sha, integrity, size = OFFICIAL[(name, version)]
    if digest(raw) != sha or sri(raw) != integrity or len(raw) != size:
        raise ValueError("EXACT_OFFICIAL_INPUT_REQUIRED")
    return raw


def members(raw, limit=4096, byte_limit=33554432):
    files, total = {}, 0
    with tarfile.open(fileobj=io.BytesIO(raw), mode="r:gz") as archive:
        for item in archive:
            parts = item.name.split("/")
            if (not item.isfile() or parts[0] != "package" or len(parts) < 2
                    or any(part in ("", ".", "..") for part in parts) or item.name in files
                    or len(files) >= limit or item.mode not in (0o644, 0o755) or item.size > byte_limit):
                raise ValueError("BOUNDED_REGULAR_PACKAGE_MEMBERS_REQUIRED")
            body = archive.extractfile(item).read(item.size + 1)
            total += len(body)
            if len(body) != item.size or total > byte_limit:
                raise ValueError("PACKAGE_BYTES_BOUND")
            files[item.name[8:]] = (body, item.mode)
    return files


def pack(files):
    """GNU tar, sorted names, zero owner/time, then gzip level 9 with standard zlib."""
    if "ng" in zlib.ZLIB_RUNTIME_VERSION.lower():
        # zlib-ng deflate output differs; the reviewed archives use standard zlib.
        raise ValueError("STANDARD_ZLIB_REQUIRED")
    output = io.BytesIO()
    with tarfile.open(fileobj=output, mode="w", format=tarfile.GNU_FORMAT) as archive:
        for name, (body, mode) in sorted(files.items()):
            member = tarfile.TarInfo("package/" + name)
            member.size, member.mode = len(body), mode
            archive.addfile(member, io.BytesIO(body))
    compressed = io.BytesIO()
    with gzip.GzipFile(filename="", fileobj=compressed, mode="wb", compresslevel=9, mtime=0) as target:
        target.write(output.getvalue())
    return compressed.getvalue()


def official_sources(raw):
    """Map package-relative source path to content from official maps and src/ files."""
    sources = {}
    for name, (body, _) in members(raw).items():
        if name in LEAVES:
            # Glob's own default bundles embed dependency sources; they are what is rebuilt.
            continue
        if name.startswith("src/"):
            found = {name: body.decode("utf-8")}
        elif name.startswith("dist/") and name.endswith(".js.map"):
            value = json.loads(body)
            content = value.get("sourcesContent") or []
            if len(content) != len(value["sources"]):
                continue
            base = posixpath.dirname(name)
            found = {posixpath.normpath(posixpath.join(base, s)): c for s, c in zip(value["sources"], content)}
        else:
            continue
        for path, text in found.items():
            if not path.startswith("src/") or sources.setdefault(path, text) != text:
                raise ValueError("AMBIGUOUS_OFFICIAL_SOURCE")
    return sources


def bundle_proofs(leaves, references):
    """Require every bundled source to equal its reference; list the fixed suppliers' sources."""
    proofs = []
    for directory in ("commonjs", "esm"):
        code = leaves["dist/" + directory + "/index.min.js"]
        value = json.loads(leaves["dist/" + directory + "/index.min.js.map"])
        if (set(value) != {"version", "sources", "sourcesContent", "mappings", "names"}
                or len(value["sources"]) != len(value["sourcesContent"])
                or not code.endswith(b"\n//# sourceMappingURL=index.min.js.map\n")):
            raise ValueError("EXACT_DEFAULT_BUNDLE_SHAPE_REQUIRED")
        matches, seen = [], set()
        for source, content in zip(value["sources"], value["sourcesContent"]):
            if source.startswith("../../node_modules/") and "/src/" in source:
                rest = source[len("../../node_modules/"):]
                package, relative = rest[:rest.index("/src/")], rest[rest.index("/src/") + 1:]
            elif source.startswith("../../src/"):
                package, relative = "glob", source[len("../../"):]
            else:
                raise ValueError("UNEXPECTED_BUNDLED_SOURCE")
            if package not in references or references[package].get(relative) != content:
                raise ValueError("BUNDLED_SOURCE_NOT_REFERENCE")
            seen.add(package)
            if package in FIXED:
                matches.append({"package": package, "sha256": digest(content.encode()),
                                "source": posixpath.basename(relative)})
        if seen != set(EMBEDDED):
            raise ValueError("COMPLETE_EMBEDDED_PACKAGE_SET_REQUIRED")
        proofs.append({"fixedSourceMatches": matches, "format": directory, "sha256": digest(code)})
    return proofs


def licence_block(raw, name, version):
    files = members(raw)
    names = [n for n in files if "/" not in n and n.upper().startswith("LICENSE")]
    if len(names) != 1:
        raise ValueError("SINGLE_UPSTREAM_LICENCE_REQUIRED")
    text = files[names[0]][0].decode("utf-8")
    if not text.endswith("\n"):
        raise ValueError("TERMINATED_UPSTREAM_LICENCE_REQUIRED")
    return name + " " + version + "\n" + sri(raw) + "\n\nUpstream " + names[0] + "\n" + text + "\n"


def split_licences(text):
    parts = text.split(SEPARATOR)
    if parts[0] != LICENCE_HEADER or len(parts) != len(EMBEDDED) + 1:
        raise ValueError("EXACT_ATTRIBUTION_LAYOUT_REQUIRED")
    blocks = [part[:-1] if index < len(EMBEDDED) - 1 else part for index, part in enumerate(parts[1:])]
    if join_licences(blocks) != text:
        raise ValueError("EXACT_ATTRIBUTION_LAYOUT_REQUIRED")
    for block, name in zip(blocks, EMBEDDED):
        if not block.startswith(name + " "):
            raise ValueError("EXACT_ATTRIBUTION_ORDER_REQUIRED")
    return blocks


def join_licences(blocks):
    return LICENCE_HEADER + SEPARATOR + ("\n" + SEPARATOR).join(blocks)


def derive(previous_raw, old_minimatch_raw, new_minimatch_raw, old_brace_raw, new_brace_raw,
           old_nonrecursive_raw, new_nonrecursive_raw, leaves):
    """Compose caseops.4 from caseops.3, the official fixed suppliers and rebuilt leaves."""
    if digest(previous_raw) != PREVIOUS_SHA256:
        raise ValueError("EXACT_PREVIOUS_GLOB_REQUIRED")
    official(old_minimatch_raw, "minimatch", OLD_MINIMATCH)
    official(new_minimatch_raw, "minimatch", NEW_MINIMATCH)
    official(old_brace_raw, "brace-expansion", OLD_BRACE)
    official(new_brace_raw, "brace-expansion", NEW_BRACE)
    official(old_nonrecursive_raw, "@isaacs/nonrecursive-glob-match", OLD_NONRECURSIVE)
    official(new_nonrecursive_raw, "@isaacs/nonrecursive-glob-match", NEW_NONRECURSIVE)
    if set(leaves) != set(LEAVES):
        raise ValueError("EXACT_REBUILT_LEAVES_REQUIRED")
    previous = members(previous_raw)
    if pack(previous) != previous_raw:
        raise ValueError("PREVIOUS_PACKING_NOT_REPRODUCED")
    manifest = json.loads(previous["package.json"][0])
    sources = json.loads(previous["CASEOPS-BUNDLE-SOURCES.json"][0])
    if (compact(manifest) != previous["package.json"][0] or manifest["version"] != PREVIOUS_VERSION
            or compact(sources) != previous["CASEOPS-BUNDLE-SOURCES.json"][0]
            or sources["localVersion"] != PREVIOUS_VERSION
            or [row["name"] for row in sources["sourceArchives"]] != list(EMBEDDED)):
        raise ValueError("EXACT_PREVIOUS_RECORDS_REQUIRED")
    # Unchanged suppliers are referenced by the previous reviewed bundle text;
    # the fixed suppliers by their official package sources.
    def previous_references(minimatch_raw, brace_raw, nonrecursive_raw):
        references = {}
        for directory in ("commonjs", "esm"):
            value = json.loads(previous["dist/" + directory + "/index.min.js.map"][0])
            for source, content in zip(value["sources"], value["sourcesContent"]):
                if source.startswith("../../src/"):
                    package, relative = "glob", source[len("../../"):]
                else:
                    rest = source[len("../../node_modules/"):]
                    package, relative = rest[:rest.index("/src/")], rest[rest.index("/src/") + 1:]
                if package not in FIXED and references.setdefault(package, {}).setdefault(relative, content) != content:
                    raise ValueError("AMBIGUOUS_PREVIOUS_SOURCE")
        for path, (body, _) in previous.items():
            if path.startswith("src/") and references["glob"].get(path) != body.decode("utf-8"):
                raise ValueError("PREVIOUS_GLOB_SOURCE_CHANGED")
        references.update({"minimatch": official_sources(minimatch_raw),
                           "brace-expansion": official_sources(brace_raw),
                           "@isaacs/nonrecursive-glob-match": official_sources(nonrecursive_raw)})
        return references
    previous_leaves = {leaf: previous[leaf][0] for leaf in LEAVES}
    if bundle_proofs(previous_leaves, previous_references(old_minimatch_raw, old_brace_raw, old_nonrecursive_raw)) != sources["defaultBundles"]:
        raise ValueError("PREVIOUS_BUNDLE_PROOFS_NOT_REPRODUCED")
    proofs = bundle_proofs(leaves, previous_references(new_minimatch_raw, new_brace_raw, new_nonrecursive_raw))
    blocks = split_licences(previous["CASEOPS-BUNDLE-LICENSES.txt"][0].decode("utf-8"))
    old_inputs = {
        "minimatch": (OLD_MINIMATCH, old_minimatch_raw),
        "@isaacs/nonrecursive-glob-match": (OLD_NONRECURSIVE, old_nonrecursive_raw),
        "brace-expansion": (OLD_BRACE, old_brace_raw),
    }
    new_inputs = {
        "minimatch": (NEW_MINIMATCH, new_minimatch_raw),
        "@isaacs/nonrecursive-glob-match": (NEW_NONRECURSIVE, new_nonrecursive_raw),
        "brace-expansion": (NEW_BRACE, new_brace_raw),
    }
    for name in ("minimatch", "@isaacs/nonrecursive-glob-match", "brace-expansion"):
        position = EMBEDDED.index(name)
        old_ver, old_raw = old_inputs[name]
        new_ver, new_raw = new_inputs[name]
        if blocks[position] != licence_block(old_raw, name, old_ver):
            raise ValueError("EXACT_PREVIOUS_SUPPLIER_ATTRIBUTION_REQUIRED")
        blocks[position] = licence_block(new_raw, name, new_ver)
        old_row = sources["sourceArchives"][position]
        old_sha, old_sri, old_size = OFFICIAL[(name, old_ver)]
        if (old_row["version"] != old_ver or old_row["sri"] != old_sri
                or old_row["reference"]["sha256"] != old_sha or old_row["reference"]["sizeBytes"] != old_size):
            raise ValueError("EXACT_PREVIOUS_SUPPLIER_SOURCE_REQUIRED")
        sources["sourceArchives"][position] = {
            "name": name,
            "reference": {"path": registry_url(name, new_ver), "sha256": digest(new_raw), "sizeBytes": len(new_raw)},
            "sri": sri(new_raw), "version": new_ver,
        }
    sources.update(localVersion=VERSION, compiler=COMPILER, defaultBundles=proofs)
    manifest["version"] = VERSION
    files = dict(previous)
    files.update({leaf: (leaves[leaf], previous[leaf][1]) for leaf in LEAVES})
    files.update({"package.json": (compact(manifest), 0o644),
                  "CASEOPS-BACKPORT-NOTICE.txt": (NOTICE.encode(), 0o644),
                  "CASEOPS-BUNDLE-LICENSES.txt": (join_licences(blocks).encode(), 0o644),
                  "CASEOPS-BUNDLE-SOURCES.json": (compact(sources), 0o644)})
    changed = sorted(name for name in files if files[name] != previous[name])
    if set(files) != set(previous) or not set(changed) <= set(LEAVES) | set(RECORDS):
        raise ValueError("GLOB_SCOPE_CHANGE_REFUSED")
    archive = pack(files)
    embedded = []
    for name in EMBEDDED:
        version = new_inputs[name][0] if name in new_inputs else UNCHANGED_VERSIONS[name]
        sha, integrity, size = OFFICIAL[(name, version)]
        embedded.append({"integrity": integrity, "name": name, "sha256": sha, "sizeBytes": size,
                         "url": registry_url(name, version), "version": version})
    glob_sha, glob_sri, glob_size = OFFICIAL[("glob", "14.0.6")]
    provenance = {
        "advisory": ADVISORY, "allOtherPublishedRawDistAndTypesUnchanged": True,
        "artifact": {"filename": ARCHIVE, "integrity": sri(archive), "sha256": digest(archive),
                     "sizeBytes": len(archive)},
        "auditExceptionAdded": False, "changedMembers": changed, "compiler": COMPILER,
        "controlBuild": {"minimatch": OLD_MINIMATCH, "brace-expansion": OLD_BRACE,
                         "@isaacs/nonrecursive-glob-match": OLD_NONRECURSIVE,
                         "reproducedArtifactSha256": PREVIOUS_SHA256,
                         "leaves": {leaf: digest(previous[leaf][0]) for leaf in LEAVES}},
        "embeddedPackages": embedded, "fixedDefaultBundleProofs": proofs,
        "fullBundledAttributions": "CASEOPS-BUNDLE-LICENSES.txt", "modifiedRuntimeLeaves": list(LEAVES),
        "name": "glob", "officialFixedArtifact": False,
        "packageFiles": {name: digest(body) for name, (body, _) in sorted(files.items())},
        "previousArtifact": {"filename": PREVIOUS_PATH.name, "sha256": PREVIOUS_SHA256,
                             "sizeBytes": len(previous_raw), "version": PREVIOUS_VERSION},
        "privateCompatibilityBackport": True,
        "replacedEmbeddedPackage": {"name": "minimatch", "from": OLD_MINIMATCH, "to": NEW_MINIMATCH},
        "replacedEmbeddedPackages": [
            {"name": name, "from": old_v, "to": new_v} for name, (old_v, new_v) in REPLACED_EMBEDDED.items()
        ],
        "twoIndependentBuildsByteEqual": True,
        "upstream": {"integrity": glob_sri, "sha256": glob_sha, "sizeBytes": glob_size,
                     "url": registry_url("glob", "14.0.6")},
        "version": VERSION,
    }
    return {ARCHIVE: archive, PROVENANCE: compact(provenance)}


def esbuild_binary(raw, host):
    _, integrity, archive_sha, archive_size, member, sha, size = ESBUILD[host]
    if sri(raw) != integrity or digest(raw) != archive_sha or len(raw) != archive_size:
        raise ValueError("EXACT_OFFICIAL_ESBUILD_PACKAGE_REQUIRED")
    files = members(raw, limit=16, byte_limit=16777216)
    body = files.get(member[8:], (b"", 0))[0]
    if digest(body) != sha or len(body) != size:
        raise ValueError("EXACT_OFFICIAL_ESBUILD_BINARY_REQUIRED")
    return body


def bundle(archives, versions, compiler, deadline, raw_aliases=False):
    """Run official esbuild over freshly extracted official inputs in a new directory."""
    with tempfile.TemporaryDirectory(prefix="caseops-glob-build-") as temporary:
        root = Path(temporary).resolve()
        layout = [("glob", "14.0.6", root)] + [
            (name, versions.get(name, UNCHANGED_VERSIONS.get(name)), root / "node_modules" / name)
            for name in EMBEDDED if name != "glob"]
        for name, version, target in layout:
            for relative, (body, _) in members(official(archives[(name, version)], name, version)).items():
                path = target / relative
                path.parent.mkdir(parents=True, exist_ok=True)
                if not path.resolve().is_relative_to(root):
                    raise ValueError("EXTRACTION_ESCAPE_REFUSED")
                with path.open("xb") as output:
                    output.write(body)
        environment = {key: os.environ[key] for key in ("SYSTEMROOT",) if key in os.environ}
        extra_flags = list(RAW_ALIAS_FLAGS) if raw_aliases else []
        for directory, form in (("commonjs", "cjs"), ("esm", "esm")):
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise ValueError("BUILD_DEADLINE")
            result = subprocess.run(
                [str(compiler), "--minify", "--platform=node", "--sourcemap", "--bundle",
                 *extra_flags,
                 "dist/" + directory + "/index.js", "--outfile=dist/" + directory + "/index.min.js",
                 "--format=" + form],
                cwd=root, env=environment, stdin=subprocess.DEVNULL, capture_output=True, timeout=remaining)
            if result.returncode != 0:
                raise ValueError("ESBUILD_FAILED")
        return {leaf: (root / leaf).read_bytes() for leaf in LEAVES}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--inputs", type=Path, required=True,
                        help="directory holding the official registry archives by registry file name")
    parser.add_argument("--esbuild-package", type=Path, required=True,
                        help="official @esbuild/<host platform> 0.28.2 package archive")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    deadline = time.monotonic() + 120
    host = HOSTS.get((sys.platform, platform.machine()))
    if host is None:
        raise ValueError("SUPPORTED_ESBUILD_HOST_REQUIRED")
    if not args.output.is_absolute() or args.output.parent.resolve() != args.output.parent:
        raise ValueError("NEW_CANONICAL_OUTPUT_REQUIRED")
    archives = {}
    for (name, version), (sha, integrity, size) in OFFICIAL.items():
        leaf = registry_url(name, version).rsplit("/", 1)[-1]
        archives[(name, version)] = read_pinned(args.inputs.resolve() / leaf, sha, size, integrity)
    _, integrity, archive_sha, archive_size, member, binary_sha, _ = ESBUILD[host]
    compiler_bytes = esbuild_binary(read_pinned(args.esbuild_package.resolve(), archive_sha, archive_size,
                                                integrity), host)
    previous_raw = read_pinned(PREVIOUS_PATH, PREVIOUS_SHA256, 1048576)
    previous = members(previous_raw)
    old_versions = {"minimatch": OLD_MINIMATCH, "brace-expansion": OLD_BRACE,
                    "@isaacs/nonrecursive-glob-match": OLD_NONRECURSIVE}
    new_versions = {"minimatch": NEW_MINIMATCH, "brace-expansion": NEW_BRACE,
                    "@isaacs/nonrecursive-glob-match": NEW_NONRECURSIVE}
    with tempfile.TemporaryDirectory(prefix="caseops-esbuild-") as tools:
        compiler = Path(tools).resolve() / posixpath.basename(member)
        with compiler.open("xb") as output:
            output.write(compiler_bytes)
        compiler.chmod(0o755)
        if digest(compiler.read_bytes()) != binary_sha:
            raise ValueError("EXACT_OFFICIAL_ESBUILD_BINARY_REQUIRED")
        control = bundle(archives, old_versions, compiler, deadline, raw_aliases=False)
        if control != {leaf: previous[leaf][0] for leaf in LEAVES}:
            raise ValueError("CONTROL_BUILD_DID_NOT_REPRODUCE_PREVIOUS")
        first = bundle(archives, new_versions, compiler, deadline, raw_aliases=True)
        second = bundle(archives, new_versions, compiler, deadline, raw_aliases=True)
    if first != second:
        raise ValueError("INDEPENDENT_BUILDS_DIFFER")
    # Beyond derive's checks, every bundled source equals its official package.
    bundle_proofs(first, {name: official_sources(archives[(name, new_versions.get(name, UNCHANGED_VERSIONS.get(name)))])
                          for name in EMBEDDED})
    files = derive(previous_raw, archives[("minimatch", OLD_MINIMATCH)], archives[("minimatch", NEW_MINIMATCH)],
                   archives[("brace-expansion", OLD_BRACE)], archives[("brace-expansion", NEW_BRACE)],
                   archives[("@isaacs/nonrecursive-glob-match", OLD_NONRECURSIVE)],
                   archives[("@isaacs/nonrecursive-glob-match", NEW_NONRECURSIVE)], first)
    args.output.mkdir()
    for name, body in sorted(files.items()):
        with (args.output / name).open("xb") as output:
            output.write(body)
    verification = verify_output(args.output, files, time.monotonic() + 5)
    print(json.dumps({"reproduced": True, "controlReproducedPrevious": True, "independentBuilds": 2,
                      "esbuildHost": host, "networkActions": 0, "packageScriptsRun": 0,
                      "outputVerification": verification, "artifactSha256": digest(files[ARCHIVE]),
                      "artifactSizeBytes": len(files[ARCHIVE]), "provenanceSha256": digest(files[PROVENANCE])}))


if __name__ == "__main__":
    main()
