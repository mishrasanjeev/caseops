/**
 * Uday 29 Nov 2026, adjacent defects of the "API-only" shape: data a screen
 * displays but no screen could write.
 *
 * - Client PAN / GSTIN (and internal notes): shown on the client profile and
 *   searched by the client picker, but no form wrote them.
 * - Contract value / status: shown as list columns, but the detail page only
 *   wrote the /metadata fields.
 * - Tenant contract playbooks: the compare dropdown listed playbooks that no
 *   screen could create, so it opened empty without saying why.
 *
 * Each journey signs in through the sign-in page as the owner and works on the
 * item under test through the UI. The API bootstraps an empty local tenant,
 * reads back what the server stored, and archives each run's clients.
 *
 * Production residue (recorded in docs/STRICT_BUG_TASKLIST_2026-04-22.md,
 * Nov 29 entry): contracts cannot be retired, so production reuses three
 * fixed-code QA contracts (UDAY-QA-CONTRACT-VALUE, -PLAYBOOK, -PHONE),
 * created through the UI only on the first run and edited with run-unique
 * values afterwards. Clients are created per run and archived at the end; the
 * playbook a run creates is archived through the UI.
 *
 * Production runs need CASEOPS_EXPECTED_RELEASE_SHA and the test-legal
 * tester's credentials in CASEOPS_RAM_PROD_* (never committed). Missing setup
 * fails; nothing here skips.
 */
import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

import { noPaidProviderHeaders } from "./support/cost-controls";
import { e2eEnv } from "./support/env";
import { assertPublicReleaseIdentity } from "./support/public-release-identity";
import { json, signIn, stamp, type TesterCredentials } from "./support/ram-bugs4";

test.use({ trace: "off", screenshot: "off", video: "off", storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "default", retries: 0 });

const loopback = (url: URL) => ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;

type Runtime = { web: URL; api: URL; local: boolean; credentials: TesterCredentials; headers: Record<string, string> };

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required; missing tester setup is a failure, not a skip.`);
  return value;
}

function localCredentials(): TesterCredentials {
  const slug = process.env.CASEOPS_UDAY_LOCAL_SLUG?.trim();
  const email = process.env.CASEOPS_UDAY_LOCAL_EMAIL?.trim();
  const password = process.env.CASEOPS_UDAY_LOCAL_PASSWORD?.trim();
  if (slug && email && password) return { slug, email, password };
  return { slug: `nov29-apionly-${randomUUID()}`, email: `uday-${randomUUID()}@example.com`,
    password: `Synthetic!${randomUUID()}` };
}

async function runtimeFor(baseURL: string | undefined, request: APIRequestContext): Promise<Runtime> {
  const web = new URL(baseURL ?? required("CASEOPS_WEB_BASE_URL"));
  const local = loopback(web);
  const api = new URL(local ? `http://${web.hostname}:${process.env.CASEOPS_E2E_API_PORT ?? "8000"}`
    : required("PROD_API_BASE_URL"));
  if (!local && (web.origin !== "https://caseops.ai" || api.origin !== "https://api.caseops.ai")) {
    throw new Error("Remote acceptance requires the canonical production origins.");
  }
  const sha = local ? (process.env.CASEOPS_RELEASE_SHA?.trim() || e2eEnv.CASEOPS_RELEASE_SHA)
    : required("CASEOPS_EXPECTED_RELEASE_SHA");
  await assertPublicReleaseIdentity([`${api.origin}/api/build`, `${web.origin}/api/release-identity`], sha);
  const credentials: TesterCredentials = local ? localCredentials() : {
    slug: process.env.CASEOPS_RAM_PROD_SLUG?.trim() || "test-legal",
    email: required("CASEOPS_RAM_PROD_EMAIL"),
    password: required("CASEOPS_RAM_PROD_PASSWORD"),
  };
  if (!local && credentials.slug !== "test-legal") {
    throw new Error("Production acceptance runs in the test-legal workspace only.");
  }
  const login = () => request.post(`${api.origin}/api/auth/login`, { headers: noPaidProviderHeaders,
    data: { company_slug: credentials.slug, email: credentials.email, password: credentials.password } });
  let response = await login();
  if (local && response.status() !== 200) {
    await json(await request.post(`${api.origin}/api/bootstrap/company`, { headers: noPaidProviderHeaders, data: {
      company_name: "Uday QA Workspace", company_slug: credentials.slug, company_type: "law_firm",
      owner_full_name: "Uday Tester", owner_email: credentials.email, owner_password: credentials.password,
    } }), "Local tester bootstrap");
    response = await login();
  }
  const actor = await json<{ access_token: string; company: { slug: string } }>(response, "Tester API login");
  expect(actor.company.slug).toBe(credentials.slug);
  return { web, api, local, credentials,
    headers: { ...noPaidProviderHeaders, Authorization: `Bearer ${actor.access_token}` } };
}

