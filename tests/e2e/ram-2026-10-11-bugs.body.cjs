// @ts-check
// Run-only bodies for ram-2026-10-11-bugs.spec.ts. Its declarations, titles and fixtures stay in the spec;
// this module loads only when a test runs (see the spec's body() loader).
"use strict";

const { spawnSync } = require("node:child_process");
const { fixtureProcessEvidence, reviewDriveSupervisor, DRIVE_ISOLATION_UNIT_NAMES, FIXTURE_EVIDENCE_MAX_BYTES, persistFixtureProcessEvidence } = require("./support/fixture-process");
const { expect } = require("@playwright/test");
const { e2eEnv } = require("./support/env");
const { requireFixtureDatabaseUrl } = require("./support/fixture-database");
const { localTransportHeaders, noPaidProviderHeaders } = require("./support/cost-controls");
const { createHash } = require("node:crypto");
const { readFile, readdir } = require("node:fs/promises");

/**
 * @template T0
 * @typedef {import("node:child_process").SpawnSyncReturns<T0>} SpawnSyncReturns
 */

const ownedSqlite = "sqlite+pysqlite:///owned/caseops-e2e.db";

/** @returns {SpawnSyncReturns<string>} */ function processFixture(stdout = "", stderr = "") {
  return { pid: 17, status: 0, signal: null, output: [null, stdout, stderr], stdout, stderr };
}

/** @returns {string} */ function driveUnitTranscript(failed = false) {
  const units = DRIVE_ISOLATION_UNIT_NAMES.map((name, index) =>
    `${name} (test_drive_import_emulator.DriveImportIsolationTests.${name}) ... ${failed && index === 0 ? "FAIL" : "ok"}`,
  );
  const failure = failed ? [
    "=".repeat(70),
    `FAIL: ${DRIVE_ISOLATION_UNIT_NAMES[0]} (test_drive_import_emulator.DriveImportIsolationTests.${DRIVE_ISOLATION_UNIT_NAMES[0]})`,
    "-".repeat(70),
    "Traceback (most recent call last):",
    '  File "tests/e2e/support/oauth/test_drive_import_emulator.py", line 1, in fixture',
    '    raise RuntimeError("Offline Drive source identity or download bounds changed.")',
    "RuntimeError: Offline Drive source identity or download bounds changed.",
    "",
  ] : [];
  return [...units, "", ...failure, "-".repeat(70),
    `Ran ${DRIVE_ISOLATION_UNIT_NAMES.length} tests in 0.125s`, "", failed ? "FAILED (failures=1)" : "OK", ""].join("\n");
}

function driveSupervisorEvents() {
  const ids = DRIVE_ISOLATION_UNIT_NAMES.map((name) => `test_drive_import_emulator.DriveImportIsolationTests.${name}`);
  return [
    { event: "supervisor_started", pattern: "test_drive_import_emulator.py", deadline_seconds: 50 },
    { event: "child_started", pid: 17, source_sha256: "a".repeat(64) },
    { event: "collection", test_ids: ids },
    ...ids.flatMap((id) => [{ event: "test_started", test_id: id }, { event: "test_finished", test_id: id }]),
    { event: "unittest_finished", tests_run: ids.length, failures: 0, errors: 0, skipped: 0 },
    { event: "cleanup_started", pid: 17 }, { event: "cleanup_kill_sent", pid: 17 },
    { event: "supervisor_finished", exit_code: 0, reason: "child_exited", tree_reaped: true,
      child_exit_code: 0, duration_seconds: 0.125 },
  ];
}

/** @param {Array<object>} events */ function supervisorOutput(events) {
  return events.map((event) => "CASEOPS_FIXTURE_EVENT " + JSON.stringify(event)).join("\n") + "\n";
}

/**
 * "fixture receipt distinguishes a nonzero exit from a timeout"
 */
function fixtureReceiptDistinguishesANonzeroExit() {
  const result = spawnSync(process.execPath, ["-e", "process.stderr.write('fixture rejected'); process.exit(7)"], { encoding: "utf8", timeout: 5_000 });
  const evidence = JSON.parse(fixtureProcessEvidence(result, new Date().toISOString(), 10));
  expect(evidence.exit_code).toBe(7);
  expect(evidence.error).toBeNull();
  expect(evidence.signal).toBeNull();
  expect(evidence.stderr).toBe("fixture rejected");
}

