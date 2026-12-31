import { useState, type ReactNode } from "react";
import { BarChart3, ChevronRight, CircleCheck, Download, FileText, FlaskConical, Hourglass, Info, Percent, PieChart, Printer, ScrollText, Send, type LucideIcon } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { BLUE_PANEL, CARD, EmptyState, HuePill, IconTile, PageLoading } from "@/components/accounting/AccountingLook";
import { CrmAvatar } from "@/components/crm/CrmLook";
import { CountUp } from "@/components/home/CountUp";
import { NrsLogo } from "@/components/nrs/Readiness";
import { ProTag } from "@/components/plan/ProTag";
import { LoadError, RefreshFailedNotice } from "@/components/shared/LoadError";
import { PageHeader } from "@/components/shared/PageHeader";
import { InvoiceStagePill } from "@/components/shared/StatePill";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/contexts/AuthContext";
import { useAccountingSwitch } from "@/hooks/useAccountingSwitch";
import { canAccessAccounting } from "@/hooks/useAccountingReports";
import { useCurrentCompany, useInvoices } from "@/hooks/useCompanyData";
import { usePlan } from "@/hooks/usePlan";
import { dayWords, isoDay, PERIODS, periodRange, rangeWords, type PeriodId } from "@/lib/accounting/calendar";
import type { Range } from "@/lib/accounting/ledger";
import { type Hue } from "@/lib/accounting/words";
import { downloadCsv, generateCsv } from "@/lib/csvExport";
import { customerPath } from "@/lib/customerPath";
import { formatCurrency, formatDate } from "@/lib/format";
import { monthlyReport, owingReport, salesReport, sentReport, type ReportInvoice } from "@/lib/invoiceReports";
import { invoiceStage } from "@/lib/invoiceState";
import { cn } from "@/lib/utils";

const TABS = [{ id: "overview", label: "Overview" }, { id: "owing", label: "Who owes you" }, { id: "vat", label: "VAT" }, { id: "nrs", label: "Sent to NRS" }] as const;
const HEAD = "whitespace-nowrap border-b border-border px-5 py-3 text-left text-sm font-medium text-muted-foreground";
const CELL = "border-b border-border px-5 py-3 text-sm";
const NUM = "whitespace-nowrap text-right tabular-nums";
const TOTAL = "bg-muted/40 px-5 py-3.5 text-sm font-semibold";
const GLASS = "rounded-xl bg-white/[0.13] px-4 py-3";
const SHOWN = 100;

/** Large figures in whole Naira; the table below each one has the exact amount. */
const whole = (value: number) => formatCurrency(Math.round(value), "NGN", 0);
const naira = (value: number) => formatCurrency(value, "NGN", Number.isInteger(value) ? 0 : 2);
const count = (value: number, one: string, many = `${one}s`) => `${value} ${value === 1 ? one : many}`;

function Figure({ icon, hue, label, value, note }: { icon: LucideIcon; hue: Hue; label: string; value: number; note: string }) {
  return (
    <div className={cn(CARD, "flex min-w-0 items-center gap-4 p-4 sm:p-5")}>
      <IconTile icon={icon} hue={hue} large />
      <div className="min-w-0 text-sm text-muted-foreground"><p>{label}</p><CountUp value={value} format={naira} className="block break-words text-xl font-bold tabular-nums text-foreground" /><p>{note}</p></div>
    </div>
  );
}

const Note = ({ icon: Icon = Info, children }: { icon?: LucideIcon; children: ReactNode }) => (
  <p className={cn(CARD, "flex items-start gap-3 px-5 py-4 text-sm text-muted-foreground")}><Icon aria-hidden className="mt-0.5 h-4 w-4 shrink-0" /><span>{children}</span></p>
);