/** Contract codes allow letters, digits, hyphen, underscore and slash only. */
function contractCode(): string {
  return stamp("UDAY").replace(/\s+/g, "-").slice(0, 40);
}

/**
 * Local: a fresh contract created through the UI. Production: the fixed-code
 * QA contract, created through the UI only when it does not exist yet.
 * Returns the id and whether this run created it.
 */
async function contractUnderTest(
  page: Page, rt: Runtime, request: APIRequestContext, fixedCode: string, title: string,
): Promise<{ id: string; created: boolean }> {
  if (rt.local) return { id: await createContractInUi(page, rt, stamp(title), contractCode()), created: true };
  const found = await json<{ contracts: Array<{ id: string; contract_code: string; archived_at?: string | null }> }>(
    await request.get(`${rt.api.origin}/api/contracts/?q=${encodeURIComponent(fixedCode)}&archive_scope=all&limit=50`,
      { headers: rt.headers }), "Retained QA contract lookup");
  const existing = found.contracts.find((c) => c.contract_code === fixedCode);
  if (!existing) return { id: await createContractInUi(page, rt, title, fixedCode), created: true };
  if (existing.archived_at) {
    await json(
      await request.post(`${rt.api.origin}/api/contracts/${existing.id}/restore`, { headers: rt.headers, data: {} }),
      "Restore archived retained QA contract",
    );
  }
  await page.goto(`${rt.web.origin}/app/contracts/${existing.id}`);
  return { id: existing.id, created: false };
}

/** Archive a run's client so production keeps no active test clients. */
async function archiveClient(request: APIRequestContext, rt: Runtime, clientId: string) {
  if (rt.local) return;
  const archived = await request.delete(`${rt.api.origin}/api/clients/${clientId}`, { headers: rt.headers });
  expect(archived.status(), "Archive this run's client").toBe(200);
}

/**
 * A run-unique amount (Rs 50,00,00,00,000.01 to .99, about Rs 5,000 crore, far
 * above the old 32-bit Rs 2.1 crore cap) so retained rows cannot satisfy it.
 */
function runUniqueValue(): { typed: string; minor: number; shown: string } {
  const paise = 1 + Math.floor(Math.random() * 99);
  const minor = 5_000_000_000_000 + paise;
  const shown = `₹50,00,00,00,000.${String(paise).padStart(2, "0")}`;
  return { typed: `50,00,00,00,000.${String(paise).padStart(2, "0")}`, minor, shown };
}

async function createClientInUi(page: Page, rt: Runtime, name: string, pan: string) {
  await page.goto(`${rt.web.origin}/app/clients`);
  await page.getByTestId("new-client-open").first().click();
  const dialog = page.getByRole("dialog", { name: "Add a client" });
  await dialog.getByLabel("Name", { exact: true }).fill(name);
  await dialog.getByTestId("new-client-more-details").click();
  await dialog.getByLabel("PAN (optional)").fill("ABCDE12345");
  await expect(dialog.getByText(/PAN must be 10 characters/)).toBeVisible();
  await expect(dialog.getByTestId("new-client-submit")).toBeDisabled();
  await dialog.getByLabel("PAN (optional)").fill(pan.toLowerCase());
  await dialog.getByLabel("Internal notes (optional)").fill("Retainer letter on file");
  const created = page.waitForResponse((r) => r.request().method() === "POST" && /\/api\/clients\/$/.test(r.url()));
  await dialog.getByTestId("new-client-submit").click();
  const record = await json<{ id: string; pan: string | null }>(await created, "Create client from the form");
  expect(record.pan).toBe(pan);
  await page.getByRole("link", { name: new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) }).click();
  await page.waitForURL(new RegExp(`/app/clients/${record.id}$`));
  return record.id;
}

async function createContractInUi(page: Page, rt: Runtime, title: string, code: string) {
  await page.goto(`${rt.web.origin}/app/contracts`);
  await page.getByTestId("new-contract-trigger").first().click();
  const dialog = page.getByRole("dialog", { name: "Create a new contract" });
  await dialog.locator("#contract-title").fill(title);
  await dialog.locator("#contract-code").fill(code);
  await dialog.getByTestId("new-contract-more-details").click();
  await dialog.locator("#contract-value").fill("1,00,000");
  await dialog.getByTestId("new-contract-submit").click();
  await page.waitForURL(new RegExp(`/app/contracts/${uuid.source}$`));
  return new URL(page.url()).pathname.split("/").pop()!;
}

