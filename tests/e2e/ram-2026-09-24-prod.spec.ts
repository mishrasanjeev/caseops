import { randomUUID } from "node:crypto";
import { runLocalPythonFixture } from "./support/local-python-fixture";
import path from "node:path";

import { expect, test } from "@playwright/test";

import { noPaidProviderHeaders } from "./support/cost-controls";
import { apiBaseUrl, e2eEnv, repoRoot } from "./support/env";
import { persistFixtureProcessEvidence } from "./support/fixture-process";
import { requireFixtureDatabaseUrl } from "./support/fixture-database";

const web = process.env.PROD_BASE_URL || process.env.CASEOPS_WEB_BASE_URL || "http://127.0.0.1:3000";
const api = process.env.PROD_API_BASE_URL || apiBaseUrl;
const production = new URL(web).hostname === "caseops.ai";

const legacyMatters = [
  ["3f01ac0c-df3c-40ea-846f-bda253168f8c", "2026-11-04", "case_tracking"],
  ["2c324e89-9ead-4e16-abd6-4a923733add6", "2026-09-25", "case_tracking"],
  ["84ac219b-1133-4cf5-8272-16bbdc2a1ee5", "2026-05-15", "unknown"],
  ["3701d1bc-a9c8-4ed6-a9f7-0f1092559733", "2026-05-15", "unknown"],
] as const;

async function waitForSignInForm(page: import("@playwright/test").Page) {
  await page.waitForFunction(() => {
    const form = document.querySelector('form[aria-label="Sign in"]');
    return form && Object.keys(form).some((key) => key.startsWith("__react"));
  });
}

async function localSignedMatterSelection(matterId: string, membershipId: string): Promise<string> {
  if (production || !["127.0.0.1", "localhost"].includes(new URL(api).hostname)) {
    throw new Error("Nonbillable selection fixtures are loopback-only.");
  }
  const python = process.env.CASEOPS_E2E_PYTHON || path.join(
    repoRoot, "apps", "api", ".venv",
    process.platform === "win32" ? "Scripts" : "bin",
    process.platform === "win32" ? "python.exe" : "python",
  );
  const script = [
    "import sys",
    "from sqlalchemy import text",
    "from caseops_api.db.session import get_session_factory",
    "from caseops_api.db.models import Matter",
    "from caseops_api.schemas.case_tracking import CaseTrackingSearchResultRecord",
    "from caseops_api.services.case_tracking import _matter_selection_token",
    "from caseops_api.services.identity import get_session_context",
    "with get_session_factory()() as session:",
    "    if session.bind.dialect.name == 'postgresql': session.execute(text('SET TRANSACTION READ ONLY'))",
    "    matter = session.get(Matter, sys.argv[1])",
    "    context = get_session_context(session, sys.argv[2])",
    "    assert matter is not None and matter.company_id == context.company.id and matter.is_active",
    "    result = CaseTrackingSearchResultRecord(provider='ecourtsindia', cnr_number='DLHC010012342026', case_number='WP(C) 1/2026', court_code='DLHC', court_name='Delhi High Court', case_title='Selected candidate', party_names=[], current_status='Pending', current_stage='Arguments', next_hearing_on=None, source_url=None)",
    "    print(_matter_selection_token(context=context, matter=matter, result=result))",
  ].join("\n");
  const dockerProject = process.env.CASEOPS_E2E_DOCKER_PROJECT;
  const dockerComposeFile = process.env.CASEOPS_E2E_DOCKER_COMPOSE_FILE;
  if (dockerProject && !dockerComposeFile) {
    throw new Error("Docker acceptance requires its exact Compose file.");
  }
  if (dockerProject && (!process.env.CASEOPS_E2E_AUTH_SECRET || !process.env.CASEOPS_E2E_DATABASE_URL)) {
    throw new Error("Docker selection requires its explicit fixture secret and isolated database URL.");
  }
  const ownedSqliteUrl = "sqlite+pysqlite:///" + path.join(repoRoot, "caseops-e2e.db").replace(/\\/g, "/");
  requireFixtureDatabaseUrl(e2eEnv.CASEOPS_DATABASE_URL, dockerProject ? "" : ownedSqliteUrl);
  const startedAt = new Date().toISOString();
  const started = performance.now();
  const run = await runLocalPythonFixture(python, ["-c", script, matterId, membershipId], {
    cwd: path.join(repoRoot, "apps", "api"),
    env: { ...process.env, ...e2eEnv, PYTHONPATH: path.join(repoRoot, "apps", "api", "src") },
    encoding: "utf8",
    timeout: 30_000,
  });
  const { receipt: evidence } = await persistFixtureProcessEvidence(
    test.info(), "selection-fixture-process", run, startedAt, performance.now() - started,
  );
  if (run.error || run.status !== 0) {
    throw new Error(`Could not create local nonbillable selection: ${evidence}`);
  }
  return run.stdout.trim();
}

