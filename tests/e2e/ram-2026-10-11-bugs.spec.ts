import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when ram-2026-10-11-bugs.body.cjs calls it.
import "./support/fixture-process";
// Loaded with the spec so failures inside it keep source maps when ram-2026-10-11-bugs.body.cjs calls it.
import "./support/env";
// Loaded with the spec so failures inside it keep source maps when ram-2026-10-11-bugs.body.cjs calls it.
import "./support/fixture-database";
// Loaded with the spec so failures inside it keep source maps when ram-2026-10-11-bugs.body.cjs calls it.
import "./support/cost-controls";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./ram-2026-10-11-bugs.body.cjs") => require("./ram-2026-10-11-bugs.body.cjs");

test("fixture receipt distinguishes a nonzero exit from a timeout", () => body().fixtureReceiptDistinguishesANonzeroExit());

test("fixture receipt retains the native timeout code and signal", () => body().fixtureReceiptRetainsTheNativeTimeout());

test("fixture receipt excludes signed tokens without losing failure evidence", () => body().fixtureReceiptExcludesSignedTokensWithout());

test("loopback web responses explicitly close completed connections", async ({ request, baseURL }) => body().loopbackWebResponsesExplicitlyCloseCompleted({ request, baseURL }));

const ownedSqlite = "sqlite+pysqlite:///owned/caseops-e2e.db";
for (const [label, value] of [
  ["host override", "postgresql+psycopg://u:p@127.0.0.1/caseops?host=nonloopback-db"],
  ["hostaddr override", "postgresql+psycopg://u:p@localhost/caseops?hostaddr=203.0.113.1"],
  ["encoded override", "postgresql+psycopg://u:p@127.0.0.1/caseops?%68ost=nonloopback-db"],
  ["port override", "postgresql+psycopg://u:p@127.0.0.1/caseops?port=5432"],
  ["socket override", "postgresql+psycopg://u:p@localhost/caseops?host=/var/run/postgresql"],
  ["nonloopback authority", "postgresql+psycopg://u:p@nonloopback-db/caseops"],
  ["unsupported driver", "postgresql://u:p@127.0.0.1/caseops"],
  ["fragment", "postgresql+psycopg://u:p@127.0.0.1/caseops#override"],
  ["foreign SQLite", "sqlite+pysqlite:///foreign/production.db"],
  ["missing database", "postgresql+psycopg://u:p@127.0.0.1/"],
]) {
  test(`fixture database rejects ${label}`, () => body().fixtureDatabaseRejects({ value }));
}

for (const [label, value] of [
  ["IPv4 PostgreSQL", "postgresql+psycopg://u:p@127.0.0.1:25432/caseops"],
  ["IPv6 PostgreSQL", "postgresql+psycopg://u:p@[::1]:25432/caseops"],
  ["owned SQLite", ownedSqlite],
]) {
  test(`fixture database accepts ${label}`, () => body().fixtureDatabaseAccepts({ value }));
}

test("transport header policy is local-only and preserves provider isolation", () => body().transportHeaderPolicyIsLocalOnly());

test("resolved browser headers retain the authoritative no-paid marker", ({}, testInfo) => body().resolvedBrowserHeadersRetainTheAuthoritative({  }, testInfo));

test("fixture database refuses SQLite in Docker acceptance", () => body().fixtureDatabaseRefusesSqliteInDocker());

test("fixture database refuses an empty destination when SQLite is disabled", () => body().fixtureDatabaseRefusesAnEmptyDestination());

test("Drive supervisor evidence requires the exact completed inventory and owned cleanup", () => body().driveSupervisorEvidenceRequiresTheExact());

test("Drive supervisor evidence cannot turn missing, failed or orphaned execution into success", () => body().driveSupervisorEvidenceCannotTurnMissing());

test("Drive supervisor evidence rejects unbounded or unrecognized output and retains no private field", () => body().driveSupervisorEvidenceRejectsUnboundedOr());

test("persisted fixture receipts retain selected metadata without private output", async ({}, testInfo) => body().persistedFixtureReceiptsRetainSelectedMetadata({  }, testInfo));

test("persisted fixture receipts keep distinct files for repeated calls", async ({}, testInfo) => body().persistedFixtureReceiptsKeepDistinctFiles({  }, testInfo));

test("persisted fixture receipts reject existing destinations without overwrite", async ({}, testInfo) => body().persistedFixtureReceiptsRejectExistingDestinations({  }, testInfo));

test("persisted Drive evidence retains the exact reviewed-unit transcript and binding", async ({}, testInfo) => body().persistedDriveEvidenceRetainsTheExact({  }, testInfo));

test("persisted Drive failures retain full reviewed fake-emulator trace", async ({}, testInfo) => body().persistedDriveFailuresRetainFullReviewed({  }, testInfo));

test("persisted Drive overflow fails admission without truncated success", async ({}, testInfo) => body().persistedDriveOverflowFailsAdmissionWithout({  }, testInfo));

test("persisted Drive evidence rejects credential-bearing text before writing streams", async ({}, testInfo) => body().persistedDriveEvidenceRejectsCredentialBearing({  }, testInfo));

test("persisted fixture binding rejects private identity data before file creation", async ({}, testInfo) => body().persistedFixtureBindingRejectsPrivateIdentity({  }, testInfo));
