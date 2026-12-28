import { useState } from "react";
import { Link } from "react-router-dom";
import { CountUp } from "@/components/home/CountUp";
import { moneyOwed, monthlyMoney, weeklyInvoices, type HomeInvoice, type MonthPoint, type WeekPoint } from "@/lib/homeFigures";
import { formatNGN } from "@/lib/format";
import { cn } from "@/lib/utils";

const VIEWS = ["Dots", "Lines", "Bars"] as const;
type View = typeof VIEWS[number];

const WIDTH = 640;
const HEIGHT = 200;
const BASE = 172;

const compact = (value: number) =>
  `₦${new Intl.NumberFormat("en-NG", { notation: "compact", maximumFractionDigits: 1 }).format(value)}`;

const plural = (count: number) => `${count} ${count === 1 ? "invoice" : "invoices"}`;

export function MoneyPanel({ invoices, today }: { invoices: readonly HomeInvoice[]; today: Date }) {
  const [view, setView] = useState<View>("Dots");
  const owed = moneyOwed(invoices, today);
  const months = monthlyMoney(invoices, today);
  const weeks = weeklyInvoices(invoices, today);
  const thisMonth = months[months.length - 1];
  const hasHistory = weeks.some((week) => week.count > 0) || months.some((month) => month.invoiced > 0);

  return (
    <section aria-labelledby="money-owed" className="panel-in grid gap-6 rounded-2xl bg-gradient-brand p-5 text-white shadow-elegant-lg sm:p-7 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
      <div className="min-w-0">
        <h2 id="money-owed" className="text-sm font-normal text-white/90">Customers owe you</h2>
        <p className="mt-1 break-words text-4xl font-semibold tracking-tight sm:text-[2.75rem] sm:leading-tight"><CountUp value={owed.total} format={formatNGN} /></p>
        <p className="mt-1 text-sm text-white/90">
          {owed.count === 0 ? "No signed invoice is waiting for payment." : `Across ${plural(owed.count)}.`}
          {owed.otherCurrencies > 0 && ` Plus ${plural(owed.otherCurrencies)} in another currency.`}
        </p>
        <dl className="mt-5 flex flex-wrap gap-x-8 gap-y-4">
          <div>
            <dt className="text-sm text-white/90">Overdue</dt>
            <dd className="text-lg font-semibold"><CountUp value={owed.overdue} format={formatNGN} /></dd>
          </div>
          <div>
            <dt className="text-sm text-white/90">Invoiced this month</dt>
            <dd className="text-lg font-semibold"><CountUp value={thisMonth.invoiced} format={formatNGN} /></dd>
          </div>
        </dl>
        {owed.overdueCount > 0 && (
          <Link to="/app/invoices?due=overdue" className="mt-5 inline-flex h-9 items-center rounded-md bg-white px-4 text-sm font-medium text-primary transition-colors hover:bg-white/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-primary">
            See {owed.overdueCount} overdue {owed.overdueCount === 1 ? "invoice" : "invoices"}
          </Link>
        )}
      </div>

      <div className="min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {view === "Dots" ? <p className="text-sm">Invoices each week</p> : (
            <p className="flex flex-wrap items-center gap-x-4 text-sm">
              <span className="flex items-center gap-1.5"><i aria-hidden className="h-2.5 w-2.5 rounded-sm bg-white" />Paid</span>
              <span className="flex items-center gap-1.5"><i aria-hidden className="h-2.5 w-2.5 rounded-sm bg-sky-300" />Invoiced</span>
            </p>
          )}
          <div role="group" aria-label="Chart style" className="relative flex rounded-lg bg-white/15 p-0.5">
            <span aria-hidden className="absolute inset-y-0.5 left-0.5 w-16 rounded-md bg-white transition-transform duration-300 ease-out" style={{ transform: `translateX(${VIEWS.indexOf(view) * 4}rem)` }} />
            {VIEWS.map((name) => (
              <button
                key={name} type="button" aria-pressed={view === name} onClick={() => setView(name)}
                className={cn("relative h-8 w-16 rounded-md text-sm font-medium transition-colors duration-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white", view === name ? "text-primary" : "text-white")}
              >{name}</button>
            ))}
          </div>
        </div>
        {!hasHistory ? (
          <p className="flex h-44 items-center justify-center text-center text-sm text-white/90">Your chart fills in as NRS signs your invoices.</p>
        ) : view === "Dots" ? <DotChart weeks={weeks} /> : view === "Lines" ? <LineChart months={months} /> : <BarChart months={months} />}
      </div>
    </section>
  );
}

