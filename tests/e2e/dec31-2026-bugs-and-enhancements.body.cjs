// @ts-check
// Run-only bodies for dec31-2026-bugs-and-enhancements.spec.ts (#729).
"use strict";

const path = require("node:path");
const { expect } = require("@playwright/test");
const {
  apiBaseUrl: defaultApiBaseUrl,
  e2eEnv,
  repoRoot,
} = require("./support/env");
const { runLocalPythonFixture } = require("./support/local-python-fixture");
const apiBaseUrl =
  (process.env.CASEOPS_API_BASE_URL || "").trim().replace(/\/+$/, "") ||
  defaultApiBaseUrl;
const { runId } = require("./support/run-id");

const LOCAL_DB_GUARD_LINES = [
  "import json, os, sys",
  "from pathlib import Path",
  "from sqlalchemy.engine import make_url",
  "url = make_url(os.environ['CASEOPS_DATABASE_URL'])",
  "assert not url.query",
  "assert ((url.drivername=='postgresql+psycopg' and url.host in {'localhost','127.0.0.1','::1'} and url.database) or (url.drivername=='sqlite+pysqlite' and Path(url.database).is_absolute() and Path(url.database).resolve().is_relative_to(Path.cwd().resolve()))) or (callable(globals().get('__caseops_is_owned_fixture_database__')) and __caseops_is_owned_fixture_database__(os.environ['CASEOPS_DATABASE_URL']))",
];

/** @typedef {import("@playwright/test").APIResponse} APIResponse */
/** @typedef {import("@playwright/test").Page} Page */
/**
 * @typedef {{
 *   slug: string;
 *   email: string;
 *   password: string;
 *   companyId: string;
 *   membershipId: string;
 *   headers: Record<string, string>;
 *   isLiveProd: boolean;
 * }} Tenant
 */

/** @param {string} value */
function requireLoopback(value) {
  const url = new URL(value);
  if (
    url.protocol !== "http:" ||
    !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
  ) {
    throw new Error(
      "This regression spec bootstraps isolated tenants on loopback only; set CASEOPS_QA_PROD_SLUG, CASEOPS_QA_PROD_EMAIL, and CASEOPS_QA_PROD_PASSWORD for non-loopback targets.",
    );
  }
}

/**
 * Execute an inline Python fixture against an ephemeral loopback tenant only.
 * @param {string} script
 * @param {Record<string, string>} fixtureEnv
 * @returns {Promise<string>}
 */
async function runDec31LocalFixture(script, fixtureEnv) {
  requireLoopback(apiBaseUrl);
  const database =
    (process.env.CASEOPS_E2E_DATABASE_URL || process.env.CASEOPS_DATABASE_URL || "").trim() ||
    e2eEnv.CASEOPS_DATABASE_URL;
  const python =
    (process.env.CASEOPS_E2E_PYTHON || "").trim() ||
    path.join(
      repoRoot,
      "apps",
      "api",
      ".venv",
      process.platform === "win32" ? "Scripts/python.exe" : "bin/python",
    );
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
      ...fixtureEnv,
      PYTHONPATH: path.join(repoRoot, "apps", "api", "src"),
    },
  });
  expect(result.status, `Local fixture failed: ${result.stderr}`).toBe(0);
  return (result.stdout || "").trim();
}

/**
 * @template T
 * @param {APIResponse | import("@playwright/test").Response} response
 * @param {string} label
 * @returns {Promise<T>}
 */
async function readJson(response, label) {
  expect(
    response.ok(),
    `${label} failed with status ${response.status()}: ${await response.text().catch(() => "")}`,
  ).toBe(true);
  return /** @type {Promise<T>} */ (response.json());
}

