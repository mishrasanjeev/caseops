// @ts-check
// Run-only bodies for bugs8-2026-12-14-core-and-dates.spec.ts.
"use strict";

const { randomBytes } = require("node:crypto");
const path = require("node:path");
const { expect } = require("@playwright/test");
const { localTransportHeaders, noPaidProviderHeaders } = require("./support/cost-controls");
const { e2eEnv, repoRoot } = require("./support/env");
const { runLocalPythonFixture } = require("./support/local-python-fixture");
const { runId } = require("./support/run-id");

/** @typedef {import("@playwright/test").Page} Page */
/** @typedef {import("@playwright/test").APIRequestContext} APIRequestContext */
/** @typedef {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page" | "request">} PageAndRequest */
/** @typedef {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page" | "browser" | "request">} PageBrowserRequest */

/** @typedef {{ webBase: string; apiBase: string; slug: string; email: string; password: string; localBootstrapped: boolean }} Bugs8Config */
/** @typedef {{ access_token: string; company: { id: string; slug: string }; membership: { id: string; role: string } }} LoginPayload */
/** @typedef {{ id: string; matter_code: string; title: string; status: string; updated_at: string }} MatterSummary */

/** @type {Bugs8Config | null} */
let cachedLoopbackConfig = null;

/** @param {string} rawUrl */
function isLoopbackHost(rawUrl) {
  const host = new URL(rawUrl).hostname;
  return host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
}

/**
 * Resolve target URLs and credentials strictly from environment variables.
 * Never hardcode production passwords or personal email addresses.
 * On loopback targets where password is unset, bootstrap one ephemeral tenant per worker.
 * @param {APIRequestContext} request
 * @returns {Promise<Bugs8Config>}
 */
