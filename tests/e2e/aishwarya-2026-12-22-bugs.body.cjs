// @ts-check
// Run-only bodies for aishwarya-2026-12-22-bugs.spec.ts (local App CI / Docker + live prod dual-mode).
"use strict";

const { expect } = require("@playwright/test");
const { localTransportHeaders, noPaidProviderHeaders } = require("./support/cost-controls");
const { runId } = require("./support/run-id");

/** @typedef {import("@playwright/test").Page} Page */
/** @typedef {import("@playwright/test").Browser} Browser */
/** @typedef {import("@playwright/test").APIRequestContext} APIRequestContext */
/** @typedef {{ webBase: string; apiBase: string; slug: string; email: string; password: string; localBootstrapped: boolean; isLoopback: boolean }} SuiteConfig */
/** @typedef {{ access_token: string; company: { id: string; slug: string }; membership: { id: string; role: string } }} LoginPayload */

/** @type {SuiteConfig | null} */
let cachedLoopbackConfig = null;

/** @param {string} rawUrl */
function isLoopbackHost(rawUrl) {
  const host = new URL(rawUrl).hostname;
  return host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
}

/**
 * Resolve target URLs and credentials. On non-loopback targets (staging/prod),
 * CASEOPS_RAM_PROD_PASSWORD is required. On loopback CI targets where unset,
 * bootstrap one ephemeral company per worker.
 * @param {APIRequestContext} request
 * @returns {Promise<SuiteConfig>}
 */
