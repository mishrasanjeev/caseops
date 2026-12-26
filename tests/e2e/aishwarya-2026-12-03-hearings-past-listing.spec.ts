/**
 * Row 2 (Aishwarya, nova-legal, 3 Dec 2026): "Past Listing Date Section Is
 * Displayed Twice, Resulting in Duplicate Matter Entries" — the Hearings page
 * showed "Past listing date (6)" and "Past listing date (7)" with the same
 * matters. Expected: "The Past Listing Date section should be displayed only
 * once, and each matter entry should appear only once."
 *
 * Root cause: two lists answered "which listings have passed?" with different
 * rules — the follow-up queue (Active only, server UTC day) and a portfolio
 * bucket (every open status, browser day). The follow-up queue now owns past
 * listings for every operational matter on the workspace's calendar day, and
 * the portfolio reads upcoming hearings only.
 *
 * Journey (local and production as the test-legal tester, desktop and phone):
 * three clock-stamped QA matters are created through the New matter dialog —
 * Intake with yesterday's listing, On hold with a listing four days ago (the
 * statuses the old Active-only queue dropped), and Active listed in three days.
 * The page must show exactly one "Past listing date" heading whose count equals
 * the server's overdue total, each QA matter exactly once in the right section,
 * and no matter link twice anywhere on the page. All three QA matters are
 * disposed through the UI.
 */
import { expect, test, type APIRequestContext, type Page, type TestInfo } from "@playwright/test";

import { disposeQaMatterThroughUi, stampedCode } from "./support/ram-2026-12-02";
import { openNewMatterDetails } from "./support/new-matter";
import { expectNoPageOverflow, json, markPositive, prepareTester, stamp, type TesterRuntime } from "./support/ram-bugs4";

test.use({ trace: "off", screenshot: "off", video: "off", storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "default", retries: 0 });

const DESKTOP = { width: 1440, height: 900 };
const MOBILE = { width: 393, height: 851 };

type FollowUp = { overdue_count: number; today?: string | null };

function isoPlus(today: string, days: number): string {
  const [y, m, d] = today.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + days));
  return date.toISOString().slice(0, 10);
}

