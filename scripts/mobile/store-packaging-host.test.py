"""Offline transport/FD controls. Protocol doubles are not process/signing proof."""
import base64
from contextlib import ExitStack
import hashlib
import importlib.util
import io
import json
import os
import shutil
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest
from types import SimpleNamespace
from unittest.mock import patch

def finish_public_process_transition(process, group, cleanup_end, primary, label):
    """Finish only the two public Mac fixtures, retaining every close outcome."""
    cleanup = None
    errors = []
    def retain(_type, error, _traceback):
        if error is not None:
            errors.append(error)
        return error is not None
    if group is not None:
        with ExitStack() as finish_attempt:
            finish_attempt.push(retain)
            cleanup = group.finish(cleanup_end)
    else:
        with ExitStack() as stdin_attempt:
            stdin_attempt.push(retain)
            process.stdin.close()
        with ExitStack() as wait_attempt:
            wait_attempt.push(retain)
            process.wait(timeout=max(.001, cleanup_end-time.monotonic()))
    for stream in (process.stdin, process.stdout, process.stderr):
        with ExitStack() as close_attempt:
            close_attempt.push(retain)
            stream.close()
    selected = primary if primary is not None else errors[0] if errors else None
    if selected is not None:
        if errors or cleanup is not None and not cleanup['complete']:
            selected.add_note('Separate public '+label+' cleanup incomplete: '+','.join(type(error).__name__ for error in errors))
        raise selected
    return cleanup, []


SPEC = importlib.util.spec_from_file_location("store_host", Path(__file__).with_name("store-packaging-host.py"))
M = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(M)
QA_SPEC = importlib.util.spec_from_file_location("ios_local_qa_host", Path(__file__).with_name("ios-local-qa-host.py"))
QA = importlib.util.module_from_spec(QA_SPEC)
QA_SPEC.loader.exec_module(QA)


class ProtocolOnlyGroup:
    """Reaps the real worker; deliberately makes no OS ancestry assertion."""
    def __init__(self, proc, _argv, _cwd, **_kwargs):
        self.proc = proc

    def sample(self, _deadline):
        return {}

    def finish(self, deadline):
        try:
            self.proc.wait(timeout=max(0.001, deadline-time.monotonic()))
            return {"complete": True, "signals": [], "contractOnly": True}
        except subprocess.TimeoutExpired:
            return {"complete": False, "signals": [], "contractOnly": True}


