import { compileFunction } from 'node:vm';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { admitAndroidMaintainedSdk, androidMaintainedSdkExecution,
  inspectAndroidMaintainedSdkTree } from './android-maintained-sdk.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
function fixture(body) {
  const base = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'caseops-sdk-consumer-'));
  fs.chmodSync(base, 0o700); const root = path.join(base, 'sdk');
  fs.mkdirSync(root, { mode: 0o700 }); fs.mkdirSync(path.join(root, 'maven'), { mode: 0o700 });
  const bytes = Buffer.from('public synthetic SDK fixture\n'), file = path.join(root, 'maven', 'owned.jar');
  fs.writeFileSync(file, bytes, { mode: 0o400 });
  fs.writeFileSync(path.join(root, 'empty'), Buffer.alloc(0), { mode: 0o400 });
  const manifest = { schemaVersion: 1, kind: 'caseops-maintained-android-sdk-installed-v1', generationId: 'public-test-generation', entries: [
    { name: '', kind: 'directory', mode: 0o700 },
    { name: 'empty', kind: 'regular', mode: 0o400, sizeBytes: 0, sha256: sha(Buffer.alloc(0)) },
    { name: 'maven', kind: 'directory', mode: 0o700 },
    { name: 'maven/owned.jar', kind: 'regular', mode: 0o400, sizeBytes: bytes.length, sha256: sha(bytes) },
  ] };
  try { return body({ base, root, file, bytes, manifest }); }
  finally { fs.rmSync(base, { recursive: true, force: true }); }
}