/** @param {string[]} lines */
function buildMinimalPdf(lines) {
  const commands = lines
    .map((line, index) => {
      const safe = line
        .replace(/\\/g, "\\\\")
        .replace(/\(/g, "\\(")
        .replace(/\)/g, "\\)");
      const y = 740 - index * 22;
      return `1 0 0 1 50 ${y} Tm (${safe}) Tj`;
    })
    .join(" ");
  const stream = Buffer.from(`BT /F1 12 Tf ${commands} ET`, "ascii");
  const objects = [
    Buffer.from("1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n", "ascii"),
    Buffer.from("2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n", "ascii"),
    Buffer.from(
      "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] " +
        "/Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >> endobj\n",
      "ascii",
    ),
    Buffer.from(
      "4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n",
      "ascii",
    ),
    Buffer.concat([
      Buffer.from(`5 0 obj << /Length ${stream.length} >> stream\n`, "ascii"),
      stream,
      Buffer.from("\nendstream endobj\n", "ascii"),
    ]),
  ];
  /** @type {Buffer[]} */
  const chunks = [Buffer.from("%PDF-1.4\n", "ascii")];
  /** @type {number[]} */
  const offsets = [];
  let cursor = chunks[0].length;
  for (const obj of objects) {
    offsets.push(cursor);
    chunks.push(obj);
    cursor += obj.length;
  }
  const xrefOffset = cursor;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    xref += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  xref += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  chunks.push(Buffer.from(xref, "ascii"));
  return Buffer.concat(chunks);
}

/** @type {Tenant | null} */
let cachedTenant = null;

/**
 * @param {Page} page
 * @returns {Promise<Tenant>}
 */
async function bootstrapTenant(page) {
  if (cachedTenant) {
    return cachedTenant;
  }
  const envSlug = (
    process.env.CASEOPS_QA_PROD_SLUG ||
    process.env.CASEOPS_RAM_PROD_SLUG ||
    ""
  ).trim();
  const envEmail = (
    process.env.CASEOPS_QA_PROD_EMAIL ||
    process.env.CASEOPS_RAM_PROD_EMAIL ||
    ""
  ).trim();
  const envPassword = (
    process.env.CASEOPS_QA_PROD_PASSWORD ||
    process.env.CASEOPS_RAM_PROD_PASSWORD ||
    ""
  ).trim();

  if (envSlug && envEmail && envPassword) {
    const actor = /** @type {{ access_token: string; company: { id: string }; membership: { id: string } }} */ (
      await readJson(
        await page.request.post(`${apiBaseUrl}/api/auth/login`, {
          data: { company_slug: envSlug, email: envEmail, password: envPassword },
        }),
        "Login configured QA tenant",
      )
    );
    cachedTenant = {
      slug: envSlug,
      email: envEmail,
      password: envPassword,
      companyId: actor.company.id,
      membershipId: actor.membership.id,
      headers: { Authorization: `Bearer ${actor.access_token}` },
      isLiveProd: true,
    };
    return cachedTenant;
  }

  requireLoopback(apiBaseUrl);
  const tag = runId();
  const slug = `dec31-${tag}`;
  const email = `${slug}@example.com`;
  const password = `Synthetic!${tag}9`;
  const actor = /** @type {{ access_token: string; company: { id: string }; membership: { id: string } }} */ (
    await readJson(
      await page.request.post(`${apiBaseUrl}/api/bootstrap/company`, {
        data: {
          company_name: `Dec31 Regression LLP ${tag}`,
          company_slug: slug,
          company_type: "law_firm",
          owner_full_name: "Regression Counsel",
          owner_email: email,
          owner_password: password,
        },
      }),
      "Bootstrap isolated tenant",
    )
  );
  await runDec31LocalFixture(
    [
      ...LOCAL_DB_GUARD_LINES,
      "from caseops_api.db.models import BillingSubscription, Company",
      "from caseops_api.db.session import get_session_factory",
      "with get_session_factory()() as session:",
      "    company = session.get(Company, os.environ['CASEOPS_E2E_COMPANY_ID'])",
      "    assert company is not None and company.slug == os.environ['CASEOPS_E2E_COMPANY_SLUG']",
      "    session.add(BillingSubscription(company_id=company.id, status='manual_active', segment='law_firm', source='dec31_local_fixture', externally_billable=False, entitlement_overrides_json={'ip_workspace': True}))",
      "    session.commit()",
    ].join("\n"),
    { CASEOPS_E2E_COMPANY_ID: actor.company.id, CASEOPS_E2E_COMPANY_SLUG: slug },
  );
  cachedTenant = {
    slug,
    email,
    password,
    companyId: actor.company.id,
    membershipId: actor.membership.id,
    headers: { Authorization: `Bearer ${actor.access_token}` },
    isLiveProd: false,
  };
  return cachedTenant;
}

