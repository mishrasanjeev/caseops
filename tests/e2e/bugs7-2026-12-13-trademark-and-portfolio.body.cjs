// @ts-check
// Run-only bodies for bugs7-2026-12-13-trademark-and-portfolio.spec.ts.
"use strict";

const { randomBytes } = require("node:crypto");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { expect } = require("@playwright/test");
const { localTransportHeaders, noPaidProviderHeaders } = require("./support/cost-controls");
const { e2eEnv, repoRoot } = require("./support/env");
const { loadJSZip } = require("./support/external-journey-loaders");
const { expectProvisionedDocumentTaxonomy } = require("./support/ip-document-taxonomy");
const { runLocalPythonFixture } = require("./support/local-python-fixture");
const { runId } = require("./support/run-id");

/** @typedef {import("@playwright/test").Page} Page */
/** @typedef {import("@playwright/test").APIRequestContext} APIRequestContext */
/** @typedef {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page" | "request">} PageAndRequest */

/** @typedef {{ webBase: string; apiBase: string; slug: string; email: string; password: string; localBootstrapped: boolean }} Bugs7Config */
/** @typedef {{ access_token: string; company: { id: string; slug: string }; membership: { id: string; role: string } }} LoginPayload */
/** @typedef {{ id: string; matter_code: string; title: string; status: string; updated_at: string }} MatterSummary */

/** @type {Bugs7Config | null} */
let cachedLoopbackConfig = null;
/** @type {Set<string>} */
const preparedWorkspaces = new Set();

/** @param {string} rawUrl */
function isLoopbackHost(rawUrl) {
  const host = new URL(rawUrl).hostname;
  return host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
}

/**
 * Resolve target URLs and credentials. On non-loopback targets (staging/prod),
 * CASEOPS_RAM_PROD_PASSWORD is strictly required. On loopback CI targets where
 * CASEOPS_RAM_PROD_PASSWORD is unset, bootstrap one ephemeral company per worker.
 * @param {APIRequestContext} request
 * @returns {Promise<Bugs7Config>}
 */
