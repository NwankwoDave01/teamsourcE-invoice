import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { liftCard } from "@/lib/crm/boardMotion";
import { prefersReducedMotion } from "@/lib/motion";

export interface BoardDrag<T> {
  item: T;
  from: string;
  /** The column under the card, or null when it is over none. */
  over: string | null;
  height: number;
}

interface Options<T> {
  boardRef: RefObject<HTMLElement>;
  /** Called with the floating copy, which the caller then lands. `to` is null when the card goes back. */
  onRelease: (item: T, from: string, to: string | null, copy: HTMLElement) => void;
}

const MOVE_BEFORE_LIFT = 5;
const TOUCH_HOLD = 220;
const EDGE = 72;

/**
 * Picks cards up with a mouse, pen or finger and carries them between [data-stage-id] columns.
 * The card follows the pointer outside React, so only a change of column renders the board.
 */
export function useBoardDrag<T>({ boardRef, onRelease }: Options<T>) {
  const [drag, setDrag] = useState<BoardDrag<T> | null>(null);
  const release = useRef(onRelease);
  release.current = onRelease;
  const cancel = useRef<(() => void) | null>(null);
  useEffect(() => () => cancel.current?.(), []);

  const start = useCallback((event: ReactPointerEvent<HTMLElement>, item: T, from: string) => {
    const card = event.currentTarget;
    const pressed = event.target as Element;
    // Menus open outside the card but still report here, and buttons keep their own job.
    if (event.button !== 0 || cancel.current || !card.contains(pressed) || pressed.closest("button, input, select, textarea")) return;
    const touch = event.pointerType === "touch";
    const origin = { x: event.clientX, y: event.clientY };
    const point = { ...origin };
    const height = card.offsetHeight;
    let copy: HTMLElement | null = null;
    let over: string | null = null;
    let frame = 0;
    let hold = 0;
    let lastX = origin.x;
    let tilt = 0;
    const calm = prefersReducedMotion();

    const columnAt = () => {
      for (const column of boardRef.current?.querySelectorAll<HTMLElement>("[data-stage-id]") ?? []) {
        const rect = column.getBoundingClientRect();
        if (point.x >= rect.left && point.x <= rect.right && point.y >= rect.top - 40 && point.y <= rect.bottom + 80) return column.dataset.stageId ?? null;
      }
      return null;
    };
    const place = () => {
      if (!copy) return;
      copy.style.transform = `translate(${point.x - origin.x}px, ${point.y - origin.y}px)${calm ? "" : ` rotate(${tilt.toFixed(2)}deg) scale(1.04)`}`;
      const next = columnAt();
      if (next !== over) {
        over = next;
        setDrag({ item, from, over, height });
      }
    };
    const tick = () => {
      // Leans into the direction of travel and settles upright when the hand stops.
      tilt += (Math.max(-9, Math.min(9, (point.x - lastX) * 0.7)) - tilt) * 0.16;
      lastX = point.x;
      const board = boardRef.current;
      if (board) {
        const rect = board.getBoundingClientRect();
        if (point.x > rect.right - EDGE) board.scrollLeft += Math.min(16, (point.x - rect.right + EDGE) / 4);
        else if (point.x < rect.left + EDGE) board.scrollLeft -= Math.min(16, (rect.left + EDGE - point.x) / 4);
      }
      place();
      frame = requestAnimationFrame(tick);
    };
    const lift = () => {
      copy = liftCard(card);
      over = from;
      document.documentElement.classList.add("board-dragging");
      setDrag({ item, from, over, height });
      frame = requestAnimationFrame(tick);
    };
    const stop = (dropped: boolean) => {
      window.clearTimeout(hold);
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", abort);
      window.removeEventListener("blur", abort);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("touchmove", hush);
      window.removeEventListener("contextmenu", hush);
      cancel.current = null;
      if (!copy) return;
      document.documentElement.classList.remove("board-dragging");
      if (dropped) {
        // Letting go is not a click on the card.
        const swallow = (click: MouseEvent) => { click.preventDefault(); click.stopPropagation(); };
        window.addEventListener("click", swallow, { capture: true, once: true });
        window.setTimeout(() => window.removeEventListener("click", swallow, true), 50);
      }
      setDrag(null);
      release.current(item, from, dropped && over !== from ? over : null, copy);
    };
    const move = (next: PointerEvent) => {
      if (next.pointerId !== event.pointerId) return;
      point.x = next.clientX;
      point.y = next.clientY;
      if (copy) return;
      const far = Math.hypot(point.x - origin.x, point.y - origin.y);
      // A finger that moves straight away is scrolling, so only a short hold picks a card up.
      if (touch) { if (far > 8) stop(false); } else if (far > MOVE_BEFORE_LIFT) lift();
    };
    const up = (next: PointerEvent) => {
      if (next.pointerId !== event.pointerId) return;
      point.x = next.clientX;
      point.y = next.clientY;
      if (copy) place();
      stop(true);
    };
    const abort = () => stop(false);
    const key = (next: KeyboardEvent) => {
      if (next.key !== "Escape" || !copy) return;
      next.preventDefault();
      next.stopPropagation();
      stop(false);
    };
    const hush = (next: Event) => { if (copy) next.preventDefault(); };

    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", abort);
    window.addEventListener("blur", abort);
    window.addEventListener("keydown", key, true);
    if (touch) {
      window.addEventListener("touchmove", hush, { passive: false });
      window.addEventListener("contextmenu", hush);
      hold = window.setTimeout(lift, TOUCH_HOLD);
    }
    cancel.current = abort;
  }, [boardRef]);

  return { drag, start };
}
