import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { rootCertificates } from 'node:tls';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { compileFunction } from 'node:vm';
import { androidGradleArguments, androidGradleExecutionArguments, androidSharedJavaOptions, assertAndroidNodePath, bindAndroidJavaHome, neutralAndroidGradleEnvironment, prepareAndroidGradleEnvironment, renderAndroidNodeShim, readAndroidHostInput, writeAndroidHostOutput } from './android-host-launch.mjs';
import { prepareHostNodeTrust } from './host-node-trust.mjs';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
// Actual public SDK37/apksigner0.9 report for Mozilla's official Firefox158.0.2
// ARM64 APK, retained verbatim independently of the producer/consumer parser.
const SDK37_REPORT = `Verifies
Verified using v1 scheme (JAR signing): false
Verified using v2 scheme (APK Signature Scheme v2): true
Verified using v3 scheme (APK Signature Scheme v3): false
Verified using v3.1 scheme (APK Signature Scheme v3.1): false
Verified using v3.2 scheme (APK Signature Scheme v3.2): false
Verified using v4 scheme (APK Signature Scheme v4): false
Verified for SourceStamp: false
Number of signers: 1
V2 Signer: certificate DN: CN=Release Engineering, OU=Release Engineering, O=Mozilla Corporation, L=Mountain View, ST=California, C=US
V2 Signer: certificate SHA-256 digest: a78b62a5165b4494b2fead9e76a280d22d937fee6251aece599446b2ea319b04
V2 Signer: certificate SHA-1 digest: 920f4876a6a57b4a6a2f4ccaf65f7d29ce26ff2c
V2 Signer: certificate MD5 digest: b1e1bcee2733025ece9456e419a814a3
V2 Signer: key algorithm: RSA
V2 Signer: key size (bits): 2048
V2 Signer: public key SHA-256 digest: aac36655156876c894b09d512e74a0c7bb3301a1c871f200820d099ef1520ae1
V2 Signer: public key SHA-1 digest: 3d4fff78408b159058428bff8d07589a4c18aa8b
V2 Signer: public key MD5 digest: fe669db38a1eae305b8573293e5c35d8
`;
const cert = rootCertificates.find(pem => { const c = new X509Certificate(pem);
  return c.ca && c.checkIssued(c) && c.verify(c.publicKey) && Date.parse(c.validFrom) < Date.now() && Date.now() < Date.parse(c.validTo); }).trim() + '\n';
const resources = `  resource 0x7f100000 raw/caseops_local_acceptance_ca
    () (file) res/Ap.pem
  resource 0x7f140000 xml/caseops_local_acceptance_network
    () (file) res/RM.xml type=XML
`;
const manifest = `E: manifest (line=1)
  A: package="ai.caseops.mobile.dev.localacceptance"
  E: application (line=2)
    A: http://schemas.android.com/apk/res/android:allowBackup(0x01010280)=false
    A: http://schemas.android.com/apk/res/android:usesCleartextTraffic(0x010104ec)=false
    A: http://schemas.android.com/apk/res/android:networkSecurityConfig(0x01010527)=@0x7f140000
`;
const network = `E: network-security-config (line=1)
  E: base-config (line=2)
    A: cleartextTrafficPermitted=false
    E: trust-anchors (line=3)
      E: certificates (line=4)
        A: src="system"
  E: domain-config (line=5)
    A: cleartextTrafficPermitted=false
${['localhost', 'ip6-localhost', '127.0.0.1', '[::1]'].map(host => `    E: domain (line=6)
      A: includeSubdomains=false
      T: '${host}'`).join('\n')}
    E: trust-anchors (line=7)
      E: certificates (line=8)
        A: src="system"
  E: domain-config (line=9)
    A: cleartextTrafficPermitted=false
    E: domain (line=10)
      A: includeSubdomains=false
      T: '10.0.2.2'
    E: trust-anchors (line=11)
      E: certificates (line=12)
        A: src=@0x7f100000
`;

