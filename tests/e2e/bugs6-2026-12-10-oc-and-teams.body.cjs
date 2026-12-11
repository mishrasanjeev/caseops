// @ts-check
// Run-only bodies for bugs6-2026-12-10-oc-and-teams.spec.ts.
// Declarations, titles and fixtures stay in the sibling .spec.ts file (#729).
"use strict";

const { randomUUID } = require("node:crypto");

const { expect, test } = require("@playwright/test");
const { localTransportHeaders } = require("./support/cost-controls");
const { disposeMatter } = require("./support/retire-records");

/** @typedef {import("@playwright/test").APIRequestContext} APIRequestContext */
/** @typedef {import("@playwright/test").APIResponse} APIResponse */
/** @typedef {import("@playwright/test").Browser} Browser */
/** @typedef {import("@playwright/test").BrowserContext} BrowserContext */
/** @typedef {import("@playwright/test").Page} Page */
/** @typedef {import("@playwright/test").Response} Response */
/** @typedef {import("@playwright/test").TestInfo} TestInfo */
/** @typedef {import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>} TestFixtures */

/**
 * @typedef {Object} EnvConfig
 * @property {string} webBase
 * @property {string} apiBase
 * @property {string} slug
 * @property {string} email
 * @property {string} password
 * @property {boolean} isLoopback
 */

/**
 * @typedef {Object} AuthenticatedActor
 * @property {string} email
 * @property {string} password
 * @property {string} fullName
 * @property {string} membershipId
 * @property {string} token
 * @property {Record<string, string>} headers
 * @property {boolean} createdByTest
 */

const DESKTOP = { width: 1440, height: 900 };
const MOBILE = { width: 393, height: 851 };

/** @type {EnvConfig | null} */
let cachedLoopbackEnv = null;

/**
 * @param {APIRequestContext} request
 * @returns {Promise<EnvConfig>}
 */
async function readEnvConfig(request) {
  const webBase = (process.env.CASEOPS_WEB_BASE_URL || "http://localhost:3100").replace(/\/$/, "");
  const apiBase = (
    process.env.CASEOPS_API_BASE_URL ||
    process.env.PROD_API_BASE_URL ||
    `http://127.0.0.1:${process.env.CASEOPS_E2E_API_PORT || "8000"}`
  ).replace(/\/$/, "");
  const slug = (process.env.CASEOPS_RAM_PROD_SLUG || "test-legal").trim();
  const email = (process.env.CASEOPS_RAM_PROD_EMAIL || "ram@testfirm.com").trim();
  const password = (process.env.CASEOPS_RAM_PROD_PASSWORD || "").trim();
  const webHost = new URL(webBase).hostname;
  const apiHost = new URL(apiBase).hostname;
  const loopbackHosts = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
  const isLoopback = loopbackHosts.has(webHost) && loopbackHosts.has(apiHost);
  if (password) {
    if (!isLoopback && slug !== "test-legal") {
      throw new Error(
        `Refusing non-loopback E2E mutations outside test-legal workspace (got slug=${slug}).`,
      );
    }
    return { webBase, apiBase, slug, email, password, isLoopback };
  }
  if (!isLoopback) {
    throw new Error(
      "CASEOPS_RAM_PROD_PASSWORD is required (never hardcode credentials in specs).",
    );
  }
  if (cachedLoopbackEnv && cachedLoopbackEnv.apiBase === apiBase) {
    return cachedLoopbackEnv;
  }
  const nonce = shortNonce();
  const ciSlug = `bugs6-octeam-${nonce}`;
  const ciEmail = `owner-${ciSlug}@example.com`;
  const ciPassword = `Bugs6Oc!${nonce}`;
  const resp = await request.post(`${apiBase}/api/bootstrap/company`, {
    headers: localTransportHeaders(apiBase),
    data: {
      company_name: `Bugs6 OC Teams CI ${nonce}`,
      company_slug: ciSlug,
      company_type: "law_firm",
      owner_full_name: "Ram CI Owner",
      owner_email: ciEmail,
      owner_password: ciPassword,
    },
  });
  expect(resp.status(), `CI bootstrap failed (${await resp.text()})`).toBe(200);
  cachedLoopbackEnv = {
    webBase,
    apiBase,
    slug: ciSlug,
    email: ciEmail,
    password: ciPassword,
    isLoopback: true,
  };
  return cachedLoopbackEnv;
}

/** @returns {string} */
function shortNonce() {
  return randomUUID().replace(/-/g, "").slice(0, 8).toLowerCase();
}

/**
 * Build a minimal, structurally valid 1-page PDF buffer with a real xref table
 * so both server magic-byte/ClamAV checks and browser pdf.js previews succeed.
 * @param {string} label
 * @returns {Buffer}
 */
function makeMinimalPdf(label) {
  const safe = label.replace(/[()\\]/g, " ");
  const stream = `BT /F1 12 Tf 40 720 Td (${safe}) Tj ET\n`;
  const objects = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n",
    "4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    `5 0 obj\n<< /Length ${Buffer.byteLength(stream, "utf8")} >>\nstream\n${stream}endstream\nendobj\n`,
  ];
  let out = "%PDF-1.4\n";
  /** @type {number[]} */
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(out, "utf8"));
    out += obj;
  }
  const xrefPos = Buffer.byteLength(out, "utf8");
  out += `xref\n0 ${offsets.length}\n`;
  out += "0000000000 65535 f \n";
  for (let i = 1; i < offsets.length; i += 1) {
    out += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(out, "utf8");
}

/**
 * ISO YYYY-MM-DD shifted by deltaDays from UTC today.
 * @param {number} deltaDays
 * @returns {string}
 */
function isoDateOffset(deltaDays) {
  const d = new Date(Date.now() + deltaDays * 86_400_000);
  return d.toISOString().slice(0, 10);
}

/**
 * @template T
 * @param {APIResponse | Response} response
 * @param {string} label
 * @param {number[]} [expectedStatuses]
 * @returns {Promise<T>}
 */
async function readJson(response, label, expectedStatuses = [200]) {
  const text = await response.text();
  expect(
    expectedStatuses.includes(response.status()),
    `${label}: expected status in [${expectedStatuses.join(",")}], got ${response.status()}: ${text}`,
  ).toBe(true);
  return /** @type {T} */ (JSON.parse(text));
}

/**
 * @param {APIRequestContext} request
 * @param {EnvConfig} cfg
 * @param {string} email
 * @param {string} password
 * @returns {Promise<AuthenticatedActor>}
 */
async function loginApi(request, cfg, email, password) {
  const transport = localTransportHeaders(cfg.apiBase);
  const resp = await request.post(`${cfg.apiBase}/api/auth/login`, {
    headers: transport,
    data: { company_slug: cfg.slug, email, password },
  });
  const body = await readJson(resp, `API login for ${email}`, [200]);
  /** @type {{ access_token: string; user: { full_name: string; email: string }; membership: { id: string } }} */
  const parsed = body;
  return {
    email: parsed.user.email,
    password,
    fullName: parsed.user.full_name,
    membershipId: parsed.membership.id,
    token: parsed.access_token,
    headers: { ...transport, Authorization: `Bearer ${parsed.access_token}` },
    createdByTest: false,
  };
}

/**
 * @param {Page} page
 * @param {EnvConfig} cfg
 * @param {string} email
 * @param {string} password
 * @param {{ width: number; height: number }} [viewport]
 */
async function signInUi(page, cfg, email, password, viewport = DESKTOP) {
  await page.setViewportSize(viewport);
  await page.setExtraHTTPHeaders(localTransportHeaders(cfg.webBase));
  await page.goto(`${cfg.webBase}/sign-in`);
  await page.locator("#email").fill(email);
  await page.locator("#company-slug").fill(cfg.slug);
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: /^Sign in$/ }).click();
  await page.waitForURL(/\/app(?:[/?]|$)/, { timeout: 30_000 });
}

/**
 * @param {Page} page
 * @param {string} contextLabel
 */
async function expectNoHorizontalOverflow(page, contextLabel) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    metrics.scrollWidth,
    `${contextLabel}: page must not overflow horizontally (${metrics.scrollWidth} > ${metrics.innerWidth})`,
  ).toBeLessThanOrEqual(metrics.innerWidth + 2);
}

/**
 * @param {APIRequestContext} request
 * @param {EnvConfig} cfg
 * @param {Record<string, string>} headers
 * @param {{ code: string; title: string; caseNumber?: string; restricted?: boolean }} opts
 * @returns {Promise<{ id: string; matter_code: string; title: string; updated_at: string }>}
 */
async function createMatterApi(request, cfg, headers, opts) {
  const resp = await request.post(`${cfg.apiBase}/api/matters/`, {
    headers,
    data: {
      title: opts.title,
      matter_code: opts.code,
      client_name: "Trident QA Holdings Ltd",
      opposing_party: "Apex Commercial Corp",
      practice_area: "Commercial",
      forum_level: "high_court",
      court_name: "Delhi High Court",
      case_number: opts.caseNumber ?? null,
      status: "active",
      description: "Synthetic Bugs (6) E2E regression matter.",
    },
  });
  const matter = /** @type {{ id: string; matter_code: string; title: string; updated_at: string }} */ (
    await readJson(resp, `Create matter ${opts.code}`, [200, 201])
  );
  if (opts.restricted) {
    const rResp = await request.post(`${cfg.apiBase}/api/matters/${matter.id}/access/restricted`, {
      headers,
      data: { restricted: true },
    });
    await readJson(rResp, `Restrict matter ${opts.code}`, [200]);
  }
  return matter;
}

/**
 * @param {APIRequestContext} request
 * @param {EnvConfig} cfg
 * @param {Record<string, string>} headers
 * @param {string} matterId
 * @param {string} filename
 * @param {string} label
 * @returns {Promise<{ id: string; original_filename: string }>}
 */
async function uploadMatterPdfApi(request, cfg, headers, matterId, filename, label) {
  const resp = await request.post(`${cfg.apiBase}/api/matters/${matterId}/attachments`, {
    headers,
    multipart: {
      file: {
        name: filename,
        mimeType: "application/pdf",
        buffer: makeMinimalPdf(label),
      },
    },
  });
  return /** @type {Promise<{ id: string; original_filename: string }>} */ (
    readJson(resp, `Upload matter attachment ${filename}`, [200, 201])
  );
}

/**
 * @param {APIRequestContext} request
 * @param {EnvConfig} cfg
 * @param {Record<string, string>} headers
 * @returns {Promise<{ summary: Record<string, any>; profiles: Array<Record<string, any>> }>}
 */
async function fetchOcWorkspaceApi(request, cfg, headers) {
  const resp = await request.get(`${cfg.apiBase}/api/outside-counsel/workspace`, { headers });
  return /** @type {Promise<{ summary: Record<string, any>; profiles: Array<Record<string, any>> }>} */ (
    readJson(resp, "Read outside counsel workspace", [200])
  );
}

/**
 * @param {BrowserContext} ocContext
 * @param {string} apiBase
 * @returns {Promise<Record<string, string>>}
 */
async function ocPortalCsrfHeaders(ocContext, apiBase) {
  const cookies = await ocContext.cookies();
  const csrf = cookies.find((c) => c.name === "caseops_portal_csrf")?.value ?? "";
  return {
    ...localTransportHeaders(apiBase),
    ...(csrf ? { "X-Portal-CSRF-Token": csrf } : {}),
  };
}

/**
 * Best-effort cleanup helper so teardown never masks the primary assertion failure.
 * @param {Array<() => Promise<unknown>>} tasks
 */
async function runCleanup(tasks) {
  for (const task of tasks) {
    try {
      await task();
    } catch {
      // Keep running remaining cleanup steps so all synthetic records are retired.
    }
  }
}

/**
 * Safely delete a team created by the test (reassiging scoped primary matters if needed).
 * @param {APIRequestContext} request
 * @param {EnvConfig} cfg
 * @param {Record<string, string>} headers
 * @param {string} teamId
 */
async function cleanupTeamApi(request, cfg, headers, teamId) {
  await request.post(`${cfg.apiBase}/api/teams/${teamId}/reassign-matters`, {
    headers,
    data: { target_team_id: null },
  });
  await request.delete(`${cfg.apiBase}/api/teams/${teamId}`, { headers });
}

// ============================================================================
// TEST 1 — Outside Counsel Dashboard, Detail & Edit, Validation, Active/Archive [mobile]
// ============================================================================

/**
 * @param {Pick<TestFixtures, "page" | "request">} fixtures
 * @param {TestInfo} testInfo
 */
