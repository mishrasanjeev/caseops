import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when iplf-066b-assistant-access-lock-2026-09-28.body.cjs calls it.
import "./support/env";
// Loaded with the spec so failures inside it keep source maps when iplf-066b-assistant-access-lock-2026-09-28.body.cjs calls it.
import "./support/iplf058b";
// Loaded with the spec so failures inside it keep source maps when iplf-066b-assistant-access-lock-2026-09-28.body.cjs calls it.
import "./support/private-access-lock-proof";
// Loaded with the spec so failures inside it keep source maps when iplf-066b-assistant-access-lock-2026-09-28.body.cjs calls it.
import "./support/local-python-fixture";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./iplf-066b-assistant-access-lock-2026-09-28.body.cjs") => require("./iplf-066b-assistant-access-lock-2026-09-28.body.cjs");

test("IPLF-066B an access change and its restore keep a saved assistant answer locked", async ({
  page,
}) => body().iplf066bAnAccessChangeAnd({ page }));
