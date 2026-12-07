import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when iplf-058b-recordal-workflow-2026-08-25.body.cjs calls it.
import "./support/iplf058b";
// Loaded with the spec so failures inside it keep source maps when iplf-058b-recordal-workflow-2026-08-25.body.cjs calls it.
import "./support/env";
// Loaded with the spec so failures inside it keep source maps when iplf-058b-recordal-workflow-2026-08-25.body.cjs calls it.
import "./support/local-python-fixture";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./iplf-058b-recordal-workflow-2026-08-25.body.cjs") => require("./iplf-058b-recordal-workflow-2026-08-25.body.cjs");

test("IPLF-058B completes every UJ-36 recordal path and exposes UJ-61 title evidence", async ({ page }) => body().iplf058bCompletesEveryUj36({ page }));