class StoreHostControls(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve()

    def q(self, code="pass", **changes):
        return {"kind": "caseops-local-store-child", "argv": [sys.executable, "-c", code],
                "cwd": str(self.root), "timeoutSeconds": 3, "outputLimit": 1048576,
                "capture": True, "inputBase64": "", "sourceBase64": "", **changes}

    def owner_fixture(self, body=None):
        directory = self.root / "code"
        directory.mkdir()
        target = directory / "store_process_owner.py"
        target.write_bytes(body or Path(M.__file__).with_name("store_process_owner.py").read_bytes())
        return directory, target

    def test_sdk_python_startup_is_exact_and_private_cache_is_not_an_ambient_exemption(self):
        cache = self.root / "cache"
        cache.mkdir(mode=0o500)
        flags = ["-I", "-B", "-S", "-X", "pycache_prefix=" + str(cache)]
        accepted = SimpleNamespace(version_info=(3, 13, 18), flags=SimpleNamespace(isolated=1, no_site=1),
                                   dont_write_bytecode=True, pycache_prefix=str(cache), orig_argv=["python", *flags, "-c", "pass"])
        with patch.dict(M.os.environ, {"CASEOPS_STORE_PYTHON_STARTUP": json.dumps(flags)}), patch.object(M, "sys", accepted):
            self.assertEqual(M.python_startup_flags(), flags)
            for key, changed in (("version_info", (3, 13, 17)), ("dont_write_bytecode", False),
                                 ("pycache_prefix", str(self.root)), ("orig_argv", ["python", "-c", "pass"])):
                with self.subTest(field=key), patch.object(accepted, key, changed):
                    with self.assertRaisesRegex(ValueError, "PACKAGING_PYTHON_STARTUP_IDENTITY"):
                        M.python_startup_flags()
            cache.chmod(0o700)
            with self.assertRaisesRegex(ValueError, "PACKAGING_PYTHON_PRIVATE_CACHE"):
                M.python_startup_flags()
            cache.chmod(0o500)
        for bad in ([], ["-I", "-B", "-S"], ["-I", "-B", "-S", "-X", "arbitrary=/foreign"]):
            with patch.dict(M.os.environ, {"CASEOPS_STORE_PYTHON_STARTUP": json.dumps(bad)}):
                with self.assertRaisesRegex(ValueError, "PACKAGING_PYTHON_STARTUP_FLAGS"):
                    M.python_startup_flags()

    def test_sdk_original_work_and_cleanup_deadlines_reach_the_existing_owner_without_reset(self):
        original = time.monotonic_ns() + 2000000000
        observed = []
        class Group(ProtocolOnlyGroup):
            def __init__(inner, proc, argv, cwd, **kwargs):
                observed.append((list(argv), kwargs["deadline"]))
                super().__init__(proc, argv, cwd, **kwargs)
            def sample(inner, deadline):
                observed.append(deadline)
                return super().sample(deadline)
        cache = self.root / "cache"
        cache.mkdir(mode=0o500)
        flags = ["-I", "-B", "-S", "-X", "pycache_prefix=" + str(cache)]
        with patch.object(M, "python_startup_flags", return_value=flags), patch.dict(M.__dict__, {"__caseops_store_work_end_ns__": original}):
            result = M.run(self.q(timeoutSeconds=10), {"OwnedGroup": Group})
        self.assertEqual(result["exitCode"], 0)
        self.assertTrue(result["cleanup"]["complete"])
        self.assertEqual(result["originalWorkEndNs"], str(original))
        self.assertEqual(observed[0][0][1:6], flags)
        self.assertLessEqual(observed[0][1], (original + 30000000000) / 1000000000)
        self.assertTrue(all(deadline <= original / 1000000000 for deadline in observed[1:]))
        for value in (None, True, time.monotonic_ns() - 1, time.monotonic_ns() + 1801000000000):
            with self.subTest(value=value), patch.object(M, "python_startup_flags", return_value=flags), \
                    patch.dict(M.__dict__, {"__caseops_store_work_end_ns__": value}), patch.object(M.subprocess, "Popen") as dispatch:
                with self.assertRaisesRegex(ValueError, "PACKAGING_ORIGINAL_WORK_END_REQUIRED"):
                    M.run(self.q(), {"OwnedGroup": Group})
                dispatch.assert_not_called()
        for value in (1, 999, 1000, 800000000000000):
            converted = M.deadline_seconds(value)
            numerator, denominator = converted.as_integer_ratio()
            self.assertLessEqual(numerator * 1000000000, value * denominator)
        with self.assertRaisesRegex(ValueError, "PACKAGING_DEADLINE_ROUNDING"):
            M.deadline_seconds(999999999999999999999999999999)

    def test_anonymous_source_is_seekable_same_owned_fd_and_closes(self):
        source = b"class PublicSyntheticSource {}\n"
        held = M.source_descriptor(source, str(self.root))
        fd = held.fileno()
        observed = os.fstat(fd)
        self.assertEqual(observed.st_nlink, 0)
        self.assertEqual(observed.st_uid, os.getuid())
        self.assertEqual(observed.st_mode & 0o077, 0)
        self.assertEqual(os.read(fd, len(source)+1), source)
        os.lseek(fd, 0, 0)
        self.assertEqual(os.read(fd, len(source)+1), source)
        self.assertEqual(tuple(getattr(os.fstat(fd), k) for k in M.FIELDS), held.caseops_frame)
        held.close()
        with self.assertRaises(OSError):
            os.fstat(fd)

    def test_anonymous_source_write_and_fstat_failures_close_real_fd(self):
        actual = M.tempfile.TemporaryFile
        handles = []
        def temporary(*args, **kwargs):
            handle = actual(*args, **kwargs)
            handles.append(handle)
            return handle
        for name in ("write", "fstat"):
            with self.subTest(stage=name), patch.object(M.tempfile, "TemporaryFile", side_effect=temporary), patch.object(M.os, name, side_effect=OSError("synthetic")):
                with self.assertRaises(OSError):
                    M.source_descriptor(b"PUBLIC", str(self.root))
            self.assertTrue(handles[-1].closed)

    def test_exact_request_and_stdin_roundtrip_are_bounded(self):
        q = self.q(inputBase64=base64.b64encode(b"public fixture").decode())
        value, data = M.request(json.dumps(q).encode())
        self.assertEqual(value, q)
        self.assertEqual(data, b"public fixture")
        with self.assertRaises(ValueError):
            M.request(b"x" * 2097153)

    def test_unknown_fields_relative_commands_boolean_timeout_and_bad_base64_refuse(self):
        for extra in ({"unknown": "SYNTHETIC_PRIVATE_MARKER"}, {"argv": ["relative"]},
                      {"timeoutSeconds": True}, {"timeoutSeconds": 1801},
                      {"outputLimit": 67108865}, {"capture": "true"}, {"inputBase64": "!"}):
            with self.subTest(extra=list(extra)):
                with self.assertRaises((ValueError, TypeError)):
                    M.request(json.dumps(self.q(**extra)).encode())

    def test_stream_capture_uses_limit_plus_one_and_never_reflects_overflow(self):
        stream = M.StreamCapture(64, True)
        stream.drain(io.BytesIO(b"SYNTHETIC_PRIVATE_MARKER" * 100))
        result = stream.result()
        self.assertEqual(result["bytes"], 65)
        self.assertTrue(stream.exceeded.is_set())
        self.assertNotIn("base64", result)
        self.assertNotIn("SYNTHETIC_PRIVATE_MARKER", json.dumps(result))

    def test_successful_stderr_is_retained_and_exit_zero_is_not_rejected(self):
        q = self.q("import sys;sys.stderr.write('SYNTHETIC_SUCCESS');sys.stdout.write('public')")
        result = M.run(q, {"OwnedGroup": ProtocolOnlyGroup})
        self.assertEqual(result["exitCode"], 0)
        self.assertEqual(result["workerExitCode"], 0)
        self.assertTrue(result["cleanup"]["complete"])
        self.assertEqual(base64.b64decode(result["stderr"]["base64"]), b"SYNTHETIC_SUCCESS")
        self.assertEqual(result["stderr"]["sha256"], hashlib.sha256(b"SYNTHETIC_SUCCESS").hexdigest())
        self.assertTrue(result["streamCleanupComplete"])

    def test_nonzero37_status_is_the_actual_tool_status_not_wrapper_transport_success(self):
        result = M.run(self.q("import sys;sys.exit(37)"), {"OwnedGroup": ProtocolOnlyGroup})
        self.assertEqual(result["exitCode"], 37)
        self.assertEqual(result["workerExitCode"], 37)
        self.assertTrue(result["cleanup"]["complete"])
        self.assertTrue(result["workerDispatched"])

    def test_each_stream_body_is_bounded_even_when_tool_overflows(self):
        result = M.run(self.q("import sys;sys.stdout.write('x'*200000)", outputLimit=64), {"OwnedGroup": ProtocolOnlyGroup})
        self.assertTrue(result["outputExceeded"])
        self.assertLessEqual(result["stdout"]["bytes"], 65)
        self.assertLessEqual(result["stderr"]["bytes"], 65)
        self.assertTrue(result["cleanup"]["complete"])

    def test_unadmitted_worker_never_receives_command_and_is_not_signalled(self):
        marker = self.root / "must-not-exist"
        def refuse(*_args, **_kwargs):
            raise ValueError("SYNTHETIC_OWNERSHIP_REFUSAL")
        q = self.q("from pathlib import Path;Path(" + repr(str(marker)) + ").write_text('effect')")
        result = M.run(q, {"OwnedGroup": refuse})
        self.assertFalse(result["workerDispatched"])
        self.assertFalse(marker.exists())
        self.assertFalse(result["cleanup"]["complete"])
        self.assertEqual(result["cleanup"]["signals"], [])
        self.assertIn(result["workerExitCode"], (1, 70))

    def test_failed_process_creation_closes_both_status_descriptors(self):
        actual_pipe = os.pipe
        descriptors = []
        def pipe():
            pair = actual_pipe()
            descriptors.extend(pair)
            return pair
        with patch.object(M.os, "pipe", side_effect=pipe), patch.object(M.subprocess, "Popen", side_effect=OSError("synthetic")):
            with self.assertRaises(OSError):
                M.run(self.q(), {"OwnedGroup": ProtocolOnlyGroup})
        self.assertEqual(len(descriptors), 4)
        for fd in descriptors:
            with self.assertRaises(OSError):
                os.fstat(fd)

    def test_exact_frozen_owner_source_is_compiled_from_checked_fd_and_closed(self):
        actual_close = os.close
        closed = []
        def close(fd):
            closed.append(fd)
            return actual_close(fd)
        with patch.object(M.os, "close", side_effect=close):
            module = M.owner_module()
        self.assertIn("OwnedGroup", module)
        self.assertEqual(len(closed), 1)
        with self.assertRaises(OSError):
            os.fstat(closed[0])
        raw = Path(M.__file__).with_name("store_process_owner.py").read_bytes()
        self.assertEqual(hashlib.sha256(raw).hexdigest(), M.OWNER_SHA256)
        self.assertIn(b"outerConvergenceInventoryLimit", raw)

    def test_owner_growth_and_initial_fstat_failure_refuse_with_closed_fd(self):
        directory, target = self.owner_fixture()
        actual_read, actual_close, actual_fstat = os.read, os.close, os.fstat
        observed = {"closed": None, "bytes": 0, "grew": False}
        original_size = target.stat().st_size
        def read(fd, count):
            if not observed["grew"]:
                with target.open("ab") as f:
                    f.write(b"x" * 100)
                observed["grew"] = True
            data = actual_read(fd, count)
            observed["bytes"] += len(data)
            return data
        def close(fd):
            observed["closed"] = fd
            return actual_close(fd)
        with patch.object(M, "__file__", str(directory / "host.py")), patch.object(M.os, "read", side_effect=read), patch.object(M.os, "close", side_effect=close):
            with self.assertRaises(ValueError):
                M.owner_module()
        self.assertEqual(observed["bytes"], original_size+1)
        with self.assertRaises(OSError):
            actual_fstat(observed["closed"])
        with patch.object(M, "__file__", str(directory / "host.py")), patch.object(M.os, "fstat", side_effect=OSError("synthetic")), patch.object(M.os, "close", side_effect=close):
            with self.assertRaises(OSError):
                M.owner_module()
        with self.assertRaises(OSError):
            actual_fstat(observed["closed"])

    def test_late_owner_parent_symlink_to_same_inode_refuses_and_closes(self):
        directory, target = self.owner_fixture()
        original = target.stat().st_ino
        actual_read, actual_close = os.read, os.close
        state = {"moved": False, "closed": None}
        def read(fd, count):
            if not state["moved"]:
                directory.rename(self.root / "moved")
                directory.symlink_to(self.root / "moved", target_is_directory=True)
                state["moved"] = True
            return actual_read(fd, count)
        def close(fd):
            state["closed"] = fd
            return actual_close(fd)
        with patch.object(M, "__file__", str(directory / "host.py")), patch.object(M.os, "read", side_effect=read), patch.object(M.os, "close", side_effect=close):
            with self.assertRaises(ValueError):
                M.owner_module()
        self.assertEqual((self.root / "moved/store_process_owner.py").stat().st_ino, original)
        with self.assertRaises(OSError):
            os.fstat(state["closed"])

    def test_changed_owner_hash_and_noncanonical_alias_refuse_before_compile(self):
        directory, target = self.owner_fixture(b"raise SystemExit('MUST_NOT_EXECUTE')\n")
        with patch.object(M, "__file__", str(directory / "host.py")):
            with self.assertRaises(ValueError):
                M.owner_module()
        alias = self.root / "alias"
        alias.symlink_to(directory, target_is_directory=True)
        with patch.object(M, "__file__", str(alias / "host.py")):
            with self.assertRaises(ValueError):
                M.owner_module()


class IosLocalQaControls(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve()

    def q(self, code="pass", **extra):
        return {"kind": "caseops-local-ios-qa-child", "scope": "public-local-qa-only", "deadlineEpochMs": int(time.time()*1000)+35000,
                "argv": [sys.executable, "-c", code], "cwd": str(self.root), "timeoutSeconds": 3,
                "outputLimit": 1048576, "capture": True, "inputBase64": "", "sourceBase64": "", **extra}

    def run_q(self, value, group=ProtocolOnlyGroup):
        checked, deadline, host = QA.request(json.dumps(value).encode(), M)
        return QA.run(checked, deadline, host, {"OwnedGroup": group})

    def test_qa_request_rejects_store_signing_scope_and_unbounded_fields_before_dependency_io(self):
        with patch.object(QA, "host_dependency", side_effect=AssertionError("MUST_NOT_READ")) as reader:
            for extra in ({"kind": "caseops-local-store-child"}, {"scope": "store-signing"}, {"privateProfile": "MUST_NOT_READ"}, {"deadlineEpochMs": True}):
                with self.subTest(field=list(extra)), self.assertRaises(ValueError):
                    QA.request(json.dumps(self.q(**extra)).encode())
            self.assertEqual(reader.call_count, 0)
        for extra in ({"timeoutSeconds": True}, {"timeoutSeconds": 1801}, {"outputLimit": 67108865}, {"inputBase64": "!"}):
            with self.subTest(field=list(extra)), self.assertRaises((ValueError, TypeError)):
                QA.request(json.dumps(self.q(**extra)).encode(), M)

    def test_qa_natural_wait_never_samples_live_descendants_and_retains_actual37_and_stderr(self):
        class NoLiveSample(ProtocolOnlyGroup):
            def sample(self, _deadline):
                raise AssertionError("LIVE_SAMPLE_FORBIDDEN")
        result = self.run_q(self.q("import sys;sys.stderr.write('PUBLIC_DIAGNOSTIC');sys.exit(37)"), NoLiveSample)
        self.assertEqual((result["exitCode"], result["workerExitCode"]), (37, 37))
        self.assertTrue(result["cleanup"]["complete"])
        self.assertEqual(base64.b64decode(result["stderr"]["base64"]), b"PUBLIC_DIAGNOSTIC")
        self.assertFalse(result["liveDescendantInventory"])
        self.assertFalse(result["exhaustiveLifetimeOrDetachedProof"])

    def test_qa_persistent_parent_admission_precedes_any_command_dispatch(self):
        marker = self.root / "UNADMITTED"
        def refuse(*_args, **_kwargs):
            raise ValueError("ADMISSION_REFUSED")
        result = self.run_q(self.q("from pathlib import Path;Path(" + repr(str(marker)) + ").write_text('PUBLIC')"), refuse)
        self.assertFalse(result["workerDispatched"])
        self.assertFalse(marker.exists())
        self.assertFalse(result["cleanup"]["complete"])
        self.assertEqual(result["cleanup"]["signals"], [])

    def test_qa_actual_host_dependency_uses_held_checked_bytes_and_closes_its_descriptor(self):
        closed = []
        actual = os.close
        def close(fd):
            closed.append(fd)
            return actual(fd)
        with patch.object(QA.os, "close", side_effect=close):
            host = QA.host_dependency(time.monotonic()+5)
        self.assertEqual(hashlib.sha256(host.host_program()).hexdigest(), QA.HOST_SHA256)
        self.assertEqual(QA.HOST_SHA256, hashlib.sha256(Path(M.__file__).read_bytes()).hexdigest())
        self.assertEqual(len(closed), 1)
        with self.assertRaises(OSError):
            os.fstat(closed[0])

    def test_qa_host_dependency_growth_read_failure_and_late_same_inode_parent_alias_refuse_and_close(self):
        original = Path(M.__file__).read_bytes()
        real_read, real_close = os.read, os.close
        for stage in ("growth", "read-failure", "namespace"):
            directory = self.root / stage
            directory.mkdir()
            target = directory / "store-packaging-host.py"
            target.write_bytes(original)
            state = {"first": True, "closed": None, "bytes": 0}
            def read(fd, size):
                if state["first"]:
                    state["first"] = False
                    if stage == "read-failure":
                        raise OSError("SYNTHETIC")
                    if stage == "growth":
                        with target.open("ab") as stream:
                            stream.write(b"x"*100)
                    else:
                        directory.rename(self.root / (stage+"-moved"))
                        directory.symlink_to(self.root / (stage+"-moved"), target_is_directory=True)
                body = real_read(fd, size); state["bytes"] += len(body)
                return body
            def close(fd):
                state["closed"] = fd
                return real_close(fd)
            with self.subTest(stage=stage), patch.object(QA, "__file__", str(directory / "ios-local-qa-host.py")), patch.object(QA.os, "read", side_effect=read), patch.object(QA.os, "close", side_effect=close):
                with self.assertRaises((ValueError, OSError)):
                    QA.host_dependency(time.monotonic()+5)
            self.assertLessEqual(state["bytes"], len(original)+1)
            with self.assertRaises(OSError):
                os.fstat(state["closed"])

    def test_qa_zero_progress_source_write_is_finite_and_never_dispatches(self):
        with patch.object(QA.os, "write", return_value=0):
            result = self.run_q(self.q())
        self.assertFalse(result["workerDispatched"])
        self.assertEqual(result["failureClass"], "ValueError")
        self.assertTrue(result["streamCleanupComplete"])

    def test_qa_failed_process_creation_closes_all_status_and_source_descriptors(self):
        actual = os.pipe; descriptors = []
        def pipe():
            pair = actual(); descriptors.extend(pair)
            return pair
        with patch.object(QA.os, "pipe", side_effect=pipe), patch.object(QA.subprocess, "Popen", side_effect=OSError("SYNTHETIC")):
            with self.assertRaises(OSError):
                self.run_q(self.q())
        self.assertEqual(len(descriptors), 4)
        for fd in descriptors:
            with self.assertRaises(OSError):
                os.fstat(fd)

    def test_qa_streams_keep_the_original_limit_plus_one_and_do_not_reflect_overflow(self):
        result = self.run_q(self.q("import sys;sys.stdout.write('PUBLIC'*10000)", outputLimit=64))
        self.assertTrue(result["outputExceeded"])
        self.assertEqual(result["stdout"]["bytes"], 65)
        self.assertNotIn("base64", result["stdout"])
        self.assertTrue(result["cleanup"]["complete"])


class ProcessOwnerIdentityControls(unittest.TestCase):
    """Portable identity doubles; these do not claim native OS admission."""
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve()
        self.owner = M.owner_module()
        self.owner['os'] = type('PublicOs',(),{'getpid':staticmethod(lambda:100),'getuid':staticmethod(lambda:501)})()

    def fixture(self):
        before = {'pid':424242, 'ppid':100, 'pgid':424242,
                  'uid':501, 'createdUtc':'2026-11-30T00:00:00.000001Z',
                  'cwd':str(self.root), 'executable':str(Path(sys.executable).resolve()),
                  'argv':[sys.executable, '-c', 'PUBLIC_IDENTITY_FIXTURE']}
        class Backend:
            def __init__(self):
                self.values = {424242:dict(before, argv=list(before['argv']))}
                self.parent_present = True
                self.extra = {}
                self.signals = []
            def identity(self, pid, _deadline):
                value = self.values.get(pid)
                return None if value is None else dict(value, argv=list(value['argv']))
            def snapshot(self, _deadline):
                rows = {pid:{k:v[k] for k in ('pid','ppid','pgid')} for pid,v in self.values.items()}
                if self.parent_present:
                    rows[100] = {'pid':100, 'ppid':99, 'pgid':100}
                rows.update(self.extra)
                return rows
            def signal_group(self, group, sig):
                self.signals.append((group,sig))
                raise AssertionError('FAKE_MUST_NOT_SIGNAL')
        process = type('Process', (), {'pid':424242, 'poll':lambda self:None})()
        backend = Backend()
        return before,process,backend,time.monotonic()+3

    def test_cwd_transition_preserves_every_other_lifetime_identity_field(self):
        self.assertEqual(self.owner['_STABLE'], ('pid','pgid','uid','createdUtc'))
        before,process,backend,end = self.fixture()
        group = self.owner['OwnedGroup'](process,before['argv'],self.root,deadline=end,backend=backend)
        backend.values[process.pid]['cwd'] = str(self.root.parent)
        current = group._admit_snapshot(backend.snapshot(end),end)
        self.assertEqual(current[process.pid]['cwd'],str(self.root.parent))
        self.assertEqual(group.records[process.pid]['cwd'],str(self.root))
        # Image and argument observations are mutable across same-process exec.
        backend.values[process.pid]['executable'] = str(self.root/'different-tool')
        backend.values[process.pid]['argv'] = before['argv']+['extra']
        changed_image = group._admit_snapshot(backend.snapshot(end),end)
        self.assertEqual(changed_image[process.pid]['executable'],str(self.root/'different-tool'))
        self.assertEqual(changed_image[process.pid]['argv'],before['argv']+['extra'])
        self.assertEqual(group.records[process.pid]['executable'],before['executable'])
        self.assertEqual(group.records[process.pid]['argv'],before['argv'])
        legacy = ('pid','pgid','uid','createdUtc','executable','argv')
        with patch.dict(self.owner,{'_STABLE':legacy}):
            with self.assertRaisesRegex(self.owner['OwnershipError'],'OWNED_PROCESS_IDENTITY_CHANGED'):
                group._admit_snapshot(backend.snapshot(end),end)
        changes = {'pid':424243,'pgid':424243,'uid':501+1,
                   'createdUtc':'2026-11-30T00:00:00.000002Z'}
        for key,value in changes.items():
            with self.subTest(field=key):
                before,process,backend,end = self.fixture()
                group = self.owner['OwnedGroup'](process,before['argv'],self.root,deadline=end,backend=backend)
                backend.values[process.pid][key] = value
                with self.assertRaisesRegex(self.owner['OwnershipError'],'OWNED_PROCESS_IDENTITY_CHANGED'):
                    group._admit_snapshot(backend.snapshot(end),end)
                self.assertEqual(backend.signals,[])

    def test_initial_command_and_working_directory_admission_stays_exact(self):
        for key in ('cwd','executable','argv','ppid','pgid','uid'):
            with self.subTest(field=key):
                before,process,backend,end = self.fixture()
                values = {'cwd':str(self.root.parent),'executable':str(self.root/'other'),
                          'argv':before['argv']+['extra'],'ppid':100+1,
                          'pgid':424243,'uid':501+1}
                backend.values[process.pid][key] = values[key]
                with self.assertRaises(self.owner['OwnershipError']):
                    self.owner['OwnedGroup'](process,before['argv'],self.root,deadline=end,backend=backend)
                self.assertEqual(backend.signals,[])

    def test_observed_own_group_transition_requires_exact_lifetime_and_known_members(self):
        def prepared():
            before,process,backend,end = self.fixture()
            group = self.owner['OwnedGroup'](process,before['argv'],self.root,deadline=end,backend=backend)
            child = dict(before,pid=424243,ppid=process.pid,
                         createdUtc='2026-11-30T00:00:00.000003Z')
            backend.values[child['pid']] = child
            group.sample(end)
            return before,process,backend,end,group,child['pid']
        before,process,backend,end,group,pid = prepared()
        backend.values[pid]['pgid'] = pid
        current = group.sample(end)
        self.assertEqual(current[pid]['pgid'],pid)
        self.assertEqual(group.records[pid]['pgid'],process.pid)
        self.assertEqual(group.group_migrations[pid]['pgid'],pid)
        self.assertEqual(group.sample(end)[pid]['pgid'],pid)
        backend.values[pid]['pgid'] = process.pid
        with self.assertRaisesRegex(self.owner['OwnershipError'],'OWNED_PROCESS_IDENTITY_CHANGED'):
            group.sample(end)
        self.assertEqual(backend.signals,[])
        for variant in ('root','foreign-group','birth','uid','pid','foreign-parent',
                        'unknown-member','changed-known-member','fresh-unknown-member'):
            with self.subTest(variant=variant):
                before,process,backend,end,group,pid = prepared()
                if variant=='changed-known-member':
                    backend.values[424244] = dict(before,pid=424244,ppid=pid,
                        createdUtc='2026-11-30T00:00:00.000004Z')
                    group.sample(end)
                backend.values[pid]['pgid'] = pid
                code = 'OWNED_PROCESS_IDENTITY_CHANGED'
                if variant=='root':backend.values[process.pid]['pgid']=pid
                elif variant=='foreign-group':backend.values[pid]['pgid']=999999
                elif variant=='birth':backend.values[pid]['createdUtc']='2026-11-30T00:00:00.000005Z'
                elif variant=='uid':backend.values[pid]['uid']=502
                elif variant=='pid':backend.values[pid]['pid']=424245
                elif variant=='foreign-parent':
                    backend.values[pid]['ppid']=999999;code='OWNED_PROCESS_ANCESTRY_CHANGED'
                elif variant=='unknown-member':
                    backend.extra[424244]={'pid':424244,'ppid':pid,'pgid':pid}
                    code='OWNED_GROUP_TRANSITION_HAS_UNOBSERVED_MEMBER'
                elif variant=='changed-known-member':backend.values[424244]['pgid']=pid
                rows=backend.snapshot(end)
                if variant=='fresh-unknown-member':
                    original=backend.snapshot
                    backend.snapshot=lambda deadline: original(deadline) | {424244:{'pid':424244,'ppid':pid,'pgid':pid}}
                    code='OWNED_GROUP_TRANSITION_HAS_UNOBSERVED_MEMBER'
                with self.assertRaisesRegex(self.owner['OwnershipError'],code):
                    group._admit_snapshot(rows,end)
                self.assertEqual(group.group_migrations,{})
                self.assertEqual(backend.signals,[])

    def test_foreign_ancestry_and_pid_reuse_remain_unadmitted(self):
        for parent in (1,999999):
            with self.subTest(parent=parent):
                before,process,backend,end = self.fixture()
                group = self.owner['OwnedGroup'](process,before['argv'],self.root,deadline=end,backend=backend)
                backend.values[process.pid]['ppid'] = parent
                with self.assertRaisesRegex(self.owner['OwnershipError'],'OWNED_PROCESS_ANCESTRY_CHANGED'):
                    group._admit_snapshot(backend.snapshot(end),end)
                self.assertEqual(backend.signals,[])
        before,process,backend,end = self.fixture()
        group = self.owner['OwnedGroup'](process,before['argv'],self.root,deadline=end,backend=backend)
        backend.parent_present = False
        backend.values[process.pid]['ppid'] = 1
        self.assertEqual(group._admit_snapshot(backend.snapshot(end),end)[process.pid]['ppid'],1)
        before,process,backend,end = self.fixture()
        group = self.owner['OwnedGroup'](process,before['argv'],self.root,deadline=end,backend=backend)
        backend.extra[424243] = {'pid':424243,'ppid':999999,'pgid':424242}
        with self.assertRaisesRegex(self.owner['OwnershipError'],'PROCESS_GROUP_HAS_UNADMITTED_MEMBER'):
            group.sample(end)
        self.assertEqual(set(group.records),{424242})
        self.assertEqual(backend.signals,[])
        before,process,backend,end = self.fixture()
        group = self.owner['OwnedGroup'](process,before['argv'],self.root,deadline=end,backend=backend)
        backend.values[424243] = dict(before,pid=424243,ppid=424242,uid=501+1)
        with self.assertRaisesRegex(self.owner['OwnershipError'],'OWNED_DESCENDANT_ADMISSION_REFUSED'):
            group._admit_snapshot(backend.snapshot(end),end)
        self.assertEqual(set(group.records),{424242})
        self.assertEqual(backend.signals,[])


@unittest.skipUnless(sys.platform == 'darwin','actual MacBackend/Bash identity proof requires macOS')
class ProcessOwnerMacControls(unittest.TestCase):
    def test_real_observed_descendant_can_form_its_own_process_group(self):
        import select
        owner = M.owner_module()
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            started = time.monotonic();body_end = started+10;cleanup_end = started+20
            child_source = ('import json,os,sys\nprint("READY",flush=True)\n'
                            'command=sys.stdin.readline()\nif command!="GO\\n": sys.exit(64)\n'
                            'os.setpgid(0,0)\n'
                            'print(json.dumps({"pid":os.getpid(),"pgid":os.getpgrp()}),flush=True)\n'
                            'sys.stdin.readline()\n')
            source = ('import json,os,signal,subprocess,sys\n'
                      'child=subprocess.Popen([sys.executable,"-I","-B","-S","-c",sys.argv[1]],'
                      'stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)\n'
                      'ready=child.stdout.readline()\nif ready!="READY\\n": sys.exit(65)\n'
                      'def stop(*_):\n child.wait(timeout=8)\n sys.exit(0)\n'
                      'signal.signal(signal.SIGTERM,stop)\n'
                      'print(json.dumps({"root":os.getpid(),"child":child.pid}),flush=True)\n'
                      'command=sys.stdin.readline()\nif command!="GO\\n": sys.exit(66)\n'
                      'child.stdin.write("GO\\n"); child.stdin.flush()\n'
                      'ack=child.stdout.readline()\nprint(ack,end="",flush=True)\n'
                      'command=sys.stdin.readline()\nif command!="EXIT\\n": sys.exit(67)\n'
                      'child.stdin.write("EXIT\\n"); child.stdin.flush()\nchild.wait(timeout=8)\n')
            argv = [sys.executable,'-I','-B','-S','-c',source,child_source]
            process = subprocess.Popen(argv,cwd=root,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,
                env={'PATH':'/usr/bin:/bin','HOME':str(root),'LANG':'C','LC_ALL':'C'},start_new_session=True)
            group = None;primary = None;cleanup = None;close_errors = [];before = after = None
            def line():
                result = bytearray()
                for _ in range(128):
                    remaining = body_end-time.monotonic()
                    self.assertGreater(remaining,0)
                    ready,_,_ = select.select([process.stdout.fileno()],[],[],min(.1,remaining))
                    if not ready:continue
                    part = os.read(process.stdout.fileno(),256)
                    self.assertTrue(part)
                    result.extend(part)
                    self.assertLessEqual(len(result),1024)
                    if result.endswith(b'\n'):return json.loads(result)
                raise AssertionError('PUBLIC_GROUP_ACK_BOUND')
            try:
                os.set_blocking(process.stdout.fileno(),False)
                ready = line()
                self.assertEqual(ready['root'],process.pid)
                group = owner['OwnedGroup'](process,argv,str(root),deadline=body_end)
                observed = group.sample(body_end)
                before = dict(observed[ready['child']])
                print(json.dumps({'kind':'caseops-public-process-group-fixture-ready','rootPid':process.pid,'childPid':ready['child']},separators=(',',':')))
                self.assertEqual(before['pgid'],process.pid)
                process.stdin.write(b'GO\n');process.stdin.flush()
                changed = line()
                self.assertEqual(changed,{'pid':ready['child'],'pgid':ready['child']})
                after = group.backend.identity(ready['child'],body_end)
                for key in ('pid','uid','createdUtc'):self.assertEqual(before[key],after[key])
                self.assertFalse(owner['same_process'](before,after))
                observed = group.sample(body_end)
                self.assertEqual(observed[ready['child']]['pgid'],ready['child'])
                self.assertEqual(group.records[ready['child']]['pgid'],process.pid)
            except BaseException as error:
                primary = error
                raise
            finally:
                if primary is not None and process.poll() is None:
                    try:
                        process.stdin.write(b'EXIT\n');process.stdin.flush()
                        process.wait(timeout=max(.001,cleanup_end-time.monotonic()))
                    except BaseException as error:
                        primary.add_note('Separate public process-group fixture release: '+type(error).__name__)
                cleanup, close_errors = finish_public_process_transition(process, group, cleanup_end, primary, 'process-group')
            self.assertEqual(close_errors,[])
            self.assertTrue(cleanup['complete'])
            self.assertTrue(cleanup['rootReaped'])
            self.assertEqual(cleanup['processGroupTransitions'],[{
                'pid':before['pid'],'fromPgid':before['pgid'],'toPgid':after['pgid'],
                'uid':before['uid'],'createdUtc':before['createdUtc']}])
            self.assertEqual({value['pid']:value['pgid'] for value in cleanup['ownedIdentities']},
                             {process.pid:process.pid,before['pid']:before['pgid']})
            self.assertEqual({x['pgid'] for x in cleanup['signals']},{process.pid,ready['child']})
            self.assertTrue(all(x['signal']=='SIGTERM' for x in cleanup['signals']))
            self.assertEqual(process.returncode,0)
            fresh = group.backend.snapshot(cleanup_end)
            self.assertFalse(any(row['pgid'] in (process.pid,ready['child']) for row in fresh.values()))
            print(json.dumps({'kind':'caseops-real-descendant-process-group-regression',
                'before':owner['public_identity'](before),'after':owner['public_identity'](after),
                'bothOriginalAndMigratedGroupsAbsent':True,'cleanup':cleanup},separators=(',',':')))

    def test_real_bash_directory_transition_keeps_admitted_lifetime_identity(self):
        import select
        owner = M.owner_module()
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            first,second = root/'first',root/'second'
            first.mkdir();second.mkdir()
            started = time.monotonic();body_end = started+10;cleanup_end = started+20
            script = 'printf "READY\\n"; IFS= read -r command; test "$command" = GO || exit 64; cd -- "$1" || exit 65; printf "ACK\\n"; IFS= read -r command; test "$command" = EXIT || exit 66'
            argv = ['/bin/bash','--noprofile','--norc','-c',script,'caseops-public-cwd-transition',str(second)]
            process = subprocess.Popen(argv,cwd=first,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,
                env={'PATH':'/usr/bin:/bin','HOME':str(root),'LANG':'C','LC_ALL':'C'},start_new_session=True)
            group = None;primary = None;cleanup = None;close_errors = [];before = after = None
            def line():
                result = bytearray()
                for _ in range(128):
                    remaining = body_end-time.monotonic()
                    self.assertGreater(remaining,0)
                    ready,_,_ = select.select([process.stdout.fileno()],[],[],min(.1,remaining))
                    if not ready:continue
                    try:part = os.read(process.stdout.fileno(),32)
                    except BlockingIOError:continue
                    self.assertTrue(part)
                    result.extend(part)
                    self.assertLessEqual(len(result),32)
                    if result.endswith(b'\n'):return bytes(result)
                raise AssertionError('PUBLIC_BASH_ACK_BOUND')
            try:
                os.set_blocking(process.stdout.fileno(),False)
                ready = line()
                self.assertEqual(ready,b'READY\n')
                group = owner['OwnedGroup'](process,argv,str(first),deadline=body_end)
                before = dict(group.records[process.pid])
                process.stdin.write(b'GO\n');process.stdin.flush()
                acknowledged = line()
                self.assertEqual(acknowledged,b'ACK\n')
                after = group.backend.identity(process.pid,body_end)
                self.assertEqual((before['cwd'],after['cwd']),(str(first),str(second)))
                for key in owner['_STABLE']:self.assertEqual(before[key],after[key])
                legacy = ('pid','pgid','uid','createdUtc','cwd','executable','argv')
                with patch.dict(owner,{'_STABLE':legacy}):
                    with self.assertRaisesRegex(owner['OwnershipError'],'OWNED_PROCESS_IDENTITY_CHANGED'):
                        group._admit_snapshot(group.backend.snapshot(body_end),body_end)
                observed = group.sample(body_end)
                self.assertEqual(observed[process.pid]['cwd'],str(second))
                self.assertEqual(group.records[process.pid]['cwd'],str(first))
                # Context names may be unlinked without changing the admitted
                # kernel lifetime. Strict declared-root admission is separate.
                for expected_argv, expected_cwd in (
                        (argv, root/'missing-cwd'),
                        ([str(root/'missing-executable'), *argv[1:]], second)):
                    refused = owner['OwnedGroup'].__new__(owner['OwnedGroup'])
                    with self.assertRaises(FileNotFoundError):
                        owner['OwnedGroup'].__init__(refused,process,expected_argv,
                            str(expected_cwd),deadline=body_end,backend=group.backend)
                    self.assertEqual(refused.records,{})
                alias = root/'cwd-alias'
                alias.symlink_to(second,target_is_directory=True)
                alias_group = owner['OwnedGroup'](process,argv,str(alias),
                    deadline=body_end,backend=group.backend)
                self.assertEqual(alias_group.records[process.pid]['cwd'],str(second))
                alias.unlink()
                # Simulate ONLY the kernel's observational image pathname;
                # this is not an actual unlink of an executable image.
                image = root/'unlinked-image-context'
                self.assertFalse(image.exists())
                actual_pidpath = group.backend.lib.proc_pidpath
                def missing_image(pid, buffer, size):
                    self.assertEqual(pid,process.pid)
                    self.assertGreater(actual_pidpath(pid,buffer,size),0)
                    encoded = os.fsencode(image)+b'\0'
                    self.assertLessEqual(len(encoded),size)
                    owner['ctypes'].memmove(buffer,encoded,len(encoded))
                    return len(encoded)
                with patch.object(group.backend.lib,'proc_pidpath',side_effect=missing_image):
                    image_context = group.sample(body_end)[process.pid]
                    self.assertEqual(image_context['executable'],str(image))
                    self.assertEqual(image_context['cwd'],str(second))
                    self.assertEqual(image_context['argv'],after['argv'])
                    for key in owner['_STABLE']:
                        self.assertEqual(before[key],image_context[key])
                    refused_image = owner['OwnedGroup'].__new__(owner['OwnedGroup'])
                    with self.assertRaises(FileNotFoundError):
                        owner['OwnedGroup'].__init__(refused_image,process,
                            [str(image),*argv[1:]],str(second),deadline=body_end,
                            backend=group.backend)
                    self.assertEqual(refused_image.records,{})
                restored = group.sample(body_end)[process.pid]
                self.assertEqual(restored['executable'],after['executable'])
                self.assertEqual(group.records[process.pid]['executable'],before['executable'])
                second.rmdir()
                self.assertFalse(second.exists())
                self.assertIsNone(process.poll())
                with self.assertRaises(FileNotFoundError):
                    second.resolve(strict=True)
                unlinked = group.sample(body_end)[process.pid]
                self.assertEqual(unlinked['cwd'],str(second))
                self.assertEqual(unlinked['executable'],after['executable'])
                self.assertEqual(unlinked['argv'],after['argv'])
                for key in owner['_STABLE']:
                    self.assertEqual(before[key],unlinked[key])
                self.assertEqual(group.records[process.pid]['cwd'],str(first))
                refused = owner['OwnedGroup'].__new__(owner['OwnedGroup'])
                with self.assertRaises(FileNotFoundError):
                    owner['OwnedGroup'].__init__(refused,process,argv,str(second),
                        deadline=body_end,backend=group.backend)
                self.assertEqual(refused.records,{})
                process.stdin.write(b'EXIT\n');process.stdin.flush()
                exit_code = process.wait(timeout=max(.001,body_end-time.monotonic()))
                self.assertEqual(exit_code,0)
            except BaseException as error:
                primary = error
                raise
            finally:
                cleanup, close_errors = finish_public_process_transition(process, group, cleanup_end, primary, 'Bash')
            self.assertEqual(close_errors,[])
            self.assertTrue(cleanup['complete'])
            self.assertTrue(cleanup['rootReaped'])
            self.assertEqual(cleanup['signals'],[])
            self.assertEqual(process.returncode,0)
            print(json.dumps({'kind':'caseops-real-bash-cwd-lifetime-regression','legacyRejected':True,
                'before':owner['public_identity'](before),'after':owner['public_identity'](after),
                'newMonitorAccepted':True,'unlinkedCwdAccepted':True,'simulatedImageContextAccepted':True,
                'declaredMissingRootsRefused':True,'naturalExit':process.returncode,'cleanup':cleanup},separators=(',',':')))


    def test_real_exec_transition_keeps_kernel_lifetime_identity(self):
        import select
        owner = M.owner_module()
        selected_node = shutil.which('node')
        self.assertIsNotNone(selected_node)
        node = str(Path(selected_node).resolve(strict=True))
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            started = time.monotonic();body_end = started+10;cleanup_end = started+20
            source = ('const fs=require("node:fs");'
                      'fs.writeSync(1,JSON.stringify({kind:"caseops-public-exec-node-ready",pid:process.pid,nodeVersion:process.versions.node,executable:process.execPath})+"\\n");'
                      'const b=Buffer.alloc(1);const n=fs.readSync(0,b,0,1,null);if(n!==1||b[0]!==69)process.exitCode=67;')
            script = 'printf "READY\\n"; IFS= read -r command; test "$command" = GO || exit 64; exec "$1" --no-addons --input-type=commonjs -e "$2"'
            argv = ['/bin/bash','--noprofile','--norc','-c',script,'caseops-public-image-transition',node,source]
            process = subprocess.Popen(argv,cwd=root,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,
                env={'PATH':'/usr/bin:/bin','HOME':str(root),'LANG':'C','LC_ALL':'C'},start_new_session=True)
            group = None;primary = None;cleanup = None;close_errors = [];before = after = None;ack = None
            def line():
                result = bytearray()
                for _ in range(128):
                    remaining = body_end-time.monotonic()
                    self.assertGreater(remaining,0)
                    ready,_,_ = select.select([process.stdout.fileno()],[],[],min(.1,remaining))
                    if not ready:continue
                    try:part = os.read(process.stdout.fileno(),256)
                    except BlockingIOError:continue
                    self.assertTrue(part)
                    result.extend(part)
                    self.assertLessEqual(len(result),1024)
                    if result.endswith(b'\n'):return bytes(result)
                raise AssertionError('PUBLIC_EXEC_ACK_BOUND')
            try:
                os.set_blocking(process.stdout.fileno(),False)
                ready = line()
                self.assertEqual(ready,b'READY\n')
                group = owner['OwnedGroup'](process,argv,str(root),deadline=body_end)
                before = dict(group.records[process.pid])
                self.assertEqual(before['executable'],'/bin/bash')
                process.stdin.write(b'GO\n');process.stdin.flush()
                acknowledged = line()
                ack = json.loads(acknowledged)
                self.assertEqual(set(ack),{'kind','pid','nodeVersion','executable'})
                self.assertEqual(ack['kind'],'caseops-public-exec-node-ready')
                self.assertEqual(ack['pid'],process.pid)
                self.assertEqual(ack['nodeVersion'],'24.22.3')
                self.assertEqual(ack['executable'],node)
                after = group.backend.identity(process.pid,body_end)
                for key in ('pid','pgid','uid','createdUtc'):self.assertEqual(before[key],after[key])
                self.assertEqual(after['executable'],node)
                self.assertNotEqual(before['argv'],after['argv'])
                legacy = ('pid','pgid','uid','createdUtc','executable','argv')
                snapshot = group.backend.snapshot(body_end)
                with patch.dict(owner,{'_STABLE':legacy}):
                    with self.assertRaisesRegex(owner['OwnershipError'],'OWNED_PROCESS_IDENTITY_CHANGED'):
                        group._admit_snapshot(snapshot,body_end)
                observed = group.sample(body_end)
                self.assertEqual(observed[process.pid]['executable'],node)
                self.assertEqual(observed[process.pid]['argv'],after['argv'])
                self.assertEqual(group.records[process.pid]['executable'],'/bin/bash')
                process.stdin.write(b'E');process.stdin.flush()
                exit_code = process.wait(timeout=max(.001,body_end-time.monotonic()))
                self.assertEqual(exit_code,0)
                stderr = process.stderr.read(65537)
                self.assertEqual(stderr,b'')
            except BaseException as error:
                primary = error
                raise
            finally:
                cleanup, close_errors = finish_public_process_transition(process, group, cleanup_end, primary, 'exec')
            self.assertEqual(close_errors,[])
            self.assertTrue(cleanup['complete'])
            self.assertTrue(cleanup['rootReaped'])
            self.assertEqual(cleanup['signals'],[])
            self.assertEqual(process.returncode,0)
            print(json.dumps({'kind':'caseops-real-exec-lifetime-regression','legacyRejected':True,
                'before':owner['public_identity'](before),'after':owner['public_identity'](after),
                'nodeVersion':ack['nodeVersion'],'newMonitorAccepted':True,'naturalExit':process.returncode,
                'cleanup':cleanup},separators=(',',':')))


class CleanupControlFlowTests(unittest.TestCase):
    def test_public_transition_cleanup_keeps_primary_and_attempts_all_streams(self):
        class FalsyError(Exception):
            def __bool__(self): return False
        for primary_type in (None, ValueError, KeyboardInterrupt, SystemExit, FalsyError):
            for admitted in (False, True):
                with self.subTest(primary=primary_type, admitted=admitted):
                    primary = None if primary_type is None else primary_type('public body')
                    errors = [ValueError('public finish'), KeyboardInterrupt('public stdin'),
                              SystemExit(17), FalsyError('public stderr')]
                    calls = []
                    class Stream:
                        def __init__(self, name, error):
                            self.name, self.error = name, error
                            self.file = tempfile.TemporaryFile()
                        def close(self):
                            calls.append(self.name)
                            self.file.close()
                            error, self.error = self.error, None
                            if error is not None: raise error
                    streams = [Stream(name, error) for name, error in zip(('stdin','stdout','stderr'), errors[1:])]
                    def wait(**_kwargs):
                        calls.append('wait')
                        raise errors[0]
                    def finish(_end):
                        calls.append('finish')
                        raise errors[0]
                    process = SimpleNamespace(stdin=streams[0], stdout=streams[1], stderr=streams[2], wait=wait)
                    group = SimpleNamespace(finish=finish) if admitted else None
                    expected = primary if primary is not None else errors[0] if admitted else errors[1]
                    try:
                        with self.assertRaises(type(expected)) as caught:
                            finish_public_process_transition(process, group, time.monotonic()+1, primary, 'Bash')
                        self.assertIs(caught.exception, expected)
                        self.assertEqual(calls, ['finish','stdin','stdout','stderr'] if admitted else ['stdin','wait','stdin','stdout','stderr'])
                        self.assertTrue(all(stream.file.closed for stream in streams))
                        self.assertIn('ValueError', caught.exception.__notes__[0])
                        self.assertIn('KeyboardInterrupt', caught.exception.__notes__[0])
                        self.assertIn('SystemExit', caught.exception.__notes__[0])
                        self.assertIn('FalsyError', caught.exception.__notes__[0])
                    finally:
                        for stream in streams:stream.file.close()

    def test_sdk_owner_reports_before_ack_and_rethrows_the_exact_pending_object(self):
        spec = importlib.util.spec_from_file_location('public_sdk_owner_control', Path(__file__).with_name('android-maintained-sdk-owner.py'))
        source_path = Path(spec.origin)
        source_fd = os.open(source_path, os.O_RDONLY | os.O_NOFOLLOW)
        with os.fdopen(source_fd, 'rb') as source_file:
            initial = os.fstat(source_fd)
            self.assertTrue(M.stat.S_ISREG(initial.st_mode))
            self.assertEqual(initial.st_nlink, 1)
            self.assertEqual(initial.st_uid, os.getuid())
            self.assertGreater(initial.st_size, 0)
            self.assertLessEqual(initial.st_size, 32768)
            before = tuple(getattr(initial, key) for key in M.FIELDS)
            self.assertEqual(before, tuple(getattr(source_path.lstat(), key) for key in M.FIELDS))
            raw = source_file.read(32769)
            self.assertEqual(len(raw), initial.st_size)
            self.assertEqual(raw.decode('utf-8', 'strict').encode('utf-8'), raw)
            self.assertEqual(before, tuple(getattr(os.fstat(source_fd), key) for key in M.FIELDS))
            self.assertEqual(before, tuple(getattr(source_path.lstat(), key) for key in M.FIELDS))
        owner = importlib.util.module_from_spec(spec)
        exec(compile(raw, str(source_path), 'exec'), owner.__dict__)
        class FalsyError(Exception):
            def __bool__(self): return False
        for primary_type in (None, ValueError, KeyboardInterrupt, SystemExit, FalsyError):
            for cleanup_type in (None, OSError, KeyboardInterrupt, SystemExit):
                for ack in ('accepted','missing','malformed','rejected'):
                    with self.subTest(primary=primary_type, cleanup=cleanup_type, ack=ack), tempfile.TemporaryDirectory() as directory:
                        root = str(Path(directory).resolve())
                        primary = None if primary_type is None else primary_type('public body')
                        cleanup_error = None if cleanup_type is None else cleanup_type('public finish')
                        ack_error = EOFError('public missing ACK')
                        events, messages, deadlines = [], [], []
                        end = time.monotonic_ns()+1_000_000_000
                        def source(name, raw):
                            return {'ref': {'path': str(Path(root)/'scripts/mobile'/name), 'sha256': hashlib.sha256(raw).hexdigest(), 'sizeBytes': len(raw)},
                                    'base64': base64.b64encode(raw).decode('ascii')}
                        config = {'kind':'caseops-maintained-owner-config-v1','clockDomain':'NODE_HRTIME_NS','workEndNs':str(end),'hardEndNs':str(end+30_000_000_000),
                                  'generationId':'public-generation','processOwner':source('store_process_owner.py',b'pass\n'),
                                  'wrapper':source('build-android-local-acceptance.sh',b'exit 0\n'),
                                  'env':{'CASEOPS_ANDROID_MAINTAINED_SDK_GENERATION':'public-generation'},'observer':None}
                        clock = {'kind':'clock','domain':'NODE_HRTIME_NS','nodeBeforeNs':str(end-1_000_000_000)}
                        inputs = [config, clock, {'kind':'go','generationId':'public-generation'}]
                        process = SimpleNamespace(pid=424242, poll=lambda:0)
                        class Group:
                            def __init__(self, actual, argv, cwd, **_kwargs):
                                self_actual = actual
                                if self_actual is not process: raise AssertionError('PUBLIC_PROCESS_IDENTITY')
                                events.append('admit')
                            def wait(self, _end):
                                events.append('wait')
                                if primary is not None: raise primary
                                return {'exitCode':0,'timedOut':False}
                            def finish(self, _end):
                                events.append('finish')
                                if cleanup_error is not None: raise cleanup_error
                                return {'complete':True,'rootReaped':True}
                        def receive(deadline):
                            deadlines.append(deadline)
                            if inputs:
                                value = inputs.pop(0)
                                if value.get('kind') == 'go':
                                    self.assertEqual(messages[-1]['kind'],'caseops-maintained-owner-clock-v1')
                                    value.update(domain='PYTHON_MONOTONIC_NS',nodeBeforeNs=clock['nodeBeforeNs'],
                                                 pythonAnchorNs=messages[-1]['pythonAnchorNs'],workEndNs=str(end),hardEndNs=str(end+30_000_000_000))
                                return value
                            events.append('ack')
                            self.assertEqual(messages[-1]['kind'],'caseops-maintained-owner-result-v1')
                            if ack == 'missing':raise ack_error
                            if ack == 'malformed':return {'kind':'foreign','passed':True}
                            return {'kind':'release','passed':ack == 'accepted'}
                        def emit(value):
                            messages.append(value)
                            events.append(value['kind'])
                        def spawn(argv, **kwargs):
                            self.assertEqual(argv[:2],['/bin/bash','-c'])
                            self.assertEqual(kwargs['pass_fds'],(3,))
                            self.assertTrue(kwargs['start_new_session'])
                            events.append('spawn')
                            return process
                        def execute(_code, scope):
                            scope.update(OwnedGroup=Group, OwnershipError=owner.OwnerRefusal)
                        bindings = {'SOURCE_ROOT':root, 'receive':receive, 'emit':emit, 'exec':execute,
                                    'sys':SimpleNamespace(version_info=(3,13,18), flags=SimpleNamespace(isolated=1,no_site=1), dont_write_bytecode=True),
                                    'os':SimpleNamespace(fstat=lambda _fd:SimpleNamespace(st_mode=0o100600,st_uid=os.getuid(),st_nlink=1),
                                                         getuid=os.getuid,getpid=os.getpid),
                                    'subprocess':SimpleNamespace(Popen=spawn,DEVNULL=subprocess.DEVNULL)}
                        expected = primary if primary is not None else cleanup_error if cleanup_error is not None else ack_error if ack == 'missing' else None
                        with patch.dict(owner.__dict__,bindings):
                            if expected is not None:
                                with self.assertRaises(type(expected)) as caught:owner.main()
                                self.assertIs(caught.exception,expected)
                            elif ack == 'malformed':
                                with self.assertRaisesRegex(owner.OwnerRefusal,'OWNER_FINAL_LEASE_ACK'):owner.main()
                            else:
                                result = owner.main()
                                self.assertEqual(result,0 if ack == 'accepted' else 1)
                        self.assertEqual(len(messages),3)
                        self.assertEqual(events[-1],'ack')
                        self.assertLess(events.index('finish'),events.index('caseops-maintained-owner-result-v1'))
                        self.assertLess(events.index('caseops-maintained-owner-result-v1'),events.index('ack'))
                        self.assertEqual(deadlines[-1],int(messages[-1]['cleanupEndNs']))
                        self.assertLessEqual(int(messages[-1]['cleanupEndNs']),end+30_000_000_000)
                        self.assertEqual(messages[-1]['primary'] is None,primary is None)
                        if cleanup_error is not None:self.assertFalse(messages[-1]['cleanup']['complete'])
                        if expected is not None and (primary is not None and cleanup_error is not None or ack in ('missing','malformed') and (primary is not None or cleanup_error is not None)):
                            self.assertTrue(expected.__notes__)
        for cancellation in ('clock', 'go'):
            with self.subTest(cancellation=cancellation), tempfile.TemporaryDirectory() as directory:
                root = str(Path(directory).resolve())
                events, messages, deadlines = [], [], []
                primary = cleanup_error = None
                end = time.monotonic_ns()+1_000_000_000
                config = {'kind':'caseops-maintained-owner-config-v1','clockDomain':'NODE_HRTIME_NS','workEndNs':str(end),'hardEndNs':str(end+30_000_000_000),
                          'generationId':'public-generation','processOwner':source('store_process_owner.py',b'pass\n'),
                          'wrapper':source('build-android-local-acceptance.sh',b'exit 0\n'),
                          'env':{'CASEOPS_ANDROID_MAINTAINED_SDK_GENERATION':'public-generation'},'observer':None}
                release = {'kind':'release','passed':False}
                clock = {'kind':'clock','domain':'NODE_HRTIME_NS','nodeBeforeNs':str(end-1_000_000_000)}
                inputs = [config, release] if cancellation == 'clock' else [config, clock, release]
                with patch.dict(owner.__dict__, {**bindings, 'SOURCE_ROOT':root}):
                    with self.assertRaises(owner.OwnerRefusal) as caught:
                        owner.main()
                self.assertEqual(caught.exception.args, ('OWNER_CANCELLED_BEFORE_TARGET',))
                expected_kinds = ['caseops-maintained-owner-ready-v1']
                if cancellation == 'go': expected_kinds.append('caseops-maintained-owner-clock-v1')
                expected_kinds.append('caseops-maintained-owner-result-v1')
                self.assertEqual([message['kind'] for message in messages], expected_kinds)
                self.assertEqual(events, expected_kinds)
                self.assertEqual(inputs, [])
                self.assertEqual(len(deadlines), 2 if cancellation == 'clock' else 3)
                self.assertEqual(deadlines[-1], deadlines[0]+15_000_000_000)
                self.assertIsNone(messages[-1]['targetPid'])
                self.assertIsNone(messages[-1]['targetPgid'])
                self.assertIsNone(messages[-1]['body'])
                self.assertIsNone(messages[-1]['cleanup'])
                self.assertFalse(messages[-1]['supervisorIsTarget'])
                self.assertLessEqual(int(messages[-1]['cleanupEndNs']), end+30_000_000_000)
        import ast
        tree = ast.parse(raw, filename=str(source_path))
        self.assertIsInstance(tree.body[-1], ast.If)
        self.assertEqual(ast.unparse(tree.body[-1].test), "__name__ == '__main__'")
        boundary = compile(ast.Module(body=[tree.body[-1]], type_ignores=[]), str(source_path), 'exec')
        for outcome, expected_status, expected_type in ((0,0,None), (1,1,None),
                (ValueError('PUBLIC_SECRET_SENTINEL'),1,'ValueError'),
                (FalsyError('PUBLIC_SECRET_SENTINEL'),1,'FalsyError'),
                (KeyboardInterrupt('PUBLIC_SECRET_SENTINEL'),130,'KeyboardInterrupt'),
                (SystemExit('PUBLIC_SECRET_SENTINEL'),1,'SystemExit')):
            with self.subTest(cli=expected_type, status=expected_status):
                writes = []
                def invoke():
                    if type(outcome) is int:return outcome
                    raise outcome
                scope = {'__name__':'__main__','main':invoke,
                         'os':SimpleNamespace(write=lambda fd, raw:writes.append((fd,raw)))}
                with self.assertRaises(SystemExit) as caught:exec(boundary, scope)
                self.assertEqual(caught.exception.code, expected_status)
                self.assertEqual(writes, [] if expected_type is None else [(2,(expected_type+':ANDROID_MAINTAINED_OWNER_REFUSED\n').encode('ascii'))])


FAST_SPEC = importlib.util.spec_from_file_location("ios_git_readonly", Path(__file__).with_name("ios-git-readonly.py"))
FAST = importlib.util.module_from_spec(FAST_SPEC)
FAST_SPEC.loader.exec_module(FAST)


class OfflineGitControls(unittest.TestCase):
    """Real filesystem/CLI contracts; version substitution is a unit fixture.

    The separate macOS composed snapshot proves the actual accepted Python host.
    These portable POSIX units do not claim Windows or TLS execution acceptance.
    """
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve()

    def ref(self, file):
        data = file.read_bytes()
        return {"path": str(file), "sha256": hashlib.sha256(data).hexdigest(), "sizeBytes": len(data)}

    def fixture(self):
        source = self.root / "source"
        scripts = source / "scripts/mobile"
        scripts.mkdir(parents=True)
        fast = scripts / "ios-git-readonly.py"
        fast.write_bytes(Path(FAST.__file__).read_bytes())
        parent = self.root / "policy"
        parent.mkdir(mode=0o700)
        (parent / "empty").mkdir(mode=0o700)
        git = Path(shutil.which("git")).resolve()
        python = Path(sys.executable).resolve()
        context = {"source": self.ref(fast), "git": {**self.ref(git), "version": "unit-actual-git"},
                   "python": {**self.ref(python), "version": "3.13.17"}}
        environment = {"PATH": "/usr/bin:/bin", "HOME": str(parent / "empty"), "GIT_CONFIG_GLOBAL": "/dev/null",
                       "GIT_CONFIG_SYSTEM": "/dev/null", "GIT_CONFIG_NOSYSTEM": "1"}
        made = subprocess.run([str(git), "init", "-q", str(source)], env=environment, capture_output=True, check=False)
        self.assertEqual(made.returncode, 0)
        (source / ".gitignore").write_text("ignored/\n")
        (source / "ignored").mkdir()
        value = {"schemaVersion": 1, "kind": "caseops-ios-host-launch-v1", "requiresOwnedOuterController": True,
                 "deadlineEpochMs": time.time()*1000+60000, "helper": {"path": str(scripts / "ios-host-launch.mjs")},
                 "source": {"ios-git-readonly.py": context["source"]}, "tools": {"git": context["git"], "python": context["python"]},
                 "paths": {"empty": str(parent / "empty")}}
        file = parent / "policy.json"
        file.write_text(json.dumps(value))
        file.chmod(0o600)
        ref = self.ref(file)
        incoming = {"CASEOPS_IOS_HOST_POLICY_FILE": str(file), "CASEOPS_IOS_HOST_POLICY_SHA256": ref["sha256"],
                    "CASEOPS_IOS_HOST_POLICY_SIZE": str(ref["sizeBytes"]), "GIT_CONFIG_COUNT": "999", "SSL_CERT_FILE": "/UNADMITTED"}
        return source, context, incoming

    def test_offline_git_five_forms_and_256_arguments_have_closed_domain(self):
        positive = [["--version"], ["rev-parse", "HEAD"], ["check-ignore", "-z", "--stdin"],
                    ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "apps/mobile"],
                    ["status", "--porcelain", "--untracked-files=all", "--", "scripts/mobile"]]
        for args in positive:
            actual = FAST.arguments(args)
            self.assertEqual(actual[-len(args):], args)
            self.assertIn("protocol.allow=never", actual)
        boundary = positive[3][:6] + ["file"]*250
        self.assertEqual(len(boundary), 256)
        actual = FAST.arguments(boundary)
        self.assertEqual(actual[-256:], boundary)
        for args in (boundary+["extra"], ["clone", "https://example.invalid/repo"], ["-c", "alias.x=!echo", "--version"],
                     ["check-ignore", "--stdin"], positive[3][:6]+["../owner"], positive[3][:6]+[":(top)*"],
                     positive[4][:4]+["/owner"], positive[4][:4]+["bad\\path"], ["status", "--short"]):
            with self.subTest(args=args), self.assertRaises(ValueError):
                FAST.arguments(args)

    def test_offline_stdin_retains_nuls_and_refuses_limit_plus_one(self):
        for raw in (b"ignored/\0other/\0", b"A"*FAST.LIMIT, b"B"*(FAST.LIMIT+1)):
            with tempfile.TemporaryFile() as held:
                held.write(raw)
                held.seek(0)
                if len(raw) <= FAST.LIMIT:
                    result = FAST.stdin_bytes(held.fileno(), time.monotonic()+3)
                    self.assertEqual(result, raw)
                else:
                    with self.assertRaisesRegex(ValueError, "STDIN_BOUND"):
                        FAST.stdin_bytes(held.fileno(), time.monotonic()+3)

    def test_offline_held_source_rejects_growth_hash_mismatch_and_closes(self):
        file = self.root / "source.py"
        file.write_bytes(b"PUBLIC")
        ref = self.ref(file)
        opened = []
        actual = FAST.os.open
        def acquire(*args, **kwargs):
            fd = actual(*args, **kwargs)
            opened.append(fd)
            return fd
        read = FAST.os.read
        def growing(fd, count):
            file.write_bytes(b"PUBLIC-GROWTH")
            return read(fd, count)
        with patch.object(FAST.os, "open", side_effect=acquire), patch.object(FAST.os, "read", side_effect=growing):
            with self.assertRaises(ValueError):
                FAST.Held(ref, time.monotonic()+3, 1024)
        for fd in opened:
            with self.assertRaises(OSError):
                os.fstat(fd)
        file.write_bytes(b"PUBLIC")
        with self.assertRaises(ValueError):
            FAST.Held({**ref, "sha256": "0"*64}, time.monotonic()+3, 1024)

    def test_offline_held_source_rejects_alias_permissions_and_post_read_replacement(self):
        file = self.root / "source.py"
        file.write_bytes(b"PUBLIC")
        alias = self.root / "alias.py"
        alias.symlink_to(file)
        with self.assertRaises((ValueError, OSError)):
            FAST.Held({**self.ref(file), "path": str(alias)}, time.monotonic()+3, 1024)
        file.chmod(0o666)
        with self.assertRaises(ValueError):
            FAST.Held(self.ref(file), time.monotonic()+3, 1024)
        file.chmod(0o600)
        held = FAST.Held(self.ref(file), time.monotonic()+3, 1024)
        try:
            replacement = self.root / "replacement.py"
            replacement.write_bytes(b"PUBLIC")
            replacement.replace(file)
            with self.assertRaisesRegex(ValueError, "INPUT_CHANGED"):
                held.verify()
        finally:
            fd = held.fd
            held.close()
        with self.assertRaises(OSError):
            os.fstat(fd)

    def test_offline_held_read_and_fstat_failures_close_real_descriptor(self):
        file = self.root / "source.py"
        file.write_bytes(b"PUBLIC")
        ref = self.ref(file)
        for name in ("read", "fstat"):
            fds = []
            actual = FAST.os.open
            def acquire(*args, **kwargs):
                fd = actual(*args, **kwargs)
                fds.append(fd)
                return fd
            with patch.object(FAST.os, "open", side_effect=acquire), patch.object(FAST.os, name, side_effect=OSError("synthetic")):
                with self.assertRaises(OSError):
                    FAST.Held(ref, time.monotonic()+3, 1024)
            for fd in fds:
                with self.assertRaises(OSError):
                    os.fstat(fd)

    def test_offline_policy_or_tool_mismatch_refuses_before_git_dispatch(self):
        source, context, incoming = self.fixture()
        for edited in ({**incoming, "CASEOPS_IOS_HOST_POLICY_SHA256": "0"*64}, incoming):
            selected = context if edited is not incoming else {**context, "git": {**context["git"], "sha256": "0"*64}}
            with patch.object(FAST.sys, "version_info", (3, 13, 17)), patch.object(FAST.os, "getcwd", return_value=str(source)), patch.object(FAST.subprocess, "run") as dispatch:
                with self.assertRaises(ValueError):
                    FAST.run(selected, ["--version"], incoming=edited)
            self.assertEqual(dispatch.call_count, 0)

    def test_offline_local_config_include_and_external_repository_refuse(self):
        source, _, _ = self.fixture()
        config = source / ".git/config"
        original = config.read_bytes()
        config.write_bytes(original+b"\n[include]\n path = /UNADMITTED\n")
        with self.assertRaises(ValueError):
            FAST.repository(str(source), time.monotonic()+3)
        config.write_bytes(original)
        (source / ".git/commondir").write_text("/UNADMITTED")
        with self.assertRaisesRegex(ValueError, "EXTERNAL_REPOSITORY"):
            FAST.repository(str(source), time.monotonic()+3)

    def test_offline_actual_git_check_ignore_stdin_and_exit_zero_one_are_preserved(self):
        source, context, incoming = self.fixture()
        for raw, expected in ((b"ignored/\0", 0), (b"unmatched/\0", 1)):
            with tempfile.TemporaryFile() as stdin, tempfile.TemporaryFile() as stdout, tempfile.TemporaryFile() as stderr:
                stdin.write(raw)
                stdin.seek(0)
                with patch.object(FAST.sys, "version_info", (3, 13, 17)), patch.object(FAST.os, "getcwd", return_value=str(source)), patch.object(FAST, "stdin_bytes", side_effect=lambda _fd, end: FAST_STDIN(stdin.fileno(), end)):
                    # The real Git child inherits these explicitly owned capture FDs.
                    actual_run = FAST.subprocess.run
                    def capture(argv, **options):
                        self.assertNotIn("SSL_CERT_FILE", options["env"])
                        self.assertNotIn("GIT_CONFIG_COUNT", options["env"])
                        return actual_run(argv, stdout=stdout, stderr=stderr, **options)
                    with patch.object(FAST.subprocess, "run", side_effect=capture):
                        result = FAST.run(context, ["check-ignore", "-z", "--stdin"], incoming=incoming)
                stdout.seek(0)
                stderr.seek(0)
                self.assertEqual(result, expected)
                self.assertEqual(stdout.read(), raw if expected == 0 else b"")
                self.assertEqual(stderr.read(), b"")

    def test_offline_config_shared_write_replacement_refuses_before_any_body_read(self):
        source, _, _ = self.fixture()
        config = source / ".git/config"
        body = config.read_bytes()
        actual_open, actual_read = FAST.os.open, FAST.os.read
        descriptors, reads = [], []
        def replacing(file, flags, *args, **kwargs):
            if str(file) == str(config):
                replacement = config.with_name("replacement")
                replacement.write_bytes(body)
                replacement.chmod(0o666)
                replacement.replace(config)
            fd = actual_open(file, flags, *args, **kwargs)
            descriptors.append(fd)
            return fd
        def reading(fd, count):
            if fd in descriptors:
                reads.append(fd)
            return actual_read(fd, count)
        with patch.object(FAST.os, "open", side_effect=replacing), patch.object(FAST.os, "read", side_effect=reading):
            with self.assertRaises(ValueError):
                FAST.repository(str(source), time.monotonic()+3)
        self.assertEqual(reads, [])
        self.assertEqual(len(descriptors), 1)
        for fd in descriptors:
            with self.assertRaises(OSError):
                os.fstat(fd)

    def test_offline_config_fifo_replacement_is_nonblocking_zero_read_and_closed(self):
        source, _, _ = self.fixture()
        config = source / ".git/config"
        actual_open = FAST.os.open
        descriptors, writers, reads, flags_seen = [], [], [], []
        def replacing(file, flags, *args, **kwargs):
            if str(file) == str(config):
                config.unlink()
                os.mkfifo(config, 0o600)
                writers.append(actual_open(config, os.O_RDWR | os.O_NONBLOCK))
                flags_seen.append(flags)
            fd = actual_open(file, flags, *args, **kwargs)
            descriptors.append(fd)
            return fd
        def reading(fd, _count):
            # Old-source counterfactual is finite even if it wrongly reaches a
            # FIFO body read. The fixed reader must make zero read calls here.
            reads.append(fd)
            return b""
        try:
            with patch.object(FAST.os, "open", side_effect=replacing), patch.object(FAST.os, "read", side_effect=reading):
                with self.assertRaises(ValueError):
                    FAST.repository(str(source), time.monotonic()+3)
        finally:
            for fd in writers:
                os.close(fd)
        self.assertEqual(reads, [])
        self.assertEqual(len(descriptors), 1)
        self.assertTrue(flags_seen[0] & os.O_NONBLOCK)
        for fd in descriptors:
            with self.assertRaises(OSError):
                os.fstat(fd)

    def test_offline_source_root_and_expired_clock_refuse_before_dispatch(self):
        source, context, incoming = self.fixture()
        with patch.object(FAST.sys, "version_info", (3, 13, 17)), patch.object(FAST.os, "getcwd", return_value=str(self.root)), patch.object(FAST.subprocess, "run") as dispatch:
            with self.assertRaisesRegex(ValueError, "SOURCE_ROOT"):
                FAST.run(context, ["rev-parse", "HEAD"], incoming=incoming)
        self.assertEqual(dispatch.call_count, 0)
        with self.assertRaisesRegex(ValueError, "DEADLINE"):
            FAST.check(time.monotonic()-1)


FAST_STDIN = FAST.stdin_bytes


if __name__ == "__main__":
    unittest.main(verbosity=2)
