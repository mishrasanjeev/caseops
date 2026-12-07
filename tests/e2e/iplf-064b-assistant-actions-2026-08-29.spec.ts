/** IPLF-064B / UJ-23 proposed-write preview and confirmation acceptance. */

import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when iplf-064b-assistant-actions-2026-08-29.body.cjs calls it.
import "./support/env";
// Loaded with the spec so failures inside it keep source maps when iplf-064b-assistant-actions-2026-08-29.body.cjs calls it.
import "./support/iplf058b";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./iplf-064b-assistant-actions-2026-08-29.body.cjs") => require("./iplf-064b-assistant-actions-2026-08-29.body.cjs");

test("IPLF-UJ-23-NORMAL and IPLF-UJ-23-EXC-03 enforce preview before writes", async ({
  page,
}) => body().iplfUj23NormalAndIplf({ page }));
