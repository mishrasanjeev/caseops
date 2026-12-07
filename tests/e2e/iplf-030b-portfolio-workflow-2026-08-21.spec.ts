import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when iplf-030b-portfolio-workflow-2026-08-21.body.cjs calls it.
import "./support/env";
// Loaded with the spec so failures inside it keep source maps when iplf-030b-portfolio-workflow-2026-08-21.body.cjs calls it.
import "./support/cost-controls";
// Loaded with the spec so failures inside it keep source maps when iplf-030b-portfolio-workflow-2026-08-21.body.cjs calls it.
import "./support/local-python-fixture";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./iplf-030b-portfolio-workflow-2026-08-21.body.cjs") => require("./iplf-030b-portfolio-workflow-2026-08-21.body.cjs");

test("IPLF-030B completes UJ-04 normal and exception workflow", async ({ page }) => body().iplf030bCompletesUj04Normal({ page }));
