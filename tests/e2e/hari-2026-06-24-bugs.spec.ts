/**
 * Hari 2026-06-24 workbook regressions.
 *
 * BUG-001: New Matter District Court hierarchy must expose every official
 * India.gov state/UT jurisdiction and must still allow "Other" fallback when
 * a district court is not in the catalog.
 */
import { expect, request, test } from "@playwright/test";
import type { APIRequestContext, Page } from "@playwright/test";

import { apiBaseUrl } from "./support/env";

const PASSWORD = "HariJun24Bugs!";

const DISTRICT_STATE_JURISDICTIONS = [
  "Andaman and Nicobar Islands",
  "Andhra Pradesh",
  "Arunachal Pradesh",
  "Assam",
  "Bihar",
  "Chandigarh",
  "Chhattisgarh",
  "Dadra and Nagar Haveli and Daman and Diu",
  "Delhi",
  "Goa",
  "Gujarat",
  "Haryana",
  "Himachal Pradesh",
  "Jammu and Kashmir",
  "Jharkhand",
  "Karnataka",
  "Kerala",
  "Ladakh",
  "Lakshadweep",
  "Madhya Pradesh",
  "Maharashtra",
  "Manipur",
  "Meghalaya",
  "Mizoram",
  "Nagaland",
  "Odisha",
  "Puducherry",
  "Punjab",
  "Rajasthan",
  "Sikkim",
  "Tamil Nadu",
  "Telangana",
  "Tripura",
  "Uttar Pradesh",
  "Uttarakhand",
  "West Bengal",
].sort((left, right) => left.localeCompare(right));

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
      company_name: "Hari 2026-06-24 LLP",
      company_slug: slug,
      company_type: "law_firm",
      owner_full_name: "Hari Jun24 Owner",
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

test.describe("Hari 2026-06-24 bugs", () => {
  test.setTimeout(120_000);

  test("BUG-001: Add Matter supports all district states and uncatalogued district court fallback", async ({
    page,
  }) => {
    const api = await request.newContext();
    const slug = unique("h62401");
    const { ownerEmail } = await bootstrap(api, slug);
    await signIn(page, slug, ownerEmail);

    const catalogPromise = page.waitForResponse(
      (resp) =>
        new URL(resp.url()).pathname === "/api/matters/forum-catalog" &&
        resp.request().method() === "GET" &&
        resp.status() === 200,
    );
    await page.goto("/app/matters");
    await page.getByTestId("new-matter-trigger").first().click();
    const courtBox = page.getByTestId("new-matter-court-combobox");
    await expect(courtBox).toHaveValue("Delhi High Court", { timeout: 15_000 });
    const catalogJson = (await (await catalogPromise).json()) as {
      entries: Array<{ forum_type: string; state: string | null }>;
    };
    const districtStates = Array.from(
      new Set(
        catalogJson.entries
          .filter((entry) => entry.forum_type === "district_court" && entry.state)
          .map((entry) => entry.state as string),
      ),
    ).sort((left, right) => left.localeCompare(right));
    expect(districtStates).toEqual(DISTRICT_STATE_JURISDICTIONS);

    // Confirm district courts from across India (including Assam) are indexed
    // and searchable via the single Court combobox.
    await courtBox.fill("Assam district");
    const listbox = page.getByTestId("new-matter-court-listbox");
    await expect(listbox).toBeVisible();
    await expect(
      listbox.getByRole("option", { name: /Bajali District Judiciary/ }),
    ).toBeVisible();
    await expect(
      listbox.getByRole("option", { name: /Kamrup Metro District Judiciary/ }),
    ).toBeVisible();

    // Verify uncatalogued court fallback requires an explicit court name.
    await courtBox.fill("");
    await courtBox.click();
    await page.getByTestId("new-matter-court-uncatalogued-option").click();
    await page.getByTestId("new-matter-forum-legacy-level").selectOption("district_court");

    await page.getByLabel("Title").fill("Assam district matter");
    const matterCode = `ASM-${slug.slice(-6).toUpperCase()}`;
    await page.getByLabel("Matter code").fill(matterCode);
    await page.getByLabel("Practice area").fill("Commercial");
    await expect(page.getByRole("button", { name: /Create matter/i })).toBeDisabled();

    await page
      .getByTestId("new-matter-forum-legacy-court")
      .fill("Kamrup Metro District Court");
    await expect(page.getByRole("button", { name: /Create matter/i })).toBeEnabled();
    await page.getByRole("button", { name: /Create matter/i }).click();

    await expect(page.getByRole("dialog")).toBeHidden({ timeout: 15_000 });
    await expect(page.getByText("Matter created")).toBeVisible();
    await expect(page.getByText(matterCode)).toBeVisible({ timeout: 15_000 });
  });
});
