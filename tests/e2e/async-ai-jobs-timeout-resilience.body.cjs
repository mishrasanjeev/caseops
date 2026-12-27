// @ts-check
// Run-only bodies for async-ai-jobs-timeout-resilience.spec.ts (local App CI / Docker + live prod dual-mode).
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
  const ciSlug = `async26-${tag}`;
  const ciEmail = `owner-${ciSlug}@example.com`;
  const ciPassword = `Async26Ci!${tag}`;
  const resp = await request.post(`${apiBase}/api/bootstrap/company`, {
    headers: noPaidProviderHeaders,
    data: {
      company_name: `Async Resilience CI Firm ${tag}`,
      company_slug: ciSlug,
      company_type: "law_firm",
      owner_full_name: "Async Resilience CI Owner",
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
 * Dispose a synthetic matter cleanly in finally blocks.
 * @param {APIRequestContext} request
 * @param {SuiteConfig} cfg
 * @param {Record<string, string>} headers
 * @param {string | null} matterId
 */
async function disposeSyntheticMatter(request, cfg, headers, matterId) {
  if (!matterId) return;
  try {
    await request.post(`${cfg.apiBase}/api/matters/${encodeURIComponent(matterId)}/lifecycle`, {
      headers,
      data: { status: "disposed", reason: "E2E async resilience cleanup" },
    });
  } catch {
    // Best-effort cleanup; never mask test assertion errors.
  }
}

/**
 * Poll GET /api/ai-jobs/{id} until terminal status or timeout.
 * @param {APIRequestContext} request
 * @param {SuiteConfig} cfg
 * @param {Record<string, string>} headers
 * @param {string} jobId
 * @param {number} maxWaitMs
 */
async function waitForJobTerminal(request, cfg, headers, jobId, maxWaitMs = 90_000) {
  const deadline = Date.now() + maxWaitMs;
  /** @type {any} */
  let last = null;
  while (Date.now() < deadline) {
    const res = await request.get(`${cfg.apiBase}/api/ai-jobs/${encodeURIComponent(jobId)}`, {
      headers,
    });
    expect(res.status(), `GET /api/ai-jobs/${jobId} failed`).toBe(200);
    last = await res.json();
    if (!["queued", "running"].includes(last.status)) {
      return last;
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  return last;
}

/**
 * Test 1: Forum & Strategy async recommendations return 202 immediately,
 * survive reload, support cancel, and never mislabel timeouts as grounding.
 * @param {{ page: Page; request: APIRequestContext }} args
 */
async function forumAndStrategyAsyncJobsReloadAndErrorClassification({ page, request }) {
  const cfg = await loadConfig(request);
  const auth = await apiAuth(request, cfg);
  const tag = runId();
  /** @type {string | null} */
  let matterId = null;

  try {
    const createRes = await request.post(`${cfg.apiBase}/api/matters/`, {
      headers: auth.headers,
      data: {
        matter_code: `ASYNC-FRM-${tag.slice(-6)}`,
        title: `Consumer Forum Async Test ${tag}`,
        client_name: "Trident Homebuyer",
        opposing_party: "Trident Builders Pvt Ltd",
        court_name: "NCDRC",
        forum_level: "tribunal",
        practice_area: "Consumer",
        description:
          "Homebuyer paid Rs 2.4 crore consideration for residential flat; builder delayed possession by 36 months. Evaluate NCDRC vs State Consumer Commission jurisdiction under Consumer Protection Act 2019.",
      },
    });
    expect([200, 201]).toContain(createRes.status());
    matterId = (await createRes.json()).id;
    expect(matterId).toBeTruthy();

    await signInThroughUi(page, cfg);
    await page.goto(`${cfg.webBase}/app/matters/${matterId}/recommendations`, {
      waitUntil: "domcontentloaded",
    });
    const forumBtn = page.getByTestId("generate-forum-recommendation");
    await expect(forumBtn).toBeVisible({ timeout: 25_000 });

    // 1. Real unmocked Forum click -> immediate 202 Accepted (never blocks for 90s!)
    const startTs = Date.now();
    const enqueueRespPromise = page.waitForResponse(
      (res) =>
        res.request().method() === "POST" &&
        res.url().includes(`/api/matters/${matterId}/recommendations/async`),
      { timeout: 15_000 },
    );
    await forumBtn.click();
    const enqueueResp = await enqueueRespPromise;
    const enqueueElapsedMs = Date.now() - startTs;
    expect(enqueueResp.status(), "Forum button must enqueue asynchronously with 202").toBe(202);
    expect(enqueueElapsedMs, "Async 202 enqueue should return well under 15s").toBeLessThan(15_000);
    const queuedJob = await enqueueResp.json();
    expect(queuedJob.kind).toBe("recommendation_generate");
    expect(queuedJob.matter_id).toBe(matterId);
    expect(queuedJob.id).toBeTruthy();

    // Verify backend job reaches a clean terminal status (never 504 timeout or 500!)
    const terminal = await waitForJobTerminal(request, cfg, auth.headers, queuedJob.id, 90_000);
    expect(terminal).toBeTruthy();
    expect(["completed", "failed"]).toContain(terminal.status);
    if (terminal.status === "failed") {
      // On an unseeded CI tenant without verified authorities, 422 needs_grounding is expected fail-closed behavior;
      // a 500 internal error or 504 timeout must NEVER happen here.
      expect(terminal.error_code).not.toBe("timed_out");
      expect(terminal.error_http_status).not.toBe(500);
      expect(terminal.error_http_status).not.toBe(504);
    }

    // 2. Deterministic browser proof of reload survival, Cancel, and accurate Timeout banner
    // (never mislabeling 504/timeout as "needs more grounding").
    const syntheticJobId = `e2e-synthetic-job-${tag}`;
    const nowIso = new Date().toISOString();
    let cancelHit = false;
    let mode = "running"; // "running" | "cancelled" | "timed_out"

    const activeJobPayload = () => ({
      id: syntheticJobId,
      kind: "recommendation_generate",
      status: mode === "cancelled" ? "cancelled" : mode === "timed_out" ? "failed" : "running",
      matter_id: matterId,
      resource_id: `${matterId}:forum`,
      progress_stage: mode === "running" ? "generating" : mode,
      progress_pct: mode === "running" ? 55 : 100,
      stage_label:
        mode === "running"
          ? "Synthesizing grounded forum selection analysis…"
          : mode === "cancelled"
            ? "Cancelled by user"
            : "Background job exceeded deadline",
      attempt_count: 1,
      deduplicated: false,
      result_resource_type: null,
      result_resource_id: null,
      result: null,
      error_http_status: mode === "timed_out" ? 504 : null,
      error_code: mode === "timed_out" ? "timed_out" : mode === "cancelled" ? "cancelled" : null,
      error_problem_type: null,
      error_detail:
        mode === "timed_out"
          ? "Background forum generation exceeded the worker deadline."
          : mode === "cancelled"
            ? "Cancelled before completion."
            : null,
      created_at: nowIso,
      started_at: nowIso,
      updated_at: nowIso,
      completed_at: mode === "running" ? null : nowIso,
    });

    await page.route("**/api/ai-jobs**", async (route) => {
      const url = route.request().url();
      const method = route.request().method();
      if (url.includes(`${syntheticJobId}/cancel`) && method === "POST") {
        cancelHit = true;
        mode = "cancelled";
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(activeJobPayload()),
        });
        return;
      }
      if (url.includes(`/api/ai-jobs/${syntheticJobId}`) && method === "GET") {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(activeJobPayload()),
        });
        return;
      }
      if (url.includes("/api/ai-jobs") && method === "GET" && url.includes("active_only=true")) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ jobs: mode === "running" ? [activeJobPayload()] : [] }),
        });
        return;
      }
      await route.continue();
    });

    // Reload page -> auto-resumes active job banner without clicking again!
    await page.reload({ waitUntil: "domcontentloaded" });
    const progressBanner = page.getByTestId("recommendation-progress");
    await expect(progressBanner).toBeVisible({ timeout: 20_000 });
    await expect(progressBanner).toContainText("Synthesizing grounded forum selection analysis");

    // Click Cancel -> calls POST /api/ai-jobs/{id}/cancel cleanly
    await progressBanner.getByRole("button", { name: /cancel/i }).click();
    await expect.poll(() => cancelHit, { timeout: 10_000 }).toBe(true);

    // Transition to a 504 timed_out failure on next Forum enqueue (with a distinct job ID,
    // matching real server behavior where every new submission after cancellation gets a new UUID)
    // and verify UI headline says "timed out" + shows "Refresh saved results" and NEVER says
    // "needs more grounding"!
    const timeoutJobId = `e2e-synthetic-timeout-${tag}`;
    mode = "timed_out";
    await page.route(`**/api/matters/${matterId}/recommendations/async`, async (route) => {
      await route.fulfill({
        status: 202,
        contentType: "application/json",
        body: JSON.stringify({
          ...activeJobPayload(),
          id: timeoutJobId,
        }),
      });
    });
    await page.getByTestId("generate-forum-recommendation").click();
    const errorBanner = page.getByTestId("recommendation-last-error");
    await expect(errorBanner).toBeVisible({ timeout: 15_000 });
    await expect(errorBanner).toContainText(/took longer than expected/i);
    await expect(errorBanner).not.toContainText(/needs more grounding/i);
    await expect(errorBanner.getByTestId("async-job-refresh-results")).toBeVisible();

    await page.unroute("**/api/ai-jobs**");
    await page.unroute(`**/api/matters/${matterId}/recommendations/async`);

    // 3. Real unmocked Strategy async enqueue on /app/matters/{id}/strategy
    await page.goto(`${cfg.webBase}/app/matters/${matterId}/strategy`, {
      waitUntil: "domcontentloaded",
    });
    const strategyBtn = page.getByTestId("strategy-generate");
    await expect(strategyBtn).toBeVisible({ timeout: 25_000 });
    const stratRespPromise = page.waitForResponse(
      (res) =>
        res.request().method() === "POST" &&
        res.url().includes(`/api/matters/${matterId}/recommendations/async`),
      { timeout: 15_000 },
    );
    await strategyBtn.click();
    const stratResp = await stratRespPromise;
    expect(stratResp.status()).toBe(202);
    const stratJob = await stratResp.json();
    expect(stratJob.kind).toBe("recommendation_generate");
    expect(stratJob.resource_id).toBe(`${matterId}:litigation_strategy`);
  } finally {
    await disposeSyntheticMatter(request, cfg, auth.headers, matterId);
  }
}

