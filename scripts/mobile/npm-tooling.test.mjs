import assert from 'node:assert/strict';
import childProcess, { spawnSync } from 'node:child_process';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import https from 'node:https';
import http from 'node:http';
import { EventEmitter } from 'node:events';
import { auditNpmInventory, NPM_ARTIFACT, npmAdvisoryDiagnostic, npmAdvisoryInventory, npmToolingLabel, npmWindowsOwnerDiagnostic, prepareNpm, readPinnedArchive, regularTarMembers, reviewNpmWindowsOwnerOutput, reviewNpmCIArchiveHardenResult, runCINpm, runNpm, verifyInstalledNpm } from './npm-tooling.mjs';
import { installNpmRegistryTransport } from './npm-registry.mjs';
import { readFixtureBytes } from './fixtures/picomatch-byte-input.mjs';

const archive = process.env.CASEOPS_TEST_NPM_ARCHIVE || fileURLToPath(new URL('../../apps/mobile/vendor/npm-11.12.1-caseops-security/npm-11.12.1-caseops-security.tgz', import.meta.url));
const hash = b => createHash('sha256').update(b).digest('hex');
function fixture(t) { const root = (fs.realpathSync.native ?? fs.realpathSync)(fs.mkdtempSync(path.join(os.tmpdir(), 'caseops-npm-test-'))); t.after(() => fs.rmSync(root, { recursive: true, force: true })); return root; }
// An open Windows handle may prevent replacement. Keep that native refusal and
// then model only a mismatched named inode; this is a unit double, not OS proof.
function replaceNamedFixture(replacement, target, fd, platform = process.platform) {
  try { fs.renameSync(replacement, target); return false; }
  catch (error) {
    assert.equal(platform, 'win32'); assert.equal(error.code, 'EPERM');
    assert.equal(fs.lstatSync(target, { bigint: true }).ino, fs.fstatSync(fd, { bigint: true }).ino);
    return true;
  }
}
function fixtureRenameMode(mode, run) {
  return mode === 'native' ? run(process.platform) : withFs({ renameSync() { const error = new Error('CONTROL_WINDOWS_OPEN_HANDLE'); error.code = 'EPERM'; throw error; } }, () => run('win32'));
}
function tar(entries) {
  const blocks = [];
  for (const { name = 'package/a', bytes = Buffer.from('ordinary'), mode = 0o644, type = '0' } of entries) {
    const h = Buffer.alloc(512); h.write(name); h.write(mode.toString(8).padStart(7, '0') + '\0', 100);
    h.write('0000000\0', 108); h.write('0000000\0', 116); h.write(bytes.length.toString(8).padStart(11, '0') + '\0', 124);
    h.write('00000000000\0', 136); h.fill(32, 148, 156); h.write(type, 156); h.write('ustar\0', 257); h.write('00', 263);
    const sum = h.reduce((a, b) => a + b, 0); h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
    blocks.push(h, bytes, Buffer.alloc((512 - bytes.length % 512) % 512));
  }
  return Buffer.concat([...blocks, Buffer.alloc(1024)]);
}
function withFs(overrides, fn) {
  const prior = Object.fromEntries(Object.keys(overrides).map(k => [k, fs[k]]));
  for (const [k, wrap] of Object.entries(overrides)) fs[k] = (...args) => wrap(prior[k], ...args);
  try { return fn(); } finally { Object.assign(fs, prior); }
}
async function withFsAsync(overrides, fn) {
  const prior = Object.fromEntries(Object.keys(overrides).map(k => [k, fs[k]]));
  for (const [k, wrap] of Object.entries(overrides)) fs[k] = (...args) => wrap(prior[k], ...args);
  try { return await fn(); } finally { Object.assign(fs, prior); }
}
function installed(t) {
  const root = fixture(t), file = path.join(root, 'ordinary'), bytes = Buffer.from('ordinary'); fs.writeFileSync(file, bytes); fs.chmodSync(file, 0o644);
  return { root, file, rows: [{ path: 'ordinary', mode: 0o644, bytes, sha256: hash(bytes) }], directories: new Set([root]), uid: fs.lstatSync(root, { bigint: true }).uid };
}
function verify(v) { return verifyInstalledNpm(v.root, v.rows, v.directories, performance.now() + 5000, v.uid); }

test('the exact pinned installer classifies every package, marker and embedded dependency', () => {
  const bytes = readPinnedArchive(archive), members = regularTarMembers(gunzipSync(bytes)), graph = npmAdvisoryInventory(members);
  assert.equal(hash(bytes), NPM_ARTIFACT.sha256); assert.equal(members.length, 2289);
  assert.equal(graph.logicalPackages, 142); assert.equal(graph.ownedModuleMarkers, 36); assert.equal(graph.rows.length, 143); assert.equal(graph.names, 139);
  assert.deepEqual(graph.graph.glob, ['15.0.20']); assert.deepEqual(graph.graph['path-scurry'], ['4.1.8']); assert.deepEqual(graph.graph.minimatch, ['11.0.31']);
  assert.deepEqual(graph.graph.semver, ['7.8.6']); assert.deepEqual(graph.graph['http-cache-semantics'], ['4.3.0']);
  assert.deepEqual(graph.graph.promzard, ['3.0.1-caseops.1']); assert.deepEqual(graph.graph['postcss-selector-parser'], ['7.1.8']);
  // GHSA-3924-r96c-gp9w & GHSA-p9q2-3w37-w9wr: official glob 15.0.20 carries minimatch ^11.0.31 directly.
  assert.deepEqual(graph.rows.filter(row => row.name === 'minimatch').map(row => [row.role, row.version]).sort(),
    [['installed', '11.0.31']]);
  assert.deepEqual(graph.graph['brace-expansion'], ['5.1.6']);
  assert.deepEqual(graph.graph.tar, ['8.2.3', '8.2.3-caseops.1']);
  assert.deepEqual(graph.rows.filter(row => row.name === 'tar').map(row => [row.role, row.version]).sort(),
    [['explicit-upstream-mapping', '8.2.3'], ['installed', '8.2.3-caseops.1']]);
  for (const orphan of ['chownr', '@isaacs/fs-minipass', 'cssesc']) assert.equal(graph.graph[orphan], undefined);
  assert.deepEqual(graph.graph.yallist, ['4.0.0']);
  assert.deepEqual(graph.rows.filter(row => row.name === 'brace-expansion').map(row => [row.role, row.version]).sort(),
    [['installed', '5.1.6']]);
  assert.deepEqual(graph.graph['@isaacs/nonrecursive-glob-match'], ['1.1.14']);
  assert.deepEqual(graph.graph['lru-cache'], ['11.2.7']);
});
test('a changed archive is refused before extraction or CLI execution', t => {
  const root = fixture(t), input = path.join(root, 'changed.tgz'), bytes = readPinnedArchive(archive); bytes[bytes.length - 1] ^= 1; fs.writeFileSync(input, bytes);
  assert.throws(() => readPinnedArchive(input), /NPM_TOOLING_ARCHIVE_DIGEST/); assert.deepEqual(fs.readdirSync(root), ['changed.tgz']);
});
test('the two reviewed diff module markers retain sideEffects false without admitting unrelated metadata', () => {
  const members = regularTarMembers(gunzipSync(readPinnedArchive(archive)));
  for (const name of ['package/node_modules/diff/libcjs/package.json', 'package/node_modules/diff/libesm/package.json']) {
    const changed = members.map(row => row.path === name ? { ...row, bytes: Buffer.from(JSON.stringify({ type: 'module', sideEffects: true })) } : row);
    assert.throws(() => npmAdvisoryInventory(changed), /NPM_TOOLING_UNCLASSIFIED_MANIFEST/);
  }
});
test('an unexpected partial package identity is refused instead of omitted from the advisory graph', () => {
  const members = regularTarMembers(gunzipSync(readPinnedArchive(archive))), marker = members.find(row => row.path.endsWith('/minimatch/dist/esm/package.json'));
  assert.ok(marker);
  const changed = members.map(row => row === marker ? { ...row, bytes: Buffer.from('{"type":"module","name":"hidden-package"}') } : row);
  assert.throws(() => npmAdvisoryInventory(changed), /NPM_TOOLING_UNCLASSIFIED_MANIFEST/);
});
test('archive descriptors close on read failure and a named inode replacement is rejected', () => {
  let opened, closed;
  withFs({ openSync(original, ...args) { const fd = original(...args); if (args[0] === archive) opened = fd; return fd; },
    readSync(original, fd, ...args) { if (fd === opened) throw new Error('CONTROL_READ_FAILURE'); return original(fd, ...args); },
    closeSync(original, fd) { if (fd === opened) closed = fd; return original(fd); } }, () => assert.throws(() => readPinnedArchive(archive), /CONTROL_READ_FAILURE/));
  assert.equal(closed, opened); assert.throws(() => fs.fstatSync(opened), { code: 'EBADF' });
  withFs({ lstatSync(original, file, ...args) { const s = original(file, ...args); return file === archive ? new Proxy(s, { get: (target, key) => key === 'ino' ? s.ino + 1n : Reflect.get(target, key) }) : s; } },
    () => assert.throws(() => readPinnedArchive(archive), /NPM_TOOLING_NAMED_DESCRIPTOR_CHANGED/));
});
test('portable tar paths reject traversal, absolute, duplicate and case-folded aliases', () => {
  for (const name of ['../escape', '/package/a', 'package/../a', 'package/a\\b', 'package/a.', 'package//a'])
    assert.throws(() => regularTarMembers(tar([{ name }])), /NPM_TOOLING_TAR_PATH/);
  for (const name of ['package/a', 'package/A']) assert.throws(() => regularTarMembers(tar([{}, { name }])), /NPM_TOOLING_TAR_PATH/);
});
test('links, directories and extension records cannot enter a regular-only installer', () => {
  for (const type of ['1', '2', '5', 'x', 'g', 'L']) assert.throws(() => regularTarMembers(tar([{ type }])), /NPM_TOOLING_TAR_REGULAR_ONLY/);
});
test('tar checksum and unsafe modes are refused', () => {
  const input = tar([{}]); input[0] ^= 1; assert.throws(() => regularTarMembers(input), /NPM_TOOLING_TAR_CHECKSUM/);
  for (const mode of [0o777, 0o4644, 0o2644, 0o600]) assert.throws(() => regularTarMembers(tar([{ mode }])), /NPM_TOOLING_TAR_MODE_EXTENT/);
});
test('truncation, nonzero padding and hidden trailing members are refused', () => {
  assert.throws(() => regularTarMembers(tar([{}]).subarray(0, 1024)), /NPM_TOOLING_TAR_BOUND/);
  const pad = tar([{}]); pad[530] = 1; assert.throws(() => regularTarMembers(pad), /NPM_TOOLING_TAR_PADDING/);
  const trailing = tar([{}]); trailing[trailing.length - 1] = 1; assert.throws(() => regularTarMembers(trailing), /NPM_TOOLING_TAR_END/);
});
test('complete installed proof includes the root and charges both scans and final reconciliation', t => {
  const value = installed(t), result = verify(value); assert.equal(result.entries, 2); assert.equal(result.observations, 6); assert.equal(result.bytesRead, 16);
});
test('a payload change during the paired observation is refused', t => {
  const value = installed(t); let rootReads = 0;
  withFs({ readdirSync(original, file, ...args) { if (file === value.root && ++rootReads === 2) fs.writeFileSync(value.file, 'mutation'); return original(file, ...args); } },
    () => assert.throws(() => verify(value), /NPM_TOOLING_INSTALLED_(?:PAYLOAD_CHANGED|FILE_CHANGED)/));
});
test('a file inserted after discovery is refused by final root reconciliation', t => {
  const value = installed(t); let rootReads = 0;
  withFs({ readdirSync(original, file, ...args) { if (file === value.root && ++rootReads === 3) fs.writeFileSync(path.join(file, 'late'), 'late'); return original(file, ...args); } },
    () => assert.throws(() => verify(value), /NPM_TOOLING_FINAL_DIRECTORY_CHANGED/));
});
test('unexpected empty directories and changed file owners cannot yield a zero-copy proof', t => {
  const value = installed(t); fs.mkdirSync(path.join(value.root, 'extra'));
  assert.throws(() => verify(value), /NPM_TOOLING_UNEXPECTED_INSTALLED_FILE/); fs.rmdirSync(path.join(value.root, 'extra'));
  withFs({ lstatSync(original, file, ...args) { const s = original(file, ...args); return file === value.file ? new Proxy(s, { get: (target, key) => key === 'uid' ? s.uid + 1n : Reflect.get(target, key) }) : s; } },
    () => assert.throws(() => verify(value), /NPM_TOOLING_INSTALLED_OWNER/));
});
test('an incomplete installed inventory fails instead of reporting an empty success', t => {
  const value = installed(t); withFs({ readdirSync(original, file, ...args) { return file === value.root ? [] : original(file, ...args); } },
    () => assert.throws(() => verify(value), /NPM_TOOLING_COMPLETE_INSTALLED_INVENTORY/));
});
test('new staged bytes execute the unchanged npm CLI and a healthy full dependency graph', async t => {
  const root = fixture(t), result = prepareNpm({ parent: root, archive }); assert.equal(result.files, 2289); assert.equal(result.inventory.entries, 2731); assert.equal(result.inventory.observations, 8193);
  assert.ok(Object.entries(result.environment).every(([name, value]) => name.length + value.length < 8191));
  assert.ok(result.environment.CASEOPS_PINNED_NPM_ENTRY.endsWith('caseops-entry.mjs'));
  assert.equal(result.environment.CASEOPS_PINNED_NPM_BOOTSTRAP.includes('\n'), false);
  const user = path.join(root, 'user.npmrc'), global = path.join(root, 'global.npmrc'); fs.writeFileSync(user, ''); fs.writeFileSync(global, '');
  const env = { ...process.env, NODE_DISABLE_COMPILE_CACHE: '1', HOME: root, USERPROFILE: root, NPM_CONFIG_CACHE: path.join(root, 'cache'), NPM_CONFIG_USERCONFIG: user, NPM_CONFIG_GLOBALCONFIG: global };
  for (const key of Object.keys(env)) if (key.toUpperCase() === 'PATH') delete env[key]; Object.assign(env, result.environment);
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ private: true, scripts: { nested: 'npm --version' } }));
  for (const args of [['--version'], ['ls', '--all', '--omit=dev', '--json', '--prefix', path.dirname(path.dirname(result.cli))], ['run', '--silent', 'nested']]) {
    const run = spawnSync(process.execPath, ['--input-type=module', '--eval', result.environment.CASEOPS_PINNED_NPM_BOOTSTRAP, '--', 'npm', ...args], { env, cwd: root, encoding: 'utf8', timeout: 15000, maxBuffer: 65536, windowsHide: true });
    assert.equal(run.error, undefined); assert.equal(run.status, 0, run.stderr); assert.equal(run.signal, null);
    if (args[0] === 'ls') assert.equal(JSON.parse(run.stdout).version, '11.12.1'); else assert.equal(run.stdout.trim(), '11.12.1');
  }
  // GHSA-fc4x-77cm-c82f / CVE-2026-127109: verify staged promzard 3.0.1-caseops.1
  // accepts valid init-package-json keys (including `package`) and refuses crafted ctx keys.
  const promzardPath = path.join(result.root, 'package/node_modules/promzard/lib/index.js');
  const promzardCheck = spawnSync(process.execPath, ['-e', `
    const assert = require('node:assert/strict');
    const promzard = require(${JSON.stringify(promzardPath)});
    (async () => {
      const ok = await promzard.fromBuffer('exports.name = package.name; exports.flag = yes;', { yes: true, package: { name: 'demo' } });
      assert.deepEqual(ok, { name: 'demo', flag: true });
      for (const badKey of ['a){ globalThis.__PROMZARD_PWN__ = 1 }; (function(b', 'a=1', 'a,b', 'return', 'a b']) {
        await assert.rejects(
          promzard.fromBuffer('exports.ok = 1;', { [badKey]: 1 }),
          { name: 'TypeError', message: /Invalid promzard context property name/ }
        );
      }
      assert.equal(globalThis.__PROMZARD_PWN__, undefined);
    })().catch(err => { console.error(err); process.exit(1); });
  `], { encoding: 'utf8', timeout: 10000, windowsHide: true });
  assert.equal(promzardCheck.error, undefined);
  assert.equal(promzardCheck.status, 0, promzardCheck.stderr);
  // GHSA-67xj-gfww-g738: verify staged postcss-selector-parser 7.1.8 parses ordinary
  // selectors and large crafted inputs in linear time without requiring orphaned cssesc.
  const pspPath = path.join(result.root, 'package/node_modules/postcss-selector-parser/dist/index.js');
  const pspCheck = spawnSync(process.execPath, ['-e', `
    const assert = require('node:assert/strict');
    const psp = require(${JSON.stringify(pspPath)});
    const parsed = psp().astSync('.foo > #bar[data-x="1"]:not(.baz)');
    assert.equal(parsed.nodes.length, 1);
    const start = performance.now();
    psp().astSync(' '.repeat(20000) + '.a');
    psp().astSync('[a="' + '\\\\ '.repeat(5000) + '"]');
    psp().astSync(','.repeat(10000) + 'a');
    assert.ok(performance.now() - start < 2000, 'postcss-selector-parser exceeded linear-time budget');
  `], { encoding: 'utf8', timeout: 10000, windowsHide: true });
  assert.equal(pspCheck.error, undefined);
  assert.equal(pspCheck.status, 0, pspCheck.stderr);
});

