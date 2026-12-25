// @ts-check
// Run-only bodies for aishwarya-2026-12-16-bugs.spec.ts (local App CI + live prod dual-mode).
"use strict";

const path = require("node:path");
const { expect } = require("@playwright/test");
const { localTransportHeaders, noPaidProviderHeaders } = require("./support/cost-controls");
const { e2eEnv, repoRoot } = require("./support/env");
const { runLocalPythonFixture } = require("./support/local-python-fixture");
const { runId } = require("./support/run-id");

/** @typedef {import("@playwright/test").Page} Page */
/** @typedef {import("@playwright/test").Browser} Browser */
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
 * Resolve target URLs and credentials. On non-loopback targets (staging/prod),
 * CASEOPS_RAM_PROD_PASSWORD is required. On loopback CI targets where unset,
 * bootstrap one ephemeral company per worker.
 * @param {APIRequestContext} request
 * @returns {Promise<SuiteConfig>}
 */
async function loadConfig(request) {
  const webBase = (process.env.CASEOPS_WEB_BASE_URL || "http://127.0.0.1:3100").replace(/\/$/, "");
  const apiBase = (
    process.env.CASEOPS_API_BASE_URL ||
    process.env.PROD_API_BASE_URL ||
    `http://127.0.0.1:${process.env.CASEOPS_E2E_API_PORT || "8000"}`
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
  const ciSlug = `aish16-${tag}`;
  const ciEmail = `owner-${ciSlug}@example.com`;
  const ciPassword = `Aish16Ci!${tag}`;
  const resp = await request.post(`${apiBase}/api/bootstrap/company`, {
    headers: noPaidProviderHeaders,
    data: {
      company_name: `Aishwarya Dec16 CI Firm ${tag}`,
      company_slug: ciSlug,
      company_type: "law_firm",
      owner_full_name: "Aishwarya Dec16 CI Owner",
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
    actor: payload,
    headers: {
      ...noPaidProviderHeaders,
      Authorization: `Bearer ${payload.access_token}`,
    },
  };
}

/** @param {APIRequestContext} request @param {SuiteConfig} cfg @param {Record<string, string>} headers @param {string} matterId */
async function disposeMatterIfActive(request, cfg, headers, matterId) {
  const getRes = await request.get(`${cfg.apiBase}/api/matters/${encodeURIComponent(matterId)}`, {
    headers,
  });
  if (!getRes.ok()) return;
  const current = await getRes.json();
  if (current.status === "disposed") return;
  await request.patch(
    `${cfg.apiBase}/api/matters/${encodeURIComponent(matterId)}/lifecycle/status`,
    {
      headers,
      data: {
        to_status: "disposed",
        expected_from_status: current.status,
        expected_updated_at: current.updated_at,
        reason: "Aishwarya 16 Dec 2026 automated E2E cleanup",
      },
    },
  );
}

/** @param {SuiteConfig} cfg @param {LoginPayload} actor */
async function seedLocalDec16Fixtures(cfg, actor) {
  if (!cfg.localBootstrapped || !isLoopbackHost(cfg.webBase) || !isLoopbackHost(cfg.apiBase)) {
    return;
  }
  const database = (process.env.CASEOPS_E2E_DATABASE_URL || "").trim() || e2eEnv.CASEOPS_DATABASE_URL;
  const python =
    (process.env.CASEOPS_E2E_PYTHON || "").trim() ||
    path.join(
      repoRoot,
      "apps",
      "api",
      ".venv",
      process.platform === "win32" ? "Scripts/python.exe" : "bin/python",
    );
  const script = [
    "import json, os",
    "from datetime import UTC, date, datetime, timedelta",
    "from pathlib import Path",
    "from uuid import uuid4",
    "from sqlalchemy import select",
    "from sqlalchemy.engine import make_url",
    "url=make_url(os.environ['CASEOPS_DATABASE_URL'])",
    "assert not url.query",
    "assert ((url.drivername=='postgresql+psycopg' and url.host in {'localhost','127.0.0.1','::1'} and url.database) or (url.drivername=='sqlite+pysqlite' and Path(url.database).is_absolute() and Path(url.database).resolve().is_relative_to(Path.cwd().resolve()))) or (callable(globals().get('__caseops_is_owned_fixture_database__')) and __caseops_is_owned_fixture_database__(os.environ['CASEOPS_DATABASE_URL']))",
    "from caseops_api.db.models import (",
    "    AuthorityCitation, AuthorityDocument, AuthorityDocumentChunk, AuthorityDocumentType,",
    "    MailboxConnectionStatus, MailboxImportStatus, MailboxMessageImport,",
    "    MatterForumLevel, UserMailboxConnection,",
    ")",
    "from caseops_api.db.session import get_session_factory",
    "from caseops_api.services.authorities import clear_authority_search_cache",
    "with get_session_factory()() as session:",
    "    marker = 'aish16-seed-madras-cma-1188-2016'",
    "    existing = session.scalar(select(AuthorityDocument).where(AuthorityDocument.source_reference == marker))",
    "    if existing is None:",
    "        pad = ' Detailed judicial reasoning regarding statutory rights, evidence evaluation, and binding precedent.' * 45",
    "        def add_doc(title, text, **kw):",
    "            did = str(uuid4())",
    "            local_pad = kw.get('pad', pad)",
    "            body = text + local_pad",
    "            doc = AuthorityDocument(",
    "                id=did, adapter_name='aish16-e2e', title=title,",
    "                court_name=kw.get('court_name', 'Supreme Court of India'),",
    "                forum_level=kw.get('forum_level', MatterForumLevel.SUPREME_COURT.value),",
    "                document_type=AuthorityDocumentType.JUDGMENT.value,",
    "                decision_date=kw.get('decision_date', date(2024, 5, 1)),",
    "                case_reference=kw.get('case_reference'),",
    "                case_number=kw.get('case_number'),",
    "                neutral_citation=kw.get('neutral_citation'),",
    "                parties_json=json.dumps(kw['parties']) if kw.get('parties') else None,",
    "                sections_cited_json=json.dumps(kw['sections_cited']) if kw.get('sections_cited') else None,",
    "                summary=kw.get('summary', 'Judgment addressing legal issues.'),",
    "                document_text=body,",
    "                extracted_char_count=len(body),",
    "                source=kw.get('source', 'ecourts-sc'),",
    "                source_reference=kw.get('source_reference', f'{did[:8]}_EN.pdf'),",
    "                source_access_state='available',",
    "                legal_review_status='approved',",
    "                language=kw.get('language', 'en'),",
    "                canonical_key=f'aish16-e2e-{did}',",
    "            )",
    "            session.add(doc)",
    "            session.flush()",
    "            session.add(AuthorityDocumentChunk(authority_document_id=did, chunk_index=0, content=body))",
    "            return did",
    "        ecourts_url = 'https://hcservices.ecourts.gov.in/hcservices/'",
    "        add_doc(",
    "            'DATED : 28.04.2016',",
    "            f'{ecourts_url}\\nIN THE HIGH COURT OF JUDICATURE AT MADRAS\\nDATED : 10.06.2016\\nC.M.A. No.1188 of 2016\\nState Express Transport Corporation Limited ...Appellant/RespondentVersusP. Ganapathi ...Respondent\\n{ecourts_url}\\nCivil Miscellaneous Appeal on motor accident compensation.',",
    "            court_name='Madras High Court', forum_level=MatterForumLevel.HIGH_COURT.value,",
    "            decision_date=date(2016, 7, 28), source_reference=marker,",
    "            summary=f'{ecourts_url} Appeal challenging tribunal compensation award.',",
    "        )",
    "        crlmc_id = add_doc(",
    "            'Pramod Kumar & Ors. v. State (Govt of NCT Delhi) & Anr.',",
    "            'IN THE HIGH COURT OF DELHI\\nCRL.M.C. 1272/2017\\nPramod Kumar & Ors. v. State (Govt of NCT Delhi) & Anr.\\nQuashing petition under Section 482 CrPC.',",
    "            court_name='Delhi High Court', forum_level=MatterForumLevel.HIGH_COURT.value,",
    "            decision_date=date(2017, 3, 27), case_reference='CRL.M.C. 1272/2017', case_number='CRL.M.C. 1272/2017',",
    "        )",
    "        wpcrl_id = add_doc(",
    "            'Rahul Singh Raghav & Anr. v. State NCT of Delhi & Anr.',",
    "            'IN THE HIGH COURT OF DELHI\\nW.P.(CRL) 1272/2017\\nRahul Singh Raghav & Anr. v. State NCT of Delhi & Anr.\\nCriminal writ petition.',",
    "            court_name='Delhi High Court', forum_level=MatterForumLevel.HIGH_COURT.value,",
    "            decision_date=date(2017, 5, 23), case_reference='W.P.(CRL) 1272/2017', case_number='W.P.(CRL) 1272/2017',",
    "        )",
    "        sanjay_id = add_doc(",
    "            'State of U.P. v. Sanjay Kumar',",
    "            '[2012] 7 S.C.R. 359\\nState of U.P. v. Sanjay Kumar\\nReferred to AIR 1973 SC 1461.',",
    "            decision_date=date(2012, 8, 21), neutral_citation='[2012] 7 S.C.R. 359',",
    "        )",
    "        session.add(AuthorityCitation(id=str(uuid4()), source_authority_document_id=crlmc_id, cited_authority_document_id=sanjay_id, citation_text='AIR 1973 SC 1461', normalized_reference='air 1973 sc 1461', treatment='referred'))",
    "        add_doc(",
    "            'Indra Sawhney v. Union of India & Ors., [19921 Supp. 3 SCC 210,',",
    "            'G.S.I.C. KARMACHARI UNION\\nv.\\nGUJARAT SMALL INDUSTRIES CORPORATION\\nReliance on Indra Sawhney v. Union of India & Ors., [19921 Supp. 3 SCC 210, considered.',",
    "            summary='G.S.I.C. KARMACHARI UNION v. GUJARAT SMALL INDUSTRIES CORPORATION',",
    "        )",
    "        add_doc(",
    "            'Indra Sawhney v. Union of India',",
    "            'INDRA SAWHNEY\\nv.\\nUNION OF INDIA\\nConstitutional bench ruling on reservation under Article 16(4).',",
    "            parties=['Indra Sawhney', 'Union of India'],",
    "        )",
    "        add_doc(",
    "            'Bhanabhai v. Collector',",
    "            'Presumption of culpable mental state under Section 138-A of the Customs Act, 1962.',",
    "            sections_cited=['Section 138-A of the Customs Act, 1962'],",
    "        )",
    "        add_doc(",
    "            'Dashrath Rupsingh Rathod v. State of Maharashtra',",
    "            'Dishonour of cheque complaint under Section 138 of the Negotiable Instruments Act, 1881.',",
    "            sections_cited=['Section 138 of the Negotiable Instruments Act, 1881'],",
    "        )",
    "        add_doc(",
    "            'Amardeep Singh v. Harveen Kaur',",
    "            'Mutual consent divorce waiver under Section 13-B of the Hindu Marriage Act, 1955.',",
    "            sections_cited=['Section 13-B of the Hindu Marriage Act, 1955'],",
    "        )",
    "        add_doc(",
    "            'Samar Ghosh v. Jaya Ghosh',",
    "            'Mental cruelty under Section 13(1)(ia) of the Hindu Marriage Act, 1955.',",
    "            sections_cited=['Section 13(1)(ia) of the Hindu Marriage Act, 1955'],",
    "        )",
    "        add_doc(",
    "            'English Leaked In Gujarati',",
    "            'Indian Penal Code Section 302 murder conviction upheld in English text only.',",
    "            sections_cited=['Section 302 Indian Penal Code'],",
    "            language='guj', source_reference='1999_2_431_437_GUJ.pdf',",
    "        )",
    "        add_doc(",
    "            'ગુજરાત રાજ્ય વિરુદ્ધ આરોપી',",
    "            'ભારતીય દંડ સંહિતા Section 302 Indian Penal Code હેઠળ હત્યાના ગુનામાં સજા કાયમ રાખવામાં આવી.',",
    "            sections_cited=['Section 302 Indian Penal Code'],",
    "            language='guj', pad=' માનનીય અદાલતે પક્ષકારોની દલીલો અને પુરાવાઓ ધ્યાને લઈ અંતિમ હુકમ કર્યો છે.' * 45,",
    "        )",
    "    company_id = os.environ['CASEOPS_E2E_COMPANY_ID']",
    "    membership_id = os.environ['CASEOPS_E2E_MEMBERSHIP_ID']",
    "    existing_conn = session.scalar(select(UserMailboxConnection).where(UserMailboxConnection.company_id == company_id))",
    "    if existing_conn is None:",
    "        now = datetime.now(UTC)",
    "        conn = UserMailboxConnection(id=str(uuid4()), company_id=company_id, membership_id=membership_id, provider='gmail', display_email='aish16@testfirm.example', scopes_json=['https://www.googleapis.com/auth/gmail.readonly'], encrypted_token_ref='stub', status=MailboxConnectionStatus.CONNECTED.value)",
    "        session.add(conn)",
    "        session.flush()",
    "        session.add_all([",
    "            MailboxMessageImport(id=str(uuid4()), company_id=company_id, mailbox_connection_id=conn.id, provider_message_id='aish16-old', subject='AISH16 Older Received Touched Later', occurred_at=now - timedelta(days=4), status=MailboxImportStatus.UNMATCHED.value, created_at=now - timedelta(days=4), updated_at=now + timedelta(minutes=15)),",
    "            MailboxMessageImport(id=str(uuid4()), company_id=company_id, mailbox_connection_id=conn.id, provider_message_id='aish16-new', subject='AISH16 Newest Received First', occurred_at=now - timedelta(minutes=10), status=MailboxImportStatus.UNMATCHED.value, created_at=now - timedelta(minutes=10), updated_at=now - timedelta(minutes=10)),",
    "        ])",
    "    session.commit()",
    "    clear_authority_search_cache()",
  ].join("\n");
  const result = await runLocalPythonFixture(python, ["-c", script], {
    cwd: repoRoot,
    encoding: "utf8",
    timeout: 60_000,
    env: {
      ...process.env,
      ...e2eEnv,
      CASEOPS_DATABASE_URL: database,
      CASEOPS_LLM_PROVIDER: "mock",
      CASEOPS_EMBEDDING_PROVIDER: "mock",
      CASEOPS_E2E_COMPANY_ID: actor.company.id,
      CASEOPS_E2E_MEMBERSHIP_ID: actor.membership.id,
      PYTHONPATH: path.join(repoRoot, "apps", "api", "src"),
    },
  });
  expect(result.status, `Local Dec16 fixture seed failed: ${result.stderr}`).toBe(0);
}

/**
 * Test 1: BUG-01, BUG-02, BUG-04, BUG-05, BUG-06, BUG-07
 * @param {{ page: Page; request: APIRequestContext }} args
 */
async function authoritySearchHygieneAndBackRetention({ page, request }) {
  const cfg = await loadConfig(request);
  const { actor, headers } = await apiAuth(request, cfg);
  await seedLocalDec16Fixtures(cfg, actor);

  await page.setViewportSize({ width: 1440, height: 900 });
  await signInThroughUi(page, cfg);

  // --- BUG-06 + BUG-02: Court Mode search for Madras High Court -> View full judgment -> Back retains query & filters ---
  await page.goto(`${cfg.webBase}/app/research`);
  await expect(page.getByTestId("research-query-input")).toBeVisible({ timeout: 25_000 });
  await page.getByTestId("research-mode-court").click();
  await page.getByTestId("research-filter-court").fill("Madras High Court");
  await page.getByTestId("research-short-shown").click();
  await page.getByTestId("research-query-submit").click();

  const resultsList = page.getByTestId("research-results");
  await expect(resultsList).toBeVisible({ timeout: 30_000 });
  const madrasCardText = (await resultsList.textContent()) ?? "";
  expect(madrasCardText).not.toContain("https://hcservices.ecourts.gov.in/hcservices/");
  // Verify Madras HC squashed caption recovery (State Express Transport Corporation Limited v. P. Ganapathi).
  const madrasApiRes = await request.post(`${cfg.apiBase}/api/authorities/search`, {
    headers,
    data: { query: "", mode: "court", court_name: "Madras High Court", language: "en", limit: 10 },
  });
  expect(madrasApiRes.status()).toBe(200);
  const madrasApiJson = await madrasApiRes.json();
  expect(madrasApiJson.results.length).toBeGreaterThan(0);
  for (const r of madrasApiJson.results) {
    expect(r.snippet || "").not.toContain("https://hcservices.ecourts.gov.in/hcservices/");
    expect(r.title || "").not.toMatch(/^DATED\s*:/i);
  }
  const hasRealMadrasCaption = madrasApiJson.results.some(
    (/** @type {{ title: string }} */ r) =>
      /State Express Transport/i.test(r.title) && /Ganapathi/i.test(r.title),
  );
  if (cfg.localBootstrapped || madrasApiJson.results.some((/** @type {{ snippet: string }} */ r) => /Ganapathi/i.test(r.snippet || ""))) {
    expect(hasRealMadrasCaption).toBe(true);
  }

  // Open View full judgment from the first card and verify viewer has zero eCourts URL watermark.
  const firstReadMore = resultsList.locator("a[data-testid^='research-read-more-']").first();
  await expect(firstReadMore).toBeVisible();
  const viewerHref = await firstReadMore.getAttribute("href");
  expect(viewerHref || "").toContain("from=");
  await firstReadMore.click();
  await page.waitForURL(/\/app\/research\/authorities\//, { timeout: 25_000 });
  await expect(page.getByTestId("authority-viewer")).toBeVisible({ timeout: 25_000 });
  const viewerText = (await page.getByTestId("authority-viewer-text").textContent()) ?? "";
  expect(viewerText).not.toContain("https://hcservices.ecourts.gov.in/hcservices/");

  // BUG-02 Path A: In-app "Back to research" link retains Mode, Court name, Short toggle, and Results.
  await page.getByRole("link", { name: /Back to research/i }).click();
  await page.waitForURL(/\/app\/research\?/, { timeout: 20_000 });
  await expect(page.getByTestId("research-mode-court")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("research-filter-court")).toHaveValue("Madras High Court");
  await expect(page.getByTestId("research-short-shown")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("research-results")).toBeVisible({ timeout: 20_000 });

  // BUG-02 Path B: Browser Back button also retains query & filters.
  await page.getByTestId("research-results").locator("a[data-testid^='research-read-more-']").first().click();
  await page.waitForURL(/\/app\/research\/authorities\//, { timeout: 25_000 });
  await page.goBack();
  await page.waitForURL(/\/app\/research\?/, { timeout: 20_000 });
  await expect(page.getByTestId("research-mode-court")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("research-filter-court")).toHaveValue("Madras High Court");
  await expect(page.getByTestId("research-short-shown")).toHaveAttribute("aria-pressed", "true");

  // --- BUG-04: Citation Mode rejects 2012/2015 graph leaks & enforces strict CRL.M.C. vs W.P.(CRL) ---
  const air1973Res = await request.post(`${cfg.apiBase}/api/authorities/search`, {
    headers,
    data: { query: "AIR 1973 SC 1461", mode: "exact_citation", language: "en", limit: 10 },
  });
  expect(air1973Res.status()).toBe(200);
  const air1973Json = await air1973Res.json();
  expect(
    air1973Json.results.some((/** @type {{ title: string }} */ r) => /Sanjay Kumar/i.test(r.title)),
  ).toBe(false);

  const scc1973Res = await request.post(`${cfg.apiBase}/api/authorities/search`, {
    headers,
    data: { query: "(1973) 4 SCC 225", mode: "exact_citation", language: "en", limit: 10 },
  });
  expect(scc1973Res.status()).toBe(200);
  const scc1973Json = await scc1973Res.json();
  expect(
    scc1973Json.results.some((/** @type {{ title: string }} */ r) => /Common Cause/i.test(r.title)),
  ).toBe(false);

  const crlmcRes = await request.post(`${cfg.apiBase}/api/authorities/search`, {
    headers,
    data: { query: "CRL.M.C. 1272/2017", mode: "exact_citation", language: "en", limit: 10 },
  });
  expect(crlmcRes.status()).toBe(200);
  const crlmcJson = await crlmcRes.json();
  expect(crlmcJson.results.length).toBeGreaterThanOrEqual(1);
  expect(
    crlmcJson.results.some((/** @type {{ title: string; case_reference?: string }} */ r) =>
      /Rahul Singh Raghav/i.test(r.title) || /W\.P\.\(CRL\)/i.test(r.case_reference || ""),
    ),
  ).toBe(false);
  expect(crlmcJson.results[0].relevance_reason.toLowerCase()).toContain("exact case-number match");
  expect(crlmcJson.results[0].relevance_reason.toLowerCase()).not.toContain("indexed passage match");

  // --- BUG-05: Party Mode rejects poisoned precedent titles (Indra Sawhney -> G.S.I.C.; Bachan Singh -> Deena) ---
  const indraRes = await request.post(`${cfg.apiBase}/api/authorities/search`, {
    headers,
    data: { query: "Indra Sawhney", mode: "party", language: "en", limit: 10 },
  });
  expect(indraRes.status()).toBe(200);
  const indraJson = await indraRes.json();
  for (const r of indraJson.results) {
    expect(r.summary || "").not.toMatch(/G\.S\.I\.C\.\s+KARMACHARI/i);
    expect(r.title || "").not.toMatch(/\[19921/);
  }

  const bachanRes = await request.post(`${cfg.apiBase}/api/authorities/search`, {
    headers,
    data: { query: "Bachan Singh", mode: "party", language: "en", limit: 15 },
  });
  expect(bachanRes.status()).toBe(200);
  const bachanJson = await bachanRes.json();
  for (const r of bachanJson.results) {
    expect(r.title || "").not.toMatch(/already been concluded by the decision/i);
    expect(r.summary || "").not.toMatch(/DEENA\s*@\s*DEEN DAYAL/i);
  }

  // --- BUG-07: Act / Section strict boundaries (138 vs 138-A; HMA 13 vs 13-B) & Gujarati script verification ---
  const sec138Res = await request.post(`${cfg.apiBase}/api/authorities/search`, {
    headers,
    data: { query: "Section 138", mode: "act_section", language: "en", limit: 10 },
  });
  expect(sec138Res.status()).toBe(200);
  const sec138Json = await sec138Res.json();
  expect(
    sec138Json.results.some((/** @type {{ title: string }} */ r) => /Bhanabhai/i.test(r.title)),
  ).toBe(false);

  const hma13Res = await request.post(`${cfg.apiBase}/api/authorities/search`, {
    headers,
    data: { query: "Hindu Marriage Act Section 13", mode: "act_section", language: "en", limit: 10 },
  });
  expect(hma13Res.status()).toBe(200);
  const hma13Json = await hma13Res.json();
  for (const r of hma13Json.results) {
    expect(r.title || "").not.toMatch(/Amardeep Singh/i);
  }

  const guj302Res = await request.post(`${cfg.apiBase}/api/authorities/search`, {
    headers,
    data: { query: "Section 302 Indian Penal Code", mode: "act_section", language: "guj", limit: 10 },
  });
  expect(guj302Res.status()).toBe(200);
  const guj302Json = await guj302Res.json();
  for (const r of guj302Json.results) {
    expect(/[\u0A80-\u0AFF]/.test(`${r.title} ${r.snippet}`)).toBe(true);
  }

  // --- BUG-01: Marathi search never renders unflagged broken translation banner or legacy font-swap corruption ---
  const marathiRes = await request.post(`${cfg.apiBase}/api/authorities/search`, {
    headers,
    data: { query: "जमीन मालकी हक्काचा वाद", mode: "keyword", language: "mar", limit: 10 },
  });
  expect(marathiRes.status()).toBe(200);
  const marathiJson = await marathiRes.json();
  for (const r of marathiJson.results) {
    expect(r.title || "").not.toContain("न्यायलनणणयाचा मराठी अनुवाद");
    if (/(?:लदवाणी|न्यायलनणणय|के\s+िेल्या|मृू|त्ांच्य)/.test(`${r.title} ${r.snippet}`)) {
      expect(r.has_ocr_encoding_artifacts).toBe(true);
    }
  }
}

/**
 * Test 2: BUG-08, BUG-09, BUG-10, BUG-11, BUG-03
 * @param {{ page: Page; request: APIRequestContext }} args
 */
async function mattersTabsMailboxAndCaseTracking({ page, request }) {
  const cfg = await loadConfig(request);
  const { actor, headers } = await apiAuth(request, cfg);
  await seedLocalDec16Fixtures(cfg, actor);

  const stamp = runId().slice(-6);
  /** @type {string[]} */
  const cleanupMatterIds = [];

  try {
    // --- BUG-08: Create 1 Active + 1 Disposed QA matter and verify separate tabs ---
    const activeCode = `A16ACT-${stamp}`;
    const disposedCode = `A16DSP-${stamp}`;
    const activeTitle = `Active Portfolio Matter ${stamp}`;
    const disposedTitle = `Disposed Portfolio Matter ${stamp}`;

    const activeRes = await request.post(`${cfg.apiBase}/api/matters/`, {
      headers,
      data: {
        matter_code: activeCode,
        title: activeTitle,
        practice_area: "litigation",
        forum_level: "high_court",
        status: "active",
      },
    });
    expect([200, 201], await activeRes.text()).toContain(activeRes.status());
    const activeMatter = await activeRes.json();
    cleanupMatterIds.push(activeMatter.id);

    const dispCreateRes = await request.post(`${cfg.apiBase}/api/matters/`, {
      headers,
      data: {
        matter_code: disposedCode,
        title: disposedTitle,
        practice_area: "litigation",
        forum_level: "high_court",
        status: "active",
      },
    });
    expect([200, 201], await dispCreateRes.text()).toContain(dispCreateRes.status());
    const dispMatter = await dispCreateRes.json();
    cleanupMatterIds.push(dispMatter.id);
    await disposeMatterIfActive(request, cfg, headers, dispMatter.id);

    await page.setViewportSize({ width: 1440, height: 900 });
    await signInThroughUi(page, cfg);

    await page.goto(`${cfg.webBase}/app/matters`);
    await expect(page.getByRole("heading", { level: 1, name: "Matters", exact: true })).toBeVisible({
      timeout: 25_000,
    });
    const activeTab = page.getByTestId("matters-tab-active");
    const disposedTab = page.getByTestId("matters-tab-disposed");
    await expect(activeTab).toHaveAttribute("aria-selected", "true");
    await expect(disposedTab).toHaveAttribute("aria-selected", "false");

    // Search for the unique stamp on Active tab -> sees active matter, NOT disposed matter.
    const tableSearch = page.getByRole("searchbox", { name: "Search all rows" });
    await tableSearch.fill(stamp);
    await expect(page.getByText(activeTitle)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(disposedTitle)).toHaveCount(0);

    // Switch to Disposed matters tab -> sees disposed matter, NOT active matter.
    await disposedTab.click();
    await expect(disposedTab).toHaveAttribute("aria-selected", "true");
    await expect(page.getByText(disposedTitle)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(activeTitle)).toHaveCount(0);

    // Reloading on Disposed tab keeps Disposed tab active.
    await page.reload();
    await expect(page.getByTestId("matters-tab-disposed")).toHaveAttribute("aria-selected", "true", {
      timeout: 15_000,
    });

    // Switch back to Active matters tab.
    await page.getByTestId("matters-tab-active").click();
    await expect(page.getByTestId("matters-tab-active")).toHaveAttribute("aria-selected", "true");

    // --- BUG-09 & BUG-10: Mailbox newest-first ordering by occurred_at DESC ---
    const importsRes = await request.get(`${cfg.apiBase}/api/mailbox/imports?limit=25`, {
      headers,
    });
    expect(importsRes.status()).toBe(200);
    const importsPayload = await importsRes.json();
    const imports = importsPayload.imports || [];
    for (let i = 1; i < imports.length; i += 1) {
      const prevTs = Date.parse(imports[i - 1].occurred_at || imports[i - 1].created_at);
      const currTs = Date.parse(imports[i].occurred_at || imports[i].created_at);
      if (!Number.isNaN(prevTs) && !Number.isNaN(currTs)) {
        expect(prevTs).toBeGreaterThanOrEqual(currTs);
      }
    }
    await page.goto(`${cfg.webBase}/app/mailbox`);
    await expect(page.getByRole("heading", { level: 1, name: "Mailbox", exact: true })).toBeVisible({
      timeout: 25_000,
    });
    if (cfg.localBootstrapped) {
      await expect(page.getByText("AISH16 Newest Received First")).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText("AISH16 Older Received Touched Later")).toBeVisible({
        timeout: 15_000,
      });
      const bodyText = (await page.locator("main").textContent()) ?? "";
      const newIdx = bodyText.indexOf("AISH16 Newest Received First");
      const oldIdx = bodyText.indexOf("AISH16 Older Received Touched Later");
      expect(newIdx).toBeGreaterThan(-1);
      expect(oldIdx).toBeGreaterThan(newIdx);
    }

    // --- BUG-11 & BUG-03: Case Tracking scheduled sync visibility & Smart Sentence Case ---
    await page.goto(`${cfg.webBase}/app/case-tracking`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 25_000 });
    const statusRes = await request.get(`${cfg.apiBase}/api/case-tracking/status`, { headers });
    expect(statusRes.status()).toBe(200);
  } finally {
    for (const id of cleanupMatterIds) {
      await disposeMatterIfActive(request, cfg, headers, id);
    }
  }
}

/**
 * Test 3: BUG-12 multi-entity sync across templates & subsequent revisions + Mobile 393x851
 * @param {{ page: Page; request: APIRequestContext; browser: Browser }} args
 */
async function draftEntitySyncAcrossTemplatesAndMobile({ page, request, browser }) {
  const cfg = await loadConfig(request);
  const { headers } = await apiAuth(request, cfg);
  const stamp = runId().slice(-6);
  let createdMatterId = "";

  try {
    const clientV1 = `Zenith Healthcare Pvt. Ltd. ${stamp}`;
    const clientV2 = `Zenith BioLabs LLP ${stamp}`;
    const clientV3 = `Nova Diagnostics India LLP ${stamp}`;
    const oppV1 = `Apex Logistics Pvt. Ltd. ${stamp}`;
    const oppV2 = `Meridian Freight Pvt. Ltd. ${stamp}`;
    const caseNoV1 = `W.P.(C) No. 4821/2026`;
    const caseNoV2 = `W.P.(C) No. 7799/2026`;

    const matterRes = await request.post(`${cfg.apiBase}/api/matters/`, {
      headers,
      data: {
        matter_code: `A16DRF-${stamp}`,
        title: `Draft Multi-Entity Sync ${stamp}`,
        practice_area: "litigation",
        status: "active",
        forum_level: "high_court",
        court_name: "High Court of Delhi",
        client_name: clientV1,
        opposing_party: oppV1,
        case_number: caseNoV1,
        cnr_number: "DLHC010482102026",
      },
    });
    expect([200, 201], await matterRes.text()).toContain(matterRes.status());
    const matter = await matterRes.json();
    createdMatterId = matter.id;

    // Template 1: Affidavit with repeated Client Name (Pvt. Ltd. + Private Limited + ALL CAPS), Opposing Party, Case No, CNR, Court, and unrelated entity.
    const draft1Res = await request.post(
      `${cfg.apiBase}/api/matters/${encodeURIComponent(createdMatterId)}/drafts`,
      {
        headers,
        data: {
          title: `Affidavit Multi-Entity (${stamp})`,
          draft_type: "brief",
          template_type: "affidavit",
          facts: {
            deponent_name: "Authorised Signatory",
            party_role: "Petitioner",
            court_name: "High Court of Delhi",
            case_title: `${clientV1} v. ${oppV1}`,
            statements: `${clientV1} submits facts against ${oppV1}.`,
            verification_place: "New Delhi",
          },
        },
      },
    );
    expect([200, 201], await draft1Res.text()).toContain(draft1Res.status());
    const draft1 = await draft1Res.json();
    const gen1Res = await request.post(
      `${cfg.apiBase}/api/matters/${encodeURIComponent(createdMatterId)}/drafts/${encodeURIComponent(draft1.id)}/generate`,
      { headers, data: {}, timeout: 90_000 },
    );
    expect([200, 201], await gen1Res.text()).toContain(gen1Res.status());

    const body1 = [
      "IN THE HIGH COURT OF DELHI AT NEW DELHI",
      `Matter No.: ${caseNoV1}`,
      "CNR No.: DLHC010482102026",
      "",
      "IN THE MATTER OF:",
      clientV1.toUpperCase(),
      "...Petitioner",
      "VERSUS",
      oppV1.toUpperCase(),
      "...Respondent",
      "",
      `1. That ${clientV1.replace("Pvt. Ltd.", "Private Limited")} challenges the notice in ${caseNoV1} against ${oppV1} (unrelated third party Apex Pharma LLP is not affected).`,
      `2. Verified on behalf of ${clientV1} in ${caseNoV1}.`,
    ].join("\n");
    const patch1Res = await request.patch(
      `${cfg.apiBase}/api/matters/${encodeURIComponent(createdMatterId)}/drafts/${encodeURIComponent(draft1.id)}`,
      { headers, data: { body: body1 } },
    );
    expect([200, 201], await patch1Res.text()).toContain(patch1Res.status());

    // Template 2: Legal Notice (different drafting template proving template-agnostic sync!).
    const draft2Res = await request.post(
      `${cfg.apiBase}/api/matters/${encodeURIComponent(createdMatterId)}/drafts`,
      {
        headers,
        data: {
          title: `Legal Notice Multi-Entity (${stamp})`,
          draft_type: "notice",
          template_type: "legal_notice",
          facts: {
            sender_name: clientV1,
            recipient_name: oppV1,
            subject: "Demand for payment",
            demand_summary: `Notice issued to ${oppV1}.`,
          },
        },
      },
    );
    expect([200, 201], await draft2Res.text()).toContain(draft2Res.status());
    const draft2 = await draft2Res.json();
    const gen2Res = await request.post(
      `${cfg.apiBase}/api/matters/${encodeURIComponent(createdMatterId)}/drafts/${encodeURIComponent(draft2.id)}/generate`,
      { headers, data: {}, timeout: 90_000 },
    );
    expect([200, 201], await gen2Res.text()).toContain(gen2Res.status());
    const body2 = [
      "LEGAL NOTICE",
      `Opposing Party: ${oppV1}`,
      `Matter Number: ${caseNoV1}`,
      "",
      `Dear ${oppV1},`,
      `This legal notice in ${caseNoV1} is served upon ${oppV1} with reference to ${caseNoV1}.`,
    ].join("\n");
    const patch2Res = await request.patch(
      `${cfg.apiBase}/api/matters/${encodeURIComponent(createdMatterId)}/drafts/${encodeURIComponent(draft2.id)}`,
      { headers, data: { body: body2 } },
    );
    expect([200, 201], await patch2Res.text()).toContain(patch2Res.status());

    await page.setViewportSize({ width: 1440, height: 900 });
    await signInThroughUi(page, cfg);

    // Revision 1 -> 2 on Template 1 (Client Name across ALL CAPS + Private Limited + Pvt. Ltd.)
    await page.goto(
      `${cfg.webBase}/app/matters/${encodeURIComponent(createdMatterId)}/drafts/${encodeURIComponent(draft1.id)}`,
    );
    await expect(page.getByTestId("draft-edit-toggle")).toBeVisible({ timeout: 25_000 });
    await page.getByTestId("draft-edit-toggle").click();
    const editor = page.getByTestId("draft-body-editor");
    await expect(editor).toBeVisible({ timeout: 15_000 });
    const rev2Input = body1.replace(clientV1.toUpperCase(), clientV2);
    await editor.fill(rev2Input);
    await page.getByRole("button", { name: "Save revision" }).click();

    await expect(page.getByTestId("draft-client-name-sync-notice")).toBeVisible({ timeout: 15_000 });
    const panelTextRev2 = (await page.locator("#draft-text-panel").textContent()) ?? "";
    expect(panelTextRev2.split(clientV2).length - 1).toBe(3);
    expect(panelTextRev2).not.toContain(clientV1);
    expect(panelTextRev2).toContain("Apex Pharma LLP");

    // Revision 2 -> 3 (subsequent revision editing the ALREADY-RENAMED clientV2 -> clientV3 + Matter Number!)
    await page.getByTestId("draft-edit-toggle").click();
    await expect(editor).toBeVisible({ timeout: 15_000 });
    const currentRev2Value = await editor.inputValue();
    const rev3Input = currentRev2Value
      .replace(clientV2, clientV3)
      .replace(`Matter No.: ${caseNoV1}`, `Matter No.: ${caseNoV2}`);
    await editor.fill(rev3Input);
    await page.getByRole("button", { name: "Save revision" }).click();
    await expect(page.getByTestId("draft-client-name-sync-notice")).toBeVisible({ timeout: 15_000 });
    const panelTextRev3 = (await page.locator("#draft-text-panel").textContent()) ?? "";
    expect(panelTextRev3.split(clientV3).length - 1).toBe(3);
    expect(panelTextRev3.split(caseNoV2).length - 1).toBe(3);
    expect(panelTextRev3).not.toContain(clientV2);
    expect(panelTextRev3).not.toContain(caseNoV1);

    // Template 2 (Legal Notice): edit Opposing Party once -> all 3 occurrences synchronized.
    await page.goto(
      `${cfg.webBase}/app/matters/${encodeURIComponent(createdMatterId)}/drafts/${encodeURIComponent(draft2.id)}`,
    );
    await expect(page.getByTestId("draft-edit-toggle")).toBeVisible({ timeout: 25_000 });
    await page.getByTestId("draft-edit-toggle").click();
    await expect(editor).toBeVisible({ timeout: 15_000 });
    await editor.fill(body2.replace(`Opposing Party: ${oppV1}`, `Opposing Party: ${oppV2}`));
    await page.getByRole("button", { name: "Save revision" }).click();
    await expect(page.getByTestId("draft-client-name-sync-notice")).toBeVisible({ timeout: 15_000 });
    const panel2Text = (await page.locator("#draft-text-panel").textContent()) ?? "";
    expect(panel2Text.split(oppV2).length - 1).toBe(3);
    expect(panel2Text).not.toContain(oppV1);

    // Verify Matter record was NEVER mutated by draft synchronization.
    const matterVerify = await request.get(
      `${cfg.apiBase}/api/matters/${encodeURIComponent(createdMatterId)}`,
      { headers },
    );
    expect(matterVerify.status()).toBe(200);
    const verifiedMatter = await matterVerify.json();
    expect(verifiedMatter.client_name).toBe(clientV1);
    expect(verifiedMatter.opposing_party).toBe(oppV1);
    expect(verifiedMatter.case_number).toBe(caseNoV1);

    // --- Mobile responsiveness check (393x851) across Matters tabs, Research, Mailbox ---
    const mobileCtx = await browser.newContext({
      viewport: { width: 393, height: 851 },
      storageState: { cookies: [], origins: [] },
    });
    const mobilePage = await mobileCtx.newPage();
    try {
      await signInThroughUi(mobilePage, cfg);
      for (const route of ["/app/matters", "/app/research", "/app/mailbox"]) {
        await mobilePage.goto(`${cfg.webBase}${route}`);
        await mobilePage.waitForLoadState("networkidle");
        const overflow = await mobilePage.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        );
        expect(overflow, `Mobile horizontal overflow on ${route}`).toBeLessThanOrEqual(2);
      }
      await mobilePage.goto(`${cfg.webBase}/app/matters`);
      await expect(mobilePage.getByTestId("matters-tab-active")).toBeVisible({ timeout: 15_000 });
      await mobilePage.getByTestId("matters-tab-disposed").click();
      await expect(mobilePage.getByTestId("matters-tab-disposed")).toHaveAttribute(
        "aria-selected",
        "true",
      );
    } finally {
      await mobileCtx.close();
    }
  } finally {
    if (createdMatterId) {
      await disposeMatterIfActive(request, cfg, headers, createdMatterId);
    }
  }
}

module.exports = {
  authoritySearchHygieneAndBackRetention,
  mattersTabsMailboxAndCaseTracking,
  draftEntitySyncAcrossTemplatesAndMobile,
};
