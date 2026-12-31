import { useState, type ReactNode } from "react";
import { CheckCircle2, CircleAlert, Download, FileText, HandCoins, Printer } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { BLUE_PANEL, CARD, EmptyState, HuePill, PageLoading } from "@/components/accounting/AccountingLook";
import { LoadError, RefreshFailedNotice } from "@/components/shared/LoadError";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useChartOfAccounts } from "@/hooks/useAccountingChartOfAccounts";
import { useAccountingFiscalYears, useAccountingSettings } from "@/hooks/useAccountingOperations";
import { useAccountingReport } from "@/hooks/useAccountingReports";
import { useCurrentCompany } from "@/hooks/useCompanyData";
import { useLedger } from "@/hooks/useLedger";
import { dayWords, isoDay, PERIODS, periodRange, rangeWords, type PeriodId } from "@/lib/accounting/calendar";
import { accountStatement, balanceSheet, profitAndLoss, trialBalance, type Amount, type Ledger, type Range } from "@/lib/accounting/ledger";
import { ACCOUNTING_REPORTS, balancesByCurrency, isAccountingReportId, LATENESS, toAmount, type AccountingReportId } from "@/lib/accounting/reports";
import { entryTitle, GROUPS, money, placesFor } from "@/lib/accounting/words";
import type { AccountingChartAccount, AccountingInventoryOnHandRow, AccountingPayablesAgingRow, AccountingReceivablesAgingRow } from "@/integrations/supabase/appSchema";
import { downloadCsv, generateCsv } from "@/lib/csvExport";
import { cn } from "@/lib/utils";

type Sheet = { head: string[]; rows: (string | number)[][] };
/** What a report shows, and the same figures as rows for a spreadsheet. */
type View = { body: ReactNode; sheet: Sheet | null };

const HEAD = "border-b border-border bg-muted/40 px-3 py-2 text-left text-xs font-medium text-muted-foreground first:pl-5 last:pr-5";
const CELL = "px-3 py-2.5 first:pl-5 last:pr-5";
const NUM = "text-right tabular-nums";
const TOTAL = "border-t border-border bg-muted/50 font-semibold";

function Empty({ words, children }: { words: string; children?: ReactNode }) {
  return <div className={CARD}><EmptyState icon={FileText} title={words}><p>{children ?? "Signed sales, payments and expenses show here once they are in your accounts."}</p></EmptyState></div>;
}
const Total = ({ label, value, big }: { label: string; value: string; big?: boolean }) => (
  <div className={cn("min-w-0", big ? "sm:flex-[1.2]" : "rounded-xl bg-white/10 px-4 py-3 sm:flex-1")}><p className="text-sm text-white/90">{label}</p><p className={cn("break-words font-semibold tabular-nums", big ? "text-3xl" : "text-xl")}>{value}</p></div>
);

