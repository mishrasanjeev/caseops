import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when iplf-061b-product-guide-workflow-2026-08-27.body.cjs calls it.
import "./support/env";
// Loaded with the spec so failures inside it keep source maps when iplf-061b-product-guide-workflow-2026-08-27.body.cjs calls it.
import "./support/iplf058b";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./iplf-061b-product-guide-workflow-2026-08-27.body.cjs") => require("./iplf-061b-product-guide-workflow-2026-08-27.body.cjs");

test("IPLF-UJ-22-NORMAL and exceptions run through the Product Guide UI", async ({ page }) => body().iplfUj22NormalAndExceptions({ page }));
