"""Provision only this task's real Docker fixture; never start Metro or deploy."""

import argparse
from contextlib import ExitStack
from datetime import UTC, date, datetime
import hashlib
import http.client
import json
import os
from pathlib import Path
from platform import machine
import secrets
import re
import socket
import ssl
import stat
import subprocess
import sys
import time
from urllib.request import Request, urlopen

REPO = Path(__file__).resolve().parents[2]
DEFAULT_CACHE = Path.home() / ".cache/caseops-mobile/local-docker-20261025"
PLATFORMS = ("android", "ios")
DEVICE_OUTPUT_LIMIT = 65536
WDA_LOCALE_CONSUMER_BUDGET = {"readBytes": 49152, "metadataObservations": 128, "files": 3, "readAttemptsPerFile": 16}
MARKER = {"X-CaseOps-Automated-Test": "no-paid-providers"}
CORE_SCREEN_READS = frozenset({"GET /api/auth/native/sessions", "GET /api/account/deletion-requests",
                               "GET /api/matter-work-queue", "GET /api/account/workspace-conduct"})
API_PATHS = ["apps/api"]
WEB_PATHS = ["apps/web", "package.json", "package-lock.json", "tests/e2e/support",
             "tests/e2e/ram-2026-11-11-bugs.spec.ts",
             "tests/e2e/ram-2026-10-22-drafting.prod.spec.ts",
             "tests/e2e/drafting-formats20261115.spec.ts",
             "tests/e2e/ram-2026-12-02-assistant-conversations.spec.ts",
             "apps/api/pyproject.toml", "apps/api/uv.lock",
             "apps/api/src/caseops_api/assets/pdf_fonts/OFL-Liberation.txt",
             "apps/api/src/caseops_api/assets/pdf_fonts/OFL-Noto.txt",
             "apps/api/vendor/pdf-fonts-20261104/SOURCE-AND-LICENSE.json",
             "apps/api/vendor/uharfbuzz-0.57.0/LICENSE",
             "apps/api/vendor/uharfbuzz-0.57.0/harfbuzz-COPYING",
             "tests/fixtures/statutes/structured-schedule-api.json",
             "tests/fixtures/node-default-tls-probe.cjs",
             "tests/fixtures/undici-loopback-redirect-probe.cjs",
             "tests/fixtures/node-local-tls-certificates.cjs",
             "tests/fixtures/contract-preview-probe.ts", ".dockerignore", ".gcloudignore",
             "scripts/mobile/npm-tooling.mjs", "scripts/mobile/npm-registry.mjs",
             "apps/mobile/vendor/npm-11.12.1-caseops-security/npm-11.12.1-caseops-security.tgz",
             "apps/mobile/vendor/picomatch-4.0.7-caseops.1/picomatch-4.0.7-caseops.1.tgz", "license-policy", "docs/security"]


def _load_local_transport():
    import hashlib as _hashlib
    import os as _os
    import stat as _stat
    _path = Path(__file__).absolute().with_name("local-transport.py")
    _keys = ("st_dev", "st_ino", "st_mode", "st_uid", "st_gid", "st_nlink", "st_size", "st_mtime_ns", "st_ctime_ns")
    # Windows pathname ctime is creation time; descriptor ctime is change time.
    # Compare their shared creation identity and retain each channel's
    # complete before/after frame, including its own ctime.
    if _os.name == "nt":
        _keys += ("st_birthtime_ns",)
    _frame = lambda value: tuple(getattr(value, key) for key in _keys)
    assert _path.resolve(strict=True) == _path, "Canonical local transport source required"
    def _namespace():
        rows = []
        for parent in _path.parents:
            value = parent.lstat()
            assert len(rows) < 128 and _stat.S_ISDIR(value.st_mode) and not _stat.S_ISLNK(value.st_mode), "Local transport source namespace required"
            rows.append((str(parent), *(getattr(value, key) for key in _keys[:5])))
        return rows
    _parents = _namespace()
    _named = _path.lstat()
    _fd = _os.open(_path, _os.O_RDONLY | getattr(_os, "O_NOFOLLOW", 0) | getattr(_os, "O_NONBLOCK", 0) | getattr(_os, "O_BINARY", 0))
    try:
        _first = _os.fstat(_fd)
        assert _stat.S_ISREG(_first.st_mode) and not _stat.S_ISLNK(_named.st_mode) and _first.st_nlink == 1 and _first.st_uid == Path(__file__).lstat().st_uid, "Local transport source identity required"
        if _os.name == "nt":
            assert _first.st_birthtime_ns > 0, "Windows transport creation identity required"
        assert 0 < _first.st_size <= 16384 and all(getattr(_first, key) == getattr(_named, key) for key in _keys if not (_os.name == "nt" and (key == "st_ctime_ns" or (key == "st_dev" and _named.st_dev == 0)))), "Local transport named descriptor mismatch"
        _data = bytearray()
        while len(_data) <= _first.st_size:
            _part = _os.read(_fd, min(65536, _first.st_size + 1 - len(_data)))
            if not _part:
                break
            _data.extend(_part)
        _raw = bytes(_data)
        assert len(_raw) == _first.st_size and _hashlib.sha256(_raw).hexdigest() == "95180cd961891d9056d2a4d491e9239c6f49d4de2562c35e6d48610d767dd6ae" and _frame(_first) == _frame(_os.fstat(_fd)) and _frame(_named) == _frame(_path.lstat()) and _parents == _namespace(), "Local transport source changed"
    finally:
        _os.close(_fd)
    _scope = {"__name__": "caseops_local_transport", "__file__": str(_path)}
    exec(compile(_raw, str(_path), "exec"), _scope)
    return _scope

_LOCAL_TRANSPORT = _load_local_transport()

def checked_port(value):
    if isinstance(value, str):
        assert re.fullmatch(r"[1-9][0-9]{3,4}", value), "Explicit unprivileged port required"
        value = int(value)
    assert type(value) is int and 1024 <= value <= 65535, "Explicit unprivileged port required"
    return value


def validated_config(config, requested_platform=None, requested_mode=None):
    value = _LOCAL_TRANSPORT['policy'](config, requested_platform, requested_mode)
    return {**config, 'CASEOPS_MOBILE_PLATFORM': value['platform'],
            'CASEOPS_MOBILE_API_PORT': value['apiPort'], 'CASEOPS_MOBILE_WEB_PORT': value['webPort'],
            'CASEOPS_MOBILE_API_ORIGIN': value['apiOrigin'], 'CASEOPS_MOBILE_WEB_ORIGIN': value['webOrigin']}