function fixture(t, extra = {}) {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'caseops-mac-android-wrapper-'))), checkout = path.join(root, 'repo');
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = (name, data, executable = false) => { const p = path.join(root, name); mkdirSync(path.dirname(p), { recursive: true });
    writeFileSync(p, data); if (executable) chmodSync(p, 0o700); return p; };
  const files = ['scripts/mobile/android-host-launch.mjs', 'scripts/mobile/android-no-paid.gradle', 'scripts/mobile/android-maintained-sdk.gradle',
    'scripts/mobile/android-maintained-sdk.mjs', 'scripts/mobile/android-maintained-sdk.test.mjs', 'scripts/mobile/android-maintained-sdk-generations.json', 'scripts/mobile/android-maintained-sdk-owner.py',
    'scripts/mobile/android-maintained-sdk-supervisor.mjs', 'scripts/mobile/verify-maintained-sdk-cleanup.py',
    'scripts/mobile/android-apk-inspection.mjs', 'scripts/mobile/inspect-android-local-apk.py',
    'scripts/mobile/store_process_owner.py', 'scripts/mobile/android-observer-manifest.py',
    'scripts/mobile/host-platform-trust.py', 'scripts/mobile/fixtures/host-platform-trust/HostPlatformTrust.java',
    'scripts/mobile/host-node-trust.mjs', 'scripts/mobile/host-node-trust-start.mjs',
    'scripts/mobile/build-android-local-acceptance.sh', 'scripts/mobile/build-acceptance.mjs', 'scripts/mobile/android-sdk-xml.mjs', 'scripts/mobile/source-snapshot.mjs',
    'scripts/mobile/prepare-native-links.mjs', 'scripts/mobile/prepare-store-packaging.mjs', 'apps/mobile/metro.config.js',
    'apps/web/lib/native-link-policy.cjs', 'apps/web/lib/native-link-policy.d.cts',
    'apps/web/lib/native-link-config.cjs', 'apps/web/lib/native-link-config.d.cts',
    'scripts/mobile/prepare-viewer-assets.mjs', 'apps/mobile/src/viewer/renderer-runtime.ts',
    ...['LICENSES.txt', 'manifest.json', 'pdfjs-assets.ts', 'renderer-runtime-source.ts'].map(name => `apps/mobile/src/viewer/generated/${name}`),
    'apps/mobile/package.json', 'apps/mobile/app.config.ts', 'apps/mobile/plugins/with-android-security.cjs', 'apps/mobile/plugins/with-local-acceptance.cjs', 'apps/mobile/plugins/kotlin-declaration-overlay.cjs', 'apps/mobile/plugins/store-build.cjs',
    'apps/mobile/plugins/privacy-policy.cjs', 'apps/mobile/plugins/with-privacy-policy.cjs', 'apps/mobile/plugins/qa-observer.cjs', 'apps/mobile/e2e/support.mjs'];
  for (const name of files) { const destination = path.join(checkout, name); mkdirSync(path.dirname(destination), { recursive: true }); copyFileSync(path.join(repo, name), destination); }
  // The producer source directory is part of the exact captured build input.
  // Keep each descriptor-verified buffer through its exclusive fixture write.
  const producer = 'scripts/mobile/maintained-sdk-producer', pendingProducer = [''];
  while (pendingProducer.length) {
    const relative = pendingProducer.pop(), source = path.join(repo, producer, relative);
    const fd = fs.openSync(source, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try {
      const before = fs.fstatSync(fd, { bigint: true }), namedBefore = fs.lstatSync(source, { bigint: true });
      const keys = ['dev','ino','mode','uid','gid','nlink','size','mtimeNs','ctimeNs'];
      assert.equal(before.uid, BigInt(process.getuid())); assert.equal(namedBefore.isSymbolicLink(), false);
      assert.ok(keys.every(key => before[key] === namedBefore[key]));
      if (before.isDirectory()) {
        mkdirSync(path.join(checkout, producer, relative), { recursive: true });
        for (const name of readdirSync(source)) pendingProducer.push(relative ? relative + '/' + name : name);
      } else {
        assert.equal(before.isFile(), true); assert.equal(before.nlink, 1n); assert.ok(before.size <= 2097152n);
        const bytes = fs.readFileSync(fd), after = fs.fstatSync(fd, { bigint: true }), named = fs.lstatSync(source, { bigint: true });
        assert.ok(keys.every(key => before[key] === after[key] && before[key] === named[key]));
        writeFileSync(path.join(checkout, producer, relative), bytes, { flag: 'wx' });
      }
      const after = fs.fstatSync(fd, { bigint: true }), namedAfter = fs.lstatSync(source, { bigint: true });
      assert.ok(keys.every(key => before[key] === after[key] && before[key] === namedAfter[key]));
    } finally { fs.closeSync(fd); }
  }

  // Trace actual source capture in the temporary contract fixture, so an order
  // assertion cannot pass merely because the wrapper contains command strings.
  const snapshot = path.join(checkout, 'scripts/mobile/source-snapshot.mjs');
  const snapshotSource = readFileSync(snapshot, 'utf8');
  assert.equal(snapshotSource.split('  const paths = [').length, 2, 'EXACT_SOURCE_TRACE_BOUNDARY_REQUIRED');
  writeFileSync(snapshot, "import { appendFileSync as appendCaseopsSnapshotTrace } from 'node:fs';\n" + snapshotSource
    .replace('  const paths = [', "  appendCaseopsSnapshotTrace(process.env.CASEOPS_TEST_TRACE, 'source-snapshot\\n');\n  const paths = ["));
  file('repo/package.json', '{"type":"module"}\n'); file('repo/.gitignore', 'node_modules/\napps/mobile/android/\n');
  mkdirSync(path.join(checkout, 'apps/mobile/node_modules'), { recursive: true });
  symlinkSync(path.join(repo, 'apps/mobile/node_modules/@expo'), path.join(checkout, 'apps/mobile/node_modules/@expo'), 'dir');
  for (const module of ['expo-secure-store', 'expo-web-browser', 'expo-image-picker', 'pdfjs-dist'])
    symlinkSync(path.join(repo, 'apps/mobile/node_modules', module), path.join(checkout, 'apps/mobile/node_modules', module), 'dir');
  file('repo/apps/mobile/node_modules/expo/package.json', '{"name":"expo","version":"58.0.19"}');
  file('repo/apps/mobile/node_modules/expo/bin/cli', `const fs=require('fs'),path=require('path');
fs.appendFileSync(process.env.CASEOPS_TEST_TRACE,'expo:'+JSON.stringify(process.argv.slice(2))+'\\n');
const root=path.join(process.cwd(),'android');fs.mkdirSync(path.join(root,'gradle/wrapper'),{recursive:true});fs.mkdirSync(path.join(root,'app'),{recursive:true});
for(const file of ['build.gradle','settings.gradle','gradle.properties','app/build.gradle'])fs.writeFileSync(path.join(root,file),'// synthetic offline native input\\n');
fs.writeFileSync(path.join(root,'gradle/wrapper/gradle-wrapper.properties'),'distributionUrl=https\\\\://services.gradle.org/distributions/gradle-9.9.4-bin.zip\\n');
fs.copyFileSync(process.env.CASEOPS_TEST_GRADLE,path.join(root,'gradlew'));fs.chmodSync(path.join(root,'gradlew'),0o700);
`);
  file('tools/uname', '#!/bin/bash\nif [[ "$1" = -s ]]; then echo "${CASEOPS_TEST_OS:-Darwin}"; else echo arm64; fi\n', true);
  file('tools/node', `#!/bin/bash
if [[ "$1" = */scripts/mobile/prepare-viewer-assets.mjs ]]; then
  printf 'viewer-check:%s\\n' "$2" >> "$CASEOPS_TEST_TRACE"
  "$CASEOPS_TEST_NODE_REAL" "$@"
  result=$?
  printf 'viewer-check-result:%s\\n' "$result" >> "$CASEOPS_TEST_TRACE"
  exit "$result"
fi
exec "$CASEOPS_TEST_NODE_REAL" "$@"
`, true);
  for (const [name, version] of [['jdk21', '21.0.13.1+2'], ['jdk17', '17.0.21.1+2']])
    file(`${name}/bin/java`, `#!/bin/bash\necho 'OpenJDK Runtime Environment Temurin-${version} (synthetic version fixture)' >&2\n`, true);
  for (const [name, version] of [['platforms/android-37.0', '2'], ['build-tools/36.0.0', '36.0.0'], ['build-tools/37.0.0', '37.0.0'], ['ndk/27.1.12297006', '27.1.12297006'], ['cmake/3.30.5', '3.30.5']])
    file(`sdk/${name}/source.properties`, `Pkg.Revision=${version}\n`);
  file('responses.json', JSON.stringify({ resources, manifest, network }));
  file('aapt.py', `import sys,json,pathlib,os
args=sys.argv[1:];root=pathlib.Path(os.environ['CASEOPS_TEST_ROOT']);d=json.loads((root/'responses.json').read_text())
if args[:2]==['dump','badging']:print("package: name='ai.caseops.mobile.dev.localacceptance' versionCode='1' versionName='0.1.0'\\nnative-code: 'arm64-v8a'")
elif args[:2]==['dump','resources']:
 if os.environ.get('CASEOPS_TEST_MUTATE_APK'):
  with pathlib.Path(args[-1]).open('ab') as f:f.write(b'changed-after-signing')
 print(d['resources'],end='')
else:print(d['manifest'] if args[3]=='AndroidManifest.xml' else d['network'],end='')
`);
  file('sdk/build-tools/37.0.0/aapt2', '#!/bin/bash\nexec python3 "$CASEOPS_TEST_ROOT/aapt.py" "$@"\n', true);
  file('sdk/build-tools/37.0.0/apksigner', `#!/bin/bash
if [[ -n "\${CASEOPS_TEST_SIGNING_REPORT:-}" ]]; then
cat "$CASEOPS_TEST_SIGNING_REPORT"
else
echo Verifies
echo 'Verified using v2 scheme (APK Signature Scheme v2): true'
echo 'Number of signers: 1'
echo 'Signer #1 certificate SHA-256 digest: ${'3'.repeat(64)}'
fi
exit "\${CASEOPS_TEST_SIGNER_EXIT:-0}"
`, true);
  const gradle = file('fake-gradlew', `#!/bin/bash
printf 'gradle:%s\\n' "$*" >> "$CASEOPS_TEST_TRACE"
if [[ "\${CASEOPS_TEST_GRADLE_EXIT:-0}" != 0 ]]; then echo RETAINED_GRADLE_FAILURE >&2; exit "$CASEOPS_TEST_GRADLE_EXIT"; fi
python3 "$CASEOPS_TEST_ROOT/make-apk.py" "$PWD/app/build/outputs/apk/localAcceptance/app-localAcceptance.apk"
if [[ -n "\${CASEOPS_TEST_MUTATE_SOURCE:-}" ]]; then echo changed > ../source-changed.ts; fi
if [[ -n "\${CASEOPS_TEST_MUTATE_POLICY_HELPER:-}" ]]; then echo '// synthetic post-preflight helper change' >> "../plugins/$CASEOPS_TEST_MUTATE_POLICY_HELPER"; fi
`, true);
  file('make-apk.py', `import os,sys,json,pathlib,zipfile
p=pathlib.Path(sys.argv[1]);p.parent.mkdir(parents=True,exist_ok=True)
config={'extra':{'automatedTest':True,'apiOrigin':os.environ['EXPO_PUBLIC_API_ORIGIN'],'webOrigin':os.environ['EXPO_PUBLIC_WEB_ORIGIN'],'releaseSha':os.environ['CASEOPS_MOBILE_RELEASE_SHA']}}
elf=bytearray(64);elf[:6]=b'\\x7fELF\\x02\\x01';elf[16:18]=(3).to_bytes(2,'little');elf[18:20]=int(os.environ.get('CASEOPS_TEST_ELF_MACHINE','183')).to_bytes(2,'little')
with zipfile.ZipFile(p,'w') as z:
 for name,data in [('AndroidManifest.xml',b'synthetic compiled XML'),('assets/index.android.bundle',b'synthetic bundled JS'),('assets/app.config',json.dumps(config).encode()),('res/Ap.pem',pathlib.Path(os.environ['CASEOPS_MOBILE_ANDROID_CA_FILE']).read_bytes()),('res/RM.xml',b'synthetic compiled network XML'),('lib/'+os.environ.get('CASEOPS_TEST_ABI','arm64-v8a')+'/libfixture.so',elf)]:z.writestr(name,data)
`);
  const ca = file('ca.pem', cert), trace = file('trace.log', '');
  mkdirSync(path.join(root, 'gradle-cache')); mkdirSync(path.join(root, 'builds'));
  for (const args of [['init', '--quiet'], ['add', '.'], ['-c', 'user.name=Offline fixture', '-c', 'user.email=offline@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'Offline fixture']])
    execFileSync('git', args, { cwd: checkout, stdio: 'pipe' });
  const env = { ...process.env, PATH: `${path.join(root, 'tools')}:${path.dirname(process.execPath)}:${process.env.PATH}`,
    ANDROID_HOME: path.join(root, 'sdk'), ANDROID_SDK_ROOT: path.join(root, 'sdk'), JAVA_HOME: path.join(root, 'jdk21'),
    CASEOPS_ANDROID_JDK17_HOME: path.join(root, 'jdk17'), GRADLE_USER_HOME: path.join(root, 'gradle-cache'), ANDROID_UDID: 'emulator-5582',
    CASEOPS_MOBILE_ANDROID_CA_FILE: ca, CASEOPS_MOBILE_ANDROID_CA_SHA256: hash(cert), EXPO_PUBLIC_API_ORIGIN: 'https://10.0.2.2:8443',
    EXPO_PUBLIC_WEB_ORIGIN: 'https://10.0.2.2:3443', CASEOPS_ANDROID_BUILD_ROOT: path.join(root, 'builds'),
    CASEOPS_TEST_ROOT: root, CASEOPS_TEST_GRADLE: gradle, CASEOPS_TEST_TRACE: trace, CASEOPS_TEST_NODE_REAL: process.execPath, ...extra };
  for (const key of ['EX_UPDATES_NATIVE_DEBUG', 'SKIP_BUNDLING']) delete env[key];
  const run = () => spawnSync('/bin/bash', [path.join(checkout, 'scripts/mobile/build-android-local-acceptance.sh')], { cwd: checkout, env, encoding: 'utf8', timeout: 45000, maxBuffer: 262144 });
  const outputs = () => readdirSync(path.join(root, 'builds')).map(name => path.join(root, 'builds', name));
  return { root, checkout, env, trace, run, outputs,
    signing(text) { const p = file('captured-signing-report.log', text); env.CASEOPS_TEST_SIGNING_REPORT = p; } };
}

test('actual shell orchestration binds portable source/CA receipt, ARM64 ELF and signature evidence without executing a device', t => {
  const f = fixture(t), result = f.run(); assert.equal(result.status, 0, result.stdout + result.stderr);
  const [output] = f.outputs(); assert.ok(output); const receipt = JSON.parse(readFileSync(path.join(output, 'receipt.json')));
  assert.equal(receipt.profile, 'android-local-acceptance'); assert.equal(receipt.devEnabled, false);
  assert.equal(receipt.binaryHash, hash(readFileSync(receipt.artifact))); assert.equal(receipt.publicCaSha256, hash(cert));
  const ref = receipt.androidSecurity.nativeArtifactEvidence, bytes = readFileSync(ref.path); assert.equal(hash(bytes), ref.sha256);
  const proof = JSON.parse(bytes); assert.equal(proof.artifactSha256, receipt.binaryHash); assert.equal(proof.architecture, 'arm64-v8a');
  assert.equal(proof.signatureVerified, true); assert.equal(proof.distributionSigning, false); assert.equal(proof.nativeExecution, 'not-run-by-build-wrapper');
  for (const evidence of proof.evidence) assert.equal(hash(readFileSync(evidence.path)), evidence.sha256);
  const trace = readFileSync(f.trace, 'utf8'); assert.match(trace, /prebuild.*--platform.*android.*--no-install/);
  assert.match(trace, /assembleLocalAcceptance.*reactNativeArchitectures=arm64-v8a/); assert.match(trace, /android.builder.sdkDownload=false/);
  assert.match(trace, /org.gradle.java.installations.auto-download=false/); assert.doesNotMatch(trace, /adb|emulator|--licenses|sdkmanager|expo.*start/);
  assert.match(readFileSync(path.join(output, 'gradle-wrapper-gradle-wrapper.properties'), 'utf8'),
    /^distributionSha256Sum=b2e9488498a2495d12f499d55c9a16fc48b1961ef051d384e13276e333de9f9b$/m);
});

test('actual preflight order verifies generated public renderer bytes before source snapshots, prebuild and Gradle', t => {
  const f = fixture(t), result = f.run(); assert.equal(result.status, 0, result.stdout + result.stderr);
  for (const input of ['scripts/mobile/prepare-native-links.mjs', 'scripts/mobile/prepare-store-packaging.mjs',
    'apps/mobile/plugins/with-android-security.cjs', 'apps/mobile/plugins/store-build.cjs', 'apps/mobile/plugins/privacy-policy.cjs', 'apps/mobile/plugins/with-privacy-policy.cjs', 'apps/mobile/metro.config.js',
    'apps/web/lib/native-link-policy.cjs', 'apps/web/lib/native-link-policy.d.cts',
    'apps/web/lib/native-link-config.cjs', 'apps/web/lib/native-link-config.d.cts'])
    assert.deepEqual(readFileSync(path.join(f.checkout, input)), readFileSync(path.join(repo, input)), 'EXACT_SHARED_NATIVE_LINK_INPUT_CLOSURE_REQUIRED');
  const stages = readFileSync(f.trace, 'utf8').trim().split('\n').map(line => line.split(':')[0]);
  assert.deepEqual(stages, ['viewer-check', 'viewer-check-result', 'source-snapshot', 'expo', 'gradle', 'source-snapshot']);
  assert.match(readFileSync(f.trace, 'utf8'), /^viewer-check:--check\nviewer-check-result:0\n/);
  const [output] = f.outputs();
  assert.match(readFileSync(path.join(output, 'viewer-assets-check.log'), 'utf8'), /PDF\.js 6\.4\.299: verified 4 deterministic public outputs/);
  assert.ok(existsSync(path.join(output, 'before.json')) && existsSync(path.join(output, 'receipt.json')));
});

test('stale generated public renderer is refused without rewriting it or capturing a build source snapshot', t => {
  const f = fixture(t), generated = path.join(f.checkout, 'apps/mobile/src/viewer/generated/renderer-runtime-source.ts');
  const stale = readFileSync(generated, 'utf8') + '// Deliberately stale public output in this offline fixture.\n';
  writeFileSync(generated, stale);
  // A clean committed stale output reproduces the gap that a source hash alone
  // cannot detect: the generated bytes must match their canonical program.
  execFileSync('git', ['add', 'apps/mobile/src/viewer/generated/renderer-runtime-source.ts'], { cwd: f.checkout, stdio: 'pipe' });
  execFileSync('git', ['-c', 'user.name=Offline fixture', '-c', 'user.email=offline@example.invalid', '-c', 'commit.gpgsign=false',
    'commit', '--quiet', '-m', 'Synthetic stale renderer control'], { cwd: f.checkout, stdio: 'pipe' });
  const result = f.run(); assert.notEqual(result.status, 0);
  assert.match(result.stdout + result.stderr, /Stale public asset: renderer-runtime-source\.ts/);
  assert.equal(readFileSync(generated, 'utf8'), stale, 'preflight must not silently regenerate reviewed inputs');
  assert.equal(readFileSync(f.trace, 'utf8'), 'viewer-check:--check\nviewer-check-result:1\n');
  const [output] = f.outputs();
  assert.match(readFileSync(path.join(output, 'viewer-assets-check.log'), 'utf8'), /Stale public asset: renderer-runtime-source\.ts/);
  for (const file of ['before.json', 'check.log', 'prebuild.log', 'gradle.log', 'caseops-local-acceptance-arm64.apk', 'receipt.json'])
    assert.equal(existsSync(path.join(output, file)), false, `${file} must not exist after failed renderer preflight`);
  assert.equal(existsSync(path.join(f.checkout, 'apps/mobile/android')), false);
});

test('actual wrapper orchestration accepts the verbatim SDK37 single V2 signer report', t => {
  assert.equal(hash(SDK37_REPORT), 'f5fc366fe25fab7fe128592e8ae2acd0287095f9ae05a0558681fb0332a88253');
  const f = fixture(t); f.signing(SDK37_REPORT); const result = f.run(); assert.equal(result.status, 0, result.stdout + result.stderr);
  const [output] = f.outputs(), proof = JSON.parse(readFileSync(path.join(output, 'android-native-proof.json')));
  assert.equal(proof.certificateSha256, 'a78b62a5165b4494b2fead9e76a280d22d937fee6251aece599446b2ea319b04');
});

test('actual wrapper rejects V1-only, duplicated and mixed SDK37 signer reports before receipt', t => {
  const certificate = 'a78b62a5165b4494b2fead9e76a280d22d937fee6251aece599446b2ea319b04';
  for (const text of [SDK37_REPORT.replace('v2): true', 'v2): false'),
    SDK37_REPORT.replaceAll('V2 Signer:', 'V1 Signer:'),
    SDK37_REPORT + `V2 Signer: certificate SHA-256 digest: ${certificate}\n`,
    SDK37_REPORT + `Signer #1 certificate SHA-256 digest: ${certificate}\n`]) {
    const f = fixture(t); f.signing(text); const result = f.run(); assert.notEqual(result.status, 0);
    assert.match(result.stdout + result.stderr, /APK_V2_SIGNATURE_REQUIRED|ONE_APK_SIGNER_REQUIRED/);
    const [output] = f.outputs(); assert.equal(existsSync(path.join(output, 'receipt.json')), false);
  }
});

test('nonzero Gradle diagnostics remain retained and cannot produce a receipt', t => {
  const f = fixture(t, { CASEOPS_TEST_GRADLE_EXIT: '7' }), result = f.run(); assert.equal(result.status, 7);
  const [output] = f.outputs(); assert.match(readFileSync(path.join(output, 'gradle.log'), 'utf8'), /RETAINED_GRADLE_FAILURE/);
  assert.equal(existsSync(path.join(output, 'receipt.json')), false);
});

for (const [label, extra, error] of [
  ['x86 library path despite claimed ARM64 badging', { CASEOPS_TEST_ABI: 'x86_64' }, /ARM64_ONLY_NATIVE_LIBRARIES_REQUIRED/],
  ['x86 ELF hidden in an ARM64 library path', { CASEOPS_TEST_ELF_MACHINE: '62' }, /AARCH64_SHARED_ELF_REQUIRED/],
  ['failed signature verifier despite successful-looking stdout', { CASEOPS_TEST_SIGNER_EXIT: '9' }, null],
  ['APK mutation after signature verification', { CASEOPS_TEST_MUTATE_APK: '1' }, /APK_CHANGED_DURING_SDK_INSPECTION/],
  ['source mutation after the actual preflight', { CASEOPS_TEST_MUTATE_SOURCE: '1' }, /SOURCE_OR_CONFIGURATION_CHANGED_DURING_BUILD/],
  ['policy reader mutation after the actual preflight', { CASEOPS_TEST_MUTATE_POLICY_HELPER: 'privacy-policy.cjs' }, /SOURCE_OR_CONFIGURATION_CHANGED_DURING_BUILD/],
  ['policy native plugin mutation after the actual preflight', { CASEOPS_TEST_MUTATE_POLICY_HELPER: 'with-privacy-policy.cjs' }, /SOURCE_OR_CONFIGURATION_CHANGED_DURING_BUILD/],
]) test(`orchestrator rejects ${label} and retains the failed candidate`, t => {
  const f = fixture(t, extra), result = f.run(); assert.notEqual(result.status, 0);
  if (error) assert.match(result.stdout + result.stderr, error);
  const [output] = f.outputs(); assert.ok(output); assert.equal(existsSync(path.join(output, 'receipt.json')), false);
  assert.ok(existsSync(path.join(output, 'caseops-local-acceptance-arm64.apk')));
});

test('non-Mac host and mismatched SDK pins fail before any prebuild or Gradle command', t => {
  const f = fixture(t, { CASEOPS_TEST_OS: 'Linux' }); assert.notEqual(f.run().status, 0); assert.equal(readFileSync(f.trace, 'utf8'), '');
  f.env.CASEOPS_TEST_OS = 'Darwin'; writeFileSync(path.join(f.root, 'sdk/ndk/27.1.12297006/source.properties'), 'Pkg.Revision=28.0.0\n');
  const failed = f.run(); assert.notEqual(failed.status, 0); assert.match(failed.stderr, /PINNED_ANDROID_SDK_PACKAGE_REQUIRED/);
  assert.equal(readFileSync(f.trace, 'utf8'), ''); assert.equal(f.outputs().length, 0);
});

test('missing transitive AGP Build Tools36 fails before prebuild despite root Build Tools37 being present', t => {
  const f = fixture(t); rmSync(path.join(f.root, 'sdk/build-tools/36.0.0/source.properties'));
  assert.equal(existsSync(path.join(f.root, 'sdk/build-tools/37.0.0/source.properties')), true);
  const failed = f.run(); assert.notEqual(failed.status, 0);
  assert.match(failed.stderr, /PINNED_ANDROID_SDK_PACKAGE_REQUIRED: build-tools\/36\.0\.0/);
  assert.equal(readFileSync(f.trace, 'utf8'), ''); assert.equal(f.outputs().length, 0);
});


function androidRoleInput(t) {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'caseops-android-role-'))); chmodSync(root, 0o700); t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'public-input'), data = Buffer.from('finite owned public role input'); writeFileSync(file, data, { flag: 'wx', mode: 0o600 });
  return { root, file, data, ref: { path: file, sha256: hash(data), sizeBytes: data.length } };
}
const androidNodeRecipe = () => ({ NODE_OPTIONS: '--use-openssl-ca --import=data:text/javascript;base64,REVIEWED', SSL_CERT_FILE: '/owned/node144/roots.pem', SSL_CERT_DIR: '/owned/node144/empty', CASEOPS_HOST_NODE_TRUST_POLICY_FILE: '/owned/node144/policy.json', CASEOPS_HOST_NODE_TRUST_POLICY_SHA256: 'a'.repeat(64) });
test('Android Gradle role keeps exact canonical argv and rejects alternate toolchain homes', () => {
  assert.deepEqual(androidGradleArguments(), ['./gradlew', ':app:assembleLocalAcceptance', '-PreactNativeArchitectures=arm64-v8a', '-Pandroid.compileSdkVersion=37', '-Pandroid.buildToolsVersion=37.0.0', '-Pandroid.ndkVersion=27.1.12297006', '-Pandroid.cmakeVersion=3.30.5', '-Pandroid.builder.sdkDownload=false', '-Dorg.gradle.java.installations.paths=/Users/sanjeevkumar/.cache/caseops-mobile/native-release-20261111-ZzEIol4V/official-temurin-jdk-refresh-20261123-01/installed/jdk-17.0.21.1+2/Contents/Home,/Users/sanjeevkumar/.cache/caseops-mobile/native-release-20261111-ZzEIol4V/official-temurin-jdk-refresh-20261123-01/installed/jdk-21.0.13.1+2/Contents/Home', '-Dorg.gradle.java.installations.auto-download=false', '--no-daemon', '--max-workers=2', '--console=plain']);
  assert.throws(() => androidGradleArguments('/unadmitted/JDK21'), /ANDROID_HOST_JAVA21/);
});
test('Android Java-neutral environment removes only the fully matched Node recipe before JDK admission', () => {
  const node = androidNodeRecipe(), original = { HOME: '/owned/home', PATH: '/owned/shim:/usr/bin:/bin', ...node, EXPO_PUBLIC_API_ORIGIN: 'https://10.0.2.2:9443' }, result = neutralAndroidGradleEnvironment(original, node);
  assert.deepEqual(result, { HOME: '/owned/home', PATH: '/owned/shim:/usr/bin:/bin', EXPO_PUBLIC_API_ORIGIN: 'https://10.0.2.2:9443' }); assert.equal(original.SSL_CERT_FILE, '/owned/node144/roots.pem');
});
test('Android role rebinding refuses mismatched missing lowercase additive Java proxy and CMake trust fields', () => {
  const node = androidNodeRecipe();
  for (const extra of [{ SSL_CERT_FILE: '/unadmitted/roots.pem' }, { NODE_OPTIONS: '--use-bundled-ca' }, { JAVA_TOOL_OPTIONS: '-Dunadmitted=true' }, { CASEOPS_HOST_PLATFORM_TRUST_POLICY_FILE: '/foreign/policy' }, { NODE_PATH: '/foreign/modules' }, { JAVA_OPTS: '-Dforeign=true' }, { GRADLE_OPTS: '-Dforeign=true' }, { CLASSPATH: '/foreign/code' }, { NODE_EXTRA_CA_CERTS: '/foreign/ca' }, { ssl_cert_file: '/foreign/ca' }, { HTTPS_PROXY: 'http://127.0.0.1:1' }, { CMAKE_TLS_VERIFY: '0' }, { CMAKE_TLS_CAINFO: '/foreign/ca' }, { CURL_SSL_BACKEND: 'foreign' }]) assert.throws(() => neutralAndroidGradleEnvironment({ ...node, ...extra }, node), /ANDROID_HOST_CROSS_ROLE_OVERRIDE/);
  const missing = { ...node }; delete missing.SSL_CERT_DIR; assert.throws(() => neutralAndroidGradleEnvironment(missing, node), /ANDROID_HOST_NODE_RECIPE_REQUIRED/);
});
test('Android role PATH binding rejects dropped shadowed duplicated and relative shim scopes', () => {
  const shim = '/owned/role/node', sourcePath = '/usr/bin:/bin';
  assertAndroidNodePath({ PATH: '/owned/role:/usr/bin:/bin' }, shim, sourcePath);
  for (const actual of ['/usr/bin:/bin', '/foreign:/owned/role:/usr/bin:/bin', '/owned/role:/usr/bin:/bin:/foreign']) assert.throws(() => assertAndroidNodePath({ PATH: actual }, shim, sourcePath), /ANDROID_HOST_NODE_SHIM_PATH_REQUIRED/);
  for (const invalid of ['/owned/role:/usr/bin', '.:/usr/bin', '/usr/bin::/bin', '/usr/bin\n/bin']) assert.throws(() => assertAndroidNodePath({ PATH: '/owned/role:' + invalid }, shim, invalid), /ANDROID_HOST_SOURCE_PATH/);
});

