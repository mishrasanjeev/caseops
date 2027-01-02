"""Contract, security, and unit regression tests for the Android Play internal-track
release pipeline (.github/workflows/deploy-mobile-android-play.yml,
scripts/deploy-mobile-android-play.py, and
apps/mobile/release/privacy-policy.production.json).
"""

from __future__ import annotations

import hashlib
import importlib.util
import json
import re
import struct
import subprocess
import zipfile
from pathlib import Path
from typing import Any

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[3]
PLAY_WORKFLOW = ROOT / ".github" / "workflows" / "deploy-mobile-android-play.yml"
PLAY_SCRIPT = ROOT / "scripts" / "deploy-mobile-android-play.py"
PRIVACY_DESCRIPTOR = ROOT / "apps" / "mobile" / "release" / "privacy-policy.production.json"
NATIVE_LINKS = ROOT / "apps" / "web" / "native-links" / "production.json"

PINNED_SHA_RE = re.compile(r"^[^@]+@[0-9a-f]{40}$")


def _load_play_module():
    spec = importlib.util.spec_from_file_location("deploy_mobile_android_play", PLAY_SCRIPT)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _load_yaml(path: Path) -> dict[str, Any]:
    loaded = yaml.safe_load(path.read_text(encoding="utf-8"))
    assert isinstance(loaded, dict)
    return loaded


def _make_elf64(*, align: int, offset: int = 0x4000, vaddr: int = 0x4000) -> bytes:
    # Minimal valid little-endian 64-bit ELF with one PT_LOAD program header.
    ehdr = bytearray(64)
    ehdr[0:4] = b"\x7fELF"
    ehdr[4] = 2  # ELFCLASS64
    ehdr[5] = 1  # ELFDATA2LSB
    struct.pack_into("<Q", ehdr, 32, 64)  # e_phoff
    struct.pack_into("<HH", ehdr, 54, 56, 1)  # e_phentsize=56, e_phnum=1

    phdr = bytearray(56)
    struct.pack_into("<I", phdr, 0, 1)  # p_type = PT_LOAD
    struct.pack_into("<Q", phdr, 8, offset)  # p_offset
    struct.pack_into("<Q", phdr, 16, vaddr)  # p_vaddr
    struct.pack_into("<Q", phdr, 48, align)  # p_align
    return bytes(ehdr + phdr)


def test_play_workflow_trigger_concurrency_permissions_and_hardening() -> None:
    wf = _load_yaml(PLAY_WORKFLOW)

    triggers = wf.get("on", wf.get(True))
    assert isinstance(triggers, dict)
    assert set(triggers.keys()) == {"workflow_dispatch"}

    inputs = triggers["workflow_dispatch"]["inputs"]
    assert inputs["expected_sha"]["required"] is True
    assert inputs["version_name"]["required"] is True
    assert inputs["version_code"]["default"] == "auto"
    assert inputs["track"]["default"] == "internal"
    assert inputs["track"]["options"] == ["internal", "alpha", "beta"]
    assert "production" not in inputs["track"]["options"]
    assert inputs["dry_run"]["default"] is False

    assert wf["concurrency"] == {
        "group": "deploy-mobile-android-play",
        "cancel-in-progress": False,
    }
    assert wf["permissions"] == {"contents": "read"}
    assert wf.get("cache-mode") == "none"

    assert set(wf["jobs"].keys()) == {"deploy-android-play"}
    job = wf["jobs"]["deploy-android-play"]
    assert job["runs-on"] == "ubuntu-24.04"
    assert job["permissions"] == {"contents": "read"}

    steps = job["steps"]
    checkouts = [s for s in steps if s.get("uses", "").startswith("actions/checkout@")]
    assert len(checkouts) == 1
    assert checkouts[0]["with"]["ref"] == "main"
    assert checkouts[0]["with"]["fetch-depth"] == 0
    assert checkouts[0]["with"]["persist-credentials"] is False

    for step in steps:
        uses = step.get("uses", "")
        if uses.startswith(("actions/setup-python@", "actions/setup-java@")):
            assert PINNED_SHA_RE.fullmatch(uses), f"Action must be pinned to 40-char SHA: {uses}"
        assert not uses.startswith("actions/cache"), (
            "Signed store release must not use Actions cache"
        )
        run_block = step.get("run", "")
        assert "${{ inputs." not in run_block
        assert "${{ github.event.inputs." not in run_block
        assert "${{ secrets." not in run_block
        assert "--licenses" not in run_block

    guard_step = steps[1]
    assert "refs/heads/main" in guard_step["run"]
    assert "^[0-9a-f]{40}$" in guard_step["run"]
    assert "refs/remotes/origin/main" in guard_step["run"]

    release_step = next(s for s in steps if "deploy-mobile-android-play.py" in s.get("run", ""))
    assert "--allow-dirty" not in release_step["run"]
    assert "--allow-production" not in release_step["run"]
    assert release_step["env"]["PLAY_TRACK"] == "${{ inputs.track }}"
    for secret_key in (
        "PLAY_UPLOAD_KEYSTORE_BASE64",
        "PLAY_UPLOAD_STORE_PASSWORD",
        "PLAY_UPLOAD_KEY_PASSWORD",
        "GOOGLE_PLAY_SERVICE_ACCOUNT_JSON",
    ):
        assert release_step["env"][secret_key] == f"${{{{ secrets.{secret_key} }}}}"


