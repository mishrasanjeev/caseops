// @ts-check
// Run-only bodies for aishwarya-2026-12-21-bugs.spec.ts (local App CI / Docker + live prod dual-mode).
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
  const ciSlug = `aish21-${tag}`;
  const ciEmail = `owner-${ciSlug}@example.com`;
  const ciPassword = `Aish21Ci!${tag}`;
  const resp = await request.post(`${apiBase}/api/bootstrap/company`, {
    headers: noPaidProviderHeaders,
    data: {
      company_name: `Aishwarya Dec21 CI Firm ${tag}`,
      company_slug: ciSlug,
      company_type: "law_firm",
      owner_full_name: "Aishwarya Dec21 CI Owner",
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
        reason: "Aishwarya 21 Dec 2026 automated E2E cleanup",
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
 * Delete a synthetic assistant conversation session cleanly.
 * @param {APIRequestContext} request
 * @param {SuiteConfig} cfg
 * @param {Record<string, string>} headers
 * @param {string} sessionId
 */
async function deleteSyntheticAssistantSession(request, cfg, headers, sessionId) {
  try {
    await request.delete(`${cfg.apiBase}/api/assistant/sessions/${sessionId}`, { headers });
  } catch {
    // Best-effort teardown
  }
}

/** @param {number} daysFromToday */
function isoDateOffset(daysFromToday) {
  const dt = new Date(Date.now() + daysFromToday * 86_400_000);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Test 1:
 * - BUG-001: Hybrid Legal Mode toggle in Workspace Assistant & Arbitration s.12(5) / Perkins Eastman
 *   statutory + precedent relevance without unrelated criminal-law noise.
 * - BUG-002: Automatic client billing email notifications on Invoice Issued, Partial Payment, and
 *   Full Payment (with PDF attachments) visible in the Invoice Email Log dialog.
 * - REQ-001: Manual Draft Creation ("Create from scratch") alongside existing templates with
 *   formatting toolbar, save, reopen, and revision editing.
 *
 * @param {{ page: Page; request: APIRequestContext }} args
 */
async function hybridAssistantBillingEmailAndScratchDraft({ page, request }) {
  const cfg = await loadConfig(request);
  const auth = await apiAuth(request, cfg);
  const stamp = runId();
  /** @type {string[]} */
  const cleanupMatterIds = [];
  /** @type {string[]} */
  const cleanupSessionIds = [];

  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signInThroughUi(page, cfg);

    // -------------------------------------------------------------------------
    // BUG-001: Hybrid Legal Mode toggle & composer cleanliness + authority API
    // -------------------------------------------------------------------------
    await page.goto(`${cfg.webBase}/app/assistant`);
    // Start a workspace-wide conversation if not already in a conversation composer.
    const hybridToggle = page.getByTestId("assistant-hybrid-law-toggle");
    if ((await hybridToggle.count()) === 0) {
      const startWholeBtn = page.getByRole("button", {
        name: /Ask across whole workspace|Start workspace conversation|New conversation/i,
      }).first();
      if ((await startWholeBtn.count()) > 0 && (await startWholeBtn.isVisible())) {
        await startWholeBtn.click();
      }
    }
    if ((await hybridToggle.count()) > 0) {
      await expect(hybridToggle).toBeVisible({ timeout: 20_000 });
      const checkedBefore = await hybridToggle.getAttribute("aria-checked");
      if (checkedBefore !== "true") {
        await hybridToggle.click();
      }
      await expect(hybridToggle).toHaveAttribute("aria-checked", "true");
      await expect(page.getByTestId("assistant-hybrid-mode-helper")).toContainText(
        "Hybrid Legal Mode active",
      );
      // Composer must never auto-inject stale abstention boilerplate.
      const composer = page.locator("textarea").last();
      const composerVal = await composer.inputValue();
      expect(composerVal).not.toMatch(/MUST NOT fabricate|abstain/i);
    }

    // Track any created assistant session from this run for clean teardown.
    const sessionsResp = await request.get(`${cfg.apiBase}/api/assistant/sessions?limit=5`, {
      headers: auth.headers,
    });
    if (sessionsResp.status() === 200) {
      const sessJson = await sessionsResp.json();
      for (const s of sessJson.sessions || []) {
        if (s.turn_count === 0 && s.id) {
          cleanupSessionIds.push(s.id);
        }
      }
    }

    // Verify Arbitration Act s.12(5) + Perkins Eastman search hygiene via authority search API.
    const authSearch = await request.post(`${cfg.apiBase}/api/authorities/search`, {
      headers: auth.headers,
      timeout: 30_000,
      data: {
        query:
          "Unilateral appointment of sole arbitrator Section 12(5) Arbitration and Conciliation Act Perkins Eastman",
        limit: 10,
      },
    });
    expect(authSearch.status(), `Authority search failed: ${await authSearch.text()}`).toBe(200);
    const authPayload = await authSearch.json();
    const topTitles = (authPayload.results || []).slice(0, 5).map((/** @type {{ title?: string }} */ r) => r.title || "");
    for (const title of topTitles) {
      expect(title).not.toMatch(/Bharatiya Nyaya Sanhita|Electricity Act/i);
    }

    // -------------------------------------------------------------------------
    // BUG-002: Automatic Client Billing Email Notifications & Email Log UI
    // -------------------------------------------------------------------------
    const clientResp = await request.post(`${cfg.apiBase}/api/clients/`, {
      headers: auth.headers,
      data: {
        name: `Billing Notify Client ${stamp}`,
        client_type: "individual",
        primary_contact_name: "Asha Finance",
        primary_contact_email: `billing-${stamp}@dec21-e2e.example`,
      },
    });
    expect(clientResp.status(), `Create client failed: ${await clientResp.text()}`).toBe(200);
    const clientRow = await clientResp.json();

    // Complete KYC verification via the real authenticated API flow when required by tenant policy.
    if (clientRow.kyc_status !== "verified") {
      const syntheticPdf = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
      const syntheticPng = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p5sAAAAASUVORK5CYII=",
        "base64",
      );
      const panResp = await request.post(`${cfg.apiBase}/api/clients/${clientRow.id}/kyc/documents`, {
        headers: auth.headers,
        multipart: {
          document_type: "pan",
          file: { name: "synthetic-qa-pan.pdf", mimeType: "application/pdf", buffer: syntheticPdf },
        },
      });
      expect(panResp.status(), `Upload KYC PAN failed: ${await panResp.text()}`).toBe(201);
      const panDoc = await panResp.json();
      const aadhaarResp = await request.post(`${cfg.apiBase}/api/clients/${clientRow.id}/kyc/documents`, {
        headers: auth.headers,
        multipart: {
          document_type: "aadhaar_masked",
          file: { name: "synthetic-qa-aadhaar-masked.png", mimeType: "image/png", buffer: syntheticPng },
        },
      });
      expect(aadhaarResp.status(), `Upload KYC Aadhaar failed: ${await aadhaarResp.text()}`).toBe(201);
      const aadhaarDoc = await aadhaarResp.json();
      const submitResp = await request.post(`${cfg.apiBase}/api/clients/${clientRow.id}/kyc/submit`, {
        headers: auth.headers,
        data: { documents: [] },
      });
      expect(submitResp.status(), `Submit KYC failed: ${await submitResp.text()}`).toBe(200);
      for (const docId of [panDoc.id, aadhaarDoc.id]) {
        const inlineResp = await request.get(
          `${cfg.apiBase}/api/clients/${clientRow.id}/kyc/documents/${docId}/download?inline=true`,
          { headers: auth.headers },
        );
        expect(inlineResp.status()).toBe(200);
      }
      const verifyResp = await request.post(`${cfg.apiBase}/api/clients/${clientRow.id}/kyc/verify`, {
        headers: auth.headers,
        data: { reviewed_document_ids: [panDoc.id, aadhaarDoc.id] },
      });
      expect(verifyResp.status(), `Verify KYC failed: ${await verifyResp.text()}`).toBe(200);
    }

    const matterResp = await request.post(`${cfg.apiBase}/api/matters/`, {
      headers: auth.headers,
      data: {
        title: `Dec21 Billing & Draft Matter ${stamp}`,
        matter_code: `D21BD-${stamp.slice(-6).toUpperCase()}`,
        client_name: clientRow.name,
        practice_area: "Arbitration",
        forum_level: "high_court",
        court_name: "Delhi High Court",
        filing_date: "2026-01-15",
        court_forum_number: "05",
        item_number: "14",
        status: "active",
      },
    });
    expect(matterResp.status(), `Create matter failed: ${await matterResp.text()}`).toBe(200);
    const matter = await matterResp.json();
    cleanupMatterIds.push(matter.id);

    const assignResp = await request.post(`${cfg.apiBase}/api/matters/${matter.id}/clients`, {
      headers: auth.headers,
      data: { client_id: clientRow.id, role: "client" },
    });
    expect(assignResp.status(), `Assign client failed: ${await assignResp.text()}`).toBe(200);

    // 1. Create draft invoice (no email yet), then issue -> partial -> full payment.
    const todayIso = isoDateOffset(0);
    const invCreate = await request.post(`${cfg.apiBase}/api/matters/${matter.id}/invoices`, {
      headers: auth.headers,
      data: {
        invoice_number: `INV-D21-${stamp.slice(-6).toUpperCase()}`,
        status: "draft",
        issued_on: todayIso,
        client_name: clientRow.name,
        include_uninvoiced_time_entries: false,
        manual_items: [
          {
            description: "Arbitration appearance & submissions",
            amount_minor: 100_000,
          },
        ],
      },
    });
    expect(invCreate.status(), `Create draft invoice failed: ${await invCreate.text()}`).toBe(200);
    const inv = await invCreate.json();

    const invIssue = await request.post(
      `${cfg.apiBase}/api/matters/${matter.id}/invoices/${inv.id}/issue`,
      { headers: auth.headers },
    );
    expect(invIssue.status(), `Issue invoice failed: ${await invIssue.text()}`).toBe(200);
    const issuedInv = await invIssue.json();
    const invoiceTotalMinor = Number(
      issuedInv.balance_due_minor ??
        issuedInv.total_amount_minor ??
        inv.total_amount_minor ??
        100_000,
    );
    const partialAmountMinor = Math.min(40_000, Math.max(1, Math.floor(invoiceTotalMinor / 2)));
    const remainingAmountMinor = Math.max(1, invoiceTotalMinor - partialAmountMinor);

    const partPay = await request.post(
      `${cfg.apiBase}/api/matters/${matter.id}/invoices/${inv.id}/payments`,
      {
        headers: auth.headers,
        data: {
          amount_minor: partialAmountMinor,
          paid_on: todayIso,
          payment_mode: "bank_transfer",
          payment_reference: `UTR-P1-${stamp.slice(-4)}`,
        },
      },
    );
    expect(partPay.status(), `Partial payment failed: ${await partPay.text()}`).toBe(201);

    const fullPay = await request.post(
      `${cfg.apiBase}/api/matters/${matter.id}/invoices/${inv.id}/payments`,
      {
        headers: auth.headers,
        data: {
          amount_minor: remainingAmountMinor,
          paid_on: todayIso,
          payment_mode: "upi",
          payment_reference: `UTR-P2-${stamp.slice(-4)}`,
        },
      },
    );
    expect(fullPay.status(), `Full payment failed: ${await fullPay.text()}`).toBe(201);

    // Verify notification history API returns all 3 events + PDF flags.
    const notifResp = await request.get(
      `${cfg.apiBase}/api/matters/${matter.id}/invoices/${inv.id}/notifications`,
      { headers: auth.headers },
    );
    expect(notifResp.status(), `Invoice notifications GET failed: ${await notifResp.text()}`).toBe(200);
    const notifData = await notifResp.json();
    const notifTypes = (notifData.items || []).map(
      (/** @type {{ event_type: string }} */ n) => n.event_type,
    );
    expect(notifTypes).toContain("invoice_issued");
    expect(notifTypes).toContain("invoice_partial_payment");
    expect(notifTypes).toContain("invoice_full_payment");

    // Verify Email Log dialog in browser UI.
    await page.goto(`${cfg.webBase}/app/matters/${matter.id}/billing`);
    const emailLogBtn = page.getByRole("button", { name: /View client email history/i }).first();
    await expect(emailLogBtn).toBeVisible({ timeout: 20_000 });
    await expect(emailLogBtn).toContainText(/Email log/i);
    await emailLogBtn.click();
    const emailDialog = page.getByTestId("invoice-email-history-dialog");
    await expect(emailDialog).toBeVisible({ timeout: 15_000 });
    await expect(emailDialog.getByTestId("invoice-email-entry-invoice_issued")).toBeVisible();
    await expect(emailDialog.getByTestId("invoice-email-entry-invoice_partial_payment")).toBeVisible();
    await expect(emailDialog.getByTestId("invoice-email-entry-invoice_full_payment")).toBeVisible();
    await expect(emailDialog.getByText("PDF attached").first()).toBeVisible();
    await emailDialog.getByRole("button", { name: /^Close$/ }).first().click();

    // -------------------------------------------------------------------------
    // REQ-001: Manual Draft Creation ("Create from scratch") & Revision Editing
    // -------------------------------------------------------------------------
    await page.goto(`${cfg.webBase}/app/matters/${matter.id}/drafts/new`);
    const scratchLink = page.getByRole("link", { name: /Create from scratch/i }).first();
    await expect(scratchLink).toBeVisible({ timeout: 20_000 });
    await scratchLink.click();

    const scratchCard = page.getByTestId("scratch-draft-editor");
    await expect(scratchCard).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("scratch-format-toolbar")).toBeVisible();

    const scratchTitle = `Written submissions — preliminary objection ${stamp}`;
    await page.getByTestId("scratch-draft-title").fill(scratchTitle);
    const scratchBody = page.getByTestId("scratch-draft-body");
    await scratchBody.fill(
      "BEFORE THE HON'BLE HIGH COURT OF DELHI\n\n1. The appointment of sole arbitrator is void under Section 12(5).",
    );
    await page.getByTestId("scratch-format-bold").click();
    await expect(scratchBody).toHaveValue(/\*\*bold text\*\*/);
    await page.getByTestId("scratch-draft-save").click();

    // Lands on the saved draft view, displays Revision 1, and supports Edit -> Revision 2 across reload.
    await page.waitForURL(new RegExp(`/app/matters/${matter.id}/drafts/[^/]+$`), {
      timeout: 25_000,
    });
    await expect(page.getByTestId("draft-body-readonly")).toContainText(/Section 12\(5\)/, {
      timeout: 20_000,
    });
    await page.getByRole("button", { name: /^Edit$/i }).first().click();

    const draftEditorTextarea = page.getByTestId("draft-body-editor");
    await expect(draftEditorTextarea).toBeVisible({ timeout: 15_000 });
    await expect(draftEditorTextarea).toHaveValue(/Section 12\(5\)/);

    const updatedText = `${await draftEditorTextarea.inputValue()}\n\n2. Additional submission added on Revision 2 (${stamp}).`;
    await draftEditorTextarea.fill(updatedText);
    const saveRevisionBtn = page.getByTestId("draft-save-edit");
    await expect(saveRevisionBtn).toBeEnabled({ timeout: 10_000 });
    await saveRevisionBtn.click();
    await expect(page.getByText(/Revision 2/i).first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("draft-body-readonly")).toContainText(
      new RegExp(`Revision 2 \\(${stamp}\\)`),
      { timeout: 15_000 },
    );

    await page.reload();
    await expect(page.getByTestId("draft-body-readonly")).toContainText(
      new RegExp(`Revision 2 \\(${stamp}\\)`),
      { timeout: 20_000 },
    );
  } finally {
    for (const sid of cleanupSessionIds) {
      await deleteSyntheticAssistantSession(request, cfg, auth.headers, sid);
    }
    for (const id of cleanupMatterIds) {
      await disposeSyntheticMatter(request, cfg, auth.headers, id);
    }
  }
}

/**
 * Test 2:
 * - BUG-005: Matter creation manual Date of filing & Item number, detail display/edit, and bulk CSV
 *   template header parity (Filing Date, Item Number, Judge Name, Next Hearing Date).
 * - MOM-005: Hearing Video Conferencing mode + Cisco Webex quick-fill link + Join virtual hearing
 *   CTA on Hearings & Cause List + strict HTTPS rejection for non-HTTPS URLs.
 * - BUG-004 + REQ-002: Cause List split Court number & Item number columns, persisted per-hearing
 *   notes ("Hearing notes / What needs to be done?") surviving reload, and PDF download verification.
 * - BUG-003: Case tracking status/lookup endpoint responsiveness.
 *
 * @param {{ page: Page; request: APIRequestContext }} args
 */
async function causeListSplitNotesEcourtsFieldsAndVcLinks({ page, request }) {
  const cfg = await loadConfig(request);
  const auth = await apiAuth(request, cfg);
  const stamp = runId();
  /** @type {string[]} */
  const cleanupMatterIds = [];
  /** @type {Array<{ matterId: string; hearingId: string }>} */
  const cleanupHearings = [];

  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signInThroughUi(page, cfg);

    // -------------------------------------------------------------------------
    // BUG-005: Bulk CSV template parity & Matter detail Date of filing / Item number
    // -------------------------------------------------------------------------
    const tplResp = await request.get(`${cfg.apiBase}/api/matters/imports/template?format=csv`, {
      headers: auth.headers,
    });
    expect(tplResp.status(), `Bulk CSV template failed: ${await tplResp.text()}`).toBe(200);
    const tplHeader = (await tplResp.text()).split(/\r?\n/)[0] || "";
    expect(tplHeader).toContain("Filing Date");
    expect(tplHeader).toContain("Item Number");
    expect(tplHeader).toContain("Judge Name");
    expect(tplHeader).toContain("Next Hearing Date");
    const xlsxTplResp = await request.get(`${cfg.apiBase}/api/matters/imports/template?format=xlsx`, {
      headers: auth.headers,
    });
    expect(xlsxTplResp.status()).toBe(200);
    const xlsxBuf = await xlsxTplResp.body();
    expect(xlsxBuf.subarray(0, 2).toString("latin1")).toBe("PK");

    // Verify NewMatterDialog UI exposes Date of filing & Item number under More details.
    await page.goto(`${cfg.webBase}/app/matters`);
    const newMatterBtn = page.getByRole("button", { name: /^New matter$/i }).first();
    await expect(newMatterBtn).toBeVisible({ timeout: 20_000 });
    await newMatterBtn.click();
    const moreDetailsBtn = page.getByRole("button", { name: /More details/i }).first();
    if ((await moreDetailsBtn.count()) > 0 && (await moreDetailsBtn.isVisible())) {
      await moreDetailsBtn.click();
    }
    await expect(page.getByLabel(/Date of filing/i).first()).toBeVisible({ timeout: 10_000 });
    await expect(page.getByLabel(/Item number/i).first()).toBeVisible({ timeout: 10_000 });
    await page.keyboard.press("Escape");

    // Create synthetic matter with Date of filing & Item number and verify display + edit on Detail.
    const matterCode = `D21CL-${stamp.slice(-6).toUpperCase()}`;
    const matterResp = await request.post(`${cfg.apiBase}/api/matters/`, {
      headers: auth.headers,
      data: {
        title: `Dec21 Cause List & VC Matter ${stamp}`,
        matter_code: matterCode,
        client_name: `Apex Infra ${stamp}`,
        opposing_party: "Metro Transit Ltd",
        practice_area: "Litigation",
        forum_level: "high_court",
        court_name: "Delhi High Court",
        filing_date: "2026-01-15",
        court_forum_number: "05",
        item_number: "14",
        status: "active",
      },
    });
    expect(matterResp.status(), `Create matter failed: ${await matterResp.text()}`).toBe(200);
    const matter = await matterResp.json();
    cleanupMatterIds.push(matter.id);

    await page.goto(`${cfg.webBase}/app/matters/${matter.id}`);
    await expect(page.getByText("Date of filing", { exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("15-01-2026")).toBeVisible();
    await expect(page.getByText("Item number", { exact: true })).toBeVisible();

    // Update item_number via Edit matter dialog to verify persistence.
    const editMatterBtn = page.getByRole("button", { name: /^Edit matter$/i }).first();
    await expect(editMatterBtn).toBeVisible({ timeout: 15_000 });
    await editMatterBtn.click();
    const itemInput = page.locator("#matter-edit-item-number");
    await expect(itemInput).toBeVisible({ timeout: 10_000 });
    await itemInput.fill("Item-22-Dec");
    await page.getByRole("button", { name: /^Save$/i }).first().click();
    await expect(itemInput).toBeHidden({ timeout: 15_000 });
    await expect(page.getByText("Item-22-Dec", { exact: true }).first()).toBeVisible({ timeout: 15_000 });
    const updatedMatterResp = await request.get(`${cfg.apiBase}/api/matters/${matter.id}`, {
      headers: auth.headers,
    });
    expect(updatedMatterResp.status()).toBe(200);
    const updatedMatter = await updatedMatterResp.json();
    expect(updatedMatter.item_number).toBe("Item-22-Dec");
    expect(updatedMatter.filing_date).toBe("2026-01-15");

    // -------------------------------------------------------------------------
    // MOM-005: Schedule virtual hearing with Cisco Webex VC link + HTTPS guard
    // -------------------------------------------------------------------------
    const hearingDate = isoDateOffset(2);

    // Negative security control: non-HTTPS meeting_url rejected with 422.
    const badVcResp = await request.post(`${cfg.apiBase}/api/matters/${matter.id}/hearings`, {
      headers: auth.headers,
      data: {
        hearing_on: hearingDate,
        forum_name: "Delhi High Court",
        hearing_mode: "virtual",
        meeting_url: "http://insecure.example/room",
      },
    });
    expect(badVcResp.status()).toBe(422);

    // Verify VC directory endpoint includes Cisco Webex.
    const vcDirResp = await request.get(
      `${cfg.apiBase}/api/matters/vc-directory?court=Delhi%20High%20Court`,
      { headers: auth.headers },
    );
    expect(vcDirResp.status()).toBe(200);
    const vcDirJson = await vcDirResp.json();
    expect(
      (vcDirJson.entries || []).some(
        (/** @type {{ url: string }} */ e) => e.url === "https://www.webex.com/",
      ),
    ).toBe(true);

    // Schedule hearing via Hearings UI using Cisco Webex quick-fill button.
    await page.goto(`${cfg.webBase}/app/matters/${matter.id}/hearings`);
    const schedBtn = page.getByRole("button", { name: /Schedule hearing/i }).first();
    await expect(schedBtn).toBeVisible({ timeout: 20_000 });
    await schedBtn.click();

    // Fill hearing date (DD-MM-YYYY DateInput) + select Virtual mode + click Cisco Webex quick-fill.
    const [hy, hm, hd] = hearingDate.split("-");
    const hearingDateDmy = `${hd}-${hm}-${hy}`;
    const hearingDialog = page.getByRole("dialog", { name: /Schedule a hearing/i });
    await expect(hearingDialog).toBeVisible({ timeout: 15_000 });
    const hearingDateInput = hearingDialog.getByLabel(/Hearing date/i).first();
    await hearingDateInput.fill(hearingDateDmy);
    await hearingDateInput.press("Tab");
    await hearingDialog.getByLabel(/Forum \/ bench/i).first().fill("Delhi High Court");
    await hearingDialog.getByLabel(/Purpose \/ stage/i).first().fill("Arguments on interim relief");

    const modeSelect = hearingDialog.getByLabel(/Hearing mode/i).first();
    await modeSelect.selectOption("virtual");

    const webexBtn = hearingDialog.getByRole("button", { name: /Cisco Webex/i }).first();
    await expect(webexBtn).toBeVisible({ timeout: 10_000 });
    await webexBtn.click();
    const vcInput = hearingDialog.getByLabel(/Video-conferencing link/i).first();
    await expect(vcInput).toHaveValue("https://www.webex.com/");

    // Submit the hearing dialog.
    const dialogSubmit = hearingDialog.getByRole("button", { name: /^Schedule$/i }).first();
    await expect(dialogSubmit).toBeEnabled({ timeout: 10_000 });
    await dialogSubmit.click();
    const joinLinkOnHearings = page
      .getByRole("link", { name: /Join virtual hearing/i })
      .first();
    await expect(joinLinkOnHearings).toBeVisible({ timeout: 20_000 });
    await expect(joinLinkOnHearings).toHaveAttribute("href", "https://www.webex.com/");

    // Retrieve created hearing ID for clean cancellation in finally.
    const hListResp = await request.get(`${cfg.apiBase}/api/matters/${matter.id}/hearings`, {
      headers: auth.headers,
    });
    if (hListResp.status() === 200) {
      const hList = await hListResp.json();
      const rows = Array.isArray(hList) ? hList : (hList.items || hList.hearings || []);
      for (const h of rows) {
        if (h && h.id) {
          cleanupHearings.push({ matterId: matter.id, hearingId: h.id });
        }
      }
    }

    // -------------------------------------------------------------------------
    // BUG-004 + REQ-002: Cause List split Court / Item columns, persisted notes & PDF
    // -------------------------------------------------------------------------
    const loadCauseListForDate = async () => {
      const fromInput = page.getByRole("textbox", { name: /^From$/i }).first();
      const toInput = page.getByRole("textbox", { name: /^To$/i }).first();
      await expect(fromInput).toBeVisible({ timeout: 20_000 });
      await fromInput.fill(hearingDateDmy);
      await fromInput.press("Tab");
      await toInput.fill(hearingDateDmy);
      await toInput.press("Tab");
      await page.getByRole("button", { name: /^Preview$/i }).first().click();
    };

    await page.goto(`${cfg.webBase}/app/cause-list`);
    await loadCauseListForDate();

    // Verify separate Court number & Item number columns (never combined "Court / Item").
    const tableHeaders = page.locator("table thead th");
    await expect(tableHeaders.filter({ hasText: /^Court number$/i })).toBeVisible({ timeout: 20_000 });
    await expect(tableHeaders.filter({ hasText: /^Item number$/i })).toBeVisible();
    await expect(tableHeaders.filter({ hasText: /Court \/ Item/i })).toHaveCount(0);

    const matterRow = page.locator("table tbody tr", { hasText: matterCode }).first();
    await expect(matterRow).toBeVisible({ timeout: 20_000 });
    await expect(
      matterRow.getByRole("link", { name: /Join virtual hearing/i }),
    ).toHaveAttribute("href", "https://www.webex.com/");

    // Click Edit on the row, verify separate Court number / Item number / Hearing notes fields.
    await matterRow.getByRole("button", { name: /^Edit row \d+ for this list$/i }).click();
    await expect(page.getByTestId("cause-list-edit-court-number")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("cause-list-edit-item-number")).toBeVisible();
    const notesArea = page.getByTestId("cause-list-edit-hearing-notes");
    await expect(notesArea).toBeVisible();

    const noteText = `File vakalatnama & argue stay ${stamp}`;
    await page.getByTestId("cause-list-edit-court-number").fill("Court 09");
    await page.getByTestId("cause-list-edit-item-number").fill("42");
    await notesArea.fill(noteText);
    await page.getByRole("button", { name: /^Apply to this list$/i }).click();

    // Verify persisted note renders and survives a full page reload.
    await expect(page.getByText(noteText)).toBeVisible({ timeout: 15_000 });
    await page.reload();
    await loadCauseListForDate();
    await expect(page.getByText(noteText)).toBeVisible({ timeout: 20_000 });

    // Verify Cause List PDF download returns valid PDF bytes.
    const pdfResp = await request.post(`${cfg.apiBase}/api/cause-lists/download`, {
      headers: auth.headers,
      data: { date_from: hearingDate, date_to: hearingDate },
    });
    expect(pdfResp.status(), `Cause list PDF download failed`).toBe(200);
    const pdfBytes = await pdfResp.body();
    expect(pdfBytes.subarray(0, 5).toString("ascii")).toBe("%PDF-");

    // -------------------------------------------------------------------------
    // BUG-003: eCourts case-tracking status route health check
    // -------------------------------------------------------------------------
    const ctStatus = await request.get(`${cfg.apiBase}/api/case-tracking/status`, {
      headers: auth.headers,
    });
    expect(ctStatus.status()).toBe(200);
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
 * Test 3:
 * - BUG-006: Right-aligned "Run check" button in Matter Conflict Check card header.
 * - BUG-007: Matter Summary "Court / forum" link opens in same tab (no target="_blank").
 * - MOM-002: Custom Court-Wise Cards CRUD & live Pending/Disposed/Intake counts on Portfolio.
 * - MOM-003: Workspace Active Alerts card on Home Dashboard.
 * - MOM-004: Cross-India Related Matters keyword search dialog on Matters page.
 * - Mobile responsiveness at 393x851 (zero horizontal overflow).
 *
 * @param {{ page: Page; request: APIRequestContext; browser: Browser }} args
 */
async function conflictAlignmentCourtLinkCourtCardsAlertsRelatedSearchAndMobile({
  page,
  request,
  browser,
}) {
  const cfg = await loadConfig(request);
  const auth = await apiAuth(request, cfg);
  const stamp = runId();
  /** @type {string[]} */
  const cleanupMatterIds = [];
  /** @type {string[]} */
  const cleanupCardIds = [];

  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signInThroughUi(page, cfg);

    // Seed one unique Delhi High Court matter for BUG-006, BUG-007, MOM-002, MOM-004.
    const uniqueParty = `NorthstarSolar${stamp.slice(-6)}`;
    const matterResp = await request.post(`${cfg.apiBase}/api/matters/`, {
      headers: auth.headers,
      data: {
        title: `${uniqueParty} v. Grid Authority`,
        matter_code: `D21MM-${stamp.slice(-6).toUpperCase()}`,
        client_name: `${uniqueParty} Pvt Ltd`,
        opposing_party: "Central Grid Authority",
        practice_area: "Arbitration",
        forum_level: "high_court",
        court_name: "Delhi High Court",
        case_number: `ARB.P. ${stamp.slice(-4)}/2026`,
        status: "active",
      },
    });
    expect(matterResp.status(), `Create matter failed: ${await matterResp.text()}`).toBe(200);
    const matter = await matterResp.json();
    cleanupMatterIds.push(matter.id);

    // -------------------------------------------------------------------------
    // BUG-006 & BUG-007: Conflict Check alignment + Court / forum same-tab nav
    // -------------------------------------------------------------------------
    await page.goto(`${cfg.webBase}/app/matters/${matter.id}`);
    const runCheckBtn = page.getByRole("button", { name: /^Run check$/i }).first();
    await expect(runCheckBtn).toBeVisible({ timeout: 20_000 });

    // Measure Conflict Check header vs Run check button bounding boxes on desktop.
    const alignmentCheck = await runCheckBtn.evaluate((btn) => {
      const cardHeader = btn.closest("div")?.parentElement;
      const btnRect = btn.getBoundingClientRect();
      const hdrRect = cardHeader ? cardHeader.getBoundingClientRect() : null;
      return {
        btnRight: btnRect.right,
        btnLeft: btnRect.left,
        hdrRight: hdrRect ? hdrRect.right : 0,
        hdrLeft: hdrRect ? hdrRect.left : 0,
        hdrWidth: hdrRect ? hdrRect.width : 0,
      };
    });
    expect(alignmentCheck.hdrWidth).toBeGreaterThan(200);
    // Button sits on the right half of its header container and within 36px of the right edge.
    expect(alignmentCheck.btnLeft).toBeGreaterThan(
      alignmentCheck.hdrLeft + alignmentCheck.hdrWidth * 0.45,
    );
    expect(Math.abs(alignmentCheck.hdrRight - alignmentCheck.btnRight)).toBeLessThanOrEqual(36);

    // BUG-007: Court / forum link inside Matter Summary opens in the SAME tab.
    const courtLink = page
      .locator('a[href^="/app/case-tracking"]')
      .filter({ hasText: /Delhi High Court/i })
      .first();
    await expect(courtLink).toBeVisible({ timeout: 15_000 });
    const targetAttr = await courtLink.getAttribute("target");
    expect(targetAttr).not.toBe("_blank");

    const pagesBefore = page.context().pages().length;
    await courtLink.click();
    await page.waitForURL(/\/app\/case-tracking/, { timeout: 20_000 });
    expect(page.context().pages().length).toBe(pagesBefore);

    // -------------------------------------------------------------------------
    // MOM-002: Custom Court-Wise Cards CRUD on Portfolio
    // -------------------------------------------------------------------------
    await page.goto(`${cfg.webBase}/app/portfolio`);
    const cardsSection = page.getByTestId("custom-court-cards-section");
    await expect(cardsSection).toBeVisible({ timeout: 20_000 });
    await page.getByTestId("add-court-card-open").click();
    const cardDialog = page.getByTestId("add-court-card-dialog");
    await expect(cardDialog).toBeVisible({ timeout: 10_000 });

    const cardTitle = `Delhi HC Watch ${stamp.slice(-5)}`;
    await page.getByTestId("court-card-title").fill(cardTitle);
    await page.getByTestId("court-card-court").fill("Delhi High Court");
    await page.getByTestId("court-card-submit").click();
    await expect(cardsSection.getByText(cardTitle)).toBeVisible({ timeout: 15_000 });

    // Record card ID for guaranteed teardown & verify persistence after reload.
    const cardsListResp = await request.get(`${cfg.apiBase}/api/matters/court-cards`, {
      headers: auth.headers,
    });
    expect(cardsListResp.status()).toBe(200);
    const cardsJson = await cardsListResp.json();
    const createdCard = (cardsJson.cards || []).find(
      (/** @type {{ title: string; id: string; pending_count: number }} */ c) => c.title === cardTitle,
    );
    expect(createdCard).toBeTruthy();
    expect(createdCard.pending_count).toBeGreaterThanOrEqual(1);
    cleanupCardIds.push(createdCard.id);

    await page.reload();
    await expect(page.getByTestId("custom-court-cards-section").getByText(cardTitle)).toBeVisible({
      timeout: 20_000,
    });

    // Delete the custom court card via API and confirm removal on reload.
    const delCard = await request.delete(
      `${cfg.apiBase}/api/matters/court-cards/${createdCard.id}`,
      { headers: auth.headers },
    );
    expect(delCard.status()).toBe(204);
    cleanupCardIds.length = 0;

    // -------------------------------------------------------------------------
    // MOM-003: Workspace Active Alerts on Home Dashboard
    // -------------------------------------------------------------------------
    await page.goto(`${cfg.webBase}/app`);
    await expect(page.getByTestId("workspace-active-alerts-card")).toBeVisible({ timeout: 20_000 });
    const alertsResp = await request.get(`${cfg.apiBase}/api/matters/active-alerts`, {
      headers: auth.headers,
    });
    expect(alertsResp.status()).toBe(200);

    // -------------------------------------------------------------------------
    // MOM-004: Cross-India Related Matters Keyword Search on Matters Page
    // -------------------------------------------------------------------------
    await page.goto(`${cfg.webBase}/app/matters`);
    await page.getByTestId("matters-more-actions").click();
    await page.getByTestId("related-matters-search-open").click();
    const relDialog = page.getByTestId("related-matters-search-dialog");
    await expect(relDialog).toBeVisible({ timeout: 10_000 });
    await page.getByTestId("related-matters-keyword").fill(uniqueParty);
    await page.getByTestId("related-matters-search-submit").click();
    const relResults = page.getByTestId("related-matters-results");
    await expect(relResults).toBeVisible({ timeout: 20_000 });
    await expect(
      relResults
        .getByRole("link", { name: new RegExp(matter.matter_code) })
        .getByText(`${uniqueParty} v. Grid Authority`),
    ).toBeVisible();
    await page.keyboard.press("Escape");

    // -------------------------------------------------------------------------
    // Mobile responsiveness check (393x851): zero horizontal overflow
    // -------------------------------------------------------------------------
    const mobileCtx = await browser.newContext({
      viewport: { width: 393, height: 851 },
      extraHTTPHeaders: localTransportHeaders(cfg.webBase),
    });
    const mobilePage = await mobileCtx.newPage();
    try {
      await signInThroughUi(mobilePage, cfg);
      for (const route of ["/app", "/app/portfolio", "/app/matters", `/app/matters/${matter.id}`]) {
        await mobilePage.goto(`${cfg.webBase}${route}`);
        await mobilePage.waitForLoadState("networkidle").catch(() => {});
        const overflow = await mobilePage.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        );
        expect(overflow, `Mobile horizontal overflow on ${route}: ${overflow}px`).toBeLessThanOrEqual(
          4,
        );
      }
      await mobilePage.goto(`${cfg.webBase}/app/portfolio`);
      await expect(mobilePage.getByTestId("custom-court-cards-section")).toBeVisible({
        timeout: 15_000,
      });
    } finally {
      await mobileCtx.close();
    }
  } finally {
    for (const cid of cleanupCardIds) {
      await request
        .delete(`${cfg.apiBase}/api/matters/court-cards/${cid}`, { headers: auth.headers })
        .catch(() => {});
    }
    for (const id of cleanupMatterIds) {
      await disposeSyntheticMatter(request, cfg, auth.headers, id);
    }
  }
}

module.exports = {
  hybridAssistantBillingEmailAndScratchDraft,
  causeListSplitNotesEcourtsFieldsAndVcLinks,
  conflictAlignmentCourtLinkCourtCardsAlertsRelatedSearchAndMobile,
};