function profitView(ledger: Ledger, accounts: AccountingChartAccount[], range: Range, currency: string, decimals: number): View {
  const result = profitAndLoss(ledger, accounts, range);
  if (result.earned.length + result.spent.length === 0) return { sheet: null, body: <Empty words="Nothing earned or spent in these dates" /> };
  const places = placesFor([...result.earned, ...result.spent].map((row) => row.amount), decimals);
  const cash = (value: number) => money(value, currency, places);
  const share = (value: number) => result.totalEarned > 0 ? `${(value / result.totalEarned * 100).toFixed(1)}%` : "";
  const largest = Math.max(1, ...result.earned.map((row) => row.amount), ...result.spent.map((row) => row.amount));
  const section = (title: string, rows: Amount[], label: string, sum: number, tone: string) => (
    <tbody>
      <tr><th scope="colgroup" colSpan={4} className={cn(CELL, "pb-1 pt-4 text-left text-base font-semibold")}>{title}</th></tr>
      {rows.map((row) => (
        <tr key={row.id} className="border-b border-border/70 last:border-0">
          <td className={CELL}>{row.name}</td>
          <td className={cn(CELL, "no-print hidden w-44 sm:table-cell")}><span aria-hidden className="block h-2 overflow-hidden rounded-full bg-muted"><i className={cn("grow-in block h-2 rounded-full", tone)} style={{ width: `${Math.max(0, row.amount) / largest * 100}%` }} /></span></td>
          <td className={cn(CELL, NUM, "font-semibold")}>{cash(row.amount)}</td>
          <td className={cn(CELL, NUM, "w-24 text-muted-foreground")}>{share(row.amount)}</td>
        </tr>
      ))}
      <tr className={TOTAL}><td className={CELL}>{label}</td><td className="no-print hidden sm:table-cell" /><td className={cn(CELL, NUM)}>{cash(sum)}</td><td className={cn(CELL, NUM)}>{share(sum)}</td></tr>
    </tbody>
  );
  const name = result.profit < 0 ? "Loss" : "Profit";
  return {
    sheet: { head: ["Section", "Code", "Account", "Amount"], rows: [
      ...result.earned.map((row) => ["Money earned", row.code, row.name, row.amount]), ["Money earned", "", "Total earned", result.totalEarned],
      ...result.spent.map((row) => ["Money spent", row.code, row.name, row.amount]), ["Money spent", "", "Total spent", result.totalSpent], [name, "", name, result.profit],
    ] },
    body: <>
      <section aria-label={name} className={cn(BLUE_PANEL, "no-print flex flex-col gap-3 sm:flex-row sm:items-center")}>
        <Total big label={`${name}, ${rangeWords(range)}`} value={cash(Math.abs(result.profit))} />
        <Total label="You earned" value={cash(result.totalEarned)} /><b aria-hidden className="hidden text-xl sm:block">−</b><Total label="You spent" value={cash(result.totalSpent)} />
      </section>
      <div className={cn(CARD, "overflow-x-auto")}>
        <table className="w-full text-sm">
          <thead><tr><th scope="col" className={HEAD}>Account</th><th aria-hidden className={cn(HEAD, "no-print hidden sm:table-cell")} /><th scope="col" className={cn(HEAD, "text-right")}>Amount</th><th scope="col" className={cn(HEAD, "whitespace-nowrap text-right")}>Of money earned</th></tr></thead>
          {section("Money earned", result.earned, "Total earned", result.totalEarned, "bg-emerald-600")}
          {section("Money spent", result.spent, "Total spent", result.totalSpent, "bg-orange-600")}
          <tfoot><tr className="border-t border-border text-base font-bold text-primary"><td className={cn(CELL, "py-3.5")}>{name}</td><td className="no-print hidden sm:table-cell" /><td className={cn(CELL, NUM)}>{cash(Math.abs(result.profit))}</td><td className={cn(CELL, NUM)}>{share(Math.abs(result.profit))}</td></tr></tfoot>
        </table>
      </div>
    </>,
  };
}