/**
 * "fixture receipt retains the native timeout code and signal"
 */
function fixtureReceiptRetainsTheNativeTimeout() {
  const result = spawnSync(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { encoding: "utf8", timeout: 100 });
  const evidence = JSON.parse(fixtureProcessEvidence(result, new Date().toISOString(), 100));
  expect(evidence.exit_code).toBeNull();
  expect(evidence.error.code).toBe("ETIMEDOUT");
  expect(evidence.signal).toBeTruthy();
}

/**
 * "fixture receipt excludes signed tokens without losing failure evidence"
 */
function fixtureReceiptExcludesSignedTokensWithout() {
  const result = spawnSync(process.execPath, ["-e", "process.stdout.write('signed-fixture-token'); process.stderr.write('diagnostic');"], { encoding: "utf8", timeout: 5_000 });
  const evidenceText = fixtureProcessEvidence(result, new Date().toISOString(), 10, false);
  const evidence = JSON.parse(evidenceText);
  expect(evidence.exit_code).toBe(0);
  expect(evidence.stdout_bytes).toBe(20);
  expect(evidence.stderr).toBe("diagnostic");
  expect(evidenceText).not.toContain("signed-fixture-token");
}

/**
 * "loopback web responses explicitly close completed connections"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "request" | "baseURL">} fixtures
 */
async function loopbackWebResponsesExplicitlyCloseCompleted({ request, baseURL }) {
  const origin = new URL(/** @type {NonNullable<typeof baseURL>} */ (baseURL));
  expect(origin.protocol).toBe("http:");
  expect(["127.0.0.1", "localhost", "[::1]"]).toContain(origin.hostname);
  for (let index = 0; index < 3; index++) {
    const response = await request.get("/api/release-identity");
    expect(response.status()).toBe(200);
    expect(response.headers().connection).toBe("close");
    expect((await response.json()).release_sha).toBe(e2eEnv.CASEOPS_RELEASE_SHA);
  }
}

/**
 * "fixture database rejects ${label}"
 * @param {{ value: string }} captured
 */
function fixtureDatabaseRejects({ value }) {
  expect(() => requireFixtureDatabaseUrl(value, ownedSqlite)).toThrow();
}

/**
 * "fixture database accepts ${label}"
 * @param {{ value: string }} captured
 */
function fixtureDatabaseAccepts({ value }) {
  expect(() => requireFixtureDatabaseUrl(value, ownedSqlite)).not.toThrow();
}

/**
 * "transport header policy is local-only and preserves provider isolation"
 */
function transportHeaderPolicyIsLocalOnly() {
  for (const origin of ["http://127.0.0.1:3100", "http://localhost:3100", "http://[::1]:3100"]) {
    expect(localTransportHeaders(origin)).toEqual({ ...noPaidProviderHeaders, Connection: "close" });
  }
  for (const origin of ["https://caseops.ai", "http://public.example", "https://localhost:3100"]) {
    expect(localTransportHeaders(origin)).toEqual(noPaidProviderHeaders);
  }
}

/**
 * "resolved browser headers retain the authoritative no-paid marker"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, never>} fixtures
 * @param {import("@playwright/test").TestInfo} testInfo
 */
function resolvedBrowserHeadersRetainTheAuthoritative({}, testInfo) {
  const headers = testInfo.project.use.extraHTTPHeaders;
  expect(headers?.["X-CaseOps-Automated-Test"]).toBe("no-paid-providers");
  const origin = new URL(/** @type {NonNullable<typeof testInfo.project.use.baseURL>} */ (testInfo.project.use.baseURL));
  const loopback = origin.protocol === "http:"
    && ["127.0.0.1", "localhost", "[::1]"].includes(origin.hostname);
  expect(headers?.Connection).toBe(loopback ? "close" : undefined);
}

/**
 * "fixture database refuses SQLite in Docker acceptance"
 */
