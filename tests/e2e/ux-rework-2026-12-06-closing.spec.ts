/**
 * UX rework, closing items (6 December 2026; FT-137, FT-141, FT-142, FT-144,
 * FT-149): browser proof on the loopback stack.
 *
 *  - The search box lists notices from the Notices register and opens the
 *    Notices page on the one picked, shown first and marked, also when that
 *    page is already open; a New notice action opens its form. A notice on a
 *    matter the person is walled from is not listed and cannot be opened by
 *    its id.
 *  - Below 1024 px the Hearings date filter and the Intake status tiles open
 *    from a Filters button; a laptop is unchanged. The Intake "All" tile keeps
 *    counting the whole queue, and a priority reads in words.
 *  - An empty page says in one sentence what appears there and gives one
 *    button to a person who may add the first one.
 *  - The matter Overview shows the three latest documents.
 *
 * Every case creates its own tenant, so nothing here can run against
 * production; the titles say so.
 */
import { randomUUID } from "node:crypto";

import { expect, test, type APIResponse, type Locator, type Page, type Response } from "@playwright/test";

import { apiBaseUrl } from "./support/env";
import { loadAxeBuilder } from "./support/external-journey-loaders";
import { showListFilters } from "./support/list-filters";
import { expectNothingOffScreenSideways } from "./support/overflow";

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
  const slug = `uxcl-${randomUUID()}`;
  const email = `${slug}@example.com`;
  const password = `Synthetic!${randomUUID()}`;
  const actor = await body<{ access_token: string }>(
    await page.request.post(`${apiBaseUrl}/api/bootstrap/company`, {
      data: {
        company_name: "UX rework closing proof",
        company_slug: slug,
        company_type: "law_firm",
        owner_full_name: "Closing Proof Owner",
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

async function newMatter(page: Page, tenant: Tenant, title: string): Promise<{ id: string; code: string }> {
  const matter = await body<{ id: string; matter_code: string }>(
    await page.request.post(`${apiBaseUrl}/api/matters/`, {
      headers: tenant.headers,
      data: {
        matter_code: `UXCL-${randomUUID().slice(0, 8)}`,
        title,
        practice_area: "Commercial",
        forum_level: "high_court",
        court_name: "Delhi High Court",
        status: "active",
      },
    }),
    "Matter",
  );
  return { id: matter.id, code: matter.matter_code };
}

const today = () => new Date().toISOString().slice(0, 10);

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

test("[local-only] the search box finds a notice and opens the Notices page on it, and offers New notice", async ({ page, browser }) => {
  const tenant = await freshTenant(page);
  const matter = await newMatter(page, tenant, "Notice search proof");
  const word = `Heron${randomUUID().slice(0, 6)}`;
  // A notice on a matter one member is walled from.
  const walledMatter = await newMatter(page, tenant, "Walled notice matter");
  const walledNotice = await body<{ id: string }>(
    await page.request.post(`${apiBaseUrl}/api/notices/`, {
      headers: tenant.headers,
      data: { subject: `${word} walled takeover notice`, type: "Legal notice", received_on: today(), matter_ids: [walledMatter.id] },
    }),
    "Notice on the walled matter",
  );
  const memberEmail = `member-${randomUUID()}@example.com`;
  const memberPassword = `Synthetic!${randomUUID()}`;
  const member = await body<{ membership_id: string }>(
    await page.request.post(`${apiBaseUrl}/api/companies/current/users`, {
      headers: tenant.headers,
      data: { full_name: "Walled Member", email: memberEmail, role: "member", password: memberPassword },
    }),
    "Member",
  );
  await body(
    await page.request.post(`${apiBaseUrl}/api/matters/${walledMatter.id}/access/walls`, {
      headers: tenant.headers,
      data: { excluded_membership_id: member.membership_id, reason: "Conflict." },
    }),
    "Ethical wall",
  );
  const received = await body<{ id: string }>(
    await page.request.post(`${apiBaseUrl}/api/notices/`, {
      headers: tenant.headers,
      data: { subject: `${word} demand notice`, type: "Legal notice", received_on: today(), matter_ids: [matter.id] },
    }),
    "Received notice",
  );
  const sent = await body<{ id: string }>(
    await page.request.post(`${apiBaseUrl}/api/notices/`, {
      headers: tenant.headers,
      data: { subject: `${word} reply sent`, type: "Reply", direction: "sent", sent_on: today() },
    }),
    "Sent notice",
  );
  // Two more on the Sent tab: one with other words, and one with the very
  // subject of the notice that will be picked.
  await body(
    await page.request.post(`${apiBaseUrl}/api/notices/`, {
      headers: tenant.headers,
      data: { subject: "Unrelated dispatch", type: "Reply", direction: "sent", sent_on: today() },
    }),
    "Another sent notice",
  );
  const twin = await body<{ id: string }>(
    await page.request.post(`${apiBaseUrl}/api/notices/`, {
      headers: tenant.headers,
      data: { subject: `${word} reply sent`, type: "Reply", direction: "sent", sent_on: today(), allow_duplicate: true, authority: "A second authority" },
    }),
    "A sent notice with the same subject",
  );
  await page.setViewportSize(LAPTOP);
  await signIn(page, tenant);

  // The owner sees all four, each with where it sits, last of the groups.
  const list = await searchFor(page, word);
  const group = list.getByRole("group", { name: "Notices" });
  await expect(group.getByRole("option")).toHaveCount(4);
  await expect(group.getByRole("option", { name: new RegExp(`${word} walled takeover notice`) })).toContainText(`Received · ${walledMatter.code}`);
  await expect(group.getByRole("option", { name: new RegExp(`${word} demand notice`) })).toContainText(`Received · ${matter.code}`);
  await expect(group.getByRole("option", { name: new RegExp(`${word} reply sent`) })).toHaveCount(2);
  await expectAccessible(page, "Search results with a Notices group");

  // Picking one of the two with the same subject opens Notices on its own
  // tab, searched by that subject, with the marker taken out of the address.
  // Both match the search; the one picked is first and is the one marked.
  const found = page.waitForResponse((response) => new URL(response.url()).pathname === `/api/notices/${sent.id}`);
  await group.locator(`[role="option"][id$="notice-${sent.id}"]`).click();
  expect((await found).status()).toBe(200);
  await expect(page).toHaveURL(/\/app\/notices$/);
  await expect(page.getByTestId("notices-sent-tab")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#notice-search")).toHaveValue(`${word} reply sent`);
  const register = page.getByTestId("notices-page");
  const rows = register.locator('[data-testid^="notice-row-"]');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toHaveAttribute("data-testid", `notice-row-${sent.id}`);
  await expect(rows.first().getByTestId("notice-opened-from-search")).toHaveText("Opened from search");
  await expect(register.getByTestId(`notice-row-${twin.id}`).getByTestId("notice-opened-from-search")).toHaveCount(0);
  // The other notice on this same tab is not listed: the register was narrowed.
  await expect(register.getByText("Unrelated dispatch")).toHaveCount(0);
  await expectAccessible(page, "Notices with the picked notice marked");

  // Already on Notices: picking the received one moves the register to it.
  const again = await searchFor(page, word);
  await again.getByRole("option", { name: new RegExp(`${word} demand notice`) }).click();
  await expect(page.getByTestId("notices-received-tab")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#notice-search")).toHaveValue(`${word} demand notice`);
  await expect(register.getByTestId(`notice-row-${received.id}`).getByTestId("notice-opened-from-search")).toBeVisible();
  await expect(page).toHaveURL(/\/app\/notices$/);
  expect(received.id).not.toBe(sent.id);
  // Two picks later, Back still goes to where the person was before Notices,
  // not to the same page a second time.
  await page.goBack();
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByRole("heading", { name: /Good to have you back/ })).toBeVisible();

  // New notice: an action, first in the list, that opens the form; a reload does not reopen it.
  const actions = await searchFor(page, "new notice");
  await expect(actions.getByRole("group", { name: "Actions" }).getByRole("option")).toHaveText([/^New notice/]);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  const form = page.getByTestId("create-notice-dialog");
  await expect(form).toBeVisible();
  await expect(form.getByLabel("Subject", { exact: true })).toHaveValue("");
  await expect(page).toHaveURL(/\/app\/notices$/);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Notice management" })).toBeVisible();
  await expect(page.getByTestId("create-notice-dialog")).toHaveCount(0);

  // The walled member: the notice on the walled matter is not in the list,
  // did not reach the browser, and cannot be opened by its id.
  const memberContext = await browser.newContext({ viewport: LAPTOP });
  const memberPage = await memberContext.newPage();
  await signIn(memberPage, { slug: tenant.slug, email: memberEmail, password: memberPassword });
  const answered = memberPage.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === "/api/notices/" && url.searchParams.get("query") === word;
  });
  const memberList = await searchFor(memberPage, word);
  const answer = await answered;
  expect(answer.status(), "the member's notice search").toBe(200);
  const answerText = await answer.text();
  expect(answerText, "the open notice did arrive").toContain(received.id);
  expect(answerText).not.toContain(walledNotice.id);
  expect(answerText).not.toContain("walled takeover");
  expect(answerText).not.toContain(walledMatter.code);
  await expect(memberList.getByRole("group", { name: "Notices" }).getByRole("option")).toHaveCount(3);
  await expect(memberList).not.toContainText("walled takeover");

  const refused = memberPage.waitForResponse((response) => new URL(response.url()).pathname === `/api/notices/${walledNotice.id}`);
  await memberPage.goto(`/app/notices?find=${walledNotice.id}`);
  expect((await refused).status(), "a walled notice answers as one that does not exist").toBe(404);
  await expect(memberPage.getByText("Notice not found.")).toBeVisible();
  await expect(memberPage).toHaveURL(/\/app\/notices$/);
  await expect(memberPage.getByTestId("notices-received-tab")).toHaveAttribute("aria-selected", "true");
  await expect(memberPage.locator("#notice-search")).toHaveValue("");
  await expect(memberPage.getByTestId("notices-page")).not.toContainText("walled takeover");
  await expect(memberPage.getByTestId("notice-opened-from-search")).toHaveCount(0);
  await memberContext.close();
});

test("[local-only] on a tablet the Hearings date filter and the Intake tiles open from a Filters button", async ({ page }) => {
  const tenant = await freshTenant(page);
  await newMatter(page, tenant, "Filters closing proof");
  for (const [title, priority] of [["Vendor agreement review", "urgent"], ["Employment query", "low"]] as const) {
    await body(
      await page.request.post(`${apiBaseUrl}/api/intake/requests`, {
        headers: tenant.headers,
        data: { title, category: "contract_review", priority, requester_name: "Priya Requester", description: "A request for the intake queue." },
      }),
      `Intake request ${title}`,
    );
  }
  await page.setViewportSize(TABLET);
  await signIn(page, tenant);

  // Hearings: the date filter is one press away, and counted when set.
  await page.goto("/app/hearings");
  await expect(page.getByRole("heading", { level: 1, name: "Hearings across your portfolio" })).toBeVisible();
  const hearingToggle = page.getByTestId("hearing-filters-toggle");
  await expect(hearingToggle).toHaveText("Filters");
  await expect(page.getByLabel("Exact hearing date")).toBeHidden();
  // BUG-005: when unfiltered and untruncated, hearings-count is omitted to avoid redundant zero noise;
  // it appears once a date filter is applied (or when the list is truncated).
  await expect(page.getByTestId("hearings-count")).toHaveCount(0);
  await showListFilters(page, "hearing");
  await expect(page.getByLabel("Exact hearing date")).toBeVisible();
  await expectNothingOffScreenSideways(page.locator("#hearing-filters"), "Hearings date filter on a tablet");
  await page.getByLabel("Exact hearing date").fill("2026-12-20");
  await expect(hearingToggle).toHaveText("Filters (1)");
  await expect(page.getByTestId("hearings-count")).toBeVisible();
  await expect(page.getByTestId("hearings-count")).toHaveText("0 matching hearings");
  await expect(page.getByText("No hearings on this date")).toBeVisible();
  await expectAccessible(page, "Hearings with the date filter open on a tablet");
  await page.getByRole("button", { name: "Clear date", exact: true }).click();
  await expect(hearingToggle).toHaveText("Filters");
  await expect(page.getByTestId("hearings-count")).toHaveCount(0);

  // Intake: the queue first; the tiles open from the button and keep their counts.
  await page.goto("/app/intake");
  const queue = page.getByTestId("intake-request-list");
  await expect(queue.locator("> li")).toHaveCount(2);
  const intakeToggle = page.getByTestId("intake-filters-toggle");
  await expect(intakeToggle).toHaveText("Filters");
  const tiles = page.locator("#intake-filters");
  await expect(tiles).toBeHidden();
  // A priority is shown in words, never as it is stored.
  await expect(queue.getByText("Urgent", { exact: true })).toBeVisible();
  await expect(queue.getByText("urgent", { exact: true })).toHaveCount(0);
  await showListFilters(page, "intake");
  await expect(tiles.getByRole("button", { name: /^All\s*2$/ })).toBeVisible();
  await expectNothingOffScreenSideways(tiles, "Intake tiles on a tablet");
  await tiles.getByRole("button", { name: /^Triaging\s*0$/ }).click();
  // Choosing closes the tiles and is counted on the button, which keeps focus.
  await expect(intakeToggle).toHaveText("Filters (1)");
  await expect(intakeToggle).toHaveAttribute("aria-expanded", "false");
  await expect(intakeToggle).toBeFocused();
  await expect(tiles).toBeHidden();
  await expect(page.getByText("Nothing in Triaging")).toBeVisible();
  await showListFilters(page, "intake");
  // "All" still counts the whole queue while a status is chosen.
  await expect(tiles.getByRole("button", { name: /^All\s*2$/ })).toBeVisible();
  await expectAccessible(page, "Intake with the tiles open on a tablet");
  await tiles.getByRole("button", { name: /^All\s*2$/ }).click();
  await expect(queue.locator("> li")).toHaveCount(2);

  // A laptop is as it was on both pages.
  await page.setViewportSize(LAPTOP);
  await showListFilters(page, "intake");
  await expect(tiles).toBeVisible();
  await page.goto("/app/hearings");
  await showListFilters(page, "hearing");
  await expect(page.getByLabel("Exact hearing date")).toBeVisible();
});

test("[local-only] an empty page says what appears there and gives one button to add the first one", async ({ page }) => {
  const tenant = await freshTenant(page);
  await page.setViewportSize(LAPTOP);
  await signIn(page, tenant);

  // Hearings: one sentence and one way on.
  await page.goto("/app/hearings");
  await expect(page.getByText("No upcoming hearings")).toBeVisible();
  await expect(page.getByText("A matter's next hearing appears here once its date is recorded on the matter.")).toBeVisible();
  await expect(page.getByTestId("hearings-empty-open-matters")).toHaveAttribute("href", "/app/matters");

  // Calendar: one link, where there were two to the same page.
  await page.goto("/app/calendar");
  const emptyCalendar = page.getByTestId("calendar-empty-state");
  await expect(emptyCalendar).toContainText("Hearings, tasks and deadlines recorded on your matters appear here.");
  await expect(emptyCalendar.getByRole("link")).toHaveText(["Open Matters"]);

  // Portfolio and Recommendations offer New matter to a person who may create one.
  await page.goto("/app/portfolio");
  await expect(page.getByText("No matters to show")).toBeVisible();
  await expect(page.locator("main").getByRole("link", { name: "New matter", exact: true })).toHaveAttribute("href", "/app/matters?new=1");
  await page.goto("/app/recommendations");
  await expect(page.getByText("Create a matter to start generating recommendations.")).toBeVisible();
  await expect(page.locator("main").getByRole("link", { name: "New matter", exact: true })).toHaveCount(1);

  // Drafting: the button opens the New matter form itself.
  await page.goto("/app/drafting");
  await expect(page.getByText("Every draft belongs to a matter, so create a matter to start drafting.")).toBeVisible();
  await expectAccessible(page, "Drafting with no matter");
  await page.locator("main").getByRole("link", { name: "New matter", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "New matter" })).toBeVisible();
  await expect(page).toHaveURL(/\/app\/matters$/);
});

test("[local-only] the matter Overview shows the three latest documents and opens one", async ({ page }) => {
  const tenant = await freshTenant(page);
  const matter = await newMatter(page, tenant, "Documents card proof");
  await page.setViewportSize(LAPTOP);
  await signIn(page, tenant);

  // No documents: no card.
  await page.goto(`/app/matters/${matter.id}`);
  await expect(page.getByRole("heading", { level: 1, name: "Documents card proof" })).toBeVisible();
  await expect(page.getByText("Matter summary")).toBeVisible();
  await expect(page.getByTestId("matter-overview-documents")).toHaveCount(0);

  // The server stores a name in its own form ("Latest order.txt" becomes
  // "Latest_order.txt"), so the names the page shows are read back from each
  // upload, never assumed from the request.
  const uploads: { id: string; name: string }[] = [];
  for (const name of ["Plaint.txt", "Written statement.txt", "Affidavit.txt", "Latest order.txt"]) {
    const uploaded = await body<{ id: string; original_filename: string }>(
      await page.request.post(`${apiBaseUrl}/api/matters/${matter.id}/attachments`, {
        headers: tenant.headers,
        multipart: {
          file: { name, mimeType: "text/plain", buffer: Buffer.from(`${name} for the closing proof.`) },
          document_type: "evidence",
          lifecycle_stage: "evidence",
        },
      }),
      `Upload ${name}`,
    );
    expect(uploaded.original_filename, "the stored name still names the document").toMatch(/^[A-Za-z]/);
    uploads.push({ id: uploaded.id, name: uploaded.original_filename });
  }
  const [oldest, , , newest] = uploads;

  await page.reload();
  const card = page.getByTestId("matter-overview-documents");
  await expect(card.getByRole("heading", { name: "Latest documents" })).toBeVisible();
  // The three newest, newest first; the oldest is one click away.
  await expect(card.locator("ul > li a")).toHaveText([uploads[3].name, uploads[2].name, uploads[1].name]);
  await expect(card.getByText(oldest.name, { exact: true })).toHaveCount(0);
  await expect(card.getByTestId("matter-overview-documents-count")).toContainText("Showing 3 of 4 documents.");
  await expect(card.getByRole("link", { name: "View all documents", exact: true })).toHaveAttribute(
    "href",
    `/app/matters/${matter.id}/documents`,
  );
  // It sits above the summary and spans the row, so it leaves no gap.
  const cardBox = (await card.boundingBox())!;
  const summaryBox = (await page.getByText("Matter summary").boundingBox())!;
  expect(cardBox.y).toBeLessThan(summaryBox.y);
  await expectNothingOffScreenSideways(card, "Latest documents card");
  await expectAccessible(page, "Matter Overview with the documents card");

  await card.getByRole("link", { name: newest.name, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/app/matters/${matter.id}/documents/${newest.id}/view$`));
});

test("[mobile][local-only] on a phone the Hearings and Intake filters are behind Filters and nothing runs off the screen", async ({ page }) => {
  const tenant = await freshTenant(page);
  await body(
    await page.request.post(`${apiBaseUrl}/api/intake/requests`, {
      headers: tenant.headers,
      data: { title: "Phone intake request", category: "contract_review", priority: "high", requester_name: "Priya Requester", description: "A request for the intake queue." },
    }),
    "Intake request",
  );
  await signIn(page, tenant);

  await page.goto("/app/intake");
  const intakeToggle = page.getByTestId("intake-filters-toggle");
  await expect(intakeToggle).toBeInViewport();
  await expect(page.locator("#intake-filters")).toBeHidden();
  await expect(page.getByTestId("intake-request-list").locator("> li")).toHaveCount(1);
  await showListFilters(page, "intake");
  await expectNothingOffScreenSideways(page.locator("#intake-filters"), "Intake tiles on a phone");

  await page.goto("/app/hearings");
  const hearingToggle = page.getByTestId("hearing-filters-toggle");
  await expect(hearingToggle).toBeInViewport();
  expect((await hearingToggle.boundingBox())!.height, "a thumb-sized button").toBeGreaterThanOrEqual(40);
  await expect(page.getByLabel("Exact hearing date")).toBeHidden();
  await showListFilters(page, "hearing");
  await expectNothingOffScreenSideways(page.locator("#hearing-filters"), "Hearings date filter on a phone");
  await expectAccessible(page, "Hearings on a phone with the date filter open");
});
