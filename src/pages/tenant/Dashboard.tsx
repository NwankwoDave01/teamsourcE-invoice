import { CalendarClock, ChevronRight, Plus, Receipt, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { PageHeader } from "@/components/shared/PageHeader";
import { InvoiceStagePill } from "@/components/shared/StatePill";
import { LoadError, RefreshFailedNotice } from "@/components/shared/LoadError";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { usePlan } from "@/hooks/usePlan";
import { useAccountingSwitch } from "@/hooks/useAccountingSwitch";
import { AccountingSnapshot } from "@/components/accounting/AccountingSnapshot";
import { MoneyPanel } from "@/components/home/MoneyPanel";
import { NeedsYou } from "@/components/home/NeedsYou";
import { NrsMonthCard } from "@/components/home/NrsMonthCard";
import { ProFigures } from "@/components/home/ProFigures";
import { buildTasks } from "@/components/home/tasks";
import { useAuth } from "@/contexts/AuthContext";
import { useIsMobile } from "@/hooks/use-mobile";
import { canAccessAccounting } from "@/hooks/useAccountingReports";
import { useCustomers, useInvoices } from "@/hooks/useCompanyData";
import { formatCurrency, formatDate } from "@/lib/format";
import { customersMissingDetails, daysLate, dueNextInvoices, overdueInvoices, stillToPay } from "@/lib/homeFigures";
import { cn } from "@/lib/utils";

type Invoice = NonNullable<ReturnType<typeof useInvoices>["data"]>[number];

const DUE_LIST_LIMIT = 4;

function greeting() {
  const hour = new Date().getHours();
  return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
}

function firstName(name?: string | null) {
  const first = name?.trim().split(/\s+/)[0];
  return first ? `, ${first}` : "";
}

export default function Dashboard() {
  const { data, isLoading, isError, isFetching, refetch } = useInvoices();
  const { roles, user } = useAuth();
  const { pro } = usePlan();
  const { on: accountingOn } = useAccountingSwitch();
  const showAccounting = pro && canAccessAccounting(roles) && accountingOn;
  const loadFailed = isError && !data;
  const retry = () => void refetch();

  return (
    <div>
      <PageHeader
        title="Home"
        description={`${greeting()}${firstName(user?.display_name)}. ${new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}`}
        actions={(
          <Button asChild size="sm" className="gap-1.5">
            <Link to="/app/invoices/new"><Plus className="h-4 w-4" />New invoice</Link>
          </Button>
        )}
      />

      <div className="space-y-6 p-6">
        {loadFailed ? (
          <>
            <Card className="shadow-elegant-sm">
              <LoadError subject="your invoices" onRetry={retry} retrying={isFetching} />
            </Card>
            {showAccounting && <AccountingSnapshot />}
          </>
        ) : isLoading ? (
          <>
            <DashboardSkeleton />
            {showAccounting && <AccountingSnapshot />}
          </>
        ) : (
          <>
            {isError && <RefreshFailedNotice subject="your invoices" onRetry={retry} retrying={isFetching} />}
            <InvoiceDashboard invoices={data ?? []} showAccounting={showAccounting} />
          </>
        )}
      </div>
    </div>
  );
}

function InvoiceDashboard({ invoices, showAccounting }: { invoices: Invoice[]; showAccounting: boolean }) {
  const isMobile = useIsMobile();
  const { data: customers } = useCustomers();
  const today = new Date();
  const recent = invoices.slice(0, 6);
  const overdue = overdueInvoices(invoices, today);
  const dueNext = dueNextInvoices(invoices, today);
  const tasks = buildTasks(invoices, customersMissingDetails(customers ?? []), today);

  return (
    <>
      <MoneyPanel invoices={invoices} today={today} />
      <ProFigures accountingOn={showAccounting} />

      {/* Two columns on a wide screen; on a phone the four cards follow one another in reading order. */}
      <section className="flex flex-col gap-6 xl:grid xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] xl:items-start">
        <div className="contents xl:block xl:space-y-6">
          <NeedsYou tasks={tasks} hasInvoices={invoices.length > 0} />
          {showAccounting && <div className="order-3"><AccountingSnapshot /></div>}
        </div>
        <div className="contents xl:block xl:space-y-6">
          <div className="order-1"><NrsMonthCard invoices={invoices} today={today} /></div>
          <Card className="panel-in order-2 min-w-0 p-4 sm:p-6" style={{ animationDelay: "240ms" }}>
            <h2 className="mb-4 text-base font-semibold">Payments to expect</h2>
            {overdue.length + dueNext.length === 0 ? (
              <EmptyState icon={CalendarClock} title="No payments to wait for" description="Signed invoices that are not fully paid appear here by due date." />
            ) : (
              <div className="space-y-6">
                {overdue.length > 0 && (
                  <DueList
                    title="Overdue"
                    invoices={overdue}
                    today={today}
                    more={overdue.length > DUE_LIST_LIMIT && <MoreLink to="/app/invoices?due=overdue">View all {overdue.length} overdue</MoreLink>}
                  />
                )}
                {dueNext.length > 0 && <DueList title="Due next" invoices={dueNext} today={today} />}
              </div>
            )}
          </Card>
        </div>
      </section>

      <Card style={{ animationDelay: "300ms" }} className="panel-in overflow-hidden" role="region" aria-labelledby="recent-invoices">
        <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-4 sm:px-6">
          <h2 id="recent-invoices" className="text-base font-semibold">Latest invoices</h2>
          <Button variant="outline" size="sm" asChild><Link to="/app/invoices">View all</Link></Button>
        </div>
        {recent.length === 0 ? (
          <EmptyState icon={Receipt} title="No invoices created yet" description="Your latest invoices will be listed here." />
        ) : isMobile ? (
          <ul className="divide-y divide-border">
            {recent.map((invoice) => (
              <li key={invoice.id}>
                <Link to={`/app/invoices/${invoice.id}`} className="block px-4 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                  <span className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 truncate text-sm font-medium">{invoice.customer_name}</span>
                    <span className="shrink-0 text-sm font-semibold tabular-nums">{formatCurrency(invoice.total, invoice.currency, 0)}</span>
                  </span>
                  <span className="mt-1 flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
                    <span>{invoice.number}</span>
                    <InvoiceStagePill invoice={invoice} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
                <tr><th scope="col" className="px-5 py-3 text-left font-medium">Invoice</th><th scope="col" className="px-5 py-3 text-left font-medium">Customer</th><th scope="col" className="px-5 py-3 text-left font-medium">Issued</th><th scope="col" className="px-5 py-3 text-left font-medium">Due</th><th scope="col" className="px-5 py-3 text-left font-medium">Status</th><th scope="col" className="px-5 py-3 text-right font-medium">Amount</th><th scope="col" className="w-10 px-5 py-3" /></tr>
              </thead>
              <tbody>
                {recent.map((invoice) => (
                  <tr key={invoice.id} className="group border-b border-border last:border-0 transition-colors hover:bg-muted/30">
                    <td className="px-5 py-3.5"><Link to={`/app/invoices/${invoice.id}`} className="font-medium text-foreground hover:text-primary focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{invoice.number}</Link></td>
                    <td className="max-w-52 truncate px-5 py-3.5 font-medium text-foreground">{invoice.customer_name}</td>
                    <td className="whitespace-nowrap px-5 py-3.5 tabular-nums text-muted-foreground">{formatDate(invoice.issue_date)}</td>
                    <td className="whitespace-nowrap px-5 py-3.5 tabular-nums text-muted-foreground">{formatDate(invoice.due_date)}</td>
                    <td className="px-5 py-3.5"><InvoiceStagePill invoice={invoice} /></td>
                    <td className="whitespace-nowrap px-5 py-3.5 text-right font-semibold tabular-nums text-foreground">{formatCurrency(invoice.total, invoice.currency, 0)}</td>
                    <td className="px-5 py-3.5 text-right"><Link to={`/app/invoices/${invoice.id}`} aria-label={`View invoice ${invoice.number}`} className="inline-flex rounded-sm text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><ChevronRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" /></Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}

function DueList({ title, invoices, today, more }: { title: string; invoices: Invoice[]; today: Date; more?: ReactNode }) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-sm font-semibold text-muted-foreground">{title}</h3>
        {more}
      </div>
      <ul className="mt-1 divide-y divide-border">
        {invoices.slice(0, DUE_LIST_LIMIT).map((invoice) => <li key={invoice.id}><DueInvoice invoice={invoice} today={today} /></li>)}
      </ul>
    </div>
  );
}

function DueInvoice({ invoice, today }: { invoice: Invoice; today: Date }) {
  const days = -daysLate(invoice, today);
  return (
    <Link to={`/app/invoices/${invoice.id}`} className="-mx-2 flex min-h-14 items-center gap-3 rounded-md px-2 py-2 transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{invoice.customer_name}</span>
        <span className="block truncate text-sm text-muted-foreground">{invoice.number}</span>
      </span>
      <span className="shrink-0 text-right">
        <span className="block text-sm font-semibold tabular-nums">{formatCurrency(stillToPay(invoice), invoice.currency, 0)}</span>
        <span className={cn("block text-sm", days < 0 ? "font-medium text-destructive" : "text-muted-foreground")} title={formatDate(invoice.due_date)}>
          {days < 0 ? `${-days} ${days === -1 ? "day" : "days"} late` : days === 0 ? "Due today" : `Due in ${days} ${days === 1 ? "day" : "days"}`}
        </span>
      </span>
    </Link>
  );
}

function MoreLink({ to, children }: { to: string; children: ReactNode }) {
  return <Link to={to} className="text-sm font-medium text-primary hover:underline">{children}</Link>;
}

function DashboardSkeleton() {
  return (
    <div role="status" aria-label="Loading your invoices" className="space-y-6">
      <Skeleton className="h-72 rounded-2xl" />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <Skeleton className="h-80 rounded-2xl" />
        <Skeleton className="h-80 rounded-2xl" />
      </div>
    </div>
  );
}

function EmptyState({ icon: Icon, iconClass, title, description, action }: { icon: LucideIcon; iconClass?: string; title: string; description: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-10 text-center">
      <Icon className={cn("h-6 w-6 text-muted-foreground", iconClass)} aria-hidden />
      <p className="text-sm font-semibold">{title}</p>
      <p className="max-w-xs text-sm text-muted-foreground">{description}</p>
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}