test("Matter court link shows the user-selected case without provider spend in local UI", async ({ page, request }) => {
  test.skip(production, "Local UI journey uses deterministic nonbillable provider evidence.");
  const suffix = randomUUID().slice(0, 8);
  const slug = `ecourt-link-${suffix}`;
  const email = `${slug}@example.com`;
  const password = `Local-${randomUUID()}!`;
  const boot = await request.post(`${api}/api/bootstrap/company`, {
    headers: noPaidProviderHeaders,
    data: {
      company_name: slug,
      company_slug: slug,
      company_type: "law_firm",
      owner_full_name: "eCourts QA",
      owner_email: email,
      owner_password: password,
    },
  });
  expect(boot.status(), await boot.text()).toBe(200);
  const bootData = await boot.json();
  const headers = {
    ...noPaidProviderHeaders,
    Authorization: `Bearer ${bootData.access_token as string}`,
  };
  const created = await request.post(`${api}/api/matters/`, {
    headers,
    data: {
      title: "Example Petitioner v Example Respondent",
      matter_code: `EC-LINK-${suffix}`,
      practice_area: "litigation",
      forum_level: "high_court",
      court_name: "Delhi High Court",
      case_number: "WP(C) 1/2026",
      cnr_number: "DLHC010012342026",
      status: "active",
    },
  });
  expect(created.status(), await created.text()).toBe(200);
  const matterId = (await created.json()).id as string;
  const selectedToken = await localSignedMatterSelection(matterId, bootData.membership.id as string);
  await page.setExtraHTTPHeaders(noPaidProviderHeaders);
  await page.goto(`${web}/sign-in`);
  await waitForSignInForm(page);
  await page.locator("#company-slug").fill(slug);
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL(/\/app(?:[/?]|$)/);
  await page.goto(`${web}/app/matters/${matterId}`);
  const court = page.getByRole("link", { name: "Delhi High Court", exact: true });
  await expect(court).toBeVisible();
  const href = await court.getAttribute("href");
  expect(href).toContain(`/app/case-tracking?matterId=${matterId}`);

  await page.route("**/api/case-tracking/status", async (route) => {
    await route.fulfill({ json: {
      enabled: true, configured: true, provider: "ecourtsindia",
      scheduled_sync_local_time: "18:00", scheduled_sync_timezone: "Asia/Kolkata",
    } });
  });
  await page.route(`**/api/case-tracking/matters/${matterId}/resolve`, async (route) => {
    expect(route.request().headers()["x-caseops-automated-test"]).toBe("no-paid-providers");
    await route.fulfill({ json: {
      provider: "ecourtsindia", status: "multiple_matches", results: [{
        provider: "ecourtsindia", cnr_number: "DLHC010099992026",
        case_number: "WP(C) 99/2026", court_code: "DLHC", court_name: "Delhi High Court",
        case_title: "First candidate", party_names: [],
        current_status: "Pending", current_stage: "Arguments", next_hearing_on: null,
        source_url: null, provenance_label: "Provider-normalized case status", link_token: "selection-1",
      }, {
        provider: "ecourtsindia", cnr_number: "DLHC010012342026",
        case_number: "WP(C) 1/2026", court_code: "DLHC", court_name: "Delhi High Court",
        case_title: "Selected candidate", party_names: [],
        current_status: "Pending", current_stage: "Arguments", next_hearing_on: null,
        source_url: null, provenance_label: "Provider-normalized case status", link_token: selectedToken,
      }],
    } });
  });
  await page.route("**/api/case-tracking/search", async (route) => {
    expect(route.request().headers()["x-caseops-automated-test"]).toBe("no-paid-providers");
    expect(route.request().postDataJSON()).toEqual({
      query: "Selected candidate", cnr_number: "DLHC010012342026", case_number: "WP(C) 1/2026",
      court_code: null, matter_id: matterId,
    });
    await route.fulfill({ json: {
      provider: "ecourtsindia", results: [{
        provider: "ecourtsindia", cnr_number: "DLHC010099992026",
        case_number: "WP(C) 99/2026", court_code: "DLHC", court_name: "Delhi High Court",
        case_title: "Unmatched result", party_names: [], current_status: "Pending",
        current_stage: null, next_hearing_on: null, source_url: null, link_token: null,
      }, {
        provider: "ecourtsindia", cnr_number: "DLHC010012342026",
        case_number: "WP(C) 1/2026", court_code: "DLHC", court_name: "Delhi High Court",
        case_title: "Selected candidate", party_names: [], current_status: "Pending",
        current_stage: null, next_hearing_on: null, source_url: null,
        link_token: selectedToken,
      }],
    } });
  });
  await page.goto(`${web}${href}`);
  await page.getByTestId("matter-case-resolve-submit").click();
  await expect(page.getByText(/Multiple verified candidates remain/)).toBeVisible();
  await expect(page.getByTestId("matter-case-candidate")).toHaveCount(2);
  const linkResponsePromise = page.waitForResponse((response) =>
    response.url().endsWith(`/api/case-tracking/matters/${matterId}/link`) &&
    response.request().method() === "POST",
  );
  await page.getByTestId("matter-case-candidate").nth(1).getByTestId("matter-case-link-submit").click();
  const linkResponse = await linkResponsePromise;
  expect(linkResponse.status(), await linkResponse.text()).toBe(200);
  expect(linkResponse.request().postDataJSON()).toEqual({ link_token: selectedToken });
  expect(linkResponse.request().headers()["x-caseops-automated-test"]).toBe("no-paid-providers");
  await expect(page.getByTestId("matter-case-candidate").nth(1).getByTestId("matter-case-linked")).toBeVisible();
  await expect(page.getByTestId("matter-case-candidate").first().getByTestId("matter-case-link-submit")).toBeVisible();
  await page.getByTestId("case-tracking-query").fill("Selected candidate");
  await page.getByTestId("case-tracking-search-submit").click();
  await expect(page.getByText("Does not match this Matter")).toBeVisible();
  const replayResponsePromise = page.waitForResponse((response) =>
    response.url().endsWith(`/api/case-tracking/matters/${matterId}/link`) &&
    response.request().method() === "POST",
  );
  await page.getByTestId("matter-search-link-submit").click();
  const replayResponse = await replayResponsePromise;
  expect(replayResponse.status(), await replayResponse.text()).toBe(200);
  expect(replayResponse.request().postDataJSON()).toEqual({ link_token: selectedToken });
  await expect(page.getByTestId("matter-search-linked")).toBeVisible();
  const bookmarks = await request.get(`${api}/api/case-tracking/bookmarks`, { headers });
  expect(bookmarks.status(), await bookmarks.text()).toBe(200);
  expect((await bookmarks.json()).bookmarks.filter((row: { matter_id: string }) =>
    row.matter_id === matterId,
  )).toHaveLength(1);
});

