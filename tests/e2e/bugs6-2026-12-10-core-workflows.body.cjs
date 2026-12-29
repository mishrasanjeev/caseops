// @ts-check
// Run-only bodies for bugs6-2026-12-10-core-workflows.spec.ts.
"use strict";

const { expect } = require("@playwright/test");
const { localTransportHeaders, noPaidProviderHeaders } = require("./support/cost-controls");

/** @typedef {import("@playwright/test").Page} Page */
/** @typedef {import("@playwright/test").APIRequestContext} APIRequestContext */
/** @typedef {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page" | "request">} PageAndRequest */
/** @typedef {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page">} PageOnly */

/** @typedef {{ webBase: string; apiBase: string; slug: string; email: string; password: string }} Bugs6Config */
/** @typedef {{ access_token: string; company: { id: string; slug: string }; membership: { id: string; role: string } }} LoginPayload */
/** @typedef {{ id: string; matter_code: string; title: string; status: string; updated_at: string }} MatterSummary */

const { randomUUID } = require("node:crypto");

let serialCounter = 0;
/** @type {Bugs6Config | null} */
let cachedLoopbackConfig = null;

/**
 * Resolve target URLs and credentials. On non-loopback targets (staging/prod),
 * CASEOPS_RAM_PROD_PASSWORD is strictly required. On loopback CI targets where
 * CASEOPS_RAM_PROD_PASSWORD is unset, bootstrap one ephemeral company per worker.
 * @param {APIRequestContext} request
 * @returns {Promise<Bugs6Config>}
 */
async function loadConfig(request) {
  const webBase = (process.env.CASEOPS_WEB_BASE_URL || "http://localhost:3100").replace(/\/$/, "");
  const apiBase = (
    process.env.CASEOPS_API_BASE_URL ||
    process.env.PROD_API_BASE_URL ||
    `http://127.0.0.1:${process.env.CASEOPS_E2E_API_PORT || "8000"}`
  ).replace(/\/$/, "");
  const loopbackHosts = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
  const isLoopback =
    loopbackHosts.has(new URL(webBase).hostname) && loopbackHosts.has(new URL(apiBase).hostname);
  const slug = (process.env.CASEOPS_RAM_PROD_SLUG || "test-legal").trim();
  const email = (process.env.CASEOPS_RAM_PROD_EMAIL || "ram@testfirm.com").trim();
  const password = (process.env.CASEOPS_RAM_PROD_PASSWORD || "").trim();
  if (password) {
    return { webBase, apiBase, slug, email, password };
  }
  if (!isLoopback) {
    throw new Error(
      "CASEOPS_RAM_PROD_PASSWORD is required; refusing to run without credentials from environment.",
    );
  }
  if (cachedLoopbackConfig && cachedLoopbackConfig.apiBase === apiBase) {
    return cachedLoopbackConfig;
  }
  const nonce = randomUUID().replace(/-/g, "").slice(0, 8);
  const ciSlug = `bugs6-core-${nonce}`;
  const ciEmail = `owner-${ciSlug}@example.com`;
  const ciPassword = `Bugs6Ci!${nonce}`;
  const resp = await request.post(`${apiBase}/api/bootstrap/company`, {
    headers: noPaidProviderHeaders,
    data: {
      company_name: `Bugs6 Core CI ${nonce}`,
      company_slug: ciSlug,
      company_type: "law_firm",
      owner_full_name: "Ram CI Owner",
      owner_email: ciEmail,
      owner_password: ciPassword,
    },
  });
  expect(resp.status(), `CI bootstrap failed (${await resp.text()})`).toBe(200);
  cachedLoopbackConfig = { webBase, apiBase, slug: ciSlug, email: ciEmail, password: ciPassword };
  return cachedLoopbackConfig;
}

/** @param {string} prefix */
function makeStamp(prefix) {
  serialCounter += 1;
  const now = new Date();
  /** @param {number} n */
  const pad = (n) => String(n).padStart(2, "0");
  return `${prefix}-${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}-${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}-${serialCounter}`;
}

/** @param {number} offsetDays */
function isoDateOffset(offsetDays) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** @param {Page} page @param {Bugs6Config} cfg */
async function signInThroughUi(page, cfg) {
  await page.setExtraHTTPHeaders(localTransportHeaders(cfg.webBase));
  await page.goto(`${cfg.webBase}/sign-in`);
  await page.locator("#company-slug").fill(cfg.slug);
  await page.locator("#email").fill(cfg.email);
  await page.locator("#password").fill(cfg.password);
  await page.getByRole("button", { name: /^Sign in$/ }).click();
  await page.waitForURL(/\/app(?:[/?]|$)/);
}

/** @param {APIRequestContext} request @param {Bugs6Config} cfg */
async function apiAuth(request, cfg) {
  const res = await request.post(`${cfg.apiBase}/api/auth/login`, {
    headers: noPaidProviderHeaders,
    data: { company_slug: cfg.slug, email: cfg.email, password: cfg.password },
  });
  expect(res.status(), "API login must succeed").toBe(200);
  const payload = /** @type {LoginPayload} */ (await res.json());
  return {
    actor: payload,
    headers: {
      ...noPaidProviderHeaders,
      Authorization: `Bearer ${payload.access_token}`,
    },
  };
}

/**
 * @param {APIRequestContext} request
 * @param {Bugs6Config} cfg
 * @param {Record<string, string>} headers
 * @param {string} matterId
 * @param {string} reason
 */
async function disposeMatterQuietly(request, cfg, headers, matterId, reason) {
  try {
    const read = await request.get(`${cfg.apiBase}/api/matters/${matterId}`, { headers });
    if (read.status() !== 200) return;
    const current = /** @type {MatterSummary} */ (await read.json());
    if (current.status === "disposed") return;
    await request.patch(`${cfg.apiBase}/api/matters/${matterId}/lifecycle/status`, {
      headers,
      data: {
        to_status: "disposed",
        expected_from_status: current.status,
        expected_updated_at: current.updated_at,
        reason,
      },
    });
  } catch {
    // Cleanup must not mask an assertion error.
  }
}

/**
 * @param {APIRequestContext} request
 * @param {Bugs6Config} cfg
 * @param {Record<string, string>} headers
 * @param {string} code
 * @returns {Promise<MatterSummary | null>}
 */
