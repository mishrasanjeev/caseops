/**
 * UX rework follow-ups (owner decisions of 5 December 2026; FT-147, SEC-038):
 * browser proof on the loopback stack.
 *
 *  - An ethical wall also keeps the client from the walled colleague: the
 *    Clients page, the search box and the client's own address.
 *  - Ask Workspace keeps cleared conversations under "Earlier conversations",
 *    and an earlier conversation opens to read only.
 *  - Below 1024 px the Matters and Notices filters open from a Filters button
 *    that counts the filters in force; at 1024 px and wider nothing changed.
 *  - The search box offers "New matter", and the form opens even when the
 *    Matters page is already on screen.
 *  - Dispose matter and Reopen matter are in "Matter actions" in the matter
 *    header, on every matter page, and no longer on the summary card.
 *  - Admin opens on people, roles and teams; Audit trail export, Storage and
 *    Enterprise readiness have pages of their own.
 *  - A page opened by a link is on screen only once its title has arrived,
 *    and its head is never shown in part (11 December 2026).
 *
 * Every case creates its own tenant, so nothing here can run against
 * production; the titles say so.
 */
import { randomUUID } from "node:crypto";

import { expect, test, type APIResponse, type Locator, type Page, type Response } from "@playwright/test";

import { apiBaseUrl } from "./support/env";
import { loadAxeBuilder } from "./support/external-journey-loaders";
import { showListFilters } from "./support/list-filters";
import { expectMatterLifecycleOffered, openMatterLifecycle } from "./support/matter-menu";
import { expectNothingOffScreenSideways } from "./support/overflow";
import { dismissToast, holdToastFullyShown } from "./support/toasts";

type Tenant = { slug: string; email: string; password: string; headers: Record<string, string> };

const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];
const LAPTOP = { width: 1366, height: 800 };
const TABLET = { width: 820, height: 1100 };

function requireLoopback(value: string): void {
  const url = new URL(value);
  if (url.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) {
    throw new Error("This spec creates tenants: loopback only.");
  }
}

async function body<T>(response: APIResponse | Response, label: string): Promise<T> {
  expect(response.ok(), `${label} must succeed (status ${response.status()}).`).toBe(true);
  return (await response.json()) as T;
}

async function freshTenant(page: Page): Promise<Tenant> {
  requireLoopback(apiBaseUrl);
  const slug = `uxfu-${randomUUID()}`;
  const email = `${slug}@example.com`;
  const password = `Synthetic!${randomUUID()}`;
  const actor = await body<{ access_token: string }>(
    await page.request.post(`${apiBaseUrl}/api/bootstrap/company`, {
      data: {
        company_name: "UX rework follow-up proof",
        company_slug: slug,
        company_type: "law_firm",
        owner_full_name: "Follow-up Proof Owner",
        owner_email: email,
        owner_password: password,
      },
    }),
    "Fresh isolated tenant",
  );
  return { slug, email, password, headers: { Authorization: `Bearer ${actor.access_token}` } };
}

