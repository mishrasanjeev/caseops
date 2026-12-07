import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when iplf-044b-matter-linkage-2026-08-23.body.cjs calls it.
import "./support/env";
// Loaded with the spec so failures inside it keep source maps when iplf-044b-matter-linkage-2026-08-23.body.cjs calls it.
import "./support/local-python-fixture";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./iplf-044b-matter-linkage-2026-08-23.body.cjs") => require("./iplf-044b-matter-linkage-2026-08-23.body.cjs");

test("IPLF-044B links independent Matter and IP lifecycles end to end", async ({ page }) => body().iplf044bLinksIndependentMatterAnd({ page }));
