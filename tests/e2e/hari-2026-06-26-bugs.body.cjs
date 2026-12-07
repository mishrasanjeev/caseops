// @ts-check
// Run-only bodies for hari-2026-06-26-bugs.spec.ts. Its declarations, titles and fixtures stay in the spec;
// this module loads only when a test runs (see the spec's body() loader).
"use strict";

const { request, expect } = require("@playwright/test");
const { apiBaseUrl } = require("./support/env");

/** @typedef {import("@playwright/test").Page} Page */
/** @typedef {import("@playwright/test").APIRequestContext} APIRequestContext */

const PASSWORD = "HariJun26Bugs!";

const CHEQUE_QUERY =
  "Cheque bounced due to insufficient funds and notice was sent after 35 days";

/** @param {string} prefix @returns {string} */ function unique(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 8)}`;
}

/** @param {APIRequestContext} api @param {string} slug @returns {Promise<{ ownerEmail: string }>} */ async function bootstrap(
  api,
  slug,
) {
  const ownerEmail = `owner-${slug}@example.com`;
  const resp = await api.post(`${apiBaseUrl}/api/bootstrap/company`, {
    data: {
      company_name: "Hari 2026-06-26 LLP",
      company_slug: slug,
      company_type: "law_firm",
      owner_full_name: "Hari Jun26 Owner",
      owner_email: ownerEmail,
      owner_password: PASSWORD,
    },
  });
  if (resp.status() !== 200) {
    throw new Error(`Bootstrap failed with HTTP ${resp.status()}: ${await resp.text()}`);
  }
  return { ownerEmail };
}

/** @param {Page} page @param {string} slug @param {string} email @returns {Promise<void>} */ async function signIn(page, slug, email) {
  await page.goto("/sign-in");
  await page.locator("#company-slug").fill(slug);
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(PASSWORD);
  await page.getByRole("button", { name: /^Sign in$/ }).click();
  await page.waitForURL(/\/app/);
}

/**
 * "BUG-001: Context Research suppresses low-quality OCR cards for cheque dishonour query"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page">} fixtures
 */
async function bug001ContextResearchSuppressesLow({
  page,
}) {
  const api = await request.newContext();
  const slug = unique("h62601");
  let ownerEmail = "";
  try {
    ({ ownerEmail } = await bootstrap(api, slug));
  } finally {
    await api.dispose();
  }
  await signIn(page, slug, ownerEmail);

  /** @type {{ current: Record<string, unknown> | null }} */ const searchPayload = { current: null };
  await page.route("**/api/authorities/search", async (route) => {
    searchPayload.current = /** @type {Record<string, unknown>} */ (route.request().postDataJSON());
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        query: CHEQUE_QUERY,
        mode: "contextual",
        provider: "caseops-authority-contextual-search-v1",
        generated_at: new Date().toISOString(),
        contextual_plan: {
          key_facts: ["cheque dishonour", "dishonour for insufficient funds"],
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
              "A cheque was dishonoured for insufficient funds. The court analysed Section 138 and Section 142 of the Negotiable Instruments Act where demand notice timing was disputed.",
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
  expect(searchPayload.current?.mode).toBe("contextual");
  expect(searchPayload.current?.query).toBe(CHEQUE_QUERY);
}

/**
 * "BUG-002: New Matter rejects invalid matter code before API submission"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page">} fixtures
 */
async function bug002NewMatterRejectsInvalid({
  page,
}) {
  const api = await request.newContext();
  const slug = unique("h62602");
  let ownerEmail = "";
  try {
    ({ ownerEmail } = await bootstrap(api, slug));
  } finally {
    await api.dispose();
  }
  await signIn(page, slug, ownerEmail);

  /** @type {string[]} */ const matterCreateRequests = [];
  page.on("request", (req) => {
    if (req.method() === "POST" && req.url().endsWith("/api/matters/")) {
      matterCreateRequests.push(req.postData() ?? "");
    }
  });

  await page.goto("/app/matters");
  await page.getByTestId("new-matter-trigger").first().click();
  await expect(page.getByTestId("new-matter-forum-state")).toHaveValue("Delhi");
  await page.getByLabel("Title").fill("Invalid matter code workflow");
  await page.getByLabel("Matter code").fill("BAD CODE/1");
  await page.getByLabel("Practice area").fill("Commercial");
  await page.getByRole("button", { name: /Create matter/i }).click();

  await expect(page.getByRole("alert")).toContainText(
    /letters, numbers, and hyphens only/i,
  );
  await expect(page.getByRole("dialog", { name: /New matter/i })).toBeVisible();
  expect(matterCreateRequests).toEqual([]);
}

module.exports = {
  bug001ContextResearchSuppressesLow,
  bug002NewMatterRejectsInvalid,
};
