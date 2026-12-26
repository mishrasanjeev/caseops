// @ts-check
// Run-only bodies for aishwarya-2026-12-23-bugs.spec.ts (local App CI / Docker + live prod dual-mode).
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
  const ciSlug = `aish23-${tag}`;
  const ciEmail = `owner-${ciSlug}@example.com`;
  const ciPassword = `Aish23Ci!${tag}`;
  const resp = await request.post(`${apiBase}/api/bootstrap/company`, {
    headers: noPaidProviderHeaders,
    data: {
      company_name: `Aishwarya Dec23 CI Firm ${tag}`,
      company_slug: ciSlug,
      company_type: "law_firm",
      owner_full_name: "Aishwarya Dec23 CI Owner",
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
 * Extract rendered human-readable text from all pages of a PDF using pdfjs-dist.
 * Handles embedded CID/TrueType font subsets (Noto Sans / WeasyPrint) accurately.
 * @param {Buffer} pdfBuf
 * @returns {Promise<string>}
 */
async function extractPdfReadableText(pdfBuf) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(pdfBuf),
    useSystemFonts: false,
  }).promise;
  try {
    const pages = [];
    for (let p = 1; p <= doc.numPages; p += 1) {
      const pdfPage = await doc.getPage(p);
      const content = await pdfPage.getTextContent();
      const text = content.items
        .map((item) => ("str" in item && typeof item.str === "string" ? item.str : ""))
        .join(" ");
      pages.push(text);
    }
    return pages.join("\n");
  } finally {
    await doc.destroy();
  }
}

/**
 * Build a minimal valid multi-page PDF buffer in pure Node for Vault upload E2E.
 * @param {string[][]} pagesLines
 * @returns {Buffer}
 */
