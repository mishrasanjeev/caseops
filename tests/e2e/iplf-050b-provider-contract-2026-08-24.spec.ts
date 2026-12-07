import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when iplf-050b-provider-contract-2026-08-24.body.cjs calls it.
import "./support/env";
// Loaded with the spec so failures inside it keep source maps when iplf-050b-provider-contract-2026-08-24.body.cjs calls it.
import "./support/local-python-fixture";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./iplf-050b-provider-contract-2026-08-24.body.cjs") => require("./iplf-050b-provider-contract-2026-08-24.body.cjs");

test("IPLF-050 registers adapters and blocks unapproved registry calls", async ({ page }) => body().iplf050RegistersAdaptersAndBlocks({ page }));
