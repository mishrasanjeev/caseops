/**
 * UX rework Phase 4 (FT-143): browser proof on the loopback stack.
 *
 *  - New matter shows the fields every matter needs; the optional ones are
 *    under More details and are saved exactly as before.
 *  - Cause list opens with tomorrow's list already shown.
 *  - Admin matter billing takes tax rates as percentages.
 *  - Ask Workspace starts over the whole workspace in one click.
 *
 * Every case creates its own tenant, so nothing here can run against
 * production; the titles say so.
 */
import { randomUUID } from "node:crypto";

import { expect, test, type APIResponse, type Page, type Response } from "@playwright/test";

import { apiBaseUrl } from "./support/env";
import { openNewMatterDetails } from "./support/new-matter";
import { expectNothingOffScreenSideways } from "./support/overflow";

type Tenant = { slug: string; email: string; password: string; headers: Record<string, string> };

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
  const slug = `uxp4-${randomUUID()}`;
  const email = `${slug}@example.com`;
  const password = `Synthetic!${randomUUID()}`;
  const actor = await body<{ access_token: string }>(
    await page.request.post(`${apiBaseUrl}/api/bootstrap/company`, {
      data: {
        company_name: "UX rework forms proof",
        company_slug: slug,
        company_type: "law_firm",
        owner_full_name: "Forms Proof Owner",
        owner_email: email,
        owner_password: password,
      },
    }),
    "Fresh isolated tenant",
  );
  return { slug, email, password, headers: { Authorization: `Bearer ${actor.access_token}` } };
}

