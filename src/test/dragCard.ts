import { act } from "@testing-library/react";
import { vi } from "vitest";

const pointer = (target: Element | Window, type: string, x: number) =>
  act(() => { target.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: 50, button: 0 }), { pointerId: 1, pointerType: "mouse" })); });

/** Carries a board card to another column by hand. Columns are treated as 100 wide, side by side. */
export function dragCard(card: Element, column: Element) {
  const columns = [...document.querySelectorAll("[data-stage-id]")];
  const spy = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const index = columns.indexOf(this);
    const [left, width] = index >= 0 ? [index * 100, 100] : [0, 5000];
    return { left, width, right: left + width, top: 0, bottom: 400, height: 400 } as DOMRect;
  });
  const to = columns.indexOf(column) * 100 + 50;
  pointer(card, "pointerdown", 10);
  pointer(window, "pointermove", 30);
  pointer(window, "pointermove", to);
  pointer(window, "pointerup", to);
  spy.mockRestore();
}
