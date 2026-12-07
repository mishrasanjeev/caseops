// @ts-check
// Run-only bodies for hari-2026-06-27-bugs.spec.ts. Its declarations, titles and fixtures stay in the spec;
// this module loads only when a test runs (see the spec's body() loader).
"use strict";

const { request, expect } = require("@playwright/test");
const { apiBaseUrl } = require("./support/env");

/** @typedef {import("@playwright/test").APIRequestContext} APIRequestContext */
/** @typedef {import("@playwright/test").Page} Page */

const PASSWORD = "HariJun27Bugs!";

const CHEQUE_QUERY =
  "Cheque bounced due to insufficient funds and notice was sent after 35 days";

/** @param {string} prefix @returns {string} */ function unique(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 8)}`;
}

/** @param {APIRequestContext} api @param {string} slug @returns {Promise<{ token: string; ownerEmail: string }>} */ async function bootstrap(
  api,
  slug,
) {
  const ownerEmail = `owner-${slug}@example.com`;
  const resp = await api.post(`${apiBaseUrl}/api/bootstrap/company`, {
    data: {
      company_name: "Hari 2026-06-27 LLP",
      company_slug: slug,
      company_type: "law_firm",
      owner_full_name: "Hari Jun27 Owner",
      owner_email: ownerEmail,
      owner_password: PASSWORD,
    },
  });
  expect(resp.status(), await resp.text()).toBe(200);
  const body = /** @type {{ access_token: string }} */ ((await resp.json()));
  return { token: body.access_token, ownerEmail };
}

/** @param {APIRequestContext} api @param {string} token @param {string} code @returns {Promise<string>} */ async function createMatter(
  api,
  token,
  code,
) {
  const resp = await api.post(`${apiBaseUrl}/api/matters/`, {
    headers: { Authorization: `Bearer ${token}` },
    data: {
      title: `Hari Jun27 matter ${code}`,
      matter_code: code,
      practice_area: "commercial",
      forum_level: "high_court",
      status: "intake",
      court_name: "Delhi High Court",
    },
  });
  expect(resp.status(), await resp.text()).toBe(200);
  return (/** @type {{ id: string }} */ ((await resp.json()))).id;
}

/** @param {Page} page @param {string} slug @param {string} email @returns {Promise<void>} */ async function signIn(page, slug, email) {
  await page.goto("/sign-in");
  await page.locator("#company-slug").fill(slug);
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(PASSWORD);
  await page.getByRole("button", { name: /^Sign in$/ }).click();
  await page.waitForURL(/\/app/);
}

/** @param {Page} page @param {string} testId @param {string} name @returns {Promise<void>} */ async function chooseOption(page, testId, name) {
  await page.getByTestId(testId).click();
  await page.getByRole("option", { name }).click();
}

/**
 * "BUG-001: Context Research suppresses unreadable OCR authority cards"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page">} fixtures
 */
async function bug001ContextResearchSuppressesUnreadable({
  page,
}) {
  const api = await request.newContext();
  const slug = unique("h62701");
  const { ownerEmail } = await bootstrap(api, slug);
  await api.dispose();
  await signIn(page, slug, ownerEmail);

  /** @type {Record<string, unknown>[]} */ const searchPayloads = [];
  await page.route("**/api/authorities/search", async (route) => {
    searchPayloads.push(/** @type {Record<string, unknown>} */ (route.request().postDataJSON()));
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        query: CHEQUE_QUERY,
        mode: "contextual",
        provider: "caseops-authority-contextual-search-v1",
        generated_at: new Date().toISOString(),
        contextual_plan: {
          key_facts: ["cheque dishonour", "insufficient funds"],
          likely_issues: ["demand notice timing for cheque dishonour"],
          statutes_or_sections: [
            "Section 138 Negotiable Instruments Act",
            "Section 142 Negotiable Instruments Act",
          ],
          procedural_posture: [],
          jurisdiction_hints: [],
          timing_signals: ["after 35 days"],
          planned_query: CHEQUE_QUERY,
        },
        coverage_notice: null,
        total_after_filter: 2,
        offset: 0,
        results: [
          {
            authority_document_id: "clean-cheque-138",
            title: "Cheque dishonour demand notice limitation under Section 138",
            court_name: "High Court of Delhi",
            forum_level: "high_court",
            document_type: "judgment",
            decision_date: "2026-05-01",
            case_reference: "CRL.A. 138/2026",
            bench_name: "Justice A. Rao",
            summary:
              "Readable authority on Section 138, Section 142, insufficient funds, and notice timing.",
            source: "test",
            source_reference: "https://official.example.test/cheque-138.pdf",
            snippet:
              "A cheque was dishonoured for insufficient funds. The court analysed Section 138 and Section 142 where demand notice timing was disputed.",
            score: 245,
            matched_terms: ["cheque", "notice", "section", "138"],
            relevance_reason:
              "Source-backed match on Section 138 Negotiable Instruments Act.",
            worst_treatment: null,
            adverse_count: 0,
          },
          {
            authority_document_id: "garbled-cheque-138",
            title: "Cheque dishonour Section 138 notice delay OCR damaged record",
            court_name: "High Court of Delhi",
            forum_level: "high_court",
            document_type: "judgment",
            decision_date: "2026-06-01",
            case_reference: "CRL.A. OCR/2026",
            bench_name: "Justice OCR Damaged",
            summary: "OCR damaged record matching the same cheque dishonour query.",
            source: "test",
            source_reference: "https://official.example.test/garbled.pdf",
            snippet:
              "Section 138 cheque notice insufficient funds after 35 days $O ?J '>2> 380 :J $)2J* J!'>) /=, +> +/2J?(=2>) :J ?( $!?( ! ?2J: 488 $O 477 .*J.:J.",
            score: 240,
            matched_terms: ["cheque", "notice", "section", "138"],
            relevance_reason:
              "Source-backed match on Section 138 Negotiable Instruments Act.",
            worst_treatment: null,
            adverse_count: 0,
          },
        ],
      }),
    });
  });

  await page.goto("/app/research");
  await page.getByTestId("research-mode-contextual").click();
  await page.getByTestId("research-query-input").fill(CHEQUE_QUERY);
  await page.getByTestId("research-query-submit").click();

  await expect(page.getByTestId("research-contextual-plan")).toBeVisible();
  await expect(
    page.getByText("Cheque dishonour demand notice limitation under Section 138"),
  ).toBeVisible();
  await expect(
    page.getByText("Cheque dishonour Section 138 notice delay OCR damaged record"),
  ).toHaveCount(0);
  await expect(page.getByTestId("research-result-garbled")).toHaveCount(0);
  await expect(page.getByText(/\$O \?J/)).toHaveCount(0);
  expect(searchPayloads).toHaveLength(1);
  expect(searchPayloads[0]).toMatchObject({
    mode: "contextual",
    query: CHEQUE_QUERY,
  });
}

/**
 * "BUG-002: filter changes keep Search enabled in ${mode} mode"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page">} fixtures
 * @param {{ mode: "keyword" | "contextual" }} captured
 */
async function bug002FilterChangesKeepSearch({
  page,
}, { mode }) {
  const api = await request.newContext();
  const slug = unique(`h62702-${mode}`);
  const { ownerEmail } = await bootstrap(api, slug);
  await api.dispose();
  await signIn(page, slug, ownerEmail);

  /** @type {Record<string, unknown>[]} */ const searchPayloads = [];
  await page.route("**/api/authorities/search", async (route) => {
    searchPayloads.push(/** @type {Record<string, unknown>} */ (route.request().postDataJSON()));
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        query: "Section 138 notice delay",
        mode,
        provider: "caseops-authority-search-v2",
        generated_at: new Date().toISOString(),
        contextual_plan: mode === "contextual" ? null : undefined,
        coverage_notice: null,
        total_after_filter: 0,
        offset: 0,
        results: [],
      }),
    });
  });

  await page.goto("/app/research");
  await page.getByTestId(`research-mode-${mode}`).click();
  await page.getByTestId("research-query-input").fill("Section 138 notice delay");
  await chooseOption(page, "research-filter-forum", "High Court");
  await page.getByTestId("research-filter-court").fill("Delhi");
  await chooseOption(page, "research-filter-doctype", "Judgment");

  await expect(page.getByTestId("research-query-submit")).toBeEnabled();
  expect(searchPayloads).toHaveLength(0);

  await page.getByTestId("research-query-submit").click();

  await expect.poll(() => searchPayloads.length).toBe(1);
  expect(searchPayloads[0]).toMatchObject({
    query: "Section 138 notice delay",
    mode,
    forum_level: "high_court",
    court_name: "Delhi",
    document_type: "judgment",
  });
}

/**
 * "case-reopening audit: disposed matter remains disposed after reload"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page">} fixtures
 */
async function caseReopeningAuditDisposedMatterRemains({
  page,
}) {
  const api = await request.newContext();
  const slug = unique("h627status");
  const { token, ownerEmail } = await bootstrap(api, slug);
  const matterId = await createMatter(api, token, "H627-STATUS");
  await api.dispose();
  await signIn(page, slug, ownerEmail);

  await page.goto("/app/matters");
  // A DataTable row that opens a record stays an ARIA row; its first cell
  // holds the link that opens it (A22).
  const matterRow = page
    .locator("tbody tr")
    .filter({ has: page.getByRole("link", { name: "H627-STATUS", exact: true }) });
  await expect(matterRow).toBeVisible({ timeout: 15_000 });

  const patchResponse = page.waitForResponse(
    (response) =>
      response.url().includes(
        `/api/matters/${matterId}/lifecycle/status`,
      ) &&
      response.request().method() === "PATCH",
  );
  await matterRow.getByTestId("matter-dispose-trigger").click();
  const lifecycleDialog = page.getByRole("dialog", {
    name: "Dispose matter",
  });
  await lifecycleDialog
    .getByTestId("matter-lifecycle-reason")
    .fill("Final order closed the June 27 regression matter.");
  await lifecycleDialog.getByTestId("matter-lifecycle-confirm").click();
  const disposedResponse = await patchResponse;
  expect(disposedResponse.status()).toBe(200);
  expect((/** @type {{ status: string }} */ ((await disposedResponse.json()))).status).toBe(
    "disposed",
  );
  await expect(
    matterRow.getByTestId("matter-reopen-trigger"),
  ).toBeVisible();
  await expect(matterRow.getByLabel("Status for H627-STATUS")).toHaveCount(0);

  await page.reload();
  const reloadedMatterRow = page
    .locator("tbody tr")
    .filter({ has: page.getByRole("link", { name: "H627-STATUS", exact: true }) });
  await expect(
    reloadedMatterRow.getByTestId("matter-reopen-trigger"),
  ).toBeVisible({ timeout: 15_000 });
  await expect(
    reloadedMatterRow.getByLabel("Status for H627-STATUS"),
  ).toHaveCount(0);
}

module.exports = {
  bug001ContextResearchSuppressesUnreadable,
  bug002FilterChangesKeepSearch,
  caseReopeningAuditDisposedMatterRemains,
};
