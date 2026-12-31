"""Offline deterministic wrapper of official glob 15.0.20 adding globStream compat.

glob 15.0.20 fixes GHSA-c2rc-mfgr-7g6v, GHSA-hp5p-9wvv-f553, GHSA-ph72-6qx5-m2gq
and GHSA-w4g8-mp59-hhc3, but upstream glob 15 removed globStream / globStreamSync
which @expo/cli still invokes in anyMatchAsync.

glob 15.0.20-caseops.1 retains every official glob 15.0.20 runtime, source,
sourcemap, type declaration and LICENSE.md file byte-for-byte unchanged, adding
only minimal CJS/ESM wrappers that re-export official glob 15.0.20 and implement
globStream / globStreamSync directly over official globIterate / globIterateSync
using Node's built-in node:events EventEmitter (zero added dependencies).
"""
from pathlib import Path
import argparse
import base64
import gzip
import hashlib
import importlib.util
import io
import json
import sys
import tarfile
import time
import zlib

ROOT = Path(__file__).resolve().parents[2]
_spec = importlib.util.spec_from_file_location(
    "caseops_npm_rebundle", Path(__file__).with_name("rebuild-picomatch-compat.py")
)
_rebundle = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_rebundle)
read_pinned, verify_output = _rebundle.read_pinned, _rebundle.verify_output

UPSTREAM_PATH = ROOT / "apps/mobile/vendor/npm-11.12.1-caseops-security/upstream/glob-15.0.20.tgz"
UPSTREAM_VERSION = "15.0.20"
UPSTREAM_SHA256 = "4442bea420c6d7d3cda0c4e24f3a7654b918291a1addfad1cb52e4d0ffa48876"
UPSTREAM_INTEGRITY = "sha512-zbhDoU5polLwHCs+HMtGxj9JmcOtIu/hZu1nJ2l5HPpG/63m5/RN+hxbbrkQ482YYTgcOLiU0XL8tTuHACVrzQ=="
UPSTREAM_SIZE = 249642
UPSTREAM_URL = "https://registry.npmjs.org/glob/-/glob-15.0.20.tgz"

VERSION = "15.0.20-caseops.1"
ARCHIVE = f"glob-{VERSION}.tgz"
OUTPUT_DIR = ROOT / f"apps/mobile/vendor/glob-{VERSION}"
ADVISORIES = (
    "GHSA-c2rc-mfgr-7g6v",
    "GHSA-hp5p-9wvv-f553",
    "GHSA-ph72-6qx5-m2gq",
    "GHSA-w4g8-mp59-hhc3",
)

CJS_COMPAT = b"""'use strict';
const { EventEmitter } = require('node:events');
const upstream = require('./index.min.js');

function abortError(signal) {
  if (signal && signal.reason !== undefined) return signal.reason;
  const error = new Error('The operation was aborted');
  error.name = 'AbortError';
  return error;
}

function globStream(pattern, options) {
  const emitter = new EventEmitter();
  const signal = options && options.signal;
  let finished = false;
  const done = (error) => {
    if (finished) return;
    finished = true;
    if (error !== undefined) emitter.emit('error', error);
    else emitter.emit('end');
  };
  emitter.destroy = (error) => done(error);
  Promise.resolve().then(async () => {
    if (signal && signal.aborted) {
      done(abortError(signal));
      return;
    }
    try {
      for await (const item of upstream.globIterate(pattern, options)) {
        if (finished || (signal && signal.aborted)) {
          if (signal && signal.aborted) done(abortError(signal));
          return;
        }
        emitter.emit('data', item);
        if (signal && signal.aborted) {
          done(abortError(signal));
          return;
        }
      }
      done();
    } catch (error) {
      done(error);
    }
  });
  return emitter;
}

function globStreamSync(pattern, options) {
  const emitter = new EventEmitter();
  const signal = options && options.signal;
  let finished = false;
  const done = (error) => {
    if (finished) return;
    finished = true;
    if (error !== undefined) emitter.emit('error', error);
    else emitter.emit('end');
  };
  emitter.destroy = (error) => done(error);
  queueMicrotask(() => {
    if (signal && signal.aborted) {
      done(abortError(signal));
      return;
    }
    try {
      for (const item of upstream.globIterateSync(pattern, options)) {
        if (finished || (signal && signal.aborted)) {
          if (signal && signal.aborted) done(abortError(signal));
          return;
        }
        emitter.emit('data', item);
        if (signal && signal.aborted) {
          done(abortError(signal));
          return;
        }
      }
      done();
    } catch (error) {
      done(error);
    }
  });
  return emitter;
}

if (upstream.Glob && upstream.Glob.prototype) {
  if (typeof upstream.Glob.prototype.stream !== 'function') {
    upstream.Glob.prototype.stream = function stream() {
      return globStream(this.pattern, this);
    };
  }
  if (typeof upstream.Glob.prototype.streamSync !== 'function') {
    upstream.Glob.prototype.streamSync = function streamSync() {
      return globStreamSync(this.pattern, this);
    };
  }
}

module.exports = Object.assign({}, upstream, {
  globStream,
  globStreamSync,
  stream: globStream,
  streamSync: globStreamSync,
});
"""

