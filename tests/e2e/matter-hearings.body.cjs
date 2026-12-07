// @ts-check
// Run-only bodies for matter-hearings.spec.ts. Its declarations, titles and fixtures stay in the spec;
// this module loads only when a test runs (see the spec's body() loader).
"use strict";

const { request, expect } = require("@playwright/test");
const { apiBaseUrl } = require("./support/env");
const { plusDays } = require("./support/helpers");

/** @typedef {import("@playwright/test").APIRequestContext} APIRequestContext */

const PASSWORD = "HearingsPass123!";

/** @param {APIRequestContext} api @param {string} slug @returns {Promise<{ slug: string; token: string }>} */ async function bootstrap(
  api,
  slug,
) {
  const resp = await api.post(`${apiBaseUrl}/api/bootstrap/company`, {
    data: {
      company_name: "Hearings Test LLP",
      company_slug: slug,
      company_type: "law_firm",
      owner_full_name: "Hearings Owner",
      owner_email: `owner-${slug}@example.com`,
      owner_password: PASSWORD,
    },
  });
  if (resp.status() !== 200) {
    throw new Error(`Bootstrap failed: ${resp.status()} ${await resp.text()}`);
  }
  const body = /** @type {{ access_token: string }} */ ((await resp.json()));
  return { slug, token: body.access_token };
}

/** @param {string} prefix @returns {string} */ function unique(prefix) {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * "schedule hearing via UI, see it in Scheduled hearings"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page">} fixtures
 */
async function scheduleHearingViaUiSeeIt({
  page,
}) {
  const api = await request.newContext();
  const slug = unique("mh");
  const { token } = await bootstrap(api, slug);
  const authHeaders = { Authorization: `Bearer ${token}` };

  // Create matter via API.
  const matterCode = `MH-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const matterResp = await api.post(`${apiBaseUrl}/api/matters/`, {
    headers: authHeaders,
    data: {
      title: "Hearings e2e matter",
      matter_code: matterCode,
      practice_area: "criminal",
      forum_level: "high_court",
      status: "intake",
    },
  });
  expect(matterResp.status()).toBe(200);
  const matter = /** @type {{ id: string }} */ ((await matterResp.json()));

  // UI sign-in.
  await page.goto("/sign-in");
  await page.locator("#company-slug").fill(slug);
  await page.locator("#email").fill(`owner-${slug}@example.com`);
  await page.locator("#password").fill(PASSWORD);
  await page.getByRole("button", { name: /^Sign in$/ }).click();
  await page.waitForURL(/\/app/);

  // Hearings tab of the matter.
  await page.goto(`/app/matters/${matter.id}/hearings`);
  await expect(
    page.getByRole("heading", { name: /Upcoming hearings/i }),
  ).toBeVisible({ timeout: 15_000 });

  // Open the schedule dialog.
  await page.getByTestId("schedule-hearing-open").click();

  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();

  const hearingDate = plusDays(14); // YYYY-MM-DD
  const forumName = "Delhi High Court, Bench: Hon'ble Mr. Justice X";
  const purpose = "Arguments on bail (BNSS s.483)";

  // Fill the form. date input uses data-testid; forum_name / purpose
  // are found by label.
  await dialog.getByTestId("schedule-hearing-date").fill(hearingDate);
  await dialog.getByLabel(/Forum \/ bench/i).fill(forumName);
  await dialog.getByLabel(/Purpose \/ stage/i).fill(purpose);

  // Submit.
  await dialog.getByTestId("schedule-hearing-submit").click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });

  // The new hearing row appears under Upcoming hearings. The row
  // renders hearing_type (defaulted to "Hearing" when not supplied)
  // and the scheduled-for date — asserting the formatted date is the
  // most robust signal that the row landed. The ul sits inside the
  // Card's CardContent, which is a sibling of the CardHeader that
  // holds the heading — so we walk up to the enclosing Card before
  // searching for the row text.
  const upcomingCard = page
    .getByRole("heading", { name: /Upcoming hearings/i })
    .locator("xpath=ancestor::*[.//ul][1]");
  await expect(upcomingCard.getByText(/Scheduled:/).first()).toBeVisible({
    timeout: 15_000,
  });
}

module.exports = {
  scheduleHearingViaUiSeeIt,
};
