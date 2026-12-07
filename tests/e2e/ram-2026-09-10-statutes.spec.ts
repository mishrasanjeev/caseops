import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when ram-2026-09-10-statutes.body.cjs calls it.
import "./support/cost-controls";
// Loaded with the spec so failures inside it keep source maps when ram-2026-09-10-statutes.body.cjs calls it.
import "./support/statute-picker";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./ram-2026-09-10-statutes.body.cjs") => require("./ram-2026-09-10-statutes.body.cjs");
const REPORTED = [
  ["bsa-2023", "Section 63"], ["gst-cgst-2017", "Section 7"],
  ["consumer-protection-2019", "Section 107"], ["contract-1872", "Section 238"],
  ["crpc-1973", "Section 482"], ["hindu-marriage-1955", "Section 29"],
  ["iea-1872", "Section 65B"], ["ipc-1860", "Section 302"],
  // Positive journeys are restricted to the exact release-owned verified bundle.
] as const;

test.describe("Ram September 10 statute reference acceptance", () => {
  test.beforeAll(async () => body().beforeAll());
  test.afterAll(async () => body().afterAll());

  for (const width of [393, 1280]) {
    for (const [id, number] of REPORTED) {
      test(`BUG013 ${id}: positive attach, exact source and persisted reload (${width}px)`, async ({ page }, info) => body().bug013PositiveAttachExactSourceAnd({ page }, info, { width, id, number }));
    }
  }
});