function balanceView(ledger: Ledger, accounts: AccountingChartAccount[], day: string, currency: string, decimals: number): View {
  const sheet = balanceSheet(ledger, accounts, day);
  if (sheet.own.length + sheet.owe.length + sheet.share.length === 0) return { sheet: null, body: <Empty words="Nothing in your accounts by this date" /> };
  const places = placesFor([...sheet.own, ...sheet.owe, ...sheet.share].map((row) => row.amount), decimals);
  const cash = (value: number) => money(value, currency, places);
  const groups = [["asset", sheet.own, sheet.totalOwn, "bg-blue-600"], ["liability", sheet.owe, sheet.totalOwe, "bg-orange-600"], ["equity", sheet.share, sheet.totalShare, "bg-violet-600"]] as const;
  const block = ([type, rows, sum, tone]: typeof groups[number]) => (
    <section key={type} aria-label={GROUPS[type].title}>
      <h2 className="flex items-center gap-2 px-5 pb-1.5 pt-4 font-semibold"><i aria-hidden className={cn("h-2.5 w-2.5 rounded-full", tone)} />{GROUPS[type].title}<span className="text-sm font-normal text-muted-foreground">{GROUPS[type].note}</span></h2>
      <dl className="text-sm">
        {rows.length === 0 && <p className="px-5 py-2.5 text-muted-foreground">Nothing</p>}
        {rows.map((row) => <div key={row.id} className="flex justify-between gap-4 border-b border-border/70 px-5 py-2.5 last:border-0"><dt>{row.name}</dt><dd className="font-semibold tabular-nums">{cash(row.amount)}</dd></div>)}
        <div className={cn(TOTAL, "flex justify-between gap-4 px-5 py-2.5")}><dt>Total</dt><dd className="tabular-nums">{cash(sum)}</dd></div>
      </dl>
    </section>
  );
  return {
    sheet: { head: ["Section", "Code", "Account", "Amount"], rows: groups.flatMap(([type, rows, sum]) => [...rows.map((row) => [GROUPS[type].title, row.code, row.name, row.amount]), [GROUPS[type].title, "", "Total", sum]]) },
    body: <>
      <section aria-label="At a glance" className={cn(BLUE_PANEL, "no-print flex flex-col gap-3 sm:flex-row sm:items-center")}>
        <Total label={`What you own on ${dayWords(day)}`} value={cash(sheet.totalOwn)} /><b aria-hidden className="hidden text-xl sm:block">−</b><Total label="What you owe" value={cash(sheet.totalOwe)} /><b aria-hidden className="hidden text-xl sm:block">=</b>
        <div className="min-w-0 rounded-xl bg-white px-4 py-3 text-primary sm:flex-1"><p className="text-sm">What the business is worth on paper</p><p className="break-words text-xl font-semibold tabular-nums">{cash(sheet.totalShare)}</p></div>
      </section>
      <div className="grid items-start gap-4 lg:grid-cols-2"><div className={cn(CARD, "overflow-hidden")}>{block(groups[0])}</div><div className={cn(CARD, "overflow-hidden")}>{block(groups[1])}{block(groups[2])}</div></div>
      <p className={cn(CARD, "flex items-center gap-2 px-5 py-3 text-sm font-semibold", sheet.agrees ? "text-success" : "text-destructive")}>
        {sheet.agrees ? <><CheckCircle2 aria-hidden className="h-4 w-4 shrink-0" />Both sides agree: {cash(sheet.totalOwn)} on each side.</> : <><CircleAlert aria-hidden className="h-4 w-4 shrink-0" />The two sides do not agree. Contact support before you use these figures.</>}
      </p>
    </>,
  };
}

const LATE_HUES = { current: "green", "1-30": "orange", "31-60": "orange", "61-90": "rose", "90+": "rose" } as const;
type Owed = { id: string; number: string; who: string | null; due: string; currency: string; total: number; paid: number; left: number; bucket: string; to?: string };
const fromInvoice = (row: AccountingReceivablesAgingRow): Owed => ({ id: row.invoice_id, number: row.invoice_number, who: row.customer_name, due: row.due_date, currency: (row.currency || "NGN").toUpperCase(), total: toAmount(row.total) ?? 0, paid: toAmount(row.amount_paid) ?? 0, left: toAmount(row.balance_due) ?? 0, bucket: row.aging_bucket, to: `/app/invoices/${row.invoice_id}` });
const fromBill = (row: AccountingPayablesAgingRow): Owed => ({ id: row.bill_id, number: row.bill_number, who: row.vendor_name, due: row.due_date, currency: (row.currency || "NGN").toUpperCase(), total: toAmount(row.total) ?? 0, paid: toAmount(row.amount_paid) ?? 0, left: toAmount(row.balance_due) ?? 0, bucket: row.aging_bucket });