ESM_COMPAT = b"""import { EventEmitter } from 'node:events';
import * as upstream from './index.min.js';
export * from './index.min.js';

function abortError(signal) {
  if (signal && signal.reason !== undefined) return signal.reason;
  const error = new Error('The operation was aborted');
  error.name = 'AbortError';
  return error;
}

export function globStream(pattern, options) {
  const emitter = new EventEmitter();
  const signal = options && options.signal;
  let finished = false;
  const done = (error) => {
    if (finished) return;
    finished = true;
    if (error !== undefined) emitter.emit('error', error);
    else emitter.emit('end');
  };
  emitter.destroy = (error) => done(error);
  Promise.resolve().then(async () => {
    if (signal && signal.aborted) {
      done(abortError(signal));
      return;
    }
    try {
      for await (const item of upstream.globIterate(pattern, options)) {
        if (finished || (signal && signal.aborted)) {
          if (signal && signal.aborted) done(abortError(signal));
          return;
        }
        emitter.emit('data', item);
        if (signal && signal.aborted) {
          done(abortError(signal));
          return;
        }
      }
      done();
    } catch (error) {
      done(error);
    }
  });
  return emitter;
}

export function globStreamSync(pattern, options) {
  const emitter = new EventEmitter();
  const signal = options && options.signal;
  let finished = false;
  const done = (error) => {
    if (finished) return;
    finished = true;
    if (error !== undefined) emitter.emit('error', error);
    else emitter.emit('end');
  };
  emitter.destroy = (error) => done(error);
  queueMicrotask(() => {
    if (signal && signal.aborted) {
      done(abortError(signal));
      return;
    }
    try {
      for (const item of upstream.globIterateSync(pattern, options)) {
        if (finished || (signal && signal.aborted)) {
          if (signal && signal.aborted) done(abortError(signal));
          return;
        }
        emitter.emit('data', item);
        if (signal && signal.aborted) {
          done(abortError(signal));
          return;
        }
      }
      done();
    } catch (error) {
      done(error);
    }
  });
  return emitter;
}

if (upstream.Glob && upstream.Glob.prototype) {
  if (typeof upstream.Glob.prototype.stream !== 'function') {
    upstream.Glob.prototype.stream = function stream() {
      return globStream(this.pattern, this);
    };
  }
  if (typeof upstream.Glob.prototype.streamSync !== 'function') {
    upstream.Glob.prototype.streamSync = function streamSync() {
      return globStreamSync(this.pattern, this);
    };
  }
}

export const stream = globStream;
export const streamSync = globStreamSync;
export default upstream.glob;
"""

MODIFICATIONS = """CaseOps dependency compatibility wrapper

glob 15.0.20-caseops.1 retains every official glob 15.0.20 runtime, source,
sourcemap, type declaration and LICENSE.md file byte-for-byte unchanged.
It resolves GHSA-c2rc-mfgr-7g6v, GHSA-hp5p-9wvv-f553, GHSA-ph72-6qx5-m2gq and
GHSA-w4g8-mp59-hhc3 by building directly on official glob 15.0.20.
Only two thin wrappers (dist/commonjs/caseops-stream-compat.cjs and
dist/esm/caseops-stream-compat.mjs) are added to expose globStream and
globStreamSync over official globIterate / globIterateSync for @expo/cli
compatibility, with zero added runtime dependencies.
"""


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def sri(raw):
    return "sha512-" + base64.b64encode(hashlib.sha512(raw).digest()).decode()


def read_members(raw, limit=4096, byte_limit=33554432):
    files, total = {}, 0
    with tarfile.open(fileobj=io.BytesIO(raw), mode="r:gz") as archive:
        for item in archive:
            parts = item.name.split("/")
            if (
                not item.isfile()
                or parts[0] != "package"
                or len(parts) < 2
                or any(part in ("", ".", "..") for part in parts)
                or item.name in files
                or len(files) >= limit
                or item.mode not in (0o644, 0o755)
                or item.size > byte_limit
            ):
                raise ValueError("BOUNDED_REGULAR_PACKAGE_MEMBERS_REQUIRED")
            body = archive.extractfile(item).read(item.size + 1)
            total += len(body)
            if len(body) != item.size or total > byte_limit:
                raise ValueError("PACKAGE_BYTES_BOUND")
            files[item.name[8:]] = (body, item.mode)
    return files


def pack(files):
    if "ng" in zlib.ZLIB_RUNTIME_VERSION.lower():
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


