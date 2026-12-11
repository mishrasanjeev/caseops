import { compileFunction } from 'node:vm';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { EventEmitter } from 'node:events';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { admitAndroidMaintainedSdk, androidMaintainedSdkExecution,
  inspectAndroidMaintainedSdkTree, admitAndroidMaintainedStoreHost, runAndroidMaintainedStoreBundle } from './android-maintained-sdk.mjs';
import { androidStoreGradleArguments, prepareAndroidStoreGradleDispatch } from './android-host-launch.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
test('store bundle purpose admits only the fixed offline release task and source-owned signing file', async () => {
  const binding = { javaHome: '/Users/sanjeevkumar/.cache/caseops-mobile/native-release-20261111-ZzEIol4V/official-temurin-jdk-refresh-20261123-01/installed/jdk-21.0.13.1+2/Contents/Home',
    java17Home: '/Users/sanjeevkumar/.cache/caseops-mobile/native-release-20261111-ZzEIol4V/official-temurin-jdk-refresh-20261123-01/installed/jdk-17.0.21.1+2/Contents/Home',
    output: '/reviewed-owned-store-output', architectures: ['arm64-v8a'] };
  const args = androidStoreGradleArguments(binding);
  assert.deepEqual(args.slice(0, 8), ['./gradlew', ':app:bundleRelease', '--offline', '--no-daemon', '--max-workers=2', '--console=plain', '-I', '/reviewed-owned-store-output/store-signing.init.gradle']);
  assert.ok(args.includes('-Pandroid.builder.sdkDownload=false') && args.includes('-Dorg.gradle.java.installations.auto-download=false'));
  assert.equal(args.at(-1), '-PreactNativeArchitectures=arm64-v8a');
  for (const change of [a => { a[1] = ':app:assembleLocalAcceptance'; }, a => { a.splice(2, 1); }, a => a.push('arbitraryTask'),
    a => { a[7] = '/foreign-signing.init.gradle'; }, a => { a[8] = '-Pandroid.builder.sdkDownload=true'; }]) {
    const bad = [...args]; change(bad);
    await assert.rejects(prepareAndroidStoreGradleDispatch(null, bad, binding, null), /ANDROID_STORE_CANONICAL_GRADLE_ARGV/);
  }
  assert.throws(() => androidStoreGradleArguments({ ...binding, architectures: ['arm64-v8a', 'arm64-v8a'] }), /ANDROID_STORE_ARCHITECTURES/);
  assert.throws(() => androidStoreGradleArguments({ ...binding, javaHome: '/foreign-jdk' }), /ANDROID_STORE_JAVA21/);
});
test('store SDK host rejects wrong purposes and partial inherited leases before public runtime admission', async () => {
  const ref = { path: '/public-not-opened.json', sha256: 'a'.repeat(64), sizeBytes: 1 };
  const config = { kind: 'caseops-android-maintained-store-v1', generationId: 'sdk17-87a469311dbd90d4', hostPolicy: ref, npmUserConfig: ref, npmGlobalConfig: ref };
  await assert.rejects(admitAndroidMaintainedStoreHost({ ...config, kind: 'arbitrary-purpose' }, {}), /ANDROID_STORE_FIXED_PURPOSE/);
  for (const key of ['CASEOPS_ANDROID_MAINTAINED_SDK_GENERATION', 'CASEOPS_ANDROID_MAINTAINED_SDK_LEASE_REF', 'caseops_android_maintained_sdk_maven']) {
    const before = process.env[key]; process.env[key] = 'PUBLIC_UNADMITTED';
    try { await assert.rejects(admitAndroidMaintainedStoreHost(config, { source: {}, python: {}, deadline: Date.now() + 60000 }), /ANDROID_STORE_PARTIAL_LEASE_ENV/); }
    finally { if (before === undefined) delete process.env[key]; else process.env[key] = before; }
  }
  await assert.rejects(runAndroidMaintainedStoreBundle({ purpose: 'android-store', executionAuthority: true }), /STORE_PRIVATE_ANDROID_BUNDLE_CAPABILITY/);
});
test('store command composition retains all nine Node outputs and rejects aliases or trust substitutions', () => {
  const source = fs.readFileSync(new URL('./android-maintained-sdk.mjs', import.meta.url), 'utf8');
  const begin = source.indexOf('export function composeAndroidMaintainedStoreCommand('), end = source.indexOf('export async function closeAndroidMaintainedStoreHost(', begin);
  assert.ok(begin > 0 && end > begin);
  const names = ['NODE_OPTIONS', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'CASEOPS_HOST_NODE_TRUST_POLICY_FILE', 'CASEOPS_HOST_NODE_TRUST_POLICY_SHA256', 'NPM_CONFIG_USERCONFIG', 'NPM_CONFIG_GLOBALCONFIG', 'NPM_CONFIG_STRICT_SSL', 'NPM_CONFIG_REGISTRY'];
  const nodeEnvironment = Object.fromEntries(names.map((name, i) => [name, 'PUBLIC_REVIEWED_' + i]));
  const flags = ['-I', '-B', '-S', '-X', 'pycache_prefix=/public-owned-cache'];
  const compose = compileFunction(source.slice(begin, end).replace('export ', '') + '\nreturn composeAndroidMaintainedStoreCommand;',
    ['assert', 'STORE_NODE_KEYS', 'storeHost'])(assert, names, () => ({ nodeEnvironment, supervisor: { flags }, workEndNs: 40000000000n, hardEndNs: 70000000000n }));
  const node = compose({}, { tool: 'node', args: ['public-entry.mjs'] }, { HOME: '/public' });
  for (const name of names) assert.equal(node.environment[name], nodeEnvironment[name]);
  assert.deepEqual(node.ownerEnds, { workEndNs: 40000000000n, hardEndNs: 70000000000n });
  assert.deepEqual(compose({}, { tool: 'python', args: ['-c', 'pass'] }, {}).args, [...flags, '-c', 'pass']);
  const neutral = compose({}, { tool: 'java', args: ['-version'] }, nodeEnvironment);
  assert.ok(names.every(name => !Object.hasOwn(neutral.environment, name)));
  for (const environment of [{ NODE_OPTIONS: 'foreign' }, { node_options: nodeEnvironment.NODE_OPTIONS }, { NPM_CONFIG_USERCONFIG: '/foreign' }, { NODE_EXTRA_CA_CERTS: '/foreign' }, { CASEOPS_STORE_PYTHON_STARTUP: '[]' }, { caseops_store_python_startup: JSON.stringify(flags) }])
    assert.throws(() => compose({}, { tool: 'node', args: [] }, environment), /ANDROID_STORE_(?:NODE_ENV_OVERRIDE|CROSS_ROLE_OVERRIDE|PYTHON_OVERRIDE)/);
});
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
  for (const name of ['android-maintained-sdk.mjs', 'android-maintained-sdk-supervisor.mjs']) {
    const source = new URL('./' + name, import.meta.url), fd = fs.openSync(source, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try {
      const before = fs.fstatSync(fd, { bigint: true }), fields = ['dev','ino','mode','uid','gid','nlink','size','mtimeNs','ctimeNs'];
      assert.ok(before.isFile() && before.uid === BigInt(process.getuid()) && before.nlink === 1n && before.size <= 2097152n);
      assert.ok(fields.every(key => before[key] === fs.lstatSync(source, { bigint: true })[key]));
      const raw = fs.readFileSync(fd);
      fs.writeFileSync(path.join(copied, name), raw, { flag: 'wx', mode: 0o400 });
      const final = fs.fstatSync(fd, { bigint: true }), named = fs.lstatSync(source, { bigint: true });
      assert.ok(fields.every(key => before[key] === final[key] && before[key] === named[key]));
    } finally { fs.closeSync(fd); }
  }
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
  const end = performance.now() + 20000;
  const source = fs.readFileSync(new URL('./android-maintained-sdk.mjs', import.meta.url), 'utf8');
  assert.equal(source.split('heldFrames(m, tree); globalTreeFrames(tree, m)').length - 1, 2);
  assert.ok(source.includes('7 * tree.expected.size + 4 * directories + 2 * (m.held.length + 1) + 6'));
  // Real 728-file SDK width, plus an outside input that must retain both checks.
  for (const mode of ['positive', 'insert', 'replace', 'mutate']) {
    const base = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'caseops-sdk-width-'));
    fs.chmodSync(base, 0o700); const root = path.join(base, 'sdk'), fds = [], names = [''], paths = new Map(), named = new Map(), opened = new Map();
    fs.mkdirSync(root, { mode: 0o700 }); const m = actualBridgeHelpers(fs, null).leaseMeter({ admissionEnd: end, finalEnd: end });
    try {
      for (let i = 0; i < 16; i++) { names.push('d' + i); fs.mkdirSync(path.join(root, 'd' + i), { mode: 0o700 }); }
      for (let i = 0; i < 728; i++) { const name = 'd' + (i % 16) + '/f' + i; names.push(name); fs.writeFileSync(path.join(root, name), 'public-' + i, { mode: 0o400 }); }
      const tree = { root, expected: new Map(), snapshots: new Map() };
      for (const name of names) { const file = name ? path.join(root, name) : root, s = fs.lstatSync(file, { bigint: true }); tree.expected.set(name, { kind: s.isFile() ? 'regular' : 'directory' }); tree.snapshots.set(name, s); }
      const outside = path.join(base, 'outside'); fs.writeFileSync(outside, 'public-outside', { mode: 0o400 });
      for (const file of [...names.filter(n => tree.expected.get(n).kind === 'regular').map(n => path.join(root, n)), outside]) {
        m.beforeOpen(); const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW); fds.push(fd); paths.set(fd, file); m.retainFd(fd, file, 'regular').frame = fs.fstatSync(fd, { bigint: true });
      }
      assert.equal(tree.expected.size, 745); assert.equal(fds.length, 729);
      const realFs = { ...fs, fstatSync(fd, ...args) { const p = paths.get(fd); opened.set(p, (opened.get(p) ?? 0) + 1); return fs.fstatSync(fd, ...args); }, lstatSync(file, ...args) { named.set(String(file), (named.get(String(file)) ?? 0) + 1); return fs.lstatSync(file, ...args); } };
      const helpers = actualBridgeHelpers(realFs, null), file = path.join(root, 'd0/f0');
      if (mode === 'positive') {
        const extent = 728 + 2 + 745; m.use(0, 22000 - 2 * extent - 1);
        for (let checkpoint = 1; checkpoint <= 2; checkpoint++) {
          const before = m.counts.observations; helpers.heldFrames(m, tree); helpers.globalTreeFrames(tree, m); assert.equal(m.counts.observations - before, extent);
          for (const p of paths.values()) { assert.equal(opened.get(p), checkpoint); assert.equal(named.get(p), checkpoint); }
        }
        assert.equal(m.counts.observations, 21999); m.reserveFinal(1); assert.throws(() => m.reserveFinal(2), /ANDROID_SDK_LEASE_FINAL_RESERVATION/);
        m.use(0, 1); assert.equal(m.counts.observations, 22000); assert.throws(() => m.use(0, 1), /ANDROID_SDK_LEASE_BOUND/);
      } else if (mode === 'mutate') {
        fs.chmodSync(file, 0o600); fs.writeFileSync(file, 'changed-descriptor'); assert.throws(() => helpers.heldFrames(m, tree), /ANDROID_SDK_LEASE_HELD_INPUT_CHANGED/);
      } else {
        helpers.heldFrames(m, tree);
        if (mode === 'insert') fs.writeFileSync(path.join(root, 'd15/late'), 'public-late', { mode: 0o400 });
        else { fs.renameSync(file, path.join(base, 'preserved')); fs.writeFileSync(file, 'public-0', { mode: 0o400 }); }
        assert.throws(() => helpers.globalTreeFrames(tree, m), /ANDROID_SDK_LEASE_FINAL_PATH_CHANGED/);
      }
    } finally { for (const fd of fds.reverse()) { fs.closeSync(fd); assert.throws(() => fs.fstatSync(fd), { code: 'EBADF' }); } fs.rmSync(base, { recursive: true, force: true }); }
  }
  assert.ok(performance.now() < end);

}));
// Fixture-only CLI cycle regression: exact production functions, synthetic host
// preparation and a fixed owned Node exit stub. This does not admit an SDK or build Gradle.
function assertMaintainedChildCliEntry() {
  function codeLiteral(value) {
    return JSON.stringify(value).replace(/[<>\u2028\u2029]/g, ch => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'));
  }
  const hostile = { markup: '</script><script>throw new Error("PUBLIC_LITERAL_EXECUTED")</script>', quotes: '\'"\\\n', separators: '\u2028\u2029' };
  const hostileLiteral = codeLiteral(hostile);
  assert.doesNotMatch(hostileLiteral, /[<>\u2028\u2029]/);
  assert.deepEqual(compileFunction('return (' + hostileLiteral + ');')(), hostile);
  const keys = ['dev','ino','mode','uid','gid','nlink','size','mtimeNs','ctimeNs'];
  function sourceText(name) {
    const file = new URL(name, import.meta.url), fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try {
      const before = fs.fstatSync(fd, { bigint: true });
      assert.ok(before.isFile() && before.uid === BigInt(process.getuid()) && before.nlink === 1n && before.size <= 131072n);
      assert.ok(keys.every(key => before[key] === fs.lstatSync(file, { bigint: true })[key]));
      const bytes = fs.readFileSync(fd);
      for (const after of [fs.fstatSync(fd, { bigint: true }), fs.lstatSync(file, { bigint: true })]) assert.ok(keys.every(key => before[key] === after[key]));
      return bytes.toString('utf8');
    } finally { fs.closeSync(fd); assert.throws(() => fs.fstatSync(fd), { code: 'EBADF' }); }
  }
  const sdk = sourceText('./android-maintained-sdk.mjs'), host = sourceText('./android-host-launch.mjs');
  const start = sdk.indexOf('async function dispatchMaintainedGradleChild('), end = sdk.indexOf('if (process.argv[1]', start);
  assert.ok(start > 0 && end > start); const current = sdk.slice(start, end);
  const fixed = "await import('./android-host-launch.mjs?caseops-library')", retained = "await import('./android-host-launch.mjs')";
  assert.equal(current.split(fixed).length, 2);
  const hostStart = host.indexOf('export async function runAndroidGradle('), hostEnd = host.indexOf('if (process.argv[1]', hostStart);
  assert.ok(hostStart > 0 && hostEnd > hostStart); const cli = host.slice(hostStart);
  const helpers = sdk.slice(sdk.indexOf('const same ='), sdk.indexOf('function meter('))
    + sdk.slice(sdk.indexOf('function owned('), sdk.indexOf('function parents('));
  const base = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'caseops-maintained-cli-')); fs.chmodSync(base, 0o700);
  let complete = false;
  try {
    for (const [label, body, expected, started] of [['retained-cycle', current.replace(fixed, retained), 13, false], ['fixed-zero', current, 0, true], ['fixed-nonzero', current, 7, true]]) {
      const root = path.join(base, label), sdkRoot = path.join(root, 'sdk'), home = path.join(root, 'home'), ack = path.join(root, 'stub-started');
      fs.mkdirSync(root, { mode: 0o700 }); fs.mkdirSync(sdkRoot, { mode: 0o700 }); fs.mkdirSync(home, { mode: 0o700 }); fs.mkdirSync(path.join(home, 'init.d'), { mode: 0o700 });
      const stub = path.join(root, 'fixed-gradle-stub.mjs');
      fs.writeFileSync(stub, `import fs from 'node:fs';fs.writeFileSync(${codeLiteral(ack)},'started',{flag:'wx',mode:0o400});process.exitCode=${codeLiteral(expected)};\n`, { flag: 'wx', mode: 0o400 });
      const leasePath = sdkRoot + '.use', work = process.hrtime.bigint() + 2000000000n;
      const lease = Buffer.from(JSON.stringify({ kind: 'caseops-sdk-exclusive-use-v1', generationId: 'public-cli-fixture', ownerPid: process.pid, handoff: { sourceRoot: root, hostPolicySha256: 'a'.repeat(64), manifestSha256: 'b'.repeat(64), workEndNs: String(work), hardEndNs: String(work + 30000000000n) } }) + '\n');
      fs.writeFileSync(leasePath, lease, { flag: 'wx', mode: 0o400 });
      const reference = { path: leasePath, sha256: sha(lease), sizeBytes: lease.length }, definition = { installationRoot: sdkRoot, installationManifest: { sha256: 'b'.repeat(64) } };
      // This fixture adapter accepts only the one closed executable/argv and runs a real Node child.
      const fixtureSdk = `import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import{createHash}from'node:crypto';import{spawn as nativeSpawn}from'node:child_process';\nconst FRAME=${codeLiteral(keys)},HASH=/^[a-f0-9]{64}$/,SOURCE_ROOT=${codeLiteral(root)},ANDROID_MAINTAINED_SDK={distribution:'public-fixture'};\n${helpers}function maintainedInit(){return Buffer.from('// synthetic CLI fixture\\n')}\nfunction spawn(file,args,options){assert.equal(file,${codeLiteral(path.join(sdkRoot, 'public-fixture/bin/gradle'))});assert.deepEqual(args,[]);return nativeSpawn(process.execPath,[${codeLiteral(stub)}],options);}\n${body}export function runAndroidMaintainedGradleChild(policy,args){return dispatchMaintainedGradleChild('public-cli-fixture',${codeLiteral(definition)},policy,args);}\n`;
      fs.writeFileSync(path.join(root, 'android-maintained-sdk.mjs'), fixtureSdk, { flag: 'wx', mode: 0o400 });
      const entry = path.join(root, 'android-host-launch.mjs'), entered = path.join(root, 'cli-entered');
      const fixtureHost = `import fs from 'node:fs';import path from 'node:path';import{pathToFileURL}from'node:url';\nconst ANDROID_HOST_ENV={file:'PUBLIC_POLICY_FILE',sha256:'PUBLIC_POLICY_SHA'};\nexport async function prepareAndroidGradleDispatch(){return{cwd:${codeLiteral(root)},env:{PATH:process.env.PATH,GRADLE_USER_HOME:${codeLiteral(home)}},executionArgs:['public-unused-launcher'],end:Date.now()+2000};}\nexport function writeAndroidHostOutput(file,bytes){fs.writeFileSync(file,bytes,{flag:'wx',mode:0o400});}\nif(import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)fs.writeFileSync(${codeLiteral(entered)},'entered',{flag:'wx',mode:0o400});\n${cli}`;
      fs.writeFileSync(entry, fixtureHost, { flag: 'wx', mode: 0o400 });
      const fd = fs.openSync(leasePath, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW); let child;
      try { child = spawnSync(process.execPath, ['--no-addons', entry, 'gradle', '--', 'public-fixture'], { env: { PATH: process.env.PATH, LANG: 'C', LC_ALL: 'C', TZ: 'UTC', CASEOPS_ANDROID_MAINTAINED_SDK_GENERATION: 'public-cli-fixture', CASEOPS_ANDROID_MAINTAINED_SDK_LEASE_REF: JSON.stringify(reference), PUBLIC_POLICY_FILE: path.join(root, 'synthetic-policy'), PUBLIC_POLICY_SHA: 'a'.repeat(64) }, stdio: ['ignore', 'pipe', 'pipe', fd], timeout: 2000, maxBuffer: 65536, encoding: 'utf8' }); }
      finally { fs.closeSync(fd); assert.throws(() => fs.fstatSync(fd), { code: 'EBADF' }); }
      assert.equal(child.error, undefined, root); assert.equal(child.signal, null, root); assert.equal(child.status, expected, child.stderr);
      assert.equal(fs.readFileSync(entered, 'utf8'), 'entered'); assert.equal(fs.existsSync(ack), started);
      if (started) { assert.equal(fs.readFileSync(ack, 'utf8'), 'started'); assert.equal(child.stderr, ''); }
      else assert.match(child.stderr, /Detected unsettled top-level await/);
    }
    complete = true;
  } finally { if (complete) fs.rmSync(base, { recursive: true, force: true }); }
}
test('SDK lease explicit maintained selection never falls back to the official wrapper', async () => {
  const old = process.env.CASEOPS_ANDROID_MAINTAINED_SDK_GENERATION;
  process.env.CASEOPS_ANDROID_MAINTAINED_SDK_GENERATION = 'public-unregistered-generation';
  try {
    await assert.rejects(runAndroidMaintainedGradleChild({}, ['./gradlew']), /ANDROID_SDK_GENERATION_NOT_ADMITTED/);
    const host = await import('./android-host-launch.mjs');
    await assert.rejects(host.runAndroidGradle({}, host.androidGradleArguments()), /ANDROID_SDK_GENERATION_NOT_ADMITTED/);
    const registry = fs.readFileSync(new URL('./android-maintained-sdk-generations.json', import.meta.url));
    const source = JSON.parse(registry);
    assert.deepEqual(Object.keys(source).sort(), ['generations', 'kind', 'schemaVersion']);
    assert.equal(source.kind, 'caseops-maintained-sdk-generations-v1'); assert.equal(source.schemaVersion, 1);
    assert.deepEqual(Object.keys(source.generations), ['sdk17-87a469311dbd90d4']);
    const known = source.generations['sdk17-87a469311dbd90d4'];
    assert.deepEqual(Object.keys(known).sort(), ['evidence', 'installationManifest', 'installationRoot']);
    assert.equal(known.installationRoot, "/Users/sanjeevkumar/.cache/caseops-mobile/native-release-20261111-ZzEIol4V/sdk17-installed-generation-actual02/generation");
    assert.deepEqual(known.installationManifest, {"path":"/Users/sanjeevkumar/.cache/caseops-mobile/native-release-20261111-ZzEIol4V/sdk17-installed-generation-actual02/installation-manifest.json","sha256":"a2b64d057f065307431b6b191cea6afa722a676b81425192cd090594a187b52a","sizeBytes":153214});
    assert.deepEqual(Object.keys(known.evidence).sort(), ['producerManifest', 'request', 'result', 'review', 'terminal']);
    for (const ref of Object.values(known.evidence)) {
      assert.deepEqual(Object.keys(ref).sort(), ['path', 'sha256', 'sizeBytes']);
      assert.ok(path.isAbsolute(ref.path)); assert.match(ref.sha256, /^[a-f0-9]{64}$/); assert.ok(Number.isSafeInteger(ref.sizeBytes) && ref.sizeBytes > 0);
    }
    assert.equal(known.evidence.terminal.sha256, '4e83aaeff94cd831c0aba536111c31b7decdfe8e6ce656ff5594702b5cdb1699');
    assert.equal(known.evidence.result.sha256, '4918a819e8aa53bd42eac4eea345048a90d20f6bcab27b1dc280b67ac301c8fb');
    assert.equal(known.evidence.review.sha256, '10d1662ab3d88e6be0fdeadd1c9655f8f89884ee7b6343c43d139c0379bb67d8');
    const producerRoot = new URL('./maintained-sdk-producer/', import.meta.url);
    function sourceBytes(name) {
      const file = new URL(name, producerRoot), fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
      try {
        const before = fs.fstatSync(fd, { bigint: true }), named = fs.lstatSync(file, { bigint: true });
        const keys = ['dev','ino','mode','uid','gid','nlink','size','mtimeNs','ctimeNs'];
        assert.ok(before.isFile() && before.uid === BigInt(process.getuid()) && before.nlink === 1n && before.size <= 2097152n);
        assert.ok(keys.every(key => before[key] === named[key]));
        const bytes = fs.readFileSync(fd), after = fs.fstatSync(fd, { bigint: true }), final = fs.lstatSync(file, { bigint: true });
        assert.ok(keys.every(key => before[key] === after[key] && before[key] === final[key])); return bytes;
      } finally { fs.closeSync(fd); }
    }
    const cleanupVerifier = sourceBytes('../verify-maintained-sdk-cleanup.py').toString('utf8');
    for (const [key, file] of [['CATALOGUE', 'source-catalogue.json'], ['FIXTURE', 'fixtures/runtime_cleanup_controls_test.py']]) {
      const bytes = sourceBytes(file);
      const hashes = [...cleanupVerifier.matchAll(new RegExp(`^${key}_SHA = '([a-f0-9]{64})'$`, 'gm'))].map(match => match[1]);
      const sizes = [...cleanupVerifier.matchAll(new RegExp(`^${key}_SIZE = ([0-9]+)$`, 'gm'))].map(match => Number(match[1]));
      assert.deepEqual(hashes, [sha(bytes)], `SDK_CLEANUP_${key}_SHA_PIN`);
      assert.deepEqual(sizes, [bytes.length], `SDK_CLEANUP_${key}_SIZE_PIN`);
    }
    const catalogue = JSON.parse(sourceBytes('source-catalogue.json'));
    assert.equal(catalogue.sourceCount, 54); assert.equal(catalogue.sourceBytes, 860366);
    assert.equal(Object.keys(catalogue.portableSources).length, 54);
    assert.equal(Object.keys(catalogue.portableSources).filter(name => name.endsWith('.java')).length, 47);
    for (const [role, expected] of Object.entries(catalogue.portableSources)) {
      const row = catalogue.files.find(file => file.role === role); assert.ok(row);
      const bytes = sourceBytes(row.name); assert.equal(bytes.length, expected.sizeBytes); assert.equal(sha(bytes), expected.sha256);
    }
    const canonical = value => JSON.stringify(value, (_key, row) => row && typeof row === 'object' && !Array.isArray(row)
      ? Object.fromEntries(Object.keys(row).sort().map(key => [key, row[key]])) : row);
    assert.equal(sha(Buffer.from(canonical(catalogue.portableSources) + '\n')), '87a469311dbd90d459f0a5adf65b515fb62a3535f5410d41562962c85dba5642');
    assert.equal(catalogue.producerFingerprint, '87a469311dbd90d459f0a5adf65b515fb62a3535f5410d41562962c85dba5642');
    assert.equal(catalogue.currentCodeqlSourceDerivative.historicalProducerFingerprint, '434edefae20da6e1d64bdb6320d1e019f901eebe1ee140e89298840caa053951');
    assert.equal(catalogue.currentCodeqlSourceDerivative.producerQualification, false);
    assert.equal(catalogue.postgateG2.historicalRecord, true); assert.equal(catalogue.acknowledgedClockDerivative.historicalRecord, true);
    assert.equal(catalogue.runtimeReproduction, 'Gradle 9.9.4 source closure built both maintained toolchain distributions. The previous SDK16 and CodeQL evidence documents their own source and runtime scopes.');
    assert.equal(catalogue.sourceOnly, true); assert.equal(catalogue.registryActivated, false);
    assert.equal(catalogue.postgateG2.stage03And06AndG1Unchanged, true);
    assert.equal(catalogue.postgateG2.priorSourceCatalogue.sha256, '109a539668c3bc7d93f7aab528dc252a110eb6d5183fcc8fe97a8d31625f32d2');
    assert.equal(catalogue.postgateG2.executedRuntimeBodyChangesAfterActual06, false);
    assert.equal(catalogue.postgateG2.postgateTestsQualified, false);
    assert.equal(catalogue.acknowledgedClockDerivative.qualifiedActualSourceStage, 'stage06');
    assert.equal(catalogue.acknowledgedClockDerivative.testedRuntimeBodiesUnchangedInPostgate, true);
    assert.equal(catalogue.acknowledgedClockDerivative.noGradle57OrAPKOrNative83OrActivationAcceptance, true);
    assert.equal(catalogue.postgateG2.rootSDK06Qualification.sha256, 'c85bc378656723877525e8fb310e27be5dce82051467b2f311ec3f3a94763bde');
    assert.deepEqual(catalogue.postgateG2.rootSDK06Qualification, catalogue.acknowledgedClockDerivative.rootAcceptance);
    const notices = JSON.parse(sourceBytes('source-notice-inventory.json'));
    assert.equal(notices.original54BytesUnchanged, false);
    assert.equal(notices.producerFingerprint, catalogue.producerFingerprint);
    assert.equal(notices.historicalSdk16ProducerFingerprint, catalogue.currentCodeqlSourceDerivative.historicalProducerFingerprint);
    assert.equal(notices.currentScope.producerQualification, true); assert.equal(notices.original72StageImmutable, true);
    const gradle994 = catalogue.gradle994ReleaseDerivative;
    assert.equal(gradle994.completeProducerQualification, true);
    assert.equal(gradle994.currentProducerFingerprint, catalogue.producerFingerprint);
    assert.equal(gradle994.priorCodeqlProducerFingerprint, 'ee6c43eb9346c13c5196383c06ca81b2db092e0f60c66065937ff3950d5eac77');
    assert.equal(gradle994.officialGradleVersion, '9.9.4');
    assert.equal(gradle994.rootAcceptance.sha256, 'f91ac05e25f89b0ae4f9d13380ec18fbd378ee1cc77fdb8155aac2496230382b');
    const currentPolicy = sourceBytes('policy/finite-member-policy-gradle-9.9.4.json');
    assert.equal(sha(currentPolicy), gradle994.finitePolicy.sha256);
    assert.equal(currentPolicy.length, gradle994.finitePolicy.sizeBytes);
    assert.deepEqual(notices.gradle994ReleaseDerivative.rootAcceptance, gradle994.rootAcceptance);
    for (const row of notices.fullTexts) {
      const relative = row.name.slice('scripts/mobile/maintained-sdk-producer/'.length), bytes = sourceBytes(relative);
      assert.equal(bytes.length, row.sizeBytes); assert.equal(sha(bytes), row.sha256);
    }
    assert.equal(sha(sourceBytes('licenses/Apache-2.0.txt')), 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30');
    assert.equal(sha(sourceBytes('licenses/ProGuardCORE-9.1.1-Apache-2.0-LICENSE.txt')), 'a6cba85bc92e0cff7a450b1d873c0eaa2e9fc96bf472df0247a26bec77bf3ff9');
    assert.equal(sha(sourceBytes('java/NOTICE.md')), 'e0ae2fd3b4f9ffd384cb2777dcd0162de678f8ffd80440b55887d5858d1c8c14');
    const ticket = admitAndroidMaintainedSdk('sdk17-87a469311dbd90d4');
    assert.equal(ticket.executionAuthority, false);
    assert.throws(() => androidMaintainedSdkExecution(ticket), /ANDROID_SDK_SCOPED_LIFECYCLE_REQUIRED/);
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
    const sdkSource = fs.readFileSync(new URL('./android-maintained-sdk.mjs', import.meta.url), 'utf8');
    const constantsBegin = sdkSource.indexOf('const ANDROID_MAINTAINED_SDK = Object.freeze({');
    const constantsEnd = sdkSource.indexOf('\n});', constantsBegin) + 4;
    const initBegin = sdkSource.indexOf('function maintainedInit(repository) {');
    const initEnd = sdkSource.indexOf('/** Fixed read-only APK-purpose metadata;', initBegin);
    assert.ok(constantsBegin >= 0 && constantsEnd > constantsBegin && initEnd > initBegin);
    const renderInit = compileFunction(sdkSource.slice(constantsBegin, constantsEnd) + '\n'
      + sdkSource.slice(initBegin, initEnd) + '\nreturn maintainedInit;', ['Buffer'])(Buffer);
    const init = renderInit('/public/reviewed-sdk/maven').toString('utf8');
    const ids = /plugin\.requested\.id\.id in (\[[^\]]+\])/.exec(init);
    assert.ok(ids);
    const admittedIds = JSON.parse(ids[1].replaceAll("'", '"'));
    assert.deepEqual(admittedIds, ['org.jetbrains.kotlin.jvm', 'org.jetbrains.kotlin.android', 'org.jetbrains.kotlin.multiplatform', 'org.jetbrains.kotlin.kapt']);
    const versionGuard = /\n\s*if \(([^\n]+)\) throw new GradleException\('CASEOPS_EXACT_MAINTAINED_KOTLIN_PLUGIN'\)/.exec(init);
    assert.ok(versionGuard);
    // This emitted null/String predicate is also exercised in real Groovy;
    // source unit coverage keeps the canonical renderer on the same contract.
    const rejectsVersion = compileFunction('return (' + versionGuard[1] + ');', ['plugin']);
    assert.equal(rejectsVersion({ requested: { version: null } }), false);
    assert.equal(rejectsVersion({ requested: { version: '2.4.20' } }), false);
    for (const version of ['', '2.4.19', '2.4.21', '3.0.0'])
      assert.equal(rejectsVersion({ requested: { version } }), true);
    for (const id of ['org.jetbrains.kotlin.unknown', 'org.jetbrains.kotlin.jvm.extra', 'kotlin', 'com.android.application'])
      assert.equal(admittedIds.includes(id), false);
    assert.equal(init.split('plugin.useModule(').length, 2);
    assert.ok(init.includes("plugin.useModule('com.caseops.compat.kotlin:kotlin-gradle-plugin-caseops-guava33_8-r1:2.4.20')"));
    assert.ok(init.includes("if (dependency.requested.version != '2.4.20') throw new GradleException('CASEOPS_EXACT_MAINTAINED_KOTLIN_VERSION')"));
    assert.equal(init.split("withModule('com.android.tools.build:gradle')").length, 2);
    const agpParent = /if \((details\.id\.version == '[^']+')\) details\.allVariants/.exec(init);
    const agpEdge = /if \((dependency\.group == [^\n]+)\) \{\n      def version/.exec(init);
    const agpVersion = /if \((version\.requiredVersion != [^\n]+)\) throw new GradleException\('CASEOPS_EXACT_AGP_KOTLIN_EDGE'\)/.exec(init);
    const dependencyVersion = /if \((dependency\.requested\.version != [^\n]+)\) throw new GradleException\('CASEOPS_EXACT_MAINTAINED_KOTLIN_VERSION'\)/.exec(init);
    assert.ok(agpParent && agpEdge && agpVersion && dependencyVersion);
    const isAgpParent = compileFunction('return (' + agpParent[1] + ');', ['details']);
    const isAgpEdge = compileFunction('return (' + agpEdge[1] + ');', ['dependency']);
    const rejectsAgpVersion = compileFunction('return Boolean(' + agpVersion[1] + ');', ['version']);
    const rejectsDependency = compileFunction('return (' + dependencyVersion[1] + ');', ['dependency']);
    // Both published metadata formats have a requires-only runtime edge. The
    // exact emitted predicates must not admit another parent or rich selector.
    for (const format of ['pom-runtime', 'module-runtimeElements']) {
      const version = { requiredVersion: '2.2.10', strictVersion: '', preferredVersion: '', rejectedVersions: { empty: true }, branch: null };
      const edge = { group: 'org.jetbrains.kotlin', name: 'kotlin-gradle-plugin' };
      assert.equal(isAgpParent({ id: { version: '9.2.1' } }), true, format);
      assert.equal(isAgpEdge(edge), true, format);
      assert.equal(rejectsAgpVersion(version), false, format);
      assert.equal(rejectsDependency({ requested: { version: '2.2.10' } }), true, format);
      assert.equal(rejectsDependency({ requested: { version: '2.4.20' } }), false, format);
      for (const requiredVersion of [null, '', '2.2.+', '[2.2,2.5)', '2.2.11', '2.4.20'])
        assert.equal(rejectsAgpVersion({ ...version, requiredVersion }), true, format);
      for (const extra of [{ strictVersion: '2.2.10' }, { preferredVersion: '2.2.10' }, { rejectedVersions: { empty: false } }, { branch: 'review-unbound' }])
        assert.equal(rejectsAgpVersion({ ...version, ...extra }), true, format);
    }
    for (const version of ['9.2.0', '9.2.2', '9.+', '', null])
      assert.equal(isAgpParent({ id: { version } }), false);
    for (const edge of [{ group: 'org.jetbrains.kotlin', name: 'kotlin-compiler-embeddable' }, { group: 'org.jetbrains.kotlin', name: 'unknown-plugin' }, { group: 'other.group', name: 'kotlin-gradle-plugin' }])
      assert.equal(isAgpEdge(edge), false);
    assert.ok(init.includes("dependency.version { constraint -> constraint.require '2.4.20' }"));
    assert.ok(init.indexOf('normalizeAgp(settings.buildscript.dependencies)') < init.indexOf('substituteOwn(settings.buildscript.configurations)'));
    for (const handler of ['settings.buildscript.dependencies', 'project.buildscript.dependencies', 'project.dependencies'])
      assert.equal(init.split('normalizeAgp(' + handler + ')').length, 2);
    assert.ok(init.includes("content { includeGroup 'com.caseops.compat.kotlin' }"));
    const portalGuard = /if \(([^\n]+)\) settings\.pluginManagement\.repositories\.gradlePluginPortal\(\)/.exec(init);
    assert.ok(portalGuard);
    assert.equal(init.split('gradlePluginPortal()').length, 2);
    assert.ok(init.indexOf(portalGuard[0]) < init.indexOf('addOwn(settings.pluginManagement.repositories)'));
    const needsImplicitPortal = compileFunction('return (' + portalGuard[1] + ');', ['settings', 'File']);
    const settingsRoots = fs.mkdtempSync(path.join(os.tmpdir(), 'caseops-implicit-plugin-repositories-'));
    try {
      class SettingsFile {
        constructor(directory, name) {
          assert.ok(['settings.gradle', 'settings.gradle.kts'].includes(name));
          this.file = path.join(directory, name);
        }
        exists() { return fs.existsSync(this.file); }
      }
      for (const groovy of [false, true]) for (const kotlin of [false, true]) for (const configured of [false, true]) {
        const directory = path.join(settingsRoots, [groovy, kotlin, configured].map(Number).join('-'));
        fs.mkdirSync(directory);
        if (groovy) fs.writeFileSync(path.join(directory, 'settings.gradle'), '// Explicit settings policy.\n');
        if (kotlin) fs.writeFileSync(path.join(directory, 'settings.gradle.kts'), '// Explicit settings policy.\n');
        const repositories = { empty: !configured };
        assert.equal(needsImplicitPortal({ settingsDir: directory, pluginManagement: { repositories } }, SettingsFile),
          !groovy && !kotlin && !configured);
        assert.deepEqual(repositories, { empty: !configured });
      }
    } finally { fs.rmSync(settingsRoots, { recursive: true, force: true }); }
    const snapshot = fs.readFileSync(new URL('./source-snapshot.mjs', import.meta.url), 'utf8');
    const copies = fs.readFileSync(new URL('./build-android-local-acceptance.test.mjs', import.meta.url), 'utf8');
    for (const name of ['android-maintained-sdk.mjs', 'android-maintained-sdk.test.mjs', 'android-maintained-sdk-generations.json', 'android-maintained-sdk-owner.py', 'android-maintained-sdk.gradle', 'android-maintained-sdk-supervisor.mjs', 'verify-maintained-sdk-cleanup.py', 'maintained-sdk-producer']) {
      assert.ok(snapshot.includes('scripts/mobile/' + name)); assert.ok(copies.includes('scripts/mobile/' + name));
    }
    const wrapper = fs.readFileSync(new URL('./build-android-local-acceptance.sh', import.meta.url), 'utf8');
    assert.ok(wrapper.includes('CASEOPS_ANDROID_MAINTAINED_SDK_LEASE_REF:?'));
    assert.ok(wrapper.includes('gradle-9.9.4-bin.zip')); assert.ok(wrapper.includes('b2e9488498a2495d12f499d55c9a16fc48b1961ef051d384e13276e333de9f9b'));
    assert.ok(!wrapper.includes('gradlew.original'));
  }
  finally { if (old === undefined) delete process.env.CASEOPS_ANDROID_MAINTAINED_SDK_GENERATION; else process.env.CASEOPS_ANDROID_MAINTAINED_SDK_GENERATION = old; }
});
test('SDK maintained launcher completes one owned child and propagates its exit status', {
  skip: process.platform === 'win32' ? 'Inherited POSIX descriptor ownership and permission semantics are required' : false,
}, () => { assertMaintainedChildCliEntry(); });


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
    between('function leaseMeter(', 'function retainDirectory('), between('function heldFrames(', 'function errorKind('), between('function errorKind(', 'function closeLease('),
    between('function closeLease(', 'async function withLease('), between('function jsonReference(', 'function compileBodyError('),
    between('function fixedChannel(', 'function supervisorStartupRole('),
    between('function supervisorStartupRole(', 'async function runCanonicalMaintainedCompile('),
    between('async function runCanonicalMaintainedCompile(', '/** Fixed finite public-API init;')].join('\n');
  return compileFunction(selected + '\nreturn {leaseMeter,heldFrames,globalTreeFrames,preflightOwnerControl,supervisorStartupRole,fixedChannel,ownerClockBridge,ownerCleanupClock,runCanonicalMaintainedCompile};',
    ['fs','assert','path','createHash','performance','ANDROID_SDK_LEASE_SCOPE','SUPERVISOR_ROLE','SOURCE_ROOT','process','spawn'])(
    fixtureFs, assert, path, createHash, performance, ANDROID_SDK_LEASE_SCOPE, role, '/PUBLIC_FIXTURE_SOURCE_NEVER_DISPATCHED', process, fixtureSpawn);
}
test('SDK owner channel pre-admits config and responses within the original input ledger', async () => {
  const helpers = actualBridgeHelpers(fs, null), expected = 3 * 1048576 + 131072 + 16384;
  // These clocks deliberately have different native epochs. The CLOCK sample
  // is bracketed after CONFIG; no shared-epoch assertion can admit this case.
  const before = 139516779510083n, after = before + 20000000n, python = 130813625525166n;
  const work = before + 20000000000n, hard = work + 30000000000n;
  const ack = { kind: 'caseops-maintained-owner-clock-v1', domain: 'PYTHON_MONOTONIC_NS', nodeBeforeNs: String(before), pythonAnchorNs: String(python) };
  assert.equal(before <= python && python <= after, false);
  const bridge = helpers.ownerClockBridge(ack, before, after, work, hard);
  assert.equal(bridge.pythonWorkEndNs, python + work - after); assert.equal(bridge.pythonHardEndNs - bridge.pythonWorkEndNs, 30000000000n);
  for (const sampleNode of [before, after]) assert.ok(sampleNode + bridge.pythonWorkEndNs - python <= work);
  for (const bad of [{ ...ack, kind: 'duplicate-or-wrong' }, { ...ack, domain: 'NODE_HRTIME_NS' }, { ...ack, nodeBeforeNs: String(before + 1n) },
    { ...ack, pythonAnchorNs: '-1' }, { ...ack, pythonAnchorNs: true }, { ...ack, extra: true }]) assert.throws(() => helpers.ownerClockBridge(bad, before, after, work, hard));
  for (const [b, a, w, h] of [[after, before, work, hard], [before, work, work, hard], [before, hard, work, hard], [before, after, work, hard + 1n], [false, after, work, hard]])
    assert.throws(() => helpers.ownerClockBridge(ack, b, a, w, h));
  assert.equal(helpers.ownerCleanupClock(bridge, String(python + 1n)), before + 1n);
  assert.equal(helpers.ownerCleanupClock(bridge, String(python + hard - before + 1n)), hard);
  assert.throws(() => helpers.ownerCleanupClock(bridge, String(python - 1n)));
  assert.throws(() => helpers.ownerCleanupClock(bridge, '1.5'));
  const kinds = ['caseops-maintained-owner-ready-v1', 'caseops-maintained-owner-clock-v1', 'caseops-maintained-owner-result-v1'];
  for (const mode of ['positive', 'duplicate', 'lost', 'unknown', 'trailing']) {
    const child = new EventEmitter(); child.stdout = new EventEmitter(); child.stdin = { write() {} };
    const channel = helpers.fixedChannel(child, process.hrtime.bigint() + 1000000000n);
    for (let index = 0; index < 3; index++) {
      if (mode === 'lost' && index === 1) break;
      const kind = mode === 'unknown' && index === 0 ? 'wrong' : mode === 'duplicate' && index === 2 ? kinds[1] : kinds[index];
      child.stdout.emit('data', Buffer.from(JSON.stringify({ kind }) + '\n'));
    }
    if (mode === 'positive' || mode === 'trailing') {
      for (const kind of kinds) assert.equal((await channel.next(kind)).kind, kind);
      if (mode === 'trailing') child.stdout.emit('data', Buffer.from(JSON.stringify({ kind: kinds[2] }) + '\n'));
      child.emit('close');
      if (mode === 'positive') channel.assertFinal(); else assert.throws(() => channel.assertFinal());
    } else { child.emit('close'); await assert.rejects(channel.next(kinds[0])); assert.throws(() => channel.assertFinal()); }
  }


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