function owedView(rows: Owed[], base: string, decimals: number, party: string, nobody: string): View {
  const open = rows.filter((row) => row.left > 0).sort((a, b) => a.due.localeCompare(b.due));
  if (open.length === 0) return { sheet: null, body: <div className={CARD}><EmptyState icon={HandCoins} title={nobody} /></div> };
  const mine = open.filter((row) => row.currency === base);
  const others = balancesByCurrency(open.filter((row) => row.currency !== base).map((row) => ({ currency: row.currency, balance_due: row.left })));
  const places = placesFor(open.flatMap((row) => [row.total, row.paid, row.left]), decimals);
  return {
    sheet: { head: ["Number", party, "Due", "How late", "Currency", "Total", "Paid", "Still to pay"], rows: open.map((row) => [row.number, row.who ?? "", row.due, LATENESS[row.bucket] ?? row.bucket, row.currency, row.total, row.paid, row.left]) },
    body: <>
      <section aria-label="How late" className={cn(BLUE_PANEL, "no-print grid gap-2.5 p-4 sm:grid-cols-3 sm:p-4 lg:grid-cols-5")}>
        {Object.entries(LATENESS).map(([bucket, label]) => { const part = mine.filter((row) => row.bucket === bucket); return <div key={bucket} className="min-w-0 rounded-xl bg-white/10 px-4 py-3"><p className="text-sm text-white/90">{label}</p><p className="break-words text-lg font-semibold tabular-nums">{money(part.reduce((sum, row) => sum + row.left, 0), base, places)}</p><p className="text-sm text-white/90">{part.length === 1 ? "1 invoice" : `${part.length} invoices`}</p></div>; })}
      </section>
      {others.length > 0 && <p className="text-sm text-muted-foreground">Not counted above: {others.map(({ currency, total }) => money(total, currency, places)).join(", ")}.</p>}
      <div className={cn(CARD, "overflow-x-auto")}><table className="w-full min-w-[720px] text-sm">
        <thead><tr>{["Invoice", party, "Due", "How late"].map((label) => <th key={label} scope="col" className={HEAD}>{label}</th>)}{["Total", "Paid", "Still to pay"].map((label) => <th key={label} scope="col" className={cn(HEAD, "text-right")}>{label}</th>)}</tr></thead>
        <tbody>{open.map((row) => <tr key={row.id} className="border-b border-border/70 last:border-0">
          <td className={cn(CELL, "whitespace-nowrap font-semibold")}>{row.to ? <Link to={row.to} className="hover:text-primary hover:underline">{row.number}</Link> : row.number}</td><td className={CELL}>{row.who ?? "Not named"}</td><td className={cn(CELL, "whitespace-nowrap")}>{dayWords(row.due)}</td>
          <td className={CELL}><HuePill label={LATENESS[row.bucket] ?? row.bucket} hue={LATE_HUES[row.bucket as keyof typeof LATE_HUES] ?? "grey"} /></td>
          <td className={cn(CELL, NUM)}>{money(row.total, row.currency, places)}</td><td className={cn(CELL, NUM)}>{money(row.paid, row.currency, places)}</td><td className={cn(CELL, NUM, "font-semibold")}>{money(row.left, row.currency, places)}</td>
        </tr>)}</tbody>
      </table></div>
    </>,
  };
}

function statementView(ledger: Ledger, account: AccountingChartAccount | undefined, range: Range, currency: string, decimals: number): View {
  if (!account) return { sheet: null, body: <Empty words="Nothing in your accounts yet" /> };
  const statement = accountStatement(ledger, account, range);
  if (statement.rows.length === 0) return { sheet: null, body: <Empty words={`Nothing moved in ${account.account_name} in these dates`}>It held {money(statement.before, currency, placesFor([statement.before], decimals))} throughout.</Empty> };
  const places = placesFor([statement.before, ...statement.rows.flatMap((row) => [row.debit, row.credit, row.held])], decimals);
  const cash = (value: number) => money(value, currency, places);
  const words = (row: typeof statement.rows[number]) => entryTitle(row.journal_description);
  return {
    sheet: { head: ["Date", "Entry number", "What for", "Debit", "Credit", "Balance"], rows: [[range.from, "", "Before these dates", "", "", statement.before], ...statement.rows.map((row) => [row.journal_date, row.journal_number ?? "", words(row), row.debit, row.credit, row.held])] },
    body: <div className={cn(CARD, "overflow-x-auto")}><table className="w-full min-w-[680px] text-sm">
      <caption className="px-5 pb-3 pt-4 text-left text-base font-semibold">{account.account_name} <span className="text-sm font-normal text-muted-foreground">{account.account_code}</span></caption>
      <thead><tr><th scope="col" className={cn(HEAD, "border-t")}>Date</th><th scope="col" className={cn(HEAD, "border-t")}>What for</th>{["Debit", "Credit", "Balance"].map((label) => <th key={label} scope="col" className={cn(HEAD, "border-t text-right")}>{label}</th>)}</tr></thead>
      <tbody>
        <tr className="border-b border-border/70 text-muted-foreground"><td className={CELL} colSpan={4}>Before {dayWords(range.from)}</td><td className={cn(CELL, NUM)}>{cash(statement.before)}</td></tr>
        {statement.rows.map((row) => <tr key={row.journal_line_id} className="border-b border-border/70 last:border-0">
          <td className={cn(CELL, "whitespace-nowrap text-muted-foreground")}>{dayWords(row.journal_date)}</td><td className={CELL}><Link to={`/app/accounting/journals/${row.journal_entry_id}`} className="font-medium hover:text-primary hover:underline">{words(row)}</Link></td>
          <td className={cn(CELL, NUM)}>{row.debit ? cash(row.debit) : ""}</td><td className={cn(CELL, NUM)}>{row.credit ? cash(row.credit) : ""}</td><td className={cn(CELL, NUM, "font-semibold")}>{cash(row.held)}</td>
        </tr>)}
      </tbody>
      <tfoot><tr className={TOTAL}><td className={CELL} colSpan={4}>On {dayWords(range.to)}</td><td className={cn(CELL, NUM)}>{cash(statement.after)}</td></tr></tfoot>
    </table></div>,
  };
}

