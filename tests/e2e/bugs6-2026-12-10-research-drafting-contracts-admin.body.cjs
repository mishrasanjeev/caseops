// @ts-check
// Run-only bodies for bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts.
"use strict";

const { expect } = require("@playwright/test");
const { localTransportHeaders, noPaidProviderHeaders } = require("./support/cost-controls");

/** @typedef {import("@playwright/test").Page} Page */
/** @typedef {import("@playwright/test").APIRequestContext} APIRequestContext */
/** @typedef {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page" | "request">} PageAndRequest */
/** @typedef {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page" | "browser" | "request">} PageBrowserRequest */

/** @typedef {{ webBase: string; apiBase: string; slug: string; email: string; password: string }} Bugs6Config */
/** @typedef {{ access_token: string; company: { id: string; slug: string }; membership: { id: string; role: string } }} LoginPayload */
/** @typedef {{ id: string; matter_code: string; title: string; status: string; updated_at: string }} MatterSummary */

const { randomUUID } = require("node:crypto");

let serialCounter = 0;
/** @type {Bugs6Config | null} */
let cachedLoopbackConfig = null;

/**
 * Resolve target URLs and credentials. On non-loopback targets (staging/prod),
 * CASEOPS_RAM_PROD_PASSWORD is strictly required. On loopback CI targets where
 * CASEOPS_RAM_PROD_PASSWORD is unset, bootstrap one ephemeral company per worker.
 * @param {APIRequestContext} request
 * @returns {Promise<Bugs6Config>}
 */
async function loadConfig(request) {
  const webBase = (process.env.CASEOPS_WEB_BASE_URL || "http://localhost:3100").replace(/\/$/, "");
  const apiBase = (
    process.env.CASEOPS_API_BASE_URL ||
    process.env.PROD_API_BASE_URL ||
    `http://127.0.0.1:${process.env.CASEOPS_E2E_API_PORT || "8000"}`
  ).replace(/\/$/, "");
  const loopbackHosts = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
  const isLoopback =
    loopbackHosts.has(new URL(webBase).hostname) && loopbackHosts.has(new URL(apiBase).hostname);
  const slug = (process.env.CASEOPS_RAM_PROD_SLUG || "test-legal").trim();
  const email = (process.env.CASEOPS_RAM_PROD_EMAIL || "ram@testfirm.com").trim();
  const password = (process.env.CASEOPS_RAM_PROD_PASSWORD || "").trim();
  if (password) {
    return { webBase, apiBase, slug, email, password };
  }
  if (!isLoopback) {
    throw new Error(
      "CASEOPS_RAM_PROD_PASSWORD is required; refusing to run without credentials from environment.",
    );
  }
  if (cachedLoopbackConfig && cachedLoopbackConfig.apiBase === apiBase) {
    return cachedLoopbackConfig;
  }
  const nonce = randomUUID().replace(/-/g, "").slice(0, 8);
  const ciSlug = `bugs6-rdca-${nonce}`;
  const ciEmail = `owner-${ciSlug}@example.com`;
  const ciPassword = `Bugs6Rd!${nonce}`;
  const resp = await request.post(`${apiBase}/api/bootstrap/company`, {
    headers: noPaidProviderHeaders,
    data: {
      company_name: `Bugs6 RDCA CI ${nonce}`,
      company_slug: ciSlug,
      company_type: "law_firm",
      owner_full_name: "Ram CI Owner",
      owner_email: ciEmail,
      owner_password: ciPassword,
    },
  });
  expect(resp.status(), `CI bootstrap failed (${await resp.text()})`).toBe(200);
  const boot = /** @type {{ access_token?: string }} */ (await resp.json());
  if (boot.access_token) {
    await request.patch(`${apiBase}/api/admin/tenant-ai-policy`, {
      headers: {
        ...noPaidProviderHeaders,
        Authorization: `Bearer ${boot.access_token}`,
      },
      data: {
        expected_version: 1,
        workspace_assistant_enabled: true,
        assistant_retention_days: 30,
        allowed_models_assistant: ["caseops-mock-1"],
      },
    });
  }
  cachedLoopbackConfig = { webBase, apiBase, slug: ciSlug, email: ciEmail, password: ciPassword };
  return cachedLoopbackConfig;
}

/** @param {string} prefix */
function makeStamp(prefix) {
  serialCounter += 1;
  const now = new Date();
  /** @param {number} n */
  const pad = (n) => String(n).padStart(2, "0");
  return `${prefix}-${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}-${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}-${serialCounter}`;
}

/** @param {number} offsetDays */
function isoDateOffset(offsetDays) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** @param {Page} page @param {Bugs6Config} cfg */
async function signInThroughUi(page, cfg) {
  await page.setExtraHTTPHeaders(localTransportHeaders(cfg.webBase));
  await page.goto(`${cfg.webBase}/sign-in`);
  await page.locator("#company-slug").fill(cfg.slug);
  await page.locator("#email").fill(cfg.email);
  await page.locator("#password").fill(cfg.password);
  await page.getByRole("button", { name: /^Sign in$/ }).click();
  await page.waitForURL(/\/app(?:[/?]|$)/);
}

/** @param {APIRequestContext} request @param {Bugs6Config} cfg */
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
 * @param {Bugs6Config} cfg
 * @param {Record<string, string>} headers
 * @param {string} code
 * @returns {Promise<MatterSummary | null>}
 */
async function findMatterByCode(request, cfg, headers, code) {
  const params = new URLSearchParams({ q: code, limit: "50" });
  const res = await request.get(`${cfg.apiBase}/api/matters/?${params.toString()}`, { headers });
  if (res.status() !== 200) return null;
  const body = /** @type {{ matters: MatterSummary[] }} */ (await res.json());
  return body.matters.find((m) => m.matter_code === code) ?? null;
}

/**
 * @param {APIRequestContext} request
 * @param {Bugs6Config} cfg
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
    // Cleanup must never hide test failures.
  }
}

/** @param {Page} page */
async function expectNoHorizontalOverflow(page) {
  const ok = await page.evaluate(
    () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
  );
  expect(ok, "Page must not overflow horizontally").toBe(true);
}

const INTERNAL_MODEL_PATTERN = /\b(gpt-5\.1|gpt-4o|gpt-4\.1|claude-3|claude-sonnet|gemini-2\.5)\b/i;

/**
 * Test 1: BUG-050..063
 * @param {PageAndRequest} fixtures
 */