function wrapperJavaPathFixture(t) {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'caseops-wrapper-java-path-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const role = path.join(root, 'role'), javaHome = path.join(root, 'jdk21'), foreign = path.join(root, 'foreign');
  for (const directory of [role, path.join(javaHome, 'bin'), foreign]) mkdirSync(directory, { recursive: true, mode: 0o700 });
  for (const file of [path.join(javaHome, 'bin/java'), path.join(foreign, 'java')])
    writeFileSync(file, '#!/bin/bash\necho JAVA_MUST_NOT_EXECUTE >&2\nexit 99\n', { mode: 0o700, flag: 'wx' });
  const source = readFileSync(new URL('./build-android-local-acceptance.sh', import.meta.url), 'utf8');
  const block = /^if \[\[ -n "\$\{CASEOPS_ANDROID_HOST_POLICY_FILE:-\}" \|\| -n "\$\{CASEOPS_ANDROID_HOST_POLICY_SHA256:-\}" \]\]; then\n[\s\S]*?^fi$/m.exec(source)?.[0];
  assert.ok(block, 'ACTUAL_WRAPPER_ROLE_PATH_BRANCH_REQUIRED');
  const sourcePath = path.join(javaHome, 'bin') + ':/usr/bin:/bin';
  const environment = { PATH: role + ':' + sourcePath, JAVA_HOME: javaHome,
    CASEOPS_ANDROID_HOST_POLICY_FILE: path.join(role, 'policy.json'), CASEOPS_ANDROID_HOST_POLICY_SHA256: 'a'.repeat(64) };
  const run = extra => spawnSync('/bin/bash', ['--noprofile', '--norc', '-c', block + '\nprintf "%s" "$PATH"'],
    { env: { ...environment, ...extra }, encoding: 'utf8', timeout: 5000, maxBuffer: 8192 });
  return { role, javaHome, foreign, sourcePath, environment, run };
}
test('actual Bash wrapper preserves admitted Node shim PATH and pinned Java selection together', t => {
  const f = wrapperJavaPathFixture(t), result = f.run({});
  assert.equal(result.status, 0, result.stderr); assert.equal(result.stderr, '');
  assert.equal(result.stdout, f.environment.PATH);
  assertAndroidNodePath({ PATH: result.stdout }, path.join(f.role, 'node'), f.sourcePath);
});
test('actual Bash wrapper retains standalone Java precedence when no role is supplied', t => {
  const f = wrapperJavaPathFixture(t), original = '/usr/bin:/bin';
  const result = f.run({ PATH: original, CASEOPS_ANDROID_HOST_POLICY_FILE: '', CASEOPS_ANDROID_HOST_POLICY_SHA256: '' });
  assert.equal(result.status, 0, result.stderr); assert.equal(result.stderr, '');
  assert.equal(result.stdout, path.join(f.javaHome, 'bin') + ':' + original);
});
test('actual Bash wrapper refuses foreign missing and half-supplied admitted Java or policy paths', t => {
  const f = wrapperJavaPathFixture(t);
  for (const extra of [{ PATH: f.role + ':' + f.foreign + ':' + f.sourcePath },
    { PATH: f.role + ':/usr/bin:/bin' }, { CASEOPS_ANDROID_HOST_POLICY_FILE: '' }, { CASEOPS_ANDROID_HOST_POLICY_SHA256: '' }]) {
    const result = f.run(extra); assert.notEqual(result.status, 0); assert.equal(result.stdout, '');
    assert.match(result.stderr, /ADMITTED_ANDROID_JAVA_PATH_REQUIRED|Supply the admitted Android role policy|Supply its exact SHA256/);
    assert.doesNotMatch(result.stderr, /JAVA_MUST_NOT_EXECUTE/);
  }
  for (const PATH of [f.foreign + ':' + f.environment.PATH, f.environment.PATH + ':' + f.role])
    assert.throws(() => assertAndroidNodePath({ PATH }, path.join(f.role, 'node'), f.sourcePath), /ANDROID_HOST_NODE_SHIM_PATH_REQUIRED/);
});
test('Android public role reader binds both reference shapes to the same owned descriptor and closes it', t => {
  const f = androidRoleInput(t); if (typeof process.getuid !== 'function') { assert.throws(() => readAndroidHostInput(f.ref), /ANDROID_HOST_REFERENCE/); return; }
  const open = fs.openSync, descriptors = []; fs.openSync = (...args) => { const fd = open(...args); descriptors.push(fd); return fd; };
  try { assert.deepEqual(readAndroidHostInput(f.ref), f.data); assert.deepEqual(readAndroidHostInput({ path: f.file, sha256: f.ref.sha256 }), f.data); }
  finally { fs.openSync = open; } for (const fd of descriptors) assert.throws(() => fs.fstatSync(fd), { code: 'EBADF' });
});
test('Android role reader rejects owned hardlinks and symlinks with zero payload reads', t => {
  const f = androidRoleInput(t); if (typeof process.getuid !== 'function') { assert.throws(() => readAndroidHostInput(f.ref), /ANDROID_HOST_REFERENCE/); return; }
  const read = fs.readSync, link = path.join(f.root, 'alias'); let reads = 0; fs.readSync = (...args) => { reads++; return read(...args); };
  try { fs.linkSync(f.file, link); assert.throws(() => readAndroidHostInput(f.ref), /ANDROID_HOST_FILE/); fs.unlinkSync(link); fs.symlinkSync(f.file, link); assert.throws(() => readAndroidHostInput({ ...f.ref, path: link })); assert.equal(reads, 0); }
  finally { fs.readSync = read; }
});
test('Android role reader refuses same-owner replacement between opened and named admission before bytes', t => {
  const f = androidRoleInput(t); if (typeof process.getuid !== 'function') { assert.throws(() => readAndroidHostInput(f.ref), /ANDROID_HOST_REFERENCE/); return; }
  const fstat = fs.fstatSync, read = fs.readSync, open = fs.openSync; let changed = false, reads = 0, descriptor;
  fs.openSync = (...args) => descriptor = open(...args); fs.fstatSync = (...args) => { const state = fstat(...args); if (!changed) { changed = true; fs.renameSync(f.file, f.file + '-original'); writeFileSync(f.file, f.data, { flag: 'wx', mode: 0o600 }); } return state; }; fs.readSync = (...args) => { reads++; return read(...args); };
  try { assert.throws(() => readAndroidHostInput(f.ref), /ANDROID_HOST_FILE/); assert.equal(reads, 0); }
  finally { fs.fstatSync = fstat; fs.readSync = read; fs.openSync = open; } assert.throws(() => fs.fstatSync(descriptor), { code: 'EBADF' });
});
test('Android role reader bounds a growing file at admitted size plus one and refuses changed content', t => {
  const f = androidRoleInput(t); if (typeof process.getuid !== 'function') { assert.throws(() => readAndroidHostInput(f.ref), /ANDROID_HOST_REFERENCE/); return; }
  const read = fs.readSync; let bytes = 0, changed = false;
  fs.readSync = (...args) => { if (!changed) { changed = true; fs.appendFileSync(f.file, Buffer.alloc(65536)); } const n = read(...args); bytes += n; return n; };
  try { assert.throws(() => readAndroidHostInput(f.ref), /ANDROID_HOST_INPUT_CHANGED/); assert.equal(bytes, f.data.length + 1); }
  finally { fs.readSync = read; }
});
test('Android role reader refuses a late parent link even when it still names the same inode and bytes', t => {
  const f = androidRoleInput(t); if (typeof process.getuid !== 'function') { assert.throws(() => readAndroidHostInput(f.ref), /ANDROID_HOST_REFERENCE/); return; }
  const child = path.join(f.root, 'child'), saved = path.join(f.root, 'saved'); mkdirSync(child, { mode: 0o700 }); fs.renameSync(f.file, path.join(child, 'input')); const reference = { ...f.ref, path: path.join(child, 'input') }, read = fs.readSync; let changed = false;
  fs.readSync = (...args) => { const n = read(...args); if (!changed) { changed = true; fs.renameSync(child, saved); fs.symlinkSync(saved, child, 'dir'); } return n; };
  try { assert.throws(() => readAndroidHostInput(reference), /ANDROID_HOST_INPUT_CHANGED/); }
  finally { fs.readSync = read; }
});
test('Android role input bounds and expired deadline refuse before reading payload', t => {
  const f = androidRoleInput(t), read = fs.readSync; let reads = 0; fs.readSync = (...args) => { reads++; return read(...args); };
  try { assert.throws(() => readAndroidHostInput(f.ref, { limit: 1 })); assert.throws(() => readAndroidHostInput(f.ref, { end: performance.now() - 1 })); assert.equal(reads, 0); }
  finally { fs.readSync = read; }
});
function actualAndroidNodeShim(t) {
  const f = androidRoleInput(t), prepared = prepareHostNodeTrust({ directory: path.join(f.root, 'node-policy'), environment: {} }), sharedRef = { path: path.join(f.root, 'shared-policy.json'), sha256: 'b'.repeat(64), sizeBytes: 1 }, javaOptions = '-Djavax.net.ssl.trustStore=/owned/shared117 -Djavax.net.ssl.trustStoreType=PKCS12 -Djavax.net.ssl.trustStorePassword=changeit -Duser.home=' + f.root, shim = path.join(f.root, 'node');
  writeFileSync(shim, renderAndroidNodeShim(process.execPath, prepared.environment, sharedRef, javaOptions), { flag: 'wx', mode: 0o500 });
  const environment = { HOME: f.root, TMPDIR: f.root, PATH: '/usr/bin:/bin', JAVA_TOOL_OPTIONS: javaOptions, CASEOPS_HOST_PLATFORM_TRUST_POLICY_FILE: sharedRef.path, CASEOPS_HOST_PLATFORM_TRUST_POLICY_SHA256: sharedRef.sha256 };
  return { ...f, prepared, sharedRef, javaOptions, shim, environment };
}
function actualAndroidNodeEntries(f) {
  const bytes = readAndroidHostInput(f.prepared.descriptor.runtimeSource.helper), helper = 'data:text/javascript;base64,' + bytes.toString('base64'); bytes.fill(0);
  // Public fixture data travels as data, never as JSON interpolated into code.
  f.environment.CASEOPS_ANDROID_TEST_HELPER = helper;
  f.environment.CASEOPS_ANDROID_TEST_POLICY = JSON.stringify({ policyRef: f.prepared.policyRef, role: 'base' });
  const verification = "let verification;try{const value=assertHostNodeTrust(JSON.parse(process.env.CASEOPS_ANDROID_TEST_POLICY));verification={expected:value.expectedDefaultCount,verified:value.defaultEnumerationVerified};}catch(error){verification={refusal:error.message};}const facts={count:tls.getCACertificates('default').length,java:process.env.JAVA_TOOL_OPTIONS??null,...verification};";
  const report = "import tls from 'node:tls';const {assertHostNodeTrust}=await import(process.env.CASEOPS_ANDROID_TEST_HELPER);" + verification;
  writeFileSync(path.join(f.root, 'worker.mjs'), report + "import {parentPort} from 'node:worker_threads';parentPort.postMessage(facts);", { flag: 'wx', mode: 0o600 });
  writeFileSync(path.join(f.root, 'fork.mjs'), report + 'console.log(JSON.stringify(facts));', { flag: 'wx', mode: 0o600 });
  function cjsWorker(require) {
    const tls = require('node:tls'), { parentPort } = require('node:worker_threads');
    import(process.env.CASEOPS_ANDROID_TEST_HELPER).then(({ assertHostNodeTrust }) => {
      let verification;
      try {
        const value = assertHostNodeTrust(JSON.parse(process.env.CASEOPS_ANDROID_TEST_POLICY));
        verification = { expected: value.expectedDefaultCount, verified: value.defaultEnumerationVerified };
      } catch (error) { verification = { refusal: error.message }; }
      parentPort.postMessage({ count: tls.getCACertificates('default').length, java: process.env.JAVA_TOOL_OPTIONS ?? null, ...verification });
    }).catch(error => { throw error; });
  }
  // Only this fixed function body becomes code; both Worker forms share it.
  const cjs = '(' + cjsWorker.toString() + ')(require);';
  writeFileSync(path.join(f.root, 'worker.cjs'), cjs, { flag: 'wx', mode: 0o600 });
  const parent = report + `import {Worker} from 'node:worker_threads';import {spawnSync} from 'node:child_process';import {fileURLToPath} from 'node:url';const execute=(entry,options)=>new Promise((resolve,reject)=>{const w=new Worker(entry,options);w.once('message',resolve);w.once('error',reject)});const worker=await execute(new URL('./worker.mjs',import.meta.url),{});const fileEmpty=await execute(new URL('./worker.mjs',import.meta.url),{execArgv:[]});const cjsFile=await execute(new URL('./worker.cjs',import.meta.url),{eval:false});const evalMain=(${cjsWorker.toString()});const cjsEval=await execute('('+evalMain.toString()+')(require);',{eval:true,execArgv:[]});const child=spawnSync(process.execPath,[fileURLToPath(new URL('./fork.mjs',import.meta.url))],{encoding:'utf8',timeout:5000,maxBuffer:8192});if(child.status!==0)throw Error('FORK_REFUSED');console.log(JSON.stringify({...facts,worker,fileEmpty,cjsFile,cjsEval,fork:JSON.parse(child.stdout)}));`;
  const entry = path.join(f.root, 'parent.mjs'); writeFileSync(entry, parent, { flag: 'wx', mode: 0o600 }); return entry;
}
let androidWorkerComposition;
function actualAndroidWorkerFacts(t) {
  // One bounded actual composition exercises every named constructor once.
  // Retain public immutable facts for the distinct assertions, not live files.
  if (androidWorkerComposition) { if (Object.hasOwn(androidWorkerComposition, 'error')) throw androidWorkerComposition.error; return androidWorkerComposition.facts; }
  androidWorkerComposition = {};
  try {
    const f = actualAndroidNodeShim(t), entry = actualAndroidNodeEntries(f), result = spawnSync(f.shim, [entry], { env: f.environment, encoding: 'utf8', timeout: 15000, maxBuffer: 65536 }); assert.equal(result.status, 0, result.stderr);
    const facts = JSON.parse(result.stdout); for (const value of Object.values(facts)) if (value && typeof value === 'object') Object.freeze(value); Object.freeze(facts);
    androidWorkerComposition.facts = facts; return facts;
  } catch (error) { androidWorkerComposition.error = error; throw error; }
}
test('actual Android Node shim rebinds Node144 for Workers and process.execPath forks while removing Java fields', t => {
  if (typeof process.getuid !== 'function') { assert.throws(() => readAndroidHostInput({ path: '/unread', sha256: 'a'.repeat(64), sizeBytes: 1 }), /ANDROID_HOST_REFERENCE/); return; }
  const result = actualAndroidWorkerFacts(t);
  const expected = { count: 118, java: null, expected: 118, verified: true };
  assert.deepEqual({ count: result.count, java: result.java, expected: result.expected, verified: result.verified, worker: result.worker, fork: result.fork }, { ...expected, worker: expected, fork: expected });
});
test('actual Android file Worker retains the effective Node144 default with empty execArgv', t => {
  if (typeof process.getuid !== 'function') { assert.throws(() => readAndroidHostInput({ path: '/unread', sha256: 'a'.repeat(64), sizeBytes: 1 }), /ANDROID_HOST_REFERENCE/); return; }
  const result = actualAndroidWorkerFacts(t);
  const expected = { count: 118, java: null, expected: 118, verified: true };
  assert.deepEqual(result.fileEmpty, expected);
});
test('actual Android CJS file Worker retains the effective Node144 default with eval false', t => {
  if (typeof process.getuid !== 'function') { assert.throws(() => readAndroidHostInput({ path: '/unread', sha256: 'a'.repeat(64), sizeBytes: 1 }), /ANDROID_HOST_REFERENCE/); return; }
  assert.deepEqual(actualAndroidWorkerFacts(t).cjsFile, { count: 118, java: null, expected: 118, verified: true });
});
test('actual Android CJS eval Worker with empty execArgv refuses the required effective Node144 default', t => {
  if (typeof process.getuid !== 'function') { assert.throws(() => readAndroidHostInput({ path: '/unread', sha256: 'a'.repeat(64), sizeBytes: 1 }), /ANDROID_HOST_REFERENCE/); return; }
  // An empty OpenSSL enumeration is not a claim that TLS verification is off.
  // It fails this exact selected-default requirement before any HTTP request.
  assert.deepEqual(actualAndroidWorkerFacts(t).cjsEval, { count: 0, java: null, refusal: 'HOST_TRUST_EFFECTIVE_DEFAULT_MISMATCH' });
});
test('actual Android Node shim rejects conflicting Node Java CMake and extra CA state before target execution', t => {
  if (typeof process.getuid !== 'function') { assert.throws(() => readAndroidHostInput({ path: '/unread', sha256: 'a'.repeat(64), sizeBytes: 1 }), /ANDROID_HOST_REFERENCE/); return; }
  const f = actualAndroidNodeShim(t), sentinel = path.join(f.root, 'unreached');
  for (const extra of [{ NODE_OPTIONS: '--use-bundled-ca' }, { JAVA_TOOL_OPTIONS: '-Dforeign=true' }, { JAVA_TOOL_OPTIONS: f.javaOptions.replace(' -Duser.home=' + f.root, '') }, { NODE_PATH: '/foreign/modules' }, { JAVA_OPTS: '-Dforeign=true' }, { GRADLE_OPTS: '-Dforeign=true' }, { CLASSPATH: '/foreign/code' }, { CMAKE_TLS_VERIFY: '0' }, { NODE_EXTRA_CA_CERTS: '/unadmitted/ca' }]) {
    const result = spawnSync(f.shim, ['--eval', `require('node:fs').writeFileSync(${JSON.stringify(sentinel)},'unexpected')`], { env: { ...f.environment, ...extra }, timeout: 5000, encoding: 'utf8', maxBuffer: 8192 }); assert.equal(result.status, 37); assert.equal(existsSync(sentinel), false);
  }
});
function runApkHandoffPublicControls(sdkSource) {
  const begin = sdkSource.indexOf('export function readAndroidApkInspectionHandoff('), finish = sdkSource.indexOf('async function dispatchMaintainedGradleChild(', begin);
  assert.ok(begin >= 0 && finish > begin, 'PUBLIC_COMPLETE_APK_READER');
  const selected = sdkSource.slice(begin, finish).replace(/^export /, '');
  const supportBegin = sdkSource.indexOf('function owned('), supportEnd = sdkSource.indexOf('function parents(', supportBegin);
  const support = sdkSource.slice(supportBegin, supportEnd);
  assert.ok(supportBegin >= 0 && supportEnd > supportBegin);
  const base = path.resolve('PUBLIC_APK_HANDOFF_NO_PRIVATE_IO'), root = path.join(base, 'source'), installed = path.join(base, 'installed');
  const frames = ['dev','ino','mode','uid','gid','nlink','size','mtimeNs','ctimeNs'], hash = b => createHash('sha256').update(b).digest('hex');
  const exact = (value, fields) => assert.ok(value && typeof value === 'object' && !Array.isArray(value) && JSON.stringify(Object.keys(value).sort()) === JSON.stringify([...fields].sort()), 'ANDROID_SDK_EXACT_SCHEMA');
  const same = (a,b) => frames.every(k => a[k] === b[k]);
  const canonical = v => typeof v === 'string' && path.isAbsolute(v) && path.resolve(v) === v && !/[\0\r\n]/.test(v);
  const ids = [];
  const scenarios = [
    ['positive',null],['wrong-policy','ANDROID_APK_FIXED_POLICY'],['unknown-generation','PUBLIC_UNKNOWN_GENERATION'],
    ['wrong-lease-path','ANDROID_APK_FIXED_LEASE_PATH'],['wrong-lease-hash','ANDROID_APK_HANDOFF_HASH'],
    ['nonprivate-mode','ANDROID_SDK_MEMBER_OWNERSHIP'],['hard-link','ANDROID_SDK_MEMBER_OWNERSHIP'],['symlink','ANDROID_SDK_MEMBER_OWNERSHIP'],
    ['wrong-source-root','ANDROID_APK_SOURCE_BOUND_HANDOFF'],['wrong-manifest','ANDROID_APK_SOURCE_BOUND_HANDOFF'],
    ['expired','ANDROID_APK_ORIGINAL_OWNER_WINDOW'],['extended-hard','ANDROID_APK_ORIGINAL_OWNER_WINDOW'],
    ['wrong-purpose','ANDROID_APK_EXACT_PURPOSE'],['foreign-source-path','ANDROID_APK_FIXED_PURPOSE_SOURCE'],
    ['extra-handoff-field','ANDROID_SDK_EXACT_SCHEMA'],['wrong-parent-pid','ANDROID_APK_PARENT_LEASE_REQUIRED'],
    ['growth','ANDROID_APK_HANDOFF_GROWTH'],['changed-final-frame','ANDROID_APK_HANDOFF_CHANGED']
  ];
  for (const [mode, expected] of scenarios) {
    const policy = {path:path.join(base,'policy.json'),sha256:'a'.repeat(64),sizeBytes:1};
    const fixedRef = name => ({path:path.join(root,'scripts/mobile',name),sha256:'b'.repeat(64),sizeBytes:1});
    const value = {kind:'caseops-sdk-exclusive-use-v1',generationId:'public-fixed',ownerPid:12345,handoff:{sourceRoot:root,hostPolicySha256:policy.sha256,manifestSha256:'c'.repeat(64),qualifiedParentPython:{kind:'caseops-maintained-parent-python31318-v1',leaseOwnerPid:12345,parentRuntimeFinalRequired:true},apkInspection:{kind:'caseops-apk-contents-inspection-v1',purpose:'APK_CONTENTS_INSPECTION',source:fixedRef('inspect-android-local-apk.py'),entry:fixedRef('android-apk-inspection.mjs'),wrapper:fixedRef('build-android-local-acceptance.sh'),buildRoot:path.join(base,'builds')},workEndNs:'2000000000',hardEndNs:'32000000000'}};
    if(mode==='wrong-source-root')value.handoff.sourceRoot=base;
    if(mode==='wrong-manifest')value.handoff.manifestSha256='d'.repeat(64);
    if(mode==='expired'){value.handoff.workEndNs='1000000000';value.handoff.hardEndNs='31000000000';}
    if(mode==='extended-hard')value.handoff.hardEndNs='33000000000';
    if(mode==='wrong-purpose')value.handoff.apkInspection.purpose='QA_MERGED_MANIFEST';
    if(mode==='foreign-source-path')value.handoff.apkInspection.source.path=path.join(base,'foreign.py');
    if(mode==='extra-handoff-field')value.handoff.extra=true;
    if(mode==='wrong-parent-pid')value.handoff.qualifiedParentPython.leaseOwnerPid=54321;
    const raw=Buffer.from(JSON.stringify(value)+'\n'),reference={path:installed+'.use',sha256:hash(raw),sizeBytes:raw.length};
    if(mode==='wrong-lease-path')reference.path=path.join(base,'foreign.use');
    if(mode==='wrong-lease-hash')reference.sha256='0'.repeat(64);
    const env={CASEOPS_ANDROID_HOST_POLICY_FILE:policy.path,CASEOPS_ANDROID_HOST_POLICY_SHA256:policy.sha256,CASEOPS_ANDROID_MAINTAINED_SDK_GENERATION:mode==='unknown-generation'?'unknown':'public-fixed',CASEOPS_ANDROID_MAINTAINED_SDK_LEASE_REF:JSON.stringify(reference)};
    if(mode==='wrong-policy')env.CASEOPS_ANDROID_HOST_POLICY_SHA256='e'.repeat(64);
    const native={dev:1n,ino:2n,mode:mode==='nonprivate-mode'?0o100422n:0o100400n,uid:1234n,gid:1234n,nlink:mode==='hard-link'?2n:1n,size:BigInt(raw.length),mtimeNs:1n,ctimeNs:1n,isFile:()=>true,isDirectory:()=>false,isSymbolicLink:()=>mode==='symlink'};
    let observations=0,reads=0;
    const fakeFs={fstatSync(fd){assert.equal(fd,3);observations++;return mode==='changed-final-frame'&&observations>1?{...native,ctimeNs:2n}:native;},lstatSync(file){assert.equal(file,reference.path);return native;},readSync(fd,b,off,length,position){assert.equal(fd,3);reads++;if(position===raw.length){if(mode==='growth'){b[off]=89;return 1;}return 0;}const n=Math.min(length,raw.length-position);raw.copy(b,off,position,position+n);return n;}};
    const proc={env,getuid:()=>1234,hrtime:{bigint:()=>1000000000n}};
    const generation=id=>{assert.equal(id,'public-fixed','PUBLIC_UNKNOWN_GENERATION');return{installationRoot:installed,installationManifest:{path:path.join(base,'manifest.json'),sha256:'c'.repeat(64),sizeBytes:1}};};
    const reader=compileFunction(support+'\n'+selected+'\nreturn readAndroidApkInspectionHandoff;', ['fs','assert','path','createHash','generation','canonical','HASH','SOURCE_ROOT','same','exact','FRAME','ANDROID_SDK_LEASE_SCOPE','process','TextDecoder','Buffer'])(fakeFs,assert,path,createHash,generation,canonical,/^[a-f0-9]{64}$/,root,same,exact,frames,{lockBytes:16384},proc,TextDecoder,Buffer);
    if(expected)assert.throws(()=>reader(policy),e=>String(e.message).includes(expected),mode);
    else {const out=reader(policy);assert.equal(out.handoff.apkInspection.purpose,'APK_CONTENTS_INSPECTION');assert.equal(out.leaseFrame9.length,9);assert.equal(out.definition.installationRoot,installed);assert.equal(observations,2);assert.ok(reads>=2);}
    ids.push(mode);
  }
  return {passed:true,ids,completeSelectedCallable:true,explicitPublicRegistryFSAndClockDoubles:true,nativeConstructors:0,privateSDKAccess:false};
}

