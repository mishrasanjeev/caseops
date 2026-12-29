// @ts-check
// Run-only bodies for dec29-2026-bugs-and-enhancements.spec.ts (#729).
"use strict";

const { expect } = require("@playwright/test");
const { apiBaseUrl } = require("./support/env");
const { runId } = require("./support/run-id");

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
  const slug = `dec29-${tag}`;
  const email = `${slug}@example.com`;
  const password = `Synthetic!${tag}9`;
  const actor = /** @type {{ access_token: string; company: { id: string }; membership: { id: string } }} */ (
    await readJson(
      await page.request.post(`${apiBaseUrl}/api/bootstrap/company`, {
        data: {
          company_name: `Dec29 Regression LLP ${tag}`,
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
 * @param {Page} page
 * @param {Tenant} tenant
 * @param {{ code: string; title: string; clientName: string; courtName?: string; forumLevel?: string; status?: string }} opts
 * @returns {Promise<{ id: string; matter_code: string; title: string }>}
 */
async function createMatter(page, tenant, opts) {
  return readJson(
    await page.request.post(`${apiBaseUrl}/api/matters/`, {
      headers: tenant.headers,
      data: {
        matter_code: opts.code,
        title: opts.title,
        client_name: opts.clientName,
        opposing_party: "Meridian Counterparty Limited",
        practice_area: "Commercial Litigation",
        forum_level: opts.forumLevel ?? "high_court",
        court_name: opts.courtName ?? "Delhi High Court",
        status: opts.status ?? "active",
      },
    }),
    "Create matter",
  );
}

/** @param {{ page: Page }} fixtures */
async function userGuideOrderedStepsWithoutJsxArtifacts({ page }) {
  const tenant = await bootstrapTenant(page);
  await signIn(page, tenant);

  // WEB-001: Trailing slash on ?mode=guide/ still activates User Guide mode cleanly.
  await page.goto("/app/assistant?mode=guide/");
  await expect(page.getByTestId("assistant-guide-panel")).toBeVisible();

  await page
    .getByTestId("product-guide-ask-input")
    .fill("How do I upload a document to a matter?");
  await page.getByTestId("product-guide-ask-submit").click();

  const answerCard = page.getByTestId("product-guide-answer-card");
  await expect(answerCard).toBeVisible();
  const cardText = await answerCard.innerText();
  expect(cardText).not.toContain("<>");
  expect(cardText).not.toContain("</>");
  expect(cardText.toLowerCase()).not.toContain("counterstatement");
  expect(cardText).not.toContain("Step-by-step:");

  const stepsList = page.getByTestId("product-guide-answer-steps");
  await expect(stepsList).toBeVisible();
  const stepTexts = await stepsList.locator("li").allInnerTexts();
  expect(stepTexts.length).toBeGreaterThanOrEqual(4);
  const joinedSteps = stepTexts.join(" ").toLowerCase();
  expect(joinedSteps).toContain("matters");
  expect(joinedSteps).toContain("documents");
  expect(joinedSteps).toContain("upload");
  for (const step of stepTexts) {
    expect(step).not.toContain("<>");
  }

  // Verify Court Monitoring Pin Card workflow also resolves with /app/court-reports action.
  const pinResp = /** @type {{ status: string; steps: string[]; quick_actions: Array<{ href: string }> }} */ (
    await readJson(
      await page.request.post(`${apiBaseUrl}/api/product-guide/ask`, {
        headers: tenant.headers,
        data: { question: "How do I pin a court card?" },
      }),
      "Ask product guide about pinning court card",
    )
  );
  expect(pinResp.status).toBe("answered");
  expect(pinResp.steps.length).toBeGreaterThanOrEqual(3);
  expect(pinResp.quick_actions.some((a) => a.href === "/app/court-reports")).toBe(true);
}

/** @param {{ page: Page }} fixtures */
async function courtMonitoringPinCardsLifecycle({ page }) {
  const tenant = await bootstrapTenant(page);
  const tag = runId().slice(0, 6);
  const uniqueCourt = `High Court of Bombay Bench ${tag}`;
  let createdMatterId = "";
  let createdCardId = "";

  try {
    const matter = await createMatter(page, tenant, {
      code: `MAT-CRD-${tag}`,
      title: `Court Card Monitoring Matter ${tag}`,
      clientName: `Horizon Logistics ${tag} Pvt Ltd`,
      courtName: uniqueCourt,
      forumLevel: "high_court",
      status: "active",
    });
    createdMatterId = matter.id;

    await signIn(page, tenant);
    await page.goto("/app/court-reports");

    // WEB-002: Dedicated /app/court-reports route with hub tab + Pin card section.
    await expect(
      page.getByRole("heading", { level: 1, name: "Court monitoring" }),
    ).toBeVisible();
    const hub = page.getByTestId("matters-hub-views");
    await expect(hub.getByRole("link", { name: "Court monitoring" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(page.getByTestId("custom-court-cards-section")).toBeVisible();

    // Open Pin card dialog, verify quick-pick chips, and pin our unique court.
    await page.getByTestId("add-court-card-open").click();
    await expect(page.getByTestId("add-court-card-dialog")).toBeVisible();
    await expect(page.getByTestId("court-card-quick-picks")).toBeVisible();

    const cardTitle = `Bombay Bench ${tag}`;
    await page.getByTestId("court-card-title").fill(cardTitle);
    await page.getByTestId("court-card-court").fill(uniqueCourt);
    await page.getByTestId("court-card-forum").selectOption("high_court");

    const createPromise = page.waitForResponse(
      (res) =>
        res.url().includes("/api/matters/court-cards") &&
        res.request().method() === "POST",
    );
    await page.getByTestId("court-card-submit").click();
    const createRes = await createPromise;
    const createdCard = /** @type {{ id: string }} */ (
      await readJson(createRes, "Create custom court card")
    );
    createdCardId = createdCard.id;

    const cardEl = page.getByTestId(`court-card-${createdCardId}`);
    await expect(cardEl).toBeVisible();
    await expect(page.getByTestId(`court-card-pending-${createdCardId}`)).toHaveText("1");
    await expect(page.getByTestId(`court-card-disposed-${createdCardId}`)).toHaveText("0");
    await expect(page.getByTestId(`court-card-intake-${createdCardId}`)).toHaveText("0");
    await expect(page.getByTestId(`court-card-total-${createdCardId}`)).toHaveText("1");

    // Verify drilldown href preserves court query AND forum_level and navigates cleanly.
    const drilldown = page.getByTestId(`court-card-drilldown-${createdCardId}`);
    await expect(drilldown).toHaveAttribute(
      "href",
      new RegExp(`forum_level=high_court`),
    );
    await drilldown.click();
    await page.waitForURL(/\/app\/matters\?.*forum_level=high_court/);
    await expect(page.getByText(matter.title)).toBeVisible();

    // Return to /app/court-reports, confirm persistence, and remove the pinned card.
    await page.goto("/app/court-reports");
    await expect(page.getByTestId(`court-card-${createdCardId}`)).toBeVisible();
    await page.getByTestId(`court-card-delete-${createdCardId}`).click();
    const confirmDialog = page.getByTestId("confirm-delete-court-card");
    await expect(confirmDialog).toBeVisible();
    await confirmDialog.getByRole("button", { name: "Remove court card" }).click();
    await expect(page.getByTestId(`court-card-${createdCardId}`)).toHaveCount(0);
    createdCardId = "";
  } finally {
    if (createdCardId) {
      await page.request
        .delete(`${apiBaseUrl}/api/matters/court-cards/${createdCardId}`, {
          headers: tenant.headers,
        })
        .catch(() => {});
    }
    if (createdMatterId && tenant.isLiveProd) {
      await page.request
        .delete(`${apiBaseUrl}/api/matters/${createdMatterId}`, {
          headers: tenant.headers,
        })
        .catch(() => {});
    }
  }
}

/** @param {{ page: Page }} fixtures */
async function caseTrackingPartialSearchAndIncompleteBookmarkLookup({ page }) {
  const tenant = await bootstrapTenant(page);
  await signIn(page, tenant);
  await page.goto("/app/case-tracking");

  // WEB-003: Search form accepts court_name and state without case number or CNR.
  const courtInput = page.getByTestId("case-tracking-court-name");
  const stateInput = page.getByTestId("case-tracking-state");
  const submitBtn = page.getByTestId("case-tracking-search-submit");
  await expect(courtInput).toBeVisible();
  await expect(stateInput).toBeVisible();

  await courtInput.fill("Nonexistent Synthetic District Bench ZZ99");
  await stateInput.fill("Delhi");

  // Backend API must NEVER reject partial { court_name, state } search with 422 validation error.
  const partialApiRes = await page.request.post(
    `${apiBaseUrl}/api/case-tracking/search`,
    {
      headers: tenant.headers,
      data: {
        court_name: "Nonexistent Synthetic District Bench ZZ99",
        state: "Delhi",
      },
    },
  );
  expect(partialApiRes.status()).not.toBe(422);

  const status = /** @type {{ enabled: boolean; configured: boolean }} */ (
    await readJson(
      await page.request.get(`${apiBaseUrl}/api/case-tracking/status`, {
        headers: tenant.headers,
      }),
      "Check case tracking provider status",
    )
  );
  if (status.enabled && status.configured) {
    await expect(submitBtn).toBeEnabled();
    // On live production (real provider), actually execute the partial search and assert
    // clean "No matching case found" or candidate results with zero validation errors.
    // On loopback E2E, e2eEnv intentionally points the provider to unroutable https://provider.example.
    if (tenant.isLiveProd) {
      await submitBtn.click();
      await expect(
        page.getByTestId("case-tracking-search-empty").or(
          page.locator("[data-testid^='case-tracking-result-']").first(),
        ),
      ).toBeVisible({ timeout: 25_000 });
    }
  }

  // Verify any existing incomplete never-checked bookmark displays Ready to search + enabled Find matching case.
  const bookmarksRes = /** @type {{ bookmarks: Array<{ id: string; tracked_case: { manual_refresh_allowed: boolean; can_search_with_available_details?: boolean; last_provider_checked_at?: string | null } }> }} */ (
    await readJson(
      await page.request.get(`${apiBaseUrl}/api/case-tracking/bookmarks`, {
        headers: tenant.headers,
      }),
      "List case tracking bookmarks",
    )
  );
  const readyBookmark = bookmarksRes.bookmarks.find(
    (b) =>
      b.tracked_case &&
      !b.tracked_case.manual_refresh_allowed &&
      b.tracked_case.can_search_with_available_details &&
      !b.tracked_case.last_provider_checked_at,
  );
  if (readyBookmark && status.enabled && status.configured) {
    const findBtn = page.getByTestId(
      `case-tracking-bookmark-find-${readyBookmark.id}`,
    );
    await expect(findBtn).toBeVisible();
    await expect(findBtn).toBeEnabled();
  }
}

/** @param {{ page: Page }} fixtures */
async function askWorkspaceMatterScopeContinuityAndAsyncInsights({ page }) {
  const tenant = await bootstrapTenant(page);
  const tag = runId().slice(0, 6);
  const uniqueVessel = `KaveriSolarTurbine${tag}`;
  let createdMatterId = "";

  try {
    // Ensure workspace assistant policy is enabled on isolated local tenants.
    if (!tenant.isLiveProd) {
      const policyResp = await page.request.get(
        `${apiBaseUrl}/api/admin/tenant-ai-policy`,
        { headers: tenant.headers },
      );
      if (policyResp.ok()) {
        const policy = /** @type {{ workspace_assistant_enabled?: boolean; version?: number }} */ (
          await policyResp.json()
        );
        if (!policy.workspace_assistant_enabled) {
          await readJson(
            await page.request.patch(`${apiBaseUrl}/api/admin/tenant-ai-policy`, {
              headers: tenant.headers,
              data: {
                workspace_assistant_enabled: true,
                assistant_retention_days: 45,
                allowed_models_assistant: ["caseops-mock-1"],
                expected_version: policy.version ?? 1,
              },
            }),
            "Enable workspace assistant policy",
          );
        }
      }
    }

    const matter = await createMatter(page, tenant, {
      code: `MAT-ASK-${tag}`,
      title: `Arbitration Supply Dispute ${uniqueVessel}`,
      clientName: `Kaveri Power ${tag} Ltd`,
      courtName: "Delhi High Court",
    });
    createdMatterId = matter.id;

    // Upload a verified PDF attachment with a unique factual token so Ask Workspace can retrieve it.
    const pdfBytes = buildMinimalPdf([
      `Commercial Arbitration Brief - ${uniqueVessel}`,
      `Claimant Kaveri Power seeks refund of INR 42,50,000 for delayed turbine delivery.`,
      `Notice of arbitration was invoked on 14 November 2026 before Sole Arbitrator.`,
    ]);
    const uploadRes = await page.request.post(
      `${apiBaseUrl}/api/matters/${matter.id}/attachments`,
      {
        headers: tenant.headers,
        multipart: {
          file: {
            name: `brief-${tag}.pdf`,
            mimeType: "application/pdf",
            buffer: pdfBytes,
          },
          category: "pleading",
        },
      },
    );
    expect(
      uploadRes.ok(),
      `Upload attachment failed (${uploadRes.status()}): ${await uploadRes.text().catch(() => "")}`,
    ).toBe(true);

    // UDAY-6: Ensure combined [tenant, matter] scopes (matching legacy mobile payloads)
    // prioritize the explicit matter scope and stay grounded across multi-turn follow-ups.
    const session = /** @type {{ id: string; version: number }} */ (
      await readJson(
        await page.request.post(`${apiBaseUrl}/api/workspace-assistant/sessions`, {
          headers: tenant.headers,
          data: {
            title: `Dec29 Scope Continuity ${tag}`,
            scopes: [
              { scope_type: "tenant", scope_id: tenant.companyId },
              { scope_type: "matter", scope_id: matter.id },
            ],
          },
        }),
        "Create Ask Workspace session with combined tenant+matter scopes",
      )
    );

    const turn1 = /** @type {{ session: { version: number }; assistant_turn: { status: string; content: string; citations: unknown[] } }} */ (
      await readJson(
        await page.request.post(
          `${apiBaseUrl}/api/workspace-assistant/sessions/${session.id}/ask`,
          {
            headers: tenant.headers,
            data: {
              expected_version: session.version,
              question: `What relief is sought for ${uniqueVessel}?`,
              include_public_law: false,
            },
          },
        ),
        "Ask Workspace turn 1 with combined tenant+matter scopes",
      )
    );
    expect(turn1.assistant_turn.status).toBe("completed");
    expect(turn1.assistant_turn.content || "").not.toMatch(
      /do not have enough permitted, verified evidence to answer that safely/i,
    );

    // Subsequent follow-up turn using stopword-heavy phrasing like Uday's repro.
    const turn2 = /** @type {{ session: { version: number }; assistant_turn: { status: string; content: string; citations: unknown[] } }} */ (
      await readJson(
        await page.request.post(
          `${apiBaseUrl}/api/workspace-assistant/sessions/${session.id}/ask`,
          {
            headers: tenant.headers,
            data: {
              expected_version: turn1.session.version,
              question: "Summarise the case summary to selected matter",
              include_public_law: false,
            },
          },
        ),
        "Ask Workspace turn 2 follow-up summary",
      )
    );
    expect(turn2.assistant_turn.status).toBe("completed");
    expect(turn2.assistant_turn.content || "").not.toMatch(
      /do not have enough permitted, verified evidence to answer that safely/i,
    );
    expect((turn2.assistant_turn.citations ?? []).length).toBeGreaterThan(0);

    // UDAY-5: Verify durable async AI job endpoint returns valid tracked job metadata without hanging.
    const asyncRes = await page.request.post(
      `${apiBaseUrl}/api/matters/${matter.id}/recommendations/async`,
      {
        headers: tenant.headers,
        data: {
          type: "forum",
          custom_goal: "appropriate commercial bench for arbitration relief",
        },
      },
    );
    if (asyncRes.status() === 202 || asyncRes.status() === 200) {
      const job = /** @type {{ id: string; status: string }} */ (await asyncRes.json());
      expect(job.id).toBeTruthy();
      expect(["queued", "running", "completed", "failed"]).toContain(job.status);

      const pollRes = await page.request.get(`${apiBaseUrl}/api/ai-jobs/${job.id}`, {
        headers: tenant.headers,
      });
      expect(pollRes.ok()).toBe(true);
    } else {
      // Only acceptable non-202 in unconfigured local test envs is explicit 503/402/404, never 500.
      expect(asyncRes.status()).toBeLessThan(500);
    }
  } finally {
    if (createdMatterId && tenant.isLiveProd) {
      await page.request
        .delete(`${apiBaseUrl}/api/matters/${createdMatterId}`, {
          headers: tenant.headers,
        })
        .catch(() => {});
    }
  }
}

module.exports = {
  userGuideOrderedStepsWithoutJsxArtifacts,
  courtMonitoringPinCardsLifecycle,
  caseTrackingPartialSearchAndIncompleteBookmarkLookup,
  askWorkspaceMatterScopeContinuityAndAsyncInsights,
};