def v1_governed_profile(config, *, now=None, allow_expired=False):
    """Explicit disposable V1 acceptance only; never inherit production rollouts."""
    keys = ("CASEOPS_MOBILE_V1_GOVERNED_RUN_ID", "CASEOPS_MOBILE_V1_GOVERNED_COMPANY_SLUG",
            "CASEOPS_MOBILE_V1_GOVERNED_EXPIRES_AT")
    if not any(key in config for key in keys):
        return None
    assert all(key in config and isinstance(config[key], str) for key in keys), "Complete explicit V1 governed profile required"
    validated_config(config)
    run, slug, expiry = (config[key] for key in keys)
    assert re.fullmatch(r"v1-[a-f0-9]{24}", run) and config.get("CASEOPS_MOBILE_GATEWAY_RUN_ID") == run, "Exact V1 governed gateway epoch required"
    assert re.fullmatch(r"test-mobile-v1-[a-f0-9]{12}", slug), "Fresh disposable V1 slug required"
    assert re.fullmatch(r"caseops-mobile-[a-z0-9-]{8,80}", config.get("CASEOPS_MOBILE_PROJECT", "")), "Owned mobile project required"
    source = config.get("CASEOPS_MOBILE_API_SHA", "")
    assert re.fullmatch(r"[a-f0-9]{40}", source) and config.get("CASEOPS_MOBILE_WEB_SHA") == source, "Exact V1 governed source required"
    expires = datetime.fromisoformat(expiry)
    assert expires.tzinfo is not None and expires.utcoffset().total_seconds() == 0, "UTC V1 governed expiry required"
    observed = time.time() if now is None else now
    assert type(allow_expired) is bool
    assert type(observed) in (int, float) and expires.timestamp() - observed <= 14400 and (allow_expired or expires.timestamp() > observed), "Bounded nonexpired V1 governed profile required"
    environment = {"CASEOPS_IP_WORKSPACE_ENABLED": "true", "CASEOPS_IP_RULE_GOVERNANCE_ENABLED": "true",
                   "CASEOPS_IP_WORKSPACE_ROLLOUT_EXPIRES_AT": expiry,
                   "CASEOPS_IP_RULE_GOVERNANCE_ROLLOUT_EXPIRES_AT": expiry,
                   "CASEOPS_PAID_PROVIDER_BLOCKED_COMPANY_SLUGS": "test-legal,test-mobile-other," + slug}
    return {"schemaVersion": 1, "kind": "isolated-native-v1-governed-profile", "runId": run,
            "sourceSha": source, "companySlug": slug, "expiresAt": expiry, "apiEnvironment": environment}

def normalized_locale(value):
    assert isinstance(value, str) and len(value) <= 64, "Observed device locale required"
    base, separator, modifier = value.partition("@")
    assert re.fullmatch(r"[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]{2,8})*", base), "Observed device locale required"
    locale = base.replace("_", "-")
    if separator:
        # AppleLocale uses ICU syntax for a region distinct from its language.
        # Keep that observed region in Intl's Unicode extension rather than
        # dropping it or changing the dedicated Simulator's preferences.
        region = re.fullmatch(r"rg=((?:[A-Za-z]{2}|[0-9]{3})[zZ]{4})", modifier)
        assert region is not None, "Observed device locale modifier required"
        locale += "-u-rg-" + region[1].lower()
    return locale


def device_output(command):
    value = run(command, timeout=5)
    assert isinstance(value, str) and len(value.encode("utf-8")) <= DEVICE_OUTPUT_LIMIT, "Device response bound"
    return value


def verified_wda_locale(reference, udid):
    """Consume the explicit public WDA producer contract, never a CLI fallback."""
    held = []
    primary = None
    errors = []
    def retain_cleanup(_type, error, _traceback):
        if error is not None:
            errors.append(error)
        return error is not None
    def read(ref):
        assert type(ref) is dict and set(ref) == {"path", "sha256"}, "Exact immutable WDA locale reference required"
        path = Path(ref["path"])
        assert path.is_absolute() and re.fullmatch(r"[a-f0-9]{64}", ref["sha256"]), "Immutable WDA locale reference required"
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        try:
            initial = os.fstat(fd)
            assert stat.S_ISREG(initial.st_mode) and initial.st_uid == os.getuid() and initial.st_nlink == 1 and 0 < initial.st_size <= 16384, "Bounded owned WDA locale evidence required"
            assert private_metadata_equal(initial, path.lstat()), "WDA locale evidence replaced"
            body = bytearray()
            attempts = 0
            while len(body) < initial.st_size:
                assert attempts < WDA_LOCALE_CONSUMER_BUDGET["readAttemptsPerFile"], "WDA locale read-attempt bound"
                attempts += 1
                chunk = os.read(fd, min(4096, initial.st_size - len(body)))
                assert chunk, "WDA locale evidence truncated"
                body.extend(chunk)
            assert hashlib.sha256(body).hexdigest() == ref["sha256"] and private_metadata_equal(initial, os.fstat(fd)) and private_metadata_equal(initial, path.lstat()), "WDA locale evidence changed"
            def reject_constant(_value):
                raise ValueError("Non-standard WDA JSON constant")
            decoded = json.loads(body.decode("utf-8", "strict"), parse_constant=reject_constant)
            held.append((fd, path, initial))
            return decoded
        except BaseException as error:
            try:
                os.close(fd)
            except BaseException as close_error:
                error.add_note("Separate WDA locale read-close failure: " + type(close_error).__name__)
            raise
    try:
        value = read(reference)
        assert type(value) is dict and set(value) == {"schemaVersion", "kind", "platform", "udid", "issuer", "observation", "transport", "observedAt"}, "Exact WDA locale receipt required"
        assert type(value["schemaVersion"]) is int and value["schemaVersion"] == 1 and value["kind"] == "ios-wda-device-info-locale" and value["platform"] == "ios" and value["udid"] == udid, "WDA locale context mismatch"
        observation = value["observation"]
        assert type(observation) is dict and set(observation) == {"currentLocale", "isSimulator"} and observation["isSimulator"] is True, "Public Simulator locale fields required"
        normalized_locale(observation["currentLocale"])
        transport = value["transport"]
        assert type(transport) is dict and set(transport) == {"method", "route", "status", "noPaidMarker", "timeoutMs", "elapsedMs", "bodyBytes"}, "Exact WDA locale transport required"
        assert transport["method"] == "GET" and transport["route"] == "http://127.0.0.1:8101/wda/device/info" and type(transport["status"]) is int and transport["status"] == 200 and transport["noPaidMarker"] == "no-paid-providers", "Marked successful public WDA route required"
        assert type(transport["bodyBytes"]) is int and 0 < transport["bodyBytes"] <= DEVICE_OUTPUT_LIMIT, "WDA response bound"
        assert type(transport["timeoutMs"]) in (int, float) and type(transport["elapsedMs"]) in (int, float) and 0 <= transport["elapsedMs"] <= transport["timeoutMs"] <= 5000 and transport["timeoutMs"] > 0, "Original five-second WDA response bound required"
        assert isinstance(value["observedAt"], str) and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z", value["observedAt"]), "Canonical UTC WDA observation timestamp required"
        observed = datetime.fromisoformat(value["observedAt"].replace("Z", "+00:00"))
        assert observed.isoformat(timespec="milliseconds").replace("+00:00", "Z") == value["observedAt"], "Canonical UTC WDA observation timestamp required"
        issuer = value["issuer"]
        assert type(issuer) is dict and set(issuer) == {"runnerIdentity", "coldSessionBoundary", "sourceRevision", "nativeFingerprint", "runnerBinaryHash"}, "Exact immutable WDA issuer required"
        for key in ("sourceRevision", "nativeFingerprint", "runnerBinaryHash"):
            assert re.fullmatch(r"[a-f0-9]{40}" if key == "sourceRevision" else r"[a-f0-9]{64}", issuer[key]), "Exact WDA issuer identity required"
        runner, cold = read(issuer["runnerIdentity"]), read(issuer["coldSessionBoundary"])
        assert runner["passed"] is True and runner["udid"] == udid and runner["bundleId"] == "com.facebook.WebDriverAgentRunner.xctrunner" and runner["binaryHash"] == issuer["runnerBinaryHash"] and runner["matchingRunnerBundleIds"] == [runner["bundleId"]], "Qualified owned WDA runner required"
        assert cold["acknowledged"] is True and cold["onePost"] is True and type(cold["transportRetries"]) is int and cold["transportRetries"] == 0 and cold["actualCapabilitiesMatched"] is True and cold["appAutoLaunched"] is False, "Actual cold session acknowledgement required"
        assert cold["udid"] == udid and all(cold[key] == issuer[key] for key in ("runnerBinaryHash", "sourceRevision", "nativeFingerprint")), "Cold locale issuer mismatch"
        return value
    except BaseException as error:
        primary = error
        raise
    finally:
        for fd, path, initial in held:
            with ExitStack() as metadata_attempt:
                metadata_attempt.push(retain_cleanup)
                assert private_metadata_equal(initial, os.fstat(fd)) and private_metadata_equal(initial, path.lstat()), "WDA locale final identity changed"
            with ExitStack() as close_attempt:
                close_attempt.push(retain_cleanup)
                os.close(fd)
        if errors:
            selected = primary if primary is not None else errors[0]
            for error in errors:
                if error is not selected:
                    selected.add_note("Separate WDA locale evidence cleanup failure: " + type(error).__name__)
            raise selected


