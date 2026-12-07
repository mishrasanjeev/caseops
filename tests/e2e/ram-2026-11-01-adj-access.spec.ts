import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when ram-2026-11-01-adj-access.body.cjs calls it.
import "./support/ram-bugs4";
// Loaded with the spec so failures inside it keep source maps when ram-2026-11-01-adj-access.body.cjs calls it.
import "./support/cost-controls";
// Loaded with the spec so failures inside it keep source maps when ram-2026-11-01-adj-access.body.cjs calls it.
import "./support/prod-failure-diagnostics";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./ram-2026-11-01-adj-access.body.cjs") => require("./ram-2026-11-01-adj-access.body.cjs");

test.use({ trace: "off", screenshot: "off", video: "off", storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "default", retries: 0 });

test("B4-ADJ-12 a registry identity outside the docket or of the wrong kind is refused at its field and nothing is written", async ({
  page, request, baseURL,
}, info) => body().b4Adj12ARegistryIdentity({ page, request, baseURL }, info));

test("B4-ADJ-12 [mobile] the registry identity picker offers only valid kinds at 393px and the server refuses the rest", async ({
  page, request, baseURL,
}, info) => body().b4Adj12MobileTheRegistry({ page, request, baseURL }, info));

test("B4-ADJ-01 [local-only] a walled admin cannot grant portal access to a Matter they cannot see", async ({
  page, request, baseURL,
}) => body().b4Adj01LocalOnlyA({ page, request, baseURL }));

test("B4-ADJ-01 [mobile] [local-only] the walled-Matter refusal is anchored to the Matter field at 393px", async ({
  page, request, baseURL,
}) => body().b4Adj01MobileLocalOnly({ page, request, baseURL }));

test("B4-ADJ-01 [local-only] a walled admin cannot grant IP portal access to a docket walled after it was chosen", async ({
  page, request, baseURL,
}) => body().b4Adj01LocalOnlyA2({ page, request, baseURL }));

test("B4-ADJ-01 [mobile] [local-only] the walled-docket refusal is anchored to the docket field at 393px", async ({
  page, request, baseURL,
}) => body().b4Adj01MobileLocalOnly2({ page, request, baseURL }));

test("B4-ADJ-08 [local-only] the rule form picks no calendar for you and the server refuses a calendar that is no longer active", async ({
  page, request, baseURL,
}, info) => body().b4Adj08LocalOnlyThe({ page, request, baseURL }, info));

test("B4-ADJ-08 [mobile] [local-only] choosing the fixture calendar is required and readable at 393px", async ({
  page, request, baseURL,
}, info) => body().b4Adj08MobileLocalOnly({ page, request, baseURL }, info));
