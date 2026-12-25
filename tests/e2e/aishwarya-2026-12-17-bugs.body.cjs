// @ts-check
// Run-only bodies for aishwarya-2026-12-17-bugs.spec.ts (local App CI / Docker + live prod dual-mode).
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
/** @type {Set<string>} */
const preparedIpWorkspaces = new Set();

/** @param {string} rawUrl */
function isLoopbackHost(rawUrl) {
  const host = new URL(rawUrl).hostname;
  return host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
}

/**
 * Pure-JS minimal valid OOXML (.xlsx) archive generator (ZIP STORE, IEEE CRC32)
 * so Playwright tests upload genuine XLSX workbooks with zero extra npm deps.
 * @param {string[]} headers
 * @param {(string | number)[][]} rows
 * @returns {Buffer}
 */
function buildMinimalXlsx(headers, rows) {
  /** @param {string} val */
  const xmlEsc = (val) =>
    String(val)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  /** @param {number} idx */
  const colName = (idx) => {
    let n = idx + 1;
    let out = "";
    while (n > 0) {
      const rem = (n - 1) % 26;
      out = String.fromCharCode(65 + rem) + out;
      n = Math.floor((n - 1) / 26);
    }
    return out;
  };

  /** @param {number} rowNum @param {(string | number)[]} cells */
  const buildRowXml = (rowNum, cells) => {
    const inner = cells
      .map((cell, idx) => {
        const ref = `${colName(idx)}${rowNum}`;
        if (typeof cell === "number") {
          return `<c r="${ref}"><v>${cell}</v></c>`;
        }
        return `<c r="${ref}" t="inlineStr"><is><t>${xmlEsc(cell)}</t></is></c>`;
      })
      .join("");
    return `<row r="${rowNum}">${inner}</row>`;
  };

  const sheetRowsXml = [
    buildRowXml(1, headers),
    ...rows.map((r, i) => buildRowXml(i + 2, r)),
  ].join("");

  /** @type {Array<{ name: string; data: Buffer }>} */
  const entries = [
    {
      name: "[Content_Types].xml",
      data: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8"?>' +
          '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
          '<Default Extension="xml" ContentType="application/xml"/>' +
          '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
          '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
          "</Types>",
        "utf8",
      ),
    },
    {
      name: "_rels/.rels",
      data: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8"?>' +
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
          "</Relationships>",
        "utf8",
      ),
    },
    {
      name: "xl/workbook.xml",
      data: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8"?>' +
          '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
          'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
          '<sheets><sheet name="Employees" sheetId="1" r:id="rId1"/></sheets>' +
          "</workbook>",
        "utf8",
      ),
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      data: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8"?>' +
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
          "</Relationships>",
        "utf8",
      ),
    },
    {
      name: "xl/worksheets/sheet1.xml",
      data: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8"?>' +
          '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
          `<sheetData>${sheetRowsXml}</sheetData>` +
          "</worksheet>",
        "utf8",
      ),
    },
  ];

  // Standard IEEE 802.3 CRC32 table.
  const crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    crcTable[i] = c >>> 0;
  }
  /** @param {Buffer} buf */
  const crc32 = (buf) => {
    let crc = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      crc = crcTable[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  };

  /** @type {Buffer[]} */
  const localParts = [];
  /** @type {Buffer[]} */
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const crc = crc32(entry.data);
    const size = entry.data.length;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(size, 18);
    localHeader.writeUInt32LE(size, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);
    localParts.push(localHeader, nameBuf, entry.data);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(size, 20);
    centralHeader.writeUInt32LE(size, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);
    centralParts.push(centralHeader, nameBuf);

    offset += localHeader.length + nameBuf.length + size;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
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
  const ciSlug = `aish17-${tag}`;
  const ciEmail = `owner-${ciSlug}@example.com`;
  const ciPassword = `Aish17Ci!${tag}`;
  const resp = await request.post(`${apiBase}/api/bootstrap/company`, {
    headers: noPaidProviderHeaders,
    data: {
      company_name: `Aishwarya Dec17 CI Firm ${tag}`,
      company_slug: ciSlug,
      company_type: "law_firm",
      owner_full_name: "Aishwarya Dec17 CI Owner",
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
        reason: "Aishwarya 17 Dec 2026 automated E2E cleanup",
      },
    },
  );
}

