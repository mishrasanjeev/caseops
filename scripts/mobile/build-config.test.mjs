import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createHash, X509Certificate } from 'node:crypto';
import { appendFileSync, closeSync, existsSync, fstatSync, lstatSync, mkdtempSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { rootCertificates } from 'node:tls';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { sourceSnapshot, SOURCE_SNAPSHOT_LIMITS } from './source-snapshot.mjs';
import { readBuildInput } from './build-acceptance.mjs';

const app = fileURLToPath(new URL('../../apps/mobile/', import.meta.url));
const repo = path.resolve(app, '../..');
const require = createRequire(path.join(app, 'package.json'));
const plugin = require(path.join(app, 'plugins/with-local-acceptance.cjs'));
const kotlinOverlay = require(path.join(app, 'plugins/kotlin-declaration-overlay.cjs'));
const linkPolicy = require(path.join(repo, 'apps/web/lib/native-link-policy.cjs'));
const { readNativeLinkConfig } = require(path.join(repo, 'apps/web/lib/native-link-config.cjs'));
const { compileModsAsync, XML } = require('@expo/config-plugins');
const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
const certificate = `${rootCertificates.find((pem) => {
  const cert = new X509Certificate(pem);
  return cert.ca && cert.checkIssued(cert) && cert.verify(cert.publicKey)
    && Date.parse(cert.validFrom) < Date.now() && Date.now() < Date.parse(cert.validTo);
}).trim()}\n`;
const digest = (value) => createHash('sha256').update(value).digest('hex');

for (const change of ['none', 'growth', 'replacement', 'parent-replacement', 'read-error']) {
  test(`bounded build inputs retain descriptor bytes and close it: ${change}`, (t) => {
    const folder = mkdtempSync(path.join(os.tmpdir(), 'caseops-build-input-'));
    const retained = `${folder}-retained`;
    t.after(() => { rmSync(folder, { recursive: true, force: true }); rmSync(retained, { recursive: true, force: true }); });
    const file = path.join(folder, 'public.json');
    writeFileSync(file, '{"public":true}');
    let descriptor, changed = false, modeledParentLink = false;
    const io = { openSync: (...args) => { descriptor = openSync(...args); return descriptor; }, closeSync, fstatSync,
      lstatSync(name, options) {
        const value = lstatSync(name, options);
        return modeledParentLink && name === folder ? new Proxy(value, { get(target, key) {
          if (key === 'isDirectory') return () => false;
          if (key === 'isSymbolicLink') return () => true;
          return Reflect.get(target, key);
        } }) : value;
      },
      readSync: (...args) => {
        if (!changed) {
          changed = true;
          if (change === 'growth') appendFileSync(file, ' excess');
          if (change === 'replacement') {
            renameSync(file, path.join(folder, 'retained-original.json'));
            writeFileSync(file, '{"public":false}');
          }
          if (change === 'parent-replacement') {
            const before = lstatSync(folder, { bigint: true });
            try {
              renameSync(folder, retained);
              symlinkSync(retained, folder, process.platform === 'win32' ? 'junction' : 'dir');
            } catch (error) {
              assert.equal(process.platform, 'win32'); assert.equal(error.code, 'EPERM');
              assert.equal(existsSync(retained), false);
              assert.equal(lstatSync(folder, { bigint: true }).ino, before.ino);
              assert.equal(fstatSync(descriptor, { bigint: true }).ino, lstatSync(file, { bigint: true }).ino);
              t.diagnostic('Windows refused the real open-parent rename; exercise the late-link guard with a controlled namespace observation.');
              modeledParentLink = true;
            }
          }
          if (change === 'read-error') throw new Error('Synthetic bounded read failure');
        }
        return readSync(...args);
      } };
    if (change === 'none') assert.equal(readBuildInput(file, 64, io).toString(), '{"public":true}');
    else assert.throws(() => readBuildInput(file, 64, io), /BUILD_INPUT_(?:CHANGED|NAMESPACE_CHANGED)|Synthetic bounded read failure/);
    assert.ok(Number.isInteger(descriptor));
    assert.throws(() => fstatSync(descriptor), { code: 'EBADF' });
  });
}

test('build input Windows dev-zero portability never admits nonzero mismatches or independent frame drift', (t) => {
  const folder = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'caseops-build-portability-')));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = path.join(folder, 'public.json'); writeFileSync(file, '{"public":true}');
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  for (const change of ['zero', 'same', 'nonzero', 'inode', 'owner', 'directory', 'symlink', 'fd-drift', 'named-drift', 'darwin']) {
    let fd, reads = 0;
    Object.defineProperty(process, 'platform', { ...platform, value: change === 'darwin' ? 'darwin' : 'win32' });
    const io = { openSync(...args) { fd = openSync(...args); return fd; }, closeSync,
      fstatSync(...args) { const value = fstatSync(...args); return change === 'fd-drift' && reads > 0
        ? new Proxy(value, { get: (target, key) => key === 'dev' ? value.dev + 1n : Reflect.get(target, key) }) : value; },
      lstatSync(name, options) {
        const value = lstatSync(name, options); if (name !== file) return value;
        const device = change === 'same' || change === 'named-drift' && reads > 0 ? value.dev : change === 'nonzero' ? value.dev + 1n : 0n;
        return new Proxy(value, { get(target, key) {
          if (key === 'dev') return device;
          if (key === 'ino' && change === 'inode') return value.ino + 1n;
          if (key === 'uid' && change === 'owner') return value.uid + 1n;
          if (key === 'isFile' && change === 'directory') return () => false;
          if (key === 'isSymbolicLink' && change === 'symlink') return () => true;
          return Reflect.get(target, key);
        } });
      }, readSync(...args) { reads++; return readSync(...args); } };
    try {
      if (['zero', 'same'].includes(change)) assert.equal(readBuildInput(file, 64, io).toString(), '{"public":true}');
      else assert.throws(() => readBuildInput(file, 64, io), /BUILD_INPUT/, change);
      if (!['zero', 'same', 'fd-drift', 'named-drift'].includes(change)) assert.equal(reads, 0, `${change}: refuse before payload`);
      assert.throws(() => fstatSync(fd), { code: 'EBADF' });
    } finally { Object.defineProperty(process, 'platform', platform); }
  }
});

test('mobile dependency closure installs and audits actual Linux and Windows graphs', () => {
  const workflow = require('js-yaml').load(readFileSync(path.join(repo, '.github/workflows/mobile-source.yml'), 'utf8'));
  const job = workflow.jobs['dependency-closure'];
  assert.deepEqual(job.strategy.matrix.os, ['ubuntu-24.04', 'windows-latest']);
  assert.equal(job.strategy['fail-fast'], false);
  assert.equal(job['runs-on'], '${{ matrix.os }}');
  assert.equal(job.defaults.run['working-directory'], 'apps/mobile');
  assert.equal(job.defaults.run.shell, 'pwsh');
  assert.deepEqual(job.env, { CASEOPS_MOBILE_DEPENDENCY_SCOPE: 'mobile-only', NPM_CONFIG_UPDATE_NOTIFIER: 'false' });
  assert.equal(job.steps.find(step => step.uses === 'actions/setup-node@v4').with['node-version'], '24.22.3');
  const commands = job.steps.filter(step => step.run).map(step => step.run);
  const protection = job.steps.find(step => step.name === 'Protect the exact pinned public npm archive on Windows');
  assert.ok(protection && typeof protection.run === 'string');
  assert.deepEqual(commands, [
    protection.run,
    'node ../../scripts/mobile/npm-tooling.mjs ci --no-audit --no-fund',
    'node ../../scripts/mobile/npm-tooling.mjs ls --all --json --long > installed-dependencies.json',
    'node ../../scripts/mobile/npm-tooling.mjs --cli-health > npm-cli-dependencies.json',
    'node ../../scripts/mobile/npm-tooling.mjs --audit-cli > npm-cli-audit.json',
    'node --test ../../scripts/mobile/picomatch-security.test.mjs ../../scripts/mobile/picomatch-installed.test.mjs',
    'node ../../scripts/mobile/npm-tooling.mjs audit --audit-level=high --json > dependency-audit.json',
  ]);
  for (const step of job.steps) assert.notEqual(step['continue-on-error'], true);
  const artifact = job.steps.find(step => step.uses === 'actions/upload-artifact@v4');
  assert.equal(artifact.if, 'always()');
  assert.equal(artifact.with['if-no-files-found'], 'error');
  assert.deepEqual(artifact.with.path.trim().split(/\s+/), [
    'apps/mobile/installed-dependencies.json', 'apps/mobile/dependency-audit.json',
    'apps/mobile/npm-cli-dependencies.json', 'apps/mobile/npm-cli-audit.json',
  ]);
  // The parser and installer regressions run in a parallel job on the same
  // platforms, with the same job settings and the same verified install.
  const regressions = workflow.jobs['installed-regressions'];
  assert.equal(regressions.name, 'Installed mobile parser and installer regressions (${{ matrix.os }})');
  for (const key of ['runs-on', 'timeout-minutes', 'env', 'strategy', 'defaults'])
    assert.deepEqual(regressions[key], job[key], key);
  assert.equal(job['timeout-minutes'], 8);
  assert.deepEqual(regressions.needs, undefined);
  const install = 'node ../../scripts/mobile/npm-tooling.mjs ci --no-audit --no-fund';
  const shared = job.steps.slice(0, job.steps.findIndex(step => step.run === install) + 1);
  assert.equal(shared.length, 5);
  assert.deepEqual(regressions.steps.slice(0, shared.length), shared);
  assert.deepEqual(regressions.steps.slice(shared.length).map(step => step.run), [
    'node --test ../../scripts/mobile/forge-security.test.mjs ../../scripts/mobile/deepmerge-installed.test.mjs ../../scripts/mobile/npm-tooling.test.mjs ../../scripts/mobile/npm-tar-compat.test.mjs',
  ]);
  for (const step of regressions.steps) assert.notEqual(step['continue-on-error'], true);
});

test('source exports use existing loopback QA profiles after the audit without weakening production config', () => {
  const workflow = require('js-yaml').load(readFileSync(path.join(repo, '.github/workflows/mobile-source.yml'), 'utf8'));
  const steps = workflow.jobs.source.steps;
  const audit = steps.findIndex(step => step.name === 'Enforce the unwaived high-severity dependency gate');
  const prepare = steps.findIndex(step => step.name === 'Prepare loopback-only source-export inputs');
  const scopedTrust = Object.fromEntries(['NODE_OPTIONS', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'CASEOPS_HOST_NODE_TRUST_POLICY_FILE',
    'CASEOPS_HOST_NODE_TRUST_POLICY_SHA256', 'NPM_CONFIG_USERCONFIG', 'NPM_CONFIG_GLOBALCONFIG', 'NPM_CONFIG_STRICT_SSL', 'NPM_CONFIG_REGISTRY']
    .map(key => [key, '${{ steps.node_trust.outputs.' + key + ' }}']));
  assert.equal(prepare > audit, true);
  assert.deepEqual(steps[prepare].env, { ...scopedTrust, CASEOPS_MOBILE_SOURCE_EXPORT: '1' });
  assert.equal(steps[prepare].run, 'node scripts/mobile/prepare-source-exports.mjs >> "$GITHUB_ENV"');
  const android = steps.findIndex(step => step.run === 'node ../../scripts/mobile/npm-tooling.mjs run export:android');
  const ios = steps.findIndex(step => step.run === 'node ../../scripts/mobile/npm-tooling.mjs run export:ios');
  assert.equal(android > prepare && ios > android, true);
  assert.deepEqual(steps[android].env, {
    ...scopedTrust,
    CASEOPS_MOBILE_BUILD_PROFILE: 'android-local-acceptance',
    EXPO_PUBLIC_API_ORIGIN: 'https://10.0.2.2:8453',
    EXPO_PUBLIC_WEB_ORIGIN: 'https://10.0.2.2:3453',
    CASEOPS_MOBILE_ANDROID_CA_FILE: '${{ env.CASEOPS_MOBILE_SOURCE_EXPORT_CA_FILE }}',
    CASEOPS_MOBILE_ANDROID_CA_SHA256: '${{ env.CASEOPS_MOBILE_SOURCE_EXPORT_CA_SHA256 }}',
  });
  assert.deepEqual(steps[ios].env, {
    ...scopedTrust,
    CASEOPS_MOBILE_BUILD_PROFILE: 'ios-simulator-acceptance',
    EXPO_PUBLIC_API_ORIGIN: 'https://127.0.0.1:8443',
    EXPO_PUBLIC_WEB_ORIGIN: 'https://127.0.0.1:3443',
  });
  for (const step of [steps[prepare], steps[android], steps[ios]]) assert.notEqual(step['continue-on-error'], true);
  assert.equal(workflow.jobs.source.env.CASEOPS_NATIVE_LINK_CONFIG_FILE, undefined);
  assert.equal(workflow.jobs.source.env.CASEOPS_MOBILE_BUILD_PROFILE, undefined);
});

test('mobile CI selects every tooling module and audits before either platform export', () => {
  const workflow = require('js-yaml').load(readFileSync(path.join(repo, '.github/workflows/mobile-source.yml'), 'utf8'));
  const steps = workflow.jobs.source.steps;
  const expected = ['scripts/mobile/build-config.test.mjs', 'scripts/mobile/tooling.test.mjs',
    'scripts/mobile/local-owner-controls.test.mjs', 'apps/mobile/e2e/files-20261025.test.mjs',
    'apps/mobile/e2e/ios-files.test.mjs', 'apps/mobile/e2e/android-files.test.mjs',
    'scripts/mobile/ios-browser-context.test.mjs', 'scripts/mobile/ios-native-locators.test.mjs', 'scripts/mobile/ios-files-facts.test.mjs',
    'scripts/mobile/ios-simulator-signing.test.mjs',
    'scripts/mobile/prepare-gateway-routes.test.mjs',
    'scripts/mobile/prepare-ios-local-run.test.mjs', 'scripts/mobile/ios-files-privacy.test.mjs',
    'scripts/mobile/camera-files-privacy.test.mjs',
    'scripts/mobile/run-ios-files.test.mjs',
    'scripts/mobile/filesystem-security.test.mjs', 'apps/mobile/e2e/evidence.test.mjs',
    'scripts/mobile/build-android-local-acceptance.test.mjs',
    'scripts/mobile/android-maintained-sdk.test.mjs',
    'scripts/mobile/android-native-proof.test.mjs', 'scripts/mobile/prepare-android-local-run.test.mjs',
    'scripts/mobile/android-files-privacy.test.mjs', 'scripts/mobile/run-android-files.test.mjs',
    'scripts/mobile/store-packaging.test.mjs', 'scripts/mobile/store-artifact-postflight.test.mjs', 'scripts/mobile/store-packaging-execution.test.mjs', 'scripts/mobile/forge-security.test.mjs', 'scripts/mobile/deepmerge-security.test.mjs', 'scripts/mobile/deepmerge-installed.test.mjs', 'scripts/mobile/npm-tooling.test.mjs', 'scripts/mobile/npm-tar-compat.test.mjs', 'scripts/mobile/picomatch-security.test.mjs', 'scripts/mobile/picomatch-installed.test.mjs', 'scripts/mobile/vite-security.test.mjs', 'scripts/mobile/privacy-policy.test.mjs',
    'scripts/mobile/prepare-source-exports.test.mjs', 'apps/mobile/e2e/v1-workflows.test.mjs',
    'scripts/mobile/v1-workflows-credentials.test.mjs', 'apps/mobile/e2e/queue-privacy.test.mjs', 'scripts/mobile/client-extensions.test.mjs', 'scripts/mobile/android-qa-observer.test.mjs', 'scripts/mobile/android-qa-observer-build.test.mjs',
    'scripts/mobile/android-https-qualification.test.mjs', 'scripts/mobile/android-qualification-promotion.test.mjs', 'scripts/mobile/android-https-subject.test.mjs', 'scripts/mobile/ios-https-qualification.test.mjs'];
  const discovered = ['scripts/mobile', 'apps/mobile/e2e'].flatMap(directory => readdirSync(path.join(repo, directory))
    .filter(file => file.endsWith('.test.mjs')).map(file => `${directory}/${file}`));
  assert.deepEqual(discovered.sort(), [...expected].sort(), 'COMPLETE_TOOLING_FILE_INVENTORY_REQUIRED');
  // Count actual top-level Node cases, including each literal parameter row;
  // a count of test(...) call sites misses the 46 source-observer cases.
  const ts = require('typescript');
  const toolingTree = ts.createSourceFile('tooling.test.mjs', readFileSync(path.join(repo, 'scripts/mobile/tooling.test.mjs'), 'utf8'),
    ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  assert.equal(toolingTree.parseDiagnostics.length, 0);
  const toolingTitles = []; let literalCases = 0, parameterCases = 0;
  function toolingCase(node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'test') {
      const title = node.arguments[0];
      if (ts.isStringLiteral(title)) { literalCases++; toolingTitles.push(title.text); }
      else {
        assert.ok(ts.isTemplateExpression(title) && title.templateSpans.length === 1, 'LITERAL_TOOLING_CASE_TITLE_REQUIRED');
        let loop = node.parent;
        while (loop && !ts.isForOfStatement(loop)) loop = loop.parent;
        assert.ok(loop && ts.isArrayLiteralExpression(loop.expression), 'FINITE_TOOLING_PARAMETER_ROWS_REQUIRED');
        const binding = loop.initializer.declarations[0].name;
        assert.ok(ts.isArrayBindingPattern(binding) && binding.elements[0].name.text === title.templateSpans[0].expression.text);
        for (const row of loop.expression.elements) {
          assert.ok(ts.isArrayLiteralExpression(row) && ts.isStringLiteral(row.elements[0]));
          toolingTitles.push(title.head.text + row.elements[0].text + title.templateSpans[0].literal.text); parameterCases++;
        }
      }
    }
    ts.forEachChild(node, toolingCase);
  }
  toolingCase(toolingTree);
  assert.deepEqual({literalCases, parameterCases, total:toolingTitles.length}, {literalCases:434, parameterCases:46, total:480});
  assert.equal(new Set(toolingTitles).size, 480, 'UNIQUE_COMPLETE_TOOLING_CASE_INVENTORY_REQUIRED');
  const harness = steps.find(step => step.name === 'Verify the native evidence harness');
  assert.equal(harness.run, `node --test ${expected.join(' ')}`);
  const fixturePreparation = steps.find(step => step.name === 'Verify isolated fixture preparation and gateway');
  assert.equal(fixturePreparation?.run, 'python3 scripts/mobile/local-fixture.test.py');
  const filesFixtureCommands = [
    ['Verify QA-only Android observer merged manifest projection', 'python3 scripts/mobile/android-observer-manifest.test.py'],
    ['Verify guarded local store packaging child transport', 'python3 scripts/mobile/store-packaging-host.test.py'],
    ['Verify deterministic private deepmerge package', 'python3 scripts/mobile/rebuild-deepmerge-compat.test.py'],
    ['Verify deterministic matcher and bundled installer packages', 'python3 scripts/mobile/rebuild-picomatch-compat.test.py'],
    ['Verify deterministic private glob default bundle', 'python3 scripts/mobile/rebuild-glob-default-bundle.test.py'],
    ['Verify isolated nonbillable V1 entitlement authority', 'python3 scripts/mobile/local-v1-entitlements.test.py'],
    ['Verify disabled-by-default synthetic V1 controls', 'python3 scripts/mobile/local-v1-controls.test.py'],
    ['Verify separate queue and account-request controls', 'python3 scripts/mobile/local-queue-privacy-controls.test.py'],
    ['Verify independent queue and account-request inventory', 'python3 scripts/mobile/queue-privacy.test.py'],
    ['Verify isolated native client extension controls', 'python3 scripts/mobile/local-client-extension-controls.test.py'],
    ['Verify native client extension fixture producer', 'python3 scripts/mobile/client-extension-fixture.test.py'],
    ['Verify independent native client extension inventory', 'python3 scripts/mobile/client-extensions.test.py'],
    ['Verify the scoped canonical in-app Inbox fixture worker', 'python3 scripts/mobile/local-v1-inbox.test.py'],
    ['Verify the independent complete V1 source inventory', 'python3 scripts/mobile/v1-workflows.test.py'],
    ['Verify synthetic iOS Files picker inputs', 'python3 scripts/mobile/prepare-ios-files-fixture.test.py'],
    ['Verify acknowledged iOS Files source admission', 'python3 scripts/mobile/admit-ios-file-source.test.py'],
    ['Verify synthetic Android Files picker inputs', 'python3 scripts/mobile/prepare-android-files-fixture.test.py'],
    ['Verify acknowledged Android Files source admission', 'python3 scripts/mobile/admit-android-file-source.test.py'],
  ];
  for (const [name, command] of filesFixtureCommands) {
    const matches = steps.filter(step => step.name === name);
    assert.equal(matches.length, 1, 'EXACT_FILES_FIXTURE_CI_STEP_REQUIRED');
    assert.equal(matches[0].run, command, 'FILES_FIXTURE_REGRESSION_CI_COMMAND_REQUIRED');
    assert.notEqual(matches[0]['continue-on-error'], true);
    assert.equal(matches[0].if, undefined, 'FILES_FIXTURE_CI_MUST_RUN_UNCONDITIONALLY');
    assert.ok(!matches[0]['working-directory'] || matches[0]['working-directory'] === '.', 'FILES_FIXTURE_CI_REPOSITORY_ROOT_REQUIRED');
    assert.ok(existsSync(path.join(repo, command.split(' ')[1])), 'FILES_FIXTURE_TEST_SOURCE_REQUIRED');
  }
  const audit = steps.findIndex(step => step.name === 'Enforce the unwaived high-severity dependency gate');
  assert.ok(audit >= 0);
  assert.equal(steps[audit].run, 'node ../../scripts/mobile/npm-tooling.mjs audit --audit-level=high');
  assert.notEqual(steps[audit]['continue-on-error'], true);
  for (const [, command] of filesFixtureCommands) {
    assert.ok(steps.findIndex(step => step.run === command) < audit, 'FILES_FIXTURE_REGRESSIONS_MUST_PRECEDE_PLATFORM_EXPORT_GATE');
  }
  for (const command of ['node ../../scripts/mobile/npm-tooling.mjs run export:android', 'node ../../scripts/mobile/npm-tooling.mjs run export:ios']) {
    const exporting = steps.findIndex(step => step.run === command);
    assert.ok(exporting > audit, 'DEPENDENCY_AUDIT_MUST_PRECEDE_PLATFORM_EXPORT');
  }
});

