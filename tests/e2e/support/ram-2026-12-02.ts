/**
 * Shared journeys for the Ram 2026-12-02 workbook specs. Every record under
 * test is created through the product UI on a clock-stamped QA matter in the
 * tester's own tenant, and the QA matter is disposed through the UI at the end
 * (production tenants retain every run's records).
 */
import { expect, type APIRequestContext, type Page } from "@playwright/test";

import { json, stamp, type TesterRuntime } from "./ram-bugs4";

export const stampedCode = (prefix: string) => stamp(prefix).replace(/[^A-Za-z0-9]+/g, "-").toUpperCase();

export async function createQaMatterThroughUi(
  page: Page, rt: TesterRuntime, label: string, codePrefix: string,
): Promise<{ id: string; code: string; title: string }> {
  const code = stampedCode(codePrefix);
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
  const moreToggle = dialog.getByTestId("new-matter-more-details");
  if ((await moreToggle.getAttribute("aria-expanded")) !== "true") await moreToggle.click();
  await dialog.getByLabel("Opposing party").fill("Synthetic QA respondent");
  const created = page.waitForResponse(r => new URL(r.url()).pathname === "/api/matters/" && r.request().method() === "POST");
  await dialog.getByRole("button", { name: "Create matter" }).click();
  const matter = await json(await created, "Create the QA matter through the New matter dialog");
  expect(matter.matter_code).toBe(code);
  await expect(dialog).toBeHidden();
  return { id: matter.id as string, code, title };
}

export async function disposeQaMatterThroughUi(page: Page, rt: TesterRuntime, matterId: string, reason: string) {
  await page.goto(`${rt.web.origin}/app/matters/${matterId}`);
  // Dispose is in the matter's own menu since 5 December 2026. The steps are
  // written out here and not imported from ./matter-menu: a web unit test reads
  // the conversations spec, so every file this helper imports becomes an input
  // of the web image build and would have to be registered as one.
  const menu = page.getByTestId("matter-menu");
  await expect(menu).toBeVisible();
  if ((await menu.getAttribute("aria-expanded")) !== "true") await menu.click();
  await page.getByTestId("matter-dispose-trigger").click();
  await expect(page.getByTestId("matter-lifecycle-reason")).toBeVisible();
  await page.getByTestId("matter-lifecycle-reason").fill(reason);
  const disposed = page.waitForResponse(r =>
    new URL(r.url()).pathname === `/api/matters/${matterId}/lifecycle/status` && r.request().method() === "PATCH");
  await page.getByTestId("matter-lifecycle-confirm").click();
  expect((await json(await disposed, "Dispose the QA matter")).status).toBe("disposed");
}

/** Production never rewrites the tester's AI policy; a loopback tenant is enabled here. */
export async function ensureAssistantEnabled(request: APIRequestContext, rt: TesterRuntime) {
  const policy = await json<{ policy_version: number; workspace_assistant_enabled: boolean; assistant_retention_days: number }>(
    await request.get(`${rt.api.origin}/api/admin/tenant-ai-policy`, { headers: rt.headers }), "Read the assistant policy");
  if (policy.workspace_assistant_enabled) return;
  if (!rt.local) throw new Error("Ask Workspace must already be enabled in test-legal; this spec never rewrites it.");
  await json(await request.patch(`${rt.api.origin}/api/admin/tenant-ai-policy`, { headers: rt.headers, data: {
    expected_version: policy.policy_version, workspace_assistant_enabled: true,
    allowed_models_assistant: ["caseops-mock-1"], assistant_retention_days: policy.assistant_retention_days,
  } }), "Enable the loopback tenant's assistant");
}
