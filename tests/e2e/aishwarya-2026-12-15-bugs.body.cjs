// @ts-check
// Run-only bodies for aishwarya-2026-12-15-bugs.spec.ts (local App CI + live prod dual-mode).
"use strict";

const { readFileSync } = require("node:fs");
const path = require("node:path");
const { expect } = require("@playwright/test");
const { localTransportHeaders, noPaidProviderHeaders } = require("./support/cost-controls");
const { e2eEnv, repoRoot } = require("./support/env");
const { expectProvisionedDocumentTaxonomy } = require("./support/ip-document-taxonomy");
const { runLocalPythonFixture } = require("./support/local-python-fixture");
const { runId } = require("./support/run-id");

/** @typedef {import("@playwright/test").Page} Page */
/** @typedef {import("@playwright/test").Browser} Browser */
/** @typedef {import("@playwright/test").APIRequestContext} APIRequestContext */
/** @typedef {{ webBase: string; apiBase: string; slug: string; email: string; password: string; localBootstrapped: boolean; isLoopback: boolean }} SuiteConfig */
/** @typedef {{ access_token: string; company: { id: string; slug: string }; membership: { id: string; role: string } }} LoginPayload */

/** @type {SuiteConfig | null} */
let cachedLoopbackConfig = null;
/** @type {Set<string>} */
const preparedWorkspaces = new Set();