async function ocDashboardProfileEditAndArchive({ page, request }, testInfo) {
  test.setTimeout(180_000);
  const cfg = await readEnvConfig(request);
  const nonce = shortNonce();
  const owner = await loginApi(request, cfg, cfg.email, cfg.password);
  const initialName = `QA Counsel Chambers ${nonce}`;
  const updatedName = `QA Counsel Updated ${nonce}`;
  const counselEmail = `qa-oc-prof-${nonce}@counsel-qa.example`;
  /** @type {string | null} */
  let counselId = null;

  try {
    const baselineWs = await fetchOcWorkspaceApi(request, cfg, owner.headers);
    const baselineActive = Number(
      baselineWs.summary.active_counsel_count ??
        baselineWs.profiles.filter((p) => p.panel_status !== "inactive").length,
    );
    const baselineArchived = Number(
      baselineWs.summary.inactive_counsel_count ??
        baselineWs.profiles.filter((p) => p.panel_status === "inactive").length,
    );

    await signInUi(page, cfg, cfg.email, cfg.password, DESKTOP);
    await page.goto(`${cfg.webBase}/app/outside-counsel`);

    // BUG-064: Real DB-backed KPI cards and Active / Archive tabs
    await expect(page.getByTestId("kpi-active-counsel")).toHaveText(String(baselineActive));
    await expect(page.getByTestId("kpi-active-tasks")).toBeVisible();
    await expect(page.getByTestId("kpi-pending-claims")).toBeVisible();
    await expect(page.getByTestId("kpi-approved-spend")).toBeVisible();
    await expect(page.getByTestId("kpi-paid-outstanding")).toBeVisible();
    await expect(page.getByTestId("oc-tab-active")).toContainText(`Active (${baselineActive})`);
    await expect(page.getByTestId("oc-tab-archive")).toContainText(`Archive (${baselineArchived})`);

    // BUG-066: Create field-level validation checks in UI
    await page.getByTestId("new-counsel-trigger").first().click();
    const createDialog = page.getByRole("dialog", { name: "Add outside counsel to the panel" });
    await expect(createDialog).toBeVisible();

    await createDialog.locator("#counsel-name").fill("12345");
    await createDialog.locator("#contact-name").fill("999999");
    await createDialog.locator("#contact-email").fill("not-an-email");
    await createDialog.locator("#contact-phone").fill("abc-1234567");
    await createDialog.locator("#firm-city").fill("12345");
    await createDialog.locator("#jurisdictions").fill("CH");
    await createDialog.locator("#practice-areas").fill("###");
    await createDialog.getByTestId("new-counsel-submit").click();

    await expect(createDialog.locator("#counsel-name-error")).toContainText(/letters/i);
    await expect(createDialog.locator("#contact-name-error")).toContainText(/letters/i);
    await expect(createDialog.locator("#contact-email-error")).toContainText(/email/i);
    await expect(createDialog.locator("#contact-phone-error")).toContainText(/letters|digits/i);
    await expect(createDialog.locator("#firm-city-error")).toContainText(/letters/i);
    await expect(createDialog.locator("#jurisdictions-error")).toContainText(/CH/i);
    await expect(createDialog.locator("#practice-areas-error")).toContainText(/letters/i);

    // Server-side 422 enforcement mirrors client validation
    const apiBadResp = await request.post(`${cfg.apiBase}/api/outside-counsel/profiles`, {
      headers: owner.headers,
      data: { name: "12345", primary_contact_phone: "abc123" },
    });
    expect(apiBadResp.status(), "Server must reject numeric-only counsel name with 422").toBe(422);

    // Fill valid counsel profile and submit
    await createDialog.locator("#counsel-name").fill(initialName);
    await createDialog.locator("#contact-name").fill("Adv. Meera Verma");
    await createDialog.locator("#contact-email").fill(counselEmail);
    await createDialog.locator("#contact-phone").fill("+91 98765 43210");
    await createDialog.locator("#firm-city").fill("New Delhi");
    await createDialog.locator("#jurisdictions").fill("Delhi High Court, Switzerland");
    await createDialog.locator("#practice-areas").fill("Commercial Litigation, Arbitration");
    await createDialog.locator("#internal-notes").fill("Senior High Court commercial counsel.");

    const createRespPromise = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === "/api/outside-counsel/profiles" &&
        r.request().method() === "POST",
    );
    await createDialog.getByTestId("new-counsel-submit").click();
    const created = /** @type {{ id: string; name: string }} */ (
      await readJson(await createRespPromise, "Create outside counsel profile", [200, 201])
    );
    counselId = created.id;
    await expect(createDialog).toBeHidden();

    // Active counsel KPI increments by +1
    await expect(page.getByTestId("kpi-active-counsel")).toHaveText(String(baselineActive + 1));
    await expect(page.getByTestId("oc-tab-active")).toContainText(`Active (${baselineActive + 1})`);

    // Filter table to find our newly created counsel regardless of tenant size
    const filterInput = page.getByRole("textbox", { name: "Filter rows" });
    await filterInput.fill(initialName);
    await expect(page.getByTestId(`counsel-open-${counselId}`)).toBeVisible();

    // BUG-065: Open profile detail dialog and edit in place (zero duplicates)
    await page.getByTestId(`counsel-open-${counselId}`).click();
    const detailDialog = page.getByTestId("oc-profile-detail-dialog");
    await expect(detailDialog).toBeVisible();
    await expect(detailDialog).toContainText(initialName);
    await expect(detailDialog).toContainText(counselEmail);
    await expect(detailDialog).toContainText("+91 98765 43210");
    await expect(detailDialog).toContainText("New Delhi");
    await expect(detailDialog).toContainText("Delhi High Court, Switzerland");
    await expect(detailDialog).toContainText("Linked matters (0)");
    await expect(detailDialog).toContainText("Assigned tasks (0)");
    await expect(detailDialog).toContainText("Invoices (0)");

    await detailDialog.getByTestId("oc-detail-edit-button").click();
    const editDialog = page.getByTestId("edit-counsel-dialog");
    await expect(editDialog).toBeVisible();

    // BUG-066 validation on Edit as well
    await editDialog.locator("#edit-counsel-contact-phone").fill("not-a-phone");
    await editDialog.getByTestId("edit-counsel-submit").click();
    await expect(editDialog.locator("#edit-counsel-contact-phone-error")).toBeVisible();

    await editDialog.locator("#edit-counsel-name").fill(updatedName);
    await editDialog.locator("#edit-counsel-contact-phone").fill("+91 98111 22334");
    await editDialog.locator("#edit-counsel-firm-city").fill("Mumbai");
    await editDialog.locator("#edit-counsel-internal-notes").fill("Updated in-place city & phone.");

    const editRespPromise = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === `/api/outside-counsel/profiles/${counselId}` &&
        r.request().method() === "PATCH",
    );
    await editDialog.getByTestId("edit-counsel-submit").click();
    const edited = /** @type {{ id: string; name: string; firm_city: string }} */ (
      await readJson(await editRespPromise, "Edit outside counsel profile in place", [200])
    );
    expect(edited.id).toBe(counselId);
    expect(edited.name).toBe(updatedName);
    expect(edited.firm_city).toBe("Mumbai");
    await expect(editDialog).toBeHidden();

    // No duplicate created: active count stays baselineActive + 1
    await expect(page.getByTestId("kpi-active-counsel")).toHaveText(String(baselineActive + 1));
    await filterInput.fill(updatedName);
    await expect(page.getByTestId(`counsel-open-${counselId}`)).toHaveText(updatedName);

    // BUG-068: Set Inactive -> ConfirmDialog -> moves to Archive tab -> KPI decrements -> Reactivate
    await page.getByTestId(`counsel-archive-${counselId}`).click();
    const archiveDialog = page.getByTestId("counsel-archive-confirm-dialog");
    await expect(archiveDialog).toBeVisible();

    const archiveRespPromise = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === `/api/outside-counsel/profiles/${counselId}` &&
        r.request().method() === "PATCH",
    );
    await archiveDialog.getByTestId("counsel-archive-confirm-dialog-confirm").click();
    await readJson(await archiveRespPromise, "Archive outside counsel profile", [200]);

    await expect(page.getByTestId("kpi-active-counsel")).toHaveText(String(baselineActive));
    await expect(page.getByTestId(`counsel-open-${counselId}`)).toHaveCount(0);

    // Switch to Archive tab and verify profile + Reactivate button
    await page.getByTestId("oc-tab-archive").click();
    await expect(page.getByTestId("oc-tab-archive")).toContainText(`Archive (${baselineArchived + 1})`);
    await page.getByRole("textbox", { name: "Filter rows" }).fill(updatedName);
    await expect(page.getByTestId(`counsel-open-${counselId}`)).toBeVisible();
    await expect(page.getByTestId(`counsel-reactivate-${counselId}`)).toBeVisible();

    const reactivateRespPromise = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === `/api/outside-counsel/profiles/${counselId}` &&
        r.request().method() === "PATCH",
    );
    await page.getByTestId(`counsel-reactivate-${counselId}`).click();
    await readJson(await reactivateRespPromise, "Reactivate outside counsel profile", [200]);

    await page.getByTestId("oc-tab-active").click();
    await expect(page.getByTestId("kpi-active-counsel")).toHaveText(String(baselineActive + 1));
    await page.getByRole("textbox", { name: "Filter rows" }).fill(updatedName);
    await expect(page.getByTestId(`counsel-open-${counselId}`)).toBeVisible();

    // Mobile viewport verification (393x851)
    await page.setViewportSize(MOBILE);
    await page.reload();
    await expect(page.getByTestId("kpi-active-counsel")).toHaveText(String(baselineActive + 1));
    await expect(page.getByTestId("oc-tab-active")).toBeVisible();
    await expect(page.getByTestId("oc-tab-archive")).toBeVisible();
    await expectNoHorizontalOverflow(page, "Outside Counsel mobile dashboard");

    await page.getByRole("textbox", { name: "Filter rows" }).fill(updatedName);
    await page.getByTestId(`counsel-open-${counselId}`).click();
    await expect(page.getByTestId("oc-profile-detail-dialog")).toContainText("Mumbai");
    await expectNoHorizontalOverflow(page, "Outside Counsel mobile detail dialog");
    await page.keyboard.press("Escape");

    testInfo.annotations.push({
      type: "bugs6-oc-profile",
      description: `Verified BUG-064/065/066/068 desktop+mobile for profile ${counselId}`,
    });
  } finally {
    if (counselId) {
      const targetId = counselId;
      await runCleanup([
        async () => {
          await request.patch(`${cfg.apiBase}/api/outside-counsel/profiles/${targetId}`, {
            headers: owner.headers,
            data: { panel_status: "inactive" },
          });
        },
      ]);
    }
  }
}

// ============================================================================
// TEST 2 — OC Enhancement Multi-Task Invite, Portal Upload/Replace/Submit,
//          Matter Documents Label, Request Changes v2, Approve & Task Counts
// ============================================================================

/**
 * @param {Pick<TestFixtures, "page" | "browser" | "request">} fixtures
 * @param {TestInfo} testInfo
 */