test("client PAN and GSTIN set at create and edit survive a reload", async ({ page, request, baseURL }) => {
  const rt = await runtimeFor(baseURL, request);
  await signIn(page, { web: rt.web }, rt.credentials);
  const name = stamp("Uday PAN client");
  const clientId = await createClientInUi(page, rt, name, "ABCDE1234F");
  const profile = page.locator("main");
  await expect(profile.getByText("ABCDE1234F", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Edit identity and tax" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit identity and tax" });
  await expect(dialog.getByLabel("PAN", { exact: true })).toHaveValue("ABCDE1234F");
  await dialog.getByLabel("GSTIN", { exact: true }).fill("27ABCDE1234F1Z");
  await expect(dialog.getByText(/GSTIN must be 15 characters/)).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Save changes" })).toBeDisabled();
  await dialog.getByLabel("GSTIN", { exact: true }).fill("27abcde1234f1z5");
  await dialog.getByLabel("Internal notes").fill("Retainer letter on file; GST registered");
  const saved = page.waitForResponse((r) => r.request().method() === "PATCH" && r.url().endsWith(`/api/clients/${clientId}`));
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await json(await saved, "Save identity and tax details");
  await expect(dialog).toBeHidden();

  await page.reload();
  await expect(profile.getByText("ABCDE1234F · 27ABCDE1234F1Z5", { exact: true })).toBeVisible();
  await expect(profile.getByText("Retainer letter on file; GST registered")).toBeVisible();
  const stored = await json<{ pan: string; gstin: string; internal_notes: string }>(
    await request.get(`${rt.api.origin}/api/clients/${clientId}`, { headers: rt.headers }), "Client oracle");
  expect([stored.pan, stored.gstin, stored.internal_notes]).toEqual([
    "ABCDE1234F", "27ABCDE1234F1Z5", "Retainer letter on file; GST registered",
  ]);
  await archiveClient(request, rt, clientId);
});

test("contract value and status edited on the detail page show in the contracts list", async ({ page, request, baseURL }) => {
  const rt = await runtimeFor(baseURL, request);
  await signIn(page, { web: rt.web }, rt.credentials);
  const { id: contractId, created } = await contractUnderTest(
    page, rt, request, "UDAY-QA-CONTRACT-VALUE", "Uday supply agreement");
  const code = (await json<{ contract_code: string }>(
    await request.get(`${rt.api.origin}/api/contracts/${contractId}`, { headers: rt.headers }), "Contract code")).contract_code;
  const commercial = page.locator("section", { has: page.getByRole("heading", { name: "Commercial terms" }) });
  // The value typed in New contract shows on a contract this run created.
  if (created) await expect(commercial.getByText("₹1,00,000", { exact: true })).toBeVisible();
  const value = runUniqueValue();

  await commercial.getByRole("button", { name: "Edit commercial terms" }).click();
  await commercial.getByLabel("Status", { exact: true }).selectOption("executed");
  // One paisa above the largest value a browser holds exactly.
  await commercial.getByLabel("Contract value").fill("90071992547409.92");
  await expect(commercial.getByLabel("Contract value")).toHaveAttribute("aria-invalid", "true");
  await commercial.getByLabel("Contract value").fill(value.typed);
  const saved = page.waitForResponse((r) => r.request().method() === "PATCH" && r.url().endsWith(`/api/contracts/${contractId}`));
  await commercial.getByRole("button", { name: "Save commercial terms" }).click();
  await json(await saved, "Save commercial terms");
  await expect(commercial.getByText(value.shown, { exact: true })).toBeVisible();

  await page.goto(`${rt.web.origin}/app/contracts`);
  await page.getByPlaceholder("Search contracts, codes, counterparties…").fill(code);
  const row = page.locator("tbody tr", { hasText: code });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(value.shown);
  await expect(row).toContainText(/executed/i);
  const stored = await json<{ status: string; currency: string; total_value_minor: number }>(
    await request.get(`${rt.api.origin}/api/contracts/${contractId}`, { headers: rt.headers }), "Contract oracle");
  expect([stored.status, stored.currency, stored.total_value_minor]).toEqual(["executed", "INR", value.minor]);
});

