import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import test from 'node:test';

const require = createRequire(new URL('../../apps/mobile/package.json', import.meta.url));
const forge = require('node-forge');
const app = fileURLToPath(new URL('../../apps/mobile/', import.meta.url));
// Ephemeral public test key; no private key material is written or retained.
const generated = generateKeyPairSync('rsa', { modulusLength: 2048, publicExponent: 3 });
const privateKey = forge.pki.privateKeyFromPem(generated.privateKey.export({ type: 'pkcs1', format: 'pem' }));
const publicKey = forge.pki.publicKeyFromPem(generated.publicKey.export({ type: 'pkcs1', format: 'pem' }));
const messageDigest = forge.md.sha256.create().update('CaseOps public dependency regression fixture');
const digest = messageDigest.digest().getBytes();
const { asn1 } = forge;
const oid = () => asn1.create(asn1.Class.UNIVERSAL, asn1.Type.OID, false, asn1.oidToDer(forge.pki.oids.sha256).getBytes());
const nullValue = (value = '') => asn1.create(asn1.Class.UNIVERSAL, asn1.Type.NULL, false, value);
const info = algorithm => asn1.toDer(asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [
  asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, algorithm),
  asn1.create(asn1.Class.UNIVERSAL, asn1.Type.OCTETSTRING, false, digest),
])).getBytes();
function accepted(der) {
  const signature = privateKey.sign(der, 'NONE');
  try { return publicKey.verify(digest, signature) === true; }
  catch { return false; }
}

test('installed Expo dependency uses the official node-forge 1.5.0 release', () => {
  const version = require('node-forge/package.json').version;
  assert.equal(version, '1.5.0');
});
test('every locked and installed node-forge identity is the reviewed release', () => {
  const lock = JSON.parse(readFileSync(path.join(app, 'package-lock.json'), 'utf8'));
  const copies = Object.entries(lock.packages).filter(([name]) => name.endsWith('/node-forge'));
  assert.equal(copies.length > 0, true);
  for (const [name, record] of copies) {
    assert.equal(record.version, '1.5.0');
    assert.equal(record.resolved, 'https://registry.npmjs.org/node-forge/-/node-forge-1.5.0.tgz');
    assert.equal(record.integrity, 'sha512-tgu4P1sZf7VLoFb6MYApMTG1R2wEItBN7GFtY180fgwO7ePGH7yIzRK97YsRiRJJZZTwEFOHnz+naCvz8DJgMQ==');
    const installed = JSON.parse(readFileSync(path.join(app, name, 'package.json'), 'utf8'));
    assert.equal(installed.name, 'node-forge');
    assert.equal(installed.version, record.version);
    assert.equal(installed.license, '(BSD-3-Clause OR GPL-2.0)');
  }
});
test('retained build-tool notice includes the exact installed upstream licence', () => {
  const licence = readFileSync(require.resolve('node-forge/LICENSE'), 'utf8');
  const notice = readFileSync(path.join(app, 'BUILD_TOOL_NOTICES.txt'), 'utf8');
  assert.equal(notice.includes('node-forge 1.5.0'), true);
  assert.equal(notice.includes(licence), true);
});
test('Git checkout preserves the exact stored build-tool notice bytes', () => {
  const repo = path.resolve(app, '../..');
  const file = 'apps/mobile/BUILD_TOOL_NOTICES.txt';
  const attributes = execFileSync('git', ['check-attr', 'eol', '--', file], { cwd: repo, encoding: 'utf8', timeout: 5000 });
  assert.equal(attributes.trim(), `${file}: eol: lf`);
  const stored = execFileSync('git', ['rev-parse', `:${file}`], { cwd: repo, encoding: 'utf8', timeout: 5000 }).trim();
  const actual = execFileSync('git', ['hash-object', '--no-filters', '--', file], { cwd: repo, encoding: 'utf8', timeout: 5000 }).trim();
  assert.equal(actual, stored);
});
test('canonical SHA-256 DigestInfo signatures with NULL parameters still verify', () => {
  const result = accepted(info([oid(), nullValue()]));
  assert.equal(result, true);
});
test('canonical SHA-256 DigestInfo signatures without parameters still verify', () => {
  const result = accepted(info([oid()]));
  assert.equal(result, true);
});
test('nested DigestAlgorithm garbage is rejected by the installed RSA parser', () => {
  const extra = asn1.create(asn1.Class.UNIVERSAL, asn1.Type.OCTETSTRING, false, 'public regression padding');
  const result = accepted(info([oid(), nullValue(), extra]));
  assert.equal(result, false);
});
test('nonempty NULL DigestAlgorithm parameters are rejected by the installed RSA parser', () => {
  const result = accepted(info([oid(), nullValue('\x00\x00')]));
  assert.equal(result, false);
});
test('nonminimal DigestInfo DER length is rejected by the installed RSA parser', () => {
  const canonical = info([oid(), nullValue()]);
  assert.equal(canonical.charCodeAt(1) < 128, true);
  const nonminimal = canonical[0] + '\x81' + canonical.slice(1);
  const result = accepted(nonminimal);
  assert.equal(result, false);
});

