import { useMemo, useState, type ReactNode } from "react";
import { startOfMonth, startOfQuarter, startOfYear, subDays } from "date-fns";
import { ArrowDownRight, ArrowRight, ArrowUpRight, Check, Plus } from "lucide-react";
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Link } from "react-router-dom";
import { CrmApprovalPanel } from "@/components/crm/CrmApprovalPanel";
import { CrmNavigation } from "@/components/crm/CrmNavigation";
import { LoadError, RefreshFailedNotice } from "@/components/shared/LoadError";
import { PageHeader } from "@/components/shared/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/contexts/AuthContext";
import { useCrmDashboardSummary } from "@/hooks/useCrmEnterprise";
import { useCrmDashboardMetrics } from "@/hooks/useCrmMetrics";
import { useMyCrmActivities } from "@/hooks/useCrmNextActivity";
import { useMarkActivityDone } from "@/hooks/useMarkActivityDone";
import type { CrmActivitySearchRow } from "@/integrations/supabase/appSchema";
import { activityDateLabel } from "@/lib/crm/activityMarker";
import { formatNGN } from "@/lib/format";
import { cn } from "@/lib/utils";

type RangePreset = "this_month" | "last_30_days" | "this_quarter" | "this_year";

function computeDateRange(preset: RangePreset): { from: string; to: string; label: string } {
  const now = new Date();
  if (preset === "last_30_days") {
    return { from: subDays(now, 30).toISOString(), to: now.toISOString(), label: "Last 30 days" };
  }
  if (preset === "this_quarter") {
    return { from: startOfQuarter(now).toISOString(), to: now.toISOString(), label: "This quarter" };
  }
  if (preset === "this_year") {
    return { from: startOfYear(now).toISOString(), to: now.toISOString(), label: "This year" };
  }
  return { from: startOfMonth(now).toISOString(), to: now.toISOString(), label: "This month" };
}

function deltaInfo(current: number, previous: number) {
  if (previous <= 0 && current <= 0) return { label: "0%", positive: true, neutral: true };
  if (previous <= 0) return { label: "+100%", positive: true, neutral: false };
  const pct = Math.round(((current - previous) / previous) * 100);
  return { label: `${pct > 0 ? "+" : ""}${pct}%`, positive: pct >= 0, neutral: pct === 0 };
}

type Delta = ReturnType<typeof deltaInfo>;

function Figure({ label, value, note, delta, to, loading }: { label: string; value: string; note: string; delta?: Delta | null; to: string; loading: boolean }) {
  return (
    <Link to={to} className="block rounded-lg border bg-card p-4 transition-colors hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <p className="text-sm text-muted-foreground">{label}</p>
      {loading ? <Skeleton className="mt-2 h-7 w-24" /> : <p className="mt-1 break-words text-xl font-semibold tabular-nums">{value}</p>}
      <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
        {loading ? "Loading…" : note}
        {!loading && delta && !delta.neutral && (
          <span className={cn("inline-flex items-center gap-0.5 font-medium", delta.positive ? "text-success" : "text-destructive")}>
            {delta.positive ? <ArrowUpRight aria-hidden="true" className="h-3.5 w-3.5" /> : <ArrowDownRight aria-hidden="true" className="h-3.5 w-3.5" />}
            {delta.label}<span className="font-normal text-muted-foreground"> vs previous period</span>
          </span>
        )}
      </p>
    </Link>
  );
}

function activityTarget(activity: CrmActivitySearchRow) {
  if (activity.deal_id) return { to: `/app/crm/deals/${activity.deal_id}`, name: activity.deal_title ?? "Deal" };
  if (activity.lead_id) return { to: `/app/crm/leads/${activity.lead_id}`, name: activity.lead_business_name ?? activity.lead_name ?? "Lead" };
  if (activity.contact_id) return { to: `/app/crm/contacts/${activity.contact_id}`, name: activity.contact_name ?? "Contact" };
  if (activity.customer_id) return { to: `/app/crm/accounts/${activity.customer_id}`, name: activity.customer_name ?? "Account" };
  return null;
}

