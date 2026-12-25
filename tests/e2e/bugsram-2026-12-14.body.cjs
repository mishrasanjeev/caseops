// @ts-check
// Run-only bodies for bugsram-2026-12-14.spec.ts (local App CI + live production dual-mode).
"use strict";

const { expect } = require("@playwright/test");
const { randomUUID } = require("node:crypto");
const { localTransportHeaders, noPaidProviderHeaders } = require("./support/cost-controls");

/** @typedef {import("@playwright/test").Page} Page */
/** @typedef {import("@playwright/test").APIRequestContext} APIRequestContext */
/** @typedef {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page" | "request">} PageAndRequest */
/** @typedef {{ webBase: string; apiBase: string; slug: string; email: string; password: string; isLoopback: boolean }} BugsRamConfig */
/** @typedef {{ access_token: string; company: { id: string; slug: string }; membership: { id: string; role: string } }} LoginPayload */

let serialCounter = 0;
/** @type {BugsRamConfig | null} */
let cachedLoopbackConfig = null;

/**
 * @param {APIRequestContext} request
 * @returns {Promise<BugsRamConfig>}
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
  const ciSlug = `bugsram-ci-${nonce}`;
  const ciEmail = `owner-${ciSlug}@example.com`;
  const ciPassword = `BugsRamCi!${nonce}`;
  const resp = await request.post(`${apiBase}/api/bootstrap/company`, {
    headers: noPaidProviderHeaders,
    data: {
      company_name: `BugsRam CI Firm ${nonce}`,
      company_slug: ciSlug,
      company_type: "law_firm",
      owner_full_name: "Ram CI Owner",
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

/** @param {string} prefix */
function makeStamp(prefix) {
  serialCounter += 1;
  const nonce = randomUUID().replace(/-/g, "").slice(0, 6).toUpperCase();
  return `${prefix}-${nonce}-${serialCounter}`;
}

/** @param {Page} page @param {BugsRamConfig} cfg */
async function signInThroughUi(page, cfg) {
  await page.setExtraHTTPHeaders(localTransportHeaders(cfg.webBase));
  await page.goto(`${cfg.webBase}/sign-in`);
  await page.locator("#company-slug").fill(cfg.slug);
  await page.locator("#email").fill(cfg.email);
  await page.locator("#password").fill(cfg.password);
  await page.getByRole("button", { name: /^Sign in$/ }).click();
  await page.waitForURL(/\/app(?:[/?]|$)/, { timeout: 30_000 });
}

