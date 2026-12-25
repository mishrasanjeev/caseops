/**
 * Hari 2026-06-23 workbook regressions.
 *
 * BUG-001: New Matter District Court hierarchy must expose the India.gov
 * Delhi district court directory, including entries absent from the original
 * LW-S4 seed.
 */
import { expect, request, test } from "@playwright/test";
import type { APIRequestContext, Page } from "@playwright/test";

import { apiBaseUrl } from "./support/env";

const PASSWORD = "HariJun23Bugs!";

const DELHI_DISTRICT_COURT_NAMES = [
  "Central District Court, Delhi",
  "District Court North Delhi",
  "District Court North West Delhi",
  "Dwarka Court South West Delhi | India",
  "East District Court, Delhi",
  "New Delhi District Court, Delhi",
  "North East District Court, Delhi",
  "Shahdara District Court, Delhi",
  "South District Court, New Delhi",
  "South-East District Court, New Delhi",
  "West District Court, Delhi",
];

function unique(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 8)}`;
}

async function bootstrap(
  api: APIRequestContext,
  slug: string,
): Promise<{ ownerEmail: string }> {
  const ownerEmail = `owner-${slug}@example.com`;
  const resp = await api.post(`${apiBaseUrl}/api/bootstrap/company`, {
    data: {
      company_name: "Hari 2026-06-23 LLP",
      company_slug: slug,
      company_type: "law_firm",
      owner_full_name: "Hari Jun23 Owner",
      owner_email: ownerEmail,
      owner_password: PASSWORD,
    },
  });
  expect(resp.status(), await resp.text()).toBe(200);
  return { ownerEmail };
}

async function signIn(page: Page, slug: string, email: string): Promise<void> {
  await page.goto("/sign-in");
  await page.locator("#company-slug").fill(slug);
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(PASSWORD);
  await page.getByRole("button", { name: /^Sign in$/ }).click();
  await page.waitForURL(/\/app/);
}

test.describe("Hari 2026-06-23 bugs", () => {
  test.setTimeout(120_000);

  test("BUG-001: Add Matter can select every Delhi District Court complex", async ({
    page,
  }) => {
    const api = await request.newContext();
    const slug = unique("h62301");
    const { ownerEmail } = await bootstrap(api, slug);
    await signIn(page, slug, ownerEmail);

    await page.goto("/app/matters");
    await page.getByTestId("new-matter-trigger").first().click();
    const courtBox = page.getByTestId("new-matter-court-combobox");
    await expect(courtBox).toHaveValue("Delhi High Court", { timeout: 15_000 });

    await courtBox.fill("Delhi district");
    const listbox = page.getByTestId("new-matter-court-listbox");
    await expect(listbox).toBeVisible();
    for (const courtName of DELHI_DISTRICT_COURT_NAMES) {
      await expect(
        listbox.getByRole("option", {
          name: new RegExp(`^${courtName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`),
        }),
      ).toBeVisible();
    }

    await listbox
      .getByRole("option", { name: /Dwarka Court South West Delhi \| India/ })
      .click();
    await expect(courtBox).toHaveValue("Dwarka Court South West Delhi | India");

    await page.getByLabel("Title").fill("Dwarka district matter");
    const matterCode = `DW-${slug.slice(-6)}`;
    await page.getByLabel("Matter code").fill(matterCode);
    await page.getByLabel("Practice area").fill("Commercial");
    await page.getByRole("button", { name: /Create matter/i }).click();

    await expect(page.getByRole("dialog")).toBeHidden({ timeout: 15_000 });
    await expect(page.getByText("Matter created")).toBeVisible();
    await expect(page.getByText(matterCode)).toBeVisible({ timeout: 15_000 });
  });
});
