/** IPLF-032B: shared read-only history across canonical and legacy import owners. */

import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when iplf-032b-import-compatibility-2026-08-22.body.cjs calls it.
import "./support/env";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./iplf-032b-import-compatibility-2026-08-22.body.cjs") => require("./iplf-032b-import-compatibility-2026-08-22.body.cjs");

test("IPLF-032B reconciles all import owners without rewriting legacy jobs", async ({ page }) => body().iplf032bReconcilesAllImportOwners({ page }));
