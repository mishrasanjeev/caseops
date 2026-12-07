/** IPLF-060B / UJ-20 canonical judge workflow acceptance. */

import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when iplf-060b-judge-workflow-2026-08-26.body.cjs calls it.
import "./support/iplf060b";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./iplf-060b-judge-workflow-2026-08-26.body.cjs") => require("./iplf-060b-judge-workflow-2026-08-26.body.cjs");

test("IPLF-060B completes UJ-20 normal and exception paths", async ({ page }) => body().iplf060bCompletesUj20Normal({ page }));
