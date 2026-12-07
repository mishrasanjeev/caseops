import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when iplf-038b-reports-2026-08-23.body.cjs calls it.
import "./support/env";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./iplf-038b-reports-2026-08-23.body.cjs") => require("./iplf-038b-reports-2026-08-23.body.cjs");

test("IPLF-038B generates internal reports and exposes unavailable sources", async ({ page }) => body().iplf038bGeneratesInternalReportsAnd({ page }));
