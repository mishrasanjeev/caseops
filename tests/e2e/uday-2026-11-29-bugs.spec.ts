/**
 * Tester workbook "Uday BugList caseOps.xlsx" dated 29 Nov 2026.
 *
 * Row 2: a Rejected intake must not offer "Promote to matter".
 * Row 3: the Matters Tag filter must list the firm's tags and filter by one
 *        or more of them (tags could not be created or attached in the UI).
 * Row 4: a claim amount must be editable on the Matter and appear in the
 *        Matter portfolio column, the header, the overview and the Min/Max
 *        claim filters.
 * Sweep: the responsible lawyer the IP portfolio reports is now settable.
 *
 * Every journey signs in through the sign-in page and drives the screen. API
 * calls are oracles (what the server says the page must show) and fixture
 * setup. Production runs as the test-legal tester (CASEOPS_RAM_PROD_*) with
 * CASEOPS_EXPECTED_RELEASE_SHA; production fixtures are persistent QA matters
 * found by code, and every value a run writes carries a run stamp, so
 * retained history cannot satisfy an assertion. Missing setup fails.
 */
import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

import { noPaidProviderHeaders } from "./support/cost-controls";
import { e2eEnv } from "./support/env";
import { showListFilters } from "./support/list-filters";
import { assertPublicReleaseIdentity } from "./support/public-release-identity";
import { expectNoPageOverflow, json, signIn, stamp, type TesterCredentials } from "./support/ram-bugs4";

test.use({ trace: "off", screenshot: "off", video: "off", storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "default", retries: 0 });

const loopback = (url: URL) => ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);

type Runtime = {
  web: URL;
  api: URL;
  local: boolean;
  credentials: TesterCredentials;
  membershipId: string;
  headers: Record<string, string>;
  release: () => Promise<void>;
};
type MatterRow = {
  id: string;
  matter_code: string;
  title: string;
  updated_at: string;
  claim_amount_minor: number | null;
  tags: Array<{ id: string; slug: string; name: string }>;
  responsible_lawyer_membership_id: string | null;
};

/** "820412.73" -> 82041273 minor units (the spec only types valid amounts). */
function parseClaimText(text: string): number {
  const [whole, fraction = ""] = text.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required; missing tester setup is a failure, not a skip.`);
  return value;
}

async function runtime(baseURL: string | undefined, request: APIRequestContext): Promise<Runtime> {
  const web = new URL(baseURL ?? required("CASEOPS_WEB_BASE_URL"));
  const local = loopback(web);
  const api = new URL(local ? `http://${web.hostname}:${process.env.CASEOPS_E2E_API_PORT ?? "8000"}`
    : required("PROD_API_BASE_URL"));
  if (!local && (web.origin !== "https://caseops.ai" || api.origin !== "https://api.caseops.ai")) {
    throw new Error("Remote acceptance requires the canonical production origins.");
  }
  const sha = local ? (process.env.CASEOPS_RELEASE_SHA?.trim() || e2eEnv.CASEOPS_RELEASE_SHA)
    : required("CASEOPS_EXPECTED_RELEASE_SHA");
  const release = () => assertPublicReleaseIdentity([`${api.origin}/api/build`, `${web.origin}/api/release-identity`], sha);
  await release();
  const credentials: TesterCredentials = local
    ? { slug: `uday-${randomUUID()}`, email: `ram-${randomUUID()}@example.com`, password: `Synthetic!${randomUUID()}` }
    : { slug: process.env.CASEOPS_RAM_PROD_SLUG?.trim() || "test-legal", email: required("CASEOPS_RAM_PROD_EMAIL"),
      password: required("CASEOPS_RAM_PROD_PASSWORD") };
  if (!local && credentials.slug !== "test-legal") {
    throw new Error("Production acceptance for this workbook runs in the test-legal workspace only.");
  }
  if (local) {
    await json(await request.post(`${api.origin}/api/bootstrap/company`, { headers: noPaidProviderHeaders, data: {
      company_name: "Test Legal LLP", company_slug: credentials.slug, company_type: "law_firm",
      owner_full_name: "Ram Gupta", owner_email: credentials.email, owner_password: credentials.password,
    } }), "Local tester bootstrap");
  }
  const actor = await json<{ access_token: string; company: { slug: string }; membership: { id: string; role: string } }>(
    await request.post(`${api.origin}/api/auth/login`, { headers: noPaidProviderHeaders,
      data: { company_slug: credentials.slug, email: credentials.email, password: credentials.password } }),
    "Tester API login");
  expect(actor.company.slug).toBe(credentials.slug);
  // Creating a firm tag needs matter_access:manage (owners and admins).
  expect(["owner", "admin"], "The test-legal tester must be able to create tags").toContain(actor.membership.role);
  return { web, api, local, credentials, membershipId: actor.membership.id,
    headers: { ...noPaidProviderHeaders, Authorization: `Bearer ${actor.access_token}` }, release };
}

