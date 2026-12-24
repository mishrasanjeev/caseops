// @ts-check
// Run-only bodies for aishwarya-2026-12-24-bugs.spec.ts (local App CI / Docker + live prod dual-mode).
"use strict";

const { expect } = require("@playwright/test");
const { localTransportHeaders, noPaidProviderHeaders } = require("./support/cost-controls");
const { runId } = require("./support/run-id");

/** @typedef {import("@playwright/test").Page} Page */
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
  const ciSlug = `aish24-${tag}`;
  const ciEmail = `owner-${ciSlug}@example.com`;
  const ciPassword = `Aish24Ci!${tag}`;
  const resp = await request.post(`${apiBase}/api/bootstrap/company`, {
    headers: noPaidProviderHeaders,
    data: {
      company_name: `Aishwarya Dec24 CI Firm ${tag}`,
      company_slug: ciSlug,
      company_type: "law_firm",
      owner_full_name: "Aishwarya Dec24 CI Owner",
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
 * Dispose a synthetic matter via the canonical lifecycle transition endpoint.
 * @param {APIRequestContext} request
 * @param {SuiteConfig} cfg
 * @param {Record<string, string>} headers
 * @param {string} matterId
 */
async function disposeSyntheticMatter(request, cfg, headers, matterId) {
  const getRes = await request.get(`${cfg.apiBase}/api/matters/${matterId}`, { headers });
  if (!getRes.ok()) return;
  const matter = await getRes.json();
  if (matter.status === "disposed") return;
  await request.patch(`${cfg.apiBase}/api/matters/${matterId}/lifecycle/status`, {
    headers,
    data: {
      to_status: "disposed",
      expected_from_status: matter.status || "active",
      expected_updated_at: matter.updated_at,
      reason: "Automated Dec 24 Playwright E2E teardown",
    },
  });
}

/**
 * Assert every visible table column header on the current page has zero CSS
 * text-transform: uppercase and includes the expected Title Case headers.
 * @param {Page} page
 * @param {string} routeLabel
 * @param {string[]} expectedHeaders
 */
async function assertTableHeadersTitleCase(page, routeLabel, expectedHeaders) {
  const table = page.locator("table").first();
  await expect(table, `${routeLabel}: table should be visible`).toBeVisible({ timeout: 20_000 });
  const headerInfo = await table.locator("thead th").evaluateAll((cells) =>
    cells.map((cell) => ({
      text: (cell.textContent || "").replace(/\s+/g, " ").trim(),
      textTransform: window.getComputedStyle(cell).textTransform,
    })),
  );
  expect(headerInfo.length, `${routeLabel}: expected table headers`).toBeGreaterThan(0);
  for (const h of headerInfo) {
    expect(
      h.textTransform,
      `${routeLabel}: header "${h.text}" must not apply CSS uppercase`,
    ).not.toBe("uppercase");
  }
  const actualTexts = headerInfo.map((h) => h.text);
  for (const expected of expectedHeaders) {
    expect(
      actualTexts,
      `${routeLabel}: expected Title Case column header "${expected}" in [${actualTexts.join(", ")}]`,
    ).toContain(expected);
  }
}

/**
 * Test 1: BUG-01 (Cause List Notes height), BUG-02 (Global table headers),
 * BUG-05 (Sidebar headers), BUG-06 (Single User guide link).
 * @param {{ page: Page; request: APIRequestContext }} args
 */
async function causeListDynamicNotesGlobalTableHeadersAndSidebarHygiene({ page, request }) {
  const cfg = await loadConfig(request);
  const auth = await apiAuth(request, cfg);
  const tag = runId().replace(/[^a-zA-Z0-9]/g, "").slice(0, 8).toUpperCase();
  const futureDateObj = new Date(Date.now() + 24 * 86_400_000);
  const futureDate = futureDateObj.toISOString().slice(0, 10);

  /** @type {string[]} */
  const cleanupMatterIds = [];
  /** @type {Array<{ matterId: string; hearingId: string }>} */
  const cleanupHearings = [];

  const longNote =
    "Carry certified copy of the Division Bench order dated 12-12-2026 along with the notarised rejoinder affidavit, signed vakalatnama, concise written synopsis, convenience compilation Volume I & II, precedent binder on interim relief, and updated affidavit of service for final arguments before the Court.";

  try {
    await page.setViewportSize({ width: 1366, height: 860 });
    await signInThroughUi(page, cfg);

    // -------------------------------------------------------------------------
    // BUG-05 & BUG-06: Sidebar Title Case headers & single User guide navigation
    // -------------------------------------------------------------------------
    const sidebar = page.locator("aside").first();
    await expect(sidebar).toBeVisible({ timeout: 20_000 });

    for (const [testId, expectedLabel] of [
      ["sidebar-group-ip", "Intellectual Property"],
      ["sidebar-group-more", "More"],
      ["sidebar-group-admin", "Admin"],
    ]) {
      const btn = sidebar.getByTestId(testId);
      await expect(btn, `Sidebar group ${testId} should be visible`).toBeVisible();
      const details = await btn.evaluate((el) => ({
        text: (el.textContent || "").replace(/\s+/g, " ").trim(),
        textTransform: window.getComputedStyle(el).textTransform,
      }));
      expect(details.text, `BUG-05: ${testId} label`).toBe(expectedLabel);
      expect(details.textTransform, `BUG-05: ${testId} must not be CSS uppercase`).not.toBe("uppercase");
    }

    const moreToggle = sidebar.getByTestId("sidebar-group-more");
    if ((await moreToggle.getAttribute("aria-expanded")) === "false") {
      await moreToggle.click();
    }
    for (const [clusterTestId, expectedLabel] of [
      ["sidebar-more-cluster-ai-workflows", "AI & Workflows"],
      ["sidebar-more-cluster-contracts-diligence", "Contracts & Diligence"],
      ["sidebar-more-cluster-court-reference", "Court & Reference"],
      ["sidebar-more-cluster-workspace-files", "Workspace & Files"],
    ]) {
      const clusterBtn = sidebar.getByTestId(clusterTestId);
      await expect(clusterBtn, `Sidebar subheader ${clusterTestId} visible`).toBeVisible();
      const details = await clusterBtn.evaluate((el) => ({
        text: (el.textContent || "").replace(/\s+/g, " ").trim(),
        textTransform: window.getComputedStyle(el).textTransform,
      }));
      expect(details.text, `BUG-05: ${clusterTestId} label`).toBe(expectedLabel);
      expect(details.textTransform, `BUG-05: ${clusterTestId} must not be CSS uppercase`).not.toBe("uppercase");
    }

    // BUG-06: Topbar profile menu must NOT duplicate User guide; sidebar owns it.
    await page.getByRole("button", { name: "Open user menu" }).click();
    await expect(page.getByRole("menuitem", { name: "Account security" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "User guide" })).toHaveCount(0);
    await expect(page.getByTestId("user-menu-guide")).toHaveCount(0);
    await page.keyboard.press("Escape");

    const workspaceFilesToggle = sidebar.getByTestId("sidebar-more-cluster-workspace-files");
    if ((await workspaceFilesToggle.getAttribute("aria-expanded")) === "false") {
      await workspaceFilesToggle.click();
    }
    const sidebarGuideLink = sidebar.getByRole("link", { name: "User guide", exact: true });
    await expect(sidebarGuideLink).toBeVisible();
    await expect(sidebarGuideLink).toHaveAttribute("href", "/app/guide");
    await sidebarGuideLink.click();
    await expect(page).toHaveURL(/\/app\/guide$/);

    // -------------------------------------------------------------------------
    // BUG-01: Cause List Preview dynamic Notes height matching Warnings column
    // -------------------------------------------------------------------------
    const readyCode = `D24RDY-${tag}`;
    const warnCode = `D24WRN-${tag}`;

    for (const spec of [
      {
        code: readyCode,
        title: `Dec24 Ready Row Matter ${tag}`,
        caseNo: `WP(C) 101/${tag}`,
        leadCounselId: auth.membershipId,
        hearing: {
          hearing_on: futureDate,
          forum_name: "Bombay High Court",
          purpose: "Final Arguments",
          status: "scheduled",
          hearing_mode: "physical",
          court_number: "08",
          item_number: "14",
          judge_name: "Hon'ble Justice R. Deshmukh",
          cause_list_notes: longNote,
        },
      },
      {
        code: warnCode,
        title: `Dec24 Multi Warning Row Matter ${tag}`,
        caseNo: `WP(C) 102/${tag}`,
        leadCounselId: null,
        hearing: {
          hearing_on: futureDate,
          forum_name: "Bombay High Court",
          purpose: "Interim Relief",
          status: "scheduled",
          hearing_mode: "physical",
          cause_list_notes: longNote,
        },
      },
    ]) {
      const mRes = await request.post(`${cfg.apiBase}/api/matters/`, {
        headers: auth.headers,
        data: {
          matter_code: spec.code,
          title: spec.title,
          matter_type: "litigation",
          forum_level: "high_court",
          court_name: "Bombay High Court",
          case_number: spec.caseNo,
          client_name: `Apex Maritime ${tag}`,
          opposing_party: `Coastal Logistics ${tag}`,
          practice_area: "Commercial Litigation",
          ...(spec.leadCounselId ? { lead_counsel_membership_id: spec.leadCounselId } : {}),
          status: "active",
        },
      });
      expect(mRes.status(), `Matter create failed: ${await mRes.text()}`).toBe(200);
      const matter = await mRes.json();
      cleanupMatterIds.push(matter.id);

      const hRes = await request.post(`${cfg.apiBase}/api/matters/${matter.id}/hearings`, {
        headers: auth.headers,
        data: spec.hearing,
      });
      expect(hRes.status(), `Hearing create failed: ${await hRes.text()}`).toBe(200);
      const hearing = await hRes.json();
      cleanupHearings.push({ matterId: matter.id, hearingId: hearing.id });
    }

    await page.goto(`${cfg.webBase}/app/cause-list?date=${futureDate}`);
    await expect(page.getByRole("heading", { level: 1, name: /Cause list/i })).toBeVisible({
      timeout: 20_000,
    });
    await page.getByRole("button", { name: /^Preview$/i }).click();

    const readyRow = page.locator("tr").filter({ hasText: readyCode }).first();
    const warnRow = page.locator("tr").filter({ hasText: warnCode }).first();
    await expect(readyRow).toBeVisible({ timeout: 20_000 });
    await expect(warnRow).toBeVisible({ timeout: 20_000 });

    // BUG-02 on Cause List table
    await assertTableHeadersTitleCase(page, "Cause List", [
      "Court Number",
      "Item Number",
      "Warnings",
      "Notes",
    ]);

    // BUG-01: 0-warning row keeps compact 2-line clamp; multi-warning row dynamically expands Notes.
    const readyNotes = readyRow.getByTestId("cause-list-hearing-notes");
    const warnNotes = warnRow.getByTestId("cause-list-hearing-notes");
    await expect(readyNotes).toHaveAttribute("data-note-line-clamp", "2");

    await expect
      .poll(async () => Number((await warnNotes.getAttribute("data-note-line-clamp")) || "0"), {
        timeout: 10_000,
        message: "BUG-01: Multi-warning row Notes clamp must expand beyond 2 lines",
      })
      .toBeGreaterThan(2);

    const readyBox = await readyNotes.boundingBox();
    const warnBox = await warnNotes.boundingBox();
    const warningsBox = await warnRow.getByTestId("cause-list-warnings-cell").boundingBox();
    expect(readyBox && warnBox && warningsBox, "Bounding boxes must be measured").toBeTruthy();
    if (!readyBox || !warnBox || !warningsBox) throw new Error("Missing bounding boxes");

    expect(readyBox.height, "0-warning row Notes stays compact (<64px)").toBeLessThan(64);
    expect(
      warnBox.height,
      `BUG-01: Multi-warning row Notes height (${warnBox.height}px) must exceed 0-warning row (${readyBox.height}px)`,
    ).toBeGreaterThan(readyBox.height + 16);

    // Read more button on Ready row opens complete dialog with full note
    await readyRow.getByTestId("cause-list-note-read-more").click();
    const dialog = page.getByTestId("cause-list-note-detail-dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(longNote);
    await page.keyboard.press("Escape");

    // -------------------------------------------------------------------------
    // BUG-02: Global Title Case table headers across core modules (no uppercase)
    // -------------------------------------------------------------------------
    await page.goto(`${cfg.webBase}/app/matters`);
    await assertTableHeadersTitleCase(page, "Matters", [
      "Code",
      "Matter",
      "Next Hearing",
      "Interim / Stay",
      "Status",
    ]);

    await page.goto(`${cfg.webBase}/app/notices`);
    await assertTableHeadersTitleCase(page, "Notices", [
      "Notice",
      "Dates",
      "Linked Matters",
      "Status & Owner",
      "Actions",
    ]);

    if (cfg.isLoopback) {
      const cRes = await request.post(`${cfg.apiBase}/api/clients/`, {
        headers: auth.headers,
        data: { name: `Dec24 Client ${tag}`, client_type: "corporate" },
      });
      expect(cRes.status(), `Seed client failed: ${await cRes.text()}`).toBe(200);
      const ocRes = await request.post(`${cfg.apiBase}/api/outside-counsel/profiles`, {
        headers: auth.headers,
        data: { name: `Dec24 Counsel ${tag}`, firm_city: "Mumbai", practice_areas: ["Litigation"] },
      });
      expect(ocRes.status(), `Seed outside counsel failed: ${await ocRes.text()}`).toBe(200);
    }

    await page.goto(`${cfg.webBase}/app/clients`);
    await assertTableHeadersTitleCase(page, "Clients", [
      "Client",
      "Type",
      "Primary Contact",
      "Location",
      "KYC Status",
    ]);

    await page.goto(`${cfg.webBase}/app/outside-counsel`);
    await assertTableHeadersTitleCase(page, "Outside Counsel", [
      "Counsel",
      "Practice",
      "Active Matters",
      "Approved Spend",
      "Panel",
      "Actions",
    ]);

    // Mobile 393x851 viewport check on Cause List (zero horizontal overflow)
    await page.setViewportSize({ width: 393, height: 851 });
    await page.goto(`${cfg.webBase}/app/cause-list?date=${futureDate}`);
    await expect(page.getByRole("heading", { level: 1, name: /Cause list/i })).toBeVisible({
      timeout: 20_000,
    });
    const overflowPx = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflowPx, "Phone viewport must not overflow horizontally").toBeLessThanOrEqual(4);
  } finally {
    for (const item of cleanupHearings) {
      await request
        .delete(`${cfg.apiBase}/api/matters/${item.matterId}/hearings/${item.hearingId}`, {
          headers: auth.headers,
        })
        .catch(() => {});
    }
    for (const matterId of cleanupMatterIds) {
      await disposeSyntheticMatter(request, cfg, auth.headers, matterId).catch(() => {});
    }
  }
}

/**
 * Test 2: BUG-03 (IP Client Portal & Admin portal sibling strict Client Name validation)
 * and BUG-04 (Madrid Portfolio Intake full field-level validation).
 * @param {{ page: Page; request: APIRequestContext }} args
 */
async function ipClientPortalAndMadridIntakeValidation({ page, request }) {
  const cfg = await loadConfig(request);
  const auth = await apiAuth(request, cfg);

  await page.setViewportSize({ width: 1366, height: 860 });
  await signInThroughUi(page, cfg);

  // Ensure at least one IP docket exists on fresh local CI tenants so the Client Portal form is enabled.
  let docketId = "";
  const docketsRes = await request.get(`${cfg.apiBase}/api/ip/dockets?limit=5`, {
    headers: auth.headers,
  });
  expect(docketsRes.status(), `Fetch IP dockets failed: ${await docketsRes.text()}`).toBe(200);
  const docketsBody = await docketsRes.json();
  const existingDockets = Array.isArray(docketsBody.dockets) ? docketsBody.dockets : [];
  if (existingDockets.length > 0) {
    docketId = existingDockets[0].id;
  } else if (cfg.isLoopback) {
    const tag = runId().slice(0, 6);
    const mark = `DEC24MARK${tag.toUpperCase()}`;
    const createDocketRes = await request.post(`${cfg.apiBase}/api/ip/dockets`, {
      headers: auth.headers,
      data: {
        title: `Dec24 Validation Docket ${tag}`,
        restricted: false,
        particulars: {
          mark_kind: "word",
          representation: {
            text: mark,
            evidence_reference: `fixture:${mark.toLowerCase()}`,
          },
          classes: [{ class_number: 9, specification: "Downloadable legal software" }],
          use_priority: null,
          parties: [{ role: "applicant", name: "Aster Legal LLP" }],
          agent: null,
          filing_manifest: [
            {
              key: "representation",
              label: "Mark representation",
              required: true,
              evidence_reference: `fixture:${mark.toLowerCase()}`,
            },
          ],
        },
      },
    });
    expect(createDocketRes.status(), `Seed IP docket failed: ${await createDocketRes.text()}`).toBe(201);
    docketId = (await createDocketRes.json()).id;
  }

  // -------------------------------------------------------------------------
  // BUG-03: IP Client Portal Client Name validation (UI + Server 422)
  // -------------------------------------------------------------------------
  await page.goto(`${cfg.webBase}/app/ip/client-portal`);
  await expect(page.getByRole("heading", { level: 1, name: /Client portal/i })).toBeVisible({
    timeout: 20_000,
  });

  let invitePostCount = 0;
  page.on("request", (req) => {
    if (req.url().includes("/api/admin/portal/invitations") && req.method() === "POST") {
      invitePostCount += 1;
    }
  });

  const clientNameInput = page.locator("#ip-client-name");
  const clientEmailInput = page.locator("#ip-client-email");
  await expect(clientNameInput).toBeVisible();
  await clientEmailInput.fill("dec24-invalid-test@example.com");

  const docketSelect = page.getByRole("combobox", { name: "IP docket" });
  if (docketId && (await docketSelect.isEnabled())) {
    await docketSelect.selectOption(docketId);
  }
  const shareNoDocs = page.getByRole("checkbox", { name: /this client will see no documents/i });
  if (await shareNoDocs.isVisible()) {
    await shareNoDocs.check();
  }

  for (const badName of ["123456789", "@@@@", "^^$%^"]) {
    await clientNameInput.fill(badName);
    const grantBtn = page.getByRole("button", { name: "Grant access" });
    if (await grantBtn.isEnabled()) {
      await grantBtn.click();
    }
    await expect(
      page.getByTestId("ip-client-name-error"),
      `BUG-03: "${badName}" must show inline Client name validation error`,
    ).toBeVisible();
    await expect(clientNameInput).toHaveAttribute("aria-invalid", "true");
  }
  expect(invitePostCount, "BUG-03: invalid client names must never trigger invite API calls").toBe(0);

  // Server-side 422 defense-in-depth check (creates zero records)
  for (const badName of ["123456789", "@@@@", "^^$%^"]) {
    const apiRes = await request.post(`${cfg.apiBase}/api/admin/portal/invitations`, {
      headers: auth.headers,
      data: {
        email: "dec24-invalid-api@example.com",
        full_name: badName,
        role: "client",
        ip_docket_ids: [docketId || "00000000-0000-0000-0000-000000000001"],
      },
    });
    expect(apiRes.status(), `BUG-03 API must return 422 for "${badName}"`).toBe(422);
  }

  // BUG-03 sibling: Admin External Portal Access invite form also rejects numeric/symbol-only names
  await page.goto(`${cfg.webBase}/app/admin`);
  const adminPortalName = page.getByTestId("portal-invite-name");
  if (await adminPortalName.isVisible()) {
    await adminPortalName.fill("123456789");
    await expect(page.getByTestId("portal-invite-name-error")).toBeVisible();
    await expect(adminPortalName).toHaveAttribute("aria-invalid", "true");
  }

  // -------------------------------------------------------------------------
  // BUG-04: International Trademarks / Madrid Portfolio Intake validation
  // -------------------------------------------------------------------------
  await page.goto(`${cfg.webBase}/app/ip/madrid`);
  await expect(page.getByRole("heading", { level: 1, name: /Madrid/i })).toBeVisible({
    timeout: 20_000,
  });

  let madridPostCount = 0;
  page.on("request", (req) => {
    if (req.url().includes("/api/ip/international-registrations") && req.method() === "POST") {
      madridPostCount += 1;
    }
  });

  await page.getByRole("button", { name: "New record" }).click();
  await page.getByLabel("Direction").selectOption("inbound");

  await page.locator("#madrid-docket-title").fill("123456789");
  await page.locator("#madrid-mark").fill("@#$%^&*");
  await page.locator("#madrid-holder").fill("123456789");
  await page.locator("#madrid-wipo-reference").fill("123456789");
  await page.locator("#madrid-source-url").fill("12345678");
  await page.locator("#madrid-source-reference").fill("@#$%^&*");
  await page.locator("#madrid-goods-9").fill("123456789");

  await page.getByRole("button", { name: "Create record" }).click();

  for (const errorTestId of [
    "madrid-docket-title-error",
    "madrid-mark-error",
    "madrid-holder-error",
    "madrid-wipo-reference-error",
    "madrid-source-url-error",
    "madrid-source-reference-error",
    "madrid-goods-9-error",
  ]) {
    await expect(
      page.getByTestId(errorTestId),
      `BUG-04: ${errorTestId} must be visible on malformed Madrid intake input`,
    ).toBeVisible();
  }
  expect(madridPostCount, "BUG-04: malformed Madrid intake must never submit to API").toBe(0);

  // Server-side 422 defense-in-depth check (creates zero records)
  const badMadridRes = await request.post(`${cfg.apiBase}/api/ip/international-registrations`, {
    headers: auth.headers,
    data: {
      docket_title: "123456789",
      record_kind: "international_registration",
      direction: "inbound",
      wipo_reference: "123456789",
      holder_name: "@#$%^&*",
      mark_name: "123456789",
      classes: [9],
      goods_services: { "9": "123456789" },
      source_url: "12345678",
      source_reference: "@#$%^&*",
      source_retrieved_at: "2026-12-24T06:00:00Z",
    },
  });
  expect(badMadridRes.status(), "BUG-04 API must return 422 for malformed Madrid intake").toBe(422);
}

module.exports = {
  causeListDynamicNotesGlobalTableHeadersAndSidebarHygiene,
  ipClientPortalAndMadridIntakeValidation,
};
