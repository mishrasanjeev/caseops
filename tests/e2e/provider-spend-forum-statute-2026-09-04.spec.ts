/**
 * Ram 2026-09-04 provider-budget, Bare Act, and court-alias acceptance.
 * Every request inherits the no-paid-provider marker from the Playwright
 * config. The journey inspects CaseOps state only and never spends credits.
 */
import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when provider-spend-forum-statute-2026-09-04.body.cjs calls it.
import "./support/env";
// Loaded with the spec so failures inside it keep source maps when provider-spend-forum-statute-2026-09-04.body.cjs calls it.
import "./support/verified-statute-fixture";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./provider-spend-forum-statute-2026-09-04.body.cjs") => require("./provider-spend-forum-statute-2026-09-04.body.cjs");

test.describe.serial("Ram 2026-09-04 provider, statute, and forum acceptance", () => {
  test.setTimeout(180_000);

  test.beforeAll(async () => body().beforeAll());

  test.afterAll(async () => body().afterAll());

  test("provider endpoints publish INR 1,000 limits and spend without external probes", async ({
    page,
  }) => body().providerEndpointsPublishInr1000({ page }));

  test("a verification-pending Bare Act section opens a truthful detail and source surface", async ({
    page,
  }) => body().aVerificationPendingBareActSection({ page }));

  test("court-complex aliases resolve with context and never guess ambiguity", async ({
    page,
  }) => body().courtComplexAliasesResolveWithContext({ page }));
});