def observe_device_locale(platform, udid, *, android_transport_mode=None, ios_wda_evidence=None):
    assert platform in PLATFORMS, "Unsupported fixture platform"
    assert isinstance(udid, str), "Select one explicit device UDID"
    commands = []
    if platform == "ios":
        assert android_transport_mode is None, "Android locale transport is Android only"
        assert sys.platform == "darwin", "Simulator locale observation requires the actual Mac host"
        assert re.fullmatch(r"[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}", udid), "Explicit Simulator UUID required"
        command = ["xcrun", "simctl", "list", "devices", "available", "--json"]
        commands.append(command)
        listing = json.loads(device_output(command))
        assert isinstance(listing, dict) and isinstance(listing.get("devices"), dict), "Simulator device inventory required"
        candidates = []
        count = 0
        for runtime, devices in listing["devices"].items():
            assert isinstance(runtime, str) and isinstance(devices, list), "Malformed Simulator inventory"
            count += len(devices)
            assert count <= 128, "Simulator inventory bound"
            for device in devices:
                assert isinstance(device, dict) and isinstance(device.get("udid"), str), "Malformed Simulator identity"
                if device["udid"].lower() == udid.lower():
                    candidates.append((runtime, device))
        assert len(candidates) == 1, "Selected Simulator must occur exactly once"
        runtime, device = candidates[0]
        assert runtime.startswith("com.apple.CoreSimulator.SimRuntime.iOS-"), "Selected runtime must be iOS"
        assert device.get("state") == "Booted" and device.get("isAvailable") is True, "Selected Simulator must already be booted and available"
        if ios_wda_evidence is None:
            command = ["xcrun", "simctl", "spawn", udid, "defaults", "read", "NSGlobalDomain", "AppleLocale"]
            commands.append(command)
            raw_locale = device_output(command)
            locale = normalized_locale(raw_locale)
            observations = {"runtime": runtime, "device": device, "AppleLocale": raw_locale}
        else:
            wda = verified_wda_locale(ios_wda_evidence, udid)
            locale = normalized_locale(wda["observation"]["currentLocale"])
            observations = {"runtime": runtime, "device": device, "wda": wda}
    else:
        assert ios_wda_evidence is None, "WDA locale evidence is iOS only"
        assert re.fullmatch(r"[a-zA-Z0-9_.:-]{1,100}", udid) and not udid.startswith("-"), "Explicit Android device UDID required"
        configured_sdk = os.environ.get("ANDROID_HOME") or os.environ.get("ANDROID_SDK_ROOT")
        if configured_sdk:
            sdk = Path(configured_sdk)
        else:
            sdk = (Path.home() / "AppData/Local/Android/Sdk" if sys.platform == "win32"
                   else Path.home() / "Library/Android/sdk" if sys.platform == "darwin"
                   else Path.home() / "Android/Sdk")
        assert sdk.is_absolute(), "Android SDK path must be absolute"
        adb = sdk / "platform-tools" / ("adb.exe" if sys.platform == "win32" else "adb")
        assert adb.is_file() and os.access(adb, os.X_OK), "Executable Android SDK adb required"
        assert android_transport_mode in (None, 'emulator', 'usb-reverse'), 'Unsupported Android locale transport'
        adb_arguments = [str(adb)]
        if android_transport_mode == 'usb-reverse':
            assert os.environ.get('ADB_SERVER_SOCKET') == 'tcp:127.0.0.1:5042', 'Owned USB-reverse ADB socket required'
            assert os.environ.get('ANDROID_ADB_SERVER_PORT') in (None, '5042'), 'Owned USB-reverse ADB port required'
            adb_arguments += ['-P', '5042']
        observations = {}
        for key in ("persist.sys.locale", "ro.product.locale"):
            command = [*adb_arguments, "-s", udid, "shell", "getprop", key]
            commands.append(command)
            observations[key] = device_output(command)
        locale = normalized_locale(observations["persist.sys.locale"] or observations["ro.product.locale"])
    return {"platform": platform, "udid": udid, "observations": observations, "locale": locale,
            "commands": commands, "commandTimeoutSeconds": 5,
            "observedAt": datetime.now(UTC).isoformat(),
            "commandsWereReadOnly": True, "renderedNativeLabelsNotYetCertified": True}


def private_metadata_equal(first, second, *, named_path=False, windows=False):
    assert type(named_path) is bool and type(windows) is bool, "Explicit private metadata comparison mode required"
    fields = ("st_dev", "st_ino", "st_uid", "st_gid", "st_mode", "st_nlink", "st_size", "st_mtime_ns", "st_ctime_ns")
    if windows:
        first_birth = getattr(first, "st_birthtime_ns", None)
        second_birth = getattr(second, "st_birthtime_ns", None)
        if (type(first_birth) is not int or type(second_birth) is not int
                or first_birth <= 0 or first_birth != second_birth):
            return False
    return all(getattr(first, key) == getattr(second, key) for key in fields
               if not (windows and named_path and (
                   key == "st_ctime_ns" or (key == "st_dev" and second.st_dev == 0))))


def write_new(path, value):
    if path.name in ("credentials.json", "compose-secrets.json", "supplied-credentials.json") or re.fullmatch(
            r"core-credentials-[a-f0-9]{12}\.json", path.name):
        content = (json.dumps(value, indent=2) + "\n").encode("utf-8")
        assert os.name == "nt" or hasattr(os, "O_NOFOLLOW"), "No-follow private file support required"
        flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0) | getattr(os, "O_BINARY", 0)
        descriptor = os.open(path, flags, 0o600)
        try:
            opened = os.fstat(descriptor)
            assert stat.S_ISREG(opened.st_mode) and opened.st_nlink == 1, "Single-link private fixture required"
            if os.name != "nt":
                assert opened.st_uid == os.getuid(), "Owned private fixture required"
                os.fchmod(descriptor, 0o600)
                opened = os.fstat(descriptor)
                assert stat.S_IMODE(opened.st_mode) == 0o600, "Private fixture mode must be 0600"
            # Windows retains the existing protected cache ACL route. POSIX
            # mode assertions here do not substitute for that separate policy.
            named = path.lstat()
            assert stat.S_ISREG(named.st_mode) and not stat.S_ISLNK(named.st_mode), "Regular private fixture path required"
            assert private_metadata_equal(opened, named, named_path=True, windows=os.name == "nt"), "Private fixture path changed"
            remaining = memoryview(content)
            while remaining:
                count = os.write(descriptor, remaining)
                assert 0 < count <= len(remaining), "Private fixture write incomplete"
                remaining = remaining[count:]
            os.fsync(descriptor)
            final, named = os.fstat(descriptor), path.lstat()
            assert stat.S_ISREG(named.st_mode) and not stat.S_ISLNK(named.st_mode), "Regular private fixture path required"
            assert private_metadata_equal(final, named, named_path=True, windows=os.name == "nt"), "Private fixture path changed during write"
            assert (final.st_dev, final.st_ino, final.st_uid, final.st_gid, final.st_mode, final.st_nlink) == (
                opened.st_dev, opened.st_ino, opened.st_uid, opened.st_gid, opened.st_mode, opened.st_nlink), "Private fixture identity changed"
            assert final.st_size == len(content), "Private fixture write incomplete"
        finally:
            os.close(descriptor)
        return
    with path.open("x", encoding="utf-8") as target:
        json.dump(value, target, indent=2)
        target.write("\n")