function trialView(ledger: Ledger, accounts: AccountingChartAccount[], day: string, currency: string, decimals: number): View {
  const trial = trialBalance(ledger, accounts, day);
  if (trial.rows.length === 0) return { sheet: null, body: <Empty words="Nothing in your accounts by this date" /> };
  const places = placesFor(trial.rows.flatMap((row) => [row.debit, row.credit]), decimals);
  const cash = (value: number) => value ? money(value, currency, places) : "";
  return {
    sheet: { head: ["Code", "Account", "Debit", "Credit"], rows: [...trial.rows.map((row) => [row.code, row.name, row.debit, row.credit]), ["", "Total", trial.debit, trial.credit]] },
    body: <div className={cn(CARD, "overflow-x-auto")}><table className="w-full text-sm">
      <thead><tr><th scope="col" className={HEAD}>Code</th><th scope="col" className={HEAD}>Account</th><th scope="col" className={cn(HEAD, "text-right")}>Debit</th><th scope="col" className={cn(HEAD, "text-right")}>Credit</th></tr></thead>
      <tbody>{trial.rows.map((row) => <tr key={row.id} className="border-b border-border/70 last:border-0"><td className={cn(CELL, "text-muted-foreground")}>{row.code}</td><td className={CELL}>{row.name}</td><td className={cn(CELL, NUM)}>{cash(row.debit)}</td><td className={cn(CELL, NUM)}>{cash(row.credit)}</td></tr>)}</tbody>
      <tfoot><tr className={TOTAL}><td className={CELL} colSpan={2}>Total</td><td className={cn(CELL, NUM)}>{cash(trial.debit)}</td><td className={cn(CELL, NUM)}>{cash(trial.credit)}</td></tr></tfoot>
    </table></div>,
  };
}

function stockView(rows: AccountingInventoryOnHandRow[], currency: string, decimals: number): View {
  const held = rows.filter((row) => (toAmount(row.quantity_on_hand) ?? 0) !== 0);
  if (held.length === 0) return { sheet: null, body: <Empty words="No stock recorded" /> };
  const cost = (row: AccountingInventoryOnHandRow) => toAmount(row.weighted_average_cost);
  return {
    sheet: { head: ["Item code", "Product", "Place", "Quantity", "Average cost"], rows: held.map((row) => [row.sku ?? "", row.product_name, row.location_name ?? "", toAmount(row.quantity_on_hand) ?? 0, cost(row) ?? ""]) },
    body: <div className={cn(CARD, "overflow-x-auto")}><table className="w-full text-sm">
      <thead><tr>{["Product", "Place"].map((label) => <th key={label} scope="col" className={HEAD}>{label}</th>)}{["Quantity", "Average cost"].map((label) => <th key={label} scope="col" className={cn(HEAD, "text-right")}>{label}</th>)}</tr></thead>
      <tbody>{held.map((row) => { const each = cost(row); return <tr key={`${row.product_id}-${row.location_id}`} className="border-b border-border/70 last:border-0"><td className={CELL}><span className="font-medium">{row.product_name}</span>{row.sku && <span className="ml-2 text-muted-foreground">{row.sku}</span>}</td><td className={CELL}>{row.location_name}</td><td className={cn(CELL, NUM)}>{(toAmount(row.quantity_on_hand) ?? 0).toLocaleString("en-NG")}</td><td className={cn(CELL, NUM)}>{each === null ? "" : money(each, currency, decimals)}</td></tr>; })}</tbody>
    </table></div>,
  };
}