test('maintained SDK complete tree observation has no executable authority', () => fixture(({ root, manifest, bytes }) => {
  const observed = inspectAndroidMaintainedSdkTree(root, manifest);
  assert.equal(observed.entries, 4); assert.equal(observed.readBytes, bytes.length);
  assert.equal(observed.completeUniqueRootPresentTwoPasses, true);
  assert.equal(observed.executionAuthority, false);
  assert.throws(() => androidMaintainedSdkExecution(observed), /ANDROID_SDK_EXECUTION_AUTHORITY_REQUIRED/);
  assert.throws(() => androidMaintainedSdkExecution({ entrypoint: '/tmp/arbitrary/gradle' }), /ANDROID_SDK_EXECUTION_AUTHORITY_REQUIRED/);
}));
test('maintained SDK runtime rejects an unreviewed generation even after a valid tree observation', () => fixture(({ root, manifest }) => {
  inspectAndroidMaintainedSdkTree(root, manifest);
  assert.throws(() => admitAndroidMaintainedSdk(manifest.generationId), /ANDROID_SDK_GENERATION_NOT_ADMITTED/);
  assert.throws(() => admitAndroidMaintainedSdk('../generation'), /ANDROID_SDK_GENERATION_ID/);
}));
test('maintained SDK refuses inserted and missing members', () => {
  fixture(({ root, manifest }) => {
    fs.writeFileSync(path.join(root, 'unexpected'), 'public', { mode: 0o400 });
    assert.throws(() => inspectAndroidMaintainedSdkTree(root, manifest), /ANDROID_SDK_UNEXPLAINED_MEMBER/);
  });
  fixture(({ root, manifest }) => {
    fs.unlinkSync(path.join(root, 'empty'));
    assert.throws(() => inspectAndroidMaintainedSdkTree(root, manifest), /ANDROID_SDK_COMPLETE_MEMBER_SET/);
  });
});
test('maintained SDK refuses substituted payload bytes and zero-length hash lies', () => {
  fixture(({ root, file, manifest, bytes }) => {
    fs.chmodSync(file, 0o600); fs.writeFileSync(file, Buffer.alloc(bytes.length, 0x41)); fs.chmodSync(file, 0o400);
    assert.throws(() => inspectAndroidMaintainedSdkTree(root, manifest), /ANDROID_SDK_INPUT_HASH/);
  });
  fixture(({ root, manifest }) => {
    manifest.entries.find(row => row.name === 'empty').sha256 = '0'.repeat(64);
    assert.throws(() => inspectAndroidMaintainedSdkTree(root, manifest), /ANDROID_SDK_INPUT_HASH/);
  });
});
test('maintained SDK rejects symlink and hard-link members', () => {
  fixture(({ root, file, manifest }) => {
    fs.unlinkSync(file); fs.symlinkSync('/dev/null', file);
    assert.throws(() => inspectAndroidMaintainedSdkTree(root, manifest), /ANDROID_SDK_MEMBER_OWNERSHIP/);
  });
  fixture(({ base, root, file, manifest }) => {
    fs.linkSync(file, path.join(base, 'second-link'));
    assert.throws(() => inspectAndroidMaintainedSdkTree(root, manifest), /ANDROID_SDK_MEMBER_OWNERSHIP/);
  });
});
test('maintained SDK rejects case collisions, missing root and absent parent declarations', () => {
  fixture(({ root, manifest }) => {
    manifest.entries.push({ ...manifest.entries[2], name: 'MAVEN' });
    assert.throws(() => inspectAndroidMaintainedSdkTree(root, manifest), /ANDROID_SDK_MEMBER_SCHEMA/);
  });
  fixture(({ root, manifest }) => {
    manifest.entries.shift();
    assert.throws(() => inspectAndroidMaintainedSdkTree(root, manifest), /ANDROID_SDK_ROOT_PRESENT/);
  });
  fixture(({ root, manifest }) => {
    manifest.entries = manifest.entries.filter(row => row.name !== 'maven');
    assert.throws(() => inspectAndroidMaintainedSdkTree(root, manifest), /ANDROID_SDK_COMPLETE_PARENT_SET/);
  });
});
test('maintained SDK preserves caller failure and charges the shared ledger before reading bytes', () => fixture(({ root, manifest }) => {
  const original = new Error('public test original byte admission refusal'); let observedBytes = 0;
  assert.throws(() => inspectAndroidMaintainedSdkTree(root, manifest, { charge(bytes) {
    if (bytes) { observedBytes += bytes; throw original; }
  } }), error => error === original);
  assert.ok(observedBytes > 0);
}));
test('maintained SDK rejects a pathname replaced after opening the verified descriptor', () => fixture(({ root, file, bytes, manifest }) => {
  let replaced = false;
  assert.throws(() => inspectAndroidMaintainedSdkTree(root, manifest, { charge(width) {
    if (width && !replaced) {
      replaced = true; fs.renameSync(file, path.join(root, 'maven', 'retained-original'));
      fs.writeFileSync(file, Buffer.alloc(bytes.length, 0x5a), { mode: 0o400 });
    }
  } }), /ANDROID_SDK_INPUT_CHANGED/);
  assert.equal(replaced, true); assert.ok(fs.readFileSync(file).equals(Buffer.alloc(bytes.length, 0x5a)));
}));
test('maintained SDK final census rejects an entry inserted after discovery', () => fixture(({ root, manifest }) => {
  let inserted = false;
  assert.throws(() => inspectAndroidMaintainedSdkTree(root, manifest, { charge(width) {
    if (width && !inserted) {
      inserted = true; fs.writeFileSync(path.join(root, 'inserted-after-discovery'), 'public', { mode: 0o400 });
    }
  } }), /ANDROID_SDK_UNEXPLAINED_MEMBER/);
  assert.equal(inserted, true);
}));
test('maintained SDK reconciles nested directories after their second census', () => fixture(({ root, manifest }) => {
  const directory = path.join(root, 'maven'), original = fs.lstatSync; let observations = 0, inserted = false;
  fs.lstatSync = function (file, ...args) {
    const observed = original.call(this, file, ...args);
    if (String(file) === directory && ++observations === 4) {
      // The actual second-pass metadata has been observed; a later write must
      // not disappear merely because this directory has already been visited.
      fs.writeFileSync(path.join(directory, 'late-inserted'), 'public', { mode: 0o400 }); inserted = true;
    }
    return observed;
  };
  try {
    assert.throws(() => inspectAndroidMaintainedSdkTree(root, manifest), /ANDROID_SDK_FINAL_PATH_CHANGED/);
    assert.equal(inserted, true);
  } finally { fs.lstatSync = original; }
}));
test('maintained SDK deadlines and private modes remain mandatory', () => {
  fixture(({ root, manifest }) => {
    assert.throws(() => inspectAndroidMaintainedSdkTree(root, manifest, { end: performance.now() - 1 }), /ANDROID_SDK_ORIGINAL_ADMISSION_CLOCK/);
    fs.chmodSync(root, 0o755);
    assert.throws(() => inspectAndroidMaintainedSdkTree(root, manifest), /ANDROID_SDK_PRIVATE_ROOT/);
  });
  fixture(({ root, file, manifest }) => {
    fs.chmodSync(file, 0o644);
    assert.throws(() => inspectAndroidMaintainedSdkTree(root, manifest), /ANDROID_SDK_EXACT_MODE/);
  });
});

// Public synthetic lifecycle fixtures confer no production dispatch authority.
import { withAndroidMaintainedSdkObservation, runAndroidMaintainedSdkCompile,
  runAndroidMaintainedGradleChild, ANDROID_SDK_LEASE_SCOPE } from './android-maintained-sdk.mjs';