def run(command, *, env=None, log=None, timeout=1200, input_text=None):
    if log:
        with log.open("x", encoding="utf-8") as output:
            result = subprocess.run(command, cwd=REPO, env=env, stdout=output,
                                    stderr=subprocess.STDOUT, timeout=timeout,
                                    input=input_text, encoding="utf-8")
        if result.returncode:
            raise RuntimeError(f"Command failed ({result.returncode}); retained {log}")
        return ""
    result = subprocess.run(command, cwd=REPO, env=env, stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE, timeout=timeout, encoding="utf-8", input=input_text)
    if result.returncode:
        raise RuntimeError(f"Command {command[0]} {command[1]} failed ({result.returncode})")
    return result.stdout.strip()


def snapshot(paths):
    tracked = run(["git", "ls-files", "-z", "--", *paths]).split("\0")
    untracked = run(["git", "ls-files", "-z", "--others", "--exclude-standard", "--", *paths]).split("\0")
    digest = hashlib.sha256()
    inventory = []
    for relative in sorted(set(tracked + untracked) - {""}):
        path = REPO / relative
        if not path.is_file():
            inventory.append({"path": relative, "missing": True})
            digest.update(f"{relative}\0missing\0".encode())
            continue
        data = path.read_bytes()
        hashed = hashlib.sha256(data).hexdigest()
        inventory.append({"path": relative, "sha256": hashed})
        digest.update(f"{relative}\0{hashed}\0".encode())
    dirty = run(["git", "status", "--porcelain", "--untracked-files=all", "--", *paths])
    head = run(["git", "rev-parse", "HEAD"])
    return {"head": head, "fingerprint": digest.hexdigest(), "dirty": bool(dirty),
            "changedPaths": dirty.splitlines(), "files": inventory}


def source_identity(source):
    return {key: {field: value for field, value in scope.items() if field != "files"}
            for key, scope in source.items()}


def active_sources(cache):
    pointer = cache / "current-receipt.json"
    if pointer.exists():
        receipt = Path(json.loads(pointer.read_text(encoding="utf-8"))["receipt"])
    else:
        receipts = sorted(cache.glob("receipt*.json"), key=lambda path: path.stat().st_mtime)
        if not receipts:
            return source_identity(json.loads((cache / "source-before.json").read_text(encoding="utf-8")))
        receipt = receipts[-1]
    return json.loads(receipt.read_text(encoding="utf-8"))["source"]


def bind_owner(cache, config, stamp):
    extension_pointer = json.loads((cache / "extended-current.json").read_text(encoding="utf-8"))
    extension = cache / extension_pointer["file"]
    assert hashlib.sha256(extension.read_bytes()).hexdigest() == extension_pointer["sha256"]
    build = https_json(f"https://127.0.0.1:{config['CASEOPS_MOBILE_API_PORT']}/api/build", cache)
    assert re.fullmatch(r"[a-f0-9]{40}", build["release_sha"]), "Freeze/rebuild API before binding owner commands"
    command, env = compose(cache, config)
    api_id = run(command + ["ps", "-q", "api"], env=env)
    api = json.loads(run(["docker", "inspect", api_id]))[0]
    assert api["Config"]["Labels"]["com.docker.compose.project"] == config["CASEOPS_MOBILE_PROJECT"]
    assert api["State"]["Running"]
    python_path = REPO / "scripts/mobile/local-owner.py"
    module_path = REPO / "scripts/mobile/local-owner-controls.mjs"
    binding = {"environment": "docker-integration", "syntheticDataOnly": True,
               "project": config["CASEOPS_MOBILE_PROJECT"], "backendSha": build["release_sha"],
               "backendRevision": build["revision"], "apiContainerId": api["Id"], "apiImage": api["Image"],
               "extensionFile": extension.name, "extensionSha256": extension_pointer["sha256"],
               "pythonPath": str(python_path), "pythonSha256": hashlib.sha256(python_path.read_bytes()).hexdigest(),
               "modulePath": str(module_path), "moduleSha256": hashlib.sha256(module_path.read_bytes()).hexdigest(),
               "capabilities": ["disposeMatter", "readMatterState", "revokeMatterAccess", "readNoteState"],
               "destructiveControlsExecuted": False}
    name = f"owner-binding-{stamp}.json"
    write_new(cache / name, binding)
    (cache / "owner-active.json").write_text(json.dumps({"file": name, "sha256": hashlib.sha256((cache / name).read_bytes()).hexdigest()}), encoding="utf-8")
    return binding


def extend_fixture(cache, config, args, stamp):
    config = validated_config(config, getattr(args, "platform", "android"))
    mode = _LOCAL_TRANSPORT['policy'](config)['mode']
    wda_path, wda_sha = getattr(args, 'ios_wda_locale_evidence', None), getattr(args, 'ios_wda_locale_sha256', None)
    assert (wda_path is None) == (wda_sha is None), "WDA locale evidence and hash must be supplied together"
    if wda_path is not None:
        assert config['CASEOPS_MOBILE_PLATFORM'] == 'ios', "WDA locale evidence is iOS only"
        observation = observe_device_locale('ios', args.udid, ios_wda_evidence={'path': str(wda_path), 'sha256': wda_sha})
    else:
        observation = (observe_device_locale(config['CASEOPS_MOBILE_PLATFORM'], args.udid, android_transport_mode=mode)
                       if mode == 'usb-reverse' else observe_device_locale(config['CASEOPS_MOBILE_PLATFORM'], args.udid))
    locale = observation["locale"]
    iteration = secrets.token_hex(6)
    base = json.loads((cache / "seed.json").read_text(encoding="utf-8"))
    day = base["calendarDate"]
    assert isinstance(day, str) and date.fromisoformat(day).isoformat() == day, "Canonical seed date required"
    labels = json.loads(run(["node", "-e", "let s='';process.stdin.on('data',b=>s+=b);process.stdin.on('end',()=>{const x=JSON.parse(s);const out={};for(const day of x.days){out[day]=new Date(day+'T12:00:00Z').toLocaleDateString(x.locale,{weekday:'short',day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});}process.stdout.write(JSON.stringify(out));});"],
                           input_text=json.dumps({"locale": locale, "days": [day]}), timeout=5))
    assert isinstance(labels, dict) and set(labels) == {day} and isinstance(labels[day], str) and 0 < len(labels[day]) <= 160, "Bounded date label required"
    locale_file = cache / f"device-locale-{iteration}.json"
    write_new(locale_file, observation)
    name = f"extend-input-{iteration}.json"
    write_new(cache / name, {"iteration": iteration, "locale": locale, "dateLabels": labels,
                            "platform": config["CASEOPS_MOBILE_PLATFORM"],
                            **_LOCAL_TRANSPORT["fields"](config),
                            "apiOrigin": config["CASEOPS_MOBILE_API_ORIGIN"],
                            "webOrigin": config["CASEOPS_MOBILE_WEB_ORIGIN"],
                            "localeEvidence": {"path": str(locale_file), "sha256": hashlib.sha256(locale_file.read_bytes()).hexdigest()}})
    command, env = compose(cache, config)
    run(command + ["exec", "-T", "api", "python", "/mobile-fixture/local-extend.py", name], env=env, log=cache / f"extend-{stamp}.log", timeout=180)
    extended = cache / f"extended-seed-{iteration}.json"
    body = json.loads(extended.read_text(encoding="utf-8"))
    routes_path = cache / "gateway-routes.json"
    previous = json.loads(routes_path.read_text(encoding="utf-8"))
    # The current native Account and Work screens read these on every open, so
    # Core needs them admitted; their mutations stay with Queue/Privacy.
    routes = set(previous["routes"]) | CORE_SCREEN_READS
    for kind in ("lifecycleMatter", "accessMatter"):
        mid = body[kind]["id"]
        routes |= {f"GET /api/matters/{mid}", f"GET /api/matters/{mid}/workspace", f"POST /api/matters/{mid}/notes"}
    write_new(cache / f"extended-route-admission-{iteration}.json", {"previous": previous, "routes": sorted(routes),
              "sessionDeleteRequiresActualCurrentSessionRead": True, "sourceDownloadNotAdmitted": True})
    routes_path.write_text(json.dumps({**previous, "routes": sorted(routes)}), encoding="utf-8")
    (cache / "extended-current.json").write_text(json.dumps({"file": extended.name, "sha256": hashlib.sha256(extended.read_bytes()).hexdigest()}), encoding="utf-8")
    binding = bind_owner(cache, config, stamp)
    supplement = cache / f"owner-controls-{iteration}.json"
    write_new(supplement, {"modulePath": binding["modulePath"], "sha256": binding["moduleSha256"], "capabilities": binding["capabilities"]})
    print(json.dumps({"extendedSeed": str(extended), "ownerControls": str(supplement),
                      "credentialsFile": str(cache / body["credentialsFile"]),
                      "destructiveControlsExecuted": False, "apiRebuilt": False}), flush=True)