/** Reports about a day, about a stretch of time, or always as things stand today. */
const TIMING: Record<AccountingReportId, "dates" | "day" | "now"> = { "profit-loss": "dates", "balance-sheet": "day", receivables: "now", "general-ledger": "dates", "trial-balance": "day", payables: "now", inventory: "now" };

export default function AccountingReports() {
  const [params, setParams] = useSearchParams();
  const today = isoDay(new Date());
  const company = useCurrentCompany();
  const settings = useAccountingSettings();
  const years = useAccountingFiscalYears();
  const chart = useChartOfAccounts();
  const ledger = useLedger();
  const invoices = useAccountingReport("accounting_receivables_aging");
  const bills = useAccountingReport("accounting_payables_aging");
  const stock = useAccountingReport("accounting_inventory_on_hand");
  const [span, setSpan] = useState<PeriodId>("year");
  const [chosen, setChosen] = useState<Range>({ from: `${today.slice(0, 4)}-01-01`, to: today });
  const [day, setDay] = useState(today);

  // Supplier bills and stock can't be entered in TS360 yet, so their reports appear only for a company that has some.
  const tabs = ACCOUNTING_REPORTS.filter((report) => report.id === "payables" ? Boolean(bills.data?.length) : report.id === "inventory" ? Boolean(stock.data?.length) : true);
  const asked = params.get("report");
  const active: AccountingReportId = isAccountingReportId(asked) && tabs.some((report) => report.id === asked) ? asked : "profit-loss";
  const report = ACCOUNTING_REPORTS.find((item) => item.id === active)!;
  const timing = TIMING[active];
  const currency = settings.data?.base_currency ?? "NGN";
  const decimals = settings.data?.decimal_places ?? 2;
  const range = span === "dates" ? chosen : periodRange(span, years.data ?? [], today);
  const rangeOk = Boolean(range.from && range.to && range.from <= range.to);

  const moved = new Set(ledger.data?.lines.map((line) => line.account_id));
  const withMoney = (chart.data ?? []).filter((account) => moved.has(account.id));
  const account = withMoney.find((item) => item.id === params.get("account")) ?? withMoney[0];

  const needed = active === "receivables" ? [settings, invoices] : active === "payables" ? [settings, bills] : active === "inventory" ? [settings, stock] : [settings, years, chart, ledger];
  const ready = needed.every((query) => query.data !== undefined);
  const refresh = () => needed.forEach((query) => void query.refetch());
  const refreshing = needed.some((query) => query.isFetching);

  let view: View | null = null;
  if (ready && timing === "dates" && !rangeOk) view = { sheet: null, body: <Empty words="Choose a start date that comes before the end date">Then your figures show here.</Empty> };
  else if (ready && timing === "day" && !day) view = { sheet: null, body: <Empty words="Choose a date">Then your figures show here.</Empty> };
  else if (ready && active === "receivables") view = owedView(invoices.data!.map(fromInvoice), currency, decimals, "Customer", "No customer owes you money");
  else if (ready && active === "payables") view = owedView(bills.data!.map(fromBill), currency, decimals, "Supplier", "You don’t owe any supplier");
  else if (ready && active === "inventory") view = stockView(stock.data!, currency, decimals);
  else if (ready && active === "profit-loss") view = profitView(ledger.data!, chart.data!, range, currency, decimals);
  else if (ready && active === "balance-sheet") view = balanceView(ledger.data!, chart.data!, day, currency, decimals);
  else if (ready && active === "trial-balance") view = trialView(ledger.data!, chart.data!, day, currency, decimals);
  else if (ready) view = statementView(ledger.data!, account, range, currency, decimals);

  const when = timing === "dates" ? (rangeOk ? rangeWords(range) : "") : `As at ${dayWords(timing === "day" && day ? day : today)}`;
  const show = (key: "report" | "account", value: string) => setParams((previous) => { const next = new URLSearchParams(previous); next.set(key, value); return next; }, { replace: key === "account" });
  const download = () => view?.sheet && downloadCsv(generateCsv(view.sheet.head, view.sheet.rows), `${report.label} ${timing === "dates" ? `${range.from} to ${range.to}` : timing === "day" ? day : today}.csv`);

  return (
    <div>
      <PageHeader title="Financial reports" />
      <div className="space-y-4 px-4 pb-6 pt-3 md:px-8">
        <div className="no-print flex flex-wrap items-center justify-between gap-x-2 gap-y-3">
          <div role="tablist" aria-label="Reports" className="flex max-w-full gap-1 overflow-x-auto">
            {tabs.map((item) => <button key={item.id} type="button" role="tab" aria-selected={item.id === active} onClick={() => show("report", item.id)} className={cn("h-9 shrink-0 rounded-lg px-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring", item.id === active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-card hover:text-foreground")}>{item.label}</button>)}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {timing === "dates" && <Select value={span} onValueChange={(next) => { const picked = PERIODS.find((item) => item.id === next)?.id; if (!picked) return; if (picked === "dates" && span !== "dates") setChosen(range); setSpan(picked); }}><SelectTrigger aria-label="Dates" className="h-9 w-32 bg-card"><SelectValue /></SelectTrigger><SelectContent>{PERIODS.map((item) => <SelectItem key={item.id} value={item.id}>{item.label}</SelectItem>)}</SelectContent></Select>}
            {timing === "day" && <Input aria-label="Up to" type="date" value={day} onChange={(event) => setDay(event.target.value)} className="h-9 w-40 bg-card" />}
            <Button variant="outline" size="sm" className="h-9 gap-1.5" disabled={!view?.sheet} onClick={() => window.print()}><Printer className="h-4 w-4" />Print</Button>
            <Button variant="outline" size="sm" className="h-9 gap-1.5" disabled={!view?.sheet} onClick={download}><Download className="h-4 w-4" />Download</Button>
          </div>
        </div>
        {((timing === "dates" && span === "dates") || (active === "general-ledger" && account)) && (
          <div className="no-print flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted-foreground">
            {active === "general-ledger" && account && <Select value={account.id} onValueChange={(id) => show("account", id)}><SelectTrigger aria-label="Account" className="h-9 w-72 max-w-full bg-card text-foreground"><SelectValue /></SelectTrigger><SelectContent>{withMoney.map((item) => <SelectItem key={item.id} value={item.id}>{item.account_name}</SelectItem>)}</SelectContent></Select>}
            {span === "dates" && <><label className="flex items-center gap-2">From<Input type="date" value={chosen.from} onChange={(event) => setChosen({ ...chosen, from: event.target.value })} className="h-9 w-40 bg-card text-foreground" /></label><label className="flex items-center gap-2">to<Input type="date" value={chosen.to} onChange={(event) => setChosen({ ...chosen, to: event.target.value })} className="h-9 w-40 bg-card text-foreground" /></label></>}
          </div>
        )}
        <div className="print-only"><h1 className="text-xl font-bold">{company.data?.name}</h1><p className="text-lg">{report.label}</p><p>{when}</p></div>
        {view && needed.some((query) => query.isError) && <RefreshFailedNotice subject="this report" onRetry={refresh} retrying={refreshing} className="no-print" />}
        {view ? <div key={active} className="space-y-4">{view.body}</div>
          : <div className={CARD}>{needed.some((query) => query.isError) ? <LoadError subject="this report" onRetry={refresh} retrying={refreshing} /> : <PageLoading words="Loading report…" />}</div>}
      </div>
    </div>
  );
}
