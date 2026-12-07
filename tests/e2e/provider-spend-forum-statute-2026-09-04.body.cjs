// @ts-check
// Run-only bodies for provider-spend-forum-statute-2026-09-04.spec.ts. Its declarations, titles and fixtures stay in the spec;
// this module loads only when a test runs (see the spec's body() loader).
"use strict";

const { request, expect } = require("@playwright/test");
const { apiBaseUrl } = require("./support/env");
const { seedVerifiedLocalStatute } = require("./support/verified-statute-fixture");

/** @typedef {import("@playwright/test").Page} Page */
/** @typedef {import("@playwright/test").APIResponse} APIResponse */
/** @typedef {import("@playwright/test").APIRequestContext} APIRequestContext */

const WEB_BASE_URL =
  process.env.CASEOPS_WEB_BASE_URL?.trim() || "http://127.0.0.1:3100";

const RUN_ID = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

const COMPANY_SLUG = `ram-sep04-${RUN_ID}`.toLowerCase();

const OWNER_EMAIL = `ram-sep04-${RUN_ID}@caseops.ai`.toLowerCase();

const OWNER_PASSWORD = "RamSep04Local!";

/** @typedef {{
  provider_key: string;
  spent_minor: number;
  budget_spent_minor: number;
  reserved_minor: number;
  budget_scope: "account" | "provider";
  monthly_limit_minor: number | null;
  remaining_minor: number | null;
  unlimited: boolean;
  currency: string;
}} ProviderSpendRow */

/** @typedef {{
  id: string;
  status: "intake" | "active" | "on_hold" | "disposed";
  updated_at: string;
  court_name: string | null;
  forum_catalog_entry_id: string | null;
  forum_state: string | null;
  forum_district: string | null;
}} MatterRecord */

/** @type {APIRequestContext} */ let api;

let token = "";

const createdMatterIds = /** @type {Set<string>} */ (new Set());

/** @param {Pick<APIResponse, "status" | "text">} response @param {number} expected @param {string} label @returns {Promise<void>} */ async function expectStatus(
  response,
  expected,
  label,
) {
  if (response.status() !== expected) {
    throw new Error(
      `${label}: expected ${expected}, got ${response.status()} ${(await response.text()).slice(0, 500)}`,
    );
  }
}

/** @param {Page} page @returns {Promise<void>} */ async function signIn(page) {
  await page.goto(`${WEB_BASE_URL}/sign-in`);
  await page.locator("#company-slug").fill(COMPANY_SLUG);
  await page.locator("#email").fill(OWNER_EMAIL);
  await page.locator("#password").fill(OWNER_PASSWORD);
  const response = page.waitForResponse(
    (candidate) =>
      new URL(candidate.url()).pathname === "/api/auth/login" &&
      candidate.request().method() === "POST",
  );
  await page.getByRole("button", { name: /^Sign in$/ }).click();
  await expectStatus(await response, 200, "local tester sign-in");
  await page.waitForURL(/\/app(?:[/?]|$)/);
}