async function findMatterByCode(request: APIRequestContext, rt: Runtime, code: string): Promise<MatterRow | null> {
  const query = new URLSearchParams({ q: code, limit: "50" });
  const page = await json<{ matters: MatterRow[] }>(
    await request.get(`${rt.api.origin}/api/matters/?${query}`, { headers: rt.headers }), "Matter lookup");
  return page.matters.find((m) => m.matter_code === code) ?? null;
}

/** Persistent QA matter in production; a fresh one per local tenant. */
async function qaMatter(request: APIRequestContext, rt: Runtime, code: string, title: string): Promise<MatterRow> {
  const existing = await findMatterByCode(request, rt, code);
  if (existing) return existing;
  return json<MatterRow>(await request.post(`${rt.api.origin}/api/matters/`, { headers: rt.headers, data: {
    title, matter_code: code, practice_area: "Consumer", forum_level: "high_court", status: "intake",
  } }), "QA matter setup");
}

async function readMatter(request: APIRequestContext, rt: Runtime, id: string): Promise<MatterRow> {
  return json<MatterRow>(await request.get(`${rt.api.origin}/api/matters/${id}`, { headers: rt.headers }), "Matter read");
}

/**
 * Search the Matters list through the table's own search box and wait for the
 * server read. (Typing into the filter panel's Search field before the first
 * debounce can be overwritten; that separate race is fixed in PR #684.)
 */
async function searchMatters(page: Page, text: string) {
  const searched = page.waitForResponse((r) => r.request().method() === "GET"
    && r.url().includes("/api/matters/?") && new URL(r.url()).searchParams.get("q") === text);
  await page.getByRole("searchbox", { name: "Search matters" }).fill(text);
  expect((await searched).status()).toBe(200);
  await expect(page.locator("#matter-filter-q")).toHaveValue(text);
}

/** A Matters table body row (rows are clickable, so their role is button). */
function matterRow(page: Page, code: string) {
  return page.locator("tbody tr").filter({ has: page.getByRole("cell", { name: code, exact: true }) });
}