async function signIn(page: Page, tenant: Pick<Tenant, "slug" | "email" | "password">): Promise<void> {
  await page.goto("/sign-in");
  await page.locator("#email").fill(tenant.email);
  await page.locator("#company-slug").fill(tenant.slug);
  await page.locator("#password").fill(tenant.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL(/\/app(?:[/?]|$)/);
  await expect(page.getByRole("heading", { name: /Good to have you back/ })).toBeVisible();
}

async function newMatter(
  page: Page,
  tenant: Tenant,
  title: string,
  extra: Record<string, unknown> = {},
): Promise<{ id: string; code: string }> {
  const matter = await body<{ id: string; matter_code: string }>(
    await page.request.post(`${apiBaseUrl}/api/matters/`, {
      headers: tenant.headers,
      data: {
        matter_code: `UXFU-${randomUUID().slice(0, 8)}`,
        title,
        practice_area: "Commercial",
        forum_level: "high_court",
        court_name: "Delhi High Court",
        status: "active",
        ...extra,
      },
    }),
    "Matter",
  );
  return { id: matter.id, code: matter.matter_code };
}

async function newClient(page: Page, tenant: Tenant, name: string, matterId: string): Promise<string> {
  const client = await body<{ id: string }>(
    await page.request.post(`${apiBaseUrl}/api/clients/`, {
      headers: tenant.headers,
      data: { name, client_type: "corporate" },
    }),
    `Client ${name}`,
  );
  // Policy A3 (BUG-013): verify client KYC via the real HTTP workflow before linking to a matter.
  const pan = await body<{ id: string }>(
    await page.request.post(`${apiBaseUrl}/api/clients/${client.id}/kyc/documents`, {
      headers: tenant.headers,
      multipart: {
        document_type: "pan",
        file: {
          name: "synthetic-qa-pan.pdf",
          mimeType: "application/pdf",
          buffer: Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"),
        },
      },
    }),
    `Upload synthetic KYC PAN for ${name}`,
  );
  const aadhaar = await body<{ id: string }>(
    await page.request.post(`${apiBaseUrl}/api/clients/${client.id}/kyc/documents`, {
      headers: tenant.headers,
      multipart: {
        document_type: "aadhaar_masked",
        file: {
          name: "synthetic-qa-aadhaar-masked.png",
          mimeType: "image/png",
          buffer: Buffer.from(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p5sAAAAASUVORK5CYII=",
            "base64",
          ),
        },
      },
    }),
    `Upload synthetic KYC masked Aadhaar for ${name}`,
  );
  const kycDocIds = [pan.id, aadhaar.id];
  await body(
    await page.request.post(`${apiBaseUrl}/api/clients/${client.id}/kyc/submit`, {
      headers: tenant.headers,
      data: { documents: [] },
    }),
    `Submit synthetic KYC for ${name}`,
  );
  for (const docId of kycDocIds) {
    const opened = await page.request.get(
      `${apiBaseUrl}/api/clients/${client.id}/kyc/documents/${docId}/download?inline=true`,
      { headers: tenant.headers },
    );
    expect(opened.status(), `Open KYC document for ${name}`).toBe(200);
  }
  await body(
    await page.request.post(`${apiBaseUrl}/api/clients/${client.id}/kyc/verify`, {
      headers: tenant.headers,
      data: { reviewed_document_ids: kycDocIds },
    }),
    `Verify synthetic KYC for ${name}`,
  );
  await body(
    await page.request.post(`${apiBaseUrl}/api/matters/${matterId}/clients`, {
      headers: tenant.headers,
      data: { client_id: client.id },
    }),
    `Link ${name} to its matter`,
  );
  return client.id;
}

/** Types into the search box and waits for the answer to exactly these words. */
async function searchFor(page: Page, words: string): Promise<Locator> {
  await page.getByRole("combobox", { name: "Search the workspace" }).fill(words);
  const panel = page.getByTestId("workspace-search-results");
  await expect(panel).toHaveAttribute("data-query", words);
  await expect(panel).toHaveAttribute("aria-busy", "false");
  return page.getByRole("listbox", { name: "Search results" });
}

async function expectAccessible(page: Page, label: string): Promise<void> {
  // axe reads colours as they are at that instant. A fade, or a button still
  // easing out of its disabled look, gives it a blend that fails the contrast
  // rule for a moment. Scan the page at rest. Spinners never end, so wait only
  // for animations that do, and not for long.
  await page.evaluate(async () => {
    const finite = document.getAnimations().filter((animation) => {
      const timing = animation.effect?.getTiming();
      return timing !== undefined && Number.isFinite(timing.iterations ?? 1);
    });
    await Promise.race([
      Promise.allSettled(finite.map((animation) => animation.finished)),
      new Promise((resolve) => setTimeout(resolve, 1500)),
    ]);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  // When a link is followed before its prefetch has come back, the router
  // draws the new page with an empty head for a moment before the real one.
  // The page must get its title, and it is scanned once it has it.
  await expect(page, `${label} must have a title`).toHaveTitle(/\S/);
  const results = await new (loadAxeBuilder())({ page }).withTags(AXE_TAGS).analyze();
  const blocking = results.violations
    .filter((violation) => violation.impact === "critical" || violation.impact === "serious")
    .map((violation) => ({
      rule: violation.id,
      help: violation.help,
      nodes: violation.nodes.slice(0, 5).map((node) => node.target.join(" ")),
    }));
  expect.soft(blocking, `${label} must have no serious or critical accessibility violation`).toEqual([]);
  expect(results.passes.length, `${label}: rules were evaluated`).toBeGreaterThan(10);
}

type HeadNote = { at: number; title: string; viewportTags: boolean; heading: string | null };
type TitleHold = { held: number; releasedAt: number; notes: HeadNote[] };

/**
 * Answers the app's page requests as a slow connection can: a link prefetch
 * gets no answer, and whatever follows the viewport tags in a page's answer
 * (its title and description) arrives `holdMs` after the rest. Every change
 * to the document is noted with what its head held at that moment.
 */
async function holdPageTitlesBack(page: Page, holdMs: number): Promise<void> {
  await page.addInitScript((ms: number) => {
    const hold: TitleHold = { held: 0, releasedAt: 0, notes: [] };
    (window as unknown as { __titleHold: TitleHold }).__titleHold = hold;
    const send = window.fetch.bind(window);
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      if (headers.get("rsc") !== "1") return send(input, init);
      if (headers.has("next-router-prefetch")) throw new TypeError("Failed to fetch");
      const answer = await send(input, init);
      const text = await answer.text();
      const viewportRow = text.indexOf('"name":"viewport"');
      const cut = viewportRow < 0 ? 0 : text.indexOf("\n", viewportRow) + 1;
      const titleFollows = cut > 0 && text.slice(cut).includes('["$","title"');
      const encoder = new TextEncoder();
      const parts = new ReadableStream<Uint8Array>({
        async start(controller) {
          if (titleFollows) {
            controller.enqueue(encoder.encode(text.slice(0, cut)));
            hold.held += 1;
            await new Promise((resolve) => setTimeout(resolve, ms));
            hold.releasedAt = performance.now();
          }
          controller.enqueue(encoder.encode(text.slice(titleFollows ? cut : 0)));
          controller.close();
        },
      });
      // `window.Response`: this file imports Playwright's Response type under
      // the bare name, and this function runs in the page.
      const held = new window.Response(parts, { status: answer.status, statusText: answer.statusText, headers: answer.headers });
      Object.defineProperty(held, "url", { value: answer.url });
      Object.defineProperty(held, "redirected", { value: answer.redirected });
      return held;
    };
    new MutationObserver(() => {
      hold.notes.push({
        at: performance.now(),
        title: document.title,
        viewportTags: document.querySelector('meta[name="viewport"]') !== null,
        heading: document.querySelector("main h1")?.textContent ?? null,
      });
    }).observe(document, { childList: true, subtree: true });
  }, holdMs);
}

test("[local-only] an ethical wall also keeps the client from the walled colleague, on Clients, in search and by address", async ({ page, browser }) => {
  const tenant = await freshTenant(page);
  const word = `Kingfisher${randomUUID().slice(0, 6)}`;
  const walledMatter = await newMatter(page, tenant, "Takeover defence");
  const openMatter = await newMatter(page, tenant, "Supply dispute");
  const hiddenName = `${word} Holdings`;
  const hiddenId = await newClient(page, tenant, hiddenName, walledMatter.id);
  const seenName = `Sparrow${randomUUID().slice(0, 6)} Textiles`;
  const seenId = await newClient(page, tenant, seenName, openMatter.id);
  // An admin: a wall binds admins too, and an admin may open every client page.
  const colleagueEmail = `admin-${randomUUID()}@example.com`;
  const colleaguePassword = `Synthetic!${randomUUID()}`;
  const colleague = await body<{ membership_id: string }>(
    await page.request.post(`${apiBaseUrl}/api/companies/current/users`, {
      headers: tenant.headers,
      data: { full_name: "Walled Admin", email: colleagueEmail, role: "admin", password: colleaguePassword },
    }),
    "Colleague",
  );
  await body(
    await page.request.post(`${apiBaseUrl}/api/matters/${walledMatter.id}/access/walls`, {
      headers: tenant.headers,
      data: { excluded_membership_id: colleague.membership_id, reason: "Acts for the other side." },
    }),
    "Ethical wall",
  );

  // Positive control: the owner sees both clients, on the page and in search.
  await page.setViewportSize(LAPTOP);
  await signIn(page, tenant);
  await page.goto("/app/clients");
  await expect(page.getByTestId(`client-card-${hiddenId}`)).toContainText(hiddenName);
  await expect(page.getByTestId(`client-card-${seenId}`)).toContainText(seenName);
  const ownerList = await searchFor(page, word);
  await expect(ownerList.getByRole("group", { name: "Clients" }).getByRole("option")).toHaveText([new RegExp(hiddenName)]);

  // The walled colleague: the client list the server sends does not hold it.
  const context = await browser.newContext({ viewport: LAPTOP });
  const theirs = await context.newPage();
  await signIn(theirs, { slug: tenant.slug, email: colleagueEmail, password: colleaguePassword });
  const listed = theirs.waitForResponse(
    (response) => new URL(response.url()).pathname === "/api/clients/" && response.request().method() === "GET",
  );
  await theirs.goto("/app/clients");
  const sent = await (await listed).text();
  expect(sent, "the client they can open did arrive").toContain(seenId);
  expect(sent).not.toContain(hiddenId);
  expect(sent).not.toContain(word);
  await expect(theirs.getByTestId(`client-card-${seenId}`)).toContainText(seenName);
  await expect(theirs.getByTestId(`client-card-${hiddenId}`)).toHaveCount(0);
  await expect(theirs.locator("main")).not.toContainText(word);

  // Search by the hidden client's own name finds no client.
  const theirList = await searchFor(theirs, word);
  await expect(theirList.getByRole("group", { name: "Clients" })).toHaveCount(0);
  await expect(theirs.getByText(`No matching records found for “${word}”.`)).toBeVisible();

  // Its address answers like a client that does not exist.
  const probed = theirs.waitForResponse((response) => new URL(response.url()).pathname === `/api/clients/${hiddenId}`);
  await theirs.goto(`/app/clients/${hiddenId}`);
  expect((await probed).status()).toBe(404);
  await expect(theirs.getByText("Could not load client")).toBeVisible();
  await expect(theirs.locator("main")).not.toContainText(word);

  // A conflict check still finds the match. They are told a record they
  // cannot open matched, and are offered no decision on it; the answer the
  // server sent names neither the client nor the walled matter.
  // (A new matter against that party, so the check is the matter's current one.)
  const checkMatter = await newMatter(page, tenant, "Fresh instruction", { opposing_party: hiddenName });
  await theirs.goto(`/app/matters/${checkMatter.id}`);
  const card = theirs.getByTestId("matter-conflict-card");
  await card.getByTestId("conflict-run-open").click();
  await theirs.getByTestId("conflict-run-opposing").fill(hiddenName);
  const scanned = theirs.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === `/api/matters/${checkMatter.id}/conflict-checks` &&
      response.request().method() === "POST",
  );
  await theirs.getByTestId("conflict-run-submit").click();
  const scan = await scanned;
  expect(scan.status()).toBe(200);
  const answer = await scan.text();
  expect(answer).not.toContain(hiddenId);
  expect(answer).not.toContain(walledMatter.id);
  expect(answer).not.toContain(walledMatter.code);
  expect((JSON.parse(answer) as { candidates: { id: string }[] }).candidates.map((row) => row.id)).toEqual(["hidden"]);
  await expect(card.getByTestId("conflict-status-pending")).toBeVisible();
  await expect(card.getByTestId("conflict-hidden-match")).toHaveText(/A record you cannot open.*Ask the workspace owner to review this check\./);
  await expect(card.getByTestId("conflict-review-hidden-match")).toBeVisible();
  for (const decision of ["conflict-resolve-clear", "conflict-resolve-conflict", "conflict-resolve-waive"]) {
    await expect(card.getByTestId(decision)).toHaveCount(0);
  }
  await context.close();

  // The owner reads the same check whole and can decide it.
  await page.goto(`/app/matters/${checkMatter.id}`);
  const ownerCard = page.getByTestId("matter-conflict-card");
  await expect(ownerCard).toContainText(hiddenName);
  await expect(ownerCard.getByTestId("conflict-hidden-match")).toHaveCount(0);
  await expect(ownerCard.getByTestId("conflict-resolve-clear")).toBeVisible();
});

test("[local-only] Ask Workspace keeps a cleared conversation under Earlier conversations, and it opens to read only", async ({ page }) => {
  const tenant = await freshTenant(page);
  await body(
    await page.request.patch(`${apiBaseUrl}/api/admin/tenant-ai-policy`, {
      headers: tenant.headers,
      data: {
        expected_version: 1,
        workspace_assistant_enabled: true,
        assistant_retention_days: 30,
        allowed_models_assistant: ["caseops-mock-1"],
      },
    }),
    "Enable the assistant for this workspace",
  );
  await page.setViewportSize(LAPTOP);
  await signIn(page, tenant);
  await page.goto("/app/assistant");

  const started = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/api/workspace-assistant/sessions" && response.request().method() === "POST",
  );
  await page.getByTestId("assistant-use-whole-workspace").click();
  const first = await body<{ id: string; title: string }>(await started, "Start the conversation");
  const recent = page.getByTestId("assistant-recent-conversations");
  await expect(recent.getByRole("button", { name: first.title, exact: true })).toBeVisible();
  await expect(page.getByTestId("assistant-earlier-conversations")).toHaveCount(0);

  // Clearing it moves it out of the working list.
  const archived = page.waitForResponse(
    (response) => new URL(response.url()).pathname === `/api/workspace-assistant/sessions/${first.id}/archive`,
  );
  await page.getByRole("button", { name: "Clear scope", exact: true }).click();
  await body(await archived, "Clear the conversation");
  await expect(recent).toHaveCount(0);
  const toggle = page.getByRole("button", { name: "Earlier conversations (1)", exact: true });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("button", { name: first.title, exact: true })).toHaveCount(0);

  // The same after a reload: the server keeps the two lists apart.
  await page.reload();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByTestId("assistant-recent-conversations")).toHaveCount(0);
  await toggle.click();
  const earlier = page.getByTestId("assistant-earlier-conversations");
  await expect(earlier).toContainText("Conversations you cleared.");
  await earlier.getByRole("button", { name: first.title, exact: true }).click();

  // Read only: the server would refuse a question, so none is offered.
  const note = page.getByTestId("assistant-earlier-note");
  await expect(note).toContainText("This is an earlier conversation, kept to read and download.");
  await expect(page.getByRole("textbox", { name: "Ask this workspace" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Ask", exact: true })).toHaveCount(0);
  await expect(page.getByTestId("assistant-download-pdf")).toBeEnabled();
  await expectAccessible(page, "Ask Workspace with an earlier conversation open");

  // A new conversation from it takes questions and is listed as in use.
  const again = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/api/workspace-assistant/sessions" && response.request().method() === "POST",
  );
  await note.getByRole("button", { name: "Start a new conversation", exact: true }).click();
  const second = await body<{ id: string; title: string; status: string }>(await again, "Start a new conversation");
  expect(second.id).not.toBe(first.id);
  expect(second.status).toBe("active");
  expect(second.title, "the new conversation keeps the earlier one's name").toBe(first.title);
  await expect(page.getByRole("textbox", { name: "Ask this workspace" })).toBeVisible();
  await expect(page.getByTestId("assistant-recent-conversations").getByRole("button", { name: second.title, exact: true })).toHaveCount(1);
  await expect(page.getByTestId("assistant-earlier-count")).toHaveText("(1)");
});