function MonthBars({ months }: { months: ReturnType<typeof monthlyReport> }) {
  const most = Math.max(1, ...months.map((month) => month.paid + month.unpaid));
  return (
    <div className="min-w-0">
      <p className="mb-3 flex justify-end gap-4 text-sm"><span className="flex items-center gap-1.5"><i className="h-3 w-3 rounded-sm bg-white" />Paid</span><span className="flex items-center gap-1.5"><i className="h-3 w-3 rounded-sm bg-sky-300" />Not paid yet</span></p>
      <ul className="flex h-44 items-end gap-2 border-b border-white/40 sm:gap-4">
        {months.map((month) => (
          <li key={month.from} tabIndex={0} title={`${month.label}: ${naira(month.paid)} paid, ${naira(month.unpaid)} not paid yet`} aria-label={`${month.label}: ${naira(month.paid)} paid, ${naira(month.unpaid)} not paid yet`} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-0.5 rounded-t focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">
            {month.unpaid > 0 && <span className="bar-in w-full max-w-9 rounded-t bg-sky-300" style={{ height: `${(month.unpaid / most) * 100}%`, minHeight: 2 }} />}
            {month.paid > 0 && <span className={cn("bar-in w-full max-w-9 bg-white", month.unpaid === 0 && "rounded-t")} style={{ height: `${(month.paid / most) * 100}%`, minHeight: 2 }} />}
          </li>
        ))}
      </ul>
      <ul aria-hidden className="mt-2 flex gap-2 text-center text-xs sm:gap-4">{months.map((month) => <li key={month.from} className="min-w-0 flex-1">{month.label}</li>)}</ul>
    </div>
  );
}

type Sheet = { head: string[]; rows: unknown[][] };
type View = { body: ReactNode; sheet: Sheet | null };

