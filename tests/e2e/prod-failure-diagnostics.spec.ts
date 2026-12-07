import { test } from "./support/prod-diagnostic-test";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./prod-failure-diagnostics.body.cjs") => require("./prod-failure-diagnostics.body.cjs");

test("sanitized failure evidence retains completed and failed browser transports without private payloads", async ({ page, baseURL, safeNetworkEvidence }) => body().sanitizedFailureEvidenceRetainsCompletedAnd({ page, baseURL, safeNetworkEvidence }));