async function leaseFixture(body) {
  const base = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'caseops-sdk-lease-'));
  fs.chmodSync(base, 0o700); const root = path.join(base, 'sdk'); fs.mkdirSync(root, { mode: 0o700 });
  fs.mkdirSync(path.join(root, 'maven'), { mode: 0o700 });
  const bytes = Buffer.from('public synthetic retained lease\n'), file = path.join(root, 'maven', 'owned.jar');
  fs.writeFileSync(file, bytes, { mode: 0o400 }); fs.writeFileSync(path.join(root, 'empty'), '', { mode: 0o400 });
  const manifest = { schemaVersion: 1, kind: 'caseops-maintained-android-sdk-installed-v1', generationId: 'public-observation-only', entries: [
    { name: '', kind: 'directory', mode: 0o700 }, { name: 'maven', kind: 'directory', mode: 0o700 },
    { name: 'empty', kind: 'regular', mode: 0o400, sizeBytes: 0, sha256: sha(Buffer.alloc(0)) },
    { name: 'maven/owned.jar', kind: 'regular', mode: 0o400, sizeBytes: bytes.length, sha256: sha(bytes) },
  ] };
  try { return await body({ base, root, file, bytes, manifest }); }
  finally { fs.rmSync(base, { recursive: true, force: true }); }
}
test('SDK lease refuses forged observations and unreviewed production dispatch', async () => leaseFixture(async f => {
  const observed = await withAndroidMaintainedSdkObservation(f.root, f.manifest, async view => {
    assert.equal(view.executionAuthority, false); return { passed: true, executable: '/public/not-an-authority' };
  });
  assert.equal(observed.receipt.executionAuthority, false);
  assert.throws(() => androidMaintainedSdkExecution(observed), /ANDROID_SDK_EXECUTION_AUTHORITY_REQUIRED/);
  await assert.rejects(runAndroidMaintainedSdkCompile(f.manifest.generationId, {}), /ANDROID_SDK_GENERATION_NOT_ADMITTED/);
  const copied = path.join(f.base, 'source', 'scripts', 'mobile'); fs.mkdirSync(copied, { recursive: true });
  fs.copyFileSync(new URL('./android-maintained-sdk.mjs', import.meta.url), path.join(copied, 'android-maintained-sdk.mjs'));
  const edited = { generations: { 'public-unreviewed': { installationRoot: f.root } }, kind: 'caseops-maintained-sdk-generations-v1', schemaVersion: 1 };
  fs.writeFileSync(path.join(copied, 'android-maintained-sdk-generations.json'), JSON.stringify(edited) + '\n', { mode: 0o400 });
  const program = 'import(' + JSON.stringify(pathToFileURL(path.join(copied, 'android-maintained-sdk.mjs')).href)
    + ').then(()=>process.exit(3),e=>process.exit(e?.code==="ERR_ASSERTION"&&/ANDROID_SDK_SOURCE_REGISTRY_(DESCRIPTOR|HASH)/.test(e.message)?0:2));';
  const child = spawnSync(process.execPath, ['--no-addons', '--input-type=module', '-e', program], {
    env: { PATH: '/usr/bin:/bin', LANG: 'C', LC_ALL: 'C', TZ: 'UTC' }, timeout: 2000, maxBuffer: 65536, encoding: 'utf8',
  });
  assert.equal(child.status, 0); assert.equal(child.signal, null); assert.equal(child.error, undefined);

}));
test('SDK lease refuses concurrent and pre-existing generation use', async () => leaseFixture(async f => {
  let entered; const ready = new Promise(resolve => { entered = resolve; }); let release;
  const pending = withAndroidMaintainedSdkObservation(f.root, f.manifest, async () => { entered(); await new Promise(resolve => { release = resolve; }); });
  await ready;
  await assert.rejects(withAndroidMaintainedSdkObservation(f.root, f.manifest, async () => assert.fail('busy body ran')), { code: 'EEXIST' });
  release(); const done = await pending; assert.equal(done.receipt.state, 'CLOSED');
  fs.writeFileSync(f.root + '.use', 'public stale marker', { mode: 0o400 });
  await assert.rejects(withAndroidMaintainedSdkObservation(f.root, f.manifest, async () => assert.fail('stale body ran')), { code: 'EEXIST' });
  assert.equal(fs.readFileSync(f.root + '.use', 'utf8'), 'public stale marker');
}));
test('SDK lease validates content freshly before entering its body', async () => leaseFixture(async f => {
  fs.chmodSync(f.file, 0o600); fs.writeFileSync(f.file, Buffer.alloc(f.bytes.length, 0x42)); fs.chmodSync(f.file, 0o400);
  let bodies = 0;
  await assert.rejects(withAndroidMaintainedSdkObservation(f.root, f.manifest, async () => { bodies++; }), /ANDROID_SDK_INPUT_HASH/);
  assert.equal(bodies, 0);
}));
test('SDK lease retains verified file descriptors through asynchronous completion', async () => leaseFixture(async f => {
  const nativeOpen = fs.openSync, nativeClose = fs.closeSync; let heldFile; const closed = []; let release, entered;
  const ready = new Promise(resolve => { entered = resolve; });
  fs.openSync = function (file, ...args) { const fd = nativeOpen.call(this, file, ...args); if (String(file) === f.file) heldFile = fd; return fd; };
  fs.closeSync = function (fd) { closed.push(fd); return nativeClose.call(this, fd); };
  try {
    const pending = withAndroidMaintainedSdkObservation(f.root, f.manifest, async view => {
      assert.equal(view.facts().state, 'RUNNING'); entered(); await new Promise(resolve => { release = resolve; });
    });
    await ready; assert.ok(Number.isInteger(heldFile)); assert.ok(fs.fstatSync(heldFile).isFile()); assert.ok(!closed.includes(heldFile));
    // A direct child-close notification is not the enclosing owned-completion promise.
    await Promise.resolve(); assert.ok(fs.fstatSync(heldFile).isFile()); release();
    const result = await pending; assert.ok(closed.includes(heldFile)); assert.equal(result.receipt.closedDescriptors, result.receipt.descriptorCount);
    assert.throws(() => fs.fstatSync(heldFile), { code: 'EBADF' });
  } finally { fs.openSync = nativeOpen; fs.closeSync = nativeClose; }
}));
test('SDK lease observation cannot certify a supervisor or group cleanup receipt', async () => leaseFixture(async f => {
  const result = await withAndroidMaintainedSdkObservation(f.root, f.manifest, async () => ({ rootReaped: true, complete: true }));
  assert.equal(result.receipt.purpose, 'observation'); assert.equal(result.receipt.executionAuthority, false);
  await assert.rejects(runAndroidMaintainedSdkCompile(f.manifest.generationId, result.value), /ANDROID_SDK_GENERATION_NOT_ADMITTED/);
}));
test('SDK lease retains unknown body failure and separate final reconciliation failure', async () => leaseFixture(async f => {
  const primary = new Error('public original lifecycle failure'), ledger = [];
  await assert.rejects(withAndroidMaintainedSdkObservation(f.root, f.manifest, async () => {
    fs.chmodSync(f.file, 0o600); fs.writeFileSync(f.file, 'public changed'); throw primary;
  }, { receiptLedger: ledger }), error => error === primary);
  assert.equal(ledger.length, 1); assert.equal(ledger[0].state, 'QUARANTINED');
  assert.ok(ledger[0].errors.some(row => row.phase === 'final-reconciliation'));
  assert.equal(ledger[0].closedDescriptors, ledger[0].descriptorCount);
  for (const value of [undefined, null, false, 0]) await leaseFixture(async other => {
    const receipts = []; let caught = false;
    try { await withAndroidMaintainedSdkObservation(other.root, other.manifest, async () => { throw value; }, { receiptLedger: receipts }); }
    catch (observed) { caught = true; assert.equal(observed, value); }
    assert.equal(caught, true); assert.equal(receipts[0].completed, false);
    assert.equal(receipts[0].closedDescriptors, receipts[0].descriptorCount);
  });
}));
test('SDK lease rejects missing inserted and symlinked members before its body', async () => {
  for (const mutation of [f => fs.unlinkSync(f.file), f => fs.writeFileSync(path.join(f.root, 'extra'), 'public'),
    f => { fs.unlinkSync(f.file); fs.symlinkSync('/dev/null', f.file); }]) await leaseFixture(async f => {
    mutation(f); let entered = false;
    await assert.rejects(withAndroidMaintainedSdkObservation(f.root, f.manifest, async () => { entered = true; }));
    assert.equal(entered, false);
  });
});
test('SDK lease refuses pathname and directory replacement during its interval', async () => leaseFixture(async f => {
  const ledger = [];
  await assert.rejects(withAndroidMaintainedSdkObservation(f.root, f.manifest, async () => {
    fs.renameSync(f.file, path.join(f.base, 'original')); fs.writeFileSync(f.file, f.bytes, { mode: 0o400 });
  }, { receiptLedger: ledger }), /ANDROID_SDK_|ANDROID_SDK_LEASE_/);
  assert.equal(ledger[0].completed, false); assert.equal(ledger[0].state, 'QUARANTINED');
}));
test('SDK lease reconciles every nested directory after its final traversal', async () => leaseFixture(async f => {
  const original = fs.lstatSync; let enabled = false, count = 0, inserted = false;
  fs.lstatSync = function (file, ...args) {
    const observed = original.call(this, file, ...args);
    if (enabled && String(file) === path.join(f.root, 'maven') && ++count === 4) {
      fs.writeFileSync(path.join(f.root, 'maven', 'late'), 'public'); inserted = true;
    }
    return observed;
  };
  try { await assert.rejects(withAndroidMaintainedSdkObservation(f.root, f.manifest, async () => { enabled = true; }), /ANDROID_SDK_/); assert.equal(inserted, true); }
  finally { fs.lstatSync = original; }
}));
test('SDK lease preserves its primary when descriptor cleanup also fails', async () => leaseFixture(async f => {
  const original = fs.closeSync, primary = new Error('public primary'), separate = new Error('public close'), ledger = []; let failed = false, attempts = 0;
  fs.closeSync = function (fd) { attempts++; const value = original.call(this, fd); if (!failed) { failed = true; throw separate; } return value; };
  try {
    await assert.rejects(withAndroidMaintainedSdkObservation(f.root, f.manifest, async () => { throw primary; }, { receiptLedger: ledger }), error => error === primary);
    assert.ok(attempts > 1); assert.equal(ledger[0].closeAttempts, ledger[0].descriptorCount); assert.ok(ledger[0].errors.some(row => row.phase === 'descriptor-close'));
  } finally { fs.closeSync = original; }
}));
test('SDK lease continues all closes after a cleanup-only refusal', async () => leaseFixture(async f => {
  const original = fs.closeSync, separate = new Error('public close only'), ledger = []; let failed = false;
  fs.closeSync = function (fd) { const value = original.call(this, fd); if (!failed) { failed = true; throw separate; } return value; };
  try {
    await assert.rejects(withAndroidMaintainedSdkObservation(f.root, f.manifest, async () => {}, { receiptLedger: ledger }), error => error === separate);
    assert.equal(ledger[0].closeAttempts, ledger[0].descriptorCount); assert.equal(ledger[0].state, 'QUARANTINED');
  } finally { fs.closeSync = original; }
}));
test('SDK lease caller admission refuses before native content reads', async () => leaseFixture(async f => {
  const original = fs.readSync, primary = new Error('public quota'), ledger = []; let reads = 0, bodies = 0;
  fs.readSync = function (...args) { reads++; return original.apply(this, args); };
  try {
    await assert.rejects(withAndroidMaintainedSdkObservation(f.root, f.manifest, async () => { bodies++; }, {
      receiptLedger: ledger, charge(bytes) { if (bytes) throw primary; },
    }), error => error === primary);
    assert.equal(reads, 0); assert.equal(bodies, 0); assert.equal(ledger[0].closedDescriptors, ledger[0].descriptorCount);
  } finally { fs.readSync = original; }
}));
test('SDK lease deadlines and source-sized scope never reset legacy capacity', async () => leaseFixture(async f => {
  let entered = false;
  await assert.rejects(withAndroidMaintainedSdkObservation(f.root, f.manifest, async () => { entered = true; }, { end: performance.now() - 1 }), /ANDROID_SDK_LEASE_CLOCK/);
  assert.equal(entered, false); assert.equal(ANDROID_SDK_LEASE_SCOPE.observations, 22000); assert.equal(ANDROID_SDK_LEASE_SCOPE.descriptorLimit, 864);
  assert.throws(() => inspectAndroidMaintainedSdkTree(f.root, f.manifest, { end: performance.now() - 1 }), /ANDROID_SDK_ORIGINAL_ADMISSION_CLOCK/);
}));
test('SDK lease explicit maintained selection never falls back to the official wrapper', async () => {
  const old = process.env.CASEOPS_ANDROID_MAINTAINED_SDK_GENERATION;
  process.env.CASEOPS_ANDROID_MAINTAINED_SDK_GENERATION = 'public-unregistered-generation';
  try {
    await assert.rejects(runAndroidMaintainedGradleChild({}, ['./gradlew']), /ANDROID_SDK_GENERATION_NOT_ADMITTED/);
    const host = await import('./android-host-launch.mjs');
    await assert.rejects(host.runAndroidGradle({}, host.androidGradleArguments()), /ANDROID_SDK_GENERATION_NOT_ADMITTED/);
    const registry = fs.readFileSync(new URL('./android-maintained-sdk-generations.json', import.meta.url));
    assert.deepEqual(JSON.parse(registry).generations, {});
    const groovy = fs.readFileSync(new URL('./android-no-paid.gradle', import.meta.url), 'utf8');
    const maintained = fs.readFileSync(new URL('./android-maintained-sdk.gradle', import.meta.url), 'utf8');
    assert.ok(Buffer.byteLength(groovy) <= 32768); assert.ok(Buffer.byteLength(maintained) <= 32768);
    const projected = /private static final String SOURCE_BASE64 = '([A-Za-z0-9+/=]+)'/.exec(maintained);
    assert.ok(projected); assert.ok(Buffer.from(projected[1], 'base64').equals(registry));
    assert.ok(maintained.includes(sha(registry))); assert.ok(groovy.includes('sdk != null && local == sdk'));
    assert.ok(groovy.includes("apply from:new File(gradleHome,'caseops-sdk.gradle')\nfinal File sdk=gradle.ext.caseopsSdk\n"));
    assert.ok(!groovy.includes('CaseOpsMaintainedSdkRepository'));
    assert.ok(maintained.includes("if (gradle.ext.has('caseopsSdk')) throw new GradleException('ANDROID_MAINTAINED_POLICY_SLOT_COLLISION')"));
    assert.ok(maintained.includes('gradle.ext.caseopsSdk = CaseOpsMaintainedSdkRepository.selected(System.getenv())'));
    assert.ok(groovy.includes('CaseOpsEmptyMavenRepository.admits(local, System.getenv(), System.getProperties())'));
    const snapshot = fs.readFileSync(new URL('./source-snapshot.mjs', import.meta.url), 'utf8');
    const copies = fs.readFileSync(new URL('./build-android-local-acceptance.test.mjs', import.meta.url), 'utf8');
    for (const name of ['android-maintained-sdk.mjs', 'android-maintained-sdk.test.mjs', 'android-maintained-sdk-generations.json', 'android-maintained-sdk-owner.py', 'android-maintained-sdk.gradle']) {
      assert.ok(snapshot.includes('scripts/mobile/' + name)); assert.ok(copies.includes('scripts/mobile/' + name));
    }
    const wrapper = fs.readFileSync(new URL('./build-android-local-acceptance.sh', import.meta.url), 'utf8');
    assert.ok(wrapper.includes('CASEOPS_ANDROID_MAINTAINED_SDK_LEASE_REF:?'));
    assert.ok(wrapper.includes('gradle-9.9.2-bin.zip')); assert.ok(wrapper.includes('971fcd7150ca4ba04852c0b2ca0d2d0ab9468e14b03473eab19528809914c76b'));
    assert.ok(!wrapper.includes('gradlew.original'));
  }
  finally { if (old === undefined) delete process.env.CASEOPS_ANDROID_MAINTAINED_SDK_GENERATION; else process.env.CASEOPS_ANDROID_MAINTAINED_SDK_GENERATION = old; }
});