async function createMatter(page: Page, rt: TesterRuntime, label: string, prefix: string,
  status: "Active" | "Intake" | "On hold", hearingOn: string) {
  const code = stampedCode(prefix);
  const title = stamp(label);
  await page.goto(`${rt.web.origin}/app/matters`);
  await page.locator("main").getByTestId("new-matter-trigger").first().click();
  const dialog = page.getByRole("dialog", { name: "New matter" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId("new-matter-court-combobox")).toHaveValue(/.+/, { timeout: 15_000 });
  await dialog.getByLabel("Title").fill(title);
  await dialog.getByLabel("Matter code").fill(code);
  await dialog.getByLabel("Practice area").fill("Commercial");
  await dialog.getByLabel("Client", { exact: true }).fill("Synthetic QA client");
  // Opposing party, Next hearing date and Status are under More details.
  await openNewMatterDetails(dialog);
  await dialog.getByLabel("Opposing party").fill("Synthetic QA respondent");
  await dialog.getByTestId("new-matter-next-hearing-on").fill(hearingOn);
  if (status !== "Active") {
    await dialog.getByTestId("new-matter-status").click();
    await page.getByRole("option", { name: status, exact: true }).click();
  }
  const created = page.waitForResponse(r => new URL(r.url()).pathname === "/api/matters/" && r.request().method() === "POST");
  await dialog.getByRole("button", { name: "Create matter" }).click();
  const matter = await json(await created, `Create the ${status} QA matter through the New matter dialog`);
  expect(matter.matter_code).toBe(code);
  expect(matter.next_hearing_on).toBe(hearingOn);
  await expect(dialog).toBeHidden();
  return { id: matter.id as string, title };
}

async function journey(page: Page, request: APIRequestContext, baseURL: string | undefined,
  info: TestInfo, viewport: { width: number; height: number }) {
  const rt = await prepareTester(page, request, baseURL, viewport);
  const before = await json<FollowUp>(await request.get(`${rt.api.origin}/api/matters/hearing-follow-up?queue=overdue&limit=1`,
    { headers: rt.headers }), "Read the workspace calendar day");
  expect(before.today, "The server states the workspace calendar day").toMatch(/^\d{4}-\d{2}-\d{2}$/);
  const today = before.today!;
  const made: { id: string; title: string }[] = [];
  if (rt.local) {
    // Locally the past queue must cross its 50-row page, as production's can,
    // so the journey proves every page is reachable and nothing is listed twice.
    for (let index = 0; index < 52; index += 1) {
      await json(await request.post(`${rt.api.origin}/api/matters/`, { headers: rt.headers, data: {
        title: `Row2 local past listing ${index + 1}`, matter_code: stampedCode(`R2P${index}`),
        practice_area: "Civil", forum_level: "high_court", status: "active",
        next_hearing_on: isoPlus(today, -10 - index),
      } }), "Seed a local past-dated matter beyond the first page");
    }
  }
  try {
    const intake = await createMatter(page, rt, "Row2 QA intake past listing", "QA-R2I", "Intake", isoPlus(today, -1));
    made.push(intake);
    const onHold = await createMatter(page, rt, "Row2 QA on-hold past listing", "QA-R2H", "On hold", isoPlus(today, -4));
    made.push(onHold);
    const upcoming = await createMatter(page, rt, "Row2 QA upcoming listing", "QA-R2U", "Active", isoPlus(today, 3));
    made.push(upcoming);

    const overdueRead = page.waitForResponse(r => {
      const url = new URL(r.url());
      return url.pathname === "/api/matters/hearing-follow-up" && url.searchParams.get("queue") === "overdue"
        && !url.searchParams.has("offset") && !url.searchParams.has("cursor");
    });
    await page.goto(`${rt.web.origin}/app/hearings`);
    const overdue = await json<FollowUp>(await overdueRead, "Hearings page reads the past listing queue");

    // Exactly one "Past listing date" section, counted by the server.
    const pastHeadings = page.getByRole("heading", { name: /^Past listing date/ });
    await expect(pastHeadings).toHaveCount(1);
    await expect(pastHeadings).toHaveText(`Past listing date (${overdue.overdue_count})`);
    const followUp = page.getByRole("region", { name: "Hearing date follow-up" });
    const intakeRow = page.locator(`a[href="/app/matters/${intake.id}/hearings"]`);
    const onHoldRow = page.locator(`a[href="/app/matters/${onHold.id}/hearings"]`);
    const upcomingRow = page.locator(`a[href="/app/matters/${upcoming.id}/hearings"]`);
    // The past queue pages by 50; load it to the end before counting rows.
    // While a page loads the button reads "Loading...", and after the last page
    // it is removed, so wait for each page's response and for loading to clear.
    const loadMore = followUp.getByRole("button", { name: "Load more past-listing matters" });
    const loading = followUp.getByRole("button", { name: "Loading..." });
    for (let guard = 0; guard < 200 && await loadMore.isVisible(); guard += 1) {
      const next = page.waitForResponse(r => {
        const url = new URL(r.url());
        return url.pathname === "/api/matters/hearing-follow-up" && url.searchParams.get("queue") === "overdue"
          && url.searchParams.has("cursor");
      });
      await loadMore.click();
      expect((await next).status(), "Load the next page of past listings").toBe(200);
      await expect(loading).toHaveCount(0);
    }
    await expect(loadMore).toHaveCount(0);
    await expect(followUp.locator(`a[href="/app/matters/${intake.id}/hearings"]`)).toHaveCount(1);
    await expect(followUp.locator(`a[href="/app/matters/${onHold.id}/hearings"]`)).toHaveCount(1);
    await expect(intakeRow).toHaveCount(1);
    await expect(onHoldRow).toHaveCount(1);
    // The upcoming matter is in This week, once, and never under Past listing date.
    await expect(upcomingRow).toHaveCount(1);
    await expect(followUp.locator(`a[href="/app/matters/${upcoming.id}/hearings"]`)).toHaveCount(0);
    await expect(page.getByRole("heading", { name: /^This week \(\d+\)$/ })).toBeVisible();

    // No matter appears twice anywhere on the page.
    const hrefs = await page.locator('main a[href^="/app/matters/"][href$="/hearings"]').evaluateAll(
      links => links.map(link => link.getAttribute("href")));
    const duplicates = hrefs.filter((href, index) => hrefs.indexOf(href) !== index);
    expect(duplicates, "Every matter is listed once on the Hearings page").toEqual([]);
    await expectNoPageOverflow(page);
    await markPositive(info, "row2-single-past-listing-section", {
      viewport: viewport.width, overdue_count: overdue.overdue_count, links: hrefs.length,
    });
  } finally {
    for (const matter of made) {
      await disposeQaMatterThroughUi(page, rt, matter.id, "Dispose the synthetic QA hearing matter for row 2.");
    }
    await rt.release();
  }
}

test("row 2: one Past listing date section, each matter once", async ({ page, request, baseURL }, info) => {
  test.setTimeout(300_000);
  await journey(page, request, baseURL, info, DESKTOP);
});

test("row 2 [mobile]: one Past listing date section, each matter once on a phone", async ({ page, request, baseURL }, info) => {
  test.setTimeout(300_000);
  await journey(page, request, baseURL, info, MOBILE);
});
