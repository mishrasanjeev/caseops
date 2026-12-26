/**
 * BUG-004 (Ram, test-legal, 2026-12-02): "Cause List is not fetching the Court
 * Number and Responsible Lawyer saved in Matter Details." Matter 9587 recorded
 * Court / forum number 04 and Responsible lawyer Arjun Mehta; the cause list for
 * 01-12-2026 printed "Not available" for Court/Item and Lawyer in the preview
 * and the PDF. Expected: both values in preview and PDF, synced with the
 * matter, and temporary edits that do not change the matter.
 *
 * Journey (local and production, as the reporting tester): a clock-stamped QA
 * matter is created through the New matter dialog, its Court / forum number and
 * Responsible lawyer are set through Edit matter (exactly the tester's fields),
 * a hearing is scheduled through the Hearings tab, and the cause list for that
 * date is previewed. The row must show the court number and the lawyer. The row
 * is then edited for this list only; the preview and the rendered PDF must
 * carry the edit while the matter still reads 04 afterwards. The QA matter is
 * disposed at the end.
 *
 * Production also previews the tester's own cause list for 2026-12-01
 * (read-only, no PDF) and checks matter 9587's row against what that matter
 * records, when the matter and its hearing still exist.
 */
import { readFile } from "node:fs/promises";

import { expect, test, type APIRequestContext, type Page, type TestInfo } from "@playwright/test";

import { compact, proveBillingPdf } from "./support/billing-pdf-proof";
import { openMatterLifecycle } from "./support/matter-menu";
import {
  addLocalColleague, expectNoPageOverflow, json, markPositive, prepareTester, stamp, type TesterRuntime,
} from "./support/ram-bugs4";

test.use({ trace: "off", screenshot: "off", video: "off", storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "default", retries: 0 });

const DESKTOP = { width: 1440, height: 900 };
const MIN_CONTRAST = 4.5;
const stampedCode = (prefix: string) => stamp(prefix).replace(/[^A-Za-z0-9]+/g, "-").toUpperCase();

type MatterRow = {
  id: string; matter_code: string; status?: string; court_forum_number: string | null;
  responsible_lawyer_membership_id: string | null; assignee_membership_id?: string | null;
};
type MatterWorkspaceOracle = {
  matter: MatterRow;
  hearings: { id: string; hearing_on: string; status: string }[];
  cause_list_entries: { id: string; listing_date: string; courtroom: string | null }[];
};
type CompanyUser = { membership_id: string; full_name: string | null; email: string };
type CauseRow = {
  file_number: string; court_item: string; court_number: string; item_number: string;
  lawyers_appearing: string; source: string; source_ref: string; overridden_fields?: string[];
};

function isoDaysAhead(days: number): string {
  const day = new Date(Date.now() + days * 86_400_000);
  return day.toISOString().slice(0, 10);
}

async function companyUsers(rt: TesterRuntime, request: APIRequestContext): Promise<CompanyUser[]> {
  const body = await json(await request.get(`${rt.api.origin}/api/companies/current/users`, { headers: rt.headers }),
    "Read company users (read-only oracle)");
  return body.users as CompanyUser[];
}

async function readMatter(rt: TesterRuntime, request: APIRequestContext, id: string): Promise<MatterRow> {
  return json(await request.get(`${rt.api.origin}/api/matters/${id}`, { headers: rt.headers }), "Read the matter (oracle)");
}