async function chooseRadixOption(page: Page, trigger: ReturnType<Page["getByRole"]>, option: string) {
  await trigger.click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

test("row 2: a Rejected intake does not offer Promote to matter, other statuses keep it", async ({ page, request, baseURL }) => {
  const rt = await runtime(baseURL, request);
  // Intake requests cannot be retired, so production reuses one retained QA
  // request (created through the UI on the first run; residue recorded in the
  // Nov 29 bug ledger entry). Local runs create a fresh one.
  const title = rt.local ? `Uday intake ${stamp("U29")}` : "QA Uday intake promote gate (retained)";
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, rt, rt.credentials);
  await page.goto(`${rt.web.origin}/app/intake`);
  const queue = await json<{ requests: Array<{ id: string; title: string; status: string; promotable: boolean }> }>(
    await request.get(`${rt.api.origin}/api/intake/requests`, { headers: rt.headers }), "Intake queue oracle");
  let intake = rt.local ? undefined : queue.requests.find((r) => r.title === title);
  if (!intake) {
    // An empty queue shows the trigger in the header and in its empty state.
    await page.getByTestId("new-intake-trigger").first().click();
    await page.locator("#intake-title").fill(title);
    await page.locator("#intake-requester-name").fill("Uday Chauhan");
    await page.locator("#intake-description").fill("Consumer complaint to triage before it becomes a matter.");
    const created = page.waitForResponse((r) => r.url().endsWith("/api/intake/requests") && r.request().method() === "POST");
    await page.getByTestId("new-intake-submit").click();
    intake = await json<{ id: string; title: string; status: string; promotable: boolean }>(await created, "Intake create");
    expect(intake.promotable).toBe(true);
  }
  const createdBody = intake;
  // A request left completed or rejected by an earlier run is not promotable.
  const closed = createdBody.status === "rejected" || createdBody.status === "completed";
  expect(createdBody.promotable).toBe(!closed);

  await page.getByRole("button", { name: title }).click();
  const promote = page.getByRole("button", { name: /^Promote to matter$/ });
  if (closed) await expect(promote).toHaveCount(0);
  else await expect(promote).toBeVisible();

  const statusControl = page.getByRole("combobox", { name: "Update status" });
  async function setStatus(label: string) {
    const patched = page.waitForResponse((r) => r.url().endsWith(`/api/intake/requests/${createdBody.id}`)
      && r.request().method() === "PATCH");
    await chooseRadixOption(page, statusControl, label);
    expect((await patched).status()).toBe(200);
    await expect(statusControl).toHaveText(label);
  }

  if (createdBody.status !== "rejected") await setStatus("Rejected");
  await expect(promote).toHaveCount(0);
  // The server agrees: promoting this request is refused.
  const refused = await request.post(`${rt.api.origin}/api/intake/requests/${createdBody.id}/promote`, {
    headers: rt.headers, data: { matter_code: `UDAY-REJ-${randomUUID().slice(0, 8).toUpperCase()}` } });
  expect(refused.status()).toBe(409);
  expect((await refused.json()).detail).toBe("Cannot promote a rejected intake request.");

  // After a reload the Rejected row still offers no Promote action.
  await page.reload();
  await page.getByRole("button", { name: title }).click();
  await expect(statusControl).toHaveText("Rejected");
  await expect(promote).toHaveCount(0);

  await setStatus("Completed");
  await expect(promote).toHaveCount(0);
  for (const label of ["New", "Triaging", "In progress"]) {
    await setStatus(label);
    await expect(promote, `Promote stays available for ${label}`).toBeVisible();
  }
  // Leave the fixture closed so retained runs never look promotable.
  await setStatus("Rejected");
  await expect(promote).toHaveCount(0);
});

