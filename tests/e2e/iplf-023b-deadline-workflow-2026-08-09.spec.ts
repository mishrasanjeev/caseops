import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when iplf-023b-deadline-workflow-2026-08-09.body.cjs calls it.
import "./support/env";
// Loaded with the spec so failures inside it keep source maps when iplf-023b-deadline-workflow-2026-08-09.body.cjs calls it.
import "./support/local-python-fixture";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./iplf-023b-deadline-workflow-2026-08-09.body.cjs") => require("./iplf-023b-deadline-workflow-2026-08-09.body.cjs");

test("IPLF-023B legal deadline remains explicit, immutable, and usable at 360px", async ({
  page,
}) => body().iplf023bLegalDeadlineRemainsExplicit({ page }));