async function findMatterByCode(request, cfg, headers, code) {
  const params = new URLSearchParams({ q: code, limit: "50" });
  const res = await request.get(`${cfg.apiBase}/api/matters/?${params.toString()}`, { headers });
  if (res.status() !== 200) return null;
  const body = /** @type {{ matters: MatterSummary[] }} */ (await res.json());
  return body.matters.find((m) => m.matter_code === code) ?? null;
}

/**
 * @param {APIRequestContext} request
 * @param {Bugs6Config} cfg
 * @param {Record<string, string>} headers
 * @param {Record<string, unknown>} payload
 * @returns {Promise<MatterSummary>}
 */
async function createSyntheticMatter(request, cfg, headers, payload) {
  const res = await request.post(`${cfg.apiBase}/api/matters/`, { headers, data: payload });
  expect(res.status(), "Create synthetic matter fixture").toBe(200);
  return /** @type {MatterSummary} */ (await res.json());
}

/** @param {Page} page */
async function expectNoHorizontalOverflow(page) {
  const ok = await page.evaluate(
    () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
  );
  expect(ok, "Page must not overflow horizontally").toBe(true);
}

/**
 * Test 1: BUG-001..004
 * @param {PageAndRequest} fixtures
 */
async function causeListFiltersEditAndDates({ page, request }) {
  const cfg = await loadConfig(request);
  const { headers } = await apiAuth(request, cfg);
  const stamp = makeStamp("B6CL");
  const tomorrow = isoDateOffset(1);
  const matter = await createSyntheticMatter(request, cfg, headers, {
    title: `Cause List Regression Matter ${stamp}`,
    matter_code: stamp,
    practice_area: "Commercial",
    forum_level: "high_court",
    court_name: "Delhi High Court",
    status: "active",
    next_hearing_on: tomorrow,
  });

  try {
    const hearingRes = await request.post(`${cfg.apiBase}/api/matters/${matter.id}/hearings`, {
      headers,
      data: {
        hearing_on: tomorrow,
        forum_name: "Delhi High Court",
        purpose: `Cause list regression listing ${stamp}`,
      },
    });
    expect(hearingRes.status(), "Seed tomorrow hearing for cause list").toBe(200);

    await page.setViewportSize({ width: 1440, height: 900 });
    await signInThroughUi(page, cfg);
    await page.goto(`${cfg.webBase}/app/cause-list`);

    // BUG-001: Old free-text filters removed; ForumSelector dropdowns present.
    await expect(page.getByTestId("cause-list-forum-category")).toBeVisible();
    await expect(page.getByTestId("cause-list-forum-state")).toBeVisible();
    await expect(page.getByTestId("cause-list-forum-high-court")).toBeVisible();
    await expect(page.getByLabel("Court", { exact: true })).toHaveCount(0);
    await expect(page.getByLabel("Practice area", { exact: true })).toHaveCount(0);
    await expect(page.getByLabel("Include disposed", { exact: true })).toHaveCount(0);

    const statusSelect = page.getByRole("combobox", { name: "Status", exact: true });
    await expect(statusSelect.locator("option", { hasText: /^Disposed$/ })).toHaveCount(1);
    await expect(statusSelect.locator("option", { hasText: /^Closed$/ })).toHaveCount(0);

    // Filter by Maharashtra -> Bombay High Court, then clear court filter.
    await page.getByTestId("cause-list-forum-state").selectOption("Maharashtra");
    await expect(page.getByTestId("cause-list-court-filter-status")).toContainText("Bombay High Court");
    await page.getByTestId("cause-list-clear-court-filter").click();

    // Preview tomorrow's cause list and verify DD-MM-YYYY formatting (BUG-004).
    await page.getByRole("button", { name: /Preview/i }).click();
    const row1 = page.getByTestId("cause-list-row-1");
    await expect(row1).toBeVisible();
    const dateCell = row1.getByTestId("cause-list-date");
    await expect(dateCell).toHaveText(/^\d{2}-\d{2}-\d{4}$/);
    await expect(row1).not.toContainText(tomorrow);

    // BUG-004 (2026-12-21) & BUG-003: Separate Court number and Item number inputs + firm employee dropdown.
    await page.getByRole("button", { name: "Edit row 1 for this list" }).click();
    const editForm = page.getByRole("form", { name: "Edit row 1 for this list" });
    await expect(editForm).toBeVisible();
    const courtNumberInput = editForm.getByLabel("Court number", { exact: true });
    const itemNumberInput = editForm.getByLabel("Item number", { exact: true });
    await expect(courtNumberInput).toBeVisible();
    await expect(itemNumberInput).toBeVisible();
    await courtNumberInput.fill("05");
    await itemNumberInput.fill("17");

    const lawyerSelect = editForm.getByLabel("Lawyer appearing");
    const tagName = await lawyerSelect.evaluate((el) => el.tagName);
    expect(tagName).toBe("SELECT");
    const optionCount = await lawyerSelect.locator("option").count();
    expect(optionCount).toBeGreaterThan(0);
    const selectableOption = await lawyerSelect.evaluate((el) => {
      const sel = /** @type {HTMLSelectElement} */ (el);
      const found = Array.from(sel.options).find((o) => o.value && !o.disabled);
      return found ? found.value : "";
    });
    if (selectableOption) {
      await lawyerSelect.selectOption(selectableOption);
    }

    await editForm.getByRole("button", { name: "Apply to this list" }).click();
    await expect(page.getByTestId("cause-list-edit-banner")).toContainText(/1 row edited for this list only/i);
    await expect(row1.getByTestId("cause-list-court-number")).toContainText("05");
    await expect(row1.getByTestId("cause-list-item-number")).toContainText("17");
  } finally {
    await disposeMatterQuietly(request, cfg, headers, matter.id, "Cleanup Bugs (6) cause list regression fixture.");
  }
}

/**
 * Test 2: BUG-005, BUG-044 (desktop + mobile)
 * @param {PageOnly} fixtures
 */
