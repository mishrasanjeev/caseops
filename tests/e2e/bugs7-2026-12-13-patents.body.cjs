// @ts-check
// Run-only bodies for bugs7-2026-12-13-patents.spec.ts.
"use strict";

const { randomBytes } = require("node:crypto");
const path = require("node:path");
const { expect } = require("@playwright/test");
const { localTransportHeaders, noPaidProviderHeaders } = require("./support/cost-controls");
const { e2eEnv, repoRoot } = require("./support/env");
const { expectProvisionedDocumentTaxonomy } = require("./support/ip-document-taxonomy");
const { runLocalPythonFixture } = require("./support/local-python-fixture");
const { runId } = require("./support/run-id");

/** @typedef {import("@playwright/test").Page} Page */
/** @typedef {import("@playwright/test").APIRequestContext} APIRequestContext */
/** @typedef {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page" | "request">} PageAndRequest */

/** @typedef {{ webBase: string; apiBase: string; slug: string; email: string; password: string; localBootstrapped: boolean }} Bugs7PatentsConfig */
/** @typedef {{ access_token: string; company: { id: string; slug: string }; membership: { id: string; role: string } }} LoginPayload */

/** @type {Bugs7PatentsConfig | null} */
let cachedLoopbackConfig = null;
/** @type {Set<string>} */
const preparedWorkspaces = new Set();

/** @param {string} rawUrl */
function isLoopbackHost(rawUrl) {
  const host = new URL(rawUrl).hostname;
  return host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
}

/**
 * Resolve target URLs and credentials. On non-loopback targets (staging/prod),
 * CASEOPS_RAM_PROD_PASSWORD is strictly required. On loopback CI targets where
 * CASEOPS_RAM_PROD_PASSWORD is unset, bootstrap one ephemeral company per worker.
 * @param {APIRequestContext} request
 * @returns {Promise<Bugs7PatentsConfig>}
 */
