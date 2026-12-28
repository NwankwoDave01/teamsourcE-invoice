import type { CSSProperties } from "react";
import { Check, CircleHelp, X } from "lucide-react";
import { cn } from "@/lib/utils";

export interface PanelStep {
  label: string;
  state: "done" | "now" | "todo" | "bad" | "ask";
  hint?: string | null;
  /** How far through the current step, from 0 to 1. */
  share?: number;
  /** Makes the step a button that goes there. */
  onChoose?: () => void;
}

const BAR: Record<PanelStep["state"], string> = { done: "bg-white", now: "bg-white", todo: "bg-white", bad: "bg-rose-300", ask: "bg-amber-300" };
const DOT: Record<PanelStep["state"], string> = {
  done: "bg-white text-primary", now: "border-2 border-white", todo: "border border-white/60", bad: "bg-rose-200 text-rose-900", ask: "bg-amber-200 text-amber-900",
};
const STATE_WORDS: Record<PanelStep["state"], string> = { done: "done", now: "current step", todo: "not yet", bad: "needs attention", ask: "needs checking" };

/** The steps along the bottom of a blue panel: what is done, where things are now, what is left. */
export function PanelSteps({ label, steps, disabled }: { label: string; steps: PanelStep[]; disabled?: boolean }) {
  return (
    <ol aria-label={label} className="mt-6 grid grid-cols-2 gap-x-2 gap-y-4 sm:[grid-template-columns:repeat(var(--steps),minmax(0,1fr))]" style={{ "--steps": steps.length } as CSSProperties}>
      {steps.map((step, index) => {
        const content = <>
          <span aria-hidden className="block h-2 overflow-hidden rounded-full bg-white/20 transition-colors group-hover:bg-white/40">
            {step.state !== "todo" && (
              <i className={cn("grow-in block h-2 rounded-full transition-[width] duration-700 motion-reduce:transition-none", BAR[step.state])}
                style={{ width: step.state === "now" ? `${Math.min(1, step.share ?? 0.5) * 100}%` : "100%", animationDelay: `${index * 140}ms` }} />
            )}
          </span>
          <span className="mt-2.5 flex items-start gap-2 text-sm">
            <span aria-hidden className={cn("grid h-5 w-5 shrink-0 place-items-center rounded-full", DOT[step.state])}>
              {step.state === "done" ? <Check className="h-3 w-3" strokeWidth={3} /> : step.state === "bad" ? <X className="h-3 w-3" strokeWidth={3} />
                : step.state === "ask" ? <CircleHelp className="h-3.5 w-3.5" /> : step.state === "now" ? <i className="h-1.5 w-1.5 rounded-full bg-white" /> : null}
            </span>
            <span className="min-w-0">
              <span className={cn("block break-words group-hover:underline", step.state === "todo" ? "text-white/90" : "font-semibold")}>{step.label}<span className="sr-only">, {STATE_WORDS[step.state]}</span></span>
              {step.hint && <span className="block break-words text-white/90">{step.hint}</span>}
            </span>
          </span>
        </>;
        return (
          <li key={index} aria-current={step.state === "now" ? "step" : undefined} className="min-w-0">
            {step.onChoose
              ? <button type="button" disabled={disabled} title={`Move to ${step.label}`} aria-label={`Move to ${step.label}`} onClick={step.onChoose} className="group block w-full rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-70">{content}</button>
              : content}
          </li>
        );
      })}
    </ol>
  );
}
