// Maintained SDK admission is source owned. Filesystem verification alone does
// not confer permission to execute a caller-supplied SDK or load its repository.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { ANDROID_SDK_SUPERVISOR_ROLE } from './android-maintained-sdk-supervisor.mjs';

export const ANDROID_MAINTAINED_SDK = Object.freeze({
  distribution: 'caseops-gradle-9.9.4-guava33.8.0-r1',
  upstreamGradle: '9.9.4', group: 'com.caseops.compat.kotlin',
  plugin: 'kotlin-gradle-plugin-caseops-guava33_8-r1',
  compiler: 'kotlin-compiler-embeddable-caseops-guava33_8-r1',
  kotlinVersion: '2.4.20',
});
const FRAME = ['dev', 'ino', 'mode', 'uid', 'gid', 'nlink', 'size', 'mtimeNs', 'ctimeNs'];
const REQUIRED_EVIDENCE = ['request', 'terminal', 'result', 'producerManifest', 'review'];
const HASH = /^[a-f0-9]{64}$/;
const QA_MANIFEST_BOOT_SHA256 = '8797e1292dcecacf93fb3b725e221d2b04eece640b6add85316b0c3e40309a2a';
const ID = /^[a-z0-9][a-z0-9-]{0,127}$/;
const admitted = new WeakMap();
const SOURCE_ROOT = path.resolve(fileURLToPath(new URL('../../', import.meta.url)));

// The exact installed generation and immutable producer evidence are source pinned.
// Committed producer provenance is bound; execution still requires the scoped owner.
// Failed/partial SDK output, test fixtures and runtime JSON cannot add entries.
const GENERATION_REGISTRY = Object.freeze({
  path: fileURLToPath(new URL('./android-maintained-sdk-generations.json', import.meta.url)),
  sha256: '465fbc54e2c35317f943f483592e7dfeae4046e850e1f8697344f77a1c6bb398', sizeBytes: 2008,
});
function sourceGenerations() {
  const fd = fs.openSync(GENERATION_REGISTRY.path, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const before = fs.fstatSync(fd, { bigint: true });
    assert.ok(before.isFile() && before.uid === BigInt(process.getuid()) && before.nlink === 1n
      && before.size === BigInt(GENERATION_REGISTRY.sizeBytes), 'ANDROID_SDK_SOURCE_REGISTRY_DESCRIPTOR');
    const bytes = fs.readFileSync(fd);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), GENERATION_REGISTRY.sha256, 'ANDROID_SDK_SOURCE_REGISTRY_HASH');
    const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    assert.ok(JSON.stringify(value) + '\n' === bytes.toString('utf8') && value.schemaVersion === 1
      && value.kind === 'caseops-maintained-sdk-generations-v1' && value.generations
      && typeof value.generations === 'object' && !Array.isArray(value.generations)
      && JSON.stringify(Object.keys(value).sort()) === JSON.stringify(['generations', 'kind', 'schemaVersion']), 'ANDROID_SDK_SOURCE_REGISTRY_SCHEMA');
    const after = fs.fstatSync(fd, { bigint: true }), named = fs.lstatSync(GENERATION_REGISTRY.path, { bigint: true });
    assert.ok(FRAME.every(key => before[key] === after[key] && before[key] === named[key]), 'ANDROID_SDK_SOURCE_REGISTRY_CHANGED');
    return Object.freeze(value.generations);
  } finally { fs.closeSync(fd); }
}
const GENERATIONS = sourceGenerations();
const same = (a, b) => FRAME.every(key => a[key] === b[key]);
const exact = (value, fields) => assert.ok(value && typeof value === 'object'
  && !Array.isArray(value) && JSON.stringify(Object.keys(value).sort()) === JSON.stringify([...fields].sort()), 'ANDROID_SDK_EXACT_SCHEMA');
const canonical = value => typeof value === 'string' && path.isAbsolute(value)
  && path.resolve(value) === value && !/[\0\r\n]/.test(value);
const relative = value => typeof value === 'string' && value.length <= 4096
  && value.split('/').every(part => part && part !== '.' && part !== '..'
    && /^[A-Za-z0-9_@.+~-]+$/.test(part));