/** @param {string} rawUrl */
function isLoopbackHost(rawUrl) {
  const host = new URL(rawUrl).hostname;
  return host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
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
    `http://127.0.0.1:${process.env.CASEOPS_E2E_API_PORT || "8000"}`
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
  const ciSlug = `aish15-${tag}`;
  const ciEmail = `owner-${ciSlug}@example.com`;
  const ciPassword = `Aish15Ci!${tag}`;
  const resp = await request.post(`${apiBase}/api/bootstrap/company`, {
    headers: noPaidProviderHeaders,
    data: {
      company_name: `Aishwarya Dec15 CI Firm ${tag}`,
      company_slug: ciSlug,
      company_type: "law_firm",
      owner_full_name: "Aishwarya Dec15 CI Owner",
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

/** @param {SuiteConfig} cfg @param {LoginPayload} actor */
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
    "    assert company is not None and company.slug == os.environ['CASEOPS_E2E_COMPANY_SLUG'] and company.slug.startswith('aish15-')",
    "    owner=session.get(CompanyMembership, os.environ['CASEOPS_E2E_MEMBERSHIP_ID'])",
    "    assert owner is not None and owner.company_id == company.id and owner.is_active and owner.role == 'owner'",
    "    session.add(BillingSubscription(company_id=company.id, status='manual_active', segment='law_firm', source='aish15_e2e_local_fixture', externally_billable=False, entitlement_overrides_json={'ip_workspace': True}))",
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
    actor: payload,
    headers: {
      ...noPaidProviderHeaders,
      Authorization: `Bearer ${payload.access_token}`,
    },
  };
}

/**
 * @param {APIRequestContext} request
 * @param {SuiteConfig} cfg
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
      throw new Error(`IP workspace is not enabled on ${actor.company.slug}.`);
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
        holiday_calendar_key: "aish15-e2e-calendar",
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
  expect(readiness.workspace_available).toBe(true);
  expect(readiness.manual_docketing_available).toBe(true);
  await expectProvisionedDocumentTaxonomy(request, cfg.apiBase, headers, ["evidence"]);
  preparedWorkspaces.add(key);
}

/**
 * @param {APIRequestContext} request
 * @param {SuiteConfig} cfg
 * @param {Record<string, string>} headers
 * @param {{ title: string; markText: string; applicationNumber?: string | null; filingPhase?: "draft" | "pre_filing" | "filed"; matterId?: string | null }} opts
 */
async function createManualTrademark(request, cfg, headers, opts) {
  const res = await request.post(`${cfg.apiBase}/api/ip/trademark-applications/manual`, {
    headers,
    data: {
      title: opts.title,
      matter_id: opts.matterId ?? null,
      restricted: false,
      asset_title: opts.markText,
      jurisdiction: "IN",
      office: "IP India",
      filing_phase: opts.filingPhase ?? "filed",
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
        classes: [{ class_number: 9, specification: "Legal software and data services" }],
        use_priority: null,
        parties: [{ role: "applicant", name: "Zenith Healthcare Private Limited" }],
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
 * Test 1: BUG-01, BUG-12, BUG-14, BUG-15, BUG-16.
 * @param {{ page: Page; request: APIRequestContext }} args
 */
async function ipLifecycleTemplatesExportsAndEvidence({ page, request }) {
  const cfg = await loadConfig(request);
  const { actor, headers } = await apiAuth(request, cfg);
  await ensureIpWorkspaceReady(request, cfg, actor, headers);
  const stamp = runId();

  // Create a synthetic trademark docket for BUG-01 (lifecycle close) and a second active docket for BUG-12 & BUG-14.
  const tag = stamp.slice(-6).toUpperCase();
  const closeMark = `AISH15CLOSE${tag}`;
  const closeAppNo = `59${String(Date.now()).slice(-5)}`;
  const closeCreated = await createManualTrademark(request, cfg, headers, {
    title: `BUG01 Close Mark ${stamp}`,
    markText: closeMark,
    applicationNumber: closeAppNo,
    filingPhase: "filed",
  });

  const activeMark = `AISH15ACTV${tag}`;
  const activeCreated = await createManualTrademark(request, cfg, headers, {
    title: `BUG14 Active Mark ${stamp}`,
    markText: activeMark,
    applicationNumber: `58${String(Date.now()).slice(-5)}`,
    filingPhase: "filed",
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await signInThroughUi(page, cfg);

  // --- BUG-01: Apply Close transition on Trademark Docket, stay read-only with Lifecycle History, find in Portfolio Archived tab ---
  await page.goto(`${cfg.webBase}/app/ip?docket=${encodeURIComponent(closeCreated.docket.id)}`);
  const lifecycleCard = page.getByTestId("ip-lifecycle-workflow");
  await expect(lifecycleCard).toBeVisible({ timeout: 25_000 });
  await lifecycleCard.locator("#lifecycle-reason").fill(`Commercial discontinuation close verification ${stamp}`);
  await lifecycleCard.locator("#lifecycle-outcome").fill("Closed on portfolio review");
  await lifecycleCard.locator("#lifecycle-evidence").fill(`EVD-CLOSE-${stamp}`);
  await lifecycleCard.getByRole("button", { name: "Preview lifecycle impact" }).click();
  await expect(lifecycleCard.getByTestId("ip-lifecycle-preview")).toBeVisible({ timeout: 15_000 });
  const blockerAck = lifecycleCard.getByRole("checkbox", { name: /acknowledge every listed lifecycle blocker/i });
  if (await blockerAck.isVisible()) {
    await blockerAck.check();
  }
  await lifecycleCard.getByRole("button", { name: "Apply lifecycle transition" }).click();

  // Docket remains open in read-only mode (no 404!) with terminal banner & immutable lifecycle history.
  await expect(page.getByTestId("ip-docket-terminal-banner")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("ip-docket-terminal-badge")).toContainText(/Closed/i);
  const history = page.getByTestId("ip-lifecycle-history");
  await expect(history).toBeVisible({ timeout: 15_000 });
  await expect(history).toContainText(`Commercial discontinuation close verification ${stamp}`);
  await expect(history).toContainText(`EVD-CLOSE-${stamp}`);

  // Navigate to Trademark Portfolio -> Lifecycle / archived tab -> find closed docket and click through read-only.
  await page.goto(`${cfg.webBase}/app/ip/portfolio`);
  await expect(page.getByTestId("ip-portfolio-archived-tab")).toBeVisible({ timeout: 25_000 });
  await page.getByTestId("ip-portfolio-archived-tab").click();
  await page.locator("#ip-portfolio-search").fill(closeMark);
  await page.getByRole("button", { name: "Search portfolio" }).click();
  const closedLink = page.getByRole("link", { name: new RegExp(closeMark, "i") }).first();
  await expect(closedLink).toBeVisible({ timeout: 20_000 });
  await expect(closedLink).toHaveAttribute("href", new RegExp(`include_inactive=1`));
  await closedLink.click();
  await expect(page.getByTestId("ip-docket-terminal-banner")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("ip-lifecycle-history")).toBeVisible({ timeout: 15_000 });

  // --- BUG-16: Portfolio Export auto-downloads and Recent exports section is absent ---
  await page.goto(`${cfg.webBase}/app/ip/portfolio`);
  await expect(page.getByRole("heading", { name: "Trademark portfolio" })).toBeVisible({ timeout: 25_000 });
  await expect(page.getByRole("heading", { name: "Recent exports" })).toHaveCount(0);

  // Filter to this run's single active docket so large production tenants (26k+ dockets)
  // export a bounded 1-row CSV within the request budget and verify exact content.
  await page.locator("#ip-portfolio-search").fill(activeMark);
  await page.getByRole("button", { name: "Search portfolio" }).click();
  await expect(page.getByRole("link", { name: new RegExp(activeMark, "i") }).first()).toBeVisible({ timeout: 20_000 });

  await page.getByRole("button", { name: /^Export$/ }).click();
  await expect(page.getByRole("heading", { name: "Confirm portfolio export" })).toBeVisible({ timeout: 15_000 });
  const exportDownloadPromise = page.waitForEvent("download", { timeout: 60_000 });
  await page.getByRole("button", { name: "Queue export" }).click();
  const exportDownload = await exportDownloadPromise;
  expect(exportDownload.suggestedFilename()).toMatch(/trademark-portfolio-.*\.csv$/i);
  const exportPath = await exportDownload.path();
  expect(exportPath).toBeTruthy();
  const exportCsv = readFileSync(/** @type {string} */ (exportPath), "utf8");
  expect(exportCsv.length).toBeGreaterThan(20);
  expect(exportCsv).toContain(activeMark);
  await expect(page.getByRole("heading", { name: "Recent exports" })).toHaveCount(0);

  // --- BUG-15: Downloadable XLSX & CSV templates + Unified Validate file ---
  await page.goto(`${cfg.webBase}/app/ip/portfolio/imports`);
  await expect(page.getByRole("heading", { name: "Trademark portfolio import" })).toBeVisible({ timeout: 25_000 });

  const xlsxDownloadPromise = page.waitForEvent("download", { timeout: 25_000 });
  await page.getByRole("button", { name: "Import XLSX" }).click();
  const xlsxDownload = await xlsxDownloadPromise;
  expect(xlsxDownload.suggestedFilename()).toBe("caseops-trademark-portfolio-template.xlsx");
  const xlsxFilePath = await xlsxDownload.path();
  expect(xlsxFilePath).toBeTruthy();
  const xlsxBytes = readFileSync(/** @type {string} */ (xlsxFilePath));
  expect(xlsxBytes.slice(0, 2).toString("utf8")).toBe("PK");

  const csvDownloadPromise = page.waitForEvent("download", { timeout: 25_000 });
  await page.getByRole("button", { name: "Import CSV" }).click();
  const csvDownload = await csvDownloadPromise;
  expect(csvDownload.suggestedFilename()).toBe("caseops-trademark-portfolio-template.csv");
  const csvFilePath = await csvDownload.path();
  expect(csvFilePath).toBeTruthy();
  const csvText = readFileSync(/** @type {string} */ (csvFilePath), "utf8");
  expect(csvText).toContain("Mark");
  expect(csvText).toContain("Application Number");

  // Unsupported format rejected inline on unified input.
  const unifiedInput = page.locator("#ip-portfolio-import-file");
  await unifiedInput.setInputFiles({
    name: "unsupported.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("not a spreadsheet", "utf8"),
  });
  await expect(
    page.getByRole("alert").filter({ hasText: /Unsupported file format/i }),
  ).toBeVisible();

  // Round-trip downloaded XLSX template straight through Validate file -> clean preview.
  await unifiedInput.setInputFiles({
    name: "caseops-trademark-portfolio-template.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: xlsxBytes,
  });
  await expect(page.getByTestId("ip-import-selected-file")).toContainText("caseops-trademark-portfolio-template.xlsx");
  await page.getByRole("button", { name: "Validate file" }).click();
  await expect(page.getByRole("heading", { name: /Review caseops-trademark-portfolio-template\.xlsx/i })).toBeVisible({
    timeout: 25_000,
  });

  // Round-trip downloaded CSV template straight through Validate file -> clean preview.
  await unifiedInput.setInputFiles({
    name: "caseops-trademark-portfolio-template.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csvText, "utf8"),
  });
  await page.getByRole("button", { name: "Validate file" }).click();
  await expect(page.getByRole("heading", { name: /Review caseops-trademark-portfolio-template\.csv/i })).toBeVisible({
    timeout: 25_000,
  });

  // --- BUG-12 & BUG-14: Active docket Evidence Intake hidden scrollbar + Proceedings validation ---
  await page.goto(`${cfg.webBase}/app/ip?docket=${encodeURIComponent(activeCreated.docket.id)}`);
  const evidenceCard = page.getByTestId("ip-evidence-intake");
  await expect(evidenceCard).toBeVisible({ timeout: 25_000 });
  const scrollWrap = evidenceCard.getByTestId("ip-evidence-intake-scroll");
  if ((await scrollWrap.count()) > 0) {
    const styles = await scrollWrap.evaluate((el) => {
      const cs = window.getComputedStyle(el);
      return { overflowY: cs.overflowY, scrollbarWidth: cs.scrollbarWidth, className: el.className };
    });
    expect(styles.overflowY).toBe("auto");
    expect(styles.className).toContain("scrollbar-none");
  }

  // Verify BUG-14 Prosecution Events rejects gibberish reason / blank fields inline.
  const prosecutionCard = page.getByTestId("ip-prosecution-card");
  if ((await prosecutionCard.count()) > 0) {
    const reasonInput = prosecutionCard.locator("input[id*='reason'], textarea[id*='reason']").first();
    if (await reasonInput.isVisible()) {
      await reasonInput.fill("$%%$$#$$@!#$%5");
      await reasonInput.blur();
      await expect(prosecutionCard.getByRole("alert").first()).toBeVisible({ timeout: 5_000 });
    }
  }

  // Verify BUG-14 backend opposition party validator directly via live API (rejects $%%$$#$$@!#$%5).
  const invalidOppRes = await request.post(
    `${cfg.apiBase}/api/ip/dockets/${encodeURIComponent(activeCreated.docket.id)}/proceedings`,
    {
      headers,
      data: {
        proceeding_type: "opposition",
        application_id: activeCreated.application.id,
        represented_side: "applicant",
        intake_source: "manual",
        office: "$%%$$#$$@!#$%5",
        jurisdiction: "ZZZ",
        proceeding_number: "   ",
        number_source: "manual",
      },
    },
  );
  expect(invalidOppRes.status()).toBe(422);
}

/**
 * Test 2: BUG-03..BUG-09 Find Authorities search modes, validation, hygiene, dedup, and OCR notices.
 * @param {{ page: Page; request: APIRequestContext }} args
 */
async function authoritySearchModesAndHygiene({ page, request }) {
  const cfg = await loadConfig(request);
  const { headers } = await apiAuth(request, cfg);

  await page.setViewportSize({ width: 1440, height: 900 });
  await signInThroughUi(page, cfg);
  await page.goto(`${cfg.webBase}/app/research`);
  await expect(page.getByTestId("research-query-input")).toBeVisible({ timeout: 25_000 });

  // --- BUG-05 Scenario H: Blank Context submission shows mandatory inline validation without API call ---
  await page.getByTestId("research-mode-contextual").click();
  await expect(page.getByTestId("research-query-submit")).toBeEnabled();
  await page.getByTestId("research-query-submit").click();
  await expect(page.getByTestId("research-query-error")).toContainText(
    "Context is required. Please enter a description of the legal issue.",
  );

  // --- BUG-05 Scenarios C, D, E, G: Meaningless / Non-legal / Generic / Bare + Act/Section return query_invalid (0 results) ---
  for (const invalidContext of [
    "This case is about nothing",
    "The weather is pleasant today and the sky is blue",
    "A person did something wrong",
  ]) {
    await page.getByTestId("research-query-input").fill(invalidContext);
    await page.getByTestId("research-query-submit").click();
    await expect(page.getByText("Refine your search input")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("research-results")).toHaveCount(0);
  }

  // Scenario G: Bare transaction + Section 138 NI Act filter does NOT override contextual relevance.
  await page.getByTestId("research-query-input").fill("A person purchased a car");
  await page.getByTestId("research-filter-act-section").fill("Section 138 NI Act");
  await page.getByTestId("research-query-submit").click();
  await expect(page.getByText("Refine your search input")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("research-results")).toHaveCount(0);
  await page.getByTestId("research-filter-act-section").fill("");

  // --- BUG-08: Court mode supports searching by Court name contains with empty main query ---
  await page.getByTestId("research-mode-court").click();
  await page.getByTestId("research-query-input").fill("");
  await page.getByTestId("research-filter-court").fill("Madras High Court");
  await expect(page.getByTestId("research-query-submit")).toBeEnabled();
  const courtSearchPromise = page.waitForResponse(
    (res) => new URL(res.url()).pathname === "/api/authorities/search" && res.request().method() === "POST",
    { timeout: 30_000 },
  );
  await page.getByTestId("research-query-submit").click();
  const courtResp = await courtSearchPromise;
  expect(courtResp.status()).toBe(200);
  const courtData = await courtResp.json();
  const corpusDocCount = Number(courtData?.corpus_coverage?.document_count ?? 0);

  // Verify zero raw URL or DATED : titles in Court mode results.
  for (const item of courtData.results ?? []) {
    expect(item.title).not.toMatch(/^https?:\/\//i);
    expect(item.title).not.toMatch(/^DATED\s*:/i);
  }

  // --- BUG-06: Malformed citation returns query_invalid ---
  const badCiteRes = await request.post(`${cfg.apiBase}/api/authorities/search`, {
    headers,
    data: { query: "!!! @@@ ###", mode: "exact_citation", language: "en", limit: 5 },
  });
  expect(badCiteRes.status()).toBe(200);
  const badCite = await badCiteRes.json();
  expect(badCite.outcome).toBe("query_invalid");
  expect(badCite.results).toHaveLength(0);

  // When running against a populated corpus (staging/production), verify live BUG-03..BUG-09 invariants!
  if (corpusDocCount > 0) {
    // BUG-05 Scenario A & B: Valid consumer & natural-justice contexts return relevant results without duplicates.
    for (const validContext of [
      "A customer purchased a mobile phone from an online shopping website. The phone was defective, and the seller refused to provide a replacement or refund. The customer wants to understand the legal remedies available under consumer protection law.",
      "My employer terminated my employment without giving me prior notice or an opportunity to explain my side. I want to challenge this decision.",
    ]) {
      const ctxRes = await request.post(`${cfg.apiBase}/api/authorities/search`, {
        headers,
        data: { query: validContext, mode: "contextual", language: "en", limit: 10 },
      });
      expect(ctxRes.status()).toBe(200);
      const ctxBody = await ctxRes.json();
      expect(ctxBody.outcome).toBe("results_found");
      expect(ctxBody.results.length).toBeGreaterThan(0);
    }

    // BUG-04: Section 138 keyword search has no duplicate judgment titles for the same court & date.
    const kw138Res = await request.post(`${cfg.apiBase}/api/authorities/search`, {
      headers,
      data: { query: "Section 138 Negotiable Instruments Act", mode: "keyword", language: "en", limit: 10 },
    });
    expect(kw138Res.status()).toBe(200);
    const kw138 = await kw138Res.json();
    const seenKeys = new Set();
    for (const item of kw138.results) {
      const key = `${(item.title || "").trim().toLowerCase()}|${(item.court_name || "").trim().toLowerCase()}|${item.decision_date || ""}`;
      expect(seenKeys.has(key), `Duplicate judgment returned: ${key}`).toBe(false);
      seenKeys.add(key);
    }

    // BUG-07: Party mode "Person" returns 0 boilerplate "in person" hits; "Bachan Singh" excludes "Gurbachan".
    const personRes = await request.post(`${cfg.apiBase}/api/authorities/search`, {
      headers,
      data: { query: "Person", mode: "party", language: "en", limit: 10 },
    });
    expect(personRes.status()).toBe(200);
    const personBody = await personRes.json();
    for (const item of personBody.results) {
      expect(item.title).not.toMatch(/Raju\s*&\s*Ors\.|Abdul Kabir|Khem Chand Sharma/i);
    }
    const bachanRes = await request.post(`${cfg.apiBase}/api/authorities/search`, {
      headers,
      data: { query: "Bachan Singh", mode: "party", language: "en", limit: 10 },
    });
    expect(bachanRes.status()).toBe(200);
    const bachanBody = await bachanRes.json();
    for (const item of bachanBody.results) {
      expect(item.title.toLowerCase()).not.toContain("gurbachan");
    }

    // BUG-09: Act / Section mode resolves IPC 302, Constitution Article 21, HMA 13, and NI Act Section 138.
    // On a full staging/production corpus, all three flagship Act/Section queries must return results_found.
    // On an ephemeral CI loopback SQLite fixture (with only a handful of starter authorities), verify
    // act_section mode parses every query cleanly (never query_invalid) and finds results when documents exist.
    const fullCorpus = !cfg.isLoopback || corpusDocCount >= 500;
    for (const q of [
      "Indian Penal Code Section 302",
      "Constitution of India Article 21",
      "Hindu Marriage Act Section 13",
      "Negotiable Instruments Act Section 138",
    ]) {
      const actRes = await request.post(`${cfg.apiBase}/api/authorities/search`, {
        headers,
        data: { query: q, mode: "act_section", language: "en", limit: 5 },
      });
      expect(actRes.status()).toBe(200);
      const actBody = await actRes.json();
      if (fullCorpus) {
        expect(actBody.outcome, `Act/Section query failed: ${q}`).toBe("results_found");
        expect(actBody.results.length, `Act/Section returned 0 results: ${q}`).toBeGreaterThan(0);
      } else {
        expect(
          ["results_found", "no_matching_documents"],
          `Act/Section query returned unexpected outcome for ${q}: ${actBody.outcome}`,
        ).toContain(actBody.outcome);
      }
    }

    // BUG-03: Marathi/Hindi results displayed in UI must never show raw (cid:N) tokens in visible cards.
    await page.getByTestId("research-mode-keyword").click();
    await page.getByTestId("research-filter-court").fill("");
    await page.getByTestId("research-language-select").click();
    await page.getByTestId("research-language-option-hin").click();
    await page.getByTestId("research-query-input").fill("Section 138");
    await page.getByTestId("research-query-submit").click();
    await expect(
      page.getByTestId("research-results").or(page.getByText(/Matching documents are unreadable|No matching documents/i)).first(),
    ).toBeVisible({ timeout: 30_000 });
    const visibleCardsText = await page.getByTestId("research-results").allTextContents();
    for (const cardText of visibleCardsText) {
      expect(cardText).not.toMatch(/\(cid:\s*\d+\)/i);
    }
  }
}

/**
 * Test 3: BUG-10 (Draft client-name sync), BUG-11 (Matter List compact claims & width),
 * BUG-13 (Shared Teams Grant button containment), BUG-02 (Smart Sentence case), and Mobile (393x851).
 * @param {{ page: Page; request: APIRequestContext; browser: Browser }} args
 */
async function draftSyncMatterTableTeamsAndMobile({ page, request, browser }) {
  const cfg = await loadConfig(request);
  const { headers } = await apiAuth(request, cfg);
  const stamp = runId();

  /** @type {string | null} */
  let clientId = null;
  /** @type {string | null} */
  let matterId = null;
  /** @type {string | null} */
  let createdTeamId = null;
  /** @type {string[]} */
  const grantedTeamIds = [];

  try {
    // 1. Create unique Client + Matter with huge ₹2,50,00,00,00,00,000 claim & long name.
    const clientTag = stamp.slice(-6).toUpperCase();
    const originalClientName = `Zenith ${clientTag} Healthcare Pvt. Ltd.`;
    const originalClientUpper = originalClientName.toUpperCase();
    const editedClientName = `Zenith ${clientTag} Healthcare Pvt.`;
    const clientRes = await request.post(`${cfg.apiBase}/api/clients/`, {
      headers,
      data: {
        name: originalClientName,
        client_type: "corporate",
        email: `zenith-${stamp}@example.com`,
      },
    });
    expect([200, 201], await clientRes.text()).toContain(clientRes.status());
    const client = await clientRes.json();
    const createdClientId = String(client.id);
    clientId = createdClientId;

    const longMatterTitle = `Consumer matter - Trident 200 Extended Commercial Dispute ${stamp}`;
    const matterRes = await request.post(`${cfg.apiBase}/api/matters/`, {
      headers,
      data: {
        matter_code: `AISH15-${clientTag}`,
        title: longMatterTitle,
        client_name: originalClientName,
        forum_level: "high_court",
        court_name: "Delhi High Court",
        practice_area: "Commercial Litigation",
        claim_amount_minor: 2500000000000000,
      },
    });
    expect([200, 201], await matterRes.text()).toContain(matterRes.status());
    const matter = await matterRes.json();
    const createdMatterId = String(matter.id);
    matterId = createdMatterId;

    // Ensure at least one active team exists and grant ALL active teams access to this matter for BUG-13.
    const teamsListRes = await request.get(`${cfg.apiBase}/api/teams/`, { headers });
    expect(teamsListRes.status(), await teamsListRes.text()).toBe(200);
    const teamsPayload = await teamsListRes.json();
    const rawTeams = Array.isArray(teamsPayload)
      ? teamsPayload
      : (teamsPayload.teams ?? teamsPayload.items ?? []);
    let activeTeams = rawTeams.filter(
      (/** @type {{ is_active?: boolean }} */ t) => t.is_active !== false,
    );
    if (activeTeams.length === 0) {
      const teamRes = await request.post(`${cfg.apiBase}/api/teams/`, {
        headers,
        data: {
          name: `Aish15 Team ${stamp}`,
          slug: `aish15-team-${stamp}`,
          description: "Synthetic team for BUG-13 Shared Teams layout test",
        },
      });
      expect([200, 201], await teamRes.text()).toContain(teamRes.status());
      const team = await teamRes.json();
      createdTeamId = String(team.id);
      activeTeams = [team];
    }
    for (const t of activeTeams) {
      const grantRes = await request.post(`${cfg.apiBase}/api/teams/${encodeURIComponent(t.id)}/matters/bulk`, {
        headers,
        data: { matter_ids: [createdMatterId], access_level: "edit" },
      });
      if (grantRes.ok()) grantedTeamIds.push(t.id);
    }

    // Create a draft containing originalClientUpper and originalClientName in 3 places for BUG-10.
    const draftRes = await request.post(`${cfg.apiBase}/api/matters/${encodeURIComponent(createdMatterId)}/drafts`, {
      headers,
      data: {
        title: `Affidavit for Zenith (${stamp})`,
        draft_type: "brief",
        template_type: "affidavit",
        facts: {
          deponent_name: "Authorised Signatory",
          party_role: "Petitioner",
          court_name: "Delhi High Court",
          case_title: `${originalClientUpper} v. State`,
          statements: `${originalClientName} states the material facts truthfully.`,
          verification_place: "New Delhi",
        },
      },
    });
    expect([200, 201], await draftRes.text()).toContain(draftRes.status());
    const draft = await draftRes.json();

    // Generate initial version first, then seed multi-occurrence Draft Body via PATCH so BUG-10 is 100% deterministic.
    const genRes = await request.post(
      `${cfg.apiBase}/api/matters/${encodeURIComponent(createdMatterId)}/drafts/${encodeURIComponent(draft.id)}/generate`,
      { headers, data: {}, timeout: 90_000 },
    );
    expect([200, 201], await genRes.text()).toContain(genRes.status());

    const initialBody = [
      "IN THE HIGH COURT OF DELHI AT NEW DELHI",
      `AFFIDAVIT ON BEHALF OF ${originalClientUpper}`,
      "",
      `1. I am the authorised representative of ${originalClientName}, the Petitioner herein.`,
      `2. Verified at New Delhi that the records of ${originalClientUpper} are true and correct.`,
    ].join("\n");
    const revRes = await request.patch(
      `${cfg.apiBase}/api/matters/${encodeURIComponent(createdMatterId)}/drafts/${encodeURIComponent(draft.id)}`,
      {
        headers,
        data: { body: initialBody },
      },
    );
    expect([200, 201], await revRes.text()).toContain(revRes.status());

    await page.setViewportSize({ width: 1440, height: 900 });
    await signInThroughUi(page, cfg);

    // --- BUG-10: Edit client name once in Draft Body -> Save revision -> all occurrences updated, Matter/Client unchanged ---
    await page.goto(
      `${cfg.webBase}/app/matters/${encodeURIComponent(createdMatterId)}/drafts/${encodeURIComponent(draft.id)}`,
    );
    await expect(page.getByTestId("draft-edit-toggle")).toBeVisible({ timeout: 25_000 });
    await page.getByTestId("draft-edit-toggle").click();
    const editor = page.getByTestId("draft-body-editor");
    await expect(editor).toBeVisible({ timeout: 15_000 });
    await expect(editor).toHaveValue(new RegExp(originalClientUpper.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    const editedOnce = initialBody.replace(originalClientName, editedClientName);
    await editor.fill(editedOnce);
    await page.getByRole("button", { name: "Save revision" }).click();

    await expect(page.getByTestId("draft-client-name-sync-notice")).toBeVisible({ timeout: 15_000 });
    const draftTextPanel = page.locator("#draft-text-panel");
    await expect(draftTextPanel).toBeVisible({ timeout: 15_000 });
    await expect(draftTextPanel).not.toContainText(
      new RegExp(originalClientName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"),
    );
    const updatedBodyText = (await draftTextPanel.textContent()) ?? "";
    const editedRegex = new RegExp(editedClientName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g");
    expect(updatedBodyText.match(editedRegex)?.length).toBe(3);

    // Verify Matter & Client Master still retain original client name unchanged.
    const matterVerify = await request.get(`${cfg.apiBase}/api/matters/${encodeURIComponent(createdMatterId)}`, {
      headers,
    });
    expect(matterVerify.status()).toBe(200);
    expect((await matterVerify.json()).client_name).toBe(originalClientName);
    const clientVerify = await request.get(`${cfg.apiBase}/api/clients/${encodeURIComponent(createdClientId)}`, {
      headers,
    });
    expect(clientVerify.status()).toBe(200);
    expect((await clientVerify.json()).name).toBe(originalClientName);

    // --- BUG-11: Matter List displays compact claim (₹25L Cr) with full tooltip & zero page horizontal overflow ---
    await page.goto(`${cfg.webBase}/app/matters`);
    await expect(page.getByRole("heading", { level: 1, name: "Matters", exact: true })).toBeVisible({ timeout: 25_000 });
    const searchInput = page.locator("input[placeholder*='Search'], input[type='search']").first();
    if (await searchInput.isVisible()) {
      await searchInput.fill(`Trident 200 Extended Commercial Dispute ${stamp}`);
      await page.waitForTimeout(500);
    }
    const compactClaim = page.locator("[data-full-claim='₹2,50,00,00,00,00,000']").first();
    await expect(compactClaim).toBeVisible({ timeout: 20_000 });
    await expect(compactClaim).toHaveText("₹25L Cr");
    const desktopOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(desktopOverflow).toBeLessThanOrEqual(2);

    // --- BUG-13: Shared Teams dialog keeps Grant button contained when all active teams already granted ---
    await page.goto(`${cfg.webBase}/app/matters/${encodeURIComponent(createdMatterId)}`);
    const shareTeamsBtn = page.getByTestId("matter-shared-teams-trigger");
    await expect(shareTeamsBtn).toBeVisible({ timeout: 25_000 });
    await shareTeamsBtn.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible({ timeout: 15_000 });
    const teamSelect = dialog.getByTestId("shared-team-select");
    await expect(teamSelect).toBeDisabled();
    await expect(teamSelect).toContainText("All active teams already granted");
    const grantBtn = dialog.getByRole("button", { name: /^Grant$/ });
    await expect(grantBtn).toBeDisabled();

    const [dialogBox, selectBox, grantBox] = await Promise.all([
      dialog.boundingBox(),
      teamSelect.boundingBox(),
      grantBtn.boundingBox(),
    ]);
    expect(dialogBox && selectBox && grantBox).toBeTruthy();
    if (dialogBox && selectBox && grantBox) {
      expect(selectBox.x + selectBox.width).toBeLessThanOrEqual(dialogBox.x + dialogBox.width + 1);
      expect(grantBox.x + grantBox.width).toBeLessThanOrEqual(dialogBox.x + dialogBox.width + 1);
      expect(grantBox.x).toBeGreaterThanOrEqual(selectBox.x - 1);
    }

    // --- BUG-02 + Mobile 393x851 responsiveness check ---
    const mobileCtx = await browser.newContext({ viewport: { width: 393, height: 851 } });
    try {
      const mobilePage = await mobileCtx.newPage();
      await signInThroughUi(mobilePage, cfg);
      for (const route of ["/app/matters", "/app/research", "/app/ip/portfolio/imports"]) {
        await mobilePage.goto(`${cfg.webBase}${route}`);
        await mobilePage.waitForLoadState("networkidle").catch(() => {});
        const mobileOverflow = await mobilePage.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        );
        expect(mobileOverflow, `Mobile overflow on ${route}`).toBeLessThanOrEqual(4);
      }
    } finally {
      await mobileCtx.close();
    }
  } finally {
    // Clean up synthetic test data cleanly (especially on live production).
    if (matterId) {
      for (const tid of grantedTeamIds) {
        await request
          .delete(`${cfg.apiBase}/api/teams/${encodeURIComponent(tid)}/matters/${encodeURIComponent(matterId)}`, {
            headers,
          })
          .catch(() => {});
      }
      await request.delete(`${cfg.apiBase}/api/matters/${encodeURIComponent(matterId)}`, { headers }).catch(() => {});
    }
    if (createdTeamId) {
      await request.delete(`${cfg.apiBase}/api/teams/${encodeURIComponent(createdTeamId)}`, { headers }).catch(() => {});
    }
    if (clientId) {
      await request.delete(`${cfg.apiBase}/api/clients/${encodeURIComponent(clientId)}`, { headers }).catch(() => {});
    }
  }
}

module.exports = {
  ipLifecycleTemplatesExportsAndEvidence,
  authoritySearchModesAndHygiene,
  draftSyncMatterTableTeamsAndMobile,
};