test('Forge rejects an Ed25519 identity-key forgery and still accepts a real signature', () => {
  const message = Buffer.from('CaseOps dependency signature regression');
  const identity = Buffer.alloc(32); identity[0] = 1;
  assert.equal(forge.pki.ed25519.verify({ message, publicKey: identity,
    signature: Buffer.concat([identity, Buffer.alloc(32)]) }), false);
  const keys = forge.pki.ed25519.generateKeyPair();
  const signature = forge.pki.ed25519.sign({ message, privateKey: keys.privateKey });
  assert.equal(forge.pki.ed25519.verify({ message, publicKey: keys.publicKey, signature }), true);
});

function tlsClient() {
  const errors = [];
  const connection = forge.tls.createConnection({ server: false, caStore: [],
    connected() {}, closed() {}, dataReady() {},
    tlsDataReady(c) { c.tlsData.clear(); }, error(_c, error) { errors.push(error); } });
  return { connection, errors };
}

test('Forge rejects an unoffered TLS compression method through its error callback', () => {
  const { connection, errors } = tlsClient();
  connection.handshake();
  const hello = Buffer.concat([Buffer.from([3, 1]), Buffer.alloc(32), Buffer.from([0, 0, 0x2f, 0xff])]);
  const handshake = Buffer.concat([Buffer.from([2, 0, 0, hello.length]), hello]);
  const record = Buffer.concat([Buffer.from([22, 3, 1, 0, handshake.length]), handshake]);
  assert.doesNotThrow(() => connection.process(record.toString('binary')));
  assert.equal(connection.fail, true);
  assert.equal(errors.length, 1);
  assert.equal(errors[0].alert.description, forge.tls.Alert.Description.illegal_parameter);
});

for (const state of ['before-handshake', 'after-close', 'after-close-notify']) {
  test(`Forge ignores a sessionless TLS handshake ${state}`, () => {
    const { connection } = tlsClient();
    if (state !== 'before-handshake') connection.handshake();
    if (state === 'after-close') connection.close();
    if (state === 'after-close-notify') connection.process(Buffer.from([21, 3, 1, 0, 2, 1, 0]).toString('binary'));
    assert.equal(connection.session, null);
    assert.doesNotThrow(() => connection.process(Buffer.from([22, 3, 1, 0, 4, 2, 0, 0, 0]).toString('binary')));
    assert.equal(connection.session, null);
  });
}

test('Forge HTTP header and cookie trimming stay bounded on hostile whitespace', async () => {
  // Keep startup and parsing inside the original bound without starting another
  // operating-system process. Workers inherit the host trust bootstrap unchanged.
  let worker;
  let timer;
  try {
    await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('BOUNDED_FORGE_HEADER_AND_COOKIE_PARSE')), 1500);
      worker = new Worker(`
    const assert = require('node:assert/strict');
    const { workerData } = require('node:worker_threads');
    const forge = require(workerData.http);
    const util = require(workerData.util);
    const value = 'a' + '\\t '.repeat(80000) + 'X';
    const response = forge.createResponse();
    assert.equal(response.readHeader(util.createBuffer('HTTP/1.1 200 OK\\r\\nX-CaseOps: ' + value + '\\r\\nSet-Cookie: fixture=' + value + '\\r\\n\\r\\n')), true);
    assert.equal(response.getField('X-CaseOps'), value);
    assert.equal(response.getCookies()[0].value, value);
      `, { eval: true, workerData: { http: require.resolve('node-forge/lib/http'), util: require.resolve('node-forge/lib/util') } });
      worker.once('error', reject);
      worker.once('exit', code => code === 0 ? resolve() : reject(new Error(`FORGE_PARSER_WORKER_EXIT_${code}`)));
    });
  } finally {
    clearTimeout(timer);
    if (worker) await worker.terminate();
  }
});