async function createMatterThroughUi(page: Page, rt: TesterRuntime): Promise<{ id: string; code: string }> {
  const code = stampedCode("QA-B004");
  await page.goto(`${rt.web.origin}/app/matters`);
  await page.locator("main").getByTestId("new-matter-trigger").first().click();
  const dialog = page.getByRole("dialog", { name: "New matter" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId("new-matter-court-combobox")).toHaveValue(/.+/, { timeout: 15_000 });
  await dialog.getByLabel("Title").fill(stamp("BUG-004 QA cause list matter"));
  await dialog.getByLabel("Matter code").fill(code);
  await dialog.getByLabel("Practice area").fill("Criminal");
  await dialog.getByLabel("Client", { exact: true }).fill("Synthetic QA client");
  const moreToggle = dialog.getByTestId("new-matter-more-details");
  if ((await moreToggle.getAttribute("aria-expanded")) !== "true") await moreToggle.click();
  await dialog.getByLabel("Opposing party").fill("Synthetic QA respondent");
  const created = page.waitForResponse(r => new URL(r.url()).pathname === "/api/matters/" && r.request().method() === "POST");
  await dialog.getByRole("button", { name: "Create matter" }).click();
  const matter = await json(await created, "Create the QA matter through the New matter dialog");
  await expect(dialog).toBeHidden();
  return { id: matter.id as string, code };
}

async function recordCourtAndLawyerThroughEdit(page: Page, rt: TesterRuntime, matterId: string, lawyerId: string) {
  await page.goto(`${rt.web.origin}/app/matters/${matterId}`);
  await page.getByTestId("matter-edit-open").click();
  await page.getByTestId("matter-edit-court-forum-number").fill("04");
  const picker = page.getByLabel("Responsible lawyer");
  await expect(picker.locator(`option[value="${lawyerId}"]`)).toHaveCount(1);
  await picker.selectOption(lawyerId);
  const saved = page.waitForResponse(r => new URL(r.url()).pathname === `/api/matters/${matterId}` && r.request().method() === "PATCH");
  await page.getByTestId("matter-edit-save").click();
  const body = await json<MatterRow>(await saved, "Save court number and responsible lawyer");
  expect(body.court_forum_number).toBe("04");
  expect(body.responsible_lawyer_membership_id).toBe(lawyerId);
}

async function scheduleHearingThroughUi(page: Page, rt: TesterRuntime, matterId: string, day: string) {
  await page.goto(`${rt.web.origin}/app/matters/${matterId}/hearings`);
  await page.getByTestId("schedule-hearing-open").first().click();
  const dialog = page.getByRole("dialog", { name: "Schedule a hearing" });
  await dialog.getByTestId("schedule-hearing-date").fill(day);
  await dialog.locator("#forum_name").fill("Delhi High Court");
  await dialog.locator("#purpose").fill("Arguments");
  const created = page.waitForResponse(r => r.request().method() === "POST"
    && new URL(r.url()).pathname === `/api/matters/${matterId}/hearings`);
  await dialog.getByTestId("schedule-hearing-submit").click();
  expect([200, 201]).toContain((await created).status());
}

async function previewForDay(page: Page, rt: TesterRuntime, day: string, includeDisposed = false): Promise<CauseRow[]> {
  await page.goto(`${rt.web.origin}/app/cause-list`);
  const filters = page.locator("main");
  await filters.getByLabel("From", { exact: true }).fill(day);
  await filters.getByLabel("To", { exact: true }).fill(day);
  if (includeDisposed) {
    await filters.getByRole("combobox", { name: "Status", exact: true }).selectOption("disposed");
  }
  // The page asks for tomorrow's list by itself on arrival, so wait for the
  // answer to this day's request with this choice of disposed matters, not for
  // the first preview that comes back.
  const previewed = page.waitForResponse(r => {
    if (new URL(r.url()).pathname !== "/api/cause-lists/preview" || r.request().method() !== "POST") return false;
    const asked = r.request().postDataJSON() as
      { date_from?: string; date_to?: string; matter_status?: string | null; include_disposed?: boolean } | null;
    const statusMatches = includeDisposed
      ? asked?.matter_status === "disposed" || Boolean(asked?.include_disposed)
      : !asked?.include_disposed && asked?.matter_status !== "disposed";
    return asked?.date_from === day && asked?.date_to === day && statusMatches;
  });
  await page.getByRole("button", { name: /Preview/ }).click();
  return (await json<{ rows: CauseRow[] }>(await previewed, "Preview the cause list")).rows;
}

async function disposeThroughUi(page: Page, rt: TesterRuntime, matterId: string) {
  await page.goto(`${rt.web.origin}/app/matters/${matterId}`);
  await openMatterLifecycle(page, "dispose");
  await page.getByTestId("matter-lifecycle-reason").fill("BUG-004 cause list journey complete; retiring the synthetic QA matter.");
  const disposed = page.waitForResponse(r =>
    new URL(r.url()).pathname === `/api/matters/${matterId}/lifecycle/status` && r.request().method() === "PATCH");
  await page.getByTestId("matter-lifecycle-confirm").click();
  expect((await json(await disposed, "Dispose the QA matter")).status).toBe("disposed");
}

async function journey(page: Page, request: APIRequestContext, baseURL: string | undefined, info: TestInfo) {
  const rt = await prepareTester(page, request, baseURL, DESKTOP);
  const lawyer = rt.local
    ? { id: (await addLocalColleague(rt, request, "member", "Arjun Mehta")).membershipId, name: "Arjun Mehta" }
    : await (async () => {
      const me = (await companyUsers(rt, request)).find(user => user.membership_id === rt.actor.membership.id);
      expect(me, "the tester appears in the company user list").toBeTruthy();
      return { id: me!.membership_id, name: me!.full_name?.trim() || me!.email };
    })();
  const day = isoDaysAhead(41 + (Date.now() % 7));
  const matter = await createMatterThroughUi(page, rt);
  await recordCourtAndLawyerThroughEdit(page, rt, matter.id, lawyer.id);
  await scheduleHearingThroughUi(page, rt, matter.id, day);

  // 1. The preview prints what the matter records.
  const rows = await previewForDay(page, rt, day);
  const row = rows.find(item => item.file_number === matter.code);
  expect(row, "the QA matter's hearing is on the cause list").toBeTruthy();
  expect(row!.court_item).toBe("04");
  expect(row!.lawyers_appearing).toBe(lawyer.name);
  const serial = rows.indexOf(row!) + 1;
  const visibleRow = page.getByTestId(`cause-list-row-${serial}`);
  await expect(visibleRow.getByTestId("cause-list-court-number")).toHaveText("04");
  await expect(visibleRow.getByTestId("cause-list-lawyer")).toHaveText(lawyer.name);
  await expect(visibleRow).not.toContainText("Not available/Not available");
  await markPositive(info, "bug004-preview-reads-matter", { matter_id: matter.id, day });

  // 2. Edit the row for this list only (BUG-004 2026-12-21: separate Court number & Item number + employee select for Lawyer appearing).
  await visibleRow.getByRole("button", { name: `Edit row ${serial} for this list` }).click();
  const form = page.getByRole("form", { name: `Edit row ${serial} for this list` });
  await form.getByLabel("Court number", { exact: true }).fill("05");
  await form.getByLabel("Item number", { exact: true }).fill("12");
  const lawyerSelect = form.getByRole("combobox", { name: "Lawyer appearing", exact: true });
  await expect(lawyerSelect.locator(`option[value="${lawyer.name}"]`)).toHaveCount(1);
  const alternateLawyer =
    (
      await lawyerSelect
        .locator("option")
        .evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value))
    ).find((value) => value && value.toLocaleLowerCase() !== lawyer.name.toLocaleLowerCase()) ??
    null;
  if (rt.local) {
    expect(alternateLawyer, "another active employee is offered in Lawyer appearing").toBeTruthy();
  }
  if (alternateLawyer) await lawyerSelect.selectOption(alternateLawyer);
  const expectedLawyer = alternateLawyer ?? lawyer.name;
  const edited = page.waitForResponse((r) => {
    if (new URL(r.url()).pathname !== "/api/cause-lists/preview" || r.request().method() !== "POST") {
      return false;
    }
    const asked = r.request().postDataJSON() as { overrides?: unknown[] } | null;
    return Array.isArray(asked?.overrides) && asked.overrides.length > 0;
  });
  await form.getByRole("button", { name: "Apply to this list" }).click();
  const editedRow = (await json<{ rows: CauseRow[] }>(await edited, "Preview with the edit")).rows
    .find(item => item.file_number === matter.code)!;
  expect(editedRow.court_number).toBe("05");
  expect(editedRow.item_number).toBe("12");
  expect(editedRow.lawyers_appearing).toBe(expectedLawyer);
  expect(editedRow.overridden_fields).toEqual(
    expect.arrayContaining(
      alternateLawyer
        ? ["court_number", "item_number", "lawyers_appearing"]
        : ["court_number", "item_number"],
    ),
  );
  await expect(page.getByTestId("cause-list-edit-banner")).toContainText("1 row edited for this list only");
  await expect(page.getByTestId(`cause-list-row-${serial}`).getByTestId("cause-list-court-number")).toContainText("05");
  await expect(page.getByTestId(`cause-list-row-${serial}`).getByTestId("cause-list-item-number")).toContainText("12");

  // 3. The PDF prints the edit, legibly, and says the matters are unchanged.
  const response = page.waitForResponse(r => new URL(r.url()).pathname === "/api/cause-lists/download", { timeout: 60_000 });
  const download = page.waitForEvent("download", { timeout: 60_000 });
  await page.getByRole("button", { name: /^PDF$/ }).click();
  expect((await response).status()).toBe(200);
  const file = await readFile((await (await download).path())!);
  const proof = await proveBillingPdf(page.context(), file);
  const illegible = proof.runs.filter(run => run.contrast < MIN_CONTRAST).map(run => `${run.text} (${run.contrast.toFixed(2)})`);
  expect(illegible, "every text run reaches WCAG AA contrast").toEqual([]);
  expect(proof.runs.filter(run => !run.inside).map(run => run.text), "no text outside the page").toEqual([]);
  const text = compact(proof.text);
  for (const expected of [
    matter.code,
    "Court No",
    "Item No",
    `05 12 ${expectedLawyer}`,
    "Edited for this list: 1 row (matter records unchanged).",
  ]) {
    expect(text, expected).toContain(compact(expected));
  }
  await markPositive(info, "bug004-pdf-prints-edit", { pages: proof.pages });

  // 4. The matter itself was not changed.
  const after = await readMatter(rt, request, matter.id);
  expect(after.court_forum_number).toBe("04");
  expect(after.responsible_lawyer_membership_id).toBe(lawyer.id);
  await expectNoPageOverflow(page);
  await markPositive(info, "bug004-matter-unchanged", { matter_id: matter.id });

  await disposeThroughUi(page, rt, matter.id);
  await rt.release();
  return rt;
}