test("row 3: tags are created on a matter and filter the Matters list by one or more tags", async ({ page, request, baseURL }) => {
  const rt = await runtime(baseURL, request);
  const run = stamp("U29");
  const prefix = rt.local ? `UDAY-TAG-${randomUUID().slice(0, 6).toUpperCase()}` : "UDAY-QA-TAG";
  const matterA = await qaMatter(request, rt, `${prefix}-A`, "Consumer matter - Trident A");
  const matterB = await qaMatter(request, rt, `${prefix}-B`, "Arbitration matter - Trident B");
  const matterC = await qaMatter(request, rt, `${prefix}-C`, "Untagged matter - Trident C");
  // Production tags are persistent QA names; local tenants start empty.
  const tagNames = ["QA Uday Consumer", "QA Uday Arbitration"];
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, rt, rt.credentials);

  async function addTag(matter: MatterRow, name: string) {
    await page.goto(`${rt.web.origin}/app/matters/${matter.id}`);
    // BUG-029: Overview displays read-only tags; tag management lives inside Edit Matter.
    await expect(page.getByTestId("matter-tags-section")).toBeVisible();
    await page.getByTestId("matter-edit-open").click();
    const editForm = page.getByTestId("matter-edit-form");
    await expect(editForm).toBeVisible();
    const section = editForm.getByTestId("matter-tags-section");
    await expect(section).toBeVisible();
    const chips = section.getByRole("list", { name: "Tags on this matter" });
    // Retained production state from an interrupted run is removed first.
    for (const stale of tagNames) {
      const remove = section.getByRole("button", { name: `Remove tag ${stale}` });
      if (await remove.count()) {
        const removed = page.waitForResponse((r) => r.request().method() === "DELETE" && r.url().includes("/tags/"));
        await remove.click();
        expect((await removed).status()).toBe(204);
        await expect(remove).toHaveCount(0);
      }
    }
    const catalog = await json<{ tags: Array<{ name: string }> }>(
      await request.get(`${rt.api.origin}/api/matter-tags/`, { headers: rt.headers }), "Tag catalog");
    const assigned = page.waitForResponse((r) => r.request().method() === "POST"
      && r.url().endsWith(`/api/matters/${matter.id}/tags`));
    if (catalog.tags.some((tag) => tag.name === name)) {
      await chooseRadixOption(page, section.getByRole("combobox", { name: "Add an existing tag" }), name);
    } else {
      await section.getByLabel("New tag").fill(name);
      await section.getByRole("button", { name: /Create and add/ }).click();
    }
    expect((await assigned).status()).toBe(200);
    await expect(chips).toContainText(name);
    // The chip survives a reload: it is the server's record, not local state.
    await page.reload();
    await expect(page.getByTestId("matter-tags-section").getByRole("list", { name: "Tags on this matter" }))
      .toContainText(name);
  }

  await addTag(matterA, tagNames[0]);
  await addTag(matterB, tagNames[1]);
  expect((await readMatter(request, rt, matterC.id)).tags.map((t) => t.name)).not.toContain(tagNames[0]);

  await page.goto(`${rt.web.origin}/app/matters`);
  await searchMatters(page, prefix);
  await page.getByTestId("matter-filters-toggle").click();
  const tagFilter = page.getByRole("button", { name: "Tag filter" });
  await expect(tagFilter).toBeVisible();

  async function applyTags(names: string[], expectNetwork = true) {
    const catalog = await json<{ tags: Array<{ id: string; name: string }> }>(
      await request.get(`${rt.api.origin}/api/matter-tags/`, { headers: rt.headers }), "Tag catalog");
    const expected = names.map((name) => catalog.tags.find((tag) => tag.name === name)?.id).join(",");
    const listed = expectNetwork
      ? page.waitForResponse((r) => {
          if (r.request().method() !== "GET" || !r.url().includes("/api/matters/?")) return false;
          const params = new URL(r.url()).searchParams;
          return params.get("q") === prefix && params.get("tags") === expected;
        })
      : null;
    await tagFilter.click();
    for (const name of tagNames) {
      const item = page.getByRole("menuitemcheckbox", { name });
      await expect(item, `The Tag filter lists ${name}`).toBeVisible();
      const checked = (await item.getAttribute("aria-checked")) === "true";
      if (checked !== names.includes(name)) await item.click();
    }
    await page.keyboard.press("Escape");
    if (!listed) return null;
    const response = await listed;
    expect(response.status()).toBe(200);
    return response;
  }

  const both = (await applyTags(tagNames, true))!;
  expect(new URL(both.url()).searchParams.get("tags")?.split(",").length).toBe(2);
  await expect(matterRow(page, `${prefix}-A`)).toBeVisible();
  await expect(matterRow(page, `${prefix}-B`)).toBeVisible();
  await expect(matterRow(page, `${prefix}-C`)).toHaveCount(0);
  await expect(tagFilter).toHaveText(/2 tags/);

  // R6 applies tag changes immediately, so returning to [tagNames[0]] may hit React Query cache.
  await applyTags([tagNames[0]], false);
  await expect(matterRow(page, `${prefix}-A`)).toBeVisible();
  await expect(matterRow(page, `${prefix}-B`)).toHaveCount(0);
  await expect(matterRow(page, `${prefix}-A`)).toContainText(tagNames[0]);

  // Removing the tags restores the fixture for the next run and proves removal.
  for (const [matter, name] of [[matterA, tagNames[0]], [matterB, tagNames[1]]] as const) {
    await page.goto(`${rt.web.origin}/app/matters/${matter.id}`);
    await page.getByTestId("matter-edit-open").click();
    const editForm = page.getByTestId("matter-edit-form");
    await expect(editForm).toBeVisible();
    const removed = page.waitForResponse((r) => r.request().method() === "DELETE" && r.url().includes("/tags/"));
    await editForm.getByRole("button", { name: `Remove tag ${name}` }).click();
    expect((await removed).status()).toBe(204);
    await expect(editForm.getByRole("button", { name: `Remove tag ${name}` })).toHaveCount(0);
  }
  expect((await readMatter(request, rt, matterA.id)).tags.map((t) => t.name)).not.toContain(tagNames[0]);
  test.info().annotations.push({ type: "run", description: run });
});