def ios_scanner_platform():
    # The pinned ClamAV index has only a linux/amd64 executable manifest.
    return "linux/amd64" if sys.platform == "darwin" and machine().lower() in {"arm64", "aarch64"} else None


def compose(cache, config, *, allow_expired_v1=False):
    config = validated_config(config)
    env = os.environ.copy()
    # Do not inherit credentials/provider settings from another developer shell.
    for key in tuple(env):
        if key.startswith("CASEOPS_"):
            del env[key]
    env.update(config)
    env.setdefault("CASEOPS_MOBILE_WEB_DOCKERFILE", str(REPO / "apps/web/Dockerfile"))
    env.update(json.loads((cache / "compose-secrets.json").read_text()))
    command = ["docker", "compose", "-f", str(REPO / "compose.mobile-local.yml")]
    platform = config["CASEOPS_MOBILE_PLATFORM"]
    scanner_platform = ios_scanner_platform()
    loopback_app = platform == 'ios' or _LOCAL_TRANSPORT['policy'](config)['mode'] == 'usb-reverse'
    governed = v1_governed_profile(config, allow_expired=allow_expired_v1)
    if loopback_app or scanner_platform or governed:
        # Keep canonical image pins and inherited TLS/CORS/network fences intact.
        override = {"services": {service: {"environment": {"CASEOPS_PUBLIC_APP_URL": config["CASEOPS_MOBILE_WEB_ORIGIN"]}}
                                 for service in ("api", "migrate")} if loopback_app else {}}
        if governed:
            override["services"].setdefault("api", {}).setdefault("environment", {}).update(governed["apiEnvironment"])
        if scanner_platform:
            override["services"]["scanner"] = {"platform": scanner_platform}
        content = json.dumps(override, sort_keys=True)
        path = cache / f"{platform}-compose-{hashlib.sha256(content.encode()).hexdigest()[:12]}.json"
        if path.exists():
            assert json.loads(path.read_text(encoding="utf-8")) == override, "Compose platform override changed"
        else:
            write_new(path, override)
        command.extend(["-f", str(path)])
    return command + ["--project-name", config["CASEOPS_MOBILE_PROJECT"]], env


def port_free(port):
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", port))


def https_json(url, cache):
    context = ssl.create_default_context(cafile=str(cache / "tls/ca.crt"))
    context.minimum_version = ssl.TLSVersion.TLSv1_2
    with urlopen(Request(url, headers=MARKER), context=context, timeout=15) as response:
        return json.load(response)


def prepare_web_dockerfile(cache):
    source = (REPO / "apps/web/Dockerfile").read_text(encoding="utf-8")
    anchor = "ARG NEXT_PUBLIC_APP_URL=https://caseops.ai"
    assert source.count(anchor) == 1, "Canonical local build anchor changed"
    derived = source.replace(anchor, anchor + "\nARG NEXT_PUBLIC_CASEOPS_LOCAL_ACCEPTANCE=0\nENV NEXT_PUBLIC_CASEOPS_LOCAL_ACCEPTANCE=$NEXT_PUBLIC_CASEOPS_LOCAL_ACCEPTANCE")
    path = cache / ("local-web-" + hashlib.sha256(derived.encode()).hexdigest()[:12] + ".Dockerfile")
    if not path.exists():
        path.write_text(derived, encoding="utf-8")
    assert path.read_text(encoding="utf-8") == derived
    return str(path)


def build_web(cache, config, log):
    config = validated_config(config)
    run(["docker", "build", "--file", "-", "--build-arg",
         f"CASEOPS_RELEASE_SHA={config['CASEOPS_MOBILE_WEB_SHA']}",
         "--build-arg", f"NEXT_PUBLIC_API_BASE_URL={config['CASEOPS_MOBILE_API_ORIGIN']}",
         "--build-arg", f"NEXT_PUBLIC_APP_URL={config['CASEOPS_MOBILE_WEB_ORIGIN']}",
         "--build-arg", "NEXT_PUBLIC_CASEOPS_LOCAL_ACCEPTANCE=1",
         "-t", config["CASEOPS_MOBILE_WEB_IMAGE"], "."],
        log=log, input_text=Path(config["CASEOPS_MOBILE_WEB_DOCKERFILE"]).read_text(encoding="utf-8"))


def tls_probe(cache, config, *, negative_controls=True):
    context = ssl.create_default_context(cafile=str(cache / "tls/ca.crt"))
    context.minimum_version = ssl.TLSVersion.TLSv1_2
    hostnames = []
    port = int(config["CASEOPS_MOBILE_API_PORT"])
    for hostname in ("127.0.0.1", "10.0.2.2", "localhost"):
        with socket.create_connection(("127.0.0.1", port), timeout=5) as connection:
            with context.wrap_socket(connection, server_hostname=hostname) as secured:
                hostnames.append({"name": hostname, "verified": True, "protocol": secured.version()})
    unknown_rejected = False
    unknown_context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    unknown_context.minimum_version = ssl.TLSVersion.TLSv1_2
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=5) as connection:
            with unknown_context.wrap_socket(connection, server_hostname="localhost"):
                pass
    except ssl.SSLCertVerificationError:
        unknown_rejected = True
    assert unknown_rejected
    mismatch_rejected = False
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=5) as connection:
            with context.wrap_socket(connection, server_hostname="wrong.localhost"):
                pass
    except ssl.SSLCertVerificationError:
        mismatch_rejected = True
    assert mismatch_rejected
    denied = []
    controls = (("GET", "/api/matters/", {}), ("POST", "/api/case-tracking/search", MARKER)) if negative_controls else ()
    for method, path, headers in controls:
        connection = http.client.HTTPSConnection("127.0.0.1", port, context=context, timeout=5)
        try:
            connection.request(method, path, headers=headers)
            response = connection.getresponse()
            assert response.status == 403
            body = json.loads(response.read())
            denied.append({"method": method, "path": path, "status": response.status, "code": body["code"]})
        finally:
            connection.close()
    receipt = {"strictDefaultTLS": True, "hostnames": hostnames,
               "unknownCARejected": unknown_rejected, "wrongHostnameRejected": mismatch_rejected,
               "gatewayNegativeControls": denied, "negativeControlsRun": negative_controls, "verificationDisabled": False}
    write_new(cache / ("tls-probe-" + secrets.token_hex(4) + ".json"), receipt)
    return receipt