test("[local-only] on a tablet the Matters and Notices filters open from a Filters button, and a laptop is unchanged", async ({ page }) => {
  const tenant = await freshTenant(page);
  const matter = await newMatter(page, tenant, "Filters proof matter");
  await page.setViewportSize(TABLET);
  await signIn(page, tenant);

  // R6 Matters: single search box and Filters button come first; filters apply immediately with chips.
  await page.goto("/app/matters");
  await expect(page.getByRole("link", { name: matter.code, exact: true })).toBeVisible();
  const toggle = page.getByTestId("matter-filters-toggle");
  await expect(toggle).toHaveText("Filters");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByTestId("matter-filter-grid")).toBeHidden();
  await expect(page.getByRole("searchbox", { name: "Search matters" })).toBeVisible();
  const tableTop = (await page.locator("table").first().boundingBox())!.y;
  expect(tableTop, "the list starts on the first screen").toBeLessThan(TABLET.height);

  await showListFilters(page, "matter");
  const grid = page.getByTestId("matter-filter-grid");
  await expect(grid).toBeVisible();
  for (const label of ["Matter status filter", "Forum filter", "Tag filter", "Min claim", "Max claim"]) {
    await expect(page.getByLabel(label)).toBeVisible();
  }
  await expectNothingOffScreenSideways(page.locator("#matter-filters"), "Matters filters on a tablet");
  await expectAccessible(page, "Matters with the filters open on a tablet");

  // A refused range keeps the filters open on its message immediately.
  await page.getByLabel("Min claim").fill("500");
  await page.getByLabel("Max claim").fill("100");
  await expect(page.getByTestId("matter-claim-filter-error")).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");

  // A valid range applies immediately, updates the badge + removable chips, and Done closes the panel.
  const filtered = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      url.pathname === "/api/matters/" &&
      url.searchParams.get("min_claim_amount_minor") === "50000" &&
      url.searchParams.get("max_claim_amount_minor") === "100000"
    );
  });
  await page.getByLabel("Max claim").fill("1000");
  expect((await filtered).status()).toBe(200);
  await expect(toggle).toHaveText("Filters (2)");
  await page.getByTestId("matter-filters-done").click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(grid).toBeHidden();
  await expect(page.getByText("No matters match this search or these filters.")).toBeVisible();
  await page.getByRole("button", { name: "Reset filters", exact: true }).click();
  await expect(toggle).toHaveText("Filters");
  await expect(page.getByRole("link", { name: matter.code, exact: true })).toBeVisible();

  // Notices: Search stays; the other five filters open from the button.
  await page.goto("/app/notices");
  await expect(page.getByRole("heading", { level: 1, name: "Notices", exact: true })).toBeVisible();
  const noticeToggle = page.getByTestId("notice-filters-toggle");
  await expect(noticeToggle).toHaveText("Filters");
  await expect(page.locator("#notice-search")).toBeVisible();
  for (const id of ["#notice-status-filter", "#notice-matter-filter", "#notice-owner-filter", "#notice-due-from", "#notice-due-to"]) {
    await expect(page.locator(id)).toBeHidden();
  }
  await showListFilters(page, "notice");
  for (const id of ["#notice-status-filter", "#notice-matter-filter", "#notice-owner-filter", "#notice-due-from", "#notice-due-to"]) {
    await expect(page.locator(id)).toBeVisible();
  }
  await expectNothingOffScreenSideways(page.getByRole("group", { name: "Notice filters" }), "Notices filters on a tablet");
  await page.locator("#notice-status-filter").fill("Closed");
  await page.locator("#notice-due-from").fill("2026-12-01");
  await expect(noticeToggle).toHaveText("Filters (2)");
  await noticeToggle.click();
  await expect(page.locator("#notice-status-filter")).toBeHidden();
  await expect(noticeToggle).toHaveText("Filters (2)");

  // R7: both Matters and Notices use the on-demand Filters toggle at all widths so the list stays first.
  await page.setViewportSize(LAPTOP);
  await expect(noticeToggle).toBeVisible();
  await expect(page.locator("#notice-status-filter")).toBeHidden();
  await showListFilters(page, "notice");
  await expect(page.locator("#notice-status-filter")).toBeVisible();
  await page.goto("/app/matters");
  await showListFilters(page, "matter");
  await expect(page.getByTestId("matter-filter-grid")).toBeVisible();
  await expect(page.getByLabel("Matter status filter")).toBeVisible();
});