async function hearingsDashboardScrollAndMobile({ page }) {
  const cfg = await loadConfig(page.request);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signInThroughUi(page, cfg);
  await page.goto(`${cfg.webBase}/app/hearings`);

  await expect(page.getByRole("heading", { level: 1, name: "Hearings", exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);

  // BUG-005: Scroll containers use hidden scrollbar + overscroll containment.
  const scrollBoxes = page.locator('[data-testid^="hearings-list-scroll-"]');
  const scrollCount = await scrollBoxes.count();
  for (let idx = 0; idx < scrollCount; idx += 1) {
    const cls = (await scrollBoxes.nth(idx).getAttribute("class")) || "";
    expect(cls).toContain("overflow-y-auto");
    expect(cls).toContain("overscroll-contain");
    expect(cls).toContain("scrollbar-none");
  }

  // BUG-005 / BUG-044: Clean labels (no raw snake_case forum codes) and no raw ISO YYYY-MM-DD dates in hearing rows.
  const mainText = (await page.locator("main").textContent()) || "";
  expect(mainText).not.toMatch(/\b(high_court|lower_court|supreme_court)\b/);
  expect(mainText).not.toMatch(/\b20\d{2}-\d{2}-\d{2}\b/);

  // Mobile viewport check (393x851)
  await page.setViewportSize({ width: 393, height: 851 });
  await expect(page.getByTestId("hearing-filters-toggle")).toBeVisible();
  await page.getByTestId("hearing-filters-toggle").click();
  await expect(page.locator("#hearing-filters")).toBeVisible();
  await expect(page.getByLabel("Exact hearing date")).toBeVisible();
  await expectNoHorizontalOverflow(page);
}

/**
 * Test 3: BUG-007..010
 * @param {PageAndRequest} fixtures
 */
async function mattersTagsAndValidation({ page, request }) {
  const cfg = await loadConfig(request);
  const { headers } = await apiAuth(request, cfg);
  const stamp = makeStamp("B6MT");
  const customTagName = `Maritime ${stamp}`;
  /** @type {string | null} */
  let createdMatterId = null;
  /** @type {string | null} */
  let createdTagId = null;

  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signInThroughUi(page, cfg);
    await page.goto(`${cfg.webBase}/app/matters`);

    // BUG-009: Removed bulk-tag bar & Manage tags button.
    await expect(page.getByText("Bulk tag visible rows")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Tag visible/i })).toHaveCount(0);
    await expect(page.getByTestId("manage-tags-open")).toHaveCount(0);

    // BUG-007 + R6: open Filters, then 47 tags dropdown with hidden scrollbar and overscroll containment.
    await page.getByTestId("matter-filters-toggle").click();
    await page.getByTestId("matter-tag-filter").click();
    const tagList = page.getByTestId("matter-tag-filter-list");
    await expect(tagList).toBeVisible();
    const tagListClass = (await tagList.getAttribute("class")) || "";
    expect(tagListClass).toContain("scrollbar-none");
    expect(tagListClass).toContain("overscroll-contain");
    const tagItems = await tagList.getByRole("menuitemcheckbox").count();
    expect(tagItems).toBeGreaterThanOrEqual(47);
    await page.keyboard.press("Escape");

    // BUG-008 & BUG-010: New Matter validation + multi-select tags + Other custom tag.
    await page.locator("main").getByTestId("new-matter-trigger").first().click();
    const dialog = page.getByRole("dialog", { name: "New matter" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId("new-matter-court-combobox")).toHaveValue(/.+/, { timeout: 15_000 });

    await dialog.getByLabel("Title").fill("123456");
    await dialog.getByLabel("Matter code").fill(stamp);
    await dialog.getByLabel("Practice area").fill("Commercial");
    await dialog.getByRole("button", { name: /Create matter/i }).click();
    await expect(dialog.getByText(/must contain letters/i)).toBeVisible();

    await dialog.getByLabel("Title").fill(`Commercial Dispute ${stamp}`);
    await dialog.getByTestId("new-matter-more-details").click();
    await dialog.getByTestId("new-matter-tags-trigger").click();
    await page.getByRole("menuitemcheckbox").first().click();
    await page.getByTestId("new-matter-tag-other").click();
    await page.keyboard.press("Escape");

    const customInput = dialog.getByTestId("new-matter-custom-tag-input");
    await expect(customInput).toBeVisible();
    await customInput.fill(customTagName);
    await dialog.getByTestId("new-matter-custom-tag-add").click();
    await expect(dialog.getByTestId("new-matter-selected-tag")).toHaveCount(2);

    const createResponse = page.waitForResponse(
      (r) => new URL(r.url()).pathname === "/api/matters/" && r.request().method() === "POST",
    );
    await dialog.getByRole("button", { name: /Create matter/i }).click();
    const createdResp = await createResponse;
    expect(createdResp.status()).toBe(200);
    const createdMatter = /** @type {MatterSummary & { tags?: Array<{ id: string; name: string }> }} */ (
      await createdResp.json()
    );
    createdMatterId = createdMatter.id;
    const customTagObj = (createdMatter.tags || []).find((t) => t.name === customTagName);
    if (customTagObj) createdTagId = customTagObj.id;

    // BUG-010: Overview shows read-only tag pills; tag add/remove controls live ONLY inside Edit Matter.
    await page.goto(`${cfg.webBase}/app/matters/${createdMatterId}`);
    await expect(page.getByTestId("matter-tag-chip").first()).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Add an existing tag" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Remove tag/i })).toHaveCount(0);

    await page.getByTestId("matter-edit-open").click();
    await expect(page.getByRole("combobox", { name: "Add an existing tag" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Remove tag/i }).first()).toBeVisible();
    await page.getByTestId("matter-edit-cancel").click();
  } finally {
    if (createdMatterId) {
      await disposeMatterQuietly(request, cfg, headers, createdMatterId, "Cleanup Bugs (6) matters tag regression fixture.");
    }
    if (createdTagId) {
      await request.delete(`${cfg.apiBase}/api/matter-tags/${createdTagId}`, { headers }).catch(() => undefined);
    }
  }
}

/**
 * Test 4: BUG-011, BUG-019
 * @param {PageAndRequest} fixtures
 */
