// @ts-check
// Run-only bodies for iplf-059b-foreign-associate-workflow-2026-08-26.spec.ts. Its declarations, titles and fixtures stay in the spec;
// this module loads only when a test runs (see the spec's body() loader).
"use strict";

const { test, request, expect } = require("@playwright/test");
const { createForeignAssociateFixture, exerciseForeignAssociateJourney, recordForeignAssociateTransaction } = require("./support/iplf059b");
const { apiBaseUrl, repoRoot, e2eEnv } = require("./support/env");
const { expectStatus } = require("./support/iplf058b");
const path = require("node:path");
const { runLocalPythonFixture } = require("./support/local-python-fixture");

/** @typedef {import("@playwright/test").APIRequestContext} APIRequestContext */
/** @typedef {import("@playwright/test").Page} Page */

const PASSWORD = "ForeignAssociateWorkflow2026!";

/** @param {string} companyId @returns {Promise<void>} */ async function grantIpEntitlement(companyId) {
  const python = process.env.CASEOPS_E2E_PYTHON?.trim() || (
    process.platform === "win32"
      ? path.join(repoRoot, "apps", "api", ".venv", "Scripts", "python.exe")
      : path.join(repoRoot, "apps", "api", ".venv", "bin", "python")
  );
  const script = [
    "import os",
    "from caseops_api.db.models import BillingSubscription",
    "from caseops_api.db.session import get_session_factory",
    "session=get_session_factory()()",
    "session.add(BillingSubscription(company_id=os.environ['CASEOPS_E2E_COMPANY_ID'],status='manual_active',segment='law_firm',source='iplf_059b_playwright',externally_billable=False,entitlement_overrides_json={'ip_workspace': True}))",
    "session.commit()",
    "session.close()",
  ].join("; ");
  const result = await runLocalPythonFixture(python, ["-c", script], {
    cwd: repoRoot,
    encoding: "utf8",
    env: {
      ...process.env,
      ...e2eEnv,
      CASEOPS_E2E_COMPANY_ID: companyId,
      PYTHONPATH: [path.join(repoRoot, "apps", "api", "src"), process.env.PYTHONPATH]
        .filter(Boolean)
        .join(path.delimiter),
    },
  });
  expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
}