test('Forge 1.5.0 rejects misplaced base64 padding in decode64 and PEM decoding (GHSA-q5xr-2c22-5qfr)', () => {
  assert.equal(forge.util.decode64('YWJj'), 'abc');
  assert.throws(() => forge.util.decode64('YW=Jj'), /misplaced "="/i);
  assert.throws(() => forge.util.decode64('YWJj='), /misplaced "="/i);
  const tamperedPem = '-----BEGIN CERTIFICATE-----\nYW=Jj\n-----END CERTIFICATE-----\n';
  assert.throws(() => forge.pem.decode(tamperedPem), /misplaced "="/i);
});

test('every locked and installed plist identity in apps/mobile is the reviewed 5.2.2 release', () => {
  const lock = JSON.parse(readFileSync(path.join(app, 'package-lock.json'), 'utf8'));
  const copies = Object.entries(lock.packages).filter(([name]) => name === 'node_modules/plist' || name.endsWith('/node_modules/plist'));
  assert.equal(copies.length > 0, true);
  for (const [name, record] of copies) {
    assert.equal(record.version, '5.2.2', name);
    assert.equal(record.resolved, 'https://registry.npmjs.org/plist/-/plist-5.2.2.tgz', name);
    assert.equal(record.integrity, 'sha512-RbXXDtOw7DlOUi2yDP0b9TBF67AV1LHDp6uR6hCLxJ08WI4TKCt7PqcFNKtOWNG9t3la1CEZ6cn0GMcnYXFBaA==', name);
    const installed = JSON.parse(readFileSync(path.join(app, name, 'package.json'), 'utf8'));
    assert.equal(installed.name, 'plist');
    assert.equal(installed.version, record.version);
    assert.equal(installed.license, 'MIT');
  }
});

test('retained build-tool notice includes the exact installed plist 5.2.2 upstream licence', () => {
  const licence = readFileSync(path.join(app, 'node_modules/plist/LICENSE'), 'utf8');
  const notice = readFileSync(path.join(app, 'BUILD_TOOL_NOTICES.txt'), 'utf8');
  assert.equal(notice.includes('plist 5.2.2'), true);
  assert.equal(notice.includes(licence), true);
});

test('installed plist 5.2.2 preserves simple-plist compatibility and rejects circular binary plists (GHSA-rwwr-mcmf-whxp)', () => {
  const plist = require('plist');
  const simplePlist = require('simple-plist');
  const sample = { CFBundleIdentifier: 'in.caseops.mobile', UIRequiresFullScreen: false, Items: [1, 'two'] };
  assert.deepEqual(simplePlist.parse(simplePlist.stringify(sample)), sample);
  assert.deepEqual(plist.parseBinary(plist.buildBinary({ CFBundleName: 'CaseOps', Count: 42 })), { CFBundleName: 'CaseOps', Count: 42 });
  // Binary plist bomb: object 0 is a 1-element array referencing object 0.
  const header = Buffer.from('bplist00', 'ascii');
  const obj0 = Buffer.from([0xa1, 0x00]);
  const offsetTable = Buffer.from([0x08]);
  const trailer = Buffer.alloc(32);
  trailer[6] = 1; // offsetIntSize
  trailer[7] = 1; // objectRefSize
  trailer.writeBigUInt64BE(1n, 8); // numObjects
  trailer.writeBigUInt64BE(0n, 16); // topObject
  trailer.writeBigUInt64BE(BigInt(header.length + obj0.length), 24); // offsetTableOffset
  const cyclic = Buffer.concat([header, obj0, offsetTable, trailer]);
  assert.throws(() => plist.parseBinary(cyclic), /circular object reference/i);
});