function DotChart({ weeks }: { weeks: WeekPoint[] }) {
  const most = Math.max(...weeks.map((week) => week.count));
  // Beyond 14 in a week the dots would not fit, so each one stands for more invoices.
  const perDot = Math.max(1, Math.ceil(most / 14));
  const step = WIDTH / weeks.length;
  const total = weeks.reduce((sum, week) => sum + week.count, 0);
  return (
    <figure>
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="mt-3 h-auto w-full" role="img" aria-label={`${plural(total)} in the last 26 weeks. The busiest week had ${most}.`}>
        {weeks.map((week, index) => {
          const x = step * (index + 0.5);
          const dots = Math.ceil(week.count / perDot);
          return (
            <g key={week.key}>
              <title>{`Week of ${week.label}: ${plural(week.count)}`}</title>
              <rect x={x - step / 2} y={0} width={step} height={BASE} fill="transparent" />
              {dots === 0 && <circle cx={x} cy={BASE - 6} r={1.6} fill="#fff" opacity={0.45} />}
              {Array.from({ length: dots }, (_, dot) => (
                <circle key={dot} className="dot-in" cx={x} cy={BASE - 6 - dot * 11.6} r={4.4} fill="#fff" style={{ animationDelay: `${index * 28 + dot * 22}ms` }} />
              ))}
              {index % 5 === 0 && <text className="chart-label" x={index === 0 ? 0 : index === weeks.length - 1 ? WIDTH : x} y={HEIGHT - 6} textAnchor={index === 0 ? "start" : index === weeks.length - 1 ? "end" : "middle"} fill="#fff">{week.label}</text>}
            </g>
          );
        })}
      </svg>
      <figcaption className="text-sm text-white/90">Each dot is {perDot === 1 ? "one invoice" : `up to ${perDot} invoices`}.</figcaption>
    </figure>
  );
}

const describe = (months: MonthPoint[]) =>
  months.map((month) => `${month.label}: ${compact(month.invoiced)} invoiced, ${compact(month.paid)} paid`).join(". ");

function useScale(months: MonthPoint[]) {
  const most = Math.max(...months.map((month) => Math.max(month.invoiced, month.paid)), 1);
  const step = WIDTH / months.length;
  return { x: (index: number) => step * (index + 0.5), y: (value: number) => BASE - (value / most) * (BASE - 26), most };
}

function MonthAxis({ months, x }: { months: MonthPoint[]; x: (index: number) => number }) {
  return <>{months.map((month, index) => <text key={month.key} className="chart-label" x={x(index)} y={HEIGHT - 6} textAnchor="middle" fill="#fff">{month.label}</text>)}</>;
}

function Tips({ months, x }: { months: MonthPoint[]; x: (index: number) => number }) {
  const width = WIDTH / months.length;
  return <>{months.map((month, index) => (
    <rect key={month.key} x={x(index) - width / 2} y={0} width={width} height={BASE} fill="transparent"><title>{describe([month])}</title></rect>
  ))}</>;
}

function LineChart({ months }: { months: MonthPoint[] }) {
  const { x, y } = useScale(months);
  const line = (key: "invoiced" | "paid") => months.map((month, index) => {
    if (index === 0) return `M${x(0)} ${y(month[key])}`;
    const bend = (x(1) - x(0)) / 2;
    return `C${x(index - 1) + bend} ${y(months[index - 1][key])} ${x(index) - bend} ${y(month[key])} ${x(index)} ${y(month[key])}`;
  }).join("");
  const last = months.length - 1;
  return (
    <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="mt-3 h-auto w-full" role="img" aria-label={describe(months)}>
      <path className="chart-fade" d={`${line("paid")}V${BASE}H${x(0)}Z`} fill="#fff" fillOpacity={0.18} />
      <path className="line-in" pathLength={1} d={line("invoiced")} fill="none" stroke="#7dd3fc" strokeWidth={3} strokeLinecap="round" />
      <path className="line-in" pathLength={1} d={line("paid")} fill="none" stroke="#fff" strokeWidth={3} strokeLinecap="round" />
      {months[last].invoiced > 0 && <text className="chart-label chart-fade" x={x(last)} y={y(months[last].invoiced) - 10} textAnchor="middle" fontWeight={600} fill="#fff">{compact(months[last].invoiced)}</text>}
      <MonthAxis months={months} x={x} />
      <Tips months={months} x={x} />
    </svg>
  );
}

function BarChart({ months }: { months: MonthPoint[] }) {
  const { x, y } = useScale(months);
  return (
    <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="mt-3 h-auto w-full" role="img" aria-label={describe(months)}>
      {months.map((month, index) => (
        <g key={month.key}>
          {([["paid", "#fff", 2], ["invoiced", "#7dd3fc", -32]] as const).map(([key, fill, offset]) => (
            <rect key={key} className="bar-in" x={x(index) + offset} y={y(month[key])} width={30} height={BASE - y(month[key])} rx={Math.min(4, (BASE - y(month[key])) / 2)} fill={fill} style={{ animationDelay: `${index * 60}ms` }} />
          ))}
          {month.invoiced > 0 && <text className="chart-label chart-fade" x={x(index)} y={y(month.invoiced) - 8} textAnchor="middle" fill="#fff">{compact(month.invoiced)}</text>}
        </g>
      ))}
      <MonthAxis months={months} x={x} />
      <Tips months={months} x={x} />
    </svg>
  );
}