test("[mobile][local-only] on a phone the matter list comes first and Filters opens above it", async ({ page }) => {
  const tenant = await freshTenant(page);
  const matter = await newMatter(page, tenant, "Phone filters proof");
  await signIn(page, tenant);
  await page.goto("/app/matters");
  await expect(page.getByText(matter.code, { exact: true }).first()).toBeVisible();

  const toggle = page.getByTestId("matter-filters-toggle");
  await expect(toggle).toBeVisible();
  await expect(toggle).toBeInViewport();
  await expect(page.getByTestId("matter-filter-grid")).toBeHidden();
  const box = (await toggle.boundingBox())!;
  expect(box.height, "a thumb-sized button").toBeGreaterThanOrEqual(40);

  await showListFilters(page, "matter");
  await expectNothingOffScreenSideways(page.locator("#matter-filters"), "Matters filters on a phone");
  await page.getByLabel("Min claim").fill("500");
  await expect(toggle).toHaveText("Filters (1)");
  await page.getByTestId("matter-filters-done").click();
  await expect(page.getByTestId("matter-filter-grid")).toBeHidden();
  await expectAccessible(page, "Matters on a phone with a filter in force");
});

test("[local-only] the search box offers New matter and opens the form, also from the Matters page itself", async ({ page }) => {
  const tenant = await freshTenant(page);
  await newMatter(page, tenant, "Search action proof");
  await page.setViewportSize(LAPTOP);
  await signIn(page, tenant);

  // From Home: the action is listed first and opens the form on Matters.
  const list = await searchFor(page, "new matter");
  await expect(list.getByRole("group", { name: "Actions" }).getByRole("option")).toHaveText([/^New matter/]);
  await expect(list.getByRole("option").first()).toContainText("New matter");
  await list.getByRole("option", { name: /^New matter/ }).click();
  const dialog = page.getByRole("dialog", { name: "New matter" });
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(/\/app\/matters$/);
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(dialog).toBeHidden();
  // A closed form hands focus back to the New matter button a moment after it
  // has gone. Typing in the search box before that loses the box its focus,
  // and the results close with it. A person cannot type that fast; a test can.
  await expect(page.getByTestId("new-matter-trigger")).toBeFocused();

  // Already on Matters: the same action opens it again, by keyboard, and the
  // address is left clean so a reload does not reopen it.
  await page.getByRole("combobox", { name: "Search the workspace" }).fill("new mat");
  const panel = page.getByTestId("workspace-search-results");
  await expect(panel).toHaveAttribute("data-query", "new mat");
  await expect(panel).toHaveAttribute("aria-busy", "false");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(/\/app\/matters$/);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Matters", exact: true })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // Letters from inside its words do not call the action up.
  const other = await searchFor(page, "ter");
  await expect(other.getByRole("group", { name: "Actions" })).toHaveCount(0);
});

