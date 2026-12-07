/**
 * B4-ADJ-25 / IPLF-057..059 / UJ-35..37: bounded IP list reads.
 * Local-only fault injection; the original dated production journeys own
 * real-server acceptance. Invented identities stay in browser GET fixtures;
 * workspace failure is independent of list pagination acceptance.
 */
import { test } from "@playwright/test";
import { noPaidProviderHeaders } from "./support/cost-controls";
// Loaded with the spec so failures inside it keep source maps when ip-list-pagination-2026-11-02.body.cjs calls it.
import "./support/ram-bugs4";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./ip-list-pagination-2026-11-02.body.cjs") => require("./ip-list-pagination-2026-11-02.body.cjs");

test.use({
  trace: "off", screenshot: "off", video: "off", storageState: { cookies: [], origins: [] },
  extraHTTPHeaders: noPaidProviderHeaders,
});
test.describe.configure({ mode: "default", retries: 0 });
const viewports = [
  { name: "desktop", viewport: { width: 1440, height: 900 } },
  { name: "narrow phone", viewport: { width: 393, height: 851 } },
] as const;

for (const { name, viewport } of viewports) {
  test.describe(`[local-only] IP pagination ${name}`, () => {
    test("Madrid parent IR101 is selectable after one explicit bounded next-page read", async ({ page, request, baseURL }) => body().madridParentIr101IsSelectableAfter({ page, request, baseURL }, { viewport }));

    test("Madrid, foreign-associate and recordal lists retain cached rows after one next-page 503 and retry the same offset", async ({ page, request, baseURL }) => body().madridForeignAssociateAndRecordalLists({ page, request, baseURL }, { viewport }));
  });
}
