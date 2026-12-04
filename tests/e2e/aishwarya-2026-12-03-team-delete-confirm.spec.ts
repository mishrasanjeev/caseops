/**
 * Aishwarya 2026-12-03, row 3 (Admin - Manage Teams, /app/admin/teams):
 * "When an Admin attempts to delete an existing team that already has members,
 * the team gets deleted immediately without displaying any confirmation popup."
 * Expected: a confirmation with Cancel and Delete; the team is deleted only
 * after the Admin confirms; Cancel leaves it unchanged.
 *
 * Journey (local and production, as the admin tester, desktop and phone): a
 * clock-stamped team is created through the New team dialog and the tester is
 * added through the Members dialog. Delete opens a confirmation naming the team
 * and its member count and sends nothing; Cancel keeps the team on screen, after
 * a reload, and in the API; Delete then confirm removes it. The team (with its
 * one membership row) is the only record created and the journey removes it.
 */
import { expect, test, type APIRequestContext, type Page, type TestInfo } from "@playwright/test";

import { expectNoPageOverflow, json, markPositive, prepareTester, stamp } from "./support/ram-bugs4";

test.use({ trace: "off", screenshot: "off", video: "off", storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "default", retries: 0 });

const DESKTOP = { width: 1440, height: 900 };
const MOBILE = { width: 393, height: 851 };

type TeamList = { teams: Array<{ id: string; member_count: number }> };

async function journey(page: Page, request: APIRequestContext, baseURL: string | undefined, info: TestInfo,
  viewport: { width: number; height: number }) {
  const rt = await prepareTester(page, request, baseURL, viewport);
  const name = stamp("Aishwarya QA team");
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
  const listTeams = async (operation: string) =>
    json<TeamList>(await request.get(`${rt.api.origin}/api/teams/`, { headers: rt.headers }), operation);
  let teamId: string | undefined;
  try {
    await page.goto(`${rt.web.origin}/app/admin/teams`);
    const trigger = page.getByTestId("new-team-trigger").first();
    await expect(trigger, "The admin tester can manage teams").toBeVisible();
    await trigger.click();
    const create = page.getByRole("dialog", { name: "Create a team" });
    await create.getByLabel("Name", { exact: true }).fill(name);
    await create.getByLabel("Slug", { exact: true }).fill(slug);
    const created = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/teams/"
      && r.request().method() === "POST");
    await create.getByRole("button", { name: "Create team", exact: true }).click();
    teamId = (await json<{ id: string }>(await created, "Create the QA team through the dialog", 201)).id;
    await expect(create).toBeHidden();

    // The tester's case is a team that has members: add the tester through the UI.
    await page.getByRole("button", { name: `Manage members of ${name}` }).click();
    const members = page.getByRole("dialog", { name: `Members of ${name}` });
    await members.getByRole("combobox", { name: "Colleague" }).selectOption(rt.actor.membership.id);
    const added = page.waitForResponse((r) => new URL(r.url()).pathname === `/api/teams/${teamId}/members`
      && r.request().method() === "POST");
    await members.getByRole("button", { name: "Add member", exact: true }).click();
    expect((await json<{ member_count: number }>(await added, "Add the tester to the QA team")).member_count).toBe(1);
    // The dialog refuses to close while the save is still settling; wait for it
    // to finish, as a user sees the busy state clear, then close it.
    await expect(members.locator("[aria-busy]")).toHaveAttribute("aria-busy", "false");
    await page.keyboard.press("Escape");
    await expect(members).toBeHidden();
    const row = page.getByTestId("teams-list").locator("li").filter({ hasText: slug });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("1 member");

    let deleteRequests = 0;
    page.on("request", (r) => {
      if (r.method() === "DELETE" && new URL(r.url()).pathname === `/api/teams/${teamId}`) deleteRequests += 1;
    });
    const dialog = page.getByRole("alertdialog", { name: `Delete team "${name}"?` });
    const cancel = dialog.getByRole("button", { name: "Cancel", exact: true });
    const confirm = dialog.getByRole("button", { name: "Delete team", exact: true });

    // Delete asks first: the confirmation names the team and its member count.
    const impact = page.waitForResponse((r) => new URL(r.url()).pathname === `/api/teams/${teamId}/deletion-impact`);
    await page.getByTestId(`team-delete-${slug}`).click();
    expect((await impact).status(), "Read what deleting the team changes").toBe(200);
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(name);
    await expect(dialog).toContainText("Its 1 member will be taken off the team");
    await expect(dialog).toContainText("This cannot be undone.");
    await expect(dialog).toContainText("No matters, access grants or ethical walls refer to this team.");
    await expect(cancel).toBeFocused();
    await expect(confirm).toBeEnabled();
    for (const control of [cancel, confirm]) {
      const box = await control.boundingBox();
      expect(box, "Both choices are on screen").not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 1);
      expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height + 1);
    }
    await expectNoPageOverflow(page);
    expect(deleteRequests, "Opening the confirmation deletes nothing").toBe(0);
    await markPositive(info, "aishwarya-team-delete-asks-first", { team_id: teamId, viewport: viewport.width });

    // Cancel leaves the team unchanged: on screen, after a reload, and in the API.
    await cancel.click();
    await expect(dialog).toBeHidden();
    expect(deleteRequests, "Cancel sends no delete").toBe(0);
    await expect(row).toContainText("1 member");
    await page.reload();
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("1 member");
    const kept = (await listTeams("Read teams after Cancel")).teams.find((team) => team.id === teamId);
    expect(kept?.member_count, "The cancelled team keeps its member").toBe(1);
    await markPositive(info, "aishwarya-team-delete-cancel-keeps-team", { team_id: teamId });

    // Delete then confirm removes it.
    await page.getByTestId(`team-delete-${slug}`).click();
    await expect(dialog).toBeVisible();
    await expect(confirm).toBeEnabled();
    const deleted = page.waitForResponse((r) => r.request().method() === "DELETE"
      && new URL(r.url()).pathname === `/api/teams/${teamId}`);
    await confirm.click();
    expect((await deleted).status(), "Delete the QA team after confirming").toBe(204);
    await expect(dialog).toBeHidden();
    expect(deleteRequests, "Exactly one delete, sent by the confirm button").toBe(1);
    await expect(page.getByTestId("teams-list").locator("li").filter({ hasText: slug })).toHaveCount(0);
    expect((await listTeams("Read teams after Delete")).teams.some((team) => team.id === teamId)).toBe(false);
    await markPositive(info, "aishwarya-team-delete-confirm-deletes", { team_id: teamId });
    teamId = undefined;
  } finally {
    if (teamId) {
      // Retire the QA team only if an assertion failed before the journey deleted it;
      // a cleanup that could not delete it is recorded, never silent.
      const cleanup = await request.delete(`${rt.api.origin}/api/teams/${teamId}`, { headers: rt.headers });
      if (![204, 404].includes(cleanup.status())) {
        info.annotations.push({ type: "residue", description: `QA team ${teamId} left behind: cleanup returned ${cleanup.status()}` });
      }
    }
    await rt.release();
  }
}

test("row 3: deleting a team with members asks first, Cancel keeps it, Delete removes it", async (
  { page, request, baseURL }, info,
) => {
  test.setTimeout(240_000);
  await journey(page, request, baseURL, info, DESKTOP);
});

test("row 3 [mobile]: the team delete confirmation works on a phone", async (
  { page, request, baseURL }, info,
) => {
  test.setTimeout(240_000);
  await journey(page, request, baseURL, info, MOBILE);
});
