import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when iplf-039c-daily-docket-2026-08-15.body.cjs calls it.
import "./support/env";
// Loaded with the spec so failures inside it keep source maps when iplf-039c-daily-docket-2026-08-15.body.cjs calls it.
import "./support/local-python-fixture";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./iplf-039c-daily-docket-2026-08-15.body.cjs") => require("./iplf-039c-daily-docket-2026-08-15.body.cjs");

test("IPLF-039C acknowledges, exports and records every docket exception", async ({
  page,
}) => body().iplf039cAcknowledgesExportsAndRecords({ page }));

test("IPLF-039C signs off an independently generated clean daily docket review", async ({
  page,
}) => body().iplf039cSignsOffAnIndependently({ page }));