test('Android role helper and marked init inputs are in the actual wrapper source and fixture-copy closure', () => {
  const source = readFileSync(new URL('./source-snapshot.mjs', import.meta.url), 'utf8'), wrapper = readFileSync(new URL('./build-android-local-acceptance.sh', import.meta.url), 'utf8');
  for (const file of ['android-host-launch.mjs', 'android-no-paid.gradle', 'host-platform-trust.py', 'fixtures/host-platform-trust/HostPlatformTrust.java', 'android-maintained-sdk-supervisor.mjs', 'verify-maintained-sdk-cleanup.py', 'maintained-sdk-producer', 'android-apk-inspection.mjs', 'inspect-android-local-apk.py']) assert.ok(source.includes('scripts/mobile/' + file));
  assert.match(wrapper, /node "\$repo\/scripts\/mobile\/android-host-launch\.mjs" gradle -- "\$\{gradle_command\[@\]\}"/);
  assert.doesNotMatch(wrapper, /gradlew\.original|sed .*gradlew|mv .*gradlew/);
  const guards = runApkHandoffPublicControls(readFileSync(new URL('./android-maintained-sdk.mjs', import.meta.url), 'utf8'));
  assert.equal(guards.ids.length, 18); assert.equal(new Set(guards.ids).size, 18);
  assert.equal(guards.nativeConstructors, 0); assert.equal(guards.privateSDKAccess, false);
});