async function bulkUploadAndUpdateTagsConflictHold({ page, request }) {
  const cfg = await loadConfig(request);
  const { headers } = await apiAuth(request, cfg);
  const stamp = makeStamp("B6BK");
  /** @type {string | null} */
  let importedMatterId = null;

  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signInThroughUi(page, cfg);

    // BUG-011: Verify bulk-upload CSV template contains Tags column.
    const importTpl = await request.get(`${cfg.apiBase}/api/matters/imports/template?format=csv`, { headers });
    expect(importTpl.status()).toBe(200);
    const importCsvHeader = (await importTpl.text()).split(/\r?\n/)[0] || "";
    expect(importCsvHeader).toMatch(/\bTags\b/i);

    // BUG-011: Verify bulk-update CSV template contains Tags column.
    const updateTpl = await request.get(`${cfg.apiBase}/api/matters/bulk-update/template?format=csv`, { headers });
    expect(updateTpl.status()).toBe(200);
    const updateCsvHeader = (await updateTpl.text()).split(/\r?\n/)[0] || "";
    expect(updateCsvHeader).toMatch(/\bTags\b/i);

    // Identify an existing client name so opposing-party overlap triggers auto-conflict hold (BUG-019).
    const clientsRes = await request.get(`${cfg.apiBase}/api/clients/?limit=10`, { headers });
    expect(clientsRes.status()).toBe(200);
    const clientsBody = /** @type {{ clients: Array<{ name: string }> }} */ (await clientsRes.json());
    let conflictingName = clientsBody.clients[0]?.name || "";
    if (!conflictingName) {
      conflictingName = `Trident Conflict Seed ${stamp} Pvt Ltd`;
      const seedClientRes = await request.post(`${cfg.apiBase}/api/clients/`, {
        headers,
        data: {
          name: conflictingName,
          client_type: "corporate",
          primary_contact_name: "Conflict Seed Contact",
          primary_contact_email: `conflict-${stamp.toLowerCase()}@example.com`,
          primary_contact_phone: "+91 98765 43210",
          city: "New Delhi",
        },
      });
      expect([200, 201]).toContain(seedClientRes.status());
    }

    // Navigate to Bulk Upload page and validate guidance + CSV upload with Tags & conflict hold.
    await page.goto(`${cfg.webBase}/app/matters/imports`);
    await expect(page.getByTestId("matter-import-compatibility-guidance")).toContainText(/Tags/i);
    await expect(page.getByTestId("matter-import-compatibility-guidance")).toContainText(/conflict hold/i);
    await expect(page.getByTestId("matter-import-template-csv")).toBeEnabled();
    await expect(page.getByTestId("matter-import-template-xlsx")).toBeEnabled();

    const csvPayload = [
      "Matter Title,Matter Code,Practice Area,Forum,Opposing Party,Tags",
      `"Bulk Conflict Hold ${stamp}","${stamp}","Commercial","High Court","${conflictingName}","Commercial"`,
    ].join("\n");

    await page.getByTestId("matter-import-file").setInputFiles({
      name: `bugs6-import-${stamp}.csv`,
      mimeType: "text/csv",
      buffer: Buffer.from(csvPayload, "utf-8"),
    });
    await page.getByTestId("matter-import-validate").click();
    await expect(page.getByTestId("matter-import-confirm")).toBeEnabled();
    await page.getByTestId("matter-import-confirm").click();

    await expect(page.getByTestId("matter-import-conflict-hold-summary")).toBeVisible();
    const created = await findMatterByCode(request, cfg, headers, stamp);
    if (created) {
      importedMatterId = created.id;
      expect(created.status).toBe("on_hold");
    }

    // Navigate to Bulk Update page and verify Tags + conflict hold guidance & controls.
    await page.goto(`${cfg.webBase}/app/matters/bulk-update`);
    await expect(page.getByRole("heading", { name: "Bulk update existing matters" })).toBeVisible();
    await expect(page.locator("main")).toContainText(/Tags accepts comma- or semicolon-separated/i);
    await expect(page.locator("main")).toContainText(/conflict hold/i);
    await expect(page.getByRole("button", { name: "CSV", exact: true })).toBeEnabled();
    await expect(page.getByRole("button", { name: "XLSX", exact: true })).toBeEnabled();
  } finally {
    if (importedMatterId) {
      await disposeMatterQuietly(request, cfg, headers, importedMatterId, "Cleanup Bugs (6) bulk import fixture.");
    }
  }
}

/**
 * Test 5: BUG-013, BUG-047
 * @param {PageAndRequest} fixtures
 */
async function clientsKycAndValidation({ page, request }) {
  const cfg = await loadConfig(request);
  const { headers } = await apiAuth(request, cfg);
  const stamp = makeStamp("B6CLN");
  const clientName = `QA Client ${stamp} LLP`;
  const matter = await createSyntheticMatter(request, cfg, headers, {
    title: `Client KYC Link Guard ${stamp}`,
    matter_code: stamp,
    practice_area: "Commercial",
    forum_level: "high_court",
    status: "active",
  });

  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signInThroughUi(page, cfg);
    await page.goto(`${cfg.webBase}/app/clients`);

    // BUG-047: Add Client dialog inline validation.
    await page.getByTestId("new-client-open").click();
    await page.getByTestId("new-client-name").fill("123456");
    await expect(page.getByText(/Name must contain letters/i)).toBeVisible();
    await expect(page.getByTestId("new-client-submit")).toBeDisabled();

    const addClientDialog = page.getByRole("dialog");
    await addClientDialog.getByTestId("new-client-name").fill(clientName);
    await addClientDialog.getByRole("textbox", { name: "Email", exact: true }).fill("not-an-email");
    await addClientDialog.getByRole("textbox", { name: "Phone", exact: true }).fill("abc123");
    await addClientDialog.getByTestId("new-client-more-details").click();
    await addClientDialog.getByRole("textbox", { name: "Postal code", exact: true }).fill("12345");
    await expect(addClientDialog.getByText(/valid email/i)).toBeVisible();
    await expect(addClientDialog.getByText(/Phone cannot contain letters/i)).toBeVisible();
    await expect(addClientDialog.getByText(/6-digit Indian PIN/i)).toBeVisible();
    await expect(addClientDialog.getByTestId("new-client-submit")).toBeDisabled();

    // Fix fields and submit valid client.
    await addClientDialog.getByRole("textbox", { name: "Email", exact: true }).fill(`qa-${stamp.toLowerCase()}@example.com`);
    await addClientDialog.getByRole("textbox", { name: "Phone", exact: true }).fill("+919811122244");
    await addClientDialog.getByRole("textbox", { name: "Postal code", exact: true }).fill("110001");
    await expect(addClientDialog.getByTestId("new-client-submit")).toBeEnabled();

    const createResp = page.waitForResponse(
      (r) => new URL(r.url()).pathname === "/api/clients/" && r.request().method() === "POST",
    );
    await page.getByTestId("new-client-submit").click();
    const createdClientResp = await createResp;
    expect(createdClientResp.status()).toBe(200);
    const createdClient = /** @type {{ id: string; kyc_status: string }} */ (await createdClientResp.json());

    // BUG-013: Newly created client defaults to Verification required.
    expect(createdClient.kyc_status).toBe("required");
    await expect(page.getByText("Verification required").first()).toBeVisible();

    // BUG-047: Edit Client Identity & Contact inline validation.
    await page.goto(`${cfg.webBase}/app/clients/${createdClient.id}`);
    await page.getByTestId("client-edit-identity").click();
    await page.getByLabel("Legal name").fill("999999");
    await expect(page.getByText(/Legal name must contain letters/i)).toBeVisible();
    await expect(page.getByRole("button", { name: /Save changes/i })).toBeDisabled();
    await page.getByRole("button", { name: /Cancel/i }).click();

    await page.getByTestId("client-edit-contact").click();
    await page.getByLabel("Postal code").fill("123");
    await expect(page.getByText(/6-digit Indian PIN/i)).toBeVisible();
    await expect(page.getByRole("button", { name: /Save changes/i })).toBeDisabled();
    await page.getByRole("button", { name: /Cancel/i }).click();

    // BUG-013 / U-5 (admin override): MatterClientsCard allows linking an unverified client
    // while keeping its KYC status clearly visible.
    await page.goto(`${cfg.webBase}/app/matters/${matter.id}`);
    await page.getByTestId("matter-clients-link-open").click();
    await page.getByLabel("Search clients").fill(clientName);
    const clientSelect = page.getByLabel("Client to link");
    await expect(clientSelect).toBeEnabled();
    const unverifiedOpt = clientSelect.locator("option", { hasText: new RegExp(`${clientName}.*Verification required`, "i") });
    await expect(unverifiedOpt).toHaveCount(1);
    expect(await unverifiedOpt.isDisabled()).toBe(false);
    await clientSelect.selectOption(createdClient.id);
    await expect(page.getByTestId("matter-clients-kyc-notice")).toContainText(/Verification required/i);
    await expect(page.getByTestId("matter-clients-link-submit")).toBeEnabled();
    await page.getByTestId("matter-clients-link-submit").click();
    await expect(page.getByTestId("matter-clients-list")).toContainText(clientName);
  } finally {
    await disposeMatterQuietly(request, cfg, headers, matter.id, "Cleanup Bugs (6) client KYC guard matter.");
  }
}