async function ocEnhancementMultiTaskPortalAndReview({ page, browser, request }, testInfo) {
  test.setTimeout(300_000);
  const cfg = await readEnvConfig(request);
  const nonce = shortNonce();
  const owner = await loginApi(request, cfg, cfg.email, cfg.password);
  const counselFirm = `Verma Chambers ${nonce}`;
  const ocEmail = `qa-oc-wf-${nonce}@counsel-qa.example`;
  const ocFullName = `Adv. Karan Verma`;

  /** @type {BrowserContext | null} */
  let ocContext = null;
  /** @type {string | null} */
  let matter1Id = null;
  /** @type {string | null} */
  let matter2Id = null;
  /** @type {string | null} */
  let counselProfileId = null;
  /** @type {string | null} */
  let grantId = null;
  /** @type {string[]} */
  const createdTaskIds = [];

  try {
    // Seed 2 synthetic matters (1 assigned, 1 unassigned for isolation) + 2 matter docs + matching counsel profile
    const matter1 = await createMatterApi(request, cfg, owner.headers, {
      code: `QA-OCW-${nonce.toUpperCase()}`,
      title: `QA Outside Counsel Workflow ${nonce}`,
    });
    matter1Id = matter1.id;
    const matter2 = await createMatterApi(request, cfg, owner.headers, {
      code: `QA-OCI-${nonce.toUpperCase()}`,
      title: `QA Unassigned Isolation ${nonce}`,
    });
    matter2Id = matter2.id;

    await uploadMatterPdfApi(request, cfg, owner.headers, matter1.id, "plaint_ref.pdf", "Shared reference plaint");
    await uploadMatterPdfApi(request, cfg, owner.headers, matter1.id, "internal_memo.pdf", "Privileged firm memo");

    const profileResp = await request.post(`${cfg.apiBase}/api/outside-counsel/profiles`, {
      headers: owner.headers,
      data: {
        name: counselFirm,
        primary_contact_name: ocFullName,
        primary_contact_email: ocEmail,
        panel_status: "active",
      },
    });
    const profile = /** @type {{ id: string }} */ (
      await readJson(profileResp, "Create counsel profile for OC workflow", [200, 201])
    );
    counselProfileId = profile.id;

    const baseWs = await fetchOcWorkspaceApi(request, cfg, owner.headers);
    const baseActiveTasks = Number(baseWs.summary.active_task_count ?? 0);
    const baseAwaitingReview = Number(baseWs.summary.submitted_for_review_count ?? 0);
    const baseCompletedTasks = Number(baseWs.summary.completed_task_count ?? 0);

    // 1. Admin External Portal Access: permission guard + multi-task invite (3 tasks)
    await signInUi(page, cfg, cfg.email, cfg.password, DESKTOP);
    await page.goto(`${cfg.webBase}/app/admin`);

    await page.getByTestId("portal-invite-name").fill(ocFullName);
    await page.getByTestId("portal-invite-email").fill(ocEmail);
    await page.getByTestId("portal-invite-role").selectOption("outside_counsel");

    // Pick Matter 1 via MatterPicker search + Enter (avoids debounce race)
    const matterSearch = page.locator("#portal-invite-matter-search");
    await matterSearch.fill(matter1.matter_code);
    await matterSearch.press("Enter");
    const matterSelect = page.locator("#portal-invite-matter");
    await expect(matterSelect.locator(`option[value="${matter1.id}"]`)).toBeAttached({
      timeout: 20_000,
    });
    await matterSelect.selectOption(matter1.id);

    const yesterday = isoDateOffset(-1);
    const soon = isoDateOffset(2);
    const nextWeek = isoDateOffset(7);

    // Backend enforces that due_date cannot precede assigned_date (422).
    const pastDueResp = await request.post(`${cfg.apiBase}/api/admin/portal/invitations`, {
      headers: owner.headers,
      data: {
        email: ocEmail,
        full_name: ocFullName,
        role: "outside_counsel",
        matter_ids: [matter1.id],
        can_upload: true,
        can_invoice: true,
        can_reply: true,
        tasks: [{ title: "Past Due Task", requires_document: true, due_on: yesterday }],
      },
    });
    expect(pastDueResp.status(), "API must reject due_date earlier than assigned_date (422)").toBe(422);

    // Add 3 tasks: Draft, Prepare Points, Pleadings
    const taskSpecs = [
      {
        title: "Draft",
        priority: "urgent",
        dueOn: soon,
        instructions: "Draft written statement and annexures.",
        deliverables: "Main draft, Annexures",
      },
      {
        title: "Prepare Points",
        priority: "high",
        dueOn: nextWeek,
        instructions: "Outline legal arguments and citations.",
        deliverables: "Points note",
      },
      {
        title: "Pleadings",
        priority: "normal",
        dueOn: nextWeek,
        instructions: "Finalize court-ready pleadings bundle.",
        deliverables: "Pleadings bundle",
      },
    ];

    for (let idx = 0; idx < taskSpecs.length; idx += 1) {
      await page.getByTestId("portal-invite-add-task").click();
      const row = page.getByTestId(`portal-invite-task-row-${idx}`);
      await expect(row).toBeVisible();
      await page.getByTestId(`portal-invite-task-title-${idx}`).fill(taskSpecs[idx].title);
      await page.locator(`#portal-task-priority-${idx}`).selectOption(taskSpecs[idx].priority);
      await page.locator(`#portal-task-due-${idx}`).fill(taskSpecs[idx].dueOn);
      await page.locator(`#portal-task-instructions-${idx}`).fill(taskSpecs[idx].instructions);
      await page.locator(`#portal-task-deliverables-${idx}`).fill(taskSpecs[idx].deliverables);
      await expect(page.getByTestId(`portal-invite-task-reqdoc-${idx}`)).toBeChecked();
    }

    // §3 Permission Guard: unchecking Can upload while tasks require documents blocks submit
    await page.getByTestId("portal-invite-can-upload").uncheck();
    await expect(page.getByTestId("portal-invite-upload-guard")).toBeVisible();
    await expect(page.getByTestId("portal-invite-submit")).toBeDisabled();

    // Verify backend API also blocks with 422
    const blockedInvite = await request.post(`${cfg.apiBase}/api/admin/portal/invitations`, {
      headers: owner.headers,
      data: {
        email: ocEmail,
        full_name: ocFullName,
        role: "outside_counsel",
        matter_ids: [matter1.id],
        can_upload: false,
        can_invoice: true,
        can_reply: true,
        tasks: [{ title: "Blocked Task", requires_document: true }],
      },
    });
    expect(blockedInvite.status(), "API must enforce Can upload guard (422)").toBe(422);

    // Re-enable Can upload -> guard clears, submit succeeds
    await page.getByTestId("portal-invite-can-upload").check();
    await expect(page.getByTestId("portal-invite-upload-guard")).toHaveCount(0);
    await expect(page.getByTestId("portal-invite-submit")).toBeEnabled();

    const inviteRespPromise = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === "/api/admin/portal/invitations" &&
        r.request().method() === "POST",
    );
    await page.getByTestId("portal-invite-submit").click();
    const inviteBody = /** @type {{
      portal_user: { id: string; email: string };
      grants: Array<{ id: string; matter_id: string }>;
      debug_token: string | null;
      tasks: Array<{ id: string; title: string; status: string }>;
    }} */ (await readJson(await inviteRespPromise, "Send multi-task OC portal invite", [201]));

    expect(inviteBody.tasks).toHaveLength(3);
    grantId = inviteBody.grants[0]?.id ?? null;
    expect(grantId, "Matter portal grant must be returned").toBeTruthy();

    const taskByTitle = new Map(inviteBody.tasks.map((t) => [t.title, t]));
    const draftTask = taskByTitle.get("Draft");
    const pointsTask = taskByTitle.get("Prepare Points");
    const pleadingsTask = taskByTitle.get("Pleadings");
    expect(draftTask && pointsTask && pleadingsTask, "All 3 named tasks must be created").toBeTruthy();
    if (!draftTask || !pointsTask || !pleadingsTask) {
      throw new Error("Expected Draft, Prepare Points, and Pleadings tasks to be created.");
    }
    createdTaskIds.push(draftTask.id, pointsTask.id, pleadingsTask.id);

    // Verify dashboard task counts right after invite: Active Tasks = +3, Awaiting Review = +0
    await page.goto(`${cfg.webBase}/app/outside-counsel`);
    await expect(page.getByTestId("kpi-active-tasks")).toHaveText(String(baseActiveTasks + 3));

    // Check portal debug_token availability: loopback MUST provide it for full OC browser context
    const debugToken = inviteBody.debug_token;
    if (cfg.isLoopback) {
      expect(debugToken, "Loopback OC invite must include debug_token for browser portal login").toBeTruthy();
    }
    if (!debugToken) {
      // Production withholds debug_token by design (sent via AutoMail); verify firm-side tasks & grant revoke
      expect(cfg.isLoopback).toBe(false);
      await page.goto(`${cfg.webBase}/app/matters/${matter1.id}/outside-counsel`);
      await expect(page.getByTestId("matter-oc-tasks-card")).toBeVisible();
      await expect(page.getByTestId(`firm-oc-task-${draftTask.id}`)).toBeVisible();
      await expect(page.getByTestId(`firm-oc-task-${pointsTask.id}`)).toBeVisible();
      await expect(page.getByTestId(`firm-oc-task-${pleadingsTask.id}`)).toBeVisible();
      testInfo.annotations.push({
        type: "prod-debug-token-withheld",
        description:
          "Verified firm-side multi-task invite, Can Upload guard, dashboard +3 active tasks, and firm task card; production correctly returned debug_token=null.",
      });
      return;
    }

    // 2. Separate Browser Context for Outside Counsel Portal Session
    ocContext = await browser.newContext({
      viewport: DESKTOP,
      extraHTTPHeaders: localTransportHeaders(cfg.webBase),
    });
    const ocPage = await ocContext.newPage();
    await ocPage.goto(`${cfg.webBase}/portal/verify?token=${encodeURIComponent(debugToken)}`);
    await ocPage.waitForURL(/\/portal\/oc(?:[/?]|$)/, { timeout: 30_000 });

    // Assigned matter visible; unassigned matter isolated (404)
    await expect(ocPage.getByTestId(`portal-oc-matter-${matter1.id}`)).toBeVisible();
    await expect(ocPage.getByTestId(`portal-oc-matter-${matter2.id}`)).toHaveCount(0);
    const isolatedResp = await ocPage.request.get(`${cfg.apiBase}/api/portal/oc/matters/${matter2.id}`, {
      headers: localTransportHeaders(cfg.apiBase),
    });
    expect(isolatedResp.status(), "Unassigned matter must return 404 in OC portal").toBe(404);

    // Open Matter 1 in OC portal
    await ocPage.goto(`${cfg.webBase}/portal/oc/matters/${matter1.id}`);
    await expect(ocPage.getByTestId("portal-oc-assigned-tasks")).toBeVisible();
    await expect(ocPage.getByTestId(`portal-oc-task-${draftTask.id}`)).toBeVisible();
    await expect(ocPage.getByTestId(`portal-oc-task-${pointsTask.id}`)).toBeVisible();
    await expect(ocPage.getByTestId(`portal-oc-task-${pleadingsTask.id}`)).toBeVisible();

    // Task starts in Pending status with no manual complete control
    await expect(ocPage.getByTestId(`portal-oc-task-status-${draftTask.id}`)).toContainText("Pending");
    await expect(ocPage.getByRole("button", { name: /mark completed/i })).toHaveCount(0);

    const ocCsrf = await ocPortalCsrfHeaders(ocContext, cfg.apiBase);
    const manualCompleteResp = await ocPage.request.patch(
      `${cfg.apiBase}/api/portal/oc/matters/${matter1.id}/tasks/${draftTask.id}/status`,
      { headers: ocCsrf, data: { status: "completed" } },
    );
    expect(manualCompleteResp.status(), "Counsel cannot manually complete a task (403)").toBe(403);

    // Start work -> In Progress
    const startRespPromise = ocPage.waitForResponse(
      (r) =>
        r.url().includes(`/api/portal/oc/matters/${matter1.id}/tasks/${draftTask.id}/start`) &&
        r.request().method() === "POST",
    );
    await ocPage.getByTestId(`portal-oc-task-start-${draftTask.id}`).click();
    await readJson(await startRespPromise, "Start OC task", [200]);
    await expect(ocPage.getByTestId(`portal-oc-task-status-${draftTask.id}`)).toContainText("In Progress");

    // 3. Multi-file staged upload + unsupported file error + preview + single-use replace
    await ocPage.getByTestId(`portal-oc-task-upload-cta-${draftTask.id}`).click();
    await expect(ocPage.getByTestId("portal-oc-task-select")).toHaveValue(draftTask.id);

    const fileInput = ocPage.getByTestId("portal-oc-task-file-input");
    await fileInput.setInputFiles([
      {
        name: "draft_main.pdf",
        mimeType: "application/pdf",
        buffer: makeMinimalPdf("Draft Main v1 original"),
      },
      {
        name: "draft_annexure.pdf",
        mimeType: "application/pdf",
        buffer: makeMinimalPdf("Draft Annexure A"),
      },
    ]);
    await expect(ocPage.getByText("Staged draft files (2)")).toBeVisible({ timeout: 20_000 });

    // Add a 3rd file before submission
    await fileInput.setInputFiles([
      {
        name: "draft_note.pdf",
        mimeType: "application/pdf",
        buffer: makeMinimalPdf("Draft Supporting Note"),
      },
    ]);
    await expect(ocPage.getByText("Staged draft files (3)")).toBeVisible({ timeout: 20_000 });

    // Test 17: Unsupported executable file rejected with inline upload error
    await fileInput.setInputFiles([
      {
        name: "blocked_script.exe",
        mimeType: "application/x-msdownload",
        buffer: Buffer.from("MZ-fake-executable-bytes"),
      },
    ]);
    await expect(ocPage.getByTestId("portal-oc-task-upload-errors")).toBeVisible({ timeout: 15_000 });

    // Resolve staged file ID for draft_main.pdf
    const ocTasksNow = /** @type {{ tasks: Array<{ id: string; files: Array<{ id: string; original_filename: string; stage_status: string }> }> }} */ (
      await readJson(
        await ocPage.request.get(`${cfg.apiBase}/api/portal/oc/matters/${matter1.id}/tasks`, {
          headers: localTransportHeaders(cfg.apiBase),
        }),
        "Read OC staged task files",
        [200],
      )
    );
    const stagedDraft = ocTasksNow.tasks.find((t) => t.id === draftTask.id);
    const mainFile = stagedDraft?.files.find(
      (f) => f.original_filename === "draft_main.pdf" && f.stage_status === "staged",
    );
    expect(mainFile, "Staged draft_main.pdf must exist").toBeTruthy();
    if (!mainFile) throw new Error("Missing staged draft_main.pdf");

    // Preview draft_main.pdf in PdfPreviewDialog
    await ocPage.getByTestId(`portal-oc-file-preview-${mainFile.id}`).click();
    await expect(ocPage.getByTestId("portal-oc-file-preview-dialog")).toBeVisible();
    await ocPage.keyboard.press("Escape");
    await expect(ocPage.getByTestId("portal-oc-file-preview-dialog")).toBeHidden();

    // Single-use Replace on draft_main.pdf -> 1st succeeds, Replace button disappears, 2nd blocked 409
    const [chooser] = await Promise.all([
      ocPage.waitForEvent("filechooser"),
      ocPage.getByTestId(`portal-oc-file-replace-${mainFile.id}`).click(),
    ]);
    const replaceRespPromise = ocPage.waitForResponse(
      (r) =>
        r.url().includes(`/tasks/${draftTask.id}/files/${mainFile.id}/replace`) &&
        r.request().method() === "POST",
    );
    await chooser.setFiles({
      name: "draft_main_fixed.pdf",
      mimeType: "application/pdf",
      buffer: makeMinimalPdf("Draft Main Replaced v1"),
    });
    const replacedFile = /** @type {{ id: string; original_filename: string; replace_count: number; can_replace: boolean }} */ (
      await readJson(await replaceRespPromise, "Single-use replace of draft_main.pdf", [200])
    );
    expect(replacedFile.original_filename).toBe("draft_main_fixed.pdf");
    expect(replacedFile.replace_count).toBe(1);
    expect(replacedFile.can_replace).toBe(false);

    await expect(ocPage.getByTestId(`portal-oc-staged-file-${replacedFile.id}`)).toContainText(
      "draft_main_fixed.pdf",
    );
    await expect(ocPage.getByTestId(`portal-oc-staged-file-${replacedFile.id}`)).toContainText(
      "Replace used",
    );
    await expect(ocPage.getByTestId(`portal-oc-file-replace-${replacedFile.id}`)).toHaveCount(0);

    // Second replace attempt on the same file MUST be rejected 409
    const secondReplace = await ocPage.request.post(
      `${cfg.apiBase}/api/portal/oc/matters/${matter1.id}/tasks/${draftTask.id}/files/${replacedFile.id}/replace`,
      {
        headers: ocCsrf,
        multipart: {
          file: {
            name: "second_replace_blocked.pdf",
            mimeType: "application/pdf",
            buffer: makeMinimalPdf("Second Replace Attempt"),
          },
        },
      },
    );
    expect(secondReplace.status(), "Second replacement of same file must return 409").toBe(409);

    // 4. Test 6: Pre-submission invisibility in Firm Matter Documents
    const subsBefore = /** @type {{ submissions: unknown[] }} */ (
      await readJson(
        await request.get(`${cfg.apiBase}/api/outside-counsel/matters/${matter1.id}/submissions`, {
          headers: owner.headers,
        }),
        "Firm submissions before Submit for Review",
        [200],
      )
    );
    expect(subsBefore.submissions).toHaveLength(0);

    await page.goto(`${cfg.webBase}/app/matters/${matter1.id}/documents`);
    await expect(page.getByText("draft_main_fixed.pdf")).toHaveCount(0);

    // 5. Test 7: Atomic Submit for Review + double-submit 409 + post-submit lock
    await ocPage.getByTestId("portal-oc-task-written-update").fill("Draft bundle submitted for firm review.");
    const submitDraftPromise = ocPage.waitForResponse(
      (r) =>
        r.url().includes(`/tasks/${draftTask.id}/submit`) &&
        r.request().method() === "POST",
    );
    await ocPage.getByTestId("portal-oc-task-submit").click();
    const submittedDraft = /** @type {{ status: string; counsel_status_label: string }} */ (
      await readJson(await submitDraftPromise, "Submit Draft task for review", [200])
    );
    expect(submittedDraft.status).toBe("submitted_for_review");
    expect(submittedDraft.counsel_status_label).toContain("Awaiting Firm Review");
    await expect(ocPage.getByText(/locked against further draft edits/i)).toBeVisible();

    const dupSubmitResp = await ocPage.request.post(
      `${cfg.apiBase}/api/portal/oc/matters/${matter1.id}/tasks/${draftTask.id}/submit`,
      { headers: ocCsrf, data: {} },
    );
    expect(dupSubmitResp.status(), "Double-submit guard must return 409").toBe(409);

    // Dashboard counts mid-way (Test 9): Active Tasks = +2, Awaiting Review = +1
    const wsMid = await fetchOcWorkspaceApi(request, cfg, owner.headers);
    expect(Number(wsMid.summary.active_task_count)).toBe(baseActiveTasks + 2);
    expect(Number(wsMid.summary.submitted_for_review_count)).toBe(baseAwaitingReview + 1);

    // 6. Test 8 & 9: Submit Prepare Points & Pleadings -> Active Tasks = +0, Awaiting Review = +3
    for (const [taskObj, fname] of [
      [pointsTask, "points_arguments.pdf"],
      [pleadingsTask, "pleadings_final.pdf"],
    ]) {
      const t = /** @type {{ id: string; title: string }} */ (taskObj);
      const fileName = /** @type {string} */ (fname);
      await ocPage.getByTestId("portal-oc-task-select").selectOption(t.id);
      await ocPage.getByTestId("portal-oc-task-file-input").setInputFiles([
        {
          name: fileName,
          mimeType: "application/pdf",
          buffer: makeMinimalPdf(`${t.title} v1`),
        },
      ]);
      await expect(ocPage.getByText("Staged draft files (1)")).toBeVisible({ timeout: 20_000 });
      const subPromise = ocPage.waitForResponse(
        (r) => r.url().includes(`/tasks/${t.id}/submit`) && r.request().method() === "POST",
      );
      await ocPage.getByTestId("portal-oc-task-submit").click();
      await readJson(await subPromise, `Submit ${t.title}`, [200]);
    }

    await page.goto(`${cfg.webBase}/app/outside-counsel`);
    await expect(page.getByTestId("kpi-active-tasks")).toHaveText(String(baseActiveTasks));
    const wsAllSub = await fetchOcWorkspaceApi(request, cfg, owner.headers);
    expect(Number(wsAllSub.summary.active_task_count)).toBe(baseActiveTasks);
    expect(Number(wsAllSub.summary.submitted_for_review_count)).toBe(baseAwaitingReview + 3);

    // 7. Matter Documents label verification: "Outside Counsel – Draft" (NOT Unclassified!)
    const draftSubsV1 = /** @type {{ submissions: Array<{ attachment_id: string; original_filename: string; category_label: string; review_status: string; version: number }> }} */ (
      await readJson(
        await request.get(
          `${cfg.apiBase}/api/outside-counsel/matters/${matter1.id}/submissions?task_id=${draftTask.id}`,
          { headers: owner.headers },
        ),
        "Read firm submissions for Draft v1",
        [200],
      )
    );
    expect(draftSubsV1.submissions).toHaveLength(3);
    const initialAttachmentIds = draftSubsV1.submissions.map((s) => s.attachment_id).sort();
    const mainSubV1 = draftSubsV1.submissions.find((s) => s.original_filename === "draft_main_fixed.pdf");
    expect(mainSubV1, "Promoted draft_main_fixed.pdf must exist in submissions").toBeTruthy();
    if (!mainSubV1) throw new Error("Missing promoted draft_main_fixed.pdf");

    await page.goto(`${cfg.webBase}/app/matters/${matter1.id}/documents`);
    await expect(page.getByTestId("matter-document-group-outside_counsel")).toBeVisible();
    await expect(page.getByTestId(`matter-attachment-oc-category-${mainSubV1.attachment_id}`)).toHaveText(
      "Outside Counsel \u2013 Draft",
    );
    await expect(page.getByTestId(`matter-attachment-oc-review-${mainSubV1.attachment_id}`)).toHaveText(
      "Submitted for review",
    );

    // 8. Test 10: Firm Request Changes -> OC sees comment -> v2 Resubmit
    await page.goto(`${cfg.webBase}/app/matters/${matter1.id}/outside-counsel`);
    await expect(page.getByTestId("matter-oc-tasks-card")).toBeVisible();
    await expect(page.getByTestId(`firm-oc-task-${draftTask.id}`)).toContainText("Submitted for Review");

    await page.getByTestId(`firm-oc-task-changes-${draftTask.id}`).click();
    const rcDialog = page.getByTestId("firm-oc-request-changes-dialog");
    await expect(rcDialog).toBeVisible();
    await expect(rcDialog.getByTestId("firm-oc-changes-submit")).toBeDisabled();
    await rcDialog
      .getByTestId("firm-oc-changes-comment-input")
      .fill("Please add limitation objection in paragraph 4.");

    const rcRespPromise = page.waitForResponse(
      (r) => r.url().includes(`/tasks/${draftTask.id}/review`) && r.request().method() === "POST",
    );
    await rcDialog.getByTestId("firm-oc-changes-submit").click();
    await readJson(await rcRespPromise, "Firm Request Changes on Draft", [200]);
    await expect(page.getByTestId(`firm-oc-task-${draftTask.id}`)).toContainText("Changes Requested");

    // Counts reflect Changes Requested: Active Tasks = +1, Awaiting Review = +2
    const wsRc = await fetchOcWorkspaceApi(request, cfg, owner.headers);
    expect(Number(wsRc.summary.active_task_count)).toBe(baseActiveTasks + 1);
    expect(Number(wsRc.summary.submitted_for_review_count)).toBe(baseAwaitingReview + 2);

    // OC Portal sees firm comment, uploads revised v2 file, and resubmits
    await ocPage.goto(`${cfg.webBase}/portal/oc/matters/${matter1.id}`);
    await expect(ocPage.getByTestId(`portal-oc-task-review-comment-${draftTask.id}`)).toContainText(
      "Please add limitation objection in paragraph 4.",
    );
    await ocPage.getByTestId(`portal-oc-task-upload-cta-${draftTask.id}`).click();
    await ocPage.getByTestId("portal-oc-task-file-input").setInputFiles([
      {
        name: "draft_main_fixed.pdf",
        mimeType: "application/pdf",
        buffer: makeMinimalPdf("Draft Main Revised v2 with limitation objection"),
      },
    ]);
    await expect(ocPage.getByText("Staged draft files (1)")).toBeVisible({ timeout: 20_000 });
    const resubmitPromise = ocPage.waitForResponse(
      (r) => r.url().includes(`/tasks/${draftTask.id}/submit`) && r.request().method() === "POST",
    );
    await ocPage.getByTestId("portal-oc-task-submit").click();
    const resubmitted = /** @type {{ submission_version: number }} */ (
      await readJson(await resubmitPromise, "OC resubmit Draft v2", [200])
    );
    expect(resubmitted.submission_version).toBe(2);

    // 9. Test 11: Firm Approves Draft v2 -> ZERO duplicate MatterAttachment rows + Reject preserves history
    await page.reload();
    const approvePromise = page.waitForResponse(
      (r) => r.url().includes(`/tasks/${draftTask.id}/review`) && r.request().method() === "POST",
    );
    await page.getByTestId(`firm-oc-task-approve-${draftTask.id}`).click();
    await readJson(await approvePromise, "Firm Approve Draft v2", [200]);
    await expect(page.getByTestId(`firm-oc-task-${draftTask.id}`)).toContainText("Completed");

    // Verify ZERO duplicate MatterAttachment rows and version=2, review_status=approved
    const draftSubsApproved = /** @type {{ submissions: Array<{ attachment_id: string; original_filename: string; review_status: string; version: number; file_versions: unknown[] }> }} */ (
      await readJson(
        await request.get(
          `${cfg.apiBase}/api/outside-counsel/matters/${matter1.id}/submissions?task_id=${draftTask.id}`,
          { headers: owner.headers },
        ),
        "Read firm submissions after Approve",
        [200],
      )
    );
    expect(draftSubsApproved.submissions.map((s) => s.attachment_id).sort()).toEqual(initialAttachmentIds);
    const approvedMain = draftSubsApproved.submissions.find(
      (s) => s.original_filename === "draft_main_fixed.pdf",
    );
    expect(approvedMain?.review_status).toBe("approved");
    expect(approvedMain?.version).toBe(2);
    expect(approvedMain?.file_versions.length).toBeGreaterThanOrEqual(2);

    // Reject Prepare Points via ConfirmDialog (preserves record)
    await page.getByTestId(`firm-oc-task-reject-${pointsTask.id}`).click();
    const rejectDialog = page.getByTestId("firm-oc-reject-dialog");
    await expect(rejectDialog).toBeVisible();
    await expect(rejectDialog.getByTestId("firm-oc-reject-dialog-confirm")).toBeDisabled();
    await rejectDialog
      .getByTestId("firm-oc-reject-reason-input")
      .fill("Wrong statutory jurisdiction cited.");
    const rejectPromise = page.waitForResponse(
      (r) => r.url().includes(`/tasks/${pointsTask.id}/review`) && r.request().method() === "POST",
    );
    await rejectDialog.getByTestId("firm-oc-reject-dialog-confirm").click();
    await readJson(await rejectPromise, "Firm Reject Prepare Points", [200]);

    // Verify Matter Documents updated in place to Approved + v2
    await page.goto(`${cfg.webBase}/app/matters/${matter1.id}/documents`);
    await expect(page.getByTestId(`matter-attachment-oc-review-${mainSubV1.attachment_id}`)).toHaveText(
      "Approved",
    );

    // Final exact dashboard counts: Completed +1, Awaiting Review +1 (only Pleadings left)
    const wsFinal = await fetchOcWorkspaceApi(request, cfg, owner.headers);
    expect(Number(wsFinal.summary.completed_task_count)).toBe(baseCompletedTasks + 1);
    expect(Number(wsFinal.summary.submitted_for_review_count)).toBe(baseAwaitingReview + 1);

    // 10. Test 16: Revoke Portal Grant via Admin UI ConfirmDialog -> OC access blocked, history preserved
    await page.goto(`${cfg.webBase}/app/admin`);
    await page.getByTestId("portal-grants-toggle").click();
    await expect(page.getByTestId(`portal-grant-row-${grantId}`)).toBeVisible({ timeout: 20_000 });
    await page.getByTestId(`portal-grant-revoke-${grantId}`).click();
    const revokeDialog = page.getByTestId("portal-grant-revoke-dialog");
    await expect(revokeDialog).toBeVisible();
    const revokeRespPromise = page.waitForResponse(
      (r) =>
        r.url().includes(`/api/admin/portal/matter-grants/${grantId}/revoke`) &&
        r.request().method() === "POST",
    );
    await revokeDialog.getByTestId("portal-grant-revoke-dialog-confirm").click();
    await readJson(await revokeRespPromise, "Revoke OC matter portal grant", [200]);
    grantId = null;

    const postRevokeOcResp = await ocPage.request.get(
      `${cfg.apiBase}/api/portal/oc/matters/${matter1.id}/tasks`,
      { headers: localTransportHeaders(cfg.apiBase) },
    );
    expect([401, 403, 404]).toContain(postRevokeOcResp.status());

    // Firm submissions remain intact after grant revocation
    const subsPostRevoke = /** @type {{ submissions: unknown[] }} */ (
      await readJson(
        await request.get(`${cfg.apiBase}/api/outside-counsel/matters/${matter1.id}/submissions`, {
          headers: owner.headers,
        }),
        "Submissions preserved after grant revocation",
        [200],
      )
    );
    expect(subsPostRevoke.submissions.length).toBeGreaterThanOrEqual(3);
  } finally {
    await runCleanup([
      async () => {
        if (ocContext) await ocContext.close();
      },
      async () => {
        if (grantId) {
          await request.post(`${cfg.apiBase}/api/admin/portal/matter-grants/${grantId}/revoke`, {
            headers: owner.headers,
            data: { reason: "E2E cleanup." },
          });
        }
      },
      async () => {
        if (matter1Id) {
          for (const taskId of createdTaskIds) {
            await request.post(
              `${cfg.apiBase}/api/outside-counsel/matters/${matter1Id}/tasks/${taskId}/cancel`,
              { headers: owner.headers, data: { reason: "E2E cleanup." } },
            );
          }
        }
      },
      async () => {
        if (counselProfileId) {
          await request.patch(`${cfg.apiBase}/api/outside-counsel/profiles/${counselProfileId}`, {
            headers: owner.headers,
            data: { panel_status: "inactive" },
          });
        }
      },
      async () => {
        if (matter1Id) {
          await disposeMatter(request, cfg.apiBase, owner.headers, matter1Id, "E2E OC workflow cleanup.");
        }
      },
      async () => {
        if (matter2Id) {
          await disposeMatter(request, cfg.apiBase, owner.headers, matter2Id, "E2E OC isolation cleanup.");
        }
      },
    ]);
  }
}