async function loadConfig(request) {
  const webBase = (process.env.CASEOPS_WEB_BASE_URL || "http://localhost:3100").replace(/\/$/, "");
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
    return { webBase, apiBase, slug, email, password, localBootstrapped: false };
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
  const ciSlug = `bugs7-pat-${tag}`;
  const ciEmail = `owner-${ciSlug}@example.com`;
  const ciPassword = `Bugs7Pat!${randomBytes(6).toString("hex")}`;
  const resp = await request.post(`${apiBase}/api/bootstrap/company`, {
    headers: noPaidProviderHeaders,
    data: {
      company_name: `Bugs7 Patents CI ${tag}`,
      company_slug: ciSlug,
      company_type: "law_firm",
      owner_full_name: "Bugs7 Patents Owner",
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
  };
  return cachedLoopbackConfig;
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

/** @param {string} label */
function minimalPdfBuffer(label) {
  return Buffer.from(
    `%PDF-1.4\n1 0 obj <<>> endobj\n% ${label}\ntrailer <<>>\n%%EOF\n`,
    "utf-8",
  );
}

/**
 * Grant loopback IP workspace entitlement to a freshly bootstrapped CI tenant.
 * @param {Bugs7PatentsConfig} cfg
 * @param {LoginPayload} actor
 */
async function grantLocalIpEntitlement(cfg, actor) {
  if (!cfg.localBootstrapped || !isLoopbackHost(cfg.webBase) || !isLoopbackHost(cfg.apiBase)) {
    throw new Error("Local IP entitlement grant requires a freshly bootstrapped loopback tenant.");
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
    "import os",
    "from pathlib import Path",
    "from sqlalchemy.engine import make_url",
    "url=make_url(os.environ['CASEOPS_DATABASE_URL'])",
    "assert not url.query",
    "assert ((url.drivername=='postgresql+psycopg' and url.host in {'localhost','127.0.0.1','::1'} and url.database) or (url.drivername=='sqlite+pysqlite' and Path(url.database).is_absolute() and Path(url.database).resolve().is_relative_to(Path.cwd().resolve()))) or (callable(globals().get('__caseops_is_owned_fixture_database__')) and __caseops_is_owned_fixture_database__(os.environ['CASEOPS_DATABASE_URL']))",
    "from caseops_api.db.models import BillingSubscription, Company, CompanyMembership",
    "from caseops_api.db.session import get_session_factory",
    "with get_session_factory()() as session:",
    "    company=session.get(Company, os.environ['CASEOPS_E2E_COMPANY_ID'])",
    "    assert company is not None and company.slug == os.environ['CASEOPS_E2E_COMPANY_SLUG'] and company.slug.startswith('bugs7-')",
    "    owner=session.get(CompanyMembership, os.environ['CASEOPS_E2E_MEMBERSHIP_ID'])",
    "    assert owner is not None and owner.company_id == company.id and owner.is_active and owner.role == 'owner'",
    "    session.add(BillingSubscription(company_id=company.id, status='manual_active', segment='law_firm', source='bugs7_patents_e2e_local_fixture', externally_billable=False, entitlement_overrides_json={'ip_workspace': True}))",
    "    session.commit()",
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
      CASEOPS_E2E_COMPANY_SLUG: actor.company.slug,
      CASEOPS_E2E_MEMBERSHIP_ID: actor.membership.id,
      PYTHONPATH: path.join(repoRoot, "apps", "api", "src"),
    },
  });
  expect(result.status, `Local IP entitlement grant failed: ${result.stderr}`).toBe(0);
}

/** @param {Page} page @param {Bugs7PatentsConfig} cfg */
async function signInThroughUi(page, cfg) {
  await page.setExtraHTTPHeaders(localTransportHeaders(cfg.webBase));
  await page.goto(`${cfg.webBase}/sign-in`);
  await page.locator("#company-slug").fill(cfg.slug);
  await page.locator("#email").fill(cfg.email);
  await page.locator("#password").fill(cfg.password);
  await page.getByRole("button", { name: /^Sign in$/ }).click();
  await page.waitForURL(/\/app(?:[/?]|$)/);
}

/** @param {APIRequestContext} request @param {Bugs7PatentsConfig} cfg */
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
 * Ensure the IP workspace is enabled and its document taxonomy is provisioned.
 * @param {APIRequestContext} request
 * @param {Bugs7PatentsConfig} cfg
 * @param {LoginPayload} actor
 * @param {Record<string, string>} headers
 */
async function ensureIpWorkspaceReady(request, cfg, actor, headers) {
  const key = `${cfg.apiBase}:${actor.company.id}`;
  if (preparedWorkspaces.has(key)) return;

  const initialRes = await request.get(`${cfg.apiBase}/api/ip/readiness`, { headers });
  expect(initialRes.status(), await initialRes.text()).toBe(200);
  let readiness = await initialRes.json();

  if (!readiness.workspace_available || !readiness.manual_docketing_available) {
    if (!cfg.localBootstrapped) {
      throw new Error(
        `IP workspace is not enabled on target tenant ${actor.company.slug}; refusing to mutate configuration.`,
      );
    }
    await grantLocalIpEntitlement(cfg, actor);
    const configured = await request.put(`${cfg.apiBase}/api/ip/workspace/configuration`, {
      headers,
      data: {
        expected_version: readiness.configuration_status?.configuration?.version ?? null,
        enabled_asset_types: ["trademark"],
        jurisdictions: ["IN"],
        offices: ["IP India"],
        timezone: "Asia/Kolkata",
        holiday_calendar_key: "bugs7-patents-calendar",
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

    const verifyRes = await request.get(`${cfg.apiBase}/api/ip/readiness`, { headers });
    expect(verifyRes.status(), await verifyRes.text()).toBe(200);
    readiness = await verifyRes.json();
  }

  expect(readiness.workspace_available, "IP workspace must be available").toBe(true);
  await expectProvisionedDocumentTaxonomy(request, cfg.apiBase, headers, ["evidence"]);
  preparedWorkspaces.add(key);
}

/**
 * Create an active corporate client for patent disclosure ownership.
 * @param {APIRequestContext} request
 * @param {Bugs7PatentsConfig} cfg
 * @param {Record<string, string>} headers
 * @param {string} name
 * @returns {Promise<{ id: string; name: string }>}
 */
async function createClient(request, cfg, headers, name) {
  const res = await request.post(`${cfg.apiBase}/api/clients`, {
    headers,
    data: { name, client_type: "corporate" },
  });
  expect(res.status(), `Create patent client failed: ${await res.text()}`).toBe(200);
  return /** @type {{ id: string; name: string }} */ (await res.json());
}

/**
 * Assert no raw JSON ZodError payload leaks onto the page.
 * @param {Page} page
 */
async function expectNoRawZodJson(page) {
  const bodyText = (await page.locator("main").textContent()) || "";
  expect(bodyText).not.toMatch(/ZodError|"validation_error"|"invalid_type"/i);
}

/**
 * Test 1: BUG-022, BUG-021, BUG-025.
 * @param {PageAndRequest} fixtures
 */
async function patentDisclosureValidationDuplicatesEmptySourceAndDocuments({ page, request }) {
  const cfg = await loadConfig(request);
  const { actor, headers } = await apiAuth(request, cfg);
  await ensureIpWorkspaceReady(request, cfg, actor, headers);

  const tag = runId();
  const client = await createClient(request, cfg, headers, `Sahyadri Packaging Labs ${tag}`);
  const disclosureTitle = `Smart Temperature-Controlled Snack Packaging ${tag}`;
  const disclosureNarrative =
    "Multilayer insulated snack pouch incorporating a food-safe phase-change lining and thermal indicator strip.";
  const today = isoDateOffset(0);

  await page.setViewportSize({ width: 1440, height: 900 });
  await signInThroughUi(page, cfg);

  // BUG-022: New disclosure inline validation (no raw ZodError) + creation + duplicate refusal (409).
  await page.goto(`${cfg.webBase}/app/ip/patents`);
  await page.getByRole("button", { name: "New disclosure" }).click();
  const form = page.getByRole("form", { name: "New patent disclosure" });
  await expect(form).toBeVisible();

  const createDisclosureBtn = form.getByRole("button", { name: "Create disclosure" });

  for (const invalidVal of ["@@@@####", "123456789"]) {
    await form.locator("#patent-title").fill(invalidVal);
    await form.locator("#patent-title").blur();
    await expect(form.locator("#patent-title-error")).toContainText(/must contain letters/i);
    await expect(createDisclosureBtn).toBeDisabled();

    await form.locator("#patent-narrative").fill(invalidVal);
    await form.locator("#patent-narrative").blur();
    await expect(form.locator("#patent-narrative-error")).toContainText(/must contain letters/i);
    await expect(createDisclosureBtn).toBeDisabled();
  }
  await expectNoRawZodJson(page);

  await form.locator("#patent-title").fill(disclosureTitle);
  await form.locator("#patent-client").selectOption(client.id);
  await form.locator("#patent-disclosure-date").fill(today);
  await form.locator("#patent-narrative").fill(disclosureNarrative);
  await expect(form.locator("#patent-title-error")).toHaveCount(0);
  await expect(form.locator("#patent-narrative-error")).toHaveCount(0);
  await expect(createDisclosureBtn).toBeEnabled();

  await createDisclosureBtn.click();
  await page.waitForURL(/\/app\/ip\/patents\/[a-f0-9-]{36}$/);
  const familyId = page.url().split("/").at(-1);
  expect(familyId, "Created patent family URL must contain its id").toBeTruthy();

  // Attempt to create a duplicate disclosure with the exact same title & client -> 409 inline refusal.
  await page.goto(`${cfg.webBase}/app/ip/patents`);
  await page.getByRole("button", { name: "New disclosure" }).click();
  const dupForm = page.getByRole("form", { name: "New patent disclosure" });
  await dupForm.locator("#patent-title").fill(disclosureTitle);
  await dupForm.locator("#patent-client").selectOption(client.id);
  await dupForm.locator("#patent-disclosure-date").fill(today);
  await dupForm.locator("#patent-narrative").fill(disclosureNarrative);

  const dupResPromise = page.waitForResponse(
    (res) =>
      new URL(res.url()).pathname === "/api/ip/patents/families" &&
      res.request().method() === "POST",
  );
  await dupForm.getByRole("button", { name: "Create disclosure" }).click();
  const dupRes = await dupResPromise;
  expect(dupRes.status(), "Duplicate patent disclosure must be refused with 409").toBe(409);
  await expect(dupForm.getByRole("alert")).toBeVisible();
  await expectNoRawZodJson(page);

  // BUG-021 / BUG-023: Before any document upload, Application source version is disabled with clear empty-state guidance.
  await page.goto(`${cfg.webBase}/app/ip/patents/${familyId}`);
  await page.getByRole("tab", { name: "Applications", exact: true }).click();
  await page.getByRole("button", { name: "New application" }).click();

  const sourceSelect = page.locator("#patent-app-source");
  await expect(sourceSelect).toBeDisabled();
  await expect(sourceSelect).toHaveAttribute("aria-describedby", /patent-app-source-empty/);
  await expect(page.locator("#patent-app-source-empty")).toContainText(
    /No source documents are uploaded to this patent family yet/i,
  );
  const openDocsBtn = page.getByRole("button", { name: "Open Documents tab" });
  await expect(openDocsBtn).toBeVisible();
  await openDocsBtn.click();

  // BUG-025: Patent Documents upload metadata validation + Law-firm Taxonomy Aliases validation + real PDF upload.
  const docWorkspace = page.getByTestId("ip-document-workspace");
  await expect(docWorkspace).toBeVisible();

  await docWorkspace.locator("#ip-document-title").fill("@@@@####");
  await expect(docWorkspace.locator("#ip-document-title-error")).toBeVisible();
  await docWorkspace.locator("#ip-document-title").fill("   ");
  await expect(docWorkspace.locator("#ip-document-title-error")).toBeVisible();
  await docWorkspace.locator("#ip-document-title").fill(`Provisional Specification ${tag}`);
  await expect(docWorkspace.locator("#ip-document-title-error")).toHaveCount(0);

  await docWorkspace.locator("#ip-document-application").fill("@@@@####");
  await expect(docWorkspace.locator("#ip-document-application-error")).toBeVisible();
  await docWorkspace.locator("#ip-document-application").fill("");
  await expect(docWorkspace.locator("#ip-document-application-error")).toHaveCount(0);

  // Law-firm Taxonomy Aliases validation: empty/spaces, symbol-only, duplicate within list, and cross-category conflict.
  const aliasTaxonomy = docWorkspace.locator("#ip-alias-taxonomy");
  const aliasInput = docWorkspace.locator("#ip-alias-list");
  const previewAliasBtn = docWorkspace.getByRole("button", { name: "Preview alias import" });
  const importAliasBtn = docWorkspace.getByRole("button", { name: "Import reviewed aliases" });

  await expect(aliasTaxonomy).toBeEnabled();
  await aliasTaxonomy.selectOption("evidence");

  await aliasInput.fill("   ");
  await expect(docWorkspace.locator("#ip-alias-list-error")).toContainText(
    /Enter at least one valid alias name/i,
  );
  await expect(previewAliasBtn).toBeDisabled();

  await aliasInput.fill("@@@@####");
  await expect(docWorkspace.locator("#ip-alias-list-error")).toBeVisible();
  await expect(previewAliasBtn).toBeDisabled();

  await aliasInput.fill("Patent Claim Set, patent-claim-set");
  await expect(docWorkspace.locator("#ip-alias-list-error")).toContainText(/Duplicate alias/i);
  await expect(previewAliasBtn).toBeDisabled();

  const uniqueAlias = `Patent Filing Draft ${tag}`;
  await aliasInput.fill(uniqueAlias);
  await expect(docWorkspace.locator("#ip-alias-list-error")).toHaveCount(0);
  await expect(previewAliasBtn).toBeEnabled();
  await previewAliasBtn.click();
  await expect(importAliasBtn).toBeEnabled();
  await importAliasBtn.click();
  await expect(aliasInput).toHaveValue("");

  // Switch to another active taxonomy key and preview the same alias -> row-by-row conflict banner.
  const secondTaxKey = await aliasTaxonomy.evaluate((el) => {
    const select = /** @type {HTMLSelectElement} */ (el);
    const other = Array.from(select.options).find(
      (opt) => opt.value && opt.value !== "evidence" && !opt.disabled,
    );
    return other ? other.value : "";
  });
  expect(secondTaxKey, "Tenant must have at least two active document taxonomy entries").toBeTruthy();
  await aliasTaxonomy.selectOption(secondTaxKey);
  await aliasInput.fill(uniqueAlias);
  await previewAliasBtn.click();
  const conflictBox = docWorkspace.getByTestId("ip-alias-conflicts");
  await expect(conflictBox).toBeVisible();
  await expect(conflictBox).toContainText(uniqueAlias);
  await expect(conflictBox).toContainText(/already maps to/i);
  await expect(importAliasBtn).toBeDisabled();

  // Upload a real PDF source document to the patent family.
  await docWorkspace.locator("#ip-document-file").setInputFiles({
    name: `patent-provisional-spec-${tag}.pdf`,
    mimeType: "application/pdf",
    buffer: minimalPdfBuffer(`patent-source-${tag}`),
  });
  await docWorkspace.locator("#ip-document-taxonomy").selectOption("evidence");
  await docWorkspace.getByRole("button", { name: "Preview controlled name" }).click();
  await expect(docWorkspace.getByText("Controlled name preview", { exact: true })).toBeVisible();

  const uploadPromise = page.waitForResponse(
    (res) =>
      new URL(res.url()).pathname === "/api/ip/documents/upload" &&
      res.request().method() === "POST",
  );
  await docWorkspace.getByRole("button", { name: "Upload reviewed document" }).click();
  const uploadRes = await uploadPromise;
  expect(uploadRes.status(), await uploadRes.text()).toBe(200);
  const uploadBody = await uploadRes.json();
  expect(uploadBody.outcome).toBe("created");
  const versionId = /** @type {string} */ (uploadBody.document.versions[0].id);

  // BUG-021: Return to Applications -> New application and confirm uploaded source version is selectable.
  await page.getByRole("tab", { name: "Applications", exact: true }).click();
  await page.getByRole("button", { name: "New application" }).click();
  const populatedSourceSelect = page.locator("#patent-app-source");
  await expect(populatedSourceSelect).toBeEnabled();
  await expect(populatedSourceSelect.locator(`option[value="${versionId}"]`)).toHaveCount(1);
  await populatedSourceSelect.selectOption(versionId);
  await expect(populatedSourceSelect).toHaveValue(versionId);
}

/**
 * Test 2: BUG-023, BUG-024, BUG-026.
 * @param {PageAndRequest} fixtures
 */
async function patentApplicationPartiesAndLifecycleValidation({ page, request }) {
  const cfg = await loadConfig(request);
  const { actor, headers } = await apiAuth(request, cfg);
  await ensureIpWorkspaceReady(request, cfg, actor, headers);

  const tag = runId();
  const digits = tag.replace(/\D/g, "").slice(-6);
  const client = await createClient(request, cfg, headers, `Deccan Thermal Systems ${tag}`);

  // Seed patent family and source PDF via API so this test runs independently.
  const familyRes = await request.post(`${cfg.apiBase}/api/ip/patents/families`, {
    headers: {
      ...headers,
      "Idempotency-Key": `bugs7-pat-fam-${tag}-${randomBytes(4).toString("hex")}`,
    },
    data: {
      title: `Phase-Change Thermal Pouch Family ${tag}`,
      client_id: client.id,
      disclosure_date: "2026-05-15",
      disclosure_narrative:
        "Thermal storage pouch architecture using encapsulated wax micro-channels for temperature stability.",
    },
  });
  expect(familyRes.status(), await familyRes.text()).toBe(201);
  const family = /** @type {{ id: string; docket_id: string }} */ (await familyRes.json());

  const uploadRes = await request.post(`${cfg.apiBase}/api/ip/documents/upload`, {
    headers,
    multipart: {
      metadata_json: JSON.stringify({
        taxonomy_key: "evidence",
        title: `Complete Specification Source ${tag}`,
        confidentiality: "restricted",
        is_privileged: false,
        client_code: null,
        asset_type: "Patent",
        mark: null,
        jurisdiction: "IN",
        application_no: null,
        proceeding_type: null,
        proceeding_no: null,
        document_date: isoDateOffset(0),
        links: [{ target_type: "docket", target_id: family.docket_id }],
      }),
      upload: {
        name: `patent-app-source-${tag}.pdf`,
        mimeType: "application/pdf",
        buffer: minimalPdfBuffer(`patent-app-source-${tag}`),
      },
    },
  });
  expect(uploadRes.status(), await uploadRes.text()).toBe(200);
  const uploaded = await uploadRes.json();
  expect(uploaded.outcome).toBe("created");
  const sourceVersionId = /** @type {string} */ (uploaded.document.versions[0].id);

  await page.setViewportSize({ width: 1440, height: 900 });
  await signInThroughUi(page, cfg);
  await page.goto(`${cfg.webBase}/app/ip/patents/${family.id}`);

  // BUG-023: New application field validation, invalid jurisdiction, date order, invalid & duplicate identifiers, then valid creation.
  await page.getByRole("tab", { name: "Applications", exact: true }).click();
  await page.getByRole("button", { name: "New application" }).click();
  const appForm = page.getByRole("form", { name: "New patent application" });
  await expect(appForm).toBeVisible();

  const createAppBtn = appForm.getByRole("button", { name: "Create application" });

  for (const invalidVal of ["@@@@####", "123456789"]) {
    await appForm.locator("#patent-app-title").fill(invalidVal);
    await expect(appForm.locator("#patent-app-title-error")).toBeVisible();
    await expect(createAppBtn).toBeDisabled();

    await appForm.locator("#patent-app-office").fill(invalidVal);
    await expect(appForm.locator("#patent-app-office-error")).toBeVisible();
    await expect(createAppBtn).toBeDisabled();
  }

  await appForm.locator("#patent-app-jurisdiction").fill("ZZ");
  await expect(appForm.locator("#patent-app-jurisdiction-error")).toContainText(
    /valid 2-letter ISO country or WIPO office code/i,
  );
  await expect(createAppBtn).toBeDisabled();

  await appForm.locator("#patent-app-filing").fill("2026-06-15");
  await appForm.locator("#patent-app-publication").fill("2026-05-01");
  await expect(appForm.locator("#patent-app-publication-error")).toContainText(
    /Recorded publication date cannot be earlier than Recorded filing date/i,
  );
  await expect(createAppBtn).toBeDisabled();

  await appForm.locator("#patent-app-source").selectOption(sourceVersionId);
  await appForm.getByRole("button", { name: "Add identifier" }).click();
  await appForm.locator("#patent-id-value-0").fill("@@@@####");
  await expect(appForm.locator("#patent-id-value-0-error")).toBeVisible();
  await expect(createAppBtn).toBeDisabled();

  const validAppIdentifier = `IN2026${digits}`;
  await appForm.locator("#patent-id-value-0").fill(validAppIdentifier);
  await expect(appForm.locator("#patent-id-value-0-error")).toHaveCount(0);

  await appForm.getByRole("button", { name: "Add identifier" }).click();
  await appForm.locator("#patent-id-value-1").fill(validAppIdentifier);
  await expect(appForm.locator("#patent-id-value-1-error")).toContainText(/Duplicate identifier/i);
  await expect(createAppBtn).toBeDisabled();
  await expectNoRawZodJson(page);

  await appForm.getByRole("button", { name: "Remove identifier 2" }).click();
  await appForm.locator("#patent-app-title").fill(`Complete Patent Application ${tag}`);
  await appForm.locator("#patent-app-jurisdiction").fill("IN");
  await appForm.locator("#patent-app-office").fill("IP India");
  await appForm.locator("#patent-app-filing").fill("2026-06-01");
  await appForm.locator("#patent-app-publication").fill("2026-06-15");
  await expect(createAppBtn).toBeEnabled();

  await createAppBtn.click();
  await page.waitForURL(/\/app\/ip\/patents\/applications\/[a-f0-9-]{36}$/);

  // Return to Patent family to test BUG-024 (Parties) and BUG-026 (Lifecycle).
  await page.goto(`${cfg.webBase}/app/ip/patents/${family.id}`);

  // BUG-024: Parties -> Add party validation & valid creation.
  await page.getByRole("tab", { name: "Parties", exact: true }).click();
  await page.getByRole("button", { name: "Add party" }).click();
  const partyForm = page.getByRole("form", { name: "Add patent party" });
  await expect(partyForm).toBeVisible();
  const savePartyBtn = partyForm.getByRole("button", { name: "Save party facts" });

  for (const badName of ["@@@@####", "123456789"]) {
    await partyForm.locator("#patent-party-name").fill(badName);
    await expect(partyForm.locator("#patent-party-name-error")).toBeVisible();
    await expect(savePartyBtn).toBeDisabled();
  }

  await partyForm.locator("#patent-party-from").fill("2026-06-15");
  await partyForm.locator("#patent-party-until").fill("2026-05-01");
  await expect(partyForm.locator("#patent-party-until-error")).toContainText(
    /Effective until cannot be earlier than Effective from/i,
  );
  await expect(savePartyBtn).toBeDisabled();

  await partyForm.locator("#patent-party-country").fill("ZZ");
  await expect(partyForm.locator("#patent-party-country-error")).toBeVisible();
  await partyForm.locator("#patent-party-country").fill("IN");
  await partyForm.locator("#patent-party-postal").fill("123");
  await expect(partyForm.locator("#patent-party-postal-error")).toContainText(/6-digit Indian PIN code/i);

  for (const badReason of ["short", "@@@@####"]) {
    await partyForm.locator("#patent-party-reason").fill(badReason);
    await expect(partyForm.locator("#patent-party-reason-error")).toBeVisible();
    await expect(savePartyBtn).toBeDisabled();
  }

  const inventorName = `Dr. Meera Kulkarni ${tag.slice(-6)}`;
  await partyForm.locator("#patent-party-name").fill(inventorName);
  await partyForm.locator("#patent-party-address").fill("42 Innovation Park, Baner Road");
  await partyForm.locator("#patent-party-city").fill("Pune");
  await partyForm.locator("#patent-party-region").fill("Maharashtra");
  await partyForm.locator("#patent-party-postal").fill("411045");
  await partyForm.locator("#patent-party-country").fill("IN");
  await partyForm.locator("#patent-party-from").fill("2026-06-01");
  await partyForm.locator("#patent-party-until").fill("2026-12-31");
  await partyForm.locator("#patent-party-source").selectOption(sourceVersionId);
  await partyForm
    .locator("#patent-party-reason")
    .fill("Recorded lead inventor address from executed invention disclosure.");
  await expect(savePartyBtn).toBeEnabled();

  await savePartyBtn.click();
  await expect(page.getByRole("list", { name: "Recorded patent parties" })).toContainText(
    inventorName,
  );

  // BUG-026: Lifecycle validation blocks blank / spaces / symbols / digits-only, then renders impact preview.
  await page.getByRole("tab", { name: "Lifecycle", exact: true }).click();
  const lifecycleForm = page.getByRole("form", { name: "Family lifecycle command" });
  await expect(lifecycleForm).toBeVisible();
  const previewLifecycleBtn = lifecycleForm.getByRole("button", {
    name: "Preview lifecycle change",
  });
  await expect(previewLifecycleBtn).toBeDisabled();

  for (const invalidVal of ["   ", "@@@@####", "123456789"]) {
    await lifecycleForm.locator("#patent-lifecycle-reason").fill(invalidVal);
    await lifecycleForm.locator("#patent-lifecycle-outcome").fill(invalidVal);
    await lifecycleForm.locator("#patent-lifecycle-evidence").fill(invalidVal);
    await expect(lifecycleForm.locator("#patent-lifecycle-reason-error")).toBeVisible();
    await expect(lifecycleForm.locator("#patent-lifecycle-outcome-error")).toBeVisible();
    await expect(lifecycleForm.locator("#patent-lifecycle-evidence-error")).toBeVisible();
    await expect(previewLifecycleBtn).toBeDisabled();
  }

  await lifecycleForm
    .locator("#patent-lifecycle-reason")
    .fill("Client requested closure after commercial reprioritization.");
  await lifecycleForm.locator("#patent-lifecycle-outcome").fill("Closed on client instruction");
  await lifecycleForm
    .locator("#patent-lifecycle-evidence")
    .fill("instruction:client-closure-2026");
  await expect(lifecycleForm.locator("#patent-lifecycle-reason-error")).toHaveCount(0);
  await expect(lifecycleForm.locator("#patent-lifecycle-outcome-error")).toHaveCount(0);
  await expect(lifecycleForm.locator("#patent-lifecycle-evidence-error")).toHaveCount(0);
  await expect(previewLifecycleBtn).toBeEnabled();

  const lifecyclePreviewPromise = page.waitForResponse(
    (res) =>
      res.url().includes(`/api/ip/dockets/${family.docket_id}/lifecycle/preview`) &&
      res.request().method() === "POST",
  );
  await previewLifecycleBtn.click();
  expect((await lifecyclePreviewPromise).status()).toBe(200);

  const impactReview = page.locator('[aria-label="Lifecycle impact review"]');
  await expect(impactReview).toBeVisible();
  await expect(impactReview).toContainText(/to closed/i);
  await expect(
    impactReview.getByText("I confirm this lifecycle change and its recorded impacts."),
  ).toBeVisible();
}

module.exports = {
  patentDisclosureValidationDuplicatesEmptySourceAndDocuments,
  patentApplicationPartiesAndLifecycleValidation,
};