function fixtureDatabaseRefusesSqliteInDocker() {
  expect(() => requireFixtureDatabaseUrl(ownedSqlite, "")).toThrow();
}

/**
 * "fixture database refuses an empty destination when SQLite is disabled"
 */
function fixtureDatabaseRefusesAnEmptyDestination() {
  expect(() => requireFixtureDatabaseUrl("", "")).toThrow();
}

/**
 * "Drive supervisor evidence requires the exact completed inventory and owned cleanup"
 */
function driveSupervisorEvidenceRequiresTheExact() {
  const output = supervisorOutput(driveSupervisorEvents());
  expect(reviewDriveSupervisor(output)).toEqual({
    event: "drive_supervision_reviewed", complete: true, stdout_bytes: Buffer.byteLength(output),
    stdout_sha256: createHash("sha256").update(output).digest("hex"), source_sha256: "a".repeat(64),
    unit_ids: DRIVE_ISOLATION_UNIT_NAMES.map((name) => `test_drive_import_emulator.DriveImportIsolationTests.${name}`),
    tree_reaped: true,
  });
}

/**
 * "Drive supervisor evidence cannot turn missing, failed or orphaned execution into success"
 */
function driveSupervisorEvidenceCannotTurnMissing() {
  const original = driveSupervisorEvents();
  const last = /** @type {{ event: string; test_id: string; } | { event: string; pattern: string; deadline_seconds: number; pid?: undefined; source_sha256?: undefined; test_ids?: undefined; tests_run?: undefined; failures?: undefined; errors?: undefined; skipped?: undefined; exit_code?: undefined; reason?: undefined; tree_reaped?: undefined; child_exit_code?: undefined; duration_seconds?: undefined; } | { event: string; pid: number; source_sha256: string; pattern?: undefined; deadline_seconds?: undefined; test_ids?: undefined; tests_run?: undefined; failures?: undefined; errors?: undefined; skipped?: undefined; exit_code?: undefined; reason?: undefined; tree_reaped?: undefined; child_exit_code?: undefined; duration_seconds?: undefined; } | { event: string; test_ids: string[]; pattern?: undefined; deadline_seconds?: undefined; pid?: undefined; source_sha256?: undefined; tests_run?: undefined; failures?: undefined; errors?: undefined; skipped?: undefined; exit_code?: undefined; reason?: undefined; tree_reaped?: undefined; child_exit_code?: undefined; duration_seconds?: undefined; } | { event: string; tests_run: number; failures: number; errors: number; skipped: number; pattern?: undefined; deadline_seconds?: undefined; pid?: undefined; source_sha256?: undefined; test_ids?: undefined; exit_code?: undefined; reason?: undefined; tree_reaped?: undefined; child_exit_code?: undefined; duration_seconds?: undefined; } | { event: string; pid: number; pattern?: undefined; deadline_seconds?: undefined; source_sha256?: undefined; test_ids?: undefined; tests_run?: undefined; failures?: undefined; errors?: undefined; skipped?: undefined; exit_code?: undefined; reason?: undefined; tree_reaped?: undefined; child_exit_code?: undefined; duration_seconds?: undefined; } | { event: string; exit_code: number; reason: string; tree_reaped: boolean; child_exit_code: number; duration_seconds: number; pattern?: undefined; deadline_seconds?: undefined; pid?: undefined; source_sha256?: undefined; test_ids?: undefined; tests_run?: undefined; failures?: undefined; errors?: undefined; skipped?: undefined; }} */ (original.at(-1));
  for (const events of [
    original.slice(0, -1), original.filter((event) => event.event !== "collection"),
    [...original.slice(0, -1), { ...last, tree_reaped: false }],
    [...original.slice(0, -1), { ...last, exit_code: 124, reason: "deadline_exceeded" }],
    [...original.slice(0, -1), { ...last, duration_seconds: 57 }],
    [...original, last], [...original.slice(0, 3), ...original.slice(5)],
    original.map((event) => event.event === "unittest_finished" ? { ...event, skipped: 1 } : event),
    original.map((event) => event.event === "test_finished" ? { ...event, test_id: "unreviewed" } : event),
    original.map((event) => event.event === "cleanup_started" ? { ...event, pid: 18 } : event),
    original.map((event) => event.event === "cleanup_kill_sent" ? { ...event, pid: 18 } : event),
    original.map((event) => event.event === "cleanup_started" ? { event: event.event } : event),
    original.map((event) => event.event === "cleanup_kill_sent" ? { event: event.event } : event),
  ]) {
    expect(reviewDriveSupervisor(supervisorOutput(events))).toMatchObject({
      complete: false, source_sha256: null, unit_ids: [], tree_reaped: null,
    });
  }
}