/** @param {SuiteConfig} cfg @param {LoginPayload} actor */
async function seedLocalDec17Fixtures(cfg, actor) {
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
    "from datetime import date",
    "from pathlib import Path",
    "from uuid import uuid4",
    "from sqlalchemy import select",
    "from sqlalchemy.engine import make_url",
    "url=make_url(os.environ['CASEOPS_DATABASE_URL'])",
    "assert not url.query",
    "assert ((url.drivername=='postgresql+psycopg' and url.host in {'localhost','127.0.0.1','::1'} and url.database) or (url.drivername=='sqlite+pysqlite' and Path(url.database).is_absolute() and Path(url.database).resolve().is_relative_to(Path.cwd().resolve()))) or (callable(globals().get('__caseops_is_owned_fixture_database__')) and __caseops_is_owned_fixture_database__(os.environ['CASEOPS_DATABASE_URL']))",
    "from caseops_api.db.models import (",
    "    AuthorityDocument, AuthorityDocumentChunk, AuthorityDocumentType,",
    "    BillingSubscription, Company, CompanyMembership, MatterForumLevel,",
    ")",
    "from caseops_api.db.session import get_session_factory",
    "from caseops_api.services.authorities import clear_authority_search_cache",
    "with get_session_factory()() as session:",
    "    if session.scalar(select(AuthorityDocument).where(AuthorityDocument.source_reference == 'aish17-e2e-marker.pdf')) is None:",
    "        def add_doc(title, chunks, *, court='Supreme Court of India', forum=MatterForumLevel.SUPREME_COURT.value, decision_date=date(2024, 3, 18), case_number=None, case_reference=None, language='en', summary='', source_ref=None):",
    "            doc_id = str(uuid4())",
    "            chunk_list = list(chunks)",
    "            if language == 'en' and len(chunk_list[-1]) < 3200:",
    "                chunk_list[-1] = chunk_list[-1] + ('\\nThe Court considered the rival submissions, statutory provisions, and binding precedents before recording its final reasoned judgment and order on the merits of the appeal.' * 25)",
    "            body = '\\n\\n'.join(chunk_list)",
    "            session.add(AuthorityDocument(",
    "                id=doc_id, adapter_name='e2e-fixture', title=title, court_name=court, forum_level=forum,",
    "                document_type=AuthorityDocumentType.JUDGMENT.value, decision_date=decision_date,",
    "                case_number=case_number, case_reference=case_reference or case_number,",
    "                summary=summary, document_text=body, extracted_char_count=len(body),",
    "                language=language, source='ecourts-sc',",
    "                source_reference=source_ref or f'aish17-{doc_id}.pdf',",
    "                source_access_state='available', legal_review_status='approved',",
    "                canonical_key=f'aish17-e2e-{doc_id}',",
    "            ))",
    "            session.flush()",
    "            for idx, txt in enumerate(chunk_list):",
    "                session.add(AuthorityDocumentChunk(authority_document_id=doc_id, chunk_index=idx, content=txt))",
    "            return doc_id",
    "        mar_pad = ' फौजदारी गुन्हा आणि शिक्षा या प्रकरणात माननीय न्यायालयाने साक्षीपुरावे तपासले.' * 50",
    "        hin_pad = ' न्यायालय का अंतिम निर्णय और संविधान के अनुच्छेद 21 के अंतर्गत अपील का निस्तारण।' * 50",
    "        add_doc(",
    "            '(इंग्रजीत टं',",
    "            [",
    "                '(इंग्रजीमध्ये टंकलिखित केलेल्या न्यायनिर्णयाचा मराठी अनुवाद)',",
    "                'https://judgments.ecourts.gov.in/pdfsearch/sample.pdf\\nशोमा कांती सेन\\nविरुध्द\\nमहाराष्ट्र राज्य आणि इतर\\nअपीलकर्ता आशक्षेप घेतो की फेटाछ\\u0952ला आदेश बेकादेशीर होता. Wl HM van आणि HSC MUR नोंदी आढळल्या.' + mar_pad,",
    "            ],",
    "            language='mar', summary='(इंग्रजीमध्ये टंकलिखित केलेल्या न्यायनिर्णयाचा मराठी अनुवाद)',",
    "            source_ref='aish17-e2e-marker.pdf',",
    "        )",
    "        add_doc(",
    "            'प्रतिवेद्य',",
    "            [",
    "                'प्रतिवेद्य',",
    "                'सहायक आयकर आयुक्त (छूट)\\nबनाम\\nअहमदाबाद शहरी विकास प्राधिकरण\\nयह क्षेत्रीय थाषा में अचुवादित निर्णय है। Ura और We तथा fest और quis इस पाठ में हैं।' + hin_pad,",
    "            ],",
    "            language='hin', summary='प्रतिवेद्य',",
    "        )",
    "        add_doc(",
    "            'Ramesh Sharma v. State of NCT of Delhi',",
    "            ['IN THE HIGH COURT OF DELHI\\nCRL.M.C. 1272/2017\\nRamesh Sharma v. State of NCT of Delhi\\nPetition under Section 482 CrPC.'],",
    "            court='Delhi High Court', forum=MatterForumLevel.HIGH_COURT.value,",
    "            decision_date=date(2017, 11, 14), case_number='CRL.M.C. 1272/2017',",
    "        )",
    "        add_doc(",
    "            'Suresh Kumar v. Union of India',",
    "            ['IN THE HIGH COURT OF DELHI\\nW.P.(C) 1272/2017\\nSuresh Kumar v. Union of India\\nWrit petition challenging order.'],",
    "            court='Delhi High Court', forum=MatterForumLevel.HIGH_COURT.value,",
    "            decision_date=date(2017, 9, 20), case_number='W.P.(C) 1272/2017',",
    "        )",
    "        add_doc(",
    "            'Judgment — Madras High Court (2017-02-24)',",
    "            [",
    "                'Judgment — Madras High Court (2017-02-24)',",
    "                'IN THE HIGH COURT OF JUDICATURE AT MADRAS\\nDATED : 24.02.2017\\nCriminal Appeal No.393 of 2014\\nB.Sathiyaveni .. Appellant\\nVs.\\nState rep. by Inspector of Police .. Respondent\\nJudgment delivered in open court.',",
    "            ],",
    "            court='Madras High Court', forum=MatterForumLevel.HIGH_COURT.value,",
    "            decision_date=date(2017, 2, 24), case_number='Criminal Appeal No. 393 of 2014',",
    "        )",
    "    company_id = os.environ['CASEOPS_E2E_COMPANY_ID']",
    "    existing_sub = session.scalar(select(BillingSubscription).where(BillingSubscription.company_id == company_id))",
    "    if existing_sub is None:",
    "        company = session.get(Company, company_id)",
    "        owner = session.get(CompanyMembership, os.environ['CASEOPS_E2E_MEMBERSHIP_ID'])",
    "        assert company is not None and owner is not None",
    "        session.add(BillingSubscription(company_id=company.id, status='manual_active', segment='law_firm', source='aish17_e2e_local_fixture', externally_billable=False, entitlement_overrides_json={'ip_workspace': True}))",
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
  expect(result.status, `Local Dec17 fixture seed failed: ${result.stderr}`).toBe(0);
}

/**
 * Ensure IP workspace is ready and enabled on local CI tenants.
 * @param {APIRequestContext} request
 * @param {SuiteConfig} cfg
 * @param {LoginPayload} actor
 * @param {Record<string, string>} headers
 */