def finish(cache, config, source, args, suffix="", *, core_ledger=False):
    config = validated_config(config)
    command, env = compose(cache, config)
    run(command + ["up", "-d", "--no-build", "--wait", "--wait-timeout", "240", "api", "web"],
        env=env, log=cache / f"up{suffix}.log", timeout=360)
    if not (cache / "seed.json").exists():
        run(command + ["exec", "-T", "api", "python", "/mobile-fixture/local-fixture.py", "seed", *(["--mfa"] if args.mfa else [])],
            env=env, log=cache / f"seed{suffix}.log")
    run(command + ["up", "-d", "--no-build", "gateway"], env=env, log=cache / f"gateway-up{suffix}.log", timeout=120)
    build = None
    for _ in range(30):
        try:
            build = https_json(f"https://127.0.0.1:{config['CASEOPS_MOBILE_API_PORT']}/api/build", cache)
            break
        except OSError:
            time.sleep(1)
    assert build and build["release_sha"] == config["CASEOPS_MOBILE_API_SHA"]
    assert build["revision"] == config["CASEOPS_MOBILE_API_REVISION"]
    gateway_url = f"https://127.0.0.1:{config['CASEOPS_MOBILE_API_PORT']}"
    status = https_json(f"{gateway_url}/__caseops_e2e/status", cache)
    gateway_hash = hashlib.sha256((REPO / "scripts/mobile/local-gateway.py").read_bytes()).hexdigest()
    if status.get("implementationSha256") != gateway_hash:
        run(command + ["restart", "gateway"], env=env, log=cache / f"gateway-reload{suffix}.log")
        for _ in range(20):
            try:
                status = https_json(f"{gateway_url}/__caseops_e2e/status", cache)
                break
            except OSError:
                time.sleep(0.5)
    assert status["implementationSha256"] == gateway_hash, "Gateway runtime source mismatch"
    web = https_json(f"https://127.0.0.1:{config['CASEOPS_MOBILE_WEB_PORT']}/api/release-identity", cache)
    assert web["release_sha"] == config["CASEOPS_MOBILE_WEB_SHA"]
    assert web["revision"] == config["CASEOPS_MOBILE_WEB_REVISION"]
    ids = run(command + ["ps", "-aq"], env=env).splitlines()
    containers = []
    governed = v1_governed_profile(config)
    governed_api = None
    for container in ids:
        body = json.loads(run(["docker", "inspect", container]))[0]
        containers.append({"id": body["Id"], "name": body["Name"], "image": body["Image"],
                           "networks": sorted(body["NetworkSettings"]["Networks"]),
                           "project": body["Config"]["Labels"]["com.docker.compose.project"]})
        if governed and body["Name"].endswith("-api-1"):
            expected = governed["apiEnvironment"]
            selected = [item.split("=", 1) for item in body["Config"]["Env"] if item.split("=", 1)[0] in expected]
            assert len(selected) == len(expected) and dict(selected) == expected, "Actual API governed profile mismatch"
            assert governed_api is None, "Unique governed API container required"
            governed_api = {"apiContainerId": body["Id"], "apiImage": body["Image"], "observedApiEnvironment": dict(selected)}
        if body["Name"].endswith(("-api-1", "-web-1")):
            names = {item.split("=", 1)[0] for item in body["Config"]["Env"]}
            assert not names.intersection({"OPENAI_API_KEY", "ANTHROPIC_API_KEY", "CASEOPS_OPENAI_API_KEY",
                                           "CASEOPS_ECOURTSINDIA_API_TOKEN", "CASEOPS_VOYAGE_API_KEY"})
            assert body["NetworkSettings"]["Networks"].keys() == {f"{config['CASEOPS_MOBILE_PROJECT']}_default"}
    receipt = {"environment": "docker-integration", "syntheticDataOnly": True,
               "platform": config["CASEOPS_MOBILE_PLATFORM"],
               **_LOCAL_TRANSPORT["fields"](config),
               "project": config["CASEOPS_MOBILE_PROJECT"], "backendSha": build["release_sha"], "backendRevision": build["revision"],
               "webIdentity": web, "source": source_identity(source),
               "gatewayUrl": f"https://127.0.0.1:{config['CASEOPS_MOBILE_API_PORT']}",
               "gatewayRunId": config.get("CASEOPS_MOBILE_GATEWAY_RUN_ID", config["CASEOPS_MOBILE_PROJECT"]),
               "webGatewayUrl": f"https://127.0.0.1:{config['CASEOPS_MOBILE_WEB_PORT']}",
               "webSha": web["release_sha"], "webRevision": web["revision"],
               "apiOrigin": config["CASEOPS_MOBILE_API_ORIGIN"], "webOrigin": config["CASEOPS_MOBILE_WEB_ORIGIN"],
               "publicCA": str(cache / "tls/ca.crt"), "credentialsFile": str(cache / "credentials.json"),
               "containers": containers, "metroLaunched": False, "productionAccessed": False,
               "webAcceptanceMarkerBuild": True, "webDockerfileSha256": hashlib.sha256(Path(config['CASEOPS_MOBILE_WEB_DOCKERFILE']).read_bytes()).hexdigest()}
    receipt["noPaidProviderKeysInAPIOrWeb"] = True
    receipt["gatewayImplementationSha256"] = gateway_hash
    dirty_paths = run(["git", "status", "--porcelain", "--untracked-files=all"]).splitlines()
    receipt["worktreeDirty"] = bool(dirty_paths)
    receipt["worktreeChangedPaths"] = dirty_paths
    receipt["fixtureSourceHashes"] = {path.relative_to(REPO).as_posix(): hashlib.sha256(path.read_bytes()).hexdigest()
                                      for path in sorted((REPO / "scripts/mobile").glob("local-*")) if path.is_file()}
    receipt["composeSha256"] = hashlib.sha256((REPO / "compose.mobile-local.yml").read_bytes()).hexdigest()
    if governed or config['CASEOPS_MOBILE_PLATFORM'] == 'ios' or _LOCAL_TRANSPORT['policy'](config)['mode'] == 'usb-reverse':
        compose_files = [Path(command[index + 1]) for index, value in enumerate(command) if value == "-f"]
        assert len(compose_files) == 2 and compose_files[0] == REPO / "compose.mobile-local.yml", "Exact iOS Compose inputs required"
        override = compose_files[1]
        receipt["platformComposeOverride"] = {"path": str(override), "sha256": hashlib.sha256(override.read_bytes()).hexdigest()}
    if governed:
        assert governed_api is not None, "Actual governed API observation required"
        receipt["v1GovernedProfile"] = {**governed, **governed_api, "composeOverride": receipt["platformComposeOverride"]}
    receipt["tlsProof"] = tls_probe(cache, config, negative_controls=not core_ledger)
    receipt["webMarkerTransportSourcePresent"] = "NEXT_PUBLIC_CASEOPS_LOCAL_ACCEPTANCE" in (REPO / "apps/web/lib/api/client.ts").read_text(encoding="utf-8")
    internal = run(["docker", "network", "inspect", f"{config['CASEOPS_MOBILE_PROJECT']}_default", "--format", "{{.Internal}}"])
    assert internal == "true"
    receipt["apiWebPostgresScannerNetworkInternal"] = True
    receipt["runtimeFilesystemCapacity"] = {
        f"{service}:{flag}": run(command + ["exec", "-T", service, "df", flag, path], env=env)
        for service, path in (("api", "/app/storage"), ("postgres", "/var/lib/postgresql/data"))
        for flag in ("-Pk", "-Pi")
    }
    receipt_path = cache / ("receipt.json" if not (cache / "receipt.json").exists() else f"receipt{suffix}.json")
    write_new(receipt_path, receipt)
    (cache / "current-receipt.json").write_text(json.dumps({"receipt": str(receipt_path)}, indent=2), encoding="utf-8")
    run(command + ["exec", "-T", "api", "python", "/mobile-fixture/local-fixture.py", "probe"], env=env, log=cache / f"probe{suffix}.log")
    print(json.dumps({"ready": True, "receipt": str(receipt_path),
                      "publicCA": receipt["publicCA"], "credentialsFile": receipt["credentialsFile"]}), flush=True)