test("QA-owned matter has a canonical hearing and automated eCourts lookup cannot spend", async ({ page, request }) => {
  test.setTimeout(90_000);
  test.skip(!production, "Production QA workspace acceptance only.");
  const slug = process.env.CASEOPS_PROD_TEST_SLUG ?? process.env.CASEOPS_RAM_PROD_SLUG;
  const email = process.env.CASEOPS_PROD_TEST_EMAIL ?? process.env.CASEOPS_RAM_PROD_EMAIL;
  const password = process.env.CASEOPS_PROD_TEST_PASSWORD ?? process.env.CASEOPS_RAM_PROD_PASSWORD;
  if (!slug || !email || !password) throw new Error("Production test credentials are required.");
  const login = await request.post(`${api}/api/auth/login`, {
    headers: noPaidProviderHeaders,
    data: { company_slug: slug, email, password },
  });
  expect(login.status(), await login.text()).toBe(200);
  const headers = {
    ...noPaidProviderHeaders,
    Authorization: `Bearer ${(await login.json()).access_token as string}`,
  };
  const hearingDate = new Date(Date.now() + 4 * 86_400_000).toISOString().slice(0, 10);
  const code = `SEP24-${randomUUID().slice(0, 8).toUpperCase()}`;
  const created = await request.post(`${api}/api/matters/`, {
    headers,
    data: {
      title: "QA canonical hearing acceptance",
      matter_code: code,
      practice_area: "litigation",
      forum_level: "high_court",
      court_name: "Delhi High Court",
      // Registry-shaped: case type, digits, year. A hex slice here parsed only
      // when it happened to end in a digit, so this journey passed 62.5% of runs.
      case_number: `WP(C) ${100000 + Math.floor(Math.random() * 900000)}/2026`,
      next_hearing_on: hearingDate,
      status: "active",
    },
  });
  expect(created.status(), await created.text()).toBe(200);
  const matterId = (await created.json()).id as string;
  try {
    const workspace = await request.get(`${api}/api/matters/${matterId}/workspace`, { headers });
    expect(workspace.status(), await workspace.text()).toBe(200);
    const data = await workspace.json();
    expect(data.matter.next_hearing_on).toBe(hearingDate);
    expect(data.hearings.filter((row: { hearing_on: string; status: string }) =>
      row.hearing_on === hearingDate && row.status === "scheduled",
    )).toHaveLength(1);
    await page.setExtraHTTPHeaders(noPaidProviderHeaders);
    await page.goto(`${web}/sign-in`);
    await waitForSignInForm(page);
    await page.locator("#company-slug").fill(slug);
    await page.locator("#email").fill(email);
    await page.locator("#password").fill(password);
    await page.locator('button[type="submit"]').click();
    await page.waitForURL(/\/app(?:[/?]|$)/);
    await page.goto(`${web}/app/matters/${matterId}`);
    const court = page.locator('a[href*="/app/case-tracking?matterId="]').first();
    await expect(court).toBeVisible();
    const href = await court.getAttribute("href");
    expect(href).toContain("/app/case-tracking?matterId=");
    await page.goto(`${web}${href}`);
    await page.getByTestId("matter-case-resolve-submit").click();
    await expect(page.getByTestId("matter-case-resolution").getByRole("alert")).toContainText(/no external request was made/i);
    await page.goto(`${web}/app/hearings`);
    await page.getByLabel("Exact hearing date").fill(hearingDate);
    await expect(page.locator(`a[href*="/app/matters/${matterId}"]`).first()).toBeVisible();
  } finally {
    const current = await request.get(`${api}/api/matters/${matterId}`, { headers });
    expect(current.status(), await current.text()).toBe(200);
    const matter = (await current.json()) as { status: string; updated_at: string };
    if (matter.status !== "disposed") {
      const disposed = await request.patch(`${api}/api/matters/${matterId}/lifecycle/status`, {
        headers,
        data: {
          to_status: "disposed",
          expected_from_status: matter.status,
          expected_updated_at: matter.updated_at,
          reason: "Dispose the synthetic QA hearing acceptance Matter.",
        },
      });
      expect(disposed.status(), await disposed.text()).toBe(200);
    }
  }
});

