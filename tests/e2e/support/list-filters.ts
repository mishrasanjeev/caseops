import { expect, type Page } from "@playwright/test";

/**
 * Below 1024 px the Matters, Notices, Hearings and Intake filters open from a
 * "Filters" button (owner decisions, 5 and 6 December 2026): the list comes
 * first, a search box stays on screen where the page has one, and the button
 * counts the filters in force. At 1024 px and wider the filters are always
 * shown and the button is not there.
 *
 * Call this before using a filter. On a narrow screen it opens the filters if
 * they are closed and waits for them; on a wide screen it only proves the
 * button is absent. Applying or resetting the Matters filters closes them
 * again on a narrow screen, as does choosing an Intake status, so call it
 * again before the next use.
 *
 * It goes by the window's width, not by whether the button happens to be on
 * screen yet: the button is drawn only once the list has loaded.
 */
export async function showListFilters(
  page: Page,
  list: "matter" | "notice" | "hearing" | "intake",
): Promise<void> {
  const width = page.viewportSize()?.width;
  if (width === undefined) throw new Error("showListFilters needs a page with a set window size.");
  const toggle = page.getByTestId(`${list}-filters-toggle`);
  if (list !== "matter" && list !== "notice" && width >= 1024) {
    await expect(toggle, "no Filters button at 1024 px and wider").toBeHidden();
    return;
  }
  await expect(toggle).toBeVisible();
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
}