async function loadConfig(request) {
  const webBase = (process.env.CASEOPS_WEB_BASE_URL || "http://localhost:3100").replace(/\/$/, "");
  const apiBase = (
    process.env.CASEOPS_API_BASE_URL ||
    process.env.PROD_API_BASE_URL ||
    `http://127.0.0.1:${process.env.CASEOPS_E2E_API_PORT || "8000"}`
  ).replace(/\/$/, "");
  const isLoopback = isLoopbackHost(webBase) && isLoopbackHost(apiBase);
  const slug = (process.env.CASEOPS_RAM_PROD_SLUG || "test-legal").trim();
  const email = (process.env.CASEOPS_RAM_PROD_EMAIL || "ram@testfirm.com").trim();
  const password = (process.env.CASEOPS_RAM_PROD_PASSWORD || "").trim();
  if (password) {
    return { webBase, apiBase, slug, email, password, localBootstrapped: false };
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
  const ciSlug = `bugs7-tm-${tag}`;
  const ciEmail = `owner-${ciSlug}@example.com`;
  const ciPassword = `Bugs7Tm!${randomBytes(6).toString("hex")}`;
  const resp = await request.post(`${apiBase}/api/bootstrap/company`, {
    headers: noPaidProviderHeaders,
    data: {
      company_name: `Bugs7 Trademark CI ${tag}`,
      company_slug: ciSlug,
      company_type: "law_firm",
      owner_full_name: "Bugs7 Trademark Owner",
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
  };
  return cachedLoopbackConfig;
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

/** @param {string} label */
function minimalPdfBuffer(label) {
  return Buffer.from(
    `%PDF-1.4\n1 0 obj <<>> endobj\n% ${label}\ntrailer <<>>\n%%EOF\n`,
    "utf-8",
  );
}

/**
 * Grant loopback IP workspace entitlement to a freshly bootstrapped CI tenant.
 * @param {Bugs7Config} cfg
 * @param {LoginPayload} actor
 */
async function grantLocalIpEntitlement(cfg, actor) {
  if (!cfg.localBootstrapped || !isLoopbackHost(cfg.webBase) || !isLoopbackHost(cfg.apiBase)) {
    throw new Error("Local IP entitlement grant requires a freshly bootstrapped loopback tenant.");
  }
  const database = (process.env.CASEOPS_E2E_DATABASE_URL || "").trim() || e2eEnv.CASEOPS_DATABASE_URL;
  const python =
    (process.env.CASEOPS_E2E_PYTHON || "").trim() ||
    path.join(
      repoRoot,
      "apps",
      "api",
      ".venv",
      process.platform === "win32" ? "Scripts/python.exe" : "bin/python",
    );
  const script = [
    "import os",
    "from pathlib import Path",
    "from sqlalchemy.engine import make_url",
    "url=make_url(os.environ['CASEOPS_DATABASE_URL'])",
    "assert not url.query",
    "assert ((url.drivername=='postgresql+psycopg' and url.host in {'localhost','127.0.0.1','::1'} and url.database) or (url.drivername=='sqlite+pysqlite' and Path(url.database).is_absolute() and Path(url.database).resolve().is_relative_to(Path.cwd().resolve()))) or (callable(globals().get('__caseops_is_owned_fixture_database__')) and __caseops_is_owned_fixture_database__(os.environ['CASEOPS_DATABASE_URL']))",
    "from caseops_api.db.models import BillingSubscription, Company, CompanyMembership",
    "from caseops_api.db.session import get_session_factory",
    "with get_session_factory()() as session:",
    "    company=session.get(Company, os.environ['CASEOPS_E2E_COMPANY_ID'])",
    "    assert company is not None and company.slug == os.environ['CASEOPS_E2E_COMPANY_SLUG'] and company.slug.startswith('bugs7-')",
    "    owner=session.get(CompanyMembership, os.environ['CASEOPS_E2E_MEMBERSHIP_ID'])",
    "    assert owner is not None and owner.company_id == company.id and owner.is_active and owner.role == 'owner'",
    "    session.add(BillingSubscription(company_id=company.id, status='manual_active', segment='law_firm', source='bugs7_e2e_local_fixture', externally_billable=False, entitlement_overrides_json={'ip_workspace': True}))",
    "    session.commit()",
  ].join("\n");
  const result = await runLocalPythonFixture(python, ["-c", script], {
    cwd: repoRoot,
    encoding: "utf8",
    timeout: 60_000,
    env: {
      ...process.env,
      ...e2eEnv,
      CASEOPS_DATABASE_URL: database,
      CASEOPS_LLM_PROVIDER: "mock",
      CASEOPS_EMBEDDING_PROVIDER: "mock",
      CASEOPS_E2E_COMPANY_ID: actor.company.id,
      CASEOPS_E2E_COMPANY_SLUG: actor.company.slug,
      CASEOPS_E2E_MEMBERSHIP_ID: actor.membership.id,
      PYTHONPATH: path.join(repoRoot, "apps", "api", "src"),
    },
  });
  expect(result.status, `Local IP entitlement grant failed: ${result.stderr}`).toBe(0);
}

/** @param {Page} page @param {Bugs7Config} cfg */
async function signInThroughUi(page, cfg) {
  await page.setExtraHTTPHeaders(localTransportHeaders(cfg.webBase));
  await page.goto(`${cfg.webBase}/sign-in`);
  await page.locator("#company-slug").fill(cfg.slug);
  await page.locator("#email").fill(cfg.email);
  await page.locator("#password").fill(cfg.password);
  await page.getByRole("button", { name: /^Sign in$/ }).click();
  await page.waitForURL(/\/app(?:[/?]|$)/);
}

/** @param {APIRequestContext} request @param {Bugs7Config} cfg */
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
 * Ensure the IP workspace is enabled and its document taxonomy is provisioned.
 * @param {APIRequestContext} request
 * @param {Bugs7Config} cfg
 * @param {LoginPayload} actor
 * @param {Record<string, string>} headers
 */
async function ensureIpWorkspaceReady(request, cfg, actor, headers) {
  const key = `${cfg.apiBase}:${actor.company.id}`;
  if (preparedWorkspaces.has(key)) return;

  const initialRes = await request.get(`${cfg.apiBase}/api/ip/readiness`, { headers });
  expect(initialRes.status(), await initialRes.text()).toBe(200);
  let readiness = await initialRes.json();

  if (!readiness.workspace_available || !readiness.manual_docketing_available) {
    if (!cfg.localBootstrapped) {
      throw new Error(
        `IP workspace is not enabled on target tenant ${actor.company.slug}; refusing to mutate configuration.`,
      );
    }
    await grantLocalIpEntitlement(cfg, actor);
    const configured = await request.put(`${cfg.apiBase}/api/ip/workspace/configuration`, {
      headers,
      data: {
        expected_version: readiness.configuration_status?.configuration?.version ?? null,
        enabled_asset_types: ["trademark"],
        jurisdictions: ["IN"],
        offices: ["IP India"],
        timezone: "Asia/Kolkata",
        holiday_calendar_key: "bugs7-e2e-calendar",
        working_day_policy: { working_weekdays: [0, 1, 2, 3, 4] },
        document_taxonomy_version: "ip-taxonomy-2026.1",
        event_catalog_version: "ip-events-v1",
        deadline_rule_versions: { IN: "2026.1" },
        notification_channels: ["in_app"],
        critical_event_policy: { escalation_after_minutes: 30 },
        escalation_owner_membership_id: actor.membership.id,
        provider_keys: [],
        provider_terms_version: null,
        accept_provider_terms: false,
      },
    });
    expect(configured.status(), await configured.text()).toBe(200);
    const configBody = await configured.json();
    const enabled = await request.post(`${cfg.apiBase}/api/ip/workspace/enable`, {
      headers,
      data: {
        expected_config_version: configBody.configuration.version,
        enabled_automations: [],
      },
    });
    expect(enabled.status(), await enabled.text()).toBe(200);

    const verifyRes = await request.get(`${cfg.apiBase}/api/ip/readiness`, { headers });
    expect(verifyRes.status(), await verifyRes.text()).toBe(200);
    readiness = await verifyRes.json();
  }

  expect(readiness.workspace_available, "IP workspace must be available").toBe(true);
  expect(readiness.manual_docketing_available, "Manual IP docketing must be available").toBe(true);
  await expectProvisionedDocumentTaxonomy(request, cfg.apiBase, headers, ["evidence"]);
  preparedWorkspaces.add(key);
}

/**
 * Create a synthetic manual trademark application through the canonical API.
 * @param {APIRequestContext} request
 * @param {Bugs7Config} cfg
 * @param {Record<string, string>} headers
 * @param {{
 *   title: string;
 *   markText: string;
 *   filingPhase?: "draft" | "pre_filing" | "filed";
 *   matterId?: string | null;
 *   applicationNumber?: string | null;
 *   restricted?: boolean;
 * }} opts
 */
async function createManualTrademark(request, cfg, headers, opts) {
  const res = await request.post(`${cfg.apiBase}/api/ip/trademark-applications/manual`, {
    headers,
    data: {
      title: opts.title,
      matter_id: opts.matterId ?? null,
      restricted: opts.restricted ?? false,
      asset_title: opts.markText,
      jurisdiction: "IN",
      office: "IP India",
      filing_phase: opts.filingPhase ?? "pre_filing",
      source_pending_identifier_allocation: false,
      application_number: opts.applicationNumber
        ? {
            raw_value: opts.applicationNumber,
            source: "manual",
            effective_from: isoDateOffset(0),
            is_primary: true,
          }
        : null,
      particulars: {
        form_key: "TM-A",
        form_version: "2026.1",
        mark_kind: "word",
        representation: { text: opts.markText, evidence_reference: "attachment:mark-specimen-2026" },
        classes: [{ class_number: 35, specification: "Advertising and retail services" }],
        use_priority: null,
        parties: [{ role: "applicant", name: "Meridian Retail Private Limited" }],
        agent: null,
        filing_manifest: [
          {
            key: "representation",
            label: "Mark representation",
            required: true,
            evidence_reference: "attachment:mark-specimen-2026",
          },
        ],
      },
    },
  });
  expect(res.status(), `Manual trademark creation failed: ${await res.text()}`).toBe(201);
  return /** @type {{ docket: { id: string; title: string; current_version: number; lifecycle_version: number }; application: { id: string; version: number } }} */ (
    await res.json()
  );
}

/**
 * @param {APIRequestContext} request
 * @param {Bugs7Config} cfg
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
 * Compute a local datetime-local string offset by minutes from the browser's current clock.
 * @param {Page} page
 * @param {number} offsetMinutes
 * @returns {Promise<string>}
 */
async function browserLocalDateTime(page, offsetMinutes) {
  return page.evaluate((delta) => {
    const dt = new Date(Date.now() + delta * 60_000);
    const pad = (/** @type {number} */ n) => String(n).padStart(2, "0");
    return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
  }, offsetMinutes);
}

/**
 * Build a minimal valid CSV buffer.
 * @param {string[][]} rows
 * @returns {Buffer}
 */
function csvBuffer(rows) {
  return Buffer.from(
    rows.map((row) => row.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(",")).join("\r\n"),
    "utf-8",
  );
}

/**
 * Build a unique valid XLSX buffer from the pinned synthetic workbook fixture.
 * @param {Page} page
 * @param {string} markName
 * @returns {Promise<Buffer>}
 */
async function buildXlsxBuffer(page, markName) {
  const fixturePath = path.join(repoRoot, "tests", "e2e", "fixtures", "ip-portfolio-native-dates-20261013.xlsx");
  const zip = await loadJSZip().loadAsync(readFileSync(fixturePath));
  const sheet = zip.file("xl/worksheets/sheet1.xml");
  if (!sheet) throw new Error("Pinned synthetic XLSX worksheet is missing.");
  const sourceXml = await sheet.async("string");
  const updatedXml = await page.evaluate(
    ({ xml, mark }) => {
      const doc = new DOMParser().parseFromString(xml, "application/xml");
      if (doc.querySelector("parsererror")) throw new Error("Pinned XLSX XML could not be parsed.");
      const cell = doc.querySelector('c[r="A2"] is t');
      if (!cell) throw new Error("Pinned XLSX mark cell A2 was not found.");
      cell.textContent = mark;
      return new XMLSerializer().serializeToString(doc);
    },
    { xml: sourceXml, mark: markName },
  );
  zip.file("xl/worksheets/sheet1.xml", updatedXml);
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

/**
 * Test 1: BUG-012, BUG-005, BUG-001, BUG-004, BUG-002.
 * @param {PageAndRequest} fixtures
 */
async function sidebarBrandNiceClassValidationDuplicateAndPortfolioSearch({ page, request }) {
  const cfg = await loadConfig(request);
  const { actor, headers } = await apiAuth(request, cfg);
  await ensureIpWorkspaceReady(request, cfg, actor, headers);

  const tag = runId();
  const digits = tag.replace(/\D/g, "").slice(-6);
  const docketTitle = `Aurelia Botanicals Trademark ${tag}`;
  const markText = `AURELIA${digits}`;
  const appNumber = `TM2026${digits}`;

  await page.setViewportSize({ width: 1440, height: 900 });
  await signInThroughUi(page, cfg);

  // BUG-012: Sidebar CaseOps logo/name is non-interactive (no <a href="/">) and keeps URL on /app.
  await expect(page).toHaveURL(/\/app(?:\/)?$/);
  const sidebar = page.getByTestId("app-sidebar");
  await expect(sidebar).toBeVisible();
  await expect(sidebar.locator('a[href="/"]')).toHaveCount(0);
  await sidebar.getByText("CaseOps", { exact: true }).click();
  expect(new URL(page.url()).pathname).toBe("/app");

  // Open /app/ip and the New trademark panel.
  await page.goto(`${cfg.webBase}/app/ip`);
  await page.locator("#ip-new-trademark-toggle").click();
  const panel = page.getByTestId("ip-new-trademark-panel");
  await expect(panel).toBeVisible();

  // BUG-005: NiceClassPicker listbox stays open while dragging/scrolling the <ul role="listbox"> scrollbar.
  const classInput = panel.getByRole("combobox", { name: "Nice class, row 1" });
  await expect(classInput).toBeEnabled();
  await classInput.click();
  const listbox = panel.locator("#ip-tm-class-0-listbox");
  await expect(listbox).toBeVisible();
  await listbox.scrollIntoViewIfNeeded();
  const box = await listbox.boundingBox();
  expect(box, "Nice class listbox must have a visible bounding box").not.toBeNull();
  const scrollbarInfo = await listbox.evaluate((el) => {
    const htmlEl = /** @type {HTMLElement} */ (el);
    return {
      offsetWidth: htmlEl.offsetWidth,
      clientWidth: htmlEl.clientWidth,
      scrollHeight: htmlEl.scrollHeight,
      clientHeight: htmlEl.clientHeight,
    };
  });
  expect(scrollbarInfo.scrollHeight).toBeGreaterThan(scrollbarInfo.clientHeight);
  if (box && scrollbarInfo.offsetWidth > scrollbarInfo.clientWidth) {
    // Classic scrollbar present: drag inside the actual scrollbar track (never inside <li> text).
    const scrollbarWidth = scrollbarInfo.offsetWidth - scrollbarInfo.clientWidth;
    const trackX = box.x + scrollbarInfo.clientWidth + Math.max(2, scrollbarWidth / 2);
    await page.mouse.move(trackX, box.y + 24);
    await page.mouse.down();
    await page.mouse.move(trackX, box.y + Math.min(180, box.height - 12));
    await page.mouse.up();
  } else {
    // Overlay scrollbar: verify null-relatedTarget blur (the exact scrollbar-click bug) does not close the listbox.
    await classInput.evaluate((el) => el.blur());
  }
  await expect(listbox, "Nice class listbox must remain open during scrollbar drag and blur").toBeVisible();
  await listbox.hover();
  await page.mouse.wheel(0, 400);
  await expect
    .poll(
      async () =>
        listbox.evaluate((el) => {
          if (el.scrollTop === 0) el.scrollTop = 240;
          return el.scrollTop;
        }),
      { message: "Nice class listbox must actually scroll" },
    )
    .toBeGreaterThan(0);
  await expect(listbox, "Nice class listbox must remain open after scrolling").toBeVisible();
  await classInput.fill("35");
  await listbox.getByRole("option", { name: /^Class 35, services:/ }).click();
  await expect(panel.locator("#ip-tm-class-0-selected-description")).toContainText("Class 35");

  // Fill remaining valid fields so BUG-004 identifier validation is isolated cleanly.
  await panel.locator("#ip-tm-title").fill(docketTitle);
  await panel.locator("#ip-tm-mark").fill(markText);
  await panel.locator("#ip-tm-spec-0").fill("Online retail and business management services");
  await panel.locator("#ip-tm-applicant").fill("Aurelia Botanicals Private Limited");
  await panel.locator("#ip-tm-evidence").fill("attachment:aurelia-specimen-2026");

  const appNoInput = panel.locator("#ip-tm-application-number");
  const createBtn = panel.getByRole("button", { name: "Create application" });

  // BUG-004: Reject symbol-only, mixed garbage, and spaces-only identifiers; accept pure numeric and alphanumeric.
  for (const invalidId of ["@@@@####", "@@@123###", "   "]) {
    await appNoInput.fill(invalidId);
    await expect(panel.locator("#ip-tm-application-number-error")).toBeVisible();
    await expect(createBtn).toBeDisabled();
  }

  await appNoInput.fill("5432109");
  await expect(panel.locator("#ip-tm-application-number-error")).toHaveCount(0);
  await expect(createBtn).toBeEnabled();

  await appNoInput.fill(appNumber);
  await expect(panel.locator("#ip-tm-application-number-error")).toHaveCount(0);
  await expect(createBtn).toBeEnabled();

  // BUG-001: Create trademark docket, then trigger duplicate warning and explicit override.
  const firstCreatePromise = page.waitForResponse(
    (res) =>
      res.url().includes("/api/ip/trademark-applications/manual") &&
      res.request().method() === "POST",
  );
  await createBtn.click();
  const firstCreateRes = await firstCreatePromise;
  expect(firstCreateRes.status(), await firstCreateRes.text()).toBe(201);
  const firstCreated = await firstCreateRes.json();
  const firstDocketId = /** @type {string} */ (firstCreated.docket.id);
  await expect(page.locator("#ip-docket-title")).toContainText(docketTitle);

  // Re-open New trademark and submit identical details -> must trigger 409 duplicate warning banner.
  await page.locator("#ip-new-trademark-toggle").click();
  await expect(panel).toBeVisible();
  await panel.locator("#ip-tm-title").fill(docketTitle);
  await panel.locator("#ip-tm-mark").fill(markText);
  const dupClassInput = panel.getByRole("combobox", { name: "Nice class, row 1" });
  await dupClassInput.click();
  await dupClassInput.fill("35");
  await panel.locator("#ip-tm-class-0-listbox").getByRole("option", { name: /^Class 35, services:/ }).click();
  await panel.locator("#ip-tm-spec-0").fill("Online retail and business management services");
  await panel.locator("#ip-tm-applicant").fill("Aurelia Botanicals Private Limited");
  await panel.locator("#ip-tm-evidence").fill("attachment:aurelia-specimen-2026");
  await panel.locator("#ip-tm-application-number").fill(appNumber);

  const dupBlockPromise = page.waitForResponse(
    (res) =>
      res.url().includes("/api/ip/trademark-applications/manual") &&
      res.request().method() === "POST",
  );
  await panel.getByRole("button", { name: "Create application" }).click();
  const dupBlockRes = await dupBlockPromise;
  expect(dupBlockRes.status(), "Identical trademark docket must return 409 conflict").toBe(409);

  const dupWarning = panel.getByTestId("ip-tm-duplicate-warning");
  await expect(dupWarning).toBeVisible();
  await expect(dupWarning).toContainText("Possible duplicate trademark docket detected");

  // Confirm explicit duplicate creation succeeds.
  const dupOverridePromise = page.waitForResponse(
    (res) =>
      res.url().includes("/api/ip/trademark-applications/manual") &&
      res.request().method() === "POST",
  );
  await dupWarning.getByRole("button", { name: "Create duplicate anyway" }).click();
  const dupOverrideRes = await dupOverridePromise;
  expect(dupOverrideRes.status(), await dupOverrideRes.text()).toBe(201);
  await expect(panel).toHaveCount(0);

  // BUG-002: Portfolio search bar directly below Portfolio heading filters by title, mark, and partial identifier.
  const portfolioSearch = page.locator("#ip-portfolio-search");
  await expect(portfolioSearch).toBeVisible();
  const portfolioHeading = page.getByRole("heading", { name: "Portfolio", exact: true });
  await expect(portfolioHeading).toBeVisible();
  const headingBox = await portfolioHeading.boundingBox();
  const searchBox = await portfolioSearch.boundingBox();
  expect(headingBox && searchBox && searchBox.y >= headingBox.y).toBe(true);

  await portfolioSearch.fill(docketTitle);
  await expect(page.getByTestId(`ip-docket-${firstDocketId}`)).toBeVisible();

  await portfolioSearch.fill(markText);
  await expect(page.getByTestId(`ip-docket-${firstDocketId}`)).toBeVisible();

  await portfolioSearch.fill(appNumber.slice(0, 8));
  await expect(page.getByTestId(`ip-docket-${firstDocketId}`)).toBeVisible();

  await portfolioSearch.fill(`NoMatchingDocketXYZ${tag}`);
  await expect(page.getByText(/No IP dockets match/i)).toBeVisible();
  await page.getByRole("button", { name: "Clear portfolio search" }).click();
  await expect(page.getByTestId(`ip-docket-${firstDocketId}`)).toBeVisible();
}

/**
 * Test 2: BUG-006, BUG-011, BUG-008, BUG-007.
 * @param {PageAndRequest} fixtures
 */
async function documentsValidationBulkPreviewFilingRecordAndLifecycle({ page, request }) {
  const cfg = await loadConfig(request);
  const { actor, headers } = await apiAuth(request, cfg);
  await ensureIpWorkspaceReady(request, cfg, actor, headers);

  const tag = runId();
  const created = await createManualTrademark(request, cfg, headers, {
    title: `Kaveri Spices Filing Docket ${tag}`,
    markText: `KAVERI ${tag.slice(-6)}`,
    filingPhase: "pre_filing",
  });
  const docketId = created.docket.id;
  const applicationId = created.application.id;

  await page.setViewportSize({ width: 1440, height: 900 });
  await signInThroughUi(page, cfg);

  // BUG-006: Document upload metadata validation + real PDF upload on /app/ip?docket=...&tab=documents.
  await page.goto(`${cfg.webBase}/app/ip?docket=${encodeURIComponent(docketId)}&tab=documents`);
  const docWorkspace = page.getByTestId("ip-document-workspace");
  await expect(docWorkspace).toBeVisible();

  // Reject spaces-only and symbol-only Title, Application number, Proceeding number, and invalid Document date.
  await docWorkspace.locator("#ip-document-title").fill("   ");
  await expect(docWorkspace.locator("#ip-document-title-error")).toBeVisible();
  await docWorkspace.locator("#ip-document-title").fill("@@@@####");
  await expect(docWorkspace.locator("#ip-document-title-error")).toBeVisible();
  await docWorkspace.locator("#ip-document-title").fill(`Filing Receipt ${tag}`);
  await expect(docWorkspace.locator("#ip-document-title-error")).toHaveCount(0);

  await docWorkspace.locator("#ip-document-application").fill("@@@@####");
  await expect(docWorkspace.locator("#ip-document-application-error")).toBeVisible();
  await docWorkspace.locator("#ip-document-application").fill("");
  await expect(docWorkspace.locator("#ip-document-application-error")).toHaveCount(0);

  await docWorkspace.locator("#ip-document-proceeding-number").fill("@@@@####");
  await expect(docWorkspace.locator("#ip-document-proceeding-number-error")).toBeVisible();
  await docWorkspace.locator("#ip-document-proceeding-number").fill("");
  await expect(docWorkspace.locator("#ip-document-proceeding-number-error")).toHaveCount(0);

  await docWorkspace.locator("#ip-document-date").fill("1700-01-01");
  await expect(docWorkspace.locator("#ip-document-date-error")).toBeVisible();
  await docWorkspace.locator("#ip-document-date").fill(isoDateOffset(0));
  await expect(docWorkspace.locator("#ip-document-date-error")).toHaveCount(0);

  // Upload a real PDF linked to the pre-filing trademark docket.
  await docWorkspace.locator("#ip-document-file").setInputFiles({
    name: `tm-filing-receipt-${tag}.pdf`,
    mimeType: "application/pdf",
    buffer: minimalPdfBuffer(`filing-receipt-${tag}`),
  });
  const taxonomySelect = docWorkspace.locator("#ip-document-taxonomy");
  await expect(taxonomySelect).toBeEnabled();
  await taxonomySelect.selectOption("evidence");
  await expect(docWorkspace.locator("#ip-document-docket")).toHaveValue(docketId);

  await docWorkspace.getByRole("button", { name: "Preview controlled name" }).click();
  await expect(docWorkspace.getByText("Controlled name preview", { exact: true })).toBeVisible();

  const uploadPromise = page.waitForResponse(
    (res) =>
      new URL(res.url()).pathname === "/api/ip/documents/upload" &&
      res.request().method() === "POST",
  );
  await docWorkspace.getByRole("button", { name: "Upload reviewed document" }).click();
  const uploadRes = await uploadPromise;
  expect(uploadRes.status(), await uploadRes.text()).toBe(200);
  const uploadBody = await uploadRes.json();
  expect(uploadBody.outcome).toBe("created");
  const uploadedDocId = /** @type {string} */ (uploadBody.document.id);

  // BUG-011: Click/open the uploaded document card, select a bulk classification, preview without stalling.
  const docCard = docWorkspace.getByTestId(`ip-document-${uploadedDocId}`);
  await expect(docCard).toBeVisible();
  await docCard.click();
  await expect(docCard).toHaveAttribute("data-focused", "true");

  const bulkCard = docWorkspace.getByTestId("ip-bulk-classification");
  await expect(bulkCard.getByTestId("ip-bulk-selection-summary")).toContainText("1 opened document selected");

  const bulkSelect = bulkCard.locator("#ip-bulk-taxonomy");
  const targetBulkKey = await bulkSelect.evaluate((el) => {
    const select = /** @type {HTMLSelectElement} */ (el);
    const preferred = ["examination", "office_action", "filing", "correspondence", "order"];
    for (const key of preferred) {
      if (Array.from(select.options).some((opt) => opt.value === key && !opt.disabled)) {
        return key;
      }
    }
    const fallback = Array.from(select.options).find(
      (opt) => opt.value && opt.value !== "evidence" && !opt.disabled,
    );
    return fallback ? fallback.value : "evidence";
  });
  await bulkSelect.selectOption(targetBulkKey);

  const bulkPreviewPromise = page.waitForResponse(
    (res) =>
      new URL(res.url()).pathname === "/api/ip/documents/bulk-preview" &&
      res.request().method() === "POST",
  );
  await bulkCard.getByRole("button", { name: "Preview rename and classification" }).click();
  const bulkPreviewRes = await bulkPreviewPromise;
  expect(bulkPreviewRes.status(), await bulkPreviewRes.text()).toBe(200);
  await expect(bulkCard).toContainText("Review 1 proposed changes");
  await expect(bulkCard).toContainText("→");

  // BUG-008: Pre-filing trademark docket -> Application identity -> Filing record.
  await page.goto(`${cfg.webBase}/app/ip?docket=${encodeURIComponent(docketId)}`);
  const filing = page.getByTestId(`ip-filing-record-${applicationId}`);
  await expect(filing).toBeVisible();

  const tSubmitted = await browserLocalDateTime(page, -180);
  const tBeforeSubmission = await browserLocalDateTime(page, -240);
  const tFeePaid = await browserLocalDateTime(page, -120);
  const tDefect = await browserLocalDateTime(page, -60);

  // Step 1: Record submission — verify Evidence is a <select> populated with our uploaded document and ref validation works.
  await filing.getByRole("button", { name: "Record submission", exact: true }).click();
  const submitForm = filing.getByTestId("ip-filing-form-submitted");
  await expect(submitForm).toBeVisible();

  const evidenceSelect = submitForm.getByLabel("Evidence", { exact: true });
  expect(await evidenceSelect.evaluate((el) => el.tagName)).toBe("SELECT");
  await expect(evidenceSelect.locator(`option[value="${uploadedDocId}"]`)).toHaveCount(1);

  const refInput = submitForm.getByLabel("Office filing reference", { exact: true });
  const submitRecordBtn = submitForm.getByRole("button", { name: "Record submission", exact: true });
  await refInput.fill("@@@@####");
  await refInput.blur();
  await expect(submitForm.getByText(/unsupported special characters/i)).toBeVisible();
  await expect(submitRecordBtn).toBeDisabled();

  await refInput.fill("123456789");
  await expect(submitForm.getByText(/must include at least one letter/i)).toBeVisible();
  await expect(submitRecordBtn).toBeDisabled();

  await refInput.fill("TM-MUM-2026-008451");
  await submitForm.getByLabel("Submitted on", { exact: true }).fill(tSubmitted);
  await evidenceSelect.selectOption(uploadedDocId);
  await expect(submitRecordBtn).toBeEnabled();

  const subResPromise = page.waitForResponse(
    (res) =>
      res.url().includes("/filing-transactions/preparation") &&
      res.request().method() === "POST",
  );
  await submitRecordBtn.click();
  expect((await subResPromise).status()).toBe(201);
  await expect(filing.getByTestId("ip-filing-entry-submitted")).toContainText("TM-MUM-2026-008451");

  // Step 2: Record fee payment — verify date ordering rejects date earlier than submission.
  await filing.getByRole("button", { name: "Record fee payment", exact: true }).click();
  const feeForm = filing.getByTestId("ip-filing-form-fee_paid");
  await expect(feeForm).toBeVisible();
  await feeForm.getByLabel("Payment reference", { exact: true }).fill("FEE-TMR-2026-001");
  await feeForm.getByLabel("Evidence", { exact: true }).selectOption(uploadedDocId);
  await feeForm.getByLabel("Paid on", { exact: true }).fill(tBeforeSubmission);
  await expect(feeForm.getByRole("alert")).toContainText(/cannot be earlier than the office submission date/i);
  await expect(feeForm.getByRole("button", { name: "Record fee payment", exact: true })).toBeDisabled();

  await feeForm.getByLabel("Paid on", { exact: true }).fill(tFeePaid);
  const feeResPromise = page.waitForResponse(
    (res) =>
      res.url().includes("/filing-transactions/preparation") &&
      res.request().method() === "POST",
  );
  await feeForm.getByRole("button", { name: "Record fee payment", exact: true }).click();
  expect((await feeResPromise).status()).toBe(201);
  await expect(filing.getByTestId("ip-filing-entry-fee_paid")).toContainText("FEE-TMR-2026-001");

  // Step 3: Record defect — verify date ordering rejects earlier date, then record valid defect.
  await filing.getByRole("button", { name: "Record defect", exact: true }).click();
  const defectForm = filing.getByTestId("ip-filing-form-defect_recorded");
  await expect(defectForm).toBeVisible();
  await defectForm.getByLabel("Office communication reference", { exact: true }).fill("DEF-TMR-2026-002");
  await defectForm.getByLabel("Evidence", { exact: true }).selectOption(uploadedDocId);
  await defectForm.getByLabel("Raised on", { exact: true }).fill(tBeforeSubmission);
  await expect(defectForm.getByRole("alert")).toContainText(/cannot be earlier than the related filing step/i);
  await expect(defectForm.getByRole("button", { name: "Record defect", exact: true })).toBeDisabled();

  await defectForm.getByLabel("Raised on", { exact: true }).fill(tDefect);
  const defectResPromise = page.waitForResponse(
    (res) =>
      res.url().includes("/filing-transactions/confirmation") &&
      res.request().method() === "POST",
  );
  await defectForm.getByRole("button", { name: "Record defect", exact: true }).click();
  expect((await defectResPromise).status()).toBe(201);
  await expect(filing.getByTestId("ip-filing-entry-defect_recorded")).toContainText("DEF-TMR-2026-002");

  // Verify ALL 3 recorded rows have an Edit (pencil) button.
  await expect(
    filing.getByRole("button", { name: "Edit submitted to the office transaction", exact: true }),
  ).toBeVisible();
  const editFeeBtn = filing.getByRole("button", {
    name: "Edit official fee paid transaction",
    exact: true,
  });
  await expect(editFeeBtn).toBeVisible();
  await expect(
    filing.getByRole("button", { name: "Edit defect raised by the office transaction", exact: true }),
  ).toBeVisible();

  // Edit the fee payment row, save correction, reload, and confirm persistence + isolation.
  await editFeeBtn.click();
  const editForm = filing.getByRole("form", { name: "Edit Official fee paid" });
  await expect(editForm).toBeVisible();
  await editForm.getByLabel("Payment reference", { exact: true }).fill("FEE-TMR-2026-001-REV");
  await editForm
    .getByLabel("Correction reason", { exact: true })
    .fill("Corrected official treasury challan reference number.");

  const correctionPromise = page.waitForResponse(
    (res) =>
      res.url().includes("/filing-transactions/") &&
      res.url().includes("/corrections") &&
      res.request().method() === "POST",
  );
  await editForm.getByRole("button", { name: "Save correction", exact: true }).click();
  const correctionRes = await correctionPromise;
  expect([200, 201]).toContain(correctionRes.status());

  await page.reload();
  const reloadedFiling = page.getByTestId(`ip-filing-record-${applicationId}`);
  const feeEntry = reloadedFiling.getByTestId("ip-filing-entry-fee_paid");
  await expect(feeEntry).toContainText("FEE-TMR-2026-001-REV");
  await expect(feeEntry).toContainText("Edited");
  await expect(feeEntry).toContainText("Corrected official treasury challan reference number.");

  const submittedEntry = reloadedFiling.getByTestId("ip-filing-entry-submitted");
  await expect(submittedEntry).toContainText("TM-MUM-2026-008451");
  await expect(submittedEntry.locator('[data-testid^="ip-filing-edited-"]')).toHaveCount(0);

  const defectEntry = reloadedFiling.getByTestId("ip-filing-entry-defect_recorded");
  await expect(defectEntry).toContainText("DEF-TMR-2026-002");
  await expect(defectEntry.locator('[data-testid^="ip-filing-edited-"]')).toHaveCount(0);

  // BUG-007: Close, transfer, or retire (LifecycleCard) rejects blank / garbage / digits-only inputs inline.
  const lifecycle = page.getByTestId("ip-lifecycle-workflow");
  await expect(lifecycle).toBeVisible();
  const previewLifecycleBtn = lifecycle.getByRole("button", { name: "Preview lifecycle impact" });
  await expect(previewLifecycleBtn).toBeDisabled();

  await lifecycle.locator("#lifecycle-reason").fill("   ");
  await lifecycle.locator("#lifecycle-reason").blur();
  await expect(lifecycle.locator("#lifecycle-reason-error")).toBeVisible();
  await expect(previewLifecycleBtn).toBeDisabled();

  await lifecycle.locator("#lifecycle-reason").fill("@@@@####");
  await lifecycle.locator("#lifecycle-outcome").fill("123456789");
  await lifecycle.locator("#lifecycle-evidence").fill("123456789");
  await expect(lifecycle.locator("#lifecycle-reason-error")).toBeVisible();
  await expect(lifecycle.locator("#lifecycle-outcome-error")).toBeVisible();
  await expect(lifecycle.locator("#lifecycle-evidence-error")).toBeVisible();
  await expect(previewLifecycleBtn).toBeDisabled();

  await lifecycle.locator("#lifecycle-evidence").fill("@@@@####");
  await expect(lifecycle.locator("#lifecycle-evidence-error")).toBeVisible();
  await expect(previewLifecycleBtn).toBeDisabled();

  await lifecycle
    .locator("#lifecycle-reason")
    .fill("Client instructed withdrawal prior to registry examination.");
  await lifecycle.locator("#lifecycle-outcome").fill("Withdrawn pre-filing");
  await lifecycle.locator("#lifecycle-evidence").fill("instruction:client-withdrawal-2026");
  await expect(lifecycle.locator("#lifecycle-reason-error")).toHaveCount(0);
  await expect(lifecycle.locator("#lifecycle-outcome-error")).toHaveCount(0);
  await expect(lifecycle.locator("#lifecycle-evidence-error")).toHaveCount(0);
  await expect(previewLifecycleBtn).toBeEnabled();
}

/**
 * Test 3: BUG-009, BUG-010, BUG-013, BUG-014, BUG-015, BUG-016, BUG-019, BUG-020.
 * @param {PageAndRequest} fixtures
 */
async function evidenceHearingsCalendarsTitleObligationsCostsIncidentsAndAccess({ page, request }) {
  const cfg = await loadConfig(request);
  const { actor, headers } = await apiAuth(request, cfg);
  await ensureIpWorkspaceReady(request, cfg, actor, headers);

  const tag = runId();

  // Seed a Matter linked to a trademark docket with 2 manual communications for BUG-009.
  const matterRes = await request.post(`${cfg.apiBase}/api/matters/`, {
    headers,
    data: {
      title: `Bugs7 IP Linked Matter ${tag}`,
      matter_code: `B7IP-${tag}`,
      practice_area: "Intellectual Property",
      forum_level: "high_court",
      court_name: "Delhi High Court",
      status: "active",
    },
  });
  expect(matterRes.status(), await matterRes.text()).toBe(200);
  const matter = /** @type {MatterSummary} */ (await matterRes.json());

  try {
    const created = await createManualTrademark(request, cfg, headers, {
      title: `Vindhya Beverages Docket ${tag}`,
      markText: `VINDHYA ${tag.slice(-6)}`,
      filingPhase: "pre_filing",
      matterId: matter.id,
      restricted: true,
    });
    const docketId = created.docket.id;

    // Seed two Matter communications -> discover evidence -> delete communication 2 so it becomes unlinked.
    const comm1Subject = `Live Client Filing Instruction ${tag}`;
    const comm2Subject = `Removed Draft Instruction ${tag}`;
    const comm1Res = await request.post(`${cfg.apiBase}/api/matters/${matter.id}/communications`, {
      headers,
      data: {
        direction: "inbound",
        channel: "note",
        subject: comm1Subject,
        body: "Confirmed approval to proceed with Indian trademark application.",
      },
    });
    expect(comm1Res.status(), await comm1Res.text()).toBe(200);

    const comm2Res = await request.post(`${cfg.apiBase}/api/matters/${matter.id}/communications`, {
      headers,
      data: {
        direction: "inbound",
        channel: "note",
        subject: comm2Subject,
        body: "Draft communication that will be removed prior to evidence review.",
      },
    });
    expect(comm2Res.status(), await comm2Res.text()).toBe(200);
    const comm2 = await comm2Res.json();

    const discoverRes = await request.post(
      `${cfg.apiBase}/api/ip/dockets/${docketId}/evidence/discover`,
      { headers },
    );
    expect(discoverRes.status(), await discoverRes.text()).toBe(200);

    const delComm2Res = await request.delete(
      `${cfg.apiBase}/api/matters/${matter.id}/communications/${comm2.id}`,
      { headers },
    );
    expect(delComm2Res.status(), await delComm2Res.text()).toBe(204);

    // Seed 3 distinct deadline incidents with distinct saved actions for BUG-019.
    const incidentSeeds = [
      {
        severity: "high",
        summary: `Incident Alpha Calendar Drift ${tag}`,
        fingerprint: `fp-alpha-${tag}`,
        sourceRef: "gazette:alpha-2026",
        actionRef: `ACT-ALPHA-${tag.slice(-6)}`,
        actionDetails: "Recalculated statutory deadline after gazette holiday notification.",
        actionEvidence: `ev:alpha-${tag.slice(-6)}`,
      },
      {
        severity: "medium",
        summary: `Incident Beta Sync Lag ${tag}`,
        fingerprint: `fp-beta-${tag}`,
        sourceRef: "registry:beta-2026",
        actionRef: `ACT-BETA-${tag.slice(-6)}`,
        actionDetails: "Cross-checked IP India portal status manually against docket ledger.",
        actionEvidence: `ev:beta-${tag.slice(-6)}`,
      },
      {
        severity: "critical",
        summary: `Incident Gamma Alert Dispatch ${tag}`,
        fingerprint: `fp-gamma-${tag}`,
        sourceRef: "alert:gamma-2026",
        actionRef: `ACT-GAMMA-${tag.slice(-6)}`,
        actionDetails: "Issued direct partner escalation notice and logged confirmation receipt.",
        actionEvidence: `ev:gamma-${tag.slice(-6)}`,
      },
    ];
    /** @type {Array<{ id: string; severityLabel: string; summary: string; actionRef: string; actionDetails: string; actionEvidence: string }>} */
    const seededIncidents = [];
    for (const seed of incidentSeeds) {
      const incRes = await request.post(
        `${cfg.apiBase}/api/ip/dockets/${docketId}/deadline-incidents`,
        {
          headers,
          data: {
            severity: seed.severity,
            summary: seed.summary,
            impact: { affected_rights: [], assessment: "pending_human_review" },
            defect_scope: "record_specific",
            defect_fingerprint: seed.fingerprint,
            evidence_snapshot: {
              source_refs: [seed.sourceRef],
              calculation_version_refs: [],
              rule_version_refs: [],
              calendar_version_refs: [],
              message_refs: [],
              provider_event_refs: [],
              audit_refs: [],
            },
            kill_switch_features: [],
            kill_switch_evidence_reference: null,
          },
        },
      );
      expect(incRes.status(), await incRes.text()).toBe(200);
      const docketAfterInc = await incRes.json();
      const createdInc = docketAfterInc.deadline_incidents.find(
        (/** @type {{ summary: string }} */ row) => row.summary === seed.summary,
      );
      expect(createdInc, "Created incident must appear on docket").toBeTruthy();

      const actRes = await request.post(
        `${cfg.apiBase}/api/ip/dockets/${docketId}/deadline-incidents/${createdInc.id}/actions`,
        {
          headers,
          data: {
            action_type: "containment",
            action_status: "completed",
            action_reference: seed.actionRef,
            details: seed.actionDetails,
            evidence_reference: seed.actionEvidence,
          },
        },
      );
      expect(actRes.status(), await actRes.text()).toBe(200);
      seededIncidents.push({
        id: createdInc.id,
        severityLabel: seed.severity[0].toUpperCase() + seed.severity.slice(1),
        summary: seed.summary,
        actionRef: seed.actionRef,
        actionDetails: seed.actionDetails,
        actionEvidence: seed.actionEvidence,
      });
    }

    // Seed multiple working calendar versions so ip-governance-calendars-list renders & overflows internally (BUG-016).
    for (let i = 1; i <= 4; i += 1) {
      const calRes = await request.post(`${cfg.apiBase}/api/ip/working-calendars`, {
        headers,
        data: {
          key: `bugs7-cal-${tag}-${i}`,
          name: `IP India Calendar ${tag} #${i}`,
          jurisdiction: "IN",
          office: "IP India",
          timezone: "Asia/Kolkata",
          weekend_days: [5, 6],
          holidays: ["2026-01-26"],
          exceptional_working_days: [],
          source_priority: ["official_source"],
          source_reference: `Gazette notification ${tag}-${i}`,
          source_hash: String(i).repeat(64).slice(0, 64),
          effective_from: isoDateOffset(0),
          effective_until: null,
        },
      });
      expect([200, 201]).toContain(calRes.status());
    }

    // Seed a colleague and an active IP access grant for BUG-020.
    const granteePassword = `Bugs7Grantee!${randomBytes(6).toString("hex")}`;
    const granteeEmail = `grantee-${tag}@example.com`;
    const memberRes = await request.post(`${cfg.apiBase}/api/companies/current/users`, {
      headers,
      data: {
        full_name: "Ananya Verma",
        email: granteeEmail,
        role: "member",
        password: granteePassword,
      },
    });
    expect(memberRes.status(), await memberRes.text()).toBe(200);
    const granteeMembershipId = /** @type {string} */ ((await memberRes.json()).membership_id);

    const accessPanelRes = await request.get(`${cfg.apiBase}/api/ip/dockets/${docketId}/access`, {
      headers,
    });
    expect(accessPanelRes.status(), await accessPanelRes.text()).toBe(200);
    const accessPolicyVersion = (await accessPanelRes.json()).access_policy_version;

    const grantBody = {
      action: "grant",
      expected_access_policy_version: accessPolicyVersion,
      reason: "Initial review grant for opposition preparation.",
      subject_type: "membership",
      subject_id: granteeMembershipId,
      grant_id: null,
      wall_id: null,
      restricted: null,
      effective_from: null,
      expires_at: null,
    };
    const grantPreviewRes = await request.post(
      `${cfg.apiBase}/api/ip/dockets/${docketId}/access/preview`,
      { headers, data: grantBody },
    );
    expect(grantPreviewRes.status(), await grantPreviewRes.text()).toBe(200);
    const grantPreview = await grantPreviewRes.json();

    const grantApplyRes = await request.post(
      `${cfg.apiBase}/api/ip/dockets/${docketId}/access/apply`,
      { headers, data: { ...grantBody, preview_token: grantPreview.preview_token } },
    );
    expect(grantApplyRes.status(), await grantApplyRes.text()).toBe(200);

    await page.setViewportSize({ width: 1440, height: 900 });
    await signInThroughUi(page, cfg);
    await page.goto(`${cfg.webBase}/app/ip?docket=${encodeURIComponent(docketId)}`);

    // BUG-009: EvidenceCard accepts live candidate and cleanly rejects unlinked candidate.
    const evidenceCard = page.getByTestId("ip-evidence-intake");
    await expect(evidenceCard).toBeVisible();

    const liveCandidate = evidenceCard
      .locator('[data-testid^="ip-evidence-candidate-"]')
      .filter({ hasText: comm1Subject });
    const unlinkedCandidate = evidenceCard
      .locator('[data-testid^="ip-evidence-candidate-"]')
      .filter({ hasText: comm2Subject });

    await expect(liveCandidate).toBeVisible();
    await expect(liveCandidate).not.toContainText("Source unlinked");
    await expect(liveCandidate.getByRole("button", { name: "Accept and link" })).toBeEnabled();

    await expect(unlinkedCandidate).toBeVisible();
    await expect(unlinkedCandidate).toContainText("Source unlinked");
    await expect(unlinkedCandidate.getByRole("button", { name: "Accept and link" })).toBeDisabled();
    await expect(unlinkedCandidate.getByRole("button", { name: "Reject" })).toBeEnabled();

    await liveCandidate.getByRole("button", { name: "Accept and link" }).click();
    await expect(liveCandidate).toHaveCount(0);

    const rejectPromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/ip/dockets/${docketId}/evidence/`) &&
        res.url().endsWith("/review") &&
        res.request().method() === "POST",
    );
    await unlinkedCandidate.getByRole("button", { name: "Reject" }).click();
    const rejectRes = await rejectPromise;
    expect(rejectRes.status(), await rejectRes.text()).toBe(200);
    await expect(unlinkedCandidate).toHaveCount(0);
    await expect(page.getByText("The source is no longer linked to this Matter.")).toHaveCount(0);

    // BUG-013: Chain of title validation + valid persistence.
    const titleCard = page.getByTestId("ip-title-workspace");
    await titleCard.locator("#title-party").fill("123456789");
    await titleCard.locator("#title-evidence").fill("@@@@####");
    await expect(titleCard.locator("#title-party-error")).toBeVisible();
    await expect(titleCard.locator("#title-evidence-error")).toBeVisible();
    await expect(titleCard.getByRole("button", { name: "Add ownership evidence" })).toBeDisabled();

    const ownerName = `Vindhya Holdings Pvt Ltd ${tag.slice(-6)}`;
    await titleCard.locator("#title-party").fill(ownerName);
    await titleCard.locator("#title-evidence").fill("deed:assignment-2026-01");
    await expect(titleCard.locator("#title-party-error")).toHaveCount(0);
    await expect(titleCard.locator("#title-evidence-error")).toHaveCount(0);
    await titleCard.getByRole("button", { name: "Add ownership evidence" }).click();
    await expect(titleCard).toContainText(ownerName);

    // BUG-014: Related rights and obligations validation + valid persistence.
    const obligationCard = page.getByTestId("ip-obligation-workspace");
    await obligationCard.locator("#obligation-title").fill("123456789");
    await obligationCard.locator("#obligation-evidence").fill("@@@@####");
    await expect(obligationCard.locator("#obligation-title-error")).toBeVisible();
    await expect(obligationCard.locator("#obligation-evidence-error")).toBeVisible();
    await expect(obligationCard.getByRole("button", { name: "Add recordal obligation" })).toBeDisabled();

    const obligationTitle = `Record registered user licence ${tag.slice(-6)}`;
    await obligationCard.locator("#obligation-title").fill(obligationTitle);
    await obligationCard.locator("#obligation-owner").selectOption(actor.membership.id);
    await obligationCard.locator("#obligation-evidence").fill("licence:deed-2026-02");
    await expect(obligationCard.locator("#obligation-title-error")).toHaveCount(0);
    await expect(obligationCard.locator("#obligation-evidence-error")).toHaveCount(0);
    await obligationCard.getByRole("button", { name: "Add recordal obligation" }).click();
    await expect(obligationCard).toContainText(obligationTitle);

    // BUG-015: IP cost evidence validation (including another-currency fields) + valid persistence.
    const costCard = page.getByTestId("ip-cost-workspace");
    const costSubmit = costCard.getByRole("button", { name: /Add .*cost evidence/i });
    await costCard.locator("#ip-cost-description").fill("123456789");
    await costCard.locator("#ip-cost-evidence").fill("@@@@####");
    for (const badAmount of ["abc", "-500", "0"]) {
      await costCard.locator("#ip-cost-amount").fill(badAmount);
      await expect(costCard.locator("#ip-cost-amount-error")).toBeVisible();
      await expect(costSubmit).toBeDisabled();
    }
    await expect(costCard.locator("#ip-cost-description-error")).toBeVisible();
    await expect(costCard.locator("#ip-cost-evidence-error")).toBeVisible();

    await costCard.getByLabel("This cost was incurred in another currency").check();
    await expect(costCard.locator("#ip-cost-converted-currency-error")).toContainText(
      /must differ from original currency/i,
    );
    await expect(costSubmit).toBeDisabled();

    await costCard.locator("#ip-cost-original-currency").selectOption("USD");
    await expect(costCard.locator("#ip-cost-converted-currency-error")).toHaveCount(0);
    await costCard.locator("#ip-cost-converted-amount").fill("-10");
    await costCard.locator("#ip-cost-fx-rate").fill("0");
    await costCard.locator("#ip-cost-fx-source").fill("@@@@####");
    await expect(costCard.locator("#ip-cost-converted-amount-error")).toBeVisible();
    await expect(costCard.locator("#ip-cost-fx-rate-error")).toBeVisible();
    await expect(costCard.locator("#ip-cost-fx-source-error")).toBeVisible();
    await expect(costSubmit).toBeDisabled();

    const costDesc = `Madrid official filing fee ${tag.slice(-6)}`;
    await costCard.locator("#ip-cost-description").fill(costDesc);
    await costCard.locator("#ip-cost-amount").fill("125.50");
    await costCard.locator("#ip-cost-evidence").fill("receipt:wipo-2026-009");
    await costCard.locator("#ip-cost-converted-amount").fill("10542.00");
    await costCard.locator("#ip-cost-fx-rate").fill("84.00");
    await costCard.locator("#ip-cost-fx-source").fill("RBI reference rate");
    await costCard.locator("#ip-cost-fx-date").fill(isoDateOffset(0));
    await expect(costSubmit).toBeEnabled();
    await costSubmit.click();
    await expect(costCard).toContainText(costDesc);

    // BUG-019: Deadline incident review switches cleanly across 3 incidents with zero bleed or blank detail.
    const incidentCard = page.getByTestId("ip-incident-workspace");
    const incidentList = incidentCard.getByTestId("ip-incident-list");
    const incidentDetail = incidentCard.getByTestId("ip-incident-detail");
    await expect(incidentList).toBeVisible();

    const sequence = [seededIncidents[0], seededIncidents[1], seededIncidents[2], seededIncidents[0]];
    for (const current of sequence) {
      const btn = incidentList.getByTestId(`ip-incident-item-${current.id}`);
      await btn.click();
      await expect(btn).toHaveAttribute("aria-pressed", "true");
      await expect(incidentDetail).toContainText(current.summary);
      await expect(incidentDetail).toContainText(current.severityLabel);
      await expect(incidentDetail).toContainText(current.actionRef);
      await expect(incidentDetail).toContainText(current.actionDetails);
      await expect(incidentDetail).toContainText(current.actionEvidence);
      for (const other of seededIncidents) {
        if (other.id === current.id) continue;
        await expect(incidentDetail).not.toContainText(other.summary);
        await expect(incidentDetail).not.toContainText(other.actionRef);
      }
    }

    // Switch to Hearings and deadlines tab -> BUG-010 & BUG-016.
    await page.getByRole("tab", { name: "Hearings and deadlines" }).click();

    // BUG-010: Physical mode hides Virtual hearing link; Virtual, Hybrid, and Not confirmed show it.
    const hearingCard = page.getByTestId("ip-hearing-workflow");
    await expect(hearingCard).toBeVisible();
    const modeSelect = hearingCard.locator("#ip-hearing-mode");
    const meetingUrlInput = hearingCard.locator("#ip-hearing-meeting-url");

    await modeSelect.selectOption("physical");
    await expect(meetingUrlInput).toHaveCount(0);

    for (const visibleMode of ["virtual", "hybrid", "unknown"]) {
      await modeSelect.selectOption(visibleMode);
      await expect(meetingUrlInput).toBeVisible();
    }

    // BUG-016: Calendar versions list uses compact hidden-scrollbar container and scrolls internally.
    const calendarsList = page.getByTestId("ip-governance-calendars-list");
    await expect(calendarsList).toBeVisible();
    const calClass = (await calendarsList.getAttribute("class")) || "";
    expect(calClass).toContain("max-h-[24rem]");
    expect(calClass).toContain("overflow-y-auto");
    expect(calClass).toContain("overscroll-contain");
    expect(calClass).toContain("scrollbar-none");
    const scrollInfo = await calendarsList.evaluate((el) => {
      const style = window.getComputedStyle(el);
      const before = el.scrollTop;
      el.scrollTop = 60;
      const after = el.scrollTop;
      return {
        maxHeightPx: parseFloat(style.maxHeight),
        overflowY: style.overflowY,
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
        scrolled: after > before,
      };
    });
    expect(scrollInfo.maxHeightPx).toBeLessThanOrEqual(400);
    expect(scrollInfo.overflowY).toBe("auto");
    if (scrollInfo.scrollHeight > scrollInfo.clientHeight) {
      expect(scrollInfo.scrolled, "Calendar versions container should scroll internally").toBe(true);
    }

    // Switch to Access and links tab -> BUG-020.
    await page.getByRole("tab", { name: "Access and links" }).click();
    const accessWorkspace = page.getByTestId("ip-access-workspace");
    await expect(accessWorkspace).toBeVisible();

    const editGrantBtn = accessWorkspace
      .getByRole("button", { name: /Edit grant for Ananya Verma/i })
      .first();
    await expect(editGrantBtn).toBeVisible();
    await editGrantBtn.click();

    const grantEditForm = accessWorkspace.getByRole("form", {
      name: /Edit grant for Ananya Verma/i,
    });
    await expect(grantEditForm).toBeVisible();

    const editReasonInput = grantEditForm.getByLabel("Reason for change", { exact: true });
    await expect(editReasonInput).toHaveValue(/Initial review grant/i);

    const previewUpdateBtn = grantEditForm.getByRole("button", { name: "Preview grant update" });

    // Validate reason & effective/expiry window order.
    await editReasonInput.fill("@@@@");
    await expect(previewUpdateBtn).toBeDisabled();

    await editReasonInput.fill("Extended associate review window for opposition hearing.");
    await grantEditForm
      .getByLabel("Effective from", { exact: true })
      .fill(`${isoDateOffset(15)}T10:00`);
    await grantEditForm
      .getByLabel("Expires at", { exact: true })
      .fill(`${isoDateOffset(10)}T10:00`);
    await expect(grantEditForm.getByRole("alert")).toContainText(
      /Expires at must be later than Effective from/i,
    );
    await expect(previewUpdateBtn).toBeDisabled();

    await grantEditForm
      .getByLabel("Expires at", { exact: true })
      .fill(`${isoDateOffset(45)}T10:00`);
    await expect(previewUpdateBtn).toBeEnabled();

    const updatePreviewPromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/ip/dockets/${docketId}/access/preview`) &&
        res.request().method() === "POST",
    );
    await previewUpdateBtn.click();
    const updatePreviewRes = await updatePreviewPromise;
    expect(updatePreviewRes.status(), await updatePreviewRes.text()).toBe(200);
    const previewPanel = accessWorkspace.getByTestId("ip-access-preview");
    await expect(previewPanel).toBeVisible();

    const applyUpdatePromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/ip/dockets/${docketId}/access/apply`) &&
        res.request().method() === "POST",
    );
    await previewPanel.getByRole("button", { name: "Apply access change" }).click();
    const applyUpdateRes = await applyUpdatePromise;
    expect(applyUpdateRes.status(), await applyUpdateRes.text()).toBe(200);
    await expect(accessWorkspace).toContainText(
      "Extended associate review window for opposition hearing.",
    );
  } finally {
    await disposeMatterQuietly(
      request,
      cfg,
      headers,
      matter.id,
      "Cleanup Bugs (7) trademark linked Matter fixture.",
    );
  }
}

/**
 * Test 4: BUG-003, BUG-018, BUG-017.
 * @param {PageAndRequest} fixtures
 */
async function portfolioDatesValidationAutoExportAndSeparateCsvXlsxImports({ page, request }) {
  const cfg = await loadConfig(request);
  const { actor, headers } = await apiAuth(request, cfg);
  await ensureIpWorkspaceReady(request, cfg, actor, headers);

  const tag = runId();
  const docketTitle = `Malabar Coffee Portfolio Mark ${tag}`;
  await createManualTrademark(request, cfg, headers, {
    title: docketTitle,
    markText: `MALABAR ${tag.slice(-6)}`,
    filingPhase: "pre_filing",
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await signInThroughUi(page, cfg);

  // Navigate to /app/ip/portfolio and isolate our row via search.
  await page.goto(`${cfg.webBase}/app/ip/portfolio`);
  await page.locator("#ip-portfolio-search").fill(docketTitle);
  await page.getByRole("button", { name: "Search portfolio" }).click();
  const editDatesBtn = page.getByRole("button", { name: `Edit dates for ${docketTitle}` }).first();
  await expect(editDatesBtn).toBeVisible();

  // BUG-003: Renewal Due Date earlier than Application Date blocked inline; valid later date saves cleanly.
  await editDatesBtn.click();
  const dateDialog = page.getByRole("dialog", { name: "Edit portfolio dates" });
  await expect(dateDialog).toBeVisible();

  const saveDatesBtn = dateDialog.getByRole("button", { name: "Save dates" });
  await dateDialog.locator("#ip-application-date").fill("2026-06-15");
  await dateDialog.locator("#ip-renewal-date").fill("2026-05-01");
  await dateDialog
    .locator("#ip-date-change-reason")
    .fill("Verified official filing and renewal due dates from registry receipt.");
  await expect(dateDialog.locator("#ip-renewal-date-error")).toContainText(
    /Renewal due date cannot be earlier than Application date/i,
  );
  await expect(saveDatesBtn).toBeDisabled();

  await dateDialog.locator("#ip-renewal-date").fill("2036-06-15");
  await expect(dateDialog.locator("#ip-renewal-date-error")).toHaveCount(0);
  await expect(saveDatesBtn).toBeEnabled();
  await saveDatesBtn.click();
  await expect(dateDialog).toHaveCount(0);

  // BUG-018: Queue export shows processing indicator and automatically triggers browser CSV download.
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const exportDialog = page.getByRole("dialog", { name: "Confirm portfolio export" });
  await expect(exportDialog).toBeVisible();

  // Observe transient processing banner so fast loopback completions are still verified deterministically.
  await page.evaluate(() => {
    const win = /** @type {Window & { __sawExportPending?: boolean }} */ (window);
    win.__sawExportPending = Boolean(
      document.querySelector('[data-testid="ip-portfolio-export-pending"]'),
    );
    const observer = new MutationObserver(() => {
      if (document.querySelector('[data-testid="ip-portfolio-export-pending"]')) {
        win.__sawExportPending = true;
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
  });

  const downloadPromise = page.waitForEvent("download");
  const queueExportPromise = page.waitForResponse(
    (res) =>
      new URL(res.url()).pathname === "/api/ip/portfolio/exports" &&
      res.request().method() === "POST",
  );
  await exportDialog.getByRole("button", { name: "Queue export" }).click();
  const queueExportRes = await queueExportPromise;
  expect([200, 202]).toContain(queueExportRes.status());

  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^trademark-portfolio-.*\.csv$/);
  const sawPending = await page.evaluate(
    () => /** @type {Window & { __sawExportPending?: boolean }} */ (window).__sawExportPending === true,
  );
  expect(sawPending, "Export processing indicator should render while export is preparing").toBe(
    true,
  );

  // BUG-15 (superseding BUG-017): /app/ip/portfolio/imports provides downloadable XLSX/CSV templates
  // and a unified Validate file workflow accepting both formats.
  await page.goto(`${cfg.webBase}/app/ip/portfolio/imports`);
  await expect(page.getByRole("button", { name: "Import XLSX", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Import CSV", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Validate file", exact: true })).toBeEnabled();

  const xlsxTemplateDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Import XLSX", exact: true }).click();
  expect((await xlsxTemplateDownload).suggestedFilename()).toBe(
    "caseops-trademark-portfolio-template.xlsx",
  );

  const csvTemplateDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Import CSV", exact: true }).click();
  expect((await csvTemplateDownload).suggestedFilename()).toBe(
    "caseops-trademark-portfolio-template.csv",
  );

  // Unsupported file type rejected on unified file input.
  await page.locator("#ip-portfolio-import-file").setInputFiles({
    name: `unsupported-${tag}.txt`,
    mimeType: "text/plain",
    buffer: Buffer.from("not a spreadsheet\r\n", "utf-8"),
  });
  await expect(page.locator("main").getByRole("alert")).toContainText(
    /Unsupported file format/i,
  );

  // Upload real CSV with 1 valid row and 1 invalid row (Registered status without Application Number).
  const csvBytes = csvBuffer([
    ["Trademark", "Application Number", "Class", "Applicant", "Status", "Jurisdiction", "Office"],
    [`Csv Valid Mark ${tag}`, `CSV${tag.replace(/\D/g, "").slice(-6)}`, "35", "Malabar Foods Pvt Ltd", "Filed", "IN", "IP India"],
    [`Csv Missing AppNo ${tag}`, "", "35", "Malabar Foods Pvt Ltd", "Registered", "IN", "IP India"],
  ]);
  await page.locator("#ip-portfolio-import-file").setInputFiles({
    name: `portfolio-register-${tag}.csv`,
    mimeType: "text/csv",
    buffer: csvBytes,
  });
  await expect(page.getByTestId("ip-import-selected-file")).toContainText(`CSV · portfolio-register-${tag}.csv`);

  const csvUploadPromise = page.waitForResponse(
    (res) => res.url().includes("/api/ip/imports") && res.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Validate file" }).click();
  expect([200, 201]).toContain((await csvUploadPromise).status());

  await expect(page.locator("#import-preview-heading")).toContainText(`portfolio-register-${tag}.csv`);
  await expect(page.getByText("Source column mapping")).toBeVisible();
  const csvRowsTable = page.getByTestId("ip-import-rows");
  await expect(csvRowsTable).toContainText(`Csv Valid Mark ${tag}`);
  await expect(csvRowsTable).toContainText(`Csv Missing AppNo ${tag}`);
  await expect(csvRowsTable).toContainText("Blocking issues");

  // Upload real XLSX via the unified input and verify identical preview + column mapping + validation summary.
  const xlsxMark = `Xlsx Valid Mark ${tag}`;
  const xlsxBytes = await buildXlsxBuffer(page, xlsxMark);
  await page.locator("#ip-portfolio-import-file").setInputFiles({
    name: `portfolio-register-${tag}.xlsx`,
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: xlsxBytes,
  });
  await expect(page.getByTestId("ip-import-selected-file")).toContainText(`XLSX · portfolio-register-${tag}.xlsx`);

  const xlsxUploadPromise = page.waitForResponse(
    (res) => res.url().includes("/api/ip/imports") && res.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Validate file" }).click();
  expect([200, 201]).toContain((await xlsxUploadPromise).status());

  await expect(page.locator("#import-preview-heading")).toContainText(`portfolio-register-${tag}.xlsx`);
  await expect(page.getByText("Source column mapping")).toBeVisible();
  await expect(page.getByTestId("ip-import-rows")).toContainText(xlsxMark);
}

module.exports = {
  sidebarBrandNiceClassValidationDuplicateAndPortfolioSearch,
  documentsValidationBulkPreviewFilingRecordAndLifecycle,
  evidenceHearingsCalendarsTitleObligationsCostsIncidentsAndAccess,
  portfolioDatesValidationAutoExportAndSeparateCsvXlsxImports,
};
