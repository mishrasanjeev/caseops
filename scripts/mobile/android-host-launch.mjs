// Host-only Android role composition. The outer owned controller bounds the
// canonical compile; this module never changes a global CA or a generated gradlew.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { userInfo } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { assertHostNodeTrust } from './host-node-trust.mjs';
import { sourceSnapshot } from './source-snapshot.mjs';
import { ANDROID_PLATFORM_PROBE_PYTHON_ROLE } from './android-maintained-sdk-supervisor.mjs';

export const ANDROID_HOST_ENV = Object.freeze({ file: 'CASEOPS_ANDROID_HOST_POLICY_FILE', sha256: 'CASEOPS_ANDROID_HOST_POLICY_SHA256' });
export const ANDROID_MARKER = Object.freeze({ name: 'X-CaseOps-Automated-Test', value: 'no-paid-providers' });
export const ANDROID_EMPTY_MAVEN_ENV = 'CASEOPS_ANDROID_EMPTY_MAVEN_REPOSITORY';
const ROOT = path.resolve(fileURLToPath(new URL('../../', import.meta.url)));
const NODE = '/Users/sanjeevkumar/.cache/caseops-mobile/release-tooling/node-security-20261122/node-v24.22.3-darwin-arm64/bin/node';
const PYTHON = ANDROID_PLATFORM_PROBE_PYTHON_ROLE.python.path;
const PYTHON_RECIPE = Object.freeze({ kind: 'caseops-python31318-platform-probe-v1', python: ANDROID_PLATFORM_PROBE_PYTHON_ROLE.python, flagsPrefix: Object.freeze(['-I', '-B', '-S', '-X']), cache: 'EXCLUSIVE_OWNED_0500_SOURCE_ROLE_ONCE' });
const JAVA21 = '/Users/sanjeevkumar/.cache/caseops-mobile/native-release-20261111-ZzEIol4V/official-temurin-jdk-refresh-20261123-01/installed/jdk-21.0.13.1+2/Contents/Home';
const JAVA17 = '/Users/sanjeevkumar/.cache/caseops-mobile/native-release-20261111-ZzEIol4V/official-temurin-jdk-refresh-20261123-01/installed/jdk-17.0.21.1+2/Contents/Home';
const FRAME = ['dev', 'ino', 'mode', 'uid', 'gid', 'nlink', 'size', 'mtimeNs', 'ctimeNs'];
const IDENTITY = ['dev', 'ino', 'mode', 'uid', 'gid'];
const NODE_KEYS = ['NODE_OPTIONS', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'CASEOPS_HOST_NODE_TRUST_POLICY_FILE', 'CASEOPS_HOST_NODE_TRUST_POLICY_SHA256'];
const PLATFORM_KEYS = ['JAVA_TOOL_OPTIONS', 'CASEOPS_HOST_PLATFORM_TRUST_POLICY_FILE', 'CASEOPS_HOST_PLATFORM_TRUST_POLICY_SHA256'];
const BAD = /^(?:BASH_ENV|ENV|PYTHONPATH|PYTHONHOME|RUBYOPT|DYLD_.*|LD_.*|NODE_PATH|NODE_EXTRA_CA_CERTS|NODE_USE_SYSTEM_CA|NODE_USE_ENV_PROXY|NODE_TLS_REJECT_UNAUTHORIZED|OPENSSL_CONF(?:_INCLUDE)?|REQUESTS_CA_BUNDLE|CURL_CA_BUNDLE|CURL_SSL_BACKEND|CMAKE_TLS_.*|CMAKE_NETRC(?:_FILE)?|PIP_CERT|JAVA_OPTS|GRADLE_OPTS|CLASSPATH|JDK_JAVA_OPTIONS|_JAVA_OPTIONS|HTTP_PROXY|HTTPS_PROXY|ALL_PROXY|NO_PROXY)$/i;
const sha = data => createHash('sha256').update(data).digest('hex');
const same = (a, b) => FRAME.every(key => a[key] === b[key]);
const keys = (value, expected) => assert.ok(value && typeof value === 'object' && !Array.isArray(value) && JSON.stringify(Object.keys(value).sort()) === JSON.stringify([...expected].sort()), 'ANDROID_HOST_EXACT_KEYS');
const check = end => assert.ok(performance.now() < end, 'ANDROID_HOST_DEADLINE');
const absolute = file => typeof file === 'string' && path.isAbsolute(file) && path.resolve(file) === file;
function closeOwned(fd, bodyFailed, retained = null) {
  try { fs.closeSync(fd); } catch {
    retained?.fill(0);
    try { process.stderr.write('ANDROID_HOST_DESCRIPTOR_CLOSE\n'); } catch {}
    if (!bodyFailed) throw new Error('ANDROID_HOST_DESCRIPTOR_CLOSE');
  }
}
function namespace(file, end) {
  const rows = [];
  for (let parent = path.dirname(file);;) {
    check(end); const state = fs.lstatSync(parent, { bigint: true });
    assert.ok(rows.length < 128 && state.isDirectory() && !state.isSymbolicLink(), 'ANDROID_HOST_NAMESPACE');
    rows.push([parent, ...IDENTITY.map(key => String(state[key]))]);
    if (parent === path.dirname(parent)) return rows;
    parent = path.dirname(parent);
  }
}
function privateDirectory(file, end) {
  check(end); const state = fs.lstatSync(file, { bigint: true });
  assert.ok(absolute(file) && fs.realpathSync(file) === file && state.isDirectory() && !state.isSymbolicLink() && typeof process.getuid === 'function' && state.uid === BigInt(process.getuid()) && (state.mode & 0o077n) === 0n, 'ANDROID_HOST_OWNED_DIRECTORY');
}
function mavenEnvironment(environment) {
  for (const key of Object.keys(environment)) assert.ok(!/^(?:M2_HOME|MAVEN(?:_.*)?)$/i.test(key) && key.toUpperCase() !== ANDROID_EMPTY_MAVEN_ENV && !Object.values(ANDROID_HOST_ENV).some(expected => key.toUpperCase() === expected && key !== expected), 'ANDROID_HOST_MAVEN_OVERRIDE');
}
function absentMavenDirectory(home, end) {
  const initial = fs.lstatSync(home, { bigint: true }), parents = namespace(home, end);
  for (let pass = 0; pass < 2; pass++) {
    check(end); let missing = false;
    try { fs.lstatSync(path.join(home, '.m2')); } catch (error) { if (error.code === 'ENOENT') missing = true; else throw error; }
    assert.ok(missing, 'ANDROID_HOST_MAVEN_DIRECTORY_MUST_BE_ABSENT');
  }
  assert.ok(same(initial, fs.lstatSync(home, { bigint: true })), 'ANDROID_HOST_MAVEN_HOME_CHANGED');
  assert.deepEqual(namespace(home, end), parents, 'ANDROID_HOST_MAVEN_NAMESPACE_CHANGED');
}
/** Capture only before staging a fresh role; later reads may retain other owned HOME entries. */
export function captureAndroidEmptyMavenRepository(home, environment = process.env, end = performance.now() + 5000) {
  mavenEnvironment(environment);
  const operatorHome = path.resolve(userInfo().homedir); assert.notEqual(home, operatorHome, 'ANDROID_HOST_OPERATOR_MAVEN_HOME');
  privateDirectory(home, end); const initial = fs.lstatSync(home, { bigint: true }), parents = namespace(home, end);
  assert.equal(initial.mode & 0o777n, 0o700n, 'ANDROID_HOST_MAVEN_HOME_MODE');
  const directory = fs.opendirSync(home); let entry, bodyFailed = false;
  try { check(end); entry = directory.readSync(); } catch (error) { bodyFailed = true; throw error; }
  finally { try { directory.closeSync(); } catch (error) { if (!bodyFailed) throw error; } }
  assert.ok(entry === null, 'ANDROID_HOST_MAVEN_HOME_NOT_FRESH_EMPTY');
  assert.ok(same(initial, fs.lstatSync(home, { bigint: true })), 'ANDROID_HOST_MAVEN_HOME_CHANGED');
  assert.deepEqual(namespace(home, end), parents, 'ANDROID_HOST_MAVEN_NAMESPACE_CHANGED');
  absentMavenDirectory(home, end);
  return { schemaVersion: 1, kind: 'caseops-android-empty-maven-repository-v1', path: path.join(home, '.m2', 'repository'), home: { path: home, identity: IDENTITY.map(key => String(initial[key])), namespace: parents }, operatorHome, preparedEmpty: true, operatorHomeRejected: true };
}
export function bindAndroidEmptyMavenRepository(environment, binding, policySha256, end = performance.now() + 5000) {
  mavenEnvironment(environment); keys(binding, ['schemaVersion', 'kind', 'path', 'home', 'operatorHome', 'preparedEmpty', 'operatorHomeRejected']); keys(binding.home, ['path', 'identity', 'namespace']);
  assert.ok(binding.schemaVersion === 1 && binding.kind === 'caseops-android-empty-maven-repository-v1' && binding.preparedEmpty === true && binding.operatorHomeRejected === true && /^[a-f0-9]{64}$/.test(policySha256), 'ANDROID_HOST_EMPTY_MAVEN_BINDING');
  const home = environment.HOME; assert.ok(absolute(home), 'ANDROID_HOST_EMPTY_MAVEN_HOME');
  assert.equal(binding.operatorHome, path.resolve(userInfo().homedir), 'ANDROID_HOST_MAVEN_OPERATOR_IDENTITY');
  assert.notEqual(home, path.resolve(userInfo().homedir), 'ANDROID_HOST_OPERATOR_MAVEN_HOME');
  assert.equal(binding.home.path, home, 'ANDROID_HOST_MAVEN_ROLE_HOME'); assert.equal(binding.path, path.join(home, '.m2', 'repository'), 'ANDROID_HOST_MAVEN_EXACT_REPOSITORY');
  privateDirectory(home, end); const state = fs.lstatSync(home, { bigint: true }); assert.equal(state.mode & 0o777n, 0o700n, 'ANDROID_HOST_MAVEN_HOME_MODE');
  assert.deepEqual(binding.home.identity, IDENTITY.map(key => String(state[key])), 'ANDROID_HOST_MAVEN_HOME_IDENTITY');
  assert.deepEqual(binding.home.namespace, namespace(home, end), 'ANDROID_HOST_MAVEN_NAMESPACE_CHANGED'); absentMavenDirectory(home, end);
  const witness = JSON.stringify({ ...binding, policySha256 }); assert.ok(Buffer.byteLength(witness) <= 32768, 'ANDROID_HOST_MAVEN_WITNESS_BOUND');
  return { ...environment, [ANDROID_EMPTY_MAVEN_ENV]: witness };
}
export function readAndroidHostInput(reference, { end = performance.now() + 5000, limit = 1048576 } = {}) {
  keys(reference, Object.hasOwn(reference, 'sizeBytes') ? ['path', 'sha256', 'sizeBytes'] : ['path', 'sha256']);
  assert.ok(absolute(reference.path) && /^[a-f0-9]{64}$/.test(reference.sha256) && (reference.sizeBytes === undefined || Number.isSafeInteger(reference.sizeBytes) && reference.sizeBytes > 0 && reference.sizeBytes <= limit) && Number.isSafeInteger(limit) && limit > 0 && limit <= 33554432 && typeof process.getuid === 'function', 'ANDROID_HOST_REFERENCE');
  check(end); const fd = fs.openSync(reference.path, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK); let buffer, retained, bodyFailed = false;
  try {
    const initial = fs.fstatSync(fd, { bigint: true }), named = fs.lstatSync(reference.path, { bigint: true });
    assert.ok(initial.isFile() && named.isFile() && !named.isSymbolicLink() && initial.nlink === 1n && initial.uid === BigInt(process.getuid()) && (initial.mode & 0o022n) === 0n && initial.size > 0n && initial.size <= BigInt(limit) && (reference.sizeBytes === undefined || initial.size === BigInt(reference.sizeBytes)) && same(initial, named), 'ANDROID_HOST_FILE');
    assert.equal(fs.realpathSync(reference.path), reference.path, 'ANDROID_HOST_CANONICAL'); const parents = namespace(reference.path, end);
    const size = Number(initial.size); buffer = Buffer.alloc(size + 1); let count = 0;
    while (count < buffer.length) { check(end); const n = fs.readSync(fd, buffer, count, Math.min(65536, buffer.length - count), null); if (!n) break; count += n; }
    assert.ok(count === size && sha(buffer.subarray(0, count)) === reference.sha256 && same(initial, fs.fstatSync(fd, { bigint: true })) && same(named, fs.lstatSync(reference.path, { bigint: true })) && fs.realpathSync(reference.path) === reference.path, 'ANDROID_HOST_INPUT_CHANGED');
    assert.deepEqual(namespace(reference.path, end), parents, 'ANDROID_HOST_NAMESPACE_CHANGED'); retained = Buffer.from(buffer.subarray(0, count)); return retained;
  } catch (error) { bodyFailed = true; throw error; }
  finally { buffer?.fill(0); closeOwned(fd, bodyFailed, retained); }
}
function readJson(reference, options) {
  const bytes = readAndroidHostInput(reference, options);
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  finally { bytes.fill(0); }
}
function reference(file, end, limit = 1048576) {
  check(end); const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK); let data, bodyFailed = false;
  try {
    const state = fs.fstatSync(fd, { bigint: true });
    assert.ok(state.isFile() && state.uid === BigInt(process.getuid()) && state.nlink === 1n && (state.mode & 0o022n) === 0n && state.size > 0n && state.size <= BigInt(limit) && same(state, fs.lstatSync(file, { bigint: true })) && fs.realpathSync(file) === file, 'ANDROID_HOST_SOURCE');
    const parents = namespace(file, end); data = Buffer.alloc(Number(state.size) + 1); let n = 0;
    while (n < data.length) { check(end); const width = fs.readSync(fd, data, n, Math.min(65536, data.length - n), null); if (!width) break; n += width; }
    assert.ok(BigInt(n) === state.size && same(state, fs.fstatSync(fd, { bigint: true })) && same(state, fs.lstatSync(file, { bigint: true })) && fs.realpathSync(file) === file, 'ANDROID_HOST_INPUT_CHANGED');
    assert.deepEqual(namespace(file, end), parents); return { path: file, sha256: sha(data.subarray(0, n)), sizeBytes: n };
  } catch (error) { bodyFailed = true; throw error; }
  finally { data?.fill(0); closeOwned(fd, bodyFailed); }
}
export function writeAndroidHostOutput(file, data, end = performance.now() + 5000, mode = 0o400) {
  assert.ok(Buffer.isBuffer(data) && data.length > 0 && data.length <= 1048576 && [0o400, 0o500].includes(mode), 'ANDROID_HOST_OUTPUT_BOUND');
  privateDirectory(path.dirname(file), end); const parents = namespace(file, end), fd = fs.openSync(file, fs.constants.O_RDWR | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, mode); let probe, bodyFailed = false;
  try {
    const initial = fs.fstatSync(fd, { bigint: true }); assert.ok(initial.isFile() && initial.uid === BigInt(process.getuid()) && initial.nlink === 1n && initial.size === 0n && (initial.mode & 0o777n) === BigInt(mode), 'ANDROID_HOST_EXCLUSIVE_OUTPUT');
    const initialNamed = fs.lstatSync(file, { bigint: true });
    assert.ok(initialNamed.isFile() && !initialNamed.isSymbolicLink() && same(initial, initialNamed) && fs.realpathSync(file) === file, 'ANDROID_HOST_OUTPUT_PREWRITE_BINDING');
    assert.deepEqual(namespace(file, end), parents, 'ANDROID_HOST_OUTPUT_PREWRITE_NAMESPACE');
    let n = 0; while (n < data.length) { check(end); const width = fs.writeSync(fd, data, n, Math.min(65536, data.length - n), n); assert.ok(width > 0 && width <= data.length - n, 'ANDROID_HOST_WRITE_PROGRESS'); n += width; }
    fs.fsyncSync(fd); const written = fs.fstatSync(fd, { bigint: true }), named = fs.lstatSync(file, { bigint: true });
    for (const key of ['dev', 'ino', 'uid', 'gid', 'mode', 'nlink']) assert.equal(written[key], initial[key], 'ANDROID_HOST_OUTPUT_IDENTITY');
    assert.ok(same(written, named) && !named.isSymbolicLink() && written.size === BigInt(data.length), 'ANDROID_HOST_OUTPUT_IDENTITY');
    probe = Buffer.alloc(data.length + 1); n = 0;
    while (n < probe.length) { check(end); const width = fs.readSync(fd, probe, n, Math.min(65536, probe.length - n), n); if (!width) break; n += width; }
    assert.ok(n === data.length && probe.subarray(0, n).equals(data) && same(written, fs.fstatSync(fd, { bigint: true })) && same(named, fs.lstatSync(file, { bigint: true })) && fs.realpathSync(file) === file, 'ANDROID_HOST_OUTPUT_CHANGED');
    assert.deepEqual(namespace(file, end), parents); return { path: file, sha256: sha(data), sizeBytes: data.length };
  } catch (error) { bodyFailed = true; throw error; }
  finally { probe?.fill(0); closeOwned(fd, bodyFailed); }
}
const quote = value => { assert.ok(typeof value === 'string' && value.length > 0 && !/[\0\r\n]/.test(value), 'ANDROID_HOST_SHELL_VALUE'); return "'" + value.replaceAll("'", "'\\''") + "'"; };
export function androidGradleArguments(java21 = JAVA21, java17 = JAVA17) {
  assert.equal(java21, JAVA21, 'ANDROID_HOST_JAVA21'); assert.equal(java17, JAVA17, 'ANDROID_HOST_JAVA17');
  return ['./gradlew', ':app:assembleLocalAcceptance', '-PreactNativeArchitectures=arm64-v8a', '-Pandroid.compileSdkVersion=37', '-Pandroid.buildToolsVersion=37.0.0', '-Pandroid.ndkVersion=27.1.12297006', '-Pandroid.cmakeVersion=3.30.5', '-Pandroid.builder.sdkDownload=false', `-Dorg.gradle.java.installations.paths=${java17},${java21}`, '-Dorg.gradle.java.installations.auto-download=false', '--no-daemon', '--max-workers=2', '--console=plain'];
}
/** One release task; the QA argument contract above remains independent. */
export function androidStoreGradleArguments({ javaHome, java17Home, output, architectures }) {
  assert.equal(javaHome, JAVA21, 'ANDROID_STORE_JAVA21'); assert.equal(java17Home, JAVA17, 'ANDROID_STORE_JAVA17');
  assert.ok(absolute(output) && output !== ROOT && !output.startsWith(ROOT + path.sep), 'ANDROID_STORE_EXTERNAL_OUTPUT');
  assert.ok(Array.isArray(architectures) && architectures.includes('arm64-v8a')
    && architectures.every(value => ['arm64-v8a', 'armeabi-v7a', 'x86', 'x86_64'].includes(value))
    && new Set(architectures).size === architectures.length, 'ANDROID_STORE_ARCHITECTURES');
  return ['./gradlew', ':app:bundleRelease', '--offline', '--no-daemon', '--max-workers=2', '--console=plain', '-I',
    path.join(output, 'store-signing.init.gradle'), '-Pandroid.builder.sdkDownload=false',
    '-Dorg.gradle.java.installations.auto-download=false', '-Dorg.gradle.java.installations.paths=' + java17Home + ',' + javaHome,
    '-PreactNativeArchitectures=' + architectures.join(',')];
}
/** Pure source-owned projection; actual role admission must precede dispatch. */
export function androidGradleExecutionArguments(args, policy, environment, end = performance.now() + 5000) {
  assert.equal(environment.JAVA_HOME, JAVA21, 'PINNED_JDK21_REQUIRED');
  assert.equal(environment.CASEOPS_ANDROID_JDK17_HOME, JAVA17, 'PINNED_JDK17_REQUIRED');
  assert.deepEqual(args, androidGradleArguments(environment.JAVA_HOME, environment.CASEOPS_ANDROID_JDK17_HOME), 'ANDROID_HOST_CANONICAL_GRADLE_ARGV');
  assert.equal(environment.JAVA_TOOL_OPTIONS, policy.javaOptions, 'ANDROID_HOST_BOUND_JAVA_OPTIONS');
  const binding = { privateJavaHome: policy.privateJavaHome, privateJavaTmp: policy.privateJavaTmp,
    sharedJavaOptions: policy.sharedJavaOptions, javaOptions: policy.javaOptions, gradlePolicyReference: policy.gradlePolicyReference };
  bindAndroidJavaHome({ ...environment, JAVA_TOOL_OPTIONS: policy.sharedJavaOptions }, binding, end);
  return [...args, '-Pkotlin.daemon.jvmargs=' + policy.javaOptions];
}
export function neutralAndroidGradleEnvironment(environment, expectedNodeEnvironment) {
  keys(expectedNodeEnvironment, NODE_KEYS); const output = {};
  for (const [key, value] of Object.entries(environment)) {
    assert.ok(typeof value === 'string' && ((!BAD.test(key) && !PLATFORM_KEYS.some(expected => key.toUpperCase() === expected) && !/^(?:NODE_OPTIONS|SSL_CERT_FILE|SSL_CERT_DIR|CASEOPS_HOST_NODE_TRUST_POLICY_(?:FILE|SHA256))$/i.test(key)) || (NODE_KEYS.includes(key) && value === expectedNodeEnvironment[key])), 'ANDROID_HOST_CROSS_ROLE_OVERRIDE');
    if (!NODE_KEYS.includes(key)) output[key] = value;
  }
  for (const key of NODE_KEYS) assert.equal(environment[key], expectedNodeEnvironment[key], 'ANDROID_HOST_NODE_RECIPE_REQUIRED');
  return output;
}
export function assertAndroidNodePath(environment, nodeShimPath, sourcePath) {
  assert.ok(absolute(nodeShimPath) && path.basename(nodeShimPath) === 'node' && typeof sourcePath === 'string' && sourcePath.length > 0 && !/[\0\r\n]/.test(sourcePath), 'ANDROID_HOST_SOURCE_PATH');
  const directory = path.dirname(nodeShimPath), entries = sourcePath.split(path.delimiter);
  assert.ok(entries.length <= 64 && entries.every(entry => absolute(entry) && entry !== directory), 'ANDROID_HOST_SOURCE_PATH');
  assert.equal(environment.PATH, directory + path.delimiter + sourcePath, 'ANDROID_HOST_NODE_SHIM_PATH_REQUIRED');
}
function privateJavaTemporaryBinding(file, end) {
  assert.ok(absolute(file) && !/[\s\0"'\\]/.test(file) && file !== ROOT && !file.startsWith(ROOT + path.sep), 'ANDROID_HOST_PRIVATE_JAVA_TMP');
  privateDirectory(file, end);
  const initial = fs.lstatSync(file, { bigint: true }), parents = namespace(file, end);
  assert.equal(initial.mode & 0o777n, 0o700n, 'ANDROID_HOST_PRIVATE_JAVA_TMP_MODE');
  const current = fs.lstatSync(file, { bigint: true });
  assert.ok(IDENTITY.every(key => initial[key] === current[key]) && fs.realpathSync(file) === file, 'ANDROID_HOST_PRIVATE_JAVA_TMP_CHANGED');
  assert.deepEqual(namespace(file, end), parents, 'ANDROID_HOST_PRIVATE_JAVA_TMP_NAMESPACE');
  return { path: file, identity: IDENTITY.map(key => String(initial[key])), namespace: parents };
}
export function bindAndroidJavaHome(environment, binding, end = performance.now() + 5000) {
  assert.ok(environment && typeof environment === 'object' && !Array.isArray(environment), 'ANDROID_HOST_JAVA_ENVIRONMENT');
  keys(binding, ['privateJavaHome', 'privateJavaTmp', 'sharedJavaOptions', 'javaOptions', 'gradlePolicyReference']);
  keys(binding.gradlePolicyReference, ['path', 'sha256', 'sizeBytes']);
  const { privateJavaHome, privateJavaTmp, sharedJavaOptions, javaOptions, gradlePolicyReference } = binding;
  assert.ok(absolute(gradlePolicyReference.path) && /^[a-f0-9]{64}$/.test(gradlePolicyReference.sha256) && Number.isSafeInteger(gradlePolicyReference.sizeBytes) && gradlePolicyReference.sizeBytes > 0 && gradlePolicyReference.sizeBytes <= 1048576, 'ANDROID_HOST_GRADLE_REFERENCE');
  assert.ok(absolute(privateJavaHome) && !/[\s\0"'\\]/.test(privateJavaHome) && privateJavaHome !== ROOT && !privateJavaHome.startsWith(ROOT + path.sep), 'ANDROID_HOST_PRIVATE_JAVA_HOME');
  privateDirectory(privateJavaHome, end);
  assert.equal(environment.HOME, privateJavaHome, 'ANDROID_HOST_PRIVATE_JAVA_HOME');
  keys(privateJavaTmp, ['path', 'identity', 'namespace']);
  assert.notEqual(privateJavaTmp.path, privateJavaHome, 'ANDROID_HOST_PRIVATE_JAVA_TMP');
  assert.deepEqual(privateJavaTmp, privateJavaTemporaryBinding(privateJavaTmp.path, end), 'ANDROID_HOST_PRIVATE_JAVA_TMP_IDENTITY');
  assert.equal(environment.TMPDIR, privateJavaTmp.path, 'ANDROID_HOST_BOUND_TMPDIR');
  assert.ok(typeof sharedJavaOptions === 'string' && /^-Djavax\.net\.ssl\.trustStore=\/[^\s\0"'\\]+ -Djavax\.net\.ssl\.trustStoreType=PKCS12 -Djavax\.net\.ssl\.trustStorePassword=changeit$/.test(sharedJavaOptions), 'ANDROID_HOST_SHARED_JAVA_OPTIONS');
  assert.equal(javaOptions, sharedJavaOptions + ' -Djava.io.tmpdir=' + privateJavaTmp.path + ' -Duser.home=' + privateJavaHome, 'ANDROID_HOST_BOUND_JAVA_OPTIONS');
  // This check deliberately precedes addition: the real shared helper must have
  // returned its exact production three-option recipe, with no inherited home.
  assert.equal(environment.JAVA_TOOL_OPTIONS, sharedJavaOptions, 'ANDROID_GRADLE_JAVA117_RECIPE');
  assert.equal(environment.CASEOPS_HOST_PLATFORM_TRUST_POLICY_FILE, gradlePolicyReference.path, 'ANDROID_GRADLE_POLICY_RECIPE');
  assert.equal(environment.CASEOPS_HOST_PLATFORM_TRUST_POLICY_SHA256, gradlePolicyReference.sha256, 'ANDROID_GRADLE_POLICY_RECIPE');
  for (const key of Object.keys(environment)) assert.ok(!BAD.test(key) && !NODE_KEYS.some(expected => key.toUpperCase() === expected) && (!PLATFORM_KEYS.some(expected => key.toUpperCase() === expected) || PLATFORM_KEYS.includes(key)), 'ANDROID_HOST_CROSS_ROLE_OVERRIDE');
  return { ...environment, JAVA_TOOL_OPTIONS: javaOptions };
}
/** Public declaration projection only; fresh dual-JDK byte/root admission remains required. */
export function androidSharedJavaOptions(value) {
  assert.ok(value && typeof value === 'object' && !Array.isArray(value) && value.schemaVersion === 1 && value.kind === 'caseops-host-gradle-jdks-trust-v1' && value.runtimeScope === 'gradle-java21-java17' && value.qaOnly === false && value.type === 'PKCS12', 'ANDROID_HOST_PRODUCTION_JAVA117_REQUIRED');
  const aliases = value.aliases;
  assert.ok(aliases && typeof aliases === 'object' && !Array.isArray(aliases) && Object.getPrototypeOf(aliases) === Object.prototype && Object.keys(aliases).length === 117 && Object.entries(aliases).every(([name, digest]) => name.length > 0 && name.length <= 512 && typeof digest === 'string' && /^[a-f0-9]{64}$/.test(digest)) && new Set(Object.values(aliases)).size === 117, 'ANDROID_HOST_PRODUCTION_JAVA117_ALIASES');
  keys(value.store, ['path', 'sha256', 'sizeBytes']);
  assert.ok(absolute(value.store.path) && !/[\s\0"'\\]/.test(value.store.path) && typeof value.store.sha256 === 'string' && /^[a-f0-9]{64}$/.test(value.store.sha256) && Number.isSafeInteger(value.store.sizeBytes) && value.store.sizeBytes > 0 && value.store.sizeBytes <= 1048576, 'ANDROID_HOST_SHARED_STORE_REFERENCE');
  return `-Djavax.net.ssl.trustStore=${value.store.path} -Djavax.net.ssl.trustStoreType=PKCS12 -Djavax.net.ssl.trustStorePassword=changeit`;
}
export function renderAndroidNodeShim(nodeExecutable, nodeEnvironment, gradlePolicyReference, javaOptions) {
  keys(nodeEnvironment, NODE_KEYS); keys(gradlePolicyReference, ['path', 'sha256', 'sizeBytes']);
  assert.ok(absolute(nodeExecutable), 'ANDROID_HOST_NODE_EXECUTABLE');
  const lines = ['#!/bin/bash', 'set -euo pipefail'];
  for (const key of NODE_KEYS) lines.push(`[[ -z "\${${key}:-}" || "\${${key}}" = ${quote(nodeEnvironment[key])} ]] || { echo ANDROID_HOST_NODE_RECIPE_REFUSED >&2; exit 37; }`);
  lines.push(`[[ -z "\${JAVA_TOOL_OPTIONS:-}" || "$JAVA_TOOL_OPTIONS" = ${quote(javaOptions)} ]] || { echo ANDROID_HOST_JAVA_RECIPE_REFUSED >&2; exit 37; }`);
  for (const [key, value] of [['CASEOPS_HOST_PLATFORM_TRUST_POLICY_FILE', gradlePolicyReference.path], ['CASEOPS_HOST_PLATFORM_TRUST_POLICY_SHA256', gradlePolicyReference.sha256]]) lines.push(`[[ -z "\${${key}:-}" || "\${${key}}" = ${quote(value)} ]] || { echo ANDROID_HOST_JAVA_RECIPE_REFUSED >&2; exit 37; }`);
  for (const key of ['NODE_PATH', 'NODE_EXTRA_CA_CERTS', 'NODE_USE_SYSTEM_CA', 'NODE_USE_ENV_PROXY', 'NODE_TLS_REJECT_UNAUTHORIZED', 'OPENSSL_CONF', 'OPENSSL_CONF_INCLUDE', 'REQUESTS_CA_BUNDLE', 'CURL_CA_BUNDLE', 'CURL_SSL_BACKEND', 'CMAKE_TLS_VERIFY', 'CMAKE_TLS_CAINFO', 'CMAKE_TLS_VERSION', 'CMAKE_NETRC', 'CMAKE_NETRC_FILE', 'PIP_CERT', 'JAVA_OPTS', 'GRADLE_OPTS', 'CLASSPATH', 'JDK_JAVA_OPTIONS', '_JAVA_OPTIONS', 'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY']) lines.push(`[[ -z "\${${key}:-}" ]] || { echo ANDROID_HOST_OVERRIDE_REFUSED >&2; exit 37; }`);
  lines.push('unset JAVA_TOOL_OPTIONS CASEOPS_HOST_PLATFORM_TRUST_POLICY_FILE CASEOPS_HOST_PLATFORM_TRUST_POLICY_SHA256');
  for (const key of NODE_KEYS) lines.push(`export ${key}=${quote(nodeEnvironment[key])}`);
  lines.push(`exec ${quote(nodeExecutable)} "$@"`, ''); return Buffer.from(lines.join('\n'));
}
function sourceEnvironment(environment, end) {
  assert.equal(environment.HOME, process.env.HOME, 'ANDROID_HOST_ACTUAL_SOURCE_ENVIRONMENT');
  assert.equal(environment.PATH, process.env.PATH, 'ANDROID_HOST_ACTUAL_SOURCE_ENVIRONMENT');
  assert.equal(environment.TMPDIR, process.env.TMPDIR, 'ANDROID_HOST_ACTUAL_SOURCE_ENVIRONMENT');
  privateJavaTemporaryBinding(environment.TMPDIR, end);
  privateDirectory(environment.HOME, end);
  assert.ok(environment.HOME !== ROOT && !environment.HOME.startsWith(ROOT + path.sep), 'ANDROID_HOST_EXTERNAL_HOME');
  for (const [key, expected] of [['GIT_CONFIG_GLOBAL', '/dev/null'], ['GIT_CONFIG_NOSYSTEM', '1'], ['GIT_OPTIONAL_LOCKS', '0'], ['GIT_TERMINAL_PROMPT', '0']]) {
    assert.equal(environment[key], expected, 'ANDROID_HOST_ANONYMOUS_GIT'); assert.equal(process.env[key], expected, 'ANDROID_HOST_ACTUAL_SOURCE_ENVIRONMENT');
  }
  for (const key of Object.keys(environment)) assert.ok(!/^GIT_CONFIG_(?:COUNT|KEY_.*|VALUE_.*)$/.test(key), 'ANDROID_HOST_GIT_OVERRIDE');
}
function cleanSource() {
  const value = sourceSnapshot(ROOT); assert.ok(value.sourceDirty === false && /^[a-f0-9]{40}$/.test(value.sourceSha) && /^[a-f0-9]{64}$/.test(value.sourceFingerprint), 'ANDROID_HOST_CLEAN_SOURCE_REQUIRED'); return value;
}
export function prepareAndroidHostLauncher({ directory, nodePolicyReference, gradlePolicyReference, environment = process.env } = {}) {
  const end = performance.now() + 20000; assert.equal(process.versions.node, '24.22.3', 'ANDROID_HOST_PINNED_NODE'); assert.equal(process.execPath, NODE, 'ANDROID_HOST_PINNED_NODE_PATH');
  privateDirectory(path.dirname(directory), end); assert.ok(absolute(directory) && directory !== ROOT && !directory.startsWith(ROOT + path.sep), 'ANDROID_HOST_EXTERNAL_DIRECTORY');
  const report = assertHostNodeTrust({ policyRef: nodePolicyReference, role: 'base' }); assert.ok(report.expectedDefaultCount === 118 && report.defaultEnumerationVerified === true, 'ANDROID_HOST_NODE118_REQUIRED');
  const nodePolicy = readJson(nodePolicyReference, { end, limit: 32768 });
  sourceEnvironment(environment, end); const source = cleanSource(), sourceFiles = {};
  const privateMavenRepository = captureAndroidEmptyMavenRepository(environment.HOME, environment, end);
  for (const [name, relative] of Object.entries({ helper: 'scripts/mobile/android-host-launch.mjs', marker: 'scripts/mobile/android-no-paid.gradle', maintainedSdk: 'scripts/mobile/android-maintained-sdk.gradle', platform: 'scripts/mobile/host-platform-trust.py', javaFixture: 'scripts/mobile/fixtures/host-platform-trust/HostPlatformTrust.java', pythonRuntime: 'scripts/mobile/android-maintained-sdk-supervisor.mjs', qaManifest: 'scripts/mobile/android-observer-manifest.py', qaObserverPlugin: 'apps/mobile/plugins/qa-observer.cjs' })) sourceFiles[name] = reference(path.join(ROOT, relative), end);
  assert.equal(nodePolicy.runtimeSource.helper.path, path.join(ROOT, 'scripts/mobile/host-node-trust.mjs'), 'ANDROID_HOST_NODE_SOURCE_ROOT');
  assert.equal(nodePolicy.runtimeSource.bootstrap.path, path.join(ROOT, 'scripts/mobile/host-node-trust-start.mjs'), 'ANDROID_HOST_NODE_SOURCE_ROOT');
  const bootstrap = readAndroidHostInput(nodePolicy.runtimeSource.bootstrap, { end, limit: 16384 });
  const nodeEnvironment = { NODE_OPTIONS: '--use-openssl-ca --import=data:text/javascript;base64,' + bootstrap.toString('base64'), SSL_CERT_FILE: nodePolicy.bundle.path, SSL_CERT_DIR: nodePolicy.emptyDirectory, CASEOPS_HOST_NODE_TRUST_POLICY_FILE: nodePolicyReference.path, CASEOPS_HOST_NODE_TRUST_POLICY_SHA256: nodePolicyReference.sha256 }; bootstrap.fill(0);
  neutralAndroidGradleEnvironment(environment, nodeEnvironment);
  const gradle = readJson(gradlePolicyReference, { end });
  const sharedJavaOptions = androidSharedJavaOptions(gradle);
  const runtimeEnvironment = { [ANDROID_HOST_ENV.file]: path.join(directory, 'policy.json'), PATH: directory + path.delimiter + environment.PATH };
  assertAndroidNodePath(runtimeEnvironment, path.join(directory, 'node'), environment.PATH);
  fs.mkdirSync(directory, { mode: 0o700 }); privateDirectory(directory, end);
  const privateJavaHome = environment.HOME, privateJavaTmp = privateJavaTemporaryBinding(environment.TMPDIR, end);
  const javaOptions = sharedJavaOptions + ' -Djava.io.tmpdir=' + privateJavaTmp.path + ' -Duser.home=' + privateJavaHome;
  // Validate the public binding before staging either executable or policy.
  bindAndroidJavaHome({ HOME: privateJavaHome, TMPDIR: privateJavaTmp.path, JAVA_TOOL_OPTIONS: sharedJavaOptions, CASEOPS_HOST_PLATFORM_TRUST_POLICY_FILE: gradlePolicyReference.path, CASEOPS_HOST_PLATFORM_TRUST_POLICY_SHA256: gradlePolicyReference.sha256 }, { privateJavaHome, privateJavaTmp, sharedJavaOptions, javaOptions, gradlePolicyReference }, end);
  const nodeShim = writeAndroidHostOutput(path.join(directory, 'node'), renderAndroidNodeShim(process.execPath, nodeEnvironment, gradlePolicyReference, javaOptions), end, 0o500);
  const value = { schemaVersion: 1, kind: 'caseops-android-host-role-v1', sourceRoot: ROOT, source, sourceFiles, sourcePath: environment.PATH, nodeExecutable: process.execPath, pythonExecutable: PYTHON, pythonRecipe: PYTHON_RECIPE, nodePolicyReference, gradlePolicyReference, nodeEnvironment, privateJavaHome, privateJavaTmp, privateMavenRepository, sharedJavaOptions, javaOptions, nodeShim, limits: { compileSeconds: 1800, cleanupSeconds: 30, pipeBytes: 67108864 } };
  const policyReference = writeAndroidHostOutput(path.join(directory, 'policy.json'), Buffer.from(JSON.stringify(value) + '\n'), end);
  return { policyReference, descriptor: value, environment: { ...runtimeEnvironment, [ANDROID_HOST_ENV.sha256]: policyReference.sha256 }, actualGradleAdmission: 'required-fresh-before-dispatch', downloads: 0, nativeBuilds: 0 };
}
export function readAndroidHostPolicy(policyReference) {
  const end = performance.now() + 20000;
  for (const [key, expected] of [[ANDROID_HOST_ENV.file, policyReference.path], [ANDROID_HOST_ENV.sha256, policyReference.sha256]]) {
    if (Object.hasOwn(process.env, key)) assert.equal(process.env[key], expected, 'ANDROID_HOST_MAVEN_POLICY_REFERENCE');
  }
  const value = readJson(policyReference, { end, limit: 131072 });
  keys(value, ['schemaVersion', 'kind', 'sourceRoot', 'source', 'sourceFiles', 'sourcePath', 'nodeExecutable', 'pythonExecutable', 'pythonRecipe', 'nodePolicyReference', 'gradlePolicyReference', 'nodeEnvironment', 'privateJavaHome', 'privateJavaTmp', 'privateMavenRepository', 'sharedJavaOptions', 'javaOptions', 'nodeShim', 'limits']);
  assert.ok(value.schemaVersion === 1 && value.kind === 'caseops-android-host-role-v1' && value.sourceRoot === ROOT && value.pythonExecutable === PYTHON && value.nodeExecutable === NODE && process.execPath === NODE, 'ANDROID_HOST_POLICY');
  assert.deepEqual(value.pythonRecipe, PYTHON_RECIPE, 'ANDROID_HOST_EXACT_PYTHON_RECIPE');
  sourceEnvironment(process.env, end);
  assert.deepEqual(value.limits, { compileSeconds: 1800, cleanupSeconds: 30, pipeBytes: 67108864 }); assert.deepEqual(value.source, cleanSource(), 'ANDROID_HOST_SOURCE_CHANGED');
  keys(value.sourceFiles, ['helper', 'marker', 'maintainedSdk', 'platform', 'javaFixture', 'pythonRuntime', 'qaManifest', 'qaObserverPlugin']);
  for (const [name, relative] of Object.entries({ helper: 'scripts/mobile/android-host-launch.mjs', marker: 'scripts/mobile/android-no-paid.gradle', maintainedSdk: 'scripts/mobile/android-maintained-sdk.gradle', platform: 'scripts/mobile/host-platform-trust.py', javaFixture: 'scripts/mobile/fixtures/host-platform-trust/HostPlatformTrust.java', pythonRuntime: 'scripts/mobile/android-maintained-sdk-supervisor.mjs', qaManifest: 'scripts/mobile/android-observer-manifest.py', qaObserverPlugin: 'apps/mobile/plugins/qa-observer.cjs' })) {
    assert.equal(value.sourceFiles[name].path, path.join(ROOT, relative), 'ANDROID_HOST_SOURCE_PATH'); readAndroidHostInput(value.sourceFiles[name], { end }).fill(0);
  }
  assert.equal(value.nodeShim.path, path.join(path.dirname(policyReference.path), 'node'), 'ANDROID_HOST_NODE_SHIM_PATH');
  assertAndroidNodePath(process.env, value.nodeShim.path, value.sourcePath);
  bindAndroidJavaHome({ HOME: process.env.HOME, TMPDIR: process.env.TMPDIR, JAVA_TOOL_OPTIONS: value.sharedJavaOptions, CASEOPS_HOST_PLATFORM_TRUST_POLICY_FILE: value.gradlePolicyReference.path, CASEOPS_HOST_PLATFORM_TRUST_POLICY_SHA256: value.gradlePolicyReference.sha256 }, { privateJavaHome: value.privateJavaHome, privateJavaTmp: value.privateJavaTmp, sharedJavaOptions: value.sharedJavaOptions, javaOptions: value.javaOptions, gradlePolicyReference: value.gradlePolicyReference }, end);
  bindAndroidEmptyMavenRepository(process.env, value.privateMavenRepository, policyReference.sha256, end);
  const shim = readAndroidHostInput(value.nodeShim, { end }); try { assert.ok(shim.equals(renderAndroidNodeShim(value.nodeExecutable, value.nodeEnvironment, value.gradlePolicyReference, value.javaOptions)), 'ANDROID_HOST_NODE_SHIM_BYTES'); } finally { shim.fill(0); }
  assertHostNodeTrust({ policyRef: value.nodePolicyReference, role: 'base' }); neutralAndroidGradleEnvironment(process.env, value.nodeEnvironment); return value;
}
function platformProbePhase(ownerEnds = null) {
  const nowNs = process.hrtime.bigint(), nativeEndNs = nowNs + 60n * 1000000000n;
  if (ownerEnds !== null) {
    keys(ownerEnds, ['workEndNs', 'hardEndNs']);
    assert.ok(typeof ownerEnds.workEndNs === 'bigint' && typeof ownerEnds.hardEndNs === 'bigint'
      && ownerEnds.workEndNs > nowNs && ownerEnds.hardEndNs - ownerEnds.workEndNs === 30n * 1000000000n, 'ANDROID_HOST_ORIGINAL_OWNER_ENDS');
  }
  const phaseEndNs = ownerEnds !== null && ownerEnds.workEndNs < nativeEndNs ? ownerEnds.workEndNs : nativeEndNs;
  const ends = ownerEnds ?? Object.freeze({ workEndNs: nativeEndNs, hardEndNs: nativeEndNs + 30n * 1000000000n });
  return Object.freeze({ phaseEndNs, ownerEnds: ends, end: performance.now() + Number(phaseEndNs - nowNs) / 1000000 });
}
function platformProbeCheck(phase) {
  check(phase.end); assert.ok(process.hrtime.bigint() < phase.phaseEndNs, 'ANDROID_HOST_ORIGINAL_NATIVE60_END');
}
function platformProbeConstructor(policy, phase) {
  platformProbeCheck(phase); assert.deepEqual(policy.pythonRecipe, PYTHON_RECIPE, 'ANDROID_HOST_EXACT_PYTHON_RECIPE');
  assert.equal(policy.pythonExecutable, PYTHON, 'ANDROID_HOST_EXACT_PYTHON18');
  const flags = Object.freeze([...ANDROID_PLATFORM_PROBE_PYTHON_ROLE.flags]);
  assert.deepEqual(flags.slice(0, 4), PYTHON_RECIPE.flagsPrefix);
  assert.ok(flags.length === 5 && flags[4].startsWith('pycache_prefix='), 'ANDROID_HOST_PRIVATE_PYTHON_CACHE_RECIPE');
  const lease = ANDROID_PLATFORM_PROBE_PYTHON_ROLE.verifyStartup.call(ANDROID_PLATFORM_PROBE_PYTHON_ROLE, phase.ownerEnds);
  try {
    platformProbeCheck(phase); assert.deepEqual(flags, ANDROID_PLATFORM_PROBE_PYTHON_ROLE.flags, 'ANDROID_HOST_PYTHON_FLAGS_CHANGED');
    return { lease, flags };
  } catch (primary) {
    const separate = [];
    try { lease.reconcile(); } catch (error) { separate.push({ phase: 'python-runtime-final', type: error?.constructor?.name ?? typeof error }); }
    try { lease.close(); } catch (error) { separate.push({ phase: 'python-runtime-close', type: error?.constructor?.name ?? typeof error }); }
    if (primary && (typeof primary === 'object' || typeof primary === 'function')) try { primary.androidPlatformCleanup = separate; } catch {}
    throw primary;
  }
}
function platformProbeClock(clock, before, after, phase) {
  keys(clock, ['kind', 'domain', 'pythonAnchorNs']);
  assert.ok(clock.kind === 'caseops-platform-probe-clock-v1' && clock.domain === 'PYTHON_MONOTONIC_NS'
    && typeof clock.pythonAnchorNs === 'string' && /^[1-9][0-9]{0,29}$/.test(clock.pythonAnchorNs), 'ANDROID_HOST_FIXED_CLOCK_ACK');
  assert.ok(typeof before === 'bigint' && typeof after === 'bigint' && before <= after
    && after < phase.phaseEndNs, 'ANDROID_HOST_CLOCK_BRACKET_EXPIRED');
  const anchor = BigInt(clock.pythonAnchorNs), deadline = anchor + phase.phaseEndNs - after;
  return Object.freeze({ kind: 'caseops-platform-probe-go-v1', domain: 'PYTHON_MONOTONIC_NS',
    pythonAnchorNs: String(anchor), absoluteDeadlineNs: String(deadline) });
}
async function gradleEnvironment(policy, logFile, phase, policyReference) {
  const end = phase.end;
  let startup, data, neutral;
  const program = "import os,sys,json,base64,time\nanchor=time.monotonic_ns()\nprint(json.dumps({'kind':'caseops-platform-probe-clock-v1','domain':'PYTHON_MONOTONIC_NS','pythonAnchorNs':str(anchor)},separators=(',',':')),flush=True)\nline=sys.stdin.buffer.readline(513)\nassert len(line)<=512 and line.endswith(b'\\n') and sys.stdin.buffer.read(1)==b'','ANDROID_PLATFORM_SINGLE_GO'\ngo=json.loads(line)\nassert type(go)is dict and set(go)=={'kind','domain','pythonAnchorNs','absoluteDeadlineNs'} and (json.dumps(go,separators=(',',':'))+'\\n').encode()==line,'ANDROID_PLATFORM_FIXED_GO'\nassert go['kind']=='caseops-platform-probe-go-v1' and go['domain']=='PYTHON_MONOTONIC_NS' and go['pythonAnchorNs']==str(anchor),'ANDROID_PLATFORM_CLOCK_ANCHOR'\nv=go['absoluteDeadlineNs'];assert type(v)is str and v.isascii() and v.isdecimal() and 0<len(v)<=30 and v[0]!='0','ANDROID_PLATFORM_CLOCK_TYPE'\ndeadline=int(v);assert time.monotonic_ns()<deadline<=anchor+60000000000,'ANDROID_PLATFORM_TRANSLATED_DEADLINE'\ns={'__name__':'retained_android_platform','__file__':sys.argv[1]};exec(compile(base64.b64decode(sys.argv[2]),sys.argv[1],'exec'),s)\ncharged=0\ndef record(value):\n global charged\n b=(json.dumps(value,separators=(',',':'))+'\\n').encode();charged+=len(b)\n if charged>1048576:raise RuntimeError('ANDROID_GRADLE_DIAGNOSTIC_BOUND')\n n=0\n while n<len(b):\n  w=os.write(3,b[n:]);assert w>0;n+=w\n os.fsync(3)\nenv=s['scoped_gradle_environment'](json.loads(sys.argv[3]),dict(os.environ),verification_log=record,absolute_deadline_ns=deadline);print(json.dumps(env,separators=(',',':')))\n";
  let fd, output = Buffer.alloc(0), received = 0, overflow = false, bodyFailed = false, original, hasOriginal = false, closeObserved = false;
  try {
    startup = platformProbeConstructor(policy, phase);
    data = readAndroidHostInput(policy.sourceFiles.platform, { end });
    neutral = neutralAndroidGradleEnvironment(process.env, policy.nodeEnvironment);
    fd = fs.openSync(logFile, fs.constants.O_RDWR | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
    const initial = fs.fstatSync(fd, { bigint: true }), initialNamed = fs.lstatSync(logFile, { bigint: true }), parents = namespace(logFile, end);
    assert.ok(initial.isFile() && initial.uid === BigInt(process.getuid()) && initial.nlink === 1n && initial.size === 0n && (initial.mode & 0o777n) === 0o600n && same(initial, initialNamed), 'ANDROID_GRADLE_EXCLUSIVE_DIAGNOSTIC');
    await new Promise((resolve, reject) => {
      platformProbeCheck(phase);
      const timeout = Number((phase.phaseEndNs - process.hrtime.bigint()) / 1000000n); assert.ok(timeout > 0, 'ANDROID_HOST_ORIGINAL_NATIVE60_END');
      const before = process.hrtime.bigint();
      const child = spawn(PYTHON, [...startup.flags, '-c', program, policy.sourceFiles.platform.path, data.toString('base64'), JSON.stringify(policy.gradlePolicyReference)], { env: neutral, stdio: ['pipe', 'pipe', 'inherit', fd], timeout, killSignal: 'SIGTERM' });
      let spawnError, hasSpawnError = false, clockSeen = false, deadlineSent = false;
      const remember = error => { if (!hasSpawnError) { spawnError = error; hasSpawnError = true; } };
      child.stdin.on('error', remember); child.on('error', remember);
      child.stdout.on('data', part => {
        if (part.length <= 65536 - received && !overflow) { received += part.length; output = Buffer.concat([output, part]); }
        else { overflow = true; child.stdin.end(); return; }
        const stop = output.indexOf(10);
        if (!clockSeen && stop >= 0) {
          clockSeen = true;
          try {
            platformProbeCheck(phase); assert.ok(stop <= 512, 'ANDROID_HOST_CLOCK_ACK_BOUND');
            const clock = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(output.subarray(0, stop)));
            const go = platformProbeClock(clock, before, process.hrtime.bigint(), phase), raw = JSON.stringify(go) + '\n';
            assert.ok(Buffer.byteLength(raw) <= 512, 'ANDROID_HOST_CLOCK_GO_BOUND');
            output = Buffer.from(output.subarray(stop + 1)); child.stdin.end(raw); deadlineSent = true;
          } catch (error) { remember(error); child.stdin.end(); }
        }
      });
      child.on('close', (code, signal) => { closeObserved = true; if (hasSpawnError) reject(spawnError);
        else if (code === 0 && signal === null && !overflow && clockSeen && deadlineSent) resolve();
        else reject(new Error('ANDROID_GRADLE_ADMISSION_REFUSED')); });
    });
    fs.fsyncSync(fd); const state = fs.fstatSync(fd, { bigint: true }), named = fs.lstatSync(logFile, { bigint: true }); assert.ok(state.isFile() && state.nlink === 1n && state.uid === BigInt(process.getuid()) && state.size > 0n && state.size <= 1048576n && same(state, named), 'ANDROID_GRADLE_DIAGNOSTIC_FILE');
    for (const key of ['dev', 'ino', 'uid', 'gid', 'mode', 'nlink']) assert.equal(initial[key], state[key], 'ANDROID_GRADLE_DIAGNOSTIC_IDENTITY');
    assert.deepEqual(namespace(logFile, end), parents, 'ANDROID_GRADLE_DIAGNOSTIC_NAMESPACE'); check(end);
    platformProbeCheck(phase); assert.equal(closeObserved, true, 'ANDROID_HOST_PLATFORM_CLOSE_UNOBSERVED');
    const result = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(output));
    const binding = { privateJavaHome: policy.privateJavaHome, privateJavaTmp: policy.privateJavaTmp, sharedJavaOptions: policy.sharedJavaOptions, javaOptions: policy.javaOptions, gradlePolicyReference: policy.gradlePolicyReference };
    const bound = bindAndroidJavaHome(result, binding, end);
    for (const [key, expected] of [[ANDROID_HOST_ENV.file, policyReference.path], [ANDROID_HOST_ENV.sha256, policyReference.sha256]]) {
      if (Object.hasOwn(bound, key)) assert.equal(bound[key], expected, 'ANDROID_HOST_MAVEN_POLICY_REFERENCE');
    }
    const roleEnvironment = { ...bound, [ANDROID_HOST_ENV.file]: policyReference.path, [ANDROID_HOST_ENV.sha256]: policyReference.sha256 };
    return bindAndroidEmptyMavenRepository(roleEnvironment, policy.privateMavenRepository, policyReference.sha256, end);
  } catch (error) { bodyFailed = true; original = error; hasOriginal = true; throw error; }
  finally {
    const separate = []; let first, hasFirst = false;
    const remember = (phase, error) => { separate.push({ phase, type: error === null ? 'Null' : error === undefined ? 'Undefined' : error?.constructor?.name ?? typeof error }); if (!hasFirst) { first = error; hasFirst = true; } };
    try { data?.fill(0); } catch (error) { remember('platform-source-clear', error); }
    try { output.fill(0); } catch (error) { remember('platform-output-clear', error); }
    if (fd !== undefined) try { fs.closeSync(fd); } catch (error) { remember('platform-diagnostic-close', error); }
    if (startup) {
      try { startup.lease.reconcile(); } catch (error) { remember('python-runtime-final', error); }
      try { startup.lease.close(); } catch (error) { remember('python-runtime-close', error); }
    }
    if (hasOriginal && original && (typeof original === 'object' || typeof original === 'function')) try { original.androidPlatformCleanup = separate; } catch {}
    if (hasFirst && !hasOriginal) throw first;
  }
}
/** Fresh shared-JDK admission only. It never starts Gradle or builds an app. */
export async function prepareAndroidGradleEnvironment(policyReference, ownerEnds = null) {
  const policy = readAndroidHostPolicy(policyReference), phase = platformProbePhase(ownerEnds);
  return { environment: await gradleEnvironment(policy, path.join(path.dirname(policyReference.path), 'gradle-verification.jsonl'), phase, policyReference), policy };
}
export async function prepareAndroidGradleDispatch(policyReference, args, ownerEnds = null) {
  const policy = readAndroidHostPolicy(policyReference), cwd = path.join(ROOT, 'apps/mobile/android'); assert.equal(fs.realpathSync(process.cwd()), cwd, 'ANDROID_HOST_GENERATED_PROJECT_REQUIRED');
  assert.deepEqual(args, androidGradleArguments(process.env.JAVA_HOME, process.env.CASEOPS_ANDROID_JDK17_HOME), 'ANDROID_HOST_CANONICAL_GRADLE_ARGV');
  assert.equal(process.env.CASEOPS_ANDROID_COMPILE_READY_GO, policy.source.sourceSha, 'ANDROID_HOST_COMPILE_NOT_ARMED');
  const phase = platformProbePhase(ownerEnds), end = phase.end, logFile = path.join(path.dirname(policyReference.path), 'gradle-verification.jsonl'), env = await gradleEnvironment(policy, logFile, phase, policyReference);
  platformProbeCheck(phase);
  const executionArgs = androidGradleExecutionArguments(args, policy, env, end);
  env.CASEOPS_ANDROID_MARKED_SOURCE_ROOT = ROOT;
  const initDirectory = path.join(env.GRADLE_USER_HOME, 'init.d'); privateDirectory(env.GRADLE_USER_HOME, end); fs.mkdirSync(initDirectory, { mode: 0o700 });
  const maintainedSdk = readAndroidHostInput(policy.sourceFiles.maintainedSdk, { end, limit: 32768 });
  try { writeAndroidHostOutput(path.join(env.GRADLE_USER_HOME, 'caseops-sdk.gradle'), maintainedSdk, end); } finally { maintainedSdk.fill(0); }
  const marker = readAndroidHostInput(policy.sourceFiles.marker, { end, limit: 32768 }); try { writeAndroidHostOutput(path.join(initDirectory, 'caseops-no-paid.gradle'), marker, end); } finally { marker.fill(0); }
  return { policy, cwd, env, executionArgs, end };
}
/** Store executor supplies its private one-use capability before this projection. */
export async function prepareAndroidStoreGradleDispatch(policyReference, args, binding, ownerEnds) {
  assert.deepEqual(args, androidStoreGradleArguments(binding), 'ANDROID_STORE_CANONICAL_GRADLE_ARGV');
  const policy = readAndroidHostPolicy(policyReference), cwd = path.join(ROOT, 'apps/mobile/android');
  assert.equal(fs.realpathSync(cwd), cwd, 'ANDROID_HOST_GENERATED_PROJECT_REQUIRED');
  const phase = platformProbePhase(ownerEnds), end = phase.end;
  const env = await gradleEnvironment(policy, path.join(binding.output, 'store-gradle-verification.jsonl'), phase, policyReference);
  platformProbeCheck(phase); env.CASEOPS_ANDROID_MARKED_SOURCE_ROOT = ROOT;
  const initDirectory = path.join(env.GRADLE_USER_HOME, 'init.d'); privateDirectory(env.GRADLE_USER_HOME, end);
  fs.mkdirSync(initDirectory, { mode: 0o700 });
  for (const [ref, file] of [[policy.sourceFiles.maintainedSdk, path.join(env.GRADLE_USER_HOME, 'caseops-sdk.gradle')],
    [policy.sourceFiles.marker, path.join(initDirectory, 'caseops-no-paid.gradle')]]) {
    const bytes = readAndroidHostInput(ref, { end, limit: 32768 });
    try { writeAndroidHostOutput(file, bytes, end); } finally { bytes.fill(0); }
  }
  return { policy, cwd, env, executionArgs: [...args, '-Pkotlin.daemon.jvmargs=' + policy.javaOptions], end };
}
export async function runAndroidGradle(policyReference, args) {
  if (['CASEOPS_ANDROID_MAINTAINED_SDK_GENERATION', 'CASEOPS_ANDROID_MAINTAINED_SDK_LEASE_REF', 'CASEOPS_ANDROID_MAINTAINED_SDK_MAVEN'].some(key => Object.hasOwn(process.env, key))) {
    const sdk = await import('./android-maintained-sdk.mjs');
    return sdk.runAndroidMaintainedGradleChild(policyReference, args);
  }
  const { cwd, env, executionArgs } = await prepareAndroidGradleDispatch(policyReference, args);
  return await new Promise((resolve, reject) => { const child = spawn(executionArgs[0], executionArgs.slice(1), { cwd, env, stdio: 'inherit' }); child.on('error', reject); child.on('close', (code, signal) => signal === null && Number.isInteger(code) ? resolve(code) : reject(new Error('ANDROID_GRADLE_OUTCOME_UNKNOWN'))); });
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const [role, ...args] = process.argv.slice(2);
    if (role === 'gradle' && args.shift() === '--') process.exitCode = await runAndroidGradle({ path: process.env[ANDROID_HOST_ENV.file], sha256: process.env[ANDROID_HOST_ENV.sha256] }, args);
    else throw new Error('ANDROID_HOST_COMMAND');
  } catch { console.error('Android host role preparation refused.'); process.exitCode = 1; }
}
