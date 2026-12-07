import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when iplf-065b-ai-safety-feedback-2026-08-30.body.cjs calls it.
import "./support/env";
// Loaded with the spec so failures inside it keep source maps when iplf-065b-ai-safety-feedback-2026-08-30.body.cjs calls it.
import "./support/iplf058b";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./iplf-065b-ai-safety-feedback-2026-08-30.body.cjs") => require("./iplf-065b-ai-safety-feedback-2026-08-30.body.cjs");

test("IPLF-UJ-22 and IPLF-UJ-23 feedback is responsive and reviewable", async ({
  page,
}) => body().iplfUj22AndIplfUj({ page }));