// Execute exact private function text in a fixture-only scope. This neither
// edits the production registry nor exports a production execution capability.
function actualBridgeHelpers(fixtureFs, role, fixtureSpawn = () => assert.fail('UNEXPECTED_PUBLIC_FIXTURE_SPAWN')) {
  const text = fs.readFileSync(new URL('./android-maintained-sdk.mjs', import.meta.url), 'utf8');
  const between = (start, end) => { const at = text.indexOf(start), stop = text.indexOf(end, at + start.length);
    assert.ok(at >= 0 && stop > at && text.indexOf(start, at + start.length) < 0); return text.slice(at, stop); };
  const line = name => { const rows = text.split('\n').filter(row => row.startsWith('const ' + name + ' = ')); assert.equal(rows.length, 1); return rows[0]; };
  const selected = [line('FRAME'), line('HASH'), line('same'),
    between('const exact = ', 'const relative = '),
    between('function closeFailure(', 'function state('), between('function state(', 'function owned('),
    between('function owned(', 'function parents('), between('function readFile(', '/** Bounded real-filesystem verifier.'),
    between('function leaseMeter(', 'function retainDirectory('), between('function errorKind(', 'function closeLease('),
    between('function closeLease(', 'async function withLease('), between('function jsonReference(', 'function compileBodyError('),
    between('function supervisorStartupRole(', 'async function runCanonicalMaintainedCompile('),
    between('async function runCanonicalMaintainedCompile(', '/** Fixed finite public-API init;')].join('\n');
  return compileFunction(selected + '\nreturn {leaseMeter,preflightOwnerControl,supervisorStartupRole,runCanonicalMaintainedCompile};',
    ['fs','assert','path','createHash','performance','ANDROID_SDK_LEASE_SCOPE','SUPERVISOR_ROLE','SOURCE_ROOT','process','spawn'])(
    fixtureFs, assert, path, createHash, performance, ANDROID_SDK_LEASE_SCOPE, role, '/PUBLIC_FIXTURE_SOURCE_NEVER_DISPATCHED', process, fixtureSpawn);
}
test('SDK owner channel pre-admits config and responses within the original input ledger', () => {
  const helpers = actualBridgeHelpers(fs, null), expected = 3 * 1048576 + 131072 + 16384;
  for (const available of [expected - 1, expected]) {
    const calls = [], now = performance.now(), m = helpers.leaseMeter({ admissionEnd: now + 10000, finalEnd: now + 10000,
      charge: (...args) => calls.push(args) });
    m.counts.readBytes = ANDROID_SDK_LEASE_SCOPE.readBytes - available;
    if (available < expected) { assert.throws(() => helpers.preflightOwnerControl(m), /ANDROID_SDK_LEASE_BOUND/); assert.equal(calls.length, 0); }
    else { helpers.preflightOwnerControl(m); assert.deepEqual(calls, [[expected, 16]]); assert.equal(m.counts.readBytes, ANDROID_SDK_LEASE_SCOPE.readBytes); }
  }
});
test('SDK canonical bridge retains falsy primary values through remaining startup cleanup', async () => {
  for (const primary of [undefined, null, false, 0]) for (const falsyStartup of [false, true]) await leaseFixture(async f => {
    const source = path.join(f.base, 'public-plan.json'), bytes = Buffer.from('{}'); fs.writeFileSync(source, bytes, { mode: 0o400 });
    const events = [], closeFailure = new Error('PUBLIC_SOURCE_CLOSE'), startupFailure = new Error('PUBLIC_STARTUP_RECONCILE');
    let reads = 0, closes = 0;
    const fixtureFs = { ...fs, readSync(...args) { reads++; return fs.readSync(...args); },
      closeSync(fd) { closes++; fs.closeSync(fd); throw closeFailure; } };
    const role = { python: { path: '/public/fixture/python3.13', sha256: 'a'.repeat(64), sizeBytes: 1 },
      flags: ['-I', '-B', '-S'], async verifyStartup() { return { async reconcile() { events.push('reconcile'); throw falsyStartup ? false : startupFailure; },
      async close() { events.push('startup-close'); if (falsyStartup) throw new Error('PUBLIC_SECOND_STARTUP_CLOSE'); } }; } };
    const helpers = actualBridgeHelpers(fixtureFs, role), receipts = [], startupErrors = []; let caught = false;
    try { await helpers.runCanonicalMaintainedCompile('public-unadmitted-fixture', {}, { path: source, sha256: sha(bytes), sizeBytes: bytes.length },
      { receiptLedger: receipts, startupErrors, charge(n) { if (n) throw primary; } }); }
    catch (value) { caught = true; assert.equal(value, primary); }
    assert.equal(caught, true); assert.equal(reads, 0); assert.equal(closes, 1);
    assert.deepEqual(events, ['reconcile', 'startup-close']); assert.equal(receipts.length, 1); assert.equal(receipts[0].completed, false);
    assert.deepEqual(receipts[0].errors, [{ phase: 'descriptor-close', type: 'Error' }]);
    assert.deepEqual(startupErrors, [{ type: falsyStartup ? 'Boolean' : 'Error' }]);
  });
});
test('SDK legacy inspector preserves a falsy read failure when its descriptor close also fails', async () => {
  for (const primary of [undefined, null, false, 0]) await leaseFixture(async f => {
    const nativeOpen = fs.openSync, nativeClose = fs.closeSync, separate = new Error('PUBLIC_LEGACY_CLOSE'), errors = [];
    let target, closeAttempts = 0, caught = false;
    fs.openSync = function (file, ...args) { const fd = nativeOpen.call(this, file, ...args); if (String(file) === f.file) target = fd; return fd; };
    fs.closeSync = function (fd) { const value = nativeClose.call(this, fd); if (fd === target) { closeAttempts++; throw separate; } return value; };
    try {
      try { inspectAndroidMaintainedSdkTree(f.root, f.manifest, { charge(n) { if (n) throw primary; }, cleanupErrors: errors }); }
      catch (value) { caught = true; assert.equal(value, primary); }
      assert.equal(caught, true); assert.equal(closeAttempts, 1); assert.ok(Number.isInteger(target));
      assert.throws(() => fs.fstatSync(target), { code: 'EBADF' });
      assert.deepEqual(errors, [{ phase: 'input-descriptor', code: 'ANDROID_SDK_CLOSE_FAILURE' }]);
    } finally { fs.openSync = nativeOpen; fs.closeSync = nativeClose; }
  });
});

