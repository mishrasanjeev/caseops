import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when iplf-057b-madrid-workflow-2026-08-25.body.cjs calls it.
import "./support/env";
// Loaded with the spec so failures inside it keep source maps when iplf-057b-madrid-workflow-2026-08-25.body.cjs calls it.
import "./support/local-python-fixture";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./iplf-057b-madrid-workflow-2026-08-25.body.cjs") => require("./iplf-057b-madrid-workflow-2026-08-25.body.cjs");

test("IPLF-057B completes UJ-35 and all Madrid exception paths", async ({ page }) => body().iplf057bCompletesUj35And({ page }));
