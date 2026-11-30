import type { MouseEvent as ReactMouseEvent } from "react";

/**
 * Whole-row activation without a button-role row.
 *
 * A clickable `<tr role="button" tabIndex={0}>` that holds links or selects is
 * nested interactive content: a screen reader announces the row as one button
 * and the controls inside it become unreachable or confusing (axe
 * `nested-interactive`, Nov 27 production sweep). The accessible pattern is a
 * real control in the row (a link, or a button when the row does not
 * navigate) marked `data-row-primary`, which is the row's only keyboard stop
 * for opening it. A pointer click anywhere else in the row is forwarded to
 * that control, except a click on another control in the row, a click that
 * ends a text selection, or a click from content portalled out of the row
 * (dialogs and menus opened from a cell still bubble through React's tree).
 */
export const ROW_PRIMARY_ATTRIBUTE = "data-row-primary";

// Elements that own their click. A click on one of them inside the row is
// never also a row activation (the primary control itself is one of them, so
// its own click is not forwarded back to it).
const INTERACTIVE = [
  "a[href]",
  "button",
  "input",
  "select",
  "textarea",
  "label",
  "summary",
  "audio[controls]",
  "video[controls]",
  "[contenteditable]:not([contenteditable='false'])",
  "[tabindex]:not([tabindex='-1'])",
  "[role='button']",
  "[role='link']",
  "[role='checkbox']",
  "[role='combobox']",
  "[role='menuitem']",
  "[role='option']",
  "[role='radio']",
  "[role='switch']",
  "[role='tab']",
  "[role='textbox']",
].join(", ");

export function forwardRowClick(event: ReactMouseEvent<HTMLElement>): void {
  if (event.defaultPrevented || event.button !== 0) return;
  const row = event.currentTarget;
  const target = event.target;
  // Portalled content (a dialog opened from a cell) is not part of the row.
  if (!(target instanceof Element) || !row.contains(target)) return;
  const interactive = target.closest(INTERACTIVE);
  if (interactive && row.contains(interactive)) return;
  const selection = row.ownerDocument.getSelection();
  if (selection && !selection.isCollapsed && selection.anchorNode && row.contains(selection.anchorNode)) return;
  const primary = row.querySelector<HTMLElement>(`[${ROW_PRIMARY_ATTRIBUTE}]`);
  if (!primary) return;
  const view = primary.ownerDocument.defaultView;
  if (!view) return;
  // Keep the modifier keys so Ctrl/Cmd-click on a row behaves like the link.
  primary.dispatchEvent(
    new view.MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      button: 0,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      shiftKey: event.shiftKey,
      altKey: event.altKey,
    }),
  );
}