function overviewView(invoices: ReportInvoice[], range: Range, today: Date, words: string): View {
  const report = salesReport(invoices, range, today);
  const months = monthlyReport(invoices, range, today);
  const due = report.paid + report.unpaid;
  const unlinked = report.stage("unlinked");
  const stages = [
    { key: "signed", label: "Signed by NRS", dot: "bg-success", hint: report.credits > 0 ? `${report.credits} ${report.credits === 1 ? "is a credit note" : "are credit notes"}` : "" },
    { key: "send", label: "Ready to send", dot: "bg-primary" }, { key: "check", label: "No clear answer", dot: "bg-warning" },
    { key: "refused", label: "Refused by NRS", dot: "bg-destructive" }, { key: "draft", label: "Drafts", dot: "bg-slate-400" }, { key: "unlinked", label: "No NRS record", dot: "bg-slate-300" },
  ].map((stage) => ({ ...stage, count: report.stage(stage.key as Parameters<typeof report.stage>[0]) })).filter((stage) => stage.count > 0 || ["signed", "send", "refused", "draft"].includes(stage.key));
  const mostStage = Math.max(1, ...stages.map((stage) => stage.count));
  const best = report.customers.slice(0, 5);
  return {
    body: <>
      <section aria-label="Invoiced" className={cn(BLUE_PANEL, "grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:items-center")}>
        <div className="min-w-0">
          <p className="text-white/85">Invoiced {words}</p>
          <CountUp value={report.invoiced} format={whole} className="my-1 block break-words text-4xl font-bold tabular-nums" />
          <p className="text-white/90">{report.count === 0 ? "No invoices were signed in this time." : <>{count(report.count, "signed invoice")}, VAT included{report.credited > 0 && `, after ${naira(report.credited)} of credit notes`}. {due > 0 && `₦${Math.floor((report.paid / due) * 100)} of every ₦100 has been paid.`}</>}</p>
        </div>
        <MonthBars months={months} />
      </section>
      <div className="grid gap-4 md:grid-cols-3">
        <Figure icon={CircleCheck} hue="green" label="Paid" value={report.paid} note={count(report.paidCount, "invoice paid in full", "invoices paid in full")} />
        <Figure icon={Hourglass} hue="blue" label="Still to come in" value={report.unpaid} note={report.late > 0 ? `${naira(report.late)} of it is late` : "None of it is late"} />
        <Figure icon={Percent} hue="orange" label="VAT on your invoices" value={report.vat} note={report.vatCredited > 0 ? "After credit notes" : "On signed invoices"} />
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start">
        <section aria-labelledby="best-customers" className={cn(CARD, "p-5")}>
          <h2 id="best-customers" className="mb-4 font-semibold">Your best customers</h2>
          {best.length === 0 ? <p className="py-6 text-center text-sm text-muted-foreground">Nobody yet. Customers appear here once NRS has signed their invoices.</p> : (
            <ul className="space-y-3.5">{best.map((row) => (
              <li key={row.id} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 text-sm sm:grid-cols-[auto_minmax(0,1fr)_9rem_8rem]">
                <CrmAvatar name={row.name} small /><span className="truncate font-medium" title={row.name}>{row.name}</span>
                <span aria-hidden className="hidden h-2 overflow-hidden rounded-full bg-muted sm:block"><i className="block h-full rounded-full bg-primary" style={{ width: `${(row.value / best[0].value) * 100}%` }} /></span>
                <span className="text-right font-semibold tabular-nums">{naira(row.value)}</span>
              </li>
            ))}</ul>
          )}
        </section>
        <section aria-labelledby="where-invoices" className={cn(CARD, "p-5")}>
          <h2 id="where-invoices" className="mb-4 font-semibold">Where your invoices are</h2>
          <ul className="space-y-3.5 text-sm">{stages.map((stage) => (
            <li key={stage.key}>
              <p className="mb-1.5 flex items-center gap-2"><i aria-hidden className={cn("h-2 w-2 rounded-full", stage.dot)} />{stage.label}{stage.hint && <span className="text-muted-foreground">{stage.hint}</span>}<b className="ml-auto tabular-nums">{stage.count}</b></p>
              <span aria-hidden className="block h-2 overflow-hidden rounded-full bg-muted"><i className={cn("block h-full rounded-full", stage.dot)} style={{ width: `${(stage.count / mostStage) * 100}%` }} /></span>
            </li>
          ))}</ul>
        </section>
      </div>
      {unlinked > 0 && <Note>{count(unlinked, "invoice is marked signed but has", "invoices are marked signed but have")} no NRS record, so {unlinked === 1 ? "it is" : "they are"} not in these figures.</Note>}
      {report.otherCurrencies > 0 && <Note>{count(report.otherCurrencies, "signed invoice")} in another currency {report.otherCurrencies === 1 ? "is" : "are"} not in these figures.</Note>}
    </>,
    sheet: { head: ["Month", "Signed invoices", "Invoiced with VAT", "Paid", "Not paid yet", "VAT"], rows: [...months.map((month) => [month.label, month.count, month.invoiced, month.paid, month.unpaid, month.vat]), ["Total", report.count, report.invoiced, report.paid, report.unpaid, report.vat], [], ["Customer", "Invoiced with VAT"], ...report.customers.map((row) => [row.name, row.value])] },
  };
}

