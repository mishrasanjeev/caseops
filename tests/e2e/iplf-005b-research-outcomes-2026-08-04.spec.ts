import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when iplf-005b-research-outcomes-2026-08-04.body.cjs calls it.
import "./support/env";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./iplf-005b-research-outcomes-2026-08-04.body.cjs") => require("./iplf-005b-research-outcomes-2026-08-04.body.cjs");

test("IPLF-UJ-16-NORMAL/EXC: typed outcomes, frozen query, report, and 360px controls", async ({
  page,
}) => body().iplfUj16NormalExcTyped({ page }));
