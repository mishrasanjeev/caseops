import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when iplf-031b-manual-application-2026-08-21.body.cjs calls it.
import "./support/env";
// Loaded with the spec so failures inside it keep source maps when iplf-031b-manual-application-2026-08-21.body.cjs calls it.
import "./support/local-python-fixture";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./iplf-031b-manual-application-2026-08-21.body.cjs") => require("./iplf-031b-manual-application-2026-08-21.body.cjs");

test("IPLF-031B completes manual identity and duplicate exception paths", async ({ page }) => body().iplf031bCompletesManualIdentityAnd({ page }));
