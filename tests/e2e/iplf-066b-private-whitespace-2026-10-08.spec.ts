import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when iplf-066b-private-whitespace-2026-10-08.body.cjs calls it.
import "./support/env";
// Loaded with the spec so failures inside it keep source maps when iplf-066b-private-whitespace-2026-10-08.body.cjs calls it.
import "./support/cost-controls";
// Loaded with the spec so failures inside it keep source maps when iplf-066b-private-whitespace-2026-10-08.body.cjs calls it.
import "./support/iplf058b";
// Loaded with the spec so failures inside it keep source maps when iplf-066b-private-whitespace-2026-10-08.body.cjs calls it.
import "./support/local-python-fixture";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./iplf-066b-private-whitespace-2026-10-08.body.cjs") => require("./iplf-066b-private-whitespace-2026-10-08.body.cjs");

test("IPLF-UJ-66 multiline sources survive rebuild and reload without reviving invalidated answers", async ({
  page, baseURL,
}, testInfo) => body().iplfUj66MultilineSourcesSurvive({ page, baseURL }, testInfo));
