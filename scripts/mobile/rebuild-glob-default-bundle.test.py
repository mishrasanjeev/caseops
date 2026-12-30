"""Offline derivation, scope and refusal controls for private glob 14.0.6-caseops.4."""
from pathlib import Path
import importlib.util
import json
import unittest
import unittest.mock

ROOT = Path(__file__).resolve().parents[2]
NPM = ROOT / "apps/mobile/vendor/npm-11.12.1-caseops-security"
PREVIOUS = ROOT / "apps/mobile/vendor/glob-14.0.6-caseops.3/glob-14.0.6-caseops.3.tgz"
spec = importlib.util.spec_from_file_location("glob_default_bundle", Path(__file__).with_name("rebuild-glob-default-bundle.py"))
factory = importlib.util.module_from_spec(spec)
spec.loader.exec_module(factory)


class GlobDefaultBundle(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.previous = PREVIOUS.read_bytes()
        cls.old = (NPM / "upstream/minimatch-11.0.10.tgz").read_bytes()
        cls.new = (NPM / "upstream/minimatch-11.0.31.tgz").read_bytes()
        cls.old_brace = (NPM / "upstream/brace-expansion-5.0.13.tgz").read_bytes()
        cls.new_brace = (NPM / "upstream/brace-expansion-5.1.6.tgz").read_bytes()
        cls.old_nonrecursive = (NPM / "upstream/nonrecursive-glob-match-1.1.0.tgz").read_bytes()
        cls.new_nonrecursive = (NPM / "upstream/nonrecursive-glob-match-1.1.14.tgz").read_bytes()
        cls.committed = (NPM / ("upstream/" + factory.ARCHIVE)).read_bytes()
        cls.provenance = (NPM / ("upstream/" + factory.PROVENANCE)).read_bytes()
        members = factory.members(cls.committed)
        cls.leaves = {leaf: members[leaf][0] for leaf in factory.LEAVES}

    def derive(self, **changes):
        inputs = {"previous_raw": self.previous, "old_minimatch_raw": self.old, "new_minimatch_raw": self.new,
                  "old_brace_raw": self.old_brace, "new_brace_raw": self.new_brace,
                  "old_nonrecursive_raw": self.old_nonrecursive, "new_nonrecursive_raw": self.new_nonrecursive,
                  "leaves": self.leaves}
        inputs.update(changes)
        return factory.derive(**inputs)

    def test_committed_archive_and_provenance_are_derived_exactly_twice(self):
        first, second = self.derive(), self.derive()
        self.assertEqual(first, second)
        self.assertEqual(first, {factory.ARCHIVE: self.committed, factory.PROVENANCE: self.provenance})

    def test_packer_reproduces_the_reviewed_caseops3_archive(self):
        self.assertEqual(factory.pack(factory.members(self.previous)), self.previous)

    def test_only_the_four_leaves_and_caseops_records_change(self):
        before, after = factory.members(self.previous), factory.members(self.committed)
        self.assertEqual(set(before), set(after))
        changed = {name for name in after if after[name] != before[name]}
        self.assertEqual(changed, set(factory.LEAVES) | set(factory.RECORDS))
        self.assertEqual(sorted(changed), json.loads(self.provenance)["changedMembers"])
        old_manifest, new_manifest = json.loads(before["package.json"][0]), json.loads(after["package.json"][0])
        self.assertEqual(new_manifest.pop("version"), "14.0.6-caseops.4")
        old_manifest.pop("version")
        self.assertEqual(new_manifest, old_manifest)
        # Only the three replaced supplier attribution blocks change; their licence texts are unchanged.
        old_blocks = factory.split_licences(before["CASEOPS-BUNDLE-LICENSES.txt"][0].decode())
        new_blocks = factory.split_licences(after["CASEOPS-BUNDLE-LICENSES.txt"][0].decode())
        replaced = {
            factory.EMBEDDED.index("minimatch"): ("minimatch", "11.0.31", self.new),
            factory.EMBEDDED.index("@isaacs/nonrecursive-glob-match"): ("@isaacs/nonrecursive-glob-match", "1.1.14", self.new_nonrecursive),
            factory.EMBEDDED.index("brace-expansion"): ("brace-expansion", "5.1.6", self.new_brace),
        }
        for index, (old, new) in enumerate(zip(old_blocks, new_blocks)):
            if index not in replaced:
                self.assertEqual(new, old)
            else:
                name, ver, raw = replaced[index]
                self.assertEqual(new, factory.licence_block(raw, name, ver))
                self.assertEqual(old.split("\n", 4)[4], new.split("\n", 4)[4])

    def test_bundled_minimatch_is_the_official_fixed_release(self):
        sources = json.loads(factory.members(self.committed)["CASEOPS-BUNDLE-SOURCES.json"][0])
        rows = {row["name"]: row for row in sources["sourceArchives"]}
        self.assertEqual(rows["minimatch"]["version"], "11.0.31")
        self.assertEqual(rows["minimatch"]["reference"]["sha256"], factory.digest(self.new))
        self.assertEqual(rows["brace-expansion"]["version"], "5.1.6")
        self.assertEqual(rows["brace-expansion"]["reference"]["sha256"], factory.digest(self.new_brace))
        self.assertEqual(rows["@isaacs/nonrecursive-glob-match"]["version"], "1.1.14")
        self.assertEqual(rows["@isaacs/nonrecursive-glob-match"]["reference"]["sha256"], factory.digest(self.new_nonrecursive))
        self.assertEqual(sources["localVersion"], "14.0.6-caseops.4")
        official = factory.official_sources(self.new)
        for leaf in ("dist/commonjs/index.min.js.map", "dist/esm/index.min.js.map"):
            value = json.loads(self.leaves[leaf])
            bundled = {source: content for source, content in zip(value["sources"], value["sourcesContent"])
                       if source.startswith("../../node_modules/minimatch/")}
            self.assertEqual(set(bundled), {"../../node_modules/minimatch/src/" + name for name in
                                            ("assert-valid-pattern.ts", "escape.ts", "unescape.ts", "index.ts")})
            for source, content in bundled.items():
                self.assertEqual(content, official[source[len("../../node_modules/minimatch/"):]])
        self.assertNotEqual(official["src/index.ts"], factory.official_sources(self.old)["src/index.ts"])

    def test_leaves_still_embedding_minimatch_11_0_10_are_refused(self):
        previous = factory.members(self.previous)
        with self.assertRaisesRegex(ValueError, "BUNDLED_SOURCE_NOT_REFERENCE"):
            self.derive(leaves={leaf: previous[leaf][0] for leaf in factory.LEAVES})

    def test_foreign_or_altered_bundled_sources_are_refused(self):
        leaf = "dist/commonjs/index.min.js.map"
        value = json.loads(self.leaves[leaf])
        altered = dict(value, sourcesContent=list(value["sourcesContent"]))
        index = next(i for i, s in enumerate(value["sources"]) if "/lru-cache/" in s)
        altered["sourcesContent"][index] += "\n"
        with self.assertRaisesRegex(ValueError, "BUNDLED_SOURCE_NOT_REFERENCE"):
            self.derive(leaves=dict(self.leaves, **{leaf: json.dumps(altered).encode()}))
        foreign = dict(value, sources=list(value["sources"]))
        foreign["sources"][index] = "../../../outside/src/index.ts"
        with self.assertRaisesRegex(ValueError, "UNEXPECTED_BUNDLED_SOURCE"):
            self.derive(leaves=dict(self.leaves, **{leaf: json.dumps(foreign).encode()}))
        with self.assertRaisesRegex(ValueError, "EXACT_REBUILT_LEAVES_REQUIRED"):
            self.derive(leaves={name: body for name, body in self.leaves.items() if name != leaf})

    def test_every_input_is_pinned(self):
        with self.assertRaisesRegex(ValueError, "EXACT_PREVIOUS_GLOB_REQUIRED"):
            self.derive(previous_raw=self.previous + b"x")
        with self.assertRaisesRegex(ValueError, "EXACT_OFFICIAL_INPUT_REQUIRED"):
            self.derive(new_minimatch_raw=self.old)
        with self.assertRaisesRegex(ValueError, "EXACT_OFFICIAL_INPUT_REQUIRED"):
            self.derive(old_minimatch_raw=self.new)
        with self.assertRaisesRegex(ValueError, "EXACT_OFFICIAL_INPUT_REQUIRED"):
            self.derive(new_brace_raw=self.old_brace)
        with self.assertRaisesRegex(ValueError, "EXACT_OFFICIAL_INPUT_REQUIRED"):
            self.derive(new_nonrecursive_raw=self.old_nonrecursive)

    def test_compiler_identity_matches_the_reviewed_caseops3_record(self):
        recorded = json.loads(factory.members(self.previous)["CASEOPS-BUNDLE-SOURCES.json"][0])["compiler"]
        self.assertEqual(recorded["version"], factory.ESBUILD_VERSION)
        self.assertEqual(recorded["officialPlatformBinaries"], factory.COMPILER["officialPlatformBinaries"])
        self.assertEqual(recorded["flags"], factory.CONTROL_FLAGS)
        with self.assertRaisesRegex(ValueError, "EXACT_OFFICIAL_ESBUILD_PACKAGE_REQUIRED"):
            factory.esbuild_binary(b"not the official package", "linux-x64")

    def test_zlib_ng_output_is_refused(self):
        with unittest.mock.patch.object(factory.zlib, "ZLIB_RUNTIME_VERSION", "1.3.1.zlib-ng"):
            with self.assertRaisesRegex(ValueError, "STANDARD_ZLIB_REQUIRED"):
                factory.pack({"package.json": (b"{}\n", 0o644)})


if __name__ == "__main__":
    unittest.main()