function owingView(invoices: ReportInvoice[], today: Date, pro: boolean): View {
  const report = owingReport(invoices, today);
  const wait = (days: number) => days > 0 ? <HuePill hue="rose" label={`${count(days, "day")} late`} /> : <HuePill hue="grey" label={days === 0 ? "Due today" : `Due in ${count(-days, "day")}`} />;
  return {
    body: <>
      <section aria-label="Customers owe you" className={cn(BLUE_PANEL, "grid gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,4fr)] lg:items-center")}>
        <div className="min-w-0"><p className="text-white/85">Customers owe you</p><CountUp value={report.total} format={whole} className="block break-words text-3xl font-bold tabular-nums" /></div>
        <dl className="grid grid-cols-2 gap-3 xl:grid-cols-4">{report.waits.map((row) => <div key={row.key} className={GLASS}><dt className="text-sm text-white/85">{row.label}</dt><dd className="break-words font-semibold tabular-nums sm:text-lg">{whole(row.amount)}</dd></div>)}</dl>
      </section>
      <div className={cn(CARD, "overflow-x-auto")}>
        {report.customers.length === 0 ? <EmptyState icon={CircleCheck} title="Nobody owes you money"><p>Customers with unpaid signed invoices are listed here.</p></EmptyState> : (
          <table className="w-full min-w-[36rem] border-separate border-spacing-0">
            <thead><tr><th scope="col" className={HEAD}>Customer</th><th scope="col" className={HEAD}>Invoices</th><th scope="col" className={HEAD}>Longest wait</th><th scope="col" className={cn(HEAD, "text-right")}>Owes you</th><th className={cn(HEAD, "no-print w-20")}><span className="sr-only">Open</span></th></tr></thead>
            <tbody>{report.customers.map((row) => (
              <tr key={row.id} className="hover:bg-muted/30">
                <td className={CELL}><span className="flex items-center gap-3 font-semibold"><CrmAvatar name={row.name} small />{row.name}</span></td>
                <td className={cn(CELL, "whitespace-nowrap text-muted-foreground")}>{count(row.count, "invoice")}</td><td className={CELL}>{wait(row.days)}</td>
                <td className={cn(CELL, NUM, "font-semibold")}>{naira(row.owed)}</td>
                <td className={cn(CELL, "no-print text-right")}>{row.customerId && <Button asChild size="sm" variant="outline"><Link to={customerPath(row.customerId, pro)} aria-label={`Open ${row.name}`}>Open</Link></Button>}</td>
              </tr>
            ))}</tbody>
            <tfoot><tr><td className={TOTAL}>Total</td><td className={TOTAL}>{count(report.count, "invoice")}</td><td className={TOTAL} /><td className={cn(TOTAL, NUM)}>{naira(report.total)}</td><td className={cn(TOTAL, "no-print")} /></tr></tfoot>
          </table>
        )}
      </div>
      {report.otherCurrencies > 0 && <Note>{count(report.otherCurrencies, "unpaid invoice")} in another currency {report.otherCurrencies === 1 ? "is" : "are"} not in these figures.</Note>}
    </>,
    sheet: { head: ["Customer", "Invoices", "Days late (minus means not due yet)", "Owes you"], rows: [...report.customers.map((row) => [row.name, row.count, row.days, row.owed]), ["Total", report.count, "", report.total]] },
  };
}

