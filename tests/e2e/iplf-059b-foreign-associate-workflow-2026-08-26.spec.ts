import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when iplf-059b-foreign-associate-workflow-2026-08-26.body.cjs calls it.
import "./support/iplf059b";
// Loaded with the spec so failures inside it keep source maps when iplf-059b-foreign-associate-workflow-2026-08-26.body.cjs calls it.
import "./support/env";
// Loaded with the spec so failures inside it keep source maps when iplf-059b-foreign-associate-workflow-2026-08-26.body.cjs calls it.
import "./support/iplf058b";
// Loaded with the spec so failures inside it keep source maps when iplf-059b-foreign-associate-workflow-2026-08-26.body.cjs calls it.
import "./support/local-python-fixture";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./iplf-059b-foreign-associate-workflow-2026-08-26.body.cjs") => require("./iplf-059b-foreign-associate-workflow-2026-08-26.body.cjs");

test("IPLF-059B completes every UJ-37 path and exposes responsive evidence queues", async ({ page }) => body().iplf059bCompletesEveryUj37({ page }));

test("IPLF-059B reconciles a committed transaction after a lost response without replay", async () => body().iplf059bReconcilesACommittedTransaction());
