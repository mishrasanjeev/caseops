// @ts-check
// Run-only bodies for hari-2026-05-09-bug-033.spec.ts. Its declarations, titles and fixtures stay in the spec;
// this module loads only when a test runs (see the spec's body() loader).
"use strict";

const { expect } = require("@playwright/test");

/**
 * "BUG-033 (setup): missing-token query string renders an actionable empty state, not the 404 page"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page">} fixtures
 */
async function bug033SetupMissingTokenQuery({
  page,
}) {
  await page.goto(`/account/setup`);
  await expect(
    page.getByRole("heading", { level: 1, name: /Set up your CaseOps account/i }),
  ).toBeVisible();
  await expect(page.getByTestId("account-setup-missing-token")).toBeVisible();
  // The not-found page's signature heading must NOT be on the
  // page. This is the regression assertion for Hari's symptom.
  await expect(
    page.getByRole("heading", { name: /isn't on the matter graph/i }),
  ).toHaveCount(0);
}

/**
 * "BUG-033 (setup): /account/setup?token=<value> renders the password form, not the 404 page"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page">} fixtures
 */
async function bug033SetupAccountSetupToken({
  page,
}) {
  // Token is intentionally invalid (the regression we are pinning
  // is route-existence; submission against a bad token returns 400
  // and lands on SubmitErrorState, which is asserted by the prod
  // spec). The form must render BEFORE submit.
  await page.goto(
    `/account/setup?token=local-probe-${Date.now()}-aaaaaaaaaaaaaaaa`,
  );
  await expect(
    page.getByRole("heading", { level: 1, name: /Set up your CaseOps account/i }),
  ).toBeVisible();
  await expect(page.getByTestId("account-setup-password")).toBeVisible();
  await expect(page.getByTestId("account-setup-confirm")).toBeVisible();
  await expect(page.getByTestId("account-setup-submit")).toBeEnabled();
  await expect(
    page.getByRole("heading", { name: /isn't on the matter graph/i }),
  ).toHaveCount(0);
}

/**
 * "BUG-033 (reset): missing-token query string renders an actionable empty state, not the 404 page"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page">} fixtures
 */
async function bug033ResetMissingTokenQuery({
  page,
}) {
  await page.goto(`/account/reset-password`);
  await expect(
    page.getByRole("heading", { level: 1, name: /Reset your CaseOps password/i }),
  ).toBeVisible();
  await expect(
    page.getByTestId("reset-password-missing-token"),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: /isn't on the matter graph/i }),
  ).toHaveCount(0);
}

/**
 * "BUG-033 (reset): /account/reset-password?token=<value> renders the password form, not the 404 page"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page">} fixtures
 */
async function bug033ResetAccountResetPassword({
  page,
}) {
  await page.goto(
    `/account/reset-password?token=local-probe-${Date.now()}-aaaaaaaaaaaaaaaa`,
  );
  await expect(
    page.getByRole("heading", { level: 1, name: /Reset your CaseOps password/i }),
  ).toBeVisible();
  await expect(page.getByTestId("reset-password-password")).toBeVisible();
  await expect(page.getByTestId("reset-password-confirm")).toBeVisible();
  await expect(page.getByTestId("reset-password-submit")).toBeEnabled();
  await expect(
    page.getByRole("heading", { name: /isn't on the matter graph/i }),
  ).toHaveCount(0);
}

module.exports = {
  bug033SetupMissingTokenQuery,
  bug033SetupAccountSetupToken,
  bug033ResetMissingTokenQuery,
  bug033ResetAccountResetPassword,
};