test("[local-only] Dispose matter and Reopen matter are in Matter actions on every matter page, not on the summary card", async ({ page }) => {
  const tenant = await freshTenant(page);
  const matter = await newMatter(page, tenant, "Matter menu proof");
  await page.setViewportSize(LAPTOP);
  await signIn(page, tenant);
  await page.goto(`/app/matters/${matter.id}`);
  await expect(page.getByRole("heading", { level: 1, name: "Matter menu proof" })).toBeVisible();

  // Nothing on the page disposes in one press; the menu is in the header.
  await expect(page.getByRole("button", { name: /^Dispose/ })).toHaveCount(0);
  const menu = page.getByTestId("matter-menu");
  await expect(menu).toHaveText("Matter actions");
  await expect(menu).toHaveAttribute("aria-expanded", "false");

  // By keyboard: open the menu, verify R6 Set status options + Dispose matter.
  await menu.focus();
  await page.keyboard.press("Enter");
  const item = page.getByRole("menuitem", { name: "Dispose matter", exact: true });
  await expect(item).toBeVisible();
  await expect(page.getByRole("menuitem")).toHaveCount(4);
  for (const statusName of ["Intake", "Active", "On hold"]) {
    await expect(page.getByRole("menuitem", { name: statusName, exact: true })).toBeVisible();
  }
  await expectAccessible(page, "A matter with Matter actions open");
  await page.keyboard.press("Escape");
  await expect(item).toBeHidden();

  // An edit left open ends when the matter is disposed from the menu.
  await page.getByTestId("matter-edit-open").click();
  await expect(page.getByTestId("matter-edit-claim-amount")).toBeVisible();
  await openMatterLifecycle(page, "dispose");
  await page.getByTestId("matter-lifecycle-reason").fill("Final order received; follow-up proof disposes its own matter.");
  const disposed = page.waitForResponse(
    (response) => new URL(response.url()).pathname === `/api/matters/${matter.id}/lifecycle/status` && response.request().method() === "PATCH",
  );
  await page.getByTestId("matter-lifecycle-confirm").click();
  expect((await body<{ status: string }>(await disposed, "Dispose through the menu")).status).toBe("disposed");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(menu).toBeFocused();
  await expect(page.getByTestId("matter-edit-claim-amount")).toHaveCount(0);
  await expect(page.getByTestId("matter-edit-open")).toHaveCount(0);
  await expectMatterLifecycleOffered(page, "reopen");
  await expect(page.getByRole("menuitem", { name: "Dispose matter" })).toHaveCount(0);

  // The menu is on the other matter pages too; reopen from Documents.
  await page.goto(`/app/matters/${matter.id}/documents`);
  await openMatterLifecycle(page, "reopen");
  await page.getByTestId("matter-lifecycle-reason").fill("Fresh instructions received; reopening the proof matter.");
  const reopened = page.waitForResponse(
    (response) => new URL(response.url()).pathname === `/api/matters/${matter.id}/lifecycle/status` && response.request().method() === "PATCH",
  );
  await page.getByTestId("matter-lifecycle-confirm").click();
  expect((await body<{ status: string }>(await reopened, "Reopen through the menu")).status).toBe("intake");
  await expectMatterLifecycleOffered(page, "dispose");
});