def test_committed_privacy_policy_descriptor_matches_native_links_and_plugin() -> None:
    mod = _load_play_module()
    inputs = mod.validate_release_inputs()
    assert inputs["packageName"] == "ai.caseops.mobile"
    assert inputs["privacyPolicyUrl"] == "https://caseops.ai/privacy"
    assert inputs["privacyPolicyVersion"] == "2026-11-23"

    attrs = (ROOT / ".gitattributes").read_text(encoding="utf-8").splitlines()
    assert "apps/mobile/release/privacy-policy.production.json -text" in attrs

    # Validate directly with the real apps/mobile/plugins/privacy-policy.cjs reader.
    node_code = """
const { readNativeLinkConfig } = require('./apps/web/lib/native-link-config.cjs');
const { readPrivacyPolicySettings } = require('./apps/mobile/plugins/privacy-policy.cjs');
const links = readNativeLinkConfig({
  CASEOPS_NATIVE_LINK_CONFIG_FILE: process.env.LINKS_FILE,
  CASEOPS_NATIVE_LINK_CONFIG_SHA256: process.env.LINKS_SHA,
});
const policy = readPrivacyPolicySettings({
  CASEOPS_MOBILE_PRIVACY_POLICY_FILE: process.env.POLICY_FILE,
  CASEOPS_MOBILE_PRIVACY_POLICY_SHA256: process.env.POLICY_SHA,
}, { links, webOrigin: 'https://caseops.ai', required: true });
console.log(JSON.stringify(policy));
"""
    proc = subprocess.run(
        ["node", "-e", node_code],
        cwd=str(ROOT),
        env={
            "PATH": "/usr/local/bin:/usr/bin:/bin:/opt/nvm/current/bin",
            "LINKS_FILE": str(NATIVE_LINKS.resolve()),
            "LINKS_SHA": hashlib.sha256(NATIVE_LINKS.read_bytes()).hexdigest(),
            "POLICY_FILE": str(PRIVACY_DESCRIPTOR.resolve()),
            "POLICY_SHA": hashlib.sha256(PRIVACY_DESCRIPTOR.read_bytes()).hexdigest(),
        },
        capture_output=True,
        text=True,
        check=True,
    )
    projected = json.loads(proc.stdout.strip())
    assert projected == {
        "url": "https://caseops.ai/privacy",
        "version": "2026-11-23",
        "sha256": hashlib.sha256(PRIVACY_DESCRIPTOR.read_bytes()).hexdigest(),
    }


