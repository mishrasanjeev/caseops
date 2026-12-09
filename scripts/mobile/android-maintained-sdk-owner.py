"""SOURCE-ONLY narrow Android owner. Executed only by the reviewed Node bridge.

SOURCE_ROOT is stamped from that bridge's own source location into its verified
program buffer. There is no CLI for an arbitrary executable or SDK pathname.
The target group is Bash B, never the live Node/Python supervisors N/S.
"""
import base64
from contextlib import ExitStack, contextmanager
import hashlib
import json
import os
from pathlib import Path
import re
import select
import stat
import subprocess
import sys
import time


class OwnerRefusal(RuntimeError):
    pass


def need(value, code):
    if not value:
        raise OwnerRefusal(code)


PENDING = bytearray()
EMITTED = 0
HARD_END = None


def strict_pairs(rows):
    value = {}
    for key, item in rows:
        need(key not in value, 'DUPLICATE_OWNER_CONTROL_KEY')
        value[key] = item
    return value


def receive(deadline):
    while True:
        stop = PENDING.find(b'\n')
        if stop >= 0:
            raw = bytes(PENDING[:stop])
            del PENDING[:stop + 1]
            need(len(raw) <= 131072, 'OWNER_CONTROL_LINE_BOUND')
            value = json.loads(raw.decode('utf-8', 'strict'), object_pairs_hook=strict_pairs)
            need(type(value) is dict, 'OWNER_CONTROL_OBJECT')
            return value
        remaining = (deadline - time.monotonic_ns()) / 1e9
        need(remaining > 0 and len(PENDING) <= 131072, 'OWNER_ORIGINAL_CONTROL_DEADLINE')
        ready, _, _ = select.select([0], [], [], remaining)
        need(bool(ready), 'OWNER_ORIGINAL_CONTROL_DEADLINE')
        part = os.read(0, min(65536, 131073 - len(PENDING)))
        need(bool(part), 'OWNER_CONTROL_EOF')
        PENDING.extend(part)


def emit(value):
    global EMITTED
    raw = (json.dumps(value, separators=(',', ':')) + '\n').encode('utf-8')
    need(len(raw) <= 1048576 and EMITTED < 3, 'OWNER_ORIGINAL_THREE_MESSAGE_BOUND')
    EMITTED += 1
    at = 0
    while at < len(raw):
        need(HARD_END is None or time.monotonic_ns() < HARD_END, 'OWNER_ORIGINAL_HARD_DEADLINE')
        width = os.write(1, raw[at:at + 65536])
        need(width > 0, 'OWNER_SHORT_CONTROL_WRITE')
        at += width