def main(args):
    cache = args.cache.resolve()
    wda_path, wda_sha = getattr(args, "ios_wda_locale_evidence", None), getattr(args, "ios_wda_locale_sha256", None)
    if wda_path is not None or wda_sha is not None:
        assert args.action == "extend" and getattr(args, "platform", "android") == "ios" and isinstance(wda_path, Path) and wda_path.is_absolute() and isinstance(wda_sha, str) and re.fullmatch(r"[a-f0-9]{64}", wda_sha), "Explicit paired WDA locale evidence is iOS extend only"
    governed_args = {"CASEOPS_MOBILE_V1_GOVERNED_RUN_ID": getattr(args, "v1_governed_run_id", None),
                     "CASEOPS_MOBILE_V1_GOVERNED_COMPANY_SLUG": getattr(args, "v1_governed_company_slug", None),
                     "CASEOPS_MOBILE_V1_GOVERNED_EXPIRES_AT": getattr(args, "v1_governed_expires_at", None)}
    if any(value is not None for value in governed_args.values()):
        assert args.action == "up" and all(isinstance(value, str) for value in governed_args.values()), "V1 governed profile needs all three explicit fresh-up arguments"
    else:
        governed_args = {}
    if args.action != "up":
        config = validated_config(json.loads((cache / "config.json").read_text()), getattr(args, "platform", "android"), getattr(args, "android_transport_mode", None))
        command, env = (compose(cache, config, allow_expired_v1=True) if args.action == "stop" else compose(cache, config))
        stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%S") + "-" + secrets.token_hex(3)
        if args.action == "extend":
            extend_fixture(cache, config, args, stamp)
        elif args.action == "bind-owner":
            binding = bind_owner(cache, config, stamp)
            print(json.dumps({"bound": True, "backendSha": binding["backendSha"], "destructiveControlsExecuted": False}))
        elif args.action == "begin-core-ledger":
            source = active_sources(cache)
            current = source_identity({"api": snapshot(API_PATHS), "web": snapshot(WEB_PATHS)})
            assert source == current and not any(scope["dirty"] for scope in current.values()), "Freeze and rebuild both image scopes first"
            for key in ("CASEOPS_MOBILE_API_SHA", "CASEOPS_MOBILE_WEB_SHA"):
                assert re.fullmatch(r"[a-f0-9]{40}", config[key]), "Exact serving release required"
            prior = https_json(f"https://127.0.0.1:{config['CASEOPS_MOBILE_API_PORT']}/__caseops_e2e/status", cache)
            write_new(cache / f"gateway-prior-ledger-{stamp}.json", prior)
            governed = v1_governed_profile(config)
            next_config = dict(config)
            run_id = ("v1-" + secrets.token_hex(12) if governed else
                      config["CASEOPS_MOBILE_PROJECT"] + "-core-" + secrets.token_hex(4))
            assert run_id != config.get("CASEOPS_MOBILE_GATEWAY_RUN_ID"), "Distinct fresh Core gateway epoch required"
            next_config["CASEOPS_MOBILE_GATEWAY_RUN_ID"] = run_id
            if governed:
                next_config["CASEOPS_MOBILE_V1_GOVERNED_RUN_ID"] = run_id
            # Validate the complete candidate before replacing the active config.
            # The governed slug, expiry and API rollout environment stay pinned.
            command, env = compose(cache, next_config)
            (cache / "config.json").write_text(json.dumps(next_config, indent=2), encoding="utf-8")
            config = next_config
            run(command + ["up", "-d", "--no-build", "--no-deps", "--force-recreate", "gateway"],
                env=env, log=cache / f"gateway-core-start-{stamp}.log")
            finish(cache, config, source, args, "-core-" + stamp, core_ledger=True)
        elif args.action == "certify":
            source = active_sources(cache)
            assert source == source_identity({"api": snapshot(API_PATHS), "web": snapshot(WEB_PATHS)}), "Serving source differs from current tree; rebuild explicitly"
            finish(cache, config, source, args, "-" + stamp)
        elif args.action == "rebuild-api":
            source = {"api": snapshot(API_PATHS), "web": snapshot(WEB_PATHS)}
            prior = active_sources(cache)
            config["CASEOPS_MOBILE_API_SHA"] = source["api"]["head"] if not source["api"]["dirty"] else "unavailable"
            identity = source["api"]["head"][:10] + "-" + source["api"]["fingerprint"][:12]
            config["CASEOPS_MOBILE_API_IMAGE"] = f"{config['CASEOPS_MOBILE_PROJECT']}-api:src-{identity}"
            config["CASEOPS_MOBILE_API_REVISION"] = f"{config['CASEOPS_MOBILE_PROJECT']}-api-{identity}"
            write_new(cache / f"source-api-rebuild-{stamp}.json", source)
            run(["docker", "build", "--build-arg", f"CASEOPS_RELEASE_SHA={config['CASEOPS_MOBILE_API_SHA']}",
                 "-t", config["CASEOPS_MOBILE_API_IMAGE"], "apps/api"], log=cache / f"build-api-{stamp}.log")
            assert source == {"api": snapshot(API_PATHS), "web": snapshot(WEB_PATHS)}, "Build source changed"
            (cache / "config.json").write_text(json.dumps(config, indent=2), encoding="utf-8")
            finish(cache, config, {"api": source["api"], "web": prior["web"]}, args, "-" + stamp)
            command, env = compose(cache, config)
            run(command + ["exec", "-T", "api", "python", "/mobile-fixture/local-fixture.py", "scanner-probe"],
                env=env, log=cache / f"scanner-probe-{stamp}.log")
        elif args.action == "resume":
            source = {"api": snapshot(API_PATHS), "web": snapshot(WEB_PATHS)}
            original = active_sources(cache)
            assert source_identity(source)["api"] == original["api"], "API source changed; rebuild-api explicitly first"
            config["CASEOPS_MOBILE_WEB_DOCKERFILE"] = prepare_web_dockerfile(cache)
            config["CASEOPS_MOBILE_WEB_SHA"] = source["web"]["head"] if not source["web"]["dirty"] else "unavailable"
            config["CASEOPS_MOBILE_WEB_REVISION"] = f"{config['CASEOPS_MOBILE_PROJECT']}-web-{source['web']['fingerprint'][:12]}"
            write_new(cache / f"source-resume-{stamp}.json", source)
            compose(cache, config)
            build_web(cache, config, cache / f"build-web-{stamp}.log")
            assert source == {"api": snapshot(API_PATHS), "web": snapshot(WEB_PATHS)}, "Build source changed"
            (cache / "config.json").write_text(json.dumps(config, indent=2), encoding="utf-8")
            finish(cache, config, source, args, "-" + stamp)
        elif args.action == "stop":
            # No shared cleanup or volume deletion. Validate exact project ownership first.
            ids = run(command + ["ps", "-aq"], env=env).splitlines()
            for container in ids:
                label = run(["docker", "inspect", container, "--format", '{{index .Config.Labels "com.docker.compose.project"}}'])
                assert label == config["CASEOPS_MOBILE_PROJECT"]
            run(command + ["stop", "--timeout", "20"], env=env, log=cache / f"stop-{stamp}.log")
        elif args.action in ("probe", "auth-probe", "scanner-probe", "repair-tls", "prepare-reviews", "admit-upload", "admit-source"):
            run(command + ["exec", "-T", "api", "python", "/mobile-fixture/local-fixture.py", args.action],
                env=env, log=cache / f"{args.action}-{stamp}.log")
            if args.action == "repair-tls":
                run(command + ["restart", "gateway"], env=env, log=cache / f"gateway-restart-{stamp}.log")
        elif args.action == "seed":
            run(command + ["exec", "-T", "api", "python", "/mobile-fixture/local-fixture.py", "seed", *(["--mfa"] if args.mfa else [])],
                env=env, log=cache / f"seed-{stamp}.log")
        elif args.action == "status":
            print(run(command + ["ps", "--format", "json"], env=env))
            print(json.dumps(https_json(f"https://127.0.0.1:{config['CASEOPS_MOBILE_API_PORT']}/api/build", cache)))
        return
    assert not cache.exists(), "New runs require a fresh cache; earlier evidence is immutable"
    assert not cache.is_relative_to(REPO), "Secrets must remain outside Git"
    platform_config = validated_config({"CASEOPS_MOBILE_PLATFORM": getattr(args, "platform", "android"),
                                       "CASEOPS_MOBILE_API_PORT": args.api_port,
                                       "CASEOPS_MOBILE_WEB_PORT": args.web_port,
                                       **({"CASEOPS_MOBILE_ANDROID_TRANSPORT_MODE": args.android_transport_mode}
                                          if getattr(args, "android_transport_mode", None) is not None else {})})
    port_free(args.api_port)
    port_free(args.web_port)
    project = "caseops-mobile-" + datetime.now(UTC).strftime("%Y%m%d") + "-" + secrets.token_hex(4)
    cache.mkdir(parents=True)
    if os.name == "nt":
        principal = run(["whoami"])
        run(["icacls", str(cache), "/inheritance:r", "/grant:r", f"{principal}:(OI)(CI)F", "SYSTEM:(OI)(CI)F"])
    else:
        cache.chmod(0o700)
    if args.credentials:
        supplied = json.loads(args.credentials.read_text())
        assert set(supplied) >= {"email", "password"}
        write_new(cache / "supplied-credentials.json", supplied)
    before = {"api": snapshot(API_PATHS), "web": snapshot(WEB_PATHS)}
    write_new(cache / "source-before.json", before)
    config = {**platform_config,
        "CASEOPS_MOBILE_PROJECT": project, "CASEOPS_MOBILE_CACHE": cache.as_posix(),
        "CASEOPS_MOBILE_API_PORT": str(args.api_port), "CASEOPS_MOBILE_WEB_PORT": str(args.web_port),
        "CASEOPS_MOBILE_API_IMAGE": f"{project}-api:local", "CASEOPS_MOBILE_WEB_IMAGE": f"{project}-web:local",
    }
    for service in ("api", "web"):
        source = before[service]
        config[f"CASEOPS_MOBILE_{service.upper()}_SHA"] = source["head"] if not source["dirty"] else "unavailable"
        config[f"CASEOPS_MOBILE_{service.upper()}_REVISION"] = f"{project}-{service}-{source['fingerprint'][:12]}"
    if governed_args:
        config.update(governed_args)
        config["CASEOPS_MOBILE_GATEWAY_RUN_ID"] = governed_args["CASEOPS_MOBILE_V1_GOVERNED_RUN_ID"]
        v1_governed_profile(config)
    config["CASEOPS_MOBILE_WEB_DOCKERFILE"] = prepare_web_dockerfile(cache)
    write_new(cache / "config.json", config)
    capacity = run(["docker", "run", "--rm", "--name", f"{project}-capacity", "--network", "none", "alpine:3.20", "df", "-Pk", "/"])
    inodes = run(["docker", "run", "--rm", "--name", f"{project}-inodes", "--network", "none", "alpine:3.20", "df", "-Pi", "/"])
    write_new(cache / "capacity.json", {"bytes": capacity, "inodes": inodes})
    available_kb = int(capacity.splitlines()[-1].split()[3])
    assert available_kb >= 12 * 1024 * 1024, "Docker build headroom below 12 GiB"
    print(json.dumps({"stage": "build-api", "project": project, "cache": str(cache)}), flush=True)
    run(["docker", "build", "--build-arg", f"CASEOPS_RELEASE_SHA={config['CASEOPS_MOBILE_API_SHA']}",
         "-t", config["CASEOPS_MOBILE_API_IMAGE"], "apps/api"], log=cache / "build-api.log")
    run(["docker", "run", "--rm", "--name", f"{project}-prepare", "--network", "none",
         "--mount", f"type=bind,source={cache},target=/fixture-state",
         "--mount", f"type=bind,source={REPO / 'scripts/mobile'},target=/mobile-fixture,readonly",
         config["CASEOPS_MOBILE_API_IMAGE"], "python", "/mobile-fixture/local-fixture.py", "prepare"],
        log=cache / "prepare.log")
    print(json.dumps({"stage": "tls-ready", "publicCA": str(cache / "tls/ca.crt"),
                      "platform": config["CASEOPS_MOBILE_PLATFORM"],
                      "apiOrigin": config["CASEOPS_MOBILE_API_ORIGIN"],
                      "webOrigin": config["CASEOPS_MOBILE_WEB_ORIGIN"]}), flush=True)
    compose(cache, config)
    build_web(cache, config, cache / "build-web.log")
    after = {"api": snapshot(API_PATHS), "web": snapshot(WEB_PATHS)}
    write_new(cache / "source-after.json", after)
    assert before == after, "Build inputs changed; do not start stale images"
    print(json.dumps({"stage": "start-real-stack"}), flush=True)
    finish(cache, config, before, args)