function meter({ end, charge = () => {}, cleanupErrors = [] }) {
  assert.ok(Number.isFinite(end) && end > performance.now()
    && end <= performance.now() + 20000, 'ANDROID_SDK_ORIGINAL_ADMISSION_CLOCK');
  assert.equal(typeof charge, 'function');
  assert.ok(Array.isArray(cleanupErrors) && cleanupErrors.length === 0, 'ANDROID_SDK_CLEANUP_LEDGER');
  const counts = { readBytes: 0, observations: 0 };
  return {
    counts, cleanupErrors,
    use(bytes = 0, observations = 0) {
      assert.ok(performance.now() < end, 'ANDROID_SDK_ADMISSION_DEADLINE');
      assert.ok(Number.isSafeInteger(bytes) && bytes >= 0 && bytes <= 536870912 - counts.readBytes
        && Number.isSafeInteger(observations) && observations >= 0
        && observations <= 5000 - counts.observations, 'ANDROID_SDK_ADMISSION_BOUND');
      // The caller's existing ledger is charged before any IO, never reset.
      charge(bytes, observations); counts.readBytes += bytes; counts.observations += observations;
    },
  };
}
function closeFailure(m, phase, hasPrimary, error) {
  if (m.cleanupErrors.length < 8) m.cleanupErrors.push({ phase, code: 'ANDROID_SDK_CLOSE_FAILURE' });
  // Keep the body exception intact; the caller retains the separate ledger.
  if (!hasPrimary) throw error;
}
function state(file, m) { m.use(0, 1); return fs.lstatSync(file, { bigint: true }); }
function owned(value, kind) {
  assert.ok(typeof process.getuid === 'function' && value.uid === BigInt(process.getuid())
    && !value.isSymbolicLink() && (value.mode & 0o022n) === 0n
    && (kind === 'directory' ? value.isDirectory() : value.isFile() && value.nlink === 1n), 'ANDROID_SDK_MEMBER_OWNERSHIP');
}
function parents(file, m) {
  const result = [];
  for (let parent = path.dirname(file);;) {
    const s = state(parent, m);
    assert.ok(s.isDirectory() && !s.isSymbolicLink() && result.length < 128, 'ANDROID_SDK_PARENT_NAMESPACE');
    result.push([parent, ...['dev', 'ino', 'mode', 'uid', 'gid'].map(key => String(s[key]))]);
    if (parent === path.dirname(parent)) return result;
    parent = path.dirname(parent);
  }
}
function readFile(reference, m, maximum, retain = false) {
  exact(reference, ['path', 'sha256', 'sizeBytes']);
  assert.ok(canonical(reference.path) && HASH.test(reference.sha256)
    && Number.isSafeInteger(reference.sizeBytes) && reference.sizeBytes >= 0
    && reference.sizeBytes <= maximum, 'ANDROID_SDK_PINNED_REFERENCE');
  m.beforeOpen?.(); m.use(0, 1);
  const fd = fs.openSync(reference.path, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  const retained = m.retainFd?.(fd, reference.path, 'regular') ?? null;
  let hasPrimary = false, result;
  try {
    m.use(0, 1); const before = fs.fstatSync(fd, { bigint: true }); owned(before, 'regular');
    m.use(0, 1); const resolved = fs.realpathSync(reference.path);
    assert.ok(before.size === BigInt(reference.sizeBytes) && same(before, state(reference.path, m))
      && resolved === reference.path, 'ANDROID_SDK_INPUT_IDENTITY');
    const buffer = Buffer.alloc(Math.min(65536, reference.sizeBytes));
    const chunks = retain ? [] : null, hash = createHash('sha256'); let count = 0;
    try {
      while (count < reference.sizeBytes) {
        const width = Math.min(buffer.length, reference.sizeBytes - count); m.use(width);
        const n = fs.readSync(fd, buffer, 0, width, count);
        assert.ok(n === width, 'ANDROID_SDK_EARLY_EOF');
        hash.update(buffer.subarray(0, n)); if (chunks) chunks.push(Buffer.from(buffer.subarray(0, n))); count += n;
      }
      assert.equal(hash.digest('hex'), reference.sha256, 'ANDROID_SDK_INPUT_HASH');
      m.use(0, 1); assert.ok(same(before, fs.fstatSync(fd, { bigint: true }))
        && same(before, state(reference.path, m)), 'ANDROID_SDK_INPUT_CHANGED');
      result = { frame: before, bytes: chunks ? Buffer.concat(chunks) : null };
      if (retained) retained.frame = before;
    } finally { buffer.fill(0); for (const chunk of chunks ?? []) chunk.fill(0); }
  } catch (error) { hasPrimary = true; throw error; }
  finally {
    if (!retained) try { fs.closeSync(fd); } catch (error) {
      result?.bytes?.fill(0);
      closeFailure(m, 'input-descriptor', hasPrimary, error);
    }
  }
  return result;
}

/** Bounded real-filesystem verifier. Its result explicitly is NOT execution authority. */
function inspectTree(root, manifest, m) {
  assert.ok(canonical(root) && root !== SOURCE_ROOT && !root.startsWith(SOURCE_ROOT + path.sep), 'ANDROID_SDK_CANONICAL_ROOT');
  const parentBefore = parents(root, m), rootBefore = state(root, m); owned(rootBefore, 'directory');
  m.use(0, 1); const resolvedRoot = fs.realpathSync(root);
  assert.ok((rootBefore.mode & 0o077n) === 0n && resolvedRoot === root, 'ANDROID_SDK_PRIVATE_ROOT');
  exact(manifest, ['schemaVersion', 'kind', 'generationId', 'entries']);
  assert.ok(manifest.schemaVersion === 1 && manifest.kind === 'caseops-maintained-android-sdk-installed-v1'
    && ID.test(manifest.generationId) && Array.isArray(manifest.entries)
    && manifest.entries.length > 0 && manifest.entries.length <= 1000, 'ANDROID_SDK_MANIFEST');
  const expected = new Map(), caseNames = new Set(); let total = 0;
  for (const entry of manifest.entries) {
    m.use(0, 1); assert.ok(entry && ['directory', 'regular'].includes(entry.kind), 'ANDROID_SDK_MEMBER_KIND');
    exact(entry, entry.kind === 'directory' ? ['name', 'kind', 'mode'] : ['name', 'kind', 'mode', 'sha256', 'sizeBytes']);
    assert.ok((entry.name === '' && entry.kind === 'directory' || relative(entry.name))
      && !expected.has(entry.name) && !caseNames.has(entry.name.toLowerCase())
      && Number.isSafeInteger(entry.mode) && [0o400, 0o500, 0o600, 0o700].includes(entry.mode), 'ANDROID_SDK_MEMBER_SCHEMA');
    if (entry.kind === 'directory') assert.ok([0o500, 0o700].includes(entry.mode), 'ANDROID_SDK_DIRECTORY_MODE');
    else {
      assert.ok(HASH.test(entry.sha256) && Number.isSafeInteger(entry.sizeBytes)
        && entry.sizeBytes >= 0 && entry.sizeBytes <= 201326592
        && entry.sizeBytes <= 536870912 - total, 'ANDROID_SDK_MEMBER_EXTENT'); total += entry.sizeBytes;
    }
    expected.set(entry.name, Object.freeze({ ...entry })); caseNames.add(entry.name.toLowerCase());
  }
  assert.equal(expected.get('')?.kind, 'directory', 'ANDROID_SDK_ROOT_PRESENT');
  for (const entry of expected.values()) {
    if (entry.name) assert.equal(expected.get(path.posix.dirname(entry.name) === '.' ? '' : path.posix.dirname(entry.name))?.kind,
      'directory', 'ANDROID_SDK_COMPLETE_PARENT_SET');
  }
  const snapshots = new Map();
  function census(hashFiles) {
    const seen = new Set(), pending = [''];
    while (pending.length) {
      const name = pending.pop(), file = name ? path.join(root, ...name.split('/')) : root;
      const entry = expected.get(name); assert.ok(entry && !seen.has(name), 'ANDROID_SDK_UNIQUE_MEMBER'); seen.add(name);
      const before = state(file, m); owned(before, entry.kind);
      assert.equal(Number(before.mode & 0o777n), entry.mode, 'ANDROID_SDK_EXACT_MODE');
      if (entry.kind === 'regular') {
        assert.equal(before.size, BigInt(entry.sizeBytes), 'ANDROID_SDK_EXACT_SIZE');
        if (hashFiles) readFile({ path: file, sha256: entry.sha256, sizeBytes: entry.sizeBytes }, m, 201326592);
      } else {
        m.use(0, 1); const directory = fs.opendirSync(file); let hasPrimary = false;
        try {
          const names = new Set();
          for (;;) {
            m.use(0, 1); const child = directory.readSync(); if (!child) break;
            const next = name ? name + '/' + child.name : child.name;
            assert.ok(!names.has(child.name) && expected.has(next), 'ANDROID_SDK_UNEXPLAINED_MEMBER');
            names.add(child.name); pending.push(next);
          }
        } catch (error) { hasPrimary = true; throw error; }
        finally { try { directory.closeSync(); } catch (error) { closeFailure(m, 'directory', hasPrimary, error); } }
      }
      assert.ok(same(before, state(file, m)), 'ANDROID_SDK_MEMBER_CHANGED_DURING_OBSERVATION');
      if (hashFiles) snapshots.set(name, before);
      else assert.ok(same(before, snapshots.get(name)), 'ANDROID_SDK_FINAL_MEMBER_CHANGED');
    }
    assert.equal(seen.size, expected.size, 'ANDROID_SDK_COMPLETE_MEMBER_SET');
  }
  census(true); census(false);
  // Reconcile the complete observed set after both walks. Checking a nested
  // directory only while visiting it can miss a later insertion below it.
  for (const [name, before] of snapshots) {
    const file = name ? path.join(root, ...name.split('/')) : root;
    assert.ok(same(before, state(file, m)), 'ANDROID_SDK_FINAL_PATH_CHANGED');
  }
  assert.ok(same(rootBefore, state(root, m)), 'ANDROID_SDK_ROOT_CHANGED');
  assert.deepEqual(parents(root, m), parentBefore, 'ANDROID_SDK_PARENT_CHANGED');
  assert.equal(m.cleanupErrors.length, 0, 'ANDROID_SDK_CLEANUP_INCOMPLETE');
  const observation = Object.freeze({ kind: 'caseops-maintained-sdk-tree-observation-v1', generationId: manifest.generationId,
    entries: expected.size, readBytes: m.counts.readBytes, observations: m.counts.observations,
    completeUniqueRootPresentTwoPasses: true, executionAuthority: false });
  return { observation, root, expected, snapshots, parentBefore, rootBefore, census };
}

/** Legacy data-only inspector retains its original20s/5000/512MiB scope. */
export function inspectAndroidMaintainedSdkTree(root, manifest, options = {}) {
  const m = meter({ end: options.end ?? performance.now() + 20000, charge: options.charge,
    cleanupErrors: options.cleanupErrors });
  return inspectTree(root, manifest, m).observation;
}


/** NEW installed-SDK input scope. It never changes producer or legacy limits. */
export const ANDROID_SDK_LEASE_SCOPE = Object.freeze({
  kind: 'caseops-maintained-sdk-lease-input-scope-v1', admissionMilliseconds: 20000,
  readBytes: 536870912, observations: 22000, entries: 745, files: 728,
  directories: 17, descriptorLimit: 864, lockBytes: 16384,
  installedBytes: 249533130, compileSeconds: 1800, cleanupSeconds: 30,
});
const activeLeases = new WeakMap();
function generation(id) {
  assert.ok(typeof id === 'string' && ID.test(id), 'ANDROID_SDK_GENERATION_ID');
  assert.ok(Object.hasOwn(GENERATIONS, id), 'ANDROID_SDK_GENERATION_NOT_ADMITTED');
  const definition = GENERATIONS[id];
  exact(definition, ['installationRoot', 'installationManifest', 'evidence']);
  exact(definition.evidence, REQUIRED_EVIDENCE);
  // Definitions never escape through nested references on public tickets.
  return JSON.parse(JSON.stringify(definition));
}
/** Selection is only a one-use planning ticket. No filesystem or executable authority. */
export function admitAndroidMaintainedSdk(generationId) {
  generation(generationId);
  const ticket = Object.freeze({ kind: 'caseops-maintained-sdk-planning-ticket-v1', generationId,
    executionAuthority: false });
  admitted.set(ticket, generationId); return ticket;
}
/** Raw paths cannot outlive a one-use selector: execution requires the scoped owner. */
export function androidMaintainedSdkExecution(binding) {
  assert.ok(admitted.has(binding), 'ANDROID_SDK_EXECUTION_AUTHORITY_REQUIRED');
  admitted.delete(binding); throw new Error('ANDROID_SDK_SCOPED_LIFECYCLE_REQUIRED');
}
function leaseMeter({ admissionEnd, finalEnd, charge = () => {}, cleanupErrors = [] }) {
  const now = performance.now();
  assert.ok(Number.isFinite(admissionEnd) && admissionEnd > now && admissionEnd <= now + 20000
    && Number.isFinite(finalEnd) && finalEnd >= admissionEnd, 'ANDROID_SDK_LEASE_CLOCK');
  assert.equal(typeof charge, 'function');
  assert.ok(Array.isArray(cleanupErrors) && cleanupErrors.length === 0, 'ANDROID_SDK_CLEANUP_LEDGER');
  const held = [], counts = { readBytes: 0, observations: 0, closeAttempts: 0, closedDescriptors: 0 };
  let phase = 'admission', finishEnd = finalEnd;
  return {
    held, counts, cleanupErrors,
    finalPhase() { phase = 'final'; },
    shortenFinal(end) { assert.ok(Number.isFinite(end) && end <= finishEnd, 'ANDROID_SDK_NO_FINAL_CLOCK_EXTENSION'); finishEnd = end; },
    use(bytes = 0, observations = 0) {
      assert.ok(performance.now() < (phase === 'admission' ? admissionEnd : finishEnd), 'ANDROID_SDK_LEASE_DEADLINE');
      assert.ok(Number.isSafeInteger(bytes) && bytes >= 0 && bytes <= ANDROID_SDK_LEASE_SCOPE.readBytes - counts.readBytes
        && Number.isSafeInteger(observations) && observations >= 0
        && observations <= ANDROID_SDK_LEASE_SCOPE.observations - counts.observations, 'ANDROID_SDK_LEASE_BOUND');
      charge(bytes, observations); counts.readBytes += bytes; counts.observations += observations;
    },
    reserveFinal(observations) {
      assert.ok(Number.isSafeInteger(observations) && observations >= 0
        && observations <= ANDROID_SDK_LEASE_SCOPE.observations - counts.observations,
      'ANDROID_SDK_LEASE_FINAL_RESERVATION');
    },
    beforeOpen() { assert.ok(held.length < ANDROID_SDK_LEASE_SCOPE.descriptorLimit, 'ANDROID_SDK_LEASE_FD_BOUND'); },
    retainFd(fd, file, kind) { const row = { fd, file, kind, frame: null, closed: false }; held.push(row); return row; },
  };
}
function retainDirectory(file, expected, m, identityOnly = false) {
  m.beforeOpen(); m.use(0, 1);
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_DIRECTORY);
  const row = m.retainFd(fd, file, identityOnly ? 'ancestor' : 'directory');
  m.use(0, 1); const actual = fs.fstatSync(fd, { bigint: true });
  assert.ok(actual.isDirectory() && (identityOnly
    ? ['dev', 'ino', 'mode', 'uid', 'gid'].every((key, index) => String(actual[key]) === expected[index])
    : same(actual, expected)), 'ANDROID_SDK_LEASE_DIRECTORY_IDENTITY');
  row.frame = actual; return row;
}
function lockFile(root, generationId, m, handoff = null) {
  const parent = state(path.dirname(root), m); owned(parent, 'directory');
  assert.equal(parent.mode & 0o077n, 0n, 'ANDROID_SDK_LEASE_PRIVATE_PARENT');
  const file = root + '.use'; m.beforeOpen(); m.use(0, 1);
  const fd = fs.openSync(file, fs.constants.O_RDWR | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o400);
  const row = m.retainFd(fd, file, 'lock');
  m.use(0, 1); const before = fs.fstatSync(fd, { bigint: true }); owned(before, 'regular');
  assert.ok(before.size === 0n && same(before, state(file, m)), 'ANDROID_SDK_LEASE_EXCLUSIVE_LOCK');
  const bytes = Buffer.from(JSON.stringify({ kind: 'caseops-sdk-exclusive-use-v1', generationId, ownerPid: process.pid, handoff }) + '\n');
  assert.ok(bytes.length <= ANDROID_SDK_LEASE_SCOPE.lockBytes, 'ANDROID_SDK_LEASE_LOCK_BOUND');
  let at = 0;
  while (at < bytes.length) { m.use(); const n = fs.writeSync(fd, bytes, at, bytes.length - at, at); assert.ok(n > 0); at += n; }
  fs.fsyncSync(fd); m.use(bytes.length); const returned = Buffer.alloc(bytes.length);
  assert.equal(fs.readSync(fd, returned, 0, returned.length, 0), bytes.length);
  assert.ok(returned.equals(bytes), 'ANDROID_SDK_LEASE_LOCK_BYTES'); returned.fill(0); bytes.fill(0);
  m.use(0, 1); row.frame = fs.fstatSync(fd, { bigint: true });
  assert.ok(same(row.frame, state(file, m)), 'ANDROID_SDK_LEASE_LOCK_FRAME');
  row.reference = Object.freeze({ path: file, sha256: createHash('sha256').update(Buffer.from(JSON.stringify({ kind: 'caseops-sdk-exclusive-use-v1', generationId, ownerPid: process.pid, handoff }) + '\n')).digest('hex'), sizeBytes: Number(row.frame.size) }); return row;
}
function heldFrames(m, tree) {
  for (const row of m.held) {
    m.use(0, 1); const opened = fs.fstatSync(row.fd, { bigint: true });
    const name = path.relative(tree.root, row.file).split(path.sep).join('/');
    let named;
    if (row.kind === 'regular' && tree.expected.get(name)?.kind === 'regular'
      && path.join(tree.root, ...name.split('/')) === row.file) {
      // The adjacent full globalTreeFrames checks this exact pathname9.
      // Reuse its immutable comparison frame; every held FD still gets fstat9.
      named = tree.snapshots.get(name);
      assert.ok(row.frame && named && same(row.frame, named), 'ANDROID_SDK_LEASE_HELD_SDK_SNAPSHOT');
    } else named = state(row.file, m);
    assert.ok(row.frame && (row.kind === 'ancestor'
      ? ['dev', 'ino', 'mode', 'uid', 'gid'].every(key => row.frame[key] === opened[key] && opened[key] === named[key])
      : same(row.frame, opened) && same(opened, named)), 'ANDROID_SDK_LEASE_HELD_INPUT_CHANGED');
  }
}
function globalTreeFrames(tree, m) {
  for (const [name, before] of tree.snapshots) {
    const file = name ? path.join(tree.root, ...name.split('/')) : tree.root;
    assert.ok(same(before, state(file, m)), 'ANDROID_SDK_LEASE_FINAL_PATH_CHANGED');
  }
}
function errorKind(error) {
  try { const name = error == null ? String(error) : Object.getPrototypeOf(Object(error))?.constructor?.name;
    return typeof name === 'string' && /^[A-Za-z0-9_]{1,64}$/.test(name) ? name : 'Error';
  } catch { return 'Error'; }
}
function closeLease(m, lock, release, errors) {
  // FD cleanup is attempted even after an expired work clock or earlier close failure.
  let first, failed = false;
  const retain = error => { if (!failed) { first = error; failed = true; } };
  for (const row of [...m.held].reverse()) {
    if (row === lock) continue;
    m.counts.closeAttempts++;
    try { fs.closeSync(row.fd); row.closed = true; m.counts.closedDescriptors++; }
    catch (error) { retain(error); errors.push({ phase: 'descriptor-close', type: errorKind(error) }); }
  }
  let released = false;
  if (lock && release && !failed) try {
    m.use(0, 1); const opened = fs.fstatSync(lock.fd, { bigint: true });
    assert.ok(lock.frame && same(lock.frame, opened) && same(opened, state(lock.file, m)), 'ANDROID_SDK_LEASE_RELEASE_IDENTITY');
    m.use(0, 1); fs.unlinkSync(lock.file); m.use(0, 1);
    try { fs.lstatSync(lock.file, { bigint: true }); throw new Error('ANDROID_SDK_LEASE_RELEASE_NAME_REMAINS'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    released = true;
  } catch (error) { retain(error); errors.push({ phase: 'lock-release', type: errorKind(error) }); }
  if (lock) {
    m.counts.closeAttempts++;
    try { fs.closeSync(lock.fd); lock.closed = true; m.counts.closedDescriptors++; }
    catch (error) { retain(error); errors.push({ phase: 'lock-close', type: errorKind(error) }); }
  }
  return { error: first, failed, released };
}
async function withLease(root, manifest, context, action, purpose) {
  const m = context.m ?? leaseMeter(context), errors = [], token = Object.freeze({}), started = performance.now();
  let tree, lock, primary, value, hasPrimary = false, completed = false, cleanupComplete = purpose === 'observation';
  const retainPrimary = error => { if (!hasPrimary) { primary = error; hasPrimary = true; } };
  const record = { purpose, state: 'VALIDATING', targetCreated: false, cleanupComplete: false };
  activeLeases.set(token, record);
  try {
    assert.ok(canonical(root) && root !== SOURCE_ROOT && !root.startsWith(SOURCE_ROOT + path.sep), 'ANDROID_SDK_CANONICAL_ROOT');
    assert.ok(manifest.entries.length <= ANDROID_SDK_LEASE_SCOPE.entries, 'ANDROID_SDK_LEASE_ENTRY_BOUND');
    lock = lockFile(root, manifest.generationId, m, context.handoff);
    tree = inspectTree(root, manifest, m);
    const files = [...tree.expected.values()].filter(row => row.kind === 'regular').length;
    const directories = tree.expected.size - files;
    const total = [...tree.expected.values()].reduce((sum, row) => sum + (row.kind === 'regular' ? row.sizeBytes : 0), 0);
    assert.ok(files <= ANDROID_SDK_LEASE_SCOPE.files && directories <= ANDROID_SDK_LEASE_SCOPE.directories
      && total <= ANDROID_SDK_LEASE_SCOPE.installedBytes, 'ANDROID_SDK_LEASE_LAYOUT_BOUND');
    if (purpose === 'execution') assert.ok(files === 728 && directories === 17 && tree.expected.size === 745, 'ANDROID_SDK_LEASE_EXACT_INSTALLED_LAYOUT');
    retainDirectory(root, tree.rootBefore, m);
    for (const [file, ...identity] of tree.parentBefore) retainDirectory(file, identity, m, true);
    const finalBound = () => 7 * tree.expected.size + 4 * directories + 2 * (m.held.length + 1) + 6;
    m.reserveFinal(finalBound()); record.state = 'READY';
    // No raw paths or FDs escape. Data fixtures can only observe this lifecycle.
    const view = Object.freeze({ executionAuthority: false, facts: () => Object.freeze({ state: record.state,
      heldDescriptors: m.held.length, closedDescriptors: m.counts.closedDescriptors, ...m.counts }) });
    const beforeDispatch = () => {
      assert.equal(record.state, 'READY', 'ANDROID_SDK_LEASE_SINGLE_DISPATCH');
      tree.census(false); heldFrames(m, tree); globalTreeFrames(tree, m); m.reserveFinal(finalBound()); record.state = 'RUNNING';
    };
    value = await action({ token, view, beforeDispatch, m, tree, lock,
      acknowledgeCleanup(complete) { assert.equal(record.state, 'RUNNING', 'ANDROID_SDK_LEASE_CLEANUP_STATE'); cleanupComplete = complete === true; } });
    assert.ok(purpose === 'observation' || cleanupComplete, 'ANDROID_SDK_LEASE_TARGET_CLEANUP_UNVERIFIED');
    completed = true;
  } catch (error) { retainPrimary(error); }
  finally {
    m.finalPhase(); record.state = 'RECONCILING';
    if (tree) try { tree.census(false); tree.census(false); heldFrames(m, tree); globalTreeFrames(tree, m); }
    catch (error) { retainPrimary(error); errors.push({ phase: 'final-reconciliation', type: errorKind(error) }); }
    const closed = closeLease(m, lock, cleanupComplete && errors.length === 0, errors); if (closed.failed) retainPrimary(closed.error);
    record.state = closed.released ? 'CLOSED' : 'QUARANTINED'; record.cleanupComplete = cleanupComplete;
    try { m.use(); } catch (error) { retainPrimary(error); errors.push({ phase: 'final-original-clock', type: errorKind(error) }); }
    if (context.finalize) try { await context.finalize(!hasPrimary && completed && errors.length === 0 && closed.released); }
    catch (error) { retainPrimary(error); errors.push({ phase: 'supervisor-finalize', type: errorKind(error) }); }
    const receipt = Object.freeze({ kind: 'caseops-maintained-sdk-lease-receipt-v1', purpose,
      executionAuthority: false, completed: completed && !hasPrimary && errors.length === 0 && closed.released,
      state: record.state, strictTargetCleanupComplete: cleanupComplete,
      processReceipt: context.processReceipt ?? null, supervisorTerminal: context.supervisorTerminal ?? null,
      namespaceReconciled: !!tree && !errors.some(row => row.phase === 'final-reconciliation'),
      ...m.counts, descriptorCount: m.held.length, errors: Object.freeze(errors.map(row => Object.freeze({ ...row }))),
      seconds: (performance.now() - started) / 1000 });
    if (context.receiptLedger) try {
      assert.ok(Array.isArray(context.receiptLedger) && context.receiptLedger.length === 0, 'ANDROID_SDK_LEASE_RECEIPT_LEDGER'); context.receiptLedger.push(receipt);
    } catch (error) { retainPrimary(error); }
    activeLeases.delete(token);
    if (hasPrimary) throw primary;
    return Object.freeze({ observation: tree.observation, value, receipt });
  }
}
/** Data-only public fixture boundary. It cannot admit or dispatch an SDK generation. */
export async function withAndroidMaintainedSdkObservation(root, manifest, body, options = {}) {
  assert.equal(typeof body, 'function'); const end = options.end ?? performance.now() + 20000;
  return withLease(root, manifest, { admissionEnd: end, finalEnd: end, charge: options.charge,
    receiptLedger: options.receiptLedger }, async scope => { scope.beforeDispatch(); return await body(scope.view); }, 'observation');
}
// A separate reviewed local-supervisor role is required. It remains disabled
// while the cache-free Python prefix and its actual caller closure are pending.
const SUPERVISOR_ROLE = ANDROID_SDK_SUPERVISOR_ROLE;
const storeHosts = new WeakMap();
const STORE_NODE_KEYS = ['NODE_OPTIONS', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'CASEOPS_HOST_NODE_TRUST_POLICY_FILE', 'CASEOPS_HOST_NODE_TRUST_POLICY_SHA256',
  'NPM_CONFIG_USERCONFIG', 'NPM_CONFIG_GLOBALCONFIG', 'NPM_CONFIG_STRICT_SSL', 'NPM_CONFIG_REGISTRY'];
const STORE_PARTIAL_KEYS = ['CASEOPS_ANDROID_MAINTAINED_SDK_GENERATION', 'CASEOPS_ANDROID_MAINTAINED_SDK_LEASE_REF', 'CASEOPS_ANDROID_MAINTAINED_SDK_MAVEN'];
/** Fixed store host admission; this token contains no callable command or SDK path. */
export async function admitAndroidMaintainedStoreHost(config, { source, python, deadline }) {
  exact(config, ['kind', 'generationId', 'hostPolicy', 'npmUserConfig', 'npmGlobalConfig']);
  assert.equal(config.kind, 'caseops-android-maintained-store-v1', 'ANDROID_STORE_FIXED_PURPOSE');
  generation(config.generationId);
  assert.ok(Number.isFinite(deadline) && deadline > Date.now(), 'ANDROID_STORE_ORIGINAL_DEADLINE');
  assert.ok(!Object.keys(process.env).some(key => STORE_PARTIAL_KEYS.some(name => name.toUpperCase() === key.toUpperCase())), 'ANDROID_STORE_PARTIAL_LEASE_ENV');
  const startNs = process.hrtime.bigint(), admissionEnd = performance.now() + 20000;
  const remaining = Math.min(1800000, deadline - Date.now() - 30000);
  assert.ok(remaining > 0, 'ANDROID_STORE_ORIGINAL_DEADLINE');
  const workEndNs = startNs + BigInt(Math.floor(remaining)) * 1000000n, hardEndNs = workEndNs + 30000000000n;
  const host = await import('./android-host-launch.mjs'), policy = host.readAndroidHostPolicy(config.hostPolicy);
  assert.equal(policy.source.sourceSha, source.sourceSha, 'ANDROID_STORE_SOURCE');
  assert.equal(policy.source.sourceFingerprint, source.sourceFingerprint, 'ANDROID_STORE_SOURCE');
  assert.deepEqual(python, SUPERVISOR_ROLE.python, 'ANDROID_STORE_PYTHON18');
  const nodeEnvironment = { ...policy.nodeEnvironment };
  for (const [role, key] of [['npmUserConfig', 'NPM_CONFIG_USERCONFIG'], ['npmGlobalConfig', 'NPM_CONFIG_GLOBALCONFIG']]) {
    const ref = config[role]; exact(ref, ['path', 'sha256', 'sizeBytes']);
    const bytes = host.readAndroidHostInput(ref, { end: admissionEnd, limit: 16384 });
    try { assert.equal(bytes.toString('utf8'), '; CaseOps isolated public npm configuration.\n', 'ANDROID_STORE_NEUTRAL_NPM_CONFIG'); }
    finally { bytes.fill(0); }
    nodeEnvironment[key] = ref.path;
  }
  nodeEnvironment.NPM_CONFIG_STRICT_SSL = 'true'; nodeEnvironment.NPM_CONFIG_REGISTRY = 'https://registry.npmjs.org/';
  assert.ok(performance.now() < admissionEnd && process.hrtime.bigint() < workEndNs, 'ANDROID_STORE_ADMISSION_END');
  const supervisor = supervisorStartupRole(SUPERVISOR_ROLE);
  const startup = await supervisor.verifyStartup.call(supervisor.role, { workEndNs, hardEndNs });
  const token = Object.freeze({ kind: 'caseops-admitted-maintained-store-host-v1', executionAuthority: false });
  storeHosts.set(token, { config: structuredClone(config), source: structuredClone(source), policy, supervisor, startup,
    nodeEnvironment: Object.freeze(nodeEnvironment), workEndNs, hardEndNs, closed: false });
  return token;
}
function storeHost(token) {
  const value = storeHosts.get(token);
  assert.ok(value && !value.closed && process.hrtime.bigint() < value.workEndNs, 'ANDROID_STORE_LIVE_HOST_REQUIRED');
  return value;
}
export function composeAndroidMaintainedStoreCommand(token, command, environment) {
  const value = storeHost(token), output = { ...environment };
  for (const key of Object.keys(output)) for (const wanted of STORE_NODE_KEYS) if (key.toUpperCase() === wanted.toUpperCase()) {
    assert.ok(key === wanted && output[key] === value.nodeEnvironment[wanted], 'ANDROID_STORE_NODE_ENV_OVERRIDE'); delete output[key];
  }
  assert.ok(!Object.keys(output).some(key => /^(?:NODE_EXTRA_CA_CERTS|NODE_USE_SYSTEM_CA|NODE_USE_ENV_PROXY|NODE_TLS_REJECT_UNAUTHORIZED|OPENSSL_CONF|OPENSSL_CONF_INCLUDE|PYTHONHOME|PYTHONPATH|HTTP_PROXY|HTTPS_PROXY|ALL_PROXY|NO_PROXY)$/i.test(key)), 'ANDROID_STORE_CROSS_ROLE_OVERRIDE');
  const flags = [...value.supervisor.flags];
  const startup = JSON.stringify(flags);
  for (const key of Object.keys(output)) if (key.toUpperCase() === 'CASEOPS_STORE_PYTHON_STARTUP')
    assert.ok(key === 'CASEOPS_STORE_PYTHON_STARTUP' && output[key] === startup, 'ANDROID_STORE_PYTHON_OVERRIDE');
  output.CASEOPS_STORE_PYTHON_STARTUP = startup;
  let args = [...command.args];
  if (command.tool === 'node') Object.assign(output, value.nodeEnvironment);
  if (command.tool === 'python') {
    assert.equal(args[0], '-c', 'ANDROID_STORE_FIXED_PYTHON_COMMAND'); args = [...flags, ...args];
  }
  return { environment: output, args, pythonFlags: flags,
    ownerEnds: { workEndNs: value.workEndNs, hardEndNs: value.hardEndNs } };
}
export async function closeAndroidMaintainedStoreHost(token) {
  const value = storeHosts.get(token); assert.ok(value && !value.closed, 'ANDROID_STORE_LIVE_HOST_REQUIRED');
  value.closed = true; let primary, failed = false;
  try { await value.startup.reconcile(); } catch (error) { primary = error; failed = true; }
  try { await value.startup.close(); } catch (error) { if (!failed) { primary = error; failed = true; } }
  storeHosts.delete(token); if (failed) throw primary;
  return value.startup.report;
}
/** Only the canonical store executor can issue this one-use bundle capability. */
export async function runAndroidMaintainedStoreBundle(capability) {
  const { consumeAndroidMaintainedStoreBundle } = await import('./store-packaging-execution.mjs');
  const invocation = consumeAndroidMaintainedStoreBundle(capability), admitted = storeHost(invocation.host);
  assert.ok(['android-store', 'android-qualification'].includes(invocation.purpose), 'ANDROID_STORE_FIXED_PURPOSE');
  assert.equal(invocation.sourceSha, admitted.source.sourceSha, 'ANDROID_STORE_SOURCE');
  const definition = generation(admitted.config.generationId), start = performance.now();
  const finalEnd = start + Number(admitted.hardEndNs - process.hrtime.bigint()) / 1000000;
  const m = leaseMeter({ admissionEnd: Math.min(start + 20000, finalEnd - 30000), finalEnd });
  let leaseEntered = false, hasPrimary = false;
  try {
  const manifest = jsonReference(definition.installationManifest, m, 1048576);
  assert.equal(manifest.generationId, admitted.config.generationId);
  for (const role of REQUIRED_EVIDENCE) {
    const row = readFile(definition.evidence[role], m, 8388608, role === 'terminal');
    if (role === 'terminal') try {
      const t = JSON.parse(row.bytes); assert.ok(t.passed === true && t.failure === null && t.terminalRssError === null && t.descriptorCloseFailures?.length === 0, 'ANDROID_SDK_PRODUCER_NOT_COMPLETE');
    } finally { row.bytes.fill(0); }
  }
  const context = { m, finalEnd, handoff: { kind: 'caseops-maintained-store-bundle-v1', purpose: invocation.purpose,
    sourceRoot: SOURCE_ROOT, sourceSha: invocation.sourceSha, requestSha256: invocation.requestSha256,
    workEndNs: String(admitted.workEndNs), hardEndNs: String(admitted.hardEndNs) }, receiptLedger: [] };
  leaseEntered = true;
  return await withLease(definition.installationRoot, manifest, context, async scope => {
    const host = await import('./android-host-launch.mjs');
    assert.deepEqual(invocation.args, host.androidStoreGradleArguments(invocation.binding), 'ANDROID_STORE_CANONICAL_GRADLE_ARGV');
    const dispatch = await host.prepareAndroidStoreGradleDispatch(admitted.config.hostPolicy, invocation.args, invocation.binding,
      { workEndNs: admitted.workEndNs, hardEndNs: admitted.hardEndNs });
    const repository = path.join(definition.installationRoot, 'maven');
    for (const [key, expected] of [['CASEOPS_ANDROID_MAINTAINED_SDK_GENERATION', admitted.config.generationId],
      ['CASEOPS_ANDROID_MAINTAINED_SDK_LEASE_REF', JSON.stringify(scope.lock.reference)], ['CASEOPS_ANDROID_MAINTAINED_SDK_MAVEN', repository]]) {
      for (const actual of Object.keys(dispatch.env)) if (actual.toUpperCase() === key.toUpperCase()) {
        assert.ok(actual === key && dispatch.env[actual] === expected, 'ANDROID_STORE_SDK_ENV_OVERRIDE');
      }
    }
    dispatch.env.CASEOPS_ANDROID_MAINTAINED_SDK_GENERATION = admitted.config.generationId;
    dispatch.env.CASEOPS_ANDROID_MAINTAINED_SDK_LEASE_REF = JSON.stringify(scope.lock.reference);
    dispatch.env.CASEOPS_ANDROID_MAINTAINED_SDK_MAVEN = repository;
    const init = maintainedInit(repository);
    try { host.writeAndroidHostOutput(path.join(dispatch.env.GRADLE_USER_HOME, 'init.d/caseops-maintained-sdk.gradle'), init, dispatch.end); }
    finally { init.fill(0); }
    const executable = path.join(definition.installationRoot, ANDROID_MAINTAINED_SDK.distribution, 'bin/gradle');
    const expected = scope.tree.expected.get(ANDROID_MAINTAINED_SDK.distribution + '/bin/gradle');
    assert.ok(expected && expected.kind === 'regular', 'ANDROID_STORE_FIXED_SDK_EXECUTABLE');
    scope.beforeDispatch(); activeLeases.get(scope.token).targetCreated = true;
    try { return await invocation.execute({ ...dispatch, executable, executableSha256: expected.sha256 }); }
    finally { const cleanup = invocation.cleanup(); scope.acknowledgeCleanup(cleanup?.complete === true); context.processReceipt = cleanup; }
  }, 'execution');
  } catch (error) { hasPrimary = true; throw error; }
  finally {
    if (!leaseEntered) {
      m.finalPhase(); const separate = [], closed = closeLease(m, null, false, separate);
      if (closed.failed && !hasPrimary) throw closed.error;
    }
  }
}
export async function runAndroidMaintainedSdkCompile(generationId, compilePlanReference, options = {}) {
  const definition = generation(generationId);
  assert.ok(SUPERVISOR_ROLE, 'ANDROID_SDK_SUPERVISOR_ROLE_NOT_ADMITTED');
  return runCanonicalMaintainedCompile(generationId, definition, compilePlanReference, options);
}
export async function runAndroidMaintainedGradleChild(policyReference, args) {
  // Selection precedes any host/environment preparation and never falls back.
  const generationId = process.env.CASEOPS_ANDROID_MAINTAINED_SDK_GENERATION;
  const definition = generation(generationId);
  return dispatchMaintainedGradleChild(generationId, definition, policyReference, args);
}

function jsonReference(reference, m, maximum) {
  const value = readFile(reference, m, maximum, true);
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(value.bytes)); }
  finally { value.bytes.fill(0); }
}
function compileBodyError(code, receipt) {
  const error = new Error(code); error.caseopsCompileReceipt = receipt; return error;
}
function fixedChannel(child, endNs) {
  const queue = [], waits = []; let buffer = Buffer.alloc(0), received = 0, receivedMessages = 0, failure = null;
  function rejectAll(error) { failure ??= error; while (waits.length) waits.shift().reject(failure); }
  child.stdout.on('data', bytes => {
    try {
      received += bytes.length;
      assert.ok(received <= 3 * 1048576 && buffer.length + bytes.length <= 1048576, 'ANDROID_SDK_OWNER_CHANNEL_BOUND');
      buffer = Buffer.concat([buffer, bytes]);
      for (;;) {
        const at = buffer.indexOf(10); if (at < 0) break;
        const line = buffer.subarray(0, at); buffer = buffer.subarray(at + 1);
        const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(line));
        const expected = ['caseops-maintained-owner-ready-v1', 'caseops-maintained-owner-clock-v1', 'caseops-maintained-owner-result-v1'];
        assert.ok(receivedMessages < expected.length && value.kind === expected[receivedMessages++], 'ANDROID_SDK_OWNER_EXACT_MESSAGE_ORDER');
        if (waits.length) waits.shift().resolve(value); else queue.push(value);
      }
      assert.ok(queue.length <= 3, 'ANDROID_SDK_OWNER_MESSAGE_COUNT');
    } catch (error) { rejectAll(error); }
  });
  child.once('error', rejectAll);
  child.once('close', () => { if (buffer.length || waits.length || queue.length || receivedMessages !== 3) rejectAll(new Error('ANDROID_SDK_OWNER_OUTCOME_INCOMPLETE')); });
  async function next(kind, deadlineNs = endNs) {
    if (failure) throw failure;
    assert.ok(deadlineNs <= endNs, 'ANDROID_SDK_OWNER_NO_DEADLINE_EXTENSION');
    const remaining = Number(deadlineNs - process.hrtime.bigint()) / 1e6;
    assert.ok(remaining > 0, 'ANDROID_SDK_OWNER_ORIGINAL_DEADLINE');
    let timer, waiting;
    try {
      const result = queue.length ? queue.shift() : await new Promise((resolve, reject) => {
        waiting = { resolve, reject }; waits.push(waiting);
        timer = setTimeout(() => reject(new Error('ANDROID_SDK_OWNER_ORIGINAL_DEADLINE')), remaining);
      });
      assert.equal(result.kind, kind, 'ANDROID_SDK_OWNER_FIXED_MESSAGE'); return result;
    } finally { clearTimeout(timer); if (waiting) { const at = waits.indexOf(waiting); if (at >= 0) waits.splice(at, 1); } }
  }
  function send(value) {
    const bytes = Buffer.from(JSON.stringify(value) + '\n');
    assert.ok(bytes.length <= 131072, 'ANDROID_SDK_OWNER_REQUEST_BOUND');
    assert.ok(process.hrtime.bigint() < endNs, 'ANDROID_SDK_OWNER_ORIGINAL_DEADLINE');
    child.stdin.write(bytes);
  }
  const assertFinal = () => { if (failure !== null) throw failure; assert.ok(receivedMessages === 3 && !buffer.length && !queue.length && !waits.length, 'ANDROID_SDK_OWNER_FINAL_CHANNEL'); };
  return { next, send, assertFinal, facts: () => ({ receivedBytes: received, receivedMessages, failureClass: failure === null ? null : errorKind(failure) }) };
}
function supervisorStartupRole(role) {
  const code = 'ANDROID_SDK_EXACT_SUPERVISOR_STARTUP_ROLE';
  assert.ok(role && typeof role === 'object' && !Array.isArray(role), code);
  const verifyStartup = role?.verifyStartup, python = role?.python, flags = role?.flags;
  assert.ok(typeof verifyStartup === 'function' && python && typeof python === 'object' && !Array.isArray(python)
    && JSON.stringify(Object.keys(python).sort()) === JSON.stringify(['path', 'sha256', 'sizeBytes'])
    && canonical(python.path) && typeof python.sha256 === 'string' && HASH.test(python.sha256)
    && Number.isSafeInteger(python.sizeBytes) && python.sizeBytes > 0
    && Array.isArray(flags) && flags.length >= 3 && flags[0] === '-I' && flags[1] === '-B' && flags[2] === '-S'
    && flags.every(flag => typeof flag === 'string' && flag.length > 0 && !/[\0\r\n]/.test(flag)), code);
  return Object.freeze({ role, verifyStartup, pythonPath: python.path, python: Object.freeze({...python}), flags: Object.freeze([...flags]) });
}
function qualifiedParentPython(supervisor, startup, m) {
  const report = startup.report;
  assert.ok(report?.kind === 'CASEOPS_PYTHON31318_SUPERVISOR_STARTUP_LEASE_V1' && report.profile === 'S'
    && report.heldDescriptors === 641, 'ANDROID_SDK_QUALIFIED_PARENT_RUNTIME');
  assert.deepEqual(supervisor.flags, supervisor.role.flags, 'ANDROID_SDK_PARENT_FLAGS_CHANGED');
  assert.ok(supervisor.flags.length === 5 && supervisor.flags[3] === '-X' && supervisor.flags[4].startsWith('pycache_prefix='), 'ANDROID_SDK_PARENT_CACHE_FLAGS');
  const file = supervisor.flags[4].slice(15), cache = state(file, m); owned(cache, 'directory');
  assert.equal(cache.mode & 0o777n, 0o500n, 'ANDROID_SDK_PARENT_CACHE0500');
  const receipt = report.parentDataReceipt; exact(receipt, ['path', 'sha256', 'sizeBytes']);
  assert.ok(receipt.path === path.join(path.dirname(file), 'parent-data-admission.json') && HASH.test(receipt.sha256)
    && Number.isSafeInteger(receipt.sizeBytes) && receipt.sizeBytes > 0 && receipt.sizeBytes <= 1048576, 'ANDROID_SDK_PARENT_DATA_REFERENCE');
  return Object.freeze({ kind: 'caseops-maintained-parent-python31318-v1', python: supervisor.python,
    flags: supervisor.flags, cache: Object.freeze({ path: file, frame9: Object.freeze(FRAME.map(key => String(cache[key]))) }),
    parentDataReceipt: Object.freeze({...receipt}), leaseOwnerPid: process.pid, parentRuntimeFinalRequired: true });
}
function ownerClockBridge(clock, before, after, workEndNs, hardEndNs) {
  exact(clock, ['kind', 'domain', 'nodeBeforeNs', 'pythonAnchorNs']);
  assert.ok(clock.kind === 'caseops-maintained-owner-clock-v1' && clock.domain === 'PYTHON_MONOTONIC_NS'
    && clock.nodeBeforeNs === String(before) && typeof clock.pythonAnchorNs === 'string'
    && /^[1-9][0-9]{0,29}$/.test(clock.pythonAnchorNs), 'ANDROID_SDK_FIXED_CLOCK_ACK');
  assert.ok([before, after, workEndNs, hardEndNs].every(value => typeof value === 'bigint')
    && before <= after && after < workEndNs && hardEndNs - workEndNs === 30n * 1000000000n, 'ANDROID_SDK_CLOCK_BRACKET_EXPIRED');
  const pythonAnchorNs = BigInt(clock.pythonAnchorNs), pythonWorkEndNs = pythonAnchorNs + workEndNs - after;
  return Object.freeze({ before, after, pythonAnchorNs, pythonWorkEndNs, pythonHardEndNs: pythonWorkEndNs + 30n * 1000000000n, workEndNs, hardEndNs });
}
function ownerCleanupClock(bridge, value) {
  assert.ok(typeof value === 'string' && /^[1-9][0-9]{0,29}$/.test(value), 'ANDROID_SDK_FIXED_CLEANUP_CLOCK');
  const ns = BigInt(value); assert.ok(ns >= bridge.pythonAnchorNs, 'ANDROID_SDK_CLEANUP_BEFORE_ANCHOR');
  const mapped = bridge.before + ns - bridge.pythonAnchorNs;
  return mapped < bridge.hardEndNs ? mapped : bridge.hardEndNs;
}
function preflightOwnerControl(m) {
  // Responses, config reads and inherited-FD reads are separate input extents.
  m.use(3 * 1048576 + 131072 + ANDROID_SDK_LEASE_SCOPE.lockBytes, 16);
}
async function runCanonicalMaintainedCompile(generationId, definition, planReference, options) {
  const start = performance.now(), startNs = process.hrtime.bigint();
  const workEndNs = startNs + 1800n * 1000000000n, hardEndNs = workEndNs + 30n * 1000000000n;
  const context = { admissionEnd: start + 20000, finalEnd: start + 1830000,
    charge: options.charge, receiptLedger: options.receiptLedger };
  const m = leaseMeter(context); context.m = m;
  let startup, child, hasOriginal = false, supervisorExitObserved = false, supervisorReceipt = null, leaseEntered = false;
  try {
    const supervisor = supervisorStartupRole(SUPERVISOR_ROLE);
    startup = await supervisor.verifyStartup.call(supervisor.role, { workEndNs, hardEndNs });
    assert.ok(startup && typeof startup.reconcile === 'function' && typeof startup.close === 'function', 'ANDROID_SDK_SUPERVISOR_STARTUP_LEASE');
    const plan = jsonReference(planReference, m, 131072);
    exact(plan, ['kind', 'generationId', 'hostPolicyReference', 'sourceSha', 'sourceFingerprint', 'sourceFiles']);
    assert.equal(plan.kind, 'caseops-android-maintained-compile-plan-v1'); assert.equal(plan.generationId, generationId);
    const host = await import('./android-host-launch.mjs');
    const policy = host.readAndroidHostPolicy(plan.hostPolicyReference);
    assert.equal(plan.sourceSha, policy.source.sourceSha); assert.equal(plan.sourceFingerprint, policy.source.sourceFingerprint);
    assert.equal(process.env.CASEOPS_ANDROID_COMPILE_READY_GO, plan.sourceSha, 'ANDROID_HOST_COMPILE_NOT_ARMED');
    exact(plan.sourceFiles, ['helper', 'owner', 'processOwner', 'wrapper', 'apkInspector', 'apkInspectionEntry']);
    for (const [role, name] of [['helper', 'android-maintained-sdk.mjs'], ['owner', 'android-maintained-sdk-owner.py'], ['processOwner', 'store_process_owner.py'], ['wrapper', 'build-android-local-acceptance.sh'], ['apkInspector', 'inspect-android-local-apk.py'], ['apkInspectionEntry', 'android-apk-inspection.mjs']]) {
      assert.equal(plan.sourceFiles[role].path, path.join(SOURCE_ROOT, 'scripts/mobile', name), 'ANDROID_SDK_CANONICAL_OWNER_SOURCE');
    }
    readFile(plan.sourceFiles.helper, m, 131072);
    const actor = readFile(plan.sourceFiles.owner, m, 32768, true);
    const processCode = readFile(plan.sourceFiles.processOwner, m, 32768, true);
    const wrapperCode = readFile(plan.sourceFiles.wrapper, m, 32768, true);
    const source = Buffer.concat([Buffer.from('SOURCE_ROOT = ' + JSON.stringify(SOURCE_ROOT) + '\n'), actor.bytes]); actor.bytes.fill(0);
    const manifest = jsonReference(definition.installationManifest, m, 1048576);
    assert.equal(manifest.generationId, generationId);
    for (const role of REQUIRED_EVIDENCE) {
      const observed = readFile(definition.evidence[role], m, 8388608, role === 'terminal');
      if (role === 'terminal') try {
        const terminal = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(observed.bytes));
        assert.ok(terminal.passed === true && terminal.failure === null && terminal.terminalRssError === null
          && terminal.descriptorCloseFailures?.length === 0, 'ANDROID_SDK_PRODUCER_NOT_COMPLETE');
      } finally { observed.bytes.fill(0); }
    }
    const parentPython = qualifiedParentPython(supervisor, startup, m);
    const apkSource = readFile(plan.sourceFiles.apkInspector, m, 32768, true);
    const apkEntry = readFile(plan.sourceFiles.apkInspectionEntry, m, 32768, true);
    apkSource.bytes.fill(0); apkEntry.bytes.fill(0);
    const buildRoot = process.env.CASEOPS_ANDROID_BUILD_ROOT;
    assert.ok(canonical(buildRoot) && buildRoot !== SOURCE_ROOT && !buildRoot.startsWith(SOURCE_ROOT + path.sep), 'ANDROID_SDK_APK_BUILD_ROOT_REQUIRED');
    // Fixed new-purpose inputs/control, prepaid without resetting the lease ledger.
    m.use(1048576, 256);
    const apkInspection = Object.freeze({ kind: 'caseops-apk-contents-inspection-v1', purpose: 'APK_CONTENTS_INSPECTION',
      source: Object.freeze({ ...plan.sourceFiles.apkInspector }), entry: Object.freeze({ ...plan.sourceFiles.apkInspectionEntry }),
      wrapper: Object.freeze({ ...plan.sourceFiles.wrapper }), buildRoot });
    let observer = null;
    assert.ok(!Object.hasOwn(process.env, 'CASEOPS_ANDROID_OBSERVER_ADMISSION'), 'ANDROID_SDK_NO_EXTERNAL_OBSERVER_REQUEST');
    if (process.env.CASEOPS_MOBILE_ANDROID_PRIVACY_OBSERVER === '1') {
      for (const [key, value] of [['CASEOPS_ANDROID_OBSERVER_PYTHON', parentPython.python.path], ['CASEOPS_ANDROID_OBSERVER_PYTHON_SHA256', parentPython.python.sha256]])
        if (Object.hasOwn(process.env, key)) assert.equal(process.env[key], value, 'ANDROID_SDK_OBSERVER_PYTHON18');
      const ref = policy.sourceFiles.qaManifest, helper = readFile(ref, m, 32768, true);
      assert.equal(ref.path, path.join(SOURCE_ROOT, 'scripts/mobile/android-observer-manifest.py'), 'ANDROID_SDK_MANIFEST_HELPER_SOURCE');
      // Suballocation is prepaid once, nonrefunded, inside the original lease ledger.
      m.use(1048576, 512);
      observer = { run: path.dirname(plan.hostPolicyReference.path), sourceSha: plan.sourceSha,
        androidRoot: path.join(SOURCE_ROOT, 'apps/mobile/android'), helper: { ref, base64: helper.bytes.toString('base64') },
        python: parentPython.python, startup: { kind: 'caseops-qa-manifest-python31318-startup-v1', purpose: 'QA_MERGED_MANIFEST',
          flags: parentPython.flags, cache: parentPython.cache, bootstrapSha256: QA_MANIFEST_BOOT_SHA256,
          parentDataReceipt: parentPython.parentDataReceipt, leaseOwnerPid: parentPython.leaseOwnerPid } };
      helper.bytes.fill(0);
    }
    context.handoff = Object.freeze({ sourceRoot: SOURCE_ROOT, hostPolicySha256: plan.hostPolicyReference.sha256,
      manifestSha256: definition.installationManifest.sha256, qualifiedParentPython: parentPython, apkInspection, workEndNs: String(workEndNs), hardEndNs: String(hardEndNs) });
    leaseEntered = true;
    return await withLease(definition.installationRoot, manifest, context, async scope => {
      // Source emits at most READY, CLOCK, RESULT, each <=1MiB. Precharge that
      // entire control channel before its constructor, never invent a new pool.
      preflightOwnerControl(m);
      m.beforeOpen(); m.use(0, 1);
      const inherited = fs.openSync(scope.lock.file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
      const row = m.retainFd(inherited, scope.lock.file, 'handoff');
      m.use(0, 1); row.frame = fs.fstatSync(inherited, { bigint: true });
      assert.ok(same(row.frame, scope.lock.frame) && same(row.frame, state(row.file, m)), 'ANDROID_SDK_READONLY_HANDOFF_IDENTITY');
      assert.deepEqual(supervisor.flags.slice(0, 3), ['-I', '-B', '-S'], 'ANDROID_SDK_SUPERVISOR_ISOLATION');
      const env = host.neutralAndroidGradleEnvironment(process.env, policy.nodeEnvironment);
      env.CASEOPS_ANDROID_MAINTAINED_SDK_GENERATION = generationId;
      if (observer) { env.CASEOPS_ANDROID_OBSERVER_PYTHON = parentPython.python.path; env.CASEOPS_ANDROID_OBSERVER_PYTHON_SHA256 = parentPython.python.sha256; }
      env.CASEOPS_ANDROID_MAINTAINED_SDK_LEASE_REF = JSON.stringify(scope.lock.reference);
      const pythonEnv = { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: policy.privateJavaHome, LANG: 'C', LC_ALL: 'C', TZ: 'UTC' };
      m.use();
      child = spawn(supervisor.pythonPath, [...supervisor.flags, '-c', source.toString('utf8')],
        { cwd: SOURCE_ROOT, env: pythonEnv, stdio: ['pipe', 'pipe', 'inherit', inherited] }); source.fill(0);
      const exit = new Promise((resolve, reject) => { child.once('error', reject); child.once('close', (code, signal) => resolve({ code, signal })); });
      const channel = fixedChannel(child, hardEndNs);
      context.finalize = async passed => {
        if (supervisorExitObserved) return;
        try { channel.send({ kind: 'release', passed }); child.stdin.end(); } catch (error) { if (passed) throw error; }
        const left = Number((context.finishEndNs ?? hardEndNs) - process.hrtime.bigint()) / 1e6;
        assert.ok(left > 0, 'ANDROID_SDK_ORIGINAL_SUPERVISOR_FINISH_DEADLINE');
        let timer; let outcome;
        try { outcome = await Promise.race([exit, new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error('ANDROID_SDK_SUPERVISOR_EXIT_UNVERIFIED')), left); })]); }
        finally { clearTimeout(timer); }
        context.supervisorTerminal = outcome; supervisorExitObserved = true;
        assert.ok(outcome.code === (passed ? 0 : 1) && outcome.signal === null, 'ANDROID_SDK_SUPERVISOR_TERMINAL_REQUIRED');
        if (passed) channel.assertFinal();
      };
      const before = process.hrtime.bigint();
      channel.send({ kind: 'caseops-maintained-owner-config-v1', clockDomain: 'NODE_HRTIME_NS', workEndNs: String(workEndNs), hardEndNs: String(hardEndNs),
        generationId, processOwner: { ref: plan.sourceFiles.processOwner, base64: processCode.bytes.toString('base64') },
        wrapper: { ref: plan.sourceFiles.wrapper, base64: wrapperCode.bytes.toString('base64') }, env, observer });
      processCode.bytes.fill(0); wrapperCode.bytes.fill(0);
      const ready = await channel.next('caseops-maintained-owner-ready-v1', startNs + 20n * 1000000000n);
      assert.equal(ready.pid, child.pid, 'ANDROID_SDK_SUPERVISOR_ACK_IDENTITY');
      channel.send({ kind: 'clock', domain: 'NODE_HRTIME_NS', nodeBeforeNs: String(before) });
      const clock = await channel.next('caseops-maintained-owner-clock-v1', startNs + 20n * 1000000000n), after = process.hrtime.bigint();
      const bridge = ownerClockBridge(clock, before, after, workEndNs, hardEndNs);
      context.clockBridge = bridge;
      scope.beforeDispatch(); m.finalPhase();
      channel.send({ kind: 'go', generationId, domain: 'PYTHON_MONOTONIC_NS', nodeBeforeNs: String(before), pythonAnchorNs: String(bridge.pythonAnchorNs),
        workEndNs: String(bridge.pythonWorkEndNs), hardEndNs: String(bridge.pythonHardEndNs) }); activeLeases.get(scope.token).targetCreated = true;
      supervisorReceipt = await channel.next('caseops-maintained-owner-result-v1'); context.processReceipt = supervisorReceipt;
      assert.ok(supervisorReceipt.clockDomain === 'PYTHON_MONOTONIC_NS' && supervisorReceipt.pythonAnchorNs === String(bridge.pythonAnchorNs)
        && supervisorReceipt.nodeBeforeNs === String(before), 'ANDROID_SDK_RESULT_CLOCK_ANCHOR');
      const pythonCleanupEndNs = BigInt(supervisorReceipt.cleanupEndNs), pythonCleanupStartedNs = BigInt(supervisorReceipt.cleanupStartedNs);
      assert.ok(pythonCleanupStartedNs < pythonCleanupEndNs && pythonCleanupEndNs <= bridge.pythonHardEndNs
        && pythonCleanupEndNs - pythonCleanupStartedNs <= 30n * 1000000000n, 'ANDROID_SDK_ORIGINAL_SINGLE_CLEANUP_DEADLINE');
      const cleanupEndNs = ownerCleanupClock(bridge, supervisorReceipt.cleanupEndNs), cleanupStartedNs = ownerCleanupClock(bridge, supervisorReceipt.cleanupStartedNs);
      assert.ok(cleanupStartedNs < cleanupEndNs && cleanupEndNs <= hardEndNs, 'ANDROID_SDK_CONSERVATIVE_CLEANUP_CLOCK');
      context.finishEndNs = cleanupEndNs; m.shortenFinal(start + Number(cleanupEndNs - startNs) / 1e6);
      assert.ok(supervisorReceipt.targetPid !== child.pid && supervisorReceipt.targetPid !== process.pid
        && supervisorReceipt.targetPgid === supervisorReceipt.targetPid && supervisorReceipt.cleanup?.rootPid === supervisorReceipt.targetPid,
      'ANDROID_SDK_EXACT_TARGET_NOT_SUPERVISOR');
      if (observer) assert.ok(supervisorReceipt.manifestAdmission?.complete === true && supervisorReceipt.manifestAdmission?.acknowledged === true
        && supervisorReceipt.manifestAdmission?.parentRuntimeFinalRequired === true, 'ANDROID_SDK_MANIFEST_PURPOSE_FINAL');
      const clean = supervisorReceipt.cleanup?.complete === true && supervisorReceipt.cleanup?.rootReaped === true
        && supervisorReceipt.cleanup?.cleanupError === null;
      scope.acknowledgeCleanup(clean);
      assert.ok(clean, 'ANDROID_SDK_STRICT_TARGET_CLEANUP_REQUIRED');
      if (supervisorReceipt.primary || supervisorReceipt.body?.exitCode !== 0 || supervisorReceipt.body?.timedOut !== false)
        throw compileBodyError('ANDROID_SDK_CANONICAL_COMPILE_FAILED', supervisorReceipt);
      // withLease reconciles before its return; S stays alive outside B group.
      return { supervisor: supervisorReceipt, channel: channel.facts() };
    }, 'execution');
  } catch (error) { hasOriginal = true; throw error; }
  finally {
    if (!leaseEntered) {
      m.finalPhase(); const closeErrors = []; const closed = closeLease(m, null, false, closeErrors);
      if (options.receiptLedger) options.receiptLedger.push(Object.freeze({ kind: 'caseops-maintained-sdk-predispatch-failure-v1', completed: false, executionAuthority: false, ...m.counts, errors: closeErrors }));
      if (closed.failed && !hasOriginal) throw closed.error;
    }
    const receipt = options.receiptLedger?.[0];
    // Do not start another cleanup window. The canonical S owns its original
    // absolute deadline and reports B cleanup; missing proof stays unknown.
    if (child && !supervisorExitObserved && !context.finalize) {
      try { child.stdin.end(JSON.stringify({ kind: 'release', passed: false }) + '\n'); }
      catch (error) { if (!hasOriginal) throw error; }
    }
    if (startup) {
      let separate, hasSeparate = false;
      try { await startup.reconcile(); } catch (error) { separate = error; hasSeparate = true; }
      try { await startup.close(); } catch (error) { if (!hasSeparate) { separate = error; hasSeparate = true; } }
      if (hasSeparate && !hasOriginal) throw separate;
      if (hasSeparate && receipt) options.startupErrors?.push({ type: errorKind(separate) });
    }
  }
}
/** Fixed finite public-API init; runtime versions/markers are never rewritten. */
function maintainedInit(repository) {
  const quoted = "'" + repository.replaceAll('\\', '\\\\').replaceAll("'", "\\'") + "'";
  const own = ANDROID_MAINTAINED_SDK;
  return Buffer.from(String.raw`
import org.gradle.api.artifacts.repositories.MavenArtifactRepository
String ownRepository = ${quoted}
def addOwn = { repositories -> repositories.maven { name = 'caseopsMaintainedSdk'; url = new File(ownRepository).toURI(); content { includeGroup '${own.group}' } } }
// AGP 9.2.1 publishes this exact runtime edge in both its POM and Gradle metadata.
// Normalize only that parent's reviewed edge before the strict selector guard below.
def normalizeAgp = { dependencies -> dependencies.components.withModule('com.android.tools.build:gradle') { details ->
  if (details.id.version == '9.2.1') details.allVariants { variant -> variant.withDependencies { rows -> rows.each { dependency ->
    if (dependency.group == 'org.jetbrains.kotlin' && dependency.name == 'kotlin-gradle-plugin') {
      def version = dependency.versionConstraint
      if (version.requiredVersion != '2.2.10' || version.strictVersion || version.preferredVersion || !version.rejectedVersions.empty || version.branch) throw new GradleException('CASEOPS_EXACT_AGP_KOTLIN_EDGE')
      dependency.version { constraint -> constraint.require '${own.kotlinVersion}' }
    }
  } } }
} }
def substituteOwn = { configurations -> configurations.configureEach { configuration -> configuration.resolutionStrategy.eachDependency { dependency ->
  if (dependency.requested.group == 'org.jetbrains.kotlin' && dependency.requested.name in ['kotlin-gradle-plugin', 'kotlin-compiler-embeddable']) {
    if (dependency.requested.version != '${own.kotlinVersion}') throw new GradleException('CASEOPS_EXACT_MAINTAINED_KOTLIN_VERSION')
    String artifact = dependency.requested.name == 'kotlin-gradle-plugin' ? '${own.plugin}' : '${own.compiler}'
    dependency.useTarget('${own.group}:' + artifact + ':${own.kotlinVersion}')
  }
} } }
gradle.beforeSettings { settings ->
  // Closed native commands admit only the stock settings names; implicit builds retain Gradle's default portal.
  if (!new File(settings.settingsDir, 'settings.gradle').exists() && !new File(settings.settingsDir, 'settings.gradle.kts').exists() && settings.pluginManagement.repositories.empty) settings.pluginManagement.repositories.gradlePluginPortal()
  addOwn(settings.pluginManagement.repositories); addOwn(settings.buildscript.repositories); normalizeAgp(settings.buildscript.dependencies); substituteOwn(settings.buildscript.configurations)
  settings.pluginManagement.resolutionStrategy.eachPlugin { plugin ->
    if (plugin.requested.id.id in ['org.jetbrains.kotlin.jvm', 'org.jetbrains.kotlin.android', 'org.jetbrains.kotlin.multiplatform', 'org.jetbrains.kotlin.kapt']) {
      if (plugin.requested.version != null && plugin.requested.version != '${own.kotlinVersion}') throw new GradleException('CASEOPS_EXACT_MAINTAINED_KOTLIN_PLUGIN')
      plugin.useModule('${own.group}:${own.plugin}:${own.kotlinVersion}')
    }
  }
}
gradle.settingsEvaluated { settings -> addOwn(settings.dependencyResolutionManagement.repositories) }
gradle.beforeProject { project -> addOwn(project.buildscript.repositories); addOwn(project.repositories); normalizeAgp(project.buildscript.dependencies); normalizeAgp(project.dependencies); substituteOwn(project.buildscript.configurations); substituteOwn(project.configurations) }
`);
}
/** Fixed read-only APK-purpose metadata; it does not execute a caller-supplied context. */
export function readAndroidApkInspectionHandoff(policyReference) {
  exact(policyReference, ['path', 'sha256', 'sizeBytes']);
  assert.ok(canonical(policyReference.path) && HASH.test(policyReference.sha256)
    && Number.isSafeInteger(policyReference.sizeBytes) && policyReference.sizeBytes > 0 && policyReference.sizeBytes <= 131072, 'ANDROID_APK_POLICY_REFERENCE');
  assert.equal(process.env.CASEOPS_ANDROID_HOST_POLICY_FILE, policyReference.path, 'ANDROID_APK_FIXED_POLICY');
  assert.equal(process.env.CASEOPS_ANDROID_HOST_POLICY_SHA256, policyReference.sha256, 'ANDROID_APK_FIXED_POLICY');
  const generationId = process.env.CASEOPS_ANDROID_MAINTAINED_SDK_GENERATION, definition = generation(generationId);
  const reference = JSON.parse(process.env.CASEOPS_ANDROID_MAINTAINED_SDK_LEASE_REF ?? 'null');
  exact(reference, ['path', 'sha256', 'sizeBytes']);
  assert.equal(reference.path, definition.installationRoot + '.use', 'ANDROID_APK_FIXED_LEASE_PATH');
  assert.ok(HASH.test(reference.sha256) && Number.isSafeInteger(reference.sizeBytes)
    && reference.sizeBytes > 0 && reference.sizeBytes <= ANDROID_SDK_LEASE_SCOPE.lockBytes, 'ANDROID_APK_HANDOFF_BOUND');
  const opened = fs.fstatSync(3, { bigint: true }); owned(opened, 'regular');
  assert.ok(opened.size === BigInt(reference.sizeBytes) && (opened.mode & 0o777n) === 0o400n
    && same(opened, fs.lstatSync(reference.path, { bigint: true })), 'ANDROID_APK_INHERITED_HANDOFF_FD');
  const bytes = Buffer.alloc(reference.sizeBytes); let offset = 0;
  while (offset < bytes.length) { const width = fs.readSync(3, bytes, offset, bytes.length - offset, offset); assert.ok(width > 0, 'ANDROID_APK_HANDOFF_EOF'); offset += width; }
  assert.equal(fs.readSync(3, Buffer.alloc(1), 0, 1, bytes.length), 0, 'ANDROID_APK_HANDOFF_GROWTH');
  assert.equal(createHash('sha256').update(bytes).digest('hex'), reference.sha256, 'ANDROID_APK_HANDOFF_HASH');
  let value; try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } finally { bytes.fill(0); }
  exact(value, ['kind', 'generationId', 'ownerPid', 'handoff']);
  assert.ok(value.kind === 'caseops-sdk-exclusive-use-v1' && value.generationId === generationId
    && Number.isSafeInteger(value.ownerPid) && value.ownerPid > 0, 'ANDROID_APK_EXACT_LEASE_OWNER');
  const handoff = value.handoff;
  exact(handoff, ['sourceRoot', 'hostPolicySha256', 'manifestSha256', 'qualifiedParentPython', 'apkInspection', 'workEndNs', 'hardEndNs']);
  assert.ok(handoff.sourceRoot === SOURCE_ROOT && handoff.hostPolicySha256 === policyReference.sha256
    && handoff.manifestSha256 === definition.installationManifest.sha256, 'ANDROID_APK_SOURCE_BOUND_HANDOFF');
  assert.ok(typeof handoff.workEndNs === 'string' && /^[1-9][0-9]{0,29}$/.test(handoff.workEndNs)
    && typeof handoff.hardEndNs === 'string' && /^[1-9][0-9]{0,29}$/.test(handoff.hardEndNs), 'ANDROID_APK_ORIGINAL_OWNER_ENDS');
  const work = BigInt(handoff.workEndNs), hard = BigInt(handoff.hardEndNs), now = process.hrtime.bigint();
  assert.ok(now < work && work - now <= 1800n * 1000000000n && hard - work === 30n * 1000000000n, 'ANDROID_APK_ORIGINAL_OWNER_WINDOW');
  const descriptor = handoff.apkInspection;
  exact(descriptor, ['kind', 'purpose', 'source', 'entry', 'wrapper', 'buildRoot']);
  assert.ok(descriptor.kind === 'caseops-apk-contents-inspection-v1' && descriptor.purpose === 'APK_CONTENTS_INSPECTION'
    && canonical(descriptor.buildRoot) && descriptor.buildRoot !== SOURCE_ROOT && !descriptor.buildRoot.startsWith(SOURCE_ROOT + path.sep), 'ANDROID_APK_EXACT_PURPOSE');
  for (const [role, name] of [['source', 'inspect-android-local-apk.py'], ['entry', 'android-apk-inspection.mjs'], ['wrapper', 'build-android-local-acceptance.sh']]) {
    const ref = descriptor[role]; exact(ref, ['path', 'sha256', 'sizeBytes']);
    assert.ok(ref.path === path.join(SOURCE_ROOT, 'scripts/mobile', name) && HASH.test(ref.sha256)
      && Number.isSafeInteger(ref.sizeBytes) && ref.sizeBytes > 0 && ref.sizeBytes <= 32768, 'ANDROID_APK_FIXED_PURPOSE_SOURCE');
  }
  assert.ok(handoff.qualifiedParentPython?.kind === 'caseops-maintained-parent-python31318-v1'
    && handoff.qualifiedParentPython.leaseOwnerPid === value.ownerPid
    && handoff.qualifiedParentPython.parentRuntimeFinalRequired === true, 'ANDROID_APK_PARENT_LEASE_REQUIRED');
  assert.ok(same(opened, fs.fstatSync(3, { bigint: true })) && same(opened, fs.lstatSync(reference.path, { bigint: true })), 'ANDROID_APK_HANDOFF_CHANGED');
  return Object.freeze({ generationId, sourceRoot: SOURCE_ROOT,
    definition: Object.freeze({ installationRoot: definition.installationRoot, installationManifest: definition.installationManifest }),
    handoff, leaseReference: Object.freeze({ ...reference }), leaseFrame9: Object.freeze(FRAME.map(key => String(opened[key]))) });
}