/** @param {APIRequestContext} api */ async function bootstrap(api) {
  const slug = `foreign-associate-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const email = `owner-${slug}@example.com`;
  const response = await api.post(`${apiBaseUrl}/api/bootstrap/company`, {
    data: {
      company_name: "IPLF 059B Foreign Associate LLP",
      company_slug: slug,
      company_type: "law_firm",
      owner_full_name: "Foreign Filing Partner",
      owner_email: email,
      owner_password: PASSWORD,
    },
  });
  await expectStatus(response, 200, "bootstrap foreign-associate tenant");
  const body = await response.json();
  await grantIpEntitlement(/** @type {string} */ (body.company.id));
  return { ...body, slug, email };
}

/** @param {APIRequestContext} api @param {{ access_token: string; membership: { id: string } }} tenant */ async function enableWorkspace(
  api,
  tenant,
) {
  const headers = { Authorization: `Bearer ${tenant.access_token}` };
  const configured = await api.put(`${apiBaseUrl}/api/ip/workspace/configuration`, {
    headers,
    data: {
      expected_version: null,
      enabled_asset_types: ["trademark"],
      jurisdictions: ["IN", "US"],
      offices: ["Trade Marks Registry Delhi", "USPTO"],
      timezone: "Asia/Kolkata",
      holiday_calendar_key: "foreign-associate-calendar",
      working_day_policy: { working_weekdays: [0, 1, 2, 3, 4] },
      document_taxonomy_version: "ip-taxonomy-2026.1",
      event_catalog_version: "ip-events-v1",
      deadline_rule_versions: { ForeignFilings: "lawyer-reviewed-manual-only-v1" },
      notification_channels: ["in_app", "email"],
      critical_event_policy: { escalation_after_minutes: 30 },
      escalation_owner_membership_id: tenant.membership.id,
      provider_keys: [],
      provider_terms_version: null,
      accept_provider_terms: false,
    },
  });
  await expectStatus(configured, 200, "configure IP workspace");
  const enabled = await api.post(`${apiBaseUrl}/api/ip/workspace/enable`, {
    headers,
    data: {
      expected_config_version: (await configured.json()).configuration.version,
      enabled_automations: [],
    },
  });
  await expectStatus(enabled, 200, "enable IP workspace");
  return headers;
}

/** @param {Page} page @param {string} slug @param {string} email */ async function signIn(page, slug, email) {
  const response = await page.request.post(`${apiBaseUrl}/api/auth/login`, {
    data: { company_slug: slug, email, password: PASSWORD },
  });
  await expectStatus(response, 200, "foreign-associate sign-in");
  const session = await response.json();
  await page.goto("/");
  await page.evaluate((context) => {
    window.localStorage.setItem("caseops.session.context", JSON.stringify(context));
  }, {
    company: session.company,
    user: session.user,
    membership: session.membership,
    capabilities: session.capabilities,
  });
}

/**
 * "IPLF-059B completes every UJ-37 path and exposes responsive evidence queues"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page">} fixtures
 */
async function iplf059bCompletesEveryUj37({ page }) {
  test.setTimeout(360_000);
  page.setDefaultTimeout(25_000);
  const api = await request.newContext();
  const tenant = await bootstrap(api);
  const headers = await enableWorkspace(api, tenant);
  const runId = `${Date.now()}`;
  const fixture = await createForeignAssociateFixture(
    api, apiBaseUrl, headers, tenant.membership.id, runId,
  );
  await exerciseForeignAssociateJourney(api, apiBaseUrl, headers, fixture);

  await signIn(page, tenant.slug, tenant.email);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/app/ip/foreign-associates");
  await expect(page.getByRole("heading", { name: "Foreign associates" })).toBeVisible();
  for (const name of ["All", "Awaiting acknowledgement", "Missing independent evidence"]) {
    const control = page.getByRole("button", { name });
    await expect(control).toBeVisible();
    const box = await control.boundingBox();
    expect(box).not.toBeNull();
    expect(/** @type {NonNullable<typeof box>} */ (box).x).toBeGreaterThanOrEqual(0);
    expect(/** @type {NonNullable<typeof box>} */ (box).x + /** @type {NonNullable<typeof box>} */ (box).width).toBeLessThanOrEqual(360);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)).toBe(false);

  const completedInstruction = page.getByRole("button")
    .filter({ hasText: `TM-US-${runId}` })
    .filter({ hasText: "Completed" });
  await expect(completedInstruction).toHaveCount(1);
  await completedInstruction.click();
  for (const name of ["Instruction", "Actions", "Reminders", "History"]) {
    await expect(page.getByRole("tab", { name })).toBeVisible();
  }
  await expect(page.getByText("Delivered", { exact: true })).toBeVisible();
  await expect(page.getByText("Received", { exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "History" }).click();
  const source = page.getByRole("link", { name: "Open source" }).first();
  await expect(source).toHaveAttribute("href", new RegExp(`/evidence/`));

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole("tab", { name: "Instruction" }).click();
  await expect(page.getByText(`US-TM-${runId}`)).toBeVisible();
  await expect(page.getByText("Verified", { exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Reminders" }).click();
  await expect(page.getByText(/acknowledgement due/i).first()).toBeVisible();

  await page.goto("/guide");
  await expect(page.getByRole("heading", { name: "Foreign-associate filings" })).toBeVisible();
  await page.goto("/law-firms");
  await expect(page.getByRole("heading", { name: "Foreign-associate filing control" })).toBeVisible();
  await api.dispose();
}

/**
 * "IPLF-059B reconciles a committed transaction after a lost response without replay"
 */
async function iplf059bReconcilesACommittedTransaction() {
  let postCount = 0;
  let workspaceReadCount = 0;
  const expectedVersion = 4;
  const instructionId = "instruction-transport-recovery";
  const api = /** @type {APIRequestContext} */ (/** @type {unknown} */ ({
    get: /** @param {string} url */ async (url) => {
      if (url.endsWith("/workspace")) {
        workspaceReadCount += 1;
        const committed = workspaceReadCount > 1;
        return {
          status: () => 200,
          text: async () => "",
          json: async () => committed
            ? {
                instruction: { id: instructionId, row_version: expectedVersion + 1, status: "approved" },
                transactions: [{
                  id: "event-committed-on-server",
                  event_kind: "foreign_associate_instruction_transaction",
                  reason: "IPLF-059B approve reviewed in the dated acceptance journey.",
                  payload_json: {
                    transaction_kind: "approve",
                    row_version_before: expectedVersion,
                    row_version_after: expectedVersion + 1,
                  },
                }],
              }
            : {
                instruction: { id: instructionId, row_version: expectedVersion, status: "draft" },
                transactions: [],
              },
        };
      }
      return {
        status: () => 200,
        text: async () => "",
        json: async () => ({ lifecycle_version: 2 }),
      };
    },
    post: async () => {
      postCount += 1;
      throw new Error("apiRequestContext.post: read ECONNRESET");
    },
  }));

  const result = await recordForeignAssociateTransaction(
    api,
    "https://api.example.test",
    { Authorization: "Bearer test" },
    { docket: { id: "docket-1" }, membershipId: "membership-1" },
    { id: instructionId },
    "approve",
  );

  expect(postCount).toBe(1);
  expect(workspaceReadCount).toBe(2);
  expect(result.instruction.status).toBe("approved");
  expect(result.event.id).toBe("event-committed-on-server");
}

module.exports = {
  iplf059bCompletesEveryUj37,
  iplf059bReconcilesACommittedTransaction,
};