def argument_parser():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("up", "extend", "bind-owner", "begin-core-ledger", "resume", "rebuild-api", "certify", "repair-tls", "seed", "prepare-reviews", "probe", "auth-probe", "scanner-probe", "admit-upload", "admit-source", "status", "stop"))
    parser.add_argument("--cache", type=Path, default=DEFAULT_CACHE)
    parser.add_argument("--credentials", type=Path)
    parser.add_argument("--api-port", type=int, default=8443)
    parser.add_argument("--web-port", type=int, default=3443)
    parser.add_argument("--v1-governed-run-id")
    parser.add_argument("--v1-governed-company-slug")
    parser.add_argument("--v1-governed-expires-at")
    parser.add_argument("--mfa", action="store_true")
    parser.add_argument("--udid")
    parser.add_argument("--ios-wda-locale-evidence", type=Path,
                        help="Explicit immutable locale receipt produced after an acknowledged cold WDA session")
    parser.add_argument("--ios-wda-locale-sha256", help="Exact SHA-256 of --ios-wda-locale-evidence; no CLI fallback")
    parser.add_argument("--platform", choices=PLATFORMS, default="android",
                        help="Fixture platform (default: android); must match the saved cache")
    parser.add_argument("--android-transport-mode", choices=("emulator", "usb-reverse"), default=None,
                        help="Explicit Android backend route; absent retains emulator origin policy")
    return parser


if __name__ == "__main__":
    try:
        main(argument_parser().parse_args())
    except Exception as error:
        print(f"Fixture incomplete: {type(error).__name__}; values redacted", file=sys.stderr)
        sys.exit(1)