test('Android public reader preserves frozen and primitive body faults when close acknowledgement also fails', t => {
  const f = androidRoleInput(t); if (typeof process.getuid !== 'function') { assert.throws(() => readAndroidHostInput(f.ref), /ANDROID_HOST_REFERENCE/); return; }
  for (const original of [Object.freeze(new Error('synthetic body fault')), undefined]) {
    const read = fs.readSync, close = fs.closeSync, stderr = process.stderr.write; let closed = 0, seen = false; const diagnostics = [];
    fs.readSync = () => { throw original; }; fs.closeSync = fd => { closed++; close(fd); throw new Error('synthetic close acknowledgement failure'); }; process.stderr.write = text => { diagnostics.push(text); return true; };
    try { try { readAndroidHostInput(f.ref); } catch (error) { seen = true; assert.equal(error, original); } assert.equal(seen, true); assert.equal(closed, 1); assert.deepEqual(diagnostics, ['ANDROID_HOST_DESCRIPTOR_CLOSE\n']); }
    finally { fs.readSync = read; fs.closeSync = close; process.stderr.write = stderr; }
  }
});
test('Android role output binds the newly opened file and parent namespace before any payload write', t => {
  const f = androidRoleInput(t); if (typeof process.getuid !== 'function') { assert.throws(() => readAndroidHostInput(f.ref), /ANDROID_HOST_REFERENCE/); return; }
  const child = path.join(f.root, 'child'), moved = path.join(f.root, 'moved'); mkdirSync(child, { mode: 0o700 });
  const fstat = fs.fstatSync, write = fs.writeSync, open = fs.openSync; let changed = false, writes = 0, descriptor;
  fs.openSync = (...args) => descriptor = open(...args);
  fs.fstatSync = (...args) => { const value = fstat(...args); if (!changed) { changed = true; fs.renameSync(child, moved); fs.symlinkSync(moved, child, 'dir'); } return value; };
  fs.writeSync = (...args) => { writes++; return write(...args); };
  try { assert.throws(() => writeAndroidHostOutput(path.join(child, 'output'), f.data), /ANDROID_HOST_OUTPUT_PREWRITE_BINDING|ANDROID_HOST_OUTPUT_PREWRITE_NAMESPACE/); assert.equal(writes, 0); }
  finally { fs.fstatSync = fstat; fs.writeSync = write; fs.openSync = open; }
  assert.equal(changed, true); assert.equal(fs.lstatSync(path.join(moved, 'output')).size, 0); assert.throws(() => fs.fstatSync(descriptor), { code: 'EBADF' });
});
test('Android role output handles real partial writes and refuses same-descriptor readback corruption with closure', t => {
  const f = androidRoleInput(t); if (typeof process.getuid !== 'function') { assert.throws(() => readAndroidHostInput(f.ref), /ANDROID_HOST_REFERENCE/); return; }
  const write = fs.writeSync, read = fs.readSync, open = fs.openSync; const descriptors = []; let writes = 0;
  fs.openSync = (...args) => { const fd = open(...args); descriptors.push(fd); return fd; };
  fs.writeSync = (fd, data, offset, length, position) => { writes++; return write(fd, data, offset, Math.min(length, 2), position); };
  let reference;
  try { reference = writeAndroidHostOutput(path.join(f.root, 'partial'), f.data); }
  finally { fs.writeSync = write; fs.openSync = open; }
  assert.ok(writes > 1); assert.equal(reference.sha256, f.ref.sha256); assert.deepEqual(readAndroidHostInput(reference), f.data);
  fs.openSync = (...args) => { const fd = open(...args); descriptors.push(fd); return fd; }; let changed = false;
  fs.readSync = (fd, ...args) => { if (!changed) { changed = true; assert.ok(fs.fstatSync(fd).isFile()); write(fd, Buffer.from('X'), 0, 1, 0); } return read(fd, ...args); };
  try { assert.throws(() => writeAndroidHostOutput(path.join(f.root, 'corrupt'), f.data), /ANDROID_HOST_OUTPUT_CHANGED/); }
  finally { fs.openSync = open; fs.readSync = read; }
  assert.equal(changed, true); for (const fd of descriptors) assert.throws(() => fs.fstatSync(fd), { code: 'EBADF' });
});
function androidJavaHomeBinding(t) {
  const f = androidRoleInput(t), sharedJavaOptions = '-Djavax.net.ssl.trustStore=/owned/shared117 -Djavax.net.ssl.trustStoreType=PKCS12 -Djavax.net.ssl.trustStorePassword=changeit';
  const temporaryParent = path.join(f.root, 'temporary-parent'), temporary = path.join(temporaryParent, 'tmp');
  fs.mkdirSync(temporaryParent, { mode: 0o700 }); fs.mkdirSync(temporary, { mode: 0o700 });
  const identityKeys = ['dev', 'ino', 'mode', 'uid', 'gid'], temporaryState = fs.lstatSync(temporary, { bigint: true }), parents = [];
  for (let parent = path.dirname(temporary);;) {
    const state = fs.lstatSync(parent, { bigint: true }); parents.push([parent, ...identityKeys.map(key => String(state[key]))]);
    if (parent === path.dirname(parent)) break; parent = path.dirname(parent);
  }
  const privateJavaTmp = { path: temporary, identity: identityKeys.map(key => String(temporaryState[key])), namespace: parents };
  const gradlePolicyReference = { path: path.join(f.root, 'policy.json'), sha256: 'a'.repeat(64), sizeBytes: 1 }, binding = { privateJavaHome: f.root, privateJavaTmp, sharedJavaOptions, javaOptions: sharedJavaOptions + ' -Djava.io.tmpdir=' + temporary + ' -Duser.home=' + f.root, gradlePolicyReference };
  const environment = { HOME: f.root, TMPDIR: temporary, JAVA_TOOL_OPTIONS: sharedJavaOptions, CASEOPS_HOST_PLATFORM_TRUST_POLICY_FILE: gradlePolicyReference.path, CASEOPS_HOST_PLATFORM_TRUST_POLICY_SHA256: gradlePolicyReference.sha256 };
  return { ...f, binding, environment, temporary, temporaryParent };
}
test('Android Java home binding first requires the exact shared TLS3 recipe then adds only the owned property', t => {
  const f = androidJavaHomeBinding(t); if (typeof process.getuid !== 'function') { assert.throws(() => bindAndroidJavaHome(f.environment, f.binding)); return; }
  const result = bindAndroidJavaHome(f.environment, f.binding);
  assert.deepEqual(result, { ...f.environment, JAVA_TOOL_OPTIONS: f.binding.sharedJavaOptions + ' -Djava.io.tmpdir=' + f.temporary + ' -Duser.home=' + f.root });
  assert.equal(f.environment.JAVA_TOOL_OPTIONS, f.binding.sharedJavaOptions); assert.equal(Object.keys(result).length, Object.keys(f.environment).length);
});
test('Android Java home binding refuses changed extra missing or previously home-extended shared TLS options', t => {
  const f = androidJavaHomeBinding(t); if (typeof process.getuid !== 'function') { assert.throws(() => bindAndroidJavaHome(f.environment, f.binding)); return; }
  for (const options of [undefined, '', f.binding.javaOptions, f.binding.sharedJavaOptions + ' -Dforeign=true', f.binding.sharedJavaOptions.replace('PKCS12', 'JKS')]) assert.throws(() => bindAndroidJavaHome({ ...f.environment, JAVA_TOOL_OPTIONS: options }, f.binding), /ANDROID_GRADLE_JAVA117_RECIPE/);
  assert.throws(() => bindAndroidJavaHome(f.environment, { ...f.binding, javaOptions: f.binding.javaOptions + ' -Duser.home=/foreign' }), /ANDROID_HOST_BOUND_JAVA_OPTIONS/);
  assert.throws(() => bindAndroidJavaHome(f.environment, { ...f.binding, sharedJavaOptions: f.binding.sharedJavaOptions.replace('PKCS12', 'JKS') }), /ANDROID_HOST_SHARED_JAVA_OPTIONS/);
});
test('Android Java home binding refuses foreign HOME aliases cross-role fields and foreign policy recipes', t => {
  const f = androidJavaHomeBinding(t); if (typeof process.getuid !== 'function') { assert.throws(() => bindAndroidJavaHome(f.environment, f.binding)); return; }
  assert.throws(() => bindAndroidJavaHome({ ...f.environment, HOME: path.dirname(f.root) }, f.binding), /ANDROID_HOST_PRIVATE_JAVA_HOME/);
  const alias = path.join(f.root, 'alias'); fs.symlinkSync(f.root, alias, 'dir'); assert.throws(() => bindAndroidJavaHome({ ...f.environment, HOME: alias }, { ...f.binding, privateJavaHome: alias, javaOptions: f.binding.sharedJavaOptions + ' -Djava.io.tmpdir=' + f.temporary + ' -Duser.home=' + alias }), /ANDROID_HOST_OWNED_DIRECTORY/);
  for (const extra of [{ SSL_CERT_FILE: '/foreign/roots' }, { NODE_OPTIONS: '--use-bundled-ca' }, { JAVA_OPTS: '-Dforeign=true' }, { java_tool_options: f.binding.sharedJavaOptions }]) assert.throws(() => bindAndroidJavaHome({ ...f.environment, ...extra }, f.binding), /ANDROID_HOST_CROSS_ROLE_OVERRIDE/);
  assert.throws(() => bindAndroidJavaHome({ ...f.environment, CASEOPS_HOST_PLATFORM_TRUST_POLICY_SHA256: 'b'.repeat(64) }, f.binding), /ANDROID_GRADLE_POLICY_RECIPE/);
});
// Exact selected host functions run only against these public role/clock/FS/child doubles.
async function platformProbeClockPublicControls() {
  const file = new URL('./android-host-launch.mjs', import.meta.url), fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  const first = fs.fstatSync(fd, { bigint: true }), fields = ['dev','ino','mode','uid','gid','nlink','size','mtimeNs','ctimeNs'];
  const namedSame = value => value.isFile() && !value.isSymbolicLink() && fields.every(key => key === 'dev' && process.platform === 'win32' && value.dev === 0n || value[key] === first[key]);
  assert.ok(first.isFile() && first.nlink === 1n && first.size <= 131072n);
  const fixtureUid = typeof process.getuid === 'function' ? process.getuid() : Number(first.uid);
  try {
    assert.ok(first.uid === BigInt(fixtureUid) && namedSame(fs.lstatSync(file, { bigint: true })));
    const source = fs.readFileSync(fd).toString(), selected = source.slice(source.indexOf('function platformProbePhase('), source.indexOf('/** Fresh shared-JDK admission only.'));
    assert.ok(selected.startsWith('function platformProbePhase(') && selected.includes('async function gradleEnvironment('));
async function vector(mode){
 const events=[],args=[],base=139516779510083n,clock={ns:base,ms:0},py='/PUBLIC_SYNTHETIC_PYTHON_NEVER_EXECUTED',flags=Object.freeze(['-I','-B','-S','-X','pycache_prefix=/PUBLIC_SYNTHETIC_CACHE']),recipe=Object.freeze({kind:'caseops-python31318-platform-probe-v1',python:{path:py,sha256:'a'.repeat(64),sizeBytes:1},flagsPrefix:Object.freeze(['-I','-B','-S','-X']),cache:'EXCLUSIVE_OWNED_0500_SOURCE_ROLE_ONCE'}),fixture={PUBLIC_SYNTHETIC_ROLE:true},failure=new Error('PUBLIC_BODY_FAILURE'),cleanup=new Error('PUBLIC_CLOSE_FAILURE');
 let fileOpen=false;
 const lease={reconcile(){events.push('reconcile');if(mode==='cleanup-falsy'||mode==='body-falsy')throw false;},close(){events.push('startup-close');if(mode==='cleanup-falsy'||mode==='body-falsy')throw cleanup;}};
 const role={python:recipe.python,flags,verifyStartup(ends){assert.equal(this,role);events.push('startup');args.push(ends);if(mode==='startup-falsy')throw false;if(mode==='post-startup-expired')clock.ns=base+60000000000n;return lease;}};
 const stat=()=>({dev:1n,ino:2n,mode:0o100600n,uid:BigInt(fixtureUid),gid:20n,nlink:1n,size:fileOpen?1n:0n,mtimeNs:1n,ctimeNs:1n,isFile:()=>true});
 const fakeFs={constants:fs.constants,openSync(){events.push('open');fileOpen=false;return 71},fstatSync(){return stat()},lstatSync(){return stat()},fsyncSync(){fileOpen=true},closeSync(){events.push('fd-close')}};
 const proc={hrtime:{bigint:()=>clock.ns},env:{},getuid:()=>fixtureUid};
 const keys=(v,ks)=>assert.deepEqual(Object.keys(v).sort(),[...ks].sort());
 const same=(a,b)=>['dev','ino','mode','uid','gid','nlink','size','mtimeNs','ctimeNs'].every(k=>a[k]===b[k]);
 const pythonAnchor=base-8703154000000n;
 const spawn=(...v)=>{events.push('spawn');args.push(v);const listeners=new Map(),data=new Map();let ended=false;
 const close=(code,signal=null)=>queueMicrotask(()=>listeners.get('close')?.(code,signal));
 const child={stdout:{on(k,fn){data.set(k,fn);return this}},stdin:{on(){return this},end(raw){if(ended)return;ended=true;if(raw===undefined){close(1);return;}
 const go=JSON.parse(raw);args.push(go);events.push('go');assert.equal(go.domain,'PYTHON_MONOTONIC_NS');assert.equal(go.pythonAnchorNs,String(pythonAnchor));
 assert.equal(BigInt(go.absoluteDeadlineNs),pythonAnchor+60000000000n-20000000n);
 queueMicrotask(()=>{if(mode==='late-close')clock.ns=base+60000000000n;
 if(mode==='duplicate-clock')data.get('data')?.(Buffer.from(JSON.stringify({kind:'caseops-platform-probe-clock-v1',domain:'PYTHON_MONOTONIC_NS',pythonAnchorNs:String(pythonAnchor)})+'\n'));
 data.get('data')?.(mode==='overflow'?Buffer.alloc(65537):Buffer.from(JSON.stringify(fixture)+'\n'));close(0);});}},on(k,fn){listeners.set(k,fn);return this}};
 queueMicrotask(()=>{if(mode==='spawn-error'){listeners.get('error')?.(failure);close(1);return;}if(mode==='lost-clock'){close(0);return;}
 clock.ns=mode==='expired-clock'?base+60000000000n:base+20000000n;
 data.get('data')?.(Buffer.from(JSON.stringify({kind:'caseops-platform-probe-clock-v1',domain:mode==='wrong-clock-domain'?'NODE_HRTIME_NS':'PYTHON_MONOTONIC_NS',pythonAnchorNs:String(pythonAnchor)})+'\n'));});return child;};
 const fn=compileFunction(selected+'\nreturn {platformProbePhase,platformProbeConstructor,platformProbeClock,gradleEnvironment};',['fs','assert','path','performance','process','Buffer','PYTHON','PYTHON_RECIPE','ANDROID_PLATFORM_PROBE_PYTHON_ROLE','ANDROID_HOST_ENV','keys','check','same','readAndroidHostInput','neutralAndroidGradleEnvironment','namespace','bindAndroidJavaHome','bindAndroidEmptyMavenRepository','spawn'])(fakeFs,assert,path,{now:()=>clock.ms},proc,Buffer,py,recipe,role,{file:'PUBLIC_HOST_FILE',sha256:'PUBLIC_HOST_SHA'},keys,end=>assert(clock.ms<end,'PUBLIC_CLOCK'),same,()=>{if(mode==='body-falsy')throw 0;return Buffer.from('PUBLIC_SOURCE_NEVER_EXECUTED')},()=>({PUBLIC_SYNTHETIC_ENVIRONMENT:'1'}),()=>['PUBLIC_PARENT'],env=>{assert.deepEqual(env,fixture);return env},env=>env,spawn);
 const original={workEndNs:base+1800000000000n,hardEndNs:base+1830000000000n},phase=fn.platformProbePhase(original);assert.equal(phase.phaseEndNs,base+60000000000n);assert.equal(phase.ownerEnds,original);
 for(const bad of[{workEndNs:true,hardEndNs:1n},{workEndNs:base,hardEndNs:base+30000000000n},{workEndNs:base+1n,hardEndNs:base+2n}])assert.throws(()=>fn.platformProbePhase(bad));
 const shorter={workEndNs:base+5000000000n,hardEndNs:base+35000000000n};assert.equal(fn.platformProbePhase(shorter).phaseEndNs,shorter.workEndNs);
 const policy={pythonRecipe:recipe,pythonExecutable:py,sourceFiles:{platform:{path:'/PUBLIC_PLATFORM_SOURCE.py'}},nodeEnvironment:{},gradlePolicyReference:{path:'/PUBLIC_POLICY',sha256:'b'.repeat(64)},privateJavaHome:'/PUBLIC_HOME',privateJavaTmp:{path:'/PUBLIC_TMP'},sharedJavaOptions:'PUBLIC_JAVA_OPTIONS',javaOptions:'PUBLIC_JAVA_OPTIONS',privateMavenRepository:{PUBLIC_EMPTY:true}};
 let caught,hasCaught=false,result;
 try{result=await fn.gradleEnvironment(policy,'/PUBLIC_LOG',phase,{path:'/PUBLIC_HOST_POLICY',sha256:'c'.repeat(64)});}catch(error){hasCaught=true;caught=error;}
 if(mode==='positive'){if(hasCaught)throw caught;assert.equal(hasCaught,false);assert.deepEqual(result.PUBLIC_SYNTHETIC_ROLE,true);const call=args.find(Array.isArray);assert(call);assert.equal(call[0],py);assert.deepEqual(call[1].slice(0,5),flags);assert.equal(call[1][5],'-c');assert.equal(call[1].length,10);assert(call[1][6].includes('absolute_deadline_ns=deadline'));assert.deepEqual(call[2].stdio,['pipe','pipe','inherit',71]);assert(call[2].timeout>0&&call[2].timeout<=60000&&call[2].killSignal==='SIGTERM');assert.deepEqual(events,['startup','open','spawn','go','fd-close','reconcile','startup-close']);}
 else{assert.equal(hasCaught,true);if(mode==='body-falsy')assert.equal(caught,0);if(mode==='startup-falsy'||mode==='cleanup-falsy')assert.equal(caught,false);if(mode==='spawn-error')assert.equal(caught,failure);if(mode==='late-close')assert.match(caught.message,/ANDROID_HOST_ORIGINAL_NATIVE60_END/);if(mode==='overflow'||mode==='lost-clock')assert.match(caught.message,/ANDROID_GRADLE_ADMISSION_REFUSED/);if(mode==='wrong-clock-domain')assert.match(caught.message,/ANDROID_HOST_FIXED_CLOCK_ACK/);if(mode==='duplicate-clock')assert.equal(caught.constructor.name,'SyntaxError');if(mode==='expired-clock')assert.match(caught.message,/ANDROID_HOST_ORIGINAL_NATIVE60_END/);if(mode!=='startup-falsy')assert(events.includes('reconcile')&&events.includes('startup-close'));}
 return{id:mode,passed:true,events,syntheticNoConstructor:true};
}
    for (const mode of ['positive','body-falsy','startup-falsy','cleanup-falsy','spawn-error','late-close','overflow','post-startup-expired','wrong-clock-domain','duplicate-clock','lost-clock','expired-clock']) await vector(mode);
  } finally {
    try { const final = fs.fstatSync(fd, { bigint: true }); assert.ok(fields.every(key => first[key] === final[key]) && namedSame(fs.lstatSync(file, { bigint: true }))); }
    finally { fs.closeSync(fd); }
  }
}
test('Android prepare-only Gradle composition applies the strict policy reader before any output or JVM work', async t => {
  const f = androidRoleInput(t), open = fs.openSync, opened = []; fs.openSync = (...args) => { opened.push(args[0]); return open(...args); };
  try { await assert.rejects(prepareAndroidGradleEnvironment(f.ref)); }
  finally { fs.openSync = open; }
  assert.ok(opened.length <= 1 && opened.every(file => file === f.file)); assert.deepEqual(readdirSync(f.root), ['public-input']);
  await platformProbeClockPublicControls();
});
const sharedGradleDeclaration = () => ({ schemaVersion: 1, kind: 'caseops-host-gradle-jdks-trust-v1', runtimeScope: 'gradle-java21-java17', qaOnly: false, type: 'PKCS12', aliases: Object.fromEntries(Array.from({ length: 117 }, (_, i) => ['synthetic-root-' + i, i.toString(16).padStart(64, '0')])), store: { path: path.resolve(os.tmpdir(), 'owned-shared117.truststore'), sha256: 'a'.repeat(64), sizeBytes: 1000 } });
test('Android shared policy projection accepts the real DTO alias-map shape without claiming runtime admission', () => {
  const value = sharedGradleDeclaration();
  assert.equal(androidSharedJavaOptions(value), '-Djavax.net.ssl.trustStore=' + value.store.path + ' -Djavax.net.ssl.trustStoreType=PKCS12 -Djavax.net.ssl.trustStorePassword=changeit');
  assert.equal(Object.keys(value.aliases).length, 117); assert.equal(Object.hasOwn(value, 'runtimeVerification'), false);
});
test('Android shared policy projection refuses array aliases and malformed required production types', () => {
  const value = sharedGradleDeclaration();
  for (const aliases of [Object.values(value.aliases), null, true, Object.fromEntries(Object.entries(value.aliases).slice(1)), { ...value.aliases, 'synthetic-root-0': false }, { ...value.aliases, 'synthetic-root-0': value.aliases['synthetic-root-1'] }]) assert.throws(() => androidSharedJavaOptions({ ...value, aliases }), /ANDROID_HOST_PRODUCTION_JAVA117_ALIASES/);
  for (const extra of [{ schemaVersion: '1' }, { schemaVersion: true }, { qaOnly: 0 }, { qaOnly: true }, { runtimeScope: 'java21' }, { type: 'JKS' }]) assert.throws(() => androidSharedJavaOptions({ ...value, ...extra }), /ANDROID_HOST_PRODUCTION_JAVA117_REQUIRED/);
  for (const store of [{ ...value.store, sizeBytes: true }, { ...value.store, sha256: 1 }, { ...value.store, sha256: ['a'.repeat(64)] }, { ...value.store, path: '/unadmitted store' }]) assert.throws(() => androidSharedJavaOptions({ ...value, store }), /ANDROID_HOST_SHARED_STORE_REFERENCE/);
});

