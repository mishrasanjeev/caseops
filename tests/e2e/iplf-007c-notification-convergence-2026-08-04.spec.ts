import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when iplf-007c-notification-convergence-2026-08-04.body.cjs calls it.
import "./support/env";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./iplf-007c-notification-convergence-2026-08-04.body.cjs") => require("./iplf-007c-notification-convergence-2026-08-04.body.cjs");

test("IPLF-UJ-11: self-test persists one safe in-app intent and mobile controls remain usable", async ({
  page,
}) => body().iplfUj11SelfTestPersists({ page }));
