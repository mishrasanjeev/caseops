import { test } from "@playwright/test";

import { noPaidProviderHeaders } from "./support/cost-controls";
// Loaded with the spec so failures inside it keep source maps when ram-2026-10-17-calendar-integration.body.cjs calls it.
import "./support/env";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./ram-2026-10-17-calendar-integration.body.cjs") => require("./ram-2026-10-17-calendar-integration.body.cjs");

test.use({ extraHTTPHeaders: noPaidProviderHeaders, storageState: { cookies: [], origins: [] },
  trace: "off", video: "off", screenshot: "off" });
test.describe.configure({ mode: "default", retries: 0 });

for (const width of [1280, 393]) {
  for (const provider of ["google", "outlook"] as const) {
    test(`CAL17 ${provider} refresh, event CRUD and revoked cleanup at ${width}px`,
      async ({ page, baseURL }) => body().cal17RefreshEventCrudAndRevoked({ page, baseURL }, { width, provider }));
  }
}