test('real installed workspace links retain transitive overrides after the original refusal', async t => {
  const root = fixture(t), prepared = prepareNpm({ parent: root, archive });
  const baseline = fileURLToPath(new URL('../../apps/mobile/vendor/npm-11.12.1-caseops-security/upstream/npm-11.12.1-caseops-security-20261028.tgz', import.meta.url));
  const raw = readFixtureBytes(baseline, 4043346);
  assert.equal(raw.length, 4043346);
  assert.equal(hash(raw), 'fcfa9290ee0acca362be71768de3dcc591f6af00622270529e70fbb25b831052');
  const legacy = path.join(root, 'legacy'); fs.mkdirSync(legacy);
  const rows = regularTarMembers(gunzipSync(raw, { maxOutputLength: 33554432 }));
  assert.equal(rows.length, 2149);
  for (const row of rows) {
    const target = path.join(legacy, row.path);
    assert.ok(target.startsWith(legacy + path.sep));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, row.bytes, { flag: 'wx', mode: row.mode });
    assert.equal(hash(fs.readFileSync(target)), row.sha256);
  }
  const project = path.join(root, 'workspace-proof'); fs.mkdirSync(project);
  function manifest(relative, value) {
    const file = path.join(project, relative, 'package.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(value), { flag: 'wx' });
  }
  manifest('', { name: 'override-root', version: '1.0.0', private: true,
    workspaces: ['workspace'], overrides: { 'owned-leaf': '2.0.0' } });
  manifest('workspace', { name: 'owned-workspace', version: '1.0.0', dependencies: { 'owned-bridge': '1.0.0' } });
  manifest('node_modules/owned-bridge', { name: 'owned-bridge', version: '1.0.0', dependencies: { 'owned-leaf': '^1.0.0' } });
  manifest('node_modules/owned-leaf', { name: 'owned-leaf', version: '2.0.0' });
  const target = path.join(project, 'workspace'), link = path.join(project, 'node_modules/owned-workspace');
  assert.ok(target.startsWith(project + path.sep) && link.startsWith(project + path.sep));
  fs.symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(fs.realpathSync(link), fs.realpathSync(target));
  const calls = [], originalHttp = { request: http.request, get: http.get },
    originalHttps = { request: https.request, get: https.get }, originalFetch = globalThis.fetch;
  const deny = () => { calls.push('unexpected-network'); throw new Error('OWNED_OFFLINE_WORKSPACE_PROOF'); };
  try {
    http.request = http.get = https.request = https.get = globalThis.fetch = deny;
    syncBuiltinESMExports();
    const OldArborist = createRequire(path.join(legacy, 'package/bin/npm-cli.js'))('@npmcli/arborist');
    const NewArborist = createRequire(prepared.cli)('@npmcli/arborist');
    const before = await new OldArborist({ path: project, offline: true }).loadActual();
    const oldEdge = before.children.get('owned-workspace').target.edgesOut.get('owned-bridge').to.edgesOut.get('owned-leaf');
    assert.equal(oldEdge.rawSpec, '^1.0.0'); assert.equal(oldEdge.error, 'INVALID');
    const after = await new NewArborist({ path: project, offline: true }).loadActual();
    const edge = after.children.get('owned-workspace').target.edgesOut.get('owned-bridge').to.edgesOut.get('owned-leaf');
    assert.equal(edge.rawSpec, '^1.0.0'); assert.equal(edge.spec, '2.0.0');
    assert.equal(edge.error, null); assert.equal(edge.to.version, '2.0.0');
    assert.equal(edge.overrides.value, '2.0.0'); assert.deepEqual(calls, []);
  } finally {
    Object.assign(http, originalHttp); Object.assign(https, originalHttps); globalThis.fetch = originalFetch;
    syncBuiltinESMExports();
  }
});

test('nested npm and npx execute the exact repaired CLI despite a different hostile global version', t => {
  const root = fixture(t), result = prepareNpm({ parent: root, archive });
  const hostile = path.join(root, 'hostile'); fs.mkdirSync(hostile);
  fs.writeFileSync(path.join(hostile, process.platform === 'win32' ? 'npm.cmd' : 'npm'), process.platform === 'win32'
    ? '@ECHO off\r\nECHO 10.9.9\r\nEXIT /B 91\r\n' : '#!/bin/sh\nprintf "10.9.9\\n"\nexit 91\n', { mode: 0o755 });
  const user = path.join(root, 'user.npmrc'), global = path.join(root, 'global.npmrc'); fs.writeFileSync(user, ''); fs.writeFileSync(global, '');
  const env = { ...process.env, NODE_DISABLE_COMPILE_CACHE: '1', HOME: root, USERPROFILE: root, NPM_CONFIG_CACHE: path.join(root, 'cache'), NPM_CONFIG_USERCONFIG: user,
    NPM_CONFIG_GLOBALCONFIG: global, NPM_CONFIG_OFFLINE: 'true', NPM_CONFIG_UPDATE_NOTIFIER: 'false' };
  for (const key of Object.keys(env)) if (key.toUpperCase() === 'PATH') delete env[key]; Object.assign(env, result.environment);
  env.PATH = [path.join(result.root, 'bin'), hostile, path.dirname(process.execPath), process.env.PATH || ''].join(path.delimiter);
  const identity = 'node -p "JSON.stringify({cli:process.env.npm_execpath,node:process.execPath})"';
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ private: true, scripts: { nested: 'npm run --silent identity', identity } }));
  for (const mode of ['npm', 'npx']) {
    const args = mode === 'npm' ? ['run', '--silent', 'nested'] : ['--no-install', '-c', 'npm run --silent identity'];
    const run = spawnSync(process.execPath, ['--input-type=module', '--eval', result.environment.CASEOPS_PINNED_NPM_BOOTSTRAP, '--', mode, ...args],
      { env, cwd: root, encoding: 'utf8', timeout: 15000, maxBuffer: 65536, windowsHide: true });
    assert.equal(run.error, undefined); assert.equal(run.status, 0, run.stderr); assert.equal(run.signal, null);
    assert.deepEqual(JSON.parse(run.stdout), { cli: result.cli, node: process.execPath });
  }
  const records = fs.readdirSync(path.join(result.root, 'transport'));
  for (const name of records) { const rows = fs.readFileSync(path.join(result.root, 'transport', name), 'utf8').trim().split('\n').map(JSON.parse); assert.deepEqual(rows, [{ event: 'transport-finished', requests: 0, receivedBytes: 0 }]); }
  assert.ok(records.length === 4 && records.every(name => /^[0-9]+-[a-f0-9]{16}\.jsonl$/.test(name)));
});

function withNativeRequest(t, run) {
  const root = fixture(t), original = https.request, requests = [];
  https.request = (options, callback) => {
    const req = new EventEmitter(); req.socket = { authorized: true }; req.getHeader = key => options.headers[key];
    req.setTimeout = (timeout, fn) => { req.timeout = timeout; req.timeoutCallback = fn; return req; };
    req.destroy = error => { req.destroyed = error || true; return req; }; req.end = () => { req.ended = true; return req; };
    req.write = bytes => { (req.payload ??= []).push(bytes); return true; };
    requests.push({ options, callback, req }); return req;
  };
  let transport;
  try {
    transport = installNpmRegistryTransport({ logPath: path.join(root, 'requests.jsonl'), deadline: Date.now() + 5000 });
    run({ requests, transport, root });
  } finally { try { transport?.close(); } finally { https.request = original; } }
}
test('ordinary npm transport preserves native request identity payload auth and timeout while marking every caller retry', t => {
  withNativeRequest(t, ({ requests, root }) => {
    const callback = () => {}, token = 'synthetic-only-token';
    const first = https.request('https://registry.npmjs.org/package?synthetic=private', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'content-type': 'application/json' } }, callback);
    const payload = Buffer.from('{"ordinary":"payload"}'); first.write(payload); first.end();
    const second = https.request({ hostname: 'registry.npmjs.org', protocol: 'https:', path: '/package', method: 'GET' });
    first.on('error', () => {});
    first.emit('error', new Error('synthetic transport failure')); // A caller retry is a separate original request.
    assert.equal(first, requests[0].req); assert.equal(second, requests[1].req); assert.equal(requests.length, 2);
    assert.equal(requests[0].callback, callback); assert.equal(requests[0].options.headers.Authorization, 'Bearer ' + token);
    assert.equal(requests[0].options.headers['X-CaseOps-Automated-Test'], 'no-paid-providers');
    assert.equal(requests[1].options.headers['X-CaseOps-Automated-Test'], 'no-paid-providers');
    assert.equal(requests[0].options.rejectUnauthorized, true); assert.equal(requests[0].options.agent, undefined);
    assert.equal(first.payload[0], payload); assert.ok(first.timeout > 0 && first.timeout <= 30000);
    const log = fs.readFileSync(path.join(root, 'requests.jsonl'), 'utf8'); assert.equal(log.includes(token), false); assert.equal(log.includes('synthetic=private'), false);
  });
});
test('failed ordinary native requests are not replayed and get keeps the original request', t => {
  withNativeRequest(t, ({ requests }) => {
    const request = https.get('https://registry.npmjs.org/ordinary'); request.on('error', () => {});
    const error = new Error('CONTROL_ORIGINAL_FAILURE'); let caught; request.once('error', value => { caught = value; }); request.emit('error', error);
    assert.equal(caught, error); assert.equal(requests.length, 1); assert.equal(request, requests[0].req); assert.equal(request.ended, true);
    request.timeoutCallback(); assert.match(request.destroyed.message, /NPM_REGISTRY_REQUEST_TIMEOUT/);
  });
});
test('ordinary registry transport refuses unverified TLS foreign origins plaintext and conflicting markers before request', t => {
  withNativeRequest(t, ({ requests }) => {
    // Adversarial data is rejected before the native request constructor sees it.
    const tlsInputs = JSON.parse('[{"rejectUnauthorized":false},{"rejectUnauthorized":"INERT_FORBIDDEN_VALUE"},{"rejectUnauthorized":null}]');
    assert.equal(tlsInputs[0].rejectUnauthorized, false);
    for (const options of [{ hostname: 'elsewhere.example', path: '/' },
      ...tlsInputs.map(value => ({ hostname: 'registry.npmjs.org', path: '/', ...value })),
      { hostname: 'registry.npmjs.org', path: '/', servername: 'elsewhere.example' },
      { hostname: 'registry.npmjs.org', path: '/', headers: { 'x-caseops-automated-test': 'conflict' } }]) assert.throws(() => https.request(options));
    assert.throws(() => http.request('http://registry.npmjs.org/'), /NPM_REGISTRY_PLAINTEXT_REFUSED/); assert.equal(requests.length, 0);
  });
});
test('ordinary registry log failure restores constructors and closes its descriptor', t => {
  for (const mode of ['native', 'windows-refusal']) fixtureRenameMode(mode, platform => {
    const root = fixture(t), original = https.request, log = path.join(root, 'requests.jsonl'); let opened, transport;
    withFs({ openSync(originalOpen, ...args) { const fd = originalOpen(...args); if (args[0] === log) opened = fd; return fd; } }, () => { transport = installNpmRegistryTransport({ logPath: log, deadline: Date.now() + 5000 }); });
    const replacement = path.join(root, 'replacement'); fs.writeFileSync(replacement, 'replacement');
    const modelNamed = replaceNamedFixture(replacement, log, opened, platform);
    withFs({ lstatSync(originalLstat, file, ...args) { const state = originalLstat(file, ...args); return modelNamed && file === log ? new Proxy(state, { get: (target, key) => key === 'ino' ? state.ino + 1n : Reflect.get(target, key) }) : state; } }, () => assert.throws(() => transport.close(), /NPM_REGISTRY_LOG_IDENTITY/));
    assert.equal(https.request, original); assert.throws(() => fs.fstatSync(opened), { code: 'EBADF' });
  });
});
test('fresh advisory requests retain default TLS, the isolation marker and exact installed graph', async () => {
  const inventory = { graph: { npm: ['11.12.1'] }, rows: [{ name: 'npm', version: '11.12.1' }] }; let calls = 0;
  const result = await auditNpmInventory(inventory, async (url, options) => { calls++;
    assert.equal(url, 'https://registry.npmjs.org/-/npm/v1/security/advisories/bulk'); assert.equal(options.method, 'POST'); assert.equal(options.redirect, 'error');
    assert.equal(options.headers['X-CaseOps-Automated-Test'], 'no-paid-providers'); assert.equal(options.headers['Content-Type'], 'application/json');
    assert.deepEqual(JSON.parse(options.body), inventory.graph); assert.ok(options.signal instanceof AbortSignal); assert.equal(options.dispatcher, undefined);
    return new Response('{}', { status: 200 }); });
  assert.equal(calls, 1); assert.deepEqual(result.advisories, {}); assert.equal(result.advisoryResponseSha256, hash(Buffer.from('{}')));
});
test('failed, malformed or nonempty advisory responses are never retried or accepted', async () => {
  for (const response of [new Response('bad', { status: 500 }), new Response('bad'), new Response('[]'), new Response('{"glob":[]}')]) {
    let calls = 0; await assert.rejects(auditNpmInventory({ graph: {} }, async () => { calls++; return response; })); assert.equal(calls, 1);
  }
});
test('found advisories keep their exact label and report only public advisory facts', async () => {
  const body = JSON.stringify({ tar: [{ id: 1251052, url: 'https://github.com/advisories/GHSA-25mm-r35j-6hgm', title: 'x', severity: 'high', vulnerable_versions: '>=7.5.22 <8.0.0' },
    { url: 'https://example.invalid/<script>', severity: 'urgent\n', vulnerable_versions: 'C:\\Users\\secret' }] });
  let error; try { await auditNpmInventory({ graph: { tar: ['7.5.22'] } }, async () => new Response(body)); } catch (caught) { error = caught; }
  assert.equal(error.message, 'NPM_TOOLING_ADVISORIES_FOUND'); assert.equal(npmToolingLabel(error), 'NPM_TOOLING_ADVISORIES_FOUND');
  assert.deepEqual(npmAdvisoryDiagnostic(error), [{ name: 'tar', advisories: [
    { ghsa: 'GHSA-25mm-r35j-6hgm', severity: 'high', vulnerableVersions: '>=7.5.22 <8.0.0' },
    { ghsa: 'unrecognized', severity: 'unrecognized', vulnerableVersions: 'unrecognized' }] }]);
  assert.equal(npmAdvisoryDiagnostic(new Error('NPM_TOOLING_ADVISORIES_FOUND')), null);
});
test('Node assertion diffs after a reviewed label do not collapse it to the generic refusal', () => {
  for (const fail of [() => assert.deepEqual(['tar'], [], 'NPM_TOOLING_ADVISORIES_FOUND'), () => assert.equal(1, 2, 'NPM_TOOLING_ADVISORIES_FOUND')]) {
    let error; try { fail(); } catch (caught) { error = caught; }
    assert.equal(npmToolingLabel(error), 'NPM_TOOLING_ADVISORIES_FOUND');
  }
  assert.equal(npmToolingLabel(new Error('fetch failed')), 'NPM_TOOLING_REFUSED');
  assert.equal(npmToolingLabel(new Error('NPM_TOOLING_x\nNPM_TOOLING_HIDDEN')), 'NPM_TOOLING_REFUSED');
  assert.equal(npmToolingLabel(undefined), 'NPM_TOOLING_REFUSED');
  assert.equal(npmToolingLabel(new Error('APPIUM_TOOLING_X'), /^(APPIUM_TOOLING|NPM_TOOLING)_[A-Z_]+$/, 'APPIUM_TOOLING_REFUSED'), 'APPIUM_TOOLING_X');
});
test('oversized advisory bodies are cancelled without retry', async () => {
  let calls = 0, cancelled = false;
  const body = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(4194305)); }, cancel() { cancelled = true; } });
  await assert.rejects(auditNpmInventory({ graph: {} }, async () => { calls++; return new Response(body); }), /NPM_TOOLING_ADVISORY_RESPONSE_BOUND/);
  assert.equal(calls, 1); assert.equal(cancelled, true);
});


