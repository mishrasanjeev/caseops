/**
 * Durable Async AI Jobs & Timeout Resilience E2E regression suite (2026-12-26).
 *
 * Dual-mode (local App CI / Docker with ephemeral tenant bootstrap + live
 * production against https://caseops.ai when CASEOPS_RAM_PROD_PASSWORD is set):
 * - Test 1: Forum and Strategy async recommendations return 202 Accepted
 *   immediately without 90s client blocking, survive reload via active-job
 *   auto-resume, support Cancel, and accurately classify timeouts without
 *   mislabeling them as legal-grounding refusals.
 * - Test 2: Draft generation and Opposing Brief Analysis async endpoints
 *   return 202 Accepted immediately, report durable job state via /api/ai-jobs,
 *   and support cancellation and list queries cleanly.
 */
import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when the body calls it.
import "./support/cost-controls";
import "./support/env";
import "./support/run-id";

test.use({ trace: "off", screenshot: "off", video: "off", storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "default", retries: 0 });

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./async-ai-jobs-timeout-resilience.body.cjs") =>
  require("./async-ai-jobs-timeout-resilience.body.cjs");

test(
  "Forum and Strategy async recommendations return 202 immediately, survive page reload, and accurately classify timeouts without grounding mislabeling",
  async ({ page, request }) =>
    body().forumAndStrategyAsyncJobsReloadAndErrorClassification({ page, request }),
);

test(
  "Draft generation and Opposing Brief Analysis async endpoints enqueue immediately and track durable job status",
  async ({ page, request }) =>
    body().draftAndBriefAnalysisAsyncJobsLifecycle({ page, request }),
);