def build(upstream_raw):
    if (
        len(upstream_raw) != UPSTREAM_SIZE
        or digest(upstream_raw) != UPSTREAM_SHA256
        or sri(upstream_raw) != UPSTREAM_INTEGRITY
    ):
        raise ValueError("EXACT_OFFICIAL_GLOB15_REQUIRED")
    files = read_members(upstream_raw)
    manifest = json.loads(files["package.json"][0])
    if (
        manifest.get("name") != "glob"
        or manifest.get("version") != UPSTREAM_VERSION
        or manifest.get("dependencies") != {"minimatch": "^11.0.31", "path-scurry": "^4.1.8"}
    ):
        raise ValueError("EXACT_OFFICIAL_GLOB15_MANIFEST_REQUIRED")

    manifest["version"] = VERSION
    manifest["private"] = True
    manifest["main"] = "./dist/commonjs/caseops-stream-compat.cjs"
    manifest["module"] = "./dist/esm/caseops-stream-compat.mjs"
    manifest["exports"]["."] = {
        "module-sync": {
            "types": "./dist/esm/index.d.ts",
            "default": "./dist/esm/caseops-stream-compat.mjs",
        },
        "import": {
            "types": "./dist/esm/index.d.ts",
            "default": "./dist/esm/caseops-stream-compat.mjs",
        },
        "require": {
            "types": "./dist/commonjs/index.d.ts",
            "default": "./dist/commonjs/caseops-stream-compat.cjs",
        },
    }
    manifest["caseopsCompat"] = {
        "notUpstreamRelease": True,
        "upstream": {
            "name": "glob",
            "version": UPSTREAM_VERSION,
            "sha256": UPSTREAM_SHA256,
            "integrity": UPSTREAM_INTEGRITY,
            "sizeBytes": UPSTREAM_SIZE,
            "url": UPSTREAM_URL,
        },
        "advisoriesResolved": list(ADVISORIES),
        "addedFiles": [
            "dist/commonjs/caseops-stream-compat.cjs",
            "dist/esm/caseops-stream-compat.mjs",
            "CASEOPS-COMPAT-NOTICE.txt",
        ],
    }

    files["package.json"] = ((json.dumps(manifest, indent=2) + "\n").encode(), 0o644)
    files["dist/commonjs/caseops-stream-compat.cjs"] = (CJS_COMPAT, 0o644)
    files["dist/esm/caseops-stream-compat.mjs"] = (ESM_COMPAT, 0o644)
    files["CASEOPS-COMPAT-NOTICE.txt"] = (MODIFICATIONS.encode(), 0o644)

    packed = pack(files)
    provenance = {
        "schemaVersion": 1,
        "package": "glob",
        "version": VERSION,
        "privateCompatibilityWrapper": True,
        "officialUpstreamBase": {
            "name": "glob",
            "version": UPSTREAM_VERSION,
            "sha256": UPSTREAM_SHA256,
            "integrity": UPSTREAM_INTEGRITY,
            "sizeBytes": UPSTREAM_SIZE,
            "url": UPSTREAM_URL,
        },
        "advisoriesResolved": list(ADVISORIES),
        "upstreamFilesModified": ["package.json"],
        "addedFiles": {
            "dist/commonjs/caseops-stream-compat.cjs": digest(CJS_COMPAT),
            "dist/esm/caseops-stream-compat.mjs": digest(ESM_COMPAT),
            "CASEOPS-COMPAT-NOTICE.txt": digest(MODIFICATIONS.encode()),
        },
        "artifact": {
            "filename": ARCHIVE,
            "sha256": digest(packed),
            "integrity": sri(packed),
            "sizeBytes": len(packed),
        },
        "reproducer": "scripts/mobile/rebuild-glob15-stream-compat.py",
    }
    return {
        ARCHIVE: packed,
        "LICENSE.md": files["LICENSE.md"][0],
        "MODIFICATIONS.txt": MODIFICATIONS.encode(),
        "provenance.json": (json.dumps(provenance, indent=2) + "\n").encode(),
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--upstream", type=Path, default=UPSTREAM_PATH)
    parser.add_argument("--out", type=Path, default=OUTPUT_DIR)
    parser.add_argument("--verify", action="store_true")
    args = parser.parse_args(argv)
    upstream_raw = read_pinned(args.upstream.resolve(), UPSTREAM_SHA256, UPSTREAM_SIZE, UPSTREAM_INTEGRITY)
    first, second = build(upstream_raw), build(upstream_raw)
    if first != second:
        raise ValueError("NON_DETERMINISTIC_BUILD")
    if args.verify:
        receipt = verify_output(args.out, first, time.monotonic() + 5)
        print(json.dumps({"verified": True, "receipt": receipt, "artifact": json.loads(first["provenance.json"])["artifact"]}))
        return 0
    args.out.mkdir(parents=True, exist_ok=True)
    for name, body in sorted(first.items()):
        (args.out / name).write_bytes(body)
    verify_output(args.out, first, time.monotonic() + 5)
    print(json.dumps({"written": str(args.out), "artifact": json.loads(first["provenance.json"])["artifact"]}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