def test_version_code_monotonicity_and_outside_repo_fence(tmp_path: Path) -> None:
    mod = _load_play_module()
    assert mod.resolve_version_code("auto", 11) == 12
    assert mod.resolve_version_code("12", 11) == 12
    with pytest.raises(mod.ReleasePipelineError, match="VERSION_CODE_NOT_MONOTONIC"):
        mod.resolve_version_code("11", 11)
    with pytest.raises(mod.ReleasePipelineError, match="VERSION_CODE_NOT_MONOTONIC"):
        mod.resolve_version_code("2", 11)

    with pytest.raises(mod.ReleasePipelineError, match="OUTPUT_PATH_MUST_BE_OUTSIDE_REPO"):
        mod.ensure_outside_repo(ROOT / "receipt.json")
    with pytest.raises(mod.ReleasePipelineError, match="ABSOLUTE_OUTPUT_PATH_REQUIRED"):
        mod.ensure_outside_repo(Path("relative-receipt.json"))
    expected_out = (tmp_path / "receipt.json").resolve()
    assert mod.ensure_outside_repo(tmp_path / "receipt.json") == expected_out

    with pytest.raises(mod.ReleasePipelineError, match="ARM64_V8A_ABI_REQUIRED"):
        mod.parse_abis("armeabi-v7a")
    assert mod.parse_abis("armeabi-v7a,arm64-v8a") == ["armeabi-v7a", "arm64-v8a"]


def test_aab_zip_and_elf_16kb_alignment_enforcement(tmp_path: Path) -> None:
    mod = _load_play_module()

    good_aab = tmp_path / "good.aab"
    with zipfile.ZipFile(good_aab, "w") as zf:
        zf.writestr("base/manifest/AndroidManifest.xml", b"proto-manifest")
        zf.writestr("base/lib/arm64-v8a/libapp.so", _make_elf64(align=16384))
    report = mod.inspect_aab_zip_and_native_libs(good_aab, ["arm64-v8a"])
    assert report["nativeLibraryCounts"] == {"arm64-v8a": 1}

    bad_align_aab = tmp_path / "bad-align.aab"
    with zipfile.ZipFile(bad_align_aab, "w") as zf:
        zf.writestr("base/manifest/AndroidManifest.xml", b"proto-manifest")
        zf.writestr("base/lib/arm64-v8a/libapp.so", _make_elf64(align=4096))
    with pytest.raises(mod.ReleasePipelineError, match="STORE_AAB_16K_ABI_REQUIRED"):
        mod.inspect_aab_zip_and_native_libs(bad_align_aab, ["arm64-v8a"])

    bad_offset_aab = tmp_path / "bad-offset.aab"
    with zipfile.ZipFile(bad_offset_aab, "w") as zf:
        zf.writestr("base/manifest/AndroidManifest.xml", b"proto-manifest")
        zf.writestr(
            "base/lib/arm64-v8a/libapp.so",
            _make_elf64(align=16384, offset=0x1000, vaddr=0x4000),
        )
    with pytest.raises(mod.ReleasePipelineError, match="STORE_AAB_16K_ABI_OFFSET_MISMATCH"):
        mod.inspect_aab_zip_and_native_libs(bad_offset_aab, ["arm64-v8a"])


