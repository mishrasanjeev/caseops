import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when iplf-066b-access-lock-contract-2026-09-29.body.cjs calls it.
import "./support/private-access-lock-proof";
// Loaded with the spec so failures inside it keep source maps when iplf-066b-access-lock-contract-2026-09-29.body.cjs calls it.
import "./support/cost-controls";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./iplf-066b-access-lock-contract-2026-09-29.body.cjs") => require("./iplf-066b-access-lock-contract-2026-09-29.body.cjs");

test("IPLF-066B access canary refuses real tenants and non-owner identities", () => body().iplf066bAccessCanaryRefusesReal());

test("IPLF-066B access proof requires an actual offline answer to the exact document", () => body().iplf066bAccessProofRequiresAn());

test("IPLF-066B access lock rejects absent, duplicated, revived or partly redacted answers", () => body().iplf066bAccessLockRejectsAbsent());

test("IPLF-066B every access-proof read keeps the no-paid marker and original citation identity", async () => body().iplf066bEveryAccessProofRead());

test("IPLF-066B access proof fails on truncated turns instead of empty success", async () => body().iplf066bAccessProofFailsOn());

test("IPLF-066B export must independently redact the same retained answer", async () => body().iplf066bExportMustIndependentlyRedact());

test("IPLF-066B an openable locked citation fails without an automatic retry", async () => body().iplf066bAnOpenableLockedCitation());