test("[local-only] Admin opens on people, roles and teams, and audit export, storage and readiness have pages of their own", async ({ page }) => {
  const tenant = await freshTenant(page);
  await page.setViewportSize(LAPTOP);
  await signIn(page, tenant);
  await page.goto("/app/admin");
  await expect(page.getByRole("heading", { level: 1, name: "Admin", exact: true })).toBeVisible();

  // People, roles and teams are the first thing on the page.
  const groups = page.locator("main section[data-testid^='admin-']");
  await expect(groups.first()).toHaveAttribute("data-testid", "admin-people");
  const people = page.getByTestId("admin-people");
  await expect(people.getByRole("heading", { level: 2 })).toHaveText("People, roles and teams");
  await expect(people.getByRole("link")).toHaveText(["Employees", "Roles", "Manage teams"]);
  const first = (await people.boundingBox())!;
  expect(first.y + first.height, "on the first screen").toBeLessThan(LAPTOP.height);
  for (const moved of ["download-audit-export", "storage-governance-card"]) {
    await expect(page.getByTestId(moved)).toHaveCount(0);
  }
  await expect(page.getByText("SSO / SCIM")).toHaveCount(0);
  await expectAccessible(page, "Admin");

  // The whole card answers a press, not only its words.
  const card = people.locator("li").filter({ has: page.getByRole("link", { name: "Roles", exact: true }) });
  const cardBox = (await card.boundingBox())!;
  await page.mouse.click(cardBox.x + cardBox.width - 12, cardBox.y + cardBox.height - 12);
  await expect(page).toHaveURL(/\/app\/admin\/roles$/);
  await page.goto("/app/admin");

  // Audit trail export: on its own page, and the default JSONL file is
  // saved. (This step is how the missing ".jsonl" in the download helper was
  // found on 5 December 2026: the request succeeded and nothing was saved.)
  await page.getByRole("link", { name: "Audit export", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/admin\/audit-export$/);
  await expect(page.getByRole("heading", { level: 1, name: "Audit trail export" })).toBeVisible();
  const exported = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/admin/audit/export");
  const download = page.waitForEvent("download");
  await page.getByTestId("download-audit-export").click();
  expect((await exported).status()).toBe(200);
  expect((await download).suggestedFilename()).toMatch(/\.jsonl$/);
  // The page is checked with the green "downloaded" notice on screen and
  // fully shown: one that is still fading reads lighter than its colours.
  // It is then closed, so it cannot fade out under the next page's check.
  const downloaded = page.locator("[data-sonner-toast]");
  await holdToastFullyShown(downloaded);
  await expectAccessible(page, "Audit trail export");
  await dismissToast(downloaded);
  await page.getByRole("link", { name: "Back to admin", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/admin$/);

  // Storage: the same figures and the same quota box.
  await page.getByRole("link", { name: "Storage", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Storage" })).toBeVisible();
  const storage = page.getByTestId("storage-governance-card");
  await expect(storage).toContainText("Used");
  await expect(storage.getByTestId("storage-quota-input")).toBeVisible();
  await expectAccessible(page, "Storage");

  // Enterprise readiness.
  await page.goto("/app/admin");
  await page.getByRole("link", { name: "Enterprise readiness", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Enterprise readiness" })).toBeVisible();
  await expect(page.getByText("SSO / SCIM")).toBeVisible();
  await expectAccessible(page, "Enterprise readiness");

  // Nothing runs off a small phone on any of the four pages.
  await page.setViewportSize({ width: 360, height: 800 });
  for (const path of ["/app/admin", "/app/admin/audit-export", "/app/admin/storage", "/app/admin/readiness"]) {
    await page.goto(path);
    await expect(page.locator("main h1").first()).toBeVisible();
    await expectNothingOffScreenSideways(page.locator("main"), `${path} at 360 px`);
  }
});

test("[local-only] a page opened by a link is on screen only once its title has arrived, and its head is never shown in part", async ({ page }) => {
  const tenant = await freshTenant(page);
  await page.setViewportSize(LAPTOP);
  await signIn(page, tenant);
  // A link followed before its prefetch has come back, on a connection that
  // delivers the page's title a little after the page. A page drawn before
  // its title has arrived shows the address in the browser tab, and a head
  // drawn in part keeps the title out for a further third of a second.
  await holdPageTitlesBack(page, 400);
  for (const [link, heading] of [
    ["Enterprise readiness", "Enterprise readiness"],
    ["Storage", "Storage"],
    ["Audit export", "Audit trail export"],
  ] as const) {
    await page.goto("/app/admin");
    await expect(page.getByRole("heading", { level: 1, name: "Admin", exact: true })).toBeVisible();
    await page.evaluate(() => {
      (window as unknown as { __titleHold: TitleHold }).__titleHold.notes.length = 0;
    });
    await page.getByRole("link", { name: link, exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
    await expect(page).toHaveTitle(/^Workspace\b/);
    const hold = await page.evaluate(() => (window as unknown as { __titleHold: TitleHold }).__titleHold);
    expect(hold.held, `${heading}: the title was held back from one answer`).toBe(1);
    expect(hold.releasedAt, `${heading}: the held title was let through`).toBeGreaterThan(0);
    expect(
      hold.notes.filter((note) => note.heading === heading && note.at < hold.releasedAt).length,
      `${heading}: changes to the page while it was on screen and its title had not arrived`,
    ).toBe(0);
    expect(
      hold.notes.filter((note) => note.viewportTags && note.title === "").length,
      `${heading}: changes to the page while it had its viewport tags and no title`,
    ).toBe(0);
  }
});