test('SDK canonical bridge refuses unbound and malformed supervisor roles before startup or input access', async () => {
  let startupCalls = 0, dispatches = 0; const ioCalls = [];
  const valid = () => ({ python: { path: '/public/fixture/python3.13', sha256: 'a'.repeat(64), sizeBytes: 1 },
    flags: ['-I', '-B', '-S'], verifyStartup() { startupCalls++; throw new Error('UNEXPECTED_PUBLIC_STARTUP'); } });
  const cases = [null, undefined, false, 0, '', [], {}, { ...valid(), verifyStartup: null }, { ...valid(), python: null },
    { ...valid(), python: { path: 'relative', sha256: 'a'.repeat(64), sizeBytes: 1 } },
    { ...valid(), python: { path: '/public/fixture/python3.13', sha256: 'not-a-digest', sizeBytes: 1 } },
    { ...valid(), python: { path: '/public/fixture/python3.13', sha256: 'a'.repeat(64), sizeBytes: 0 } },
    { ...valid(), python: { ...valid().python, extra: true } }, { ...valid(), flags: null },
    { ...valid(), flags: '-I -B -S' }, { ...valid(), flags: ['-I', '-B'] },
    { ...valid(), flags: ['-I', '-B', '-s'] }, { ...valid(), flags: ['-I', '-B', '-S', 1] },
    { ...valid(), flags: ['-I', '-B', '-S', 'bad\0flag'] }];
  const fixtureFs = { ...fs };
  for (const name of ['openSync', 'readSync', 'readFileSync', 'lstatSync', 'fstatSync', 'realpathSync', 'closeSync'])
    fixtureFs[name] = () => { ioCalls.push(name); throw new Error('UNEXPECTED_PUBLIC_INPUT_IO'); };
  for (const role of cases) {
    const receipts = [], helpers = actualBridgeHelpers(fixtureFs, role, () => { dispatches++; throw new Error('UNEXPECTED_PUBLIC_DISPATCH'); });
    const pending = helpers.runCanonicalMaintainedCompile('public-unadmitted-fixture', {},
      { path: '/public/fixture/plan.json', sha256: 'a'.repeat(64), sizeBytes: 1 }, { receiptLedger: receipts });
    await assert.rejects(pending, error => {
      assert.ok(error instanceof assert.AssertionError);
      assert.equal(error.code, 'ERR_ASSERTION');
      assert.equal(error.message, 'ANDROID_SDK_EXACT_SUPERVISOR_STARTUP_ROLE');
      if (role === null || role === undefined) {
        assert.equal(error.actual, role); assert.equal(error.expected, true); assert.equal(error.operator, '==');
      }
      return true;
    });
    assert.equal(receipts.length, 1); assert.equal(receipts[0].completed, false);
    assert.equal(receipts[0].executionAuthority, false); assert.equal(receipts[0].readBytes, 0);
    assert.equal(receipts[0].observations, 0); assert.equal(receipts[0].closeAttempts, 0); assert.deepEqual(receipts[0].errors, []);
  }
  assert.equal(startupCalls, 0); assert.equal(dispatches, 0); assert.deepEqual(ioCalls, []);
});
test('SDK supervisor snapshot retains source-owned flags and the original startup receiver', () => {
  const startup = Promise.resolve({}), expected = ['-I', '-B', '-S', '-X', 'pycache_prefix=/public/fixture/cache'];
  let received, receiver;
  const role = { python: { path: '/public/fixture/python3.13', sha256: 'a'.repeat(64), sizeBytes: 1 }, flags: [...expected],
    verifyStartup(input) { receiver = this; received = input; return startup; } };
  const helpers = actualBridgeHelpers(fs, role), captured = helpers.supervisorStartupRole(role);
  role.python.path = '/public/fixture/replaced'; role.flags[0] = 'replaced'; role.flags.push('extra');
  role.verifyStartup = () => assert.fail('REPLACED_PUBLIC_STARTUP');
  const input = { workEndNs: 1n, hardEndNs: 2n }, returned = captured.verifyStartup.call(captured.role, input);
  assert.equal(returned, startup); assert.equal(receiver, role); assert.equal(received, input);
  assert.equal(captured.pythonPath, '/public/fixture/python3.13'); assert.deepEqual(captured.flags, expected);
  assert.equal(Object.isFrozen(captured), true); assert.equal(Object.isFrozen(captured.flags), true);
  const reads = { verifyStartup: 0, python: 0, flags: 0 }; let getterReceiver, getterInput, coercions = 0;
  const python = { path: '/public/fixture/python3.13', sha256: 'a'.repeat(64), sizeBytes: 1 };
  const originalStartup = function(value) { getterReceiver = this; getterInput = value; return startup; };
  const getterRole = {
    get [Symbol.toPrimitive]() { coercions++; throw new Error('PUBLIC_ROLE_MUST_NOT_COERCE'); },
    get verifyStartup() { reads.verifyStartup++; return originalStartup; },
    get python() { reads.python++; return python; },
    get flags() { reads.flags++; return expected; },
  };
  const getterSnapshot = helpers.supervisorStartupRole(getterRole);
  assert.equal(coercions, 0);
  assert.deepEqual(reads, { verifyStartup: 1, python: 1, flags: 1 });
  assert.equal(getterSnapshot.verifyStartup, originalStartup);
  assert.equal(getterSnapshot.verifyStartup.call(getterSnapshot.role, input), startup);
  assert.equal(getterReceiver, getterRole); assert.equal(getterInput, input);
  assert.deepEqual(reads, { verifyStartup: 1, python: 1, flags: 1 });
});