/**
 * @param {Page} page
 * @param {Tenant} tenant
 */
async function signIn(page, tenant) {
  await page.goto("/sign-in");
  await page.locator("#company-slug").fill(tenant.slug);
  await page.locator("#email").fill(tenant.email);
  await page.locator("#password").fill(tenant.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL(/\/app(?:[/?]|$)/);
}

/**
 * BUG-001: IP top navigation exposes all secondary IP modules via "More IP"
 * dropdown across desktop (unscrolled viewport contract) and phone viewports.
 *
 * @param {{ page: Page }} fixtures
 */
async function ipTopNavigationMoreIpDropdownDesktopAndPhone({ page }) {
  const tenant = await bootstrapTenant(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, tenant);

  await page.goto("/app/ip");
  const subnav = page.getByTestId("ip-subnav");
  await expect(subnav).toBeVisible({ timeout: 20_000 });

  const primaryLabels = [
    "Overview",
    "Trademarks",
    "Patents",
    "Deadlines",
    "Renewals",
    "Watch",
    "Reports",
  ];
  for (const label of primaryLabels) {
    const link = subnav.getByRole("link", { name: label });
    await expect(link).toBeVisible();
    const box = await link.boundingBox();
    expect(box, `Primary IP tab ${label} must have a layout box`).not.toBeNull();
    if (!box) throw new Error(`Primary IP tab ${label} missing bounding box`);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(900);
    expect(box.x + box.width).toBeLessThanOrEqual(1440);
  }

  const moreBtn = page.getByTestId("ip-subnav-more");
  await expect(moreBtn).toBeVisible();
  await expect(moreBtn).toContainText("More IP");
  const moreBox = await moreBtn.boundingBox();
  expect(moreBox).not.toBeNull();
  if (!moreBox) throw new Error("More IP button missing bounding box");
  expect(moreBox.y + moreBox.height).toBeLessThanOrEqual(900);
  expect(moreBox.x + moreBox.width).toBeLessThanOrEqual(1440);

  // Open More IP menu and verify all 8 secondary IP sub-modules are directly reachable
  await moreBtn.click();
  const secondaryLabels = [
    "Madrid portfolio",
    "Post-registration",
    "Foreign associates",
    "Registry reconciliation",
    "Specialist IP",
    "Journal search",
    "Official trade mark search",
    "IP client portal",
  ];
  for (const label of secondaryLabels) {
    await expect(page.getByRole("menuitem", { name: label })).toBeVisible();
  }

  // Navigate to Foreign associates and verify active More IP trigger label
  await page.getByRole("menuitem", { name: "Foreign associates" }).click();
  await page.waitForURL(/\/app\/ip\/foreign-associates(?:[/?]|$)/);
  await expect(page.getByTestId("ip-subnav-more")).toContainText("More: Foreign associates");

  // Navigate to IP client portal via More IP dropdown
  await page.getByTestId("ip-subnav-more").click();
  await page.getByRole("menuitem", { name: "IP client portal" }).click();
  await page.waitForURL(/\/app\/ip\/client-portal(?:[/?]|$)/);
  await expect(page.getByTestId("ip-subnav-more")).toContainText("More: IP client portal");

  // Keyboard Escape closes the dropdown cleanly
  await page.getByTestId("ip-subnav-more").click();
  await expect(page.getByRole("menuitem", { name: "Madrid portfolio" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menuitem", { name: "Madrid portfolio" })).toBeHidden();

  // Phone viewport (390x844): More IP remains accessible with zero horizontal overflow
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/app/ip");
  await expect(page.getByTestId("ip-subnav-more")).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(2);
  await page.getByTestId("ip-subnav-more").click();
  await page.getByRole("menuitem", { name: "Madrid portfolio" }).click();
  await page.waitForURL(/\/app\/ip\/madrid(?:[/?]|$)/);
}

/**
 * BUG-004 & BUG-002: Manual DD-MM-YYYY date typing preserves separators and
 * New Matter dialog exposes Filing number + eCourts lookup without clobbering
 * manually typed fields.
 *
 * @param {{ page: Page }} fixtures
 */
async function dateInputManualDdMmYyyyAndNewMatterEcourtsLookup({ page }) {
  const tenant = await bootstrapTenant(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, tenant);

  const tag = runId();
  const cnr = `DLHC01${String(Math.floor(100000 + Math.random() * 899999))}2026`.slice(0, 16);

  // On loopback, seed a TrackedCase snapshot for this CNR so the real
  // POST /api/case-tracking/ecourts-lookup endpoint populates every field
  // with zero external network calls.
  if (!tenant.isLiveProd) {
    await runDec31LocalFixture(
      [
        ...LOCAL_DB_GUARD_LINES,
        "from datetime import date",
        "from caseops_api.db.models import TrackedCase",
        "from caseops_api.db.session import get_session_factory",
        "with get_session_factory()() as session:",
        "    session.add(TrackedCase(",
        "        company_id=os.environ['CASEOPS_E2E_COMPANY_ID'],",
        "        provider='ecourts_india_api',",
        "        identity_key='cnr:' + os.environ['CASEOPS_E2E_CNR'],",
        "        cnr_number=os.environ['CASEOPS_E2E_CNR'],",
        "        normalized_cnr_number=os.environ['CASEOPS_E2E_CNR'],",
        "        case_number='CS(COMM) 515/2026',",
        "        court_name='High Court of Delhi',",
        "        case_title='Provider Title Should Not Overwrite',",
        "        party_names_json=['Zenith Corp', 'Apex Infrastructure Ltd'],",
        "        next_hearing_on=date(2027, 2, 18),",
        "        metadata_json={",
        "            'court_number': 'Court 14',",
        "            'item_number': '29',",
        "            'judge_name': \"Hon'ble Justice Prathiba M. Singh\",",
        "            'filing_number': 'FIL-515/2026',",
        "            'filing_date': '2026-07-12',",
        "        },",
        "    ))",
        "    session.commit()",
      ].join("\n"),
      { CASEOPS_E2E_COMPANY_ID: tenant.companyId, CASEOPS_E2E_CNR: cnr },
    );
  }

  await page.goto("/app/matters");
  const newMatterBtn = page.getByRole("button", { name: /New matter/i }).first();
  await expect(newMatterBtn).toBeVisible({ timeout: 20_000 });
  await newMatterBtn.click();

  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();

  // Expand "More details"
  const moreDetailsBtn = dialog.getByRole("button", { name: /More details/i });
  if (await moreDetailsBtn.isVisible()) {
    const expanded = await moreDetailsBtn.getAttribute("aria-expanded");
    if (expanded !== "true") {
      await moreDetailsBtn.click();
    }
  }

  // BUG-004: Manually type 31-12-2026 without calendar picker -> retains 31-12-2026
  const filingDateInput = dialog.getByTestId("new-matter-filing-date");
  await expect(filingDateInput).toBeVisible();
  await filingDateInput.click();
  await filingDateInput.fill("");
  await filingDateInput.pressSequentially("31-12-2026");
  await expect(filingDateInput).toHaveValue("31-12-2026");
  await filingDateInput.blur();
  await expect(filingDateInput).toHaveValue("31-12-2026");

  // Raw 8-digit typing 15012026 auto-formats to 15-01-2026 (never stays 15012026)
  await filingDateInput.click();
  await filingDateInput.fill("");
  await filingDateInput.pressSequentially("15012026");
  await expect(filingDateInput).toHaveValue("15-01-2026");
  await filingDateInput.blur();
  await expect(filingDateInput).toHaveValue("15-01-2026");

  // Partial 2-digit prefix "02" is preserved while typing
  await filingDateInput.click();
  await filingDateInput.fill("");
  await filingDateInput.pressSequentially("02");
  await expect(filingDateInput).toHaveValue("02");
  await filingDateInput.fill("");
  await filingDateInput.blur();

  // BUG-002: Filing number and Fetch from eCourts button are visible
  const filingNumberInput = dialog.getByTestId("new-matter-filing-number");
  await expect(filingNumberInput).toBeVisible();
  const fetchEcourtsBtn = dialog.getByTestId("new-matter-fetch-ecourts");
  await expect(fetchEcourtsBtn).toBeVisible();

  if (!tenant.isLiveProd) {
    // Enter manual Title + Matter Code + Practice Area so we verify non-clobbering
    await dialog.getByLabel(/^Title/i).fill(`Manual Title Preserved ${tag}`);
    await dialog.getByLabel(/Matter code/i).fill(`DEC31-${tag}`.toUpperCase().slice(0, 24));
    const practiceInput = dialog.getByLabel(/Practice area/i);
    if ((await practiceInput.inputValue()).trim() === "") {
      await practiceInput.fill("Commercial Litigation");
    }
    const cnrInput = dialog.getByLabel(/CNR number/i);
    await cnrInput.fill(cnr);
    await fetchEcourtsBtn.click();

    // Verify all blank fields auto-populated from eCourts lookup while manual Title stayed intact
    await expect(filingNumberInput).toHaveValue("FIL-515/2026", { timeout: 15_000 });
    await expect(dialog.getByTestId("new-matter-judge-name")).toHaveValue(
      "Hon'ble Justice Prathiba M. Singh",
    );
    await expect(dialog.getByTestId("new-matter-court-forum-number")).toHaveValue("Court 14");
    await expect(dialog.getByTestId("new-matter-item-number")).toHaveValue("29");
    await expect(filingDateInput).toHaveValue("12-07-2026");
    await expect(dialog.getByTestId("new-matter-next-hearing-on")).toHaveValue("18-02-2027");
    await expect(dialog.getByLabel(/^Title/i)).toHaveValue(`Manual Title Preserved ${tag}`);
  } else {
    // On live prod, close cleanly without creating synthetic matters
    await page.keyboard.press("Escape");
  }

  // Also verify BUG-004 manual DD-MM-YYYY entry on Statutes Point-in-Time page
  await page.goto("/app/statutes/point-in-time");
  const pitDateInput = page.locator('input[placeholder="DD-MM-YYYY"]').first();
  if (await pitDateInput.isVisible({ timeout: 10_000 }).catch(() => false)) {
    await pitDateInput.click();
    await pitDateInput.fill("");
    await pitDateInput.pressSequentially("31-12-2026");
    await expect(pitDateInput).toHaveValue("31-12-2026");
    await pitDateInput.blur();
    await expect(pitDateInput).toHaveValue("31-12-2026");
  }
}

/**
 * BUG-003 & MOB-016/017: Cause List preview & PDF export populate matched
 * official court/judge/item numbers (not "Not Available"), and Contracts AI
 * clause extraction & playbook comparison endpoints succeed cleanly.
 *
 * @param {{ page: Page }} fixtures
 */
async function causeListAutoRetrievalPdfAndContractsAiEndpoints({ page }) {
  const tenant = await bootstrapTenant(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, tenant);

  const tag = runId();
  const hearingDay = "2027-02-19";
  const hearingDayDisplay = "19-02-2027";

  if (!tenant.isLiveProd) {
    const seededJson = await runDec31LocalFixture(
      [
        ...LOCAL_DB_GUARD_LINES,
        "from datetime import date",
        "from caseops_api.db.models import (",
        "    Matter, MatterHearing, MatterHearingStatus, MatterStatus,",
        "    OfficialCauseListEntry, OfficialCauseListSnapshot,",
        ")",
        "from caseops_api.db.session import get_session_factory",
        "with get_session_factory()() as session:",
        "    cid = os.environ['CASEOPS_E2E_COMPANY_ID']",
        "    code = os.environ['CASEOPS_E2E_CODE']",
        "    matter = Matter(",
        "        company_id=cid,",
        "        matter_code=code,",
        "        title='Dec31 Cause List Auto Retrieval Matter',",
        "        practice_area='Commercial Litigation',",
        "        forum_level='high_court',",
        "        status=MatterStatus.ACTIVE,",
        "        court_name='High Court of Delhi',",
        "        case_number='CS(COMM) 901/2026',",
        "    )",
        "    session.add(matter)",
        "    session.flush()",
        "    session.add(MatterHearing(",
        "        company_id=cid,",
        "        matter_id=matter.id,",
        "        hearing_on=date(2027, 2, 19),",
        "        status=MatterHearingStatus.SCHEDULED,",
        "        forum_name='High Court of Delhi',",
        "        court_number=None,",
        "        item_number=None,",
        "        purpose='Arguments',",
        "    ))",
        "    snap = OfficialCauseListSnapshot(",
        "        company_id=cid,",
        "        court_name='High Court of Delhi',",
        "        normalized_court_name='high court of delhi',",
        "        listing_date=date(2027, 2, 19),",
        "        source_name='eCourtsIndia API',",
        "        connector_status='matched',",
        "    )",
        "    session.add(snap)",
        "    session.flush()",
        "    session.add(OfficialCauseListEntry(",
        "        company_id=cid,",
        "        snapshot_id=snap.id,",
        "        matter_id=matter.id,",
        "        listing_date=date(2027, 2, 19),",
        "        case_number='CS(COMM) 901/2026',",
        "        case_title='Dec31 Cause List Auto Retrieval Matter',",
        "        court_number='Court Room 7',",
        "        item_number='14',",
        "        judge_name=\"Hon'ble Justice R. K. Verma\",",
        "        match_status='matched',",
        "        match_reason='case_number_exact',",
        "    ))",
        "    session.commit()",
        "    print(json.dumps({'matter_id': matter.id, 'code': code}))",
      ].join("\n"),
      {
        CASEOPS_E2E_COMPANY_ID: tenant.companyId,
        CASEOPS_E2E_CODE: `CL31-${tag}`.toUpperCase().slice(0, 24),
      },
    );
    const seeded = /** @type {{ matter_id: string; code: string }} */ (JSON.parse(seededJson));

    // Navigate to Cause List, enter 19-02-2027 manually in DD-MM-YYYY format, and preview
    await page.goto("/app/cause-list");
    const dateInputs = page.locator('input[placeholder="DD-MM-YYYY"]');
    await expect(dateInputs.first()).toBeVisible({ timeout: 20_000 });
    await dateInputs.nth(0).fill("");
    await dateInputs.nth(0).pressSequentially(hearingDayDisplay);
    await dateInputs.nth(0).blur();
    await dateInputs.nth(1).fill("");
    await dateInputs.nth(1).pressSequentially(hearingDayDisplay);
    await dateInputs.nth(1).blur();

    await page.getByRole("button", { name: /^Preview$/i }).click();
    const row = page.locator("tbody tr", { hasText: seeded.code }).first();
    await expect(row).toBeVisible({ timeout: 20_000 });
    await expect(row.getByTestId("cause-list-court-number")).toContainText("Court Room 7");
    await expect(row.getByTestId("cause-list-item-number")).toContainText("14");
    await expect(row).toContainText("R. K. Verma");

    // Verify Cause List PDF download endpoint returns valid %PDF- bytes (MOB-021 / BUG-003)
    const pdfRes = await page.request.post(`${apiBaseUrl}/api/cause-lists/download`, {
      headers: tenant.headers,
      data: { date_from: hearingDay, date_to: hearingDay, source: "both" },
    });
    expect(pdfRes.status()).toBe(200);
    expect((pdfRes.headers()["content-type"] || "").toLowerCase()).toContain("application/pdf");
    const pdfBytes = await pdfRes.body();
    expect(pdfBytes.subarray(0, 5).toString("ascii")).toBe("%PDF-");

    // MOB-016 & MOB-017: Create a contract with PDF + playbook, run AI clause extraction
    // and playbook comparison end-to-end and verify HTTP 200 (no LLMProviderError).
    const contract = /** @type {{ id: string }} */ (
      await readJson(
        await page.request.post(`${apiBaseUrl}/api/contracts/`, {
          headers: tenant.headers,
          data: {
            contract_code: `CTR31-${tag}`.toUpperCase().slice(0, 24),
            title: `Dec31 Service Agreement ${tag}`,
            contract_type: "msa",
            counterparty_name: "Vanguard Systems Pvt Ltd",
            governing_law: "India",
          },
        }),
        "Create contract for AI clause & playbook test",
      )
    );
    const contractPdf = buildMinimalPdf([
      "MASTER SERVICES AGREEMENT",
      "1. Confidentiality: Receiving party shall keep confidential information secret for 3 years.",
      "2. Limitation of Liability: Total aggregate liability shall not exceed 12 months fees.",
      "3. Termination: Either party may terminate for convenience on 30 days written notice.",
    ]);
    const uploadedAttachment = /** @type {{ id: string }} */ (
      await readJson(
        await page.request.post(`${apiBaseUrl}/api/contracts/${contract.id}/attachments`, {
          headers: tenant.headers,
          multipart: {
            file: {
              name: `MSA_${tag}.pdf`,
              mimeType: "application/pdf",
              buffer: contractPdf,
            },
          },
        }),
        "Upload contract PDF",
      )
    );
    await runDec31LocalFixture(
      [
        ...LOCAL_DB_GUARD_LINES,
        "from caseops_api.workers.document_processor import main",
        "rc = main(['--once', '--skip-migrations'])",
        "assert rc == 0, f'document_processor exited with {rc}'",
      ].join("\n"),
      {},
    );
    const wsRes = /** @type {{ attachments?: Array<{ id: string; processing_status?: string }> }} */ (
      await readJson(
        await page.request.get(`${apiBaseUrl}/api/contracts/${contract.id}/workspace`, {
          headers: tenant.headers,
        }),
        "Fetch indexed contract workspace",
      )
    );
    const indexedAttachment = (wsRes.attachments || []).find(
      (a) => a.id === uploadedAttachment.id,
    );
    expect(indexedAttachment && indexedAttachment.processing_status).toBe("indexed");

    const extractRes = await page.request.post(
      `${apiBaseUrl}/api/ai/contracts/${contract.id}/clauses/extract`,
      { headers: tenant.headers },
    );
    expect(
      extractRes.status(),
      `Clause extraction failed: ${await extractRes.text().catch(() => "")}`,
    ).toBe(200);

    await readJson(
      await page.request.post(
        `${apiBaseUrl}/api/ai/contracts/${contract.id}/playbook/install-default`,
        { headers: tenant.headers },
      ),
      "Install default Indian-commercial playbook",
    );
    const compareRes = await page.request.post(
      `${apiBaseUrl}/api/ai/contracts/${contract.id}/playbook/compare`,
      { headers: tenant.headers },
    );
    expect(
      compareRes.status(),
      `Playbook compare failed: ${await compareRes.text().catch(() => "")}`,
    ).toBe(200);
  } else {
    // Live production mode: verify Cause List preview page loads and PDF export returns %PDF-
    await page.goto("/app/cause-list");
    await expect(page.getByRole("button", { name: /^Preview$/i })).toBeVisible({ timeout: 20_000 });
    const todayIso = new Date().toISOString().slice(0, 10);
    const pdfRes = await page.request.post(`${apiBaseUrl}/api/cause-lists/download`, {
      headers: tenant.headers,
      data: { date_from: todayIso, date_to: todayIso, source: "both" },
    });
    expect(pdfRes.status()).toBe(200);
    expect((pdfRes.headers()["content-type"] || "").toLowerCase()).toContain("application/pdf");
    const pdfBytes = await pdfRes.body();
    expect(pdfBytes.subarray(0, 5).toString("ascii")).toBe("%PDF-");
  }
}

module.exports = {
  ipTopNavigationMoreIpDropdownDesktopAndPhone,
  dateInputManualDdMmYyyyAndNewMatterEcourtsLookup,
  causeListAutoRetrievalPdfAndContractsAiEndpoints,
};
