import { Building2, CalendarCheck, CalendarPlus, CheckCircle2, CircleAlert, FileCheck2, HandCoins, Landmark, NotebookPen, Percent, PencilLine, Plus, type LucideIcon } from "lucide-react";
import { Link } from "react-router-dom";
import { BLUE_PANEL, CARD, EmptyState, IconTile, PageLoading } from "@/components/accounting/AccountingLook";
import { CountUp } from "@/components/home/CountUp";
import { LoadError, RefreshFailedNotice } from "@/components/shared/LoadError";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { useChartOfAccounts } from "@/hooks/useAccountingChartOfAccounts";
import { useAccountingFiscalYears, useAccountingPeriods, useAccountingSettings, useJournalCounts } from "@/hooks/useAccountingOperations";
import { useAccountingReport } from "@/hooks/useAccountingReports";
import { useWaitingForAccounting } from "@/hooks/useAccountingSwitch";
import { useBankAccounts, useLedger, useVatAccounts } from "@/hooks/useLedger";
import { isoDay, monthName, monthsOf, monthToClose, nextYearPlan, periodRange, yearRunsOut } from "@/lib/accounting/calendar";
import { balancesOn, profitAndLoss } from "@/lib/accounting/ledger";
import { toAmount } from "@/lib/accounting/reports";
import { money, type Hue } from "@/lib/accounting/words";
import { cn } from "@/lib/utils";

const short = (value: number, currency: string) => {
  try { return new Intl.NumberFormat("en-NG", { style: "currency", currency, currencyDisplay: "narrowSymbol", notation: "compact", maximumFractionDigits: 1 }).format(value); }
  catch { return money(value, currency); }
};
const some = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

type Todo = { key: string; icon: LucideIcon; hue: Hue; title: string; detail: string; to: string; action: string };

