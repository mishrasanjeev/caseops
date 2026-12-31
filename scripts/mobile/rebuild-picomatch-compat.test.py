"""Offline origin, reproducibility, exact scope and publication controls."""
from pathlib import Path
import importlib.util
import io
import json
import tempfile
import time
import types
import unittest
import unittest.mock
import tarfile

ROOT = Path(__file__).resolve().parents[2]
VENDOR = ROOT / "apps/mobile/vendor/picomatch-4.0.7-caseops.1"
NPM = ROOT / "apps/mobile/vendor/npm-11.12.1-caseops-security"
spec = importlib.util.spec_from_file_location("picomatch_backport", Path(__file__).with_name("rebuild-picomatch-compat.py"))
builder = importlib.util.module_from_spec(spec)
spec.loader.exec_module(builder)


class Backport(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.raw = (VENDOR / "upstream/picomatch-4.0.7.tgz").read_bytes()
        cls.npm_raw = (NPM / "upstream/npm-11.12.1-caseops-security-20261028.tgz").read_bytes()
        cls.npm_provenance = (NPM / "upstream/PROVENANCE-20261028.json").read_bytes()
        cls.arborist_raw = (NPM / "upstream/arborist-9.9.3.tgz").read_bytes()

    def test_source_pin_is_read_through_a_real_descriptor(self):
        captured = builder.read_input(VENDOR / "upstream/picomatch-4.0.7.tgz")
        self.assertEqual(captured, self.raw)

    def test_every_committed_backport_byte_reproduces_twice(self):
        first, second = builder.build(self.raw), builder.build(self.raw)
        self.assertEqual(first, second)
        actual = {p.relative_to(VENDOR).as_posix(): p.read_bytes() for p in VENDOR.rglob("*") if p.is_file()}
        self.assertEqual(actual, first)

    def test_runtime_scope_and_original_mit_notice_are_exact(self):
        built = builder.build(self.raw)
        with tarfile.open(fileobj=io.BytesIO(self.raw), mode="r:gz") as archive:
            original = {member.name: archive.extractfile(member).read() for member in archive}
        for name, body in original.items():
            if name not in ("package/lib/parse.js", "package/lib/utils.js", "package/package.json"):
                self.assertEqual(built[name], body, name)
        metadata = json.loads(built["package/package.json"])
        self.assertEqual(metadata["name"], "picomatch")
        self.assertEqual(metadata["version"], "4.0.7-caseops.1")
        self.assertIs(metadata["private"], True)
        self.assertIs(metadata["caseopsBackport"]["notUpstreamRelease"], True)
        self.assertEqual(built["LICENSE"], original["package/LICENSE"])

    def test_corrupted_source_is_refused_before_build(self):
        corrupted = bytearray(self.raw)
        corrupted[-1] ^= 1
        with self.assertRaisesRegex(ValueError, "UPSTREAM_HASH_REQUIRED"):
            builder.build(bytes(corrupted))

    def nov22_npm(self, **changes):
        inputs = {
            "raw": self.npm_raw, "baseline_provenance": self.npm_provenance,
            "backport": builder.build(self.raw), "arborist_raw": self.arborist_raw,
            "glob_raw": (NPM / "upstream/glob-14.0.6-caseops.2.tgz").read_bytes(),
            "minimatch_raw": (NPM / "upstream/minimatch-11.0.8.tgz").read_bytes(),
            "nonrecursive_raw": (NPM / "upstream/nonrecursive-glob-match-1.1.0.tgz").read_bytes(),
            "brace_raw": (NPM / "upstream/brace-expansion-5.0.13.tgz").read_bytes(),
        }
        inputs.update(changes)
        return builder.build_npm(**inputs)

    def dec02_npm(self, **changes):
        tar_raw = changes.pop("tar_raw", (NPM / "upstream/tar-8.0.5.tgz").read_bytes())
        compat_raw = changes.pop("compat_raw", (NPM / "tar-compat/caseops-v7-compat.cjs").read_bytes())
        return builder.build_npm_tar8(self.nov22_npm(**changes), tar_raw, compat_raw)

    def dec06_npm(self, **changes):
        minimatch_raw = changes.pop("minimatch_fixed_raw", (NPM / "upstream/minimatch-11.0.10.tgz").read_bytes())
        glob_raw = changes.pop("glob_fixed_raw", (NPM / "upstream/glob-14.0.6-caseops.3.tgz").read_bytes())
        glob_provenance_raw = changes.pop(
            "glob_fixed_provenance_raw", (NPM / "upstream/glob-14.0.6-caseops.3.provenance.json").read_bytes())
        return builder.build_npm_minimatch(self.dec02_npm(**changes), minimatch_raw, glob_raw, glob_provenance_raw)

    def dec17_npm(self, **changes):
        semver_raw = changes.pop("semver_fixed_raw", (NPM / "upstream/semver-7.8.6.tgz").read_bytes())
        return builder.build_npm_semver(self.dec06_npm(**changes), semver_raw)

    def dec21_npm(self, **changes):
        hcs_raw = changes.pop(
            "http_cache_semantics_fixed_raw", (NPM / "upstream/http-cache-semantics-4.3.0.tgz").read_bytes())
        return builder.build_npm_http_cache_semantics(self.dec17_npm(**changes), hcs_raw)

    def dec22_promzard_npm(self, **changes):
        return builder.build_npm_promzard(self.dec21_npm(**changes))

    def dec22b_npm(self, **changes):
        psp_raw = changes.pop(
            "postcss_selector_parser_fixed_raw",
            (NPM / "upstream/postcss-selector-parser-7.1.8.tgz").read_bytes())
        return builder.build_npm_postcss_selector_parser(self.dec22_promzard_npm(**changes), psp_raw)

    def dec30_npm(self, **changes):
        tar_823_raw = changes.pop("tar_823_raw", (NPM / "upstream/tar-8.2.3.tgz").read_bytes())
        compat_823_raw = changes.pop("compat_823_raw", (NPM / "tar-compat/caseops-v7-compat-8.2.3.cjs").read_bytes())
        minimatch_11031_raw = changes.pop("minimatch_11031_raw", (NPM / "upstream/minimatch-11.0.31.tgz").read_bytes())
        brace_516_raw = changes.pop("brace_516_raw", (NPM / "upstream/brace-expansion-5.1.6.tgz").read_bytes())
        nonrecursive_1114_raw = changes.pop(
            "nonrecursive_1114_raw", (NPM / "upstream/nonrecursive-glob-match-1.1.14.tgz").read_bytes())
        glob4_raw = changes.pop("glob4_raw", (NPM / "upstream/glob-14.0.6-caseops.4.tgz").read_bytes())
        glob4_prov_raw = changes.pop(
            "glob4_prov_raw", (NPM / "upstream/glob-14.0.6-caseops.4.provenance.json").read_bytes())
        return builder.build_npm_tar823_minimatch11031(
            self.dec22b_npm(**changes), tar_823_raw, compat_823_raw,
            minimatch_11031_raw, brace_516_raw, nonrecursive_1114_raw, glob4_raw, glob4_prov_raw)

    def current_npm(self, **changes):
        glob_15_raw = changes.pop("glob_15_raw", (NPM / "upstream/glob-15.0.20.tgz").read_bytes())
        path_scurry_4_raw = changes.pop("path_scurry_4_raw", (NPM / "upstream/path-scurry-4.1.8.tgz").read_bytes())
        return builder.build_npm_glob15(self.dec30_npm(**changes), glob_15_raw, path_scurry_4_raw)

    def test_every_committed_npm_byte_reproduces_twice(self):
        first, second = self.current_npm(), self.current_npm()
        self.assertEqual(first, second)
        receipt = builder.verify_output(NPM, first, time.monotonic() + 5)
        self.assertTrue(receipt["rootPresent"])
        self.assertEqual(receipt["files"], len(first))

    def test_current_npm_keeps_every_unaffected_historical_payload_and_all_parent_edges(self):
        previous = builder.build_npm_historical_picopatch(
            self.npm_raw, self.npm_provenance, builder.build(self.raw), self.arborist_raw)
        current = self.nov22_npm()
        artifact = "npm-11.12.1-caseops-security.tgz"
        def members(raw):
            with tarfile.open(fileobj=io.BytesIO(raw), mode="r:gz") as archive:
                return {item.name: (archive.extractfile(item).read(), item.mode) for item in archive}
        before, after = members(previous[artifact]), members(current[artifact])
        proof = json.loads(current["PROVENANCE.json"])
        layer = proof["dependencySecurityLayer20261122"]
        self.assertFalse(layer["npmOwnCodeChanged"])
        self.assertEqual(layer["previousArtifact"], json.loads(previous["PROVENANCE.json"])["artifact"])
        changed = set(layer["changedMembers"])
        removed = set(layer["removedMembers"])
        prefixes = ("package/node_modules/glob/", "package/node_modules/minimatch/",
                    "package/node_modules/@isaacs/nonrecursive-glob-match/",
                    "package/node_modules/brace-expansion/")
        parents = {"package/node_modules/@npmcli/arborist/package.json",
                   "package/node_modules/@npmcli/map-workspaces/package.json",
                   "package/node_modules/@npmcli/package-json/package.json",
                   "package/node_modules/@tufjs/models/package.json",
                   "package/node_modules/cacache/package.json",
                   "package/node_modules/ignore-walk/package.json",
                   "package/node_modules/libnpmdiff/package.json", "package/package.json"}
        self.assertEqual(changed, {name for name in after if after[name] != before.get(name)})
        self.assertEqual(removed, set(before) - set(after))
        self.assertTrue(all(name.startswith(prefixes) or name in parents for name in changed))
        self.assertTrue(all(name.startswith(prefixes) for name in removed))
        for name, value in before.items():
            if not name.startswith(prefixes) and name not in parents:
                self.assertEqual(after[name], value, name)
        for name in removed:
            self.assertNotIn(name, after)
        edits = proof["manifestEdits"][-10:]
        self.assertEqual({row["path"] for row in edits}, parents)
        for row in edits:
            # The explicit successor records ten runtime edges, independent of
            # the earlier backport's historical manifest edits.
            self.assertEqual(json.loads(after[row["path"]][0])["dependencies"][row["field"].split(".", 1)[1]], row["to"])
        for member in parents:
            expected = json.loads(before[member][0])
            for row in edits:
                if row["path"] == member:
                    key = row["field"].split(".", 1)[1]
                    self.assertEqual(expected["dependencies"][key], row["from"])
                    expected["dependencies"][key] = row["to"]
            self.assertEqual(json.loads(after[member][0]), expected)
        current_inputs = {row["name"]: row for row in proof["upstreamInputs"]}
        archives = {"glob": "glob-14.0.6-caseops.2.tgz", "minimatch": "minimatch-11.0.8.tgz",
                    "@isaacs/nonrecursive-glob-match": "nonrecursive-glob-match-1.1.0.tgz",
                    "brace-expansion": "brace-expansion-5.0.13.tgz"}
        for name, version in [("glob", "14.0.6-caseops.2"), ("minimatch", "11.0.8"),
                              ("@isaacs/nonrecursive-glob-match", "1.1.0"),
                              ("brace-expansion", "5.0.13")]:
            prefix = "package/node_modules/" + name + "/"
            self.assertEqual(json.loads(after[prefix + "package.json"][0])["version"], version)
            self.assertEqual(current_inputs[name]["version"], version)
            self.assertTrue(any(member.startswith(prefix) and "LICENSE" in member for member in after))
            # Independently compare complete payload bytes AND modes, not just
            # the patched version or a matching package.json.
            source_members = members((NPM / "upstream" / archives[name]).read_bytes())
            wanted = {prefix + member[8:]: value for member, value in source_members.items()}
            actual = {member: value for member, value in after.items() if member.startswith(prefix)}
            self.assertEqual(actual, wanted)
        self.assertEqual(layer["supersededCandidate"]["sha256"],
                         "e11da6ed76a0f7d7b56e9c7c9df991f4949319ff3364fd997eb4532cfe0da62c")
        self.assertIs(layer["supersededCandidate"]["currentAcceptance"], False)
        self.assertEqual(before["package/bin/npm-cli.js"], after["package/bin/npm-cli.js"])
        self.assertEqual(before["package/LICENSE"], after["package/LICENSE"])

    def test_current_npm_requires_all_four_exact_successor_inputs(self):
        for field in ["glob_raw", "minimatch_raw", "nonrecursive_raw", "brace_raw"]:
            with self.subTest(field=field):
                with self.assertRaisesRegex(ValueError, "EXACT_CURRENT_NPM_DEPENDENCY_INPUT_REQUIRED"):
                    self.nov22_npm(**{field: b"not the approved package"})

    def test_npm_own_code_and_every_unaffected_member_are_unchanged(self):
        built = builder.build_npm_historical_picopatch(self.npm_raw, self.npm_provenance, builder.build(self.raw), self.arborist_raw)
        with tarfile.open(fileobj=io.BytesIO(self.npm_raw), mode="r:gz") as archive:
            original = {m.name: (archive.extractfile(m).read(), m.mode) for m in archive}
        with tarfile.open(fileobj=io.BytesIO(built["npm-11.12.1-caseops-security.tgz"]), mode="r:gz") as archive:
            actual = {m.name: (archive.extractfile(m).read(), m.mode) for m in archive}
        prefix = "package/node_modules/tinyglobby/node_modules/picomatch/"
        arborist_prefix = "package/node_modules/@npmcli/arborist/"
        for name, value in original.items():
            if not name.startswith((prefix, arborist_prefix)) and name not in (
                    "package/node_modules/tinyglobby/package.json", "package/package.json",
                    "package/node_modules/tinyglobby/node_modules/fdir/package.json"):
                self.assertEqual(actual[name], value, name)
        self.assertEqual(len(original), 2149)
        self.assertEqual(len(actual), 2154)
        before = json.loads(original["package/node_modules/tinyglobby/package.json"][0])
        after = json.loads(actual["package/node_modules/tinyglobby/package.json"][0])
        self.assertEqual(after["dependencies"]["picomatch"], "4.0.7-caseops.1")
        after["dependencies"]["picomatch"] = before["dependencies"]["picomatch"]
        self.assertEqual(before, after)
        peer_path = "package/node_modules/tinyglobby/node_modules/fdir/package.json"
        before_peer = json.loads(original[peer_path][0])
        after_peer = json.loads(actual[peer_path][0])
        self.assertEqual(after_peer["peerDependencies"]["picomatch"], "^3 || ^4 || 4.0.7-caseops.1")
        after_peer["peerDependencies"]["picomatch"] = before_peer["peerDependencies"]["picomatch"]
        self.assertEqual(before_peer, after_peer)
        before_root = json.loads(original["package/package.json"][0])
        after_root = json.loads(actual["package/package.json"][0])
        self.assertEqual(after_root["dependencies"]["@npmcli/arborist"], "9.9.3")
        after_root["dependencies"]["@npmcli/arborist"] = before_root["dependencies"]["@npmcli/arborist"]
        self.assertEqual(before_root, after_root)

    @staticmethod
    def members(raw):
        with tarfile.open(fileobj=io.BytesIO(raw), mode="r:gz") as archive:
            return {item.name: (archive.extractfile(item).read(), item.mode) for item in archive}

    def test_tar8_layer_changes_only_tar_its_orphans_and_four_parent_ranges(self):
        artifact = "npm-11.12.1-caseops-security.tgz"
        previous, current = self.nov22_npm(), self.dec02_npm()
        self.assertEqual(builder.digest(previous[artifact]), builder.NPM_NOV22_SHA256)
        self.assertEqual(builder.digest(current[artifact]), builder.NPM_DEC02_SHA256)
        before, after = self.members(previous[artifact]), self.members(current[artifact])
        prefix = "package/node_modules/tar/"
        orphans = builder.TAR_ORPHAN_PREFIXES
        parents = set(builder.TAR_PARENT_RANGES)
        for name, value in before.items():
            if not name.startswith((prefix,) + orphans) and name not in parents:
                self.assertEqual(after[name], value, name)
        self.assertFalse(any(name.startswith(orphans) for name in after))
        changed = {name for name in after if after[name] != before.get(name)}
        self.assertTrue(all(name.startswith(prefix) or name in parents for name in changed))
        # npm's own code and every tar caller's JavaScript are byte-identical.
        for name in before:
            if name.startswith(("package/lib/", "package/bin/", "package/node_modules/pacote/lib/",
                                "package/node_modules/node-gyp/lib/", "package/node_modules/libnpmdiff/lib/")):
                self.assertEqual(after[name], before[name], name)
        for member, range_before in builder.TAR_PARENT_RANGES.items():
            old, new = json.loads(before[member][0]), json.loads(after[member][0])
            self.assertEqual(old["dependencies"]["tar"], range_before)
            self.assertEqual(new["dependencies"]["tar"], "8.0.5-caseops.1")
            new["dependencies"]["tar"] = range_before
            self.assertEqual(new, old)
        official = self.members((NPM / "upstream/tar-8.0.5.tgz").read_bytes())
        packaged = {name: value for name, value in after.items() if name.startswith(prefix)}
        for name, value in official.items():
            if name != "package/package.json":
                self.assertEqual(packaged[prefix + name[8:]], value, name)
        extra = set(packaged) - {prefix + name[8:] for name in official}
        self.assertEqual(extra, {prefix + "caseops-v7-compat.cjs", prefix + "CASEOPS-MODIFICATIONS.txt"})
        self.assertEqual(packaged[prefix + "caseops-v7-compat.cjs"],
                         ((NPM / "tar-compat/caseops-v7-compat.cjs").read_bytes(), 0o644))
        upstream_manifest = json.loads(official["package/package.json"][0])
        manifest = json.loads(packaged[prefix + "package.json"][0])
        self.assertEqual(manifest["version"], "8.0.5-caseops.1")
        self.assertEqual(manifest["main"], "./caseops-v7-compat.cjs")
        self.assertEqual(manifest["exports"]["."]["default"], "./caseops-v7-compat.cjs")
        self.assertEqual(manifest["caseops"]["upstream"],
                         {"name": "tar", "version": "8.0.5", "sha256": builder.TAR_UPSTREAM_SHA256})
        for key in ("version", "main", "caseops"):
            manifest.pop(key, None)
            upstream_manifest.pop(key, None)
        manifest["exports"].pop(".")
        upstream_manifest["exports"].pop(".")
        self.assertEqual(manifest, upstream_manifest)
        layer = json.loads(current["PROVENANCE.json"])["dependencySecurityLayer20261202"]
        self.assertFalse(layer["npmOwnCodeChanged"])
        self.assertFalse(layer["dependentCodeChanged"])
        self.assertEqual(layer["previousArtifact"]["sha256"], builder.NPM_NOV22_SHA256)
        self.assertEqual(len(layer["advisoriesResolved"]), 18)
        self.assertEqual(set(layer["removedMembers"]), {name for name in before if name not in after})

    def test_tar8_layer_requires_the_exact_tar_and_compat_inputs(self):
        tar_raw = (NPM / "upstream/tar-8.0.5.tgz").read_bytes()
        compat_raw = (NPM / "tar-compat/caseops-v7-compat.cjs").read_bytes()
        with self.assertRaisesRegex(ValueError, "EXACT_CURRENT_NPM_DEPENDENCY_INPUT_REQUIRED"):
            self.dec02_npm(tar_raw=tar_raw + b"x")
        with self.assertRaisesRegex(ValueError, "EXACT_TAR_COMPAT_INPUT_REQUIRED"):
            self.dec02_npm(compat_raw=compat_raw + b"x")
        with self.assertRaisesRegex(ValueError, "EXACT_CURRENT_NPM_DEPENDENCY_INPUT_REQUIRED"):
            builder.build_npm_tar8({"npm-11.12.1-caseops-security.tgz": b"not the November 22 artifact"},
                                   tar_raw, compat_raw)

    @staticmethod
    def minimatch_versions(raw):
        """Every minimatch the installer carries: installed manifests and glob's embedded sources."""
        installed, embedded = [], []
        for name, (body, _) in Backport.members(raw).items():
            if name.endswith("/package.json"):
                value = json.loads(body)
                if isinstance(value, dict) and value.get("name") == "minimatch":
                    installed.append(value["version"])
            if name.endswith("/CASEOPS-BUNDLE-SOURCES.json"):
                embedded += [row["version"] for row in json.loads(body)["sourceArchives"] if row["name"] == "minimatch"]
        return installed, embedded

    def test_committed_installer_carries_no_minimatch_affected_by_ghsa_3924_r96c_gp9w(self):
        committed = (NPM / "npm-11.12.1-caseops-security.tgz").read_bytes()
        installed, embedded = self.minimatch_versions(committed)
        self.assertEqual((installed, embedded), (["11.0.31"], []))
        glob_manifest = json.loads(self.members(committed)["package/node_modules/glob/package.json"][0])
        self.assertEqual(glob_manifest["version"], "15.0.20")
        self.assertEqual(glob_manifest["dependencies"]["minimatch"], "^11.0.31")
        for version in installed:
            parts = tuple(int(part) for part in version.split("."))
            # GHSA-3924-r96c-gp9w: >=11.0.6 <=11.0.9; GHSA-p9q2-3w37-w9wr: >=11.0.0 <11.0.25.
            self.assertFalse((11, 0, 6) <= parts <= (11, 0, 9), version)
            self.assertFalse((11, 0, 0) <= parts < (11, 0, 25), version)
        # The previous layer carried the affected 11.0.8 in both places.
        self.assertEqual(self.minimatch_versions(self.dec02_npm()["npm-11.12.1-caseops-security.tgz"]),
                         (["11.0.8"], ["11.0.8"]))

    def test_minimatch_layer_changes_only_minimatch_glob_and_ten_parent_ranges(self):
        artifact = "npm-11.12.1-caseops-security.tgz"
        previous, current = self.dec02_npm(), self.dec06_npm()
        self.assertEqual(builder.digest(previous[artifact]), builder.NPM_DEC02_SHA256)
        before, after = self.members(previous[artifact]), self.members(current[artifact])
        prefixes = ("package/node_modules/minimatch/", "package/node_modules/glob/")
        parents = {member for member, _ in builder.MINIMATCH_PARENT_EDGES}
        self.assertEqual(len(builder.MINIMATCH_PARENT_EDGES), 10)
        for name, value in before.items():
            if not name.startswith(prefixes) and name not in parents:
                self.assertEqual(after[name], value, name)
        self.assertEqual({name for name in after if not name.startswith(prefixes)},
                         {name for name in before if not name.startswith(prefixes)})
        # npm's own code is byte-identical.
        for name in before:
            if name.startswith(("package/lib/", "package/bin/")):
                self.assertEqual(after[name], before[name], name)
        # Both replacements are the exact reviewed archives, payload bytes and modes.
        for prefix, source in (("package/node_modules/minimatch/", "upstream/minimatch-11.0.10.tgz"),
                               ("package/node_modules/glob/", "upstream/glob-14.0.6-caseops.3.tgz")):
            wanted = {prefix + member[8:]: value for member, value in self.members((NPM / source).read_bytes()).items()}
            self.assertEqual({member: value for member, value in after.items() if member.startswith(prefix)}, wanted)
        for member in parents:
            old, new = json.loads(before[member][0]), json.loads(after[member][0])
            for edge_member, name in builder.MINIMATCH_PARENT_EDGES:
                if edge_member == member:
                    self.assertEqual(old["dependencies"][name], builder.MINIMATCH_REPLACED[name][0])
                    self.assertEqual(new["dependencies"][name], builder.MINIMATCH_REPLACED[name][1])
                    new["dependencies"][name] = old["dependencies"][name]
            self.assertEqual(new, old)
        proof = json.loads(current["PROVENANCE.json"])
        layer = proof["dependencySecurityLayer20261206"]
        self.assertFalse(layer["npmOwnCodeChanged"])
        self.assertFalse(layer["dependentCodeChanged"])
        self.assertEqual(layer["previousArtifact"]["sha256"], builder.NPM_DEC02_SHA256)
        self.assertEqual(layer["advisoriesResolved"], ["GHSA-3924-r96c-gp9w"])
        self.assertEqual(set(layer["changedMembers"]), {name for name in after if after[name] != before.get(name)})
        self.assertEqual(set(layer["removedMembers"]), set(before) - set(after))
        self.assertEqual(proof["manifestEdits"][-10:], layer["manifestEdits"])
        inputs = {row["name"]: row for row in proof["upstreamInputs"]}
        self.assertEqual((inputs["minimatch"]["version"], inputs["glob"]["version"]), ("11.0.10", "14.0.6-caseops.3"))
        self.assertEqual(sorted(row["version"] for row in layer["replacedUpstreamInputs"]),
                         ["11.0.8", "14.0.6-caseops.2"])
        glob_record = json.loads((NPM / "upstream/glob-14.0.6-caseops.3.provenance.json").read_bytes())
        self.assertEqual(glob_record["artifact"]["sha256"], builder.GLOB_FIXED_SHA256)

    def test_minimatch_layer_requires_the_exact_minimatch_glob_and_glob_provenance(self):
        minimatch_raw = (NPM / "upstream/minimatch-11.0.10.tgz").read_bytes()
        glob_raw = (NPM / "upstream/glob-14.0.6-caseops.3.tgz").read_bytes()
        provenance_raw = (NPM / "upstream/glob-14.0.6-caseops.3.provenance.json").read_bytes()
        with self.assertRaisesRegex(ValueError, "EXACT_CURRENT_NPM_DEPENDENCY_INPUT_REQUIRED"):
            self.dec06_npm(minimatch_fixed_raw=(NPM / "upstream/minimatch-11.0.8.tgz").read_bytes())
        with self.assertRaisesRegex(ValueError, "EXACT_CURRENT_NPM_DEPENDENCY_INPUT_REQUIRED"):
            self.dec06_npm(glob_fixed_raw=(NPM / "upstream/glob-14.0.6-caseops.2.tgz").read_bytes())
        with self.assertRaisesRegex(ValueError, "EXACT_GLOB_PROVENANCE_INPUT_REQUIRED"):
            self.dec06_npm(glob_fixed_provenance_raw=provenance_raw + b"\n")
        with self.assertRaisesRegex(ValueError, "EXACT_CURRENT_NPM_DEPENDENCY_INPUT_REQUIRED"):
            builder.build_npm_minimatch({"npm-11.12.1-caseops-security.tgz": b"not the December 2 artifact"},
                                        minimatch_raw, glob_raw, provenance_raw)

    def test_committed_installer_carries_no_semver_affected_by_ghsa_rfgr_cjwv_66j6(self):
        members = self.members((NPM / "npm-11.12.1-caseops-security.tgz").read_bytes())
        versions = []
        for name, (body, _) in members.items():
            if name.endswith("/package.json") or name == "package/package.json":
                pkg = json.loads(body)
                if pkg.get("name") == "semver":
                    versions.append(pkg["version"])
        self.assertEqual(versions, ["7.8.6"])
        for version in versions:
            parts = tuple(int(part) for part in version.split("."))
            # GHSA-rfgr-cjwv-66j6: >=7.0.0 <7.8.6.
            self.assertFalse((7, 0, 0) <= parts < (7, 8, 6), version)

    def test_semver_layer_changes_only_semver_and_leaves_manifests_unchanged(self):
        artifact = "npm-11.12.1-caseops-security.tgz"
        previous, current = self.dec06_npm(), self.dec17_npm()
        self.assertEqual(builder.digest(previous[artifact]), builder.NPM_DEC06_SHA256)
        before, after = self.members(previous[artifact]), self.members(current[artifact])
        prefix = "package/node_modules/semver/"
        for name, value in before.items():
            if not name.startswith(prefix):
                self.assertEqual(after[name], value, name)
        self.assertEqual({name for name in after if not name.startswith(prefix)},
                         {name for name in before if not name.startswith(prefix)})
        wanted = {prefix + member[8:]: value
                  for member, value in self.members((NPM / "upstream/semver-7.8.6.tgz").read_bytes()).items()}
        self.assertEqual({member: value for member, value in after.items() if member.startswith(prefix)}, wanted)
        proof = json.loads(current["PROVENANCE.json"])
        layer = proof["dependencySecurityLayer20261217"]
        self.assertFalse(layer["npmOwnCodeChanged"])
        self.assertFalse(layer["dependentCodeChanged"])
        self.assertEqual(layer["previousArtifact"]["sha256"], builder.NPM_DEC06_SHA256)
        self.assertEqual(layer["advisoriesResolved"], ["GHSA-rfgr-cjwv-66j6"])
        self.assertEqual(layer["manifestEdits"], [])
        self.assertEqual(set(layer["changedMembers"]), {name for name in after if after[name] != before.get(name)})
        self.assertEqual(set(layer["removedMembers"]), set(before) - set(after))
        inputs = {row["name"]: row for row in proof["upstreamInputs"]}
        self.assertEqual(inputs["semver"]["version"], "7.8.6")

    def test_semver_layer_requires_the_exact_semver_archive(self):
        semver_raw = (NPM / "upstream/semver-7.8.6.tgz").read_bytes()
        with self.assertRaisesRegex(ValueError, "EXACT_CURRENT_NPM_DEPENDENCY_INPUT_REQUIRED"):
            self.dec17_npm(semver_fixed_raw=semver_raw + b"x")
        with self.assertRaisesRegex(ValueError, "EXACT_CURRENT_NPM_DEPENDENCY_INPUT_REQUIRED"):
            builder.build_npm_semver({"npm-11.12.1-caseops-security.tgz": b"not the December 6 artifact"}, semver_raw)

    def test_committed_installer_carries_no_http_cache_semantics_affected_by_ghsa_f27v_pv5m_c5g6(self):
        members = self.members((NPM / "npm-11.12.1-caseops-security.tgz").read_bytes())
        versions = []
        for name, (body, _) in members.items():
            if name.endswith("/package.json") or name == "package/package.json":
                pkg = json.loads(body)
                if pkg.get("name") == "http-cache-semantics":
                    versions.append(pkg["version"])
        self.assertEqual(versions, ["4.3.0"])
        for version in versions:
            parts = tuple(int(part) for part in version.split("."))
            # GHSA-f27v-pv5m-c5g6: <4.3.0.
            self.assertFalse(parts < (4, 3, 0), version)

    def test_http_cache_semantics_layer_changes_only_http_cache_semantics_and_leaves_manifests_unchanged(self):
        artifact = "npm-11.12.1-caseops-security.tgz"
        previous, current = self.dec17_npm(), self.dec21_npm()
        self.assertEqual(builder.digest(previous[artifact]), builder.NPM_DEC17_SHA256)
        before, after = self.members(previous[artifact]), self.members(current[artifact])
        prefix = "package/node_modules/http-cache-semantics/"
        for name, value in before.items():
            if not name.startswith(prefix):
                self.assertEqual(after[name], value, name)
        self.assertEqual({name for name in after if not name.startswith(prefix)},
                         {name for name in before if not name.startswith(prefix)})
        wanted = {prefix + member[8:]: value
                  for member, value in self.members((NPM / "upstream/http-cache-semantics-4.3.0.tgz").read_bytes()).items()}
        self.assertEqual({member: value for member, value in after.items() if member.startswith(prefix)}, wanted)
        proof = json.loads(current["PROVENANCE.json"])
        layer = proof["dependencySecurityLayer20261221"]
        self.assertFalse(layer["npmOwnCodeChanged"])
        self.assertFalse(layer["dependentCodeChanged"])
        self.assertEqual(layer["previousArtifact"]["sha256"], builder.NPM_DEC17_SHA256)
        self.assertEqual(layer["advisoriesResolved"], ["GHSA-f27v-pv5m-c5g6"])
        self.assertEqual(layer["manifestEdits"], [])
        self.assertEqual(set(layer["changedMembers"]), {name for name in after if after[name] != before.get(name)})
        self.assertEqual(set(layer["removedMembers"]), set(before) - set(after))
        inputs = {row["name"]: row for row in proof["upstreamInputs"]}
        self.assertEqual(inputs["http-cache-semantics"]["version"], "4.3.0")

    def test_http_cache_semantics_layer_requires_the_exact_archive(self):
        hcs_raw = (NPM / "upstream/http-cache-semantics-4.3.0.tgz").read_bytes()
        with self.assertRaisesRegex(ValueError, "EXACT_CURRENT_NPM_DEPENDENCY_INPUT_REQUIRED"):
            self.dec21_npm(http_cache_semantics_fixed_raw=hcs_raw + b"x")
        with self.assertRaisesRegex(ValueError, "EXACT_CURRENT_NPM_DEPENDENCY_INPUT_REQUIRED"):
            builder.build_npm_http_cache_semantics({"npm-11.12.1-caseops-security.tgz": b"not the December 17 artifact"}, hcs_raw)

    def test_committed_installer_carries_promzard_caseops_backport_for_ghsa_fc4x_77cm_c82f(self):
        members = self.members((NPM / "npm-11.12.1-caseops-security.tgz").read_bytes())
        versions = []
        for name, (body, _) in members.items():
            if name.endswith("/package.json") or name == "package/package.json":
                pkg = json.loads(body)
                if pkg.get("name") == "promzard":
                    versions.append(pkg["version"])
                    self.assertIs(pkg.get("private"), True)
                    self.assertEqual(pkg.get("caseopsBackport", {}).get("advisory"), "GHSA-fc4x-77cm-c82f")
        self.assertEqual(versions, ["3.0.1-caseops.1"])

    def test_promzard_layer_changes_only_promzard_and_init_package_json_manifest(self):
        artifact = "npm-11.12.1-caseops-security.tgz"
        previous, current = self.dec21_npm(), self.dec22_promzard_npm()
        self.assertEqual(builder.digest(previous[artifact]), builder.NPM_DEC21_SHA256)
        before, after = self.members(previous[artifact]), self.members(current[artifact])
        allowed = {
            "package/node_modules/promzard/lib/index.js",
            "package/node_modules/promzard/package.json",
            "package/node_modules/promzard/CASEOPS-BACKPORT-NOTICE.txt",
            "package/node_modules/init-package-json/package.json",
        }
        for name, value in before.items():
            if name not in allowed:
                self.assertEqual(after[name], value, name)
        self.assertEqual(set(after) - set(before), {"package/node_modules/promzard/CASEOPS-BACKPORT-NOTICE.txt"})
        self.assertEqual(set(before) - set(after), set())
        proof = json.loads(current["PROVENANCE.json"])
        layer = proof["dependencySecurityLayer20261222"]
        self.assertFalse(layer["npmOwnCodeChanged"])
        self.assertFalse(layer["dependentCodeChanged"])
        self.assertEqual(layer["previousArtifact"]["sha256"], builder.NPM_DEC21_SHA256)
        self.assertEqual(layer["advisoriesResolved"], ["GHSA-fc4x-77cm-c82f"])
        self.assertEqual(set(layer["changedMembers"]), allowed)
        self.assertEqual(layer["removedMembers"], [])

    def test_promzard_layer_requires_the_exact_dec21_archive(self):
        with self.assertRaisesRegex(ValueError, "EXACT_CURRENT_NPM_DEPENDENCY_INPUT_REQUIRED"):
            builder.build_npm_promzard({"npm-11.12.1-caseops-security.tgz": b"not the December 21 artifact"})

    def test_committed_installer_carries_only_fixed_postcss_selector_parser_and_no_cssesc_orphan(self):
        members = self.members((NPM / "npm-11.12.1-caseops-security.tgz").read_bytes())
        versions, cssesc_versions = [], []
        for name, (body, _) in members.items():
            if name.endswith("/package.json") or name == "package/package.json":
                pkg = json.loads(body)
                if pkg.get("name") == "postcss-selector-parser":
                    versions.append(pkg["version"])
                if pkg.get("name") == "cssesc":
                    cssesc_versions.append(pkg["version"])
        self.assertEqual(versions, ["7.1.8"])
        self.assertEqual(cssesc_versions, [])
        for version in versions:
            parts = tuple(int(part) for part in version.split("."))
            # GHSA-67xj-gfww-g738: >=7.0.0 <7.1.8.
            self.assertFalse((7, 0, 0) <= parts < (7, 1, 8), version)

    def test_postcss_selector_parser_layer_replaces_only_package_and_prunes_cssesc_orphan(self):
        artifact = "npm-11.12.1-caseops-security.tgz"
        previous, current = self.dec22_promzard_npm(), self.dec22b_npm()
        self.assertEqual(builder.digest(previous[artifact]), builder.NPM_DEC22_PROMZARD_SHA256)
        before, after = self.members(previous[artifact]), self.members(current[artifact])
        prefix = "package/node_modules/postcss-selector-parser/"
        orphan = "package/node_modules/cssesc/"
        for name, value in before.items():
            if not name.startswith((prefix, orphan)):
                self.assertEqual(after[name], value, name)
        self.assertEqual({name for name in after if not name.startswith(prefix)},
                         {name for name in before if not name.startswith((prefix, orphan))})
        wanted = {prefix + member[8:]: value
                  for member, value in self.members((NPM / "upstream/postcss-selector-parser-7.1.8.tgz").read_bytes()).items()}
        self.assertEqual({member: value for member, value in after.items() if member.startswith(prefix)}, wanted)
        self.assertFalse(any(member.startswith(orphan) for member in after))
        proof = json.loads(current["PROVENANCE.json"])
        layer = proof["dependencySecurityLayer20261222b"]
        self.assertFalse(layer["npmOwnCodeChanged"])
        self.assertFalse(layer["dependentCodeChanged"])
        self.assertEqual(layer["previousArtifact"]["sha256"], builder.NPM_DEC22_PROMZARD_SHA256)
        self.assertEqual(layer["advisoriesResolved"], ["GHSA-67xj-gfww-g738"])
        self.assertEqual(layer["removedOrphans"], ["cssesc@3.0.0"])
        self.assertEqual(layer["manifestEdits"], [])
        self.assertEqual(set(layer["changedMembers"]), {name for name in after if after[name] != before.get(name)})
        self.assertEqual(set(layer["removedMembers"]), set(before) - set(after))
        inputs = {row["name"]: row for row in proof["upstreamInputs"]}
        self.assertEqual(inputs["postcss-selector-parser"]["version"], "7.1.8")

    def test_postcss_selector_parser_layer_requires_the_exact_archive(self):
        psp_raw = (NPM / "upstream/postcss-selector-parser-7.1.8.tgz").read_bytes()
        with self.assertRaisesRegex(ValueError, "EXACT_CURRENT_NPM_DEPENDENCY_INPUT_REQUIRED"):
            self.dec22b_npm(postcss_selector_parser_fixed_raw=psp_raw + b"x")
        with self.assertRaisesRegex(ValueError, "EXACT_CURRENT_NPM_DEPENDENCY_INPUT_REQUIRED"):
            builder.build_npm_postcss_selector_parser(
                {"npm-11.12.1-caseops-security.tgz": b"not the December 22 promzard artifact"}, psp_raw)

    def test_committed_installer_carries_tar_823_and_minimatch_11031_cohort(self):
        members = self.members((NPM / "npm-11.12.1-caseops-security.tgz").read_bytes())
        tar_manifest = json.loads(members["package/node_modules/tar/package.json"][0])
        self.assertEqual(tar_manifest["version"], "8.2.3-caseops.1")
        self.assertEqual(tar_manifest["main"], "./caseops-v7-compat.cjs")
        self.assertEqual(tar_manifest["caseops"]["upstream"],
                         {"name": "tar", "version": "8.2.3", "sha256": builder.TAR_823_UPSTREAM_SHA256})
        glob_manifest = json.loads(members["package/node_modules/glob/package.json"][0])
        self.assertEqual(glob_manifest["version"], "15.0.20")
        self.assertEqual(json.loads(members["package/node_modules/path-scurry/package.json"][0])["version"], "4.1.8")
        self.assertEqual(json.loads(members["package/node_modules/minimatch/package.json"][0])["version"], "11.0.31")
        self.assertEqual(json.loads(members["package/node_modules/brace-expansion/package.json"][0])["version"], "5.1.6")
        self.assertEqual(
            json.loads(members["package/node_modules/@isaacs/nonrecursive-glob-match/package.json"][0])["version"],
            "1.1.14")

    def test_dec30_layer_changes_only_tar_minimatch_brace_nonrecursive_glob_and_parent_ranges(self):
        artifact = "npm-11.12.1-caseops-security.tgz"
        previous, current = self.dec22b_npm(), self.dec30_npm()
        self.assertEqual(builder.digest(previous[artifact]), builder.NPM_DEC22B_SHA256)
        self.assertEqual(builder.digest(current[artifact]), builder.NPM_DEC30_SHA256)
        before, after = self.members(previous[artifact]), self.members(current[artifact])
        prefixes = (
            "package/node_modules/tar/",
            "package/node_modules/minimatch/",
            "package/node_modules/brace-expansion/",
            "package/node_modules/@isaacs/nonrecursive-glob-match/",
            "package/node_modules/glob/",
        )
        parents = set(builder.TAR_PARENT_RANGES) | {member for member, _ in builder.MINIMATCH_PARENT_EDGES}
        for name, value in before.items():
            if not name.startswith(prefixes) and name not in parents:
                self.assertEqual(after[name], value, name)
        for name in before:
            if name.startswith(("package/lib/", "package/bin/", "package/node_modules/pacote/lib/",
                                "package/node_modules/node-gyp/lib/", "package/node_modules/libnpmdiff/lib/")):
                self.assertEqual(after[name], before[name], name)
        proof = json.loads(current["PROVENANCE.json"])
        layer = proof["dependencySecurityLayer20261230"]
        self.assertFalse(layer["npmOwnCodeChanged"])
        self.assertFalse(layer["dependentCodeChanged"])
        self.assertEqual(layer["previousArtifact"]["sha256"], builder.NPM_DEC22B_SHA256)
        self.assertEqual(len(layer["advisoriesResolved"]), 10)
        self.assertEqual(set(layer["changedMembers"]), {name for name in after if after[name] != before.get(name)})
        self.assertEqual(set(layer["removedMembers"]), set(before) - set(after))

    def test_dec30_layer_requires_exact_inputs(self):
        with self.assertRaisesRegex(ValueError, "EXACT_CURRENT_NPM_DEPENDENCY_INPUT_REQUIRED"):
            self.dec30_npm(tar_823_raw=(NPM / "upstream/tar-8.0.5.tgz").read_bytes())
        with self.assertRaisesRegex(ValueError, "EXACT_TAR_COMPAT_INPUT_REQUIRED"):
            self.dec30_npm(compat_823_raw=(NPM / "tar-compat/caseops-v7-compat.cjs").read_bytes())
        with self.assertRaisesRegex(ValueError, "EXACT_CURRENT_NPM_DEPENDENCY_INPUT_REQUIRED"):
            self.dec30_npm(minimatch_11031_raw=(NPM / "upstream/minimatch-11.0.10.tgz").read_bytes())
        with self.assertRaisesRegex(ValueError, "EXACT_CURRENT_NPM_DEPENDENCY_INPUT_REQUIRED"):
            self.dec30_npm(brace_516_raw=(NPM / "upstream/brace-expansion-5.0.13.tgz").read_bytes())
        with self.assertRaisesRegex(ValueError, "EXACT_CURRENT_NPM_DEPENDENCY_INPUT_REQUIRED"):
            self.dec30_npm(nonrecursive_1114_raw=(NPM / "upstream/nonrecursive-glob-match-1.1.0.tgz").read_bytes())
        with self.assertRaisesRegex(ValueError, "EXACT_CURRENT_NPM_DEPENDENCY_INPUT_REQUIRED"):
            self.dec30_npm(glob4_raw=(NPM / "upstream/glob-14.0.6-caseops.3.tgz").read_bytes())
        with self.assertRaisesRegex(ValueError, "EXACT_GLOB_PROVENANCE_INPUT_REQUIRED"):
            self.dec30_npm(glob4_prov_raw=b"{}")

    def test_dec31_glob15_layer_changes_only_glob_path_scurry_and_parent_ranges(self):
        artifact = "npm-11.12.1-caseops-security.tgz"
        previous, current = self.dec30_npm(), self.current_npm()
        self.assertEqual(builder.digest(previous[artifact]), builder.NPM_DEC30_SHA256)
        before, after = self.members(previous[artifact]), self.members(current[artifact])
        prefixes = ("package/node_modules/glob/", "package/node_modules/path-scurry/")
        parents = set(builder.GLOB_15_PARENT_EDGES)
        for name, value in before.items():
            if not name.startswith(prefixes) and name not in parents:
                self.assertEqual(after[name], value, name)
        for name in before:
            if name.startswith(("package/lib/", "package/bin/", "package/node_modules/pacote/lib/",
                                "package/node_modules/cacache/lib/", "package/node_modules/@npmcli/map-workspaces/lib/",
                                "package/node_modules/@npmcli/package-json/lib/")):
                self.assertEqual(after[name], before[name], name)
        for pkg, archive_name in (("glob", "glob-15.0.20.tgz"), ("path-scurry", "path-scurry-4.1.8.tgz")):
            prefix = f"package/node_modules/{pkg}/"
            wanted = {prefix + member[8:]: value
                      for member, value in self.members((NPM / "upstream" / archive_name).read_bytes()).items()}
            self.assertEqual({member: value for member, value in after.items() if member.startswith(prefix)}, wanted)
        proof = json.loads(current["PROVENANCE.json"])
        layer = proof["dependencySecurityLayer20261231"]
        self.assertFalse(layer["npmOwnCodeChanged"])
        self.assertFalse(layer["dependentCodeChanged"])
        self.assertEqual(layer["previousArtifact"]["sha256"], builder.NPM_DEC30_SHA256)
        self.assertEqual(layer["advisoriesResolved"], list(builder.GLOB_15_ADVISORIES))
        self.assertEqual(set(layer["changedMembers"]), {name for name in after if after[name] != before.get(name)})
        self.assertEqual(set(layer["removedMembers"]), set(before) - set(after))
        inputs = {row["name"]: row for row in proof["upstreamInputs"]}
        self.assertEqual(inputs["glob"]["version"], "15.0.20")
        self.assertEqual(inputs["path-scurry"]["version"], "4.1.8")

    def test_dec31_glob15_layer_requires_exact_inputs(self):
        with self.assertRaisesRegex(ValueError, "EXACT_CURRENT_NPM_DEPENDENCY_INPUT_REQUIRED"):
            self.current_npm(glob_15_raw=(NPM / "upstream/glob-14.0.6-caseops.4.tgz").read_bytes())
        with self.assertRaisesRegex(ValueError, "EXACT_CURRENT_NPM_DEPENDENCY_INPUT_REQUIRED"):
            self.current_npm(path_scurry_4_raw=b"not path-scurry 4.1.8")
        with self.assertRaisesRegex(ValueError, "EXACT_CURRENT_NPM_DEPENDENCY_INPUT_REQUIRED"):
            builder.build_npm_glob15(
                {"npm-11.12.1-caseops-security.tgz": b"not the December 30 artifact"},
                (NPM / "upstream/glob-15.0.20.tgz").read_bytes(),
                (NPM / "upstream/path-scurry-4.1.8.tgz").read_bytes(),
            )

    def test_removed_packages_must_have_no_resolving_dependent(self):
        files = {"package/node_modules/minipass-flush/node_modules/yallist/package.json": b"{}",
                 "package/node_modules/@scope/pkg/node_modules/chownr/package.json": b"{}"}
        resolves = builder._node_resolves
        self.assertTrue(resolves(files, "package/node_modules/minipass-flush/node_modules/minipass", "yallist"))
        self.assertTrue(resolves(files, "package/node_modules/@scope/pkg", "chownr"))
        self.assertFalse(resolves(files, "package/node_modules/@scope/other", "chownr"))
        self.assertFalse(resolves(files, "package/node_modules/cacache", "yallist"))
        self.assertFalse(resolves(files, "package", "chownr"))

    def test_official_arborist_runtime_and_notice_bytes_are_unmodified(self):
        built = builder.build_npm_historical_picopatch(self.npm_raw, self.npm_provenance, builder.build(self.raw), self.arborist_raw)
        with tarfile.open(fileobj=io.BytesIO(self.arborist_raw), mode="r:gz") as archive:
            official = {m.name: (archive.extractfile(m).read(), m.mode) for m in archive}
        with tarfile.open(fileobj=io.BytesIO(built["npm-11.12.1-caseops-security.tgz"]), mode="r:gz") as archive:
            actual = {m.name: (archive.extractfile(m).read(), m.mode) for m in archive}
        prefix = "package/node_modules/@npmcli/arborist/"
        for name, value in official.items():
            target = prefix + name[8:]
            if name != "package/package.json":
                self.assertEqual(actual[target], value, name)
        before, after = json.loads(official["package/package.json"][0]), json.loads(actual[prefix + "package.json"][0])
        self.assertEqual(after["version"], "9.9.3")
        self.assertEqual(after["dependencies"]["minimatch"], "11.0.1")
        after["dependencies"]["minimatch"] = before["dependencies"]["minimatch"]
        self.assertEqual(before, after)

    def test_npm_baseline_archive_and_review_are_both_required(self):
        for raw, review in ((self.npm_raw + b"x", self.npm_provenance), (self.npm_raw, self.npm_provenance + b"x")):
            with self.subTest(archive_changed=raw != self.npm_raw):
                with self.assertRaisesRegex(ValueError, "EXACT_NPM_BASELINE_REQUIRED"):
                    builder.build_npm_historical_picopatch(raw, review, builder.build(self.raw), self.arborist_raw)

    def test_corrupted_arborist_is_refused(self):
        with self.assertRaisesRegex(ValueError, "EXACT_OFFICIAL_ARBORIST_REQUIRED"):
            builder.build_npm_historical_picopatch(self.npm_raw, self.npm_provenance, builder.build(self.raw), self.arborist_raw + b"x")

    def test_output_requires_every_file_and_refuses_extra_files_and_empty_directories(self):
        with tempfile.TemporaryDirectory(prefix="picomatch-output-") as temporary:
            root = Path(temporary).resolve()
            self.assertTrue(root.is_relative_to(Path(tempfile.gettempdir()).resolve()))
            expected = {"ordinary.txt": b"retained output"}
            (root / "ordinary.txt").write_bytes(expected["ordinary.txt"])
            receipt = builder.verify_output(root, expected, time.monotonic() + 5)
            self.assertEqual(receipt, {"observations": 2, "files": 1, "rootPresent": True})
            (root / "unexpected.txt").write_bytes(expected["ordinary.txt"])
            with self.assertRaisesRegex(ValueError, "EXACT_OUTPUT_FILE_REQUIRED"):
                builder.verify_output(root, expected, time.monotonic() + 5)
            (root / "unexpected.txt").unlink()
            (root / "unexpected-directory").mkdir()
            with self.assertRaisesRegex(ValueError, "EXACT_OUTPUT_DIRECTORY_REQUIRED"):
                builder.verify_output(root, expected, time.monotonic() + 5)

    def test_output_rejects_missing_or_changed_bytes(self):
        with tempfile.TemporaryDirectory(prefix="picomatch-output-") as temporary:
            root = Path(temporary).resolve()
            self.assertTrue(root.is_relative_to(Path(tempfile.gettempdir()).resolve()))
            expected = {"ordinary.txt": b"retained output"}
            with self.assertRaisesRegex(ValueError, "COMPLETE_GENERATED_OUTPUT_REQUIRED"):
                builder.verify_output(root, expected, time.monotonic() + 5)
            (root / "ordinary.txt").write_bytes(b"changed bytes")
            with self.assertRaisesRegex(ValueError, "OUTPUT_BYTES_CHANGED"):
                builder.verify_output(root, expected, time.monotonic() + 5)

    def test_late_final_reconciliation_cannot_publish_success(self):
        with tempfile.TemporaryDirectory(prefix="picomatch-output-") as temporary:
            root = Path(temporary).resolve()
            self.assertTrue(root.is_relative_to(Path(tempfile.gettempdir()).resolve()))
            (root / "ordinary.txt").write_bytes(b"stable")
            ticks = []
            def stable_clock():
                ticks.append(0)
                return 0
            with unittest.mock.patch.object(builder, "time", types.SimpleNamespace(monotonic=stable_clock)):
                receipt = builder.verify_output(root, {"ordinary.txt": b"stable"}, 1)
            self.assertTrue(receipt["rootPresent"])
            total = len(ticks)
            calls = []
            def final_expiry():
                calls.append(0)
                return 1 if len(calls) == total else 0
            with unittest.mock.patch.object(builder, "time", types.SimpleNamespace(monotonic=final_expiry)):
                with self.assertRaisesRegex(ValueError, "OUTPUT_VERIFICATION_DEADLINE"):
                    builder.verify_output(root, {"ordinary.txt": b"stable"}, 1)
            self.assertEqual(len(calls), total)


if __name__ == "__main__":
    unittest.main()
