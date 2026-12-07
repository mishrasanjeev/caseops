import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when iplf-040b-opposition-workspace-2026-08-23.body.cjs calls it.
import "./support/env";
// Loaded with the spec so failures inside it keep source maps when iplf-040b-opposition-workspace-2026-08-23.body.cjs calls it.
import "./support/local-python-fixture";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./iplf-040b-opposition-workspace-2026-08-23.body.cjs") => require("./iplf-040b-opposition-workspace-2026-08-23.body.cjs");

test("IPLF-040B completes applicant and opponent opposition workspace baselines", async ({ page }) => body().iplf040bCompletesApplicantAndOpponent({ page }));