async function signIn(page: Page, tenant: Tenant): Promise<void> {
  await page.goto("/sign-in");
  await page.locator("#company-slug").fill(tenant.slug);
  await page.locator("#email").fill(tenant.email);
  await page.locator("#password").fill(tenant.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL(/\/app(?:[/?]|$)/);
}

type CreatedMatter = {
  id: string;
  matter_code: string;
  status: string;
  practice_area: string | null;
  temporary_e_case_number: string | null;
  case_number: string | null;
  cnr_number: string | null;
  next_hearing_on: string | null;
  description: string | null;
};

/** Opens New matter and waits until the court has loaded, which is when Create is allowed. */
async function openNewMatter(page: Page) {
  await page.goto("/app/matters");
  await page.locator("main").getByTestId("new-matter-trigger").first().click();
  const dialog = page.getByRole("dialog", { name: "New matter" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId("new-matter-court-combobox")).toHaveValue("Delhi High Court", {
    timeout: 15_000,
  });
  return dialog;
}

async function create(page: Page, dialog: ReturnType<Page["getByRole"]>): Promise<CreatedMatter> {
  const created = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/api/matters/" && response.request().method() === "POST",
  );
  await dialog.getByRole("button", { name: "Create matter", exact: true }).click();
  const matter = await body<CreatedMatter>(await created, "Create the matter through the form");
  await expect(dialog).toBeHidden();
  return matter;
}

/** Tomorrow as this browser sees it, the same day the Cause list opens on. */
const tomorrow = (page: Page) =>
  page.evaluate(() => {
    const day = new Date();
    day.setDate(day.getDate() + 1);
    return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
  });

test("[local-only] New matter is created from the short form, and the optional fields under More details are saved", async ({ page }) => {
  const tenant = await freshTenant(page);
  await page.setViewportSize({ width: 1366, height: 800 });
  await signIn(page, tenant);

  // R6 short form: 5 visible fields — Title, Matter code, Practice area,
  // Client (single combobox), and Court (single combobox). Optional fields
  // including Opposing party sit under More details.
  let dialog = await openNewMatter(page);
  for (const label of ["Title", "Matter code", "Practice area"]) {
    await expect(dialog.getByRole("textbox", { name: label, exact: true })).toBeVisible();
  }
  await expect(dialog.getByLabel("Client", { exact: true })).toBeVisible();
  await expect(dialog.getByLabel("Court", { exact: true })).toBeVisible();
  await expect(dialog.getByTestId("new-matter-more-details")).toHaveAttribute("aria-expanded", "false");
  await expect(dialog.getByTestId("new-matter-details")).toBeHidden();
  await expect(dialog.getByRole("textbox")).toHaveCount(3);
  await expect(dialog.getByRole("combobox", { name: "Status" })).toHaveCount(0);

  const shortCode = `UXP4-${randomUUID().slice(0, 8)}`;
  await dialog.getByLabel("Title", { exact: true }).fill("Short form matter");
  await dialog.getByLabel("Matter code", { exact: true }).fill(shortCode);
  await dialog.getByLabel("Practice area", { exact: true }).fill("Commercial");
  const short = await create(page, dialog);
  expect(short.matter_code.toUpperCase()).toBe(shortCode.toUpperCase());
  expect(short.status).toBe("active");
  expect(short.case_number).toBeNull();
  expect(short.next_hearing_on).toBeNull();

  // The optional fields: opened, filled, and saved exactly as typed.
  dialog = await openNewMatter(page);
  const hearingOn = await tomorrow(page);
  await dialog.getByLabel("Title", { exact: true }).fill("Detailed matter");
  await dialog.getByLabel("Matter code", { exact: true }).fill(`UXP4-${randomUUID().slice(0, 8)}`);
  await dialog.getByLabel("Practice area", { exact: true }).fill("Commercial");
  await openNewMatterDetails(dialog);
  const temporary = `TEMP/2026/${randomUUID().slice(0, 6)}`;
  await dialog.getByLabel("Temporary E-Case number", { exact: true }).fill(temporary);
  await dialog.getByLabel("Case number", { exact: true }).fill("WP(C) 91/2026");
  await dialog.getByLabel("CNR number", { exact: true }).fill("DLHC010091912026");
  await dialog.getByTestId("new-matter-next-hearing-on").fill(hearingOn);
  await dialog.getByLabel("Description", { exact: true }).fill("Recovery of dues under a supply agreement.");
  await dialog.getByTestId("new-matter-status").click();
  await page.getByRole("option", { name: "On hold", exact: true }).click();
  // Closing the section again must not lose what was typed.
  await dialog.getByTestId("new-matter-more-details").click();
  await expect(dialog.getByTestId("new-matter-details")).toBeHidden();
  const detailed = await create(page, dialog);
  expect(detailed).toMatchObject({
    temporary_e_case_number: temporary,
    case_number: "WP(C) 91/2026",
    cnr_number: "DLHC010091912026",
    next_hearing_on: hearingOn,
    description: "Recovery of dues under a supply agreement.",
    status: "on_hold",
  });

  const toDmy = (iso: string) => iso.split("-").reverse().join("-");
  // And they read back from the matter itself, through the edit form.
  await page.goto(`/app/matters/${detailed.id}`);
  await page.getByTestId("matter-edit-open").click();
  await expect(page.getByTestId("matter-edit-temporary-e-case-number")).toHaveValue(temporary);
  await expect(page.getByTestId("matter-edit-case-number")).toHaveValue("WP(C) 91/2026");
  await expect(page.getByTestId("matter-edit-next-hearing")).toHaveValue(toDmy(hearingOn));

  // A mistake in an optional field is never left hidden.
  dialog = await openNewMatter(page);
  await dialog.getByLabel("Title", { exact: true }).fill("Mistake matter");
  await dialog.getByLabel("Matter code", { exact: true }).fill(`UXP4-${randomUUID().slice(0, 8)}`);
  await dialog.getByLabel("Practice area", { exact: true }).fill("Commercial");
  await openNewMatterDetails(dialog);
  await dialog.getByTestId("new-matter-claim-amount").fill("12.345");
  await dialog.getByTestId("new-matter-more-details").click();
  await expect(dialog.getByTestId("new-matter-details")).toBeHidden();
  await dialog.getByRole("button", { name: "Create matter", exact: true }).click();
  await expect(dialog.getByTestId("new-matter-more-details")).toHaveAttribute("aria-expanded", "true");
  await expect(dialog.getByText(/at most two decimals/)).toBeVisible();
  await expect(dialog).toBeVisible();
});

test("[local-only] the Cause list opens with tomorrow's list already shown", async ({ page }) => {
  const tenant = await freshTenant(page);
  await page.setViewportSize({ width: 1366, height: 800 });
  await signIn(page, tenant);
  const listedOn = await tomorrow(page);
  const title = `Cause list arrival ${randomUUID().slice(0, 6)}`;
  const matter = await body<{ id: string }>(
    await page.request.post(`${apiBaseUrl}/api/matters/`, {
      headers: tenant.headers,
      data: {
        matter_code: `UXP4-${randomUUID().slice(0, 8)}`,
        title,
        practice_area: "Commercial",
        forum_level: "high_court",
        court_name: "Delhi High Court",
        status: "active",
      },
    }),
    "Matter",
  );
  await body(
    await page.request.post(`${apiBaseUrl}/api/matters/${matter.id}/hearings`, {
      headers: tenant.headers,
      data: {
        forum_name: "Delhi High Court",
        purpose: "Arguments",
        hearing_on: listedOn,
        time_status: "time_not_published",
        timezone: "Asia/Kolkata",
      },
    }),
    "Hearing listed tomorrow",
  );

  await page.goto("/app/cause-list");
  await expect(page.getByRole("heading", { level: 1, name: "Cause list" })).toBeVisible();
  // Nothing was clicked: the dates are tomorrow and the row is there.
  const main = page.locator("main");
  const listedOnDmy = listedOn.split("-").reverse().join("-");
  await expect(main.getByLabel("From", { exact: true })).toHaveValue(listedOnDmy);
  await expect(main.getByLabel("To", { exact: true })).toHaveValue(listedOnDmy);
  await expect(main.getByRole("cell", { name: title })).toBeVisible();

  // Changing a filter clears it, and it waits for Preview as before.
  await expect(main.getByTestId("cause-list-forum-high-court")).toHaveValue("hc:delhi");
  await main.getByTestId("cause-list-apply-court-filter").click();
  await expect(main.getByText("No preview yet")).toBeVisible();
  await expect(main.getByRole("cell", { name: title })).toHaveCount(0);
  const previewed = page.waitForResponse((response) => {
    if (new URL(response.url()).pathname !== "/api/cause-lists/preview") return false;
    return (response.request().postDataJSON() as { court?: string | null } | null)?.court === "Delhi High Court";
  });
  await main.getByRole("button", { name: /Preview/ }).click();
  expect((await previewed).status()).toBe(200);
  await expect(main.getByRole("cell", { name: title })).toBeVisible();
});

test("[local-only] Admin matter billing takes tax rates as percentages and stores them unchanged", async ({ page }) => {
  const tenant = await freshTenant(page);
  await page.setViewportSize({ width: 1366, height: 800 });
  await signIn(page, tenant);

  await page.goto("/app/admin/matter-billing");
  const save = page.getByRole("button", { name: /Save default profile/i });
  await expect(save).toBeEnabled();
  await expect(page.getByLabel("CGST (%)")).toHaveValue("9");
  await expect(page.getByLabel("SGST (%)")).toHaveValue("9");
  await expect(page.getByLabel("IGST (%)")).toHaveValue("18");
  await expect(page.locator("main").getByText(/\bbps\b/i)).toHaveCount(0);

  await page.getByLabel("GSTIN").fill("07ABCDE1234F1Z5");
  await page.getByLabel("PAN").fill("ABCDE1234F");
  await page.getByRole("combobox", { name: "Place of supply", exact: true }).selectOption("Delhi");
  await page.getByLabel("Default SAC/HSN").fill("9982");
  await page.getByLabel("CGST (%)").fill("2.5");
  await page.getByLabel("SGST (%)").fill("2.5");
  await page.getByLabel("IGST (%)").fill("5");
  const saved = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/api/admin/matter-billing" && response.request().method() === "POST",
  );
  await save.click();
  const profile = await body<{ cgst_rate_bps: number; sgst_rate_bps: number; igst_rate_bps: number }>(
    await saved,
    "Save the billing profile",
  );
  expect(profile).toMatchObject({ cgst_rate_bps: 250, sgst_rate_bps: 250, igst_rate_bps: 500 });

  // After a reload the stored rates read back as the percentages typed.
  await page.reload();
  await expect(page.getByLabel("CGST (%)")).toHaveValue("2.5");
  await expect(page.getByLabel("IGST (%)")).toHaveValue("5");

  // A rate that is not a percentage is refused on its own field.
  await page.getByLabel("CGST (%)").fill("250");
  await page.getByRole("button", { name: /Save default profile/i }).click();
  await expect(page.getByLabel("CGST (%)")).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByText("CGST (%) must be 100 or less.")).toBeVisible();
});