function vatView(invoices: ReportInvoice[], range: Range, today: Date, words: string): View {
  const report = salesReport(invoices, range, today);
  const months = monthlyReport(invoices, range, today).reverse();
  const off = (value: number) => value > 0 ? `− ${naira(value)}` : "—";
  return {
    body: <>
      <section aria-label="VAT on your sales" className={cn(BLUE_PANEL, "grid items-center gap-3 md:grid-cols-[1fr_auto_1fr_auto_1fr]")}>
        <div className={GLASS}><p className="text-sm text-white/85">VAT you charged</p><p className="break-words text-2xl font-bold tabular-nums">{naira(report.vatCharged)}</p></div>
        <span aria-label="less" className="text-center text-2xl font-bold">−</span>
        <div className={GLASS}><p className="text-sm text-white/85">VAT on credit notes</p><p className="break-words text-2xl font-bold tabular-nums">{naira(report.vatCredited)}</p></div>
        <span aria-label="equals" className="text-center text-2xl font-bold">=</span>
        <div className="rounded-xl bg-white px-4 py-3 text-primary"><p className="text-sm">VAT on your sales {words}</p><CountUp value={report.vat} format={naira} className="block break-words text-2xl font-bold tabular-nums" /></div>
      </section>
      <div className={cn(CARD, "overflow-x-auto")}>
        <table className="w-full min-w-[40rem] border-separate border-spacing-0">
          <thead><tr>{["Month", "Invoices", "Sales before VAT", "VAT on credit notes", "VAT"].map((label, index) => <th key={label} scope="col" className={cn(HEAD, index > 0 && "text-right")}>{label}</th>)}</tr></thead>
          <tbody>{months.map((month) => (
            <tr key={month.from}>
              <th scope="row" className={cn(CELL, "text-left font-semibold")}>{new Date(`${month.from}T00:00`).toLocaleDateString("en-GB", { month: "long", ...(range.from.slice(0, 4) !== range.to.slice(0, 4) ? { year: "numeric" } : {}) })}{month.now && <span className="font-normal text-muted-foreground"> so far</span>}</th>
              <td className={cn(CELL, NUM, "text-muted-foreground")}>{month.count}</td><td className={cn(CELL, NUM)}>{naira(month.beforeVat)}</td><td className={cn(CELL, NUM, "text-muted-foreground")}>{off(month.vatCredited)}</td><td className={cn(CELL, NUM, "font-semibold")}>{naira(month.vat)}</td>
            </tr>
          ))}</tbody>
          <tfoot><tr><td className={TOTAL}>Total</td><td className={cn(TOTAL, NUM)}>{report.count}</td><td className={cn(TOTAL, NUM)}>{naira(report.beforeVat)}</td><td className={cn(TOTAL, NUM)}>{off(report.vatCredited)}</td><td className={cn(TOTAL, NUM)}>{naira(report.vat)}</td></tr></tfoot>
        </table>
      </div>
      <Note>Signed Naira invoices only. Drafts and refused invoices are never counted. This helps you prepare your VAT return, but it is not the return itself: VAT you paid on purchases is not taken off here.</Note>
    </>,
    sheet: { head: ["Month", "Invoices", "Sales before VAT", "VAT charged", "VAT on credit notes", "VAT"], rows: [...months.map((month) => [`${month.label} ${month.from.slice(0, 4)}`, month.count, month.beforeVat, month.vatCharged, month.vatCredited, month.vat]), ["Total", report.count, report.beforeVat, report.vatCharged, report.vatCredited, report.vat]] },
  };
}

