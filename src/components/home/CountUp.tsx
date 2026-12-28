import { useLayoutEffect, useRef } from "react";
import { prefersReducedMotion } from "@/lib/motion";

const DURATION = 900;

/** Counts from the last figure shown to the new one. The finished figure is what React renders, so it is right without the movement. */
export function CountUp({ value, format, className }: { value: number; format: (value: number) => string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRef(0);

  useLayoutEffect(() => {
    const element = ref.current;
    const from = shown.current;
    shown.current = value;
    if (!element || from === value || prefersReducedMotion()) return;
    const start = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const progress = Math.min(1, Math.max(0, (now - start) / DURATION));
      element.textContent = format(progress === 1 ? value : from + (value - from) * (1 - (1 - progress) ** 4));
      if (progress < 1) frame = requestAnimationFrame(step);
    };
    step(start);
    // A background tab pauses frames, so never leave a half-counted figure on screen.
    const finish = window.setTimeout(() => { cancelAnimationFrame(frame); element.textContent = format(value); }, DURATION + 100);
    return () => { cancelAnimationFrame(frame); window.clearTimeout(finish); element.textContent = format(value); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  // Reading software gets the real figure, never the moving one.
  return <><span ref={ref} aria-hidden="true" className={className}>{format(value)}</span><span className="sr-only">{format(value)}</span></>;
}