async function ensureIpWorkspaceReady(request, cfg, actor, headers) {
  const key = `${cfg.apiBase}:${actor.company.id}`;
  if (preparedIpWorkspaces.has(key)) return;
  const initialRes = await request.get(`${cfg.apiBase}/api/ip/readiness`, { headers });
  expect(initialRes.status(), await initialRes.text()).toBe(200);
  const readiness = await initialRes.json();
  if (!readiness.workspace_available || !readiness.manual_docketing_available) {
    if (!cfg.localBootstrapped) {
      throw new Error(`IP workspace unavailable on ${actor.company.slug}; refusing to mutate config.`);
    }
    const configured = await request.put(`${cfg.apiBase}/api/ip/workspace/configuration`, {
      headers,
      data: {
        expected_version: readiness.configuration_status?.configuration?.version ?? null,
        enabled_asset_types: ["trademark"],
        jurisdictions: ["IN"],
        offices: ["IP India"],
        timezone: "Asia/Kolkata",
        holiday_calendar_key: "aish17-e2e-calendar",
        working_day_policy: { working_weekdays: [0, 1, 2, 3, 4] },
        document_taxonomy_version: "ip-taxonomy-2026.1",
        event_catalog_version: "ip-events-v1",
        deadline_rule_versions: { IN: "2026.1" },
        notification_channels: ["in_app"],
        critical_event_policy: { escalation_after_minutes: 30 },
        escalation_owner_membership_id: actor.membership.id,
        provider_keys: [],
        provider_terms_version: null,
        accept_provider_terms: false,
      },
    });
    expect(configured.status(), await configured.text()).toBe(200);
    const configBody = await configured.json();
    const enabled = await request.post(`${cfg.apiBase}/api/ip/workspace/enable`, {
      headers,
      data: {
        expected_config_version: configBody.configuration.version,
        enabled_automations: [],
      },
    });
    expect(enabled.status(), await enabled.text()).toBe(200);
  }
  preparedIpWorkspaces.add(key);
}

/**
 * Create a manual trademark on local bootstrapped tenants.
 * @param {APIRequestContext} request
 * @param {SuiteConfig} cfg
 * @param {Record<string, string>} headers
 * @param {string} title
 * @param {string} markText
 * @param {string} applicantName
 */
async function createLocalTrademark(request, cfg, headers, title, markText, applicantName) {
  const res = await request.post(`${cfg.apiBase}/api/ip/trademark-applications/manual`, {
    headers,
    data: {
      title,
      matter_id: null,
      restricted: false,
      asset_title: markText,
      jurisdiction: "IN",
      office: "IP India",
      filing_phase: "pre_filing",
      source_pending_identifier_allocation: false,
      application_number: null,
      particulars: {
        form_key: "TM-A",
        form_version: "2026.1",
        mark_kind: "word",
        representation: { text: markText, evidence_reference: "attachment:mark-specimen-2026" },
        classes: [{ class_number: 35, specification: "Retail and organic food services" }],
        use_priority: null,
        parties: [{ role: "applicant", name: applicantName }],
        agent: null,
        filing_manifest: [
          {
            key: "representation",
            label: "Mark representation",
            required: true,
            evidence_reference: "attachment:mark-specimen-2026",
          },
        ],
      },
    },
  });
  expect(res.status(), `Manual trademark creation failed: ${await res.text()}`).toBe(201);
}

/**
 * Test 1: BUG-01, BUG-02, BUG-03
 * @param {{ page: Page; request: APIRequestContext }} args
 */
