#!/usr/bin/env python3
"""Canonical signed Android AAB build, postflight verifier, and Google Play uploader.

Security & fail-closed contract:
- Requires exact 40-character lowercase git SHA matching HEAD on a clean tree
  (unless --allow-dirty is explicitly passed for local dry-run debugging).
- Reuses apps/mobile/app.config.ts production plugins with committed
  apps/web/native-links/production.json and apps/mobile/release/privacy-policy.production.json
  plus an immutable store-build descriptor bound to the live Play Store maximum versionCode.
- Materializes signing keystore and service-account PEM key ONLY inside an owned
  0o700 temporary directory outside the repository with 0o600 files; overwrites
  and deletes them in finally even on error.
- Passes keystore passwords to Gradle and jarsigner strictly via process
  environment variables, never CLI arguments, gradle.properties, or logs.
- Enforces full pre-upload AAB postflight before touching Google Play:
  bounded ZIP inspection, 64-bit ELF 16 KB load-segment alignment,
  jarsigner -verify -strict, StoreJarVerifier.java single-signer leaf check,
  and merged release AndroidManifest security/privacy/blocked-permission assertions.
- Defaults strictly to track='internal' and refuses track='production' unless
  --allow-production is explicitly provided.
- Independently verifies Play's returned bundle SHA-256 and performs a fresh
  post-commit readback edit confirming the new versionCode on the target track.
"""

from __future__ import annotations

import argparse
import base64
import contextlib
import hashlib
import json
import math
import os
import re
import shutil
import stat
import struct
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[1]
MOBILE_DIR = REPO_ROOT / "apps" / "mobile"
NATIVE_LINKS_FILE = REPO_ROOT / "apps" / "web" / "native-links" / "production.json"
PRIVACY_POLICY_FILE = MOBILE_DIR / "release" / "privacy-policy.production.json"
WEB_PRIVACY_POLICY_TS = REPO_ROOT / "apps" / "web" / "lib" / "privacy-policy.ts"
STORE_JAR_VERIFIER_JAVA = REPO_ROOT / "scripts" / "mobile" / "StoreJarVerifier.java"
ANDROID_NS = "{http://schemas.android.com/apk/res/android}"

PRODUCTION_API_ORIGIN = "https://api.caseops.ai"
PRODUCTION_WEB_ORIGIN = "https://caseops.ai"
DEFAULT_KEY_ALIAS = "caseops-upload"
DEFAULT_ABIS = ("armeabi-v7a", "arm64-v8a")
ALLOWED_NON_PROD_TRACKS = ("internal", "alpha", "beta")
ALL_ALLOWED_TRACKS = (*ALLOWED_NON_PROD_TRACKS, "production")

MAX_AAB_COMPRESSED_BYTES = 512 * 1024 * 1024
MAX_AAB_ENTRIES = 30_000
MAX_AAB_EXPANDED_BYTES = 1024 * 1024 * 1024
MAX_AAB_MEMBER_BYTES = 128 * 1024 * 1024
MIN_TARGET_SDK = 36

FORBIDDEN_PERMISSIONS = frozenset(
    {
        "android.permission.SYSTEM_ALERT_WINDOW",
        "android.permission.READ_MEDIA_IMAGES",
        "android.permission.READ_MEDIA_VIDEO",
        "android.permission.READ_MEDIA_AUDIO",
        "android.permission.READ_MEDIA_VISUAL_USER_SELECTED",
        "android.permission.ACCESS_MEDIA_LOCATION",
        "android.permission.READ_EXTERNAL_STORAGE",
        "android.permission.WRITE_EXTERNAL_STORAGE",
        "android.permission.RECORD_AUDIO",
        "com.google.android.gms.permission.AD_ID",
    }
)

ALLOWED_MAVEN_CENTRAL_MIRRORS = frozenset(
    {
        "https://maven-central.storage-download.googleapis.com/maven2",
        "https://maven-central-eu.storage-download.googleapis.com/maven2",
        "https://maven-central-asia.storage-download.googleapis.com/maven2",
    }
)

SHA40_RE = re.compile(r"^[0-9a-f]{40}$")
SHA64_RE = re.compile(r"^[0-9a-f]{64}$")
SEMVER_RE = re.compile(r"^(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2})$")
ALIAS_RE = re.compile(r"^[A-Za-z0-9._-]{1,100}$")
ABI_RE = re.compile(r"^(armeabi-v7a|arm64-v8a|x86|x86_64)$")

SIGNING_INIT_GRADLE = """// Canonical CaseOps Play release signing injection (env-only secrets).
def mirrorUrl = System.getenv('CASEOPS_ANDROID_MAVEN_CENTRAL_MIRROR')
if (mirrorUrl) {
  def rewriteRepos = { repos ->
    def targetUri = URI.create(mirrorUrl)
    repos.all { repo ->
      if (repo instanceof MavenArtifactRepository && repo.url != null) {
        def s = repo.url.toString()
        if (s.startsWith('https://repo.maven.apache.org/maven2')) {
          repo.url = targetUri
        }
      }
    }
    def mirrorRepo = repos.maven { url = targetUri }
    repos.remove(mirrorRepo)
    repos.addFirst(mirrorRepo)
  }
  gradle.beforeSettings { settings ->
    rewriteRepos(settings.pluginManagement.repositories)
    rewriteRepos(settings.dependencyResolutionManagement.repositories)
  }
  gradle.settingsEvaluated { settings ->
    rewriteRepos(settings.pluginManagement.repositories)
    rewriteRepos(settings.dependencyResolutionManagement.repositories)
  }
  gradle.allprojects { proj ->
    rewriteRepos(proj.buildscript.repositories)
    rewriteRepos(proj.repositories)
  }
}

gradle.beforeProject { p ->
  p.pluginManager.withPlugin('com.android.application') {
    p.extensions.getByName('androidComponents').finalizeDsl { android ->
      if (p.path != ':app') {
        throw new GradleException('EXACT_APP_MODULE_REQUIRED')
      }
      def env = System.getenv()
      [
        'CASEOPS_UPLOAD_KEYSTORE',
        'CASEOPS_UPLOAD_KEY_ALIAS',
        'CASEOPS_UPLOAD_STORE_PASSWORD',
        'CASEOPS_UPLOAD_KEY_PASSWORD',
      ].each { key ->
        if (!env[key]) {
          throw new GradleException('EXPLICIT_UPLOAD_SIGNING_INPUT_REQUIRED')
        }
      }
      def signing = android.signingConfigs.create('caseopsPlayUpload')
      signing.storeFile = p.file(env.CASEOPS_UPLOAD_KEYSTORE)
      signing.storePassword = env.CASEOPS_UPLOAD_STORE_PASSWORD
      signing.keyAlias = env.CASEOPS_UPLOAD_KEY_ALIAS
      signing.keyPassword = env.CASEOPS_UPLOAD_KEY_PASSWORD
      def release = android.buildTypes.getByName('release')
      release.signingConfig = signing
      release.debuggable = false
      release.minifyEnabled = true
      release.shrinkResources = true
      release.ndk.debugSymbolLevel = 'SYMBOL_TABLE'
    }
  }
}
"""