/**
 * "Drive supervisor evidence rejects unbounded or unrecognized output and retains no private field"
 */
function driveSupervisorEvidenceRejectsUnboundedOr() {
  for (const output of ["", "not an event", "CASEOPS_FIXTURE_EVENT []", "CASEOPS_FIXTURE_EVENT {",
    "x".repeat(FIXTURE_EVIDENCE_MAX_BYTES + 1)]) {
    expect(() => reviewDriveSupervisor(output)).toThrow();
  }
  const events = driveSupervisorEvents().map((event) => ({ ...event, password: "must-not-be-retained" }));
  expect(JSON.stringify(reviewDriveSupervisor(supervisorOutput(events)))).not.toContain("must-not-be-retained");
  expect(() => reviewDriveSupervisor('CASEOPS_FIXTURE_EVENT {"password":"must-not-be-retained",'))
    .toThrow(/^Invalid Drive supervisor JSON\.$/);
}

/**
 * "persisted fixture receipts retain selected metadata without private output"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, never>} fixtures
 * @param {import("@playwright/test").TestInfo} testInfo
 */
async function persistedFixtureReceiptsRetainSelectedMetadata({}, testInfo) {
  const privateValue = "never-retain-fixture-output";
  const result = processFixture(privateValue, `Authorization: Bearer ${privateValue}`);
  result.status = null;
  result.signal = "SIGTERM";
  result.error = Object.assign(new Error(`private query: ${privateValue}`), {
    name: privateValue, code: "ETIMEDOUT", errno: -110, syscall: `spawnSync ${privateValue}`,
  });
  const info = {
    testId: testInfo.testId,
    project: { ...testInfo.project, use: { ...testInfo.project.use,
      baseURL: `https://private.example/?q=${privateValue}`,
      extraHTTPHeaders: { Authorization: `Bearer ${privateValue.repeat(FIXTURE_EVIDENCE_MAX_BYTES)}` },
    } },
    outputPath: testInfo.outputPath.bind(testInfo), attach: testInfo.attach.bind(testInfo),
  };
  const saved = await persistFixtureProcessEvidence(info, "selection-fixture-process", result, new Date().toISOString(), 100);
  const bytes = await readFile(saved.receiptPath, "utf8");
  const receipt = JSON.parse(bytes);
  expect(bytes).toBe(saved.receipt);
  expect(Buffer.byteLength(bytes)).toBeLessThan(FIXTURE_EVIDENCE_MAX_BYTES);
  expect(receipt).toMatchObject({
    event: "fixture_process_finished", test_id: testInfo.testId, project: testInfo.project.name,
    pid: 17, exit_code: null, signal: "SIGTERM", duration_ms: 100,
    stdout_bytes: Buffer.byteLength(result.stdout), stderr_bytes: Buffer.byteLength(result.stderr),
    error: { name: "Error", code: "ETIMEDOUT", errno: -110 },
  });
  expect(Object.keys(receipt.error).sort()).toEqual(["code", "errno", "name"]);
  expect(receipt).not.toHaveProperty("stdout");
  expect(receipt).not.toHaveProperty("stderr");
  expect(receipt).not.toHaveProperty("arguments");
  expect(receipt).not.toHaveProperty("transcript");
  expect(bytes).not.toContain(privateValue);
  expect(bytes).not.toContain("private.example");
  expect(bytes).not.toContain("Authorization");
  const attachment = testInfo.attachments.find((item) => item.name === "selection-fixture-process");
  expect(attachment?.contentType).toBe("application/json");
  expect(attachment?.body).toBeUndefined();
  expect(attachment?.path).toBeTruthy();
  expect(await readFile(/** @type {string} */ (/** @type {NonNullable<typeof attachment>} */ (attachment).path), "utf8")).toBe(bytes);
}