test("reported legacy Matters retain backfilled hearing evidence in their authorized workspace", async ({ page, request }) => {
  test.setTimeout(120_000);
  test.skip(!production, "Exact legacy-record acceptance is production-only.");
  const slug = process.env.CASEOPS_LEGACY_PROD_TEST_SLUG;
  const email = process.env.CASEOPS_LEGACY_PROD_TEST_EMAIL;
  const password = process.env.CASEOPS_LEGACY_PROD_TEST_PASSWORD;
  const configured = [slug, email, password].filter(Boolean).length;
  test.skip(configured === 0,
    "Exact legacy records require credentials for their owning tenant; QA workspace credentials cannot access them.");
  if (!slug || !email || !password) throw new Error("Legacy tenant credentials are required.");
  const login = await request.post(`${api}/api/auth/login`, {
    headers: noPaidProviderHeaders,
    data: { company_slug: slug, email, password },
  });
  expect(login.status(), await login.text()).toBe(200);
  const headers = {
    ...noPaidProviderHeaders,
    Authorization: `Bearer ${(await login.json()).access_token as string}`,
  };
  await page.setExtraHTTPHeaders(noPaidProviderHeaders);
  await page.goto(`${web}/sign-in`);
  await waitForSignInForm(page);
  await page.locator("#company-slug").fill(slug);
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL(/\/app(?:[/?]|$)/);
  for (const [id, date, source] of legacyMatters) {
    const workspace = await request.get(`${api}/api/matters/${id}/workspace`, { headers });
    expect(workspace.status(), await workspace.text()).toBe(200);
    const before = await workspace.json();
    expect(before.matter.next_hearing_on).toBe(date);
    expect(before.matter.next_hearing_source).toBe(source);
    expect(before.hearings.filter((row: { hearing_on: string; status: string }) =>
      row.hearing_on === date && row.status === "scheduled",
    )).toHaveLength(1);
    await page.goto(`${web}/app/matters/${id}`);
    await page.reload();
    await expect(page.getByText("Matter summary", { exact: true })).toBeVisible();
    const reloaded = await request.get(`${api}/api/matters/${id}/workspace`, { headers });
    expect(reloaded.status(), await reloaded.text()).toBe(200);
    expect((await reloaded.json()).matter.next_hearing_on).toBe(date);
  }
  await page.goto(`${web}/app/matters/${legacyMatters[0][0]}`);
  const court = page.locator('a[href*="/app/case-tracking?matterId="]').first();
  await expect(court).toBeVisible();
  const href = await court.getAttribute("href");
  expect(href).toContain("/app/case-tracking?matterId=");
  await page.goto(`${web}${href}`);
  await page.getByTestId("matter-case-resolve-submit").click();
  await expect(page.getByTestId("matter-case-resolution").getByRole("alert")).toContainText(/no external request was made/i);
  await page.goto(`${web}/app/hearings`);
  await page.getByLabel("Exact hearing date").fill("2026-09-25");
  await expect(page.locator(`a[href*="/app/matters/${legacyMatters[1][0]}"]`).first()).toBeVisible();
});
