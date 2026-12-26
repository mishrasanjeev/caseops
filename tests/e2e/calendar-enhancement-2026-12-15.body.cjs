// @ts-check
// Run-only bodies for calendar-enhancement-2026-12-15.spec.ts (local App CI + live prod dual-mode).
"use strict";

const { expect } = require("@playwright/test");
const { randomUUID } = require("node:crypto");
const { localTransportHeaders, noPaidProviderHeaders } = require("./support/cost-controls");

/** @typedef {import("@playwright/test").Page} Page */
/** @typedef {import("@playwright/test").Browser} Browser */
/** @typedef {import("@playwright/test").APIRequestContext} APIRequestContext */
/** @typedef {{ webBase: string; apiBase: string; slug: string; email: string; password: string; isLoopback: boolean }} CalConfig */
/** @typedef {{ access_token: string; company: { id: string; slug: string }; membership: { id: string; role: string } }} LoginPayload */

/** @type {CalConfig | null} */
let cachedLoopbackConfig = null;

/**
 * @param {APIRequestContext} request
 * @returns {Promise<CalConfig>}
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
    return { webBase, apiBase, slug, email, password, isLoopback };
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
  const ciSlug = `cal-enh-ci-${nonce}`;
  const ciEmail = `owner-${ciSlug}@example.com`;
  const ciPassword = `CalEnhCi!${nonce}`;
  const resp = await request.post(`${apiBase}/api/bootstrap/company`, {
    headers: noPaidProviderHeaders,
    data: {
      company_name: `Calendar CI Firm ${nonce}`,
      company_slug: ciSlug,
      company_type: "law_firm",
      owner_full_name: "Calendar CI Owner",
      owner_email: ciEmail,
      owner_password: ciPassword,
    },
  });
  expect(resp.status(), `CI bootstrap failed (${await resp.text()})`).toBe(200);
  cachedLoopbackConfig = {
    webBase,
    apiBase,
    slug: ciSlug,
    email: ciEmail,
    password: ciPassword,
    isLoopback: true,
  };
  return cachedLoopbackConfig;
}

/** @param {Date} base @param {number} deltaDays */
function isoOffset(base, deltaDays) {
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + deltaDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** @param {Page} page @param {CalConfig} cfg */
async function signInThroughUi(page, cfg) {
  await page.setExtraHTTPHeaders(localTransportHeaders(cfg.webBase));
  await page.goto(`${cfg.webBase}/sign-in`);
  await page.locator("#company-slug").fill(cfg.slug);
  await page.locator("#email").fill(cfg.email);
  await page.locator("#password").fill(cfg.password);
  await page.getByRole("button", { name: /^Sign in$/ }).click();
  await page.waitForURL(/\/app(?:[/?]|$)/, { timeout: 30_000 });
}

/** @param {APIRequestContext} request @param {CalConfig} cfg */
async function apiAuth(request, cfg) {
  const res = await request.post(`${cfg.apiBase}/api/auth/login`, {
    headers: noPaidProviderHeaders,
    data: { company_slug: cfg.slug, email: cfg.email, password: cfg.password },
  });
  expect(res.status(), `API login failed (${await res.text()})`).toBe(200);
  const payload = /** @type {LoginPayload} */ (await res.json());
  return {
    token: payload.access_token,
    headers: {
      ...noPaidProviderHeaders,
      Authorization: `Bearer ${payload.access_token}`,
    },
    companyId: payload.company.id,
    membershipId: payload.membership.id,
  };
}

/**
 * Seed a dedicated test matter with a timed hearing, a task, an overdue deadline,
 * and a completed hearing so every Calendar Enhancement view and filter has
 * deterministic persisted data.
 *
 * @param {APIRequestContext} request
 * @param {CalConfig} cfg
 * @param {Record<string, string>} headers
 */
async function seedCalendarFixture(request, cfg, headers) {
  const nonce = randomUUID().replace(/-/g, "").slice(0, 6).toUpperCase();
  const now = new Date();
  const tomorrow = isoOffset(now, 1);
  const postponed = isoOffset(now, 3);
  const nextWeek = isoOffset(now, 5);
  const overdueDay = isoOffset(now, -2);
  const yesterday = isoOffset(now, -1);
  const matterCode = `CAL-ENH-${nonce}`;
  const caseNumber = `CS(COMM)/${nonce}/2026`;
  const clientName = `Acme Calendar Client ${nonce}`;

  const matterResp = await request.post(`${cfg.apiBase}/api/matters/`, {
    headers,
    data: {
      matter_code: matterCode,
      title: `Calendar Enhancement Matter ${nonce}`,
      practice_area: "Commercial",
      forum_level: "high_court",
      court_name: "Delhi High Court",
      client_name: clientName,
      case_number: caseNumber,
    },
  });
  expect(matterResp.status(), `Create matter failed: ${await matterResp.text()}`).toBe(200);
  const matter = await matterResp.json();
  const matterId = String(matter.id);

  // 1. Timed upcoming hearing (10:30 exact)
  const hResp = await request.post(`${cfg.apiBase}/api/matters/${matterId}/hearings`, {
    headers,
    data: {
      hearing_on: tomorrow,
      forum_name: "Delhi High Court",
      purpose: `Injunction arguments ${nonce}`,
      time_status: "exact",
      hearing_time: "10:30:00",
      timezone: "Asia/Kolkata",
    },
  });
  expect(hResp.status(), `Create hearing failed: ${await hResp.text()}`).toBe(200);
  const hearing = await hResp.json();

  // 2. Completed hearing yesterday (for Completed quick view)
  const doneHResp = await request.post(`${cfg.apiBase}/api/matters/${matterId}/hearings`, {
    headers,
    data: {
      hearing_on: yesterday,
      forum_name: "Delhi High Court",
      purpose: `Completed mention ${nonce}`,
      time_status: "exact",
      hearing_time: "11:00:00",
      timezone: "Asia/Kolkata",
    },
  });
  expect(doneHResp.status(), `Create completed hearing failed: ${await doneHResp.text()}`).toBe(200);
  const doneHearing = await doneHResp.json();
  const markDoneResp = await request.patch(
    `${cfg.apiBase}/api/matters/${matterId}/hearings/${doneHearing.id}`,
    {
      headers,
      data: { status: "completed", outcome_note: "Concluded in court." },
    },
  );
  expect(markDoneResp.status(), `Complete hearing failed: ${await markDoneResp.text()}`).toBe(200);

  // 3. Task in 5 days
  const tResp = await request.post(`${cfg.apiBase}/api/matters/${matterId}/tasks`, {
    headers,
    data: {
      title: `File written synopsis ${nonce}`,
      due_on: nextWeek,
      priority: "high",
    },
  });
  expect(tResp.status(), `Create task failed: ${await tResp.text()}`).toBe(200);
  const task = await tResp.json();

  // 4. Overdue statutory deadline 2 days ago
  const dResp = await request.post(`${cfg.apiBase}/api/matters/${matterId}/deadlines`, {
    headers,
    data: {
      title: `Overdue statutory reply ${nonce}`,
      due_on: overdueDay,
      kind: "filing_deadline",
    },
  });
  expect(dResp.status(), `Create overdue deadline failed: ${await dResp.text()}`).toBe(200);
  const deadline = await dResp.json();

  return {
    nonce,
    matterId,
    matterCode,
    caseNumber,
    clientName,
    tomorrow,
    postponed,
    nextWeek,
    overdueDay,
    yesterday,
    hearingId: String(hearing.id),
    doneHearingId: String(doneHearing.id),
    taskId: String(task.id),
    deadlineId: String(deadline.id),
  };
}

/**
 * Dispose the synthetic fixture matter so live production stays clean.
 *
 * @param {APIRequestContext} request
 * @param {CalConfig} cfg
 * @param {Record<string, string>} headers
 * @param {string} matterId
 */
async function cleanupMatter(request, cfg, headers, matterId) {
  await request.patch(`${cfg.apiBase}/api/matters/${matterId}`, {
    headers,
    data: { status: "closed" },
  }).catch(() => undefined);
}

/**
 * @param {{ page: Page; request: APIRequestContext }} args
 */
async function desktopCalendarEnhancementJourney({ page, request }) {
  await page.setViewportSize({ width: 1440, height: 900 });
  const cfg = await loadConfig(request);
  const auth = await apiAuth(request, cfg);
  const fx = await seedCalendarFixture(request, cfg, auth.headers);

  try {
    await signInThroughUi(page, cfg);
    await page.goto(`${cfg.webBase}/app/calendar?view=month&date=${fx.tomorrow}`);
    await expect(page.getByRole("heading", { name: "Calendar", exact: true })).toBeVisible();

    // CAL-01: Verify all 5 view tabs (Year, Month, Week, Day, Agenda)
    for (const tab of ["year", "month", "week", "day", "agenda"]) {
      await expect(page.getByTestId(`calendar-view-${tab}`)).toBeVisible();
    }

    // Verify zero forbidden technical jargon anywhere on the page
    const bodyText = (await page.locator("body").textContent()) || "";
    expect(bodyText).not.toMatch(/OAuth|webhook|Microsoft Graph/i);
    expect(bodyText).not.toMatch(/\b[A-Z]{3,}_[A-Z_]{3,}\b/);

    // Switch to Agenda view and verify date-wise grouping shows our hearing + task
    await page.getByTestId("calendar-view-agenda").click();
    await expect(page.getByTestId("calendar-agenda-view")).toBeVisible();
    await expect(page.getByTestId(`calendar-event-hearing:${fx.hearingId}`)).toBeVisible();
    await expect(page.getByTestId(`calendar-event-task:${fx.taskId}`)).toBeVisible();

    // R7: Show: All / Hearings / Deadlines / Tasks switcher
    await page.getByTestId("calendar-show-hearings").click();
    await expect(page.getByTestId(`calendar-event-hearing:${fx.hearingId}`)).toBeVisible();
    await expect(page.getByTestId(`calendar-event-task:${fx.taskId}`)).toHaveCount(0);
    await page.getByTestId("calendar-show-all").click();
    await expect(page.getByTestId(`calendar-event-task:${fx.taskId}`)).toBeVisible();

    // CAL-02: Quick views (inside Filters drawer in R7) — Overdue & Completed
    await page.getByTestId("calendar-filters-toggle").click();
    await expect(page.getByTestId("calendar-filters-panel")).toBeVisible();
    await page.getByTestId("calendar-quick-overdue").click();
    await expect(page.getByTestId(`calendar-event-deadline:${fx.deadlineId}`)).toBeVisible();
    await expect(page.getByTestId(`calendar-event-hearing:${fx.hearingId}`)).toHaveCount(0);

    await page.getByTestId("calendar-quick-completed").click();
    await expect(page.getByTestId(`calendar-event-hearing:${fx.doneHearingId}`)).toBeVisible();

    // Clear quick view back to upcoming 7 days and exercise 6-field Filters panel
    await page.getByTestId("calendar-quick-upcoming_7").click();
    await expect(page.getByTestId(`calendar-event-hearing:${fx.hearingId}`)).toBeVisible();

    await page.getByTestId("calendar-filter-matter").fill(fx.matterCode);
    await page.getByTestId("calendar-filter-type").selectOption("task_date");
    await expect(page.getByTestId(`calendar-event-task:${fx.taskId}`)).toBeVisible();
    await expect(page.getByTestId(`calendar-event-hearing:${fx.hearingId}`)).toHaveCount(0);

    // Clear filters and open Day view for the timed 10:30 hearing
    await page.getByTestId("calendar-filters-clear").click();
    await page.goto(`${cfg.webBase}/app/calendar?view=day&date=${fx.tomorrow}`);
    await expect(page.getByTestId(`calendar-day-pane-${fx.tomorrow}`)).toBeVisible();

    // CAL-01: Day time slots — Business hours (09:00–19:00) vs Full day (00:00–23:00)
    await expect(page.getByTestId("calendar-hours-business")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("calendar-day-slot-10")).toContainText(
      `Injunction arguments ${fx.nonce}`,
    );
    await expect(page.getByTestId("calendar-day-slot-00")).toHaveCount(0);

    await page.getByTestId("calendar-hours-full").click();
    await expect(page.getByTestId("calendar-hours-full")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("calendar-day-slot-00")).toBeVisible();
    await expect(page.getByTestId("calendar-day-slot-23")).toBeVisible();
    await page.getByTestId("calendar-hours-business").click();

    // Switch to Week view and confirm time-slot anchor hours render cleanly
    await page.getByTestId("calendar-view-week").click();
    await expect(page.getByTestId(`calendar-week-day-${fx.tomorrow}`)).toBeVisible();
    await expect(page.getByTestId(`calendar-week-slot-${fx.tomorrow}-10`)).toContainText(
      "Delhi High Court",
    );

    // CAL-03 + CAL-05 + CAL-07: Click event -> side panel opens WITHOUT leaving /app/calendar
    const urlBeforeClick = page.url();
    await page.getByTestId(`calendar-event-hearing:${fx.hearingId}`).click();
    const sidePanel = page.getByTestId("calendar-event-side-panel");
    await expect(sidePanel).toBeVisible();
    expect(page.url()).toBe(urlBeforeClick);
    await expect(sidePanel).toContainText(fx.matterCode);
    await expect(sidePanel).toContainText(fx.caseNumber);
    await expect(sidePanel).toContainText("Delhi High Court");
    await expect(sidePanel.getByTestId("calendar-event-open-matter")).toHaveAttribute(
      "href",
      `/app/matters/${fx.matterId}`,
    );
    await expect(sidePanel.getByTestId("calendar-event-history")).toContainText("Hearing scheduled");

    // In-place update directly on the canonical source hearing (date + adjourned + reason)
    await sidePanel.locator("#calendar-panel-date").fill(fx.postponed);
    await sidePanel.getByTestId("calendar-panel-status").selectOption("adjourned");
    await sidePanel
      .getByTestId("calendar-panel-reason")
      .fill("Adjourned for final arguments compilation");
    await sidePanel.getByTestId("calendar-panel-save").click();
    await expect(sidePanel.getByTestId("calendar-panel-save-message")).toContainText(
      "Saved directly to the source record.",
    );
    await expect(sidePanel.getByTestId("calendar-event-history")).toContainText(
      "Hearing postponed / adjourned",
    );
    await expect(sidePanel.getByTestId("calendar-event-history")).toContainText(fx.postponed);
    await sidePanel.getByTestId("calendar-event-side-panel-close").click();
    await expect(sidePanel).toBeHidden();

    // Reload and confirm canonical source-of-truth persistence (exact 1 hearing on postponed date)
    await page.goto(`${cfg.webBase}/app/calendar?view=day&date=${fx.postponed}`);
    await expect(page.getByTestId(`calendar-event-hearing:${fx.hearingId}`)).toHaveCount(1);

    // CAL-04: Unified Legal Date Suggestions panel (Review required)
    const sugPanel = page.getByTestId("calendar-date-suggestions-panel");
    await expect(sugPanel).toBeVisible();
    await expect(sugPanel).toContainText("Review required");
    await sugPanel.getByTestId("calendar-date-suggestions-scan").click();
    await expect(sugPanel).toContainText(/Scanned \d+ sources/);

    // CAL-06: Daily Briefing & Availability free-slot dialogs
    await page.getByTestId("calendar-briefing-open").click();
    const briefingDialog = page.getByTestId("calendar-briefing-dialog");
    await expect(briefingDialog).toBeVisible();
    await expect(briefingDialog).toContainText("Daily calendar briefing");
    await page.keyboard.press("Escape");
    await expect(briefingDialog).toBeHidden();

    await page.getByTestId("calendar-availability-open").click();
    const availDialog = page.getByTestId("calendar-availability-dialog");
    await expect(availDialog).toBeVisible();
    await expect(availDialog).toContainText("09:00");
    await page.keyboard.press("Escape");
    await expect(availDialog).toBeHidden();

    // Zero horizontal overflow at desktop 1440px
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
  } finally {
    await cleanupMatter(request, cfg, auth.headers, fx.matterId);
  }
}

/**
 * @param {{ browser: Browser; request: APIRequestContext }} args
 */
async function mobileCalendarEnhancementJourney({ browser, request }) {
  const cfg = await loadConfig(request);
  const auth = await apiAuth(request, cfg);
  const fx = await seedCalendarFixture(request, cfg, auth.headers);
  const context = await browser.newContext({
    viewport: { width: 393, height: 851 },
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();

  try {
    await signInThroughUi(page, cfg);

    // Agenda view on phone (393x851) + side panel + zero horizontal overflow
    await page.goto(`${cfg.webBase}/app/calendar?view=agenda&date=${fx.tomorrow}`);
    await expect(page.getByTestId("calendar-agenda-view")).toBeVisible();
    await expect(page.getByTestId(`calendar-event-hearing:${fx.hearingId}`)).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);

    // Click event in Agenda -> side panel opens cleanly on mobile without overflow
    await page.getByTestId(`calendar-event-hearing:${fx.hearingId}`).click();
    const sidePanel = page.getByTestId("calendar-event-side-panel");
    await expect(sidePanel).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await sidePanel.getByTestId("calendar-event-side-panel-close").click();
    await expect(sidePanel).toBeHidden();

    // Time-slotted Day view on phone
    await page.getByTestId("calendar-view-day").click();
    await expect(page.getByTestId("calendar-hours-business")).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);

    // Filters toggle on phone
    await page.getByTestId("calendar-filters-toggle").click();
    await expect(page.getByTestId("calendar-filters-panel")).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);

    // Year view on phone keeps January above the fold (Filter bar hidden in Year view)
    await page.getByTestId("calendar-view-year").click();
    await expect(page.getByTestId("calendar-year-grid")).toBeVisible();
    await expect(page.getByTestId("calendar-controls-bar")).toHaveCount(0);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
  } finally {
    await context.close();
    await cleanupMatter(request, cfg, auth.headers, fx.matterId);
  }
}

module.exports = {
  desktopCalendarEnhancementJourney,
  mobileCalendarEnhancementJourney,
};
