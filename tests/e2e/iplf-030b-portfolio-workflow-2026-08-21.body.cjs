// @ts-check
// Run-only bodies for iplf-030b-portfolio-workflow-2026-08-21.spec.ts. Its declarations, titles and fixtures stay in the spec;
// this module loads only when a test runs (see the spec's body() loader).
"use strict";

const { test, expect, request } = require("@playwright/test");
const { apiBaseUrl, repoRoot, e2eEnv } = require("./support/env");
const { noPaidProviderHeaders } = require("./support/cost-controls");
const path = require("node:path");
const { runLocalPythonFixture } = require("./support/local-python-fixture");

/** @typedef {import("@playwright/test").Page} Page */
/** @typedef {import("@playwright/test").APIRequestContext} APIRequestContext */

const PASSWORD = "PortfolioWorkflow2026!";

/** @param {string} companyId @returns {Promise<void>} */ async function grantIpEntitlement(companyId) {
  const python = process.platform === "win32"
    ? path.join(repoRoot, "apps", "api", ".venv", "Scripts", "python.exe")
    : path.join(repoRoot, "apps", "api", ".venv", "bin", "python");
  const script = [
    "import os",
    "from caseops_api.db.models import BillingSubscription",
    "from caseops_api.db.session import get_session_factory",
    "session=get_session_factory()()",
    "session.add(BillingSubscription(company_id=os.environ['CASEOPS_E2E_COMPANY_ID'],status='manual_active',segment='law_firm',source='iplf_030b_playwright',externally_billable=False,entitlement_overrides_json={'ip_workspace': True}))",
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
  const slug = `portfolio-workflow-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const email = `owner-${slug}@example.com`;
  const response = await api.post(`${apiBaseUrl}/api/bootstrap/company`, {
    data: {
      company_name: "IPLF 030B Portfolio LLP",
      company_slug: slug,
      company_type: "law_firm",
      owner_full_name: "Portfolio Partner",
      owner_email: email,
      owner_password: PASSWORD,
    },
  });
  expect(response.status(), await response.text()).toBe(200);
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
      jurisdictions: ["IN"],
      offices: ["Trade Marks Registry Mumbai"],
      timezone: "Asia/Kolkata",
      holiday_calendar_key: "portfolio-calendar",
      working_day_policy: { working_weekdays: [0, 1, 2, 3, 4] },
      document_taxonomy_version: "ip-taxonomy-2026.1",
      event_catalog_version: "ip-events-v1",
      deadline_rule_versions: { IN: "2026.1" },
      notification_channels: ["in_app"],
      critical_event_policy: { escalation_after_minutes: 30 },
      escalation_owner_membership_id: tenant.membership.id,
      provider_keys: [],
      provider_terms_version: null,
      accept_provider_terms: false,
    },
  });
  expect(configured.status(), await configured.text()).toBe(200);
  const enabled = await api.post(`${apiBaseUrl}/api/ip/workspace/enable`, {
    headers,
    data: {
      expected_config_version: (await configured.json()).configuration.version,
      enabled_automations: [],
    },
  });
  expect(enabled.status(), await enabled.text()).toBe(200);
  return headers;
}

/** @param {APIRequestContext} api @param {Record<string, string>} headers */ async function seedPortfolio(api, headers) {
  const docketResponse = await api.post(`${apiBaseUrl}/api/ip/dockets`, {
    headers,
    data: {
      title: "ASTER DEVICE",
      restricted: false,
      particulars: {
        form_key: "TM-A",
        form_version: "2026.1",
        mark_kind: "device",
        representation: { document_reference: "document:aster-device", evidence_reference: "e2e:mark:1" },
        classes: [{ class_number: 9, specification: "Downloadable legal software" }],
        use_priority: null,
        parties: [{ role: "applicant", name: "Aster Products Private Limited" }],
        agent: { name: "Rao Trademark Agents" },
        filing_manifest: [{ key: "representation", label: "Mark representation", required: true, evidence_reference: "e2e:mark:1" }],
      },
    },
  });
  expect(docketResponse.status(), await docketResponse.text()).toBe(201);
  const docket = await docketResponse.json();
  const assetResponse = await api.post(`${apiBaseUrl}/api/ip/dockets/${docket.id}/assets`, {
    headers,
    data: { asset_kind: "trademark", jurisdiction: "IN", title: "Aster Device" },
  });
  expect(assetResponse.status(), await assetResponse.text()).toBe(201);
  const asset = await assetResponse.json();
  const applicationResponse = await api.post(
    `${apiBaseUrl}/api/ip/dockets/${docket.id}/applications`,
    {
      headers,
      data: {
        asset_id: asset.id,
        office: "Trade Marks Registry Mumbai",
        jurisdiction: "IN",
        filing_phase: "draft",
        application_number: {
          raw_value: "TM / 2026 / 00421",
          source: "e2e_registry_fixture",
          effective_from: "2026-08-21",
          is_primary: true,
        },
      },
    },
  );
  expect(applicationResponse.status(), await applicationResponse.text()).toBe(201);
  const application = (await applicationResponse.json()).application;
  const proceedingResponse = await api.post(
    `${apiBaseUrl}/api/ip/dockets/${docket.id}/proceedings`,
    {
      headers,
      data: {
        application_id: application.id,
        proceeding_kind: "opposition",
        side: "applicant",
        office: "Trade Marks Registry Mumbai",
        jurisdiction: "IN",
        stage: "draft",
      },
    },
  );
  expect(proceedingResponse.status(), await proceedingResponse.text()).toBe(201);
  const oppositionResponse = await api.post(
    `${apiBaseUrl}/api/ip/dockets/${docket.id}/identifiers`,
    {
      headers,
      data: {
        identifier_kind: "opposition",
        raw_value: "OPP / 88 / 2026",
        office: "Trade Marks Registry Mumbai",
        jurisdiction: "IN",
        source: "e2e_registry_fixture",
        effective_from: "2026-08-21",
        is_primary: true,
        proceeding_id: (await proceedingResponse.json()).id,
      },
    },
  );
  expect(oppositionResponse.status(), await oppositionResponse.text()).toBe(201);
  return /** @type {string} */ (docket.id);
}

/** @param {Page} page @param {string} slug @param {string} email @returns {Promise<void>} */ async function signIn(page, slug, email) {
  await page.goto("/sign-in");
  await page.locator("#company-slug").fill(slug);
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(PASSWORD);
  await page.getByRole("button", { name: /^Sign in$/ }).click();
  await page.waitForURL(/\/app(?:[/?]|$)/);
}

/**
 * "IPLF-030B completes UJ-04 normal and exception workflow"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page">} fixtures
 */
async function iplf030bCompletesUj04Normal({ page }) {
  test.setTimeout(180_000);
  expect(["localhost", "127.0.0.1", "[::1]"].includes(new URL(apiBaseUrl).hostname),
    "Synthetic bootstrap and entitlement writes are loopback-only").toBe(true);
  const api = await request.newContext({ extraHTTPHeaders: noPaidProviderHeaders });
  const tenant = await bootstrap(api);
  const headers = await enableWorkspace(api, tenant);
  const existingDocketId = await seedPortfolio(api, headers);

  await signIn(page, tenant.slug, tenant.email);
  await page.goto("/app/ip/portfolio");
  await expect(page.getByRole("heading", { name: "Trademark portfolio" })).toBeVisible();
  await expect(page.getByText("Aster Device").first()).toBeVisible();
  await expect(page.getByText("TM / 2026 / 00421").first()).toBeVisible();
  await expect(page.getByText("OPP / 88 / 2026").first()).toBeVisible();
  await expect(page.getByText("Registry sync unavailable")).toBeVisible();

  await page.getByLabel("Search marks and registry numbers").fill("opp-88-2026");
  await page.getByRole("button", { name: "Search portfolio" }).click();
  await expect(page.getByText("Aster Device").first()).toBeVisible();

  await page.getByRole("button", { name: "Save view" }).click();
  await page.getByLabel("View name").fill("Opposition register");
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("button", { name: "Update view" })).toBeVisible();

  await page.getByRole("button", { name: "Export" }).click();
  await expect(page.getByRole("heading", { name: "Confirm portfolio export" })).toBeVisible();
  await expect(page.getByText("1 accessible records will be included")).toBeVisible();
  await page.getByRole("button", { name: "Queue export" }).click();
  await expect(page.getByRole("heading", { name: "Recent exports" })).toBeVisible();
  const downloadButton = page.getByRole("button", { name: "Download export" });
  await expect(downloadButton).toBeVisible({ timeout: 30_000 });
  const downloadPromise = page.waitForEvent("download");
  await downloadButton.click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^trademark-portfolio-.+\.csv$/);

  await page.goto("/app/ip/portfolio/imports");
  await expect(page.getByRole("heading", { name: "Trademark portfolio import" })).toBeVisible();
  await page.getByLabel("CSV or XLSX file").setInputFiles({
    name: "iplf-030b-register.csv",
    mimeType: "text/csv",
    buffer: Buffer.from([
      "Title,Mark Text,Nice Class,Applicant,Application Number,Goods/Services,Agent,Jurisdiction,Office",
      "NOVA COUNSEL,NOVA COUNSEL,42,Nova Legal Private Limited,TM / 2026 / 00991,Legal advisory services,Rao Trademark Agents,IN,Trade Marks Registry Mumbai",
      "ASTER DEVICE,ASTER DEVICE,9,Aster Products Private Limited,TM / 2026 / 00421,Downloadable legal software,Rao Trademark Agents,IN,Trade Marks Registry Mumbai",
    ].join("\n")),
  });
  const uploaded = page.waitForResponse(response => new URL(response.url()).pathname === "/api/ip/imports/upload"
    && response.request().method() === "POST");
  await page.getByRole("button", { name: "Validate file" }).click();
  const upload = await uploaded;
  expect(upload.status(), await upload.text()).toBe(201);
  const preview = await upload.json();
  expect(preview.job.total_rows).toBe(2);
  expect(preview.rows[1].reconciliation_decision).toBe("skip");
  expect(preview.rows[1].duplicate_candidates.some(/** @param {{ docket_id: string }} candidate */ (candidate) =>
    candidate.docket_id === existingDocketId)).toBe(true);
  await expect(page.getByRole("heading", { name: "Review iplf-030b-register.csv" })).toBeVisible();
  await expect(page.getByLabel("Decision for row 2")).toHaveText("Skip row");
  await expect(page.getByRole("button", { name: "Commit to portfolio", exact: true })).toBeEnabled();
  await expect(page.getByText("Eligible rows will be committed; duplicate and unusable rows will be skipped.", { exact: true })).toBeVisible();

  await page.getByLabel("Decision for row 2").click();
  await page.getByRole("option", { name: "Link existing docket" }).click();
  await page.getByLabel("Existing docket for row 2").click();
  await page.getByRole("option", { name: "Aster Device" }).click();
  const reconciled = page.waitForResponse(response => new URL(response.url()).pathname ===
    `/api/ip/imports/${preview.job.id}/reconcile` && response.request().method() === "POST");
  await page.getByRole("button", { name: "Save duplicate decisions" }).click();
  const reconciliation = await reconciled;
  expect(reconciliation.status(), await reconciliation.text()).toBe(200);
  const resolved = await reconciliation.json();
  expect(resolved.rows[1].reconciliation_decision).toBe("link_existing");
  expect(resolved.rows[1].reconciled_target_docket_id).toBe(existingDocketId);
  await expect(page.getByRole("button", { name: "Commit to portfolio", exact: true })).toBeEnabled();
  const committed = page.waitForResponse(response => new URL(response.url()).pathname ===
    `/api/ip/imports/${preview.job.id}/commit` && response.request().method() === "POST");
  await page.getByRole("button", { name: "Commit to portfolio" }).click();
  const commit = await committed;
  expect(commit.status(), await commit.text()).toBe(200);
  const saved = await commit.json();
  expect(saved.job.committed_rows).toBe(2);
  expect(saved.job.failed_rows).toBe(0);
  expect(saved.rows[0].created_docket_id).toBeTruthy();
  expect(saved.rows[0].created_docket_id).not.toBe(existingDocketId);
  expect(saved.rows[1].created_docket_id).toBeNull();
  expect(saved.rows[1].reconciled_target_docket_id).toBe(existingDocketId);
  expect(saved.rows.map(/** @param {{ commit_status: string }} row */ (row) => row.commit_status)).toEqual(["committed", "committed"]);
  await expect(
    page.getByRole("region", { name: "Review iplf-030b-register.csv", exact: true })
      .getByText("1 created; 1 linked; 0 skipped (0 duplicates); 0 with notes; 0 failed.", { exact: true }),
  ).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: /iplf-030b-register\.csv/ }).click();
  await expect(page.getByRole("region", { name: "Review iplf-030b-register.csv", exact: true })
    .getByText("1 created; 1 linked; 0 skipped (0 duplicates); 0 with notes; 0 failed.", { exact: true })).toBeVisible();
  const retained = await api.get(`${apiBaseUrl}/api/ip/imports/${preview.job.id}`, { headers });
  expect(retained.status(), await retained.text()).toBe(200);
  expect((await retained.json()).rows).toEqual(saved.rows);

  await page.locator("#main").getByRole("link", { name: "Portfolio", exact: true }).click();
  await page.getByLabel("Search marks and registry numbers").fill("TM / 2026 / 00991");
  await page.getByRole("button", { name: "Search portfolio" }).click();
  await expect(page.getByText("NOVA COUNSEL").first()).toBeVisible();
  await expect(page.getByText("TM / 2026 / 00991").first()).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator("a:visible", { hasText: "NOVA COUNSEL" })).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBe(true);
  await api.dispose();
}

module.exports = {
  iplf030bCompletesUj04Normal,
};