export default function AccountingOverview() {
  const today = isoDay(new Date());
  const ledger = useLedger();
  const chart = useChartOfAccounts();
  const years = useAccountingFiscalYears();
  const periods = useAccountingPeriods();
  const settings = useAccountingSettings();
  const banks = useBankAccounts();
  const vat = useVatAccounts();
  const owed = useAccountingReport("accounting_receivables_aging");
  const waiting = useWaitingForAccounting();
  const counts = useJournalCounts();

  const needed = [ledger, chart, years, settings];
  const retry = () => needed.forEach((query) => void query.refetch());
  const header = (
    <PageHeader title="Accounting overview" description="How your business is doing, from the entries in your accounts." actions={<>
      <Button asChild size="sm" variant="outline" className="gap-1.5"><Link to="/app/accounting/journals/new"><NotebookPen className="h-4 w-4" />Journal entry</Link></Button>
      <Button asChild size="sm" className="gap-1.5"><Link to="/app/accounting/expenses/new"><Plus className="h-4 w-4" />Record an expense</Link></Button>
    </>} />
  );
  if (!ledger.data || !chart.data || !years.data || !settings.isSuccess) {
    return <div>{header}<div className="p-4 md:p-6"><div className={CARD}>{needed.some((query) => query.isError) ? <LoadError subject="your accounts" onRetry={retry} retrying={needed.some((query) => query.isFetching)} /> : <PageLoading />}</div></div></div>;
  }

  const currency = settings.data?.base_currency ?? "NGN";
  const cash = (value: number) => money(value, currency);
  const year = periodRange("year", years.data, today);
  const result = profitAndLoss(ledger.data, chart.data, year);
  const months = monthsOf(year).map((month) => ({ ...month, ...profitAndLoss(ledger.data, chart.data, month) }));
  const most = Math.max(1, ...months.flatMap((month) => [month.totalEarned, month.totalSpent]));
  const balances = balancesOn(ledger.data, chart.data, today);

  const bankPlaces = new Set([...(banks.data ?? []).map((bank) => bank.gl_account_id), ...chart.data.filter((account) => account.account_code === "1000" && account.account_type === "asset").map((account) => account.id)]);
  const inBank = [...bankPlaces].reduce((sum, id) => sum + (balances.get(id) ?? 0), 0);
  const mine = (owed.data ?? []).filter((row) => (row.currency || currency).toUpperCase() === currency && (toAmount(row.balance_due) ?? 0) > 0);
  const others = (owed.data ?? []).filter((row) => (row.currency || currency).toUpperCase() !== currency && (toAmount(row.balance_due) ?? 0) > 0).length;
  const sumOwed = (rows: typeof mine) => rows.reduce((sum, row) => sum + (toAmount(row.balance_due) ?? 0), 0);
  const late = sumOwed(mine.filter((row) => row.aging_bucket !== "current"));
  const vatDue = (vat.data?.collected ? balances.get(vat.data.collected) ?? 0 : 0) - (vat.data?.claimable ? balances.get(vat.data.claimable) ?? 0 : 0);

  const stuck = waiting.data?.items.filter((item) => item.stuck).length ?? 0;
  const close = monthToClose(periods.data ?? [], today);
  const missing = nextYearPlan(years.data, periods.data ?? [], today);
  const todos: Todo[] = [
    ...(stuck > 0 ? [{ key: "stuck", icon: CircleAlert, hue: "rose" as const, title: `${some(stuck, "sale or payment is", "sales or payments are")} not in your accounts`, detail: "Each one shows why", to: "/app/accounting/waiting", action: "Look" }] : []),
    ...(periods.isSuccess && (yearRunsOut(years.data, today) || missing.year) ? [{ key: "year", icon: CalendarPlus, hue: "orange" as const, title: missing.year ? `${missing.name} is not finished` : `${missing.name} is not in your accounts yet`, detail: "Sales in it will wait until it is added", to: "/app/accounting/setup", action: "Add" }] : []),
    ...(banks.isSuccess && banks.data.length === 0 ? [{ key: "bank", icon: Building2, hue: "blue" as const, title: "Add your bank account", detail: "So payments and expenses have a place to go", to: "/app/accounting/setup", action: "Add" }] : []),
    ...(counts.data?.approve ? [{ key: "approve", icon: FileCheck2, hue: "violet" as const, title: `${some(counts.data.approve, "entry is", "entries are")} waiting for approval`, detail: "Check the figures, then approve", to: "/app/accounting/journals?show=approve", action: "Check" }] : []),
    ...(counts.data?.drafts ? [{ key: "drafts", icon: PencilLine, hue: "grey" as const, title: some(counts.data.drafts, "draft is not finished", "drafts are not finished"), detail: "They don’t count in your figures yet", to: "/app/accounting/journals?show=drafts", action: "Finish" }] : []),
    ...(close ? [{ key: "close", icon: CalendarCheck, hue: "cyan" as const, title: `${monthName(close)} is still open`, detail: "Close it when everything is in", to: "/app/accounting/setup", action: "Close" }] : []),
  ];

  const kept = result.totalEarned > 0 ? Math.round((result.profit / result.totalEarned) * 100) : 0;
  const nothing = ledger.data.lines.length === 0;
  const extras = [banks, owed, vat, waiting, counts, periods];
  return (
    <div>
      {header}
      <div className="space-y-4 p-4 md:p-6">
        {ledger.isError && <RefreshFailedNotice subject="your accounts" onRetry={retry} retrying={ledger.isFetching} />}
        {extras.some((query) => query.isError) && <RefreshFailedNotice subject="part of this page" onRetry={() => extras.filter((query) => query.isError).forEach((query) => void query.refetch())} retrying={extras.some((query) => query.isError && query.isFetching)} />}

        <section aria-labelledby="profit-year" className={cn(BLUE_PANEL, "grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2.1fr)] lg:items-center lg:gap-9")}>
          <div className="min-w-0">
            <h2 id="profit-year" className="text-sm font-normal text-white/90">{result.profit < 0 ? "Loss this year" : "Profit this year"}</h2>
            <p className="mt-1 break-words text-4xl font-semibold tracking-tight"><CountUp value={Math.abs(result.profit)} format={(value) => cash(Math.round(value))} /></p>
            <p className="mt-1 text-sm text-white/90">{nothing ? "Your signed sales and payments will show here by themselves." : result.profit < 0 ? "You spent more than you earned." : result.totalEarned > 0 ? `For every ${cash(100)} you earned, you kept ${cash(kept)}.` : "Nothing earned or spent this year yet."}</p>
            <Link to="/app/accounting/reports" className="mt-4 inline-flex h-9 items-center rounded-md bg-white px-4 text-sm font-medium text-primary transition-colors hover:bg-white/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-primary">See profit and loss</Link>
          </div>
          <div className="min-w-0">
            <p className="mb-2 flex flex-wrap gap-x-5 text-sm sm:justify-end">
              <span className="flex items-center gap-1.5"><i aria-hidden className="h-2.5 w-2.5 rounded-sm bg-white" />Earned {short(result.totalEarned, currency)}</span>
              <span className="flex items-center gap-1.5"><i aria-hidden className="h-2.5 w-2.5 rounded-sm bg-sky-300" />Spent {short(result.totalSpent, currency)}</span>
            </p>
            <ol className="flex gap-1 sm:gap-2" aria-label="Month by month">
              {months.map((month, index) => (
                <li key={month.from} className="group relative min-w-0 flex-1 text-center">
                  <div aria-hidden className="flex h-28 items-end justify-center gap-0.5 border-b border-white/35">
                    {([["totalEarned", "bg-white"], ["totalSpent", "bg-sky-300"]] as const).map(([key, tone]) => (
                      <span key={key} className={cn("bar-in w-full max-w-3.5 rounded-t", tone)} style={{ height: `${Math.max(0, month[key]) / most * 100}%`, animationDelay: `${index * 35}ms` }} />
                    ))}
                  </div>
                  <span aria-hidden className="mt-1 block text-[11px] text-white/90 sm:text-xs">{month.label}</span>
                  <span className="sr-only">{month.label}: earned {cash(month.totalEarned)}, spent {cash(month.totalSpent)}</span>
                  <span aria-hidden className={cn("pointer-events-none absolute bottom-full z-10 mb-1 hidden whitespace-nowrap rounded-lg bg-white px-3 py-2 text-left text-xs text-slate-900 shadow-elegant-lg group-hover:block", index < months.length / 2 ? "left-0" : "right-0")}>
                    <b className="block">{month.label}</b>Earned {cash(month.totalEarned)}<br />Spent {cash(month.totalSpent)}
                  </span>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <div className="grid gap-4 md:grid-cols-3">
          {[
            { icon: Landmark, hue: "green" as const, title: "In your bank and cash", query: banks, value: inBank, note: banks.data?.length ? banks.data.slice(0, 2).map((bank) => bank.account_name).join(" and ") + (banks.data.length > 2 ? ` and ${banks.data.length - 2} more` : "") : "No bank or cash account added yet", to: "/app/accounting/setup" },
            { icon: HandCoins, hue: "blue" as const, title: "Customers owe you", query: owed, value: sumOwed(mine), note: (late > 0 ? `${cash(late)} of it is late` : "Nothing is late") + (others > 0 ? `, plus ${some(others, "invoice", "invoices")} in another currency` : ""), to: "/app/accounting/reports?report=receivables" },
            { icon: Percent, hue: "orange" as const, title: vatDue < 0 ? "VAT you can claim back" : "VAT to pay", query: vat, value: Math.abs(vatDue), note: "After VAT you can claim back", to: "/app/accounting/reports?report=balance-sheet" },
          ].map(({ icon, hue, title, query, value, note, to }, index) => (
            <Link key={title} to={to} className={cn(CARD, "panel-in flex items-center gap-4 px-5 py-4 transition duration-200 hover:-translate-y-0.5 hover:shadow-elegant-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")} style={{ animationDelay: `${80 + index * 60}ms` }}>
              <IconTile icon={icon} hue={hue} large />
              <span className="min-w-0"><span className="block text-sm text-muted-foreground">{title}</span>
                <span className="block text-xl font-semibold tabular-nums">{query.data ? cash(value) : query.isError ? "Couldn’t load" : "…"}</span>
                <span className="block text-sm text-muted-foreground">{query.data ? note : " "}</span></span>
            </Link>
          ))}
        </div>

        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
          <section aria-labelledby="money-went" className={cn(CARD, "p-5")}>
            <h2 id="money-went" className="font-semibold">Where the money went this year</h2>
            {result.spent.length === 0 ? <EmptyState icon={Plus} title="No spending recorded yet"><p>Record rent, salaries and other costs to see your real profit.</p><Button asChild size="sm"><Link to="/app/accounting/expenses/new">Record an expense</Link></Button></EmptyState> : (
              <ul className="mt-3 space-y-2.5 text-sm">
                {result.spent.slice(0, 5).map((row) => (
                  <li key={row.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 sm:grid-cols-[minmax(0,1fr)_9rem_8rem]">
                    <span className="truncate" title={row.name}>{row.name}</span>
                    <span aria-hidden className="hidden h-2 overflow-hidden rounded-full bg-muted sm:block"><i className="grow-in block h-2 rounded-full bg-primary" style={{ width: `${Math.max(0, row.amount) / Math.max(1, result.spent[0].amount) * 100}%` }} /></span>
                    <span className="text-right font-semibold tabular-nums">{cash(row.amount)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section aria-labelledby="accounting-todo" className={cn(CARD, "p-5")}>
            <h2 id="accounting-todo" className="font-semibold">Needs you</h2>
            {todos.length === 0 ? <EmptyState icon={CheckCircle2} title="You’re all caught up"><p>Nothing in your accounts needs you right now.</p></EmptyState> : (
              <ul className="mt-2 divide-y divide-border">
                {todos.map((todo) => (
                  <li key={todo.key} className="flex items-center gap-3 py-2.5 last:pb-0">
                    <IconTile icon={todo.icon} hue={todo.hue} />
                    <span className="min-w-0 flex-1 text-sm"><span className="block font-semibold">{todo.title}</span><span className="block text-muted-foreground">{todo.detail}</span></span>
                    <Button asChild size="sm" variant="outline"><Link to={todo.to} aria-label={`${todo.action}: ${todo.title}`}>{todo.action}</Link></Button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