async function contractsPlaybookObligationsTermsAndClauses({ page, request }) {
  const cfg = await loadConfig(request);
  const { headers } = await apiAuth(request, cfg);
  const stamp = makeStamp("B6CT");
  const playbookName = `QA Playbook ${stamp}`;
  /** @type {string | null} */
  let createdPlaybookId = null;

  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signInThroughUi(page, cfg);
    await page.goto(`${cfg.webBase}/app/contracts`);

    // BUG-051: NewContractDialog field-wise validation.
    await page.locator("header").getByTestId("new-contract-trigger").click();
    await page.getByLabel("Title").fill("123456789");
    await page.getByLabel("Code").fill("987654");
    await page.getByLabel("Counterparty (optional)").fill("@@@###");
    await page.getByTestId("new-contract-more-details").click();
    await page.getByLabel("Effective on").fill("2027-06-01");
    await page.getByLabel("Expires on").fill("2027-01-01");
    await page.getByLabel("Jurisdiction").fill("12345");
    await page.getByLabel("Summary (optional)").fill("$$$$$");
    await page.getByTestId("new-contract-submit").click();

    await expect(page.getByText(/Title must contain letters/i)).toBeVisible();
    await expect(page.getByText(/Contract code must include at least one letter/i)).toBeVisible();
    await expect(page.getByText(/Counterparty must contain letters/i)).toBeVisible();
    await expect(page.getByText(/Expiry date cannot be before the effective date/i)).toBeVisible();
    await expect(page.getByText(/Jurisdiction must contain letters/i)).toBeVisible();
    await expect(page.getByText(/Summary must contain letters/i)).toBeVisible();

    // Fix fields and create synthetic contract.
    await page.getByLabel("Title").fill(`Commercial Supply Agreement ${stamp}`);
    await page.getByLabel("Code").fill(stamp);
    await page.getByLabel("Counterparty (optional)").fill("Apex Supply Ventures Pvt Ltd");
    await page.getByLabel("Effective on").fill("2026-06-01");
    await page.getByLabel("Expires on").fill("2027-06-01");
    await page.getByLabel("Jurisdiction").fill("New Delhi, India");
    await page.getByLabel("Summary (optional)").fill("Master supply terms for QA verification.");
    const createContractResp = page.waitForResponse(
      (r) => new URL(r.url()).pathname === "/api/contracts/" && r.request().method() === "POST",
    );
    await page.getByTestId("new-contract-submit").click();
    const createdContract = /** @type {{ id: string }} */ (await (await createContractResp).json());

    await page.goto(`${cfg.webBase}/app/contracts/${createdContract.id}`);
    await expect(page.getByText(`Commercial Supply Agreement ${stamp}`)).toBeVisible();

    // BUG-051: Edit contract metadata inline validation & Jurisdiction save.
    await page.getByRole("button", { name: "Edit contract" }).click();
    await page.getByLabel("Contract title").fill("@@@@####");
    await page.getByLabel("Jurisdiction").fill("123456");
    await expect(page.getByText(/Contract title must contain letters/i)).toBeVisible();
    await expect(page.getByText(/Jurisdiction must contain letters/i)).toBeVisible();
    await expect(page.getByRole("button", { name: "Save contract" })).toBeDisabled();

    await page.getByLabel("Contract title").fill(`Commercial Supply Agreement ${stamp}`);
    await page.getByLabel("Jurisdiction").fill("Mumbai, India");
    await page.getByRole("button", { name: "Save contract" }).click();
    await expect(page.getByText("Mumbai, India")).toBeVisible();

    // Upload a contract attachment so Re-upload (BUG-057), Terms (BUG-062..063), and Clauses work cleanly.
    await page.getByRole("tab", { name: /Attachments/i }).click();
    await page.getByTestId("contract-attachment-input").setInputFiles({
      name: `contract-${stamp}.txt`,
      mimeType: "text/plain",
      buffer: Buffer.from(
        "MASTER SUPPLY AGREEMENT\nClause 1: Termination requires 60 days prior written notice.\nClause 2: Aggregate liability is capped at 12 months fees.\n",
        "utf-8",
      ),
    });
    await expect(page.locator('[data-testid^="contract-attachment-reupload-"]').first()).toBeVisible();

    // BUG-050, BUG-052..056, BUG-061: Clauses tab + Tenant Playbook Manager.
    await page.getByRole("tab", { name: /Clauses/i }).click();
    await page.getByTestId("tenant-playbook-manage").click();
    const pbDialog = page.getByRole("dialog", { name: "Tenant contract playbooks" });
    await expect(pbDialog).toBeVisible();
    await pbDialog.getByRole("button", { name: "New playbook" }).click();

    // BUG-052: Playbook form validation.
    const newPbForm = pbDialog.getByRole("form", { name: "New playbook" });
    await newPbForm.getByLabel("Playbook name").fill("13232323231132");
    await newPbForm.getByLabel("Description (optional)").fill("@@@@####");
    await expect(newPbForm.getByText(/Playbook name must contain letters/i)).toBeVisible();
    await expect(newPbForm.getByText(/Description must contain letters/i)).toBeVisible();
    await expect(newPbForm.getByRole("button", { name: "Create playbook" })).toBeDisabled();

    await newPbForm.getByLabel("Playbook name").fill(playbookName);
    await newPbForm.getByLabel("Description (optional)").fill("Commercial risk positions.");
    const pbCreateResp = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname.replace(/\/$/, "") === "/api/contracts/tenant-playbooks" &&
        r.request().method() === "POST",
    );
    await newPbForm.getByRole("button", { name: "Create playbook" }).click();
    const createdPb = /** @type {{ id: string }} */ (await (await pbCreateResp).json());
    createdPlaybookId = createdPb.id;

    // BUG-053 & BUG-054: Add rule form uses textarea for Expected wording and white <select> for Clause type (no datalist).
    const addRuleForm = pbDialog.getByRole("form", { name: "Add rule" });
    await expect(addRuleForm).toBeVisible();
    const wordingField = addRuleForm.getByLabel("Expected wording (optional)");
    expect(await wordingField.evaluate((el) => el.tagName)).toBe("TEXTAREA");
    expect((await wordingField.getAttribute("class")) || "").toContain("resize-y");
    const clauseTypeSelect = addRuleForm.getByLabel("Clause type");
    expect(await clauseTypeSelect.evaluate((el) => el.tagName)).toBe("SELECT");
    expect((await clauseTypeSelect.getAttribute("class")) || "").toContain("bg-white");
    expect(await page.locator("datalist").count()).toBe(0);

    // Add Low, Medium, High rules to verify BUG-061 High -> Medium -> Low ordering inside hidden-scroll container.
    for (const [rName, cType, sev, pos] of [
      ["Low notice preference", "notices", "low", "Electronic email notices accepted."],
      ["Medium notice period", "termination", "medium", "60 days prior written notice."],
      ["High liability cap", "limitation_of_liability", "high", "Capped at 12 months fees."],
    ]) {
      await addRuleForm.getByLabel("Rule name").fill(rName);
      await addRuleForm.getByLabel("Clause type").selectOption(cType);
      await addRuleForm.getByLabel("Expected position").fill(pos);
      await addRuleForm.getByLabel("Severity").selectOption(sev);
      await addRuleForm.getByRole("button", { name: "Add rule" }).click();
      await expect(pbDialog.getByText(rName)).toBeVisible();
    }

    const rulesList = pbDialog.getByTestId("tenant-playbook-rules-list");
    const rulesCls = (await rulesList.getAttribute("class")) || "";
    expect(rulesCls).toContain("max-h-[26rem]");
    expect(rulesCls).toContain("overflow-y-auto");
    expect(rulesCls).toContain("overscroll-contain");
    expect(rulesCls).toContain("scrollbar-none");
    const ruleTexts = await rulesList.getByRole("listitem").allTextContents();
    const highIdx = ruleTexts.findIndex((t) => t.includes("High liability cap"));
    const medIdx = ruleTexts.findIndex((t) => t.includes("Medium notice period"));
    const lowIdx = ruleTexts.findIndex((t) => t.includes("Low notice preference"));
    expect(highIdx).toBeGreaterThanOrEqual(0);
    expect(highIdx).toBeLessThan(medIdx);
    expect(medIdx).toBeLessThan(lowIdx);

    // BUG-056: Edit active playbook rule inline.
    await pbDialog.getByRole("button", { name: "Edit rule Medium notice period" }).click();
    const editRuleForm = pbDialog.getByRole("form", { name: "Edit rule" });
    await expect(editRuleForm).toBeVisible();
    await editRuleForm.getByLabel("Rule name").fill("Updated notice period");
    await editRuleForm.getByRole("button", { name: "Save rule" }).click();
    await expect(rulesList).toContainText("Updated notice period");
    await page.keyboard.press("Escape");

    // BUG-058..060: Obligations High -> Medium -> Low sort & inline Edit with validation.
    await page.getByRole("tab", { name: /Obligations/i }).click();
    for (const [obTitle, prio] of [
      [`Low obligation ${stamp}`, "low"],
      [`High obligation ${stamp}`, "high"],
      [`Medium obligation ${stamp}`, "medium"],
    ]) {
      await page.getByRole("button", { name: /^Add obligation$/ }).click();
      const obForm = page.getByRole("form", { name: /^Add obligation$/ });
      await obForm.getByLabel(/^Obligation title$/).fill(obTitle);
      await obForm.getByLabel(/^Obligation details$/).fill("Track milestone compliance.");
      await obForm.getByLabel(/^Due date$/).fill(isoDateOffset(20));
      await obForm.getByLabel(/^Priority$/).selectOption(prio);
      await obForm.getByRole("button", { name: /^Save obligation$/ }).click();
      await expect(page.getByRole("heading", { name: obTitle })).toBeVisible();
    }

    const obList = page.getByTestId("contract-obligations-list");
    const obHeadings = await obList.getByRole("heading", { level: 3 }).allTextContents();
    expect(obHeadings).toEqual([
      `High obligation ${stamp}`,
      `Medium obligation ${stamp}`,
      `Low obligation ${stamp}`,
    ]);

    await page.locator('[data-testid^="edit-obligation-"]').last().click();
    const obEditForm = page.getByRole("form", { name: "Edit obligation" });
    await obEditForm.getByLabel("Obligation title").fill("123456789");
    await expect(obEditForm.getByText(/Obligation title must contain letters/i)).toBeVisible();
    await expect(obEditForm.getByRole("button", { name: /Save obligation/i })).toBeDisabled();
    await obEditForm.getByLabel("Obligation title").fill(`Edited obligation ${stamp}`);
    await obEditForm.getByLabel("Status").selectOption("completed");
    await obEditForm.getByLabel("Priority").selectOption("high");
    await obEditForm.getByRole("button", { name: /Save obligation/i }).click();
    await expect(obList).toContainText(`Edited obligation ${stamp}`);

    // BUG-062 & BUG-063: Term Suggestion validation + full 6-field Edit form.
    await page.getByRole("tab", { name: /^Terms$/ }).click();
    await page.getByRole("button", { name: "Add term suggestion" }).click();
    await page.getByLabel("Suggested duration (months)").fill("12");
    await expect(page.getByText(/Enter at least one suggested date/i)).toBeVisible();
    await expect(page.getByRole("button", { name: "Save suggestion" })).toBeDisabled();

    await page.getByLabel("Suggested effective date").fill("2027-06-01");
    await page.getByLabel("Suggested expiry date").fill("2027-01-01");
    await expect(
      page.getByText(/Suggested expiry date cannot be before the suggested effective date/i),
    ).toBeVisible();

    await page.getByLabel("Suggested effective date").fill("2026-06-01");
    await page.getByLabel("Suggested expiry date").fill("2027-05-31");
    await page.getByLabel("Suggested renewal date").fill("2027-04-01");
    await page.getByLabel("Suggested duration (months)").fill("12");
    await page.getByLabel("Source evidence").fill("Commences on 1 June 2026.");
    await page.getByRole("button", { name: "Save suggestion" }).click();

    const editTermBtn = page.locator('[data-testid^="edit-term-suggestion-"]').first();
    await expect(editTermBtn).toBeVisible();
    await editTermBtn.click();
    const termEditForm = page.getByRole("form", { name: "Edit term suggestion" });
    await expect(termEditForm.getByLabel("Suggested effective date")).toHaveValue("01-06-2026");
    await expect(termEditForm.getByLabel("Suggested expiry date")).toHaveValue("31-05-2027");
    await expect(termEditForm.getByLabel("Suggested renewal date")).toHaveValue("01-04-2027");
    await expect(termEditForm.getByLabel("Suggested duration (months)")).toHaveValue("12");
    await expect(termEditForm.getByLabel("Source document")).toBeVisible();
    await expect(termEditForm.getByLabel("Source evidence")).toHaveValue("Commences on 1 June 2026.");

    await termEditForm.getByLabel("Suggested duration (months)").fill("0");
    await expect(termEditForm.getByText(/positive whole number/i)).toBeVisible();
    await expect(termEditForm.getByRole("button", { name: /Save suggestion/i })).toBeDisabled();

    await termEditForm.getByLabel("Suggested duration (months)").fill("24");
    await termEditForm.getByLabel("Source evidence").fill("Extended to 24 months by Addendum.");
    await termEditForm.getByRole("button", { name: /Save suggestion/i }).click();
    await expect(page.getByText("24 months")).toBeVisible();

    // BUG-050 & BUG-055: Check seeded contract (if present) for Clauses hidden-scroll container & zero model names.
    const listContractsRes = await request.get(`${cfg.apiBase}/api/contracts/?q=CTR-2026-B6-01&limit=10`, { headers });
    if (listContractsRes.status() === 200) {
      const listed = /** @type {{ contracts: Array<{ id: string; contract_code: string }> }} */ (
        await listContractsRes.json()
      );
      const seededCtr = listed.contracts.find((c) => c.contract_code === "CTR-2026-B6-01");
      if (seededCtr) {
        await page.goto(`${cfg.webBase}/app/contracts/${seededCtr.id}`);
        await page.getByRole("tab", { name: /Clauses/i }).click();
        const clausesScroll = page.getByTestId("contract-clauses-scroll-container");
        await expect(clausesScroll).toBeVisible();
        const clausesCls = (await clausesScroll.getAttribute("class")) || "";
        expect(clausesCls).toContain("max-h-[32rem]");
        expect(clausesCls).toContain("overflow-y-auto");
        expect(clausesCls).toContain("overscroll-contain");
        expect(clausesCls).toContain("scrollbar-none");
      }
    }

    // BUG-050: No internal AI model names exposed anywhere in visible UI.
    const bodyText = (await page.locator("body").textContent()) || "";
    expect(bodyText).not.toMatch(INTERNAL_MODEL_PATTERN);
  } finally {
    if (createdPlaybookId) {
      await request
        .patch(`${cfg.apiBase}/api/contract-playbooks/${createdPlaybookId}`, {
          headers,
          data: { is_archived: true },
        })
        .catch(() => undefined);
    }
  }
}