class ReleasePipelineError(RuntimeError):
    """Fail-closed pipeline error with sanitized code (never contains secrets)."""


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        while True:
            chunk = fh.read(65536)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def write_private_file(path: Path, data: bytes) -> None:
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0)
    fd = os.open(str(path), flags, 0o600)
    try:
        view = memoryview(data)
        offset = 0
        while offset < len(view):
            written = os.write(fd, view[offset:])
            if written <= 0:
                raise ReleasePipelineError("PRIVATE_WRITE_NO_PROGRESS")
            offset += written
        os.fsync(fd)
    finally:
        os.close(fd)


def secure_delete_file(path: Path) -> None:
    if not path.exists() or path.is_symlink():
        return
    with contextlib.suppress(OSError):
        size = path.stat().st_size
        if size > 0:
            with path.open("r+b", buffering=0) as fh:
                remaining = size
                zero = b"\x00" * min(65536, size)
                while remaining > 0:
                    step = min(len(zero), remaining)
                    fh.write(zero[:step])
                    remaining -= step
                fh.flush()
                os.fsync(fh.fileno())
    with contextlib.suppress(OSError):
        path.unlink(missing_ok=True)


def ensure_outside_repo(target: Path, repo_root: Path = REPO_ROOT) -> Path:
    if not target.is_absolute():
        raise ReleasePipelineError("ABSOLUTE_OUTPUT_PATH_REQUIRED")
    resolved_repo = repo_root.resolve()
    ancestor = target
    while not ancestor.exists():
        if ancestor.parent == ancestor:
            break
        ancestor = ancestor.parent
    resolved_target = (ancestor.resolve() / target.relative_to(ancestor)).resolve()
    if resolved_target == resolved_repo or resolved_repo in resolved_target.parents:
        raise ReleasePipelineError("OUTPUT_PATH_MUST_BE_OUTSIDE_REPO")
    return resolved_target


def validate_git_state(
    repo_root: Path,
    expected_sha: str,
    *,
    allow_dirty: bool = False,
) -> str:
    if not SHA40_RE.fullmatch(expected_sha):
        raise ReleasePipelineError("EXPECTED_SHA_40_HEX_REQUIRED")
    head = subprocess.run(
        ["git", "-C", str(repo_root), "rev-parse", "HEAD"],
        capture_output=True,
        text=True,
        check=False,
    )
    if head.returncode != 0:
        raise ReleasePipelineError("GIT_HEAD_UNAVAILABLE")
    actual_sha = head.stdout.strip()
    if actual_sha != expected_sha:
        raise ReleasePipelineError(
            f"EXPECTED_SHA_MISMATCH: head={actual_sha} expected={expected_sha}"
        )
    if not allow_dirty:
        status = subprocess.run(
            ["git", "-C", str(repo_root), "status", "--porcelain", "--untracked-files=all"],
            capture_output=True,
            text=True,
            check=False,
        )
        if status.returncode != 0 or status.stdout.strip():
            raise ReleasePipelineError("DIRTY_GIT_WORKTREE_REFUSED")
    return actual_sha


def validate_release_inputs(
    *,
    native_links_path: Path = NATIVE_LINKS_FILE,
    privacy_policy_path: Path = PRIVACY_POLICY_FILE,
    web_privacy_ts_path: Path = WEB_PRIVACY_POLICY_TS,
) -> dict[str, Any]:
    if not native_links_path.is_file() or native_links_path.is_symlink():
        raise ReleasePipelineError("NATIVE_LINK_CONFIG_MISSING")
    if not privacy_policy_path.is_file() or privacy_policy_path.is_symlink():
        raise ReleasePipelineError("PRIVACY_POLICY_DESCRIPTOR_MISSING")

    links_bytes = native_links_path.read_bytes()
    links_sha = sha256_bytes(links_bytes)
    links = json.loads(links_bytes.decode("utf-8"))
    if (
        links.get("schemaVersion") != 1
        or links.get("kind") != "caseops-native-links"
        or links.get("syntheticDataOnly") is not False
    ):
        raise ReleasePipelineError("NATIVE_LINK_CONFIG_INVALID")
    android = links.get("android") or {}
    package_name = android.get("packageName")
    cert_digests = android.get("signingCertificateSha256")
    if not isinstance(package_name, str) or not package_name:
        raise ReleasePipelineError("ANDROID_PACKAGE_NAME_REQUIRED")
    if (
        not isinstance(cert_digests, list)
        or not cert_digests
        or not all(isinstance(d, str) and SHA64_RE.fullmatch(d) for d in cert_digests)
    ):
        raise ReleasePipelineError("ANDROID_SIGNING_CERT_LIST_INVALID")

    policy_bytes = privacy_policy_path.read_bytes()
    policy_sha = sha256_bytes(policy_bytes)
    policy = json.loads(policy_bytes.decode("utf-8"))
    if (
        policy.get("schemaVersion") != 1
        or policy.get("kind") != "caseops-mobile-privacy-policy"
        or policy.get("nativeLinkConfigSha256") != links_sha
    ):
        raise ReleasePipelineError("PRIVACY_POLICY_DESCRIPTOR_MISMATCH")

    if web_privacy_ts_path.is_file():
        web_ts = web_privacy_ts_path.read_text(encoding="utf-8")
        url_match = re.search(r'"canonicalUrl"\s*:\s*"([^"]+)"', web_ts)
        ver_match = re.search(r'"version"\s*:\s*"([^"]+)"', web_ts)
        if not url_match or url_match.group(1) != policy.get("url"):
            raise ReleasePipelineError("PRIVACY_POLICY_URL_DRIFT_FROM_WEB")
        if not ver_match or ver_match.group(1) != policy.get("version"):
            raise ReleasePipelineError("PRIVACY_POLICY_VERSION_DRIFT_FROM_WEB")

    return {
        "packageName": package_name,
        "redirectUri": links["redirectUri"],
        "allowedCertSha256": list(cert_digests),
        "nativeLinksPath": str(native_links_path.resolve()),
        "nativeLinksSha256": links_sha,
        "privacyPolicyPath": str(privacy_policy_path.resolve()),
        "privacyPolicySha256": policy_sha,
        "privacyPolicyUrl": policy["url"],
        "privacyPolicyVersion": policy["version"],
    }


def parse_abis(raw: str) -> list[str]:
    abis = [part.strip() for part in raw.split(",") if part.strip()]
    if not abis or not all(ABI_RE.fullmatch(abi) for abi in abis):
        raise ReleasePipelineError("INVALID_ANDROID_ABIS")
    unique = list(dict.fromkeys(abis))
    if "arm64-v8a" not in unique:
        raise ReleasePipelineError("ARM64_V8A_ABI_REQUIRED")
    return unique