/**
 * Test 6: BUG-072, BUG-073
 * @param {PageOnly} fixtures
 */
async function portfolioScrollAndKpiLinks({ page }) {
  const cfg = await loadConfig(page.request);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signInThroughUi(page, cfg);
  await page.goto(`${cfg.webBase}/app/portfolio`);

  // BUG-073: All 4 summary KPI cards are clickable links with canonical targets.
  await expect(page.getByTestId("portfolio-kpi-total")).toHaveAttribute("href", "/app/matters");
  await expect(page.getByTestId("portfolio-kpi-intake")).toHaveAttribute("href", "/app/intake");
  await expect(page.getByTestId("portfolio-kpi-hearings")).toHaveAttribute("href", "/app/today");
  await expect(page.getByTestId("portfolio-kpi-idle")).toHaveAttribute(
    "href",
    "/app/matters?status=active&idle_days=30",
  );

  // BUG-072: All 3 breakdown cards have independent 5-row hidden-scrollbar scrollboxes.
  for (const testId of [
    "portfolio-bucket-by-status",
    "portfolio-bucket-by-forum",
    "portfolio-bucket-by-practice-area",
  ]) {
    const list = page.getByTestId(testId);
    await expect(list).toBeVisible();
    const cls = (await list.getAttribute("class")) || "";
    expect(cls).toContain("max-h-[15rem]");
    expect(cls).toContain("overflow-y-auto");
    expect(cls).toContain("overscroll-contain");
    expect(cls).toContain("scrollbar-none");
  }

  // BUG-073: Clicking Active + idle > 30d navigates to Matters with idle_days=30 pill active.
  await page.getByTestId("portfolio-kpi-idle").click();
  await page.waitForURL(/\/app\/matters\?status=active&idle_days=30/);
  await expect(page.getByTestId("matter-idle-days-pill")).toContainText("Idle > 30 days");
}

/**
 * Test 7: BUG-012, BUG-014..017, BUG-024..026, BUG-031..033, BUG-036..037, BUG-108..110
 * @param {PageAndRequest} fixtures
 */
