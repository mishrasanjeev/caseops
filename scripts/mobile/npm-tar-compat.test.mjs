// tar 7 call contracts of the tar 8.2.3-caseops.1 entry inside the pinned npm.
// npm 11.12.1, pacote 21, node-gyp 12 and libnpmdiff 8 depend on each of them.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { PassThrough, Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { NPM_ARTIFACT, readPinnedArchive, regularTarMembers } from './npm-tooling.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PREFIX = 'package/node_modules/tar/';
const temporary = t => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caseops-tar-compat-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };

function loadTar(t) {
  const members = regularTarMembers(gunzipSync(readPinnedArchive(path.join(REPO, NPM_ARTIFACT.relative))));
  const root = temporary(t);
  for (const row of members.filter(row => row.path.startsWith(PREFIX))) {
    const target = path.join(root, 'tar', ...row.path.slice(PREFIX.length).split('/'));
    fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, row.bytes);
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'tar/package.json'), 'utf8'));
  assert.equal(manifest.version, '8.2.3-caseops.1'); assert.equal(manifest.main, './caseops-v7-compat.cjs');
  return createRequire(path.join(root, 'index.cjs'))('./tar');
}

// A small ustar archive: package/ with a bin, a 0600 file and a .gitignore.
function header(name, size, mode, type = '0') {
  const h = Buffer.alloc(512); h.write(name, 0, 'utf8'); h.write(mode.toString(8).padStart(7, '0'), 100);
  h.write('0000000', 108); h.write('0000000', 116); h.write(size.toString(8).padStart(11, '0'), 124);
  h.write('14000000000', 136); h.fill(' ', 148, 156); h.write(type, 156); h.write('ustar\u000000', 257);
  let sum = 0; for (const byte of h) sum += byte; h.write(sum.toString(8).padStart(6, '0') + '\u0000 ', 148, 'latin1');
  return h;
}
function archive(trailing = 0) {
  const parts = [];
  const add = (name, body, mode) => { const b = Buffer.from(body); parts.push(header(name, b.length, mode), b, Buffer.alloc((512 - b.length % 512) % 512)); };
  parts.push(header('package/', 0, 0o755, '5'));
  add('package/package.json', '{"name":"fixture","version":"1.0.0","bin":{"run":"bin/run.js"}}', 0o644);
  add('package/bin/run.js', '#!/usr/bin/env node\n', 0o644);
  add('package/lib/private.js', 'module.exports = 1\n', 0o600);
  add('package/.gitignore', 'ignored\n', 0o644);
  parts.push(Buffer.alloc(1024), Buffer.alloc(trailing));
  return Buffer.concat(parts);
}
const chunks = function * (buffer) { for (let i = 0; i < buffer.length; i += 16384) yield buffer.subarray(i, i + 16384); };
const settle = (stream, ms = 10000) => new Promise(resolve => {
  const timer = setTimeout(() => resolve('timeout'), ms);
  stream.on('end', () => { clearTimeout(timer); resolve('end'); }); stream.on('error', error => { clearTimeout(timer); resolve('error:' + error.code); });
});

test('x() is a writable stream that ends only after files exist, also with data after the archive', async t => {
  const tar = loadTar(t);
  for (const [label, input] of [['gzip', gzipSync(archive())], ['plain with 1 MiB after the archive', archive(1 << 20)]]) {
    const cwd = temporary(t); const seen = [];
    const x = tar.x({ cwd, strip: 1, noChmod: true, noMtime: true, preserveOwner: false, umask: 0o022,
      filter: (name, entry) => { seen.push(name); if (name.endsWith('/.gitignore')) entry.path = entry.path.replace(/\.gitignore$/, '.npmignore'); return true; } });
    const result = settle(x); Readable.from(chunks(input)).pipe(x);
    assert.equal(await result, 'end', label);
    assert.deepEqual(fs.readdirSync(cwd).sort(), ['.npmignore', 'bin', 'lib', 'package.json'], label);
    assert.ok(seen.includes('package/.gitignore'), label);
  }
});

test('stream.pipeline resolves after extraction, as node-gyp expects', async t => {
  const tar = loadTar(t), cwd = temporary(t);
  await pipeline(Readable.from([gzipSync(archive())]), new PassThrough(), tar.extract({ strip: 1, cwd, filter: () => true, onwarn: () => {} }));
  assert.equal(fs.readFileSync(path.join(cwd, 'bin/run.js'), 'utf8'), '#!/usr/bin/env node\n');
});

test('a corrupt archive is an error event, never a silent end or a hang', async t => {
  const tar = loadTar(t), x = tar.x({ cwd: temporary(t), strip: 1 }), result = settle(x);
  x.end(Buffer.concat([Buffer.from([0x1f, 0x8b, 8, 0]), Buffer.alloc(4096, 7)]));
  assert.match(await result, /^error:/);
});

test('t() calls onentry synchronously within end(), as npm pack expects', t => {
  const tar = loadTar(t), rows = [];
  tar.t({ onentry: entry => rows.push([entry.path, entry.size]) }).end(gzipSync(archive()));
  assert.deepEqual(rows.map(row => row[0]), ['package/', 'package/package.json', 'package/bin/run.js', 'package/lib/private.js', 'package/.gitignore']);
});

test('a t() filter may call concat() before it accepts the entry, as npm diff does', async t => {
  const tar = loadTar(t), contents = new Map();
  tar.t({ filter: (name, entry) => { if (entry.type === 'File') { contents.set(name, entry.concat()); return true; } } })
    .on('error', error => { throw error; }).end(gzipSync(archive()));
  assert.equal(contents.size, 4);
  assert.equal((await contents.get('package/lib/private.js')).toString('utf8'), 'module.exports = 1\n');
});

test('c() returns a Node stream with concat() and keeps filter mode changes, as pacote packs', async t => {
  const tar = loadTar(t), cwd = temporary(t);
  fs.mkdirSync(path.join(cwd, 'bin')); fs.writeFileSync(path.join(cwd, 'bin/run.js'), '#!/usr/bin/env node\n'); fs.writeFileSync(path.join(cwd, 'package.json'), '{}');
  for (const extra of [{}, { bigint: true, platform: 'win32' }]) {
    const stream = tar.c({ cwd, prefix: 'package/', portable: true, gzip: { level: 9 }, mtime: new Date('1985-10-26T08:15:00.000Z'), ...extra,
      filter: (name, stat) => { if (name === 'bin/run.js') stat.mode |= 0o111; return true; } }, ['package.json', 'bin/run.js']);
    assert.equal(typeof stream.pipe, 'function');
    const modes = {};
    tar.t({ onentry: entry => { modes[entry.path] = entry.mode & 0o111; } }).end(await stream.concat());
    assert.deepEqual(modes, { 'package/package.json': 0, 'package/bin/run.js': 0o111 });
  }
});

test('callbacks of the tar 7 API are refused instead of ignored', t => {
  const tar = loadTar(t);
  for (const command of [tar.x, tar.t, tar.c]) assert.throws(() => command({}, [], () => {}), /TAR_V7_COMPAT_CALLBACK_UNSUPPORTED/);
});
