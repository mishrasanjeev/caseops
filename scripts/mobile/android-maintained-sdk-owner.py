"""SOURCE-ONLY narrow Android owner. Executed only by the reviewed Node bridge.

SOURCE_ROOT is stamped from that bridge's own source location into its verified
program buffer. There is no CLI for an arbitrary executable or SDK pathname.
The target group is Bash B, never the live Node/Python supervisors N/S.
"""
import base64
from contextlib import ExitStack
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


def main():
    global HARD_END
    root_value = globals().get('SOURCE_ROOT')
    need(type(root_value) is str, 'SOURCE_STAMPED_ROOT_REQUIRED')
    root = Path(root_value).resolve(strict=True)
    need(str(root) == root_value and sys.version_info[:3] == (3, 13, 18)
         and sys.flags.isolated == 1 and sys.flags.no_site == 1
         and sys.dont_write_bytecode is True, 'EXACT_QUALIFIED_SOURCE_ONLY_SUPERVISOR')
    q = receive(time.monotonic_ns() + 5_000_000_000)
    need(set(q) == {'kind', 'workEndNs', 'hardEndNs', 'generationId', 'processOwner', 'wrapper', 'env'}
         and q['kind'] == 'caseops-maintained-owner-config-v1', 'OWNER_FIXED_CONFIG')
    end = int(q['workEndNs'])
    HARD_END = int(q['hardEndNs'])
    need(0 < end - time.monotonic_ns() <= 1800_000_000_000
         and HARD_END - end == 30_000_000_000, 'ORIGINAL_ANDROID_1800_PLUS_ONE30')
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
    def retain_primary(_type, error, _traceback):
        nonlocal primary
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
            if clock == {'kind': 'release', 'passed': False}:
                cancelled = True
                raise OwnerRefusal('OWNER_CANCELLED_BEFORE_TARGET')
            need(clock == {'kind': 'clock'}, 'OWNER_SINGLE_CLOCK_BRACKET')
            emit({'kind': 'caseops-maintained-owner-clock-v1', 'monotonicNs': str(time.monotonic_ns())})
            go = receive(end)
            if go == {'kind': 'release', 'passed': False}:
                cancelled = True
                raise OwnerRefusal('OWNER_CANCELLED_BEFORE_TARGET')
            need(go == {'kind': 'go', 'generationId': q['generationId']}, 'OWNER_EXACT_SINGLE_GO')
            need(time.monotonic_ns() < end, 'OWNER_ORIGINAL_BODY_DEADLINE')
            process = subprocess.Popen(argv, cwd=root, env=env, stdin=subprocess.DEVNULL,
                                       stdout=2, stderr=2, pass_fds=(3,), start_new_session=True)
            # B is admitted from its real Popen and complete ancestry. The live
            # supervisors are not targets; no census rows are filtered or ignored.
            owner = scope['OwnedGroup'](process, argv, str(root), deadline=end / 1e9)
            body = owner.wait(end / 1e9)
    finally:
        cleanup_started = time.monotonic_ns()
        cleanup_end = min(HARD_END, cleanup_started + 30_000_000_000)
        if owner is not None:
            with ExitStack() as cleanup_attempt:
                cleanup_attempt.push(retain_separate)
                cleanup = owner.finish((cleanup_end // 1000) / 1e6)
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
    reported = False
    with ExitStack() as report_attempt:
        report_attempt.push(retain_separate)
        emit({'kind': 'caseops-maintained-owner-result-v1', 'targetPid': None if process is None else process.pid,
              'targetPgid': None if process is None else process.pid, 'body': body,
              'primary': public_error(primary, scope['OwnershipError']), 'cleanup': cleanup,
              'supervisorPid': os.getpid(), 'supervisorIsTarget': False,
              'cleanupStartedNs': str(cleanup_started), 'cleanupEndNs': str(cleanup_end)})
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
    if cancelled:
        return 1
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