def test_merged_release_manifest_validation_positive_and_negatives(tmp_path: Path) -> None:
    mod = _load_play_module()
    policy_sha = "a" * 64

    def _xml(
        *,
        debuggable: str = "false",
        cleartext: str = "false",
        backup: str = "false",
        extra_perm: str = "",
        callback_path: str = "/native/oauth/callback",
        app_prefix: str = "/app/",
        auto_verify: str = "true",
    ) -> str:
        return f"""<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android"
  package="ai.caseops.mobile"
  android:versionCode="12"
  android:versionName="1.7.0">
  <uses-sdk android:minSdkVersion="24" android:targetSdkVersion="36" />
  <uses-permission android:name="android.permission.CAMERA" />
  {extra_perm}
  <application
    android:debuggable="{debuggable}"
    android:allowBackup="{backup}"
    android:usesCleartextTraffic="{cleartext}">
    <meta-data
      android:name="ai.caseops.mobile.PRIVACY_POLICY_URL"
      android:value="https://caseops.ai/privacy" />
    <meta-data
      android:name="ai.caseops.mobile.PRIVACY_POLICY_VERSION"
      android:value="2026-11-23" />
    <meta-data
      android:name="ai.caseops.mobile.PRIVACY_POLICY_SHA256"
      android:value="{policy_sha}" />
    <activity android:name=".MainActivity">
      <intent-filter android:autoVerify="{auto_verify}">
        <data android:scheme="https" android:host="caseops.ai" android:path="{callback_path}" />
        <data android:scheme="https" android:host="caseops.ai" android:pathPrefix="{app_prefix}" />
      </intent-filter>
    </activity>
  </application>
</manifest>
"""

    good = tmp_path / "good-manifest.xml"
    good.write_text(_xml(), encoding="utf-8")
    res = mod.verify_merged_release_manifest(
        good,
        expected_package="ai.caseops.mobile",
        expected_version_name="1.7.0",
        expected_version_code=12,
        expected_privacy_url="https://caseops.ai/privacy",
        expected_privacy_version="2026-11-23",
        expected_privacy_sha256=policy_sha,
    )
    assert res["targetSdk"] == 36
    assert res["nativeCallbackVerified"] is True
    assert res["appDeepLinkVerified"] is True

    ad_id_perm = '<uses-permission android:name="com.google.android.gms.permission.AD_ID" />'
    for label, kwargs, err in [
        ("debuggable", {"debuggable": "true"}, "STORE_AAB_DEBUGGABLE_FORBIDDEN"),
        ("cleartext", {"cleartext": "true"}, "STORE_AAB_CLEARTEXT_FORBIDDEN"),
        ("backup", {"backup": "true"}, "STORE_AAB_BACKUP_FORBIDDEN"),
        ("ad_id", {"extra_perm": ad_id_perm}, "STORE_AAB_FORBIDDEN_PERMISSIONS"),
        ("callback", {"callback_path": "/wrong"}, "STORE_AAB_NATIVE_CALLBACK_LINK_MISSING"),
        ("app_link", {"app_prefix": "/other/"}, "STORE_AAB_APP_DEEP_LINK_MISSING"),
        ("no_autoverify", {"auto_verify": "false"}, "STORE_AAB_NATIVE_CALLBACK_LINK_MISSING"),
    ]:
        bad = tmp_path / f"bad-{label}.xml"
        bad.write_text(_xml(**kwargs), encoding="utf-8")
        with pytest.raises(mod.ReleasePipelineError, match=err):
            mod.verify_merged_release_manifest(
                bad,
                expected_package="ai.caseops.mobile",
                expected_version_name="1.7.0",
                expected_version_code=12,
                expected_privacy_url="https://caseops.ai/privacy",
                expected_privacy_version="2026-11-23",
                expected_privacy_sha256=policy_sha,
            )


