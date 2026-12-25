import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { format, startOfMonth, startOfQuarter, startOfYear, subDays } from "date-fns";
import {
  ArrowRight,
  ArrowUpRight,
  ArrowDownRight,
  Building2,
  CalendarClock,
  CheckCircle2,
  Clock3,
  ContactRound,
  Plus,
  TrendingUp,
  UsersRound,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { PageHeader } from "@/components/shared/PageHeader";
import { CrmNavigation } from "@/components/crm/CrmNavigation";
import { CrmApprovalPanel } from "@/components/crm/CrmApprovalPanel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/contexts/AuthContext";
import { useCrmDashboardMetrics } from "@/hooks/useCrmMetrics";
import { useCrmDashboardSummary } from "@/hooks/useCrmEnterprise";
import { formatNGN } from "@/lib/format";

type RangePreset = "this_month" | "last_30_days" | "this_quarter" | "this_year";

function computeDateRange(preset: RangePreset): { from: string; to: string; label: string } {
  const now = new Date();
  if (preset === "last_30_days") {
    return { from: subDays(now, 30).toISOString(), to: now.toISOString(), label: "Last 30 Days" };
  }
  if (preset === "this_quarter") {
    return { from: startOfQuarter(now).toISOString(), to: now.toISOString(), label: "This Quarter" };
  }
  if (preset === "this_year") {
    return { from: startOfYear(now).toISOString(), to: now.toISOString(), label: "This Year" };
  }
  return { from: startOfMonth(now).toISOString(), to: now.toISOString(), label: "This Month" };
}

function deltaInfo(current: number, previous: number) {
  if (previous <= 0 && current <= 0) return { label: "0%", positive: true, neutral: true };
  if (previous <= 0) return { label: "+100%", positive: true, neutral: false };
  const pct = Math.round(((current - previous) / previous) * 100);
  return { label: `${pct > 0 ? "+" : ""}${pct}%`, positive: pct >= 0, neutral: pct === 0 };
}

const FUNNEL_COLORS = ["#2563eb", "#4f46e5", "#7c3aed", "#059669", "#dc2626", "#0891b2"];

export default function CrmDashboard() {
  const { user } = useAuth();
  const [rangePreset, setRangePreset] = useState<RangePreset>("this_month");
  const range = useMemo(() => computeDateRange(rangePreset), [rangePreset]);

  const summaryQuery = useCrmDashboardSummary({ from: range.from, to: range.to });
  const fallbackQuery = useCrmDashboardMetrics();

  const summary = summaryQuery.data?.data ?? null;
  const migrationPending = Boolean(summaryQuery.data?.migrationPending);
  const fallback = fallbackQuery.data;

  const loading = summaryQuery.isLoading && fallbackQuery.isLoading;
  const firstName = (user?.display_name || user?.email?.split("@")[0] || "there").split(" ")[0];

  const leadDelta = summary ? deltaInfo(summary.kpis.new_leads, summary.kpis.prev_new_leads) : null;
  const openDelta = summary && summary.kpis.prev_open_deals_value !== null ? deltaInfo(summary.kpis.open_deals_value, summary.kpis.prev_open_deals_value) : null;
  const wonDelta = summary ? deltaInfo(summary.kpis.won_deals_value, summary.kpis.prev_won_deals_value) : null;
  const actDelta = summary && summary.kpis.prev_activities_due !== null ? deltaInfo(summary.kpis.activities_due, summary.kpis.prev_activities_due) : null;

  const legacyStages = ["New", "Contacted", "Qualified", "Unqualified", "Converted"].map((stage) => ({
    stage_name: stage,
    deal_count: fallback?.statusCounts[stage] ?? 0,
    total_amount: 0,
  }));

  const chartStages = summary?.pipeline_stages?.length ? summary.pipeline_stages : legacyStages;
  const trendData = summary?.deal_trend ?? [];

  return (
    <div>
      <PageHeader
        title={`Welcome, ${firstName}`}
        description="Here's what's happening with your sales pipeline and customer activity."
        actions={
          <div className="flex items-center gap-2">
            <Select value={rangePreset} onValueChange={(v) => setRangePreset(v as RangePreset)}>
              <SelectTrigger className="h-9 w-[150px]" aria-label="Dashboard date range">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="this_month">This Month</SelectItem>
                <SelectItem value="last_30_days">Last 30 Days</SelectItem>
                <SelectItem value="this_quarter">This Quarter</SelectItem>
                <SelectItem value="this_year">This Year</SelectItem>
              </SelectContent>
            </Select>
            <Button asChild size="sm">
              <Link to="/app/crm/leads?create=1">
                <Plus className="mr-1.5 h-4 w-4" /> New Lead
              </Link>
            </Button>
          </div>
        }
      />
      <CrmNavigation />
      <main className="flex flex-col gap-6 p-6">
        {migrationPending && (
          <div className="rounded-md border border-amber-500/30 bg-amber-500/5 px-4 py-2.5 text-xs text-muted-foreground">
            Showing live summary metrics from existing CRM tables. Apply the Phase 6 CRM migration to unlock period trend deltas, deal pipeline funnel values, and recent records.
          </div>
        )}

        <CrmApprovalPanel />

        {/* Top 4 KPI cards */}
        <section aria-label="CRM KPI summary" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-xs font-medium uppercase tracking-wide text-muted-foreground">New Leads</CardTitle>
              <UsersRound className="h-4 w-4 text-primary" />
            </CardHeader>
            <CardContent>
              {loading ? <Skeleton className="h-8 w-20" /> : (
                <div className="flex items-baseline justify-between gap-2">
                  <p className="text-3xl font-bold tabular-nums">{summary ? summary.kpis.new_leads : fallback?.openLeadsCount ?? 0}</p>
                  {leadDelta && !leadDelta.neutral && (
                    <span className={`inline-flex items-center gap-0.5 text-xs font-semibold ${leadDelta.positive ? "text-emerald-600" : "text-destructive"}`}>
                      {leadDelta.positive ? <ArrowUpRight className="h-3.5 w-3.5" /> : <ArrowDownRight className="h-3.5 w-3.5" />}
                      {leadDelta.label}
                    </span>
                  )}
                </div>
              )}
              <p className="mt-1 text-xs text-muted-foreground">{summary ? range.label : "Open prospects"}</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Open Deals</CardTitle>
              <TrendingUp className="h-4 w-4 text-indigo-600" />
            </CardHeader>
            <CardContent>
              {loading ? <Skeleton className="h-8 w-28" /> : (
                <div className="flex items-baseline justify-between gap-2">
                  <p className="truncate text-2xl font-bold tabular-nums">{summary ? formatNGN(summary.kpis.open_deals_value) : "—"}</p>
                  {openDelta && !openDelta.neutral && (
                    <span className={`inline-flex items-center gap-0.5 text-xs font-semibold ${openDelta.positive ? "text-emerald-600" : "text-destructive"}`}>
                      {openDelta.positive ? <ArrowUpRight className="h-3.5 w-3.5" /> : <ArrowDownRight className="h-3.5 w-3.5" />}
                      {openDelta.label}
                    </span>
                  )}
                </div>
              )}
              <p className="mt-1 text-xs text-muted-foreground">
                {summary ? `${summary.kpis.open_deals_count} active opportunities` : "Pending Phase 6 migration"}
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Won Deals</CardTitle>
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            </CardHeader>
            <CardContent>
              {loading ? <Skeleton className="h-8 w-28" /> : (
                <div className="flex items-baseline justify-between gap-2">
                  <p className="truncate text-2xl font-bold tabular-nums">{summary ? formatNGN(summary.kpis.won_deals_value) : String(fallback?.convertedLeadsCount ?? 0)}</p>
                  {wonDelta && !wonDelta.neutral && (
                    <span className={`inline-flex items-center gap-0.5 text-xs font-semibold ${wonDelta.positive ? "text-emerald-600" : "text-destructive"}`}>
                      {wonDelta.positive ? <ArrowUpRight className="h-3.5 w-3.5" /> : <ArrowDownRight className="h-3.5 w-3.5" />}
                      {wonDelta.label}
                    </span>
                  )}
                </div>
              )}
              <p className="mt-1 text-xs text-muted-foreground">
                {summary ? `${summary.kpis.won_deals_count} closed won` : "Converted leads"}
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Activities Due</CardTitle>
              <CalendarClock className="h-4 w-4 text-amber-600" />
            </CardHeader>
            <CardContent>
              {loading ? <Skeleton className="h-8 w-20" /> : (
                <div className="flex items-baseline justify-between gap-2">
                  <p className="text-3xl font-bold tabular-nums">{summary ? summary.kpis.activities_due : fallback?.dueFollowupsCount ?? 0}</p>
                  {actDelta && !actDelta.neutral && (
                    <span className={`inline-flex items-center gap-0.5 text-xs font-semibold ${actDelta.positive ? "text-amber-600" : "text-emerald-600"}`}>
                      {actDelta.label}
                    </span>
                  )}
                </div>
              )}
              <p className="mt-1 text-xs text-muted-foreground">
                {summary ? `${summary.kpis.overdue_activities} overdue` : "Due now or overdue"}
              </p>
            </CardContent>
          </Card>
        </section>

        {/* Secondary strip: Contacts & Accounts */}
        {summary && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Link to="/app/crm/contacts" className="flex items-center justify-between rounded-lg border border-border bg-card px-4 py-3 transition-colors hover:bg-muted/40">
              <span className="flex items-center gap-2.5 text-sm font-medium">
                <ContactRound className="h-4 w-4 text-primary" /> Active Contacts
              </span>
              <span className="text-lg font-semibold tabular-nums">{summary.kpis.total_contacts}</span>
            </Link>
            <Link to="/app/crm/accounts" className="flex items-center justify-between rounded-lg border border-border bg-card px-4 py-3 transition-colors hover:bg-muted/40">
              <span className="flex items-center gap-2.5 text-sm font-medium">
                <Building2 className="h-4 w-4 text-primary" /> Total Accounts
              </span>
              <span className="text-lg font-semibold tabular-nums">{summary.kpis.total_accounts}</span>
            </Link>
          </div>
        )}

        {/* Charts row */}
        <section className="grid gap-6 xl:grid-cols-2">
          <Card>
            <CardHeader className="flex flex-row items-start justify-between gap-4 pb-2">
              <div>
                <CardTitle className="text-base">{summary ? "Sales Pipeline" : "Lead Pipeline"}</CardTitle>
                <CardDescription>
                  {summary ? "Opportunity volume and value across pipeline stages." : "Progression across lead statuses."}
                </CardDescription>
              </div>
              <Button asChild variant="ghost" size="sm">
                <Link to={summary ? "/app/crm/deals" : "/app/crm/leads"}>
                  Open <ArrowRight className="ml-1 h-4 w-4" />
                </Link>
              </Button>
            </CardHeader>
            <CardContent className="h-64 pt-2">
              {loading ? <Skeleton className="h-full w-full" /> : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartStages} layout="vertical" margin={{ left: 16, right: 20 }}>
                    <CartesianGrid strokeDasharray="3 3" horizontal={false} className="stroke-border" />
                    <XAxis type="number" tick={{ fontSize: 11 }} />
                    <YAxis type="category" dataKey="stage_name" width={100} tick={{ fontSize: 11 }} />
                    <Tooltip
                      formatter={(val: number, name: string) =>
                        name === "total_amount" ? [formatNGN(val), "Value"] : [val, "Count"]
                      }
                    />
                    <Bar dataKey={summary ? "total_amount" : "deal_count"} radius={[0, 4, 4, 0]}>
                      {chartStages.map((_entry, idx) => (
                        <Cell key={idx} fill={FUNNEL_COLORS[idx % FUNNEL_COLORS.length]} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-start justify-between gap-4 pb-2">
              <div>
                <CardTitle className="text-base">Deal Trend</CardTitle>
                <CardDescription>Current period compared to previous period.</CardDescription>
              </div>
              <Button asChild variant="ghost" size="sm">
                <Link to="/app/crm/reports">
                  Reports <ArrowRight className="ml-1 h-4 w-4" />
                </Link>
              </Button>
            </CardHeader>
            <CardContent className="h-64 pt-2">
              {loading ? <Skeleton className="h-full w-full" /> : trendData.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center rounded-md border border-dashed text-center text-xs text-muted-foreground">
                  <TrendingUp className="mb-2 h-6 w-6 opacity-50" />
                  <p>No period trend series available yet.</p>
                  <p className="mt-1">Trend data populates once deals are recorded and the Phase 6 migration is applied.</p>
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={trendData} margin={{ left: 8, right: 16 }}>
                    <CartesianGrid strokeDasharray="3 3" className="stroke-border" />
                    <XAxis dataKey="bucket" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip formatter={(val: number) => formatNGN(val)} />
                    <Line type="monotone" dataKey="current_value" name="This Period" stroke="#2563eb" strokeWidth={2} dot={{ r: 3 }} />
                    <Line type="monotone" dataKey="previous_value" name="Previous Period" stroke="#94a3b8" strokeWidth={2} strokeDasharray="4 4" dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              )}
            </CardContent>
          </Card>
        </section>

        {/* Bottom row: My Activities & Recent Records */}
        <section className="grid gap-6 xl:grid-cols-2">
          <Card>
            <CardHeader className="flex flex-row items-start justify-between gap-4 pb-3">
              <div>
                <CardTitle className="text-base">My Activities</CardTitle>
                <CardDescription>Upcoming calls, meetings, and follow-up tasks.</CardDescription>
              </div>
              <Button asChild variant="ghost" size="sm">
                <Link to="/app/crm/activities">View all <ArrowRight className="ml-1 h-4 w-4" /></Link>
              </Button>
            </CardHeader>
            <CardContent className="divide-y divide-border">
              {loading ? <Skeleton className="h-36 w-full" /> : (
                (() => {
                  const items = summary?.my_activities ?? (fallback?.upcomingActivities ?? []).map((a) => ({
                    id: a.id,
                    subject: a.subject,
                    activity_type: a.activity_type,
                    due_at: a.due_at,
                    completed_at: null,
                    related_label: null,
                    lead_id: null,
                    contact_id: null,
                    deal_id: null,
                    customer_id: null,
                  }));
                  if (items.length === 0) {
                    return <p className="py-6 text-center text-xs text-muted-foreground">No open activities due. Log a call, task, or meeting to keep momentum.</p>;
                  }
                  return items.slice(0, 6).map((act) => {
                    const isOverdue = Boolean(act.due_at && new Date(act.due_at) < new Date());
                    const targetPath = act.deal_id ? `/app/crm/deals/${act.deal_id}`
                      : act.lead_id ? `/app/crm/leads/${act.lead_id}`
                        : act.contact_id ? `/app/crm/contacts/${act.contact_id}`
                          : act.customer_id ? `/app/crm/accounts/${act.customer_id}`
                            : "/app/crm/activities";
                    return (
                      <Link key={act.id} to={targetPath} className="flex items-center justify-between gap-3 py-2.5 transition-colors hover:bg-muted/30">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <Clock3 className={`h-4 w-4 shrink-0 ${isOverdue ? "text-destructive" : "text-muted-foreground"}`} />
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium">{act.subject}</p>
                            <p className="truncate text-xs text-muted-foreground">
                              {act.due_at ? format(new Date(act.due_at), "MMM d, h:mm a") : "No due date"}
                              {act.related_label ? ` · ${act.related_label}` : ""}
                            </p>
                          </div>
                        </div>
                        <Badge variant={isOverdue ? "destructive" : "secondary"} className="shrink-0 text-[10px]">
                          {isOverdue ? "Overdue" : act.activity_type}
                        </Badge>
                      </Link>
                    );
                  });
                })()
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-start justify-between gap-4 pb-3">
              <div>
                <CardTitle className="text-base">Recent Records</CardTitle>
                <CardDescription>Latest leads, contacts, accounts, and deals updated.</CardDescription>
              </div>
              <Button asChild variant="ghost" size="sm">
                <Link to="/app/crm/leads">Browse <ArrowRight className="ml-1 h-4 w-4" /></Link>
              </Button>
            </CardHeader>
            <CardContent className="divide-y divide-border">
              {loading ? <Skeleton className="h-36 w-full" /> : (summary?.recent_records?.length ?? 0) === 0 ? (
                <p className="py-6 text-center text-xs text-muted-foreground">
                  {migrationPending
                    ? "Recent cross-module records will appear after applying the Phase 6 CRM migration."
                    : "No recent records yet."}
                </p>
              ) : (
                summary?.recent_records.slice(0, 6).map((rec) => (
                  <Link key={`${rec.entity_type}-${rec.entity_id}`} to={rec.path} className="flex items-center justify-between gap-3 py-2.5 transition-colors hover:bg-muted/30">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-primary hover:underline">{rec.title}</p>
                      <p className="truncate text-xs text-muted-foreground">{rec.subtitle ?? rec.entity_type}</p>
                    </div>
                    <div className="shrink-0 text-right">
                      <Badge variant="outline" className="text-[10px] capitalize">{rec.entity_type}</Badge>
                      {typeof rec.value === "number" && (
                        <p className="mt-0.5 text-xs font-medium tabular-nums">{formatNGN(rec.value)}</p>
                      )}
                    </div>
                  </Link>
                ))
              )}
            </CardContent>
          </Card>
        </section>
      </main>
    </div>
  );
}
