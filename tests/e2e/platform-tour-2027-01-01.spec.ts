import { randomUUID } from "node:crypto";

import { expect, test, type APIResponse, type Page, type Response } from "@playwright/test";

import { apiBaseUrl } from "./support/env";

type Tenant = { slug: string; email: string; password: string };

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
  const slug = `tour-${randomUUID()}`;
  const email = `${slug}@example.com`;
  const password = `Synthetic!${randomUUID()}`;
  await body<{ access_token: string }>(
    await page.request.post(`${apiBaseUrl}/api/bootstrap/company`, {
      data: {
        company_name: "Platform Tour Chambers",
        company_slug: slug,
        company_type: "law_firm",
        owner_full_name: "Tour Owner",
        owner_email: email,
        owner_password: password,
      },
    }),
    "Fresh isolated tenant",
  );
  return { slug, email, password };
}

async function signIn(page: Page, tenant: Tenant): Promise<void> {
  await page.goto("/sign-in");
  await page.locator("#email").fill(tenant.email);
  await page.locator("#company-slug").fill(tenant.slug);
  await page.locator("#password").fill(tenant.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL(/\/app(?:[/?]|$)/);
  await expect(page.getByRole("heading", { level: 1, name: /^Today$/ })).toBeVisible();
}

test.describe("Interactive platform tour", () => {
  test("[local-only] pops up on first login, traverses screens, persists completion, and relaunches from topbar, user menu, and guide", async ({ page }) => {
    const tenant = await freshTenant(page);
    await page.setViewportSize({ width: 1366, height: 800 });
    await signIn(page, tenant);

    const card = page.getByTestId("platform-tour-card");
    await expect(card).toBeVisible();
    await expect(card).toHaveAttribute("role", "region");
    await expect(card).toHaveAttribute("data-tour-step", "today");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(card.getByTestId("platform-tour-on-screen")).toContainText("You are on this screen");

    // Step forward and jump directly to Matters via the live button; tour travels with the user.
    await card.getByTestId("platform-tour-next").click();
    await expect(card).toHaveAttribute("data-tour-step", "matters");
    await card.getByTestId("platform-tour-open-screen").click();
    await expect(page).toHaveURL(/\/app\/matters$/);
    await expect(card).toBeVisible();
    await expect(card.getByTestId("platform-tour-on-screen")).toContainText("You are on this screen");

    // Jump to final step via step pill and finish.
    await card.getByRole("button", { name: "Tour step 7: Search & Help" }).click();
    await expect(card).toHaveAttribute("data-tour-step", "search-guide");
    await card.getByTestId("platform-tour-finish").click();
    await expect(card).toHaveCount(0);

    // Returning to /app after reload must NOT auto-open again.
    await page.goto("/app");
    await expect(page.getByRole("heading", { level: 1, name: /^Today$/ })).toBeVisible();
    await expect(card).toHaveCount(0);

    // Relaunch anytime from the Topbar Tour button.
    await page.getByTestId("topbar-tour-trigger").click();
    await expect(card).toBeVisible();
    await card.getByTestId("platform-tour-dismiss").click();
    await expect(card).toHaveCount(0);

    // Relaunch anytime from the avatar menu.
    await page.getByRole("button", { name: "Open user menu" }).click();
    await page.getByTestId("user-menu-tour").click();
    await expect(card).toBeVisible();
    await card.getByTestId("platform-tour-dismiss").click();
    await expect(card).toHaveCount(0);

    // Relaunch anytime from /app/guide.
    await page.goto("/app/guide");
    await expect(page.getByTestId("guide-start-tour")).toBeVisible();
    await page.getByTestId("guide-start-tour").click();
    await expect(card).toBeVisible();

    // Phone viewport must keep zero horizontal overflow while tour is open.
    await page.setViewportSize({ width: 393, height: 851 });
    await expect(card).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});