/**
 * "persisted fixture receipts keep distinct files for repeated calls"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, never>} fixtures
 * @param {import("@playwright/test").TestInfo} testInfo
 */
async function persistedFixtureReceiptsKeepDistinctFiles({}, testInfo) {
  const first = await persistFixtureProcessEvidence(testInfo, "selection-fixture-process", processFixture("first"), new Date().toISOString(), 1);
  const second = await persistFixtureProcessEvidence(testInfo, "selection-fixture-process", processFixture("second"), new Date().toISOString(), 2);
  expect(first.receiptPath).not.toBe(second.receiptPath);
  expect(JSON.parse(first.receipt).evidence_id).not.toBe(JSON.parse(second.receipt).evidence_id);
  expect(await readFile(first.receiptPath, "utf8")).toBe(first.receipt);
  expect(await readFile(second.receiptPath, "utf8")).toBe(second.receipt);
}

/**
 * "persisted fixture receipts reject existing destinations without overwrite"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, never>} fixtures
 * @param {import("@playwright/test").TestInfo} testInfo
 */
async function persistedFixtureReceiptsRejectExistingDestinations({}, testInfo) {
  const first = await persistFixtureProcessEvidence(testInfo, "selection-fixture-process", processFixture(), new Date().toISOString(), 1);
  const reused = {
    testId: testInfo.testId, project: testInfo.project,
    outputPath: () => first.receiptPath, attach: testInfo.attach.bind(testInfo),
  };
  await expect(persistFixtureProcessEvidence(reused, "selection-fixture-process", processFixture(), new Date().toISOString(), 2))
    .rejects.toThrow(/EEXIST/);
  expect(await readFile(first.receiptPath, "utf8")).toBe(first.receipt);
}

/**
 * "persisted Drive evidence retains the exact reviewed-unit transcript and binding"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, never>} fixtures
 * @param {import("@playwright/test").TestInfo} testInfo
 */
async function persistedDriveEvidenceRetainsTheExact({}, testInfo) {
  const first = DRIVE_ISOLATION_UNIT_NAMES[0];
  const output = driveUnitTranscript().replace(
    `${first} (test_drive_import_emulator.DriveImportIsolationTests.${first}) ... ok`,
    `${first} (test_drive_import_emulator.DriveImportIsolationTests.${first}) ... Offline entrypoint diagnostic\nok`,
  ).replace(/\n/g, "\r\n");
  const saved = await persistFixtureProcessEvidence(testInfo, "drive-isolation-process", processFixture("", output), new Date().toISOString(), 125, output);
  const receipt = JSON.parse(await readFile(saved.receiptPath, "utf8"));
  expect(await readFile(/** @type {NonNullable<typeof saved.transcriptPath>} */ (saved.transcriptPath), "utf8")).toBe(output);
  expect(receipt).toMatchObject({ test_id: testInfo.testId, project: testInfo.project.name,
    transcript: { state: "passed", bytes: Buffer.byteLength(output),
      sha256: createHash("sha256").update(output).digest("hex"),
      units: DRIVE_ISOLATION_UNIT_NAMES.map((name) => ({ name, status: "ok" })),
    },
  });
  const attachment = testInfo.attachments.find((item) => item.name === "drive-emulator-isolation");
  expect(attachment?.contentType).toBe("text/plain");
  expect(attachment?.body).toBeUndefined();
  expect(attachment?.path).toBeTruthy();
  expect(await readFile(/** @type {string} */ (/** @type {NonNullable<typeof attachment>} */ (attachment).path), "utf8")).toBe(output);
}

/**
 * "persisted Drive failures retain full reviewed fake-emulator trace"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, never>} fixtures
 * @param {import("@playwright/test").TestInfo} testInfo
 */
