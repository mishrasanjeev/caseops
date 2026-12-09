import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { executeStorePackaging, pendingStoreExecution, admitTools, GATES, storeGatesFor,
  executeAndroidQualification, pendingAndroidQualification, androidQualificationGates, consumeAndroidMaintainedStoreBundle, storeHostClockGo } from './store-packaging-execution.mjs';
import crypto from 'node:crypto';
import { syncBuiltinESMExports } from 'node:module';
import { digest, gitSource } from './store-packaging-inputs.mjs';

const repo = path.resolve(fileURLToPath(new URL('../../', import.meta.url)));
test('store transport transfers only the remaining original duration across independent monotonic clocks', () => {
  const pid = 2233, sourceSha256 = 'a'.repeat(64), anchorNs = '800000000000000', now = 120000000000000n;
  const ready = { kind: 'caseops-store-host-ready-v1', domain: 'PYTHON_MONOTONIC_NS', pid, anchorNs, sourceSha256 };
  const raw = value => Buffer.from(JSON.stringify(value) + '\n'), request = { publicSyntheticRequest: true };
  for (const duration of [1n, 1800000000000n]) {
    const value = storeHostClockGo(raw(ready), pid, sourceSha256, now + duration, now, request);
    assert.equal(value.pythonWorkEndNs, BigInt(anchorNs) + duration);
    assert.deepEqual(JSON.parse(value.go), { kind: 'caseops-store-host-go-v1', domain: 'DURATION_NS', pid,
      anchorNs, sourceSha256, remainingNs: String(duration), request });
  }
  for (const change of [{ pid: pid + 1 }, { sourceSha256: 'b'.repeat(64) }, { domain: 'NODE_HRTIME_NS' },
    { kind: 'wrong' }, { anchorNs: '0' }, { anchorNs: true }, { extra: true }])
    assert.throws(() => storeHostClockGo(raw({ ...ready, ...change }), pid, sourceSha256, now + 1n, now, request));
  for (const [work, observation] of [[now, now], [now - 1n, now], [now + 1800000000001n, now], [false, now]])
    assert.throws(() => storeHostClockGo(raw(ready), pid, sourceSha256, work, observation, request), /STORE_HOST_ORIGINAL_WORK_END/);
  for (const bad of [Buffer.from(JSON.stringify(ready)), Buffer.concat([raw(ready), raw(ready)]), Buffer.from(' '.repeat(2049))])
    assert.throws(() => storeHostClockGo(bad, pid, sourceSha256, now + 1n, now, request));
});
function fixture(t, { androidOnly = false, reservationDirectory } = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'caseops-store-execution-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, 'source'), outputs = path.join(base, 'outputs');
  const reservations = reservationDirectory ?? path.join(base, 'reservations');
  for (const p of [root, outputs]) fs.mkdirSync(p, { mode: 0o700 });
  if (!reservationDirectory) fs.mkdirSync(reservations, { mode: 0o700 });
  const save = (name, value) => { const file = path.join(base, name), bytes = Buffer.from(typeof value === 'string' ? value : JSON.stringify(value));
    fs.writeFileSync(file, bytes, { flag: 'wx', mode: 0o600 }); return { path: file, sha256: digest(bytes) }; };
  const source = { sourceSha: '1'.repeat(40), tree: '2'.repeat(40), fullSourceFingerprint: digest('full source'), files: [] };
  const sourceContract = { sourceSha: source.sourceSha, sourceFingerprint: digest('mobile source'), inputFileCount: 100 };
  const config = { schemaVersion: 1, kind: 'caseops-native-links', syntheticDataOnly: true, redirectUri: 'https://auth.contract-fixture.org/native/oauth/callback',
    ...(androidOnly ? {} : { ios: { bundleIdentifier: 'org.contract.storeapp', applicationIdentifierPrefix: 'PREF123456' } }),
    android: { packageName: 'org.contract.storeapp', signingCertificateSha256: [digest('app-signing')] } };
  const nativeLinks = save('links.json', config), identities = { iosBundleIdentifier: config.ios?.bundleIdentifier ?? null, androidPackageName: config.android.packageName };
  const privacyPolicy = save('privacy-policy.json', { schemaVersion: 1, kind: 'caseops-mobile-privacy-policy', nativeLinkConfigSha256: nativeLinks.sha256,
    url: 'https://auth.contract-fixture.org/app-privacy', version: 'synthetic-contract-only' });
  const credentialInput = { path: path.join(base, 'synthetic-passwords.json') };
  if (!androidOnly) fs.writeFileSync(credentialInput.path, JSON.stringify({ storePassword: 'synthetic-only', keyPassword: 'synthetic-only' }), { flag: 'wx', mode: 0o600 });
  const baseline = save('baseline.json', { schemaVersion: 1, kind: 'caseops-declared-store-build-baseline', syntheticDataOnly: true, identities,
    marketingVersion: '0.9.0', iosBuildNumber: '0', androidVersionCode: 0, scope: 'operator-declared-not-store-verified' });
  const storeBuild = save('build.json', { schemaVersion: 1, kind: 'caseops-store-build', syntheticDataOnly: true, nativeLinkConfigSha256: nativeLinks.sha256,
    identities, version: '1.0.0', iosBuildNumber: '1', androidVersionCode: 1, baseline });
  const gateValue = { schemaVersion: 2, kind: 'caseops-reviewed-store-gates', platform: null, sourceSha: source.sourceSha, tree: source.tree,
    sourceFingerprint: sourceContract.sourceFingerprint, inputFileCount: 100, reviewedAt: new Date().toISOString(), reservationDirectory: reservations,
    inputBindings: null, results: Object.fromEntries(GATES.map(name => [name, 'passed'])), evidence: GATES.map((name, i) => save('evidence-' + i + '.json', { kind: 'SYNTHETIC_GATE_ONLY', name })) };
  const historyValue = { kind: 'caseops-reviewed-actual-store-history', identities, observedAt: new Date().toISOString(),
    iosBuildNumber: '0', androidVersionCode: 0, evidence: [save('history-evidence.json', { synthetic: true })] };
  const history = save('history.json', historyValue);
  const iosNames = ['node', 'python', 'git', 'ruby', 'curl', 'pod', 'xcodebuild', 'codesign', 'security', 'xcrun'];
  const names = [...iosNames, 'java', 'keytool', 'jarsigner', 'bundletool', 'aapt2'];
  const allTools = Object.fromEntries(names.map(name => { const ref = save(name + '-tool', 'SYNTHETIC_TOOL'); fs.chmodSync(ref.path, 0o700);
    return [name, { ...ref, sizeBytes: 14, version: ({ node: '24.22.3', python: '3.13.17', ruby: '4.0.9', curl: '8.7.1', pod: '1.17.0' })[name] || 'fixture-pinned', ownerUid: process.getuid?.() || 0 }]; }));
  const hostRef = save('synthetic-ios-host-policy.json', { syntheticContractOnly: true });
  const runtimeRef = save('runtime-public.txt', 'PUBLIC_RUNTIME');
  const generatedValue = platform => (platform === 'ios' ? [['Podfile', 'PUBLIC SYNTHETIC PODFILE']]
    : [['gradlew', '#!/bin/sh\n'], ['gradle/wrapper/gradle-wrapper.jar', 'PUBLIC WRAPPER JAR'], ['gradle/wrapper/gradle-wrapper.properties', 'distributionUrl=synthetic-offline\n']])
    .map(([name, body]) => ({ path: name, sha256: digest(body), sizeBytes: Buffer.byteLength(body) }));
  const toolsValue = platform => ({ schemaVersion: 1, kind: 'caseops-local-store-tools', hostPlatform: 'darwin',
    entries: Object.fromEntries((platform === 'ios' ? iosNames : ['node', 'python', 'git', 'java', 'keytool', 'jarsigner', 'bundletool']).map(n => [n, allTools[n]])),
    runtimeInputs: [{ ...runtimeRef, sizeBytes: 14 }], generatedInputs: generatedValue(platform),
    iosHostPolicy: platform === 'ios' ? { ...hostRef, sizeBytes: fs.statSync(hostRef.path).size } : null });
  for (const name of ['BUILD_TOOL_NOTICES.txt', 'CAMERA_NOTICES.txt', 'src/viewer/generated/LICENSES.txt']) {
    const p = path.join(root, 'apps/mobile', name); fs.mkdirSync(path.dirname(p), { recursive: true, mode: 0o700 }); fs.writeFileSync(p, 'PUBLIC SYNTHETIC NOTICE');
  }
  for (const name of ['store-packaging-host.py', 'store_process_owner.py', 'StoreJarVerifier.java']) {
    const p = path.join(root, 'scripts/mobile', name); fs.mkdirSync(path.dirname(p), { recursive: true, mode: 0o700 });
    const bytes = fs.readFileSync(path.join(repo, 'scripts/mobile', name)); fs.writeFileSync(p, bytes, { mode: 0o600 });
    source.files.push({ path: 'scripts/mobile/' + name, sha256: digest(bytes) });
  }
  let sequence = 0, signingReads = 0, sourceReads = 0; const calls = [];
  const make = (platform = 'ios') => {
    const n = ++sequence, s = platform === 'ios'
      ? { teamId: 'TEAM123456', applicationIdentifierPrefix: 'PREF123456', certificateSha1: 'a'.repeat(40), certificateSha256: 'b'.repeat(64),
        provisioningProfileUuid: '019b85b0-50bd-4c77-aa22-3da2e5009fe1', provisioningProfileEvidence: { path: path.join(base, 'NEVER_READ_PROFILE'), sha256: digest('absent') },
        developerDirectory: '/Applications/Synthetic-Xcode.app/Contents/Developer', podfileLockEvidence: save('pod-lock-' + n, 'PUBLIC SYNTHETIC LOCK') }
      : { uploadKeystoreEvidence: { path: path.join(base, 'NEVER_READ_KEYSTORE'), sha256: digest('absent') }, uploadKeyAlias: 'synthetic-upload',
        uploadCertificateSha256: digest('upload'), appSigningCertificateSha256: config.android.signingCertificateSha256[0],
        androidSdkRoot: '/synthetic/sdk', javaHome: '/synthetic/java21', java17Home: '/synthetic/java17', gradleUserHome: '/synthetic/gradle' };
    const recipe = { schemaVersion: 1, kind: 'caseops-store-packaging-request', preparedOnly: true, syntheticDataOnly: true, platform,
      source: sourceContract, nativeLinks, storeBuild, apiOrigin: 'https://api.contract-fixture.org', webOrigin: 'https://auth.contract-fixture.org', signing: s };
    const toolsRef = save('tools-' + n + '.json', toolsValue(platform));
    gateValue.platform = platform;
    gateValue.results = Object.fromEntries(storeGatesFor(platform).map(name => [name, 'passed']));
    gateValue.inputBindings = { toolsSha256: toolsRef.sha256, nativeLinkConfigSha256: nativeLinks.sha256, storeBuildSha256: storeBuild.sha256,
      privacyPolicySha256: privacyPolicy.sha256, signingPublicInputs: s, architecture: pendingStoreExecution(platform).architecture };
    const boundGates = save('bound-gates-' + n + '.json', structuredClone(gateValue));
    const q = { ...pendingStoreExecution(platform), readyForLocalBuild: true, syntheticDataOnly: true, recipe: save('recipe-' + n + '.json', recipe),
      sourceTree: source.tree, gates: boundGates, tools: toolsRef, storeHistory: history,
      reservationDirectory: reservations, outputDirectory: path.join(outputs, 'attempt-' + n), signingSecrets: platform === 'android' ? credentialInput : null, privacyPolicy };
    return { q, recipe, ref: () => save('execute-' + sequence + '-' + Math.random().toString(16).slice(2) + '.json', q) };
  };
  const answer = (status = 0, stderr = '') => ({ exitCode: status, timedOut: false, outputExceeded: false, failureClass: null,
    streamCleanupComplete: true, cleanup: { complete: true, signals: [] }, stdout: { bytes: 0, sha256: digest(''), base64: '' },
    stderr: { bytes: Buffer.byteLength(stderr), sha256: digest(stderr), base64: Buffer.from(stderr).toString('base64') } });
  const adapter = {
    iosHost: {
      admit: async () => ({ tools: allTools, paths: { home: path.join(base, 'synthetic-isolated-home') }, deadlineEpochMs: Date.now() + 3600000 }),
      compose: async (_ref, role, args, { environment }) => ({ executable: role === 'pod' ? allTools.ruby.path : undefined,
        args: role === 'pod' ? ['/SYNTHETIC/pod-script', ...args] : [...args], bundle: null,
        environment: { ...environment, HOME: path.join(base, 'synthetic-isolated-home'),
          ...(role === 'node' ? { SSL_CERT_FILE: '/SYNTHETIC/node144' } : role === 'pod' ? { SSL_CERT_FILE: '/SYNTHETIC/ruby188', GEM_HOME: '/SYNTHETIC/gems' } : {}) } }),
    },
    privacyPolicy: (value, sha256) => ({ url: value.url, version: value.version, sha256 }),
    source: () => { sourceReads++; return structuredClone(source); },
    signingAdmission: async () => { signingReads++; },
    command: async command => {
      calls.push(command);
      if (command.args.includes('prebuild')) {
        const dir = path.join(root, 'apps/mobile', command.args[command.args.indexOf('--platform') + 1]); fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        const entries = dir.endsWith('android') ? [['gradlew', '#!/bin/sh\n'], ['gradle/wrapper/gradle-wrapper.jar', 'PUBLIC WRAPPER JAR'],
          ['gradle/wrapper/gradle-wrapper.properties', 'distributionUrl=synthetic-offline\n']] : [['Podfile', 'PUBLIC SYNTHETIC PODFILE']];
        for (const [name, body] of entries) { const file = path.join(dir, name); fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 }); fs.writeFileSync(file, body, { mode: 0o700 }); }
      }
      if (command.role === 'embed') {
        const bytes = fs.readFileSync(command.args[command.args.length - 2]); const result = answer();
        const text = JSON.stringify({ embedded: true, sha256: digest(bytes) }); result.stdout = { bytes: Buffer.byteLength(text), sha256: digest(text), base64: Buffer.from(text).toString('base64') }; return result;
      }
      if (command.args.includes('-exportArchive')) { const exportDir = path.join(command.cwd, '../..'); void exportDir;
        const directory = command.args[command.args.indexOf('-exportPath') + 1]; fs.mkdirSync(directory, { recursive: true, mode: 0o700 }); fs.writeFileSync(path.join(directory, 'CaseOps.ipa'), 'SYNTHETIC_COMPILER_OUTPUT'); }
      if (command.args[0] === ':app:bundleRelease') { const directory = path.join(command.cwd, 'app/build/outputs/bundle/release'); fs.mkdirSync(directory, { recursive: true, mode: 0o700 }); fs.writeFileSync(path.join(directory, 'app-release.aab'), 'SYNTHETIC_COMPILER_OUTPUT'); }
      return answer(0, 'SYNTHETIC_SUCCESS_ON_STDERR');
    },
    postflight: async () => ({ distributionSigningVerified: true, syntheticObservation: true }),
  };
  return { base, root, save, make, adapter, answer, calls, reservations, source, gateValue, historyValue, allTools,
    reads: () => ({ signingReads, sourceReads }) };
}
function maintainedStoreFixture(f, attempt) {
  const tools = JSON.parse(fs.readFileSync(attempt.q.tools.path)); tools.entries.python.version = '3.13.18';
  const user = f.save('store-public-npm-user', '; CaseOps isolated public npm configuration.\n');
  const global = f.save('store-public-npm-global', '; CaseOps isolated public npm configuration.\n');
  const policy = f.save('store-public-host-policy', { synthetic: true });
  tools.androidMaintainedSdk = { kind: 'caseops-android-maintained-store-v1', generationId: 'sdk16-434edefae20da6e1',
    hostPolicy: { ...policy, sizeBytes: fs.statSync(policy.path).size },
    npmUserConfig: { ...user, sizeBytes: fs.statSync(user.path).size }, npmGlobalConfig: { ...global, sizeBytes: fs.statSync(global.path).size } };
  attempt.q.tools = f.save('store-maintained-tools', tools);
  const gates = JSON.parse(fs.readFileSync(attempt.q.gates.path)); gates.inputBindings.toolsSha256 = attempt.q.tools.sha256;
  attempt.q.gates = f.save('store-maintained-gates', gates);
  const events = [], host = Object.freeze({ syntheticHost: true });
  f.adapter.androidMaintainedSdk = {
    admit: async () => { events.push('public-host-admitted'); return host; },
    compose: (_host, command, environment) => ({ args: command.args, environment, pythonFlags: [] }),
    close: async () => { events.push('host-closed'); return { closed: true, closedDescriptors: 641, reconciled: true, before: { complete: true, entries: 1846 }, after: { complete: true, entries: 1846 } }; },
    bundle: async capability => {
      events.push('bundle-capability'); assert.equal(f.reads().signingReads, 1);
      const value = consumeAndroidMaintainedStoreBundle(capability);
      assert.throws(() => consumeAndroidMaintainedStoreBundle(capability), /STORE_PRIVATE_ANDROID_BUNDLE_CAPABILITY/);
      assert.ok(['android-store', 'android-qualification'].includes(value.purpose));
      assert.equal(value.sourceSha, f.source.sourceSha); assert.equal(value.args[1], ':app:bundleRelease');
      assert.ok(value.args.includes('--offline') && value.args.includes('-Pandroid.builder.sdkDownload=false'));
      assert.equal(value.args[value.args.indexOf('-I') + 1], path.join(attempt.q.outputDirectory, 'store-signing.init.gradle'));
      await value.execute({ env: {}, executionArgs: value.args, executable: path.join(f.root, 'apps/mobile/android/gradlew'), executableSha256: tools.generatedInputs[0].sha256 });
      assert.equal(value.cleanup().complete, true);
      return { receipt: { kind: 'SYNTHETIC_SDK_LEASE_NOT_NATIVE_ACCEPTANCE', completed: true } };
    },
  };
  return { events, tools };
}

