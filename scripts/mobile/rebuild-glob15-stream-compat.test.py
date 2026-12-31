"""Offline derivation, scope and refusal controls for glob 15.0.20-caseops.1."""
from pathlib import Path
import importlib.util
import json
import time
import unittest

ROOT = Path(__file__).resolve().parents[2]
VENDOR = ROOT / "apps/mobile/vendor/glob-15.0.20-caseops.1"
spec = importlib.util.spec_from_file_location(
    "glob15_stream_compat", Path(__file__).with_name("rebuild-glob15-stream-compat.py")
)
builder = importlib.util.module_from_spec(spec)
spec.loader.exec_module(builder)


class Glob15StreamCompatTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.upstream_raw = builder.UPSTREAM_PATH.read_bytes()

    def test_committed_artifact_reproduces_byte_for_byte_twice(self):
        first, second = builder.build(self.upstream_raw), builder.build(self.upstream_raw)
        self.assertEqual(first, second)
        receipt = builder.verify_output(VENDOR, first, time.monotonic() + 5)
        self.assertTrue(receipt["rootPresent"])
        self.assertEqual(receipt["files"], len(first))

    def test_every_upstream_runtime_and_notice_member_is_unmodified(self):
        before = builder.read_members(self.upstream_raw)
        built = builder.build(self.upstream_raw)
        after = builder.read_members(built[builder.ARCHIVE])
        added = {
            "dist/commonjs/caseops-stream-compat.cjs",
            "dist/esm/caseops-stream-compat.mjs",
            "CASEOPS-COMPAT-NOTICE.txt",
        }
        self.assertEqual(set(after) - set(before), added)
        self.assertEqual(set(before) - set(after), set())
        for name, value in before.items():
            if name != "package.json":
                self.assertEqual(after[name], value, name)
        manifest = json.loads(after["package.json"][0])
        self.assertEqual(manifest["version"], builder.VERSION)
        self.assertIs(manifest["private"], True)
        self.assertEqual(manifest["dependencies"], {"minimatch": "^11.0.31", "path-scurry": "^4.1.8"})
        self.assertEqual(manifest["exports"]["."]["require"]["default"], "./dist/commonjs/caseops-stream-compat.cjs")
        self.assertEqual(manifest["exports"]["."]["import"]["default"], "./dist/esm/caseops-stream-compat.mjs")
        self.assertEqual(manifest["exports"]["."]["module-sync"]["default"], "./dist/esm/caseops-stream-compat.mjs")

    def test_corrupted_upstream_tarball_is_refused(self):
        with self.assertRaisesRegex(ValueError, "EXACT_OFFICIAL_GLOB15_REQUIRED"):
            builder.build(self.upstream_raw + b"x")


if __name__ == "__main__":
    unittest.main()