// ============================================================================
// TEST 3 — OC Invoice Pending Claims -> Issue -> Approved Spend -> Partial &
//          Final Payments -> Reject/Void/Revise & Draft Invoice Edit Lock
// ============================================================================

/**
 * @param {Pick<TestFixtures, "page" | "browser" | "request">} fixtures
 * @param {TestInfo} testInfo
 */
async function ocInvoiceLifecycleAndDraftEditLock({ page, browser, request }, testInfo) {
  test.setTimeout(300_000);
  const cfg = await readEnvConfig(request);
  const nonce = shortNonce();
  const shortTag = nonce.toUpperCase();
  const owner = await loginApi(request, cfg, cfg.email, cfg.password);
  const counselFirm = `Kapoor Counsel ${nonce}`;
  const ocEmail = `qa-oc-inv-${nonce}@counsel-qa.example`;

  /** @type {BrowserContext | null} */
  let ocContext = null;
  /** @type {string | null} */
  let matterId = null;
  /** @type {string | null} */
  let counselProfileId = null;
  /** @type {string | null} */
  let grantId = null;
  /** @type {string | null} */
  let taskId = null;

  try {
    const matter = await createMatterApi(request, cfg, owner.headers, {
      code: `QA-INV-${shortTag}`,
      title: `QA Invoice Lifecycle ${nonce}`,
    });
    matterId = matter.id;

    const profResp = await request.post(`${cfg.apiBase}/api/outside-counsel/profiles`, {
      headers: owner.headers,
      data: {
        name: counselFirm,
        primary_contact_name: "Nisha Kapoor",
        primary_contact_email: ocEmail,
        panel_status: "active",
      },
    });
    const prof = /** @type {{ id: string }} */ (
      await readJson(profResp, "Create counsel profile for invoice test", [200, 201])
    );
    counselProfileId = prof.id;

    const invInviteResp = await request.post(`${cfg.apiBase}/api/admin/portal/invitations`, {
      headers: owner.headers,
      data: {
        email: ocEmail,
        full_name: "Nisha Kapoor",
        role: "outside_counsel",
        matter_ids: [matter.id],
        can_upload: true,
        can_invoice: true,
        can_reply: true,
        tasks: [{ title: "Arbitration Memorial", requires_document: true }],
      },
    });
    const invite = /** @type {{
      grants: Array<{ id: string }>;
      debug_token: string | null;
      tasks: Array<{ id: string }>;
    }} */ (await readJson(invInviteResp, "Invite OC user for invoice workflow", [201]));
    grantId = invite.grants[0]?.id ?? null;
    taskId = invite.tasks[0]?.id ?? null;

    const baseWs = await fetchOcWorkspaceApi(request, cfg, owner.headers);
    const basePendingClaims = Number(baseWs.summary.pending_claims_minor ?? 0);
    const baseApprovedSpend = Number(baseWs.summary.approved_spend_minor ?? 0);
    const basePaid = Number(baseWs.summary.total_paid_minor ?? 0);
    const baseOutstanding = Number(baseWs.summary.outstanding_minor ?? baseWs.summary.total_pending_minor ?? 0);

    // Part A (BUG-045): Create Draft Invoice -> Edit Draft -> Issue -> Verify Edit Locked (UI + 409 API)
    await signInUi(page, cfg, cfg.email, cfg.password, DESKTOP);
    await page.goto(`${cfg.webBase}/app/matters/${matter.id}/billing`);

    await page.getByTestId("new-invoice-trigger").click();
    const newInvDialog = page.getByRole("dialog", { name: "Create a draft invoice" });
    await expect(newInvDialog).toBeVisible();
    await newInvDialog.getByLabel("Invoice number (optional)").fill(`DRF-${shortTag}`);
    await newInvDialog.getByLabel("Include uninvoiced billable time on this matter.").uncheck();
    await newInvDialog.getByTestId("new-invoice-add-item").click();
    await newInvDialog.getByLabel("Line 1 description").fill("Initial consultation");
    await newInvDialog.getByLabel("Line 1 amount").fill("1000");

    const draftCreatePromise = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === `/api/matters/${matter.id}/invoices` &&
        r.request().method() === "POST",
    );
    await newInvDialog.getByTestId("new-invoice-submit").click();
    const draftInv = /** @type {{ id: string; status: string }} */ (
      await readJson(await draftCreatePromise, "Create draft invoice", [200, 201])
    );
    expect(draftInv.status).toBe("draft");

    // Edit draft via EditDraftInvoiceDialog
    await page.getByTestId(`invoice-edit-${draftInv.id}`).click();
    const editDraftDialog = page.getByTestId("edit-draft-invoice-dialog");
    await expect(editDraftDialog).toBeVisible();
    await editDraftDialog.getByTestId("edit-draft-line-desc-0").fill("Updated consultation fee");
    await editDraftDialog.getByTestId("edit-draft-line-amount-0").fill("1500");
    await editDraftDialog.getByTestId("edit-draft-add-line").click();
    await editDraftDialog.getByTestId("edit-draft-line-desc-1").fill("Filing disbursements");
    await editDraftDialog.getByTestId("edit-draft-line-amount-1").fill("500");
    await editDraftDialog.getByTestId("edit-draft-notes").fill("Updated draft terms.");

    const editDraftPromise = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === `/api/matters/${matter.id}/invoices/${draftInv.id}` &&
        r.request().method() === "PATCH",
    );
    await editDraftDialog.getByTestId("edit-draft-save").click();
    const updatedDraft = /** @type {{ subtotal_amount_minor: number; tax_amount_minor: number; total_amount_minor: number }} */ (
      await readJson(await editDraftPromise, "Save edited draft invoice", [200])
    );
    expect(updatedDraft.subtotal_amount_minor).toBe(200_000);
    expect(updatedDraft.total_amount_minor).toBe(
      updatedDraft.subtotal_amount_minor + (updatedDraft.tax_amount_minor || 0),
    );
    await expect(editDraftDialog).toBeHidden();

    // Issue draft invoice -> Edit draft button disappears and PATCH returns 409
    await page.getByTestId(`invoice-issue-${draftInv.id}`).click();
    const issueDraftPromise = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === `/api/matters/${matter.id}/invoices/${draftInv.id}/issue` &&
        r.request().method() === "POST",
    );
    await page.getByTestId(`invoice-issue-confirm-${draftInv.id}`).click();
    await readJson(await issueDraftPromise, "Issue draft invoice", [200]);

    await expect(page.getByTestId(`invoice-edit-${draftInv.id}`)).toHaveCount(0);
    const editLockedResp = await request.patch(
      `${cfg.apiBase}/api/matters/${matter.id}/invoices/${draftInv.id}`,
      { headers: owner.headers, data: { notes: "Must be blocked after issuance" } },
    );
    expect(editLockedResp.status(), "Editing an issued invoice must return 409").toBe(409);

    // Part B (OC Enhancement §10–§11, Tests 12–15, BUG-067)
    const debugToken = invite.debug_token;
    if (cfg.isLoopback) {
      expect(debugToken, "Loopback OC invite must return debug_token").toBeTruthy();
    }
    if (!debugToken) {
      expect(cfg.isLoopback).toBe(false);
      testInfo.annotations.push({
        type: "prod-debug-token-withheld",
        description:
          "Verified BUG-045 Draft Invoice Edit + post-issue 409 lock; production correctly withheld portal debug_token.",
      });
      return;
    }

    // Separate OC Portal context to submit OC invoices through real portal UI
    ocContext = await browser.newContext({
      viewport: DESKTOP,
      extraHTTPHeaders: localTransportHeaders(cfg.webBase),
    });
    const ocPage = await ocContext.newPage();
    await ocPage.goto(`${cfg.webBase}/portal/verify?token=${encodeURIComponent(debugToken)}`);
    await ocPage.waitForURL(/\/portal\/oc(?:[/?]|$)/, { timeout: 30_000 });
    await ocPage.goto(`${cfg.webBase}/portal/oc/matters/${matter.id}`);

    // Test 12: Submit ₹20,000 (2,000,000 minor) OC invoice linked to assigned task
    await ocPage.getByRole("tab", { name: /Invoices/i }).click();
    await ocPage.getByTestId("portal-oc-invoice-number").fill(`OC-${shortTag}-01`);
    await ocPage.getByTestId("portal-oc-invoice-amount").fill("2000000");
    await ocPage.getByTestId("portal-oc-invoice-description").fill("Statement of Claim & Memorial");
    if (taskId) {
      await ocPage.getByTestId(`portal-oc-invoice-task-${taskId}`).check();
    }

    const ocInv1Promise = ocPage.waitForResponse(
      (r) =>
        r.url().includes(`/api/portal/oc/matters/${matter.id}/invoices`) &&
        r.request().method() === "POST",
    );
    await ocPage.getByTestId("portal-oc-invoice-submit").click();
    const ocInv1 = /** @type {{ id: string; status: string }} */ (
      await readJson(await ocInv1Promise, "Submit ₹20,000 OC invoice", [201])
    );
    expect(ocInv1.status).toBe("needs_review");

    // Verify Pending Claims += ₹20,000 while Approved Spend / Paid / Outstanding stay UNCHANGED!
    const wsPending = await fetchOcWorkspaceApi(request, cfg, owner.headers);
    expect(Number(wsPending.summary.pending_claims_minor)).toBe(basePendingClaims + 2_000_000);
    expect(Number(wsPending.summary.approved_spend_minor)).toBe(baseApprovedSpend);
    expect(Number(wsPending.summary.total_paid_minor)).toBe(basePaid);
    expect(Number(wsPending.summary.outstanding_minor)).toBe(baseOutstanding);

    // Test 13 & BUG-067: Firm Approves & Issues OC invoice -> ISSUED, Paid=0, Approved Spend += ₹20,000
    await page.reload();
    await expect(page.getByTestId(`invoice-oc-issue-${ocInv1.id}`)).toBeVisible();
    await expect(page.getByText("Arbitration Memorial")).toBeVisible();

    const issueOcPromise = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === `/api/matters/${matter.id}/invoices/${ocInv1.id}/issue-oc` &&
        r.request().method() === "POST",
    );
    await page.getByTestId(`invoice-oc-issue-${ocInv1.id}`).click();
    const issuedOc = /** @type {{ status: string; amount_received_minor: number; balance_due_minor: number }} */ (
      await readJson(await issueOcPromise, "Approve & Issue OC invoice", [200])
    );
    expect(issuedOc.status).toBe("issued");
    expect(issuedOc.amount_received_minor).toBe(0);
    expect(issuedOc.balance_due_minor).toBe(2_000_000);

    // Verify PDF download endpoint returns valid PDF bytes
    const pdfResp = await request.get(
      `${cfg.apiBase}/api/matters/${matter.id}/invoices/${ocInv1.id}/download`,
      { headers: owner.headers },
    );
    expect(pdfResp.status(), "Issued OC invoice PDF download must return 200").toBe(200);
    expect((await pdfResp.body()).subarray(0, 5).toString("utf8")).toBe("%PDF-");

    const wsIssued = await fetchOcWorkspaceApi(request, cfg, owner.headers);
    expect(Number(wsIssued.summary.pending_claims_minor)).toBe(basePendingClaims);
    expect(Number(wsIssued.summary.approved_spend_minor)).toBe(baseApprovedSpend + 2_000_000);
    expect(Number(wsIssued.summary.total_paid_minor)).toBe(basePaid);
    expect(Number(wsIssued.summary.outstanding_minor)).toBe(baseOutstanding + 2_000_000);

    // Test 14: Overpayment guard + Partial ₹12,000 + Final ₹8,000 payments
    await page.getByTestId(`invoice-record-payment-${ocInv1.id}`).click();
    const payDialog = page.getByTestId("record-payment-dialog");
    await expect(payDialog).toBeVisible();

    // Overpayment guard (₹25,000 > ₹20,000 balance)
    await payDialog.getByTestId("record-payment-amount").fill("25000");
    await expect(payDialog.getByTestId("record-payment-overpay-error")).toBeVisible();
    await expect(payDialog.getByTestId("record-payment-submit")).toBeDisabled();

    const apiOverpay = await request.post(
      `${cfg.apiBase}/api/matters/${matter.id}/invoices/${ocInv1.id}/payments`,
      {
        headers: owner.headers,
        data: {
          amount_minor: 2_500_000,
          paid_on: isoDateOffset(0),
          payment_mode: "NEFT",
          payment_reference: "UTR-OVERPAY",
        },
      },
    );
    expect(apiOverpay.status(), "API must block overpayment with 422").toBe(422);

    // Partial payment: ₹12,000
    await payDialog.getByTestId("record-payment-amount").fill("12000");
    await payDialog.getByTestId("record-payment-mode").selectOption("NEFT");
    await payDialog.getByTestId("record-payment-reference").fill(`UTR-P1-${shortTag}`);

    const pay1Promise = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === `/api/matters/${matter.id}/invoices/${ocInv1.id}/payments` &&
        r.request().method() === "POST",
    );
    await payDialog.getByTestId("record-payment-submit").click();
    const pay1 = /** @type {{ status: string; amount_received_minor: number; balance_due_minor: number }} */ (
      await readJson(await pay1Promise, "Record ₹12,000 partial payment", [201])
    );
    expect(pay1.status).toBe("partially_paid");
    expect(pay1.amount_received_minor).toBe(1_200_000);
    expect(pay1.balance_due_minor).toBe(800_000);

    const wsPartial = await fetchOcWorkspaceApi(request, cfg, owner.headers);
    expect(Number(wsPartial.summary.approved_spend_minor)).toBe(baseApprovedSpend + 2_000_000);
    expect(Number(wsPartial.summary.total_paid_minor)).toBe(basePaid + 1_200_000);
    expect(Number(wsPartial.summary.outstanding_minor)).toBe(baseOutstanding + 800_000);

    // Final payment: ₹8,000
    await page.getByTestId(`invoice-record-payment-${ocInv1.id}`).click();
    const payDialog2 = page.getByTestId("record-payment-dialog");
    await expect(payDialog2.getByTestId("record-payment-amount")).toHaveValue("8000");
    await payDialog2.getByTestId("record-payment-mode").selectOption("RTGS");
    await payDialog2.getByTestId("record-payment-reference").fill(`UTR-P2-${shortTag}`);

    const pay2Promise = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === `/api/matters/${matter.id}/invoices/${ocInv1.id}/payments` &&
        r.request().method() === "POST",
    );
    await payDialog2.getByTestId("record-payment-submit").click();
    const pay2 = /** @type {{ status: string; amount_received_minor: number; balance_due_minor: number }} */ (
      await readJson(await pay2Promise, "Record ₹8,000 final payment", [201])
    );
    expect(pay2.status).toBe("paid");
    expect(pay2.amount_received_minor).toBe(2_000_000);
    expect(pay2.balance_due_minor).toBe(0);
    await expect(page.getByTestId(`invoice-record-payment-${ocInv1.id}`)).toHaveCount(0);

    const wsPaid = await fetchOcWorkspaceApi(request, cfg, owner.headers);
    expect(Number(wsPaid.summary.approved_spend_minor)).toBe(baseApprovedSpend + 2_000_000);
    expect(Number(wsPaid.summary.total_paid_minor)).toBe(basePaid + 2_000_000);
    expect(Number(wsPaid.summary.outstanding_minor)).toBe(baseOutstanding);

    // Test 15: Submit 2nd OC invoice (₹10,000) -> Reject -> Revise (₹15,000, -R1, zero double-count) -> Issue
    await ocPage.getByTestId("portal-oc-invoice-number").fill(`OC-${shortTag}-02`);
    await ocPage.getByTestId("portal-oc-invoice-amount").fill("1000000");
    await ocPage.getByTestId("portal-oc-invoice-description").fill("Disputed travel claim");
    const ocInv2Promise = ocPage.waitForResponse(
      (r) =>
        r.url().includes(`/api/portal/oc/matters/${matter.id}/invoices`) &&
        r.request().method() === "POST",
    );
    await ocPage.getByTestId("portal-oc-invoice-submit").click();
    const ocInv2 = /** @type {{ id: string }} */ (
      await readJson(await ocInv2Promise, "Submit 2nd OC invoice for Reject/Revise", [201])
    );

    await page.reload();
    await page.getByTestId(`invoice-oc-reject-${ocInv2.id}`).click();
    const rejectDialog = page.getByTestId("invoice-oc-reject-dialog");
    await expect(rejectDialog).toBeVisible();
    await expect(rejectDialog.getByTestId("invoice-oc-reject-dialog-confirm")).toBeDisabled();
    await rejectDialog
      .getByTestId("invoice-reject-reason-input")
      .fill("Travel expense was not pre-approved.");
    const rejectPromise = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === `/api/matters/${matter.id}/invoices/${ocInv2.id}/reject` &&
        r.request().method() === "POST",
    );
    await rejectDialog.getByTestId("invoice-oc-reject-dialog-confirm").click();
    await readJson(await rejectPromise, "Reject 2nd OC invoice", [200]);

    const wsAfterReject = await fetchOcWorkspaceApi(request, cfg, owner.headers);
    expect(Number(wsAfterReject.summary.pending_claims_minor)).toBe(basePendingClaims);
    expect(Number(wsAfterReject.summary.approved_spend_minor)).toBe(baseApprovedSpend + 2_000_000);

    // Revise rejected invoice -> fresh -R1 number, original marked Superseded, zero double-counting
    await page.getByTestId(`invoice-revise-${ocInv2.id}`).click();
    const reviseDialog = page.getByTestId("revise-invoice-dialog");
    await expect(reviseDialog).toBeVisible();
    await reviseDialog.getByTestId("revise-invoice-description").fill("Adjusted hearing fee");
    await reviseDialog.getByTestId("revise-invoice-amount").fill("15000");

    const revisePromise = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === `/api/matters/${matter.id}/invoices/${ocInv2.id}/revise` &&
        r.request().method() === "POST",
    );
    await reviseDialog.getByTestId("revise-invoice-submit").click();
    const revisedInv = /** @type {{ id: string; invoice_number: string; supersedes_invoice_id: string }} */ (
      await readJson(await revisePromise, "Create revised OC invoice", [201])
    );
    expect(revisedInv.id).not.toBe(ocInv2.id);
    expect(revisedInv.invoice_number).toBe(`OC-${shortTag}-02-R1`);
    expect(revisedInv.supersedes_invoice_id).toBe(ocInv2.id);

    const wsRevised = await fetchOcWorkspaceApi(request, cfg, owner.headers);
    expect(Number(wsRevised.summary.pending_claims_minor)).toBe(basePendingClaims + 1_500_000);
    expect(Number(wsRevised.summary.approved_spend_minor)).toBe(baseApprovedSpend + 2_000_000);

    // Issue revised invoice -> Approved Spend = +₹35,000, Outstanding = +₹15,000
    const issueRevPromise = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === `/api/matters/${matter.id}/invoices/${revisedInv.id}/issue-oc` &&
        r.request().method() === "POST",
    );
    await page.getByTestId(`invoice-oc-issue-${revisedInv.id}`).click();
    await readJson(await issueRevPromise, "Issue revised OC invoice", [200]);

    const wsRevIssued = await fetchOcWorkspaceApi(request, cfg, owner.headers);
    expect(Number(wsRevIssued.summary.pending_claims_minor)).toBe(basePendingClaims);
    expect(Number(wsRevIssued.summary.approved_spend_minor)).toBe(baseApprovedSpend + 3_500_000);
    expect(Number(wsRevIssued.summary.total_paid_minor)).toBe(basePaid + 2_000_000);
    expect(Number(wsRevIssued.summary.outstanding_minor)).toBe(baseOutstanding + 1_500_000);

    // Submit 3rd OC invoice (₹5,000) -> Void via ConfirmDialog -> excluded from all totals
    await ocPage.getByTestId("portal-oc-invoice-number").fill(`OC-${shortTag}-03`);
    await ocPage.getByTestId("portal-oc-invoice-amount").fill("500000");
    await ocPage.getByTestId("portal-oc-invoice-description").fill("Duplicate submission to void");
    const ocInv3Promise = ocPage.waitForResponse(
      (r) =>
        r.url().includes(`/api/portal/oc/matters/${matter.id}/invoices`) &&
        r.request().method() === "POST",
    );
    await ocPage.getByTestId("portal-oc-invoice-submit").click();
    const ocInv3 = /** @type {{ id: string }} */ (
      await readJson(await ocInv3Promise, "Submit 3rd OC invoice for Void", [201])
    );

    await page.reload();
    await page.getByTestId(`invoice-oc-void-${ocInv3.id}`).click();
    const voidDialog = page.getByTestId("invoice-oc-void-dialog");
    await expect(voidDialog).toBeVisible();
    const voidPromise = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === `/api/matters/${matter.id}/invoices/${ocInv3.id}/void-oc` &&
        r.request().method() === "POST",
    );
    await voidDialog.getByTestId("invoice-oc-void-dialog-confirm").click();
    await readJson(await voidPromise, "Void 3rd OC invoice", [200]);

    const wsAfterVoid = await fetchOcWorkspaceApi(request, cfg, owner.headers);
    expect(Number(wsAfterVoid.summary.pending_claims_minor)).toBe(basePendingClaims);
    expect(Number(wsAfterVoid.summary.approved_spend_minor)).toBe(baseApprovedSpend + 3_500_000);
  } finally {
    await runCleanup([
      async () => {
        if (ocContext) await ocContext.close();
      },
      async () => {
        if (grantId) {
          await request.post(`${cfg.apiBase}/api/admin/portal/matter-grants/${grantId}/revoke`, {
            headers: owner.headers,
            data: { reason: "E2E invoice cleanup." },
          });
        }
      },
      async () => {
        if (counselProfileId) {
          await request.patch(`${cfg.apiBase}/api/outside-counsel/profiles/${counselProfileId}`, {
            headers: owner.headers,
            data: { panel_status: "inactive" },
          });
        }
      },
      async () => {
        if (matterId) {
          await disposeMatter(request, cfg.apiBase, owner.headers, matterId, "E2E OC invoice cleanup.");
        }
      },
    ]);
  }
}