test("row 4: a claim is added in Edit Matter and shows in the portfolio, header, overview and claim filters", async ({ page, request, baseURL }) => {
  const rt = await runtime(baseURL, request);
  const code = rt.local ? `UDAY-CLAIM-${randomUUID().slice(0, 6).toUpperCase()}` : "UDAY-QA-CLAIM";
  const matter = await qaMatter(request, rt, code, "Consumer matter - Trident 200");
  // A run-unique amount: 1,00,000.00 to 9,99,999.99 rupees with paise.
  const minor = 10_000_000 + Math.floor(Math.random() * 89_999_999);
  const rupees = Math.floor(minor / 100);
  const paise = String(minor % 100).padStart(2, "0");
  const typed = `${rupees}.${paise}`;
  const shown = new Intl.NumberFormat("en-IN", {
    style: "currency", currency: "INR",
    minimumFractionDigits: minor % 100 === 0 ? 0 : 2, maximumFractionDigits: minor % 100 === 0 ? 0 : 2,
  }).format(minor / 100);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, rt, rt.credentials);
  await page.goto(`${rt.web.origin}/app/matters/${matter.id}`);

  await page.getByTestId("matter-edit-open").click();
  const amount = page.getByTestId("matter-edit-claim-amount");
  await amount.fill("12.345");
  await expect(page.getByTestId("matter-edit-save")).toBeDisabled();
  await amount.fill(typed);
  await page.getByTestId("matter-edit-claim-currency").selectOption("INR");
  await page.getByTestId("matter-edit-claim-notes").fill(`Principal and interest ${stamp("U29")}`);
  await page.getByLabel("Responsible lawyer").selectOption(rt.membershipId);
  const saved = page.waitForResponse((r) => r.url().endsWith(`/api/matters/${matter.id}`) && r.request().method() === "PATCH");
  await page.getByTestId("matter-edit-save").click();
  const body = await json<MatterRow>(await saved, "Claim save");
  expect(body.claim_amount_minor).toBe(minor);
  expect(body.responsible_lawyer_membership_id).toBe(rt.membershipId);

  await page.reload();
  await expect(page.getByText(shown).first(), "Header and overview show the claim").toBeVisible();
  await expect(page.getByText("Responsible lawyer")).toBeVisible();
  await expect(page.getByText(rt.credentials.email).first()).toBeVisible();

  await page.goto(`${rt.web.origin}/app/matters`);
  await searchMatters(page, code);
  await page.getByTestId("matter-filters-toggle").click();
  async function applyClaim(min: string, max: string) {
    const listed = page.waitForResponse((r) => {
      if (r.request().method() !== "GET" || !r.url().includes("/api/matters/?")) return false;
      const params = new URL(r.url()).searchParams;
      const maxExpected = max ? String(parseClaimText(max)) : null;
      return params.get("q") === code
        && params.get("min_claim_amount_minor") === String(parseClaimText(min))
        && (maxExpected === null ? !params.get("max_claim_amount_minor") : params.get("max_claim_amount_minor") === maxExpected);
    });
    await page.locator("#matter-filter-min-claim").fill(min);
    await page.locator("#matter-filter-max-claim").fill(max);
    return listed;
  }
  const exact = await applyClaim(typed, typed);
  expect(new URL(exact.url()).searchParams.get("min_claim_amount_minor")).toBe(String(minor));
  const row = matterRow(page, code);
  await expect(row).toBeVisible();
  await expect(row, "The Matter portfolio Claim column shows the saved amount").toContainText(shown);

  const above = (minor + 1) / 100;
  await applyClaim(above.toFixed(2), "");
  await expect(row).toHaveCount(0);

  await page.locator("#matter-filter-max-claim").fill("1");
  await page.locator("#matter-filter-min-claim").fill("5");
  await expect(page.getByTestId("matter-claim-filter-error")).toHaveText("Min claim cannot be more than Max claim.");
});

test("[mobile] row 4: the claim and tag controls fit a phone screen", async ({ page, request, baseURL }) => {
  const rt = await runtime(baseURL, request);
  const code = rt.local ? `UDAY-MOB-${randomUUID().slice(0, 6).toUpperCase()}` : "UDAY-QA-CLAIM";
  const matter = await qaMatter(request, rt, code, "Consumer matter - Trident 200");
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, rt, rt.credentials);
  await page.goto(`${rt.web.origin}/app/matters/${matter.id}`);
  await expect(page.getByTestId("matter-tags-section")).toBeVisible();
  await expectNoPageOverflow(page);
  await page.getByTestId("matter-edit-open").click();
  const amount = page.getByTestId("matter-edit-claim-amount");
  await amount.scrollIntoViewIfNeeded();
  await expect(amount).toBeInViewport();
  await expectNoPageOverflow(page);
  await page.goto(`${rt.web.origin}/app/matters`);
  await showListFilters(page, "matter");
  await page.getByRole("button", { name: "Tag filter" }).click();
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  const box = await menu.boundingBox();
  expect(box && box.x >= 0 && box.x + box.width <= 390, "The tag menu stays on screen").toBe(true);
});