type Answer = "all" | "signed" | "refused" | "check";
function SentList({ invoices }: { invoices: (ReportInvoice & { irn?: string | null })[] }) {
  const [answer, setAnswer] = useState<Answer>("all");
  const [all, setAll] = useState(false);
  const group = (key: Answer) => key === "all" ? invoices : invoices.filter((invoice) => invoiceStage(invoice).group === key);
  const rows = group(answer);
  return (
    <>
      <section aria-label="Answers from NRS" className={cn(BLUE_PANEL, "flex flex-wrap items-center gap-3")}>
        {([["all", "Sent to NRS"], ["signed", "Signed"], ["refused", "Refused"], ["check", "No clear answer"]] as const).map(([key, label]) => (
          <button key={key} type="button" aria-pressed={answer === key} onClick={() => setAnswer(key)} className={cn("min-w-36 flex-1 rounded-xl px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white", answer === key ? "bg-white text-primary" : "bg-white/[0.13] hover:bg-white/20")}>
            <span className="block text-sm">{label}</span><span className="block text-2xl font-bold tabular-nums">{group(key).length}</span>
          </button>
        ))}
        <span className="grid h-16 place-items-center rounded-xl bg-white px-4 [&_img]:mb-0"><NrsLogo /></span>
      </section>
      <div className={cn(CARD, "overflow-x-auto")}>
        {rows.length === 0 ? <EmptyState icon={Send} title={answer === "all" ? "Nothing was sent to NRS in this time" : "None in this time"} /> : (
          <table className="w-full min-w-[44rem] border-separate border-spacing-0">
            <thead><tr><th scope="col" className={HEAD}>Invoice and NRS reference</th><th scope="col" className={HEAD}>Customer</th><th scope="col" className={HEAD}>Date</th><th scope="col" className={HEAD}>Answer</th><th scope="col" className={cn(HEAD, "text-right")}>Total</th></tr></thead>
            <tbody>{(all ? rows : rows.slice(0, SHOWN)).map((invoice) => (
              <tr key={invoice.id} className="hover:bg-muted/30">
                <td className={cn(CELL, "whitespace-nowrap font-semibold")}><Link to={`/app/invoices/${invoice.id}`} className="hover:text-primary hover:underline">{invoice.number}</Link>{invoice.irn && <span className="block whitespace-nowrap text-xs text-muted-foreground">{invoice.irn}</span>}</td>
                <td className={cn(CELL, "max-w-56 truncate")} title={invoice.customer_name}>{invoice.customer_name}</td><td className={cn(CELL, "whitespace-nowrap text-muted-foreground")}>{formatDate(invoice.issue_date)}</td>
                <td className={CELL}><InvoiceStagePill invoice={invoice} /></td>
                <td className={cn(CELL, NUM, "font-semibold")}>{formatCurrency(invoice.total, invoice.currency)}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
        {!all && rows.length > SHOWN && <div className="no-print p-3 text-center"><Button variant="ghost" size="sm" className="text-primary" onClick={() => setAll(true)}>Show all {rows.length}</Button></div>}
      </div>
    </>
  );
}

export default function Reports() {
  const invoices = useInvoices();
  const company = useCurrentCompany();
  const { roles } = useAuth();
  const { on: accountingOn } = useAccountingSwitch();
  const { pro, locked } = usePlan();
  const [params, setParams] = useSearchParams();
  const today = new Date();
  const day = isoDay(today);
  const [span, setSpan] = useState<PeriodId>("year");
  const [chosen, setChosen] = useState<Range>({ from: day, to: day });
  const active = TABS.find((tab) => tab.id === params.get("report"))?.id ?? "overview";
  const range = span === "dates" ? chosen : periodRange(span, [], day);
  const rangeOk = Boolean(range.from && range.to && range.from <= range.to && Number(range.to.slice(0, 4)) - Number(range.from.slice(0, 4)) <= 10 && range.from >= "2000");
  const words = span === "dates" ? "in these dates" : (PERIODS.find((item) => item.id === span)?.label ?? "").toLowerCase();

  const rows: ReportInvoice[] | undefined = invoices.data;
  let view: View | null = null;
  if (rows && active === "owing") view = owingView(rows, today, pro);
  else if (rows && !rangeOk) view = { body: <div className={CARD}><EmptyState icon={FileText} title="Check the dates"><p>The first date should come before the last one, and no more than ten years apart.</p></EmptyState></div>, sheet: null };
  else if (rows && active === "vat") view = vatView(rows, range, today, words);
  else if (rows && active === "nrs") {
    const sent = sentReport(rows, range);
    view = { body: <SentList key={`${range.from}${range.to}`} invoices={sent} />, sheet: { head: ["Invoice", "Customer", "Date", "Answer", "NRS reference", "Currency", "Total"], rows: sent.map((invoice) => [invoice.number, invoice.customer_name, invoice.issue_date, invoiceStage(invoice).label, invoice.irn ?? "", invoice.currency, Number(invoice.total)]) } };
  } else if (rows) view = overviewView(rows, range, today, words);

  const label = TABS.find((tab) => tab.id === active)!.label;
  const when = active === "owing" ? `As at ${dayWords(day)}` : rangeOk ? rangeWords(range) : "";
  const download = () => view?.sheet && downloadCsv(generateCsv(view.sheet.head, view.sheet.rows), `${label} ${active === "owing" ? day : `${range.from} to ${range.to}`}.csv`);
  const testing = company.data?.nrs_environment === "sandbox" && active !== "owing";
  const retry = () => void invoices.refetch();
  const more: { to: string; icon: LucideIcon; hue: Hue; title: string; line: string; pro: boolean }[] = [
    ...(roles.some((role) => ["company_admin", "finance_officer", "staff_user"].includes(role)) ? [{ to: "/app/crm/reports", icon: BarChart3, hue: "violet" as const, title: "Sales reports", line: "Leads, deals and how your team is doing", pro: locked }] : []),
    ...(canAccessAccounting(roles) && (accountingOn || locked) ? [{ to: "/app/accounting/reports", icon: PieChart, hue: "green" as const, title: "Financial reports", line: "Profit and loss, balance sheet", pro: locked }] : []),
    { to: "/app/audit-logs", icon: ScrollText, hue: "cyan", title: "Audit Logs", line: "Who changed what, and when", pro: false },
  ];

  return (
    <div>
      <PageHeader title="Reports" />
      <div className="space-y-4 px-4 pb-6 pt-3 md:px-8">
        <div className="no-print flex flex-wrap items-center justify-between gap-x-2 gap-y-3">
          <div role="tablist" aria-label="Reports" className="flex max-w-full gap-1 overflow-x-auto">
            {TABS.map((tab) => <button key={tab.id} type="button" role="tab" aria-selected={tab.id === active} onClick={() => setParams(tab.id === "overview" ? {} : { report: tab.id })} className={cn("h-9 shrink-0 rounded-lg px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring", tab.id === active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-card hover:text-foreground")}>{tab.label}</button>)}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {active !== "owing" && <Select value={span} onValueChange={(next) => { const picked = PERIODS.find((item) => item.id === next)?.id; if (!picked) return; if (picked === "dates" && span !== "dates") setChosen(range); setSpan(picked); }}><SelectTrigger aria-label="Dates" className="h-9 w-36 bg-card"><SelectValue /></SelectTrigger><SelectContent>{PERIODS.map((item) => <SelectItem key={item.id} value={item.id}>{item.label}</SelectItem>)}</SelectContent></Select>}
            <Button variant="outline" size="sm" className="h-9 gap-1.5" disabled={!view?.sheet} onClick={() => window.print()}><Printer className="h-4 w-4" />Print</Button>
            <Button variant="outline" size="sm" className="h-9 gap-1.5" disabled={!view?.sheet} onClick={download}><Download className="h-4 w-4" />Download</Button>
          </div>
        </div>
        {span === "dates" && active !== "owing" && (
          <div className="no-print flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted-foreground">
            <label className="flex items-center gap-2">From<Input type="date" value={chosen.from} onChange={(event) => setChosen({ ...chosen, from: event.target.value })} className="h-9 w-40 bg-card text-foreground" /></label>
            <label className="flex items-center gap-2">to<Input type="date" value={chosen.to} onChange={(event) => setChosen({ ...chosen, to: event.target.value })} className="h-9 w-40 bg-card text-foreground" /></label>
          </div>
        )}
        <div className="print-only"><h1 className="text-xl font-bold">{company.data?.name}</h1><p className="text-lg">{label}</p><p>{when}</p></div>
        {invoices.isError && rows && <RefreshFailedNotice subject="your invoices" onRetry={retry} retrying={invoices.isFetching} className="no-print" />}
        {view ? <>
          {testing && <Note icon={FlaskConical}>Your NRS connection is on Testing, so these figures include test invoices. They are not real tax records.</Note>}
          <div key={active} className="space-y-4">{view.body}</div>
          {active === "overview" && <nav aria-label="More reports" className="no-print grid gap-4 md:grid-cols-3">{more.map((item) => (
            <Link key={item.to} to={item.to} className={cn(CARD, "flex items-center gap-3 p-4 text-sm transition-colors hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")}>
              <IconTile icon={item.icon} hue={item.hue} /><span className="min-w-0 flex-1"><span className="flex items-center gap-2 font-semibold">{item.title}{item.pro && <ProTag />}</span><span className="block text-muted-foreground">{item.line}</span></span><ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
            </Link>
          ))}</nav>}
        </> : <div className={CARD}>{invoices.isError ? <LoadError subject="your reports" onRetry={retry} retrying={invoices.isFetching} /> : <PageLoading words="Loading reports…" />}</div>}
      </div>
    </div>
  );
}