// ============================================================================
// TEST 4 — Team Management Validations, 6 Tabs, Bulk Assign, MatterTeamPicker
//          Immediate Update & Employee Directory Teams View [mobile]
// ============================================================================

/**
 * @param {Pick<TestFixtures, "page" | "request">} fixtures
 * @param {TestInfo} testInfo
 */
async function teamCreateDetailsBulkAssignPickerAndDirectory({ page, request }, testInfo) {
  test.setTimeout(240_000);
  const cfg = await readEnvConfig(request);
  const nonce = shortNonce();
  const slugNonce = nonce.toLowerCase();
  const owner = await loginApi(request, cfg, cfg.email, cfg.password);
  const teamName = `QA Litigation Team ${nonce}`;
  const teamSlug = `qa-lit-${slugNonce}`;

  /** @type {string | null} */
  let teamId = null;
  /** @type {string | null} */
  let matterAId = null;
  /** @type {string | null} */
  let matterBId = null;

  try {
    const matterA = await createMatterApi(request, cfg, owner.headers, {
      code: `QA-TMA-${nonce.toUpperCase()}`,
      title: `QA Team Bulk Matter Alpha ${nonce}`,
      caseNumber: `CS(COMM) 901/${nonce}`,
    });
    matterAId = matterA.id;
    const matterB = await createMatterApi(request, cfg, owner.headers, {
      code: `QA-TMB-${nonce.toUpperCase()}`,
      title: `QA Team Bulk Matter Beta ${nonce}`,
      caseNumber: `CS(COMM) 902/${nonce}`,
    });
    matterBId = matterB.id;

    await signInUi(page, cfg, cfg.email, cfg.password, DESKTOP);
    await page.goto(`${cfg.webBase}/app/admin/teams`);

    // 1. BUG-098: Create Team Name / Slug / Duplicate validations
    await page.getByTestId("new-team-trigger").first().click();
    const createDialog = page.getByRole("dialog", { name: "Create a team" });
    await expect(createDialog).toBeVisible();

    // Invalid numeric-only name + invalid uppercase/space slug
    await createDialog.locator("#team-name").fill("12345");
    await createDialog.locator("#team-slug").fill("QA Team!");
    await createDialog.getByTestId("new-team-submit").click();
    await expect(
      createDialog.getByRole("alert").filter({ hasText: /Team name must contain letters/i }),
    ).toBeVisible();
    await expect(
      createDialog.getByRole("alert").filter({ hasText: /lowercase letters, digits, and single hyphens/i }),
    ).toBeVisible();

    // Consecutive hyphens in slug rejected
    await createDialog.locator("#team-name").fill(teamName);
    await createDialog.locator("#team-slug").fill("qa--invalid");
    await createDialog.getByTestId("new-team-submit").click();
    await expect(
      createDialog.getByRole("alert").filter({ hasText: /consecutive hyphens/i }),
    ).toBeVisible();

    // Valid Team creation with Department, Practice area & Primary Team Leader
    await createDialog.locator("#team-name").fill(teamName);
    await createDialog.locator("#team-slug").fill(teamSlug);
    await createDialog.getByTestId("team-department-input").fill("Dispute Resolution");
    await createDialog.getByTestId("team-practice-area-input").fill("Commercial Litigation");
    await createDialog.locator("#team-description").fill("Bugs (6) E2E team validation.");
    await expect(createDialog.getByTestId("team-initial-leader-select")).toBeVisible();
    await createDialog.getByTestId("team-initial-leader-select").selectOption(owner.membershipId);

    const createTeamPromise = page.waitForResponse(
      (r) => new URL(r.url()).pathname === "/api/teams/" && r.request().method() === "POST",
    );
    await createDialog.getByTestId("new-team-submit").click();
    const createdTeam = /** @type {{ id: string; slug: string }} */ (
      await readJson(await createTeamPromise, "Create valid team", [201])
    );
    teamId = createdTeam.id;
    await expect(createDialog).toBeHidden();

    // Duplicate case-insensitive Name (409) & Duplicate Slug (409) inline errors
    await page.getByTestId("new-team-trigger").first().click();
    const dupDialog = page.getByRole("dialog", { name: "Create a team" });
    await expect(dupDialog).toBeVisible();

    await dupDialog.locator("#team-name").fill(teamName.toLowerCase());
    await dupDialog.locator("#team-slug").fill(`qa-other-${slugNonce}`);
    const dupNamePromise = page.waitForResponse(
      (r) => new URL(r.url()).pathname === "/api/teams/" && r.request().method() === "POST",
    );
    await dupDialog.getByTestId("new-team-submit").click();
    expect((await dupNamePromise).status(), "Case-insensitive duplicate team name must return 409").toBe(409);
    await expect(dupDialog.getByRole("alert").first()).toBeVisible();

    await dupDialog.locator("#team-name").fill(`QA Distinct Team ${nonce}`);
    await dupDialog.locator("#team-slug").fill(teamSlug);
    const dupSlugPromise = page.waitForResponse(
      (r) => new URL(r.url()).pathname === "/api/teams/" && r.request().method() === "POST",
    );
    await dupDialog.getByTestId("new-team-submit").click();
    expect((await dupSlugPromise).status(), "Duplicate team slug must return 409").toBe(409);
    await expect(dupDialog.getByRole("alert").first()).toBeVisible();
    await dupDialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(dupDialog).toBeHidden();

    // 2. Bulk Assign Matters (Matters A & B with Edit access)
    await page.getByTestId("teams-search").fill(teamSlug);
    await expect(page.getByTestId(`team-card-${teamSlug}`)).toBeVisible();
    await page.getByTestId(`team-assign-matters-${teamSlug}`).click();

    const assignDialog = page.getByRole("dialog", { name: `Assign matters to ${teamName}` });
    await expect(assignDialog).toBeVisible();
    await assignDialog.getByTestId("assign-matters-search").fill(nonce.toUpperCase());
    await expect(assignDialog.getByTestId(`assign-matter-option-${matterA.id}`)).toBeVisible({
      timeout: 15_000,
    });
    await expect(assignDialog.getByTestId(`assign-matter-option-${matterB.id}`)).toBeVisible({
      timeout: 15_000,
    });
    await assignDialog.getByTestId(`assign-matter-option-${matterA.id}`).locator('input[type="checkbox"]').check();
    await assignDialog.getByTestId(`assign-matter-option-${matterB.id}`).locator('input[type="checkbox"]').check();
    await assignDialog.getByTestId("assign-matters-level").selectOption("edit");

    const bulkAssignPromise = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === `/api/teams/${teamId}/matters/bulk` &&
        r.request().method() === "POST",
    );
    await assignDialog.getByTestId("assign-matters-submit").click();
    const bulkResult = /** @type {{ assigned_count: number; access_level: string }} */ (
      await readJson(await bulkAssignPromise, "Bulk assign 2 matters to team", [200])
    );
    expect(bulkResult.assigned_count).toBe(2);
    expect(bulkResult.access_level).toBe("edit");
    await expect(assignDialog).toBeHidden();
    await expect(page.getByTestId(`team-matters-count-${teamSlug}`)).toContainText("2");

    // 3. Team Details Dialog — all 6 tabs
    await page.getByTestId(`team-view-${teamSlug}`).click();
    const detailsDialog = page.getByTestId("team-details-dialog");
    await expect(detailsDialog).toBeVisible();

    // Tab 1: Overview
    await expect(detailsDialog.getByTestId("team-panel-overview")).toContainText("Dispute Resolution");
    await expect(detailsDialog.getByTestId("team-panel-overview")).toContainText("Commercial Litigation");

    // Tab 2: Team leader
    await detailsDialog.getByTestId("team-tab-leader").click();
    await expect(detailsDialog.getByTestId("team-panel-leader")).toContainText(owner.fullName);
    await expect(detailsDialog.getByTestId("replace-team-leader-select")).toBeVisible();

    // Tab 3: Members
    await detailsDialog.getByTestId("team-tab-members").click();
    await expect(detailsDialog.getByTestId("team-panel-members")).toContainText(owner.fullName);
    await expect(detailsDialog.getByTestId("team-panel-members")).toContainText("Team Leader");

    // Tab 4: Assigned matters + inline access level update
    await detailsDialog.getByTestId("team-tab-matters").click();
    await expect(detailsDialog.getByTestId(`team-assigned-matter-${matterA.id}`)).toBeVisible();
    await expect(detailsDialog.getByTestId(`team-assigned-matter-${matterB.id}`)).toBeVisible();
    const levelSelect = detailsDialog.getByTestId(`team-matter-level-${matterA.id}`);
    await expect(levelSelect).toHaveValue("edit");
    const upgradePromise = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === `/api/teams/${teamId}/matters/${matterA.id}` &&
        r.request().method() === "PATCH",
    );
    await levelSelect.selectOption("manage");
    await readJson(await upgradePromise, "Upgrade Matter A access to Manage", [200]);

    // Tab 5: Permissions
    await detailsDialog.getByTestId("team-tab-permissions").click();
    await expect(detailsDialog.getByTestId("team-panel-permissions")).toContainText("Workspace Owner");
    await expect(detailsDialog.getByTestId("team-panel-permissions")).toContainText("Manage: 1");

    // Tab 6: Activity history
    await detailsDialog.getByTestId("team-tab-activity").click();
    await expect(detailsDialog.getByTestId("team-panel-activity")).toBeVisible();
    await expect(detailsDialog.getByTestId("team-panel-activity")).toContainText(owner.fullName);
    await page.keyboard.press("Escape");
    await expect(detailsDialog).toBeHidden();

    // 4. BUG-097: MatterTeamPicker immediate update WITHOUT page refresh
    await page.goto(`${cfg.webBase}/app/matters/${matterA.id}`);
    const pickerTrigger = page.getByTestId("matter-team-picker-trigger");
    await expect(pickerTrigger).toBeVisible({ timeout: 20_000 });
    await expect(pickerTrigger).toContainText("Unassigned");

    await pickerTrigger.click();
    const patchTeamPromise = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === `/api/matters/${matterA.id}` &&
        r.request().method() === "PATCH",
    );
    await page.getByRole("option", { name: teamName, exact: true }).click();
    await readJson(await patchTeamPromise, "Assign primary team via MatterTeamPicker", [200]);

    // Must reflect immediately WITHOUT reloading the page!
    await expect(pickerTrigger).toContainText(teamName);

    // Persists across reload
    await page.reload();
    await expect(page.getByTestId("matter-team-picker-trigger")).toContainText(teamName);

    // Shared teams dialog shows the team grant as well
    await page.getByTestId("matter-shared-teams-trigger").click();
    await expect(page.getByTestId(`shared-team-row-${teamId}`)).toContainText(teamName);
    await page.keyboard.press("Escape");

    // Clear back to Unassigned immediately without refresh
    await page.getByTestId("matter-team-picker-trigger").click();
    const clearTeamPromise = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === `/api/matters/${matterA.id}` &&
        r.request().method() === "PATCH",
    );
    await page.getByRole("option", { name: "Unassigned", exact: true }).click();
    await readJson(await clearTeamPromise, "Clear primary team via MatterTeamPicker", [200]);
    await expect(page.getByTestId("matter-team-picker-trigger")).toContainText("Unassigned");

    // 5. Team Management §8: Employee directory Teams column & Edit Employee Teams/Access panel
    await page.goto(`${cfg.webBase}/app/admin/employees`);
    await page.getByTestId("employee-search").fill(owner.email);
    await expect(page.getByTestId(`employee-teams-${owner.email}`)).toContainText(
      `${teamName} (Leader)`,
      { timeout: 15_000 },
    );

    await page.getByTestId(`employee-edit-${owner.email}`).click();
    await expect(page.getByTestId("employee-dialog-teams")).toContainText(`${teamName} (Team Leader)`);
    await page.keyboard.press("Escape");

    // Also verify team-derived matter access source badge in EmployeeMatterAccessPanel for a non-owner member when present
    const membersListResp = await request.get(`${cfg.apiBase}/api/admin/employees?limit=50`, {
      headers: owner.headers,
    });
    if (membersListResp.status() === 200) {
      const empBody = /** @type {{ employees?: Array<{ membership_id: string; email: string; role: string; status: string }> }} */ (
        await membersListResp.json()
      );
      const nonOwner = (empBody.employees || []).find(
        (e) => e.role !== "owner" && e.status === "active" && e.email !== owner.email,
      );
      if (nonOwner) {
        const addMemberResp = await request.post(`${cfg.apiBase}/api/teams/${teamId}/members`, {
          headers: owner.headers,
          data: { membership_id: nonOwner.membership_id, is_lead: false },
        });
        if (addMemberResp.status() === 200 || addMemberResp.status() === 201) {
          await page.getByTestId("employee-search").fill(nonOwner.email);
          await expect(page.getByTestId(`employee-teams-${nonOwner.email}`)).toContainText(teamName, {
            timeout: 15_000,
          });
          await page.getByTestId(`employee-edit-${nonOwner.email}`).click();
          await expect(page.getByTestId("employee-dialog-teams")).toContainText(teamName);
          await expect(
            page.getByTestId(`employee-matter-team-source-${matterA.id}-${teamId}`),
          ).toBeVisible({ timeout: 15_000 });
          await page.keyboard.press("Escape");
          await page.getByTestId("employee-search").fill(owner.email);
        }
      }
    }

    // 6. Mobile viewport verification (393x851)
    await page.setViewportSize(MOBILE);
    await expectNoHorizontalOverflow(page, "Employee directory mobile view");
    await expect(page.getByTestId(`employee-teams-${owner.email}`)).toContainText(teamName);

    await page.goto(`${cfg.webBase}/app/admin/teams`);
    await page.getByTestId("teams-search").fill(teamSlug);
    await expect(page.getByTestId(`team-card-${teamSlug}`)).toBeVisible();
    await expectNoHorizontalOverflow(page, "Teams admin mobile view");

    await page.getByTestId(`team-view-${teamSlug}`).click();
    await expect(page.getByTestId("team-details-dialog")).toBeVisible();
    await expectNoHorizontalOverflow(page, "Team details mobile dialog");
    await page.keyboard.press("Escape");

    testInfo.annotations.push({
      type: "bugs6-teams-core",
      description: `Verified BUG-097/098, 6-tab Team Details, Bulk Assign, MatterTeamPicker & Employee Directory mobile/desktop for ${teamSlug}`,
    });
  } finally {
    await runCleanup([
      async () => {
        if (teamId) await cleanupTeamApi(request, cfg, owner.headers, teamId);
      },
      async () => {
        if (matterAId) {
          await disposeMatter(request, cfg.apiBase, owner.headers, matterAId, "E2E Teams cleanup A.");
        }
      },
      async () => {
        if (matterBId) {
          await disposeMatter(request, cfg.apiBase, owner.headers, matterBId, "E2E Teams cleanup B.");
        }
      },
    ]);
  }
}