def inspect_keystore_public_identity(
    keystore_path: Path,
    key_alias: str,
    store_password: str,
) -> str:
    if not ALIAS_RE.fullmatch(key_alias):
        raise ReleasePipelineError("INVALID_UPLOAD_KEY_ALIAS")
    env = dict(os.environ)
    env["CASEOPS_KEYTOOL_STOREPASS"] = store_password
    proc = subprocess.run(
        [
            "keytool",
            "-list",
            "-v",
            "-keystore",
            str(keystore_path),
            "-alias",
            key_alias,
            "-storepass:env",
            "CASEOPS_KEYTOOL_STOREPASS",
        ],
        capture_output=True,
        text=True,
        env=env,
        check=False,
    )
    if proc.returncode != 0:
        raise ReleasePipelineError("UPLOAD_KEYSTORE_INSPECTION_FAILED")
    stdout = proc.stdout
    if "Entry type: PrivateKeyEntry" not in stdout:
        raise ReleasePipelineError("UPLOAD_KEY_PRIVATE_ENTRY_REQUIRED")
    match = re.search(r"SHA256:\s*([0-9A-Fa-f:]{95})", stdout)
    if not match:
        raise ReleasePipelineError("UPLOAD_CERT_SHA256_NOT_FOUND")
    return match.group(1).replace(":", "").lower()


