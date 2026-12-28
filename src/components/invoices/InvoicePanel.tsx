import type { ReactNode } from "react";
import { Check, CircleHelp, X } from "lucide-react";
import { CountUp } from "@/components/home/CountUp";
import { formatCurrency } from "@/lib/format";
import type { InvoiceStep } from "@/lib/invoiceProgress";
import type { Tone } from "@/lib/invoiceState";
import { NRS_MODE_TEXT, type NrsMode } from "@/lib/nrs/invoiceMode";
import { cn } from "@/lib/utils";

const PILL: Record<Tone, string> = {
  good: "bg-emerald-100 text-emerald-900", bad: "bg-rose-100 text-rose-900", warn: "bg-amber-100 text-amber-900", info: "bg-white/20", quiet: "bg-white/20",
};
const BAR: Record<InvoiceStep["state"], string> = { done: "bg-white", now: "bg-white", todo: "bg-white", bad: "bg-rose-300", ask: "bg-amber-300" };
const DOT: Record<InvoiceStep["state"], string> = {
  done: "bg-white text-primary", now: "border-2 border-white", todo: "border border-white/60", bad: "bg-rose-200 text-rose-900", ask: "bg-amber-200 text-amber-900",
};
const STATE_WORDS: Record<InvoiceStep["state"], string> = { done: "done", now: "current step", todo: "not yet", bad: "needs attention", ask: "needs checking" };

/** Classes for the buttons on the blue panel. */
export const PANEL_BUTTON = "gap-2 bg-white text-primary hover:bg-white/90 focus-visible:ring-white";
export const PANEL_LINK = "gap-1.5 text-white hover:bg-white/15 hover:text-white focus-visible:ring-white";

/** The blue panel on an invoice: how much, where it stands, and the one thing to do next. */
export function InvoicePanel({ stage, mode, subject, total, currency, line, title, text, actions, steps }: {
  stage: { label: string; tone: Tone }; mode: NrsMode | null; subject: string; total: string; currency: string; line: string | null;
  title: string; text?: ReactNode; actions?: ReactNode; steps: InvoiceStep[];
}) {
  const exact = Number(total);
  return (
    <section aria-label="Where this invoice stands" className="panel-in rounded-2xl bg-gradient-brand p-5 text-white shadow-elegant-lg sm:p-6">
      <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between lg:gap-8">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2 text-sm">
            <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-semibold", PILL[stage.tone])}>{stage.label}</span>
            {mode && <span title={NRS_MODE_TEXT[mode].note} className="rounded-full border border-white/70 px-2.5 py-0.5 text-xs font-semibold">{NRS_MODE_TEXT[mode].label}</span>}
            <span className="min-w-0 break-words">{subject}</span>
          </div>
          <p className="mt-2 break-words text-3xl font-semibold tracking-tight tabular-nums sm:text-4xl">
            <CountUp value={exact} format={(value) => formatCurrency(value === exact ? total : value.toFixed(2), currency)} />
          </p>
          {line && <p className="mt-1 text-sm text-white/90">{line}</p>}
        </div>
        <div className="shrink-0 rounded-xl bg-white/10 p-4 lg:w-[25rem]">
          <h2 className="font-semibold">{title}</h2>
          {text && <p className="mt-0.5 text-sm text-white/90">{text}</p>}
          {actions && <div className="mt-3 flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      </div>
      <ol aria-label="Invoice progress" className={cn("mt-6 grid grid-cols-2 gap-x-2 gap-y-4", steps.length === 3 ? "sm:grid-cols-3" : "sm:grid-cols-4")}>
        {steps.map((step, index) => (
          <li key={index} aria-current={step.state === "now" ? "step" : undefined} className="min-w-0">
            <span aria-hidden className="block h-2 overflow-hidden rounded-full bg-white/20">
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
                <span className={cn("block", step.state === "todo" ? "text-white/90" : "font-semibold")}>{step.label}<span className="sr-only">, {STATE_WORDS[step.state]}</span></span>
                {step.hint && <span className="block break-words text-white/90">{step.hint}</span>}
              </span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
