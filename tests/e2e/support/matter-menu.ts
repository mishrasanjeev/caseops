import { expect, type Locator, type Page } from "@playwright/test";

/**
 * Since 5 December 2026 (owner decision) "Dispose matter" and "Reopen matter"
 * are in the matter's own menu, "Matter actions", in the header of every
 * matter page. They are no longer on the Overview's summary card. The Matters
 * list keeps its Dispose / Reopen button on each row; that needs none of this.
 */

/** Open "Matter actions" if it is shut and hand back the item, proven on screen. */
export async function matterLifecycleItem(page: Page, action: "dispose" | "reopen"): Promise<Locator> {
  const menu = page.getByTestId("matter-menu");
  await expect(menu).toBeVisible();
  if ((await menu.getAttribute("aria-expanded")) !== "true") await menu.click();
  const item = page.getByTestId(`matter-${action}-trigger`);
  await expect(item).toBeVisible();
  return item;
}

/** Choose Dispose matter or Reopen matter; returns once the reason box is on screen. */
export async function openMatterLifecycle(page: Page, action: "dispose" | "reopen"): Promise<void> {
  await (await matterLifecycleItem(page, action)).click();
  await expect(page.getByTestId("matter-lifecycle-reason")).toBeVisible();
}

/** Prove the matter offers this action (so it is in the matching state), then shut the menu. */
export async function expectMatterLifecycleOffered(page: Page, action: "dispose" | "reopen"): Promise<void> {
  await matterLifecycleItem(page, action);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId(`matter-${action}-trigger`)).toBeHidden();
}