test('Android Java temporary binding rejects inherited TMPDIR drift and non-private or aliased directory', t => {
  const f = androidJavaHomeBinding(t);
  if (typeof process.getuid !== 'function') { assert.throws(() => bindAndroidJavaHome(f.environment, f.binding)); return; }
  for (const TMPDIR of [undefined, os.tmpdir(), f.root]) {
    assert.throws(() => bindAndroidJavaHome({ ...f.environment, TMPDIR }, f.binding), /ANDROID_HOST_BOUND_TMPDIR/);
  }
  fs.chmodSync(f.temporary, 0o755);
  try { assert.throws(() => bindAndroidJavaHome(f.environment, f.binding), /ANDROID_HOST_OWNED_DIRECTORY/); }
  finally { fs.chmodSync(f.temporary, 0o700); }
  const alias = path.join(f.root, 'temporary-alias'); fs.symlinkSync(f.temporary, alias, 'dir');
  assert.throws(() => bindAndroidJavaHome({ ...f.environment, TMPDIR: alias }, { ...f.binding,
    privateJavaTmp: { ...f.binding.privateJavaTmp, path: alias } }), /ANDROID_HOST_OWNED_DIRECTORY/);
});
test('Android Java temporary binding rejects a replaced leaf inode and a replaced parent with the original leaf', t => {
  const f = androidJavaHomeBinding(t);
  if (typeof process.getuid !== 'function') { assert.throws(() => bindAndroidJavaHome(f.environment, f.binding)); return; }
  fs.renameSync(f.temporary, f.temporary + '-retained'); fs.mkdirSync(f.temporary, { mode: 0o700 });
  assert.throws(() => bindAndroidJavaHome(f.environment, f.binding), /ANDROID_HOST_PRIVATE_JAVA_TMP_IDENTITY/);
  const g = androidJavaHomeBinding(t), retainedParent = g.temporaryParent + '-retained';
  fs.renameSync(g.temporaryParent, retainedParent); fs.mkdirSync(g.temporaryParent, { mode: 0o700 });
  fs.renameSync(path.join(retainedParent, 'tmp'), g.temporary);
  assert.throws(() => bindAndroidJavaHome(g.environment, g.binding), /ANDROID_HOST_PRIVATE_JAVA_TMP_IDENTITY/);
});

