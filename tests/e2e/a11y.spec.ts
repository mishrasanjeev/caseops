import { loadAxeBuilder } from "./support/external-journey-loaders";
import { expect, request, test } from "@playwright/test";
import type { APIRequestContext, Page } from "@playwright/test";

import { apiBaseUrl } from "./support/env";

// Phase 10 a11y gate: zero `serious` or `critical` axe violations on the
// public marketing surface, the sign-in page, and the authenticated app
// spine. WCAG 2.1 AA tags only — we are not chasing 2.2 yet.
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

const PASSWORD = "AxeAllyPass123!";

async function bootstrap(api: APIRequestContext, slug: string): Promise<string | null> {
  const resp = await api.post(`${apiBaseUrl}/api/bootstrap/company`, {
    data: {
      company_name: "Axe Ally LLP",
      company_slug: slug,
      company_type: "law_firm",
      owner_full_name: "Axe Ally",
      owner_email: `axe-${slug}@example.com`,
      owner_password: PASSWORD,
    },
  });
  if (resp.status() === 409) return null;
  if (resp.status() !== 200) {
    throw new Error(
      `Bootstrap for slug ${slug} failed with ${resp.status()}: ${await resp.text()}`,
    );
  }
  return ((await resp.json()) as { access_token: string }).access_token;
}

async function createMatter(api: APIRequestContext, token: string, code: string): Promise<string> {
  // No case or filing number, so the Next hearing cell renders its own link:
  // the row holds a link, a status select and a lifecycle button.
  const resp = await api.post(`${apiBaseUrl}/api/matters/`, {
    headers: { Authorization: `Bearer ${token}` },
    data: {
      title: `Axe row matter ${code}`,
      matter_code: code,
      practice_area: "commercial",
      forum_level: "high_court",
      status: "intake",
      court_name: "Delhi High Court",
    },
  });
  expect(resp.status(), await resp.text()).toBe(200);
  return ((await resp.json()) as { id: string }).id;
}

async function signIn(page: Page, slug: string): Promise<void> {
  await page.goto("/sign-in");
  await page.locator("#company-slug").fill(slug);
  await page.locator("#email").fill(`axe-${slug}@example.com`);
  await page.locator("#password").fill(PASSWORD);
  await page.getByRole("button", { name: /^Sign in$/ }).click();
  await page.waitForURL(/\/app/);
}

async function expectNoSeriousViolations(page: Page, label: string) {
  const results = await new (loadAxeBuilder())({ page }).withTags(AXE_TAGS).analyze();
  // A22: a clickable row with role="button" around its links and selects.
  expect(
    results.violations.filter((v) => v.id === "nested-interactive").flatMap((v) => v.nodes.map((n) => n.target.join(" "))),
    `${label} has nested interactive content`,
  ).toEqual([]);
  const blocking = results.violations.filter(
    (v) => v.impact === "critical" || v.impact === "serious",
  );
  if (blocking.length > 0) {
    const summary = blocking
      .map((v) => {
        const nodes = v.nodes
          .slice(0, 5)
          .map((n) => `    · ${n.target.join(" ")} — ${n.failureSummary}`)
          .join("\n");
        return `- [${v.impact}] ${v.id}: ${v.help} (${v.nodes.length} node${
          v.nodes.length === 1 ? "" : "s"
        }) → ${v.helpUrl}\n${nodes}`;
      })
      .join("\n");
    throw new Error(`Axe found blocking violations on ${label}:\n${summary}`);
  }
}

test.describe("Accessibility (axe-core)", () => {
  test("landing page has no serious/critical violations", async ({ page }) => {
    await page.goto("/");
    await expectNoSeriousViolations(page, "/");
  });

  test("sign-in page has no serious/critical violations", async ({ page }) => {
    await page.goto("/sign-in");
    await expect(
      page.getByRole("heading", { level: 1, name: /sign in/i }),
    ).toBeVisible();
    await expectNoSeriousViolations(page, "/sign-in");
  });

  test("authenticated app shell has no serious/critical violations", async ({
    page,
  }, testInfo) => {
    const api = await request.newContext();
    const slug = `axe-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const token = await bootstrap(api, slug);
    expect(token, "a fresh tenant is required").not.toBeNull();
    // Real rows: an empty Matters list never showed axe a clickable row (A22).
    const suffix = slug.slice(-6).toUpperCase();
    const codes = [`AXE-A-${suffix}`, `AXE-B-${suffix}`];
    const ids: string[] = [];
    for (const code of codes) ids.push(await createMatter(api, token!, code));
    await api.dispose();
    await signIn(page, slug);

    await expect(page.getByRole("link", { name: /skip to main content/i })).toHaveCount(1);
    await expect(page.locator("#main")).toBeVisible();

    await page.goto("/app");
    await expectNoSeriousViolations(page, "/app");

    // A22 + R6: Matter rows open through a link on the matter code cell (never a
    // button-role row and never nesting the leading selection checkbox inside a
    // link). Checked at phone and desktop widths.
    for (const width of [393, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/app/matters");
      // Both rows rendered with their selection checkboxes, then axe analyses them.
      for (const code of codes) {
        await expect(page.locator("tbody tr").filter({ hasText: code }).getByLabel(`Select ${code}`)).toBeVisible();
      }
      await expectNoSeriousViolations(page, `/app/matters at ${width}px`);
      await page.screenshot({ path: testInfo.outputPath(`matters-rows-${width}.png`), fullPage: true });
      const primary = page.getByRole("link", { name: codes[1], exact: true });
      await expect(primary).toBeVisible();
      await expect(primary).toHaveAttribute("href", `/app/matters/${ids[1]}`);
      const row = page.locator("tbody tr").filter({ has: primary });
      await expect(row).toHaveCount(1);
      await expect(row).not.toHaveAttribute("role", "button");
      await expect(row).not.toHaveAttribute("tabindex", /.*/);
      await expect(row.getByRole("link", { name: /hearing sync/ })).toHaveCount(0);
      await expect(page.locator("tbody [role='button']")).toHaveCount(0);

      // A click on a non-control cell opens the row.
      await row.getByText(`Axe row matter ${codes[1]}`).click();
      await expect(page).toHaveURL(new RegExp(`/app/matters/${ids[1]}$`));

      // Keyboard: the link is the row's stop, and Enter opens it.
      await page.goto("/app/matters");
      const first = page.getByRole("link", { name: codes[0], exact: true });
      await first.focus();
      await expect(first).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(new RegExp(`/app/matters/${ids[0]}$`));

      // Checking a row checkbox and opening Dispose from the bulk bar do not open the row.
      await page.goto("/app/matters");
      const disposeRow = page.locator("tbody tr").filter({
        has: page.getByRole("link", { name: codes[0], exact: true }),
      });
      await disposeRow.getByLabel(`Select ${codes[0]}`).check();
      await expect(page).toHaveURL(/\/app\/matters$/);
      await page.getByTestId("matters-bulk-bar").getByTestId("matter-dispose-trigger").click();
      const dialog = page.getByRole("dialog", { name: "Dispose matter" });
      await expect(dialog).toBeVisible();
      await dialog.getByRole("heading", { name: "Dispose matter" }).click();
      await expect(page).toHaveURL(/\/app\/matters$/);
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(page).toHaveURL(/\/app\/matters$/);
    }
    await page.setViewportSize({ width: 1280, height: 900 });

    await page.goto("/app/case-tracking");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expectNoSeriousViolations(page, "/app/case-tracking");

    await page.goto("/app/contracts");
    await expectNoSeriousViolations(page, "/app/contracts");
  });
});