async function loadConfig(request) {
  const webBase = (process.env.CASEOPS_WEB_BASE_URL || "http://localhost:3100").replace(/\/$/, "");
  const apiBase = (
    process.env.CASEOPS_API_BASE_URL ||
    process.env.PROD_API_BASE_URL ||
    `http://127.0.0.1:${process.env.CASEOPS_E2E_API_PORT || "8000"}`
  ).replace(/\/$/, "");
  const isLoopback = isLoopbackHost(webBase) && isLoopbackHost(apiBase);
  const slug = (process.env.CASEOPS_E2E_COMPANY_SLUG || process.env.CASEOPS_RAM_PROD_SLUG || "").trim();
  const email = (process.env.CASEOPS_E2E_EMAIL || process.env.CASEOPS_RAM_PROD_EMAIL || "").trim();
  const password = (process.env.CASEOPS_E2E_PASSWORD || process.env.CASEOPS_RAM_PROD_PASSWORD || "").trim();
  if (password) {
    if (!slug || !email) {
      throw new Error(
        "CASEOPS_E2E_COMPANY_SLUG and CASEOPS_E2E_EMAIL (or CASEOPS_RAM_PROD_SLUG and CASEOPS_RAM_PROD_EMAIL) are required alongside password.",
      );
    }
    const canSeedLocal =
      isLoopback && Boolean((process.env.CASEOPS_E2E_DATABASE_URL || process.env.CASEOPS_DATABASE_URL || "").trim());
    return { webBase, apiBase, slug, email, password, localBootstrapped: canSeedLocal };
  }
  if (!isLoopback) {
    throw new Error(
      "CASEOPS_E2E_PASSWORD (or CASEOPS_RAM_PROD_PASSWORD) is required; refusing to run without credentials from environment.",
    );
  }
  if (cachedLoopbackConfig && cachedLoopbackConfig.apiBase === apiBase) {
    return cachedLoopbackConfig;
  }
  const tag = runId();
  const ciSlug = `bugs8-core-${tag}`;
  const ciEmail = `owner-${ciSlug}@example.com`;
  const ciPassword = `Bugs8Core!${randomBytes(6).toString("hex")}`;
  const resp = await request.post(`${apiBase}/api/bootstrap/company`, {
    headers: noPaidProviderHeaders,
    data: {
      company_name: `Bugs8 Core CI ${tag}`,
      company_slug: ciSlug,
      company_type: "law_firm",
      owner_full_name: "Bugs8 Core Owner",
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
  const istToday = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const [y, m, d] = istToday.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + offsetDays));
  return dt.toISOString().slice(0, 10);
}

/** @param {number} offsetDays */
function ddMmYyyyOffset(offsetDays) {
  const [y, m, d] = isoDateOffset(offsetDays).split("-");
  return `${d}-${m}-${y}`;
}

/** @param {Page} page @param {Bugs8Config} cfg */
async function signInThroughUi(page, cfg) {
  await page.setExtraHTTPHeaders(localTransportHeaders(cfg.webBase));
  await page.goto(`${cfg.webBase}/sign-in`);
  await page.locator("#company-slug").fill(cfg.slug);
  await page.locator("#email").fill(cfg.email);
  await page.locator("#password").fill(cfg.password);
  await page.getByRole("button", { name: /^Sign in$/ }).click();
  await page.waitForURL(/\/app(?:[/?]|$)/);
}

/** @param {APIRequestContext} request @param {Bugs8Config} cfg */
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
 * @param {APIRequestContext} request
 * @param {Bugs8Config} cfg
 * @param {Record<string, string>} headers
 * @param {Record<string, unknown>} payload
 * @returns {Promise<MatterSummary>}
 */
async function createSyntheticMatter(request, cfg, headers, payload) {
  const res = await request.post(`${cfg.apiBase}/api/matters/`, { headers, data: payload });
  expect(res.status(), `Create synthetic matter failed (${await res.text()})`).toBe(200);
  return /** @type {MatterSummary} */ (await res.json());
}

/**
 * @param {APIRequestContext} request
 * @param {Bugs8Config} cfg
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
    // Cleanup must not mask an assertion failure.
  }
}

/**
 * @param {APIRequestContext} request
 * @param {Bugs8Config} cfg
 * @param {Record<string, string>} headers
 * @param {string} contractId
 */
async function archiveContractQuietly(request, cfg, headers, contractId) {
  try {
    await request.patch(`${cfg.apiBase}/api/contracts/${contractId}`, {
      headers,
      data: { status: "archived" },
    });
  } catch {
    // Cleanup must not mask an assertion failure.
  }
}

/**
 * Assert zero native browser date/datetime-local inputs exist on the current page.
 * @param {Page} page
 * @param {string} surface
 */
async function assertNoNativeDateInputs(page, surface) {
  await expect(
    page.locator('input[type="date"], input[type="datetime-local"]'),
    `${surface} must not render native date or datetime-local inputs`,
  ).toHaveCount(0);
}

/**
 * Execute an inline Python fixture against an ephemeral loopback tenant only.
 * @param {Bugs8Config} cfg
 * @param {string} script
 * @param {Record<string, string>} fixtureEnv
 * @param {string[]} [scriptArgs]
 * @returns {Promise<string>}
 */
async function runBugs8LocalFixture(cfg, script, fixtureEnv, scriptArgs = []) {
  if (!cfg.localBootstrapped || !isLoopbackHost(cfg.webBase) || !isLoopbackHost(cfg.apiBase)) {
    throw new Error("Local Python fixture requires a freshly bootstrapped loopback tenant.");
  }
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
  const result = await runLocalPythonFixture(python, ["-c", script, ...scriptArgs], {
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

const LOCAL_DB_GUARD_LINES = [
  "import json, os, sys",
  "from pathlib import Path",
  "from sqlalchemy.engine import make_url",
  "url = make_url(os.environ['CASEOPS_DATABASE_URL'])",
  "assert not url.query",
  "assert ((url.drivername=='postgresql+psycopg' and url.host in {'localhost','127.0.0.1','::1'} and url.database) or (url.drivername=='sqlite+pysqlite' and Path(url.database).is_absolute() and Path(url.database).resolve().is_relative_to(Path.cwd().resolve()))) or (callable(globals().get('__caseops_is_owned_fixture_database__')) and __caseops_is_owned_fixture_database__(os.environ['CASEOPS_DATABASE_URL']))",
];

/**
 * Case 1: AISH-01 Recently Opened + AISH-02 Global DD-MM-YYYY Create/Edit/Display.
 * @param {PageAndRequest} fixtures
 */
async function recentlyOpenedMattersAndGlobalDates({ page, request }) {
  const cfg = await loadConfig(request);
  const { headers } = await apiAuth(request, cfg);
  const tag = runId();
  /** @type {string[]} */
  const disposableMatterIds = [];
  /** @type {string | null} */
  let disposableContractId = null;

  try {
    // --- AISH-01: Ensure >= 6 active matters and pick one NOT currently in top-5 Recently opened ---
    const summaryBeforeRes = await request.get(
      `${cfg.apiBase}/api/matters/dashboard-summary?recent_limit=5`,
      { headers },
    );
    expect(summaryBeforeRes.status(), "Fetch dashboard summary").toBe(200);
    const summaryBefore = /** @type {{ recent_matters: MatterSummary[] }} */ (
      await summaryBeforeRes.json()
    );
    const topFiveIds = new Set(summaryBefore.recent_matters.map((m) => m.id));

    const listRes = await request.get(`${cfg.apiBase}/api/matters/?limit=50&status=active`, {
      headers,
    });
    expect(listRes.status(), "List active matters").toBe(200);
    const listBody = /** @type {{ matters: MatterSummary[] }} */ (await listRes.json());
    let targetRecentMatter = listBody.matters.find((m) => !topFiveIds.has(m.id)) || null;

    if (!targetRecentMatter) {
      const needed = Math.max(6 - listBody.matters.length, 1);
      for (let i = 1; i <= needed; i += 1) {
        const created = await createSyntheticMatter(request, cfg, headers, {
          title: `Bugs8 Recent Pool Matter ${i} ${tag}`,
          matter_code: `B8R-${tag}-${i}`,
          practice_area: "Commercial Litigation",
          forum_level: "high_court",
          court_name: "Delhi High Court",
          status: "active",
        });
        disposableMatterIds.push(created.id);
      }
      const refreshedSummaryRes = await request.get(
        `${cfg.apiBase}/api/matters/dashboard-summary?recent_limit=5`,
        { headers },
      );
      expect(refreshedSummaryRes.status()).toBe(200);
      const refreshedSummary = /** @type {{ recent_matters: MatterSummary[] }} */ (
        await refreshedSummaryRes.json()
      );
      const refreshedTopFive = new Set(refreshedSummary.recent_matters.map((m) => m.id));
      const refreshedListRes = await request.get(`${cfg.apiBase}/api/matters/?limit=50&status=active`, {
        headers,
      });
      const refreshedList = /** @type {{ matters: MatterSummary[] }} */ (
        await refreshedListRes.json()
      );
      targetRecentMatter =
        refreshedList.matters.find((m) => !refreshedTopFive.has(m.id)) ||
        refreshedSummary.recent_matters[refreshedSummary.recent_matters.length - 1] ||
        null;
    }
    expect(targetRecentMatter, "Must have a target matter outside top-1 Recently opened").not.toBeNull();
    const targetMatter = /** @type {MatterSummary} */ (targetRecentMatter);

    // Create 1 disposable matter & 1 disposable contract for AISH-02 DD-MM-YYYY checks.
    const dateMatter = await createSyntheticMatter(request, cfg, headers, {
      title: `Bugs8 Date Roundtrip Matter ${tag}`,
      matter_code: `B8D-${tag}`,
      practice_area: "Commercial Litigation",
      forum_level: "high_court",
      court_name: "Delhi High Court",
      status: "active",
      next_hearing_on: "2026-12-14",
    });
    disposableMatterIds.push(dateMatter.id);

    const contractRes = await request.post(`${cfg.apiBase}/api/contracts/`, {
      headers,
      data: {
        title: `Bugs8 Date Contract ${tag}`,
        contract_code: `B8C-${tag}`,
        counterparty_name: "Meridian Components Pvt Ltd",
        contract_type: "Non-Disclosure Agreement",
        contract_type_key: "nda",
        effective_on: "2026-12-14",
        expires_on: "2027-06-20",
        jurisdiction: "New Delhi, India",
        summary: "Synthetic contract for DD-MM-YYYY verification.",
      },
    });
    expect(contractRes.status(), `Create disposable contract (${await contractRes.text()})`).toBe(200);
    const dateContract = /** @type {{ id: string }} */ (await contractRes.json());
    disposableContractId = dateContract.id;

    await page.setViewportSize({ width: 1440, height: 900 });
    await signInThroughUi(page, cfg);

    // Open target matter cockpit and wait for POST /api/matters/{id}/recent-view (204).
    const recentViewPromise = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === `/api/matters/${targetMatter.id}/recent-view` &&
        r.request().method() === "POST",
      { timeout: 20_000 },
    );
    await page.goto(`${cfg.webBase}/app/matters/${targetMatter.id}`);
    const recentViewResp = await recentViewPromise;
    expect(recentViewResp.status(), "POST /recent-view must return 204").toBe(204);

    // Navigate back to Home Dashboard /app and verify targetMatter is FIRST under "Recently opened".
    const summaryAfterPromise = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === "/api/matters/dashboard-summary" &&
        r.request().method() === "GET",
      { timeout: 20_000 },
    );
    await page.goto(`${cfg.webBase}/app`);
    await summaryAfterPromise;
    await assertNoNativeDateInputs(page, "Home dashboard");

    const recentlyOpenedCard = page
      .locator("section")
      .filter({ has: page.getByRole("heading", { name: "Recently opened", exact: true }) })
      .locator("ul")
      .first();
    const firstRecentLink = recentlyOpenedCard.locator("li").first().locator("a");
    await expect(firstRecentLink).toBeVisible({ timeout: 15_000 });
    await expect(firstRecentLink).toHaveAttribute("href", `/app/matters/${targetMatter.id}`);

    // --- AISH-02: Matter overview edit & round-trip DD-MM-YYYY without day/month reversal ---
    await page.goto(`${cfg.webBase}/app/matters/${dateMatter.id}`);
    await assertNoNativeDateInputs(page, "Matter overview");
    await expect(page.locator("main")).toContainText("14-12-2026");
    await expect(page.locator("main")).not.toContainText("12/14/2026");

    await page.getByRole("button", { name: "Edit matter" }).click();
    await assertNoNativeDateInputs(page, "Matter edit form");
    const nextHearingInput = page.getByTestId("matter-edit-next-hearing");
    await expect(nextHearingInput).toHaveAttribute("data-date-input", "date");
    await expect(nextHearingInput).toHaveValue("14-12-2026");

    // Reject impossible calendar date 31-02-2026.
    await nextHearingInput.fill("31-02-2026");
    await expect(nextHearingInput).toHaveAttribute("data-bad-date", "true");

    // Enter 05-08-2027 (5 August 2027) and confirm round-trip without becoming 08-05-2027.
    await nextHearingInput.fill("05-08-2027");
    await expect(nextHearingInput).toHaveValue("05-08-2027");
    await expect(nextHearingInput).not.toHaveAttribute("data-bad-date", "true");

    const patchMatterPromise = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === `/api/matters/${dateMatter.id}` &&
        r.request().method() === "PATCH",
    );
    await page.getByTestId("matter-edit-save").click();
    expect((await patchMatterPromise).status()).toBe(200);
    await expect(page.locator("main")).toContainText("05-08-2027");
    await expect(page.locator("main")).not.toContainText("08-05-2027");

    await page.reload();
    await expect(page.locator("main")).toContainText("05-08-2027");
    await expect(page.locator("main")).not.toContainText("08-05-2027");
    await page.getByRole("button", { name: "Edit matter" }).click();
    await expect(page.getByTestId("matter-edit-next-hearing")).toHaveValue("05-08-2027");
    await page.getByTestId("matter-edit-cancel").click();

    // --- AISH-02: Tasks & Deadlines page ---
    await page.goto(`${cfg.webBase}/app/matters/${dateMatter.id}/tasks`);
    await assertNoNativeDateInputs(page, "Matter tasks & deadlines");
    const taskDateInput = page.locator('input[data-date-input="date"]').first();
    await expect(taskDateInput).toBeVisible();
    await taskDateInput.fill("25-12-2026");
    await expect(taskDateInput).toHaveValue("25-12-2026");
    await expect(taskDateInput).not.toHaveAttribute("data-bad-date", "true");
    await taskDateInput.fill("31-02-2026");
    await expect(taskDateInput).toHaveAttribute("data-bad-date", "true");

    // --- AISH-02: Hearings page ---
    await page.goto(`${cfg.webBase}/app/matters/${dateMatter.id}/hearings`);
    await assertNoNativeDateInputs(page, "Matter hearings");
    const scheduleBtn = page.getByRole("button", { name: /Schedule hearing/i }).first();
    if (await scheduleBtn.isVisible()) {
      await scheduleBtn.click();
      await assertNoNativeDateInputs(page, "Schedule hearing dialog");
      await expect(page.locator('[role="dialog"] input[data-date-input="date"]').first()).toBeVisible();
      await page.keyboard.press("Escape");
    }

    // --- AISH-02: Contract page display + edit round-trip ---
    await page.goto(`${cfg.webBase}/app/contracts/${dateContract.id}`);
    await assertNoNativeDateInputs(page, "Contract detail");
    await expect(page.locator("main")).toContainText("14-12-2026");
    await expect(page.locator("main")).not.toContainText("12/14/2026");

    await page.getByRole("button", { name: "Edit contract" }).click();
    await assertNoNativeDateInputs(page, "Contract edit form");
    const effectiveInput = page.locator("#edit-contract-effective_on");
    const expiryInput = page.locator("#edit-contract-expires_on");
    await expect(effectiveInput).toHaveAttribute("data-date-input", "date");
    await expect(effectiveInput).toHaveValue("14-12-2026");
    await expect(expiryInput).toHaveAttribute("data-date-input", "date");

    await expiryInput.fill("31-02-2026");
    await expect(expiryInput).toHaveAttribute("data-bad-date", "true");

    await expiryInput.fill("05-08-2027");
    await expect(expiryInput).toHaveValue("05-08-2027");
    await expect(expiryInput).not.toHaveAttribute("data-bad-date", "true");
    await page.getByRole("button", { name: "Save contract" }).click();
    await expect(page.locator("main")).toContainText("05-08-2027");
    await expect(page.locator("main")).not.toContainText("08-05-2027");

    await page.reload();
    await expect(page.locator("main")).toContainText("05-08-2027");
    await expect(page.locator("main")).not.toContainText("08-05-2027");
  } finally {
    if (disposableContractId) {
      await archiveContractQuietly(request, cfg, headers, disposableContractId);
    }
    for (const id of disposableMatterIds) {
      await disposeMatterQuietly(request, cfg, headers, id, "Cleanup Bugs (8) Case 1 fixture.");
    }
  }
}

/**
 * Case 2: AISH-03 Past Due Date Rejection + AISH-04 Overdue Task Escalation to Admin +
 * AISH-05 Completed Hearings Read-Only.
 * @param {PageAndRequest} fixtures
 */
async function taskPastDueDateOverdueEscalationAndCompletedHearings({ page, request }) {
  const cfg = await loadConfig(request);
  const { actor, headers } = await apiAuth(request, cfg);
  const tag = runId();

  const matter = await createSyntheticMatter(request, cfg, headers, {
    title: `Bugs8 Tasks Hearings Matter ${tag}`,
    matter_code: `B8TH-${tag}`,
    practice_area: "Commercial Litigation",
    forum_level: "high_court",
    court_name: "Delhi High Court",
    status: "active",
  });

  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signInThroughUi(page, cfg);

    // --- AISH-03: Past due date rejection (UI inline alert + API 422) ---
    await page.goto(`${cfg.webBase}/app/matters/${matter.id}/tasks`);
    const taskForm = page.locator('main form:has(input[placeholder="Prepare reply affidavit"])');
    const titleInput = taskForm.getByPlaceholder("Prepare reply affidavit");
    const dueInput = taskForm.locator('input[data-date-input="date"]').first();

    // Use -2 days so the date is strictly in the past across both UTC browser and Asia/Kolkata server clocks.
    await titleInput.fill(`Backdated compliance check ${tag}`);
    await dueInput.fill(ddMmYyyyOffset(-2));
    await taskForm.getByRole("button", { name: /^Add$/ }).click();

    const alert = page.getByTestId("create-task-error");
    await expect(alert).toBeVisible({ timeout: 15_000 });
    await expect(alert).toHaveAttribute("role", "alert");
    await expect(alert).toContainText(/cannot be in the past/i);

    const apiPastRes = await request.post(`${cfg.apiBase}/api/matters/${matter.id}/tasks`, {
      headers,
      data: {
        title: `API backdated task ${tag}`,
        due_on: isoDateOffset(-2),
        priority: "high",
      },
    });
    expect(apiPastRes.status(), "API must reject past task due_on with 422").toBe(422);
    expect(await apiPastRes.text()).toMatch(/cannot be in the past/i);

    // Valid future date succeeds and renders DD-MM-YYYY.
    const futureDdMmYyyy = ddMmYyyyOffset(5);
    await dueInput.fill(futureDdMmYyyy);
    await taskForm.getByRole("button", { name: /^Add$/ }).click();
    await expect(page.getByText(`Backdated compliance check ${tag}`)).toBeVisible({ timeout: 15_000 });
    await expect(page.locator("main")).toContainText(futureDdMmYyyy);

    // --- AISH-04: Automated overdue task reassignment to Admin (preserving completed tasks) ---
    if (cfg.localBootstrapped) {
      const empEmail = `member-${tag}@example.com`;
      const empRes = await request.post(`${cfg.apiBase}/api/companies/current/users`, {
        headers,
        data: {
          full_name: "Associate Member",
          email: empEmail,
          role: "member",
          password: `AssocPass!${randomBytes(6).toString("hex")}`,
        },
      });
      expect(empRes.status(), `Seed local member user (${await empRes.text()})`).toBe(200);
      const empBody = /** @type {{ membership_id: string }} */ (await empRes.json());

      const seedScript = [
        ...LOCAL_DB_GUARD_LINES,
        "from datetime import timedelta",
        "from caseops_api.db.models import Company, MatterTask, MatterTaskStatus",
        "from caseops_api.db.session import get_session_factory",
        "from caseops_api.services.tenant_time import company_today",
        "member_mid = sys.argv[1]",
        "with get_session_factory()() as session:",
        "    company = session.get(Company, os.environ['CASEOPS_E2E_COMPANY_ID'])",
        "    assert company is not None and company.slug == os.environ['CASEOPS_E2E_COMPANY_SLUG'] and (company.slug.startswith('bugs8-') or company.slug == 'test-legal')",
        "    past = company_today(company) - timedelta(days=3)",
        "    t_inc = MatterTask(company_id=company.id, matter_id=os.environ['CASEOPS_E2E_MATTER_ID'], created_by_membership_id=member_mid, owner_membership_id=member_mid, title='Overdue employee task', due_on=past, status=MatterTaskStatus.TODO, priority='high')",
        "    t_done = MatterTask(company_id=company.id, matter_id=os.environ['CASEOPS_E2E_MATTER_ID'], created_by_membership_id=member_mid, owner_membership_id=member_mid, title='Completed overdue employee task', due_on=past, status=MatterTaskStatus.COMPLETED, priority='medium')",
        "    session.add_all([t_inc, t_done])",
        "    session.commit()",
        "    print(json.dumps({'incomplete_id': t_inc.id, 'completed_id': t_done.id}))",
      ].join("\n");
      const seededJson = await runBugs8LocalFixture(
        cfg,
        seedScript,
        {
          CASEOPS_E2E_COMPANY_ID: actor.company.id,
          CASEOPS_E2E_COMPANY_SLUG: actor.company.slug,
          CASEOPS_E2E_MATTER_ID: matter.id,
        },
        [empBody.membership_id],
      );
      const seeded = /** @type {{ incomplete_id: string; completed_id: string }} */ (
        JSON.parse(seededJson.split(/\r?\n/).pop() || "{}")
      );

      // Managed tasks read triggers automatic Admin escalation for incomplete overdue tasks only.
      const managedRes = await request.get(`${cfg.apiBase}/api/matters/${matter.id}/tasks/managed`, {
        headers,
      });
      expect(managedRes.status()).toBe(200);
      const managedPayload = /** @type {{ tasks: Array<{ id: string; owner_membership_id: string | null; status: string }> }} */ (
        await managedRes.json()
      );
      const byId = new Map(managedPayload.tasks.map((t) => [t.id, t]));
      expect(
        byId.get(seeded.incomplete_id)?.owner_membership_id,
        "Overdue incomplete task must auto-reassign to active Admin/Owner",
      ).toBe(actor.membership.id);
      expect(
        byId.get(seeded.completed_id)?.owner_membership_id,
        "Completed overdue task must NEVER be reassigned",
      ).toBe(empBody.membership_id);

      await page.reload();
      await expect(page.getByTestId(`matter-task-${seeded.incomplete_id}`)).toContainText(
        /Overdue — (?:automatically reassigned|escalated) to Admin/i,
      );
    } else {
      // Production-safe verification without raw DB mutation:
      // create a task due today (assigned to an active non-admin member if one exists), mark it
      // completed, and verify managed-task reads succeed cleanly and never mutate completed ownership.
      const usersRes = await request.get(`${cfg.apiBase}/api/companies/current/users`, { headers });
      let assigneeId = actor.membership.id;
      if (usersRes.status() === 200) {
        const usersBody = /** @type {{ users?: Array<{ membership_id: string; role: string; membership_active: boolean; user_active: boolean }> }} */ (
          await usersRes.json()
        );
        const nonAdmin = (usersBody.users || []).find(
          (u) =>
            u.membership_active &&
            u.user_active &&
            !["admin", "owner"].includes((u.role || "").toLowerCase()),
        );
        if (nonAdmin) assigneeId = nonAdmin.membership_id;
      }
      const todayTaskRes = await request.post(`${cfg.apiBase}/api/matters/${matter.id}/tasks`, {
        headers,
        data: {
          title: `Completed preservation check ${tag}`,
          due_on: isoDateOffset(0),
          priority: "medium",
          owner_membership_id: assigneeId,
        },
      });
      expect(todayTaskRes.status()).toBe(200);
      const todayTask = /** @type {{ id: string }} */ (await todayTaskRes.json());
      const completeTaskRes = await request.patch(
        `${cfg.apiBase}/api/matters/${matter.id}/tasks/${todayTask.id}`,
        { headers, data: { status: "completed" } },
      );
      expect(completeTaskRes.status()).toBe(200);

      const managedRes = await request.get(`${cfg.apiBase}/api/matters/${matter.id}/tasks/managed`, {
        headers,
      });
      expect(managedRes.status()).toBe(200);
      const managedPayload = /** @type {{ tasks: Array<{ id: string; owner_membership_id: string | null; status: string }> }} */ (
        await managedRes.json()
      );
      const completedRow = managedPayload.tasks.find((t) => t.id === todayTask.id);
      expect(completedRow?.status).toBe("completed");
      expect(completedRow?.owner_membership_id).toBe(assigneeId);
    }

    // --- AISH-05: Completed hearings are read-only in UI (Edit hidden) and locked via API (409) ---
    const hearingRes = await request.post(`${cfg.apiBase}/api/matters/${matter.id}/hearings`, {
      headers,
      data: {
        hearing_on: isoDateOffset(7),
        forum_name: "Delhi High Court, Court 3",
        purpose: `Interim arguments ${tag}`,
      },
    });
    expect(hearingRes.status(), `Schedule hearing failed (${await hearingRes.text()})`).toBe(200);
    const hearing = /** @type {{ id: string }} */ (await hearingRes.json());

    await page.goto(`${cfg.webBase}/app/matters/${matter.id}/hearings`);
    await expect(page.getByTestId(`hearing-edit-${hearing.id}`)).toBeVisible({ timeout: 15_000 });

    const completeRespPromise = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === `/api/matters/${matter.id}/hearings/${hearing.id}/complete` &&
        r.request().method() === "POST",
    );
    await page.getByTestId(`hearing-complete-${hearing.id}`).click();
    expect((await completeRespPromise).status()).toBe(200);

    const completedRow = page.getByTestId(`completed-hearing-${hearing.id}`);
    await expect(completedRow).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId(`hearing-edit-${hearing.id}`)).toHaveCount(0);
    await expect(completedRow.getByRole("button", { name: /^Edit$/i })).toHaveCount(0);

    const patchCompletedRes = await request.patch(
      `${cfg.apiBase}/api/matters/${matter.id}/hearings/${hearing.id}/details`,
      {
        headers,
        data: { purpose: "Attempted post-completion tamper" },
      },
    );
    expect(patchCompletedRes.status(), "Completed hearing edit must return 409 Conflict").toBe(409);
  } finally {
    await disposeMatterQuietly(request, cfg, headers, matter.id, "Cleanup Bugs (8) Case 2 fixture.");
  }
}

