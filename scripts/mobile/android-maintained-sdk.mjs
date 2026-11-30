// Maintained SDK admission is source owned. Filesystem verification alone does
// not confer permission to execute a caller-supplied SDK or load its repository.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';

export const ANDROID_MAINTAINED_SDK = Object.freeze({
  distribution: 'caseops-gradle-9.9.2-guava33.8.0-r1',
  upstreamGradle: '9.9.2', group: 'com.caseops.compat.kotlin',
  plugin: 'kotlin-gradle-plugin-caseops-guava33_8-r1',
  compiler: 'kotlin-compiler-embeddable-caseops-guava33_8-r1',
  kotlinVersion: '2.4.20',
});
const FRAME = ['dev', 'ino', 'mode', 'uid', 'gid', 'nlink', 'size', 'mtimeNs', 'ctimeNs'];
const REQUIRED_EVIDENCE = ['request', 'terminal', 'result', 'producerManifest', 'review'];
const HASH = /^[a-f0-9]{64}$/;
const ID = /^[a-z0-9][a-z0-9-]{0,127}$/;
const admitted = new WeakMap();
const SOURCE_ROOT = path.resolve(fileURLToPath(new URL('../../', import.meta.url)));

// Intentionally empty until the complete producer succeeds and its exact
// immutable evidence and installed manifest are reviewed and committed here.
// Failed/partial SDK output, test fixtures and runtime JSON cannot add entries.
const GENERATION_REGISTRY = Object.freeze({
  path: fileURLToPath(new URL('./android-maintained-sdk-generations.json', import.meta.url)),
  sha256: '598f50773883dbfe7140d16c5bfec620c4a49990f6aa6756007718731d6294e7', sizeBytes: 84,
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
function heldFrames(m) {
  for (const row of m.held) {
    m.use(0, 1); const opened = fs.fstatSync(row.fd, { bigint: true }), named = state(row.file, m);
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
      tree.census(false); heldFrames(m); globalTreeFrames(tree, m); m.reserveFinal(finalBound()); record.state = 'RUNNING';
    };
    value = await action({ token, view, beforeDispatch, m, tree, lock,
      acknowledgeCleanup(complete) { assert.equal(record.state, 'RUNNING', 'ANDROID_SDK_LEASE_CLEANUP_STATE'); cleanupComplete = complete === true; } });
    assert.ok(purpose === 'observation' || cleanupComplete, 'ANDROID_SDK_LEASE_TARGET_CLEANUP_UNVERIFIED');
    completed = true;
  } catch (error) { retainPrimary(error); }
  finally {
    m.finalPhase(); record.state = 'RECONCILING';
    if (tree) try { tree.census(false); tree.census(false); heldFrames(m); globalTreeFrames(tree, m); }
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
const SUPERVISOR_ROLE = null;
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
  const queue = [], waits = []; let buffer = Buffer.alloc(0), received = 0, failure = null;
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
        if (waits.length) waits.shift().resolve(value); else queue.push(value);
      }
      assert.ok(queue.length <= 3, 'ANDROID_SDK_OWNER_MESSAGE_COUNT');
    } catch (error) { rejectAll(error); }
  });
  child.once('error', rejectAll);
  child.once('close', () => { if (buffer.length || waits.length) rejectAll(new Error('ANDROID_SDK_OWNER_OUTCOME_INCOMPLETE')); });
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
  return { next, send, facts: () => ({ receivedBytes: received, failureClass: failure === null ? null : errorKind(failure) }) };
}
function supervisorStartupRole(role) {
  const code = 'ANDROID_SDK_EXACT_SUPERVISOR_STARTUP_ROLE';
  if (role === null || role === undefined)
    throw new assert.AssertionError({ message: code, actual: role, expected: true, operator: '==' });
  assert.ok(role && typeof role === 'object' && !Array.isArray(role), code);
  const verifyStartup = role.verifyStartup, python = role.python, flags = role.flags;
  assert.ok(typeof verifyStartup === 'function' && python && typeof python === 'object' && !Array.isArray(python)
    && JSON.stringify(Object.keys(python).sort()) === JSON.stringify(['path', 'sha256', 'sizeBytes'])
    && canonical(python.path) && typeof python.sha256 === 'string' && HASH.test(python.sha256)
    && Number.isSafeInteger(python.sizeBytes) && python.sizeBytes > 0
    && Array.isArray(flags) && flags.length >= 3 && flags[0] === '-I' && flags[1] === '-B' && flags[2] === '-S'
    && flags.every(flag => typeof flag === 'string' && flag.length > 0 && !/[\0\r\n]/.test(flag)), code);
  return Object.freeze({ role, verifyStartup, pythonPath: python.path, flags: Object.freeze([...flags]) });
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
    exact(plan.sourceFiles, ['helper', 'owner', 'processOwner', 'wrapper']);
    for (const [role, name] of [['helper', 'android-maintained-sdk.mjs'], ['owner', 'android-maintained-sdk-owner.py'], ['processOwner', 'store_process_owner.py'], ['wrapper', 'build-android-local-acceptance.sh']]) {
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
    context.handoff = Object.freeze({ sourceRoot: SOURCE_ROOT, hostPolicySha256: plan.hostPolicyReference.sha256,
      manifestSha256: definition.installationManifest.sha256, workEndNs: String(workEndNs), hardEndNs: String(hardEndNs) });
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
      };
      channel.send({ kind: 'caseops-maintained-owner-config-v1', workEndNs: String(workEndNs), hardEndNs: String(hardEndNs),
        generationId, processOwner: { ref: plan.sourceFiles.processOwner, base64: processCode.bytes.toString('base64') },
        wrapper: { ref: plan.sourceFiles.wrapper, base64: wrapperCode.bytes.toString('base64') }, env });
      processCode.bytes.fill(0); wrapperCode.bytes.fill(0);
      const ready = await channel.next('caseops-maintained-owner-ready-v1', startNs + 20n * 1000000000n);
      assert.equal(ready.pid, child.pid, 'ANDROID_SDK_SUPERVISOR_ACK_IDENTITY');
      const before = process.hrtime.bigint(); channel.send({ kind: 'clock' });
      const clock = await channel.next('caseops-maintained-owner-clock-v1', startNs + 20n * 1000000000n), after = process.hrtime.bigint();
      assert.ok(before <= BigInt(clock.monotonicNs) && BigInt(clock.monotonicNs) <= after, 'ANDROID_SDK_SHARED_KERNEL_CLOCK_BRACKET');
      scope.beforeDispatch(); m.finalPhase();
      channel.send({ kind: 'go', generationId }); activeLeases.get(scope.token).targetCreated = true;
      supervisorReceipt = await channel.next('caseops-maintained-owner-result-v1'); context.processReceipt = supervisorReceipt;
      const cleanupEndNs = BigInt(supervisorReceipt.cleanupEndNs), cleanupStartedNs = BigInt(supervisorReceipt.cleanupStartedNs);
      assert.ok(cleanupStartedNs < cleanupEndNs && cleanupEndNs <= hardEndNs && cleanupEndNs - cleanupStartedNs <= 30n * 1000000000n, 'ANDROID_SDK_ORIGINAL_SINGLE_CLEANUP_DEADLINE');
      context.finishEndNs = cleanupEndNs; m.shortenFinal(start + Number(cleanupEndNs - startNs) / 1e6);
      assert.ok(supervisorReceipt.targetPid !== child.pid && supervisorReceipt.targetPid !== process.pid
        && supervisorReceipt.targetPgid === supervisorReceipt.targetPid && supervisorReceipt.cleanup?.rootPid === supervisorReceipt.targetPid,
      'ANDROID_SDK_EXACT_TARGET_NOT_SUPERVISOR');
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
def substituteOwn = { configurations -> configurations.configureEach { configuration -> configuration.resolutionStrategy.eachDependency { dependency ->
  if (dependency.requested.group == 'org.jetbrains.kotlin' && dependency.requested.name in ['kotlin-gradle-plugin', 'kotlin-compiler-embeddable']) {
    if (dependency.requested.version != '${own.kotlinVersion}') throw new GradleException('CASEOPS_EXACT_MAINTAINED_KOTLIN_VERSION')
    String artifact = dependency.requested.name == 'kotlin-gradle-plugin' ? '${own.plugin}' : '${own.compiler}'
    dependency.useTarget('${own.group}:' + artifact + ':${own.kotlinVersion}')
  }
} } }
gradle.beforeSettings { settings ->
  addOwn(settings.pluginManagement.repositories); addOwn(settings.buildscript.repositories); substituteOwn(settings.buildscript.configurations)
  settings.pluginManagement.resolutionStrategy.eachPlugin { plugin ->
    if (plugin.requested.id.id in ['org.jetbrains.kotlin.jvm', 'org.jetbrains.kotlin.android', 'org.jetbrains.kotlin.multiplatform', 'org.jetbrains.kotlin.kapt']) {
      if (plugin.requested.version != '${own.kotlinVersion}') throw new GradleException('CASEOPS_EXACT_MAINTAINED_KOTLIN_PLUGIN')
      plugin.useModule('${own.group}:${own.plugin}:${own.kotlinVersion}')
    }
  }
}
gradle.settingsEvaluated { settings -> addOwn(settings.dependencyResolutionManagement.repositories) }
gradle.beforeProject { project -> addOwn(project.buildscript.repositories); addOwn(project.repositories); substituteOwn(project.buildscript.configurations); substituteOwn(project.configurations) }
`);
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
  const host = await import('./android-host-launch.mjs');
  const dispatch = await host.prepareAndroidGradleDispatch(policyReference, args);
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