test('Android Gradle execution preserves all user arguments and appends only the bound Kotlin JVM vector', t => {
  const f = androidJavaHomeBinding(t);
  if (typeof process.getuid !== 'function') { assert.throws(() => bindAndroidJavaHome(f.environment, f.binding)); return; }
  const env = { ...bindAndroidJavaHome(f.environment, f.binding), JAVA_HOME: '/Users/sanjeevkumar/.cache/caseops-mobile/native-release-20261111-ZzEIol4V/official-temurin-jdk-refresh-20261123-01/installed/jdk-21.0.13.1+2/Contents/Home',
    CASEOPS_ANDROID_JDK17_HOME: '/Users/sanjeevkumar/.cache/caseops-mobile/native-release-20261111-ZzEIol4V/official-temurin-jdk-refresh-20261123-01/installed/jdk-17.0.21.1+2/Contents/Home' };
  const args = androidGradleArguments(), before = [...args], actual = androidGradleExecutionArguments(args, f.binding, env);
  assert.deepEqual(args, before); assert.equal(actual.length, 14); assert.deepEqual(actual.slice(0, 13), before);
  assert.equal(actual[13], '-Pkotlin.daemon.jvmargs=' + f.binding.javaOptions);
  assert.equal(actual.filter(value => value.startsWith('-Pkotlin.daemon.jvmargs=')).length, 1);
});
test('Android Gradle execution rejects extra user JVM options and changed runtime options before projection', t => {
  const f = androidJavaHomeBinding(t);
  if (typeof process.getuid !== 'function') { assert.throws(() => bindAndroidJavaHome(f.environment, f.binding)); return; }
  const env = { ...bindAndroidJavaHome(f.environment, f.binding), JAVA_HOME: '/Users/sanjeevkumar/.cache/caseops-mobile/native-release-20261111-ZzEIol4V/official-temurin-jdk-refresh-20261123-01/installed/jdk-21.0.13.1+2/Contents/Home',
    CASEOPS_ANDROID_JDK17_HOME: '/Users/sanjeevkumar/.cache/caseops-mobile/native-release-20261111-ZzEIol4V/official-temurin-jdk-refresh-20261123-01/installed/jdk-17.0.21.1+2/Contents/Home' };
  for (const extra of ['-Pkotlin.daemon.jvmargs=-Dforeign=true', '-Pkotlin.compiler.execution.strategy=in-process', '--init-script=/foreign']) {
    assert.throws(() => androidGradleExecutionArguments([...androidGradleArguments(), extra], f.binding, env), /ANDROID_HOST_CANONICAL_GRADLE_ARGV/);
  }
  assert.throws(() => androidGradleExecutionArguments(androidGradleArguments(), f.binding, { ...env, JAVA_TOOL_OPTIONS: env.JAVA_TOOL_OPTIONS + ' -Dforeign=true' }), /ANDROID_HOST_BOUND_JAVA_OPTIONS/);
});

