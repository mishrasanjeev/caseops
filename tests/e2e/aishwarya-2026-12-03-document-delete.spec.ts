/**
 * Aishwarya (nova-legal, 2026-12-03), "Caseops Bugs (5)" row 6, enhancement:
 * "Document Delete Option and Role-Based Delete Permission Not Available".
 * Expected: a documents:delete permission under Admin -> Roles -> Documents,
 * unchecked by default for employee roles; only holders see Delete; a
 * confirmation lists the document's dependencies before a safe deletion.
 *
 * Journey (local and production, as the reporting-role admin tester, desktop
 * and phone): a clock-stamped QA matter is created through the UI and a
 * clock-stamped document is uploaded through the Documents tab. The row's
 * Delete opens the dialog with its dependency list; Cancel keeps the document;
 * Delete with a reason removes the row, confirms it in a status message and
 * removes the document from the API list (the download answers 404). Admin ->
 * Roles then lists "Delete documents" (documents:delete) under Documents,
 * unchecked for a new role; a clock-stamped custom role is created through the
 * UI without it, read back unchecked, and revoked. The QA matter is disposed.
 */
import { expect, test, type APIRequestContext, type Page, type TestInfo } from "@playwright/test";

import { createQaMatterThroughUi, disposeQaMatterThroughUi } from "./support/ram-2026-12-02";
import { expectNoPageOverflow, json, markPositive, prepareTester, stamp, type TesterRuntime } from "./support/ram-bugs4";

test.use({ trace: "off", screenshot: "off", video: "off", storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "default", retries: 0 });

const DESKTOP = { width: 1440, height: 900 };
const MOBILE = { width: 393, height: 851 };

type WorkspaceAttachment = { id: string; original_filename: string };

async function listedDocumentIds(request: APIRequestContext, rt: TesterRuntime, matterId: string) {
  const workspace = await json<{ attachments: WorkspaceAttachment[] }>(
    await request.get(`${rt.api.origin}/api/matters/${matterId}/workspace`, { headers: rt.headers }),
    "Read the matter's document list");
  return workspace.attachments.map(row => row.id);
}

async function uploadThroughDocumentsTab(page: Page, rt: TesterRuntime, matterId: string, filename: string) {
  await page.goto(`${rt.web.origin}/app/matters/${matterId}/documents`);
  const input = page.getByTestId("matter-attachment-file-input");
  await expect(page.getByTestId("matter-attachment-upload")).toBeVisible();
  await page.getByTestId("matter-attachment-document-type").selectOption("other");
  await page.getByTestId("matter-attachment-lifecycle-stage").selectOption("other");
  await page.locator("#upload-document-date").fill("2026-12-10");
  const uploaded = page.waitForResponse(r => new URL(r.url()).pathname === `/api/matters/${matterId}/attachments`
    && r.request().method() === "POST", { timeout: 60_000 });
  await input.setInputFiles({
    name: filename,
    mimeType: "text/plain",
    buffer: Buffer.from(`${filename}\nSynthetic QA document uploaded to the wrong matter by mistake.\n`),
  });
  const attachment = await json<WorkspaceAttachment>(await uploaded, "Upload the QA document through the Documents tab");
  expect(attachment.original_filename).toBe(filename);
  await expect(page.getByTestId(`matter-attachment-name-${attachment.id}`)).toBeVisible({ timeout: 30_000 });
  return attachment.id;
}

async function rolesTab(page: Page, rt: TesterRuntime, info: TestInfo, viewport: number) {
  await page.goto(`${rt.web.origin}/app/admin/roles`);
  const checkbox = page.getByTestId("capability-documents:delete");
  await expect(checkbox).toBeVisible({ timeout: 30_000 });
  await expect(checkbox, "Delete documents is unchecked for a new role").not.toBeChecked();
  await expect(checkbox).toBeEnabled();
  const group = page.locator("fieldset").filter({ has: checkbox });
  await expect(group.locator("legend")).toHaveText("Documents");
  await expect(group).toContainText("Delete documents");
  await expect(group).toContainText("documents:delete");
  await expect(page.getByTestId("capability-documents:delete-description")).toContainText("never destroyed");
  await expectNoPageOverflow(page);

  // A clock-stamped custom role created through the UI without the permission.
  const roleName = stamp("AW6 QA role");
  await page.getByTestId("custom-role-name").fill(roleName);
  await page.getByTestId("capability-documents:upload").check();
  const created = page.waitForResponse(r => new URL(r.url()).pathname === "/api/companies/current/roles"
    && r.request().method() === "POST");
  await page.getByTestId("custom-role-save").click();
  const role = await json<{ id: string; slug: string; permissions: string[] }>(await created,
    "Create the QA custom role through Admin -> Roles");
  expect(role.permissions).toEqual(["documents:upload"]);
  const saved = page.getByTestId(`custom-role-${role.slug}`);
  await saved.scrollIntoViewIfNeeded();
  await saved.click();
  await expect(page.getByTestId("custom-role-name")).toHaveValue(roleName);
  await expect(page.getByTestId("capability-documents:delete"), "the saved role reads back without delete")
    .not.toBeChecked();
  await expect(page.getByTestId("capability-documents:upload")).toBeChecked();
  await markPositive(info, "aw6-roles-documents-delete-unchecked", { role_id: role.id, viewport });

  const revoked = page.waitForResponse(r => new URL(r.url()).pathname === `/api/companies/current/roles/${role.id}`
    && r.request().method() === "DELETE");
  // Revoking a role is confirmed first (row 3's product-wide confirmation sweep).
  await page.getByTestId("custom-role-revoke").click();
  const confirmRevoke = page.getByRole("alertdialog", { name: `Revoke the role "${roleName}"?` });
  await expect(confirmRevoke).toBeVisible();
  await confirmRevoke.getByRole("button", { name: "Revoke role", exact: true }).click();
  expect((await revoked).status()).toBe(200);
  await expect(confirmRevoke).toBeHidden();
  await expect(page.getByTestId(`custom-role-${role.slug}`)).toHaveCount(0);
}