async function authorityOcrPartialCaseAndCourtCaptions({ page, request }) {
  const cfg = await loadConfig(request);
  const { actor, headers } = await apiAuth(request, cfg);
  await seedLocalDec17Fixtures(cfg, actor);

  await page.setViewportSize({ width: 1440, height: 900 });
  await signInThroughUi(page, cfg);

  // --- BUG-01: Marathi & Hindi OCR artifact flags, title hygiene, and viewer parity ---
  const marApiRes = await request.post(`${cfg.apiBase}/api/authorities/search`, {
    headers,
    data: { query: "फौजदारी गुन्हा आणि शिक्षा", mode: "contextual", language: "mar", limit: 10 },
  });
  expect(marApiRes.status()).toBe(200);
  const marApiJson = await marApiRes.json();
  expect(marApiJson.results.length).toBeGreaterThan(0);
  for (const row of marApiJson.results) {
    expect(row.title || "").not.toMatch(/^\(इंग्रजीत टं|^प्रतिवेद्य$/);
  }
  const flaggedMar = marApiJson.results.find(
    (/** @type {{ has_ocr_encoding_artifacts?: boolean }} */ r) => r.has_ocr_encoding_artifacts,
  );
  expect(flaggedMar, "Expected at least one Marathi SUVAS judgment flagged with OCR warning").toBeTruthy();

  const hinApiRes = await request.post(`${cfg.apiBase}/api/authorities/search`, {
    headers,
    data: { query: "न्यायालय का अंतिम निर्णय", mode: "contextual", language: "hin", limit: 10 },
  });
  expect(hinApiRes.status()).toBe(200);
  const hinApiJson = await hinApiRes.json();
  expect(hinApiJson.results.length).toBeGreaterThan(0);
  for (const row of hinApiJson.results) {
    expect(row.title || "").not.toMatch(/^प्रतिवेद्य$/);
  }
  const flaggedHin = hinApiJson.results.find(
    (/** @type {{ has_ocr_encoding_artifacts?: boolean }} */ r) => r.has_ocr_encoding_artifacts,
  );
  expect(flaggedHin, "Expected Hindi SUVAS judgment flagged with OCR warning").toBeTruthy();

  // Verify in browser UI: Marathi search displays OCR notice & opens clean viewer without eCourts URLs.
  await page.goto(`${cfg.webBase}/app/research`);
  await expect(page.getByTestId("research-query-input")).toBeVisible({ timeout: 25_000 });
  await page.getByTestId("research-language-select").click();
  await page.getByTestId("research-language-option-mar").click();
  await page.getByTestId("research-query-input").fill("फौजदारी गुन्हा आणि शिक्षा");
  await page.getByTestId("research-query-submit").click();
  await expect(page.getByTestId("research-results")).toBeVisible({ timeout: 30_000 });
  const marHeadings = await page
    .getByTestId("research-results")
    .locator("h3")
    .allTextContents();
  expect(marHeadings.length).toBeGreaterThan(0);
  for (const heading of marHeadings) {
    expect(heading).not.toContain("(इंग्रजीत टं");
    expect(heading.trim()).not.toBe("प्रतिवेद्य");
  }
  const marUiText = (await page.getByTestId("research-results").textContent()) ?? "";
  expect(marUiText).toContain("OCR or CID font-encoding artifacts");

  // Open the flagged Marathi judgment viewer and verify OCR warning + zero eCourts URL watermark.
  await page.goto(
    `${cfg.webBase}/app/research/authorities/${encodeURIComponent(flaggedMar.authority_document_id)}`,
  );
  await expect(page.getByTestId("authority-viewer")).toBeVisible({ timeout: 25_000 });
  const marViewerHeading =
    (await page.getByTestId("authority-viewer").locator("h1").first().textContent()) ?? "";
  expect(marViewerHeading).not.toContain("(इंग्रजीत टं");
  const marViewerText = (await page.getByTestId("authority-viewer").textContent()) ?? "";
  expect(marViewerText).not.toContain("judgments.ecourts.gov.in");
  expect(marViewerText).toContain("OCR or CID font-encoding artifacts");

  // --- BUG-02: Number-only case number (`1272/2017`) -> partial case-number and year match, NOT exact ---
  const partialRes = await request.post(`${cfg.apiBase}/api/authorities/search`, {
    headers,
    data: { query: "1272/2017", mode: "exact_citation", language: "en", limit: 15 },
  });
  expect(partialRes.status()).toBe(200);
  const partialJson = await partialRes.json();
  expect(partialJson.results.length).toBeGreaterThan(0);
  for (const row of partialJson.results) {
    expect((row.relevance_reason || "").toLowerCase()).toContain("partial case-number and year match");
    expect((row.relevance_reason || "").toLowerCase()).not.toContain("exact case-number match");
  }

  // Full case number with type (`CRL.M.C. 1272/2017`) -> exact case-number match.
  const exactRes = await request.post(`${cfg.apiBase}/api/authorities/search`, {
    headers,
    data: { query: "CRL.M.C. 1272/2017", mode: "exact_citation", language: "en", limit: 15 },
  });
  expect(exactRes.status()).toBe(200);
  const exactJson = await exactRes.json();
  expect(exactJson.results.length).toBeGreaterThan(0);
  expect((exactJson.results[0].relevance_reason || "").toLowerCase()).toContain(
    "exact case-number match",
  );

  // Verify number-only Citation Mode UI displays "partial case-number and year match".
  await page.goto(`${cfg.webBase}/app/research`);
  await expect(page.getByTestId("research-mode-exact-citation")).toBeVisible({ timeout: 25_000 });
  await page.getByTestId("research-mode-exact-citation").click();
  await page.getByTestId("research-query-input").fill("1272/2017");
  await page.getByTestId("research-query-submit").click();
  await expect(page.getByTestId("research-results")).toBeVisible({ timeout: 30_000 });
  const partialUiText = ((await page.getByTestId("research-results").textContent()) ?? "").toLowerCase();
  expect(partialUiText).toContain("partial case-number and year match");
  expect(partialUiText).not.toContain("exact case-number match");

  // --- BUG-03: Court Mode Madras High Court resolves actual case names instead of generic titles ---
  const madrasRes = await request.post(`${cfg.apiBase}/api/authorities/search`, {
    headers,
    data: { query: "", mode: "court", court_name: "Madras High Court", language: "en", limit: 25 },
  });
  expect(madrasRes.status()).toBe(200);
  const madrasJson = await madrasRes.json();
  expect(madrasJson.results.length).toBeGreaterThan(0);
  const genericMadras = madrasJson.results.filter((/** @type {{ title: string }} */ r) =>
    /^Judgment\s*[—–\-]\s*Madras High Court/i.test(r.title || ""),
  );
  expect(genericMadras, "Generic Madras HC placeholder titles must not appear").toHaveLength(0);
  const sathiyaveni = madrasJson.results.find((/** @type {{ title: string }} */ r) =>
    /Sathiyaveni/i.test(r.title || ""),
  );
  if (cfg.localBootstrapped || sathiyaveni) {
    expect(sathiyaveni?.title).toBe("B. Sathiyaveni v. State");
  }

  // Verify in browser UI: Court Mode -> Madras High Court shows actual party captions & viewer agrees.
  await page.getByTestId("research-mode-court").click();
  await page.getByTestId("research-query-input").fill("");
  await page.getByTestId("research-filter-court").fill("Madras High Court");
  await page.getByTestId("research-query-submit").click();
  await expect(page.getByTestId("research-results")).toBeVisible({ timeout: 30_000 });
  const madrasUiText = (await page.getByTestId("research-results").textContent()) ?? "";
  expect(madrasUiText).not.toMatch(/Judgment\s*[—–\-]\s*Madras High Court/i);
  const firstReadMore = page
    .getByTestId("research-results")
    .locator("a[data-testid^='research-read-more-']")
    .first();
  await firstReadMore.click();
  await page.waitForURL(/\/app\/research\/authorities\//, { timeout: 25_000 });
  await expect(page.getByTestId("authority-viewer")).toBeVisible({ timeout: 25_000 });
  const viewerHeading =
    (await page.getByTestId("authority-viewer").locator("h1").first().textContent()) ?? "";
  expect(viewerHeading.trim().length).toBeGreaterThan(0);
  expect(viewerHeading).not.toMatch(/Judgment\s*[—–\-]\s*Madras High Court/i);
}

/**
 * Test 2: BUG-04, BUG-05 + Custom Roles sibling validation
 * @param {{ page: Page; request: APIRequestContext }} args
 */
async function employeeAndBulkImportValidation({ page, request }) {
  const cfg = await loadConfig(request);
  const { actor, headers } = await apiAuth(request, cfg);
  await seedLocalDec17Fixtures(cfg, actor);

  // On local CI, ensure at least one editable non-owner employee exists in directory.
  if (cfg.localBootstrapped) {
    const createSeed = await request.post(`${cfg.apiBase}/api/companies/current/employees`, {
      headers,
      data: {
        full_name: "Asha Rao",
        email: `asha.seed.${runId()}@example.com`,
        role: "member",
        department: "Litigation",
        designation: "Associate",
        mobile: "9876543210",
        employee_code: "EMP-101",
      },
    });
    expect(createSeed.status(), await createSeed.text()).toBe(200);
  }

  // Backend 422 contract verification (creates zero rows on prod or local).
  const apiReject = await request.post(`${cfg.apiBase}/api/companies/current/employees`, {
    headers,
    data: {
      full_name: "%$%$%$%^%",
      email: "reject.e2e@example.com",
      role: "member",
      department: "&^^%^^",
      designation: "&^&&&",
      mobile: "^%^%%^56",
      employee_code: "!!!",
    },
  });
  expect(apiReject.status()).toBe(422);

  await page.setViewportSize({ width: 1440, height: 900 });
  await signInThroughUi(page, cfg);

  // --- BUG-04: Add Employee inline field-wise validation blocks submission ---
  await page.goto(`${cfg.webBase}/app/admin/employees`);
  await expect(page.getByTestId("new-employee-trigger")).toBeVisible({ timeout: 25_000 });

  let unexpectedCreateCalls = 0;
  page.on("request", (req) => {
    if (
      req.method() === "POST" &&
      new URL(req.url()).pathname === "/api/companies/current/employees"
    ) {
      unexpectedCreateCalls += 1;
    }
  });

  await page.getByTestId("new-employee-trigger").click();
  await page.getByTestId("employee-name").fill("%$%$%$%^%");
  await page.getByTestId("employee-email").fill("invalid.ui@example.com");
  await page.getByTestId("employee-department").fill("&^^%^^");
  await page.getByTestId("employee-designation").fill("&^&&&");
  await page.getByTestId("employee-mobile").fill("^%^%%^56");
  await page.getByTestId("employee-code").fill("!!!");

  await expect(page.getByTestId("employee-name-error")).toBeVisible();
  await expect(page.getByTestId("employee-department-error")).toBeVisible();
  await expect(page.getByTestId("employee-designation-error")).toBeVisible();
  await expect(page.getByTestId("employee-mobile-error")).toBeVisible();
  await expect(page.getByTestId("employee-code-error")).toBeVisible();
  await page.getByTestId("new-employee-submit").click();
  expect(unexpectedCreateCalls).toBe(0);
  await page.keyboard.press("Escape");

  // --- BUG-04: Edit Employee enforces identical inline validation ---
  const firstEditBtn = page.locator("button[data-testid^='employee-edit-']").first();
  if ((await firstEditBtn.count()) > 0) {
    let unexpectedPatchCalls = 0;
    page.on("request", (req) => {
      if (
        req.method() === "PATCH" &&
        new URL(req.url()).pathname.startsWith("/api/companies/current/employees/")
      ) {
        unexpectedPatchCalls += 1;
      }
    });
    await firstEditBtn.click();
    await expect(page.getByTestId("edit-employee-name")).toBeVisible({ timeout: 15_000 });
    await page.getByTestId("edit-employee-name").fill("%$%$%$%^%");
    await page.getByTestId("edit-employee-department").fill("&^^%^^");
    await page.getByTestId("edit-employee-designation").fill("&^&&&");
    await page.getByTestId("edit-employee-mobile").fill("^%^%%^56");
    await page.getByTestId("edit-employee-code").fill("!!!");
    await expect(page.getByTestId("edit-employee-name-error")).toBeVisible();
    await expect(page.getByTestId("edit-employee-department-error")).toBeVisible();
    await expect(page.getByTestId("edit-employee-designation-error")).toBeVisible();
    await expect(page.getByTestId("edit-employee-mobile-error")).toBeVisible();
    await expect(page.getByTestId("edit-employee-code-error")).toBeVisible();
    await page.getByTestId("edit-employee-submit").click();
    expect(unexpectedPatchCalls).toBe(0);
    await page.keyboard.press("Escape");
  }

  // --- BUG-05: Bulk Upload CSV & XLSX mixed-file field-wise validation & commit blocking ---
  const tag = runId();
  const csvBuffer = Buffer.from(
    [
      "Name,Email,Role,Department,Designation,Mobile,EmployeeCode",
      `Rohan Deshmukh,rohan.csv.${tag}@example.com,member,Litigation,Associate,9876543210,EMP-201`,
      `%$%$%$%^%,bad.csv.${tag}@example.com,member,&^^%^^,&^&&&,^%^%%^56,!!!`,
    ].join("\n"),
    "utf8",
  );
  const xlsxBuffer = buildMinimalXlsx(
    ["Name", "Email", "Role", "Department", "Designation", "Mobile", "EmployeeCode"],
    [
      ["Rohan Deshmukh", `rohan.xlsx.${tag}@example.com`, "member", "Litigation", "Associate", 9876543210, "EMP-202"],
      ["%$%$%$%^%", `bad.xlsx.${tag}@example.com`, "member", "&^^%^^", "&^&&&", "^%^%%^56", "!!!"],
    ],
  );

  for (const upload of [
    { name: "employees_mixed.csv", mimeType: "text/csv", buffer: csvBuffer },
    {
      name: "employees_mixed.xlsx",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: xlsxBuffer,
    },
  ]) {
    await page.getByTestId("employee-import-trigger").click();
    await expect(page.getByTestId("employee-import-file")).toBeVisible({ timeout: 15_000 });
    await page.getByTestId("employee-import-file").setInputFiles(upload);
    await page.getByTestId("employee-import-preview").click();

    const validRow = page.getByTestId("employee-import-row-2");
    const badRow = page.getByTestId("employee-import-row-3");
    await expect(validRow).toBeVisible({ timeout: 25_000 });
    await expect(validRow).toContainText("Valid");
    await expect(validRow).toContainText("9876543210");
    await expect(badRow).toBeVisible();
    await expect(badRow).toContainText("Name:");
    await expect(badRow).toContainText("Department:");
    await expect(badRow).toContainText("Designation:");
    await expect(badRow).toContainText("Mobile:");
    await expect(badRow).toContainText("EmployeeCode:");
    await expect(page.getByTestId("employee-import-commit")).toBeDisabled();

    // Cancel the preview job so zero stray preview jobs or test records remain.
    await page.getByTestId("employee-import-cancel").click();
    await expect(page.getByTestId("employee-import-row-3")).toHaveCount(0, { timeout: 15_000 });
    await page.keyboard.press("Escape");
  }

  // On local CI, also verify a clean XLSX commits successfully end-to-end.
  if (cfg.localBootstrapped) {
    const validXlsx = buildMinimalXlsx(
      ["Name", "Email", "Role", "Department", "Designation", "Mobile", "EmployeeCode"],
      [["Priya Kulkarni", `priya.xlsx.${tag}@example.com`, "paralegal", "IP Prosecution", "Senior Paralegal", 9812345678, "EMP-301"]],
    );
    await page.getByTestId("employee-import-trigger").click();
    await page.getByTestId("employee-import-file").setInputFiles({
      name: "employees_valid.xlsx",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: validXlsx,
    });
    await page.getByTestId("employee-import-preview").click();
    await expect(page.getByTestId("employee-import-row-2")).toContainText("Valid", {
      timeout: 25_000,
    });
    await expect(page.getByTestId("employee-import-commit")).toBeEnabled();
    await page.getByTestId("employee-import-commit").click();
    await expect(page.getByText(/1 employee(?:s)? created/i).first()).toBeVisible({
      timeout: 25_000,
    });
    await page.keyboard.press("Escape");
  }

  // --- BUG-04 sibling: Custom Roles rejects special-character-only name & description ---
  await page.goto(`${cfg.webBase}/app/admin/roles`);
  await expect(page.getByTestId("custom-role-name")).toBeVisible({ timeout: 25_000 });
  await page.getByTestId("custom-role-name").fill("%$%$%$%^%");
  await page.getByTestId("custom-role-description").fill("&^^%^^");
  await expect(page.getByTestId("custom-role-name-error")).toBeVisible();
  await expect(page.getByTestId("custom-role-description-error")).toBeVisible();
  await expect(page.getByTestId("custom-role-save")).toBeDisabled();
}

/**
 * Test 3: BUG-06, BUG-07, BUG-08 (Smart Sentence Case check) + Mobile 393x851
 * @param {{ page: Page; request: APIRequestContext; browser: Browser }} args
 */
async function trademarkClearConflictScrollAndMobile({ page, request, browser }) {
  const cfg = await loadConfig(request);
  const { actor, headers } = await apiAuth(request, cfg);
  await seedLocalDec17Fixtures(cfg, actor);

  // --- BUG-06 Setup: ensure >= 2 trademark portfolio entries exist on local CI ---
  if (cfg.localBootstrapped) {
    await ensureIpWorkspaceReady(request, cfg, actor, headers);
    await createLocalTrademark(
      request,
      cfg,
      headers,
      "GREENLEAF ORGANICS",
      "GREENLEAF ORGANICS",
      "Greenleaf Organics Private Limited",
    );
    await createLocalTrademark(
      request,
      cfg,
      headers,
      "SOLAR BLOOM HERBALS",
      "SOLAR BLOOM HERBALS",
      "Solar Bloom Herbals Private Limited",
    );
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  await signInThroughUi(page, cfg);

  // --- BUG-06: Trademark Portfolio search clear immediately resets filtered results ---
  await page.goto(`${cfg.webBase}/app/ip/portfolio`);
  await expect(page.locator("#ip-portfolio-search")).toBeVisible({ timeout: 25_000 });
  // Verify BUG-08 Smart Sentence Case heading standard is retained.
  await expect(page.getByRole("heading", { name: "Trademark portfolio" })).toBeVisible();

  const initialPortfolioRes = await request.get(`${cfg.apiBase}/api/ip/portfolio?limit=50`, {
    headers,
  });
  expect(initialPortfolioRes.status()).toBe(200);
  const initialPortfolio = await initialPortfolioRes.json();
  const portfolioRows = initialPortfolio.rows || [];
  if (portfolioRows.length > 0) {
    const targetRow =
      portfolioRows.find((/** @type {{ asset_title?: string }} */ r) =>
        /GREENLEAF ORGANICS/i.test(r.asset_title || ""),
      ) || portfolioRows[0];
    const searchNeedle = targetRow.asset_title || targetRow.docket_title || "GREENLEAF ORGANICS";
    const needleLower = searchNeedle.toLowerCase();
    const otherRow = portfolioRows.find(
      (/** @type {{ application_id?: string; asset_title?: string; applicant_name?: string; docket_title?: string }} */ r) => {
        if (r.application_id === targetRow.application_id || !r.asset_title) return false;
        const fields = [r.asset_title, r.docket_title || "", r.applicant_name || ""].map((s) =>
          s.toLowerCase(),
        );
        return fields.every((f) => !f.includes(needleLower)) && !needleLower.includes(fields[0]);
      },
    );
    const tableRows = page.locator("table tbody tr");
    await expect(tableRows).toHaveCount(portfolioRows.length, { timeout: 20_000 });

    const filteredRespPromise = page.waitForResponse(
      (res) =>
        new URL(res.url()).pathname === "/api/ip/portfolio" &&
        new URL(res.url()).searchParams.get("query") === searchNeedle &&
        res.status() === 200,
    );
    await page.locator("#ip-portfolio-search").fill(searchNeedle);
    await page.getByRole("button", { name: "Search portfolio" }).click();
    await filteredRespPromise;
    await expect(page.getByRole("link", { name: searchNeedle }).first()).toBeVisible({
      timeout: 15_000,
    });
    if (otherRow && otherRow.asset_title) {
      await expect(page.locator("table tbody")).not.toContainText(otherRow.asset_title, {
        timeout: 15_000,
      });
    }

    // Now clear the search input WITHOUT pressing Enter or clicking Search —
    // portfolio must immediately reset query to null and restore all unfiltered rows
    // (whether served fresh or instantaneously from TanStack Query cache).
    await page.locator("#ip-portfolio-search").fill("");
    await expect(tableRows).toHaveCount(portfolioRows.length, { timeout: 15_000 });
    if (otherRow && otherRow.asset_title) {
      await expect(page.locator("table tbody")).toContainText(otherRow.asset_title, {
        timeout: 15_000,
      });
    }
  }

  // --- BUG-07: Matter Conflict Check 5-record initial viewport + independent hidden scrollbar ---
  /** @type {string | null} */
  let createdMatterId = null;
  /** @type {string | null} */
  let targetMatterId = null;

  try {
    if (cfg.localBootstrapped) {
      const tag = runId();
      const baseName = `Apex Meridian Holdings ${tag}`;
      for (let i = 1; i <= 7; i++) {
        const cRes = await request.post(`${cfg.apiBase}/api/clients/`, {
          headers,
          data: { name: `${baseName} Unit ${i}`, client_type: "corporate" },
        });
        expect(cRes.status(), await cRes.text()).toBe(200);
      }
      const mRes = await request.post(`${cfg.apiBase}/api/matters/`, {
        headers,
        data: {
          title: `Conflict Scroll Regression Matter ${tag}`,
          matter_code: `CON-${tag.slice(-10).toUpperCase()}`,
          practice_area: "Commercial Litigation",
          matter_type: "litigation",
          forum_level: "high_court",
          court_name: "Delhi High Court",
          client_name: "Primary Client LLP",
          opposing_party: `${baseName} Unit`,
        },
      });
      expect(mRes.status(), await mRes.text()).toBe(200);
      const createdMatter = await mRes.json();
      createdMatterId = createdMatter.id;
      targetMatterId = createdMatter.id;

      const scanRes = await request.post(
        `${cfg.apiBase}/api/matters/${encodeURIComponent(createdMatter.id)}/conflict-checks`,
        {
          headers,
          data: {
            opposing_party_name: `${baseName} Unit`,
            related_party_names: [],
          },
        },
      );
      expect(scanRes.status(), await scanRes.text()).toBe(200);
      const scanBody = await scanRes.json();
      expect((scanBody.candidates || []).length).toBeGreaterThanOrEqual(7);
    } else {
      // On live production, first check existing matters for a real conflict check with >5 matches;
      // otherwise create a single disposable matter scanned against existing workspace records.
      const mattersRes = await request.get(`${cfg.apiBase}/api/matters/?limit=30`, { headers });
      expect(mattersRes.status()).toBe(200);
      const mattersList = (await mattersRes.json()).items || [];
      for (const m of mattersList.slice(0, 10)) {
        const ccRes = await request.get(
          `${cfg.apiBase}/api/matters/${encodeURIComponent(m.id)}/conflict-checks`,
          { headers },
        );
        if (ccRes.ok()) {
          const checks = (await ccRes.json()).checks || [];
          if (checks[0] && (checks[0].candidates || []).length > 5) {
            targetMatterId = m.id;
            break;
          }
        }
      }
      if (!targetMatterId) {
        const tag = runId();
        const mRes = await request.post(`${cfg.apiBase}/api/matters/`, {
          headers,
          data: {
            title: `E2E Conflict Scroll Check ${tag}`,
            matter_code: `CON-${tag.slice(-10).toUpperCase()}`,
            practice_area: "Commercial Litigation",
            matter_type: "litigation",
            forum_level: "high_court",
            court_name: "Delhi High Court",
            client_name: "E2E Verification Client",
            opposing_party: "Private Limited",
          },
        });
        expect(mRes.status(), await mRes.text()).toBe(200);
        const createdMatter = await mRes.json();
        createdMatterId = createdMatter.id;
        targetMatterId = createdMatter.id;
        const scanRes = await request.post(
          `${cfg.apiBase}/api/matters/${encodeURIComponent(createdMatter.id)}/conflict-checks`,
          {
            headers,
            data: {
              opposing_party_name: "Private Limited",
              related_party_names: ["India", "Legal", "Test", "Ltd", "Associates"],
            },
          },
        );
        expect(scanRes.status(), await scanRes.text()).toBe(200);
      }
    }

    expect(targetMatterId).toBeTruthy();
    await page.goto(`${cfg.webBase}/app/matters/${encodeURIComponent(/** @type {string} */ (targetMatterId))}`);
    const scrollBox = page.getByTestId("conflict-candidates-scroll");
    await expect(scrollBox).toBeVisible({ timeout: 25_000 });

    const totalCandidates = Number((await scrollBox.getAttribute("data-total-candidates")) || "0");
    if (cfg.localBootstrapped || totalCandidates > 5) {
      expect(totalCandidates).toBeGreaterThan(5);
      await expect(scrollBox).toHaveAttribute("data-overflow", "true");
      await expect(page.getByTestId("conflict-candidates-overflow-hint")).toContainText(
        `Showing first 5 of ${totalCandidates} matches`,
      );

      // Verify hidden scrollbar CSS, independent scrollability, and exact 5-record initial viewport!
      const metrics = await scrollBox.evaluate((el) => {
        const style = window.getComputedStyle(el);
        const boxRect = el.getBoundingClientRect();
        const items = Array.from(el.querySelectorAll("li"));
        const fifthRect = items[4]?.getBoundingClientRect();
        const sixthRect = items[5]?.getBoundingClientRect();
        return {
          scrollbarWidth: style.scrollbarWidth,
          overflowY: style.overflowY,
          scrollHeight: el.scrollHeight,
          clientHeight: el.clientHeight,
          boxTop: boxRect.top,
          boxBottom: boxRect.bottom,
          fifthBottom: fifthRect ? fifthRect.bottom : 0,
          sixthTop: sixthRect ? sixthRect.top : 0,
          itemCount: items.length,
        };
      });
      expect(metrics.itemCount).toBe(totalCandidates);
      expect(metrics.scrollbarWidth).toBe("none");
      expect(metrics.overflowY).toBe("auto");
      expect(metrics.scrollHeight).toBeGreaterThan(metrics.clientHeight + 20);
      // Item 5 fits inside the initial viewport; Item 6 starts at/below the bottom fold.
      expect(metrics.fifthBottom).toBeLessThanOrEqual(metrics.boxBottom + 2);
      expect(metrics.sixthTop).toBeGreaterThanOrEqual(metrics.boxBottom - 2);

      // Scrolling internally inside the Conflict Check container reveals the last candidate
      // without changing the page's outer scrollY position.
      const windowScrollBefore = await page.evaluate(() => window.scrollY);
      const afterScroll = await scrollBox.evaluate((el) => {
        el.scrollTop = el.scrollHeight;
        const boxRect = el.getBoundingClientRect();
        const items = Array.from(el.querySelectorAll("li"));
        const lastRect = items[items.length - 1].getBoundingClientRect();
        return {
          scrollTop: el.scrollTop,
          lastBottom: lastRect.bottom,
          boxBottom: boxRect.bottom,
        };
      });
      const windowScrollAfter = await page.evaluate(() => window.scrollY);
      expect(afterScroll.scrollTop).toBeGreaterThan(0);
      expect(afterScroll.lastBottom).toBeLessThanOrEqual(afterScroll.boxBottom + 4);
      expect(Math.abs(windowScrollAfter - windowScrollBefore)).toBeLessThanOrEqual(2);
    }

    // --- Mobile responsiveness check (393x851) across Employees, Trademark Portfolio, Conflict Check ---
    const mobileCtx = await browser.newContext({
      viewport: { width: 393, height: 851 },
      storageState: { cookies: [], origins: [] },
    });
    const mobilePage = await mobileCtx.newPage();
    try {
      await signInThroughUi(mobilePage, cfg);
      const routes = [
        "/app/admin/employees",
        "/app/ip/portfolio",
        `/app/matters/${encodeURIComponent(/** @type {string} */ (targetMatterId))}`,
      ];
      for (const route of routes) {
        await mobilePage.goto(`${cfg.webBase}${route}`);
        await mobilePage.waitForLoadState("networkidle");
        const overflow = await mobilePage.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        );
        expect(overflow, `Mobile horizontal overflow on ${route}`).toBeLessThanOrEqual(2);
      }
    } finally {
      await mobileCtx.close();
    }

    // --- iPad / tablet multi-viewport check (1024x768) on /app/matters ---
    const tabletContext = await browser.newContext({
      viewport: { width: 1024, height: 768 },
      storageState: { cookies: [], origins: [] },
    });
    const tabletPage = await tabletContext.newPage();
    try {
      await signInThroughUi(tabletPage, cfg);
      await tabletPage.goto(`${cfg.webBase}/app/matters`);
      await tabletPage.waitForLoadState("networkidle");

      const heading = tabletPage.getByRole("heading", { level: 1, name: /^Matters$/i }).first();
      const searchInput = tabletPage.locator("#matter-filter-q");
      const applyAction = tabletPage.getByRole("button", { name: /Apply/i }).first();
      await expect(heading).toBeVisible({ timeout: 25_000 });
      await expect(searchInput).toBeVisible({ timeout: 25_000 });
      await expect(applyAction).toBeVisible({ timeout: 25_000 });

      /** @type {Array<[string, import("@playwright/test").Locator]>} */
      const primaryControls = [
        ["Matter portfolio heading", heading],
        ["Matter search input", searchInput],
        ["Matter Apply action", applyAction],
      ];
      for (const [label, locator] of primaryControls) {
        const box = await locator.boundingBox();
        expect(box, `${label} should render within 1024x768 viewport`).not.toBeNull();
        if (box) {
          expect(box.x, `${label} left edge`).toBeGreaterThanOrEqual(0);
          expect(box.y, `${label} top edge`).toBeGreaterThanOrEqual(0);
          expect(box.x + box.width, `${label} right edge`).toBeLessThanOrEqual(1024 + 2);
          expect(box.y + box.height, `${label} bottom edge`).toBeLessThanOrEqual(768 + 2);
        }
      }

      const tabletOverflow = await tabletPage.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(tabletOverflow, "iPad 1024x768 horizontal overflow on /app/matters").toBeLessThanOrEqual(2);

      await searchInput.focus();
      await expect(searchInput).toBeFocused();
      await tabletPage.keyboard.press("Tab");
      const focusMoved = await tabletPage.evaluate(() => {
        const active = document.activeElement;
        return Boolean(active && active !== document.body && active.id !== "matter-filter-q");
      });
      expect(focusMoved, "Keyboard Tab should move focus cleanly from #matter-filter-q").toBe(true);
    } finally {
      await tabletContext.close();
    }
  } finally {
    if (createdMatterId) {
      await disposeMatterIfActive(request, cfg, headers, createdMatterId);
    }
  }
}

module.exports = {
  authorityOcrPartialCaseAndCourtCaptions,
  employeeAndBulkImportValidation,
  trademarkClearConflictScrollAndMobile,
};
