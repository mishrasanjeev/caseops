import { expect, type Locator, type Page } from "@playwright/test";

/**
 * A matter shows six tabs (Overview, Hearings, Documents, Drafts, Tasks &
 * Deadlines, Billing) and a More button that holds the rest. Brings one tab
 * into view, opening More first when the tab sits there, and returns its link.
 */
export async function revealMatterTab(page: Page, label: string): Promise<Locator> {
  const nav = page.getByRole("navigation", { name: "Matter cockpit tabs" });
  await expect(nav).toBeVisible();
  const anchors = nav.locator("a[href]");
  const texts = await anchors.allTextContents();
  const at = texts.findIndex((text) => text.trim() === label);
  expect(at, `${label} is a matter tab`).toBeGreaterThanOrEqual(0);
  const underMore = await anchors
    .nth(at)
    .evaluate((node) => Boolean(node.closest('[data-testid="matter-tabs-more-panel"]')));
  if (underMore) {
    const more = nav.getByTestId("matter-tabs-more");
    // A click that lands before the page is interactive does nothing: retry.
    await expect(async () => {
      // Bounded, so a click that cannot land fails this attempt instead of
      // waiting out a configuration that sets no action timeout.
      if ((await more.getAttribute("aria-expanded")) !== "true") await more.click({ timeout: 5_000 });
      await expect(more).toHaveAttribute("aria-expanded", "true", { timeout: 1_000 });
    }).toPass({ timeout: 15_000 });
  }
  const link = nav.getByRole("link", { name: label, exact: true });
  await expect(link, `${label} is reachable from the matter tabs`).toBeVisible();
  return link;
}