/**
 * Test 2: BUG-046, BUG-079..087, Shepard's citation colour signals (desktop + mobile)
 * @param {PageAndRequest} fixtures
 */
async function legalResearchLanguagesAndShepardSignals({ page, request }) {
  const cfg = await loadConfig(request);
  const { headers } = await apiAuth(request, cfg);
  const seeded = await findMatterByCode(request, cfg, headers, "MTR-2026-B6-01");
  const targetMatterId = seeded ? seeded.id : "matter-bugs6";

  await page.setViewportSize({ width: 1440, height: 900 });
  await signInThroughUi(page, cfg);

  // BUG-046: Back to matter link preserves safe internal path and rejects unsafe external from=.
  const safeFrom = `/app/matters/${targetMatterId}`;
  await page.goto(
    `${cfg.webBase}/app/research?tab=answer&matter=${encodeURIComponent(targetMatterId)}&from=${encodeURIComponent(safeFrom)}`,
  );
  await expect(page.locator('a:has([data-testid="research-back-to-matter"])')).toHaveAttribute("href", safeFrom);
  await expect(page.getByTestId("research-banner-back-to-matter")).toHaveAttribute("href", safeFrom);

  await page.goto(
    `${cfg.webBase}/app/research?matter=${encodeURIComponent(targetMatterId)}&from=${encodeURIComponent("https://evil.example/phish")}`,
  );
  await expect(page.locator('a:has([data-testid="research-back-to-matter"])')).toHaveAttribute("href", safeFrom);

  // BUG-079, BUG-080, BUG-081, BUG-082: Full-width Answer layout + Employment termination accuracy.
  await page.goto(`${cfg.webBase}/app/research?tab=answer`);
  await expect(page.getByTestId("research-tool-answer")).toHaveAttribute("aria-pressed", "true");
  await page.getByLabel("Legal question").fill(
    "What is the notice and compensation requirement for employee termination under Section 25F of the Industrial Disputes Act, 1947?",
  );
  await page.getByRole("form", { name: "Ask a research question" }).locator('button[type="submit"]').click();

  // Wait for settled answer or honest abstention/unavailability (fresh CI SQLite has no seeded statute corpus).
  const settled = page.locator('[data-testid="research-answer"], [data-testid="research-answer-unavailable"]').first();
  await expect(settled).toBeVisible({ timeout: 60_000 });
  if ((await page.getByTestId("research-answer").count()) > 0) {
    const answerCol = page.getByTestId("research-answer-column");
    await expect(answerCol).toBeVisible();
    const colCls = (await answerCol.getAttribute("class")) || "";
    expect(colCls).toContain("w-full");
    expect(colCls).not.toMatch(/\bmax-w-/);
    const article = page.getByTestId("research-answer");
    expect((await article.getAttribute("class")) || "").toContain("grid-cols-1");
    await expect(article).toContainText(/Industrial Disputes Act|25F/i);
    // Any authority card with in-app viewer uses clickable Source link instead of Blocked badge.
    const cards = page.getByTestId("research-authority-card");
    const cardCount = await cards.count();
    for (let i = 0; i < cardCount; i += 1) {
      const card = cards.nth(i);
      const srcLink = card.getByTestId("research-authority-source-link");
      if ((await srcLink.count()) > 0) {
        await expect(card.getByTestId("source-action-blocked")).toHaveCount(0);
        await expect(srcLink).toHaveAttribute("href", /^\/app\/research\/authorities\//);
      }
    }
  }

  // BUG-087: 18-language selector (All languages + 18 individual Indian/English corpus languages = 19 options).
  await page.getByTestId("research-tool-search").click();
  await page.getByTestId("research-language-select").click();
  const expectedLangCodes = [
    "any", "en", "hin", "mar", "guj", "tam", "tel", "kan", "ben",
    "pun", "mal", "ori", "asm", "urd", "nep", "san", "kok", "kha", "gar",
  ];
  for (const code of expectedLangCodes) {
    await expect(page.getByTestId(`research-language-option-${code}`)).toBeAttached();
  }
  await page.getByTestId("research-language-option-en").click();

  // BUG-081, BUG-083, BUG-084 & Shepard's colour signals on Authority Search + Viewer.
  const isLoopbackTarget = ["127.0.0.1", "localhost", "::1", "[::1]"].includes(
    new URL(cfg.webBase).hostname,
  );
  await page.getByTestId("research-query-input").fill("Section 25F Industrial Disputes Act retrenchment");
  const authSearchRespPromise = page.waitForResponse(
    (r) => new URL(r.url()).pathname === "/api/authorities/search" && r.request().method() === "POST",
  );
  await page.getByTestId("research-query-submit").click();
  const authSearchResp = await authSearchRespPromise;
  expect(authSearchResp.status()).toBe(200);
  const authSearchPayload = /** @type {{ results?: unknown[] }} */ (await authSearchResp.json());
  const hasCorpusResults = Array.isArray(authSearchPayload.results) && authSearchPayload.results.length > 0;
  if (!isLoopbackTarget) {
    expect(hasCorpusResults, "Production authority corpus must return judgments for Section 25F query").toBe(true);
  }

  if (hasCorpusResults) {
    const firstSourceBtn = page.locator('[data-testid^="research-source-btn-"]').first();
    await expect(firstSourceBtn).toBeVisible({ timeout: 20_000 });

    const resultsText = (await page.locator("main").textContent()) || "";
    expect(resultsText).not.toMatch(/Publisher:/);
    expect(resultsText).not.toMatch(/\bscore \d+\b/i);

    // Verify Shepard's citation treatment badge carries explicit signal color + label.
    const treatmentBadge = page.getByTestId("citation-treatment-badge").first();
    await expect(treatmentBadge).toBeVisible();
    const signalColor = (await treatmentBadge.getAttribute("data-signal-color")) || "";
    expect(["red", "orange", "yellow", "green", "blue_a", "blue_i", "grey", "light_blue", "mixed"]).toContain(
      signalColor,
    );

    // Click Source button to open in-app authority viewer and verify Shepard's CitationTreatmentPanel.
    await expect(firstSourceBtn).toHaveAttribute("href", /^\/app\/research\/authorities\//);
    await firstSourceBtn.click();
    await page.waitForURL(/\/app\/research\/authorities\//);
    await expect(page.getByTestId("authority-viewer")).toBeVisible();
    await expect(page.getByTestId("authority-viewer-text")).toBeVisible();
    await expect(page.getByTestId("citation-treatment-legend")).toBeVisible();
  }

  // BUG-087: Hindi search renders cleanly without garbled-OCR crash.
  await page.goto(`${cfg.webBase}/app/research`);
  await page.getByTestId("research-language-select").click();
  await page.getByTestId("research-language-option-hin").click();
  await page.getByTestId("research-query-input").fill("औद्योगिक विवाद अधिनियम");
  await page.getByTestId("research-query-submit").click();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  // Mobile layout check (393x851).
  await page.setViewportSize({ width: 393, height: 851 });
  await page.goto(`${cfg.webBase}/app/research`);
  await expect(page.getByTestId("research-query-input")).toBeVisible();
  await expect(page.getByTestId("research-language-select")).toBeVisible();
  await expect(page.getByTestId("research-tool-answer")).toBeVisible();
  await expectNoHorizontalOverflow(page);
}

/**
 * Test 3: BUG-069..071, BUG-074..077, BUG-093, BUG-106
 * @param {PageAndRequest} fixtures
 */
async function courtsCaseTrackingAssistantAndGlobalSearch({ page, request }) {
  const cfg = await loadConfig(request);
  const { headers } = await apiAuth(request, cfg);

  await page.setViewportSize({ width: 1440, height: 900 });
  await signInThroughUi(page, cfg);

  // 1. BUG-074, BUG-075, BUG-093: Courts details performance & judges search.
  const startedAt = Date.now();
  await page.goto(`${cfg.webBase}/app/courts/delhi-hc`);
  await expect(page.getByTestId("court-context-explorer")).toBeVisible({ timeout: 15_000 });
  const elapsedMs = Date.now() - startedAt;
  expect(elapsedMs, "Court details page must load promptly").toBeLessThan(15_000);

  const judgeSearch = page.getByPlaceholder("Search judges by name...");
  if ((await judgeSearch.count()) > 0) {
    await expect(judgeSearch).toBeVisible();
    await judgeSearch.fill("NoSuchJudgeXYZ999");
    await expect(page.getByTestId("court-judges-empty")).toContainText("No matching judges found");
    await judgeSearch.fill("");
  }

  // 2. BUG-076 & BUG-077: Case Tracking without Court Support Matrix.
  await page.goto(`${cfg.webBase}/app/case-tracking`);
  await expect(
    page.locator('[data-testid="case-tracking-search"], [data-testid="case-tracking-disabled"]').first(),
  ).toBeVisible();
  await expect(page.getByTestId("case-tracking-support-matrix")).toHaveCount(0);
  await expect(page.getByText(/Court support matrix/i)).toHaveCount(0);

  // 3. BUG-069..071: Ask Workspace search, hidden scroll, no internal model names.
  /** @type {string | null} */
  let createdAssistantSessionId = null;
  /** @type {MatterSummary | null} */
  let fallbackMatter = null;
  const seededMatterForAssistant = await findMatterByCode(request, cfg, headers, "MTR-2026-B6-01");
  /** @type {MatterSummary} */
  let targetMatter;
  if (seededMatterForAssistant) {
    targetMatter = seededMatterForAssistant;
  } else {
    const code = makeStamp("MTR-B6AS");
    const mRes = await request.post(`${cfg.apiBase}/api/matters/`, {
      headers,
      data: {
        title: `Ask Workspace CI Matter ${code}`,
        matter_code: code,
        practice_area: "Commercial",
        forum_level: "high_court",
        court_name: "Delhi High Court",
        client_name: `Ask CI Client ${code}`,
        opposing_party: `Ask CI Counterparty ${code}`,
        status: "active",
      },
    });
    expect([200, 201]).toContain(mRes.status());
    fallbackMatter = /** @type {MatterSummary} */ (await mRes.json());
    targetMatter = fallbackMatter;
  }
  try {
    const existingSessionsRes = await request.get(
      `${cfg.apiBase}/api/workspace-assistant/sessions?limit=5`,
      { headers },
    );
    const existingSessions =
      existingSessionsRes.status() === 200
        ? /** @type {{ items?: Array<{ id: string }> }} */ (await existingSessionsRes.json()).items || []
        : [];
    if (existingSessions.length === 0) {
      const createSessRes = await request.post(`${cfg.apiBase}/api/workspace-assistant/sessions`, {
        headers,
        data: {
          title: `Ask Workspace Regression ${makeStamp("B6AS")}`,
          scopes: [{ scope_type: "matter", scope_id: targetMatter.id }],
        },
      });
      if (createSessRes.status() === 200 || createSessRes.status() === 201) {
        const createdSess = /** @type {{ id?: string }} */ (await createSessRes.json());
        createdAssistantSessionId = createdSess.id || null;
      }
    }

    await page.goto(`${cfg.webBase}/app/assistant`);
    const recentPanel = page.getByTestId("assistant-recent-conversations");
    await expect(recentPanel).toBeVisible();
    const recentSearch = recentPanel.getByTestId("assistant-recent-search");
    await expect(recentSearch).toBeVisible();

    const recentScroll = page.getByTestId("assistant-recent-conversations-scroll");
    if ((await recentScroll.count()) > 0) {
      const cls = (await recentScroll.getAttribute("class")) || "";
      expect(cls).toContain("max-h-[24rem]");
      expect(cls).toContain("overflow-y-auto");
      expect(cls).toContain("overscroll-contain");
      expect(cls).toContain("scrollbar-none");
    }

    await recentSearch.fill("zzzz-nothing-matches-b6");
    await expect(recentPanel.getByTestId("assistant-recent-no-results")).toContainText("No results found");
    await recentPanel.getByTestId("assistant-recent-search-clear").click();
    await expect(recentSearch).toHaveValue("");

    const assistantText = (await page.locator("main").textContent()) || "";
    expect(assistantText).not.toMatch(INTERNAL_MODEL_PATTERN);

    // 4. BUG-106: Global Search direct module navigation (Matter / Contract / Pages instead of always Research).
    const searchBox = page.getByRole("combobox", { name: "Search the workspace" });
    await expect(searchBox).toBeVisible();

    await searchBox.fill(targetMatter.matter_code);
    const panel = page.getByTestId("workspace-search-results");
    await expect(panel).toBeVisible();
    await expect(panel).toHaveAttribute("data-query", targetMatter.matter_code);
    await expect(panel).toHaveAttribute("aria-busy", "false");
    await searchBox.press("Enter");
    await page.waitForURL(new RegExp(`/app/matters/${targetMatter.id}`));

    await searchBox.fill("Matter billing");
    const billingPanel = page.getByTestId("workspace-search-results");
    await expect(billingPanel).toBeVisible();
    await expect(billingPanel).toHaveAttribute("data-query", "Matter billing");
    await expect(billingPanel).toHaveAttribute("aria-busy", "false");
    await searchBox.press("Enter");
    await page.waitForURL(/\/app\/admin\/matter-billing/);
  } finally {
    if (createdAssistantSessionId) {
      await request.delete(`${cfg.apiBase}/api/workspace-assistant/sessions/${createdAssistantSessionId}`, {
        headers,
      }).catch(() => {});
    }
    if (fallbackMatter) {
      await disposeMatterQuietly(request, cfg, headers, fallbackMatter.id, "bugs6-ci-cleanup");
    }
  }
}

/**
 * Test 4: BUG-048..049, BUG-088..092, BUG-107
 * @param {PageBrowserRequest} fixtures
 */
async function billingUsageInboundEmailAndWorkspaceOtp({ page, browser, request }) {
  const cfg = await loadConfig(request);
  const { headers } = await apiAuth(request, cfg);
  const stamp = makeStamp("B6AD");

  await page.setViewportSize({ width: 1440, height: 900 });
  await signInThroughUi(page, cfg);

  // 1. BUG-088: Matter Billing profile inline field validation.
  await page.goto(`${cfg.webBase}/app/admin/matter-billing`);
  const saveProfileBtn = page.getByRole("button", { name: /Save default profile/i });
  await expect(saveProfileBtn).toBeEnabled();

  await page.getByLabel("Profile name").fill("123456");
  await page.getByLabel("PAN").fill("BADPAN");
  await page.getByLabel("GSTIN").fill("NOTAGSTIN");
  await page.getByLabel("GST state code").fill("90");
  await page.getByLabel("Default SAC/HSN").fill("ABC");
  await page.getByLabel("Default hourly rate INR").fill("abc");
  await page.getByLabel("Firm address").fill("@@@@");
  await saveProfileBtn.click();

  for (const label of [
    "Profile name",
    "PAN",
    "GSTIN",
    "GST state code",
    "Default SAC/HSN",
    "Default hourly rate INR",
    "Firm address",
  ]) {
    await expect(page.getByLabel(label)).toHaveAttribute("aria-invalid", "true");
  }

  // Reload to restore valid profile state and ensure at least one billing profile exists before BUG-089 rate CRUD.
  await page.reload();
  await expect(page.getByRole("button", { name: /Save default profile/i })).toBeEnabled();
  const profilesRes = await request.get(`${cfg.apiBase}/api/admin/matter-billing`, { headers });
  if (profilesRes.status() === 200) {
    const body = /** @type {{ profiles: Array<{ id: string }> }} */ (await profilesRes.json());
    if (body.profiles.length === 0) {
      await page.getByLabel("Firm legal name").fill("Test Legal Associates");
      await page.getByRole("button", { name: /Save default profile/i }).click();
      await expect(page.getByText(/Billing profile saved|Default billing profile/i).first()).toBeVisible({
        timeout: 15_000,
      });
    }
  }

  // 2. BUG-089: Individual rate rules Add, Edit dialog, and ConfirmDialog Delete.
  const roleQualifier = `QA Role ${stamp.slice(-8)}`;
  await page.getByRole("combobox", { name: "Scope" }).first().selectOption("role");
  await page.getByRole("textbox", { name: "Role", exact: true }).first().fill(roleQualifier);
  await page.getByRole("textbox", { name: "Rate INR/hr" }).first().fill("4500");
  await expect(page.getByRole("button", { name: /Add rate/i })).toBeEnabled({ timeout: 15_000 });
  await page.getByRole("button", { name: /Add rate/i }).click();

  const createdRateRow = page.locator('[data-testid^="rate-rule-row-"]', { hasText: roleQualifier }).first();
  await expect(createdRateRow).toBeVisible();
  const rateRowTestId = (await createdRateRow.getAttribute("data-testid")) || "";
  const rateId = rateRowTestId.replace("rate-rule-row-", "");

  await page.getByTestId(`rate-rule-edit-${rateId}`).click();
  const editRateDialog = page.getByTestId("edit-rate-rule-dialog");
  await expect(editRateDialog).toBeVisible();
  await editRateDialog.getByLabel("Rate INR/hr").fill("5500");
  await editRateDialog.getByTestId("edit-rate-rule-save").click();
  await expect(editRateDialog).toHaveCount(0);

  await page.getByTestId(`rate-rule-delete-${rateId}`).click();
  const deleteRateDialog = page.getByTestId("delete-rate-rule-dialog");
  await expect(deleteRateDialog).toBeVisible();
  await page.getByTestId("delete-rate-rule-dialog-confirm").click();
  await expect(page.getByTestId(`rate-rule-row-${rateId}`)).toHaveCount(0);

  // 3. BUG-091: Billing page omits Public pricing button while keeping Usage report navigation.
  await page.goto(`${cfg.webBase}/app/admin/billing`);
  await expect(page.getByRole("link", { name: /Usage report/i })).toHaveAttribute(
    "href",
    "/app/admin/billing/usage",
  );
  await expect(page.getByRole("link", { name: /Public pricing/i })).toHaveCount(0);
  await expect(page.getByText(/Public pricing/i)).toHaveCount(0);

  // 4. BUG-090: Usage Report 7-row hidden-scrollbar sections with sticky headers.
  await page.goto(`${cfg.webBase}/app/admin/billing/usage`);
  await expect(page.getByTestId("provider-spend-by-account")).toBeVisible({ timeout: 20_000 });
  const usageScrollSections = page.locator('[data-testid^="usage-section-scroll-"]');
  const usageSectionCount = await usageScrollSections.count();
  expect(usageSectionCount).toBeGreaterThan(0);
  for (let i = 0; i < usageSectionCount; i += 1) {
    const sec = usageScrollSections.nth(i);
    const cls = (await sec.getAttribute("class")) || "";
    expect(cls).toContain("max-h-[21rem]");
    expect(cls).toContain("overflow-y-auto");
    expect(cls).toContain("overscroll-contain");
    expect(cls).toContain("scrollbar-none");
  }

  // 5. BUG-092: Inbound Email alias validation, create, edit, and ConfirmDialog delete.
  await page.goto(`${cfg.webBase}/app/admin/inbound-email`);
  await page.getByTestId("add-inbound-alias-btn").click();
  const addAliasDialog = page.getByTestId("add-alias-dialog");
  await expect(addAliasDialog).toBeVisible();
  await addAliasDialog.getByLabel(/Allowed senders/i).fill("not-an-email");
  await addAliasDialog.getByTestId("add-alias-submit").click();
  await expect(addAliasDialog.getByText(/Invalid email address/i)).toBeVisible();

  const senderEmail = `qa-${stamp.toLowerCase()}@testfirm.example`;
  await addAliasDialog.getByLabel(/Allowed senders/i).fill(senderEmail);
  await addAliasDialog.getByLabel(/Allowed domains/i).fill("testfirm.example");
  const aliasCreateResp = page.waitForResponse(
    (r) => new URL(r.url()).pathname.includes("/inbound-aliases") && r.request().method() === "POST",
  );
  await addAliasDialog.getByTestId("add-alias-submit").click();
  const createdAlias = /** @type {{ id: string }} */ (await (await aliasCreateResp).json());

  await page.getByTestId(`edit-alias-${createdAlias.id}`).click();
  const editAliasDialog = page.getByTestId("edit-alias-dialog");
  await expect(editAliasDialog).toBeVisible();
  await editAliasDialog.getByLabel(/Retention \(days\)/i).fill("45");
  await editAliasDialog.getByTestId("edit-alias-submit").click();
  await expect(editAliasDialog).toHaveCount(0);

  await page.getByTestId(`delete-alias-${createdAlias.id}`).click();
  await expect(page.getByTestId("delete-alias-confirm-dialog")).toBeVisible();
  await page.getByTestId("delete-alias-confirm-dialog-confirm").click();
  await expect(page.getByTestId(`delete-alias-${createdAlias.id}`)).toHaveCount(0);

  // 6. BUG-048 & BUG-049: Mailbox & Drive read-only preview surfaces load cleanly.
  await page.goto(`${cfg.webBase}/app/mailbox`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const mailboxView = page.locator('[data-testid^="mailbox-view-"]').first();
  if ((await mailboxView.count()) > 0) {
    await mailboxView.click();
    await expect(page.getByTestId("mailbox-preview-dialog")).toBeVisible();
    await page.keyboard.press("Escape");
  }

  await page.goto(`${cfg.webBase}/app/drive`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const driveView = page.locator('[data-testid^="drive-view-"]').first();
  if ((await driveView.count()) > 0) {
    await driveView.click();
    await expect(page.getByTestId("drive-preview-dialog")).toBeVisible();
    await page.keyboard.press("Escape");
  }

  // 7. BUG-107: Workspace registration Email OTP step in isolated incognito context (never creates orphan tenant).
  const anonContext = await browser.newContext({
    extraHTTPHeaders: localTransportHeaders(cfg.webBase),
  });
  try {
    const anonPage = await anonContext.newPage();
    await anonPage.goto(`${cfg.webBase}/sign-in?tab=new`, { waitUntil: "networkidle" });
    await expect(anonPage.getByRole("tab", { name: "New workspace", selected: true })).toBeVisible();
    const newWorkspaceSubmit = anonPage.locator("main").getByTestId("new-workspace-submit");
    await expect(newWorkspaceSubmit).toBeVisible();

    const otpSlug = `b6-otp-${stamp.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 28)}`;
    const otpEmail = `${otpSlug}@example.com`;

    await anonPage.getByLabel(/Firm \/ organisation name/i).fill("QA Chambers LLP");
    await anonPage.getByLabel(/Workspace address/i).fill(otpSlug);
    await anonPage.getByLabel(/Your full name/i).fill("QA Signer");
    await anonPage.getByLabel(/Your work email/i).fill(otpEmail);
    await anonPage.getByLabel(/^Password$/i).fill("weakpass");
    await newWorkspaceSubmit.click();
    await expect(anonPage.getByText(/At least 12 characters/i)).toBeVisible();

    await anonPage.getByLabel(/^Password$/i).fill("StrongPass!234");
    await newWorkspaceSubmit.click();

    await expect(anonPage.getByTestId("workspace-otp-step")).toBeVisible({ timeout: 15_000 });
    await expect(anonPage.getByText("Verify your work email")).toBeVisible();
    await expect(anonPage.getByTestId("workspace-otp-input")).toBeVisible();
    await expect(anonPage.getByTestId("workspace-otp-verify")).toBeVisible();
    await expect(anonPage.getByTestId("workspace-otp-resend")).toBeVisible();

    await anonPage.getByTestId("workspace-otp-back").click();
    await expect(anonPage.getByLabel(/Firm \/ organisation name/i)).toHaveValue("QA Chambers LLP");
    await expect(anonPage.getByLabel(/Workspace address/i)).toHaveValue(otpSlug);
    await expect(anonPage.getByLabel(/Your work email/i)).toHaveValue(otpEmail);
  } finally {
    await anonContext.close();
  }
}

/**
 * Test 5: BUG-078, BUG-094..096, BUG-100..105, BUG-111..115
 * @param {PageAndRequest} fixtures
 */
async function draftingPredictiveIntelligenceAndKnowledgeGraph({ page, request }) {
  const cfg = await loadConfig(request);
  const { headers } = await apiAuth(request, cfg);
  const stamp = makeStamp("B6DR");
  const seeded = await findMatterByCode(request, cfg, headers, "MTR-2026-B6-01");

  // Create a synthetic High Court matter for isolated draft generation & persistence tests.
  const draftMatterRes = await request.post(`${cfg.apiBase}/api/matters/`, {
    headers,
    data: {
      title: `Drafting Regression Matter ${stamp}`,
      matter_code: stamp,
      practice_area: "Commercial",
      forum_level: "high_court",
      court_name: "Delhi High Court",
      client_name: `Zenith Drafting Client ${stamp}`,
      opposing_party: `Vanguard Drafting Counterparty ${stamp}`,
      status: "active",
    },
  });
  expect(draftMatterRes.status()).toBe(200);
  const draftMatter = /** @type {MatterSummary} */ (await draftMatterRes.json());
  const intelMatterId = seeded ? seeded.id : draftMatter.id;

  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signInThroughUi(page, cfg);

    // 1. BUG-078 & BUG-113: Dynamic template prefill & semantic validation + paragraph auto-numbering.
    await page.goto(`${cfg.webBase}/app/matters/${draftMatter.id}/drafts/new?type=affidavit&solo=1`);
    await expect(page.getByTestId("drafting-prefill-banner")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByLabel(/Age/)).toHaveValue("");
    await expect(page.getByLabel(/Occupation/)).toHaveValue("");

    // Semantic validation rejects invalid inputs.
    await page.getByLabel(/Deponent's full name/).fill("123456");
    await page.getByLabel(/Age/).fill("abc");
    await page.getByLabel(/Occupation/).fill("@@@###");
    await page.getByLabel(/Address/).fill("@@@###");
    await page.getByLabel(/Place of swearing/).fill("99999");
    await page.getByLabel(/Date of swearing/).fill("2099-01-01");
    await page.getByTestId("drafting-solo-generate").click();

    await expect(page.getByText(/Deponent's full name must contain letters/i)).toBeVisible();
    await expect(page.getByText(/Age must be a whole number between 1 and 120/i)).toBeVisible();
    await expect(page.getByText(/Occupation must contain letters/i)).toBeVisible();
    await expect(page.getByText(/Address cannot contain only special characters/i)).toBeVisible();
    await expect(page.getByText(/Place of swearing must contain letters/i)).toBeVisible();
    await expect(page.getByText(/Date of swearing cannot be more than 30 days in the future/i)).toBeVisible();

    // Fix fields, add 2 sworn paragraphs (confirming auto-numbering), and generate draft.
    await page.getByLabel(/Deponent's full name/).fill("Vikram Rao");
    await page.getByLabel(/Age/).fill("42");
    await page.getByLabel(/Occupation/).fill("Director");
    await page.getByLabel(/Address/).fill("Plot 42, Okhla Industrial Estate, New Delhi 110020");
    await page.getByLabel(/Place of swearing/).fill("New Delhi");
    await page.getByLabel(/Date of swearing/).fill(isoDateOffset(0));

    await expect(page.getByTestId("statement-paragraph-number-0")).toHaveText("1.");
    await page.getByTestId("statement-paragraph-input-0").fill("I am the authorised signatory of the Plaintiff.");
    await page.getByTestId("statement-paragraph-add").click();
    await expect(page.getByTestId("statement-paragraph-number-1")).toHaveText("2.");
    await page.getByTestId("statement-paragraph-input-1").fill("The annexed invoices are true copies of the originals.");

    await page.getByTestId("drafting-solo-generate").click();
    await page.waitForURL(new RegExp(`/app/matters/${draftMatter.id}/drafts/[^/]+$`), { timeout: 45_000 });

    // Wait for draft workspace load, then generate Revision 1 so export/court-profile controls become active.
    const generateBtn = page.getByRole("button", { name: /^Generate$/ });
    const courtSelect = page.getByTestId("court-profile-select");
    await expect(generateBtn.or(courtSelect).first()).toBeVisible({ timeout: 20_000 });
    if (await generateBtn.isVisible()) {
      await generateBtn.click();
      await expect(courtSelect).toBeVisible({ timeout: 45_000 });
    }

    // 2. BUG-115: High Court matter filters Court Profile dropdown strictly to High Court profiles.
    await expect(courtSelect).toBeVisible();
    await expect
      .poll(async () => {
        const vals = await courtSelect
          .locator("option")
          .evaluateAll((opts) => opts.map((o) => /** @type {HTMLOptionElement} */ (o).value));
        return vals.filter(Boolean).length;
      })
      .toBeGreaterThan(0);
    const profileValues = await courtSelect.locator("option").evaluateAll((opts) =>
      opts.map((o) => /** @type {HTMLOptionElement} */ (o).value),
    );
    expect(profileValues).not.toContain("supreme_court");
    expect(profileValues.filter(Boolean).length).toBeGreaterThan(0);

    // 3. BUG-114 & BUG-094: Switch High Court profile (or save an edit) to create Revision 2 and inspect Compare Revision scrollbox.
    const currentVal = await courtSelect.inputValue();
    const altHighCourt = profileValues.find((v) => v && v !== currentVal);
    if (altHighCourt) {
      await courtSelect.selectOption(altHighCourt);
      await expect(page.getByTestId("draft-current-revision")).toContainText(/Revision 2/i, {
        timeout: 45_000,
      });
    } else {
      await page.getByTestId("draft-edit-toggle").click();
      const editor = page.getByTestId("draft-body-editor");
      const currentBody = await editor.inputValue();
      await editor.fill(`${currentBody}\n\nVerification addendum for revision comparison.`);
      await page.getByTestId("draft-save-edit").click();
      await expect(page.getByTestId("draft-current-revision")).toContainText(/Revision 2/i);
    }

    const compareContainer = page.getByTestId("draft-compare-scroll-container");
    const noDiffNotice = page.getByText("No body changes between these revisions.");
    await expect(compareContainer.or(noDiffNotice).first()).toBeVisible({ timeout: 20_000 });
    if (await noDiffNotice.isVisible()) {
      await page.getByTestId("draft-edit-toggle").click();
      const editor = page.getByTestId("draft-body-editor");
      const currentBody = await editor.inputValue();
      await editor.fill(`${currentBody}\n\nVerification addendum for revision comparison.`);
      await page.getByTestId("draft-save-edit").click();
      await expect(compareContainer).toBeVisible({ timeout: 20_000 });
    }
    const compareCls = (await compareContainer.getAttribute("class")) || "";
    expect(compareCls).toContain("max-h-[32rem]");
    expect(compareCls).toContain("overflow-y-auto");
    expect(compareCls).toContain("overscroll-contain");

    // 4. BUG-095: Pre-filing Checklist save persistence across full reload.
    const feeCheckbox = page.getByRole("checkbox", { name: "Court fee" });
    if ((await feeCheckbox.count()) > 0 && (await feeCheckbox.isEnabled())) {
      const wasChecked = await feeCheckbox.isChecked();
      await feeCheckbox.click();
      await expect(page.getByTestId("filing-checklist-unsaved")).toBeVisible();
      await page.getByTestId("filing-checklist-save").click();
      await expect(page.getByTestId("filing-checklist-saved-status")).toContainText("Checklist saved");
      await page.reload();
      const afterReload = page.getByRole("checkbox", { name: "Court fee" });
      await expect(afterReload).toBeVisible();
      expect(await afterReload.isChecked()).toBe(!wasChecked);
    }

    // 5. BUG-096, BUG-100..105: Predictive Intelligence Regenerate & Matter Risk Context.
    await page.goto(`${cfg.webBase}/app/matters/${intelMatterId}/predictive-intelligence`);
    const predRoot = page.locator('[data-testid="predictive-page"], [data-testid="predictive-policy-disabled"]').first();
    await expect(predRoot).toBeVisible({ timeout: 20_000 });
    if ((await page.getByTestId("predictive-page").count()) > 0) {
      const regenBtn = page.getByTestId("predictive-regenerate-button");
      await expect(regenBtn).toBeVisible();
      await regenBtn.click();
      await expect(page.getByText("Predictive intelligence regenerated.")).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId("predictive-hearing-scorecard")).toBeVisible();
      const predText = ((await page.locator("main").textContent()) || "").toLowerCase();
      expect(predText).toContain("not legal advice");
      for (const forbidden of ["guaranteed", "will win", "win probability", "judge reputation"]) {
        expect(predText).not.toContain(forbidden);
      }
    }

    // 6. BUG-111: Knowledge Graph visual SVG canvas by default, zoom controls, and Graph/Table view toggle.
    await page.goto(`${cfg.webBase}/app/matters/${intelMatterId}/knowledge-graph`);
    await expect(page.getByTestId("legal-knowledge-graph-page")).toBeVisible({ timeout: 20_000 });
    if ((await page.getByTestId("legal-knowledge-graph-empty").count()) > 0) {
      await page.getByTestId("legal-knowledge-graph-materialize").click();
    }
    const svg = page.getByTestId("knowledge-graph-svg");
    await expect(svg).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("knowledge-graph-zoom-value")).toHaveText("100%");
    await page.getByTestId("knowledge-graph-zoom-in").click();
    await expect(page.getByTestId("knowledge-graph-zoom-value")).toHaveText("120%");
    await page.getByTestId("knowledge-graph-zoom-reset").click();
    await expect(page.getByTestId("knowledge-graph-zoom-value")).toHaveText("100%");

    await page.getByTestId("knowledge-graph-view-table").click();
    await expect(page.getByTestId("legal-knowledge-graph-nodes")).toBeVisible();
    await page.getByTestId("knowledge-graph-view-graph").click();
    await expect(page.getByTestId("knowledge-graph-canvas")).toBeVisible();
  } finally {
    await disposeMatterQuietly(
      request,
      cfg,
      headers,
      draftMatter.id,
      "Cleanup Bugs (6) drafting/predictive/KG fixture.",
    );
  }
}

module.exports = {
  contractsPlaybookObligationsTermsAndClauses,
  legalResearchLanguagesAndShepardSignals,
  courtsCaseTrackingAssistantAndGlobalSearch,
  billingUsageInboundEmailAndWorkspaceOtp,
  draftingPredictiveIntelligenceAndKnowledgeGraph,
};