def source_bytes(value, expected):
    need(type(value) is dict and set(value) == {'ref', 'base64'}, 'OWNER_SOURCE_BUFFER_SCHEMA')
    ref = value['ref']
    need(type(ref) is dict and set(ref) == {'path', 'sha256', 'sizeBytes'}
         and ref['path'] == str(expected) and type(ref['sizeBytes']) is int
         and 0 < ref['sizeBytes'] <= 32768 and type(ref['sha256']) is str
         and re.fullmatch('[a-f0-9]{64}', ref['sha256']) is not None,
         'OWNER_EXACT_FIRST_PARTY_SOURCE')
    text = value['base64']
    need(type(text) is str and len(text) == 4 * ((ref['sizeBytes'] + 2) // 3), 'OWNER_SOURCE_BASE64_PREBOUND')
    raw = base64.b64decode(text, validate=True)
    need(len(raw) == ref['sizeBytes'] and base64.b64encode(raw).decode('ascii') == text
         and hashlib.sha256(raw).hexdigest() == ref['sha256'], 'OWNER_VERIFIED_SOURCE_BUFFER')
    return raw


def public_error(error, canonical_type=None):
    if error is None:
        return None
    code = error.args[0] if type(error) in (OwnerRefusal, canonical_type) and len(error.args) == 1 else None
    return {'type': type(error).__name__, 'code': code if type(code) is str and re.fullmatch('[A-Z0-9_]{1,128}', code) else None}


def deadline_seconds(ns):
    need(type(ns) is int and ns > 1000, 'OWNER_TYPED_NS_DEADLINE')
    seconds = (ns // 1000 - 1) / 1_000_000
    numerator, denominator = seconds.as_integer_ratio()
    need(0 < seconds and numerator * 1_000_000_000 <= ns * denominator,
         'OWNER_CONSERVATIVE_FLOAT_DEADLINE')
    return seconds


@contextmanager
def manifest_descriptor_handoff(rows, key, path, flags, mode=0o400):
    """Retain a descriptor only after its caller registers final-close ownership."""
    fd, row = None, None
    try:
        fd = os.open(path, flags, mode)
        row = {'fd': fd, 'path': path, 'frame': None}
        yield row
    except BaseException as primary:
        if fd is not None and (row is None or rows.get(key) is not row):
            try:
                os.close(fd)
            except BaseException as separate:
                primary.add_note('Separate manifest handoff close: ' + type(separate).__name__)
        raise


class ManifestAdmission:
    """One fixed merged-manifest child, within the caller's prepaid ledger."""
    def __init__(self, spec, source_root, end):
        self.spec, self.source_root, self.owner_end_ns = spec, source_root, end
        self.end = deadline_seconds(end)
        self.rows, self.read_bytes, self.observations = {}, 0, 0
        self.rootfd, self.lockfd, self.pid = None, None, None
        self.pending_end, self.done, self.prepared = None, False, False
        self.closed, self.final, self.namespace = False, False, []
        self.report = {'purpose': 'QA_MERGED_MANIFEST', 'complete': False,
                       'parentRuntimeFinalRequired': True, 'prepaidBytes': 1048576,
                       'prepaidObservations': 512}

    def charge(self, n=0, observations=1):
        self.read_bytes += n
        self.observations += observations
        need(self.read_bytes <= 1048576 and self.observations <= 512
             and time.monotonic() < self.end, 'MANIFEST_PARENT_ORIGINAL_BOUNDS')

    @staticmethod
    def frame(s):
        return [getattr(s, k) for k in ('st_dev', 'st_ino', 'st_mode', 'st_uid', 'st_gid',
                'st_nlink', 'st_size', 'st_mtime_ns', 'st_ctime_ns')]

    def state(self, path):
        self.charge()
        return path.lstat()

    def parents(self):
        result = []
        for path in self.root.parents:
            s = self.state(path)
            need(stat.S_ISDIR(s.st_mode) and not stat.S_ISLNK(s.st_mode), 'MANIFEST_PARENT_NAMESPACE')
            result.append((str(path), *self.frame(s)[:5]))
        return result

    def names(self, expected):
        self.charge()
        found = []
        with os.scandir(self.rootfd) as it:
            for item in it:
                self.charge()
                need(item.name not in found and len(found) < 5, 'MANIFEST_PARENT_MEMBERS')
                found.append(item.name)
        self.charge()
        need(sorted(found) == sorted(expected), 'MANIFEST_PARENT_MEMBERS')

    def read_fd(self, fd, maximum):
        result = bytearray()
        while len(result) <= maximum:
            self.charge()
            part = os.read(fd, min(65536, maximum + 1 - len(result)))
            self.charge(len(part))
            if not part:
                break
            result.extend(part)
        return bytes(result)

    def write(self, name, raw):
        need(name in ('lock', 'request.json', 'ack.json') and len(raw) <= 16384,
             'MANIFEST_PARENT_FIXED_WRITE')
        path = self.root / name
        self.charge()
        with manifest_descriptor_handoff(self.rows, str(path), path, os.O_RDWR | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600) as row:
            self.rows[str(path)] = row
        fd = row['fd']
        first = os.fstat(fd)
        self.charge()
        need(stat.S_ISREG(first.st_mode) and first.st_uid == os.getuid()
             and first.st_nlink == 1 and first.st_size == 0, 'MANIFEST_PARENT_CREATED_FILE')
        offset = 0
        while offset < len(raw):
            self.charge(0)
            n = os.write(fd, raw[offset:])
            self.charge(n)
            need(n > 0, 'MANIFEST_PARENT_WRITE_PROGRESS')
            offset += n
        os.fsync(fd)
        self.charge()
        os.lseek(fd, 0, os.SEEK_SET)
        got = self.read_fd(fd, len(raw))
        final = os.fstat(fd)
        self.charge()
        named = self.state(path)
        need(got == raw and self.frame(final) == self.frame(named)
             and self.frame(first)[:6] == self.frame(final)[:6], 'MANIFEST_PARENT_SAME_FD_WRITE')
        row['frame'] = self.frame(final)
        return {'path': str(path), 'sha256': hashlib.sha256(raw).hexdigest(), 'sizeBytes': len(raw)}

    def read(self, path, maximum, pending=False):
        import fcntl
        key = str(path)
        row = self.rows.get(key)
        if row is None:
            named = self.state(path)
            need(stat.S_ISREG(named.st_mode) and not stat.S_ISLNK(named.st_mode)
                 and named.st_uid == os.getuid() and named.st_nlink == 1
                 and 0 <= named.st_size <= maximum, 'MANIFEST_PARENT_OWNED_INPUT')
            self.charge()
            with manifest_descriptor_handoff(self.rows, key, path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK) as row:
                row['initial'] = self.frame(named)
                self.rows[key] = row
        fd = row['fd']
        self.charge()
        now = os.fstat(fd)
        named = self.state(path)
        need(self.frame(now)[:6] == row.get('initial', row['frame'])[:6]
             and self.frame(named)[:6] == self.frame(now)[:6]
             and 0 <= now.st_size <= maximum and 0 <= named.st_size <= maximum
             and (pending or self.frame(now) == self.frame(named)),
             'MANIFEST_PARENT_OPEN_INPUT')
        if pending:
            if now.st_size == 0:
                return None
            try:
                self.charge()
                fcntl.flock(fd, fcntl.LOCK_SH | fcntl.LOCK_NB)
            except BlockingIOError:
                return None  # Only this already-owned child's declared publication is pending.
            self.charge()
            now = os.fstat(fd)
            need(self.frame(now) == self.frame(self.state(path)), 'MANIFEST_PARENT_PUBLISHED_INPUT9')
        self.charge()
        os.lseek(fd, 0, os.SEEK_SET)
        raw = self.read_fd(fd, maximum)
        after = os.fstat(fd)
        self.charge()
        need(len(raw) == now.st_size and self.frame(now) == self.frame(after)
             and self.frame(after) == self.frame(self.state(path)), 'MANIFEST_PARENT_READ_CHANGED')
        row['frame'] = self.frame(after)
        return raw

    def prepare(self):
        import fcntl
        q = self.spec
        need(type(q) is dict and set(q) == {'run', 'sourceSha', 'androidRoot', 'helper', 'python', 'startup'},
             'MANIFEST_PARENT_FIXED_SPEC')
        need(q['androidRoot'] == str(self.source_root / 'apps/mobile/android')
             and re.fullmatch('[a-f0-9]{40}', q['sourceSha']) is not None, 'MANIFEST_PARENT_SOURCE_ROOT')
        source_bytes(q['helper'], self.source_root / 'scripts/mobile/android-observer-manifest.py')
        startup = dict(q['startup'])
        need(set(startup) == {'kind', 'purpose', 'flags', 'cache', 'bootstrapSha256', 'parentDataReceipt', 'leaseOwnerPid'}
             and startup['kind'] == 'caseops-qa-manifest-python31318-startup-v1'
             and startup['purpose'] == 'QA_MERGED_MANIFEST' and startup['leaseOwnerPid'] == os.getppid(),
             'MANIFEST_PARENT_STARTUP_PURPOSE')
        cache = startup['cache']
        need(type(cache) is dict and set(cache) == {'path', 'frame9'}
             and startup['flags'] == ['-I', '-B', '-S', '-X', 'pycache_prefix=' + cache['path']]
             and sys.orig_argv[1:6] == startup['flags'] and sys.pycache_prefix == cache['path']
             and q['python']['path'] == str(Path(sys.executable).resolve()), 'MANIFEST_PARENT_SOURCE_FLAGS')
        cache_state = self.state(Path(cache['path']))
        need(stat.S_ISDIR(cache_state.st_mode) and not stat.S_ISLNK(cache_state.st_mode)
             and cache_state.st_uid == os.getuid() and stat.S_IMODE(cache_state.st_mode) == 0o500
             and [str(v) for v in self.frame(cache_state)] == cache['frame9'], 'MANIFEST_PARENT_CACHE9')
        ref = startup['parentDataReceipt']
        need(type(ref) is dict and set(ref) == {'path', 'sha256', 'sizeBytes'}
             and type(ref['sizeBytes']) is int and 0 < ref['sizeBytes'] <= 1048576
             and type(ref['sha256']) is str and re.fullmatch('[a-f0-9]{64}', ref['sha256']) is not None
             and ref['path'] == str(Path(cache['path']).parent / 'parent-data-admission.json'),
             'MANIFEST_PARENT_DATA_SCOPE')
        raw = self.read(Path(ref['path']), 1048576)
        need(len(raw) == ref['sizeBytes'] and hashlib.sha256(raw).hexdigest() == ref['sha256'],
             'MANIFEST_PARENT_DATA_PIN')
        receipt = json.loads(raw)
        need(receipt.get('kind') == 'OFFLINE_STDLIB_PARENT_RUNTIME_DATA_ADMISSION'
             and receipt.get('passed') is True and receipt.get('heldThroughConstructorAndFinal') is True
             and receipt.get('parentFinalQualificationRequired') is True and receipt.get('completePrefixEntries') == 1846
             and receipt.get('wholePrefixBeforeReconciled') is True
             and receipt.get('wholePrefixFinalReconciliationRequired') is True
             and any(all(row.get(k) == q['python'][k] for k in ('path', 'sha256', 'sizeBytes'))
                     for row in receipt.get('runtimeFiles', [])), 'MANIFEST_PARENT_DATA_AUTHORITY')
        run = Path(q['run'])
        need(run.is_absolute() and run.resolve(strict=True) == run
             and not run.is_relative_to(self.source_root), 'MANIFEST_PARENT_EXTERNAL_RUN')
        run_state = self.state(run)
        need(stat.S_ISDIR(run_state.st_mode) and not stat.S_ISLNK(run_state.st_mode)
             and run_state.st_uid == os.getuid() and stat.S_IMODE(run_state.st_mode) == 0o700,
             'MANIFEST_PARENT_RUN_OWNER')
        parent = run / 'role'
        self.charge()
        if not parent.exists():
            os.mkdir(parent, 0o700)
        parent_state = self.state(parent)
        need(stat.S_ISDIR(parent_state.st_mode) and not stat.S_ISLNK(parent_state.st_mode)
             and parent_state.st_uid == os.getuid() and stat.S_IMODE(parent_state.st_mode) == 0o700,
             'MANIFEST_PARENT_ROLE_OWNER')
        self.root = parent / 'observer-admission'
        self.charge()
        os.mkdir(self.root, 0o700)
        self.charge()
        self.rootfd = os.open(self.root, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        root_state = self.state(self.root)
        need(self.frame(root_state) == self.frame(os.fstat(self.rootfd)), 'MANIFEST_PARENT_ROOT_FD')
        self.namespace = self.parents()
        startup.update(ownerEndNs=str(self.owner_end_ns), ownerDeadlineDomain='PYTHON_MONOTONIC_NS')
        self.startup = startup
        self.startup_sha = hashlib.sha256(json.dumps(startup, separators=(',', ':')).encode()).hexdigest()
        nonce = os.urandom(16).hex()
        self.charge(16)
        lock = self.write('lock', (nonce + '\n').encode())
        self.lockfd = self.rows[lock['path']]['fd']
        self.charge()
        fcntl.flock(self.lockfd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        value = {'schemaVersion': 1, 'kind': 'caseops-qa-manifest-owner-request-v1',
                 'sourceSha': q['sourceSha'], 'androidRoot': q['androidRoot'], 'helper': q['helper']['ref'],
                 'python': q['python'], 'nonce': nonce, 'run': str(run),
                 'directoryIdentity': self.frame(root_state)[:5], 'lock': lock, 'startup': startup}
        self.value = value
        self.reference = self.write('request.json', (json.dumps(value, separators=(',', ':')) + '\n').encode())
        self.names(['lock', 'request.json'])
        self.prepared = True
        return self.reference

    def observe(self, rows):
        import fcntl
        related = [r for r in rows.values() if any(type(arg) is str and arg.endswith('/android-observer-manifest.py') for arg in r['argv'])]
        need(len(related) <= 1, 'MANIFEST_PARENT_EXTRA_CHILD')
        if not related:
            if self.pid is not None and not self.done:
                need(False, 'MANIFEST_PARENT_CHILD_EXITED_WITHOUT_ACK')
            return
        row = related[0]
        args = row['argv']
        need(row['executable'] == self.value['python']['path'] and args[:6] == [self.value['python']['path'], *self.startup['flags']]
             and len(args) >= 9 and args[6] == '-c' and args[8] == self.value['helper']['path']
             and hashlib.sha256(args[7].encode()).hexdigest() == self.startup['bootstrapSha256'],
             'MANIFEST_PARENT_EXACT_CHILD_ARGV')
        if self.pid is None:
            self.pid = row['pid']
            self.pending_end = self.end
        need(row['pid'] == self.pid, 'MANIFEST_PARENT_EXTRA_CHILD')
        if self.done:
            return
        need(time.monotonic() < self.pending_end, 'MANIFEST_PARENT_ORIGINAL_ACK_END')
        seal_path = self.root / 'ready-complete'
        self.charge()
        if not seal_path.exists():
            return
        seal_raw = self.read(seal_path, 4096, pending=True)
        if seal_raw is None:
            return
        ready_raw = self.read(self.root / 'ready.json', 4096, pending=True)
        need(ready_raw is not None, 'MANIFEST_PARENT_READY_PUBLISHER')
        seal, ready = json.loads(seal_raw), json.loads(ready_raw)
        ready_frame = self.rows[str(self.root / 'ready.json')]['frame']
        seal_frame = self.rows[str(seal_path)]['frame']
        need(seal == {'schemaVersion': 1, 'kind': 'caseops-qa-manifest-owner-ready-seal-v1',
              'readySha256': hashlib.sha256(ready_raw).hexdigest(), 'readyMetadata': ready_frame},
             'MANIFEST_PARENT_SEALED_READY')
        need(set(ready) == {'schemaVersion', 'kind', 'nonce', 'requestSha256', 'pid', 'ppid', 'sourceSha', 'deadlineMonotonic', 'runtimePurposeSha256'}
             and ready['schemaVersion'] == 1 and ready['kind'] == 'caseops-qa-manifest-owner-ready-v1'
             and ready['nonce'] == self.value['nonce'] and ready['requestSha256'] == self.reference['sha256']
             and ready['pid'] == row['pid'] and ready['ppid'] == row['ppid'] and ready['sourceSha'] == self.value['sourceSha']
             and ready['runtimePurposeSha256'] == self.startup_sha and type(ready['deadlineMonotonic']) in (int, float)
             and time.monotonic() < ready['deadlineMonotonic'] <= min(self.end, time.monotonic() + 1),
             'MANIFEST_PARENT_READY_BINDING')
        self.pending_end = ready['deadlineMonotonic']
        observed = {k: row[k] for k in ('pid', 'ppid', 'pgid', 'uid', 'createdUtc', 'executable')}
        observed['argvSha256'] = hashlib.sha256(json.dumps(args, separators=(',', ':')).encode()).hexdigest()
        ack = dict(ready, kind='caseops-qa-manifest-owner-ack-v1',
                   requestMetadata=self.rows[str(self.root / 'request.json')]['frame'],
                   readyMetadata=ready_frame, sealMetadata=seal_frame, observedIdentity=observed)
        self.write('ack.json', (json.dumps(ack, separators=(',', ':')) + '\n').encode())
        self.charge()
        fcntl.flock(self.lockfd, fcntl.LOCK_UN)
        self.done = True
        self.names(['lock', 'request.json', 'ready.json', 'ready-complete', 'ack.json'])
        self.root_final = self.frame(self.state(self.root))

    def finalize(self):
        need(self.prepared and self.done, 'MANIFEST_PARENT_OUTCOME_UNVERIFIED')
        self.names(['lock', 'request.json', 'ready.json', 'ready-complete', 'ack.json'])
        for row in self.rows.values():
            self.charge()
            need(row['frame'] is not None and self.frame(os.fstat(row['fd'])) == row['frame']
                 and self.frame(self.state(row['path'])) == row['frame'], 'MANIFEST_PARENT_FINAL_INPUT9')
        need(self.parents() == self.namespace, 'MANIFEST_PARENT_FINAL_NAMESPACE')
        self.charge()
        need(self.frame(os.fstat(self.rootfd)) == self.frame(self.state(self.root)) == self.root_final,
             'MANIFEST_PARENT_FINAL_DIRECTORY9')
        self.final = True

    def close(self):
        errors = []
        def retain(_type, error, _traceback):
            if error is not None:
                errors.append(error)
            return error is not None
        for fd in [r['fd'] for r in self.rows.values()][::-1] + ([] if self.rootfd is None else [self.rootfd]):
            with ExitStack() as attempt:
                attempt.push(retain)
                os.close(fd)
        self.closed = not errors
        self.report.update(complete=self.final and self.closed, prepared=self.prepared,
                           acknowledged=self.done, childPid=self.pid, physicalBytes=self.read_bytes,
                           observations=self.observations, closed=self.closed)
        if errors:
            selected = errors[0]
            for later in errors[1:]:
                selected.add_note('Separate manifest parent close: ' + type(later).__name__)
            raise selected


def main():
    global HARD_END
    root_value = globals().get('SOURCE_ROOT')
    need(type(root_value) is str, 'SOURCE_STAMPED_ROOT_REQUIRED')
    root = Path(root_value).resolve(strict=True)
    need(str(root) == root_value and sys.version_info[:3] == (3, 13, 18)
         and sys.flags.isolated == 1 and sys.flags.no_site == 1
         and sys.dont_write_bytecode is True, 'EXACT_QUALIFIED_SOURCE_ONLY_SUPERVISOR')
    startup_start = time.monotonic_ns()
    startup_end = startup_start + 20_000_000_000
    q = receive(startup_start + 5_000_000_000)
    need(set(q) == {'kind', 'clockDomain', 'workEndNs', 'hardEndNs', 'generationId', 'processOwner', 'wrapper', 'env', 'observer'}
         and q['kind'] == 'caseops-maintained-owner-config-v1', 'OWNER_FIXED_CONFIG')
    need(q['clockDomain'] == 'NODE_HRTIME_NS' and all(type(q[key]) is str
         and re.fullmatch('[1-9][0-9]{0,29}', q[key]) is not None for key in ('workEndNs', 'hardEndNs')),
         'OWNER_NODE_CLOCK_DOMAIN')
    node_end, node_hard = int(q['workEndNs']), int(q['hardEndNs'])
    need(node_hard - node_end == 30_000_000_000, 'ORIGINAL_ANDROID_1800_PLUS_ONE30')
    end, HARD_END = startup_end, startup_end + 30_000_000_000
    python_anchor = None
    node_before = None
    need(type(q['generationId']) is str and re.fullmatch('[a-z0-9][a-z0-9-]{0,127}', q['generationId']) is not None,
         'OWNER_GENERATION_ID')
    env = q['env']
    need(type(env) is dict and len(env) <= 512
         and all(type(key) is str and type(value) is str for key, value in env.items())
         and env.get('CASEOPS_ANDROID_MAINTAINED_SDK_GENERATION') == q['generationId'], 'OWNER_FIXED_ROLE_ENVIRONMENT')
    owner_ref = q['processOwner']['ref']
    owner_raw = source_bytes(q['processOwner'], root / 'scripts/mobile/store_process_owner.py')
    wrapper_raw = source_bytes(q['wrapper'], root / 'scripts/mobile/build-android-local-acceptance.sh')
    scope = {'__name__': 'caseops_android_canonical_owner', '__file__': owner_ref['path']}
    exec(compile(owner_raw, owner_ref['path'], 'exec'), scope)
    # The same descriptor-verified wrapper buffer is executed; $0 retains the
    # canonical script path, so its original repo and argument guards remain.
    argv = ['/bin/bash', '-c', wrapper_raw.decode('utf-8', 'strict'), q['wrapper']['ref']['path']]
    inherited = os.fstat(3)
    need(stat.S_ISREG(inherited.st_mode) and inherited.st_uid == os.getuid()
         and inherited.st_nlink == 1, 'OWNER_INHERITED_READONLY_LEASE')
    process = None
    owner = None
    primary = None
    body = None
    cleanup = None
    cancelled = False
    cleanup_started = None
    cleanup_end = None
    separate = []
    manifest = None
    def retain_primary(_type, error, _traceback):
        nonlocal primary
        if error is not None and primary is None:
            primary = error
        return error is not None
    def retain_separate(_type, error, _traceback):
        if error is not None:
            separate.append(error)
        return error is not None
    try:
        # Delay an outcome only through this owner's cleanup and lease ACK.
        # The exact exception object is re-raised below, including interrupts.
        with ExitStack() as outcome:
            outcome.push(retain_primary)
            emit({'kind': 'caseops-maintained-owner-ready-v1', 'pid': os.getpid()})
            clock = receive(end)
            cancelled = clock == {'kind': 'release', 'passed': False}
            if cancelled:
                raise OwnerRefusal('OWNER_CANCELLED_BEFORE_TARGET')
            need(set(clock) == {'kind', 'domain', 'nodeBeforeNs'} and clock['kind'] == 'clock'
                 and clock['domain'] == 'NODE_HRTIME_NS' and type(clock['nodeBeforeNs']) is str
                 and re.fullmatch('[1-9][0-9]{0,29}', clock['nodeBeforeNs']) is not None,
                 'OWNER_SINGLE_CLOCK_BRACKET')
            node_before = clock['nodeBeforeNs']
            need(0 < node_end - int(node_before) <= 1800_000_000_000, 'OWNER_ORIGINAL_NODE_REMAINING')
            python_anchor = time.monotonic_ns()
            emit({'kind': 'caseops-maintained-owner-clock-v1', 'domain': 'PYTHON_MONOTONIC_NS',
                  'nodeBeforeNs': node_before, 'pythonAnchorNs': str(python_anchor)})
            go = receive(end)
            cancelled = go == {'kind': 'release', 'passed': False}
            if cancelled:
                raise OwnerRefusal('OWNER_CANCELLED_BEFORE_TARGET')
            need(set(go) == {'kind', 'generationId', 'domain', 'nodeBeforeNs', 'pythonAnchorNs', 'workEndNs', 'hardEndNs'}
                 and go['kind'] == 'go' and go['generationId'] == q['generationId']
                 and go['domain'] == 'PYTHON_MONOTONIC_NS' and go['nodeBeforeNs'] == node_before
                 and go['pythonAnchorNs'] == str(python_anchor) and all(type(go[key]) is str
                 and re.fullmatch('[1-9][0-9]{0,29}', go[key]) is not None for key in ('workEndNs', 'hardEndNs')),
                 'OWNER_EXACT_SINGLE_GO')
            candidate_end, candidate_hard = int(go['workEndNs']), int(go['hardEndNs'])
            need(time.monotonic_ns() < candidate_end <= python_anchor + node_end - int(node_before)
                 and candidate_hard - candidate_end == 30_000_000_000, 'OWNER_TRANSLATED_ORIGINAL_DEADLINE')
            end, HARD_END = candidate_end, candidate_hard
            need(time.monotonic_ns() < end, 'OWNER_ORIGINAL_BODY_DEADLINE')
            if q['observer'] is not None:
                manifest = ManifestAdmission(q['observer'], root, end)
                ref = manifest.prepare()
                need('CASEOPS_ANDROID_OBSERVER_ADMISSION' not in env, 'MANIFEST_PARENT_NO_EXTERNAL_REQUEST')
                env['CASEOPS_ANDROID_OBSERVER_ADMISSION'] = json.dumps(ref, separators=(',', ':'))
            process = subprocess.Popen(argv, cwd=root, env=env, stdin=subprocess.DEVNULL,
                                       stdout=2, stderr=2, pass_fds=(3,), start_new_session=True)
            # B is admitted from its real Popen and complete ancestry. The live
            # supervisors are not targets; no census rows are filtered or ignored.
            owner = scope['OwnedGroup'](process, argv, str(root), deadline=deadline_seconds(end))
            original_sample = owner.sample if manifest is not None else None
            had_sample = manifest is not None and 'sample' in vars(owner)
            own_sample = vars(owner).get('sample') if manifest is not None else None
            if manifest is not None:
                def manifest_sample(deadline):
                    rows = original_sample(deadline)
                    manifest.observe(rows)
                    return rows
                owner.sample = manifest_sample
            try:
                with ExitStack() as wait_attempt:
                    wait_attempt.push(retain_primary)
                    body = owner.wait(deadline_seconds(end))
            finally:
                if manifest is not None:
                    with ExitStack() as restore_attempt:
                        restore_attempt.push(retain_separate)
                        if had_sample:
                            owner.sample = own_sample
                        else:
                            del owner.sample
                        need(('sample' in vars(owner)) == had_sample
                             and owner.sample.__self__ is original_sample.__self__
                             and owner.sample.__func__ is original_sample.__func__, 'MANIFEST_PARENT_SAMPLER_RESTORE')
    finally:
        cleanup_started = time.monotonic_ns()
        cleanup_end = min(HARD_END, cleanup_started + 30_000_000_000)
        if owner is not None:
            with ExitStack() as cleanup_attempt:
                cleanup_attempt.push(retain_separate)
                cleanup = owner.finish(deadline_seconds(cleanup_end))
            if separate:
                reaped = False
                with ExitStack() as poll_attempt:
                    poll_attempt.push(retain_separate)
                    reaped = process.poll() is not None
                cleanup = {'complete': False, 'cleanupError': type(separate[0]).__name__,
                           'rootPid': process.pid, 'rootReaped': reaped}
        elif process is not None:
            # Failure to admit the created process never authorizes a blind
            # signal/adoption or another cleanup window.
            reaped = False
            with ExitStack() as poll_attempt:
                poll_attempt.push(retain_separate)
                reaped = process.poll() is not None
            cleanup = {'complete': False, 'cleanupError': 'OWNED_TARGET_ADMISSION_UNVERIFIED',
                       'rootPid': process.pid, 'rootReaped': reaped}
    if manifest is not None:
        manifest.end = deadline_seconds(cleanup_end)
        with ExitStack() as manifest_final:
            manifest_final.push(retain_separate)
            manifest.finalize()
        with ExitStack() as manifest_close:
            manifest_close.push(retain_separate)
            manifest.close()
    reported = False
    with ExitStack() as report_attempt:
        report_attempt.push(retain_separate)
        emit({'kind': 'caseops-maintained-owner-result-v1', 'targetPid': None if process is None else process.pid,
              'targetPgid': None if process is None else process.pid, 'body': body,
              'primary': public_error(primary, scope['OwnershipError']), 'cleanup': cleanup,
              'manifestAdmission': None if manifest is None else manifest.report,
              'supervisorPid': os.getpid(), 'supervisorIsTarget': False,
              'clockDomain': 'PYTHON_MONOTONIC_NS', 'pythonAnchorNs': None if python_anchor is None else str(python_anchor),
              'nodeBeforeNs': node_before, 'cleanupStartedNs': str(cleanup_started), 'cleanupEndNs': str(cleanup_end)})
        reported = True
    release = None
    if not cancelled and reported:
        with ExitStack() as ack_attempt:
            ack_attempt.push(retain_separate)
            release = receive(cleanup_end)
            need(type(release) is dict and set(release) == {'kind', 'passed'} and release['kind'] == 'release'
                 and type(release['passed']) is bool, 'OWNER_FINAL_LEASE_ACK')
    selected = primary if primary is not None else separate[0] if separate else None
    if selected is not None:
        for error in separate:
            if error is not selected:
                selected.add_note('Separate maintained owner failure: ' + type(error).__name__)
        raise selected
    success = primary is None and body is not None and body['exitCode'] == 0 and not body['timedOut']
    success = success and cleanup is not None and cleanup['complete'] is True and cleanup['rootReaped'] is True
    return 0 if success and release is not None and release['passed'] else 1


if __name__ == '__main__':
    try:
        status = main()
    except (KeyboardInterrupt, SystemExit) as error:
        os.write(2, (type(error).__name__ + ':ANDROID_MAINTAINED_OWNER_REFUSED\n').encode('ascii'))
        status = 130 if isinstance(error, KeyboardInterrupt) else 1
    except Exception as error:
        # No body/source/environment text is published on the control channel.
        os.write(2, (type(error).__name__ + ':ANDROID_MAINTAINED_OWNER_REFUSED\n').encode('ascii'))
        status = 1
    raise SystemExit(status)
