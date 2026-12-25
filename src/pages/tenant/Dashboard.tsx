import {
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  ChevronRight,
  CircleX,
  Clock3,
  FileText,
  Plus,
  Receipt,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { PageHeader } from "@/components/shared/PageHeader";
import { LoadError, RefreshFailedNotice } from "@/components/shared/LoadError";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { AccountingSnapshot } from "@/components/accounting/AccountingSnapshot";
import { useAuth } from "@/contexts/AuthContext";
import { useIsMobile } from "@/hooks/use-mobile";
import { canAccessAccounting } from "@/hooks/useAccountingReports";
import { useInvoices, INVOICE_STATUSES, type DBInvoiceStatus } from "@/hooks/useCompanyData";
import { formatDate, formatNGN } from "@/lib/format";
import { DUE_STATUSES, isOverdueInvoice, startOfDay } from "@/lib/invoiceFilters";
import { cn } from "@/lib/utils";

type Invoice = NonNullable<ReturnType<typeof useInvoices>["data"]>[number];

const activeWorkflowStatuses: DBInvoiceStatus[] = ["Submitted", "Validated", "Signed", "Approved", "Ready"];
const DUE_LIST_LIMIT = 4;

export default function Dashboard() {
  const { data, isLoading, isError, isFetching, refetch } = useInvoices();
  const { roles } = useAuth();
  const showAccounting = canAccessAccounting(roles);
  const loadFailed = isError && !data;
  const retry = () => void refetch();

  return (
    <div>
      <PageHeader
        title="Dashboard"
        description="What needs you today, and where your invoices stand."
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
  const today = new Date();
  const countBy = (status: DBInvoiceStatus) => invoices.filter((invoice) => invoice.status === status).length;
  const rejected = countBy("Rejected");
  const drafts = countBy("Draft");
  const awaitingUpdate = countBy("Submitted");
  const confirmedValue = invoices
    .filter((invoice) => invoice.status === "Confirmed")
    .reduce((sum, invoice) => sum + Number(invoice.total), 0);
  const activeValue = invoices
    .filter((invoice) => activeWorkflowStatuses.includes(invoice.status))
    .reduce((sum, invoice) => sum + Number(invoice.total), 0);
  const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
  const monthCount = invoices.filter((invoice) => new Date(invoice.issue_date) >= monthStart).length;
  const recent = invoices.slice(0, 6);

  const byDueDate = invoices
    .filter((invoice) => DUE_STATUSES.includes(invoice.status))
    .sort((a, b) => +new Date(a.due_date) - +new Date(b.due_date));
  const overdue = byDueDate.filter((invoice) => isOverdueInvoice(invoice, today));
  const dueNext = byDueDate.filter((invoice) => !isOverdueInvoice(invoice, today));
  const oldestDays = overdue.length ? Math.abs(daysUntil(overdue[0].due_date, today)) : 0;

  const actions: ActionItemProps[] = [
    { to: "/app/invoices?due=overdue", label: "Overdue invoices", detail: `Oldest is ${oldestDays} ${oldestDays === 1 ? "day" : "days"} past due`, action: "Review", count: overdue.length, tone: "warning", icon: CalendarClock },
    { to: "/app/invoices?status=Rejected", label: "Rejected invoices", detail: "Find out why and resolve them", action: "Resolve", count: rejected, tone: "destructive", icon: CircleX },
    { to: "/app/invoices?status=Submitted", label: "Awaiting status update", detail: "Submitted, with no later status yet", action: "Check", count: awaitingUpdate, tone: "info", icon: Clock3 },
    { to: "/app/invoices?status=Draft", label: "Draft invoices", detail: "Finish preparing these", action: "Finish", count: drafts, tone: "neutral", icon: FileText },
  ];
  const openActions = actions.filter((item) => item.count > 0);

  return (
    <>
      <Card className="overflow-hidden shadow-elegant-sm" role="region" aria-labelledby="needs-attention">
        <h2 id="needs-attention" className="px-4 pb-3 pt-4 text-base font-semibold sm:px-6 sm:pt-5">Needs attention</h2>
        {openActions.length > 0 ? (
          <ul className="divide-y divide-border border-t border-border">
            {openActions.map((item) => <li key={item.label}><ActionItem {...item} /></li>)}
          </ul>
        ) : invoices.length > 0 ? (
          <EmptyState icon={CheckCircle2} iconClass="text-success" title="You’re all caught up" description="No invoices need attention right now." />
        ) : (
          <EmptyState icon={Receipt} title="No invoices yet" description="Anything that needs your attention will appear here once you create an invoice." action={<Button asChild size="sm"><Link to="/app/invoices/new">Create your first invoice</Link></Button>} />
        )}
      </Card>

      <section aria-labelledby="invoice-overview">
        <h2 id="invoice-overview" className="sr-only">Invoice overview</h2>
        <Card className="overflow-hidden shadow-elegant-sm">
          {/* The 1px gaps over a border-coloured grid draw the dividers at every column count. */}
          <dl className="grid grid-cols-2 gap-px bg-border xl:grid-cols-4">
            <Figure label="Confirmed invoice value" value={formatNGN(confirmedValue)} hint="Confirmed status" />
            <Figure label="Value in active workflow" value={formatNGN(activeValue)} hint="Approved to signed" />
            <Figure label="Invoices this month" value={String(monthCount)} hint="By issue date" />
            <Figure label="Rejected invoices" value={String(rejected)} hint="Requires review" />
          </dl>
        </Card>
      </section>

      <section className={cn("grid grid-cols-1 items-start gap-6", (showAccounting || invoices.length > 0) && "xl:grid-cols-2")}>
        <Card className="min-w-0 p-4 shadow-elegant-sm sm:p-6">
          <h2 className="mb-4 text-base font-semibold">Due dates</h2>
          {byDueDate.length === 0 ? (
            <EmptyState icon={CalendarClock} title="No invoices due" description="Approved and submitted invoices appear here by due date." />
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
        {(showAccounting || invoices.length > 0) && (
          <div className="min-w-0 space-y-6">
            {showAccounting && <AccountingSnapshot />}
            {invoices.length > 0 && <InvoiceWorkflow invoices={invoices} compact={showAccounting} />}
          </div>
        )}
      </section>

      <Card className="overflow-hidden shadow-elegant-sm" role="region" aria-labelledby="recent-invoices">
        <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-4 sm:px-6">
          <h2 id="recent-invoices" className="text-base font-semibold">Recent invoices</h2>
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
                    <span className="shrink-0 text-sm font-semibold tabular-nums">{formatNGN(invoice.total)}</span>
                  </span>
                  <span className="mt-1 flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
                    <span>{invoice.number}</span>
                    <InvoiceStatusPill status={invoice.status} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="border-b border-border bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
                <tr><th scope="col" className="px-5 py-3 text-left font-medium">Invoice</th><th scope="col" className="px-5 py-3 text-left font-medium">Customer</th><th scope="col" className="px-5 py-3 text-left font-medium">Issued</th><th scope="col" className="px-5 py-3 text-left font-medium">Due</th><th scope="col" className="px-5 py-3 text-left font-medium">Status</th><th scope="col" className="px-5 py-3 text-right font-medium">Amount</th><th scope="col" className="w-10 px-5 py-3" /></tr>
              </thead>
              <tbody>
                {recent.map((invoice) => (
                  <tr key={invoice.id} className="group border-b border-border last:border-0 transition-colors hover:bg-muted/30">
                    <td className="px-5 py-3.5"><Link to={`/app/invoices/${invoice.id}`} className="font-medium text-foreground hover:text-primary focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{invoice.number}</Link>{invoice.irn && <p className="mt-0.5 max-w-40 truncate font-mono text-xs text-muted-foreground">{invoice.irn}</p>}</td>
                    <td className="max-w-52 truncate px-5 py-3.5 font-medium text-foreground">{invoice.customer_name}</td>
                    <td className="whitespace-nowrap px-5 py-3.5 tabular-nums text-muted-foreground">{invoice.issue_date}</td>
                    <td className="whitespace-nowrap px-5 py-3.5 tabular-nums text-muted-foreground">{invoice.due_date}</td>
                    <td className="px-5 py-3.5"><InvoiceStatusPill status={invoice.status} /></td>
                    <td className="whitespace-nowrap px-5 py-3.5 text-right font-semibold tabular-nums text-foreground">{formatNGN(invoice.total)}</td>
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

function daysUntil(date: string, today: Date) {
  return Math.round((startOfDay(new Date(date)).getTime() - startOfDay(today).getTime()) / 86_400_000);
}

interface ActionItemProps {
  to: string;
  label: string;
  detail: string;
  action: string;
  count: number;
  tone: "destructive" | "warning" | "info" | "neutral";
  icon: LucideIcon;
}

function ActionItem({ to, label, detail, action, count, tone, icon: Icon }: ActionItemProps) {
  const toneClasses = {
    destructive: "text-destructive bg-destructive/10",
    warning: "text-warning-foreground bg-warning/25 dark:text-warning",
    info: "text-info bg-info/10",
    neutral: "text-muted-foreground bg-muted",
  };
  return (
    <Link to={to} className="group flex min-h-16 items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:gap-4 sm:px-6">
      <span className={cn("inline-flex size-9 shrink-0 items-center justify-center rounded-md", toneClasses[tone])}><Icon className="h-5 w-5" aria-hidden /></span>
      <span className="w-9 shrink-0 text-right text-xl font-semibold tabular-nums">{count}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{label}</span>
        <span className="block text-sm text-muted-foreground">{detail}</span>
      </span>
      <span className="hidden text-sm font-medium text-primary sm:inline">{action}</span>
      <ArrowRight className="h-4 w-4 shrink-0 text-primary transition-transform group-hover:translate-x-0.5" aria-hidden />
    </Link>
  );
}

function Figure({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="min-w-0 bg-card p-4 sm:px-6 sm:py-5">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="mt-1 break-words text-lg font-semibold tabular-nums text-foreground sm:text-2xl">{value}</dd>
      <dd className="mt-0.5 text-xs text-muted-foreground">{hint}</dd>
    </div>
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
  const days = daysUntil(invoice.due_date, today);
  return (
    <Link to={`/app/invoices/${invoice.id}`} className="-mx-2 flex min-h-14 items-center gap-3 rounded-md px-2 py-2 transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{invoice.customer_name}</span>
        <span className="block truncate text-sm text-muted-foreground">{invoice.number}</span>
      </span>
      <span className="shrink-0 text-right">
        <span className="block text-sm font-semibold tabular-nums">{formatNGN(invoice.total)}</span>
        <span className={cn("block text-sm", days < 0 ? "font-medium text-destructive" : "text-muted-foreground")} title={formatDate(invoice.due_date)}>
          {days < 0 ? `${Math.abs(days)}d overdue` : days === 0 ? "Due today" : `Due in ${days}d`}
        </span>
      </span>
    </Link>
  );
}

function InvoiceWorkflow({ invoices, compact }: { invoices: Invoice[]; compact: boolean }) {
  const rows = INVOICE_STATUSES.map((status) => ({ status, count: invoices.filter((invoice) => invoice.status === status).length }));
  const largest = Math.max(...rows.map((row) => row.count), 1);
  return (
    <Card className="p-4 shadow-elegant-sm sm:p-6" role="region" aria-labelledby="invoice-workflow">
      <h2 id="invoice-workflow" className="text-base font-semibold">Invoice workflow</h2>
      <p className="mt-1 text-sm text-muted-foreground">{invoices.length} {invoices.length === 1 ? "invoice" : "invoices"} by status</p>
      <ul className={cn("mt-3 grid gap-x-8 sm:grid-cols-2", !compact && "xl:grid-cols-1")}>
        {rows.map(({ status, count }) => (
          <li key={status}>
            <Link
              to={`/app/invoices?status=${encodeURIComponent(status)}`}
              aria-label={`${status}: ${count} ${count === 1 ? "invoice" : "invoices"}`}
              className="-mx-2 flex min-h-11 items-center gap-3 rounded-md px-2 text-sm transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="w-20 shrink-0">{status}</span>
              <span className="h-2 min-w-0 flex-1" aria-hidden>
                {count > 0 && <span className="block h-full rounded-r-sm bg-primary" style={{ width: `${(count / largest) * 100}%` }} />}
              </span>
              <span className="w-8 shrink-0 text-right font-medium tabular-nums">{count}</span>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function InvoiceStatusPill({ status }: { status: DBInvoiceStatus }) {
  return <span className="inline-flex whitespace-nowrap rounded-md border border-border bg-muted/50 px-2 py-0.5 text-xs font-medium text-foreground">{status}</span>;
}

function MoreLink({ to, children }: { to: string; children: ReactNode }) {
  return <Link to={to} className="text-sm font-medium text-primary hover:underline">{children}</Link>;
}

function DashboardSkeleton() {
  return (
    <div role="status" aria-label="Loading your invoices" className="space-y-6">
      <Skeleton className="h-72" />
      <Skeleton className="h-44 xl:h-28" />
      <Skeleton className="h-64" />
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