/** @returns {Promise<Map<string, ProviderSpendRow>>} */ async function usageRows() {
  const response = await api.get(`${apiBaseUrl}/api/billing/usage`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  await expectStatus(response, 200, "workspace usage report");
  const body = /** @type {{ by_provider: ProviderSpendRow[] }} */ ((await response.json()));
  return new Map(body.by_provider.map((row) => [row.provider_key, row]));
}

/**
 * beforeAll hook
 */
async function beforeAll() {
  api = await request.newContext({
    extraHTTPHeaders: { "X-CaseOps-Automated-Test": "no-paid-providers" },
  });
  const bootstrap = await api.post(`${apiBaseUrl}/api/bootstrap/company`, {
    data: {
      company_name: `Ram Sep04 ${RUN_ID}`,
      company_slug: COMPANY_SLUG,
      company_type: "law_firm",
      owner_full_name: "Ram September Tester",
      owner_email: OWNER_EMAIL,
      owner_password: OWNER_PASSWORD,
    },
  });
  await expectStatus(bootstrap, 200, "bootstrap local provider-policy tenant");
  token = (/** @type {{ access_token: string }} */ ((await bootstrap.json()))).access_token;
  seedVerifiedLocalStatute(true);
}

/**
 * afterAll hook
 */
async function afterAll() {
  for (const matterId of createdMatterIds) {
    const current = await api.get(`${apiBaseUrl}/api/matters/${matterId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (current.status() !== 200) continue;
    const matter = /** @type {MatterRecord} */ ((await current.json()));
    if (matter.status === "disposed") continue;
    await api.patch(`${apiBaseUrl}/api/matters/${matter.id}/lifecycle/status`, {
      headers: { Authorization: `Bearer ${token}` },
      data: {
        to_status: "disposed",
        expected_from_status: matter.status,
        expected_updated_at: matter.updated_at,
        reason: "Close the September 04 acceptance fixture.",
      },
    });
  }
  await api.dispose();
}

/**
 * "provider endpoints publish INR 1,000 limits and spend without external probes"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page">} fixtures
 */
async function providerEndpointsPublishInr1000({
  page,
}) {
  const before = await usageRows();
  for (const provider of ["ecourtsindia", "indian-kanoon"]) {
    expect(before.get(provider)).toEqual({
      provider_key: provider,
      spent_minor: 0,
      budget_spent_minor: 0,
      reserved_minor: 0,
      budget_scope: "account",
      monthly_limit_minor: 100_000,
      remaining_minor: 100_000,
      unlimited: false,
      currency: "INR",
      label: provider === "ecourtsindia" ? "eCourtsIndia" : "Indian Kanoon",
      policy_source: "caseops_default_shared_account_budget_2026_09_04",
    });
  }

  const eCourts = await api.get(`${apiBaseUrl}/api/case-tracking/status`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  await expectStatus(eCourts, 200, "eCourts read-only status");
  expect(await eCourts.json()).toEqual(
    expect.objectContaining({
      performs_external_probe: false,
      provider_prepaid_balance_checked: false,
      workspace_monthly_spend_minor: 0,
      workspace_monthly_limit_minor: 100_000,
      workspace_monthly_remaining_minor: 100_000,
      workspace_monthly_limit_unlimited: false,
      workspace_monthly_budget_scope: "account",
      workspace_monthly_limit_currency: "INR",
    }),
  );

  const indianKanoon = await api.get(
    `${apiBaseUrl}/api/authorities/providers/indian-kanoon/health`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  await expectStatus(indianKanoon, 200, "Indian Kanoon read-only balance");
  expect(await indianKanoon.json()).toEqual(
    expect.objectContaining({
      performs_external_probe: false,
      provider_prepaid_balance_checked: false,
      balance_source: "caseops_recorded_workspace_usage",
      monthly_spend_minor: 0,
      monthly_limit_minor: 100_000,
      monthly_remaining_minor: 100_000,
      monthly_limit_unlimited: false,
      monthly_budget_scope: "account",
    }),
  );

  await signIn(page);
  await page.goto(`${WEB_BASE_URL}/app/admin/billing/usage`);
  const table = page.getByTestId("provider-spend-by-account");
  await expect(table).toContainText("eCourtsIndia");
  await expect(table).toContainText("Indian Kanoon");
  await expect(table).toContainText("1,000");
  await expect(table).toContainText("Shared account");
  await expect(table.getByRole("columnheader", { name: "Estimated provider spend" })).toBeVisible();
  await expect(table.getByRole("columnheader", { name: "Budget reserved" })).toBeVisible();
  expect(await usageRows()).toEqual(before);
}

/**
 * "a verification-pending Bare Act section opens a truthful detail and source surface"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page">} fixtures
 */
async function aVerificationPendingBareActSection({
  page,
}) {
  const catalogResponse = await api.get(`${apiBaseUrl}/api/statutes/`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  await expectStatus(catalogResponse, 200, "statute catalog");
  const catalog = /** @type {{ statutes: Array<{ id: string; catalog_section_count: number; section_count: number; source_url: string | null; }>; }} */ ((await catalogResponse.json()));
  /** @type {(typeof catalog.statutes)[number] | undefined} */ let statute;
  /** @type {{ id: string; section_number: string } | undefined} */ let pending;
  // Nonselectable totals include quarantined and retired rows, not only pending.
  for (const candidate of catalog.statutes.filter(
    (row) => row.source_url && row.catalog_section_count > row.section_count,
  ).slice(0, 32)) {
    const sectionsResponse = await api.get(
      `${apiBaseUrl}/api/statutes/${encodeURIComponent(candidate.id)}/sections`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    await expectStatus(sectionsResponse, 200, "catalogued statute sections");
    const sections = /** @type {{ catalog_sections: Array<{ id: string; section_number: string; selection_state: string }>; }} */ ((await sectionsResponse.json()));
    pending = sections.catalog_sections.find((row) => row.selection_state === "verification_pending");
    if (pending) { statute = candidate; break; }
  }
  expect(statute, "an explicitly pending section with an Act source must exist").toBeTruthy();
  expect(pending).toBeTruthy();

  await signIn(page);
  await page.goto(`${WEB_BASE_URL}/app/statutes/${encodeURIComponent(/** @type {NonNullable<typeof statute>} */ (statute).id)}`);
  const row = page.getByTestId(`statute-section-${/** @type {NonNullable<typeof pending>} */ (pending).id}`);
  await expect(row).toContainText("Verification pending");
  await row.getByRole("link").click();
  await expect(
    page.getByRole("heading", { name: /** @type {NonNullable<typeof pending>} */ (pending).section_number }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Verified statutory text unavailable" }),
  ).toBeVisible();
  await expect(page.getByTestId("statute-act-landing-page")).toBeVisible();
  await expect(page.getByTestId("statute-source-metadata")).toContainText(
    "Link health",
  );
}

/**
 * "court-complex aliases resolve with context and never guess ambiguity"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page">} fixtures
 */
async function courtComplexAliasesResolveWithContext({
  page,
}) {
  const headers = { Authorization: `Bearer ${token}` };
  const ambiguous = await api.get(`${apiBaseUrl}/api/courts/forum-catalog/resolve`, {
    headers,
    params: { query: "Tis Hazari Court" },
  });
  await expectStatus(ambiguous, 200, "ambiguous court-complex alias");
  const ambiguousBody = await ambiguous.json();
  expect(ambiguousBody.status).toBe("ambiguous");
  expect(ambiguousBody.candidates).toHaveLength(2);

  const resolved = await api.get(`${apiBaseUrl}/api/courts/forum-catalog/resolve`, {
    headers,
    params: { query: "Saket Court", district: "South Delhi" },
  });
  await expectStatus(resolved, 200, "contextual court-complex alias");
  expect((await resolved.json()).resolved_entry.id).toBe(
    "district:india-gov:delhi:southdelhi",
  );

  const create = await api.post(`${apiBaseUrl}/api/matters/`, {
    headers,
    data: {
      title: `September 04 alias matter ${RUN_ID}`,
      matter_code: `RAM904-ALIAS-${RUN_ID}`.toUpperCase().slice(0, 78),
      practice_area: "Commercial Litigation",
      status: "intake",
      forum_level: "lower_court",
      court_name: "saket-court",
      forum_district: "South Delhi",
    },
  });
  await expectStatus(create, 200, "manual alias-backed matter create");
  const matter = /** @type {MatterRecord} */ ((await create.json()));
  createdMatterIds.add(matter.id);
  expect(matter).toEqual(
    expect.objectContaining({
      court_name: "South District Court, New Delhi",
      forum_catalog_entry_id: "district:india-gov:delhi:southdelhi",
      forum_state: "Delhi",
      forum_district: "South Delhi",
    }),
  );

  await signIn(page);
  await page.goto(`${WEB_BASE_URL}/app/matters/${matter.id}`);
  await expect(page.getByText("South District Court, New Delhi").first()).toBeVisible();
}

module.exports = {
  beforeAll,
  afterAll,
  providerEndpointsPublishInr1000,
  aVerificationPendingBareActSection,
  courtComplexAliasesResolveWithContext,
};