// ============================================================================
// TEST 5 — Delegated Team Leader Controls, Privilege Boundaries, Automatic
//          Matter Inheritance & Safe Removal Preserving Direct/Other-Team Access
// ============================================================================

/**
 * Resolve a secondary non-owner employee account:
 * 1) Explicit env override if configured
 * 2) Seeded local/QA account (`lead@testfirm.com` / `member1@testfirm.com` with `cfg.password`)
 * 3) On loopback only, create a synthetic employee via `POST /api/companies/current/users`
 *
 * @param {APIRequestContext} request
 * @param {EnvConfig} cfg
 * @param {Record<string, string>} ownerHeaders
 * @param {{ envEmailKey: string; envPasswordKey: string; defaultSeededEmail: string; fallbackPrefix: string; fallbackName: string }} spec
 * @returns {Promise<AuthenticatedActor | null>}
 */
async function resolveSecondaryEmployee(request, cfg, ownerHeaders, spec) {
  const transport = localTransportHeaders(cfg.apiBase);
  /** @type {Array<{ email: string; password: string }>} */
  const candidates = [];
  const envEmail = process.env[spec.envEmailKey]?.trim();
  const envPass = process.env[spec.envPasswordKey]?.trim();
  if (envEmail && envPass) {
    candidates.push({ email: envEmail, password: envPass });
  }
  candidates.push({ email: spec.defaultSeededEmail, password: cfg.password });

  for (const candidate of candidates) {
    if (candidate.email.toLowerCase() === cfg.email.toLowerCase()) continue;
    const resp = await request.post(`${cfg.apiBase}/api/auth/login`, {
      headers: transport,
      data: {
        company_slug: cfg.slug,
        email: candidate.email,
        password: candidate.password,
      },
    });
    if (resp.status() === 200) {
      const body = /** @type {{ access_token: string; user: { full_name: string; email: string }; membership: { id: string } }} */ (
        await resp.json()
      );
      return {
        email: body.user.email,
        password: candidate.password,
        fullName: body.user.full_name,
        membershipId: body.membership.id,
        token: body.access_token,
        headers: { ...transport, Authorization: `Bearer ${body.access_token}` },
        createdByTest: false,
      };
    }
  }

  if (!cfg.isLoopback) {
    return null;
  }

  const nonce = shortNonce();
  const syntheticEmail = `${spec.fallbackPrefix}-${nonce}@testfirm.example`;
  const syntheticPassword = `TeamQa!${randomUUID().slice(0, 10)}9`;
  const createResp = await request.post(`${cfg.apiBase}/api/companies/current/users`, {
    headers: ownerHeaders,
    data: {
      full_name: `${spec.fallbackName} ${nonce}`,
      email: syntheticEmail,
      password: syntheticPassword,
      role: "member",
    },
  });
  await readJson(createResp, `Create local synthetic employee ${syntheticEmail}`, [200, 201]);
  const actor = await loginApi(request, cfg, syntheticEmail, syntheticPassword);
  actor.createdByTest = true;
  return actor;
}