async function persistedDriveFailuresRetainFullReviewed({}, testInfo) {
  const first = DRIVE_ISOLATION_UNIT_NAMES[0];
  for (const output of [
    driveUnitTranscript(true),
    driveUnitTranscript(true).replace(
      `${first} (test_drive_import_emulator.DriveImportIsolationTests.${first}) ... FAIL`,
      `${first} (test_drive_import_emulator.DriveImportIsolationTests.${first}) ... \n  ${first} (test_drive_import_emulator.DriveImportIsolationTests.${first}) (boundary='offline') ... FAIL`,
    ),
  ]) {
    const result = processFixture("", output);
    result.status = 1;
    const saved = await persistFixtureProcessEvidence(testInfo, "drive-isolation-process", result, new Date().toISOString(), 125, output);
    const receipt = JSON.parse(await readFile(saved.receiptPath, "utf8"));
    expect(receipt.exit_code).toBe(1);
    expect(receipt.transcript.state).toBe("failed");
    expect(receipt.transcript.units).toHaveLength(DRIVE_ISOLATION_UNIT_NAMES.length);
    expect(receipt.transcript.units[0].status).toBe("FAIL");
    expect(await readFile(/** @type {NonNullable<typeof saved.transcriptPath>} */ (saved.transcriptPath), "utf8")).toBe(output);
    expect(output).toContain("Traceback (most recent call last):");
    expect(output).toContain("RuntimeError: Offline Drive source identity or download bounds changed.");
  }
}

/**
 * "persisted Drive overflow fails admission without truncated success"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, never>} fixtures
 * @param {import("@playwright/test").TestInfo} testInfo
 */
async function persistedDriveOverflowFailsAdmissionWithout({}, testInfo) {
  const output = "x".repeat(FIXTURE_EVIDENCE_MAX_BYTES + 1) + driveUnitTranscript();
  await expect(persistFixtureProcessEvidence(testInfo, "drive-isolation-process", processFixture("", output), new Date().toISOString(), 125, output))
    .rejects.toThrow(/byte_limit.*incomplete/);
  const attachment = testInfo.attachments.find((item) => item.name === "drive-isolation-process");
  const receipt = JSON.parse(await readFile(/** @type {string} */ (/** @type {NonNullable<typeof attachment>} */ (attachment).path), "utf8"));
  expect(receipt.transcript).toMatchObject({ state: "rejected", reason: "byte_limit", file: null,
    bytes: Buffer.byteLength(output), sha256: null });
  expect((await readdir(testInfo.outputDir)).filter((file) => file.startsWith("drive-emulator-isolation-"))).toEqual([]);
  const missing = /** @type {"test_fixture_inventory_is_bounded" | "test_install_rejects_non_e2e_and_cloud_before_touching_application" | "test_provider_cannot_authorize_exchange_or_browse_google" | "test_provider_does_not_allow_cross_fixture_tokens" | "test_provider_enforces_the_captured_version_size_and_deadline" | "test_provider_returns_exact_registered_bytes_only"} */ (DRIVE_ISOLATION_UNIT_NAMES.at(-1));
  const partial = driveUnitTranscript().replace(
    `${missing} (test_drive_import_emulator.DriveImportIsolationTests.${missing}) ... ok\n`, "",
  );
  const before = testInfo.attachments.length;
  await expect(persistFixtureProcessEvidence(testInfo, "drive-isolation-process", processFixture("", partial), new Date().toISOString(), 125, partial))
    .rejects.toThrow(/lacks complete reviewed-unit outcomes.*incomplete/);
  const retained = testInfo.attachments.slice(before).find((item) => item.name === "drive-isolation-process");
  const partialReceipt = JSON.parse(await readFile(/** @type {string} */ (/** @type {NonNullable<typeof retained>} */ (retained).path), "utf8"));
  expect(partialReceipt.transcript.state).toBe("incomplete");
  expect(partialReceipt.transcript.units).toHaveLength(DRIVE_ISOLATION_UNIT_NAMES.length - 1);
  expect(await readFile(testInfo.outputPath(partialReceipt.transcript.file), "utf8")).toBe(partial);
  const staleCount = driveUnitTranscript().replace(
    `Ran ${DRIVE_ISOLATION_UNIT_NAMES.length} tests`, `Ran ${DRIVE_ISOLATION_UNIT_NAMES.length + 1} tests`,
  );
  await expect(persistFixtureProcessEvidence(testInfo, "drive-isolation-process", processFixture("", staleCount),
    new Date().toISOString(), 125, staleCount)).rejects.toThrow(/lacks complete reviewed-unit outcomes.*incomplete/);
}

