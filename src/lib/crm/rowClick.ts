import type { MouseEvent } from "react";

/** True when the row itself was clicked, not a control in it, a menu opened from it, or a text selection. */
export function isRowClick(event: MouseEvent<HTMLElement>): boolean {
  const target = event.target as HTMLElement;
  return event.currentTarget.contains(target)
    && !target.closest("a, button, input, label, [role=checkbox]")
    && !window.getSelection()?.toString();
}