/**
 * @param {Pick<TestFixtures, "page" | "browser" | "request">} fixtures
 * @param {TestInfo} testInfo
 */
async function teamLeaderDelegationInheritanceAndSafeRemoval({ page, browser, request }, testInfo) {
  test.setTimeout(300_000);
  const cfg = await readEnvConfig(request);
  const nonce = shortNonce();
  const slugNonce = nonce.toLowerCase();
  const owner = await loginApi(request, cfg, cfg.email, cfg.password);

  const researchName = `QA Research Team ${nonce}`;
  const researchSlug = `qa-res-${slugNonce}`;
  const litigationName = `QA Litigation Team ${nonce}`;
  const litigationSlug = `qa-lit2-${slugNonce}`;

  /** @type {BrowserContext | null} */
  let leaderContext = null;
  /** @type {BrowserContext | null} */
  let memberContext = null;
  /** @type {string | null} */
  let researchTeamId = null;
  /** @type {string | null} */
  let litigationTeamId = null;
  /** @type {string | null} */
  let matterAId = null;
  /** @type {string | null} */
  let matterBId = null;
  /** @type {string | null} */
  let matterCId = null;
  /** @type {AuthenticatedActor | null} */
  let leader = null;
  /** @type {AuthenticatedActor | null} */
  let member1 = null;

  try {
    leader = await resolveSecondaryEmployee(request, cfg, owner.headers, {
      envEmailKey: "CASEOPS_TEAM_LEADER_EMAIL",
      envPasswordKey: "CASEOPS_TEAM_LEADER_PASSWORD",
      defaultSeededEmail: "lead@testfirm.com",
      fallbackPrefix: "qa-lead",
      fallbackName: "QA Team Lead",
    });
    member1 = await resolveSecondaryEmployee(request, cfg, owner.headers, {
      envEmailKey: "CASEOPS_TEAM_MEMBER_EMAIL",
      envPasswordKey: "CASEOPS_TEAM_MEMBER_PASSWORD",
      defaultSeededEmail: "member1@testfirm.com",
      fallbackPrefix: "qa-member",
      fallbackName: "QA Team Member",
    });

    if (cfg.isLoopback) {
      expect(leader, "Loopback run must resolve or provision a Team Leader account").toBeTruthy();
      expect(member1, "Loopback run must resolve or provision a Team Member account").toBeTruthy();
    }

    // Create 3 restricted matters:
    // - Matter A: Research Team (View) + Direct Grant (Edit) for member1
    // - Matter B: Research Team ONLY (View) -> tests inheritance on add & revocation on removal
    // - Matter C: Research Team (View) + Litigation Team (Manage) -> tests preservation via other team
    const matterA = await createMatterApi(request, cfg, owner.headers, {
      code: `QA-INHA-${nonce.toUpperCase()}`,
      title: `QA Inheritance Direct Matter A ${nonce}`,
      restricted: true,
    });
    matterAId = matterA.id;
    const matterB = await createMatterApi(request, cfg, owner.headers, {
      code: `QA-INHB-${nonce.toUpperCase()}`,
      title: `QA Inheritance Team-Only Matter B ${nonce}`,
      restricted: true,
    });
    matterBId = matterB.id;
    const matterC = await createMatterApi(request, cfg, owner.headers, {
      code: `QA-INHC-${nonce.toUpperCase()}`,
      title: `QA Inheritance Multi-Team Matter C ${nonce}`,
      restricted: true,
    });
    matterCId = matterC.id;

    // Graceful non-loopback prod fallback when secondary credentials aren't provisioned:
    // assert real Owner-side delegation & multi-team grant mechanics without skipping silently!
    if (!leader || !member1) {
      expect(cfg.isLoopback).toBe(false);
      const t1 = /** @type {{ id: string }} */ (
        await readJson(
          await request.post(`${cfg.apiBase}/api/teams/`, {
            headers: owner.headers,
            data: {
              name: researchName,
              slug: researchSlug,
              leader_membership_id: owner.membershipId,
            },
          }),
          "Create Research Team on owner-only prod tenant",
          [201],
        )
      );
      researchTeamId = t1.id;
      const t2 = /** @type {{ id: string }} */ (
        await readJson(
          await request.post(`${cfg.apiBase}/api/teams/`, {
            headers: owner.headers,
            data: { name: litigationName, slug: litigationSlug },
          }),
          "Create Litigation Team on owner-only prod tenant",
          [201],
        )
      );
      litigationTeamId = t2.id;

      await readJson(
        await request.post(`${cfg.apiBase}/api/teams/${researchTeamId}/matters/bulk`, {
          headers: owner.headers,
          data: { matter_ids: [matterA.id, matterB.id, matterC.id], access_level: "view" },
        }),
        "Bulk assign 3 restricted matters to Research Team",
        [200],
      );
      await readJson(
        await request.post(`${cfg.apiBase}/api/teams/${litigationTeamId}/matters/bulk`, {
          headers: owner.headers,
          data: { matter_ids: [matterC.id], access_level: "manage" },
        }),
        "Grant Litigation Team Manage access on Matter C",
        [200],
      );

      const sharedC = /** @type {{ grants: Array<{ team_name: string; access_level: string }> }} */ (
        await readJson(
          await request.get(`${cfg.apiBase}/api/teams/matters/${matterC.id}/grants`, {
            headers: owner.headers,
          }),
          "Verify Matter C multi-team grants",
          [200],
        )
      );
      expect(sharedC.grants).toHaveLength(2);
      const detail = /** @type {{ permissions: { can_manage_members: boolean }; activity: Array<{ action: string }> }} */ (
        await readJson(
          await request.get(`${cfg.apiBase}/api/teams/${researchTeamId}/detail`, {
            headers: owner.headers,
          }),
          "Verify Team Detail permissions & activity log",
          [200],
        )
      );
      expect(detail.permissions.can_manage_members).toBe(true);
      expect(detail.activity.some((a) => a.action === "team.matters_assigned")).toBe(true);

      await signInUi(page, cfg, cfg.email, cfg.password, DESKTOP);
      await page.goto(`${cfg.webBase}/app/admin/teams`);
      await page.getByTestId("teams-search").fill(researchSlug);
      await expect(page.getByTestId(`team-card-${researchSlug}`)).toBeVisible();
      testInfo.annotations.push({
        type: "prod-owner-only-verification",
        description:
          "Secondary multi-user accounts not configured in prod; verified multi-team bulk grants, permissions, and activity audit via owner session.",
      });
      return;
    }

    // Create Research Team (leader = Team Leader) & Litigation Team (member1 already belongs here)
    const researchTeam = /** @type {{ id: string; leader_membership_id: string }} */ (
      await readJson(
        await request.post(`${cfg.apiBase}/api/teams/`, {
          headers: owner.headers,
          data: {
            name: researchName,
            slug: researchSlug,
            department: "Advisory",
            practice_area: "Research",
            leader_membership_id: leader.membershipId,
          },
        }),
        "Create Research Team with appointed Team Leader",
        [201],
      )
    );
    researchTeamId = researchTeam.id;
    expect(researchTeam.leader_membership_id).toBe(leader.membershipId);

    const litigationTeam = /** @type {{ id: string }} */ (
      await readJson(
        await request.post(`${cfg.apiBase}/api/teams/`, {
          headers: owner.headers,
          data: {
            name: litigationName,
            slug: litigationSlug,
            member_membership_ids: [member1.membershipId],
          },
        }),
        "Create Litigation Team with member1",
        [201],
      )
    );
    litigationTeamId = litigationTeam.id;

    // Bulk assign Matters A, B, C to Research Team (View) & Matter C to Litigation Team (Manage)
    await readJson(
      await request.post(`${cfg.apiBase}/api/teams/${researchTeamId}/matters/bulk`, {
        headers: owner.headers,
        data: { matter_ids: [matterA.id, matterB.id, matterC.id], access_level: "view" },
      }),
      "Bulk assign A, B, C to Research Team (View)",
      [200],
    );
    await readJson(
      await request.post(`${cfg.apiBase}/api/teams/${litigationTeamId}/matters/bulk`, {
        headers: owner.headers,
        data: { matter_ids: [matterC.id], access_level: "manage" },
      }),
      "Bulk assign C to Litigation Team (Manage)",
      [200],
    );

    // Direct Edit grant for member1 on Matter A
    await readJson(
      await request.post(`${cfg.apiBase}/api/matters/${matterA.id}/access/grants`, {
        headers: owner.headers,
        data: { membership_id: member1.membershipId, access_level: "edit" },
      }),
      "Grant member1 direct Edit access to Matter A",
      [200],
    );

    // 1. Pre-join access baseline for member1 (separate browser context)
    memberContext = await browser.newContext({
      viewport: DESKTOP,
      extraHTTPHeaders: localTransportHeaders(cfg.webBase),
    });
    const memberPage = await memberContext.newPage();
    await signInUi(memberPage, cfg, member1.email, member1.password, DESKTOP);

    expect(
      (await request.get(`${cfg.apiBase}/api/matters/${matterA.id}`, { headers: member1.headers })).status(),
      "Member1 must see Matter A via direct grant",
    ).toBe(200);
    expect(
      (await request.get(`${cfg.apiBase}/api/matters/${matterB.id}`, { headers: member1.headers })).status(),
      "Member1 must NOT see Matter B before joining Research Team",
    ).toBe(404);
    expect(
      (await request.get(`${cfg.apiBase}/api/matters/${matterC.id}`, { headers: member1.headers })).status(),
      "Member1 must see Matter C via Litigation Team",
    ).toBe(200);

    // 2. Delegated Team Leader browser context & strict privilege boundaries
    leaderContext = await browser.newContext({
      viewport: DESKTOP,
      extraHTTPHeaders: localTransportHeaders(cfg.webBase),
    });
    const leaderPage = await leaderContext.newPage();
    await signInUi(leaderPage, cfg, leader.email, leader.password, DESKTOP);
    await leaderPage.goto(`${cfg.webBase}/app/admin/teams`);

    // Team Leader sees ONLY their own team, NOT Litigation Team, and NO owner-only buttons
    await expect(leaderPage.getByTestId(`team-card-${researchSlug}`)).toBeVisible({ timeout: 20_000 });
    await expect(leaderPage.getByTestId(`team-card-${litigationSlug}`)).toHaveCount(0);
    await expect(leaderPage.getByTestId("new-team-trigger")).toHaveCount(0);
    await expect(leaderPage.getByTestId("team-scoping-toggle")).toHaveCount(0);
    await expect(leaderPage.getByTestId(`team-edit-${researchSlug}`)).toHaveCount(0);
    await expect(leaderPage.getByTestId(`team-assign-matters-${researchSlug}`)).toHaveCount(0);
    await expect(leaderPage.getByTestId(`team-delete-${researchSlug}`)).toHaveCount(0);

    // Server-side 403 enforcement for all out-of-scope Team Leader actions
    const leaderDeniedChecks = [
      request.patch(`${cfg.apiBase}/api/teams/${researchTeamId}`, {
        headers: leader.headers,
        data: { name: "Unauthorized Rename" },
      }),
      request.delete(`${cfg.apiBase}/api/teams/${researchTeamId}`, { headers: leader.headers }),
      request.put(`${cfg.apiBase}/api/teams/${researchTeamId}/leader`, {
        headers: leader.headers,
        data: { membership_id: member1.membershipId },
      }),
      request.post(`${cfg.apiBase}/api/teams/${researchTeamId}/matters/bulk`, {
        headers: leader.headers,
        data: { matter_ids: [matterB.id], access_level: "manage" },
      }),
      request.post(`${cfg.apiBase}/api/teams/${litigationTeamId}/members`, {
        headers: leader.headers,
        data: { membership_id: leader.membershipId, is_lead: false },
      }),
      request.post(`${cfg.apiBase}/api/teams/${researchTeamId}/members`, {
        headers: leader.headers,
        data: { membership_id: member1.membershipId, is_lead: true },
      }),
    ];
    for (const check of leaderDeniedChecks) {
      expect((await check).status(), "Out-of-scope Team Leader action must return 403").toBe(403);
    }

    // 3. Team Leader adds member1 via TeamMembersDialog UI
    await leaderPage.getByRole("button", { name: `Manage members of ${researchName}` }).click();
    const membersDialog = leaderPage.getByRole("dialog", { name: `Members of ${researchName}` });
    await expect(membersDialog).toBeVisible();
    await expect(
      membersDialog.getByText("Only workspace owners can appoint or replace Team Leaders."),
    ).toBeVisible();
    // Leader cannot remove themselves from the team
    await expect(
      membersDialog.getByRole("button", { name: `Remove ${leader.fullName} from team` }),
    ).toHaveCount(0);

    await membersDialog.getByTestId("team-leader-member-search").fill(member1.email);
    const memberSelect = membersDialog.getByTestId("team-leader-member-select");
    await expect(memberSelect.locator(`option[value="${member1.membershipId}"]`)).toBeAttached({
      timeout: 15_000,
    });
    await memberSelect.selectOption(member1.membershipId);

    const addMemberPromise = leaderPage.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === `/api/teams/${researchTeamId}/members` &&
        r.request().method() === "POST",
    );
    await membersDialog.getByRole("button", { name: "Add member", exact: true }).click();
    await readJson(await addMemberPromise, "Team Leader adds member1 to Research Team", [200]);
    await expect(membersDialog.getByTestId(`team-member-${member1.membershipId}`)).toBeVisible();

    // 4. Automatic Matter Access Inheritance (§7.2): member1 immediately sees Matter B (View-only)
    const matterBRespAfterAdd = await request.get(`${cfg.apiBase}/api/matters/${matterB.id}`, {
      headers: member1.headers,
    });
    const matterBData = /** @type {{ updated_at: string }} */ (
      await readJson(matterBRespAfterAdd, "Member1 inherits access to Matter B", [200])
    );

    await memberPage.goto(`${cfg.webBase}/app/matters/${matterB.id}`);
    await expect(memberPage.getByRole("heading", { name: matterB.title })).toBeVisible({
      timeout: 20_000,
    });

    // View-only enforcement: member1 cannot edit Matter B while Research Team grant is View
    const editBlockedResp = await request.patch(`${cfg.apiBase}/api/matters/${matterB.id}`, {
      headers: member1.headers,
      data: {
        description: "Unauthorized edit under View access",
        expected_updated_at: matterBData.updated_at,
      },
    });
    expect(editBlockedResp.status(), "View-only team member cannot edit Matter B (403)").toBe(403);

    // 5. Safe Removal Preserving Direct & Other-Team Access (§7.3)
    await membersDialog.getByRole("button", { name: `Remove ${member1.fullName} from team` }).click();
    const confirmGroup = membersDialog.getByRole("group", {
      name: `Confirm removal of ${member1.fullName}`,
    });
    await expect(confirmGroup).toBeVisible();
    await expect(confirmGroup).toContainText(
      "Access inherited only from this team will be withdrawn; direct and other-team access remains.",
    );

    const memberMembershipId = member1.membershipId;
    const removeMemberPromise = leaderPage.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === `/api/teams/${researchTeamId}/members/${memberMembershipId}` &&
        r.request().method() === "DELETE",
    );
    await confirmGroup.getByRole("button", { name: "Remove member", exact: true }).click();
    await readJson(await removeMemberPromise, "Team Leader removes member1 from Research Team", [200]);
    await expect(membersDialog.getByTestId(`team-member-${member1.membershipId}`)).toHaveCount(0);

    // Verify exact post-removal access matrix:
    // - Matter B (Research Team ONLY): REVOKED (404)
    // - Matter A (Direct Edit grant): PRESERVED (200 + renders in browser)
    // - Matter C (Litigation Team Manage grant): PRESERVED (200 + renders in browser)
    expect(
      (await request.get(`${cfg.apiBase}/api/matters/${matterB.id}`, { headers: member1.headers })).status(),
      "Matter B access must be revoked after removing member1 from Research Team",
    ).toBe(404);
    expect(
      (await request.get(`${cfg.apiBase}/api/matters/${matterA.id}`, { headers: member1.headers })).status(),
      "Direct grant on Matter A must remain intact after team removal",
    ).toBe(200);
    expect(
      (await request.get(`${cfg.apiBase}/api/matters/${matterC.id}`, { headers: member1.headers })).status(),
      "Litigation Team grant on Matter C must remain intact after removal from Research Team",
    ).toBe(200);

    await memberPage.goto(`${cfg.webBase}/app/matters/${matterA.id}`);
    await expect(memberPage.getByRole("heading", { name: matterA.title })).toBeVisible({
      timeout: 20_000,
    });
    await memberPage.goto(`${cfg.webBase}/app/matters/${matterC.id}`);
    await expect(memberPage.getByRole("heading", { name: matterC.title })).toBeVisible({
      timeout: 20_000,
    });

    // 6. §10: Verify complete Team Activity audit history recorded on Research Team
    const teamDetail = /** @type {{ activity: Array<{ action: string }> }} */ (
      await readJson(
        await request.get(`${cfg.apiBase}/api/teams/${researchTeamId}/detail`, {
          headers: owner.headers,
        }),
        "Read Research Team activity history",
        [200],
      )
    );
    const actions = new Set(teamDetail.activity.map((event) => event.action));
    for (const expectedAction of [
      "team.created",
      "team.matters_assigned",
      "team_membership.added",
      "team_membership.removed",
    ]) {
      expect(actions.has(expectedAction), `Team activity must include ${expectedAction}`).toBe(true);
    }

    testInfo.annotations.push({
      type: "bugs6-teams-delegation",
      description: `Verified Team Leader delegation, 403 privilege boundaries, View inheritance, and safe removal across 3 restricted matters.`,
    });
  } finally {
    await runCleanup([
      async () => {
        if (leaderContext) await leaderContext.close();
      },
      async () => {
        if (memberContext) await memberContext.close();
      },
      async () => {
        if (researchTeamId) await cleanupTeamApi(request, cfg, owner.headers, researchTeamId);
      },
      async () => {
        if (litigationTeamId) await cleanupTeamApi(request, cfg, owner.headers, litigationTeamId);
      },
      async () => {
        if (matterAId) {
          await disposeMatter(request, cfg.apiBase, owner.headers, matterAId, "E2E Teams delegation cleanup A.");
        }
      },
      async () => {
        if (matterBId) {
          await disposeMatter(request, cfg.apiBase, owner.headers, matterBId, "E2E Teams delegation cleanup B.");
        }
      },
      async () => {
        if (matterCId) {
          await disposeMatter(request, cfg.apiBase, owner.headers, matterCId, "E2E Teams delegation cleanup C.");
        }
      },
      async () => {
        if (leader?.createdByTest) {
          await request.patch(`${cfg.apiBase}/api/companies/current/users/${leader.membershipId}`, {
            headers: owner.headers,
            data: { is_active: false },
          });
        }
      },
      async () => {
        if (member1?.createdByTest) {
          await request.patch(`${cfg.apiBase}/api/companies/current/users/${member1.membershipId}`, {
            headers: owner.headers,
            data: { is_active: false },
          });
        }
      },
    ]);
  }
}

module.exports = {
  ocDashboardProfileEditAndArchive,
  ocEnhancementMultiTaskPortalAndReview,
  ocInvoiceLifecycleAndDraftEditLock,
  teamCreateDetailsBulkAssignPickerAndDirectory,
  teamLeaderDelegationInheritanceAndSafeRemoval,
};