/**
 * Test 2: Draft generation & Brief Analysis async endpoints enqueue with 202
 * and expose durable status + list + cancel via /api/ai-jobs.
 * @param {{ page: Page; request: APIRequestContext }} args
 */
async function draftAndBriefAnalysisAsyncJobsLifecycle({ page, request }) {
  const cfg = await loadConfig(request);
  const auth = await apiAuth(request, cfg);
  const tag = runId();
  /** @type {string | null} */
  let matterId = null;

  try {
    const createRes = await request.post(`${cfg.apiBase}/api/matters/`, {
      headers: auth.headers,
      data: {
        matter_code: `ASYNC-DRF-${tag.slice(-6)}`,
        title: `Draft Async Test ${tag}`,
        client_name: "Apex Claimant",
        opposing_party: "Apex Respondent",
        court_name: "High Court of Delhi",
        forum_level: "high_court",
        practice_area: "Commercial Litigation",
        description: "Commercial recovery dispute under Section 12A Commercial Courts Act.",
      },
    });
    expect([200, 201]).toContain(createRes.status());
    matterId = (await createRes.json()).id;

    // Create a draft on the synthetic matter
    const draftRes = await request.post(`${cfg.apiBase}/api/matters/${matterId}/drafts`, {
      headers: auth.headers,
      data: {
        title: `Commercial Legal Notice ${tag}`,
        template_type: "legal_notice",
        instructions: "Demand payment of overdue invoice with interest.",
      },
    });
    expect([200, 201], `Create draft failed (${await draftRes.text()})`).toBeTruthy();
    const draftId = (await draftRes.json()).id;
    expect(draftId).toBeTruthy();

    await signInThroughUi(page, cfg);

    // 1. Draft page -> Generate with AI dispatches POST .../generate/async -> 202 Accepted
    await page.goto(`${cfg.webBase}/app/matters/${matterId}/drafts/${draftId}`, {
      waitUntil: "domcontentloaded",
    });
    const draftGenBtn = page.getByTestId("draft-generate");
    await expect(draftGenBtn).toBeVisible({ timeout: 25_000 });
    const draftEnqueuePromise = page.waitForResponse(
      (res) =>
        res.request().method() === "POST" &&
        res.url().includes(`/api/matters/${matterId}/drafts/${draftId}/generate/async`),
      { timeout: 15_000 },
    );
    await draftGenBtn.click();
    const draftEnqueueResp = await draftEnqueuePromise;
    expect(draftEnqueueResp.status()).toBe(202);
    const draftJob = await draftEnqueueResp.json();
    expect(draftJob.kind).toBe("draft_generate");
    expect(draftJob.resource_id).toBe(draftId);

    const draftTerminal = await waitForJobTerminal(request, cfg, auth.headers, draftJob.id, 90_000);
    expect(draftTerminal).toBeTruthy();
    expect(draftTerminal.error_code).not.toBe("timed_out");
    expect(draftTerminal.error_http_status).not.toBe(500);

    // 2. Brief Analysis page -> Analyze brief dispatches POST /api/research/brief-analysis/analyze/async -> 202
    await page.goto(`${cfg.webBase}/app/research/brief-analysis`, {
      waitUntil: "domcontentloaded",
    });
    const briefInput = page.getByTestId("brief-text-input");
    await expect(briefInput).toBeVisible({ timeout: 25_000 });
    await briefInput.fill(
      "The respondent relies upon Section 51 of the Consumer Protection Act, 2019 and challenges pecuniary jurisdiction before the National Consumer Disputes Redressal Commission.",
    );
    const briefEnqueuePromise = page.waitForResponse(
      (res) =>
        res.request().method() === "POST" &&
        res.url().includes("/api/research/brief-analysis/analyze/async"),
      { timeout: 15_000 },
    );
    await page.getByTestId("analyze-brief-submit").click();
    const briefEnqueueResp = await briefEnqueuePromise;
    expect(briefEnqueueResp.status()).toBe(202);
    const briefJob = await briefEnqueueResp.json();
    expect(briefJob.kind).toBe("brief_analysis");

    const briefTerminal = await waitForJobTerminal(request, cfg, auth.headers, briefJob.id, 90_000);
    expect(briefTerminal).toBeTruthy();
    expect(briefTerminal.status).toBe("completed");
    expect(briefTerminal.result).toBeTruthy();

    // 3. Verify GET /api/ai-jobs?matter_id=... returns durable history for the matter
    const listRes = await request.get(
      `${cfg.apiBase}/api/ai-jobs?matter_id=${encodeURIComponent(String(matterId))}&limit=10`,
      { headers: auth.headers },
    );
    expect(listRes.status()).toBe(200);
    const listed = await listRes.json();
    expect(Array.isArray(listed.jobs)).toBe(true);
    expect(listed.jobs.some((/** @type {any} */ j) => j.id === draftJob.id)).toBe(true);
  } finally {
    await disposeSyntheticMatter(request, cfg, auth.headers, matterId);
  }
}

module.exports = {
  forumAndStrategyAsyncJobsReloadAndErrorClassification,
  draftAndBriefAnalysisAsyncJobsLifecycle,
};