test("BUG-004 the cause list prints the matter's court number and responsible lawyer, and edits stay on the list", async (
  { page, request, baseURL }, info,
) => {
  test.setTimeout(360_000);
  await journey(page, request, baseURL, info);
});

test("BUG-004 production: the tester's own matter 9587 shows its recorded court number and lawyer on 01-12-2026", async (
  { page, request, baseURL }, info,
) => {
  test.setTimeout(240_000);
  const rt = await prepareTester(page, request, baseURL, DESKTOP);
  test.skip(rt.local, "The tester's own matter exists only in the test-legal production tenant.");
  const listed = await json(await request.get(`${rt.api.origin}/api/matters`, {
    headers: rt.headers, params: { q: "9587", limit: "20" },
  }), "Find matter 9587 (read-only oracle)");
  const items = listed.matters as MatterRow[];
  const target = items.find(item => item.matter_code === "9587");
  test.skip(!target, "Matter 9587 no longer exists in test-legal; the QA journey above carries the proof.");
  const workspace = await json<MatterWorkspaceOracle>(
    await request.get(`${rt.api.origin}/api/matters/${target!.id}/workspace`, { headers: rt.headers }),
    "Read matter 9587 workspace (read-only oracle)",
  );
  const matter = workspace.matter;
  const users = await companyUsers(rt, request);
  const effectiveLawyerId = matter.responsible_lawyer_membership_id || matter.assignee_membership_id;
  const lawyer = users.find(user => user.membership_id === effectiveLawyerId);
  const activeHearingDays = workspace.hearings
    .filter(item => item.status !== "cancelled")
    .map(item => item.hearing_on);
  const entryDays = workspace.cause_list_entries.map(item => item.listing_date);
  const candidateDays = [...activeHearingDays, ...entryDays];
  const listingDay = candidateDays.includes("2026-12-01") ? "2026-12-01" : candidateDays[0];
  test.skip(!listingDay, "Matter 9587 has no non-cancelled hearing or cause-list listing any more.");
  const rows = await previewForDay(page, rt, listingDay, matter.status === "disposed");
  const row = rows.find(item => item.file_number === "9587");
  expect(row, `Matter 9587 appears on the cause list for ${listingDay}`).toBeTruthy();
  const entryCourt = row!.source === "cause_list_entries"
    ? workspace.cause_list_entries.find(entry => entry.id === row!.source_ref)?.courtroom?.trim()
    : undefined;
  const expectedCourt = entryCourt || matter.court_forum_number?.trim() || "";
  if (expectedCourt) expect(row!.court_item.startsWith(expectedCourt)).toBe(true);
  else expect(row!.court_number).toBe("Not available");
  if (lawyer) expect(row!.lawyers_appearing).toBe(lawyer.full_name?.trim() || lawyer.email);
  expect(row!.court_item).not.toBe("Not available/Not available");
  await markPositive(info, "bug004-tester-matter-9587", {
    listing_day: listingDay, court_item: row!.court_item, lawyer_matches: Boolean(lawyer),
  });
  await rt.release();
});