function MyActivities() {
  const query = useMyCrmActivities();
  const { markDone, isSaving } = useMarkActivityDone();
  const now = new Date();
  let content: ReactNode;
  if (query.isLoading) content = <Skeleton className="h-36 w-full" />;
  else if (query.isError && !query.data) content = <LoadError className="py-6" subject="your activities" onRetry={() => void query.refetch()} retrying={query.isFetching} />;
  else if (!query.data?.length) content = <p className="py-6 text-center text-sm text-muted-foreground">Nothing due. Plan a call, meeting or task to keep things moving.</p>;
  else content = (
    <ul className="divide-y divide-border">
      {query.data.map((activity) => {
        const target = activityTarget(activity);
        const overdue = Boolean(activity.due_at && new Date(activity.due_at) < now);
        return (
          <li key={activity.id} className="flex items-center justify-between gap-3 py-2.5">
            <div className="min-w-0">
              <div className="break-words text-sm font-medium">{activity.subject} <Badge variant="outline" className="ml-1 px-1.5 py-0 text-[10px]">{activity.activity_type}</Badge></div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                <span className={overdue ? "font-medium text-destructive" : undefined}>{overdue && "Overdue · "}{activityDateLabel(activity.due_at)}</span>
                {target && <> · <Link className="text-primary hover:underline" to={target.to}>{target.name}</Link></>}
              </p>
            </div>
            <Button type="button" size="sm" variant="outline" className="shrink-0" disabled={isSaving} aria-label={`Mark done: ${activity.subject}`} onClick={() => markDone(activity.id)}><Check className="mr-1 h-3.5 w-3.5" />Mark done</Button>
          </li>
        );
      })}
    </ul>
  );
  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0 pb-2">
        <div className="space-y-1"><CardTitle className="text-base">My activities</CardTitle><CardDescription>Your next calls, meetings and tasks, soonest first.</CardDescription></div>
        <Button asChild variant="ghost" size="sm"><Link to="/app/crm/activities">View all <ArrowRight className="ml-1 h-4 w-4" /></Link></Button>
      </CardHeader>
      <CardContent>{content}</CardContent>
    </Card>
  );
}