def mint_google_oauth_token(
    service_account: dict[str, Any],
    private_dir: Path,
    *,
    scope: str = "https://www.googleapis.com/auth/androidpublisher",
) -> str:
    client_email = service_account.get("client_email")
    private_key = service_account.get("private_key")
    token_uri = service_account.get("token_uri", "https://oauth2.googleapis.com/token")
    if (
        service_account.get("type") != "service_account"
        or not isinstance(client_email, str)
        or not client_email
        or not isinstance(private_key, str)
        or "PRIVATE KEY" not in private_key
        or not isinstance(token_uri, str)
        or not token_uri.startswith("https://")
    ):
        raise ReleasePipelineError("INVALID_GOOGLE_PLAY_SERVICE_ACCOUNT")

    now = int(time.time())
    header = (
        base64.urlsafe_b64encode(
            json.dumps({"alg": "RS256", "typ": "JWT"}, separators=(",", ":")).encode("utf-8")
        )
        .rstrip(b"=")
    )
    claims = (
        base64.urlsafe_b64encode(
            json.dumps(
                {
                    "iss": client_email,
                    "scope": scope,
                    "aud": token_uri,
                    "iat": now,
                    "exp": now + 300,
                },
                separators=(",", ":"),
            ).encode("utf-8")
        )
        .rstrip(b"=")
    )
    signing_input = header + b"." + claims

    pem_path = private_dir / f"sa-{os.getpid()}-{time.time_ns()}.pem"
    try:
        write_private_file(pem_path, private_key.encode("utf-8"))
        proc = subprocess.run(
            ["openssl", "dgst", "-sha256", "-sign", str(pem_path)],
            input=signing_input,
            capture_output=True,
            check=False,
        )
        if proc.returncode != 0 or not proc.stdout:
            raise ReleasePipelineError("GOOGLE_OAUTH_JWT_SIGN_FAILED")
        signature = base64.urlsafe_b64encode(proc.stdout).rstrip(b"=")
    finally:
        secure_delete_file(pem_path)

    assertion = (signing_input + b"." + signature).decode("ascii")
    body = urllib.parse.urlencode(
        {
            "grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer",
            "assertion": assertion,
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        token_uri,
        data=body,
        method="POST",
        headers={"Content-Type": "application/x-www-form-urlencoded"},
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        raise ReleasePipelineError(f"GOOGLE_OAUTH_TOKEN_HTTP_{exc.code}") from None
    except Exception:
        raise ReleasePipelineError("GOOGLE_OAUTH_TOKEN_FAILED") from None
    token = payload.get("access_token")
    if not isinstance(token, str) or not token:
        raise ReleasePipelineError("GOOGLE_OAUTH_ACCESS_TOKEN_MISSING")
    return token


class PlayApiClient:
    """Minimal zero-dependency Google Play Android Publisher v3 client."""

    def __init__(self, package_name: str, access_token: str) -> None:
        self.package_name = package_name
        self._token = access_token
        self._api_base = (
            f"https://androidpublisher.googleapis.com/androidpublisher/v3/applications/{package_name}"
        )
        self._upload_base = (
            f"https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications/{package_name}"
        )

    def _json_request(
        self,
        method: str,
        url: str,
        payload: dict[str, Any] | None = None,
        *,
        timeout: int = 60,
    ) -> dict[str, Any]:
        data = None if payload is None else json.dumps(payload).encode("utf-8")
        headers = {"Authorization": f"Bearer {self._token}"}
        if data is not None:
            headers["Content-Type"] = "application/json; charset=utf-8"
        req = urllib.request.Request(url, data=data, method=method, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                raw = resp.read()
                if not raw:
                    return {}
                return json.loads(raw.decode("utf-8"))
        except urllib.error.HTTPError as exc:
            detail = ""
            with contextlib.suppress(Exception):
                err_json = json.loads(exc.read().decode("utf-8"))
                msg = err_json.get("error", {}).get("message", "")
                if isinstance(msg, str):
                    detail = re.sub(r"[\r\n]+", " ", msg)[:200]
            raise ReleasePipelineError(f"PLAY_API_HTTP_{exc.code}: {detail}") from None

    def create_edit(self) -> str:
        res = self._json_request("POST", f"{self._api_base}/edits", {})
        edit_id = res.get("id")
        if not isinstance(edit_id, str) or not edit_id:
            raise ReleasePipelineError("PLAY_EDIT_ID_MISSING")
        return edit_id

    def delete_edit(self, edit_id: str) -> None:
        with contextlib.suppress(ReleasePipelineError):
            self._json_request("DELETE", f"{self._api_base}/edits/{edit_id}", None)

    def list_tracks(self, edit_id: str) -> list[dict[str, Any]]:
        res = self._json_request("GET", f"{self._api_base}/edits/{edit_id}/tracks")
        tracks = res.get("tracks", [])
        return tracks if isinstance(tracks, list) else []

    def list_bundles(self, edit_id: str) -> list[dict[str, Any]]:
        res = self._json_request("GET", f"{self._api_base}/edits/{edit_id}/bundles")
        bundles = res.get("bundles", [])
        return bundles if isinstance(bundles, list) else []

    def upload_bundle(self, edit_id: str, aab_path: Path) -> dict[str, Any]:
        aab_bytes = aab_path.read_bytes()
        url = f"{self._upload_base}/edits/{edit_id}/bundles?uploadType=media"
        req = urllib.request.Request(
            url,
            data=aab_bytes,
            method="POST",
            headers={
                "Authorization": f"Bearer {self._token}",
                "Content-Type": "application/octet-stream",
                "Content-Length": str(len(aab_bytes)),
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=300) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            detail = ""
            with contextlib.suppress(Exception):
                err_json = json.loads(exc.read().decode("utf-8"))
                msg = err_json.get("error", {}).get("message", "")
                if isinstance(msg, str):
                    detail = re.sub(r"[\r\n]+", " ", msg)[:200]
            raise ReleasePipelineError(f"PLAY_UPLOAD_HTTP_{exc.code}: {detail}") from None

    def update_track(
        self,
        edit_id: str,
        track: str,
        *,
        version_code: int,
        release_name: str,
        release_notes: str,
    ) -> dict[str, Any]:
        body: dict[str, Any] = {
            "track": track,
            "releases": [
                {
                    "name": release_name,
                    "versionCodes": [str(version_code)],
                    "status": "completed",
                    "releaseNotes": [{"language": "en-US", "text": release_notes}],
                }
            ],
        }
        return self._json_request("PUT", f"{self._api_base}/edits/{edit_id}/tracks/{track}", body)

    def commit_edit(self, edit_id: str) -> dict[str, Any]:
        return self._json_request("POST", f"{self._api_base}/edits/{edit_id}:commit", {})


def read_play_store_state(client: PlayApiClient) -> dict[str, Any]:
    edit_id = client.create_edit()
    try:
        tracks = client.list_tracks(edit_id)
        bundles = client.list_bundles(edit_id)
    finally:
        client.delete_edit(edit_id)

    codes: set[int] = set()
    for b in bundles:
        vc = b.get("versionCode")
        if isinstance(vc, int) and vc > 0:
            codes.add(vc)
    for t in tracks:
        for rel in t.get("releases") or []:
            for vc_raw in rel.get("versionCodes") or []:
                if isinstance(vc_raw, (int, str)) and str(vc_raw).isdigit():
                    codes.add(int(vc_raw))

    return {
        "maxVersionCode": max(codes) if codes else 0,
        "bundleCount": len(bundles),
        "tracks": tracks,
        "bundles": bundles,
    }


def resolve_version_code(requested: str, play_max: int) -> int:
    if requested == "auto":
        return play_max + 1
    if not re.fullmatch(r"[1-9][0-9]{0,9}", requested):
        raise ReleasePipelineError("INVALID_VERSION_CODE")
    value = int(requested)
    if value > 2_100_000_000:
        raise ReleasePipelineError("VERSION_CODE_OUT_OF_RANGE")
    if value <= play_max:
        raise ReleasePipelineError(
            f"VERSION_CODE_NOT_MONOTONIC: requested={value} play_max={play_max}"
        )
    return value


def verify_elf_load_alignments(elf_bytes: bytes, abi: str) -> list[int]:
    if len(elf_bytes) < 52 or elf_bytes[:4] != b"\x7fELF":
        raise ReleasePipelineError("STORE_ELF_HEADER_REFUSED")
    elf_class = elf_bytes[4]
    endian = elf_bytes[5]
    if elf_class not in (1, 2) or endian != 1:
        raise ReleasePipelineError("STORE_ELF_HEADER_REFUSED")
    wide = elf_class == 2
    if wide:
        if len(elf_bytes) < 64:
            raise ReleasePipelineError("STORE_ELF_HEADER_REFUSED")
        phoff = struct.unpack_from("<Q", elf_bytes, 32)[0]
        phentsize, phnum = struct.unpack_from("<HH", elf_bytes, 54)
        min_entsize = 56
    else:
        phoff = struct.unpack_from("<I", elf_bytes, 28)[0]
        phentsize, phnum = struct.unpack_from("<HH", elf_bytes, 42)
        min_entsize = 32
    if phoff <= 0 or phnum <= 0 or phnum > 256 or phentsize < min_entsize:
        raise ReleasePipelineError("STORE_ELF_PROGRAM_HEADERS_REFUSED")
    if phoff + phnum * phentsize > len(elf_bytes):
        raise ReleasePipelineError("STORE_ELF_PROGRAM_HEADERS_REFUSED")

    alignments: list[int] = []
    min_align = 16384 if abi in ("arm64-v8a", "x86_64") else 4096
    for i in range(phnum):
        at = phoff + i * phentsize
        p_type = struct.unpack_from("<I", elf_bytes, at)[0]
        if p_type != 1:  # PT_LOAD
            continue
        p_align = struct.unpack_from(
            "<Q" if wide else "<I",
            elf_bytes,
            at + (48 if wide else 28),
        )[0]
        if p_align <= 0 or not math.log2(p_align).is_integer():
            raise ReleasePipelineError("STORE_ELF_ALIGNMENT_REFUSED")
        if p_align < min_align:
            raise ReleasePipelineError(f"STORE_AAB_16K_ABI_REQUIRED: abi={abi} align={p_align}")
        if wide and min_align >= 16384:
            p_offset = struct.unpack_from("<Q", elf_bytes, at + 8)[0]
            p_vaddr = struct.unpack_from("<Q", elf_bytes, at + 16)[0]
            if (p_offset % 16384) != (p_vaddr % 16384):
                raise ReleasePipelineError(f"STORE_AAB_16K_ABI_OFFSET_MISMATCH: abi={abi}")
        alignments.append(p_align)

    if not alignments:
        raise ReleasePipelineError("STORE_ELF_LOAD_REQUIRED")
    return alignments


def inspect_aab_zip_and_native_libs(
    aab_path: Path,
    expected_abis: list[str],
) -> dict[str, Any]:
    size = aab_path.stat().st_size
    if size < 22 or size > MAX_AAB_COMPRESSED_BYTES:
        raise ReleasePipelineError("STORE_ZIP_BOUND")
    seen: set[str] = set()
    expanded = 0
    native_libs: dict[str, int] = {}
    has_base_manifest = False

    with zipfile.ZipFile(aab_path, "r") as zf:
        infos = zf.infolist()
        if not infos or len(infos) > MAX_AAB_ENTRIES:
            raise ReleasePipelineError("STORE_ZIP_DIRECTORY_REFUSED")
        for info in infos:
            name = info.filename
            if (
                not name
                or len(name.encode("utf-8")) > 1024
                or name.startswith("/")
                or "\\" in name
                or "\x00" in name
                or any(part in ("", ".", "..") for part in name.rstrip("/").split("/"))
            ):
                raise ReleasePipelineError("STORE_ZIP_PATH_REFUSED")
            if name in seen:
                raise ReleasePipelineError("STORE_ZIP_DUPLICATE_REFUSED")
            seen.add(name)
            if info.flag_bits & 0x1:
                raise ReleasePipelineError("STORE_ZIP_ENCRYPTED_REFUSED")
            mode = (info.external_attr >> 16) & 0o170000
            if mode == stat.S_IFLNK:
                raise ReleasePipelineError("STORE_ZIP_SYMLINK_REFUSED")
            if info.file_size > MAX_AAB_MEMBER_BYTES:
                raise ReleasePipelineError("STORE_ZIP_MEMBER_REFUSED")
            expanded += info.file_size
            if expanded > MAX_AAB_EXPANDED_BYTES:
                raise ReleasePipelineError("STORE_ZIP_EXPANDED_BOUND")
            if name == "base/manifest/AndroidManifest.xml":
                has_base_manifest = True
            match = re.fullmatch(r"base/lib/([^/]+)/[^/]+\.so", name)
            if match:
                abi = match.group(1)
                so_bytes = zf.read(info)
                verify_elf_load_alignments(so_bytes, abi)
                native_libs[abi] = native_libs.get(abi, 0) + 1

    if not has_base_manifest:
        raise ReleasePipelineError("STORE_AAB_BASE_MANIFEST_MISSING")
    observed_abis = sorted(native_libs.keys())
    if observed_abis != sorted(expected_abis):
        raise ReleasePipelineError(
            f"STORE_AAB_ABI_MISMATCH: observed={observed_abis} expected={sorted(expected_abis)}"
        )
    return {
        "aabBytes": size,
        "zipEntryCount": len(seen),
        "expandedBytes": expanded,
        "nativeLibraryCounts": native_libs,
    }


def verify_merged_release_manifest(
    manifest_path: Path,
    *,
    expected_package: str,
    expected_version_name: str,
    expected_version_code: int,
    expected_privacy_url: str,
    expected_privacy_version: str,
    expected_privacy_sha256: str,
    expected_callback_host: str = "caseops.ai",
) -> dict[str, Any]:
    if not manifest_path.is_file():
        raise ReleasePipelineError("MERGED_RELEASE_MANIFEST_MISSING")
    root = ET.fromstring(manifest_path.read_text(encoding="utf-8"))
    package = root.attrib.get("package")
    version_name = root.attrib.get(f"{ANDROID_NS}versionName")
    version_code_raw = root.attrib.get(f"{ANDROID_NS}versionCode")
    if package != expected_package:
        raise ReleasePipelineError(f"STORE_AAB_ID_MISMATCH: {package}")
    if version_name != expected_version_name:
        raise ReleasePipelineError(f"STORE_AAB_VERSION_MISMATCH: {version_name}")
    if version_code_raw != str(expected_version_code):
        raise ReleasePipelineError(f"STORE_AAB_VERSION_CODE_MISMATCH: {version_code_raw}")

    uses_sdk = root.find("uses-sdk")
    target_sdk_raw = (
        uses_sdk.attrib.get(f"{ANDROID_NS}targetSdkVersion") if uses_sdk is not None else None
    )
    if not target_sdk_raw or not target_sdk_raw.isdigit() or int(target_sdk_raw) < MIN_TARGET_SDK:
        raise ReleasePipelineError(f"STORE_AAB_TARGET_REQUIRED: {target_sdk_raw}")

    app = root.find("application")
    if app is None:
        raise ReleasePipelineError("STORE_AAB_APPLICATION_MISSING")
    if app.attrib.get(f"{ANDROID_NS}debuggable") == "true":
        raise ReleasePipelineError("STORE_AAB_DEBUGGABLE_FORBIDDEN")
    if app.attrib.get(f"{ANDROID_NS}usesCleartextTraffic") != "false":
        raise ReleasePipelineError("STORE_AAB_CLEARTEXT_FORBIDDEN")
    if app.attrib.get(f"{ANDROID_NS}allowBackup") != "false":
        raise ReleasePipelineError("STORE_AAB_BACKUP_FORBIDDEN")
    if app.attrib.get(f"{ANDROID_NS}networkSecurityConfig"):
        raise ReleasePipelineError("STORE_AAB_CUSTOM_NETWORK_POLICY_UNREVIEWED")

    meta: dict[str, str] = {}
    for elem in app.findall("meta-data"):
        name = elem.attrib.get(f"{ANDROID_NS}name")
        value = elem.attrib.get(f"{ANDROID_NS}value")
        if name and value is not None:
            meta[name] = value

    if (
        meta.get("ai.caseops.mobile.PRIVACY_POLICY_URL") != expected_privacy_url
        or meta.get("ai.caseops.mobile.PRIVACY_POLICY_VERSION") != expected_privacy_version
        or meta.get("ai.caseops.mobile.PRIVACY_POLICY_SHA256") != expected_privacy_sha256
    ):
        raise ReleasePipelineError("STORE_AAB_PRIVACY_POLICY_MISMATCH")

    permissions = {
        elem.attrib.get(f"{ANDROID_NS}name", "")
        for elem in root.findall("uses-permission")
    }
    forbidden_present = sorted(permissions & FORBIDDEN_PERMISSIONS)
    if forbidden_present:
        raise ReleasePipelineError(
            f"STORE_AAB_FORBIDDEN_PERMISSIONS: {','.join(forbidden_present)}"
        )

    has_callback_link = False
    has_app_link = False
    for activity in app.findall("activity"):
        for intent in activity.findall("intent-filter"):
            auto_verify = (intent.attrib.get(f"{ANDROID_NS}autoVerify") or "").lower() == "true"
            if not auto_verify:
                continue
            for data_elem in intent.findall("data"):
                scheme = data_elem.attrib.get(f"{ANDROID_NS}scheme")
                host = data_elem.attrib.get(f"{ANDROID_NS}host")
                path_val = data_elem.attrib.get(f"{ANDROID_NS}path") or data_elem.attrib.get(
                    f"{ANDROID_NS}pathPrefix"
                )
                if scheme == "https" and host == expected_callback_host:
                    if path_val == "/native/oauth/callback":
                        has_callback_link = True
                    elif path_val == "/app/":
                        has_app_link = True
    if not has_callback_link:
        raise ReleasePipelineError("STORE_AAB_NATIVE_CALLBACK_LINK_MISSING")
    if not has_app_link:
        raise ReleasePipelineError("STORE_AAB_APP_DEEP_LINK_MISSING")

    return {
        "packageName": package,
        "versionName": version_name,
        "versionCode": int(version_code_raw),
        "targetSdk": int(target_sdk_raw),
        "permissionCount": len(permissions),
        "nativeCallbackVerified": True,
        "appDeepLinkVerified": True,
    }


def verify_aab_signature(
    aab_path: Path,
    keystore_path: Path,
    key_alias: str,
    store_password: str,
    expected_cert_sha256: str,
) -> dict[str, Any]:
    env = dict(os.environ)
    env["CASEOPS_UPLOAD_STORE_PASSWORD"] = store_password
    js = subprocess.run(
        [
            "jarsigner",
            "-verify",
            "-strict",
            "-keystore",
            str(keystore_path),
            "-storepass:env",
            "CASEOPS_UPLOAD_STORE_PASSWORD",
            str(aab_path),
            key_alias,
        ],
        capture_output=True,
        text=True,
        env=env,
        check=False,
    )
    if js.returncode != 0 or "jar verified." not in js.stdout:
        raise ReleasePipelineError("STORE_AAB_JAR_SIGNATURE_REFUSED")

    verifier = subprocess.run(
        [
            "java",
            str(STORE_JAR_VERIFIER_JAVA),
            str(aab_path),
            expected_cert_sha256,
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    if verifier.returncode != 0:
        raise ReleasePipelineError("STORE_AAB_JAR_VERIFIER_REFUSED")
    parsed = json.loads(verifier.stdout.strip())
    if parsed.get("signerCount") != 1 or parsed.get("signedEntries", 0) <= 0:
        raise ReleasePipelineError("STORE_AAB_ONE_SIGNER_REQUIRED")
    return {
        "signerCount": parsed["signerCount"],
        "signedEntries": parsed["signedEntries"],
        "entryCount": parsed["entryCount"],
        "readBytes": parsed["readBytes"],
    }


def detect_jdk_installations() -> list[str]:
    candidates: list[str] = []
    for env_key in (
        "JAVA_HOME",
        "CASEOPS_ANDROID_JDK17_HOME",
        "JAVA_HOME_17_X64",
        "JAVA_HOME_21_X64",
    ):
        val = os.environ.get(env_key)
        if val and Path(val).is_dir():
            candidates.append(str(Path(val).resolve()))
    jvm_dir = Path("/usr/lib/jvm")
    if jvm_dir.is_dir():
        for child in sorted(jvm_dir.iterdir()):
            if child.is_dir() and (child / "bin" / "java").is_file():
                candidates.append(str(child.resolve()))
    return list(dict.fromkeys(candidates))


def write_store_build_descriptors(
    private_dir: Path,
    *,
    package_name: str,
    native_links_sha256: str,
    version_name: str,
    version_code: int,
    baseline_version_code: int,
) -> tuple[Path, str]:
    baseline_path = private_dir / "declared-baseline.json"
    baseline_obj = {
        "schemaVersion": 1,
        "kind": "caseops-declared-store-build-baseline",
        "syntheticDataOnly": False,
        "identities": {
            "iosBundleIdentifier": None,
            "androidPackageName": package_name,
        },
        "marketingVersion": "0.1.0",
        "iosBuildNumber": "0",
        "androidVersionCode": baseline_version_code,
        "scope": "operator-declared-not-store-verified",
    }
    baseline_bytes = (json.dumps(baseline_obj, separators=(",", ":")) + "\n").encode("utf-8")
    write_private_file(baseline_path, baseline_bytes)
    baseline_sha = sha256_bytes(baseline_bytes)

    build_path = private_dir / "store-build.json"
    build_obj = {
        "schemaVersion": 1,
        "kind": "caseops-store-build",
        "syntheticDataOnly": False,
        "nativeLinkConfigSha256": native_links_sha256,
        "identities": {
            "iosBundleIdentifier": None,
            "androidPackageName": package_name,
        },
        "version": version_name,
        "iosBuildNumber": "1",
        "androidVersionCode": version_code,
        "baseline": {
            "path": str(baseline_path.resolve()),
            "sha256": baseline_sha,
        },
    }
    build_bytes = (json.dumps(build_obj, separators=(",", ":")) + "\n").encode("utf-8")
    write_private_file(build_path, build_bytes)
    return build_path, sha256_bytes(build_bytes)


def build_signed_aab(
    *,
    release_sha: str,
    release_inputs: dict[str, Any],
    store_build_path: Path,
    store_build_sha: str,
    keystore_path: Path,
    key_alias: str,
    store_password: str,
    key_password: str,
    abis: list[str],
    private_dir: Path,
    gradle_user_home: Path | None,
) -> tuple[Path, Path]:
    android_home = os.environ.get("ANDROID_HOME") or os.environ.get("ANDROID_SDK_ROOT")
    if not android_home or not Path(android_home).is_dir():
        raise ReleasePipelineError("ANDROID_SDK_HOME_REQUIRED")

    base_env = dict(os.environ)
    base_env.update(
        {
            "NODE_ENV": "production",
            "__EXPO_CONFIG_MODE": "production",
            "EXPO_NO_DOTENV": "1",
            "EXPO_NO_TELEMETRY": "1",
            "CI": "1",
            "CASEOPS_NATIVE_LINK_CONFIG_FILE": release_inputs["nativeLinksPath"],
            "CASEOPS_NATIVE_LINK_CONFIG_SHA256": release_inputs["nativeLinksSha256"],
            "CASEOPS_MOBILE_PRIVACY_POLICY_FILE": release_inputs["privacyPolicyPath"],
            "CASEOPS_MOBILE_PRIVACY_POLICY_SHA256": release_inputs["privacyPolicySha256"],
            "CASEOPS_STORE_BUILD_FILE": str(store_build_path.resolve()),
            "CASEOPS_STORE_BUILD_SHA256": store_build_sha,
            "CASEOPS_MOBILE_RELEASE_SHA": release_sha,
            "EXPO_PUBLIC_API_ORIGIN": PRODUCTION_API_ORIGIN,
            "EXPO_PUBLIC_WEB_ORIGIN": PRODUCTION_WEB_ORIGIN,
            "CASEOPS_MOBILE_AUTOMATED_TEST": "0",
            "ANDROID_HOME": android_home,
            "ANDROID_SDK_ROOT": android_home,
        }
    )
    if gradle_user_home is not None:
        base_env["GRADLE_USER_HOME"] = str(gradle_user_home)

    viewer = subprocess.run(
        ["node", str(REPO_ROOT / "scripts" / "mobile" / "prepare-viewer-assets.mjs"), "--check"],
        cwd=str(REPO_ROOT),
        env=base_env,
        check=False,
    )
    if viewer.returncode != 0:
        raise ReleasePipelineError("VIEWER_ASSETS_CHECK_FAILED")

    prebuild = subprocess.run(
        [
            "node",
            str(MOBILE_DIR / "node_modules" / "expo" / "bin" / "cli"),
            "prebuild",
            "--platform",
            "android",
            "--clean",
            "--no-install",
        ],
        cwd=str(MOBILE_DIR),
        env=base_env,
        check=False,
    )
    if prebuild.returncode != 0:
        raise ReleasePipelineError("EXPO_ANDROID_PREBUILD_FAILED")

    android_dir = MOBILE_DIR / "android"
    init_gradle = private_dir / "play-signing.init.gradle"
    write_private_file(init_gradle, SIGNING_INIT_GRADLE.encode("utf-8"))

    mirror_url = os.environ.get("CASEOPS_ANDROID_MAVEN_CENTRAL_MIRROR", "").strip()
    if mirror_url and mirror_url not in ALLOWED_MAVEN_CENTRAL_MIRRORS:
        raise ReleasePipelineError("UNTRUSTED_MAVEN_CENTRAL_MIRROR")

    gradle_env = dict(base_env)
    gradle_env.update(
        {
            "CASEOPS_UPLOAD_KEYSTORE": str(keystore_path.resolve()),
            "CASEOPS_UPLOAD_KEY_ALIAS": key_alias,
            "CASEOPS_UPLOAD_STORE_PASSWORD": store_password,
            "CASEOPS_UPLOAD_KEY_PASSWORD": key_password,
        }
    )
    if mirror_url:
        gradle_env["CASEOPS_ANDROID_MAVEN_CENTRAL_MIRROR"] = mirror_url
    else:
        gradle_env.pop("CASEOPS_ANDROID_MAVEN_CENTRAL_MIRROR", None)
    max_workers_raw = os.environ.get("CASEOPS_GRADLE_MAX_WORKERS", "").strip()
    if max_workers_raw:
        if not re.fullmatch(r"[1-9][0-9]?", max_workers_raw):
            raise ReleasePipelineError("INVALID_GRADLE_MAX_WORKERS")
        max_workers = max_workers_raw
    else:
        max_workers = str(min(4, os.cpu_count() or 2))
    gradle_env["CMAKE_BUILD_PARALLEL_LEVEL"] = max_workers
    gradle_cmd = [
        "./gradlew",
        ":app:bundleRelease",
        "--no-daemon",
        f"--max-workers={max_workers}",
        "--console=plain",
        "-I",
        str(init_gradle.resolve()),
        f"-PreactNativeArchitectures={','.join(abis)}",
        "-Pandroid.compileSdkVersion=37",
        "-Pandroid.buildToolsVersion=37.0.0",
        "-Pandroid.ndkVersion=27.1.12297006",
        "-Pandroid.cmakeVersion=3.30.5",
        "-Pandroid.builder.sdkDownload=false",
        "-Dorg.gradle.java.installations.auto-download=false",
    ]
    jdk_paths = detect_jdk_installations()
    if jdk_paths:
        gradle_cmd.append(f"-Dorg.gradle.java.installations.paths={','.join(jdk_paths)}")

    gradle = subprocess.run(
        gradle_cmd,
        cwd=str(android_dir),
        env=gradle_env,
        check=False,
    )
    if gradle.returncode != 0:
        raise ReleasePipelineError("GRADLE_BUNDLE_RELEASE_FAILED")

    aab_source = (
        android_dir / "app" / "build" / "outputs" / "bundle" / "release" / "app-release.aab"
    )
    manifest_source = (
        android_dir
        / "app"
        / "build"
        / "intermediates"
        / "merged_manifests"
        / "release"
        / "processReleaseManifest"
        / "AndroidManifest.xml"
    )
    if not aab_source.is_file():
        raise ReleasePipelineError("RELEASE_AAB_OUTPUT_MISSING")
    if not manifest_source.is_file():
        raise ReleasePipelineError("MERGED_RELEASE_MANIFEST_MISSING")

    aab_copy = private_dir / "app-release.aab"
    manifest_copy = private_dir / "merged-release-AndroidManifest.xml"
    shutil.copy2(aab_source, aab_copy)
    shutil.copy2(manifest_source, manifest_copy)
    return aab_copy, manifest_copy


def upload_and_verify_play(
    client: PlayApiClient,
    *,
    aab_path: Path,
    aab_sha256: str,
    version_name: str,
    version_code: int,
    track: str,
    release_notes: str,
) -> dict[str, Any]:
    edit_id = client.create_edit()
    committed = False
    try:
        uploaded = client.upload_bundle(edit_id, aab_path)
        play_vc = uploaded.get("versionCode")
        play_sha256 = str(uploaded.get("sha256", "")).lower()
        if play_vc != version_code:
            raise ReleasePipelineError(
                f"PLAY_UPLOAD_VERSION_CODE_MISMATCH: play={play_vc} local={version_code}"
            )
        if play_sha256 != aab_sha256:
            raise ReleasePipelineError("PLAY_UPLOAD_SHA256_MISMATCH")

        release_name = f"CaseOps {version_name} ({version_code})"
        client.update_track(
            edit_id,
            track,
            version_code=version_code,
            release_name=release_name,
            release_notes=release_notes,
        )
        client.commit_edit(edit_id)
        committed = True
    finally:
        if not committed:
            client.delete_edit(edit_id)

    # Independent fresh readback edit confirming Google Play serves the committed bundle & track.
    readback = read_play_store_state(client)
    bundle_match = any(
        b.get("versionCode") == version_code and str(b.get("sha256", "")).lower() == aab_sha256
        for b in readback["bundles"]
    )
    track_entry = next((t for t in readback["tracks"] if t.get("track") == track), None)
    track_match = bool(
        track_entry
        and any(
            str(version_code) in [str(v) for v in (rel.get("versionCodes") or [])]
            for rel in (track_entry.get("releases") or [])
        )
    )
    if not bundle_match or not track_match:
        raise ReleasePipelineError("PLAY_POST_COMMIT_READBACK_MISMATCH")

    return {
        "uploaded": True,
        "track": track,
        "releaseName": f"CaseOps {version_name} ({version_code})",
        "playBundleSha256": play_sha256,
        "playSha256Verified": True,
        "playTrackReadbackVerified": True,
    }


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Build, verify, and upload signed CaseOps Android AAB to Google Play."
    )
    parser.add_argument(
        "--expected-sha",
        required=True,
        help="Exact 40-char lowercase git commit SHA",
    )
    parser.add_argument("--version-name", required=True, help="Semantic version name, e.g. 1.7.0")
    parser.add_argument(
        "--version-code",
        default="auto",
        help="Positive integer versionCode > Play max, or 'auto' (Play max + 1)",
    )
    parser.add_argument(
        "--track",
        default="internal",
        choices=ALL_ALLOWED_TRACKS,
        help="Target Play Console track (default: internal)",
    )
    parser.add_argument(
        "--allow-production",
        action="store_true",
        help="Explicit opt-in required if --track=production is ever specified",
    )
    parser.add_argument(
        "--release-notes",
        default=(
            "CaseOps Option A simplified interface and navigation update for internal QA testing."
        ),
        help="en-US release notes (max 500 characters)",
    )
    parser.add_argument(
        "--abis",
        default=",".join(DEFAULT_ABIS),
        help="Comma-separated Android ABIs (must include arm64-v8a; default armeabi-v7a,arm64-v8a)",
    )
    parser.add_argument(
        "--receipt-out",
        required=True,
        help="Absolute path OUTSIDE the repository to write the sanitized JSON release receipt",
    )
    parser.add_argument(
        "--aab-out",
        default=None,
        help="Optional absolute path OUTSIDE the repository to retain the signed AAB",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Build and run full postflight without uploading or committing to Google Play",
    )
    parser.add_argument(
        "--allow-dirty",
        action="store_true",
        help="Allow dirty working tree (permitted only together with --dry-run)",
    )
    parser.add_argument(
        "--keep-android-dir",
        action="store_true",
        help="Do not delete generated apps/mobile/android after build (local debugging only)",
    )
    return parser.parse_args(argv)


def decode_keystore_base64(raw: str) -> bytes:
    cleaned = re.sub(r"[ \t\r\n]+", "", raw)
    if not cleaned:
        raise ReleasePipelineError("INVALID_PLAY_KEYSTORE_BASE64")
    try:
        return base64.b64decode(cleaned, validate=True)
    except Exception:
        raise ReleasePipelineError("INVALID_PLAY_KEYSTORE_BASE64") from None


def run_pipeline(args: argparse.Namespace) -> dict[str, Any]:
    if args.track == "production" and not args.allow_production:
        raise ReleasePipelineError("PRODUCTION_TRACK_REQUIRES_EXPLICIT_OPT_IN")
    if args.allow_dirty and not args.dry_run:
        raise ReleasePipelineError("DIRTY_TREE_FORBIDDEN_FOR_UPLOAD")
    if not SEMVER_RE.fullmatch(args.version_name):
        raise ReleasePipelineError("INVALID_VERSION_NAME_SEMVER")
    release_notes = args.release_notes.strip()
    if not release_notes or len(release_notes) > 500:
        raise ReleasePipelineError("INVALID_RELEASE_NOTES_LENGTH")

    abis = parse_abis(args.abis)
    receipt_path = ensure_outside_repo(Path(args.receipt_out))
    aab_out_path = ensure_outside_repo(Path(args.aab_out)) if args.aab_out else None

    release_sha = validate_git_state(REPO_ROOT, args.expected_sha, allow_dirty=args.allow_dirty)
    release_inputs = validate_release_inputs()

    keystore_b64 = os.environ.get("PLAY_UPLOAD_KEYSTORE_BASE64", "")
    store_password = os.environ.get("PLAY_UPLOAD_STORE_PASSWORD", "")
    key_password = os.environ.get("PLAY_UPLOAD_KEY_PASSWORD", "")
    key_alias = os.environ.get("PLAY_UPLOAD_KEY_ALIAS", DEFAULT_KEY_ALIAS)
    sa_raw = os.environ.get("GOOGLE_PLAY_SERVICE_ACCOUNT_JSON", "")

    if not keystore_b64 or not store_password or not key_password:
        raise ReleasePipelineError("MISSING_PLAY_UPLOAD_KEYSTORE_SECRETS")
    if not sa_raw:
        raise ReleasePipelineError("MISSING_GOOGLE_PLAY_SERVICE_ACCOUNT_SECRET")

    private_dir = Path(tempfile.mkdtemp(prefix="caseops-play-release-"))
    os.chmod(private_dir, 0o700)
    keystore_path = private_dir / "upload.jks"
    generated_android_dir = MOBILE_DIR / "android"
    android_existed_before = generated_android_dir.exists()

    try:
        keystore_bytes = decode_keystore_base64(keystore_b64)
        write_private_file(keystore_path, keystore_bytes)

        upload_cert_sha256 = inspect_keystore_public_identity(
            keystore_path, key_alias, store_password
        )
        if upload_cert_sha256 not in release_inputs["allowedCertSha256"]:
            raise ReleasePipelineError("UPLOAD_CERT_NOT_IN_NATIVE_LINKS_ALLOWLIST")

        try:
            sa_info = json.loads(sa_raw)
        except Exception:
            raise ReleasePipelineError("INVALID_GOOGLE_PLAY_SERVICE_ACCOUNT_JSON") from None

        access_token = mint_google_oauth_token(sa_info, private_dir)
        play_client = PlayApiClient(release_inputs["packageName"], access_token)
        play_before = read_play_store_state(play_client)
        target_version_code = resolve_version_code(args.version_code, play_before["maxVersionCode"])

        store_build_path, store_build_sha = write_store_build_descriptors(
            private_dir,
            package_name=release_inputs["packageName"],
            native_links_sha256=release_inputs["nativeLinksSha256"],
            version_name=args.version_name,
            version_code=target_version_code,
            baseline_version_code=play_before["maxVersionCode"],
        )

        gradle_home_env = os.environ.get("GRADLE_USER_HOME")
        gradle_user_home = Path(gradle_home_env) if gradle_home_env else None
        aab_path, merged_manifest_path = build_signed_aab(
            release_sha=release_sha,
            release_inputs=release_inputs,
            store_build_path=store_build_path,
            store_build_sha=store_build_sha,
            keystore_path=keystore_path,
            key_alias=key_alias,
            store_password=store_password,
            key_password=key_password,
            abis=abis,
            private_dir=private_dir,
            gradle_user_home=gradle_user_home,
        )

        aab_sha256 = sha256_file(aab_path)
        zip_report = inspect_aab_zip_and_native_libs(aab_path, abis)
        manifest_report = verify_merged_release_manifest(
            merged_manifest_path,
            expected_package=release_inputs["packageName"],
            expected_version_name=args.version_name,
            expected_version_code=target_version_code,
            expected_privacy_url=release_inputs["privacyPolicyUrl"],
            expected_privacy_version=release_inputs["privacyPolicyVersion"],
            expected_privacy_sha256=release_inputs["privacyPolicySha256"],
        )
        sig_report = verify_aab_signature(
            aab_path,
            keystore_path,
            key_alias,
            store_password,
            upload_cert_sha256,
        )

        if aab_out_path is not None:
            aab_out_path.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(aab_path, aab_out_path)

        if args.dry_run:
            upload_report = {
                "uploaded": False,
                "dryRun": True,
                "track": args.track,
                "playSha256Verified": False,
                "playTrackReadbackVerified": False,
            }
        else:
            upload_report = upload_and_verify_play(
                play_client,
                aab_path=aab_path,
                aab_sha256=aab_sha256,
                version_name=args.version_name,
                version_code=target_version_code,
                track=args.track,
                release_notes=release_notes,
            )

        receipt: dict[str, Any] = {
            "schemaVersion": 1,
            "kind": "caseops-android-play-release-receipt",
            "timestampUtc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "releaseSha": release_sha,
            "packageName": release_inputs["packageName"],
            "versionName": args.version_name,
            "versionCode": target_version_code,
            "priorPlayMaxVersionCode": play_before["maxVersionCode"],
            "abis": abis,
            "uploadKeyAlias": key_alias,
            "uploadCertificateSha256": upload_cert_sha256,
            "nativeLinksSha256": release_inputs["nativeLinksSha256"],
            "privacyPolicy": {
                "url": release_inputs["privacyPolicyUrl"],
                "version": release_inputs["privacyPolicyVersion"],
                "sha256": release_inputs["privacyPolicySha256"],
            },
            "aabSha256": aab_sha256,
            "postflight": {
                **zip_report,
                "manifest": manifest_report,
                "signature": sig_report,
            },
            "play": upload_report,
        }
        receipt_path.parent.mkdir(parents=True, exist_ok=True)
        receipt_path.write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
        return receipt
    finally:
        secure_delete_file(keystore_path)
        shutil.rmtree(private_dir, ignore_errors=True)
        if (
            not args.keep_android_dir
            and not android_existed_before
            and generated_android_dir.exists()
        ):
            shutil.rmtree(generated_android_dir, ignore_errors=True)


def main(argv: list[str] | None = None) -> int:
    try:
        receipt = run_pipeline(parse_args(argv))
        print(json.dumps(receipt, indent=2))
        return 0
    except ReleasePipelineError as exc:
        print(json.dumps({"error": str(exc)}), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