/**
 * Case 3: UDAY-01 Mailbox Attachments + UDAY-02 Drive Preview No Download +
 * UDAY-04 New Workspace Form Validation + AISH-06 Tenant Playbook Scope +
 * AISH-07 Predictive Intelligence No Run ID + AISH-11 & UDAY-07 Admin Teams.
 * @param {PageBrowserRequest} fixtures
 */
async function mailboxDriveWorkspaceValidationPlaybookPredictiveAndTeams({ page, browser, request }) {
  const cfg = await loadConfig(request);
  const { actor, headers } = await apiAuth(request, cfg);
  const tag = runId();
  const teamSlug = `qa-team-${tag.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 20)}`;
  /** @type {string | null} */
  let createdTeamId = null;
  /** @type {string | null} */
  let disposableContractId = null;

  const matter = await createSyntheticMatter(request, cfg, headers, {
    title: `Bugs8 Modules Matter ${tag}`,
    matter_code: `B8MOD-${tag}`,
    practice_area: "Commercial Litigation",
    forum_level: "high_court",
    court_name: "Delhi High Court",
    status: "active",
  });

  try {
    const contractRes = await request.post(`${cfg.apiBase}/api/contracts/`, {
      headers,
      data: {
        title: `Bugs8 Playbook Scope Contract ${tag}`,
        contract_code: `B8PB-${tag}`,
        counterparty_name: "Sovereign Logistics Ltd",
        contract_type: "Non-Disclosure Agreement",
        contract_type_key: "nda",
        effective_on: isoDateOffset(0),
        expires_on: isoDateOffset(180),
        jurisdiction: "New Delhi, India",
      },
    });
    expect(contractRes.status()).toBe(200);
    const contract = /** @type {{ id: string }} */ (await contractRes.json());
    disposableContractId = contract.id;

    // --- UDAY-01: Verify attachment content route is mounted (404, never 405) ---
    const probeHash = "0".repeat(64);
    const routeProbeRes = await request.get(
      `${cfg.apiBase}/api/mailbox/messages/00000000-0000-0000-0000-000000000000/attachments/${probeHash}/content`,
      { headers },
    );
    expect(routeProbeRes.status(), "Mailbox attachment content route must be mounted (404, not 405)").toBe(404);

    /** @type {{ message_id: string; attachment_key: string; drive_candidate_id: string } | null} */
    let seededLocalMailDrive = null;
    if (cfg.localBootstrapped) {
      const uploadRes = await request.post(`${cfg.apiBase}/api/matters/${matter.id}/attachments`, {
        headers,
        multipart: {
          file: {
            name: "InterimOrder.txt",
            mimeType: "text/plain",
            buffer: Buffer.from("Certified copy of interim order dated 14-12-2026.\n", "utf8"),
          },
          document_type: "other",
        },
      });
      expect([200, 201], `Upload mailbox fixture attachment (${await uploadRes.text()})`).toContain(uploadRes.status());
      const uploadedAtt = /** @type {{ id: string; size_bytes?: number }} */ (await uploadRes.json());
      const seedScript = [
        ...LOCAL_DB_GUARD_LINES,
        "from datetime import UTC, datetime",
        "from uuid import uuid4",
        "from sqlalchemy import select",
        "from caseops_api.db.models import (",
        "    Company, DriveFileCandidate, DriveProvider, MailboxAttachmentCandidate,",
        "    MailboxAttachmentCandidateStatus, MailboxConnectionStatus, MailboxImportStatus,",
        "    MailboxMessageImport, MailboxProvider, ReviewCandidateStatus, UserMailboxConnection,",
        ")",
        "from caseops_api.db.session import get_session_factory",
        "att_id = sys.argv[1]",
        "with get_session_factory()() as session:",
        "    company = session.get(Company, os.environ['CASEOPS_E2E_COMPANY_ID'])",
        "    assert company is not None and company.slug == os.environ['CASEOPS_E2E_COMPANY_SLUG'] and (company.slug.startswith('bugs8-') or company.slug == 'test-legal')",
        "    matter_id = os.environ['CASEOPS_E2E_MATTER_ID']",
        "    mid = os.environ['CASEOPS_E2E_MEMBERSHIP_ID']",
        "    conn = session.scalar(select(UserMailboxConnection).where(UserMailboxConnection.company_id == company.id, UserMailboxConnection.membership_id == mid, UserMailboxConnection.provider == MailboxProvider.GMAIL))",
        "    if conn is None:",
        "        conn = UserMailboxConnection(company_id=company.id, membership_id=mid, provider=MailboxProvider.GMAIL, display_email='mailbox-qa@example.com', status=MailboxConnectionStatus.CONNECTED)",
        "        session.add(conn)",
        "        session.flush()",
        "    msg = MailboxMessageImport(company_id=company.id, mailbox_connection_id=conn.id, matter_id=matter_id, provider_message_id=f'b8-msg-{uuid4().hex[:8]}', subject='Court Filing Order Notice', sender_name='Registry Desk', occurred_at=datetime(2026, 12, 14, 9, 30, tzinfo=UTC), snippet='Order copy attached.', attachment_count=1, status=MailboxImportStatus.CONTENT_IMPORTED)",
        "    session.add(msg)",
        "    session.flush()",
        "    att_key = 'a' * 64",
        "    cand = MailboxAttachmentCandidate(company_id=company.id, message_import_id=msg.id, matter_id=matter_id, provider_attachment_ref_hash=att_key, filename='InterimOrder.txt', content_type='text/plain', size_bytes=48, imported_attachment_id=att_id, status=MailboxAttachmentCandidateStatus.APPROVED_IMPORTED)",
        "    session.add(cand)",
        "    drive_cand = DriveFileCandidate(company_id=company.id, provider=DriveProvider.GOOGLE_DRIVE, provider_file_id=f'b8-drive-{uuid4().hex[:8]}', provider_version='v1', name='Executed-NDA.pdf', mime_type='application/pdf', size_bytes=1024, owner_display='Firm Admin', modified_time=datetime(2026, 12, 14, 10, 0, tzinfo=UTC), web_url='https://drive.google.com/file/d/bugs8-preview-only/view', status=ReviewCandidateStatus.NEW)",
        "    session.add(drive_cand)",
        "    session.commit()",
        "    print(json.dumps({'message_id': msg.id, 'attachment_key': att_key, 'drive_candidate_id': drive_cand.id}))",
      ].join("\n");
      const out = await runBugs8LocalFixture(
        cfg,
        seedScript,
        {
          CASEOPS_E2E_COMPANY_ID: actor.company.id,
          CASEOPS_E2E_COMPANY_SLUG: actor.company.slug,
          CASEOPS_E2E_MATTER_ID: matter.id,
          CASEOPS_E2E_MEMBERSHIP_ID: actor.membership.id,
        },
        [uploadedAtt.id],
      );
      seededLocalMailDrive = /** @type {{ message_id: string; attachment_key: string; drive_candidate_id: string }} */ (
        JSON.parse(out.split(/\r?\n/).pop() || "{}")
      );
    }

    await page.setViewportSize({ width: 1440, height: 900 });
    await signInThroughUi(page, cfg);

    // --- UDAY-01: Mailbox UI preview & download controls ---
    await page.goto(`${cfg.webBase}/app/mailbox`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 15_000 });
    if (seededLocalMailDrive) {
      await page.getByTestId(`mailbox-view-${seededLocalMailDrive.message_id}`).click();
      const dialog = page.getByTestId("mailbox-preview-dialog");
      await expect(dialog).toBeVisible({ timeout: 15_000 });
      const openBtn = dialog.getByTestId(`mailbox-attachment-open-${seededLocalMailDrive.attachment_key}`);
      const previewBtn = dialog.getByTestId(`mailbox-attachment-preview-btn-${seededLocalMailDrive.attachment_key}`);
      const downloadBtn = dialog.getByTestId(`mailbox-attachment-download-btn-${seededLocalMailDrive.attachment_key}`);
      await expect(openBtn).toBeVisible({ timeout: 15_000 });
      await expect(previewBtn).toBeVisible({ timeout: 15_000 });
      await expect(downloadBtn).toBeVisible({ timeout: 15_000 });

      await previewBtn.click();
      await expect(dialog.getByTestId("mailbox-attachment-preview-panel")).toBeVisible({ timeout: 15_000 });
      await expect(dialog.getByTestId("mailbox-attachment-preview-text")).toContainText(
        "Certified copy of interim order dated 14-12-2026.",
        { timeout: 15_000 },
      );

      const dlRespPromise = page.waitForResponse(
        (r) =>
          new URL(r.url()).pathname ===
            `/api/mailbox/messages/${seededLocalMailDrive.message_id}/attachments/${seededLocalMailDrive.attachment_key}/content` &&
          new URL(r.url()).searchParams.get("download") === "1",
        { timeout: 15_000 },
      );
      await dialog.getByTestId("mailbox-attachment-preview-download").click();
      expect((await dlRespPromise).status()).toBe(200);
      await page.keyboard.press("Escape");
    } else {
      const msgWithAttachments = page
        .locator('[data-testid^="mailbox-row-"]')
        .filter({ hasText: /Attachments:\s*[1-9]/ })
        .first();
      if ((await msgWithAttachments.count()) > 0) {
        await msgWithAttachments.locator('[data-testid^="mailbox-view-"]').click();
        const dialog = page.getByTestId("mailbox-preview-dialog");
        await expect(dialog).toBeVisible({ timeout: 15_000 });
        await expect(dialog.getByTestId("mailbox-preview-attachments")).toBeVisible({ timeout: 15_000 });
        const dlBtn = dialog.locator('[data-testid^="mailbox-attachment-download-btn-"]').first();
        if ((await dlBtn.count()) > 0) {
          await expect(dialog.locator('[data-testid^="mailbox-attachment-open-"]').first()).toBeVisible({ timeout: 15_000 });
          await expect(dlBtn).toBeVisible({ timeout: 15_000 });
        }
        await page.keyboard.press("Escape");
      }
    }

    // --- UDAY-02: Drive preview has ZERO Download button and preserves Open in Drive ---
    await page.goto(`${cfg.webBase}/app/drive`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 15_000 });
    const driveViewTrigger = seededLocalMailDrive
      ? page.getByTestId(`drive-view-${seededLocalMailDrive.drive_candidate_id}`)
      : page.locator('[data-testid^="drive-view-"]').first();
    if (seededLocalMailDrive) {
      await expect(driveViewTrigger).toBeVisible({ timeout: 15_000 });
    }
    if ((await driveViewTrigger.count()) > 0) {
      await driveViewTrigger.click();
      const driveDialog = page.getByTestId("drive-preview-dialog");
      await expect(driveDialog).toBeVisible({ timeout: 15_000 });
      await expect(driveDialog.getByTestId("drive-preview-type")).toBeVisible({ timeout: 15_000 });
      await expect(driveDialog.getByTestId("drive-preview-download")).toHaveCount(0);
      await expect(driveDialog.getByRole("button", { name: /^Download$/i })).toHaveCount(0);
      if (seededLocalMailDrive) {
        await expect(driveDialog.getByRole("link", { name: /Open in Drive/i })).toBeVisible({ timeout: 15_000 });
      }
      await page.keyboard.press("Escape");
    }

    // --- UDAY-04: New Workspace form validation parity BEFORE any OTP call ---
    const anonContext = await browser.newContext({
      extraHTTPHeaders: localTransportHeaders(cfg.webBase),
    });
    try {
      const anonPage = await anonContext.newPage();
      let otpCallCount = 0;
      await anonPage.route("**/api/auth/workspace-otp/send", async (route) => {
        otpCallCount += 1;
        await route.abort();
      });

      await anonPage.goto(`${cfg.webBase}/sign-in?tab=new`, { waitUntil: "domcontentloaded" });
      await expect(anonPage.getByRole("tab", { name: "New workspace", selected: true })).toBeVisible({
        timeout: 15_000,
      });
      const submitBtn = anonPage.getByRole("button", { name: /^Create workspace$/i });
      await expect(submitBtn).toBeVisible({ timeout: 15_000 });

      // Numeric-only Firm Name & symbol-only Full Name rejected inline.
      await anonPage.getByLabel(/Firm \/ organisation name/i).fill("12345");
      await anonPage.getByLabel(/Workspace address/i).fill("valid-firm-qa");
      await anonPage.getByLabel(/Your full name/i).fill("@#$%");
      await anonPage.getByLabel(/Your work email/i).fill("qa-workspace@example.com");
      await anonPage.getByLabel(/^Password$/i).fill("StrongPass123!");
      await submitBtn.click();

      await expect(anonPage.locator("#new-company-name-error")).toBeVisible();
      await expect(anonPage.locator("#owner-full-name-error")).toBeVisible();
      expect(otpCallCount, "Invalid names must never trigger OTP call").toBe(0);

      // Invalid Workspace addresses rejected with "Workspace address" wording.
      await anonPage.getByLabel(/Firm \/ organisation name/i).fill("Aster Legal LLP");
      await anonPage.getByLabel(/Your full name/i).fill("Priya Sharma");
      for (const badSlug of ["Bad_Slug", "-bad", "bad--slug", "bad slug"]) {
        await anonPage.getByLabel(/Workspace address/i).fill(badSlug);
        await submitBtn.click();
        const slugError = anonPage.locator("#new-company-slug-error");
        await expect(slugError, `Bad slug "${badSlug}" must show inline error`).toBeVisible();
        await expect(slugError).toContainText(/Workspace address/i);
      }
      expect(otpCallCount, "Invalid workspace addresses must never trigger OTP call").toBe(0);

      // Password containing spaces rejected inline before any OTP call.
      await anonPage.getByLabel(/Workspace address/i).fill("valid-firm-qa");
      await anonPage.getByLabel(/^Password$/i).fill("StrongPass123 ");
      await submitBtn.click();
      const pwError = anonPage.locator("#owner-password-error");
      await expect(pwError).toBeVisible();
      await expect(pwError).toContainText(/must not contain spaces/i);
      expect(otpCallCount, "Password with spaces must never trigger OTP call").toBe(0);
    } finally {
      await anonContext.close();
    }

    // --- AISH-06: Tenant playbook workspace scope copy, Playbook tab switch, and Contract type selector ---
    await page.goto(`${cfg.webBase}/app/contracts/${contract.id}`);
    await page.getByRole("tab", { name: /^Clauses/i }).click();
    const scopeBox = page.getByTestId("tenant-playbook-compare-scope");
    await expect(scopeBox).toBeVisible({ timeout: 15_000 });
    await expect(scopeBox).toContainText(/Workspace-wide playbooks/i);
    const switchBtn = page.getByTestId("switch-to-contract-playbook-tab");
    await expect(switchBtn).toHaveText(/Open contract Playbook tab/i);
    await switchBtn.click();
    await expect(page.getByRole("tab", { name: /^Playbook/i })).toHaveAttribute("aria-selected", "true", {
      timeout: 15_000,
    });

    await page.getByRole("tab", { name: /^Clauses/i }).click();
    await page.getByRole("button", { name: /^(Manage playbooks|Create a playbook)$/ }).click();
    const pbDialog = page.getByRole("dialog");
    await expect(pbDialog).toBeVisible({ timeout: 15_000 });
    await expect(pbDialog.getByTestId("tenant-playbook-scope-banner")).toContainText(
      /Workspace-wide playbooks/i,
      { timeout: 15_000 },
    );
    const newPbBtn = pbDialog.getByRole("button", { name: /New playbook/i });
    await expect(newPbBtn).toBeVisible({ timeout: 15_000 });
    await newPbBtn.click();
    await expect(pbDialog.getByLabel(/Contract type/i)).toBeVisible({ timeout: 15_000 });
    await page.keyboard.press("Escape");

    // --- AISH-07: Predictive Intelligence exposes ZERO raw internal Run/Snapshot UUIDs ---
    await page.goto(`${cfg.webBase}/app/matters/${matter.id}/predictive-intelligence`);
    const predSurface = page
      .locator('[data-testid="predictive-page"], [data-testid="predictive-policy-disabled"]')
      .first();
    await expect(predSurface).toBeVisible({ timeout: 20_000 });
    if ((await page.getByTestId("predictive-page").count()) > 0) {
      await expect(page.getByTestId("predictive-run-id")).toHaveCount(0);
      const predMainText = (await page.locator("main").textContent()) || "";
      expect(predMainText).not.toMatch(/\bRun\s+[0-9a-f]{8}-[0-9a-f]{4}-/i);
      expect(predMainText).not.toMatch(/\bSnapshot\s+[0-9a-f]{8}-[0-9a-f]{4}-/i);
    }

    // --- AISH-11 & UDAY-07: Admin Teams validation + Create + Delete ConfirmDialog ---
    await page.goto(`${cfg.webBase}/app/admin/teams`);
    await page.getByTestId("new-team-trigger").first().click();
    const teamDialog = page.getByRole("dialog");
    await expect(teamDialog).toBeVisible();

    // Invalid names keep valid entered slug intact.
    await teamDialog.locator("#team-slug").fill(teamSlug);
    for (const badName of ["12345", "@#$%", "   "]) {
      await teamDialog.locator("#team-name").fill(badName);
      await teamDialog.getByTestId("new-team-submit").click();
      await expect(teamDialog.locator('[role="alert"]').first()).toBeVisible();
      await expect(teamDialog.locator("#team-slug")).toHaveValue(teamSlug);
    }

    // Invalid slugs keep valid entered name intact.
    const teamName = `QA Team 1 ${tag.slice(-6)}`;
    await teamDialog.locator("#team-name").fill(teamName);
    for (const badSlug of ["QA-Team", "qa_team", "-qa-team", "qa-team-", "qa--team"]) {
      await teamDialog.locator("#team-slug").fill(badSlug);
      await teamDialog.getByTestId("new-team-submit").click();
      await expect(teamDialog.locator('[role="alert"]').first()).toBeVisible();
      await expect(teamDialog.locator("#team-name")).toHaveValue(teamName);
    }

    // Create valid disposable team.
    await teamDialog.locator("#team-slug").fill(teamSlug);
    const createTeamRespPromise = page.waitForResponse(
      (r) => /^\/api\/teams\/?$/.test(new URL(r.url()).pathname) && r.request().method() === "POST",
    );
    await teamDialog.getByTestId("new-team-submit").click();
    const createTeamResp = await createTeamRespPromise;
    expect([200, 201]).toContain(createTeamResp.status());
    const createdTeam = /** @type {{ id: string; slug: string }} */ (await createTeamResp.json());
    createdTeamId = createdTeam.id;

    // Delete opens ConfirmDialog; Cancel retains team, Confirm deletes it.
    const deleteTrigger = page.getByTestId(`team-delete-${teamSlug}`);
    await expect(deleteTrigger).toBeVisible({ timeout: 15_000 });
    await deleteTrigger.click();
    const deleteDialog = page.getByTestId("team-delete-dialog");
    await expect(deleteDialog).toBeVisible({ timeout: 15_000 });
    await deleteDialog.getByRole("button", { name: /^Cancel$/ }).click();
    await expect(deleteDialog).toHaveCount(0, { timeout: 15_000 });
    await expect(deleteTrigger).toBeVisible({ timeout: 15_000 });

    await deleteTrigger.click();
    await expect(deleteDialog).toBeVisible({ timeout: 15_000 });
    const confirmDeleteBtn = deleteDialog.getByRole("button", { name: /^Delete team$/ });
    await expect(confirmDeleteBtn).toBeEnabled({ timeout: 15_000 });
    const deleteTeamRespPromise = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === `/api/teams/${createdTeamId}` &&
        r.request().method() === "DELETE",
      { timeout: 15_000 },
    );
    await confirmDeleteBtn.click();
    expect([200, 204]).toContain((await deleteTeamRespPromise).status());
    await expect(deleteDialog).toHaveCount(0, { timeout: 15_000 });
    await expect(deleteTrigger).toHaveCount(0, { timeout: 15_000 });
    createdTeamId = null;
  } finally {
    if (createdTeamId) {
      await request.delete(`${cfg.apiBase}/api/teams/${createdTeamId}`, { headers }).catch(() => undefined);
    }
    if (disposableContractId) {
      await archiveContractQuietly(request, cfg, headers, disposableContractId);
    }
    await disposeMatterQuietly(request, cfg, headers, matter.id, "Cleanup Bugs (8) Case 3 fixture.");
  }
}

module.exports = {
  recentlyOpenedMattersAndGlobalDates,
  taskPastDueDateOverdueEscalationAndCompletedHearings,
  mailboxDriveWorkspaceValidationPlaybookPredictiveAndTeams,
};