test('every locked and installed js-yaml identity in apps/mobile is the reviewed 4.3.3 release', () => {
  const lock = JSON.parse(readFileSync(path.join(app, 'package-lock.json'), 'utf8'));
  const copies = Object.entries(lock.packages).filter(([name]) => name === 'node_modules/js-yaml' || name.endsWith('/node_modules/js-yaml'));
  assert.equal(copies.length > 0, true);
  for (const [name, record] of copies) {
    assert.equal(record.version, '4.3.3', name);
    assert.equal(record.resolved, 'https://registry.npmjs.org/js-yaml/-/js-yaml-4.3.3.tgz', name);
    assert.equal(record.integrity, 'sha512-Ba8qCsNXxvfnGJyExbqwstn5IFwq8XC2HkzWmJasttDy0B+wDPhZ6CfwcSpSUcgjChic8VBPQG0yumFhofT0rQ==', name);
    const installed = JSON.parse(readFileSync(path.join(app, name, 'package.json'), 'utf8'));
    assert.equal(installed.name, 'js-yaml');
    assert.equal(installed.version, record.version);
    assert.equal(installed.license, 'MIT');
  }
});

test('installed js-yaml 4.3.3 bounds alias-amplified complex sequence keys (GHSA-2xrw-5p2q-h55j)', () => {
  const yaml = require('js-yaml');
  assert.deepEqual(yaml.load('name: caseops\nitems:\n  - a\n  - b\n'), { name: 'caseops', items: ['a', 'b'] });
  const src = `s0: &s0 "${'A'.repeat(4000)}"\n? [${'*s0, '.repeat(500).slice(0, -2)}]\n: 1\n`;
  const parsed = yaml.load(src);
  const complexKey = Object.keys(parsed).find(key => key !== 's0');
  assert.equal(typeof complexKey, 'string');
  assert.equal(complexKey.length <= 259, true);
  assert.equal(complexKey.endsWith('...'), true);
});

test('every locked and installed ws identity in apps/mobile is the reviewed 7.5.16 or 8.23.4 release', () => {
  const lock = JSON.parse(readFileSync(path.join(app, 'package-lock.json'), 'utf8'));
  const copies = Object.entries(lock.packages).filter(([name]) => name === 'node_modules/ws' || name.endsWith('/node_modules/ws'));
  assert.equal(copies.length > 0, true);
  const expectedByMajor = {
    7: {
      version: '7.5.16',
      resolved: 'https://registry.npmjs.org/ws/-/ws-7.5.16.tgz',
      integrity: 'sha512-8CbXTtQSYrAg8TnuSFQ6ZDRN/hNd5hgzFIaB5M+qintUkMQdDJZ0tfKFUP7J4ZMpv4QKhSohzr+DJvxOJx75PQ==',
    },
    8: {
      version: '8.23.4',
      resolved: 'https://registry.npmjs.org/ws/-/ws-8.23.4.tgz',
      integrity: 'sha512-fCvBW950sCPQdxt9hnxMvBNfEuoVX+yoX47AfFV1lrNkH2UVa51ek9M44MbNYqJ8yL6akB3JNdzSYGjeDv3DMw==',
    },
  };
  for (const [name, record] of copies) {
    const major = Number.parseInt(String(record.version).split('.')[0], 10);
    const expected = expectedByMajor[major];
    assert.ok(expected, `unexpected ws major for ${name}: ${record.version}`);
    assert.equal(record.version, expected.version, name);
    assert.equal(record.resolved, expected.resolved, name);
    assert.equal(record.integrity, expected.integrity, name);
    const installed = JSON.parse(readFileSync(path.join(app, name, 'package.json'), 'utf8'));
    assert.equal(installed.name, 'ws');
    assert.equal(installed.version, record.version);
    assert.equal(installed.license, 'MIT');
  }
});

test('installed ws 7.5.16 and 8.23.4 detach fragment views from large backing buffers (GHSA-rx28-c24h-x234)', () => {
  const receiverPaths = [
    path.join(app, 'node_modules/ws/lib/receiver.js'),
    path.join(app, 'node_modules/expo/node_modules/ws/lib/receiver.js'),
  ];
  for (const receiverPath of receiverPaths) {
    const Receiver = require(receiverPath);
    const receiver = new Receiver({ maxPayload: 1024 });
    const backing = Buffer.alloc(65536);
    backing[0] = 0x02; // FIN=0, binary opcode=2
    backing[1] = 0x01; // unmasked length=1
    backing[2] = 0x61; // payload='a'
    receiver.write(backing.subarray(0, 3));
    assert.equal(receiver._fragments.length, 1);
    assert.equal(receiver._fragments[0].byteLength, 1);
    assert.notEqual(receiver._fragments[0].buffer, backing.buffer);
    assert.equal(receiver._fragments[0].buffer.byteLength <= 16, true);
  }
});


