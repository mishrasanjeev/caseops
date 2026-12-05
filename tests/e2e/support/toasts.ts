import { expect, type Locator } from "@playwright/test";

/**
 * Notices are sonner toasts. One that is still fading in or out is lighter
 * than its colours, so a contrast reading taken then can pass or fail for the
 * wrong reason. These helpers hold a notice open and say whether it is fully
 * shown.
 */

export type ToastShownState = { opacity: number; moving: number };

export const TOAST_FULLY_SHOWN: ToastShownState = { opacity: 1, moving: 0 };

export async function toastShownState(notice: Locator): Promise<ToastShownState> {
  return notice.evaluate((element) => {
    // sonner fades the notice and, separately, each of its direct children.
    // The title's own opacity never changes, so multiply up from the title.
    let opacity = 1;
    let node: Element | null = element.querySelector("[data-title]") ?? element;
    while (node) {
      opacity *= Number(getComputedStyle(node).opacity);
      node = node === element ? null : node.parentElement;
    }
    return {
      opacity,
      moving: element.getAnimations({ subtree: true }).filter((animation) => animation.playState === "running").length,
    };
  });
}

/**
 * Keeps the one notice on screen open under the pointer and returns once
 * every fade and slide has finished. sonner stops a notice's clock while the
 * pointer is on the list, so it stays until the pointer moves away. A notice
 * closes itself after four seconds: call this as soon as it is raised.
 */
export async function holdToastFullyShown(notice: Locator): Promise<void> {
  await notice.hover();
  await expect(notice).toHaveAttribute("data-mounted", "true");
  await expect(notice).toHaveAttribute("data-visible", "true");
  await expect(notice).toHaveAttribute("data-removed", "false");
  await notice.evaluate(async (element) => {
    await Promise.all(
      element.getAnimations({ subtree: true }).map((animation) => animation.finished.catch(() => undefined)),
    );
  });
  expect(await toastShownState(notice)).toEqual(TOAST_FULLY_SHOWN);
}

/**
 * Closes the notice and waits until it has left the page. A notice that was
 * held open starts its clock again when the pointer moves away, so it would
 * otherwise fade out under whatever is checked next.
 */
export async function dismissToast(notice: Locator): Promise<void> {
  await notice.locator("[data-close-button]").click();
  await expect(notice).toHaveCount(0);
}
