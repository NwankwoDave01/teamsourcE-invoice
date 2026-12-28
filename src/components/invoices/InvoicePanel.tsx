import type { ReactNode } from "react";
import { CountUp } from "@/components/home/CountUp";
import { PanelSteps } from "@/components/shared/PanelSteps";
import { formatCurrency } from "@/lib/format";
import type { InvoiceStep } from "@/lib/invoiceProgress";
import type { Tone } from "@/lib/invoiceState";
import { NRS_MODE_TEXT, type NrsMode } from "@/lib/nrs/invoiceMode";
import { cn } from "@/lib/utils";

const PILL: Record<Tone, string> = {
  good: "bg-emerald-100 text-emerald-900", bad: "bg-rose-100 text-rose-900", warn: "bg-amber-100 text-amber-900", info: "bg-white/20", quiet: "bg-white/20",
};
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
      <PanelSteps label="Invoice progress" steps={steps} />
    </section>
  );
}