function buildSyntheticPdfBuffer(pagesLines) {
  /** @param {string} s */
  const esc = (s) => s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
  const objects = [];
  // 1: Catalog, 2: Pages, 3: Helvetica font
  objects.push("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj");
  const pageObjIds = [];
  let nextId = 4;
  const pageBodies = [];
  for (const lines of pagesLines) {
    const pageId = nextId++;
    const contentId = nextId++;
    pageObjIds.push(pageId);
    const cmds = ["BT", "/F1 11 Tf", "50 760 Td", "14 TL"];
    for (let i = 0; i < lines.length; i += 1) {
      cmds.push(i === 0 ? `(${esc(lines[i])}) Tj` : `T* (${esc(lines[i])}) Tj`);
    }
    cmds.push("ET");
    const streamStr = cmds.join("\n");
    pageBodies.push(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>\nendobj`,
    );
    pageBodies.push(
      `${contentId} 0 obj\n<< /Length ${Buffer.byteLength(streamStr, "latin1")} >>\nstream\n${streamStr}\nendstream\nendobj`,
    );
  }
  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageObjIds.length} >>\nendobj`,
  );
  objects.push("3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj");
  objects.push(...pageBodies);

  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, "latin1"));
    pdf += `${obj}\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}

/** @param {APIRequestContext} request @param {SuiteConfig} cfg @param {Record<string, string>} headers @param {string} matterId */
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
        reason: "Aishwarya 23 Dec 2026 automated E2E cleanup",
      },
    });
  } catch {
    // Best-effort teardown
  }
}

/** @param {APIRequestContext} request @param {SuiteConfig} cfg @param {Record<string, string>} headers @param {string} matterId @param {string} hearingId */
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

/** @param {APIRequestContext} request @param {SuiteConfig} cfg @param {Record<string, string>} headers @param {string} vaultId */
async function deleteSyntheticVault(request, cfg, headers, vaultId) {
  try {
    await request.delete(`${cfg.apiBase}/api/vaults/${vaultId}`, { headers });
  } catch {
    // Best-effort teardown
  }
}

/**
 * Test 1:
 * - BUG-01: Outside Counsel directory suppresses placeholder .example.* emails & renders "Email not available".
 * - BUG-02: Cause List court/item number edits persist across reload & match PDF export.
 * - BUG-03: Official Cause List dialog opens with empty default court (never hardcoded Delhi High Court)
 *   and Cause List honors ?date= deep-link query params.
 * - BUG-10: Cause List long hearing notes clamp cleanly with Read more expansion dialog.
 *
 * @param {{ page: Page; request: APIRequestContext }} args
 */
async function outsideCounselCauseListPersistenceLongNotesAndOfficialDefault({ page, request }) {
  const cfg = await loadConfig(request);
  const auth = await apiAuth(request, cfg);
  const stamp = runId().slice(-8);
  const cleanupMatterIds = /** @type {string[]} */ ([]);
  const cleanupHearings = /** @type {Array<{ matterId: string; hearingId: string }>} */ ([]);

  try {
    await page.setViewportSize({ width: 1366, height: 860 });
    await signInThroughUi(page, cfg);

    // -------------------------------------------------------------------------
    // BUG-01: Outside Counsel Search displays "Email not available", zero .example.*
    // -------------------------------------------------------------------------
    const ocApiRes = await request.get(`${cfg.apiBase}/api/outside-counsel/search?city=Delhi&limit=10`, {
      headers: auth.headers,
    });
    expect(ocApiRes.status()).toBe(200);
    const ocApiData = await ocApiRes.json();
    expect(Array.isArray(ocApiData.external_suggestions)).toBe(true);
    expect(ocApiData.external_suggestions.length).toBeGreaterThan(0);
    for (const s of ocApiData.external_suggestions) {
      if (s.contact_email) {
        expect(String(s.contact_email)).not.toMatch(/\.example(?:\.[a-z]+)?$/i);
      }
    }

    await page.goto(`${cfg.webBase}/app/outside-counsel`);
    await expect(page.getByRole("heading", { level: 1, name: /Outside counsel/i })).toBeVisible({
      timeout: 20_000,
    });
    await page.getByTestId("outside-counsel-directory-open").click();
    const ocDialog = page.getByTestId("outside-counsel-directory-dialog");
    await expect(ocDialog).toBeVisible({ timeout: 10_000 });
    await ocDialog.getByTestId("oc-dir-city-input").fill("Delhi");
    const extResults = ocDialog.getByTestId("oc-dir-external-results");
    await expect(extResults).toBeVisible({ timeout: 15_000 });
    await expect(extResults).toContainText(/Email not available/i);
    const extText = (await extResults.textContent()) || "";
    expect(extText).not.toMatch(/\.example(?:\.(?:in|com|org|net))?/i);
    await page.keyboard.press("Escape");

    // -------------------------------------------------------------------------
    // BUG-02, BUG-03 (Official dialog & ?date= hydration), BUG-10 (Long notes)
    // -------------------------------------------------------------------------
    const cnrSuffix = String(Date.now()).slice(-6);
    const syntheticCnr = `MHHC01${cnrSuffix}2026`;
    const futureDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const longNote =
      "Carry certified copy of the Division Bench interim stay order dated 18-12-2026 along with notarised rejoinder affidavit, complete convenience compilation, and statutory authority index for final hearing arguments.";

    const mRes = await request.post(`${cfg.apiBase}/api/matters/`, {
      headers: auth.headers,
      data: {
        matter_code: `DEC23CL-${stamp}`,
        title: `Dec23 CauseList Persistence Matter ${stamp}`,
        matter_type: "litigation",
        forum_level: "high_court",
        court_name: "Bombay High Court",
        case_number: `WP(C) ${cnrSuffix}/2026`,
        cnr_number: syntheticCnr,
        client_name: `Vanguard Maritime ${stamp}`,
        opposing_party: `Harbour Port Trust ${stamp}`,
        practice_area: "Commercial Litigation",
        lead_counsel_membership_id: auth.membershipId,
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
        forum_name: "Bombay High Court",
        purpose: "Final Arguments",
        status: "scheduled",
        hearing_mode: "physical",
        court_number: "05",
        item_number: "11",
        judge_name: "Hon'ble Justice R. Deshmukh",
        cause_list_notes: longNote,
      },
    });
    expect(hRes.status(), `Hearing create failed: ${await hRes.text()}`).toBe(200);
    const hearing = await hRes.json();
    cleanupHearings.push({ matterId: matter.id, hearingId: hearing.id });

    // Navigate using ?date= deep-link (BUG-03 hydration check)
    await page.goto(`${cfg.webBase}/app/cause-list?date=${futureDate}`);
    await expect(page.getByRole("heading", { level: 1, name: /Cause list/i })).toBeVisible({
      timeout: 20_000,
    });

    // BUG-03: Official Cause List Dialog must NOT default to "Delhi High Court"
    await page.getByTestId("official-cause-list-open").click();
    const officialDialog = page.getByTestId("official-cause-list-dialog");
    await expect(officialDialog).toBeVisible({ timeout: 10_000 });
    await expect(officialDialog.getByLabel("Court name")).toHaveValue("");
    await page.keyboard.press("Escape");

    // Preview cause list for futureDate and find our synthetic row
    const previewBtn = page.getByRole("button", { name: /^Preview$/i });
    await previewBtn.click();
    const row = page.locator("tr").filter({ hasText: `DEC23CL-${stamp}` }).first();
    await expect(row).toBeVisible({ timeout: 20_000 });

    // BUG-10: Long notes clamped cleanly (line-clamp-2) + Read more opens full dialog
    const notePreview = row.getByTestId("cause-list-hearing-notes");
    await expect(notePreview).toBeVisible();
    const noteBox = await notePreview.boundingBox();
    expect(noteBox, "Cause list note preview should have bounding box").not.toBeNull();
    if (!noteBox) throw new Error("Cause list note preview missing bounding box");
    expect(noteBox.height, "Clamped 2-line hearing note height must stay compact").toBeLessThan(64);
    const noteOverflowed = await notePreview.evaluate((el) => el.scrollHeight > el.clientHeight);
    expect(noteOverflowed, "Long hearing note should be visually clamped in table cell").toBe(true);
    const readMoreBtn = row.getByTestId("cause-list-note-read-more");
    await expect(readMoreBtn).toBeVisible();
    await readMoreBtn.click();
    const noteDialog = page.getByTestId("cause-list-note-detail-dialog");
    await expect(noteDialog).toBeVisible({ timeout: 10_000 });
    await expect(noteDialog).toContainText(longNote);
    await page.keyboard.press("Escape");

    // BUG-02: Edit Court number ("09") and Item number ("23"), save, reload, and verify DB persistence
    await row.getByRole("button", { name: /Edit row/i }).click();
    const editForm = page.locator("form").filter({ hasText: /Apply to this list/i }).first();
    await expect(editForm).toBeVisible({ timeout: 10_000 });
    await editForm.getByLabel("Court number").fill("09");
    await editForm.getByLabel("Item number").fill("23");
    const saveNotesPromise = page.waitForResponse(
      (res) => res.url().includes("/api/cause-lists/rows") && res.request().method() === "PATCH",
    );
    await editForm.getByRole("button", { name: /Apply to this list/i }).click();
    const saveNotesRes = await saveNotesPromise;
    expect(saveNotesRes.status()).toBe(200);

    // Reload completely and re-preview from DB (zero ephemeral overrides)
    await page.reload();
    await page.goto(`${cfg.webBase}/app/cause-list?date=${futureDate}`);
    await page.getByRole("button", { name: /^Preview$/i }).click();
    const reloadedRow = page.locator("tr").filter({ hasText: `DEC23CL-${stamp}` }).first();
    await expect(reloadedRow).toBeVisible({ timeout: 20_000 });
    await expect(reloadedRow.getByTestId("cause-list-court-number")).toContainText("09");
    await expect(reloadedRow.getByTestId("cause-list-item-number")).toContainText("23");

    // Verify Cause List PDF download succeeds cleanly with persisted values
    const pdfRes = await request.post(`${cfg.apiBase}/api/cause-lists/download`, {
      headers: auth.headers,
      data: { date_from: futureDate, date_to: futureDate, overrides: [] },
    });
    expect(pdfRes.status()).toBe(200);
    const pdfBytes = await pdfRes.body();
    expect(pdfBytes.subarray(0, 5).toString("ascii")).toBe("%PDF-");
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
 * - BUG-03 (cause-list alert deep-link without DHC homepage redirect)
 * - BUG-04 (order/judgment alert source URLs proxied via /api/... — zero raw webapi.ecourtsindia.com/api/partner/ links)
 * - BUG-05 (Active Alerts offset pagination, Load more alerts button, Showing X of Y, unread sync)
 * - BUG-06 (Related Matters strict client + server validation blocking special chars, XSS/SQLi, invalid CNR/Year)
 * - BUG-07 (Matter Portfolio Report PDF header free of duplicate "Columns (N): ..." subtitle)
 *
 * @param {{ page: Page; request: APIRequestContext }} args
 */
async function activeAlertsPaginationRelatedSearchValidationAndPortfolioPdf({ page, request }) {
  const cfg = await loadConfig(request);
  const auth = await apiAuth(request, cfg);
  const stamp = runId().slice(-8);
  const cleanupMatterIds = /** @type {string[]} */ ([]);

  try {
    await page.setViewportSize({ width: 1366, height: 860 });
    await signInThroughUi(page, cfg);

    // Create a synthetic Bombay HC matter + ingest an official cause list entry to guarantee
    // a cause_list_update alert in both local ephemeral CI and live prod.
    const cnrSuffix = String(Date.now()).slice(-6);
    const syntheticCnr = `MHHC02${cnrSuffix}2026`;
    const listingDate = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const mRes = await request.post(`${cfg.apiBase}/api/matters/`, {
      headers: auth.headers,
      data: {
        matter_code: `DEC23AL-${stamp}`,
        title: `Dec23 Alert Verification Matter ${stamp}`,
        matter_type: "litigation",
        forum_level: "high_court",
        court_name: "Bombay High Court",
        case_number: `COMS ${cnrSuffix}/2026`,
        cnr_number: syntheticCnr,
        client_name: `Meridian Shipping ${stamp}`,
        opposing_party: `Coastal Terminal ${stamp}`,
        practice_area: "Commercial Litigation",
        status: "active",
      },
    });
    expect(mRes.status()).toBe(200);
    const matter = await mRes.json();
    cleanupMatterIds.push(matter.id);

    const ingestRes = await request.post(`${cfg.apiBase}/api/cause-lists/official/ingest`, {
      headers: auth.headers,
      data: {
        court_name: "Bombay High Court",
        listing_date: listingDate,
        list_type: "daily",
        source_name: "Bombay High Court Cause List",
        source_url: "https://bombayhighcourt.nic.in/causelist",
        entries: [
          {
            cnr_number: syntheticCnr,
            case_number: `COMS ${cnrSuffix}/2026`,
            case_title: `Dec23 Alert Verification Matter ${stamp}`,
            court_number: "Court 08",
            item_number: "14",
            judge_name: "Hon. Justice Kulkarni",
          },
        ],
      },
    });
    expect(ingestRes.status(), `Official cause list ingest failed: ${await ingestRes.text()}`).toBe(200);

    // -------------------------------------------------------------------------
    // BUG-03, BUG-04, BUG-05: Active Alerts API & UI pagination + safe source links
    // -------------------------------------------------------------------------
    const alertsPage1Res = await request.get(
      `${cfg.apiBase}/api/matters/active-alerts?limit=1&offset=0`,
      { headers: auth.headers },
    );
    expect(alertsPage1Res.status()).toBe(200);
    const alertsPage1 = await alertsPage1Res.json();
    expect(typeof alertsPage1.offset).toBe("number");
    expect(typeof alertsPage1.limit).toBe("number");
    expect(typeof alertsPage1.has_more).toBe("boolean");
    expect(typeof alertsPage1.filtered_unread_count).toBe("number");

    const fullAlertsRes = await request.get(
      `${cfg.apiBase}/api/matters/active-alerts?limit=50&offset=0`,
      { headers: auth.headers },
    );
    expect(fullAlertsRes.status()).toBe(200);
    const fullAlerts = await fullAlertsRes.json();
    for (const a of fullAlerts.alerts) {
      if (a.source_url) {
        expect(String(a.source_url)).not.toContain("webapi.ecourtsindia.com/api/partner");
      }
      if (a.alert_type === "cause_list_update") {
        expect(String(a.href)).toMatch(/^\/app\/cause-list/);
        expect(String(a.summary || "")).not.toMatch(/Court\s+Court/i);
        if (a.source_url) {
          expect(String(a.source_url)).not.toMatch(/delhihighcourt\.nic\.in\/?$/i);
        }
      }
    }
    if (alertsPage1.has_more && alertsPage1.alerts.length === 1) {
      const alertsPage2Res = await request.get(
        `${cfg.apiBase}/api/matters/active-alerts?limit=1&offset=1`,
        { headers: auth.headers },
      );
      expect(alertsPage2Res.status()).toBe(200);
      const alertsPage2 = await alertsPage2Res.json();
      expect(alertsPage2.offset).toBe(1);
      if (alertsPage2.alerts.length > 0) {
        expect(alertsPage2.alerts[0].id).not.toBe(alertsPage1.alerts[0].id);
      }
    }

    await page.goto(`${cfg.webBase}/app`);
    const alertsCard = page.getByTestId("workspace-active-alerts-card");
    await expect(alertsCard).toBeVisible({ timeout: 25_000 });
    await expect(alertsCard.getByTestId("active-alerts-showing-count")).toContainText(
      /Showing \d+ of \d+ alerts?/i,
      { timeout: 15_000 },
    );
    // Zero raw partner API links in DOM (BUG-04)
    const rawPartnerLinks = await alertsCard.locator('a[href*="webapi.ecourtsindia.com"]').count();
    expect(rawPartnerLinks).toBe(0);

    // If paginated (total > initial page size), click Load more alerts and verify count grows (BUG-05)
    const loadMoreBtn = alertsCard.getByTestId("active-alerts-load-more");
    if (await loadMoreBtn.isVisible().catch(() => false)) {
      const beforeText = (await alertsCard.getByTestId("active-alerts-showing-count").textContent()) || "";
      const beforeMatch = /Showing (\d+) of (\d+)/.exec(beforeText);
      await loadMoreBtn.click();
      await expect
        .poll(async () => {
          const t = (await alertsCard.getByTestId("active-alerts-showing-count").textContent()) || "";
          const m = /Showing (\d+) of (\d+)/.exec(t);
          return m ? Number(m[1]) : 0;
        })
        .toBeGreaterThan(beforeMatch ? Number(beforeMatch[1]) : 0);
    }

    // -------------------------------------------------------------------------
    // BUG-06: Related Matters Search strict client + server validation
    // -------------------------------------------------------------------------
    for (const badQuery of [
      "q=%5E%5E%24%5E%25%5E%25%5E%25",
      "cnr_number=12345",
      "case_year=abcd",
    ]) {
      const badApiRes = await request.get(`${cfg.apiBase}/api/matters/related-search?${badQuery}`, {
        headers: auth.headers,
      });
      expect(badApiRes.status(), `Expected 422 for ${badQuery}`).toBe(422);
    }

    await page.goto(`${cfg.webBase}/app/matters`);
    await page.getByTestId("matters-more-actions").click();
    await page.getByTestId("related-matters-search-open").click();
    const rmDialog = page.getByTestId("related-matters-search-dialog");
    await expect(rmDialog).toBeVisible({ timeout: 10_000 });

    let relatedSearchCalls = 0;
    /** @param {import("@playwright/test").Request} req */
    const onReq = (req) => {
      if (req.url().includes("/api/matters/related-search")) {
        relatedSearchCalls += 1;
      }
    };
    page.on("request", onReq);
    try {
      // Special-character-only keyword
      await rmDialog.getByTestId("related-matters-keyword").fill("^^$^%^%^%");
      await rmDialog.getByTestId("related-matters-search-submit").click();
      await expect(rmDialog.getByTestId("rm-error-query")).toBeVisible();
      expect(relatedSearchCalls).toBe(0);

      // XSS payload
      await rmDialog.getByTestId("related-matters-keyword").fill("<script>alert(1)</script>");
      await rmDialog.getByTestId("related-matters-search-submit").click();
      await expect(rmDialog.getByTestId("rm-error-query")).toContainText(/unsupported HTML|script/i);
      expect(relatedSearchCalls).toBe(0);

      // Invalid Year, CNR, Case Number, Advocate Name
      await rmDialog.getByTestId("related-matters-keyword").fill("");
      await rmDialog.getByTestId("rm-case-year").fill("abcd");
      await rmDialog.getByTestId("rm-cnr-input").fill("12345");
      await rmDialog.getByTestId("rm-case-number").fill("@@@@");
      await rmDialog.getByTestId("rm-advocate-input").fill("%%%%");
      await rmDialog.getByTestId("related-matters-search-submit").click();
      await expect(rmDialog.getByTestId("rm-error-case-year")).toBeVisible();
      await expect(rmDialog.getByTestId("rm-error-cnr")).toBeVisible();
      await expect(rmDialog.getByTestId("rm-error-case-number")).toBeVisible();
      await expect(rmDialog.getByTestId("rm-error-advocate")).toBeVisible();
      expect(relatedSearchCalls).toBe(0);
    } finally {
      page.off("request", onReq);
    }
    await page.keyboard.press("Escape");

    // -------------------------------------------------------------------------
    // BUG-07: Matter Portfolio Report clean PDF header (no duplicate Columns subtitle)
    // -------------------------------------------------------------------------
    const expRes = await request.post(`${cfg.apiBase}/api/matters/portfolio-report/export`, {
      headers: auth.headers,
      data: {
        selected_columns: ["matter_code", "title", "court_name", "status"],
        format: "pdf",
      },
    });
    expect(expRes.status()).toBe(200);
    const pdfBuf = await expRes.body();
    expect(pdfBuf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    const pdfText = await extractPdfReadableText(pdfBuf);
    expect(pdfText).not.toContain("Columns (");
    expect(pdfText).toContain("Matter Code");
    expect(pdfText).toContain("Matter Title");
  } finally {
    for (const id of cleanupMatterIds) {
      await disposeSyntheticMatter(request, cfg, auth.headers, id);
    }
  }
}

/**
 * Test 3:
 * - BUG-08: Scratch Draft Editor rejects numeric-only/symbol-only inputs inline and accepts valid legal text.
 * - BUG-09: Notices listing table balanced column layout without clipping or horizontal overflow.
 * - BUG-11: Vaults creation rejects numeric-only/symbol-only Name & Description inline.
 * - BUG-12: Vaults creation enforces duplicate 409 conflict inline on Vault Name.
 * - BUG-13: Authorized Owner/Admin sees Delete vault -> ConfirmDialog -> deletes Vault while linked Matter remains intact.
 * - BUG-14: Vaults Inline Source Verification Drawer toolbar stays strictly outside & above scrolled body (zero overlap),
 *   and Open full page renders the cited page cleanly.
 * - BUG-15: Approved Firm Clause Bank rejects numeric-only/symbol-only fields inline.
 *
 * @param {{ page: Page; request: APIRequestContext; browser: Browser }} args
 */
async function draftsNoticesVaultsAndClauseValidation({ page, request, browser }) {
  const cfg = await loadConfig(request);
  const auth = await apiAuth(request, cfg);
  const stamp = runId().slice(-8);
  const cleanupMatterIds = /** @type {string[]} */ ([]);
  const cleanupVaultIds = /** @type {string[]} */ ([]);
  const cleanupNoticeIds = /** @type {string[]} */ ([]);

  try {
    await page.setViewportSize({ width: 1366, height: 860 });
    await signInThroughUi(page, cfg);

    // Create a clean temp Matter for Draft, Notice, and Vault testing
    const mRes = await request.post(`${cfg.apiBase}/api/matters/`, {
      headers: auth.headers,
      data: {
        matter_code: `DEC23V-${stamp}`,
        title: `Dec23 Vaults Drafts Notices Matter ${stamp}`,
        matter_type: "litigation",
        forum_level: "high_court",
        court_name: "Delhi High Court",
        case_number: `CS(OS) ${stamp.slice(-4)}/2026`,
        client_name: `Summit Infrastructure ${stamp}`,
        opposing_party: `Apex Engineering ${stamp}`,
        practice_area: "Commercial Litigation",
        status: "active",
      },
    });
    expect(mRes.status()).toBe(200);
    const matter = await mRes.json();
    cleanupMatterIds.push(matter.id);

    // -------------------------------------------------------------------------
    // BUG-08: Scratch Draft Editor meaningful-text validation
    // -------------------------------------------------------------------------
    await page.goto(`${cfg.webBase}/app/matters/${matter.id}/drafts/new?mode=scratch`);
    await expect(page.getByTestId("scratch-draft-editor")).toBeVisible({ timeout: 20_000 });
    await page.getByTestId("scratch-draft-title").fill("1234567890");
    await page.getByTestId("scratch-draft-body").fill("@@@@@@@@@@");
    await page.getByTestId("scratch-draft-save").click();
    await expect(page.getByTestId("scratch-draft-title-error")).toBeVisible();
    await expect(page.getByTestId("scratch-draft-body-error")).toBeVisible();

    // Valid legal citation draft saves cleanly
    await page.getByTestId("scratch-draft-title").fill(`Submissions under Section 138 NI Act ${stamp}`);
    await page
      .getByTestId("scratch-draft-body")
      .fill("The complainant relies on Section 138 of the Negotiable Instruments Act, 1881 and IPC 420.");
    await page.getByTestId("scratch-draft-save").click();
    await page.waitForURL(new RegExp(`/app/matters/${matter.id}/drafts/[0-9a-f-]+`), {
      timeout: 20_000,
    });

    // -------------------------------------------------------------------------
    // BUG-09: Notices listing balanced column layout at desktop width
    // -------------------------------------------------------------------------
    const todayIso = new Date().toISOString().slice(0, 10);
    const noticeRes = await request.post(`${cfg.apiBase}/api/notices/`, {
      headers: auth.headers,
      data: {
        direction: "received",
        type: "Legal Demand",
        subject: `Dec23 Legal Demand Notice ${stamp}`,
        received_on: todayIso,
        received_from: `Apex Engineering ${stamp}`,
        matter_ids: [matter.id],
      },
    });
    expect([200, 201], `Notice create failed: ${await noticeRes.text()}`).toContain(
      noticeRes.status(),
    );
    const createdNotice = await noticeRes.json();
    cleanupNoticeIds.push(createdNotice.id);

    await page.goto(`${cfg.webBase}/app/notices`);
    await expect(
      page.getByRole("heading", { level: 1, name: /^Notices$/i }),
    ).toBeVisible({
      timeout: 20_000,
    });
    const noticesOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(noticesOverflow, "Notices page must not horizontally overflow at 1366px").toBeLessThanOrEqual(4);
    const noticeRow = page.locator("tbody tr").filter({ hasText: `Dec23 Legal Demand Notice ${stamp}` }).first();
    await expect(noticeRow).toBeVisible({ timeout: 15_000 });
    const noticeCellWidths = await noticeRow.locator("td").evaluateAll((cells) =>
      cells.map((c) => Math.round(c.getBoundingClientRect().width)),
    );
    expect(noticeCellWidths.length).toBeGreaterThanOrEqual(5);
    // Actions column stays compact (<= 280px) while sibling columns remain legible
    expect(noticeCellWidths[noticeCellWidths.length - 1]).toBeLessThanOrEqual(280);

    // -------------------------------------------------------------------------
    // BUG-11, BUG-12, BUG-13, BUG-14: Vaults validation, 409 duplicate, RBAC delete,
    // and Source Verification Drawer zero-overlap + Full-Page reader
    // -------------------------------------------------------------------------
    await page.goto(`${cfg.webBase}/app/vaults`);
    await expect(page.getByTestId("toggle-new-vault-btn")).toBeVisible({ timeout: 20_000 });

    // BUG-11: Reject numeric-only name & symbol-only description inline
    await page.getByTestId("toggle-new-vault-btn").click();
    await page.getByTestId("new-vault-name-input").fill("1234567890");
    await page.getByTestId("new-vault-desc-input").fill("@@@@@@@@");
    await page.getByTestId("create-vault-submit-btn").click();
    await expect(page.getByTestId("new-vault-name-error")).toBeVisible();
    await expect(page.getByTestId("new-vault-desc-error")).toBeVisible();

    // Create valid test Vault linked to our Matter via UI
    const vaultName = `Dec23 E2E Diligence Vault ${stamp}`;
    await page.getByTestId("new-vault-name-input").fill(vaultName);
    await page.getByTestId("new-vault-desc-input").fill("Series C commercial diligence bundle");
    await page.locator("#new-vault-matter").selectOption(matter.id);
    const createVaultPromise = page.waitForResponse(
      (res) => res.url().includes("/api/vaults") && res.request().method() === "POST",
    );
    await page.getByTestId("create-vault-submit-btn").click();
    const createVaultRes = await createVaultPromise;
    expect([200, 201]).toContain(createVaultRes.status());
    const createdVault = await createVaultRes.json();
    cleanupVaultIds.push(createdVault.id);

    // BUG-12: Attempt duplicate vault with same name & same linked matter -> inline 409 error
    await page.getByTestId("toggle-new-vault-btn").click();
    await page.getByTestId("new-vault-name-input").fill(vaultName);
    await page.getByTestId("new-vault-desc-input").fill("Duplicate attempt");
    await page.locator("#new-vault-matter").selectOption(matter.id);
    const dupVaultPromise = page.waitForResponse(
      (res) => res.url().includes("/api/vaults") && res.request().method() === "POST",
    );
    await page.getByTestId("create-vault-submit-btn").click();
    const dupVaultRes = await dupVaultPromise;
    expect(dupVaultRes.status()).toBe(409);
    await expect(page.getByTestId("new-vault-name-error")).toContainText(/already exists/i);
    // Close create form
    await page.getByTestId("toggle-new-vault-btn").click();

    // BUG-14: Upload a 3-page PDF into the Vault, ask a question, verify SourceVerificationDrawer
    // toolbar does NOT overlap scrolled document body, and Open full page renders the exact page.
    const page2Lines = [
      "ARTICLE 9: CHANGE OF CONTROL AND ASSIGNMENT",
      "Clause 9.1: Any Change of Control of the Target requires prior written consent of the Investor.",
      ...Array.from(
        { length: 45 },
        (_, i) =>
          `Sub-clause 9.${i + 2}: The Company shall provide written notice at least thirty (30) days prior to any qualifying share transfer or restructuring event under Indian company law.`,
      ),
    ];
    const pdfBuffer = buildSyntheticPdfBuffer([
      ["MASTER SHAREHOLDERS AGREEMENT", "Cover Page and Table of Contents", "Dated 23 December 2026"],
      page2Lines,
      ["SCHEDULE 1: DISCLOSED LITIGATION", "No pending statutory defaults as of closing date."],
    ]);
    const uploadRes = await request.post(`${cfg.apiBase}/api/vaults/${createdVault.id}/upload`, {
      headers: auth.headers,
      multipart: {
        folder_path: "/01_Agreements",
        files: {
          name: `Dec23_SPA_${stamp}.pdf`,
          mimeType: "application/pdf",
          buffer: pdfBuffer,
        },
      },
    });
    expect([200, 201], `Vault upload failed: ${await uploadRes.text()}`).toContain(uploadRes.status());
    const uploadedPayload = await uploadRes.json();
    const uploadedDocId = uploadedPayload.uploaded?.[0]?.id;
    expect(uploadedDocId).toBeTruthy();

    // Reload Vault page so uploaded document appears, then ask Vault Q&A
    await page.goto(`${cfg.webBase}/app/vaults?vault=${createdVault.id}`);
    await page.getByRole("button", { name: /Ask this vault/i }).click();
    await page.getByLabel("Ask Vault question").fill("What does Change of Control require?");
    await page.getByRole("button", { name: /^Ask Vault$/i }).click();

    const verifyCitationBtn = page.getByTestId("vault-citation-verify-0");
    await expect(verifyCitationBtn).toBeVisible({ timeout: 25_000 });
    await verifyCitationBtn.click();

    const drawer = page.getByTestId("source-verification-drawer");
    await expect(drawer).toBeVisible({ timeout: 15_000 });
    const toolbar = drawer.getByTestId("source-verification-page-toolbar");
    const scrollBody = drawer.getByTestId("source-verification-scroll-body");
    await expect(toolbar).toBeVisible();
    await expect(scrollBody).toBeVisible();

    // Scroll content inside the drawer and prove ZERO geometric overlap between toolbar and scroll body
    await scrollBody.evaluate((el) => {
      el.scrollTop = 260;
    });
    const toolbarRect = await toolbar.boundingBox();
    const scrollRect = await scrollBody.boundingBox();
    expect(toolbarRect).not.toBeNull();
    expect(scrollRect).not.toBeNull();
    if (!toolbarRect || !scrollRect) {
      throw new Error("Missing bounding boxes for source verification drawer layout check");
    }
    expect(
      toolbarRect.y + toolbarRect.height,
      "Page navigation toolbar must stay strictly above scrolled text body (zero overlap)",
    ).toBeLessThanOrEqual(scrollRect.y + 1);

    // Open full page navigates to exact ?vault=&doc=&page=&view=full reader
    const fullPageHref = await drawer.getByTestId("source-verification-open-full-page").getAttribute("href");
    expect(fullPageHref).toContain(`vault=${createdVault.id}`);
    expect(fullPageHref).toContain(`doc=${uploadedDocId}`);
    expect(fullPageHref).toContain("view=full");
    await page.goto(`${cfg.webBase}${fullPageHref}`);
    const fullReader = page.getByTestId("vault-full-page-reader");
    await expect(fullReader).toBeVisible({ timeout: 15_000 });
    await expect(fullReader).toContainText(/prior written consent of the Investor/i);
    await fullReader.getByTestId("vault-full-page-back").click();

    // BUG-13: Delete vault via RBAC button + ConfirmDialog; verify Vault removed & Matter intact
    const deleteVaultBtn = page.getByTestId("vault-delete-btn");
    await expect(deleteVaultBtn).toBeVisible({ timeout: 15_000 });
    await deleteVaultBtn.click();
    const deleteConfirm = page.getByTestId("vault-delete-confirm-dialog");
    await expect(deleteConfirm).toBeVisible({ timeout: 10_000 });
    const delResPromise = page.waitForResponse(
      (res) => res.url().includes(`/api/vaults/${createdVault.id}`) && res.request().method() === "DELETE",
    );
    await deleteConfirm.getByTestId("vault-delete-confirm-dialog-confirm").click();
    const delRes = await delResPromise;
    expect(delRes.status()).toBe(200);
    // Remove from cleanup list since already deleted
    cleanupVaultIds.length = 0;

    // Verify linked Matter is still active and untouched!
    const matterStillRes = await request.get(`${cfg.apiBase}/api/matters/${matter.id}`, {
      headers: auth.headers,
    });
    expect(matterStillRes.status()).toBe(200);
    const matterStill = await matterStillRes.json();
    expect(matterStill.status).toBe("active");

    // -------------------------------------------------------------------------
    // BUG-15: Approved Firm Clause Bank validation rejects numeric/symbol-only inputs
    // -------------------------------------------------------------------------
    await page.goto(`${cfg.webBase}/app/knowledge`);
    await page.getByRole("button", { name: /Add approved clause/i }).click();
    await page.getByTestId("clause-title-input").fill("123456789");
    await page.getByTestId("clause-category-input").fill("@@@@@");
    await page.getByTestId("clause-text-input").fill("99999999999999");
    await page.getByTestId("clause-save-btn").click();
    await expect(page.getByTestId("clause-form-error")).toBeVisible();
    await expect(page.getByTestId("clause-title-error")).toBeVisible();
    await expect(page.getByTestId("clause-category-error")).toBeVisible();
    await expect(page.getByTestId("clause-text-error")).toBeVisible();

    // -------------------------------------------------------------------------
    // Mobile 393x851 zero horizontal overflow check across Dec 23 surfaces
    // -------------------------------------------------------------------------
    const mobileContext = await browser.newContext({ viewport: { width: 393, height: 851 } });
    try {
      const mPage = await mobileContext.newPage();
      await signInThroughUi(mPage, cfg);
      for (const route of ["/app/notices", "/app/vaults", "/app/knowledge", "/app/cause-list"]) {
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
  } finally {
    for (const nid of cleanupNoticeIds) {
      await request
        .patch(`${cfg.apiBase}/api/notices/${nid}`, {
          headers: auth.headers,
          data: { status: "Closed" },
        })
        .catch(() => {});
    }
    for (const vid of cleanupVaultIds) {
      await deleteSyntheticVault(request, cfg, auth.headers, vid);
    }
    for (const mid of cleanupMatterIds) {
      await disposeSyntheticMatter(request, cfg, auth.headers, mid);
    }
  }
}

module.exports = {
  outsideCounselCauseListPersistenceLongNotesAndOfficialDefault,
  activeAlertsPaginationRelatedSearchValidationAndPortfolioPdf,
  draftsNoticesVaultsAndClauseValidation,
};