test('POSIX kernel EACCES on either owned shim refuses preparation before any CLI fallback', t => {
  if (process.platform === 'win32') { t.skip('POSIX executable access is a kernel permission on Unix'); return; }
  for (const target of ['npm', 'npx']) {
    const root = fixture(t); let denied = false;
    withFs({ accessSync(original, file, mode) {
      if (file.endsWith(path.sep + 'bin' + path.sep + target)) {
        assert.equal(mode, fs.constants.X_OK); fs.chmodSync(file, 0o600);
        assert.throws(() => original(file, mode), { code: 'EACCES' }); denied = true;
      }
      return original(file, mode);
    } }, () => assert.throws(() => prepareNpm({ parent: root, archive }), /NPM_TOOLING_EXECUTABLE_SHIM_REQUIRED/));
    assert.equal(denied, true);
  }
});


// These fixed-fact/mocked-command controls exercise the portable admission code.
// They do not establish actual Windows SID/ACL acceptance; fresh Windows CI does.
const windowsAclFact = (patch = {}) => ({ runtimeOwner: true, reviewedAdminSource: false,
  writeScopeSafe: true, tokenUserPresent: true, aclSha256: 'a'.repeat(64), ...patch });
function withWindowsAcl(root, producer, run) {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform'), original = childProcess.spawnSync;
  const systemRoot = Object.getOwnPropertyDescriptor(process.env, 'SystemRoot');
  Object.defineProperty(process, 'platform', { ...platform, value: 'win32' }); process.env.SystemRoot = root;
  childProcess.spawnSync = producer; syncBuiltinESMExports();
  try { return run(); }
  finally {
    childProcess.spawnSync = original; syncBuiltinESMExports(); Object.defineProperty(process, 'platform', platform);
    if (systemRoot) Object.defineProperty(process.env, 'SystemRoot', systemRoot); else delete process.env.SystemRoot;
  }
}
test('Windows npm ownership facts retain exact runtime and public-only administrator admission', () => {
  const decoded = patch => JSON.stringify(windowsAclFact(patch));
  assert.equal(reviewNpmWindowsOwnerOutput(decoded()), 'a'.repeat(64));
  assert.equal(reviewNpmWindowsOwnerOutput(decoded({ runtimeOwner: false, reviewedAdminSource: true }), true), 'a'.repeat(64));
  assert.throws(() => reviewNpmWindowsOwnerOutput(decoded({ runtimeOwner: false, reviewedAdminSource: true })), /NPM_TOOLING_WINDOWS_OWNER_SID_REFUSED/);
  for (const publicData of [false, true]) {
    assert.throws(() => reviewNpmWindowsOwnerOutput(decoded({ writeScopeSafe: false }), publicData), /NPM_TOOLING_WINDOWS_OWNER_WRITE_SCOPE_REFUSED/);
    assert.throws(() => reviewNpmWindowsOwnerOutput(decoded({ tokenUserPresent: false }), publicData), /NPM_TOOLING_WINDOWS_OWNER_TOKEN_REQUIRED/);
    assert.throws(() => reviewNpmWindowsOwnerOutput(decoded({ runtimeOwner: false, reviewedAdminSource: false }), publicData), /NPM_TOOLING_WINDOWS_OWNER_SID_REFUSED/);
  }
});
test('Windows npm ACL protocol refuses malformed oversized and unknown facts without reflecting them', () => {
  for (const raw of ['', ' ', '{', 'null', '[]', 'x'.repeat(4097)])
    assert.throws(() => reviewNpmWindowsOwnerOutput(raw), /NPM_TOOLING_WINDOWS_OWNER_PROTOCOL_/);
  for (const key of Object.keys(windowsAclFact())) {
    const missing = windowsAclFact(); delete missing[key];
    assert.throws(() => reviewNpmWindowsOwnerOutput(JSON.stringify(missing)), /NPM_TOOLING_WINDOWS_OWNER_PROTOCOL_FIELDS/);
    const wrong = windowsAclFact({ [key]: key === 'aclSha256' ? 'NOT_A_DIGEST' : 'true' });
    assert.throws(() => reviewNpmWindowsOwnerOutput(JSON.stringify(wrong)), /NPM_TOOLING_WINDOWS_OWNER_PROTOCOL_/);
  }
  assert.throws(() => reviewNpmWindowsOwnerOutput(JSON.stringify(windowsAclFact({ privateUnknownField: 'DO_NOT_REFLECT' }))), error => {
    assert.match(error.message, /NPM_TOOLING_WINDOWS_OWNER_PROTOCOL_FIELDS/); assert.equal(error.message.includes('DO_NOT_REFLECT'), false); return true;
  });
  assert.throws(() => reviewNpmWindowsOwnerOutput(JSON.stringify(windowsAclFact()), 'true'), /NPM_TOOLING_WINDOWS_OWNER_ADMISSION/);
});
test('the actual archive caller brackets held bytes with typed Windows ACL commands and rejects transport or hash drift', t => {
  const root = fixture(t), calls = [];
  const success = { status: 0, signal: null, stderr: '', stdout: JSON.stringify(windowsAclFact({ runtimeOwner: false, reviewedAdminSource: true })) };
  withWindowsAcl(root, (executable, args, options) => {
    calls.push({ executable, args, options }); return success;
  }, () => assert.equal(hash(readPinnedArchive(archive)), NPM_ARTIFACT.sha256));
  assert.equal(calls.length, 2);
  for (const { executable, args, options } of calls) {
    assert.equal(executable, path.join(root, 'System32/WindowsPowerShell/v1.0/powershell.exe'));
    assert.deepEqual(args.slice(0, 4), ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command']);
    assert.match(args[4], /\[IO\.File\]::GetAccessControl/); assert.match(args[4], /\[IO\.Directory\]::GetAccessControl/);
    assert.equal(args[4].includes('Get-Acl'), false);
    assert.deepEqual(options.env, { SystemRoot: root, WINDIR: root, CASEOPS_NPM_ACL_PATH: archive, CASEOPS_NPM_ACL_KIND: 'file' });
    assert.ok(options.timeout > 0 && options.timeout <= 5000); assert.equal(options.maxBuffer, 4096); assert.equal(options.windowsHide, true);
  }
  for (const change of [{ status: 1 }, { signal: 'SIGTERM' }, { error: Error('CONTROL_TIMEOUT') }, { stderr: 'CONTROL_DIAGNOSTIC' }]) {
    let opened, closed;
    withWindowsAcl(root, () => ({ ...success, ...change }), () => withFs({
      openSync(original, ...args) { const fd = original(...args); if (args[0] === archive) opened = fd; return fd; },
      closeSync(original, fd) { if (fd === opened) closed = fd; return original(fd); },
    }, () => assert.throws(() => readPinnedArchive(archive), /NPM_TOOLING_WINDOWS_OWNER_COMMAND_REFUSED/)));
    assert.equal(closed, opened); assert.throws(() => fs.fstatSync(opened), { code: 'EBADF' });
  }
  let observations = 0;
  withWindowsAcl(root, () => ({ ...success, stdout: JSON.stringify(windowsAclFact({ aclSha256: (++observations === 1 ? 'a' : 'b').repeat(64) })) }),
    () => assert.throws(() => readPinnedArchive(archive), /NPM_TOOLING_ARCHIVE_CHANGED/));
  assert.equal(observations, 2);
});
test('a private npm runtime cannot inherit the pinned public archive owner exception', t => {
  const root = fixture(t), kinds = [];
  withWindowsAcl(root, (_executable, _args, options) => {
    kinds.push(options.env.CASEOPS_NPM_ACL_KIND);
    return { status: 0, signal: null, stderr: '', stdout: JSON.stringify(windowsAclFact({ runtimeOwner: false, reviewedAdminSource: true })) };
  }, () => assert.throws(() => prepareNpm({ parent: root, archive }), /NPM_TOOLING_WINDOWS_OWNER_SID_REFUSED/));
  assert.deepEqual(kinds, ['file', 'file', 'directory']);
  const children = fs.readdirSync(root); assert.equal(children.length, 1); assert.match(children[0], /^caseops-npm-/);
  assert.deepEqual(fs.readdirSync(path.join(root, children[0])), []);
});
test('Windows npm ACL diagnostics identify all four fixed boundaries before any worker execution', async t => {
  const phases = ['ARCHIVE_PRE_READ', 'ARCHIVE_POST_READ', 'RUNTIME_PRE_WRITE', 'RUNTIME_POST_SCAN'];
  for (const [index, phase] of phases.entries()) {
    const root = fixture(t); let calls = 0, workers = 0, caught;
    const originalSpawn = childProcess.spawn;
    childProcess.spawn = () => { workers++; throw new Error('CONTROL_UNEXPECTED_NPM_WORKER'); };
    syncBuiltinESMExports();
    try {
      const pending = withWindowsAcl(root, () => ({ status: 0, signal: null, stderr: '',
        stdout: JSON.stringify(windowsAclFact({ writeScopeSafe: ++calls !== index + 1 })) }),
      () => runNpm(['--cli-health'], { parent: root, archive }));
      try { await pending; assert.fail('Expected the unchanged Windows ownership refusal'); } catch (error) { caught = error; }
    } finally { childProcess.spawn = originalSpawn; syncBuiltinESMExports(); }
    assert.equal(caught.message, 'NPM_TOOLING_WINDOWS_OWNER_WRITE_SCOPE_REFUSED');
    assert.deepEqual(npmWindowsOwnerDiagnostic(caught), { phase, ...windowsAclFact({ writeScopeSafe: false }) });
    assert.equal(Object.isFrozen(npmWindowsOwnerDiagnostic(caught)), true);
    assert.equal(calls, index + 1); assert.equal(workers, 0);
    if (phase === 'RUNTIME_PRE_WRITE') {
      const children = fs.readdirSync(root); assert.equal(children.length, 1);
      assert.deepEqual(fs.readdirSync(path.join(root, children[0])), []);
    }
  }
});

test('Windows npm diagnostics retain the original Error and exclude unvalidated and spoofed facts', t => {
  const root = fixture(t), sentinel = new Error('CONTROL_DO_NOT_REFLECT_PATH_SID_ENV'); let caught;
  withWindowsAcl(root, () => { throw sentinel; }, () => {
    try { readPinnedArchive(archive); } catch (error) { caught = error; }
  });
  assert.equal(caught, sentinel);
  assert.deepEqual(npmWindowsOwnerDiagnostic(caught), { phase: 'ARCHIVE_PRE_READ' });
  for (const result of [
    { status: 0, signal: null, stderr: '', stdout: JSON.stringify(windowsAclFact({ privateUnknownField: sentinel.message })) },
    { status: 0, signal: null, stderr: sentinel.message, stdout: JSON.stringify(windowsAclFact()) },
  ]) {
    withWindowsAcl(root, () => result, () => {
      try { readPinnedArchive(archive); assert.fail('Expected the unchanged protocol/transport refusal'); } catch (error) { caught = error; }
    });
    assert.match(caught.message, /^NPM_TOOLING_WINDOWS_OWNER_(PROTOCOL_FIELDS|COMMAND_REFUSED)$/);
    assert.deepEqual(npmWindowsOwnerDiagnostic(caught), { phase: 'ARCHIVE_PRE_READ' });
    assert.equal(JSON.stringify(npmWindowsOwnerDiagnostic(caught)).includes(sentinel.message), false);
  }
  const spoof = Object.assign(new Error(sentinel.message), { phase: 'ARCHIVE_PRE_READ', writeScopeSafe: false });
  assert.equal(npmWindowsOwnerDiagnostic(spoof), null); assert.equal(npmWindowsOwnerDiagnostic(null), null);
});

const ciWorkspace = path.resolve(fileURLToPath(new URL('../../', import.meta.url)));
const ciArchive = path.join(ciWorkspace, ...NPM_ARTIFACT.relative.split('/'));
const securedArchive = { status: 0, signal: null, stdout: 'SECURED', stderr: '' };
function withCIArchiveEnvironment(patch, run) {
  const values = { GITHUB_ACTIONS: 'true', CI: 'true', GITHUB_WORKSPACE: ciWorkspace, ...patch };
  const prior = Object.fromEntries(Object.keys(values).map(key => [key, process.env[key]]));
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  try { return run(); }
  finally {
    for (const [key, value] of Object.entries(prior)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
}

test('CI archive native transport accepts only fixed secured proof and redacts every refusal', () => {
  reviewNpmCIArchiveHardenResult(securedArchive);
  for (const stage of ['BOUNDED', 'EXTENT', 'IDENTITY', 'CHANGED', 'OWNER', 'ACL', 'OTHER']) {
    const code = 'NPM_TOOLING_CI_ARCHIVE_HARDEN_REFUSED_' + stage;
    assert.throws(() => reviewNpmCIArchiveHardenResult({ ...securedArchive, status: 1, stdout: '', stderr: code }), { message: code });
  }
  for (const result of [null, {}, Object.assign([], securedArchive),
    ...[false, 0, '', true, 'PRIVATE_PATH_SID_TOKEN', []].map(error => ({ ...securedArchive, error })),
    { ...securedArchive, stdout: 'SECURED\n' },
    { ...securedArchive, stderr: 'PRIVATE_PATH_SID_TOKEN' }, { ...securedArchive, status: null },
    { ...securedArchive, signal: 'SIGTERM' }, { ...securedArchive, signal: undefined },
    { ...securedArchive, stdout: 'x'.repeat(4097) }, { ...securedArchive, stderr: 'x'.repeat(4097) },
    { ...securedArchive, error: { code: 'ETIMEDOUT', message: 'PRIVATE_PATH_SID_TOKEN' } },
    { ...securedArchive, error: { code: 'ENOBUFS' } }, { ...securedArchive, error: Error('PRIVATE_PATH_SID_TOKEN') }]) {
    assert.throws(() => reviewNpmCIArchiveHardenResult(result), error => {
      assert.match(error.message, /^NPM_TOOLING_CI_ARCHIVE_HARDEN_[A-Z_]+$/);
      assert.equal(error.message.includes('PRIVATE_PATH_SID_TOKEN'), false); return true;
    });
  }
});

test('CI archive hardening refuses non-CI and noncanonical workspace contexts before native work', async t => {
  const root = fixture(t); let calls = 0;
  for (const patch of [{ GITHUB_ACTIONS: 'false' }, { CI: 'false' }, { GITHUB_WORKSPACE: undefined },
    { GITHUB_WORKSPACE: root }, { GITHUB_WORKSPACE: ciWorkspace + path.sep + '.' },
    { GITHUB_WORKSPACE: '\\\\server\\unreviewed' }]) {
    const pending = withWindowsAcl(root, () => { calls++; return securedArchive; },
      () => withCIArchiveEnvironment(patch, () => runCINpm(['--version'])));
    await assert.rejects(pending, /NPM_TOOLING_CI_ARCHIVE_HARDEN_CONTEXT/);
  }
  assert.equal(calls, 0);
});

test('default npm APIs never gain CI repair authority from environment flags', async t => {
  const root = fixture(t); let repairs = 0;
  const produce = (_executable, _args, options) => {
    if (options.env.CASEOPS_NPM_HARDEN_PATH) repairs++;
    return { status: 0, signal: null, stderr: '', stdout: JSON.stringify(windowsAclFact({ writeScopeSafe: false })) };
  };
  withWindowsAcl(root, produce, () => withCIArchiveEnvironment({}, () => {
    assert.throws(() => readPinnedArchive(ciArchive), /NPM_TOOLING_WINDOWS_OWNER_WRITE_SCOPE_REFUSED/);
    assert.throws(() => prepareNpm({ parent: root, archive: ciArchive }), /NPM_TOOLING_WINDOWS_OWNER_WRITE_SCOPE_REFUSED/);
  }));
  const pending = withWindowsAcl(root, produce, () => withCIArchiveEnvironment({},
    () => runNpm(['--version'], { parent: root, archive: ciArchive })));
  await assert.rejects(pending, /NPM_TOOLING_WINDOWS_OWNER_WRITE_SCOPE_REFUSED/);
  assert.equal(repairs, 0);
});

test('CI archive hardening binds one descriptor literal bytes and exact native ACL before the unchanged reader', async t => {
  const root = fixture(t), commands = [], proof = []; let opened, closed, reads = 0;
  const originalError = console.error;
  console.error = line => proof.push(JSON.parse(line));
  try {
    const pending = withWindowsAcl(root, (executable, args, options) => {
      commands.push({ executable, args, options });
      return options.env.CASEOPS_NPM_HARDEN_PATH ? securedArchive : {
        status: 0, signal: null, stderr: '', stdout: JSON.stringify(windowsAclFact()),
      };
    }, () => withCIArchiveEnvironment({}, () => withFs({
      openSync(original, file, ...args) { const fd = original(file, ...args); if (file === ciArchive && opened === undefined) opened = fd; return fd; },
      readSync(original, fd, bytes, offset, length, position) { if (fd === opened) reads++; return original(fd, bytes, offset, Math.min(length, 8192), position); },
      closeSync(original, fd) { if (fd === opened) closed = fd; return original(fd); },
      mkdtempSync() { throw Error('CONTROL_STOP_BEFORE_RUNTIME_CREATION'); },
    }, () => runCINpm(['--version']))));
    await assert.rejects(pending, /CONTROL_STOP_BEFORE_RUNTIME_CREATION/);
  } finally { console.error = originalError; }
  assert.equal(opened, closed); assert.ok(reads > NPM_ARTIFACT.sizeBytes / 8192);
  assert.throws(() => fs.fstatSync(opened), { code: 'EBADF' });
  assert.equal(commands.length, 3); // Native hardening, then the reader's two unchanged ACL checks.
  const first = commands[0];
  assert.equal(first.executable, path.join(root, 'System32/WindowsPowerShell/v1.0/powershell.exe'));
  assert.equal(first.options.env.CASEOPS_NPM_HARDEN_PATH, ciArchive);
  assert.ok(first.options.timeout > 0 && first.options.timeout <= 5000);
  assert.equal(first.options.maxBuffer, 4096); assert.equal(first.options.windowsHide, true);
  assert.match(first.args[4], /\$f=\[IO\.FileStream\]::new/);
  assert.match(first.args[4], /GetFileInformationByHandle/);
  assert.match(first.args[4], /\$f\.GetAccessControl\(\)/);
  assert.match(first.args[4], /\$f\.SetAccessControl\(\$a\)/);
  assert.equal(/Set-Acl|SetAccessControl\(\$env:|\[IO\.File\]::SetAccessControl/.test(first.args[4]), false);
  assert.deepEqual(proof, [{ kind: 'caseops-npm-ci-pinned-archive-hardening-v1',
    artifactSha256: NPM_ARTIFACT.sha256, sizeBytes: NPM_ARTIFACT.sizeBytes,
    authority: 'literal-workspace-archive', owner: 'current-user',
    writers: ['current-user', 'system', 'administrators'], protected: true,
    identityBound: true, contentsPreserved: true }]);
});

test('CI archive hardening closes and refuses short stalled malformed or changed bytes before native mutation', async t => {
  const root = fixture(t);
  for (const mode of ['short', 'stalled', 'malformed', 'digest', 'named', 'linked', 'io']) {
    let opened, closed, calls = 0;
    const pending = withWindowsAcl(root, () => { calls++; return securedArchive; },
      () => withCIArchiveEnvironment({}, () => withFs({
        openSync(original, file, ...args) { const fd = original(file, ...args); if (file === ciArchive) opened = fd; return fd; },
        closeSync(original, fd) { if (fd === opened) closed = fd; return original(fd); },
        readSync(original, fd, bytes, offset, length, position) {
          if (fd !== opened) return original(fd, bytes, offset, length, position);
          if (mode === 'stalled' || mode === 'short' && position > 0) return 0;
          if (mode === 'malformed') return length + 1;
          if (mode === 'io') throw Error('PRIVATE_PATH_SID_TOKEN');
          const n = original(fd, bytes, offset, length, position);
          if (mode === 'digest' && position === 0 && n) bytes[offset] ^= 1;
          return n;
        },
        lstatSync(original, file, ...args) {
          const s = original(file, ...args);
          return mode === 'named' && file === ciArchive ? new Proxy(s, { get: (target, key) => key === 'ino' ? s.ino + 1n : Reflect.get(target, key) }) : s;
        },
        fstatSync(original, fd, ...args) {
          const s = original(fd, ...args);
          return mode === 'linked' && fd === opened ? new Proxy(s, { get: (target, key) => key === 'nlink' ? 2n : Reflect.get(target, key) }) : s;
        },
      }, () => runCINpm(['--version']))));
    await assert.rejects(pending, /^Error: NPM_TOOLING_CI_ARCHIVE_HARDEN_(EXTENT|DIGEST|CHANGED|ERROR)$/);
    assert.equal(calls, 0); assert.equal(opened, closed);
  }
});

test('CI archive hardening rejects post-native identity replacement and never renews the total preparation deadline', async t => {
  const root = fixture(t);
  t.mock.method(console, 'error', () => {});
  for (const mode of ['identity', 'namespace', 'post-digest', 'deadline', 'handoff-deadline', 'reader-unsafe', 'native-owner', 'native-timeout', 'native-protocol']) {
    let nativeDone = false, calls = 0, clock = 0, opened, closed;
    const originalNow = Object.getOwnPropertyDescriptor(performance, 'now');
    Object.defineProperty(performance, 'now', { configurable: true, value: () => clock });
    try {
      const pending = withWindowsAcl(root, (_executable, _args, options) => {
        calls++; nativeDone = true;
        if (mode === 'deadline') clock = 30001;
        if (mode === 'handoff-deadline') {
          clock = options.env.CASEOPS_NPM_HARDEN_PATH ? 29999 : 30001;
          if (!options.env.CASEOPS_NPM_HARDEN_PATH) return { status: 0, signal: null, stderr: '', stdout: JSON.stringify(windowsAclFact()) };
        }
        if (mode === 'reader-unsafe' && !options.env.CASEOPS_NPM_HARDEN_PATH)
          return { status: 0, signal: null, stderr: '', stdout: JSON.stringify(windowsAclFact({ writeScopeSafe: false })) };
        if (mode === 'native-timeout') return { ...securedArchive, error: { code: 'ETIMEDOUT', message: 'PRIVATE_PATH_SID_TOKEN' } };
        if (mode === 'native-protocol') return { ...securedArchive, stderr: 'PRIVATE_PATH_SID_TOKEN' };
        return mode === 'native-owner' ? { ...securedArchive, status: 1, stdout: '', stderr: 'NPM_TOOLING_CI_ARCHIVE_HARDEN_REFUSED_OWNER' } : securedArchive;
      }, () => withCIArchiveEnvironment({}, () => withFs({
        openSync(original, file, ...args) { const fd = original(file, ...args); if (file === ciArchive) opened = fd; return fd; },
        closeSync(original, fd) { if (fd === opened) closed = fd; return original(fd); },
        fstatSync(original, fd, ...args) {
          const s = original(fd, ...args);
          return mode === 'identity' && nativeDone ? new Proxy(s, { get: (target, key) => key === 'ino' ? s.ino + 1n : Reflect.get(target, key) }) : s;
        },
        lstatSync(original, file, ...args) {
          const s = original(file, ...args);
          return mode === 'namespace' && nativeDone && file === path.dirname(ciArchive)
            ? new Proxy(s, { get: (target, key) => key === 'ino' ? s.ino + 1n : Reflect.get(target, key) }) : s;
        },
        readSync(original, fd, bytes, offset, length, position) {
          const n = original(fd, bytes, offset, length, position);
          if (mode === 'post-digest' && nativeDone && fd === opened && position === 0 && n) bytes[offset] ^= 1;
          return n;
        },
      }, () => runCINpm(['--version']))));
      await assert.rejects(pending, error => {
        const expected = {
          identity: 'NPM_TOOLING_CI_ARCHIVE_HARDEN_CHANGED', deadline: 'NPM_TOOLING_PREPARATION_DEADLINE',
          namespace: 'NPM_TOOLING_CI_ARCHIVE_HARDEN_CHANGED', 'post-digest': 'NPM_TOOLING_CI_ARCHIVE_HARDEN_DIGEST',
          'handoff-deadline': 'NPM_TOOLING_PREPARATION_DEADLINE',
          'reader-unsafe': 'NPM_TOOLING_WINDOWS_OWNER_WRITE_SCOPE_REFUSED',
          'native-owner': 'NPM_TOOLING_CI_ARCHIVE_HARDEN_REFUSED_OWNER',
          'native-timeout': 'NPM_TOOLING_CI_ARCHIVE_HARDEN_TIMEOUT',
          'native-protocol': 'NPM_TOOLING_CI_ARCHIVE_HARDEN_PROTOCOL',
        }[mode];
        assert.equal(error.message, expected); assert.equal(error.message.includes('PRIVATE_PATH_SID_TOKEN'), false); return true;
      });
      assert.equal(calls, ['handoff-deadline', 'reader-unsafe'].includes(mode) ? 2 : 1); assert.equal(opened, closed);
    } finally {
      if (originalNow) Object.defineProperty(performance, 'now', originalNow); else delete performance.now;
    }
  }
});

test('native Windows CI hardens only a staged pinned archive while default readers remain fail closed', t => {
  if (process.platform !== 'win32') { t.skip('Requires actual Windows FileStream identity and ACL enforcement'); return; }
  const root = fixture(t), workspace = path.join(root, 'workspace'), scripts = path.join(workspace, 'scripts/mobile');
  fs.mkdirSync(scripts, { recursive: true });
  for (const file of ['npm-tooling.mjs', 'npm-registry.mjs']) fs.copyFileSync(fileURLToPath(new URL(file, import.meta.url)), path.join(scripts, file));
  const stagedArchive = path.join(workspace, ...NPM_ARTIFACT.relative.split('/'));
  fs.mkdirSync(path.dirname(stagedArchive), { recursive: true }); fs.copyFileSync(archive, stagedArchive);
  const temp = path.join(root, 'runtime'); fs.mkdirSync(temp);
  const systemRoot = process.env.SystemRoot;
  const setup = spawnSync(path.join(systemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', String.raw`$ErrorActionPreference='Stop';$u=[Security.Principal.WindowsIdentity]::GetCurrent().User
$parent=[IO.Path]::GetDirectoryName($env:FIXTURE_ARCHIVE);$wide=[Security.AccessControl.DirectorySecurity]::new();$wide.SetOwner($u);$wide.SetAccessRuleProtection($true,$false)
foreach($s in @($u.Value,'S-1-5-18','S-1-5-32-544','S-1-5-32-545')){$wide.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new($s),[Security.AccessControl.FileSystemRights]::FullControl,[Security.AccessControl.InheritanceFlags]'ContainerInherit,ObjectInherit',[Security.AccessControl.PropagationFlags]::None,[Security.AccessControl.AccessControlType]::Allow))};[IO.Directory]::SetAccessControl($parent,$wide)
$a=[Security.AccessControl.FileSecurity]::new();$a.SetOwner($u);$a.SetAccessRuleProtection($false,$false)
foreach($s in @($u.Value,'S-1-5-18','S-1-5-32-544')){$a.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new($s),[Security.AccessControl.FileSystemRights]::FullControl,[Security.AccessControl.AccessControlType]::Allow))};[IO.File]::SetAccessControl($env:FIXTURE_ARCHIVE,$a)
$sourceAcl=[IO.File]::GetAccessControl($env:FIXTURE_ARCHIVE);if(@($sourceAcl.GetAccessRules($false,$true,[Security.Principal.SecurityIdentifier]) | Where-Object {$_.IdentityReference.Value -eq 'S-1-5-32-545'}).Count -eq 0){throw 'Fixture must establish inherited broad write scope'}
$d=[Security.AccessControl.DirectorySecurity]::new();$d.SetOwner($u);$d.SetAccessRuleProtection($true,$false)
foreach($s in @($u.Value,'S-1-5-18','S-1-5-32-544')){$d.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new($s),[Security.AccessControl.FileSystemRights]::FullControl,[Security.AccessControl.InheritanceFlags]'ContainerInherit,ObjectInherit',[Security.AccessControl.PropagationFlags]::None,[Security.AccessControl.AccessControlType]::Allow))};[IO.Directory]::SetAccessControl($env:FIXTURE_TEMP,$d)
$parentAcl=[IO.Directory]::GetAccessControl($parent);$h=[Security.Cryptography.SHA256]::Create();try{[Console]::Out.Write([BitConverter]::ToString($h.ComputeHash($parentAcl.GetSecurityDescriptorBinaryForm())).Replace('-','').ToLowerInvariant())}finally{$h.Dispose()}`],
    { env: { SystemRoot: systemRoot, FIXTURE_ARCHIVE: stagedArchive, FIXTURE_TEMP: temp }, encoding: 'utf8', windowsHide: true, timeout: 5000, maxBuffer: 4096 });
  assert.equal(setup.status, 0, 'Owned native ACL fixture setup must succeed');
  assert.match(setup.stdout, /^[a-f0-9]{64}$/);
  const before = fs.readFileSync(stagedArchive), original = hash(fs.readFileSync(archive));
  const env = { ...process.env, GITHUB_ACTIONS: 'true', CI: 'true', GITHUB_WORKSPACE: workspace, TEMP: temp, TMP: temp };
  const reader = `import {readPinnedArchive} from ${JSON.stringify(pathToFileURL(path.join(scripts, 'npm-tooling.mjs')).href)};readPinnedArchive(${JSON.stringify(stagedArchive)});`;
  const denied = spawnSync(process.execPath, ['--input-type=module', '--eval', reader], { env, encoding: 'utf8', timeout: 10000, maxBuffer: 4096, windowsHide: true });
  assert.notEqual(denied.status, 0); assert.match(denied.stderr, /NPM_TOOLING_WINDOWS_OWNER_WRITE_SCOPE_REFUSED/);
  const run = spawnSync(process.execPath, [path.join(scripts, 'npm-tooling.mjs'), '--version'],
    { env, encoding: 'utf8', windowsHide: true, timeout: 35000, maxBuffer: 8192 });
  assert.equal(run.status, 0, run.stderr); assert.equal(run.signal, null); assert.equal(run.stdout.trim(), '11.12.1');
  const proof = JSON.parse(run.stderr.trim()); assert.equal(proof.kind, 'caseops-npm-ci-pinned-archive-hardening-v1');
  assert.equal(proof.identityBound, true); assert.equal(proof.contentsPreserved, true);
  assert.ok(fs.readFileSync(stagedArchive).equals(before)); assert.equal(hash(fs.readFileSync(archive)), original);
  const allowed = spawnSync(process.execPath, ['--input-type=module', '--eval', reader], { env, encoding: 'utf8', timeout: 10000, maxBuffer: 4096, windowsHide: true });
  assert.equal(allowed.status, 0, allowed.stderr);
  const parentAfter = spawnSync(path.join(systemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference='Stop';$a=[IO.Directory]::GetAccessControl($env:FIXTURE_PARENT);$h=[Security.Cryptography.SHA256]::Create();try{[Console]::Out.Write([BitConverter]::ToString($h.ComputeHash($a.GetSecurityDescriptorBinaryForm())).Replace('-','').ToLowerInvariant())}finally{$h.Dispose()}"],
    { env: { SystemRoot: systemRoot, FIXTURE_PARENT: path.dirname(stagedArchive) }, encoding: 'utf8', windowsHide: true, timeout: 5000, maxBuffer: 4096 });
  assert.equal(parentAfter.status, 0); assert.equal(parentAfter.stdout, setup.stdout);
});

test('installed file descriptors precede pathname checks and reject replacement before any payload read', t => {
  const value = installed(t), events = [];
  withFs({
    openSync(original, file, ...args) { if (file === value.file) events.push('open'); return original(file, ...args); },
    lstatSync(original, file, ...args) { if (file === value.file) events.push('named'); return original(file, ...args); },
  }, () => verify(value));
  assert.equal(events[0], 'open');
  for (const mode of ['native', 'windows-refusal']) fixtureRenameMode(mode, platform => {
    const target = installed(t); let opened, closed, reads = 0, modelNamed = false;
    withFs({
      openSync(original, file, ...args) {
        const fd = original(file, ...args);
        if (file === target.file) { opened = fd; const replacement = path.join(target.root, 'replacement'); fs.writeFileSync(replacement, 'ordinary'); modelNamed = replaceNamedFixture(replacement, file, fd, platform); }
        return fd;
      },
      lstatSync(original, file, ...args) { const state = original(file, ...args); return modelNamed && file === target.file ? new Proxy(state, { get: (entry, key) => key === 'ino' ? state.ino + 1n : Reflect.get(entry, key) }) : state; },
      readSync(original, fd, ...args) { if (fd === opened) reads++; return original(fd, ...args); },
      closeSync(original, fd) { if (fd === opened) closed = fd; return original(fd); },
    }, () => assert.throws(() => verify(target), /NPM_TOOLING_NAMED_DESCRIPTOR_CHANGED/));
    assert.equal(reads, 0); assert.equal(closed, opened); assert.throws(() => fs.fstatSync(opened), { code: 'EBADF' });
  });
});

test('ordinary registry transport accepts only default or explicit verified TLS and preserves native request identity', t => {
  withNativeRequest(t, ({ requests }) => {
    // Missing options exercise the undefined/default branch without configuring
    // a native TLS client with an explicit undefined verification setting.
    for (const option of [{}, { rejectUnauthorized: true }]) {
      const request = https.request({ hostname: 'registry.npmjs.org', path: '/ordinary', ...option });
      assert.equal(request, requests[requests.length - 1].req);
      assert.equal(requests[requests.length - 1].options.rejectUnauthorized, true);
      assert.equal(requests[requests.length - 1].options.headers['X-CaseOps-Automated-Test'], 'no-paid-providers');
    }
    assert.equal(requests.length, 2);
  });
});

// Appium tooling repair: offline fixtures only; prepareAppiumTooling's network,
// npm and Appium steps are exercised by the retained native receipt.
const appiumTooling = await import('./appium-tooling.mjs');
const { sourceSnapshot } = await import('./source-snapshot.mjs');
const sri = b => 'sha512-' + createHash('sha512').update(b).digest('base64');
test('Appium locks the repaired Sharp native family, semver 7.8.6, plist 5.2.2, axios 1.23.0, domutils 4.1.2 and dom-serializer 3.2.0 in every root and bundled copy', () => {
  const project = new URL('./appium-tooling/', import.meta.url);
  const manifest = JSON.parse(fs.readFileSync(new URL('package.json', project), 'utf8'));
  const lock = JSON.parse(fs.readFileSync(new URL('package-lock.json', project), 'utf8'));
  assert.equal(manifest.dependencies.sharp, '0.35.6');
  assert.equal(manifest.dependencies.semver, '7.8.6');
  assert.equal(manifest.dependencies.plist, '5.2.2');
  assert.equal(manifest.dependencies.axios, '1.23.0');
  assert.equal(manifest.dependencies.domutils, '4.1.2');
  assert.equal(manifest.dependencies['dom-serializer'], '3.2.0');
  let sharpCopies = 0, nativeCopies = 0, semverCopies = 0, plistCopies = 0, axiosCopies = 0, domutilsCopies = 0, domSerializerCopies = 0;
  for (const [key, entry] of Object.entries(lock.packages)) {
    const name = entry.name ?? key.split('node_modules/').pop();
    if (name === 'semver') {
      assert.equal(entry.version, '7.8.6', key);
      semverCopies++;
    }
    if (name === 'plist') {
      assert.equal(entry.version, '5.2.2', key);
      plistCopies++;
    }
    if (name === 'axios') {
      assert.equal(entry.version, '1.23.0', key);
      axiosCopies++;
    }
    if (name === 'domutils') {
      assert.equal(entry.version, '4.1.2', key);
      domutilsCopies++;
    }
    if (name === 'dom-serializer') {
      assert.equal(entry.version, '3.2.0', key);
      domSerializerCopies++;
    }
    if (name === 'sharp') {
      assert.equal(entry.version, '0.35.6', key);
      assert.equal(entry.dependencies.semver, '^7.8.6', key);
      const ownerPrefix = key.slice(0, key.lastIndexOf('/sharp'));
      const resolvedSemver = lock.packages[key + '/node_modules/semver'] ?? lock.packages[ownerPrefix + '/semver'];
      assert.equal(resolvedSemver?.version, '7.8.6', key);
      sharpCopies++;
    }
    if (name.startsWith('@img/sharp-')) {
      assert.equal(entry.version, name.startsWith('@img/sharp-libvips-') ? '1.3.5' : '0.35.6', key);
      nativeCopies++;
    }
  }
  assert.ok(sharpCopies >= 3 && nativeCopies >= 26 && semverCopies >= 3 && plistCopies >= 3 && axiosCopies === 3 && domutilsCopies >= 1 && domSerializerCopies >= 1,
    'all bundled and portable native identities remain inventoried');
  for (const driver of appiumTooling.DRIVER_REBUNDLES) {
    assert.deepEqual(driver.replacements.filter(item => item.name === 'sharp').map(({ into, replaces, version }) =>
      ({ into, replaces, version })), [{ into: 'node_modules/sharp', replaces: '0.35.5', version: '0.35.6' }]);
    assert.deepEqual(driver.replacements.filter(item => item.name === 'semver').map(({ into, replaces, version }) =>
      ({ into, replaces, version })), [{ into: 'node_modules/semver', replaces: '7.8.5', version: '7.8.6' }]);
    assert.deepEqual(driver.replacements.filter(item => item.name === 'plist').map(({ into, replaces, version }) =>
      ({ into, replaces, version })), [{ into: 'node_modules/plist', replaces: '4.0.0', version: '5.2.2' }]);
    assert.deepEqual(driver.replacements.filter(item => item.name === 'axios').map(({ into, replaces, version }) =>
      ({ into, replaces, version })), [{ into: 'node_modules/axios', replaces: '1.21.0', version: '1.23.0' }]);
    assert.deepEqual(driver.prunedNested.map(({ into, name, replaces }) => ({ into, name, replaces })), [
      { into: 'node_modules/@appium/base-driver/node_modules/axios', name: 'axios', replaces: '1.20.0' },
      { into: 'node_modules/@appium/support/node_modules/axios', name: 'axios', replaces: '1.20.0' },
    ]);
  }
});
function packageArchive(files) {
  return gzipSync(appiumTooling.deterministicTar(Object.entries(files).map(([name, body]) =>
    ({ path: 'package/' + name, mode: 0o644, bytes: Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)) }))));
}
function driverFixture() {
  const archives = {
    'appium-uiautomator2-driver': packageArchive({ 'package.json': { name: 'appium-uiautomator2-driver', version: '8.7.3', files: ['build/lib'], dependencies: { axios: '1.21.0' }, optionalDependencies: { sharp: '0.35.5', unrelated: '1.0.0' } },
      'LICENSE': 'Apache', 'build/lib/driver.js': 'driver', 'node_modules/glob/package.json': { name: 'glob', version: '13.0.6' }, 'node_modules/glob/old.js': 'old',
      'node_modules/minimatch/package.json': { name: 'minimatch', version: '10.2.6' },
      'node_modules/brace-expansion/package.json': { name: 'brace-expansion', version: '5.0.12' },
      'node_modules/sharp/package.json': { name: 'sharp', version: '0.35.5' }, 'node_modules/sharp/old.js': 'old-sharp',
      'node_modules/semver/package.json': { name: 'semver', version: '7.8.5' }, 'node_modules/semver/index.js': 'old-vulnerable-semver',
      'node_modules/ws/package.json': { name: 'ws', version: '8.22.0' }, 'node_modules/ws/old.js': 'old-ws',
      'node_modules/plist/package.json': { name: 'plist', version: '4.0.0' }, 'node_modules/plist/old.js': 'old-plist',
      'node_modules/axios/package.json': { name: 'axios', version: '1.21.0' }, 'node_modules/axios/old.js': 'old-axios',
      'node_modules/@appium/base-driver/package.json': { name: '@appium/base-driver', version: '10.8.2', dependencies: { axios: '1.20.0' } },
      'node_modules/@appium/base-driver/node_modules/axios/package.json': { name: 'axios', version: '1.20.0' },
      'node_modules/@appium/base-driver/node_modules/axios/index.js': 'nested-old-axios',
      'node_modules/@appium/support/package.json': { name: '@appium/support', version: '7.2.9', dependencies: { glob: '13.0.6', semver: '7.8.5', plist: '4.0.0', axios: '1.20.0' } },
      'node_modules/@appium/support/node_modules/axios/package.json': { name: 'axios', version: '1.20.0' },
      'node_modules/@appium/support/node_modules/axios/index.js': 'nested-old-axios',
      'node_modules/readdir-glob/package.json': { name: 'readdir-glob', version: '3.0.0', dependencies: { minimatch: '^10.2.2' } },
      'node_modules/parse-listing/.Makefile.un~': 'undo' }),
    glob: packageArchive({ 'package.json': { name: 'glob', version: '15.0.20', dependencies: { minimatch: '^11.0.31', 'path-scurry': '^4.1.8' } }, 'LICENSE.md': 'BlueOak', 'dist/index.js': 'new' }),
    minimatch: packageArchive({ 'package.json': { name: 'minimatch', version: '11.0.31' }, 'LICENSE.md': 'BlueOak' }),
    '@isaacs/nonrecursive-glob-match': packageArchive({ 'package.json': { name: '@isaacs/nonrecursive-glob-match', version: '1.1.14' }, 'LICENSE.md': 'BlueOak' }),
    'brace-expansion': packageArchive({ 'package.json': { name: 'brace-expansion', version: '5.1.6' }, 'LICENSE': 'MIT' }),
    'path-scurry': packageArchive({ 'package.json': { name: 'path-scurry', version: '4.1.8' }, 'LICENSE.md': 'BlueOak' }),
    sharp: packageArchive({ 'package.json': { name: 'sharp', version: '0.35.6', license: 'Apache-2.0', dependencies: { semver: '^7.8.6' }, optionalDependencies: { '@img/sharp-libvips-darwin-arm64': '1.3.5' } }, 'LICENSE': 'Apache', 'dist/index.mjs': 'new-sharp' }),
    semver: packageArchive({ 'package.json': { name: 'semver', version: '7.8.6', license: 'ISC' }, 'LICENSE': 'ISC', 'index.js': 'new-fixed-semver' }),
    ws: packageArchive({ 'package.json': { name: 'ws', version: '8.23.4', license: 'MIT' }, 'LICENSE': 'MIT', 'index.js': 'new-ws' }),
    plist: packageArchive({ 'package.json': { name: 'plist', version: '5.2.2', license: 'MIT' }, 'LICENSE': 'MIT', 'dist/index.js': 'new-plist' }),
    axios: packageArchive({ 'package.json': { name: 'axios', version: '1.23.0', license: 'MIT' }, 'LICENSE': 'MIT', 'index.js': 'new-axios' }),
  };
  const spec = { ...appiumTooling.UIA2_REBUNDLE, tarSha256: null,
    upstream: { ...appiumTooling.UIA2_REBUNDLE.upstream, integrity: sri(archives['appium-uiautomator2-driver']) },
    replacements: appiumTooling.UIA2_REBUNDLE.replacements.map(r => r.vendored ? { ...r, sha256: hash(archives.glob) } : { ...r, integrity: sri(archives[r.name]) }) };
  return { archives, spec };
}
const memberMap = tgz => new Map(appiumTooling.packageTarMembers(tgz).map(r => [r.path, r]));

test('appium driver rebundle replaces only selected dependency copies and records every change', () => {
  const { archives, spec } = driverFixture(), first = appiumTooling.rebundleDriver(archives, spec);
  assert.ok(first.tgz.equals(appiumTooling.rebundleDriver(archives, spec).tgz)); assert.equal(first.tgz[9], 3);
  const rows = memberMap(first.tgz), json = name => JSON.parse(rows.get('package/' + name).bytes.toString('utf8'));
  assert.deepEqual(json('package.json'), { name: 'appium-uiautomator2-driver', version: '8.7.3-caseops.11', files: ['build/lib', 'CASEOPS-REBUNDLE.json'], dependencies: { axios: '1.23.0' }, optionalDependencies: { sharp: '0.35.6', unrelated: '1.0.0' } });
  assert.equal(json('node_modules/glob/package.json').version, '15.0.20'); assert.ok(!rows.has('package/node_modules/glob/old.js'));
  assert.equal(json('node_modules/minimatch/package.json').version, '11.0.31');
  assert.equal(json('node_modules/brace-expansion/package.json').version, '5.1.6');
  assert.equal(json('node_modules/glob/node_modules/path-scurry/package.json').version, '4.1.8');
  assert.equal(json('node_modules/@isaacs/nonrecursive-glob-match/package.json').version, '1.1.14');
  assert.equal(json('node_modules/sharp/package.json').version, '0.35.6'); assert.ok(!rows.has('package/node_modules/sharp/old.js'));
  assert.equal(rows.get('package/node_modules/sharp/dist/index.mjs').bytes.toString(), 'new-sharp');
  assert.equal(json('node_modules/semver/package.json').version, '7.8.6');
  assert.equal(rows.get('package/node_modules/semver/index.js').bytes.toString(), 'new-fixed-semver');
  assert.equal(json('node_modules/ws/package.json').version, '8.23.4'); assert.ok(!rows.has('package/node_modules/ws/old.js'));
  assert.equal(json('node_modules/plist/package.json').version, '5.2.2'); assert.ok(!rows.has('package/node_modules/plist/old.js'));
  assert.equal(rows.get('package/node_modules/plist/dist/index.js').bytes.toString(), 'new-plist');
  assert.equal(json('node_modules/axios/package.json').version, '1.23.0'); assert.ok(!rows.has('package/node_modules/axios/old.js'));
  assert.equal(rows.get('package/node_modules/axios/index.js').bytes.toString(), 'new-axios');
  assert.ok(!rows.has('package/node_modules/@appium/base-driver/node_modules/axios/package.json'));
  assert.ok(!rows.has('package/node_modules/@appium/support/node_modules/axios/package.json'));
  assert.deepEqual(json('node_modules/@appium/base-driver/package.json').dependencies, { axios: '1.23.0' });
  assert.deepEqual(json('node_modules/@appium/support/package.json').dependencies, { glob: '15.0.20', semver: '7.8.6', plist: '5.2.2', axios: '1.23.0' });
  assert.deepEqual(json('node_modules/readdir-glob/package.json').dependencies, { minimatch: '11.0.31' });
  assert.equal(rows.get('package/build/lib/driver.js').bytes.toString(), 'driver'); assert.ok(rows.has('package/node_modules/parse-listing/.Makefile.un~'));
  const provenance = json('CASEOPS-REBUNDLE.json');
  assert.deepEqual(provenance.dependentSpecs.map(r => [r.package, r.name, r.from, r.to]),
    [['@appium/base-driver@10.8.2', 'axios', '1.20.0', '1.23.0'], ['@appium/support@7.2.9', 'glob', '13.0.6', '15.0.20'], ['@appium/support@7.2.9', 'semver', '7.8.5', '7.8.6'], ['@appium/support@7.2.9', 'plist', '4.0.0', '5.2.2'], ['@appium/support@7.2.9', 'axios', '1.20.0', '1.23.0'], ['readdir-glob@3.0.0', 'minimatch', '^10.2.2', '11.0.31']]);
  assert.deepEqual(provenance.replacements.map(r => [r.directory, r.from, r.to]), [['node_modules/glob', '13.0.6', '15.0.20'],
    ['node_modules/minimatch', '10.2.6', '11.0.31'], ['node_modules/@isaacs/nonrecursive-glob-match', null, '1.1.14'], ['node_modules/brace-expansion', '5.0.12', '5.1.6'], ['node_modules/glob/node_modules/path-scurry', null, '4.1.8'], ['node_modules/sharp', '0.35.5', '0.35.6'], ['node_modules/semver', '7.8.5', '7.8.6'], ['node_modules/ws', '8.22.0', '8.23.4'], ['node_modules/plist', '4.0.0', '5.2.2'], ['node_modules/axios', '1.21.0', '1.23.0']]);
  assert.deepEqual(provenance.prunedNested.map(r => [r.directory, r.name, r.from, r.removedFiles]), [
    ['node_modules/@appium/base-driver/node_modules/axios', 'axios', '1.20.0', 2],
    ['node_modules/@appium/support/node_modules/axios', 'axios', '1.20.0', 2],
  ]);
  assert.deepEqual(provenance.rootSpecs, [
    { field: 'optionalDependencies', name: 'sharp', from: '0.35.5', to: '0.35.6' },
    { field: 'dependencies', name: 'axios', from: '1.21.0', to: '1.23.0' },
  ]);
  assert.deepEqual(provenance.advisories, ['GHSA-3g3m-2fjr-6pw4', 'GHSA-g3hv-75wg-m249', 'GHSA-6jwq-xf8q-xcwh', 'GHSA-3924-r96c-gp9w', 'GHSA-p9q2-3w37-w9wr', 'GHSA-c2rc-mfgr-7g6v', 'GHSA-hp5p-9wvv-f553', 'GHSA-ph72-6qx5-m2gq', 'GHSA-w4g8-mp59-hhc3', 'CVE-2026-115506', 'CVE-2026-134703', 'GHSA-rfgr-cjwv-66j6', 'GHSA-37g9-w4hg-h9qr', 'GHSA-rx28-c24h-x234', 'GHSA-w7p6-25gg-jppr', 'GHSA-8862-65x6-997w', 'GHSA-rwwr-mcmf-whxp', 'GHSA-6746-99mh-37fc', 'GHSA-vwp8-gcp6-rrjw', 'GHSA-2wqf-6cw6-52qw', 'GHSA-m3mp-849r-88jp', 'GHSA-4vhc-5rcx-96xx', 'GHSA-7fv8-vcrp-2rqm']);
  assert.throws(() => appiumTooling.rebundleDriver(archives, { ...spec, tarSha256: '0'.repeat(64) }), /APPIUM_TOOLING_REBUNDLE_DIGEST/);
});

test('appium driver rebundle refuses unpinned inputs, unexpected prior versions and duplicate vulnerable copies', () => {
  const { archives, spec } = driverFixture();
  assert.throws(() => appiumTooling.rebundleDriver({ ...archives, minimatch: packageArchive({ 'package.json': { name: 'minimatch', version: '11.0.31' }, 'x.js': '' }) }, spec), /APPIUM_TOOLING_REPLACEMENT_INTEGRITY/);
  assert.throws(() => appiumTooling.rebundleDriver({ ...archives, glob: packageArchive({ 'package.json': { name: 'glob', version: '15.0.20' } }) }, spec), /APPIUM_TOOLING_VENDORED_DIGEST/);
  const swapped = packageArchive({ 'package.json': { name: 'appium-uiautomator2-driver', version: '8.7.3', files: [] }, 'node_modules/glob/package.json': { name: 'glob', version: '13.0.5' } });
  assert.throws(() => appiumTooling.rebundleDriver({ ...archives, 'appium-uiautomator2-driver': swapped }, spec), /APPIUM_TOOLING_UPSTREAM_INTEGRITY/);
  assert.throws(() => appiumTooling.rebundleDriver({ ...archives, 'appium-uiautomator2-driver': swapped },
    { ...spec, upstream: { ...spec.upstream, integrity: sri(swapped) } }), /APPIUM_TOOLING_REPLACED_IDENTITY/);
  const baseNested = {
    'package.json': { name: 'appium-uiautomator2-driver', version: '8.7.3', files: [], dependencies: { axios: '1.21.0' }, optionalDependencies: { sharp: '0.35.5' } }, 'LICENSE': 'Apache',
    'node_modules/glob/package.json': { name: 'glob', version: '13.0.6' }, 'node_modules/minimatch/package.json': { name: 'minimatch', version: '10.2.6' },
    'node_modules/brace-expansion/package.json': { name: 'brace-expansion', version: '5.0.12' },
    'node_modules/sharp/package.json': { name: 'sharp', version: '0.35.5' },
    'node_modules/semver/package.json': { name: 'semver', version: '7.8.5' },
    'node_modules/ws/package.json': { name: 'ws', version: '8.22.0' },
    'node_modules/plist/package.json': { name: 'plist', version: '4.0.0' },
    'node_modules/axios/package.json': { name: 'axios', version: '1.21.0' },
    'node_modules/@appium/base-driver/node_modules/axios/package.json': { name: 'axios', version: '1.20.0' },
    'node_modules/@appium/support/node_modules/axios/package.json': { name: 'axios', version: '1.20.0' },
  };
  for (const extra of [
    { 'node_modules/archiver/node_modules/minimatch/package.json': { name: 'minimatch', version: '10.2.6' } },
    { 'node_modules/other/node_modules/semver/package.json': { name: 'semver', version: '7.8.5' } },
    { 'node_modules/other/node_modules/plist/package.json': { name: 'plist', version: '4.0.0' } },
    { 'node_modules/other/node_modules/axios/package.json': { name: 'axios', version: '1.20.0' } },
  ]) {
    const dup = packageArchive({ ...baseNested, ...extra });
    assert.throws(() => appiumTooling.rebundleDriver({ ...archives, 'appium-uiautomator2-driver': dup },
      { ...spec, upstream: { ...spec.upstream, integrity: sri(dup) } }), /APPIUM_TOOLING_SINGLE_FIXED_COPY/);
  }
  const wrongPruned = packageArchive({ ...baseNested, 'node_modules/@appium/support/node_modules/axios/package.json': { name: 'axios', version: '1.19.0' } });
  assert.throws(() => appiumTooling.rebundleDriver({ ...archives, 'appium-uiautomator2-driver': wrongPruned },
    { ...spec, upstream: { ...spec.upstream, integrity: sri(wrongPruned) } }), /APPIUM_TOOLING_PRUNED_IDENTITY/);
});

test('appium package archive reader accepts long USTAR and GNU regular members but refuses unsafe members', () => {
  const long = 'node_modules/' + 'a'.repeat(60) + '/' + 'b'.repeat(60) + '/index.js';
  assert.deepEqual([...memberMap(packageArchive({ 'package.json': '{}', [long]: 'x' })).keys()], ['package/' + long, 'package/package.json']);
  const header = (patch) => { const tar = appiumTooling.deterministicTar([{ path: 'package/a', mode: 0o644, bytes: Buffer.from('x') }]);
    patch(tar); let sum = 0; for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : tar[i];
    tar.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 'ascii'); return gzipSync(tar); };
  assert.equal(appiumTooling.packageTarMembers(header(t => t.write('ustar  \0', 257, 'latin1'))).length, 1);
  assert.throws(() => appiumTooling.packageTarMembers(header(t => { t[156] = 50; })), /APPIUM_TOOLING_TAR_REGULAR_ONLY/);
  assert.throws(() => appiumTooling.packageTarMembers(header(t => { t.write('ustar  \0', 257, 'latin1'); t.write('pfx', 345); })), /APPIUM_TOOLING_TAR_REGULAR_ONLY/);
  assert.throws(() => appiumTooling.packageTarMembers(header(t => t.write('0000777\0', 100))), /APPIUM_TOOLING_TAR_MODE/);
  assert.throws(() => appiumTooling.packageTarMembers(header(t => t.write('package/../a\0', 0))), /APPIUM_TOOLING_TAR_PATH/);
  assert.throws(() => appiumTooling.packageTarMembers(packageArchive({ A: '', a: '' })), /APPIUM_TOOLING_TAR_PATH/);
  assert.throws(() => appiumTooling.packageTarMembers(packageArchive({ a: '', b: '' }), { maxMembers: 1 }), /APPIUM_TOOLING_TAR_MEMBER_BOUND/);
  assert.throws(() => appiumTooling.deterministicTar([{ path: 'package/' + 'c'.repeat(120), mode: 0o644, bytes: Buffer.alloc(0) }]), /APPIUM_TOOLING_TAR_PATH_LENGTH/);
});

test('appium driver rebundle records each shipped licence and refuses a pinned replacement without one', () => {
  const { archives, spec } = driverFixture(), provenance = appiumTooling.rebundleDriver(archives, spec).provenance;
  assert.deepEqual(provenance.driverLicence.licenseFile.path, 'LICENSE');
  assert.deepEqual(provenance.replacements.map(r => r.licenseFile.path), ['node_modules/glob/LICENSE.md', 'node_modules/minimatch/LICENSE.md',
    'node_modules/@isaacs/nonrecursive-glob-match/LICENSE.md', 'node_modules/brace-expansion/LICENSE', 'node_modules/glob/node_modules/path-scurry/LICENSE.md', 'node_modules/sharp/LICENSE', 'node_modules/semver/LICENSE', 'node_modules/ws/LICENSE', 'node_modules/plist/LICENSE', 'node_modules/axios/LICENSE']);
  const bare = packageArchive({ 'package.json': { name: 'minimatch', version: '11.0.31' } });
  assert.throws(() => appiumTooling.rebundleDriver({ ...archives, minimatch: bare },
    { ...spec, replacements: spec.replacements.map(r => r.name === 'minimatch' ? { ...r, integrity: sri(bare) } : r) }), /APPIUM_TOOLING_LICENCE_REQUIRED/);
});

test('appium Sharp rebundle refuses root spec drift and hidden older bundled copies', () => {
  const { archives, spec } = driverFixture();
  assert.throws(() => appiumTooling.rebundleDriver(archives, { ...spec, replacements: spec.replacements.filter(item => item.name !== 'semver') }), /APPIUM_TOOLING_SHARP_SEMVER_PLAN_REQUIRED/);
  for (const action of ['wrong-root-spec', 'missing-root-spec', 'hidden-old-sharp']) {
    const files = Object.fromEntries(appiumTooling.packageTarMembers(archives[spec.upstream.name])
      .map(row => [row.path.slice('package/'.length), row.bytes.toString('utf8')]));
    const root = JSON.parse(files['package.json']);
    if (action === 'wrong-root-spec') root.optionalDependencies.sharp = '^0.35.5';
    if (action === 'missing-root-spec') delete root.optionalDependencies.sharp;
    if (action === 'hidden-old-sharp') files['node_modules/other/node_modules/sharp/package.json'] = JSON.stringify({ name: 'sharp', version: '0.35.5' });
    files['package.json'] = JSON.stringify(root);
    const changed = packageArchive(files);
    assert.throws(() => appiumTooling.rebundleDriver({ ...archives, [spec.upstream.name]: changed },
      { ...spec, upstream: { ...spec.upstream, integrity: sri(changed) } }),
    action === 'hidden-old-sharp' ? /APPIUM_TOOLING_SINGLE_FIXED_COPY/ : /APPIUM_TOOLING_ROOT_SHARP_PREIMAGE/);
  }
});

test('appium rebundler preserves an explicitly synthetic legacy policy without Sharp replacement', () => {
  const { archives, spec } = driverFixture();
  const legacy = { ...spec, replacements: spec.replacements.filter(item => item.name !== 'sharp' && !item.into.startsWith('node_modules/sharp/')) };
  const result = appiumTooling.rebundleDriver(archives, legacy), rows = memberMap(result.tgz);
  const root = JSON.parse(rows.get('package/package.json').bytes);
  assert.equal(root.optionalDependencies.sharp, '0.35.5');
  assert.equal(rows.get('package/node_modules/sharp/old.js').bytes.toString(), 'old-sharp');
  assert.equal(JSON.parse(rows.get('package/node_modules/sharp/package.json').bytes).version, '0.35.5');
  assert.deepEqual(result.provenance.rootSpecs, [{ field: 'dependencies', name: 'axios', from: '1.21.0', to: '1.23.0' }]);
  assert.ok(!result.provenance.replacements.some(item => item.name === 'sharp'));
  assert.ok(!result.provenance.advisories.some(item => item.startsWith('CVE-2026-')));
});

// A small root-present install with its lockfile and npm hidden lock.
function installFixture(t, { bins = true } = {}) {
  const root = fixture(t), write = (file, value) => { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), typeof value === 'string' ? value : JSON.stringify(value)); };
  const other = process.platform === 'darwin' ? 'linux' : 'darwin';
  const packages = { 'node_modules/appium': { version: '3.9.0' }, 'node_modules/@scope/x': { version: '1.0.0' },
    'node_modules/appium/node_modules/glob': { version: '14.0.6-caseops.4' }, 'node_modules/driver': { version: '1.0.0' },
    'node_modules/driver/node_modules/@emnapi/runtime': { version: '1.11.3', optional: true, inBundle: true },
    'node_modules/@img/sharp-other': { version: '0.34.5', optional: true, os: [other] } };
  write('package-lock.json', { lockfileVersion: 3, packages: { '': { name: 'fixture' }, ...packages } });
  write('node_modules/.package-lock.json', { lockfileVersion: 3, packages: Object.fromEntries(Object.entries(packages).filter(([key]) => !key.includes('sharp'))) });
  write('node_modules/appium/package.json', { name: 'appium', version: '3.9.0', bin: { appium: 'index.js' } }); write('node_modules/appium/index.js', '');
  write('node_modules/@scope/x/package.json', { name: '@scope/x', version: '1.0.0' });
  write('node_modules/appium/node_modules/glob/package.json', { name: 'glob', version: '14.0.6-caseops.4' });
  write('node_modules/appium/node_modules/glob/CASEOPS-BUNDLE-SOURCES.json', { sourceArchives: [{ name: 'minimatch', version: '11.0.31' }] });
  write('node_modules/driver/package.json', { name: 'driver', version: '1.0.0' });
  fs.mkdirSync(path.join(root, 'node_modules/driver/node_modules/@emnapi/runtime'), { recursive: true });
  write('node_modules/.cache/appium/extensions.yaml', 'drivers: {}\n');
  if (bins) {
    fs.mkdirSync(path.join(root, 'node_modules/.bin'));
    if (process.platform === 'win32') write('node_modules/.bin/appium.cmd', '@echo off');
    else fs.symlinkSync('../appium/index.js', path.join(root, 'node_modules/.bin/appium'));
  }
  return { root, write };
}
// A platform-ineligible pair owns the only incoming paths to this absent chain.
function optionalAncestorFixture(t, edit = () => {}, { alias = false, nearestLiveCopy = false } = {}) {
  const { root, write } = installFixture(t), file = path.join(root, 'package-lock.json');
  const lock = JSON.parse(fs.readFileSync(file, 'utf8')), p = lock.packages;
  const wasm = alias ? '@img/wasm-alias' : '@img/sharp-wasm32';
  const otherOS = process.platform === 'freebsd' ? 'linux' : 'freebsd';
  const otherCPU = process.arch === 'wasm32' ? 'x64' : 'wasm32';
  p[''].optionalDependencies = { '@img/foreign-os': '1.0.0', '@img/foreign-cpu': '1.0.0' };
  // npm optionalDependencies supersedes the same ordinary declaration.
  p[''].dependencies = { '@img/foreign-os': '1.0.0' };
  const spec = alias ? 'npm:@img/sharp-wasm32@0.35.5' : '0.35.5';
  p['node_modules/@img/foreign-os'] = { version: '1.0.0', optional: true, os: [otherOS], dependencies: { [wasm]: spec } };
  p['node_modules/@img/foreign-cpu'] = { version: '1.0.0', optional: true, cpu: [otherCPU], dependencies: { [wasm]: spec } };
  p['node_modules/' + wasm] = { name: '@img/sharp-wasm32', version: '0.35.5', optional: true, dependencies: { '@emnapi/runtime': '1.11.3' } };
  p['node_modules/@emnapi/runtime'] = { version: '1.11.3', optional: true, dependencies: { tslib: '2.9.1' } };
  p['node_modules/tslib'] = { version: '2.9.1', optional: true };
  if (nearestLiveCopy) {
    p['node_modules/driver'].dependencies = { '@emnapi/runtime': '1.11.3' };
    write('node_modules/driver/node_modules/@emnapi/runtime/package.json', { name: '@emnapi/runtime', version: '1.11.3' });
  }
  edit(p, wasm); write('package-lock.json', lock);
  return { root, wasm, expected: ['node_modules/@img/sharp-other', 'node_modules/@img/foreign-os', 'node_modules/@img/foreign-cpu',
    'node_modules/' + wasm, 'node_modules/@emnapi/runtime', 'node_modules/tslib'].sort() };
}

const inventoryRefusal = (root, pattern, options) => assert.throws(() => appiumTooling.physicalAdvisoryInventory(root, options), pattern);

test('appium physical inventory reconciles nested, scoped, embedded, placeholder, absent optional and bin identities with both locks', t => {
  const { root } = installFixture(t), inventory = appiumTooling.physicalAdvisoryInventory(root);
  assert.deepEqual(inventory.graph, { '@scope/x': ['1.0.0'], appium: ['3.9.0'], driver: ['1.0.0'], glob: ['14.0.6-caseops.4'], minimatch: ['11.0.31'] });
  assert.deepEqual(inventory.emptyPlaceholders, ['node_modules/driver/node_modules/@emnapi/runtime']);
  assert.deepEqual(inventory.absentOptional, ['node_modules/@img/sharp-other']);
  assert.equal(inventory.binLinks, process.platform === 'win32' ? 0 : 1);
  assert.ok(inventory.observations.entries > 0 && inventory.observations.bytes > 0);
  assert.equal(appiumTooling.platformExcluded({ os: [process.platform] }), false); assert.equal(appiumTooling.platformExcluded({ os: ['!' + process.platform] }), true);
  assert.equal(appiumTooling.platformExcluded({ cpu: [process.arch] }), false); assert.equal(appiumTooling.platformExcluded({}), false);
  for (const options of [{}, { alias: true, nearestLiveCopy: true }]) {
    const chain = optionalAncestorFixture(t, () => {}, options);
    assert.deepEqual(appiumTooling.physicalAdvisoryInventory(chain.root).absentOptional, chain.expected);
  }
});

test('appium physical inventory refuses a missing root, unknown metadata and unreconciled lock identities', t => {
  inventoryRefusal(path.join(fixture(t), 'absent'), /APPIUM_TOOLING_PHYSICAL_ROOT_REQUIRED/);
  { const { root } = installFixture(t); fs.rmSync(path.join(root, 'node_modules'), { recursive: true }); inventoryRefusal(root, /APPIUM_TOOLING_PHYSICAL_ROOT_REQUIRED/); }
  { const { root, write } = installFixture(t); write('node_modules/.hidden-code/index.js', ''); inventoryRefusal(root, /APPIUM_TOOLING_UNKNOWN_METADATA/); }
  { const { root, write } = installFixture(t); write('node_modules/.cache/appium/payload.js', ''); inventoryRefusal(root, /APPIUM_TOOLING_UNKNOWN_METADATA/); }
  { const { root, write } = installFixture(t); write('node_modules/@scope/.x/index.js', ''); inventoryRefusal(root, /APPIUM_TOOLING_UNKNOWN_METADATA/); }
  { const { root, write } = installFixture(t); write('node_modules/driver/node_modules/@emnapi/runtime/index.js', ''); inventoryRefusal(root, /APPIUM_TOOLING_UNMANIFESTED_PACKAGE/); }
  { const { root, write } = installFixture(t); write('node_modules/extra/package.json', { name: 'extra', version: '1.0.0' }); inventoryRefusal(root, /APPIUM_TOOLING_UNLOCKED_PACKAGE/); }
  { const { root, write } = installFixture(t); write('node_modules/@scope/x/package.json', { name: '@scope/x', version: '1.0.1' }); inventoryRefusal(root, /APPIUM_TOOLING_LOCK_IDENTITY_MISMATCH/); }
  const lockEdit = (root, edit) => { const file = path.join(root, 'package-lock.json'), lock = JSON.parse(fs.readFileSync(file, 'utf8')); edit(lock.packages); fs.writeFileSync(file, JSON.stringify(lock)); };
  { const { root } = installFixture(t); lockEdit(root, p => { delete p['node_modules/driver/node_modules/@emnapi/runtime'].optional; }); inventoryRefusal(root, /APPIUM_TOOLING_PLACEHOLDER_NOT_OPTIONAL/); }
  { const { root } = installFixture(t); lockEdit(root, p => { p['node_modules/@img/sharp-other'].os = [process.platform]; }); inventoryRefusal(root, /APPIUM_TOOLING_LOCKED_PACKAGE_ABSENT/); }
  { const { root } = installFixture(t); lockEdit(root, p => { p['node_modules/required'] = { version: '1.0.0' }; }); inventoryRefusal(root, /APPIUM_TOOLING_LOCKED_PACKAGE_ABSENT/); }
  { const { root, write } = installFixture(t); write('node_modules/.package-lock.json', { lockfileVersion: 3, packages: { 'node_modules/appium': { version: '3.9.0' } } }); inventoryRefusal(root, /APPIUM_TOOLING_HIDDEN_LOCK_MISMATCH/); }
  for (const edit of [
    (p, wasm) => { p['node_modules/driver'].dependencies = { [wasm]: '0.35.5' }; },
    (p, wasm) => { p['node_modules/@scope/x'].peerDependencies = { [wasm]: '0.35.5' }; },
    (p, wasm) => { p[''].devDependencies = { [wasm]: '0.35.5' }; },
    (p, wasm) => { delete p['node_modules/' + wasm].optional; },
    p => { p['node_modules/unknown-optional'] = { version: '1.0.0', optional: true }; },
    (p, wasm) => { delete p['node_modules/@img/foreign-os'].dependencies; delete p['node_modules/@img/foreign-cpu'].dependencies;
      p['node_modules/@emnapi/runtime'].dependencies[wasm] = '0.35.5'; },
  ]) {
    const { root } = optionalAncestorFixture(t, edit);
    inventoryRefusal(root, /APPIUM_TOOLING_LOCKED_PACKAGE_ABSENT/);
  }
  for (const invalid of [null, [], 'untyped']) {
    const { root } = optionalAncestorFixture(t, p => { p['node_modules/driver'].dependencies = invalid; });
    inventoryRefusal(root, /APPIUM_TOOLING_LOCK_DEPENDENCY_MAP/);
  }
});

test('appium physical inventory refuses links, undeclared bins and insertion or change after discovery', t => {
  if (process.platform !== 'win32') {
    { const { root } = installFixture(t); fs.symlinkSync(path.join(root, 'node_modules/appium/index.js'), path.join(root, 'node_modules/.bin/other')); inventoryRefusal(root, /APPIUM_TOOLING_UNDECLARED_BIN/); }
    { const { root } = installFixture(t); fs.rmSync(path.join(root, 'node_modules/@scope/x'), { recursive: true });
      fs.symlinkSync(path.join(root, 'node_modules/appium'), path.join(root, 'node_modules/@scope/x')); inventoryRefusal(root, /APPIUM_TOOLING_PHYSICAL_DIRECTORY/); }
  } else { const { root, write } = installFixture(t); write('node_modules/.bin/other.cmd', ''); inventoryRefusal(root, /APPIUM_TOOLING_UNDECLARED_BIN/); }
  { const { root, write } = installFixture(t);
    inventoryRefusal(root, /APPIUM_TOOLING_PHYSICAL_DRIFT/, { afterDiscovery: () => write('node_modules/late/package.json', { name: 'late', version: '1.0.0' }) }); }
  { const { root, write } = installFixture(t);
    inventoryRefusal(root, /APPIUM_TOOLING_PHYSICAL_DRIFT/, { afterDiscovery: () => write('node_modules/@scope/x/package.json', { name: '@scope/x', version: '9.9.9', extra: 'changed bytes' }) }); }
  { const { root } = installFixture(t), file = path.join(root, 'package-lock.json');
    inventoryRefusal(root, /APPIUM_TOOLING_PHYSICAL_DRIFT/, { afterDiscovery: () => {
      const lock = JSON.parse(fs.readFileSync(file, 'utf8')); lock.packages['node_modules/@scope/x'].version = '9.0.0';
      fs.writeFileSync(file, JSON.stringify(lock));
    } }); }
  { const { root } = installFixture(t);
    inventoryRefusal(root, /APPIUM_TOOLING_PHYSICAL_DRIFT/, { afterDiscovery: () => fs.rmSync(path.join(root, 'node_modules/.cache'), { recursive: true }) }); }
});

test('appium runtime with a dot-dot name inside the repository refuses before writes or downloads', async t => {
  const repo = fileURLToPath(new URL('../../', import.meta.url));
  const runtime = path.join(repo, '..runtime-' + path.basename(fixture(t)));
  assert.equal(fs.existsSync(runtime), false);
  let writes = 0, requests = 0;
  const mkdir = t.mock.method(fs, 'mkdirSync', () => { writes++; throw new Error('OFFLINE_UNEXPECTED_RUNTIME_WRITE'); });
  try {
    assert.throws(() => appiumTooling.assertAppiumRuntimePath(runtime), /APPIUM_TOOLING_RUNTIME_OUTSIDE_REPOSITORY/);
    await assert.rejects(appiumTooling.prepareAppiumTooling(runtime, { request: async () => { requests++; throw new Error('OFFLINE_UNEXPECTED_DOWNLOAD'); } }),
      process.versions.node === '24.22.3' ? /APPIUM_TOOLING_RUNTIME_OUTSIDE_REPOSITORY/ : /APPIUM_TOOLING_PINNED_NODE_REQUIRED/);
    assert.equal(writes, 0); assert.equal(requests, 0); assert.equal(fs.existsSync(runtime), false);
  } finally { mkdir.mock.restore(); }
});

test('appium physical inventory charges discovery and reconciliation to one entry, byte and deadline budget', t => {
  const { root } = installFixture(t), full = appiumTooling.physicalAdvisoryInventory(root).observations;
  inventoryRefusal(root, /APPIUM_TOOLING_INVENTORY_ENTRY_BOUND/, { limits: { ...appiumTooling.INVENTORY_LIMITS, entries: full.entries - 1 } });
  inventoryRefusal(root, /APPIUM_TOOLING_INVENTORY_BYTE_BOUND/, { limits: { ...appiumTooling.INVENTORY_LIMITS, bytes: full.bytes - 1 } });
  inventoryRefusal(root, /APPIUM_TOOLING_INVENTORY_DEADLINE/, { limits: { ...appiumTooling.INVENTORY_LIMITS, milliseconds: -1 } });
  assert.deepEqual(appiumTooling.physicalAdvisoryInventory(root, { limits: { ...appiumTooling.INVENTORY_LIMITS, ...full } }).observations, full);
});

function archiveResponse(bytes, { status = 200, chunk = 4, length = true, cancelled } = {}) {
  let offset = 0;
  const body = new ReadableStream({ pull(controller) { if (offset >= bytes.length) return controller.close(); controller.enqueue(bytes.subarray(offset, offset += chunk)); },
    cancel() { if (cancelled) cancelled.value = true; } });
  return new Response(body, { status, headers: length ? { 'content-length': String(bytes.length) } : {} });
}
test('appium archive download streams official archives under one bound and deadline with the no-paid marker', async () => {
  const bytes = Buffer.from('official archive bytes'), integrity = sri(bytes), url = 'https://registry.npmjs.org/x/-/x-1.0.0.tgz', seen = [];
  const request = async (target, options) => { seen.push({ target, options }); return archiveResponse(bytes); };
  const download = appiumTooling.downloadSession({ archiveBytes: 64, totalBytes: 40, milliseconds: 60000 }, request);
  assert.ok((await download(url, integrity)).equals(bytes));
  assert.equal(seen[0].options.headers['X-CaseOps-Automated-Test'], 'no-paid-providers'); assert.equal(seen[0].options.redirect, 'error');
  assert.ok(seen[0].options.signal instanceof AbortSignal);
  await assert.rejects(download(url, integrity), /APPIUM_TOOLING_DOWNLOAD_BOUND/); // the second archive exceeds the shared total
  const fresh = (limits, respond) => appiumTooling.downloadSession({ archiveBytes: 64, totalBytes: 1024, milliseconds: 60000, ...limits }, respond);
  await assert.rejects(fresh({}, async () => archiveResponse(bytes, { status: 403 }))(url, integrity), /APPIUM_TOOLING_DOWNLOAD_STATUS/);
  await assert.rejects(fresh({ archiveBytes: 8 }, async () => archiveResponse(bytes))(url, integrity), /APPIUM_TOOLING_DOWNLOAD_BOUND/);
  const cancelled = { value: false };
  await assert.rejects(fresh({ archiveBytes: 8 }, async () => archiveResponse(bytes, { length: false, cancelled }))(url, integrity), /APPIUM_TOOLING_DOWNLOAD_BOUND/);
  assert.equal(cancelled.value, true);
  await assert.rejects(fresh({}, async () => archiveResponse(bytes))(url, sri(Buffer.from('other'))), /APPIUM_TOOLING_DOWNLOAD_INTEGRITY/);
  await assert.rejects(fresh({ milliseconds: -1 }, async () => assert.fail('no request'))(url, integrity), /APPIUM_TOOLING_DOWNLOAD_DEADLINE/);
  await assert.rejects(fresh({}, async () => assert.fail('no request'))('https://example.com/x.tgz', integrity), /APPIUM_TOOLING_OFFICIAL_ARCHIVE_REQUIRED/);
});

test('appium downloader additional TLS refusal is checked at each entry without changing live TLS settings', async () => {
  const prior = process.env.NODE_TLS_REJECT_UNAUTHORIZED, environment = {}, bytes = Buffer.from('official archive bytes'); let requests = 0;
  const download = appiumTooling.downloadSession({ archiveBytes: 64, totalBytes: 1024, milliseconds: 60000 },
    async () => { requests++; return archiveResponse(bytes); }, { environment });
  const url = 'https://registry.npmjs.org/x/-/x-1.0.0.tgz';
  assert.ok((await download(url, sri(bytes))).equals(bytes)); assert.equal(requests, 1);
  environment.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  await assert.rejects(download(url, sri(bytes)), /APPIUM_TOOLING_TLS_VERIFICATION_REQUIRED/);
  assert.equal(requests, 1); assert.equal(process.env.NODE_TLS_REJECT_UNAUTHORIZED, prior);
  let refusedRequests = 0;
  const refused = appiumTooling.downloadSession(appiumTooling.DOWNLOAD_LIMITS, async () => { refusedRequests++; assert.fail('no request'); }, { environment });
  await assert.rejects(refused(url, sri(bytes)), /APPIUM_TOOLING_TLS_VERIFICATION_REQUIRED/);
  assert.equal(refusedRequests, 0); assert.equal(process.env.NODE_TLS_REJECT_UNAUTHORIZED, prior);
  const source = fs.readFileSync(new URL('./appium-tooling.mjs', import.meta.url), 'utf8');
  assert.match(source, /return async function downloadOfficialArchive\(url, integrity\) \{\s*assert\.notEqual\(process\.env\.NODE_TLS_REJECT_UNAUTHORIZED, '0'/);
});

function driverListFixture(t, action = 'process.stdout.write(JSON.stringify(drivers));') {
  const root = fixture(t), appium = path.join(root, 'node_modules/appium'); fs.mkdirSync(appium, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(appium, 'synthetic-addon.node'), 'PUBLIC SYNTHETIC NONEXECUTABLE ADDON', { mode: 0o600 });
  const drivers = Object.fromEntries(appiumTooling.DRIVER_REBUNDLES.map(spec => [spec.driver, { installed: true, version: spec.localVersion }]));
  fs.writeFileSync(path.join(appium, 'index.js'), `const assert = require('node:assert/strict'), fs = require('node:fs');
assert.deepEqual(process.argv.slice(2), ['driver', 'list', '--installed', '--json']);
assert.equal(process.execArgv.filter(value => value === '--no-addons').length, 1);
assert.throws(() => require('./synthetic-addon.node'), error => error.code === 'ERR_DLOPEN_DISABLED');
assert.equal(process.env.APPIUM_HOME, process.cwd());
const drivers = ${JSON.stringify(drivers)};
${action}\n`, { mode: 0o600 });
  return { root, drivers, listed: path.join(root, 'driver-list.json') };
}
async function observeDriverListClose(v, fn, overrides = {}) {
  let opened, opens = 0, closes = 0, reads = 0;
  await withFsAsync({
    openSync(original, file, ...args) { const fd = original(file, ...args); if (file === v.listed) { opened = fd; opens++; assert.ok(args[0] & fs.constants.O_RDWR); } return fd; },
    closeSync(original, fd) { if (fd === opened) closes++; return original(fd); },
    readSync(original, fd, ...args) { if (fd === opened) { reads++; assert.equal(typeof args[3], 'number'); } return original(fd, ...args); },
    readFileSync(original, file, ...args) { assert.notEqual(file, v.listed, 'driver stdout must never be reopened'); return original(file, ...args); },
    ...overrides,
  }, () => fn(() => opened));
  assert.equal(opens, 1); assert.equal(closes, 1); assert.throws(() => fs.fstatSync(opened), { code: 'EBADF' });
  return { reads };
}
test('appium driver listing reads actual child stdout on the original descriptor and closes after JSON validation', async t => {
  const v = driverListFixture(t);
  const observed = await observeDriverListClose(v, async () => assert.deepEqual(await appiumTooling.readInstalledDrivers(v.root), v.drivers));
  assert.ok(observed.reads >= 2); // positional data read plus EOF; child advanced the shared stdout offset
});
test('appium driver listing refuses actual child pathname replacement and late namespace entries before reading', async t => {
  for (const action of [
    `try { fs.renameSync('driver-list.json', 'retained-original.json'); fs.writeFileSync('driver-list.json', JSON.stringify(drivers)); }
catch (error) { assert.equal(process.platform, 'win32'); assert.equal(error.code, 'EPERM'); fs.writeFileSync('replacement-denied.json', '{}'); }
process.stdout.write(JSON.stringify(drivers));`,
    `try { fs.unlinkSync('driver-list.json'); fs.writeFileSync('driver-list.json', JSON.stringify(drivers)); }
catch (error) { assert.equal(process.platform, 'win32'); assert.equal(error.code, 'EPERM'); fs.writeFileSync('replacement-denied.json', '{}'); }
process.stdout.write(JSON.stringify(drivers));`,
    `fs.writeFileSync('late-entry.json', '{}'); process.stdout.write(JSON.stringify(drivers));`,
  ]) {
    const v = driverListFixture(t, action);
    const sameNames = action.startsWith("try { fs.unlinkSync") && process.platform !== 'win32';
    const pattern = sameNames ? /APPIUM_TOOLING_DRIVER_LIST_CHANGED/ : /APPIUM_TOOLING_DRIVER_LIST_(NAMESPACE|CHANGED)/;
    const observed = await observeDriverListClose(v, async () => assert.rejects(appiumTooling.readInstalledDrivers(v.root), pattern));
    assert.equal(observed.reads, 0);
    if (sameNames) assert.deepEqual(fs.readdirSync(v.root).sort(), ['driver-list.json', 'node_modules']);
  }
});
test('appium driver listing closes on actual child failure, malformed JSON, identity mismatch and oversized output', async t => {
  for (const [action, pattern, limits] of [
    ['process.exitCode = 7;', /APPIUM_TOOLING_DRIVER_LIST/],
    ["process.stdout.write('{');", /SyntaxError/],
    ['drivers.uiautomator2.version = "wrong"; process.stdout.write(JSON.stringify(drivers));', /APPIUM_TOOLING_DRIVER_IDENTITY/],
    ['process.stdout.write("x".repeat(65));', /APPIUM_TOOLING_DRIVER_LIST_BOUND/, { ...appiumTooling.DRIVER_LIST_LIMITS, bytes: 64 }],
  ]) {
    const v = driverListFixture(t, action);
    await observeDriverListClose(v, async () => assert.rejects(appiumTooling.readInstalledDrivers(v.root, { limits }), pattern));
  }
  const v = driverListFixture(t), mutable = { ...appiumTooling.DRIVER_LIST_LIMITS, bytes: 64 };
  await observeDriverListClose(v, async () => {
    const pending = appiumTooling.readInstalledDrivers(v.root, { limits: mutable });
    mutable.bytes = appiumTooling.DRIVER_LIST_LIMITS.bytes;
    await assert.rejects(pending, /APPIUM_TOOLING_DRIVER_LIST_BOUND/);
  });
});
test('appium driver listing closes on descriptor read failure and rejects metadata drift', async t => {
  for (const mutate of [false, true]) {
    const v = driverListFixture(t); let opened;
    await observeDriverListClose(v, async getFd => { opened = getFd;
      await assert.rejects(appiumTooling.readInstalledDrivers(v.root), mutate ? /APPIUM_TOOLING_DRIVER_LIST_CHANGED/ : /CONTROL_DRIVER_READ_FAILURE/);
    }, { readSync(original, fd, ...args) {
      if (fd === opened?.()) {
        if (!mutate) throw new Error('CONTROL_DRIVER_READ_FAILURE');
        const count = original(fd, ...args); fs.ftruncateSync(fd, 0); return count;
      }
      return original(fd, ...args);
    } });
  }
});
test('appium driver listing charges final reconciliation and bounds the actual child deadline', async t => {
  const v = driverListFixture(t, "process.on('SIGTERM', () => {}); process.stdout.write('READY_WITH_SIGTERM_HANDLER\\n'); setInterval(() => {}, 1000);");
  await observeDriverListClose(v, async () => assert.rejects(appiumTooling.readInstalledDrivers(v.root,
    { limits: { ...appiumTooling.DRIVER_LIST_LIMITS, milliseconds: 1000 } }), /APPIUM_TOOLING_(CHILD_SIGNAL|DRIVER_LIST_DEADLINE)/));
  // POSIX proves the child installed its SIGTERM handler before the SIGKILL
  // deadline. Windows has no catchable SIGTERM and a slower child start, so
  // only the deadline refusal and an unextended stdout are meaningful there.
  const listedOutput = fs.readFileSync(v.listed, 'utf8');
  if (process.platform === 'win32') assert.ok(['', 'READY_WITH_SIGTERM_HANDLER\n'].includes(listedOutput));
  else assert.equal(listedOutput, 'READY_WITH_SIGTERM_HANDLER\n');
  const full = driverListFixture(t); let entries = 0;
  await withFsAsync({ lstatSync(original, ...args) { entries++; return original(...args); },
    readdirSync(original, ...args) { const names = original(...args); entries += names.length; return names; } },
  () => appiumTooling.readInstalledDrivers(full.root));
  const short = driverListFixture(t);
  const shortLimits = { ...appiumTooling.DRIVER_LIST_LIMITS, entries: entries - 1 };
  const observed = await observeDriverListClose(short, async () => {
    const pending = appiumTooling.readInstalledDrivers(short.root, { limits: shortLimits });
    shortLimits.entries = appiumTooling.DRIVER_LIST_LIMITS.entries;
    await assert.rejects(pending, /APPIUM_TOOLING_INVENTORY_ENTRY_BOUND/);
  });
  assert.ok(observed.reads >= 2, 'entry exhaustion must follow actual child completion and descriptor readback');
});

test('committed appium tooling lock pins the rebundled driver and only fixed glob/minimatch identities', async t => {
  const project = fileURLToPath(new URL('../../' + appiumTooling.APPIUM_TOOLING_PROJECT + '/', import.meta.url));
  const manifest = JSON.parse(fs.readFileSync(path.join(project, 'package.json'), 'utf8'));
  const pins = JSON.parse(fs.readFileSync(fileURLToPath(new URL('./tooling.json', import.meta.url)), 'utf8'));
  assert.equal(manifest.dependencies.appium, pins.appium); assert.equal(manifest.dependencies.webdriverio, pins.webdriverio);
  assert.equal(appiumTooling.UIA2_REBUNDLE.upstream.version, pins.uiautomator2);
  assert.equal(appiumTooling.XCUITEST_REBUNDLE.upstream.version, pins.xcuitest);
  assert.deepEqual(appiumTooling.DRIVER_REBUNDLES.map(spec => spec.driver), ['uiautomator2', 'xcuitest']);
  for (const spec of appiumTooling.DRIVER_REBUNDLES)
    assert.equal(manifest.dependencies[spec.upstream.name], `file:vendor/${spec.upstream.name}-${spec.localVersion}.tgz`);
  assert.equal(manifest.dependencies.glob, 'file:vendor/' + path.basename(appiumTooling.VENDORED_GLOB.relative));
  assert.deepEqual(manifest.overrides, { appium: { axios: '$axios', glob: '$glob', minimatch: '$minimatch', plist: '$plist', semver: '$semver', ws: '$ws' }, webdriverio: { 'css-what': '$css-what', 'dom-serializer': '$dom-serializer', domutils: '$domutils', glob: '$glob', minimatch: '$minimatch', parse5: '$parse5', ws: '$ws' } });
  const lockfile = path.join(project, 'package-lock.json'), lock = JSON.parse(fs.readFileSync(lockfile, 'utf8')).packages;
  for (const spec of appiumTooling.DRIVER_REBUNDLES) {
    assert.equal(lock[`node_modules/${spec.upstream.name}`].integrity, spec.tgzIntegrity);
    assert.equal(lock[`node_modules/${spec.upstream.name}`].version, spec.localVersion);
  }
  assert.equal(hash(fs.readFileSync(fileURLToPath(new URL('../../' + appiumTooling.VENDORED_GLOB.relative, import.meta.url)))), appiumTooling.VENDORED_GLOB.sha256);
  const graph = appiumTooling.lockedAdvisoryInventory(lockfile).graph;
  assert.deepEqual(graph.glob, ['15.0.20']); assert.deepEqual(graph.minimatch, ['11.0.31']);
  assert.deepEqual(graph.semver, ['7.8.6']); assert.deepEqual(graph.plist, ['5.2.2']); assert.deepEqual(graph.parse5, ['8.1.1']);
  assert.deepEqual(graph.axios, ['1.23.0']); assert.deepEqual(graph.domutils, ['4.1.2']); assert.deepEqual(graph['dom-serializer'], ['3.2.0']);
  assert.deepEqual(graph.ws, ['8.23.4']); assert.deepEqual(graph['css-what'], ['8.1.0']);
  assert.deepEqual(graph['brace-expansion'], ['5.1.6']); assert.deepEqual(graph['@isaacs/nonrecursive-glob-match'], ['1.1.14']);
  assert.deepEqual(graph['path-scurry'], ['4.1.8']);
  const runtime = fixture(t), commands = [];
  const execute = async (...args) => { commands.push(args); return 0; };
  if (process.versions.node !== '24.22.3') {
    await assert.rejects(appiumTooling.installAppiumProject(runtime, { execute }), /APPIUM_TOOLING_PINNED_NODE_REQUIRED/);
    assert.deepEqual(commands, []); return;
  }
  if (typeof process.getuid !== 'function') {
    await assert.rejects(appiumTooling.installAppiumProject(runtime, { execute }), /APPIUM_TOOLING_OWNER_OBSERVATION_REQUIRED/);
    assert.deepEqual(commands, []); return;
  }
  await appiumTooling.installAppiumProject(runtime, { execute });
  const npm = fileURLToPath(new URL('./npm-tooling.mjs', import.meta.url));
  assert.deepEqual(commands, [
    [process.execPath, [npm, 'ci', '--ignore-scripts', '--no-audit', '--no-fund', '--fetch-timeout=60000', '--fetch-retries=1'], { cwd: runtime }],
    [process.execPath, [npm, 'prune', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: runtime }],
  ]);
  for (const failAt of [1, 2]) {
    let calls = 0;
    await assert.rejects(appiumTooling.installAppiumProject(runtime, { execute: async () => ++calls === failAt ? 1 : 0 }),
      failAt === 1 ? /APPIUM_TOOLING_INSTALL/ : /APPIUM_TOOLING_PRUNE/);
    assert.equal(calls, failAt);
    const unknown = new Error('OFFLINE_UNKNOWN_ACK'); calls = 0;
    await assert.rejects(appiumTooling.installAppiumProject(runtime, { execute: async () => { if (++calls === failAt) throw unknown; return 0; } }), error => error === unknown);
    assert.equal(calls, failAt);
  }
  const replaced = fixture(t), retained = replaced + '-retained';
  t.after(() => fs.rmSync(retained, { recursive: true, force: true }));
  let calls = 0;
  await assert.rejects(appiumTooling.installAppiumProject(replaced, { execute: async () => { calls++; fs.renameSync(replaced, retained); fs.mkdirSync(replaced); return 0; } }), /APPIUM_TOOLING_INSTALL_DIRECTORY_CHANGED/);
  assert.equal(calls, 1);
});

test('appium tooling sources are in the native source fingerprint and its dirty fence', t => {
  const dir = fixture(t), git = (...args) => assert.equal(spawnSync('git', ['-c', 'user.name=Offline fixture', '-c', 'user.email=offline@example.invalid',
    '-c', 'commit.gpgsign=false', ...args], { cwd: dir, windowsHide: true }).status, 0);
  const files = ['scripts/mobile/appium-tooling.mjs', 'scripts/mobile/appium-tooling/package.json', 'scripts/mobile/appium-tooling/package-lock.json'];
  for (const file of ['apps/mobile/index.ts', ...files]) { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), 'export {};\n'); }
  // Hosted Windows git defaults to core.autocrlf=true, which would rewrite the
  // LF fixtures on checkout and change the restored fingerprint.
  git('init', '--quiet'); git('config', 'core.autocrlf', 'false'); git('add', '.'); git('commit', '--quiet', '-m', 'Synthetic Appium tooling source');
  const clean = sourceSnapshot(dir); assert.equal(clean.sourceDirty, false);
  for (const file of files) {
    fs.writeFileSync(path.join(dir, file), 'changed\n');
    const dirty = sourceSnapshot(dir); assert.equal(dirty.sourceDirty, true, file); assert.notEqual(dirty.sourceFingerprint, clean.sourceFingerprint, file);
    git('checkout', '--quiet', '--', file);
  }
  assert.equal(sourceSnapshot(dir).sourceFingerprint, clean.sourceFingerprint);
});