async function matterOverviewHearingsAndCompliance({ page, request }) {
  const cfg = await loadConfig(request);
  const { headers } = await apiAuth(request, cfg);
  const stamp = makeStamp("B6OV");
  const seeded = await findMatterByCode(request, cfg, headers, "MTR-2026-B6-01");
  const syntheticMatter = await createSyntheticMatter(request, cfg, headers, {
    title: `Overview Hearings Regression ${stamp}`,
    matter_code: stamp,
    practice_area: "Commercial",
    forum_level: "high_court",
    court_name: "Delhi High Court",
    status: "active",
  });
  const overviewMatterId = seeded ? seeded.id : syntheticMatter.id;

  try {
    // Seed a past scheduled hearing on the synthetic matter to guarantee Completed split check.
    await request.post(`${cfg.apiBase}/api/matters/${syntheticMatter.id}/hearings`, {
      headers,
      data: {
        hearing_on: isoDateOffset(-10),
        forum_name: "Delhi High Court — Court 7",
        purpose: "Past unclosed listing",
      },
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await signInThroughUi(page, cfg);

    // 1. Overview checks on seeded showcase matter (Last Court Order, Conflict Check center, Hearings split).
    await page.goto(`${cfg.webBase}/app/matters/${overviewMatterId}`);

    // BUG-006 (2026-12-21): ConflictCheckCard right-aligns Run check button.
    const conflictContainer = page.getByTestId("conflict-run-action-container");
    await expect(conflictContainer).toBeVisible();
    expect((await conflictContainer.getAttribute("class")) || "").toContain("justify-end");

    // BUG-015: Last court order source has clean court name without LIVE suffix & valid external href.
    const lastOrderSource = page.getByTestId("matter-overview-last-order-source");
    if ((await lastOrderSource.count()) > 0) {
      await expect(lastOrderSource).toBeVisible();
      const sourceText = (await lastOrderSource.textContent()) || "";
      expect(sourceText).not.toMatch(/\blive\b|_/i);
      const lastOrderLink = page.getByTestId("matter-overview-last-order-link");
      if ((await lastOrderLink.count()) > 0) {
        const href = (await lastOrderLink.getAttribute("href")) || "";
        expect(href).toMatch(/^https?:\/\//);
      }
    }

    // BUG-014: Inactive panel counsel is never recommended.
    await expect(page.getByText("Former Panel Counsel LLP")).toHaveCount(0);

    // BUG-016 / BUG-024: Separated Upcoming & Completed hearings with DD-MM-YYYY dates & deep links.
    const completedCard = page.getByTestId("matter-overview-completed-hearings");
    if ((await completedCard.count()) > 0) {
      await expect(completedCard).toBeVisible();
      const whenEl = completedCard.locator('[data-testid^="matter-overview-hearing-when-"]').first();
      await expect(whenEl).toContainText(/\d{2}-\d{2}-\d{4}/);
    }

    // 2. Matter Hearings tab: Schedule, Edit, Complete, Provenance, Reminders, Order validation (BUG-025, 031..033).
    await page.goto(`${cfg.webBase}/app/matters/${syntheticMatter.id}/hearings`);
    await expect(page.getByTestId("next-hearing-provenance")).toBeVisible();
    await expect(page.getByTestId("matter-compliance-panel")).toBeVisible();

    const futureDate = isoDateOffset(14);
    await page.getByTestId("schedule-hearing-open").click();
    await page.getByTestId("schedule-hearing-date").fill(futureDate);
    await page.getByLabel("Forum / bench").fill("Delhi High Court — Court 14");
    await page.getByLabel("Purpose / stage").fill(`Arguments ${stamp}`);
    const schedResp = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === `/api/matters/${syntheticMatter.id}/hearings` &&
        r.request().method() === "POST",
    );
    await page.getByTestId("schedule-hearing-submit").click();
    const scheduled = /** @type {{ id: string }} */ (await (await schedResp).json());

    await expect(page.getByTestId(`upcoming-hearing-${scheduled.id}`)).toBeVisible();

    // BUG-025: Edit upcoming hearing via modal.
    await page.getByTestId(`hearing-edit-${scheduled.id}`).click();
    await expect(page.getByTestId("edit-hearing-dialog")).toBeVisible();
    await page.getByTestId("edit-hearing-purpose").fill(`Amended Arguments ${stamp}`);
    await page.getByTestId("edit-hearing-submit").click();
    await expect(page.getByTestId(`upcoming-hearing-${scheduled.id}`)).toContainText(
      `Amended Arguments ${stamp}`,
    );

    // BUG-025: Mark completed moves hearing to Completed section.
    await page.getByTestId(`hearing-complete-${scheduled.id}`).click();
    await expect(page.getByTestId(`completed-hearing-${scheduled.id}`)).toBeVisible();

    // BUG-033: Court order creation rejects numeric-only title inline.
    await page.getByTestId("add-court-order-open").first().click();
    await page.getByTestId("add-court-order-date").fill(isoDateOffset(0));
    await page.getByTestId("add-court-order-title").fill("123456");
    await page.getByTestId("add-court-order-summary").fill("Interim stay continued till next date.");
    await page.getByTestId("add-court-order-submit").click();
    await expect(page.getByTestId("add-court-order-error")).toContainText(/must contain letters/i);
    await page.getByRole("button", { name: "Cancel" }).click();

    // BUG-036 / BUG-037: Proceeding Intelligence hidden scroll & non-timeline source links on seeded matter.
    if (seeded) {
      await page.goto(`${cfg.webBase}/app/matters/${seeded.id}/hearings`);
      const signalsTable = page.getByTestId("proceeding-signals-table");
      if ((await signalsTable.count()) > 0) {
        const cls = (await signalsTable.getAttribute("class")) || "";
        expect(cls).toContain("max-h-[24rem]");
        expect(cls).toContain("overflow-y-auto");
        expect(cls).toContain("overscroll-contain");
        expect(cls).toContain("scrollbar-none");
        const sourceLinks = signalsTable.getByRole("link", { name: "View source" });
        const linkCount = await sourceLinks.count();
        for (let i = 0; i < linkCount; i += 1) {
          const href = (await sourceLinks.nth(i).getAttribute("href")) || "";
          expect(href).not.toContain("/timeline");
        }
      }
    }

    // BUG-017: Timeline auto-categorizes past scheduled hearings under Completed hearings with DD-MM-YYYY.
    await page.goto(`${cfg.webBase}/app/matters/${syntheticMatter.id}/timeline`);
    const completedHearingsHeading = page.getByRole("heading", { name: "Completed hearings" });
    await expect(completedHearingsHeading).toBeVisible();
    const completedHearingsCard = completedHearingsHeading.locator("..").locator("..");
    await expect(completedHearingsCard.getByText("Past unclosed listing")).toBeVisible();
    await expect(completedHearingsCard.getByText(/\d{2}-\d{2}-\d{4}/).first()).toBeVisible();

    // BUG-108..110: Litigation Intelligence Review Save Note toast preserves decision buttons.
    await page.goto(`${cfg.webBase}/app/matters/${overviewMatterId}/litigation-intelligence`);
    await expect(page.getByTestId("litigation-review-page")).toBeVisible();
    const noteInputs = page.locator('[data-testid^="litigation-review-note-input-"]');
    if ((await noteInputs.count()) > 0) {
      const firstInput = noteInputs.first();
      const inputTestId = (await firstInput.getAttribute("data-testid")) || "";
      const itemId = inputTestId.replace("litigation-review-note-input-", "");
      await firstInput.fill("Verify annexure pagination before next date.");
      await page.getByTestId(`litigation-review-action-note-${itemId}`).click();
      await expect(page.getByText("Note saved successfully.")).toBeVisible();
    }
  } finally {
    await disposeMatterQuietly(request, cfg, headers, syntheticMatter.id, "Cleanup Bugs (6) overview/hearings fixture.");
  }
}

/**
 * Test 8: BUG-018, BUG-028..030
 * @param {PageAndRequest} fixtures
 */
async function tasksAndNoticesWorkflows({ page, request }) {
  const cfg = await loadConfig(request);
  const { headers } = await apiAuth(request, cfg);
  const stamp = makeStamp("B6TN");
  const matter = await createSyntheticMatter(request, cfg, headers, {
    title: `Tasks and Notices Regression ${stamp}`,
    matter_code: stamp,
    practice_area: "Commercial",
    forum_level: "high_court",
    status: "active",
  });

  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signInThroughUi(page, cfg);

    // 1. BUG-018: Tasks Create, DD-MM-YYYY date, Reassign, Edit pencil modal, and ConfirmDialog Delete.
    await page.goto(`${cfg.webBase}/app/matters/${matter.id}/tasks`);
    const futureDue = isoDateOffset(12);
    await page.getByPlaceholder("Prepare reply affidavit").fill(`Draft Rejoinder ${stamp}`);
    await page.getByLabel("Due").first().fill(futureDue);
    const taskResp = page.waitForResponse(
      (r) => new URL(r.url()).pathname === `/api/matters/${matter.id}/tasks` && r.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Add" }).first().click();
    const createdTask = /** @type {{ id: string }} */ (await (await taskResp).json());

    await expect(page.getByTestId(`matter-task-${createdTask.id}`)).toBeVisible();
    await expect(page.getByTestId(`matter-task-${createdTask.id}`)).toContainText(/\d{2}-\d{2}-\d{4}/);

    // Reassign dropdown before due date.
    const reassign = page.getByTestId(`matter-task-reassign-${createdTask.id}`);
    await expect(reassign).toBeVisible();
    const altOption = await reassign.evaluate((el) => {
      const sel = /** @type {HTMLSelectElement} */ (el);
      const other = Array.from(sel.options).find((o) => o.value && o.value !== sel.value && !o.disabled);
      return other ? other.value : "";
    });
    if (altOption) {
      await reassign.selectOption(altOption);
    }

    // Edit modal.
    await page.getByTestId(`matter-task-edit-${createdTask.id}`).click();
    await expect(page.getByTestId("edit-task-title")).toBeVisible();
    await page.getByTestId("edit-task-title").fill(`Amended Rejoinder ${stamp}`);
    await page.getByTestId("edit-task-submit").click();
    await expect(page.getByTestId(`matter-task-${createdTask.id}`)).toContainText(
      `Amended Rejoinder ${stamp}`,
    );

    // Delete via ConfirmDialog.
    await page.getByTestId(`matter-task-delete-${createdTask.id}`).click();
    await expect(page.getByTestId("matter-task-delete-dialog")).toBeVisible();
    await page.getByTestId("matter-task-delete-dialog-confirm").click();
    await expect(page.getByTestId(`matter-task-${createdTask.id}`)).toHaveCount(0);

    // 2. BUG-028..030: Notices parity, hidden scroll, and Manage notice & links modal.
    await page.goto(`${cfg.webBase}/app/matters/${matter.id}/notices`);
    await page.getByTestId("matter-notice-type").selectOption("Legal demand");
    await page.getByTestId("matter-notice-subject").fill(`Demand Notice ${stamp}`);
    await page.getByTestId("matter-notice-received-on").fill(isoDateOffset(0));
    await page.locator("#notice-reply-due-on").fill(isoDateOffset(7));
    await page.getByTestId("matter-notice-file-input").setInputFiles({
      name: `notice-${stamp}.txt`,
      mimeType: "text/plain",
      buffer: Buffer.from(`Demand notice text for ${stamp}`, "utf-8"),
    });
    await page.getByTestId("matter-notice-upload").click();
    await expect(page.getByText("Notice received uploaded.")).toBeVisible();

    const scrollBox = page.getByTestId("notices-scroll-matter-received");
    await expect(scrollBox).toBeVisible();
    const scrollCls = (await scrollBox.getAttribute("class")) || "";
    expect(scrollCls).toContain("overflow-y-auto");
    expect(scrollCls).toContain("overscroll-contain");
    expect(scrollCls).toContain("scrollbar-none");

    // No broken Manage link redirecting to /documents.
    await expect(page.getByRole("link", { name: /^Manage$/ })).toHaveCount(0);

    // Open Manage notice modal and save an update.
    const manageBtn = page.locator('[data-testid^="manage-notice-btn-"]').first();
    await expect(manageBtn).toBeVisible();
    await manageBtn.click();
    const manageDialog = page.getByTestId("manage-notice-dialog");
    await expect(manageDialog).toBeVisible();
    const editSubject = manageDialog.getByTestId("edit-notice-subject");
    await expect(editSubject).toHaveValue(`Demand Notice ${stamp}`);
    await editSubject.fill(`Updated Demand Notice ${stamp}`);
    await manageDialog.getByTestId("edit-notice-status").selectOption("Replied");
    await manageDialog.getByTestId("edit-notice-submit").click();
    await expect(page.getByText("Notice updated.")).toBeVisible();
  } finally {
    await disposeMatterQuietly(request, cfg, headers, matter.id, "Cleanup Bugs (6) tasks/notices fixture.");
  }
}

/**
 * Test 9: BUG-006, BUG-020, BUG-022..023, BUG-027, BUG-034..035, BUG-038..044
 * @param {PageAndRequest} fixtures
 */
async function documentsRecommendationsStrategyAndComms({ page, request }) {
  const cfg = await loadConfig(request);
  const { headers } = await apiAuth(request, cfg);
  const stamp = makeStamp("B6DC");
  const seeded = await findMatterByCode(request, cfg, headers, "MTR-2026-B6-01");
  const matter = await createSyntheticMatter(request, cfg, headers, {
    title: `Docs Strategy Comms Regression ${stamp}`,
    matter_code: stamp,
    practice_area: "Commercial",
    forum_level: "high_court",
    status: "active",
  });

  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signInThroughUi(page, cfg);

    // 1. BUG-020 & BUG-022..023: Documents mandatory fields & File Q&A full-width without chunk/score badges.
    const docMatterId = seeded ? seeded.id : matter.id;
    await page.goto(`${cfg.webBase}/app/matters/${docMatterId}/documents`);

    // StatusBadge must not rely on CSS .capitalize (BUG-006).
    const capitalizedBadges = await page.locator("span.capitalize").count();
    expect(capitalizedBadges).toBe(0);

    await page.getByTestId("matter-attachment-upload").click();
    await expect(page.getByTestId("upload-document-type-error")).toContainText("Document type is required.");
    await expect(page.getByTestId("upload-lifecycle-stage-error")).toContainText("Lifecycle is required.");
    await expect(page.getByTestId("upload-document-date-error")).toContainText("Document date is required.");

    await page.getByTestId("matter-attachment-document-type").selectOption("evidence");
    await expect(page.getByTestId("upload-document-type-error")).toHaveCount(0);
    await expect(page.getByTestId("upload-lifecycle-stage-error")).toHaveCount(0);

    const qaInput = page.getByTestId("matter-file-qa-question");
    if ((await qaInput.count()) > 0 && (await qaInput.isEnabled())) {
      await qaInput.fill("What claim amount is stated in the plaint?");
      await page.getByTestId("matter-file-qa-submit").click();
      const resultBox = page.locator('[data-testid^="matter-file-qa-result-"]').first();
      await expect(resultBox).toBeVisible({ timeout: 30_000 });
      await expect(resultBox).not.toContainText(/\bChunk \d+\b/);
      await expect(resultBox).not.toContainText(/\bScore \d+\b/);
      const answerBox = page.getByTestId("matter-file-qa-answer");
      if ((await answerBox.count()) > 0) {
        const ansCls = (await answerBox.getAttribute("class")) || "";
        expect(ansCls).toContain("w-full");
        expect(ansCls).not.toContain("max-w-4xl");
      }
    }

    // 2. BUG-038..040: AI Recommendations single active button state.
    await page.goto(`${cfg.webBase}/app/matters/${matter.id}/recommendations`);
    const authBtn = page.getByTestId("generate-authority-recommendation");
    const forumBtn = page.getByTestId("generate-forum-recommendation");
    await expect(authBtn).toHaveAttribute("data-active", "true");
    await expect(forumBtn).toHaveAttribute("data-active", "false");

    // 3. BUG-041: Strategy title validation on Create and Edit.
    await page.goto(`${cfg.webBase}/app/matters/${matter.id}/strategy`);
    await page.getByTestId("strategy-entry-body").fill("Detailed commercial strategy work product.");
    for (const invalidTitle of ["Short", "1234567890", "Legal@Plan#2026"]) {
      await page.getByTestId("strategy-entry-title").fill(invalidTitle);
      await page.getByTestId("strategy-entry-save").click();
      await expect(page.getByTestId("strategy-entry-title-error")).toBeVisible();
    }

    const validStrategyTitle = `Legal-Plan.${stamp}`;
    await page.getByTestId("strategy-entry-title").fill(validStrategyTitle);
    await page.getByTestId("strategy-entry-save").click();
    await expect(page.getByText(validStrategyTitle)).toBeVisible();

    await page.getByTestId("strategy-entry-edit").first().click();
    await page.getByTestId("strategy-entry-title").fill("1234567890");
    await page.getByTestId("strategy-entry-save").click();
    await expect(page.getByTestId("strategy-entry-title-error")).toContainText(/must contain letters/i);

    // 4. BUG-034..035 & BUG-042..044: Communications validation, descending order, Edit/Delete, Compose attachment & email validation.
    await page.goto(`${cfg.webBase}/app/matters/${matter.id}/communications`);
    await page.getByTestId("comm-log-toggle").click();
    await page.getByTestId("comm-recipient").fill("123456");
    await page.getByTestId("comm-body").fill("@#$%^");
    await page.getByTestId("comm-submit").click();
    await expect(page.getByTestId("comm-recipient-error")).toBeVisible();
    await expect(page.getByTestId("comm-body-error")).toBeVisible();

    // Log first then second manual communication and confirm newest-first ordering.
    await page.getByTestId("comm-recipient").fill("Rahul Sharma");
    await page.getByTestId("comm-body").fill(`First logged call ${stamp}`);
    await page.getByTestId("comm-submit").click();
    await expect(page.getByTestId("comm-recipient")).toBeHidden();
    await expect(page.locator("main ul").getByText(`First logged call ${stamp}`)).toBeVisible();

    await page.getByTestId("comm-log-toggle").click();
    await expect(page.getByTestId("comm-recipient")).toBeVisible();
    await page.getByTestId("comm-recipient").fill("Rahul Sharma");
    await page.getByTestId("comm-body").fill(`Second logged call ${stamp}`);
    await page.getByTestId("comm-submit").click();
    await expect(page.getByTestId("comm-recipient")).toBeHidden();
    await expect(page.locator("main ul").getByText(`Second logged call ${stamp}`)).toBeVisible();

    const timelineText = (await page.locator("main ul").first().textContent()) || "";
    expect(timelineText.indexOf(`Second logged call ${stamp}`)).toBeLessThan(
      timelineText.indexOf(`First logged call ${stamp}`),
    );
    expect(timelineText).toMatch(/\d{2}-\d{2}-\d{4}/);

    // Edit manual communication.
    await page.locator('[data-testid^="comm-edit-"]').first().click();
    await expect(page.getByTestId("comm-edit-form")).toBeVisible();
    await page.getByTestId("comm-body").fill(`Edited logged call ${stamp}`);
    await page.getByTestId("comm-submit").click();
    await expect(page.getByText("Communication updated.")).toBeVisible();

    // Delete manual communication via ConfirmDialog.
    await page.locator('[data-testid^="comm-delete-"]').first().click();
    await expect(page.getByTestId("comm-delete-dialog")).toBeVisible();
    await page.getByRole("button", { name: "Delete communication" }).click();
    await expect(page.getByText("Communication deleted.")).toBeVisible();

    // BUG-043: Compose & send email validation & attachment binding.
    await page.getByTestId("comm-send-toggle").click();
    for (const badEmail of ["abc", "user@", "user@gmail", "user name@gmail.com"]) {
      await page.getByTestId("comm-send-recipient-email").fill(badEmail);
      await expect(page.getByTestId("comm-send-recipient-email-error")).toBeVisible();
      await expect(page.getByTestId("comm-send-preview")).toBeDisabled();
    }

    await page.getByTestId("comm-send-recipient-email").fill("client@example.com");
    await page.getByTestId("comm-send-recipient-name").fill("Rahul Sharma");
    await page.getByTestId("comm-send-subject").fill(`Hearing update ${stamp}`);
    await page.getByTestId("comm-send-body").fill("Please find the attached filing update.");
    await page.getByTestId("comm-send-file-input").setInputFiles({
      name: `update-${stamp}.pdf`,
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.4\n1 0 obj <<>> endobj\ntrailer <<>>\n%%EOF\n", "utf-8"),
    });
    await expect(page.locator('[data-testid^="comm-send-attachment-"]').first()).toContainText(
      `update-${stamp}.pdf`,
    );
    await page.getByTestId("comm-send-preview").click();
    await expect(page.getByTestId("comm-send-preview-attachments")).toContainText(
      `update-${stamp}.pdf`,
    );
    await expect(page.getByTestId("comm-send-submit")).toBeEnabled();
  } finally {
    await disposeMatterQuietly(request, cfg, headers, matter.id, "Cleanup Bugs (6) docs/strategy/comms fixture.");
  }
}

module.exports = {
  causeListFiltersEditAndDates,
  hearingsDashboardScrollAndMobile,
  mattersTagsAndValidation,
  bulkUploadAndUpdateTagsConflictHold,
  clientsKycAndValidation,
  portfolioScrollAndKpiLinks,
  matterOverviewHearingsAndCompliance,
  tasksAndNoticesWorkflows,
  documentsRecommendationsStrategyAndComms,
};