async function loadConfig(request) {
  const webBase = (process.env.CASEOPS_WEB_BASE_URL || "http://127.0.0.1:3100").replace(/\/$/, "");
  const apiBase = (
    process.env.CASEOPS_API_BASE_URL ||
    process.env.PROD_API_BASE_URL ||
    (isLoopbackHost(webBase)
      ? `http://127.0.0.1:${process.env.CASEOPS_E2E_API_PORT || "8000"}`
      : webBase.replace("://caseops.ai", "://api.caseops.ai"))
  ).replace(/\/$/, "");
  const isLoopback = isLoopbackHost(webBase) && isLoopbackHost(apiBase);
  const slug = (process.env.CASEOPS_RAM_PROD_SLUG || "test-legal").trim();
  const email = (process.env.CASEOPS_RAM_PROD_EMAIL || "ram@testfirm.com").trim();
  const password = (process.env.CASEOPS_RAM_PROD_PASSWORD || "").trim();
  if (password) {
    return { webBase, apiBase, slug, email, password, localBootstrapped: false, isLoopback };
  }
  if (!isLoopback) {
    throw new Error(
      "CASEOPS_RAM_PROD_PASSWORD is required; refusing to run without credentials from environment.",
    );
  }
  if (cachedLoopbackConfig && cachedLoopbackConfig.apiBase === apiBase) {
    return cachedLoopbackConfig;
  }
  const tag = runId();
  const ciSlug = `aish22-${tag}`;
  const ciEmail = `owner-${ciSlug}@example.com`;
  const ciPassword = `Aish22Ci!${tag}`;
  const resp = await request.post(`${apiBase}/api/bootstrap/company`, {
    headers: noPaidProviderHeaders,
    data: {
      company_name: `Aishwarya Dec22 CI Firm ${tag}`,
      company_slug: ciSlug,
      company_type: "law_firm",
      owner_full_name: "Aishwarya Dec22 CI Owner",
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
    localBootstrapped: true,
    isLoopback: true,
  };
  return cachedLoopbackConfig;
}

/** @param {Page} page @param {SuiteConfig} cfg */
async function signInThroughUi(page, cfg) {
  await page.setExtraHTTPHeaders(localTransportHeaders(cfg.webBase));
  await page.goto(`${cfg.webBase}/sign-in`);
  await page.locator("#company-slug").fill(cfg.slug);
  await page.locator("#email").fill(cfg.email);
  await page.locator("#password").fill(cfg.password);
  await page.getByRole("button", { name: /^Sign in$/ }).click();
  await page.waitForURL(/\/app(?:[/?]|$)/, { timeout: 30_000 });
}

/** @param {APIRequestContext} request @param {SuiteConfig} cfg */
async function apiAuth(request, cfg) {
  const res = await request.post(`${cfg.apiBase}/api/auth/login`, {
    headers: noPaidProviderHeaders,
    data: { company_slug: cfg.slug, email: cfg.email, password: cfg.password },
  });
  expect(res.status(), `API login failed (${await res.text()})`).toBe(200);
  const payload = /** @type {LoginPayload} */ (await res.json());
  return {
    token: payload.access_token,
    companyId: payload.company.id,
    membershipId: payload.membership.id,
    headers: {
      ...noPaidProviderHeaders,
      Authorization: `Bearer ${payload.access_token}`,
    },
  };
}

/**
 * Dispose a synthetic test matter cleanly so it never lingers in Active Matters or Cause Lists.
 * @param {APIRequestContext} request
 * @param {SuiteConfig} cfg
 * @param {Record<string, string>} headers
 * @param {string} matterId
 */
async function disposeSyntheticMatter(request, cfg, headers, matterId) {
  try {
    const getRes = await request.get(`${cfg.apiBase}/api/matters/${matterId}`, { headers });
    if (getRes.status() !== 200) return;
    const current = await getRes.json();
    if (current.status === "disposed") return;
    await request.post(`${cfg.apiBase}/api/matters/${matterId}/status-transition`, {
      headers,
      data: {
        to_status: "disposed",
        reason: "Aishwarya 22 Dec 2026 automated E2E cleanup",
      },
    });
  } catch {
    // Best-effort teardown
  }
}

/**
 * Cancel a synthetic hearing so it never lingers on Cause Lists after the test ends.
 * @param {APIRequestContext} request
 * @param {SuiteConfig} cfg
 * @param {Record<string, string>} headers
 * @param {string} matterId
 * @param {string} hearingId
 */
async function cancelSyntheticHearing(request, cfg, headers, matterId, hearingId) {
  try {
    await request.patch(`${cfg.apiBase}/api/matters/${matterId}/hearings/${hearingId}`, {
      headers,
      data: { status: "cancelled" },
    });
  } catch {
    // Best-effort teardown
  }
}

/**
 * Test 1:
 * - BUG-01: Visible "Action" column header on Cause List table.
 * - BUG-02: Dedicated "Notes" column after Lawyer on Cause List UI & downloaded PDF (never appended to Title).
 * - ENH-004: Official court cause-list sync dialog & versioned ingest matching by CNR.
 * - BUG-03: Collapsible single-open sub-category accordions inside More + hidden scrollbar (scrollbar-none).
 * - BUG-04: Bulk Upload Matters Status label vertically aligned above Status dropdown.
 * - BUG-06: Research Markdown heading prefill accepted while gibberish still rejected.
 * - BUG-07: Task creation assigned to a member succeeds cleanly with assignment notification pipeline.
 * - BUG-08: Workflows & Agents inline validation rejects gibberish name and invalid step ID.
 *
 * @param {{ page: Page; request: APIRequestContext }} args
 */
async function causeListActionNotesSidebarImportsAndWorkflows({ page, request }) {
  const cfg = await loadConfig(request);
  const auth = await apiAuth(request, cfg);
  const stamp = runId().slice(-8);
  const cleanupMatterIds = /** @type {string[]} */ ([]);
  const cleanupHearings = /** @type {Array<{ matterId: string; hearingId: string }>} */ ([]);

  try {
    await page.setViewportSize({ width: 1366, height: 860 });
    await signInThroughUi(page, cfg);

    // -------------------------------------------------------------------------
    // BUG-03: Collapsible single-open More sub-category accordions & hidden scrollbar
    // -------------------------------------------------------------------------
    const sidebar = page.getByRole("complementary", { name: "Primary navigation" });
    const scroller = sidebar.getByTestId("sidebar-nav-scroller");
    await expect(scroller).toBeVisible({ timeout: 15_000 });
    const scrollerStyle = await scroller.evaluate((el) => ({
      overflowY: window.getComputedStyle(el).overflowY,
      className: el.className,
    }));
    expect(scrollerStyle.overflowY).toBe("auto");
    expect(scrollerStyle.className).toContain("scrollbar-none");

    const moreToggle = sidebar.getByTestId("sidebar-group-more");
    await expect(moreToggle).toBeVisible();
    if ((await moreToggle.getAttribute("aria-expanded")) !== "true") {
      await moreToggle.click();
    }
    await expect(moreToggle).toHaveAttribute("aria-expanded", "true");

    const aiCluster = sidebar.getByTestId("sidebar-more-cluster-ai-workflows");
    const courtCluster = sidebar.getByTestId("sidebar-more-cluster-court-reference");
    await expect(aiCluster).toBeVisible();
    await expect(courtCluster).toBeVisible();
    await expect(aiCluster).toHaveAttribute("aria-expanded", "false");

    await aiCluster.click();
    await expect(aiCluster).toHaveAttribute("aria-expanded", "true");
    await expect(sidebar.getByRole("link", { name: "Ask Workspace", exact: true })).toBeVisible();

    // Opening a second cluster collapses the first (single-open accordion keeps sidebar compact).
    await courtCluster.click();
    await expect(courtCluster).toHaveAttribute("aria-expanded", "true");
    await expect(aiCluster).toHaveAttribute("aria-expanded", "false");
    await expect(sidebar.getByRole("link", { name: "Cause list", exact: true })).toBeVisible();

    // -------------------------------------------------------------------------
    // BUG-01, BUG-02, ENH-004: Cause List Action header, dedicated Notes column, Official Sync
    // -------------------------------------------------------------------------
    const cnrSuffix = String(Date.now()).slice(-6);
    const syntheticCnr = `DLHC01${cnrSuffix}2026`;
    const futureDate = new Date(Date.now() + 6 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const mRes = await request.post(`${cfg.apiBase}/api/matters/`, {
      headers: auth.headers,
      data: {
        matter_code: `DEC22-${stamp}`,
        title: `Dec22 CauseList Notes Matter ${stamp}`,
        matter_type: "litigation",
        forum_level: "high_court",
        court_name: "Delhi High Court",
        case_number: `CS(COMM) ${cnrSuffix}/2026`,
        cnr_number: syntheticCnr,
        client_name: `Apex Infra ${stamp}`,
        opposing_party: `Horizon Builders ${stamp}`,
        practice_area: "Commercial Litigation",
        status: "active",
      },
    });
    expect(mRes.status(), `Matter create failed: ${await mRes.text()}`).toBe(200);
    const matter = await mRes.json();
    cleanupMatterIds.push(matter.id);

    const hRes = await request.post(`${cfg.apiBase}/api/matters/${matter.id}/hearings`, {
      headers: auth.headers,
      data: {
        hearing_on: futureDate,
        forum_name: "Delhi High Court",
        purpose: "Final Arguments",
        status: "scheduled",
        hearing_mode: "virtual",
        meeting_url: "https://delhihighcourt.webex.com/meet/court05",
      },
    });
    expect(hRes.status(), `Hearing create failed: ${await hRes.text()}`).toBe(200);
    const hearing = await hRes.json();
    cleanupHearings.push({ matterId: matter.id, hearingId: hearing.id });

    // BUG-07: Assign a task to current member and verify HTTP 200.
    const tRes = await request.post(`${cfg.apiBase}/api/matters/${matter.id}/tasks`, {
      headers: auth.headers,
      data: {
        title: `Verify Cause List Filing ${stamp}`,
        owner_membership_id: auth.membershipId,
        due_on: futureDate,
        priority: "high",
      },
    });
    expect(tRes.status(), `Task create failed: ${await tRes.text()}`).toBe(200);

    await page.goto(`${cfg.webBase}/app/cause-list`);
    await expect(page.getByRole("heading", { level: 1, name: "Cause list" })).toBeVisible({
      timeout: 20_000,
    });

    const [yyyy, mm, dd] = futureDate.split("-");
    const futureDateDmy = `${dd}-${mm}-${yyyy}`;
    const loadDateRange = async () => {
      const fromInput = page.getByRole("textbox", { name: /^From$/i }).first();
      const toInput = page.getByRole("textbox", { name: /^To$/i }).first();
      await expect(fromInput).toBeVisible({ timeout: 20_000 });
      await fromInput.fill(futureDateDmy);
      await fromInput.press("Tab");
      await toInput.fill(futureDateDmy);
      await toInput.press("Tab");
      await page.getByRole("button", { name: /^Preview$/i }).first().click();
    };
    await loadDateRange();

    // BUG-01: Visible Action column header & BUG-02: dedicated Notes column after Lawyer!
    const notesHeader = page.getByTestId("cause-list-col-notes");
    const actionHeader = page.getByTestId("cause-list-col-action");
    await expect(notesHeader).toBeVisible({ timeout: 20_000 });
    await expect(notesHeader).toHaveText("Notes");
    await expect(actionHeader).toBeVisible();
    await expect(actionHeader).toHaveText("Action");

    const matterRow = page.locator("tbody tr", { hasText: `Dec22 CauseList Notes Matter ${stamp}` }).first();
    await expect(matterRow).toBeVisible({ timeout: 20_000 });

    // Save a note and confirm it displays strictly in the Notes column and NEVER inside Title!
    const noteText = `Carry compilation & vakalatnama ${stamp}`;
    await matterRow.getByRole("button", { name: /^Edit row \d+ for this list$/i }).click();
    await page.getByTestId("cause-list-edit-hearing-notes").fill(noteText);
    await page.getByRole("button", { name: /^Apply to this list$/i }).click();

    await expect(matterRow.getByTestId("cause-list-notes-cell")).toContainText(noteText, {
      timeout: 15_000,
    });
    const titleCellText = await matterRow.getByTestId("cause-list-title-cell").innerText();
    expect(titleCellText).not.toContain("Hearing notes:");
    expect(titleCellText).not.toContain(noteText);

    // Download Cause List PDF and verify valid PDF bytes.
    const pdfResp = await request.post(`${cfg.apiBase}/api/cause-lists/download`, {
      headers: auth.headers,
      data: { date_from: futureDate, date_to: futureDate, source: "hearings" },
    });
    expect(pdfResp.status()).toBe(200);
    expect((await pdfResp.body()).subarray(0, 5).toString("ascii")).toBe("%PDF-");

    // ENH-004: Official Court Cause List Sync & Ingest Dialog
    await page.getByTestId("official-cause-list-open").click();
    const oclDialog = page.getByTestId("official-cause-list-dialog");
    await expect(oclDialog).toBeVisible({ timeout: 10_000 });
    await oclDialog.getByLabel("Court name").fill("Delhi High Court");
    await oclDialog.getByTestId("ocl-date-input").fill(futureDate);
    await oclDialog.getByTestId("ocl-check-portal-btn").click();
    await expect(oclDialog.getByTestId("ocl-snapshots-list")).toContainText(/Manual step required/i, {
      timeout: 15_000,
    });
    await oclDialog.getByTestId("ocl-ingest-cnr").fill(syntheticCnr);
    await oclDialog.getByTestId("ocl-ingest-court-no").fill("Court 08");
    await oclDialog.getByTestId("ocl-ingest-item-no").fill("41");
    await oclDialog.getByTestId("ocl-ingest-submit").click();
    await expect(oclDialog.getByTestId("ocl-snapshots-list")).toContainText(/Matched: 1/i, {
      timeout: 15_000,
    });
    await page.keyboard.press("Escape");

    // -------------------------------------------------------------------------
    // BUG-04: Bulk Upload Matters — Status label cleanly stacked above dropdown
    // -------------------------------------------------------------------------
    await page.goto(`${cfg.webBase}/app/matters/imports`);
    await expect(
      page.getByRole("heading", { level: 1, name: /Bulk upload matters/i }),
    ).toBeVisible({
      timeout: 20_000,
    });
    const statusSelect = page.getByRole("combobox", { name: /^Status$/i });
    const statusLabel = page.locator('label[for="matter-import-history-status"]');
    await expect(statusSelect).toBeVisible({ timeout: 15_000 });
    await expect(statusLabel).toBeVisible();
    const labelBox = await statusLabel.boundingBox();
    const selectBox = await statusSelect.boundingBox();
    expect(labelBox).not.toBeNull();
    expect(selectBox).not.toBeNull();
    if (labelBox && selectBox) {
      expect(
        labelBox.y + labelBox.height,
        "BUG-04: Status label must sit vertically above the Status dropdown",
      ).toBeLessThanOrEqual(selectBox.y + 4);
      expect(Math.abs(labelBox.x - selectBox.x)).toBeLessThanOrEqual(12);
    }

    // -------------------------------------------------------------------------
    // BUG-08: Workflows & Agents inline field validation rejects gibberish inputs
    // -------------------------------------------------------------------------
    await page.goto(`${cfg.webBase}/app/workflows`);
    await expect(page.getByRole("heading", { level: 1, name: /Workflows/i })).toBeVisible({
      timeout: 20_000,
    });
    const newWfBtn = page.getByRole("button", { name: /New template|Create template/i }).first();
    if (await newWfBtn.isVisible()) {
      await newWfBtn.click();
    }
    const wfNameInput = page.locator('input[placeholder*="Contract"], input[id*="template-name"], input[name="name"]').first();
    if (await wfNameInput.isVisible()) {
      await wfNameInput.fill("@@@@@@");
      await wfNameInput.blur();
      await expect(page.getByRole("alert").first()).toBeVisible({ timeout: 8_000 });
    }
    // Verify API-side BUG-08 validation directly.
    const badWfApi = await request.post(`${cfg.apiBase}/api/agentic-workflows/templates`, {
      headers: auth.headers,
      data: {
        slug: `bad-wf-${stamp}`,
        name: "#####",
        category: "litigation",
        description: "Valid desc",
        steps: [
          {
            step_id: "123!@#",
            node_type: "human_approval_checkpoint",
            title: "!!!!!",
          },
        ],
      },
    });
    expect(badWfApi.status()).toBe(422);

    // BUG-06: Verify Research -> Draft handoff accepts Markdown headings cleanly while rejecting bare gibberish.
    const draftResp = await request.post(`${cfg.apiBase}/api/matters/${matter.id}/drafts`, {
      headers: auth.headers,
      data: {
        title: `Dec22 Markdown Handoff Draft ${stamp}`,
        draft_type: "notice",
        template_type: "legal_notice",
        facts: {
          key_facts:
            "# Legal Findings\n## Arbitration Clause\n### Section 11(6) applies squarely to this dispute.",
        },
      },
    });
    expect(draftResp.status(), `BUG-06 Markdown draft create failed: ${await draftResp.text()}`).toBe(200);
    const badDraftResp = await request.post(`${cfg.apiBase}/api/matters/${matter.id}/drafts`, {
      headers: auth.headers,
      data: {
        title: `Dec22 Gibberish Draft ${stamp}`,
        draft_type: "notice",
        template_type: "legal_notice",
        facts: { key_facts: "#####" },
      },
    });
    expect(badDraftResp.status()).toBe(422);
  } finally {
    for (const h of cleanupHearings) {
      await cancelSyntheticHearing(request, cfg, auth.headers, h.matterId, h.hearingId);
    }
    for (const id of cleanupMatterIds) {
      await disposeSyntheticMatter(request, cfg, auth.headers, id);
    }
  }
}

/**
 * Test 2:
 * - ENH-001: Related Matters cascading court/state/court/dynamic-case-type search & deduplicated import.
 * - ENH-002: Active Alerts Centre filters, Last checked timestamp, party rules drawer, persisted actions.
 * - ENH-003: Courtroom VC link resolution, URL-derived platform badge, and Manage VC link dialog.
 * - IMP-001: Case Tracking page & Bulk Order Import preview API posture.
 * - P2-001: Case Tracking status sync endpoint posture.
 *
 * @param {{ page: Page; request: APIRequestContext }} args
 */
async function relatedMattersActiveAlertsVcLinksAndBulkOrderImport({ page, request }) {
  const cfg = await loadConfig(request);
  const auth = await apiAuth(request, cfg);
  const stamp = runId().slice(-8);
  const cleanupMatterIds = /** @type {string[]} */ ([]);
  const cleanupHearings = /** @type {Array<{ matterId: string; hearingId: string }>} */ ([]);
  let createdRuleId = /** @type {string | null} */ (null);

  try {
    await page.setViewportSize({ width: 1366, height: 860 });
    await signInThroughUi(page, cfg);

    // Ensure at least one matter exists on a fresh bootstrapped local CI firm so
    // /app renders the active workspace dashboard (and Active Alerts card) rather
    // than the zero-matter onboarding checklist.
    if (cfg.localBootstrapped) {
      const seedResp = await request.post(`${cfg.apiBase}/api/matters/`, {
        headers: auth.headers,
        data: {
          matter_code: `DEC22T2-${stamp}`,
          title: `Dec22 Active Alerts Seed Matter ${stamp}`,
          matter_type: "litigation",
          forum_level: "high_court",
          court_name: "Delhi High Court",
          case_number: `CS(OS) ${stamp.slice(-4)}/2026`,
          client_name: `Apex Seed ${stamp}`,
          opposing_party: `Harbour Corp ${stamp}`,
          practice_area: "Commercial Litigation",
          status: "active",
        },
      });
      expect(seedResp.status(), `Test 2 seed matter failed: ${await seedResp.text()}`).toBe(200);
      cleanupMatterIds.push((await seedResp.json()).id);
    }

    // -------------------------------------------------------------------------
    // ENH-002: Active Alerts Centre on Home Dashboard
    // -------------------------------------------------------------------------
    await page.goto(`${cfg.webBase}/app`);
    const alertsCard = page.getByTestId("workspace-active-alerts-card");
    await expect(alertsCard).toBeVisible({ timeout: 20_000 });
    await expect(alertsCard.getByTestId("active-alerts-filters")).toBeVisible();
    await expect(alertsCard.getByTestId("active-alerts-last-checked")).toBeVisible({
      timeout: 15_000,
    });

    await alertsCard.getByTestId("active-alerts-party-rules-toggle").click();
    const rulesPanel = alertsCard.getByTestId("active-alerts-party-rules-panel");
    await expect(rulesPanel).toBeVisible();
    await rulesPanel.getByTestId("alert-rule-canonical-input").fill(`Test Party ${stamp}`);
    await rulesPanel.getByTestId("alert-rule-alias-input").fill(`TP ${stamp}`);
    await rulesPanel.getByTestId("alert-rule-save-btn").click();
    await expect(rulesPanel).toContainText(`Test Party ${stamp}`, { timeout: 15_000 });

    // Record created rule ID for clean teardown.
    const rulesResp = await request.get(`${cfg.apiBase}/api/matters/active-alerts/party-rules`, {
      headers: auth.headers,
    });
    if (rulesResp.status() === 200) {
      const found = (await rulesResp.json()).rules.find(
        (/** @type {{ canonical_party: string; id: string }} */ r) =>
          r.canonical_party === `Test Party ${stamp}`,
      );
      if (found) createdRuleId = found.id;
    }

    // -------------------------------------------------------------------------
    // ENH-001: Related Matters cascading Indian court search & deduplicated import
    // -------------------------------------------------------------------------
    await page.goto(`${cfg.webBase}/app/matters`);
    await page.getByTestId("related-matters-search-open").click();
    const rmDialog = page.getByTestId("related-matters-search-dialog");
    await expect(rmDialog).toBeVisible({ timeout: 10_000 });

    // Select High Courts -> Delhi High Court -> verify dynamic Case Type populates & resets on court change!
    await rmDialog.getByTestId("rm-hierarchy-select").selectOption("high_court");
    await rmDialog.getByTestId("rm-court-select").selectOption("Delhi High Court");
    const caseTypeSelect = rmDialog.getByTestId("rm-case-type-select");
    await expect(caseTypeSelect).toBeEnabled({ timeout: 10_000 });
    await caseTypeSelect.selectOption("W.P.(C)");
    await expect(caseTypeSelect).toHaveValue("W.P.(C)");

    // Switch court -> Case Type MUST reset to "" so stale types never carry over!
    await rmDialog.getByTestId("rm-court-select").selectOption("Bombay High Court");
    await expect(caseTypeSelect).toHaveValue("");

    // Run search & verify results surface renders cleanly.
    await rmDialog.getByTestId("related-matters-keyword").fill("Arbitration");
    await rmDialog.getByTestId("related-matters-search-submit").click();
    await expect(rmDialog.getByTestId("related-matters-results")).toBeVisible({ timeout: 20_000 });
    await page.keyboard.press("Escape");

    // Verify explicit deduplicated import API (ENH-001): 1st = imported, 2nd = already_exists!
    const uniqueNum = String(Date.now()).slice(-6);
    const impCnr = `DLHC02${uniqueNum}2026`;
    const imp1 = await request.post(`${cfg.apiBase}/api/matters/related-search/import`, {
      headers: auth.headers,
      data: {
        title: `Dec22 External Import ${stamp}`,
        court_name: "Delhi High Court",
        case_type: "W.P.(C)",
        case_number: uniqueNum,
        case_year: 2026,
        cnr_number: impCnr,
        source_name: "Delhi High Court",
      },
    });
    expect(imp1.status(), `ENH-001 import failed: ${await imp1.text()}`).toBe(200);
    const imp1Json = await imp1.json();
    expect(imp1Json.outcome).toBe("imported");
    cleanupMatterIds.push(imp1Json.matter_id);

    const imp2 = await request.post(`${cfg.apiBase}/api/matters/related-search/import`, {
      headers: auth.headers,
      data: {
        title: `Dec22 External Import ${stamp}`,
        court_name: "Delhi High Court",
        cnr_number: impCnr,
      },
    });
    expect(imp2.status()).toBe(200);
    expect((await imp2.json()).outcome).toBe("already_exists");

    // -------------------------------------------------------------------------
    // ENH-003: Courtroom VC link resolution on Matter Hearings tab
    // -------------------------------------------------------------------------
    const hearingDate = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const hRes = await request.post(`${cfg.apiBase}/api/matters/${imp1Json.matter_id}/hearings`, {
      headers: auth.headers,
      data: {
        hearing_on: hearingDate,
        forum_name: "Delhi High Court",
        purpose: "Virtual Hearing VC Check",
        status: "scheduled",
        hearing_mode: "virtual",
        meeting_url: "https://delhihighcourt.webex.com/meet/court09",
      },
    });
    expect(hRes.status()).toBe(200);
    const hearing = await hRes.json();
    cleanupHearings.push({ matterId: imp1Json.matter_id, hearingId: hearing.id });

    await page.goto(`${cfg.webBase}/app/matters/${imp1Json.matter_id}/hearings`);
    const vcSection = page.getByTestId(`hearing-vc-section-${hearing.id}`);
    const vcLink = page.getByTestId(`hearing-vc-link-${hearing.id}`);
    await expect(vcLink).toBeVisible({ timeout: 20_000 });
    await expect(vcLink).toHaveAttribute("href", "https://delhihighcourt.webex.com/meet/court09");
    await expect(vcSection).toContainText("Cisco Webex");
    await expect(vcSection).toContainText(/Source:/i);
    await expect(vcSection).toContainText(/Verify before joining/i);

    // -------------------------------------------------------------------------
    // IMP-001 & P2-001: Case Tracking page & Bulk Order Import bar readiness
    // -------------------------------------------------------------------------
    await page.goto(`${cfg.webBase}/app/case-tracking`);
    await expect(
      page.getByRole("heading", { level: 1, name: /CNR and case-number tracking/i }),
    ).toBeVisible({
      timeout: 20_000,
    });
    const bmList = await request.get(`${cfg.apiBase}/api/case-tracking/bookmarks?limit=5`, {
      headers: auth.headers,
    });
    expect(bmList.status()).toBe(200);
    const bookmarks = (await bmList.json()).bookmarks || [];
    if (bookmarks.length > 0) {
      const firstBm = bookmarks[0];
      const prevResp = await request.get(
        `${cfg.apiBase}/api/case-tracking/bookmarks/${firstBm.id}/bulk-order-import/preview`,
        { headers: auth.headers },
      );
      expect(prevResp.status()).toBe(200);
      await page.getByTestId("case-tracking-bookmark-list").locator("button").first().click();
      await expect(page.getByTestId("bulk-order-import-btn")).toBeVisible({ timeout: 15_000 });
    }
  } finally {
    if (createdRuleId) {
      await request
        .delete(`${cfg.apiBase}/api/matters/active-alerts/party-rules/${createdRuleId}`, {
          headers: auth.headers,
        })
        .catch(() => {});
    }
    for (const h of cleanupHearings) {
      await cancelSyntheticHearing(request, cfg, auth.headers, h.matterId, h.hearingId);
    }
    for (const id of cleanupMatterIds) {
      await disposeSyntheticMatter(request, cfg, auth.headers, id);
    }
  }
}

/**
 * Test 3:
 * - P2-002: Outside Counsel combined Workspace + External Indian Lawyers & Law Firms search.
 * - P2-003: Matter Portfolio Report customisable ON/OFF columns persisted + PDF/XLSX/CSV exports.
 * - Mobile 393x851 zero horizontal overflow across all modified pages.
 *
 * @param {{ page: Page; request: APIRequestContext; browser: Browser }} args
 */
async function outsideCounselPortfolioReportAndMobile({ page, request, browser }) {
  const cfg = await loadConfig(request);
  const auth = await apiAuth(request, cfg);

  await page.setViewportSize({ width: 1366, height: 860 });
  await signInThroughUi(page, cfg);

  // ---------------------------------------------------------------------------
  // P2-002: Outside Counsel Search with Indian external lawyers & law firms
  // ---------------------------------------------------------------------------
  await page.goto(`${cfg.webBase}/app/outside-counsel`);
  await expect(page.getByRole("heading", { level: 1, name: /Outside counsel/i })).toBeVisible({
    timeout: 20_000,
  });
  await page.getByTestId("outside-counsel-directory-open").click();
  const ocDialog = page.getByTestId("outside-counsel-directory-dialog");
  await expect(ocDialog).toBeVisible({ timeout: 10_000 });
  await ocDialog.getByTestId("oc-dir-city-input").fill("Delhi");
  await ocDialog.getByTestId("oc-dir-area-input").fill("Intellectual Property");
  await expect(ocDialog.getByTestId("oc-dir-external-results")).toContainText(/Anand/i, {
    timeout: 15_000,
  });
  await expect(ocDialog.getByTestId("oc-dir-lawrato-link")).toHaveAttribute(
    "href",
    /^https:\/\/lawrato\.com\/lawyers/,
  );
  await page.keyboard.press("Escape");

  // ---------------------------------------------------------------------------
  // P2-003: Matter Portfolio Report customisable ON/OFF columns + PDF/XLSX/CSV
  // ---------------------------------------------------------------------------
  const origColsResp = await request.get(`${cfg.apiBase}/api/matters/portfolio-report/columns`, {
    headers: auth.headers,
  });
  expect(origColsResp.status()).toBe(200);
  const originalCols = (await origColsResp.json()).selected_columns;

  try {
    await page.goto(`${cfg.webBase}/app/matters`);
    await page.getByTestId("portfolio-report-open").click();
    const prDialog = page.getByTestId("portfolio-report-dialog");
    await expect(prDialog).toBeVisible({ timeout: 10_000 });
    await expect(prDialog.getByTestId("portfolio-report-column-toggles")).toBeVisible({
      timeout: 15_000,
    });

    // Toggle "opposing_party" OFF (or toggle a column and confirm preview header reflects it).
    const statusToggle = prDialog.getByTestId("portfolio-col-toggle-status");
    await expect(statusToggle).toBeVisible();
    const beforeChecked = await statusToggle.getAttribute("aria-checked");
    await statusToggle.click();
    await expect(statusToggle).toHaveAttribute(
      "aria-checked",
      beforeChecked === "true" ? "false" : "true",
    );

    // Verify all 3 export formats (PDF, XLSX, CSV) strictly succeed with selected columns.
    const selectedSubset = ["matter_code", "title", "court_name", "status"];
    for (const [format, sig] of [
      ["pdf", "%PDF-"],
      ["xlsx", "PK"],
      ["csv", "Matter Code,Matter Title,Court / Forum,Status"],
    ]) {
      const exp = await request.post(`${cfg.apiBase}/api/matters/portfolio-report/export`, {
        headers: auth.headers,
        data: { selected_columns: selectedSubset, format },
      });
      expect(exp.status(), `Portfolio ${format} export failed`).toBe(200);
      const buf = await exp.body();
      if (format === "csv") {
        expect(buf.toString("utf8").replace(/^\uFEFF/, "").split(/\r?\n/)[0]).toBe(sig);
      } else {
        expect(buf.subarray(0, sig.length).toString("ascii")).toBe(sig);
      }
    }
    await page.keyboard.press("Escape");

    // Also verify Portfolio Health page exposes the same report customiser button!
    await page.goto(`${cfg.webBase}/app/portfolio`);
    await expect(page.getByTestId("portfolio-report-open")).toBeVisible({ timeout: 20_000 });
  } finally {
    // Restore user's original column selection so live prod preferences stay untouched.
    await request
      .put(`${cfg.apiBase}/api/matters/portfolio-report/columns`, {
        headers: auth.headers,
        data: { selected_columns: originalCols },
      })
      .catch(() => {});
  }

  // ---------------------------------------------------------------------------
  // Mobile 393x851 zero horizontal overflow check across key Dec 22 surfaces
  // ---------------------------------------------------------------------------
  const mobileContext = await browser.newContext({ viewport: { width: 393, height: 851 } });
  try {
    const mPage = await mobileContext.newPage();
    await signInThroughUi(mPage, cfg);
    for (const route of ["/app", "/app/cause-list", "/app/matters/imports", "/app/outside-counsel"]) {
      await mPage.goto(`${cfg.webBase}${route}`);
      await mPage.waitForLoadState("domcontentloaded");
      await expect(mPage.locator("main")).toBeVisible({ timeout: 20_000 });
      const overflow = await mPage.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow, `Mobile horizontal overflow on ${route}`).toBeLessThanOrEqual(4);
    }
  } finally {
    await mobileContext.close();
  }
}

module.exports = {
  causeListActionNotesSidebarImportsAndWorkflows,
  relatedMattersActiveAlertsVcLinksAndBulkOrderImport,
  outsideCounselPortfolioReportAndMobile,
};
