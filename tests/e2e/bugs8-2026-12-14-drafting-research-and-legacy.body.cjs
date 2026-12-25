// @ts-check
// Run-only bodies for bugs8-2026-12-14-drafting-research-and-legacy.spec.ts.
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
  const ciSlug = `bugs8-drl-${tag}`;
  const ciEmail = `owner-${ciSlug}@example.com`;
  const ciPassword = `Bugs8Drl!${randomBytes(6).toString("hex")}`;
  const resp = await request.post(`${apiBase}/api/bootstrap/company`, {
    headers: noPaidProviderHeaders,
    data: {
      company_name: `Bugs8 DRL CI ${tag}`,
      company_slug: ciSlug,
      company_type: "law_firm",
      owner_full_name: "Bugs8 DRL Owner",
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
 * Case 4: UDAY-03 & AISH-12 Drafting Templates Prefill + 46-Template Semantic/Numeric/Whitespace
 * Validation across Solo Mode & Start Drafting + API 422 enforcement.
 * @param {PageAndRequest} fixtures
 */
async function draftingPrefillAndSemanticValidation({ page, request }) {
  const cfg = await loadConfig(request);
  const { headers } = await apiAuth(request, cfg);
  const tag = runId();

  const matter = await createSyntheticMatter(request, cfg, headers, {
    title: `Bugs8 Drafting Validation Matter ${tag}`,
    matter_code: `B8DR-${tag}`,
    practice_area: "Commercial Litigation",
    forum_level: "high_court",
    court_name: "Delhi High Court",
    case_number: `CS(COMM) ${tag.replace(/[^0-9A-Za-z]/g, "").slice(-6)}/2026`,
    client_name: "Arjun Malhotra",
    opposing_party: "Apex Infrastructure Pvt Ltd",
    status: "active",
  });

  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signInThroughUi(page, cfg);

    // --- Part A: Affidavit in Solo Mode (?type=affidavit&solo=1) ---
    await page.goto(`${cfg.webBase}/app/matters/${matter.id}/drafts/new?type=affidavit&solo=1`);
    await expect(page.getByTestId("drafting-stepper-solo-form")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("drafting-prefill-banner")).toBeVisible({ timeout: 15_000 });

    // Prefilled deponent name matches matter client and remains editable.
    const deponentInput = page.locator("#deponent_name");
    await expect(deponentInput).toHaveValue("Arjun Malhotra");
    await expect(deponentInput).toBeEditable();

    // Sworn Statement Paragraphs: Add / Edit / Remove with auto-numbering (1., 2.).
    await expect(page.getByTestId("statement-paragraph-number-0")).toHaveText("1.");
    await page.getByTestId("statement-paragraph-input-0").fill(
      "I am the authorised director of the Plaintiff company.",
    );
    await page.getByTestId("statement-paragraph-add").click();
    await expect(page.getByTestId("statement-paragraph-number-1")).toHaveText("2.");
    await page.getByTestId("statement-paragraph-input-1").fill(
      "The annexed ledger statements are true copies.",
    );
    await page.getByTestId("statement-paragraph-remove-1").click();
    await expect(page.getByTestId("statement-paragraph-row-1")).toHaveCount(0);
    await expect(page.getByTestId("statement-paragraph-number-0")).toHaveText("1.");

    // Invalid Affidavit inputs blocked with clear inline errors.
    await deponentInput.fill("123456");
    await page.locator("#deponent_age").fill("-5");
    await page.locator("#deponent_occupation").fill("@@@###");
    await page.locator("#sworn_place").fill("123456");
    await page.locator("#sworn_date").fill("31-02-2026");
    await expect(page.locator("#sworn_date")).toHaveAttribute("data-bad-date", "true");
    await page.getByTestId("drafting-solo-generate").click();

    await expect(page).toHaveURL(/\/drafts\/new\?type=affidavit&solo=1/);
    await expect(page.locator("#deponent_name-error")).toBeVisible();
    await expect(page.locator("#deponent_age-error")).toBeVisible();
    await expect(page.locator("#deponent_occupation-error")).toBeVisible();
    await expect(page.locator("#sworn_place-error")).toBeVisible();

    // Non-numeric age also blocked.
    await page.locator("#deponent_age").fill("abc");
    await page.getByTestId("drafting-solo-generate").click();
    await expect(page.locator("#deponent_age-error")).toBeVisible();

    // --- Part B: Affidavit in Start Drafting stepper (?type=affidavit) ---
    await page.goto(`${cfg.webBase}/app/matters/${matter.id}/drafts/new?type=affidavit`);
    await expect(page.getByTestId("drafting-stepper-form")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("drafting-prefill-banner")).toBeVisible({ timeout: 15_000 });
    await page.locator("#deponent_name").fill("@@@###");
    await page.locator("#deponent_age").fill("abc");
    await page.getByRole("button", { name: /^Next/i }).click();
    await expect(page.locator("#deponent_name-error")).toBeVisible();
    await expect(page.locator("#deponent_age-error")).toBeVisible();

    // --- Part C: Civil Suit in Solo Mode (?type=civil_suit&solo=1) ---
    await page.goto(`${cfg.webBase}/app/matters/${matter.id}/drafts/new?type=civil_suit&solo=1`);
    await expect(page.getByTestId("drafting-stepper-solo-form")).toBeVisible({ timeout: 20_000 });

    await page.locator("#plaintiff_name").fill("Arjun Malhotra");
    await page.locator("#defendant_name").fill("Apex Infrastructure Pvt Ltd");
    await page.locator("#cause_of_action_date").fill("14-12-2026");
    await page.locator("#cause_of_action_place").fill("   ");
    await page.locator("#suit_valuation_inr").fill("-500");
    await page.locator("#relief_sought").fill("123456");
    await page.locator("#court_name").fill("Delhi High Court");
    await page.locator("#facts_brief").fill("@@@###");
    await page.getByTestId("drafting-solo-generate").click();

    await expect(page).toHaveURL(/\/drafts\/new\?type=civil_suit&solo=1/);
    await expect(page.locator("#cause_of_action_place-error")).toBeVisible();
    await expect(page.locator("#suit_valuation_inr-error")).toBeVisible();
    await expect(page.locator("#relief_sought-error")).toBeVisible();
    await expect(page.locator("#facts_brief-error")).toBeVisible();

    // Zero suit valuation and numeric-only facts_brief are also rejected.
    await page.locator("#suit_valuation_inr").fill("0");
    await page.locator("#facts_brief").fill("123456");
    await page.getByTestId("drafting-solo-generate").click();
    await expect(page.locator("#suit_valuation_inr-error")).toBeVisible();
    await expect(page.locator("#facts_brief-error")).toBeVisible();

    // --- Part D: Civil Suit in Start Drafting stepper (?type=civil_suit) ---
    await page.goto(`${cfg.webBase}/app/matters/${matter.id}/drafts/new?type=civil_suit`);
    await expect(page.getByTestId("drafting-stepper-form")).toBeVisible({ timeout: 20_000 });
    await page.locator("#cause_of_action_place").fill("   ");
    await page.locator("#suit_valuation_inr").fill("-500");
    await page.locator("#relief_sought").fill("@@@###");
    await page.locator("#facts_brief").fill("123456");
    await page.getByRole("button", { name: /^Next/i }).click();
    await expect(page.locator("#cause_of_action_place-error")).toBeVisible();
    await expect(page.locator("#suit_valuation_inr-error")).toBeVisible();
    await expect(page.locator("#relief_sought-error")).toBeVisible();
    await expect(page.locator("#facts_brief-error")).toBeVisible();

    // --- Part E: API rejects invalid civil_suit facts with HTTP 422 ---
    const badDraftRes = await request.post(`${cfg.apiBase}/api/matters/${matter.id}/drafts`, {
      headers,
      data: {
        title: `Invalid Civil Suit ${tag}`,
        draft_type: "brief",
        template_type: "civil_suit",
        facts: {
          matter_id: matter.id,
          plaintiff_name: "Arjun Malhotra",
          defendant_name: "Apex Infrastructure Pvt Ltd",
          cause_of_action_date: "2026-12-14",
          cause_of_action_place: "New Delhi",
          suit_valuation_inr: -500,
          relief_sought: ["123456"],
          court_name: "Delhi High Court",
          facts_brief: "@@@###",
        },
      },
    });
    expect(badDraftRes.status(), "API must reject invalid civil_suit facts with 422").toBe(422);
  } finally {
    await disposeMatterQuietly(request, cfg, headers, matter.id, "Cleanup Bugs (8) Case 4 fixture.");
  }
}

/**
 * Case 5: AISH-08 Intelligence Review + AISH-09 Multilingual Research Search +
 * AISH-10 Research Latency & DD-MM-YYYY display.
 * @param {PageAndRequest} fixtures
 */
async function multilingualResearchLatencyAndIntelligentReview({ page, request }) {
  const cfg = await loadConfig(request);
  const { actor, headers } = await apiAuth(request, cfg);
  const tag = runId();

  const matter = await createSyntheticMatter(request, cfg, headers, {
    title: `Bugs8 Research Review Matter ${tag}`,
    matter_code: `B8RR-${tag}`,
    practice_area: "Criminal Litigation",
    forum_level: "supreme_court",
    court_name: "Supreme Court of India",
    status: "active",
  });

  try {
    /** @type {{ en_id: string; hin_id: string } | null} */
    let seededAuthorities = null;
    if (cfg.localBootstrapped) {
      const seedScript = [
        ...LOCAL_DB_GUARD_LINES,
        "from datetime import date",
        "from uuid import uuid4",
        "from caseops_api.db.models import AuthorityDocument, AuthorityDocumentChunk, AuthorityDocumentType, MatterForumLevel",
        "from caseops_api.db.session import get_session_factory",
        "from caseops_api.services.private_retrieval_jobs import rebuild_private_index",
        "suffix = uuid4().hex[:8]",
        "en_body = ('Section 138 Negotiable Instruments Act cheque dishonour notice statutory timeline and bail jurisprudence established by the Supreme Court of India. ' * 35).strip()",
        "hin_body = ('परक्राम्य लिखत अधिनियम की धारा 138 के अंतर्गत चेक बाउंस एवं जमानत तथा\\u200c\\u200d नोटिस अवधि पर उच्चतम न्यायालय का विस्तृत निर्णय। Section 138 Negotiable Instruments Act. ' * 25).strip()",
        "with get_session_factory()() as session:",
        "    en_doc = AuthorityDocument(source='ecourts-sc', adapter_name='bugs8-e2e', court_name='Supreme Court of India', forum_level=MatterForumLevel.SUPREME_COURT, document_type=AuthorityDocumentType.JUDGMENT, title=f'State vs Rajesh Verma Cheque Dishonour {suffix}', case_reference='CRL.A. 138/2024', neutral_citation='2024 INSC 138', decision_date=date(2024, 6, 15), canonical_key=f'b8-en-{suffix}', source_reference=f'2024_6_138_EN_{suffix}.pdf', summary='Supreme Court ruling on Section 138 Negotiable Instruments Act cheque dishonour and bail.', document_text=en_body, parties_json=json.dumps(['State', 'Rajesh Verma']), sections_cited_json=json.dumps(['Section 138 Negotiable Instruments Act']), extracted_char_count=len(en_body), language='en')",
        "    en_doc.chunks = [AuthorityDocumentChunk(chunk_index=0, content=en_body[:2000], token_count=200)]",
        "    hin_doc = AuthorityDocument(source='ecourts-sc', adapter_name='bugs8-e2e', court_name='Supreme Court of India', forum_level=MatterForumLevel.SUPREME_COURT, document_type=AuthorityDocumentType.JUDGMENT, title=f'रमेश कुमार बनाम भारत संघ ({suffix})', case_reference='CRL.A. 138/2024', neutral_citation='2024 INSC 138', decision_date=date(2024, 6, 15), canonical_key=f'b8-hin-{suffix}', source_reference=f'2024_6_138_HIN_{suffix}.pdf', summary='परक्राम्य लिखत अधिनियम की धारा 138 के अंतर्गत चेक बाउंस एवं जमानत पर निर्णय।', document_text=hin_body, parties_json=json.dumps(['रमेश कुमार', 'भारत संघ']), sections_cited_json=json.dumps(['Section 138 Negotiable Instruments Act']), extracted_char_count=len(hin_body), language='hin')",
        "    hin_doc.chunks = [AuthorityDocumentChunk(chunk_index=0, content=hin_body[:2000], token_count=200)]",
        "    session.add_all([en_doc, hin_doc])",
        "    session.commit()",
        "    rebuild_private_index(session, company_id=os.environ['CASEOPS_E2E_COMPANY_ID'], activate=True)",
        "    print(json.dumps({'en_id': en_doc.id, 'hin_id': hin_doc.id}))",
      ].join("\n");
      const out = await runBugs8LocalFixture(cfg, seedScript, {
        CASEOPS_E2E_COMPANY_ID: actor.company.id,
        CASEOPS_E2E_COMPANY_SLUG: actor.company.slug,
      });
      seededAuthorities = /** @type {{ en_id: string; hin_id: string }} */ (
        JSON.parse(out.split(/\r?\n/).pop() || "{}")
      );
    }

    await page.setViewportSize({ width: 1440, height: 900 });
    await signInThroughUi(page, cfg);

    // --- AISH-10 & AISH-02: English search returns promptly (< 15s) with DD-MM-YYYY dates ---
    await page.goto(`${cfg.webBase}/app/research`);
    await page.getByTestId("research-tool-search").click();

    await page.getByTestId("research-query-input").fill("Section 138 Negotiable Instruments Act cheque dishonour");
    const enStart = Date.now();
    const enSearchPromise = page.waitForResponse(
      (r) => new URL(r.url()).pathname === "/api/authorities/search" && r.request().method() === "POST",
      { timeout: 15_000 },
    );
    await page.getByTestId("research-query-submit").click();
    const enResp = await enSearchPromise;
    const enElapsedMs = Date.now() - enStart;
    expect(enResp.status(), "English authority search must return 200").toBe(200);
    expect(enElapsedMs, `English authority search exceeded 15s budget (${enElapsedMs}ms)`).toBeLessThan(15_000);

    const enPayload = /** @type {{ results?: Array<{ authority_document_id: string; decision_date?: string | null }> }} */ (
      await enResp.json()
    );
    const enResults = enPayload.results || [];
    expect(enResults.length, "English search must return at least one authority").toBeGreaterThan(0);

    const firstAuthorityId = enResults[0].authority_document_id;
    await expect(page.getByTestId(`research-read-more-${firstAuthorityId}`)).toBeVisible({
      timeout: 15_000,
    });
    const researchText = (await page.locator("main").textContent()) || "";
    expect(researchText).not.toMatch(/\b20\d{2}-\d{2}-\d{2}\b/);

    // --- AISH-09: Multilingual Hindi search across all 6 modes ---
    await page.getByTestId("research-language-select").click();
    await page.getByTestId("research-language-option-hin").click();

    /** @type {Array<[string, string]>} */
    const multilingualModes = [
      ["keyword", "चेक बाउंस जमानत"],
      ["contextual", "चेक बाउंस धारा १३८ नोटिस"],
      ["exact-citation", "१३८/२०२४"],
      ["party", "रमेश कुमार"],
      ["court", "उच्चतम न्यायालय"],
      ["act-section", "धारा १३८"],
    ];

    for (const [modeTestSuffix, queryText] of multilingualModes) {
      await page.getByTestId(`research-mode-${modeTestSuffix}`).click();
      await page.getByTestId("research-query-input").fill(queryText);
      const modeSearchPromise = page.waitForResponse(
        (r) => new URL(r.url()).pathname === "/api/authorities/search" && r.request().method() === "POST",
        { timeout: 25_000 },
      );
      await page.getByTestId("research-query-submit").click();
      const modeResp = await modeSearchPromise;
      expect(modeResp.status(), `Hindi ${modeTestSuffix} search must return 200`).toBe(200);
      const modePayload = /** @type {{ results?: Array<{ authority_document_id: string }>; coverage_notice?: string | null }} */ (
        await modeResp.json()
      );
      const modeResults = modePayload.results || [];
      if (seededAuthorities) {
        expect(
          modeResults.length,
          `Local seeded Hindi ${modeTestSuffix} search must return Hindi results`,
        ).toBeGreaterThan(0);
      } else if (modeResults.length === 0) {
        // On a corpus without a match for this narrow Hindi mode query, verify clean language-aware notice and zero crash.
        await expect(
          page
            .getByTestId("research-left-out-note")
            .or(page.getByTestId("research-coverage-notice"))
            .or(page.getByText(/No matching documents|Index stale/i))
            .first(),
        ).toBeVisible({ timeout: 10_000 });
      }
      await expect(page.getByTestId("research-search-retry")).toHaveCount(0);
    }

    // --- AISH-08: Create frozen research report + Intelligent Review completes cleanly ---
    const reportRes = await request.post(`${cfg.apiBase}/api/authorities/research-reports`, {
      headers,
      data: {
        name: `Bugs8 Frozen Report ${tag}`,
        query: "Section 138 Negotiable Instruments Act cheque dishonour",
        mode: "keyword",
        result_ids: [firstAuthorityId],
        criteria: {
          forum_level: "any",
          court_name: null,
          document_type: "any",
          language: "en",
          include_short: false,
          offset: 0,
        },
      },
    });
    expect([200, 201], `Create research report failed (${await reportRes.text()})`).toContain(reportRes.status());
    const report = /** @type {{ id: string }} */ (await reportRes.json());

    let reviewTargetMatterId = matter.id;
    if (!cfg.localBootstrapped) {
      const privSearchRes = await request.post(`${cfg.apiBase}/api/private-retrieval/search`, {
        headers,
        data: { query: "matter", source_types: ["matter"], limit: 10 },
      });
      if (privSearchRes.status() === 200) {
        const privBody = /** @type {{ items?: Array<{ source_type: string; source_id: string }> }} */ (
          await privSearchRes.json()
        );
        const indexedMatter = (privBody.items || []).find((it) => it.source_type === "matter" && it.source_id);
        if (indexedMatter) {
          reviewTargetMatterId = indexedMatter.source_id;
        }
      }
    }

    const reviewCreateRes = await request.post(`${cfg.apiBase}/api/research/reviews`, {
      headers,
      data: {
        issue: `Statutory notice timeline under Section 138 NI Act ${tag}`,
        source_research_report_id: report.id,
        matter_id: reviewTargetMatterId,
        facts: [
          {
            label: "Cheque dishonour notice",
            value: "Issued within 30 days of bank return memo",
            source_ref: "Bank return memo",
          },
        ],
        document_refs: ["Bank return memo"],
        included_authority_ids: [firstAuthorityId],
      },
    });
    expect(
      reviewCreateRes.status(),
      `Create intelligent review failed (${await reviewCreateRes.text()})`,
    ).toBeLessThan(300);
    const createdReview = /** @type {{ id: string; state: string }} */ (await reviewCreateRes.json());

    await page.goto(`${cfg.webBase}/app/research/reviews?review=${encodeURIComponent(createdReview.id)}`);
    await expect(page.getByTestId("intelligent-review-create")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("intelligent-review-detail")).toBeVisible({ timeout: 20_000 });

    // Poll until review reaches terminal state; must succeed (ready/finalized/published) with zero provider_unavailable.
    await expect
      .poll(
        async () => {
          const pollRes = await request.get(`${cfg.apiBase}/api/research/reviews/${createdReview.id}`, {
            headers,
          });
          expect(pollRes.status()).toBe(200);
          const rec = /** @type {{ state: string; failure_detail?: string | null }} */ (
            await pollRes.json()
          );
          if (rec.state === "failed") {
            throw new Error(`Intelligent review failed unexpectedly: ${rec.failure_detail || "unknown"}`);
          }
          return rec.state;
        },
        { timeout: 60_000, intervals: [1000, 2000] },
      )
      .toMatch(/^(ready|finalized|published|completed)$/);

    await page.reload();
    const reviewDetail = page.getByTestId("intelligent-review-detail");
    await expect(reviewDetail).toBeVisible({ timeout: 20_000 });
    const detailText = (await reviewDetail.textContent()) || "";
    expect(detailText).not.toContain("provider_unavailable");
    expect(detailText).toMatch(/Created \d{2}-\d{2}-\d{4}/);

    // Verify retryable failure UI when a review is in failed state.
    if (cfg.localBootstrapped) {
      const markFailedScript = [
        ...LOCAL_DB_GUARD_LINES,
        "from caseops_api.db.models import Company, Recommendation",
        "from caseops_api.db.session import get_session_factory",
        "review_id = sys.argv[1]",
        "with get_session_factory()() as session:",
        "    company = session.get(Company, os.environ['CASEOPS_E2E_COMPANY_ID'])",
        "    assert company is not None and company.slug == os.environ['CASEOPS_E2E_COMPANY_SLUG'] and (company.slug.startswith('bugs8-') or company.slug == 'test-legal')",
        "    rec = session.get(Recommendation, review_id)",
        "    assert rec is not None and rec.company_id == company.id",
        "    rec.review_state = 'failed'",
        "    rec.review_progress = 100",
        "    rec.review_payload_json = json.dumps({'issue_summary': '', 'relevant_facts': [], 'applicable_provisions': [], 'authorities': [], 'factual_analogies': [], 'gaps': [], 'lawyer_checks': [], 'unresolved_contradictions': [], 'abstention_reason': None, 'failure_detail': 'Temporary AI provider timeout. Please retry.', 'progress_message': 'Failed', 'stale_warning': None, 'source_freshness_at': None, 'non_exhaustive_disclaimer': 'Decision support only.'})",
        "    session.commit()",
      ].join("\n");
      await runBugs8LocalFixture(
        cfg,
        markFailedScript,
        {
          CASEOPS_E2E_COMPANY_ID: actor.company.id,
          CASEOPS_E2E_COMPANY_SLUG: actor.company.slug,
        },
        [createdReview.id],
      );
      await page.goto(`${cfg.webBase}/app/research/reviews?review=${encodeURIComponent(createdReview.id)}`);
      await expect(page.getByTestId("intelligent-review-failure-detail")).toContainText(
        "Temporary AI provider timeout. Please retry.",
        { timeout: 15_000 },
      );
      const retryBtn = page.getByTestId("intelligent-review-retry");
      await expect(retryBtn).toBeVisible();
      const retryRespPromise = page.waitForResponse(
        (r) => new URL(r.url()).pathname === "/api/research/reviews" && r.request().method() === "POST",
      );
      await retryBtn.click();
      expect((await retryRespPromise).status()).toBeLessThan(300);
    } else {
      const historyRes = await request.get(`${cfg.apiBase}/api/research/reviews?limit=25`, {
        headers,
      });
      if (historyRes.status() === 200) {
        const historyBody = /** @type {{ reviews?: Array<{ id: string; state: string }> }} */ (
          await historyRes.json()
        );
        const failedRow = (historyBody.reviews || []).find((r) => r.state === "failed");
        if (failedRow) {
          await page.goto(
            `${cfg.webBase}/app/research/reviews?review=${encodeURIComponent(failedRow.id)}`,
          );
          await expect(page.getByTestId("intelligent-review-failure-detail")).toBeVisible({
            timeout: 15_000,
          });
          await expect(page.getByTestId("intelligent-review-retry")).toBeVisible();
        }
      }
    }
  } finally {
    await disposeMatterQuietly(request, cfg, headers, matter.id, "Cleanup Bugs (8) Case 5 fixture.");
  }
}

/**
 * Case 6: UDAY-05 Ask Workspace Sticky Composer + UDAY-06 Hearings Past Listing +
 * UDAY-08 Statutes India Code + UDAY-09 Courts Source Viewer +
 * UDAY-10 Documents Delete & documents:delete RBAC.
 * @param {PageAndRequest} fixtures
 */
async function askWorkspaceHearingsStatutesCourtsAndDocumentDelete({ page, request }) {
  const cfg = await loadConfig(request);
  const { actor, headers } = await apiAuth(request, cfg);
  const tag = runId();

  const matter = await createSyntheticMatter(request, cfg, headers, {
    title: `Bugs8 Legacy Parity Matter ${tag}`,
    matter_code: `B8LEG-${tag}`,
    practice_area: "Commercial Litigation",
    forum_level: "high_court",
    court_name: "Delhi High Court",
    status: "active",
  });

  try {
    // Upload 1 disposable document to the matter for UDAY-10 DeleteDocumentDialog check.
    const pdfBytes = Buffer.from(
      `%PDF-1.4\n1 0 obj <<>> endobj\n% Bugs8 UDAY-10 ${tag}\ntrailer <<>>\n%%EOF\n`,
      "utf-8",
    );
    const uploadRes = await request.post(`${cfg.apiBase}/api/matters/${matter.id}/attachments`, {
      headers,
      multipart: {
        file: {
          name: `bugs8-delete-check-${tag}.pdf`,
          mimeType: "application/pdf",
          buffer: pdfBytes,
        },
        document_type: "other",
        lifecycle_stage: "pleadings",
      },
    });
    expect(uploadRes.status(), `Upload disposable PDF (${await uploadRes.text()})`).toBe(200);
    const uploadedDoc = /** @type {{ id: string; original_filename?: string }} */ (
      await uploadRes.json()
    );

    // On freshly bootstrapped local tenants, seed 1 Delhi HC judgment with a bare .pdf source_reference
    // so /app/courts/delhi-hc exercises the exact UDAY-09 authority viewer link behavior.
    if (cfg.localBootstrapped) {
      const seedCourtScript = [
        ...LOCAL_DB_GUARD_LINES,
        "from datetime import date",
        "from uuid import uuid4",
        "from caseops_api.db.models import AuthorityDocument, AuthorityDocumentType, Court, MatterForumLevel",
        "from caseops_api.db.session import get_session_factory",
        "suffix = uuid4().hex[:8].upper()",
        "with get_session_factory()() as session:",
        "    if session.get(Court, 'delhi-hc') is None:",
        "        session.add(Court(id='delhi-hc', name='Delhi High Court', short_name='Delhi HC', forum_level='high_court', jurisdiction='Delhi', is_active=True))",
        "    doc = AuthorityDocument(source='ecourts-hc', adapter_name='bugs8-court-e2e', court_name='Delhi High Court', forum_level=MatterForumLevel.HIGH_COURT, document_type=AuthorityDocumentType.JUDGMENT, title=f'DELHI COMMERCIAL DISPUTE ORDER {suffix}', case_reference=f'CS(COMM) {suffix}/2026', decision_date=date(2026, 6, 15), canonical_key=f'b8-dhc-{suffix}', source_reference=f'DLHC010{suffix}_1_2026-06-15.pdf', summary='Commercial injunction order from Delhi High Court.', document_text=('IN THE HIGH COURT OF DELHI AT NEW DELHI. Commercial injunction order. ' * 60).strip(), extracted_char_count=4200, language='en')",
        "    session.add(doc)",
        "    session.commit()",
        "    print(json.dumps({'authority_id': doc.id}))",
      ].join("\n");
      await runBugs8LocalFixture(cfg, seedCourtScript, {
        CASEOPS_E2E_COMPANY_ID: actor.company.id,
        CASEOPS_E2E_COMPANY_SLUG: actor.company.slug,
      });
    }

    await page.setViewportSize({ width: 1440, height: 900 });
    await signInThroughUi(page, cfg);

    // --- UDAY-05: Ask Workspace sticky composer is visible within viewport without scrolling ---
    await page.goto(`${cfg.webBase}/app/assistant`);
    const wholeWorkspaceBtn = page.getByRole("button", { name: "Use the whole workspace" });
    const composer = page.getByTestId("assistant-composer");
    await expect(wholeWorkspaceBtn.or(composer).first()).toBeVisible({ timeout: 20_000 });
    if (await wholeWorkspaceBtn.isVisible().catch(() => false)) {
      await wholeWorkspaceBtn.click();
    }
    await expect(composer).toBeVisible({ timeout: 20_000 });
    const composerBox = await composer.boundingBox();
    const viewport = page.viewportSize();
    expect(composerBox, "assistant-composer must have a rendered bounding box").not.toBeNull();
    expect(viewport, "viewport must be set").not.toBeNull();
    if (composerBox && viewport) {
      expect(composerBox.y, "assistant-composer top must be inside viewport without scrolling").toBeGreaterThanOrEqual(-1);
      expect(
        composerBox.y + composerBox.height,
        "assistant-composer bottom must be inside viewport without scrolling",
      ).toBeLessThanOrEqual(viewport.height + 2);
    }

    // --- UDAY-06: Hearings page renders Past listing date heading at most ONCE ---
    await page.goto(`${cfg.webBase}/app/hearings`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 20_000 });
    // Wait for loading skeletons to clear.
    await page.waitForLoadState("networkidle").catch(() => undefined);
    const pastListingHeadings = page.getByRole("heading", { name: /Past listing date/i });
    const pastHeadingCount = await pastListingHeadings.count();
    expect(pastHeadingCount, "Past listing date section must appear at most once (never duplicated)").toBeLessThanOrEqual(1);

    // --- UDAY-08: Statutes page has ZERO retired India Code NIC host hrefs and uses indiacode.gov.in ---
    await page.goto(`${cfg.webBase}/app/statutes`);
    await expect(page.getByRole("heading", { level: 1, name: "Statutes", exact: true })).toBeVisible({
      timeout: 20_000,
    });
    const retiredIndiaCodeHost = ["indiacode", "nic", "in"].join(".");
    await expect(page.locator(`a[href*="${retiredIndiaCodeHost}"]`)).toHaveCount(0);
    const indiaCodeLinks = page.locator('a[href*="indiacode"]');
    const indiaCodeCount = await indiaCodeLinks.count();
    for (let i = 0; i < indiaCodeCount; i += 1) {
      const href = (await indiaCodeLinks.nth(i).getAttribute("href")) || "";
      expect(href, "India Code link must use indiacode.gov.in").toContain("indiacode.gov.in");
    }

    // --- UDAY-09: Courts Delhi High Court links route to /app/research/authorities/... (never bare .pdf) ---
    await page.goto(`${cfg.webBase}/app/courts/delhi-hc`);
    await expect(page.getByRole("heading", { name: /Delhi High Court/i })).toBeVisible({
      timeout: 20_000,
    });
    const courtBodyText = (await page.locator("main").textContent()) || "";
    expect(courtBodyText).not.toContain("Could not load court profile");
    expect(courtBodyText).not.toContain("Court not found");

    const recentAuthList = page.getByTestId("court-recent-authorities");
    if ((await recentAuthList.count()) > 0) {
      const authLinks = recentAuthList.locator("a[href]");
      const linkCount = await authLinks.count();
      expect(linkCount, "Delhi High Court recent authorities must expose clickable links").toBeGreaterThan(0);
      for (let i = 0; i < linkCount; i += 1) {
        const href = (await authLinks.nth(i).getAttribute("href")) || "";
        expect(href, "Court case link must not point to bare .pdf").not.toMatch(/\.pdf(?:$|\?)/i);
        expect(href, "Court case link must route to /app/research/authorities/...").toMatch(
          /^\/app\/research\/authorities\//,
        );
      }
    }

    // --- UDAY-10: Roles page has capability-documents:delete unchecked by default + Matter DeleteDocumentDialog ---
    await page.goto(`${cfg.webBase}/app/admin/roles`);
    const deleteCapCheckbox = page.getByTestId("capability-documents:delete");
    await expect(deleteCapCheckbox).toBeVisible({ timeout: 20_000 });
    await expect(deleteCapCheckbox).not.toBeChecked();
    const docsFieldset = page.locator("fieldset").filter({
      has: page.locator("legend", { hasText: /^Documents$/i }),
    });
    await expect(docsFieldset.getByTestId("capability-documents:delete")).toHaveCount(1);

    await page.goto(`${cfg.webBase}/app/matters/${matter.id}/documents`);
    const deleteDocBtn = page.getByTestId(`matter-attachment-delete-${uploadedDoc.id}`);
    await expect(deleteDocBtn).toBeVisible({ timeout: 20_000 });
    await deleteDocBtn.click();

    const deleteDocDialog = page.getByTestId("delete-document-dialog");
    await expect(deleteDocDialog).toBeVisible();
    await expect(deleteDocDialog.getByRole("heading", { name: "Delete document" })).toBeVisible();
    await expect(
      deleteDocDialog
        .getByTestId("delete-document-no-dependencies")
        .or(deleteDocDialog.getByTestId("delete-document-dependencies"))
        .first(),
    ).toBeVisible({ timeout: 15_000 });

    await deleteDocDialog.getByTestId("delete-document-reason").fill("Bugs8 E2E cleanup verification");
    await deleteDocDialog.getByTestId("delete-document-confirm").click();
    await expect(deleteDocDialog).toHaveCount(0);
    await expect(page.getByTestId("matter-document-deleted-status")).toBeVisible({ timeout: 15_000 });
  } finally {
    await disposeMatterQuietly(request, cfg, headers, matter.id, "Cleanup Bugs (8) Case 6 fixture.");
  }
}

module.exports = {
  draftingPrefillAndSemanticValidation,
  multilingualResearchLatencyAndIntelligentReview,
  askWorkspaceHearingsStatutesCourtsAndDocumentDelete,
};
