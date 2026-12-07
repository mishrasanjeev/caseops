import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when iplf-025a-shared-work-foundation-2026-08-10.body.cjs calls it.
import "./support/env";
// Loaded with the spec so failures inside it keep source maps when iplf-025a-shared-work-foundation-2026-08-10.body.cjs calls it.
import "./support/local-python-fixture";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./iplf-025a-shared-work-foundation-2026-08-10.body.cjs") => require("./iplf-025a-shared-work-foundation-2026-08-10.body.cjs");

test("IPLF-025A uses one tenant-safe shared owner for IP tasks, hearings, and deadlines", async () => body().iplf025aUsesOneTenantSafe());
