import { expect, type Locator } from "@playwright/test";

/**
 * Nothing inside `scope` reaches past the left or right edge of the window.
 *
 * The workspace shell clips sideways overflow, so the page's own scroll width
 * never grows and cannot show that a strip or a menu runs off the screen.
 * This reads the boxes of the elements themselves. Use it on a region that
 * has no sideways scroller of its own (a tab strip, a menu, a header).
 */
export async function expectNothingOffScreenSideways(scope: Locator, label: string): Promise<void> {
  await expect(scope).toBeVisible();
  const offenders = await scope.evaluate((root) => {
    const width = document.documentElement.clientWidth;
    return [root, ...Array.from(root.querySelectorAll<HTMLElement>("*"))]
      .map((element) => ({ element, box: element.getBoundingClientRect() }))
      .filter(({ box }) => box.width > 0 && box.height > 0 && (box.right > width + 1 || box.left < -1))
      .slice(0, 5)
      .map(({ element, box }) =>
        `${element.tagName.toLowerCase()} "${(element.textContent ?? "").trim().slice(0, 40)}" ` +
        `left=${Math.round(box.left)} right=${Math.round(box.right)} of ${width}`,
      );
  });
  expect(offenders, label).toEqual([]);
}
