import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when iplf-037b-renewal-workflow-2026-08-22.body.cjs calls it.
import "./support/env";
// Loaded with the spec so failures inside it keep source maps when iplf-037b-renewal-workflow-2026-08-22.body.cjs calls it.
import "./support/local-python-fixture";
// Loaded with the spec so failures inside it keep source maps when iplf-037b-renewal-workflow-2026-08-22.body.cjs calls it.
import "./support/local-python-file-fixture";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./iplf-037b-renewal-workflow-2026-08-22.body.cjs") => require("./iplf-037b-renewal-workflow-2026-08-22.body.cjs");

test("IPLF-037B completes UJ-26 and renewal exception paths", async ({ page }) => body().iplf037bCompletesUj26And({ page }));
