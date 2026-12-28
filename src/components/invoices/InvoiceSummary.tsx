import { CountUp } from "@/components/home/CountUp";
import { formatNGN } from "@/lib/format";
import { monthlyMoney } from "@/lib/homeFigures";
import { paymentTotals, type PaymentGroup, type StateInvoice } from "@/lib/invoiceState";
import { cn } from "@/lib/utils";

const TICKS = 60;
const TICK_COLOUR: Record<PaymentGroup, string> = { overdue: "bg-amber-300", later: "bg-sky-300", paid: "bg-white" };

const compact = (value: number) =>
  `₦${new Intl.NumberFormat("en-NG", { notation: "compact", maximumFractionDigits: 1 }).format(value)}`;

/** Shares the ticks out by amount. Anything above zero keeps at least one. */
function shareTicks<T extends { amount: number }>(totals: T[]): (T & { ticks: number })[] {
  const sum = totals.reduce((total, row) => total + row.amount, 0);
  const shared = totals.map((row) => ({ ...row, ticks: row.amount > 0 ? Math.max(1, Math.round((row.amount / sum) * TICKS)) : 0 }));
  const spare = TICKS - shared.reduce((total, row) => total + row.ticks, 0);
  if (sum > 0) shared.reduce((most, row) => (row.ticks > most.ticks ? row : most)).ticks += spare;
  return shared;
}

export function InvoiceSummary({ invoices, today, payment, month, onPayment, onMonth }: {
  invoices: readonly StateInvoice[];
  today: Date;
  payment: PaymentGroup | null;
  /** The chosen month as yyyy-mm. */
  month: string | null;
  onPayment: (payment: PaymentGroup | null) => void;
  onMonth: (month: string | null) => void;
}) {
  const totals = shareTicks(paymentTotals(invoices, today));
  const months = monthlyMoney(invoices, today).map((point) => {
    const [year, index] = point.key.split("-").map(Number);
    return { ...point, key: `${year}-${String(index + 1).padStart(2, "0")}` };
  });
  const most = Math.max(...months.map((point) => point.invoiced), 1);
  if (totals.every((row) => row.count === 0)) return null;

  return (
    <section aria-label="Payments summary" className="panel-in grid gap-6 rounded-2xl bg-gradient-brand p-5 text-white shadow-elegant-lg sm:p-6 xl:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] xl:gap-10">
      <div className="flex min-w-0 flex-col justify-between gap-5">
        <div>
          <p className="text-sm text-white/90">Money from your invoices</p>
          <div aria-hidden className="mt-3 flex h-10 items-stretch gap-[3px]">
            {totals.flatMap((row, group) => Array.from({ length: row.ticks }, (_, tick) => {
              const position = totals.slice(0, group).reduce((sum, before) => sum + before.ticks, 0) + tick;
              return (
                <i
                  key={`${row.key}-${tick}`}
                  className={cn("bar-in min-w-0 flex-1 rounded-full transition-opacity duration-300", TICK_COLOUR[row.key], payment && payment !== row.key && "opacity-30")}
                  style={{ animationDelay: `${position * 12}ms` }}
                />
              );
            }))}
          </div>
        </div>
        <div className="grid gap-2 sm:grid-cols-3">
          {totals.map((row) => {
            const active = payment === row.key;
            return (
              <button
                key={row.key} type="button" aria-pressed={active} disabled={row.count === 0 && !active}
                onClick={() => onPayment(active ? null : row.key)}
                className={cn(
                  "grid min-w-0 grid-cols-[1fr_auto] items-center gap-x-3 rounded-xl px-4 py-2.5 text-left transition sm:block sm:py-3 duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
                  active ? "bg-white text-foreground shadow-elegant-md" : "bg-white/10 enabled:hover:-translate-y-0.5 enabled:hover:bg-white/20",
                )}
              >
                <span className="flex items-center gap-2 text-sm">
                  <i aria-hidden className={cn("h-2.5 w-2.5 rounded-full", TICK_COLOUR[row.key], active && row.key === "paid" && "bg-primary")} />
                  {row.label}
                </span>
                <span className="block truncate text-lg font-semibold tracking-tight sm:mt-1 sm:text-xl"><CountUp value={row.amount} format={formatNGN} /></span>
                <span className={cn("col-span-2 block text-sm", active ? "text-muted-foreground" : "text-white/90")}>{row.count} {row.count === 1 ? "invoice" : "invoices"}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex min-w-0 flex-col">
        <p className="flex flex-wrap items-center gap-x-4 text-sm">
          <span className="mr-auto">Invoiced each month</span>
          <span className="flex items-center gap-1.5"><i aria-hidden className="h-2.5 w-2.5 rounded-sm bg-white" />Paid</span>
          <span className="flex items-center gap-1.5"><i aria-hidden className="h-2.5 w-2.5 rounded-sm bg-sky-300" />Not paid</span>
        </p>
        <div role="group" aria-label="Show one month" className="mt-2 grid flex-1 grid-cols-6 gap-1">
          {months.map((point, index) => {
            const active = month === point.key;
            return (
              <button
                key={point.key} type="button" aria-pressed={active} onClick={() => onMonth(active ? null : point.key)}
                aria-label={`${point.label}: ${compact(point.invoiced)} invoiced, ${compact(point.paid)} paid`}
                title={`${point.label}: ${compact(point.invoiced)} invoiced, ${compact(point.paid)} paid`}
                className={cn("flex min-w-0 flex-col items-center gap-1 rounded-lg px-1 py-1.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white", active ? "bg-white/25 font-semibold" : "hover:bg-white/10", month && !active && "text-white/80")}
              >
                <span className="flex h-28 w-full flex-col items-center justify-end">
                  {point.invoiced > 0 && <span className="chart-fade mb-1 text-xs">{compact(point.invoiced)}</span>}
                  <span className="bar-in flex w-7 flex-col gap-0.5 overflow-hidden rounded" style={{ height: `${Math.max(3, (point.invoiced / most) * 78)}%`, animationDelay: `${index * 60}ms` }}>
                    {point.invoiced === 0 ? <i className="flex-1 bg-white/30" /> : <>
                      {point.invoiced > point.paid && <i className="bg-sky-300" style={{ flexGrow: point.invoiced - point.paid }} />}
                      {point.paid > 0 && <i className="bg-white" style={{ flexGrow: point.paid }} />}
                    </>}
                  </span>
                </span>
                {point.label}
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