export default function CrmDashboard() {
  const { user } = useAuth();
  const [rangePreset, setRangePreset] = useState<RangePreset>("this_month");
  const range = useMemo(() => computeDateRange(rangePreset), [rangePreset]);

  const summaryQuery = useCrmDashboardSummary({ from: range.from, to: range.to });
  const fallbackQuery = useCrmDashboardMetrics();

  const summary = summaryQuery.data?.data ?? null;
  const fallback = fallbackQuery.data;

  const loading = summaryQuery.isLoading || (!summary && fallbackQuery.isLoading);
  const figuresFailed = !loading && !summary && !fallback;
  const retryFigures = () => { void summaryQuery.refetch(); void fallbackQuery.refetch(); };
  const firstName = (user?.display_name || user?.email?.split("@")[0] || "there").split(" ")[0];

  const leadDelta = summary ? deltaInfo(summary.kpis.new_leads, summary.kpis.prev_new_leads) : null;
  const openDelta = summary && summary.kpis.prev_open_deals_value !== null ? deltaInfo(summary.kpis.open_deals_value, summary.kpis.prev_open_deals_value) : null;
  const wonDelta = summary ? deltaInfo(summary.kpis.won_deals_value, summary.kpis.prev_won_deals_value) : null;

  const legacyStages = ["New", "Contacted", "Qualified", "Unqualified", "Converted"].map((stage) => ({
    stage_name: stage,
    deal_count: fallback?.statusCounts[stage] ?? 0,
    total_amount: 0,
  }));

  const chartStages = summary?.pipeline_stages?.length ? summary.pipeline_stages : legacyStages;
  const barValue = (item: { deal_count: number; total_amount: number }) => summary ? item.total_amount : item.deal_count;
  const largestStage = Math.max(1, ...chartStages.map(barValue));
  const trendData = summary?.deal_trend ?? [];

  return (
    <div>
      <PageHeader
        title={`Welcome, ${firstName}`}
        description="Your next steps and how sales are going."
        actions={
          <div className="flex items-center gap-2">
            <Select value={rangePreset} onValueChange={(v) => setRangePreset(v as RangePreset)}>
              <SelectTrigger className="h-9 w-[150px]" aria-label="Dashboard date range">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="this_month">This month</SelectItem>
                <SelectItem value="last_30_days">Last 30 days</SelectItem>
                <SelectItem value="this_quarter">This quarter</SelectItem>
                <SelectItem value="this_year">This year</SelectItem>
              </SelectContent>
            </Select>
            <Button asChild size="sm">
              <Link to="/app/crm/leads?create=1">
                <Plus className="mr-1.5 h-4 w-4" /> New lead
              </Link>
            </Button>
          </div>
        }
      />
      <CrmNavigation />
      <main className="flex flex-col gap-5 p-6">
        {summaryQuery.isError && !figuresFailed && !loading && <RefreshFailedNotice subject="some CRM figures" onRetry={retryFigures} retrying={summaryQuery.isFetching} />}
        <CrmApprovalPanel />

        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <MyActivities />
          {figuresFailed ? <Card><LoadError subject="CRM figures" onRetry={retryFigures} retrying={summaryQuery.isFetching || fallbackQuery.isFetching} /></Card> : (
            <section aria-label="CRM figures" className="grid gap-3 sm:grid-cols-2">
              <Figure loading={loading} to="/app/crm/leads" label={summary ? "New leads" : "Open leads"} value={String(summary ? summary.kpis.new_leads : fallback?.openLeadsCount ?? 0)} note={summary ? range.label : "All open leads"} delta={leadDelta} />
              {summary ? <>
                <Figure loading={loading} to="/app/crm/deals" label="Open deals" value={formatNGN(summary.kpis.open_deals_value)} note={`${summary.kpis.open_deals_count} ${summary.kpis.open_deals_count === 1 ? "deal" : "deals"}`} delta={openDelta} />
                <Figure loading={loading} to="/app/crm/deals" label="Won deals" value={formatNGN(summary.kpis.won_deals_value)} note={`${summary.kpis.won_deals_count} won`} delta={wonDelta} />
                <Figure loading={loading} to="/app/crm/activities" label="Team activities due" value={String(summary.kpis.activities_due)} note={`${summary.kpis.overdue_activities} overdue`} />
                <Figure loading={loading} to="/app/crm/contacts" label="Active contacts" value={String(summary.kpis.total_contacts)} note="People you deal with" />
                <Figure loading={loading} to="/app/crm/accounts" label="Accounts" value={String(summary.kpis.total_accounts)} note="Companies you sell to" />
              </> : <>
                <Figure loading={loading} to="/app/crm/leads" label="Converted leads" value={String(fallback?.convertedLeadsCount ?? 0)} note="Now customers" />
                <Figure loading={loading} to="/app/crm/leads" label="Follow-ups due" value={String(fallback?.dueFollowupsCount ?? 0)} note="Due now or overdue" />
              </>}
            </section>
          )}
        </div>

        <div className="grid items-start gap-5 xl:grid-cols-2">
          {!figuresFailed && (
            <Card>
              <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0 pb-3">
                <div className="space-y-1"><CardTitle className="text-base">{summary ? "Sales pipeline" : "Lead pipeline"}</CardTitle><CardDescription>{summary ? "Deals and their value at each stage." : "Leads at each status."}</CardDescription></div>
                <Button asChild variant="ghost" size="sm"><Link to={summary ? "/app/crm/deals" : "/app/crm/leads"}>Open <ArrowRight className="ml-1 h-4 w-4" /></Link></Button>
              </CardHeader>
              <CardContent>
                {loading ? <Skeleton className="h-40 w-full" /> : (
                  <ul className="space-y-3 text-sm">
                    {chartStages.map((stage, index) => (
                      <li key={`${stage.stage_name}-${index}`}>
                        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                          <span className="font-medium">{stage.stage_name}</span>
                          <span className="tabular-nums text-muted-foreground">{summary && <span className="font-medium text-foreground">{formatNGN(stage.total_amount)} · </span>}{stage.deal_count} {summary ? (stage.deal_count === 1 ? "deal" : "deals") : (stage.deal_count === 1 ? "lead" : "leads")}</span>
                        </div>
                        <div aria-hidden="true" className="mt-1.5 h-2 rounded-full bg-muted"><div className="h-2 rounded-full bg-primary" style={{ width: `${(barValue(stage) / largestStage) * 100}%` }} /></div>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          )}

          {(loading || summary) && (
            <Card>
              <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0 pb-2">
                <div className="space-y-1"><CardTitle className="text-base">Recent records</CardTitle><CardDescription>The latest leads, contacts, accounts and deals.</CardDescription></div>
              </CardHeader>
              <CardContent className="divide-y divide-border">
                {loading ? <Skeleton className="h-36 w-full" /> : !summary?.recent_records.length ? <p className="py-6 text-center text-sm text-muted-foreground">No records yet.</p>
                  : summary.recent_records.slice(0, 6).map((record) => (
                    <Link key={`${record.entity_type}-${record.entity_id}`} to={record.path} className="group flex items-center justify-between gap-3 py-2.5">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium group-hover:text-primary group-hover:underline">{record.title}</p>
                        {record.subtitle && <p className="truncate text-xs text-muted-foreground">{record.subtitle}</p>}
                      </div>
                      <div className="flex shrink-0 items-center gap-2 text-right">
                        {typeof record.value === "number" && <span className="text-xs font-medium tabular-nums">{formatNGN(record.value)}</span>}
                        <Badge variant="outline" className="text-[10px] capitalize">{record.entity_type}</Badge>
                      </div>
                    </Link>
                  ))}
              </CardContent>
            </Card>
          )}

          {trendData.length > 0 && (
            <Card className="xl:col-span-2">
              <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0 pb-2">
                <div className="space-y-1"><CardTitle className="text-base">Deal trend</CardTitle><CardDescription>{range.label} compared with the previous period.</CardDescription></div>
                <Button asChild variant="ghost" size="sm"><Link to="/app/crm/reports">Reports <ArrowRight className="ml-1 h-4 w-4" /></Link></Button>
              </CardHeader>
              <CardContent className="h-64 pt-2">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={trendData} margin={{ left: 8, right: 16 }}>
                    <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
                    <XAxis dataKey="bucket" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip formatter={(value: number) => formatNGN(value)} />
                    <Legend />
                    <Line type="monotone" dataKey="current_value" name="This period" stroke="hsl(var(--primary))" strokeWidth={2} dot={{ r: 4 }} />
                    <Line type="monotone" dataKey="previous_value" name="Previous period" stroke="hsl(var(--muted-foreground))" strokeWidth={2} strokeDasharray="4 4" dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
          )}
        </div>
      </main>
    </div>
  );
}
