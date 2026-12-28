import { useLayoutEffect, useRef } from "react";
import { canAnimate, EASE_OUT } from "@/lib/crm/boardMotion";

/** Slides cards to their new places whenever the order or the gap between them changes. */
export function useSlidingCards() {
  const ref = useRef<HTMLDivElement>(null);
  const tops = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const next = new Map<string, number>();
    for (const element of ref.current?.querySelectorAll<HTMLElement>("[data-slide]") ?? []) {
      const key = element.dataset.slide!;
      const top = element.offsetTop;
      const before = tops.current.get(key);
      next.set(key, top);
      // Added to any slide still running, so a quick change of mind stays smooth.
      if (before !== undefined && before !== top && canAnimate(element)) {
        element.animate([{ transform: `translateY(${before - top}px)` }, { transform: "translateY(0)" }], { duration: 260, easing: EASE_OUT, composite: "add" });
      }
    }
    tops.current = next;
  });
  return ref;
}
