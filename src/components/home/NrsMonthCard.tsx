import { Card } from "@/components/ui/card";
import { CountUp } from "@/components/home/CountUp";
import { nrsMonth, type HomeInvoice } from "@/lib/homeFigures";

const PARTS = [
  { key: "signed", label: "Signed", color: "hsl(var(--success))" },
  { key: "fixing", label: "Refused", color: "#ef5a4f" },
  { key: "checking", label: "No clear answer", color: "#f7b035" },
  { key: "ready", label: "Ready to send", color: "#a9c6ff" },
] as const;

export function NrsMonthCard({ invoices, today }: { invoices: readonly HomeInvoice[]; today: Date }) {
  const month = nrsMonth(invoices, today);
  const gap = PARTS.filter((part) => month[part.key] > 0).length > 1 ? 1.2 : 0;
  let used = 0;
  return (
    <Card className="panel-in p-4 sm:p-6" role="region" aria-labelledby="nrs-month" style={{ animationDelay: "180ms" }}>
      <div className="flex items-start justify-between gap-3">
        <h2 id="nrs-month" className="text-base font-semibold">{today.toLocaleDateString("en-GB", { month: "long" })} invoices</h2>
        <img src="/images/trust/nrs-official-wide.webp" width={542} height={152} alt="Nigeria Revenue Service" className="h-8 w-auto" />
      </div>
      {month.total === 0 ? (
        <p className="py-14 text-center text-sm text-muted-foreground">Nothing sent or ready to send this month.</p>
      ) : (
        <div className="mt-5 flex flex-wrap items-center justify-center gap-x-8 gap-y-5">
          <div className="relative h-40 w-40 shrink-0">
            <svg viewBox="0 0 120 120" className="h-full w-full -rotate-90" aria-hidden>
              <circle cx={60} cy={60} r={50} fill="none" stroke="hsl(var(--muted))" strokeWidth={13} />
              {PARTS.map((part) => {
                const share = (month[part.key] / month.total) * 100;
                if (share === 0) return null;
                const offset = used;
                used += share;
                return <circle key={part.key} className="ring-in" cx={60} cy={60} r={50} fill="none" stroke={part.color} strokeWidth={13} pathLength={100} strokeDasharray={`${Math.max(0.5, share - gap)} 200`} strokeDashoffset={-offset} />;
              })}
            </svg>
            <p className="absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-3xl font-semibold leading-none"><CountUp value={month.signed} format={(value) => String(Math.round(value))} /></span>
              <span className="mt-1 text-sm text-muted-foreground">of {month.total} signed</span>
            </p>
          </div>
          <ul className="min-w-40 flex-1 space-y-2.5">
            {PARTS.map((part) => (
              <li key={part.key} className="flex items-center gap-2.5 text-sm">
                <i aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: part.color }} />
                <span className="flex-1">{part.label}</span>
                <span className="font-semibold tabular-nums">{month[part.key]}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}