def test_upload_and_verify_play_commits_and_verifies_readback_or_deletes_on_mismatch(
    tmp_path: Path,
) -> None:
    mod = _load_play_module()
    aab = tmp_path / "app-release.aab"
    aab.write_bytes(b"synthetic-aab-payload")
    aab_sha = mod.sha256_file(aab)

    class _FakePlayClient:
        def __init__(self, *, return_sha: str) -> None:
            self.return_sha = return_sha
            self.edits_created: list[str] = []
            self.edits_deleted: list[str] = []
            self.committed: list[str] = []
            self.track_updates: list[tuple[str, int]] = []

        def create_edit(self) -> str:
            eid = f"edit-{len(self.edits_created) + 1}"
            self.edits_created.append(eid)
            return eid

        def delete_edit(self, edit_id: str) -> None:
            self.edits_deleted.append(edit_id)

        def upload_bundle(self, edit_id: str, aab_path: Path) -> dict[str, Any]:
            return {"versionCode": 12, "sha256": self.return_sha}

        def update_track(
            self,
            edit_id: str,
            track: str,
            *,
            version_code: int,
            release_name: str,
            release_notes: str,
        ) -> dict[str, Any]:
            self.track_updates.append((track, version_code))
            return {}

        def commit_edit(self, edit_id: str) -> dict[str, Any]:
            self.committed.append(edit_id)
            return {}

        def list_tracks(self, edit_id: str) -> list[dict[str, Any]]:
            return [
                {
                    "track": "internal",
                    "releases": [{"versionCodes": ["12"], "status": "completed"}],
                }
            ]

        def list_bundles(self, edit_id: str) -> list[dict[str, Any]]:
            return [{"versionCode": 12, "sha256": self.return_sha}]

    ok_client = _FakePlayClient(return_sha=aab_sha)
    res = mod.upload_and_verify_play(
        ok_client,
        aab_path=aab,
        aab_sha256=aab_sha,
        version_name="1.7.0",
        version_code=12,
        track="internal",
        release_notes="Option A internal QA build",
    )
    assert res["uploaded"] is True
    assert res["playSha256Verified"] is True
    assert res["playTrackReadbackVerified"] is True
    assert ok_client.committed == ["edit-1"]
    assert ok_client.edits_deleted == ["edit-2"]  # readback edit deleted

    bad_client = _FakePlayClient(return_sha="0" * 64)
    with pytest.raises(mod.ReleasePipelineError, match="PLAY_UPLOAD_SHA256_MISMATCH"):
        mod.upload_and_verify_play(
            bad_client,
            aab_path=aab,
            aab_sha256=aab_sha,
            version_name="1.7.0",
            version_code=12,
            track="internal",
            release_notes="Option A internal QA build",
        )
    assert bad_client.committed == []
    assert bad_client.edits_deleted == ["edit-1"]


def test_production_track_and_dirty_upload_guards() -> None:
    mod = _load_play_module()
    with pytest.raises(mod.ReleasePipelineError, match="PRODUCTION_TRACK_REQUIRES_EXPLICIT_OPT_IN"):
        mod.run_pipeline(
            mod.parse_args(
                [
                    "--expected-sha",
                    "a" * 40,
                    "--version-name",
                    "1.7.0",
                    "--track",
                    "production",
                    "--receipt-out",
                    "/tmp/caseops-test-receipt.json",
                ]
            )
        )
    with pytest.raises(mod.ReleasePipelineError, match="DIRTY_TREE_FORBIDDEN_FOR_UPLOAD"):
        mod.run_pipeline(
            mod.parse_args(
                [
                    "--expected-sha",
                    "a" * 40,
                    "--version-name",
                    "1.7.0",
                    "--allow-dirty",
                    "--receipt-out",
                    "/tmp/caseops-test-receipt.json",
                ]
            )
        )


def test_decode_keystore_base64_accepts_wrapped_lines_and_rejects_corrupt_input() -> None:
    mod = _load_play_module()
    assert mod.decode_keystore_base64("aGVs\nbG8=\n") == b"hello"
    with pytest.raises(mod.ReleasePipelineError, match="INVALID_PLAY_KEYSTORE_BASE64"):
        mod.decode_keystore_base64("not!valid!base64")
    for url in mod.ALLOWED_MAVEN_CENTRAL_MIRRORS:
        assert url.startswith("https://maven-central")
        assert url.endswith(".storage-download.googleapis.com/maven2")


