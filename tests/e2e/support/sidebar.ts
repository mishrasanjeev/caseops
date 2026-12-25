import { expect, type Locator, type Page } from "@playwright/test";

/**
 * R5 flat navigation: the sidebar shows the 7 daily links plus IP (when
 * enabled) and Settings with no collapsible groups or nested menus.
 *
 * Pass the desktop page, or the phone drawer when it is open: at a phone
 * width the desktop sidebar is still in the DOM, hidden by CSS, so a
 * page-wide lookup would match both.
 */
export type SidebarGroupKey = "ip" | "more" | "admin";

/**
 * Legacy helper retained for callers that previously expanded a sidebar group.
 * Under R5's flat sidebar there are no collapsible group toggles, so this
 * verifies the sidebar navigation has rendered and returns its scroller.
 */
export async function openSidebarGroup(
  scope: Page | Locator,
  _key: SidebarGroupKey,
): Promise<Locator> {
  const nav = scope.getByTestId("sidebar-nav-scroller");
  await expect(nav).toBeVisible();
  return nav;
}

/** Legacy no-op under R5's flat sidebar; confirms the nav is visible. */
export async function openAllSidebarGroups(scope: Page | Locator): Promise<void> {
  const nav = scope.getByTestId("sidebar-nav-scroller");
  await expect(nav).toBeVisible();
}

/**
 * Brings one top-level sidebar destination into view and verifies it is
 * visible and reachable.
 */
export async function revealSidebarLink(scope: Page | Locator, label: string): Promise<Locator> {
  const nav = scope.getByTestId("sidebar-nav-scroller");
  const link = nav.getByRole("link", { name: label, exact: true });
  await expect(link, `${label} is a sidebar destination`).toHaveCount(1);
  await link.scrollIntoViewIfNeeded();
  await expect(link, `${label} is reachable in the sidebar`).toBeVisible();
  return link;
}
