import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when iplf-006c-statute-trust-2026-08-04.body.cjs calls it.
import "./support/cost-controls";
// Loaded with the spec so failures inside it keep source maps when iplf-006c-statute-trust-2026-08-04.body.cjs calls it.
import "./support/env";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./iplf-006c-statute-trust-2026-08-04.body.cjs") => require("./iplf-006c-statute-trust-2026-08-04.body.cjs");

test("IPLF-UJ-15/UJ-48: verified text, separated material, fail-closed exceptions, and 360px curator controls", async ({
  baseURL,
  page,
}) => body().iplfUj15Uj48Verified({ baseURL, page }));