async function journey(page: Page, request: APIRequestContext, baseURL: string | undefined, info: TestInfo,
  viewport: { width: number; height: number }) {
  const rt = await prepareTester(page, request, baseURL, viewport);
  const me = await json<{ capabilities?: string[] }>(
    await request.get(`${rt.api.origin}/api/auth/me`, { headers: rt.headers }), "Read the tester's capabilities");
  expect(me.capabilities ?? [], "The admin tester must hold documents:delete").toContain("documents:delete");

  const matter = await createQaMatterThroughUi(page, rt, "AW6 QA document delete matter", "QA-AW6");
  const filename = `${stamp("aw6-wrong-upload").replace(/[^A-Za-z0-9-]+/g, "-")}.txt`;
  const documentId = await uploadThroughDocumentsTab(page, rt, matter.id, filename);

  // Delete is on the row; the dialog lists the document's dependencies first.
  const remove = page.getByTestId(`matter-attachment-delete-${documentId}`);
  await remove.scrollIntoViewIfNeeded();
  await expect(remove).toHaveAccessibleName(`Delete ${filename}`);
  await remove.click();
  const dialog = page.getByTestId("delete-document-dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("heading", { name: "Delete document" })).toBeVisible();
  await expect(dialog).toContainText(filename);
  await expect(dialog.getByTestId("delete-document-retention")).toContainText("Nothing is destroyed");
  // A fresh upload has no linked records; while it is still being processed the
  // only entry is that its processing will stop.
  const dependencies = dialog.getByTestId("delete-document-dependencies");
  const none = dialog.getByTestId("delete-document-no-dependencies");
  await expect(none.or(dependencies)).toBeVisible({ timeout: 30_000 });
  if (await dependencies.isVisible()) {
    await expect(dependencies.locator("li")).toHaveCount(1);
    await expect(dependencies.getByTestId("delete-document-dependency-processing")).toBeVisible();
  }
  await expect(dialog.getByTestId("delete-document-blocking")).toHaveCount(0);
  await expectNoPageOverflow(page);

  // Cancel keeps it.
  await dialog.getByTestId("delete-document-cancel").click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId(`matter-attachment-name-${documentId}`)).toBeVisible();
  expect(await listedDocumentIds(request, rt, matter.id)).toContain(documentId);
  await markPositive(info, "aw6-cancel-keeps-document", { viewport: viewport.width });

  // Delete with a reason removes it.
  await remove.click();
  await expect(dialog).toBeVisible();
  const confirm = dialog.getByTestId("delete-document-confirm");
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel("Reason for deleting").fill("Synthetic QA document uploaded to the wrong matter.");
  await expect(confirm).toBeEnabled();
  const deleted = page.waitForResponse(r => new URL(r.url()).pathname === `/api/matters/${matter.id}/attachments/${documentId}`
    && r.request().method() === "DELETE");
  await confirm.click();
  const result = await json<{ already_deleted: boolean; filename: string }>(await deleted, "Delete the QA document");
  expect(result.already_deleted).toBe(false);
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId(`matter-attachment-name-${documentId}`)).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByTestId("matter-document-deleted-status")).toContainText(`Deleted ${filename}.`);
  expect(await listedDocumentIds(request, rt, matter.id)).not.toContain(documentId);
  const download = await request.get(`${rt.api.origin}/api/matters/${matter.id}/attachments/${documentId}/download`,
    { headers: rt.headers });
  expect(download.status(), "a deleted document no longer downloads").toBe(404);
  await expectNoPageOverflow(page);
  await markPositive(info, "aw6-delete-removes-document", { document_id: documentId, viewport: viewport.width });

  await rolesTab(page, rt, info, viewport.width);
  await disposeQaMatterThroughUi(page, rt, matter.id, "AW6 document delete journey complete; retiring the synthetic QA matter.");
  await rt.release();
}

test("row 6: an admin deletes a wrongly uploaded document after reviewing its dependencies; Roles lists documents:delete", async (
  { page, request, baseURL }, info,
) => {
  test.setTimeout(360_000);
  await journey(page, request, baseURL, info, DESKTOP);
});

test("row 6 [mobile]: document delete and the Roles permission work on a phone", async (
  { page, request, baseURL }, info,
) => {
  test.setTimeout(360_000);
  await journey(page, request, baseURL, info, MOBILE);
});