test('hash-bound local gateway inputs retain canonical LF checkout and stored Git bytes', () => {
  for (const relative of ['scripts/mobile/local-gateway.py', 'scripts/mobile/local-v1-controls.py', 'scripts/mobile/local-v1-inbox.py', 'scripts/mobile/local-v1-inbox.test.py',
    'scripts/mobile/local-queue-privacy-controls.py', 'scripts/mobile/local-queue-privacy-controls.test.py', 'scripts/mobile/queue-privacy.test.py']) {
    const attributes = execFileSync('git', ['check-attr', 'text', 'eol', '--', relative], { cwd: repo, encoding: 'utf8' });
    assert.equal(attributes, `${relative}: text: set\n${relative}: eol: lf\n`);
    const stored = execFileSync('git', ['show', `:${relative}`], { cwd: repo });
    const current = readFileSync(path.join(repo, relative));
    assert.equal(stored.includes(13), false, 'STORED_GATEWAY_CR_FORBIDDEN');
    assert.equal(current.includes(13), false, 'CHECKOUT_GATEWAY_CR_FORBIDDEN');
    assert.equal(stored.length > 0 && current.length > 0, true);
    assert.equal(digest(stored), digest(current), 'EXACT_STORED_GATEWAY_BYTES_REQUIRED');
  }
});

const legacyMobileSourceTriggers = [
  'package.json', 'package-lock.json', 'apps/mobile/**', 'apps/api/**', 'apps/web/**',
  'tests/e2e/support/**', 'tests/mobile-web-auth/**', 'scripts/mobile/**',
  'playwright.mobile-handoff.config.ts', 'tsconfig.e2e.json',
  '.github/workflows/mobile-source.yml', '.github/actions/node-trust/**',
];
const rootWebMobileSourceTriggers = [
  '.dockerignore', '.gcloudignore', 'docs/security/js-license-compliance-review-2026-10-12.md',
  'license-policy/reviewed-packages.json', 'license-policy/upstream/**',
  'tests/e2e/ram-2026-11-11-bugs.spec.ts', 'tests/fixtures/node-default-tls-probe.cjs',
  'tests/fixtures/undici-loopback-redirect-probe.cjs',
  'tests/fixtures/node-local-tls-certificates.cjs',
  'tests/e2e/ram-2026-10-22-drafting.prod.spec.ts',
  'tests/e2e/drafting-formats20261115.spec.ts',
  'tests/e2e/ram-2026-12-02-assistant-conversations.spec.ts',
  'tests/fixtures/statutes/structured-schedule-api.json',
  'tests/fixtures/contract-preview-probe.ts',
];
const pullRequestMobileSourceTriggers = [
  'package.json', 'package-lock.json', 'apps/mobile/**',
  'apps/api/Dockerfile',
  'apps/api/src/caseops_api/api/routes/matters.py',
  'apps/api/src/caseops_api/services/matters.py',
  'apps/web/Dockerfile', 'apps/web/package.json',
  'apps/web/next.config.*', 'apps/web/proxy.ts', 'apps/web/app/layout.tsx',
  // Read by apps/mobile/src/components/theme-parity.test.ts (web/app colour parity).
  'apps/web/app/globals.css',
  'apps/web/app/native/**', 'apps/web/app/.well-known/**', 'apps/web/app/sign-in/**',
  'apps/web/native-links/**', 'apps/web/lib/native-*', 'apps/web/lib/api/**',
  'apps/web/scripts/node-trust*.cjs',
  'tests/e2e/support/cost-controls.ts', 'tests/mobile-web-auth/**',
  'scripts/mobile/**', 'playwright.mobile-handoff.config.ts', 'tsconfig.e2e.json',
  'compose.mobile-local.yml', '.gitattributes', '.dockerignore', '.gcloudignore',
  '.github/workflows/mobile-source.yml', '.github/actions/node-trust/**',
];
const mobileSourceWorkflow = () => require('js-yaml').load(readFileSync(path.join(repo, '.github/workflows/mobile-source.yml'), 'utf8'));
function assertMobileSourceTriggers(workflow) {
  const pushExpected = [...legacyMobileSourceTriggers, ...rootWebMobileSourceTriggers].sort();
  assert.deepEqual([...workflow.on.push.paths].sort(), pushExpected, 'EXACT_MOBILE_SOURCE_TRIGGERS:push');
  const prExpected = [...pullRequestMobileSourceTriggers].sort();
  assert.deepEqual([...workflow.on.pull_request.paths].sort(), prExpected, 'EXACT_MOBILE_SOURCE_TRIGGERS:pull_request');
}

