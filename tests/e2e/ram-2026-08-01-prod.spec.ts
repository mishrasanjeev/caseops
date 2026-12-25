import { expect, test, type Page } from "@playwright/test";

const PROD_BASE_URL = process.env.PROD_BASE_URL ?? "https://caseops.ai";
const COMPANY_SLUG = process.env.CASEOPS_RAM_PROD_SLUG ?? "legal";
const TESTER_EMAIL = process.env.CASEOPS_RAM_PROD_EMAIL ?? "hari.gupta@gmail.com";
// The readiness reasons a tenant clears itself in Workspace configuration.
const TENANT_SETUP_REASONS = ["workspace_not_configured", "tenant_disabled", "readiness_test_failed"];

function requiredPassword(): string {
  const password = process.env.CASEOPS_RAM_PROD_PASSWORD?.trim() ?? "";
  if (!password) throw new Error("CASEOPS_RAM_PROD_PASSWORD is required for production proof.");
  return password;
}

async function signIn(page: Page): Promise<void> {
  await page.goto(`${PROD_BASE_URL}/sign-in`);
  await page.locator("#company-slug").fill(COMPANY_SLUG);
  await page.locator("#email").fill(TESTER_EMAIL);
  await page.locator("#password").fill(requiredPassword());
  const login = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/auth/login" &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: /^Sign in$/ }).click();
  expect((await login).status()).toBe(200);
  await page.waitForURL(new RegExp(`${PROD_BASE_URL}/app(?:[/?]|$)`));
}

test.describe("Ram 2026-08-01 deployed IP slices", () => {
  test.setTimeout(120_000);

  // December 3, 2026: every plan includes the IP workspace. This QA tenant never
  // held the retired IP add-on, so it proves no plan gate remains on the serving
  // release, while its unfinished IP setup still keeps the records closed.
  test("exact production revision includes the IP workspace in the plan and keeps it closed until setup at desktop and 360px", async ({
    page,
  }) => {
    await signIn(page);
    const docketRequests: string[] = [];
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === "/api/ip/dockets") {
        docketRequests.push(request.url());
      }
    });
    const readinessRequest = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/ip/readiness" &&
        response.request().method() === "GET",
    );
    await page.goto(`${PROD_BASE_URL}/app/ip`);
    const readinessResponse = await readinessRequest;
    expect(readinessResponse.status()).toBe(200);
    const readiness = (await readinessResponse.json()) as {
      workspace_available: boolean;
      features: Array<{
        feature_id: string;
        available: boolean;
        reason: string;
        blocked_reasons: string[];
        entitled: boolean;
      }>;
    };
    expect(readiness.workspace_available).toBe(false);
    for (const feature of readiness.features) {
      expect(feature.entitled, `${feature.feature_id} is included in every plan`).toBe(true);
      expect(feature.blocked_reasons, `${feature.feature_id} has no plan gate`).not.toContain("missing_entitlement");
    }
    const core = readiness.features.find((feature) => feature.feature_id === "workspace_core");
    expect(core, "readiness lists workspace_core").toBeDefined();
    expect(core!.available).toBe(false);
    expect(core!.blocked_reasons.length).toBeGreaterThan(0);
    for (const reason of core!.blocked_reasons) {
      expect(TENANT_SETUP_REASONS, `workspace_core waits only on the tenant's own setup, not ${reason}`).toContain(reason);
    }

    await expect(page.getByRole("heading", { name: "IP workspace setup" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Readiness checks" })).toBeVisible();
    await expect(page.getByTestId("ip-readiness-workspace_core")).toContainText("Disabled");
    await expect(page.getByTestId("ip-readiness-workspace_core")).toContainText("Needs setup");
    await expect(page.getByText(/not in your plan/i)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "New trademark" })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "IP docket", exact: true })).toHaveCount(0);
    expect(docketRequests).toEqual([]);

    await page.setViewportSize({ width: 360, height: 800 });
    await page.reload();
    await expect(page.getByRole("heading", { name: "IP workspace setup" })).toBeVisible();
    for (const feature of readiness.features) {
      const row = page.getByTestId(`ip-readiness-${feature.feature_id}`);
      await row.scrollIntoViewIfNeeded();
      await expect(row).toBeVisible();
      const box = await row.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(360);
    }
    await expect(page.getByRole("button", { name: "New trademark" })).toHaveCount(0);
    expect(docketRequests).toEqual([]);
  });
});
