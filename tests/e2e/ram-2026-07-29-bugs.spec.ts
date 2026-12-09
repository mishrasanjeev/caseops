/**
 * Ram 2026-07-29 workbook regressions.
 *
 * These checks start from the user-visible navigation surface and validate
 * the entire Admin landing-page action set at a narrow mobile viewport. A
 * route existing behind a direct URL is not sufficient proof of discoverable
 * Admin functionality.
 */
import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when ram-2026-07-29-bugs.body.cjs calls it.
import "./support/local-legal-tenant";
import "./support/sidebar";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./ram-2026-07-29-bugs.body.cjs") => require("./ram-2026-07-29-bugs.body.cjs");

test.describe.serial("Ram 2026-07-29 workbook regressions", () => {
  test.beforeAll(async () => body().beforeAll());

  test.afterAll(async () => body().afterAll());

  test("BUG-001: Judge aliases remains discoverable in desktop and mobile navigation", async ({
    page,
  }) => body().bug001JudgeAliasesRemainsDiscoverable({ page }));

  test("BUG-002: the full Admin action set stays visible and within the mobile viewport", async ({
    page,
  }) => body().bug002TheFullAdminAction({ page }));
});
