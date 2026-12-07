/** IPLF-063B / UJ-18 source-frozen intelligent-review acceptance. */

import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when iplf-063b-intelligent-review-2026-08-28.body.cjs calls it.
import "./support/iplf063b";
// Loaded with the spec so failures inside it keep source maps when iplf-063b-intelligent-review-2026-08-28.body.cjs calls it.
import "./support/env";
// Loaded with the spec so failures inside it keep source maps when iplf-063b-intelligent-review-2026-08-28.body.cjs calls it.
import "./support/iplf058b";
// Loaded with the spec so failures inside it keep source maps when iplf-063b-intelligent-review-2026-08-28.body.cjs calls it.
import "./support/review-page-reads";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./iplf-063b-intelligent-review-2026-08-28.body.cjs") => require("./iplf-063b-intelligent-review-2026-08-28.body.cjs");

test("IPLF-063B completes UJ-18 normal and exception paths", async ({ page }) => body().iplf063bCompletesUj18Normal({ page }));