test("tenant playbook dropdown explains an empty list, and a playbook created in the UI appears", async ({ page, request, baseURL }) => {
  const rt = await runtimeFor(baseURL, request);
  await signIn(page, { web: rt.web }, rt.credentials);
  await contractUnderTest(page, rt, request, "UDAY-QA-CONTRACT-PLAYBOOK", "Uday playbook agreement");
  await page.getByRole("tab", { name: /Clauses/ }).click();
  const panel = page.getByTestId("tenant-playbook-compare-panel");
  const select = panel.getByRole("combobox", { name: "Tenant playbook" });
  const existing = await json<{ playbooks: unknown[] }>(
    await request.get(`${rt.api.origin}/api/contracts/tenant-playbooks`, { headers: rt.headers }), "Playbook oracle");
  if (existing.playbooks.length === 0) {
    await expect(panel.getByTestId("tenant-playbook-empty")).toContainText("No tenant playbooks yet");
    await expect(select).toBeDisabled();
  }
  await panel.getByTestId("tenant-playbook-manage").click();
  const dialog = page.getByRole("dialog", { name: "Tenant contract playbooks" });
  await dialog.getByRole("button", { name: "New playbook" }).click();
  const name = stamp("Uday vendor playbook");
  const createForm = dialog.getByRole("form", { name: "New playbook" });
  await createForm.getByLabel("Playbook name").fill(name);
  await createForm.getByRole("button", { name: "Create playbook" }).click();
  const ruleForm = dialog.getByRole("form", { name: "Add rule" });
  await ruleForm.getByLabel("Rule name").fill("Liability cap");
  await ruleForm.getByLabel("Clause type").selectOption("limitation_of_liability");
  await ruleForm.getByLabel("Expected position").fill("Aggregate liability capped at twelve months' fees.");
  await ruleForm.getByLabel("Severity").selectOption("high");
  await ruleForm.getByRole("button", { name: "Add rule" }).click();
  await expect(dialog.getByText("Rules (1 active)")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  const option = select.locator("option", { hasText: `${name} (1 active rule)` });
  await expect(option).toHaveCount(1);
  await select.selectOption({ label: `${name} (1 active rule)` });
  const compared = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/tenant-playbook-compare"));
  await panel.getByTestId("tenant-playbook-compare-button").click();
  const result = await json<{ playbook_name: string; summary: { total_rules: number; needs_review: number } }>(
    await compared, "Compare against the new playbook");
  expect([result.playbook_name, result.summary.total_rules, result.summary.needs_review]).toEqual([name, 1, 1]);
  await expect(page.getByTestId("tenant-playbook-compare-results")).toBeVisible();

  // Retire this run's playbook through the same surface.
  await panel.getByTestId("tenant-playbook-manage").click();
  await dialog.getByRole("button", { name }).click();
  await dialog.getByRole("button", { name: "Archive playbook" }).click();
  await expect(dialog.getByRole("button", { name: "Restore playbook" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(select.locator("option", { hasText: name })).toHaveCount(0);
});

test("[mobile] identity and commercial editors fit a phone", async ({ page, request, baseURL }) => {
  const rt = await runtimeFor(baseURL, request);
  await signIn(page, { web: rt.web }, rt.credentials);
  const viewport = page.viewportSize()!;
  const withinViewport = async (locator: ReturnType<Page["locator"]>) => {
    await locator.scrollIntoViewIfNeeded();
    const box = await locator.boundingBox();
    expect(box, "control must render").not.toBeNull();
    expect(box!.width).toBeGreaterThan(0);
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 1);
  };
  const noHorizontalScroll = async () => expect(await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

  const phoneClientId = await createClientInUi(page, rt, stamp("Uday phone client"), "PQRST6789Z");
  await page.getByRole("button", { name: "Edit identity and tax" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit identity and tax" });
  for (const label of ["Legal name", "PAN", "GSTIN", "Internal notes"]) {
    await withinViewport(dialog.getByLabel(label, { exact: true }));
  }
  await withinViewport(dialog.getByRole("button", { name: "Save changes" }));
  await page.keyboard.press("Escape");
  await noHorizontalScroll();
  await archiveClient(request, rt, phoneClientId);

  await contractUnderTest(page, rt, request, "UDAY-QA-CONTRACT-PHONE", "Uday phone agreement");
  const commercial = page.locator("section", { has: page.getByRole("heading", { name: "Commercial terms" }) });
  await commercial.getByRole("button", { name: "Edit commercial terms" }).click();
  for (const label of ["Status", "Currency", "Contract value", "Owner"]) {
    await withinViewport(commercial.getByLabel(label, { exact: true }));
  }
  await withinViewport(commercial.getByRole("button", { name: "Save commercial terms" }));
  await noHorizontalScroll();
});