async function dispatchMaintainedGradleChild(generationId, definition, policyReference, args) {
  const reference = JSON.parse(process.env.CASEOPS_ANDROID_MAINTAINED_SDK_LEASE_REF ?? 'null');
  exact(reference, ['path', 'sha256', 'sizeBytes']);
  assert.equal(reference.path, definition.installationRoot + '.use', 'ANDROID_SDK_FIXED_LEASE_PATH');
  assert.ok(HASH.test(reference.sha256) && Number.isSafeInteger(reference.sizeBytes) && reference.sizeBytes > 0 && reference.sizeBytes <= 16384, 'ANDROID_SDK_HANDOFF_BOUND');
  // This <=16KiB/16-observation channel was prepaid by N before S was started.
  const opened = fs.fstatSync(3, { bigint: true }); owned(opened, 'regular');
  assert.ok(opened.size === BigInt(reference.sizeBytes) && same(opened, fs.lstatSync(reference.path, { bigint: true })), 'ANDROID_SDK_INHERITED_HANDOFF_FD');
  const bytes = Buffer.alloc(reference.sizeBytes); assert.equal(fs.readSync(3, bytes, 0, bytes.length, 0), bytes.length);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), reference.sha256, 'ANDROID_SDK_HANDOFF_HASH');
  const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); bytes.fill(0);
  assert.ok(value.kind === 'caseops-sdk-exclusive-use-v1' && value.generationId === generationId
    && value.handoff?.sourceRoot === SOURCE_ROOT && value.handoff.hostPolicySha256 === policyReference.sha256
    && value.handoff.manifestSha256 === definition.installationManifest.sha256
    && process.hrtime.bigint() < BigInt(value.handoff.workEndNs), 'ANDROID_SDK_SOURCE_BOUND_HANDOFF');
  assert.ok(same(opened, fs.fstatSync(3, { bigint: true })) && same(opened, fs.lstatSync(reference.path, { bigint: true })), 'ANDROID_SDK_HANDOFF_CHANGED');
  const host = await import('./android-host-launch.mjs?caseops-library');
  assert.ok(typeof value.handoff.workEndNs === 'string' && /^[0-9]+$/.test(value.handoff.workEndNs)
    && typeof value.handoff.hardEndNs === 'string' && /^[0-9]+$/.test(value.handoff.hardEndNs), 'ANDROID_SDK_ORIGINAL_OWNER_CLOCK_FIELDS');
  const ownerEnds = Object.freeze({ workEndNs: BigInt(value.handoff.workEndNs), hardEndNs: BigInt(value.handoff.hardEndNs) });
  const dispatch = await host.prepareAndroidGradleDispatch(policyReference, args, ownerEnds);
  const repository = path.join(definition.installationRoot, 'maven');
  if (Object.hasOwn(dispatch.env, 'CASEOPS_ANDROID_MAINTAINED_SDK_MAVEN')) assert.equal(dispatch.env.CASEOPS_ANDROID_MAINTAINED_SDK_MAVEN, repository, 'ANDROID_SDK_REPOSITORY_OVERRIDE');
  dispatch.env.CASEOPS_ANDROID_MAINTAINED_SDK_MAVEN = repository;
  const init = maintainedInit(repository), initFile = path.join(dispatch.env.GRADLE_USER_HOME, 'init.d', 'caseops-maintained-sdk.gradle');
  host.writeAndroidHostOutput(initFile, init, dispatch.end); init.fill(0);
  const executable = path.join(definition.installationRoot, ANDROID_MAINTAINED_SDK.distribution, 'bin', 'gradle');
  return await new Promise((resolve, reject) => {
    const child = spawn(executable, dispatch.executionArgs.slice(1), { cwd: dispatch.cwd, env: dispatch.env, stdio: 'inherit' });
    child.once('error', reject); child.once('close', (code, signal) => signal === null && Number.isInteger(code)
      ? resolve(code) : reject(new Error('ANDROID_GRADLE_OUTCOME_UNKNOWN')));
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const receipts = [], startupErrors = []; let failure = null;
  try {
    const [command, generationId, planPath, planSha, size] = process.argv.slice(2);
    assert.ok(command === 'compile' && process.argv.length === 7, 'ANDROID_SDK_CANONICAL_CLI');
    await runAndroidMaintainedSdkCompile(generationId,
      { path: planPath, sha256: planSha, sizeBytes: Number(size) }, { receiptLedger: receipts, startupErrors });
  } catch (error) { failure = { type: errorKind(error) }; process.exitCode = 1; }
  process.stdout.write(JSON.stringify({ kind: 'caseops-maintained-sdk-compile-complete-v1',
    passed: failure === null && startupErrors.length === 0, failure, receipts, startupErrors }) + '\n');
}
