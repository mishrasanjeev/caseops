import { expect, type Locator, type Page } from "@playwright/test";

/**
 * The workspace sidebar shows the daily links at once. Every other group
 * (Intellectual property, More, Admin) is a disclosure that starts closed, and
 * opens by itself only while the current page is inside it.
 *
 * Pass the desktop page, or the phone drawer when it is open: at a phone
 * width the desktop sidebar is still in the DOM, hidden by CSS, so a
 * page-wide lookup would match both.
 */
export type SidebarGroupKey = "ip" | "more" | "admin";

async function ensureOpen(toggle: Locator): Promise<void> {
  await toggle.scrollIntoViewIfNeeded();
  await expect(toggle).toBeVisible();
  // A click that lands before the page is interactive does nothing, and the
  // remembered state is applied just after mount: retry until the group is open.
  await expect(async () => {
    // Bounded, so a click that cannot land fails this attempt instead of
    // waiting out a configuration that sets no action timeout.
    if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click({ timeout: 5_000 });
    await expect(toggle).toHaveAttribute("aria-expanded", "true", { timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
}

/** Opens one sidebar group, as a user does by clicking its header; returns the header. */
export async function openSidebarGroup(
  scope: Page | Locator,
  key: SidebarGroupKey,
): Promise<Locator> {
  const toggle = scope.getByTestId(`sidebar-group-${key}`);
  await ensureOpen(toggle);
  return toggle;
}

/** Opens every sidebar group that is closed. */
export async function openAllSidebarGroups(scope: Page | Locator): Promise<void> {
  const toggles = scope.locator('[data-testid^="sidebar-group-"]');
  await expect(toggles.first()).toBeVisible();
  for (const toggle of await toggles.all()) await ensureOpen(toggle);
}

/**
 * Brings one sidebar destination into view: opens the group that holds it
 * when that group is closed, and opens its nested sub-category accordion inside
 * More (BUG-03, 2026-12-22) if applicable. The daily links need no step.
 */
export async function revealSidebarLink(scope: Page | Locator, label: string): Promise<Locator> {
  const nav = scope.getByTestId("sidebar-nav-scroller");
  const anchor = nav.locator(`a[aria-label=${JSON.stringify(label)}]`);
  await expect(anchor, `${label} is a sidebar destination`).toHaveCount(1);
  const { listId, clusterId } = await anchor.evaluate((node) => ({
    listId: node.closest("ul")?.id ?? "",
    clusterId: node.closest("li[data-more-cluster-item]")?.getAttribute("data-more-cluster-item") ?? "",
  }));
  const toggle = nav.locator(`button[aria-controls=${JSON.stringify(listId)}]`);
  if ((await toggle.count()) > 0) await ensureOpen(toggle);
  if (clusterId) {
    const clusterToggle = nav.getByTestId(`sidebar-more-cluster-${clusterId}`);
    if ((await clusterToggle.count()) > 0) await ensureOpen(clusterToggle);
  }
  const link = nav.getByRole("link", { name: label, exact: true });
  await link.scrollIntoViewIfNeeded();
  await expect(link, `${label} is reachable in the sidebar`).toBeVisible();
  return link;
}
