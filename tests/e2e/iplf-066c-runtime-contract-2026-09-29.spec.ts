import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when iplf-066c-runtime-contract-2026-09-29.body.cjs calls it.
import "./support/env";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./iplf-066c-runtime-contract-2026-09-29.body.cjs") => require("./iplf-066c-runtime-contract-2026-09-29.body.cjs");

test("IPLF-066C standard local servers receive the actual candidate identity", () => body().iplf066cStandardLocalServersReceive());

test("IPLF-066C explicit Docker identity wins without reading Git", () => body().iplf066cExplicitDockerIdentityWins());

test("IPLF-066C absent identity resolves the candidate checkout", () => body().iplf066cAbsentIdentityResolvesThe());

for (const invalid of ["", "main", "fb3e3454", "g".repeat(40)]) {
  test(`IPLF-066C invalid explicit identity fails closed: ${JSON.stringify(invalid)}`, () => body().iplf066cInvalidExplicitIdentityFails({ invalid }));
}

test("IPLF-066C invalid Git identity fails closed", () => body().iplf066cInvalidGitIdentityFails());

test("IPLF-066C missing Git evidence is not replaced with synthetic identity", () => body().iplf066cMissingGitEvidenceIs());