import vm from 'node:vm';
import { readBuildInput } from './build-acceptance.mjs';

function actualApkHashPrograms() {
  const shell = readFileSync(new URL('./build-android-local-acceptance.sh', import.meta.url), 'utf8');
  const module = readFileSync(new URL('./build-acceptance.mjs', import.meta.url), 'utf8');
  const inline = [...shell.matchAll(/^(node - [^\n]+ <<'NODE')\n([\s\S]*?)\nNODE$/gm)];
  const first = inline.filter(([, , code]) => code.includes('const [apk, output, proofModule]'));
  const second = inline.filter(([, , code]) => code.includes('const [root, apk, proofModule]'));
  assert.equal(first.length, 1); assert.equal(second.length, 1);
  assert.equal(first[0][1], 'node - "$apk" "$run/apk-before-inspection.json" "$proof" <<\'NODE\'');
  assert.equal(second[0][1], 'node - "$run" "$apk" "$proof" <<\'NODE\'');
  const start = module.indexOf('export function finishBuild('), end = module.indexOf('\n}\n', start);
  assert.ok(start > 0 && end > start);
  const finish = module.slice(start, end + 2).replace('export function ', 'function ');
  const zip = module.match(/assert\.equal\([^\n]+APK_CHANGED_DURING_ZIP_INSPECTION[^\n]*\);/g);
  assert.equal(zip?.length, 1);
  return [{ kind: 'inline-before', code: first[0][2] }, { kind: 'inline-signature', code: second[0][2] },
    { kind: 'android-finish', code: `${finish}\nfinishBuild('android', before, apk, embeddedConfig, nativeSecurity);` },
    { kind: 'android-zip', code: zip[0] }];
}

function evaluateActualApkHashProgram(t, program, failure) {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'caseops-apk-reader-bound-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const apk = path.join(root, 'artifact.apk'), original = path.join(root, 'held-original.apk');
  const output = path.join(root, 'apk-before-inspection.json'), proof = path.join(repo, 'scripts/mobile/build-acceptance.mjs');
  const payload = Buffer.from('bounded synthetic APK reader bytes\n'); writeFileSync(apk, payload);
  if (failure === 'oversized') fs.truncateSync(apk, 512 * 1024 * 1024 + 1);
  const expected = hash(payload);
  writeFileSync(path.join(root, 'apk-badging.log'), "package: name='ai.caseops.mobile.dev.localacceptance' versionCode='1' versionName='0.1.0'\nnative-code: 'arm64-v8a'\n");
  writeFileSync(path.join(root, 'apk-signing.log'), SDK37_REPORT);
  writeFileSync(output, JSON.stringify({ sha256: expected }) + '\n');
  for (const name of ['apk-abi.json', 'generated-android-inputs.json', 'java21.log', 'java17.log']) writeFileSync(path.join(root, name), '{}\n');
  writeFileSync(path.join(root, 'android-security.json'), JSON.stringify({ apkSha256: expected }) + '\n');
  const observed = { payloadReads: 0, closes: 0, updates: 0, writes: 0, legacyRawReads: 0, helperCalls: 0 };
  let replaced = false;
  const io = { openSync: fs.openSync, fstatSync: fs.fstatSync, lstatSync: fs.lstatSync,
    closeSync(fd) { observed.closes++; return fs.closeSync(fd); },
    readSync(...args) {
      observed.payloadReads++; const n = fs.readSync(...args);
      if (failure === 'replacement' && !replaced) { replaced = true; fs.renameSync(apk, original); writeFileSync(apk, payload); }
      return n;
    } };
  const bounded = (file, limit) => { observed.helperCalls++; assert.equal(file, apk); assert.equal(limit, 512 * 1024 * 1024); return readBuildInput(file, limit, io); };
  const crypto = { createHash(...args) { const h = createHash(...args); return { update(bytes) { observed.updates++; h.update(bytes); return this; }, digest(...values) { return h.digest(...values); } }; } };
  const fileApi = { ...fs, readFileSync(file, ...args) {
    if (path.resolve(file) === apk) { observed.legacyRawReads++; throw new Error('UNBOUNDED_RAW_APK_READER_REACHED'); }
    return readFileSync(file, ...args);
  }, writeFileSync(...args) { observed.writes++; return writeFileSync(...args); } };
  const before = { appId: 'ai.caseops.mobile.dev.localacceptance', sourceSha: 'a'.repeat(40), apiOrigin: 'https://127.0.0.1:8543',
    webOrigin: 'https://127.0.0.1:3543', privacyPolicy: null, publicCaSha256: 'b'.repeat(64) };
  const argv = program.kind === 'inline-before' ? ['node', '-', apk, path.join(root, 'first-output.json'), proof]
    : ['node', '-', root, apk, proof];
  const context = { assert, path, Buffer, process: { argv, env: { ANDROID_UDID: 'emulator-5580' } }, apk,
    createHash: crypto.createHash, readBuildInput: bounded, binaryHash() { throw new Error('ANDROID_GENERIC_2GIB_READER_REACHED'); },
    before, checkBuildConfig: () => ({ ...before }), embeddedConfig: { extra: { automatedTest: true, apiOrigin: before.apiOrigin,
      webOrigin: before.webOrigin, releaseSha: before.sourceSha, privacyPolicy: null } }, nativeSecurity: {
      kind: 'compiled-android-acceptance-security', apkSha256: expected, publicCaSha256: before.publicCaSha256 }, plan: { apkSha256: expected },
    require(name) { if (name === 'node:fs') return fileApi; if (name === 'node:crypto') return crypto;
      if (name === 'node:assert/strict') return assert; if (name === 'node:path') return path;
      assert.equal(name, proof, 'EXACT_EXISTING_BOUNDED_HELPER_IMPORT'); return { readBuildInput: bounded }; } };
  assert.throws(() => vm.runInNewContext(program.code, context, { timeout: 5000 }),
    failure === 'oversized' ? /OWNED_BOUNDED_BUILD_INPUT_REQUIRED/ : /BUILD_INPUT_(?:CHANGED|NAMESPACE_CHANGED)/, program.kind);
  assert.equal(observed.helperCalls, 1, program.kind); assert.equal(observed.closes, 1, program.kind);
  assert.equal(observed.legacyRawReads, 0, program.kind); assert.equal(observed.updates, 0, program.kind); assert.equal(observed.writes, 0, program.kind);
  if (failure === 'oversized') assert.equal(observed.payloadReads, 0, program.kind);
  else { assert.ok(observed.payloadReads > 0, program.kind); assert.equal(replaced, true, program.kind); }
  assert.equal(existsSync(path.join(root, 'first-output.json')), false);
  assert.equal(existsSync(path.join(root, 'android-native-proof.json')), false);
}

test('APK-BOUNDED-READ-01 all four actual hash paths reject oversized APKs before payload reads or proof writes', t => {
  for (const program of actualApkHashPrograms()) evaluateActualApkHashProgram(t, program, 'oversized');
});

test('APK-BOUNDED-READ-02 all four actual hash paths reject same-bytes pathname replacement and close the held descriptor', t => {
  for (const program of actualApkHashPrograms()) evaluateActualApkHashProgram(t, program, 'replacement');
});