test("[local-only] Ask Workspace starts over the whole workspace in one click", async ({ page }) => {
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
  await page.setViewportSize({ width: 1366, height: 800 });
  await signIn(page, tenant);

  await page.goto("/app/assistant");
  await expect(page.getByTestId("assistant-active-scope")).toContainText("No scope selected");
  const started = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/api/workspace-assistant/sessions" && response.request().method() === "POST",
  );
  await page.getByTestId("assistant-use-whole-workspace").click();
  const session = await body<{ scopes: { scope_type: string }[] }>(await started, "Start the conversation");
  expect(session.scopes.map((scope) => scope.scope_type)).toEqual(["tenant"]);
  await expect(page.getByTestId("assistant-active-scope")).not.toContainText("No scope selected");
  await expect(page.getByRole("textbox", { name: "Ask this workspace" })).toBeVisible();
});

test("[mobile][local-only] New matter on a phone: the short form fits and More details opens in place", async ({ page }) => {
  const tenant = await freshTenant(page);
  await page.setViewportSize({ width: 360, height: 800 });
  await signIn(page, tenant);

  const dialog = await openNewMatter(page);
  const toggle = dialog.getByTestId("new-matter-more-details");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect((await toggle.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await expectNothingOffScreenSideways(dialog, "The short form stays inside the phone screen");

  await openNewMatterDetails(dialog);
  const temporary = dialog.getByLabel("Temporary E-Case number", { exact: true });
  await temporary.scrollIntoViewIfNeeded();
  await expect(temporary).toBeVisible();
  expect((await temporary.boundingBox())!.width).toBeGreaterThan(120);
  await expectNothingOffScreenSideways(dialog, "The opened form stays inside the phone screen");

  await dialog.getByLabel("Title", { exact: true }).fill("Phone matter");
  await dialog.getByLabel("Matter code", { exact: true }).fill(`UXP4-${randomUUID().slice(0, 8)}`);
  await dialog.getByLabel("Practice area", { exact: true }).fill("Commercial");
  await temporary.fill("TEMP/2026/PHONE");
  const matter = await create(page, dialog);
  expect(matter.temporary_e_case_number).toBe("TEMP/2026/PHONE");
});
