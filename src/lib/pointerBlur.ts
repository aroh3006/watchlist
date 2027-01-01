import type { MouseEvent } from "react";

/**
 * Drop focus from a button after a pointer click (mouse or touch), so it does
 * not keep a lingering look once the item it acted on is replaced. Keyboard
 * activation (Enter or Space) reports a click with detail 0, so it keeps focus
 * and the focus ring stays where a keyboard user expects it.
 */
export function blurAfterPointerClick(e: Pick<MouseEvent<HTMLElement>, "detail" | "currentTarget">): void {
  if (e.detail > 0) e.currentTarget.blur();
}