test('Android store bundle uses a private one-use capability after signing and preserves protected postflight', async t => {
  const f = fixture(t), attempt = f.make('android'), { events } = maintainedStoreFixture(f, attempt);
  const result = await executeStorePackaging(attempt.ref(), { root: f.root, adapter: f.adapter });
  assert.equal(result.observed, true, JSON.stringify(result.originalFailure)); assert.equal(result.contractOnly, true);
  assert.equal(result.maintainedSdk.completed, true); assert.equal(result.androidRuntime.complete, true);
  assert.deepEqual(events, ['public-host-admitted', 'bundle-capability', 'host-closed']);
  assert.ok(result.phases.every(phase => phase.status === 'passed')); assert.equal(result.uploaded, false);
});
test('Android store SDK capability remains unavailable when a required gate or signing admission fails', async t => {
  const denied = fixture(t), first = denied.make('android'), firstScope = maintainedStoreFixture(denied, first);
  const bad = JSON.parse(fs.readFileSync(first.q.gates.path)); bad.results.codeqlAlertVerdict = 'failed'; first.q.gates = denied.save('failed-sdk-gate', bad);
  await assert.rejects(executeStorePackaging(first.ref(), { root: denied.root, adapter: denied.adapter }), /STORE_REQUIRED_GATE_FAILED/);
  assert.deepEqual(firstScope.events, []); assert.equal(denied.reads().signingReads, 0); assert.deepEqual(fs.readdirSync(denied.reservations), []);
  const stopped = fixture(t), second = stopped.make('android'), secondScope = maintainedStoreFixture(stopped, second);
  stopped.adapter.signingAdmission = async () => { throw Error('STORE_SIGNER_REFUSED'); };
  const result = await executeStorePackaging(second.ref(), { root: stopped.root, adapter: stopped.adapter });
  assert.equal(result.observed, false); assert.equal(result.originalFailure.code, 'STORE_SIGNER_REFUSED');
  assert.deepEqual(secondScope.events, ['public-host-admitted', 'host-closed']);
  assert.equal(result.phases.find(phase => phase.name === 'artifact-postflight').status, 'unreached');
});
test('new CLI defaults to unarmed preparation and unknown modes never read a supplied input', () => {
  const normal = spawnSync(process.execPath, ['scripts/mobile/run-store-packaging.mjs'], { cwd: repo, encoding: 'utf8', timeout: 5000 });
  assert.equal(normal.status, 0); assert.equal(JSON.parse(normal.stdout).executionEnabled, false);
  const invalid = spawnSync(process.execPath, ['scripts/mobile/run-store-packaging.mjs', '--run', 'SYNTHETIC_PRIVATE_MARKER'], { cwd: repo, encoding: 'utf8', timeout: 5000 });
  assert.equal(invalid.status, 1); assert.equal(invalid.stdout, ''); assert.equal(invalid.stderr.trim(), 'STORE_LOCAL_PACKAGING_REFUSED');
});
test('complete synthetic iOS command graph is contractOnly and cannot certify distribution signing', async t => {
  const f = fixture(t), a = f.make(); const result = await executeStorePackaging(a.ref(), { root: f.root, adapter: f.adapter });
  assert.equal(result.observed, true, JSON.stringify(result.originalFailure)); assert.equal(result.contractOnly, true); assert.equal(result.distributionSigningVerified, false);
  assert.equal(result.storeAcceptance, false); assert.equal(result.uploaded, false); assert.deepEqual(result.phases.map(p => p.status), ['passed', 'passed', 'passed', 'passed', 'passed']);
  assert.deepEqual(f.reads(), { signingReads: 1, sourceReads: 2 }); assert.equal(f.calls.length, 6);
});
function qualificationFixture(f) {
  const a = f.make('android');
  a.q.kind = pendingAndroidQualification().kind;
  const gates = JSON.parse(fs.readFileSync(a.q.gates.path));
  const tools = JSON.parse(fs.readFileSync(a.q.tools.path)); tools.entries.aapt2 = f.allTools.aapt2;
  a.q.tools = f.save('qualification-tools.json', tools); gates.inputBindings.toolsSha256 = a.q.tools.sha256;
  gates.kind = 'caseops-reviewed-qualification-gates';
  gates.results = Object.fromEntries(androidQualificationGates().map(name => [name, 'passed']));
  a.q.gates = f.save('qualification-gates.json', gates);
  f.adapter.qualificationApk = async ({ aab, tools: pinned }) => {
    assert.equal(pinned.aapt2.sha256, f.allTools.aapt2.sha256); assert.ok(aab.path.endsWith('CaseOps.aab'));
    return { artifact: f.save('synthetic-qualified.apk', 'SYNTHETIC_APK'), submissionAllowed: false, installedAcceptance: false };
  };
  return a;
}
test('qualification requires fourteen shared gates and stays explicitly non-submittable', async t => {
  const f = fixture(t), a = qualificationFixture(f);
  assert.equal(androidQualificationGates().length, 14);
  assert.equal(storeGatesFor('android').length, 15);
  const result = await executeAndroidQualification(a.ref(), { root: f.root, adapter: f.adapter });
  assert.equal(result.observed, true, JSON.stringify(result.originalFailure));
  assert.equal(result.kind, 'caseops-android-qualification-result');
  assert.equal(result.qualificationOnly, true); assert.equal(result.submissionAllowed, false);
  assert.equal(result.storeAcceptance, false); assert.equal(result.uploaded, false);
  const embedded = JSON.parse(fs.readFileSync(path.join(a.q.outputDirectory, 'artifact-attestation.json')));
  assert.equal(embedded.qualificationOnly, true); assert.equal(embedded.nativeAcceptanceClaimed, false);
  assert.equal(embedded.submissionAuthorization, 'separate-artifact-bound-promotion-required');
});
test('qualification request and fourteen-gate evidence cannot enter final packaging', async t => {
  for (const replaceKind of [false, true]) {
    const f = fixture(t), a = qualificationFixture(f);
    if (replaceKind) a.q.kind = pendingStoreExecution('android').kind;
    await assert.rejects(executeStorePackaging(a.ref(), { root: f.root, adapter: f.adapter }));
    assert.equal(f.reads().signingReads, 0); assert.equal(f.calls.length, 0);
  }
});
test('every shared qualification failure refuses before any signing or build', async t => {
  for (const name of androidQualificationGates()) {
    const f = fixture(t), a = qualificationFixture(f);
    const gates = JSON.parse(fs.readFileSync(a.q.gates.path)); gates.results[name] = 'failed';
    a.q.gates = f.save('failed-' + name + '.json', gates);
    await assert.rejects(executeAndroidQualification(a.ref(), { root: f.root, adapter: f.adapter }), /STORE_REQUIRED_GATE_FAILED/);
    assert.equal(f.reads().signingReads, 0); assert.equal(f.calls.length, 0);
  }
});
test('qualification never accepts a fabricated native pass or an iOS request', async t => {
  const f = fixture(t), a = qualificationFixture(f);
  const gates = JSON.parse(fs.readFileSync(a.q.gates.path)); gates.results.nativeAndroid = 'passed';
  a.q.gates = f.save('fabricated-native.json', gates);
  await assert.rejects(executeAndroidQualification(a.ref(), { root: f.root, adapter: f.adapter }), /STORE_COMPLETE_GATE_INVENTORY_REQUIRED/);
  const b = f.make('ios'); b.q.kind = pendingAndroidQualification().kind;
  await assert.rejects(executeAndroidQualification(b.ref(), { root: f.root, adapter: f.adapter }), /STORE_QUALIFICATION_ANDROID_ONLY/);
  assert.equal(f.reads().signingReads, 0); assert.equal(f.calls.length, 0);
});
test('the same approved build batch serves both platforms but each platform can dispatch only once', async t => {
  const f = fixture(t), a = f.make('ios'); const first = await executeStorePackaging(a.ref(), { root: f.root, adapter: f.adapter }); assert.equal(first.observed, true);
  const b = f.make('android'); const second = await executeStorePackaging(b.ref(), { root: f.root, adapter: f.adapter }); assert.equal(second.observed, true, JSON.stringify(second.originalFailure));
  assert.equal(fs.readdirSync(f.reservations).length, 6);
  const batches = fs.readdirSync(f.reservations).filter(name => name.startsWith('batch-'));
  assert.equal(batches.length, 2);
  assert.deepEqual(batches.map(name => JSON.parse(fs.readFileSync(path.join(f.reservations,name))).records.map(row => row.platform)).sort(), [['android'],['ios']]);
  // A fresh public native projection can never reset the retained number/claim
  // ledger. Only this synthetic generated project is removed to reach that fence.
  fs.rmSync(path.join(f.root, 'apps/mobile/ios'), { recursive: true });
  const c = f.make('ios'), before = f.calls.length, readBefore = f.reads().signingReads;
  const replay = await executeStorePackaging(c.ref(), { root: f.root, adapter: f.adapter }); assert.equal(replay.observed, false);
  assert.equal(f.calls.length, before); assert.equal(f.reads().signingReads, readBefore); assert.equal(replay.phases[0].status, 'failed');
});
test('Android-only execution reserves only its real identity and retains a failed attempt across replays', async t => {
  const f = fixture(t, { androidOnly: true });
  f.adapter.command = async command => {
    f.calls.push(command);
    return f.answer(23);
  };
  const a = f.make('android');
  assert.equal(fs.existsSync(a.q.signingSecrets.path), false);
  const first = await executeStorePackaging(a.ref(), { root: f.root, adapter: f.adapter });
  assert.equal(first.phases[0].status, 'passed', JSON.stringify(first.originalFailure));
  assert.equal(first.originalFailure.code, 'STORE_COMMAND_FAILED');
  assert.equal(first.commands[0].exitCode, 23);
  assert.equal(first.observed, false);
  assert.equal(first.distributionSigningVerified, false);
  assert.equal(f.reads().signingReads, 0);
  assert.equal(f.calls.length, 1);
  assert.ok(f.calls[0].args.includes('scripts/mobile/prepare-viewer-assets.mjs'));

  const readReservations = () => new Map(fs.readdirSync(f.reservations).map(name => [
    name, fs.readFileSync(path.join(f.reservations, name)),
  ]));
  const retained = readReservations();
  const batchName = [...retained.keys()].find(name => name.startsWith('batch-'));
  const batch = JSON.parse(retained.get(batchName)).batch;
  const record = { platform: 'android', appId: 'org.contract.storeapp', value: '1' };
  const counterName = digest(JSON.stringify([record.platform, record.appId])) + '-android-1.json';
  const claimName = 'execution-' + batch + '-android.claim';
  assert.deepEqual([...retained.keys()].sort(), [counterName, batchName, claimName].sort());
  assert.deepEqual(JSON.parse(retained.get(counterName)), { requestSha256: batch, platform: 'android', value: '1' });
  assert.deepEqual(JSON.parse(retained.get(batchName)), { kind: 'caseops-store-number-batch', batch, records: [record] });
  assert.deepEqual(JSON.parse(retained.get(claimName)), { batch, platform: 'android' });
  if (process.platform !== 'win32') {
    for (const name of retained.keys()) {
      assert.equal(fs.statSync(path.join(f.reservations, name)).mode & 0o777, 0o600);
    }
  }

  const b = f.make('android');
  const replay = await executeStorePackaging(b.ref(), { root: f.root, adapter: f.adapter });
  assert.equal(replay.observed, false);
  assert.equal(replay.phases[0].status, 'failed');
  assert.equal(replay.commands.length, 0);
  assert.equal(f.reads().signingReads, 0);
  assert.deepEqual(readReservations(), retained);

  const joint = fixture(t, { reservationDirectory: f.reservations });
  const c = joint.make('android');
  const collision = await executeStorePackaging(c.ref(), { root: joint.root, adapter: joint.adapter });
  assert.equal(collision.originalFailure.code, 'STORE_PARTIAL_RESERVATION_REFUSED');
  assert.equal(joint.calls.length, 0);
  assert.equal(joint.reads().signingReads, 0);
  assert.deepEqual(readReservations(), retained);
});
test('a failed required gate refuses before reservation output or signing reads', async t => {
  const f = fixture(t), a = f.make(); a.q.gates = f.save('failed-gates.json', { ...f.gateValue, results: { ...f.gateValue.results, codeqlAlertVerdict: 'failed' } });
  await assert.rejects(executeStorePackaging(a.ref(), { root: f.root, adapter: f.adapter }), /STORE_REQUIRED_GATE_FAILED/);
  assert.equal(f.reads().signingReads, 0); assert.equal(f.calls.length, 0); assert.deepEqual(fs.readdirSync(f.reservations), []); assert.equal(fs.existsSync(a.q.outputDirectory), false);
});
test('missing or duplicate authority fields and pending requests fail closed before private admission', async t => {
  const f = fixture(t), a = f.make(); delete a.q.gates;
  await assert.rejects(executeStorePackaging(a.ref(), { root: f.root, adapter: f.adapter }), /STORE_EXECUTION_REQUEST_REQUIRED/);
  const pending = f.save('pending.json', pendingStoreExecution('ios'));
  await assert.rejects(executeStorePackaging(pending, { root: f.root, adapter: f.adapter }), /STORE_COMPLETE_REAL_REQUEST_REQUIRED/); assert.equal(f.reads().signingReads, 0);
});
test('source tree mismatch and stale source gate evidence cannot cross the signing boundary', async t => {
  const f = fixture(t), a = f.make(); a.q.sourceTree = '3'.repeat(40);
  await assert.rejects(executeStorePackaging(a.ref(), { root: f.root, adapter: f.adapter }), /STORE_ACTUAL_TREE_MISMATCH/);
  const b = f.make(); b.q.gates = f.save('old-gates.json', { ...f.gateValue, reviewedAt: '2000-01-01T00:00:00Z' });
  await assert.rejects(executeStorePackaging(b.ref(), { root: f.root, adapter: f.adapter }), /STORE_CURRENT_SOURCE_GATES_REQUIRED/); assert.equal(f.reads().signingReads, 0);
});
test('independently supplied current store history must match identities and both next counters', async t => {
  for (const platform of ['ios','android']) {
    const current = platform === 'ios' ? 'iosBuildNumber' : 'androidVersionCode';
    const other = platform === 'ios' ? 'androidVersionCode' : 'iosBuildNumber';
    for (const patch of [{[current]:null}, {[current]:platform==='ios'?'1':1}, {[current]:platform==='ios'?'2':2},
      {[current]:platform==='ios'?'-1':-1}, {[current]:false}, {[current]:platform==='ios'?0:'0'},
      {[other]:false}, {observedAt:'2000-01-01T00:00:00Z'}, {observedAt:'2999-01-01T00:00:00Z'}]) {
      const f = fixture(t), a = f.make(platform);
      a.q.storeHistory = f.save('denied-history.json',{...f.historyValue,...patch});
      await assert.rejects(executeStorePackaging(a.ref(),{root:f.root,adapter:f.adapter}),/STORE_FRESH_MONOTONIC_HISTORY_REQUIRED/);
      assert.equal(f.reads().signingReads,0);assert.equal(f.calls.length,0);assert.deepEqual(fs.readdirSync(f.reservations),[]);
    }
    const wrong = fixture(t), denied = wrong.make(platform);
    denied.q.storeHistory = wrong.save('wrong-identity-history.json',{...wrong.historyValue,identities:{...wrong.historyValue.identities,androidPackageName:'org.different.app'}});
    await assert.rejects(executeStorePackaging(denied.ref(),{root:wrong.root,adapter:wrong.adapter}),/STORE_HISTORY_IDENTITY_MISMATCH/);
    assert.equal(wrong.reads().signingReads,0);assert.equal(wrong.calls.length,0);
    const f = fixture(t), a = f.make(platform);
    a.q.storeHistory = f.save('unused-unknown-history.json',{...f.historyValue,[other]:null});
    const result = await executeStorePackaging(a.ref(),{root:f.root,adapter:f.adapter});
    assert.equal(result.observed,true,JSON.stringify(result.originalFailure));
    const files=fs.readdirSync(f.reservations),records=files.filter(name=>!name.startsWith('batch-')&&name.endsWith('.json'));
    assert.equal(records.length,1);assert.ok(records[0].includes('-'+platform+'-'));
    assert.equal(files.some(name=>name.includes('-'+(platform==='ios'?'android':'ios')+'-')),false);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(f.reservations,records[0]))),{requestSha256:JSON.parse(fs.readFileSync(result.reservation.path)).batch,platform,value:'1'});
  }
});
test('actual public tool files are descriptor-hashed and changed size or owner declarations refuse', t => {
  const f = fixture(t), a = f.make(); const value = JSON.parse(fs.readFileSync(a.q.tools.path));
  for (const platform of ['ios', 'android']) {
    const current = platform === 'ios' ? value : JSON.parse(fs.readFileSync(f.make('android').q.tools.path));
    admitTools(current, platform);
    for (const version of ['24.15.0', '22.23.5']) {
      const rejected = structuredClone(current); rejected.entries.node.version = version;
      assert.throws(() => admitTools(rejected, platform), /STORE_NODE_VERSION_REQUIRED/);
    }
  }
  assert.equal(f.reads().signingReads, 0); assert.equal(f.calls.length, 0);
  assert.deepEqual(fs.readdirSync(f.reservations), []);
  fs.appendFileSync(value.entries.pod.path, 'changed'); assert.throws(() => admitTools(value, 'ios'));
  const bad = structuredClone(value); bad.entries.node.ownerUid = (process.getuid?.() || 0) + 10000;
  assert.throws(() => admitTools(bad, 'ios'), /STORE_TOOL_IDENTITY_REQUIRED/);
});
test('unknown signing acknowledgement retains the consumed platform claim and no command is replayed', async t => {
  const f = fixture(t), a = f.make(); f.adapter.signingAdmission = async () => { throw new Error('PRIVATE_SYNTHETIC_PASSWORD'); };
  const result = await executeStorePackaging(a.ref(), { root: f.root, adapter: f.adapter });
  assert.equal(result.observed, false); assert.equal(result.originalFailure.code, 'STORE_EXECUTION_REFUSED'); assert.equal(result.phases[1].status, 'failed');
  assert.equal(f.calls.filter(c => c.args.includes('archive') || c.args[0] === ':app:bundleRelease').length, 0);
  assert.ok(fs.readdirSync(f.reservations).some(n => n.endsWith('.claim')));
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_SYNTHETIC_PASSWORD/);
});
test('a real nonzero child exit37 and stderr evidence remain separate from cleanup and unreached phases', async t => {
  const f = fixture(t), a = f.make(); f.adapter.command = async command => { f.calls.push(command); return f.answer(37, 'SYNTHETIC_FAILURE_DIAGNOSTIC'); };
  const result = await executeStorePackaging(a.ref(), { root: f.root, adapter: f.adapter });
  assert.equal(result.commands[0].exitCode, 37); assert.equal(result.commands[0].stderr.sha256, digest('SYNTHETIC_FAILURE_DIAGNOSTIC'));
  assert.equal(result.commands[0].stderr.bytes, 28); assert.equal(result.cleanup.complete, true); assert.equal(result.observed, false);
  assert.deepEqual(result.phases.map(p => p.status), ['passed', 'unreached', 'failed', 'unreached', 'unreached']); assert.equal(f.calls.length, 1); assert.equal(f.reads().signingReads, 0);
});
test('successful stderr is retained as bytecount and digest and never treated as a failed exit', async t => {
  const f = fixture(t), a = f.make(); const result = await executeStorePackaging(a.ref(), { root: f.root, adapter: f.adapter });
  assert.equal(result.observed, true); assert.equal(result.commands[0].exitCode, 0);
  assert.equal(result.commands[0].stderr.sha256, digest('SYNTHETIC_SUCCESS_ON_STDERR')); assert.ok(result.commands[0].stderr.bytes > 0);
  assert.equal(result.cleanup.rawToolLogsRetained, false); assert.doesNotMatch(JSON.stringify(result), /SYNTHETIC_SUCCESS_ON_STDERR/);
});
test('timeout remains failed with exact unknown exit and no automatic dispatch of remaining commands', async t => {
  const f = fixture(t), a = f.make(); f.adapter.command = async command => { f.calls.push(command); return { ...f.answer(), exitCode: null, timedOut: true }; };
  const result = await executeStorePackaging(a.ref(), { root: f.root, adapter: f.adapter });
  assert.equal(result.commands[0].exitCode, null); assert.equal(result.commands[0].timedOut, true); assert.equal(result.observed, false); assert.equal(f.calls.length, 1);
});
test('lost transport acknowledgement leaves command unknown and cleanup incomplete without signalling an unowned PID', async t => {
  const f = fixture(t), a = f.make(); f.adapter.command = async command => { f.calls.push(command); throw new Error('STORE_HOST_ACK_UNKNOWN'); };
  const result = await executeStorePackaging(a.ref(), { root: f.root, adapter: f.adapter });
  assert.equal(result.commands[0].status, 'dispatched-outcome-unknown'); assert.equal(result.cleanup.complete, false); assert.equal(f.calls.length, 1);
});
test('artifact refusal preserves completed build and marks source-postflight unreached', async t => {
  const f = fixture(t), a = f.make(); f.adapter.postflight = async () => { throw new Error('STORE_IOS_SIGNATURE_REFUSED'); };
  const result = await executeStorePackaging(a.ref(), { root: f.root, adapter: f.adapter });
  assert.equal(result.originalFailure.code, 'STORE_IOS_SIGNATURE_REFUSED'); assert.equal(result.phases[2].status, 'passed');
  assert.equal(result.phases[3].status, 'failed'); assert.equal(result.phases[4].status, 'unreached'); assert.equal(result.observed, false);
});
test('source drift after artifact validation cannot promote signing or native acceptance', async t => {
  const f = fixture(t), a = f.make(); let count = 0;
  f.adapter.source = () => ({ ...structuredClone(f.source), tree: ++count === 1 ? f.source.tree : '4'.repeat(40) });
  const result = await executeStorePackaging(a.ref(), { root: f.root, adapter: f.adapter });
  assert.equal(result.phases[3].status, 'passed'); assert.equal(result.phases[4].status, 'failed'); assert.equal(result.observed, false); assert.equal(result.distributionSigningVerified, false);
});
test('existing attempt output never overwrites original receipts or consumes a new platform claim', async t => {
  const f = fixture(t), a = f.make(); fs.mkdirSync(a.q.outputDirectory, { mode: 0o700 }); fs.writeFileSync(path.join(a.q.outputDirectory, 'original'), 'retain');
  await assert.rejects(executeStorePackaging(a.ref(), { root: f.root, adapter: f.adapter }), /STORE_NEW_OUTPUT_REQUIRED/);
  assert.equal(fs.readFileSync(path.join(a.q.outputDirectory, 'original'), 'utf8'), 'retain'); assert.deepEqual(fs.readdirSync(f.reservations), []);
});
test('a partial joint reservation remains unchanged and never permits signing or filling the missing half', async t => {
  const f = fixture(t), a = f.make(); const name = digest(JSON.stringify(['ios', 'org.contract.storeapp'])) + '-ios-1.json';
  fs.writeFileSync(path.join(f.reservations, name), '{"partial":true}', { mode: 0o600 });
  const result = await executeStorePackaging(a.ref(), { root: f.root, adapter: f.adapter }); assert.equal(result.originalFailure.code, 'STORE_PARTIAL_RESERVATION_REFUSED');
  assert.deepEqual(fs.readdirSync(f.reservations), [name]); assert.equal(f.reads().signingReads, 0); assert.equal(f.calls.length, 0);
  const legacy=fixture(t),b=legacy.make();
  const batch=digest(JSON.stringify({sourceSha:legacy.source.sourceSha,tree:legacy.source.tree,build:b.recipe.storeBuild,links:b.recipe.nativeLinks}));
  const legacyName='batch-'+batch+'.json', bytes=Buffer.from(JSON.stringify({kind:'caseops-store-number-batch',batch,records:[]}));
  fs.writeFileSync(path.join(legacy.reservations,legacyName),bytes,{mode:0o600});
  const refused=await executeStorePackaging(b.ref(),{root:legacy.root,adapter:legacy.adapter});
  assert.equal(refused.originalFailure.code,'STORE_LEGACY_BATCH_SCOPE_REFUSED');
  assert.deepEqual(fs.readdirSync(legacy.reservations),[legacyName]);assert.deepEqual(fs.readFileSync(path.join(legacy.reservations,legacyName)),bytes);
  assert.equal(legacy.reads().signingReads,0);assert.equal(legacy.calls.length,0);
});
test('privacy descriptor drift refuses before any signing or command dispatch', async t => {
  const f = fixture(t), a = f.make(); const value = JSON.parse(fs.readFileSync(a.q.privacyPolicy.path));
  a.q.privacyPolicy = f.save('wrong-policy.json', { ...value, nativeLinkConfigSha256: 'f'.repeat(64) });
  await assert.rejects(executeStorePackaging(a.ref(), { root: f.root, adapter: f.adapter }), /STORE_PRIVACY_POLICY_PROJECTION_MISMATCH/);
  assert.equal(f.calls.length, 0); assert.equal(f.reads().signingReads, 0); assert.deepEqual(fs.readdirSync(f.reservations), []);
});
test('actual generated Podfile drift is refused before the protected signing boundary', async t => {
  const f = fixture(t), a = f.make(); const command = f.adapter.command;
  f.adapter.command = async value => { const result = await command(value); if (value.args.includes('prebuild')) fs.appendFileSync(path.join(f.root, 'apps/mobile/ios/Podfile'), 'drift'); return result; };
  const result = await executeStorePackaging(a.ref(), { root: f.root, adapter: f.adapter });
  assert.equal(result.observed, false); assert.equal(result.phases[1].status, 'unreached'); assert.equal(result.phases[2].status, 'failed'); assert.equal(f.reads().signingReads, 0);
});
test('real isolated Git source capture reconciles all tracked bytes and refuses subsequent dirt', t => {
  const f = fixture(t), git = process.env.CASEOPS_GIT_EXECUTABLE || (process.platform === 'darwin' ? '/opt/homebrew/bin/git' : 'git');
  const environment = { ...process.env, HOME: f.base, GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
  fs.writeFileSync(path.join(f.root, 'empty-public-marker'), Buffer.alloc(0), { mode: 0o600 });
  for (const args of [['init', '-q', '-b', 'synthetic-contract'], ['add', '.'], ['-c', 'user.name=ContractFixture', '-c', 'user.email=fixture@contract.invalid',
    '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'Synthetic public source fixture']]) {
    const result = spawnSync(git, args, { cwd: f.root, env: environment, encoding: 'utf8', timeout: 5000 }); assert.equal(result.status, 0, result.stderr);
  }
  const budget = { entries: 0, bytes: 0, deadline: Date.now() + 10000 };
  const before = gitSource(f.root, git, budget), after = gitSource(f.root, git, budget);
  assert.deepEqual(before, after); assert.equal(before.sourceFileCount, 7); assert.equal(budget.entries, 40);
  fs.appendFileSync(path.join(f.root, 'apps/mobile/BUILD_TOOL_NOTICES.txt'), 'changed');
  assert.throws(() => gitSource(f.root, git, budget), /STORE_CLEAN_SOURCE_REQUIRED/);
});

test('actual exclusive Podfile lock writer preserves existing bytes and refuses before signing',async t=>{
 const f=fixture(t),a=f.make(),command=f.adapter.command,retained=Buffer.from('RETAINED_EXISTING_LOCK');
 f.adapter.command=async value=>{const result=await command(value);if(value.args.includes('prebuild')){fs.chmodSync(path.join(f.root,'apps/mobile/ios'),0o755);fs.writeFileSync(path.join(f.root,'apps/mobile/ios/Podfile.lock'),retained,{mode:0o600,flag:'wx'});}return result;};
 const result=await executeStorePackaging(a.ref(),{root:f.root,adapter:f.adapter});assert.equal(result.observed,false);assert.equal(result.originalFailure.code,'STORE_EXISTING_POD_LOCK_REFUSED');assert.deepEqual(fs.readFileSync(path.join(f.root,'apps/mobile/ios/Podfile.lock')),retained);assert.equal(f.reads().signingReads,0);assert.ok(fs.readdirSync(f.reservations).some(x=>x.endsWith('.claim')));assert.equal(result.phases.find(x=>x.name==='artifact-postflight').status,'unreached');
});
test('complete synthetic iOS graph admits normal0755 generated directory without changing private output policy', async t => {
  const f = fixture(t), a = f.make(), command = f.adapter.command, parent = path.join(f.root, 'apps/mobile/ios');
  f.adapter.command = async value => { const result = await command(value); if (value.args.includes('prebuild')) fs.chmodSync(parent, 0o755); return result; };
  const result = await executeStorePackaging(a.ref(), { root: f.root, adapter: f.adapter });
  assert.equal(result.observed, true, JSON.stringify(result.originalFailure)); assert.equal(result.contractOnly, true); assert.equal(result.distributionSigningVerified, false);
  assert.equal(fs.statSync(parent).mode & 0o777, 0o755); assert.equal(fs.statSync(path.join(parent, 'Podfile.lock')).mode & 0o777, 0o600);
  assert.equal(fs.readFileSync(path.join(parent, 'Podfile.lock'), 'utf8'), 'PUBLIC SYNTHETIC LOCK');
  assert.equal(fs.statSync(a.q.outputDirectory).mode & 0o777, 0o700); assert.equal(f.reads().signingReads, 1);
});
test('public lock rejects shared-write and symlink generated parents before signing or embed', async t => {
  for (const unsafe of ['shared-write', 'symlink']) {
    const f = fixture(t), a = f.make(), command = f.adapter.command, parent = path.join(f.root, 'apps/mobile/ios');
    f.adapter.command = async value => { const result = await command(value); if (value.args.includes('prebuild')) {
      if (unsafe === 'shared-write') fs.chmodSync(parent, 0o775);
      else { fs.renameSync(parent, parent + '-retained'); fs.symlinkSync(parent + '-retained', parent, 'dir'); }
    } return result; };
    const result = await executeStorePackaging(a.ref(), { root: f.root, adapter: f.adapter });
    assert.equal(result.observed, false); assert.equal(result.originalFailure.code, unsafe === 'symlink' ? 'STORE_NAMESPACE_REQUIRED' : 'STORE_PUBLIC_LOCK_PARENT_REQUIRED');
    assert.equal(f.reads().signingReads, 0); assert.equal(f.calls.some(value => value.role === 'embed'), false); assert.equal(fs.existsSync(path.join(parent, 'Podfile.lock')), false);
    assert.ok(fs.readdirSync(f.reservations).some(name => name.endsWith('.claim'))); assert.equal(result.phases.find(value => value.name === 'artifact-postflight').status, 'unreached');
  }
});
test('legacy hashed private descriptor and failed public gate never open a private password file',async t=>{
 const f=fixture(t),a=f.make('android');a.q.signingSecrets={...a.q.signingSecrets,sha256:'a'.repeat(64)};await assert.rejects(executeStorePackaging(a.ref(),{root:f.root,adapter:f.adapter}),/STORE_PRIVATE_CREDENTIAL_PATH_REQUIRED/);assert.equal(f.calls.length,0);assert.deepEqual(fs.readdirSync(f.reservations),[]);
 delete a.q.signingSecrets.sha256;a.q.signingSecrets={path:path.join(f.base,'ABSENT_PRIVATE_PASSWORD_FILE')};const gates=JSON.parse(fs.readFileSync(a.q.gates.path));gates.results.apiCommon='failed';a.q.gates=f.save('failed-public-gates.json',gates);const open=fs.openSync;let reads=0;fs.openSync=(file,...args)=>{if(file===a.q.signingSecrets.path)reads++;return open(file,...args);};
 try{await assert.rejects(executeStorePackaging(a.ref(),{root:f.root,adapter:f.adapter}),/STORE_REQUIRED_GATE_FAILED/);}finally{fs.openSync=open;}
 assert.equal(reads,0);assert.equal(f.calls.length,0);assert.deepEqual(fs.readdirSync(f.reservations),[]);
});
test('actual private reader follows public gates with no secret digest leak or replay after unknown signer ACK',async t=>{
 const f=fixture(t),a=f.make('android'),command=f.adapter.command;a.recipe.signing.uploadKeystoreEvidence=f.save('synthetic-encrypted-keystore','PUBLIC_ENCRYPTED_KEYSTORE_CONTRACT_NO_REAL_KEY');a.q.recipe=f.save('recipe-private-boundary.json',a.recipe);const gates=JSON.parse(fs.readFileSync(a.q.gates.path));gates.inputBindings.signingPublicInputs=a.recipe.signing;a.q.gates=f.save('private-boundary-gates.json',gates);f.adapter.signingAdmission=undefined;
 let signerCalls=0,environment,privateReads=0,secretHashCalls=0;const open=fs.openSync,create=crypto.createHash;
 fs.openSync=(file,...args)=>{if(file===a.q.signingSecrets.path)privateReads++;return open(file,...args);};
 crypto.createHash=(...args)=>{const hash=create(...args),update=hash.update;hash.update=function(data,...rest){if((typeof data==='string'?data:Buffer.from(data).toString()).includes('synthetic-only'))secretHashCalls++;return update.call(this,data,...rest);};return hash;};syncBuiltinESMExports();
 f.adapter.command=async(value,env)=>{if(value.tool==='keytool'){signerCalls++;environment=env;assert.equal(env.CASEOPS_UPLOAD_STORE_PASSWORD,'synthetic-only');assert.equal(env.CASEOPS_UPLOAD_KEY_PASSWORD,'synthetic-only');assert.ok(!JSON.stringify(value.args).includes('synthetic-only'));throw Error('SYNTHETIC_SIGNER_ACK_UNKNOWN');}return command(value,env);};
 let result;try{result=await executeStorePackaging(a.ref(),{root:f.root,adapter:f.adapter});}finally{fs.openSync=open;crypto.createHash=create;syncBuiltinESMExports();}
 assert.equal(result.observed,false);assert.equal(result.cleanup.complete,false);assert.equal(privateReads,1);assert.equal(signerCalls,1);assert.equal(secretHashCalls,0);assert.equal(environment.CASEOPS_UPLOAD_STORE_PASSWORD,undefined);assert.equal(environment.CASEOPS_UPLOAD_KEY_PASSWORD,undefined);assert.ok(!JSON.stringify(result).includes('synthetic-only'));assert.ok(!fs.readFileSync(path.join(a.q.outputDirectory,'events.jsonl'),'utf8').includes('synthetic-only'));assert.ok(fs.readdirSync(f.reservations).some(x=>x.endsWith('.claim')));
 await assert.rejects(executeStorePackaging(a.ref(),{root:f.root,adapter:f.adapter}));assert.equal(privateReads,1);assert.equal(signerCalls,1);
});

test('iOS host admission failure precedes output reservation build and signing boundaries', async t => {
  const f = fixture(t), a = f.make('ios'); let reads = 0;
  f.adapter.iosHost.admit = async () => { reads++; throw new Error('IOS_HOST_OWNER_CONFIG_REFUSED'); };
  await assert.rejects(executeStorePackaging(a.ref(), { root: f.root, adapter: f.adapter }), /IOS_HOST_OWNER_CONFIG_REFUSED/);
  assert.equal(reads, 1); assert.equal(f.calls.length, 0); assert.equal(f.reads().signingReads, 0); assert.deepEqual(fs.readdirSync(f.reservations), []);
});
test('iOS scope must bind the exact publicly admitted Ruby Node Pods curl and Python tools', async t => {
  const f = fixture(t), a = f.make('ios');
  f.adapter.iosHost.admit = async () => ({ tools: { ...f.allTools, ruby: { ...f.allTools.ruby, sha256: '0'.repeat(64) } }, paths: { home: '/SYNTHETIC' } });
  await assert.rejects(executeStorePackaging(a.ref(), { root: f.root, adapter: f.adapter }), /STORE_IOS_HOST_TOOL_MISMATCH/);
  assert.equal(f.calls.length, 0); assert.equal(f.reads().signingReads, 0); assert.deepEqual(fs.readdirSync(f.reservations), []);
});
test('complete iOS store command graph composes Node Ruby and neutral environments before each transport', async t => {
  const f = fixture(t), a = f.make('ios'), command = f.adapter.command, rows = [];
  f.adapter.command = async (c, env) => { rows.push({ executable: c.executable, args: c.args, env: { ...env } }); return command(c, env); };
  const result = await executeStorePackaging(a.ref(), { root: f.root, adapter: f.adapter });
  assert.equal(result.observed, true, JSON.stringify(result.originalFailure));
  const node = rows.find(r => r.args.includes('prebuild')), pod = rows.find(r => r.args.includes('install')), xcode = rows.find(r => r.args.includes('archive'));
  assert.equal(node.env.SSL_CERT_FILE, '/SYNTHETIC/node144'); assert.equal(pod.env.SSL_CERT_FILE, '/SYNTHETIC/ruby188');
  assert.equal(pod.executable, f.allTools.ruby.path); assert.equal(xcode.env.SSL_CERT_FILE, undefined);
  assert.equal(node.env.HOME, path.join(f.base, 'synthetic-isolated-home')); assert.equal(pod.env.HOME, node.env.HOME); assert.equal(xcode.env.HOME, node.env.HOME);
});
test('late iOS constructor refusal consumes only its existing claim and does not reach signer or replay', async t => {
  const f = fixture(t), a = f.make('ios'), compose = f.adapter.iosHost.compose;
  f.adapter.iosHost.compose = async (ref, role, args, options) => { if (role === 'pod') throw new Error('IOS_HOST_OWNER_CONFIG_REFUSED'); return compose(ref, role, args, options); };
  const result = await executeStorePackaging(a.ref(), { root: f.root, adapter: f.adapter });
  assert.equal(result.observed, false); assert.equal(result.originalFailure.code, 'IOS_HOST_OWNER_CONFIG_REFUSED'); assert.equal(f.reads().signingReads, 0);
  assert.equal(f.calls.some(c => c.args.includes('archive')), false); assert.ok(fs.readdirSync(f.reservations).some(n => n.endsWith('.claim')));
  assert.equal(result.phases.find(p => p.name === 'artifact-postflight').status, 'unreached');
});


test('Android and iOS release gates require every common gate and their own complete native acceptance', async t => {
  const common = GATES.filter(name => !['nativeAndroid', 'nativeIos'].includes(name));
  for (const platform of ['android', 'ios']) {
    const native = platform === 'android' ? 'nativeAndroid' : 'nativeIos';
    assert.deepEqual(storeGatesFor(platform), GATES.filter(name => common.includes(name) || name === native));
    for (const gate of storeGatesFor(platform)) {
      const f = fixture(t), a = f.make(platform);
      const bad = structuredClone(f.gateValue);bad.results[gate] = 'failed';
      a.q.gates = f.save('failed-platform-gate.json', bad);
      await assert.rejects(executeStorePackaging(a.ref(), {root: f.root, adapter: f.adapter}), /STORE_REQUIRED_GATE_FAILED/);
      assert.equal(f.reads().signingReads, 0);assert.equal(f.calls.length, 0);
    }
  }
});

test('a foreign native gate, mismatched platform or old combined manifest cannot authorize a platform build', async t => {
  for (const platform of ['android', 'ios']) for (const change of ['foreign', 'platform', 'old']) {
    const f = fixture(t), a = f.make(platform), bad = structuredClone(f.gateValue);
    if (change === 'foreign') {
      delete bad.results[platform === 'android' ? 'nativeAndroid' : 'nativeIos'];
      bad.results[platform === 'android' ? 'nativeIos' : 'nativeAndroid'] = 'passed';
    } else if (change === 'platform') bad.platform = platform === 'android' ? 'ios' : 'android';
    else {bad.schemaVersion = 1;delete bad.platform;bad.results = Object.fromEntries(GATES.map(name => [name, 'passed']));}
    a.q.gates = f.save('mismatched-platform-gates.json', bad);
    await assert.rejects(executeStorePackaging(a.ref(), {root: f.root, adapter: f.adapter}), /STORE_(?:GATE_PLATFORM|REVIEWED_GATES|COMPLETE_GATE_INVENTORY|CURRENT_SOURCE_GATES)_/);
    assert.equal(f.reads().signingReads, 0);assert.equal(f.calls.length, 0);
  }
});