/**
 * "persisted Drive evidence rejects credential-bearing text before writing streams"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, never>} fixtures
 * @param {import("@playwright/test").TestInfo} testInfo
 */
async function persistedDriveEvidenceRejectsCredentialBearing({}, testInfo) {
  const privateValue = "never-retain-fixture-output";
  for (const prefix of [
    `Authorization: Bearer ${privateValue}`, `access_token=${privateValue}`,
    `CASEOPS_AUTH_SECRET=${privateValue}`, `Cookie: fixture=${privateValue}`,
    `https://private.example/?q=${privateValue}`, `postgresql+psycopg://u:${privateValue}@db/caseops`,
  ]) {
    const before = testInfo.attachments.length;
    const output = `${prefix}\n` + driveUnitTranscript();
    await expect(persistFixtureProcessEvidence(testInfo, "drive-isolation-process", processFixture("", output), new Date().toISOString(), 125, output))
      .rejects.toThrow(/sensitive_output.*incomplete/);
    const attachment = testInfo.attachments.slice(before).find((item) => item.name === "drive-isolation-process");
    const bytes = await readFile(/** @type {string} */ (/** @type {NonNullable<typeof attachment>} */ (attachment).path), "utf8");
    expect(bytes).not.toContain(privateValue);
    expect(JSON.parse(bytes).transcript).toMatchObject({ state: "rejected", reason: "sensitive_output", file: null, sha256: null });
  }
  expect((await readdir(testInfo.outputDir)).filter((file) => file.startsWith("drive-emulator-isolation-"))).toEqual([]);
}

/**
 * "persisted fixture binding rejects private identity data before file creation"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, never>} fixtures
 * @param {import("@playwright/test").TestInfo} testInfo
 */
async function persistedFixtureBindingRejectsPrivateIdentity({}, testInfo) {
  let outputCalls = 0;
  for (const [testId, project] of /** @type {const} */ ([
    ["private?query=fixture", testInfo.project],
    [testInfo.testId, { ...testInfo.project, name: "private?query=fixture" }],
  ])) {
    const info = { testId, project,
      outputPath: /** @param {string[]} segments */ (...segments) => { outputCalls++; return testInfo.outputPath(...segments); },
      attach: testInfo.attach.bind(testInfo),
    };
    await expect(persistFixtureProcessEvidence(info, "selection-fixture-process", processFixture(), new Date().toISOString(), 1))
      .rejects.toThrow("Invalid fixture evidence metadata.");
  }
  expect(outputCalls).toBe(0);
  expect(testInfo.attachments).toEqual([]);
}

module.exports = {
  fixtureReceiptDistinguishesANonzeroExit,
  fixtureReceiptRetainsTheNativeTimeout,
  fixtureReceiptExcludesSignedTokensWithout,
  loopbackWebResponsesExplicitlyCloseCompleted,
  fixtureDatabaseRejects,
  fixtureDatabaseAccepts,
  transportHeaderPolicyIsLocalOnly,
  resolvedBrowserHeadersRetainTheAuthoritative,
  fixtureDatabaseRefusesSqliteInDocker,
  fixtureDatabaseRefusesAnEmptyDestination,
  driveSupervisorEvidenceRequiresTheExact,
  driveSupervisorEvidenceCannotTurnMissing,
  driveSupervisorEvidenceRejectsUnboundedOr,
  persistedFixtureReceiptsRetainSelectedMetadata,
  persistedFixtureReceiptsKeepDistinctFiles,
  persistedFixtureReceiptsRejectExistingDestinations,
  persistedDriveEvidenceRetainsTheExact,
  persistedDriveFailuresRetainFullReviewed,
  persistedDriveOverflowFailsAdmissionWithout,
  persistedDriveEvidenceRejectsCredentialBearing,
  persistedFixtureBindingRejectsPrivateIdentity,
};