function mobileWebBuildInputs() {
  const copies = { api: new Set(), web: new Set() };
  for (const image of ['api', 'web']) {
    const source = readFileSync(path.join(repo, 'apps', image, 'Dockerfile'), 'utf8');
    for (const line of source.replace(/\\\r?\n/g, '').split(/\r?\n/)) {
      if (!line.startsWith('COPY ')) continue;
      const words = line.trim().split(/\s+/);
      if (words.some(word => word.startsWith('--from='))) continue;
      for (const value of words.slice(1, -1).filter(word => !word.startsWith('--'))) {
        assert.match(value, /^[A-Za-z0-9_.\/+-]+$/, 'LITERAL_ROOT_COPY_INPUT_REQUIRED');
        assert.ok(!value.split('/').includes('..'));
        copies[image].add((image === 'api' ? 'apps/api/' : '') + value.replace(/\/$/, ''));
      }
    }
    assert.ok(copies[image].size);
  }
  const pending = [], visited = new Set(), external = new Set(), web = path.join(repo, 'apps/web');
  function units(directory) {
    for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
      if (item.name.startsWith('.') || ['node_modules', 'coverage', 'test-results', 'playwright-report'].includes(item.name)) continue;
      const file = path.join(directory, item.name);
      if (item.isDirectory()) units(file);
      else if (/\.test\.tsx?$/.test(item.name)) pending.push(file);
    }
  }
  units(web);
  assert.ok(pending.length);
  while (pending.length) {
    const file = pending.pop();
    if (visited.has(file)) continue;
    visited.add(file); assert.ok(visited.size <= 10000, 'ROOT_UNIT_DEPENDENCY_BOUND');
    const source = readFileSync(file, 'utf8');
    const references = [...source.matchAll(/\b(?:from\s*|import\s*(?:\(\s*)?|require\s*\(\s*)["'](\.[^"']+)["']/g),
      ...source.matchAll(/\bnew\s+URL\(\s*["'](\.[^"']+)["']\s*,\s*import\.meta\.url\s*\)/g)];
    for (const match of references) {
      const base = path.resolve(path.dirname(file), match[1]);
      assert.ok(base.startsWith(repo + path.sep), 'ROOT_FIXTURE_REFERENCE_ESCAPES');
      const dependency = [base, ...['.ts', '.tsx', '.json'].map(suffix => base + suffix), path.join(base, 'index.ts'), path.join(base, 'index.tsx')]
        .find(candidate => existsSync(candidate) && fs.statSync(candidate).isFile());
      assert.ok(dependency, 'ROOT_FIXTURE_REFERENCE_REQUIRED:' + file + ':' + match[1]);
      if (dependency.startsWith(web + path.sep)) continue;
      const relative = path.relative(repo, dependency).split(path.sep).join('/'); external.add(relative);
      if (/\.(?:ts|tsx|js|mjs|cjs)$/.test(dependency)) pending.push(dependency);
    }
  }
  assert.deepEqual([...external].filter(input => !copies.web.has(input)).sort(), [], 'EVERY_EXTERNAL_UNIT_INPUT_REQUIRES_EXPLICIT_COPY');
  const bootstrap = readFileSync(path.join(repo, 'scripts/mobile/local-bootstrap.py'), 'utf8');
  for (const image of ['api', 'web']) {
    const body = bootstrap.match(new RegExp('^' + image.toUpperCase() + '_PATHS = \\[([\\s\\S]*?)\\]\\s*$', 'm'))?.[1];
    assert.ok(body && body.length <= 16384, 'LITERAL_NATIVE_FINGERPRINT_PATHS_REQUIRED');
    assert.equal(body.replace(/"[^"\r\n]+"/g, '').replace(/[\s,]/g, ''), '');
    const scopes = [...body.matchAll(/"([^"\r\n]+)"/g)].map(match => match[1]);
    const required = new Set([...copies[image], ...(image === 'web' ? ['.dockerignore', '.gcloudignore', ...external] : [])]);
    assert.deepEqual([...required].filter(input => !scopes.some(scope => input === scope || input.startsWith(scope + '/'))).sort(), [], 'NATIVE_IMAGE_FINGERPRINT_CLOSURE:' + image);
  }
  return new Set([...copies.api, ...copies.web, ...external, '.dockerignore', '.gcloudignore']);
}

function assertMobileBuildTriggerCoverage(workflow, inputs) {
  const { minimatch } = require('minimatch');
  // Pushes to main keep complete root Docker-COPY trigger closure.
  const missing = [...inputs].filter(input => {
    const probe = fs.statSync(path.join(repo, input)).isDirectory() ? input + '/__context_member__' : input;
    return !workflow.on.push.paths.some(pattern => minimatch(probe, pattern, { dot: true }));
  }).sort();
  assert.deepEqual(missing, [], 'ROOT_BUILD_TRIGGER_CLOSURE:push');
  // Pull requests narrow out unrelated apps/api/** and apps/web/** files while
  // still matching mobile, native web handoff, Dockerfiles, and root lockfiles.
  for (const unrelated of ['apps/api/src/caseops_api/api/routes/billing.py', 'apps/web/components/matters/MatterCard.tsx']) {
    assert.equal(
      workflow.on.pull_request.paths.some(pattern => minimatch(unrelated, pattern, { dot: true })),
      false,
      'UNRELATED_PR_PATH_MUST_NOT_TRIGGER_MOBILE:' + unrelated,
    );
  }
  for (const mobileRelevant of [
    'apps/mobile/src/App.tsx', 'apps/web/app/native/sign-in/NativeSignIn.tsx',
    'apps/web/app/globals.css',
    'apps/web/lib/native-authorization.ts', 'apps/web/lib/api/client.ts',
    'apps/api/Dockerfile',
    'apps/api/src/caseops_api/api/routes/matters.py',
    'apps/api/src/caseops_api/services/matters.py',
    'apps/web/Dockerfile', 'package-lock.json',
    '.github/workflows/mobile-source.yml',
  ]) {
    assert.equal(
      workflow.on.pull_request.paths.some(pattern => minimatch(mobileRelevant, pattern, { dot: true })),
      true,
      'MOBILE_PR_PATH_REQUIRED:' + mobileRelevant,
    );
  }
}

test('mobile source CI retains every legacy filter and only the finite root web additions', () => {
  assertMobileSourceTriggers(mobileSourceWorkflow());
});

test('mobile source CI covers every root COPY import filter and native fingerprint input', () => {
  assertMobileBuildTriggerCoverage(mobileSourceWorkflow(), mobileWebBuildInputs());
});

test('mobile source CI refuses each old or new trigger omission and broader tree admission', () => {
  const workflow = mobileSourceWorkflow(), inputs = mobileWebBuildInputs();
  assertMobileSourceTriggers(workflow); assertMobileBuildTriggerCoverage(workflow, inputs);
  for (const omitted of [...legacyMobileSourceTriggers, ...rootWebMobileSourceTriggers]) {
    const changed = structuredClone(workflow); changed.on.push.paths = changed.on.push.paths.filter(value => value !== omitted);
    assert.throws(() => assertMobileSourceTriggers(changed), /EXACT_MOBILE_SOURCE_TRIGGERS/, 'push:' + omitted);
    if (rootWebMobileSourceTriggers.includes(omitted))
      assert.throws(() => assertMobileBuildTriggerCoverage(changed, inputs), /ROOT_BUILD_TRIGGER_CLOSURE/, 'push:' + omitted);
  }
  for (const omitted of pullRequestMobileSourceTriggers) {
    const changed = structuredClone(workflow); changed.on.pull_request.paths = changed.on.pull_request.paths.filter(value => value !== omitted);
    assert.throws(() => assertMobileSourceTriggers(changed), /EXACT_MOBILE_SOURCE_TRIGGERS/, 'pull_request:' + omitted);
  }
  for (const broad of ['tests/**', 'tests/e2e/**', 'license-policy/**']) {
    for (const event of ['push', 'pull_request']) {
      const changed = structuredClone(workflow); changed.on[event].paths.push(broad);
      assert.throws(() => assertMobileSourceTriggers(changed), /EXACT_MOBILE_SOURCE_TRIGGERS/, event + ':' + broad);
    }
  }
  for (const broadPr of ['apps/api/**', 'apps/web/**']) {
    const changed = structuredClone(workflow); changed.on.pull_request.paths.push(broadPr);
    assert.throws(() => assertMobileSourceTriggers(changed), /EXACT_MOBILE_SOURCE_TRIGGERS/, 'pull_request:' + broadPr);
  }
});

test('mobile source CI installs the renderer browser and both locked dependency graphs', () => {
  const workflow = require('js-yaml').load(readFileSync(path.join(repo, '.github/workflows/mobile-source.yml'), 'utf8'));
  const steps = workflow.jobs.source.steps;
  const isRoot = (step) => !step['working-directory'] || step['working-directory'] === '.';
  const rootInstall = steps.findIndex(step => isRoot(step) && step.run === 'node scripts/mobile/npm-tooling.mjs ci --include=dev');
  const mobileInstall = steps.findIndex(step => step['working-directory'] === 'apps/mobile' && step.run === 'node ../../scripts/mobile/npm-tooling.mjs ci');
  const browserInstall = steps.findIndex(step => isRoot(step) && step.run === 'node scripts/mobile/npm-tooling.mjs --npx --no-install playwright install chromium');
  const typecheck = steps.findIndex(step => step['working-directory'] === 'apps/mobile' && step.run === 'node ../../scripts/mobile/npm-tooling.mjs run typecheck');
  const tests = steps.findIndex(step => step['working-directory'] === 'apps/mobile' && step.run === 'node ../../scripts/mobile/npm-tooling.mjs test');
  assert.ok(rootInstall >= 0 && mobileInstall >= 0 && browserInstall >= 0);
  assert.ok(rootInstall < typecheck && mobileInstall < typecheck);
  assert.ok(rootInstall < browserInstall && browserInstall < tests);
  const nodeSetup = steps.find(step => step.uses === 'actions/setup-node@v4');
  assert.equal(nodeSetup.with['node-version'], '24.22.3', 'NATIVE_WRAPPER_RUNTIME_MUST_MATCH_SOURCE_CI');
  assert.deepEqual(nodeSetup.with['cache-dependency-path'].trim().split(/\s+/).sort(),
    ['apps/mobile/package-lock.json', 'package-lock.json']);
  for (const dependency of ['package.json', 'package-lock.json', 'apps/web/**', 'tests/e2e/support/**', 'playwright.mobile-handoff.config.ts', 'tsconfig.e2e.json'])
    assert.ok(workflow.on.push.paths.includes(dependency), `NATIVE_SHARED_INPUT_TRIGGER_REQUIRED:push:${dependency}`);
  for (const dependency of ['package.json', 'package-lock.json', 'apps/web/app/native/**', 'apps/web/lib/api/**', 'tests/e2e/support/cost-controls.ts', 'playwright.mobile-handoff.config.ts', 'tsconfig.e2e.json'])
    assert.ok(workflow.on.pull_request.paths.includes(dependency), `NATIVE_SHARED_INPUT_TRIGGER_REQUIRED:pull_request:${dependency}`);
  assert.deepEqual(workflow.jobs['browser-handoff'].env, {
    NPM_CONFIG_UPDATE_NOTIFIER: 'false',
    NEXT_PUBLIC_API_BASE_URL: 'http://127.0.0.1:8000',
    NEXT_PUBLIC_CASEOPS_LOCAL_ACCEPTANCE: '1',
    NEXT_PUBLIC_APP_URL: 'https://127.0.0.1:3443',
  }, 'BUILT_BROWSER_MOCKS_REQUIRE_EXPLICIT_ISOLATED_POLICY_WITHOUT_PRODUCTION_CONFIG');
  const mainCI = require('js-yaml').load(readFileSync(path.join(repo, '.github/workflows/ci.yml'), 'utf8'));
  const canonicalRuntime = mainCI.jobs['e2e-projects'].steps.find(step => step.name === 'Verify Playwright Chromium runtime');
  assert.ok(canonicalRuntime && canonicalRuntime.run.includes('await chromium.launch({ headless: true })'));
  for (const job of ['source', 'browser-handoff']) {
    const steps = workflow.jobs[job].steps;
    const chromium = steps.findIndex(step => step.run === 'node scripts/mobile/npm-tooling.mjs --npx --no-install playwright install chromium');
    const runtime = steps.findIndex(step => step.name === canonicalRuntime.name);
    assert.ok(chromium >= 0 && runtime === chromium + 1, 'NATIVE_BROWSER_RUNTIME_REQUIRED_AFTER_DOWNLOAD');
    assert.deepEqual(steps[runtime], canonicalRuntime, 'EXACT_CANONICAL_BROWSER_RUNTIME_CHECK_REQUIRED');
    assert.equal(workflow.jobs[job]['runs-on'], mainCI.jobs['e2e-projects']['runs-on']);
    assert.ok(!steps.some(step => /install-deps|--with-deps|apt-get|apt-mirrors/.test(step.run ?? '')));
    for (const step of steps) assert.notEqual(step['continue-on-error'], true);
    assert.ok(!Object.hasOwn(workflow.jobs[job].env, 'PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS'));
  }
  for (const jobId of ['dependency-closure', 'installed-regressions']) {
    const dependencySteps = workflow.jobs[jobId].steps;
    const protectedArchive = dependencySteps.findIndex(step => step.name === 'Protect the exact pinned public npm archive on Windows');
    const dependencyInstall = dependencySteps.findIndex(step => step.run === 'node ../../scripts/mobile/npm-tooling.mjs ci --no-audit --no-fund');
    assert.ok(protectedArchive >= 0 && protectedArchive < dependencyInstall);
    const protection = dependencySteps[protectedArchive];
    assert.equal(protection.if, "runner.os == 'Windows'");
    assert.equal(protection.shell, 'powershell');
    assert.ok(protection.run.includes('[IO.FileShare]::Read'));
    assert.ok(protection.run.includes('$stream.SetAccessControl($acl)'));
    assert.ok(protection.run.includes('$stream.GetAccessControl().AreAccessRulesProtected'));
    assert.ok(!protection.run.includes('[IO.File]::SetAccessControl'));
    assert.ok(protection.run.includes('$acl.SetAccessRuleProtection($true, $false)'));
    assert.ok(protection.run.includes("@($identity.User.Value, 'S-1-5-18', 'S-1-5-32-544')"));
    assert.ok(protection.run.includes("'45979ce958f9a33bd52841f362f2bf202216fa8697448ebe40a80bc49abe5ed3'"));
    assert.equal(protection.run.match(/\$hash\.ComputeHash\(\$stream\)/g)?.length, 2);
    assert.ok(protection.run.includes('finally { $hash.Dispose(); $stream.Dispose() }'));
  }
});

const resourceDump = `Package name=ai.caseops.mobile.dev.localacceptance id=7f
  type raw id=10 entryCount=1
    resource 0x7f100000 raw/caseops_local_acceptance_ca
      () (file) res/Ap.pem
  type xml id=14 entryCount=1
    resource 0x7f140000 xml/caseops_local_acceptance_network
      () (file) res/RM.xml type=XML
`;
const manifestDump = `N: android=http://schemas.android.com/apk/res/android (line=2)
  E: manifest (line=2)
    A: package="ai.caseops.mobile.dev.localacceptance" (Raw: "ai.caseops.mobile.dev.localacceptance")
      E: application (line=3)
        A: http://schemas.android.com/apk/res/android:allowBackup(0x01010280)=false
        A: http://schemas.android.com/apk/res/android:usesCleartextTraffic(0x010104ec)=false
        A: http://schemas.android.com/apk/res/android:networkSecurityConfig(0x01010527)=@0x7f140000
`;
const networkDump = `E: network-security-config (line=2)
    E: base-config (line=3)
      A: cleartextTrafficPermitted=false
        E: trust-anchors (line=4)
            E: certificates (line=4)
              A: src="system" (Raw: "system")
    E: domain-config (line=7)
      A: cleartextTrafficPermitted=false
        E: domain (line=8)
          A: includeSubdomains=false
            T: 'localhost'
        E: domain (line=9)
          A: includeSubdomains=false
            T: 'ip6-localhost'
        E: domain (line=10)
          A: includeSubdomains=false
            T: '127.0.0.1'
        E: domain (line=11)
          A: includeSubdomains=false
            T: '[::1]'
        E: trust-anchors (line=12)
            E: certificates (line=12)
              A: src="system" (Raw: "system")
    E: domain-config (line=14)
      A: cleartextTrafficPermitted=false
        E: domain (line=15)
          A: includeSubdomains=false
            T: '10.0.2.2'
        E: trust-anchors (line=16)
            E: certificates (line=16)
              A: src=@0x7f100000
`;
const zipInventory = [
  { name: 'AndroidManifest.xml', length: 1000 },
  { name: 'assets/index.android.bundle', length: 2000 },
  { name: 'assets/app.config', length: 1000 },
  { name: 'res/Ap.pem', length: Buffer.byteLength(certificate) },
  { name: 'res/RM.xml', length: 1000 },
];

test('optimized APK names resolve through SDK identities and compiled manifest/XML pointers', async () => {
  const build = await import('./build-acceptance.mjs');
  const resources = build.resolveAndroidAcceptanceResources(resourceDump);
  assert.deepEqual(resources.ca, { id: '0x7f100000', path: 'res/Ap.pem' });
  assert.deepEqual(resources.network, { id: '0x7f140000', path: 'res/RM.xml' });
  build.verifyAndroidCompiledSecurity(resources, manifestDump, networkDump, ['10.0.2.2']);
  assert.equal(build.verifyAndroidZipEvidence(resources, zipInventory, Buffer.from(certificate), digest(certificate)).publicCaSha256, digest(certificate));
  const renamed = resourceDump.replaceAll('res/Ap.pem', 'res/Another.pem').replaceAll('res/RM.xml', 'res/Another.xml')
    .replaceAll('0x7f100000', '0x7f210005').replaceAll('0x7f140000', '0x7f220007');
  const dynamic = build.resolveAndroidAcceptanceResources(renamed);
  build.verifyAndroidCompiledSecurity(dynamic, manifestDump.replaceAll('0x7f140000', '0x7f220007'),
    networkDump.replaceAll('0x7f100000', '0x7f210005'), ['10.0.2.2']);
});

for (const [label, altered] of [
  ['missing', resourceDump.replace('raw/caseops_local_acceptance_ca', 'raw/not_the_ca')],
  ['duplicate name', resourceDump + '    resource 0x7f100008 raw/caseops_local_acceptance_ca\n      () (file) res/other.pem\n'],
  ['duplicate ID', resourceDump + '    resource 0x7f100000 raw/other\n      () (file) res/other.pem\n'],
  ['qualified alternate', resourceDump.replace('() (file) res/Ap.pem', '() (file) res/Ap.pem\n      (v37) (file) res/other.pem')],
  ['traversal', resourceDump.replace('res/Ap.pem', 'res/../outside.pem')],
  ['absolute', resourceDump.replace('res/Ap.pem', '/res/Ap.pem')],
  ['backslash', resourceDump.replace('res/Ap.pem', 'res\\Ap.pem')],
  ['misleading suffix', resourceDump.replace('raw/caseops_local_acceptance_ca', 'raw/caseops_local_acceptance_ca_fake')],
  ['shared ZIP path', resourceDump.replace('res/RM.xml', 'res/Ap.pem')],
  ['malformed extra header', resourceDump + '    resource invalid raw/caseops_local_acceptance_ca\n'],
]) {
  test(`SDK resource lookup rejects ${label}`, async () => {
    const { resolveAndroidAcceptanceResources } = await import('./build-acceptance.mjs');
    assert.throws(() => resolveAndroidAcceptanceResources(altered), /RESOURCE|ZIP/);
  });
}

test('APK ZIP verification rejects missing/duplicate entries, traversal and wrong CA bytes or source hash', async () => {
  const build = await import('./build-acceptance.mjs');
  const resources = build.resolveAndroidAcceptanceResources(resourceDump);
  for (const inventory of [zipInventory.slice(0, -1), [...zipInventory, zipInventory[3]],
    [...zipInventory, { name: 'res/../evil', length: 1 }],
    [...zipInventory, { name: '/absolute', length: 1 }],
    [...zipInventory, { name: 'res\\evil', length: 1 }],
    zipInventory.map((entry) => entry.name === 'res/Ap.pem' ? { ...entry, length: 16385 } : entry)]) {
    assert.throws(() => build.verifyAndroidZipEvidence(resources, inventory, Buffer.from(certificate), digest(certificate)), /ZIP|APK/);
  }
  assert.throws(() => build.verifyAndroidZipEvidence(resources, zipInventory, Buffer.from(certificate), '0'.repeat(64)), /CA_HASH_MISMATCH/);
  assert.throws(() => build.verifyAndroidZipEvidence(resources, zipInventory, Buffer.from(certificate.replace('CERTIFICATE', 'NOT_CERTIFICATE')), digest(certificate)), /CA_HASH_MISMATCH/);
});

for (const [label, manifest, network] of [
  ['wrong manifest pointer', manifestDump.replace('@0x7f140000', '@0x7f140001'), networkDump],
  ['wrong CA pointer', manifestDump, networkDump.replace('@0x7f100000', '@0x7f100001')],
  ['duplicate manifest pointer', manifestDump + '        A: http://schemas.android.com/apk/res/android:networkSecurityConfig(0x01010527)=@0x7f140000\n', networkDump],
  ['cleartext', manifestDump, networkDump.replace('cleartextTrafficPermitted=false', 'cleartextTrafficPermitted=true')],
  ['user CA substitute', manifestDump, networkDump.replace('src=@0x7f100000', 'src="user" (Raw: "user")')],
  ['foreign CA host', manifestDump, networkDump.replace("T: '10.0.2.2'", "T: 'caseops.ai'")],
  ['wildcard host', manifestDump, networkDump.replace('includeSubdomains=false', 'includeSubdomains=true')],
  ['backup', manifestDump.replace('allowBackup(0x01010280)=false', 'allowBackup(0x01010280)=true'), networkDump],
  ['debuggable', manifestDump + '        A: http://schemas.android.com/apk/res/android:debuggable(0x0101000f)=true\n', networkDump],
  ['fake named CA string', manifestDump, networkDump.replace('src=@0x7f100000', 'src="@raw/caseops_local_acceptance_ca" (Raw: "@raw/caseops_local_acceptance_ca")')],
  ['wrong framework attribute ID', manifestDump.replace('networkSecurityConfig(0x01010527)', 'networkSecurityConfig(0x01010001)'), networkDump],
  ['extra trust source', manifestDump, networkDump + '            E: certificates (line=18)\n              A: src="system" (Raw: "system")\n'],
]) {
  test(`compiled security verification rejects ${label}`, async () => {
    const build = await import('./build-acceptance.mjs');
    assert.throws(() => build.verifyAndroidCompiledSecurity(build.resolveAndroidAcceptanceResources(resourceDump), manifest, network, ['10.0.2.2']),
      /SDK_XML|COMPILED|MANIFEST|NETWORK|BASE|SUBDOMAIN|TRUST|DOMAIN|CERTIFICATE|FRAMEWORK/);
  });
}

test('SDK resource and XML parsers enforce byte, line and structural bounds', async () => {
  const build = await import('./build-acceptance.mjs');
  assert.throws(() => build.resolveAndroidAcceptanceResources('x'.repeat(16 * 1024 * 1024 + 1)), /SDK_DUMP_SIZE_BOUND/);
  assert.throws(() => build.resolveAndroidAcceptanceResources('x'.repeat(8193)), /SDK_DUMP_LINE_BOUND/);
  assert.throws(() => build.verifyAndroidCompiledSecurity(build.resolveAndroidAcceptanceResources(resourceDump),
    manifestDump, networkDump + 'E: network-security-config (line=100)\n', ['10.0.2.2']), /ONE_COMPILED_XML_ROOT_REQUIRED/);
});

test('Windows native staging is short, outside sources, module-isolated and part of build evidence', () => {
  const init = readFileSync(path.join(repo,'scripts/mobile/windows-native-paths.gradle'),'utf8');
  assert.match(init, /gradle\.beforeProject/);
  assert.match(init, /components\.finalizeDsl/);
  assert.match(init, /dsl\.externalNativeBuild\.cmake\.buildStagingDirectory = staging\.resolve\(module\)/);
  assert.match(init, /!staging\.startsWith\(owned\)/);
  assert.match(init, /substring\(0, 12\)/);
  assert.doesNotMatch(init, /delete\(|deleteDir|exec\(|debuggable|cleartext|LongPathsEnabled/);
  const wrapper=readFileSync(path.join(repo,'scripts/mobile/build-android-local-acceptance.ps1'),'utf8');
  assert.match(wrapper, /'--init-script', \(Join-Path \$PSScriptRoot 'windows-native-paths\.gradle'\)/);
  const snapshot=readFileSync(path.join(repo,'scripts/mobile/source-snapshot.mjs'),'utf8');
  for (const file of ['windows-native-paths.gradle','build-android-local-acceptance.ps1','build-ios-simulator-acceptance.sh']) assert.ok(snapshot.includes(file));
});

function fixture(t) {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'caseops-build-config-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'public-ca.pem');
  writeFileSync(file, certificate);
  return { dir, file, env: {
    CASEOPS_MOBILE_BUILD_PROFILE: plugin.ANDROID_PROFILE,
    CASEOPS_MOBILE_AUTOMATED_TEST: '1', CASEOPS_MOBILE_RELEASE_SHA: sha,
    CASEOPS_MOBILE_ANDROID_CA_FILE: file, CASEOPS_MOBILE_ANDROID_CA_SHA256: digest(certificate),
    EXPO_PUBLIC_API_ORIGIN: 'https://10.0.2.2:8443', EXPO_PUBLIC_WEB_ORIGIN: 'https://10.0.2.2:3443',
  } };
}

function cleanEnv(extra = {}) {
  return { ...Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    !/^(CASEOPS_MOBILE_|CASEOPS_NATIVE_LINK_|CASEOPS_STORE_|EXPO_PUBLIC_|__EXPO_CONFIG_MODE$|EX_UPDATES_NATIVE_DEBUG$|SKIP_BUNDLING$)/.test(key))),
  EXPO_NO_DOTENV: '1', ...extra };
}
function expoConfig(env = {}, type = 'public') {
  return JSON.parse(execFileSync(process.execPath, ['./node_modules/expo/bin/cli', 'config', '--type', type, '--json'], {
    cwd: app, env: cleanEnv(env), encoding: 'utf8', timeout: 30000,
  }));
}
function withEnv(env, action) {
  const prior = process.env;
  process.env = cleanEnv(env);
  return Promise.resolve().then(action).finally(() => { process.env = prior; });
}

test('default Expo config retains production origins, native IDs and no QA trust metadata', () => {
  const config = expoConfig();
  assert.equal(config.android.package, 'ai.caseops.mobile.dev');
  assert.equal(config.ios.bundleIdentifier, 'ai.caseops.mobile.dev');
  assert.equal(config.extra.apiOrigin, 'https://api.caseops.ai');
  assert.equal(config.extra.webOrigin, 'https://caseops.ai');
  assert.equal(config.extra.automatedTest, false);
  assert.equal(config.updates.enabled, false);
  assert.deepEqual(config.extra.nativeLinkPolicy, { mode: 'disabled' });
  assert.equal(config.extra.privacyPolicy, undefined);
  assert.equal(config.ios.infoPlist.NSAppTransportSecurity, undefined);
  assert.equal(config.android.networkSecurityConfig, undefined);
  assert.doesNotMatch(JSON.stringify(config), /BEGIN CERTIFICATE|public-ca\.pem|fingerprint256/);
});

test('Expo uses the public sign-in origin with the production API and preserves isolated single-origin overrides', () => {
  const production = expoConfig({ EXPO_PUBLIC_API_ORIGIN: 'https://api.caseops.ai' });
  assert.equal(production.extra.apiOrigin, 'https://api.caseops.ai');
  assert.equal(production.extra.webOrigin, 'https://caseops.ai');

  const isolated = expoConfig({ EXPO_PUBLIC_API_ORIGIN: 'https://localhost:8443' });
  assert.equal(isolated.extra.apiOrigin, 'https://localhost:8443');
  assert.equal(isolated.extra.webOrigin, 'https://localhost:8443');
});

function publicLinkFixture(t, syntheticDataOnly = true, { ios = true } = {}) {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'caseops-native-links-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const config = { schemaVersion: 1, kind: 'caseops-native-links', syntheticDataOnly,
    redirectUri: syntheticDataOnly ? 'https://native.invalid/native/oauth/callback' : 'https://native.caseops.ai/native/oauth/callback',
    ...(ios ? { ios: { bundleIdentifier: 'ai.caseops.mobile', applicationIdentifierPrefix: 'X9Y8Z7W6V5' } } : {}),
    android: { packageName: 'ai.caseops.mobile', signingCertificateSha256: [digest('public synthetic signing certificate test bytes')] } };
  const file = path.join(dir, 'links.json'), bytes = JSON.stringify(config) + '\n'; writeFileSync(file, bytes);
  const identities = { iosBundleIdentifier: config.ios ? config.ios.bundleIdentifier : null, androidPackageName: config.android.packageName };
  const baseline = { schemaVersion: 1, kind: 'caseops-declared-store-build-baseline', syntheticDataOnly, identities,
    marketingVersion: '0.0.0', iosBuildNumber: '0', androidVersionCode: 0, scope: 'operator-declared-not-store-verified' };
  const baselineFile = path.join(dir, 'declared-baseline.json'), baselineBytes = JSON.stringify(baseline) + '\n';
  writeFileSync(baselineFile, baselineBytes);
  const store = { schemaVersion: 1, kind: 'caseops-store-build', syntheticDataOnly, nativeLinkConfigSha256: digest(bytes), identities,
    version: '1.0.0', iosBuildNumber: '1', androidVersionCode: 1, baseline: { path: baselineFile, sha256: digest(baselineBytes) } };
  const storeFile = path.join(dir, 'store-build.json'), storeBytes = JSON.stringify(store) + '\n'; writeFileSync(storeFile, storeBytes);
  const policyFile = path.join(dir, 'privacy-policy.json');
  const policyBytes = JSON.stringify({ schemaVersion: 1, kind: 'caseops-mobile-privacy-policy', nativeLinkConfigSha256: digest(bytes),
    url: new URL(config.redirectUri).origin + '/privacy-policy', version: 'synthetic-policy-v1' }) + '\n';
  writeFileSync(policyFile, policyBytes);
  return { dir, file, config, bytes, env: { CASEOPS_NATIVE_LINK_CONFIG_FILE: file, CASEOPS_NATIVE_LINK_CONFIG_SHA256: digest(bytes),
    CASEOPS_STORE_BUILD_FILE: storeFile, CASEOPS_STORE_BUILD_SHA256: digest(storeBytes), EXPO_PUBLIC_WEB_ORIGIN: new URL(config.redirectUri).origin,
    CASEOPS_MOBILE_PRIVACY_POLICY_FILE: policyFile, CASEOPS_MOBILE_PRIVACY_POLICY_SHA256: digest(policyBytes) } };
}
test('production Expo configuration refuses absent, partial, tampered and synthetic public link inputs', t => {
  assert.throws(() => expoConfig({ NODE_ENV: 'production', __EXPO_CONFIG_MODE: 'production' }), /IMMUTABLE_NATIVE_LINK_CONFIG_REQUIRED/);
  const f = publicLinkFixture(t);
  assert.throws(() => readNativeLinkConfig(f.env), /SYNTHETIC_NATIVE_LINK_CONFIG_FORBIDDEN/);
  assert.throws(() => readNativeLinkConfig({ CASEOPS_NATIVE_LINK_CONFIG_FILE: f.file }), /IMMUTABLE_NATIVE_LINK_CONFIG_REQUIRED/);
  writeFileSync(f.file, f.bytes + ' ');
  assert.throws(() => readNativeLinkConfig(f.env, { allowSynthetic: true }), /HASH_MISMATCH/);
});
test('complete immutable structural config projects exactly matching mobile, web, API and association identities without enabling auth', t => {
  const f = publicLinkFixture(t, false), loaded = readNativeLinkConfig(f.env);
  const config = expoConfig({ ...f.env, NODE_ENV: 'production' }), p = loaded.projections;
  assert.equal(config.version, '1.0.0'); assert.equal(config.ios.buildNumber, '1'); assert.equal(config.android.versionCode, 1);
  assert.equal(config.scheme, undefined);
  assert.equal(config.ios.bundleIdentifier, f.config.ios.bundleIdentifier);
  assert.deepEqual(config.ios.associatedDomains, ['applinks:native.caseops.ai']);
  assert.deepEqual(config.android.intentFilters, p.mobile.android.intentFilters);
  assert.equal(config.android.package, f.config.android.packageName);
  assert.deepEqual(config.extra.nativeLinkPolicy, p.policy);
  assert.deepEqual(JSON.parse(p.apiEnvironment.CASEOPS_NATIVE_REDIRECT_URIS), [config.extra.nativeLinkPolicy.redirectUri]);
  assert.deepEqual(Object.keys(p.apiEnvironment), ['CASEOPS_NATIVE_REDIRECT_URIS']);
  assert.deepEqual(p.appleAppSiteAssociation.applinks.details[0].appIDs, ['X9Y8Z7W6V5.ai.caseops.mobile']);
  assert.deepEqual(p.appleAppSiteAssociation.applinks.details[0].components,
    [{ '/': '/native/oauth/callback' }, { '/': '/native/open/*' }, { '/': '/app' }, { '/': '/app/*' }]);
  assert.deepEqual(config.android.intentFilters[0].data,
    [{ scheme: 'https', host: 'native.caseops.ai', path: '/native/oauth/callback' },
      { scheme: 'https', host: 'native.caseops.ai', pathPrefix: '/native/open/' },
      { scheme: 'https', host: 'native.caseops.ai', path: '/app' },
      { scheme: 'https', host: 'native.caseops.ai', pathPrefix: '/app/' }]);
  assert.equal(p.assetlinks[0].target.package_name, config.android.package);
  assert.deepEqual(p.assetlinks[0].target.sha256_cert_fingerprints, [f.config.android.signingCertificateSha256[0].toUpperCase().match(/../g).join(':')]);
  assert.equal(config.extra.nativeLinkPolicy.configSha256, digest(f.bytes));
  assert.deepEqual(config.extra.privacyPolicy, { url: 'https://native.caseops.ai/privacy-policy', version: 'synthetic-policy-v1', sha256: f.env.CASEOPS_MOBILE_PRIVACY_POLICY_SHA256 });
});
test('Android-only production link input projects Android, publishes no AASA and refuses an iOS native project', t => {
  const f = publicLinkFixture(t, false, { ios: false }), loaded = readNativeLinkConfig(f.env), p = loaded.projections;
  assert.equal(p.mobile.ios, null); assert.equal(p.appleAppSiteAssociation, null);
  assert.equal(p.assetlinks[0].target.package_name, 'ai.caseops.mobile');
  const config = expoConfig({ ...f.env, NODE_ENV: 'production' });
  assert.equal(config.android.package, 'ai.caseops.mobile');
  assert.deepEqual(config.android.intentFilters, p.mobile.android.intentFilters);
  assert.deepEqual(config.extra.nativeLinkPolicy, p.policy);
  assert.equal(config.ios.associatedDomains, undefined);
  const ios = spawnSync(process.execPath, ['./node_modules/expo/bin/cli', 'config', '--type', 'introspect', '--json'], {
    cwd: app, env: cleanEnv({ ...f.env, NODE_ENV: 'production' }), encoding: 'utf8', timeout: 60000 });
  assert.notEqual(ios.status, 0); assert.match(ios.stderr + ios.stdout, /IOS_NATIVE_LINK_CONFIG_REQUIRED/);
  // The iOS section stays exact when present: partial or unknown iOS keys are refused.
  for (const value of [{}, { bundleIdentifier: 'ai.caseops.mobile' }, null])
    assert.throws(() => linkPolicy.validateNativeLinkConfig({ ...f.config, ios: value }), /EXACT_IOS_APPLICATION_ID_REQUIRED|NATIVE_LINK_CONFIG_SCHEMA_REQUIRED/);
});
test('production policy rejects reserved endpoints, scheme downgrade, QA identities and malformed or unknown fields', t => {
  const f = publicLinkFixture(t, false);
  for (const redirectUri of ['caseops://oauth/callback', 'http://native.caseops.ai/native/oauth/callback', 'https://native.invalid/native/oauth/callback', 'https://example.com/native/oauth/callback', 'https://native.caseops.ai/native/oauth/callback/extra', 'https://native.caseops.ai:8443/native/oauth/callback', 'https://native.caseops.ai/native/oauth/callback?x=1'])
    assert.throws(() => linkPolicy.validateNativeLinkConfig({ ...f.config, redirectUri }));
  assert.throws(() => linkPolicy.validateNativeLinkConfig({ ...f.config, arbitrary: true }));
  assert.throws(() => linkPolicy.validateNativeLinkConfig({ ...f.config, ios: { ...f.config.ios, bundleIdentifier: 'ai.caseops.mobile.dev' } }));
  assert.throws(() => linkPolicy.validateNativeLinkConfig({ ...f.config, ios: { ...f.config.ios, applicationIdentifierPrefix: 1234567890 } }));
  assert.throws(() => linkPolicy.validateNativeLinkConfig({ ...f.config, android: { ...f.config.android, signingCertificateSha256: ['a'.repeat(64)] } }));
});
test('production and store config refuse absent or partial privacy-policy references', t => {
  const f = publicLinkFixture(t, false), env = { ...f.env, NODE_ENV: 'production' };
  delete env.CASEOPS_MOBILE_PRIVACY_POLICY_FILE; delete env.CASEOPS_MOBILE_PRIVACY_POLICY_SHA256;
  assert.throws(() => expoConfig(env), /IMMUTABLE_PRIVACY_POLICY_REFERENCE_REQUIRED/);
  assert.throws(() => expoConfig({ ...env, CASEOPS_MOBILE_PRIVACY_POLICY_FILE: path.join(f.dir, 'privacy-policy.json') }), /IMMUTABLE_PRIVACY_POLICY_REFERENCE_REQUIRED/);
});
test('production privacy-policy config refuses changed bytes and a different configured web origin', t => {
  const f = publicLinkFixture(t, false);
  assert.throws(() => expoConfig({ ...f.env, NODE_ENV: 'production', EXPO_PUBLIC_WEB_ORIGIN: 'https://foreign.contract-fixture.org' }), /EXACT_APPROVED_PRIVACY_POLICY_REQUIRED/);
  writeFileSync(f.env.CASEOPS_MOBILE_PRIVACY_POLICY_FILE, 'PRIVATE_SYNTHETIC_INVALID_POLICY');
  assert.throws(() => expoConfig({ ...f.env, NODE_ENV: 'production' }), /PRIVACY_POLICY_HASH_MISMATCH/);
});
test('native public config is read and hashed from the opened descriptor, with no parse-error content reflection', t => {
  const f = publicLinkFixture(t), fs = require('node:fs');
  const original = { openSync: fs.openSync, readSync: fs.readSync, readFileSync: fs.readFileSync };
  let descriptor, opens = 0, descriptorReads = 0, bytesRead = 0;
  try {
    fs.openSync = function(file, ...args) {
      const fd = original.openSync.call(this, file, ...args);
      if (file === f.file) { descriptor = fd; opens++; }
      return fd;
    };
    fs.readSync = function(fd, ...args) {
      assert.equal(fd, descriptor, 'PUBLIC_CONFIG_MUST_READ_ITS_OPENED_DESCRIPTOR');
      if (!descriptorReads++) writeFileSync(f.file + '.replacement', '{}');
      const count = original.readSync.call(this, fd, ...args); bytesRead += count; return count;
    };
    fs.readFileSync = function(file, ...args) {
      assert.notEqual(file, f.file, 'PUBLIC_CONFIG_MUST_NOT_REOPEN_ITS_PATH');
      return original.readFileSync.call(this, file, ...args);
    };
    const loaded = readNativeLinkConfig(f.env, { allowSynthetic: true });
    assert.equal(opens, 1); assert.ok(descriptorReads > 0);
    assert.equal(bytesRead, Buffer.byteLength(f.bytes)); assert.equal(loaded.bytes.toString(), f.bytes);
  } finally { Object.assign(fs, original); }
  const malformed = 'PRIVATE_INVALID_INPUT_NOT_FOR_ERROR_MESSAGES'; writeFileSync(f.file, malformed);
  assert.throws(() => readNativeLinkConfig({ ...f.env, CASEOPS_NATIVE_LINK_CONFIG_SHA256: digest(malformed) }, { allowSynthetic: true }), error => {
    assert.equal(error.message, 'NATIVE_LINK_CONFIG_JSON_REQUIRED'); assert.ok(!error.message.includes(malformed)); return true;
  });
  const output = path.join(f.dir, 'malformed-output');
  const refused = spawnSync(process.execPath, [path.join(repo, 'scripts/mobile/prepare-native-links.mjs'),
    '--config', f.file, '--sha256', digest(malformed), '--output', output, '--synthetic'], {
    cwd: repo, encoding: 'utf8', timeout: 10000,
  });
  assert.equal(refused.status, 1);
  assert.equal(refused.stdout, '');
  assert.equal(refused.stderr.trim(), 'NATIVE_LINK_CONFIG_JSON_REQUIRED');
  assert.ok(!refused.stderr.includes(malformed));
  assert.equal(existsSync(output), false);
});
test('actual offline generator emits deterministic hash-bound public projections only into a fresh directory, preserves earlier snapshots', async t => {
  const { prepareNativeLinks } = await import('./prepare-native-links.mjs');
  const f = publicLinkFixture(t), first = path.join(f.dir, 'first'), second = path.join(f.dir, 'second');
  assert.throws(() => prepareNativeLinks({ file: f.file, sha256: digest(f.bytes), output: first }), /SYNTHETIC/);
  const a = prepareNativeLinks({ file: f.file, sha256: digest(f.bytes), output: first, synthetic: true });
  prepareNativeLinks({ file: f.file, sha256: digest(f.bytes), output: second, synthetic: true });
  for (const file of ['config-evidence.json', 'projections.json', 'apple-app-site-association', 'assetlinks.json', 'api-environment.json'])
    assert.deepEqual(readFileSync(path.join(first, file)), readFileSync(path.join(second, file)));
  assert.equal(a.productionEnabled, false); assert.equal(a.platformAssociationVerified, false);
  writeFileSync(f.file, '{}\n');
  assert.equal(readFileSync(a.configEvidence.path, 'utf8'), f.bytes);
  assert.throws(() => readNativeLinkConfig(f.env, { allowSynthetic: true }), /HASH_MISMATCH/);
  assert.throws(() => prepareNativeLinks({ file: a.configEvidence.path, sha256: a.configEvidence.sha256, output: first, synthetic: true }), /NEW_ABSOLUTE/);
});
test('native link runtime/generator imports are in the actual source snapshot and existing web builder closure', () => {
  const snapshot = readFileSync(path.join(repo, 'scripts/mobile/source-snapshot.mjs'), 'utf8');
  for (const file of ['apps/web/lib/native-link-policy.cjs', 'apps/web/lib/native-link-policy.d.cts', 'apps/web/lib/native-link-config.cjs', 'apps/web/lib/native-link-config.d.cts', 'scripts/mobile/prepare-native-links.mjs']) assert.ok(snapshot.includes(file));
  assert.match(readFileSync(path.join(repo, 'apps/web/Dockerfile'), 'utf8'), /COPY apps\/web \.\//);
  const metro = require(path.join(app, 'metro.config.js'));
  assert.ok(metro.watchFolders.includes(path.join(repo, 'apps/web/lib')), 'SHARED_PUBLIC_RUNTIME_POLICY_MUST_BE_VISIBLE_TO_METRO');
  assert.doesNotMatch(readFileSync(path.join(app, 'src/auth/handoff.ts'), 'utf8'), /native-link-config\.cjs|node:fs|node:crypto/);
});
test('actual source fingerprint and dirty fence include shared callback policy changes', t => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'caseops-link-snapshot-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(path.join(dir, 'apps/mobile'), { recursive: true });
  mkdirSync(path.join(dir, 'apps/web/lib'), { recursive: true });
  writeFileSync(path.join(dir, 'apps/mobile/index.ts'), 'export {};\n');
  const policy = path.join(dir, 'apps/web/lib/native-link-policy.cjs');
  writeFileSync(policy, 'module.exports = { mode: "disabled" };\n');
  execFileSync('git', ['init', '--quiet'], { cwd: dir });
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['-c', 'user.name=Offline fixture', '-c', 'user.email=offline@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'Synthetic source snapshot'], { cwd: dir });
  const before = sourceSnapshot(dir); assert.equal(before.sourceDirty, false);
  writeFileSync(policy, 'module.exports = { mode: "changed" };\n');
  const after = sourceSnapshot(dir); assert.equal(after.sourceDirty, true);
  assert.notEqual(after.sourceFingerprint, before.sourceFingerprint);
  assert.equal(after.sourceSha, before.sourceSha);
});

function snapshotFixture(t, values = { 'apps/mobile/one.txt': 'one', 'apps/mobile/two.txt': 'two' }) {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'caseops-selected-snapshot-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'apps/mobile'), { recursive: true });
  for (const [relative, bytes] of Object.entries(values)) { mkdirSync(path.dirname(path.join(root, relative)), { recursive: true }); writeFileSync(path.join(root, relative), bytes); }
  execFileSync('git', ['init', '--quiet'], { cwd: root }); execFileSync('git', ['add', '.'], { cwd: root });
  execFileSync('git', ['-c', 'user.name=Offline fixture', '-c', 'user.email=offline@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '--quiet', '-m', 'Synthetic selected source'], { cwd: root });
  return root;
}
function snapshotHooks(hooks, operation) {
  const cp = require('node:child_process'), restore = [];
  for (const [key, replacement] of Object.entries(hooks)) {
    const target = key === 'spawnSync' ? cp : fs; restore.push([target, key, target[key]]); target[key] = replacement;
  }
  syncBuiltinESMExports();
  try { return operation(); } finally { for (const [target, key, original] of restore) target[key] = original; syncBuiltinESMExports(); }
}
function snapshotFileHooks(file, change) {
  const opened = new Set(), originals = { open: fs.openSync, read: fs.readSync, fstat: fs.fstatSync, lstat: fs.lstatSync };
  let bytes = 0;
  return { opened, bytes: () => bytes, hooks: {
    openSync: (...args) => { const fd = originals.open(...args); if (args[0] === file) opened.add(fd); return fd; },
    fstatSync: (...args) => { const result = originals.fstat(...args); return opened.has(args[0]) && change.fstat ? change.fstat(result, args[0]) : result; },
    readSync: (...args) => { if (opened.has(args[0])) change.beforeRead?.(args[0]); const width = originals.read(...args); if (opened.has(args[0])) bytes += width; return width; },
    lstatSync: (...args) => { const result = originals.lstat(...args); return args[0] === file && change.lstat ? change.lstat(result) : result; },
  } };
}
const snapshotClosed = control => { assert.ok(control.opened.size > 0); for (const fd of control.opened) assert.throws(() => fs.fstatSync(fd), { code: 'EBADF' }); };

test('selected source keeps legacy sorted path-NUL-digest-NUL bytes and the four-field DTO', t => {
  const root = snapshotFixture(t), actual = sourceSnapshot(root);
  assert.deepEqual(actual, { sourceSha: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(), sourceFingerprint: '99c6e5b1a2dde7671c37f2c071145645392496402ea072cfa547c154ab64abf2', sourceDirty: false, inputFileCount: 2 });
});
test('native source binds production HTTPS qualification helpers and policy bytes', t => {
  const helpers = [
    'scripts/mobile/android-sdk-xml.mjs',
    'scripts/mobile/android-https-qualification.mjs',
    'scripts/mobile/android-https-subject.mjs',
    'scripts/mobile/https-qualification-lease.mjs',
    'scripts/mobile/ios-https-qualification.mjs',
    'scripts/mobile/android-qualification-apk.mjs',
    'scripts/mobile/android-qualification-promotion.mjs',
    'scripts/mobile/run-android-qualification.mjs',
    'scripts/mobile/store-packaging-execution.mjs',
    'scripts/mobile/store-packaging-inputs.mjs',
    'scripts/mobile/store-artifact-postflight.mjs',
    'apps/web/native-links/production.json',
  ];
  const values = Object.fromEntries(['apps/mobile/index.ts', ...helpers].map((name, index) => [name, `synthetic source ${index}\n`]));
  const root = snapshotFixture(t, values), before = sourceSnapshot(root);
  const expected = createHash('sha256');
  for (const name of Object.keys(values).sort()) expected.update(name + '\0' + createHash('sha256').update(values[name]).digest('hex') + '\0');
  assert.equal(before.inputFileCount, helpers.length + 1);
  assert.equal(before.sourceFingerprint, expected.digest('hex'));
  assert.equal(before.sourceDirty, false);
  for (const name of helpers) {
    const file = path.join(root, name);
    writeFileSync(file, values[name] + 'changed\n');
    const changed = sourceSnapshot(root);
    assert.equal(changed.sourceSha, before.sourceSha, name);
    assert.equal(changed.inputFileCount, before.inputFileCount, name);
    assert.equal(changed.sourceDirty, true, name);
    assert.notEqual(changed.sourceFingerprint, before.sourceFingerprint, name);
    writeFileSync(file, values[name]);
    assert.deepEqual(sourceSnapshot(root), before, name);
    execFileSync('git', ['rm', '--cached', '--quiet', '--', name], { cwd: root });
    const untracked = sourceSnapshot(root);
    assert.equal(untracked.inputFileCount, before.inputFileCount, name);
    assert.equal(untracked.sourceFingerprint, before.sourceFingerprint, name);
    assert.equal(untracked.sourceDirty, true, name);
    execFileSync('git', ['add', '--', name], { cwd: root });
    assert.deepEqual(sourceSnapshot(root), before, name);
  }
});
test('selected source charges exact paired root-present entries and refuses one less', t => {
  const root = snapshotFixture(t);
  assert.equal(sourceSnapshot(root, { limits: { entries: 10 } }).inputFileCount, 2);
  assert.throws(() => sourceSnapshot(root, { limits: { entries: 9 } }), /SOURCE_INVENTORY_BOUND/);
});
test('selected source rejects an excessive declared extent before any payload and closes its FD', t => {
  const root = snapshotFixture(t), file = path.join(root, 'apps/mobile/one.txt'), control = snapshotFileHooks(file, {});
  snapshotHooks(control.hooks, () => assert.throws(() => sourceSnapshot(root, { limits: { fileBytes: 2 } }), /SOURCE_FILE_BYTE_BOUND/));
  assert.equal(control.bytes(), 0); snapshotClosed(control);
});
test('selected source reserves native Git capture headroom inside the shared byte budget before dispatch', t => {
  const root = snapshotFixture(t), run = args => execFileSync('git', args, { cwd: root });
  const bytes = 65537 + 12 + 2 * run(['rev-parse', 'HEAD']).length + 2 * run(['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', 'apps/mobile']).length;
  assert.equal(sourceSnapshot(root, { limits: { bytes } }).inputFileCount, 2);
  const original = require('node:child_process').spawnSync; let calls = 0;
  snapshotHooks({ spawnSync: (...args) => { calls++; return original(...args); } }, () => assert.throws(() => sourceSnapshot(root, { limits: { bytes: bytes - 1 } }), /SOURCE_GIT_OUTPUT_RESERVE_REQUIRED/));
  assert.equal(calls, 5); // Final empty status command is refused before spawn.
});
test('selected source accounts both captured streams even when the actual child exits unsuccessfully', t => {
  const root = snapshotFixture(t), original = require('node:child_process').spawnSync;
  snapshotHooks({ spawnSync: (file, args, options) => original(process.execPath, ['--eval', 'const fs=require("node:fs");fs.writeSync(1,Buffer.alloc(500));fs.writeSync(2,Buffer.alloc(501));process.exit(7);'], options) }, () => {
    assert.throws(() => sourceSnapshot(root), error => error.code === 'SOURCE_GIT_COMMAND_REFUSED'
      && error.gitExitCode === 7 && error.stdoutBytes === 500 && error.stderrBytes === 501
      && error.capturedBytes === 1001 && error.sourceBytesRead === 1001);
  });
});
test('selected source bounds an actual overflowing child inside the Git ceiling including its native read chunk', t => {
  const root = snapshotFixture(t), original = require('node:child_process').spawnSync; let captured = 0;
  snapshotHooks({ spawnSync: (file, args, options) => {
    assert.equal(options.maxBuffer + 65536, SOURCE_SNAPSHOT_LIMITS.gitBytes);
    const result = original(process.execPath, ['--eval', 'const fs=require("node:fs");fs.writeSync(1,Buffer.alloc(2*1024*1024));fs.writeSync(2,Buffer.alloc(2*1024*1024));'], options);
    captured = (result.stdout?.length ?? 0) + (result.stderr?.length ?? 0); return result;
  } }, () => assert.throws(() => sourceSnapshot(root), error => error.code === 'SOURCE_GIT_COMMAND_REFUSED'
    && error.gitErrorCode === 'ENOBUFS' && error.capturedBytes === captured));
  assert.ok(captured > 0 && captured <= SOURCE_SNAPSHOT_LIMITS.gitBytes);
});
test('selected source rejects root files and cap increases before Git or source payload reads', t => {
  const root = snapshotFixture(t), original = require('node:child_process').spawnSync; let calls = 0;
  snapshotHooks({ spawnSync: (...args) => { calls++; return original(...args); } }, () => {
    assert.throws(() => sourceSnapshot(path.join(root, 'apps/mobile/one.txt')), /SOURCE_ROOT_DIRECTORY_REQUIRED/);
    for (const [key, value] of Object.entries(SOURCE_SNAPSHOT_LIMITS)) assert.throws(() => sourceSnapshot(root, { limits: { [key]: value + 1 } }), /SOURCE_LIMIT_INCREASE_REFUSED/);
    const version = Object.getOwnPropertyDescriptor(process.versions, 'node');
    try { Object.defineProperty(process.versions, 'node', { ...version, value: '24.15.1' }); assert.throws(() => sourceSnapshot(root), /SOURCE_GIT_RUNTIME_REQUIRED/); }
    finally { Object.defineProperty(process.versions, 'node', version); }
  }); assert.equal(calls, 0);
});
test('selected source binds the opened descriptor before bytes when its pathname is replaced', t => {
  const root = snapshotFixture(t), file = path.join(root, 'apps/mobile/one.txt'); let changed = false;
  const control = snapshotFileHooks(file, { fstat: value => { if (!changed) { changed = true; renameSync(file, file + '.retained'); writeFileSync(file, 'bad'); } return value; } });
  snapshotHooks(control.hooks, () => assert.throws(() => sourceSnapshot(root), /SOURCE_NAMED_FD_CHANGED/));
  assert.equal(control.bytes(), 0); snapshotClosed(control);
});
test('selected source refuses a late parent link to the same opened leaf before bytes', t => {
  const root = snapshotFixture(t, { 'apps/mobile/a/one.txt': 'one' }), parent = path.join(root, 'apps/mobile/a'), file = path.join(parent, 'one.txt');
  let changed = false, modeledParentLink = false;
  const control = snapshotFileHooks(file, { fstat: value => {
    if (!changed) {
      changed = true;
      const before = lstatSync(parent, { bigint: true });
      try {
        renameSync(parent, parent + '-retained');
        symlinkSync(parent + '-retained', parent, process.platform === 'win32' ? 'junction' : 'dir');
      } catch (error) {
        assert.equal(process.platform, 'win32'); assert.equal(error.code, 'EPERM');
        assert.equal(existsSync(parent + '-retained'), false);
        assert.equal(lstatSync(parent, { bigint: true }).ino, before.ino);
        assert.equal(lstatSync(file, { bigint: true }).ino, value.ino);
        t.diagnostic('Windows refused the real open-parent rename; a controlled late-link observation must still reject before payload.');
        modeledParentLink = true;
      }
    }
    return value;
  } });
  const originalLstat = control.hooks.lstatSync;
  control.hooks.lstatSync = (name, ...args) => {
    const value = originalLstat(name, ...args);
    return modeledParentLink && name === parent ? new Proxy(value, { get(target, key) {
      if (key === 'isDirectory') return () => false;
      if (key === 'isSymbolicLink') return () => true;
      return Reflect.get(target, key);
    } }) : value;
  };
  snapshotHooks(control.hooks, () => assert.throws(() => sourceSnapshot(root), /SOURCE_CANONICAL_PATH_CHANGED|SOURCE_ANCESTOR_DIRECTORY_REQUIRED/));
  assert.equal(control.bytes(), 0); snapshotClosed(control);
});
test('selected source reads at most declared extent plus one on growth and always closes', t => {
  const root = snapshotFixture(t), file = path.join(root, 'apps/mobile/one.txt'); let changed = false;
  const control = snapshotFileHooks(file, { beforeRead: () => { if (!changed) { changed = true; appendFileSync(file, 'extra'); } } });
  snapshotHooks(control.hooks, () => assert.throws(() => sourceSnapshot(root), error => error.code === 'SOURCE_FILE_GREW' && error.detectorBytes === 1));
  assert.equal(control.bytes(), 4); snapshotClosed(control);
});
test('selected source refuses hardlinked ownership aliases before payload and closes', t => {
  const root = snapshotFixture(t), file = path.join(root, 'apps/mobile/one.txt'); fs.linkSync(file, path.join(root, 'retained-alias'));
  const control = snapshotFileHooks(file, {});
  snapshotHooks(control.hooks, () => assert.throws(() => sourceSnapshot(root), /SOURCE_OPENED_REGULAR_OWNER_REQUIRED/));
  assert.equal(control.bytes(), 0); snapshotClosed(control);
});
test('selected source closes its retained descriptor when a real payload-read call throws', t => {
  const root = snapshotFixture(t), file = path.join(root, 'apps/mobile/one.txt');
  const control = snapshotFileHooks(file, { beforeRead: () => { throw new Error('SOURCE_FIXTURE_READ_FAILURE'); } });
  snapshotHooks(control.hooks, () => assert.throws(() => sourceSnapshot(root), /SOURCE_FIXTURE_READ_FAILURE/)); snapshotClosed(control);
});
test('selected source refuses duplicate Git names before opening a payload', t => {
  const root = snapshotFixture(t), original = require('node:child_process').spawnSync, file = path.join(root, 'apps/mobile/one.txt'), control = snapshotFileHooks(file, {});
  snapshotHooks({ ...control.hooks, spawnSync: (...args) => { const result = original(...args); if (args[1][0] === 'ls-files') result.stdout = Buffer.concat([result.stdout, result.stdout.subarray(0, result.stdout.indexOf(0) + 1)]); return result; } }, () => assert.throws(() => sourceSnapshot(root), /SOURCE_DUPLICATE_GIT_PATH/));
  assert.equal(control.bytes(), 0); assert.equal(control.opened.size, 0);
});
test('selected source bounds directory discovery before retaining a duplicate and closes its iterator', t => {
  const root = snapshotFixture(t), original = fs.opendirSync; let closed = false;
  snapshotHooks({ opendirSync: (...args) => { const dir = original(...args), first = dir.readSync(); let count = 0; return { readSync: () => ++count <= 2 ? first : dir.readSync(), closeSync: () => { closed = true; dir.closeSync(); } }; } }, () => assert.throws(() => sourceSnapshot(root), /SOURCE_DUPLICATE_DIRECTORY_ENTRY/));
  assert.equal(closed, true);
});
test('selected source rejects a new untracked input after the first real Git listing', t => {
  const root = snapshotFixture(t), original = require('node:child_process').spawnSync; let changed = false;
  snapshotHooks({ spawnSync: (...args) => { const result = original(...args); if (!changed && args[1][0] === 'ls-files') { changed = true; writeFileSync(path.join(root, 'apps/mobile/late.txt'), 'late'); } return result; } }, () => assert.throws(() => sourceSnapshot(root), /SOURCE_SELECTED_INVENTORY_CHANGED|SOURCE_ROOT_CHANGED/));
  assert.equal(changed, true);
});
for (const empty of [false, true]) test(`selected source final directories reject late insertion after both Git captures: empty=${empty}`, t => {
  const root = snapshotFixture(t, { 'apps/mobile/a/one.txt': 'one', 'apps/mobile/z/two.txt': 'two' });
  const target = path.join(root, 'apps/mobile', empty ? 'empty' : 'a'); if (empty) mkdirSync(target);
  const originalSpawn = require('node:child_process').spawnSync, originalStat = fs.lstatSync; let status = 0, final = false, inserted = false;
  snapshotHooks({ spawnSync: (...args) => { const result = originalSpawn(...args); if (args[1][0] === 'status' && ++status === 2) final = true; return result; }, lstatSync: (...args) => {
    if (final && !inserted && args[0] === path.join(root, 'apps/mobile/z/two.txt')) { inserted = true; writeFileSync(path.join(target, 'late.txt'), 'late'); }
    return originalStat(...args);
  } }, () => assert.throws(() => sourceSnapshot(root), /SOURCE_FINAL_DIRECTORY_CHANGED/));
  assert.equal(inserted, true);
});
test('selected source checks its shared deadline immediately after a Git response before any payload', t => {
  const root = snapshotFixture(t), originalSpawn = require('node:child_process').spawnSync, descriptor = Object.getOwnPropertyDescriptor(performance, 'now'), now = performance.now.bind(performance), file = path.join(root, 'apps/mobile/one.txt'), control = snapshotFileHooks(file, {});
  try { snapshotHooks({ ...control.hooks, spawnSync: (...args) => { const result = originalSpawn(...args); if (args[1][0] === 'ls-files') Object.defineProperty(performance, 'now', { configurable: true, value: () => now() + 6000 }); return result; } }, () => assert.throws(() => sourceSnapshot(root), /SOURCE_DEADLINE/)); }
  finally { if (descriptor) Object.defineProperty(performance, 'now', descriptor); else delete performance.now; }
  assert.equal(control.bytes(), 0); assert.equal(control.opened.size, 0);
});
test('selected source Windows dev-zero compatibility never admits a nonzero mismatch or final named-frame drift', t => {
  const root = snapshotFixture(t), file = path.join(root, 'apps/mobile/one.txt'), platform = Object.getOwnPropertyDescriptor(process, 'platform');
  const fake = (value, dev) => new Proxy(value, { get: (target, key, receiver) => key === 'dev' ? dev : Reflect.get(target, key, receiver) });
  try {
    Object.defineProperty(process, 'platform', { ...platform, value: 'win32' });
    let control = snapshotFileHooks(file, { lstat: value => fake(value, 0n) });
    snapshotHooks(control.hooks, () => assert.equal(sourceSnapshot(root).inputFileCount, 2)); snapshotClosed(control);
    control = snapshotFileHooks(file, { lstat: value => fake(value, value.dev + 1n) });
    snapshotHooks(control.hooks, () => assert.throws(() => sourceSnapshot(root), /SOURCE_NAMED_FD_CHANGED/)); assert.equal(control.bytes(), 0); snapshotClosed(control);
    let calls = 0; control = snapshotFileHooks(file, { lstat: value => fake(value, ++calls >= 5 ? value.dev : 0n) });
    snapshotHooks(control.hooks, () => assert.throws(() => sourceSnapshot(root), /SOURCE_FINAL_FILE_CHANGED/)); snapshotClosed(control);
  } finally { Object.defineProperty(process, 'platform', platform); }
});

test('Android public config is marker-enforced, exact-source and leaves iOS defaults intact', (t) => {
  const { env, file } = fixture(t);
  const config = expoConfig(env);
  assert.equal(config.extra.automatedTest, true);
  assert.deepEqual(config.extra.nativeLinkPolicy, { mode: 'local', redirectUri: 'caseops://oauth/callback' });
  assert.equal(config.extra.apiOrigin, env.EXPO_PUBLIC_API_ORIGIN);
  assert.equal(config.extra.webOrigin, env.EXPO_PUBLIC_WEB_ORIGIN);
  assert.equal(config.extra.releaseSha, sha);
  assert.equal(config.android.package, 'ai.caseops.mobile.dev'); // suffix is build-type-owned, not namespace.
  assert.equal(config.ios.bundleIdentifier, 'ai.caseops.mobile.dev');
  assert.equal(config.ios.infoPlist.NSAppTransportSecurity, undefined);
  assert.ok(!JSON.stringify(config).includes(file));
  assert.doesNotMatch(JSON.stringify(config), /BEGIN CERTIFICATE/);
});

test('iOS simulator acceptance has a distinct ID, HTTPS, marker and no Android CA', () => {
  const config = expoConfig({ CASEOPS_MOBILE_BUILD_PROFILE: plugin.IOS_PROFILE,
    CASEOPS_MOBILE_AUTOMATED_TEST: '1', CASEOPS_MOBILE_RELEASE_SHA: sha,
    EXPO_PUBLIC_API_ORIGIN: 'https://127.0.0.1:8443', EXPO_PUBLIC_WEB_ORIGIN: 'https://127.0.0.1:3443' });
  assert.equal(config.ios.bundleIdentifier, plugin.IOS_BUNDLE_ID);
  assert.equal(config.extra.automatedTest, true);
  assert.deepEqual(config.extra.nativeLinkPolicy, { mode: 'local', redirectUri: 'caseops://oauth/callback' });
  assert.equal(config.ios.infoPlist.NSAppTransportSecurity, undefined);
  assert.equal(config.android.package, 'ai.caseops.mobile.dev');
});

test('actual Expo native manifest projection allows explicit camera capture and blocks microphone and inherited media storage permissions', t => {
  const android = fixture(t), production = publicLinkFixture(t, false);
  const ios = { CASEOPS_MOBILE_BUILD_PROFILE: plugin.IOS_PROFILE, CASEOPS_MOBILE_AUTOMATED_TEST: '1',
    CASEOPS_MOBILE_RELEASE_SHA: sha, EXPO_PUBLIC_API_ORIGIN: 'https://127.0.0.1:8443', EXPO_PUBLIC_WEB_ORIGIN: 'https://127.0.0.1:3443' };
  const blocked = [
    'android.permission.SYSTEM_ALERT_WINDOW',
    'android.permission.READ_MEDIA_IMAGES',
    'android.permission.READ_MEDIA_VIDEO',
    'android.permission.READ_MEDIA_AUDIO',
    'android.permission.READ_MEDIA_VISUAL_USER_SELECTED',
    'android.permission.ACCESS_MEDIA_LOCATION',
    'android.permission.READ_EXTERNAL_STORAGE',
    'android.permission.WRITE_EXTERNAL_STORAGE',
    'android.permission.RECORD_AUDIO',
    'com.google.android.gms.permission.AD_ID',
  ];
  for (const env of [android.env, ios, { ...production.env, NODE_ENV: 'production' }]) {
    const config = expoConfig(env, 'introspect');
    assert.deepEqual(config.android.blockedPermissions, blocked);
    assert.equal(config.android.softwareKeyboardLayoutMode, 'resize');
    const manifest = config._internal.modResults.android.manifest.manifest;
    const permissions = manifest['uses-permission'];
    assert.deepEqual(permissions.filter(row => row.$['tools:node'] === 'remove').map(row => row.$['android:name']).sort(), [...blocked].sort());
    for (const name of blocked) {
      assert.equal(permissions.filter(row => row.$['android:name'] === name).length, 1);
      assert.equal(permissions.find(row => row.$['android:name'] === name).$['tools:node'], 'remove');
    }
    assert.ok(permissions.some(row => row.$['android:name'] === 'android.permission.INTERNET' && row.$['tools:node'] !== 'remove'));
    assert.ok(permissions.some(row => row.$['android:name'] === 'android.permission.CAMERA' && row.$['tools:node'] !== 'remove'));
    const app = manifest.application[0].$;
    assert.equal(app['android:usesCleartextTraffic'], 'false');
    assert.equal(app['android:dataExtractionRules'], '@xml/caseops_data_extraction_rules');
    assert.equal(app['android:fullBackupContent'], '@xml/caseops_backup_rules');
    const features = manifest['uses-feature'] || [];
    for (const featureName of ['android.hardware.camera', 'android.hardware.camera.autofocus']) {
      assert.equal(features.find(row => row.$['android:name'] === featureName)?.$['android:required'], 'false');
    }
    assert.equal(config._internal.modResults.ios.infoPlist.NSCameraUsageDescription,
      'Allow CaseOps to take a photo you choose to attach to a matter.');
    assert.equal(config._internal.modResults.ios.infoPlist.NSPhotoLibraryUsageDescription, undefined);
    assert.equal(config._internal.modResults.ios.infoPlist.NSMicrophoneUsageDescription, undefined);
    assert.equal(config._internal.modResults.ios.infoPlist.NSFaceIDUsageDescription,
      'Use Face ID to unlock CaseOps when you enable biometric screen lock.');
  }
});

test('pinned Expo deployment-target hooks project HTTPS production 17.4 and retain both local QA defaults', t => {
  const production = publicLinkFixture(t, false), android = fixture(t);
  const ios = { CASEOPS_MOBILE_BUILD_PROFILE: plugin.IOS_PROFILE, CASEOPS_MOBILE_AUTOMATED_TEST: '1',
    CASEOPS_MOBILE_RELEASE_SHA: sha, EXPO_PUBLIC_API_ORIGIN: 'https://127.0.0.1:8443', EXPO_PUBLIC_WEB_ORIGIN: 'https://127.0.0.1:3443' };
  const config = expoConfig({ ...production.env, NODE_ENV: 'production' }, 'introspect');
  assert.equal(config.ios.deploymentTarget, '17.4');
  assert.equal(config._internal.modResults.ios.podfileProperties['ios.deploymentTarget'], '17.4');
  assert.equal(config.extra.nativeLinkPolicy.mode, 'https');
  for (const env of [android.env, ios]) {
    const local = expoConfig(env, 'introspect');
    assert.equal(local.ios.deploymentTarget, undefined);
    assert.equal(local._internal.modResults.ios.podfileProperties['ios.deploymentTarget'], undefined);
    assert.deepEqual(local.extra.nativeLinkPolicy, { mode: 'local', redirectUri: 'caseops://oauth/callback' });
  }
});

test('unknown profiles and CA variables without the Android profile fail closed', () => {
  assert.throws(() => plugin.acceptanceSettings({ CASEOPS_MOBILE_BUILD_PROFILE: 'production' }), /UNKNOWN_MOBILE_BUILD_PROFILE/);
  for (const name of ['CASEOPS_MOBILE_ANDROID_CA_FILE', 'CASEOPS_MOBILE_ANDROID_CA_SHA256']) {
    assert.throws(() => plugin.acceptanceSettings({ [name]: 'value' }), /CA_REQUIRES_ANDROID_ACCEPTANCE_PROFILE/);
  }
});

test('missing marker, partial source identity and bundling bypass flags are rejected', (t) => {
  const { env } = fixture(t);
  for (const marker of [undefined, '0', 'true']) {
    assert.throws(() => plugin.acceptanceSettings({ ...env, CASEOPS_MOBILE_AUTOMATED_TEST: marker }), /AUTOMATED_MARKER_REQUIRED/);
  }
  assert.throws(() => plugin.acceptanceSettings({ ...env, CASEOPS_MOBILE_RELEASE_SHA: sha.slice(0, 8) }), /EXACT_SOURCE_SHA_REQUIRED/);
  for (const name of ['EX_UPDATES_NATIVE_DEBUG', 'SKIP_BUNDLING']) {
    assert.throws(() => plugin.acceptanceSettings({ ...env, [name]: '1' }), /STANDALONE_BUNDLING_REQUIRED/);
  }
});

test('Android acceptance rejects embedded URL credentials', () => {
  const origin = 'https://user:password@10.0.2.2:8443';
  assert.throws(() => plugin.localOrigin(origin, 'android'), /LOCAL_HTTPS_ORIGIN_REQUIRED/);
});

for (const origin of ['http://10.0.2.2:8443', 'https://caseops.ai:8443', 'https://10.0.2.2.evil.test:8443',
  'https://10.0.2.2:8443/path', 'https://10.0.2.2:8443?x=1',
  'https://10.0.2.2:8443#fragment', 'https://10.0.2.2', 'https://10.0.2.2:8443/', 'https://192.168.1.2:8443']) {
  test(`Android acceptance rejects noncanonical or nonlocal origin: ${origin}`, () => {
    assert.throws(() => plugin.localOrigin(origin, 'android'), /LOCAL_HTTPS_ORIGIN_REQUIRED/);
  });
}

test('both origins are mandatory and iOS cannot borrow the emulator host or Android trust', (t) => {
  const { env } = fixture(t);
  assert.throws(() => plugin.acceptanceSettings({ ...env, EXPO_PUBLIC_WEB_ORIGIN: undefined }), /EXPLICIT_ACCEPTANCE_ORIGINS_REQUIRED/);
  assert.throws(() => plugin.localOrigin('https://10.0.2.2:8443', 'ios'), /LOCAL_HTTPS_ORIGIN_REQUIRED/);
  assert.throws(() => plugin.acceptanceSettings({ ...env, CASEOPS_MOBILE_BUILD_PROFILE: plugin.IOS_PROFILE,
    EXPO_PUBLIC_API_ORIGIN: 'https://127.0.0.1:8443', EXPO_PUBLIC_WEB_ORIGIN: 'https://127.0.0.1:3443' }), /ANDROID_CA_FORBIDDEN_ON_IOS/);
});

test('only one external current public root CA with the exact byte hash is admitted', (t) => {
  const { file } = fixture(t);
  assert.equal(plugin.readPublicCa(file, digest(certificate)).sha256, digest(certificate));
  assert.throws(() => plugin.readPublicCa(file, '0'.repeat(64)), /PUBLIC_CA_HASH_MISMATCH/);
  assert.throws(() => plugin.readPublicCa(file, digest(certificate), Date.parse(new X509Certificate(certificate).validTo)), /PUBLIC_CA_NOT_CURRENT/);
  assert.throws(() => plugin.readPublicCa('relative.pem', digest(certificate)), /EXTERNAL_PUBLIC_CA_FILE_REQUIRED/);
  assert.throws(() => plugin.readPublicCa(path.join(app, 'app.config.ts'), '0'.repeat(64)), /PUBLIC_CA_MUST_BE_OUTSIDE_GIT/);
  for (const pem of [certificate + certificate, certificate + '-----BEGIN PRIVATE KEY-----\nsecret\n-----END PRIVATE KEY-----\n']) {
    writeFileSync(file, pem);
    assert.throws(() => plugin.readPublicCa(file, digest(pem)), /ONE_PUBLIC_CERTIFICATE_ONLY/);
  }
});

test('network trust is exact-host CA-only, not a global or user-store trust override', async (t) => {
  const { env } = fixture(t);
  const settings = plugin.acceptanceSettings(env);
  const xml = plugin.networkSecurityXml(settings);
  assert.equal((xml.match(/<domain includeSubdomains="false">10.0.2.2<\/domain>/g) || []).length, 1);
  assert.doesNotMatch(xml, /includeSubdomains="true"|src="user"|debug-overrides|cleartextTrafficPermitted="true"/);
  assert.match(xml, /<domain includeSubdomains="false">localhost<\/domain>/);
  const domain = xml.slice(xml.lastIndexOf('<domain-config'));
  assert.doesNotMatch(domain, /src="system"/);
  assert.match(domain, /src="@raw\/caseops_local_acceptance_ca"/);
  assert.doesNotMatch(xml.slice(0, xml.indexOf('<domain-config')), /@raw/);
  const parsed = (await XML.parseXMLAsync(xml))['network-security-config'];
  assert.equal(parsed['base-config'][0].$.cleartextTrafficPermitted, 'false');
  const domains = parsed['domain-config'];
  assert.equal(domains.length, 2);
  assert.deepEqual(domains[1].domain.map((item) => item._), ['10.0.2.2']);
  assert.equal(domains[1]['trust-anchors'][0].certificates[0].$.src, '@raw/caseops_local_acceptance_ca');
});

test('release-derived Gradle generation is idempotent and default cleanup is byte-identical', (t) => {
  const { env } = fixture(t);
  const settings = plugin.acceptanceSettings(env);
  const template = "// Existing default build types and signing are untouched.\r\nandroid { buildTypes { release {} } }\r\n";
  const built = plugin.updateGradle(template, settings);
  assert.equal(plugin.updateGradle(built, settings), built);
  assert.equal(plugin.updateGradle(built, null), template);
  assert.match(built, /initWith release[\s\S]*debuggable false[\s\S]*applicationIdSuffix '\.localacceptance'[\s\S]*matchingFallbacks = \['release'\]/);
  assert.match(built, /variant\.buildType != 'localAcceptance'.*variant\.enable = false/);
  assert.match(built, /System\.getenv\(key\) != expected/);
  assert.match(built, /MessageDigest\.getInstance\('SHA-256'\)/);
  assert.match(built, /extensions\.getByType\(com\.facebook\.react\.ReactExtension\)\.debuggableVariants\.get\(\)/);
  assert.doesNotMatch(built, /if \(react\.debuggableVariants/);
  assert.doesNotMatch(built, /useDevSupport\s*=|getUseDeveloperSupport|debuggableVariants\s*=/);
  assert.throws(() => plugin.updateGradle(`${built}\n// BEGIN CaseOps generated local acceptance`, settings), /GENERATED_GRADLE_MARKERS_INVALID/);
  const retained = [{ type: 'comment', value: 'Keep unrelated settings.' },
    { type: 'property', key: 'org.gradle.jvmargs', value: '-Xmx2048m' }];
  const properties = plugin.pinKotlinVersion([...retained]);
  assert.deepEqual(properties, [...retained, { type: 'property', key: 'android.kotlinVersion', value: '2.4.20' }]);
  assert.equal(plugin.pinKotlinVersion(properties), properties);
  assert.deepEqual(properties.slice(0, retained.length), retained);
  assert.throws(() => plugin.pinKotlinVersion(null), /GRADLE_PROPERTIES_REQUIRED/);
  assert.throws(() => plugin.pinKotlinVersion([...properties, properties.at(-1)]), /EXACT_KOTLIN_VERSION_PROPERTY_REQUIRED/);
  for (const value of ['', null, undefined, 20420, '2.4.19', '2.4.21', '2.4.+', 'latest.release']) {
    const wrong = [{ type: 'property', key: 'android.kotlinVersion', value }];
    assert.throws(() => plugin.pinKotlinVersion(wrong), /PINNED_KOTLIN_VERSION_REQUIRED/);
    assert.deepEqual(wrong, [{ type: 'property', key: 'android.kotlinVersion', value }]);
  }
});

test('overlay creation, replacement and cleanup never touch main, release or unowned files', (t) => {
  const { env, dir } = fixture(t);
  const root = path.join(dir, 'android');
  const main = path.join(root, 'app/src/main/AndroidManifest.xml');
  const unrelated = path.join(root, 'app/src/localAcceptance/unowned.txt');
  mkdirSync(path.dirname(main), { recursive: true });
  writeFileSync(main, '<manifest>production sentinel</manifest>');
  const settings = plugin.acceptanceSettings(env);
  plugin.writeAndroidOverlay(root, settings);
  writeFileSync(unrelated, 'retain');
  const ca = path.join(root, 'app/src/localAcceptance/res/raw/caseops_local_acceptance_ca.pem');
  assert.equal(readFileSync(ca, 'utf8'), certificate);
  plugin.writeAndroidOverlay(root, settings);
  assert.equal(readFileSync(ca, 'utf8'), certificate);
  plugin.writeAndroidOverlay(root, null);
  assert.equal(existsSync(ca), false);
  assert.equal(existsSync(path.join(root, 'app/src/localAcceptance/AndroidManifest.xml')), false);
  assert.equal(readFileSync(main, 'utf8'), '<manifest>production sentinel</manifest>');
  assert.equal(readFileSync(unrelated, 'utf8'), 'retain');
  assert.equal(existsSync(path.join(root, 'app/src/release')), false);
});

const EXPO_SETTINGS_TEMPLATE = `pluginManagement {
  def reactNativeGradlePlugin = new File(
    providers.exec {
      workingDir(rootDir)
      commandLine("node", "--print", "require.resolve('@react-native/gradle-plugin/package.json', { paths: [require.resolve('react-native/package.json')] })")
    }.standardOutput.asText.get().trim()
  ).getParentFile().absolutePath
  includeBuild(reactNativeGradlePlugin)
  def expoPluginsPath = new File(
    providers.exec {
      workingDir(rootDir)
      commandLine("node", "--print", "require.resolve('expo-modules-autolinking/package.json', { paths: [require.resolve('expo/package.json')] })")
    }.standardOutput.asText.get().trim(),
    "../android/expo-gradle-plugin"
  ).absolutePath
  includeBuild(expoPluginsPath)
}

plugins {
  id("com.facebook.react.settings")
  id("expo-autolinking-settings")
}

rootProject.name = 'CaseOps'
include ':app'
includeBuild(expoAutolinking.reactNativeGradlePlugin)
`;

test('main Expo settings makes the implicit plugin portal explicit before plugin resolution once', () => {
  const template = EXPO_SETTINGS_TEMPLATE.replace('  includeBuild(reactNativeGradlePlugin)',
    `  // repositories { a commented policy is not an explicit block }
  /* repositories { pluginManagement { } } */
  def note = "repositories { quoted text }"
  def other = 'repositories { more quoted text }'
  includeBuild(reactNativeGradlePlugin)`);
  for (const input of [template, template.replaceAll('\n', '\r\n')]) {
    const output = plugin.updateSettingsGradle(input, 'groovy');
    const newline = input.includes('\r\n') ? '\r\n' : '\n';
    const inserted = `${newline}  repositories {${newline}    gradlePluginPortal()${newline}  }${newline}`;
    assert.equal(output.split('gradlePluginPortal()').length - 1, 1);
    assert.ok(output.indexOf('gradlePluginPortal()') < output.indexOf('\nplugins {'));
    assert.equal(output.replace(inserted, ''), input);
    assert.equal(plugin.updateSettingsGradle(output, 'groovy'), output);
  }
});

test('main Expo settings preserves an explicit caller repository policy byte for byte', () => {
  for (const policy of ['', '\n    mavenCentral()\n    google()\n', '\n    maven { url = "https://reviewed.example/maven" }\n']) {
    const input = EXPO_SETTINGS_TEMPLATE.replace('pluginManagement {', `pluginManagement {\n  repositories {${policy}}`);
    assert.equal(plugin.updateSettingsGradle(input, 'groovy'), input);
  }
});

test('main Expo settings refuses unsupported, oversized, malformed and duplicate templates', () => {
  for (const input of [null, Buffer.from(EXPO_SETTINGS_TEMPLATE), '', 'x'.repeat(131073), `${EXPO_SETTINGS_TEMPLATE}\0`])
    assert.throws(() => plugin.updateSettingsGradle(input, 'groovy'), /EXPO_SETTINGS_INPUT_BOUND/);
  assert.throws(() => plugin.updateSettingsGradle(EXPO_SETTINGS_TEMPLATE, 'kotlin'), /GROOVY_EXPO_SETTINGS_TEMPLATE_REQUIRED/);
  for (const input of [
    EXPO_SETTINGS_TEMPLATE.replace('pluginManagement', 'unknownManagement'),
    `// pluginManagement {}\nplugins {}\n`,
    `pluginManagement {}\n${EXPO_SETTINGS_TEMPLATE}`,
    `${EXPO_SETTINGS_TEMPLATE}\npluginManagement {}\n`,
    `${EXPO_SETTINGS_TEMPLATE}\nplugins {}\n`,
    `apply plugin: 'unknown'\n${EXPO_SETTINGS_TEMPLATE}`,
    EXPO_SETTINGS_TEMPLATE.replace('pluginManagement {', 'pluginManagement {\n  repositories {}\n  repositories {}'),
    EXPO_SETTINGS_TEMPLATE.replace('pluginManagement {', 'pluginManagement {\n  repositories()'),
    EXPO_SETTINGS_TEMPLATE.replace('pluginManagement {', 'pluginManagement {\n  includeBuild("other") { repositories {} }'),
    EXPO_SETTINGS_TEMPLATE.replace('pluginManagement {', 'pluginManagement {{'),
    `${EXPO_SETTINGS_TEMPLATE}\n/* unfinished`,
    `${EXPO_SETTINGS_TEMPLATE}\n'unfinished`,
  ]) assert.throws(() => plugin.updateSettingsGradle(input, 'groovy'), /EXPO_SETTINGS_(?:TEMPLATE|REPOSITORIES)_STRUCTURE/);
  assert.throws(() => plugin.updateSettingsGradle(EXPO_SETTINGS_TEMPLATE.padEnd(131072), 'groovy'), /EXPO_SETTINGS_OUTPUT_BOUND/);
});

test('actual Expo Android mod compiler applies the plugin and removes QA output on default replay', async (t) => {
  const { env, dir } = fixture(t);
  seedKotlinOverlay(dir);
  const gradle = path.join(dir, 'android/app/build.gradle');
  mkdirSync(path.dirname(gradle), { recursive: true });
  writeFileSync(gradle, "apply plugin: 'com.android.application'\n");
  const settingsGradle = path.join(dir, 'android/settings.gradle');
  writeFileSync(settingsGradle, EXPO_SETTINGS_TEMPLATE);
  const gradleProperties = path.join(dir, 'android/gradle.properties');
  writeFileSync(gradleProperties, 'org.gradle.jvmargs=-Xmx2048m\n');
  const rootGradle = path.join(dir, 'android/build.gradle');
  const rootGradleTemplate = `buildscript { dependencies {
  def kotlinVersion = findProperty('android.kotlinVersion')
  classpath(kotlinVersion ? "org.jetbrains.kotlin:kotlin-gradle-plugin:$kotlinVersion" : 'org.jetbrains.kotlin:kotlin-gradle-plugin')
} }\n`;
  writeFileSync(rootGradle, rootGradleTemplate);
  const wrapper = path.join(dir, 'android/gradle/wrapper/gradle-wrapper.properties');
  mkdirSync(path.dirname(wrapper), { recursive: true });
  writeFileSync(wrapper, 'distributionUrl=https\\://services.gradle.org/distributions/gradle-9.4.1-bin.zip\n');
  const main=path.join(dir,'android/app/src/main/java/ai/caseops/mobile/dev/MainApplication.kt');
  mkdirSync(path.dirname(main),{recursive:true});
  writeFileSync(main,'package ai.caseops.mobile.dev\nclass MainApplication : Application(), ReactApplication {\n}\n');
  const run = (values) => withEnv(values, () => compileModsAsync(plugin({ name: 'CaseOps', slug: 'caseops-mobile' }), {
    projectRoot: dir, platforms: ['android'],
  }));
  await run(env);
  assertKotlinOverlay(dir);
  const configuredSettings = readFileSync(settingsGradle, 'utf8');
  assert.equal(configuredSettings.split('gradlePluginPortal()').length - 1, 1);
  assert.ok(configuredSettings.indexOf('gradlePluginPortal()') < configuredSettings.indexOf('\nplugins {'));
  const configuredProperties = readFileSync(gradleProperties, 'utf8');
  assert.equal((configuredProperties.match(/^android\.kotlinVersion=2\.4\.20$/gm) || []).length, 1);
  assert.match(configuredProperties, /^org\.gradle\.jvmargs=-Xmx2048m$/m);
  assert.equal(readFileSync(rootGradle, 'utf8'), rootGradleTemplate);
  const kotlinVersion = /^android\.kotlinVersion=(.+)$/m.exec(configuredProperties)[1];
  const versionedCaller = /classpath\(kotlinVersion \? "([^"]+)" : 'org\.jetbrains\.kotlin:kotlin-gradle-plugin'\)/.exec(rootGradleTemplate);
  assert.equal(versionedCaller[1].replace('$kotlinVersion', kotlinVersion), 'org.jetbrains.kotlin:kotlin-gradle-plugin:2.4.20');
  assert.match(readFileSync(gradle, 'utf8'), /localAcceptance/);
  assert.ok(existsSync(path.join(dir, 'android/app/src/localAcceptance/res/raw/caseops_local_acceptance_ca.pem')));
  const pinnedWrapper = readFileSync(wrapper, 'utf8');
  assert.match(pinnedWrapper, /gradle-9\.9\.4-bin\.zip/);
  assert.match(pinnedWrapper, /distributionSha256Sum=b2e9488498a2495d12f499d55c9a16fc48b1961ef051d384e13276e333de9f9b/);
  await run({});
  assertKotlinOverlay(dir);
  assert.equal(readFileSync(settingsGradle, 'utf8'), configuredSettings);
  assert.equal(readFileSync(gradleProperties, 'utf8'), configuredProperties);
  assert.equal(readFileSync(rootGradle, 'utf8'), rootGradleTemplate);
  assert.equal(readFileSync(wrapper, 'utf8'), pinnedWrapper);
  assert.equal(readFileSync(gradle, 'utf8'), "apply plugin: 'com.android.application'\n");
  assert.equal(existsSync(path.join(dir, 'android/app/src/localAcceptance/res/raw/caseops_local_acceptance_ca.pem')), false);
});

function seedKotlinOverlay(dir) {
  const manifest = JSON.parse(readFileSync(new URL('./fixtures/android-kotlin-declarations/manifest.json', import.meta.url)));
  const put = (relative, bytes) => {
    const target = path.join(dir, relative);
    mkdirSync(path.dirname(target), { recursive: true }); writeFileSync(target, bytes);
  };
  put('package-lock.json', JSON.stringify({ lockfileVersion: 3, packages: Object.fromEntries(
    Object.entries(manifest.packages).map(([name, row]) => ['node_modules/' + name, row])) }));
  for (const [name, row] of Object.entries(manifest.packages))
    put('node_modules/' + name + '/package.json', JSON.stringify({ name, version: row.version }));
  for (const row of manifest.targets)
    put('node_modules/' + row.package + '/' + row.relative,
      readFileSync(new URL('./fixtures/android-kotlin-declarations/' + row.fixture, import.meta.url)));
  return manifest;
}
function assertKotlinOverlay(dir) {
  for (const row of kotlinOverlay.policy.targets)
    assert.equal(digest(readFileSync(path.join(dir, 'node_modules', row.package, row.relative))), row.afterSha256);
}
function overlayFixture(t) {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'caseops-kotlin-overlay-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const manifest = seedKotlinOverlay(dir);
  return { dir, manifest, files: manifest.targets.map(row => path.join(dir, 'node_modules', row.package, row.relative)) };
}
function assertNoOverlayTemps(dir) {
  for (const row of kotlinOverlay.policy.targets)
    assert.deepEqual(readdirSync(path.dirname(path.join(dir, 'node_modules', row.package, row.relative)))
      .filter(name => name.startsWith('.caseops-kotlin-')), []);
}
test('KOTLIN-OVERLAY-01 exact supplier declarations project once and remain idempotent', (t) => {
  const { dir, manifest, files } = overlayFixture(t);
  assert.deepEqual(kotlinOverlay.policy, manifest);
  const untouched = path.join(dir, 'node_modules/expo-modules-core/runtime-and-notices.txt');
  writeFileSync(untouched, 'UNCHANGED_RUNTIME_AND_NOTICES');
  const result = kotlinOverlay.applyKotlinDeclarations(dir);
  assert.equal(result.changed, 6); assert.equal(result.records.length, 6);
  assert.equal(result.kotlinVersion, '2.4.20'); assertKotlinOverlay(dir);
  for (let i = 0; i < files.length; i++) {
    const source = readFileSync(new URL('./fixtures/android-kotlin-declarations/' + manifest.targets[i].fixture, import.meta.url), 'utf8');
    assert.equal(readFileSync(files[i], 'utf8'), source.replace(manifest.targets[i].from, manifest.targets[i].to));
  }
  const frames = files.map(file => lstatSync(file, { bigint: true }).ino);
  assert.equal(kotlinOverlay.applyKotlinDeclarations(dir).changed, 0);
  assert.deepEqual(files.map(file => lstatSync(file, { bigint: true }).ino), frames);
  assert.equal(readFileSync(untouched, 'utf8'), 'UNCHANGED_RUNTIME_AND_NOTICES'); assertNoOverlayTemps(dir);
});
test('KOTLIN-OVERLAY-02 unknown final input rejects before any vendor replacement', (t) => {
  const { dir, files } = overlayFixture(t);
  appendFileSync(files.at(-1), '\n// unknown supplier change\n');
  const before = files.map(file => readFileSync(file));
  assert.throws(() => kotlinOverlay.applyKotlinDeclarations(dir), /KOTLIN_OVERLAY_UNKNOWN_PREIMAGE/);
  assert.deepEqual(files.map(file => readFileSync(file)), before); assertNoOverlayTemps(dir);
});
test('KOTLIN-OVERLAY-03 wrong locked integrity or installed version rejects before writes', (t) => {
  const { dir, files } = overlayFixture(t), lockPath = path.join(dir, 'package-lock.json');
  const initial = readFileSync(lockPath), lock = JSON.parse(initial);
  lock.packages['node_modules/expo-modules-core'].integrity = 'sha512-UNKNOWN';
  writeFileSync(lockPath, JSON.stringify(lock));
  assert.throws(() => kotlinOverlay.applyKotlinDeclarations(dir), /KOTLIN_OVERLAY_PINNED_LOCK/);
  writeFileSync(lockPath, initial);
  writeFileSync(path.join(dir, 'node_modules/expo-modules-core/package.json'), JSON.stringify({ name: 'expo-modules-core', version: '999.0.0' }));
  assert.throws(() => kotlinOverlay.applyKotlinDeclarations(dir), /KOTLIN_OVERLAY_PINNED_PACKAGE/);
  for (let i = 0; i < files.length; i++) assert.equal(digest(readFileSync(files[i])), kotlinOverlay.policy.targets[i].beforeSha256);
  assertNoOverlayTemps(dir);
});
test('KOTLIN-OVERLAY-04 symbolic and multiply linked supplier files are rejected', (t) => {
  const { dir, files } = overlayFixture(t), target = files.at(-1), retained = target + '.original';
  renameSync(target, retained); symlinkSync(retained, target);
  assert.throws(() => kotlinOverlay.applyKotlinDeclarations(dir));
  fs.unlinkSync(target); fs.linkSync(retained, target);
  assert.throws(() => kotlinOverlay.applyKotlinDeclarations(dir), /KOTLIN_OVERLAY_OWNED_REGULAR/); assertNoOverlayTemps(dir);
});
test('KOTLIN-OVERLAY-05 replacing a pathname after descriptor read cannot supply output bytes', (t) => {
  const { dir, files } = overlayFixture(t), target = files.at(-1), retained = target + '.original';
  const originalOpen = fs.openSync, originalRead = fs.readFileSync; let selected, replaced = false;
  fs.openSync = function (file, ...args) { const fd = originalOpen(file, ...args); if (file === target) selected = fd; return fd; };
  fs.readFileSync = function (file, ...args) {
    const bytes = originalRead(file, ...args);
    if (file === selected && !replaced) { replaced = true; renameSync(target, retained); writeFileSync(target, 'UNREVIEWED_REPLACEMENT'); }
    return bytes;
  };
  try { assert.throws(() => kotlinOverlay.applyKotlinDeclarations(dir), /KOTLIN_OVERLAY_(PATH|DESCRIPTOR)_CHANGED/); }
  finally { fs.openSync = originalOpen; fs.readFileSync = originalRead; }
  assert.equal(replaced, true);
  for (let i = 0; i < files.length - 1; i++) assert.equal(digest(readFileSync(files[i])), kotlinOverlay.policy.targets[i].beforeSha256);
  assertNoOverlayTemps(dir);
});
test('KOTLIN-OVERLAY-06 a changed held input during private staging refuses all replacements', (t) => {
  const { dir, files } = overlayFixture(t), target = files.at(-1), originalWrite = fs.writeSync; let changed = false;
  fs.writeSync = function (...args) {
    if (!changed) { changed = true; appendFileSync(target, '\nUNEXPECTED_CHANGE\n'); }
    return originalWrite(...args);
  };
  try { assert.throws(() => kotlinOverlay.applyKotlinDeclarations(dir), /KOTLIN_OVERLAY_(PATH|DESCRIPTOR)_CHANGED/); }
  finally { fs.writeSync = originalWrite; }
  assert.equal(changed, true);
  for (let i = 0; i < files.length - 1; i++) assert.equal(digest(readFileSync(files[i])), kotlinOverlay.policy.targets[i].beforeSha256);
  assertNoOverlayTemps(dir);
});
test('KOTLIN-OVERLAY-07 original staging errors retain identity and close every descriptor', (t) => {
  const { dir } = overlayFixture(t), sentinel = new Error('ORIGINAL_PRIVATE_STAGE_FAILURE');
  const originalWrite = fs.writeSync, originalOpen = fs.openSync, descriptors = [];
  fs.openSync = function (...args) { const fd = originalOpen(...args); descriptors.push(fd); return fd; };
  fs.writeSync = () => { throw sentinel; };
  try { assert.throws(() => kotlinOverlay.applyKotlinDeclarations(dir), error => error === sentinel); }
  finally { fs.writeSync = originalWrite; fs.openSync = originalOpen; }
  assert.ok(descriptors.length >= 12);
  for (const fd of descriptors) assert.throws(() => fstatSync(fd), { code: 'EBADF' }); assertNoOverlayTemps(dir);
});

test('KOTLIN-OVERLAY-08 real Gradle regression projects retain catalog and Expo DSL requests', (t) => {
  const { dir, manifest, files } = overlayFixture(t);
  const { projectFiles } = require(path.join(repo, 'scripts/mobile/fixtures/android-kotlin-declarations/project-files.cjs'));
  const before = projectFiles(files.map(file => readFileSync(file)));
  assert.match(before.get('gradle/libs.versions.toml'), /kotlin = "2\.2\.0"/);
  for (const name of ['expo-autolinking', 'expo-core', 'expo-launcher'])
    assert.match(before.get(name + '/build.gradle.kts'), /version "2\.2\.21"/);
  assert.match(before.get('serialization-child/build.gradle.kts'), /serialization"\) version "1\.9\.24"/);
  assert.match(before.get('expo-autolinking/build.gradle.kts'), /compileOnly\(kotlin\("gradle-plugin"\)\)/);
  kotlinOverlay.applyKotlinDeclarations(dir);
  const after = projectFiles(files.map(file => readFileSync(file)));
  assert.match(after.get('gradle/libs.versions.toml'), /kotlin = "2\.4\.20"/);
  for (const name of ['expo-autolinking', 'expo-core', 'expo-launcher', 'serialization-child'])
    assert.match(after.get(name + '/build.gradle.kts'), /version "2\.4\.20"/);
  assert.match(after.get('expo-autolinking/build.gradle.kts'), /compileOnly\("org\.jetbrains\.kotlin:kotlin-gradle-plugin:2\.4\.20"\)/);
  assert.doesNotMatch(after.get('expo-autolinking/build.gradle.kts'), /compileOnly\(kotlin\("gradle-plugin"\)\)/);
  assert.equal(after.size, 9);
  assert.throws(() => projectFiles(manifest.targets.map(() => Buffer.from('UNKNOWN'))), /NATIVE_KOTLIN_FIXTURE_UNKNOWN_SUPPLIER/);
});

test('KOTLIN-OVERLAY-09 Windows named dev0 keeps full descriptor and nonzero device checks', (t) => {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  const helperPath = require.resolve(path.join(app, 'plugins/kotlin-declaration-overlay.cjs'));
  const priorModule = require.cache[helperPath];
  const originalLstat = fs.lstatSync, originalFstat = fs.fstatSync, originalOpen = fs.openSync;
  try {
    Object.defineProperty(process, 'platform', { ...platform, value: 'win32' });
    delete require.cache[helperPath];
    const windowsHelper = require(helperPath);
    for (const scenario of ['named-zero', 'named-nonzero-drift', 'fd-dev-drift']) {
      const { dir, files } = overlayFixture(t), selected = files.at(-1);
      let selectedFd, observations = 0;
      fs.openSync = function (file, ...args) {
        const fd = originalOpen(file, ...args); if (file === selected) selectedFd = fd; return fd;
      };
      fs.lstatSync = function (file, ...args) {
        const value = originalLstat(file, ...args);
        return file === selected ? new Proxy(value, { get(target, key) {
          return key === 'dev' ? scenario === 'named-nonzero-drift' ? value.dev + 1n : 0n : Reflect.get(target, key);
        } }) : value;
      };
      fs.fstatSync = function (fd, ...args) {
        const value = originalFstat(fd, ...args);
        return fd === selectedFd && ++observations > 1 && scenario === 'fd-dev-drift'
          ? new Proxy(value, { get: (target, key) => key === 'dev' ? value.dev + 1n : Reflect.get(target, key) }) : value;
      };
      try {
        if (scenario === 'named-zero') {
          assert.equal(windowsHelper.applyKotlinDeclarations(dir).changed, 6);
          assertKotlinOverlay(dir);
        } else assert.throws(() => windowsHelper.applyKotlinDeclarations(dir), /KOTLIN_OVERLAY_(NAMED|PATH|DESCRIPTOR)/, scenario);
      } finally { fs.lstatSync = originalLstat; fs.fstatSync = originalFstat; fs.openSync = originalOpen; }
      assertNoOverlayTemps(dir);
    }
  } finally {
    fs.lstatSync = originalLstat; fs.fstatSync = originalFstat; fs.openSync = originalOpen;
    Object.defineProperty(process, 'platform', platform);
    require.cache[helperPath] = priorModule;
  }
});

test('KOTLIN-OVERLAY-10 every copied supplier declaration retains its exact attribution and bytes', () => {
  const directory = path.join(repo, 'scripts/mobile/fixtures/android-kotlin-declarations');
  const provenance = JSON.parse(readFileSync(path.join(directory, 'supplier-provenance.json')));
  assert.equal(provenance.reactNativeCatalogOriginalCopyrightAndMitHeaderRetained, false);
  assert.equal(provenance.targetCount, 6);
  assert.equal(provenance.allSixFixtureBytesMatchOfficialIntegrityPinnedArchives, true);
  assert.equal(provenance.currentSixTargetClaimComposesHistoricalFiveAndFreshSixth, true);
  const historical = provenance.historicalFiveTargetVerification;
  assert.equal(historical.targetCount, 5);
  assert.equal(historical.allFiveFixtureBytesMatchOfficialIntegrityPinnedArchives, true);
  assert.deepEqual(historical.fixtures, ['1-original.txt', '2-original.txt', '3-original.txt', '4-original.txt', '5-original.txt']);
  assert.equal(historical.archiveEntries, 1633); assert.equal(historical.readBytes, 35351973);
  assert.equal(historical.seconds, 0.12007837486453354);
  for (const key of ['archiveEntries', 'readBytes', 'seconds']) assert.equal(key in provenance, false);
  const fresh = provenance.freshSixthTargetVerification, target6 = kotlinOverlay.policy.targets.at(-1);
  assert.equal(fresh.fixture, target6.fixture); assert.equal(fresh.package, target6.package);
  assert.equal(fresh.version, kotlinOverlay.policy.packages[fresh.package].version);
  assert.equal(fresh.resolved, kotlinOverlay.policy.packages[fresh.package].resolved);
  assert.equal(fresh.integrity, kotlinOverlay.policy.packages[fresh.package].integrity);
  const supplier = provenance.packages.find(row => row.package === fresh.package);
  assert.equal(fresh.archiveSha256, supplier.archiveSha256); assert.equal(fresh.archiveSizeBytes, supplier.archiveSizeBytes);
  assert.equal(fresh.member, 'package/' + target6.relative);
  assert.equal(fresh.memberSha256, target6.beforeSha256); assert.equal(fresh.memberSizeBytes, target6.beforeSize);
  assert.equal(fresh.proofSha256, '4e9e2f25808574797080d4238b8ec30a8d7ef3f24183665997400e6aedf7b9c7');
  assert.equal(fresh.proofSizeBytes, 1300);
  for (const key of ['verifiedInputBufferTransferredDirectly', 'exclusiveFixtureReadbackHashAndFull9', 'all2DescriptorsClosedEbAdf'])
    assert.equal(fresh[key], true);
  assert.equal(provenance.supplierNotices.length, 4);
  for (const target of kotlinOverlay.policy.targets) {
    const matches = provenance.supplierNotices.filter(row => row.package === target.package && row.appliesTo.includes(target.fixture));
    assert.equal(matches.length, 1, target.fixture);
    const notice = matches[0], bytes = readFileSync(path.join(directory, notice.fixture));
    assert.equal(digest(bytes), notice.sha256); assert.equal(bytes.length, notice.sizeBytes);
    assert.match(bytes.toString('utf8'), /Permission is hereby granted/);
    assert.equal(digest(readFileSync(path.join(directory, target.fixture))), target.beforeSha256);
  }
  const rn = provenance.supplierNotices.find(row => row.package === '@react-native/gradle-plugin');
  assert.equal(rn.officialGitHead, '5c35c82cf7dd322bf94d47501508c3de975c077b');
  assert.equal(rn.sha256, 'da6d3703ed11cbe42bd212c725957c98da23cbff1998c05fa4b3d976d1a58e93');
  assert.match(readFileSync(path.join(directory, rn.fixture), 'utf8'), /Meta Platforms/);
  const names = readdirSync(directory).sort().map(name => 'scripts/mobile/fixtures/android-kotlin-declarations/' + name);
  const attrs = execFileSync('git', ['check-attr', 'text', '--', ...names], { cwd: repo, encoding: 'utf8', timeout: 5000 });
  assert.equal(attrs, names.map(name => name + ': text: unset\n').join(''));
});

test('KOTLIN-OVERLAY-11 declared Kotlin matches both published compiler plugins without changing their runtimes', (t) => {
  const directory = path.join(repo, 'scripts/mobile/fixtures/android-kotlin-declarations');
  const compatibility = JSON.parse(readFileSync(path.join(directory, 'compiler-compatibility.json')));
  assert.equal(compatibility.kotlinVersion, kotlinOverlay.policy.kotlinVersion);
  assert.equal(compatibility.kotlinVersion, '2.4.20');
  assert.equal(compatibility.supersededProjectPin, '2.4.21');
  assert.equal(compatibility.security.firstFixed, '2.4.20-Beta1');
  assert.equal(compatibility.security.maintainerFix, 'bf51df665b458fda7c3eaf436c4d88dc119d7ec6');
  const { dir } = overlayFixture(t);
  kotlinOverlay.applyKotlinDeclarations(dir);
  const supplier = readFileSync(path.join(dir, 'node_modules/expo-modules-core/expo-module-gradle-plugin/build.gradle.kts'), 'utf8');
  const published = compatibility.compilerPlugins.map(row => {
    const bytes = readFileSync(path.join(directory, row.metadata.fixture));
    assert.equal(digest(bytes), row.metadata.sha256); assert.equal(bytes.length, row.metadata.sizeBytes);
    assert.equal(row.metadata.url, `https://repo.maven.apache.org/maven2/${row.group.replaceAll('.', '/')}/${row.module}/maven-metadata.xml`);
    const xml = bytes.toString('utf8');
    assert.doesNotMatch(xml, /<!DOCTYPE|<!ENTITY/i);
    assert.ok(xml.includes(`<groupId>${row.group}</groupId>`));
    assert.ok(xml.includes(`<artifactId>${row.module}</artifactId>`));
    const versions = [...xml.matchAll(/<version>([^<]+)<\/version>/g)].map(match => match[1]);
    assert.equal(new Set(versions).size, versions.length);
    // These declarations feed the actual KotlinCompilerPluginSupportPlugin
    // providers' ${base}-${project.getKotlinPluginVersion()} coordinates.
    const declaration = `implementation("${row.group}:${row.declaredGradlePlugin}:${row.pluginVersion}")`;
    assert.equal(supplier.split(declaration).length - 1, 1);
    return { ...row, versions };
  });
  const derive = kotlin => published.map(row => {
    const version = `${row.pluginVersion}-${kotlin}`;
    assert.ok(row.versions.includes(version), 'KOTLIN_COMPILER_PLUGIN_VERSION_UNPUBLISHED');
    return `${row.group}:${row.module}:${version}`;
  });
  assert.deepEqual(derive(kotlinOverlay.policy.kotlinVersion), [
    'io.github.expo.pika:pika-compiler:1.1.0-2.4.20',
    'io.github.expo:expo-modules-v2-compiler-plugin:0.2.6-2.4.20'
  ]);
  // Reproduce the failed candidate's exact missing coordinate derivation.
  assert.throws(() => derive('2.4.21'), /KOTLIN_COMPILER_PLUGIN_VERSION_UNPUBLISHED/);
  for (const row of published)
    assert.equal(row.versions.includes(`${row.pluginVersion}-2.4.21`), false);
  assert.equal(readFileSync(path.join(directory, '5-original.txt'), 'utf8').includes('pika-gradle:1.1.0'), true);
  assert.equal(readFileSync(path.join(directory, '5-original.txt'), 'utf8').includes('expo-modules-v2-gradle-plugin:0.2.6'), true);
});

test('installed RN and Expo use non-debug dev=false bundling and release launcher stubs', () => {
  const gradle = readFileSync(path.join(app, 'node_modules/@react-native/gradle-plugin/react-native-gradle-plugin/src/main/kotlin/com/facebook/react/TaskConfiguration.kt'), 'utf8');
  assert.match(gradle, /if \(!isDebuggableVariant\)/);
  assert.match(gradle, /task\.devEnabled\.set\(false\)/);
  const launcher = readFileSync(path.join(app, 'node_modules/expo-dev-launcher/android/build.gradle'), 'utf8');
  assert.match(launcher, /configureInRelease = findProperty\("expo.devlauncher.configureInRelease"\) == "true"/);
  assert.match(launcher, /java\.srcDir 'src\/disableInRelease\/java'/);
  const xcode = readFileSync(path.join(app, 'node_modules/expo/scripts/react-native-xcode.sh'), 'utf8');
  assert.match(xcode, /\*Debug\*\)[\s\S]*DEV=true[\s\S]*\*\)[\s\S]*DEV=false/);
});

test('build receipt binds exact current source and rejects a stale requested release', async (t) => {
  const { env } = fixture(t);
  const { checkBuildConfig, finishBuild } = await import('./build-acceptance.mjs');
  await withEnv(env, () => {
    const before = checkBuildConfig('android');
    assert.equal(before.appId, plugin.ANDROID_APP_ID);
    assert.equal(before.sourceSha, sha);
    assert.equal(before.devEnabled, false);
    assert.equal(before.privacyPolicy, null);
    const config = { extra: { automatedTest: true, apiOrigin: before.apiOrigin,
      webOrigin: before.webOrigin, releaseSha: sha } };
    assert.throws(() => finishBuild('android', { ...before, sourceFingerprint: 'changed' }, env.CASEOPS_MOBILE_ANDROID_CA_FILE, config), /SOURCE_OR_CONFIGURATION_CHANGED_DURING_BUILD/);
    assert.throws(() => finishBuild('android', before, env.CASEOPS_MOBILE_ANDROID_CA_FILE,
      { extra: { ...config.extra, automatedTest: false } }), /EMBEDDED_MARKER_REQUIRED/);
    assert.throws(() => finishBuild('android', before, env.CASEOPS_MOBILE_ANDROID_CA_FILE,
      { extra: { ...config.extra, privacyPolicy: { url: 'https://publisher.contract-fixture.org/privacy', version: 'synthetic-v1', sha256: 'a'.repeat(64) } } }), /EMBEDDED_PRIVACY_POLICY_MISMATCH/);
    const receipt = finishBuild('android', before, env.CASEOPS_MOBILE_ANDROID_CA_FILE, config);
    assert.equal(receipt.binaryHash, digest(certificate)); // synthetic file, not APK acceptance.
  });
  await withEnv({ ...env, CASEOPS_MOBILE_RELEASE_SHA: '0'.repeat(40) }, () => {
    assert.throws(() => checkBuildConfig('android'), /CURRENT_SOURCE_SHA_REQUIRED/);
  });
  // Expo caches dynamic config in-process. Each real builder owns one platform;
  // use a new child rather than reuse the earlier Android module instance.
  const iosScript = `import assert from 'node:assert/strict';
import {checkBuildConfig,finishBuild} from './scripts/mobile/build-acceptance.mjs';
const before=checkBuildConfig('ios');assert.equal(before.privacyPolicy,null);
assert.equal(before.apiOrigin,'https://127.0.0.1:8443');
assert.throws(()=>finishBuild('ios',before,process.argv[1],{ios:{bundleIdentifier:before.appId},extra:{automatedTest:true,apiOrigin:before.apiOrigin,webOrigin:before.webOrigin,releaseSha:before.sourceSha,privacyPolicy:{url:'https://publisher.contract-fixture.org/privacy',version:'synthetic-v1',sha256:'a'.repeat(64)}}}),/EMBEDDED_PRIVACY_POLICY_MISMATCH/);`;
  const ios = spawnSync(process.execPath, ['--input-type=module', '-e', iosScript, env.CASEOPS_MOBILE_ANDROID_CA_FILE], {
    cwd: repo, encoding: 'utf8', timeout: 30000, env: cleanEnv({ CASEOPS_MOBILE_BUILD_PROFILE: plugin.IOS_PROFILE,
      CASEOPS_MOBILE_AUTOMATED_TEST: '1', CASEOPS_MOBILE_RELEASE_SHA: sha,
      EXPO_PUBLIC_API_ORIGIN: 'https://127.0.0.1:8443', EXPO_PUBLIC_WEB_ORIGIN: 'https://127.0.0.1:3443' }),
  });
  assert.equal(ios.status, 0, ios.stdout + ios.stderr);
});

test('build wrappers never start Metro, use distinct standalone tasks and retain raw logs', () => {
  const android = readFileSync(new URL('./build-android-local-acceptance.ps1', import.meta.url), 'utf8');
  const entry = readFileSync(new URL('./build-ios-simulator-acceptance.sh', import.meta.url), 'utf8');
  const ios = readFileSync(new URL('./ios-simulator-build.sh', import.meta.url), 'utf8');
  assert.match(entry, /IOS_HOST_REVIEWED_ENTRY/);
  assert.match(entry, /--input-type=module -e/);
  assert.doesNotMatch(entry, /pod install|xcodebuild|prebuild/);
  assert.match(android, /:app:assembleLocalAcceptance/);
  assert.match(android, /& \$Command @Arguments/);
  assert.match(android, /GetEntry\('assets\/index.android.bundle'\)/);
  assert.match(android, /application-debuggable/);
  assert.match(ios, /-configuration Release/);
  assert.match(ios, /CODE_SIGNING_ALLOWED=YES/);
  assert.match(ios, /CODE_SIGN_IDENTITY=-/);
  assert.match(ios, /CODE_SIGN_INJECT_BASE_ENTITLEMENTS=YES/);
  assert.doesNotMatch(ios, /CODE_SIGNING_ALLOWED=NO|CODE_SIGNING_REQUIRED=NO/);
  assert.match(ios, /test -s "\$app\/main.jsbundle"/);
  for (const script of [android, ios]) {
    assert.doesNotMatch(script, /expo[^\n]* start |Set-ExecutionPolicy|ExecutionPolicy Bypass|--insecure|NODE_TLS_REJECT_UNAUTHORIZED|allowProvisioningUpdates/);
    assert.match(script, /Raw build evidence retained/);
  }
});

test('receipt writer creates UTF-8 JSON exclusively and refuses evidence overwrite', (t) => {
  const { dir, env } = fixture(t);
  const output = path.join(dir, 'before.json');
  const args = ['scripts/mobile/build-acceptance.mjs', 'check', 'android', output];
  execFileSync(process.execPath, args, { cwd: repo, env: cleanEnv(env), stdio: 'pipe' });
  assert.equal(JSON.parse(readFileSync(output, 'utf8')).automatedTest, true);
  const original = readFileSync(output);
  const again = spawnSync(process.execPath, args, { cwd: repo, env: cleanEnv(env), encoding: 'utf8' });
  assert.notEqual(again.status, 0);
  assert.match(again.stderr, /EEXIST/);
  assert.deepEqual(readFileSync(output), original);
});

for (const shell of ['powershell.exe', 'pwsh.exe']) {
  test(`Windows wrapper parses and forwards native drive-letter arguments in ${shell}`, { skip: process.platform !== 'win32' }, (t) => {
    const { dir } = fixture(t);
    const wrapper = fileURLToPath(new URL('./build-android-local-acceptance.ps1', import.meta.url));
    const quote = (value) => `'${value.replaceAll("'", "''")}'`;
    const argument = 'C:/explicit path/QA input/public-ca.pem';
    const script = `
$ErrorActionPreference = 'Stop'
$tokens = $null
$parseErrors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile(${quote(wrapper)}, [ref]$tokens, [ref]$parseErrors)
if ($parseErrors.Count -ne 0) { throw 'WRAPPER_PARSE_FAILED' }
$definition = $ast.Find({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Invoke-BuildCommand' }, $true)
. ([scriptblock]::Create($definition.Extent.Text))
$run = ${quote(dir)}
$nativeArguments = @('-e', 'process.stdout.write(JSON.stringify(process.argv.slice(1)))', ${quote(argument)})
Invoke-BuildCommand ${quote(process.execPath)} $nativeArguments 'argv.log' | Out-Null
Invoke-BuildCommand ${quote(process.execPath)} @('-e', 'process.stderr.write(''SUCCESS_STDERR''); process.exit(0)') 'stderr.log' | Out-Null
$rejected = $false
try {
    Invoke-BuildCommand ${quote(process.execPath)} @('-e', 'process.stderr.write(''FAILED_STDERR''); process.exit(7)') 'failure.log' | Out-Null
} catch { $rejected = $true }
[pscustomobject]@{
    received = @((Get-Content -LiteralPath (Join-Path $run 'argv.log') -Raw | ConvertFrom-Json))
    stderrRetained = (Get-Content -LiteralPath (Join-Path $run 'stderr.log') -Raw).Contains('SUCCESS_STDERR')
    failureRetained = (Get-Content -LiteralPath (Join-Path $run 'failure.log') -Raw).Contains('FAILED_STDERR')
    failedExitRejected = $rejected
} | ConvertTo-Json
`;
    const stdout = execFileSync(shell, ['-NoProfile', '-NonInteractive', '-Command', script], {
      encoding: 'utf8', timeout: 15000, windowsHide: true,
    });
    assert.deepEqual(JSON.parse(stdout.trim()), { received: [argument], stderrRetained: true,
      failureRetained: true, failedExitRejected: true });
  });
}

test('cross-platform profile guards reject prebuilding the wrong native platform', async (t) => {
  const { env, dir } = fixture(t);
  await withEnv(env, async () => {
    const config = plugin({ name: 'CaseOps', slug: 'caseops-mobile' });
    await assert.rejects(() => config.mods.ios.dangerous({ ...config, modResults: {},
      modRequest: { projectRoot: dir, platformProjectRoot: path.join(dir, 'ios'), platform: 'ios', modName: 'dangerous' } }),
    /ANDROID_ACCEPTANCE_CANNOT_PREBUILD_IOS/);
  });
  await withEnv({ CASEOPS_MOBILE_BUILD_PROFILE: plugin.IOS_PROFILE,
    CASEOPS_MOBILE_AUTOMATED_TEST: '1', CASEOPS_MOBILE_RELEASE_SHA: sha,
    EXPO_PUBLIC_API_ORIGIN: 'https://127.0.0.1:8443', EXPO_PUBLIC_WEB_ORIGIN: 'https://127.0.0.1:3443' }, async () => {
    const config = plugin({ name: 'CaseOps', slug: 'caseops-mobile' });
    await assert.rejects(() => config.mods.android.dangerous({ ...config, modResults: {},
      modRequest: { projectRoot: dir, platformProjectRoot: path.join(dir, 'android'), platform: 'android', modName: 'dangerous' } }),
    /IOS_ACCEPTANCE_CANNOT_PREBUILD_ANDROID/);
  });
});

const REVIEWED_OLD_GRADLE_URL = String.raw`https\://services.gradle.org/distributions/gradle-9.4.1-bin.zip`;
const REVIEWED_PREVIOUS_GRADLE_URL = String.raw`https\://services.gradle.org/distributions/gradle-9.9.2-bin.zip`;
const REVIEWED_NEW_GRADLE_URL = String.raw`https\://services.gradle.org/distributions/gradle-9.9.4-bin.zip`;
const REVIEWED_OLD_GRADLE_SHA = '2ab2958f2a1e51120c326cad6f385153bb11ee93b3c216c5fccebfdfbb7ec6cb';
const REVIEWED_PREVIOUS_GRADLE_SHA = '971fcd7150ca4ba04852c0b2ca0d2d0ab9468e14b03473eab19528809914c76b';
const REVIEWED_NEW_GRADLE_SHA = 'b2e9488498a2495d12f499d55c9a16fc48b1961ef051d384e13276e333de9f9b';
function wrapperFixture(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'caseops-reviewed-gradle-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'gradle/wrapper/gradle-wrapper.properties');
  mkdirSync(path.dirname(file), { recursive: true });
  return { root, file };
}
test('reviewed Gradle wrapper transition preserves unrelated properties and is idempotent', t => {
  const { root, file } = wrapperFixture(t);
  for (const [url, checksum] of [
    [REVIEWED_OLD_GRADLE_URL, ''],
    [REVIEWED_OLD_GRADLE_URL, `distributionSha256Sum=${REVIEWED_OLD_GRADLE_SHA}\n`],
    [REVIEWED_PREVIOUS_GRADLE_URL, `distributionSha256Sum=${REVIEWED_PREVIOUS_GRADLE_SHA}\n`],
  ]) {
    const unrelated = '# public template\nnetworkTimeout=10000\nvalidateDistributionUrl=true\n';
    writeFileSync(file, `${unrelated}distributionUrl=${url}\n${checksum}`);
    plugin.pinGradleWrapper(root);
    const expected = `${unrelated}distributionUrl=${REVIEWED_NEW_GRADLE_URL}\ndistributionSha256Sum=${REVIEWED_NEW_GRADLE_SHA}\n`;
    assert.equal(readFileSync(file, 'utf8'), expected);
    plugin.pinGradleWrapper(root);
    assert.equal(readFileSync(file, 'utf8'), expected);
  }
});
test('reviewed Gradle wrapper rejects unknown source and ambiguous or incorrect checksums before mutation', t => {
  const { root, file } = wrapperFixture(t);
  for (const input of [
    'distributionUrl=https://unreviewed.invalid/gradle.zip\n',
    `distributionUrl=${REVIEWED_OLD_GRADLE_URL}\n distributionUrl=https://unreviewed.invalid/gradle.zip\n`,
    `distributionUrl=${REVIEWED_OLD_GRADLE_URL}\ndistributionUrl:https://unreviewed.invalid/gradle.zip\n`,
    `distributionUrl=${REVIEWED_OLD_GRADLE_URL}\ndistribution\\Url=https://unreviewed.invalid/gradle.zip\n`,
    `distributionUrl=${REVIEWED_OLD_GRADLE_URL}\ndistributionUrl=${REVIEWED_OLD_GRADLE_URL}\n`,
    `distributionUrl=${REVIEWED_OLD_GRADLE_URL}\ndistributionSha256Sum=${'0'.repeat(64)}\n`,
    `distributionUrl=${REVIEWED_PREVIOUS_GRADLE_URL}\n`,
    `distributionUrl=${REVIEWED_PREVIOUS_GRADLE_URL}\ndistributionSha256Sum=${REVIEWED_NEW_GRADLE_SHA}\n`,
    `distributionUrl=${REVIEWED_NEW_GRADLE_URL}\n`,
    `distributionUrl=${REVIEWED_NEW_GRADLE_URL}\ndistributionSha256Sum=${REVIEWED_OLD_GRADLE_SHA}\n`,
    `distributionUrl=${REVIEWED_NEW_GRADLE_URL}\ndistributionSha256Sum=${REVIEWED_NEW_GRADLE_SHA}\ndistributionSha256Sum=${REVIEWED_NEW_GRADLE_SHA}\n`,
  ]) {
    writeFileSync(file, input);
    assert.throws(() => plugin.pinGradleWrapper(root));
    assert.equal(readFileSync(file, 'utf8'), input);
  }
});
test('reviewed Gradle wrapper rejects missing and oversized input without changing other files', t => {
  const { root, file } = wrapperFixture(t);
  assert.throws(() => plugin.pinGradleWrapper(root), { code: 'ENOENT' });
  writeFileSync(file, 'x'.repeat(32769));
  assert.throws(() => plugin.pinGradleWrapper(root), /GRADLE_WRAPPER_OWNED_REGULAR_INPUT/);
  assert.equal(readFileSync(file, 'utf8'), 'x'.repeat(32769));
});