/** @param {APIRequestContext} request @param {BugsRamConfig} cfg */
async function apiAuth(request, cfg) {
  const res = await request.post(`${cfg.apiBase}/api/auth/login`, {
    headers: noPaidProviderHeaders,
    data: { company_slug: cfg.slug, email: cfg.email, password: cfg.password },
  });
  expect(res.status(), `API login failed (${await res.text()})`).toBe(200);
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
 * Test 1 — BUG-001 (Draft Court Profile High Court & Supreme Court filtering) +
 * BUG-004 (Dynamic auto-population across templates in Solo & Guided modes +
 * universal field-wise validation without mutating the source Matter).
 * @param {PageAndRequest} args
 */
async function draftCourtProfilesAndDynamicPrefill({ page, request }) {
  const cfg = await loadConfig(request);
  const { headers } = await apiAuth(request, cfg);
  const stamp = makeStamp("BRM-DRAFT");

  const createMatterRes = await request.post(`${cfg.apiBase}/api/matters/`, {
    headers,
    data: {
      title: `Vimal Kumar v Divisional Commissioner (${stamp})`,
      matter_code: `DR-${stamp.slice(-8)}`,
      practice_area: "Commercial",
      client_name: "Vimal Kumar Enterprises",
      opposing_party: "Divisional Commissioner and Others",
      forum_level: "high_court",
      court_name: "Delhi High Court",
      forum_city: "New Delhi",
      forum_state: "Delhi",
      case_number: "W.P.(C)/5289/2026",
      description: "Challenge to arbitrary administrative recovery order passed without hearing.",
    },
  });
  expect([200, 201], await createMatterRes.text()).toContain(createMatterRes.status());
  const matter = await createMatterRes.json();

  await signInThroughUi(page, cfg);

  // 1. BUG-004 Solo Mode on Affidavit: auto-populates deponent_name, sworn_place, sworn_date.
  await page.goto(`${cfg.webBase}/app/matters/${matter.id}/drafts/new?type=affidavit&solo=1`);
  await expect(page.getByTestId("drafting-prefill-banner")).toBeVisible({ timeout: 25_000 });
  const deponentInput = page.locator("#deponent_name");
  await expect(deponentInput).toHaveValue("Vimal Kumar Enterprises", { timeout: 15_000 });
  await expect(page.locator("#sworn_place")).toHaveValue("New Delhi");

  // Validate BUG-004 negative checks: numeric-only & symbol-only name rejected inline.
  await deponentInput.fill("123456789");
  await page.getByTestId("drafting-solo-generate").click();
  await expect(page.getByText(/cannot be only numbers or special characters/i).first()).toBeVisible();

  await deponentInput.fill("@@@123a###");
  await page.getByTestId("drafting-solo-generate").click();
  await expect(page.getByText(/unsupported (repeated )?special characters/i).first()).toBeVisible();

  // Restore valid edited name (leaving source Matter untouched) and submit Affidavit draft.
  await deponentInput.fill("Vimal Kumar (Authorised Signatory)");
  await page.locator("#deponent_age").fill("42");
  await page.locator("#deponent_occupation").fill("Managing Director");
  await page.locator("#deponent_address").fill("Plot 20, Connaught Place, New Delhi");
  await page.getByTestId("statement-paragraph-input-0").fill(
    "I am the authorised signatory of the petitioner and am competent to swear this affidavit.",
  );
  await page.getByTestId("drafting-solo-generate").click();
  await page.waitForURL(new RegExp(`/app/matters/${matter.id}/drafts/[^/]+$`), { timeout: 45_000 });

  // Verify source Matter client_name was NOT mutated by editing deponent_name in draft form.
  const verifyMatterRes = await request.get(`${cfg.apiBase}/api/matters/${matter.id}`, { headers });
  expect(verifyMatterRes.status()).toBe(200);
  expect((await verifyMatterRes.json()).client_name).toBe("Vimal Kumar Enterprises");

  // 2. BUG-001 High Court Draft: generate revision if needed, then verify Court Profile dropdown
  //    strictly shows High Court profiles (all 25 Indian High Courts) with ZERO Supreme Court /
  //    District Court / Tribunal / Generic leakage.
  const generateBtn = page.getByRole("button", { name: /^Generate$/ });
  const courtSelect = page.getByTestId("court-profile-select");
  await expect(generateBtn.or(courtSelect).first()).toBeVisible({ timeout: 25_000 });
  if (await generateBtn.isVisible()) {
    await generateBtn.click();
    await expect(courtSelect).toBeVisible({ timeout: 45_000 });
  }
  await expect
    .poll(async () => {
      const vals = await courtSelect
        .locator("option")
        .evaluateAll((opts) => opts.map((o) => /** @type {HTMLOptionElement} */ (o).value));
      return vals.filter(Boolean).length;
    })
    .toBeGreaterThanOrEqual(25);
  const hcOptions = await courtSelect
    .locator("option")
    .evaluateAll((opts) => opts.map((o) => /** @type {HTMLOptionElement} */ (o).value));
  expect(hcOptions).toContain("delhi_hc");
  expect(hcOptions).toContain("punjab_haryana_hc");
  expect(hcOptions).toContain("kerala_hc");
  expect(hcOptions).not.toContain("supreme_court");
  expect(hcOptions).not.toContain("district_court");
  expect(hcOptions).not.toContain("nclt");
  expect(hcOptions).not.toContain("generic");

  // 3. BUG-004 Guided Start Drafting on Special Leave Petition (verifies BUG A hijack fix:
  //    high_court_case_number receives the actual case number, NOT "Delhi High Court"!)
  await page.goto(`${cfg.webBase}/app/matters/${matter.id}/drafts/new?type=special_leave_petition`);
  await expect(page.getByTestId("drafting-prefill-banner")).toBeVisible({ timeout: 25_000 });
  await expect(page.locator("#petitioner_name")).toHaveValue("Vimal Kumar Enterprises");
  await expect(page.locator("#respondent_name")).toHaveValue(
    "Divisional Commissioner and Others",
  );
  // Verify via API prefill as well (fields across steps) that high_court_case_number is NOT hijacked.
  const slpPrefillRes = await request.get(
    `${cfg.apiBase}/api/drafting/matters/${matter.id}/prefill/special_leave_petition`,
    { headers },
  );
  expect(slpPrefillRes.status(), await slpPrefillRes.text()).toBe(200);
  const slpPrefill = await slpPrefillRes.json();
  expect(slpPrefill.values.high_court_name).toBe("Delhi High Court");
  expect(slpPrefill.values.high_court_case_number).toBe("W.P.(C)/5289/2026");

  // 4. BUG-001 Supreme Court Draft (SLP created on a High Court matter): Court Profile dropdown
  //    MUST preserve Supreme Court profile and NOT mix High Court profiles!
  const slpDraftRes = await request.post(`${cfg.apiBase}/api/matters/${matter.id}/drafts`, {
    headers,
    data: {
      title: `SLP Draft (${stamp})`,
      draft_type: "brief",
      template_type: "special_leave_petition",
      facts: {
        slp_kind: "civil",
        petitioner_name: "Vimal Kumar Enterprises",
        respondent_name: "Divisional Commissioner and Others",
        high_court_name: "Delhi High Court",
        high_court_case_number: "W.P.(C)/5289/2026",
        impugned_order_date: "2026-10-15",
        impugned_order_summary: "Dismissed writ petition summarily without hearing.",
        questions_of_law: "Whether an administrative recovery order without notice violates natural justice.",
        grounds: "Violation of Article 14 and audi alteram partem.",
        relief_sought: "Grant special leave and set aside the impugned judgment.",
      },
    },
  });
  expect([200, 201], await slpDraftRes.text()).toContain(slpDraftRes.status());
  const slpDraft = await slpDraftRes.json();
  await page.goto(`${cfg.webBase}/app/matters/${matter.id}/drafts/${slpDraft.id}`);
  const scGenerateBtn = page.getByRole("button", { name: /^Generate$/ });
  const scCourtSelect = page.getByTestId("court-profile-select");
  await expect(scGenerateBtn.or(scCourtSelect).first()).toBeVisible({ timeout: 25_000 });
  if (await scGenerateBtn.isVisible()) {
    await scGenerateBtn.click();
    await expect(scCourtSelect).toBeVisible({ timeout: 45_000 });
  }
  await expect
    .poll(async () => {
      const vals = await scCourtSelect
        .locator("option")
        .evaluateAll((opts) => opts.map((o) => /** @type {HTMLOptionElement} */ (o).value));
      return vals.filter(Boolean);
    })
    .toEqual(["supreme_court"]);
}

/**
 * Test 2 — BUG-005 (Add Client & Edit Client field validation + international postal code) +
 * BUG-007 (Create Matter & Edit Matter field-wise validation).
 * @param {PageAndRequest} args
 */
async function clientAndMatterFieldValidation({ page, request }) {
  const cfg = await loadConfig(request);
  const { headers } = await apiAuth(request, cfg);
  const stamp = makeStamp("BRM-VAL");

  await signInThroughUi(page, cfg);

  // 1. BUG-005 Add Client UI validation (numeric-only name, symbol-garbage, bad email/phone/PAN/GSTIN).
  await page.goto(`${cfg.webBase}/app/clients`);
  await page.getByRole("button", { name: /New client|Add a client/i }).first().click();
  const clientDialog = page.getByRole("dialog");
  await expect(clientDialog).toBeVisible();

  await clientDialog.locator("#client-name").fill("123456789");
  await expect(clientDialog.getByText(/cannot be only numbers or special characters/i)).toBeVisible();
  const submitClientBtn = clientDialog.getByRole("button", { name: /^Add client$/i });
  await expect(submitClientBtn).toBeDisabled();

  await clientDialog.locator("#client-name").fill("@@@123a###");
  await expect(clientDialog.getByText(/unsupported (repeated )?special characters/i)).toBeVisible();
  await expect(submitClientBtn).toBeDisabled();

  // Fill valid international UK client (also proves international postal code works end-to-end!).
  const validClientName = `Thames Legal Holdings Ltd ${stamp}`;
  await clientDialog.locator("#client-name").fill(validClientName);
  await clientDialog.locator("#client-contact").fill("Eleanor Wright");
  await clientDialog.locator("#client-email").fill("a..b@invalid");
  await expect(clientDialog.getByText(/valid email/i)).toBeVisible();
  await clientDialog.locator("#client-email").fill(`eleanor.${stamp.toLowerCase()}@example.com`);
  await clientDialog.locator("#client-phone").fill("0000000000");
  await expect(clientDialog.getByText(/valid phone/i)).toBeVisible();
  await clientDialog.locator("#client-phone").fill("+44 20 7946 0958");
  await clientDialog.getByTestId("new-client-more-details").click();
  await expect(clientDialog.getByTestId("new-client-details")).toBeVisible();
  await clientDialog.locator("#client-address-1").fill("123456789");
  await expect(clientDialog.getByText(/must include letters/i)).toBeVisible();
  await clientDialog.locator("#client-address-1").fill("10 Downing Street");
  await clientDialog.locator("#client-city").fill("London");
  await clientDialog.locator("#client-state").fill("Greater London");
  await clientDialog.locator("#client-country").fill("United Kingdom");
  await clientDialog.locator("#client-postal").fill("SW1A 1AA");
  await clientDialog.locator("#client-gstin").fill("000000000000000");
  await expect(clientDialog.getByText(/GSTIN must be/i)).toBeVisible();
  await clientDialog.locator("#client-gstin").fill("");

  await expect(submitClientBtn).toBeEnabled();
  const createClientResp = page.waitForResponse(
    (res) =>
      new URL(res.url()).pathname.replace(/\/$/, "") === "/api/clients" &&
      res.request().method() === "POST",
  );
  await submitClientBtn.click();
  const createdClientRespObj = await createClientResp;
  expect([200, 201], await createdClientRespObj.text()).toContain(createdClientRespObj.status());
  const createdClientJson = await createdClientRespObj.json();
  expect(createdClientJson.id).toBeTruthy();

  // Verify BUG-005 International PATCH postal code (without resending country) SUCCEEDS,
  // while switching country to India with UK postal code fails with 422!
  const patchUkPostal = await request.patch(`${cfg.apiBase}/api/clients/${createdClientJson.id}`, {
    headers,
    data: { postal_code: "EC1A 1BB" },
  });
  expect(patchUkPostal.status(), await patchUkPostal.text()).toBe(200);
  expect((await patchUkPostal.json()).postal_code).toBe("EC1A 1BB");

  const patchCountryMismatch = await request.patch(
    `${cfg.apiBase}/api/clients/${createdClientJson.id}`,
    {
      headers,
      data: { country: "India" },
    },
  );
  expect(patchCountryMismatch.status()).toBe(422);

  // Verify Edit Client modal enforces identical field validation inline!
  await page.goto(`${cfg.webBase}/app/clients/${createdClientJson.id}`);
  await page.getByTestId("client-edit-identity").click();
  const idDialog = page.getByRole("dialog");
  await expect(idDialog).toBeVisible();
  const idNameInput = idDialog.getByLabel(/^Legal name$/i);
  await idNameInput.fill("123456789");
  await expect(idDialog.getByText(/cannot be only numbers or special characters/i)).toBeVisible();
  await expect(idDialog.getByRole("button", { name: /Save changes/i })).toBeDisabled();
  await idDialog.getByRole("button", { name: /Cancel/i }).click();

  // 2. BUG-007 Create Matter UI field-wise validation (text, claim amount, matter code, CNR, case number).
  await page.goto(`${cfg.webBase}/app/matters`);
  await page.getByTestId("new-matter-trigger").first().click();
  const matterDialog = page.getByRole("dialog");
  await expect(matterDialog).toBeVisible();

  // Expand optional details section so Case number, CNR number & Claim amount are interactive.
  await matterDialog.getByTestId("new-matter-more-details").click();
  await expect(matterDialog.getByTestId("new-matter-details")).toBeVisible();

  await matterDialog.getByLabel(/^Title/i).fill("@@@123a###");
  await matterDialog.getByLabel(/Matter code/i).fill("MAT--01");
  await matterDialog.getByLabel(/Practice area/i).fill("123456");
  await matterDialog.getByTestId("new-matter-claim-amount").fill("abc!@#");
  await matterDialog.getByLabel(/^Case number$/i).fill("1////");
  await matterDialog.getByLabel(/CNR number/i).fill("12345678");
  await matterDialog.getByRole("button", { name: /Create matter/i }).click();

  await expect(matterDialog.getByText(/unsupported (repeated )?special characters/i).first()).toBeVisible();
  await expect(matterDialog.getByText(/consecutive hyphens|letters, digits/i).first()).toBeVisible();
  await expect(matterDialog.getByText(/8 to 24 alphanumeric characters containing letters/i).first()).toBeVisible();

  // Now enter valid data and submit successfully!
  const validCode = `VM-${stamp.slice(-7)}`;
  await matterDialog.getByLabel(/^Title/i).fill(`Apex Traders v Orion Logistics (${stamp})`);
  await matterDialog.getByLabel(/Matter code/i).fill(validCode);
  await matterDialog.getByLabel(/Practice area/i).fill("Commercial Litigation");
  await matterDialog.getByTestId("new-matter-client-name").fill("Apex Traders Pvt. Ltd.");
  await matterDialog.getByLabel(/Opposing party/i).fill("Orion Logistics LLP");
  await matterDialog.getByTestId("new-matter-claim-amount").fill("250000");
  await matterDialog.getByLabel(/^Case number$/i).fill("CS(COMM) 412/2026");
  await matterDialog.getByLabel(/CNR number/i).fill("DLHC010317282026");
  await expect(matterDialog.getByTestId("new-matter-court-combobox")).toHaveValue(/.+/, {
    timeout: 15_000,
  });

  const createMatterResp = page.waitForResponse(
    (res) =>
      new URL(res.url()).pathname.replace(/\/$/, "") === "/api/matters" &&
      res.request().method() === "POST",
  );
  await matterDialog.getByRole("button", { name: /Create matter/i }).click();
  const createdMatterResp = await createMatterResp;
  expect([200, 201], await createdMatterResp.text()).toContain(createdMatterResp.status());
}

/** @param {string} label */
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
 * Test 3 — BUG-002 (Direct OC work-product classification vs internal Unclassified),
 * BUG-003 (Court details + Court Context Explorer across courts), and
 * BUG-006 (Smart Sentence case consistency on Home Dashboard and cleaned modules).
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page" | "request" | "browser">} args
 */
async function ocDocsCourtsAndSentenceCase({ page, request, browser }) {
  const cfg = await loadConfig(request);
  const { headers } = await apiAuth(request, cfg);

  // On loopback, create a matter first so /app renders the active Home dashboard
  // (including the "Open matters" Smart Sentence case link) rather than empty onboarding.
  /** @type {{ id: string } | null} */
  let ocMatter = null;
  const stamp = makeStamp("BRM-OCDOC");
  if (cfg.isLoopback) {
    const mRes = await request.post(`${cfg.apiBase}/api/matters/`, {
      headers,
      data: {
        title: `Direct OC Work Product Matter (${stamp})`,
        matter_code: `OC-${stamp.slice(-8)}`,
        practice_area: "Banking & Finance",
        client_name: "Punjab National Bank",
        opposing_party: "Satish Kumar Mehani",
        forum_level: "high_court",
        court_name: "Delhi High Court",
      },
    });
    expect([200, 201], await mRes.text()).toContain(mRes.status());
    ocMatter = await mRes.json();
  }

  await signInThroughUi(page, cfg);

  // 1. BUG-006 Smart Sentence case verification on Home Dashboard & cleaned screens.
  await page.goto(`${cfg.webBase}/app`);
  await expect(page.getByRole("link", { name: "Open matters", exact: true }).first()).toBeVisible({
    timeout: 20_000,
  });

  await page.goto(`${cfg.webBase}/app/case-tracking`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Find this Matter on eCourts", { exact: true })).toHaveCount(0);

  // 2. BUG-003 Courts Directory & Individual Court Details (KPIs + Court Context Explorer).
  await page.goto(`${cfg.webBase}/app/courts`);
  await expect(page.getByRole("heading", { level: 1, name: /^Courts$/i })).toBeVisible({
    timeout: 20_000,
  });
  const courtsRes = await request.get(`${cfg.apiBase}/api/courts/`, { headers });
  expect(courtsRes.status()).toBe(200);
  const courtsPayload = await courtsRes.json();
  const courts = courtsPayload.courts || [];
  expect(courts.length).toBeGreaterThan(0);

  // Check Punjab and Haryana High Court if seeded (always present on live prod & migrated DBs),
  // otherwise check the first available High Court.
  const targetCourt =
    courts.find((/** @type {{ id: string }} */ c) => c.id === "punjab-hc") ||
    courts.find((/** @type {{ id: string }} */ c) => c.id === "delhi-hc") ||
    courts[0];
  await page.goto(`${cfg.webBase}/app/courts/${targetCourt.id}`);
  await expect(page.getByText("Judges on record", { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Your matters here", { exact: true })).toBeVisible();
  await expect(page.getByText("Authorities indexed", { exact: true })).toBeVisible();
  const explorer = page.getByTestId("court-context-explorer");
  await expect(explorer).toBeVisible();
  await expect(explorer.getByText("Source records reviewed", { exact: true })).toBeVisible();
  await expect(explorer.getByText("Sample status", { exact: true })).toBeVisible();
  await expect(explorer.getByText("Case list shown", { exact: true })).toBeVisible();

  // 3. BUG-002 Direct Outside Counsel work-product upload groups under "Outside Counsel submissions"
  //    (NOT "Unclassified") while genuine internal unclassified uploads stay under "Unclassified".
  if (!cfg.isLoopback) {
    // On live prod, verify Ram's exact reported matter (56264441-dd0d-48e6-9c57-691892c63912)
    // shows its direct OC work-product attachment (e201ae10-...) under Outside Counsel submissions!
    await page.goto(
      `${cfg.webBase}/app/matters/56264441-dd0d-48e6-9c57-691892c63912/documents`,
    );
    const ocGroup = page.getByTestId("matter-document-group-outside_counsel");
    await expect(ocGroup).toBeVisible({ timeout: 25_000 });
    await expect(ocGroup).toContainText("Outside Counsel submissions");
    await expect(
      ocGroup.getByTestId("matter-attachment-name-e201ae10-8627-42a6-a376-d9b63c2454ab"),
    ).toBeVisible();
  } else {
    if (!ocMatter) throw new Error("Expected loopback OC matter to be created.");

    // Invite an Outside Counsel with can_upload=true and redeem debug_token in an isolated context.
    const inviteRes = await request.post(`${cfg.apiBase}/api/admin/portal/invitations`, {
      headers,
      data: {
        email: `oc.${stamp.toLowerCase()}@example.com`,
        full_name: "Adv. Vikram Malhotra",
        role: "outside_counsel",
        matter_ids: [ocMatter.id],
        can_upload: true,
        can_invoice: false,
        can_reply: true,
      },
    });
    expect([200, 201], await inviteRes.text()).toContain(inviteRes.status());
    const inviteJson = await inviteRes.json();
    expect(inviteJson.debug_token, "Loopback invite must include debug_token").toBeTruthy();

    const ocContext = await browser.newContext({
      extraHTTPHeaders: localTransportHeaders(cfg.webBase),
    });
    try {
      const ocPage = await ocContext.newPage();
      await ocPage.goto(
        `${cfg.webBase}/portal/verify?token=${encodeURIComponent(inviteJson.debug_token)}`,
      );
      await ocPage.waitForURL(/\/portal\/oc(?:[/?]|$)/, { timeout: 30_000 });
      const cookies = await ocContext.cookies();
      const csrf = cookies.find((c) => c.name === "caseops_portal_csrf")?.value ?? "";
      const ocUploadRes = await ocPage.request.post(
        `${cfg.apiBase}/api/portal/oc/matters/${ocMatter.id}/work-product`,
        {
          headers: {
            ...localTransportHeaders(cfg.apiBase),
            ...(csrf ? { "X-Portal-CSRF-Token": csrf } : {}),
          },
          multipart: {
            file: {
              name: "direct-oc-opinion.pdf",
              mimeType: "application/pdf",
              buffer: makeMinimalPdf("Direct OC Work Product"),
            },
          },
        },
      );
      expect([200, 201], await ocUploadRes.text()).toContain(ocUploadRes.status());
      const ocAttachment = await ocUploadRes.json();

      // Upload a genuine internal unclassified document from the firm side.
      const internalUploadRes = await request.post(
        `${cfg.apiBase}/api/matters/${ocMatter.id}/attachments`,
        {
          headers,
          multipart: {
            file: {
              name: "internal-unclassified-note.pdf",
              mimeType: "application/pdf",
              buffer: makeMinimalPdf("Internal Unclassified Note"),
            },
          },
        },
      );
      expect([200, 201], await internalUploadRes.text()).toContain(internalUploadRes.status());
      const internalAttachment = await internalUploadRes.json();

      await page.goto(`${cfg.webBase}/app/matters/${ocMatter.id}/documents`);
      const ocGroup = page.getByTestId("matter-document-group-outside_counsel");
      await expect(ocGroup).toBeVisible({ timeout: 25_000 });
      await expect(ocGroup).toContainText("Outside Counsel submissions");
      await expect(
        ocGroup.getByTestId(`matter-attachment-name-${ocAttachment.id}`),
      ).toBeVisible();

      const unclassifiedGroup = page.getByTestId("matter-document-group-unclassified");
      await expect(unclassifiedGroup).toBeVisible();
      await expect(
        unclassifiedGroup.getByTestId(`matter-attachment-name-${internalAttachment.id}`),
      ).toBeVisible();
      await expect(
        unclassifiedGroup.getByTestId(`matter-attachment-name-${ocAttachment.id}`),
      ).toHaveCount(0);
    } finally {
      await ocContext.close();
    }
  }
}

module.exports = {
  draftCourtProfilesAndDynamicPrefill,
  clientAndMatterFieldValidation,
  ocDocsCourtsAndSentenceCase,
};
